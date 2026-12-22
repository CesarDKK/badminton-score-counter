// planner.badmintonapp.dk — indgang. Holder projektet i hukommelsen, gemmer det
// i localStorage ved hver ændring, kører reglerne og tegner den aktive fane.
import { laesTP, tabellerFraMDB } from './tp-reader.js';
import * as store from './store.js';
import { tjekPlan } from './rules.js';
import { lavForslag, lavAlternativer, bedoemPlan, loesningsforslag } from './scheduler.js';
import { optimer, stopLoeser, stopVedLukning, nytJobId, diagnoseTekst, aendretUnderOptimering, flettetPlan, planFraSvar, brudTekster } from './solver-klient.js';
import { vurderLoeserPlan, visPlanMedFaerrestBrud, vurderProeve } from './loeser-svar.js';
import { scorePlan } from './kriterier.js';
import { alleNedskaeringer, anvendNedskaering, kapacitetsRegnskab, swissKandidater } from './nedskaering.js';
import { sammenlignKamplaengder, erUdenPause } from './kamplaengde.js';
import { lavKampprogram as byggKampprogram, lavBeslutninger, anvendAendring, panelGaelder } from './kampprogram.js';
import { kompromiser, udenKompromiser, variantValg } from './kompromis.js';
import { reglementetsPause, INGEN_PAUSE, regelsaetTekst } from './regler.js';
import { renderOpsaetning, renderFil } from './ui/opsaetning.js';
import { renderPlan } from './ui/plan.js';
import { renderListe } from './ui/liste.js';
import { esc, datoTekst } from './ui/dom.js';

const lager = store.lavLager();
// Et projekt med spillernavne, der ikke har været brugt i 60 dage, ryddes, før det åbnes (store.js)
const ryddet = store.ryddetForGammelt();
const gemtVedStart = lager.hent();
let projekt = gemtVedStart.projekt;
let gemt = true; // blev seneste ændring gemt i browseren?
let tjek = null;
let besked = { tekst: '', fejl: false };
// UI-tilstand der ikke gemmes: aktiv fane, valgt dag, filter, søgning, valgt kamp, fremhævede kampe
// kamplaengde: { projekt, resultat } fra "Sammenlign kamplængder" — vises kun for det projekt, den er regnet på
// kampprogram: { projekt, foer, valg, beslutninger, udfoert, beholdt } fra "Lav kampprogram" — vises for det projekt,
// det blev lavet til (ændrer brugeren noget bagefter, forsvinder panelet); arbejder: tekst, mens der regnes
// visning: 'gitter' eller 'problemer' i trin 3 (Program); fortryd: { projekt, efter, tekst } — den sidste ændring, der kan fortrydes
const tilstand = { fane: 'fil', dag: null, filter: '', soeg: '', valgtKamp: null, valgtIds: null, fremhaev: [], kamplaengde: null, kampprogram: null, arbejder: null, visning: 'gitter', fortryd: null };

const faneKnapper = document.querySelectorAll('.fane');
// Trinene: 1 Fil · 2 Turneringen (opsaetning) · 3 Program (plan + Tjek) · 4 Til TP (liste)
const sektioner = {
    fil: document.getElementById('fane-fil'),
    opsaetning: document.getElementById('fane-opsaetning'),
    plan: document.getElementById('fane-plan'),
    liste: document.getElementById('fane-liste'),
};
const navStatus = document.getElementById('navStatus');
const dialog = document.getElementById('importValg');
// Hvilket regelsæt planneren følger (regler.js: REGELSAET) — detaljerne står under "Reglementets grænser"
const regelsaetLinje = document.getElementById('regelsaet');
if (regelsaetLinje) regelsaetLinje.textContent = `Reglerne følger ${regelsaetTekst()}. Udgaverne står under Turneringen › Avanceret › Reglementets grænser.`;

// ── Faner ─────────────────────────────────────────────────────

for (const knap of faneKnapper) {
    knap.addEventListener('click', () => vaelgFane(knap.dataset.fane));
}

function vaelgFane(navn) {
    tilstand.fane = navn;
    for (const knap of faneKnapper) {
        const aktiv = knap.dataset.fane === navn;
        knap.classList.toggle('er-aktiv', aktiv);
        knap.setAttribute('aria-selected', String(aktiv));
    }
    for (const [n, sektion] of Object.entries(sektioner)) sektion.hidden = n !== navn;
    render();
}

// ── Tilstand ──────────────────────────────────────────────────

function saet(nyt) {
    const forrige = projekt;
    projekt = nyt;
    // Tegn først, gem bagefter: et projekt, der ikke kan vises, må aldrig blive gemt — ellers starter
    // siden tom næste gang og kan kun reddes ved at rydde browserdata.
    try { render(); } catch (err) {
        console.error(err);
        projekt = forrige;
        try { render(); } catch { /* vis i det mindste beskeden */ }
        visBesked(`Projektet kunne ikke vises (${err.message || err}). Ændringen er ikke gemt.`, true);
        return;
    }
    if (projekt) gemt = lager.gem(projekt) === 'gemt'; else { lager.ryd(); gemt = true; }
    visKonflikt();
    visStatus();
}

// ── Samme projekt i to faner ──────────────────────────────────
// Fanerne deler det gemte projekt. Har en anden fane gemt, overskriver denne intet, før brugeren har valgt (store.lavLager).
const konfliktLinje = document.getElementById('faneKonflikt');
function visKonflikt() { konfliktLinje.hidden = !projekt || !lager.konflikt(); }
window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== store.FANE_NOEGLE) return;
    if (projekt && lager.konflikt()) gemt = false;
    visKonflikt();
    visStatus();
});
konfliktLinje.addEventListener('click', (e) => {
    const valg = e.target.closest('[data-konflikt]')?.dataset.konflikt;
    if (!valg) return;
    if (valg === 'behold') {
        lager.overtag();
        saet(projekt);
        return;
    }
    if (tilstand.optimerer || tilstand.arbejder) { visBesked('Vent, til planneren er færdig med at regne, før du henter den anden fanes udgave.', true); return; }
    const andet = lager.hent();
    tilstand.kampprogram = null;
    tilstand.fortryd = null;
    tilstand.forslag = null;
    tilstand.alternativer = null;
    tilstand.nedskaering = null;
    projekt = andet.projekt;
    gemt = true;
    besked = { tekst: andet.fejl || (projekt ? 'Projektet er hentet fra den anden fane.' : 'Projektet er ryddet i den anden fane.'), fejl: !!andet.fejl };
    visKonflikt();
    if (projekt) render(); else vaelgFane('fil');
});

/**
 * En ændring under Turneringen, der kan koste tider: siger, hvor mange kampe der mistede deres, og kan fortrydes.
 * hvad: "U11 B HS er skiftet til Swiss Ladder"
 */
function saetMedFortryd(nyt, hvad) {
    const foer = projekt;
    const medTid = (p) => Object.keys(p.plan).length;
    const mistet = Math.max(0, medTid(foer) - medTid(nyt));
    saet(nyt);
    if (projekt !== nyt) return;
    const tekst = `${hvad}.${mistet ? ` ${mistet} ${mistet === 1 ? 'kamp' : 'kampe'} mistede ${mistet === 1 ? 'sin' : 'deres'} tid, fordi kampene er bygget om.` : ''}`;
    tilstand.fortryd = { projekt: foer, efter: projekt, tekst };
    visFortryd();
}

// Linjen nederst på Turneringen; på Program vises den samme fortryd i statuslinjen (ui/plan.js)
const fortrydLinje = document.getElementById('fortrydLinje');
function visFortryd() {
    const f = tilstand.fortryd;
    const vis = tilstand.fane === 'opsaetning' && !!f && f.efter === projekt;
    fortrydLinje.hidden = !vis;
    if (vis) fortrydLinje.querySelector('[data-tekst]').textContent = f.tekst;
}
fortrydLinje.addEventListener('click', (e) => {
    if (e.target.closest('[data-luk]')) { tilstand.fortryd = null; visFortryd(); }
    else if (e.target.closest('[data-fortryd]')) planHandlers.fortryd();
});

/** Ændringer af opsætningen bygger kampene på ny (formvalget afhænger af plads og regler) — og fortæller, hvis en form skiftede. */
function saetOpsaetning(nyt) {
    const r = store.genberegnEfterOpsaetning(projekt, nyt);
    if (r.mistedeTider) saetMedFortryd(r.projekt, 'Opsætningen er ændret'); else saet(r.projekt);
    if (!r.aendringer.length) return;
    const tider = r.mistedeTider ? ` ${r.mistedeTider} ${r.mistedeTider === 1 ? 'kamp' : 'kampe'} mistede deres tid, fordi de ikke længere findes.` : '';
    visBesked(`Ændringen gav en ny automatisk form for ${r.aendringer.map((a) => a.kategori).join(', ')}.${tider} Opskriften til lodtrækningen i TP står under trin 4 (Til TP).`);
}

function visBesked(tekst, fejl = false) {
    besked = { tekst, fejl };
    // Beskedfeltet findes i trin 1 og trin 2 — det synlige trin viser beskeden
    for (const el of document.querySelectorAll('[data-besked]')) { el.textContent = tekst; el.classList.toggle('fejl', fejl); }
}

function render() {
    tjek = projekt ? tjekPlan(projekt) : null;
    if (projekt && !projekt.opsaetning.dage.some((d) => d.dato === tilstand.dag)) tilstand.dag = projekt.opsaetning.dage[0]?.dato || null;
    if (tilstand.fane === 'opsaetning') {
        const sammenligning = tilstand.kamplaengde?.projekt === projekt ? tilstand.kamplaengde.resultat : null;
        renderOpsaetning(sektioner.opsaetning, projekt, handlers, { sammenligning, tjek });
        visBesked(besked.tekst, besked.fejl);
    } else if (tilstand.fane === 'plan') {
        renderPlan(sektioner.plan, projekt, tjek, tilstand, planHandlers);
        tilstand.fremhaev = [];
    } else if (tilstand.fane === 'fil') {
        renderFil(sektioner.fil, projekt, handlers);
        visBesked(besked.tekst, besked.fejl);
    } else if (tilstand.fane === 'liste') {
        // Ser brugeren listen, mens løseren regner, må dens forbedring ikke skifte tiderne ud under indtastningen
        // (gennemgangen 2026-10-11, U1) — den bliver et tilbud i stedet
        if (tilstand.optimerer) tilstand.listeSetUnderLoeser = true;
        renderListe(sektioner.liste, projekt, { gemProjekt: () => handlers.gemProjekt(), visKampe: (ids) => tjekHandlers.visKampe(ids, null) }, tjek?.antal.fejl || 0, { loeserRegner: !!tilstand.optimerer });
    }
    // Mærket på "Program": fejl i planen (rødt), ellers kampe uden tid
    const maerke = document.querySelector('[data-program-maerke]');
    if (maerke) {
        const udenTid = projekt ? projekt.kampe.length - Object.keys(projekt.plan).length : 0;
        maerke.textContent = !projekt ? '' : tilstand.optimerer ? 'løseren regner …' : tjek.antal.fejl ? `${tjek.antal.fejl} fejl` : udenTid && udenTid < projekt.kampe.length ? `${udenTid} uden tid` : '';
        maerke.classList.toggle('er-fejl', !!projekt && !tilstand.optimerer && tjek.antal.fejl > 0);
        maerke.classList.toggle('er-regner', !!projekt && !!tilstand.optimerer);
    }
    visFortryd();
    visStatus();
}

function visStatus() {
    navStatus.textContent = projekt
        ? `${projekt.turnering.navn || 'Turnering'} · ${projekt.kampe.length} kampe · ${tjek.antal.fejl} fejl, ${tjek.antal.advarsel} advarsler · ${gemt ? 'gemt i browseren' : 'IKKE gemt i browseren — hent projektfilen under trin 1 (Fil)'}`
        : 'Intet projekt åbnet';
    navStatus.classList.toggle('er-ikke-gemt', !!projekt && !gemt);
}

// ── Import-valg (design § 6) ──────────────────────────────────

function spoerg(titel, tekst, valg) {
    return new Promise((resolve) => {
        document.getElementById('importTitel').textContent = titel;
        document.getElementById('importTekst').textContent = tekst;
        const knapper = document.getElementById('importKnapper');
        knapper.innerHTML = valg.map((v, i) => `
            <button type="button" class="knap ${i ? 'knap--sekundaer' : ''}" data-valg="${i}">${esc(v.tekst)}${v.under ? `<small>${esc(v.under)}</small>` : ''}</button>`).join('')
            + '<button type="button" class="knap knap--sekundaer" data-valg="-1">Annullér</button>';
        const luk = (i) => { dialog.close(); resolve(i >= 0 ? valg[i].vaerdi : null); };
        knapper.onclick = (e) => { const b = e.target.closest('[data-valg]'); if (b) luk(Number(b.dataset.valg)); };
        dialog.oncancel = (e) => { e.preventDefault(); luk(-1); };
        dialog.showModal();
    });
}

async function vaelgImport(model) {
    const harTider = model.tpGitter.harTider;
    if (!projekt) {
        if (!harTider) return { handling: 'nyt', tagTiderMed: false };
        return spoerg('Tidsplanen i filen',
            'Filen indeholder allerede tider på kampene. Skal de med ind i planneren?', [
                { tekst: 'Tag tidsplanen med', under: 'Kampene lægges i gitteret, hvor TP har dem, og planneren viser konflikter i den eksisterende plan.', vaerdi: { handling: 'nyt', tagTiderMed: true } },
                { tekst: 'Kun spillere, rækker og kampe', under: 'Gitteret er tomt, så du kan lave en helt ny tidsplan uden at skele til den gamle.', vaerdi: { handling: 'nyt', tagTiderMed: false } },
            ]);
    }
    const valg = [
        { tekst: 'Genindlæs i det åbne projekt', under: 'Opsætning, dage og rækker bevares. Tider beholdes på de kampe, der stadig findes i filen.', vaerdi: { handling: 'genindlaes', behold: true } },
        { tekst: 'Genindlæs og ryd alle tider', under: 'Opsætning bevares, men gitteret tømmes.', vaerdi: { handling: 'genindlaes', behold: false } },
    ];
    if (harTider) valg.push({ tekst: 'Nyt projekt med TP’s tidsplan', under: 'Det åbne projekt erstattes.', vaerdi: { handling: 'nyt', tagTiderMed: true } });
    valg.push({ tekst: 'Nyt projekt med tomt gitter', under: 'Det åbne projekt erstattes.', vaerdi: { handling: 'nyt', tagTiderMed: false } });
    return spoerg('Der er allerede et projekt åbent', `Hvad skal der ske med "${projekt.turnering.navn || 'det åbne projekt'}"?`, valg);
}

/** Siger til, når filen har andre dage end projektet: er turneringen flyttet, eller er der dage, der er udgået eller nye? */
function datoTekstVedGenindlaes(foer, nyt, behold) {
    const { flyttet, udgaaet, nye } = store.datoAendring(foer, nyt.opsaetning.dage.map((d) => d.dato));
    const liste = (dage) => dage.map((d) => datoTekst(d, { kort: true })).join(' og ');
    if (flyttet) return ` Turneringen er flyttet til ${liste(nyt.opsaetning.dage.map((d) => d.dato))} — dagenes opsætning${behold ? ' og tiderne' : ''} er flyttet med. Tjek "Før skoledag/hverdag".`;
    return `${udgaaet.length ? ` ${liste(udgaaet)} er ikke længere med i filen${behold ? ', så kampene den dag har ingen tid' : ''}.` : ''}${nye.length ? ` Ny dag: ${liste(nye)} — vælg, hvilke rækker der må spille den.` : ''}`;
}

// ── Handlinger: fane 1 ────────────────────────────────────────

const handlers = {
    async aabnTP(fil) {
        try {
            if (!window.MDBReader || !window.TPBuffer) throw new Error('tp-bundle.js er ikke indlæst.');
            visBesked(`Læser ${fil.name} …`);
            const buf = await fil.arrayBuffer();
            const t0 = performance.now();
            const reader = new window.MDBReader(window.TPBuffer.from(new Uint8Array(buf)));
            const model = laesTP(tabellerFraMDB(reader), { filnavn: fil.name });
            const ms = Math.round(performance.now() - t0);
            if (!model.kampe.length) {
                visBesked(`${fil.name} indeholder ingen kampe. Er lodtrækningen lavet i TP?`, true);
                return;
            }
            const valg = await vaelgImport(model);
            if (!valg) { visBesked('Indlæsning annulleret.'); return; }
            const nyt = valg.handling === 'genindlaes'
                ? store.genindlaes(projekt, model, { behold: valg.behold })
                : store.nytProjekt(model, { tagTiderMed: valg.tagTiderMed });
            besked = { tekst: `${fil.name} læst på ${ms} ms: ${model.kampe.length} kampe i ${model.kategorier.length} kategorier.${valg.handling === 'genindlaes' ? datoTekstVedGenindlaes(projekt, nyt, valg.behold) : ''}`, fejl: false };
            tilstand.kampprogram = null;
            tilstand.fortryd = null;
            saet(nyt);
            vaelgFane('opsaetning');
        } catch (err) {
            console.error(err);
            visBesked(`Kunne ikke læse ${fil.name}: ${err.message || err}. Er det en .TP-fil fra Tournament Planner?`, true);
        }
    },

    async aabnProjekt(fil) {
        try {
            const obj = JSON.parse(await fil.text());
            const fejl = store.validerProjekt(obj);
            if (fejl) { visBesked(fejl, true); return; }
            if (projekt && !window.confirm(`Erstat det åbne projekt "${projekt.turnering.navn}" med ${fil.name}?`)) return;
            besked = { tekst: `${fil.name} åbnet.`, fejl: false };
            tilstand.kampprogram = null;
            tilstand.fortryd = null;
            saet(store.normaliserHalvBane(obj));
            vaelgFane(Object.keys(projekt.plan).length ? 'plan' : 'opsaetning');
        } catch (err) {
            visBesked(`Kunne ikke åbne ${fil.name}: ${err.message || err}`, true);
        }
    },

    gemProjekt() {
        const blob = new Blob([JSON.stringify(projekt, null, 1)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = store.projektFilnavn(projekt);
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        visBesked(`Projektet er gemt som ${a.download}.`);
    },

    startForfra() {
        if (!window.confirm('Ryd projektet fra browseren? Gem det først som fil, hvis du vil kunne åbne det igen.')) return;
        besked = { tekst: lager.konflikt() ? 'Projektet er lukket her. Den anden fanes udgave ligger stadig i browseren — tryk også "Start forfra" dér.' : 'Projektet er ryddet.', fejl: false };
        tilstand.kampprogram = null;
        tilstand.fortryd = null;
        saet(null);
        vaelgFane('fil');
    },

    besked: visBesked,
    gaaTil(fane) { vaelgFane(fane); window.scrollTo(0, 0); },
    kvitter: (noegle) => saet(store.kvitter(projekt, noegle, true)),
    visPlan() {
        vaelgFane('plan');
        window.scrollTo(0, 0);
    },
    lavKampprogram() {
        vaelgFane('plan');
        window.scrollTo(0, 0);
        planHandlers.lavKampprogram();
    },
    prisOrden: (orden) => saet(store.opdaterOpsaetning(projekt, { prisOrden: orden })),
    slotMin(v) {
        // Sammenligningen afhænger ikke af den valgte kamplængde — den bliver stående, når man vælger én
        const sammenligning = tilstand.kamplaengde?.projekt === projekt ? tilstand.kamplaengde.resultat : null;
        saetOpsaetning(store.opdaterOpsaetning(store.saetSlotMin(projekt, v), { kamplaengdeValgt: true }));
        if (sammenligning) { tilstand.kamplaengde = { projekt, resultat: sammenligning }; render(); }
    },
    brugKamplaengde(min, udenPause) {
        const sammenligning = tilstand.kamplaengde?.projekt === projekt ? tilstand.kamplaengde.resultat : null;
        const pauseMin = udenPause ? { ...INGEN_PAUSE } : reglementetsPause(projekt.raekker);
        saetOpsaetning(store.opdaterOpsaetning(store.saetSlotMin(projekt, min), { pauseMin, kamplaengdeValgt: true }));
        if (sammenligning) { tilstand.kamplaengde = { projekt, resultat: sammenligning }; render(); }
    },
    sammenlignKamplaengder() {
        // Hver kamplængde får et nyt forslag og en simulering; vises, til projektet ændres
        tilstand.kamplaengde = { projekt, resultat: sammenlignKamplaengder(projekt) };
        render();
    },
    opsaetning: (aendringer) => saet(store.opdaterOpsaetning(projekt, aendringer)),
    dag: (dato, aendringer) => saetOpsaetning(store.opdaterDag(projekt, dato, aendringer)),
    // U9 på halve baner: brugerens svar på, om de halve baner er talt med i TP's antal (store.saetHalveBaner)
    halveBaner: (dato, delte) => saetOpsaetning(store.saetHalveBaner(projekt, dato, delte)),
    raekke: (id, aendringer) => saetOpsaetning(store.opdaterRaekke(projekt, id, aendringer)),
    minKampeSamlet: (id, vaerdi) => saetOpsaetning(store.opdaterRaekke(projekt, id, { minKampeSamlet: vaerdi })),
    kategori: (id, aendringer) => saetOpsaetning(store.opdaterKategori(projekt, id, aendringer)),
    pause: (klasse, v) => saet(store.opdaterOpsaetning(store.opdaterPause(projekt, klasse, v), { kamplaengdeValgt: true })),
    // "Lad planneren vælge": næste "Lav kampprogram" vælger kamplængde og pause ud fra sammenligningen igen
    autoKamplaengde: () => saet(store.opdaterOpsaetning(projekt, { kamplaengdeValgt: false })),
    regler: (sti, v) => saetOpsaetning(store.opdaterRegler(projekt, sti, v)),
    nulstilRegler: () => saetOpsaetning(store.nulstilRegler(projekt)),
    form: (id, aendringer) => saetMedFortryd(store.saetForm(projekt, id, aendringer), `Turneringsformen for ${id} er ændret`),
    vaegt: (id, v) => saet(store.opdaterVaegt(projekt, id, v)),
    vaegtSkabelon: (navn) => saet(store.saetVaegtSkabelon(projekt, navn)),
    formKriterie: (v) => saetMedFortryd(store.opdaterFormKriterie(projekt, v), 'Den automatiske form vælges på en ny måde'),
};

// ── Handlinger: fane 2 og 3 ───────────────────────────────────

/**
 * "Lav kampprogram" + beslutningskortene i en baggrundstråd (kampprogram-worker.js), så siden ikke fryser på en stor
 * turnering (Fable-gennemgangen 2026-10-10, M9). Kan tråden ikke startes (ældre browser), regnes der her som før.
 * Returnerer { r, beslutninger }.
 */
let kpTraad = null, kpTraadVirker = true, kpNr = 0;
const kpVenter = new Map();
function beregnKampprogram(p, valg) {
    const direkte = () => { const r = byggKampprogram(p, valg); return { r, beslutninger: lavBeslutninger(r.projekt, r.forslag) }; };
    if (!kpTraadVirker || typeof Worker === 'undefined') return Promise.resolve().then(direkte);
    try {
        if (!kpTraad) {
            kpTraad = new Worker(new URL('./kampprogram-worker.js', import.meta.url), { type: 'module' });
            kpTraad.onmessage = (e) => { const v = kpVenter.get(e.data.id); kpVenter.delete(e.data.id); v?.(e.data); };
            kpTraad.onerror = () => {
                // Modul-workers understøttes ikke (eller tråden døde): resten regnes i hovedtråden
                kpTraadVirker = false;
                kpTraad = null;
                for (const v of kpVenter.values()) v({ igen: true });
                kpVenter.clear();
            };
        }
    } catch { kpTraadVirker = false; return Promise.resolve().then(direkte); }
    return new Promise((ok, fejl) => {
        const id = ++kpNr;
        kpVenter.set(id, (svar) => {
            if (svar.igen) ok(direkte());
            else if (svar.fejl) fejl(new Error(svar.fejl));
            else ok({ r: svar.r, beslutninger: svar.beslutninger });
        });
        kpTraad.postMessage({ id, projekt: p, valg });
    });
}

/**
 * Kører et regnestykke, der tager et par sekunder (autopilot, beslutninger), i baggrundstråden: først vises
 * "arbejder"-teksten, og siden kan tegnes imens. Fejl vises som besked i stedet for at efterlade siden halvt
 * opdateret; er projektet skiftet ud imens, kasseres resultatet.
 */
/** Er nu samme TP-fil som før (eller er projektet lukket)? Kampene kan være bygget om, men filen er den samme. */
const sammeFil = (nu, foer) => !!nu && (nu.kilde?.filnavn || '') === (foer.kilde?.filnavn || '');

function arbejd(tekst, regn, brug) {
    if (tilstand.arbejder) return;
    // Løseren regner på programmet, som det er: et nyt program imens ville den overskrive bagefter (gennemgangen 2026-10-17)
    if (tilstand.optimerer) { meld('Løseren regner stadig — stop den ("Stop og brug det bedste") eller vent, før programmet laves igen.'); render(); return; }
    const start = projekt;
    tilstand.arbejder = tekst;
    render();
    regn().then((resultat) => {
        tilstand.arbejder = null;
        const a = aendretUnderOptimering(start, projekt);
        // En anden fil (eller lukket projekt): resultatet hører ikke til her. Samme fil med nybyggede kampe (fx en rækkes
        // dage rettet) er en ændring som alle andre
        if (a === 'lukket' || (a === 'andet-projekt' && !sammeFil(projekt, start))) { render(); return; }
        if (a !== 'uaendret') {
            // Brugeren har rettet noget, mens programmet blev regnet: resultatet bygger på det gamle og ville overskrive
            // rettelsen (gennemgangen 2026-10-11, U8) — kasseres, og der siges til
            meld('Du ændrede noget, mens programmet blev regnet, så resultatet er ikke lagt ind (det byggede på det gamle). Tryk "Lav kampprogram" igen.');
            render();
            return;
        }
        brug(resultat);
        render();
    }).catch((err) => {
        console.error(err);
        tilstand.arbejder = null;
        meld(`Kampprogrammet kunne ikke laves: ${err.message || err}`);
        render();
    });
}

/** Ret i gitteret (flyt, fjern, lås) med en fortryd-stak på højst 20 trin; den gælder, så længe intet andet er ændret. */
function redigerGitter(nyt, tekst, { laasOp = null } = {}) {
    // Stakken gælder kun, så længe intet andet har ændret projektet siden sidste trin
    let h = tilstand.gitterHistorik || [];
    if (h.length && h[h.length - 1].efter !== projekt) h = [];
    h.push({ foer: projekt, efter: nyt, tekst, laasOp });
    tilstand.gitterHistorik = h.slice(-20);
    saet(nyt);
}

// Ctrl+Z (Cmd+Z): fortryd det seneste i gitteret — ikke mens man skriver i et felt
document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const h = tilstand.gitterHistorik || [];
    if (!h.length || h[h.length - 1].efter !== projekt) return;
    e.preventDefault();
    planHandlers.fortrydGitter();
});

/**
 * En besked om løseren eller arbejdet. Står kampprogrammets panel åbent, vises den i panelet (med evt. knapper) — ellers
 * i linjen under gitteret. Før forsvandt beskeder som "du ændrede noget imens", netværksfejl og "løserens plan er
 * kasseret" bag panelet (gennemgangen 2026-10-17).
 */
function meld(tekst, { handlinger = [], kilde = null } = {}) {
    tilstand.forslag = { tekst, ikkePlaceret: [], handlinger, ...(kilde ? { kilde } : {}) };
    const kp = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
    if (kp) kp.melding = { tekst, handlinger };
}

const katFelter = (p, brud) => {
    const katMap = new Map(p.kampe.map((k) => [k.id, k]));
    return brud.map((x) => ({ ...x, kategori: katMap.get(x.id)?.kategori || '', navn: katMap.get(x.id)?.navn || x.id }));
};

/**
 * Løserens svar på en prøve uden udvalgte kompromiser: et tilbud i panelet (det nuværende program røres ikke), eller en
 * besked om, at løseren heller ikke kunne uden dem.
 */
function visProeve(proeve, startProjekt, svar, lovlig) {
    const kp = panelGaelder(tilstand.kampprogram, startProjekt) ? tilstand.kampprogram : null;
    if (aendretUnderOptimering(startProjekt, projekt) !== 'uaendret') {
        meld('Løseren blev færdig, men du har ændret projektet imens — prøv igen.');
        render();
        return;
    }
    const fejlNu = tjekPlan(projekt).antal.fejl, scoreNu = scorePlan(projekt).total;
    const kandidat = lovlig ? svar.plan : svar.elastisk?.tider ? planFraSvar(proeve.projekt, svar.elastisk) : null;
    const bevist = svar.status === 'INFEASIBLE';
    // Låste kampe beholder deres tid i prøven — er de årsagen, skal brugeren vide det (gennemgangen 2026-10-17)
    const laaste = (projekt.laast || []).length ? ` ${projekt.laast.length} låste kampe beholdt deres tid — lås dem op, hvis løseren skal kunne flytte dem.` : '';
    let tekst;
    if (kandidat) {
        const p3 = { ...proeve.projekt, plan: flettetPlan(proeve.projekt, kandidat) };
        const fejl3 = tjekPlan(p3).antal.fejl, score3 = scorePlan(p3).total;
        const { tilbud, bedre } = vurderProeve({ lovlig, fejlProeve: fejl3, fejlNu, scoreProeve: score3, scoreNu });
        tekst = lovlig
            ? `Løseren prøvede: ${proeve.tekst}. Det gik — Tjek finder ${fejl3} fejl, score ${score3} (dit nuværende: ${fejlNu} fejl, score ${scoreNu}; lavere er bedre).`
            : `Løseren prøvede: ${proeve.tekst}. Den fandt ingen lovlig plan (${bevist ? 'den kunne bevise, at der ingen findes' : `ikke inden for ${Math.round(svar.sekunder)} s`}); planen med færrest brud har ${fejl3} fejl i Tjek (dit nuværende: ${fejlNu}).${laaste}`;
        // Kun et tilbud, når programmet ikke får flere fejl i Tjek end det nuværende (sikkerhedsnet som ved løserens forbedring)
        if (kp && tilbud) kp.tilbud = { projekt: p3, start: startProjekt, uden: proeve.tekst, tekst: tekst + (bedre ? '' : ' Det er ikke bedre end det nuværende.') };
        else tekst += ' Dit program er ikke ændret.';
    } else {
        tekst = `Løseren prøvede: ${proeve.tekst}. Det gik ikke — ${bevist ? 'den kunne bevise, at der ingen lovlig plan findes' : `den fandt ingen lovlig plan på ${Math.round(svar.sekunder)} s`}.${laaste} Dit program er ikke ændret.`;
    }
    if (kp && !kp.tilbud) kp.proeveSvar = tekst;
    tilstand.forslag = { tekst, ikkePlaceret: [], kilde: 'loeser' };
    render();
}

/**
 * Kamplængden efter et kortvalg, der valgte den igen (Swiss i grupper): den nye længde, men "før" er stadig længden fra
 * før "Lav kampprogram" — så "Brug … som før" og "Husk at sætte den samme kamplængde i TP" passer (prod-test 2026-10-12).
 */
function nytValg(gammelt, nyt) {
    if (!nyt) return gammelt;
    const foer = gammelt?.foer || nyt.foer;
    if (!foer) return nyt;
    return { ...nyt, foer, aendret: nyt.minutter !== foer.slotMin || nyt.udenPause !== erUdenPause(foer.pauseMin) };
}

/** Lægger et resultat fra lavKampprogram ind og regner beslutningskortene ud. */
function visKampprogram(r, { foer, valg, udfoert = [], note = null, beslutninger = lavBeslutninger(r.projekt, r.forslag) }) {
    const brud = [...r.forslag.brud, ...r.forslag.ikkePlaceret];
    tilstand.alternativer = null;
    tilstand.nedskaering = null;
    tilstand.forslag = { tekst: '', ikkePlaceret: katFelter(r.projekt, brud), kilde: 'graadig' };
    saet({ ...r.projekt, sidsteForslag: { ikkePlaceret: brud } });
    tilstand.kampprogram = { projekt, foer, valg, beslutninger, udfoert, beholdt: [], note, handlinger: [] };
}

/**
 * Løseren starter af sig selv, når "Lav kampprogram" har lavet et program (Jesper 2026-10-10): det hurtige program
 * vises med det samme, og løseren forbedrer det bagefter. Går det hurtige program ikke op, prøver løseren også — den
 * finder ofte en lovlig plan, hvor den hurtige planlægger ikke kan (Swiss-runder samlet, Jesper 2026-11-13); så
 * lægges den ind, og kortene forsvinder. Ellers står kortene, som før. Kan slås fra under Avanceret (opsaetning.autoLoeser).
 */
function startAutoLoeser() {
    const kp = tilstand.kampprogram;
    if (!kp || kp.projekt !== projekt || projekt.opsaetning.autoLoeser === false) return;
    setTimeout(() => planHandlers.optimer({ auto: true }), 0);
}

/** Efter et nyt kampprogram: programmerne uden kompromiserne regnes i baggrunden, og løseren går i gang, hvis det går op. */
function efterKampprogram() {
    startVarianter();
    startAutoLoeser();
}

// Samme opsætning og låste kampe (planen kan være forbedret af løseren imens): programmerne uden kompromiserne passer stadig
const sammeOpsaetning = (a, b) => !!a && !!b && a.kampe === b.kampe && a.opsaetning === b.opsaetning && a.raekker === b.raekker
    && a.kategorier === b.kategorier && (a.laast || []).join() === (b.laast || []).join();

/**
 * Programmerne uden kompromiserne (kompromis.js lavVarianter) i deres egen baggrundstråd, så "Lav kampprogram", kortene
 * og løseren ikke venter på dem (ca. et sekund pr. række på en stor turnering). Et nyt panel lukker den gamle tråd.
 * Uden tråde (ældre browser) regnes de ikke — rækkerne står så uden resultat, og løseren kan stadig prøve.
 */
let variantTraad = null, variantNr = 0;
function beregnVarianter(foer, p) {
    variantTraad?.terminate();
    variantTraad = null;
    if (!kpTraadVirker || typeof Worker === 'undefined') return Promise.resolve(null);
    let traad;
    try { traad = variantTraad = new Worker(new URL('./kampprogram-worker.js', import.meta.url), { type: 'module' }); } catch { return Promise.resolve(null); }
    const id = ++variantNr;
    return new Promise((ok, fejl) => {
        const luk = () => { traad.terminate(); if (variantTraad === traad) variantTraad = null; };
        traad.onmessage = (e) => { if (e.data.id !== id) return; luk(); if (e.data.fejl) fejl(new Error(e.data.fejl)); else ok(e.data.varianter); };
        traad.onerror = () => { luk(); ok(null); };
        traad.postMessage({ id, type: 'varianter', foer, projekt: p });
    });
}

function startVarianter() {
    const kp = tilstand.kampprogram;
    if (!kp || kp.egetProgram || !panelGaelder(kp, projekt)) return;
    if (kp.varianter && sammeOpsaetning(kp.varianter.for, projekt)) return;
    // Først kortene: programmerne vises (og regnes), når der ikke er flere kort at tage stilling til
    if (kp.beslutninger.kort.some((k) => !kp.beholdt.includes(k.noegle))) return;
    if (!kompromiser(kp.foer, projekt).some((k) => !k.blokeret)) { kp.varianter = null; return; }
    const v = kp.varianter = { for: projekt, liste: null };
    beregnVarianter(kp.foer, projekt).then((liste) => {
        if (tilstand.kampprogram !== kp || kp.varianter !== v) return;
        v.liste = liste || [];
        render();
    }).catch((err) => {
        console.error(err);
        if (kp.varianter !== v) return;
        v.liste = [];
        v.fejl = String(err.message || err);
        render();
    });
}

const planHandlers = {
    // "Lav kampprogram": hele kæden på én gang (kampprogram.js). Det gamle program kan fås tilbage med "Fortryd".
    lavKampprogram({ fastKamplaengde = false, behold = false } = {}) {
        if (!projekt.kampe.length) { meld('Der er ingen kampe at lægge. Lav lodtrækningen i TP, eller vælg en turneringsform for kategorierne under Turneringen.'); render(); return; }
        const foer = projekt;
        arbejd('Laver kampprogrammet … planneren prøver kamplængder og flere forslag og vælger det bedste.', () => beregnKampprogram(foer, { fastKamplaengde, behold }), ({ r, beslutninger }) => {
            visKampprogram(r, { foer, valg: r.valg, beslutninger });
            efterKampprogram();
        });
    },
    // Et valg på et beslutningskort: ændringen udføres, og programmet laves igen med samme kamplængde
    brugBeslutning(kortIndex, valgIndex) {
        const kp = tilstand.kampprogram;
        const v = kp?.beslutninger.kort[kortIndex]?.valg[valgIndex];
        if (!v) return;
        // Efter "Planlæg kun kampe uden tid" beholder kampe med tid den også ved et kortvalg — før blev alle planlagt om,
        // mens panelet sagde, at tiderne var beholdt (gennemgangen 2026-10-17)
        const behold = kp.valg?.grund === 'behold';
        // Swiss i grupper: kamplængden vælges igen — det er ofte den, grupperne gør mulig (forslaget er afprøvet sådan)
        arbejd(`${v.tekst} … og laver programmet igen.`, () => beregnKampprogram(anvendAendring(projekt, v), { fastKamplaengde: behold || v.pris !== 'grupper', behold }), ({ r, beslutninger }) => {
            // Er kamplængden valgt igen (grupper), skal panelet vise den nye — den skal sættes i TP (prod-test 2026-10-12)
            visKampprogram(r, { foer: kp.foer, valg: behold ? { ...r.valg, foer: kp.valg?.foer || r.valg.foer } : v.pris === 'grupper' ? nytValg(kp.valg, r.valg) : kp.valg, udfoert: [...kp.udfoert, v.tekst], beslutninger });
            efterKampprogram();
        });
    },
    beholdBeslutning(kortIndex) {
        const kp = tilstand.kampprogram;
        const k = kp?.beslutninger.kort[kortIndex];
        if (!k) return;
        kp.beholdt = [...kp.beholdt, k.noegle];
        render();
        startVarianter();
    },
    // Løserens forbedring, der blev et tilbud, fordi brugeren var i "Til TP" imens — eller et program uden udvalgte
    // kompromiser (tilbud.projekt: opsætningen er så også sat tilbage)
    brugTilbud() {
        const kp = tilstand.kampprogram;
        if (!kp?.tilbud || tilstand.optimerer || tilstand.arbejder) return;
        const foer = projekt;
        const uden = !!kp.tilbud.projekt;
        // Tilbuddet bygger på programmet, som det var, da løseren gik i gang: er der flyttet, låst eller rettet siden, ville
        // det blive overskrevet — så tages det ikke i brug (gennemgangen 2026-10-17)
        if (uden && kp.tilbud.start && aendretUnderOptimering(kp.tilbud.start, projekt) !== 'uaendret') {
            kp.tilbud = null;
            meld('Du har ændret programmet, siden løseren fandt sit forslag, så det er ikke lagt ind (det ville overskrive dine ændringer). Lad løseren prøve igen.');
            render();
            return;
        }
        if (uden && tjekPlan(kp.tilbud.projekt).antal.fejl > tjekPlan(projekt).antal.fejl) {
            kp.tilbud = null;
            meld('Løserens forslag har flere fejl i Tjek end dit program, så det er ikke lagt ind.');
            render();
            return;
        }
        saet(uden ? kp.tilbud.projekt : { ...projekt, plan: flettetPlan(projekt, kp.tilbud.plan) });
        if (uden) {
            const o = projekt.opsaetning;
            // Kamplængden kan være en anden end den, TP har: så skal påmindelsen og "som før" blive stående
            kp.valg = nytValg(kp.valg, { ...(kp.valg || {}), minutter: o.slotMin, udenPause: erUdenPause(o.pauseMin), grund: 'proeve' });
            kp.beslutninger = { kort: [], brud: tjekPlan(projekt).antal.fejl, fraLoeser: true };
            kp.udfoert = [...(kp.udfoert || []), kp.tilbud.uden];
            // Det gamle svar (planen med færrest brud, diagnosen) hører til opsætningen fra før
            kp.note = null;
            kp.handlinger = [];
            kp.elastisk = null;
            kp.proeveSvar = null;
        }
        kp.melding = null;
        kp.tilbud = null;
        kp.projekt = projekt;
        kp.forbedret = uden ? 'Løserens program er lagt ind med ændringerne — tjek listen til TP igen.' : 'Løserens program er lagt ind — tjek listen til TP igen.';
        tilstand.fortryd = { projekt: foer, efter: projekt, tekst: 'Løserens program er lagt ind.' };
        render();
        if (uden) startVarianter();
    },
    // Programmerne uden kompromiserne (Jesper 2026-10-17): et program, planlæggeren har lavet uden et kompromis, tages i
    // brug — også med regelbrud, som Tjek så viser. "Fortryd" bringer det nuværende tilbage.
    brugVariant(noegle) {
        const kp = tilstand.kampprogram;
        const v = kp?.varianter?.liste?.find((x) => x.noegle === noegle);
        if (!v || tilstand.optimerer || tilstand.arbejder) return;
        if (!sammeOpsaetning(kp.varianter.for, projekt)) {
            kp.varianter = null;
            meld('Du har ændret opsætningen eller låst kampe, siden programmerne blev lavet — de laves igen.');
            render();
            startVarianter();
            return;
        }
        const foerP = projekt;
        saet({ ...v.projekt, sidsteForslag: { ikkePlaceret: [] } });
        const o = projekt.opsaetning;
        // Kamplængden kan være en anden end den, TP har: så skal påmindelsen blive stående
        kp.valg = nytValg(kp.valg, { ...(kp.valg || {}), minutter: o.slotMin, udenPause: erUdenPause(o.pauseMin), grund: 'proeve' });
        kp.beslutninger = { kort: [], brud: v.fejl + v.udenTid };
        kp.udfoert = [...(kp.udfoert || []), v.tekst.replace(/ \(nu [^)]*\)$/, '')];
        kp.projekt = projekt;
        kp.note = null; kp.handlinger = []; kp.elastisk = null; kp.proeveSvar = null; kp.proeveNoegle = null; kp.tilbud = null; kp.melding = null;
        kp.forbedret = v.fejl || v.udenTid ? `Programmet "${v.tekst}" er lagt ind med ${v.fejl} fejl i Tjek — se dem under Problemer.` : `Programmet "${v.tekst}" er lagt ind.`;
        tilstand.fortryd = { projekt: foerP, efter: projekt, tekst: `Programmet "${v.tekst}" er lagt ind.` };
        render();
        efterKampprogram();
    },
    // Løseren prøver et program uden et kompromis — på en kopi; resultatet bliver et tilbud (visProeve)
    proeveVariant(noegle) {
        const kp = tilstand.kampprogram;
        if (!kp || tilstand.optimerer || tilstand.arbejder) return;
        const alle = kompromiser(kp.foer, projekt);
        const x = [...(kp.varianter?.liste || []), ...variantValg(kp.foer, projekt)].find((y) => y.noegle === noegle);
        const valgte = (x?.valgte || []).map((y) => { const k = alle.find((z) => z.id === y.id); return k && { ...k, foer: y.foer }; });
        if (!valgte.length || valgte.some((k) => !k)) return;
        kp.tilbud = null;
        kp.proeveSvar = null;
        kp.proeveNoegle = noegle;
        planHandlers.optimer({ proeve: { projekt: udenKompromiser(projekt, valgte), tekst: x.tekst.replace(/ \(nu [^)]*\)$/, '') } });
    },
    tilTP() { vaelgFane('liste'); },
    brugElastisk() {
        const kp = tilstand.kampprogram;
        if (!kp?.elastisk || tilstand.optimerer || tilstand.arbejder) return;
        const foer = projekt;
        tilstand.kampprogram = null;
        tilstand.forslag = null;
        saet({ ...projekt, plan: flettetPlan(projekt, kp.elastisk.plan) });
        tilstand.fortryd = { projekt: foer, efter: projekt, tekst: `Planen med færrest regelbrud er lagt ind: ${kp.elastisk.tekster.join('; ')}.` };
        render();
    },
    fortrydKampprogram() {
        const kp = tilstand.kampprogram;
        if (!kp) return;
        tilstand.kampprogram = null;
        tilstand.forslag = null;
        saet(kp.foer);
    },
    vaelgDag(dag) { tilstand.dag = dag; render(); },
    filter(kat) { tilstand.filter = kat; render(); },
    soeg(tekst) {
        tilstand.soeg = tekst;
        // Kun kortene opdateres, så søgefeltet beholder fokus
        clearTimeout(planHandlers._t);
        planHandlers._t = setTimeout(() => {
            const felt = sektioner.plan.querySelector('[data-felt="soeg"]');
            const pos = felt?.selectionStart;
            render();
            const nyt = sektioner.plan.querySelector('[data-felt="soeg"]');
            if (nyt) { nyt.focus(); if (pos != null) nyt.setSelectionRange(pos, pos); }
        }, 150);
    },
    // Et klik på et kort vælger kampen (blokken); et klik på et slot flytter den valgte dertil — alternativ til træk-og-slip
    vaelgKamp(ids) {
        const id = ids.split(',')[0];
        const fravaelg = tilstand.valgtKamp === id;
        tilstand.valgtKamp = fravaelg ? null : id;
        tilstand.valgtIds = fravaelg ? null : ids;
        render();
    },
    flytValgte(dag, slot) {
        if (!tilstand.valgtIds) return;
        const ids = tilstand.valgtIds;
        tilstand.valgtKamp = null;
        tilstand.valgtIds = null;
        planHandlers.flyt(ids, dag, slot);
    },
    valgteIds: () => tilstand.valgtIds,
    visning(v) { tilstand.visning = v; render(); },
    fortryd() {
        const f = tilstand.fortryd;
        if (!f || f.efter !== projekt) return;
        tilstand.fortryd = null;
        tilstand.forslag = null;
        tilstand.alternativer = null;
        saet(f.projekt);
    },
    visKamp(id) {
        const p = projekt.plan[id];
        if (p) tilstand.dag = p.dag;
        tilstand.valgtKamp = id;
        tilstand.fremhaev = [id];
        render();
    },
    // id kan være flere kampe adskilt af komma (Swiss Ladder-runder flyttes samlet)
    // Flyt i hånden: kampen låses, så den beholder tiden ved "Lav kampprogram igen" og i løseren — og hvert flyt kan
    // fortrydes trin for trin (Ctrl+Z). Gennemgangen 2026-10-11, U3: håndarbejde forsvandt ved næste beregning.
    // Flyttes kampen tilbage, hvor den lå, før den blev flyttet og låst, er den ikke længere låst (store.flytOgLaas)
    flyt(id, dag, slot) {
        const ids = id.split(',');
        const { projekt: p, retur } = store.flytOgLaas(projekt, ids, dag, slot);
        redigerGitter(p, retur === ids.length
            ? `Kampen er tilbage på ${datoTekst(dag, { kort: true })} ${slot}, hvor den lå, og er ikke længere låst.`
            : `Kampen er flyttet til ${datoTekst(dag, { kort: true })} ${slot} og låst, så den beholder tiden, når programmet laves igen.`, { laasOp: id });
    },
    fjern(id) { let p = projekt; for (const x of id.split(',')) p = store.fjernFraPlan(p, x); redigerGitter(p, 'Kampens tid er fjernet.'); },
    fortrydGitter() {
        const h = tilstand.gitterHistorik || [];
        const top = h[h.length - 1];
        if (!top || top.efter !== projekt) { tilstand.gitterHistorik = []; render(); return; }
        h.pop();
        saet(top.foer);
    },
    rydDag() {
        const foer = projekt;
        tilstand.forslag = null;
        saet(store.rydDag(projekt, tilstand.dag));
        tilstand.fortryd = { projekt: foer, efter: projekt, tekst: `Tiderne ${datoTekst(tilstand.dag, { kort: true })} er fjernet.` };
        render();
    },
    lavForslag(kunDenneDag, { udenSpoergsmaal = false } = {}) {
        const antalLaast = (projekt.laast || []).length;
        const hvad = kunDenneDag ? `alle kampe ${datoTekst(tilstand.dag, { kort: true })}` : 'alle kampe';
        const foer = !udenSpoergsmaal && Object.keys(projekt.plan).length > antalLaast ? projekt : null;
        const t0 = performance.now();
        const f = lavForslag(projekt, kunDenneDag ? { kunDage: [tilstand.dag] } : {});
        const ms = Math.round(performance.now() - t0);
        const brud = [...f.brud, ...f.ikkePlaceret];
        tilstand.forslag = {
            tekst: `Forslag lavet på ${ms} ms: alle ${Object.keys(f.plan).length} kampe har tid${brud.length ? `, men ${brud.length} kunne kun placeres ved at bryde en regel — se forslagene nedenfor og fejlene i Tjek.` : ' uden regelbrud.'}`,
            ikkePlaceret: katFelter(projekt, brud),
            kilde: 'graadig', // Plan-fanen anbefaler løseren, indtil dens plan er taget i brug
        };
        saet({ ...store.anvendForslag(projekt, f), sidsteForslag: { ikkePlaceret: brud } });
        if (foer) { tilstand.fortryd = { projekt: foer, efter: projekt, tekst: `Der er lavet nyt forslag for ${hvad} (låste kampe beholdt tiden).` }; render(); }
    },
    // "Ret og lav forslag igen" ved et løsningsforslag: ændringen udføres, og planen lægges forfra (låste beholder tiden)
    brugLoesning(index) {
        const h = loesningsforslag(projekt, tilstand.forslag?.ikkePlaceret || [])[index]?.handling;
        if (!h) return;
        let nyt = projekt;
        if (h.raekke) nyt = store.opdaterRaekke(nyt, h.raekke, h.aendring);
        else if (h.dag) nyt = store.opdaterDag(nyt, h.dag, h.aendring);
        else if (h.pause) nyt = store.opdaterPause(nyt, h.pause, h.minutter);
        else if (h.opsaetning) nyt = store.opdaterOpsaetning(nyt, h.opsaetning);
        tilstand.nedskaering = null;
        saetOpsaetning(nyt);
        planHandlers.lavForslag(false, { udenSpoergsmaal: true });
        tilstand.forslag.tekst = `"${h.tekst}" er gjort, og planen er lagt igen. ${tilstand.forslag.tekst}`;
        render();
    },
    laasKamp(id) {
        const ids = id.split(',');
        const vaerdi = !(projekt.laast || []).includes(ids[0]);
        let p = projekt;
        for (const x of ids) p = store.laasKamp(p, x, vaerdi);
        redigerGitter(p, vaerdi ? 'Kampen er låst.' : 'Kampen er låst op — den kan flyttes, når programmet laves igen.');
    },
    // "Lås op" i linjen efter en flytning: den flyttede kamp låses op (den beholder tiden, men må flyttes igen)
    laasOpFlyttet() {
        const top = (tilstand.gitterHistorik || []).at(-1);
        if (!top?.laasOp || top.efter !== projekt) return;
        let p = projekt;
        for (const x of top.laasOp.split(',')) p = store.laasKamp(p, x, false);
        redigerGitter(p, 'Kampen er låst op — den kan flyttes, når programmet laves igen.');
    },
    laasAlleOp() {
        const n = (projekt.laast || []).length;
        if (!n) return;
        redigerGitter(store.laasAlleOp(projekt), n === 1 ? 'Kampen er låst op — den kan flyttes, når programmet laves igen.' : `${n} kampe er låst op — de kan flyttes, når programmet laves igen.`);
    },
    laasKategori(vaerdi) { if (tilstand.filter) saet(store.laasKategori(projekt, tilstand.filter, vaerdi)); },

    // Optimér: CP-SAT-løseren (planner-solver) minimerer scoren under alle hårde regler.
    // Den grådige plan bruges som startløsning og vises ved siden af til sammenligning.
    optimerSek(n) { tilstand.optimerSek = n; },
    optimerDag(dato) { planHandlers.optimer({ kunDag: dato }); },
    // kunDag: løseren arbejder kun på den dag; de andre dage røres ikke (Jesper 2026-10-18)
    async optimer({ auto = false, proeve = null, kunDag = null } = {}) {
        if (tilstand.optimerer) return;
        const sekunder = tilstand.optimerSek || 60;
        // Løseren regner på projektet, som det er NU. Ændrer brugeren noget imens (op til 6 min), må
        // resultatet ikke bare lægges ind oven i det — se aendretUnderOptimering nedenfor.
        // proeve: { projekt, tekst } — en kopi uden udvalgte kompromiser (kompromis.js); resultatet bliver et tilbud
        const startProjekt = projekt;
        const udgangspunkt = proeve ? proeve.projekt : projekt;
        const graadig = lavForslag(udgangspunkt);
        // Startplanen: det program, brugeren har (fx fra "Lav kampprogram"), når alle kampe har tid — ellers det
        // hurtige forslag. Målt 2026-10-10: at starte fra det bedste program gav en klart bedre plan på samme tid.
        // Er kamplængden ændret i en prøve, passer de gamle tider ikke i gitteret — så det hurtige forslag.
        const nytGitter = proeve && proeve.projekt.opsaetning.slotMin !== projekt.opsaetning.slotMin;
        const harProgram = !nytGitter && udgangspunkt.kampe.every((k) => udgangspunkt.plan[k.id]);
        const hintPlan = harProgram ? udgangspunkt.plan : graadig.brud.length ? null : graadig.plan;
        tilstand.ventendeOptimering = null;
        // Et nyt svar erstatter det forrige: en gammel "fandt ingen plan" eller planen med færrest brud må ikke blive stående,
        // når den nye kørsel finder en plan (gennemgangen 2026-10-17)
        const kpNu = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
        if (kpNu) {
            kpNu.melding = null;
            kpNu.loeserFejl = false;
            if (!proeve) { kpNu.note = null; kpNu.handlinger = []; kpNu.elastisk = null; kpNu.forbedret = null; }
        }
        const job = nytJobId();
        tilstand.optimerer = true;
        tilstand.optimerJob = job;
        tilstand.optimerStopper = false;
        tilstand.optimerAuto = auto;
        tilstand.listeSetUnderLoeser = tilstand.fane === 'liste';
        tilstand.optimerDag = kunDag;
        tilstand.forslag = { tekst: `Løseren regner${kunDag ? ` kun på ${datoTekst(kunDag)} (de andre dage røres ikke)` : ''} i op til ${sekunder >= 120 ? `${sekunder / 60} minutter` : `${sekunder} sekunder`}. Du kan stoppe undervejs og bruge den bedste plan, den har fundet.`, ikkePlaceret: [] };
        // Uret tæller ned til løserens frist (Jesper 2026-10-18: brugeren ved ikke nødvendigvis, hvor lang tid løseren har
        // fået): først den valgte tid, så den tid, løseren selv melder (restSekunder) — også når den går videre til planen
        // med færrest brud eller diagnosen. "Højst", fordi den ofte stopper før, når den ikke finder bedre planer. I kø
        // står uret stille, og fristen starter forfra, når kørslen går i gang.
        let frist = Date.now() + sekunder * 1000, start = Date.now(), iKoe = false;
        // Fremdriften (0–1) til bjælken: tid brugt af tiden til fristen (Jesper 2026-11-13: man skal kunne se, at løseren arbejder)
        tilstand.optimerFremdrift = () => (iKoe ? 0 : Math.min(1, Math.max(0, (Date.now() - start) / Math.max(1, frist - start))));
        tilstand.optimerUr = () => {
            if (iKoe) return '';
            const s = Math.max(0, Math.ceil((frist - Date.now()) / 1000));
            return s ? `højst ${s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`} tilbage` : 'afslutter …';
        };
        render();
        // Uret opdateres direkte i statuslinjen, så gitteret ikke tegnes om hvert sekund
        const visUr = () => {
            const el = document.querySelector('[data-optimer-ur]');
            if (el) el.textContent = tilstand.optimerUr?.() || '';
            const bar = document.querySelector('[data-optimer-bar]');
            if (bar) bar.style.width = `${Math.round((tilstand.optimerFremdrift?.() || 0) * 100)}%`;
        };
        const ur = setInterval(visUr, 1000);
        let afbryd = null;
        const faerdig = () => { clearInterval(ur); tilstand.optimerUr = null; tilstand.optimerFremdrift = null; tilstand.optimerer = false; tilstand.optimerJob = null; tilstand.optimerStopper = false; tilstand.optimerDiagnose = false; tilstand.optimerElastisk = false; tilstand.optimerAfbryd = null; tilstand.optimerAuto = false; tilstand.loeserKoe = null; tilstand.optimerProeve = null; tilstand.optimerDag = null; };
        tilstand.optimerProeve = proeve ? proeve.tekst : null;
        try {
            let ventede = false;
            const vedStatus = (s) => {
                if (s.status === 'REGNER' && Number.isFinite(s.restSekunder)) frist = Date.now() + s.restSekunder * 1000;
                if (s.status === 'VENTER') {
                    iKoe = true;
                    // Løseren har én plads: vi står i kø og prøver selv igen. "Stop" afbryder ventetiden. Det står i
                    // statuslinjen ved stop-knappen — så det kan ses, også når kampprogrammets panel står åbent
                    const om = s.ledigOmSekunder ? ` Den er ledig om højst ${s.ledigOmSekunder >= 90 ? `${Math.round(s.ledigOmSekunder / 60)} min` : `${s.ledigOmSekunder} s`}.` : '';
                    tilstand.loeserKoe = s.graense ? 'Der er kaldt for ofte til løseren — prøver igen om lidt …' : `Løseren er optaget af en anden kørsel.${om} Du står i kø, og kørslen starter af sig selv …`;
                    ventede = true;
                    render(); visUr();
                } else if (ventede) {
                    ventede = false;
                    iKoe = false;
                    if (!Number.isFinite(s.restSekunder)) frist = Date.now() + sekunder * 1000;
                    tilstand.loeserKoe = null;
                    start = Date.now();
                    render(); visUr();
                } else if (s.fase === 'elastisk' && !tilstand.optimerElastisk) { tilstand.optimerElastisk = true; render(); visUr(); }
                else if (s.fase === 'diagnose' && !tilstand.optimerDiagnose) { tilstand.optimerDiagnose = true; render(); visUr(); }
            };
            afbryd = new AbortController();
            tilstand.optimerAfbryd = afbryd;
            // Efter "Planlæg kun kampe uden tid" flytter løseren helst ikke de kampe, der havde tid (stabil omplanlægning)
            const stabil = auto && panelGaelder(tilstand.kampprogram, udgangspunkt) && tilstand.kampprogram.valg?.grund === 'behold' ? Object.keys(tilstand.kampprogram.foer.plan || {}) : null;
            const svar = await optimer(udgangspunkt, { sekunder, hintPlan, job, vedStatus, signal: afbryd.signal, stabil, kunDag });
            faerdig();
            const lovlig = svar.status === 'OPTIMAL' || svar.status === 'FEASIBLE';
            if (proeve) { visProeve(proeve, startProjekt, svar, lovlig); return; }
            const aendring = aendretUnderOptimering(udgangspunkt, projekt);
            if (aendring === 'lukket' || aendring === 'andet-projekt') {
                // Projektet er lukket eller skiftet ud imens: resultatet hører til en anden turnering
                tilstand.forslag = projekt ? { tekst: sammeFil(projekt, udgangspunkt) ? 'Løseren blev færdig, men du har ændret opsætningen imens, så kampene er bygget om — dens plan er kasseret. Lav programmet igen.' : 'Løseren blev færdig, men du har åbnet et andet projekt imens, så dens plan er kasseret.', ikkePlaceret: [] } : null;
                render();
                return;
            }
            // Lægger løserens plan ind i projektet, som det ser ud NU: kampe, der er låst, beholder deres tid,
            // og "Fortryd" går tilbage til planen, som den var lige før — også det, brugeren nåede at flytte.
            const visLoeserensPlan = () => {
                const foer = { ...projekt.plan };
                const plan = flettetPlan(projekt, svar.plan);
                // Løserens plan sammenlignes med det program, brugeren havde — eller det hurtige forslag, hvis der ikke var et
                const nuPlan = flettetPlan(projekt, udgangspunkt.plan);
                const sammenlign = harProgram
                    ? { navn: 'Dit program fra før', beskrivelse: 'Planen, som den var, før du trykkede "Forbedr med løseren".', plan: nuPlan, ikkePlaceret: [], brud: [], statistik: bedoemPlan({ ...projekt, plan: nuPlan }), score: scorePlan({ ...projekt, plan: nuPlan }).total }
                    : { navn: 'Hurtigt forslag', beskrivelse: 'Det hurtige forslag fra "Lav forslag" — til sammenligning.', plan: flettetPlan(projekt, graadig.plan), ikkePlaceret: graadig.ikkePlaceret, brud: graadig.brud, statistik: graadig.statistik, score: scorePlan({ ...projekt, plan: flettetPlan(projekt, graadig.plan) }).total };
                const p2 = { ...projekt, plan };
                const dagNote = kunDag ? ` Kun ${datoTekst(kunDag, { kort: true })} — de andre dage er ikke rørt.` : '';
                const opt = { navn: svar.status === 'OPTIMAL' ? 'Optimeret (bevist bedst mulig)' : 'Optimeret (CP-SAT)', beskrivelse: (svar.stoppet ? `Stoppet efter ${svar.sekunder} s — den bedste plan, løseren havde fundet.` : svar.rolig ? `Løseren stoppede selv efter ${svar.sekunder} s, fordi den ikke fandt bedre planer.` : `Løseren minimerede scoren under de hårde regler på ${svar.sekunder} s.`) + dagNote, plan, ikkePlaceret: [], brud: [], statistik: bedoemPlan(p2), score: scorePlan(p2).total };
                const liste = [opt, sammenlign].sort((x, y) => (x.brud.length - y.brud.length) || (x.score - y.score));
                const bedre = opt.score < sammenlign.score;
                // Sikkerhedsnet: automatisk kun, når løserens plan ikke har flere fejl i Tjek end programmet — så en
                // uenighed mellem løseren og Tjek aldrig skifter et lovligt program ud (loeser-svar.js)
                const valg = vurderLoeserPlan({ auto, harProgram, scoreLoeser: opt.score, scoreFoer: sammenlign.score,
                    fejlLoeser: tjekPlan(p2).antal.fejl, fejlFoer: tjekPlan(projekt).antal.fejl, listeSet: tilstand.listeSetUnderLoeser });
                if (valg !== 'vaelg') {
                    const kp = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
                    if (valg === 'tilbud') {
                        // Brugeren har set listen til TP imens: tilbud, ikke automatisk
                        const tekst = `Løseren fandt et bedre program (score ${sammenlign.score} → ${opt.score}), mens du var i "Til TP". Tiderne er ikke ændret.`;
                        tilstand.forslag = { tekst, ikkePlaceret: [], kilde: 'loeser' };
                        if (kp) { kp.forbedret = null; kp.tilbud = { plan, tekst, start: projekt }; }
                    } else if (valg === 'indlaeg') {
                        const foerP = projekt;
                        saet({ ...projekt, plan });
                        const fejlEfter = tjekPlan(projekt).antal.fejl;
                        // Det hurtige program gik ikke op, men løserens gør: kortene er ikke længere nødvendige
                        const loestKort = kp && kp.beslutninger.brud > 0 && fejlEfter === 0;
                        const tekst = loestKort
                            ? `Løseren fandt et program på ${svar.sekunder} s, der overholder alle reglerne — det hurtige program kunne ikke. Ingen ændringer af opsætningen var nødvendige.`
                            : `Løseren har forbedret programmet på ${svar.sekunder} s (score ${sammenlign.score} → ${opt.score}; lavere er bedre).`;
                        tilstand.fortryd = { projekt: foerP, efter: projekt, tekst };
                        tilstand.forslag = { tekst, ikkePlaceret: [], kilde: 'loeser' };
                        if (kp) { kp.projekt = projekt; kp.forbedret = tekst; }
                        if (loestKort) { kp.beslutninger = { kort: [], brud: 0, fraLoeser: true }; kp.varianter = null; }
                    } else {
                        const tekst = valg === 'beholdt-fejl'
                            ? `Løseren fandt en plan med bedre score, men flere fejl i Tjek end programmet — programmet er beholdt.`
                            : `Løseren fandt ikke en bedre plan end programmet på ${svar.sekunder} s — det er beholdt.`;
                        tilstand.forslag = { tekst, ikkePlaceret: [], kilde: 'loeser' };
                        if (kp) kp.forbedret = tekst;
                    }
                    render();
                    return;
                }
                tilstand.forslag = { tekst: `Løseren fandt en plan med score ${opt.score} på ${svar.sekunder} s (${harProgram ? 'dit program' : 'hurtigt forslag'}: ${sammenlign.score}; lavere er bedre).${bedre ? '' : ' Den er ikke bedre end din — dit program står først.'} Bladr med ◀ ▶ og vælg "Brug dette".`, ikkePlaceret: [] };
                tilstand.alternativer = { liste, index: 0, foer };
                planHandlers.visAlternativ();
            };
            if (aendring === 'aendret') {
                // Brugeren har flyttet, låst eller rettet opsætningen, mens løseren regnede: intet overskrives uden et valg
                tilstand.ventendeOptimering = lovlig ? visLoeserensPlan : null;
                meld(lovlig
                    ? `Løseren er færdig (${Math.round(svar.sekunder)} s), men du har ændret projektet, mens den regnede. Dens plan er derfor IKKE lagt ind. Den bygger på projektet, som det var, da løseren gik i gang — viser du den alligevel, beholder låste kampe deres tid, og "Fortryd" bringer dig tilbage til din nuværende plan.`
                    : 'Løseren blev færdig uden en plan, og du har ændret projektet imens. Din plan er ikke rørt — lad løseren regne igen på det, du har nu.',
                { handlinger: lovlig ? [{ tekst: 'Vis løserens plan alligevel', type: 'vis-ventende' }, { tekst: 'Kassér løserens plan', type: 'kasser-ventende' }] : [] });
                render();
                return;
            }
            if (lovlig) visLoeserensPlan();
            else if (svar.status === 'INFEASIBLE' || (svar.status === 'UNKNOWN' && svar.elastisk?.tider)) {
                // UNKNOWN: løseren nåede hverken en lovlig plan eller et bevis, men har lavet planen med færrest brud
                // (Jespers prod-test 2026-10-12: før fik brugeren intet ud af kørslen)
                const uafgjort = svar.status === 'UNKNOWN';
                // Ingen lovlig plan. Programmet, brugeren har, røres ikke (Fable-gennemgangen 2026-10-10, V1): diagnosen,
                // planen med færrest brud og beslutningskortene vises i panelet. Er programmet lavet med "Lav kampprogram",
                // står kortene der allerede; er det brugerens eget (TP's tider, rettet i hånden), er de et tilbud.
                const diag = diagnoseTekst(svar.diagnose, projekt.opsaetning.dage.map((d) => d.dato));
                const fejlNu = tjekPlan(projekt).antal.fejl;
                let kp = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
                if (!fejlNu && harProgram) {
                    // Tjek godkender programmet: så er løseren og Tjek uenige om en regel — programmet beholdes
                    const tekst = 'Løseren fandt ingen anden plan, der overholder alle de hårde regler. Dit program har 0 fejl i Tjek og er beholdt.';
                    tilstand.forslag = { tekst, ikkePlaceret: [], kilde: 'loeser' };
                    if (kp) kp.forbedret = tekst;
                    render();
                    return;
                }
                const handlinger = [...diag.handlinger];
                if (!kp) {
                    handlinger.push({ tekst: 'Lav kampprogram med forslag til ændringer', type: 'lav-kampprogram' });
                    kp = tilstand.kampprogram = { projekt, foer: projekt, valg: null, beslutninger: { kort: [], brud: fejlNu }, udfoert: [], beholdt: [], egetProgram: true };
                }
                kp.note = uafgjort
                    ? `Løseren fandt ingen plan, der overholder alle de hårde regler, på ${svar.sekunder} s — og nåede ikke at afgøre, om der findes en. Prøv med længere tid, eller brug ændringerne herunder.`
                    : `Løseren kunne bevise, at der ikke findes en plan, der overholder alle de hårde regler. Årsag: ${diag.tekst}`;
                kp.handlinger = uafgjort ? handlinger.filter((h) => h.type === 'lav-kampprogram') : handlinger;
                kp.elastisk = null;
                tilstand.forslag = { tekst: '', ikkePlaceret: kp.egetProgram ? [] : katFelter(projekt, projekt.sidsteForslag?.ikkePlaceret || []), kilde: 'graadig', handlinger };
                if (svar.elastisk?.tider) {
                    // Sikkerhedsnet: løserens bud vises kun, hvis det ikke har flere fejl i Tjek end programmet, brugeren
                    // allerede har (en kort regnetid kan give et dårligere bud end det hurtige program). Før blev antal
                    // brudte regler sammenlignet med antal fejl — to forskellige ting (gennemgangen 2026-10-17)
                    const plan = planFraSvar(udgangspunkt, svar.elastisk);
                    if (visPlanMedFaerrestBrud(tjekPlan({ ...projekt, plan: flettetPlan(projekt, plan) }).antal.fejl, fejlNu)) {
                        tilstand.kampprogram.elastisk = { plan, tekster: brudTekster(svar.elastisk.brud, udgangspunkt) };
                    }
                }
                render();
            } else {
                // Står kampprogrammets panel åbent, vises beskeden dér — ellers forsvandt den bag kortene (prod-test 2026-10-12)
                meld(`${svar.besked || 'Løseren fandt ingen plan inden for tiden.'} Prøv med længere tid, eller brug "Lav forslag".`);
                render();
            }
        } catch (err) {
            faerdig();
            const kpF = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
            if (kpF && !proeve && !afbryd?.signal.aborted) kpF.loeserFejl = true;
            meld(afbryd?.signal.aborted
                ? 'Du opgav at vente på løseren. Din plan er ikke rørt.'
                : `Løseren gav ingen plan: ${err.message || err}. "Lav forslag" og "Alternativer" virker uden den.`);
            render();
        }
    },

    // Forslag, der får kabalen til at gå op: færre Swiss-runder eller to dage — afprøvet med planlæggeren
    findNedskaering() {
        const regnskab = kapacitetsRegnskab(projekt);
        const alle = alleNedskaeringer(projekt);
        // Kun forslag, der faktisk giver færre regelbrud — et forslag, der intet ændrer, er støj
        const liste = alle.filter((f) => f.loest || f.brudEfter < f.brudFoer);
        let besked = '';
        if (!liste.length) besked = alle.length
            ? 'Færre runder eller spil over to dage giver ikke færre regelbrud her. Brug løsningsforslagene ovenfor i stedet.'
            : swissKandidater(projekt).length
                ? 'Planlæggeren kan lægge alle kampe uden regelbrud, som opsætningen er nu — tryk "Lav forslag".'
                : 'Kampene kommer fra TP\'s lodtrækning, så planneren kan ikke selv ændre antallet. Sæt kategorierne til "Swiss Ladder" eller "automatisk" under Rækker og kategorier — eller ret lodtrækningen i TP.';
        tilstand.nedskaering = { liste, regnskab, besked };
        render();
    },
    brugNedskaering(index) {
        const f = tilstand.nedskaering?.liste[index];
        if (!f) return;
        const r = anvendNedskaering(projekt, f);
        const brud = [...r.forslag.brud, ...r.forslag.ikkePlaceret];
        tilstand.nedskaering = null;
        tilstand.alternativer = null;
        tilstand.forslag = {
            tekst: `"${f.navn}" er taget i brug: ${f.kampeFoer} → ${r.projekt.kampe.length} kampe, og alle har tid${brud.length ? `, men ${brud.length} med regelbrud.` : ' uden regelbrud.'} ${f.spillereUnderKravEfter} spillere får færre kampe end reglementets minimum — se advarslerne i Tjek. Rundetallene står nu på kategorierne under Turneringen.`,
            ikkePlaceret: katFelter(r.projekt, brud),
        };
        saet({ ...r.projekt, sidsteForslag: { ikkePlaceret: brud } });
    },
    lukNedskaering() { tilstand.nedskaering = null; render(); },

    // Knapperne under løserens diagnose: ret rækkens indstilling og optimér igen
    // kilde: hvor knappen blev tegnet — panelets diagnose ('kp'), panelets besked ('melding') eller linjen under gitteret.
    // Før slog alle op i tilstand.forslag, så en knap i panelet kunne udføre en anden handling (gennemgangen 2026-10-17)
    diagnoseHandling(index, kilde = null) {
        const kp = tilstand.kampprogram;
        const liste = kilde === 'kp' ? kp?.handlinger : kilde === 'melding' ? kp?.melding?.handlinger : tilstand.forslag?.handlinger;
        const h = liste?.[index];
        if (!h || tilstand.optimerer || tilstand.arbejder) return;
        if (kp) kp.melding = null;
        if (h.type === 'lav-kampprogram') {
            // Brugerens eget program skiftes først ud nu, hvor der er valgt — "Fortryd" i panelet bringer det tilbage
            tilstand.forslag = null;
            planHandlers.lavKampprogram({ fastKamplaengde: true });
            return;
        }
        if (h.type === 'vis-ventende' || h.type === 'kasser-ventende') {
            const vis = h.type === 'vis-ventende' ? tilstand.ventendeOptimering : null;
            tilstand.ventendeOptimering = null;
            tilstand.forslag = null;
            if (vis) vis(); else render();
            return;
        }
        tilstand.forslag = null;
        saetOpsaetning(h.opsaetning ? store.opdaterOpsaetning(projekt, h.opsaetning) : store.opdaterRaekke(projekt, h.raekke, h.aendring));
        planHandlers.optimer();
    },

    async stopOptimer() {
        if (!tilstand.optimerer || !tilstand.optimerJob || tilstand.optimerStopper) return;
        tilstand.optimerStopper = true;
        render();
        // Står vi stadig i kø, findes jobbet ikke hos løseren endnu: så er "Stop" at opgive ventetiden
        try { if (!(await stopLoeser(tilstand.optimerJob))) tilstand.optimerAfbryd?.abort(); } catch { /* svaret på optimer() afgør resten */ }
    },

    // Alternative forslag: bladr mellem dem (planen skiftes med det samme, så
    // gitteret viser forslaget), "Brug dette" beholder det, "Fortryd" går tilbage.
    lavAlternativer() {
        const t0 = performance.now();
        const liste = lavAlternativer(projekt);
        const ms = Math.round(performance.now() - t0);
        if (!liste.length) { visBesked('Kunne ikke lave forslag.', true); return; }
        tilstand.forslag = { tekst: `${liste.length} forskellige forslag lavet på ${ms} ms. Bladr med ◀ ▶ og vælg "Brug dette".`, ikkePlaceret: [] };
        tilstand.alternativer = { liste, index: 0, foer: { ...projekt.plan } };
        planHandlers.visAlternativ();
    },
    visAlternativ() {
        const alt = tilstand.alternativer;
        const a = alt.liste[alt.index];
        const nyt = store.anvendForslag(projekt, a);
        const t = tjekPlan(nyt);
        alt.fejl = t.antal.fejl;
        alt.advarsler = t.antal.advarsel;
        saet(nyt);
    },
    bladreAlternativ(retning) {
        const alt = tilstand.alternativer;
        if (!alt) return;
        alt.index = Math.max(0, Math.min(alt.liste.length - 1, alt.index + retning));
        planHandlers.visAlternativ();
    },
    brugAlternativ() {
        const alt = tilstand.alternativer;
        if (!alt) return;
        const a = alt.liste[alt.index];
        const katMap = new Map(projekt.kampe.map((k) => [k.id, k]));
        const brud = [...(a.brud || []), ...a.ikkePlaceret];
        tilstand.forslag = {
            kilde: a.navn.startsWith('Optimeret') ? 'loeser' : 'graadig',
            tekst: `Forslaget "${a.navn}" er valgt: alle ${Object.keys(a.plan).length} kampe har tid${brud.length ? `, ${brud.length} med regelbrud — se forslagene nedenfor og Tjek.` : ' uden regelbrud.'}`,
            ikkePlaceret: brud.map((x) => ({ ...x, kategori: katMap.get(x.id)?.kategori || '', navn: katMap.get(x.id)?.navn || x.id })),
        };
        tilstand.alternativer = null;
        saet({ ...projekt, sidsteForslag: { ikkePlaceret: brud } });
    },
    fortrydAlternativ() {
        const alt = tilstand.alternativer;
        if (!alt) return;
        tilstand.alternativer = null;
        tilstand.forslag = null;
        saet({ ...projekt, plan: alt.foer });
    },
};

const tjekHandlers = {
    visKampe(ids, dag) {
        const foerste = ids.find((id) => projekt.plan[id]);
        tilstand.dag = dag || (foerste ? projekt.plan[foerste].dag : tilstand.dag);
        tilstand.fremhaev = ids;
        tilstand.valgtKamp = null;
        tilstand.valgtIds = null;
        tilstand.filter = '';
        tilstand.soeg = '';
        tilstand.visning = 'gitter';
        vaelgFane('plan');
    },
    kvitter(noegle, vaerdi) { saet(store.kvitter(projekt, noegle, vaerdi)); },
    kvitterAlle(noegler) { saet(noegler.reduce((p, n) => store.kvitter(p, n, true), projekt)); },
};

// Problemerne (Tjek) vises inde i trin 3
planHandlers.tjek = tjekHandlers;

// Lukkes siden, mens løseren regner, får den besked med det samme (ellers opdager den det selv efter ca. 30 s)
window.addEventListener('pagehide', () => { if (tilstand.optimerer && tilstand.optimerJob) stopVedLukning(tilstand.optimerJob); });

tilstand.fane = !projekt ? 'fil' : Object.keys(projekt.plan).length ? 'plan' : 'opsaetning';
for (const knap of faneKnapper) { const aktiv = knap.dataset.fane === tilstand.fane; knap.classList.toggle('er-aktiv', aktiv); knap.setAttribute('aria-selected', String(aktiv)); }
for (const [n, sektion] of Object.entries(sektioner)) sektion.hidden = n !== tilstand.fane;

if (ryddet) besked = { tekst: `Projektet${ryddet.navn ? ` "${ryddet.navn}"` : ''} er slettet fra browseren: det indeholdt spillernes navne og havde ikke været brugt i 60 dage. Har du gemt en projektfil, kan du åbne den her.`, fejl: false };
if (gemtVedStart.fejl) besked = { tekst: `Det projekt, der lå gemt i browseren, kunne ikke åbnes: ${gemtVedStart.fejl} Det bliver liggende, til du åbner en ny fil.`, fejl: true };
try { render(); } catch (err) {
    console.error(err);
    projekt = null; // det gemte bliver liggende i browseren, til brugeren åbner noget nyt
    besked = { tekst: `Det gemte projekt kunne ikke vises (${err.message || err}). Åbn .TP-filen eller projektfilen igen.`, fejl: true };
    render();
}
