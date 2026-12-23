/**
 * Papirkurven gennem databasen: slet og hent tilbage giver præcis de samme rækker,
 * reglerne for "én slags ad gangen", adgang, backup og de 30 dage. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub } = require('./faelles');

let K, L;
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
let admin;
const db = (sql, p) => rodQuery(K.db, sql, p);
const ok = (r) => { assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
const kurv = async () => ok(await admin('/api/papirkurv'));

const TABELLER = {
    tournaments: 'id', tournament_matches: 'id', tournament_player_clubs: 'id',
    team_matches: 'id', team_match_games: 'id', dommersedler: 'id'
};
const alt = async () => JSON.parse(JSON.stringify(Object.fromEntries(await Promise.all(
    Object.keys(TABELLER).map(async (t) => [t, await db(`SELECT * FROM ${t} ORDER BY id`)])))));

before(async () => {
    K = await opretKlub('papirkurv', 'Papirkurvsklubben');
    L = await opretKlub('papirkurv2', 'Naboklubben');
    admin = som(K);
});

async function turnering(navn, antal = 3) {
    const kampe = Array.from({ length: antal }, (_, i) => ({ label: `HS ${i + 1}`, side1Player1: `Æble ${i}`, side2Player1: `Ørn ${i}`,
        plannedTime: '2026-12-01T10:00', sourceMatchId: `m${i}` }));
    const t = ok(await admin('/api/tournaments/import', 'POST', { name: navn, matches: kampe }));
    return t.id;
}

test('turnering: alt kommer tilbage, som det var — kun kampen på banen venter igen', async () => {
    const id = await turnering('Julestævne', 450);
    const k = await db('SELECT id FROM tournament_matches WHERE tournament_id = ? ORDER BY id', [id]);
    await db("UPDATE tournament_matches SET status = 'finished', winner_team = 1, set_scores = 'Æble 0 21-9 Ørn 0', court_number = 2, started_at = '2026-12-01 10:00:00', finished_at = '2026-12-01 10:30:00' WHERE id = ?", [k[0].id]);
    await db('UPDATE tournament_matches SET naeste_bane = 2 WHERE id = ?', [k[2].id]);
    await db("INSERT INTO tournament_player_clubs (tournament_id, player_name, club) VALUES (?, 'Æble 0', 'Prøve BK')", [id]);
    await db("INSERT INTO dommersedler (turnering_id, data) VALUES (?, '{\"v\":1}')", [k[0].id]);
    await db("UPDATE tournaments SET skaerm_tilstand = 'sat', skaerm_qr = FALSE WHERE id = ?", [id]);
    ok(await admin(`/api/tournaments/${id}/matches/${k[1].id}`, 'PUT', { courtNumber: 1, status: 'active' }));
    const foer = await alt();
    assert.equal(foer.tournament_matches[1].status, 'active');

    ok(await admin(`/api/tournaments/${id}`, 'DELETE'));
    const tom = await alt();
    for (const t of ['tournaments', 'tournament_matches', 'tournament_player_clubs', 'dommersedler']) assert.deepEqual(tom[t], [], t);
    const [p] = await kurv();
    assert.deepEqual([p.type, p.navn, p.status, p.kampe, p.spillet], ['turnering', 'Julestævne', 'active', 450, 1]);
    assert.equal(p.data, undefined, 'kampene sendes ikke med listen');
    assert.equal(Math.round((new Date(p.forsvinder) - new Date(p.slettet)) / 86400000), 30);

    const svar = ok(await admin(`/api/papirkurv/${p.id}/gendan`, 'POST'));
    assert.equal(svar.tilstandSlaaetTil, true, 'turneringstilstanden kommer med tilbage');
    Object.assign(foer.tournament_matches[1], { status: 'pending', court_number: null, started_at: null });
    foer.tournament_matches[2].naeste_bane = null;
    assert.deepEqual(await alt(), foer);
    assert.deepEqual(await kurv(), []);
    assert.equal((await admin(`/api/papirkurv/${p.id}/gendan`, 'POST')).status, 404, 'to gange går ikke');
});

test('holdkamp: en turnering i gang afviser; bagefter kommer alt tilbage', async () => {
    const [t] = await db('SELECT id FROM tournaments');
    ok(await admin(`/api/tournaments/${t.id}/finish`, 'PUT'));
    const hk = { format: 'imported', team1Name: 'Hjemme', team2Name: 'Ude', sourceMatchId: 'bp77', games: [
        { category: 'HS', team1Player1: 'Anna', team2Player1: 'Bo' }, { category: 'HS', team1Player1: 'Carl', team2Player1: 'Dea' }] };
    const id = ok(await admin('/api/team-matches', 'POST', hk)).id;
    const [g] = await db('SELECT id FROM team_match_games WHERE team_match_id = ? ORDER BY id', [id]);
    await db("UPDATE team_match_games SET status = 'finished', winner_team = 2, finished_at = NOW() WHERE id = ?", [g.id]);
    await db("INSERT INTO dommersedler (holdkamp_id, data) VALUES (?, '{\"v\":1}')", [g.id]);
    const foer = await alt();
    ok(await admin(`/api/team-matches/${id}`, 'DELETE'));
    const [p] = await kurv();
    assert.equal(p.navn, 'Hjemme – Ude');

    const ny = await turnering('Spærrer');
    const afvist = await admin(`/api/papirkurv/${p.id}/gendan`, 'POST');
    assert.equal(afvist.status, 409);
    assert.match(afvist.body.error, /Spærrer/);
    ok(await admin(`/api/tournaments/${ny}`, 'DELETE'));

    // Oprettet igen fra samme kamp på badmintonplayer.dk
    const igen = ok(await admin('/api/team-matches', 'POST', hk)).id;
    assert.equal((await admin(`/api/papirkurv/${p.id}/gendan`, 'POST')).status, 409);
    ok(await admin(`/api/team-matches/${igen}`, 'DELETE'));

    ok(await admin(`/api/papirkurv/${p.id}/gendan`, 'POST'));
    assert.deepEqual(await alt(), foer);

    // En turnering, der var i gang, afvises, mens holdkampen er i gang
    const spaerrer = (await kurv()).find((x) => x.navn === 'Spærrer');
    assert.equal((await admin(`/api/papirkurv/${spaerrer.id}/gendan`, 'POST')).status, 409);
    ok(await admin(`/api/team-matches/${id}/finish`, 'PUT'));
});

test('"Slet historik" lægger alle afsluttede i papirkurven, og de kommer tilbage', async () => {
    const foer = await alt();
    assert.equal(ok(await admin('/api/tournaments', 'DELETE')).deleted, 1);
    assert.equal(ok(await admin('/api/team-matches', 'DELETE')).deleted, 1);
    assert.deepEqual((await alt()).tournaments, []);
    for (const p of (await kurv()).filter((x) => x.status === 'finished')) ok(await admin(`/api/papirkurv/${p.id}/gendan`, 'POST'));
    assert.deepEqual(await alt(), foer);
});

test('adgang: kun de sider, man selv har, og aldrig en anden klub eller uden login', async () => {
    const [h] = await db("SELECT id FROM team_matches WHERE status = 'finished'");
    ok(await admin(`/api/team-matches/${h.id}`, 'DELETE'));
    const bruger = async (navn, sider) => {
        const o = ok(await admin('/api/club-admin/users', 'POST', { username: navn, pagePermissions: sider }));
        const login = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: o.midlertidigKode } });
        const skift = await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: login.body.token,
            body: { currentPassword: o.midlertidigKode, newPassword: `egen-kode-${navn}` } });
        return som(K, ok(skift).token);
    };
    const hold = await bruger('kun-hold', ['holdkamp']);
    const hist = await bruger('kun-historik', ['history']);
    const spons = await bruger('kun-sponsor', ['sponsors']);
    const typer = async (b) => ok(await b('/api/papirkurv')).map((x) => `${x.type}:${x.status}`).sort();
    assert.deepEqual(await typer(admin), ['holdkamp:active', 'holdkamp:finished', 'turnering:active']);
    assert.deepEqual(await typer(hold), ['holdkamp:active', 'holdkamp:finished']);
    assert.deepEqual(await typer(hist), ['holdkamp:finished']);
    assert.deepEqual(await typer(spons), []);
    const t = (await kurv()).find((x) => x.type === 'turnering');
    assert.equal((await hold(`/api/papirkurv/${t.id}/gendan`, 'POST')).status, 403);
    assert.equal((await hold(`/api/papirkurv/${t.id}`, 'DELETE')).status, 403);
    assert.equal((await kald('/api/papirkurv', { host: K.host })).status, 401);
    assert.deepEqual(ok(await som(L)('/api/papirkurv')), []);
    assert.equal((await som(L)(`/api/papirkurv/${t.id}/gendan`, 'POST')).status, 404);
});

test('findes den allerede (gendannet backup), afvises den uden at ændre noget', async () => {
    const p = (await kurv()).find((x) => x.type === 'holdkamp' && x.status === 'finished');
    const { hoved } = JSON.parse((await db('SELECT data FROM papirkurv WHERE id = ?', [p.id]))[0].data);
    await db("INSERT INTO team_matches (id, format, team1_name, team2_name, status) VALUES (?, 'x', 'Fra', 'Backup', 'finished')", [hoved.id]);
    const foer = await alt();
    const r = await admin(`/api/papirkurv/${p.id}/gendan`, 'POST');
    assert.equal(r.status, 409);
    assert.match(r.body.error, /findes allerede/);
    assert.deepEqual(await alt(), foer);
});

test('slet for altid, 30 dage og testturneringer', async () => {
    const papirkurv = require('../../config/papirkurv');
    const { runWithTenant } = require('../../config/tenantPools');
    const [foerste, gammel] = await kurv();
    ok(await admin(`/api/papirkurv/${foerste.id}`, 'DELETE'));
    assert.ok(!(await kurv()).some((x) => x.id === foerste.id));
    await db('UPDATE papirkurv SET slettet = NOW() - INTERVAL 31 DAY WHERE id = ?', [gammel.id]);
    assert.ok(!(await kurv()).some((x) => x.id === gammel.id));
    assert.equal((await admin(`/api/papirkurv/${gammel.id}/gendan`, 'POST')).status, 404);
    const [{ n }] = await db('SELECT COUNT(*) AS n FROM papirkurv');
    await runWithTenant(K.db, () => papirkurv.ryd());
    assert.equal((await db('SELECT COUNT(*) AS n FROM papirkurv'))[0].n, n - 1);

    await db('DELETE FROM papirkurv');
    const test = require('../../config/testTurnering').nytId();
    const r = await db("INSERT INTO tournaments (name, status, source_tournament_id) VALUES ('Test', 'active', ?)", [test]);
    ok(await admin(`/api/tournaments/${r.insertId}`, 'DELETE'));
    assert.deepEqual(await kurv(), []);
});
