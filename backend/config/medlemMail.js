// Mail til medlemmer (routes/medlemMail.js): det, der kan regnes ud uden databasen.
const { krypter, dekrypter } = require('./hemmelig');

const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ider = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 2000);

// Hvem mailen går til: { til: 'alle' | 'hold' | 'valgte', hold, venteliste, medlemmer, nyhedsbrev }
function tolkModtagere(b) {
    const til = b && b.til;
    if (!['alle', 'hold', 'valgte'].includes(til)) return { error: 'Vælg, hvem mailen skal til' };
    const v = { til, hold: til === 'hold' ? ider(b.hold) : [], venteliste: til === 'hold' && b.venteliste === true,
        medlemmer: til === 'valgte' ? ider(b.medlemmer) : [], nyhedsbrev: b.nyhedsbrev === true };
    if (til === 'hold' && !v.hold.length) return { error: 'Vælg mindst ét hold' };
    if (til === 'valgte' && !v.medlemmer.length) return { error: 'Vælg mindst ét medlem' };
    return { value: v };
}

function tolkBesked(b) {
    const emne = String((b && b.emne) || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const tekst = String((b && b.tekst) || '').replace(/\r\n/g, '\n').trim();
    const svarTil = String((b && b.svarTil) || '').trim().toLowerCase();
    if (!emne) return { error: 'Skriv et emne' };
    if (tekst.length < 3) return { error: 'Skriv en besked' };
    if (tekst.length > 10000) return { error: 'Beskeden er for lang (højst 10.000 tegn)' };
    if (svarTil && (!MAIL_RE.test(svarTil) || svarTil.length > 150)) return { error: 'Mailadressen til svar er ikke gyldig' };
    return { value: { emne, tekst, svarTil } };
}

// Det, der står på listen over sendte mails. Aldrig navne på medlemmer: listen
// gemmes i to år, også når medlemmet er slettet.
function modtagerNavn(v, holdNavne) {
    if (v.til === 'alle') return 'Alle medlemmer';
    if (v.til === 'valgte') return v.medlemmer.length === 1 ? '1 medlem' : `${v.medlemmer.length} medlemmer`;
    const navne = holdNavne.length > 1 ? `${holdNavne.slice(0, -1).join(', ')} og ${holdNavne[holdNavne.length - 1]}` : holdNavne[0];
    return navne.length <= 110 ? navne : `${holdNavne.length} hold`;
}

// Afmeldingen af nyhedsbreve: klubben og adressen, krypteret, så adressen ikke kan
// læses i linket eller i serverens log. Kun tegn, der må stå i en adresse.
function lavAfmeldKode(klub, mail) {
    return krypter(JSON.stringify([klub, mail])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '').replace(/:/g, '.');
}

// → mailadressen, eller null når koden er ugyldig eller fra en anden klub
function laesAfmeldKode(klub, kode) {
    if (typeof kode !== 'string' || kode.length > 600) return null;
    const klar = dekrypter(kode.replace(/-/g, '+').replace(/_/g, '/').replace(/\./g, ':'));
    try {
        const [k, mail] = JSON.parse(klar);
        return k === klub && typeof mail === 'string' && mail ? mail : null;
    } catch { return null; }
}

module.exports = { tolkModtagere, tolkBesked, modtagerNavn, lavAfmeldKode, laesAfmeldKode };
