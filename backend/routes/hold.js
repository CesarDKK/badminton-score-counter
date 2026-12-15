// hold.badmintonapp.dk — klubbens holdledere (docs/hold-site.md).
//
// Siden ligger på sin egen adresse, men logger ind med klubbens egne brugere:
// nginx sender /k/<klub>/api/... videre hertil med klubbens Host-header, så
// tenant-middlewaren, login og sessioner virker præcis som på klubbens side.
//
// Adgang kræver side-rettigheden 'holdleder' (config/klubBrugere.js). En bruger
// med alle sider (NULL) har den også.

const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');

const HOLDLEDER = 'holdleder';
// Klubbens klub hos badmintonplayer.dk: { id, navn } — vælges én gang af en holdleder
const BP_KLUB = 'hold_bp_klub';

const kunKlub = (req, res, next) => (req.accessMode === 'club' ? next() : res.status(404).json({ error: 'Klub ikke fundet' }));
const holdleder = [kunKlub, clubAdminAuth, requirePage(HOLDLEDER)];

async function klubNavn(subdomain) {
    const r = await require('../config/masterDatabase').queryOne('SELECT name FROM clubs WHERE subdomain = ?', [subdomain]);
    return r ? r.name : subdomain;
}

// { id, navn } eller { error }
function tolkBpKlub(body) {
    const id = String(body && body.id != null ? body.id : '').trim();
    const navn = typeof (body && body.navn) === 'string' ? body.navn.trim() : '';
    if (!/^\d{1,9}$/.test(id)) return { error: 'Klubbens nummer hos badmintonplayer.dk mangler' };
    if (navn.length < 2 || navn.length > 120) return { error: 'Klubbens navn skal være 2-120 tegn' };
    return { value: { id, navn } };
}

async function hentBpKlub() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [BP_KLUB]);
    if (!r) return null;
    try {
        const t = tolkBpKlub(JSON.parse(r.setting_value));
        return t.value || null;
    } catch {
        return null;
    }
}

// GET /api/hold/klub — åben: klubbens navn til login-siden
router.get('/klub', kunKlub, async (req, res, next) => {
    try {
        res.json({ subdomain: req.clubSubdomain, navn: await klubNavn(req.clubSubdomain) });
    } catch (e) { next(e); }
});

// GET /api/hold/mig — hvem er logget ind, og hvilken klub hører de til
router.get('/mig', holdleder, async (req, res, next) => {
    try {
        res.json({
            brugernavn: req.clubAdmin.superAdgang ? 'super-admin' : req.clubAdmin.username,
            klub: { subdomain: req.clubSubdomain, navn: await klubNavn(req.clubSubdomain) },
            bpKlub: await hentBpKlub()
        });
    } catch (e) { next(e); }
});

// PUT /api/hold/bp-klub — vælg, hvilken klub hos badmintonplayer.dk der er klubbens
router.put('/bp-klub', holdleder, async (req, res, next) => {
    try {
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

module.exports = router;
module.exports.tolkBpKlub = tolkBpKlub;
