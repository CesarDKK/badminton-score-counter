const jwt = require('jsonwebtoken');
const { klubAdminAfvist } = require('./klubAdminSession');
const { superAdminAfvist, MAA_SKIFTE } = require('./superAdminAuth');
const { fraFoerKlubben, GAMMEL_KLUB } = require('./klubAlder');

// Admin-auth til beskyttede endpoints (backup, indstillinger, sponsorer, sletning m.m.).
//
// En gyldig signatur er IKKE nok: token-typen og klubben skal også passe.
// Uden det kan et device-token (som TV/tablets bærer i deres bogmærke-links)
// eller et token udstedt til klub A kalde admin-endpoints hos klub B.
//
// Accepteres:
//   - super_admin: altid (styrer alle klubber) — så længe admin'en findes og
//                  adgangskoden er den samme, og ikke med et must-change-token (nr. 18)
//   - club_admin:  kun på den klub tokenet er udstedt til, og kun så længe
//                  admin'en findes og adgangskoden er den samme (klubAdminSession.js)
//   - { admin: true } (simpelt admin-login): kun uden for club-mode — i club-mode
//     udstedes den slags tokens slet ikke (se routes/auth.js), og et gammelt/
//     fremmed et af slagsen må ikke give adgang på tværs af klubber
// Afvises altid:
//   - device-tokens: de er visnings-/tælleradgang, ikke administration
async function authMiddleware(req, res, next) {
    try {
        // Get token from Authorization header
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Ingen autorisation token' });
        }

        const token = authHeader.substring(7); // Remove 'Bearer ' prefix

        // Verify token
        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        if (decoded.role === 'device') {
            return res.status(403).json({ error: 'Adgangslinket giver ikke admin-adgang' });
        }

        if (req.accessMode === 'club') {
            const erKlubbensAdmin = decoded.role === 'club_admin'
                && decoded.clubSubdomain === req.clubSubdomain;
            if (!erKlubbensAdmin && decoded.role !== 'super_admin') {
                return res.status(403).json({ error: 'Token giver ikke adgang til denne klub' });
            }
        } else if (decoded.admin !== true && decoded.role !== 'super_admin') {
            // Uden for club-mode (lokal installation, app., admin.) er der ingen klub
            // at være klub-admin for — et klub-admin-token giver ikke adgang her
            return res.status(403).json({ error: 'Token giver ikke admin-adgang' });
        }

        if (fraFoerKlubben(req, decoded)) return res.status(401).json(GAMMEL_KLUB);

        // Slettet admin eller skiftet adgangskode: sessionen gælder ikke længere
        if (decoded.role === 'club_admin') {
            const afvist = await klubAdminAfvist(decoded);
            if (afvist) return res.status(401).json({ error: afvist, sessionEnded: true });
        }
        if (decoded.role === 'super_admin') {
            if (decoded.mustChange) return res.status(403).json(MAA_SKIFTE);
            const afvist = await superAdminAfvist(decoded);
            if (afvist) return res.status(401).json({ error: afvist, sessionEnded: true });
        }

        // Attach decoded payload to request
        req.user = decoded;

        next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError') {
            return res.status(401).json({ error: 'Ugyldig token' });
        }
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Token udløbet', sessionExpired: true });
        }
        return res.status(500).json({ error: 'Autentificeringsfejl' });
    }
}

// Generate JWT token
function generateToken(payload) {
    return jwt.sign(
        payload,
        process.env.JWT_SECRET,
        { expiresIn: '24h' } // Token expires in 24 hours
    );
}

// Er adgangslinket (device_tokens-rækken) stadig aktivt? JWT'en fra /t/:token
// gælder 12 timer (QR) eller 14 dage (faste links), så uden dette opslag virkede
// et tilbagekaldt eller slettet link virkede, til JWT'en udløb. Kan udskiftes i tests.
//
// iat: hvornår sessionen er udstedt. Et genaktiveret link (nr. 44) har
// sessioner_fra = genaktiveringen; sessioner fra før (dem, der virkede, da linket
// blev tilbagekaldt) får ikke liv igen.
let erAdgangslinkAktiv = async (tokenId, iat) => {
    const { queryOne } = require('../config/database');
    const row = await queryOne(
        'SELECT id, UNIX_TIMESTAMP(sessioner_fra) AS fra FROM device_tokens WHERE id = ? AND is_active = 1', [tokenId]);
    return !!row && sessionGyldigFra(iat, row.fra);
};
function _saetAdgangslinkOpslag(fn) { erAdgangslinkAktiv = fn; }

// Er en session udstedt på tidspunktet iat (sekunder) gyldig for et link, der
// er genaktiveret på tidspunktet fra (sekunder, null = aldrig)?
function sessionGyldigFra(iat, fra) {
    if (fra === null || fra === undefined) return true;
    return typeof iat === 'number' && iat >= Math.floor(Number(fra));
}

// Svaret, når et adgangslink ikke længere gælder. QR-tællere (match_session)
// får "kampen er afsluttet" — deres session slutter, når banen ryddes.
async function adgangslinkAfvist(decoded) {
    if (decoded.role !== 'device') return null;
    if (decoded.tokenId && await erAdgangslinkAktiv(decoded.tokenId, decoded.iat)) return null;
    const qr = decoded.tokenType === 'match_session';
    return {
        error: qr ? 'Kampen er afsluttet — scan QR-koden igen' : 'Adgangslinket er tilbagekaldt',
        authRequired: true,
        tokenRevoked: true,
        qrSessionEnded: qr
    };
}

// Urets adgang (via: 'ur', routes/urTaeller.js /kobl) gælder kun urets egne
// kald: /api/ur/* og "overtag tælleren" på banen. Før var den en fuld
// QR-session, som også kunne ændre/rydde stillingen direkte (PUT/DELETE
// /api/game-states/:bane), skrive kamphistorik og melde planner-resultater —
// og "logget ud efter 15 minutter" gjaldt kun i /api/ur/* (nr. 15).
function urKaldTilladt(req) {
    const sti = String(req.originalUrl || req.url || '').split('?')[0];
    return sti.startsWith('/api/ur/') || /^\/api\/game-states\/\d+\/taeller\/?$/.test(sti);
}

// TV- og oversigt-links kan kun læse (nr. 14A). Et skærm-link er ethvert
// adgangslink, der ikke er en banes tablet (court/N) — tv/N, tv, tv-v3,
// oversigt og hvad en gammel backup måtte have. Før kunne linket (det står i
// adresselinjen på et TV i hallen) også tælle, rydde baner, starte holdkampe og
// ændre indstillinger med direkte kald. Det må stadig: læse alt (GET), melde
// sig (/api/screens/*: hjerteslag; PC'ens rapport, opdatering og fejllog),
// spørge om livestream (/api/livestream/pc) og hente sit redigerede link
// (/api/device-tokens/mit/skift, js/adgangslink-vagt.js). Tablets og
// QR-sessioner (court/N) er uændrede.
const erSkaermLink = (d) => !!d && d.role === 'device' && !/^court\/\d+$/.test(d.destination || '');
function skaermKaldTilladt(req) {
    const metode = String(req.method || 'GET').toUpperCase();
    if (metode === 'GET' || metode === 'HEAD' || metode === 'OPTIONS') return true;
    const sti = String(req.originalUrl || req.url || '').split('?')[0];
    return sti.startsWith('/api/screens/') || /^\/api\/livestream\/pc\/?$/.test(sti) ||
        /^\/api\/device-tokens\/mit\/skift\/?$/.test(sti);
}

// Håndhæv gyldigt token på skrive-operationer — men KUN i club-mode.
//
// I club-mode er API'et offentligt på internettet (klub.badmintonapp.dk), så en
// ubeskyttet skrive-rute kan misbruges af hvem som helst der kender subdomænet +
// et banenummer. Her kræver vi derfor et backend-udstedt token (device eller
// club_admin), som tæller/TV/QR allerede bærer via /t/:token- og login-flows.
//
// I direct-mode (lokal installation) er der ingen token-infrastruktur, og
// LAN'et/firewallen er grænsen — dér bevares den nuværende åbne adfærd uændret.
//
// Cross-club-guard: et token udstedt til én klub må ikke skrive til en anden.
async function requireWriteAuthInClubMode(req, res, next) {
    if (req.accessMode !== 'club') return next();

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            error: 'Adgang kræver et gyldigt adgangslink',
            authRequired: true
        });
    }

    let decoded;
    try {
        decoded = jwt.verify(authHeader.substring(7), process.env.JWT_SECRET);
    } catch (error) {
        const udloebet = error.name === 'TokenExpiredError';
        return res.status(401).json({
            error: udloebet ? 'Adgangslink udløbet' : 'Ugyldigt adgangslink',
            authRequired: true,
            sessionExpired: udloebet || undefined
        });
    }

    // Kun tokens udstedt til DENNE klub (device/club_admin bærer clubSubdomain)
    // eller super-admin. Et token uden klub-tilknytning — fx det simple
    // { admin: true }-login fra en lokal installation — er bevidst IKKE nok:
    // ellers ville standardadgangskoden på én installation åbne alle klubber.
    if (decoded.role !== 'super_admin' && decoded.clubSubdomain !== req.clubSubdomain) {
        return res.status(403).json({ error: 'Adgangslink hører til en anden klub', authRequired: true });
    }
    if (fraFoerKlubben(req, decoded)) return res.status(401).json({ ...GAMMEL_KLUB, tokenRevoked: true });
    if (decoded.via === 'ur' && !urKaldTilladt(req)) {
        return res.status(403).json({ error: 'Urets adgang gælder kun tælling fra uret' });
    }
    if (erSkaermLink(decoded) && !skaermKaldTilladt(req)) {
        return res.status(403).json({ error: 'Skærmens adgangslink kan kun læse' });
    }

    // Tilbagekaldt, slettet eller (QR) afsluttet adgangslink — og for klub-admins:
    // slettet bruger eller skiftet adgangskode
    try {
        const afvist = await adgangslinkAfvist(decoded);
        if (afvist) return res.status(401).json(afvist);
        if (decoded.role === 'club_admin') {
            const fejl = await klubAdminAfvist(decoded);
            if (fejl) return res.status(401).json({ error: fejl, authRequired: true, sessionEnded: true });
        }
        if (decoded.role === 'super_admin') {
            if (decoded.mustChange) return res.status(403).json(MAA_SKIFTE);
            const fejl = await superAdminAfvist(decoded);
            if (fejl) return res.status(401).json({ error: fejl, authRequired: true, sessionEnded: true });
        }
    } catch (err) {
        return next(err);
    }

    req.user = decoded;
    next();
}

module.exports = {
    authMiddleware,
    generateToken,
    requireWriteAuthInClubMode,
    adgangslinkAfvist,
    urKaldTilladt,
    skaermKaldTilladt,
    erSkaermLink,
    _saetAdgangslinkOpslag,
    sessionGyldigFra
};
