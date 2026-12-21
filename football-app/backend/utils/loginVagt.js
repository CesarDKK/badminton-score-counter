// Bremser gætning af kodeord pr. BRUGER. Grænsen pr. adresse (rateLimiter.js)
// stopper ikke den, der gætter på samme bruger fra mange adresser.
//
// Så ingen kan låse en anden ude ved at taste forkert med vilje, gælder grænsen
// ikke fra en adresse, brugeren har logget ind fra før (dér gælder stadig
// grænsen pr. adresse). Alt ligger i hukommelsen: en genstart nulstiller.
//
// Findes også i football-app/backend/utils/loginVagt.js (egen container) —
// hold dem ens; det tjekker tests/unit/pakke-5.test.js.
const MAKS_BRUGERE = 5000;       // tilfældige brugernavne må ikke fylde hukommelsen
const KENDT_MS = 30 * 24 * 60 * 60 * 1000;
const KENDTE_PR_BRUGER = 10;

function lavLoginVagt({ maks = 15, vindueMs = 15 * 60 * 1000 } = {}) {
    const forsoeg = new Map();   // bruger → { antal, til }
    const kendte = new Map();    // bruger → Map(adresse → sidst)

    const plads = (m) => { if (m.size >= MAKS_BRUGERE) m.delete(m.keys().next().value); };
    const navn = (bruger) => String(bruger).trim().toLowerCase().slice(0, 200);

    function erKendt(b, adresse, nu) {
        const k = kendte.get(b);
        return !!k && nu - (k.get(adresse) ?? -Infinity) < KENDT_MS;
    }

    // Kaldes FØR kodeordet tjekkes, så samtidige gæt også tælles.
    // Returnerer minutter til næste forsøg, eller 0: kodeordet må prøves.
    function proev(bruger, adresse, nu = Date.now()) {
        const b = navn(bruger);
        if (erKendt(b, adresse, nu)) return 0;
        let f = forsoeg.get(b);
        if (!f || nu >= f.til) {
            forsoeg.delete(b);
            plads(forsoeg);
            f = { antal: 0, til: nu + vindueMs };
            forsoeg.set(b, f);
        }
        if (f.antal >= maks) return Math.max(1, Math.ceil((f.til - nu) / 60000));
        f.antal++;
        return 0;
    }

    function lykkedes(bruger, adresse, nu = Date.now()) {
        const b = navn(bruger);
        forsoeg.delete(b);
        let k = kendte.get(b);
        if (!k) { plads(kendte); kendte.set(b, k = new Map()); }
        k.delete(adresse);
        if (k.size >= KENDTE_PR_BRUGER) k.delete(k.keys().next().value);
        k.set(adresse, nu);
    }

    return { proev, lykkedes };
}

const spaerretTekst = (min) => `Der er tastet forkert for mange gange på denne bruger. Prøv igen om ${min === 1 ? '1 minut' : `${min} minutter`}.`;

module.exports = { lavLoginVagt, spaerretTekst };
