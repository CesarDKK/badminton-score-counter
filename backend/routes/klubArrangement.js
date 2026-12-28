// Ét arrangement på sit eget link (klubstyring): GET /api/klub-arrangement/:id
// Åben for alle, så linket kan sendes i en mail og læses uden login
// (arrangement.html). Kun arrangementer, klubben har åbnet, og KUN det, en fremmed
// må se: ingen deltagere, intet antal og ikke spørgsmålet til deltageren.

const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { offentligLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const arr = require('../config/arrangementer');
const { find } = require('./arrangementer');
const { koebenhavnNu } = require('./tournaments');

router.get('/:id(\\d{1,9})', offentligLimiter, kraevDel('arrangementer'), async (req, res, next) => {
    try {
        const a = await find(queryOne, req.params.id);
        if (!a.aaben) return res.status(404).json({ error: 'Arrangementet findes ikke' });
        const [{ n }] = await query("SELECT COUNT(*) AS n FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND status = 'plads'", [a.id]);
        const idag = koebenhavnNu().dato;
        const ledige = a.pladser == null ? null : Math.max(0, a.pladser - Number(n));
        res.json({
            klub: req.klubNavn || '',
            navn: a.navn, tekst: a.tekst, sted: a.sted, start: a.start, start_kl: a.start_kl, slut: a.slut, slut_kl: a.slut_kl,
            frist: a.frist, alderTekst: arr.alderTekst(a), raekker: a.raekker, flere_raekker: a.flere_raekker,
            ...((req.klubstyring || []).includes('betaling') ? { pris: a.pris } : {}),
            aflyst: a.aflyst, forbi: a.slut < idag, kan: arr.aabenForTilmelding(a, idag),
            // "få pladser" i stedet for et tal, som på holdoversigten
            fuldt: ledige === 0, faa: ledige > 0 && ledige <= 3
        });
    } catch (e) {
        e.status === 404 ? res.status(404).json({ error: 'Arrangementet findes ikke' }) : next(e);
    }
});

module.exports = router;
