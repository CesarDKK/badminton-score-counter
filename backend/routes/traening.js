// Træningshold (klubstyring, etape 3): hold med tider, pladser og venteliste,
// klubbens ferier og trænerens fremmøde. Kun for klubber, hvor super-admin har
// slået delen til (config/klubstyring.js).
//
// To sider deler ruterne: Træningshold (opret hold, sæt medlemmer på) og
// Fremmøde (træneren: se holdene og sæt kryds). Fremmøde alene kan ikke rette hold
// og giver kun adgang til de hold, brugeren er sat på som træner: listen har børns
// navne og forældres telefonnumre, så en træner ser ikke de andres hold.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { maaSide, requirePage } = require('../middleware/pagePermission');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const traening = require('../config/traening');
const tilbud = require('../config/tilbud');
const aflysning = require('../config/aflysning');
const betaling = require('../config/betaling');
const { synkHvisBetaling, modtagere } = require('./betaling');
const mail = require('../config/mail');
const billeder = require('../config/billeder');
const holdside = require('../config/holdside');
const { klubMappe } = require('../config/sponsorFiler');
const { aldersgruppe } = require('../config/medlemmer');
const { koebenhavnNu } = require('./tournaments');

router.use(traeningLimiter, clubAdminAuth, kraevDel('traening'));

const styr = requirePage('traeningshold');
// Træneren eller den, der styrer holdene
const se = (req, res, next) => (maaSide(req.user, 'traeningshold') || maaSide(req.user, 'fremmoede')
    ? next() : res.status(403).json({ error: 'Du har ikke adgang til denne side' }));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
// Tidspunkter sendes i UTC; siden viser dem i dansk tid
const UTC = (felt) => `DATE_FORMAT(CONVERT_TZ(${felt}, @@session.time_zone, '+00:00'), '%Y-%m-%dT%H:%i:%sZ')`;
const HOLD = `id, navn, gruppe, ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut, pladser, traener, note, tilmelding, tilmelding_form, alder_fra, alder_til, pris, rabat, kladde, kopi_af, aendret_af, ${UTC('aendret_tid')} AS aendret_tid`;
const TIDER = `hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal`;
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
// Hvem der sidst har ændret holdet (vises under Næste sæson og Fordel spillerne)
const stempl = (q, req, holdId) => q('UPDATE traeningshold SET aendret_af = ?, aendret_tid = NOW() WHERE id = ?', [hvem(req), holdId]);
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const navn = (m) => `${m.fornavn} ${m.efternavn}`.trim();

// Klubbens haller ligger i settings: [{ navn, baner }]
const HALLER = 'traening_haller';
async function hentHaller() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [HALLER]);
    try { return traening.normaliserHaller(JSON.parse((r && r.setting_value) || '[]')).value || []; } catch { return []; }
}

const hentFridage = (q = query) => q(`SELECT ${D('fra')} AS fra, ${D('til')} AS til, navn FROM traening_fridage ORDER BY fra, id`);

const hentTider = (holdId) => query(`SELECT ${TIDER} FROM traeningshold_tider WHERE hold_id = ? ORDER BY ugedag, fra`, [holdId]);

async function findHold(id, qOne = queryOne) {
    const h = await qOne(`SELECT ${HOLD} FROM traeningshold WHERE id = ?`, [id]);
    if (!h) throw fejl(404, 'Holdet findes ikke længere');
    return h;
}

const maaStyre = (req) => maaSide(req.user, 'traeningshold');
const brugerId = (req) => Number(req.user && req.user.id) || 0;

// Holdet til fremmøde: alle hold for den, der styrer holdene, ellers kun egne.
// Et hold, der ikke er ens eget, svarer som et hold, der ikke findes.
async function findEgetHold(req) {
    const h = await findHold(req.params.id);
    if (!maaStyre(req) && (h.kladde || !await traening.erEgetHold(queryOne, h.id, brugerId(req)))) {
        throw fejl(404, 'Holdet findes ikke længere');
    }
    return h;
}

// Trænerne på et hold skal være brugere i klubben
async function gemTraenere(q, holdId, ider, medlemIder) {
    const findes = ider.length ? (await q(`SELECT id FROM club_admins WHERE id IN (${ider.map(() => '?').join(',')})`, ider)).map(r => r.id) : [];
    await q('DELETE FROM traeningshold_traenere WHERE hold_id = ?', [holdId]);
    for (const id of findes) await q('INSERT INTO traeningshold_traenere (hold_id, bruger_id) VALUES (?, ?)', [holdId, id]);
    if (!medlemIder) return;
    // Trænere blandt medlemmerne, som ikke har en bruger. Har de fået en imens, er det den, der gælder
    await q('DELETE FROM traeningshold_medlemstraenere WHERE hold_id = ?', [holdId]);
    if (medlemIder.length) {
        const ind = medlemIder.map(() => '?').join(',');
        await q(`INSERT IGNORE INTO traeningshold_traenere (hold_id, bruger_id) SELECT ?, bruger_id FROM medlem_brugere WHERE medlem_id IN (${ind})`, [holdId, ...medlemIder]);
        await q(`INSERT INTO traeningshold_medlemstraenere (hold_id, medlem_id) SELECT ?, id FROM medlemmer
                 WHERE id IN (${ind}) AND udmeldt IS NULL AND id NOT IN (SELECT medlem_id FROM medlem_brugere)`, [holdId, ...medlemIder]);
    }
    // Den, der er træner på et hold, har rollen på Medlemmer
    await q(`INSERT IGNORE INTO medlem_roller (medlem_id, rolle)
             SELECT medlem_id, 'traener' FROM traeningshold_medlemstraenere WHERE hold_id = ?
             UNION SELECT b.medlem_id, 'traener' FROM medlem_brugere b JOIN traeningshold_traenere t ON t.bruger_id = b.bruger_id WHERE t.hold_id = ?`, [holdId, holdId]);
}

// GET /api/traening → { idag, saeson, hold: [...], fridage }
// Hvert hold: tider, tekst ("Mandag 16.00–17.00 · bane 1–3"), spillere på plads
// og venteliste, og hvor mange gange hver har været der.
router.get('/', se, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const styrer = maaStyre(req);
        // Kun brugere, der stadig findes: en slettet brugers kobling tæller ikke
        const traenere = await query('SELECT t.hold_id, t.bruger_id FROM traeningshold_traenere t JOIN club_admins c ON c.id = t.bruger_id');
        const mineHold = new Set(traenere.filter(t => t.bruger_id === brugerId(req)).map(t => t.hold_id));
        const klNu = aflysning.klokkenNu();
        const [alleHold, tider, paa, moedt, fridage, brugere, aflysninger] = await Promise.all([
            query(`SELECT ${HOLD} FROM traeningshold ORDER BY FIELD(gruppe, 'ungdom', 'senior', 'motionist'), navn, id`),
            query(`SELECT ${TIDER} FROM traeningshold_tider ORDER BY ugedag, fra, id`),
            query(`SELECT hm.hold_id, hm.medlem_id, hm.status, m.fornavn, m.efternavn, ${D('m.foedselsdato')} AS foedselsdato
                   FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
                   ORDER BY hm.tilmeldt, hm.id`),
            query(`SELECT hold_id, medlem_id, SUM(moedt) AS moedt, COUNT(*) AS gange FROM traening_fremmoede GROUP BY hold_id, medlem_id`),
            hentFridage(),
            styrer ? query('SELECT id, username FROM club_admins ORDER BY username') : [],
            aflysning.hent(query, idag)
        ]);
        // Trænerne at vælge imellem: klubbens brugere (med medlemmets navn, når de er koblet) og
        // medlemmer med rollen træner, som ikke har en bruger
        const medlemstraenere = styrer ? await query('SELECT t.hold_id, t.medlem_id FROM traeningshold_medlemstraenere t JOIN medlemmer m ON m.id = t.medlem_id AND m.udmeldt IS NULL') : [];
        const personer = styrer ? [
            ...await query(`SELECT c.id AS bruger_id, NULL AS medlem_id, COALESCE(TRIM(CONCAT(m.fornavn, ' ', m.efternavn)), c.username) AS navn, c.username AS login,
                                   (r.medlem_id IS NOT NULL) AS rolle FROM club_admins c LEFT JOIN medlem_brugere b ON b.bruger_id = c.id LEFT JOIN medlemmer m ON m.id = b.medlem_id
                            LEFT JOIN medlem_roller r ON r.medlem_id = m.id AND r.rolle = 'traener' ORDER BY navn, c.id`),
            ...await query(`SELECT NULL AS bruger_id, m.id AS medlem_id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)) AS navn, NULL AS login, 1 AS rolle FROM medlemmer m
                            WHERE m.udmeldt IS NULL AND m.id NOT IN (SELECT medlem_id FROM medlem_brugere) AND (EXISTS (SELECT 1 FROM medlem_roller r WHERE r.medlem_id = m.id AND r.rolle = 'traener')
                                  OR EXISTS (SELECT 1 FROM traeningshold_medlemstraenere t WHERE t.medlem_id = m.id)) ORDER BY navn, m.id`)
        ].map(p => ({ ...p, rolle: !!Number(p.rolle) })) : [];
        // Kladden til næste sæson ses kun af den, der styrer holdene, og kun på Træningshold (?kladder=1)
        const medKladder = styrer && req.query.kladder === '1';
        const hold = alleHold.filter(h => (h.kladde ? medKladder : styrer || mineHold.has(h.id)));
        const tal = new Map(moedt.map(r => [`${r.hold_id}:${r.medlem_id}`, r]));
        res.json({
            idag, standard: traening.standardSaeson(idag), naeste: traening.naesteSaeson(idag), fridage, haller: await hentHaller(),
            maaStyre: styrer, medMinside: (req.klubstyring || []).includes('minside'), medBetaling: (req.klubstyring || []).includes('betaling'),
            medAflysning: (req.klubstyring || []).includes('aflysning'),
            // Til valget af trænere på et hold (kun for den, der styrer holdene)
            ...(styrer ? { brugere: brugere.map(b => ({ id: b.id, navn: b.username })), personer } : {}),
            hold: hold.map(h => {
                const mine = tider.filter(t => t.hold_id === h.id).map(({ hold_id, ...t }) => t);
                const spillere = paa.filter(p => p.hold_id === h.id).map(p => {
                    const f = tal.get(`${h.id}:${p.medlem_id}`);
                    return { medlem_id: p.medlem_id, navn: navn(p), aldersgruppe: aldersgruppe(p.foedselsdato, idag), status: p.status,
                        moedt: f ? Number(f.moedt) : 0, gange: f ? Number(f.gange) : 0 };
                });
                return { ...h, iDag: traening.tiderIDag(h, mine, fridage, idag), aflyste: aflysning.aflyste(h, mine, fridage, aflysninger.filter(a => a.hold_id === h.id), idag, klNu), tilmelding: !!h.tilmelding, alder: tilbud.alderTekst(h), rabat: !!h.rabat, kladde: !!h.kladde, aendret_af: styrer ? h.aendret_af : undefined, aendret_tid: styrer ? h.aendret_tid : undefined, ...(styrer ? { traenere: traenere.filter(t => t.hold_id === h.id).map(t => t.bruger_id), medlemstraenere: medlemstraenere.filter(t => t.hold_id === h.id).map(t => t.medlem_id) } : {}), tider: mine, tidTekst: traening.tiderTekst(mine), slut: h.saeson_slut < idag,
                    spillere: spillere.filter(s => s.status === 'plads'), venteliste: spillere.filter(s => s.status === 'venteliste') };
            })
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/traening/medlemmer → de aktive medlemmer, der kan sættes på et hold
router.get('/medlemmer', styr, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const liste = await query(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, type FROM medlemmer
                                   WHERE udmeldt IS NULL AND type <> 'udefra' ORDER BY fornavn, efternavn, id`);
        res.json(liste.map(m => ({ id: m.id, navn: navn(m), type: m.type, aldersgruppe: aldersgruppe(m.foedselsdato, idag) })));
    } catch (error) {
        next(error);
    }
});

async function gemTider(q, holdId, tider) {
    const haller = (await hentHaller()).map(h => h.navn);
    for (const t of tider) if (!haller.includes(t.hal)) t.hal = '';
    await q('DELETE FROM traeningshold_tider WHERE hold_id = ?', [holdId]);
    for (const t of tider) {
        await q('INSERT INTO traeningshold_tider (hold_id, ugedag, fra, til, baner, hal) VALUES (?, ?, ?, ?, ?, ?)', [holdId, t.ugedag, t.fra, t.til, t.baner, t.hal || '']);
    }
}

// Holdets pris og rabat-flueben: kun når klubben har betaling slået til.
// → { pris, rabat } | null (rør ikke prisen) | { error }
const prisFra = (req) => ((req.klubstyring || []).includes('betaling') ? betaling.normaliserPris(req.body) : null);

// POST /api/traening/hold
router.post('/hold', styr, async (req, res, next) => {
    try {
        const v = traening.normaliserHold(req.body, koebenhavnNu().dato);
        if (v.error) return res.status(400).json({ error: v.error });
        const pris = prisFra(req);
        if (pris && pris.error) return res.status(400).json({ error: pris.error });
        const h = v.value.hold;
        const id = await transaktion(async ({ query: q }) => {
            const r = await q('INSERT INTO traeningshold (navn, gruppe, saeson_start, saeson_slut, pladser, traener, note, tilmelding, tilmelding_form, alder_fra, alder_til) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [h.navn, h.gruppe, h.saeson_start, h.saeson_slut, h.pladser, h.traener, h.note, h.tilmelding, h.tilmelding_form, h.alder_fra, h.alder_til]);
            if (pris) await q('UPDATE traeningshold SET pris = ?, rabat = ? WHERE id = ?', [pris.pris, pris.rabat, r.insertId]);
            // Et nyt hold i planen for næste sæson: skjult, til klubben viser sæsonen
            if (req.body && req.body.kladde === true) await q('UPDATE traeningshold SET kladde = TRUE WHERE id = ?', [r.insertId]);
            await gemTider(q, r.insertId, v.value.tider);
            await gemTraenere(q, r.insertId, v.value.traenere, v.value.medlemstraenere);
            await stempl(q, req, r.insertId);
            return r.insertId;
        });
        res.status(201).json({ success: true, id });
    } catch (error) {
        next(error);
    }
});

// PUT /api/traening/hold/:id
router.put('/hold/:id(\\d+)', styr, async (req, res, next) => {
    try {
        const v = traening.normaliserHold(req.body, koebenhavnNu().dato);
        if (v.error) return res.status(400).json({ error: v.error });
        const pris = prisFra(req);
        if (pris && pris.error) return res.status(400).json({ error: pris.error });
        const h = v.value.hold;
        let gamle = null;
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const foer = await qOne(`SELECT ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut FROM traeningshold WHERE id = ? FOR UPDATE`, [req.params.id]);
            if (!foer) throw fejl(404, 'Holdet findes ikke længere');
            // Rettes første dag inden for samme sæson, følger kravene med: ellers fik alle
            // på holdet en regning mere (kravets nøgle har sæsonens start med). Flyttes
            // holdet til en ny sæson, bliver de gamle krav stående, og der kommer nye.
            if (foer.saeson_start !== h.saeson_start && betaling.saeson(foer.saeson_slut) === betaling.saeson(h.saeson_slut)) {
                await q('UPDATE IGNORE betalingskrav SET saeson_start = ? WHERE hold_id = ? AND saeson_start = ? AND arrangement_id = 0', [h.saeson_start, req.params.id, foer.saeson_start]);
            }
            await q('UPDATE traeningshold SET navn = ?, gruppe = ?, saeson_start = ?, saeson_slut = ?, pladser = ?, traener = ?, note = ?, tilmelding = ?, tilmelding_form = ?, alder_fra = ?, alder_til = ? WHERE id = ?',
                [h.navn, h.gruppe, h.saeson_start, h.saeson_slut, h.pladser, h.traener, h.note, h.tilmelding, h.tilmelding_form, h.alder_fra, h.alder_til, req.params.id]);
            if (pris) await q('UPDATE traeningshold SET pris = ?, rabat = ? WHERE id = ?', [pris.pris, pris.rabat, req.params.id]);
            await gemTider(q, req.params.id, v.value.tider);
            await gemTraenere(q, req.params.id, v.value.traenere, v.value.medlemstraenere);
            await stempl(q, req, req.params.id);
            // Ny pris: kravene, der ikke er betalt på, følger med
            await synkHvisBetaling(req, q);
            // Tilbud, der er sendt med en lavere pris: de familier betaler højst den pris
            if (pris && pris.pris > 0) {
                gamle = (await q("SELECT COUNT(*) AS n, MIN(pris) AS pris FROM hold_tilbud WHERE hold_id = ? AND status = 'aabent' AND pris > 0 AND pris < ?", [req.params.id, pris.pris]))[0];
            }
        });
        res.json({ success: true, ...(gamle && Number(gamle.n) ? { tilbud_gammel_pris: { antal: Number(gamle.n), pris: gamle.pris } } : {}) });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/traening/hold/:id — holdet, dets tider, spillere, fremmøde og billeder
router.delete('/hold/:id(\\d+)', styr, async (req, res, next) => {
    try {
        const filer = await transaktion(async ({ query: q, queryOne: qOne }) => {
            await findHold(req.params.id, qOne);
            const filer = await holdside.billederFor(q, req.params.id);
            // Kontingent, der ikke er betalt noget på, forsvinder med holdet: ellers kunne det stadig rykkes
            await q('DELETE FROM betalingskrav WHERE hold_id = ? AND arrangement_id = 0 AND betalt = 0', [req.params.id]);
            for (const t of ['traeningshold_tider', 'traeningshold_medlemmer', 'traeningshold_traenere', 'traeningshold_medlemstraenere', 'traening_fremmoede', 'traening_aflysninger', 'traeningshold_billeder', 'hold_tilbud']) {
                await q(`DELETE FROM ${t} WHERE hold_id = ?`, [req.params.id]);
            }
            await q('DELETE FROM hold_fordeling WHERE hold_id = ? OR fra_hold_id = ?', [req.params.id, req.params.id]);
            await q('DELETE FROM hold_fordeling_ekstra WHERE hold_id = ?', [req.params.id]);
            await q('DELETE FROM traeningshold WHERE id = ?', [req.params.id]);
            return filer.map(b => b.fil);
        });
        for (const f of filer) holdside.sletFil(klubMappe(req), f);
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// ── Næste sæson som kladde ──
// Klubben planlægger næste sæson ved siden af den, der kører: holdene kopieres
// uden spillere og er skjult for medlemmer og trænere (kladde), til klubben viser dem.

// POST /api/traening/naeste-saeson  { start, slut, hold: [id] } → { oprettet }
// Kopierer de valgte hold fra denne sæson med tider, hal, pladser, pris, træner,
// aldersgruppe og beskrivelse. Spillere, venteliste og billeder følger ikke med.
// Et hold, der allerede har en kopi i næste sæson (kladde eller vist), kopieres ikke igen.
router.post('/naeste-saeson', styr, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const v = traening.normaliserNaeste(req.body, idag);
        if (v.error) return res.status(400).json({ error: v.error });
        const valgte = [...new Set((Array.isArray(req.body && req.body.hold) ? req.body.hold : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 200);
        const oprettet = await transaktion(async ({ query: q }) => {
            if (!valgte.length) return 0;
            const ind = valgte.map(() => '?').join(',');
            const kilder = await q(`SELECT id FROM traeningshold WHERE id IN (${ind}) AND kladde = FALSE AND saeson_slut >= ?
                                    AND id NOT IN (SELECT kopi_af FROM (SELECT kopi_af FROM traeningshold WHERE kopi_af IS NOT NULL AND (kladde = TRUE OR saeson_start > ?)) k) ORDER BY id FOR UPDATE`, [...valgte, idag, idag]);
            for (const k of kilder) {
                const r = await q(`INSERT INTO traeningshold (navn, gruppe, saeson_start, saeson_slut, pladser, traener, note, tilmelding, tilmelding_form, alder_fra, alder_til, pris, rabat, beskrivelse, kladde, kopi_af)
                                   SELECT navn, gruppe, ?, ?, pladser, traener, note, FALSE, 'lukket', alder_fra, alder_til, pris, rabat, beskrivelse, TRUE, id FROM traeningshold WHERE id = ?`, [v.value.start, v.value.slut, k.id]);
                await q('INSERT INTO traeningshold_tider (hold_id, ugedag, fra, til, baner, hal) SELECT ?, ugedag, fra, til, baner, hal FROM traeningshold_tider WHERE hold_id = ?', [r.insertId, k.id]);
                await q('INSERT INTO traeningshold_traenere (hold_id, bruger_id) SELECT ?, bruger_id FROM traeningshold_traenere WHERE hold_id = ?', [r.insertId, k.id]);
                await q('INSERT INTO traeningshold_medlemstraenere (hold_id, medlem_id) SELECT ?, medlem_id FROM traeningshold_medlemstraenere WHERE hold_id = ?', [r.insertId, k.id]);
                await stempl(q, req, r.insertId);
            }
            return kilder.length;
        });
        res.status(201).json({ success: true, oprettet, ...v.value });
    } catch (error) {
        next(error);
    }
});

// POST /api/traening/naeste-saeson/vis → { vist } — kladderne bliver almindelige hold,
// som medlemmerne kan se. Tilmeldingen er, som den står på hvert hold (lukket fra start).
router.post('/naeste-saeson/vis', styr, async (req, res, next) => {
    try {
        const r = await query('UPDATE traeningshold SET kladde = FALSE WHERE kladde = TRUE');
        res.json({ success: true, vist: r.affectedRows });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/traening/naeste-saeson → { slettet } — hele kladden. Kladder har ingen spillere.
router.delete('/naeste-saeson', styr, async (req, res, next) => {
    try {
        const slettet = await transaktion(async ({ query: q }) => {
            const ider = (await q('SELECT id FROM traeningshold WHERE kladde = TRUE FOR UPDATE')).map(h => h.id);
            if (!ider.length) return 0;
            const ind = ider.map(() => '?').join(',');
            for (const t of ['traeningshold_tider', 'traeningshold_traenere', 'traeningshold_medlemstraenere']) await q(`DELETE FROM ${t} WHERE hold_id IN (${ind})`, ider);
            await q(`DELETE FROM hold_fordeling WHERE hold_id IN (${ind})`, ider);
            await q(`DELETE FROM hold_fordeling_ekstra WHERE hold_id IN (${ind})`, ider);
            await q(`DELETE FROM traeningshold WHERE id IN (${ind}) AND kladde = TRUE`, ider);
            return ider.length;
        });
        res.json({ success: true, slettet });
    } catch (error) {
        next(error);
    }
});

// PUT /api/traening/hold/:id/flyt  { ugedag, fra, ny_ugedag, ny_hal } — flyt én træningstid
// til en anden dag eller hal på tavlen. Kun hold i kladden: denne sæsons hold rettes i skuffen.
router.put('/hold/:id(\\d+)/flyt', styr, async (req, res, next) => {
    try {
        const b = req.body || {};
        const h = await findHold(req.params.id);
        if (!h.kladde) throw fejl(400, 'Kun hold i kladden til næste sæson kan flyttes på tavlen');
        const dag = Number(b.ny_ugedag), fra = traening.tolkTid(b.fra);
        if (!Number.isInteger(dag) || dag < 1 || dag > 7 || !fra) throw fejl(400, 'Dagen eller tiden kan ikke læses');
        const hal = String(b.ny_hal == null ? '' : b.ny_hal).trim();
        if (hal && !(await hentHaller()).some(x => x.navn === hal)) throw fejl(400, 'Hallen findes ikke længere');
        const r = await query('UPDATE traeningshold_tider SET ugedag = ?, hal = ? WHERE hold_id = ? AND ugedag = ? AND fra = ?', [dag, hal, h.id, Number(b.ugedag) || 0, fra]);
        if (!r.affectedRows && !await queryOne('SELECT id FROM traeningshold_tider WHERE hold_id = ? AND ugedag = ? AND hal = ? AND fra = ?', [h.id, dag, hal, fra])) throw fejl(404, 'Træningstiden findes ikke længere');
        if (r.affectedRows) await stempl(query, req, h.id);
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/traening/hold/:id/spillere  { medlem_id } → { status: 'plads' | 'venteliste' }
// Er holdet fuldt, kommer medlemmet på ventelisten.
router.post('/hold/:id(\\d+)/spillere', styr, async (req, res, next) => {
    try {
        const status = await transaktion(async ({ query: q, queryOne: qOne }) => {
            // Låser holdet, så to samtidige tilmeldinger ikke begge får den sidste plads
            const h = await qOne('SELECT id, pladser, kladde FROM traeningshold WHERE id = ? FOR UPDATE', [req.params.id]);
            if (!h) throw fejl(404, 'Holdet findes ikke længere');
            if (h.kladde) throw fejl(400, 'Holdet er en kladde til næste sæson og kan ikke få spillere endnu');
            const m = await qOne('SELECT id FROM medlemmer WHERE id = ? AND udmeldt IS NULL', [Number(req.body && req.body.medlem_id) || 0]);
            if (!m) throw fejl(400, 'Medlemmet findes ikke, eller er meldt ud');
            if (await qOne('SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [h.id, m.id])) {
                throw fejl(400, 'Medlemmet står allerede på holdet');
            }
            // Pladser, der holdes til et tilbud, er optaget (config/tilbud.js)
            const s = traening.nyStatus(h.pladser, await tilbud.optaget(qOne, h.id, koebenhavnNu().dato));
            await q('INSERT INTO traeningshold_medlemmer (hold_id, medlem_id, status) VALUES (?, ?, ?)', [h.id, m.id, s]);
            // Klubben har selv sat spilleren på: et åbent tilbud på samme hold er dermed brugt
            await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE hold_id = ? AND medlem_id = ? AND status = 'aabent'", [h.id, m.id]);
            await synkHvisBetaling(req, q);
            return s;
        });
        res.status(201).json({ success: true, status });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/traening/hold/:id/spillere/:medlemId  { status } — giv plads fra ventelisten
// (også ud over holdets pladser: det er klubbens valg) eller sæt tilbage på den
router.put('/hold/:id(\\d+)/spillere/:medlemId(\\d+)', styr, async (req, res, next) => {
    try {
        const status = req.body && req.body.status;
        if (!['plads', 'venteliste'].includes(status)) return res.status(400).json({ error: 'status skal være plads eller venteliste' });
        const r = await query('UPDATE traeningshold_medlemmer SET status = ? WHERE hold_id = ? AND medlem_id = ?', [status, req.params.id, req.params.medlemId]);
        if (!r.affectedRows && !await queryOne('SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [req.params.id, req.params.medlemId])) {
            return res.status(404).json({ error: 'Medlemmet står ikke på holdet' });
        }
        // En plads på et hold med en pris giver et krav for sæsonen. Et åbent tilbud på
        // samme hold er dermed brugt: ellers talte spilleren som to pladser.
        if (status === 'plads') {
            await query("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE hold_id = ? AND medlem_id = ? AND status IN ('aabent', 'andet')", [req.params.id, req.params.medlemId]);
            await synkHvisBetaling(req, query);
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/traening/hold/:id/spillere/:medlemId — af holdet (fremmødet bliver stående)
router.delete('/hold/:id(\\d+)/spillere/:medlemId(\\d+)', styr, async (req, res, next) => {
    try {
        const r = await query('DELETE FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [req.params.id, req.params.medlemId]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Medlemmet står ikke på holdet' });
        // Et ja til et tilbud gælder ikke længere, når spilleren er taget af holdet
        await query("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE hold_id = ? AND medlem_id = ? AND status = 'ja'", [req.params.id, req.params.medlemId]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// ── Mail til et hold ──
// Går til medlemmets egen mail og familiens voksne (kontakter og login) — én mail
// pr. adresse, så ingen ser de andres. Lukket, indtil serveren kan sende mail.
const SVARMAIL = 'klub_svarmail';
const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAKS_MODTAGERE = 250;   // Brevos gratis niveau er ca. 300 mail om dagen

async function holdModtagere(holdId, medVenteliste) {
    const spillere = await query(`SELECT medlem_id FROM traeningshold_medlemmer WHERE hold_id = ?${medVenteliste ? '' : " AND status = 'plads'"}`, [holdId]);
    const til = await modtagere(query, spillere.map(s => s.medlem_id));
    return { adresser: [...new Set([...til.values()].flat())], uden: spillere.filter(s => !(til.get(s.medlem_id) || []).length).length, spillere: spillere.length };
}

// GET /api/traening/hold/:id/mail?venteliste=1 → hvem får den, og kan der sendes?
router.get('/hold/:id(\\d+)/mail', styr, async (req, res) => {
    try {
        const h = await findHold(req.params.id);
        const m = await holdModtagere(h.id, req.query.venteliste === '1');
        const svar = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [SVARMAIL]);
        const sidst = await query(`SELECT DATE_FORMAT(CONVERT_TZ(sendt, @@session.time_zone, '+00:00'), '%Y-%m-%dT%H:%i:%sZ') AS sendt, af, emne, antal FROM medlem_mails WHERE til = ? ORDER BY id DESC LIMIT 5`, [`Hold: ${h.navn}`.slice(0, 150)]);
        res.json({ mail: await mail.kanKlubSende(), modtagere: m.adresser.length, spillere: m.spillere, uden: m.uden, svarTil: (svar && svar.setting_value) || '', afsender: await mail.klubAdresse(), sidst, maks: MAKS_MODTAGERE });
    } catch (e) { svarFejl(res, () => res.status(500).json({ error: 'Kunne ikke hente modtagerne' }))(e); }
});

// POST /api/traening/hold/:id/mail  { emne, tekst, svarTil, venteliste } → { sendt, fejlet }
router.post('/hold/:id(\\d+)/mail', styr, async (req, res, next) => {
    try {
        if (!await mail.kanKlubSende()) return res.status(503).json({ error: 'Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.', mailMangler: true });
        const h = await findHold(req.params.id);
        const b = req.body || {};
        const emne = String(b.emne || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const tekst = String(b.tekst || '').replace(/\r\n/g, '\n').trim();
        const svarTil = String(b.svarTil || '').trim().toLowerCase();
        if (!emne) throw fejl(400, 'Skriv et emne');
        if (tekst.length < 3) throw fejl(400, 'Skriv en besked');
        if (tekst.length > 5000) throw fejl(400, 'Beskeden er for lang (højst 5.000 tegn)');
        if (svarTil && (!MAIL_RE.test(svarTil) || svarTil.length > 150)) throw fejl(400, 'Mailadressen til svar er ikke gyldig');
        const m = await holdModtagere(h.id, !!b.venteliste);
        if (!m.adresser.length) throw fejl(400, 'Ingen på holdet har en mailadresse');
        if (m.adresser.length > MAKS_MODTAGERE) throw fejl(400, `Der er ${m.adresser.length} modtagere, og der kan højst sendes til ${MAKS_MODTAGERE} ad gangen`);
        // Højst tre mails til samme hold i timen: et dobbelttryk skal ikke give to mails
        const nylig = await queryOne('SELECT COUNT(*) AS n FROM medlem_mails WHERE til = ? AND sendt > NOW() - INTERVAL 1 HOUR', [`Hold: ${h.navn}`.slice(0, 150)]);
        if (Number(nylig.n) >= 3) throw fejl(429, 'Der er lige sendt tre mails til holdet. Vent lidt, før du sender en til.');

        await query(`INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`, [SVARMAIL, svarTil]);
        const klub = req.klubNavn || 'klubben';
        const krop = `${tekst}\n\n—\nSendt til ${h.navn} fra ${klub}.${await mail.svarLinje(svarTil)}`;
        // Udsendelsen skrives op, før den første mail går: tager den længere, end siden venter,
        // og trykker klubben "Send" igen, sendes den samme mail ikke en gang til
        const til1 = `Hold: ${h.navn}`.slice(0, 150);
        if (await queryOne('SELECT id FROM medlem_mails WHERE til = ? AND emne = ? AND sendt > NOW() - INTERVAL 10 MINUTE', [til1, emne])) {
            throw fejl(409, 'Den mail er allerede sendt eller på vej. Se under "Sendt" om lidt.');
        }
        const log = await query('INSERT INTO medlem_mails (af, til, emne, antal) VALUES (?, ?, ?, 0)', [hvem(req), til1, emne]);
        let sendt = 0;
        for (const til of m.adresser) if (await mail.send({ til, emne: `${klub}: ${emne}`, tekst: krop, svarTil: svarTil || undefined })) sendt++;
        await query('UPDATE medlem_mails SET antal = ? WHERE id = ?', [sendt, log.insertId]);
        res.json({ success: true, sendt, fejlet: m.adresser.length - sendt, uden: m.uden });
    } catch (e) { svarFejl(res, next)(e); }
});

// PUT /api/traening/haller  { haller: [{ navn, baner }] } — hele listen.
// Får en hal nyt navn, følger træningstiderne med; fjernes den, står tiderne uden hal.
router.put('/haller', styr, async (req, res, next) => {
    try {
        const v = traening.normaliserHaller(req.body && req.body.haller);
        if (v.error) return res.status(400).json({ error: v.error });
        const foer = await hentHaller();
        const omdoeb = Array.isArray(req.body.omdoebt) ? req.body.omdoebt : [];
        await transaktion(async ({ query: q }) => {
            for (const o of omdoeb) {
                const fra = String((o && o.fra) || ''), til = String((o && o.til) || '');
                if (fra && fra !== til && foer.some(h => h.navn === fra) && v.value.some(h => h.navn === til)) await q('UPDATE traeningshold_tider SET hal = ? WHERE hal = ?', [til, fra]);
            }
            const navne = v.value.map(h => h.navn);
            await q(`UPDATE traeningshold_tider SET hal = '' WHERE hal <> ''${navne.length ? ` AND hal NOT IN (${navne.map(() => '?').join(',')})` : ''}`, navne);
            await q('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [HALLER, JSON.stringify(v.value)]);
        });
        res.json({ success: true, haller: v.value });
    } catch (error) {
        next(error);
    }
});

// PUT /api/traening/fridage  { fridage: [{ fra, til, navn }] } — hele listen
router.put('/fridage', styr, async (req, res, next) => {
    try {
        const v = traening.normaliserFridage(req.body && req.body.fridage);
        if (v.error) return res.status(400).json({ error: v.error });
        await transaktion(async ({ query: q }) => {
            await q('DELETE FROM traening_fridage');
            for (const f of v.value) await q('INSERT INTO traening_fridage (fra, til, navn) VALUES (?, ?, ?)', [f.fra, f.til, f.navn]);
        });
        res.json({ success: true, fridage: v.value });
    } catch (error) {
        next(error);
    }
});

// GET /api/traening/hold/:id/fremmoede?dato=ÅÅÅÅ-MM-DD
// → { hold, dage, dato, spillere: [{ medlem_id, navn, moedt: true|false|null, kontakt }] }
// Uden dato: i dag, hvis der er træning, ellers den seneste træningsdag.
// kontakt: en forælders fornavn og telefon (eller medlemmets egen telefon).
router.get('/hold/:id(\\d+)/fremmoede', se, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const h = await findEgetHold(req);
        const tider = await hentTider(h.id);
        const aflyste = await query(`SELECT ${D('dato')} AS dato, besked, af FROM traening_aflysninger WHERE hold_id = ?`, [h.id]);
        const { dage, valgt } = traening.fremmoedeDage(h, tider, await hentFridage(), idag);
        const dato = dage.includes(req.query.dato) ? req.query.dato : valgt;
        const spillere = await query(
            `SELECT m.id AS medlem_id, m.fornavn, m.efternavn, m.telefon, m.familie_id, m.type, ${D('m.foedselsdato')} AS foedselsdato, f.moedt
             FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
             LEFT JOIN traening_fremmoede f ON f.hold_id = hm.hold_id AND f.medlem_id = hm.medlem_id AND f.dato = ?
             WHERE hm.hold_id = ? AND hm.status = 'plads' ORDER BY m.fornavn, m.efternavn, m.id`, [dato || idag, h.id]);
        const familier = [...new Set(spillere.map(s => s.familie_id).filter(Boolean))];
        const kontakter = familier.length
            ? await query(`SELECT familie_id, navn, telefon FROM medlem_kontakter WHERE familie_id IN (${familier.map(() => '?').join(',')}) ORDER BY id`, familier) : [];
        // Hvem har sagt nej til billeder? Kun navnene — ikke hvem i familien, der sagde det
        const valg = (req.klubstyring || []).includes('billeder') ? await billeder.hent(query, spillere.map(s => s.medlem_id)) : new Map();
        const dagensTider = dato ? tider.filter(t => t.ugedag === traening.ugedagAf(dato)) : [];
        res.json({
            idag, dato, dage,
            medAflysning: (req.klubstyring || []).includes('aflysning'),
            aflyste: aflyste.map(a => a.dato).filter(d => dage.includes(d)),
            aflyst: aflyste.filter(a => a.dato === dato).map(({ besked, af }) => ({ besked, af }))[0] || null,
            hold: { id: h.id, navn: h.navn, traener: h.traener, tidTekst: traening.tiderTekst(dagensTider.length ? dagensTider : tider) },
            nejTilBilleder: spillere.filter(s => billeder.nej(s, valg.get(s.medlem_id) || [], idag)).map(navn),
            spillere: spillere.map(s => {
                const k = kontakter.find(x => x.familie_id === s.familie_id && x.telefon) || null;
                return { medlem_id: s.medlem_id, navn: navn(s), moedt: s.moedt === null || s.moedt === undefined ? null : !!s.moedt,
                    kontakt: k ? { navn: k.navn.split(' ')[0], telefon: k.telefon } : (s.telefon ? { navn: '', telefon: s.telefon } : null) };
            })
        });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/traening/hold/:id/fremmoede  { dato, medlem_id, moedt: true | false | null }
// Ét tryk ad gangen, så intet går tabt, hvis telefonen mister nettet. null fjerner krydset.
router.put('/hold/:id(\\d+)/fremmoede', se, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const { dato, medlem_id: medlemId, moedt } = req.body || {};
        if (![true, false, null].includes(moedt)) return res.status(400).json({ error: 'moedt skal være true, false eller null' });
        const h = await findEgetHold(req);
        const tider = await hentTider(h.id);
        if (!traening.fremmoedeDage(h, tider, await hentFridage(), idag).dage.includes(dato) || dato > idag) {
            return res.status(400).json({ error: 'Der kan kun føres fremmøde på holdets træningsdage, til og med i dag' });
        }
        if (await queryOne('SELECT hold_id FROM traening_aflysninger WHERE hold_id = ? AND dato = ?', [h.id, dato])) {
            return res.status(400).json({ error: 'Træningen er aflyst den dag' });
        }
        if (!await queryOne("SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [h.id, Number(medlemId) || 0])) {
            return res.status(400).json({ error: 'Spilleren står ikke på holdet' });
        }
        if (moedt === null) {
            await query('DELETE FROM traening_fremmoede WHERE hold_id = ? AND dato = ? AND medlem_id = ?', [h.id, dato, medlemId]);
        } else {
            await query('INSERT INTO traening_fremmoede (hold_id, dato, medlem_id, moedt, af) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE moedt = VALUES(moedt), af = VALUES(af)',
                [h.id, dato, medlemId, moedt, hvem(req)]);
        }
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// Aflysning af én træning (routes/aflysning.js) bruger samme adgangsregel
Object.assign(router, { se, findEgetHold, hentTider, hentFridage });
module.exports = router;
