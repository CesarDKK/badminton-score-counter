/**
 * Holddannelse (opstilling/frontend/holddannelse.js): tjek af en trup og Auto,
 * der gør førsteholdet så stærkt som muligt. Alle navne og point er opdigtede.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const HD = require('../../../../opstilling/frontend/holddannelse');

let n = 0;
const sp = (navn, niveau, ekstra = {}) => ({ id: String(++n), navn, niveau, alder: 'U13', koen: 'M', ...ekstra });
const kort = (liste) => Object.fromEntries(liste.map((s) => [s.id, s]));
const hold = (id, alder, type, bogstav, ekstra = {}) => ({ id, alder, type, bogstav, spillere: [], ...ekstra });
const navne = (r, id, S) => r.hold[id].map((x) => S[x].navn).sort();

test('raekker: alle rækker fra skemaerne, i styrkeorden', () => {
    const r = HD.raekker();
    assert.ok(r.some((x) => x.noegle === 'U13|4spillere|B' && x.tekst === 'U13 B (4 spillere)'));
    assert.ok(r.some((x) => x.noegle === 'U13|4+3|' && x.tekst === 'U13 (4+3)'));
    assert.ok(r.some((x) => x.noegle === 'U9|3spillere|D' && x.tekst === 'U9 D (3 spillere)'));
    const u13 = r.filter((x) => x.alder === 'U13').map((x) => x.noegle);
    assert.equal(u13[0], 'U13|4+3|');
    assert.ok(u13.indexOf('U13|2+2|A') < u13.indexOf('U13|4spillere|A'));
    assert.ok(u13.indexOf('U13|4spillere|A') < u13.indexOf('U13|4spillere|B'));
});

test('info: lofter fra skema 1 og 1A — 4+3 har kun loft som holdfællesskab', () => {
    assert.deepEqual(pluk(HD.info(hold('a', 'U13', '4spillere', 'B')), ['holdMax', 'bedsteMax', 'grund']), { holdMax: 5600, bedsteMax: 1650, grund: 4 });
    assert.deepEqual(pluk(HD.info(hold('a', 'U15', '2+2', 'A')), ['holdMax', 'drengMax', 'pigeMax', 'grund']), { holdMax: 6800, drengMax: 2000, pigeMax: 1700, grund: 4 });
    assert.equal(HD.info(hold('a', 'U13', '4+3', '')).holdMax, null);
    assert.equal(HD.info(hold('a', 'U13', '4+3', '', { faelles: true })).holdMax, 11500);
    assert.equal(HD.info(hold('a', 'U17/U19', '4+2', 'M')).holdMax, 14000);
    assert.equal(HD.info(hold('a', 'U9', '3spillere', 'D')).grund, 3);
});
function pluk(o, felter) { return Object.fromEntries(felter.map((f) => [f, o[f]])); }

test('kanMed: alder, køn og bedste-loft', () => {
    const h = hold('a', 'U13', '4spillere', 'B');
    assert.equal(HD.kanMed(sp('Asta', 1600), h).ok, true);
    assert.match(HD.kanMed(sp('Bjørn', 1700), h).grund, /bedste spiller må højst have 1650/);
    assert.equal(HD.kanMed(sp('Carla', 1200, { alder: 'U11' }), h).ok, true);           // egen gruppe + gruppen over
    assert.match(HD.kanMed(sp('Dines', 900, { alder: 'U9' }), h).grund, /egen aldersgruppe og aldersgruppen over/);
    assert.deepEqual(pluk(HD.kanMed(sp('Ella', 1500, { alder: 'U15' }), h), ['ok', 'aeldre']), { ok: true, aeldre: true });
    assert.match(HD.kanMed(sp('Finn', 1500, { alder: 'U17' }), h).grund, /for gammel/);
    assert.match(HD.kanMed(sp('Gry', 1500, { alder: 'U15' }), hold('b', 'U13', '4+3', '')).grund, /ikke deltage ældre/);
    assert.match(HD.kanMed(sp('Hugo', 1000), hold('c', 'U13', '4piger', 'C')).grund, /pigehold/);
    assert.match(HD.kanMed(sp('Ib', 1000, { koen: null }), hold('d', 'U13', '2+2', 'B')).grund, /Køn mangler/);
    assert.match(HD.kanMed(sp('Jo', 1500, { koen: 'K' }), hold('d', 'U13', '2+2', 'B')).grund, /bedste pige må højst have 1400/);
    assert.equal(HD.kanMed(sp('Kaj', 1800, { alder: 'U19' }), hold('e', 'U17/U19', '4spillere', 'B')).ok, true);
});

test('tjek: de fire bedste tæller, og manglende spillere koster ikke strafpoint', () => {
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300), sp('Eva', 900)];
    const S = kort(liste);
    const h = hold('a', 'U13', '4spillere', 'B', { pladser: 5, spillere: liste.map((s) => s.id) });
    const r = HD.tjek(h, S);
    assert.equal(r.sum, 5800);
    assert.equal(r.loft, 5600);
    assert.deepEqual(r.taeller, liste.slice(0, 4).map((s) => s.id));
    assert.match(r.fund.find((f) => f.niveau === 'advarsel').tekst, /De 4 bedste har 5800 niveaupoint — loftet er 5600/);
    assert.equal(r.status, 'ok');

    const to = HD.tjek({ ...h, pladser: 4, spillere: liste.slice(0, 2).map((s) => s.id) }, S);
    assert.equal(to.sum, 3100);
    assert.equal(to.mangler, 2);
    assert.equal(to.status, 'mangler');
});

test('tjek: en spiller, der ikke må være på holdet, er en fejl', () => {
    const liste = [sp('Asta', 1700), sp('Bo', 1000, { alder: 'U9' })];
    const r = HD.tjek(hold('a', 'U13', '4spillere', 'B', { spillere: liste.map((s) => s.id) }), kort(liste));
    assert.equal(r.fund.filter((f) => f.niveau === 'fejl').length, 2);
    assert.equal(r.status, 'fejl');
});

test('tjek: flere fra aldersgruppen over er en advarsel, én er en oplysning', () => {
    const liste = [sp('Asta', 1500, { alder: 'U15' }), sp('Bo', 1400, { alder: 'U15' }), sp('Cilla', 1300)];
    const S = kort(liste);
    const to = HD.tjek(hold('a', 'U13', '4spillere', 'B', { spillere: liste.map((s) => s.id) }), S);
    assert.match(to.fund.find((f) => f.niveau === 'advarsel').tekst, /højst deltage 1 pr\. holdkamp/);
    const en = HD.tjek(hold('a', 'U13', '4spillere', 'B', { spillere: [liste[0].id, liste[2].id] }), S);
    assert.match(en.fund.find((f) => f.niveau === 'info').tekst, /holdets ene/);
});

test('tjek: holdfællesskab er aldrig færdigt, og de andre klubbers point tæller med', () => {
    const liste = [sp('Asta', 1600), sp('Bo', 1500)];
    const h = hold('a', 'U13', '4spillere', 'B', { faelles: true, pladser: 2, andre: 2600, spillere: liste.map((s) => s.id) });
    const r = HD.tjek(h, kort(liste));
    assert.equal(r.sum, 5700);
    assert.equal(r.mangler, 0);
    assert.equal(r.status, 'faelles');
    assert.match(r.fund.find((f) => f.niveau === 'advarsel').tekst, /inkl\. 2600 fra de andre klubber/);
    const uden = HD.tjek({ ...h, andre: 0 }, kort(liste));
    assert.ok(uden.fund.some((f) => f.niveau === 'info' && /de andre klubbers spillere tæller også/.test(f.tekst)));
});

test('tjek: 2+2 tæller de to bedste drenge og de to bedste piger', () => {
    const liste = [sp('Asta', 1400, { koen: 'K' }), sp('Bea', 1300, { koen: 'K' }), sp('Cia', 800, { koen: 'K' }), sp('Dan', 1600), sp('Erik', 1500), sp('Frode', 700)];
    const r = HD.tjek(hold('a', 'U13', '2+2', 'B', { pladserM: 3, pladserK: 3, spillere: liste.map((s) => s.id) }), kort(liste));
    assert.equal(r.sum, 5800);
    assert.equal(r.loft, 5200);
    assert.equal(r.mangler, 0);
});

test('auto: førsteholdet bliver så stærkt, som loftet tillader — ikke bare de fire bedste', () => {
    // De fire bedste har 6000 > 5600. Stærkeste lovlige firer: 1600+1500+1300+1200 = 5600
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1500), sp('Dan', 1400), sp('Eva', 1300), sp('Finn', 1200), sp('Gry', 1000), sp('Hans', 900)];
    const S = kort(liste);
    const plan = { hold: [hold('et', 'U13', '4spillere', 'B'), hold('to', 'U13', '4spillere', 'C')] };
    const r = HD.auto(plan, S);
    const sum = (id) => r.hold[id].reduce((a, x) => a + S[x].niveau, 0);
    assert.equal(sum('et'), 5600);
    assert.equal(r.hold.et.length, 4);
    // Andetholdet (U13 C: loft 5100, bedste 1450) tager de stærkeste af resten
    assert.equal(r.hold.to.length, 4);
    assert.ok(sum('to') <= 5100);
    assert.ok(r.hold.to.every((x) => S[x].niveau <= 1450));
    const brugt = r.hold.et.concat(r.hold.to);
    assert.equal(new Set(brugt).size, 8, 'ingen spiller står på to hold');
    assert.deepEqual(r.tilovers, []);
});

test('auto: ved samme sum vælges holdet med den stærkeste topspiller', () => {
    const liste = [sp('Asta', 1650), sp('Bo', 1600), sp('Cilla', 1350), sp('Dan', 1000), sp('Eva', 1400), sp('Finn', 950)];
    const S = kort(liste);
    const r = HD.auto({ hold: [hold('et', 'U13', '4spillere', 'B')] }, S);
    // To firere giver 5600: 1650+1600+1350+1000 og 1650+1600+1400+950 — den med den stærkeste tredjespiller vælges
    assert.deepEqual(navne(r, 'et', S), ['Asta', 'Bo', 'Eva', 'Finn']);
});

test('auto: en låst spiller bliver på sit hold, og resten bygges om spilleren', () => {
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300), sp('Eva', 1100), sp('Finn', 1000)];
    const S = kort(liste);
    const eva = liste[4].id, asta = liste[0].id;
    const plan = {
        hold: [hold('et', 'U13', '4spillere', 'B', { spillere: [eva] }), hold('to', 'U13', '4spillere', 'C', { spillere: [asta] })],
        laas: [eva]
    };
    const r = HD.auto(plan, S);
    assert.ok(r.hold.et.includes(eva));
    assert.equal(r.hold.et.reduce((a, x) => a + S[x].niveau, 0), 5600);   // 1600+1500+1400+1100
    assert.ok(!r.hold.to.includes(asta), 'en spiller, der ikke er låst, flyttes');
});

test('auto: for mange point til alle hold — spilleren bliver tilovers med en grund', () => {
    const liste = [sp('Asta', 1900), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300), sp('Eva', 1100)];
    const S = kort(liste);
    const r = HD.auto({ hold: [hold('et', 'U13', '4spillere', 'B')] }, S);
    assert.ok(!r.hold.et.includes(liste[0].id));
    assert.match(r.tilovers.find((t) => t.id === liste[0].id).grund, /bedste spiller må højst have 1650/);
});

test('auto: bruger kun holdets egen aldersgruppe, og spillere uden point eller taget ud er ikke med', () => {
    const liste = [sp('Asta', 1500), sp('Bo', 1400), sp('Cilla', 1300), sp('Dan', 1200),
        sp('Eva', 1600, { alder: 'U11' }), sp('Finn', null), sp('Gry', 1450), sp('Hans', 1100, { alder: 'U15' })];
    const S = kort(liste);
    const r = HD.auto({ hold: [hold('et', 'U13', '4spillere', 'B')], ude: [liste[6].id] }, S);
    assert.deepEqual(navne(r, 'et', S), ['Asta', 'Bo', 'Cilla', 'Dan']);
    const grund = (i) => (r.tilovers.find((t) => t.id === liste[i].id) || {}).grund;
    assert.match(grund(4), /Ingen ønskede hold i U11/);
    assert.match(grund(5), /Niveaupoint mangler/);
    assert.equal(grund(6), undefined, 'en spiller, der er taget ud, nævnes ikke');
    assert.match(grund(7), /Ingen ønskede hold i U15/);
});

test('auto: holdfællesskab fylder kun klubbens egne pladser og holder loftet med de andres point', () => {
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300)];
    const S = kort(liste);
    const plan = { hold: [hold('f', 'U13', '4spillere', 'B', { faelles: true, pladser: 2, andre: 2700 }), hold('to', 'U13', '4spillere', 'C')] };
    const r = HD.auto(plan, S);
    assert.deepEqual(navne(r, 'f', S), ['Asta', 'Dan']);          // 2900 = 5600 − 2700; af de to par med 2900 det med den stærkeste spiller
    assert.deepEqual(navne(r, 'to', S), ['Cilla']);                // Bo (1500) er over C-rækkens bedste-loft på 1450
    assert.ok(r.noter.some((t) => /hold 2: mangler 3 spillere/.test(t)));
    assert.ok(!r.noter.some((t) => /hold 1: mangler/.test(t)));
});

test('auto: 2+2 vælger drenge og piger, så holdets samlede loft holder', () => {
    const liste = [sp('Dan', 1600), sp('Erik', 1500), sp('Frode', 1200), sp('Asta', 1400, { koen: 'K' }), sp('Bea', 1300, { koen: 'K' }), sp('Cia', 900, { koen: 'K' })];
    const S = kort(liste);
    const r = HD.auto({ hold: [hold('et', 'U13', '2+2', 'B')] }, S);      // loft 5200, dreng 1600, pige 1400
    const valgt = r.hold.et.map((x) => S[x]);
    assert.equal(valgt.filter((s) => s.koen === 'M').length, 2);
    assert.equal(valgt.filter((s) => s.koen === 'K').length, 2);
    assert.equal(valgt.reduce((a, s) => a + s.niveau, 0), 5100);   // 1600+1200 og 1400+900 — ingen kombination rammer 5200
});

test('auto: 4+3 uden loft tager de bedste, og ekstra pladser fyldes med de næste', () => {
    const drenge = [1900, 1800, 1700, 1600, 1500, 1400].map((p, i) => sp(`Dreng ${i}`, p));
    const piger = [1700, 1600, 1500, 1400].map((p, i) => sp(`Pige ${i}`, p, { koen: 'K' }));
    const S = kort(drenge.concat(piger));
    const r = HD.auto({ hold: [hold('et', 'U13', '4+3', '', { pladserM: 5, pladserK: 3 })] }, S);
    assert.deepEqual(navne(r, 'et', S), ['Dreng 0', 'Dreng 1', 'Dreng 2', 'Dreng 3', 'Dreng 4', 'Pige 0', 'Pige 1', 'Pige 2']);
});

test('foreslaa: holdene lægges i den række, der passer til spillernes point', () => {
    // 1600 må ikke spille C (bedste 1450) → B. Derefter er 1300 den stærkeste: C-D (bedste 1300).
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300),
        sp('Eva', 1100), sp('Finn', 1050), sp('Gry', 1000), sp('Hans', 950), sp('Ib', 900)];
    const S = kort(liste);
    const r = HD.foreslaa({ hold: [] }, S);
    assert.deepEqual(r.hold.map((h) => `${h.alder} ${h.bogstav} ${h.type}`), ['U13 B 4spillere', 'U13 C-D 4spillere']);
    assert.deepEqual(r.hold[0].spillere.map((x) => S[x].navn).sort(), ['Asta', 'Bo', 'Cilla', 'Eva']);   // 5600 — præcis loftet
    for (const h of r.hold) {
        const t = HD.tjek(h, S);
        assert.ok(!t.fund.some((f) => f.niveau !== 'info'), JSON.stringify(t.fund));
        assert.equal(t.mangler, 0);
    }
    assert.equal(r.tilovers.length, 1);
    assert.match(r.tilovers[0].grund, /For få spillere til endnu et hold/);
});

test('foreslaa: bruger kun dem, der ikke står på et hold, og giver nye numre', () => {
    const liste = [sp('Asta', 1600), sp('Bo', 1500), sp('Cilla', 1400), sp('Dan', 1300), sp('Eva', 1250), sp('Finn', 1200), sp('Gry', 1150), sp('Ude', 1100)];
    const S = kort(liste);
    const plan = { hold: [hold('h3', 'U13', '4spillere', 'B', { spillere: liste.slice(0, 4).map((s) => s.id) })], ude: [liste[7].id] };
    const r = HD.foreslaa(plan, S);
    assert.equal(r.hold.length, 1);
    assert.equal(r.hold[0].id, 'h4');
    assert.deepEqual(r.hold[0].spillere.map((x) => S[x].navn).sort(), ['Eva', 'Finn', 'Gry']);   // tre af fire: holdet oprettes og mangler én
    assert.equal(HD.tjek(r.hold[0], S).mangler, 1);
});

test('foreslaa: U9 får hold med 3 spillere, og for stærke spillere bliver tilovers', () => {
    const liste = [sp('Asta', 1000, { alder: 'U9' }), sp('Bo', 950, { alder: 'U9' }), sp('Cilla', 900, { alder: 'U9' }), sp('Dan', 2500), sp('Eva', null)];
    const S = kort(liste);
    const r = HD.foreslaa({ hold: [] }, S);
    assert.deepEqual(r.hold.map((h) => `${h.alder} ${h.bogstav} ${h.type} ${h.spillere.length}`), ['U9 Dx 3spillere 3']);
    assert.match(r.tilovers.find((t) => t.id === liste[3].id).grund, /For mange niveaupoint til U13-rækkerne/);
});

test('numre: holdene nummereres i styrkeorden inden for aldersgruppen', () => {
    const liste = [hold('c', 'U13', '4spillere', 'C'), hold('a', 'U13', '4+3', ''), hold('b', 'U13', '4spillere', 'B'), hold('x', 'U11', '4spillere', 'C'), hold('c2', 'U13', '4spillere', 'C')];
    assert.deepEqual(HD.numre(liste), { x: 1, a: 1, b: 2, c: 3, c2: 4 });
});

// ── Sat sammen ──────────────────────────────────────────────────────────────

test('gruppeNavn og gruppeMaal: bogstav, oprykning og nedrykning', () => {
    assert.equal(HD.gruppeNavn('g1'), 'A');
    assert.equal(HD.gruppeNavn('g27'), 'A2');
    const u11 = sp('Ung', 900, { alder: 'U11' }), u13 = sp('Mellem', 1200), u13b = sp('Mellem2', 1100), u15 = sp('Stor', 1500, { alder: 'U15' });
    const S = kort([u11, u13, u13b, u15]);
    assert.deepEqual(pluk(HD.gruppeMaal({ spillere: [u13.id, u13b.id] }, S), ['alder', 'blandet']), { alder: 'U13', blandet: false });
    const op = HD.gruppeMaal({ spillere: [u11.id, u13.id] }, S);
    assert.equal(op.alder, 'U13'); assert.deepEqual(op.op.map((s) => s.navn), ['Ung']); assert.equal(op.kanNed, true);
    const ned = HD.gruppeMaal({ spillere: [u11.id, u13.id], ned: true }, S);
    assert.equal(ned.alder, 'U11'); assert.deepEqual(ned.aeldre.map((s) => s.navn), ['Mellem']);
    assert.match(HD.gruppeMaal({ spillere: [u11.id, u13.id, u13b.id], ned: true }, S).fejl, /højst være 1 ældre/);
    assert.match(HD.gruppeMaal({ spillere: [u11.id, u15.id] }, S).fejl, /mere end én aldersgruppe/);
});

test('auto: en gruppe holdes samlet på den stærkestes hold — også når holdet bliver svagere', () => {
    const l = [sp('Et', 1600), sp('To', 1500), sp('Tre', 1300), sp('Fire', 1200), sp('Fem', 1100), sp('Seks', 1000), sp('Syv', 900), sp('Svag', 400)];
    const S = kort(l);
    const plan = { hold: [hold('h1', 'U13', '4spillere', 'B'), hold('h2', 'U13', '4spillere', 'D')], sammen: [{ id: 'g1', spillere: [l[0].id, l[7].id] }] };
    const r = HD.auto(plan, S);
    assert.ok(r.hold.h1.includes(l[0].id) && r.hold.h1.includes(l[7].id));
    assert.equal(r.hold.h1.length, 4);
    assert.ok(r.noter.some((t) => /svagere, fordi gruppe A holdes samlet/.test(t)), r.noter.join('|'));
    // Uden gruppen var Svag ikke kommet på førsteholdet
    assert.ok(!HD.auto({ ...plan, sammen: [] }, S).hold.h1.includes(l[7].id));
});

test('auto: en gruppe, der ikke kan stå samlet, deles aldrig', () => {
    const l = [sp('Top', 1800), sp('Ven', 1000), sp('A', 1500), sp('B', 1400), sp('C', 1300), sp('D', 1200)];
    const S = kort(l);
    const plan = { hold: [hold('h1', 'U13', '4spillere', 'B')], sammen: [{ id: 'g1', spillere: [l[0].id, l[1].id] }] };
    const r = HD.auto(plan, S);
    assert.ok(!r.hold.h1.includes(l[0].id) && !r.hold.h1.includes(l[1].id));
    assert.equal(r.hold.h1.length, 4);
    const grund = r.tilovers.find((t) => t.id === l[1].id).grund;
    assert.match(grund, /^Gruppe A: kan ikke stå samlet på U13 B .*bedste spiller må højst have 1650/);
    assert.ok(r.noter.some((t) => /^Gruppe A er ikke placeret/.test(t)));
});

test('auto: gruppen sættes først på et lavere hold, når den ikke er lovlig på det øverste', () => {
    const l = [sp('Et', 1600), sp('To', 1500), sp('Tre', 1400), sp('Fire', 1100), sp('Fem', 1000), sp('Seks', 950), sp('Syv', 900), sp('Otte', 800)];
    const S = kort(l);
    // Fem og Otte hører naturligt til andetholdet og bliver dér
    const plan = { hold: [hold('h1', 'U13', '4spillere', 'B'), hold('h2', 'U13', '4spillere', 'D')], sammen: [{ id: 'g1', spillere: [l[4].id, l[7].id] }] };
    const r = HD.auto(plan, S);
    assert.ok(r.hold.h2.includes(l[4].id) && r.hold.h2.includes(l[7].id));
    assert.equal(r.hold.h1.length, 4); assert.equal(r.hold.h2.length, 4);
    for (const id of ['h1', 'h2']) { const t = HD.tjek({ ...plan.hold.find((h) => h.id === id), spillere: r.hold[id] }, S); assert.ok(t.sum <= t.loft); }
});

test('auto: blandet gruppe rykker den yngste op — eller ned med den ældre som holdets ene', () => {
    const ung = sp('Ung', 1000, { alder: 'U11' }), stor = sp('Stor', 1050);
    const u13 = [sp('A', 1100), sp('B', 1000), sp('C', 900)], u11 = [sp('X', 900, { alder: 'U11' }), sp('Y', 800, { alder: 'U11' }), sp('Z', 700, { alder: 'U11' })];
    const S = kort([ung, stor, ...u13, ...u11]);
    const holdene = () => [hold('h1', 'U13', '4spillere', 'D'), hold('h2', 'U11', '4spillere', 'D')];
    const op = HD.auto({ hold: holdene(), sammen: [{ id: 'g1', spillere: [ung.id, stor.id] }] }, S);
    assert.ok(op.hold.h1.includes(ung.id) && op.hold.h1.includes(stor.id));
    assert.ok(op.noter.some((t) => /Gruppe A: Ung \(U11\) er rykket op på U13 D/.test(t)), op.noter.join('|'));
    const ned = HD.auto({ hold: holdene(), sammen: [{ id: 'g1', spillere: [ung.id, stor.id], ned: true }] }, S);
    assert.ok(ned.hold.h2.includes(ung.id) && ned.hold.h2.includes(stor.id));
    assert.ok(ned.noter.some((t) => /Stor \(U13\) som holdets ene ældre spiller/.test(t)), ned.noter.join('|'));
    // Holdet har allerede en ældre spiller låst: gruppen kan ikke også komme ned
    const h = holdene(); h[1].spillere = [u13[2].id];
    const fuld = HD.auto({ hold: h, laas: [u13[2].id], sammen: [{ id: 'g1', spillere: [ung.id, stor.id], ned: true }] }, S);
    assert.ok(!fuld.hold.h2.includes(stor.id) && !fuld.hold.h2.includes(ung.id));
    assert.match(fuld.tilovers.find((t) => t.id === ung.id).grund, /højst være 1 spiller fra aldersgruppen over/);
});

test('auto: en oprykket gruppe havner på det hold, den ældre hører til — ikke på førsteholdet', () => {
    const ung = sp('Ung', 1000, { alder: 'U11' }), ven = sp('Ven', 800);
    const u13 = [sp('A', 1600), sp('B', 1500), sp('C', 1300), sp('D', 1200), sp('E', 1000), sp('F', 900), sp('G', 850)];
    const S = kort([ung, ven, ...u13]);
    const plan = { hold: [hold('h0', 'U11', '4spillere', 'D'), hold('h1', 'U13', '4spillere', 'B'), hold('h2', 'U13', '4spillere', 'D')], sammen: [{ id: 'g1', spillere: [ung.id, ven.id] }] };
    const r = HD.auto(plan, S);
    assert.ok(r.hold.h2.includes(ung.id) && r.hold.h2.includes(ven.id), JSON.stringify(r.hold));
    assert.equal(r.hold.h1.length, 4);
});

test('auto: er én fra gruppen låst til et hold, følger resten med', () => {
    const l = [sp('Et', 1600), sp('To', 1500), sp('Tre', 1300), sp('Fire', 1200), sp('Laast', 700), sp('Makker', 1000)];
    const S = kort(l);
    const h = [hold('h1', 'U13', '4spillere', 'B'), hold('h2', 'U13', '4spillere', 'D')];
    h[1].spillere = [l[4].id];
    const r = HD.auto({ hold: h, laas: [l[4].id], sammen: [{ id: 'g1', spillere: [l[4].id, l[5].id] }] }, S);
    assert.ok(r.hold.h2.includes(l[4].id) && r.hold.h2.includes(l[5].id));
    assert.ok(!r.hold.h1.includes(l[5].id));
});

test('kanSammen og tjek: plads, loft og besked om oprykning', () => {
    const l = [sp('A', 1500), sp('B', 1400), sp('C', 1300), sp('G1', 1000), sp('G2', 900, { alder: 'U11' })];
    const S = kort(l);
    const g = { id: 'g2', spillere: [l[3].id, l[4].id] };
    const h = hold('h1', 'U13', '4spillere', 'B', { spillere: [l[0].id, l[1].id, l[2].id] });
    assert.match(HD.kanSammen(h, { hold: [h] }, S, g), /ikke plads til hele gruppen/);
    h.spillere = [l[0].id, l[1].id];
    assert.equal(HD.kanSammen(h, { hold: [h] }, S, g), '');
    h.pladser = 6; h.spillere = [l[0].id, l[1].id, l[2].id, sp('Ekstra', 1600).id];
    h.spillere.pop();
    const t = HD.tjek({ ...h, spillere: [l[0].id, l[1].id, l[3].id, l[4].id] }, S, [g]);
    assert.ok(t.fund.some((f) => f.niveau === 'info' && /Gruppe B: G2 \(U11\) er rykket op på et U13-hold/.test(f.tekst)));
});

test('foreslaa: en gruppe kommer samlet på et hold, og en umulig gruppe bliver samlet tilovers', () => {
    const l = [sp('Et', 1600), sp('To', 1500), sp('Tre', 1300), sp('Fire', 1200), sp('Fem', 1000), sp('Seks', 950), sp('Syv', 900), sp('Otte', 500)];
    const S = kort(l);
    const r = HD.foreslaa({ hold: [], sammen: [{ id: 'g1', spillere: [l[0].id, l[7].id] }] }, S);
    const medEt = r.hold.find((h) => h.spillere.includes(l[0].id));
    assert.ok(medEt && medEt.spillere.includes(l[7].id));
    assert.equal(medEt.spillere.length, 4);
    for (const h of r.hold) { const t = HD.tjek(h, S); assert.ok(t.sum <= t.loft); }
    // U9-hold må ikke have ældre spillere: gruppen kan ikke rykkes ned dertil
    const lille = sp('Lille', 300, { alder: 'U9' }), stor = sp('StorU11', 500, { alder: 'U11' });
    const u9 = [sp('P', 400, { alder: 'U9' }), sp('Q', 350, { alder: 'U9' }), sp('R', 320, { alder: 'U9' })];
    const S2 = kort([lille, stor, ...u9]);
    const r2 = HD.foreslaa({ hold: [], sammen: [{ id: 'g1', spillere: [lille.id, stor.id], ned: true }] }, S2);
    assert.ok(r2.hold.every((h) => !h.spillere.includes(lille.id) && !h.spillere.includes(stor.id)));
    assert.match(r2.tilovers.find((t) => t.id === lille.id).grund, /^Gruppe A: StorU11: På dette hold kan der ikke deltage ældre/);
    assert.ok(r2.tilovers.some((t) => t.id === stor.id));
});

// ── Forslag med blandede hold og pigehold ───────────────────────────────────

test('foreslaa: 4+3 tager de stærkeste drenge og piger — også dem, der er for stærke til 4-spiller-rækkerne', () => {
    const d = [2400, 2100, 1900, 1700, 1500, 1300, 1200, 1100].map((p, i) => sp(`D${i}`, p));
    const p = [1900, 1500, 1200, 900].map((x, i) => sp(`P${i}`, x, { koen: 'K' }));
    const S = kort([...d, ...p]);
    const uden = HD.foreslaa({ hold: [] }, S);
    assert.ok(uden.tilovers.some((t) => t.id === d[0].id), 'uden 4+3 er den stærkeste tilovers');
    const r = HD.foreslaa({ hold: [] }, S, ['4+3']);
    const top = r.hold[0];
    assert.equal(top.type, '4+3');
    assert.deepEqual(top.spillere.slice().sort(), [d[0], d[1], d[2], d[3], p[0], p[1], p[2]].map((s) => s.id).sort());
    assert.equal(r.hold.filter((h) => h.type === '4+3').length, 1);
    assert.ok(r.hold.some((h) => h.type === '4spillere' && h.spillere.includes(d[4].id)));
    assert.ok(!r.tilovers.some((t) => t.id === d[0].id));
});

test('foreslaa: 2+2 så længe der er piger nok, og alle hold holder lofterne', () => {
    const d = [1500, 1400, 1300, 1250, 1100, 1000].map((p, i) => sp(`D${i}`, p));
    const p = [1300, 1200, 1100, 900].map((x, i) => sp(`P${i}`, x, { koen: 'K' }));
    const S = kort([...d, ...p]);
    const r = HD.foreslaa({ hold: [] }, S, ['2+2']);
    const blandet = r.hold.filter((h) => h.type === '2+2');
    assert.equal(blandet.length, 2);
    for (const h of r.hold) {
        const t = HD.tjek(h, S);
        assert.ok(t.loft == null || t.sum <= t.loft, `${h.type} ${h.bogstav}: ${t.sum} > ${t.loft}`);
        assert.ok(!t.fund.some((f) => f.niveau === 'fejl'), JSON.stringify(t.fund));
        if (h.type === '2+2') assert.deepEqual(h.spillere.map((id) => S[id].koen).sort(), ['K', 'K', 'M', 'M']);
    }
    // De to drenge, der ikke kom på 2+2, er ikke blevet væk
    const brugt = new Set(r.hold.flatMap((h) => h.spillere).concat(r.tilovers.map((t) => t.id)));
    assert.equal(brugt.size, 10);
});

test('foreslaa: pigehold samler pigerne, og en gruppe følges ad på et blandet hold', () => {
    const d = [1200, 1100, 1000, 900].map((p, i) => sp(`D${i}`, p));
    const p = [1100, 1000, 900, 800, 700, 600].map((x, i) => sp(`P${i}`, x, { koen: 'K' }));
    const S = kort([...d, ...p]);
    const piger = HD.foreslaa({ hold: [] }, S, ['4piger']);
    const ph = piger.hold.filter((h) => h.type === '4piger');
    assert.equal(ph.length, 1);
    assert.ok(ph[0].spillere.every((id) => S[id].koen === 'K'));
    assert.ok(piger.hold.some((h) => h.type === '4spillere' && h.spillere.every((id) => S[id].koen === 'M')));
    // Dreng og pige sat sammen: de kommer på samme 2+2-hold
    const g = [{ id: 'g1', spillere: [d[3].id, p[0].id] }];
    const r = HD.foreslaa({ hold: [], sammen: g }, S, ['2+2']);
    const fael = r.hold.find((h) => h.spillere.includes(d[3].id));
    assert.ok(fael && fael.type === '2+2' && fael.spillere.includes(p[0].id), JSON.stringify(r.hold));
    assert.deepEqual(HD.foreslaa({ hold: [] }, S, ['findes-ikke']).hold.map((h) => h.type), HD.foreslaa({ hold: [] }, S).hold.map((h) => h.type));
});
