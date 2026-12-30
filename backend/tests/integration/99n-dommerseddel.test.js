/**
 * Dommersedlen gennem databasen: tabletten tæller, en anden enhed overtager, uret
 * tæller, holdkamp og turnering, adgang, sletning og backup. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken, enhedsSession, qrLink } = require('./faelles');
const R = require('../../taeller/regler');

let K, tablet;
after(() => require('../../config/database').pool?.end());
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const hent = (kilde, id) => admin(`/api/match-history/seddel/${kilde}/${id}`);

// En tablet: tæller med reglerne og gemmer, som court-script-v3.js gør
function enhed(bane, id, st, token = () => K.adminToken) {
    let version = 0, start = true;
    const e = {
        st,
        async gem() {
            const { history, matchStartTime, ...krop } = st;
            const r = await kald(`/api/game-states/${bane}`, { method: 'PUT', host: K.host, token: token(), body: {
                ...krop, matchStartTime: start ? 'now' : undefined, expectedVersion: version, taellerId: id, taellerNavn: 'Tablet' } });
            assert.equal(r.status, 200, JSON.stringify(r.body));
            version = r.body.version; start = false;
        },
        async spil(tekst) {
            for (const c of tekst) {
                if (st.restBreakActive) R.afslutPause(st);
                R.point(st, (c === '1') !== !!st.sidesSwapped ? 2 : 1, Date.now());
            }
            await e.gem();
        },
        fortsaet(v) { version = v; start = false; return e; }
    };
    return e;
}
const nyKamp = (p1, p2, isDoubles = false) => {
    const st = R.nyKamp({ navne: { p1: p1[0], p1b: p1[1], p2: p2[0], p2b: p2[1] }, isDoubles });
    R.vaelgServer(st, 1); R.startKamp(st);
    return st;
};
const A = '0'.repeat(15), B = '1'.repeat(15);

before(async () => {
    K = await opretKlub('seddelklub', 'Seddelklubben');
    tablet = await enhedsToken(K, 'court/1');
});

let foerste;
test('en anden enhed overtager midt i kampen, og sedlen er hel', async () => {
    const e = enhed(1, 'enhed-a-0000001', nyKamp(['Asta', 'Alma'], ['Bo', 'Bent'], true), () => tablet);
    await e.spil('0101' + '0'.repeat(13));
    await e.spil('11');
    // Banens offentlige tilstand har ikke loggen, heller ikke med tablettens link
    for (const token of [undefined, tablet]) {
        const s = await kald('/api/game-states/1', { host: K.host, token });
        assert.ok(!/point_?log|dommersed/i.test(JSON.stringify(s.body)));
    }
    // Tablettens knap: klubbens tablet og admin, men ikke QR-telefonen, TV'et eller uden login
    const seddel = (token) => kald('/api/game-states/1/seddel', { host: K.host, token });
    for (const t of [tablet, K.adminToken]) assert.equal((await seddel(t)).body.seddel.saet[0].p.length, 17);
    const tv = await enhedsToken(K, 'tv/1');
    assert.equal((await seddel(undefined)).status, 401);
    assert.equal((await seddel(tv)).status, 403);
    const r0 = await seddel(await enhedsSession(K, await qrLink(K, 1)));
    assert.equal(r0.status, 403, JSON.stringify(r0.body));
    const o = await kald('/api/game-states/1/taeller', { method: 'POST', host: K.host, token: tablet, body: { taellerId: 'enhed-b-0000002', handling: 'overtag' } });
    assert.equal(o.status, 200);
    const nu = (await kald('/api/game-states/1', { host: K.host })).body;
    const st = { ...JSON.parse(JSON.stringify(e.st)), history: [], pointLog: R.nyPointLog(nu) };
    assert.equal(st.pointLog.fra, 19);
    const b = enhed(1, 'enhed-b-0000002', st, () => tablet).fortsaet(nu.version);
    await b.spil(A);
    assert.ok(st.matchCompleted);
    const r = await kald('/api/match-history', { method: 'POST', host: K.host, token: tablet, body: {
        courtId: 1, winnerName: 'Asta & Alma', loserName: 'Bo & Bent', gamesWon: '2-0', duration: '10:00', klientId: 'kseddel1', alderSek: 1,
        setScores: 'Asta & Alma 15-2 Bo & Bent, Bo & Bent 2-15 Asta & Alma' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    foerste = r.body.id;
    const s = await hent('enkelt', foerste);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual(s.body.seddel.navne, [['Asta', 'Alma'], ['Bo', 'Bent']]);
    assert.deepEqual(s.body.seddel.saet.map(x => x.p.length), [17, 17]);
    assert.equal(s.body.bane, 1);
});

test('kun klubbens admin må se den', async () => {
    for (const token of [undefined, tablet]) {
        for (const sti of ['/api/match-history/sedler', `/api/match-history/seddel/enkelt/${foerste}`]) {
            const s = await kald(sti, { host: K.host, token });
            assert.ok([401, 403].includes(s.status), `${sti} ${s.status}`);
        }
    }
    assert.deepEqual((await admin('/api/match-history/sedler')).body, { enkelt: [foerste], holdkamp: [], turnering: [] });
    assert.equal((await hent('constructor', 1)).status, 400);
    assert.equal((await hent('enkelt', 999999)).status, 404);
});

test('fortrudt matchbold: sedlen følger rækken', async () => {
    const e = enhed(2, 'enhed-c-0000003', nyKamp(['Carl'], ['Dina']));
    await e.spil(A + A);
    const gem = (id) => admin('/api/match-history', 'POST', { courtId: 2, winnerName: 'Carl', loserName: 'Dina', gamesWon: '2-0', duration: '05:00', klientId: id, alderSek: 0, setScores: 'x' });
    const r1 = (await gem('kseddel2')).body.id;
    R.fortryd(e.st);
    await e.gem();
    assert.equal((await hent('enkelt', r1)).status, 404);
    await e.spil('10');
    const r2 = (await gem('kseddel3')).body.id;
    assert.deepEqual((await hent('enkelt', r2)).body.seddel.saet.map(x => x.p.length), [15, 16]);
    assert.equal((await admin(`/api/match-history/${r2}`, 'DELETE')).status, 200);
    assert.equal((await rodQuery(K.db, `SELECT COUNT(*) AS n FROM dommersedler WHERE history_id = ${r2}`))[0].n, 0);
});

test('banen er ryddet, før resultatet når frem: tablettens egen seddel bruges', async () => {
    const st = nyKamp(['Eva'], ['Finn']);
    for (const c of A + A) { if (st.restBreakActive) R.afslutPause(st); R.point(st, st.sidesSwapped ? 2 : 1); }
    const r = await admin('/api/match-history', 'POST', { courtId: 3, winnerName: 'Eva', loserName: 'Finn', gamesWon: '2-0', duration: '05:00', klientId: 'kseddel4', alderSek: 600, seddel: R.bygSeddel(st) });
    assert.deepEqual((await hent('enkelt', r.body.id)).body.seddel.navne, [['Eva', null], ['Finn', null]]);
});

test('holdkamp og turnering: sedlen ligger ved kampen', async () => {
    const tm = await admin('/api/team-matches', 'POST', { format: 'imported', team1Name: 'Hold A', team2Name: 'Hold B', games: [{ category: 'HS', team1Player1: 'Gustav', team2Player1: 'Hans' }] });
    const [g] = await rodQuery(K.db, 'SELECT id FROM team_match_games ORDER BY id DESC LIMIT 1');
    await rodQuery(K.db, `UPDATE team_match_games SET status = 'active', court_number = 4, started_at = NOW() - INTERVAL 1 MINUTE WHERE id = ${g.id}`);
    await enhed(4, 'enhed-d-0000004', nyKamp(['Hans'], ['Gustav'])).spil(A + B + A);
    let s = await hent('holdkamp', g.id);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.staevne, 'Hold A – Hold B');
    assert.deepEqual(s.body.seddel.navne.map(n => n[0]), ['Hans', 'Gustav']);
    assert.ok(!/seddel|point_log/.test(JSON.stringify((await admin('/api/team-matches/active')).body)));

    await rodQuery(K.db, `UPDATE team_matches SET status = 'finished' WHERE id = ${tm.body.id}`);
    await rodQuery(K.db, "INSERT INTO tournaments (name, status) VALUES ('Prøvestævne', 'active')");
    const [t] = await rodQuery(K.db, 'SELECT MAX(id) AS id FROM tournaments');
    await rodQuery(K.db, `INSERT INTO tournament_matches (tournament_id, match_order, label, doubles, side1_player1, side2_player1, status, court_number, started_at) VALUES (${t.id}, 1, 'HS U15', 0, 'Ida', 'Jens', 'active', 5, NOW() - INTERVAL 1 MINUTE)`);
    const [m] = await rodQuery(K.db, 'SELECT MAX(id) AS id FROM tournament_matches');
    await enhed(5, 'enhed-e-0000005', nyKamp(['Ida'], ['Jens'])).spil(A + A);
    s = await hent('turnering', m.id);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual([s.body.kamp, s.body.staevne], ['HS U15', 'Prøvestævne']);
    await rodQuery(K.db, `DELETE FROM tournaments WHERE id = ${t.id}`);
    assert.equal((await hent('turnering', m.id)).status, 404);
});

test('uret: hvert tryk regnes på serveren, og sedlen er hel, også efter fortryd', async () => {
    let nr = 0;
    await rodQuery(K.db, "INSERT INTO settings (setting_key, setting_value) VALUES ('ur_taelling', 'true') ON DUPLICATE KEY UPDATE setting_value = 'true'");
    const ur = await enhedsToken(K, 'court/3');
    const tryk = async (handling) => {
        const r = await kald('/api/ur/tryk', { method: 'POST', host: K.host, token: ur, body: { handling, nr: ++nr, taellerId: 'enhed-ur-000006', bane: 3 } });
        assert.equal(r.status, 200, `${handling}: ${JSON.stringify(r.body)}`);
        assert.ok(!/pointLog/.test(JSON.stringify(r.body)));
        return r.body;
    };
    await tryk('S1');
    for (let i = 0; i < 5; i++) await tryk('P1');
    await tryk('P2'); await tryk('U');
    for (let i = 0; i < 10; i++) await tryk('P1');
    await tryk('B');
    let slut;
    for (let i = 0; i < 15; i++) slut = await tryk('P2');   // siderne er byttet
    assert.equal(slut.slut, true);
    const [h] = await rodQuery(K.db, 'SELECT result_history_id AS id FROM game_states gs JOIN courts c ON c.id = gs.court_id WHERE c.court_number = 3');
    const s = await hent('enkelt', h.id);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual(s.body.seddel.saet.map(x => x.p.length), [15, 15]);
});

test('backup og gendannelse tager sedlerne med, og "slet alt" fjerner dem', async () => {
    const { lavBackup, gendanBackup } = require('../../config/klubBackup');
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({ allowPublicKeyRetrieval: true, host: process.env.DB_HOST, port: process.env.DB_PORT, user: 'root', password: process.env.MYSQL_ROOT_PASSWORD, database: K.db });
    try {
        const antal = async () => (await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM dommersedler'))[0].n;
        const foer = await antal();
        assert.ok(foer >= 3);
        const b = JSON.parse(JSON.stringify(await lavBackup(conn, { mappe: K.db })));
        assert.equal((await admin('/api/match-history/all', 'DELETE')).status, 200);
        assert.equal((await hent('enkelt', foerste)).status, 404);
        await gendanBackup(conn, b, K.db);
        assert.equal(await antal(), foer);
        assert.equal((await hent('enkelt', foerste)).status, 200);
    } finally { await conn.end(); }
});
