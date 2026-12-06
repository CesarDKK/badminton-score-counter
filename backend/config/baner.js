/**
 * Baner ud over "Antal baner" (settings.court_count) er SKJULTE, ikke slettede.
 *
 * Før slettede PUT /api/settings/court-count rækkerne i `courts`, og
 * match_history, game_states og last_finished_matches hænger på courts(id) med
 * ON DELETE CASCADE — så en klub, der satte antallet ned fra 6 til 4, mistede
 * hele kamphistorikken for bane 5 og 6 (også når antallet blev sat op igen).
 *
 * Nu bliver rækkerne liggende, og alle steder, der lister baner eller lader en
 * tablet, et ur, planneren eller livestreamen arbejde på en bane, ser kun de
 * synlige. En skjult bane opfører sig altså som en slettet — bortset fra at
 * dens historik er der endnu, og at den kommer tilbage, når antallet hæves.
 */

// Faldbak, hvis indstillingen mangler: maksimum fra indstillingssiden, så ingen
// baner forsvinder på grund af en manglende række
const MAKS_BANER = 20;

/**
 * SQL-betingelse: banen er inden for "Antal baner" — eller en U9-halvbane B,
 * mens banen er delt. Uden alias skal forespørgslen være på `courts` (uden
 * alias). Kan ikke bruges i UPDATE courts (MySQL 1093): slå banen op først.
 * @param {string} [alias] tabel-alias for courts (fx 'c'), hvis forespørgslen har et
 */
function synligBane(alias) {
    // Kvalificeret: inde i EXISTS-forespørgslen ville et bart court_number betyde hb's
    const kol = alias ? `${alias}.court_number` : 'courts.court_number';
    const antal = `COALESCE((SELECT CAST(bs.setting_value AS UNSIGNED) FROM settings bs
                                 WHERE bs.setting_key = 'court_count'), ${MAKS_BANER})`;
    // U9-halvbane B (100 + banens nummer) er kun synlig, mens banen er delt
    return `(${kol} <= ${antal}
             OR (${kol} > ${HALV_B} AND ${kol} - ${HALV_B} <= ${antal}
                 AND EXISTS (SELECT 1 FROM courts hb WHERE hb.court_number = ${kol} - ${HALV_B} AND hb.u9_delt = TRUE)))`;
}

/**
 * SQL-betingelse: en fysisk bane inden for "Antal baner" (ingen halvbane B).
 * Til lister over hallens baner (livestream, badmintonplanner, admins baneliste).
 */
function fysiskSynligBane(alias) {
    const kol = alias ? `${alias}.court_number` : 'court_number';
    return `${kol} <= COALESCE((SELECT CAST(bs.setting_value AS UNSIGNED) FROM settings bs
                                 WHERE bs.setting_key = 'court_count'), ${MAKS_BANER})`;
}

// ── U9-halvbaner (docs/u9-halvbaner.md) ──────────────────────────────────
// Bane 3 delt: 3A er bane 3's egen række, 3B er bane 103.
const HALV_B = 100;
const erHalvB = (nr) => Number(nr) > HALV_B;
const fysiskNr = (nr) => (erHalvB(nr) ? Number(nr) - HALV_B : Number(nr));
const halvBNr = (nr) => fysiskNr(nr) + HALV_B;

/**
 * Banens navn til tekster: 103 → "3B". Er banen delt (delt = true eller en
 * liste med delte fysiske baner), bliver bane 3 til "3A".
 */
function banenavn(nr, delt) {
    const n = Number(nr);
    if (erHalvB(n)) return `${n - HALV_B}B`;
    const erDelt = Array.isArray(delt) ? delt.map(Number).includes(n) : !!delt;
    return erDelt ? `${n}A` : String(n);
}

/**
 * Teksten til 409-svaret, når "Antal baner" sænkes, mens en bane, der skjules,
 * er i brug. Ren funktion til unit-test.
 *
 * @param {number} courtCount  det nye antal
 * @param {Array<{court_number:number, grund:string}>} optaget  baner over antallet, der er i brug
 * @returns {string|null}
 */
function nedsaettelseAfvist(courtCount, optaget) {
    const baner = [...new Set((optaget || [])
        .filter(o => Number(o.court_number) > Number(courtCount))
        .map(o => Number(o.court_number)))].sort((a, b) => a - b);
    if (baner.length === 0) return null;
    const grunde = [...new Set((optaget || [])
        .filter(o => baner.includes(Number(o.court_number)))
        .map(o => o.grund))];
    const navn = baner.length === 1 ? `Bane ${baner[0]}` : `Bane ${baner.slice(0, -1).join(', ')} og ${baner[baner.length - 1]}`;
    return `${navn} er i brug (${grunde.join(', ')}). Afslut eller ryd ${baner.length === 1 ? 'banen' : 'banerne'}, før antallet sættes ned til ${courtCount}.`;
}

module.exports = { synligBane, fysiskSynligBane, nedsaettelseAfvist, MAKS_BANER, HALV_B, erHalvB, fysiskNr, halvBNr, banenavn };
