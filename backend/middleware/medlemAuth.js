// Login for medlemmer og forældre (Min side). Tokenet gælder kun i den klub, det
// er udstedt til, og kun så længe loginnet findes med samme version (ny
// adgangskode, "log ud alle steder" og klubbens "fjern adgang" ender det).
// Et medlems-token er ikke et klub-admin-token og giver ingen adgang til admin.
const jwt = require('jsonwebtoken');
const { queryOne } = require('../config/database');
const { fraFoerKlubben } = require('./klubAlder');
const { TOKEN_DAGE } = require('../config/minside');

const IKKE_INDE = { error: 'Log ind igen', loginKraeves: true };

async function medlemAuth(req, res, next) {
    try {
        const h = req.headers.authorization;
        if (!h || !h.startsWith('Bearer ')) return res.status(401).json(IKKE_INDE);
        const t = jwt.verify(h.substring(7), process.env.JWT_SECRET);
        if (t.role !== 'medlem' || req.accessMode !== 'club' || t.clubSubdomain !== req.clubSubdomain || fraFoerKlubben(req, t)) {
            return res.status(401).json(IKKE_INDE);
        }
        const login = await queryOne('SELECT id, mail, navn, telefon, familie_id, version FROM medlem_logins WHERE id = ?', [t.id]);
        if (!login || login.version !== t.v) return res.status(401).json(IKKE_INDE);
        req.medlemLogin = login;
        next();
    } catch (e) {
        if (e.name === 'JsonWebTokenError' || e.name === 'TokenExpiredError' || e.name === 'NotBeforeError') return res.status(401).json(IKKE_INDE);
        next(e);
    }
}

const medlemToken = (login, klub) => jwt.sign({ role: 'medlem', id: login.id, clubSubdomain: klub, v: login.version },
    process.env.JWT_SECRET, { expiresIn: `${TOKEN_DAGE}d` });

module.exports = { medlemAuth, medlemToken };
