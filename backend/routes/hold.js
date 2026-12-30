// Holdleder — holdopstilling inde i klubbens admin (docs/hold-site.md).
//
// Siden ligger på klubbens egen adresse (/hold/) og bruger klubbens login.
// Kampdata og point kommer fra stats-backenden, som henter dem hos
// badmintonplayer.dk. Opstillingsdelen af den kan ikke nås udefra; kaldene går
// gennem /data/ her, så kun en holdleder, der er logget ind, kan sætte
// hentninger i gang.
//
// Adgang: side-rettigheden 'holdleder' (config/klubBrugere.js). Hvilken klub
// hos badmintonplayer.dk der er klubbens, vælges under Indstillinger og kræver
// derfor 'settings'. En bruger med alle sider (NULL) har begge.

const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { authMiddleware } = require('../middleware/auth');
const { requirePage } = require('../middleware/pagePermission');

const { rateLimit } = require('express-rate-limit');
const { klientIp } = require('../middleware/rateLimiter');
const H = require('../config/holdOpstilling');
const kalenderfil = require('../config/kalenderfil');

const HOLDLEDER = 'holdleder';
const INDSTILLINGER = 'settings';
// Klubbens klub hos badmintonplayer.dk: { id, navn }
const BP_KLUB = 'hold_bp_klub';
// Klubbens hjemmehal(ler), hvis klubben selv har valgt dem: [navn]. Ellers findes hallen ud fra kampprogrammet.
const HJEMMEHAL = 'hold_hjemmehal';
// Hvornår forældrenes links viser opstillingen: 'altid' eller minutter før kampstart (H.VIS_VALG)
const VIS_OPSTILLING = 'hold_vis_opstilling';
const STATS_URL = (process.env.STATS_URL || 'http://stats-backend:3002').replace(/\/+$/, '');
const STATS_TIMEOUT_MS = 60000;

const holdleder = [authMiddleware, requirePage(HOLDLEDER)];
const indstillinger = [authMiddleware, requirePage(INDSTILLINGER)];

const mangler = (u, side) => !!u && u.role === 'club_admin' && Array.isArray(u.permissions) && !u.permissions.includes(side);

// Holdleder ELLER Indstillinger — til det, begge sider har brug for
function holdlederEllerIndstillinger(req, res, next) {
    if (mangler(req.user, HOLDLEDER) && mangler(req.user, INDSTILLINGER)) {
        return res.status(403).json({ error: 'Din adgang omfatter ikke denne side' });
    }
    next();
}

// { value: { id, navn } } eller { error }
function tolkBpKlub(body) {
    const id = String(body && body.id != null ? body.id : '').trim();
    const navn = typeof (body && body.navn) === 'string' ? body.navn.trim() : '';
    if (!/^\d{1,9}$/.test(id)) return { error: 'Klubbens nummer hos badmintonplayer.dk mangler' };
    if (navn.length < 2 || navn.length > 120) return { error: 'Klubbens navn skal være 2-120 tegn' };
    return { value: { id, navn } };
}

async function hentBpKlub() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [BP_KLUB]);
    if (!r || !r.setting_value) return null;
    try {
        return tolkBpKlub(JSON.parse(r.setting_value)).value || null;
    } catch {
        return null;
    }
}

// De kald hos stats-backenden, en holdleder må lave
const DATA_STIER = [
    { re: /^\/seasons$/, metode: 'GET' },
    { re: /^\/clubs$/, metode: 'GET' },
    { re: /^\/jobs\/[A-Za-z0-9_-]{1,64}$/, metode: 'GET' },
    { re: /^\/opstilling\/(klub|modstander)$/, metode: 'GET' },
    { re: /^\/opstilling\/point$/, metode: 'POST' }
];

// ('/opstilling/klub', 'GET') → '/api/opstilling/klub', ellers null
function dataSti(sti, metode) {
    return DATA_STIER.some((x) => x.metode === metode && x.re.test(sti)) ? '/api' + sti : null;
}

async function videreTilStats(req, res, sti) {
    const i = req.originalUrl.indexOf('?');
    const qs = i === -1 ? '' : req.originalUrl.slice(i);
    const cf = req.headers['cf-connecting-ip'];
    const headers = {
        // stats-backenden tæller nye opslag pr. besøgende — giv den brugerens adresse, ikke vores
        'CF-Connecting-IP': (typeof cf === 'string' && cf.trim()) ? cf.trim() : (req.ip || ''),
        Accept: 'application/json'
    };
    const valg = { method: req.method, headers, signal: AbortSignal.timeout(STATS_TIMEOUT_MS) };
    if (req.method === 'POST') {
        headers['Content-Type'] = 'application/json';
        valg.body = JSON.stringify(req.body || {});
    }
    let svar, tekst;
    try {
        svar = await fetch(STATS_URL + sti + qs, valg);
        tekst = await svar.text();
    } catch {
        return res.status(502).json({ error: 'Kampdata kan ikke hentes lige nu — prøv igen om lidt.' });
    }
    res.status(svar.status).type('application/json').send(tekst || '{}');
}

async function hentVis() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [VIS_OPSTILLING]);
    const t = r ? H.tolkVis(r.setting_value) : null;
    return t && !t.error ? t.value : H.VIS_STANDARD;
}

async function hentHaller() {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [HJEMMEHAL]);
    if (!r || !r.setting_value) return [];
    try {
        const l = JSON.parse(r.setting_value);
        return Array.isArray(l) ? l.filter((x) => typeof x === 'string').slice(0, 4) : [];
    } catch {
        return [];
    }
}

// GET /api/hold/mig — hvem er logget ind, og hvilken klub henter vi data for
router.get('/mig', holdleder, async (req, res, next) => {
    try {
        const u = req.user || {};
        res.json({
            brugernavn: u.username || null,
            bpKlub: await hentBpKlub(),
            haller: await hentHaller(),
            visOpstilling: await hentVis(),
            // må brugeren selv vælge klubben under Indstillinger?
            kanIndstille: !mangler(u, INDSTILLINGER)
        });
    } catch (e) { next(e); }
});

// GET /api/hold/bp-klub — den valgte klub (til Indstillinger)
router.get('/bp-klub', authMiddleware, holdlederEllerIndstillinger, async (req, res, next) => {
    try {
        res.json({ bpKlub: await hentBpKlub(), haller: await hentHaller() });
    } catch (e) { next(e); }
});

// GET /api/hold/klubsoegning?q= — find klubben hos badmintonplayer.dk (til Indstillinger)
router.get('/klubsoegning', authMiddleware, holdlederEllerIndstillinger, (req, res) => videreTilStats(req, res, '/api/clubs'));

// PUT /api/hold/bp-klub — vælg klubben. { id: null } fjerner valget.
router.put('/bp-klub', indstillinger, async (req, res, next) => {
    try {
        if (req.body && req.body.id === null) {
            await query('DELETE FROM settings WHERE setting_key = ?', [BP_KLUB]);
            return res.json({ success: true, bpKlub: null });
        }
        const t = tolkBpKlub(req.body);
        if (t.error) return res.status(400).json({ error: t.error });
        await query(
            `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
            [BP_KLUB, JSON.stringify(t.value)]
        );
        res.json({ success: true, bpKlub: t.value });
    } catch (e) { next(e); }
});

// Den hal, kampprogrammet peger på — kun ud fra det, stats-backenden allerede har hentet
// (passiv). Nyeste sæson først; er dens program ikke hentet endnu, bruges sæsonen før.
async function fundneHaller() {
    const k = await hentBpKlub();
    if (!k) return [];
    const nyeste = H.saesonNu(new Date());
    for (const aar of [nyeste, nyeste - 1]) {
        // Et tomt svar må ikke hænge i cachen her: så kom hallen først frem 5 minutter efter hentningen
        const alle = await klubbensHold(k.id, k.navn, String(aar), { tomIgen: true });
        if (!alle) return null;   // stats-backenden svarer ikke — det er ikke det samme som "ingen hal"
        const fundet = H.findHaller(alle);
        if (fundet.length) return fundet;
    }
    return [];
}

// GET /api/hold/hjemmehal — til Indstillinger: { haller: det klubben selv har skrevet, fundet: det kampprogrammet peger på }.
// Det fundne gemmes aldrig, så det følger kampprogrammet og kan ikke overskrive klubbens eget valg.
router.get('/hjemmehal', indstillinger, async (req, res, next) => {
    try {
        const haller = await hentHaller();
        res.json({ haller, fundet: await fundneHaller() });
    } catch (e) { next(e); }
});

// GET /api/hold/vis-opstilling — til Indstillinger: hvornår forældrenes links viser opstillingen
router.get('/vis-opstilling', indstillinger, async (req, res, next) => {
    try {
        res.json({ vis: await hentVis(), valg: H.VIS_VALG });
    } catch (e) { next(e); }
});

// PUT /api/hold/vis-opstilling — { vis: 'altid' | minutter før kampstart }
router.put('/vis-opstilling', indstillinger, async (req, res, next) => {
    try {
        const t = H.tolkVis(req.body && req.body.vis);
        if (t.error) return res.status(400).json({ error: t.error });
        await query(
            `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
            [VIS_OPSTILLING, String(t.value)]
        );
        res.json({ success: true, vis: t.value });
    } catch (e) { next(e); }
});

// PUT /api/hold/hjemmehal — klubbens egen hal. { haller: 'Hal A, Hal B' }; tom tekst = find den automatisk.
router.put('/hjemmehal', indstillinger, async (req, res, next) => {
    try {
        const t = H.tolkHaller(req.body);
        if (t.error) return res.status(400).json({ error: t.error });
        if (!t.value.length) await query('DELETE FROM settings WHERE setting_key = ?', [HJEMMEHAL]);
        else {
            await query(
                `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
                [HJEMMEHAL, JSON.stringify(t.value)]
            );
        }
        res.json({ success: true, haller: t.value });
    } catch (e) { next(e); }
});

// ── Gemte opstillinger (trin 2, migration 064) ─────────────────────────────
//
// Rækkerne hører til klubbens valgte klub hos badmintonplayer.dk. Alle klubbens
// holdledere må rette alle hold; `version` sørger for, at to, der retter
// samtidig, får besked i stedet for at overskrive hinanden.

const tid = (x) => { const d = x ? new Date(x) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };
const dagTekst = (x) => {
    if (!x) return null;
    if (typeof x === 'string') return x.slice(0, 10);
    const d = new Date(x);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);   // driveren læser DATE som UTC (tenantPools)
};
const laesJson = (t) => { try { return JSON.parse(t); } catch { return null; } };
const brugernavn = (req) => String((req.user && req.user.username) || 'admin').slice(0, 100);

function raekkeUd(r) {
    return {
        data: laesJson(r.data), version: r.version,
        aendretAf: r.aendret_af || null, aendret: tid(r.aendret), kampDag: dagTekst(r.kamp_dag),
        delt: r.del_kode && r.del_udloeber && new Date(r.del_udloeber) > new Date() ? { kode: r.del_kode, udloeber: tid(r.del_udloeber) } : null
    };
}

const afbudUd = (r) => ({ id: r.id, spiller: r.spiller_id, navn: r.navn, fra: dagTekst(r.fra_dag), til: dagTekst(r.til_dag), note: r.note || '', af: r.oprettet_af || '' });

async function klubbensHoldledere() {
    const r = await query('SELECT username, page_permissions FROM club_admins ORDER BY username');
    return r.filter((x) => H.erHoldleder(x.page_permissions)).map((x) => x.username);
}

// Uden valgt klub er der intet at gemme på
async function medKlub(req, res) {
    const k = await hentBpKlub();
    if (!k) res.status(409).json({ error: 'Klubben hos badmintonplayer.dk er ikke valgt endnu' });
    return k;
}

const FIND = 'SELECT * FROM hold_opstillinger WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ?';

// GET /api/hold/opstillinger?saeson= — alt, klubbens holdledere har gemt i sæsonen
router.get('/opstillinger', holdleder, async (req, res, next) => {
    try {
        const saeson = String(req.query.saeson || '');
        if (!/^20\d{2}$/.test(saeson)) return res.status(400).json({ error: 'Sæsonen mangler' });
        const k = await hentBpKlub();
        const hold = {};
        const faa = (n) => (hold[n] = hold[n] || { stand: null, kampe: {}, ledere: [] });
        if (k) {
            for (const r of await query('SELECT * FROM hold_opstillinger WHERE saeson = ? AND bp_klub = ?', [saeson, k.id])) {
                const ud = raekkeUd(r);
                if (!ud.data) continue;
                if (r.kamp_nr === '') faa(r.hold_noegle).stand = { q: ud.data.q || '', version: ud.version, aendretAf: ud.aendretAf, aendret: ud.aendret };
                else faa(r.hold_noegle).kampe[r.kamp_nr] = ud;
            }
            for (const r of await query('SELECT hold_noegle, brugernavn FROM hold_holdledere WHERE saeson = ? AND bp_klub = ? ORDER BY brugernavn', [saeson, k.id])) {
                faa(r.hold_noegle).ledere.push(r.brugernavn);
            }
            for (const r of await query('SELECT hold_noegle, kode, udloeber FROM hold_kalenderlinks WHERE saeson = ? AND bp_klub = ? AND udloeber >= NOW()', [saeson, k.id])) {
                faa(r.hold_noegle).kalender = { kode: r.kode, udloeber: tid(r.udloeber) };
            }
        }
        const brugere = await klubbensHoldledere();
        // Kontaktoplysninger på klubbens holdledere — og sæsonens afbud
        const kontakter = {};
        for (const r of await query('SELECT brugernavn, navn, telefon, mail FROM hold_kontakter')) {
            if (brugere.includes(r.brugernavn)) kontakter[r.brugernavn] = { navn: r.navn, telefon: r.telefon, mail: r.mail };
        }
        const afbud = k ? (await query('SELECT * FROM hold_afbud WHERE saeson = ? AND bp_klub = ? ORDER BY fra_dag, navn', [saeson, k.id])).map(afbudUd) : [];
        res.json({ bpKlub: k, hold, brugere, kontakter, afbud, mig: brugernavn(req) });
    } catch (e) { next(e); }
});

// PUT /api/hold/kontakt — navn, telefon og mail på en af klubbens holdledere.
//   { brugernavn?, navn, telefon, mail } — uden brugernavn: én selv. Holdlederne må rette hinandens.
router.put('/kontakt', holdleder, async (req, res, next) => {
    try {
        const hvem = typeof req.body.brugernavn === 'string' && req.body.brugernavn ? req.body.brugernavn : brugernavn(req);
        if (!(await klubbensHoldledere()).includes(hvem)) return res.status(400).json({ error: 'Brugeren er ikke holdleder i klubben' });
        const t = H.tolkKontakt(req.body);
        if (t.error) return res.status(400).json({ error: t.error });
        const { navn, telefon, mail } = t.value;
        if (!navn && !telefon && !mail) await query('DELETE FROM hold_kontakter WHERE brugernavn = ?', [hvem]);
        else {
            await query(
                `INSERT INTO hold_kontakter (brugernavn, navn, telefon, mail, aendret_af) VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE navn = VALUES(navn), telefon = VALUES(telefon), mail = VALUES(mail), aendret_af = VALUES(aendret_af)`,
                [hvem, navn, telefon, mail, brugernavn(req)]
            );
        }
        res.json({ success: true, brugernavn: hvem, kontakt: t.value });
    } catch (e) { next(e); }
});

// POST /api/hold/afbud — en spiller kan ikke spille i en periode. { saeson, spiller, navn, fra, til, note }
router.post('/afbud', holdleder, async (req, res, next) => {
    try {
        const saeson = String((req.body && req.body.saeson) || '');
        if (!/^20\d{2}$/.test(saeson)) return res.status(400).json({ error: 'Sæsonen mangler' });
        const t = H.tolkAfbud(req.body);
        if (t.error) return res.status(400).json({ error: t.error });
        const k = await medKlub(req, res);
        if (!k) return;
        const a = t.value;
        const antal = await queryOne('SELECT COUNT(*) AS n FROM hold_afbud WHERE saeson = ? AND bp_klub = ?', [saeson, k.id]);
        if (antal.n >= 2000) return res.status(409).json({ error: 'Der er for mange afbud i sæsonen — slet nogle af de gamle' });
        const r = await query(
            'INSERT INTO hold_afbud (saeson, bp_klub, spiller_id, navn, fra_dag, til_dag, note, oprettet_af) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [saeson, k.id, a.spiller, a.navn, a.fra, a.til, a.note, brugernavn(req)]
        );
        res.json({ success: true, afbud: afbudUd(await queryOne('SELECT * FROM hold_afbud WHERE id = ?', [r.insertId])) });
    } catch (e) { next(e); }
});

// DELETE /api/hold/afbud — fjern et afbud. { id }
router.delete('/afbud', holdleder, async (req, res, next) => {
    try {
        const id = Number(req.body && req.body.id);
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Afbuddet mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        await query('DELETE FROM hold_afbud WHERE id = ? AND bp_klub = ?', [id, k.id]);
        res.json({ success: true });
    } catch (e) { next(e); }
});

// Den udgave, der bliver skrevet over eller slettet, lægges i historikken — de fem seneste
// pr. holdkamp. En fejl her må aldrig koste holdlederen den nye opstilling.
async function gemHistorik(gammel, nyData, nyAf) {
    const data = laesJson(gammel.data);
    if (!H.skalIHistorik({ data, af: gammel.aendret_af, aendret: tid(gammel.aendret) }, nyData, nyAf)) return;
    const noegle = [gammel.saeson, gammel.bp_klub, gammel.hold_noegle, gammel.kamp_nr];
    try {
        await query('INSERT INTO hold_historik (saeson, bp_klub, hold_noegle, kamp_nr, data, af, tid) VALUES (?, ?, ?, ?, ?, ?, ?)', [...noegle, gammel.data, gammel.aendret_af, gammel.aendret]);
        const gamle = await query('SELECT id FROM hold_historik WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ? ORDER BY id DESC', noegle);
        for (const r of gamle.slice(H.HISTORIK_ANTAL)) await query('DELETE FROM hold_historik WHERE id = ?', [r.id]);
    } catch (e) { console.error('[hold] historikken kunne ikke gemmes:', e.message); }
}

// GET /api/hold/opstillinger/historik?saeson=&hold=&kampNr= — tidligere udgaver, nyeste først
router.get('/opstillinger/historik', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.query);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Kampens nummer mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        const r = await query('SELECT id, data, af, tid FROM hold_historik WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ? ORDER BY id DESC LIMIT 5', [n.value.saeson, k.id, n.value.hold, n.value.kampNr]);
        res.json({ udgaver: r.map((x) => ({ id: x.id, data: laesJson(x.data), af: x.af, tid: tid(x.tid) })) });
    } catch (e) { next(e); }
});

// PUT /api/hold/opstillinger — gem holdets stand (kampNr '') eller opstillingen til en holdkamp.
//   { saeson, hold, kampNr, data, version, kampDag?, del?, tving? }
// del er det, forældrene ser på holdkampens link (uden point) — fornyes ved hver gemning.
// version er den, klienten sidst så (0 = ny). Har en anden gemt imens: 409 med
// den gemte række, medmindre tving er sat.
router.put('/opstillinger', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error) return res.status(400).json({ error: n.error });
        const { saeson, hold, kampNr } = n.value;
        const d = kampNr ? H.tolkKamp(req.body.data) : H.tolkStand(req.body.data);
        if (d.error) return res.status(400).json({ error: d.error });
        const kampDag = kampNr ? H.tolkDag(req.body.kampDag) : null;
        // En tom opstilling har intet at vise forældrene
        const t = kampNr && req.body.del ? H.tolkDel(req.body.del) : null;
        const del = t && t.value ? JSON.stringify(t.value) : null;
        const k = await medKlub(req, res);
        if (!k) return;
        const af = brugernavn(req);
        const json = JSON.stringify(d.value);
        const set = Number(req.body.version) || 0;
        const noegle = [saeson, k.id, hold, kampNr];

        let nu = await queryOne(FIND, noegle);
        const konflikt = () => res.status(409).json({ error: 'En anden har gemt, siden du åbnede holdet', nu: raekkeUd(nu) });
        if (!nu) {
            try {
                await query(
                    `INSERT INTO hold_opstillinger (saeson, bp_klub, hold_noegle, kamp_nr, data, version, kamp_dag, aendret_af, aendret, del_data)
                     VALUES (?, ?, ?, ?, ?, 1, ?, ?, NOW(), ?)`,
                    [...noegle, json, kampDag, af, del]
                );
            } catch (e) {
                if (e.code !== 'ER_DUP_ENTRY') throw e;
                nu = await queryOne(FIND, noegle);   // en anden nåede at oprette rækken
                return konflikt();
            }
        } else {
            if (nu.version !== set && req.body.tving !== true) return konflikt();
            const r = await query(
                `UPDATE hold_opstillinger SET data = ?, version = version + 1, kamp_dag = COALESCE(?, kamp_dag), aendret_af = ?, aendret = NOW(), del_data = ?
                  WHERE id = ? AND version = ?`,
                [json, kampDag, af, del, nu.id, nu.version]
            );
            if (!r.affectedRows) { nu = await queryOne(FIND, noegle); return konflikt(); }
            if (kampNr) await gemHistorik(nu, d.value, af);
        }
        nu = await queryOne(FIND, noegle);
        // Flyttet kamp: linket følger kampdagen
        if (nu.del_kode && nu.kamp_dag) {
            await query('UPDATE hold_opstillinger SET del_udloeber = ? WHERE id = ?', [H.delUdloeber(dagTekst(nu.kamp_dag)), nu.id]);
            nu = await queryOne(FIND, noegle);
        }
        res.json({ success: true, ...raekkeUd(nu), data: undefined });
    } catch (e) { next(e); }
});

// ── Holddannelse: sæsonens ønskede hold og hvem der skal på dem ──────────────
const HD_FIND = 'SELECT * FROM hold_holddannelse WHERE saeson = ? AND bp_klub = ? AND udgave = ?';
// Udgave 1 eller 2 (mangler den, er det 1). → tal eller null
const hdUdgave = (v) => (v === undefined || v === null || v === '' ? 1 : ([1, 2].includes(Number(v)) ? Number(v) : null));
const hdUd = (r) => (r ? { data: laesJson(r.data), version: r.version, aendretAf: r.aendret_af || '', aendret: tid(r.aendret) } : { data: null, version: 0, aendretAf: '', aendret: null });

// GET /api/hold/holddannelse?saeson=&udgave= — klubbens plan for sæsonen (data er null, når der ingen er)
router.get('/holddannelse', holdleder, async (req, res, next) => {
    try {
        const saeson = String(req.query.saeson || '');
        if (!/^20\d{2}$/.test(saeson)) return res.status(400).json({ error: 'Sæsonen mangler' });
        const udgave = hdUdgave(req.query.udgave);
        if (!udgave) return res.status(400).json({ error: 'Udgaven kendes ikke' });
        const k = await medKlub(req, res);
        if (!k) return;
        res.json(hdUd(await queryOne(HD_FIND, [saeson, k.id, udgave])));
    } catch (e) { next(e); }
});

// PUT /api/hold/holddannelse — gem planen. { saeson, udgave?, data, version, tving? }
// version er den, klienten sidst så (0 = ny). Har en anden gemt imens: 409 med den gemte plan.
router.put('/holddannelse', holdleder, async (req, res, next) => {
    try {
        const saeson = String((req.body && req.body.saeson) || '');
        if (!/^20\d{2}$/.test(saeson)) return res.status(400).json({ error: 'Sæsonen mangler' });
        const udgave = hdUdgave(req.body.udgave);
        if (!udgave) return res.status(400).json({ error: 'Udgaven kendes ikke' });
        const t = H.tolkHolddannelse(req.body.data);
        if (t.error) return res.status(400).json({ error: t.error });
        const k = await medKlub(req, res);
        if (!k) return;
        const json = JSON.stringify(t.value), af = brugernavn(req), set = Number(req.body.version) || 0;
        let nu = await queryOne(HD_FIND, [saeson, k.id, udgave]);
        const konflikt = () => res.status(409).json({ error: 'En anden har gemt planen, siden du åbnede den', nu: hdUd(nu) });
        if (!nu) {
            try {
                await query('INSERT INTO hold_holddannelse (saeson, bp_klub, udgave, data, version, aendret_af, aendret) VALUES (?, ?, ?, ?, 1, ?, NOW())', [saeson, k.id, udgave, json, af]);
            } catch (e) {
                if (e.code !== 'ER_DUP_ENTRY') throw e;
                nu = await queryOne(HD_FIND, [saeson, k.id, udgave]);
                return konflikt();
            }
        } else {
            if (nu.version !== set && req.body.tving !== true) return konflikt();
            const r = await query(
                'UPDATE hold_holddannelse SET data = ?, version = version + 1, aendret_af = ?, aendret = NOW() WHERE saeson = ? AND bp_klub = ? AND udgave = ? AND version = ?',
                [json, af, saeson, k.id, udgave, nu.version]
            );
            if (!r.affectedRows) { nu = await queryOne(HD_FIND, [saeson, k.id, udgave]); return konflikt(); }
        }
        res.json({ success: true, ...hdUd(await queryOne(HD_FIND, [saeson, k.id, udgave])) });
    } catch (e) { next(e); }
});

// DELETE /api/hold/opstillinger — fjern den gemte opstilling til en holdkamp (og dens link)
router.delete('/opstillinger', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Kampens nummer mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        const noegle = [n.value.saeson, k.id, n.value.hold, n.value.kampNr];
        const nu = await queryOne(FIND, noegle);
        if (nu) await gemHistorik(nu, null, '');
        await query('DELETE FROM hold_opstillinger WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ?', noegle);
        res.json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/hold/opstillinger/del — lav (eller find) linket til forældrene for en holdkamp.
// Linket viser altid opstillingen, som den sidst blev gemt.
router.post('/opstillinger/del', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Vælg en holdkamp først' });
        const k = await medKlub(req, res);
        if (!k) return;
        const noegle = [n.value.saeson, k.id, n.value.hold, n.value.kampNr];
        let nu = await queryOne(FIND, noegle);
        if (!nu || !nu.del_data) return res.status(409).json({ error: 'Sæt spillere på holdet, før det deles' });
        if (!nu.kamp_dag) return res.status(409).json({ error: 'Kampens dato mangler — gem opstillingen igen' });
        const udloeber = H.delUdloeber(dagTekst(nu.kamp_dag));
        if (new Date(udloeber.replace(' ', 'T') + 'Z') < new Date()) return res.status(409).json({ error: `Kampen er spillet for mere end ${H.DEL_DAGE} dage siden og kan ikke deles` });
        await query('UPDATE hold_opstillinger SET del_kode = COALESCE(del_kode, ?), del_udloeber = ? WHERE id = ?', [H.nyKode(), udloeber, nu.id]);
        nu = await queryOne(FIND, noegle);
        res.json({ success: true, delt: raekkeUd(nu).delt });
    } catch (e) { next(e); }
});

// DELETE /api/hold/opstillinger/del — stop delingen: linket virker ikke mere
router.delete('/opstillinger/del', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Kampens nummer mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        await query('UPDATE hold_opstillinger SET del_kode = NULL, del_udloeber = NULL WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ?', [n.value.saeson, k.id, n.value.hold, n.value.kampNr]);
        res.json({ success: true, delt: null });
    } catch (e) { next(e); }
});

// GET /api/hold/delt/:kode — ÅBEN: holdkampens opstilling til forældre og spillere.
// Opstillingen, som den sidst blev gemt: tid, sted, hvem der er med, og hvem der
// spiller hvad. Ingen point, ingen spillernumre, intet andet hold.
// Koden kan ikke gættes (32 tilfældige bytes) og dør 7 dage efter kampen.
const deltLimiter = rateLimit({
    windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => klientIp(req),
    message: { error: 'For mange forsøg — prøv igen om lidt' }
});

// ── Holdets kalender til spillere og forældre (trin 3) ─────────────────────
const KAL_FIND = 'SELECT * FROM hold_kalenderlinks WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ?';

// POST /api/hold/kalenderlink — lav (eller find) holdets kalenderlink. { saeson, hold, forny? }
// forny: det gamle link dør, og der laves et nyt.
router.post('/kalenderlink', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle({ ...req.body, kampNr: '' });
        if (n.error) return res.status(400).json({ error: n.error });
        const k = await medKlub(req, res);
        if (!k) return;
        const noegle = [n.value.saeson, k.id, n.value.hold];
        const udloeber = H.kalenderUdloeber(n.value.saeson);
        if (new Date(udloeber.replace(' ', 'T') + 'Z') < new Date()) return res.status(409).json({ error: 'Sæsonen er slut, så kalenderen kan ikke deles' });
        if (req.body.forny === true) await query('DELETE FROM hold_kalenderlinks WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ?', noegle);
        await query(
            `INSERT INTO hold_kalenderlinks (saeson, bp_klub, bp_navn, hold_noegle, kode, udloeber, oprettet_af)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE udloeber = VALUES(udloeber), bp_navn = VALUES(bp_navn)`,
            [n.value.saeson, k.id, k.navn, n.value.hold, H.nyKode(), udloeber, brugernavn(req)]
        );
        const r = await queryOne(KAL_FIND, noegle);
        res.json({ success: true, kalender: { kode: r.kode, udloeber: tid(r.udloeber) } });
    } catch (e) { next(e); }
});

// DELETE /api/hold/kalenderlink — stop delingen af holdets kalender
router.delete('/kalenderlink', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle({ ...req.body, kampNr: '' });
        if (n.error) return res.status(400).json({ error: n.error });
        const k = await medKlub(req, res);
        if (!k) return;
        await query('DELETE FROM hold_kalenderlinks WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ?', [n.value.saeson, k.id, n.value.hold]);
        res.json({ success: true, kalender: null });
    } catch (e) { next(e); }
});

// Klubbens kampe fra stats-backenden — kun det, der allerede er hentet (passiv),
// så et kalenderlink aldrig kan sætte opslag hos badmintonplayer.dk i gang.
const klubCache = new Map();   // 'id|saeson' → { tid, hold }
const KLUB_CACHE_MS = 5 * 60 * 1000;
async function klubbensHold(id, navn, saeson, { tomIgen = false } = {}) {
    const n = `${id}|${saeson}`;
    const c = klubCache.get(n);
    if (c && Date.now() - c.tid < KLUB_CACHE_MS && (c.hold.length || !tomIgen)) return c.hold;
    let hold = null, hentet = null;
    try {
        const qs = new URLSearchParams({ clubId: id, clubName: navn || 'klub', season: saeson, passiv: '1' });
        const svar = await fetch(`${STATS_URL}/api/opstilling/klub?${qs}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (svar.status === 200) {
            const j = await svar.json();
            if (j && j.data && Array.isArray(j.data.hold)) { hold = j.data.hold; hentet = tid(j.data.hentet); }
        } else if (svar.status === 404) hold = [];
    } catch { /* stats-backenden svarer ikke */ }
    if (hold) {
        if (klubCache.size > 50) klubCache.clear();
        klubCache.set(n, { tid: Date.now(), hold, hentet });
    }
    return hold;
}

// Hvornår hentede vi sidst klubbens kampe? (efter klubbensHold)
const kampeHentet = (id, saeson) => (klubCache.get(`${id}|${saeson}`) || {}).hentet || null;

// Holdets kampe for den, der har linket. → { l, d } eller { status, error }
async function kalenderForKode(kode) {
    if (!H.erKode(kode)) return { status: 404, error: 'Linket virker ikke længere' };
    const l = await queryOne('SELECT * FROM hold_kalenderlinks WHERE kode = ? AND udloeber >= NOW()', [kode]);
    if (!l) return { status: 404, error: 'Linket virker ikke længere' };
    const alle = await klubbensHold(l.bp_klub, l.bp_navn, l.saeson);
    if (!alle) return { status: 503, error: 'Kampprogrammet kan ikke hentes lige nu' };
    const h = alle.find((x) => x.noegle === l.hold_noegle) || { hold: l.hold_noegle, aargang: '', raekker: [], puljer: [], kampe: [], spillere: [] };
    const delte = {};
    for (const r of await query(
        "SELECT kamp_nr, del_data FROM hold_opstillinger WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr <> '' AND del_data IS NOT NULL",
        [l.saeson, l.bp_klub, l.hold_noegle]
    )) {
        const d = laesJson(r.del_data);
        if (d) delte[r.kamp_nr] = d;
    }
    const valgte = await hentHaller();
    // Før klubbens tidspunkt sendes kun, hvem der er udtaget — opstillingen forlader ikke serveren
    return { l, d: H.bygKalender(h, delte, l.saeson, valgte.length ? valgte : H.findHaller(alle), await hentVis()) };
}

// GET /api/hold/kalender/:kode.ics — ÅBEN: holdets kampe som et kalender-abonnement.
// Kun hold, tid, sted og resultat — ingen spillernavne (config/kalenderfil.js).
router.get('/kalender/:kode.ics', deltLimiter, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        const r = await kalenderForKode(req.params.kode);
        if (r.status) return res.status(r.status).type('text/plain').send(r.error);
        // Et tomt svar ville tømme kalenderen i telefonen: lad den beholde det, den har
        if (!r.d.kampe.length) return res.status(503).type('text/plain').send('Kampprogrammet kan ikke hentes lige nu');
        const url = `https://${req.hostname}/hold/kalender.html?k=${encodeURIComponent(req.params.kode)}`;
        res.type('text/calendar; charset=utf-8').set('Content-Disposition', 'inline; filename="holdkampe.ics"')
            .send(kalenderfil.abonnement(kalenderfil.kalender(kalenderfil.begivenheder(r.d, url), r.d.hold)));
    } catch (e) { next(e); }
});

// GET /api/hold/kalender/:kode — ÅBEN: holdets kampe for den, der har linket.
router.get('/kalender/:kode', deltLimiter, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        const r = await kalenderForKode(req.params.kode);
        if (r.status) return res.status(r.status).json({ error: r.error });
        res.json({ ...r.d, hentet: kampeHentet(r.l.bp_klub, r.l.saeson), udloeber: tid(r.l.udloeber) });
    } catch (e) { next(e); }
});

// PUT /api/hold/holdledere — hvem har holdet. { saeson, hold, brugere: [brugernavn] }
router.put('/holdledere', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle({ ...req.body, kampNr: '' });
        if (n.error) return res.status(400).json({ error: n.error });
        if (!Array.isArray(req.body.brugere)) return res.status(400).json({ error: 'Listen over holdledere mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        const kendte = new Set(await klubbensHoldledere());
        const valgt = [...new Set(req.body.brugere.filter((b) => typeof b === 'string'))];
        if (valgt.some((b) => !kendte.has(b))) return res.status(400).json({ error: 'En af de valgte er ikke holdleder i klubben' });
        const noegle = [n.value.saeson, k.id, n.value.hold];
        await query('DELETE FROM hold_holdledere WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ?', noegle);
        for (const b of valgt) await query('INSERT IGNORE INTO hold_holdledere (saeson, bp_klub, hold_noegle, brugernavn) VALUES (?, ?, ?, ?)', [...noegle, b]);
        res.json({ success: true, ledere: valgt.sort((a, b) => a.localeCompare(b, 'da')) });
    } catch (e) { next(e); }
});

// GET /api/hold/delt/:kode — ÅBEN: én holdkamps opstilling (se kommentaren ved deltLimiter)
router.get('/delt/:kode', deltLimiter, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        const findesIkke = () => res.status(404).json({ error: 'Linket virker ikke længere' });
        if (!H.erKode(req.params.kode)) return findesIkke();
        const r = await queryOne("SELECT del_data, aendret, del_udloeber, DATE_FORMAT(kamp_dag, '%Y-%m-%d') AS dag FROM hold_opstillinger WHERE del_kode = ? AND del_udloeber >= NOW()", [req.params.kode]);
        const del = r && r.del_data ? laesJson(r.del_data) : null;
        if (!del) return findesIkke();
        res.json({ ...H.deltVisning(del, r.dag, await hentVis(), H.danskNu()), opdateret: tid(r.aendret), udloeber: tid(r.del_udloeber) });
    } catch (e) { next(e); }
});

// /api/hold/data/... — kampdata og point fra stats-backenden, kun for holdledere
router.all('/data/*', holdleder, (req, res) => {
    const til = dataSti('/' + (req.params[0] || ''), req.method);
    if (!til) return res.status(404).json({ error: 'Findes ikke' });
    videreTilStats(req, res, til);
});

module.exports = router;
module.exports.tolkBpKlub = tolkBpKlub;
module.exports.dataSti = dataSti;
