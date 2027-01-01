// Ugeplanen (frontend/js/ugeplan.js): hold oven i hinanden, haller og baner
const { test } = require('node:test');
const assert = require('node:assert/strict');
const U = require('../../../frontend/js/ugeplan.js');
const traening = require('../../config/traening');

const S = { saeson_start: '2026-08-01', saeson_slut: '2027-06-30' };
const hold = (id, navn, tider, ekstra = {}) => ({ id, navn, gruppe: 'ungdom', ...S, ...ekstra, tider });
const tid = (ugedag, fra, til, baner, hal = '') => ({ ugedag, fra, til, baner, hal });

test('baner læses fra fri tekst', () => {
    assert.deepEqual(U.baner('1–4'), [1, 2, 3, 4]);
    assert.deepEqual(U.baner('bane 1, 3-4'), [1, 3, 4]);
    assert.deepEqual(U.baner('6-5'), [5, 6]);
    assert.equal(U.baner(''), null);
    assert.equal(U.baner('den store sal'), null);
});

test('to hold ligger kun oven i hinanden på samme bane, i samme hal, på samme tid', () => {
    const a = hold(1, 'U9', [tid(1, '16:00', '17:00', '1-3')]);
    const b = hold(2, 'U11', [tid(1, '16:30', '18:00', '3-6')]);
    assert.deepEqual(U.sammenfald([a, b]).map(U.sammenfaldTekst), ['U9 og U11 ligger begge på bane 3 mandag 16.30–17.00']);
    // Hver sine baner i samme hal på samme tid er i orden
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(1, '16:00', '17:00', '4-6')])]), []);
    // Lige efter hinanden, en anden dag eller en sæson, der er slut: i orden
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(1, '17:00', '18:00', '1-3')])]), []);
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(2, '16:00', '17:00', '1-3')])]), []);
    assert.deepEqual(U.sammenfald([a, hold(2, 'Sidste år', [tid(1, '16:00', '17:00', '1-3')], { saeson_start: '2025-08-01', saeson_slut: '2026-06-30' })]), []);
    // Kendes banen ikke, kan vi ikke vide det
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(1, '16:00', '17:00', '')])]), []);
    // Et hold rammer ikke sig selv
    assert.deepEqual(U.sammenfald([hold(1, 'U9', [tid(1, '16:00', '17:00', '1'), tid(1, '16:30', '17:30', '1')])]), []);
});

test('flere haller: samme bane i hver sin hal er to forskellige baner', () => {
    const a = hold(1, 'U9', [tid(1, '16:00', '17:00', '1-2', 'Hal 1')]);
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(1, '16:00', '17:00', '1-2', 'Hal 2')])]), []);
    assert.deepEqual(U.sammenfald([a, hold(2, 'U11', [tid(1, '16:00', '17:00', '2', 'Hal 1')])]).map(U.sammenfaldTekst),
        ['U11 og U9 ligger begge på bane 2 i Hal 1 mandag 16.00–17.00']);
});

test('en bane, hallen ikke har, bliver fundet', () => {
    const haller = [{ navn: 'Hal 1', baner: 5 }, { navn: 'Hal 2', baner: 2 }];
    const h = [hold(1, 'U9', [tid(1, '16:00', '17:00', '4-6', 'Hal 1'), tid(3, '16:00', '17:00', '1-2', 'Hal 2')]), hold(2, 'U11', [tid(2, '16:00', '17:00', '9')])];
    assert.deepEqual(U.udenforHallen(h, haller).map(U.udenforTekst), ['U9 står på bane 6 mandag 16.00, men Hal 1 har kun 5 baner']);
    // Med kun én hal gælder den også tider uden hal
    assert.deepEqual(U.udenforHallen(h, [haller[1]]).map(u => u.blok.hold), ['U11']);
    assert.deepEqual(U.udenforHallen(h, []), []);
});

test('ugeplanen viser hold, tider, hal og baner — og markerer dem, der rammer hinanden', () => {
    const h = [hold(1, 'U9 <b>', [tid(1, '16:00', '17:00', '1-3', 'Hal 1')]), hold(2, 'Senior', [tid(1, '16:30', '18:00', '3', 'Hal 1'), tid(4, '19:00', '21:00', '')], { gruppe: 'senior' })];
    const html = U.html(h);
    assert.ok(html.includes('U9 &lt;b&gt;') && !html.includes('<b>'), 'navne kan ikke blive til HTML');
    assert.deepEqual([...html.matchAll(/<h3>(\w+)<\/h3>/g)].map(m => m[1]), ['Mandag', 'Torsdag']);
    assert.equal((html.match(/up-blok--ramt/g) || []).length, 2);
    assert.ok(html.includes(`Hal 1 · ${U.baneTekst('1-3')}`) && html.includes('19.00–21.00') && html.includes('Ungdom') && html.includes('Senior'));
    assert.ok(!/bane\u00a0/i.test(U.html(h, { medBaner: false })));
    assert.match(U.html([]), /ingen træningstider/);
});

test('haller: navn og antal baner, og hallen står i holdets tidstekst', () => {
    assert.deepEqual(traening.normaliserHaller([{ navn: ' Hal 1 ', baner: '5' }, { navn: '', baner: '' }, { navn: 'Hal 2', baner: 2 }]).value, [{ navn: 'Hal 1', baner: 5 }, { navn: 'Hal 2', baner: 2 }]);
    for (const skidt of [[{ navn: 'A', baner: 0 }], [{ navn: '', baner: 3 }], [{ navn: 'A', baner: 2 }, { navn: 'a', baner: 2 }], [{ navn: 'A|B', baner: 2 }]]) assert.ok(traening.normaliserHaller(skidt).error);
    assert.deepEqual(traening.normaliserHaller(null).value, []);
    assert.equal(traening.tiderTekst([tid(1, '16:00', '17:00', '1-3', 'Hal 2'), tid(3, '16:00', '17:00', '1-3', 'Hal 2')]), 'Mandag og onsdag 16.00–17.00 · Hal 2 · bane 1-3');
    assert.equal(traening.tiderTekst([tid(1, '16:00', '17:00', '1-3')]), 'Mandag 16.00–17.00 · bane 1-3');
    assert.equal(traening.normaliserHold({ navn: 'U9', tider: [{ ugedag: 1, fra: '16.00', til: '17.00', baner: '1', hal: 'Hal 2' }] }, '2026-12-28').value.tider[0].hal, 'Hal 2');
});

test('banen står på én linje: "bane 1–3" uden steder, hvor teksten kan knække', () => {
    assert.equal(U.baneTekst('1-3'), 'bane\u00a01\u2060–\u20603');
    assert.equal(U.baneTekst('1 – 3'), U.baneTekst('1-3'));
    assert.equal(U.baneTekst('5'), 'bane\u00a05');
    assert.equal(U.baneTekst('midterbanen'), 'midterbanen');
    assert.equal(U.baneTekst(''), '');
    // Uden hal begynder linjen med banen
    assert.ok(U.html([{ id: 1, navn: 'U9', gruppe: 'ungdom', tider: [{ ugedag: 1, fra: '16:00', til: '17:00', baner: '2', hal: '' }] }]).includes('>Bane\u00a02<'));
});

// ── Tavlen til næste sæson: samme hal på samme tid, og en træner to steder ──

test('tavlen: to hold i samme hal på samme tid, også når banerne ikke står der', () => {
    const h = [hold(1, 'U11', [tid(1, '17:00', '18:00', '', 'Hal 1')]), hold(2, 'U13', [tid(1, '17:30', '19:00', '1-2', 'Hal 1')]),
        hold(3, 'U15', [tid(1, '17:00', '18:00', '', 'Hal 2')]), hold(4, 'U17', [tid(2, '17:00', '18:00', '', 'Hal 1')])];
    const s = U.halSammenfald(h);
    assert.equal(s.length, 1);
    assert.equal(U.halSammenfaldTekst(s[0]), 'U11 og U13 ligger begge i Hal 1 mandag 17.30–18.00');
    // Den almindelige ugeplan advarer ikke her, fordi banerne ikke kendes på begge hold
    assert.equal(U.sammenfald(h).length, 0);
});

test('tavlen: hold på hver sine baner deler hallen, og fælles baner nævnes', () => {
    assert.equal(U.halSammenfald([hold(1, 'A', [tid(3, '18:00', '19:00', '1-2', 'Hal 1')]), hold(2, 'B', [tid(3, '18:00', '19:00', '3-5', 'Hal 1')])]).length, 0);
    const s = U.halSammenfald([hold(1, 'A', [tid(3, '18:00', '19:00', '1-3')]), hold(2, 'B', [tid(3, '18:30', '20:00', '3-5')])]);
    assert.equal(U.halSammenfaldTekst(s[0]), 'A og B ligger på samme tid på bane 3 onsdag 18.30–19.00');
    // Et hold ligger ikke oven i sig selv, og hold lige efter hinanden er i orden
    assert.equal(U.halSammenfald([hold(1, 'A', [tid(1, '17:00', '18:00', ''), tid(1, '17:30', '18:30', '')]), hold(2, 'B', [tid(1, '18:30', '19:30', '')])]).length, 0);
});

test('tavlen: en træner, der står på to hold på samme tid', () => {
    const h = [hold(1, 'U11', [tid(1, '17:00', '18:00', '', 'Hal 1')], { traenere: [3] }), hold(2, 'U13', [tid(1, '17:30', '19:00', '', 'Hal 2')], { traenere: [3, 4] }),
        hold(3, 'Senior', [tid(1, '19:00', '20:00', '', 'Hal 1')], { traenere: [3], medlemstraenere: [7] }), hold(4, 'Motion', [tid(1, '19:30', '21:00', '', 'Hal 2')], { medlemstraenere: [7] })];
    const s = U.traenerSammenfald(h, new Map([['b3', 'Carl Holm'], ['m7', 'Dorte Dam']]));
    assert.deepEqual(s.map(U.traenerSammenfaldTekst), ['Carl Holm står på både U11 og U13 mandag 17.30–18.00', 'Dorte Dam står på både Senior og Motion mandag 19.30–20.00']);
});

test('tavlen: uden valgte trænere bruges navnene i tekstfeltet', () => {
    const h = [hold(1, 'U11', [tid(4, '17:00', '18:00', '')], { traener: 'Bo og Anna' }), hold(2, 'U13', [tid(4, '17:00', '18:00', '')], { traener: 'anna, Erik' }),
        hold(5, 'Senior', [tid(5, '19:00', '20:00', '')], { traener: 'Anne-Marie Holm' }), hold(6, 'Motion', [tid(5, '19:30', '20:30', '')], { traener: 'anne-marie holm' }),
        hold(3, 'U15', [tid(4, '17:00', '18:00', '')], { traener: '' }), hold(4, 'U17', [tid(4, '17:00', '18:00', '')], { traener: '' })];
    assert.deepEqual(U.traenerSammenfald(h).map(U.traenerSammenfaldTekst), ['Anna står på både U11 og U13 torsdag 17.00–18.00',
        // Navnet skrives, som klubben har skrevet det på holdet
        'Anne-Marie Holm står på både Senior og Motion fredag 19.30–20.00']);
});
