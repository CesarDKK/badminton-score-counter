// Roller og adgang på medlemmet (klubstyring). Ruterne: routes/medlemmer.js (roller),
// routes/klubBrugere.js (kobling og login) og routes/traening.js (trænere på et hold).
//
// Tre ting holdes adskilt:
//   - Rollen siger, hvad personen gør i klubben. Sætter klubben den på medlemmets fane
//     "Adgang", følger siderne i ROLLE_SIDER med (routes/klubBrugere.js); fjernes den, ryger de
//     igen. En rolle fra en fil eller fra før giver intet, før klubben trykker "Giv adgang".
//   - Brugeren (club_admins) giver adgang til de sider, der er valgt til den. Kun den,
//     der har siden Brugere, kan oprette, koble og rette den (config/klubBrugere.js).
//   - Login til Min side (medlem_logins) åbner kun klubbens sider, når medlemmet er koblet til
//     en bruger med loginnets mail (config/etLogin.js).
const holdside = require('./holdside');
// 'bestyrelse' er også udvalg, 'frivillig' har en fast opgave, og 'hjaelper' hjælper en gang
// imellem: grupperne på medlemstal.dk (config/medlemstal.js). 'loennet' er ingen opgave, men
// siger, at personen får løn, der betales skat af, og derfor ikke tælles som frivillig.
// 'holdadmin' er den administrative opgave med holdene: opretter hold, fordeler spillerne til
// næste sæson, sender tilbud om plads og svarer dem, der spørger om en plads. Det er ikke
// trænerens opgave (Jesper 2027-01-01): en træner har Fremmøde, ikke Træningshold.
const ROLLER = ['traener', 'holdleder', 'holdadmin', 'bestyrelse', 'frivillig', 'hjaelper', 'loennet'];
const ROLLE_NAVN = { traener: 'Træner', holdleder: 'Holdleder', holdadmin: 'Holdadministration', bestyrelse: 'Bestyrelse eller udvalg', frivillig: 'Frivillig med fast opgave', hjaelper: 'Hjælper en gang imellem', loennet: 'Får løn' };

// Siderne, der følger med. En træner ser kun trænernes mappe i Dokumenter. Bestyrelse åbner kun
// Dokumenter (og dér kun de udvalg, man er med i),
// og frivillig intet: de dækker over for forskellige opgaver til, at Medlemmer, Betaling eller
// Brugere må følge med.
const ROLLE_SIDER = { traener: ['fremmoede', 'dokumenter'], holdleder: ['holdkamp', 'holdleder'], holdadmin: ['traeningshold'], bestyrelse: ['dokumenter'], frivillig: [], hjaelper: [], loennet: [] };
const siderTil = (roller) => [...new Set(roller.flatMap(r => ROLLE_SIDER[r] || []))];

// undefined → null (rør dem ikke)
const tolkRoller = (v) => (Array.isArray(v) ? ROLLER.filter(r => v.includes(r)) : null);

async function gemRoller(q, medlemId, roller) {
    if (!roller) return;
    await q('DELETE FROM medlem_roller WHERE medlem_id = ?', [medlemId]);
    for (const r of roller) await q('INSERT INTO medlem_roller (medlem_id, rolle) VALUES (?, ?)', [medlemId, r]);
    // Uden opgaven er man heller ikke med i et udvalg. Får man den igen, vælges udvalgene på ny
    if (!roller.includes('bestyrelse')) await q('DELETE FROM udvalg_medlemmer WHERE medlem_id = ?', [medlemId]);
}

const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });

// Medlemmet og brugeren er samme person. brugerId null = fjern koblingen.
async function kobl(q, medlemId, brugerId) {
    const [m] = await q('SELECT id FROM medlemmer WHERE id = ? FOR UPDATE', [medlemId]);
    if (!m) throw fejl(404, 'Medlemmet findes ikke længere');
    if (!brugerId) return q('DELETE FROM medlem_brugere WHERE medlem_id = ?', [medlemId]);
    if ((await q('SELECT medlem_id FROM medlem_brugere WHERE bruger_id = ? AND medlem_id <> ?', [brugerId, medlemId])).length) throw fejl(409, 'Brugeren er allerede koblet til et andet medlem');
    if ((await q('SELECT bruger_id FROM medlem_brugere WHERE medlem_id = ? AND bruger_id <> ?', [medlemId, brugerId])).length) throw fejl(409, 'Medlemmet er allerede koblet til en anden bruger');
    await q('INSERT IGNORE INTO medlem_brugere (medlem_id, bruger_id) VALUES (?, ?)', [medlemId, brugerId]);
    await holdside.profilTilMedlem(q, brugerId, medlemId);
    // Holdene, medlemmet var træner på uden bruger, er nu brugerens
    await q('INSERT IGNORE INTO traeningshold_traenere (hold_id, bruger_id) SELECT hold_id, ? FROM traeningshold_medlemstraenere WHERE medlem_id = ?', [brugerId, medlemId]);
    return q('DELETE FROM traeningshold_medlemstraenere WHERE medlem_id = ?', [medlemId]);
}

// Brugeren slettes: medlemmet er stadig træner på sine hold, bare uden login.
// Også klubber uden klubstyring: der er tabellerne tomme. Kaldes i samme transaktion.
async function brugerSlettet(q, brugerId) {
    try {
        await q(`INSERT IGNORE INTO traeningshold_medlemstraenere (hold_id, medlem_id)
                 SELECT t.hold_id, b.medlem_id FROM traeningshold_traenere t JOIN medlem_brugere b ON b.bruger_id = t.bruger_id WHERE t.bruger_id = ?`, [brugerId]);
        await q('DELETE FROM medlem_brugere WHERE bruger_id = ?', [brugerId]);
        await q('DELETE FROM traeningshold_traenere WHERE bruger_id = ?', [brugerId]);
        await q('DELETE FROM traener_profiler WHERE bruger_id = ?', [brugerId]);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }   // før migration 093 og 094
}

// Medlemmet slettes, eller kontaktoplysningerne gør: roller og kobling med
async function medlemSlettet(q, medlemId) {
    for (const t of ['medlem_roller', 'medlem_brugere', 'traeningshold_medlemstraenere', 'medlem_fritagelser', 'traener_profiler', 'udvalg_medlemmer']) await q(`DELETE FROM ${t} WHERE medlem_id = ?`, [medlemId]);
}

// To medlemmer bliver til ét (Min side): det, klubbens medlem ikke har i forvejen, følger med
async function slaaSammen(q, fraId, tilId) {
    await q('INSERT IGNORE INTO medlem_roller (medlem_id, rolle) SELECT ?, rolle FROM medlem_roller WHERE medlem_id = ?', [tilId, fraId]);
    await q('INSERT IGNORE INTO traeningshold_medlemstraenere (hold_id, medlem_id) SELECT hold_id, ? FROM traeningshold_medlemstraenere WHERE medlem_id = ?', [tilId, fraId]);
    await q('UPDATE IGNORE medlem_brugere SET medlem_id = ? WHERE medlem_id = ?', [tilId, fraId]);
    await q('UPDATE medlem_fritagelser SET medlem_id = ? WHERE medlem_id = ?', [tilId, fraId]);
    await q('UPDATE IGNORE traener_profiler SET medlem_id = ? WHERE medlem_id = ?', [tilId, fraId]);
    await q('UPDATE IGNORE udvalg_medlemmer SET medlem_id = ? WHERE medlem_id = ?', [tilId, fraId]);
    for (const t of ['udvalg_filer', 'udvalg_udgaver']) await q(`UPDATE ${t} SET af_medlem = ? WHERE af_medlem = ?`, [tilId, fraId]);
    // Har klubbens medlem en bruger, er holdene brugerens
    const [b] = await q('SELECT bruger_id FROM medlem_brugere WHERE medlem_id = ?', [tilId]);
    if (b) await kobl(q, tilId, b.bruger_id);
    await medlemSlettet(q, fraId);
}

module.exports = { ROLLER, ROLLE_NAVN, ROLLE_SIDER, siderTil, tolkRoller, gemRoller, kobl, brugerSlettet, medlemSlettet, slaaSammen };
