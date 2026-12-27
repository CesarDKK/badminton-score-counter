// Kobling mellem klubbens medlemmer og spillerne på badmintonplayer.dk
// (klubstyring, etape 6 — routes/medlemmer.js).
//
// Reglen (Jesper, 2026-12-27): koblingen sker af sig selv, når navn, klub og
// fødselsdato passer på præcis én spiller. Alt andet er tvivl, som klubben selv
// afgør. Fødselsdatoen tjekkes mod spillernummeret hos statistik-tjenesten, som
// kun svarer ja eller nej — nummeret når aldrig hertil og gemmes ingen steder.

/** "Søren  Bøgh-Nielsen" → "soeren boegh nielsen" */
function navneNoegle(navn) {
    return String(navn || '').toLowerCase()
        .replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z]+/g, ' ').trim();
}

/** Samme for- og efternavn, men mellemnavne til forskel ("Anna Holm" ~ "Anna Marie Holm"). */
function ligner(a, b) {
    const x = navneNoegle(a).split(' '), y = navneNoegle(b).split(' ');
    return x.length > 1 && y.length > 1 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

/** '2015-05-03' → '030515' (som de første seks cifre i spillernummeret) */
function ddmmyy(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? m[3] + m[2] + m[1].slice(2) : null;
}

/**
 * Klubbens spillere, der kan være medlemmet. optagne: spiller-id'er, der allerede
 * er koblet til et andet medlem. → [{ id, navn, aargange, praecis }]
 */
function kandidater(medlemNavn, spillere, optagne) {
    const n = navneNoegle(medlemNavn);
    if (!n) return [];
    return (spillere || []).filter(s => s && /^\d{1,9}$/.test(String(s.id)) && !optagne.has(String(s.id)))
        .map(s => ({ id: String(s.id), navn: String(s.navn || ''), aargange: Array.isArray(s.aargange) ? s.aargange : [], praecis: navneNoegle(s.navn) === n }))
        .filter(s => s.praecis || ligner(medlemNavn, s.navn))
        .sort((a, b) => Number(b.praecis) - Number(a.praecis) || a.navn.localeCompare(b.navn, 'da'));
}

/**
 * Afgør ét medlem. kand: kandidaterne med passer = true | false | null | undefined
 * (undefined = ikke tjekket, fx fordi medlemmet ingen fødselsdato har).
 * → { auto: id } | { tvivl: [...] } | null (ingen mulige)
 */
function afgoer(kand) {
    const mulige = kand.filter(k => k.passer !== false);   // en anden fødselsdato er en anden person
    if (!mulige.length) return null;
    const sikre = mulige.filter(k => k.praecis && k.passer === true);
    if (sikre.length === 1 && mulige.filter(k => k.passer === true).length === 1) return { auto: sikre[0].id };
    return { tvivl: mulige };
}

module.exports = { navneNoegle, ligner, ddmmyy, kandidater, afgoer };
