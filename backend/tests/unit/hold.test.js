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
