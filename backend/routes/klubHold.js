// Holdene til klubbens egen hjemmeside (klubstyring, etape 6): GET /api/klub-hold
// Åben for alle og lavet til at blive vist i en ramme (iframe) på klubbens side
// — hold-oversigt.html. Kun hold, klubben har åbnet for tilmelding, og KUN det,
// en fremmed må se: navn, tider, pris og om der er plads. Ingen medlemmer, ingen
// træner, ingen antal tilmeldte.

const express = require('express');
const router = express.Router();
const { offentligLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const { koebenhavnNu } = require('./tournaments');
const minside = require('./minside');

router.get('/', offentligLimiter, kraevDel('traening'), async (req, res, next) => {
    try {
        const dele = req.klubstyring || [];
        const { aabne, plan, fridage } = await minside.holdFor(req, [], koebenhavnNu().dato);
        res.set('Cache-Control', 'public, max-age=60');
        res.json({
            klub: req.klubNavn || '',
            minside: dele.includes('minside'),
            // Ugeplanen: alle sæsonens hold, også dem der ikke er åbne for tilmelding,
            // og datoerne på de træninger, der er aflyst
            plan,
            // Ferier og lukkedage, der ikke er forbi, så planen ikke lover træning i juleferien
            fridage,
            hold: aabne.map(h => ({
                navn: h.navn, gruppe: h.gruppe, tidTekst: h.tidTekst, tidLinjer: h.tidLinjer, fuldt: h.fuldt,
                // "få pladser" i stedet for et tal: antallet af tilmeldte er klubbens eget
                faa: !h.fuldt && h.ledige != null && h.ledige <= 3,
                ...(h.pris != null ? { pris: h.pris, saeson: h.saeson } : {})
            }))
        });
    } catch (e) { next(e); }
});

module.exports = router;
