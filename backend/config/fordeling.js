// Fordeling af spillere til næste sæson (klubstyring, sæsonskifte): regler uden
// database, så de kan testes for sig. Ruterne står i routes/fordeling.js.
//
// Forslaget følger spillerens alder i DEN NYE sæson (Jesper 2027-01-01): ingen
// foreslås til et hold, spilleren er blevet for gammel til. Klubben må gerne selv
// sætte en spiller på et hold uden for aldersgruppen.
const tilbud = require('./tilbud');

const FRIST_DAGE = 21;   // forslaget til svarfrist, når hele klubben får tilbud

/**
 * Hvilket hold i næste sæson foreslås spilleren?
 *   spiller: { foedselsdato }, fra: holdet i denne sæson, naeste: næste sæsons hold
 *   (med kopi_af, gruppe, alder_fra, alder_til, saeson_start)
 * → { hold_id, grund }  grund: 'samme' (kopien af spillerens hold), 'rykker' (for gammel
 *   til kopien: det ene hold, alderen passer til), eller hold_id null med grund
 *   'flere' (flere hold passer), 'ingen' (intet hold passer) eller 'nyt' (holdet har
 *   ingen kopi, og alderen peger ikke på ét hold): de placeres i hånden.
 */
function forslag(spiller, fra, naeste) {
    const kopi = naeste.find(h => h.kopi_af === fra.id);
    const forGammel = kopi && tilbud.alderPasser(kopi, spiller.foedselsdato).grund === 'gammel';
    if (kopi && !forGammel) return { hold_id: kopi.id, grund: 'samme' };
    // For gammel til holdet, eller holdet fortsætter ikke: det ene hold i samme gruppe, alderen passer til
    const passer = naeste.filter(h => h.gruppe === fra.gruppe && tilbud.alderPasser(h, spiller.foedselsdato).passer === true);
    if (passer.length === 1) return { hold_id: passer[0].id, grund: 'rykker' };
    return { hold_id: null, grund: passer.length > 1 ? 'flere' : (kopi ? 'ingen' : 'nyt') };
}

const GRUND_TEKST = {
    samme: 'Samme hold', rykker: 'Rykker op efter alder', flere: 'Flere hold passer i alder',
    ingen: 'For gammel til holdet, og intet andet hold passer', nyt: 'Holdet fortsætter ikke'
};

/**
 * Tallene pr. hold i næste sæson, før tilbuddene sendes: hvor mange bliver, og hvor
 * mange kommer til, mod holdets pladser.
 *   placeringer: [{ fra_hold_id, hold_id }], hold: [{ id, kopi_af, pladser }]
 * → Map(hold_id → { bliver, nye, planlagt, over })
 */
function tal(placeringer, hold) {
    const ud = new Map(hold.map(h => [h.id, { bliver: 0, nye: 0, planlagt: 0, over: false }]));
    for (const p of placeringer) {
        const t = ud.get(p.hold_id), h = hold.find(x => x.id === p.hold_id);
        if (!t) continue;
        if (h.kopi_af === p.fra_hold_id) t.bliver++; else t.nye++;
        t.planlagt++;
        t.over = h.pladser != null && t.planlagt > h.pladser;
    }
    return ud;
}

/**
 * Mailen til en familie med alle dens tilbud for næste sæson: én mail pr. adresse.
 *   tilbudListe: [{ spiller, t: { hold_navn, tid_tekst, pris, frist }, link }]
 */
function familieMail({ klub, tilbudListe, frist, minside }) {
    const linjer = ['Hej', '', `Her er ${tilbudListe.length === 1 ? 'pladsen' : 'pladserne'} til næste sæson hos ${klub}.`, ''];
    for (const x of tilbudListe) {
        linjer.push(`${x.spiller}: ${x.t.hold_navn}`);
        if (x.t.tid_tekst) linjer.push(`Træning: ${x.t.tid_tekst}`);
        if (x.t.pris > 0) linjer.push(`Pris: ${tilbud.kr(x.t.pris)} for sæsonen${x.t.senest ? `, betales senest ${tilbud.dansk(x.t.senest)}` : ''}`);
        linjer.push(`Se tilbuddet og svar: ${x.link}`, '');
    }
    linjer.push(`Svar senest: ${tilbud.dansk(frist)}`, '',
        'Pladserne er holdt til jer indtil da. I skal selv sige ja: uden et ja er der ingen plads og intet kontingent.',
        ...(minside ? ['', `Har I login, kan I svare for alle på én gang på Min side: ${minside}`] : []), '',
        'Passer et hold ikke, kan I på siden skrive, at I gerne vil have et andet hold.');
    const navne = [...new Set(tilbudListe.map(x => x.spiller.split(' ')[0]))];
    return { emne: `${klub}: Plads til næste sæson til ${navne.length > 1 ? `${navne.slice(0, -1).join(', ')} og ${navne[navne.length - 1]}` : navne[0]}`.slice(0, 150), tekst: linjer.join('\n') };
}

/**
 * Åbning for alle: dagen, hvor pladser uden et ja bliver ledige, og holdet får sin tilmelding.
 *   b: { dato, hold: [{ id, form }] }  dato tom = ingen åbning
 * → { value: { dato | null, form: Map(id → 'aaben' | 'aftale' | 'lukket') } } eller { error }
 */
function normaliserAabning(b, idag) {
    const form = new Map();
    for (const h of Array.isArray(b && b.hold) ? b.hold.slice(0, 500) : []) {
        if (h && Number.isInteger(Number(h.id)) && tilbud.FORMER.includes(h.form)) form.set(Number(h.id), h.form);
    }
    const r = b && b.dato;
    if (r === null || r === undefined || r === '') return { value: { dato: null, form } };
    if (typeof r !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r) || Number.isNaN(Date.parse(r + 'T00:00:00Z'))) return { error: 'Datoen kan ikke læses' };
    if (r <= idag) return { error: 'Holdene kan tidligst åbne i morgen' };
    if (r > tilbud.plusDage(idag, 400)) return { error: 'Datoen ligger for langt ude i fremtiden' };
    return { value: { dato: r, form } };
}

/**
 * Ligger to hold samtidig? tider: [{ ugedag, fra, til }] med klokkeslæt som 'TT:MM'.
 * To tider lige efter hinanden (17-18 og 18-19) er ikke samtidig.
 */
const samtidig = (a, b) => (a || []).some(x => (b || []).some(y => x.ugedag === y.ugedag && x.fra < y.til && y.fra < x.til));

/**
 * Træninger om ugen i næste sæson: holdenes ugentlige tider lagt sammen, hvert hold talt én gang.
 *   holdIder: spillerens hold i næste sæson, tider: Map(hold_id → [{ ugedag, fra, til }])
 */
const traeninger = (holdIder, tider) => [...new Set(holdIder)].reduce((n, id) => n + (tider.get(id) || []).length, 0);

// Hvem er uafklaret? Har fået et tilbud på næste sæson, der ikke længere gælder, og har ingen plads dér
const UAFKLARET = ['udloebet', 'nej', 'andet', 'trukket'];

/**
 * Den seneste ændring blandt flere: [{ af, tid }] (tid som ISO i UTC) → { af, tid } eller null.
 * Rækker uden tidspunkt eller navn (fx natjobbet) tæller ikke.
 */
function sidst(raekker) {
    return (raekker || []).filter(r => r && r.af && r.tid).reduce((s, r) => (!s || r.tid > s.tid ? { af: r.af, tid: r.tid } : s), null);
}

module.exports = {
    sidst, samtidig, traeninger, FRIST_DAGE, forslag, GRUND_TEKST, tal, familieMail, normaliserAabning, UAFKLARET };
