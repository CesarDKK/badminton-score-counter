const jwt = require('jsonwebtoken');
const { klubAdminAfvist, kodeAftryk } = require('./klubAdminSession');
const { fraFoerKlubben, GAMMEL_KLUB } = require('./klubAlder');

// Klub-admin-endpoints (adgangslinks, brugere, eget kodeord). Tokenet skal være
// et club_admin-token udstedt til DENNE klub: klubben afgøres af subdomænet, og
// et token fra klub A må ikke give adgang til klub B's adgangslinks. Uden for
// club-mode (lokal installation, app., admin.) findes der ingen klub at være
// admin for, så her afvises club_admin-tokens også.
//
// hentToken og noegle: adressen på en video bærer sit eget, kortlivede token (config/videoAdgang.js)
function lavClubAdminAuth(sessionValg = {}, { hentToken = null, noegle = () => process.env.JWT_SECRET } = {}) {
    return async function clubAdminAuth(req, res, next) {
        try {
            const authHeader = hentToken ? `Bearer ${hentToken(req)}` : req.headers.authorization;
            if (!authHeader || !authHeader.startsWith('Bearer ')) {
                return res.status(401).json({ error: 'Ingen autorisation token' });
            }

            const token = authHeader.substring(7);
            const decoded = jwt.verify(token, noegle());

            if (decoded.role !== 'club_admin') {
                return res.status(403).json({ error: 'Kun klub admins har adgang' });
            }

            if (req.accessMode !== 'club' || decoded.clubSubdomain !== req.clubSubdomain) {
                return res.status(403).json({ error: 'Token giver ikke adgang til denne klub' });
            }

            if (fraFoerKlubben(req, decoded)) return res.status(401).json(GAMMEL_KLUB);

            // Slettet admin, skiftet adgangskode eller midlertidig kode (se klubAdminSession.js)
            const afvist = await klubAdminAfvist(decoded, sessionValg);
            if (afvist) return res.status(401).json({ error: afvist, sessionEnded: true });

            req.clubAdmin = decoded;
            req.user = decoded; // så requirePage (side-rettigheder) kan bruges bagefter
            next();
        } catch (error) {
            if (error.name === 'TokenExpiredError') {
                return res.status(401).json({ error: 'Token udløbet', sessionExpired: true });
            }
            return res.status(401).json({ error: 'Ugyldig token' });
        }
    };
}

const clubAdminAuth = lavClubAdminAuth();
// Kun til PUT /api/club-admin/password: en bruger med en midlertidig kode skal
// kunne vælge sin egen (se klubAdminSession.js)
const clubAdminAuthTilKodeskift = lavClubAdminAuth({ tilladKodeskift: true });

// permissions: array af side-noegler brugeren maa tilgaa, eller null = alle sider.
// passwordHash: admin'ens aktuelle hash — fingeraftrykket (pv) gør tokenet ugyldigt,
// når adgangskoden skiftes. mere: sessioner fra Min side (config/etLogin.js).
function generateClubAdminToken(adminId, username, clubSubdomain, permissions = null, passwordHash = '', mere = {}) {
    return jwt.sign(
        { role: 'club_admin', id: adminId, username, clubSubdomain, permissions, pv: kodeAftryk(passwordHash), ...mere },
        process.env.JWT_SECRET,
        { expiresIn: '24h' }
    );
}

module.exports = { lavClubAdminAuth, clubAdminAuth, clubAdminAuthTilKodeskift, generateClubAdminToken };
