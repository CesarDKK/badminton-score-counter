// Aflysning af én træning (klubstyring): regler og tekster uden database, så de
// kan testes for sig. Ruterne står i routes/aflysning.js.
//
// En aflysning gælder et hold på en dato, altså alle holdets tider den dag.
const traening = require('./traening');

const MAKS_BESKED = 300;
const DAGE_FREM = 8;        // så mange træninger frem kan der vælges imellem
const FREM = 120;           // og højst så mange dage ud i fremtiden
const MAANEDER = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];

const plusDage = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const kl = (t) => String(t).slice(0, 5).replace(':', '.');

// Klokken nu i Danmark, "HH:MM"
const klokkenNu = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Copenhagen', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

/** Aflysningerne fra og med idag, alle hold: [{ hold_id, dato, besked, af, mails }] */
const hent = (q, idag) => q(`SELECT hold_id, DATE_FORMAT(dato, '%Y-%m-%d') AS dato, besked, af, mails
                             FROM traening_aflysninger WHERE dato >= ? ORDER BY dato`, [idag]);

/**
 * Holdets kommende træninger, også de aflyste: [{ dato, tider, aflyst }]
 * aflysninger er holdets egne. En træning, der er slut i dag, er ikke med.
 */
function kommende(hold, tider, fridage, aflysninger, idag, klNu, antal = DAGE_FREM) {
    const ud = [];
    for (const dato of traening.traeningsdage(hold, tider, fridage, idag, plusDage(idag, FREM))) {
        const u = traening.ugedagAf(dato);
        const dagens = tider.filter(t => t.ugedag === u).sort((a, b) => a.fra.localeCompare(b.fra))
            .map(({ fra, til, hal }) => ({ fra, til, hal: hal || '' }));
        if (dato === idag && dagens.every(t => t.til <= klNu)) continue;
        ud.push({ dato, tider: dagens, aflyst: aflysninger.find(a => a.dato === dato) || null });
        if (ud.length >= antal) break;
    }
    return ud;
}

/** Holdets kommende aflyste træninger: [{ dato, fra, til, hal, besked }] */
const aflyste = (hold, tider, fridage, aflysninger, idag, klNu) => (aflysninger.length
    ? kommende(hold, tider, fridage, aflysninger, idag, klNu, Infinity).filter(d => d.aflyst)
        .map(d => ({ dato: d.dato, fra: d.tider[0].fra, til: d.tider[d.tider.length - 1].til, hal: d.tider[0].hal, besked: d.aflyst.besked }))
    : []);

// Aflyste dage som fridage, så naesteTraening() springer dem over
const somFridage = (aflysninger) => aflysninger.map(a => ({ fra: a.dato, til: a.dato }));

/** "mandag 4. januar" */
const dagTekst = (iso) => `${traening.UGEDAGE[traening.ugedagAf(iso) - 1].toLowerCase()} ${Number(iso.slice(8))}. ${MAANEDER[Number(iso.slice(5, 7)) - 1]}`;
/** "kl. 17.00–18.30" eller "kl. 17.00–18.00 og 19.00–20.00" */
const klTekst = (tider) => `kl. ${tider.map(t => `${kl(t.fra)}–${kl(t.til)}`).join(' og ')}`;

const normaliserBesked = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Beskeden til holdet. dag: { dato, tider }. naeste: naesteTraening() eller null.
 * alligevel: true = træningen bliver til noget alligevel.
 * emne siger det hele i sig selv og kan bruges som SMS, når den kanal kommer på.
 */
function tekster({ holdNavn, dag, besked = '', naeste = null, klub, minside = '', svarTil = '', alligevel = false }) {
    const hvornaar = `${dagTekst(dag.dato)} ${klTekst(dag.tider)}`;
    const emne = `${alligevel ? 'Træning alligevel' : 'Aflyst'}: ${holdNavn}, ${dagTekst(dag.dato)} kl. ${kl(dag.tider[0].fra)}`;
    const afsnit = [
        'Hej',
        alligevel ? `Træningen for ${holdNavn} ${hvornaar} bliver til noget alligevel. Se bort fra den tidligere besked om, at den er aflyst.`
            : `Træningen for ${holdNavn} ${hvornaar} er aflyst.`,
        besked,
        !alligevel && naeste ? `Næste træning er ${dagTekst(naeste.dato)} ${klTekst([naeste])}.` : '',
        minside ? `Se jeres træninger på Min side:\n${minside}` : '',
        `Venlig hilsen\n${klub}`,
        `—\nSendt til ${holdNavn} fra ${klub}.${svarTil ? ` Svar til ${svarTil}.` : ''} Afmelder du mails fra klubben, får du heller ikke besked om aflyste træninger.`
    ];
    return { emne: emne.slice(0, 150), tekst: afsnit.filter(Boolean).join('\n\n') };
}

/** Kører fn for hvert element, højst `samtidig` ad gangen. → antal, der gav true */
async function flereAdGangen(liste, fn, samtidig = 5) {
    let i = 0, ok = 0;
    await Promise.all(Array.from({ length: Math.min(samtidig, liste.length) }, async () => {
        while (i < liste.length) if (await fn(liste[i++])) ok++;
    }));
    return ok;
}

module.exports = { MAKS_BESKED, klokkenNu, hent, kommende, aflyste, somFridage, dagTekst, klTekst, normaliserBesked, tekster, flereAdGangen };
