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

const rateLimit = require('express-rate-limit');
const { klientIp } = require('../middleware/rateLimiter');
const H = require('../config/holdOpstilling');

const HOLDLEDER = 'holdleder';
const INDSTILLINGER = 'settings';
// Klubbens klub hos badmintonplayer.dk: { id, navn }
const BP_KLUB = 'hold_bp_klub';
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

// GET /api/hold/mig — hvem er logget ind, og hvilken klub henter vi data for
router.get('/mig', holdleder, async (req, res, next) => {
    try {
        const u = req.user || {};
        res.json({
            brugernavn: u.username || null,
            bpKlub: await hentBpKlub(),
            // må brugeren selv vælge klubben under Indstillinger?
            kanIndstille: !mangler(u, INDSTILLINGER)
        });
    } catch (e) { next(e); }
});

// GET /api/hold/bp-klub — den valgte klub (til Indstillinger)
router.get('/bp-klub', authMiddleware, holdlederEllerIndstillinger, async (req, res, next) => {
    try {
        res.json({ bpKlub: await hentBpKlub() });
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
        data: laesJson(r.data), status: r.status === 'sat' ? 'sat' : 'kladde', version: r.version,
        aendretAf: r.aendret_af || null, aendret: tid(r.aendret),
        satAf: r.sat_af || null, satTid: tid(r.sat_tid), kampDag: dagTekst(r.kamp_dag),
        delt: r.del_kode && r.del_udloeber && new Date(r.del_udloeber) > new Date() ? { kode: r.del_kode, udloeber: tid(r.del_udloeber) } : null
    };
}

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
        }
        res.json({ bpKlub: k, hold, brugere: await klubbensHoldledere(), mig: brugernavn(req) });
    } catch (e) { next(e); }
});

// PUT /api/hold/opstillinger — gem holdets stand (kampNr '') eller opstillingen til en holdkamp.
//   { saeson, hold, kampNr, data, version, status?, kampDag?, del?, tving? }
// version er den, klienten sidst så (0 = ny). Har en anden gemt imens: 409 med
// den gemte række, medmindre tving er sat.
router.put('/opstillinger', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error) return res.status(400).json({ error: n.error });
        const { saeson, hold, kampNr } = n.value;
        const d = kampNr ? H.tolkKamp(req.body.data) : H.tolkStand(req.body.data);
        if (d.error) return res.status(400).json({ error: d.error });
        const status = kampNr && req.body.status === 'sat' ? 'sat' : 'kladde';
        const kampDag = kampNr ? H.tolkDag(req.body.kampDag) : null;
        let del = null;
        if (status === 'sat') {
            const t = H.tolkDel(req.body.del);
            if (t.error) return res.status(400).json({ error: t.error });
            del = JSON.stringify(t.value);
        }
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
                    `INSERT INTO hold_opstillinger (saeson, bp_klub, hold_noegle, kamp_nr, data, status, version, kamp_dag, aendret_af, aendret, sat_af, sat_tid, del_data)
                     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, NOW(), ?, ${status === 'sat' ? 'NOW()' : 'NULL'}, ?)`,
                    [...noegle, json, status, kampDag, af, status === 'sat' ? af : null, del]
                );
            } catch (e) {
                if (e.code !== 'ER_DUP_ENTRY') throw e;
                nu = await queryOne(FIND, noegle);   // en anden nåede at oprette rækken
                return konflikt();
            }
        } else {
            if (nu.version !== set && req.body.tving !== true) return konflikt();
            // Markeres som sat: forældrenes udgave fornyes. Ellers bliver den stående.
            const sat = status === 'sat' ? ', sat_af = ?, sat_tid = NOW(), del_data = ?' : '';
            const r = await query(
                `UPDATE hold_opstillinger SET data = ?, status = ?, version = version + 1, kamp_dag = COALESCE(?, kamp_dag), aendret_af = ?, aendret = NOW()${sat}
                  WHERE id = ? AND version = ?`,
                [json, status, kampDag, af, ...(status === 'sat' ? [af, del] : []), nu.id, nu.version]
            );
            if (!r.affectedRows) { nu = await queryOne(FIND, noegle); return konflikt(); }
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

// DELETE /api/hold/opstillinger — fjern den gemte opstilling til en holdkamp (og dens link)
router.delete('/opstillinger', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Kampens nummer mangler' });
        const k = await medKlub(req, res);
        if (!k) return;
        await query('DELETE FROM hold_opstillinger WHERE saeson = ? AND bp_klub = ? AND hold_noegle = ? AND kamp_nr = ?', [n.value.saeson, k.id, n.value.hold, n.value.kampNr]);
        res.json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/hold/opstillinger/del — lav (eller find) linket til forældrene for en holdkamp.
// Kræver, at opstillingen er markeret som sat: det er den udgave, linket viser.
router.post('/opstillinger/del', holdleder, async (req, res, next) => {
    try {
        const n = H.tolkNoegle(req.body);
        if (n.error || !n.value.kampNr) return res.status(400).json({ error: n.error || 'Vælg en holdkamp først' });
        const k = await medKlub(req, res);
        if (!k) return;
        const noegle = [n.value.saeson, k.id, n.value.hold, n.value.kampNr];
        let nu = await queryOne(FIND, noegle);
        if (!nu || !nu.del_data) return res.status(409).json({ error: 'Markér opstillingen som sat, før den deles' });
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

// GET /api/hold/delt/:kode — ÅBEN: holdkampens opstilling til forældre og spillere.
// Kun den udgave, holdlederen har markeret som sat: tid, sted, hvem der er med, og
// hvem der spiller hvad. Ingen point, ingen spillernumre, intet andet hold.
// Koden kan ikke gættes (32 tilfældige bytes) og dør 7 dage efter kampen.
const deltLimiter = rateLimit({
    windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => klientIp(req),
    message: { error: 'For mange forsøg — prøv igen om lidt' }
});
router.get('/delt/:kode', deltLimiter, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        const findesIkke = () => res.status(404).json({ error: 'Linket virker ikke længere' });
        if (!H.erKode(req.params.kode)) return findesIkke();
        const r = await queryOne('SELECT del_data, sat_tid, del_udloeber FROM hold_opstillinger WHERE del_kode = ? AND del_udloeber >= NOW()', [req.params.kode]);
        const del = r && r.del_data ? laesJson(r.del_data) : null;
        if (!del) return findesIkke();
        res.json({ ...del, opdateret: tid(r.sat_tid), udloeber: tid(r.del_udloeber) });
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
