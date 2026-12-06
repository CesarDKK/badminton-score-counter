/**
 * U9-halvbaner (docs/u9-halvbaner.md): en bane kan deles i to halvbaner.
 * Bane 3 delt = 3A (banens eget nummer, 3) og 3B (bane 103).
 *
 * settings.u9Halvbaner er listen over de fysiske baner, der er delt lige nu
 * (GET /api/settings). Ren logik uden DOM — bruges af tablet, TV, oversigt,
 * live og admin (window.Halvbaner) og af backend-testene (require).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.Halvbaner = factory();
}(typeof self !== 'undefined' ? self : this, function () {
    const HALV_B = 100;

    const erHalvB = (nr) => Number(nr) > HALV_B;
    const fysiskNr = (nr) => (erHalvB(nr) ? Number(nr) - HALV_B : Number(nr));
    const halvBNr = (nr) => fysiskNr(nr) + HALV_B;
    const delte = (settings) => ((settings && settings.u9Halvbaner) || []).map(Number);

    /** Er den fysiske bane (eller halvbanen) delt lige nu? */
    function erDelt(nr, settings) {
        return delte(settings).includes(fysiskNr(nr));
    }

    /** Er banenummeret en halvbane lige nu (3A eller 3B)? */
    function erHalvbane(nr, settings) {
        return erDelt(nr, settings);
    }

    /** 103 → "3B"; 3 → "3A", hvis bane 3 er delt, ellers "3". */
    function banenavn(nr, settings) {
        const n = Number(nr);
        if (erHalvB(n)) return `${n - HALV_B}B`;
        return erDelt(n, settings) ? `${n}A` : String(n);
    }

    /** Findes banen (1..antal, eller en halvbane B, mens banen er delt)? */
    function erGyldigBane(nr, settings) {
        const n = Number(nr);
        const antal = Number(settings && settings.courtCount) || 0;
        if (!Number.isInteger(n) || n < 1) return false;
        if (erHalvB(n)) return fysiskNr(n) <= antal && erDelt(n, settings);
        return n <= antal;
    }

    /**
     * Banerne til en banevælger: [{ nr, navn, halv }] — en delt bane giver
     * to valg (3A, 3B).
     */
    function baneValg(settings, antal) {
        const n = Number(antal != null ? antal : settings && settings.courtCount) || 0;
        const valg = [];
        for (let i = 1; i <= n; i++) {
            if (erDelt(i, settings)) {
                valg.push({ nr: i, navn: `${i}A`, halv: 'A' });
                valg.push({ nr: halvBNr(i), navn: `${i}B`, halv: 'B' });
            } else {
                valg.push({ nr: i, navn: String(i), halv: null });
            }
        }
        return valg;
    }

    return { HALV_B, erHalvB, fysiskNr, halvBNr, erDelt, erHalvbane, banenavn, erGyldigBane, baneValg };
}));
