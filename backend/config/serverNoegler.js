/**
 * Serverens nøgler, som super-admin selv udfylder (siden "Login og mail"):
 * login med Google og Microsoft, mail via SMTP og SMS via Brevo. Fælles for hele serveren.
 *
 * Gemmes i master-databasen (tabellen indstillinger). Hemmelige værdier
 * (client secret, SMTP-adgangskode, API-nøgle) er krypteret (config/hemmelig.js) — også i
 * backuppen — og sendes aldrig tilbage til browseren. De læses ind ved start og
 * gælder straks, når de gemmes: ingen deploy.
 *
 * Står en gruppe i serverens .env, går den forud og kan ikke ændres her (som
 * YouTube-klienten, config/youtubeKlient.js). Det, serveren skal bruge for at
 * starte (databasen, JWT_SECRET), bliver i .env.
 */
const { krypter, dekrypter } = require('./hemmelig');

// gruppe → felter. `env` er feltet, der afgør, om gruppen står i .env.
const GRUPPER = {
    google: { navn: 'Google', env: 'GOOGLE_CLIENT_ID', felter: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
    microsoft: { navn: 'Microsoft', env: 'MICROSOFT_CLIENT_ID', felter: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'] },
    mail: { navn: 'Mail', env: 'SMTP_HOST', felter: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_FROM_KODER', 'MAIL_FROM_NYHEDER', 'MAIL_SVAR_TIL', 'MAIL_DAGLOFT'] },
    sms: { navn: 'SMS', env: 'SMS_API_KEY', felter: ['SMS_API_KEY', 'SMS_AFSENDER'] },
    // Deploy fra telefonen (config/fjernDeploy.js). Udløbet sætter serveren selv, når nøglen er prøvet
    server: { navn: 'Server', env: 'DEPLOY_NOEGLE', felter: ['DEPLOY_NOEGLE', 'DEPLOY_NOEGLE_UDLOEBER'] }
};
const enLinje = (v) => !/[\r\n\u0000]/.test(v);
const erAfsender = (v) => (v.length <= 150 && enLinje(v) && /^(?:[^<>@]{1,100}<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/.test(v)) || 'Afsenderen skrives som Badmintonapp <noreply@badmintonapp.dk>';
const FELTER = {
    GOOGLE_CLIENT_ID: { kraevet: true, tjek: (v) => /^[A-Za-z0-9._-]{1,200}\.apps\.googleusercontent\.com$/.test(v) || 'Client ID ser forkert ud — det ender på .apps.googleusercontent.com' },
    GOOGLE_CLIENT_SECRET: { kraevet: true, hemmelig: true, tjek: (v) => /^\S{10,300}$/.test(v) || 'Client secret ser forkert ud — kopiér hele værdien' },
    MICROSOFT_CLIENT_ID: { kraevet: true, tjek: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) || 'Application (client) ID ser forkert ud — det er 36 tegn med bindestreger' },
    MICROSOFT_CLIENT_SECRET: { kraevet: true, hemmelig: true, tjek: (v) => /^\S{10,300}$/.test(v) || 'Client secret ser forkert ud — kopiér feltet Value, ikke Secret ID' },
    SMTP_HOST: { kraevet: true, tjek: (v) => /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(v) || 'Serveren skal være et navn som smtp-relay.brevo.com' },
    SMTP_PORT: { standard: '587', tjek: (v) => (/^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 65535) || 'Porten skal være et tal, typisk 587' },
    SMTP_USER: { tjek: (v) => (v.length <= 200 && enLinje(v)) || 'Brugernavnet er for langt' },
    SMTP_PASS: { hemmelig: true, tjek: (v) => (v.length <= 300 && enLinje(v)) || 'Adgangskoden er for lang' },
    MAIL_FROM: { tjek: erAfsender },
    // Mails med koder. Tom = samme afsender som resten (config/mail.js)
    MAIL_FROM_KODER: { tjek: erAfsender },
    // Nyhedsbreve fra klubberne. Tom = samme afsender som resten
    MAIL_FROM_NYHEDER: { tjek: erAfsender },
    // Udbyderens loft over mails pr. dag (config/mailLoft.js). 0 = intet loft
    MAIL_DAGLOFT: { standard: '300', tjek: (v) => /^\d{1,6}$/.test(v) || 'Mails pr. dag skal være et tal (0 = intet loft)' },
    // Svaradresse på mails, der ikke har deres egen (config/mail.js)
    MAIL_SVAR_TIL: { tjek: (v) => (v.length <= 150 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(v)) || 'Svaradressen skal være én mailadresse, fx info@badmintonapp.dk' },
    SMS_API_KEY: { kraevet: true, hemmelig: true, tjek: (v) => !/^xsmtpsib-/.test(v) ? (/^\S{20,300}$/.test(v) || 'API-nøglen ser forkert ud — kopiér hele værdien') : 'Det er SMTP-nøglen til mail. SMS bruger en API-nøgle, som begynder med xkeysib-' },
    // Telenettets regel: højst 11 tegn. Kun bogstaver og tal, og mindst ét bogstav.
    SMS_AFSENDER: { kraevet: true, tjek: (v) => /^(?=.*[A-Za-z])[A-Za-z0-9]{3,11}$/.test(v) || 'Afsenderen skal være 3-11 tegn: kun bogstaver (a-z) og tal, uden mellemrum' },
    DEPLOY_NOEGLE: { kraevet: true, hemmelig: true, trim: true, tjek: (v) => /^github_pat_[A-Za-z0-9_]{20,300}$/.test(v) || 'Nøglen ser forkert ud — den begynder med github_pat_' },
    DEPLOY_NOEGLE_UDLOEBER: { tjek: (v) => Number.isFinite(Date.parse(v)) || 'Ugyldig dato' }
};
const NOEGLE = (felt) => 'srv_' + felt.toLowerCase();
const gruppeFor = (felt) => Object.keys(GRUPPER).find(g => GRUPPER[g].felter.includes(felt));

let _gemt = {};        // felt → { vaerdi, opdateret, ulaeselig }
const iEnv = (gruppe) => !!String(process.env[GRUPPER[gruppe].env] || '').trim();

// Værdien, serveren skal bruge lige nu
function hent(felt) {
    const g = gruppeFor(felt);
    if (!g) return '';
    if (iEnv(g)) return String(process.env[felt] || '').trim();
    const r = _gemt[felt];
    return (r && r.vaerdi) || FELTER[felt].standard || '';
}

/**
 * Tjekker et sæt nye værdier til en gruppe mod det, der er gemt.
 * Et tomt hemmeligt felt betyder "behold det gemte". Ren funktion.
 * → { vaerdier } (alt, der skal stå efter gem) eller { error }.
 */
function forbered(gruppe, ind, gemt = _gemt) {
    const g = Object.prototype.hasOwnProperty.call(GRUPPER, gruppe) ? GRUPPER[gruppe] : null;
    if (!g) return { error: 'Ukendt gruppe' };
    const vaerdier = {};
    for (const felt of g.felter) {
        const f = FELTER[felt];
        let v = ind && typeof ind[felt] === 'string' ? ind[felt] : '';
        v = f.hemmelig && !f.trim ? v : v.trim();
        if (!v && f.hemmelig && gemt[felt] && gemt[felt].vaerdi) v = gemt[felt].vaerdi;
        if (!v) {
            if (f.kraevet) return { error: 'Udfyld alle felterne' };
            continue;
        }
        const ok = f.tjek(v);
        if (ok !== true) return { error: ok };
        vaerdier[felt] = v;
    }
    if (gruppe === 'mail' && vaerdier.SMTP_USER && !vaerdier.SMTP_PASS) return { error: 'Skriv adgangskoden (SMTP-nøglen) til brugernavnet' };
    return { vaerdier };
}

// Det, super-admin må se: aldrig en hemmelig værdi — kun om den er gemt
function status() {
    const ud = {};
    for (const [gruppe, g] of Object.entries(GRUPPER)) {
        const env = iEnv(gruppe);
        const felter = {};
        let opdateret = null, ulaeselig = false;
        for (const felt of g.felter) {
            const r = _gemt[felt];
            const vaerdi = env ? String(process.env[felt] || '').trim() : (r && r.vaerdi) || '';
            felter[felt] = FELTER[felt].hemmelig ? { gemt: !!vaerdi } : { vaerdi };
            if (!env && r) {
                if (r.ulaeselig) ulaeselig = true;
                if (r.opdateret && (!opdateret || r.opdateret > opdateret)) opdateret = r.opdateret;
            }
        }
        const sat = g.felter.filter(f => FELTER[f].kraevet).every(f => !!hent(f));
        ud[gruppe] = { kilde: env ? 'env' : (sat ? 'admin' : null), felter, opdateret, ulaeselig };
    }
    return ud;
}

const db = () => require('./masterDatabase');

async function indlaes() {
    const raekker = await db().query("SELECT noegle, vaerdi, opdateret FROM indstillinger WHERE noegle LIKE 'srv\\_%'");
    const ny = {};
    for (const felt of Object.keys(FELTER)) {
        const r = raekker.find(x => x.noegle === NOEGLE(felt));
        if (!r) continue;
        const vaerdi = FELTER[felt].hemmelig ? dekrypter(r.vaerdi) : r.vaerdi;
        ny[felt] = { vaerdi: vaerdi || '', opdateret: r.opdateret, ulaeselig: FELTER[felt].hemmelig && vaerdi === null };
    }
    _gemt = ny;
    return status();
}

async function gem(gruppe, vaerdier) {
    for (const felt of GRUPPER[gruppe].felter) {
        const v = vaerdier[felt];
        if (!v) {
            await db().query('DELETE FROM indstillinger WHERE noegle = ?', [NOEGLE(felt)]);
            continue;
        }
        await db().query('INSERT INTO indstillinger (noegle, vaerdi) VALUES (?, ?) ON DUPLICATE KEY UPDATE vaerdi = VALUES(vaerdi)',
            [NOEGLE(felt), FELTER[felt].hemmelig ? krypter(v) : v]);
    }
    return indlaes();
}

async function fjern(gruppe) {
    for (const felt of GRUPPER[gruppe].felter) await db().query('DELETE FROM indstillinger WHERE noegle = ?', [NOEGLE(felt)]);
    return indlaes();
}

// Kun til tests
const _saet = (gemt) => { _gemt = gemt; };

module.exports = { GRUPPER, FELTER, hent, forbered, status, indlaes, gem, fjern, iEnv, _saet };
