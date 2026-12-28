/**
 * Login med Google og Microsoft gennem databasen (routes/eksternLogin.js).
 * Udbyderen er en lille efterligning på TEST_PORT-3 (se koer.js): den svarer med
 * det id-token, testen har lagt klar. Det vigtigste er grænserne:
 *   - Min side: man får kun familier på en mail, udbyderen har bekræftet.
 *   - Klubbens admin: kun en konto, brugeren selv har koblet på — aldrig mailen alene.
 *   - Turen kan ikke flyttes til en anden klub eller en anden browser.
 * Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

const PORT = Number(process.env.TEST_PORT || 3999);
const MS_LEJER = '9188040d-6c67-4c5b-b112-36a304b66dad';
let K, L, sa, udbyder, naeste = null, bytninger = [];
after(async () => { await new Promise(r => udbyder.close(r)); await require('../../config/tenantPools').closeAll(); });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ms = (klub, token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: klub.host, token, body });
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const idToken = (c) => `x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y`;

const KONTO = {
    google: (mere) => ({ iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, email_verified: true, ...mere }),
    microsoft: (mere) => ({ iss: `https://login.microsoftonline.com/${MS_LEJER}/v2.0`, tid: MS_LEJER, aud: process.env.MICROSOFT_CLIENT_ID, xms_edov: true, ...mere })
};

// Første halvdel: klubbens side beder om adressen hos udbyderen
async function start(klub, u, til, token) {
    const r = await kald(`/api/${u}/start`, { method: 'POST', host: klub.host, body: { til }, token });
    if (r.status !== 200) return r;
    const url = new URL(r.body.url);
    return { status: 200, url, state: url.searchParams.get('state'), nonce: url.searchParams.get('nonce'),
        cookie: String(r.headers['set-cookie'][0]).split(';')[0], raaCookie: String(r.headers['set-cookie'][0]) };
}
// Anden halvdel: udbyderen sender tilbage til app.<domæne>, som sender videre til klubben
async function hjem(klub, u, s, konto, { cookie = s.cookie, host = klub.host } = {}) {
    naeste = konto ? idToken(KONTO[u]({ exp: Date.now() / 1000 + 600, nonce: s.nonce, ...konto })) : null;
    const retur = await kald(`/api/${u}/retur?code=kode-123&state=${encodeURIComponent(s.state)}`, { host: 'app.test.local' });
    assert.equal(retur.status, 302);
    const videre = new URL(retur.headers.location);
    const r = await kald(videre.pathname + videre.search, { host, ekstra: cookie ? { Cookie: cookie } : {} });
    return { retur: videre, status: r.status, sted: r.headers.location || '', cookie: String((r.headers['set-cookie'] || [''])[0]) };
}
const tur = async (klub, u, til, konto, valg = {}) => hjem(klub, u, await start(klub, u, til, valg.token), konto, valg);
const tokenFra = (sted, u) => (new RegExp(`#${u}=([A-Za-z0-9._-]+)$`).exec(sted) || [])[1];

before(async () => {
    udbyder = http.createServer((req, res) => {
        let krop = '';
        req.on('data', (d) => { krop += d; });
        req.on('end', () => {
            bytninger.push({ sti: req.url, form: Object.fromEntries(new URLSearchParams(krop)) });
            res.writeHead(naeste ? 200 : 400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(naeste ? { id_token: naeste, access_token: 'bruges-ikke' } : { error: 'invalid_grant' }));
        });
    });
    await new Promise(r => udbyder.listen(PORT - 3, '127.0.0.1', r));
    K = await opretKlub('ekstern', 'Eksternklubben');
    L = await opretKlub('ekstern2', 'Naboklubben');
    sa = await superToken();
    ok(await kontakt(K, ['minside']));
    ok(await kontakt(L, ['minside']));
    // Familien Holm: klubben har Mettes mail stående
    ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03',
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette@example.dk', telefon: '20 11 22 33' }] } }));
});

test('knapperne findes kun på en klubs adresse, og starten giver udbyderens adresse', async () => {
    assert.deepEqual(ok(await kald('/api/mode', { host: K.host })).eksternLogin, ['google', 'microsoft']);
    assert.deepEqual(ok(await kald('/api/mode', { host: 'app.test.local' })).eksternLogin, []);
    assert.equal((await kald('/api/google/start', { method: 'POST', host: 'app.test.local', body: { til: 'minside' } })).status, 404);
    assert.equal((await kald('/api/google/start', { method: 'POST', host: K.host, body: { til: 'andet' } })).status, 400);
    assert.equal((await kald('/api/facebook/start', { method: 'POST', host: K.host, body: { til: 'minside' } })).status, 404);

    const s = await start(K, 'google', 'minside');
    assert.equal(s.url.origin + s.url.pathname, `http://127.0.0.1:${PORT - 3}/google/auth`);
    assert.equal(s.url.searchParams.get('redirect_uri'), 'http://app.test.local/api/google/retur');
    assert.equal(s.url.searchParams.get('client_id'), process.env.GOOGLE_CLIENT_ID);
    assert.match(s.raaCookie, /HttpOnly; SameSite=Lax/);
    assert.match(s.raaCookie, /Path=\/api\/google/);
    // Hemmeligheden står aldrig i adressen
    assert.ok(!s.url.href.includes(process.env.GOOGLE_CLIENT_SECRET));
});

let metteToken;
test('Min side: en bekræftet mail hos Google giver de familier, klubben har mailen på', async () => {
    bytninger = [];
    const r = await tur(K, 'google', 'minside', { sub: 'g-mette', email: 'Mette@Example.dk' });
    assert.equal(r.retur.host, K.host);
    assert.equal(r.status, 302);
    metteToken = tokenFra(r.sted, 'google');
    assert.ok(metteToken, r.sted);
    assert.match(r.sted, /^\/minside\.html#google=/);
    assert.match(r.cookie, /Max-Age=0/);
    // Koden byttes hos udbyderen med hemmeligheden og den faste adresse
    assert.equal(bytninger.length, 1);
    assert.equal(bytninger[0].form.code, 'kode-123');
    assert.equal(bytninger[0].form.client_secret, process.env.GOOGLE_CLIENT_SECRET);
    assert.equal(bytninger[0].form.redirect_uri, 'http://app.test.local/api/google/retur');

    const side = ok(await ms(K, metteToken)('/'));
    assert.deepEqual(side.familier.map(f => f.navn), ['Familien Holm']);
    assert.equal(side.mig.mail, 'mette@example.dk');
    assert.equal(side.mig.navn, 'Mette Holm');
    // Tokenet gælder kun i denne klub
    assert.equal((await ms(L, metteToken)('/')).status, 401);
});

test('Min side: næste gang kendes kontoen på sit id, også hvis mailen hos Google er skiftet', async () => {
    const r = await tur(K, 'google', 'minside', { sub: 'g-mette', email: 'ny-adresse@example.dk' });
    const side = ok(await ms(K, tokenFra(r.sted, 'google'))('/'));
    assert.equal(side.mig.mail, 'mette@example.dk');
    assert.deepEqual(side.familier.map(f => f.navn), ['Familien Holm']);
    const [{ n }] = await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_logins');
    assert.equal(Number(n), 1);
});

test('Min side: en fremmed konto får et tomt login og ser ingen familie', async () => {
    const r = await tur(K, 'google', 'minside', { sub: 'g-fremmed', email: 'fremmed@example.dk' });
    const side = ok(await ms(K, tokenFra(r.sted, 'google'))('/'));
    assert.deepEqual(side.familier, []);
    assert.deepEqual(side.medlemmer, []);
});

test('Min side: en mail, udbyderen ikke har bekræftet, giver intet login', async () => {
    for (const [u, konto] of [
        ['google', { sub: 'g-snyd', email: 'mette@example.dk', email_verified: false }],
        ['microsoft', { sub: 'm-snyd', email: 'mette@example.dk', xms_edov: false }],
        ['microsoft', { sub: 'm-snyd2', email: 'mette@example.dk', xms_edov: undefined }],
        ['microsoft', { sub: 'm-arbejde', email: 'mette@example.dk', tid: '11111111-2222-3333-4444-555555555555' }],
    ]) {
        const r = await tur(K, u, 'minside', konto);
        assert.equal(r.sted, '/minside.html#loginfejl=ikke-bekraeftet', `${u} ${JSON.stringify(konto)}`);
    }
    const r = await rodQuery(K.db, "SELECT sub FROM eksterne_logins WHERE sub LIKE '%snyd%' OR sub = 'm-arbejde'");
    assert.equal(r.length, 0);
});

test('Min side: Microsoft med en bekræftet mail rammer det samme login som Google', async () => {
    const r = await tur(K, 'microsoft', 'minside', { sub: 'm-mette', email: 'mette@example.dk' });
    const t = tokenFra(r.sted, 'microsoft');
    assert.ok(t, r.sted);
    assert.deepEqual(ok(await ms(K, t)('/')).familier.map(f => f.navn), ['Familien Holm']);
    const koblet = await rodQuery(K.db, "SELECT udbyder FROM eksterne_logins WHERE slags = 'medlem' AND mail = 'mette@example.dk' ORDER BY udbyder");
    assert.deepEqual(koblet.map(x => x.udbyder), ['google', 'microsoft']);
});

test('turen kan ikke flyttes: anden browser, anden klub, anden udbyder, rettet state', async () => {
    const konto = { sub: 'g-mette', email: 'mette@example.dk' };
    // Uden cookien fra den browser, der startede (fx et link sendt til en anden)
    let s = await start(K, 'google', 'minside');
    assert.equal((await hjem(K, 'google', s, konto, { cookie: '' })).sted, '/minside.html#loginfejl=udloebet');
    // Med en cookie fra en anden start
    const anden = await start(K, 'google', 'minside');
    s = await start(K, 'google', 'minside');
    assert.equal((await hjem(K, 'google', s, konto, { cookie: anden.cookie })).sted, '/minside.html#loginfejl=udloebet');
    // En state fra klub K brugt på klub L's adresse
    s = await start(K, 'google', 'minside');
    assert.equal((await hjem(K, 'google', s, konto, { host: L.host })).sted, '/minside.html#loginfejl=udloebet');
    // En state til Google afleveret hos Microsoft
    s = await start(K, 'google', 'minside');
    assert.equal((await kald(`/api/microsoft/retur?code=x&state=${encodeURIComponent(s.state)}`, { host: 'app.test.local' })).status, 400);
    // Rettet state: app.-adressen sender ingen steder hen
    const r = await kald(`/api/google/retur?code=x&state=${encodeURIComponent(s.state.slice(0, -4) + 'abcd')}`, { host: 'app.test.local' });
    assert.equal(r.status, 400);
    assert.equal(r.headers.location, undefined);
    // Et id-token med en anden nonce (genbrugt fra en anden tur)
    s = await start(K, 'google', 'minside');
    assert.equal((await hjem(K, 'google', { ...s, nonce: 'en-anden-nonce' }, konto)).sted, '/minside.html#loginfejl=fejl');
    // Brugeren fortryder hos udbyderen, eller udbyderen afviser koden
    s = await start(K, 'google', 'minside');
    const fortrudt = await kald(`/api/google/retur?error=access_denied&state=${encodeURIComponent(s.state)}`, { host: 'app.test.local' });
    const v = new URL(fortrudt.headers.location);
    assert.equal((await kald(v.pathname + v.search, { host: K.host, ekstra: { Cookie: s.cookie } })).headers.location, '/minside.html#loginfejl=afbrudt');
    assert.equal((await tur(K, 'google', 'minside', null)).sted, '/minside.html#loginfejl=fejl');
});

let traenerToken;
test('klubbens admin: mailen alene giver aldrig adgang', async () => {
    // En bruger med mail og egen adgangskode
    const b = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'traener', email: 'traener@example.dk', pagePermissions: ['fremmoede'] }));
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: b.midlertidigKode } }));
    // Med midlertidig kode kan en konto ikke kobles på
    assert.equal((await start(K, 'google', 'kobl', l.token)).status, 401);
    traenerToken = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token,
        body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-traener' } })).token;

    // Google-kontoen har brugerens mail og er bekræftet — men er ikke koblet på
    const r = await tur(K, 'google', 'admin', { sub: 'g-traener', email: 'traener@example.dk' });
    assert.equal(r.sted, '/club-login.html#loginfejl=ikke-koblet');
    // At koble på kræver login
    assert.equal((await start(K, 'google', 'kobl')).status, 401);
    assert.equal((await start(K, 'google', 'kobl', metteToken)).status, 403);
});

test('klubbens admin: brugeren kobler selv sin konto på og kan så logge ind med den', async () => {
    assert.equal(ok(await som(K, traenerToken)('/api/google/kobling')).koblet, null);
    const r = await tur(K, 'google', 'kobl', { sub: 'g-traener', email: 'privat@example.dk' }, { token: traenerToken });
    assert.equal(r.sted, '/settings.html?konto=koblet#adgangskode');
    assert.equal(ok(await som(K, traenerToken)('/api/google/kobling')).koblet, 'privat@example.dk');
    assert.equal(ok(await som(K)('/api/google/kobling')).koblet, null);

    const ind = await tur(K, 'google', 'admin', { sub: 'g-traener', email: 'privat@example.dk' });
    const t = tokenFra(ind.sted, 'google');
    assert.ok(t, ind.sted);
    assert.match(ind.sted, /^\/club-login\.html#google=/);
    // Samme rettigheder som med adgangskoden: kun Fremmøde
    assert.equal((await som(K, t)('/api/club-admin/users')).status, 403);
    assert.equal((await som(K, t)('/api/google/kobling')).status, 200);
    // Kontoen gælder kun i den klub, den er koblet på i
    assert.equal((await tur(L, 'google', 'admin', { sub: 'g-traener', email: 'privat@example.dk' })).sted, '/club-login.html#loginfejl=ikke-koblet');
    // Samme konto kan ikke også kobles på en anden bruger
    assert.equal((await tur(K, 'google', 'kobl', { sub: 'g-traener', email: 'privat@example.dk' }, { token: K.adminToken })).sted,
        '/settings.html?konto=fejl-optaget#adgangskode');
    // En konto på Min side er ikke en konto til admin
    assert.equal((await tur(K, 'google', 'admin', { sub: 'g-mette', email: 'mette@example.dk' })).sted, '/club-login.html#loginfejl=ikke-koblet');
});

test('klubbens admin: fjernet kobling og slettet bruger lukker for kontoen', async () => {
    ok(await som(K, traenerToken)('/api/google/kobling', 'DELETE'));
    assert.equal((await tur(K, 'google', 'admin', { sub: 'g-traener', email: 'privat@example.dk' })).sted, '/club-login.html#loginfejl=ikke-koblet');
    // Koblet på igen, og så slettes brugeren
    await tur(K, 'google', 'kobl', { sub: 'g-traener', email: 'privat@example.dk' }, { token: traenerToken });
    const id = ok(await som(K)('/api/club-admin/users')).brugere.find(x => x.username === 'traener').id;
    ok(await som(K)(`/api/club-admin/users/${id}`, 'DELETE'));
    assert.equal((await tur(K, 'google', 'admin', { sub: 'g-traener', email: 'privat@example.dk' })).sted, '/club-login.html#loginfejl=ikke-koblet');
    assert.equal((await rodQuery(K.db, "SELECT id FROM eksterne_logins WHERE slags = 'bruger'")).length, 0);
});

test('uden Min side slået til kan der ikke startes et login til Min side', async () => {
    const M = await opretKlub('ekstern3', 'Uden Min side');
    assert.equal((await kald('/api/google/start', { method: 'POST', host: M.host, body: { til: 'minside' } })).status, 404);
    assert.equal((await start(M, 'google', 'admin')).status, 200);
});

// ---------------------------------------------------------------------------
// Super-admin: "Login og mail" (config/serverNoegler.js). I testene står nøglerne
// til Google og Microsoft i miljøet (koer.js), så dem kan super-admin ikke rette;
// mail er ikke sat op og kan gemmes herfra.
// ---------------------------------------------------------------------------
const noegler = (sti = '', method = 'GET', body) => kald('/api/super-admin/noegler' + sti, { method, host: ADMIN_HOST, token: sa, body });

test('super-admin: nøglerne kræver super-admin, og det, der står i .env, kan ikke rettes', async () => {
    assert.equal((await kald('/api/super-admin/noegler', { host: ADMIN_HOST })).status, 401);
    assert.equal((await kald('/api/super-admin/noegler', { host: ADMIN_HOST, token: K.adminToken })).status, 403);
    const s = ok(await noegler());
    assert.equal(s.google.kilde, 'env');
    assert.equal(s.mail.kilde, null);
    assert.equal(s.retur.google, 'http://app.test.local/api/google/retur');
    // Ingen hemmelig værdi i svaret — heller ikke dem fra miljøet
    assert.ok(!JSON.stringify(s).includes(process.env.GOOGLE_CLIENT_SECRET));
    assert.ok(!JSON.stringify(s).includes(process.env.MICROSOFT_CLIENT_SECRET));
    assert.equal((await noegler('/google', 'PUT', { GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-1234567890' })).status, 409);
    assert.equal((await noegler('/google', 'DELETE')).status, 409);
    assert.equal((await noegler('/andet', 'PUT', {})).status, 404);
});

test('super-admin: mail gemmes krypteret, vises ikke igen, og testmailen bruger opsætningen', async () => {
    assert.equal((await noegler('/mail', 'PUT', { SMTP_HOST: 'http://forkert' })).status, 400);
    assert.equal((await noegler('/mail', 'PUT', { SMTP_HOST: 'smtp.example.dk', SMTP_USER: 'bruger' })).status, 400);
    const KODE = 'smtp-noegle-opdigtet-98765';
    let s = ok(await noegler('/mail', 'PUT', { SMTP_HOST: 'smtp.example.dk', SMTP_PORT: '2525', SMTP_USER: 'bruger@example.dk', SMTP_PASS: KODE, MAIL_FROM: 'Testklubben <noreply@example.dk>' }));
    assert.equal(s.mail.kilde, 'admin');
    assert.deepEqual(s.mail.felter.SMTP_PASS, { gemt: true });
    assert.equal(s.mail.felter.SMTP_HOST.vaerdi, 'smtp.example.dk');
    assert.ok(!JSON.stringify(s).includes(KODE));
    assert.ok(!JSON.stringify(ok(await noegler())).includes(KODE));
    // I databasen står adgangskoden ikke i klar tekst
    const raekker = await rodQuery('badminton_master', "SELECT noegle, vaerdi FROM indstillinger WHERE noegle LIKE 'srv\\_%'");
    const pass = raekker.find(r => r.noegle === 'srv_smtp_pass');
    assert.match(pass.vaerdi, /^v1:/);
    assert.ok(!raekker.some(r => String(r.vaerdi).includes(KODE)));
    assert.equal(raekker.find(r => r.noegle === 'srv_smtp_host').vaerdi, 'smtp.example.dk');

    // Ret porten uden at skrive adgangskoden igen: den gemte beholdes
    s = ok(await noegler('/mail', 'PUT', { SMTP_HOST: 'smtp.example.dk', SMTP_PORT: '587', SMTP_USER: 'bruger@example.dk', SMTP_PASS: '', MAIL_FROM: 'Testklubben <noreply@example.dk>' }));
    assert.equal(s.mail.felter.SMTP_PORT.vaerdi, '587');
    assert.deepEqual(s.mail.felter.SMTP_PASS, { gemt: true });
    const [efter] = await rodQuery('badminton_master', "SELECT vaerdi FROM indstillinger WHERE noegle = 'srv_smtp_pass'");
    assert.equal(require('../../config/hemmelig').dekrypter(efter.vaerdi), KODE);

    // Testmailen: afsenderen fra opsætningen (i testene skrives mailen i en fil, se koer.js)
    assert.equal((await noegler('/mail/test', 'POST', { til: 'ikke en mail' })).status, 400);
    assert.equal((await noegler('/mail/test', 'POST', { til: 'a@b.dk\r\nBcc: x@y.dk' })).status, 400);
    ok(await noegler('/mail/test', 'POST', { til: 'jeg@example.dk' }));
    const sidste = require('node:fs').readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').map(l => JSON.parse(l)).pop();
    assert.equal(sidste.til, 'jeg@example.dk');
    assert.equal(sidste.fra, 'Testklubben <noreply@example.dk>');
    assert.match(sidste.emne, /Testmail/);

    // Egen afsender til koder: testmailen prøver begge
    ok(await noegler('/mail', 'PUT', { SMTP_HOST: 'smtp.example.dk', SMTP_USER: 'bruger@example.dk', SMTP_PASS: '', MAIL_FROM: 'Testklubben <noreply@example.dk>', MAIL_FROM_KODER: 'Testklubben <kode@example.dk>' }));
    assert.equal(ok(await noegler('/mail/test', 'POST', { til: 'jeg@example.dk' })).antal, 2);
    const to = require('node:fs').readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').slice(-2).map(l => JSON.parse(l).fra);
    assert.deepEqual(to, ['Testklubben <noreply@example.dk>', 'Testklubben <kode@example.dk>']);

    s = ok(await noegler('/mail', 'DELETE'));
    assert.equal(s.mail.kilde, null);
    assert.deepEqual(s.mail.felter.SMTP_PASS, { gemt: false });
    assert.equal((await rodQuery('badminton_master', "SELECT noegle FROM indstillinger WHERE noegle LIKE 'srv\\_%'")).length, 0);
});

test('super-admin: SMS er slukket, til nøglen er gemt; test-SMS går til Brevo med opsætningen', async () => {
    const faaet = [];
    let status = 201;
    const brevo = http.createServer((req, res) => {
        let krop = '';
        req.on('data', (d) => { krop += d; });
        req.on('end', () => {
            faaet.push({ noegle: req.headers['api-key'], ...JSON.parse(krop) });
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(status === 201 ? { messageId: 1 } : { code: 'not_enough_credits', message: 'Not enough credits' }));
        });
    });
    await new Promise(r => brevo.listen(PORT - 4, '127.0.0.1', r));
    try {
        const N = 'xkeysib-opdigtet-1234567890';
        assert.equal(ok(await noegler()).smsVirker, false);
        assert.equal((await noegler('/sms/test', 'POST', { til: '20112233' })).status, 502);
        assert.equal((await kald('/api/super-admin/noegler/sms/test', { method: 'POST', host: ADMIN_HOST, token: K.adminToken, body: { til: '20112233' } })).status, 403);
        assert.equal(faaet.length, 0);

        const s = ok(await noegler('/sms', 'PUT', { SMS_API_KEY: N, SMS_AFSENDER: 'Badminton' }));
        assert.equal(s.smsVirker, true);
        assert.deepEqual(s.sms.felter, { SMS_API_KEY: { gemt: true }, SMS_AFSENDER: { vaerdi: 'Badminton' } });
        const [r] = await rodQuery('badminton_master', "SELECT vaerdi FROM indstillinger WHERE noegle = 'srv_sms_api_key'");
        assert.match(r.vaerdi, /^v1:/);

        assert.equal((await noegler('/sms/test', 'POST', { til: '+46701122334' })).status, 400);
        ok(await noegler('/sms/test', 'POST', { til: '20 11 22 33' }));
        assert.equal(faaet.length, 1);
        assert.equal(faaet[0].noegle, N);
        assert.equal(faaet[0].recipient, '4520112233');
        assert.equal(faaet[0].sender, 'Badminton');
        assert.equal(faaet[0].type, 'transactional');

        status = 402;
        const fejl = await noegler('/sms/test', 'POST', { til: '20112233' });
        assert.equal(fejl.status, 502);
        assert.match(fejl.body.error, /Not enough credits/);
        assert.equal(ok(await noegler('/sms', 'DELETE')).smsVirker, false);
    } finally {
        await new Promise(r => brevo.close(r));
    }
});
