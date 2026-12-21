/**
 * Gennemgangen december 2026, pakke 1, gennem databasen:
 *  - en tablet bundet til en forkert delkamp ændrer intet i holdkampen
 *  - kamphistorik pr. bane kræver login
 *  - de store importkald afvises uden login, før kroppen læses
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken } = require('./faelles');

let K, TM, tablet3, tablet5;
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const delkamp = async (nr) => (await rodQuery(K.db, 'SELECT * FROM team_match_games WHERE team_match_id = ? AND game_number = ?', [TM, nr]))[0];
const saet = (id, body, token) => kald(`/api/team-matches/${TM}/games/${id}`, { method: 'PUT', host: K.host, token, body });

before(async () => {
    K = await opretKlub('pakkeet', 'Pakke 1-klubben');
    tablet3 = await enhedsToken(K, 'court/3');
    tablet5 = await enhedsToken(K, 'court/5');
    const r = await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: 'Hjem', team2Name: 'Ude', games: [
        { category: 'HS1', team1Player1: 'Anna', team2Player1: 'Berit' },
        { category: 'HS2', team1Player1: 'Carl', team2Player1: 'Dorte' }
    ] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    TM = r.body.id;
});

test('HS1 får W.O., HS2 sættes på banen: tabletten, der stadig er på HS1, ændrer intet', async () => {
    const hs1 = await delkamp(1), hs2 = await delkamp(2);
    assert.equal((await saet(hs1.id, { courtNumber: 3, status: 'active' }, K.adminToken)).status, 200);
    assert.equal((await saet(hs1.id, { status: 'finished', winnerTeam: 1, setScores: 'W.O.' }, K.adminToken)).status, 200);
    assert.equal((await saet(hs2.id, { courtNumber: 3, status: 'active' }, K.adminToken)).status, 200);

    const r = await saet(hs1.id, { status: 'finished', winnerTeam: 2, setScores: 'Dorte 21-5 Carl, Dorte 21-7 Carl' }, tablet3);
    assert.equal(r.status, 200);
    assert.equal(r.body.uaendret, true);
    const efter = await delkamp(1);
    assert.equal(efter.winner_team, 1);
    assert.equal(efter.set_scores, 'W.O.');

    // En tablet på en anden bane kan heller ikke afslutte eller frigive HS2
    assert.equal((await saet(hs2.id, { status: 'finished', winnerTeam: 2, setScores: 'x' }, tablet5)).body.uaendret, true);
    assert.equal((await saet(hs2.id, { status: 'pending', courtNumber: null }, tablet5)).body.uaendret, true);
    assert.equal((await delkamp(2)).status, 'active');

    // Banens egen tablet melder som før
    const ok = await saet(hs2.id, { status: 'finished', winnerTeam: 1, setScores: 'Carl 21-5 Dorte, Carl 21-7 Dorte' }, tablet3);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.uaendret, undefined);
    const f = await delkamp(2);
    assert.deepEqual([f.status, f.winner_team], ['finished', 1]);
});

test('kamphistorik pr. bane: 401 uden login, admin kan stadig', async () => {
    for (const sti of ['/api/match-history/3?limit=1000', '/api/match-history/3/latest']) {
        assert.equal((await kald(sti, { host: K.host })).status, 401, sti);
        assert.ok([401, 403].includes((await kald(sti, { host: K.host, token: tablet3 })).status), sti + ' med adgangslink');
        assert.equal((await admin(sti)).status, 200, sti);
    }
});

test('store importkald: 401 uden login; med login går en stor turnering stadig igennem', async () => {
    const stor = { name: 'Stor', matches: [], fyld: 'x'.repeat(300 * 1024) };
    assert.equal((await kald('/api/tournaments/import', { method: 'POST', host: K.host, body: stor })).status, 401);
    // Med login læses de 300 kB (ingen 413) — og ruten svarer på indholdet
    const r = await admin('/api/tournaments/import', 'POST', stor);
    assert.notEqual(r.status, 413);
    assert.notEqual(r.status, 401);
});
