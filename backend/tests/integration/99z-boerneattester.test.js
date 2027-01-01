/**
 * Børneattester gennem databasen: kun de udpegede ser siden (heller ikke fuld adgang
 * eller super-admin), listen følger holdene, og datoerne slettes igen. Opdigtede navne.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant, closeAll } = require('../../config/tenantPools');
const { transaktion } = require('../../config/database');
const ba = require('../../config/boerneattester');
const { saesonNu } = require('../../config/holdOpstilling');

let K, L, sa, idag;
const ider = {};
after(async () => {
    await closeAll();
    await require('../../config/masterDatabase').pool.end().catch(() => {});
});
const db = (sql, v) => rodQuery(K.db, sql, v);
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const udpeg = (brugere) => som(K)('/api/club-admin/users/boerneattester', 'PUT', { brugere });
const person = async (navn) => ok(await som(K)('/api/boerneattester')).personer.find(p => p.navn === navn);
const nat = (dag) => runWithTenant(K.db, () => transaktion(({ query: q }) => ba.ryd(q, dag)));

before(async () => {
    K = await opretKlub('attest', 'Attestklubben');
    L = await opretKlub('attest2', 'Naboklubben');
    sa = await superToken();
    for (const u of ['anna', 'bo', 'carl', 'dorte']) ider[u] = (await db("INSERT INTO club_admins (username, password_hash, page_permissions) VALUES (?, 'x', '[]')", [u])).insertId;
    ider.admin = (await db("SELECT id FROM club_admins WHERE username = 'admin'"))[0].id;
    const hold = async (navn, gruppe, bruger, traener = '') => {
        const id = (await db('INSERT INTO traeningshold (navn, gruppe, saeson_start, saeson_slut, traener) VALUES (?, ?, CURDATE() - INTERVAL 100 DAY, CURDATE() + INTERVAL 100 DAY, ?)', [navn, gruppe, traener])).insertId;
        if (bruger) await db('INSERT INTO traeningshold_traenere VALUES (?, ?)', [id, bruger]);
        return id;
    };
    ider.u11 = await hold('U11', 'ungdom', ider.anna);
    ider.motion = await hold('Motion', 'motionist', ider.bo);
    await hold('U13', 'ungdom', null, 'Egon Tekst');
    await db('INSERT INTO hold_holdledere (saeson, bp_klub, hold_noegle, brugernavn) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
        [String(saesonNu(new Date())), '1', 'U13 Testby 1', 'carl', '2019', '1', 'U13 Testby 1', 'dorte']);
});

test('slået fra findes intet; slået til ser ingen siden, før nogen er udpeget', async () => {
    assert.equal((await som(K)('/api/boerneattester/status')).status, 404);
    assert.equal((await udpeg([ider.admin])).status, 404);
    assert.equal(ok(await som(K)('/api/club-admin/users')).boerneattester, undefined);
    assert.deepEqual(ok(await kontakt(K, ['boerneattester'])).klubstyring_dele, ['boerneattester']);
    assert.deepEqual(ok(await som(K)('/api/boerneattester/status')), { adgang: false, antal: 0 });
    for (const [sti, m, b] of [['', 'GET'], ['/forny', 'PUT', { aar: 1 }], [`/bruger/${ider.anna}`, 'PUT', {}], ['/personer', 'POST', { navn: 'X', rolle: 'andet' }], ['/personer/1', 'DELETE']]) {
        assert.equal((await som(K)(`/api/boerneattester${sti}`, m, b)).status, 403, `${m} ${sti}`);
    }
    assert.equal((await som(L)('/api/boerneattester/status')).status, 404, 'naboklubben');
    assert.equal((await kald('/api/boerneattester', { host: K.host })).status, 401);
});

test('udpeget: ser listen; ændringen står i loggen; super-admin inde i klubben ser den ikke', async () => {
    ok(await udpeg([ider.admin]));
    assert.deepEqual(ok(await som(K)('/api/club-admin/users')).boerneattester, [ider.admin]);
    assert.deepEqual((await db("SELECT handling, bruger FROM club_admin_log WHERE handling LIKE 'boerne%'")).map(r => [r.handling, r.bruger]), [['boerneattest_til', 'admin']]);
    const d = ok(await som(K)('/api/boerneattester'));
    assert.deepEqual(d.personer.map(p => [p.navn, p.status]), [['anna', 'mangler'], ['bo', 'ikke'], ['carl', 'mangler']]);
    assert.deepEqual(d.forslag, [{ navn: 'Egon Tekst', hold: ['U13'] }]);
    assert.equal(ok(await som(K)('/api/boerneattester/status')).antal, 2);
    idag = d.idag;
    const { kode } = ok(await kald(`/api/super-admin/clubs/${K.id}/aabn`, { method: 'POST', host: ADMIN_HOST, token: sa }));
    const inde = ok(await kald('/api/club-admin/super-adgang', { method: 'POST', host: K.host, body: { kode } })).token;
    assert.equal(ok(await som(K, inde)('/api/boerneattester/status')).adgang, false);
    assert.equal((await som(K, inde)('/api/boerneattester')).status, 403);
});

test('en spiller under 15 år på et motionshold gør, at træneren skal have en attest', async () => {
    const m = (await db("INSERT INTO medlemmer (fornavn, foedselsdato) VALUES ('Prøve', CURDATE() - INTERVAL 14 YEAR)")).insertId;
    await db('INSERT INTO traeningshold_medlemmer (hold_id, medlem_id) VALUES (?, ?)', [ider.motion, m]);
    assert.equal((await person('bo')).status, 'mangler');
    await db('UPDATE medlemmer SET foedselsdato = CURDATE() - INTERVAL 15 YEAR WHERE id = ?', [m]);
    assert.equal((await person('bo')).status, 'ikke');
});

test('dato, fornyelse, klubbens eget valg og personer uden bruger', async () => {
    const saet = (b, id = ider.anna) => som(K)(`/api/boerneattester/bruger/${id}`, 'PUT', b);
    for (const d of ['2004-01-01', '2999-01-01', 'vrøvl']) assert.equal((await saet({ indhentet: d })).status, 400, d);
    assert.equal((await saet({ indhentet: idag }, ider.dorte)).status, 404, 'ikke på listen');
    ok(await saet({ indhentet: idag, skal: null }));
    assert.equal((await person('anna')).status, 'ok');
    ok(await saet({ indhentet: '2015-01-01', skal: null }));
    assert.equal((await person('anna')).status, 'forny');
    assert.equal((await som(K)('/api/boerneattester/forny', 'PUT', { aar: 7 })).status, 400);
    ok(await som(K)('/api/boerneattester/forny', 'PUT', { aar: 0 }));
    assert.equal((await person('anna')).status, 'ok');
    ok(await som(K)('/api/boerneattester/forny', 'PUT', { aar: 3 }));
    ok(await saet({ indhentet: null, skal: false }, ider.carl));
    assert.equal((await person('carl')).status, 'ikke');

    assert.equal((await som(K)('/api/boerneattester/personer', 'POST', { navn: 'Egon 010170-1234', rolle: 'traener' })).status, 400, 'CPR');
    const { id } = ok(await som(K)('/api/boerneattester/personer', 'POST', { navn: ' Egon  Tekst ', rolle: 'traener' }));
    const d = ok(await som(K)('/api/boerneattester'));
    assert.equal(d.personer.find(p => p.id === id).status, 'mangler');
    assert.deepEqual(d.forslag, []);
    ok(await som(K)(`/api/boerneattester/personer/${id}`, 'PUT', { navn: 'Egon Tekst', rolle: 'andet', indhentet: idag }));
    assert.equal((await person('Egon Tekst')).status, 'ok');
    // En brugers række kan ikke rettes eller slettes som en person
    const [r] = await db('SELECT id FROM boerneattester WHERE bruger_id = ?', [ider.anna]);
    assert.equal((await som(K)(`/api/boerneattester/personer/${r.id}`, 'DELETE')).status, 404);
    ok(await som(K)(`/api/boerneattester/personer/${id}`, 'DELETE'));
});

test('påmindelse på mail: højst hver 30. dag, kun til udpegede, uden navne', async () => {
    const mail = require('../../config/mail');
    const [send, kan] = [mail.send, mail.kanSende];
    const sendt = [];
    mail.send = async (m) => { sendt.push(m); return true; };
    mail.kanSende = () => true;
    try {
        await db("UPDATE club_admins SET email = CONCAT(username, '@example.dk')");
        const { query } = require('../../config/database');
        const koer = (dag) => runWithTenant(K.db, () => ba.paamind(query, { idag: dag, adresse: 'https://attest.test', klub: 'Attestklubben' }));
        // Regnet fra i dag: faste datoer i fortiden passer ikke med spillernes alder, som regnes fra dags dato
        const om = (n) => new Date(Date.parse(idag) + n * 86400000).toISOString().slice(0, 10);
        assert.equal(await koer(idag), 0, 'første gang sættes kun datoen');
        assert.equal(await koer(om(29)), 0);
        assert.equal(await koer(om(30)), 1);
        assert.equal(await koer(om(59)), 0);
        assert.equal(sendt[0].til, 'admin@example.dk');
        assert.match(sendt[0].tekst, /1 person .*fornyet/);
        assert.ok(!/anna|bo\b|carl/.test(sendt[0].tekst));
    } finally { mail.send = send; mail.kanSende = kan; }
});

test('sletning: et år uden hold, slettet bruger, og sæsonpause beholder datoen', async () => {
    await nat(idag);
    await db('DELETE FROM traeningshold_traenere WHERE bruger_id = ?', [ider.anna]);
    const p = await person('anna');
    assert.deepEqual([p.status, p.slettes, p.indhentet], ['pause', ba.plusAar(idag, 1), '2015-01-01']);
    const dagFoer = new Date(Date.parse(p.slettes) - 86400000).toISOString().slice(0, 10);
    await nat(dagFoer);
    assert.ok(await person('anna'));
    await nat(p.slettes);
    assert.equal(await person('anna'), undefined);

    ok(await som(K)(`/api/club-admin/users/${ider.carl}`, 'DELETE'));
    assert.equal((await db('SELECT COUNT(*) AS n FROM boerneattester WHERE bruger_id = ?', [ider.carl]))[0].n, 0);
    ok(await udpeg([]));
    assert.equal((await som(K)('/api/boerneattester')).status, 403, 'adgangen taget: virker med det samme');
});
