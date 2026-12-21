/** Den faste hentning af kampdata til forældrenes kalendere (config/holdOpdatering.js). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skalHentes, klubber, opdater } = require('../../config/holdOpdatering');

const hold = [{ noegle: 'U13 A', kampe: [{ iso: '2026-12-20T10:00', spillet: false }, { iso: '2026-11-01T10:00', spillet: true }] }, { noegle: 'U15 B', kampe: [{ iso: '2026-12-21T10:00', spillet: false }] }];

test('skalHentes: om aftenen kun på de delte holds kampdage', () => {
    const n = new Set(['U13 A']);
    assert.equal(skalHentes(hold, n, '2026-12-20', true), true);
    assert.equal(skalHentes(hold, n, '2026-12-21', true), false);
    assert.equal(skalHentes(hold, n, '2026-12-21', false), true);     // resultatet mangler stadig
    assert.equal(skalHentes(hold, n, '2027-01-20', false), false);    // sæsonen er slut for holdet
});

test('opdater: ét kald pr. klub, og en fejl standser ikke de andre', async () => {
    const r = (bp, n) => ({ bp_klub: bp, bp_navn: 'Testby', saeson: '2026', hold_noegle: n });
    const raekker = [r('1', 'U13 A'), r('1', 'U15 B'), r('2', 'U13 A'), r('3', 'U13 A')];
    assert.equal(klubber(raekker).length, 3);
    const kald = [];
    const antal = await opdater(raekker, '2026-12-20', false, async (k, x) => {
        if (k.id === '2') throw new Error('nede');
        kald.push([k.id, x]);
        return k.id === '3' ? { status: 404, json: {} } : { status: 200, json: { data: { hold } } };
    });
    assert.equal(antal, 1);
    assert.deepEqual(kald, [['1', { passiv: '1' }], ['1', { aeldre: '8' }], ['3', { passiv: '1' }]]);
});
