// Min side (klubstyring, etape 4): regler for login til medlemmer og forældre.
// Rene funktioner — ruterne står i routes/minside.js.
//
// Grundreglen: et login får kun adgang til en familie på tre måder, og alle tre
// kræver, at personen har bevist sin mail med en kode sendt til den:
//   1. mailen står i forvejen på familien hos klubben (forælder eller medlem),
//   2. en forælder i familien har inviteret netop den mail,
//   3. klubben slår et selvoprettet medlem sammen med et, den har i forvejen.
// Navn og fødselsdato giver aldrig adgang: dem kan enhver skrive.
//
// Et login kan høre til flere familier (en forælder med børn i to familier). Det
// ser kun de familier, det selv står i: at dele én familie med nogen giver dem
// ingen adgang til ens andre familier.
const crypto = require('crypto');

const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tekst = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);

const KODE_MINUTTER = 15;        // så længe gælder en kode fra mailen
const KODE_FORSOEG = 5;          // forkerte gæt på samme kode
const KODER_PR_KVARTER = 3;      // nye koder til samme mail
const KODEORD_MIN = 8;
const KODEORD_MAKS = 200;
const FEJL_FOER_SPAERRING = 8;   // forkerte adgangskoder i træk
const SPAERRET_MINUTTER = 15;
const INVITATION_DAGE = 14;
const MAKS_INVITATIONER = 4;
const MAKS_MEDLEMMER = 12;       // i én familie, oprettet fra Min side
const MAKS_FAMILIER = 6;         // et login kan selv oprette eller inviteres ind i så mange
const TOKEN_DAGE = 90;

function normaliserMail(v) {
    const mail = tekst(v, 150).toLowerCase();
    return MAIL.test(mail) ? mail : null;
}

const nyKode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

// Aftrykket bindes til klubben og mailen, så en kode kun passer dér
function kodeAftryk(klub, mail, kode) {
    return crypto.createHmac('sha256', String(process.env.JWT_SECRET || '')).update(`minside:${klub}:${mail}:${String(kode).trim()}`).digest('hex');
}

function sammeAftryk(a, b) {
    const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function tjekKodeord(v) {
    if (typeof v !== 'string' || v.length < KODEORD_MIN) return `Adgangskoden skal være på mindst ${KODEORD_MIN} tegn`;
    if (v.length > KODEORD_MAKS) return 'Adgangskoden er for lang';
    return null;
}

// { navn, telefon } → loginnets egne oplysninger
function normaliserProfil(b) {
    const navn = tekst(b && b.navn, 120);
    if (navn.length < 2) return { error: 'Skriv dit navn' };
    const telefon = tekst(b && b.telefon, 25);
    if (telefon && !/^[+\d][\d ]{5,}$/.test(telefon)) return { error: 'Telefonnummeret kan ikke læses' };
    return { value: { navn, telefon } };
}

// "Mette Holm" → "Holm"
const efternavnAf = (navn) => { const d = tekst(navn, 160).split(' '); return d.length > 1 ? d[d.length - 1] : ''; };

// Hvilke familier hører en bevist mail til? → { familieIder: [..], medlemIder: [..] }
//   kontakter: [{ familie_id, mail }]   klubbens forældre
//   medlemmer: [{ id, familie_id, mail }]   aktive medlemmer med mail
// familieIder: alle familier, hvor klubben har mailen stående (en forælder kan
// have børn i flere familier). medlemIder: medlemmer med mailen, som ikke har
// nogen familie endnu (typisk en voksen spiller) — de får hver deres egen.
function familierForMail(mail, kontakter, medlemmer) {
    const familier = new Set();
    const alene = [];
    for (const k of kontakter) if (k.mail && k.mail.toLowerCase() === mail) familier.add(k.familie_id);
    for (const m of medlemmer) {
        if (!m.mail || m.mail.toLowerCase() !== mail) continue;
        if (m.familie_id) familier.add(m.familie_id); else alene.push(m.id);
    }
    return { familieIder: [...familier], medlemIder: alene };
}

// Ligner et selvoprettet medlem et, klubben har i forvejen? Samme navn, og samme
// fødselsdato hvis begge har en. Kun et vink til klubben — det giver ingen adgang.
const navnNoegle = (m) => `${tekst(m.fornavn, 80)} ${tekst(m.efternavn, 80)}`.toLowerCase();
function ligner(selv, andre) {
    return andre.filter(a => a.id !== selv.id && !a.selvoprettet && navnNoegle(a) === navnNoegle(selv)
        && (!a.foedselsdato || !selv.foedselsdato || a.foedselsdato === selv.foedselsdato)).map(a => a.id);
}

module.exports = {
    KODE_MINUTTER, KODE_FORSOEG, KODER_PR_KVARTER, KODEORD_MIN, FEJL_FOER_SPAERRING, SPAERRET_MINUTTER,
    INVITATION_DAGE, MAKS_INVITATIONER, MAKS_MEDLEMMER, MAKS_FAMILIER, TOKEN_DAGE,
    normaliserMail, nyKode, kodeAftryk, sammeAftryk, tjekKodeord, normaliserProfil, efternavnAf, familierForMail, ligner
};
