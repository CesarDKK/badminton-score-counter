// Arrangementer (klubstyring): regler og tolkning uden database, så de kan testes
// for sig. Ruterne står i routes/arrangementer.js (klubben) og routes/minside.js
// (familierne).
//
// Reglen for tilmelding og betaling:
//   - Man får pladsen ved tilmelding og skal så betale. På ventelisten skal man
//     ikke betale noget, før klubben giver én en plads.
//   - Til og med fristen kan familien selv melde fra. Er der ikke betalt, bortfalder
//     betalingen; er der betalt, betaler kassereren pengene tilbage.
//   - Efter fristen er tilmeldingen bindende. Kun klubben kan tage en deltager af,
//     og så bortfalder betalingen på samme måde.
//   - Aflyser klubben, skal ingen betale, og det betalte betales tilbage.
// Kravene følger tilmeldingerne: se synkKrav i routes/betaling.js.

const { tolkDato } = require('./medlemmer');
const { tolkTid } = require('./traening');

const MAKS_RAEKKER = 30;
const linje = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);

// Et tal eller tomt → { v: tal | null } eller { error }
function tal(v, navn, min, maks) {
    if (v === null || v === undefined || String(v).trim() === '') return { v: null };
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= maks ? { v: n } : { error: `${navn} skal være et helt tal mellem ${min} og ${maks} (eller tomt)` };
}

// Rækkerne fra skemaet: tekst med én pr. linje, eller en liste. Ens navne kun én gang
function tolkRaekker(v) {
    const ud = [];
    for (const r of Array.isArray(v) ? v : String(v == null ? '' : v).split('\n')) {
        const n = linje(r, 60);
        if (n && !ud.some(x => x.toLowerCase() === n.toLowerCase())) ud.push(n);
    }
    return ud;
}

// Listen, som den står i databasen (JSON) → liste
function laesRaekker(json) {
    try { const l = JSON.parse(json || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch { return []; }
}

// Et arrangement fra et kald → { value } eller { error }. Prisen tolkes af config/betaling.js
function normaliser(ind) {
    const b = ind || {};
    const navn = linje(b.navn, 80);
    if (!navn) return { error: 'Arrangementet mangler et navn' };
    const start = tolkDato(b.start);
    if (!start) return { error: 'Skriv den dag, arrangementet begynder' };
    const slut = tolkDato(b.slut) === null ? start : tolkDato(b.slut);
    if (!slut) return { error: 'Slutdatoen kan ikke læses' };
    if (slut < start) return { error: 'Arrangementet slutter, før det begynder' };
    const kl = {};
    for (const f of ['start_kl', 'slut_kl']) {
        kl[f] = linje(b[f], 10) ? tolkTid(b[f]) : null;
        if (linje(b[f], 10) && !kl[f]) return { error: 'Klokkeslættet kan ikke læses (skriv fx 16.00)' };
    }
    if (start === slut && kl.start_kl && kl.slut_kl && kl.slut_kl <= kl.start_kl) return { error: 'Arrangementet slutter, før det begynder' };
    const frist = tolkDato(b.frist) === null ? start : tolkDato(b.frist);
    if (!frist) return { error: 'Fristen kan ikke læses' };
    if (frist > start) return { error: 'Fristen skal ligge, før arrangementet begynder' };
    const pladser = tal(b.pladser, 'Pladser', 1, 2000);
    const fra = tal(b.alder_min, 'Alderen', 0, 120), til = tal(b.alder_max, 'Alderen', 0, 120);
    const forkert = [pladser, fra, til].find(x => x.error);
    if (forkert) return { error: forkert.error };
    if (fra.v != null && til.v != null && til.v < fra.v) return { error: 'Den højeste alder er lavere end den laveste' };
    const raekker = tolkRaekker(b.raekker);
    if (raekker.length > MAKS_RAEKKER) return { error: `Der kan højst være ${MAKS_RAEKKER} valgmuligheder` };
    if (raekker.length === 1) return { error: 'Skriv mindst to valgmuligheder, eller lad feltet stå tomt' };
    return { value: {
        navn, tekst: String(b.tekst == null ? '' : b.tekst).replace(/\r\n/g, '\n').trim().slice(0, 2000), sted: linje(b.sted, 120),
        start, start_kl: kl.start_kl, slut, slut_kl: kl.slut_kl, frist, pladser: pladser.v, alder_min: fra.v, alder_max: til.v,
        raekker, flere_raekker: raekker.length > 1 && b.flere_raekker === true, spoergsmaal: linje(b.spoergsmaal, 150), aaben: b.aaben === true
    } };
}

// Hvor gammel er man på dagen? null uden fødselsdato
function alder(foedselsdato, dato) {
    if (!foedselsdato) return null;
    return Number(dato.slice(0, 4)) - Number(foedselsdato.slice(0, 4)) - (dato.slice(5) < foedselsdato.slice(5) ? 1 : 0);
}

// Passer alderen den dag, arrangementet begynder? 'ja', 'nej' eller 'ukendt' (ingen fødselsdato)
function passerAlder(a, foedselsdato) {
    if (a.alder_min == null && a.alder_max == null) return 'ja';
    const n = alder(foedselsdato, a.start);
    if (n == null) return 'ukendt';
    return (a.alder_min == null || n >= a.alder_min) && (a.alder_max == null || n <= a.alder_max) ? 'ja' : 'nej';
}

// "8–14 år", "Fra 18 år", "Til og med 12 år" eller ''
function alderTekst(a) {
    if (a.alder_min != null && a.alder_max != null) return a.alder_min === a.alder_max ? `${a.alder_min} år` : `${a.alder_min}–${a.alder_max} år`;
    if (a.alder_min != null) return `Fra ${a.alder_min} år`;
    return a.alder_max != null ? `Til og med ${a.alder_max} år` : '';
}

const aabenForTilmelding = (a, idag) => !!a.aaben && !a.aflyst && idag <= a.frist;

// Deltagerens valg af rækker og svar → { value: { raekker, svar } } eller { error }.
// kraev: familien skal vælge; klubben må gerne lade det stå åbent.
function normaliserValg(a, b, kraev) {
    const valgt = [...new Set((Array.isArray(b && b.raekker) ? b.raekker : []).map(String))];
    if (valgt.some(r => !a.raekker.includes(r))) return { error: 'Valget findes ikke længere. Åbn siden igen.' };
    if (valgt.length > 1 && !a.flere_raekker) return { error: 'Der kan kun vælges én' };
    if (kraev && a.raekker.length && !valgt.length) return { error: a.flere_raekker ? 'Vælg mindst én' : 'Vælg én' };
    const svar = a.spoergsmaal ? linje(b && b.svar, 200) : '';
    return { value: { raekker: a.raekker.filter(r => valgt.includes(r)), svar } };
}

// Arrangementets eget link, som kan læses uden login (nginx.conf sender det til arrangement.html)
const link = (req, id) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/arrangement/${id}`;

module.exports = { MAKS_RAEKKER, tolkRaekker, laesRaekker, normaliser, alder, passerAlder, alderTekst, aabenForTilmelding, normaliserValg, link };
