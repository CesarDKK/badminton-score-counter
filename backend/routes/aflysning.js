// Aflys én træning (klubstyring): /api/aflysning. Træneren eller klubben aflyser
// et holds træning på en dag, og holdet og de voksne i familierne får straks en
// mail. Aflysningen vises på Fremmøde, Træningshold, ugeplanen og Min side.
//
// En træner (kun siden Fremmøde) kan kun aflyse på sine egne hold: findEgetHold
// i routes/traening.js svarer 404 på de andre.
//
// SMS senere: send til medlemmernes og forældrenes numre i giBesked() med
// config/sms.js og emnet som tekst. Det kræver klubbens ja og et loft.
const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const traening = require('../config/traening');
const aflysning = require('../config/aflysning');
const mail = require('../config/mail');
const { modtagere } = require('./betaling');
const { koebenhavnNu } = require('./tournaments');
const { se, findEgetHold, hentTider, hentFridage } = require('./traening');

router.use(traeningLimiter, clubAdminAuth, kraevDel('aflysning'));

const MAKS_I_TIMEN = 10;   // aflysninger og fortrydelser med mail pr. hold
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
const logNavn = (h) => `Hold: ${h.navn}`;

// Holdet med tider, ferier og aflysninger, og dagene der kan vælges
async function hentAlt(req) {
    const idag = koebenhavnNu().dato, klNu = aflysning.klokkenNu();
    const hold = await findEgetHold(req);
    const [tider, fridage, alle] = await Promise.all([hentTider(hold.id), hentFridage(), aflysning.hent(query, idag)]);
    const egne = alle.filter(a => a.hold_id === hold.id);
    return { idag, klNu, hold, tider, fridage, egne, dage: aflysning.kommende(hold, tider, fridage, egne, idag, klNu) };
}

// Hvem får beskeden: dem med en plads på holdet og de voksne i deres familier
async function hentModtagere(holdId) {
    const spillere = await query(`SELECT m.id, m.fornavn, m.efternavn FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
                                  WHERE hm.hold_id = ? AND hm.status = 'plads' ORDER BY m.fornavn, m.efternavn, m.id`, [holdId]);
    const til = await modtagere(query, spillere.map(s => s.id));
    return {
        adresser: [...new Set([...til.values()].flat())],
        uden: spillere.filter(s => !(til.get(s.id) || []).length).map(s => `${s.fornavn} ${s.efternavn}`.trim())
    };
}

// Sender beskeden på mail. → { mail: kunne der sendes?, sendt, fejlet, uden: [navne] }
async function giBesked(req, { hold, tider, fridage, egne, idag, klNu }, dag, { besked = '', alligevel = false }) {
    const m = await hentModtagere(hold.id);
    if (!await mail.kanKlubSende()) return { mail: false, sendt: 0, fejlet: 0, uden: m.uden };
    const svarTil = ((await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'klub_svarmail'")) || {}).setting_value || '';
    const aflystNu = aflysning.somFridage([...egne, { dato: dag.dato }]);
    const { emne, tekst } = aflysning.tekster({
        holdNavn: hold.navn, dag, besked, alligevel, svarTil, klub: req.klubNavn || 'klubben',
        naeste: traening.naesteTraening(hold, tider, [...fridage, ...aflystNu], idag, klNu),
        minside: (req.klubstyring || []).includes('minside') && req.clubSubdomain ? `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/minside.html` : ''
    });
    const sendt = await aflysning.flereAdGangen(m.adresser, (til) => mail.send({ til, emne, tekst, svarTil: svarTil || undefined, vigtig: true }));
    if (m.adresser.length) await query('INSERT INTO medlem_mails (af, til, emne, antal) VALUES (?, ?, ?, ?)', [hvem(req), logNavn(hold), emne, sendt]);
    return { mail: true, sendt, fejlet: m.adresser.length - sendt, uden: m.uden };
}

// Mange tryk frem og tilbage må ikke fylde familiernes indbakker
async function tjekLoft(hold) {
    const { n } = await queryOne('SELECT COUNT(*) AS n FROM medlem_mails WHERE til = ? AND sendt > NOW() - INTERVAL 1 HOUR', [logNavn(hold)]);
    if (Number(n) >= MAKS_I_TIMEN) throw fejl(429, 'Der er sendt mange mails til holdet den sidste time. Vent lidt, og prøv igen.');
}

// GET /api/aflysning/hold/:id → de næste træninger, og hvem der får besked
router.get('/hold/:id(\\d+)', se, async (req, res, next) => {
    try {
        const { idag, hold, dage } = await hentAlt(req);
        const m = await hentModtagere(hold.id);
        res.json({
            idag, hold: { id: hold.id, navn: hold.navn }, mail: await mail.kanKlubSende(), modtagere: m.adresser.length, uden: m.uden, maksBesked: aflysning.MAKS_BESKED,
            dage: dage.map(d => ({ dato: d.dato, dag: aflysning.dagTekst(d.dato), kl: aflysning.klTekst(d.tider),
                aflyst: d.aflyst ? { besked: d.aflyst.besked, af: d.aflyst.af, mails: d.aflyst.mails } : null }))
        });
    } catch (e) { svarFejl(res, next)(e); }
});

// POST /api/aflysning/hold/:id  { dato, besked } → { mail, sendt, fejlet, uden }
// Aflysningen gemmes først: den gælder, også hvis mailen ikke kan sendes.
router.post('/hold/:id(\\d+)', se, async (req, res, next) => {
    try {
        const b = req.body || {};
        const besked = aflysning.normaliserBesked(b.besked);
        if (besked.length > aflysning.MAKS_BESKED) throw fejl(400, `Beskeden er for lang (højst ${aflysning.MAKS_BESKED} tegn)`);
        const alt = await hentAlt(req);
        const dag = alt.dage.find(d => d.dato === b.dato);
        if (!dag) throw fejl(400, 'Holdet har ikke en kommende træning den dag');
        if (dag.aflyst) throw fejl(409, 'Træningen er allerede aflyst');
        if (await queryOne('SELECT hold_id FROM traening_fremmoede WHERE hold_id = ? AND dato = ? LIMIT 1', [alt.hold.id, dag.dato])) {
            throw fejl(409, 'Der er allerede ført fremmøde den dag. Fjern krydsene først, hvis træningen skal aflyses.');
        }
        await tjekLoft(alt.hold);
        // Nøglen er hold og dato: af to samtidige tryk er det kun det ene, der sender mail
        const r = await query('INSERT IGNORE INTO traening_aflysninger (hold_id, dato, besked, af) VALUES (?, ?, ?, ?)', [alt.hold.id, dag.dato, besked, hvem(req)]);
        if (!r.affectedRows) throw fejl(409, 'Træningen er allerede aflyst');
        const svar = await giBesked(req, alt, dag, { besked });
        await query('UPDATE traening_aflysninger SET mails = ? WHERE hold_id = ? AND dato = ?', [svar.sendt, alt.hold.id, dag.dato]);
        res.status(201).json({ success: true, ...svar });
    } catch (e) { svarFejl(res, next)(e); }
});

// DELETE /api/aflysning/hold/:id/:dato → { mail, sendt, fejlet, uden }
// Træningen bliver til noget alligevel. Fik holdet mail om aflysningen, får det også mail nu.
router.delete('/hold/:id(\\d+)/:dato(\\d{4}-\\d{2}-\\d{2})', se, async (req, res, next) => {
    try {
        const alt = await hentAlt(req);
        const dag = alt.dage.find(d => d.dato === req.params.dato);
        if (!dag || !dag.aflyst) throw fejl(404, 'Træningen er ikke aflyst');
        const fikBesked = dag.aflyst.mails !== 0;
        if (fikBesked) await tjekLoft(alt.hold);
        const r = await query('DELETE FROM traening_aflysninger WHERE hold_id = ? AND dato = ?', [alt.hold.id, dag.dato]);
        if (!r.affectedRows) throw fejl(404, 'Træningen er ikke aflyst');
        res.json({ success: true, ...(fikBesked ? await giBesked(req, alt, dag, { alligevel: true }) : { mail: await mail.kanKlubSende(), sendt: 0, fejlet: 0, uden: [] }) });
    } catch (e) { svarFejl(res, next)(e); }
});

module.exports = router;
