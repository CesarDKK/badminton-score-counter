/**
 * Næste sæson som kladde gennem databasen: denne sæsons hold kopieres uden spillere,
 * og kladden er skjult for medlemmer, trænere og alle åbne sider, til klubben viser
 * sæsonen. En kladde kan hverken få spillere eller tilbud, og den giver intet kontingent.
 * Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa, idag, u11, motion, gammelt, almaId, kladder;
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const aaben = (klub) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const dele = (klub, d) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: d } });
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const antal = async (sql, p = []) => Number((await rodQuery(K.db, sql, p))[0].n);
const hent = async (medKladder = true) => ok(await som(K)(`/api/traening${medKladder ? '?kladder=1' : ''}`));

before(async () => {
    K = await opretKlub('naeste', 'Sæsonklubben');
    L = await opretKlub('naeste2', 'Naboklubben');
    sa = await superToken();
    ok(await dele(K, ['traening', 'minside', 'betaling']));
    ok(await dele(L, ['traening']));
    idag = ok(await som(K)('/api/medlemmer')).idag;
    ok(await som(K)('/api/traening/haller', 'PUT', { haller: [{ navn: 'Hal 1', baner: 5 }, { navn: 'Hal 2', baner: 3 }] }));
    const saeson = { saeson_start: plusDage(idag, -100), saeson_slut: plusDage(idag, 150) };
    u11 = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U11', pladser: 12, pris: 900, rabat: true, tilmelding_form: 'aaben', alder_fra: 11, alder_til: 11, traener: 'Carl Holm', note: 'Husk bolde', ...saeson,
        tider: [{ ugedag: 1, fra: '17', til: '18', baner: '1-3', hal: 'Hal 1' }, { ugedag: 3, fra: '17', til: '18', baner: '', hal: 'Hal 2' }] })).id;
    motion = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Motion', gruppe: 'motionist', tilmelding_form: 'aftale', ...saeson, tider: [{ ugedag: 1, fra: '19', til: '20.30', baner: '', hal: 'Hal 1' }] })).id;
    gammelt = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Sidste års hold', saeson_start: plusDage(idag, -400), saeson_slut: plusDage(idag, -40) })).id;
    almaId = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Andersen', foedselsdato: '2016-05-01', type: 'ungdom' })).id;
    ok(await som(K)(`/api/traening/hold/${u11}/spillere`, 'POST', { medlem_id: almaId }));
});

test('forslaget til næste sæson følger med holdene, og kladden er tom fra start', async () => {
    const d = await hent();
    assert.match(d.naeste.start, /^\d{4}-08-01$/);
    assert.ok(d.naeste.start > idag && d.naeste.slut > d.naeste.start);
    assert.equal(d.hold.filter(h => h.kladde).length, 0);
});

test('kopiér denne sæsons hold: tider, hal, pris og træner følger med, spillerne gør ikke', async () => {
    const naeste = (await hent()).naeste;
    assert.equal((await som(K)('/api/traening/naeste-saeson', 'POST', { start: idag, slut: naeste.slut, hold: [u11] })).status, 400, 'næste sæson begynder efter i dag');
    assert.equal((await som(K)('/api/traening/naeste-saeson', 'POST', { start: naeste.slut, slut: naeste.start, hold: [u11] })).status, 400);
    assert.equal((await som(L)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [u11, motion] })).body.oprettet, 0, 'en anden klubs hold kan ikke kopieres');

    // Et hold, der er slut, og et id, der ikke findes, springes over
    const svar = ok(await som(K)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [u11, gammelt, 99999] }));
    assert.equal(svar.oprettet, 1);
    const d = await hent();
    kladder = d.hold.filter(h => h.kladde);
    assert.equal(kladder.length, 1);
    const k = kladder[0];
    assert.deepEqual([k.navn, k.gruppe, k.pladser, k.pris, k.rabat, k.traener, k.note, k.alder, k.kopi_af], ['U11', 'ungdom', 12, 900, true, 'Carl Holm', 'Husk bolde', 'U11', u11]);
    assert.deepEqual([k.saeson_start, k.saeson_slut], [naeste.start, naeste.slut]);
    assert.deepEqual([k.tilmelding_form, k.tilmelding], ['lukket', false], 'kladden er lukket for tilmelding');
    assert.deepEqual(k.tider.map(t => [t.ugedag, t.fra, t.til, t.baner, t.hal]), [[1, '17:00', '18:00', '1-3', 'Hal 1'], [3, '17:00', '18:00', '', 'Hal 2']]);
    assert.deepEqual([k.spillere.length, k.venteliste.length], [0, 0]);
    // Denne sæsons hold er uændret
    const nu = d.hold.find(h => h.id === u11);
    assert.deepEqual([nu.kladde, nu.tilmelding_form, nu.spillere.length], [false, 'aaben', 1]);

    // Samme hold kopieres ikke to gange, men et nyt kan føjes til
    const igen = ok(await som(K)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [u11, motion] }));
    assert.equal(igen.oprettet, 1);
    kladder = (await hent()).hold.filter(h => h.kladde);
    assert.deepEqual(kladder.map(h => h.navn).sort(), ['Motion', 'U11']);
});

test('kladden er skjult: uden ?kladder=1, for træneren, på Min side og på de åbne sider', async () => {
    assert.equal((await hent(false)).hold.filter(h => h.kladde).length, 0, 'Fremmøde og Kom i gang ser ikke kladden');
    const ude = ok(await aaben(K)('/api/klub-hold'));
    assert.deepEqual(ude.hold.map(h => h.navn), ['U11']);
    assert.deepEqual(ude.aftale.map(h => h.navn), ['Motion']);
    assert.equal(ude.plan.filter(p => p.navn === 'U11').length, ude.plan.filter(p => p.navn === 'U11' && p.saeson_start <= idag).length, 'ugeplanen har kun denne sæsons tider');
    const k = kladder.find(h => h.navn === 'U11');
    // En kladde kan hverken få spillere eller tilbud, og den giver intet kontingent
    assert.equal((await som(K)(`/api/traening/hold/${k.id}/spillere`, 'POST', { medlem_id: almaId })).status, 400);
    assert.equal((await som(K)('/api/tilbud', 'POST', { hold_id: k.id, medlem_id: almaId, frist: plusDage(idag, 10) })).status, 404);
    assert.ok(!ok(await som(K)(`/api/tilbud/hold?medlem_id=${almaId}`)).hold.some(h => h.id === k.id), 'kladden kan ikke vælges til et tilbud');
    assert.equal(await antal('SELECT COUNT(*) AS n FROM betalingskrav WHERE hold_id = ?', [k.id]), 0);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM betalingskrav WHERE hold_id = ?', [u11]), 1, 'denne sæsons kontingent er urørt');
});

test('en træner med kun Fremmøde ser ikke kladden, selv om træneren er sat på den', async () => {
    const bruger = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'carl', pagePermissions: ['fremmoede'] }));
    const k = kladder.find(h => h.navn === 'U11');
    const fuld = (await hent()).hold.find(h => h.id === k.id);
    ok(await som(K)(`/api/traening/hold/${k.id}`, 'PUT', { ...fuld, traenere: [bruger.bruger.id] }));
    ok(await som(K)(`/api/traening/hold/${u11}`, 'PUT', { ...(await hent()).hold.find(h => h.id === u11), traenere: [bruger.bruger.id] }));
    const foerste = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'carl', password: bruger.midlertidigKode } }));
    ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: foerste.token, body: { currentPassword: bruger.midlertidigKode, newPassword: 'egen-kode-carl-2027' } }));
    const login = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'carl', password: 'egen-kode-carl-2027' } }));
    const mine = ok(await som(K, login.token)('/api/traening?kladder=1'));
    assert.deepEqual(mine.hold.map(h => h.id), [u11]);
    assert.equal((await som(K, login.token)(`/api/traening/hold/${k.id}/fremmoede`)).status, 404);
    assert.equal((await som(K, login.token)('/api/traening/naeste-saeson', 'POST', { hold: [u11] })).status, 403);
    assert.equal((await som(K, login.token)('/api/traening/naeste-saeson/vis', 'POST')).status, 403);
    // At rette en kladde gør den ikke synlig
    assert.equal((await hent()).hold.find(h => h.id === k.id).kladde, true);
});

test('tavlen: flyt en træningstid til en anden dag og hal, kun i kladden', async () => {
    const k = kladder.find(h => h.navn === 'U11');
    ok(await som(K)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 1, fra: '17:00', ny_ugedag: 4, ny_hal: 'Hal 2' }));
    let tider = (await hent()).hold.find(h => h.id === k.id).tider;
    assert.deepEqual(tider.map(t => [t.ugedag, t.fra, t.hal, t.baner]), [[3, '17:00', 'Hal 2', ''], [4, '17:00', 'Hal 2', '1-3']]);
    ok(await som(K)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 4, fra: '17:00', ny_ugedag: 4, ny_hal: '' }));
    tider = (await hent()).hold.find(h => h.id === k.id).tider;
    assert.equal(tider.find(t => t.ugedag === 4).hal, '');
    assert.equal((await som(K)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 4, fra: '17:00', ny_ugedag: 2, ny_hal: 'Hal 9' })).status, 400, 'hallen findes ikke');
    assert.equal((await som(K)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 6, fra: '17:00', ny_ugedag: 2, ny_hal: '' })).status, 404, 'tiden findes ikke');
    assert.equal((await som(K)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 4, fra: '17:00', ny_ugedag: 8, ny_hal: '' })).status, 400);
    assert.equal((await som(K)(`/api/traening/hold/${u11}/flyt`, 'PUT', { ugedag: 1, fra: '17:00', ny_ugedag: 2, ny_hal: 'Hal 1' })).status, 400, 'denne sæsons hold flyttes ikke på tavlen');
    assert.equal((await som(L)(`/api/traening/hold/${k.id}/flyt`, 'PUT', { ugedag: 4, fra: '17:00', ny_ugedag: 2, ny_hal: '' })).status, 404, 'en anden klub når ikke holdet');
});

test('et nyt hold kan oprettes direkte i kladden, og et hold i kladden kan slettes', async () => {
    const naeste = (await hent()).naeste;
    const id = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U13 nyt', kladde: true, saeson_start: naeste.start, saeson_slut: naeste.slut, tider: [{ ugedag: 2, fra: '16', til: '17', hal: 'Hal 1' }] })).id;
    let d = await hent();
    assert.equal(d.hold.find(h => h.id === id).kladde, true);
    assert.equal((await hent(false)).hold.some(h => h.id === id), false);
    // kladde er kun et flueben ved oprettelsen: en tekst eller et tal tæller ikke
    const ikke = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Ikke kladde', kladde: 'ja', saeson_start: naeste.start, saeson_slut: naeste.slut })).id;
    assert.equal((await hent()).hold.find(h => h.id === ikke).kladde, false);
    ok(await som(K)(`/api/traening/hold/${ikke}`, 'DELETE'));
    ok(await som(K)(`/api/traening/hold/${id}`, 'DELETE'));
    d = await hent();
    assert.deepEqual(d.hold.filter(h => h.kladde).map(h => h.navn).sort(), ['Motion', 'U11']);
});

test('vis sæsonen: kladderne bliver almindelige hold, lukkede for tilmelding', async () => {
    assert.equal(ok(await som(L)('/api/traening/naeste-saeson/vis', 'POST')).vist, 0);
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson/vis', 'POST')).vist, 2);
    const d = await hent(false);
    assert.equal(d.hold.filter(h => h.kladde).length, 0);
    assert.equal(d.hold.filter(h => h.navn === 'U11').length, 2, 'begge sæsoners U11 er nu almindelige hold');
    const ny = d.hold.find(h => h.navn === 'U11' && h.id !== u11);
    assert.deepEqual([ny.tilmelding_form, ny.spillere.length, ny.kopi_af], ['lukket', 0, u11]);
    // Nu kan holdet få et tilbud, og udadtil er det stadig kun denne sæsons hold, der er åbent
    ok(await som(K)('/api/tilbud', 'POST', { hold_id: ny.id, medlem_id: almaId, frist: plusDage(idag, 10) }));
    assert.deepEqual(ok(await aaben(K)('/api/klub-hold')).hold.map(h => h.navn), ['U11'], 'kun ét U11 er åbent for tilmelding');
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson/vis', 'POST')).vist, 0);
});

test('slet kladden: kun kladder forsvinder, med deres tider og trænere', async () => {
    const naeste = (await hent()).naeste;
    // U11 og Motion har allerede en kopi i næste sæson (nu vist), så de kopieres ikke igen
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [u11, motion] })).oprettet, 0);
    const senior = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Senior', gruppe: 'senior', saeson_start: plusDage(idag, -10), saeson_slut: plusDage(idag, 150), tider: [{ ugedag: 2, fra: '19', til: '21', hal: 'Hal 1' }], traenere: [] })).id;
    ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Nyt i kladden', kladde: true, saeson_start: naeste.start, saeson_slut: naeste.slut }));
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [senior] })).oprettet, 1);
    const foer = await antal('SELECT COUNT(*) AS n FROM traeningshold WHERE kladde = FALSE');
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold WHERE kladde = TRUE'), 2);
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson', 'DELETE')).slettet, 2);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold WHERE kladde = TRUE'), 0);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold WHERE kladde = FALSE'), foer);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_tider WHERE hold_id NOT IN (SELECT id FROM traeningshold)'), 0);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_traenere WHERE hold_id NOT IN (SELECT id FROM traeningshold)'), 0);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ?', [u11]), 1, 'spilleren står stadig på denne sæsons hold');
    assert.equal(ok(await som(K)('/api/traening/naeste-saeson', 'DELETE')).slettet, 0);
});
