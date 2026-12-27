/**
 * Betaling gennem databasen: pris og rabat pr. hold, krav når et medlem får en
 * plads, kassererens "Marker betalt", og hvad familien ser på Min side.
 * Rykkere går i mail-filen (MAIL_FIL, se koer.js). Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, sa, idag, mor;
const M = {}, H = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const ms = (klub, token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: klub.host, token, body });
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const kodeFra = (til) => (mails().filter(m => m.til === til).pop().tekst.match(/\b(\d{6})\b/) || [])[1];
const liste = async () => ok(await som(K)('/api/betaling'));
const krav = async (fornavn, hold) => (await liste()).krav.find(k => k.navn.startsWith(fornavn) && k.hold_navn === hold);
const nytHold = async (navn, ekstra) => ok(await som(K)('/api/traening/hold', 'POST', { navn, gruppe: 'ungdom', tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }], ...ekstra })).id;
const paa = (hold, medlem) => som(K)(`/api/traening/hold/${H[hold]}/spillere`, 'POST', { medlem_id: M[medlem] });

before(async () => {
    K = await opretKlub('betaling', 'Betalingsklubben');
    sa = await superToken();
});

test('slået fra findes Betaling ikke, og holdene har ingen pris', async () => {
    ok(await kontakt(K, ['traening', 'minside']));
    assert.equal((await som(K)('/api/betaling')).status, 404);
    H.gratis = await nytHold('Uden betaling', { pris: 900, rabat: true });
    let t = ok(await som(K)('/api/traening'));
    assert.deepEqual([t.medBetaling, t.hold[0].pris], [false, 0], 'prisen gemmes ikke uden delen');
    assert.deepEqual(ok(await kontakt(K, ['betaling', 'minside'])).klubstyring_dele, ['medlemmer', 'traening', 'minside', 'betaling']);
    t = ok(await som(K)('/api/traening'));
    idag = t.idag;
    assert.equal(t.medBetaling, true);
    assert.ok(ok(await som(K)('/api/club-admin/users')).sider.some(s => s.key === 'betaling'));
    assert.deepEqual((await liste()).krav, []);
});

test('pris og rabat-flueben gemmes på holdet', async () => {
    H.u11 = await nytHold('U11', { pris: '800', rabat: true, tilmelding: true });
    H.u13 = await nytHold('U13', { pris: 1000, rabat: true, tilmelding: true });
    H.elite = await nytHold('Elite', { pris: 1200, rabat: false });
    H.lille = await nytHold('Lille', { pris: 500, rabat: true, pladser: 1, tilmelding: true });
    assert.equal((await som(K)('/api/traening/hold', 'POST', { navn: 'Skæv', pris: '12,5' })).status, 400);
    const hold = ok(await som(K)('/api/traening')).hold;
    assert.deepEqual(hold.filter(h => h.pris).map(h => [h.navn, h.pris, h.rabat]).sort(), [['Elite', 1200, false], ['Lille', 500, true], ['U11', 800, true], ['U13', 1000, true]]);
    for (const [fornavn, mail] of [['Alma', ''], ['Bo', ''], ['Carl', 'carl@example.dk'], ['Dan', '']]) {
        M[fornavn] = ok(await som(K)('/api/medlemmer', 'POST', { fornavn, efternavn: 'Holm', foedselsdato: '2015-05-05', mail,
            ...(fornavn === 'Alma' ? { familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mor Holm', mail: 'mor@example.dk', telefon: '' }] } } : {}) })).id;
    }
});

test('en plads giver et krav; flere hold giver rabat; venteliste og gratis hold giver intet', async () => {
    ok(await paa('u11', 'Alma'));
    let l = await liste();
    assert.deepEqual(l.krav.map(k => [k.navn, k.hold_navn, k.saeson.length, k.fuld_pris, k.pris, k.rest, k.paaHold, k.harMail]), [['Alma Holm', 'U11', 7, 800, 800, 800, true, true]]);
    assert.match(l.krav[0].tekst, /^K-\d{4}$/);
    assert.deepEqual(l.sum, { mangler: 800, betalt: 0, medlemmer: 1 });

    // Hold nummer to er dyrere: det betales fuldt, og det første bliver til halv pris
    ok(await paa('u13', 'Alma'));
    assert.deepEqual([(await krav('Alma', 'U11')).pris, (await krav('Alma', 'U13')).pris], [400, 1000]);
    // Et hold med altid fuld pris: begge rabathold til halv pris
    ok(await paa('elite', 'Alma'));
    assert.deepEqual((await liste()).krav.map(k => [k.hold_navn, k.pris, k.rabat]), [['U11', 400, 400], ['U13', 500, 500], ['Elite', 1200, 0]]);

    // Ingen søskenderabat, intet krav for et gratis hold eller for ventelisten
    ok(await paa('u11', 'Bo'));
    ok(await paa('gratis', 'Bo'));
    ok(await paa('lille', 'Bo'));
    assert.equal(ok(await paa('lille', 'Carl')).status, 'venteliste');
    l = await liste();
    assert.deepEqual(l.krav.filter(k => k.navn === 'Bo Holm').map(k => [k.hold_navn, k.pris]), [['U11', 800], ['Lille', 250]]);
    assert.ok(!l.krav.some(k => k.navn === 'Carl Holm'));
    // Carl får pladsen fra ventelisten: nu er der et krav
    ok(await som(K)(`/api/traening/hold/${H.lille}/spillere/${M.Carl}`, 'PUT', { status: 'plads' }));
    assert.deepEqual([(await krav('Carl', 'Lille')).pris, (await krav('Carl', 'Lille')).harMail], [500, true]);
    assert.equal(ok(await som(K)('/api/medlemmer')).medlemmer.find(m => m.id === M.Alma).mangler, 2100);
});

test('marker betalt, fortryd, og et dyrere hold bagefter giver kun forskellen', async () => {
    ok(await paa('u11', 'Dan'));
    const u11 = await krav('Dan', 'U11');
    assert.equal((await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'POST', { dato: '2999-01-01' })).status, 400, 'en dato i fremtiden');
    ok(await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'POST', { dato: idag, maade: 'bank' }));
    let k = await krav('Dan', 'U11');
    assert.deepEqual([k.betalt, k.rest, k.betalt_dato, k.betalt_maade], [800, 0, idag, 'bank']);
    assert.equal((await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'POST', {})).status, 400, 'der mangler ikke noget');

    // Dan kommer på det dyrere U13: samlet 1000 + 400, og de 800 er betalt
    ok(await paa('u13', 'Dan'));
    const u13 = await krav('Dan', 'U13');
    assert.deepEqual([(await krav('Dan', 'U11')).pris, (await krav('Dan', 'U11')).rest, u13.pris, u13.rest], [400, 0, 1000, 600]);
    ok(await som(K)(`/api/betaling/krav/${u13.id}/betalt`, 'POST', {}));
    assert.deepEqual([(await krav('Dan', 'U13')).betalt, (await krav('Dan', 'U13')).rest, (await krav('Dan', 'U13')).betalt_maade], [600, 0, 'mobilepay']);

    ok(await som(K)(`/api/betaling/krav/${u13.id}/betalt`, 'DELETE'));
    assert.equal((await krav('Dan', 'U13')).rest, 600);
    assert.equal((await som(K)(`/api/betaling/krav/${u13.id}/betalt`, 'DELETE')).status, 404);
});

test('der betales for hele sæsonen: kravet bliver, når medlemmet stopper — men en fejl kan fjernes', async () => {
    const u13 = await krav('Dan', 'U13');
    assert.equal((await som(K)(`/api/betaling/krav/${u13.id}`, 'DELETE')).status, 400, 'står stadig på holdet');
    ok(await som(K)(`/api/traening/hold/${H.u13}/spillere/${M.Dan}`, 'DELETE'));
    let k = await krav('Dan', 'U13');
    assert.deepEqual([k.paaHold, k.rest], [false, 600], 'kravet står der stadig');
    assert.equal((await som(K)(`/api/betaling/krav/${(await krav('Dan', 'U11')).id}`, 'DELETE')).status, 400, 'der er betalt på det');
    ok(await som(K)(`/api/betaling/krav/${u13.id}`, 'DELETE'));
    assert.equal(await krav('Dan', 'U13'), undefined);
    assert.deepEqual([(await krav('Dan', 'U11')).pris, (await krav('Dan', 'U11')).rest], [800, 0], 'alene igen: fuld pris, og den er betalt');

    // Ny pris på holdet: krav uden betaling følger med, de betalte står fast
    ok(await som(K)(`/api/traening/hold/${H.u11}`, 'PUT', { navn: 'U11', gruppe: 'ungdom', pris: 900, rabat: true, tilmelding: true, tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }] }));
    assert.deepEqual([(await krav('Bo', 'U11')).fuld_pris, (await krav('Dan', 'U11')).fuld_pris], [900, 800]);
});

test('MobilePay-nummeret og Min side: familien ser sit eget kontingent med link og QR-kode', async () => {
    assert.equal((await som(K)('/api/betaling/mobilepay', 'PUT', { nummer: '20112233' })).status, 400, 'et privat nummer');
    ok(await som(K)('/api/betaling/mobilepay', 'PUT', { nummer: '12 34 56' }));
    assert.equal((await liste()).mobilepay, '123456');

    ok(await ms(K)('/kode', 'POST', { mail: 'mor@example.dk' }));
    mor = ok(await ms(K)('/adgangskode', 'POST', { mail: 'mor@example.dk', kode: kodeFra('mor@example.dk'), adgangskode: 'en-god-kode-123' })).token;
    let side = ok(await ms(K, mor)('/'));
    assert.deepEqual([side.medBetaling, side.mobilepay, side.medlemmer.map(m => m.fornavn)], [true, '123456', ['Alma']]);
    const alma = side.medlemmer[0];
    assert.deepEqual(alma.betaling.krav.map(k => [k.hold, k.pris, k.rest]), [['U11', 450, 450], ['U13', 500, 500], ['Elite', 1200, 1200]]);
    const u = new URL(alma.betaling.krav[0].link);
    assert.deepEqual([u.searchParams.get('phone'), u.searchParams.get('amount'), u.searchParams.get('comment')], ['123456', '450', alma.betaling.krav[0].tekst]);
    // Hvad vil Lille koste Alma? Halv pris, fordi hun går på andre hold
    assert.deepEqual(alma.betaling.tilbud[H.lille], { fuld: 500, betal: 250 });
    assert.ok(!JSON.stringify(side).includes('Bo'), 'intet om andre medlemmer');

    const qr = await ms(K, mor)(`/krav/${alma.betaling.krav[0].id}/qr`);
    assert.equal(qr.status, 200);
    const bos = await krav('Bo', 'U11');
    assert.equal((await ms(K, mor)(`/krav/${bos.id}/qr`)).status, 404, 'ikke en andens krav');

    // Tilmelding fra Min side giver kravet med det samme, og framelding fjerner det ikke
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld`, 'POST', { medlem_id: M.Alma }));
    ok(await som(K)(`/api/traening/hold/${H.lille}`, 'PUT', { navn: 'Lille', gruppe: 'ungdom', pris: 500, rabat: true, tilmelding: true, tider: [] }));   // ingen grænse mere
    ok(await som(K)(`/api/traening/hold/${H.lille}/spillere/${M.Alma}`, 'PUT', { status: 'plads' }));
    assert.equal((await krav('Alma', 'Lille')).pris, 250);
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld/${M.Alma}`, 'DELETE'));
    side = ok(await ms(K, mor)('/'));
    assert.ok(side.medlemmer[0].betaling.krav.some(k => k.hold === 'Lille' && k.rest === 250));
});

test('rykker: én mail pr. medlem til familiens voksne, og kun for det, der mangler', async () => {
    const svar = ok(await som(K)('/api/betaling/rykker', 'POST', { medlemmer: [M.Alma, M.Bo, M.Dan, M.Carl] }));
    assert.deepEqual(svar, { success: true, sendt: 2, uden: 1 }, 'Alma (mor) og Carl (egen mail); Bo har ingen mail; Dan mangler intet');
    const mor1 = mails().filter(m => m.til === 'mor@example.dk').pop();
    assert.match(mor1.emne, /Kontingent for Alma Holm mangler/);
    assert.match(mor1.tekst, /U11 \(\d{4}\/\d{2}\): 450 kr\. — skriv K-\d{4} i MobilePay/);
    assert.match(mor1.tekst, /MobilePay til 123456/);
    assert.match(mor1.tekst, /betalingslink-svar\?phone=123456&amount=450/);
    assert.ok(!/Bo|Carl|Dan/.test(mor1.tekst));
    assert.ok((await krav('Alma', 'U11')).rykket && !(await krav('Bo', 'U11')).rykket);
    assert.equal((await som(K)('/api/betaling/rykker', 'POST', { medlemmer: [] })).status, 400);
});

test('en bruger uden siden Betaling kommer ikke ind; slettes et medlem, bliver kun de betalte krav', async () => {
    const b = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'traener', pagePermissions: ['fremmoede'] }));
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: b.midlertidigKode } }));
    const t = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token,
        body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-traener' } })).token;
    assert.equal((await som(K, t)('/api/betaling')).status, 403);
    assert.equal((await som(K, t)(`/api/betaling/krav/1/betalt`, 'POST', {})).status, 403);
    assert.equal((await ms(K, mor)('/../betaling')).status >= 400, true);

    ok(await som(K)(`/api/medlemmer/${M.Dan}`, 'DELETE'));
    ok(await som(K)(`/api/medlemmer/${M.Bo}`, 'DELETE'));
    const l = await liste();
    assert.deepEqual(l.krav.filter(k => /Dan|Bo/.test(k.navn)).map(k => [k.navn, k.hold_navn, k.betalt, k.paaHold]), [['Dan Holm', 'U11', 800, false]]);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM betalingskrav WHERE medlem_id = ?', [M.Bo]))[0].n, 0);
});
