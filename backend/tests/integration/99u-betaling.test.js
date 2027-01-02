/**
 * Betaling gennem databasen: pris og rabat pr. hold, krav når et medlem får en
 * plads, kassererens "Marker betalt", og hvad familien ser på Min side.
 * Rykkere går i mail-filen (MAIL_FIL, se koer.js). Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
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
    assert.deepEqual(l.sum, { mangler: 800, senere: 0, betalt: 0, tilbage: 0, medlemmer: 1 });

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

test('klubben tager et medlem af holdet: kravet bliver stående, men en fejl kan fjernes', async () => {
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

test('regnskabet: en post pr. betaling med sin egen dato, også når der betales to gange på samme krav', async () => {
    const regnskab = async (fra, til) => ok(await som(K)(`/api/betaling/regnskab?fra=${fra}&til=${til}`)).poster;
    assert.equal((await som(K)('/api/betaling/regnskab?fra=2026-02-01&til=2026-01-01')).status, 400);
    assert.equal((await som(K)('/api/betaling/konti', 'PUT', { indtaegt: 'abc' })).status, 400);
    ok(await som(K)('/api/betaling/konti', 'PUT', { indtaegt: '1000', mobilepay: '55010' }));
    assert.deepEqual(ok(await som(K)('/api/betaling/regnskab?fra=2020-01-01&til=2020-01-31')), { konti: { indtaegt: '1000', mobilepay: '55010', bank: '', kontant: '' }, poster: [] });

    // Eva betaler halv pris på U11, fordi hun også går på U13. U13 var en fejl: U11 stiger til fuld pris, og hun betaler resten
    M.Eva = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Eva', efternavn: 'Holm', foedselsdato: '2015-05-05' })).id;
    ok(await paa('u11', 'Eva'));
    ok(await paa('u13', 'Eva'));
    const u11 = await krav('Eva', 'U11');
    ok(await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'POST', { dato: '2026-01-10', maade: 'bank' }));
    ok(await som(K)(`/api/traening/hold/${H.u13}/spillere/${M.Eva}`, 'DELETE'));
    ok(await som(K)(`/api/betaling/krav/${(await krav('Eva', 'U13')).id}`, 'DELETE'));
    ok(await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'POST', { dato: '2026-02-05', maade: 'mobilepay' }));
    assert.deepEqual(await regnskab('2026-01-01', '2026-01-31'), [{ dato: '2026-01-10', beloeb: 450, maade: 'bank', navn: 'Eva Holm', hold_navn: 'U11', saeson: u11.saeson, tekst: u11.tekst }]);
    assert.deepEqual((await regnskab('2026-02-01', '2026-02-28')).map(p => [p.dato, p.beloeb, p.maade]), [['2026-02-05', 450, 'mobilepay']]);

    // "Fortryd" tager den seneste betaling; den første står, til den også fortrydes. Ryd op, så de næste test ser det samme som før
    ok(await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'DELETE'));
    assert.deepEqual((await regnskab('2026-01-01', '2026-02-28')).map(p => [p.dato, p.beloeb]), [['2026-01-10', 450]]);
    ok(await som(K)(`/api/betaling/krav/${u11.id}/betalt`, 'DELETE'));
    assert.deepEqual(await regnskab('2026-01-01', '2026-02-28'), []);
    ok(await som(K)(`/api/medlemmer/${M.Eva}`, 'DELETE'));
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

    // Tilmelding fra Min side giver kravet med det samme, og framelding fjerner det, når der ikke er betalt
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld`, 'POST', { medlem_id: M.Alma }));
    ok(await som(K)(`/api/traening/hold/${H.lille}`, 'PUT', { navn: 'Lille', gruppe: 'ungdom', pris: 500, rabat: true, tilmelding: true, tider: [] }));   // ingen grænse mere
    ok(await som(K)(`/api/traening/hold/${H.lille}/spillere/${M.Alma}`, 'PUT', { status: 'plads' }));
    assert.equal((await krav('Alma', 'Lille')).pris, 250);
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld/${M.Alma}`, 'DELETE'));
    side = ok(await ms(K, mor)('/'));
    assert.ok(!side.medlemmer[0].betaling.krav.some(k => k.hold === 'Lille'));
    assert.equal(await krav('Alma', 'Lille'), undefined, 'heller ikke hos kassereren');

    // Er der betalt, bliver det stående efter framelding, og en ny tilmelding giver ikke et krav mere
    const tilmeld = () => ms(K, mor)(`/hold/${H.lille}/tilmeld`, 'POST', { medlem_id: M.Alma });
    ok(await tilmeld());
    const lille = await krav('Alma', 'Lille');
    const vist = async () => ok(await ms(K, mor)('/')).medlemmer[0].betaling.krav.find(k => k.hold === 'Lille');
    assert.deepEqual([(await vist()).bortfalder, (await vist()).mere], [true, 0]);
    ok(await som(K)(`/api/betaling/krav/${lille.id}/betalt`, 'POST', {}));
    assert.equal((await vist()).bortfalder, false);
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld/${M.Alma}`, 'DELETE'));
    assert.deepEqual([(await krav('Alma', 'Lille')).betalt, (await krav('Alma', 'Lille')).rest, (await krav('Alma', 'Lille')).paaHold], [250, 0, false]);
    assert.equal((await ms(K, mor)(`/hold/${H.lille}/tilmeld/${M.Alma}`, 'DELETE')).status, 404, 'står ikke på holdet mere');
    // Fortryder kassereren betalingen, og melder Alma sig til og fra igen, er kravet væk
    ok(await som(K)(`/api/betaling/krav/${lille.id}/betalt`, 'DELETE'));
    ok(await tilmeld());
    ok(await ms(K, mor)(`/hold/${H.lille}/tilmeld/${M.Alma}`, 'DELETE'));
    assert.equal(await krav('Alma', 'Lille'), undefined);
});

test('efter 2 måneder på holdet bliver et ubetalt krav stående ved framelding, til kassereren fjerner det', async () => {
    const holdId = await nytHold('Prøve', { pris: 600, rabat: false, tilmelding: true });
    const nyt = async () => {
        ok(await ms(K, mor)(`/hold/${holdId}/tilmeld`, 'POST', { medlem_id: M.Alma }));
        return krav('Alma', 'Prøve');
    };
    const vist = async () => ok(await ms(K, mor)('/')).medlemmer[0].betaling.krav.find(k => k.hold === 'Prøve').bortfalder;
    const meldFra = () => ms(K, mor)(`/hold/${holdId}/tilmeld/${M.Alma}`, 'DELETE');
    const saet = (sql, v) => rodQuery(K.db, sql, v);
    // Et hold, der har trænet længe, og hvis sæson fortsætter
    const start = `${idag.slice(0, 4) - 1}-01-01`;
    await saet('UPDATE traeningshold SET saeson_start = ?, saeson_slut = CURDATE() + INTERVAL 90 DAY WHERE id = ?', [start, holdId]);
    let k = await nyt();
    // Træningen er hver mandag, så den første ligger op til 6 dage efter pladsen
    await saet('UPDATE betalingskrav SET oprettet = NOW() - INTERVAL 50 DAY WHERE id = ?', [k.id]);
    assert.equal(await vist(), true);
    await saet('UPDATE betalingskrav SET oprettet = NOW() - INTERVAL 75 DAY WHERE id = ?', [k.id]);
    assert.equal(await vist(), false);
    // Ingen træning endnu på grund af ferie: tiden er ikke begyndt
    await saet("INSERT INTO traening_fridage (fra, til, navn) VALUES (CURDATE() - INTERVAL 80 DAY, CURDATE() - INTERVAL 20 DAY, 'prøve')");
    assert.equal(await vist(), true);
    await saet("DELETE FROM traening_fridage WHERE navn = 'prøve'");
    ok(await meldFra());
    assert.deepEqual([(await krav('Alma', 'Prøve')).rest, (await krav('Alma', 'Prøve')).paaHold], [600, false], 'skal stadig betales');
    // Til og fra igen begynder ikke forfra
    await nyt();
    ok(await meldFra());
    k = await krav('Alma', 'Prøve');
    assert.equal(k.rest, 600);
    ok(await som(K)(`/api/betaling/krav/${k.id}`, 'DELETE'));
    assert.equal(await krav('Alma', 'Prøve'), undefined);
    ok(await som(K)(`/api/traening/hold/${holdId}`, 'DELETE'));
});

test('rykker: én mail pr. medlem til familiens voksne, og kun for det, der mangler', async () => {
    // Svar på rykkeren går til den svaradresse, klubben bruger til hold
    await rodQuery(K.db, "INSERT INTO settings (setting_key, setting_value) VALUES ('klub_svarmail', 'klub@example.dk')");
    const svar = ok(await som(K)('/api/betaling/rykker', 'POST', { medlemmer: [M.Alma, M.Bo, M.Dan, M.Carl] }));
    await rodQuery(K.db, "DELETE FROM settings WHERE setting_key = 'klub_svarmail'");
    assert.deepEqual(svar, { success: true, sendt: 2, uden: 1 }, 'Alma (mor) og Carl (egen mail); Bo har ingen mail; Dan mangler intet');
    const mor1 = mails().filter(m => m.til === 'mor@example.dk').pop();
    assert.equal(mor1.svarTil, 'klub@example.dk');
    assert.match(mor1.emne, /Kontingent for Alma Holm mangler/);
    assert.match(mor1.tekst, /U11 \(\d{4}\/\d{2}\): 450 kr\. — skriv K-\d{4} i MobilePay/);
    assert.match(mor1.tekst, /MobilePay til 123456/);
    assert.match(mor1.tekst, /qr\.mobilepay\.dk\/paymentlink\?phone=123456&amount=450/);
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
    const efter = await liste();
    assert.deepEqual(efter.krav.filter(k => /Dan|Bo/.test(k.navn)).map(k => [k.navn, k.hold_navn, k.betalt, k.paaHold]), [['Dan Holm', 'U11', 800, false]]);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM betalingskrav WHERE medlem_id = ?', [M.Bo]))[0].n, 0);
});

// ── Etape 6: holdene til klubbens hjemmeside, og mail til et hold ──

test('holdoversigten til hjemmesiden er åben for alle og viser ingen personer', async () => {
    ok(await som(K)(`/api/traening/hold/${H.u13}`, 'PUT', { navn: 'U13', gruppe: 'ungdom', traener: 'Træner Hemmelig', pris: 1000, rabat: true, tilmelding: true, pladser: 1,
        tider: [{ ugedag: 2, fra: '17.00', til: '18.30', baner: '1-2' }] }));
    const r = await kald('/api/klub-hold', { host: K.host });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.klub, r.body.minside], ['Betalingsklubben', true]);
    const u13 = r.body.hold.find(h => h.navn === 'U13');
    assert.deepEqual(Object.keys(u13).sort(), ['alder', 'faa', 'fuldt', 'gruppe', 'navn', 'pris', 'saeson', 'tidLinjer', 'tidTekst']);
    assert.deepEqual([u13.fuldt, u13.pris], [true, 1000], 'Alma står på U13, og der er én plads');
    assert.match(u13.tidTekst, /Tirsdag 17\.00–18\.30/);
    assert.ok(!r.body.hold.some(h => h.navn === 'Elite' || h.navn === 'Uden betaling'), 'kun hold, der er åbne for tilmelding');
    const alt = JSON.stringify(r.body);
    for (const hemmeligt of ['Hemmelig', 'Alma', 'Holm', 'Carl', 'example.dk', '"id"', 'pladser', 'ledige']) assert.ok(!alt.includes(hemmeligt), hemmeligt);

    // En klub uden træningshold har ingen side
    const N = await opretKlub('betaling-nabo', 'Naboklubben');
    assert.equal((await kald('/api/klub-hold', { host: N.host })).status, 404);
});

test('mail til et hold: én mail pr. adresse, svar-til huskes, og kun den, der styrer holdene', async () => {
    const foer = mails().length;
    let m = ok(await som(K)(`/api/traening/hold/${H.u11}/mail`));
    assert.deepEqual([m.mail, m.modtagere, m.spillere, m.uden, m.svarTil], [true, 1, 1, 0, ''], 'Alma står på U11, og hendes mor har mail');
    assert.equal((await som(K)(`/api/traening/hold/${H.u11}/mail`, 'POST', { emne: '', tekst: 'Hej' })).status, 400);
    assert.equal((await som(K)(`/api/traening/hold/${H.u11}/mail`, 'POST', { emne: 'Aflyst', tekst: 'Hej alle', svarTil: 'ikke-en-mail' })).status, 400);
    assert.equal(mails().length, foer);

    assert.deepEqual(ok(await som(K)(`/api/traening/hold/${H.u11}/mail`, 'POST', { emne: 'Aflyst på mandag', tekst: 'Hallen er lukket.\nVi ses onsdag.', svarTil: 'Traener@Example.dk' })),
        { success: true, sendt: 1, fejlet: 0, uden: 0 });
    const sendt = mails().slice(foer);
    assert.deepEqual(sendt.map(x => [x.til, x.emne, x.svarTil]), [['mor@example.dk', 'Betalingsklubben: Aflyst på mandag', 'traener@example.dk']]);
    assert.match(sendt[0].tekst, /^Hallen er lukket\.\nVi ses onsdag\.\n\n—\nSendt til U11 fra Betalingsklubben\. Svar til traener@example\.dk\.$/);
    m = ok(await som(K)(`/api/traening/hold/${H.u11}/mail`));
    assert.deepEqual([m.svarTil, m.sidst.map(x => [x.emne, x.antal, x.af])], ['traener@example.dk', [['Aflyst på mandag', 1, 'admin']]]);

    // Lille-holdet: Carl har egen mail; med ventelisten kommer ingen ekstra, for der står ingen
    assert.equal(ok(await som(K)(`/api/traening/hold/${H.lille}/mail?venteliste=1`)).modtagere, 1);
    // Et hold uden mailadresser
    assert.equal((await som(K)(`/api/traening/hold/${H.gratis}/mail`, 'POST', { emne: 'Hej', tekst: 'Hej alle' })).status, 400);
    // Højst tre i timen til samme hold
    for (let i = 0; i < 2; i++) ok(await som(K)(`/api/traening/hold/${H.u11}/mail`, 'POST', { emne: 'Nr. ' + i, tekst: 'Hej igen' }));
    assert.equal((await som(K)(`/api/traening/hold/${H.u11}/mail`, 'POST', { emne: 'Nr. 4', tekst: 'Hej igen' })).status, 429);
    assert.equal((await som(K)('/api/traening/hold/99999/mail')).status, 404);
});

test('kobling til BadmintonPlayer: uden valgt klub sker der intet, og klubben kan selv koble', async () => {
    const r = await som(K)('/api/medlemmer/bp/find', 'POST');
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Holdleder/);
    ok(await som(K)(`/api/medlemmer/${M.Alma}/bp`, 'PUT', { spiller_id: '123456' }));
    assert.equal((await som(K)(`/api/medlemmer/${M.Carl}/bp`, 'PUT', { spiller_id: '123456' })).status, 400, 'samme spiller to gange');
    assert.equal((await som(K)(`/api/medlemmer/${M.Carl}/bp`, 'PUT', { spiller_id: '010203-04' })).status, 400, 'et spillernummer gemmes ikke');
    assert.equal(ok(await som(K)('/api/medlemmer')).medlemmer.find(x => x.id === M.Alma).bp_spiller_id, '123456');
    ok(await som(K)(`/api/medlemmer/${M.Alma}/bp`, 'PUT', { spiller_id: '' }));
    assert.equal(ok(await som(K)('/api/medlemmer')).medlemmer.find(x => x.id === M.Alma).bp_spiller_id, null);
});

test('kobling til BadmintonPlayer: navn og fødselsdato på præcis én spiller kobles, resten er tvivl', async () => {
    const emma = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Emma', efternavn: 'Skov', foedselsdato: '2014-02-01' })).id;
    await rodQuery(K.db, "INSERT INTO settings (setting_key, setting_value) VALUES ('hold_bp_klub', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)", [JSON.stringify({ id: '990098', navn: 'Betalingsklubben' })]);
    // stats-backenden kører ikke i testen: stats-backenden svarer ikke → en forståelig fejl
    assert.equal((await som(K)('/api/medlemmer/bp/find', 'POST')).status, 502);

    const spurgt = [];
    const PASSER = { 501: true, 502: true, 503: false, 504: null };
    const stats = http.createServer((req, res) => {
        let krop = '';
        req.on('data', (d) => { krop += d; });
        req.on('end', () => {
            spurgt.push({ sti: req.url, noegle: req.headers['x-intern-noegle'], krop });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            if (req.url.startsWith('/api/opstilling/klub')) {
                return res.end(JSON.stringify({ data: { hold: [], spillere: [{ id: '501', navn: 'Alma Holm', aargange: ['U13'] }, { id: '502', navn: 'Carl Holm' },
                    { id: '503', navn: 'CARL  HOLM' }, { id: '504', navn: 'Emma Marie Skov' }, { id: '505', navn: 'Helt Anden' }] } }));
            }
            const svar = {};
            for (const p of JSON.parse(krop).par) svar[p.id] = PASSER[p.id];
            res.end(JSON.stringify({ svar }));
        });
    });
    await new Promise((ok2) => stats.listen(Number(process.env.TEST_PORT || 3999) - 1, '127.0.0.1', ok2));
    try {
        const r = ok(await som(K)('/api/medlemmer/bp/find', 'POST'));
        assert.deepEqual(r.koblet, [{ medlem: 'Alma Holm', spiller: 'Alma Holm' }, { medlem: 'Carl Holm', spiller: 'Carl Holm' }]);
        assert.deepEqual(r.tvivl.map(t => [t.navn, t.kandidater.map(c => [c.id, c.navn])]), [['Emma Skov', [['504', 'Emma Marie Skov']]]]);
        assert.deepEqual([r.flere, r.spillere], [false, 5]);
        const ml = ok(await som(K)('/api/medlemmer')).medlemmer;
        assert.deepEqual([M.Alma, M.Carl, emma].map(id => ml.find(x => x.id === id).bp_spiller_id), ['501', '502', null]);

        // Opslaget er passivt, og fødselsdatoen sendes som seks cifre — intet andet om medlemmet
        assert.ok(spurgt[0].sti.includes('passiv=1') && spurgt[0].sti.includes('clubId=990098'));
        const tjek = JSON.parse(spurgt[1].krop);
        assert.deepEqual(tjek.par.sort((x, y) => x.id.localeCompare(y.id)), [{ id: '501', dato: '050515' }, { id: '502', dato: '050515' }, { id: '503', dato: '050515' }, { id: '504', dato: '010214' }]);
        assert.deepEqual(Object.keys(tjek).sort(), ['par', 'season']);

        // Klubben afgør tvivlen; næste gang er der intet nyt
        ok(await som(K)(`/api/medlemmer/${emma}/bp`, 'PUT', { spiller_id: '504' }));
        const igen = ok(await som(K)('/api/medlemmer/bp/find', 'POST'));
        assert.deepEqual([igen.koblet, igen.tvivl, igen.alleredeKoblet], [[], [], 3]);
    } finally {
        stats.closeAllConnections();
        await new Promise((ok2) => stats.close(ok2));
    }
});

// ── Ugeplanen: haller, hal på træningstiden, og planen til hjemmesiden ──

test('haller: klubben skriver sine haller, tiderne får en hal, og et nyt navn følger med', async () => {
    assert.deepEqual(ok(await som(K)('/api/traening')).haller, []);
    assert.equal((await som(K)('/api/traening/haller', 'PUT', { haller: [{ navn: 'Hal 1', baner: 0 }] })).status, 400);
    assert.deepEqual(ok(await som(K)('/api/traening/haller', 'PUT', { haller: [{ navn: 'Hal 1', baner: 5 }, { navn: 'Lillehallen', baner: '2' }] })).haller,
        [{ navn: 'Hal 1', baner: 5 }, { navn: 'Lillehallen', baner: 2 }]);
    const gem = (hal) => som(K)(`/api/traening/hold/${H.elite}`, 'PUT', { navn: 'Elite', gruppe: 'senior', pris: 1200, tider: [{ ugedag: 4, fra: '19.00', til: '21.00', baner: '1-2', hal }] });
    ok(await gem('Lillehallen'));
    const elite = async () => ok(await som(K)('/api/traening')).hold.find(h => h.navn === 'Elite');
    assert.deepEqual([(await elite()).tider[0].hal, (await elite()).tidTekst], ['Lillehallen', 'Torsdag 19.00–21.00 · Lillehallen · bane 1-2']);
    // En hal, klubben ikke har, gemmes ikke
    ok(await gem('Opdigtet Hal'));
    assert.equal((await elite()).tider[0].hal, '');
    ok(await gem('Lillehallen'));
    // Nyt navn: tiden følger med. Fjernes hallen, står tiden uden hal.
    ok(await som(K)('/api/traening/haller', 'PUT', { haller: [{ navn: 'Hal 1', baner: 5 }, { navn: 'Hal 2', baner: 2 }], omdoebt: [{ fra: 'Lillehallen', til: 'Hal 2' }] }));
    assert.equal((await elite()).tider[0].hal, 'Hal 2');

    // Ugeplanen til hjemmesiden: alle sæsonens hold med tider, hal og baner — og ingen personer
    const r = await kald('/api/klub-hold', { host: K.host });
    assert.deepEqual(r.body.plan.find(h => h.navn === 'Elite').tider, [{ ugedag: 4, fra: '19:00', til: '21:00', baner: '1-2', hal: 'Hal 2' }]);
    assert.ok(r.body.plan.some(h => h.navn === 'U13') && !r.body.hold.some(h => h.navn === 'Elite'), 'planen har også de hold, der ikke er åbne for tilmelding');
    assert.deepEqual(Object.keys(r.body.plan[0]).sort(), ['aflyst', 'gruppe', 'navn', 'saeson_slut', 'saeson_start', 'tider']);
    for (const hemmeligt of ['Hemmelig', 'Alma', 'Holm', 'example.dk', 'pladser']) assert.ok(!JSON.stringify(r.body).includes(hemmeligt), hemmeligt);

    ok(await som(K)('/api/traening/haller', 'PUT', { haller: [{ navn: 'Hal 1', baner: 5 }] }));
    assert.equal((await elite()).tider[0].hal, '');
});
