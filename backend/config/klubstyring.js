// Klubstyring: medlemmer, træningshold, Min side og betaling som et tilvalg pr.
// klub. Super-admin slår det til under klubbens række: en hovedkontakt
// (clubs.klubstyring) og en kontakt pr. del (clubs.klubstyring_dele, kommaliste).
//
// Slået fra findes siderne ikke for klubben: menuen viser dem ikke (GET /api/mode
// → klubstyring), og serveren afviser kaldene (kraevDel herunder), også hvis
// nogen skriver adressen selv. Klubbens medlemsoplysninger slettes 90 dage efter
// (config/medlemSletning.js); slås den til igen inden da, er de der stadig.
//
// En ny del tilføjes her, når den er bygget — ikke før, så super-admin ikke kan
// slå noget til, der ikke findes.

const DELE = [
    { key: 'medlemmer', navn: 'Medlemmer', tekst: 'Kartotek, familier og import fra fil' },
    // Træningshold bygger på medlemmerne: kraever slås til sammen med delen (normaliser)
    { key: 'traening', navn: 'Træningshold', tekst: 'Hold, venteliste, ferier og trænerens fremmøde', kraever: 'medlemmer' },
    // Min side: medlemmer og forældre logger selv ind (routes/minside.js). Ingen side i admin.
    { key: 'minside', navn: 'Min side', tekst: 'Login for medlemmer og forældre, og tilmelding til hold', kraever: 'medlemmer' },
    // Betaling: pris pr. hold, kassererens liste og betaling med MobilePay-link (routes/betaling.js)
    { key: 'betaling', navn: 'Betaling', tekst: 'Kontingent pr. hold, rabat ved flere hold og kassererens liste', kraever: 'traening' },
    // Billeder: familien kan sige nej på Min side, klubben ser det på Medlemmer (config/billeder.js)
    { key: 'billeder', navn: 'Nej til billeder', tekst: 'Familier kan på Min side sige nej til, at klubben viser billeder', kraever: 'minside' },
    // Aflysning: aflys én træning og giv holdet besked på mail (routes/aflysning.js). Ingen side i admin.
    { key: 'aflysning', navn: 'Aflys træning', tekst: 'Træneren eller klubben aflyser en træning, og holdet får mail', kraever: 'traening' },
    // Børneattester: kun for de brugere, klubben udpeger (routes/boerneattester.js)
    { key: 'boerneattester', navn: 'Børneattester', tekst: 'Hvem mangler en attest, og hvornår den er indhentet. Kun for dem, klubben udpeger' },
    // Arrangementer: tilmelding sker på Min side. Med Betaling kan de have en pris (routes/arrangementer.js)
    { key: 'arrangementer', navn: 'Arrangementer', tekst: 'Sommerlejr, klubmesterskab og andet med tilmelding på Min side', kraever: 'minside' },
    // Dokumenter: kun udvalgets egne medlemmer kan åbne filerne (routes/dokumenter.js)
    { key: 'dokumenter', navn: 'Dokumenter', tekst: 'Fælles filer for bestyrelse, udvalg og trænere, også video. Kun dem, der er med, kan åbne filerne', kraever: 'minside' }
];
const NOEGLER = DELE.map(d => d.key);

// "medlemmer,traening" → ['medlemmer'] (kun kendte dele, hver én gang)
function tolkDele(tekst) {
    const dele = String(tekst || '').split(',').map(s => s.trim());
    return NOEGLER.filter(k => dele.includes(k));
}

// Rækken fra clubs → de dele, klubben faktisk har: ingen, når hovedkontakten er slået fra
function aktiveDele(raekke) {
    return raekke && raekke.klubstyring ? tolkDele(raekke.klubstyring_dele) : [];
}

// { aktiv, dele } fra super-admin → gyldige værdier. Delene huskes, selv om
// hovedkontakten slås fra, så de står, som de stod, når den slås til igen.
function normaliser(body) {
    if (!body || typeof body.aktiv !== 'boolean') return { error: 'aktiv skal være true eller false' };
    if (body.dele !== undefined && !Array.isArray(body.dele)) return { error: 'dele skal være en liste' };
    const valgt = new Set(body.dele || []);
    // To gange, så en kæde følger med (betaling kræver træningshold, som kræver medlemmer)
    for (let i = 0; i < 2; i++) for (const d of DELE) if (d.kraever && valgt.has(d.key)) valgt.add(d.kraever);
    const dele = NOEGLER.filter(k => valgt.has(k));
    return { aktiv: body.aktiv, dele };
}

// Klubbens slåede dele ud fra klubbens id (super-admin, som ikke er på klubbens adresse)
async function deleForKlub(id) {
    const r = await require('./masterDatabase').queryOne('SELECT klubstyring, klubstyring_dele FROM clubs WHERE id = ?', [id]);
    return aktiveDele(r);
}

// Middleware: delen skal være slået til for klubben. 404, ikke 403 — for en
// klub uden klubstyring findes siden ikke.
function kraevDel(del) {
    return (req, res, next) => {
        if (req.accessMode === 'club' && (req.klubstyring || []).includes(del)) return next();
        res.status(404).json({ error: 'Siden findes ikke for denne klub' });
    };
}

module.exports = { DELE, tolkDele, aktiveDele, normaliser, deleForKlub, kraevDel };
