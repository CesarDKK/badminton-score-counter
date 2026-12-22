// Fane 2: Plan (design § 8). Gitter pr. dag med slots som rækker og kampe som
// kort, træk-og-slip mellem slots og til/fra "ikke placeret". Tegnes helt
// forfra ved hver ændring; UI-tilstanden (valgt dag, filter, søgning) ligger i
// app.js og gives med som `tilstand`.
import { esc, datoTekst } from './dom.js';
import { slotsForDag, banerISlot, puljeKapacitet } from '../kapacitet.js';
import { alvorForKamp } from '../rules.js';
import { bedoemPlan, loesningsforslag } from '../scheduler.js';
import { scorePlan } from '../kriterier.js';
import { renderTjek, TYPE_TEKST } from './tjek.js';
import { panelGaelder } from '../kampprogram.js';
import { lavRegelmodel } from '../regelmodel.js';
import { vurderSlots } from '../slotvurdering.js';
import { prognoseDag, TIDLIG_START_MIN } from '../kamplaengde.js';
import { kompromiser, variantValg } from '../kompromis.js';

/** Panelet med forslag, der får kabalen til at gå op (nedskaering.js) — valget træffes på oplyst grundlag. */
function nedskaeringPanel(ned) {
    const tal = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
    const r = ned.regnskab;
    const regnskab = r ? `<p class="ned-regnskab">På de fælles baner kræver kampene <b>${tal(r.faelles.behov)} bane-slots</b>, og der er højst <b>${tal(r.faelles.plads)}</b> lovlige — i praksis kan ca. ${Math.round(r.fyldningsgrad * 100)} % (${tal(r.faelles.plads * r.fyldningsgrad)}) bruges, fordi pauser og runder giver huller.${r.reserveret.filter((x) => x.ubrugt >= 1).map((x) => ` <b>${esc(x.raekke)}</b> har reserveret ${tal(x.plads)} bane-slots, men bruger ${tal(x.behov)} — ${tal(x.ubrugt)} står ubrugt. Færre reserverede baner, et kortere tidsrum eller kun den dag, rækken spiller (under Turneringen), giver plads til de andre uden at skære i kampene.`).join('')}</p>` : '';
    if (!ned.liste.length) return `<div class="panel nedskaering"><h3>Forslag, der får kabalen til at gå op</h3>${regnskab}<p class="panel-sub">${esc(ned.besked || 'Planneren kan ikke selv skære ned her.')}</p><button class="knap knap--sekundaer" data-handling="ned-luk">Luk</button></div>`;
    const kort = ned.liste.map((f, i) => `
        <div class="ned-kort">
            <h4>${esc(f.navn)} <span class="maerke ${f.loest ? 'maerke--ok' : 'maerke--advarsel'}">${f.loest ? 'går op: 0 regelbrud' : `${f.brudEfter} regelbrud tilbage`}</span></h4>
            <p class="daempet">${esc(f.beskrivelse)}</p>
            <p><b>${f.kampeFoer} → ${f.kampeEfter} kampe</b> · regelbrud ${f.brudFoer} → ${f.brudEfter} · <span class="${f.spillereUnderKravEfter > f.spillereUnderKravFoer ? 'er-roed' : ''}">${f.spillereUnderKravEfter} spillere får færre kampe end reglementets minimum</span> (før: ${f.spillereUnderKravFoer})${f.raekkerToDage?.length ? ` · <b>${f.raekkerToDage.map(esc).join(', ')}</b> spiller over to dage (kræver dispensation)` : ''}</p>
            ${f.aendringer.length ? `<table class="ned-tabel"><thead><tr><th>Kategori</th><th>Runder</th><th>Kampe</th><th>Sikret pr. spiller</th><th>Krav</th><th>Under kravet</th></tr></thead><tbody>${f.aendringer.map((a) => `<tr><td>${esc(a.kategori)}</td><td>${a.fra === a.til ? `${a.fra} <span class="daempet">(uændret)</span>` : `${a.fra} → <b>${a.til}</b>`}</td><td>${a.kampeFoer} → ${a.kampeEfter}</td><td>${a.faerrestFoer} → ${a.faerrestEfter}</td><td>${a.krav}</td><td class="${a.underKravEfter ? 'er-roed' : ''}">${a.opTilEfter ? 'op til ' : ''}${a.underKravEfter} spillere${a.opTilEfter ? ' <span class="daempet">(oversiddere)</span>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="daempet">Ingen runder skæres.</p>'}
            <button class="knap" data-handling="ned-brug" data-index="${i}">Brug dette</button>
        </div>`).join('');
    return `<div class="panel nedskaering"><h3>Forslag, der får kabalen til at gå op</h3>
        <p class="panel-sub">Hvert forslag er afprøvet med planlæggeren. "Brug dette" sætter rundetallene på kategorierne (de kan ses og rettes under Turneringen), bygger kampene igen og lægger planen. Spillere under minimum vises bagefter som advarsler i Tjek, som du kan kvittere.</p>
        ${regnskab}${kort}
        <button class="knap knap--sekundaer" data-handling="ned-luk">Luk uden at ændre</button></div>`;
}

const kamplaengdeTekst = (min, udenPause) => `${min} min, ${udenPause ? 'pausen gives på dagen (0 min i planen)' : 'reglementets pause i planen'}`;

/**
 * Resultatet af "Lav kampprogram": går det op, hvad blev valgt for brugeren, og — hvis ikke — ét beslutningskort
 * pr. problem med løsninger, der allerede er afprøvet (kampprogram.js). Det anbefalede valg står først.
 *
 * Opbygning (Jesper 2026-10-17: "UI-delen er blevet lidt rodet og svær at overskue"): først hvad der skal tages stilling
 * til — løserens besked, det kort, der er nu (de næste står som en linje; programmet laves om efter hvert valg), og
 * tilbuddet — så programmerne uden kompromiserne, og nederst detaljerne (prognose, gjort undervejs, låste kampe).
 */
export function kampprogramPanel(kp, aabneKort, projekt, { travl = false, sek = 60, udkast = false, fejl = 0 } = {}) {
    const v = kp.valg;
    // "Går op" kræver, at der ER kampe, at alle har tid, og at Tjek er enig — ikke kun at planlæggeren ikke meldte brud
    const udenTid = projekt.kampe.filter((k) => !projekt.plan[k.id]).length;
    const ufaerdig = !projekt.kampe.length || udenTid > 0 || fejl > 0;
    const gaarOp = kp.beslutninger.brud === 0 && !ufaerdig;
    const rettet = kp.projekt !== projekt; // flyttet eller låst siden (panelGaelder)
    const beholdt = kp.beslutninger.kort.length - aabneKort.length;
    // Mens løseren eller planlæggeren regner, kan panelets valg ikke bruges — de ville bygge på det gamle (gennemgangen 2026-10-17)
    const dis = travl ? ' disabled' : '';
    let valgTekst = '';
    if (!v) valgTekst = ''; // brugerens eget program: intet er valgt for dem
    else if (v.grund === 'laast') valgTekst = `Kamplængden er ikke ændret (${kamplaengdeTekst(v.minutter, v.udenPause)}), fordi der er låste kampe.`;
    else if (v.grund === 'behold') valgTekst = `Kun kampe uden tid er planlagt — alle andre har beholdt deres tid. Kamplængde: ${kamplaengdeTekst(v.minutter, v.udenPause)}.`;
    else if (v.grund === 'valgt') valgTekst = `Kamplængde: ${kamplaengdeTekst(v.minutter, v.udenPause)} — dit eget valg, så planneren har ikke valgt en anden. Under Opsætning → Kamplængde kan du lade planneren vælge igen.`;
    else if (v.grund === 'fast' || v.grund === 'tidligere') valgTekst = `Kamplængde: ${kamplaengdeTekst(v.minutter, v.udenPause)}.`;
    else if (v.grund === 'proeve') valgTekst = `Kamplængde: ${kamplaengdeTekst(v.minutter, v.udenPause)}.${v.aendret ? ' Husk at sætte den samme kamplængde i TP.' : ''}`;
    else if (v.aendret) valgTekst = `Valgt for dig ud fra sammenligningen af kamplængder: <b>${esc(kamplaengdeTekst(v.minutter, v.udenPause))}</b>. Husk at sætte den samme kamplængde i TP.`;
    else valgTekst = `Kamplængden passer allerede bedst: ${kamplaengdeTekst(v.minutter, v.udenPause)}.`;
    if (v?.middelvej?.length) valgTekst += ` Der var god plads, så U9/U11 fik flere kampe — midt i Badminton Danmarks anbefaling (4–6 single, 2–5 double): ${esc(v.middelvej.join(', '))}.`;
    // Kun det første åbne kort vises helt: efter et valg laves programmet om, og kortene regnes forfra
    const forrest = aabneKort[0];
    const kort = forrest ? (() => {
        const k = forrest;
        const i = kp.beslutninger.kort.indexOf(k);
        const valg = k.valg.map((x, j) => {
            const effekt = x.gaarOp ? '<span class="maerke maerke--ok">går op</span>'
                : x.loest ? `<span class="maerke maerke--advarsel">løser dette · ${x.brudEfter} regelbrud andre steder</span>`
                    : `<span class="maerke maerke--fejl">${x.brudEfter} regelbrud tilbage</span>`;
            return `<label class="beslutning-valg"><input type="radio" name="kort-${i}" value="${j}" ${j === 0 ? 'checked' : ''}>
                <span class="valg-indhold"><span class="valg-linje"><b>${esc(x.tekst)}</b>${j === 0 ? ' <span class="maerke maerke--ok">anbefalet</span>' : ''}${x.pris === 'dispensation' ? ' <span class="maerke maerke--advarsel">kræver dispensation</span>' : ''} ${effekt}</span>
                ${x.konsekvens.length ? `<span class="valg-detaljer">${esc(x.konsekvens.join(' · '))}</span>` : ''}</span></label>`;
        }).join('');
        const resten = aabneKort.slice(1);
        return `<div class="beslutning" data-kort="${i}">
            <h4>${aabneKort.length > 1 ? `<span class="daempet">1 af ${aabneKort.length}:</span> ` : ''}${esc(k.titel)}</h4>${k.flere?.length ? `<ul class="beslutning-flere">${k.flere.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
            ${k.forklaring ? `<p>${esc(k.forklaring)}</p>` : ''}
            ${k.valg.length ? '<p class="daempet">Hver løsning er afprøvet med planlæggeren.</p>' : k.forklaring ? '' : '<p class="daempet">Planneren fandt ingen ændring af opsætningen, der hjælper her. Kampene ligger med regelbrud — se dem i Tjek.</p>'}
            <div class="beslutning-liste">${valg}
                <label class="beslutning-valg"><input type="radio" name="kort-${i}" value="behold" ${k.valg.length ? '' : 'checked'}>
                    <span class="valg-indhold"><span class="valg-linje"><b>Behold</b></span><span class="valg-detaljer">${k.antal} ${k.antal === 1 ? 'kamp' : 'kampe'} bryder reglen og vises som fejl/advarsel i Tjek</span></span></label>
            </div>
            <button class="knap" data-handling="beslutning"${dis}>${k.valg.length ? 'Brug valget og lav programmet igen' : 'OK'}</button>
            ${resten.length ? `<p class="daempet beslutning-naeste">Bagefter: ${resten.map((x) => esc(x.titel)).join(' · ')}</p>` : ''}
        </div>`;
    })() : '';
    // Løseren har bevist, at der ingen lovlig plan er (kp.note), selv om planlæggeren ikke fandt noget at rette
    const loeserNej = !!kp.note && kp.beslutninger.brud === 0;
    // Mens løseren forbedrer programmet, er det, der vises, et første udkast — ikke resultatet (Jesper 2026-11-13)
    const titel = udkast ? 'Første udkast — løseren arbejder på et bedre program'
        : kp.egetProgram ? 'Løseren fandt ingen plan, der overholder alle de hårde regler — dit program er ikke ændret'
        : loeserNej ? 'Løseren fandt ingen plan, der overholder alle de hårde regler'
        : gaarOp ? (kp.loeserFejl ? 'Kampprogrammet går op — men løseren svarede ikke, så det er ikke forbedret' : 'Kampprogrammet går op')
        : !projekt.kampe.length ? 'Der er ingen kampe at lægge — turneringen har ingen lodtrækning'
        : !aabneKort.length && udenTid ? `Kampprogrammet er ikke færdigt — ${udenTid} ${udenTid === 1 ? 'kamp' : 'kampe'} mangler tid`
        : !aabneKort.length && kp.beslutninger.brud === 0 ? `Kampprogrammet har ${fejl} fejl i Tjek`
        : kp.beslutninger.fraLoeser ? `Løserens program har ${kp.beslutninger.brud} fejl i Tjek`
        : aabneKort.length
            ? `Kampprogrammet går ikke helt op — ${aabneKort.length} ting at tage stilling til`
            : `Kampprogrammet er lavet med ${kp.beslutninger.brud} regelbrud, som du har valgt`;
    const laaseIkon = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-0.125em" aria-hidden="true"><path d="M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4"/></svg>';
    const detaljer = [
        kp.prognose?.length ? `<span title="Dagen simuleret 100 gange med tilfældige kamplængder omkring sæsondataenes gennemsnit; kampe kan sættes i gang op til ${TIDLIG_START_MIN} min før tid (spillerne skal være klar), dog ikke før dagens start.">Prognose: ${kp.prognose.map((d) => `${esc(datoTekst(d.dato, { kort: true }))} plan slut ${d.planSlut}, forventet ca. ${d.slutMedian} (80 %: ${d.slut80})`).join(' · ')}.</span>` : '',
        kp.udfoert.length ? `Gjort undervejs: ${esc(kp.udfoert.join(' · '))}.` : '',
        (projekt.laast || []).length ? `${laaseIkon} ${projekt.laast.length} ${projekt.laast.length === 1 ? 'kamp er låst' : 'kampe er låst'} og beholder ${projekt.laast.length === 1 ? 'sin' : 'deres'} tid, når programmet laves igen (klik på låsen på et kort for at låse det op). <button class="knap knap--sekundaer knap--lille" data-handling="laas-alle-op"${dis}>Lås alle op</button>` : '',
        rettet ? 'Du har flyttet eller låst kampe, siden programmet blev lavet — Tjek viser, hvordan det står nu.' : '',
        beholdt && aabneKort.length ? `${beholdt} beholdt som det er.` : '',
    ].filter(Boolean);
    return `
    <section class="kampprogram ${udkast ? 'er-udkast' : kp.egetProgram || loeserNej || aabneKort.length || !gaarOp ? 'er-valg' : 'er-ok'}">
        <div class="kampprogram-hoved">
            <h3>${udkast ? '<span class="spinner spinner--lille" aria-hidden="true"></span> ' : gaarOp && !loeserNej && !kp.egetProgram ? '<span class="er-groen">✓</span> ' : ''}${esc(titel)}</h3>
            <span class="kampprogram-hoved-knapper">
                ${!udkast && gaarOp && !loeserNej && !kp.egetProgram && !aabneKort.length ? '<button class="knap knap--lille" data-handling="til-tp">Videre til Til TP →</button>' : ''}
                ${kp.egetProgram ? '' : '<button class="knap knap--sekundaer knap--lille" data-handling="kp-fortryd" title="Går tilbage til planen og opsætningen fra før">Fortryd</button>'}
            </span>
        </div>
        ${valgTekst ? `<p class="kampprogram-valg">${valgTekst}</p>` : ''}
        ${kp.forbedret ? `<p class="kampprogram-valg"><span class="er-groen">✓</span> ${esc(kp.forbedret)}</p>` : ''}
        ${kp.melding ? `<p class="kampprogram-valg">${esc(kp.melding.tekst)}</p>${kp.melding.handlinger?.length ? `<p class="diagnose-knapper">${kp.melding.handlinger.map((x, i) => `<button class="knap knap--sekundaer knap--lille" data-handling="diagnose" data-kilde="melding" data-index="${i}"${dis}>${esc(x.tekst)}</button>`).join(' ')}</p>` : ''}` : ''}
        ${kp.note ? `<p class="kampprogram-valg">${esc(kp.note)}</p>` : ''}
        ${kp.handlinger?.length ? `<p class="diagnose-knapper">${kp.handlinger.map((x, i) => `<button class="knap knap--sekundaer knap--lille" data-handling="diagnose" data-kilde="kp" data-index="${i}"${dis}>${esc(x.tekst)}</button>`).join(' ')}</p>` : ''}
        ${kp.prognose?.some((d) => d.igangsaetRisiko > 0.2) ? `<p class="liste-fejl"><b>Risiko for sene kampe:</b> ${kp.prognose.filter((d) => d.igangsaetRisiko > 0.2).map((d) => `${esc(datoTekst(d.dato, { kort: true }))} (${Math.round(d.igangsaetRisiko * 100)} % af de simulerede dage)`).join(', ')} — kampe kan blive sat i gang efter reglementets grænse (kl. 20/21/22 for U9–U11/U13–U15/U17+, 2 timer tidligere før skoledag/hverdag).</p>` : ''}
        ${kp.tilbud ? `<p class="kampprogram-valg kampprogram-tilbud">${esc(kp.tilbud.tekst)} <button class="knap knap--lille" data-handling="kp-tilbud"${dis}>${kp.tilbud.projekt ? 'Brug løserens program med ændringerne' : 'Brug løserens program'}</button></p>` : ''}
        ${kort}
        ${aabneKort.length ? '' : kompromisBoks(kp, projekt, { dis, sek, travl })}
        ${kp.elastisk ? `<div class="beslutning elastisk">
            <h4>Planen med færrest regelbrud</h4>
            <p class="daempet">Løseren har lavet den plan, der bryder reglerne mindst. Den bryder:</p>
            <ul class="beslutning-flere">${kp.elastisk.tekster.map((t) => `<li>${esc(t)}</li>`).join('') || '<li>ingen regler</li>'}</ul>
            <p class="daempet">Vil du hellere have en lovlig plan, så brug en af ændringerne ovenfor.</p>
            <button class="knap knap--sekundaer" data-handling="kp-elastisk"${dis}>Brug planen med disse regelbrud</button>
        </div>` : ''}
        ${detaljer.length ? `<div class="kampprogram-fod">${detaljer.map((x) => `<p>${x}</p>`).join('')}</div>` : ''}
    </section>`;
}

const dagTekst = (s) => { const t = Object.entries(s.slut || s.slutPrDag || {}).sort(([a], [b]) => a.localeCompare(b)).map(([, x]) => x); return `slutter ${t.length > 1 ? `${t.slice(0, -1).join(', ')} og ${t.at(-1)}` : t[0] || '–'} · ${s.haltidGnsMin} min i hallen i gns.`; };
const typerTekst = (typer) => typer.slice(0, 2).map(([t, n]) => `${n} × ${TYPE_TEKST[t] || t}`).join(' · ') + (typer.length > 2 ? ' …' : '');

/**
 * Programmer uden kompromiserne (Jesper 2026-10-17): for hvert kompromis — kortere kampe, pausen på dagen, Swiss i
 * grupper … — har planlæggeren lavet et program uden det (kompromis.js lavVarianter, i baggrundstråden). Hver række
 * siger, om det går op, eller hvor mange fejl og hvilke, og har "Brug dette program" og "Lad løseren prøve" (løseren
 * regner på en kopi; resultatet bliver et tilbud). Før var det flueben og én knap — og man så ikke, hvad hvert kostede.
 */
function kompromisBoks(kp, projekt, { dis = '', sek = 60, travl = false } = {}) {
    if (kp.egetProgram) return '';
    const liste = kompromiser(kp.foer, projekt);
    if (!liste.length) return '';
    const v = kp.varianter;
    const resultat = new Map((v?.liste || []).map((x) => [x.noegle, x]));
    // Med resultaterne: færrest fejl først (og evt. en kombination af dem, der går op); ellers rækkerne i kompromisernes orden
    const raekker = v?.liste?.length ? v.liste : variantValg(kp.foer, projekt);
    const regner = v && !v.liste;
    const blokerede = liste.filter((k) => k.blokeret);
    const raekke = (x) => {
        const r = resultat.get(x.noegle);
        const ok = r && !r.fejl && !r.udenTid;
        const effekt = !r ? (regner ? '<span class="daempet">planlæggeren regner …</span>' : '')
            : ok ? '<span class="maerke maerke--ok">går op</span>'
                : `<span class="maerke maerke--fejl">${r.fejl} fejl i Tjek</span>${r.udenTid ? ` <span class="maerke maerke--fejl">${r.udenTid} uden tid</span>` : ''} <span class="valg-detaljer">${esc(typerTekst(r.typer))}</span>`;
        const proever = kp.proeveNoegle === x.noegle;
        return `<div class="variant${ok ? ' er-gaar-op' : ''}">
            <div class="variant-tekst"><span class="valg-linje"><b>${esc(x.tekst)}</b> ${effekt}</span>${r ? `<span class="valg-detaljer">${esc(dagTekst(r))}</span>` : ''}${proever && kp.proeveSvar ? `<span class="valg-detaljer">${esc(kp.proeveSvar)}</span>` : ''}</div>
            <div class="variant-knapper">
                ${r ? `<button class="knap knap--sekundaer knap--lille" data-handling="variant-brug" data-variant="${esc(x.noegle)}"${dis} title="${ok ? 'Lægger programmet ind' : 'Lægger programmet ind med regelbruddene — Tjek viser dem'}. Fortryd bringer det nuværende tilbage.">Brug dette program</button>` : ''}
                ${ok ? '' : `<button class="knap knap--sekundaer knap--lille" data-handling="variant-proeve" data-variant="${esc(x.noegle)}"${dis} title="Løseren prøver at få programmet til at gå op — på en kopi; dit program ændres ikke, før du vælger.">${proever && travl ? 'Løseren prøver …' : 'Lad løseren prøve'}</button>`}
            </div>
        </div>`;
    };
    return `<div class="beslutning kompromiser">
            <h4>Programmer uden kompromiserne</h4>
            <p class="daempet">For at få programmet til at gå op er der givet efter på noget. Her er planlæggerens program uden hvert af dem — du kan bruge et (også med regelbrud: Tjek viser hvor) eller lade løseren prøve at få det til at gå op.</p>
            ${v?.liste?.length ? `<p class="daempet">Dit program nu: ${esc(dagTekst(bedoemPlan(projekt)))}</p>` : ''}
            ${kp.proeveSvar && !raekker.some((x) => x.noegle === kp.proeveNoegle) ? `<p>${esc(kp.proeveSvar)}</p>` : ''}
            <div class="variant-liste">${raekker.map(raekke).join('')}</div>
            ${blokerede.length ? `<p class="daempet">${blokerede.map((k) => esc(k.tekst)).join(' · ')}</p>` : ''}
            ${v?.fejl ? `<p class="daempet">Planlæggeren kunne ikke lave programmerne: ${esc(v.fejl)}</p>` : ''}
            <p class="optimer daempet">Løseren må prøve i <select data-felt="optimerSek" aria-label="Tid til løseren" title="Hvor længe løseren må prøve (samme tid som ved 'Forbedr med løseren')">
                ${tidValg(sek)}
            </select></p>
        </div>`;
}

const OPTIMER_TIDER = [10, 30, 60, 120, 240, 360];
const tidValg = (sek) => OPTIMER_TIDER.map((n) => `<option value="${n}" ${sek === n ? 'selected' : ''}>${n < 120 ? `${n} sek` : `${n / 60} min`}</option>`).join('');
const FASE_KORT = { pulje: 'P', cup: '', swiss: 'R' };
const RUNDE_KORT = { 'Finale': 'Finale', 'Semifinale': 'Semi', 'Kvartfinale': 'Kvart', '1/8-finale': '1/8' };

/** Farvetone pr. kategori — fast ud fra kategoriens plads i listen. */
export function hueFor(projekt, kategoriId) {
    const i = projekt.kategorier.findIndex((k) => k.id === kategoriId);
    return Math.round(((i < 0 ? 0 : i) * 137.508) % 360);
}

/** Kort navn til kortet: "P1 #1–#2", "Semi: Pulje 1 #1 – …", "R2 k3". */
export function kortNavn(kamp) {
    if (kamp.fase === 'pulje') {
        const m = kamp.navn.match(/#(\d+) – #(\d+)$/);
        const gruppe = (kamp.gruppe || '').replace(/^Pulje\s*0*/i, 'P');
        return m ? `${gruppe} #${m[1]}–#${m[2]}` : kamp.navn;
    }
    if (kamp.fase === 'swiss') return kamp.spillere.length ? `R${kamp.runde} ${kamp.navn.replace(/^.*: /, '')}` : `R${kamp.runde} k${kamp.tpRef.swissKamp || ''}`;
    const r = RUNDE_KORT[kamp.rundeNavn] || kamp.rundeNavn || 'Cup';
    return `${r}${kamp.tpRef.matchnr ? ` #${kamp.tpRef.matchnr}` : ''}`;
}

function spillerTekst(projekt, id) {
    const s = projekt.spillere[id];
    return s ? `${s.fornavn} ${s.efternavn} (${s.klub})` : id;
}

function tooltip(projekt, tjek, kamp) {
    const linjer = [`${kamp.kategori} — ${kamp.navn}`];
    if (kamp.spillere.length) linjer.push(...kamp.spillere.map((s) => '• ' + spillerTekst(projekt, s)));
    else if (kamp.muligeSpillere.length) linjer.push(`Mulige spillere: ${kamp.muligeSpillere.length}`);
    for (const p of tjek.prKamp.get(kamp.id) || []) linjer.push(`${p.alvor === 'fejl' ? '✖' : p.alvor === 'advarsel' ? '▲' : 'ℹ'} ${p.tekst}`);
    return linjer.join('\n');
}

export function renderPlan(container, projekt, tjek, tilstand, handlers) {
    if (!projekt) {
        container.innerHTML = '<div class="panel"><h2>Program</h2><p class="panel-sub">Åbn en .TP-fil under trin 1 (Fil) først.</p></div>';
        return;
    }
    const dage = projekt.opsaetning.dage;
    const dag = dage.find((d) => d.dato === tilstand.dag) || dage[0];
    const slotMin = projekt.opsaetning.slotMin;
    const katMap = new Map(projekt.kategorier.map((k) => [k.id, k]));
    const soeg = (tilstand.soeg || '').trim().toLowerCase();
    const soegSpillere = new Set();
    if (soeg) for (const s of Object.values(projekt.spillere)) if (`${s.fornavn} ${s.efternavn} ${s.klub}`.toLowerCase().includes(soeg)) soegSpillere.add(s.id);
    const laaste = new Set(projekt.laast || []);
    const statistik = bedoemPlan(projekt);
    const score = scorePlan(projekt);
    const scoreTitel = score.dele.map((d) => `${d.navn}: ${d.vaerdi} ${d.enhed} × ${d.vaegt} = ${d.bidrag}`).join('\n');
    const valgt = projekt.kampe.find((k) => k.id === tilstand.valgtKamp);
    const valgtSpillere = new Set(valgt ? valgt.spillere : []);
    const fremhaev = new Set(tilstand.fremhaev || []);
    // Valgt kamp (klik-flyt): hvert slot på dagen farves efter, om kampen kan ligge der (slotvurdering.js)
    const vurdering = tilstand.valgtIds ? vurderSlots(projekt, lavRegelmodel(projekt), tilstand.valgtIds.split(','), dag) : null;

    const passer = (k) => {
        if (tilstand.filter && k.kategori !== tilstand.filter) return false;
        if (soeg) {
            const kat = k.kategori.toLowerCase();
            if (!kat.includes(soeg) && !k.navn.toLowerCase().includes(soeg) && !k.spillere.some((s) => soegSpillere.has(s))) return false;
        }
        return true;
    };

    // Swiss Ladder-runder vises som én blok pr. runde i et slot (design § 7.2):
    // TP har én tid pr. runde, og blokken trækkes, låses og fjernes samlet.
    const kampMap = new Map(projekt.kampe.map((k) => [k.id, k]));
    const grupper = (kampe) => {
        const ud = [];
        const blokke = new Map();
        for (const k of kampe) {
            if (k.fase !== 'swiss') { ud.push({ k, ids: [k.id] }); continue; }
            const n = `${k.kategori}|${k.tpRef.draw}|${k.runde}`;
            if (!blokke.has(n)) { const g = { k, ids: [] }; blokke.set(n, g); ud.push(g); }
            blokke.get(n).ids.push(k.id);
        }
        return ud;
    };
    const rang = { fejl: 3, advarsel: 2, info: 1 };
    const kort = (k, ids = [k.id]) => {
        const kat = katMap.get(k.kategori);
        const blok = ids.length > 1 || k.fase === 'swiss';
        const alle = ids.map((id) => kampMap.get(id)).filter(Boolean);
        let alvor = null;
        for (const id of ids) { const a = alvorForKamp(tjek, id); if (a && (!alvor || rang[a] > rang[alvor])) alvor = a; }
        const klasser = ['kort'];
        if (kat?.halvBane && !blok) klasser.push('er-halv');
        if (blok) klasser.push('er-blok');
        if (alvor) klasser.push(`er-${alvor}`);
        if (!alle.some(passer)) klasser.push('er-daempet');
        if (ids.includes(tilstand.valgtKamp)) klasser.push('er-valgt');
        else if (valgtSpillere.size && alle.some((x) => x.spillere.some((s) => valgtSpillere.has(s)))) klasser.push('er-relateret');
        if (ids.some((id) => fremhaev.has(id))) klasser.push('er-fremhaevet');
        if (!k.spillere.length) klasser.push('er-ukendt');
        const laast = ids.every((id) => laaste.has(id));
        if (laast) klasser.push('er-laast');
        let titel, tekst;
        if (blok) {
            const kendte = alle.filter((x) => x.spillere.length);
            titel = [`${k.kategori} — Swiss Ladder runde ${k.runde}, ${ids.length} kampe i dette slot`,
                ...kendte.map((x) => '• ' + x.spillere.map((s) => spillerTekst(projekt, s)).join(' – ')),
                ...[...new Set(ids.flatMap((id) => (tjek.prKamp.get(id) || []).map((p) => `${p.alvor === 'fejl' ? '✖' : '▲'} ${p.tekst}`)))]].join('\n');
            tekst = `Runde ${k.runde} · ${ids.length} ${ids.length === 1 ? 'kamp' : 'kampe'}${kat?.halvBane ? ' · halve baner' : ''}`;
        } else {
            titel = tooltip(projekt, tjek, k);
            tekst = kortNavn(k);
        }
        return `<div class="${klasser.join(' ')}" draggable="true" tabindex="0" role="button" data-kamp="${esc(ids.join(','))}" style="--hue:${hueFor(projekt, k.kategori)}" title="${esc(titel)}${laast ? '\nLåst — klik på låsen for at låse op' : ''}">${laast ? `<button type="button" class="kort-laas" data-laas="${esc(ids.join(','))}" title="Låst: beholder tiden, når programmet laves igen. Klik for at låse op." aria-label="Lås op"><svg viewBox="0 0 24 24" width="0.9em" height="0.9em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-0.1em" aria-hidden="true"><path d="M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4"/></svg></button>` : ''}<b>${esc(k.kategori)}</b><span>${esc(tekst)}</span></div>`;
    };

    // Kampe pr. slot på den valgte dag
    const prSlot = new Map();
    const placeret = new Set();
    for (const k of projekt.kampe) {
        const p = projekt.plan[k.id];
        if (!p) continue;
        placeret.add(k.id);
        if (p.dag !== dag.dato) continue;
        if (!prSlot.has(p.slot)) prSlot.set(p.slot, []);
        prSlot.get(p.slot).push(k);
    }
    const slots = slotsForDag(dag, slotMin);
    const ekstraSlots = [...prSlot.keys()].filter((s) => !slots.includes(s)).sort();
    const sortKampe = (liste) => liste.sort((a, b) => a.kategori.localeCompare(b.kategori, 'da') || (a.gruppe || '').localeCompare(b.gruppe || '', 'da') || a.runde - b.runde || a.id.localeCompare(b.id));

    const raekker = [...slots, ...ekstraSlots].map((slot) => {
        const kampe = sortKampe(prSlot.get(slot) || []);
        const halve = kampe.filter((k) => katMap.get(k.kategori)?.halvBane).length;
        const brugt = (kampe.length - halve) + Math.ceil(halve / 2);
        const baner = slots.includes(slot) ? banerISlot(dag, slot, slotMin) : 0;
        const { reserveret } = slots.includes(slot) ? puljeKapacitet(dag, slot, projekt.raekker, slotMin) : { reserveret: new Map() };
        // Reserverede puljer vises for sig: "U09 D 4/5"
        const puljeTekst = [...reserveret.entries()].map(([rid, b]) => {
            const egne = kampe.filter((k) => katMap.get(k.kategori)?.raekke === rid);
            const h = egne.filter((k) => katMap.get(k.kategori)?.halvBane).length;
            return `${esc(rid)} ${(egne.length - h) + Math.ceil(h / 2)}/${b}`;
        }).join(' · ');
        const problemer = tjek.prSlot.get(`${dag.dato}|${slot}`) || [];
        const fejl = problemer.some((p) => p.alvor === 'fejl');
        const klasse = brugt > baner ? 'er-over' : fejl ? 'er-fejl' : brugt === baner && baner ? 'er-fuld' : '';
        return `
        <tr class="slot ${klasse}" data-slot="${slot}">
            <th scope="row"><span class="tid">${slot}</span><span class="fyld">${brugt}/${baner}</span>${puljeTekst ? `<span class="fyld fyld--pulje">${puljeTekst}</span>` : ''}</th>
            <td class="celle${vurdering?.has(slot) ? ` slot-${vurdering.get(slot).niveau}` : ''}" data-slot="${slot}" data-dag="${dag.dato}"${vurdering?.has(slot) ? ` title="${esc(vurdering.get(slot).grunde.length ? vurdering.get(slot).grunde.join('; ') : 'Kampen kan ligge her uden nye problemer')}"` : ''}>${grupper(kampe).map(({ k, ids }) => kort(k, ids)).join('')}</td>
        </tr>`;
    }).join('');

    // Ikke placerede, grupperet pr. kategori
    const ikkePlacerede = projekt.kampe.filter((k) => !placeret.has(k.id));
    const prKat = new Map();
    for (const k of ikkePlacerede) { if (!prKat.has(k.kategori)) prKat.set(k.kategori, []); prKat.get(k.kategori).push(k); }
    const sidepanel = [...prKat.entries()].map(([kat, kampe]) => `
        <details open>
            <summary><span class="prik" style="--hue:${hueFor(projekt, kat)}"></span>${esc(kat)} <span class="daempet">${kampe.length}</span></summary>
            <div class="kortliste">${grupper(sortKampe(kampe)).map(({ k, ids }) => kort(k, ids)).join('')}</div>
        </details>`).join('');

    // Spillerpanel: den valgte kamps spillere med alle deres kampe og haltid
    let spillerPanel = '';
    if (valgt && valgt.spillere.length) {
        spillerPanel = valgt.spillere.map((s) => {
            const kampe = projekt.kampe.filter((k) => k.spillere.includes(s)).map((k) => ({ k, p: projekt.plan[k.id] }))
                .sort((a, b) => (a.p ? `${a.p.dag}T${a.p.slot}` : '~').localeCompare(b.p ? `${b.p.dag}T${b.p.slot}` : '~'));
            const prDag = new Map();
            for (const { p } of kampe) if (p) { if (!prDag.has(p.dag)) prDag.set(p.dag, []); prDag.get(p.dag).push(p.slot); }
            const haltid = [...prDag.entries()].map(([d, tider]) => `${datoTekst(d, { kort: true })}: ${tider[0]}–${plusMin(tider[tider.length - 1], slotMin)}`).join(', ');
            return `<div class="spiller">
                <h4>${esc(spillerTekst(projekt, s))}</h4>
                <p class="daempet">${kampe.length} kampe${haltid ? ` · i hallen ${esc(haltid)}` : ''}</p>
                <ul>${kampe.map(({ k, p }) => `<li data-kamp="${esc(k.id)}" class="${k.id === valgt.id ? 'er-valgt' : ''}">${p ? `${datoTekst(p.dag, { kort: true })} ${p.slot}` : '<em>ingen tid</em>'} · ${esc(k.kategori)} ${esc(kortNavn(k))}</li>`).join('')}</ul>
            </div>`;
        }).join('');
    }

    const antalFejl = tjek.antal.fejl, antalAdv = tjek.antal.advarsel;
    // Én primær (rød) handling ad gangen: uden plan er det "Lav forslag"; med en plan er det løseren, som er
    // anbefalet — den kører kun, når man trykker (Jesper 2026-10-09)
    const harPlan = placeret.size > 0;
    const problemer = tilstand.visning === 'problemer';
    // Panelet fra 'Lav kampprogram' vises for det projekt, det blev lavet til
    const kp = panelGaelder(tilstand.kampprogram, projekt) ? tilstand.kampprogram : null;
    // Prognosen for programmet (kamplaengde.js: prognoseDag) — regnes igen, når programmet ændres
    if (kp && kp.prognoseFor !== projekt) {
        kp.prognose = projekt.opsaetning.dage.map((d) => ({ dato: d.dato, ...(prognoseDag(projekt, d.dato) || {}) })).filter((d) => d.planSlut);
        kp.prognoseFor = projekt;
    }
    const gitterHistorik = tilstand.gitterHistorik || [];
    const gitterTop = gitterHistorik[gitterHistorik.length - 1];
    const gitterAntal = gitterHistorik.length;
    const aabneKort = kp ? kp.beslutninger.kort.filter((k) => !kp.beholdt.includes(k.noegle)) : [];
    const travl = !!tilstand.arbejder || !!tilstand.optimerer;
    // Løseren forbedrer hele programmet (ikke en prøve på en kopi): det, der vises, er et udkast, som bliver skiftet ud
    const udkast = !!tilstand.optimerer && !tilstand.optimerProeve;
    const anbefalLoeser = projekt.opsaetning.autoLoeser === false && harPlan && !travl && !tilstand.alternativer && !aabneKort.length && tilstand.forslag?.kilde !== 'loeser';
    const sek = tilstand.optimerSek || 60;
    // Løseren kører af sig selv efter "Lav kampprogram" (opsaetning.autoLoeser); så ligger knappen under "Mere"
    const autoLoeser = projekt.opsaetning.autoLoeser !== false;
    const loeserKnap = `<span class="optimer">
                <button class="knap ${harPlan && !autoLoeser ? '' : 'knap--sekundaer'}" data-handling="optimer" ${tilstand.optimerer ? 'disabled' : ''} title="Sender et anonymiseret planlægningsproblem (kun kamp-id'er og tider) til løseren, som leder efter en bedre plan under alle hårde regler. Låste kampe beholder deres tid.">${tilstand.optimerer ? 'Løseren regner …' : autoLoeser ? 'Forbedr med løseren igen' : 'Forbedr med løseren'}</button>
                <select data-felt="optimerSek" aria-label="Tid til løseren" title="Hvor længe løseren må regne. Den stopper selv, når den ikke finder bedre planer.">
                    ${tidValg(sek)}
                </select></span>${dage.length > 1 ? `
                <button class="knap knap--sekundaer" data-handling="optimer-dag" data-dato="${dag.dato}" ${tilstand.optimerer ? 'disabled' : ''} title="Løseren arbejder kun på ${esc(datoTekst(dag.dato))} — kampene på de andre dage beholder deres tid (fx når du selv har rettet dem til). Låste kampe beholder også deres tid.">Forbedr kun ${esc(datoTekst(dag.dato, { kort: true }))} med løseren</button>` : ''}`;
    // Køen først (den kan ellers ikke ses, mens kampprogrammets panel står åbent), og en prøve siger, hvad der prøves
    const loeserStatus = tilstand.loeserKoe ? tilstand.loeserKoe
        : tilstand.optimerElastisk ? 'Ingen lovlig plan — løseren finder planen med færrest regelbrud …'
        : tilstand.optimerDiagnose ? 'Ingen lovlig plan — løseren undersøger, hvilke ændringer der hjælper …'
            : tilstand.optimerProeve ? `Løseren prøver: ${tilstand.optimerProeve} …`
            : tilstand.optimerAuto ? 'Løseren forbedrer programmet …'
            : tilstand.optimerDag ? `Løseren regner kun på ${datoTekst(tilstand.optimerDag, { kort: true })} …` : 'Løseren regner …';
    const slut = Object.entries(statistik.slutPrDag);
    const statusTal = (vaerdi, etiket, klasse = '') => `<div class="status-tal ${klasse}"><b>${esc(String(vaerdi))}</b><span>${esc(etiket)}</span></div>`;
    container.innerHTML = `
    <div class="plan-hoved">
        <div class="dagfaner" role="tablist">
            ${dage.map((d) => `<button class="dagfane ${d.dato === dag.dato ? 'er-aktiv' : ''}" data-dag="${d.dato}">${datoTekst(d.dato)}</button>`).join('')}
        </div>
        <div class="raekke-knapper">
            <select data-felt="filter" aria-label="Filtrér kategori">
                <option value="">Alle kategorier</option>
                ${projekt.kategorier.map((k) => `<option value="${esc(k.id)}" ${tilstand.filter === k.id ? 'selected' : ''}>${esc(k.id)}</option>`).join('')}
            </select>
            <input type="search" data-felt="soeg" placeholder="Søg spiller, klub eller kamp" value="${esc(tilstand.soeg || '')}" aria-label="Søg">
            <button class="knap ${harPlan ? 'knap--sekundaer' : ''}" data-handling="kampprogram" ${travl ? 'disabled' : ''} title="Planneren vælger kamplængde og pause, bygger kampene, laver flere forslag og tager det bedste. Låste kampe beholder deres tid. Går programmet ikke op, får du valgmuligheder, der allerede er afprøvet.">${harPlan ? 'Lav kampprogram igen' : 'Lav kampprogram'}</button>
            ${autoLoeser ? '' : loeserKnap}
            <details class="menu">
                <summary class="knap knap--sekundaer">Mere</summary>
                <div class="menu-liste">
                    ${autoLoeser ? loeserKnap : ''}
                    <button class="knap knap--sekundaer" data-handling="kun-uden-tid" title="Efter et afbud eller en ny lodtrækning i TP: alle kampe, der har tid, beholder den — kun kampe uden tid planlægges, og løseren flytter helst ikke de andre">Planlæg kun kampe uden tid</button>
                    <button class="knap knap--sekundaer" data-handling="forslag" title="Planlægger alle kampe forfra på et øjeblik med den kamplængde og pause, der er sat — uden at prøve andre">Lav forslag med nuværende kamplængde</button>
                    <button class="knap knap--sekundaer" data-handling="forslag-dag" title="Planlægger kun denne dag om; andre dage og låste kampe røres ikke">Lav forslag kun for ${esc(datoTekst(dag.dato, { kort: true }))}</button>
                    <button class="knap knap--sekundaer" data-handling="alternativer" title="Laver op til 8 forskellige forslag med forskellige prioriteringer, som du kan bladre imellem">Andre forslag at vælge imellem</button>
                    ${tilstand.filter ? `<button class="knap knap--sekundaer" data-handling="laas-kategori" title="Lås alle placerede kampe i ${esc(tilstand.filter)}, så forslaget ikke flytter dem">Lås ${esc(tilstand.filter)}</button>
                    <button class="knap knap--sekundaer" data-handling="laas-op-kategori">Lås ${esc(tilstand.filter)} op</button>` : ''}
                    <button class="knap knap--sekundaer" data-handling="ryd-dag">Ryd ${esc(datoTekst(dag.dato, { kort: true }))}</button>
                </div>
            </details>
        </div>
    </div>
    ${tilstand.alternativer ? alternativBjaelke(tilstand.alternativer) : ''}
    ${tilstand.arbejder ? `<p class="arbejder" role="status"><span class="spinner" aria-hidden="true"></span>${esc(tilstand.arbejder)}</p>` : ''}
    ${tilstand.optimerer ? `<div class="arbejder arbejder--loeser" role="status">
        <span class="spinner" aria-hidden="true"></span>
        <div class="arbejder-tekst">
            <b>${esc(loeserStatus)}</b> <span class="daempet" data-optimer-ur>${esc(tilstand.optimerUr?.() || '')}</span>
            <span class="fremdrift" aria-hidden="true"><span data-optimer-bar style="width:${Math.round((tilstand.optimerFremdrift?.() || 0) * 100)}%"></span></span>
            ${udkast ? '<span class="daempet">Programmet herunder er et <b>første udkast</b>. Vent med at taste det i TP, til løseren er færdig — så skifter det til løserens program.</span>' : ''}
        </div>
        <button class="knap knap--sekundaer knap--lille" data-handling="stopOptimer" ${tilstand.optimerStopper ? 'disabled' : ''} title="Løseren stopper nu og afleverer den bedste plan, den har fundet indtil nu.">${tilstand.optimerStopper ? 'Stopper …' : 'Stop og brug det bedste'}</button></div>` : ''}
    ${kp ? kampprogramPanel(kp, aabneKort, projekt, { travl, sek, udkast, fejl: antalFejl }) : ''}
    <div class="status-linje">
        ${statusTal(`${placeret.size}/${projekt.kampe.length}`, 'kampe har tid', ikkePlacerede.length ? 'er-roed' : '')}
        ${statusTal(antalFejl, 'fejl', antalFejl ? 'er-roed' : 'er-ok')}
        ${statusTal(antalAdv, antalAdv === 1 ? 'advarsel' : 'advarsler', antalAdv ? 'er-gul' : '')}
        ${slut.length ? statusTal(slut.map(([, t]) => t).join(' · '), `slut ${slut.map(([d]) => datoTekst(d, { kort: true })).join(' · ')}`) : ''}
        ${harPlan ? statusTal(`${statistik.haltidGnsMin} min`, 'tid i hallen, gns.') : ''}
        ${harPlan ? statusTal(statistik.langeHuller, `venter over ${statistik.maxVentetidMin} min`, statistik.langeHuller ? 'er-gul' : '') : ''}
        ${laaste.size ? statusTal(laaste.size, laaste.size === 1 ? 'låst kamp' : 'låste kampe') : ''}
        ${laaste.size ? `<button class="knap knap--sekundaer knap--lille" data-handling="laas-alle-op" ${travl ? 'disabled' : ''} title="Alle låste kampe kan flyttes igen, når du laver kampprogrammet, et forslag eller bruger løseren">Lås alle op</button>` : ''}
    </div>
    ${tilstand.fortryd?.efter === projekt ? `<p class="fortryd-bjaelke">${esc(tilstand.fortryd.tekst)} <button class="knap knap--sekundaer knap--lille" data-handling="fortryd">Fortryd</button></p>`
        : gitterTop?.efter === projekt ? `<p class="fortryd-bjaelke">${esc(gitterTop.tekst)} ${gitterTop.laasOp && gitterTop.laasOp.split(',').every((id) => laaste.has(id)) ? '<button class="knap knap--sekundaer knap--lille" data-handling="laas-op-flyttet">Lås op</button> ' : ''}<button class="knap knap--sekundaer knap--lille" data-handling="fortryd-gitter" title="Ctrl+Z">Fortryd${gitterAntal > 1 ? ` (${gitterAntal})` : ''}</button></p>` : ''}
    ${anbefalLoeser ? `<p class="anbefaling"><b>Anbefalet:</b> tryk "Forbedr med løseren". Den regner i op til ${sek < 120 ? `${sek} sekunder` : `${sek / 60} minutter`} og finder som regel en plan med kortere ventetid og tid i hallen. Du vælger selv, om du vil bruge den.</p>` : ''}
    <div class="visning-skift" role="tablist" aria-label="Visning">
        <button role="tab" class="visning ${problemer ? '' : 'er-aktiv'}" data-visning="gitter" aria-selected="${!problemer}">Plan</button>
        <button role="tab" class="visning ${problemer ? 'er-aktiv' : ''}" data-visning="problemer" aria-selected="${problemer}">Problemer${antalFejl ? ` <span class="maerke maerke--fejl">${antalFejl} fejl</span>` : ''}${antalAdv ? ` <span class="maerke maerke--advarsel">${antalAdv}</span>` : ''}</button>
    </div>
    ${problemer ? '' : `<p class="plan-hjaelp daempet">Træk et kort til et slot — eller klik på kortet og derefter på et slot. Træk det til listen til højre for at fjerne tiden. En flyttet kamp låses (hængelåsen på kortet) — klik på låsen for at låse den op. <span title="${esc('Vægtet sum af de bløde kriterier — lavere er bedre. Vægtene står under Avanceret i opsætningen.\n' + scoreTitel)}">Programmets score: ${score.total} (lavere er bedre).</span></p>`}
    ${tilstand.forslag && !kp ? `<p class="plan-status forslag-info">${esc(tilstand.forslag.tekst)}${tilstand.forslag.ikkePlaceret.length ? ` Berørte kampe: ${tilstand.forslag.ikkePlaceret.slice(0, 6).map((x) => `${esc(x.kategori)} ${esc(x.navn)} (${esc(x.brud || x.aarsag)})`).join('; ')}${tilstand.forslag.ikkePlaceret.length > 6 ? ' …' : ''}` : ''}</p>
    ${tilstand.forslag.handlinger?.length ? `<p class="diagnose-knapper">${tilstand.forslag.handlinger.map((x, i) => `<button class="knap knap--sekundaer" data-handling="diagnose" data-index="${i}">${esc(x.tekst)}</button>`).join(' ')}</p>` : ''}
    ${tilstand.forslag.ikkePlaceret.length ? `<ul class="loesninger">${loesningsforslag(projekt, tilstand.forslag.ikkePlaceret).map((f, i) => `<li><span>${esc(f.tekst)}</span>${f.handling ? ` <button class="knap knap--sekundaer knap--lille" data-handling="loesning" data-index="${i}">${esc(f.handling.tekst)} og lav forslag igen</button>` : ''}</li>`).join('')}</ul>
    ${tilstand.nedskaering ? '' : `<p><button class="knap knap--sekundaer" data-handling="ned-find" title="Afprøver færre Swiss Ladder-runder og spil over to dage med planlæggeren, og viser hvad hvert forslag koster i kampe pr. spiller. Intet ændres, før du vælger.">Prøv færre runder eller to dage</button></p>`}` : ''}` : ''}
    ${tilstand.nedskaering ? nedskaeringPanel(tilstand.nedskaering) : ''}
    ${problemer ? '<div class="tjek-indhold"></div>' : `<div class="plan-layout">
        <div class="gitter-hylster${udkast ? ' er-udkast' : ''}">${udkast ? '<p class="udkast-maerke"><span class="spinner spinner--lille" aria-hidden="true"></span> Udkast — løseren arbejder</p>' : ''}
            <table class="gitter ${tilstand.valgtIds ? 'kan-flyttes' : ''}">
                <tbody>${raekker}</tbody>
            </table>
        </div>
        <aside class="sidepanel">
            <section class="ikke-placeret" data-drop="fjern">
                <h3>Ikke placeret <span class="daempet">${ikkePlacerede.length}</span></h3>
                ${sidepanel || '<p class="daempet">Alle kampe har en tid.</p>'}
            </section>
            ${valgt ? `<section class="spillerpanel"><h3>Den valgte kamp</h3>
                <p class="daempet">Klik på et slot i gitteret for at flytte kampen dertil.</p>
                <p class="raekke-knapper" style="margin:6px 0 4px"><button class="knap knap--sekundaer knap--lille" data-handling="fjern-valgte">Fjern tiden</button>${projekt.plan[valgt.id] ? `<button class="knap knap--sekundaer knap--lille" data-handling="laas-valgte" data-ids="${esc(tilstand.valgtIds || valgt.id)}" title="${laaste.has(valgt.id) ? 'Kampen må flyttes igen, når programmet laves igen' : 'Kampen beholder sin tid, når programmet laves igen'}">${laaste.has(valgt.id) ? 'Lås op' : 'Lås'}</button>` : ''}<button class="knap knap--sekundaer knap--lille" data-handling="fravaelg">Fravælg</button></p>
                ${laaste.has(valgt.id) ? '<p class="daempet">Kampen er låst og beholder sin tid, når programmet laves igen.</p>' : ''}
                ${spillerPanel}</section>` : ''}
        </aside>
    </div>`}`;
    if (problemer) renderTjek(container.querySelector('.tjek-indhold'), projekt, tjek, handlers.tjek);

    // Lytterne sættes én gang på beholderen (delegering), ikke ved hver gentegning.
    if (!container.dataset.bundet) {
        bind(container, handlers);
        container.dataset.bundet = '1';
    }
    if (tilstand.fremhaev?.length) {
        const el = container.querySelector(`[data-kamp="${CSS.escape(tilstand.fremhaev[0])}"]`);
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
}

/** Bjælken til at bladre mellem alternative forslag (tilstand.alternativer = { liste, index, foer }). */
function alternativBjaelke(alt) {
    const a = alt.liste[alt.index];
    if (!a) return '';
    const s = a.statistik;
    const slut = Object.entries(s.slutPrDag).map(([d, t]) => `${datoTekst(d, { kort: true })} ${t}`).join(', ');
    return `
    <div class="alternativer">
        <button class="knap knap--sekundaer knap--lille" data-handling="alt-forrige" ${alt.index === 0 ? 'disabled' : ''} aria-label="Forrige forslag">◀</button>
        <div class="alternativ-tekst">
            <strong>Forslag ${alt.index + 1} af ${alt.liste.length}: ${esc(a.navn)}</strong>
            <span class="daempet">${esc(a.beskrivelse)}</span>
            <span>score <b>${a.score ?? '–'}</b> · haltid gns. <b>${s.haltidGnsMin} min</b> · ventetid gns. <b>${s.ventetidGnsMin} min</b> · <b class="${s.langeHuller ? 'er-roed' : ''}">${s.langeHuller} med hul over ${s.maxVentetidMin} min</b> · slut ${esc(slut)} · <b class="${(a.brud?.length || 0) + a.ikkePlaceret.length ? 'er-roed' : ''}">${(a.brud?.length || 0) + a.ikkePlaceret.length} med regelbrud</b>${alt.fejl != null ? ` · <b class="${alt.fejl ? 'er-roed' : ''}">${alt.fejl} fejl</b>, ${alt.advarsler} advarsler` : ''}</span>
        </div>
        <button class="knap knap--sekundaer knap--lille" data-handling="alt-naeste" ${alt.index >= alt.liste.length - 1 ? 'disabled' : ''} aria-label="Næste forslag">▶</button>
        <span class="raekke-knapper">
            <button class="knap knap--lille" data-handling="alt-brug">Brug dette</button>
            <button class="knap knap--sekundaer knap--lille" data-handling="alt-fortryd">Fortryd</button>
        </span>
    </div>`;
}

function plusMin(slot, min) {
    const [t, m] = slot.split(':').map(Number);
    const sum = t * 60 + m + min;
    return `${String(Math.floor(sum / 60)).padStart(2, '0')}:${String(sum % 60).padStart(2, '0')}`;
}

function bind(container, h) {
    container.addEventListener('click', (e) => {
        const dagKnap = e.target.closest('[data-dag]');
        if (dagKnap && dagKnap.classList.contains('dagfane')) { h.vaelgDag(dagKnap.dataset.dag); return; }
        const knap = e.target.closest('[data-handling]');
        if (knap) {
            const hd = knap.dataset.handling;
            if (hd === 'ryd-dag') h.rydDag();
            else if (hd === 'kampprogram') h.lavKampprogram();
            else if (hd === 'beslutning') {
                const kortEl = knap.closest('[data-kort]');
                const valgt = kortEl?.querySelector('input[type=radio]:checked')?.value;
                if (valgt === 'behold') h.beholdBeslutning(Number(kortEl.dataset.kort));
                else if (valgt != null) h.brugBeslutning(Number(kortEl.dataset.kort), Number(valgt));
            }
            else if (hd === 'kp-fortryd') h.fortrydKampprogram();
            else if (hd === 'kp-elastisk') h.brugElastisk();
            else if (hd === 'kp-tilbud') h.brugTilbud();
            else if (hd === 'variant-brug') h.brugVariant(knap.dataset.variant);
            else if (hd === 'variant-proeve') h.proeveVariant(knap.dataset.variant);
            else if (hd === 'til-tp') h.tilTP();
            else if (hd === 'kun-uden-tid') h.lavKampprogram({ behold: true });
            else if (hd === 'forslag') h.lavForslag(false);
            else if (hd === 'forslag-dag') h.lavForslag(true);
            else if (hd === 'laas-kategori') h.laasKategori(true);
            else if (hd === 'laas-op-kategori') h.laasKategori(false);
            else if (hd === 'alternativer') h.lavAlternativer();
            else if (hd === 'optimer') h.optimer();
            else if (hd === 'optimer-dag') h.optimerDag(knap.dataset.dato);
            else if (hd === 'stopOptimer') h.stopOptimer();
            else if (hd === 'alt-forrige') h.bladreAlternativ(-1);
            else if (hd === 'alt-naeste') h.bladreAlternativ(1);
            else if (hd === 'alt-brug') h.brugAlternativ();
            else if (hd === 'alt-fortryd') h.fortrydAlternativ();
            else if (hd === 'diagnose') h.diagnoseHandling(Number(knap.dataset.index), knap.dataset.kilde || null);
            else if (hd === 'loesning') h.brugLoesning(Number(knap.dataset.index));
            else if (hd === 'ned-find') h.findNedskaering();
            else if (hd === 'ned-brug') h.brugNedskaering(Number(knap.dataset.index));
            else if (hd === 'ned-luk') h.lukNedskaering();
            else if (hd === 'fortryd') h.fortryd();
            else if (hd === 'fortryd-gitter') h.fortrydGitter();
            else if (hd === 'fjern-valgte') { const ids = h.valgteIds(); if (ids) { h.vaelgKamp(ids); h.fjern(ids); } }
            else if (hd === 'laas-valgte') h.laasKamp(knap.dataset.ids);
            else if (hd === 'laas-alle-op') h.laasAlleOp();
            else if (hd === 'laas-op-flyttet') h.laasOpFlyttet();
            else if (hd === 'fravaelg') { const ids = h.valgteIds(); if (ids) h.vaelgKamp(ids); }
            return;
        }
        const vis = e.target.closest('[data-visning]');
        if (vis) { h.visning(vis.dataset.visning); return; }
        const li = e.target.closest('li[data-kamp]');
        if (li) { h.visKamp(li.dataset.kamp); return; }
        const laasKnap = e.target.closest('.kort-laas[data-laas]');
        if (laasKnap) { h.laasKamp(laasKnap.dataset.laas); return; }
        const kort = e.target.closest('.kort[data-kamp]');
        if (kort) { h.vaelgKamp(kort.dataset.kamp); return; }
        const celle = e.target.closest('.celle[data-slot]');
        if (celle && h.valgteIds()) h.flytValgte(celle.dataset.dag, celle.dataset.slot);
    });
    // Tastatur: Enter/mellemrum på et kort vælger det
    container.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const kort = e.target.closest?.('.kort[data-kamp]');
        if (kort) { e.preventDefault(); h.vaelgKamp(kort.dataset.kamp); }
    });
    container.addEventListener('change', (e) => {
        if (e.target.dataset.felt === 'filter') h.filter(e.target.value);
        else if (e.target.dataset.felt === 'optimerSek') h.optimerSek(Number(e.target.value) || 60);
    });
    container.addEventListener('input', (e) => {
        if (e.target.dataset.felt === 'soeg') h.soeg(e.target.value);
    });

    // Træk-og-slip
    container.addEventListener('dragstart', (e) => {
        const kort = e.target.closest?.('.kort[data-kamp]');
        if (!kort) return;
        e.dataTransfer.setData('text/plain', kort.dataset.kamp);
        e.dataTransfer.effectAllowed = 'move';
        kort.classList.add('er-traekket');
    });
    container.addEventListener('dragend', (e) => {
        e.target.closest?.('.kort')?.classList.remove('er-traekket');
        for (const el of container.querySelectorAll('.er-drop-over')) el.classList.remove('er-drop-over');
    });
    const maal = (e) => e.target.closest?.('.celle[data-slot], [data-drop="fjern"]');
    container.addEventListener('dragover', (e) => {
        const m = maal(e);
        if (!m) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        m.classList.add('er-drop-over');
    });
    container.addEventListener('dragleave', (e) => {
        const m = maal(e);
        if (m && !m.contains(e.relatedTarget)) m.classList.remove('er-drop-over');
    });
    container.addEventListener('drop', (e) => {
        const m = maal(e);
        if (!m) return;
        e.preventDefault();
        m.classList.remove('er-drop-over');
        const id = e.dataTransfer.getData('text/plain');
        if (!id) return;
        if (m.dataset.drop === 'fjern') h.fjern(id);
        else h.flyt(id, m.dataset.dag, m.dataset.slot);
    });
}
