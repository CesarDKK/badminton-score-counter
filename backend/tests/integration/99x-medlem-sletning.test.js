/**
 * Automatisk sletning af medlemsoplysninger (config/medlemSletning.js) mod en rigtig
 * database: hver frist lige før og lige efter. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant, closeAll } = require('../../config/tenantPools');
const { transaktion } = require('../../config/database');
const s = require('../../config/medlemSletning');

let K, L, sa;
after(async () => {
    await closeAll();
    await require('../../config/masterDatabase').pool.end().catch(() => {});
});
const IDAG = '2033-01-10';
const db = (sql, v) => rodQuery(K.db, sql, v);
const koer = (idag = IDAG) => runWithTenant(K.db, () => transaktion(({ query: q }) => s.ryd(q, idag)));
const ny = async (tabel, r) => (await db(`INSERT INTO ${tabel} SET ?`, [r])).insertId;
const medlem = (fornavn, r = {}) => ny('medlemmer', { fornavn, efternavn: 'Prøve', foedselsdato: '2015-01-01', koen: 'k', mail: 'a@example.dk', telefon: '1', adresse: 'Vej 1', postnr: '2800', bynavn: 'By', note: 'x', bp_spiller_id: '9', ...r });
const findes = async (tabel, id) => (await db(`SELECT id FROM ${tabel} WHERE id = ?`, [id])).length === 1;
const klubstyring = (klub, aktiv) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv, dele: ['medlemmer', 'traening', 'minside', 'betaling'] } });

before(async () => {
    K = await opretKlub('sletning', 'Sletteklubben');
    L = await opretKlub('sletning2', 'Naboklubben');
    sa = await superToken();
    for (const k of [K, L]) assert.equal((await klubstyring(k, true)).status, 200);
});

test('udmeldte: kontaktoplysninger efter 3 år, resten efter 5 hele kalenderår; aktive røres ikke', async () => {
    const [fUd, fDelt] = [await ny('medlem_familier', { navn: 'Ud' }), await ny('medlem_familier', { navn: 'Delt' })];
    await ny('medlem_kontakter', { familie_id: fUd, navn: 'Far Ud' });
    const kDelt = await ny('medlem_kontakter', { familie_id: fDelt, navn: 'Mor Delt' });
    const aktiv = await medlem('Aktiv', { familie_id: fDelt, indmeldt: '2010-01-01' });
    const soesk = await medlem('Søskende', { familie_id: fDelt, udmeldt: '2030-01-10' });
    const frisk = await medlem('Frisk', { udmeldt: '2030-01-11' });
    const ene = await medlem('Ene', { familie_id: fUd, udmeldt: '2029-05-01' });
    const gammel = await medlem('Gammel', { udmeldt: '2027-12-31' });
    const lige = await medlem('Lige', { udmeldt: '2028-01-01' });
    await koer();
    const r = Object.fromEntries((await db('SELECT * FROM medlemmer')).map(m => [m.id, m]));
    assert.equal(r[gammel], undefined);
    assert.ok(r[lige]);
    assert.deepEqual([r[aktiv].mail, r[aktiv].familie_id, r[frisk].mail, r[frisk].note], ['a@example.dk', fDelt, 'a@example.dk', 'x']);
    for (const id of [soesk, ene]) {
        const m = r[id];
        assert.deepEqual([m.mail, m.telefon, m.adresse, m.koen, m.note, m.bp_spiller_id, m.familie_id], ['', '', '', '', '', null, null]);
        assert.deepEqual([m.efternavn, m.postnr, m.bynavn, !!m.foedselsdato, !!m.udmeldt], ['Prøve', '2800', 'By', true, true]);
    }
    assert.deepEqual([await findes('medlem_familier', fUd), await findes('medlem_familier', fDelt), await findes('medlem_kontakter', kDelt)], [false, true, true]);
    assert.equal((await db('SELECT COUNT(*) AS n FROM medlem_kontakter WHERE familie_id = ?', [fUd]))[0].n, 0);
});

test('hold, fremmøde og kontingent følger sæsonen; et slettet krav opstår ikke igen', async () => {
    const m = await medlem('Spiller');
    const hold = (navn, slut) => ny('traeningshold', { navn, saeson_start: `${slut.slice(0, 4) - 1}-08-01`, saeson_slut: slut, pris: 500 });
    const [h7, h4, h2, h0] = [await hold('For 7 år siden', '2026-01-09'), await hold('4 år', '2029-01-09'), await hold('2 år', '2031-01-09'), await hold('Nu', '2032-06-30')];
    const krav = (hold_id, slut, r) => ny('betalingskrav', { medlem_id: m, medlem_navn: 'S', hold_id, saeson: 'x', saeson_start: `${slut - 1}-08-01`, fuld_pris: 500, ...r });
    const gmlBetalt = await krav(h7, 2026, { betalt: 500, betalt_dato: '2026-01-09' });
    const senBetalt = await ny('betalingskrav', { medlem_id: m + 1000, hold_id: h7, saeson: 'x', saeson_start: '2025-08-01', fuld_pris: 500, betalt: 500, betalt_dato: '2027-02-01' });
    const gmlUbetalt = await krav(h4, 2029, {}), betalt4 = await ny('betalingskrav', { medlem_id: m + 1000, hold_id: h4, saeson: 'x', saeson_start: '2028-08-01', fuld_pris: 500, betalt: 500, betalt_dato: '2028-09-01' });
    const ubetalt2 = await krav(h2, 2031, {});
    for (const h of [h7, h4, h2, h0]) {
        await db('INSERT INTO traeningshold_medlemmer SET ?', [{ hold_id: h, medlem_id: m }]);
        await db('INSERT INTO traening_fremmoede SET ?', [{ hold_id: h, dato: '2030-01-01', medlem_id: m, moedt: 1 }]);
    }
    for (const h of [h7, h2, h0]) await db('INSERT INTO traening_aflysninger SET ?', [{ hold_id: h, dato: '2030-01-01', af: 'traener' }]);
    await koer();
    assert.deepEqual([await findes('traeningshold', h7), await findes('traeningshold', h4)], [false, true]);
    assert.deepEqual((await db('SELECT hold_id FROM traening_fremmoede')).map(r => r.hold_id), [h0]);
    assert.deepEqual((await db('SELECT hold_id FROM traening_aflysninger')).map(r => r.hold_id), [h0]);
    assert.deepEqual((await db('SELECT id FROM betalingskrav ORDER BY id')).map(r => r.id), [senBetalt, betalt4, ubetalt2]);
    assert.equal(await findes('betalingskrav', gmlBetalt) || await findes('betalingskrav', gmlUbetalt), false);
    // Kassereren åbner siden: krav for sæsoner, der er slut for over 3 år siden, laves ikke
    const slut = async (id, aar) => db('UPDATE traeningshold SET saeson_slut = CURDATE() - INTERVAL ? YEAR - INTERVAL 1 DAY WHERE id = ?', [aar, id]);
    await slut(h4, 3); await slut(h0, 1);
    const r = await kald('/api/betaling', { host: K.host, token: K.adminToken });
    assert.equal(r.status, 200);
    const holdene = r.body.krav.filter(k => k.medlem_id === m).map(k => k.hold_id);
    assert.deepEqual([holdene.includes(h4), holdene.includes(h0)], [false, true]);
});

test('selvoprettet uden hold går efter 1 år, men ikke når klubben har rettet medlemmet', async () => {
    const r = { selvoprettet: 1, aendret_af: 'Min side', oprettet: '2031-12-01' };
    const [vaek, rettet, nyt] = [await medlem('Aldrig', r), await medlem('Rettet', { ...r, aendret_af: 'admin' }), await medlem('Nyt', { ...r, oprettet: '2032-06-01' })];
    await koer();
    assert.deepEqual([await findes('medlemmer', vaek), await findes('medlemmer', rettet), await findes('medlemmer', nyt)], [false, true, true]);
});

test('login uden familie går efter 30 dage; koder, invitationer og mailoversigt ryddes', async () => {
    const f = await ny('medlem_familier', { navn: 'Har' });
    await medlem('Barn', { familie_id: f });
    const [med, uden] = [await ny('medlem_logins', { mail: 'med@example.dk', kode_hash: 'x' }), await ny('medlem_logins', { mail: 'uden@example.dk', kode_hash: 'x' })];
    await db('INSERT INTO medlem_login_familier SET ?', [{ login_id: med, familie_id: f }]);
    await db("INSERT INTO medlem_login_koder (mail, kode_aftryk, udloeber, oprettet) VALUES ('a', 'x', UTC_TIMESTAMP() - INTERVAL 2 DAY, UTC_TIMESTAMP()), ('b', 'x', UTC_TIMESTAMP(), UTC_TIMESTAMP())");
    await db("INSERT INTO medlem_invitationer (familie_id, mail, af_login_id, udloeber) VALUES (?, 'a', 1, UTC_TIMESTAMP() - INTERVAL 2 DAY), (?, 'b', 1, UTC_TIMESTAMP())", [f, f]);
    await db("INSERT INTO medlem_mails (sendt, emne) VALUES ('2031-01-01', 'gammel'), ('2031-02-01', 'ny')");
    await koer('2033-01-10');
    assert.ok(await findes('medlem_logins', uden), 'den første nat sættes kun datoen');
    await koer('2033-02-08');
    assert.ok(await findes('medlem_logins', uden));
    await koer('2033-02-09');
    assert.deepEqual([await findes('medlem_logins', uden), await findes('medlem_logins', med)], [false, true]);
    assert.deepEqual((await db('SELECT mail FROM medlem_login_koder')).map(r => r.mail), ['b']);
    assert.deepEqual((await db('SELECT mail FROM medlem_invitationer')).map(r => r.mail), ['b']);
    assert.equal((await db('SELECT COUNT(*) AS n FROM medlem_mails WHERE emne = ?', ['gammel']))[0].n, 0);
});

test('klubbens brugere slettes efter 3 år uden login, aldrig den sidste med adgang til Brugere', async () => {
    const { rydInaktive } = require('../../config/klubBrugere');
    const navne = async () => (await db('SELECT username FROM club_admins ORDER BY username')).map(r => r.username);
    const bruger = (username, dage, perms) => db("INSERT INTO club_admins (username, password_hash, page_permissions, last_login_at) VALUES (?, 'x', ?, NOW() - INTERVAL 3 YEAR + INTERVAL ? DAY)", [username, perms, dage]);
    await bruger('laengevaek', -2, '["fremmoede"]');
    await bruger('snart', 30, null);
    await bruger('efterskole', 400, null);
    await db("INSERT INTO hold_kontakter (brugernavn, telefon) VALUES ('laengevaek', '1')");
    const liste = (await kald('/api/club-admin/users', { host: K.host, token: K.adminToken })).body.brugere;
    assert.deepEqual(liste.filter(b => b.slettes).map(b => b.username).sort(), ['laengevaek', 'snart']);
    const nat = (idag) => runWithTenant(K.db, () => transaktion(({ query: q }) => rydInaktive(q, idag)));
    assert.equal(await nat(new Date().toISOString().slice(0, 10)), 1);
    assert.deepEqual(await navne(), ['admin', 'efterskole', 'snart']);
    assert.equal((await db("SELECT COUNT(*) AS n FROM hold_kontakter WHERE brugernavn = 'laengevaek'"))[0].n, 0);
    assert.equal((await db("SELECT detaljer FROM club_admin_log WHERE bruger = 'laengevaek'"))[0].detaljer, 'Ikke logget ind i 3 år');
    await nat('2099-01-01');
    assert.deepEqual(await navne(), ['admin'], 'den, der senest var inde, bliver');
});

test('klubstyring slået fra: alt slettes efter 90 dage, og kun hos den klub', async () => {
    const stille = { log() {}, error(...a) { throw new Error(a.join(' ')); } };
    const antal = async (k) => (await rodQuery(k.db, 'SELECT COUNT(*) AS n FROM medlemmer'))[0].n;
    await rodQuery(L.db, "INSERT INTO medlemmer (fornavn) VALUES ('Nabo')");
    const fra = (dage) => rodQuery('badminton_master', 'UPDATE clubs SET klubstyring_fra = NOW() - INTERVAL ? DAY WHERE id = ?', [dage, K.id]);
    const af = await klubstyring(K, false);
    assert.ok(af.body.klubstyring_slettes);
    await fra(89);
    await s.koerAlle({ log: stille, kun: [K.id, L.id] });
    assert.ok(await antal(K) > 0);
    // Slået til igen: fristen er væk
    assert.equal((await klubstyring(K, true)).body.klubstyring_slettes, null);
    await s.koerAlle({ log: stille, kun: [K.id, L.id] });
    assert.ok(await antal(K) > 0);
    await klubstyring(K, false);
    await fra(91);
    await s.koerAlle({ log: stille, kun: [K.id, L.id] });
    for (const t of s.TABELLER) assert.equal((await db(`SELECT COUNT(*) AS n FROM ${t}`))[0].n, 0, t);
    assert.equal(await antal(L), 1);
});
