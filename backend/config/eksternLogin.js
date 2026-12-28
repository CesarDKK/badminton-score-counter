/**
 * Login med en konto hos en ekstern udbyder (OpenID Connect): Google og Microsoft.
 * En ny udbyder er en ny linje i UDBYDERE og en ny rute i server.js; resten er fælles.
 *
 * Turen:
 *   1. Klubbens side beder om en adresse (POST /api/<udbyder>/start). Serveren
 *      lægger et tilfældigt tal i en cookie og et aftryk af det i `state`.
 *   2. Udbyderen sender browseren tilbage til ÉN fast adresse
 *      (https://app.<domæne>/api/<udbyder>/retur) — udbyderne tillader ikke en
 *      adresse pr. klub. Den læser klubben i den underskrevne `state` og sender
 *      videre til klubbens egen adresse.
 *   3. Klubbens adresse (GET /api/<udbyder>/tilbage) tjekker cookien mod `state`,
 *      bytter koden til et id-token hos udbyderen og logger ind.
 *
 * Kun rene funktioner og kaldet til udbyderen her; ruterne er routes/eksternLogin.js.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const UDBYDERE = {
    google: {
        navn: 'Google',
        auth: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        udstedere: ['https://accounts.google.com', 'accounts.google.com'],
        scope: 'openid email',
        // Google siger selv, om mailen er bekræftet
        bekraeftet: (c) => c.email_verified === true || c.email_verified === 'true'
    },
    // Kun private Microsoft-konti (Outlook, Hotmail, Live): /consumers og den faste
    // lejer for dem. En arbejds- eller skolekonto kan have en hvilken som helst mail
    // stående, så dem tager vi ikke.
    microsoft: {
        navn: 'Microsoft',
        auth: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
        token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
        udstedere: ['https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0'],
        scope: 'openid email',
        // xms_edov = Microsoft står inde for mailen. Feltet skal slås til under Token
        // configuration (docs/login-google-microsoft.md); mangler det, afvises mailen.
        bekraeftet: (c) => c.tid === '9188040d-6c67-4c5b-b112-36a304b66dad' && (c.xms_edov === true || c.xms_edov === 'true' || c.xms_edov === 1)
    }
};

const STATE_MINUTTER = 10;
const TIL = ['minside', 'admin', 'kobl'];
const TIMEOUT_MS = 10000;

const serverNoegler = require('./serverNoegler');

// Client ID og secret: fra .env eller fra super-admin (config/serverNoegler.js).
// RETUR, AUTH_URL og TOKEN_URL findes kun i .env og kun til test.
const NOEGLER = ['CLIENT_ID', 'CLIENT_SECRET'];
const env = (u, navn) => (NOEGLER.includes(navn)
    ? serverNoegler.hent(`${u.toUpperCase()}_${navn}`)
    : String(process.env[`${u.toUpperCase()}_${navn}`] || '').trim());
const findes = (u) => Object.prototype.hasOwnProperty.call(UDBYDERE, u);
// Uden nøgler (i .env eller super-admin) findes knappen ikke, og ruterne svarer 404
const opsat = (u) => findes(u) && !!env(u, 'CLIENT_ID') && !!env(u, 'CLIENT_SECRET');

// Den ene faste adresse, der står hos udbyderen. <UDBYDER>_RETUR bruges kun i test.
function returAdresse(u) {
    return env(u, 'RETUR') || `https://app.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/api/${u}/retur`;
}
// Klubbens adresse — samme skema som retur-adressen (https, undtagen i test)
function klubAdresse(u, klub, sti) {
    const skema = returAdresse(u).startsWith('http://') ? 'http' : 'https';
    return `${skema}://${klub}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}${sti}`;
}
const sikkerCookie = (u) => !returAdresse(u).startsWith('http://');

const aftryk = (tekst) => crypto.createHash('sha256').update(String(tekst)).digest('hex');
const nytTal = () => crypto.randomBytes(24).toString('hex');
const KLUB = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// state: underskrevet, 10 minutter. h = aftryk af tallet i browserens cookie, så
// en state, der er lavet i én browser, ikke kan bruges i en anden.
function lavState(u, { klub, til, tal, brugerId }) {
    if (!findes(u) || !KLUB.test(String(klub || '')) || !TIL.includes(til) || !tal) throw new Error('Ugyldig state');
    return jwt.sign({ u, k: klub, til, h: aftryk('state:' + tal), ...(til === 'kobl' ? { b: Number(brugerId) } : {}) },
        process.env.JWT_SECRET, { expiresIn: `${STATE_MINUTTER}m`, audience: 'ekstern-login' });
}
function laesState(u, state) {
    try {
        const s = jwt.verify(String(state || ''), process.env.JWT_SECRET, { audience: 'ekstern-login' });
        if (s.u !== u || !KLUB.test(String(s.k || '')) || !TIL.includes(s.til) || typeof s.h !== 'string') return null;
        if (s.til === 'kobl' && !Number.isInteger(s.b)) return null;
        return s;
    } catch {
        return null;
    }
}
const sammeTal = (state, tal) => !!state && !!tal && crypto.timingSafeEqual(Buffer.from(state.h), Buffer.from(aftryk('state:' + tal)));
// nonce i id-tokenet: endnu et aftryk af samme tal
const nonce = (tal) => aftryk('nonce:' + tal);

function loginUrl(u, state, tal) {
    const p = new URLSearchParams({
        client_id: env(u, 'CLIENT_ID'), redirect_uri: returAdresse(u), response_type: 'code',
        scope: UDBYDERE[u].scope, state, nonce: nonce(tal), prompt: 'select_account'
    });
    return `${env(u, 'AUTH_URL') || UDBYDERE[u].auth}?${p}`;
}

/**
 * Tjekker et id-token, der er hentet direkte hos udbyderen over TLS (så
 * underskriften ikke skal efterprøves — det er udbyderens eget svar til os).
 * Giver { sub, mail } eller kaster med .kode: 'ikke-bekraeftet' | 'fejl'.
 * Mailen bruges kun, når udbyderen siger, at den er bekræftet.
 */
function tjekIdToken(u, idToken, tal, nu = Date.now()) {
    const fejl = (kode) => Object.assign(new Error('Id-token afvist: ' + kode), { kode });
    let c;
    try {
        c = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    } catch {
        throw fejl('fejl');
    }
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (!c || !UDBYDERE[u].udstedere.includes(c.iss) || aud.length !== 1 || aud[0] !== env(u, 'CLIENT_ID')) throw fejl('fejl');
    if (!Number.isFinite(c.exp) || c.exp * 1000 < nu - 60000) throw fejl('fejl');
    if (c.nonce !== nonce(tal)) throw fejl('fejl');
    if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw fejl('fejl');
    const mail = typeof c.email === 'string' ? c.email.trim().toLowerCase() : '';
    if (!UDBYDERE[u].bekraeftet(c)) throw fejl('ikke-bekraeftet');
    if (!mail || mail.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw fejl('ikke-bekraeftet');
    return { sub: c.sub, mail };
}

// Bytter koden fra udbyderen til et id-token
async function hentIdToken(u, kode) {
    const r = await fetch(env(u, 'TOKEN_URL') || UDBYDERE[u].token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            code: String(kode), client_id: env(u, 'CLIENT_ID'), client_secret: env(u, 'CLIENT_SECRET'),
            redirect_uri: returAdresse(u), grant_type: 'authorization_code'
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const svar = await r.json().catch(() => ({}));
    if (!r.ok || !svar.id_token) throw Object.assign(new Error(`Udbyderen afviste koden (${r.status})`), { kode: 'fejl' });
    return svar.id_token;
}

module.exports = {
    UDBYDERE, STATE_MINUTTER, findes, opsat, returAdresse, klubAdresse, sikkerCookie,
    nytTal, lavState, laesState, sammeTal, nonce, loginUrl, tjekIdToken, hentIdToken
};
