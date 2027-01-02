// Betaling (klubstyring, etape 5): regler uden database, så de kan testes for sig.
// Ruterne står i routes/betaling.js.
//
// Kontingent er en pris pr. hold for hele sæsonen. Et medlem kan gå på flere hold:
//   - Et hold UDEN rabat-flueben koster altid fuld pris.
//   - Af de hold, der KAN give rabat, betales det dyreste fuldt og resten til halv
//     pris. Går medlemmet også på et hold med altid fuld pris, er alle rabatholdene
//     til halv pris (det fulde hold er da "det første").
//   - Rabatten gælder pr. medlem. Der er ingen søskenderabat.
// Er medlemmet fritaget for holdet (config/fritagelse.js), skal der ikke betales mere på
// kravet. Rabatten på de andre hold regnes, som om holdet blev betalt, så en fritagelse
// aldrig gør et andet hold dyrere. Er der allerede betalt, bliver betalingen stående, og
// kassereren vælger selv, om den skal betales tilbage.
// Der betales for hele sæsonen: er der betalt noget, bliver kravet stående, selv om
// medlemmet stopper. Melder medlemmet sig fra på Min side, før der er betalt noget og
// inden 2 måneder på holdet, forsvinder kravet (bortfalder herunder). Efter 2 måneder
// bliver det stående, og familien må kontakte klubben: kassereren kan fjerne det.
// Tager klubben selv medlemmet af holdet, fjerner kassereren kravet.
// MobilePay er ikke koblet på: kassereren markerer selv, hvad der er betalt.

const MAADER = ['mobilepay', 'bank', 'kontant', 'andet'];
const MAKS_PRIS = 50000;

// Sæsonen, en slutdato hører til: '2027-06-30' → '2026/27' (sæsonen skifter 1. juli)
function saeson(slut) {
    const aar = Number(String(slut).slice(0, 4)), md = Number(String(slut).slice(5, 7));
    const start = md < 7 ? aar - 1 : aar;
    return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}
// Det samme i SQL, ud fra holdets saeson_slut
const SAESON_SQL = (felt) => `CONCAT(YEAR(${felt}) - IF(MONTH(${felt}) < 7, 1, 0), '/', LPAD(MOD(YEAR(${felt}) - IF(MONTH(${felt}) < 7, 1, 0) + 1, 100), 2, '0'))`;

// Holdets pris fra et kald → { pris, rabat } eller { error }
function normaliserPris(b) {
    const tom = b == null || b.pris == null || String(b.pris).trim() === '';
    const pris = tom ? 0 : Number(String(b.pris).replace(',', '.'));
    if (!Number.isInteger(pris) || pris < 0 || pris > MAKS_PRIS) return { error: `Prisen skal være et helt antal kroner mellem 0 og ${MAKS_PRIS}` };
    return { pris, rabat: pris > 0 && b.rabat === true };
}

// Det, klubben har fået: betalt minus det, der er betalt tilbage
const netto = (k) => k.betalt - (k.tilbagebetalt || 0);

const halv = (pris) => Math.ceil(pris / 2);

// Ét medlems krav i én sæson: [{ id, fuld_pris, rabat, betalt, fritaget }]
// → Map id → { pris, rabat (kroner trukket fra), fritaget (kroner, medlemmet slipper for), rest (mangler at blive betalt) }
// Er der betalt for meget på ét krav (fx fuld pris, før et dyrere hold kom til og
// gjorde dette til halv pris), går det overskydende til medlemmets andre krav.
function beregn(krav) {
    const ud = new Map();
    const harFuldt = krav.some(k => !k.rabat && k.fuld_pris > 0);
    const rabathold = krav.filter(k => k.rabat).sort((a, b) => b.fuld_pris - a.fuld_pris || a.id - b.id);
    const fuldtRabathold = harFuldt || !rabathold.length ? null : rabathold[0].id;
    for (const k of krav) {
        const normal = k.rabat && k.id !== fuldtRabathold ? halv(k.fuld_pris) : k.fuld_pris;
        const pris = k.fritaget ? Math.min(normal, Math.max(0, netto(k))) : normal;
        ud.set(k.id, { pris, rabat: k.fuld_pris - normal, fritaget: normal - pris, rest: 0 });
    }
    let pulje = krav.reduce((s, k) => s + Math.max(0, netto(k) - ud.get(k.id).pris), 0);
    for (const k of [...krav].sort((a, b) => a.id - b.id)) {
        const mangler = Math.max(0, ud.get(k.id).pris - netto(k));
        const fraPulje = Math.min(pulje, mangler);
        pulje -= fraPulje;
        ud.get(k.id).rest = mangler - fraPulje;
    }
    return ud;
}

// Alle krav → samme, grupperet pr. medlem og sæson. Hvert arrangement regnes for sig:
// det giver ikke rabat på holdene og får det heller ikke.
function beregnAlle(krav) {
    const grupper = new Map();
    for (const k of krav) {
        const n = `${k.medlem_id}|${k.saeson}|${k.arrangement_id || 0}`;
        grupper.set(n, [...(grupper.get(n) || []), k]);
    }
    const ud = new Map();
    for (const g of grupper.values()) for (const [id, v] of beregn(g)) ud.set(id, v);
    return ud;
}

// Skal der betales noget tilbage? Kun på et arrangement, man er meldt fra i tide
// (prisen er så 0). For meget betalt kontingent går til medlemmets andre hold.
const tilbage = (k, pris) => (k.arrangement_id ? Math.max(0, netto(k) - pris) : 0);

// Hvad koster et nyt hold for medlemmet oven i det, det har? → { fuld, betal }
// betal er forskellen i den samlede pris, så rækkefølgen af tilmeldinger er ligegyldig.
function tilbud(krav, nyt) {
    const sum = (liste) => [...beregn(liste).values()].reduce((s, v) => s + v.pris, 0);
    const med = [...krav, { id: Number.MAX_SAFE_INTEGER, fuld_pris: nyt.pris, rabat: !!nyt.rabat, betalt: 0, fritaget: !!nyt.fritaget }];
    return { fuld: nyt.pris, betal: Math.max(0, sum(med) - sum(krav)) };
}

const PROEVE_MAANEDER = 2;

// '2026-12-31' + 2 → '2027-02-28' (findes dagen ikke, er det månedens sidste)
function plusMaaneder(dato, antal) {
    const [aar, md, dag] = dato.split('-').map(Number);
    const sidste = new Date(Date.UTC(aar, md + antal, 0)).getUTCDate();
    return new Date(Date.UTC(aar, md - 1 + antal, Math.min(dag, sidste))).toISOString().slice(0, 10);
}

// Forsvinder kravet, når medlemmet melder sig fra? Kun når der ikke er betalt noget, og
// medlemmet ikke har kunnet træne med i 2 måneder. foerste: den første træning, efter
// at medlemmet fik pladsen (findes af kanBortfalde i routes/betaling.js)
const bortfalder = (k, foerste, idag) => !k.arrangement_id && k.betalt === 0 && idag < plusMaaneder(foerste, PROEVE_MAANEDER);

// Hvad kommer medlemmet til at mangle mere på sine andre hold, når kravet forsvinder?
// Rabatten for flere hold kan falde væk. krav: medlemmets krav i sæsonen
function merePaaAndre(krav, id) {
    const andre = krav.filter(k => k.id !== id);
    const foer = beregn(krav), efter = beregn(andre);
    return Math.max(0, andre.reduce((s, k) => s + efter.get(k.id).rest - foer.get(k.id).rest, 0));
}

// Teksten, medlemmet skriver i MobilePay, så kassereren kan finde betalingen
const tekst = (id) => `K-${1000 + Number(id)}`;

// Klubbens MobilePay-nummer: et erhvervsnummer på 5 eller 6 cifre. '' = intet nummer
function tolkNummer(v) {
    const n = String(v == null ? '' : v).replace(/\s+/g, '');
    if (!n) return { nummer: '' };
    return /^\d{5,6}$/.test(n) ? { nummer: n } : { error: 'MobilePay-nummeret skal være klubbens erhvervsnummer på 5 eller 6 cifre' };
}

// Kontonumrene i klubbens regnskabsprogram. Et tomt felt står tomt i filen
const KONTI = ['indtaegt', 'mobilepay', 'bank', 'kontant'];
function tolkKonti(b) {
    const konti = {};
    for (const k of KONTI) {
        const v = String((b && b[k]) == null ? '' : b[k]).replace(/\s+/g, '');
        if (v && !/^\d{1,9}$/.test(v)) return { error: 'Et kontonummer er kun tal, højst 9 cifre' };
        konti[k] = v;
    }
    return { konti };
}

// MobilePays betalingslink med nummer, beløb og låst tekst. Ingen integration:
// linket åbner MobilePay med felterne udfyldt, og vi får ingen besked tilbage.
// Adressen skal være qr.mobilepay.dk/paymentlink: det er den, MobilePays egen
// QR-kode indeholder, og den eneste appens scanner genkender. Den lange adresse på
// www.mobilepay.dk (…/betalingslink-svar) sender bare videre hertil, og en QR-kode
// med den afvises af appen ("kan ikke genkende QR-koden").
function mobilepayLink(nummer, beloeb, kommentar) {
    if (!nummer || !(beloeb > 0)) return null;
    const p = new URLSearchParams({ phone: nummer, amount: String(beloeb), comment: String(kommentar).slice(0, 60), lock: '1' });
    return `https://qr.mobilepay.dk/paymentlink?${p}`;
}

// Betalingsdatoen for en sæson: dagen, kontingentet senest skal betales. Sat af klubben,
// én pr. sæson. '' fjerner den, og så forfalder sæsonens krav som hidtil: med det samme.
//   b: { saeson, dato }, saesoner: dem, der kan vælges (denne og næste)
// → { value: { saeson, dato | null } } eller { error }
function normaliserBetalingsdato(b, idag, saesoner) {
    const s = b && b.saeson;
    if (!saesoner.includes(s)) return { error: 'Vælg en sæson' };
    const r = b.dato;
    if (r === null || r === undefined || r === '') return { value: { saeson: s, dato: null } };
    if (typeof r !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r) || Number.isNaN(Date.parse(r + 'T00:00:00Z')) || new Date(r + 'T00:00:00Z').toISOString().slice(0, 10) !== r) return { error: 'Datoen kan ikke læses' };
    if (r < idag) return { error: 'Datoen kan tidligst være i dag' };
    if (r > `${Number(s.slice(0, 4)) + 1}-06-30`) return { error: `Datoen ligger efter sæsonen ${s}` };
    return { value: { saeson: s, dato: r } };
}

// Skal kravet først betales senere? Kun kontingent i en sæson med en betalingsdato,
// og til og med selve dagen ("betales senest").
const senere = (k, idag) => !k.arrangement_id && !!k.forfalder && idag <= k.forfalder;

const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;

module.exports = { MAADER, MAKS_PRIS, saeson, SAESON_SQL, normaliserPris, beregn, beregnAlle, netto, tilbage, tilbud, PROEVE_MAANEDER, plusMaaneder, bortfalder, merePaaAndre, tekst, tolkNummer, tolkKonti, mobilepayLink, kr, normaliserBetalingsdato, senere };
