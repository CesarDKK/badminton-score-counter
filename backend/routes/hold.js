// Holdleder — holdopstilling inde i klubbens admin (docs/hold-site.md).
//
// Siden ligger på klubbens egen adresse (/hold/) og bruger klubbens login.
// Kampdata og point kommer fra stats-backenden, som henter dem hos
// badmintonplayer.dk. Opstillingsdelen af den kan ikke nås udefra; kaldene går
// gennem /data/ her, så kun en holdleder, der er logget ind, kan sætte
// hentninger i gang.
//
// Adgang: side-rettigheden 'holdleder' (config/klubBrugere.js). Hvilken klub
// hos badmintonplayer.dk der er klubbens, vælges under Indstillinger og kræver
// derfor 'settings'. En bruger med alle sider (NULL) har begge.

const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { authMiddleware } = require('../middleware/auth');
const { requirePage } = require('../middleware/pagePermission');

const HOLDLEDER = 'holdleder';
const INDSTILLINGER = 'settings';
// Klubbens klub hos badmintonplayer.dk: { id, navn }
const BP_KLUB = 'hold_bp_klub';
const STATS_URL = (process.env.STATS_URL || 'http://stats-backend:3002').replace(/\/+$/, '');
const STATS_TIMEOUT_MS = 60000;

const holdleder = [authMiddleware, requirePage(HOLDLEDER)];
const indstillinger = [authMiddleware, requirePage(INDSTILLINGER)];

const mangler = (u, side) => !!u && u.role === 'club_admin' && Array.isArray(u.permissions) && !u.permissions.includes(side);

// Holdleder ELLER Indstillinger — til det, begge sider har brug for
function holdlederEllerIndstillinger(req, res, next) {
    if (mangler(req.user, HOLDLEDER) && mangler(req.user, INDSTILLINGER)) {
        return res.status(403).json({ error: 'Din adgang omfatter ikke denne side' });
    }
    next();
}

// { value: { id, navn } } eller { error }
function tolkBpKlub(body) {
    const id = String(body && body.id != null ? body.id : '').trim();
    const navn = typeof (body && body.navn) === 'string' ? body.navn.trim() : '';
    if (!/^\d{1,9}$/.test(id)) return { error: 'Klubbens nummer hos badmintonplayer.dk mangler' };
    if (navn.length < 2 || navn.length > 120) return { error: 'Klubbens navn skal være 2-120 tegn' };
    return { value: { id, navn } };
}

async function hentBpKlub() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [BP_KLUB]);
    if (!r || !r.setting_value) return null;
    try {
        return tolkBpKlub(JSON.parse(r.setting_value)).value || null;
    } catch {
        return null;
    }
}

// De kald hos stats-backenden, en holdleder må lave
const DATA_STIER = [
    { re: /^\/seasons$/, metode: 'GET' },
    { re: /^\/clubs$/, metode: 'GET' },
    { re: /^\/jobs\/[A-Za-z0-9_-]{1,64}$/, metode: 'GET' },
    { re: /^\/opstilling\/(klub|modstander)$/, metode: 'GET' },
    { re: /^\/opstilling\/point$/, metode: 'POST' }
];

// ('/opstilling/klub', 'GET') → '/api/opstilling/klub', ellers null
function dataSti(sti, metode) {
    return DATA_STIER.some((x) => x.metode === metode && x.re.test(sti)) ? '/api' + sti : null;
}

async function videreTilStats(req, res, sti) {
    const i = req.originalUrl.indexOf('?');
    const qs = i === -1 ? '' : req.originalUrl.slice(i);
    const cf = req.headers['cf-connecting-ip'];
    const headers = {
        // stats-backenden tæller nye opslag pr. besøgende — giv den brugerens adresse, ikke vores
        'CF-Connecting-IP': (typeof cf === 'string' && cf.trim()) ? cf.trim() : (req.ip || ''),
        Accept: 'application/json'
    };
    const valg = { method: req.method, headers, signal: AbortSignal.timeout(STATS_TIMEOUT_MS) };
    if (req.method === 'POST') {
        headers['Content-Type'] = 'application/json';
        valg.body = JSON.stringify(req.body || {});
    }
    let svar, tekst;
    try {
        svar = await fetch(STATS_URL + sti + qs, valg);
        tekst = await svar.text();
    } catch {
        return res.status(502).json({ error: 'Kampdata kan ikke hentes lige nu — prøv igen om lidt.' });
    }
    res.status(svar.status).type('application/json').send(tekst || '{}');
}

// GET /api/hold/mig — hvem er logget ind, og hvilken klub henter vi data for
router.get('/mig', holdleder, async (req, res, next) => {
    try {
        const u = req.user || {};
        res.json({
            brugernavn: u.username || null,
            bpKlub: await hentBpKlub(),
            // må brugeren selv vælge klubben under Indstillinger?
            kanIndstille: !mangler(u, INDSTILLINGER)
        });
    } catch (e) { next(e); }
});

// GET /api/hold/bp-klub — den valgte klub (til Indstillinger)
router.get('/bp-klub', authMiddleware, holdlederEllerIndstillinger, async (req, res, next) => {
    try {
        res.json({ bpKlub: await hentBpKlub() });
    } catch (e) { next(e); }
});

// GET /api/hold/klubsoegning?q= — find klubben hos badmintonplayer.dk (til Indstillinger)
router.get('/klubsoegning', authMiddleware, holdlederEllerIndstillinger, (req, res) => videreTilStats(req, res, '/api/clubs'));

// PUT /api/hold/bp-klub — vælg klubben. { id: null } fjerner valget.
router.put('/bp-klub', indstillinger, async (req, res, next) => {
    try {
        if (req.body && req.body.id === null) {
            await query('DELETE FROM settings WHERE setting_key = ?', [BP_KLUB]);
            return res.json({ success: true, bpKlub: null });
        }
        const t = tolkBpKlub(req.body);
        if (t.error) return res.status(400).json({ error: t.error });
        await query(
            `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
            [BP_KLUB, JSON.stringify(t.value)]
        );
        res.json({ success: true, bpKlub: t.value });
    } catch (e) { next(e); }
});

// /api/hold/data/... — kampdata og point fra stats-backenden, kun for holdledere
router.all('/data/*', holdleder, (req, res) => {
    const til = dataSti('/' + (req.params[0] || ''), req.method);
    if (!til) return res.status(404).json({ error: 'Findes ikke' });
    videreTilStats(req, res, til);
});

module.exports = router;
module.exports.tolkBpKlub = tolkBpKlub;
module.exports.dataSti = dataSti;
