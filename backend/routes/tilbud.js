// Tilbud om plads og forespørgsler (klubstyring): klubbens side af "tilmelding
// efter aftale". Reglerne står i config/tilbud.js; familiens svar kommer ind via
// Min side (routes/minside.js) eller svarsiden uden login (routes/plads.js).
//
// Kun den, der styrer holdene (siden Træningshold): listerne har børns navne,
// fødselsdatoer og forældres mail og telefon.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const tilbud = require('../config/tilbud');
const traening = require('../config/traening');
const mail = require('../config/mail');
const { synkHvisBetaling, modtagere } = require('./betaling');
const { koebenhavnNu } = require('./tournaments');

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
const klubNavn = (req) => req.klubNavn || 'klubben';
const side = (req, fil) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/${fil}`;
const FORESPOERGSEL = `f.id, f.hold_id, f.hold_navn, f.fornavn, f.efternavn, ${D('f.foedselsdato')} AS foedselsdato, f.kontakt_navn, f.mail, f.telefon, f.spillet_foer, f.besked, f.status, f.medlem_id,
    DATE_FORMAT(f.oprettet, '%Y-%m-%d') AS oprettet`;

/**
 * Hvem får mailen om et tilbud? Familiens voksne. En spiller under 18 får den
 * ikke på sin egen mail: kun en voksen kan sige ja til en udgift.
 */
async function voksneFor(q, medlemId, idag) {
    const m = (await q(`SELECT id, mail, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE id = ?`, [medlemId]))[0];
    if (!m) return [];
    const alle = (await modtagere(q, [medlemId])).get(medlemId) || [];
    const egen = String(m.mail || '').toLowerCase();
    if (!tilbud.under18(m.foedselsdato, idag) || !egen) return alle;
    // Står der kun den ene mail, er det som regel en forælders (importeret med én kolonne)
    const andre = alle.filter(a => a !== egen);
    return andre.length ? andre : alle;
}

/** Sender mailen med et tilbud (eller påmindelsen). → antal adresser, den nåede */
async function sendTilbud(q, { t, klub, adresse, idag, paamindelse = false }) {
    if (!await mail.kanKlubSende()) return 0;
    let til = [], spiller = '';
    if (t.medlem_id) {
        const m = (await q('SELECT fornavn, efternavn FROM medlemmer WHERE id = ?', [t.medlem_id]))[0];
        spiller = m ? tilbud.navn(m) : '';
        til = await voksneFor(q, t.medlem_id, idag);
    } else {
        const f = (await q('SELECT fornavn, efternavn, mail FROM hold_forespoergsler WHERE id = ?', [t.forespoergsel_id]))[0];
        spiller = f ? tilbud.navn(f) : '';
        til = f ? [f.mail] : [];
    }
    if (!spiller) return 0;
    const m = tilbud.tilbudMail({ klub, spiller, t, link: `${adresse}?t=${t.id}.${t.kode}`, paamindelse });
    let sendt = 0;
    for (const a of til) if (await mail.send({ til: a, emne: m.emne, tekst: m.tekst })) sendt++;
    return sendt;
}

/**
 * Nattens arbejde i én klub: tilbud, hvor fristen er gået, udløber (pladsen bliver
 * ledig), og dem med to dage til fristen får en påmindelse. Koden i linket gemmes
 * ikke, så påmindelsen får en ny.
 */
async function natligt(q, { idag, klub, adresse, klubId }) {
    const ud = (await q("UPDATE hold_tilbud SET status = 'udloebet' WHERE status = 'aabent' AND frist < ?", [idag])).affectedRows;
    const snart = await q(`SELECT ${tilbud.TILBUD} FROM hold_tilbud t WHERE t.status = 'aabent' AND t.paamindet IS NULL AND t.frist = ? AND t.oprettet < ?`,
        [tilbud.plusDage(idag, tilbud.PAAMIND_DAGE), idag]);
    let paamindet = 0;
    for (const t of snart) {
        const kode = tilbud.nyKode();
        // Først når mailen er afsted, afløser det nye link det gamle: fejler den, virker det første stadig
        if (!await sendTilbud(q, { t: { ...t, kode }, klub, adresse, idag, paamindelse: true })) continue;
        await q('UPDATE hold_tilbud SET kode_aftryk = ?, paamindet = ? WHERE id = ?', [tilbud.kodeAftryk(klubId, kode), idag, t.id]);
        paamindet++;
    }
    // Hold, der åbner for alle i dag: pladser uden et ja bliver ledige (routes/fordeling.js)
    // Hvert trin for sig: fejler ét, skal de andre stadig køres i nat
    const trin = async (navn, fn, ellers) => { try { return await fn(); } catch (e) { console.error(`❌ Natjobbet for tilbud, trinnet "${navn}" fejlede:`, e.message); return ellers; } };
    const aabnet = await trin('åbning for alle', () => require('./fordeling').aabn(q, idag), 0);
    // Planlagte udmeldelser ved sæsonens slut (config/udmeldelse.js)
    const ude = await trin('udmeldelser', () => require('../config/udmeldelse').natligt(q, idag), { udmeldt: 0 });
    // Sæsonen er slut: den gamle fordeling af holdets spillere har gjort sit
    await trin('oprydning', () => q('DELETE FROM hold_fordeling WHERE fra_hold_id IN (SELECT id FROM traeningshold WHERE saeson_slut < ?)', [idag]));
    await trin('oprydning af ekstra hold', () => q('DELETE FROM hold_fordeling_ekstra WHERE hold_id IN (SELECT id FROM traeningshold WHERE saeson_slut < ?)', [idag]));
    return { udloebet: ud, paamindet, aabnet, udmeldt: ude.udmeldt };
}
router.natligt = natligt;

/** Natjobbet for alle klubber med træningshold. kun: id'er på de klubber, der køres (testene). */
async function natligtAlle({ log = console, kun = null } = {}) {
    const masterDb = require('../config/masterDatabase');
    const { runWithTenant } = require('../config/tenantPools');
    const { aktiveDele } = require('../config/klubstyring');
    const idag = koebenhavnNu().dato;
    const klubber = await masterDb.query('SELECT id, name, subdomain, db_name, klubstyring, klubstyring_dele FROM clubs WHERE is_active = 1 AND klubstyring = 1 AND slettes_at IS NULL');
    for (const k of klubber) {
        if ((kun && !kun.includes(k.id)) || !aktiveDele(k).includes('traening')) continue;
        try {
            const adresse = `https://${k.subdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/plads.html`;
            await runWithTenant(k.db_name, () => natligt(query, { idag, klub: k.name, adresse, klubId: k.subdomain }));
        } catch (e) {
            log.error(`❌ Tilbud om plads (frister og påmindelser) fejlede for ${k.db_name}:`, e.message);
        }
    }
}
router.natligtAlle = natligtAlle;
router.sendTilbud = sendTilbud;
router.voksneFor = voksneFor;

router.use(traeningLimiter, clubAdminAuth, kraevDel('traening'), requirePage('traeningshold'));

// Holdene, et tilbud kan gives på: dem, der ikke er slut, med ledige pladser og om alderen passer
async function holdTilValg(idag, foedselsdato) {
    const [hold, tider, paa, holdt] = await Promise.all([
        query(`SELECT id, navn, gruppe, pladser, pris, tilmelding_form, alder_fra, alder_til, ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut
               FROM traeningshold WHERE saeson_slut >= ? AND kladde = FALSE ORDER BY FIELD(gruppe, 'ungdom', 'senior', 'motionist'), navn, id`, [idag]),
        query(`SELECT hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal FROM traeningshold_tider ORDER BY ugedag, fra, id`),
        query("SELECT hold_id, COUNT(*) AS n FROM traeningshold_medlemmer WHERE status = 'plads' GROUP BY hold_id"),
        tilbud.holdtePladser(query, idag)
    ]);
    return hold.map(h => {
        const n = Number((paa.find(p => p.hold_id === h.id) || {}).n || 0) + (holdt.get(h.id) || 0);
        const a = tilbud.alderPasser(h, foedselsdato);
        return { id: h.id, navn: h.navn, gruppe: h.gruppe, pris: h.pris, alder: tilbud.alderTekst(h), saeson_start: h.saeson_start,
            tidTekst: traening.tiderTekst(tider.filter(t => t.hold_id === h.id)),
            ledige: h.pladser == null ? null : Math.max(0, h.pladser - n), fuldt: h.pladser != null && n >= h.pladser,
            passer: a.passer, grund: a.grund || '', spillerGruppe: a.gruppe || '' };
    });
}

// GET /api/tilbud → { idag, mail, forespoergsler: [...], tilbud: [...] }
// forespoergsler: dem, klubben skal svare på. tilbud: de åbne, dem familien har svaret
// noget på, som klubben skal se (andet hold, stopper), og de seneste svar.
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const [fs, ts] = await Promise.all([
            query(`SELECT ${FORESPOERGSEL} FROM hold_forespoergsler f WHERE f.status IN ('ny', 'tilbud') ORDER BY f.id`),
            query(`SELECT ${tilbud.TILBUD}, m.fornavn, m.efternavn, ${D('m.foedselsdato')} AS foedselsdato, f.fornavn AS f_fornavn, f.efternavn AS f_efternavn, ${D('f.foedselsdato')} AS f_foedselsdato
                   FROM hold_tilbud t LEFT JOIN medlemmer m ON m.id = t.medlem_id LEFT JOIN hold_forespoergsler f ON f.id = t.forespoergsel_id
                   WHERE t.status = 'aabent' OR t.behandlet = FALSE OR t.svaret > UTC_TIMESTAMP() - INTERVAL 30 DAY ORDER BY t.id DESC`)
        ]);
        const uden = new Map();
        for (const t of ts.filter(x => x.status === 'aabent' && x.medlem_id)) uden.set(t.id, !(await voksneFor(query, t.medlem_id, idag)).length);
        res.json({
            idag, mail: await mail.kanKlubSende(), fristForslag: tilbud.plusDage(idag, tilbud.FRIST_DAGE),
            forespoergsler: fs.map(f => ({ ...f, spillet_foer: !!f.spillet_foer, navn: tilbud.navn(f), aldersgruppe: tilbud.gruppeISaeson(f.foedselsdato, { saeson_start: idag }) })),
            tilbud: ts.map(({ kode_aftryk, fornavn, efternavn, foedselsdato, f_fornavn, f_efternavn, f_foedselsdato, ...t }) => ({
                ...t, behandlet: !!t.behandlet, udloebet: t.status === 'aabent' && t.frist < idag,
                navn: fornavn ? tilbud.navn({ fornavn, efternavn }) : tilbud.navn({ fornavn: f_fornavn || 'Ukendt', efternavn: f_efternavn }),
                // Kan familien ikke nås på mail, skal klubben ringe og skrive svaret ind
                udenMail: uden.get(t.id) === true }))
        });
    } catch (e) { next(e); }
});

// GET /api/tilbud/hold?medlem_id=  eller  ?forespoergsel_id=  → holdene at vælge imellem
router.get('/hold', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        let p = null;
        if (req.query.medlem_id) p = await queryOne(`SELECT fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE id = ? AND udmeldt IS NULL`, [Number(req.query.medlem_id) || 0]);
        else if (req.query.forespoergsel_id) p = await queryOne(`SELECT fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato FROM hold_forespoergsler WHERE id = ?`, [Number(req.query.forespoergsel_id) || 0]);
        if (!p) return res.status(404).json({ error: 'Spilleren findes ikke længere' });
        res.json({ navn: tilbud.navn(p), hold: await holdTilValg(idag, p.foedselsdato) });
    } catch (e) { next(e); }
});

// POST /api/tilbud  { hold_id, medlem_id | forespoergsel_id, frist } → { id, sendt, udenMail }
// Pladsen holdes fra nu. Klubben må gerne give flere tilbud, end der er pladser: det
// er klubbens valg, ligesom den kan sætte en spiller på et fuldt hold.
router.post('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const frist = tilbud.normaliserFrist(b.frist, idag);
        if (frist.error) return res.status(400).json({ error: frist.error });
        const kode = tilbud.nyKode();
        const t = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const h = await qOne(`SELECT id, navn, pris, ${D('saeson_slut')} AS saeson_slut, ${D('aabner')} AS aabner FROM traeningshold WHERE id = ? AND kladde = FALSE FOR UPDATE`, [Number(b.hold_id) || 0]);
            if (!h || h.saeson_slut < idag) throw fejl(404, 'Holdet findes ikke længere');
            if (h.aabner && frist.value >= h.aabner) throw fejl(400, `Svarfristen skal ligge før ${tilbud.dansk(h.aabner)}, hvor holdet åbner for alle`);
            let medlemId = null, forespoergselId = null;
            if (b.forespoergsel_id) {
                const f = await qOne("SELECT id, medlem_id FROM hold_forespoergsler WHERE id = ? AND status IN ('ny', 'tilbud') FOR UPDATE", [Number(b.forespoergsel_id) || 0]);
                if (!f) throw fejl(404, 'Forespørgslen findes ikke længere');
                forespoergselId = f.id; medlemId = f.medlem_id;
                // Ét tilbud ad gangen pr. forespørgsel: et nyt afløser det gamle
                await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE forespoergsel_id = ? AND status IN ('aabent', 'andet')", [f.id]);
                await q("UPDATE hold_forespoergsler SET status = 'tilbud' WHERE id = ?", [f.id]);
            } else {
                const m = await qOne('SELECT id FROM medlemmer WHERE id = ? AND udmeldt IS NULL', [Number(b.medlem_id) || 0]);
                if (!m) throw fejl(400, 'Medlemmet findes ikke, eller er meldt ud');
                medlemId = m.id;
                if (await qOne("SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ? AND status = 'plads'", [h.id, m.id])) throw fejl(400, 'Medlemmet har allerede en plads på holdet');
                if (await qOne("SELECT id FROM hold_tilbud WHERE hold_id = ? AND medlem_id = ? AND status = 'aabent' AND frist >= ?", [h.id, m.id, idag])) throw fejl(400, 'Medlemmet har allerede et tilbud på holdet');
                // Et ældre svar på samme hold ("andet hold", "stopper") er dermed behandlet
                await q('UPDATE hold_tilbud SET behandlet = TRUE WHERE medlem_id = ? AND behandlet = FALSE AND status <> \'aabent\'', [m.id]);
            }
            const tider = await q(`SELECT ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal FROM traeningshold_tider WHERE hold_id = ? ORDER BY ugedag, fra, id`, [h.id]);
            const pris = (req.klubstyring || []).includes('betaling') ? h.pris : 0;
            const tidTekst = traening.tiderTekst(tider).slice(0, 400);
            const r = await q('INSERT INTO hold_tilbud (hold_id, medlem_id, forespoergsel_id, frist, pris, hold_navn, tid_tekst, kode_aftryk, af) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [h.id, forespoergselId ? null : medlemId, forespoergselId, frist.value, pris, h.navn, tidTekst, tilbud.kodeAftryk(req.clubSubdomain, kode), hvem(req)]);
            return { id: r.insertId, hold_id: h.id, medlem_id: forespoergselId ? null : medlemId, forespoergsel_id: forespoergselId, frist: frist.value, pris, hold_navn: h.navn, tid_tekst: tidTekst, kode };
        });
        const sendt = await sendTilbud(query, { t, klub: klubNavn(req), adresse: side(req, 'plads.html'), idag });
        res.status(201).json({ success: true, id: t.id, sendt, udenMail: sendt === 0 });
    } catch (e) { svarFejl(res, next)(e); }
});

// POST /api/tilbud/:id/traek — klubben trækker et åbent tilbud tilbage; pladsen bliver ledig
router.post('/:id(\\d+)/traek', async (req, res, next) => {
    try {
        const r = await query("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE, svaret = UTC_TIMESTAMP(), svaret_af = ?, svar_maade = 'klub' WHERE id = ? AND status IN ('aabent', 'andet', 'stop')", [hvem(req), req.params.id]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Tilbuddet er allerede besvaret eller trukket tilbage' });
        res.json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/tilbud/:id/svar  { svar: 'ja' | 'nej' | 'andet' | 'stop', hvordan } — klubben skriver
// et svar ind, som familien har givet i telefonen eller i hallen. Det er familiens
// aktive ja: hvem der skrev det ind, og hvordan svaret blev givet, gemmes.
router.post('/:id(\\d+)/svar', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const hvordan = String(b.hvordan || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!hvordan) return res.status(400).json({ error: 'Skriv, hvordan familien svarede (fx "i telefonen")' });
        const ud = await transaktion(({ query: q, queryOne: qOne }) => tilbud.svar(q, qOne, {
            id: Number(req.params.id), svar: b.svar, af: `${hvem(req)} (${hvordan})`, maade: 'klub', idag,
            synk: (q2) => synkHvisBetaling(req, q2) }));
        res.json({ success: true, ...ud });
    } catch (e) { svarFejl(res, next)(e); }
});

// POST /api/tilbud/:id/behandlet — "andet hold" eller "stopper" er set og taget hånd om
router.post('/:id(\\d+)/behandlet', async (req, res, next) => {
    try {
        const r = await query("UPDATE hold_tilbud SET behandlet = TRUE WHERE id = ? AND status <> 'aabent'", [req.params.id]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Tilbuddet findes ikke længere' });
        res.json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/tilbud/forespoergsler/:id/luk — afslut uden tilbud (fx svaret på mail eller telefon)
router.post('/forespoergsler/:id(\\d+)/luk', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const r = await q("UPDATE hold_forespoergsler SET status = 'lukket', lukket = UTC_TIMESTAMP(), lukket_af = ? WHERE id = ? AND status IN ('ny', 'tilbud')", [hvem(req), req.params.id]);
            if (!r.affectedRows) throw fejl(404, 'Forespørgslen er allerede afsluttet');
            await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE forespoergsel_id = ? AND status IN ('aabent', 'andet')", [req.params.id]);
        });
        res.json({ success: true });
    } catch (e) { svarFejl(res, next)(e); }
});

module.exports = router;
