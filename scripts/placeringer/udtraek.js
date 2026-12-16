#!/usr/bin/env node
/**
 * Udtræk: en klubs 1., 2. og 3. pladser i sæsonen — individuelle turneringer og
 * holdturneringen — fra badmintonplayer.dk, skrevet til et Excel-ark.
 *
 *   cd scripts/placeringer && npm install
 *   node udtraek.js --klub 1095 --navn Lyngby --saeson 2026
 *
 * Valgfrit: --fra 01-08-2026 (sæsonstart), --ud <fil.xlsx>, --kun individuelt|hold
 *
 * Kan køres igen: det, der er hentet, ligger i data/ (ikke i git — det er
 * navne på spillere). Turneringer, der sluttede for over en uge siden, hentes
 * ikke igen; nyere og nye turneringer hentes forfra. Kaldene går gennem samme
 * høflige klient som statistiksiden (ét ad gangen med pause imellem, og stop i
 * en time, hvis badmintonplayer.dk afviser os).
 *
 * Tournament Software hentes der IKKE fra: deres robots.txt frabeder sig
 * automatiske opslag på turneringssiderne. Turneringer, der kun ligger dér, er
 * derfor ikke med.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const STATS = path.join(__dirname, '..', '..', 'stats', 'backend');
const bp = require(path.join(STATS, 'badmintonplayer'));
const T = require(path.join(STATS, 'turnering'));
const P = require(path.join(STATS, 'parse'));
const { harvestClub } = require(path.join(STATS, 'harvest'));

const arg = (navn, std) => { const i = process.argv.indexOf('--' + navn); return i > 0 ? process.argv[i + 1] : std; };
const KLUB = arg('klub');
const NAVN = arg('navn');
const SAESON = arg('saeson');
if (!/^\d+$/.test(KLUB || '') || !NAVN || !/^\d{4}$/.test(SAESON || '')) {
    console.error('Brug: node udtraek.js --klub <id> --navn <klubnavn> --saeson <år> [--fra DD-MM-ÅÅÅÅ] [--ud fil.xlsx] [--kun individuelt|hold]');
    process.exit(1);
}
const FRA = arg('fra', `01-08-${SAESON}`);
const KUN = arg('kun', '');
const DATA = path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });

const iso = (d) => d.toISOString().slice(0, 10);
const IDAG = iso(new Date());
const dk = (isoDato) => (isoDato ? isoDato.split('-').reverse().join('-') : '');
const UD = arg('ud', path.join(DATA, `placeringer-${NAVN.toLowerCase().replace(/[^a-z0-9æøå]+/g, '-')}-${IDAG}.xlsx`));
const FAERDIG_DAGE = 7;     // resultater kan blive rettet de første dage efter en turnering

const laes = (fil) => { try { return JSON.parse(fs.readFileSync(fil, 'utf8')); } catch { return null; } };
const skriv = (fil, data) => fs.writeFileSync(fil, JSON.stringify(data));

// Ungdom og senior — ikke veteran (rækker som "SEN+40") og ikke "Andet" (træningssamlinger o.l.)
const medRaekke = (navn) => !/\+\s*\d|^andet\b|veteran|motion/i.test(navn);

// ── Individuelle turneringer ────────────────────────────────────────────────
const PULJE_V = 2;          // hæves, når reglerne for puljestillinger ændres, så gemte kategorier prøves igen
const UAFGJORT = new Set(['puljen er ikke færdigspillet eller står lige', 'flere puljer uden finale']);
const harEgne = (runde, klubNavn) => runde.kampe.some((k) => k.sider.some((s) => s.spillere.some((p) => p.klub === klubNavn)));

/**
 * Puljer uden efterfølgende finale: badmintonplayers egen puljestilling afgør
 * placeringen — én stilling pr. pulje, og kun de puljer, klubben har spillere i.
 * Kaldes kun, når kampene alene ikke kunne afgøre det.
 */
async function puljePladser(klasseId, eventId, runder, klubNavn) {
    const puljer = runder.filter((r) => r.kampe.length && T.erPulje(r.navn));
    const pladser = [], grunde = [];
    for (const r of puljer.filter((x) => harEgne(x, klubNavn))) {
        const nr = T.puljeNr(r.navn);
        const res = nr ? T.pladserFraStilling(T.parsePuljeStilling((await bp.tournamentMatches(klasseId, eventId, nr)).html)) : { pladser: [], grund: 'puljen har intet nummer' };
        const maerke = puljer.length > 1 ? `${r.navn} af ${Math.max(puljer.length, ...puljer.map((x) => T.puljeNr(x.navn)))}` : '';
        for (const p of res.pladser) pladser.push({ ...p, pulje: maerke || 'Puljestilling' });
        if (res.grund) grunde.push((maerke ? r.navn + ': ' : '') + res.grund);
    }
    return { pladser, grund: grunde.join('; ') };
}

// Gemte turneringer fra før puljestillingerne kom med: kun de uafgjorte kategorier hentes igen
async function efterhentPuljer(t, fil) {
    let rettet = false;
    for (const k of t.klasser || []) {
        for (const ev of k.events || []) {
            if (!ev.egne || ev.puljeTjek === PULJE_V || !(ev.puljeTjek ? ev.grund : !ev.pladser.length && UAFGJORT.has(ev.grund))) continue;
            const runder = T.parseEvent((await bp.tournamentMatches(k.id, ev.id)).html).runder;
            const r = T.placeringer(runder);
            const res = r.pladser.length || !UAFGJORT.has(r.grund) ? r : await puljePladser(k.id, ev.id, runder, k.klubNavn);
            Object.assign(ev, { pladser: res.pladser, grund: res.grund, puljeTjek: PULJE_V });
            rettet = true;
            skriv(fil, t);
        }
    }
    return rettet;
}

async function hentTurnering(t) {
    const fil = path.join(DATA, `t-${t.turneringId}.json`);
    const gemt = laes(fil);
    if (gemt && gemt.faerdig) { await efterhentPuljer(gemt, fil); return gemt; }

    const ud = { turneringId: t.turneringId, planTitel: t.titel, hentet: IDAG, klasser: [], faerdig: false };
    const hentKlasse = async (klasseId, navn) => {
        const foerste = await bp.tournamentMatches(klasseId, '0');
        const e = T.parseEvent(foerste.html);
        const klub = e.klubber.find((k) => k.id === KLUB);
        const klasse = { id: klasseId, navn, klubMed: !!klub, klubNavn: klub ? klub.navn : '', events: [] };
        if (klub && medRaekke(navn)) {
            for (const ev of e.events) {
                const runder = ev.id === e.valgt ? e.runder : T.parseEvent((await bp.tournamentMatches(klasseId, ev.id)).html).runder;
                let r = T.placeringer(runder);
                const egne = runder.some((x) => harEgne(x, klub.navn));
                const puljeTjek = egne && !r.pladser.length && UAFGJORT.has(r.grund);
                if (puljeTjek) r = await puljePladser(klasseId, ev.id, runder, klub.navn);
                klasse.events.push({ id: ev.id, navn: ev.navn, egne, pladser: r.pladser, grund: r.grund, ...(puljeTjek ? { puljeTjek: PULJE_V } : {}) });
            }
        }
        return { klasse, info: T.parseClassInfo(foerste.classInfo) };
    };

    const start = await hentKlasse(t.klasseId, '');
    Object.assign(ud, { titel: start.info.titel || t.titel, nummer: start.info.nummer, fra: start.info.fra, til: start.info.til });
    for (const k of start.info.klasser.length ? start.info.klasser : [{ id: t.klasseId, navn: '' }]) {
        if (k.id === t.klasseId) {
            // Rækkens navn kendes først nu: en række, der ikke skal med, tømmes igen
            start.klasse.navn = k.navn;
            if (!medRaekke(k.navn)) start.klasse.events = [];
            ud.klasser.push(start.klasse);
        } else if (medRaekke(k.navn)) {
            ud.klasser.push((await hentKlasse(k.id, k.navn)).klasse);
        }
    }
    const graense = iso(new Date(Date.now() - FAERDIG_DAGE * 86400000));
    ud.faerdig = !!ud.til && ud.til <= graense;
    skriv(fil, ud);
    return ud;
}

async function individuelt() {
    const turneringer = new Map();
    for (let side = 0, sider = 1; side < sider; side++) {
        const plan = T.parseSeasonPlan(await bp.seasonPlan({ season: SAESON, fra: FRA, til: dk(IDAG), page: side }));
        sider = plan.sider;
        for (const t of plan.turneringer) if (!turneringer.has(t.turneringId)) turneringer.set(t.turneringId, t);
        console.log(`sæsonplan side ${side + 1} af ${sider}: ${turneringer.size} turneringer`);
    }
    const alle = [];
    let i = 0;
    for (const t of turneringer.values()) {
        i++;
        try {
            const r = await hentTurnering(t);
            alle.push(r);
            const med = r.klasser.filter((k) => k.klubMed).length;
            if (i % 10 === 0 || med) console.log(`${i}/${turneringer.size} ${r.fra || '?'} ${r.titel}${med ? ` — ${NAVN} i ${med} række(r)` : ''}`);
        } catch (e) {
            if (e && e.afvist) throw e;
            console.warn(`${i}/${turneringer.size} turnering ${t.turneringId} (${t.titel}) fejlede: ${e.message}`);
            alle.push({ turneringId: t.turneringId, titel: t.titel, fejl: String(e.message || e), klasser: [] });
        }
    }
    return alle;
}

function individuelleRaekker(turneringer) {
    const pladser = [], uafgjort = [];
    for (const t of turneringer) {
        for (const k of t.klasser) {
            for (const ev of k.events) {
                for (const p of ev.pladser) {
                    const egne = p.spillere.filter((s) => s.klub === k.klubNavn);
                    if (!egne.length) continue;
                    const andre = p.spillere.filter((s) => s.klub !== k.klubNavn);
                    pladser.push({
                        dato: t.til || t.fra, turnering: t.titel, nummer: t.nummer, raekke: k.navn, kategori: ev.navn, plads: p.plads, grundlag: p.pulje || '',
                        spiller: egne.map((s) => s.navn).join(' / '), makker: andre.map((s) => s.navn).join(' / '),
                        makkerKlub: andre.map((s) => s.klub).join(' / '), id: `${t.turneringId}|${k.id}|${ev.id}|${egne.map((s) => s.id).join('+')}`
                    });
                }
                if (ev.egne && ev.grund && ev.grund !== 'ingen kampe' && ev.grund !== 'finalen er ikke spillet') {
                    uafgjort.push({ dato: t.til || t.fra, turnering: t.titel, nummer: t.nummer, raekke: k.navn, kategori: ev.navn, grund: ev.grund });
                }
            }
        }
    }
    const efter = (a, b) => a.dato.localeCompare(b.dato) || a.turnering.localeCompare(b.turnering, 'da') || a.raekke.localeCompare(b.raekke, 'da') || a.kategori.localeCompare(b.kategori, 'da')
        || (a.grundlag || '').localeCompare(b.grundlag || '', 'da', { numeric: true }) || (a.plads || 0) - (b.plads || 0);
    return { pladser: pladser.sort(efter), uafgjort: uafgjort.sort(efter) };
}

// ── Holdturneringen ─────────────────────────────────────────────────────────
async function hold() {
    const fil = path.join(DATA, `hold-${KLUB}-${SAESON}.json`);
    const data = await harvestClub({
        clubId: KLUB, clubName: NAVN, season: SAESON, forrige: laes(fil),
        onProgress: ({ fase, faerdig, total }) => { if (faerdig === total || faerdig % 25 === 0) console.log(`holdturnering: ${fase} ${faerdig}/${total}`); }
    });
    skriv(fil, data);

    const ud = [];
    for (const t of data.hold) {
        if (!t.placering || t.placering.plads > 3) continue;
        const egne = data.kampe.filter((k) => k.raekke === t.raekke && String(k.hold || '').split(' / ').includes(t.navn));
        const spillede = egne.filter((k) => !k.kommende && !k.fejl && k.resultat);
        // Afsluttet: holdet mangler ingen kampe, og alle hold i puljen har spillet lige mange
        if (!spillede.length || egne.some((k) => k.kommende || k.fejl || !k.resultat)) continue;
        const stilling = P.parsePoolStandings(await bp.standing({
            subPage: 2, seasonID: SAESON, leagueGroupID: t.leagueGroupID, ageGroupID: t.ageGroupID, regionID: t.regionID, clubID: KLUB
        }));
        const antal = new Set(stilling.map((s) => s.kampe));
        if (stilling.length < 2 || antal.size !== 1 || antal.has(0) || antal.has(null)) continue;
        const numre = new Set(spillede.map((k) => k.kampnr));
        const spillere = new Map();
        for (const d of data.deltagelser) {
            if (!numre.has(d.kampnr) || d.hold !== t.navn) continue;
            if (!spillere.has(d.spillerId)) spillere.set(d.spillerId, { navn: d.navn, kampe: new Set() });
            spillere.get(d.spillerId).kampe.add(d.kampnr);
        }
        const sidste = spillede.map((k) => (/(\d{2})-(\d{2})-(\d{4})/.exec(k.tid) || []).slice(1).reverse().join('-')).sort().pop() || '';
        ud.push({
            dato: sidste, hold: t.navn, aargang: t.aargang, raekke: t.raekke, plads: t.placering.plads, antalHold: stilling.length,
            kampe: t.placering.kampe, vundne: t.placering.vundne, point: t.placering.point,
            spillere: [...spillere.values()].sort((a, b) => b.kampe.size - a.kampe.size || a.navn.localeCompare(b.navn, 'da'))
        });
    }
    return ud.sort((a, b) => a.aargang.localeCompare(b.aargang, 'da', { numeric: true }) || a.hold.localeCompare(b.hold, 'da', { numeric: true }) || a.dato.localeCompare(b.dato));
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

async function skrivExcel({ pladser, uafgjort, holdPladser, turneringer }) {
    const bog = new ExcelJS.Workbook();
    ark(bog, 'Individuelt', [
        { titel: 'Dato', felt: 'dato', bredde: 12 }, { titel: 'Turnering', felt: 'turnering', bredde: 38 }, { titel: 'Turneringsnr.', felt: 'nummer', bredde: 13 },
        { titel: 'Række', felt: 'raekke', bredde: 10 }, { titel: 'Kategori', felt: 'kategori', bredde: 14 }, { titel: 'Placering', felt: 'plads', bredde: 10 },
        { titel: 'Puljestilling', felt: 'grundlag', bredde: 16 }, { titel: `Spiller (${NAVN})`, felt: 'spiller', bredde: 34 }, { titel: 'Makker fra anden klub', felt: 'makker', bredde: 26 }, { titel: 'Makkers klub', felt: 'makkerKlub', bredde: 18 }
    ], pladser.map((p) => ({ ...p, dato: dk(p.dato) })));
    if (holdPladser) {
        ark(bog, 'Holdturnering', [
            { titel: 'Hold', felt: 'hold', bredde: 20 }, { titel: 'Årgang', felt: 'aargang', bredde: 9 }, { titel: 'Række og pulje', felt: 'raekke', bredde: 44 },
            { titel: 'Placering', felt: 'plads', bredde: 10 }, { titel: 'Hold i puljen', felt: 'antalHold', bredde: 12 }, { titel: 'Holdkampe', felt: 'kampe', bredde: 10 },
            { titel: 'Vundne', felt: 'vundne', bredde: 8 }, { titel: 'Point', felt: 'point', bredde: 7 }, { titel: 'Sidste kamp', felt: 'dato', bredde: 12 },
            { titel: 'Spillere (antal holdkampe)', felt: 'spillere', bredde: 90, ombryd: true }
        ], holdPladser.map((h) => ({ ...h, dato: dk(h.dato), spillere: h.spillere.map((s) => `${s.navn} (${s.kampe.size})`).join(', ') })));
    }
    ark(bog, 'Ikke afgjort', [
        { titel: 'Dato', felt: 'dato', bredde: 12 }, { titel: 'Turnering', felt: 'turnering', bredde: 38 }, { titel: 'Turneringsnr.', felt: 'nummer', bredde: 13 },
        { titel: 'Række', felt: 'raekke', bredde: 10 }, { titel: 'Kategori', felt: 'kategori', bredde: 14 }, { titel: 'Hvorfor', felt: 'grund', bredde: 60 }
    ], uafgjort.map((p) => ({ ...p, dato: dk(p.dato) })));
    const med = turneringer.filter((t) => t.klasser.some((k) => k.klubMed));
    ark(bog, 'Om udtrækket', [{ titel: 'Hvad', felt: 'a', bredde: 34 }, { titel: 'Værdi', felt: 'b', bredde: 100, ombryd: true }], [
        { a: 'Klub', b: `${NAVN} (badmintonplayer.dk nr. ${KLUB})` },
        { a: 'Periode', b: `${FRA} til ${dk(IDAG)} — sæson ${SAESON}/${Number(SAESON) + 1}` },
        { a: 'Lavet', b: dk(IDAG) },
        { a: 'Kilde', b: 'badmintonplayer.dk: "Turneringsresultater og Program" og holdturneringen.' },
        { a: 'Turneringer gennemgået', b: turneringer.length ? `${turneringer.length} i sæsonplanen, heraf ${med.length} med ${NAVN}-spillere. ${turneringer.filter((t) => t.fejl).length} kunne ikke hentes.` : 'Ikke hentet i denne kørsel.' },
        { a: 'Individuelt: sådan er placeringen fundet', b: 'Nr. 1 og 2 er vinder og taber af finalen. Nr. 3 er taberne af de to semifinaler (begge), med mindre der er spillet en kamp om 3. pladsen. Kunne kampene ikke afgøre en pulje, er badmintonplayers egen puljestilling brugt; det står i kolonnen "Puljestilling". "Pulje 3 af 6" betyder, at kategorien var delt i flere puljer uden finale bagefter, så placeringen gælder i den pulje — der er altså en nr. 1 i hver pulje. "Puljestilling" alene betyder, at hele kategorien var én pulje — typisk et stævne, hvor alle spiller samme antal runder uden at møde alle.' },
        { a: 'Individuelt: ikke med', b: 'Veteranrækker og rækker under "Andet". Kategorier, hvor placeringen ikke kan aflæses af kampene (fx puljer, hvor en af de tre øverste har spillet færre kampe end de andre), står på arket "Ikke afgjort". Turneringer, der kun ligger hos Tournament Software og ikke er overført til badmintonplayer.dk, er ikke med.' },
        { a: 'Holdturnering: sådan er den fundet', b: 'Kun puljer, der er færdigspillet: holdet mangler ingen kampe, og alle hold i puljen har spillet lige mange. Spillerne er dem, der står på holdsedlerne i puljens kampe.' },
        { a: 'Klubskifte', b: 'En spiller tæller med, når vedkommende stod som spiller for klubben i den pågældende turnering.' }
    ]);
    await bog.xlsx.writeFile(UD);
}

(async () => {
    const turneringer = KUN === 'hold' ? [] : await individuelt();
    const { pladser, uafgjort } = individuelleRaekker(turneringer);
    const holdPladser = KUN === 'individuelt' ? null : await hold();
    await skrivExcel({ pladser, uafgjort, holdPladser, turneringer });
    console.log(`\nIndividuelle placeringer: ${pladser.length} (ikke afgjort: ${uafgjort.length})${holdPladser ? ` · hold i top 3 i afsluttede puljer: ${holdPladser.length}` : ''}`);
    console.log('Skrevet til ' + UD);
})().catch((e) => { console.error('Udtrækket stoppede: ' + (e && e.message ? e.message : e)); process.exit(1); });
