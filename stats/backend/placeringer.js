/**
 * Placeringsudtræk: en klubs 1., 2. og 3. pladser i en periode — individuelle
 * turneringer og holdturneringen — fra badmintonplayer.dk.
 *
 * Bruges af super-admin (via /api/intern/placeringer i server.js) og af
 * scripts/placeringer/udtraek.js. Se docs/placeringer-udtraek.md.
 *
 * Det hentede gemmes pr. turnering og er ikke bundet til én klub: rækkernes
 * klublister og de kategorier, nogen har bedt om, ligger på disken. En
 * turnering, der sluttede for over en uge siden, hentes aldrig igen — et nyt
 * udtræk (også for en anden klub) henter kun det, der mangler.
 */
const fs = require('fs');
const path = require('path');
const bp = require('./badmintonplayer');
const T = require('./turnering');
const P = require('./parse');
const cache = require('./cache');
const { harvestClub } = require('./harvest');

const DIR = process.env.PLACERINGER_DIR || path.join(cache.DIR, 'placeringer');
const V = 1;                // hæves, når det gemte format eller reglerne ændres
const FAERDIG_DAGE = 7;     // resultater kan blive rettet de første dage efter en turnering
const UAFGJORT = new Set(['puljen er ikke færdigspillet eller står lige', 'flere puljer uden finale']);
const IKKE_SPILLET = new Set(['ingen kampe', 'finalen er ikke spillet']);

const iso = (d) => d.toISOString().slice(0, 10);
const dk = (isoDato) => (isoDato ? isoDato.split('-').reverse().join('-') : '');
const erIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s));
// Sæsonen skifter om sommeren: fra og med juli hører datoen til det nye år
const saesonFor = (isoDato) => Number(isoDato.slice(0, 4)) - (Number(isoDato.slice(5, 7)) >= 7 ? 0 : 1);

const laes = (fil) => { try { return JSON.parse(fs.readFileSync(fil, 'utf8')); } catch { return null; } };
function skriv(fil, data) {
    fs.mkdirSync(path.dirname(fil), { recursive: true });
    fs.writeFileSync(fil + '.tmp', JSON.stringify(data));
    fs.renameSync(fil + '.tmp', fil);
}
const tFil = (id) => path.join(DIR, `t-${String(id).replace(/\D/g, '')}.json`);

// Ungdom og senior — ikke veteran (rækker som "SEN+40") og ikke "Andet" (træningssamlinger o.l.)
const medRaekke = (navn) => !/\+\s*\d|^andet\b|veteran|motion/i.test(navn || '');
const klubberI = (runder) => [...new Set(runder.flatMap((r) => r.kampe.flatMap((k) => k.sider.flatMap((s) => s.spillere.map((p) => p.klub)))))].filter(Boolean);

// ── Individuelle turneringer ────────────────────────────────────────────────

/**
 * Én kategori (fx herresingle i U13 C): nr. 1–3 for alle klubber.
 * Kan kampene ikke afgøre en pulje, bruges badmintonplayers egen puljestilling
 * (ét opslag pr. pulje). Med medPuljer=false laves de opslag ikke; kategorien
 * mærkes så "mangler" og hentes færdig, første gang en klub i rækken spørger.
 */
async function hentEvent(klasseId, ev, runder, medPuljer = true) {
    if (!runder) runder = T.parseEvent((await bp.tournamentMatches(klasseId, ev.id)).html).runder;
    const ud = { id: ev.id, navn: ev.navn, klubber: klubberI(runder), pladser: [], uafgjort: [] };
    const r = T.placeringer(runder);
    if (r.pladser.length || !UAFGJORT.has(r.grund)) {
        ud.pladser = r.pladser.map((p) => ({ ...p, pulje: '' }));
        if (r.grund) ud.uafgjort.push({ pulje: '', grund: r.grund, klubber: ud.klubber });
        return ud;
    }
    if (!medPuljer) return { ...ud, mangler: true };
    const puljer = runder.filter((x) => x.kampe.length && T.erPulje(x.navn));
    const antal = Math.max(puljer.length, ...puljer.map((x) => T.puljeNr(x.navn)));
    for (const pulje of puljer) {
        const nr = T.puljeNr(pulje.navn);
        const res = nr ? T.pladserFraStilling(T.parsePuljeStilling((await bp.tournamentMatches(klasseId, ev.id, nr)).html)) : { pladser: [], grund: 'puljen har intet nummer' };
        const maerke = puljer.length > 1 ? `${pulje.navn} af ${antal}` : '';
        for (const p of res.pladser) ud.pladser.push({ ...p, pulje: maerke || 'Puljestilling' });
        if (res.grund) ud.uafgjort.push({ pulje: maerke, grund: res.grund, klubber: klubberI([pulje]) });
    }
    return ud;
}

// Turneringens rækker med klublister: ét opslag pr. række (det giver også rækkens første kategori)
async function hentKlasser(t, idag) {
    const hentKlasse = async (klasseId, navn) => {
        const svar = await bp.tournamentMatches(klasseId, '0');
        const e = T.parseEvent(svar.html);
        const klasse = { id: klasseId, navn, klubber: e.klubber, eventListe: e.events, events: {} };
        const valgt = e.events.find((x) => x.id === e.valgt);
        if (valgt) klasse.events[valgt.id] = await hentEvent(klasseId, valgt, e.runder, false);
        return { klasse, info: T.parseClassInfo(svar.classInfo) };
    };
    const start = await hentKlasse(t.klasseId, '');
    const ud = {
        v: V, turneringId: t.turneringId, titel: start.info.titel || t.titel, nummer: start.info.nummer,
        fra: start.info.fra, til: start.info.til, hentet: idag, klasser: []
    };
    for (const k of start.info.klasser.length ? start.info.klasser : [{ id: t.klasseId, navn: '' }]) {
        if (k.id === t.klasseId) { start.klasse.navn = k.navn; ud.klasser.push(start.klasse); }
        else if (medRaekke(k.navn)) ud.klasser.push((await hentKlasse(k.id, k.navn)).klasse);
    }
    ud.faerdig = !!ud.til && ud.til <= iso(new Date(Date.parse(idag) - FAERDIG_DAGE * 86400000));
    return ud;
}

async function hentTurnering(t, klubId, idag) {
    const fil = tFil(t.turneringId);
    let g = laes(fil);
    if (!g || g.v !== V || !g.faerdig) { g = await hentKlasser(t, idag); skriv(fil, g); }
    for (const k of g.klasser) {
        if (!medRaekke(k.navn) || !k.klubber.some((x) => x.id === klubId)) continue;
        for (const ev of k.eventListe) {
            if (k.events[ev.id] && !k.events[ev.id].mangler) continue;
            k.events[ev.id] = await hentEvent(k.id, ev);
            skriv(fil, g);
        }
    }
    return g;
}

async function individuelt({ klubId, fra, til, idag, fremdrift }) {
    const plan = new Map();
    for (let s = saesonFor(fra); s <= saesonFor(til); s++) {
        for (let side = 0, sider = 1; side < sider; side++) {
            fremdrift('læser sæsonplanen', 0, 0);
            const p = T.parseSeasonPlan(await bp.seasonPlan({ season: String(s), fra: dk(fra), til: dk(til), page: side }));
            sider = p.sider;
            for (const t of p.turneringer) if (!plan.has(t.turneringId)) plan.set(t.turneringId, t);
        }
    }
    const turneringer = [];
    let i = 0, fejlede = 0;
    for (const t of plan.values()) {
        fremdrift('turneringer', i++, plan.size);
        try {
            turneringer.push(await hentTurnering(t, klubId, idag));
        } catch (e) {
            if (e && e.afvist) throw e;
            fejlede++;
            console.warn(`placeringer: turnering ${t.turneringId} fejlede: ${e && e.message ? e.message : e}`);
        }
    }
    fremdrift('turneringer', plan.size, plan.size);
    return { turneringer, iPlanen: plan.size, fejlede };
}

/** Klubbens rækker til arket ud fra de gemte turneringer. */
function individuelleRaekker(turneringer, klubId) {
    const pladser = [], uafgjort = [];
    let medKlub = 0;
    for (const t of turneringer) {
        let med = false;
        for (const k of t.klasser) {
            const klub = k.klubber.find((x) => x.id === klubId);
            if (!klub || !medRaekke(k.navn)) continue;
            med = true;
            const faelles = { dato: t.til || t.fra, turnering: t.titel, nummer: t.nummer, raekke: k.navn };
            for (const ev of Object.values(k.events)) {
                for (const p of ev.pladser) {
                    // Seedningen ("(3/4) Navn") kan stå i ældre gemte filer — den hører ikke til navnet
                    const alle = p.spillere.map((s) => ({ ...s, navn: T.udenSeedning(s.navn) }));
                    const egne = alle.filter((s) => s.klub === klub.navn);
                    if (!egne.length) continue;
                    const andre = alle.filter((s) => s.klub !== klub.navn);
                    pladser.push({
                        ...faelles, kategori: ev.navn, plads: p.plads, grundlag: p.pulje || '',
                        spiller: egne.map((s) => s.navn).join(' / '), makker: andre.map((s) => s.navn).join(' / '), makkerKlub: andre.map((s) => s.klub).join(' / ')
                    });
                }
                for (const u of ev.uafgjort) {
                    if (IKKE_SPILLET.has(u.grund) || !u.klubber.includes(klub.navn)) continue;
                    uafgjort.push({ ...faelles, kategori: ev.navn, grund: (u.pulje ? u.pulje + ': ' : '') + u.grund });
                }
            }
        }
        if (med) medKlub++;
    }
    const efter = (a, b) => String(a.dato).localeCompare(String(b.dato)) || a.turnering.localeCompare(b.turnering, 'da') || a.raekke.localeCompare(b.raekke, 'da')
        || a.kategori.localeCompare(b.kategori, 'da') || (a.grundlag || '').localeCompare(b.grundlag || '', 'da', { numeric: true }) || (a.plads || 0) - (b.plads || 0);
    return { pladser: pladser.sort(efter), uafgjort: uafgjort.sort(efter), medKlub };
}

// ── Holdturneringen ─────────────────────────────────────────────────────────

/** Hold i top 3 i puljer, der er færdigspillet, og hvis sidste kamp ligger i perioden. */
async function hold({ klubId, klubNavn, saeson, fra, til, fremdrift }) {
    const gemt = cache.laes(klubId, saeson);
    let data = gemt && gemt.frisk ? gemt.data : null;
    if (!data) {
        const raw = await harvestClub({
            clubId: klubId, clubName: klubNavn, season: saeson,
            forrige: gemt && (gemt.data.version || 1) >= cache.GENBRUG_FRA_VERSION ? gemt.data : null,
            onProgress: ({ fase, faerdig, total }) => fremdrift('holdturnering: ' + fase, faerdig, total)
        });
        data = cache.skriv(klubId, saeson, raw);
    }
    const ud = [];
    for (const t of data.hold || []) {
        if (!t.placering || t.placering.plads > 3) continue;
        const egne = data.kampe.filter((k) => k.raekke === t.raekke && String(k.hold || '').split(' / ').includes(t.navn));
        const spillede = egne.filter((k) => !k.kommende && !k.fejl && k.resultat);
        // Afsluttet: holdet mangler ingen kampe, og alle hold i puljen har spillet lige mange
        if (!spillede.length || egne.some((k) => k.kommende || k.fejl || !k.resultat)) continue;
        const sidste = spillede.map((k) => (/(\d{2})-(\d{2})-(\d{4})/.exec(k.tid) || []).slice(1).reverse().join('-')).sort().pop() || '';
        if (sidste && (sidste < fra || sidste > til)) continue;
        fremdrift('holdturnering: puljestillinger', ud.length, 0);
        const stilling = P.parsePoolStandings(await bp.standing({
            subPage: 2, seasonID: saeson, leagueGroupID: t.leagueGroupID, ageGroupID: t.ageGroupID, regionID: t.regionID, clubID: klubId
        }));
        const antal = new Set(stilling.map((s) => s.kampe));
        if (stilling.length < 2 || antal.size !== 1 || antal.has(0) || antal.has(null)) continue;
        const numre = new Set(spillede.map((k) => k.kampnr));
        const spillere = new Map();
        for (const d of data.deltagelser || []) {
            if (!numre.has(d.kampnr) || d.hold !== t.navn) continue;
            if (!spillere.has(d.spillerId)) spillere.set(d.spillerId, { navn: d.navn, kampe: new Set() });
            spillere.get(d.spillerId).kampe.add(d.kampnr);
        }
        ud.push({
            dato: sidste, hold: t.navn, aargang: t.aargang, raekke: t.raekke, plads: t.placering.plads, antalHold: stilling.length,
            kampe: t.placering.kampe, vundne: t.placering.vundne, point: t.placering.point,
            spillere: [...spillere.values()].map((s) => ({ navn: s.navn, kampe: s.kampe.size })).sort((a, b) => b.kampe - a.kampe || a.navn.localeCompare(b.navn, 'da'))
        });
    }
    return ud.sort((a, b) => String(a.aargang).localeCompare(String(b.aargang), 'da', { numeric: true }) || a.hold.localeCompare(b.hold, 'da', { numeric: true }) || a.dato.localeCompare(b.dato));
}

// ── Hele udtrækket ──────────────────────────────────────────────────────────

/** Fejltekst, hvis perioden ikke kan bruges — ellers ''. */
function periodeFejl(fra, til, idag = iso(new Date())) {
    if (!erIso(fra) || !erIso(til)) return 'Vælg en fra- og en til-dato.';
    if (fra > til) return 'Fra-datoen skal ligge før til-datoen.';
    if (til > idag) return 'Til-datoen kan ikke ligge efter i dag — kun afviklede turneringer har resultater.';
    if (Date.parse(til) - Date.parse(fra) > 400 * 86400000) return 'Perioden må højst være godt et år.';
    if (fra < '2010-07-01') return 'badmintonplayer.dk har ikke resultater fra før 2010.';
    return '';
}

/**
 * Laver udtrækket. kun: '' (begge dele), 'individuelt' eller 'hold'.
 * onProgress({ fase, faerdig, total }) kaldes undervejs.
 */
async function koer({ klubId, klubNavn, fra, til, kun = '', onProgress = () => {} }) {
    klubId = String(klubId);
    const idag = iso(new Date());
    const fejl = periodeFejl(fra, til, idag);
    if (fejl) throw new Error(fejl);
    const fremdrift = (fase, faerdig, total) => onProgress({ fase, faerdig, total });

    const ind = kun === 'hold' ? null : await individuelt({ klubId, fra, til, idag, fremdrift });
    const raekker = ind ? individuelleRaekker(ind.turneringer, klubId) : { pladser: [], uafgjort: [], medKlub: 0 };
    let holdPladser = null;
    if (kun !== 'individuelt') {
        holdPladser = [];
        for (let s = saesonFor(fra); s <= saesonFor(til); s++) holdPladser.push(...await hold({ klubId, klubNavn, saeson: String(s), fra, til, fremdrift }));
    }
    return {
        klubId, klubNavn, fra, til, lavet: new Date().toISOString(),
        pladser: raekker.pladser, uafgjort: raekker.uafgjort, hold: holdPladser,
        antal: ind ? { turneringer: ind.iPlanen, medKlub: raekker.medKlub, fejlede: ind.fejlede } : null
    };
}

// ── Excel ───────────────────────────────────────────────────────────────────
function ark(bog, navn, kolonner, raekker) {
    const a = bog.addWorksheet(navn, { views: [{ state: 'frozen', ySplit: 1 }] });
    a.columns = kolonner.map((k) => ({ header: k.titel, key: k.felt, width: k.bredde }));
    a.getRow(1).font = { bold: true };
    a.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF4' } };
    for (const r of raekker) a.addRow(r);
    if (raekker.length) a.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: kolonner.length } };
    for (const k of kolonner.filter((x) => x.ombryd)) a.getColumn(k.felt).alignment = { wrapText: true, vertical: 'top' };
    return a;
}

/** Resultatet fra koer() som Excel-projektmappe (Buffer). */
async function excel(r) {
    const ExcelJS = require('exceljs');     // kun når der faktisk skal laves et ark
    const bog = new ExcelJS.Workbook();
    ark(bog, 'Individuelt', [
        { titel: 'Dato', felt: 'dato', bredde: 12 }, { titel: 'Turnering', felt: 'turnering', bredde: 38 }, { titel: 'Turneringsnr.', felt: 'nummer', bredde: 13 },
        { titel: 'Række', felt: 'raekke', bredde: 10 }, { titel: 'Kategori', felt: 'kategori', bredde: 14 }, { titel: 'Placering', felt: 'plads', bredde: 10 },
        { titel: 'Puljestilling', felt: 'grundlag', bredde: 16 }, { titel: `Spiller (${r.klubNavn})`, felt: 'spiller', bredde: 34 },
        { titel: 'Makker fra anden klub', felt: 'makker', bredde: 26 }, { titel: 'Makkers klub', felt: 'makkerKlub', bredde: 18 }
    ], r.pladser.map((p) => ({ ...p, dato: dk(p.dato) })));
    if (r.hold) {
        ark(bog, 'Holdturnering', [
            { titel: 'Hold', felt: 'hold', bredde: 20 }, { titel: 'Årgang', felt: 'aargang', bredde: 9 }, { titel: 'Række og pulje', felt: 'raekke', bredde: 44 },
            { titel: 'Placering', felt: 'plads', bredde: 10 }, { titel: 'Hold i puljen', felt: 'antalHold', bredde: 12 }, { titel: 'Holdkampe', felt: 'kampe', bredde: 10 },
            { titel: 'Vundne', felt: 'vundne', bredde: 8 }, { titel: 'Point', felt: 'point', bredde: 7 }, { titel: 'Sidste kamp', felt: 'dato', bredde: 12 },
            { titel: 'Spillere (antal holdkampe)', felt: 'spillere', bredde: 90, ombryd: true }
        ], r.hold.map((h) => ({ ...h, dato: dk(h.dato), spillere: h.spillere.map((s) => `${s.navn} (${s.kampe})`).join(', ') })));
    }
    ark(bog, 'Ikke afgjort', [
        { titel: 'Dato', felt: 'dato', bredde: 12 }, { titel: 'Turnering', felt: 'turnering', bredde: 38 }, { titel: 'Turneringsnr.', felt: 'nummer', bredde: 13 },
        { titel: 'Række', felt: 'raekke', bredde: 10 }, { titel: 'Kategori', felt: 'kategori', bredde: 14 }, { titel: 'Hvorfor', felt: 'grund', bredde: 70 }
    ], r.uafgjort.map((p) => ({ ...p, dato: dk(p.dato) })));
    const a = r.antal;
    ark(bog, 'Om udtrækket', [{ titel: 'Hvad', felt: 'a', bredde: 34 }, { titel: 'Værdi', felt: 'b', bredde: 100, ombryd: true }], [
        { a: 'Klub', b: `${r.klubNavn} (badmintonplayer.dk nr. ${r.klubId})` },
        { a: 'Periode', b: `${dk(r.fra)} til ${dk(r.til)}` },
        { a: 'Lavet', b: dk(r.lavet.slice(0, 10)) },
        { a: 'Kilde', b: 'badmintonplayer.dk: "Turneringsresultater og Program" og holdturneringen.' },
        { a: 'Turneringer gennemgået', b: a ? `${a.turneringer} i sæsonplanen, heraf ${a.medKlub} med ${r.klubNavn}-spillere. ${a.fejlede} kunne ikke hentes.` : 'Ikke hentet i denne kørsel.' },
        { a: 'Individuelt: sådan er placeringen fundet', b: 'Nr. 1 og 2 er vinder og taber af finalen. Nr. 3 er taberne af de to semifinaler (begge), med mindre der er spillet en kamp om 3. pladsen. Rækker spillet som én pulje (alle mod alle) er afgjort efter vundne kampe, så sæt, så bolde. Kunne kampene ikke afgøre en pulje, er badmintonplayers egen puljestilling brugt; det står i kolonnen "Puljestilling". "Pulje 3 af 6" betyder, at kategorien var delt i flere puljer uden finale bagefter, så placeringen gælder i den pulje — der er altså en nr. 1 i hver pulje. "Puljestilling" alene betyder, at hele kategorien var én pulje — typisk et stævne, hvor alle spiller samme antal runder uden at møde alle.' },
        { a: 'Individuelt: ikke med', b: 'Veteranrækker og rækker under "Andet". Kategorier, hvor placeringen ikke kan aflæses (fx puljer, hvor en af de tre øverste har spillet færre kampe end de andre), står på arket "Ikke afgjort". Turneringer, der kun ligger hos Tournament Software og ikke er overført til badmintonplayer.dk, er ikke med.' },
        { a: 'Holdturnering: sådan er den fundet', b: 'Kun puljer, der er færdigspillet: holdet mangler ingen kampe, og alle hold i puljen har spillet lige mange. Puljens sidste kamp skal ligge i perioden. Spillerne er dem, der står på holdsedlerne i puljens kampe.' },
        { a: 'Klubskifte', b: 'En spiller tæller med, når vedkommende stod som spiller for klubben i den pågældende turnering.' }
    ]);
    return Buffer.from(await bog.xlsx.writeBuffer());
}

// ── Gemte udtræk ────────────────────────────────────────────────────────────
const RES_ID = /^\d{1,7}-\d{8}-\d{8}$/;
const resId = (r) => `${r.klubId}-${r.fra.replace(/-/g, '')}-${r.til.replace(/-/g, '')}`;
const resFil = (id) => path.join(DIR, `res-${id}.json`);
const resume = (id, r) => ({
    id, klubId: r.klubId, klubNavn: r.klubNavn, fra: r.fra, til: r.til, lavet: r.lavet,
    placeringer: r.pladser.length, hold: r.hold ? r.hold.length : 0, uafgjort: r.uafgjort.length, antal: r.antal
});

function gemResultat(r) { const id = resId(r); skriv(resFil(id), r); return resume(id, r); }
function laesResultat(id) { return RES_ID.test(id || '') ? laes(resFil(id)) : null; }
function listeResultater() {
    let filer = [];
    try { filer = fs.readdirSync(DIR).filter((f) => /^res-.+\.json$/.test(f)); } catch { /* intet gemt endnu */ }
    return filer.map((f) => { const id = f.slice(4, -5); const r = laesResultat(id); return r ? resume(id, r) : null; })
        .filter(Boolean).sort((a, b) => b.lavet.localeCompare(a.lavet));
}
function sletResultat(id) {
    if (!RES_ID.test(id || '')) return false;
    try { fs.unlinkSync(resFil(id)); return true; } catch { return false; }
}
const filnavn = (r) => `placeringer-${r.klubNavn.toLowerCase().replace(/[^a-z0-9æøå]+/g, '-').replace(/^-|-$/g, '') || r.klubId}-${r.fra}-til-${r.til}.xlsx`;

module.exports = {
    koer, excel, periodeFejl, saesonFor, medRaekke, hentEvent, hentTurnering, individuelleRaekker,
    gemResultat, laesResultat, listeResultater, sletResultat, filnavn, DIR, V
};
