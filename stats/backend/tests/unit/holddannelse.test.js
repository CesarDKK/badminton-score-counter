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
