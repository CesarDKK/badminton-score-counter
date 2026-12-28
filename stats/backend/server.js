/**
 * statistik.badmintonapp.dk — backend.
 *
 * Selvstændig service, adskilt fra pointtællingens backend, så en langvarig
 * indsamling aldrig kan påvirke en kamp der er i gang.
 *
 * Al kontakt med badmintonplayer.dk sker herfra (browseren kan ikke selv, både
 * på grund af CORS og fordi vi skal kunne styre tempoet). Der køres ét job ad
 * gangen, med pause mellem hvert kald opstrøms, og resultatet caches et døgn.
 */

const express = require('express');
const crypto = require('crypto');
const bp = require('./badmintonplayer');
const { harvestClub } = require('./harvest');
const { aggregate, aargangOversigt, filtrerAargang, filtrerFaelles, maerkFaelles } = require('./aggregate');
const cache = require('./cache');
const placeringer = require('./placeringer');
const profiler = require('./spillerprofil');
const opstilling = require('./opstilling');

const app = express();
const PORT = Number(process.env.PORT) || 3002;

app.disable('x-powered-by');
// Bag nginx + Cloudflare — så req.ip ikke bare er proxyens adresse.
app.set('trust proxy', true);
app.use(express.json({ limit: '32kb' }));

// Klientens rigtige IP. Cloudflare sætter CF-Connecting-IP til den sande klient
// og kan ikke forfalskes (Cloudflare overskriver headeren), så den bruges først.
// Ellers falder vi tilbage på req.ip. Uden dette delte alle brugere ét rate-
// limit-budget, fordi req.ip var proxyens adresse.
function klientIp(req) {
    const cf = req.headers['cf-connecting-ip'];
    return (typeof cf === 'string' && cf.trim()) ? cf.trim() : req.ip;
}

// ── Jobs ────────────────────────────────────────────────────────────────────
// Ét job ad gangen. Resten venter i kø, så vi aldrig kører to indsamlinger
// samtidig mod badmintonplayer.
const jobs = new Map();
const koe = [];
let koerer = false;
let jobTaeller = 0;

// Loft på køen, så en byge af forskellige klub/sæson-par ikke kan hobe sig op
// i det uendelige og holde servicen i gang med indsamlinger i dagevis.
const KOE_MAKS = Number(process.env.KOE_MAKS) || 30;

function jobNoegle(clubId, season) { return `${clubId}:${season}`; }

function findJob(clubId, season) {
    const n = jobNoegle(clubId, season);
    for (const j of jobs.values()) {
        if (j.noegle === n && (j.status === 'venter' || j.status === 'kører')) return j;
    }
    return null;
}

/**
 * Klubbens navn, som badmintonplayer skriver det. Navnet afgør, hvilke hold der er klubbens,
 * og det kommer fra adresselinjen — uden tjekket kunne et forkert navn sætte sig fast i cachen.
 */
async function rigtigtNavn(clubId, navne) {
    for (const n of [...new Set(navne.filter(Boolean))]) {
        const svar = await bp.searchClub(n);
        const k = svar.klubber.find((x) => String(x.id) === String(clubId));
        if (k) return k.navn;
        // Listen var for lang til at vise alle — så kan navnet ikke afvises
        if (svar.afkortet) return n;
    }
    return null;
}

function opretJob({ clubId, clubName, season, spurgt }) {
    const eksisterende = findJob(clubId, season);
    if (eksisterende) return eksisterende;

    // Køen er fuld — afvis frem for at vokse uhæmmet.
    if (koe.length >= KOE_MAKS) return null;
    // badmintonplayer har afvist os: ingen nye indsamlinger, før pausen er slut
    if (bp.pause()) return null;

    const job = {
        id: `j${++jobTaeller}`,
        noegle: jobNoegle(clubId, season),
        clubId, clubName, season, spurgt,
        status: 'venter',
        fase: 'i kø',
        faerdig: 0,
        total: 0,
        koePlads: koe.length + (koerer ? 1 : 0),
        startet: null,
        sluttet: null,
        fejl: null
    };
    jobs.set(job.id, job);
    koe.push(job);
    behandlKoe();
    return job;
}

const ingenJobTekst = () => (bp.pause() ? bp.pauseTekst() : 'Der er mange indsamlinger i kø lige nu. Prøv igen om lidt.');

async function behandlKoe() {
    if (koerer) return;
    const job = koe.shift();
    if (!job) return;
    koerer = true;
    job.status = 'kører';
    job.startet = new Date().toISOString();
    job.fase = 'starter';
    try {
        if (job.koer) {
            // Placeringsudtræk: har sin egen kørsel, men deler køen, så kun ét job ad gangen taler med badmintonplayer
            await job.koer(job);
            job.status = 'færdig';
        } else {
            // Sidste hentning i samme dataformat: spillede kampes holdsedler
            // genbruges derfra, så de ikke hentes hos badmintonplayer igen.
            const sidst = cache.laes(job.clubId, job.season);
            const navn = await rigtigtNavn(job.clubId, [job.clubName, job.spurgt]);
            if (!navn && !(sidst && sidst.data.hold && sidst.data.hold.length)) throw new Error('Klubben blev ikke fundet hos badmintonplayer.dk. Søg efter den igen, og vælg den på listen.');
            const raw = await harvestClub({
                clubId: job.clubId,
                clubName: navn || job.clubName,
                season: job.season,
                forrige: sidst && (sidst.data.version || 1) >= cache.GENBRUG_FRA_VERSION ? sidst.data : null,
                onProgress: ({ fase, faerdig, total }) => {
                    job.fase = fase; job.faerdig = faerdig; job.total = total;
                }
            });
            cache.skriv(job.clubId, job.season, raw);
            job.status = 'færdig';
        }
    } catch (e) {
        job.status = 'fejlet';
        job.fejl = String(e && e.message ? e.message : e);
    }
    job.sluttet = new Date().toISOString();
    koerer = false;
    // Opdatér købesked til dem der stadig venter
    koe.forEach((j, i) => { j.koePlads = i; });
    setTimeout(behandlKoe, 250);
}

// Ryd op i gamle jobs så kortet ikke vokser i det uendelige
setInterval(() => {
    const graense = Date.now() - 3600 * 1000;
    for (const [id, j] of jobs) {
        if (j.sluttet && new Date(j.sluttet).getTime() < graense) jobs.delete(id);
    }
}, 600 * 1000).unref();

// ── Simpel per-IP-bremse på at starte nye indsamlinger ───────────────────────
const startTider = new Map();
const START_MAKS = Number(process.env.START_MAKS) || 5;
const START_VINDUE_MS = 60 * 60 * 1000;

function maaStarte(ip) {
    const nu = Date.now();
    const liste = (startTider.get(ip) || []).filter((t) => nu - t < START_VINDUE_MS);
    if (liste.length >= START_MAKS) { startTider.set(ip, liste); return false; }
    liste.push(nu);
    startTider.set(ip, liste);
    return true;
}

// Ryd gamle IP-nøgler væk så kortet ikke vokser (poster udløber efter vinduet).
setInterval(() => {
    const nu = Date.now();
    for (const [ip, liste] of startTider) {
        const friske = liste.filter((t) => nu - t < START_VINDUE_MS);
        if (friske.length) startTider.set(ip, friske);
        else startTider.delete(ip);
    }
}, 600 * 1000).unref();

// ── Bremse på klubsøgning: ét kald opstrøms pr. ny søgning ──────────────────
// Svarene huskes en time, så kun nye søgninger tæller.
const SOEG_MAKS = Number(process.env.SOEG_MAKS) || 40;
const SOEG_VINDUE_MS = 10 * 60 * 1000;
const soegTider = new Map(), soegSvar = new Map();
function maaSoege(ip, nu = Date.now()) {
    const liste = (soegTider.get(ip) || []).filter((t) => nu - t < SOEG_VINDUE_MS);
    soegTider.set(ip, liste);
    if (liste.length >= SOEG_MAKS) return false;
    liste.push(nu);
    return true;
}
setInterval(() => {
    const nu = Date.now();
    for (const [ip, l] of soegTider) if (!l.some((t) => nu - t < SOEG_VINDUE_MS)) soegTider.delete(ip);
    for (const [q, s] of soegSvar) if (nu - s.tid > 3600 * 1000) soegSvar.delete(q);
}, 600 * 1000).unref();

// Gamle filer med spillernavne slettes: ved start og en gang i døgnet
const rydCache = () => { const n = cache.ryd(); if (n) console.log(`Slettede ${n} gamle filer i cachen`); };
setTimeout(rydCache, 60 * 1000).unref();
setInterval(rydCache, 24 * 3600 * 1000).unref();

// ── Ruter ───────────────────────────────────────────────────────────────────

app.get('/health', (req, res) => res.json({ ok: true, koerer, iKoe: koe.length }));

/** Sæsoner, nyeste først. Badmintonplayer har data fra 2010/2011 og frem. */
app.get('/api/seasons', (req, res) => {
    const nu = new Date();
    // Sæsonen skifter om sommeren: fra og med juli hører vi til det nye år.
    const nyeste = nu.getMonth() >= 6 ? nu.getFullYear() : nu.getFullYear() - 1;
    const ud = [];
    for (let aar = nyeste; aar >= 2010; aar--) ud.push({ id: String(aar), navn: `${aar}/${aar + 1}` });
    res.json({ seasons: ud });
});

app.get('/api/clubs', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.status(400).json({ fejl: 'Skriv mindst to bogstaver af klubnavnet.' });
    try {
        const n = q.toLocaleLowerCase('da').slice(0, 60);
        const husket = soegSvar.get(n);
        if (husket && Date.now() - husket.tid < 3600 * 1000) return res.json(husket.svar);
        if (!maaSoege(klientIp(req))) return res.status(429).json({ fejl: 'Der er søgt mange gange fra denne forbindelse. Vent et par minutter, og prøv igen.' });
        const r = await bp.searchClub(q);
        soegSvar.set(n, { tid: Date.now(), svar: r });
        res.json(r);
    } catch (e) {
        console.error('[søg]', e.message);
        res.status(502).json({ fejl: 'Kunne ikke søge hos badmintonplayer.dk lige nu.' });
    }
});

/**
 * Årgangsfilteret fra querystringen (fx aargang=U15). Godkendes kun hvis
 * årgangen faktisk findes i klubbens data — ellers ignoreres den stille, så en
 * forkert værdi i URL'en bare viser hele klubben.
 */
function aargangFra(req, raw) {
    const oenske = String(req.query.aargang || '').trim();
    if (!oenske) return null;
    return aargangOversigt(raw.deltagelser || []).some((a) => a.aargang === oenske) ? oenske : null;
}

/**
 * Statistik for en klub og sæson.
 * 200 → data ligger klar. 202 → indsamling er sat i gang, spørg /api/jobs/:id.
 * Med ?aargang=U15 begrænses alt på siden til den ene årgang.
 */
app.get('/api/stats', (req, res) => {
    const clubId = String(req.query.clubId || '').trim();
    const clubName = String(req.query.clubName || '').trim();
    const season = String(req.query.season || '').trim();
    if (!/^\d+$/.test(clubId) || !/^\d{4}$/.test(season) || !clubName) {
        return res.status(400).json({ fejl: 'clubId, clubName og season skal angives.' });
    }

    const cached = cache.laes(clubId, season);

    if (cached) {
        // Er data blevet gamle, sendes de alligevel med det samme — og en ny
        // indsamling sættes i gang i baggrunden, så næste besøgende får friske
        // tal uden at nogen skal vente i fem minutter.
        //
        // Klubnavnet tages fra de GEMTE data (ikke fra requesten), så et forkert
        // navn i URL'en ikke kan starte en indsamling der matcher de forkerte hold
        // og overskriver gode data. Baggrunds-genindsamlingen tæller også med i
        // rate-limitet, så den ikke kan misbruges til at hamre badmintonplayer.
        if (!cached.frisk && !findJob(clubId, season) && maaStarte(klientIp(req))) {
            opretJob({ clubId, clubName: cached.data.klub || clubName, season, spurgt: clubName });
        }
        const aargang = aargangFra(req, cached.data);
        // faelles=0: kun klubbens egne hold — holdfællesskaber med andre klubber tages ud
        const udenFaelles = req.query.faelles === '0';
        const grundlag = filtrerFaelles(cached.data, udenFaelles);
        const data = aggregate(filtrerAargang(grundlag, aargang));
        data.faelles = { hold: maerkFaelles(data, cached.data), udeladt: udenFaelles };
        // Filteret må ikke fjerne selve valgmulighederne: klubbens fulde liste af
        // årgange sendes altid med, så filterknapperne og årgangsgrafen viser dem alle.
        data.aargange = aargangOversigt(grundlag.deltagelser || []);
        data.aargangFilter = aargang;
        return res.json({
            status: 'klar',
            forældet: !cached.frisk,
            alderTimer: Math.round(cached.alderMs / 3600000),
            // En genhentning i baggrunden: klienten kan vise, hvor langt den er
            job: cached.frisk ? undefined : (findJob(clubId, season) || undefined),
            data
        });
    }

    const igangvaerende = findJob(clubId, season);
    if (igangvaerende) return res.status(202).json({ status: 'i gang', job: igangvaerende });

    if (!maaStarte(klientIp(req))) {
        return res.status(429).json({ fejl: 'Der er hentet mange klubber fra denne forbindelse den seneste time. Prøv igen senere.' });
    }
    const job = opretJob({ clubId, clubName, season });
    if (!job) {
        return res.status(503).json({ fejl: ingenJobTekst() });
    }
    res.status(202).json({ status: 'i gang', job });
});

app.get('/api/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job || job.koer) return res.status(404).json({ fejl: 'Ukendt job — det kan være ryddet op. Søg igen.' });
    res.json({ job });
});

/**
 * Kampene med holdopstilling — hentes først når nogen folder et hold ud, så
 * forsiden ikke skal slæbe rundt på et par tusinde spillernavne.
 * Navnene sendes ikke med: klienten har dem allerede fra /api/stats og slår op
 * på spiller-id.
 */
app.get('/api/matches', (req, res) => {
    const clubId = String(req.query.clubId || '');
    const season = String(req.query.season || '');
    const cached = cache.laes(clubId, season);
    if (!cached) return res.status(404).json({ fejl: 'Ingen data hentet for den klub og sæson endnu.' });

    // [spiller-id, disciplin, resultat] hvor resultat er 1 vundet, 0 tabt, null ukendt
    const efterKamp = new Map();
    for (const d of cached.data.deltagelser || []) {
        if (!efterKamp.has(d.kampnr)) efterKamp.set(d.kampnr, []);
        efterKamp.get(d.kampnr).push([d.spillerId, d.disciplin, d.vundet === true ? 1 : (d.vundet === false ? 0 : null)]);
    }

    const kampe = (cached.data.kampe || [])
        .filter((k) => !k.fejl && !k.kommende)
        .map((k) => ({
            nr: k.kampnr,
            tid: k.tid || '',
            hjemme: k.hjemme || '',
            ude: k.ude || '',
            resultat: k.resultat || '',
            side: k.side || null,
            hold: `${k.aargang} ${k.hold}`,
            spillere: efterKamp.get(k.kampnr) || []
        }));

    res.json({ kampe });
});

/** CSV-eksport af det viste. */
app.get('/api/export', (req, res) => {
    const clubId = String(req.query.clubId || '');
    const season = String(req.query.season || '');
    const type = String(req.query.type || 'spillere');
    const cached = cache.laes(clubId, season);
    if (!cached) return res.status(404).json({ fejl: 'Ingen data at eksportere endnu.' });

    const aargang = aargangFra(req, cached.data);
    const data = aggregate(filtrerAargang(filtrerFaelles(cached.data, req.query.faelles === '0'), aargang));
    // CSV-injektion: et navn fra badmintonplayer der starter med = + - @ ville
    // ellers blive udført som en formel når filen åbnes i Excel. Vi sætter en
    // apostrof foran, så det altid læses som tekst.
    const q = (s) => {
        let v = String(s == null ? '' : s);
        if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
        return '"' + v.replace(/"/g, '""') + '"';
    };
    let linjer;

    if (type === 'hold') {
        linjer = ['aargang;hold;raekker;placering;spillere;kampe',
            ...data.hold.map((h) => [q(h.aargang), q(h.hold), q(h.raekker.join(' | ')),
                q(h.placeringer.map((p) => `${p.raekke}: nr. ${p.plads} af ${p.antalHold}`).join(' | ')),
                h.spillere, h.kampe].join(';'))];
    } else if (type === 'spiller-hold') {
        linjer = ['spiller;spiller_id;hold;kampe'];
        for (const s of data.spillere) {
            for (const h of s.hold) linjer.push([q(s.navn), q(s.id), q(h.navn), h.kampe].join(';'));
        }
    } else if (type === 'makkere') {
        linjer = ['spiller;spiller_id;makker;makker_id;sammen;vundet'];
        for (const s of data.spillere) {
            for (const m of s.makkere) linjer.push([q(s.navn), q(s.id), q(m.navn), q(m.id), m.kampe, m.vundet].join(';'));
        }
    } else {
        linjer = ['spiller;spiller_id;kampe_i_alt;antal_hold;single;double;mix;vundet;tabt;sejrspct;hold',
            ...data.spillere.map((s) => [q(s.navn), q(s.id), s.kampe, s.antalHold, s.single, s.double, s.mix,
                s.vundet, s.tabt, s.sejrspct == null ? '' : s.sejrspct,
                q(s.hold.map((h) => `${h.navn} (${h.kampe})`).join(', '))].join(';'))];
    }

    const navn = `${data.klub}-${season}${aargang ? '-' + aargang : ''}-${type}.csv`.replace(/[^\w.\-]+/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${navn}"`);
    res.send('﻿' + linjer.join('\n'));
});

// ── holdleder-siden ──────────────────────────────────────────────
// Samme proces som statistikken, så de to sites deler én række af kald mod
// badmintonplayer.dk (se docs/opstilling-site.md).

/**
 * Klubbens hold med kampe og spillere. Samme forløb som /api/stats:
 * 200 → klar, 202 → indsamlingen er sat i gang (spørg /api/jobs/:id).
 */
app.get('/api/opstilling/klub', (req, res) => {
    const clubId = String(req.query.clubId || '').trim();
    const clubName = String(req.query.clubName || '').trim();
    const season = String(req.query.season || '').trim();
    if (!/^\d+$/.test(clubId) || !/^\d{4}$/.test(season) || !clubName) {
        return res.status(400).json({ fejl: 'clubId, clubName og season skal angives.' });
    }

    // passiv=1: svar kun ud fra det, der allerede er hentet — start aldrig en hentning
    // (bruges af forældrenes kalenderlink, som ikke må kunne sætte opslag i gang)
    const passiv = req.query.passiv === '1';
    const cached = cache.laes(clubId, season);
    if (cached) {
        // aeldre=8: hent også forfra, når data er mere end 8 timer gamle (backendens faste
        // opdatering af de klubber, hvis forældre har et kalenderlink)
        const aeldre = /^\d{1,2}$/.test(String(req.query.aeldre || '')) ? Math.max(1, Number(req.query.aeldre)) : null;
        const frisk = cached.frisk && !(aeldre && cached.alderMs > aeldre * 3600000);
        if (!passiv && !frisk && !findJob(clubId, season) && maaStarte(klientIp(req))) {
            opretJob({ clubId, clubName: cached.data.klub || clubName, season, spurgt: clubName });
        }
        return res.json({
            status: 'klar',
            forældet: !frisk,
            alderTimer: Math.round(cached.alderMs / 3600000),
            job: frisk ? undefined : (findJob(clubId, season) || undefined),
            data: opstilling.byg(cached.data)
        });
    }

    if (passiv) return res.status(404).json({ fejl: 'Klubbens kampe er ikke hentet endnu.' });
    const igangvaerende = findJob(clubId, season);
    if (igangvaerende) return res.status(202).json({ status: 'i gang', job: igangvaerende });
    if (!maaStarte(klientIp(req))) {
        return res.status(429).json({ fejl: 'Der er hentet mange klubber fra denne forbindelse den seneste time. Prøv igen senere.' });
    }
    const job = opretJob({ clubId, clubName, season });
    if (!job) return res.status(503).json({ fejl: ingenJobTekst() });
    res.status(202).json({ status: 'i gang', job });
});

/**
 * Modstanderens hold — KUN ud fra klubber, der allerede ligger i cachen. Der
 * hentes aldrig noget hos badmintonplayer for at svare her.
 * Query: season, hold ("Gentofte 1"), raekke (rækkens fulde navn).
 */
let modIndeks = { tid: 0, kort: new Map() };
function modstanderIndeks() {
    if (Date.now() - modIndeks.tid < 5 * 60 * 1000) return modIndeks.kort;
    const kort = new Map();
    let filer = [];
    try { filer = require('fs').readdirSync(cache.DIR).filter((f) => /^klub-\d+-\d{4}\.json$/.test(f)); } catch { /* ingen cache endnu */ }
    for (const f of filer) {
        const [, clubId, season] = /^klub-(\d+)-(\d{4})\.json$/.exec(f);
        const c = cache.laes(clubId, season);
        if (!c) continue;
        for (const h of c.data.hold || []) kort.set(`${season}|${h.raekke}|${h.navn}`, clubId);
    }
    modIndeks = { tid: Date.now(), kort };
    return kort;
}

app.get('/api/opstilling/modstander', (req, res) => {
    const season = String(req.query.season || '').trim();
    const holdNavn = String(req.query.hold || '').trim();
    const raekke = String(req.query.raekke || '').trim();
    if (!/^\d{4}$/.test(season) || !holdNavn || !raekke || holdNavn.length > 80 || raekke.length > 160) {
        return res.status(400).json({ fejl: 'season, hold og raekke skal angives.' });
    }
    const clubId = modstanderIndeks().get(`${season}|${raekke}|${holdNavn}`);
    const cached = clubId ? cache.laes(clubId, season) : null;
    if (!cached) return res.json({ fundet: false });

    const klub = opstilling.byg(cached.data);
    const h = klub.hold.find((x) => x.hold === holdNavn && x.raekker.includes(raekke));
    if (!h) return res.json({ fundet: false });
    const navne = new Map(h.spillere.map((s) => [s.id, s.navn]));
    const spillede = h.kampe.filter((k) => k.spillet && Object.keys(k.spillere).length);
    // Hvor har hver spiller stået: { '1.S': 2, '2.D': 1 }
    const pladser = new Map();
    for (const k of spillede) for (const [id, koder] of Object.entries(k.spillere)) {
        if (!pladser.has(id)) pladser.set(id, {});
        for (const kode of koder) pladser.get(id)[kode] = (pladser.get(id)[kode] || 0) + 1;
    }
    res.json({
        fundet: true,
        klub: klub.klub,
        hold: h.hold,
        alderTimer: Math.round(cached.alderMs / 3600000),
        holdkampe: spillede.length,
        spillere: h.spillere.map((s) => ({ id: s.id, navn: s.navn, kampe: s.kampe, sidst: s.sidst, pladser: pladser.get(s.id) || {} })),
        seneste: spillede.slice(-3).reverse().map((k) => ({
            tid: k.tid, hjemme: k.hjemme, ude: k.ude, resultat: k.resultat,
            pladser: Object.entries(k.spillere).flatMap(([id, koder]) => koder.map((kode) => ({ kode, navn: navne.get(id) || id })))
                .sort((a, b) => a.kode.localeCompare(b.kode, 'da', { numeric: true }))
        }))
    });
});

// Loft pr. IP på NYE profilopslag hos badmintonplayer.dk (svar fra cachen
// tæller ikke). 200 i timen rækker til en hel ungdomsafdeling.
const profilTider = new Map();
const PROFIL_MAKS = Number(process.env.PROFIL_MAKS) || 200;
const PROFIL_PR_KALD = 30;

function profilBudget(ip, antal) {
    const nu = Date.now();
    const liste = (profilTider.get(ip) || []).filter((t) => nu - t < START_VINDUE_MS);
    const plads = Math.max(0, Math.min(antal, PROFIL_MAKS - liste.length));
    for (let i = 0; i < plads; i++) liste.push(nu);
    profilTider.set(ip, liste);
    return plads;
}

setInterval(() => {
    const nu = Date.now();
    for (const [ip, liste] of profilTider) {
        const friske = liste.filter((t) => nu - t < START_VINDUE_MS);
        if (friske.length) profilTider.set(ip, friske);
        else profilTider.delete(ip);
    }
}, 600 * 1000).unref();

/**
 * Point for en liste af spillere. Body: { season, ids: [...] }.
 * Svarer med det samme: profiler der ligger klar, og hvilke der stadig hentes
 * (`venter`) — klienten spørger igen, til listen er tom.
 *   profiler  { id: { navn, klub, niveauStart, raekke, alder, bogstav, single, double, mix } }
 *   ukendte   id'er, som badmintonplayer.dk ikke kender
 *   afviste   id'er, der ikke blev sat i kø (loft nået eller køen fuld)
 *   fejl      { id: tekst } — opslaget fejlede; prøves igen ved næste kald
 */
app.post('/api/opstilling/point', (req, res) => {
    const season = String((req.body && req.body.season) || '').trim();
    const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(String))] : null;
    if (!profiler.erSaeson(season) || !ids || !ids.length || ids.length > PROFIL_PR_KALD || !ids.every(profiler.erId)) {
        return res.status(400).json({ fejl: `Angiv season og 1–${PROFIL_PR_KALD} spiller-id'er.` });
    }

    const ud = { profiler: {}, venter: [], ukendte: [], afviste: [], fejl: {} };
    const mangler = [];
    for (const id of ids) {
        const c = profiler.laes(id, season);
        if (c && c.profil) ud.profiler[id] = { ...profiler.medMix(c.profil), hentet: c.hentet };
        else if (c && c.frisk) { ud.ukendte.push(id); continue; }

        if (profiler.venter(id, season)) { ud.venter.push(id); continue; }
        if (c && c.frisk) continue;
        const f = profiler.senesteFejl(id, season);
        if (f && !(c && c.profil)) { ud.fejl[id] = f; continue; }
        mangler.push({ id, harGammel: !!(c && c.profil) });
    }

    // Kun opslag, der faktisk rammer badmintonplayer.dk, tæller i budgettet
    const plads = profilBudget(klientIp(req), mangler.length);
    mangler.forEach((m, i) => {
        if (i < plads && profiler.bestil(m.id, season)) {
            // En forældet profil vises med det samme og opdateres i baggrunden
            if (!m.harGammel) ud.venter.push(m.id);
        } else if (!m.harGammel) {
            ud.afviste.push(m.id);
        }
    });
    res.json(ud);
});

// ── Placeringsudtræk til super-admin ────────────────────────────────────────
// Kun hovedbackenden må kalde disse (routes/superPlaceringer.js, bag super-admin-
// login). nginx lukker /api/intern/ udefra, og nøglen her er den anden lås: begge
// containere får den fra .env (scripts/ensure-env.sh laver den).
const INTERN_NOEGLE = process.env.STATS_INTERN_NOEGLE || '';

function kunIntern(req, res, next) {
    if (!INTERN_NOEGLE) return res.status(503).json({ fejl: 'Udtrækket er ikke sat op på serveren (STATS_INTERN_NOEGLE mangler hos statistik-tjenesten).' });
    const faaet = Buffer.from(String(req.get('X-Intern-Noegle') || ''));
    const ventet = Buffer.from(INTERN_NOEGLE);
    if (faaet.length !== ventet.length || !crypto.timingSafeEqual(faaet, ventet)) return res.status(404).json({ fejl: 'Ukendt endpoint.' });
    next();
}
app.use('/api/intern', kunIntern);

// Passer fødselsdatoen på spilleren? Kun hovedbackenden (klubbens "Find på
// BadmintonPlayer" under Medlemmer). Body: { season, par: [{ id, dato: 'DDMMÅÅ' }] }
// → { svar: { id: true | false | null } }. Ét opslag pr. spiller gennem den fælles
// pause; spillernummeret gemmes ikke (se profiler.foedtPasser).
const FOEDT_PR_KALD = 12;
app.post('/api/intern/foedt', async (req, res) => {
    const season = String((req.body && req.body.season) || '').trim();
    const par = Array.isArray(req.body && req.body.par) ? req.body.par : null;
    if (!profiler.erSaeson(season) || !par || !par.length || par.length > FOEDT_PR_KALD
        || !par.every((p) => p && profiler.erId(p.id) && /^\d{6}$/.test(String(p.dato)))) {
        return res.status(400).json({ fejl: `Angiv season og 1–${FOEDT_PR_KALD} par af spiller-id og dato.` });
    }
    const svar = {};
    for (const p of par) svar[String(p.id)] = await profiler.foedtPasser(p.id, season, String(p.dato));
    res.json({ svar });
});

app.post('/api/intern/placeringer/start', (req, res) => {
    const b = req.body || {};
    const klubId = String(b.clubId || ''), klubNavn = String(b.clubName || '').trim().slice(0, 80);
    const fra = String(b.fra || ''), til = String(b.til || '');
    if (!/^\d{1,7}$/.test(klubId) || !klubNavn) return res.status(400).json({ fejl: 'Vælg en klub.' });
    const fejl = placeringer.periodeFejl(fra, til);
    if (fejl) return res.status(400).json({ fejl });

    const noegle = `placeringer:${klubId}:${fra}:${til}`;
    for (const j of jobs.values()) if (j.noegle === noegle && (j.status === 'venter' || j.status === 'kører')) return res.json({ job: j });
    if (koe.length >= KOE_MAKS || bp.pause()) return res.status(503).json({ fejl: ingenJobTekst() });
    const job = {
        id: `j${++jobTaeller}`, noegle, clubId: klubId, clubName: klubNavn, fra, til,
        status: 'venter', fase: 'i kø', faerdig: 0, total: 0, koePlads: koe.length + (koerer ? 1 : 0), startet: null, sluttet: null, fejl: null, resultat: null,
        koer: async (j) => {
            const r = await placeringer.koer({ klubId, klubNavn, fra, til, onProgress: ({ fase, faerdig, total }) => { j.fase = fase; j.faerdig = faerdig; j.total = total; } });
            j.resultat = placeringer.gemResultat(r);
        }
    };
    jobs.set(job.id, job);
    koe.push(job);
    behandlKoe();
    res.json({ job });
});

app.get('/api/intern/placeringer/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job || !job.koer) return res.status(404).json({ fejl: 'Ukendt kørsel — den kan være ryddet op. Se listen over udtræk.' });
    res.json({ job });
});

app.get('/api/intern/placeringer/liste', (req, res) => {
    const igang = [...jobs.values()].filter((j) => j.koer && (j.status === 'venter' || j.status === 'kører'));
    res.json({ udtraek: placeringer.listeResultater().slice(0, 50), igang });
});

// Det gemte udtræk som data — til statistiksiden i super-admin
app.get('/api/intern/placeringer/data/:id', (req, res) => {
    const r = placeringer.laesResultat(req.params.id);
    if (!r) return res.status(404).json({ fejl: 'Udtrækket findes ikke længere.' });
    res.set('Cache-Control', 'no-store').json({ id: req.params.id, ...r });
});

app.get('/api/intern/placeringer/fil/:id', async (req, res) => {
    const r = placeringer.laesResultat(req.params.id);
    if (!r) return res.status(404).json({ fejl: 'Udtrækket findes ikke længere.' });
    try {
        const buf = await placeringer.excel(r);
        res.set({
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="${placeringer.filnavn(r).replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(placeringer.filnavn(r))}`,
            'Cache-Control': 'no-store'
        });
        res.send(buf);
    } catch (e) {
        console.error('[excel]', e);
        res.status(500).json({ fejl: 'Excel-arket kunne ikke laves.' });
    }
});

app.delete('/api/intern/placeringer/fil/:id', (req, res) => {
    res.json({ slettet: placeringer.sletResultat(req.params.id) });
});

app.use((req, res) => res.status(404).json({ fejl: 'Ukendt endpoint.' }));

if (require.main === module) {
    const server = app.listen(PORT, () => {
        console.log(`Statistik-backend lytter på ${PORT} (cache: ${cache.DIR}, TTL ${cache.TTL_TIMER}t)`);
    });
    // Nedlukning ved deploy. Node er proces 1 i containeren, og proces 1 dør
    // ikke af SIGTERM af sig selv — uden dette venter Docker 10 s og slår så
    // processen ihjel, hver gang containeren skiftes ud. Cachen skrives kun
    // som hele filer, så der er intet at gemme først.
    const luk = (signal) => {
        console.log(`${signal} modtaget — lukker ned`);
        server.close(() => process.exit(0));
        if (server.closeAllConnections) server.closeAllConnections();
        setTimeout(() => process.exit(0), 3000).unref();
    };
    process.on('SIGTERM', () => luk('SIGTERM'));
    process.on('SIGINT', () => luk('SIGINT'));
}

module.exports = { app };
