/**
 * "Åbn klubbens admin" fra super-admin (config/superAdgang.js, Jesper 2026-12-09):
 *  - super-admin kan altid komme ind i en klub med fuld adgang i 4 timer
 *  - ingen bruger i klubben: klubben kan ikke se, slette eller ændre adgangen
 *  - engangskoden gælder én gang og kun i den klub, den er lavet til
 *  - adgangen logges ikke ("sidst logget ind" røres heller ikke)
 *  - sessionen følger super-admin-brugeren (ny kode → slut)
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { kald, rodQuery, superToken, opretKlub, ADMIN_HOST } = require('./faelles');

let K, anden, superT;

const aabn = (klub, token = superT) => kald(`/api/super-admin/clubs/${klub.id}/aabn`, { method: 'POST', host: ADMIN_HOST, token });
const byt = (klub, kode) => kald('/api/club-admin/super-adgang', { method: 'POST', host: klub.host, body: { kode } });

async function superKlubToken(klub, token = superT) {
    const a = await aabn(klub, token);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.subdomain, klub.subdomain);
    const b = await byt(klub, a.body.kode);
    assert.equal(b.status, 200, JSON.stringify(b.body));
    return b.body.token;
}

before(async () => {
    superT = await superToken();
    K = await opretKlub('superaabn', 'Super-åbn-klub');
    anden = await opretKlub('andensuperaabn', 'Anden super-åbn-klub');
});

test('super-admin åbner klubben med fuld adgang — uden at blive en bruger i klubben', async () => {
    const t = await superKlubToken(K);
    const b = await kald('/api/club-admin/users', { host: K.host, token: t });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.deepEqual(b.body.brugere.map(x => x.username), [K.bruger], 'kun klubbens egen admin');
    assert.ok(!b.body.brugere.some(x => x.er_mig));
    const r = await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM club_admins');
    assert.equal(Number(r[0].n), 1);
    // Fuld adgang: også de andre admin-sider
    const h = await kald('/api/match-history/all', { host: K.host, token: t });
    assert.equal(h.status, 200);
    const s = await kald('/api/session/forny', { method: 'POST', host: K.host, token: t });
    assert.equal(s.status, 200);
});

test('ingen log og ingen "sidst logget ind" ved adgangen', async () => {
    const foer = await rodQuery('badminton_master', 'SELECT last_login_at, last_login_user FROM clubs WHERE id = ?', [K.id]);
    const logFoer = await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM club_admin_log');
    await superKlubToken(K);
    const efter = await rodQuery('badminton_master', 'SELECT last_login_at, last_login_user FROM clubs WHERE id = ?', [K.id]);
    const logEfter = await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM club_admin_log');
    assert.deepEqual(efter, foer);
    assert.equal(Number(logEfter[0].n), Number(logFoer[0].n));
});

test('koden kan bruges én gang og kun i sin egen klub', async () => {
    const a = await aabn(K);
    assert.equal((await byt(K, a.body.kode)).status, 200);
    const igen = await byt(K, a.body.kode);
    assert.equal(igen.status, 401);
    assert.match(igen.body.error, /udløbet eller allerede brugt/);

    const b = await aabn(K);
    assert.equal((await byt(anden, b.body.kode)).status, 401, 'K\'s kode virker ikke i en anden klub');
    assert.equal((await byt(K, b.body.kode)).status, 401, 'og den er brugt op');

    assert.equal((await byt(K, 'gaet-en-kode-der-ikke-findes-123')).status, 401);
    assert.equal((await kald('/api/club-admin/super-adgang', { method: 'POST', host: ADMIN_HOST, body: { kode: 'x' } })).status, 404);
});

test('klubbens token virker ikke i en anden klub', async () => {
    const t = await superKlubToken(K);
    const r = await kald('/api/club-admin/users', { host: anden.host, token: t });
    assert.equal(r.status, 403);
});

test('kun super-admin kan bede om en kode', async () => {
    assert.equal((await aabn(K, K.adminToken)).status, 403);
    assert.equal((await kald(`/api/super-admin/clubs/${K.id}/aabn`, { method: 'POST', host: ADMIN_HOST })).status, 401);
    assert.equal((await kald('/api/super-admin/clubs/999999/aabn', { method: 'POST', host: ADMIN_HOST, token: superT })).status, 404);
});

test('en deaktiveret klub kan ikke åbnes', async () => {
    const t = await kald(`/api/super-admin/clubs/${anden.id}/toggle`, { method: 'PUT', host: ADMIN_HOST, token: superT });
    assert.equal(t.status, 200);
    try {
        const a = await aabn(anden);
        assert.equal(a.status, 409);
        assert.match(a.body.error, /deaktiveret/);
    } finally {
        await kald(`/api/super-admin/clubs/${anden.id}/toggle`, { method: 'PUT', host: ADMIN_HOST, token: superT });
    }
});

test('super-admin kan ikke skifte adgangskode i klubben', async () => {
    const t = await superKlubToken(K);
    const r = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: t, body: { currentPassword: 'x', newPassword: 'ny-kode-123' }
    });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /super-admin/i);
});

test('ændringer på siden Brugere logges som super-admin; klubbens sidste med Brugere kan slettes ikke af klubben', async () => {
    const t = await superKlubToken(K);
    const o = await kald('/api/club-admin/users', { method: 'POST', host: K.host, token: t, body: { username: 'fra-super', pagePermissions: ['holdkamp'] } });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const log = await rodQuery(K.db, "SELECT udfoert_af, rolle FROM club_admin_log WHERE handling = 'oprettet' AND bruger = 'fra-super'");
    assert.equal(log.length, 1);
    assert.equal(log[0].rolle, 'super');
    // Klubbens regel gælder også her: den sidste med Brugere kan ikke slettes
    const [admin] = await rodQuery(K.db, 'SELECT id FROM club_admins WHERE username = ?', [K.bruger]);
    const s = await kald(`/api/club-admin/users/${admin.id}`, { method: 'DELETE', host: K.host, token: t });
    assert.equal(s.status, 409);
});

test('sessionen følger super-admin-brugeren: ny kode → klubbens adgang slutter med det samme', async () => {
    const hash = await bcrypt.hash('anden-super-kode-1', 4);
    const ins = await rodQuery('badminton_master', 'INSERT INTO super_admins (username, password_hash) VALUES (?, ?)', ['super-aabn-test', hash]);
    const { generateSuperAdminToken } = require('../../middleware/superAdminAuth');
    const st = generateSuperAdminToken(ins.insertId, 'super-aabn-test', false, hash);
    try {
        const t = await superKlubToken(K, st);
        assert.equal((await kald('/api/club-admin/users', { host: K.host, token: t })).status, 200);
        await rodQuery('badminton_master', 'UPDATE super_admins SET password_hash = ? WHERE id = ?', [await bcrypt.hash('ny-kode-2', 4), ins.insertId]);
        const r = await kald('/api/club-admin/users', { host: K.host, token: t });
        assert.equal(r.status, 401);
        assert.equal(r.body.sessionEnded, true);
    } finally {
        await rodQuery('badminton_master', 'DELETE FROM super_admins WHERE id = ?', [ins.insertId]);
    }
});
