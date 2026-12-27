/**
 * Siden "Brugere" (klubbens egen brugeradministration) — de dele, der kan
 * testes uden database: side-nøglen 'users', den midlertidige kode, og at en
 * bruger med midlertidig kode kun må skifte kode. Reglerne mod databasen
 * (ikke sig selv, mindst én med Brugere, loggen) står i
 * tests/integration/95-klub-brugere.test.js.
 *
 * Kør: npm run test:unit
 */
process.env.JWT_SECRET = 'unit-test-secret-mindst-32-tegn-aaaaaaaa';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const kb = require('../../config/klubBrugere');
const { clubAdminAuth, clubAdminAuthTilKodeskift, generateClubAdminToken } = require('../../middleware/clubAdminAuth');
const { _saetKlubAdminOpslag, kodeAftryk } = require('../../middleware/klubAdminSession');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');

test('Brugere er en side-nøgle; NULL (alle sider) omfatter den, en begrænset liste ikke', () => {
    assert.ok(kb.VALID_PAGE_KEYS.includes('users'));
    assert.equal(kb.BRUGER_SIDE, 'users');
    assert.equal(kb.harBrugerRet(null), true);
    assert.equal(kb.harBrugerRet(['users']), true);
    assert.equal(kb.harBrugerRet(['holdkamp', 'history']), false);
    assert.equal(kb.harBrugerRet([]), false);
});

test('alle sider valgt = fuld adgang (null); de gamle 9 alene er ikke længere alle', () => {
    // Siderne i en klub uden klubstyring (med: tests/unit/medlemmer.test.js)
    const klubbens = kb.siderFor([]).map(x => x.key);
    assert.deepEqual(kb.normalizePagePermissions(kb.VALID_PAGE_KEYS), { value: null });
    assert.deepEqual(kb.normalizePagePermissions(klubbens), { value: null });
    const gamle = klubbens.filter(k => k !== 'users');
    assert.deepEqual(JSON.parse(kb.normalizePagePermissions(gamle).value), gamle);
    assert.deepEqual(JSON.parse(kb.normalizePagePermissions(['users', 'users', 'findes-ikke']).value), ['users']);
    assert.ok(kb.normalizePagePermissions('users').error);
});

test('rettighederTekst bruger sidernes navne', () => {
    assert.equal(kb.rettighederTekst(null), 'Alle sider');
    assert.equal(kb.rettighederTekst([]), 'Ingen sider');
    assert.equal(kb.rettighederTekst(['holdkamp', 'users']), 'Holdkamp, Brugere');
});

test('brugernavn: trimmes, 2-100 tegn, ingen mellemrum', () => {
    assert.deepEqual(kb.normaliserBrugernavn('  anna '), { value: 'anna' });
    assert.ok(kb.normaliserBrugernavn('a').error);
    assert.ok(kb.normaliserBrugernavn('anna b').error);
    assert.ok(kb.normaliserBrugernavn('x'.repeat(101)).error);
    assert.ok(kb.normaliserBrugernavn(undefined).error);
});

test('midlertidig kode: 3×4 tegn uden tegn, der kan forveksles, og forskellig hver gang', () => {
    const koder = new Set();
    for (let i = 0; i < 200; i++) {
        const k = kb.midlertidigKode();
        assert.match(k, /^[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}$/);
        assert.doesNotMatch(k, /[01ilo]/);
        koder.add(k);
    }
    assert.equal(koder.size, 200);
});

// ── Midlertidig kode: kun kodeskift er tilladt ──
const HASH = 'hash-af-midlertidig-kode';
const RAEKKER = {
    1: { password_hash: HASH, page_permissions: null, must_change_password: 1 },
    2: { password_hash: HASH, page_permissions: null, must_change_password: 0 },
    // Før migration 063 findes kolonnen ikke (SELECT *): ingen spærring
    3: { password_hash: HASH, page_permissions: '["history"]' }
};
_saetKlubAdminOpslag(async (id) => RAEKKER[id] || null);

async function run(mw, token) {
    let status = 200, body = null, nexted = false;
    const req = { headers: { authorization: `Bearer ${token}` }, accessMode: 'club', clubSubdomain: 'lyngby' };
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await mw(req, res, () => { nexted = true; });
    return { status, body, nexted, req };
}

test('midlertidig kode: alt andet end kodeskiftet afvises (401, sessionEnded)', async () => {
    const t = generateClubAdminToken(1, 'ny', 'lyngby', null, HASH);
    const r = await run(clubAdminAuth, t);
    assert.equal(r.nexted, false);
    assert.equal(r.status, 401);
    assert.equal(r.body.sessionEnded, true);
    assert.match(r.body.error, /egen adgangskode/);

    const k = await run(clubAdminAuthTilKodeskift, t);
    assert.equal(k.nexted, true);
});

test('almindelig bruger og bruger fra før migrationen slipper igennem', async () => {
    assert.equal((await run(clubAdminAuth, generateClubAdminToken(2, 'anna', 'lyngby', null, HASH))).nexted, true);
    const r = await run(clubAdminAuth, generateClubAdminToken(3, 'bo', 'lyngby', null, HASH));
    assert.equal(r.nexted, true);
    assert.deepEqual(r.req.clubAdmin.permissions, ['history']);
    assert.equal(kodeAftryk(HASH), r.req.clubAdmin.pv);
});

test('admin-endpoints (authMiddleware) spærrer også for en midlertidig kode', () => {
    // authMiddleware, requireWriteAuthInClubMode og QR-sessionen kalder
    // klubAdminAfvist uden tilladKodeskift — kun PUT /password har den
    assert.doesNotMatch(laes('backend/middleware/auth.js'), /tilladKodeskift/);
    assert.doesNotMatch(laes('backend/middleware/qrSession.js'), /tilladKodeskift/);
    assert.match(laes('backend/routes/clubAdmin.js'), /router\.put\('\/password', clubAdminAuthTilKodeskift,/);
});

test('siden Brugere: kun klub-admins med side-rettigheden users, monteret før /api/club-admin', () => {
    const r = laes('backend/routes/klubBrugere.js');
    assert.match(r, /router\.use\(clubAdminAuth, requirePage\(kb\.BRUGER_SIDE\)\)/);
    const s = laes('backend/server.js');
    assert.ok(s.indexOf("'/api/club-admin/users'") > 0);
    assert.ok(s.indexOf("'/api/club-admin/users'") < s.indexOf("app.use('/api/club-admin', require"));
});

test('admin og super-admin kender siden Brugere', () => {
    const { MENU } = require('../../../frontend/js/admin-menu.js');
    assert.equal(MENU.find(p => p.id === 'users').href, 'admin.html#brugere');
    assert.match(laes('frontend/super-admin-script.js'), /\{ key: 'users',\s+label: 'Brugere' \}/);
});
