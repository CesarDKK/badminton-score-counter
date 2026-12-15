/** Holdleder: rettigheden, valget af klub hos badmintonplayer.dk og hvilke data-kald der slipper igennem */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const kb = require('../../config/klubBrugere');
const { tolkBpKlub, dataSti } = require('../../routes/hold');

test("'holdleder' er en side-rettighed", () => {
    assert.ok(kb.VALID_PAGE_KEYS.includes('holdleder'));
    assert.deepEqual(kb.normalizePagePermissions(['holdleder']), { value: '["holdleder"]' });
});

test('tolkBpKlub: nummer og navn', () => {
    assert.deepEqual(tolkBpKlub({ id: 1095, navn: ' Lyngby ' }), { value: { id: '1095', navn: 'Lyngby' } });
    assert.ok(tolkBpKlub({ id: '10a', navn: 'Lyngby' }).error);
    assert.ok(tolkBpKlub({ id: '1095', navn: 'L' }).error);
    assert.ok(tolkBpKlub({ id: '1095', navn: 'x'.repeat(121) }).error);
    assert.ok(tolkBpKlub(null).error);
});

test('dataSti: kun de kald, holdleder-siden bruger, sendes videre til stats-backenden', () => {
    assert.equal(dataSti('/opstilling/klub', 'GET'), '/api/opstilling/klub');
    assert.equal(dataSti('/opstilling/modstander', 'GET'), '/api/opstilling/modstander');
    assert.equal(dataSti('/opstilling/point', 'POST'), '/api/opstilling/point');
    assert.equal(dataSti('/jobs/abc-123_X', 'GET'), '/api/jobs/abc-123_X');
    assert.equal(dataSti('/seasons', 'GET'), '/api/seasons');
    assert.equal(dataSti('/clubs', 'GET'), '/api/clubs');
    for (const [sti, metode] of [
        ['/opstilling/point', 'GET'], ['/opstilling/klub', 'POST'], ['/stats', 'GET'], ['/export', 'GET'],
        ['/jobs/../opstilling/klub', 'GET'], ['/jobs/a/b', 'GET'], ['/opstilling/klub/../../x', 'GET'], ['/', 'GET'], ['/seasons', 'DELETE']
    ]) assert.equal(dataSti(sti, metode), null, `${metode} ${sti}`);
});

// ── Gemte opstillinger (config/holdOpstilling.js) ──────────────────────────
const H = require('../../config/holdOpstilling');

test('tolkNoegle: sæson, hold og kampnummer', () => {
    assert.deepEqual(H.tolkNoegle({ saeson: 2026, hold: ' U13|Lyngby 2 ', kampNr: 123456 }).value, { saeson: '2026', hold: 'U13|Lyngby 2', kampNr: '123456' });
    assert.equal(H.tolkNoegle({ saeson: '2026', hold: 'x' }).value.kampNr, '');
    assert.ok(H.tolkNoegle({ saeson: '26', hold: 'x' }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: '' }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: 'x'.repeat(191) }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: 'x', kampNr: "1' OR 1=1" }).error);
});

test('tolkKamp: kun spillernumre slipper igennem', () => {
    const r = H.tolkKamp({
        fmt: '4spillere8', ops: { singler: ['1', 'x', null, 7], doubler: [['1', '2'], ['<b>', '3']] },
        navne: { 1: ' Anna  ', '<script>': 'x', 2: 5 }, koen: { 1: 'K', 2: 'X' }, reserver: { 1: 'ja', 2: '3', 3: 'måske' }, andet: 'væk'
    });
    assert.deepEqual(r.value, {
        fmt: '4spillere8', ops: { singler: ['1', null, null, null], doubler: [['1', '2'], [null, '3']] },
        navne: { 1: 'Anna' }, koen: { 1: 'K' }, reserver: { 1: 'ja', 2: '3' }
    });
    assert.deepEqual(H.tolkKamp({ fmt: '4plus3', ops: { pladser: [['1', '2'], ['3']] } }).value.ops, { pladser: [['1', '2'], ['3']] });
    assert.ok(H.tolkKamp({ fmt: '4plus3', ops: { pladser: [['1', '2', '3']] } }).error);
    assert.ok(H.tolkKamp({ fmt: 'x y', ops: { pladser: [] } }).error);
    assert.ok(H.tolkKamp({ fmt: 'x' }).error);
    assert.ok(H.tolkKamp(null).error);
});

test('tolkStand: sidens adresse-streng, med loft', () => {
    assert.deepEqual(H.tolkStand({ q: 'hold=a&s=1.2' }).value, { q: 'hold=a&s=1.2' });
    assert.ok(H.tolkStand({ q: 'x'.repeat(6001) }).error);
    assert.ok(H.tolkStand({}).error);
});

test('tolkDel: det, forældrene ser — skåret til, uden andet end tekst', () => {
    const r = H.tolkDel({
        hold: 'U13 Lyngby 2', raekke: 'U13 A', dag: 'lørdag 16-01-2027', point: 6344,
        kampe: [{ kl: '10:00', mod: 'Greve 1', hjemme: 1, sted: 'Lyngby Hallen', nr: '123' }, { kl: '12:00' }],
        spillere: ['Anna A', '', 7, 'Bo B'], over: ['Carl C'],
        linjer: [{ plads: '1. single', navne: 'Anna A', id: '1' }, { navne: 'uden plads' }]
    });
    assert.deepEqual(r.value, {
        hold: 'U13 Lyngby 2', raekke: 'U13 A', dag: 'lørdag 16-01-2027',
        kampe: [{ kl: '10:00', mod: 'Greve 1', hjemme: true, sted: 'Lyngby Hallen' }],
        spillere: ['Anna A', 'Bo B'], over: ['Carl C'],
        linjer: [{ plads: '1. single', navne: 'Anna A' }]
    });
    assert.equal(H.tolkDel({ hold: 'x'.repeat(500), linjer: [{ plads: 'a', navne: 'b' }] }).value.hold.length, 120);
    assert.ok(H.tolkDel({ hold: 'U13', linjer: [] }).error);
    assert.ok(H.tolkDel(null).error);
});

test('linket udløber 7 dage efter kampdagen', () => {
    assert.equal(H.tolkDag('2027-01-16'), '2027-01-16');
    assert.equal(H.tolkDag('2027-02-30'), null);
    assert.equal(H.tolkDag('16-01-2027'), null);
    assert.equal(H.delUdloeber('2027-01-16'), '2027-01-23 23:59:59');
    assert.equal(H.delUdloeber('2026-12-28'), '2027-01-04 23:59:59');
});

test('koden i linket: 43 tegn, ny hver gang', () => {
    const a = H.nyKode(), b = H.nyKode();
    assert.ok(H.erKode(a) && H.erKode(b));
    assert.notEqual(a, b);
    assert.equal(H.erKode('kort'), false);
    assert.equal(H.erKode(a + '/'), false);
});

test('erHoldleder: alle sider (NULL) eller holdleder i listen', () => {
    assert.equal(H.erHoldleder(null), true);
    assert.equal(H.erHoldleder('["holdleder","dashboard"]'), true);
    assert.equal(H.erHoldleder('["dashboard"]'), false);
    assert.equal(H.erHoldleder('ikke json'), false);
});
