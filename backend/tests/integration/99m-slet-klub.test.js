/** Sletning af en klub: markeres, kan fortrydes i 30 dage, og slettes endeligt bagefter. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, id, T;
after(() => Promise.all([require('../../config/tenantPools').closeAll(), require('../../config/masterDatabase').pool?.end?.()]));
const sa = (sti, method = 'GET', body) => kald(`/api/super-admin${sti}`, { method, host: ADMIN_HOST, token: T, body });
const klub = async () => (await rodQuery('badminton_master', `SELECT is_active, slettes_at, DATEDIFF(slettes_at, NOW()) AS dage FROM clubs WHERE id = ${id}`))[0];
const dbFindes = async () => (await rodQuery('badminton_master', `SELECT 1 FROM information_schema.schemata WHERE schema_name = '${K.db}'`)).length === 1;
const nat = () => require('../../config/sletKlub').sletUdloebne({ log() {}, error: console.error });

before(async () => {
    K = await opretKlub('sletmig', 'Slet mig-klubben');
    T = await superToken();
    id = (await rodQuery('badminton_master', `SELECT id FROM clubs WHERE db_name = '${K.db}'`))[0].id;
});

test('en aktiv klub kan ikke slettes, og en umarkeret kan ikke slettes endeligt', async () => {
    assert.equal((await sa(`/clubs/${id}`, 'DELETE')).status, 400);
    assert.equal((await sa(`/clubs/${id}/toggle`, 'PUT')).status, 200);
    assert.equal((await sa(`/clubs/${id}?endeligt=1`, 'DELETE')).status, 409);
    assert.ok(await dbFindes());
});

test('markeret: databasen er der stadig, natjobbet venter, og subdomænet er optaget', async () => {
    assert.equal((await sa(`/clubs/${id}`, 'DELETE')).status, 200);
    const foer = await klub();
    assert.equal(foer.dage, 30);
    await sa(`/clubs/${id}`, 'DELETE');
    assert.deepEqual((await klub()).slettes_at, foer.slettes_at, 'fristen flyttes ikke af et tryk mere');
    assert.deepEqual(await nat(), []);
    assert.ok(await dbFindes());
    assert.equal((await sa(`/clubs/${id}/toggle`, 'PUT')).status, 409);
    assert.equal((await sa('/clubs', 'POST', { name: 'Ny', subdomain: 'sletmig' })).status, 409);
});

test('fortrudt: klubben kan aktiveres igen med sine data', async () => {
    assert.equal((await sa(`/clubs/${id}/fortryd-sletning`, 'PUT')).status, 200);
    assert.equal((await sa(`/clubs/${id}/fortryd-sletning`, 'PUT')).status, 404);
    assert.equal((await sa(`/clubs/${id}/toggle`, 'PUT')).status, 200);
    assert.equal((await kald('/api/settings', { host: K.host, token: K.adminToken })).status, 200);
});

test('fristen er gået: kun den markerede klub slettes, og en aktiv røres aldrig', async () => {
    const andre = (await rodQuery('badminton_master', 'SELECT COUNT(*) AS n FROM clubs'))[0].n;
    await rodQuery('badminton_master', `UPDATE clubs SET slettes_at = NOW() - INTERVAL 1 DAY WHERE id = ${id}`);
    assert.deepEqual(await nat(), [], 'aktiv');
    await rodQuery('badminton_master', `UPDATE clubs SET is_active = 0 WHERE id = ${id}`);
    assert.deepEqual(await nat(), [K.db]);
    assert.equal(await dbFindes(), false);
    assert.equal((await rodQuery('badminton_master', 'SELECT COUNT(*) AS n FROM clubs'))[0].n, andre - 1);
});

test('/api/health/drift svarer uden login og uden detaljer', async () => {
    const r = await kald('/api/health/drift', { host: ADMIN_HOST });
    assert.ok([200, 503].includes(r.status));
    assert.ok(['{"status":"ok"}', '{"status":"fejl"}'].includes(JSON.stringify(r.krop ?? r.body)));
});
