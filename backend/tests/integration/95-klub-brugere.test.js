/**
 * Siden "Brugere": klubbens egne admins opretter og sletter brugere og ændrer
 * deres adgang (routes/klubBrugere.js, migration 063).
 *  - kun med side-rettigheden 'users' (NULL = alle sider har den)
 *  - ikke sig selv: slette, ændre adgang, nulstille kode
 *  - klubben har altid mindst én med Brugere — super-admin er ikke bundet
 *  - en ny bruger / nulstillet kode: midlertidig kode, skal skiftes ved login
 *  - ændringer virker med det samme (sessionen slås op ved hvert kald)
 *  - alt står i loggen, som både klubben og super-admin kan se
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, superToken, opretKlub, ADMIN_HOST } = require('./faelles');

let K, superT, anden;

const brugere = (token = K.adminToken) => kald('/api/club-admin/users', { host: K.host, token });
const opret = (body, token = K.adminToken) => kald('/api/club-admin/users', { method: 'POST', host: K.host, token, body });
const ret = (id, body, token = K.adminToken) => kald(`/api/club-admin/users/${id}`, { method: 'PUT', host: K.host, token, body });
const slet = (id, token = K.adminToken) => kald(`/api/club-admin/users/${id}`, { method: 'DELETE', host: K.host, token });
const nulstil = (id, token = K.adminToken) => kald(`/api/club-admin/users/${id}/nulstil-kode`, { method: 'POST', host: K.host, token });
const login = (username, password) => kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username, password } });

// Ny bruger via siden → logget ind og har valgt sin egen kode → { id, token, kode }
async function nyBruger(navn, pagePermissions, token = K.adminToken) {
    const o = await opret({ username: navn, pagePermissions }, token);
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const l = await login(navn, o.body.midlertidigKode);
    assert.equal(l.status, 200);
    const kode = 'egen-kode-' + navn;
    const s = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: kode }
    });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return { id: o.body.bruger.id, token: s.body.token, kode };
}

before(async () => {
    superT = await superToken();
    K = await opretKlub('brugerklub', 'Brugerklub');
    anden = await opretKlub('andenbrugerklub', 'Anden brugerklub');
});

test('migration 063: must_change_password og club_admin_log findes', async () => {
    const kol = await rodQuery(K.db, "SHOW COLUMNS FROM club_admins LIKE 'must_change_password'");
    assert.equal(kol.length, 1);
    const tab = await rodQuery(K.db, "SHOW TABLES LIKE 'club_admin_log'");
    assert.equal(tab.length, 1);
});

test('fuld adgang (super-admins første admin) kan åbne Brugere og ser sig selv', async () => {
    const r = await brugere();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mig = r.body.brugere.find(b => b.er_mig);
    assert.equal(mig.username, K.bruger);
    assert.equal(mig.page_permissions, null);
    assert.ok(r.body.sider.some(s => s.key === 'users' && s.navn === 'Brugere'));
    assert.ok(!('password_hash' in mig));
});

test('ny bruger: midlertidig kode vises én gang og skal skiftes ved første login', async () => {
    const o = await opret({ username: 'trainer', email: 'Trainer@Klub.dk', pagePermissions: ['holdkamp'] });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    assert.match(o.body.midlertidigKode, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    assert.equal(o.body.bruger.email, 'trainer@klub.dk');
    assert.deepEqual(o.body.bruger.page_permissions, ['holdkamp']);

    const l = await login('trainer', o.body.midlertidigKode);
    assert.equal(l.status, 200);
    assert.equal(l.body.mustChangePassword, true);
    // Med den midlertidige kode kan intet andet end at skifte koden
    const h = await kald('/api/match-history/all', { host: K.host, token: l.body.token });
    assert.equal(h.status, 401);
    assert.equal(h.body.sessionEnded, true);
    // ... og den nye kode skal være en anden
    const samme = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: o.body.midlertidigKode }
    });
    assert.equal(samme.status, 400);
    const s = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: 'trainers-egen-kode' }
    });
    assert.equal(s.status, 200);
    const l2 = await login('trainer', 'trainers-egen-kode');
    assert.equal(l2.body.mustChangePassword, false);
    // Nu er sessionen gyldig: Kamphistorik afvises kun, fordi siden ikke er valgt (403, ikke 401)
    assert.equal((await kald('/api/match-history/all', { host: K.host, token: l2.body.token })).status, 403);
    // Uden Brugere kan den nye bruger ikke åbne siden
    assert.equal((await brugere(l2.body.token)).status, 403);
});

test('opret: brugernavn og mail skal være ledige', async () => {
    assert.equal((await opret({ username: 'trainer', pagePermissions: [] })).status, 409);
    assert.equal((await opret({ username: 'trainer2', email: 'trainer@klub.dk', pagePermissions: [] })).status, 409);
    assert.equal((await opret({ username: 'trainer@klub.dk', pagePermissions: [] })).status, 409);
    assert.equal((await opret({ username: 'med mellemrum', pagePermissions: [] })).status, 400);
    assert.equal((await opret({ username: 'x', pagePermissions: [] })).status, 400);
});

test('ikke sig selv: slette, ændre adgang, nulstille kode', async () => {
    const mig = (await brugere()).body.brugere.find(b => b.er_mig);
    assert.equal((await slet(mig.id)).status, 403);
    assert.equal((await ret(mig.id, { pagePermissions: ['holdkamp'] })).status, 403);
    assert.equal((await nulstil(mig.id)).status, 403);
});

test('ændret adgang virker med det samme i den åbne session', async () => {
    const b = await nyBruger('kasserer', ['sponsors', 'users']);
    assert.equal((await brugere(b.token)).status, 200);
    const r = await ret(b.id, { pagePermissions: ['sponsors'] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await brugere(b.token)).status, 403);
});

test('en med Brugere (men ikke alle sider) kan give fuld adgang — også til en ny bruger', async () => {
    const b = await nyBruger('formand', ['users']);
    const o = await opret({ username: 'naestformand', pagePermissions: null }, b.token);
    assert.equal(o.status, 201);
    assert.equal(o.body.bruger.page_permissions, null);
});

test('mindst én med Brugere: to, der samtidig fjerner hinanden, efterlader altid én', async () => {
    // Den, der handler, har selv Brugere og kan ikke handle på sig selv — så
    // reglen rammer kun, når to gør det samtidig (rækkerne låses i transaktionen)
    const L = await opretKlub('sidsteklub', 'Sidsteklub');
    const q = (sti, token, method = 'GET', body) => kald(sti, { method, host: L.host, token, body });
    for (let runde = 0; runde < 5; runde++) {
        // Kun to har Brugere: a og b (klubbens første admin mister den)
        const lav = async (navn) => {
            const o = await q('/api/club-admin/users', L.adminToken, 'POST', { username: navn, pagePermissions: ['users'] });
            const l = await kald('/api/club-admin/login', { method: 'POST', host: L.host, body: { username: navn, password: o.body.midlertidigKode } });
            const s = await q('/api/club-admin/password', l.body.token, 'PUT', { currentPassword: o.body.midlertidigKode, newPassword: 'egen-kode-' + navn });
            return { id: o.body.bruger.id, token: s.body.token };
        };
        await rodQuery(L.db, 'UPDATE club_admins SET page_permissions = NULL WHERE username = ?', [L.bruger]);
        const a = await lav(`a${runde}`);
        const b = await lav(`b${runde}`);
        await rodQuery(L.db, `UPDATE club_admins SET page_permissions = '["holdkamp"]' WHERE username NOT IN (?, ?)`, [`a${runde}`, `b${runde}`]);

        const [ra, rb] = await Promise.all([
            runde % 2 ? q(`/api/club-admin/users/${b.id}`, a.token, 'DELETE') : q(`/api/club-admin/users/${b.id}`, a.token, 'PUT', { pagePermissions: [] }),
            q(`/api/club-admin/users/${a.id}`, b.token, 'PUT', { pagePermissions: ['history'] })
        ]);
        const rows = await rodQuery(L.db, 'SELECT username, page_permissions FROM club_admins');
        const medRet = rows.filter(r => r.page_permissions === null || JSON.parse(r.page_permissions).includes('users'));
        assert.equal(medRet.length, 1, `runde ${runde}: ${ra.status}/${rb.status} ${JSON.stringify(rows)}`);
        // Den ene lykkedes; den anden blev afvist (409 sidste, eller 401/403, fordi
        // den selv havde mistet adgangen, inden kaldet kom frem)
        assert.ok([ra.status, rb.status].includes(200), `${ra.status}/${rb.status}`);
        assert.ok([409, 401, 403].includes(ra.status === 200 ? rb.status : ra.status), `${ra.status}/${rb.status}`);

        // Klar til næste runde: klubbens første admin får fuld adgang igen
        await rodQuery(L.db, 'DELETE FROM club_admins WHERE username IN (?, ?)', [`a${runde}`, `b${runde}`]);
        await rodQuery(L.db, 'UPDATE club_admins SET page_permissions = NULL WHERE username = ?', [L.bruger]);
    }
});

test('nulstil kode: den gamle virker ikke, sessionen slutter, og den nye er midlertidig', async () => {
    const b = await nyBruger('saelger', ['sponsors']);
    const n = await nulstil(b.id);
    assert.equal(n.status, 200);
    assert.equal((await kald('/api/match-history/all', { host: K.host, token: b.token })).status, 401);
    assert.equal((await login('saelger', b.kode)).status, 401);
    const l = await login('saelger', n.body.midlertidigKode);
    assert.equal(l.body.mustChangePassword, true);
});

test('slet: brugerens session slutter med det samme', async () => {
    const b = await nyBruger('vikar', ['history']);
    assert.equal((await slet(b.id)).status, 200);
    const r = await kald('/api/match-history/all', { host: K.host, token: b.token });
    assert.equal(r.status, 401);
    assert.equal((await slet(b.id)).status, 404);
});

test('en anden klubs admin kan hverken se eller ændre klubbens brugere', async () => {
    const enAf = (await brugere()).body.brugere.find(b => !b.er_mig);
    assert.equal((await kald('/api/club-admin/users', { host: K.host, token: anden.adminToken })).status, 403);
    assert.equal((await kald(`/api/club-admin/users/${enAf.id}`, { method: 'DELETE', host: K.host, token: anden.adminToken })).status, 403);
    // ... og ens eget token på sin egen klub ser kun sin egen klubs brugere
    const egne = await kald('/api/club-admin/users', { host: anden.host, token: anden.adminToken });
    assert.deepEqual(egne.body.brugere.map(b => b.username), [anden.bruger]);
});

test('demoen og admin.-adressen har ingen side Brugere', async () => {
    for (const host of ['127.0.0.1', ADMIN_HOST]) {
        const r = await kald('/api/club-admin/users', { host, token: K.adminToken });
        assert.equal(r.status, 403, host);
    }
});

test('super-admin ser de samme brugere og loggen, og dens ændringer logges', async () => {
    const sa = await kald(`/api/super-admin/clubs/${K.id}/admins`, { host: ADMIN_HOST, token: superT });
    assert.equal(sa.status, 200);
    const trainer = sa.body.find(b => b.username === 'trainer');
    assert.deepEqual(trainer.page_permissions, ['holdkamp']);
    assert.equal(trainer.must_change_password, false);

    const p = await kald(`/api/super-admin/clubs/${K.id}/admins/${trainer.id}/permissions`, {
        method: 'PUT', host: ADMIN_HOST, token: superT, body: { pagePermissions: ['holdkamp', 'users'] }
    });
    assert.equal(p.status, 200);

    const log = await kald(`/api/super-admin/clubs/${K.id}/admins/log`, { host: ADMIN_HOST, token: superT });
    assert.equal(log.status, 200);
    const seneste = log.body[0];
    assert.equal(seneste.rolle, 'super');
    assert.equal(seneste.handling, 'rettigheder');
    assert.equal(seneste.bruger, 'trainer');
    assert.equal(seneste.detaljer, 'Holdkamp → Holdkamp, Brugere');

    // Klubben ser den samme log, med sine egne handlinger
    const kl = await kald('/api/club-admin/users/log', { host: K.host, token: K.adminToken });
    assert.equal(kl.status, 200);
    const handlinger = kl.body.map(r => `${r.handling}:${r.bruger}`);
    for (const h of ['oprettet:trainer', 'kode_skiftet:trainer', 'rettigheder:kasserer', 'kode_nulstillet:saelger', 'slettet:vikar']) {
        assert.ok(handlinger.includes(h), `${h} mangler i ${handlinger.join(', ')}`);
    }
    const oprettet = kl.body.find(r => r.handling === 'oprettet' && r.bruger === 'trainer');
    assert.equal(oprettet.udfoert_af, K.bruger);
    assert.equal(oprettet.rolle, 'klub');
    assert.equal(oprettet.detaljer, 'Adgang: Holdkamp');
    // Ingen koder i loggen
    assert.doesNotMatch(JSON.stringify(kl.body), /[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}|egen-kode/);
});

test('super-admin er ikke bundet af "mindst én med Brugere"', async () => {
    const L = await opretKlub('superryd', 'Superryd');
    const ejer = (await kald(`/api/super-admin/clubs/${L.id}/admins`, { host: ADMIN_HOST, token: superT })).body[0];
    const p = await kald(`/api/super-admin/clubs/${L.id}/admins/${ejer.id}/permissions`, {
        method: 'PUT', host: ADMIN_HOST, token: superT, body: { pagePermissions: ['holdkamp'] }
    });
    assert.equal(p.status, 200);
    assert.equal((await kald(`/api/super-admin/clubs/${L.id}/admins/${ejer.id}`, { method: 'DELETE', host: ADMIN_HOST, token: superT })).status, 200);
});

// Siden Spillere er fjernet (migration 070): rettigheden ryddes hos dem, der havde den
test('migration 070: "playerinfo" fjernes fra brugernes adgang, resten bevares', async () => {
    const { splitStatements } = require('../../config/migrationRunner');
    const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../migrations/070_fjern_spillere.sql'), 'utf8');
    const for_ = { 'm070-flere': ['holdkamp', 'playerinfo', 'history'], 'm070-kun': ['playerinfo'], 'm070-uden': ['holdkamp'], 'm070-alle': null };
    for (const [navn, sider] of Object.entries(for_)) {
        await rodQuery(K.db, 'INSERT INTO club_admins (username, password_hash, page_permissions) VALUES (?, ?, ?)', [navn, 'x', sider && JSON.stringify(sider)]);
    }
    for (const s of splitStatements(sql)) await rodQuery(K.db, s);
    const efter = Object.fromEntries((await rodQuery(K.db, "SELECT username, page_permissions FROM club_admins WHERE username LIKE 'm070-%'"))
        .map(r => [r.username, r.page_permissions && JSON.parse(r.page_permissions)]));
    assert.deepEqual(efter, { 'm070-flere': ['holdkamp', 'history'], 'm070-kun': [], 'm070-uden': ['holdkamp'], 'm070-alle': null });
    await rodQuery(K.db, "DELETE FROM club_admins WHERE username LIKE 'm070-%'");
    assert.equal((await rodQuery(K.db, "SHOW TABLES LIKE 'player_info'")).length, 0);
});
