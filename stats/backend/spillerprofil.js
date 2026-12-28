/**
 * Spillerprofiler fra badmintonplayer.dk — til holdleder-siden.
 *
 * Én profil = ét kald (GetPlayerProfile). Af svaret beholdes KUN det, en
 * holdopstilling skal bruge: navn, klub, række og point. Resten af siden —
 * tilknyttede brugerkonti (forældre), licens, turneringer — læses ikke og
 * gemmes ikke.
 *
 * Profilerne caches på disk og hentes én ad gangen gennem samme række som
 * statistikkens indsamling (se throttle i badmintonplayer.js).
 */

const fs = require('fs');
const path = require('path');
const bp = require('./badmintonplayer');
const P = require('./parse');

const DIR = path.join(process.env.CACHE_DIR || '/data/cache', 'profiler');
// Ranglisterne opdateres ugentligt; 12 timer er rigeligt friskt til en opstilling.
const TTL_TIMER = Number(process.env.PROFIL_TTL_HOURS) || 12;
// En ukendt spiller eller et tomt svar holder kun kort, så en forbigående fejl
// ikke sætter sig fast.
const TOM_TTL_TIMER = Number(process.env.PROFIL_EMPTY_TTL_HOURS) || 1;
const DATA_VERSION = 1;

const erId = (v) => /^\d{1,9}$/.test(String(v));
const erSaeson = (v) => /^\d{4}$/.test(String(v));

/** "U15 M" → { alder: 'U15', bogstav: 'M' }. Lige årgange (U14) rundes op. */
function laesRaekke(raekke) {
    const r = String(raekke || '').trim();
    if (!r) return { alder: null, bogstav: null };
    const m = /\bU\s?(\d{1,2})\b/i.exec(r);
    let alder = null;
    if (m) {
        let n = Number(m[1]);
        if (n % 2 === 0) n += 1;
        alder = `U${n}`;
    } else if (/\bSEN|\bMOT|\bVET/i.test(r)) {
        alder = 'SEN';
    }
    const b = /\b(E|M|A|B|C|D)\b\s*$/i.exec(r);
    return { alder, bogstav: b ? b[1].toUpperCase() : null };
}

const tal = (s) => {
    const n = Number(String(s || '').replace(/[^\d]/g, ''));
    return String(s || '').replace(/[^\d]/g, '') !== '' && Number.isFinite(n) ? n : null;
};

/**
 * Svaret fra GetPlayerProfile → det vi gemmer.
 * Returnerer null, hvis svaret ikke er en spillerprofil.
 */
function parseProfil(svar) {
    if (!svar || !svar.playerid || !svar.playername) return null;
    const html = String(svar.Html || '');

    const m = /Tilmeldingsniveau\s+ved\s+s(?:æ|&#230;|&aelig;)sonstart:[\s\S]*?<\/h3>\s*<\/td>\s*<td[^>]*>\s*<h3>([^<]*)<\/h3>/i.exec(html);
    const niveauStart = m ? tal(m[1]) : null;

    // Ranglistetabellen: Rangliste | (tom) | Række | Point | Kampe | Placering
    const lister = {};
    for (const t of P.extractTables(html)) {
        const raekker = P.extractRows(t.inner);
        if (!raekker.length || !/Rangliste/i.test(P.text(raekker[0])) || !/Point/i.test(P.text(raekker[0]))) continue;
        // Tabellens rækker lukkes ikke altid (<tr>…<tr>…), så der deles på <tr i stedet
        for (const del of t.inner.split(/<tr\b[^>]*>/i).slice(1)) {
            const c = P.extractCells(del).map((x) => P.text(x));
            if (c.length < 3 || /^Rangliste$/i.test(c[0]) && c[1] === '' && /R.kke/i.test(c[2])) continue;
            lister[c[0].toLowerCase()] = { raekke: c[2] || null, point: tal(c[3]) };
        }
        break;
    }
    const find = (re) => { const k = Object.keys(lister).find((n) => re.test(n)); return k ? lister[k] : null; };
    const niveau = find(/^tilmeldingsniveau/);
    const single = find(/single/), dbl = find(/double/), mix = find(/mix/);
    const raekke = (niveau && niveau.raekke) || (single && single.raekke) || (dbl && dbl.raekke) || null;

    return {
        id: String(svar.playerid),
        navn: String(svar.playername).trim(),
        klub: String(svar.clubname || '').trim(),
        klubId: svar.clubid ? String(svar.clubid) : '',
        niveauStart,
        raekke,
        ...laesRaekke(raekke),
        single: single ? single.point : null,
        double: dbl ? dbl.point : null,
        mix: mix ? mix.point : null
    };
}

// ── Diskcache ────────────────────────────────────────────────────────────────

function fil(id, season) { return path.join(DIR, `p-${id}-${season}.json`); }

/**
 * U13 og yngre har fælles ranglistegrundlag for double og mixed double (Ranglistereglementet § 6,
 * fra sæson 2026/27), og profilen viser derfor ingen mixrække for dem: mixpoint = doublepoint.
 */
function medMix(profil) {
    if (!profil || profil.mix != null || profil.double == null || !['U9', 'U11', 'U13'].includes(profil.alder)) return profil;
    return { ...profil, mix: profil.double, mixFraDouble: true };
}

function laes(id, season) {
    if (!erId(id) || !erSaeson(season)) return null;
    try {
        const data = JSON.parse(fs.readFileSync(fil(id, season), 'utf8'));
        const alder = Date.now() - new Date(data.hentet).getTime();
        const ttl = (data.profil ? TTL_TIMER : TOM_TTL_TIMER) * 3600 * 1000;
        return { profil: data.profil, hentet: data.hentet, frisk: data.version === DATA_VERSION && alder < ttl };
    } catch {
        return null;
    }
}

function skriv(id, season, profil) {
    if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
    const p = fil(id, season);
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: DATA_VERSION, hentet: new Date().toISOString(), profil }));
    fs.renameSync(tmp, p);
}

// ── Hentning ─────────────────────────────────────────────────────────────────
// Bestillinger står i kø og hentes én ad gangen. Samme spiller bestilles kun én
// gang, uanset hvor mange der spørger.

const iGang = new Map();   // "id:season" → true
const fejl = new Map();    // "id:season" → { tekst, tid } — seneste fejl, kort levetid
const koe = [];
let koerer = false;
const KOE_MAKS = Number(process.env.PROFIL_KOE_MAKS) || 300;
const FEJL_MS = 5 * 60 * 1000;

const noegle = (id, season) => `${id}:${season}`;

/** Sætter en spiller i kø. false = køen er fuld. */
function bestil(id, season) {
    const k = noegle(id, season);
    if (iGang.has(k)) return true;
    if (koe.length >= KOE_MAKS) return false;
    iGang.set(k, true);
    koe.push({ id: String(id), season: String(season), k });
    behandl();
    return true;
}

async function behandl() {
    if (koerer) return;
    koerer = true;
    try {
        let job;
        while ((job = koe.shift())) {
            try {
                const svar = await bp.playerProfile(job.id, job.season);
                skriv(job.id, job.season, parseProfil(svar));
                fejl.delete(job.k);
            } catch (e) {
                fejl.set(job.k, { tekst: String(e && e.message ? e.message : e), tid: Date.now() });
            }
            iGang.delete(job.k);
        }
    } finally {
        koerer = false;
    }
}

/**
 * Passer en fødselsdato (DDMMÅÅ) på spilleren? Bruges, når en klub kobler sine
 * medlemmer til spillerne (hovedbackenden, routes/medlemmer.js).
 * Spillernummeret (DDMMÅÅ-NN) sammenlignes her og nu og forlader aldrig denne
 * funktion: det gemmes ikke, logges ikke og sendes ikke videre. → true, false,
 * eller null hvis profilen ikke kunne læses.
 */
function passerFoedt(svar, ddmmyy) {
    const nr = /^(\d{6})-\d{1,4}$/.exec(String((svar && svar.playernumber) || '').trim());
    if (!nr || !/^\d{6}$/.test(String(ddmmyy))) return null;
    return nr[1] === String(ddmmyy);
}
async function foedtPasser(id, season, ddmmyy, hent = bp.playerProfile) {
    if (!erId(id) || !erSaeson(season)) return null;
    try { return passerFoedt(await hent(String(id), String(season)), ddmmyy); } catch { return null; }
}

function venter(id, season) { return iGang.has(noegle(id, season)); }

function senesteFejl(id, season) {
    const f = fejl.get(noegle(id, season));
    if (!f) return null;
    if (Date.now() - f.tid > FEJL_MS) { fejl.delete(noegle(id, season)); return null; }
    return f.tekst;
}

function status() { return { iKoe: koe.length, koerer }; }

module.exports = {
    parseProfil, laesRaekke, medMix, laes, skriv, bestil, venter, senesteFejl, status, passerFoedt, foedtPasser,
    erId, erSaeson, DIR, TTL_TIMER
};
