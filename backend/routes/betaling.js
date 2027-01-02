// Betaling (klubstyring, etape 5): kassererens side. Hvem mangler at betale
// kontingent eller et arrangement (routes/arrangementer.js), "Marker betalt" og
// rykker på mail. Hver betaling og tilbagebetaling er også en post med sin egen dato
// (betalingskrav_poster); af dem laver browseren filen til klubbens
// regnskabsprogram (frontend/js/regnskab-fil.js).
// Reglerne for pris og rabat står i config/betaling.js.
//
// Der er ingen kobling til MobilePay: medlemmet betaler til klubbens nummer med
// en tekst (K-1041), og kassereren markerer betalingen her.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { betalingLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const betaling = require('../config/betaling');
const UBETALT_AAR = require('../config/medlemSletning').FRISTER.ubetaltAar;   // så et slettet krav ikke opstår igen
const mail = require('../config/mail');
const { tolkDato } = require('../config/medlemmer');
const { koebenhavnNu } = require('./tournaments');
const fritagelse = require('../config/fritagelse');
const traening = require('../config/traening');

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const fejl = (status, tekst, ekstra) => Object.assign(new Error(tekst), { status }, ekstra);
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message, ...(e.mailMangler ? { mailMangler: true } : {}) }) : next(e));
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);

const KRAV = `k.id, k.medlem_id, k.medlem_navn, k.hold_id, k.hold_navn, k.saeson, k.fuld_pris, k.rabat, k.betalt,
    ${D('k.betalt_dato')} AS betalt_dato, k.betalt_maade, DATE_FORMAT(k.rykket, '%Y-%m-%d') AS rykket,
    k.arrangement_id, k.tilbagebetalt, ${D('k.tilbage_dato')} AS tilbage_dato, ${D('sb.forfalder')} AS forfalder`;
// Sæsonens betalingsdato (saeson_betaling) gælder kontingent, ikke arrangementer
const KRAV_FRA = 'betalingskrav k LEFT JOIN saeson_betaling sb ON sb.saeson = k.saeson AND k.arrangement_id = 0';

// Kravene følger holdene: et medlem med plads på et hold med en pris har et krav
// for sæsonen. Kaldes, når nogen får en plads, når et hold gemmes, og når
// kassereren åbner siden — så er kravene der også for hold, der fik en pris, efter
// at medlemmerne var sat på. Et krav, der ikke er betalt noget på, følger holdets
// pris; er holdet blevet gratis, er der intet krav. Et krav fra et ja til et tilbud
// (pris_fast) bliver aldrig dyrere end tilbuddet, men følger med, når prisen sættes ned.
async function synkKrav(q) {
    await q(`INSERT IGNORE INTO betalingskrav (medlem_id, medlem_navn, hold_id, hold_navn, saeson, saeson_start, fuld_pris, rabat)
             SELECT hm.medlem_id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)), h.id, h.navn, ${betaling.SAESON_SQL('h.saeson_slut')}, h.saeson_start, h.pris, h.rabat
             FROM traeningshold_medlemmer hm JOIN traeningshold h ON h.id = hm.hold_id JOIN medlemmer m ON m.id = hm.medlem_id
             WHERE hm.status = 'plads' AND h.pris > 0 AND h.saeson_slut >= CURDATE() - INTERVAL ${UBETALT_AAR} YEAR`);
    await q(`UPDATE betalingskrav k JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
             SET k.fuld_pris = IF(k.pris_fast, LEAST(k.fuld_pris, h.pris), h.pris), k.rabat = h.rabat, k.hold_navn = h.navn
             WHERE k.betalt = 0 AND h.pris > 0 AND (k.fuld_pris <> IF(k.pris_fast, LEAST(k.fuld_pris, h.pris), h.pris) OR k.rabat <> h.rabat OR k.hold_navn <> h.navn)`);
    await q(`DELETE k FROM betalingskrav k JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
             WHERE k.betalt = 0 AND h.pris = 0`);
    await q(`UPDATE betalingskrav k JOIN medlemmer m ON m.id = k.medlem_id SET k.medlem_navn = TRIM(CONCAT(m.fornavn, ' ', m.efternavn))
             WHERE k.medlem_navn <> TRIM(CONCAT(m.fornavn, ' ', m.efternavn))`);
    await synkArrangementer(q);
}

// Hvilke af medlemmernes krav forsvinder, hvis de melder sig fra holdet i dag? → Set af id
// (reglen: betaling.bortfalder). Tiden på holdet regnes fra kravet, som opstår, når man får
// pladsen, og tidligst fra holdets første træning: en tidlig tilmelding eller tid på
// ventelisten tæller ikke. Kravets dato og ikke tilmeldingens: ellers kunne man starte
// forfra ved at melde sig fra og til igen.
async function kanBortfalde(q, medlemIder, idag) {
    if (!medlemIder.length) return new Set();
    const krav = await q(`SELECT k.id, k.hold_id, k.arrangement_id, k.betalt, ${D('k.oprettet')} AS oprettet, ${D('h.saeson_start')} AS saeson_start, ${D('h.saeson_slut')} AS saeson_slut
        FROM betalingskrav k JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
        WHERE k.arrangement_id = 0 AND k.betalt = 0 AND k.medlem_id IN (${medlemIder.map(() => '?').join(',')})`, medlemIder);
    if (!krav.length) return new Set();
    const tider = await q('SELECT hold_id, ugedag FROM traeningshold_tider');
    const fridage = await q(`SELECT ${D('fra')} AS fra, ${D('til')} AS til FROM traening_fridage`);
    return new Set(krav.filter(k => {
        const fra = k.oprettet > k.saeson_start ? k.oprettet : k.saeson_start;
        const dage = traening.traeningsdage(k, tider.filter(t => t.hold_id === k.hold_id), fridage, fra, betaling.plusMaaneder(fra, 4));
        return betaling.bortfalder(k, dage[0] || fra, idag);
    }).map(k => k.id));
}

// Medlemmet melder sig fra et hold
async function fjernVedFramelding(q, holdId, medlemId, idag) {
    const ider = [...await kanBortfalde(q, [medlemId], idag)];
    if (ider.length) await q(`DELETE FROM betalingskrav WHERE hold_id = ? AND betalt = 0 AND id IN (${ider.map(() => '?').join(',')})`, [holdId, ...ider]);
}

// Kravene til arrangementer følger tilmeldingerne (reglen står i config/arrangementer.js):
// en plads giver et krav. Er man meldt fra, eller er arrangementet aflyst, forsvinder et
// ubetalt krav, og et betalt får prisen 0, så beløbet står til tilbagebetaling.
async function synkArrangementer(q) {
    const saesonStart = "CONCAT(YEAR(a.start) - IF(MONTH(a.start) < 7, 1, 0), '-07-01')";
    // Navn og sæson først: sæsonen er en del af nøglen, så en flyttet dato ikke giver to krav
    await q(`UPDATE betalingskrav k JOIN arrangementer a ON a.id = k.arrangement_id
             SET k.hold_navn = a.navn, k.saeson = ${betaling.SAESON_SQL('a.start')}, k.saeson_start = ${saesonStart}
             WHERE k.hold_navn <> a.navn OR k.saeson_start <> ${saesonStart}`);
    await q(`INSERT INTO betalingskrav (medlem_id, medlem_navn, hold_id, hold_navn, saeson, saeson_start, fuld_pris, arrangement_id)
             SELECT t.medlem_id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)), 0, a.navn, ${betaling.SAESON_SQL('a.start')}, ${saesonStart}, a.pris, a.id
             FROM arrangement_tilmeldinger t JOIN arrangementer a ON a.id = t.arrangement_id JOIN medlemmer m ON m.id = t.medlem_id
             WHERE t.status = 'plads' AND a.pris > 0 AND a.aflyst = FALSE
             ON DUPLICATE KEY UPDATE fuld_pris = IF(betalingskrav.fuld_pris = 0 OR betalingskrav.betalt = 0, VALUES(fuld_pris), betalingskrav.fuld_pris)`);
    const tilmeldt = "LEFT JOIN arrangement_tilmeldinger t ON t.arrangement_id = a.id AND t.medlem_id = k.medlem_id AND t.status = 'plads'";
    await q(`DELETE k FROM betalingskrav k JOIN arrangementer a ON a.id = k.arrangement_id ${tilmeldt}
             WHERE k.betalt = 0 AND (t.id IS NULL OR a.aflyst = TRUE OR a.pris = 0)`);
    // Er medlemmet slettet helt, er der ingen at betale tilbage til: det betalte står som betalt
    await q(`UPDATE betalingskrav k JOIN arrangementer a ON a.id = k.arrangement_id JOIN medlemmer m ON m.id = k.medlem_id ${tilmeldt}
             SET k.fuld_pris = 0 WHERE k.betalt > 0 AND k.fuld_pris > 0 AND (t.id IS NULL OR a.aflyst = TRUE)`);
}

// Kun når klubben har betaling slået til
const synkHvisBetaling = (req, q) => ((req.klubstyring || []).includes('betaling') ? synkKrav(q) : null);

const mobilepayNummer = async (q = query) => ((await q("SELECT setting_value FROM settings WHERE setting_key = 'mobilepay_nummer'"))[0] || {}).setting_value || '';

// Kravene med det regnede beløb: pris efter rabat og hvad der mangler
async function hentKrav(q = query, hvor = '', vaerdier = []) {
    const liste = await q(`SELECT ${KRAV} FROM ${KRAV_FRA} ${hvor} ORDER BY k.id`, vaerdier);
    const idag = koebenhavnNu().dato;
    const fri = await fritagelse.hent(q, vaerdier.length ? [...new Set(liste.map(k => k.medlem_id))] : null);
    for (const k of liste) k.fritaget = (fritagelse.gaelder(fri, k) || {}).aarsag || null;
    const regnet = betaling.beregnAlle(liste);
    return liste.map(k => {
        const r = regnet.get(k.id);
        return { ...k, fritagetKr: r.fritaget, rabat: r.rabat, kanRabat: !!k.rabat, pris: r.pris, rest: r.rest, senere: r.rest > 0 && betaling.senere(k, idag), tilbage: betaling.tilbage(k, r.pris), tekst: betaling.tekst(k.id), navn: k.medlem_navn };
    });
}

// Alle et medlems krav i en sæson skal med, når beløbet regnes ud — derfor hentes de samlet
const kravForMedlemmer = (q, ider) => (ider.length ? hentKrav(q, `WHERE k.medlem_id IN (${ider.map(() => '?').join(',')})`, ider) : []);

// En bevægelse på et krav: penge ind, eller minus, når klubben betaler tilbage
const skrivPost = (q, { kravId, dato, beloeb, maade, af }) =>
    q('INSERT INTO betalingskrav_poster (krav_id, dato, beloeb, maade, af) VALUES (?, ?, ?, ?, ?)', [kravId, dato, beloeb, maade || '', af || '']);

// Betalingsdatoerne for denne og næste sæson: [{ saeson, dato | null }]
async function betalingsdatoer(q, idag) {
    const nu = betaling.saeson(idag), saesoner = [nu, fritagelse.plusSaeson(nu)];
    const r = await q(`SELECT saeson, ${D('forfalder')} AS dato FROM saeson_betaling WHERE saeson IN (?, ?)`, saesoner);
    return saesoner.map(s => ({ saeson: s, dato: (r.find(x => x.saeson === s) || {}).dato || null }));
}
// Betalingsdatoen for sæsonen, en dag ligger i (fx holdets sidste dag) → dato eller null
const betalesSenest = async (q, dag) => ((await q(`SELECT ${D('forfalder')} AS dato FROM saeson_betaling WHERE saeson = ?`, [betaling.saeson(dag)]))[0] || {}).dato || null;

const gemteKonti = async () => {
    const r = await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'regnskab_konti'");
    try { return betaling.tolkKonti(JSON.parse(r.setting_value)).konti || {}; } catch { return {}; }
};

module.exports = router;
module.exports.skrivPost = skrivPost;
module.exports.synkKrav = synkKrav;
module.exports.kanBortfalde = kanBortfalde;
module.exports.fjernVedFramelding = fjernVedFramelding;
module.exports.synkHvisBetaling = synkHvisBetaling;
module.exports.hentKrav = hentKrav;
module.exports.kravForMedlemmer = kravForMedlemmer;
module.exports.mobilepayNummer = mobilepayNummer;
module.exports.betalingsdatoer = betalingsdatoer;
module.exports.betalesSenest = betalesSenest;

router.use(betalingLimiter, clubAdminAuth, kraevDel('betaling'), requirePage('betaling'));

// GET /api/betaling → { mobilepay, mail, krav: [...], sum: { mangler, betalt, medlemmer } }
router.get('/', async (req, res, next) => {
    try {
        await transaktion(({ query: q }) => synkKrav(q));
        const [krav, paa, mails] = await Promise.all([
            hentKrav(),
            query(`SELECT hold_id, 0 AS arrangement_id, medlem_id FROM traeningshold_medlemmer WHERE status = 'plads'
                   UNION ALL SELECT 0, arrangement_id, medlem_id FROM arrangement_tilmeldinger WHERE status = 'plads'`),
            // Kan medlemmet rykkes på mail? Egen mail, en forælders eller et login til familien
            query(`SELECT m.id FROM medlemmer m WHERE m.mail <> ''
                   OR EXISTS (SELECT 1 FROM medlem_kontakter c WHERE c.familie_id = m.familie_id AND c.mail <> '')
                   OR EXISTS (SELECT 1 FROM medlem_login_familier lf WHERE lf.familie_id = m.familie_id)`)
        ]);
        const staar = new Set(paa.map(p => `${p.hold_id}:${p.arrangement_id}:${p.medlem_id}`));
        const harMail = new Set(mails.map(m => m.id));
        // "Mangler" er det, der skulle være betalt. Det, der først skal betales senere, står for sig
        const mangler = krav.filter(k => k.rest > 0 && !k.senere);
        res.json({
            idag: koebenhavnNu().dato, betalingsdatoer: await betalingsdatoer(query, koebenhavnNu().dato), mobilepay: await mobilepayNummer(), mail: await mail.kanKlubSende(), maader: betaling.MAADER,
            krav: krav.map(({ medlem_navn, ...k }) => ({ ...k, paaHold: staar.has(`${k.hold_id}:${k.arrangement_id}:${k.medlem_id}`), harMail: harMail.has(k.medlem_id) })),
            sum: { mangler: mangler.reduce((s, k) => s + k.rest, 0), senere: krav.filter(k => k.senere).reduce((s, k) => s + k.rest, 0), betalt: krav.reduce((s, k) => s + betaling.netto(k), 0),
                tilbage: krav.reduce((s, k) => s + k.tilbage, 0), medlemmer: new Set(mangler.map(k => k.medlem_id)).size }
        });
    } catch (error) {
        next(error);
    }
});

// PUT /api/betaling/mobilepay  { nummer } — klubbens MobilePay-nummer ('' fjerner det)
router.put('/mobilepay', async (req, res, next) => {
    try {
        const v = betaling.tolkNummer(req.body && req.body.nummer);
        if (v.error) return res.status(400).json({ error: v.error });
        await query(`INSERT INTO settings (setting_key, setting_value) VALUES ('mobilepay_nummer', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`, [v.nummer]);
        res.json({ success: true, mobilepay: v.nummer });
    } catch (error) {
        next(error);
    }
});

// PUT /api/betaling/dato  { saeson, dato } — dagen, sæsonens kontingent senest skal betales ('' fjerner den)
router.put('/dato', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const nu = betaling.saeson(idag);
        const v = betaling.normaliserBetalingsdato(req.body, idag, [nu, fritagelse.plusSaeson(nu)]);
        if (v.error) return res.status(400).json({ error: v.error });
        if (v.value.dato) await query('INSERT INTO saeson_betaling (saeson, forfalder, af) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE forfalder = VALUES(forfalder), af = VALUES(af)', [v.value.saeson, v.value.dato, hvem(req)]);
        else await query('DELETE FROM saeson_betaling WHERE saeson = ?', [v.value.saeson]);
        res.json({ success: true, betalingsdatoer: await betalingsdatoer(query, idag) });
    } catch (error) {
        next(error);
    }
});

// GET /api/betaling/regnskab?fra=&til= → { konti, poster: [{ dato, beloeb, maade, tekst, navn, hold_navn, saeson }] }
// Pengene ind (og ud) i perioden, ældste først
router.get('/regnskab', async (req, res, next) => {
    try {
        const fra = tolkDato(req.query.fra), til = tolkDato(req.query.til);
        if (!fra || !til || fra > til) return res.status(400).json({ error: 'Vælg en periode, hvor første dag ligger før sidste dag' });
        const poster = await query(`SELECT p.krav_id, ${D('p.dato')} AS dato, p.beloeb, p.maade, k.medlem_navn AS navn, k.hold_navn, k.saeson
            FROM betalingskrav_poster p JOIN betalingskrav k ON k.id = p.krav_id WHERE p.dato BETWEEN ? AND ? ORDER BY p.dato, p.id`, [fra, til]);
        res.json({ konti: await gemteKonti(), poster: poster.map(({ krav_id, ...p }) => ({ ...p, tekst: betaling.tekst(krav_id) })) });
    } catch (error) {
        next(error);
    }
});

// PUT /api/betaling/konti  { indtaegt, mobilepay, bank, kontant } — kontonumre i klubbens regnskabsprogram
router.put('/konti', async (req, res, next) => {
    try {
        const v = betaling.tolkKonti(req.body);
        if (v.error) return res.status(400).json({ error: v.error });
        await query(`INSERT INTO settings (setting_key, setting_value) VALUES ('regnskab_konti', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`, [JSON.stringify(v.konti)]);
        res.json({ success: true, konti: v.konti });
    } catch (error) {
        next(error);
    }
});

// POST /api/betaling/krav/:id/betalt  { dato, maade } — det, der mangler på kravet, er betalt
router.post('/krav/:id(\\d+)/betalt', async (req, res, next) => {
    try {
        const b = req.body || {};
        const idag = koebenhavnNu().dato;
        const dato = b.dato ? tolkDato(b.dato) : idag;
        if (!dato || dato > idag) return res.status(400).json({ error: 'Datoen kan ikke læses, eller ligger efter i dag' });
        const maade = betaling.MAADER.includes(b.maade) ? b.maade : 'mobilepay';
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const k = await qOne('SELECT id, medlem_id FROM betalingskrav WHERE id = ? FOR UPDATE', [req.params.id]);
            if (!k) throw fejl(404, 'Kravet findes ikke længere');
            const mit = (await kravForMedlemmer(q, [k.medlem_id])).find(x => x.id === k.id);
            if (!(mit.rest > 0)) throw fejl(400, 'Der mangler ikke noget på dette krav');
            await q('UPDATE betalingskrav SET betalt = betalt + ?, betalt_dato = ?, betalt_maade = ?, betalt_af = ? WHERE id = ?', [mit.rest, dato, maade, hvem(req), k.id]);
            await skrivPost(q, { kravId: k.id, dato, beloeb: mit.rest, maade, af: hvem(req) });
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/betaling/krav/:id/tilbage — pengene er betalt tilbage efter en framelding eller aflysning
router.post('/krav/:id(\\d+)/tilbage', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const k = await qOne('SELECT id, medlem_id, betalt_maade FROM betalingskrav WHERE id = ? FOR UPDATE', [req.params.id]);
            if (!k) throw fejl(404, 'Kravet findes ikke længere');
            const mit = (await kravForMedlemmer(q, [k.medlem_id])).find(x => x.id === k.id);
            // Fritaget, efter at der var betalt: kassereren vælger selv at betale tilbage
            const beloeb = mit.tilbage || (mit.fritaget ? Math.max(0, betaling.netto(mit)) : 0);
            if (!(beloeb > 0)) throw fejl(400, 'Der er ikke noget at betale tilbage');
            await q('UPDATE betalingskrav SET tilbagebetalt = tilbagebetalt + ?, tilbage_dato = ?, betalt_af = ? WHERE id = ?', [beloeb, idag, hvem(req), k.id]);
            await skrivPost(q, { kravId: k.id, dato: idag, beloeb: -beloeb, maade: k.betalt_maade, af: hvem(req) });
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/betaling/krav/:id/tilbage — fortryd: pengene er ikke betalt tilbage alligevel
router.delete('/krav/:id(\\d+)/tilbage', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const r = await q('UPDATE betalingskrav SET tilbagebetalt = 0, tilbage_dato = NULL, betalt_af = ? WHERE id = ? AND tilbagebetalt > 0', [hvem(req), req.params.id]);
            if (!r.affectedRows) throw fejl(404, 'Kravet findes ikke længere, eller er ikke betalt tilbage');
            await q('DELETE FROM betalingskrav_poster WHERE krav_id = ? AND beloeb < 0', [req.params.id]);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/betaling/krav/:id/betalt — fortryd den seneste indbetaling på kravet.
// Er der betalt ad flere gange, bliver de tidligere stående; er pengene betalt tilbage,
// fortrydes tilbagebetalingen først (DELETE .../tilbage).
router.delete('/krav/:id(\\d+)/betalt', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const k = await qOne('SELECT id, betalt, tilbagebetalt FROM betalingskrav WHERE id = ? FOR UPDATE', [req.params.id]);
            if (!k || !(k.betalt > 0)) throw fejl(404, 'Kravet findes ikke længere, eller er ikke markeret som betalt');
            if (k.tilbagebetalt > 0) throw fejl(400, 'Pengene er betalt tilbage. Fortryd tilbagebetalingen først.');
            const poster = await q("SELECT id, beloeb, DATE_FORMAT(dato, '%Y-%m-%d') AS dato, maade FROM betalingskrav_poster WHERE krav_id = ? AND beloeb > 0 ORDER BY id DESC", [k.id]);
            const [sidste, foer] = poster;
            // Uden poster (eller poster, der ikke passer med kravet): alt fortrydes, som før
            const rest = sidste && poster.reduce((s, x) => s + x.beloeb, 0) === k.betalt ? k.betalt - sidste.beloeb : 0;
            if (rest > 0) {
                await q('UPDATE betalingskrav SET betalt = ?, betalt_dato = ?, betalt_maade = ?, betalt_af = ? WHERE id = ?', [rest, foer.dato, foer.maade, hvem(req), k.id]);
                await q('DELETE FROM betalingskrav_poster WHERE id = ?', [sidste.id]);
            } else {
                await q("UPDATE betalingskrav SET betalt = 0, betalt_dato = NULL, betalt_maade = '', betalt_af = ? WHERE id = ?", [hvem(req), k.id]);
                await q('DELETE FROM betalingskrav_poster WHERE krav_id = ?', [k.id]);
            }
            // Meldt fra, og der var slet ikke betalt: så er der intet krav
            await q('DELETE FROM betalingskrav WHERE id = ? AND arrangement_id > 0 AND fuld_pris = 0 AND betalt = 0', [k.id]);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/betaling/krav/:id — kravet er en fejl (fx sat på det forkerte hold).
// Kun når der ikke er betalt på det, og medlemmet ikke står på holdet mere —
// ellers ville det bare opstå igen.
router.delete('/krav/:id(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const k = await qOne('SELECT id, medlem_id, hold_id, arrangement_id, betalt FROM betalingskrav WHERE id = ? FOR UPDATE', [req.params.id]);
            if (!k) throw fejl(404, 'Kravet findes ikke længere');
            if (k.betalt > 0) throw fejl(400, 'Der er betalt på kravet. Fortryd betalingen først.');
            if (await qOne("SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [k.hold_id, k.medlem_id])) {
                throw fejl(400, 'Medlemmet står stadig på holdet. Tag medlemmet af holdet først.');
            }
            if (k.arrangement_id && await qOne("SELECT id FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ? AND status = 'plads'", [k.arrangement_id, k.medlem_id])) {
                throw fejl(400, 'Medlemmet er stadig tilmeldt. Tag medlemmet af arrangementet først.');
            }
            await q('DELETE FROM betalingskrav WHERE id = ?', [k.id]);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// ── Fritaget for kontingent (config/fritagelse.js) ──

// Medlemmets hold med en pris, som ikke er slut: dem, der kan fritages hver for sig
const holdMedPris = (q, medlemId, idag) => q(
    `SELECT DISTINCT h.id, h.navn, h.pris, ${betaling.SAESON_SQL('h.saeson_slut')} AS saeson FROM traeningshold h
      WHERE h.pris > 0 AND h.saeson_slut >= ? AND (EXISTS (SELECT 1 FROM traeningshold_medlemmer hm WHERE hm.hold_id = h.id AND hm.medlem_id = ?)
            OR EXISTS (SELECT 1 FROM betalingskrav k WHERE k.hold_id = h.id AND k.medlem_id = ?)) ORDER BY h.navn, h.id`, [idag, medlemId, medlemId]);

async function findMedlem(q, id) {
    const [m] = await q("SELECT id, TRIM(CONCAT(fornavn, ' ', efternavn)) AS navn FROM medlemmer WHERE id = ? FOR UPDATE", [id]);
    if (!m) throw fejl(404, 'Medlemmet findes ikke længere');
    return m;
}

// GET /api/betaling/fritagelse/:medlemId → { navn, saesoner: [nu, næste], hold, fritagelse: { aarsag, hold: 'alle' | [id], til } | null }
router.get('/fritagelse/:medlemId(\\d+)', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const nu = betaling.saeson(idag);
        const id = Number(req.params.medlemId);
        const m = await findMedlem(query, id);
        const mine = (await fritagelse.hent(query, [id])).filter(r => !r.til_saeson || r.til_saeson >= nu);
        const alle = mine.find(r => r.hold_id === 0);
        res.json({
            navn: m.navn, saesoner: [nu, fritagelse.plusSaeson(nu)], hold: await holdMedPris(query, id, idag),
            fritagelse: !mine.length ? null : alle ? { aarsag: alle.aarsag, hold: 'alle', til: alle.til_saeson } : { aarsag: mine[0].aarsag, hold: mine.map(r => r.hold_id), til: null }
        });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/betaling/fritagelse/:medlemId  { aarsag, hold: 'alle' | [id], til } — erstatter den, der gælder nu
router.put('/fritagelse/:medlemId(\\d+)', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const v = fritagelse.normaliser(req.body, idag);
        if (v.error) return res.status(400).json({ error: v.error });
        const { aarsag, hold, til } = v.value;
        await transaktion(async ({ query: q }) => {
            const m = await findMedlem(q, Number(req.params.medlemId));
            const mulige = await holdMedPris(q, m.id, idag);
            const valgt = hold && mulige.filter(h => hold.includes(h.id));
            if (hold && valgt.length !== hold.length) throw fejl(400, 'Medlemmet er ikke på alle de valgte hold længere. Åbn siden igen.');
            await fritagelse.stop(q, m.id, idag);
            const raekker = hold ? valgt.map(h => [h.id, h.saeson, h.saeson]) : [[0, betaling.saeson(idag), til]];
            for (const [holdId, fra, slut] of raekker) {
                await q('INSERT INTO medlem_fritagelser (medlem_id, hold_id, aarsag, fra_saeson, til_saeson, af) VALUES (?, ?, ?, ?, ?, ?)', [m.id, holdId, aarsag, fra, slut, hvem(req)]);
            }
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/betaling/fritagelse/:medlemId — fra og med denne sæson skal der betales igen
router.delete('/fritagelse/:medlemId(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const m = await findMedlem(q, Number(req.params.medlemId));
            await fritagelse.stop(q, m.id, koebenhavnNu().dato);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// Hvem får mail om et medlem: medlemmets egen mail, forældrene og dem med login til familien
async function modtagere(q, medlemIder) {
    if (!medlemIder.length) return new Map();
    const ind = medlemIder.map(() => '?').join(',');
    const r = await q(`SELECT m.id AS medlem_id, m.mail FROM medlemmer m WHERE m.id IN (${ind}) AND m.mail <> ''
                       UNION SELECT m.id, c.mail FROM medlemmer m JOIN medlem_kontakter c ON c.familie_id = m.familie_id WHERE m.id IN (${ind}) AND c.mail <> ''
                       UNION SELECT m.id, g.mail FROM medlemmer m JOIN medlem_login_familier lf ON lf.familie_id = m.familie_id JOIN medlem_logins g ON g.id = lf.login_id WHERE m.id IN (${ind})`,
        [...medlemIder, ...medlemIder, ...medlemIder]);
    const ud = new Map();
    for (const x of r) ud.set(x.medlem_id, [...new Set([...(ud.get(x.medlem_id) || []), String(x.mail).toLowerCase()])]);
    return ud;
}
module.exports.modtagere = modtagere;

// Rykkere, der sendes i baggrunden lige nu (pr. klub), og hvor mange der sendes, mens siden venter
const rykkerIgang = new Set();
const RYKKER_STRAKS = 5;

// POST /api/betaling/rykker  { medlemmer: [id, …] } → { sendt, uden }, eller 202 { sendes, uden } når der er mange
// Én mail pr. medlem til familiens voksne, med det, der mangler. Lukket, indtil
// serveren kan sende mail.
router.post('/rykker', async (req, res, next) => {
    try {
        if (!await mail.kanKlubSende()) throw fejl(503, 'Der kan ikke sendes rykkere endnu, fordi mail ikke er sat op på serveren.', { mailMangler: true });
        const ider = [...new Set((Array.isArray(req.body && req.body.medlemmer) ? req.body.medlemmer : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 500);
        if (!ider.length) return res.status(400).json({ error: 'Vælg, hvem der skal have en rykker' });
        // Det, der først skal betales senere (sæsonens betalingsdato), rykkes der ikke for
        const alle = (await kravForMedlemmer(query, ider)).filter(k => k.rest > 0);
        // To tryk lige efter hinanden (eller et nyt tryk, fordi svaret var længe om at komme) må ikke give to rykkere:
        // et krav, der er rykket for inden for de sidste 10 minutter, springes over
        const nylig = new Set((await query(`SELECT id FROM betalingskrav WHERE rykket > UTC_TIMESTAMP() - INTERVAL 10 MINUTE AND medlem_id IN (${ider.map(() => '?').join(',')})`, ider)).map(r => r.id));
        const kan = alle.filter(k => !k.senere);
        const krav = kan.filter(k => !nylig.has(k.id));
        if (alle.length && !kan.length) return res.status(400).json({ error: 'Der er ikke noget at rykke for endnu: betalingsdatoen er ikke nået' });
        if (kan.length && !krav.length) return res.status(409).json({ error: 'Rykkerne er sendt for et øjeblik siden. Vent 10 minutter, hvis de skal sendes igen.' });
        const til = await modtagere(query, [...new Set(krav.map(k => k.medlem_id))]);
        const nummer = await mobilepayNummer();
        const klub = req.klubNavn || 'klubben';
        // Svar på en rykker går til klubben: adressen fra "Skriv til holdet", når den er udfyldt
        const svar = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', ['klub_svarmail']);
        const svarTil = (svar && svar.setting_value) || undefined;
        let sendt = 0, uden = 0;
        const klubben = req.clubDbName, af = hvem(req);
        const medMail = [], alleIder = [...new Set(krav.map(k => k.medlem_id))];
        for (const id of alleIder) { if ((til.get(id) || []).length) medMail.push(id); else uden++; }
        const sendTil = async (ider) => {
            for (const id of ider) {
                const mine = krav.filter(k => k.medlem_id === id);
                const adresser = til.get(id) || [];
                const linjer = mine.map(k => `  ${k.hold_navn}${k.arrangement_id ? '' : ` (${k.saeson})`}: ${betaling.kr(k.rest)}${nummer ? ` — skriv ${k.tekst} i MobilePay` : ''}`).join('\n');
                const links = nummer ? mine.map(k => `  ${k.hold_navn}: ${betaling.mobilepayLink(nummer, k.rest, k.tekst)}`).join('\n') : '';
                // Kun kontingent, eller også et arrangement?
                const hvad = mine.every(k => !k.arrangement_id) ? 'kontingent' : 'betaling';
                const tekst = `Hej\n\nVi mangler ${hvad === 'kontingent' ? 'betaling af kontingent' : 'betaling'} for ${mine[0].navn}:\n\n${linjer}\n\n`
                    + (nummer ? `Betal med MobilePay til ${nummer}, og skriv teksten ud for ${hvad === 'kontingent' ? 'holdet' : 'linjen'}, så vi kan finde betalingen.\nPå telefonen kan du bruge disse links:\n${links}\n\n` : '')
                    + ((req.klubstyring || []).includes('minside') && req.clubSubdomain ? `Du kan også se det hele og betale på Min side:\nhttps://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/minside.html\n\n` : '')
                    + `Har du betalt for nylig, kan du se bort fra denne mail.\n\nVenlig hilsen\n${klub}`;
                let ok = false;
                for (const adr of adresser) ok = (await mail.send({ til: adr, emne: `${hvad === 'kontingent' ? 'Kontingent' : 'Betaling'} for ${mine[0].navn} mangler`, tekst, svarTil })) || ok;
                if (ok) { sendt++; await query('UPDATE betalingskrav SET rykket = UTC_TIMESTAMP() WHERE id IN (' + mine.map(() => '?').join(',') + ')', mine.map(k => k.id)); }
            }
            if (sendt) await query('INSERT INTO medlem_mails (af, til, emne, antal) VALUES (?, ?, ?, ?)', [af, 'Rykker for kontingent', 'Kontingent mangler', sendt]);
        };
        // Mange rykkere tager minutter: de sendes efter svaret, så siden ikke står og venter (som routes/medlemMail.js).
        // Nogle få sendes med det samme, så kassereren får tallet at se
        if (medMail.length > RYKKER_STRAKS) {
            if (rykkerIgang.has(klubben)) return res.status(409).json({ error: 'Rykkerne er ved at blive sendt. Vent, til de er færdige.' });
            rykkerIgang.add(klubben);
            res.status(202).json({ success: true, sendt: 0, uden, sendes: medMail.length });
            sendTil(medMail).catch(e => console.error('[rykker] udsendelsen stoppede:', e.message)).finally(() => rykkerIgang.delete(klubben));
            return;
        }
        await sendTil(medMail);
        res.json({ success: true, sendt, uden });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});
