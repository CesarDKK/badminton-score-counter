/**
 * Betaling: reglerne for pris og rabat ved flere hold, betalingsteksten og
 * linket til MobilePay (config/betaling.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../../config/betaling');
const { normaliser, aktiveDele } = require('../../config/klubstyring');

const k = (id, fuld_pris, rabat, betalt = 0) => ({ id, fuld_pris, rabat, betalt });
const regn = (krav) => Object.fromEntries([...b.beregn(krav)].map(([id, v]) => [id, [v.pris, v.rest]]));

test('sæsonen skifter 1. juli', () => {
    assert.equal(b.saeson('2027-06-30'), '2026/27');
    assert.equal(b.saeson('2026-12-31'), '2026/27');
    assert.equal(b.saeson('2027-07-01'), '2027/28');
    assert.equal(b.saeson('2100-06-30'), '2099/00');
});

test('ét hold koster fuld pris, med eller uden rabat-flueben', () => {
    assert.deepEqual(regn([k(1, 800, true)]), { 1: [800, 800] });
    assert.deepEqual(regn([k(1, 800, false)]), { 1: [800, 800] });
    assert.deepEqual(regn([]), {});
});

test('flere rabathold: det dyreste fuldt, resten til halv pris — uanset rækkefølgen', () => {
    assert.deepEqual(regn([k(1, 800, true), k(2, 1000, true)]), { 1: [400, 400], 2: [1000, 1000] });
    assert.deepEqual(regn([k(1, 1000, true), k(2, 800, true)]), { 1: [1000, 1000], 2: [400, 400] });
    assert.deepEqual(regn([k(1, 800, true), k(2, 800, true), k(3, 500, true)]), { 1: [800, 800], 2: [400, 400], 3: [250, 250] }, 'lige dyre: det første fuldt');
    assert.deepEqual(regn([k(1, 795, true), k(2, 1000, true)])[1], [398, 398], 'en skæv pris rundes op');
});

test('hold med altid fuld pris: de koster fuldt, og rabatholdene bliver til halv pris', () => {
    assert.deepEqual(regn([k(1, 1200, false), k(2, 800, true)]), { 1: [1200, 1200], 2: [400, 400] });
    assert.deepEqual(regn([k(1, 1200, false), k(2, 900, false)]), { 1: [1200, 1200], 2: [900, 900] }, 'to fulde hold giver ingen rabat');
    assert.deepEqual(regn([k(1, 300, false), k(2, 800, true), k(3, 1000, true)]), { 1: [300, 300], 2: [400, 400], 3: [500, 500] });
});

test('betalt: resten regnes ud, og for meget betalt går til medlemmets andre krav', () => {
    assert.deepEqual(regn([k(1, 800, true, 800)]), { 1: [800, 0] });
    // Betalte fuld pris for hold 1; så kom det dyrere hold 2 til, og hold 1 blev til halv pris
    assert.deepEqual(regn([k(1, 800, true, 800), k(2, 1000, true)]), { 1: [400, 0], 2: [1000, 600] });
    assert.deepEqual(regn([k(1, 800, true, 800), k(2, 1000, true, 600)]), { 1: [400, 0], 2: [1000, 0] });
    assert.deepEqual(regn([k(1, 800, true, 300)]), { 1: [800, 500] }, 'delvis betalt');
});

test('beregnAlle: hvert medlem og hver sæson for sig — ingen søskenderabat', () => {
    const alle = b.beregnAlle([
        { ...k(1, 800, true), medlem_id: 1, saeson: '2026/27' }, { ...k(2, 800, true), medlem_id: 2, saeson: '2026/27' },
        { ...k(3, 600, true), medlem_id: 1, saeson: '2026/27' }, { ...k(4, 600, true), medlem_id: 1, saeson: '2027/28' }
    ]);
    assert.deepEqual([1, 2, 3, 4].map(id => alle.get(id).pris), [800, 800, 300, 600]);
});

test('tilbud: hvad et nyt hold koster oven i de hold, medlemmet har', () => {
    assert.deepEqual(b.tilbud([], { pris: 800, rabat: true }), { fuld: 800, betal: 800 });
    assert.deepEqual(b.tilbud([k(1, 800, true)], { pris: 1000, rabat: true }), { fuld: 1000, betal: 600 }, 'samme samlede pris, uanset hvad man tog først');
    assert.deepEqual(b.tilbud([k(1, 1000, true)], { pris: 800, rabat: true }), { fuld: 800, betal: 400 });
    assert.deepEqual(b.tilbud([k(1, 800, true)], { pris: 1200, rabat: false }), { fuld: 1200, betal: 800 }, 'det fulde hold gør rabatholdet til halv pris');
    assert.deepEqual(b.tilbud([k(1, 1200, false)], { pris: 900, rabat: false }), { fuld: 900, betal: 900 });
});

test('framelding: kun et krav uden betaling forsvinder, og de andre hold kan miste rabatten', () => {
    const kan = (krav, idag) => b.bortfalder(krav, '2026-09-01', idag);
    assert.deepEqual([kan(k(1, 800, true), '2026-09-01'), kan(k(1, 800, true, 100), '2026-09-01'), kan({ ...k(1, 800, true), arrangement_id: 3 }, '2026-09-01')], [true, false, false]);
    assert.deepEqual([kan(k(1, 800, true), '2026-08-01'), kan(k(1, 800, true), '2026-10-31'), kan(k(1, 800, true), '2026-11-01')], [true, true, false], 'til og med dagen før 2 måneder');
    assert.deepEqual([b.plusMaaneder('2026-12-31', 2), b.plusMaaneder('2026-11-15', 2)], ['2027-02-28', '2027-01-15']);
    assert.equal(b.merePaaAndre([k(1, 800, true)], 1), 0, 'ingen andre hold');
    assert.equal(b.merePaaAndre([k(1, 800, true), k(2, 1000, true)], 2), 400, 'det andet hold er alene igen: fuld pris');
    assert.equal(b.merePaaAndre([k(1, 800, true, 800), k(2, 1000, true)], 2), 0, 'det andet var betalt fuldt i forvejen');
    assert.equal(b.merePaaAndre([k(1, 800, true, 400), k(2, 1000, true)], 2), 400, 'det andet var betalt til halv pris');
    assert.equal(b.merePaaAndre([k(1, 800, true), k(2, 1000, true)], 1), 0, 'det dyreste kostede fuld pris hele tiden');
});

test('holdets pris: hele kroner, og rabat kun på et hold med en pris', () => {
    assert.deepEqual(b.normaliserPris({ pris: '800', rabat: true }), { pris: 800, rabat: true });
    assert.deepEqual(b.normaliserPris({ pris: '', rabat: true }), { pris: 0, rabat: false });
    assert.deepEqual(b.normaliserPris({}), { pris: 0, rabat: false });
    for (const pris of ['-1', '12,5', 'abc', '50001']) assert.ok(b.normaliserPris({ pris }).error, pris);
});

test('MobilePay: nummer på 5 eller 6 cifre, link med beløb og låst tekst', () => {
    assert.deepEqual(b.tolkNummer(' 12 34 56 '), { nummer: '123456' });
    assert.deepEqual(b.tolkNummer(''), { nummer: '' });
    for (const n of ['1234', '1234567', '20112233', 'abcde']) assert.ok(b.tolkNummer(n).error, n);
    assert.equal(b.tekst(41), 'K-1041');
    const link = new URL(b.mobilepayLink('123456', 600, b.tekst(41)));
    assert.equal(link.host, 'qr.mobilepay.dk', 'adressen, MobilePay-appens scanner genkender');
    assert.equal(link.pathname, '/paymentlink');
    assert.deepEqual(Object.fromEntries(link.searchParams), { phone: '123456', amount: '600', comment: 'K-1041', lock: '1' });
    assert.equal(b.mobilepayLink('', 600, 'K-1'), null, 'uden nummer er der intet link');
    assert.equal(b.mobilepayLink('123456', 0, 'K-1'), null);
    assert.equal(b.kr(12500), '12.500 kr.');
});

test('kontakten: Betaling tager Træningshold og Medlemmer med', () => {
    assert.deepEqual(normaliser({ aktiv: true, dele: ['betaling'] }).dele, ['medlemmer', 'traening', 'betaling']);
    assert.deepEqual(aktiveDele({ klubstyring: 1, klubstyring_dele: 'medlemmer,traening,betaling' }), ['medlemmer', 'traening', 'betaling']);
});

// ── Én betalingsdato pr. sæson ──
test('normaliserBetalingsdato: sæson, dato og grænser', () => {
    const { normaliserBetalingsdato: n } = require('../../config/betaling');
    const s = ['2026/27', '2027/28'];
    assert.deepEqual(n({ saeson: '2027/28', dato: '2027-09-01' }, '2027-01-01', s), { value: { saeson: '2027/28', dato: '2027-09-01' } });
    assert.deepEqual(n({ saeson: '2027/28', dato: '' }, '2027-01-01', s), { value: { saeson: '2027/28', dato: null } });
    assert.ok(n({ saeson: '2028/29', dato: '2028-09-01' }, '2027-01-01', s).error);
    assert.ok(n({ saeson: '2026/27', dato: '2026-12-31' }, '2027-01-01', s).error, 'ikke før i dag');
    assert.ok(n({ saeson: '2026/27', dato: '2027-07-01' }, '2027-01-01', s).error, 'ikke efter sæsonen');
    assert.ok(n({ saeson: '2027/28', dato: '2027-02-30' }, '2027-01-01', s).error);
    assert.ok(n({ saeson: '2027/28', dato: 20270901 }, '2027-01-01', s).error);
});

test('senere: kun kontingent, og til og med selve dagen', () => {
    const { senere } = require('../../config/betaling');
    assert.equal(senere({ arrangement_id: 0, forfalder: '2027-09-01' }, '2027-08-31'), true);
    assert.equal(senere({ arrangement_id: 0, forfalder: '2027-09-01' }, '2027-09-01'), true);
    assert.equal(senere({ arrangement_id: 0, forfalder: '2027-09-01' }, '2027-09-02'), false);
    assert.equal(senere({ arrangement_id: 0, forfalder: null }, '2027-08-31'), false);
    assert.equal(senere({ arrangement_id: 7, forfalder: '2027-09-01' }, '2027-08-31'), false);
});
