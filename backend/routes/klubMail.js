// Klubbens egen mail (Indstillinger → Mail): så klubbens mails kommer fra klubbens
// egen adresse. Reglerne og forbindelsen står i config/klubMail.js.
//
// Opsætningen gemmes først, når en testmail er sendt med den. Adgangskoden sendes
// aldrig tilbage til browseren.
const express = require('express');
const router = express.Router();
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { medlemLimiter, klubMailLimiter } = require('../middleware/rateLimiter');
const km = require('../config/klubMail');

// Kun klubstyring sender mails for klubben: uden den er der intet at sætte op
const kraevKlubstyring = (req, res, next) => (req.accessMode === 'club' && (req.klubstyring || []).length
    ? next() : res.status(404).json({ error: 'Siden findes ikke for denne klub' }));

router.use(medlemLimiter, clubAdminAuth, kraevKlubstyring, requirePage('settings'));

const navn = (req) => req.klubNavn || 'klubben';
const testmail = (req, o) => ({
    to: o.adresse, subject: `Testmail fra ${navn(req)}`,
    text: `Hej\n\nKlubbens mails fra BadmintonApp sendes nu fra ${o.adresse}.\n\nNår du kan læse denne mail, virker det.\n\nVenlig hilsen\nBadmintonApp`
});

async function status(req) {
    const { opsat, fejl, ulaeselig } = await km.hent(req.clubDbName);
    const { kode, ...resten } = opsat || {};
    return {
        klubNavn: navn(req), opsat: opsat ? resten : null, ulaeselig,
        fejl: opsat && fejl ? { tid: new Date(fejl.tid).toISOString(), tekst: fejl.tekst } : null,
        udbydere: Object.entries(km.UDBYDERE).map(([id, u]) => ({ id, navn: u.navn, host: u.host, loft: u.loft, nyhedsbreve: u.nyhedsbreve !== false }))
    };
}

router.get('/', async (req, res, next) => {
    try { res.json(await status(req)); } catch (e) { next(e); }
});

// GET /api/klub-mail/udbyder?adresse= → { udbyder } ud fra domænet, eller { afvist }
router.get('/udbyder', async (req, res, next) => {
    try {
        const adresse = String(req.query.adresse || '').trim().toLowerCase().slice(0, 150);
        if (km.PRIVAT_MICROSOFT.test(adresse)) return res.json({ udbyder: null, afvist: km.PRIVAT_TEKST });
        res.json({ udbyder: await km.findUdbyder(adresse) });
    } catch (e) { next(e); }
});

// PUT /api/klub-mail  { udbyder, adresse, kode, host, port, bruger, navn, loft }
router.put('/', klubMailLimiter, async (req, res, next) => {
    try {
        const { opsat } = await km.hent(req.clubDbName);
        const v = km.tolk(req.body, opsat, navn(req));
        if (v.error) return res.status(400).json({ error: v.error });
        const fejl = await km.proev(v.vaerdi, testmail(req, v.vaerdi));
        if (fejl) return res.status(400).json({ error: fejl });
        await km.gem(req.clubDbName, v.vaerdi);
        res.json(await status(req));
    } catch (e) { next(e); }
});

// POST /api/klub-mail/test — en testmail med den gemte opsætning
router.post('/test', klubMailLimiter, async (req, res, next) => {
    try {
        const { opsat } = await km.hent(req.clubDbName);
        if (!opsat) return res.status(404).json({ error: 'Klubbens egen mail er ikke sat op' });
        const fejl = await km.proev(opsat, testmail(req, opsat));
        if (fejl) return res.status(400).json({ error: fejl });
        await km.fjernFejl(req.clubDbName);
        res.json(await status(req));
    } catch (e) { next(e); }
});

router.delete('/', async (req, res, next) => {
    try {
        await km.fjern(req.clubDbName);
        res.json(await status(req));
    } catch (e) { next(e); }
});

module.exports = router;
