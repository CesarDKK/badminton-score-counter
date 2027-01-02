/**
 * Fordeling af spillere til næste sæson gennem databasen: forslaget følger alderen
 * i den nye sæson, klubben bestemmer selv, tallene pr. hold passer, og tilbuddene
 * sendes med én mail pr. familie. Det vigtigste: ingen får plads eller kontingent
 * uden et ja, ingen får to tilbud på samme hold, og en kladde kan ikke få tilbud.
 * Mailene skrives i en fil (MAIL_FIL, se koer.js). Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa, idag, naeste, id = {}, nk = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const aaben = (klub) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const dele = (klub, d) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: d } });
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const antal = async (sql, p = []) => Number((await rodQuery(K.db, sql, p))[0].n);
const mails = () => (fs.existsSync(process.env.MAIL_FIL) ? fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const fd = async (klub = K) => ok(await som(klub)('/api/fordeling'));
const spiller = (d, navn, fra) => d.spillere.find(s => s.navn === navn && (!fra || s.fra_hold_id === fra));
const hold = (d, hid) => d.hold.find(h => h.id === hid);

before(async () => {
    K = await opretKlub('fordel', 'Fordelingsklubben');
    L = await opretKlub('fordel2', 'Naboklubben');
    sa = await superToken();
    ok(await dele(K, ['traening', 'minside', 'betaling']));
    ok(await dele(L, ['traening']));
    idag = ok(await som(K)('/api/medlemmer')).idag;
    naeste = ok(await som(K)('/api/traening?kladder=1')).naeste;
    const aar = Number(naeste.start.slice(0, 4));   // næste sæson: født aar-9 er U11, født aar-11 er U13
    const saeson = { saeson_start: plusDage(idag, -100), saeson_slut: plusDage(idag, 150), tilmelding_form: 'aaben' };
    const nyt = async (h) => ok(await som(K)('/api/traening/hold', 'POST', { ...saeson, ...h })).id;
    id.u11 = await nyt({ navn: 'U11', pladser: 12, pris: 900, alder_fra: 11, alder_til: 11, tider: [{ ugedag: 1, fra: '17', til: '18', baner: '', hal: '' }] });
    id.u13 = await nyt({ navn: 'U13', pladser: 1, pris: 1000, alder_fra: 13, alder_til: 13 });
    id.motion = await nyt({ navn: 'Motion', gruppe: 'motionist', pladser: 20, pris: 500 });
    id.lukker = await nyt({ navn: 'Fredagsholdet', gruppe: 'senior' });
    const medlem = async (m) => ok(await som(K)('/api/medlemmer', 'POST', m)).id;
    id.alma = await medlem({ fornavn: 'Alma', efternavn: 'Holm', foedselsdato: `${aar - 9}-05-03`, familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette@example.dk', telefon: '20 11 22 33' }] } });
    const fam = ok(await som(K)('/api/medlemmer')).medlemmer.find(m => m.id === id.alma).familie_id;
    const holm = { id: fam, navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette@example.dk', telefon: '20 11 22 33' }] };
    id.bo = await medlem({ fornavn: 'Bo', efternavn: 'Holm', foedselsdato: `${aar - 11}-02-01`, familie: holm });
    id.mette = await medlem({ fornavn: 'Mette', efternavn: 'Holm', foedselsdato: '1985-04-04', mail: 'mette@example.dk', familie: holm });
    id.viggo = await medlem({ fornavn: 'Viggo', efternavn: 'Uden', foedselsdato: `${aar - 11}-09-11` });
    id.dan = await medlem({ fornavn: 'Dan', efternavn: 'Dam', foedselsdato: '1990-01-01', mail: 'dan@example.dk' });
    id.ude = await medlem({ fornavn: 'Ulla', efternavn: 'Udmeldt', foedselsdato: '1991-01-01', mail: 'ulla@example.dk' });
    const paa = async (h, m) => ok(await som(K)(`/api/traening/hold/${h}/spillere`, 'POST', { medlem_id: m }));
    await paa(id.u11, id.alma); await paa(id.u11, id.bo); await paa(id.u13, id.viggo);
    await paa(id.motion, id.mette); await paa(id.lukker, id.dan); await paa(id.motion, id.dan); await paa(id.motion, id.ude);
});

test('uden hold i næste sæson er der ingen forslag, og kun Træningshold har adgang', async () => {
    const d = await fd();
    assert.deepEqual([d.hold.length, d.spillere.length, d.start], [0, 7, '']);
    assert.ok(d.spillere.every(s => !s.placeret && s.forslag === null));
    assert.equal((await aaben(K)('/api/fordeling')).status, 401);
    assert.deepEqual((await fd(L)).spillere, [], 'en anden klub ser intet');
    assert.equal((await som(K)('/api/fordeling', 'PUT', { forslag: true })).body.gemt, 0);
});

test('forslaget følger alderen i den nye sæson', async () => {
    ok(await som(K)('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [id.u11, id.u13, id.motion] }));
    for (const h of ok(await som(K)('/api/traening?kladder=1')).hold.filter(x => x.kladde)) nk[h.kopi_af] = h.id;
    const d = await fd();
    assert.equal(d.start, naeste.start);
    assert.deepEqual(d.hold.map(h => [h.navn, h.kladde, h.planlagt, h.mangler]), [['U11', true, 0, 0], ['U13', true, 0, 0], ['Motion', true, 0, 0]]);
    const f = (navn, fra) => { const s = spiller(d, navn, fra); return [s.forslag, s.grund, s.gruppe]; };
    assert.deepEqual(f('Alma Holm'), [nk[id.u11], 'samme', 'U11']);
    assert.deepEqual(f('Bo Holm'), [nk[id.u13], 'rykker', 'U13'], 'Bo er for gammel til U11 efter sommerferien');
    assert.deepEqual(f('Viggo Uden'), [nk[id.u13], 'samme', 'U13']);
    assert.deepEqual(f('Mette Holm'), [nk[id.motion], 'samme', 'Senior']);
    assert.deepEqual(f('Dan Dam', id.lukker).slice(0, 2), [null, 'nyt'], 'Fredagsholdet fortsætter ikke');
    assert.deepEqual(f('Dan Dam', id.motion).slice(0, 2), [nk[id.motion], 'samme']);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM hold_fordeling'), 0, 'et forslag er ikke gemt, før klubben bruger det');
});

test('klubben bruger forslagene og bestemmer selv resten', async () => {
    assert.equal(ok(await som(K)('/api/fordeling', 'PUT', { forslag: true })).gemt, 6);
    let d = await fd();
    assert.deepEqual([hold(d, nk[id.u11]).bliver, hold(d, nk[id.u11]).nye], [1, 0]);
    assert.deepEqual([hold(d, nk[id.u13]).bliver, hold(d, nk[id.u13]).nye, hold(d, nk[id.u13]).over], [1, 1, true], 'to spillere til én plads');
    assert.deepEqual([hold(d, nk[id.motion]).planlagt, hold(d, nk[id.motion]).mangler], [3, 3]);
    const p = (navn, fra, ekstra) => ({ medlem_id: spiller(d, navn, fra).medlem_id, fra_hold_id: spiller(d, navn, fra).fra_hold_id, ...ekstra });
    // Klubben må gerne sætte en spiller på et hold uden for aldersgruppen
    ok(await som(K)('/api/fordeling', 'PUT', { placeringer: [p('Bo Holm', 0, { hold_id: nk[id.u11] }), p('Dan Dam', id.lukker, { hold_id: null }), p('Ulla Udmeldt', 0, { fjern: true })] }));
    d = await fd();
    assert.deepEqual([spiller(d, 'Bo Holm').hold_id, spiller(d, 'Bo Holm').placeret], [nk[id.u11], true]);
    assert.deepEqual([spiller(d, 'Dan Dam', id.lukker).hold_id, spiller(d, 'Dan Dam', id.lukker).placeret], [null, true], 'intet tilbud er også et valg');
    assert.equal(spiller(d, 'Ulla Udmeldt').placeret, false);
    assert.deepEqual([hold(d, nk[id.u11]).bliver, hold(d, nk[id.u11]).nye, hold(d, nk[id.u13]).over], [2, 0, false]);
    // Kun hold i næste sæson, og kun spillere, der står på holdet
    assert.equal((await som(K)('/api/fordeling', 'PUT', { placeringer: [p('Bo Holm', 0, { hold_id: id.u13 })] })).status, 400);
    assert.equal((await som(K)('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: id.alma, fra_hold_id: id.u13, hold_id: nk[id.u13] }] })).status, 400);
    assert.equal((await som(L)('/api/fordeling', 'PUT', { placeringer: [p('Bo Holm', 0, { hold_id: nk[id.u13] })] })).status, 400, 'en anden klub kan ikke flytte spilleren');
    assert.equal(spiller(await fd(), 'Bo Holm').hold_id, nk[id.u11]);
    ok(await som(K)('/api/fordeling', 'PUT', { placeringer: [p('Bo Holm', 0, { hold_id: nk[id.u13] })] }));
});

test('en udmeldt spiller forsvinder fra planen', async () => {
    ok(await som(K)('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: id.ude, fra_hold_id: id.motion, hold_id: nk[id.motion] }] }));
    ok(await som(K)(`/api/medlemmer/${id.ude}/udmeld`, 'POST', {}));
    const d = await fd();
    assert.equal(spiller(d, 'Ulla Udmeldt'), undefined);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM hold_fordeling WHERE medlem_id = ?', [id.ude]), 0);
    assert.equal(hold(d, nk[id.motion]).planlagt, 2);
});

test('en kladde kan ikke få tilbud; efter "vis" sendes én mail pr. familie', async () => {
    const alle = [nk[id.u11], nk[id.u13], nk[id.motion]];
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: alle })).status, 400, 'holdene er stadig en kladde');
    ok(await som(K)('/api/traening/naeste-saeson/vis', 'POST', {}));
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: [] })).status, 400);
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: [id.u11] })).status, 400, 'denne sæsons hold får ikke tilbud herfra');
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: alle, frist: plusDage(idag, -1) })).status, 400);
    assert.equal((await som(L)('/api/fordeling/send', 'POST', { hold: alle })).status, 400);
    const foer = mails().length;
    const frist = plusDage(idag, 30);
    const svar = ok(await som(K)('/api/fordeling/send', 'POST', { hold: alle, frist }));
    assert.deepEqual([svar.oprettet, svar.mails, svar.udenMail], [5, 2, ['Viggo Uden']]);
    const nye = mails().slice(foer);
    assert.deepEqual(nye.map(m => m.til).sort(), ['dan@example.dk', 'mette@example.dk']);
    const mette = nye.find(m => m.til === 'mette@example.dk');
    assert.match(mette.emne, /Plads til næste sæson til Alma, Bo og Mette/);
    assert.equal(mette.tekst.match(/plads\.html\?t=\d+\.[A-Za-z0-9_-]+/g).length, 3, 'ét link pr. spiller i samme mail');
    for (const s of ['Alma Holm: U11', 'Bo Holm: U13', 'Mette Holm: Motion', 'Pris: 900 kr', 'minside.html']) assert.ok(mette.tekst.includes(s), s);
    assert.ok(!nye.find(m => m.til === 'dan@example.dk').tekst.includes('Holm'), 'en familie ser ikke en andens tilbud');

    // Tilbuddet holder pladsen, men giver hverken plads eller kontingent
    assert.equal(await antal("SELECT COUNT(*) AS n FROM hold_tilbud WHERE status = 'aabent' AND frist = ?", [frist]), 5);
    assert.equal(await antal(`SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id IN (${alle.join(',')})`), 0);
    const d = await fd();
    assert.deepEqual(d.hold.map(h => [h.tilbudUde, h.mangler, h.ja]), [[1, 0, 0], [2, 0, 0], [2, 0, 0]]);
    assert.equal(spiller(d, 'Alma Holm').status, 'aabent');
    // Samme udsendelse igen giver ingen nye tilbud, og en låst placering kan ikke flyttes
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: alle })).status, 400);
    assert.equal((await som(K)('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: id.alma, fra_hold_id: id.u11, hold_id: nk[id.u13] }] })).status, 400);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM hold_tilbud'), 5);

    // Et ja fra mailen giver pladsen på næste sæsons hold, og tallene følger med
    const n = mette.tekst.match(/Alma Holm: U11[\s\S]*?plads\.html\?t=(\d+\.[A-Za-z0-9_-]+)/)[1];
    assert.equal(ok(await aaben(K)('/api/plads/tilbud/svar', 'POST', { n, svar: 'ja' })).status, 'ja');
    const e = await fd();
    assert.deepEqual([hold(e, nk[id.u11]).ja, hold(e, nk[id.u11]).tilbudUde, spiller(e, 'Alma Holm').status], [1, 0, 'plads']);
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [nk[id.u11], id.alma]), 1);
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [id.u11, id.alma]), 1, 'pladsen på denne sæsons hold er urørt');
});

test('et trukket tilbud kan sendes igen, og planen ryddes, når holdet slettes', async () => {
    const t = ok(await som(K)('/api/tilbud')).tilbud.find(x => x.medlem_id === id.viggo);
    ok(await som(K)(`/api/tilbud/${t.id}/traek`, 'POST', {}));
    let d = await fd();
    assert.deepEqual([spiller(d, 'Viggo Uden').status, hold(d, nk[id.u13]).mangler], ['trukket', 1]);
    ok(await som(K)('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: id.viggo, fra_hold_id: id.u13, hold_id: nk[id.motion] }] }));
    const svar = ok(await som(K)('/api/fordeling/send', 'POST', { hold: [nk[id.motion]] }));
    assert.deepEqual([svar.oprettet, svar.mails, svar.udenMail], [1, 0, ['Viggo Uden']]);
    ok(await som(K)(`/api/traening/hold/${id.lukker}`, 'DELETE'));
    assert.equal(await antal('SELECT COUNT(*) AS n FROM hold_fordeling WHERE fra_hold_id = ?', [id.lukker]), 0);
    d = await fd();
    assert.equal(spiller(d, 'Dan Dam', id.lukker), undefined);
});

test('åbning for alle: pladser uden et ja bliver ledige, og holdet får sin tilmelding', async () => {
    const aabn = (body, klub = K) => som(klub)('/api/fordeling/aabning', 'PUT', body);
    const former = [{ id: nk[id.u11], form: 'aaben' }, { id: nk[id.motion], form: 'aftale' }, { id: id.u11, form: 'lukket' }];
    assert.equal((await aaben(K)('/api/fordeling/aabning', 'PUT', { dato: plusDage(idag, 40) })).status, 401);
    assert.equal((await aabn({ dato: idag })).status, 400, 'tidligst i morgen');
    assert.equal((await aabn({ dato: plusDage(idag, 30) })).status, 400, 'der er tilbud med svarfrist den dag');
    assert.equal(ok(await aabn({ dato: plusDage(idag, 40), hold: former }, L)).hold, 0, 'en anden klub rører ikke holdene');
    assert.equal(ok(await aabn({ dato: plusDage(idag, 40), hold: former })).hold, 3);
    let d = await fd();
    assert.equal(d.aabner, plusDage(idag, 40));
    assert.deepEqual(d.hold.map(h => [h.aabner_form, h.aabnet]), [['aaben', false], ['aaben', false], ['aftale', false]], 'U13 får forslaget: som holdet, det er kopieret fra');
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold WHERE id = ? AND tilmelding_form = 'aaben' AND aabner IS NULL", [id.u11]), 1, 'denne sæsons hold røres ikke');
    // Svarfristen skal ligge før åbningen
    assert.equal((await som(K)('/api/fordeling/send', 'POST', { hold: [nk[id.u13]], frist: plusDage(idag, 40) })).status, 400);
    // Datoen kan fjernes igen og sættes på ny
    ok(await aabn({ dato: '' }));
    assert.equal((await fd()).aabner, null);
    ok(await aabn({ dato: plusDage(idag, 40), hold: former }));

    // Natten før åbningen sker der intet; på dagen udløber de åbne tilbud, og holdene åbner
    const { runWithTenant } = require('../../config/tenantPools');
    const nat = () => runWithTenant(K.db, () => require('../../routes/tilbud').natligt(require('../../config/database').query, { idag, klub: 'Fordelingsklubben', adresse: `https://${K.host}/plads.html`, klubId: 'fordel' }));
    await nat();
    assert.equal(await antal("SELECT COUNT(*) AS n FROM hold_tilbud WHERE status = 'aabent'"), 4);
    await rodQuery(K.db, 'UPDATE traeningshold SET aabner = ? WHERE aabner IS NOT NULL', [idag]);
    await nat();
    assert.equal(await antal("SELECT COUNT(*) AS n FROM hold_tilbud WHERE status = 'aabent'"), 0, 'pladser uden et ja er ledige');
    assert.equal(await antal("SELECT COUNT(*) AS n FROM hold_tilbud WHERE status = 'ja'"), 1, 'et ja står fast');
    d = await fd();
    assert.deepEqual(d.hold.map(h => [h.tilmelding_form, h.aabnet, h.aabner]), [['aaben', true, null], ['aaben', true, null], ['aftale', true, null]]);
    assert.equal(d.aabner, null);
    // Uafklaret: tilbuddet gælder ikke længere, og spilleren har ingen plads i næste sæson
    assert.deepEqual(d.spillere.filter(s => s.uafklaret).map(s => s.navn).sort(), ['Bo Holm', 'Dan Dam', 'Mette Holm', 'Viggo Uden']);
    assert.equal(spiller(d, 'Alma Holm').uafklaret, false);
    // Nu er det først til mølle: holdet står åbent på hjemmesiden, og en uafklaret kan få et nyt tilbud
    const ude = ok(await aaben(K)('/api/klub-hold'));
    assert.equal(ude.hold.filter(h => h.navn === 'U11').length, 2, 'U11 i næste sæson er åben for tilmelding, ligesom denne sæsons');
    assert.ok(ude.aftale.some(h => h.navn === 'Motion'), 'Motion er efter aftale');
    assert.equal(ok(await som(K)('/api/fordeling/send', 'POST', { hold: [nk[id.u13]] })).oprettet, 1, 'Bo kan få tilbuddet igen');
    assert.equal(spiller(await fd(), 'Bo Holm').uafklaret, false);
});

test('udmeldelse ved sæsonens slut: "stopper" og de uafklarede, men ikke den, der har et andet hold', async () => {
    const slut = plusDage(idag, 150);   // sidste dag på denne sæsons hold
    const m = async (mid) => ok(await som(K)('/api/medlemmer?udmeldte=1')).medlemmer.find(x => x.id === mid);
    const tb = async (mid) => ok(await som(K)('/api/tilbud')).tilbud.filter(x => x.medlem_id === mid).pop();
    // Bo svarer "stopper": han bliver sæsonen ud og meldes ud bagefter. Fortryder familien, fjernes planen
    const bo = await tb(id.bo);
    ok(await som(K)(`/api/tilbud/${bo.id}/svar`, 'POST', { svar: 'stop', hvordan: 'i telefonen' }));
    assert.equal((await m(id.bo)).udmeldes, slut);
    assert.equal((await m(id.bo)).udmeldt, null, 'ikke udmeldt endnu');
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE medlem_id = ? AND status = 'plads'", [id.bo]), 1, 'Bo står stadig på sit hold');
    ok(await som(K)(`/api/tilbud/${bo.id}/svar`, 'POST', { svar: 'andet', hvordan: 'i telefonen' }));
    assert.equal((await m(id.bo)).udmeldes, null, 'et nyt svar fjerner planen');
    ok(await som(K)(`/api/tilbud/${bo.id}/svar`, 'POST', { svar: 'stop', hvordan: 'i telefonen' }));
    assert.equal(spiller(await fd(), 'Bo Holm').udmeldes, slut);

    // De uafklarede meldes aldrig ud af sig selv: det er klubbens tryk
    assert.equal((await aaben(K)('/api/fordeling/udmeld', 'PUT', { uafklarede: true })).status, 401);
    assert.equal((await som(K)('/api/fordeling/udmeld', 'PUT', {})).status, 400);
    assert.equal(ok(await som(L)('/api/fordeling/udmeld', 'PUT', { uafklarede: true })).planlagt, 0, 'en anden klub melder ingen ud');
    assert.equal((await m(id.mette)).udmeldes, null);
    assert.equal(ok(await som(K)('/api/fordeling/udmeld', 'PUT', { uafklarede: true })).planlagt, 3);
    assert.deepEqual([(await m(id.mette)).udmeldes, (await m(id.dan)).udmeldes, (await m(id.viggo)).udmeldes], [slut, slut, slut]);
    assert.equal((await m(id.alma)).udmeldes, null, 'Alma har sagt ja og røres ikke');
    assert.equal(ok(await som(K)('/api/fordeling/udmeld', 'PUT', { uafklarede: true })).planlagt, 0, 'samme tryk igen gør intet');
    // Klubben fortryder for Dan
    assert.equal((await som(L)('/api/fordeling/udmeld', 'PUT', { medlem_id: id.dan, fortryd: true })).status, 400);
    ok(await som(K)('/api/fordeling/udmeld', 'PUT', { medlem_id: id.dan, fortryd: true }));
    assert.equal((await m(id.dan)).udmeldes, null);

    // Natten før sidste dag er gået, sker der intet
    const { runWithTenant } = require('../../config/tenantPools');
    const nat = (dag) => runWithTenant(K.db, () => require('../../routes/tilbud').natligt(require('../../config/database').query, { idag: dag, klub: 'Fordelingsklubben', adresse: `https://${K.host}/plads.html`, klubId: 'fordel' }));
    await nat(slut);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM medlemmer WHERE udmeldt IS NOT NULL AND id <> ?', [id.ude]), 0, 'på sidste dag træner de stadig');
    // Viggo får en plads i næste sæson inden da: han bliver i klubben
    ok(await som(K)(`/api/traening/hold/${nk[id.motion]}/spillere`, 'POST', { medlem_id: id.viggo }));
    const efter = plusDage(slut, 1);
    await nat(efter);
    assert.deepEqual([(await m(id.bo)).udmeldt, (await m(id.mette)).udmeldt], [efter, efter], 'Bo og Mette er meldt ud dagen efter');
    assert.deepEqual([(await m(id.viggo)).udmeldt, (await m(id.viggo)).udmeldes], [null, null], 'Viggo blev, og planen er væk');
    assert.deepEqual([(await m(id.dan)).udmeldt, (await m(id.alma)).udmeldt], [null, null]);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE medlem_id IN (?, ?)', [id.bo, id.mette]), 0, 'de udmeldte optager ingen pladser');
    assert.equal(await antal('SELECT COUNT(*) AS n FROM hold_fordeling WHERE medlem_id IN (?, ?)', [id.bo, id.mette]), 0);
    assert.equal(await antal("SELECT COUNT(*) AS n FROM hold_tilbud WHERE medlem_id = ? AND status = 'stop'", [id.bo]), 0, 'svaret er afsluttet');
    // Meld ind igen virker som før
    ok(await som(K)(`/api/medlemmer/${id.mette}/udmeld`, 'POST', { udmeldt: false }));
    assert.deepEqual([(await m(id.mette)).udmeldt, (await m(id.mette)).udmeldes], [null, null]);
});

test('én betalingsdato pr. sæson: kravet står som "betales senere", og rykker venter til efter dagen', async () => {
    const kaj = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Kaj', efternavn: 'Dato', foedselsdato: '1980-01-01', mail: 'kaj@example.dk' })).id;
    ok(await som(K)(`/api/traening/hold/${nk[id.motion]}/spillere`, 'POST', { medlem_id: kaj }));
    const bt = async () => ok(await som(K)('/api/betaling'));
    const mit = (d) => d.krav.find(k => k.medlem_id === kaj && k.hold_id === nk[id.motion]);
    let d = await bt();
    const saeson = d.betalingsdatoer[1].saeson;
    assert.deepEqual([mit(d).saeson, mit(d).rest, mit(d).senere, mit(d).forfalder], [saeson, 500, false, null], 'uden dato skal der betales med det samme');
    assert.deepEqual(d.betalingsdatoer.map(b => b.dato), [null, null]);
    const foer = d.sum.mangler;

    const saet = (body, klub = K) => som(klub)('/api/betaling/dato', 'PUT', body);
    assert.equal((await saet({ saeson: '1999/00', dato: plusDage(idag, 20) })).status, 400);
    assert.equal((await saet({ saeson, dato: plusDage(idag, -1) })).status, 400);
    assert.equal((await saet({ saeson, dato: '2027-02-30' })).status, 400);
    assert.ok((await saet({ saeson, dato: plusDage(idag, 20) }, L)).status >= 400, 'en klub uden betaling kan ikke sætte datoen');
    const dag = plusDage(idag, 20);
    assert.equal(ok(await saet({ saeson, dato: dag })).betalingsdatoer[1].dato, dag);
    d = await bt();
    assert.deepEqual([mit(d).senere, mit(d).forfalder, mit(d).rest], [true, dag, 500]);
    assert.ok(d.sum.senere >= 500 && d.sum.mangler <= foer - 500, 'det, der betales senere, mangler ikke endnu');
    assert.ok(d.krav.filter(k => k.saeson !== saeson).every(k => !k.senere), 'andre sæsoner er urørt');
    assert.equal((await fd()).betales.dato, dag, 'fordelingen viser datoen');
    // Ingen rykker før dagen er gået
    const n = mails().length;
    assert.equal((await som(K)('/api/betaling/rykker', 'POST', { medlemmer: [kaj] })).status, 400);
    assert.equal(mails().length, n);
    // Der kan stadig betales før datoen
    ok(await som(K)(`/api/betaling/krav/${mit(d).id}/betalt`, 'POST', {}));
    assert.deepEqual([mit(await bt()).rest, mit(await bt()).senere], [0, false]);
    ok(await som(K)(`/api/betaling/krav/${mit(d).id}/betalt`, 'DELETE'));
    // Til og med selve dagen er det "senest"; dagen efter mangler pengene
    await rodQuery(K.db, 'UPDATE saeson_betaling SET forfalder = ? WHERE saeson = ?', [idag, saeson]);
    assert.equal(mit(await bt()).senere, true);
    await rodQuery(K.db, 'UPDATE saeson_betaling SET forfalder = ? WHERE saeson = ?', [plusDage(idag, -1), saeson]);
    d = await bt();
    assert.deepEqual([mit(d).senere, mit(d).rest], [false, 500]);
    assert.equal(ok(await som(K)('/api/betaling/rykker', 'POST', { medlemmer: [kaj] })).sendt, 1);
    assert.ok(mails().slice(n).some(m => m.til === 'kaj@example.dk'));
    // Datoen kan fjernes igen
    assert.equal(ok(await saet({ saeson, dato: '' })).betalingsdatoer[1].dato, null);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM saeson_betaling'), 0);
});

test('holdadministration: opgaven åbner Træningshold og fordelingen, men ikke Medlemmer og Betaling; en træner kommer ikke ind', async () => {
    const ny = async (fornavn, rolle) => {
        const mail = `${fornavn.toLowerCase()}@example.dk`;
        const mid = ok(await som(K)('/api/medlemmer', 'POST', { fornavn, efternavn: 'Opgave', foedselsdato: '1980-05-05', mail })).id;
        assert.equal(ok(await som(K)(`/api/club-admin/users/medlem/${mid}/adgang`, 'PUT', { rolle, til: true })).mangler, null);
        const [{ id: bid, username }] = await rodQuery(K.db, 'SELECT id, username FROM club_admins WHERE email = ?', [mail]);
        const { midlertidigKode } = ok(await som(K)(`/api/club-admin/users/${bid}/nulstil-kode`, 'POST'));
        const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username, password } })).token;
        ok(await som(K, await login(midlertidigKode))('/api/club-admin/password', 'PUT', { currentPassword: midlertidigKode, newPassword: `egen-kode-${fornavn}` }));
        return { mid, bid, token: await login(`egen-kode-${fornavn}`) };
    };
    const sider = async (bid) => JSON.parse((await rodQuery(K.db, 'SELECT page_permissions FROM club_admins WHERE id = ?', [bid]))[0].page_permissions);
    const tom = await ny('Tom', 'holdadmin');
    assert.deepEqual(await sider(tom.bid), ['traeningshold']);
    assert.ok(ok(await som(K)('/api/medlemmer')).medlemmer.find(m => m.id === tom.mid).roller.includes('holdadmin'));
    const t = som(K, tom.token);
    assert.ok(ok(await t('/api/fordeling')).spillere.length > 0, 'fordelingen');
    ok(await t('/api/traening?kladder=1'));
    ok(await t('/api/tilbud'));
    for (const sti of ['/api/medlemmer', '/api/betaling', '/api/club-admin/users']) assert.equal((await t(sti)).status, 403, sti);
    assert.equal((await t('/api/betaling/dato', 'PUT', { saeson: '2027/28', dato: '' })).status, 403);
    // Fordelingen er ikke trænerens opgave
    const tea = await ny('Tea', 'traener');
    assert.ok(!(await sider(tea.bid)).includes('traeningshold'));
    assert.equal((await som(K, tea.token)('/api/fordeling')).status, 403);
    assert.equal((await som(K, tea.token)('/api/fordeling/udmeld', 'PUT', { uafklarede: true })).status, 403);
    // Både træner og holdadministration: begge dele, og træneren beholder sit, når den anden opgave fjernes
    ok(await som(K)(`/api/club-admin/users/medlem/${tea.mid}/adgang`, 'PUT', { rolle: 'holdadmin', til: true }));
    assert.ok((await sider(tea.bid)).includes('traeningshold') && (await sider(tea.bid)).includes('fremmoede'));
    ok(await som(K)(`/api/club-admin/users/medlem/${tea.mid}/adgang`, 'PUT', { rolle: 'holdadmin', til: false }));
    assert.ok(!(await sider(tea.bid)).includes('traeningshold') && (await sider(tea.bid)).includes('fremmoede'));
    // Opgaven fjernes: adgangen ryger med
    ok(await som(K)(`/api/club-admin/users/medlem/${tom.mid}/adgang`, 'PUT', { rolle: 'holdadmin', til: false }));
    assert.deepEqual(await sider(tom.bid), []);
    assert.equal((await t('/api/fordeling')).status, 403);
});

test('hvem ændrede sidst: holdet, flytningen på tavlen, åbningsdatoen og hver placering husker navn og tid', async () => {
    const l = som(L);
    const [{ username: admin }] = await rodQuery(L.db, 'SELECT username FROM club_admins ORDER BY id LIMIT 1');
    const hid = ok(await l('/api/traening/hold', 'POST', { navn: 'Tirsdagsholdet', gruppe: 'senior', saeson_start: plusDage(idag, -100), saeson_slut: plusDage(idag, 150), tilmelding_form: 'aaben',
        tider: [{ ugedag: 2, fra: '19', til: '20', baner: '', hal: '' }] })).id;
    const mid = ok(await l('/api/medlemmer', 'POST', { fornavn: 'Sara', efternavn: 'Sidst', foedselsdato: '1988-03-03' })).id;
    ok(await l(`/api/traening/hold/${hid}/spillere`, 'POST', { medlem_id: mid }));
    const et = async (x) => ok(await l('/api/traening?kladder=1')).hold.find(h => h.id === x);
    assert.equal((await et(hid)).aendret_af, admin, 'et nyt hold');
    assert.match((await et(hid)).aendret_tid, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // Kopien i kladden
    ok(await l('/api/traening/naeste-saeson', 'POST', { ...naeste, hold: [hid] }));
    const kid = ok(await l('/api/traening?kladder=1')).hold.find(h => h.kopi_af === hid).id;
    assert.equal((await et(kid)).aendret_af, admin);
    assert.deepEqual((await fd(L)).sidst.af, admin, 'fordelingen viser den seneste ændring, også før nogen er placeret');
    // Flytningen på tavlen og åbningsdatoen stempler holdet
    await rodQuery(L.db, "UPDATE traeningshold SET aendret_af = 'en anden', aendret_tid = '2020-01-01 10:00:00' WHERE id = ?", [kid]);
    ok(await l(`/api/traening/hold/${kid}/flyt`, 'PUT', { ugedag: 2, fra: '19:00', ny_ugedag: 4, ny_hal: '' }));
    assert.equal((await et(kid)).aendret_af, admin, 'flyttet på tavlen');
    await rodQuery(L.db, "UPDATE traeningshold SET aendret_af = 'en anden', aendret_tid = '2020-01-01 10:00:00' WHERE id = ?", [kid]);
    ok(await l('/api/fordeling/aabning', 'PUT', { dato: plusDage(idag, 30), hold: [{ id: kid, form: 'aaben' }] }));
    assert.equal((await et(kid)).aendret_af, admin, 'dato for åbning');
    // Placeringen: navn og tid på spilleren, og øverst den seneste af det hele
    await rodQuery(L.db, "UPDATE traeningshold SET aendret_af = 'en anden', aendret_tid = '2020-01-01 10:00:00'");
    let d = await fd(L);
    assert.deepEqual([spiller(d, 'Sara Sidst').af, spiller(d, 'Sara Sidst').aendret, d.sidst.af], ['', null, 'en anden']);
    ok(await l('/api/fordeling', 'PUT', { placeringer: [{ medlem_id: mid, fra_hold_id: hid, hold_id: kid }] }));
    d = await fd(L);
    assert.equal(spiller(d, 'Sara Sidst').af, admin);
    assert.match(spiller(d, 'Sara Sidst').aendret, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.deepEqual([d.sidst.af, d.sidst.tid], [admin, spiller(d, 'Sara Sidst').aendret]);
    assert.ok(Math.abs(Date.now() - Date.parse(d.sidst.tid)) < 120000, 'tidspunktet er i UTC');
});

test('sæsonstart: overblikket viser de løse ender, og den gamle fordeling ryddes, når sæsonen er slut', async () => {
    const l = som(L);
    const { runWithTenant } = require('../../config/tenantPools');
    let d = await fd(L);
    assert.equal(d.klar.start, naeste.start);
    assert.ok(d.klar.dage > 0);
    const punkter = () => Object.fromEntries(d.klar.punkter.map(p => [p.id, p.antal]));
    assert.deepEqual(punkter(), { kladde: 1, udentilbud: 1 }, 'holdet er en kladde, og Sara er placeret uden tilbud');
    // Vist for medlemmerne: kladden er væk fra listen; uden træningstid står holdet der
    ok(await l('/api/traening/naeste-saeson/vis', 'POST'));
    const [{ id: kid }] = await rodQuery(L.db, "SELECT id FROM traeningshold WHERE navn = 'Tirsdagsholdet' AND kopi_af IS NOT NULL");
    await rodQuery(L.db, 'DELETE FROM traeningshold_tider WHERE hold_id = ?', [kid]);
    d = await fd(L);
    assert.deepEqual(punkter(), { udentid: 1, udentilbud: 1 });
    assert.match(d.klar.punkter[0].tekst, /Tirsdagsholdet/);
    assert.equal((await fd(K)).klar.start, naeste.start, 'den anden klub har sit eget overblik');
    // Natten efter den gamle sæsons sidste dag: planen for holdets spillere har gjort sit
    assert.equal(Number((await rodQuery(L.db, 'SELECT COUNT(*) AS n FROM hold_fordeling'))[0].n), 1);
    const nat = (dag) => runWithTenant(L.db, () => require('../../routes/tilbud').natligt(require('../../config/database').query, { idag: dag, klub: 'Naboklubben', adresse: `https://${L.host}/plads.html`, klubId: 'fordel2' }));
    await nat(plusDage(idag, 150));
    assert.equal(Number((await rodQuery(L.db, 'SELECT COUNT(*) AS n FROM hold_fordeling'))[0].n), 1, 'på sidste dag står den endnu');
    await nat(plusDage(idag, 151));
    assert.equal(Number((await rodQuery(L.db, 'SELECT COUNT(*) AS n FROM hold_fordeling'))[0].n), 0);
});
