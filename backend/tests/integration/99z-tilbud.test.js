/**
 * Tilmelding efter aftale og tilbud om plads gennem databasen: "Spørg om plads"
 * uden login, klubbens forespørgsler, et tilbud som holdt plads, og familiens svar
 * via linket i mailen og på Min side. Det vigtigste: et tilbud giver hverken plads
 * eller kontingent, før der er sagt ja, og ingen når en anden klubs eller families tilbud.
 * Mailene skrives i en fil (MAIL_FIL, se koer.js). Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa, idag, aftaleId, aabenId, almaId, metteToken;
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const aaben = (klub) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const ms = (klub, token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: klub.host, token, body });
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const sidsteMail = (til, emne = /./) => mails().filter(m => m.til === til && emne.test(m.emne)).pop();
const noegle = (m, hvad) => (m.tekst.match(new RegExp(`plads\\.html\\?${hvad}=(\\d+\\.[A-Za-z0-9_-]+)`)) || [])[1];
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const antal = async (sql, p = []) => Number((await rodQuery(K.db, sql, p))[0].n);
const spoerg = (ekstra = {}) => aaben(K)('/api/plads/spoerg', 'POST', { hold: 'U11 efter aftale', fornavn: 'Noah', efternavn: 'Nygaard', foedselsdato: '2017-02-03',
    kontakt_navn: 'Nina Nygaard', mail: 'nina@example.dk', telefon: '22 33 44 55', spillet_foer: true, besked: 'Har spillet et år i en anden klub', ...ekstra });

before(async () => {
    K = await opretKlub('tilbud', 'Tilbudsklubben');
    L = await opretKlub('tilbud2', 'Naboklubben');
    sa = await superToken();
    ok(await kontakt(K, ['traening', 'minside', 'betaling']));
    ok(await kontakt(L, ['traening', 'minside']));
    idag = ok(await som(K)('/api/medlemmer')).idag;
});

test('et hold er åbent, efter aftale eller lukket, og kan have en aldersgruppe', async () => {
    const saeson = { saeson_start: plusDage(idag, -30), saeson_slut: plusDage(idag, 200) };
    aftaleId = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U11 efter aftale', pladser: 1, pris: 1000, tilmelding_form: 'aftale', alder_fra: 11, alder_til: 13, ...saeson,
        tider: [{ ugedag: 2, fra: '16', til: '17.30', baner: '1–2' }] })).id;
    aabenId = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Motion', gruppe: 'motionist', tilmelding_form: 'aaben', pris: 500, ...saeson })).id;
    ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Lukket hold', ...saeson }));
    assert.equal((await som(K)('/api/traening/hold', 'POST', { navn: 'Fejl', alder_fra: 12 })).status, 400);
    const hold = ok(await som(K)('/api/traening')).hold;
    assert.deepEqual(hold.map(h => [h.navn, h.tilmelding_form, h.tilmelding, h.alder]).sort(),
        [['Lukket hold', 'lukket', false, ''], ['Motion', 'aaben', true, ''], ['U11 efter aftale', 'aftale', false, 'U11 til U13']]);

    // Udadtil: det åbne hold kan man melde sig til, holdet efter aftale kan man spørge på, det lukkede ses ikke
    const ude = ok(await aaben(K)('/api/klub-hold'));
    assert.deepEqual(ude.hold.map(h => h.navn), ['Motion']);
    assert.deepEqual(ude.aftale.map(h => [h.navn, h.alder]), [['U11 efter aftale', 'U11 til U13']]);
    assert.ok(!JSON.stringify(ude.aftale).includes('1000'), 'ingen pris på hold efter aftale');
    const side = ok(await aaben(K)('/api/klub-hold/side?hold=' + encodeURIComponent('U11 efter aftale')));
    assert.deepEqual([side.form, side.kanSpoerge, side.alder], ['aftale', true, 'U11 til U13']);
    assert.equal(ok(await aaben(K)('/api/klub-hold/side?hold=Motion')).kanSpoerge, false);
});

let foresp, tilbudN;
test('Spørg om plads: gælder først, når mailen er bekræftet, og kun på hold efter aftale', async () => {
    assert.equal((await spoerg({ hold: 'Motion' })).status, 404, 'et åbent hold tager ikke imod forespørgsler');
    assert.equal((await spoerg({ hold: 'Lukket hold' })).status, 404);
    assert.equal((await spoerg({ mail: 'ikke en mail' })).status, 400);
    assert.equal((await spoerg({ kontakt_navn: '' })).status, 400, 'en voksen skal stå bag et barn');
    assert.equal((await aaben(L)('/api/plads/spoerg', 'POST', { hold: 'U11 efter aftale', fornavn: 'A', efternavn: 'B', foedselsdato: '2017-02-03', kontakt_navn: 'C D', mail: 'c@example.dk' })).status, 404, 'holdet findes ikke i naboklubben');

    ok(await spoerg());
    const m = sidsteMail('nina@example.dk', /Bekræft/);
    assert.match(m.emne, /Tilbudsklubben: Bekræft, at du spørger om plads til Noah/);
    const n = noegle(m, 'f');
    assert.ok(n, m.tekst);
    assert.ok(!JSON.stringify(await rodQuery(K.db, 'SELECT * FROM hold_forespoergsler')).includes(n.split('.')[1]), 'koden står ikke i databasen');
    assert.deepEqual(ok(await som(K)('/api/tilbud')).forespoergsler, [], 'klubben ser den ikke, før mailen er bekræftet');

    assert.equal((await aaben(K)('/api/plads/bekraeft', 'POST', { n: n.replace(/.$/, n.endsWith('A') ? 'B' : 'A') })).status, 404, 'forkert kode');
    assert.equal((await aaben(L)('/api/plads/bekraeft', 'POST', { n })).status, 404, 'koden gælder ikke i en anden klub');
    assert.deepEqual(ok(await aaben(K)('/api/plads/bekraeft', 'POST', { n })), { success: true, navn: 'Noah', hold: 'U11 efter aftale', klub: 'Tilbudsklubben' });
    ok(await aaben(K)('/api/plads/bekraeft', 'POST', { n }));   // to tryk gør ingenting

    const liste = ok(await som(K)('/api/tilbud'));
    assert.equal(liste.forespoergsler.length, 1);
    foresp = liste.forespoergsler[0];
    assert.deepEqual([foresp.navn, foresp.hold_navn, foresp.mail, foresp.telefon, foresp.spillet_foer, foresp.besked, foresp.status],
        ['Noah Nygaard', 'U11 efter aftale', 'nina@example.dk', '22 33 44 55', true, 'Har spillet et år i en anden klub', 'ny']);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM medlemmer'), 0, 'en forespørgsel er ikke et medlem');
    // Kun den, der styrer holdene, ser forespørgslerne
    assert.equal((await aaben(K)('/api/tilbud')).status, 401);
    assert.equal((await som(L)('/api/tilbud')).body.forespoergsler.length, 0);
});

test('klubben giver et tilbud: pladsen holdes, men der er hverken plads eller kontingent endnu', async () => {
    const valg = ok(await som(K)(`/api/tilbud/hold?forespoergsel_id=${foresp.id}`));
    assert.equal(valg.navn, 'Noah Nygaard');
    const a = valg.hold.find(h => h.id === aftaleId);
    assert.deepEqual([a.ledige, a.fuldt, a.alder, a.pris], [1, false, 'U11 til U13', 1000]);
    assert.equal(typeof a.passer, 'boolean');
    assert.equal(valg.hold.find(h => h.id === aabenId).passer, null, 'holdet har ingen aldersgruppe');

    assert.equal((await som(K)('/api/tilbud', 'POST', { hold_id: aftaleId, forespoergsel_id: foresp.id, frist: plusDage(idag, -1) })).status, 400, 'fristen er gået');
    assert.equal((await som(L)('/api/tilbud', 'POST', { hold_id: aftaleId, forespoergsel_id: foresp.id })).status, 404, 'en anden klub');
    const givet = ok(await som(K)('/api/tilbud', 'POST', { hold_id: aftaleId, forespoergsel_id: foresp.id, frist: plusDage(idag, 10) }));
    assert.deepEqual([givet.sendt, givet.udenMail], [1, false]);
    const m = sidsteMail('nina@example.dk', /Tilbud om plads/);
    assert.match(m.tekst, /Hold: U11 efter aftale/);
    assert.match(m.tekst, /Pris: 1\.000 kr\. for sæsonen/);
    tilbudN = noegle(m, 't');
    assert.ok(tilbudN, m.tekst);

    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer'), 0);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM betalingskrav'), 0);
    const liste = ok(await som(K)('/api/tilbud'));
    assert.equal(liste.forespoergsler[0].status, 'tilbud');
    assert.deepEqual(liste.tilbud.map(t => [t.navn, t.hold_navn, t.status, t.pris]), [['Noah Nygaard', 'U11 efter aftale', 'aabent', 1000]]);
    assert.ok(!JSON.stringify(liste).includes('kode_aftryk'));

    // Holdet har én plads, og den er holdt: den næste kommer på venteliste
    almaId = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03',
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette@example.dk', telefon: '20 11 22 33' }] } })).id;
    assert.equal(ok(await som(K)(`/api/traening/hold/${aftaleId}/spillere`, 'POST', { medlem_id: almaId })).status, 'venteliste');
    ok(await som(K)(`/api/traening/hold/${aftaleId}/spillere/${almaId}`, 'DELETE'));
    assert.equal(ok(await som(K)(`/api/tilbud/hold?medlem_id=${almaId}`)).hold.find(h => h.id === aftaleId).fuldt, true);
});

test('linket i mailen viser tilbuddet, og kun knappen svarer: ja giver medlem, plads og kontingent', async () => {
    assert.equal((await aaben(K)('/api/plads/tilbud?n=' + tilbudN.replace(/.$/, tilbudN.endsWith('A') ? 'B' : 'A'))).status, 404);
    assert.equal((await aaben(L)('/api/plads/tilbud?n=' + tilbudN)).status, 404);
    const t = ok(await aaben(K)('/api/plads/tilbud?n=' + tilbudN));
    assert.deepEqual([t.klub, t.fornavn, t.hold, t.pris, t.status, t.kan, t.svar], ['Tilbudsklubben', 'Noah', 'U11 efter aftale', 1000, 'aabent', true, ['ja', 'andet', 'nej']]);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer'), 0, 'at åbne linket svarer ikke');

    assert.equal((await aaben(K)('/api/plads/tilbud/svar', 'POST', { n: tilbudN, svar: 'stop' })).status, 400, 'en ny kan ikke stoppe i klubben');
    assert.equal((await aaben(K)('/api/plads/tilbud/svar', 'POST', { n: tilbudN, svar: 'måske' })).status, 400);
    // Først "et andet hold": klubben ser det, og pladsen er stadig holdt
    ok(await aaben(K)('/api/plads/tilbud/svar', 'POST', { n: tilbudN, svar: 'andet', besked: 'Tirsdag passer ikke' }));
    const andet = ok(await som(K)('/api/tilbud')).tilbud[0];
    assert.deepEqual([andet.status, andet.besked, andet.behandlet, andet.svar_maade], ['andet', 'Tirsdag passer ikke', false, 'link']);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM medlemmer WHERE fornavn = ?', ['Noah']), 0);

    // Familien ombestemmer sig inden fristen og siger ja
    assert.equal(ok(await aaben(K)('/api/plads/tilbud/svar', 'POST', { n: tilbudN, svar: 'ja' })).status, 'ja');
    const noah = (await rodQuery(K.db, "SELECT id, familie_id, mail, selvoprettet, DATE_FORMAT(foedselsdato, '%Y-%m-%d') AS f FROM medlemmer WHERE fornavn = 'Noah'"))[0];
    assert.deepEqual([noah.f, noah.mail, !!noah.selvoprettet], ['2017-02-03', '', true], 'barnet får ikke forælderens mail');
    assert.deepEqual((await rodQuery(K.db, 'SELECT navn, mail FROM medlem_kontakter WHERE familie_id = ?', [noah.familie_id])).map(k => [k.navn, k.mail]), [['Nina Nygaard', 'nina@example.dk']]);
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [aftaleId, noah.id]), 1);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM betalingskrav WHERE medlem_id = ?', [noah.id]), 1, 'kontingentet opstår ved ja');
    assert.equal((await aaben(K)('/api/plads/tilbud/svar', 'POST', { n: tilbudN, svar: 'ja' })).status, 400, 'der er allerede sagt ja');
    assert.equal(ok(await aaben(K)('/api/plads/tilbud?n=' + tilbudN)).status, 'ja');
    assert.deepEqual(ok(await som(K)('/api/tilbud')).forespoergsler, [], 'forespørgslen er afsluttet');
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ?', [aftaleId]), 1, 'to ja giver én plads');
});

let almaTilbud;
test('Min side: familien ser tilbuddet og svarer; en fremmed kan ikke', async () => {
    const opretLogin = async (klub, mail) => {
        ok(await ms(klub)('/kode', 'POST', { mail }));
        const kode = (sidsteMail(mail, /kode/i).tekst.match(/\b(\d{6})\b/) || [])[1];
        return ok(await ms(klub)('/adgangskode', 'POST', { mail, kode, adgangskode: 'en-god-kode-123' })).token;
    };
    metteToken = await opretLogin(K, 'mette@example.dk');
    const fremmed = await opretLogin(K, 'fremmed@example.dk');

    almaTilbud = ok(await som(K)('/api/tilbud', 'POST', { hold_id: aabenId, medlem_id: almaId })).id;
    assert.equal((await som(K)('/api/tilbud', 'POST', { hold_id: aabenId, medlem_id: almaId })).status, 400, 'ét åbent tilbud pr. hold');
    assert.match(sidsteMail('mette@example.dk', /Tilbud om plads/).emne, /Tilbud om plads til Alma Holm/);

    const side = ok(await ms(K, metteToken)('/'));
    assert.equal(side.tilbud.length, 1);
    const t = side.tilbud[0];
    assert.deepEqual([t.id, t.medlem_id, t.hold, t.status, t.pris, t.kan, t.maaSvare, t.svar], [almaTilbud, almaId, 'Motion', 'aabent', 500, true, true, ['ja', 'andet', 'stop']]);
    assert.equal(t.frist, plusDage(idag, 7));
    assert.deepEqual(side.aftale.map(h => h.navn), ['U11 efter aftale']);
    assert.deepEqual(ok(await ms(K, fremmed)('/')).tilbud, []);

    assert.equal((await ms(K, fremmed)('/tilbud/svar', 'POST', { ider: [almaTilbud], svar: 'ja' })).status >= 400, true, 'en anden familie kan ikke svare');
    assert.equal((await ms(K)('/tilbud/svar', 'POST', { ider: [almaTilbud], svar: 'ja' })).status, 401);
    assert.equal((await ms(K, metteToken)('/tilbud/svar', 'POST', { ider: [], svar: 'ja' })).status, 400);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE medlem_id = ?', [almaId]), 0);

    ok(await ms(K, metteToken)('/tilbud/svar', 'POST', { ider: [almaTilbud], svar: 'ja' }));
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [aabenId, almaId]), 1);
    assert.equal(await antal('SELECT COUNT(*) AS n FROM betalingskrav WHERE medlem_id = ?', [almaId]), 1);
    const svar = (await rodQuery(K.db, 'SELECT status, svaret_af, svar_maade FROM hold_tilbud WHERE id = ?', [almaTilbud]))[0];
    assert.deepEqual([svar.status, svar.svaret_af, svar.svar_maade], ['ja', 'mette@example.dk', 'minside']);
    assert.equal(ok(await ms(K, metteToken)('/')).medlemmer.find(m => m.id === almaId).hold.some(h => h.navn === 'Motion'), true);
});

test('klubben trækker tilbage, skriver et svar ind, og fristen frigiver pladsen', async () => {
    const viggoId = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Viggo', efternavn: 'Uden', foedselsdato: '2015-09-11' })).id;
    // Ingen voksen med mail: tilbuddet gemmes, og klubben får at vide, at der skal ringes
    const uden = ok(await som(K)('/api/tilbud', 'POST', { hold_id: aabenId, medlem_id: viggoId }));
    assert.deepEqual([uden.sendt, uden.udenMail], [0, true]);
    assert.equal(ok(await som(K)('/api/tilbud')).tilbud.find(t => t.id === uden.id).udenMail, true);
    assert.equal((await som(K)(`/api/tilbud/${uden.id}/svar`, 'POST', { svar: 'ja' })).status, 400, 'hvordan svaret blev givet, skal skrives');
    ok(await som(K)(`/api/tilbud/${uden.id}/svar`, 'POST', { svar: 'ja', hvordan: 'i telefonen med far' }));
    const r = (await rodQuery(K.db, 'SELECT status, svaret_af, svar_maade FROM hold_tilbud WHERE id = ?', [uden.id]))[0];
    assert.equal(r.svar_maade, 'klub');
    assert.match(r.svaret_af, /\(i telefonen med far\)$/);
    assert.equal(await antal("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [aabenId, viggoId]), 1);

    // Træk tilbage: pladsen er ledig igen, og familien kan ikke svare
    const lilleId = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Lille hold', pladser: 1, saeson_start: plusDage(idag, -1), saeson_slut: plusDage(idag, 100) })).id;
    const t1 = ok(await som(K)('/api/tilbud', 'POST', { hold_id: lilleId, medlem_id: almaId })).id;
    assert.equal(ok(await som(K)(`/api/tilbud/hold?medlem_id=${viggoId}`)).hold.find(h => h.id === lilleId).fuldt, true);
    ok(await som(K)(`/api/tilbud/${t1}/traek`, 'POST'));
    assert.equal(ok(await som(K)(`/api/tilbud/hold?medlem_id=${viggoId}`)).hold.find(h => h.id === lilleId).ledige, 1);
    assert.equal((await ms(K, metteToken)('/tilbud/svar', 'POST', { ider: [t1], svar: 'ja' })).status, 400);
    assert.equal((await som(K)(`/api/tilbud/${t1}/traek`, 'POST')).status, 404);

    // Fristen er gået: pladsen tæller ikke længere som optaget, og der kan ikke svares
    const t2 = ok(await som(K)('/api/tilbud', 'POST', { hold_id: lilleId, medlem_id: almaId })).id;
    await rodQuery(K.db, 'UPDATE hold_tilbud SET frist = ? WHERE id = ?', [plusDage(idag, -1), t2]);
    assert.equal(ok(await som(K)(`/api/tilbud/hold?medlem_id=${viggoId}`)).hold.find(h => h.id === lilleId).ledige, 1);
    assert.equal(ok(await ms(K, metteToken)('/')).tilbud.some(t => t.id === t2), false);
    assert.equal((await ms(K, metteToken)('/tilbud/svar', 'POST', { ider: [t2], svar: 'ja' })).status, 400);
    assert.equal(ok(await som(K)(`/api/traening/hold/${lilleId}/spillere`, 'POST', { medlem_id: viggoId })).status, 'plads');

    // "Stopper i klubben" melder ikke ud af sig selv: klubben ser svaret og tager sig af det
    const t3 = ok(await som(K)('/api/tilbud', 'POST', { hold_id: aftaleId, medlem_id: almaId })).id;
    ok(await ms(K, metteToken)('/tilbud/svar', 'POST', { ider: [t3], svar: 'stop', besked: 'Vi flytter' }));
    assert.equal(await antal('SELECT COUNT(*) AS n FROM medlemmer WHERE id = ? AND udmeldt IS NULL', [almaId]), 1);
    const set = ok(await som(K)('/api/tilbud')).tilbud.find(t => t.id === t3);
    assert.deepEqual([set.status, set.besked, set.behandlet], ['stop', 'Vi flytter', false]);
    ok(await som(K)(`/api/tilbud/${t3}/behandlet`, 'POST'));
    assert.equal(ok(await som(K)('/api/tilbud')).tilbud.find(t => t.id === t3).behandlet, true);

    // En forespørgsel kan afsluttes uden tilbud
    ok(await spoerg({ fornavn: 'Liv', mail: 'liv@example.dk' }));
    ok(await aaben(K)('/api/plads/bekraeft', 'POST', { n: noegle(sidsteMail('liv@example.dk', /Bekræft/), 'f') }));
    const f = ok(await som(K)('/api/tilbud')).forespoergsler[0];
    ok(await som(K)(`/api/tilbud/forespoergsler/${f.id}/luk`, 'POST'));
    assert.deepEqual(ok(await som(K)('/api/tilbud')).forespoergsler, []);
    assert.equal((await som(K)(`/api/tilbud/forespoergsler/${f.id}/luk`, 'POST')).status, 404);
});

test('udmeldelse og sletning tager tilbuddene med', async () => {
    const t = ok(await som(K)('/api/tilbud', 'POST', { hold_id: aftaleId, medlem_id: almaId })).id;
    ok(await som(K)(`/api/medlemmer/${almaId}/udmeld`, 'POST', {}));
    assert.equal((await rodQuery(K.db, 'SELECT status FROM hold_tilbud WHERE id = ?', [t]))[0].status, 'trukket');
    assert.equal((await som(K)('/api/tilbud', 'POST', { hold_id: aftaleId, medlem_id: almaId })).status, 400, 'et udmeldt medlem får ikke et tilbud');
});
