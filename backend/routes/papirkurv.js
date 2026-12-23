// Papirkurven i admin: slettede turneringer og holdkampe (config/papirkurv.js)
const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const { papirkurvLimiter } = require('../middleware/rateLimiter');
const { maaSide } = require('../middleware/pagePermission');
const { publishHoldkampChange } = require('../events/gameStateEvents');
const papirkurv = require('../config/papirkurv');
const skaerme = require('../config/turneringSkaerme');
const { koebenhavnNu } = require('./tournaments');

// Samme adgang som til at slette den: siden selv, og for afsluttede også
// Kamphistorik (dér slettes de samlet)
const SIDE = { turnering: 'tournament', holdkamp: 'holdkamp' };
const maa = (user) => (r) => maaSide(user, SIDE[r.type]) || (r.status === 'finished' && maaSide(user, 'history'));

const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));

// GET /api/papirkurv
router.get('/', papirkurvLimiter, authMiddleware, async (req, res, next) => {
    try {
        res.json((await papirkurv.liste()).filter(maa(req.user)));
    } catch (error) {
        next(error);
    }
});

// POST /api/papirkurv/:id/gendan
router.post('/:id(\\d+)/gendan', papirkurvLimiter, authMiddleware, async (req, res, next) => {
    try {
        const { skaerm, ...r } = await papirkurv.gendan(req.params.id, maa(req.user));
        // Var turneringstilstanden slået til, slås den til igen (eller venter til første kampdag)
        const paa = skaerm ? await skaerme.start(req, r.id, skaerm, koebenhavnNu().dato) : null;
        if (r.type === 'holdkamp') publishHoldkampChange(req);
        res.json({ success: true, ...r, tilstandSlaaetTil: !!(paa && paa.tilstand) });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/papirkurv/:id - slet for altid
router.delete('/:id(\\d+)', papirkurvLimiter, authMiddleware, async (req, res, next) => {
    try {
        await papirkurv.sletForAltid(req.params.id, maa(req.user));
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

module.exports = router;
