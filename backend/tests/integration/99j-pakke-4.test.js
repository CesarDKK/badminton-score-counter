/**
 * Pakke 4 gennem databasen: skade og W.O. tastet på tabletten meldes ind på
 * delkampen eller turneringskampen med det samme — og aldrig på en forkert kamp.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken } = require('./faelles');

let K, tablet1, tablet2;
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const resultat = (bane, token, body) => kald(`/api/game-states/${bane}/result`, { method: 'POST', host: K.host, token, body });
const p = (name, score = 0, games = 0) => ({ name, score, games });
const historik = () => rodQuery(K.db, 'SELECT * FROM match_history ORDER BY id');

before(async () => {
    K = await opretKlub('pakkefire', 'Pakke 4-klubben');
    tablet1 = await enhedsToken(K, 'court/1');
    tablet2 = await enhedsToken(K, 'court/2');
});

test('uden en kamp på banen kan intet tastes', async () => {
    assert.equal((await resultat(1, tablet1, { sets: [], winner: 1, walkover: true })).status, 409);
});

test('holdkamp: skade giver sættene, den valgte vinder og en række i historikken', async () => {
    const r = await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: 'Hjem', team2Name: 'Ude', games: [
        { category: 'HS1', team1Player1: 'Anna', team2Player1: 'Berit' }] });
    assert.ok(r.status < 300, JSON.stringify(r.body));
    const id = r.body.id;
    const [g] = await rodQuery(K.db, 'SELECT id FROM team_match_games WHERE team_match_id = ?', [id]);
    const t = await admin(`/api/team-matches/${id}/games/${g.id}`, 'PUT', { courtNumber: 1, status: 'active' });
    assert.equal(t.status, 200, JSON.stringify(t.body));
    // Anna fører, men må stoppe: Berit vinder
    const s = await kald('/api/game-states/1', { method: 'PUT', host: K.host, token: tablet1, body: { player1: p('Anna', 9, 1), player2: p('Berit', 4, 0), matchStartTime: 'now' } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    // uden login: nej
    assert.ok([401, 403].includes((await resultat(1, null, { sets: [[15, 7], [9, 4]], winner: 2 })).status));
    const x = await resultat(1, tablet1, { sets: [[15, 7], [9, 4]], winner: 2 });
    assert.equal(x.status, 200, JSON.stringify(x.body));
    assert.equal(x.body.outcome, 'ended_early');
    const [d] = await rodQuery(K.db, 'SELECT * FROM team_match_games WHERE id = ?', [g.id]);
    assert.equal(d.status, 'finished');
    assert.equal(d.winner_team, 2);
    assert.equal(d.set_scores, 'Anna 15-7 Berit, Anna 9-4 Berit (afsluttet før tid)');
    const h = await historik();
    assert.equal(h.length, 1);
    assert.equal(h[0].winner_name, 'Berit');
    // kun én type stævne ad gangen
    assert.equal((await admin(`/api/team-matches/${id}/finish`, 'PUT')).status, 200);
});

test('turnering: W.O. meldes ind, står ikke i historikken, og banen kan ryddes bagefter', async () => {
    const id = (await admin('/api/tournaments', 'POST', { name: 'T' })).body.id;
    const m = await admin(`/api/tournaments/${id}/matches`, 'POST', { label: 'HS A', doubles: false, side1Player1: 'Carl', side2Player1: 'Dorte' });
    assert.ok(m.status < 300, JSON.stringify(m.body));
    const [k] = await rodQuery(K.db, 'SELECT id FROM tournament_matches WHERE tournament_id = ?', [id]);
    const t = await admin(`/api/tournaments/${id}/matches/${k.id}`, 'PUT', { courtNumber: 2, status: 'active' });
    assert.equal(t.status, 200, JSON.stringify(t.body));
    // Carl møder ikke op: tabletten har intet gemt endnu, og side 1 står til venstre
    const x = await resultat(2, tablet2, { sets: [], winner: 2, walkover: true });
    assert.equal(x.status, 200, JSON.stringify(x.body));
    const hent = async () => (await rodQuery(K.db, 'SELECT * FROM tournament_matches WHERE id = ?', [k.id]))[0];
    let r = await hent();
    assert.deepEqual([r.status, r.winner_team, r.set_scores], ['finished', 2, 'W.O.']);
    assert.equal((await historik()).length, 1);
    assert.equal((await kald('/api/game-states/2', { method: 'DELETE', host: K.host, token: tablet2 })).status, 200);
    r = await hent();
    assert.deepEqual([r.status, r.winner_team, r.set_scores], ['finished', 2, 'W.O.']);
});

test('baneforbrug: tal pr. dag for dem med adgang til historikken', async () => {
    assert.equal((await kald('/api/match-history/baneforbrug', { host: K.host })).status, 401);
    assert.equal((await admin('/api/match-history/baneforbrug?fra=x')).status, 400);
    await rodQuery(K.db, "UPDATE match_history SET duration = '30:00'");
    const r = await admin('/api/match-history/baneforbrug');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.kampe, 1);          // W.O. fylder ingen bane
    assert.equal(r.body.dage[0].baner, 1);
    assert.doesNotMatch(JSON.stringify(r.body), /Berit|Anna/);
});

test('står der andre navne på banen, gemmes intet', async () => {
    const id = (await admin('/api/tournaments', 'POST', { name: 'T2' })).body.id;
    await admin(`/api/tournaments/${id}/matches`, 'POST', { label: 'HS B', doubles: false, side1Player1: 'Emma', side2Player1: 'Freja' });
    const [k] = await rodQuery(K.db, 'SELECT id FROM tournament_matches WHERE tournament_id = ?', [id]);
    assert.equal((await admin(`/api/tournaments/${id}/matches/${k.id}`, 'PUT', { courtNumber: 2, status: 'active' })).status, 200);
    assert.equal((await kald('/api/game-states/2', { method: 'PUT', host: K.host, token: tablet2, body: { player1: p('Emma'), player2: p('Freja') } })).status, 200);
    await rodQuery(K.db, "UPDATE game_states gs JOIN courts c ON c.id = gs.court_id SET gs.player1_name = 'Gitte', gs.player2_name = 'Hanne' WHERE c.court_number = 2");
    const x = await resultat(2, tablet2, { sets: [], winner: 1, walkover: true });
    assert.equal(x.status, 409, JSON.stringify(x.body));
    assert.equal(x.body.code, 'names_mismatch');
    const [r] = await rodQuery(K.db, 'SELECT status FROM tournament_matches WHERE id = ?', [k.id]);
    assert.equal(r.status, 'active');
});
