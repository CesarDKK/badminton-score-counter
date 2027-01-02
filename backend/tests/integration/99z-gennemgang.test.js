/**
 * Fejl fundet ved gennemgangen 2027-01-02, gennem databasen: rettes "Første dag" på
 * et hold, får ingen en regning mere; en planlagt udmeldelse venter, mens et nyt
 * tilbud kan besvares; en frivillig, der har oprettet sig selv, slettes ikke; et
 * enkelt tilbud kan ikke få en frist efter åbningen; og Medlemmer viser først
 * "Mangler" efter betalingsdatoen. Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant } = require('../../config/tenantPools');

let K, sa, idag, id = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sql = (s, p = []) => rodQuery(K.db, s, p);
const ms = (token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: K.host, token, body });
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const sidsteMail = (til, emne = /./) => mails().filter(m => m.til === til && emne.test(m.emne)).pop();
const krav = async () => ok(await som('/api/betaling')).krav.filter(k => k.hold_id === id.hold);
// Alt i testen ligger i samme sæson (1. juli til 30. juni), også når den køres i juni
const iSaeson = (dato, slut) => (dato > slut ? slut : dato);

before(async () => {
    K = await opretKlub('gennemgang', 'Gennemgangsklubben');
    sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['traening', 'minside', 'betaling'] } }));
    idag = ok(await som('/api/medlemmer')).idag;
    const aar = Number(idag.slice(0, 4)) + (idag.slice(5) >= '07-01' ? 1 : 0);
    id.slut = `${aar}-06-30`;
    id.hold = ok(await som('/api/traening/hold', 'POST', { navn: 'Tirsdagsholdet', gruppe: 'senior', pladser: 10, pris: 1200, saeson_start: plusDage(idag, -20), saeson_slut: id.slut, tilmelding_form: 'aaben' })).id;
    id.ane = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Ane', efternavn: 'Lind', foedselsdato: '1990-03-03' })).id;
    id.bent = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Bent', efternavn: 'Lind', foedselsdato: '1988-04-04' })).id;
    for (const m of [id.ane, id.bent]) ok(await som(`/api/traening/hold/${id.hold}/spillere`, 'POST', { medlem_id: m }));
});

test('rettes "Første dag" i samme sæson, får ingen en regning mere, og det betalte står som betalt', async () => {
    let k = await krav();
    assert.equal(k.length, 2);
    ok(await som(`/api/betaling/krav/${k.find(x => x.medlem_id === id.ane).id}/betalt`, 'POST', { dato: idag, maade: 'bank' }));
    const h = ok(await som('/api/traening?kladder=1')).hold.find(x => x.id === id.hold);
    ok(await som(`/api/traening/hold/${id.hold}`, 'PUT', { ...h, saeson_start: plusDage(idag, -13), pris: 1200 }));
    k = await krav();
    assert.equal(k.length, 2, 'stadig ét krav pr. spiller');
    assert.equal(k.find(x => x.medlem_id === id.ane).rest, 0, 'Ane har stadig betalt');
    assert.equal(k.find(x => x.medlem_id === id.bent).rest, 1200);
    assert.equal(Number((await sql('SELECT COUNT(*) AS n FROM betalingskrav WHERE hold_id = ?', [id.hold]))[0].n), 2);
});

test('en planlagt udmeldelse venter, mens et nyt tilbud kan besvares', async () => {
    const nat = (dag) => runWithTenant(K.db, () => require('../../config/udmeldelse').natligt(require('../../config/database').query, dag));
    const udmeldt = async () => (await sql("SELECT DATE_FORMAT(udmeldt, '%Y-%m-%d') AS d FROM medlemmer WHERE id = ?", [id.bent]))[0].d;
    id.nyt = ok(await som('/api/traening/hold', 'POST', { navn: 'Næste års hold', gruppe: 'senior', pladser: 10, saeson_start: plusDage(id.slut, 32), saeson_slut: plusDage(id.slut, 300), tilmelding_form: 'lukket' })).id;
    await sql("UPDATE medlemmer SET udmeldes = ?, udmeldes_grund = 'uafklaret' WHERE id = ?", [id.slut, id.bent]);
    const efter = plusDage(id.slut, 1);
    await sql("INSERT INTO hold_tilbud (hold_id, medlem_id, frist, pris, hold_navn, tid_tekst, kode_aftryk, af) VALUES (?, ?, ?, 0, 'Næste års hold', '', 'x', 'test')", [id.nyt, id.bent, plusDage(efter, 5)]);
    assert.deepEqual(await nat(efter), { udmeldt: 0, blev: 0 });
    assert.equal(await udmeldt(), null, 'ikke meldt ud, mens tilbuddet er åbent');
    // Fristen går, uden svar: så gælder planen igen
    await sql("UPDATE hold_tilbud SET status = 'udloebet' WHERE medlem_id = ?", [id.bent]);
    assert.deepEqual(await nat(plusDage(efter, 6)), { udmeldt: 1, blev: 0 });
    assert.ok(await udmeldt());
});

test('en frivillig, der har oprettet sig selv, slettes ikke efter et år', async () => {
    const s = require('../../config/medlemSletning');
    const { transaktion } = require('../../config/database');
    const ny = async (fornavn) => (await sql("INSERT INTO medlemmer (fornavn, efternavn, type, selvoprettet, aendret_af, oprettet) VALUES (?, 'Selv', 'passiv', TRUE, 'Min side', '2020-01-01')", [fornavn])).insertId;
    const [rolle, traener, ingen] = [await ny('Rolle'), await ny('Træner'), await ny('Ingen')];
    await sql("INSERT INTO medlem_roller (medlem_id, rolle) VALUES (?, 'bestyrelse')", [rolle]);
    await sql('INSERT INTO traeningshold_medlemstraenere (hold_id, medlem_id) VALUES (?, ?)', [id.hold, traener]);
    await runWithTenant(K.db, () => transaktion(({ query: q }) => s.ryd(q, idag)));
    const findes = async (m) => (await sql('SELECT id FROM medlemmer WHERE id = ?', [m])).length === 1;
    assert.equal(await findes(rolle), true, 'har en opgave');
    assert.equal(await findes(traener), true, 'er træner på et hold');
    assert.equal(await findes(ingen), false, 'uden noget i klubben slettes som før');
});

test('et enkelt tilbud kan ikke få en svarfrist på eller efter dagen, hvor holdet åbner', async () => {
    const aabner = plusDage(idag, 10);
    await sql('UPDATE traeningshold SET aabner = ?, aabner_form = ? WHERE id = ?', [aabner, 'aaben', id.nyt]);
    const r = await som('/api/tilbud', 'POST', { hold_id: id.nyt, medlem_id: id.ane, frist: aabner });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /åbner for alle/);
    ok(await som('/api/tilbud', 'POST', { hold_id: id.nyt, medlem_id: id.ane, frist: plusDage(aabner, -1) }));
    // Datoen for åbning kan ikke flyttes hen før et tilbuds frist
    assert.equal((await som('/api/fordeling/aabning', 'PUT', { dato: plusDage(aabner, -3) })).status, 400);
});

test('Medlemmer viser først "Mangler", når betalingsdatoen er passeret', async () => {
    const saeson = (await krav())[0].saeson;
    const mangler = async () => ok(await som('/api/medlemmer?udmeldte=1')).medlemmer.find(m => m.id === id.bent).mangler || 0;
    assert.equal(await mangler(), 1200);
    ok(await som('/api/betaling/dato', 'PUT', { saeson, dato: iSaeson(plusDage(idag, 20), id.slut) }));
    assert.equal(await mangler(), 0, 'betales først senere');
});

test('prisen fra tilbuddet gælder: familien betaler højst den, også når holdet bliver dyrere', async () => {
    const start = plusDage(id.slut, 40);
    const hid = ok(await som('/api/traening/hold', 'POST', { navn: 'Prisholdet', gruppe: 'senior', pladser: 10, pris: 800, saeson_start: start, saeson_slut: plusDage(id.slut, 300), tilmelding_form: 'lukket' })).id;
    const tid = ok(await som('/api/tilbud', 'POST', { hold_id: hid, medlem_id: id.ane, frist: plusDage(idag, 5) })).id;
    const h = ok(await som('/api/traening?kladder=1')).hold.find(x => x.id === hid);
    const r = ok(await som(`/api/traening/hold/${hid}`, 'PUT', { ...h, pris: 1200 }));
    assert.deepEqual(r.tilbud_gammel_pris, { antal: 1, pris: 800 }, 'klubben får at vide, at et tilbud er ude med den gamle pris');
    ok(await som(`/api/tilbud/${tid}/svar`, 'POST', { svar: 'ja', hvordan: 'i telefonen' }));
    const mit = async () => ok(await som('/api/betaling')).krav.find(k => k.hold_id === hid && k.medlem_id === id.ane);
    assert.equal((await mit()).fuld_pris, 800, 'prisen fra tilbuddet');
    // En anden, der sættes på holdet, betaler holdets pris
    const ny = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Carl', efternavn: 'Lind', foedselsdato: '1991-01-01' })).id;
    ok(await som(`/api/traening/hold/${hid}/spillere`, 'POST', { medlem_id: ny }));
    assert.equal(ok(await som('/api/betaling')).krav.find(k => k.hold_id === hid && k.medlem_id === ny).fuld_pris, 1200);
    assert.equal((await mit()).fuld_pris, 800, 'stadig prisen fra tilbuddet efter en ny synk');
    // Sættes prisen ned under tilbuddet, følger familien med ned
    ok(await som(`/api/traening/hold/${hid}`, 'PUT', { ...h, pris: 600 }));
    assert.equal((await mit()).fuld_pris, 600);

    // Melder spilleren fra igen, gælder jaet ikke længere, så klubben kan give et nyt tilbud
    ok(await som(`/api/traening/hold/${hid}/spillere/${id.ane}`, 'DELETE'));
    assert.equal((await sql('SELECT status FROM hold_tilbud WHERE id = ?', [tid]))[0].status, 'trukket');
    // Slettes holdet, forsvinder det kontingent, der ikke er betalt noget på
    ok(await som(`/api/traening/hold/${hid}`, 'DELETE'));
    assert.equal(Number((await sql('SELECT COUNT(*) AS n FROM betalingskrav WHERE hold_id = ?', [hid]))[0].n), 0);
});

test('import: samme familienavn uden forældre samles kun, når adressen eller telefonen er ens', async () => {
    const kolonner = ['Fornavn', 'Efternavn', 'Født', 'Familie', 'Adresse', 'Telefon'];
    const raekker = [['Ib', 'Jensen', '1980-01-01', 'Jensen', 'Vej 1', ''], ['Bo', 'Jensen', '1975-01-01', 'Jensen', 'Gade 9', ''],
        ['Mia', 'Jensen', '2012-01-01', 'Jensen', 'Vej 1', ''], ['Al', 'Jensen', '1970-01-01', 'Jensen', '', '']];
    ok(await som('/api/medlemmer/import', 'POST', { kolonner, raekker, gem: true }));
    const alle = ok(await som('/api/medlemmer')).medlemmer.filter(m => m.efternavn === 'Jensen');
    const fam = (navn) => alle.find(m => m.fornavn === navn).familie_id;
    assert.equal(fam('Ib'), fam('Mia'), 'samme adresse: samme familie');
    assert.notEqual(fam('Ib'), fam('Bo'), 'en anden adresse: en anden familie');
    assert.notEqual(fam('Al'), fam('Ib'));
    assert.notEqual(fam('Al'), fam('Bo'));
});

test('et barns eget login kan ikke melde til et hold, der koster penge; en voksen kan', async () => {
    const barn = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: `${Number(idag.slice(0, 4)) - 12}-03-03`, mail: 'holm@example.dk',
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'holm@example.dk', telefon: '' }] } })).id;
    const aabent = ok(await som('/api/traening/hold', 'POST', { navn: 'Åbent hold', gruppe: 'ungdom', pladser: 10, pris: 700, saeson_start: plusDage(idag, -10), saeson_slut: id.slut, tilmelding_form: 'aaben' })).id;
    ok(await ms()('/kode', 'POST', { mail: 'holm@example.dk' }));
    const kode = (sidsteMail('holm@example.dk', /kode/i).tekst.match(/\b(\d{6})\b/) || [])[1];
    const token = ok(await ms()('/adgangskode', 'POST', { mail: 'holm@example.dk', kode, adgangskode: 'en-god-kode-123' })).token;
    ok(await ms(token)('/profil', 'PUT', { navn: 'Alma Holm', telefon: '' }));
    const r = await ms(token)(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: barn });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /En voksen i familien/);
    // Forælderen med sin egen mail på barnet er ikke barnet
    // Barnet kan ikke selv omdøbe sit login til en voksen
    assert.equal((await ms(token)('/profil', 'PUT', { navn: 'Mette Holm', telefon: '' })).status, 403);
    await sql("UPDATE medlem_logins SET navn = 'Mette Holm' WHERE mail = 'holm@example.dk'");
    assert.equal(ok(await ms(token)(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: barn })).status, 'plads');
});

test('Brugere viser, hvad hver side giver, og hvad personen laver; gæld ses kun med Betaling', async () => {
    const ny = ok(await som('/api/club-admin/users', 'POST', { username: 'kun-medlemmer', pagePermissions: ['medlemmer', 'fremmoede'] }));
    await sql('DELETE FROM saeson_betaling');   // en betalingsdato fra en tidligere test ville skjule gælden
    const gaeld = ok(await som('/api/traening/hold', 'POST', { navn: 'Gældsholdet', gruppe: 'senior', pladser: 5, pris: 500, saeson_start: plusDage(idag, -20), saeson_slut: id.slut, tilmelding_form: 'aaben' })).id;
    const skylder = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Gerda', efternavn: 'Skyldner', foedselsdato: '1985-05-05' })).id;
    ok(await som(`/api/traening/hold/${gaeld}/spillere`, 'POST', { medlem_id: skylder }));
    const person = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Karl', efternavn: 'Træner', foedselsdato: '1980-05-05' })).id;
    let u = ok(await som('/api/club-admin/users'));
    const bruger = u.brugere.find(b => b.username === 'kun-medlemmer');
    ok(await som(`/api/club-admin/users/medlem/${person}`, 'PUT', { brugerId: bruger.id }));
    ok(await som(`/api/medlemmer/${person}/roller`, 'PUT', { roller: ['traener'] }));
    const h = ok(await som('/api/traening')).hold.find(x => x.id === id.hold);
    ok(await som(`/api/traening/hold/${id.hold}`, 'PUT', { ...h, traenere: [bruger.id] }));

    u = ok(await som('/api/club-admin/users'));
    assert.ok(u.sider.every(s => s.tekst && s.tekst.length > 10), 'hver side har en linje om, hvad den giver');
    assert.equal(u.rolleNavne.traener, 'Træner');
    const b = u.brugere.find(x => x.id === bruger.id);
    assert.deepEqual(b.roller, ['traener']);
    assert.deepEqual(b.hold, ['Tirsdagsholdet']);
    assert.equal(b.medlem.navn, 'Karl Træner');
    assert.ok(u.rolleSider.traener.includes('fremmoede'));

    // Med Betaling ses gælden under Medlemmer; uden ses den ikke
    const alt = ok(await som('/api/medlemmer'));
    assert.equal(alt.serGaeld, true);
    assert.ok(alt.medlemmer.find(m => m.id === skylder).mangler > 0);
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'kun-medlemmer', password: ny.midlertidigKode } }));
    const token = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token, body: { currentPassword: ny.midlertidigKode, newPassword: 'egen-kode-medlemmer' } })).token;
    const uden = ok(await kald('/api/medlemmer', { host: K.host, token }));
    assert.equal(uden.serGaeld, false);
    assert.ok(uden.medlemmer.every(m => !m.mangler), 'ingen gæld vises uden siden Betaling');
});
