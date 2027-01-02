const { rateLimit } = require('express-rate-limit');

// Klientens rigtige IP-adresse — det, grænserne tæller på.
//
// Bag Cloudflare sætter Cloudflare selv CF-Connecting-IP. Uden Cloudflare (lokal
// installation) sætter vores egen nginx X-Real-IP til forbindelsens adresse og
// overskriver en medsendt værdi. X-Forwarded-For bruges IKKE: den første adresse
// i kæden skriver klienten selv, så med den kunne man få en ny tæller pr. forsøg
// ("X-Forwarded-For: <tilfældig>") eller slippe helt ("10.0.0.1" = lokalt net).
// (Den, der går uden om Cloudflare, kan stadig sætte CF-Connecting-IP selv —
// det lukkes i nginx/firewallen, ikke her.)
function klientIp(req) {
    const cf = req.headers['cf-connecting-ip'];
    if (cf) return String(cf).trim();
    const ip = req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || '';
    return String(ip).trim().replace('::ffff:', '');
}

// Adressen, grænserne tæller på (nr. 15): IPv4 som den er, IPv6 pr. /64.
// En almindelig internetforbindelse får et helt /64 (2^64 adresser) af sin
// udbyder, så med den fulde IPv6-adresse kunne én klient få en ny tæller pr.
// forsøg — grænsen var reelt ingen grænse. Ren funktion (tests/unit/pakke-l.test.js)
function ipNoegle(ip) {
    const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!s.includes(':')) return s;
    const v4 = /^(?:0{0,4}:){0,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s.replace(/^::/, '0:'));
    if (v4) return v4[1];
    const dele = s.split('::');
    if (dele.length > 2) return s;
    const grupper = (t) => (t ? t.split(':') : []);
    const hoved = grupper(dele[0]);
    const hale = dele.length === 2 ? grupper(dele[1]) : [];
    // En IPv4-hale (64:ff9b::1.2.3.4) fylder to grupper
    const sidste = hale.length ? hale : hoved;
    if (sidste.length && sidste[sidste.length - 1].includes('.')) sidste.splice(-1, 1, '0', '0');
    const mangler = 8 - hoved.length - hale.length;
    if (mangler < 0 || (dele.length === 1 && mangler !== 0)) return s;
    const alle = [...hoved, ...Array(dele.length === 2 ? mangler : 0).fill('0'), ...hale];
    if (alle.length !== 8 || !alle.every(g => /^[0-9a-f]{1,4}$/.test(g))) return s;
    return alle.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
}
const graenseIp = (req) => ipNoegle(klientIp(req));

// Lokale net (TV'er og tablets i en lokal installation) fritages — men kun når
// trafikken ikke kommer via Cloudflare. Bag Cloudflare er adressen altid klientens
// offentlige, og en "privat" CF-Connecting-IP er forfalsket.
function erLokaltNet(req) {
    if (req.headers['cf-connecting-ip']) return false;
    const ip = klientIp(req);
    if (ip === '127.0.0.1' || ip === '::1') return true;
    // RFC1918 private ranges: 10.x.x.x, 172.16-31.x.x, 192.168.x.x
    if (/^10\./.test(ip)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
    if (/^192\.168\./.test(ip)) return true;
    return false;
}

// Vi tæller selv på klientIp; express-rate-limit skal ikke advare om trust proxy / X-Forwarded-For
const FAELLES = { standardHeaders: true, legacyHeaders: false, validate: false };

// Hele minutter til grænsen nulstilles (tælleren starter ved første forsøg, så det
// er sjældent hele vinduet). null hvis kaldet ikke er talt (fx lokalt net).
function minutterTilNulstilling(req) {
    const reset = req.rateLimit && req.rateLimit.resetTime;
    if (!reset) return null;
    return Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 60000));
}
const minutter = (n) => (n === 1 ? '1 minut' : `${n} minutter`);

// Svaret, når grænsen er nået: hvor mange forsøg, og hvornår man kan prøve igen
function spaerret(req) {
    const m = minutterTilNulstilling(req);
    return { error: `Du har brugt alle ${req.rateLimit.limit} login-forsøg. Prøv igen om ${minutter(m || 1)}.` };
}

// Beskeden ved forkert brugernavn/adgangskode: advar, når der er få forsøg tilbage
function forkertLogin(req, tekst) {
    const rl = req.rateLimit;
    if (!rl) return tekst;
    if (rl.remaining <= 0) {
        return `${tekst}. Du har brugt alle ${rl.limit} forsøg — prøv igen om ${minutter(minutterTilNulstilling(req) || 1)}.`;
    }
    if (rl.remaining <= 3) return `${tekst}. ${rl.remaining} forsøg tilbage.`;
    return tekst;
}

// Login (klub-admin og det simple admin-login): 10 forsøg pr. 5 min pr. IP
const loginLimiter = rateLimit({
    ...FAELLES,
    windowMs: 5 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => 'login:' + graenseIp(req),
    message: spaerret,
    skip: erLokaltNet,
});

// Super-admin styrer alle klubber: strammere grænse og ingen fritagelse
const superAdminLoginLimiter = rateLimit({
    ...FAELLES,
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => 'super-admin-login:' + graenseIp(req),
    message: spaerret,
});

// Upload: 20 pr. 5 min pr. IP
const uploadLimiter = rateLimit({
    ...FAELLES,
    windowMs: 5 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => 'upload:' + graenseIp(req),
    message: { error: 'For mange upload forsøg. Prøv igen om 5 minutter.' },
    skip: erLokaltNet,
});

// badmintonplanner.dk-integrationen: eet kald pr. runde er normalen, saa 30 kald
// i minuttet pr. noegle er rigeligt til genforsoeg og stopper et loebsk system.
// Noeglen kendes foerst efter token-opslaget (req.plannerToken); indtil da
// taelles paa IP. Ingen fritagelse for private net — kaldene kommer udefra.
// Noeglens id er kun unikt i klubbens egen database (nr. 77): uden klubben i
// noeglen delte nøgle 1 i Lyngby og nøgle 1 i Holte de samme 30 kald.
function plannerNoegle(req) {
    if (!req.plannerToken) return 'planner-token:ip:' + graenseIp(req);
    return `planner-token:${req.clubDbName || 'direct'}:${req.plannerToken.id}`;
}

const plannerTokenLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: plannerNoegle,
    message: { error: 'For mange kald. Vent lidt og prøv igen.', code: 'rate_limited' },
});

// Ydre graense pr. IP (ogsaa for kald med ugyldig noegle), saa en gaettende
// klient ikke kan hamre paa token-opslaget.
const plannerIpLimiter = rateLimit({
    ...FAELLES,
    windowMs: 5 * 60 * 1000,
    max: 120,
    keyGenerator: (req) => 'planner-ip:' + graenseIp(req),
    message: { error: 'For mange kald fra denne adresse. Prøv igen om lidt.', code: 'rate_limited' },
});

// Urets kode fra TV'et (routes/urTaeller.js): 6 cifre, så gæt bremses. Alle
// spillere i en hal deler IP — 30 forsøg pr. 10 min giver plads til tastefejl,
// og en kode gælder kun banens QR-session (samme adgang som QR-koden på TV'et)
const urKodeLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => 'ur-kode:' + graenseIp(req),
    message: { error: 'For mange forsøg med koden. Prøv igen om lidt.' },
});

// Forkerte ur-koder pr. klub (nr. 15): grænsen pr. adresse alene stopper ikke
// én, der gætter fra mange adresser. Kun forkerte forsøg tæller (et uret, der
// kobler på, tæller ikke). Er loftet nået, kan ingen i klubben koble et ur på
// i resten af vinduet — det skriver én linje i loggen pr. vindue, så det kan ses.
const UR_KODE_KLUB_MAX = 60;
const urKodeKlubLogget = new Map();
const urKodeKlubLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: UR_KODE_KLUB_MAX,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => 'ur-kode-klub:' + (req.clubSubdomain || req.clubDbName || 'direct'),
    handler: (req, res) => {
        const klub = req.clubSubdomain || req.clubDbName || 'direct';
        const reset = req.rateLimit && req.rateLimit.resetTime ? req.rateLimit.resetTime.getTime() : 0;
        if (urKodeKlubLogget.get(klub) !== reset) {
            urKodeKlubLogget.set(klub, reset);
            console.warn(`[ur] ${klub}: ${UR_KODE_KLUB_MAX} forkerte ur-koder på 10 minutter — kobling af ur spærret i klubben til ${reset ? new Date(reset).toISOString() : '?'} (sidst fra ${klientIp(req)})`);
        }
        res.status(429).json({ error: 'For mange forkerte koder lige nu. Prøv igen om lidt.' });
    },
});

// CSP-meldinger fra browserne (config/cspRapport.js): en hal deler IP, så der er plads
// til mange sideskift; resten smides væk uden fejl
const cspLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => 'csp:' + graenseIp(req),
    handler: (req, res) => res.status(204).end(),
});

// Papirkurven: at hente en stor turnering tilbage skriver tusinder af rækker. En hal
// deler IP, og antallet hentes, hver gang en admin-side åbnes — derfor god plads
const papirkurvLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => 'papirkurv:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

// Dommertilstanden: hver tablet henter den, når den åbnes eller overtager tællingen,
// og en hal deler IP — derfor god plads
// Betaling (klubstyring): kassereren markerer mange betalinger i træk
const betalingLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: (req) => 'betaling:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});
// Børneattester (klubstyring): menuen spørger ved hvert sideskift
const boerneattestLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: (req) => 'boerneattester:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});
// Dokumenter (klubstyring): filer for bestyrelse og udvalg
const dokumentLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: (req) => 'dokumenter:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});
// Hver besked går til hele udvalget
const dokumentMailLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => 'dokumentmail:' + graenseIp(req),
    message: { error: 'Der er sendt mange beskeder lige nu. Vent 10 minutter, og prøv igen.' },
    skip: erLokaltNet,
});
// Sider til klubbens egen hjemmeside (uden login): holdene, der er åbne for tilmelding
const offentligLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => 'offentlig:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});
// "Spørg om plads" (uden login): hver forespørgsel sender en mail, så få ad gangen fra samme sted
const pladsSpoergLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => 'spoerg:' + graenseIp(req),
    message: { error: 'Der er sendt flere forespørgsler herfra lige nu. Prøv igen om en time, eller skriv til klubben.' },
    skip: erLokaltNet,
});

// Træningshold og fremmøde (klubstyring): træneren trykker én gang pr. spiller
const traeningLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: (req) => 'traening:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

// Super-admin slår klubstyring til og fra pr. klub: få kald, så en lav grænse
const klubstyringLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => 'klubstyring:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

// Medlemmer (klubstyring): listen hentes sjældent, og en import er ét kald
// Min side (medlemmer og forældre). Login, koder på mail og ny adgangskode er
// åbne for alle på klubbens adresse, så de får en snæver grænse pr. IP; grænserne
// pr. mail og pr. login står i databasen (routes/minside.js), fordi de også skal
// gælde på tværs af IP'er.
const minsideLoginLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => 'minside-login:' + graenseIp(req),
    message: { error: 'For mange forsøg lige nu. Vent ti minutter, og prøv igen.' },
    skip: erLokaltNet,
});
// Login med Google m.fl. (routes/eksternLogin.js): turen ud og hjem er tre kald
const eksternLoginLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: 60,
    keyGenerator: (req) => 'ekstern-login:' + graenseIp(req),
    message: { error: 'For mange forsøg lige nu. Vent ti minutter, og prøv igen.' },
    skip: erLokaltNet,
});
const minsideLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => 'minside:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

// Invitationer fra Min side sender mail til en adresse, familien selv vælger: pr. login,
// så ingen kan bruge klubbens afsender til at sende mange mails (og dagens loft)
const invitationLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `invitation:${req.clubSubdomain || ''}:${(req.medlemLogin && req.medlemLogin.id) || graenseIp(req)}`,
    message: { error: 'Der er sendt mange invitationer. Vent en time, og prøv igen.' },
    skip: erLokaltNet,
});

// Klubbens egen mail (routes/klubMail.js): hvert forsøg er et login hos en fremmed mailserver
const klubMailLimiter = rateLimit({
    ...FAELLES,
    windowMs: 10 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => 'klub-mail:' + req.clubDbName,
    message: { error: 'For mange forsøg lige nu. Vent ti minutter, og prøv igen.' },
});

const medlemLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => 'medlemmer:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

const dommerLimiter = rateLimit({
    ...FAELLES,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: (req) => 'dommer:' + graenseIp(req),
    message: { error: 'For mange kald lige nu. Vent et minut, og prøv igen.' },
    skip: erLokaltNet,
});

module.exports = {
    klubMailLimiter, medlemLimiter,
    minsideLoginLimiter,
    minsideLimiter, invitationLimiter,
    eksternLoginLimiter,
    traeningLimiter,
    betalingLimiter,
    boerneattestLimiter,
    dokumentLimiter,
    dokumentMailLimiter,
    offentligLimiter,
    pladsSpoergLimiter,
    klubstyringLimiter,
    dommerLimiter,
    papirkurvLimiter,
    cspLimiter,
    urKodeLimiter,
    urKodeKlubLimiter,
    UR_KODE_KLUB_MAX,
    loginLimiter,
    superAdminLoginLimiter,
    uploadLimiter,
    plannerTokenLimiter,
    plannerNoegle,
    plannerIpLimiter,
    klientIp,
    ipNoegle,
    graenseIp,
    forkertLogin,
    erLokaltNet
};
