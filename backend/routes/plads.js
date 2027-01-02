// "Spørg om plads" og svar på et tilbud om plads, uden login (klubstyring).
// Siderne er hold.html (spørg) og plads.html (bekræft mailen, og svar på et tilbud).
//
//   POST /api/plads/spoerg      en forespørgsel om plads på et hold "efter aftale"
//   POST /api/plads/bekraeft    linket i bekræftelsesmailen: nu går den til klubben
//   GET  /api/plads/tilbud      det tilbud, mailens link peger på
//   POST /api/plads/tilbud/svar svaret. Det er knappen på siden, der svarer, aldrig
//                               selve linket: et mailfilter, der åbner links, må
//                               ikke kunne sige ja til en udgift.
//
// Koden i linket er adgangen: kun et aftryk af den er gemt (config/tilbud.js).
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { offentligLimiter, pladsSpoergLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const tilbud = require('../config/tilbud');
const mail = require('../config/mail');
const { synkHvisBetaling } = require('./betaling');
const { koebenhavnNu } = require('./tournaments');

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const klubNavn = (req) => req.klubNavn || 'klubben';
const side = (req, fil) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/${fil}`;
const FINDES_IKKE = 'Linket virker ikke længere. Skriv til klubben, hvis du mangler et svar.';

router.use(offentligLimiter, kraevDel('traening'));

// POST /api/plads/spoerg  { hold, fornavn, efternavn, foedselsdato, kontakt_navn, mail, telefon, spillet_foer, besked }
// Gælder først, når mailen er bekræftet. Svaret er det samme, uanset om mailen er kendt.
router.post('/spoerg', pladsSpoergLimiter, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const v = tilbud.normaliserForespoergsel(req.body, idag);
        if (v.error) return res.status(400).json({ error: v.error });
        if (!await mail.kanKlubSende()) return res.status(503).json({ error: 'Der kan ikke spørges om plads her endnu. Skriv til klubben i stedet.', mailMangler: true });
        const f = v.value;
        const h = await queryOne(`SELECT id, navn FROM traeningshold WHERE navn = ? AND tilmelding_form = 'aftale' AND kladde = FALSE AND saeson_slut >= ? ORDER BY saeson_start, id LIMIT 1`,
            [String((req.body && req.body.hold) || '').slice(0, 80), idag]);
        if (!h) return res.status(404).json({ error: 'Holdet tager ikke imod forespørgsler lige nu' });
        const { n } = await queryOne("SELECT COUNT(*) AS n FROM hold_forespoergsler WHERE mail = ? AND oprettet > NOW() - INTERVAL 1 DAY", [f.mail]);
        if (Number(n) >= 5) return res.status(429).json({ error: 'Der er allerede sendt flere forespørgsler fra den mail i dag. Se i indbakken, eller skriv til klubben.' });
        const kode = tilbud.nyKode();
        const r = await query(`INSERT INTO hold_forespoergsler (hold_id, hold_navn, fornavn, efternavn, foedselsdato, kontakt_navn, mail, telefon, spillet_foer, besked, kode_aftryk)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [h.id, h.navn, f.fornavn, f.efternavn, f.foedselsdato, f.kontakt_navn, f.mail, f.telefon, f.spillet_foer, f.besked, tilbud.kodeAftryk(req.clubSubdomain, kode)]);
        const m = tilbud.bekraeftMail({ klub: klubNavn(req), f: { ...f, hold_navn: h.navn }, link: `${side(req, 'plads.html')}?f=${r.insertId}.${kode}` });
        if (!await mail.send({ til: f.mail, emne: m.emne, tekst: m.tekst })) {
            await query('DELETE FROM hold_forespoergsler WHERE id = ?', [r.insertId]);
            return res.status(503).json({ error: 'Mailen kunne ikke sendes lige nu. Prøv igen om lidt.' });
        }
        res.status(201).json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/plads/bekraeft  { n: "12.kode" } → { navn, hold } — mailen er bekræftet,
// og klubben får besked. At linket bliver åbnet to gange, gør ingenting.
router.post('/bekraeft', async (req, res, next) => {
    try {
        const n = tilbud.laesNoegle(req.body && req.body.n);
        const f = n && await queryOne(`SELECT id, hold_navn, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, besked, status, kode_aftryk FROM hold_forespoergsler WHERE id = ?`, [n.id]);
        if (!f || !tilbud.sammeAftryk(f.kode_aftryk, tilbud.kodeAftryk(req.clubSubdomain, n.kode))) return res.status(404).json({ error: FINDES_IKKE });
        if (f.status === 'ubekraeftet') {
            await query("UPDATE hold_forespoergsler SET status = 'ny' WHERE id = ? AND status = 'ubekraeftet'", [f.id]);
            // Klubbens adresse til svar (den samme, som står på klubbens mails til holdene)
            const kontakt = (await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'klub_svarmail'") || {}).setting_value || '';
            if (kontakt) {
                const m = tilbud.klubMail({ klub: klubNavn(req), f, alder: tilbud.gruppeISaeson(f.foedselsdato, { saeson_start: koebenhavnNu().dato }), link: side(req, 'traeningshold.html#forespoergsler') });
                await mail.send({ til: kontakt, emne: m.emne, tekst: m.tekst });
            }
        }
        res.json({ success: true, navn: f.fornavn, hold: f.hold_navn, klub: klubNavn(req) });
    } catch (e) { next(e); }
});

async function findTilbud(req, noegle, qOne = queryOne, laas = '') {
    const n = tilbud.laesNoegle(noegle);
    const t = n && await qOne(`SELECT ${tilbud.TILBUD} FROM hold_tilbud t WHERE t.id = ?${laas}`, [n.id]);
    if (!t || !tilbud.sammeAftryk(t.kode_aftryk, tilbud.kodeAftryk(req.clubSubdomain, n.kode))) throw fejl(404, FINDES_IKKE);
    return t;
}

// GET /api/plads/tilbud?n=12.kode → det, familien skal tage stilling til
router.get('/tilbud', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const t = await findTilbud(req, req.query.n);
        const p = t.medlem_id ? await queryOne('SELECT fornavn FROM medlemmer WHERE id = ?', [t.medlem_id])
            : await queryOne('SELECT fornavn FROM hold_forespoergsler WHERE id = ?', [t.forespoergsel_id]);
        // Sæsonens betalingsdato, når den ikke er nået
        const h = t.pris > 0 ? await queryOne("SELECT DATE_FORMAT(saeson_slut, '%Y-%m-%d') AS slut FROM traeningshold WHERE id = ?", [t.hold_id]) : null;
        const senest = h ? await require('./betaling').betalesSenest(query, h.slut) : null;
        res.set('Cache-Control', 'no-store');
        res.json({
            klub: klubNavn(req), fornavn: (p && p.fornavn) || '', hold: t.hold_navn, tider: t.tid_tekst, pris: t.pris, frist: t.frist, senest: senest && senest >= idag ? senest : null,
            status: t.status === 'aabent' && t.frist < idag ? 'udloebet' : t.status,
            kan: tilbud.kanSvares(t, idag), svar: tilbud.muligeSvar(t), maaneder: require('../config/betaling').PROEVE_MAANEDER,
            minside: (req.klubstyring || []).includes('minside')
        });
    } catch (e) { svarFejl(res, next)(e); }
});

// POST /api/plads/tilbud/svar  { n, svar: 'ja' | 'andet' | 'nej' | 'stop', besked }
router.post('/tilbud/svar', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const ud = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const t = await findTilbud(req, b.n, qOne, ' FOR UPDATE');
            return tilbud.svar(q, qOne, { id: t.id, svar: b.svar, besked: b.besked, af: 'Linket i mailen', maade: 'link', idag, synk: (q2) => synkHvisBetaling(req, q2) });
        });
        res.json({ success: true, status: ud.status });
    } catch (e) { svarFejl(res, next)(e); }
});

module.exports = router;
