// Håndhæver side-rettigheder (super-admin tildeler dem pr. klub-admin) på
// backend-siden. Før blev de kun brugt til at skjule menupunkter i admin-UI'et,
// så en admin med adgang til fx kun Holdkamp kunne ændre indstillinger, sponsorer,
// spillere og historik — og gendanne en backup — med direkte kald til API'et.
//
// Bruges EFTER authMiddleware/requireWriteAuthInClubMode (som sætter req.user).
// permissions = null betyder alle sider; super-admin, adgangslinks (device) og det
// simple direct-mode-login berøres ikke.
const harBegrænsning = (u) => !!u && u.role === 'club_admin' && Array.isArray(u.permissions);

const maaSide = (u, pageKey) => !harBegrænsning(u) || u.permissions.includes(pageKey);

function requirePage(pageKey) {
    return (req, res, next) => {
        if (!maaSide(req.user, pageKey)) {
            return res.status(403).json({ error: 'Din adgang omfatter ikke denne side' });
        }
        next();
    };
}

// Backup og gendannelse rører alle klubbens data (også holdkampe, historik og
// adgangslinks), så de kræver adgang til alle sider.
function requireFuldAdgang(req, res, next) {
    if (harBegrænsning(req.user)) {
        return res.status(403).json({ error: 'Backup og gendannelse kræver adgang til alle sider' });
    }
    next();
}

// Baner og tælling (courts, game-states, match-history): en klubbruger, der kun har sider fra
// klubstyringen (fx en træner med Fremmøde), må ikke ændre en bane eller en kamp, der er i gang.
// Den, der har mindst én side om kampe og hallen, må som før. Tablets, TV, ure og QR-telefoner
// er ikke klubbrugere (rolle 'device') og røres ikke; det gør en bruger med alle sider heller ikke.
const KAMP_SIDER = ['holdkamp', 'tournament', 'history', 'settings', 'sponsors', 'devicetokens', 'livestream', 'planner', 'holdleder', 'users'];
const maaKampe = (u) => !harBegrænsning(u) || u.permissions.some(p => KAMP_SIDER.includes(p));
// Pakker en auth-middleware ind, så adgangen til baner og kampe tjekkes lige efter den
const medKampe = (auth) => (req, res, next) => auth(req, res, (fejl) => fejl ? next(fejl) : requireKampe(req, res, next));

function requireKampe(req, res, next) {
    if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
    next();
}

module.exports = { maaSide, requirePage, requireFuldAdgang, KAMP_SIDER, maaKampe, requireKampe, medKampe };
