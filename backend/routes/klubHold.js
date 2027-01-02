// Holdene til klubbens egen hjemmeside (klubstyring, etape 6): GET /api/klub-hold
// Åben for alle og lavet til at blive vist i en ramme (iframe) på klubbens side
// — hold-oversigt.html. Kun hold, klubben har åbnet for tilmelding, og KUN det,
// en fremmed må se: navn, tider, pris og om der er plads. Ingen medlemmer, ingen
// træner, ingen antal tilmeldte.
// GET /api/klub-hold/side?hold=<navn> er ét holds side (hold.html): beskrivelse, billeder
// og de trænere, der har sagt ja til at stå dér (config/holdside.js). Aldrig spillere.

const express = require('express');
const router = express.Router();
const { offentligLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const tilbud = require('../config/tilbud');
const mail = require('../config/mail');
const { koebenhavnNu } = require('./tournaments');
const minside = require('./minside');
const { query, queryOne } = require('../config/database');
const { klubMappe } = require('../config/sponsorFiler');
const traening = require('../config/traening');
const holdside = require('../config/holdside');

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
// Det, en fremmed må se om et hold, der er åbent for tilmelding
const aabent = (h) => ({ fuldt: h.fuldt,
    // "få pladser" i stedet for et tal: antallet af tilmeldte er klubbens eget
    faa: !h.fuldt && h.ledige != null && h.ledige <= 3,
    ...(h.pris != null ? { pris: h.pris, saeson: h.saeson } : {}) });

router.get('/', offentligLimiter, kraevDel('traening'), async (req, res, next) => {
    try {
        const dele = req.klubstyring || [];
        const { aabne, aftale, plan, fridage } = await minside.holdFor(req, [], koebenhavnNu().dato);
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
                navn: h.navn, gruppe: h.gruppe, alder: h.alder, tidTekst: h.tidTekst, tidLinjer: h.tidLinjer, ...aabent(h)
            })),
            // Hold, hvor man spørger om plads (tilmelding efter aftale): ingen pris og intet om pladser
            aftale: aftale.map(h => ({ navn: h.navn, gruppe: h.gruppe, alder: h.alder, tidTekst: h.tidTekst, tidLinjer: h.tidLinjer }))
        });
    } catch (e) { next(e); }
});

router.get('/side', offentligLimiter, kraevDel('traening'), async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        // Næste sæsons hold kan hedde det samme: det, der er åbent for tilmelding, og ellers det første
        const h = await queryOne(`SELECT id, navn, gruppe, beskrivelse, tilmelding_form, alder_fra, alder_til, ${D('saeson_start')} AS saeson_start FROM traeningshold
            WHERE navn = ? AND kladde = FALSE AND saeson_slut >= ? ORDER BY tilmelding DESC, (tilmelding_form = 'aftale') DESC, saeson_start, id LIMIT 1`, [String(req.query.hold || '').slice(0, 80), idag]);
        if (!h) return res.status(404).json({ error: 'Holdet findes ikke længere' });
        const klub = klubMappe(req);
        const { aabne, plan, fridage } = await minside.holdFor(req, [], idag);
        const aaben = aabne.find(x => x.id === h.id);
        const p = plan.find(x => x.navn === h.navn && x.saeson_start === h.saeson_start);
        const billeder = await holdside.billederFor(query, h.id);
        const traenere = (await holdside.traenere(query, idag)).filter(t => t.profil && t.hold.some(x => x.id === h.id));
        res.set('Cache-Control', 'public, max-age=60');
        res.json({
            klub: req.klubNavn || '', minside: (req.klubstyring || []).includes('minside'), fridage,
            navn: h.navn, gruppe: h.gruppe, beskrivelse: h.beskrivelse,
            tidLinjer: p ? traening.tiderLinjer(p.tider) : [], aflyst: p ? p.aflyst : [],
            aaben: aaben ? aabent(aaben) : null,
            // 'aftale': man kan spørge om plads (routes/plads.js). Kun når der kan sendes mail
            form: h.tilmelding_form, kanSpoerge: h.tilmelding_form === 'aftale' && await mail.kanKlubSende(), alder: tilbud.alderTekst(h),
            billeder: billeder.map(b => ({ url: holdside.url(klub, b.fil), bredde: b.bredde, hoejde: b.hoejde })),
            traenere: traenere.map(t => ({ navn: t.profil.navn, tekst: t.profil.tekst, url: holdside.url(klub, t.profil.fil) }))
        });
    } catch (e) { next(e); }
});

module.exports = router;
