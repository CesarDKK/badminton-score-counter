/**
 * "Åbn klubbens admin" fra super-admin (config/superAdgang.js): super-admin kan
 * altid komme ind i en klub — med en engangskode (60 s, kun den klub), der byttes
 * til et klub-token med fuld adgang i 4 timer. Ingen bruger i klubben, ingen log.
 * Sessionen følger super-admin-brugeren (klubAdminSession.js).
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-hemmelighed';

const superAdgang = require('../../config/superAdgang');
const { klubAdminAfvist, kodeAftryk } = require('../../middleware/klubAdminSession');
const { _saetSuperAdminOpslag } = require('../../middleware/superAdminAuth');
const { fornyetToken } = require('../../middleware/sessionForny');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');

const SUPER = { id: 7, username: 'jesper', pv: kodeAftryk('$2b$hash-1') };

test('koden kan bruges én gang, kun i den klub, den er lavet til', () => {
    const kode = superAdgang.lavKode(SUPER, 'lyngby');
    assert.match(kode, /^[A-Za-z0-9_-]{32}$/);
    const e = superAdgang.indloes(kode, 'lyngby');
    assert.equal(e.superId, 7);
    assert.equal(e.subdomain, 'lyngby');
    assert.equal(superAdgang.indloes(kode, 'lyngby'), null, 'anden gang');

    const k2 = superAdgang.lavKode(SUPER, 'lyngby');
    assert.equal(superAdgang.indloes(k2, 'gentofte'), null, 'forkert klub');
    assert.equal(superAdgang.indloes(k2, 'lyngby'), null, 'et forsøg på en forkert klub bruger koden op');
});

test('koden gælder 60 sekunder', () => {
    const nu = Date.now();
    const kode = superAdgang.lavKode(SUPER, 'lyngby', nu);
    assert.equal(superAdgang.indloes(kode, 'lyngby', nu + superAdgang.KODE_GYLDIG_MS + 1), null);
    const k2 = superAdgang.lavKode(SUPER, 'lyngby', nu);
    assert.ok(superAdgang.indloes(k2, 'lyngby', nu + superAdgang.KODE_GYLDIG_MS - 1000));
});

test('ugyldige koder afvises uden fejl', () => {
    for (const k of [undefined, null, '', 42, {}, 'kort', 'x'.repeat(200), '../../etc', 'a b c d e f g h i j k l m n o p']) {
        assert.equal(superAdgang.indloes(k, 'lyngby'), null, JSON.stringify(k));
    }
    assert.equal(superAdgang.indloes(superAdgang.lavKode(SUPER, 'lyngby'), ''), null, 'uden klub');
});

test('kun et hash af koden gemmes, og gamle koder ryddes', () => {
    const nu = Date.now();
    const kode = superAdgang.lavKode(SUPER, 'lyngby', nu);
    assert.ok(![...superAdgang._koder.keys()].includes(kode));
    superAdgang.lavKode(SUPER, 'lyngby', nu + 2 * superAdgang.KODE_GYLDIG_MS);
    assert.equal(superAdgang.indloes(kode, 'lyngby', nu), null, 'ryddet, da en ny blev lavet');
});

test('tokenet: club_admin med fuld adgang i 4 timer, uden en klub-bruger (id)', () => {
    const e = superAdgang.indloes(superAdgang.lavKode(SUPER, 'lyngby'), 'lyngby');
    const t = jwt.verify(superAdgang.lavToken(e), process.env.JWT_SECRET);
    assert.equal(t.role, 'club_admin');
    assert.equal(t.superAdgang, true);
    assert.equal(t.clubSubdomain, 'lyngby');
    assert.equal(t.permissions, null);
    assert.equal(t.id, undefined, 'ingen række i club_admins');
    assert.equal(t.superId, 7);
    assert.equal(t.username, 'jesper');
    assert.equal(t.exp - t.iat, 4 * 3600);
});

test('sessionen følger super-admin-brugeren: ny kode eller slettet → slut', async () => {
    let raekke = { password_hash: '$2b$hash-1' };
    _saetSuperAdminOpslag(async (id) => (id === 7 ? raekke : null));
    const d = { role: 'club_admin', superAdgang: true, superId: 7, pv: SUPER.pv, permissions: ['holdkamp'] };
    assert.equal(await klubAdminAfvist(d), null);
    assert.equal(d.permissions, null, 'altid fuld adgang');
    raekke = { password_hash: '$2b$hash-2' };
    assert.match(await klubAdminAfvist({ ...d }), /Adgangskoden er ændret/);
    raekke = null;
    assert.match(await klubAdminAfvist({ ...d }), /findes ikke/);
    // Et superAdgang-token uden superId er ikke en vej ind
    raekke = { password_hash: '$2b$hash-1' };
    assert.match(await klubAdminAfvist({ ...d, superId: undefined }), /findes ikke/);
});

test('"Jeg er her stadig" forlænger aldrig ud over 4 timer fra start', () => {
    const start = Math.floor(Date.now() / 1000) - 3 * 3600;   // åbnet for 3 timer siden
    const d = { role: 'club_admin', superAdgang: true, superId: 7, iat: start, exp: start + 4 * 3600 };
    const ny = jwt.verify(fornyetToken(d), process.env.JWT_SECRET);
    assert.ok(ny.exp <= start + 4 * 3600 + 1, `udløber ${ny.exp - start} s efter start`);
    assert.equal(ny.loggetInd, start);
    // 3 t 59,5 min inde: intet nyt token
    assert.equal(fornyetToken({ ...d, iat: start, exp: start + 4 * 3600 }, start + 4 * 3600 - 30), null);
    // En almindelig klub-admin har stadig en uge
    const alm = fornyetToken({ role: 'club_admin', id: 1, iat: start, exp: start + 24 * 3600 });
    assert.ok(jwt.decode(alm).exp > start + 24 * 3600);
});

test('ruterne: engangskoden i super-admin, byttet i klubben, ingen kodeskift for super-admin', () => {
    const sa = laes('backend/routes/superAdmin.js');
    assert.match(sa, /router\.post\('\/clubs\/:id\/aabn', superAdminAuth,/);
    assert.match(sa, /Klubben er deaktiveret/);
    const ka = laes('backend/routes/clubAdmin.js');
    assert.match(ka, /router\.post\('\/super-adgang', \(req, res\) =>/);
    assert.match(ka, /if \(req\.clubAdmin\.superAdgang\) \{\s*return res\.status\(403\)/);
    // Ingen "sidst logget ind" og ingen log ved super-adgang
    const rute = ka.slice(ka.indexOf("router.post('/super-adgang'"), ka.indexOf("router.put('/password'"));
    assert.doesNotMatch(rute, /registrerLogin|\.log\(/);
    assert.match(laes('backend/server.js'), /app\.use\('\/api\/club-admin\/super-adgang', loginLimiter\);/);
});

test('frontend: knap i super-admin, koden i #-delen og væk fra adresselinjen', () => {
    const s = laes('frontend/super-admin-script.js');
    assert.match(s, /data-klik="aabnKlubAdmin\(\$\{club\.id\}\)"/);
    assert.match(s, /\/club-login\.html#super=\$\{encodeURIComponent\(kode\)\}/);
    assert.match(s, /fane\.opener = null;/);
    const l = laes('frontend/club-login-script.js');
    assert.match(l, /history\.replaceState\(null, '', window\.location\.pathname \+ window\.location\.search\)/);
    assert.match(l, /window\.location\.href = '\/admin\.html'/);
    // Mærket "Super-admin til …" tegnes af menuen på alle siderne
    assert.match(laes('frontend/js/admin-menu.js'), /api\.isSuperAdgangSession\(\)/);
    assert.match(laes('frontend/js/admin-menu.js'), /superAdgangMaerke/);
});
