/**
 * Nøglen til deploy fra telefonen (docs/fjern-deploy.md). Den skrives i super-admin
 * under "Login og mail" og gemmes krypteret som de andre (config/serverNoegler.js).
 *
 * Den bruges ikke her, men af scripts/fjern-deploy.py på selve serveren. Derfor
 * lægges den også i mappen server-noegle/, som scriptet læser direkte. Så virker
 * "Tilbage" også, når appen eller databasen er nede. Scriptet svarer i
 * deploy-info/fjern-deploy.json, som kan læses her.
 *
 * Nøglen kan kun skrive om deployments på GitHub. Den kan ikke selv starte et
 * deploy: scriptet tager kun ordrer, som GitHub Actions har lagt.
 */
const fs = require('fs');
const path = require('path');

const API = () => process.env.GITHUB_API_URL || 'https://api.github.com';
const REPO = '/repos/CesarDKK/badminton-score-counter';
const MAPPE = () => process.env.SERVER_NOEGLE_DIR || '/app/server-noegle';
const INFO = () => process.env.FJERN_DEPLOY_FIL || '/app/deploy-info/fjern-deploy.json';
const VARSEL_DAGE = 30;
const STILLE_MS = { 'i-gang': 45 * 60 * 1000 };   // under et deploy melder scriptet sig ikke
const STILLE_ELLERS_MS = 5 * 60 * 1000;           // ellers hvert minut

const isoTid = (v) => { const t = Date.parse(typeof v === 'string' ? v : ''); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
// GitHub skriver "2027-12-29 13:20:00 UTC" (eller med +0100)
const udloebTid = (v) => isoTid(String(v || '').trim().replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) (?:UTC|([+-]\d\d):?(\d\d))$/, (_, d, t, h, m) => `${d}T${t}${h ? `${h}:${m}` : 'Z'}`));

/**
 * Virker nøglen? Svarer på en ordre, der ikke findes: 404 betyder, at den må skrive,
 * 401 og 403, at den ikke må. Ændrer intet hos GitHub.
 * → { ok: true, udloeber: ISO eller null } eller { ok: false, fejl }
 */
async function proev(noegle) {
    let r;
    try {
        r = await fetch(`${API()}${REPO}/deployments/1/statuses`, {
            method: 'POST',
            headers: { authorization: `Bearer ${noegle}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'fjern-deploy' },
            body: JSON.stringify({ state: 'error' }),
            signal: AbortSignal.timeout(15000)
        });
    } catch {
        return { ok: false, fejl: 'GitHub kunne ikke nås. Nøglen er ikke gemt. Prøv igen.' };
    }
    if (r.status === 404 || r.status === 422) return { ok: true, udloeber: udloebTid(r.headers.get('github-authentication-token-expiration')) };
    if (r.status === 401) return { ok: false, fejl: 'GitHub kender ikke nøglen. Den er ikke gemt. Kopiér hele nøglen, og prøv igen.' };
    if (r.status === 403) return { ok: false, fejl: 'Nøglen mangler retten "Deployments: Read and write" til badminton-score-counter. Den er ikke gemt.' };
    return { ok: false, fejl: `GitHub svarede ikke som ventet (${r.status}). Nøglen er ikke gemt. Prøv igen.` };
}

// Lægger nøglen, hvor scriptet på serveren læser den (eller fjerner den). Kaster ved fejl.
function synk(noegle) {
    const fil = path.join(MAPPE(), 'noegle');
    if (!noegle) return fs.rmSync(fil, { force: true });
    fs.writeFileSync(fil + '.ny', noegle + '\n', { mode: 0o600 });
    fs.renameSync(fil + '.ny', fil);
}

// Ved start: filen skal passe til det gemte. Kan nøglen ikke læses, røres filen ikke
function synkFraGemt(sn = require('./serverNoegler')) {
    if (!sn.status().server.ulaeselig) synk(sn.hent('DEPLOY_NOEGLE'));
}

/**
 * Til super-admin: { tilstand, set, udloeber, dage, snart, ukendt }.
 * Udløbet læser scriptet i GitHubs svar, hver gang det spørger. Datoen fra da nøglen blev
 * gemt bruges, til scriptet har svaret. ukendt: ingen af dem har fået en dato.
 * tilstand: 'ikke-sat-op' (scriptet er aldrig kørt), 'stille' (det kører ikke mere),
 * 'mangler' (ingen nøgle), 'afvist' (GitHub siger nej), 'net' (GitHub svarer ikke), 'ok'
 */
function status(udloebGemt = null, nu = Date.now()) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(INFO(), 'utf8').slice(0, 4096)); } catch { /* aldrig kørt */ }
    if (!j || typeof j !== 'object') j = null;
    const set = j && isoTid(j.set);
    const fraServer = j && ['ok', 'i-gang'].includes(j.tilstand) && typeof j.udloeber === 'string' ? j.udloeber : null;
    const udloeber = (fraServer && udloebTid(fraServer)) || (fraServer === '' ? null : isoTid(udloebGemt));
    const tilstand = !set ? 'ikke-sat-op' : nu - Date.parse(set) > (STILLE_MS[j.tilstand] || STILLE_ELLERS_MS) ? 'stille'
        : ['mangler', 'afvist', 'net'].includes(j.tilstand) ? j.tilstand : 'ok';
    const dage = udloeber ? Math.floor((Date.parse(udloeber) - nu) / 86400000) : null;
    return { tilstand, set, udloeber, dage, snart: dage !== null && dage < VARSEL_DAGE, ukendt: !udloeber && fraServer !== '' };
}

module.exports = { proev, synk, synkFraGemt, status, udloebTid };
