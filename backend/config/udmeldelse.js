// Udmeldelse (klubstyring): selve udmeldelsen, og den planlagte udmeldelse ved
// sæsonens slut (sæsonskifte, Jesper 2027-01-01):
//   - Svarer familien "stopper i klubben" på et tilbud, bliver spilleren på sit hold
//     sæsonen ud og meldes ud dagen efter holdets sidste dag.
//   - De uafklarede (ingen svar, nej, andet hold) meldes ALDRIG ud af sig selv:
//     klubben kan melde dem ud ved sæsonens slut med ét tryk (routes/fordeling.js).
//   - Har medlemmet på dagen en plads på et hold, der fortsætter, sker der intet.
const GRUNDE = ['stop', 'uafklaret'];

/**
 * Melder medlemmet ud nu. Et udmeldt medlem optager ikke en plads på sine hold
 * (fremmødet bliver stående), holder ingen plads med et tilbud og er ikke med i
 * planen for næste sæson. → true, hvis medlemmet fandtes
 */
async function udmeld(q, medlemId, idag, af) {
    const r = await q('UPDATE medlemmer SET udmeldt = ?, udmeldes = NULL, udmeldes_grund = NULL, aendret_af = ? WHERE id = ?', [idag, af, medlemId]);
    if (!r.affectedRows) return false;
    await q('DELETE FROM traeningshold_medlemmer WHERE medlem_id = ?', [medlemId]);
    await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE medlem_id = ? AND status IN ('aabent', 'andet', 'stop')", [medlemId]);
    // Tilbud, hvor fristen gik uden svar, skal klubben ikke længere tage sig af
    await q('UPDATE hold_tilbud SET behandlet = TRUE WHERE medlem_id = ? AND behandlet = FALSE', [medlemId]);
    await q('DELETE FROM hold_fordeling WHERE medlem_id = ?', [medlemId]);
    await q('DELETE FROM hold_fordeling_ekstra WHERE medlem_id = ?', [medlemId]);
    await require('./fritagelse').udmeldt(q, medlemId, idag);
    return true;
}

/**
 * Planlægger udmeldelsen til sidste dag på medlemmets hold i den sæson, der kører.
 * Intet planlægges, når medlemmet allerede har en plads på et hold, der slutter senere
 * (et andet hold i næste sæson), eller slet ikke har stået på et hold for nylig.
 * → datoen eller null
 */
// Så længe efter sæsonens slut kan et "stopper" stadig melde ud (sommeren mellem to sæsoner)
const MELLEM_DAGE = 120;
async function planlaeg(q, medlemId, grund, idag) {
    if (!GRUNDE.includes(grund)) return null;
    const hold = await q(`SELECT DATE_FORMAT(h.saeson_start, '%Y-%m-%d') AS start, DATE_FORMAT(h.saeson_slut, '%Y-%m-%d') AS slut
                          FROM traeningshold_medlemmer hm JOIN traeningshold h ON h.id = hm.hold_id
                          WHERE hm.medlem_id = ? AND hm.status = 'plads' AND h.kladde = FALSE AND h.saeson_slut >= ?`, [medlemId, idag]);
    let dato = sidsteDag(hold, idag);
    // Mellem to sæsoner står medlemmet ikke på et hold, der kører: sluttede holdet for nylig, og er der
    // ingen plads i den næste sæson, gælder udmeldelsen fra i dag (natjobbet melder ud i nat)
    if (!dato && !hold.length) {
        const [sidst] = await q(`SELECT 1 AS fandtes FROM traeningshold_medlemmer hm JOIN traeningshold h ON h.id = hm.hold_id
                                 WHERE hm.medlem_id = ? AND hm.status = 'plads' AND h.kladde = FALSE AND h.saeson_slut < ? AND h.saeson_slut >= ? - INTERVAL ${MELLEM_DAGE} DAY LIMIT 1`, [medlemId, idag, idag]);
        if (sidst) dato = idag;
    }
    if (!dato) return null;
    const r = await q('UPDATE medlemmer SET udmeldes = ?, udmeldes_grund = ? WHERE id = ? AND udmeldt IS NULL', [dato, grund, medlemId]);
    return r.affectedRows ? dato : null;
}

// Sidste dag på de hold, der kører nu; null, når der ingen er, eller når et hold først begynder senere
function sidsteDag(hold, idag) {
    const nu = hold.filter(h => h.start <= idag && h.slut >= idag);
    if (!nu.length || hold.some(h => h.start > idag)) return null;
    return nu.map(h => h.slut).sort().pop();
}

const fortryd = (q, medlemId, kunGrund = null) => q(`UPDATE medlemmer SET udmeldes = NULL, udmeldes_grund = NULL WHERE id = ?${kunGrund ? ' AND udmeldes_grund = ?' : ''}`,
    kunGrund ? [medlemId, kunGrund] : [medlemId]);

/**
 * Natjobbet: dem, hvis sidste dag er gået. Har medlemmet en plads på et hold, der
 * slutter senere, er det blevet i klubben: planen fjernes, og der sker intet.
 * → { udmeldt, blev }
 */
async function natligt(q, idag) {
    const paa = await q("SELECT id, DATE_FORMAT(udmeldes, '%Y-%m-%d') AS udmeldes FROM medlemmer WHERE udmeldes IS NOT NULL AND udmeldes < ? AND udmeldt IS NULL", [idag]);
    let udmeldt = 0, blev = 0;
    for (const m of paa) {
        const senere = await q(`SELECT 1 FROM traeningshold_medlemmer hm JOIN traeningshold h ON h.id = hm.hold_id
                                WHERE hm.medlem_id = ? AND hm.status = 'plads' AND h.saeson_slut > ? LIMIT 1`, [m.id, m.udmeldes]);
        // Klubben har sendt et nyt tilbud, som familien stadig kan svare på: vent, til det er afgjort
        const tilbud = await q("SELECT 1 FROM hold_tilbud WHERE medlem_id = ? AND status = 'aabent' AND frist >= ? LIMIT 1", [m.id, idag]);
        if (tilbud.length) continue;
        if (senere.length) { await fortryd(q, m.id); blev++; } else if (await udmeld(q, m.id, idag, 'Sæsonens slut')) udmeldt++;
    }
    return { udmeldt, blev };
}

module.exports = { GRUNDE, udmeld, planlaeg, sidsteDag, fortryd, natligt };
