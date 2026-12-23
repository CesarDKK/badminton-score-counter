/**
 * Holdkamp på telefon gennem databasen: to holdledere sætter kampe på samtidig, og en
 * kamp, der ikke er begyndt, flyttes eller tages af banen igen. Alle navne er opdigtede.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub } = require('./faelles');

let K;
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const delkamp = async (id) => (await rodQuery(K.db, 'SELECT * FROM team_match_games WHERE id = ?', [id]))[0];

async function opret(hold, spillere) {
    const r = await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: hold, team2Name: 'Ude', games: [
        { category: 'HS', team1Player1: spillere[0], team2Player1: spillere[1] }] });
    assert.ok(r.status < 300, JSON.stringify(r.body));
    const [g] = await rodQuery(K.db, 'SELECT id FROM team_match_games WHERE team_match_id = ?', [r.body.id]);
    return { id: r.body.id, g: g.id, saet: (body) => admin(`/api/team-matches/${r.body.id}/games/${g.id}`, 'PUT', { status: 'active', ...body }) };
}

test('to holdledere, samme bane: den sidste får besked, og den første bliver stående', async () => {
    K = await opretKlub('hktelefon', 'Telefonklubben');
    const a = await opret('Hold 1', ['Anna', 'Berit']);
    const b = await opret('Hold 2', ['Carl', 'Dorte']);
    assert.equal((await a.saet({ courtNumber: 1, kunLedig: true })).status, 200);
    const r = await b.saet({ courtNumber: 1, kunLedig: true });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'bane_taget');
    assert.deepEqual([(await delkamp(a.g)).status, (await delkamp(a.g)).court_number], ['active', 1]);
    assert.equal((await delkamp(b.g)).status, 'pending');

    // Flyt: til den nye bane først, så ryddes den gamle — kampen bliver på den nye
    assert.equal((await a.saet({ courtNumber: 2, kunLedig: true })).status, 200);
    assert.equal((await admin('/api/game-states/1', 'DELETE')).status, 200);
    assert.deepEqual([(await delkamp(a.g)).status, (await delkamp(a.g)).court_number], ['active', 2]);
    // Bane 1 er fri igen
    assert.equal((await b.saet({ courtNumber: 1, kunLedig: true })).status, 200);

    // Tag af banen: tilbage til "venter"
    assert.equal((await admin('/api/game-states/2', 'DELETE')).status, 200);
    assert.deepEqual([(await delkamp(a.g)).status, (await delkamp(a.g)).court_number], ['pending', null]);
});
