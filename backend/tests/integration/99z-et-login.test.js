/**
 * Ét login gennem databasen: medlemmet får adgang med sit login til Min side og åbner
 * klubbens sider derfra. Det vigtigste er grænserne: en forælder får ikke barnets adgang,
 * man får kun de sider, klubben har valgt, og adgangen slutter, når den tages fra en.
 * Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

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
const saet = (navn, valg, token) => som(token)(`/api/club-admin/users/medlem/${M[navn]}/adgang`, 'PUT', valg);
const giv = async (navn, sider, mere) => { let r; for (const side of sider) { r = await saet(navn, { side, til: true, ...mere }); if (r.status > 299 || r.body.mangler) return r; } return r; };
const sider = async (navn) => { const b = await bruger(navn); return b && b.page_permissions.slice().sort().join(); };
const aabn = async (t) => (ok(await som(t)('/api/minside/klubbens-sider', 'POST'))).token;
const brugere = async () => ok(await som()('/api/club-admin/users')).brugere;
const bruger = async (medlem) => (await brugere()).find(b => b.medlem && b.medlem.id === M[medlem]);
const medlem = async (fornavn, mere) => { M[fornavn] = ok(await som()('/api/medlemmer', 'POST', { fornavn, efternavn: 'Prøve', foedselsdato: '1990-05-05', ...mere })).id; };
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

    assert.deepEqual(ok(await giv('Tea', ['fremmoede', 'holdkamp'])), { success: true, mangler: null });
    const b = await bruger('Tea');
    assert.deepEqual([b.username, b.email], ['tea.proeve', 'tea@example.dk']);
    assert.deepEqual([b.minside, b.must_change_password], ['klar', false]);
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
    for (const mere of [{}, { egenMail: true }]) assert.equal(ok(await giv('Ida', ['holdkamp'], mere)).mangler.slags, 'barn');
    assert.equal(ok(await giv('Uma', ['holdkamp'])).mangler.slags, 'mail');
    for (const forkert of [{ side: 'users', til: true }, { side: 'findes-ikke', til: true }, { side: 'holdkamp' }, { rolle: 'x', til: true }, { rolle: 'traener', side: 'holdkamp', til: true }, {}]) {
        assert.equal((await saet('Kaj', forkert)).status, 400, JSON.stringify(forkert));
    }
    await medlem('Eva', { mail: 'kaj@example.dk' });
    const delt = await giv('Kaj', ['holdkamp']);
    assert.deepEqual([delt.status, delt.body.delesMed], [409, ['Eva Prøve']]);
    assert.ok(!await bruger('Kaj'), 'intet er oprettet');
    // Uden Brugere eller uden Medlemmer kan man ikke give adgang
    assert.equal((await saet('Kaj', { side: 'holdkamp', til: true }, teaKlub)).status, 403);
});

test('at rette medlemmets mail giver ikke en anden adgangen', async () => {
    ok(await som()(`/api/medlemmer/${M.Tea}`, 'PUT', { fornavn: 'Tea', efternavn: 'Prøve', foedselsdato: '1990-05-05', mail: 'fremmed@example.dk' }));
    const fremmed = await minside('fremmed@example.dk');
    assert.equal(ok(await som(fremmed)('/api/minside')).klubsider, false);
    assert.equal((await som(fremmed)('/api/minside/klubbens-sider', 'POST')).status, 403);
    assert.equal(ok(await som(tea)('/api/minside')).klubsider, true);
});

let kaj;
test('Medlemmer, Betaling og Børneattester åbner med mail og adgangskode, men kun dem, der er givet', async () => {
    ok(await giv('Kaj', ['fremmoede', 'medlemmer', 'betaling'], { egenMail: true }));
    assert.equal((await bruger('Kaj')).minside, 'mangler');
    kaj = await minside('kaj@example.dk');
    let t = await aabn(kaj);
    for (const sti of ['/api/traening', '/api/medlemmer', '/api/betaling']) ok(await som(t)(sti));
    for (const sti of ['/api/club-admin/users', '/api/boerneattester']) assert.equal((await som(t)(sti)).status, 403, sti);
    ok(await som()('/api/club-admin/users/boerneattester', 'PUT', { brugere: [(await bruger('Kaj')).id] }));
    ok(await som(t)('/api/boerneattester'));
    t = ok(await som(t)('/api/session/forny', 'POST')).token;
    ok(await som(t)('/api/medlemmer'));
    // Koden til Min side skiftes dér
    assert.equal((await som(t)('/api/club-admin/password', 'PUT', { currentPassword: 'en-god-kode-123', newPassword: 'noget-andet-1' })).status, 403);
    // Nulstiller klubben koden, slutter sessionen, og Min side kan åbne en ny
    ok(await som()(`/api/club-admin/users/${(await bruger('Kaj')).id}/nulstil-kode`, 'POST'));
    assert.equal((await som(t)('/api/traening')).status, 401);
    ok(await som(await aabn(kaj))('/api/traening'));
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
    ok(await som(kaj)('/api/minside'));   // Min side virker som før
});

test('en bruger, klubben har i forvejen: samme kode på club-login, og fra Min side efter kobling', async () => {
    const b = ok(await som()('/api/club-admin/users', 'POST', { username: 'eva', email: 'eva@example.dk', pagePermissions: null }));
    const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'eva', password } }));
    const foerste = await login(b.midlertidigKode);
    ok(await som(foerste.token)('/api/club-admin/password', 'PUT', { currentPassword: b.midlertidigKode, newPassword: 'evas-egen-kode' }));
    ok(await som((await login('evas-egen-kode')).token)('/api/medlemmer'));   // som før
    const eva = await minside('eva@example.dk');
    assert.equal((await som(eva)('/api/minside/klubbens-sider', 'POST')).status, 403, 'samme mail er ikke nok');
    ok(await som()(`/api/club-admin/users/medlem/${M.Eva}`, 'PUT', { brugerId: b.bruger.id }));
    const t = await aabn(eva);
    for (const sti of ['/api/medlemmer', '/api/club-admin/users']) ok(await som(t)(sti));
    ok(await som((await login('evas-egen-kode')).token)('/api/medlemmer'));   // egen kode er stadig den samme
});

test('et flueben ved en opgave giver siderne med det samme, og fjernes det, ryger de igen', async () => {
    await medlem('Bo', { mail: 'bo@example.dk' });
    const paaListen = async () => ok(await som()('/api/medlemmer')).medlemmer.find(m => m.id === M.Bo);
    ok(await saet('Bo', { rolle: 'holdleder', til: true }));
    assert.equal(await sider('Bo'), 'holdkamp,holdleder');
    ok(await saet('Bo', { rolle: 'traener', til: true }));
    ok(await saet('Bo', { side: 'betaling', til: true }));
    assert.equal(await sider('Bo'), 'betaling,fremmoede,holdkamp,holdleder');
    const bo = await minside('bo@example.dk');
    const t = await aabn(bo);
    ok(await som(t)('/api/traening'));
    ok(await saet('Bo', { rolle: 'traener', til: false }));
    assert.equal((await som(t)('/api/traening')).status, 403, 'lukket med det samme');
    ok(await som(t)('/api/betaling'));
    ok(await saet('Bo', { rolle: 'holdleder', til: false }));
    ok(await saet('Bo', { side: 'betaling', til: false }));
    // Den sidste side: ingen adgang og ingen knap, men brugeren er der, hvis det var en fejl
    assert.deepEqual([await sider('Bo'), (await paaListen()).roller, (await paaListen()).bruger.adgang], ['', [], false]);
    assert.equal(ok(await som(bo)('/api/minside')).klubsider, false);
    ok(await saet('Bo', { rolle: 'holdleder', til: true }));
    assert.equal(ok(await som(bo)('/api/minside')).klubsider, true);
    // Bestyrelse og frivillig åbner intet
    ok(await saet('Bo', { rolle: 'bestyrelse', til: true }));
    ok(await saet('Bo', { rolle: 'frivillig', til: true }));
    assert.equal(await sider('Bo'), 'holdkamp,holdleder');
});

test('en opgave fra før giver intet, før klubben trykker; og en opgave uden mail gemmes uden adgang', async () => {
    await medlem('Per', { mail: '', roller: ['holdleder'] });
    assert.equal(await bruger('Per'), undefined);
    assert.equal(ok(await saet('Per', { rolle: 'traener', til: true })).mangler.slags, 'mail');
    assert.equal(await bruger('Per'), undefined);
    assert.equal((await saet('Per', { opgaver: true, mail: 'ikke en mail' })).status, 400);
    assert.equal(ok(await saet('Per', { opgaver: true, mail: 'per@example.dk' })).mangler, null);
    assert.equal(await sider('Per'), 'fremmoede,holdkamp,holdleder');
    const per = ok(await som()('/api/medlemmer')).medlemmer.find(m => m.id === M.Per);
    assert.deepEqual([per.mail, per.roller.slice().sort()], ['per@example.dk', ['holdleder', 'traener']]);
    // En mail, der står i forvejen, ændres ikke herfra
    ok(await saet('Per', { opgaver: true, mail: 'en-anden@example.dk' }));
    assert.equal(ok(await som()('/api/medlemmer')).medlemmer.find(m => m.id === M.Per).mail, 'per@example.dk');
    // Opgaver alene (den, der ikke har siden Brugere) rører ikke adgangen
    ok(await som()(`/api/medlemmer/${M.Per}/roller`, 'PUT', { roller: ['frivillig'] }));
    assert.equal(await sider('Per'), 'fremmoede,holdkamp,holdleder');
    // Udmeldt: der kan fjernes, ikke gives
    ok(await som()(`/api/medlemmer/${M.Per}/udmeld`, 'POST', { udmeldt: true }));
    assert.equal((await saet('Per', { side: 'betaling', til: true })).status, 409);
    ok(await saet('Per', { side: 'fremmoede', til: false }));
    assert.equal(await sider('Per'), 'holdkamp,holdleder');
});

test('en bruger med alle sider ændres ikke fra medlemmet, og en delt mail gemmer intet, før der er svaret', async () => {
    ok(await saet('Eva', { rolle: 'holdleder', til: true }));   // koblet til en bruger med alle sider
    assert.equal((await bruger('Eva')).page_permissions, null);
    ok(await saet('Eva', { rolle: 'holdleder', til: false }));
    assert.equal((await bruger('Eva')).page_permissions, null);
    assert.equal((await saet('Eva', { side: 'holdkamp', til: false })).status, 409);
    await medlem('Ole', { mail: 'delt@example.dk' });
    await medlem('Lis', { mail: 'delt@example.dk' });
    const r = await saet('Ole', { rolle: 'traener', til: true });
    assert.deepEqual([r.status, r.body.delesMed], [409, ['Lis Prøve']]);
    assert.deepEqual(ok(await som()('/api/medlemmer')).medlemmer.find(m => m.id === M.Ole).roller, []);
    ok(await saet('Ole', { rolle: 'traener', til: true, egenMail: true }));
    assert.equal(await sider('Ole'), 'fremmoede');
    // Den anden kan ikke få en bruger på samme mail
    assert.equal(ok(await saet('Lis', { rolle: 'traener', til: true, egenMail: true })).mangler.slags, 'bruger');
});
