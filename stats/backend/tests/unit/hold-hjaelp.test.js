/**
 * Holdleders gemmekø, fletning og visningstid (opstilling/frontend/hold-hjaelp.js).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../../../../opstilling/frontend/hold-hjaelp');
const backend = require('../../../../backend/config/holdOpstilling');

test('ensStand: rækkefølge og valgt kamp betyder ikke noget', () => {
    assert.ok(H.ensStand('hold=U13&kamp=1&t=5.6&p=5:1200', 'hold=U13&kamp=2&p=5:1200&t=6.5'));
    assert.ok(!H.ensStand('t=5', 't=5.6'));
    assert.ok(!H.ensStand('t=5&r=5:', 't=5'));
});

test('fletStand: begges ændringer er med, og fjernede bliver væk', () => {
    const base = 'm=2&t=5.6&p=5:1200';
    const q = new URLSearchParams(H.fletStand(base, 'm=2&t=5.6.7&p=5:1200', 'm=4&t=5&p=5:1300&g=5:K'));
    assert.deepEqual(q.get('t').split('.').sort(), ['5', '7']);
    assert.equal(q.get('m'), '4');
    assert.equal(q.get('p'), '5:1300');
    assert.equal(q.get('g'), '5:K');
    // har begge rettet det samme, gælder min
    assert.equal(new URLSearchParams(H.fletStand(base, 't=5.6&p=5:1111', 't=5.6&p=5:1300')).get('p'), '5:1111');
});

/** En server med versioner som routes/hold.js, og en kø imod den. */
function prøve(raekker = {}) {
    const s = { raekker, kald: 0, net: true, vent: null };
    let gemt = [];
    const log = [];
    const send = async (p) => {
        s.kald++;
        const data = JSON.parse(JSON.stringify(p.data));
        if (s.vent) await s.vent;
        if (!s.net) return null;
        const n = `${p.hold}|${p.kampNr}`, r = s.raekker[n];
        if (r && r.version !== p.base.version) return { status: 409, json: { nu: { ...r } } };
        s.raekker[n] = { version: (r ? r.version : 0) + 1, data };
        if (s.tabSvar) { s.tabSvar = false; return null; }
        return { status: 200, json: { version: s.raekker[n].version } };
    };
    const lav = () => H.opretKoe({ send, gemt: (p, m) => log.push([p.kampNr, m.version]), flettet: (p) => log.push(['flettet', p.data.q]), igen: () => log.push(['igen']), lager: { laes: () => JSON.parse(JSON.stringify(gemt)), skriv: (p) => { gemt = JSON.parse(JSON.stringify(p)); } } });
    return { s, lav, log, lager: () => gemt };
}
const kamp = (nr, x) => ({ saeson: '2026', hold: 'A', kampNr: nr, data: { ops: x } });
const stand = (q) => ({ saeson: '2026', hold: 'A', kampNr: '', data: { q } });

test('kø: skift af kamp mens en gemning er på vej taber ikke noget', async () => {
    const { s, lav } = prøve();
    const k = lav();
    let slip; s.vent = new Promise((r) => { slip = r; });
    k.saet(kamp('1', 'a')); const l = k.toem();
    k.saet(kamp('1', 'b')); k.saet(kamp('2', 'c'));
    slip(); await l;
    assert.deepEqual([s.raekker['A|1'].data.ops, s.raekker['A|2'].data.ops], ['b', 'c']);
    assert.equal(k.alle().length, 0);
});

test('kø: uden net bliver ændringen liggende og sendes, når nettet er tilbage', async () => {
    const { s, lav, log, lager } = prøve();
    const k = lav();
    s.net = false;
    k.saet(kamp('1', 'a')); await k.toem();
    assert.ok(k.fejl); assert.deepEqual(log, [['igen']]); assert.equal(lager().length, 1);
    s.net = true; await k.toem();
    assert.equal(s.raekker['A|1'].data.ops, 'a'); assert.equal(k.fejl, ''); assert.equal(lager().length, 0);
});

test('kø: tabt svar giver ikke en falsk konflikt', async () => {
    const { s, lav } = prøve();
    const k = lav();
    s.tabSvar = true;
    k.saet(kamp('1', 'a')); await k.toem(); await k.toem();
    assert.equal(k.alle().length, 0); assert.equal(s.raekker['A|1'].version, 1);
});

test('kø: to holdledere på samme kamp giver en konflikt for den kamp alene', async () => {
    const { s, lav } = prøve({ 'A|1': { version: 3, data: { ops: 'deres' } } });
    const k = lav();
    k.saet(kamp('1', 'min'), { version: 2, data: { ops: 'før' } }); k.saet(kamp('2', 'x'));
    await k.toem();
    assert.equal(s.raekker['A|1'].data.ops, 'deres'); assert.equal(s.raekker['A|2'].data.ops, 'x');
    const p = k.hent('2026', 'A', '1');
    assert.equal(p.konflikt.data.ops, 'deres');
    k.behold(p); await k.toem();
    assert.deepEqual(s.raekker['A|1'], { version: 4, data: { ops: 'min' } });
});

test('kø: ændret trup hos en anden flettes, også når der er rettet videre imens', async () => {
    const { s, lav, log } = prøve({ 'A|': { version: 2, data: { q: 't=5.8' } } });
    const k = lav();
    let slip; s.vent = new Promise((r) => { slip = r; });
    k.saet(stand('t=5.6'), { version: 1, data: { q: 't=5' } }); const l = k.toem();
    k.saet(stand('t=5.6.7'));
    slip(); await l;
    assert.deepEqual(new URLSearchParams(s.raekker['A|'].data.q).get('t').split('.').sort(), ['5', '6', '7', '8']);
    assert.ok(log.some((x) => x[0] === 'flettet')); assert.equal(k.alle().length, 0);
});

test('kø: det, der ikke nåede frem, før fanen blev lukket, sendes næste gang', async () => {
    const { s, lav } = prøve({ 'A|1': { version: 1, data: { ops: 'før' } } });
    const k = lav();
    s.net = false;
    k.saet(kamp('1', 'ny'), { version: 1, data: { ops: 'før' } }); await k.toem(); k.luk();
    s.net = true;
    const k2 = lav();
    k2.genoptag((p) => s.raekker[`${p.hold}|${p.kampNr}`] || null, () => true);
    await k2.toem();
    assert.equal(s.raekker['A|1'].data.ops, 'ny');
    // En anden har gemt siden: spørg, overskriv ikke
    s.net = false; k2.saet(kamp('1', 'igen'), { version: 2, data: { ops: 'ny' } }); await k2.toem();
    s.net = true; s.raekker['A|1'] = { version: 3, data: { ops: 'anden' } };
    const k3 = lav();
    k3.genoptag((p) => s.raekker[`${p.hold}|${p.kampNr}`] || null, () => true);
    await k3.toem();
    assert.equal(s.raekker['A|1'].data.ops, 'anden'); assert.ok(k3.hent('2026', 'A', '1').konflikt);
});

test('opstillingVises er den samme regel som i backenden', () => {
    for (const valg of ['altid', 0, 15, 60, 1440]) for (const nu of ['2026-12-18T10:00', '2026-12-19T09:44', '2026-12-19T09:45', '2026-12-19T10:00'])
        for (const iso of ['2026-12-19T10:00', '2026-12-19', '']) {
            const a = H.opstillingVises(iso, valg, nu), b = backend.opstillingVises(iso.slice(0, 10), iso.slice(11), valg, nu);
            assert.equal(a.synlig, b.synlig, `${iso} ${valg} ${nu}`);
        }
});

test('app.js: ingen lokal variabel skygger for vis()', () => {
    // En "const vis" inde i en funktion, der også kalder vis(…), standser siden, før noget bliver gemt
    const kode = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../opstilling/frontend/app.js'), 'utf8');
    assert.equal((kode.match(/\b(?:const|let|var)\s+vis\b/g) || []).length, 1);
});
