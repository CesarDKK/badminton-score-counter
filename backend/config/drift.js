// Kører hele serveren, som den skal? Til overvågning udefra og til super-admin.
//
// /api/health (offentligHelbred.js) siger kun, om badminton-delen svarer. Her tjekkes også
// de andre tjenester, den fulde backup og ledig disk:
//   GET /api/health/drift   200 {"status":"ok"}  eller  503 {"status":"fejl"}
// Svaret siger aldrig hvad der er galt — det står i super-admin under Serverens helbred,
// som får det samme fra status(). Vejledning: docs/overvaagning.md
const fs = require('fs');
const fuldBackup = require('./fuldBackup');

const CACHE_MS = 60 * 1000;
const LOFT_MS = 4000;
const IGEN_MS = 2000;
const DISK_MINDST = 0.10;

const TJENESTER = [
    { navn: 'Statistik', url: () => `${process.env.STATS_URL || 'http://stats-backend:3002'}/health` },
    { navn: 'Football', url: () => `${process.env.FOOTBALL_URL || 'http://football-backend:3001'}/health` },
    { navn: 'Planner', url: () => `${process.env.PLANNER_URL || 'http://planner-solver:8000'}/health` },
    { navn: 'Office-visning', url: () => `${process.env.OFFICE_URL || 'http://office-visning:8000'}/health` },
    { navn: 'Video', url: () => `${process.env.VIDEO_URL || 'http://video-visning:8000'}/health` }
];

const vent = (ms) => new Promise(r => setTimeout(r, ms));

async function svarer(url) {
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(LOFT_MS) });
        await r.arrayBuffer();
        return r.ok;
    } catch { return false; }
}

function ledigDisk() {
    try { const s = fs.statfsSync('/'); return s.blocks ? s.bavail / s.blocks : null; } catch { return null; }
}

function lavDrift({
    tjek = svarer, badminton = () => require('./offentligHelbred').tjek(), backup = () => fuldBackup.status(),
    disk = ledigDisk, nu = () => Date.now(), igenMs = IGEN_MS
} = {}) {
    let sidst = null;   // { tid, svar }
    let igang = null;

    // Et enkelt mistet svar (en genstart, et øjebliks travlhed) skal ikke give alarm
    async function toForsoeg(url) {
        if (await tjek(url)) return true;
        await vent(igenMs);
        return tjek(url);
    }

    async function maal() {
        const [b, ...andre] = await Promise.all([badminton(), ...TJENESTER.map(t => toForsoeg(t.url()))]);
        const tjenester = [{ navn: 'Badminton', ok: !!b }, ...TJENESTER.map((t, i) => ({ navn: t.navn, ok: andre[i] }))];
        const fejl = tjenester.filter(t => !t.ok).map(t => `${t.navn} svarer ikke`);
        const bk = backup();
        if (bk.opsat && bk.niveau) fejl.push(`Fuld backup: ${bk.besked}`);
        const fri = disk();
        if (fri !== null && fri < DISK_MINDST) fejl.push(`Under ${DISK_MINDST * 100} % ledig disk`);
        return { ok: fejl.length === 0, tjenester, fejl };
    }

    // Højst ét tjek i minuttet, uanset hvor mange der spørger
    async function status() {
        if (sidst && nu() - sidst.tid < CACHE_MS) return sidst.svar;
        if (!igang) {
            igang = maal().then(svar => { sidst = { tid: nu(), svar }; return svar; }).finally(() => { igang = null; });
        }
        return igang;
    }

    async function rute(req, res) {
        let ok = false;
        try { ok = (await status()).ok; } catch (e) { console.error('✗ /api/health/drift:', e.message); }
        res.set('Cache-Control', 'no-store');
        res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'fejl' });
    }

    return { status, rute };
}

module.exports = { lavDrift, ...lavDrift(), CACHE_MS };
