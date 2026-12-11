// "Kræver handling" på Nyheder: TV-skærme, der ikke har opdateret sig selv.
//
// TV-PC'erne og Pi'erne henter selv en ny version (kiosk: opdatering — et døgn
// efter udgivelsen ved slukningen, efter 2 døgn også om dagen). Står en skærm,
// der har været tændt det sidste døgn (skaermStatus glemmer den efter et døgn),
// stadig på en version, der er ældre end en udgivelse fra for mindst en uge
// siden, er den automatiske opdatering gået i stå — så skal klubben gøre noget
// (genstarte den, "Installér nyeste nu" under Adgangslinks, eller ny USB-nøgle).
//
// Udgivelserne hentes fra GitHub af serveren selv, højst én gang i timen (GitHub
// tillader 60 opslag i timen pr. IP uden login), så admin-siderne ikke skal.

const REPO = 'CesarDKK/badminton-score-counter';
const UGE_MS = 7 * 24 * 3600 * 1000;
const CACHE_MS = 3600 * 1000;          // vellykket opslag gemmes en time
const CACHE_FEJL_MS = 10 * 60 * 1000;  // et mislykket prøves igen efter 10 min

const VERSION = /^[0-9]{4}\.[0-9]{1,2}\.[0-9]{1,3}([.-][0-9A-Za-z.-]+)?$/;

// Sammenligner to versioner ("2026.11.3", "2026.10.29.1") tal for tal: <0, 0, >0
function sammenlign(a, b) {
    const dele = v => String(v).split(/[.-]/).map(d => parseInt(d, 10) || 0);
    const x = dele(a), y = dele(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d;
    }
    return 0;
}

// GitHubs udgivelser → [{ version, udgivet (ms) }] — kun færdige TV-udgivelser
function rensUdgivelser(liste) {
    if (!Array.isArray(liste)) return [];
    return liste
        .filter(u => u && !u.draft && !u.prerelease && /^tv-usb-v/.test(String(u.tag_name || '')))
        .map(u => ({ version: String(u.tag_name).replace(/^tv-usb-v/, ''), udgivet: Date.parse(u.published_at) }))
        .filter(u => VERSION.test(u.version) && Number.isFinite(u.udgivet));
}

// Den nyeste udgivelse, der er mindst en uge gammel (null, hvis ingen er)
function kravVersion(udgivelser, nu = Date.now()) {
    let bedste = null;
    for (const u of udgivelser) {
        if (nu - u.udgivet < UGE_MS) continue;
        if (!bedste || sammenlign(u.version, bedste.version) > 0) bedste = u;
    }
    return bedste;
}

// Skærmene, der kører en ældre version end kravet. Skærme uden kioskVersion
// (en laptop med TV-siden i en browser) opdaterer ikke selv og tæller ikke med.
function foraeldede(skaerme, udgivelser, nu = Date.now()) {
    const krav = kravVersion(udgivelser, nu);
    if (!krav) return { krav: null, skaerme: [] };
    const gamle = (skaerme || [])
        .filter(s => s && s.kioskVersion && VERSION.test(s.kioskVersion) && sammenlign(s.kioskVersion, krav.version) < 0)
        .map(s => ({ navn: s.navn || '', bane: s.bane || null, side: s.side || 'tv', kioskVersion: s.kioskVersion }))
        .sort((a, b) => (a.bane || 99) - (b.bane || 99) || a.navn.localeCompare(b.navn, 'da'));
    return { krav: { version: krav.version, udgivet: krav.udgivet }, skaerme: gamle };
}

// Opslaget hos GitHub, gemt en time. hent kan udskiftes i tests.
let gemt = { tid: 0, gyldigMs: 0, udgivelser: [] };
let igang = null;

async function hentFraGithub() {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'badminton-app' },
        signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) throw new Error(`GitHub svarede ${r.status}`);
    return rensUdgivelser(await r.json());
}

async function udgivelser(nu = Date.now(), hent = hentFraGithub) {
    if (nu - gemt.tid < gemt.gyldigMs) return gemt.udgivelser;
    if (!igang) {
        igang = (async () => {
            try {
                gemt = { tid: nu, gyldigMs: CACHE_MS, udgivelser: await hent() };
            } catch (e) {
                // Behold de forrige udgivelser — en kort fejl hos GitHub må ikke
                // få advarslen til at forsvinde og komme igen
                console.warn(`[tv-version] kunne ikke hente udgivelser: ${e.message}`);
                gemt = { tid: nu, gyldigMs: CACHE_FEJL_MS, udgivelser: gemt.udgivelser };
            } finally {
                igang = null;
            }
        })();
    }
    await igang;
    return gemt.udgivelser;
}

function _nulstil() { gemt = { tid: 0, gyldigMs: 0, udgivelser: [] }; igang = null; }

module.exports = { sammenlign, rensUdgivelser, kravVersion, foraeldede, udgivelser, UGE_MS, _nulstil };
