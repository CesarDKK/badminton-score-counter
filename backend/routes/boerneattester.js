// Overblik over børneattester (klubstyring). Reglerne og hvad der gemmes — kun datoen,
// aldrig svaret — står i config/boerneattester.js.
//
// Siden følger IKKE med "Alle sider": kun de brugere, klubben har udpeget på siden
// Brugere (boerneattest_adgang), kan åbne den. Super-admin inde i klubben kan ikke.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { boerneattestLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const b = require('../config/boerneattester');
const mail = require('../config/mail');
const { tolkDato } = require('../config/medlemmer');
const { koebenhavnNu } = require('./tournaments');
const { maaAabnes } = require('../config/etLogin');

router.use(boerneattestLimiter, clubAdminAuth, kraevDel('boerneattester'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Fra Min side først, når den ekstra kode er skrevet (config/etLogin.js)
const erUdpeget = async (req) => !req.clubAdmin.superAdgang && maaAabnes(req.clubAdmin)
    && !!await queryOne('SELECT bruger_id FROM boerneattest_adgang WHERE bruger_id = ?', [Number(req.clubAdmin.id) || 0]);

// GET /api/boerneattester/status → { adgang, antal } — til menuen, for alle brugere
router.get('/status', async (req, res, next) => {
    try {
        if (!await erUdpeget(req)) return res.json({ adgang: false, antal: 0 });
        res.json({ adgang: true, antal: b.antalHandling(await b.hentPersoner(query, koebenhavnNu().dato)) });
    } catch (error) { next(error); }
});

router.use(async (req, res, next) => {
    try {
        if (await erUdpeget(req)) return next();
        res.status(403).json({ error: 'Kun de brugere, klubben har udpeget, kan se børneattester' });
    } catch (error) { next(error); }
});

// GET /api/boerneattester → { idag, fornyAar, mail, personer, forslag }
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const personer = await b.hentPersoner(query, idag);
        const mig = await queryOne('SELECT email FROM club_admins WHERE id = ?', [req.clubAdmin.id]);
        res.json({ idag, fornyAar: await b.fornyAar(query), mail: await mail.kanKlubSende() && !!(mig && mig.email), personer, forslag: await b.hentForslag(query, idag, personer) });
    } catch (error) { next(error); }
});

// '' / null → null. Datoen kan ikke ligge efter i dag, eller før ordningen begyndte 1. juli 2005
function laesDato(v, idag) {
    if (v === undefined || v === null || v === '') return { value: null };
    const d = tolkDato(v);
    if (!d) return { error: 'Datoen kan ikke læses' };
    if (d > idag) return { error: 'Datoen ligger efter i dag' };
    if (d < '2005-07-01') return { error: 'Datoen er før 1. juli 2005, hvor børneattester blev indført' };
    return { value: d };
}

// PUT /api/boerneattester/forny  { aar } — hvornår attesten skal fornyes (0 = ingen påmindelse)
router.put('/forny', async (req, res, next) => {
    try {
        const aar = req.body && req.body.aar;
        if (!b.FORNY.includes(aar)) return res.status(400).json({ error: 'Vælg 1, 2 eller 3 år, eller ingen påmindelse' });
        await b.gemSaetning(query, b.S_FORNY, aar);
        res.json({ success: true });
    } catch (error) { next(error); }
});

// PUT /api/boerneattester/bruger/:id  { indhentet, skal } — skal: null = følger holdene
router.put('/bruger/:id(\\d+)', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const { skal = null, indhentet } = req.body || {};
        if (skal !== null && typeof skal !== 'boolean') return res.status(400).json({ error: 'skal er true, false eller null' });
        const d = laesDato(indhentet, idag);
        if (d.error) return res.status(400).json({ error: d.error });
        const id = Number(req.params.id);
        const fundet = await transaktion(async ({ query: q }) => {
            if (!(await b.hentPersoner(q, idag)).some(p => p.brugerId === id)) return false;
            if (skal === null && !d.value) await q('DELETE FROM boerneattester WHERE bruger_id = ?', [id]);
            // En bruger i sæsonpause beholder sin frist for sletning
            else await q(`INSERT INTO boerneattester (bruger_id, skal, indhentet, sidst_aktiv) VALUES (?, ?, ?, ?)
                          ON DUPLICATE KEY UPDATE skal = VALUES(skal), indhentet = VALUES(indhentet)`, [id, skal, d.value, idag]);
            return true;
        });
        if (!fundet) return res.status(404).json({ error: 'Personen er ikke på listen længere' });
        res.json({ success: true });
    } catch (error) { next(error); }
});

// En person uden bruger: { navn, rolle, indhentet }
function laesPerson(body) {
    const navn = String((body && body.navn) || '').trim().replace(/\s+/g, ' ');
    if (!navn || navn.length > 100) return { error: 'Skriv personens navn (højst 100 tegn)' };
    // Et CPR-nummer hører ikke til her
    if (/\d{6}\s?-?\s?\d{4}/.test(navn)) return { error: 'Skriv kun navnet. CPR-numre må ikke gemmes her' };
    if (!b.ROLLER.includes(body.rolle)) return { error: 'Vælg, hvad personen er i klubben' };
    const d = laesDato(body.indhentet, koebenhavnNu().dato);
    return d.error ? d : { value: [navn, body.rolle, d.value] };
}

router.post('/personer', async (req, res, next) => {
    try {
        const p = laesPerson(req.body);
        if (p.error) return res.status(400).json({ error: p.error });
        const r = await query('INSERT INTO boerneattester (navn, rolle, indhentet) VALUES (?, ?, ?)', p.value);
        res.status(201).json({ success: true, id: r.insertId });
    } catch (error) { next(error); }
});

router.put('/personer/:id(\\d+)', async (req, res, next) => {
    try {
        const p = laesPerson(req.body);
        if (p.error) return res.status(400).json({ error: p.error });
        if (!await queryOne('SELECT id FROM boerneattester WHERE id = ? AND bruger_id IS NULL', [req.params.id])) return res.status(404).json({ error: 'Personen er ikke på listen længere' });
        await query('UPDATE boerneattester SET navn = ?, rolle = ?, indhentet = ? WHERE id = ? AND bruger_id IS NULL', [...p.value, req.params.id]);
        res.json({ success: true });
    } catch (error) { next(error); }
});

router.delete('/personer/:id(\\d+)', async (req, res, next) => {
    try {
        const r = await query('DELETE FROM boerneattester WHERE id = ? AND bruger_id IS NULL', [req.params.id]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Personen er ikke på listen længere' });
        res.json({ success: true });
    } catch (error) { next(error); }
});

module.exports = router;
