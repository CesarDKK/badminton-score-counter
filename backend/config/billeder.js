// Nej til billeder (klubstyring): klubben må som udgangspunkt vise almindelige
// billeder fra træning, kampe og stævner, og familien kan når som helst sige nej.
// Det er en indsigelse, ikke et samtykke — kald det aldrig samtykke i teksterne.
// Grundlaget er Datatilsynets FAQ til små foreninger (billeder fra stævner og kampe
// kan offentliggøres uden samtykke). Portrætter, udstillende billeder og reklame er
// ikke omfattet: dér skal klubben selv spørge først, og det står i teksten.
//
// Reglerne (valgene ligger i medlem_billedvalg, migration 088):
//   - Alle med login til familien kan sige nej, og kun den, der sagde nej, kan tage
//     sit nej tilbage. Er forældre uenige, gælder nej altså.
//   - Fra 15 år bestemmer man selv: ens eget valg går forud for familiens.
//   - Skriver klubben et valg ind (familier uden login), erstatter det de tidligere.
const GRAENSE = 15;

const tekstFor = (klub) => ({
    tekst: `${klub} viser almindelige billeder og video fra træning, kampe og stævner på klubbens hjemmeside og sociale medier for at fortælle om livet i klubben.`,
    punkter: [
        'Vil I ikke have det, så sig nej her. Så viser klubben ikke personen på nye billeder og tager dem ned, der allerede ligger der.',
        'Et nej kan gives og ændres når som helst, og det ændrer ikke andet i klubben.',
        'Klubben skal spørge jer først, hvis den vil vise et portræt, eller hvis et billede skal bruges til reklame for sponsorer.',
        'Siger én i familien nej, gælder det. Fra 15 år bestemmer man selv.'
    ]
});

const rens = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase();

// Uden fødselsdato afgør typen: et ungdomsmedlem regnes som under 15
function under15(m, idag) {
    if (!m.foedselsdato) return m.type === 'ungdom';
    const aar = Number(idag.slice(0, 4)) - Number(m.foedselsdato.slice(0, 4));
    return (idag.slice(5) < m.foedselsdato.slice(5) ? aar - 1 : aar) < GRAENSE;
}

// Er loginnet medlemmet selv? Mailen alene er ikke nok: en forælders mail står
// ofte på barnet. Derfor hele navnet, eller mailen og samme fornavn.
function erSelv(login, m) {
    const navn = rens(login.navn);
    if (!navn) return false;
    if (navn === rens(`${m.fornavn} ${m.efternavn}`)) return true;
    return !!m.mail && rens(m.mail) === rens(login.mail) && navn.split(' ')[0] === rens(m.fornavn).split(' ')[0];
}

// Rækkerne, der tæller: fra klubbens seneste og frem, den seneste fra hver person
function gaeldende(raekker) {
    let fra = 0;
    raekker.forEach((r, i) => { if (r.som === 'klub') fra = i; });
    const pr = new Map();
    for (const r of raekker.slice(fra)) {
        const n = r.som === 'klub' ? 'klub' : `l${r.login_id}`;
        pr.delete(n);
        pr.set(n, r);
    }
    return [...pr.values()];
}

const egetValg = (m, g, idag) => (under15(m, idag) ? null : g.filter(r => r.som === 'selv').pop() || null);

/** Rækken med det nej, der gælder for medlemmet, eller null. raekker: ældste først */
function nej(m, raekker, idag) {
    const g = gaeldende(raekker);
    const selv = egetValg(m, g, idag);
    if (selv) return selv.valg === 'nej' ? selv : null;
    return g.filter(r => r.valg === 'nej').pop() || null;
}

/** Hvad kan dette login vælge for medlemmet nu? → { som, nej, ok } */
function kan(login, m, raekker, idag) {
    const g = gaeldende(raekker);
    const n = nej(m, raekker, idag);
    if (!under15(m, idag) && erSelv(login, m)) return { som: 'selv', nej: !n, ok: !!n };
    if (egetValg(m, g, idag)) return { som: 'familie', nej: false, ok: false };
    const mit = g.find(r => r.som !== 'klub' && r.login_id === login.id);
    const harSagtNej = !!mit && mit.valg === 'nej';
    return { som: 'familie', nej: !harSagtNej, ok: harSagtNej };
}

const KOLONNER = "id, medlem_id, valg, som, login_id, navn, mail, af, DATE_FORMAT(tid, '%Y-%m-%dT%H:%i:%sZ') AS tid";

/** Valgene for medlemmerne (eller alle) → Map medlem_id → rækker, ældste først */
async function hent(q, ider = null) {
    const ud = new Map();
    if (ider && !ider.length) return ud;
    const r = await q(`SELECT ${KOLONNER} FROM medlem_billedvalg${ider ? ` WHERE medlem_id IN (${ider.map(() => '?').join(',')})` : ''} ORDER BY id`, ider || []);
    for (const x of r) { if (!ud.has(x.medlem_id)) ud.set(x.medlem_id, []); ud.get(x.medlem_id).push(x); }
    return ud;
}

async function gem(q, r) {
    await q('INSERT INTO medlem_billedvalg (medlem_id, valg, som, login_id, navn, mail, af, tid) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
        [r.medlem_id, r.valg, r.som, r.login_id || null, r.navn || '', r.mail || '', r.af || '']);
}

module.exports = { GRAENSE, tekstFor, under15, erSelv, nej, kan, hent, gem };
