// Regler (design § 5): tjekker en plan og returnerer problemer. Rene
// funktioner uden DOM.
//
// Et problem: { type, alvor: 'fejl'|'advarsel'|'info', tekst, kampe: [id],
//               dag?, slot?, noegle? }
// `noegle` sættes på advarsler, brugeren kan kvittere (projekt.kvitteret).
import { minutter } from './tp-reader.js';
import { slotsForDag, puljeKapacitet, puljeFor, katKonflikt, banebrugISlot, banerISlot, swissSpaend } from './kapacitet.js';
import { lavRegelmodel, minKampMin, pauseForRaekke, foerSkoledag, tidsvindue, banerBrugt, varighedsSpaend, spillerOphold } from './regelmodel.js';
import { reglementetsPause } from './regler.js';
import { effektivForm, minKampeSamlet, sikreKampe, minKampeKrav, swissOversiddere } from './form.js';

// Byggestenene (kampvarighed, pause, tidsvindue, hvem der kan dele spillere …) ligger i regelmodel.js,
// så Tjek, planlæggeren og løseren bruger de samme. De eksporteres videre herfra af hensyn til eksisterende import.
export { minKampMin, pauseForRaekke, foerSkoledag, tidsvindue };

const FINALERUNDER = new Set(['Kvartfinale', 'Semifinale', 'Finale']);

/**
 * Tjekker planen. Returnerer { problemer, prKamp: Map, prSlot: Map, antal: {fejl, advarsel, info} }.
 */
export function tjekPlan(projekt) {
    const M = lavRegelmodel(projekt);
    const { slotMin, dage, regler, katMap, raekkeMap, dagMap, kampMap, kat, raekke, varighedFor, kanDeleSpillere, maxPrDag } = M;
    const kvitteret = new Set(projekt.kvitteret || []);
    const problemer = [];
    const tilfoej = (p) => { if (!p.noegle || !kvitteret.has(p.noegle)) problemer.push(p); };
    const navn = (k) => `${k.kategori}: ${k.navn}`;
    const spillerNavn = (id) => { const s = projekt.spillere[id]; return s ? `${s.fornavn} ${s.efternavn}`.trim() : id; };
    const tidMin = (p) => minutter(p.slot);
    const sidsteDag = dage.map((d) => d.dato).sort().at(-1);

    // Placerede kampe
    const placerede = [];
    for (const k of projekt.kampe) {
        const p = projekt.plan[k.id];
        if (!p) continue;
        if (!dagMap.has(p.dag)) {
            tilfoej({ type: 'ukendt-dag', alvor: 'fejl', tekst: `${navn(k)} ligger på ${p.dag}, som ikke er en turneringsdag.`, kampe: [k.id] });
            continue;
        }
        placerede.push({ k, p, min: tidMin(p) });
    }

    // ── Slotlængde mod reglementets minimum ──
    for (const r of projekt.raekker) {
        const min = minKampMin(r.aargang, r.raekke, regler);
        if (slotMin < min) tilfoej({ type: 'slot-for-kort', alvor: 'fejl', tekst: `Slotlængden er ${slotMin} min, men ${r.id} kræver mindst ${min} min pr. kamp.`, kampe: [] });
    }

    // ── Kapacitet pr. slot (hele og halve baner) ──
    const prSlotKampe = new Map();
    for (const { k, p } of placerede) {
        const n = `${p.dag}|${p.slot}`;
        if (!prSlotKampe.has(n)) prSlotKampe.set(n, []);
        prSlotKampe.get(n).push(k);
    }
    for (const [n, kampe] of prSlotKampe) {
        const [dato, slot] = n.split('|');
        const dag = dagMap.get(dato);
        const gyldige = new Set(slotsForDag(dag, slotMin));
        if (!gyldige.has(slot)) {
            tilfoej({ type: 'uden-for-dagen', alvor: 'fejl', tekst: `${kampe.length} ${kampe.length === 1 ? 'kamp' : 'kampe'} kl. ${slot} ligger uden for dagens slots (${dag.start}–${dag.slut}).`, kampe: kampe.map((k) => k.id), dag: dato, slot });
        }
        // Rækker med reserverede baner bruger deres egne først og løber over på de fælles, hvis de ikke
        // rækker. Først når de fælles baner også er fulde, er der for mange kampe (banebrugISlot).
        const kapacitet = puljeKapacitet(dag, slot, projekt.raekker, slotMin);
        const brug = banebrugISlot(kampe.map((k) => ({ raekkeId: kat(k)?.raekke, halv: !!kat(k)?.halvBane })), kapacitet);
        if (brug.forMange) {
            const halve = kampe.filter((k) => kat(k)?.halvBane).length;
            const iAlt = banerISlot(dag, slot, slotMin);
            const brugtIAlt = [...brug.prPulje].reduce((sum, [pulje, p]) => sum + (pulje === 'faelles' ? p.brugt : Math.min(p.brugt, p.baner)), 0) + [...brug.overloeb.values()].reduce((x, y) => x + y, 0);
            const reserveret = [...brug.prPulje].filter(([pulje]) => pulje !== 'faelles').map(([pulje, p]) => `${pulje}: ${Math.min(p.brugt, p.baner)} af ${p.baner} reserverede baner${brug.overloeb.has(pulje) ? ` + ${brug.overloeb.get(pulje)} fælles` : ''}`);
            // Kampene på de fælles baner (og dem, der løber over) er dem, der kan flyttes
            const beroerte = kampe.filter((k) => { const pulje = puljeFor(kat(k)?.raekke, kapacitet.reserveret); return pulje === 'faelles' || brug.overloeb.has(pulje); });
            tilfoej({ type: 'kapacitet', alvor: 'fejl', tekst: `Kl. ${slot}: ${kampe.length} kampe${halve ? ` (${halve} på halv bane)` : ''} kræver ${brugtIAlt} baner, men der er ${iAlt}${reserveret.length ? ` — de fælles baner er fulde (${reserveret.join('; ')})` : ''}.`, kampe: beroerte.map((k) => k.id), dag: dato, slot });
        }
    }

    // ── Tidsvindue pr. årgang ──
    for (const { k, p, min } of placerede) {
        const r = raekke(k);
        if (!r) continue;
        const v = tidsvindue(r.aargang, dagMap.get(p.dag), regler);
        if (min < v.fra || min + slotMin > v.til) {
            tilfoej({ type: 'tidsvindue', alvor: 'fejl', tekst: `${navn(k)} kl. ${p.slot} ligger uden for ${r.aargang}'s tidsvindue ${klokke(v.fra)}–${klokke(v.til)}${foerSkoledag(dagMap.get(p.dag)) ? ' (dagen før en skoledag)' : ''}.`, kampe: [k.id], dag: p.dag, slot: p.slot });
        }
    }

    // ── Spillere: dobbeltbooking, pause, max kampe pr. dag ──
    // Kendte spillere giver fejl; mulige spillere (cup) giver advarsel.
    // To kampe i samme lodtrækning, hvor den ene ikke bygger på den anden, kan
    // aldrig have fælles spillere (positionerne er forskellige) — de springes over.
    // Swiss-pladsholdere (runde 2+) har ingen kendte spillere; de tjekkes samlet pr. runde nedenfor —
    // både mod forrige runde og mod spillernes kampe i ANDRE kategorier.
    const prSpiller = new Map(); // spillerId → [{ k, p, min, kendt }]
    for (const { k, p, min } of placerede) {
        if (k.fase === 'swiss' && !k.spillere.length) continue;
        const kendte = new Set(k.spillere);
        for (const s of k.muligeSpillere) {
            if (!prSpiller.has(s)) prSpiller.set(s, []);
            prSpiller.get(s).push({ k, p, min, kendt: kendte.has(s) });
        }
    }
    const set = new Set();
    const parNoegle = (a, b, type) => [type, ...[a, b].sort()].join('|');

    for (const [s, liste] of prSpiller) {
        liste.sort((a, b) => a.p.dag.localeCompare(b.p.dag) || a.min - b.min);
        for (let i = 0; i < liste.length; i += 1) {
            for (let j = i + 1; j < liste.length; j += 1) {
                const a = liste[i], b = liste[j];
                if (a.p.dag !== b.p.dag) break;
                if (!kanDeleSpillere(a.k, b.k)) continue;
                const begge = a.kendt && b.kendt;
                const { varighed, pause } = M.mellemrum(a.k, b.k);
                const gab = b.min - a.min;
                if (gab === 0) {
                    const n = parNoegle(a.k.id, b.k.id, 'dobbelt');
                    if (set.has(n)) continue;
                    set.add(n);
                    // Altid fejl — også for mulige spillere (cup): samme spiller kan nå begge finaler,
                    // og ingen må nogensinde skulle spille to steder samtidig (Jesper 2026-09-08).
                    tilfoej({ type: 'dobbeltbooket', alvor: 'fejl', tekst: `${spillerNavn(s)} ${begge ? 'er' : 'kan være'} i to kampe kl. ${a.p.slot}: ${navn(a.k)} og ${navn(b.k)}.`, kampe: [a.k.id, b.k.id], dag: a.p.dag, slot: a.p.slot });
                } else if (gab < varighed + pause) {
                    const n = parNoegle(a.k.id, b.k.id, 'pause');
                    if (set.has(n)) continue;
                    set.add(n);
                    tilfoej({ type: 'pause', alvor: begge ? 'fejl' : 'advarsel', tekst: `${spillerNavn(s)} ${begge ? 'har' : 'kan have'} kun ${gab - varighed} min pause mellem ${navn(a.k)} kl. ${a.p.slot} og ${navn(b.k)} kl. ${b.p.slot} (krav ${pause} min).`, kampe: [a.k.id, b.k.id], dag: b.p.dag, slot: b.p.slot });
                }
            }
        }
    }

    // ── Max kampe pr. spiller pr. dag (§ 4 stk. 5.1–5.2) ──
    // Sikre kampe: de kendte og hver Swiss-runde, spilleren er med i (alle spiller i hver runde) → fejl.
    // Mulige cupkampe (højst én pr. cuprunde) tæller med, hvis spilleren går videre → kun advarsel (Jesper 2026-10-11);
    // reglementet siger, at deltagerne så skal kunne trække sig inden turneringen. Grænsen er spillerens strengeste.
    const dagstal = new Map(); // spiller|dag → { s, dag, sikre: [kamp], swiss: Map(draw|runde → kamp), cup: Map(draw|runde → kamp) }
    const dagFor = (s, dag) => {
        const n = `${s}|${dag}`;
        if (!dagstal.has(n)) dagstal.set(n, { s, dag, sikre: [], swiss: new Map(), cup: new Map() });
        return dagstal.get(n);
    };
    for (const { k, p } of placerede) {
        const runde = `${k.tpRef.draw}|${k.runde}`;
        if (k.fase === 'swiss' && !k.spillere.length) {
            for (const s of k.muligeSpillere) { const t = dagFor(s, p.dag); if (!t.swiss.has(runde)) t.swiss.set(runde, k); }
            continue;
        }
        const kendte = new Set(k.spillere);
        for (const s of k.muligeSpillere) {
            const t = dagFor(s, p.dag);
            if (kendte.has(s)) t.sikre.push(k);
            else if (k.fase === 'cup' && !t.cup.has(runde)) t.cup.set(runde, k);
        }
    }
    for (const t of dagstal.values()) {
        const sikre = [...t.sikre, ...t.swiss.values()];
        if (!sikre.length) continue;
        const graense = M.maxPrDagForKampe(sikre); // senior: 10 også på én dag
        const swissTekst = t.swiss.size ? ` (heraf ${t.swiss.size} Swiss-${t.swiss.size === 1 ? 'runde' : 'runder'})` : '';
        if (sikre.length > graense) {
            tilfoej({ type: 'max-kampe', alvor: 'fejl', tekst: `${spillerNavn(t.s)} har ${sikre.length} kampe ${datoKort(t.dag)}${swissTekst} (max ${graense}).`, kampe: sikre.map((k) => k.id), dag: t.dag });
            continue;
        }
        const mulige = [...sikre, ...t.cup.values()];
        const graenseMulige = M.maxPrDagForKampe(mulige);
        if (t.cup.size && mulige.length > graenseMulige) {
            tilfoej({ type: 'max-kampe-mulige', alvor: 'advarsel', tekst: `${spillerNavn(t.s)} kan få ${mulige.length} kampe ${datoKort(t.dag)} (max ${graenseMulige}), hvis spilleren går videre i cuppen: ${sikre.length} sikre${swissTekst} og op til ${t.cup.size} i cuppen. Deltagerne skal have mulighed for at trække sig inden turneringen.`, kampe: mulige.map((k) => k.id), dag: t.dag });
        }
    }

    // ── Swiss Ladder runde 2+ mod spillernes øvrige kampe ──
    // Alle i lodtrækningen spiller (eller sidder over) i hver runde, så en runde i et slot optager dem
    // alle. Samme tid som en anden kamp = dobbeltbooket (fejl); for tæt på = pause (advarsel, da
    // parringen ikke kendes endnu). Én melding pr. runde-slot og anden kamp, ikke én pr. spiller.
    const swissEnheder = new Map(); // draw|runde|dag|min → { k0, ids, dag, min, slot, spillere }
    for (const { k, p, min } of placerede) {
        if (k.fase !== 'swiss' || k.spillere.length) continue;
        const n = `${k.tpRef.draw}|${k.runde}|${p.dag}|${min}`;
        if (!swissEnheder.has(n)) swissEnheder.set(n, { k0: k, ids: [], dag: p.dag, min, slot: p.slot, spillere: new Set() });
        const e = swissEnheder.get(n);
        e.ids.push(k.id);
        for (const s of k.muligeSpillere) e.spillere.add(s);
    }
    for (const e of swissEnheder.values()) {
        const fund = new Map(); // anden kamp-id + type → { x, type, gab, spillere }
        for (const s of e.spillere) {
            for (const x of prSpiller.get(s) || []) {
                if (x.p.dag !== e.dag || x.k.tpRef.draw === e.k0.tpRef.draw) continue;
                const gab = Math.abs(x.min - e.min);
                const { varighed, pause } = M.mellemrum(x.k, e.k0);
                const type = gab === 0 ? 'dobbeltbooket' : gab < varighed + pause ? 'pause' : null;
                if (!type) continue;
                const n = `${x.k.id}|${type}`;
                if (!fund.has(n)) fund.set(n, { x, type, gab, varighed, pause, kendt: false, spillere: [] });
                if (x.kendt) fund.get(n).kendt = true;
                fund.get(n).spillere.push(s);
            }
        }
        for (const f of fund.values()) {
            const hvem = `${f.spillere.slice(0, 3).map(spillerNavn).join(', ')}${f.spillere.length > 3 ? ` og ${f.spillere.length - 3} andre` : ''}`;
            const runde = `${e.k0.kategori} runde ${e.k0.runde}`;
            if (f.type === 'dobbeltbooket') tilfoej({ type: 'dobbeltbooket', alvor: 'fejl', tekst: `${hvem} skal spille ${runde} kl. ${e.slot} (alle er med i hver Swiss-runde), men ${f.kendt ? 'er samtidig sat til' : 'kan samtidig skulle spille'} ${navn(f.x.k)}.`, kampe: [f.x.k.id, ...e.ids], dag: e.dag, slot: e.slot });
            else tilfoej({ type: 'pause', alvor: 'advarsel', tekst: `${hvem} kan have kun ${f.gab - f.varighed} min pause mellem ${runde} kl. ${e.slot} og ${navn(f.x.k)} kl. ${f.x.p.slot} (krav ${f.pause} min).`, kampe: [f.x.k.id, ...e.ids], dag: e.dag, slot: f.x.min > e.min ? f.x.p.slot : e.slot });
        }
    }

    // ── Swiss Ladder: runde r+1 tidligst når runde r er slut plus pause ──
    const swissRunder = new Map(); // draw → runde → { foerste, sidste, kampe }
    for (const { k, p, min } of placerede) {
        if (k.fase !== 'swiss') continue;
        if (!swissRunder.has(k.tpRef.draw)) swissRunder.set(k.tpRef.draw, new Map());
        const m = swissRunder.get(k.tpRef.draw);
        const t = `${p.dag}T${p.slot}`;
        if (!m.has(k.runde)) m.set(k.runde, { foerste: t, sidste: t, foersteMin: min, sidsteMin: min, dag: p.dag, sidsteDag: p.dag, kampe: [] });
        const r = m.get(k.runde);
        if (t < r.foerste) { r.foerste = t; r.foersteMin = min; r.dag = p.dag; }
        if (t > r.sidste) { r.sidste = t; r.sidsteMin = min; r.sidsteDag = p.dag; }
        r.kampe.push(k.id);
    }
    // Runden spilles samlet: alle kampe i samme slot (flere slots kun, når runden har flere kampe end dagen har baner)
    const rundeAntal = new Map();
    for (const k of projekt.kampe) if (k.fase === 'swiss') { const n = `${k.tpRef.draw}|${k.runde}`; rundeAntal.set(n, (rundeAntal.get(n) || 0) + 1); }
    for (const [draw, m] of swissRunder) {
        for (const [runde, r] of m) {
            const k0 = kampMap.get(r.kampe[0]);
            const dagObj = projekt.opsaetning.dage.find((d) => d.dato === r.dag);
            const maks = swissSpaend(rundeAntal.get(`${draw}|${runde}`) || r.kampe.length, !!kat(k0)?.halvBane, dagObj, r.foersteMin, slotMin);
            if (r.sidsteDag !== r.dag || r.sidsteMin - r.foersteMin > maks) {
                tilfoej({ type: 'swiss-samlet', alvor: 'fejl', tekst: `${k0.kategori}: runde ${runde} er spredt fra kl. ${r.foerste.slice(11)} til kl. ${r.sidste.slice(11)}${r.sidsteDag !== r.dag ? ` (${r.sidsteDag})` : ''} — en Swiss-runde skal spilles samlet${maks ? ` (højst ${maks / slotMin + 1} slots, fordi runden har flere kampe, end der er ledige baner)` : ' i ét slot'}, ellers venter spillerne længe.`, kampe: r.kampe, dag: r.dag, slot: r.foerste.slice(11) });
            }
        }
    }
    for (const [, m] of swissRunder) {
        for (const [runde, r] of m) {
            const forrige = m.get(runde - 1);
            if (!forrige) continue;
            const k0 = kampMap.get(r.kampe[0]);
            // "Runder lige efter hinanden" (pr. Swiss-kategori): ingen pause, næste runde blot i et senere slot
            const udenPause = !!kat(k0)?.swissUdenPause;
            const pause = udenPause ? 0 : M.pauseFor(k0);
            const varighed = udenPause ? slotMin : varighedFor(k0);
            const forSent = forrige.sidsteDag > r.dag || (forrige.sidsteDag === r.dag && r.foersteMin < forrige.sidsteMin + varighed + pause);
            if (forSent) tilfoej({ type: 'swiss-runde', alvor: 'fejl', tekst: `${k0.kategori}: runde ${runde} begynder kl. ${r.foerste.slice(11)}, men runde ${runde - 1} slutter først kl. ${klokke(forrige.sidsteMin + varighed)}${pause ? ` (plus ${pause} min pause)` : ''}.`, kampe: [...r.kampe, ...forrige.kampe], dag: r.dag, slot: r.foerste.slice(11) });
        }
    }

    // ── Max varighed pr. række og dag: singlerne (U9 4 t, U11 6 t), doublerne (U9 4 t, U11 3 t) og hele rækken (U9 5 t) ──
    // Fra den første kamp starter, til den sidste er slut (regelmodellens VARIGHEDER).
    for (const d of varighedsSpaend(M, placerede.map((x) => x.k), projekt.plan).values()) {
        const varighed = d.sidste - d.foerste + slotMin;
        if (varighed <= d.graense) continue;
        // De kampe, der ligger uden for grænsen regnet fra dagens første kamp, er dem, der skal flyttes
        const forSent = d.kampe.filter((x) => x.min + slotMin > d.foerste + d.graense).map((x) => x.id);
        tilfoej({ type: 'max-haltid', alvor: 'fejl', art: d.art, tekst: `${d.raekkeId}: ${d.navn} strækker sig over ${varighed} min ${datoKort(d.dag)} (kl. ${klokke(d.foerste)}–${klokke(d.sidste + slotMin)}); afviklingen af ${d.navn} må højst vare ${d.graense} min.`, kampe: forSent, dag: d.dag });
    }

    // ── Lang ventetid: en spiller venter længere end grænsen mellem egne kampe ──
    // Swiss-runder tæller med for alle i lodtrækningen (spillerOphold): før så Tjek kun runde 1 og fx en double fire timer
    // senere og meldte en ventetid, spilleren ikke havde — de spillede runde 2–5 imellem (Jesper 2026-10-17). Da man ikke
    // ved, hvornår i runden spilleren spiller, advares der kun, når ventetiden er sikker (det mest gunstige tilfælde).
    const maxVent = projekt.opsaetning.maxVentetidMin ?? 90;
    if (maxVent > 0) {
        const kl = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        const beskriv = (o) => (o.swiss ? `${o.kampe[0].kategori} runde ${o.swiss.runde}` : navn(o.kampe[0]));
        for (const [n, liste] of spillerOphold(projekt.kampe, projekt.plan)) {
            const [s, dag] = n.split('|');
            for (let i = 1; i < liste.length; i += 1) {
                const a = liste[i - 1], b = liste[i];
                const vent = b.fra - a.til - slotMin;
                if (vent > maxVent) tilfoej({ type: 'lang-ventetid', alvor: 'advarsel', noegle: `${s}:${dag}:${b.kampe[0].id}:ventetid`, tekst: `${spillerNavn(s)} venter ${vent} min mellem ${beskriv(a)} kl. ${kl(a.til)} og ${beskriv(b)} kl. ${kl(b.fra)} (grænse ${maxVent} min).`, kampe: [a.kampe[0].id, b.kampe[0].id], dag, slot: kl(b.fra) });
            }
        }
    }

    // ── Rækkefølge: afhængigheder ──
    for (const { k, p, min } of placerede) {
        if (k.fase === 'swiss' && !k.spillere.length) continue; // dækket af Swiss-runde-tjekket
        for (const dep of k.afhaengerAf) {
            const d = kampMap.get(dep);
            const pd = projekt.plan[dep];
            if (!d) continue;
            if (!pd) {
                tilfoej({ type: 'afhaengighed-uden-tid', alvor: 'advarsel', tekst: `${navn(k)} har tid, men ${navn(d)}, som den bygger på, har ingen.`, kampe: [k.id, dep], dag: p.dag, slot: p.slot });
                continue;
            }
            const foer = pd.dag < p.dag || (pd.dag === p.dag && tidMin(pd) < min);
            if (!foer) tilfoej({ type: 'raekkefoelge', alvor: 'fejl', tekst: `${navn(k)} (${datoKort(p.dag)} ${p.slot}) ligger ikke efter ${navn(d)} (${datoKort(pd.dag)} ${pd.slot}).`, kampe: [k.id, dep], dag: p.dag, slot: p.slot });
        }
    }

    // ── Rækker og dage ──
    const dagePrRaekke = new Map();
    for (const { k, p } of placerede) {
        const r = raekke(k);
        if (!r) continue;
        if (!dagePrRaekke.has(r.id)) dagePrRaekke.set(r.id, new Map());
        const m = dagePrRaekke.get(r.id);
        if (!m.has(p.dag)) m.set(p.dag, []);
        m.get(p.dag).push(k);
    }
    for (const r of projekt.raekker) {
        const m = dagePrRaekke.get(r.id);
        if (!m) continue;
        // Max dage pr. række som data (r.maxDage); dispensation og ældre projekter håndteres i regelmodellen
        const maxDage = M.maxDageFor(r);
        if (maxDage && m.size > maxDage) {
            // Fejl, ikke advarsel (Jesper 2026-10-09): dispensation til flere dage gives kun yderst sjældent og
            // må ikke forudsættes. Kan ikke kvitteres væk — er der givet dispensation, sættes den på rækken.
            tilfoej({ type: 'flere-dage', alvor: 'fejl', tekst: `${r.id} spiller over ${m.size} dage (${[...m.keys()].sort().map(datoKort).join(', ')}). B-, C- og D-rækker og U11 A skal afvikles på én dag. Er der givet dispensation, så sæt flueben ved den på rækken.`, kampe: [...m.values()].flat().map((k) => k.id) });
        }
        for (const [dag, kampe] of m) {
            // Rækkens eget tidsrum (valgfrit) — brugerens ønske, ikke reglementet: advarsel
            if (r.tidligst || r.senest) {
                const udenfor = kampe.filter((k) => {
                    const min = tidMin(projekt.plan[k.id]);
                    return (r.tidligst && min < minutter(r.tidligst)) || (r.senest && min + slotMin > minutter(r.senest));
                });
                if (udenfor.length) tilfoej({ type: 'raekke-tidsrum', alvor: 'advarsel', noegle: `${r.id}:${dag}:tidsrum`, tekst: `${udenfor.length} kampe i ${r.id} ligger ${datoKort(dag)} uden for rækkens eget tidsrum ${r.tidligst || dagMap.get(dag).start}–${r.senest || dagMap.get(dag).slut}.`, kampe: udenfor.map((k) => k.id), dag });
            }
            const uPlaceret = kampe.filter((k) => !r.dage.includes(dag));
            // Fejl: rækkens dage er valgt med vilje (fx U11 kun lørdag) — løseren behandler dem også som hårde
            if (uPlaceret.length) tilfoej({ type: 'uden-for-raekkens-dage', alvor: 'fejl', tekst: `${uPlaceret.length} ${uPlaceret.length === 1 ? 'kamp' : 'kampe'} i ${r.id} ligger ${datoKort(dag)}, som ikke er valgt som rækkens dag.`, kampe: uPlaceret.map((k) => k.id), dag });
        }
        const senior = r.aargang === 'SEN' || /^\+/.test(r.aargang);
        if (r.raekke === 'E') {
            for (const [dag, kampe] of m) {
                if (dag === sidsteDag && dage.length > 1) { // en endagsturnering kan ikke have "kun semi og finale sidste dag"
                    const forkerte = kampe.filter((k) => !(k.fase === 'cup' && (k.rundeNavn === 'Semifinale' || k.rundeNavn === 'Finale')));
                    if (forkerte.length) tilfoej({ type: 'e-sidste-dag', alvor: 'fejl', tekst: `${r.id}: ${forkerte.length} kampe på sidste dag er hverken semifinaler eller finaler.`, kampe: forkerte.map((k) => k.id), dag });
                }
                // § 4 stk. 5.1: i E-rækker må ingen kampe programsættes før kl. 10
                const forTidlige = kampe.filter((k) => tidMin(projekt.plan[k.id]) < minutter(regler.eTidligst));
                if (forTidlige.length) tilfoej({ type: 'e-tidligst', alvor: 'fejl', tekst: `${r.id}: ${forTidlige.length} ${forTidlige.length === 1 ? 'kamp' : 'kampe'} ${datoKort(dag)} ligger før kl. ${regler.eTidligst}; i E-rækker må kampe tidligst programsættes fra kl. ${regler.eTidligst}.`, kampe: forTidlige.map((k) => k.id), dag });
                for (const k of kampe) {
                    if (k.rundeNavn !== 'Finale') continue;
                    const min = tidMin(projekt.plan[k.id]);
                    if (min < minutter(regler.eFinale[0]) || min > minutter(regler.eFinale[1])) tilfoej({ type: 'e-finale-tid', alvor: 'fejl', tekst: `${navn(k)} kl. ${projekt.plan[k.id].slot}: E-finaler skal ligge mellem ${regler.eFinale[0]} og ${regler.eFinale[1]}.`, kampe: [k.id], dag, slot: projekt.plan[k.id].slot });
                }
            }
        }
        if (senior && (r.raekke === 'E' || r.raekke === 'M')) {
            for (const [dag, kampe] of m) {
                const prKatSpiller = new Map();
                for (const k of kampe) for (const s of k.spillere) {
                    const n = `${k.kategori}|${s}`;
                    prKatSpiller.set(n, (prKatSpiller.get(n) || 0) + 1);
                }
                for (const [n, antal] of prKatSpiller) {
                    if (antal > regler.seniorMaxPrKategori) { const [katId, s] = n.split('|'); tilfoej({ type: 'senior-max-3', alvor: 'fejl', tekst: `${spillerNavn(s)} har ${antal} kampe i ${katId} ${datoKort(dag)} (senior E/M: max ${regler.seniorMaxPrKategori} pr. kategori pr. dag).`, kampe: kampe.filter((k) => k.kategori === katId && k.spillere.includes(s)).map((k) => k.id), dag }); }
                }
                const prKat = new Map();
                for (const k of kampe) if (k.fase === 'cup' && FINALERUNDER.has(k.rundeNavn)) { if (!prKat.has(k.kategori)) prKat.set(k.kategori, new Set()); prKat.get(k.kategori).add(k.rundeNavn); }
                // Jesper 2026-09-20: semifinale og finale må gerne spilles samme dag, men kvartfinalen skal ligge
                // en tidligere dag — altså må en kvartfinale ikke dele dag med kategoriens semifinale eller finale.
                for (const [katId, runder] of prKat) if (runder.has('Kvartfinale') && runder.size > 1) tilfoej({ type: 'senior-finalerunder', alvor: 'fejl', tekst: `${katId}: ${[...runder].join(', ')} ligger samme dag (${datoKort(dag)}); i senior E/M må semifinale og finale spilles samme dag, men kvartfinalen skal ligge en tidligere dag.`, kampe: kampe.filter((k) => k.kategori === katId && FINALERUNDER.has(k.rundeNavn)).map((k) => k.id), dag });
            }
        }
        if (M.kunFinalerunderPaaFinaledagen(r) && m.size > 1 && m.has(sidsteDag)) { // Senior A/B og Senior+ E/A
            const forkerte = m.get(sidsteDag).filter((k) => !(k.fase === 'cup' && FINALERUNDER.has(k.rundeNavn)));
            if (forkerte.length) tilfoej({ type: 'senior-finaledag', alvor: 'fejl', tekst: `${r.id}: ${forkerte.length} kampe på finaledagen er hverken kvart-, semi- eller finaler.`, kampe: forkerte.map((k) => k.id), dag: sidsteDag });
        }
    }

    // ── Anti-samtidighed (advarsel): HS/HD, DS/DD og MD i samme række i samme slot ──
    if (M.antiSamtidighed) {
        const prRaekkeDag = new Map(); // `${raekke}|${dag}` → Map(slot → [kampe])
        for (const [n, kampe] of prSlotKampe) {
            const [dato, slot] = n.split('|');
            for (const k of kampe) {
                const r = raekke(k);
                if (!r) continue;
                const rn = `${r.id}|${dato}`;
                if (!prRaekkeDag.has(rn)) prRaekkeDag.set(rn, new Map());
                const m = prRaekkeDag.get(rn);
                if (!m.has(slot)) m.set(slot, []);
                m.get(slot).push(k);
            }
        }
        for (const [rn, m] of prRaekkeDag) {
            const [raekkeId, dato] = rn.split('|');
            const ramte = new Set();
            const slots = [];
            for (const [slot, kampe] of m) {
                let konflikt = false;
                for (let i = 0; i < kampe.length && !konflikt; i += 1) for (let j = i + 1; j < kampe.length; j += 1) {
                    if (katKonflikt(kat(kampe[i])?.kat, kat(kampe[j])?.kat)) { konflikt = true; break; }
                }
                if (konflikt) { slots.push(slot); for (const k of kampe) ramte.add(k.id); }
            }
            if (slots.length) tilfoej({ type: 'anti-samtidighed', alvor: 'advarsel', noegle: `${raekkeId}:${dato}:samtidig`, tekst: `${raekkeId}: single og double (eller mix) ligger samtidig ${datoKort(dato)} kl. ${slots.sort().join(', ')}. Spillere i flere kategorier får kortere pauser, og programmet bliver sværere at følge.`, kampe: [...ramte], dag: dato, slot: slots.sort()[0] });
        }
    }

    // ── Kampe uden tid ──
    // Pausen i planen under reglementet: lovligt valg (flowet i hallen giver pausen), men spillerne har krav
    // på den (§ 3 stk. 8) — så den skal gives på dagen ved at vente med kampen (Jesper 2026-10-09)
    {
        const regl = reglementetsPause(projekt.raekker);
        const klasser = [...new Set(projekt.raekker.map((r) => r.pauseKlasse || 'ABCD'))];
        const lavere = klasser
            .map((kl) => ({ kl, plan: pauseForRaekke(projekt.opsaetning.pauseMin, kl), regl: pauseForRaekke(regl, kl) }))
            .filter((x) => x.plan < x.regl);
        if (lavere.length) {
            const navn = { ABCD: 'A–D', M: 'M', E: 'E' };
            tilfoej({ type: 'pause-under-reglementet', alvor: 'info', tekst: `Pausen i planen er sat lavere end reglementet (${lavere.map((x) => `${navn[x.kl] || x.kl}: ${x.plan} min, reglementet ${x.regl} min`).join('; ')}). Spillerne har krav på pausen — giv den på dagen ved at vente med kampen.`, kampe: [] });
        }
    }
    const udenTid = projekt.kampe.filter((k) => !projekt.plan[k.id]);
    if (udenTid.length) tilfoej({ type: 'uden-tid', alvor: 'info', tekst: `${udenTid.length} kampe har ingen tid endnu.`, kampe: udenTid.map((k) => k.id) });

    // ── Turneringsform (§ 5.2) — regnes fra lodtrækningen ──
    // Sikre kampe pr. spiller pr. kategori (puljekampe og Swiss-runder; cup afhænger af resultatet)
    const sikrePrKat = new Map(projekt.kategorier.map((k) => [k.id, sikreKampe(k, projekt.kampe.filter((x) => x.kategori === k.id))]));
    for (const k of projekt.kategorier) {
        const r = raekkeMap.get(k.raekke);
        if (!r) continue;
        const ungdom = /^U/.test(r.aargang);
        const kampe = projekt.kampe.filter((x) => x.kategori === k.id);
        if (!kampe.length) continue;
        const ef = effektivForm(k);
        // U9/U11: højst 6 singlekampe og 5 doublekampe pr. spiller (vejledningen) — Swiss tæller alle runder, cup alle
        // runder, spilleren kan nå
        if (['U09', 'U11'].includes(r.aargang)) {
            const loft = k.type === 'single' ? regler.maxKampeU9U11.single : regler.maxKampeU9U11.double;
            const flest = new Map();
            const cupRunder = new Map(); // spiller → Set(draw|runde)
            for (const x of kampe) {
                if (x.fase === 'cup' && !x.spillere.length) { for (const s of x.muligeSpillere) { if (!cupRunder.has(s)) cupRunder.set(s, new Set()); cupRunder.get(s).add(`${x.tpRef.draw}|${x.runde}`); } continue; }
                if (x.fase === 'swiss') { for (const s of [...x.spillere, ...x.muligeSpillere]) flest.set(s, ef.runder || flest.get(s) || 0); continue; }
                for (const s of x.spillere) flest.set(s, (flest.get(s) || 0) + 1);
            }
            for (const [s, rr] of cupRunder) flest.set(s, (flest.get(s) || 0) + rr.size);
            const max = Math.max(0, ...flest.values());
            if (max > loft) {
                const antal = [...flest.values()].filter((n) => n > loft).length;
                tilfoej({ type: 'form', alvor: 'advarsel', noegle: `${k.id}:max-kampe-kategori`, tekst: `${k.id}: ${antal} ${antal === 1 ? 'spiller' : 'spillere'} kan få op til ${max} ${k.type === 'single' ? 'singlekampe' : 'doublekampe'} — U9-U11-vejledningen siger ${k.type === 'single' ? `4–${loft} singlekampe` : `2–${loft} doublekampe`}. ${(k.formValg || 'tp') === 'tp' ? 'Rettes i TP (færre runder eller mindre puljer).' : 'Vælg færre runder eller en anden form under Turneringen.'}`, kampe: [] });
            }
        }
        if (ef.form === 'swiss' && ef.runder < regler.minKampe.swissRunder) tilfoej({ type: 'form', alvor: 'advarsel', noegle: `${k.id}:swiss-runder`, tekst: `${k.id}: Swiss Ladder med ${ef.runder} ${ef.runder === 1 ? 'runde' : 'runder'} — reglementet kræver mindst ${regler.minKampe.swissRunder}.`, kampe: [] });
        // Tælles kravet samlet for rækken (rækkens eget tilvalg), regnes spillerens sikre kampe i andre kategorier med
        const samlet = minKampeSamlet(r);
        const prSpillerAntal = new Map(sikrePrKat.get(k.id));
        if (samlet) for (const [id, andre] of sikrePrKat) if (id !== k.id) for (const s of prSpillerAntal.keys()) if (andre.has(s)) prSpillerAntal.set(s, prSpillerAntal.get(s) + andre.get(s));
        if (!prSpillerAntal.size) continue;
        const faerrest = Math.min(...prSpillerAntal.values());
        const krav = minKampeKrav(k, r, regler);
        if (krav && faerrest < krav) {
            const ramte = [...prSpillerAntal].filter(([, n]) => n < krav).map(([s]) => spillerNavn(s));
            // Ulige Swiss-felt, hvor kun oversidderens ene kamp mangler: det rammer højst én deltager pr. runde, ikke hele feltet
            const over = swissOversiddere(k);
            if (over && [...prSpillerAntal.values()].every((n) => n + 1 >= krav)) {
                const antal = Math.min(ramte.length, over * (k.type === 'single' ? 1 : 2));
                tilfoej({ type: 'form', alvor: 'advarsel', noegle: `${k.id}:min-kampe`, tekst: `${k.id}: ulige antal deltagere (${ef.deltagere}) — én sidder over i hver runde, så op til ${antal} spillere får ${krav - 1} ${krav - 1 === 1 ? 'kamp' : 'kampe'}${samlet ? ' i alt (single + double/mix)' : ''} (krav ${krav}); de øvrige når kravet. ${(k.formValg || 'tp') === 'tp' ? 'Rettes i TP.' : 'En ekstra runde eller en anden form under Turneringen løser det.'}`, kampe: [] });
                continue;
            }
            tilfoej({ type: 'form', alvor: 'advarsel', noegle: `${k.id}:min-kampe`, tekst: `${k.id}: ${ramte.length} spillere er kun sikret ${faerrest} ${faerrest === 1 ? 'kamp' : 'kampe'}${samlet ? ' i alt (single + double/mix)' : ''} (krav ${krav}): ${ramte.slice(0, 4).join(', ')}${ramte.length > 4 ? ' …' : ''}. ${(k.formValg || 'tp') === 'tp' ? 'Rettes i TP.' : 'Vælg en anden form under Turneringen.'}`, kampe: [] });
        }
    }

    // ── Indeks ──
    const prKamp = new Map();
    const prSlot = new Map();
    const antal = { fejl: 0, advarsel: 0, info: 0 };
    const rang = { fejl: 0, advarsel: 1, info: 2 };
    problemer.sort((a, b) => rang[a.alvor] - rang[b.alvor] || (a.dag || '').localeCompare(b.dag || '') || (a.slot || '').localeCompare(b.slot || ''));
    for (const p of problemer) {
        antal[p.alvor] += 1;
        for (const id of p.kampe) { if (!prKamp.has(id)) prKamp.set(id, []); prKamp.get(id).push(p); }
        if (p.dag && p.slot) { const n = `${p.dag}|${p.slot}`; if (!prSlot.has(n)) prSlot.set(n, []); prSlot.get(n).push(p); }
    }
    return { problemer, prKamp, prSlot, antal };
}

/** Værste alvorlighed for en kamp: 'fejl' | 'advarsel' | 'info' | null */
export function alvorForKamp(tjek, kampId) {
    const liste = tjek.prKamp.get(kampId);
    if (!liste) return null;
    if (liste.some((p) => p.alvor === 'fejl')) return 'fejl';
    if (liste.some((p) => p.alvor === 'advarsel')) return 'advarsel';
    return 'info';
}

function klokke(min) {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function datoKort(iso) {
    const [, md, d] = iso.split('-').map(Number);
    return `${d}/${md}`;
}
