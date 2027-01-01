// Træningshold (klubstyring): regler og tolkning uden database, så de kan testes
// for sig. Ruterne står i routes/traening.js.

const { tolkDato, saesonStart } = require('./medlemmer');

const GRUPPER = ['ungdom', 'senior', 'motionist'];
const UGEDAGE = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
const MAKS_TIDER = 7;
const MAKS_FRIDAGE = 40;

const tekst = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);

// "16", "16.00", "16:00", "1600" → "16:00". Ukendt → null
function tolkTid(v) {
    const m = tekst(v, 10).match(/^(\d{1,2})(?:[.:]?(\d{2}))?$/);
    if (!m) return null;
    const t = Number(m[1]), min = Number(m[2] || 0);
    return t > 23 || min > 59 ? null : `${String(t).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// Sæsonen, et nyt hold foreslås til: resten af den igangværende (til 30. juni)
function standardSaeson(idag) {
    return { start: idag, slut: `${saesonStart(idag) + 1}-06-30` };
}

// Sæsonen, klubben planlægger som kladde: den næste efter den, der kører (1. august til 30. juni)
function naesteSaeson(idag) {
    const aar = saesonStart(idag) + 1;
    return { start: `${aar}-08-01`, slut: `${aar + 1}-06-30` };
}

// Datoerne til kladden fra et kald → { value: { start, slut } } eller { error }.
// Kladden er en plan for en sæson, der ikke er begyndt: den skal slutte efter i dag.
function normaliserNaeste(ind, idag) {
    const b = ind || {};
    const std = naesteSaeson(idag);
    const start = tolkDato(b.start), slut = tolkDato(b.slut);
    if (start === undefined || slut === undefined) return { error: 'Sæsonens datoer kan ikke læses' };
    const v = { start: start || std.start, slut: slut || std.slut };
    if (v.slut < v.start) return { error: 'Sæsonen slutter, før den begynder' };
    if (v.start <= idag) return { error: 'Næste sæson skal begynde efter i dag' };
    return { value: v };
}

const ider = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 50);

// Et hold fra et kald → { value: { hold, tider } } eller { error }
function normaliserHold(ind, idag) {
    const b = ind || {};
    const navn = tekst(b.navn, 80);
    if (!navn) return { error: 'Holdet mangler et navn' };
    const gruppe = GRUPPER.includes(b.gruppe) ? b.gruppe : 'ungdom';
    const std = standardSaeson(idag);
    const start = tolkDato(b.saeson_start) || std.start;
    const slut = tolkDato(b.saeson_slut) || std.slut;
    if (tolkDato(b.saeson_start) === undefined || tolkDato(b.saeson_slut) === undefined) return { error: 'Sæsonens datoer kan ikke læses' };
    if (slut < start) return { error: 'Sæsonen slutter, før den begynder' };
    let pladser = null;
    if (b.pladser !== null && b.pladser !== undefined && String(b.pladser).trim() !== '') {
        pladser = Number(b.pladser);
        if (!Number.isInteger(pladser) || pladser < 1 || pladser > 500) return { error: 'Pladser skal være et tal mellem 1 og 500 (eller tomt for ingen grænse)' };
    }
    const tider = [];
    for (const t of Array.isArray(b.tider) ? b.tider : []) {
        if (!t || (!tekst(t.fra, 10) && !tekst(t.til, 10))) continue;   // tom række
        const ugedag = Number(t.ugedag);
        const fra = tolkTid(t.fra), til = tolkTid(t.til);
        if (!Number.isInteger(ugedag) || ugedag < 1 || ugedag > 7) return { error: 'En træningstid mangler en ugedag' };
        if (!fra || !til) return { error: 'En træningstid kan ikke læses (skriv fx 16.00)' };
        if (til <= fra) return { error: `Træningen ${UGEDAGE[ugedag - 1].toLowerCase()} slutter, før den begynder` };
        tider.push({ ugedag, fra, til, baner: tekst(t.baner, 40), hal: tekst(t.hal, 60) });
    }
    if (tider.length > MAKS_TIDER) return { error: `Et hold kan højst have ${MAKS_TIDER} træningstider` };
    tider.sort((a, c) => a.ugedag - c.ugedag || a.fra.localeCompare(c.fra));
    // Tilmelding: åben, efter aftale eller lukket, og holdets aldersgruppe (config/tilbud.js)
    const tilbud = require('./tilbud');
    const form = tilbud.normaliserForm(b);
    const alder = tilbud.normaliserAlder(gruppe === 'ungdom' ? b : {});
    if (alder.error) return { error: alder.error };
    return { value: { hold: { navn, gruppe, saeson_start: start, saeson_slut: slut, pladser, traener: tekst(b.traener, 120), note: tekst(b.note, 300),
        tilmelding: form === 'aaben', tilmelding_form: form, alder_fra: alder.value.fra, alder_til: alder.value.til }, tider,
        // Brugernes id'er; om de findes i klubben, tjekker ruten
        // medlemstraenere: medlemmer uden bruger. Mangler listen, røres de ikke
        traenere: ider(b.traenere), medlemstraenere: Array.isArray(b.medlemstraenere) ? ider(b.medlemstraenere) : null } };
}

// Ferier og lukkedage: [{ fra, til, navn }] → gyldige, sorteret. til tom = én dag
function normaliserFridage(liste) {
    const ud = [];
    for (const f of Array.isArray(liste) ? liste : []) {
        if (!f || (!tekst(f.fra, 12) && !tekst(f.til, 12) && !tekst(f.navn, 60))) continue;
        const fra = tolkDato(f.fra);
        const til = tolkDato(f.til) === null ? fra : tolkDato(f.til);
        if (!fra || !til) return { error: 'En ferie mangler en dato, eller datoen kan ikke læses' };
        if (til < fra) return { error: 'En ferie slutter, før den begynder' };
        ud.push({ fra, til, navn: tekst(f.navn, 60) });
    }
    if (ud.length > MAKS_FRIDAGE) return { error: `Højst ${MAKS_FRIDAGE} ferier og lukkedage` };
    return { value: ud.sort((a, b) => a.fra.localeCompare(b.fra)) };
}

// Klubbens haller: [{ navn, baner }] — navnene er entydige, baner 1–40
const MAKS_HALLER = 10;
function normaliserHaller(liste) {
    const ud = [];
    for (const h of Array.isArray(liste) ? liste : []) {
        const navn = tekst(h && h.navn, 60);
        if (!navn && !(h && String(h.baner || '').trim())) continue;   // tom række
        if (!navn) return { error: 'En hal mangler et navn' };
        if (navn.includes('|')) return { error: 'Hallens navn må ikke indeholde tegnet |' };
        const baner = Number(h.baner);
        if (!Number.isInteger(baner) || baner < 1 || baner > 40) return { error: `Skriv, hvor mange baner ${navn} har (1–40)` };
        if (ud.some(x => x.navn.toLowerCase() === navn.toLowerCase())) return { error: `Hallen ${navn} står der to gange` };
        ud.push({ navn, baner });
    }
    if (ud.length > MAKS_HALLER) return { error: `Højst ${MAKS_HALLER} haller` };
    return { value: ud };
}

// Datoer regnes i UTC, så sommertid ikke flytter en dag
const somDato = (iso) => new Date(iso + 'T00:00:00Z');
const somIso = (d) => d.toISOString().slice(0, 10);
const ugedagAf = (iso) => ((somDato(iso).getUTCDay() + 6) % 7) + 1;   // 1 = mandag
const plusDage = (iso, n) => { const d = somDato(iso); d.setUTCDate(d.getUTCDate() + n); return somIso(d); };
const erFri = (iso, fridage) => fridage.some(f => f.fra <= iso && iso <= f.til);

// Holdets træningsdage fra og med `fra` til og med `til`: de faste ugedage i
// sæsonen, uden ferier. → ['2026-12-28', …]
function traeningsdage(hold, tider, fridage, fra, til) {
    const dage = new Set(tider.map(t => t.ugedag));
    const start = fra > hold.saeson_start ? fra : hold.saeson_start;
    const slut = til < hold.saeson_slut ? til : hold.saeson_slut;
    const ud = [];
    for (let d = start; d <= slut && ud.length < 400; d = plusDage(d, 1)) {
        if (dage.has(ugedagAf(d)) && !erFri(d, fridage)) ud.push(d);
    }
    return ud;
}

// Dagene, træneren kan vælge mellem: de seneste (højst 8, op til 10 uger tilbage)
// og den næste. valgt: i dag, hvis der er træning, ellers den seneste — eller den
// første, hvis sæsonen ikke er begyndt.
function fremmoedeDage(hold, tider, fridage, idag) {
    const foer = traeningsdage(hold, tider, fridage, plusDage(idag, -70), idag).slice(-8);
    const efter = traeningsdage(hold, tider, fridage, plusDage(idag, 1), plusDage(idag, 21)).slice(0, 1);
    const dage = [...foer, ...efter];
    return { dage, valgt: foer.length ? foer[foer.length - 1] : (efter[0] || null) };
}

// Træner holdet i dag? → dagens tider efter klokkeslæt (tom, hvis ikke). Til
// trænerens liste: en træner kan have flere hold samme dag og skal se dem i rækkefølge.
function tiderIDag(hold, tider, fridage, idag) {
    if (!traeningsdage(hold, tider, fridage, idag, idag).length) return [];
    const u = ugedagAf(idag);
    return tider.filter(t => t.ugedag === u).sort((a, b) => a.fra.localeCompare(b.fra)).map(({ fra, til, baner, hal }) => ({ fra, til, baner, hal: hal || '' }));
}

// Holdets næste træning (uden ferier) → { dato, fra, til, baner, hal } | null.
// kl er klokken nu ("HH:MM"): en træning, der er slut i dag, tæller ikke med.
function naesteTraening(hold, tider, fridage, idag, kl = '00:00') {
    for (const dato of traeningsdage(hold, tider, fridage, idag, plusDage(idag, 120))) {
        const t = tider.filter(x => x.ugedag === ugedagAf(dato) && (dato > idag || x.til > kl)).sort((a, b) => a.fra.localeCompare(b.fra))[0];
        if (t) return { dato, fra: t.fra, til: t.til, baner: t.baner || '', hal: t.hal || '' };
    }
    return null;
}

// Tiderne som linjer: samme tid og sted på flere dage samles.
// → [{ dage: 'Mandag og onsdag', kl: '17.00–18.30', hal: 'Hal 1', bane: 'bane 1–4' }]
function tiderLinjer(tider) {
    const grupper = new Map();
    for (const t of tider) {
        const n = `${t.fra}|${t.til}|${t.baner}|${t.hal || ''}`;
        grupper.set(n, [...(grupper.get(n) || []), t.ugedag]);
    }
    const dageTekst = (d) => {
        const navne = d.map((u, i) => (i ? UGEDAGE[u - 1].toLowerCase() : UGEDAGE[u - 1]));
        return navne.length > 1 ? `${navne.slice(0, -1).join(', ')} og ${navne[navne.length - 1]}` : navne[0];
    };
    return [...grupper].map(([n, d]) => {
        const [fra, til, baner, hal] = n.split('|');
        return { dage: dageTekst(d), kl: `${fra.replace(':', '.')}–${til.replace(':', '.')}`, hal,
            bane: baner ? `${/^[\d\s,–-]+$/.test(baner) ? 'bane ' : ''}${baner}` : '' };
    });
}

// "Mandag og onsdag 17.00–18.30 · bane 1–4"
const tiderTekst = (tider) => tiderLinjer(tider).map(l => [`${l.dage} ${l.kl}`, l.hal, l.bane].filter(Boolean).join(' · ')).join(' · ');

// Får et nyt medlem plads, eller kommer det på ventelisten?
const nyStatus = (pladser, optaget) => (pladser === null || pladser === undefined || optaget < pladser ? 'plads' : 'venteliste');

// Er brugeren sat på holdet som træner? (Fremmøde giver kun adgang til egne hold)
const erEgetHold = async (qOne, holdId, brugerId) => !!await qOne('SELECT hold_id FROM traeningshold_traenere WHERE hold_id = ? AND bruger_id = ?', [holdId, Number(brugerId) || 0]);

module.exports = {
    normaliserHaller, erEgetHold,
    GRUPPER, UGEDAGE, tolkTid, standardSaeson, naesteSaeson, normaliserNaeste, normaliserHold, normaliserFridage,
    ugedagAf, traeningsdage, fremmoedeDage, tiderIDag, naesteTraening, tiderLinjer, tiderTekst, nyStatus
};
