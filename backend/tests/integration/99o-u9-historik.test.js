/**
 * U9-halvbaner: en kamp på halvbane B (bane 103) står som 3B i kamphistorikken —
 * listen giver banens nummer, ikke den interne id i courts.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken } = require('./faelles');

let K;
before(async () => { K = await opretKlub('uniohistorik', 'U9-historik'); });

test('kamphistorikken viser banens nummer, også for halvbane B', async () => {
    const tablet = await enhedsToken(K, 'court/3');
    const delt = await kald('/api/courts/3/u9', { method: 'PUT', host: K.host, token: K.adminToken, body: { delt: true } });
    assert.equal(delt.status, 200, JSON.stringify(delt.body));
    const [b] = await rodQuery(K.db, 'SELECT id FROM courts WHERE court_number = 103');
    assert.notEqual(b.id, 103);

    const kamp = (courtId, winnerName, token) => kald('/api/match-history', { method: 'POST', host: K.host, token, body: {
        courtId, winnerName, loserName: 'Berit', gamesWon: '2-0', duration: '10:00' } });
    assert.equal((await kamp(3, 'Alma', tablet)).status, 200);
    assert.equal((await kamp(103, 'Ditlev', K.adminToken)).status, 200);

    const { status, body } = await kald('/api/match-history/all', { host: K.host, token: K.adminToken });
    assert.equal(status, 200);
    assert.deepEqual(Object.fromEntries(body.map(m => [m.winner_name, m.court_number])), { Alma: 3, Ditlev: 103 });

    // "Ret resultat" svarer med samme felter som listen — admin viste "NaN" som bane
    const ditlev = body.find(m => m.winner_name === 'Ditlev');
    const rettet = await kald(`/api/match-history/${ditlev.id}`, { method: 'PUT', host: K.host, token: K.adminToken, body: {
        side1: 'Ditlev', side2: 'Berit', gameMode: '15', winner: 1, walkover: false, sets: [[15, 9], [15, 7]] } });
    assert.equal(rettet.status, 200, JSON.stringify(rettet.body));
    assert.equal(rettet.body.match.court_number, 103);
    assert.deepEqual(Object.keys(rettet.body.match).sort(), Object.keys(ditlev).sort());
});
