// Fordeling af spillere til næste sæson (klubstyring, sæsonskifte): klubbens plan
// for, hvilket hold hver af denne sæsons spillere skal have tilbudt, tallene pr.
// hold, og udsendelsen af tilbud til hele klubben med én mail pr. familie.
// Reglerne står i config/fordeling.js; tilbuddene er de samme som resten af året
// (config/tilbud.js, routes/tilbud.js).
//
// Kun den, der styrer holdene (siden Træningshold): listen har børns navne og alder.
const express = require('express');
const router = express.Router();
const { query, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const fordeling = require('../config/fordeling');
const tilbud = require('../config/tilbud');
const traening = require('../config/traening');
const mail = require('../config/mail');
const { voksneFor } = require('./tilbud');
const udmeldelse = require('../config/udmeldelse');
const saesonstart = require('../config/saesonstart');
const betaling = require('../config/betaling');
const { koebenhavnNu } = require('./tournaments');

router.use(traeningLimiter, clubAdminAuth, kraevDel('traening'), requirePage('traeningshold'));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const UTC = (felt) => `DATE_FORMAT(CONVERT_TZ(${felt}, @@session.time_zone, '+00:00'), '%Y-%m-%dT%H:%i:%sZ')`;
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
const side = (req, fil) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/${fil}`;
const MAKS_MAILS = 250;   // som mail til et hold: Brevos gratis niveau er ca. 300 mail om dagen
const ind = (l) => l.map(() => '?').join(',');
// Et tilbud, der stadig gælder eller er besvaret: spilleren får ikke et nyt på samme hold
const GAELDER = ['aabent', 'ja', 'andet', 'stop', 'nej'];

/**
 * Alt, fordelingen bygger på, læst på én gang:
 *   naeste: næste sæsons hold (kladden og de viste), nu: denne sæsons hold,
 *   paa: spillerne med en plads på denne sæsons hold, plan: klubbens placeringer,
 *   tb: tilbud på næste sæsons hold, pladser: dem, der allerede har sagt ja.
 */
async function laes(q, idag) {
    const HOLD = `id, navn, gruppe, pladser, pris, alder_fra, alder_til, kladde, kopi_af, tilmelding_form, aabner_form, aendret_af, ${UTC('aendret_tid')} AS aendret_tid, ${D('aabner')} AS aabner, ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut`;
    const orden = "ORDER BY FIELD(gruppe, 'ungdom', 'senior', 'motionist'), navn, id";
    const [naeste, nu] = await Promise.all([
        q(`SELECT ${HOLD} FROM traeningshold WHERE saeson_slut >= ? AND (kladde = TRUE OR saeson_start > ?) ${orden}`, [idag, idag]),
        q(`SELECT ${HOLD} FROM traeningshold WHERE kladde = FALSE AND saeson_start <= ? AND saeson_slut >= ? ${orden}`, [idag, idag])
    ]);
    const nuIder = nu.map(h => h.id), naesteIder = naeste.map(h => h.id);
    const [paa, plan, tb, pladser] = await Promise.all([
        nuIder.length ? q(`SELECT hm.hold_id, hm.medlem_id, m.fornavn, m.efternavn, ${D('m.foedselsdato')} AS foedselsdato, ${D('m.udmeldes')} AS udmeldes
                           FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
                           WHERE hm.status = 'plads' AND m.udmeldt IS NULL AND hm.hold_id IN (${ind(nuIder)}) ORDER BY m.fornavn, m.efternavn, m.id`, nuIder) : [],
        q(`SELECT medlem_id, fra_hold_id, hold_id, af, ${UTC('aendret')} AS aendret FROM hold_fordeling`),
        naesteIder.length ? q(`SELECT id, hold_id, medlem_id, status, ${D('frist')} AS frist FROM hold_tilbud WHERE medlem_id IS NOT NULL AND hold_id IN (${ind(naesteIder)}) ORDER BY id`, naesteIder) : [],
        naesteIder.length ? q(`SELECT hold_id, medlem_id FROM traeningshold_medlemmer WHERE status = 'plads' AND hold_id IN (${ind(naesteIder)})`, naesteIder) : []
    ]);
    // Til overblikket "Klar til sæsonstart?": har holdet en træningstid?
    // og til antal træninger om ugen pr. spiller, og om to af spillerens hold ligger samtidig
    const tider = naesteIder.length ? await q(`SELECT hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til FROM traeningshold_tider WHERE hold_id IN (${ind(naesteIder)}) ORDER BY ugedag, fra, id`, naesteIder) : [];
    const tidFor = new Map(naesteIder.map(id => [id, tider.filter(t => t.hold_id === id)]));
    for (const h of naeste) h.tider = tidFor.get(h.id).length;
    // Et hold mere til en spiller (migration 105). Før migrationen: ingen
    const ekstra = naesteIder.length ? await q(`SELECT medlem_id, hold_id, af, ${UTC('aendret')} AS aendret FROM hold_fordeling_ekstra WHERE hold_id IN (${ind(naesteIder)}) ORDER BY aendret, hold_id`, naesteIder)
        .catch(e => { if (e.code === 'ER_NO_SUCH_TABLE') return []; throw e; }) : [];
    return { naeste, nu, paa, plan, tb, pladser, ekstra, tidFor };
}

// Spillerens status på det hold, der er planlagt: 'plads', tilbuddets status eller ''
function statusFor(d, medlemId, holdId, idag) {
    if (!holdId) return '';
    if (d.pladser.some(p => p.hold_id === holdId && p.medlem_id === medlemId)) return 'plads';
    const t = d.tb.filter(x => x.hold_id === holdId && x.medlem_id === medlemId).pop();
    if (!t) return '';
    return t.status === 'aabent' && t.frist < idag ? 'udloebet' : t.status;
}
// Kan placeringen stadig ændres? Ikke når tilbuddet er ude eller besvaret med ja
const laast = (status) => ['plads', 'aabent', 'ja'].includes(status);

function overblik(d, idag) {
    const holdNu = new Map(d.nu.map(h => [h.id, h]));
    const start = d.naeste.length ? d.naeste.map(h => h.saeson_start).sort()[0] : '';
    const spillere = d.paa.filter(p => holdNu.has(p.hold_id)).map(p => {
        const fra = holdNu.get(p.hold_id);
        const r = d.plan.find(x => x.medlem_id === p.medlem_id && x.fra_hold_id === p.hold_id);
        const f = fordeling.forslag(p, fra, d.naeste);
        const holdId = r ? r.hold_id : null;
        return { medlem_id: p.medlem_id, navn: tilbud.navn(p), gruppe: start && p.foedselsdato ? tilbud.gruppeISaeson(p.foedselsdato, { saeson_start: start }) : '',
            fra_hold_id: fra.id, fra_hold: fra.navn, placeret: !!r, hold_id: holdId,
            forslag: f.hold_id, grund: f.grund, grundTekst: fordeling.GRUND_TEKST[f.grund] || '', status: statusFor(d, p.medlem_id, holdId, idag), udmeldes: p.udmeldes || null,
            // Hvem der har placeret spilleren, og hvornår
            af: r ? r.af : '', aendret: r ? r.aendret : null };
    });
    // Et hold mere til spilleren: en række for sig, så tal, tilbud og svar følger med som for de andre.
    // Kun til spillere på denne sæsons hold, og ikke et hold, spilleren allerede er placeret på
    const naesteNavn = new Map(d.naeste.map(h => [h.id, h]));
    const set = new Set();
    for (const e of d.ekstra || []) {
        const p = d.paa.find(x => x.medlem_id === e.medlem_id && holdNu.has(x.hold_id));
        if (!p || !naesteNavn.has(e.hold_id) || set.has(`${e.medlem_id}:${e.hold_id}`) || spillere.some(s => s.medlem_id === e.medlem_id && s.hold_id === e.hold_id)) continue;
        set.add(`${e.medlem_id}:${e.hold_id}`);
        spillere.splice(spillere.map(s => s.medlem_id).lastIndexOf(e.medlem_id) + 1, 0, { medlem_id: p.medlem_id, navn: tilbud.navn(p),
            gruppe: start && p.foedselsdato ? tilbud.gruppeISaeson(p.foedselsdato, { saeson_start: start }) : '',
            fra_hold_id: 0, fra_hold: '', ekstra: true, placeret: true, hold_id: e.hold_id, forslag: null, grund: '', grundTekst: '',
            status: statusFor(d, p.medlem_id, e.hold_id, idag), udmeldes: p.udmeldes || null, af: e.af, aendret: e.aendret });
    }
    // Træninger om ugen i næste sæson pr. spiller: de planlagte hold og dem, spilleren allerede har plads på.
    // Et nej eller "stopper" tæller ikke med. samtidig: navnet på et andet af spillerens hold, der ligger oven i
    const TAELLER_IKKE = ['nej', 'stop', 'andet'];
    const prMedlem = new Map();
    for (const s of spillere) {
        const m = prMedlem.get(s.medlem_id) || prMedlem.set(s.medlem_id, new Set(d.pladser.filter(x => x.medlem_id === s.medlem_id).map(x => x.hold_id))).get(s.medlem_id);
        if (s.hold_id && !TAELLER_IKKE.includes(s.status)) m.add(s.hold_id);
    }
    for (const s of spillere) {
        const mine = [...prMedlem.get(s.medlem_id)];
        s.traeninger = fordeling.traeninger(mine, d.tidFor);
        s.holdNaeste = mine.length;
        const oven = s.hold_id ? mine.find(id => id !== s.hold_id && fordeling.samtidig(d.tidFor.get(id), d.tidFor.get(s.hold_id))) : null;
        s.samtidig = oven ? naesteNavn.get(oven).navn : '';
    }
    // Uafklaret: tilbuddet gælder ikke længere, og spilleren har ingen plads i næste sæson
    const harPlads = new Set(d.pladser.map(p => p.medlem_id));
    // (et nej til et ekstra hold gør ikke spilleren uafklaret)
    for (const s of spillere) s.uafklaret = !s.ekstra && fordeling.UAFKLARET.includes(s.status) && !harPlads.has(s.medlem_id);
    const tal = fordeling.tal(spillere.filter(s => s.hold_id), d.naeste);
    const hold = d.naeste.map(h => {
        const mine = spillere.filter(s => s.hold_id === h.id);
        const n = (...st) => new Set(mine.filter(s => st.includes(s.status)).map(s => s.medlem_id)).size;
        return { id: h.id, navn: h.navn, gruppe: h.gruppe, alder: tilbud.alderTekst(h), pladser: h.pladser, kladde: !!h.kladde, kopi_af: h.kopi_af, tider: h.tider || 0, ...tal.get(h.id),
            tilbudUde: n('aabent'), ja: n('ja', 'plads'), andet: n('andet', 'stop', 'nej'), mangler: n('', 'udloebet', 'trukket'),
            // Åbning for alle: datoen, og tilmeldingen holdet får (forslag: som holdet, det er kopieret fra)
            aabner: h.aabner || null, tilmelding_form: h.tilmelding_form, aabnet: h.tilmelding_form !== 'lukket',
            aabner_form: h.aabner_form || (holdNu.get(h.kopi_af) || {}).tilmelding_form || 'aftale' };
    });
    const datoer = [...new Set(hold.filter(h => h.aabner).map(h => h.aabner))].sort();
    const slut = d.naeste.map(h => h.saeson_slut).sort().pop();
    return { start, saeson: slut ? betaling.saeson(slut) : '', aabner: datoer[0] || null, hold, spillere, sidst: fordeling.sidst([...d.plan.map(r => ({ af: r.af, tid: r.aendret })), ...d.naeste.map(h => ({ af: h.aendret_af, tid: h.aendret_tid }))]) };
}

// GET /api/fordeling → { idag, start, mail, fristForslag, hold: [...], spillere: [...] }
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const d = await laes(query, idag);
        // Kontingentets betalingsdato for næste sæson (sættes under Betaling): kun til oplysning her
        const slut = d.naeste.map(h => h.saeson_slut).sort()[0];
        const medBetaling = (req.klubstyring || []).includes('betaling') && d.naeste.some(h => h.pris > 0);
        const betales = medBetaling ? { saeson: betaling.saeson(slut), dato: await require('./betaling').betalesSenest(query, slut) } : null;
        const o = overblik(d, idag);
        res.json({ idag, betales, klar: saesonstart.klar({ idag, start: o.start, hold: o.hold, spillere: o.spillere, betales }), mail: await mail.kanKlubSende(), fristForslag: tilbud.plusDage(idag, fordeling.FRIST_DAGE), maksMails: MAKS_MAILS, ...o });
    } catch (e) { next(e); }
});

// PUT /api/fordeling  { placeringer: [{ medlem_id, fra_hold_id, hold_id | null, fjern }] }  eller  { forslag: true }
// hold_id null = klubben har valgt, at spilleren ikke får et tilbud. fjern = ikke placeret igen.
// forslag: alle, der ikke er placeret og har et forslag, får det ("samme hold" til alle med ét tryk).
// En placering, hvor tilbuddet er ude eller besvaret med ja, ændres ikke her: træk tilbuddet tilbage først.
router.put('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const gemt = await transaktion(async ({ query: q }) => {
            const d = await laes(q, idag);
            const o = overblik(d, idag);
            const naeste = new Set(d.naeste.map(h => h.id));
            const oensker = b.forslag === true
                ? o.spillere.filter(s => !s.placeret && s.forslag).map(s => ({ medlem_id: s.medlem_id, fra_hold_id: s.fra_hold_id, hold_id: s.forslag }))
                : (Array.isArray(b.placeringer) ? b.placeringer : []).slice(0, 2000);
            let n = 0;
            for (const p of oensker) {
                const s = o.spillere.find(x => !x.ekstra && x.medlem_id === Number(p.medlem_id) && x.fra_hold_id === Number(p.fra_hold_id));
                if (!s) throw fejl(400, 'Spilleren står ikke længere på holdet');
                if (laast(s.status)) throw fejl(400, `${s.navn} har allerede fået tilbuddet. Træk det tilbage, før holdet ændres.`);
                if (p.fjern === true) {
                    n += (await q('DELETE FROM hold_fordeling WHERE medlem_id = ? AND fra_hold_id = ?', [s.medlem_id, s.fra_hold_id])).affectedRows;
                    continue;
                }
                const holdId = p.hold_id === null || p.hold_id === undefined || p.hold_id === '' ? null : Number(p.hold_id);
                if (holdId !== null && !naeste.has(holdId)) throw fejl(400, 'Holdet hører ikke til næste sæson');
                await q('INSERT INTO hold_fordeling (medlem_id, fra_hold_id, hold_id, af) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE hold_id = VALUES(hold_id), af = VALUES(af)',
                    [s.medlem_id, s.fra_hold_id, holdId, hvem(req)]);
                n++;
            }
            return n;
        });
        res.json({ success: true, gemt });
    } catch (e) { svarFejl(res, next)(e); }
});

// PUT /api/fordeling/ekstra  { medlem_id, hold_id }  eller  { medlem_id, hold_id, fjern: true }
// Et hold mere i næste sæson til en spiller, så spilleren får mere end én træning. Holdet må ikke
// ligge samtidig med et af spillerens andre hold. Fjernes ikke, når tilbuddet er ude eller besvaret med ja.
router.put('/ekstra', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const medlemId = Number(b.medlem_id), holdId = Number(b.hold_id);
        await transaktion(async ({ query: q }) => {
            const d = await laes(q, idag);
            const o = overblik(d, idag);
            const mine = o.spillere.filter(s => s.medlem_id === medlemId);
            if (!mine.length) throw fejl(400, 'Spilleren står ikke længere på et hold');
            const h = d.naeste.find(x => x.id === holdId);
            if (!h) throw fejl(400, 'Holdet hører ikke til næste sæson');
            if (b.fjern === true) {
                const s = mine.find(x => x.ekstra && x.hold_id === holdId);
                if (s && laast(s.status)) throw fejl(400, `${s.navn} har allerede fået tilbuddet. Træk det tilbage, før holdet fjernes.`);
                await q('DELETE FROM hold_fordeling_ekstra WHERE medlem_id = ? AND hold_id = ?', [medlemId, holdId]);
                return;
            }
            if (mine.some(s => s.hold_id === holdId) || d.pladser.some(p => p.medlem_id === medlemId && p.hold_id === holdId)) throw fejl(400, `${mine[0].navn} er allerede sat på ${h.navn}`);
            const andre = [...new Set([...mine.map(s => s.hold_id).filter(Boolean), ...d.pladser.filter(p => p.medlem_id === medlemId).map(p => p.hold_id)])];
            const oven = andre.find(id => fordeling.samtidig(d.tidFor.get(id), d.tidFor.get(holdId)));
            if (oven) throw fejl(400, `${h.navn} ligger samtidig med ${d.naeste.find(x => x.id === oven).navn}, som ${mine[0].navn} også er sat på`);
            await q('INSERT INTO hold_fordeling_ekstra (medlem_id, hold_id, af) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE af = VALUES(af)', [medlemId, holdId, hvem(req)]);
        });
        res.json({ success: true });
    } catch (e) { svarFejl(res, next)(e); }
});

// PUT /api/fordeling/aabning  { dato, hold: [{ id, form }] }
// Dagen, hvor næste sæsons hold åbner for alle. Om morgenen den dag udløber de tilbud,
// der ikke er svaret på (pladserne bliver ledige), og holdet får sin tilmelding
// (åben, efter aftale eller fortsat lukket). dato tom = ingen åbning. Et hold, klubben
// allerede selv har åbnet, røres ikke.
router.put('/aabning', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const a = fordeling.normaliserAabning(req.body, idag);
        if (a.error) return res.status(400).json({ error: a.error });
        const n = await transaktion(async ({ query: q }) => {
            const d = await laes(q, idag);
            const o = overblik(d, idag);
            if (a.value.dato && d.naeste.some(h => a.value.dato > h.saeson_slut)) throw fejl(400, 'Datoen ligger efter sæsonens slut');
            // Åbne tilbud skal have svarfrist før åbningen: ellers forsvinder pladsen før fristen
            const ider = d.naeste.map(h => h.id);
            const sent = a.value.dato && ider.length
                ? await q(`SELECT 1 FROM hold_tilbud WHERE status = 'aabent' AND frist >= ? AND hold_id IN (${ider.map(() => '?').join(',')}) LIMIT 1`, [a.value.dato, ...ider]) : [];
            if (sent.length) {
                throw fejl(400, 'Der er sendt tilbud med svarfrist på eller efter den dato. Vælg en senere dato, så ingen mister pladsen før fristen.');
            }
            let antal = 0;
            for (const h of o.hold) {
                const form = a.value.form.get(h.id) || h.aabner_form;
                antal += (await q('UPDATE traeningshold SET aabner = ?, aabner_form = ?, aendret_af = ?, aendret_tid = NOW() WHERE id = ? AND tilmelding_form = ?', [a.value.dato, a.value.dato ? form : null, hvem(req), h.id, 'lukket'])).affectedRows;
            }
            return antal;
        });
        res.json({ success: true, hold: n });
    } catch (e) { svarFejl(res, next)(e); }
});

// PUT /api/fordeling/udmeld  { uafklarede: true }  eller  { medlem_id, fortryd: true }
// uafklarede: alle uafklarede uden plads i næste sæson meldes ud ved sæsonens slut
// (sidste dag på deres hold; natjobbet gør det morgenen efter). De meldes aldrig ud af
// sig selv: det er klubbens tryk. fortryd: medlemmets planlagte udmeldelse fjernes.
router.put('/udmeld', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const svar = await transaktion(async ({ query: q }) => {
            const o = overblik(await laes(q, idag), idag);
            if (b.fortryd === true) {
                if (!o.spillere.some(s => s.medlem_id === Number(b.medlem_id))) throw fejl(400, 'Spilleren står ikke længere på holdet');
                await udmeldelse.fortryd(q, Number(b.medlem_id));
                return { planlagt: 0 };
            }
            if (b.uafklarede !== true) throw fejl(400, 'Vælg, hvem der skal meldes ud');
            let planlagt = 0;
            for (const id of new Set(o.spillere.filter(s => s.uafklaret && !s.udmeldes).map(s => s.medlem_id))) {
                // Uafklaret på ét hold, men ja eller åbent tilbud på et andet: spilleren er ikke på vej ud
                if (o.spillere.some(s => s.medlem_id === id && ['plads', 'ja', 'aabent'].includes(s.status))) continue;
                if (await udmeldelse.planlaeg(q, id, 'uafklaret', idag)) planlagt++;
            }
            return { planlagt };
        });
        res.json({ success: true, ...svar });
    } catch (e) { svarFejl(res, next)(e); }
});

/**
 * Natjobbet: holdene, der åbner i dag (eller skulle være åbnet). Tilbud uden svar
 * udløber, så pladserne bliver ledige, og holdet får sin tilmelding. → antal hold
 */
async function aabn(q, idag) {
    const hold = await q('SELECT id, tilmelding_form, aabner_form FROM traeningshold WHERE aabner IS NOT NULL AND aabner <= ? AND kladde = FALSE', [idag]);
    for (const h of hold) {
        await q("UPDATE hold_tilbud SET status = 'udloebet' WHERE status = 'aabent' AND hold_id = ?", [h.id]);
        // Har klubben selv åbnet holdet i mellemtiden, beholder det sin tilmelding
        const form = h.tilmelding_form === 'lukket' && tilbud.FORMER.includes(h.aabner_form) ? h.aabner_form : h.tilmelding_form;
        await q('UPDATE traeningshold SET tilmelding_form = ?, tilmelding = ?, aabner = NULL, aabner_form = NULL WHERE id = ?', [form, form === 'aaben', h.id]);
    }
    return hold.length;
}
router.aabn = aabn;

// POST /api/fordeling/send  { hold: [id], frist } → { oprettet, mails, udenMail: [navn] }
// Sender tilbud til de spillere, der er placeret på de valgte hold og ikke har et
// tilbud eller en plads i forvejen. Hver familie får én mail med alle sine spillere.
// Holdene skal være vist for medlemmerne: familien skal kunne se holdet, den siger ja til.
router.post('/send', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const frist = tilbud.normaliserFrist(b.frist === undefined || b.frist === '' ? tilbud.plusDage(idag, fordeling.FRIST_DAGE) : b.frist, idag);
        if (frist.error) return res.status(400).json({ error: frist.error });
        if (!await mail.kanKlubSende()) return res.status(503).json({ error: 'Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.', mailMangler: true });
        const valgte = new Set((Array.isArray(b.hold) ? b.hold : []).map(Number));
        const medPris = (req.klubstyring || []).includes('betaling');
        const nye = await transaktion(async ({ query: q }) => {
            // Låsen først: trykker to på "Send" samtidig, venter den anden og ser den førstes tilbud
            await q('SELECT id FROM traeningshold WHERE saeson_slut >= ? FOR UPDATE', [idag]);
            const d = await laes(q, idag);
            const hold = d.naeste.filter(h => valgte.has(h.id));
            if (!hold.length) throw fejl(400, 'Vælg mindst ét hold');
            if (hold.some(h => h.kladde)) throw fejl(400, 'Vis sæsonen for medlemmerne, før der sendes tilbud på holdene');
            const aabner = hold.map(h => h.aabner).filter(Boolean).sort()[0];
            if (aabner && frist.value >= aabner) throw fejl(400, `Svarfristen skal ligge før ${tilbud.dansk(aabner)}, hvor holdene åbner for alle`);
            // Låser holdene, så to udsendelser ikke giver samme spiller to tilbud
            await q(`SELECT id FROM traeningshold WHERE id IN (${ind(hold.map(h => h.id))}) FOR UPDATE`, hold.map(h => h.id));
            const o = overblik(await laes(q, idag), idag);
            const skal = new Map();   // "hold:medlem" → spilleren; to af spillerens hold kan pege på samme hold
            for (const s of o.spillere) if (s.hold_id && valgte.has(s.hold_id) && !GAELDER.includes(s.status) && s.status !== 'plads') skal.set(`${s.hold_id}:${s.medlem_id}`, s);
            if (!skal.size) throw fejl(400, 'Ingen af de placerede spillere på de valgte hold mangler et tilbud');
            // Hvem får mailen? Tjekkes før noget oprettes, så loftet ikke rammes midt i en udsendelse
            const til = new Map();
            for (const id of new Set([...skal.values()].map(s => s.medlem_id))) til.set(id, await voksneFor(q, id, idag));
            const adresser = new Set([...til.values()].flat());
            if (adresser.size > MAKS_MAILS) throw fejl(400, `Der kan højst sendes til ${MAKS_MAILS} adresser ad gangen, og det her er ${adresser.size}. Send til nogle af holdene nu og resten i morgen.`);
            const ud = [];
            const datoer = medPris ? new Map((await q(`SELECT saeson, ${D('forfalder')} AS dato FROM saeson_betaling WHERE forfalder >= ?`, [idag])).map(r => [r.saeson, r.dato])) : new Map();
            for (const s of skal.values()) {
                const h = hold.find(x => x.id === s.hold_id);
                const tider = await q(`SELECT ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal FROM traeningshold_tider WHERE hold_id = ? ORDER BY ugedag, fra, id`, [h.id]);
                const kode = tilbud.nyKode();
                const t = { hold_navn: h.navn, tid_tekst: traening.tiderTekst(tider).slice(0, 400), pris: medPris ? h.pris : 0, frist: frist.value, senest: datoer.get(betaling.saeson(h.saeson_slut)) || null };
                const r = await q('INSERT INTO hold_tilbud (hold_id, medlem_id, forespoergsel_id, frist, pris, hold_navn, tid_tekst, kode_aftryk, af) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)',
                    [h.id, s.medlem_id, t.frist, t.pris, t.hold_navn, t.tid_tekst, tilbud.kodeAftryk(req.clubSubdomain, kode), hvem(req)]);
                ud.push({ spiller: s.navn, medlem_id: s.medlem_id, t, link: `${side(req, 'plads.html')}?t=${r.insertId}.${kode}`, til: til.get(s.medlem_id) || [] });
            }
            return ud;
        });
        // Én mail pr. adresse med alle familiens tilbud
        const prAdresse = new Map();
        for (const x of nye) for (const a of x.til) prAdresse.set(a, [...(prAdresse.get(a) || []), x]);
        const minside = (req.klubstyring || []).includes('minside') ? side(req, 'minside.html') : '';
        let mails = 0;
        for (const [a, liste] of prAdresse) {
            const m = fordeling.familieMail({ klub: req.klubNavn || 'klubben', tilbudListe: liste, frist: frist.value, minside });
            if (await mail.send({ til: a, emne: m.emne, tekst: m.tekst })) mails++;
        }
        res.status(201).json({ success: true, oprettet: nye.length, mails, udenMail: [...new Set(nye.filter(x => !x.til.length).map(x => x.spiller))] });
    } catch (e) { svarFejl(res, next)(e); }
});

module.exports = router;
