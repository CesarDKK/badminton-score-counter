/**
 * Pakke 5 gennem databasen: natlig oprydning, rettet holdkampresultat, spilleres
 * klubber uden login, adgangslinks med kamera og en klub oprettet på ny.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken, superToken, ADMIN_HOST } = require('./faelles');

let K, tablet;
// Oprydningen køres herfra: slip databasen igen, ellers slutter testkørslen aldrig
after(() => Promise.all([require('../../config/tenantPools').closeAll(), require('../../config/database').pool?.end()]));

const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const p = (name, score = 0) => ({ name, score, games: 0 });
const bane = (nr, body) => kald(`/api/game-states/${nr}`, { method: 'PUT', host: K.host, token: K.adminToken, body });

before(async () => {
    K = await opretKlub('pakkefem', 'Pakke 5-klubben');
    tablet = await enhedsToken(K, 'court/1');
});

test('natlig oprydning: en kamp i gang bliver, en glemt og en tom bane ryddes', async () => {
    for (const nr of [1, 2]) assert.equal((await bane(nr, { player1: p('Anna', 7), player2: p('Berit', 5), matchStartTime: 'now' })).status, 200);
    assert.equal((await bane(3, { player1: p('Carl'), player2: p('Dorte') })).status, 200);
    await rodQuery(K.db, 'UPDATE game_states gs JOIN courts c ON c.id = gs.court_id SET gs.updated_at = NOW() - INTERVAL 2 HOUR WHERE c.court_number = 2');
    for (const nr of [1, 2]) await rodQuery(K.db, `INSERT INTO device_tokens (token, name, destination, token_type, court_number) VALUES ('qr${nr}', 'QR', 'court/${nr}', 'match_session', ${nr})`);
    const { runWithTenant } = require('../../config/tenantPools');
    await runWithTenant(K.db, () => require('../../scheduler').resetDatabase(K.db));
    const igen = await rodQuery(K.db, 'SELECT c.court_number AS nr, gs.player1_score AS s FROM game_states gs JOIN courts c ON c.id = gs.court_id');
    assert.deepEqual(igen.map(x => [x.nr, x.s]), [[1, 7]]);
    assert.deepEqual((await rodQuery(K.db, "SELECT court_number AS nr FROM device_tokens WHERE token_type = 'match_session'")).map(x => x.nr), [1]);
});

test('spilleres klubber: alle med adgang, uden login kun dem, der spiller nu', async () => {
    await rodQuery(K.db, "INSERT INTO tournaments (name, status) VALUES ('Gammelt stævne', 'finished')");
    const [{ id }] = await rodQuery(K.db, 'SELECT MAX(id) AS id FROM tournaments');
    await rodQuery(K.db, `INSERT INTO tournament_player_clubs (tournament_id, player_name, club) VALUES (${id}, 'Anna', 'Klub A'), (${id}, 'Ikke Her', 'Klub B')`);
    const navne = async (token) => (await kald('/api/player-clubs', { host: K.host, token })).body.map(x => x.name).sort();
    assert.deepEqual(await navne(), ['Anna']);
    assert.deepEqual(await navne('ugyldigt'), ['Anna']);
    assert.deepEqual(await navne(tablet), ['Anna', 'Ikke Her']);
    assert.deepEqual(await navne(K.adminToken), ['Anna', 'Ikke Her']);
});

test('rettes et færdigt holdkampresultat, står tiderne fast', async () => {
    const tm = await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: 'A', team2Name: 'B', games: [{ category: 'HS', team1Player1: 'Ea', team2Player1: 'Bo' }] });
    assert.ok(tm.status < 300, JSON.stringify(tm.body));
    const [g] = await rodQuery(K.db, 'SELECT id FROM team_match_games ORDER BY id DESC LIMIT 1');
    const ret = (b) => admin(`/api/team-matches/${tm.body.id}/games/${g.id}`, 'PUT', b);
    assert.equal((await ret({ status: 'finished', winnerTeam: 1, setScores: '15-3 15-3' })).status, 200);
    await rodQuery(K.db, `UPDATE team_match_games SET started_at = '2026-12-01 10:00:00', finished_at = '2026-12-01 10:30:00' WHERE id = ${g.id}`);
    assert.equal((await ret({ status: 'finished', winnerTeam: 2, setScores: '3-15 3-15' })).status, 200);
    const [r] = await rodQuery(K.db, `SELECT winner_team, TIMESTAMPDIFF(MINUTE, started_at, finished_at) AS min, finished_at < '2026-12-02' AS gammel FROM team_match_games WHERE id = ${g.id}`);
    assert.deepEqual([r.winner_team, r.min, r.gammel], [2, 30, 1]);
});

test('Tablets og TV uden Livestream: adressen på et link med kamera er skjult', async () => {
    const jwt = require('jsonwebtoken');
    const nyt = async (d) => (await admin('/api/device-tokens', 'POST', { name: d, destination: d })).body;
    const [kamera, uden] = [await nyt('tv/4'), await nyt('tv/5')];
    assert.ok(kamera.token && !('har_kamera' in kamera));
    await rodQuery(K.db, `UPDATE device_tokens SET camera_court = 4 WHERE id = ${kamera.id}`);
    const { iat, exp, ...mig } = jwt.decode(K.adminToken);
    await rodQuery(K.db, `UPDATE club_admins SET page_permissions = '["devicetokens"]' WHERE id = ${mig.id}`);
    try {
        const l = (await admin('/api/device-tokens')).body;
        const find = (id) => l.find(x => x.id === id);
        assert.equal(find(kamera.id).token, null);
        assert.equal(find(kamera.id).adresseSkjult, true);
        assert.equal(find(uden.id).token, uden.token);
        await admin(`/api/device-tokens/${kamera.id}`, 'DELETE');
        assert.equal((await admin(`/api/device-tokens/${kamera.id}/genaktiver`, 'PUT')).body.token, null);
        const s = await rodQuery(K.db, `SELECT id, kamera_spaerret AS s FROM device_tokens WHERE id IN (${kamera.id}, ${uden.id}) ORDER BY id`);
        assert.deepEqual(s.map(x => x.s), [0, 1]);
    } finally {
        await rodQuery(K.db, `UPDATE club_admins SET page_permissions = NULL WHERE id = ${mig.id}`);
    }
    assert.ok((await admin('/api/device-tokens')).body.find(x => x.id === kamera.id).token);
});

test('for mange forkerte kodeord på én bruger spærrer på tværs af adresser', async () => {
    const login = (ip) => kald('/api/club-admin/login', { method: 'POST', host: K.host, ekstra: { "CF-Connecting-IP": ip }, body: { username: 'findes-ikke', password: 'forkert' } });
    const svar = [];
    for (let i = 1; i <= 16; i++) svar.push((await login(`203.0.113.${i}`)).status);
    assert.deepEqual([svar[0], svar[14], svar[15]], [401, 401, 429]);
});

test('klubben oprettet på ny på samme adresse: gamle sessioner virker ikke', async () => {
    const skriv = () => kald('/api/game-states/1/taeller', { method: 'POST', host: K.host, token: tablet, body: { id: 'enhed-1234', navn: 'Tablet' } });
    assert.notEqual((await skriv()).status, 401);
    await rodQuery('badminton_master', "UPDATE clubs SET created_at = NOW() + INTERVAL 1 HOUR WHERE subdomain = 'pakkefem'");
    // Klub-opslaget huskes i 30 s, men glemmes, når klubben slås fra og til
    for (let i = 0; i < 2; i++) assert.equal((await kald(`/api/super-admin/clubs/${K.id}/toggle`, { method: 'PUT', host: ADMIN_HOST, token: await superToken() })).status, 200);
    assert.equal((await skriv()).status, 401);
    assert.equal((await admin('/api/device-tokens')).status, 401);
});
