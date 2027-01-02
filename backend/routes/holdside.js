// Holdets side set fra klubben (klubstyring): beskrivelse, billeder fra træningen og
// det, der vises om trænerne. Rettes på Træningshold; en træner med kun Fremmøde kan
// lægge billeder op og slette dem på sine egne hold, og kun dem. Selve siden, som alle kan se,
// er hold.html (routes/klubHold.js); reglerne står i config/holdside.js.
const express = require('express');
const multer = require('multer');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { maaSide, requirePage } = require('../middleware/pagePermission');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const { bevarKlub } = require('../config/tenantPools');
const { billedFileFilter, erGyldigtBillede } = require('../config/imageUpload');
const { klubMappe } = require('../config/sponsorFiler');
const s = require('../config/holdside');
const billeder = require('../config/billeder');
const traening = require('../config/traening');
const { koebenhavnNu } = require('./tournaments');

router.use(traeningLimiter, clubAdminAuth, kraevDel('traening'));

const styr = requirePage('traeningshold');
const maaStyre = (req) => maaSide(req.user, 'traeningshold');
// Træneren eller den, der styrer holdene. Kører før billedet læses ind
const se = (req, res, next) => (maaStyre(req) || maaSide(req.user, 'fremmoede')
    ? next() : res.status(403).json({ error: 'Du har ikke adgang til denne side' }));

const modtag = bevarKlub(multer({ storage: multer.memoryStorage(), fileFilter: billedFileFilter, limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('billede'));
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
const svar = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) { if (e.status) res.status(e.status).json({ error: e.message }); else next(e); }
};
async function findHold(id) {
    const h = await queryOne('SELECT id, navn, beskrivelse, saeson_slut FROM traeningshold WHERE id = ?', [id]);
    if (!h) throw s.fejl(404, 'Holdet findes ikke længere');
    return h;
}
// Et hold, der ikke er trænerens eget, svarer som et hold, der ikke findes
async function findEgetHold(req, id) {
    const h = await findHold(id);
    if (!maaStyre(req) && !await traening.erEgetHold(queryOne, h.id, req.user && req.user.id)) throw s.fejl(404, 'Holdet findes ikke længere');
    // Kladden til næste sæson er skjult for trænere, til klubben viser sæsonen
    if (!maaStyre(req) && await queryOne('SELECT id FROM traeningshold WHERE id = ? AND kladde = TRUE', [h.id])) throw s.fejl(404, 'Holdet findes ikke længere');
    return h;
}
const visBillede = (req) => (b) => ({ id: b.id, url: s.url(klubMappe(req), b.fil), bredde: b.bredde, hoejde: b.hoejde });
const visTraener = (req) => (t) => ({ noegle: t.noegle, navn: t.navn, hold: t.hold.map(h => h.navn),
    profil: t.profil ? { navn: t.profil.navn, tekst: t.profil.tekst, url: s.url(klubMappe(req), t.profil.fil) } : null });

// GET /api/holdside/hold/:id → alt, klubben retter om holdets side (en træner får ikke trænerne med)
router.get('/hold/:id(\\d+)', se, svar(async (req, res) => {
    const idag = koebenhavnNu().dato;
    const h = await findEgetHold(req, req.params.id);
    // Hvem på holdet har sagt nej til billeder? Vises dér, hvor billederne vælges
    let nej = [];
    if ((req.klubstyring || []).includes('billeder')) {
        const spillere = await query(`SELECT m.id, m.fornavn, m.efternavn, m.type, DATE_FORMAT(m.foedselsdato, '%Y-%m-%d') AS foedselsdato
            FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id WHERE hm.hold_id = ? ORDER BY m.fornavn, m.efternavn`, [h.id]);
        const valg = await billeder.hent(query, spillere.map(m => m.id));
        nej = spillere.filter(m => billeder.nej(m, valg.get(m.id) || [], idag)).map(m => `${m.fornavn} ${m.efternavn}`.trim());
    }
    res.json({ id: h.id, navn: h.navn, beskrivelse: h.beskrivelse, maks: s.MAKS_BILLEDER, nejTilBilleder: nej,
        billeder: (await s.billederFor(query, h.id)).map(visBillede(req)),
        traenere: maaStyre(req) ? (await s.traenere(query, idag)).filter(t => t.hold.some(x => x.id === h.id)).map(visTraener(req)) : [] });
}));

// PUT /api/holdside/hold/:id  { beskrivelse }
router.put('/hold/:id(\\d+)', styr, svar(async (req, res) => {
    const h = await findHold(req.params.id);
    const tekst = s.rensTekst(req.body && req.body.beskrivelse);
    if (tekst.length > s.MAKS_BESKRIVELSE) throw s.fejl(400, `Beskrivelsen er for lang (højst ${s.MAKS_BESKRIVELSE} tegn)`);
    await query('UPDATE traeningshold SET beskrivelse = ? WHERE id = ?', [tekst, h.id]);
    res.json({ success: true, beskrivelse: tekst });
}));

// POST /api/holdside/hold/:id/billeder  (multipart, felt "billede", ét ad gangen)
router.post('/hold/:id(\\d+)/billeder', se, modtag, svar(async (req, res) => {
    const h = await findEgetHold(req, req.params.id);
    if (!req.file || !erGyldigtBillede(req.file.buffer)) throw s.fejl(400, 'Filen er ikke et gyldigt billede');
    const { n } = await queryOne('SELECT COUNT(*) AS n FROM traeningshold_billeder WHERE hold_id = ?', [h.id]);
    if (Number(n) >= s.MAKS_BILLEDER) throw s.fejl(400, `Der kan højst være ${s.MAKS_BILLEDER} billeder på et hold. Slet et først`);
    const b = await s.gemBillede(req.file.buffer, klubMappe(req), 'hold');
    const r = await query('INSERT INTO traeningshold_billeder (hold_id, fil, bredde, hoejde, af) VALUES (?, ?, ?, ?, ?)', [h.id, b.fil, b.bredde, b.hoejde, hvem(req)]);
    res.status(201).json(visBillede(req)({ id: r.insertId, ...b }));
}));

// DELETE /api/holdside/billeder/:id — også filen, med det samme
router.delete('/billeder/:id(\\d+)', se, svar(async (req, res) => {
    const b = await queryOne('SELECT id, fil, hold_id FROM traeningshold_billeder WHERE id = ?', [req.params.id]);
    if (!b) throw s.fejl(404, 'Billedet er allerede slettet');
    await findEgetHold(req, b.hold_id);
    await query('DELETE FROM traeningshold_billeder WHERE id = ?', [b.id]);
    s.sletFil(klubMappe(req), b.fil);
    res.json({ success: true });
}));

// GET /api/holdside/traenere → alle klubbens trænere med det, der vises om dem
router.get('/traenere', styr, svar(async (req, res) => {
    res.json((await s.traenere(query, koebenhavnNu().dato)).map(visTraener(req)));
}));

async function findTraener(noegle) {
    const n = s.tolkNoegle(noegle);
    const t = n && (await s.traenere(query, koebenhavnNu().dato)).find(x => x.noegle === noegle);
    if (!t) throw s.fejl(404, 'Træneren findes ikke længere');
    return { ...n, ...t };
}

// PUT /api/holdside/traener/:noegle  (multipart: navn, tekst, ja, fjernBillede og evt. "billede")
router.put('/traener/:noegle', styr, modtag, svar(async (req, res) => {
    const t = await findTraener(req.params.noegle);
    const b = req.body || {};
    if (b.ja !== 'true') throw s.fejl(400, 'Sæt kryds ved, at træneren har sagt ja til at stå på holdets side');
    const navn = String(b.navn || '').replace(/\s+/g, ' ').trim().slice(0, 120) || t.navn;
    const tekst = s.rensTekst(b.tekst);
    if (tekst.length > s.MAKS_TEKST) throw s.fejl(400, `Teksten er for lang (højst ${s.MAKS_TEKST} tegn)`);
    if (req.file && !erGyldigtBillede(req.file.buffer)) throw s.fejl(400, 'Filen er ikke et gyldigt billede');
    const gammel = t.profil && t.profil.fil;
    const fil = req.file ? (await s.gemBillede(req.file.buffer, klubMappe(req), 'traener')).fil : b.fjernBillede === 'true' ? null : gammel || null;
    await query(`INSERT INTO traener_profiler (${t.felt}, navn, tekst, fil, ja_af, ja_tid) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())
                 ON DUPLICATE KEY UPDATE navn = VALUES(navn), tekst = VALUES(tekst), fil = VALUES(fil), ja_af = VALUES(ja_af), ja_tid = VALUES(ja_tid)`, [t.id, navn, tekst, fil, hvem(req)]);
    if (gammel && gammel !== fil) s.sletFil(klubMappe(req), gammel);
    res.json({ success: true });
}));

// DELETE /api/holdside/traener/:noegle — træneren vises ikke mere
router.delete('/traener/:noegle', styr, svar(async (req, res) => {
    const t = await findTraener(req.params.noegle);
    await query(`DELETE FROM traener_profiler WHERE ${t.felt} = ?`, [t.id]);
    if (t.profil) s.sletFil(klubMappe(req), t.profil.fil);
    res.json({ success: true });
}));

module.exports = router;
