// Fritaget for kontingent (klubstyring): et æresmedlem, en træner eller en frivillig,
// der går gratis på alle hold eller på bestemte hold. Ruterne: routes/betaling.js.
//
//   - Gælder kun kontingent. Et arrangement skal stadig betales.
//   - Gælder hele sæsoner, fordi kontingentet gør: fra den nuværende sæson, til og med
//     en valgt sæson eller indtil videre. Gælder den bestemte hold, er det holdets sæson.
//   - Kravet bliver stående, så kassereren kan se, hvad der er fritaget (config/betaling.js).
//     En fritagelse gør aldrig et andet hold dyrere: rabatten for flere hold regnes som før.
//   - En fritagelse fra en tidligere sæson ændres ikke bagud: ellers ville gamle krav,
//     der var fritaget, pludselig mangle betaling.
//   - Årsagen vælges på en fast liste. Ingen fritekst, så der ikke skrives private forhold.
const { saeson } = require('./betaling');

const AARSAGER = ['aeresmedlem', 'traener', 'frivillig', 'andet'];

// '2026/27' → '2027/28' (antal kan være negativt)
function plusSaeson(s, antal = 1) {
    const start = Number(s.slice(0, 4)) + antal;
    return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}

// Fritagelsen, der gælder for kravet, eller null. rk: rækker fra medlem_fritagelser
const gaelder = (raekker, krav) => (krav.arrangement_id ? null
    : raekker.find(r => r.medlem_id === krav.medlem_id && (r.hold_id === 0 || r.hold_id === krav.hold_id)
        && r.fra_saeson <= krav.saeson && (!r.til_saeson || krav.saeson <= r.til_saeson)) || null);

// Er medlemmet fritaget i sæsonen? → 'alt' | 'hold' | null
function omfang(raekker, medlemId, s) {
    const mine = raekker.filter(r => r.medlem_id === medlemId && r.fra_saeson <= s && (!r.til_saeson || s <= r.til_saeson));
    return !mine.length ? null : mine.some(r => r.hold_id === 0) ? 'alt' : 'hold';
}

// { aarsag, hold: 'alle' | [id], til: '2026/27' | null } → { value } eller { error }
function normaliser(b, idag) {
    const nu = saeson(idag);
    if (!b || !AARSAGER.includes(b.aarsag)) return { error: 'Vælg, hvorfor medlemmet er fritaget' };
    if (b.hold === 'alle') {
        const til = b.til == null || b.til === '' ? null : b.til;
        if (til !== null && ![nu, plusSaeson(nu)].includes(til)) return { error: 'Vælg, hvor længe fritagelsen gælder' };
        return { value: { aarsag: b.aarsag, hold: null, til } };
    }
    const hold = [...new Set((Array.isArray(b.hold) ? b.hold : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 50);
    if (!hold.length) return { error: 'Vælg mindst ét hold, eller fritag for alle' };
    return { value: { aarsag: b.aarsag, hold, til: null } };
}

const hent = (q, medlemIder = null) => (medlemIder && !medlemIder.length ? Promise.resolve([])
    : q(`SELECT id, medlem_id, hold_id, aarsag, fra_saeson, til_saeson FROM medlem_fritagelser
         ${medlemIder ? `WHERE medlem_id IN (${medlemIder.map(() => '?').join(',')})` : ''} ORDER BY hold_id, id`, medlemIder || []));

// Fritagelsen stopper: fra og med denne sæson betales der igen. Tidligere sæsoner står fast,
// og det gør fritagelsen for et hold, der er slut (også i denne sæson): ellers kom det gamle
// krav igen som "mangler", når fritagelsen blev rettet.
async function stop(q, medlemId, idag) {
    const nu = saeson(idag);
    await q(`DELETE f FROM medlem_fritagelser f LEFT JOIN traeningshold h ON h.id = f.hold_id
             WHERE f.medlem_id = ? AND f.fra_saeson >= ? AND (f.hold_id = 0 OR h.id IS NULL OR h.saeson_slut >= ?)`, [medlemId, nu, idag]);
    await q('UPDATE medlem_fritagelser SET til_saeson = ? WHERE medlem_id = ? AND hold_id = 0 AND (til_saeson IS NULL OR til_saeson >= ?)', [plusSaeson(nu, -1), medlemId, nu]);
}

// Et udmeldt medlem er ikke fritaget i de næste sæsoner, hvis det kommer igen
const udmeldt = (q, medlemId, idag) => q('UPDATE medlem_fritagelser SET til_saeson = ? WHERE medlem_id = ? AND til_saeson IS NULL', [saeson(idag), medlemId]);

module.exports = { AARSAGER, plusSaeson, gaelder, omfang, normaliser, hent, stop, udmeldt };
