// Samtykke til billeder (klubstyring): hvem må svare, og hvad gælder lige nu?
// Rene funktioner — svarene gemmes i medlem_samtykker (migration 088), én række
// pr. svar, og bruges af routes/minside.js, medlemmer.js og traening.js.
//
// Reglerne (Datatilsynets vejledning om samtykke, og EDPB 05/2020 pkt. 147-149):
//   - Intet er valgt på forhånd, og intet svar er et nej.
//   - Under 15 år svarer en forælder. Ét ja er nok, men et nej fra en anden
//     voksen i familien vinder, til den person selv ændrer det.
//   - Fra 15 år svarer man selv, med sit eget login. En forælders svar fra før
//     gælder, til den unge selv svarer, og forælderen kan stadig trække sit ja tilbage.
//   - Skriver klubben et svar ind (fx fra en familie uden login), erstatter det de
//     tidligere svar. Et senere nej vinder stadig.
const GRAENSE = 15;

// Ændres betydningen af teksten, skal VERSION tælles op: så skal alle svare igen
// på den nye tekst (et ja til en anden tekst er ikke et ja til denne; et nej bliver ved).
const VERSION = 1;
const tekstFor = (klub) => ({
    version: VERSION,
    spoergsmaal: `Må ${klub} vise billeder og video, hvor man kan se, hvem personen er, på klubbens hjemmeside og klubbens sociale medier?`,
    forklaring: [
        'Billederne må kun bruges til at fortælle om livet i klubben, ikke til reklame for sponsorer.',
        'Det er frivilligt, og et nej ændrer ikke andet i klubben. Intet svar tæller som nej.',
        'Svaret kan ændres her når som helst. Bliver et ja til et nej, skal klubben tage billederne ned igen.',
        'For børn under 15 år svarer en forælder med forældremyndighed, og er forældre uenige, gælder nej. Fra 15 år svarer man selv.'
    ]
});
const helTekst = (klub) => { const t = tekstFor(klub); return [t.spoergsmaal, ...t.forklaring].join('\n').slice(0, 1500); };

const rens = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();

// Uden fødselsdato afgør typen: et ungdomsmedlem regnes som under 15
function under15(m, idag) {
    if (!m.foedselsdato) return m.type === 'ungdom';
    return alder(m.foedselsdato, idag) < GRAENSE;
}
function alder(foedt, idag) {
    const aar = Number(idag.slice(0, 4)) - Number(foedt.slice(0, 4));
    return idag.slice(5) < foedt.slice(5) ? aar - 1 : aar;
}

// Er loginnet medlemmet selv? Mailen alene er ikke nok: en forælders mail står
// ofte på barnet. Derfor hele navnet, eller mailen og samme fornavn.
function erSelv(login, m) {
    const navn = rens(login.navn);
    if (!navn) return false;
    if (navn === rens(`${m.fornavn} ${m.efternavn}`)) return true;
    return !!m.mail && rens(m.mail) === rens(login.mail) && navn.split(' ')[0] === rens(m.fornavn).split(' ')[0];
}

const erMindreaarig = (m, idag) => (m.foedselsdato ? alder(m.foedselsdato, idag) < 18 : m.type === 'ungdom');

// Rækkerne, der tæller: fra klubbens seneste svar og frem, det seneste fra hver person
function gaeldende(raekker) {
    let fra = 0;
    raekker.forEach((r, i) => { if (r.som === 'klub') fra = i; });
    const pr = new Map();
    for (const r of raekker.slice(fra)) {
        const n = r.som === 'klub' ? 'klub' : `l${r.login_id}`;
        pr.delete(n);          // så rækkefølgen er efter det seneste svar
        pr.set(n, r);
    }
    return [...pr.values()].filter(r => r.svar === 'nej' || r.version === VERSION);
}

function afgoer(m, raekker, idag) {
    const g = gaeldende(raekker);
    if (!under15(m, idag)) {
        const selv = g.filter(r => r.som === 'selv').pop();
        if (selv) return selv;
    }
    return g.filter(r => r.svar === 'nej').pop() || g.filter(r => r.svar === 'ja').pop() || null;
}

/**
 * Hvad gælder for medlemmet? raekker: medlemmets svar, ældste først.
 * → { svar: 'ja' | 'nej' | null, raekke, trukket } — trukket: tidspunktet, et ja
 * blev til et nej (klubben skal tage billeder ned), ellers null.
 */
function status(m, raekker, idag) {
    const nu = afgoer(m, raekker, idag);
    let trukket = null;
    if (nu && nu.svar === 'nej') {
        let foer = null;
        raekker.forEach((r, i) => {
            const s = (afgoer(m, raekker.slice(0, i + 1), idag) || {}).svar || null;
            if (foer === 'ja' && s === 'nej') trukket = r.tid;
            foer = s;
        });
    }
    return { svar: nu ? nu.svar : null, raekke: nu, trukket };
}

/**
 * Hvad må dette login svare for medlemmet? familie: familiens medlemmer.
 * → { som, ja, nej, grund } — grund: 'barn' (loginnet er selv et barn) eller
 * 'selv' (medlemmet er fyldt 15 og svarer selv), når der ikke kan svares.
 */
function ret(login, m, familie, raekker, idag) {
    const nej = { som: null, ja: false, nej: false };
    if (under15(m, idag)) {
        // Et barn med eget login svarer hverken for sig selv eller for sine søskende.
        // Hedder en voksen i familien det samme som barnet, er loginnet den voksnes.
        const mig = familie.filter(x => erSelv(login, x));
        if (mig.length && mig.every(x => erMindreaarig(x, idag))) return { ...nej, grund: 'barn' };
        return { som: 'foraelder', ja: true, nej: true, grund: null };
    }
    if (erSelv(login, m)) return { som: 'selv', ja: true, nej: true, grund: null };
    const g = gaeldende(raekker);
    const mit = g.find(r => r.login_id === login.id && r.som !== 'klub');
    const kanTraekke = !!mit && mit.svar === 'ja' && !g.some(r => r.som === 'selv');
    return kanTraekke ? { som: 'foraelder', ja: false, nej: true, grund: 'selv' } : { ...nej, grund: 'selv' };
}

const KOLONNER = "id, medlem_id, svar, som, login_id, navn, mail, af, version, tekst, DATE_FORMAT(tid, '%Y-%m-%dT%H:%i:%sZ') AS tid";

/** Svarene for medlemmerne (eller alle) → Map medlem_id → rækker, ældste først */
async function hent(q, ider = null) {
    const ud = new Map();
    if (ider && !ider.length) return ud;
    const r = await q(`SELECT ${KOLONNER} FROM medlem_samtykker${ider ? ` WHERE medlem_id IN (${ider.map(() => '?').join(',')})` : ''} ORDER BY id`, ider || []);
    for (const x of r) { if (!ud.has(x.medlem_id)) ud.set(x.medlem_id, []); ud.get(x.medlem_id).push(x); }
    return ud;
}

async function gem(q, klub, r) {
    await q(`INSERT INTO medlem_samtykker (medlem_id, svar, som, login_id, navn, mail, af, version, tekst, tid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [r.medlem_id, r.svar, r.som, r.login_id || null, r.navn || '', r.mail || '', r.af || '', VERSION, helTekst(klub)]);
}

module.exports = { GRAENSE, VERSION, tekstFor, helTekst, under15, erSelv, gaeldende, status, ret, hent, gem };
