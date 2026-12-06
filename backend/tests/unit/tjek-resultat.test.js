/**
 * TaellerRegler.tjekResultat — admins manuelle resultat (turnering og holdkamp)
 * må kun tage imod scorer, der kan opstå efter Badminton Danmarks regler.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../../frontend/js/taeller-regler');

test('afviser tredje sæt, når kampen var afgjort efter to (skærmbilledet 13-15, 13-15, 14-16)', () => {
    const t = R.tjekResultat([[13, 15], [13, 15], [14, 16]]);
    assert.equal(t.ok, false);
    assert.equal(t.fejl, 'Kampen var afgjort efter 2 sæt — sæt 3 skal være tomt.');
});

test('ukendt spilletype: 15/21 og 21/30 genkendes, men ikke blandet', () => {
    assert.deepEqual(R.tjekResultat([[15, 13], [15, 9]]), { ok: true, vinder: 1, gameMode: '15' });
    assert.deepEqual(R.tjekResultat([[21, 19], [21, 15]]), { ok: true, vinder: 1, gameMode: '21' });
    assert.deepEqual(R.tjekResultat([[19, 21], [21, 17], [23, 25]]), { ok: true, vinder: 2, gameMode: '21' });
    assert.equal(R.tjekResultat([[15, 10], [21, 10]]).ok, false);
});

test('afviser sæt, der ikke kan opstå', () => {
    for (const s of [[15, 14], [18, 10], [21, 5], [17, 14], [22, 20]]) {
        const t = R.tjekResultat([s, [15, 5]], { gameMode: '15' });
        assert.equal(t.ok, false, `${s} burde afvises`);
        assert.match(t.fejl, /ikke en lovlig score/);
    }
    assert.equal(R.tjekResultat([[21, 20], [16, 14]], { gameMode: '15' }).ok, true);
    assert.equal(R.tjekResultat([[30, 29], [21, 3]], { gameMode: '21' }).ok, true);
    assert.equal(R.tjekResultat([[30, 25], [21, 3]], { gameMode: '21' }).ok, false);
});

test('mangler afgørende sæt', () => {
    assert.equal(R.tjekResultat([[15, 10], [10, 15]], { gameMode: '15' }).fejl, 'Det står 1-1 i sæt — udfyld sæt 3.');
});

test('før tid: sidste sæt må være uafsluttet, men skal kunne nås', () => {
    assert.deepEqual(R.tjekResultat([[15, 10], [7, 4]], { foerTid: true }), { ok: true, vinder: null, gameMode: '15' });
    assert.equal(R.tjekResultat([[15, 10], [14, 15]], { gameMode: '15', foerTid: true }).ok, true);
    assert.equal(R.tjekResultat([[15, 10], [18, 10]], { gameMode: '15', foerTid: true }).ok, false);
    assert.equal(R.tjekResultat([[15, 10], [15, 10]], { gameMode: '15', foerTid: true }).fejl,
        'Kampen blev spillet færdig — slå "Før tid" fra.');
});

test('golden set i holdkamp er ét færdigspillet sæt', () => {
    assert.deepEqual(R.tjekResultat([[15, 12]], { gameMode: '15', setsToWin: 1 }), { ok: true, vinder: 1, gameMode: '15' });
    assert.equal(R.tjekResultat([[14, 12]], { gameMode: '15', setsToWin: 1 }).ok, false);
    assert.equal(R.tjekResultat([[15, 12], [15, 3]], { gameMode: '15', setsToWin: 1 }).fejl, 'Golden set er ét sæt.');
});
