/**
 * Slet et navn fra "Klubber uden logo" i super-admin: navnet markeres som
 * skjult på tværs af klubberne, holdkampen røres ikke, og det kan fortrydes.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald: raat, opretKlub, superToken, rodQuery, ADMIN_HOST } = require('./faelles');

const kald = (sti, valg = {}) => raat(sti, { host: ADMIN_HOST, ...valg });
const P = '/api/super-admin/known-club-names';
let K, token;

const saet = (navn, skjult, t = token) => kald(P + '/skjult', { method: 'PUT', token: t, body: { navn, skjult } });
const find = async (navn) => (await kald(P, { token })).body.find(c => c.name === navn);

before(async () => {
    K = await opretKlub('logonavneklub', 'Logonavneklubben');
    token = await superToken();
    await rodQuery(K.db, "INSERT INTO team_matches (format, team1_name, team2_name) VALUES ('test', 'Prøveholdet Å', 'prøveholdet å')");
});

test('klubber uden logo: et navn kan slettes fra listen og hentes tilbage', async () => {
    assert.equal((await find('Prøveholdet Å')).skjult, false);

    assert.equal((await saet('Prøveholdet Å', true)).status, 200);
    assert.equal((await saet('Prøveholdet Å', true)).status, 200, 'to gange er ikke en fejl');
    assert.equal((await find('Prøveholdet Å')).skjult, true);
    assert.equal((await find('prøveholdet å')).skjult, false, 'kun præcis det navn');

    const [r] = await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM team_matches');
    assert.equal(r.n, 1, 'holdkampen er der stadig');

    assert.equal((await saet('Prøveholdet Å', false)).status, 200);
    assert.equal((await find('Prøveholdet Å')).skjult, false);
});

test('klubber uden logo: testklubbens egne navne er ikke med', async () => {
    const T = await opretKlub('testklub', 'Testklubben');
    await rodQuery(T.db, "INSERT INTO team_matches (format, team1_name, team2_name) VALUES ('test', 'Kun i testklubben', 'Prøveholdet Å')");
    assert.equal(await find('Kun i testklubben'), undefined);
    assert.equal((await find('Prøveholdet Å')).count, 1, 'navne fra andre klubber er stadig med');
});

test('klubber uden logo: kræver super-admin og et gyldigt navn', async () => {
    assert.equal((await saet('Prøveholdet Å', true, null)).status, 401);
    assert.ok([401, 403].includes((await saet('Prøveholdet Å', true, K.adminToken)).status));
    assert.equal((await saet('  ', true)).status, 400);
    assert.equal((await saet('x'.repeat(201), true)).status, 400);
    assert.equal((await saet('Prøveholdet Å', 'ja')).status, 400);
});
