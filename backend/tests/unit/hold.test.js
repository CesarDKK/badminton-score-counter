/** hold.badmintonapp.dk: holdleder-rettigheden og valget af klub hos badmintonplayer.dk */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const kb = require('../../config/klubBrugere');
const { tolkBpKlub } = require('../../routes/hold');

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
