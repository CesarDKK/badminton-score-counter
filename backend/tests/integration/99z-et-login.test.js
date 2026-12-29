/**
 * Ét login gennem databasen: medlemmet får adgang med sit login til Min side og åbner
 * klubbens sider derfra. Det vigtigste er grænserne: en forælder får ikke barnets adgang,
 * medlemmer og penge kræver den ekstra kode, og adgangen slutter, når den tages fra en.
 * Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const totp = require('../../config/totp');

let K, L, sa;
const M = {};
after(async () => { await require('../../config/tenantPools').closeAll(); await require('../../config/masterDatabase').pool.end().catch(() => {}); });
const som = (token = K.adminToken, klub = K) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kodeFra = (til) => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(m => m.til === til).pop().tekst.match(/\b(\d{6})\b/)[1];
async function minside(mail, klub = K) {
    ok(await kald('/api/minside/kode', { method: 'POST', host: klub.host, body: { mail } }));
    return ok(await kald('/api/minside/adgangskode', { method: 'POST', host: klub.host, body: { mail, kode: kodeFra(mail), adgangskode: 'en-god-kode-123' } })).token;
}
const giv = (navn, pagePermissions, mere) => som()(`/api/club-admin/users/medlem/${M[navn]}`, 'POST', { pagePermissions, ...mere });
const aabn = async (t) => (ok(await som(t)('/api/minside/klubbens-sider', 'POST'))).token;
const brugere = async () => ok(await som()('/api/club-admin/users')).brugere;
const bruger = async (medlem) => (await brugere()).find(b => b.medlem && b.medlem.id === M[medlem]);
const medlem = async (fornavn, mere) => { M[fornavn] = ok(await som()('/api/medlemmer', 'POST', { fornavn, efternavn: 'Prøve', foedselsdato: '1990-05-05', ...mere })).id; };
// Koden for et senere trin, så den samme ikke bruges to gange i testen
const kode = (h, d = 0) => totp.kodeFor(h, totp.trinNu() + d);
const nulstilTrin = () => rodQuery(K.db, 'UPDATE bruger_ekstrakode SET sidste_trin = 0, fejl = 0, spaerret_til = NULL');

before(async () => {
    K = await opretKlub('etlogin', 'Etloginklubben');
    L = await opretKlub('etlogin2', 'Nabologinklubben');
    sa = await superToken();
    const dele = ['medlemmer', 'traening', 'betaling', 'boerneattester', 'minside'];
    for (const k of [K, L]) ok(await kald(`/api/super-admin/clubs/${k.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } }));
    await medlem('Tea', { mail: 'tea@example.dk' });
    await medlem('Kaj', { mail: 'kaj@example.dk' });
    await medlem('Ida', { foedselsdato: '2012-05-05', mail: 'mor@example.dk', familie: { navn: 'Familien Prøve', kontakter: [{ navn: 'Mor Prøve', mail: 'mor@example.dk', telefon: '' }] } });
    await medlem('Uma', { mail: '' });
});

let tea, teaKlub;
test('kun Holdkamp og Fremmøde: ét login er nok, og resten er lukket', async () => {
    tea = await minside('tea@example.dk');
    assert.equal(ok(await som(tea)('/api/minside')).klubsider, false);
    assert.equal((await som(tea)('/api/minside/klubbens-sider', 'POST')).status, 403);

    const svar = ok(await giv('Tea', ['fremmoede', 'holdkamp']));
    assert.deepEqual(svar, { brugernavn: 'tea.proeve', mail: 'tea@example.dk', harLogin: true, startkode: null });
    const b = await bruger('Tea');
    assert.deepEqual([b.minside, b.ekstrakode, b.kraeverKode, b.must_change_password], ['klar', false, false, false]);
    assert.equal(ok(await som(tea)('/api/minside')).klubsider, true);

    teaKlub = await aabn(tea);
    ok(await som(teaKlub)('/api/traening'));
    for (const sti of ['/api/medlemmer', '/api/betaling', '/api/club-admin/users', '/api/match-history/all']) assert.equal((await som(teaKlub)(sti)).status, 403, sti);
    // De to slags login kan ikke bruges i stedet for hinanden, og ikke i en anden klub
    assert.equal((await som(tea)('/api/traening')).status, 403);
    assert.equal((await som(teaKlub)('/api/minside')).status, 401);
    assert.equal((await som(teaKlub, L)('/api/traening')).status, 403);
    assert.ok((await bruger('Tea')).last_login_at, 'tæller som et login, så adgangen ikke slettes som ubrugt');
});

test('mailen: et barn får ikke adgang på forælderens, og delte mails skal bekræftes', async () => {
    const barn = await giv('Ida', ['holdkamp']);
    assert.equal(barn.status, 409);
    assert.ok(!barn.body.delesMed, 'kan ikke bekræftes væk');
    assert.equal((await giv('Ida', ['holdkamp'], { egenMail: true })).status, 409);
    assert.equal((await giv('Uma', ['holdkamp'])).status, 400, 'ingen mail');
    assert.equal((await giv('Kaj', ['holdkamp', 'users'])).status, 400, 'Brugere gives ikke herfra');
    assert.equal((await giv('Kaj', [])).status, 400);
    assert.equal((await giv('Kaj', ['findes-ikke'])).status, 400);
    await medlem('Eva', { mail: 'kaj@example.dk' });
    const delt = await giv('Kaj', ['holdkamp']);
    assert.deepEqual([delt.status, delt.body.delesMed], [409, ['Eva Prøve']]);
    assert.ok(!await bruger('Kaj'), 'intet er oprettet');
    // Uden Brugere eller uden Medlemmer kan man ikke give adgang
    assert.equal((await som(teaKlub)(`/api/club-admin/users/medlem/${M.Kaj}`, 'POST', { pagePermissions: ['holdkamp'] })).status, 403);
});

test('at rette medlemmets mail giver ikke en anden adgangen', async () => {
    ok(await som()(`/api/medlemmer/${M.Tea}`, 'PUT', { fornavn: 'Tea', efternavn: 'Prøve', foedselsdato: '1990-05-05', mail: 'fremmed@example.dk' }));
    const fremmed = await minside('fremmed@example.dk');
    assert.equal(ok(await som(fremmed)('/api/minside')).klubsider, false);
    assert.equal((await som(fremmed)('/api/minside/klubbens-sider', 'POST')).status, 403);
    assert.equal(ok(await som(tea)('/api/minside')).klubsider, true);
});

let kaj, kajKlub, hemmelig, startkode;
test('Medlemmer og Betaling er lukkede, til den ekstra kode er skrevet', async () => {
    const svar = ok(await giv('Kaj', ['fremmoede', 'medlemmer', 'betaling'], { egenMail: true }));
    startkode = svar.startkode;
    assert.deepEqual([svar.harLogin, /^\w{4}-\w{4}-\w{4}$/.test(startkode)], [false, true]);
    kaj = await minside('kaj@example.dk');
    kajKlub = await aabn(kaj);
    ok(await som(kajKlub)('/api/traening'));
    for (const sti of ['/api/medlemmer', '/api/betaling']) assert.equal((await som(kajKlub)(sti)).status, 403, sti);
    // En fornyet session er stadig låst
    const ny = ok(await som(kajKlub)('/api/session/forny', 'POST')).token;
    assert.equal((await som(ny)('/api/medlemmer')).status, 403);
    // Heller ikke uden om: kodeskift
    assert.equal((await som(kajKlub)('/api/club-admin/password', 'PUT', { currentPassword: startkode, newPassword: 'noget-andet-1' })).status, 403);

    const ek = (sti, body) => som(kajKlub)('/api/club-admin/ekstra-kode' + sti, body ? 'POST' : 'GET', body);
    assert.deepEqual(ok(await ek('')), { status: 'ny' });
    assert.equal((await ek('', { kode: '123456' })).status, 409);
    assert.equal((await ek('/start', { adgangskode: 'forkert' })).status, 400);
    assert.equal((await ek('/start', { adgangskode: 'en-god-kode-123' })).status, 400, 'koden til Min side er ikke nok');
    const s = ok(await ek('/start', { adgangskode: startkode }));
    hemmelig = s.hemmelig;
    assert.ok(s.adresse.startsWith('otpauth://totp/Etloginklubben') && s.qr.includes('<svg'));
    const [raa] = await rodQuery(K.db, 'SELECT hemmelig, bekraeftet FROM bruger_ekstrakode');
    assert.ok(!raa.hemmelig.includes(hemmelig) && !raa.bekraeftet, 'krypteret, og ikke sat op før første kode');

    const aaben = ok(await ek('', { kode: kode(hemmelig) })).token;
    for (const sti of ['/api/medlemmer', '/api/betaling', '/api/traening']) ok(await som(aaben)(sti));
    assert.equal((await som(aaben)('/api/club-admin/users')).status, 403, 'kun de sider, der er givet');
    // Startkoden er brugt og virker heller ikke på klubbens almindelige login
    assert.equal((await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'kaj.proeve', password: startkode } })).status, 401);
    assert.equal((await som(kajKlub)('/api/traening')).status, 401, 'den låste session sluttede');
    assert.deepEqual([(await bruger('Kaj')).ekstrakode, (await bruger('Kaj')).must_change_password], [true, false]);
});

test('næste gang: kun koden, én gang pr. kode, og spærret efter fem forkerte', async () => {
    kajKlub = await aabn(kaj);
    const ek = (body, sti = '') => som(kajKlub)('/api/club-admin/ekstra-kode' + sti, body ? 'POST' : 'GET', body);
    assert.deepEqual(ok(await ek()), { status: 'klar' });
    assert.equal((await ek({ adgangskode: startkode }, '/start')).status, 409, 'kan ikke sættes op oveni');
    await nulstilTrin();
    ok(await ek({ kode: kode(hemmelig) }));
    assert.equal((await ek({ kode: kode(hemmelig) })).status, 400, 'samme kode igen');
    await nulstilTrin();
    const forkert = kode(hemmelig) === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await ek({ kode: forkert })).status, 400);
    assert.equal((await ek({ kode: kode(hemmelig) })).status, 429);
    await nulstilTrin();
    // En almindelig klub-session har ikke brug for den
    assert.equal((await som()('/api/club-admin/ekstra-kode')).status, 400);
});

test('Børneattester: udpeget, men lukket til koden', async () => {
    const id = (await bruger('Kaj')).id;
    ok(await som()('/api/club-admin/users/boerneattester', 'PUT', { brugere: [id] }));
    const laast = await aabn(kaj);
    assert.deepEqual(ok(await som(laast)('/api/boerneattester/status')), { adgang: false, antal: 0 });
    assert.equal((await som(laast)('/api/boerneattester')).status, 403);
    await nulstilTrin();
    const aaben = ok(await som(laast)('/api/club-admin/ekstra-kode', 'POST', { kode: kode(hemmelig) })).token;
    ok(await som(aaben)('/api/boerneattester'));
});

test('ny telefon: ny startkode slutter sessionen, og appen sættes op igen', async () => {
    await nulstilTrin();
    const aaben = ok(await som(await aabn(kaj))('/api/club-admin/ekstra-kode', 'POST', { kode: kode(hemmelig) })).token;
    const id = (await bruger('Kaj')).id;
    const ny = ok(await som()(`/api/club-admin/users/${id}/nulstil-kode`, 'POST')).midlertidigKode;
    assert.equal((await som(aaben)('/api/medlemmer')).status, 401);
    const t = await aabn(kaj);
    assert.deepEqual(ok(await som(t)('/api/club-admin/ekstra-kode')), { status: 'ny' });
    ok(await som(t)('/api/club-admin/ekstra-kode/start', 'POST', { adgangskode: ny }));
});

test('adgangen slutter: log ud alle steder, færre sider, koblingen og brugeren', async () => {
    let t = await aabn(kaj);
    ok(await som(kaj)('/api/minside/logud-alle', 'POST'));
    assert.equal((await som(t)('/api/traening')).status, 401);
    kaj = await minside('kaj@example.dk');
    t = await aabn(kaj);
    const id = (await bruger('Kaj')).id;
    ok(await som()(`/api/club-admin/users/${id}`, 'PUT', { pagePermissions: ['holdkamp'] }));
    assert.equal((await som(t)('/api/traening')).status, 403, 'virker med det samme');
    ok(await som()(`/api/club-admin/users/medlem/${M.Kaj}`, 'PUT', { brugerId: null }));
    assert.equal((await som(t)('/api/team-matches', 'POST', {})).status, 401);
    assert.equal(ok(await som(kaj)('/api/minside')).klubsider, false);
    ok(await som()(`/api/club-admin/users/${id}`, 'DELETE'));
    assert.equal((await rodQuery(K.db, 'SELECT * FROM bruger_ekstrakode WHERE bruger_id = ?', [id])).length, 0);
    ok(await som(kaj)('/api/minside'));   // Min side virker som før
});

test('en bruger, klubben har i forvejen: samme kode på club-login, og fra Min side efter kobling', async () => {
    const b = ok(await som()('/api/club-admin/users', 'POST', { username: 'eva', email: 'eva@example.dk', pagePermissions: null }));
    const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'eva', password } }));
    const foerste = await login(b.midlertidigKode);
    ok(await som(foerste.token)('/api/club-admin/password', 'PUT', { currentPassword: b.midlertidigKode, newPassword: 'evas-egen-kode' }));
    ok(await som((await login('evas-egen-kode')).token)('/api/medlemmer'));   // uden ekstra kode, som før
    const eva = await minside('eva@example.dk');
    assert.equal((await som(eva)('/api/minside/klubbens-sider', 'POST')).status, 403, 'samme mail er ikke nok');
    ok(await som()(`/api/club-admin/users/medlem/${M.Eva}`, 'PUT', { brugerId: b.bruger.id }));
    const t = await aabn(eva);
    for (const sti of ['/api/medlemmer', '/api/club-admin/users', '/api/backup']) assert.ok([403, 404].includes((await som(t)(sti)).status), sti);
    const s = ok(await som(t)('/api/club-admin/ekstra-kode/start', 'POST', { adgangskode: 'evas-egen-kode' }));
    const aaben = ok(await som(t)('/api/club-admin/ekstra-kode', 'POST', { kode: kode(s.hemmelig) })).token;
    ok(await som(aaben)('/api/club-admin/users'));
    ok(await som((await login('evas-egen-kode')).token)('/api/medlemmer'));   // egen kode er stadig den samme
});
