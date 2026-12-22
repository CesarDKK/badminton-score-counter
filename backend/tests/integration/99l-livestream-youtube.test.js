/**
 * Livestream hele vejen: TV-PC'ens forespørgsler mod serveren og en efterligning
 * af YouTube (adresserne sættes i koer.js) — hvilke kampe sendes, hver sin video,
 * stop, udløbet adgang og ny forbindelse. Alle navne og nøgler er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { kald, rodQuery, opretKlub, enhedsToken, superToken, ADMIN_HOST } = require('./faelles');

const PORT = Number(process.env.TEST_PORT || 3999);
const Y = { udsendelser: new Map(), nr: 0, afvis: false, loginAfvist: false };
const google = http.createServer((req, res) => {
    const dele = [];
    req.on('data', d => dele.push(d));
    req.on('end', () => {
        const krop = Buffer.concat(dele).toString();
        const u = new URL(req.url, 'http://x');
        const svar = (status, j) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(j ? JSON.stringify(j) : ''); };
        if (u.pathname === '/revoke') return svar(200, {});
        if (u.pathname === '/token') {
            const f = new URLSearchParams(krop);
            if (f.get('grant_type') === 'refresh_token' && Y.loginAfvist) return svar(400, { error: 'invalid_grant' });
            if (f.get('code') === 'badmintonapp-tjek') return svar(400, { error: 'invalid_grant' });
            return svar(200, { access_token: 'adgang', refresh_token: 'forny', expires_in: 3600 });
        }
        if (Y.afvis) return svar(401, { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } });
        const id = u.searchParams.get('id');
        const b = Y.udsendelser.get(id);
        if (u.pathname === '/v3/channels') return svar(200, { items: [{ id: 'kanal-1', snippet: { title: 'Testkanal' } }] });
        if (u.pathname === '/v3/liveStreams') return svar(200, { id: 's1', cdn: { ingestionInfo: { streamName: 'opdigtet-noegle', ingestionAddress: 'rtmp://x/live2' } } });
        if (u.pathname === '/v3/liveBroadcasts' && req.method === 'POST') {
            const ny = `udsendelse${++Y.nr}`;
            Y.udsendelser.set(ny, { titel: JSON.parse(krop).snippet.title, status: 'live' });
            return svar(200, { id: ny });
        }
        if (u.pathname === '/v3/liveBroadcasts' && req.method === 'DELETE') { b.status = 'slettet'; return svar(204); }
        if (u.pathname === '/v3/liveBroadcasts') return svar(200, { items: b && b.status !== 'slettet' ? [{ status: { lifeCycleStatus: b.status } }] : [] });
        if (u.pathname.endsWith('/transition')) b.status = u.searchParams.get('broadcastStatus');
        return svar(200, {});
    });
});

let K, pcToken, tablet;
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const spil = async (navn1, navn2, ekstra = {}) => {
    const r = await admin('/api/game-states/1', 'PUT', { player1: { name: navn1, score: 5, games: 0 }, player2: { name: navn2, score: 3, games: 0 }, matchStartTime: 'now', ...ekstra });
    assert.equal(r.status, 200, JSON.stringify(r.body));
};
const afgjort = () => rodQuery(K.db, 'UPDATE game_states gs JOIN courts c ON c.id = gs.court_id SET gs.match_completed = 1, gs.match_end_time = UTC_TIMESTAMP(), gs.updated_at = NOW() WHERE c.court_number = 1');
const igang = () => rodQuery(K.db, 'UPDATE game_states gs JOIN courts c ON c.id = gs.court_id SET gs.match_completed = 0, gs.match_end_time = NULL, gs.player1_score = gs.player1_score + 1, gs.updated_at = NOW() WHERE c.court_number = 1');
const ryd = () => rodQuery(K.db, 'DELETE gs FROM game_states gs JOIN courts c ON c.id = gs.court_id WHERE c.court_number = 1');
const pc = async (sender = true) => (await kald('/api/livestream/pc', { method: 'POST', host: K.host, ekstra: { 'X-Adgangslink': pcToken },
    body: { navn: 'pc', kamera: 'Testkamera', sender } })).body;
const pcFlere = async (n) => { let r; for (let i = 0; i < n; i++) r = await pc(); return r; };
const paaTablet = (hvad, method = 'POST') => kald(`/api/livestream/bane/1${hvad}`, { method, host: K.host, token: tablet });
const raekke = async () => (await rodQuery(K.db, 'SELECT * FROM court_streams WHERE court_number = 1'))[0];
const status = (id) => Y.udsendelser.get(id)?.status;
// Tiderne i databasen er i hele sekunder: ryk det, der er sket, lidt tilbage
const senere = () => rodQuery(K.db, 'UPDATE court_streams SET yt_broadcast_start = yt_broadcast_start - INTERVAL 30 SECOND, manual_since = manual_since - INTERVAL 30 SECOND');
const forbind = async () => {
    const f = await admin('/api/livestream/youtube/forbind', 'POST', {});
    const cookie = [].concat(f.headers['set-cookie'])[0].split(';')[0];
    const state = new URL(f.body.url).searchParams.get('state');
    const r = await kald(`/api/livestream/youtube/svar?code=x&state=${encodeURIComponent(state)}`, { host: K.host, ekstra: { Cookie: cookie } });
    assert.match(r.headers.location || '', /youtube=forbundet/);
};

before(async () => {
    await new Promise(r => google.listen(PORT - 2, '127.0.0.1', r));
    const g = await kald('/api/super-admin/youtube', { method: 'PUT', host: ADMIN_HOST, token: await superToken(),
        body: { clientId: '123456789012-abcdefghijklmnopqrstuvwxyz123456.apps.googleusercontent.com', clientSecret: 'GOCSPX-opdigtet-hemmelighed-1234' } });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    K = await opretKlub('livetest', 'Livetest');
    tablet = await enhedsToken(K, 'court/1');
    const l = (await admin('/api/device-tokens', 'POST', { name: 'TV', destination: 'tv/1' })).body;
    pcToken = l.token;
    await rodQuery(K.db, `UPDATE device_tokens SET camera_court = 1, camera_manual = 1 WHERE id = ${l.id}`);
    await forbind();
    assert.equal((await admin('/api/livestream/baner/1', 'PUT', { enabled: true })).status, 200);
});
after(async () => {
    await kald('/api/super-admin/youtube', { method: 'DELETE', host: ADMIN_HOST, token: await superToken() });
    google.closeAllConnections();
    await new Promise(r => google.close(r));
});

test('to kampe startet på tabletten: hver sin video, og stop sletter kun den, der spilles', async () => {
    await spil('Anna', 'Berit');
    assert.equal((await pc()).grund, 'ikke-startet');
    assert.equal((await paaTablet('/start')).body.start, 'klar');
    assert.equal((await pcFlere(3)).send, true);
    // Et tryk mere under samme kamp ændrer intet
    assert.equal((await paaTablet('/start')).body.start, 'valgt');
    await pcFlere(2);
    assert.equal(Y.nr, 1);
    assert.match(Y.udsendelser.get('udsendelse1').titel, /Bane 1 \(.* kl\. \d\d\.\d\d\)/);
    await senere();
    await afgjort();
    assert.equal((await pc()).grund, 'afgjort');
    await paaTablet('/start');   // næste kamp
    await igang();
    await pcFlere(3);
    assert.equal(status('udsendelse1'), 'complete');
    assert.equal((await raekke()).yt_broadcast_id, 'udsendelse2');
    await paaTablet('/stop');
    await pc();
    assert.deepEqual([status('udsendelse1'), status('udsendelse2')], ['complete', 'slettet']);
});

let tm;
test('holdkampen: kun delkampen sendes — ikke den næste, fremmede kamp på banen', async () => {
    const spillere = (c, a, b) => ({ category: c, team1Player1: a, team2Player1: b });
    tm = (await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: 'A', team2Name: 'B', games: [spillere('HS', 'Ea', 'Bo'), spillere('HS', 'Ib', 'Ole')] })).body.id;
    const g = await rodQuery(K.db, `SELECT id FROM team_match_games WHERE team_match_id = ${tm} ORDER BY game_number`);
    const saet = (i, b) => admin(`/api/team-matches/${tm}/games/${g[i].id}`, 'PUT', b);
    await ryd();
    assert.equal((await saet(0, { courtNumber: 1, status: 'active' })).status, 200);
    await spil('Ea', 'Bo');
    assert.equal((await pcFlere(2)).grund, 'holdkamp');
    const video = (await raekke()).yt_broadcast_id;
    assert.equal((await saet(0, { status: 'finished', winnerTeam: 1, setScores: '21-3 21-3' })).status, 200);
    await spil('Barn', 'Barn to');
    const r = await pc();
    assert.deepEqual([r.send, r.grund], [false, 'ikke-startet']);
    assert.equal(status(video), 'complete');
    assert.equal((await paaTablet('', 'GET')).body.holdkamp, false);

    // Fluebenet "Ungdomsholdkamp" rettes, mens delkamp 2 sendes: den stopper og slettes
    await ryd();
    assert.equal((await saet(1, { courtNumber: 1, status: 'active' })).status, 200);
    await spil('Ib', 'Ole');
    await pcFlere(2);
    const video2 = (await raekke()).yt_broadcast_id;
    assert.ok(video2 && video2 !== video);
    assert.equal((await admin(`/api/team-matches/${tm}/ungdom`, 'PUT', { ungdom: 'ja' })).status, 400);
    assert.equal((await kald(`/api/team-matches/${tm}/ungdom`, { method: 'PUT', host: K.host, token: tablet, body: { ungdom: false } })).status >= 401, true);
    assert.equal((await admin(`/api/team-matches/${tm}/ungdom`, 'PUT', { ungdom: true })).status, 200);
    assert.equal((await pc()).grund, 'holdkamp-ungdom');
    assert.deepEqual([status(video), status(video2)], ['complete', 'slettet']);
    assert.equal((await kald('/api/team-matches/active-all', { host: K.host })).body.find(x => x.id === tm).ungdom, 1);
    assert.equal((await admin(`/api/team-matches/${tm}`, 'DELETE')).status, 200);
});

test('turneringskampen: tabletten viser, at den sendes, og starter ikke den næste', async () => {
    const { insertId: t } = await rodQuery(K.db, "INSERT INTO tournaments (name, status) VALUES ('Prøvestævne', 'active')");
    const { insertId: m } = await rodQuery(K.db, `INSERT INTO tournament_matches (tournament_id, match_order, side1_player1, side2_player1, label, status, court_number, stream, started_at)
        VALUES (${t}, 1, 'Finn', 'Gerd', 'U13 A HS', 'active', 1, 1, NOW())`);
    await spil('Finn', 'Gerd');
    assert.equal((await pcFlere(2)).grund, 'turneringskamp');
    assert.equal((await paaTablet('', 'GET')).body.turnering, true);
    assert.equal((await paaTablet('/start')).body.start, null);
    const video = (await raekke()).yt_broadcast_id;
    const stop = (await paaTablet('/spring-over')).body;
    assert.deepEqual([stop.turnering, stop.sprunget], [false, true]);
    assert.equal((await pc()).grund, 'turneringskamp-sprunget-over');
    assert.equal(status(video), 'slettet');
    assert.equal((await paaTablet('/spring-over', 'DELETE')).body.turnering, true);
    assert.equal((await pcFlere(2)).send, true);
    // Kampen er slut, den næste har ikke sagt ja: den sendes ikke
    await rodQuery(K.db, `UPDATE tournament_matches SET status = 'finished' WHERE id = ${m}`);
    await spil('Hans', 'Inge');
    assert.deepEqual([(await pc()).send, (await raekke()).yt_broadcast_id], [false, null]);
});

test('"Send hele dagen" kræver, at admin bekræfter samtykket', async () => {
    const start = (body) => admin('/api/livestream/baner/1/hele-dagen', 'POST', body);
    assert.equal((await start()).status, 400);
    assert.equal((await start({ bekraeftet: true })).status, 200);
    assert.equal((await pc()).grund, 'hele-dagen');
    await admin('/api/livestream/baner/1/hele-dagen', 'DELETE');
    assert.equal((await pc()).send, false);
});

test('adgangen udløber midt i kampen: den sendes færdig, og videoen lukkes ved "Forbind igen"', async () => {
    await paaTablet('/start');
    await pcFlere(2);
    const video = (await raekke()).yt_broadcast_id;
    assert.ok(video);
    await rodQuery(K.db, "UPDATE livestream_youtube SET fejl = 'Adgangen er udløbet'");
    assert.deepEqual((r => [r.send, r.noegle])(await pc()), [true, 'opdigtet-noegle']);
    assert.equal((await paaTablet('', 'GET')).body.start, 'valgt');
    // En ny kamp kommer ikke med i den gamle video
    await senere();
    await rodQuery(K.db, 'UPDATE court_streams SET manual_since = UTC_TIMESTAMP()');
    assert.equal((await pc()).send, false);
    await forbind();
    assert.equal(status(video), 'complete');
    assert.equal((await raekke()).yt_broadcast_id, null);
});

test('YouTube afviser adgangen: forbindelsen meldes udløbet ved næste forsøg', async () => {
    await pcFlere(2);
    Y.afvis = Y.loginAfvist = true;
    const igen = () => rodQuery(K.db, 'UPDATE court_streams SET yt_broadcast_tjek = NULL, yt_fejl_tid = NULL');
    await igen(); await pc();
    await igen(); await pc();
    const [f] = await rodQuery(K.db, 'SELECT fejl FROM livestream_youtube');
    assert.match(f.fejl || '', /forbind kanalen igen/);
});
