/**
 * Flere træninger til samme spiller i næste sæson (Fordel spillerne), gennem databasen:
 * antal træninger om ugen pr. spiller, et hold mere, ikke to hold samtidig, én mail til
 * familien med begge tilbud, og oprydning når holdet slettes. Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, idag, id = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mails = () => (fs.existsSync(process.env.MAIL_FIL) ? fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const fd = async () => ok(await som('/api/fordeling'));
const ane = (d) => d.spillere.filter(s => s.medlem_id === id.ane);
const tid = (ugedag, fra, til) => ({ ugedag, fra, til, baner: '', hal: '' });

before(async () => {
    K = await opretKlub('flere', 'Flereklubben');
    const sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['traening', 'minside', 'betaling'] } }));
    idag = ok(await som('/api/medlemmer')).idag;
    const nu = { saeson_start: plusDage(idag, -100), saeson_slut: plusDage(idag, 100), tilmelding_form: 'lukket', gruppe: 'senior' };
    const ny = { saeson_start: plusDage(idag, 130), saeson_slut: plusDage(idag, 400), tilmelding_form: 'lukket', gruppe: 'senior', pladser: 10 };
    const hold = async (h) => ok(await som('/api/traening/hold', 'POST', h)).id;
    id.nu = await hold({ ...nu, navn: 'Mandagsholdet' });
    id.man = await hold({ ...ny, navn: 'Mandag', pris: 1000, rabat: true, tider: [tid(1, '17', '18')] });
    id.ons = await hold({ ...ny, navn: 'Onsdag', pris: 800, rabat: true, tider: [tid(3, '17', '18'), tid(5, '17', '18')] });
    id.oven = await hold({ ...ny, navn: 'Mandag sent', tider: [tid(1, '17:30', '19')] });
    id.ane = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Ane', efternavn: 'Bak', foedselsdato: '1990-03-03', mail: 'ane.bak@example.dk' })).id;
    id.bo = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Bak', foedselsdato: '1988-03-03', mail: 'bo.bak@example.dk' })).id;
    for (const m of [id.ane, id.bo]) ok(await som(`/api/traening/hold/${id.nu}/spillere`, 'POST', { medlem_id: m }));
});

test('antal træninger om ugen står ud for spilleren, og et hold mere tæller med', async () => {
    assert.deepEqual(ane(await fd()).map(s => [s.traeninger, s.holdNaeste]), [[0, 0]]);
    ok(await som('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: id.ane, fra_hold_id: id.nu, hold_id: id.man }, { medlem_id: id.bo, fra_hold_id: id.nu, hold_id: id.man }] }));
    assert.deepEqual(ane(await fd()).map(s => s.traeninger), [1]);
    ok(await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.ons }));
    const d = await fd();
    assert.deepEqual(ane(d).map(s => [s.hold_id, !!s.ekstra, s.traeninger, s.holdNaeste]), [[id.man, false, 3, 2], [id.ons, true, 3, 2]]);
    assert.equal(d.spillere.find(s => s.medlem_id === id.bo).traeninger, 1, 'Bo har stadig kun én');
    const ons = d.hold.find(h => h.id === id.ons);
    assert.deepEqual([ons.planlagt, ons.nye, ons.mangler], [1, 1, 1], 'holdets tal tæller det ekstra hold med');
});

test('en spiller kan ikke få to hold samtidig eller det samme hold to gange', async () => {
    const r = await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.oven });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /ligger samtidig med Mandag/);
    assert.equal((await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.man })).status, 400);
    assert.equal((await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.ons })).status, 400);
    assert.equal((await som('/api/fordeling/ekstra', 'PUT', { medlem_id: 999999, hold_id: id.ons })).status, 400);
    assert.equal((await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.nu })).status, 400, 'ikke et hold i denne sæson');
    // Flyttes tiden bagefter, så holdene ligger oven i hinanden, står det ud for spilleren
    await rodQuery(K.db, "UPDATE traeningshold_tider SET ugedag = 1 WHERE hold_id = ? AND ugedag = 3", [id.ons]);
    assert.deepEqual(ane(await fd()).map(s => s.samtidig), ['Onsdag', 'Mandag']);
    await rodQuery(K.db, "UPDATE traeningshold_tider SET ugedag = 3 WHERE hold_id = ? AND ugedag = 1", [id.ons]);
    assert.deepEqual(ane(await fd()).map(s => s.samtidig), ['', '']);
});

test('familien får én mail med begge tilbud, og rabatten for flere hold gælder ved ja', async () => {
    const foer = mails().length;
    const r = ok(await som('/api/fordeling/send', 'POST', { hold: [id.man, id.ons], frist: plusDage(idag, 10) }));
    assert.equal(r.oprettet, 3, 'Ane to tilbud, Bo ét');
    const nye = mails().slice(foer).filter(m => m.til === 'ane.bak@example.dk');
    assert.equal(nye.length, 1);
    assert.match(nye[0].tekst, /Ane Bak: Mandag\n/);
    assert.match(nye[0].tekst, /Ane Bak: Onsdag\n/);
    // Tilbuddet er ude: det ekstra hold kan ikke fjernes, før tilbuddet er trukket tilbage
    assert.equal((await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.ane, hold_id: id.ons, fjern: true })).status, 400);
    const tb = await rodQuery(K.db, "SELECT id FROM hold_tilbud WHERE medlem_id = ? AND status = 'aabent' ORDER BY id", [id.ane]);
    for (const t of tb) ok(await som(`/api/tilbud/${t.id}/svar`, 'POST', { svar: 'ja', hvordan: 'i telefonen' }));
    const krav = ok(await som('/api/betaling')).krav.filter(k => k.medlem_id === id.ane);
    assert.deepEqual(krav.map(k => k.pris).sort((a, b) => a - b), [400, 1000], 'det dyreste fuldt, det andet til halv pris');
    assert.deepEqual(ane(await fd()).map(s => [s.status, s.traeninger]), [['plads', 3], ['plads', 3]]);
});

test('et hold mere kan fjernes igen, og det forsvinder, når holdet slettes', async () => {
    ok(await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.bo, hold_id: id.oven }).then(r => { assert.equal(r.status, 400); return { status: 200, body: {} }; }));
    const ekstra = await som('/api/traening/hold', 'POST', { navn: 'Fredag', gruppe: 'senior', saeson_start: plusDage(idag, 130), saeson_slut: plusDage(idag, 400), tilmelding_form: 'lukket', tider: [tid(5, '19', '20')] });
    const fre = ok(ekstra).id;
    ok(await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.bo, hold_id: fre }));
    assert.equal((await fd()).spillere.filter(s => s.medlem_id === id.bo).length, 2);
    ok(await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.bo, hold_id: fre, fjern: true }));
    assert.equal((await fd()).spillere.filter(s => s.medlem_id === id.bo).length, 1);
    ok(await som('/api/fordeling/ekstra', 'PUT', { medlem_id: id.bo, hold_id: fre }));
    ok(await som(`/api/traening/hold/${fre}`, 'DELETE'));
    assert.equal(Number((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM hold_fordeling_ekstra WHERE hold_id = ?', [fre]))[0].n), 0);
});
