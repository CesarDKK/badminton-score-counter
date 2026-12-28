// Login med Google og Microsoft (config/eksternLogin.js): state, cookie-binding og id-token
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'unit-opdigtet-hemmelighed-0123456789abcdef';
process.env.APP_DOMAIN = 'badmintonapp.dk';
process.env.GOOGLE_CLIENT_ID = 'g-klient';
process.env.GOOGLE_CLIENT_SECRET = 'g-hemmelig';
process.env.MICROSOFT_CLIENT_ID = 'm-klient';
process.env.MICROSOFT_CLIENT_SECRET = '';
const el = require('../../config/eksternLogin');

const MS_LEJER = '9188040d-6c67-4c5b-b112-36a304b66dad';
const token = (c) => `x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y`;
const NU = Date.parse('2026-12-28T12:00:00Z');
const google = (tal, mere = {}) => token({ iss: 'https://accounts.google.com', aud: 'g-klient', exp: NU / 1000 + 600, nonce: el.nonce(tal),
    sub: '1234567890', email: 'Mette@Example.dk', email_verified: true, ...mere });

test('kun udbydere med både id og hemmelighed er sat op', () => {
    assert.equal(el.opsat('google'), true);
    assert.equal(el.opsat('microsoft'), false);
    assert.equal(el.opsat('facebook'), false);
    assert.equal(el.opsat('constructor'), false);
});

test('én fast adresse hos udbyderen, og klubbens adresse med https', () => {
    assert.equal(el.returAdresse('google'), 'https://app.badmintonapp.dk/api/google/retur');
    assert.equal(el.klubAdresse('google', 'lyngby', '/api/google/tilbage?x=1'), 'https://lyngby.badmintonapp.dk/api/google/tilbage?x=1');
    assert.equal(el.sikkerCookie('google'), true);
    const url = new URL(el.loginUrl('google', 'STATE', 'tal'));
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://app.badmintonapp.dk/api/google/retur');
    assert.equal(url.searchParams.get('scope'), 'openid email');
    assert.equal(url.searchParams.get('nonce'), el.nonce('tal'));
    assert.match(new URL(el.loginUrl('microsoft', 'S', 't')).pathname, /^\/consumers\//);
});

test('state: underskrevet, bundet til udbyder, klub og browserens tal', () => {
    const tal = el.nytTal();
    const state = el.lavState('google', { klub: 'lyngby', til: 'minside', tal });
    const s = el.laesState('google', state);
    assert.equal(s.k, 'lyngby');
    assert.equal(s.til, 'minside');
    assert.equal(el.sammeTal(s, tal), true);
    assert.equal(el.sammeTal(s, el.nytTal()), false);
    assert.equal(el.sammeTal(s, ''), false);
    // En state til Google gælder ikke hos Microsoft, og en rettet state afvises
    assert.equal(el.laesState('microsoft', state), null);
    assert.equal(el.laesState('google', state.slice(0, -3) + 'abc'), null);
    assert.equal(el.laesState('google', ''), null);
    assert.equal(el.laesState('google', undefined), null);
    // Et andet token underskrevet med samme hemmelighed (fx et login-token) er ikke en state
    const jwt = require('jsonwebtoken');
    assert.equal(el.laesState('google', jwt.sign({ u: 'google', k: 'lyngby', til: 'minside', h: 'x' }, process.env.JWT_SECRET)), null);
    // Klubnavnet ender i en adresse: kun et rigtigt subdomæne
    for (const klub of ['evil.dk/', 'a.b', '', 'x@y', '-a']) assert.throws(() => el.lavState('google', { klub, til: 'admin', tal }));
    assert.throws(() => el.lavState('google', { klub: 'lyngby', til: 'andet', tal }));
    assert.equal(el.laesState('google', el.lavState('google', { klub: 'lyngby', til: 'kobl', tal, brugerId: 7 })).b, 7);
});

test('id-token fra Google: kun vores klient, vores nonce og en bekræftet mail', () => {
    const tal = 'tal-1';
    assert.deepEqual(el.tjekIdToken('google', google(tal), tal, NU), { sub: '1234567890', mail: 'mette@example.dk' });
    const afvist = (mere, kode, t = tal) => assert.throws(() => el.tjekIdToken('google', google(tal, mere), t, NU), (e) => e.kode === kode);
    afvist({ email_verified: false }, 'ikke-bekraeftet');
    afvist({ email_verified: undefined }, 'ikke-bekraeftet');
    afvist({ email: '' }, 'ikke-bekraeftet');
    afvist({ aud: 'en-anden-klient' }, 'fejl');
    afvist({ aud: ['g-klient', 'en-anden'] }, 'fejl');
    afvist({ iss: 'https://evil.example' }, 'fejl');
    afvist({ exp: NU / 1000 - 3600 }, 'fejl');
    afvist({ sub: '' }, 'fejl');
    afvist({}, 'fejl', 'et-andet-tal');
    assert.throws(() => el.tjekIdToken('google', 'ikke-et-token', tal, NU), (e) => e.kode === 'fejl');
});

test('id-token fra Microsoft: kun private konti, og kun når Microsoft står inde for mailen', () => {
    process.env.MICROSOFT_CLIENT_SECRET = 'm-hemmelig';
    const tal = 'tal-2';
    const ms = (mere = {}) => token({ iss: `https://login.microsoftonline.com/${MS_LEJER}/v2.0`, tid: MS_LEJER, aud: 'm-klient', exp: NU / 1000 + 600,
        nonce: el.nonce(tal), sub: 'AAAA-bbbb', email: 'ole@outlook.dk', xms_edov: true, ...mere });
    assert.deepEqual(el.tjekIdToken('microsoft', ms(), tal, NU), { sub: 'AAAA-bbbb', mail: 'ole@outlook.dk' });
    const afvist = (mere, kode) => assert.throws(() => el.tjekIdToken('microsoft', ms(mere), tal, NU), (e) => e.kode === kode);
    afvist({ xms_edov: false }, 'ikke-bekraeftet');
    afvist({ xms_edov: undefined }, 'ikke-bekraeftet');
    // En arbejds- eller skolekonto (en anden lejer) tages ikke
    afvist({ tid: '11111111-2222-3333-4444-555555555555' }, 'ikke-bekraeftet');
    afvist({ iss: 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0' }, 'fejl');
    // Et Google-token duer ikke hos Microsoft
    assert.throws(() => el.tjekIdToken('microsoft', google(tal), tal, NU), (e) => e.kode === 'fejl');
});
