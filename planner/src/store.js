// Projektstore: projektfilen (design § 6) som rene funktioner. Ingen DOM.
// Persistens (localStorage, JSON-fil) ligger i gem/hent-hjælperne nederst og
// kan bruges fra app.js; alt andet er testbart i Node.
import { planFraTP, minutter, klokkeFraMinutter } from './tp-reader.js';
import { foreslaaForm, byggKampe, seedTilmeldinger, minKampeSamlet, sikreKampe, formTekst } from './form.js';
import { pladsPaaDag, fordelRaekkerPaaDage, FYLDNINGSGRAD, kapacitetPrDag } from './kapacitet.js';
import { lavRegelmodel, minKampMin, pauseForRaekke } from './regelmodel.js';
import { VAEGT_SKABELONER } from './kriterier.js';
import { STANDARD_PAUSE, TIDSVINDUE, STANDARD_REGLER, reglerFor, reglementetsPause } from './regler.js';

export { STANDARD_PAUSE, TIDSVINDUE, STANDARD_REGLER, reglerFor };

export const PROJEKT_VERSION = 4; // hæves, når et gemt projekt skal opgraderes — se OPGRADERINGER
export const GEM_NOEGLE = 'planner.projekt.v1';

const klon = (x) => JSON.parse(JSON.stringify(x));

/** Ændrer én grænse: sti som "maxKampePrDag", "minKampMin.ungdomABCD" eller "tidsvindue.U11.1". */
export function opdaterRegler(projekt, sti, vaerdi) {
    const regler = reglerFor(projekt);
    const dele = sti.split('.');
    let m = regler;
    for (const d of dele.slice(0, -1)) { m[d] = Array.isArray(m[d]) ? [...m[d]] : { ...m[d] }; m = m[d]; }
    m[dele.at(-1)] = vaerdi;
    return { ...projekt, opsaetning: { ...projekt.opsaetning, regler } };
}

/** Sætter alle grænser og pauser tilbage til reglementet. */
export function nulstilRegler(projekt) {
    return { ...projekt, opsaetning: { ...projekt.opsaetning, regler: klon(STANDARD_REGLER), pauseMin: reglementetsPause(projekt.raekker) } };
}

/**
 * Standardrækkefølge inden for en række efter U9/U11-vejledningen ("Det lægger op til denne kamprækkefølge"):
 * U9 og U11: single først, dernæst double og evt. mix. U13 og op: evt. mix først, dernæst double og til sidst single.
 * ('D' er U9's kønsblandede double.)
 */
export const STANDARD_RAEKKEFOELGE = ['MD', 'HD', 'DD', 'D', 'HS', 'DS'];
export const RAEKKEFOELGE_U9_U11 = ['HS', 'DS', 'HD', 'DD', 'D', 'MD'];
export function standardRaekkefoelge(aargang) {
    return [...(aargang === 'U09' || aargang === 'U11' ? RAEKKEFOELGE_U9_U11 : STANDARD_RAEKKEFOELGE)];
}

function senesteSlut(aargange) {
    let slut = '19:00';
    for (const a of aargange) {
        const v = TIDSVINDUE[a] || TIDSVINDUE.SEN;
        if (minutter(v[1]) > minutter(slut)) slut = v[1];
    }
    return slut;
}

/**
 * Bygger et nyt projekt fra en læst TP-model.
 * @param {object} model  fra laesTP()
 * @param {{tagTiderMed: boolean}} valg  "tag tidsplanen med" eller "kun spillere og kampe"
 */
export function nytProjekt(model, valg = { tagTiderMed: false }) {
    return medHalveBanerGaet(byggNytProjekt(model, valg), model);
}

function byggNytProjekt(model, valg) {
    const aargange = new Set(model.raekker.map((r) => r.aargang));
    const slutStandard = senesteSlut(aargange);
    const dage = model.turnering.dage.map((dato) => {
        const g = model.tpGitter.dage.find((d) => d.dato === dato) || {};
        return {
            dato,
            start: g.start || '09:00',
            slut: g.slut || slutStandard,
            baner: g.baner || model.tpGitter.baner.hele || 10,
            spaerret: [],
        };
    });
    const plan = valg.tagTiderMed ? planFraTP(model) : {};

    // Rækkens dage: fra TP's tider hvis de tages med, ellers alle dage (brugeren vælger).
    const kampDage = new Map();
    for (const k of model.kampe) {
        if (!plan[k.id]) continue;
        const kat = model.kategorier.find((x) => x.id === k.kategori);
        if (!kat) continue;
        if (!kampDage.has(kat.raekke)) kampDage.set(kat.raekke, new Set());
        kampDage.get(kat.raekke).add(plan[k.id].dag);
    }
    const alleDage = dage.map((d) => d.dato);
    // Rækker med halve baner (U9) får som standard TP's ekstra-vindue som eget
    // tidsrum og reserverede baner (halve baner / 2, rundet op), så deres kampe
    // ligger samlet på egne baner. Brugeren retter det i fane 1.
    const halve = model.tpGitter.baner?.halve || 0;
    const raekker = model.raekker.map((r) => {
        const rDage = kampDage.has(r.id) ? [...kampDage.get(r.id)].sort() : [...alleDage];
        const harHalvBane = model.kategorier.some((k) => k.raekke === r.id && k.halvBane);
        const ekstra = harHalvBane ? rDage.map((d) => model.tpGitter.dage.find((x) => x.dato === d)?.ekstra).find(Boolean) : null;
        return {
            id: r.id,
            aargang: r.aargang,
            raekke: r.raekke,
            pauseKlasse: r.pauseKlasse,
            dage: rDage,
            dispensationFlereDage: false,
            raekkefoelge: standardRaekkefoelge(r.aargang),
            tidligst: ekstra ? ekstra.fra : null,
            senest: ekstra ? ekstra.til : null,
            // TP's ekstra baner i vinduet er de baner, der deles i halve (Lyngby 2025:
            // 5 af 10 baner kl. 12–16:30); uden vindue gættes ud fra antal halve baner.
            reserveredeBaner: ekstra ? ekstra.baner : (harHalvBane && halve ? Math.ceil(halve / 2) : 0),
            // Hårde regler pr. række som data (rettes i fane 1; null = ingen grænse):
            minKampeSamlet: false, // reglementet stiller minimumskravet pr. kategori (single for sig, double for sig)
            // U9/U11-vejledningen: max 4 (U9) og 6 (U11) timers varighed for afviklingen af singlekampene
            maxHaltidMin: r.aargang === 'U09' ? 240 : r.aargang === 'U11' ? 360 : null,
            ...standardVarighed(r.aargang),
            maxDage: ['B', 'C', 'D'].includes(r.raekke) || (r.aargang === 'U11' && r.raekke === 'A') ? 1 : null, // reglementet: én dag uden dispensation
        };
    });
    const kategorier = model.kategorier.map((k) => ({
        id: k.id, raekke: k.raekke, aargang: k.aargang, kat: k.kat, type: k.type, mix: k.mix,
        form: k.form, halvBane: k.halvBane, tilmelde: k.tilmeldte, runder: k.runder,
        prioritet: 0, // forrang i forslaget: 1 = høj, 0 = normal, -1 = lav
        swissUdenPause: false, // Swiss Ladder: runder lige efter hinanden uden pause imellem
        formValg: 'tp',        // 'tp' = TP's lodtrækning; ellers bygger planneren selv kampene (form.js)
        cupTop: 1,             // pulje + cup: 1 = vinderne, 2 = de to bedste
        swissRunder: 0,        // Swiss Ladder: valgt antal runder (0 = automatisk, skæres ned efter kapacitet)
        swissGrupper: 1,       // Swiss Ladder i grupper: antal grupper (1 = alle i én), hver sin lodtrækning (Jesper 2026-10-12)
    }));

    return {
        version: PROJEKT_VERSION,
        kilde: { ...model.kilde, tagTiderMed: !!valg.tagTiderMed },
        turnering: { navn: model.turnering.navn, hal: model.turnering.hal, dage: alleDage },
        opsaetning: {
            slotMin: model.tpGitter.slotMin || 30,
            // Brugeren har selv valgt kamplængde og pause: "Lav kampprogram" vælger dem så ikke om (Jesper 2026-11-13: "mit
            // valg respekteres ikke" — 30 min blev hver gang til 20). false = planneren vælger ud fra sammenligningen.
            kamplaengdeValgt: false,
            kampVarighed: 'minimum', // 'minimum' = reglementets minimumstid (som TP), 'slot' = et helt slot
            antiSamtidighed: false,  // HS/HD, DS/DD og MD i samme række ikke samtidig — fra som standard (Jesper 2026-09-08: gav rene double-spillere lange huller)
            maxVentetidMin: 90,      // Tjek advarer, når en spiller venter længere end dette mellem egne kampe
            puljerunderSynkront: false, // alle puljers runde 1 før runde 2 … (blødt mål i forslaget)
            formKriterie: 'faerrest', // 'faerrest' bane-slots eller 'flest' kampe pr. spiller (form.js)
            vaegte: { ...VAEGT_SKABELONER.standard.vaegte }, // bløde kriterier (kriterier.js) — tunes i fane 1
            vaegtSkabelon: 'standard',
            regler: klon(STANDARD_REGLER),
            pauseMin: reglementetsPause(model.raekker),
            dage,
        },
        raekker,
        kategorier,
        spillere: model.spillere,
        kampe: model.kampe,
        tpKampe: model.kampe,                    // TP's egne kampe — bruges når en kategori sættes tilbage til "fra TP"
        tilmeldinger: model.tilmeldinger || {},  // tilmeldinger pr. kategori — til at bygge kampe selv (form.js)
        plan,
        vinduer: [],
        kvitteret: [],
        laast: [],
        tpGitter: model.tpGitter,
        bemaerkninger: model.bemaerkninger || [],
    };
}

// ── Halve baner (U9) i TP's baneantal ─────────────────────────

/**
 * U9 spiller på halve baner. Nogle TP-filer har de halve baner med i baneantallet (Lyngby 2026: 10 baner, hvor 5 er delt
 * i halve, står som 15 i TP), andre ikke — og banenavnene er fritekst, så det kan ikke ses sikkert (Jesper 2026-11-13).
 * Planneren gætter derfor og spørger under Turneringen, til brugeren har bekræftet (dag.halveBaner.gaet).
 *
 * Gættet gælder U9-dagen, når TP ikke har et særligt tidsrum med ekstra baner (det klarer rækkens vindue som før):
 * har den flere baner end turneringens andre dage, eller tyder banenavnene på delte baner, er de halve talt med.
 */
function medHalveBanerGaet(projekt, model) {
    const halvKat = new Set(model.kategorier.filter((k) => k.halvBane).map((k) => k.id));
    if (!halvKat.size) return projekt;
    const halvRaekker = projekt.raekker.filter((r) => model.kategorier.some((k) => k.raekke === r.id && k.halvBane));
    if (halvRaekker.some((r) => r.reserveredeBaner > 0)) return projekt; // TP har et tidsrum med ekstra baner (2025)
    const tpBaner = (dato) => model.tpGitter.dage.find((d) => d.dato === dato)?.baner || null;
    // U9-dagen: fra TP's tider, ellers den dag med flest baner
    const tpDage = [...new Set(model.kampe.filter((k) => halvKat.has(k.kategori) && k.tpTid).map((k) => k.tpTid.dag))];
    const kandidater = projekt.opsaetning.dage.filter((d) => tpBaner(d.dato));
    const dag = (tpDage.length === 1 && kandidater.find((d) => d.dato === tpDage[0]))
        || [...kandidater].sort((a, b) => tpBaner(b.dato) - tpBaner(a.dato))[0];
    if (!dag) return projekt;
    const tp = tpBaner(dag.dato);
    const andre = kandidater.filter((d) => d.dato !== dag.dato).map((d) => tpBaner(d.dato));
    const fraAndreDage = andre.length ? Math.max(0, tp - Math.min(...andre)) : 0;
    const fraNavne = model.tpGitter.baner?.delte || 0;
    // Delte baner kan højst være halvdelen af TP's poster (hver delt bane er to poster)
    const delte = Math.min(Math.floor(tp / 2), fraAndreDage || fraNavne);
    // De ekstra baner er på den dag: rækker på halve baner, der kun spiller én dag, lægges der (ellers ville
    // reservationen også tage baner fra de andre rækker på de andre dage)
    let p = projekt;
    if (delte) for (const r of halvRaekker) if (r.maxDage === 1 && r.dage.length > 1 && r.dage.includes(dag.dato)) p = opdaterRaekke(p, r.id, { dage: [dag.dato] });
    return saetHalveBaner(p, dag.dato, delte, { gaet: true, tp });
}

/**
 * Brugerens svar (eller gættet): på dagen er `delte` af TP's baner delt i halve og talt med to gange i TP's antal.
 * delte = 0: TP's antal er hele baner. Dagens baner bliver TP's antal minus de delte, og U9-rækkerne, der spiller den
 * dag, får de delte baner reserveret i deres tidsrum (sat til dagens start + rækkens max varighed, hvis de ikke har et):
 * så ligger U9 samlet på egne baner, og de andre rækker får banerne, når U9 er færdig.
 */
export function saetHalveBaner(projekt, dato, delte, { gaet = false, tp = null } = {}) {
    const dag = projekt.opsaetning.dage.find((d) => d.dato === dato);
    if (!dag) return projekt;
    const tpAntal = tp ?? dag.halveBaner?.tp ?? dag.baner;
    const n = Math.max(0, Math.min(Math.floor(tpAntal / 2), Math.round(Number(delte) || 0)));
    let p = opdaterDag(projekt, dato, { baner: tpAntal - n, halveBaner: { tp: tpAntal, delte: n, gaet } });
    const halvRaekker = new Set(p.kategorier.filter((k) => k.halvBane).map((k) => k.raekke));
    for (const r of p.raekker) {
        if (!halvRaekker.has(r.id) || !r.dage.includes(dato)) continue;
        // Tidsrummet, planneren selv har sat (tidsrumAuto), regnes om; et tidsrum, brugeren har sat, røres ikke.
        // "Nej": ingen egne baner — og planneren fjerner sit eget tidsrum igen
        const auto = r.tidsrumAuto || (!r.tidligst && !r.senest);
        if (!n) { p = opdaterRaekke(p, r.id, { reserveredeBaner: 0, ...(auto ? { tidligst: null, senest: null, tidsrumAuto: false } : {}) }); continue; }
        p = opdaterRaekke(p, r.id, { reserveredeBaner: n, ...(auto ? { tidligst: dag.start, senest: anslaaSenest(p, r, dag, n), tidsrumAuto: true } : {}) });
    }
    return p;
}

/**
 * Hvor længe en række på egne baner skal bruge (Jesper 2026-11-13: U9's 5 baner stod tomme efter U9 var færdig, og
 * U11 D måtte vente på dem). Det største af: bane-slots (halve baner tæller ½) delt på de egne baner med plannerens
 * fyldningsgrad, og den spiller, der har flest kampe (med pause imellem) — plus ét slot luft. Højst rækkens max
 * varighed og dagens slut. Returnerer klokkeslættet for "senest".
 */
export function anslaaSenest(projekt, r, dag, baner) {
    const { slotMin, kampVarighed, pauseMin } = projekt.opsaetning;
    const kategorier = projekt.kategorier.filter((k) => k.raekke === r.id);
    const halv = new Set(kategorier.filter((k) => k.halvBane).map((k) => k.id));
    const kampe = projekt.kampe.filter((k) => kategorier.some((x) => x.id === k.kategori));
    const start = minutter(dag.start);
    // Ingen kampe endnu (ingen lodtrækning): rækkens max varighed
    if (!kampe.length) return klokkeFraMinutter(Math.min(start + (r.maxRaekkeMin || Infinity), minutter(dag.slut)));
    const baneSlots = kampe.reduce((s, k) => s + (halv.has(k.kategori) ? 0.5 : 1), 0);
    const banerSlots = Math.ceil(baneSlots / Math.max(1, baner) / FYLDNINGSGRAD);
    // Kampe pr. spiller: kendte spillere, og i runder uden spillere (Swiss, cup) én kamp pr. runde for hver mulig spiller
    const prSpiller = new Map();
    const set = new Set();
    for (const k of kampe) {
        if (k.spillere.length) { for (const s of k.spillere) prSpiller.set(s, (prSpiller.get(s) || 0) + 1); continue; }
        for (const s of k.muligeSpillere || []) {
            const n = `${k.kategori}|${k.runde}|${s}`;
            if (set.has(n)) continue;
            set.add(n);
            prSpiller.set(s, (prSpiller.get(s) || 0) + 1);
        }
    }
    const flest = Math.max(0, ...prSpiller.values());
    const varighed = kampVarighed === 'slot' ? slotMin : Math.min(slotMin, minKampMin(r.aargang, r.raekke, reglerFor(projekt)));
    const afstand = Math.max(1, Math.ceil((varighed + pauseForRaekke(pauseMin, r.pauseKlasse)) / slotMin));
    const spillerSlots = flest ? 1 + (flest - 1) * afstand : 0;
    const min = (Math.max(banerSlots, spillerSlots) + 1) * slotMin;
    return klokkeFraMinutter(Math.min(start + min, start + (r.maxRaekkeMin || Infinity), minutter(dag.slut)));
}

/**
 * Genindlæser en (nyere) TP-fil i et eksisterende projekt: opsætning og
 * rækker bevares, kampe udskiftes, og planen beholdes for de kampe der stadig
 * findes — eller ryddes, hvis valg.behold er false. Det gælder både TP's kampe og dem,
 * planneren selv har bygget. En tid eller lås følger kun med, når kampen stadig er DEN SAMME (overfoerPlan).
 */

/**
 * Hvad der gør en kamp til "den samme": kategori, fase, runde, gruppe og spillere. Kampe uden kendte spillere
 * (Swiss runde 2+, cupkampe) kendes på deres plads i forløbet: plannerens egne på navnet ("Semifinale: Pulje 1 #1 –
 * Pulje 2 #1", "runde 2, kamp 3"), TP's på id'et.
 */
export const kampSignatur = (k) => [k.kategori, k.fase, k.runde, k.gruppe || '', [...k.spillere].sort().join(','), k.spillere.length ? '' : (k.genereret ? k.navn : k.id)].join('|');

/**
 * Fører tider og låse over fra et sæt kampe til et nyt. Kamp-id'erne følger positionen i lodtrækningen, så efter
 * en ny puljeinddeling, et ændret cupTop eller en ny lodtrækning kan samme id dække en helt anden kamp. Derfor
 * følger tiden KAMPEN (signaturen), ikke id'et: samme kamp under nyt id beholder sin tid, og et gammelt id, der
 * nu dækker en anden kamp, mister den.
 * Returnerer { plan, laast, mistet } — mistet = antal tider, der ikke kunne føres over.
 */
export function overfoerPlan(gamleKampe, nyeKampe, plan = {}, laast = []) {
    const gamle = new Map(); // signatur → gamle id'er med tid (flere, hvis to kampe ikke kan skelnes)
    for (const k of gamleKampe) {
        if (!plan[k.id]) continue;
        const sig = kampSignatur(k);
        if (!gamle.has(sig)) gamle.set(sig, []);
        gamle.get(sig).push(k.id);
    }
    const laastSet = new Set(laast);
    const nyPlan = {}, nyLaast = [];
    // Først kampe, der har beholdt deres id, så resten — så to ens kampe ikke bytter tid uden grund
    for (const k of [...nyeKampe.filter((x) => plan[x.id]), ...nyeKampe.filter((x) => !plan[x.id])]) {
        const ids = gamle.get(kampSignatur(k));
        if (!ids?.length) continue;
        const fra = ids.includes(k.id) ? k.id : ids[0];
        ids.splice(ids.indexOf(fra), 1);
        nyPlan[k.id] = plan[fra];
        if (laastSet.has(fra)) nyLaast.push(k.id);
    }
    return { plan: nyPlan, laast: nyLaast, mistet: Object.keys(plan).length - Object.keys(nyPlan).length };
}

/**
 * Hvordan projektets dage passer til dagene i en genindlæst fil. nyDato: Map(gammel dato → dato i filen) for de dage,
 * der følger med. Har filen lige så mange dage, men ingen af de gamle, er turneringen flyttet: dagene følger med i
 * rækkefølge. Ellers er dage, der ikke er i filen, udgået.
 */
export function datoAendring(projekt, nyeDage) {
    const gamle = projekt.opsaetning.dage.map((d) => d.dato).sort(), nye = [...nyeDage].sort();
    const faelles = gamle.filter((d) => nye.includes(d));
    const flyttet = !faelles.length && gamle.length > 0 && gamle.length === nye.length;
    const nyDato = new Map(flyttet ? gamle.map((d, i) => [d, nye[i]]) : faelles.map((d) => [d, d]));
    return { nyDato, flyttet, udgaaet: gamle.filter((d) => !nyDato.has(d)), nye: nye.filter((d) => !gamle.includes(d)) };
}

export function genindlaes(projekt, model, valg = { behold: true }) {
    const nyt = nytProjekt(model, { tagTiderMed: false });
    const nyeDage = nyt.opsaetning.dage.map((d) => d.dato);
    const { nyDato } = datoAendring(projekt, nyeDage);
    // Tider på en dag, filen ikke længere har, følger med, når turneringen er flyttet — ellers bortfalder de
    const plan = {};
    if (valg.behold) for (const [id, p] of Object.entries(projekt.plan || {})) if (nyDato.has(p.dag)) plan[id] = { ...p, dag: nyDato.get(p.dag) };
    const raekker = nyt.raekker.map((r) => {
        const gammel = projekt.raekker.find((x) => x.id === r.id);
        if (!gammel) return r;
        const dage = gammel.dage.filter((d) => nyDato.has(d)).map((d) => nyDato.get(d)).sort();
        return { ...gammel, dage: dage.length || !gammel.dage.length ? dage : r.dage };
    });
    const kategorier = nyt.kategorier.map((k) => {
        const gammel = projekt.kategorier.find((x) => x.id === k.id);
        if (!gammel) return k;
        // Har den nye fil en lodtrækning for kategorien, er den lavet i TP → tilbage til "fra TP"
        const harTpKampe = model.kampe.some((x) => x.kategori === k.id);
        return { ...k, halvBane: gammel.halvBane, prioritet: gammel.prioritet || 0, swissUdenPause: !!gammel.swissUdenPause, formValg: harTpKampe ? 'tp' : (gammel.formValg || 'tp'), cupTop: gammel.cupTop || 1, swissRunder: gammel.swissRunder || 0, swissGrupper: gammel.swissGrupper || 1, middelvej: !!gammel.middelvej };
    });
    const dage = nyt.opsaetning.dage.map((d) => {
        const gammel = projekt.opsaetning.dage.find((x) => nyDato.get(x.dato) === d.dato);
        if (!gammel) return d;
        const { foerSkoledag, ...resten } = gammel;
        // Er dagen flyttet til en anden ugedag, regnes "før skoledag" forfra
        const sammeUgedag = (Date.parse(gammel.dato) - Date.parse(d.dato)) % (7 * 864e5) === 0;
        return { ...resten, ...(foerSkoledag !== undefined && sammeUgedag ? { foerSkoledag } : {}), dato: d.dato };
    });
    // Kun kampe, der stadig er de samme, beholder tid og lås (genberegnKampe fører dem over fra de gamle kampe)
    return genberegnKampe({
        ...nyt,
        opsaetning: { ...projekt.opsaetning, dage },
        raekker,
        kategorier,
        plan,
        vinduer: projekt.vinduer || [],
        kvitteret: projekt.kvitteret || [],
        laast: projekt.laast || [],
    }, { gamleKampe: projekt.kampe });
}

/** Sætter slotlængden (5-min trin, mindst 5). */
export function saetSlotMin(projekt, slotMin) {
    const v = Math.max(5, Math.round(Number(slotMin) / 5) * 5);
    return { ...projekt, opsaetning: { ...projekt.opsaetning, slotMin: v } };
}

export function opdaterDag(projekt, dato, aendringer) {
    const dage = projekt.opsaetning.dage.map((d) => (d.dato === dato ? { ...d, ...aendringer } : d));
    return { ...projekt, opsaetning: { ...projekt.opsaetning, dage } };
}

export function opdaterRaekke(projekt, raekkeId, aendringer) {
    const raekker = projekt.raekker.map((r) => (r.id === raekkeId ? { ...r, ...aendringer } : r));
    return { ...projekt, raekker };
}

export function opdaterKategori(projekt, kategoriId, aendringer) {
    const kategorier = projekt.kategorier.map((k) => {
        if (k.id !== kategoriId) return k;
        const ny = { ...k, ...aendringer };
        // Kun U9 spiller på halv bane (Jesper 2026-09-09); alle andre altid på hel bane
        if (k.aargang !== 'U09') ny.halvBane = false;
        return ny;
    });
    return { ...projekt, kategorier };
}

/**
 * Opgradering af gemte projekter, ét nummereret trin ad gangen: trin N bringer et projekt fra version N til N + 1.
 * Et nyt trin = et nyt element her + PROJEKT_VERSION hævet med én. Trinene må aldrig ændres, når de først er ude:
 * brugernes gemte projekter er på den version, trinnet efterlod dem i.
 */
const OPGRADERINGER = {
    // Version 1 → 2: tre rettelser, der i version 1 blev styret af løse flag i opsætningen (et projekt kan have fået
    // nogle af dem allerede). Flagene fjernes — fra version 2 er det versionsnummeret, der fortæller, hvad der er gjort.
    1: (p) => {
        const o = p.opsaetning;
        let raekker = p.raekker;
        // Reglementet stiller minimumskravet pr. kategori; "tælles samlet" var slået til i ældre projekter
        if (!o.minKampeSamletV3) raekker = raekker.map((r) => ({ ...r, minKampeSamlet: false }));
        // U9/U11-vejledningen: max 6 timer for U11's singler — sættes, hvor feltet er tomt
        if (!o.singleVarighedV1) raekker = raekker.map((r) => (r.aargang === 'U11' && r.maxHaltidMin == null ? { ...r, maxHaltidMin: 360 } : r));
        // Rækkefølgen kunne ikke rettes i brugerfladen, så en gemt værdi er den gamle standard: erstattes af vejledningens
        if (!o.raekkefoelgeV2) raekker = raekker.map((r) => ({ ...r, raekkefoelge: standardRaekkefoelge(r.aargang) }));
        const { minKampeSamletV2, minKampeSamletV3, singleVarighedV1, raekkefoelgeV2, ...opsaetning } = o;
        return { ...p, opsaetning, raekker };
    },
    // Version 2 → 3: varighed for doublerne (U9 4 t, U11 3 t) og hele U9-rækken (5 t) — Jesper 2026-10-12
    2: (p) => ({ ...p, raekker: p.raekker.map((r) => ({ ...standardVarighed(r.aargang), ...r })) }),
    // Version 3 → 4: tomme baner vejer mere (Jesper 2026-11-13: "de skal starte tidligt") — kun projekter med en
    // skabelons uændrede vægt; en vægt, brugeren selv har sat, bliver stående
    3: (p) => {
        const v = p.opsaetning?.vaegte;
        const gammel = { standard: 0.1, tidligSlut: 0.3 }[p.opsaetning?.vaegtSkabelon];
        if (!v || gammel === undefined || v.tommeBaner !== gammel) return p;
        return { ...p, opsaetning: { ...p.opsaetning, vaegte: { ...v, tommeBaner: VAEGT_SKABELONER[p.opsaetning.vaegtSkabelon].vaegte.tommeBaner } } };
    },
};

/**
 * Varighedsgrænser ud over singlerne (regelmodellens VARIGHEDER). U9-U11-vejledningen: "max. 4 timer i single i U9 –
 * og gerne lidt kortere tid i double … I U11 max. 6 timer i single og det halve i double". Jesper 2026-10-12: doublerne
 * U9 240 og U11 180 min, hårdt; hele U9-rækken (single og double) højst 300 min — hans eget valg, ikke vejledningens.
 */
export function standardVarighed(aargang) {
    return {
        maxDoubleMin: aargang === 'U09' ? 240 : aargang === 'U11' ? 180 : null,
        maxRaekkeMin: aargang === 'U09' ? 300 : null,
    };
}

/** Bringer et gemt projekt (allerede godkendt af validerProjekt) op på den aktuelle version. */
export function opgraderProjekt(projekt) {
    let p = projekt;
    while (p?.opsaetning && p.raekker && p.version < PROJEKT_VERSION && OPGRADERINGER[p.version]) p = { ...OPGRADERINGER[p.version](p), version: p.version + 1 };
    return p;
}

/** Fjerner spillernes fødselsdato og medlemsnummer fra projekter, der er gemt, før planneren holdt op med at læse dem. */
export function udenUnoedigePersondata(projekt) {
    if (!projekt?.spillere || !Object.values(projekt.spillere).some((s) => s && ('foedt' in s || 'memberid' in s))) return projekt;
    const spillere = Object.fromEntries(Object.entries(projekt.spillere).map(([id, s]) => {
        const { foedt, memberid, ...rest } = s || {};
        return [id, rest];
    }));
    return { ...projekt, spillere };
}

/** Bruges, hver gang et gemt projekt åbnes: opgraderer det, fjerner unødige persondata og sikrer, at kun U9-kategorier har halv bane. */
export function normaliserHalvBane(projekt) {
    projekt = udenUnoedigePersondata(opgraderProjekt(projekt));
    if (!projekt?.kategorier?.some((k) => k.halvBane && k.aargang !== 'U09')) return projekt;
    return { ...projekt, kategorier: projekt.kategorier.map((k) => (k.aargang !== 'U09' && k.halvBane ? { ...k, halvBane: false } : k)) };
}

/** Generel ændring af opsætningen (fx kampVarighed). */
export function opdaterOpsaetning(projekt, aendringer) {
    return { ...projekt, opsaetning: { ...projekt.opsaetning, ...aendringer } };
}

export function opdaterPause(projekt, klasse, min) {
    const v = min === null || min === '' ? null : Math.max(0, Number(min) || 0);
    return { ...projekt, opsaetning: { ...projekt.opsaetning, pauseMin: { ...projekt.opsaetning.pauseMin, [klasse]: v } } };
}

/** Kontrollerer at et JSON-objekt ligner en projektfil. Returnerer fejlbesked eller null. */
export function validerProjekt(obj) {
    if (!obj || typeof obj !== 'object') return 'Filen er ikke et planner-projekt.';
    if (!Number.isInteger(obj.version) || obj.version < 1) return 'Filen er ikke et planner-projekt.';
    if (obj.version > PROJEKT_VERSION) return `Projektet er lavet med en nyere udgave af planneren (version ${obj.version}; denne side forstår til og med ${PROJEKT_VERSION}). Genindlæs siden (Ctrl+F5), og prøv igen.`;
    for (const felt of ['turnering', 'opsaetning', 'raekker', 'kategorier', 'spillere', 'kampe', 'plan']) {
        if (!(felt in obj)) return `Projektfilen mangler "${felt}".`;
    }
    if (!Array.isArray(obj.kampe) || !Array.isArray(obj.opsaetning?.dage)) return 'Projektfilen har et uventet format.';
    // Grundig kontrol af de felter, brugerfladen regner med: en defekt (eller håndlavet) fil må hverken
    // kunne vælte siden eller smugle andet end datoer, klokkeslæt og tal ind, hvor de forventes.
    const erObjekt = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const DATO = /^\d{4}-\d{2}-\d{2}$/, KLOKKE = /^([01]\d|2[0-3]):[0-5]\d$/;
    const erKlokke = (x) => typeof x === 'string' && KLOKKE.test(x);
    const erTalEllerTomt = (x) => x === undefined || x === null || (typeof x === 'number' && Number.isFinite(x));
    const fejl = (hvad) => `Projektfilen har et uventet format (${hvad}).`;
    if (!erObjekt(obj.turnering) || !Array.isArray(obj.turnering.dage) || !obj.turnering.dage.every((d) => DATO.test(d))) return fejl('turnering');
    if (obj.kilde !== undefined && !erObjekt(obj.kilde)) return fejl('kilde');
    if (!Number.isFinite(obj.opsaetning.slotMin) || obj.opsaetning.slotMin < 5) return fejl('slotlængde');
    // Tal, der vises i felter og tabeller: grænser, pauser, vægte og opsætningens egne tal
    const erGraense = (x) => erTalEllerTomt(x) || erKlokke(x) || (Array.isArray(x) && x.every(erGraense)) || (erObjekt(x) && Object.entries(x).every(([n, v]) => /^[\w+]+$/.test(n) && erGraense(v)));
    for (const [felt, navn] of [['regler', 'regler'], ['pauseMin', 'pauser'], ['vaegte', 'vægte']]) {
        const v = obj.opsaetning[felt];
        if (v !== undefined && v !== null && !(erObjekt(v) && erGraense(v))) return fejl(navn);
    }
    if (!erTalEllerTomt(obj.opsaetning.maxVentetidMin)) return fejl('ventetid');
    if (obj.tpGitter && (!erTalEllerTomt(obj.tpGitter.advarsler) || !erTalEllerTomt(obj.tpGitter.baner?.hele))) return fejl('TP-gitter');
    for (const d of obj.opsaetning.dage) {
        if (!erObjekt(d) || !DATO.test(d.dato) || !erKlokke(d.start) || !erKlokke(d.slut) || !erTalEllerTomt(d.baner)) return fejl('spilledage');
        if (d.halveBaner !== undefined && (!erObjekt(d.halveBaner) || !Number.isFinite(d.halveBaner.tp) || !Number.isFinite(d.halveBaner.delte))) return fejl('halve baner');
        for (const s of d.spaerret || []) if (!erObjekt(s) || !erKlokke(s.fra) || !erKlokke(s.til) || !erTalEllerTomt(s.baner)) return fejl('spærrede baner');
    }
    if (!Array.isArray(obj.raekker) || !Array.isArray(obj.kategorier) || !erObjekt(obj.spillere) || !erObjekt(obj.plan)) return fejl('rækker, kategorier, spillere eller plan');
    for (const r of obj.raekker) {
        if (!erObjekt(r) || typeof r.id !== 'string' || !Array.isArray(r.dage) || !r.dage.every((d) => DATO.test(d))) return fejl('række');
        if ((r.tidligst && !erKlokke(r.tidligst)) || (r.senest && !erKlokke(r.senest))) return fejl(`tidsrum for ${r.id}`);
        if (r.aargang !== undefined && !/^(U\d{1,2}|SEN\+?|\+\d{1,3})$/.test(r.aargang)) return fejl(`årgang for ${r.id}`);
        if (r.pauseKlasse !== undefined && !['ABCD', 'M', 'E'].includes(r.pauseKlasse)) return fejl(`pauseklasse for ${r.id}`);
        if (!erTalEllerTomt(r.reserveredeBaner) || !erTalEllerTomt(r.maxHaltidMin) || !erTalEllerTomt(r.maxDoubleMin) || !erTalEllerTomt(r.maxRaekkeMin) || !erTalEllerTomt(r.maxDage)) return fejl(`tal for ${r.id}`);
    }
    for (const k of obj.kategorier) {
        if (!erObjekt(k) || typeof k.id !== 'string' || typeof k.raekke !== 'string') return fejl('kategori');
        const f = k.formForslag;
        if (f !== undefined && f !== null && (!erObjekt(f) || !['deltagere', 'kampe', 'baneSlots', 'minKampe', 'maxKampe', 'krav', 'runder'].every((n) => erTalEllerTomt(f[n])))) return fejl(`turneringsform for ${k.id}`);
        if (!erTalEllerTomt(k.tilmelde) || !erTalEllerTomt(k.tilmeldte) || !erTalEllerTomt(k.kampe) || !erTalEllerTomt(k.runder) || !erTalEllerTomt(k.prioritet) || !erTalEllerTomt(k.swissRunder) || !erTalEllerTomt(k.swissGrupper) || !erTalEllerTomt(k.cupTop)) return fejl(`tal for ${k.id}`);
    }
    for (const k of obj.kampe) {
        if (!erObjekt(k) || typeof k.id !== 'string' || typeof k.kategori !== 'string' || !Array.isArray(k.spillere) || !Array.isArray(k.muligeSpillere) || !Array.isArray(k.afhaengerAf) || !erObjekt(k.tpRef)) return fejl('kamp');
    }
    for (const p of Object.values(obj.plan)) if (!erObjekt(p) || !DATO.test(p.dag) || !erKlokke(p.slot)) return fejl('plan');
    if (obj.laast !== undefined && !Array.isArray(obj.laast)) return fejl('låste kampe');
    if (obj.flyttetFra !== undefined && (!erObjekt(obj.flyttetFra) || !Object.values(obj.flyttetFra).every((p) => erObjekt(p) && DATO.test(p.dag) && erKlokke(p.slot)))) return fejl('flyttede kampe');
    return null;
}

// ── Persistens (browser) ──────────────────────────────────────

export function gemLokalt(projekt, storage = globalThis.localStorage) {
    if (!storage) return false;
    try { storage.setItem(GEM_NOEGLE, JSON.stringify(projekt)); storage.setItem(BRUGT_NOEGLE, String(Date.now())); return true; } catch { return false; }
}

/**
 * Projektet indeholder spillernes navne og klubber, så det må ikke ligge i browseren for altid. Det er for gammelt,
 * når der er gået 60 dage, siden planneren sidst blev åbnet med det — og siden turneringens sidste dag, så en
 * turnering, der planlægges i god tid, ikke forsvinder. Projekter gemt før denne regel tæller fra første åbning.
 */
export const BEHOLD_DAGE = 60;
export const BRUGT_NOEGLE = `${GEM_NOEGLE}.brugt`;
const DOEGN = 24 * 60 * 60 * 1000;
export function ryddetForGammelt(storage = globalThis.localStorage, nu = Date.now()) {
    try {
        const raa = storage?.getItem(GEM_NOEGLE);
        if (!raa) return null;
        let t = null;
        try { t = JSON.parse(raa).turnering; } catch { /* kan ikke læses: kun alderen afgør */ }
        const brugt = Number(storage.getItem(BRUGT_NOEGLE)) || nu;
        const dage = Array.isArray(t?.dage) ? t.dage.map((d) => Date.parse(d)).filter(Number.isFinite) : [];
        if (nu - Math.max(brugt, ...dage) <= BEHOLD_DAGE * DOEGN) { storage.setItem(BRUGT_NOEGLE, String(nu)); return null; }
        rydLokalt(storage);
        return { navn: typeof t?.navn === 'string' ? t.navn : '' };
    } catch { return null; }
}

export function hentLokalt(storage = globalThis.localStorage) {
    return hentLokaltMedStatus(storage).projekt;
}

/** Som hentLokalt, men fortæller også HVORFOR et gemt projekt ikke kunne åbnes: { projekt, fejl }. */
export function hentLokaltMedStatus(storage = globalThis.localStorage) {
    if (!storage) return { projekt: null, fejl: null };
    try {
        const raa = storage.getItem(GEM_NOEGLE);
        if (!raa) return { projekt: null, fejl: null };
        const obj = JSON.parse(raa);
        const fejl = validerProjekt(obj);
        return fejl ? { projekt: null, fejl } : { projekt: normaliserHalvBane(obj), fejl: null };
    } catch (err) { return { projekt: null, fejl: `Det gemte projekt kunne ikke læses (${err.message || err}).` }; }
}

/**
 * Lageret for én fane. Alle faner deler det samme gemte projekt, så hver gemning mærkes med fanens id; er mærket skiftet,
 * siden fanen selv sidst læste eller gemte, har en anden fane skrevet, og så overskrives intet, før brugeren har valgt.
 *   gem(projekt) → 'gemt' | 'konflikt' | 'fejl';  ryd() rører ikke en anden fanes projekt;  overtag() → "behold min".
 */
export const FANE_NOEGLE = `${GEM_NOEGLE}.fane`;
export function lavLager(storage = globalThis.localStorage, faneId = Math.random().toString(36).slice(2)) {
    const laes = () => { try { return storage?.getItem(FANE_NOEGLE) ?? null; } catch { return null; } };
    let set = laes(), nr = 0;
    const maerk = () => { nr += 1; const m = `${faneId}:${nr}`; try { storage.setItem(FANE_NOEGLE, m); set = m; } catch { set = laes(); } };
    const konflikt = () => laes() !== set;
    return {
        konflikt,
        gem(projekt) {
            if (konflikt()) return 'konflikt';
            if (!gemLokalt(projekt, storage)) return 'fejl';
            maerk();
            return 'gemt';
        },
        ryd() {
            if (konflikt()) return false;
            rydLokalt(storage);
            maerk();
            return true;
        },
        hent() { set = laes(); return hentLokaltMedStatus(storage); },
        overtag() { set = laes(); },
    };
}

export function rydLokalt(storage = globalThis.localStorage) {
    try { storage?.removeItem(GEM_NOEGLE); storage?.removeItem(BRUGT_NOEGLE); } catch { /* ignorer */ }
}

/** Filnavn til eksport af projektfilen. */
export function projektFilnavn(projekt) {
    const navn = (projekt.turnering.navn || 'turnering').replace(/[^\wæøåÆØÅ -]+/g, '').trim() || 'turnering';
    const dag = projekt.turnering.dage[0] || '';
    return `${navn}${dag ? ' ' + dag : ''}.planner.json`;
}

// ── Planen (fane 2) ───────────────────────────────────────────

/** Lægger en kamp i et slot (eller flytter den). */
export function flytKamp(projekt, kampId, dag, slot) {
    return { ...projekt, plan: { ...projekt.plan, [kampId]: { dag, slot } } };
}

/** Fjerner kampens tid, så den ligger i "ikke placeret". */
export function fjernFraPlan(projekt, kampId) {
    const plan = { ...projekt.plan };
    delete plan[kampId];
    return { ...projekt, plan, laast: (projekt.laast || []).filter((id) => id !== kampId) };
}

/** Rydder alle tider på en dag (låste kampe bliver). */
export function rydDag(projekt, dag) {
    const laast = new Set(projekt.laast || []);
    const plan = {};
    for (const [id, p] of Object.entries(projekt.plan)) if (p.dag !== dag || laast.has(id)) plan[id] = p;
    return { ...projekt, plan };
}

/** Kvitterer en advarsel (noegle fra rules.js), eller fjerner kvitteringen igen. */
export function kvitter(projekt, noegle, vaerdi = true) {
    const set = new Set(projekt.kvitteret || []);
    if (vaerdi) set.add(noegle); else set.delete(noegle);
    return { ...projekt, kvitteret: [...set] };
}

// ── Lås og forslag (fane 2, fase 3) ───────────────────────────

/** Låser eller frigiver en kamp; "Lav forslag" og "Ryd dag" rører ikke låste kampe. */
export function laasKamp(projekt, kampId, vaerdi = true) {
    const set = new Set(projekt.laast || []);
    if (vaerdi && projekt.plan[kampId]) set.add(kampId); else set.delete(kampId);
    let flyttetFra = projekt.flyttetFra;
    if (!vaerdi && flyttetFra?.[kampId]) { flyttetFra = { ...flyttetFra }; delete flyttetFra[kampId]; }
    return { ...projekt, laast: [...set], ...(flyttetFra ? { flyttetFra } : {}) };
}

/**
 * Flyt i hånden: kampen låses, så den beholder tiden, når programmet laves igen. Tiden fra før den første flytning huskes
 * i projektet (flyttetFra) — flyttes kampen tilbage dertil, er den ikke længere låst (Jesper 2026-11-13). Returnerer
 * { projekt, retur } — retur: antal kampe, der kom tilbage på deres plads.
 */
export function flytOgLaas(projekt, ids, dag, slot) {
    const laast = new Set(projekt.laast || []);
    const fra = { ...(projekt.flyttetFra || {}) };
    let p = projekt, retur = 0;
    for (const id of ids) {
        const nu = projekt.plan[id];
        if (!laast.has(id)) { if (nu) fra[id] = { dag: nu.dag, slot: nu.slot }; else delete fra[id]; }
        const tilbage = !!fra[id] && fra[id].dag === dag && fra[id].slot === slot;
        p = flytKamp(p, id, dag, slot);
        if (tilbage) { laast.delete(id); delete fra[id]; retur += 1; } else laast.add(id);
    }
    return { projekt: { ...p, laast: [...laast], flyttetFra: fra }, retur };
}

/** Låser alle kampe op, så "Lav kampprogram", forslag og løseren må flytte dem igen. */
export function laasAlleOp(projekt) {
    return { ...projekt, laast: [], flyttetFra: {} };
}

/** Låser eller frigiver alle placerede kampe i en kategori. */
export function laasKategori(projekt, kategoriId, vaerdi = true) {
    const set = new Set(projekt.laast || []);
    for (const k of projekt.kampe) {
        if (k.kategori !== kategoriId) continue;
        if (vaerdi && projekt.plan[k.id]) set.add(k.id); else set.delete(k.id);
    }
    return { ...projekt, laast: [...set] };
}

/** Lægger et forslag fra scheduler.js ind som planen. */
export function anvendForslag(projekt, forslag) {
    return { ...projekt, plan: { ...forslag.plan } };
}

// ── Turneringsform pr. kategori (form.js) ─────────────────────

/**
 * Genberegner projektets kampe: kategorier med formValg 'tp' bruger TP's
 * kampe (tpKampe); de øvrige får kampe bygget af form.js ud fra
 * tilmeldingerne. Tider og låse følger KAMPEN, ikke id'et (overfoerPlan): bygges kampene om — ny
 * puljeinddeling, ændret cupTop, færre runder — beholder de kampe, der stadig er de samme, deres tid, og
 * resten mister den. valg.gamleKampe: de kampe, planen hører til (standard: projektets nuværende).
 */
export function genberegnKampe(projekt, valg = {}) {
    const tp = projekt.tpKampe || projekt.kampe;
    const regler = reglerFor(projekt);
    const raekkeMap = new Map(projekt.raekker.map((r) => [r.id, r]));
    const kriterie = projekt.opsaetning.formKriterie || 'faerrest';
    const seedetFor = (k) => seedTilmeldinger(projekt.tilmeldinger?.[k.id] || [], projekt.spillere, k.kat);
    const byg = (k, ekstra = {}) => {
        const valg = k.formValg || 'tp';
        if (valg === 'tp') return { kampe: tp.filter((x) => x.kategori === k.id), form: null };
        const seedet = seedetFor(k);
        const form = foreslaaForm(seedet.length, k, raekkeMap.get(k.raekke), regler, { form: valg, cupTop: k.cupTop || 1, kriterie, swissRunder: k.swissRunder || 0, swissGrupper: k.swissGrupper || 1, deltagere: seedet, ...ekstra });
        return { kampe: byggKampe(k, seedet, form), form };
    };
    // Første pas: alle kategorier uden hensyn til kapacitet
    const foerste = new Map(projekt.kategorier.map((k) => [k.id, byg(k)]));
    // Andet pas: automatiske Swiss-kandidater (formValg auto/swiss uden valgt antal runder) får den
    // kapacitet, der er tilbage, når de øvrige kategorier har fyldt. I rækker, hvor minimumskravet tælles
    // samlet (brugerens valg), får singlerne også spillernes sikre kampe i double/mix med.
    //
    // Resultatet må ikke afhænge af, hvilken rækkefølge kategorierne står i: double/mix afgøres først
    // (singlerne bygger på de endelige doubler), og inden for hver gruppe får kandidaterne FØRST hver sin
    // forholdsmæssige andel af pladsen (alle regnet fra samme udgangspunkt), og DEREFTER — i fast orden,
    // størst først — det, de andre ikke brugte.
    //
    // Pladsen afhænger af, hvilke DAGE rækkerne ender på. Dagene fordeles efter det, rækkerne MINDST skal have
    // (den mindste form, der opfylder kravet): det er den del, der skal være plads til. Kriteriet "flest kampe"
    // lader derefter kategorierne vokse inden for deres dag — uden at en stor række kan klemme en lille ud.
    const aktuel = new Map(foerste);
    const autoSwiss = (k) => ['auto', 'swiss'].includes(k.formValg || 'tp') && !(k.swissRunder > 0);
    const samletSingle = (k) => (k.formValg || 'tp') !== 'tp' && k.type === 'single' && minKampeSamlet(raekkeMap.get(k.raekke));
    const kandidater = projekt.kategorier.filter((k) => autoSwiss(k) || samletSingle(k));
    const vaegt = (k) => (k.halvBane ? 0.5 : 1);
    const lastI = (tilstand, k) => tilstand.get(k.id).kampe.length * vaegt(k);
    const raekkeLastI = (tilstand) => {
        const ud = new Map();
        for (const k of projekt.kategorier) ud.set(k.raekke, (ud.get(k.raekke) || 0) + lastI(tilstand, k));
        return ud;
    };
    if (kandidater.length) {
        const mindst = kriterie === 'faerrest' ? foerste : new Map(projekt.kategorier.map((k) => [k.id, byg(k, { kriterie: 'faerrest' })]));
        const kap = lavKapacitetsmodel(projekt, { raekkeLast: raekkeLastI(mindst) });
        const lastUden = (udeladt) => new Map(projekt.kategorier.filter((k) => !udeladt.has(k.id)).map((k) => [k.id, lastI(aktuel, k)]));
        const andreKampeFor = (k) => {
            const ud = new Map();
            for (const k2 of projekt.kategorier) {
                if (k2.id === k.id) continue;
                const r2 = aktuel.get(k2.id);
                for (const [sp, n] of sikreKampe({ ...k2, formForslag: r2.form }, r2.kampe)) ud.set(sp, (ud.get(sp) || 0) + n);
            }
            return ud;
        };
        const bygMed = (k, ledig) => byg(k, { ...(autoSwiss(k) ? { ledigeBaneSlots: ledig } : {}), andreKampe: andreKampeFor(k), samlet: minKampeSamlet(raekkeMap.get(k.raekke)) });
        const fastOrden = (a, b) => lastI(foerste, b) - lastI(foerste, a) || a.id.localeCompare(b.id);
        const resten = (k) => aktuel.set(k.id, bygMed(k, kap.ledig(k, lastUden(new Set([k.id])))));
        const grupper = [kandidater.filter((k) => k.type !== 'single').sort(fastOrden), kandidater.filter((k) => k.type === 'single').sort(fastOrden)];
        for (const gruppe of grupper) {
            // 1) Forholdsmæssig andel: pladsen efter alle ikke-kandidater deles efter behov
            const auto = gruppe.filter(autoSwiss);
            const autoIds = new Set(auto.map((k) => k.id));
            const andel = new Map();
            for (const k of auto) {
                const ialt = kap.ledig(k, lastUden(autoIds));
                const delere = auto.filter((j) => j.id === k.id || (delerKapacitet(projekt, k, j) && kap.sammeDage(k, j)));
                const behov = delere.reduce((sum, j) => sum + lastI(foerste, j), 0);
                andel.set(k.id, behov ? (ialt * lastI(foerste, k)) / behov : ialt);
            }
            const delt = new Map(auto.map((k) => [k.id, bygMed(k, andel.get(k.id))]));
            for (const [id, res] of delt) aktuel.set(id, res);
            // 2) Det, de andre ikke brugte: først i lige store bidder (så den største ikke tager det hele),
            //    til sidst resten — i fast orden
            for (let omgang = 0; omgang < 4; omgang += 1) {
                let aendret = false;
                for (const k of auto) {
                    const nu = lastI(aktuel, k);
                    const tilOvers = kap.ledig(k, lastUden(new Set([k.id]))) - nu;
                    if (tilOvers <= 0) continue;
                    const delere = auto.filter((j) => j.id === k.id || (delerKapacitet(projekt, k, j) && kap.sammeDage(k, j))).length;
                    const ny = bygMed(k, nu + tilOvers / delere);
                    if (ny.kampe.length * vaegt(k) > nu) { aktuel.set(k.id, ny); aendret = true; }
                }
                if (!aendret) break;
            }
            gruppe.forEach(resten);
        }
        // 3) Til sidst én gang til for alle: double/mix blev vurderet, før singlerne var skåret til, så deres
        //    "der er ikke plads" kan være forældet — og der kan være plads til overs.
        grupper.flat().forEach(resten);
    }
    // Middelvejen for U9/U11 (Jesper 2026-10-12): ikke flest mulige kampe, men midt i vejledningens "4 – 6 singlekampe og
    // 2 – 5 doublekampe" — og KUN når der er god plads på dagen. Ovenfor er alle bygget til minimum; kategorier, hvor
    // "Lav kampprogram" har set, at programmet stadig går op med middelvejen (kategori.middelvej), løftes her — én ad
    // gangen, størst først — og løftet beholdes kun, hvis rækkens dage stadig højst er fyldt GOD_PLADS af de lovlige
    // bane-slots (så en senere ændring af hallen falder tilbage til minimum).
    const middel = projekt.kategorier.filter((k) => k.middelvej === true && ['auto', 'swiss'].includes(k.formValg || 'tp') && !(k.swissRunder > 0) && ['U09', 'U11'].includes(raekkeMap.get(k.raekke)?.aargang));
    if (middel.length) {
        const udnyttelse = (raekke) => {
            const p = { ...projekt, kampe: projekt.kategorier.flatMap((k) => aktuel.get(k.id).kampe), plan: {} };
            return Math.max(0, ...kapacitetPrDag(p).dage.filter((d) => (raekke.dage || []).includes(d.dato)).map((d) => d.udnyttelse));
        };
        const vaegt1 = (k) => (k.halvBane ? 0.5 : 1);
        const orden = [...middel].sort((a, b) => aktuel.get(b.id).kampe.length * vaegt1(b) - aktuel.get(a.id).kampe.length * vaegt1(a) || a.id.localeCompare(b.id));
        for (const k of orden) {
            const nu = aktuel.get(k.id);
            const r = raekkeMap.get(k.raekke);
            const samlet = minKampeSamlet(r);
            const andreKampe = new Map();
            if (samlet) for (const k2 of projekt.kategorier) if (k2.id !== k.id) for (const [sp, n] of sikreKampe({ ...k2, formForslag: aktuel.get(k2.id).form }, aktuel.get(k2.id).kampe)) andreKampe.set(sp, (andreKampe.get(sp) || 0) + n);
            const op = byg(k, { middelvej: true, ...(samlet ? { samlet, andreKampe } : {}) });
            if (!op.form || op.kampe.length <= nu.kampe.length) continue;
            aktuel.set(k.id, op);
            if (udnyttelse(r) > GOD_PLADS) aktuel.set(k.id, nu);
        }
    }
    const kampe = [];
    const kategorier = projekt.kategorier.map((k) => {
        const res = aktuel.get(k.id);
        kampe.push(...res.kampe);
        return { ...k, formForslag: res.form };
    });
    const ids = new Set(kampe.map((k) => k.id));
    const { plan, laast } = overfoerPlan(valg.gamleKampe || projekt.kampe, kampe, projekt.plan || {}, projekt.laast || []);
    return medAutoTidsrum({
        ...projekt,
        kategorier,
        kampe,
        plan,
        laast,
        sidsteForslag: projekt.sidsteForslag ? { ikkePlaceret: (projekt.sidsteForslag.ikkePlaceret || []).filter((x) => ids.has(x.id)) } : projekt.sidsteForslag,
    });
}

/**
 * Tidsrum, planneren selv har sat for en række på egne baner (tidsrumAuto), regnes om, når kampene er bygget — så det
 * følger kamplængde, pause og form (anslaaSenest). Rækker med ét spilledag; ellers bliver tidsrummet stående.
 */
function medAutoTidsrum(projekt) {
    if (!projekt.raekker.some((r) => r.tidsrumAuto && r.reserveredeBaner > 0)) return projekt;
    const raekker = projekt.raekker.map((r) => {
        if (!r.tidsrumAuto || !(r.reserveredeBaner > 0) || r.dage.length !== 1) return r;
        const dag = projekt.opsaetning.dage.find((d) => d.dato === r.dage[0]);
        if (!dag) return r;
        const senest = anslaaSenest(projekt, r, dag, r.reserveredeBaner);
        return senest === r.senest && r.tidligst === dag.start ? r : { ...r, tidligst: dag.start, senest };
    });
    return { ...projekt, raekker };
}

/** Middelvejen for U9/U11 tages kun, når rækkens dage højst er så fyldt (andel af de lovlige bane-slots). */
export const GOD_PLADS = 0.7;

/**
 * Efter en ændring af opsætningen (dage, baner, tidsrum, rækkens dage, regler, slotlængde, halv bane): det
 * automatiske formvalg afhænger af pladsen og af reglerne, så kampene bygges på ny — ellers viser fane 1 en
 * form, der er valgt til en hal, der ikke længere findes. Tiderne følger kampene (overfoerPlan).
 * Returnerer { projekt, aendringer: [{ kategori, fra, til }], mistedeTider } så brugeren kan få at vide, hvad der skete.
 */
export function genberegnEfterOpsaetning(foer, nyt) {
    const projekt = genberegnKampe(nyt);
    const gammel = new Map((foer?.kategorier || []).map((k) => [k.id, k.formForslag]));
    const noegle = (f) => (f ? [f.form, f.runder || 0, (f.puljer || []).join(','), f.kampe].join('|') : '');
    const aendringer = projekt.kategorier
        .filter((k) => (k.formValg || 'tp') !== 'tp' && gammel.has(k.id) && noegle(gammel.get(k.id)) !== noegle(k.formForslag))
        .map((k) => ({ kategori: k.id, fra: formTekst(gammel.get(k.id)), til: formTekst(k.formForslag) }));
    const medTid = (p) => Object.keys(p?.plan || {}).length;
    return { projekt, aendringer, mistedeTider: Math.max(0, medTid(nyt) - medTid(projekt)) };
}

/** Sætter turneringsform (og evt. cupTop) for en kategori og genberegner kampene. */
export function saetForm(projekt, kategoriId, aendringer) {
    return genberegnKampe(opdaterKategori(projekt, kategoriId, aendringer));
}

/** Kriterie for automatisk form: 'faerrest' bane-slots eller 'flest' kampe. */
export function opdaterFormKriterie(projekt, kriterie) {
    return genberegnKampe(opdaterOpsaetning(projekt, { formKriterie: kriterie }));
}

// ── Kapacitet til automatisk turneringsform ───────────────────

/**
 * Kapacitet til det automatiske formvalg — bygget på den fælles pladsberegning (kapacitet.js: pladsPaaDag),
 * så formvalget ser samme hal som planlæggeren: kun de slots, hvor rækken må spille (årgangens tidsvindue
 * og rækkens eget tidsrum), rækkens egne baner, hvis den har reserverede, og kun de DAGE, rækken ender på:
 * rækker med max dage fordeles med planlæggerens egen dagfordeling (fordelRaekkerPaaDage), så en række med
 * max 1 dag og to mulige dage får én dags plads — ikke begge lagt sammen.
 *
 * raekkeLast: Map(raekkeId → bane-slots) til dagfordelingen (standard: projektets nuværende kampe).
 * ledig(kategori, andreLast): bane-slots til kategorien, når de andre kategoriers last (Map katId → bane-slots)
 * er trukket fra DAG FOR DAG: en anden række belaster kun de dage, den selv spiller (ligeligt fordelt), og kun
 * med den del af sin plads, der overlapper denne rækkes vindue.
 */
export function lavKapacitetsmodel(projekt, { raekkeLast = null, M = lavRegelmodel(projekt) } = {}) {
    const katMap = new Map(projekt.kategorier.map((k) => [k.id, k]));
    const raekkeMap = new Map(projekt.raekker.map((r) => [r.id, r]));
    let last = raekkeLast;
    if (!last) {
        last = new Map();
        for (const k of projekt.kampe) { const kt = katMap.get(k.kategori); if (kt) last.set(kt.raekke, (last.get(kt.raekke) || 0) + (kt.halvBane ? 0.5 : 1)); }
    }
    const dagValg = fordelRaekkerPaaDage(M, projekt, { last });
    const dageFor = (r) => (r.dage || []).filter((d) => !dagValg.has(r.id) || dagValg.get(r.id).has(d)).map((d) => M.dagMap.get(d)).filter(Boolean);
    const husk = new Map();
    const plads = (r, dag, vindueRaekke = null) => {
        const n = `${r.id}|${dag.dato}|${vindueRaekke?.id || ''}`;
        if (!husk.has(n)) husk.set(n, pladsPaaDag(M, r, dag, projekt.raekker, vindueRaekke ? { vindue: M.raekkeVindue(vindueRaekke, dag) } : {}));
        return husk.get(n);
    };
    const ledig = (kategori, andreLast = new Map()) => {
        const r = raekkeMap.get(kategori.raekke);
        if (!r) return 0;
        const rDage = dageFor(r);
        const egne = r.reserveredeBaner > 0;
        const prDag = rDage.map((dag) => {
            let andre = 0;
            for (const [id, l2] of andreLast) {
                const k2 = katMap.get(id);
                if (!l2 || !k2 || id === kategori.id || !delerKapacitet(projekt, kategori, k2)) continue;
                if (k2.raekke === r.id) { andre += l2 / rDage.length; continue; }
                const r2 = raekkeMap.get(k2.raekke), d2 = dageFor(r2);
                if (!d2.includes(dag)) continue;
                const hele = plads(r2, dag).faelles;
                if (hele) andre += (l2 / d2.length) * (plads(r2, dag, r).faelles / hele);
            }
            const p = plads(r, dag);
            return Math.max(0, FYLDNINGSGRAD * (egne ? p.egne : p.faelles) - andre);
        });
        return prDag.reduce((sum, x) => sum + x, 0);
    };
    /** Ender de to kategoriers rækker på mindst én fælles dag? */
    const sammeDage = (a, b) => { const ra = raekkeMap.get(a.raekke), rb = raekkeMap.get(b.raekke); return !!ra && !!rb && dageFor(ra).some((d) => dageFor(rb).includes(d)); };
    return { ledig, sammeDage, dagValg };
}

/** Bane-slots til rådighed for en kategori, før andre kategorier er trukket fra (se lavKapacitetsmodel). */
export function kapacitetTilKategori(projekt, kategori) {
    return lavKapacitetsmodel(projekt).ledig(kategori);
}

/** Deler to kategorier baner? Samme række: ja. Ellers kun hvis ingen af rækkerne har reservation, og de har fælles dage. */
export function delerKapacitet(projekt, a, b) {
    if (a.raekke === b.raekke) return true;
    const ra = projekt.raekker.find((x) => x.id === a.raekke), rb = projekt.raekker.find((x) => x.id === b.raekke);
    if (!ra || !rb) return false;
    if (ra.reserveredeBaner > 0 || rb.reserveredeBaner > 0) return false;
    return (ra.dage || []).some((d) => (rb.dage || []).includes(d));
}

// ── Vægte for de bløde kriterier (kriterier.js) ───────────────

/** Ændrer én vægt; skabelonen markeres som "egen". */
export function opdaterVaegt(projekt, kriterieId, vaerdi) {
    const v = Math.max(0, Number(vaerdi) || 0);
    return opdaterOpsaetning(projekt, { vaegte: { ...VAEGT_SKABELONER.standard.vaegte, ...(projekt.opsaetning.vaegte || {}), [kriterieId]: v }, vaegtSkabelon: 'egen' });
}

/** Vælger en navngiven skabelon med vægte. */
export function saetVaegtSkabelon(projekt, navn) {
    const s = VAEGT_SKABELONER[navn];
    if (!s) return projekt;
    return opdaterOpsaetning(projekt, { vaegte: { ...s.vaegte }, vaegtSkabelon: navn });
}
