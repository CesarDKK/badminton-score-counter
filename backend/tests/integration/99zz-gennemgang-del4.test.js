/**
 * Gennemgangen 2027-01-02, de sidste mindre fejl, gennem databasen: "Fortryd" tager kun den
 * seneste betaling; et delvist betalt krav afregnes, når medlemmet slettes; rykkere sendes ikke
 * to gange i træk; en gammel side skriver ikke forældrene over; "Fjern adgang" siger til, når
 * mailen stadig står på familien; et barns login kan ikke omdøbes til en voksen; og et
 * "stopper" mellem to sæsoner melder ud. Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant } = require('../../config/tenantPools');

let K, idag, id = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sql = (s, p = []) => rodQuery(K.db, s, p);
const ms = (token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: K.host, token, body });
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const sidsteMail = (til, emne = /./) => mails().filter(m => m.til === til && emne.test(m.emne)).pop();
const kravFor = async (medlem) => ok(await som('/api/betaling')).krav.find(k => k.hold_id === id.hold && k.medlem_id === medlem);
const hold = async () => ok(await som('/api/traening?kladder=1')).hold.find(x => x.id === id.hold);

before(async () => {
    K = await opretKlub('gennemgang4', 'Gennemgangsklubben 4');
    const sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['traening', 'minside', 'betaling'] } }));
    idag = ok(await som('/api/medlemmer')).idag;
    const aar = Number(idag.slice(0, 4)) + (idag.slice(5) >= '07-01' ? 1 : 0);
    id.slut = `${aar}-06-30`;
    id.hold = ok(await som('/api/traening/hold', 'POST', { navn: 'Onsdagsholdet', gruppe: 'senior', pladser: 10, pris: 1000, saeson_start: plusDage(idag, -20), saeson_slut: id.slut, tilmelding_form: 'lukket' })).id;
    id.ane = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Ane', efternavn: 'Dam', foedselsdato: '1990-03-03', mail: 'ane.dam@example.dk' })).id;
    id.bo = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Dam', foedselsdato: '1988-04-04' })).id;
    for (const m of [id.ane, id.bo]) ok(await som(`/api/traening/hold/${id.hold}/spillere`, 'POST', { medlem_id: m }));
});

test('"Fortryd" tager kun den seneste betaling, og et delvist betalt krav afregnes, når medlemmet slettes', async () => {
    // Bo går på to hold med rabat og betaler halv pris på det billigste. Det dyre var en fejl: resten betales bagefter
    ok(await som(`/api/traening/hold/${id.hold}/spillere/${id.bo}`, 'DELETE'));
    for (const x of await sql('SELECT id FROM betalingskrav WHERE medlem_id = ? AND hold_id = ?', [id.bo, id.hold])) ok(await som(`/api/betaling/krav/${x.id}`, 'DELETE'));
    const ny = async (navn, pris) => ok(await som('/api/traening/hold', 'POST', { navn, gruppe: 'senior', pladser: 10, pris, rabat: true, saeson_start: plusDage(idag, -20), saeson_slut: id.slut, tilmelding_form: 'lukket' })).id;
    const billigt = await ny('Fredagsholdet', 600), dyrt = await ny('Lørdagsholdet', 1000);
    for (const h of [billigt, dyrt]) ok(await som(`/api/traening/hold/${h}/spillere`, 'POST', { medlem_id: id.bo }));
    ok(await som('/api/betaling'));
    const [k] = await sql('SELECT id FROM betalingskrav WHERE medlem_id = ? AND hold_id = ?', [id.bo, billigt]);
    const mit = async () => (await sql('SELECT fuld_pris, betalt FROM betalingskrav WHERE id = ?', [k.id]))[0];
    ok(await som(`/api/betaling/krav/${k.id}/betalt`, 'POST', { dato: idag, maade: 'mobilepay' }));
    const foerste = Number((await mit()).betalt);
    ok(await som(`/api/traening/hold/${dyrt}/spillere/${id.bo}`, 'DELETE'));
    // Kravet for det dyre hold var en fejl: kassereren fjerner det, hvis det står endnu
    for (const x of await sql('SELECT id FROM betalingskrav WHERE medlem_id = ? AND hold_id = ?', [id.bo, dyrt])) ok(await som(`/api/betaling/krav/${x.id}`, 'DELETE'));
    ok(await som('/api/betaling'));
    ok(await som(`/api/betaling/krav/${k.id}/betalt`, 'POST', { dato: idag, maade: 'mobilepay' }));
    assert.equal(Number((await mit()).betalt), 600);
    ok(await som(`/api/betaling/krav/${k.id}/betalt`, 'DELETE'));
    assert.equal(Number((await mit()).betalt), foerste, 'den første betaling står stadig');
    assert.equal(foerste, 300);

    // Bo har nu betalt en del af kontingentet. Slettes han, skylder ingen resten
    ok(await som(`/api/medlemmer/${id.bo}`, 'DELETE'));
    const r = await mit();
    assert.ok(!r || Number(r.fuld_pris) === Number(r.betalt), 'kravet står ikke tilbage med en rest');
});

test('rykkere sendes ikke to gange i træk', async () => {
    const r1 = ok(await som('/api/betaling/rykker', 'POST', { medlemmer: [id.ane] }));
    assert.equal(r1.sendt, 1);
    const foer = mails().length;
    const r2 = await som('/api/betaling/rykker', 'POST', { medlemmer: [id.ane] });
    assert.equal(r2.status, 409);
    assert.match(r2.body.error, /Vent 10 minutter/);
    assert.equal(mails().length, foer, 'ingen ny mail');
    // Efter 10 minutter kan der rykkes igen
    await sql('UPDATE betalingskrav SET rykket = rykket - INTERVAL 11 MINUTE WHERE medlem_id = ?', [id.ane]);
    assert.equal(ok(await som('/api/betaling/rykker', 'POST', { medlemmer: [id.ane] })).sendt, 1);
});

test('en gammel side skriver ikke forældrene over, og "Fjern adgang" siger til, når mailen står på familien', async () => {
    const barn = { fornavn: 'Alma', efternavn: 'Krog', foedselsdato: `${Number(idag.slice(0, 4)) - 12}-03-03`, mail: 'krog@example.dk' };
    const foer = [{ navn: 'Mette Krog', mail: 'krog@example.dk', telefon: '' }];
    id.alma = ok(await som('/api/medlemmer', 'POST', { ...barn, familie: { navn: 'Familien Krog', kontakter: foer } })).id;
    const fid = ok(await som('/api/medlemmer')).medlemmer.find(m => m.id === id.alma).familie_id;
    const set = foer.map(k => [k.navn, k.mail, k.telefon]);
    // En anden retter telefonnummeret
    ok(await som(`/api/medlemmer/${id.alma}`, 'PUT', { ...barn, familie: { id: fid, navn: 'Familien Krog', kontakter: [{ ...foer[0], telefon: '20202020' }], foer: set } }));
    // Den gamle side gemmer bagefter med det, den så
    const r = await som(`/api/medlemmer/${id.alma}`, 'PUT', { ...barn, familie: { id: fid, navn: 'Familien Krog', kontakter: foer, foer: set } });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /rettet af en anden/);
    assert.equal((await sql('SELECT telefon FROM medlem_kontakter WHERE familie_id = ?', [fid]))[0].telefon, '20202020');

    // Login til familien
    ok(await ms()('/kode', 'POST', { mail: 'krog@example.dk' }));
    const kode = (sidsteMail('krog@example.dk', /kode/i).tekst.match(/\b(\d{6})\b/) || [])[1];
    const token = ok(await ms()('/adgangskode', 'POST', { mail: 'krog@example.dk', kode, adgangskode: 'en-god-kode-123' })).token;

    // Barnets eget login kan ikke omdøbes til en voksen; forælderen kan rette sit navn
    ok(await ms(token)('/profil', 'PUT', { navn: 'Alma Krog', telefon: '' }));
    const om = await ms(token)('/profil', 'PUT', { navn: 'Mette Krog', telefon: '' });
    assert.equal(om.status, 403);
    assert.match(om.body.error, /under 18/);
    await sql("UPDATE medlem_logins SET navn = 'Mette Krog' WHERE mail = 'krog@example.dk'");
    ok(await ms(token)('/profil', 'PUT', { navn: 'Mette Krog Jensen', telefon: '' }));

    const [l] = await sql("SELECT id FROM medlem_logins WHERE mail = 'krog@example.dk'");
    const f = ok(await som(`/api/medlemmer/logins/${l.id}/familier/${fid}`, 'DELETE'));
    assert.equal(f.mailStaar, true, 'klubben får at vide, at mailen stadig står på familien');
});

test('et "stopper" mellem to sæsoner melder ud, og en fritagelse for et hold, der er slut, står fast', async () => {
    const udmeldelse = require('../../config/udmeldelse');
    const fritagelse = require('../../config/fritagelse');
    const carl = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Carl', efternavn: 'Dam', foedselsdato: '1991-01-01' })).id;
    const gammelt = ok(await som('/api/traening/hold', 'POST', { navn: 'Sidste års hold', gruppe: 'senior', pladser: 10, pris: 900, saeson_start: plusDage(idag, -200), saeson_slut: plusDage(idag, -10), tilmelding_form: 'lukket' })).id;
    await sql("INSERT INTO traeningshold_medlemmer (hold_id, medlem_id, status) VALUES (?, ?, 'plads')", [gammelt, carl]);
    const saeson = require('../../config/betaling').saeson(plusDage(idag, -10));
    await sql("INSERT INTO medlem_fritagelser (medlem_id, hold_id, aarsag, fra_saeson, til_saeson, af) VALUES (?, ?, 'frivillig', ?, ?, 'test')", [carl, gammelt, saeson, saeson]);
    await runWithTenant(K.db, async () => {
        const { query } = require('../../config/database');
        await fritagelse.stop(query, carl, idag);
        assert.equal((await query('SELECT COUNT(*) AS n FROM medlem_fritagelser WHERE medlem_id = ? AND hold_id = ?', [carl, gammelt]))[0].n, 1, 'fritagelsen for det gamle hold står');
        assert.equal(await udmeldelse.planlaeg(query, carl, udmeldelse.GRUNDE[0], idag), idag, 'udmeldes fra i dag');
        // En, der aldrig har stået på et hold, meldes ikke ud af et "stopper"
        assert.equal(await udmeldelse.planlaeg(query, id.ane === carl ? 0 : id.alma, udmeldelse.GRUNDE[0], idag), null);
    });
});

test('mange rykkere sendes efter svaret, så siden ikke venter', async () => {
    const ider = [];
    for (let i = 0; i < 7; i++) {
        const m = ok(await som('/api/medlemmer', 'POST', { fornavn: `Ryk${i}`, efternavn: 'Test', foedselsdato: '1990-01-01', mail: `ryk${i}@example.dk` })).id;
        ok(await som(`/api/traening/hold/${id.hold}/spillere`, 'POST', { medlem_id: m }));
        ider.push(m);
    }
    ok(await som('/api/betaling'));
    const foer = mails().length;
    const r = await som('/api/betaling/rykker', 'POST', { medlemmer: ider });
    assert.equal(r.status, 202);
    assert.deepEqual([r.body.sendes, r.body.sendt], [7, 0]);
    for (let i = 0; i < 50 && mails().length < foer + 7; i++) await new Promise(x => setTimeout(x, 100));
    assert.equal(mails().length, foer + 7, 'alle syv er sendt bagefter');
    for (let i = 0; i < 50; i++) { if (Number((await sql('SELECT COUNT(*) AS n FROM betalingskrav WHERE rykket IS NOT NULL AND medlem_id IN (?)', [ider]))[0].n) === 7) break; await new Promise(x => setTimeout(x, 100)); }
    assert.equal((await som('/api/betaling/rykker', 'POST', { medlemmer: ider })).status, 409, 'og kan ikke sendes igen lige efter');
});
