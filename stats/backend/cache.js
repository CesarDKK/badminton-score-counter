/**
 * Diskcache for indsamlede sæsoner.
 *
 * En hel klubsæson koster ~300 kald mod badmintonplayer og tager minutter, så
 * resultatet gemmes og genbruges. Rådata gemmes (ikke det færdigregnede), så
 * statistikken kan laves om uden at hente alt igen.
 */

const fs = require('fs');
const path = require('path');

const DIR = process.env.CACHE_DIR || '/data/cache';
const TTL_TIMER = Number(process.env.CACHE_TTL_HOURS) || 24;
// Et tomt resultat (0 hold) kan skyldes en forbigående fejl eller et forkert
// klubnavn — det holder derfor kun kort, så det ikke sætter sig fast et døgn.
const TOM_TTL_TIMER = Number(process.env.CACHE_EMPTY_TTL_HOURS) || 1;

// Fejlede enkelte opslag, er data brugbare, men skal hentes igen samme dag
const MANGEL_TTL_TIMER = 3;

// En ny hentning med under halvdelen af de kendte kampe er ikke en ny virkelighed, men
// en fejl: siden hos badmintonplayer har fået et nyt format, eller navnet passer ikke.
const SVIND_FRA = 20;
const antalDelt = (d) => ((d && d.deltagelser) || []).length;
const erSvundet = (gammel, ny) => !!gammel && gammel.klub === ny.klub && antalDelt(gammel) >= SVIND_FRA && antalDelt(ny) < antalDelt(gammel) / 2;

function erTomt(data) {
    return !data || !Array.isArray(data.hold) || data.hold.length === 0;
}

/**
 * Hæves når indsamlingen begynder at gemme noget nyt (fx sejr/nederlag pr.
 * disciplin). Gamle filer regnes så for forældede: de vises stadig med det
 * samme, men hentes forfra i baggrunden i stedet for at mangle felter.
 */
// 4: interne klubkampe tæller nu begge holds spillere, og entitets-afkodningen
// er rettet. Gamle filer (v3) regnes som forældede og genhentes i baggrunden.
// 5: kommende kampe og spillested tages med fra kampprogrammet. Gamle filer (v4)
// har kun spillede kampe, så opstillings-sitets overblik ville være tomt.
// 6: holdfællesskaber ("GSB/LBK 1") findes nu som klubbens hold.
const DATA_VERSION = 6;
// Ældste version, hvis spillede kampe må genbruges ved en ny hentning: kampe og
// deltagelser har haft samme form siden 5.
const GENBRUG_FRA_VERSION = 5;

function sikreMappe() {
    if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
}

function fil(clubId, season) {
    return path.join(DIR, `klub-${String(clubId).replace(/\D/g, '')}-${String(season).replace(/\D/g, '')}.json`);
}

function laes(clubId, season) {
    try {
        const p = fil(clubId, season);
        if (!fs.existsSync(p)) return null;
        const data = JSON.parse(fs.readFileSync(p, 'utf8'));
        const alder = Date.now() - new Date(data.hentet).getTime();
        const nyNok = (data.version || 1) >= DATA_VERSION;
        const ttl = (erTomt(data) ? TOM_TTL_TIMER : data.fejlede > 0 ? Math.min(MANGEL_TTL_TIMER, TTL_TIMER) : TTL_TIMER) * 3600 * 1000;
        // Blev den seneste hentning kasseret, prøves der igen om nogle timer — ikke ved hvert besøg
        const kasseret = data.kasseret && Date.now() - new Date(data.kasseret).getTime() < MANGEL_TTL_TIMER * 3600 * 1000;
        return { data, alderMs: alder, frisk: !!kasseret || (nyNok && alder < ttl) };
    } catch {
        return null;
    }
}

function skriv(clubId, season, raw) {
    sikreMappe();
    // Anti-forgiftning: et tomt resultat (0 hold) må aldrig fortrænge gode data.
    // Et forkert klubnavn eller en opstrømsfejl kan give 0 hold — findes der
    // allerede en hentning med hold, beholder vi den. Er der ingen gamle data,
    // gemmes også det tomme (med kort TTL), så vi ikke genhenter i en løkke.
    const gammel = laes(clubId, season);
    if (gammel && !erTomt(gammel.data) && (erTomt(raw) || erSvundet(gammel.data, raw))) {
        console.warn(`Klub ${clubId}, ${season}: hentningen gav ${antalDelt(raw)} deltagelser mod ${antalDelt(gammel.data)} før — den gamle beholdes`);
        gem(fil(clubId, season), { ...gammel.data, kasseret: new Date().toISOString() });
        return gammel.data;
    }
    const data = { ...raw, version: DATA_VERSION, hentet: new Date().toISOString() };
    gem(fil(clubId, season), data);
    return data;
}

/** Hele filen eller ingenting: en afbrudt skrivning må ikke efterlade en halv fil. */
function gem(p, data) {
    fs.writeFileSync(p + '.tmp', JSON.stringify(data), 'utf8');
    fs.renameSync(p + '.tmp', p);
}

/**
 * Børns navne og point gemmes ikke længere end nødvendigt. Filer, der ikke er skrevet i
 * `dage`, slettes: en klub, nogen stadig slår op, bliver hentet igen og er derfor ny.
 * Super-admins gemte udtræk (res-*.json) røres ikke — dem sletter man selv på siden.
 */
const GEM_DAGE = { klubber: 180, profiler: 30, placeringer: 400 };
function ryd(nu = Date.now(), dir = DIR) {
    let slettet = 0;
    const tag = (mappe, moenster, dage) => {
        let filer = [];
        try { filer = fs.readdirSync(mappe).filter((f) => moenster.test(f)); } catch { return; }
        for (const f of filer) {
            const p = path.join(mappe, f);
            try { if (nu - fs.statSync(p).mtimeMs > dage * 86400000) { fs.unlinkSync(p); slettet++; } } catch { /* allerede væk */ }
        }
    };
    tag(dir, /^klub-\d+-\d{4}\.json$/, GEM_DAGE.klubber);
    tag(path.join(dir, 'profiler'), /\.json$/, GEM_DAGE.profiler);
    tag(path.join(dir, 'placeringer'), /^t-\d+\.json$/, GEM_DAGE.placeringer);
    return slettet;
}

module.exports = { laes, skriv, ryd, TTL_TIMER, DIR, DATA_VERSION, GENBRUG_FRA_VERSION };
