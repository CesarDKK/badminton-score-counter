// Klient til CP-SAT-løseren (planner/solver, Google OR-Tools).
//
// bygProblem() oversætter projektet til et rent planlægningsproblem: kamp-id'er,
// spillere som løbenumre, tilladte starttider, kapacitet pr. slot, konfliktpar
// og vægte. Der sendes INGEN navne, klubber, fødselsdatoer eller e-mails —
// løseren har ikke brug for dem. Al regelkendskab (tidsvinduer, pauser, hvem der
// kan dele spillere) ligger her i JS, så løseren kun kender tal og par.
import { minutter, klokkeFraMinutter } from './tp-reader.js';
import { slotsForDag, puljeKapacitet, puljeFor, katKonflikt, swissSpaend } from './kapacitet.js';
import { lavRegelmodel, VARIGHEDER, swissMaxSpaend } from './regelmodel.js';
import { vaegteFor, SAENKET_NET } from './kriterier.js';
import { INGEN_PAUSE } from './regler.js';

const DAG_MIN = 1440;

/**
 * Bygger problemet til løseren. Tiden er global: T = dagIndex * 1440 + startminut,
 * så "afstand mellem to kampe" virker på tværs af dage uden særbehandling.
 * @param {object} projekt
 * @param {object} [hintPlan]  en lovlig plan (fra lavForslag) som startløsning
 * @param {string} [kunDag]  løseren arbejder kun på denne dag (Jesper 2026-10-18: "fix kun søndag"): kampe på de andre
 *                           dage holdes på deres tid som låste — løseren kender dem stadig, så spillere, der spiller begge
 *                           dage, pausen og varighederne regnes rigtigt — og kampene uden tid lægges på dagen, hvis rækken
 *                           spiller den
 */
export function bygProblem(projekt, hintPlan = null, { stabil = null, kunDag = null } = {}) {
    // Reglernes byggesten kommer fra regelmodellen — de samme, som Tjek og planlæggeren bruger
    const M = lavRegelmodel(projekt);
    const { slotMin, dage, kampMap, kat, raekke, kanDeleSpillere, alleForfaedre, maxPrDag } = M;
    const laast = new Set(projekt.laast || []);
    const dagIndex = new Map(dage.map((d, i) => [d.dato, i]));

    // Puljer: rækker med reserverede baner har egen pulje (altid), resten deler 'faelles'
    const puljeForRaekke = (r) => (r?.reserveredeBaner > 0 ? r.id : 'faelles');
    const kapacitet = {}; // pulje → [{ t, baner }]
    dage.forEach((dag, di) => {
        for (const slot of slotsForDag(dag, slotMin)) {
            const t = di * DAG_MIN + minutter(slot);
            const kap = puljeKapacitet(dag, slot, projekt.raekker, slotMin);
            (kapacitet.faelles = kapacitet.faelles || []).push({ t, baner: kap.faelles });
            for (const r of projekt.raekker) {
                if (!(r.reserveredeBaner > 0)) continue;
                (kapacitet[r.id] = kapacitet[r.id] || []).push({ t, baner: kap.reserveret.get(r.id) || 0 });
            }
        }
    });

    const kampe = [];
    const indeks = new Map();
    for (const k of projekt.kampe) {
        const r = raekke(k);
        if (!r) continue;
        let tilladte = [];
        const p = projekt.plan[k.id];
        const fast = laast.has(k.id) || (kunDag && p && p.dag !== kunDag);
        if (fast && p && dagIndex.has(p.dag)) {
            tilladte = [dagIndex.get(p.dag) * DAG_MIN + minutter(p.slot)];
        } else {
            const rDage = r.dage || [];
            for (const dato of kunDag && rDage.includes(kunDag) ? [kunDag] : rDage) {
                const dag = dage.find((d) => d.dato === dato);
                if (!dag) continue;
                const v = M.raekkeVindue(r, dag);
                for (const slot of slotsForDag(dag, slotMin)) {
                    const m = minutter(slot);
                    if (M.iVindue(v, m) && !M.kampForbud(k, dato, m)) tilladte.push(dagIndex.get(dato) * DAG_MIN + m); // inkl. E- og senior-reglerne for dagen
                }
            }
        }
        // En låst kamp uden for rækkens tidsrum ligger på de fælles baner (rækkens egne findes kun i tidsrummet)
        let pulje = puljeForRaekke(r);
        if (pulje !== 'faelles' && fast && p && dagIndex.has(p.dag)) pulje = puljeFor(r.id, puljeKapacitet(dage[dagIndex.get(p.dag)], p.slot, projekt.raekker, slotMin).reserveret);
        indeks.set(k.id, kampe.length);
        kampe.push({
            id: k.id, raekke: r.id, pulje, halv: !!kat(k)?.halvBane, tilladte,
            erFinale: k.rundeNavn === 'Finale',
            hint: hintPlan?.[k.id] && dagIndex.has(hintPlan[k.id].dag) ? dagIndex.get(hintPlan[k.id].dag) * DAG_MIN + minutter(hintPlan[k.id].slot) : null,
        });
    }

    // Til diagnosen ("hvorfor findes der ingen plan?"): hvad rækken måtte, hvis dens eget tidsrum eller dens
    // dage ikke gjaldt. Løseren holder begge dele hårdt, mens Tjek kun advarer — så de skal kunne udpeges.
    // Rækker med reserverede baner er ikke med: deres egne baner findes kun i tidsrummet på rækkens dage.
    // E- og senior-rækker: nogle kampe må ikke ligge på alle rækkens tider (kampForbud — fx kun semifinaler og finaler
    // på sidste dag). De bredere tider nedenfor gælder pr. række, så undtagelserne følger med pr. kamp:
    // [[kampindeks, [tider]]] (Fable-gennemgangen 2026-10-10, M2)
    const forbudt = (r, tider) => {
        if (r.raekke !== 'E' && !M.kunFinalerunderPaaFinaledagen(r)) return [];
        const ud = [];
        kampe.forEach((x, i) => {
            if (x.raekke !== r.id || x.tilladte.length === 1) return;
            const k = M.kampMap.get(x.id);
            const nej = tider.filter((t) => M.kampForbud(k, dage[Math.floor(t / DAG_MIN)].dato, t % DAG_MIN));
            if (nej.length) ud.push([i, nej]);
        });
        return ud;
    };
    const medForbudt = (r, alt) => { const f = forbudt(r, alt.tilladte); return f.length ? { ...alt, forbudt: f } : alt; };
    const alternativer = [];
    for (const r of projekt.raekker) {
        if (r.reserveredeBaner > 0) continue;
        const egne = kampe.map((k, i) => (k.raekke === r.id ? i : -1)).filter((i) => i >= 0);
        if (!egne.length) continue;
        const tider = (datoer, medTidsrum) => {
            const ud = [];
            for (const dag of dage) {
                if (!datoer.includes(dag.dato)) continue;
                const v = medTidsrum ? M.raekkeVindue(r, dag) : M.aargangsVindue(r, dag);
                for (const slot of slotsForDag(dag, slotMin)) { const m = minutter(slot); if (M.iVindue(v, m)) ud.push(dagIndex.get(dag.dato) * DAG_MIN + m); }
            }
            return ud;
        };
        if (r.tidligst || r.senest) alternativer.push(medForbudt(r, { regel: 'tidsrum', raekke: r.id, kampe: egne, tilladte: tider(r.dage || [], false) }));
        if ((r.dage || []).length < dage.length) alternativer.push(medForbudt(r, { regel: 'dage', raekke: r.id, kampe: egne, tilladte: tider(dage.map((d) => d.dato), true) }));
    }

    // Til planen med færrest regelbrud (når der ingen lovlig plan er): de tider, hver række kunne bruge, hvis den
    // brød sit eget tidsrum, årgangens tidsvindue eller sine dage. Løseren prissætter hvert brud (solver.py).
    const elastisk = [];
    for (const r of projekt.raekker) {
        const ud = { raekke: r.id, tidsrum: [], tidsvindue: [], dage: [] };
        for (const dag of dage) {
            const egen = (r.dage || []).includes(dag.dato);
            const av = M.aargangsVindue(r, dag), rv = M.raekkeVindue(r, dag);
            for (const slot of slotsForDag(dag, slotMin)) {
                const m = minutter(slot), t = dagIndex.get(dag.dato) * DAG_MIN + m;
                if (egen) { if (!M.iVindue(rv, m)) (M.iVindue(av, m) ? ud.tidsrum : ud.tidsvindue).push(t); }
                else if (M.iVindue(av, m)) ud.dage.push(t);
            }
        }
        if (!ud.tidsrum.length && !ud.tidsvindue.length && !ud.dage.length) continue;
        const f = forbudt(r, [...ud.tidsrum, ...ud.tidsvindue, ...ud.dage]);
        elastisk.push(f.length ? { ...ud, forbudt: f } : ud);
    }

    // Swiss-runder uden kendte spillere: runde r+1 afhænger af hele runde r (afhaengerAf), så runderne ligger i rækkefølge.
    // Er runderne sammenhængende, følger en pause mellem runde r og r+2 af pauserne til runden imellem — og ligger alle
    // de ukendte runder på én dag, ændrer de midterste hverken, hvornår spillerne kommer, eller hvornår de går. De sendes
    // derfor ikke med i konflikterne og spænd-grupperne (varighed, ventetid, tid i hallen): det gør modellen meget mindre
    // (gennemgangen 2026-10-17). Første ukendte runde er med, for en oversidder i runde 1 kommer først til der.
    const swissDraw = new Map(); // draw → { runder, foerste, sidste (ukendte), dage }
    for (const k of projekt.kampe) {
        if (k.fase !== 'swiss' || !indeks.has(k.id)) continue;
        const d = swissDraw.get(k.tpRef.draw) || { runder: new Set(), foerste: Infinity, sidste: -Infinity, dage: new Set() };
        d.runder.add(k.runde);
        if (!k.spillere.length) {
            d.foerste = Math.min(d.foerste, k.runde);
            d.sidste = Math.max(d.sidste, k.runde);
            for (const t of kampe[indeks.get(k.id)].tilladte) d.dage.add(Math.floor(t / DAG_MIN));
        }
        swissDraw.set(k.tpRef.draw, d);
    }
    const sammenhaengende = (d) => d.runder.size === Math.max(...d.runder) - Math.min(...d.runder) + 1;
    const swissMidt = (k) => {
        if (k.fase !== 'swiss' || k.spillere.length) return false;
        const d = swissDraw.get(k.tpRef.draw);
        return d.dage.size === 1 && sammenhaengende(d) && k.runde !== d.foerste && k.runde !== d.sidste;
    };
    const runderImellem = (a, b) => a.fase === 'swiss' && b.fase === 'swiss' && a.tpRef.draw === b.tpRef.draw
        && Math.abs(a.runde - b.runde) >= 2 && sammenhaengende(swissDraw.get(a.tpRef.draw));

    // Afhængigheder: efterfølger skal starte mindst ét slot senere
    const foer = [];
    for (const k of projekt.kampe) for (const dep of k.afhaengerAf) if (indeks.has(k.id) && indeks.has(dep)) foer.push([indeks.get(dep), indeks.get(k.id), slotMin]);

    // Konfliktpar: to kampe med en fælles (mulig) spiller skal ligge mindst varighed + pause fra hinanden
    const prSpiller = new Map();
    for (const k of projekt.kampe) {
        if (!indeks.has(k.id)) continue;
        for (const s of k.muligeSpillere) { if (!prSpiller.has(s)) prSpiller.set(s, []); prSpiller.get(s).push(k); }
    }
    const par = new Map(); // "i|j" → gab (minutter)
    for (const liste of prSpiller.values()) {
        for (let i = 0; i < liste.length; i += 1) for (let j = i + 1; j < liste.length; j += 1) {
            const a = liste[i], b = liste[j];
            if (!kanDeleSpillere(a, b) || runderImellem(a, b)) continue;
            const udenPause = a.fase === 'swiss' && b.fase === 'swiss' && a.tpRef.draw === b.tpRef.draw && kat(a)?.swissUdenPause;
            const mr = M.mellemrum(a, b);
            const gab = udenPause ? slotMin : Math.max(slotMin, mr.varighed + mr.pause);
            const ia = indeks.get(a.id), ib = indeks.get(b.id);
            const n = ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`;
            if (!par.has(n) || par.get(n) < gab) par.set(n, gab);
        }
    }
    const konflikter = [];
    for (const [n, gab] of par) {
        const [i, j] = n.split('|').map(Number);
        const a = kampMap.get(kampe[i].id), b = kampMap.get(kampe[j].id);
        // Ordnet par: den ene bygger på den anden → ingen valgfri rækkefølge
        if (alleForfaedre(b.id).has(a.id)) konflikter.push([i, j, gab, 1]);
        else if (alleForfaedre(a.id).has(b.id)) konflikter.push([j, i, gab, 1]);
        else konflikter.push([i, j, gab, 0]);
    }

    // Anti-samtidighed (valgfri): HS/HD, DS/DD, MD i samme række ikke i samme slot
    const ikkeSamtidig = [];
    if (M.antiSamtidighed) {
        const prRaekke = new Map();
        for (const k of projekt.kampe) { if (!indeks.has(k.id)) continue; const rid = kat(k)?.raekke; if (!prRaekke.has(rid)) prRaekke.set(rid, []); prRaekke.get(rid).push(k); }
        for (const liste of prRaekke.values()) for (let i = 0; i < liste.length; i += 1) for (let j = i + 1; j < liste.length; j += 1) {
            if (katKonflikt(kat(liste[i])?.kat, kat(liste[j])?.kat)) ikkeSamtidig.push([indeks.get(liste[i].id), indeks.get(liste[j].id)]);
        }
    }

    // Max varighed pr. række og dag (regelmodellens VARIGHEDER: singlerne U9 4 t/U11 6 t, doublerne U9 4 t/U11 3 t, hele
    // U9-rækken 5 t): én gruppe pr. række og art, hvis første-til-sidste kamp samme dag højst må være graense minutter.
    const haltid = [];
    const prKendt = new Map();
    for (const k of projekt.kampe) { if (!indeks.has(k.id)) continue; for (const sp of k.spillere) { if (!prKendt.has(sp)) prKendt.set(sp, []); prKendt.get(sp).push(k); } }
    {
        const prRaekke = new Map();
        for (const k of projekt.kampe) {
            if (!indeks.has(k.id) || swissMidt(k)) continue;
            for (const g of M.varighedsGraenser(k)) {
                const n = `${raekke(k).id}|${g.art}`;
                if (!prRaekke.has(n)) prRaekke.set(n, { kampe: [], graense: g.graense, raekke: raekke(k).id, art: g.art });
                prRaekke.get(n).kampe.push(indeks.get(k.id));
            }
        }
        for (const h of prRaekke.values()) if (h.kampe.length > 1) haltid.push(h);
    }

    // Spillernes ophold (som regelmodel.spillerOphold, Tjek og kriterierne): pr. spiller de kampe, spilleren er i hallen
    // til — kendte kampe og Swiss-runder for alle i lodtrækningen (de midterste runder springes over, se swissMidt).
    // Ens grupper slås sammen med en vægt (antal spillere).
    const opholdsGrupper = (medKamp) => {
        const prSpiller = new Map();
        for (const k of projekt.kampe) {
            if (!indeks.has(k.id) || !medKamp(k) || swissMidt(k)) continue;
            const hvem = k.fase === 'swiss' && !k.spillere.length ? k.muligeSpillere : k.spillere;
            for (const s of hvem) { if (!prSpiller.has(s)) prSpiller.set(s, []); prSpiller.get(s).push(indeks.get(k.id)); }
        }
        const ud = new Map();
        for (const liste of prSpiller.values()) {
            if (liste.length < 2) continue;
            const n = [...liste].sort((a, b) => a - b).join(',');
            const g = ud.get(n) || { kampe: liste, vaegt: 0 };
            g.vaegt += 1;
            ud.set(n, g);
        }
        return [...ud.values()];
    };
    // Ventetid (blødt): hver spillers ophold — før kendte kampe pr. spiller plus hver Swiss-lodtrækning for sig, vægtet med
    // antal spillere; det stemte ikke med kriteriet, så en "optimeret" plan kunne få en dårligere score (gennemgangen)
    const spillerGrupper = opholdsGrupper(() => true);
    // Tid i hallen for U9/U11 (blødt, kriteriet "halTid"): de samme ophold, kun for U9/U11
    const halTid = opholdsGrupper((k) => SAENKET_NET.has(raekke(k)?.aargang));

    // Kampe i træk (blødt, kriteriet "kampeITraek"): hver kendt spillers kampe — løseren straffer par i nabo-slots
    const traek = [...prKendt.values()].filter((l) => l.length > 1).map((l) => l.map((k) => indeks.get(k.id)));
    // Lange huller (blødt, kriteriet "langeHuller"): som kampe i træk — men ikke for spillere, der også spiller Swiss-runder,
    // hvor de ikke kendes endnu. Deres kendte kampe alene ser ud til at have et hul, som runderne fylder (Jesper
    // 2026-10-17); deres tid i hallen dækkes af ventetid- og halTid-grupperne, der tæller runderne med.
    const iSwiss = new Set(projekt.kampe.filter((k) => k.fase === 'swiss' && !k.spillere.length && indeks.has(k.id)).flatMap((k) => k.muligeSpillere));
    const huller = [...prKendt.entries()].filter(([s, l]) => l.length > 1 && !iSwiss.has(s)).map(([, l]) => l.map((k) => indeks.get(k.id)));

    // Ventetid før cupkampe (blødt, kriteriet "cupVent"): [cupkamp, [kampe den bygger på]] — kun når de altid ligger
    // samme dag: rækken spiller én dag (max dage 1), eller alle kan kun ligge på én og samme dag. En cup dagen efter
    // puljerne tæller ikke (som i kriterier.js). Løseren regner i minutter på dagen.
    const cupVent = [];
    {
        const dagene = (i) => new Set(kampe[i].tilladte.map((t) => Math.floor(t / DAG_MIN)));
        for (const k of projekt.kampe) {
            if (k.fase !== 'cup' || !indeks.has(k.id) || !k.afhaengerAf.length || !k.afhaengerAf.every((d) => indeks.has(d))) continue;
            const b = indeks.get(k.id), deps = k.afhaengerAf.map((d) => indeks.get(d));
            const r = raekke(k);
            const enDag = r && M.maxDageFor(r) === 1 && k.afhaengerAf.every((d) => raekke(kampMap.get(d))?.id === r.id);
            const db = dagene(b);
            const sammeDag = db.size === 1 && deps.every((d) => { const dd = dagene(d); return dd.size === 1 && [...dd][0] === [...db][0]; });
            if (enDag || sammeDag) cupVent.push([b, deps]);
        }
    }

    // Sænket net (blødt, kriteriet "saenketNet"): U9/U11's kampe og de øvrige — løseren straffer overlappet pr. dag
    const nethoejde = { saenket: [], normal: [] };
    for (const k of projekt.kampe) {
        if (!indeks.has(k.id)) continue;
        const aargang = raekke(k)?.aargang;
        if (aargang) (SAENKET_NET.has(aargang) ? nethoejde.saenket : nethoejde.normal).push(indeks.get(k.id));
    }

    // Puljerunder i takt (blødt, kriteriet "puljerunderSpredt"): pr. kategori puljekampene pr. runde, runde 1 først
    const puljerunder = [];
    {
        const prKat = new Map();
        for (const k of projekt.kampe) {
            if (k.fase !== 'pulje' || !indeks.has(k.id) || !k.runde) continue;
            if (!prKat.has(k.kategori)) prKat.set(k.kategori, new Map());
            const r = prKat.get(k.kategori);
            if (!r.has(k.runde)) r.set(k.runde, []);
            r.get(k.runde).push(indeks.get(k.id));
        }
        for (const runder of prKat.values()) {
            const liste = [...runder.entries()].sort(([a], [b]) => a - b).map(([, ids]) => ids);
            if (liste.length > 1) puljerunder.push(liste);
        }
    }

    // Max dage pr. række
    const maxDage = projekt.raekker.filter((r) => M.maxDageFor(r) && (r.dage || []).length > M.maxDageFor(r))
        .map((r) => ({ raekke: r.id, max: M.maxDageFor(r), kampe: kampe.map((k, i) => (k.raekke === r.id ? i : -1)).filter((i) => i >= 0) }));

    // Max kampe pr. spiller pr. dag
    // Spillere med en strengere grænse end turneringens (senior på én dag: 10 i stedet for 12) får deres egen gruppe
    // Swiss-runde 2+ tæller én kamp for hver deltager (alle spiller hver runde) — én repræsentant pr. runde, da rundens
    // kampe ligger samlet (som Tjek og planlæggeren tæller)
    const prSikker = new Map([...prKendt].map(([sp, l]) => [sp, [...l]]));
    {
        const runder = new Map(); // draw|runde → første kamp
        for (const k of projekt.kampe) {
            if (k.fase !== 'swiss' || k.spillere.length || !indeks.has(k.id)) continue;
            const n = `${k.tpRef.draw}|${k.runde}`;
            if (runder.has(n)) continue;
            runder.set(n, k);
            for (const sp of k.muligeSpillere) { if (!prSikker.has(sp)) prSikker.set(sp, []); prSikker.get(sp).push(k); }
        }
    }
    const mangeKampe = [], egenGraense = [];
    for (const l of prSikker.values()) {
        const graense = M.maxPrDagForKampe(l);
        if (l.length <= graense) continue;
        if (graense === maxPrDag) mangeKampe.push(l.map((k) => indeks.get(k.id)));
        else egenGraense.push({ kampe: l.map((k) => indeks.get(k.id)), max: graense, regel: 'maxKampe' });
    }

    // Senior E/M: max kampe pr. kategori pr. spiller pr. dag, og kvartfinalen ikke samme dag som kategoriens
    // semifinale eller finale (de to må gerne dele dag)
    const maxPrGruppe = [], ikkeSammeDag = [];
    {
        const prSpillerKat = new Map();
        const finaler = new Map(); // kategori → { Kvartfinale: [i], Semifinale: [i], Finale: [i] }
        for (const k of projekt.kampe) {
            if (!indeks.has(k.id) || !M.seniorEM(raekke(k))) continue;
            for (const s of k.spillere) { const n = `${s}|${k.kategori}`; if (!prSpillerKat.has(n)) prSpillerKat.set(n, []); prSpillerKat.get(n).push(indeks.get(k.id)); }
            if (M.erFinalerunde(k)) {
                if (!finaler.has(k.kategori)) finaler.set(k.kategori, { Kvartfinale: [], Semifinale: [], Finale: [] });
                finaler.get(k.kategori)[k.rundeNavn].push(indeks.get(k.id));
            }
        }
        maxPrGruppe.push(...egenGraense);
        for (const liste of prSpillerKat.values()) if (liste.length > M.regler.seniorMaxPrKategori) maxPrGruppe.push({ kampe: liste, max: M.regler.seniorMaxPrKategori });
        for (const f of finaler.values()) for (const a of f.Kvartfinale) for (const b of [...f.Semifinale, ...f.Finale]) ikkeSammeDag.push([a, b]);
    }

    // Swiss-runden spilles samlet (regelmodel.swissMaxSpaend): rundens kampe højst `spaend` minutter fra hinanden. Spænder
    // rækken over flere dage, gælder den dag med flest baner (det strengeste). Starttider, hvorfra runden må strække sig
    // længere (spærrede baner, en dag med færre baner — kapacitet.swissSpaend, som Tjek), sendes som spaendFra: [[t, spænd]].
    const swissSamlet = [];
    {
        const runder = new Map();
        for (const k of projekt.kampe) {
            if (k.fase !== 'swiss' || !indeks.has(k.id)) continue;
            const n = `${k.tpRef.draw}|${k.runde}`;
            if (!runder.has(n)) runder.set(n, []);
            runder.get(n).push(k);
        }
        for (const liste of runder.values()) {
            if (liste.length < 2) continue;
            const r = raekke(liste[0]);
            const baner = Math.max(1, ...dage.filter((d) => (r?.dage || []).includes(d.dato)).map((d) => d.baner || 0));
            const halv = !!kat(liste[0])?.halvBane;
            const spaend = swissMaxSpaend(liste.length, halv, baner, slotMin);
            const spaendFra = [...new Set(liste.flatMap((k) => kampe[indeks.get(k.id)].tilladte))].sort((a, b) => a - b)
                .map((t) => [t, swissSpaend(liste.length, halv, dage[Math.floor(t / DAG_MIN)], t % DAG_MIN, slotMin)])
                .filter(([, s]) => s > spaend);
            swissSamlet.push({ kampe: liste.map((k) => indeks.get(k.id)), spaend, ...(spaendFra.length ? { spaendFra } : {}), raekke: r?.id || '', kategori: liste[0].kategori, runde: liste[0].runde });
        }
    }

    return {
        version: 1,
        slotMin,
        dage: dage.map((d, i) => ({ index: i, baner: d.baner })),
        kapacitet, kampe, foer, konflikter, ikkeSamtidig, haltid, spillerGrupper, traek, huller, puljerunder, maxDage,
        cupVent, nethoejde, halTid, maxKampePrDag: maxPrDag, mangeKampe, swissSamlet,
        // Stabil omplanlægning: kampe, der havde tid, flyttes helst ikke (pr. flyttet kamp koster det som 3 timers ventetid)
        ...(stabil?.length ? { stabil: { vaegt: 3, kampe: kampe.map((k, i) => (stabil.includes(k.id) && k.hint != null && k.tilladte.length > 1 ? i : -1)).filter((i) => i >= 0) } } : {}), maxPrGruppe, ikkeSammeDag, alternativer,
        maxVent: projekt.opsaetning.maxVentetidMin ?? 90, // til "lange huller" (kriteriet langeHuller)
        elastisk, elastiskPlan: true, // ingen lovlig plan → løseren laver planen med færrest regelbrud
        vaegte: vaegteFor(projekt),
    };
}

/** Oversætter løserens svar (kamp-id → global tid) til en plan. */
export function planFraSvar(projekt, svar) {
    const dage = projekt.opsaetning.dage;
    const plan = {};
    for (const [id, t] of Object.entries(svar.tider || {})) {
        const dag = dage[Math.floor(t / DAG_MIN)];
        if (dag) plan[id] = { dag: dag.dato, slot: klokkeFraMinutter(t % DAG_MIN) };
    }
    return plan;
}

/**
 * Oversætter løserens diagnose ("hvorfor findes der ingen lovlig plan?") til tekst og til
 * handlinger, brugeren kan vælge: { tekst, handlinger: [{ tekst, raekke, aendring }] }.
 * aendring er felter til opdaterRaekke (fx { maxHaltidMin: 300 }).
 */
/**
 * Løserens brud i planen med færrest regelbrud (solver.py, elastisk) som læsbare linjer, samlet pr. regel og række.
 * brud: [{ regel, maengde, raekke?, kamp?, kampe?, graense? }] — mængde er kampe, minutter, dage eller ekstra kampe.
 */
// Varighedsgrænsens art fra løseren (singlerne, når den mangler — ældre svar)
const artFor = (art) => VARIGHEDER.find((v) => v.art === art) || VARIGHEDER[0];

export function brudTekster(brud, projekt) {
    const r = (id) => projekt.raekker.find((x) => x.id === id);
    const prRegel = new Map();
    for (const b of brud || []) {
        const n = `${b.regel}|${b.raekke || ''}|${b.art || ''}`;
        if (!prRegel.has(n)) prRegel.set(n, []);
        prRegel.get(n).push(b);
    }
    const ud = [];
    const kampe = (n) => `${n} ${n === 1 ? 'kamp' : 'kampe'}`;
    for (const [n, liste] of prRegel) {
        const [regel, raekke, art] = n.split('|');
        const antal = liste.length;
        const sum = liste.reduce((s, b) => s + (b.maengde || 0), 0);
        const rk = r(raekke);
        if (regel === 'tidsrum') ud.push(`${kampe(antal)} i ${raekke} ligger uden for rækkens tidsrum (${rk?.tidligst || '–'}–${rk?.senest || '–'})`);
        else if (regel === 'tidsvindue') ud.push(`${kampe(antal)} i ${raekke} ligger uden for årgangens tidsvindue (kræver dispensation)`);
        else if (regel === 'dage') ud.push(`${kampe(antal)} i ${raekke} ligger på en dag, rækken ikke spiller (kræver dispensation)`);
        else if (regel === 'pause') ud.push(`${antal} ${antal === 1 ? 'gang' : 'gange'} for kort pause i ${raekke} — i alt ${sum} min for lidt`);
        else if (regel === 'haltid') ud.push(`${raekke}: ${artFor(art).navn} varer ${Math.max(...liste.map((b) => b.maengde))} min længere end grænsen på ${liste[0].graense} min`);
        else if (regel === 'maxDage') ud.push(`${raekke} spiller ${sum} ${sum === 1 ? 'dag' : 'dage'} mere end tilladt (kræver dispensation)`);
        else if (regel === 'maxKampe') ud.push(`${antal} ${antal === 1 ? 'spiller får' : 'spillere får'} flere kampe på en dag end de ${liste[0].graense} tilladte (kræver dispensation)`);
        else if (regel === 'antiSamtidighed') ud.push(`${antal} ${antal === 1 ? 'gang' : 'gange'} single og double samtidig i ${raekke}`);
        else if (regel === 'swissSamlet') ud.push(`${antal} Swiss-${antal === 1 ? 'runde' : 'runder'} i ${raekke} spilles ikke samlet`);
        else if (regel === 'senior') ud.push(`${antal} ${antal === 1 ? 'brud' : 'brud'} på seniorreglerne (kampe pr. kategori pr. dag eller finalerunder samme dag)`);
        else ud.push(`${regel}: ${antal}`);
    }
    return ud;
}

export function diagnoseTekst(diagnose, alleDage = []) {
    const linjer = [], handlinger = [];
    for (const d of diagnose || []) {
        if (d.regel === 'haltid') {
            const v = artFor(d.art);
            if (d.forslag) {
                linjer.push(`${d.raekke}: max ${d.graense} min for ${v.navn} kan ikke overholdes — med ${d.forslag} min findes der en lovlig plan.`);
                handlinger.push({ tekst: `Sæt ${d.raekke}s ${v.kort} til max ${d.forslag} min, og optimér igen`, raekke: d.raekke, aendring: { [v.felt]: d.forslag } });
            } else {
                linjer.push(`${d.raekke}: max ${d.graense} min for ${v.navn} kan ikke overholdes, heller ikke med 3 timer mere — kun helt uden grænsen findes der en plan.`);
                handlinger.push({ tekst: `Fjern grænsen for ${d.raekke}s ${v.kort}, og optimér igen`, raekke: d.raekke, aendring: { [v.felt]: null } });
            }
        } else if (d.regel === 'maxDage') {
            linjer.push(`${d.raekke}: kampene kan ikke være på én dag inden for rækkens tidsrum og baner. Over flere dage findes der en lovlig plan (kræver dispensation) — eller giv rækken et længere tidsrum, flere af dagens baner eller færre kampe.`);
            handlinger.push({ tekst: `Giv ${d.raekke} dispensation til flere dage, og optimér igen`, raekke: d.raekke, aendring: { dispensationFlereDage: true } });
        } else if (d.regel === 'tidsrum') {
            linjer.push(`${d.raekke}: rækkens eget tidsrum er for snævert til kampene — uden det (kun årgangens tidsvindue) findes der en lovlig plan.`);
            handlinger.push({ tekst: `Fjern tidsrummet for ${d.raekke}, og optimér igen`, raekke: d.raekke, aendring: { tidligst: null, senest: null } });
        } else if (d.regel === 'dage') {
            linjer.push(`${d.raekke}: kampene kan ikke være på de dage, rækken er sat til — må rækken bruge alle turneringens dage, findes der en lovlig plan.`);
            if (alleDage.length) handlinger.push({ tekst: `Lad ${d.raekke} spille alle turneringens dage, og optimér igen`, raekke: d.raekke, aendring: { dage: [...alleDage] } });
        } else if (d.regel === 'maxKampePrDag') {
            linjer.push('Grænsen for antal kampe pr. spiller pr. dag kan ikke overholdes — hæv den under "Reglementets grænser" under Turneringen, eller fordel kategorierne på flere dage.');
        // Årsager, diagnosen kan pege på fra 2026-10-17 (før blev de til "plads")
        } else if (d.regel === 'pause') {
            linjer.push('Pausen mellem en spillers kampe kan ikke holdes i planen — gives pausen på dagen (0 min i planen), findes der en plan.');
            handlinger.push({ tekst: 'Giv pausen på dagen (0 min i planen), og optimér igen', opsaetning: { pauseMin: { ...INGEN_PAUSE } } });
        } else if (d.regel === 'antiSamtidighed') {
            linjer.push('Reglen om, at single og double ikke må ligge samtidig i en række, kan ikke overholdes — uden den findes der en plan.');
            handlinger.push({ tekst: 'Tillad single og double samtidig, og optimér igen', opsaetning: { antiSamtidighed: false } });
        } else if (d.regel === 'senior') {
            linjer.push('Seniorreglerne (max kampe pr. kategori pr. dag, kvartfinaler ikke samme dag som semi og finale) kan ikke overholdes — uden dem findes der en plan. Giv rækkerne flere dage eller et længere tidsrum.');
        } else if (d.regel === 'tidsvindue') {
            linjer.push(`${d.raekke}: kampene kan ikke ligge inden for årgangens tidsvindue — med et længere vindue (kræver dispensation) findes der en plan.`);
        } else if (d.regel === 'flere') {
            linjer.push('Ingen enkelt regel er årsagen: først når flere lempes samtidig — rækkernes tidsrum og dage, max varighed, max dage og max kampe pr. dag — findes der en plan. Se valgmulighederne nedenfor.');
        } else if (d.regel === 'plads') {
            linjer.push('Der er ikke plads: hverken max varighed, max dage, max kampe pr. dag eller en enkelt rækkes tidsrum eller dage er årsagen — kampene kan ikke være på banerne inden for tidsvinduerne (eller låste kampe står i vejen). Se valgmulighederne nedenfor — fx længere dage, færre runder eller flere spilledage.');
        } else if (d.regel === 'ikkeUndersoegt') {
            linjer.push('Løseren nåede ikke at undersøge alle reglerne inden for tiden, så der kan være flere årsager.');
        }
    }
    if (!linjer.length) linjer.push('Løseren kunne ikke pege på én bestemt regel inden for tiden.');
    return { tekst: linjer.join(' '), handlinger };
}

/**
 * Hvad er der sket med projektet, mens løseren regnede?
 *   'uaendret'       — intet af betydning (kvitteringer tæller ikke)
 *   'aendret'        — samme kampe, men plan, låse eller opsætning er rettet → spørg, før resultatet lægges ind
 *   'andet-projekt'  — andre kampe eller en anden fil → resultatet hører ikke til her
 *   'lukket'         — projektet er lukket
 */
export function aendretUnderOptimering(start, nu) {
    if (!nu) return 'lukket';
    if (nu === start) return 'uaendret';
    const sammeKampe = (nu.kilde?.filnavn || '') === (start.kilde?.filnavn || '') && nu.kampe.length === start.kampe.length
        && nu.kampe.every((x, i) => x.id === start.kampe[i].id && x.spillere.join() === start.kampe[i].spillere.join());
    if (!sammeKampe) return 'andet-projekt';
    const del = (p) => JSON.stringify([p.plan, [...(p.laast || [])].sort(), p.opsaetning, p.raekker, p.kategorier]);
    return del(nu) === del(start) ? 'uaendret' : 'aendret';
}

/** Løserens plan lagt ind i projektet, som det er NU: kampe, der er låst, beholder deres nuværende tid. */
export function flettetPlan(nu, loeserPlan) {
    const plan = { ...loeserPlan };
    for (const id of nu.laast || []) if (nu.plan[id]) plan[id] = nu.plan[id];
    return plan;
}

/** Tilfældigt job-id, så en igangværende løsning kan stoppes med stopLoeser(). */
export function nytJobId() {
    const b = new Uint8Array(12);
    // Reserve, hvis crypto ikke findes (fx en meget gammel browser); id'et er kun et håndtag til "Stop", ikke en hemmelighed
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(b);
    else for (let i = 0; i < b.length; i += 1) b[i] = Math.floor(Math.random() * 256);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Som stopLoeser, men til når siden lukkes: sendBeacon overlever, at fanen forsvinder. */
export function stopVedLukning(job, url = '/api/solve/stop') {
    try { return !!globalThis.navigator?.sendBeacon?.(url, new Blob([JSON.stringify({ job })], { type: 'application/json' })); } catch { return false; }
}

/** Beder løseren stoppe nu og aflevere den bedste plan hidtil (svaret kommer i det oprindelige optimer()-kald). */
export async function stopLoeser(job, url = '/api/solve/stop') {
    const svar = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) });
    return svar.ok;
}

const tidTekst = (sek) => (sek >= 90 ? `${Math.round(sek / 60)} min` : `${Math.max(1, Math.round(sek))} s`);
const pause = (ms, signal) => new Promise((ok, fejl) => {
    if (signal?.aborted) { fejl(new Error('Afbrudt.')); return; }
    const t = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); fejl(new Error('Afbrudt.')); }, { once: true });
});
const laesJson = async (svar) => { try { return await svar.json(); } catch { return {}; } };

/**
 * Starter et job. Løseren har én plads: er den optaget, venter klienten i kø og prøver igen (vedStatus får
 * { status: 'VENTER', ledigOmSekunder }), i stedet for at brugeren selv skal trykke igen og igen.
 * 429 kan betyde tre ting — svaret fortæller hvilken: løseren er optaget (optaget), klientens regnetid for
 * timen er brugt (kvote), eller der er kaldt for ofte (graense, fra nginx).
 */
async function startJob(url, krop, { signal, vedStatus, ventMaxSekunder, ventMs }) {
    const frist = Date.now() + ventMaxSekunder * 1000;
    for (;;) {
        const svar = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: krop, signal });
        if (svar.ok) return svar.json();
        const data = await laesJson(svar);
        if (svar.status === 429 && data.kvote) throw new Error(`Du har brugt løserens regnetid for denne time — der er plads igen om ca. ${tidTekst(data.ledigOmSekunder || 60)}`);
        if (svar.status === 429) {
            // Optaget, eller kaldt for ofte (også ældre svar uden markering): vent og prøv igen
            if (Date.now() > frist) throw new Error(data.graense ? 'For mange kald til løseren — vent et øjeblik, og prøv igen' : 'Løseren er stadig optaget af en anden kørsel — prøv igen om lidt');
            if (vedStatus) vedStatus({ status: 'VENTER', ledigOmSekunder: data.ledigOmSekunder ?? null, graense: !!data.graense });
            await pause(data.graense ? Math.max(ventMs, (Number(svar.headers?.get?.('Retry-After')) || 10) * 1000) : ventMs, signal);
            continue;
        }
        if (svar.status === 403) throw new Error('Løseren afviste kaldet (403)');
        throw new Error(data.fejl ? `Løseren svarede ${svar.status}: ${data.fejl}` : `Løseren svarede ${svar.status}`);
    }
}

/**
 * Kalder løseren. Returnerer { status, plan, sekunder, maal, graense } eller kaster ved netværksfejl.
 * status: 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'UNKNOWN'
 * signal afbryder også ventetiden i køen. Statuskald, der fejler forbigående (netværk, 5xx), tåles i
 * taalFejlSekunder; rammer de rate-grænsen (429), sættes tempoet ned i stedet for at give op.
 */
export async function optimer(projekt, { sekunder = 30, hintPlan = null, url = '/api/solve', signal, job = null, pollMs = 3000, vedStatus = null, ventMaxSekunder = 600, ventMs = 10000, taalFejlSekunder = 25, stabil = null, kunDag = null } = {}) {
    const problem = bygProblem(projekt, hintPlan, { stabil, kunDag });
    // Jobbet startes og hentes med korte kald (start → status hvert par sekunder), så ingen
    // forbindelse står åben i flere minutter — proxyer som Cloudflare afbryder dem efter ca. 100 s.
    let data = await startJob(url, JSON.stringify({ problem, sekunder, asynkron: true, ...(job ? { job } : {}) }), { signal, vedStatus, ventMaxSekunder, ventMs });
    const jobId = data.job || job;
    let sidstOk = Date.now(), ventMellem = pollMs;
    // Fristen er et sikkerhedsnet mod en løser, der er gået i stå. Efter selve søgningen kan løseren lave planen med
    // færrest brud og en diagnose; status fortæller, hvor længe den højst regner endnu (restSekunder), og så venter vi.
    let frist = Date.now() + (sekunder + 90) * 1000;
    while (data.status === 'REGNER') {
        if (Date.now() > frist) throw new Error('Løseren svarede ikke inden for tiden.');
        await pause(ventMellem, signal);
        try {
            const s = await fetch(`${url}/status?job=${encodeURIComponent(jobId)}`, { signal });
            if (s.status === 404) throw Object.assign(new Error('Løseren kender ikke længere jobbet (den er måske blevet genstartet).'), { endelig: true });
            if (s.status === 429) { ventMellem = Math.min(Math.max(ventMellem, 1) * 2, Math.max(pollMs * 4, 1000)); data = { status: 'REGNER' }; continue; } // for mange kald: sæt tempoet ned
            if (s.status >= 500) throw new Error(`Løseren svarede ${s.status}`); // forbigående: prøv igen
            data = await s.json();
            if (s.ok && data.status === 'REGNER' && Number.isFinite(data.restSekunder)) frist = Math.max(frist, Date.now() + (data.restSekunder + 60) * 1000);
            if (s.ok && data.status === 'REGNER' && vedStatus) vedStatus(data);
            if (!s.ok) throw Object.assign(new Error(data.fejl || `Løseren svarede ${s.status}`), { endelig: true });
            sidstOk = Date.now();
            ventMellem = pollMs;
        } catch (err) {
            // Løseren stopper selv et job, den ikke har hørt fra i 30 s — længere end det giver det ingen mening at vente
            if (err.endelig || signal?.aborted || Date.now() - sidstOk > taalFejlSekunder * 1000) throw err;
            data = { status: 'REGNER' };
        }
    }
    return { ...data, plan: planFraSvar(projekt, data) };
}
