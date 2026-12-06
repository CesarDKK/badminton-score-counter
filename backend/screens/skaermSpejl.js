// Spejlvendt pr. skærm (migration 062, docs/u9-halvbaner.md)
//
// To TV'er i hver sin ende af en delt U9-bane bruger det samme adgangslink.
// Skærmen i den modsatte ende viser halvbanerne byttet om (B til venstre).
// Admin slår det til pr. skærm under Adgangslinks; skærmen får det at vide i
// svaret på sit livstegn (hvert 20. sekund) og skifter selv.
//
// En skærm kendes på linket (token_id) + sit navn (kiosk-PC'ens ?skaerm=) —
// navnet er det samme efter genstart og ny version. Uden navn bruges klient-id'et
// (gemt i browseren).
const { query, queryOne } = require('../config/database');

// Renses som skærmens navn i skaermStatus.js (kontroltegn fjernes, trimmes), så
// livstegnet og /mit-spejl altid finder samme skærm — ellers kunne et navn med
// et mellemrum eller \r give to forskellige svar, og TV'et genindlæse hele tiden.
const rens = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
const noegle = (navn, klientId) => rens(navn) || rens(klientId);

const mangler = (e) => e && (e.code === 'ER_NO_SUCH_TABLE');   // før migration 062

async function erSpejlvendt(tokenId, navn, klientId) {
    const k = noegle(navn, klientId);
    if (!tokenId || !k) return false;
    try {
        return !!(await queryOne('SELECT 1 AS ja FROM skaerm_spejl WHERE token_id = ? AND skaerm = ?', [tokenId, k]));
    } catch (e) {
        if (mangler(e)) return false;
        throw e;
    }
}

async function saet(tokenId, navn, klientId, spejlvendt) {
    const k = noegle(navn, klientId);
    if (!tokenId || !k) return false;
    if (spejlvendt) {
        await query('INSERT IGNORE INTO skaerm_spejl (token_id, skaerm) VALUES (?, ?)', [tokenId, k]);
    } else {
        await query('DELETE FROM skaerm_spejl WHERE token_id = ? AND skaerm = ?', [tokenId, k]);
    }
    return true;
}

// Alle spejlvendte skærme som et Set af "tokenId|skærm" (til admins liste)
async function alle() {
    try {
        const r = await query('SELECT token_id, skaerm FROM skaerm_spejl');
        return new Set((Array.isArray(r) ? r : []).map(x => `${x.token_id}|${x.skaerm}`));
    } catch (e) {
        if (mangler(e)) return new Set();
        throw e;
    }
}

module.exports = { noegle, erSpejlvendt, saet, alle };
