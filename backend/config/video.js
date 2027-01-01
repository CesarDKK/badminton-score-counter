// Videoer i Dokumenter (config/dokumenter.js, routes/dokumenter.js).
//
// 1. Telefonen sender videoen i bidder. Cloudflare tager højst 100 MB ad gangen, og på mobilnet
//    skal kun den sidste bid sendes igen, når forbindelsen ryger.
// 2. Den lægger sig i kø. Tjenesten video-visning (video/server.py) laver én ad gangen om til en
//    mindre mp4, som alle browsere kan afspille.
// 3. Den nye lægges i klubbens lager som <lager>.mp4, og den store original slettes.
//
// Arbejdsmappen er køen: <id> er videoen, og <id>.json hvor den hører til. Genstartes backenden,
// fortsætter den derfra. Når videoen er lagt helt op, er id'et også udgavens navn i lageret.
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const http = require('http');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

const ARBEJDE = path.resolve(process.env.VIDEO_ARBEJDE || path.join(__dirname, '..', 'video-arbejde'));
const ENDELSER = ['mp4', 'mov', 'm4v', '3gp', 'webm'];
const MAKS_MB = 1024;                         // originalen
const MAKS_MINUTTER = 5;                      // også i video/server.py
const MAKS_KLUB = 3 * 1024 * 1024 * 1024;     // de færdige: omkring 3 timer
const BID = 5 * 1024 * 1024;
const MINDST_FRI = 0.2;                       // drift.js giver alarm under 10 % ledig disk
const AFBRUDT_MS = 6 * 3600 * 1000;           // en halv video, ingen sender mere af
const IGEN_MS = Number(process.env.VIDEO_IGEN_MS) || 20000;
const LOFT_MS = 65 * 60 * 1000;               // lidt over tjenestens eget
const FORSOEG = 3;
const ID = /^[a-f0-9]{32}$/;
const fejl = (status, tekst, mere) => Object.assign(new Error(tekst), { status, mere });

const sti = (id, ende = '') => {
    if (!ID.test(id)) throw fejl(404, 'Videoen findes ikke længere');
    return path.join(ARBEJDE, id + ende);
};
const gem = async (id, job) => { await fsp.writeFile(sti(id, '.json.ny'), JSON.stringify(job)); await fsp.rename(sti(id, '.json.ny'), sti(id, '.json')); };
const laes = async (id) => { try { return JSON.parse(await fsp.readFile(sti(id, '.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
/** Væk fra arbejdsmappen */
function fjern(id) {
    for (const ende of ['.json', '', '.mp4']) try { fs.unlinkSync(sti(id, ende)); } catch { /* væk i forvejen */ }
}

// ── Lægges op ──

/** Er der plads på serveren, også når videoen er her? */
async function kraevPlads(bytes) {
    const s = await fsp.statfs(ARBEJDE);
    if (s.bavail * s.bsize - bytes < s.blocks * s.bsize * MINDST_FRI) throw fejl(507, 'Der er ikke plads til flere videoer på serveren lige nu');
}

/** job: { klub, bruger, udvalg, mappe, navn, endelse, bytes } → id */
async function begynd(job) {
    if (!Number.isSafeInteger(job.bytes) || job.bytes <= 0) throw fejl(400, 'Videoen er tom');
    if (job.bytes > MAKS_MB * 1048576) throw fejl(400, `Videoen er for stor. Den må højst fylde ${MAKS_MB / 1024} GB`);
    await fsp.mkdir(ARBEJDE, { recursive: true });
    await rydAfbrudte();
    await kraevPlads(job.bytes);
    const id = crypto.randomBytes(16).toString('hex');
    await fsp.writeFile(sti(id), '', { flag: 'wx' });
    await gem(id, { ...job, fase: 'op' });
    return id;
}

/** Den, der er ved at lægge videoen op, og ingen andre. → jobbet og dets id, som tages fra mappen og ikke fra kaldet */
async function mitJob(oensket, klub, bruger) {
    const id = (await fsp.readdir(ARBEJDE).catch(() => [])).find(n => ID.test(n) && n === oensket);
    const job = id ? await laes(id) : null;
    if (!job || job.fase !== 'op' || job.klub !== klub || job.bruger !== bruger) throw fejl(404, 'Videoen blev afbrudt. Læg den op igen');
    return { ...job, id };
}

const skriver = new Set();
/** En bid fra byte nr. fra. → hvor meget, der er modtaget. Passer fra ikke, står det rigtige tal i fejlen */
async function modtag(id, job, fra, stroem) {
    if (skriver.has(id)) throw fejl(409, 'Den forrige del er ved at blive modtaget', { modtaget: null });
    skriver.add(id);
    try {
        const { size } = await fsp.stat(sti(id));
        if (fra !== size) throw fejl(409, 'Videoen fortsætter et andet sted', { modtaget: size });
        const loft = Math.min(BID, job.bytes - size);
        let n = 0;
        const taeller = new Transform({ transform(b, _, cb) { n += b.length; cb(n > loft ? fejl(400, 'Videoen er ikke den samme som før') : null, b); } });
        try { await pipeline(stroem, taeller, fs.createWriteStream(sti(id), { flags: 'a' })); } catch (e) {
            await fsp.truncate(sti(id), size);   // en halv bid tæller ikke
            throw e.status ? e : e.code === 'ERR_STREAM_PREMATURE_CLOSE' || e.code === 'ECONNRESET' ? fejl(400, 'Forbindelsen blev afbrudt') : e;
        }
        return size + n;
    } finally { skriver.delete(id); }
}

/** Er det hele kommet? → begyndelsen af videoen */
async function hel(id, job) {
    const f = await fsp.open(sti(id));
    try {
        const { size } = await f.stat();
        if (size !== job.bytes) throw fejl(409, 'Videoen er ikke lagt helt op', { modtaget: size });
        const { buffer, bytesRead } = await f.read(Buffer.alloc(1024), 0, 1024, 0);
        return buffer.subarray(0, bytesRead);
    } finally { await f.close(); }
}

async function rydAfbrudte() {
    for (const id of (await fsp.readdir(ARBEJDE).catch(() => [])).filter(n => ID.test(n))) {
        const s = await fsp.stat(sti(id)).catch(() => null);
        if (!s || Date.now() - s.mtimeMs < AFBRUDT_MS) continue;
        const job = await laes(id).catch(() => null);
        if (!job || job.fase === 'op') fjern(id);
    }
}

// ── Køen ──

/** Videoen er lagt op og har sin række i databasen */
async function iKoe(id, job) {
    await gem(id, { klub: job.klub, endelse: job.endelse, fase: 'koe', tid: Date.now(), forsoeg: 0 });
    koer();
}

// Kan tage lang tid, så ikke fetch: den giver op efter 5 minutter uden svar
function spoerg(id, endelse) {
    return new Promise((ok, nej) => {
        const r = http.request(`${process.env.VIDEO_URL || 'http://video-visning:8000'}/lav/${id}`, { method: 'POST', headers: { 'X-Endelse': endelse }, timeout: LOFT_MS }, (svar) => {
            let s = '';
            svar.setEncoding('utf8').on('data', x => { s += x; }).on('error', nej)
                .on('end', () => { let krop = {}; try { krop = JSON.parse(s); } catch { /* intet indhold */ } ok({ status: svar.statusCode, krop }); });
        });
        r.on('timeout', () => r.destroy(Object.assign(new Error('svarer ikke'), { code: 'LOFT' }))).on('error', nej).end();
    });
}

/** Én video. → true, når den skal prøves igen senere */
async function klargoer(id, job) {
    const { runWithTenant } = require('./tenantPools');
    const { query } = require('./database');
    const { mappe } = require('./dokumenter');
    const q = (sql, v) => runWithTenant(job.klub, () => query(sql, v));
    const venter = async () => (await q("SELECT id FROM udvalg_udgaver WHERE lager = ? AND video = 'venter'", [id])).length > 0;
    const slut = async (video, bytes = 0) => (await q("UPDATE udvalg_udgaver SET video = ?, bytes = ?, endelse = IF(? = 'klar', 'mp4', endelse) WHERE lager = ? AND video = 'venter'", [video, bytes, video, id])).affectedRows > 0;
    try {
        if (!await venter()) { fjern(id); return false; }   // slettet imens
    } catch (e) {
        if (e.code !== 'ER_BAD_DB_ERROR' && e.code !== 'ER_DBACCESS_DENIED_ERROR') throw e;
        fjern(id);   // klubben er slettet
        return false;
    }
    let r;
    try { r = await spoerg(id, job.endelse); } catch (e) {
        // Tjenesten er nede eller på vej op: vent. Falder den om på videoen, må den ikke spærre for de næste
        if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH'].includes(e.code)) return true;
        r = { status: 500 };
    }
    if (r.status === 503) return true;
    if (r.status === 200) {
        const maal = path.join(mappe(job.klub), `${id}.mp4`);
        await fsp.mkdir(path.dirname(maal), { recursive: true });
        await fsp.copyFile(sti(id, '.mp4'), `${maal}.ny`);
        await fsp.rename(`${maal}.ny`, maal);
        if (!await slut('klar', (await fsp.stat(maal)).size)) await fsp.rm(maal, { force: true });
    } else if (r.status === 422) {
        await slut(r.krop.hvorfor === 'lang' ? 'lang' : 'laes');
    } else {
        job.forsoeg = (job.forsoeg || 0) + 1;
        if (job.forsoeg < FORSOEG) { await gem(id, job); return true; }
        await slut('laes');
    }
    fjern(id);
    return false;
}

let igang = false, omLidt = null;
/** Tager køen forfra, den ældste først. Kaldes ved opstart, og når en video er lagt op */
async function koer() {
    if (igang) { igang = 'igen'; return; }
    igang = true;
    clearTimeout(omLidt);
    let senere = false;
    try {
        do {
            igang = true;
            senere = false;
            const koe = [];
            for (const n of (await fsp.readdir(ARBEJDE).catch(() => [])).filter(x => x.endsWith('.json') && ID.test(x.slice(0, -5)))) {
                const job = await laes(n.slice(0, -5));
                if (job && job.fase === 'koe') koe.push([n.slice(0, -5), job]);
            }
            for (const [id, job] of koe.sort((a, b) => a[1].tid - b[1].tid)) {
                try { if (await klargoer(id, job)) senere = true; } catch (e) { senere = true; console.error('✗ Video kunne ikke gøres klar:', e.code || e.message); }
            }
        } while (igang === 'igen');
    } catch (e) { senere = true; console.error('✗ Videokøen:', e.code || e.message); }
    igang = false;
    if (senere) { omLidt = setTimeout(koer, IGEN_MS); omLidt.unref(); }
}

function start() {
    koer();
    setInterval(() => rydAfbrudte().catch(e => console.error('✗ Afbrudte videoer kunne ikke ryddes:', e.code || e.message)), 3600 * 1000).unref();
}

module.exports = { ENDELSER, MAKS_MB, MAKS_MINUTTER, MAKS_KLUB, BID, begynd, mitJob, modtag, hel, iKoe, fjern, rydAfbrudte, start };
