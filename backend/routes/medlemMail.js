// Mail fra siden Medlemmer (klubstyring): til enkelte medlemmer, et eller flere hold
// eller hele klubben. Mailen går til medlemmets egen mail og familiens voksne: én
// mail pr. adresse, så ingen ser de andres.
//
// To slags: en praktisk besked (går til alle valgte) og et nyhedsbrev, som kan
// afmeldes for sig med et link i mailen — så den, der ikke vil have nyhedsbreve,
// stadig får at vide, at træningen er aflyst.
//
// En mail til hele klubben tager minutter at sende. Den sendes derfor efter svaret,
// og siden spørger til den (GET /). Udbyderens loft pr. dag: config/mailLoft.js.
const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { medlemLimiter, offentligLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const { koebenhavnNu } = require('./tournaments');
const { modtagere } = require('./betaling');
const mail = require('../config/mail');
const loft = require('../config/mailLoft');
const mm = require('../config/medlemMail');

const SVARMAIL = 'klub_svarmail';   // delt med mail til et hold (routes/traening.js)
const SAMTIDIGE = 4;
const GIV_OP_EFTER = 10;            // så mange fejl i træk: mailserveren er nede
const adresse = (req) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const harHold = (req) => (req.klubstyring || []).includes('traening');

// ── Afmelding af nyhedsbreve: åben, uden login (linket i mailen er adgangen) ──

const kunKlub = (req, res, next) => (req.accessMode === 'club' ? next() : res.status(404).json({ error: 'Siden findes ikke' }));
function laesKode(req, res, next) {
    req.afmeldMail = mm.laesAfmeldKode(req.clubDbName, req.params.kode);
    if (!req.afmeldMail) return res.status(404).json({ error: 'Linket virker ikke. Brug linket i det seneste nyhedsbrev, eller skriv til klubben.' });
    next();
}

router.get('/afmeld/:kode', offentligLimiter, kunKlub, laesKode, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        // Mailprogrammets egen afmeld-knap kan åbne adressen i en browser: vis siden
        if (req.accepts(['json', 'html']) === 'html') return res.redirect(302, `/afmeld-nyhedsbrev.html?n=${req.params.kode}`);
        res.json({ klub: req.klubNavn || 'klubben', mail: req.afmeldMail, afmeldt: !!await queryOne('SELECT mail FROM medlem_nyhedsbrev_fra WHERE mail = ?', [req.afmeldMail]) });
    } catch (e) { next(e); }
});

// POST = afmeld (også mailprogrammets "one-click", RFC 8058), DELETE = fortryd
router.post('/afmeld/:kode', offentligLimiter, kunKlub, laesKode, async (req, res, next) => {
    try {
        await query('INSERT IGNORE INTO medlem_nyhedsbrev_fra (mail) VALUES (?)', [req.afmeldMail]);
        res.json({ success: true });
    } catch (e) { next(e); }
});
router.delete('/afmeld/:kode', offentligLimiter, kunKlub, laesKode, async (req, res, next) => {
    try {
        await query('DELETE FROM medlem_nyhedsbrev_fra WHERE mail = ?', [req.afmeldMail]);
        res.json({ success: true });
    } catch (e) { next(e); }
});

// ── Klubbens side ──

router.use(medlemLimiter, clubAdminAuth, kraevDel('medlemmer'), requirePage('medlemmer'));

// Udsendelsen, der er i gang (eller den seneste), pr. klub. Kun i hukommelsen: efter en
// genstart står det sendte antal i medlem_mails.
const udsendelser = new Map();

// U9 før U11 før Senior
const aktuelleHold = async (req) => (harHold(req) ? (await query(
    `SELECT h.id, h.navn, SUM(hm.status = 'plads') AS spillere, SUM(hm.status = 'venteliste') AS venteliste FROM traeningshold h
     LEFT JOIN traeningshold_medlemmer hm ON hm.hold_id = h.id WHERE h.saeson_slut >= ? AND h.kladde = FALSE GROUP BY h.id, h.navn ORDER BY h.id`, [koebenhavnNu().dato])).sort((a, b) => (/^u\d/i.test(b.navn) - /^u\d/i.test(a.navn)) || a.navn.localeCompare(b.navn, 'da', { numeric: true })) : []);

// Valget → { adresser, uden, afmeldt, navn }
async function find(req, v) {
    let ids = [], holdNavne = [];
    if (v.til === 'alle') ids = (await query('SELECT id FROM medlemmer WHERE udmeldt IS NULL')).map(m => m.id);
    if (v.til === 'valgte') {
        ids = (await query(`SELECT id FROM medlemmer WHERE id IN (${v.medlemmer.map(() => '?').join(',')})`, v.medlemmer)).map(m => m.id);
        if (ids.length !== v.medlemmer.length) throw fejl(404, 'Et af medlemmerne findes ikke længere. Genindlæs siden.');
    }
    if (v.til === 'hold') {
        const hold = (await aktuelleHold(req)).filter(h => v.hold.includes(h.id));
        if (hold.length !== v.hold.length) throw fejl(404, 'Et af holdene findes ikke længere. Genindlæs siden.');
        holdNavne = hold.map(h => h.navn);
        ids = (await query(`SELECT DISTINCT hm.medlem_id AS id FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
            WHERE m.udmeldt IS NULL AND hm.hold_id IN (${v.hold.map(() => '?').join(',')})${v.venteliste ? '' : " AND hm.status = 'plads'"}`, v.hold)).map(m => m.id);
    }
    const til = await modtagere(query, ids);
    const alle = [...new Set([...til.values()].flat())];
    const fra = v.nyhedsbrev ? new Set((await query('SELECT mail FROM medlem_nyhedsbrev_fra')).map(r => r.mail.toLowerCase())) : new Set();
    const adresser = alle.filter(a => !fra.has(a));
    return { adresser, medlemmer: ids.length, uden: ids.filter(id => !(til.get(id) || []).length).length, afmeldt: alle.length - adresser.length, navn: mm.modtagerNavn(v, holdNavne) };
}

// GET /api/medlem-mail → { mail, svarTil, hold, personer, sidst, igang }
router.get('/', async (req, res, next) => {
    try {
        const [svar, hold, personer, sidst] = await Promise.all([
            queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [SVARMAIL]),
            aktuelleHold(req),
            query("SELECT id, TRIM(CONCAT(fornavn, ' ', efternavn)) AS navn FROM medlemmer WHERE udmeldt IS NULL ORDER BY fornavn, efternavn, id"),
            query(`SELECT DATE_FORMAT(CONVERT_TZ(sendt, @@session.time_zone, '+00:00'), '%Y-%m-%dT%H:%i:%sZ') AS sendt, af, til, emne, antal, ialt
                   FROM medlem_mails WHERE ialt IS NOT NULL ORDER BY id DESC LIMIT 5`)
        ]);
        const u = udsendelser.get(req.clubDbName);
        res.json({
            mail: await mail.kanKlubSende(), svarTil: (svar && svar.setting_value) || '', afsender: await mail.klubAdresse(), sidst, personer,
            hold: hold.map(h => ({ id: h.id, navn: h.navn, spillere: Number(h.spillere) || 0, venteliste: Number(h.venteliste) || 0 })),
            igang: u ? { id: u.id, sendt: u.sendt, fejlet: u.fejlet, ialt: u.ialt, faerdig: u.faerdig } : null
        });
    } catch (e) { next(e); }
});

// POST /api/medlem-mail/modtagere  { til, … } → hvem får den, før der trykkes send. plads: null = intet loft
router.post('/modtagere', async (req, res, next) => {
    try {
        const v = mm.tolkModtagere(req.body);
        if (v.error) throw fejl(400, v.error);
        const m = await find(req, v.value);
        res.json({ modtagere: m.adresser.length, medlemmer: m.medlemmer, uden: m.uden, afmeldt: m.afmeldt, plads: await loft.plads(await mail.konto(v.value)) });
    } catch (e) { svarFejl(res, next)(e); }
});

// POST /api/medlem-mail  { til, …, emne, tekst, svarTil } → 202 { id, ialt }. Sendes bagefter.
router.post('/', async (req, res, next) => {
    const klubDb = req.clubDbName;
    let u = null;
    try {
        if (!await mail.kanKlubSende()) throw fejl(503, 'Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.');
        const v = mm.tolkModtagere(req.body), b = mm.tolkBesked(req.body);
        if (v.error || b.error) throw fejl(400, v.error || b.error);
        const foer = udsendelser.get(klubDb);
        if (foer && !foer.faerdig) throw fejl(409, 'Klubben er ved at sende en mail. Vent, til den er færdig.');
        // Pladsen tages med det samme, så to tryk lige efter hinanden ikke giver to udsendelser
        u = { id: null, sendt: 0, fejlet: 0, ialt: 0, faerdig: false };
        udsendelser.set(klubDb, u);

        const m = await find(req, v.value);
        const { emne, tekst, svarTil } = b.value;
        if (!m.adresser.length) throw fejl(400, m.afmeldt ? 'Alle modtagerne har afmeldt nyhedsbreve' : 'Ingen af modtagerne har en mailadresse');
        if (await queryOne('SELECT id FROM medlem_mails WHERE til = ? AND emne = ? AND ialt = ? AND sendt > NOW() - INTERVAL 10 MINUTE LIMIT 1', [m.navn, emne, m.adresser.length])) {
            throw fejl(429, 'Den mail er lige sendt. Vent ti minutter, eller ret emnet, hvis den skal sendes igen.');
        }
        const konto = await mail.konto(v.value);
        const plads = await loft.plads(konto);
        if (plads !== null && m.adresser.length > plads) {
            throw fejl(429, `Mailen går til ${m.adresser.length} adresser, og der kan kun sendes ${plads} mere lige nu. Vælg færre, prøv igen i morgen, eller ${konto ? 'ret "Mails pr. dag" under Indstillinger → Mail' : 'skriv til BadmintonApp'}.`);
        }

        await query('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [SVARMAIL, svarTil]);
        u.id = (await query('INSERT INTO medlem_mails (af, til, emne, antal, ialt) VALUES (?, ?, ?, 0, ?)',
            [String((req.user && req.user.username) || '').slice(0, 100), m.navn, emne, m.adresser.length])).insertId;
        u.ialt = m.adresser.length;
        const klub = req.klubNavn || 'klubben';
        const { nyhedsbrev, til } = v.value;
        const bund = `Sendt ${til === 'hold' ? `til ${m.navn} ` : ''}fra ${klub}.${await mail.svarLinje(svarTil)}`;
        const rod = adresse(req);
        const lav = (a) => {
            const ud = { til: a, emne: `${klub}: ${emne}`, tekst: `${tekst}\n\n—\n${bund}`, svarTil: svarTil || undefined };
            if (!nyhedsbrev) return ud;
            const kode = mm.lavAfmeldKode(klubDb, a);
            return { ...ud, nyhedsbrev: true, afmeld: `${rod}/api/medlem-mail/afmeld/${kode}`,
                tekst: `${ud.tekst}\n\nVil du ikke have nyhedsbreve fra ${klub}? Afmeld her:\n${rod}/afmeld-nyhedsbrev.html?n=${kode}\nDu får stadig praktiske beskeder, fx om aflyst træning.` };
        };
        res.status(202).json({ success: true, id: u.id, ialt: u.ialt });
        loft.reserver(u.ialt, konto);
        send(u, m.adresser, lav, konto).catch(e => console.error('[mail] udsendelsen stoppede:', e.message));
    } catch (e) {
        if (u && !res.headersSent) udsendelser.delete(klubDb);
        svarFejl(res, next)(e);
    }
});

// Sender til alle adresserne, få ad gangen. Kører videre efter svaret (samme klub-database).
async function send(u, adresser, lav, konto) {
    const koe = [...adresser];
    let iTraek = 0;
    const arbejder = async () => {
        while (koe.length && iTraek < GIV_OP_EFTER) {
            const a = koe.shift();
            const ok = await mail.send(lav(a));
            loft.frigiv(1, konto);
            if (ok) { u.sendt++; iTraek = 0; } else { u.fejlet++; iTraek++; }
            if (u.sendt && u.sendt % 25 === 0) await query('UPDATE medlem_mails SET antal = GREATEST(antal, ?) WHERE id = ?', [u.sendt, u.id]).catch(() => {});
        }
    };
    try {
        await Promise.all(Array.from({ length: SAMTIDIGE }, arbejder));
        loft.frigiv(koe.length, konto);
        u.fejlet += koe.length;   // gav op: resten er heller ikke sendt
        await query('UPDATE medlem_mails SET antal = ? WHERE id = ?', [u.sendt, u.id]);
    } finally { u.faerdig = true; }
}

module.exports = router;
