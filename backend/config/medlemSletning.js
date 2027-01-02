// Automatisk sletning af medlemsoplysninger (klubstyring). Kører hver nat
// (scheduler.js startMedlemSletning).
//
// Fristerne er godkendt af Jesper 2026-12-28 og står i databehandleraftalen med
// klubberne (bilag C.4) og i marketing/privatliv.html — ret alle steder.
//
//   Udmeldt medlem, trin 1   mail, telefon, adresse, køn, note, kobling til
//                            BadmintonPlayer og familien: 3 år efter udmeldelsen
//   Udmeldt medlem, trin 2   resten: 5 hele kalenderår efter udmeldelsesåret
//                            (kommuner kræver medlemslister gemt i 5 år)
//   Nej til billeder         sammen med trin 1 (også de gamle valg)
//   Roller og kobling til en bruger   sammen med trin 1 (brugeren selv: 3 år uden login)
//   Fritagelse for kontingent   3 år efter sæsonen, som det krav, den gælder for
//   Forældre og login        når familien ikke har flere medlemmer (trin 1)
//   Betalt kontingent        6 år efter sæsonen eller betalingen, den seneste
//   Ubetalt kontingent       3 år efter sæsonen
//   Fremmøde og aflysninger  1 år efter sæsonen
//   Billeder på holdets side  1 år efter sæsonen
//   Det, der vises om en træner   sammen med trin 1, eller når brugeren slettes
//   Træningshold             6 år efter sæsonen
//   Arrangementer            1 år efter: arrangementet, tilmeldinger og svar (betalingen som kontingent)
//   Selvoprettet, aldrig i gang   1 år
//   Forespørgsel om plads    6 måneder efter, den er afsluttet; ubekræftet: 7 dage
//   Tilbud om plads          1 år efter fristen (config/tilbud.js)
//   Login uden familie       30 dage
//   Koder og invitationer    dagen efter udløb
//   Oversigt over mails      2 år
//   Børneattester (kun datoen)   1 år uden et hold, eller når brugeren slettes
//   Dokumenter           30 dage i papirkurven; ellers til udvalget selv sletter dem
//   Afmeldt nyhedsbrev       når adressen ikke længere hører til nogen i klubben
//   Klubstyring slået fra    alt 90 dage efter
//   Klubbens brugere         3 år uden login (config/klubBrugere.js, alle klubber)
//
// Et aktivt medlem, klubben har oprettet eller rettet, slettes aldrig af sig selv.
const FRISTER = {
    kontaktAar: 3, medlemAar: 5, betaltAar: 6, ubetaltAar: 3, fremmoedeAar: 1, holdAar: 6, arrangementAar: 1,
    selvoprettetAar: 1, loginDage: 30, mailAar: 2, slaaetFraDage: 90
};

// Klubstyringens tabeller med personoplysninger — alle tømmes, når klubstyring har været slået fra i 90 dage
const TABELLER = ['traening_fremmoede', 'traeningshold_medlemmer', 'traeningshold_traenere', 'traeningshold_medlemstraenere', 'traeningshold_tider', 'traeningshold_billeder', 'traener_profiler', 'traeningshold',
    'traening_fridage', 'arrangement_tilmeldinger', 'arrangementer', 'traening_aflysninger', 'betalingskrav_poster', 'betalingskrav', 'medlem_mails',
    'medlem_nyhedsbrev_fra', 'medlem_invitationer', 'medlem_login_koder', 'medlem_login_familier', 'medlem_logins', 'medlem_billedvalg', 'medlem_roller', 'medlem_brugere', 'medlem_fritagelser', 'medlemmer',
    'medlem_kontakter', 'medlem_familier', 'boerneattester', 'boerneattest_adgang',
    'udvalg_udgaver', 'udvalg_filer', 'udvalg_mapper', 'udvalg_medlemmer', 'udvalg', 'hold_tilbud', 'hold_forespoergsler', 'hold_fordeling_ekstra', 'hold_fordeling'];

// Datoerne, et udmeldt medlem slettes på: { kontakt, helt } som ÅÅÅÅ-MM-DD, eller null
function slettesDatoer(udmeldt) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(udmeldt || '');
    if (!m) return null;
    const aar = Number(m[1]) + FRISTER.kontaktAar;
    // 29. februar findes ikke tre år efter: 28. februar, som i MySQL
    const dag = m[2] === '02' && m[3] === '29' ? '28' : m[3];
    return { kontakt: `${aar}-${m[2]}-${dag}`, helt: `${Number(m[1]) + FRISTER.medlemAar + 1}-01-01` };
}

// En familie uden medlemmer har intet formål: den, dens forældre og adgangen til den fjernes
async function rydTommeFamilier(q) {
    await q('DELETE FROM medlem_familier WHERE id NOT IN (SELECT familie_id FROM medlemmer WHERE familie_id IS NOT NULL)');
    await q('DELETE FROM medlem_kontakter WHERE familie_id NOT IN (SELECT id FROM medlem_familier)');
    await q('DELETE FROM medlem_login_familier WHERE familie_id NOT IN (SELECT id FROM medlem_familier)');
    await q('DELETE FROM medlem_invitationer WHERE familie_id NOT IN (SELECT id FROM medlem_familier)');
}

// Koblinger til Google/Microsoft, hvis login er væk. Tabellen kommer med migration 084
async function rydEksterneLogins(q) {
    try {
        await q("DELETE FROM eksterne_logins WHERE slags = 'medlem' AND ejer_id NOT IN (SELECT id FROM medlem_logins)");
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
}

/** Nattens sletning i én klub. q: query i en transaktion, idag: dansk dato. → antal pr. slags */
async function ryd(q, idag) {
    const antal = {};
    const slet = async (navn, sql, vaerdier = []) => { antal[navn] = (await q(sql, vaerdier)).affectedRows; };
    const foer = (felt, aar) => `${felt} < DATE_SUB(?, INTERVAL ${aar} YEAR)`;
    // Kravet kender kun sæsonens start; findes holdet ikke mere, regnes en sæson som et år
    const saesonSlut = 'COALESCE(h.saeson_slut, DATE_ADD(k.saeson_start, INTERVAL 1 YEAR))';

    await slet('kontaktoplysninger', `UPDATE medlemmer SET mail = '', telefon = '', adresse = '', koen = '', note = '', bp_spiller_id = NULL, familie_id = NULL
        WHERE udmeldt <= DATE_SUB(?, INTERVAL ${FRISTER.kontaktAar} YEAR)
          AND (mail <> '' OR telefon <> '' OR adresse <> '' OR koen <> '' OR note <> '' OR bp_spiller_id IS NOT NULL OR familie_id IS NOT NULL)`, [idag]);
    await slet('medlemmer', `DELETE FROM medlemmer WHERE YEAR(udmeldt) + ${FRISTER.medlemAar} < YEAR(?)`, [idag]);
    await slet('selvoprettede', `DELETE m FROM medlemmer m
        WHERE m.selvoprettet = TRUE AND m.aendret_af = 'Min side' AND m.udmeldt IS NULL AND ${foer('m.oprettet', FRISTER.selvoprettetAar)}
          AND NOT EXISTS (SELECT 1 FROM traeningshold_medlemmer hm WHERE hm.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM traening_fremmoede f WHERE f.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM arrangement_tilmeldinger a WHERE a.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM betalingskrav k WHERE k.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM medlem_roller r WHERE r.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM medlem_brugere b WHERE b.medlem_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM traeningshold_medlemstraenere t WHERE t.medlem_id = m.id)`, [idag]);

    await slet('betalt', `DELETE k FROM betalingskrav k LEFT JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
        WHERE k.betalt > 0 AND ${foer(`GREATEST(${saesonSlut}, COALESCE(k.betalt_dato, k.saeson_start))`, FRISTER.betaltAar)}`, [idag]);
    await slet('ubetalt', `DELETE k FROM betalingskrav k LEFT JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
        WHERE k.betalt = 0 AND ${foer(saesonSlut, FRISTER.ubetaltAar)}`, [idag]);
    await q('DELETE FROM betalingskrav_poster WHERE krav_id NOT IN (SELECT id FROM betalingskrav)');

    await slet('fremmoede', `DELETE f FROM traening_fremmoede f JOIN traeningshold h ON h.id = f.hold_id WHERE ${foer('h.saeson_slut', FRISTER.fremmoedeAar)}`, [idag]);
    await slet('aflysninger', `DELETE a FROM traening_aflysninger a JOIN traeningshold h ON h.id = a.hold_id WHERE ${foer('h.saeson_slut', FRISTER.fremmoedeAar)}`, [idag]);
    await slet('holdbilleder', `DELETE b FROM traeningshold_billeder b JOIN traeningshold h ON h.id = b.hold_id WHERE ${foer('h.saeson_slut', FRISTER.fremmoedeAar)}`, [idag]);
    await slet('hold', `DELETE FROM traeningshold WHERE ${foer('saeson_slut', FRISTER.holdAar)}`, [idag]);
    for (const t of ['traeningshold_tider', 'traeningshold_medlemmer', 'traeningshold_traenere', 'traeningshold_medlemstraenere', 'traening_fremmoede', 'traening_aflysninger', 'traeningshold_billeder']) {
        await q(`DELETE FROM ${t} WHERE hold_id NOT IN (SELECT id FROM traeningshold)`);
    }
    // Forespørgsler om plads og tilbud (config/tilbud.js). Tabellerne kommer med migration 097
    try {
        const t = require('./tilbud');
        await slet('forespoergsler', `DELETE FROM hold_forespoergsler WHERE (status = 'lukket' AND lukket < DATE_SUB(?, INTERVAL ${t.FORESPOERGSEL_MAANEDER} MONTH))
            OR (status = 'ubekraeftet' AND oprettet < DATE_SUB(?, INTERVAL ${t.UBEKRAEFTET_DAGE} DAY))`, [idag, idag]);
        await slet('tilbud', `DELETE FROM hold_tilbud WHERE ${foer('frist', t.TILBUD_AAR)} OR hold_id NOT IN (SELECT id FROM traeningshold)
            OR (medlem_id IS NOT NULL AND medlem_id NOT IN (SELECT id FROM medlemmer))
            OR (medlem_id IS NULL AND forespoergsel_id NOT IN (SELECT id FROM hold_forespoergsler))`, [idag]);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    // Planen for næste sæson (routes/fordeling.js): rækker, hvis hold eller medlem er væk. Tabellen kommer med migration 099
    try {
        await q(`DELETE FROM hold_fordeling WHERE fra_hold_id NOT IN (SELECT id FROM traeningshold) OR (hold_id IS NOT NULL AND hold_id NOT IN (SELECT id FROM traeningshold))
                 OR medlem_id NOT IN (SELECT id FROM medlemmer WHERE udmeldt IS NULL)`);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    // De ekstra hold i planen (migration 105)
    try {
        await q('DELETE FROM hold_fordeling_ekstra WHERE hold_id NOT IN (SELECT id FROM traeningshold) OR medlem_id NOT IN (SELECT id FROM medlemmer WHERE udmeldt IS NULL)');
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    await slet('arrangementer', `DELETE FROM arrangementer WHERE ${foer('slut', FRISTER.arrangementAar)}`, [idag]);
    await q('DELETE FROM arrangement_tilmeldinger WHERE arrangement_id NOT IN (SELECT id FROM arrangementer)');
    for (const t of ['traeningshold_medlemmer', 'traening_fremmoede', 'arrangement_tilmeldinger']) await q(`DELETE FROM ${t} WHERE medlem_id NOT IN (SELECT id FROM medlemmer)`);

    // Valgene om billeder følger kontaktoplysningerne: de har navn og mail på forældrene
    await slet('billedvalg', `DELETE s FROM medlem_billedvalg s LEFT JOIN medlemmer m ON m.id = s.medlem_id
        WHERE m.id IS NULL OR m.udmeldt <= DATE_SUB(?, INTERVAL ${FRISTER.kontaktAar} YEAR)`, [idag]);

    for (const t of ['medlem_roller', 'medlem_brugere', 'traeningshold_medlemstraenere', 'udvalg_medlemmer']) {
        await slet(t, `DELETE t FROM ${t} t LEFT JOIN medlemmer m ON m.id = t.medlem_id WHERE m.id IS NULL OR m.udmeldt <= DATE_SUB(?, INTERVAL ${FRISTER.kontaktAar} YEAR)`, [idag]);
    }
    await slet('traenerprofiler', `DELETE t FROM traener_profiler t LEFT JOIN medlemmer m ON m.id = t.medlem_id
        WHERE t.medlem_id IS NOT NULL AND (m.id IS NULL OR m.udmeldt <= DATE_SUB(?, INTERVAL ${FRISTER.kontaktAar} YEAR))`, [idag]);
    await q('DELETE FROM traener_profiler WHERE bruger_id IS NOT NULL AND bruger_id NOT IN (SELECT id FROM club_admins)');
    await q('DELETE FROM medlem_brugere WHERE bruger_id NOT IN (SELECT id FROM club_admins)');
    // Fritagelsen skal leve mindst så længe som kravet, ellers ville det komme til at mangle betaling
    await slet('fritagelser', `DELETE f FROM medlem_fritagelser f LEFT JOIN medlemmer m ON m.id = f.medlem_id
        WHERE m.id IS NULL OR STR_TO_DATE(CONCAT(LEFT(f.til_saeson, 4) + 1, '-06-30'), '%Y-%m-%d') < DATE_SUB(?, INTERVAL ${FRISTER.ubetaltAar} YEAR)`, [idag]);

    await rydTommeFamilier(q);
    // Logins: datoen for den sidste familie sættes den første nat uden og fjernes, hvis der kommer en igen
    await q('UPDATE medlem_logins SET uden_familie = NULL WHERE uden_familie IS NOT NULL AND id IN (SELECT login_id FROM medlem_login_familier)');
    await q('UPDATE medlem_logins SET uden_familie = ? WHERE uden_familie IS NULL AND id NOT IN (SELECT login_id FROM medlem_login_familier)', [idag]);
    // Bruges loginnet til klubbens sider (config/etLogin.js), bliver det, så længe adgangen gør
    await q(`UPDATE medlem_logins SET uden_familie = NULL WHERE uden_familie IS NOT NULL AND mail IN (SELECT CONVERT(a.email USING utf8mb4) COLLATE utf8mb4_unicode_ci
             FROM club_admins a JOIN medlem_brugere b ON b.bruger_id = a.id WHERE a.email IS NOT NULL)`);
    await slet('logins', `DELETE FROM medlem_logins WHERE uden_familie <= DATE_SUB(?, INTERVAL ${FRISTER.loginDage} DAY)`, [idag]);
    await rydEksterneLogins(q);
    await q('DELETE FROM medlem_login_koder WHERE udloeber < UTC_TIMESTAMP() - INTERVAL 1 DAY');
    await q('DELETE FROM medlem_invitationer WHERE udloeber < UTC_TIMESTAMP() - INTERVAL 1 DAY');
    await slet('mails', `DELETE FROM medlem_mails WHERE ${foer('sendt', FRISTER.mailAar)}`, [idag]);
    antal.dokumenter = await require('./dokumenter').ryd(q);
    antal.boerneattester = await require('./boerneattester').ryd(q, idag);
    await slet('nyhedsbrev', `DELETE FROM medlem_nyhedsbrev_fra WHERE mail NOT IN (SELECT mail FROM medlemmer)
        AND mail NOT IN (SELECT mail FROM medlem_kontakter) AND mail NOT IN (SELECT mail FROM medlem_logins)`);
    return antal;
}

/** Klubstyring har været slået fra længe nok: alt fjernes */
async function toem(q) {
    for (const t of TABELLER) await q(`DELETE FROM ${t}`);
    await rydEksterneLogins(q);
}

/**
 * Natjobbet for alle klubber — også lukkede, hvis database stadig findes.
 * En fejl i én klub stopper ikke de næste. kun: id'er på de klubber, der køres (testene).
 */
async function koerAlle({ log = console, kun = null } = {}) {
    const masterDb = require('./masterDatabase');
    const { query, transaktion } = require('./database');
    const { runWithTenant } = require('./tenantPools');
    const { rydInaktive } = require('./klubBrugere');
    const { koebenhavnNu } = require('../routes/tournaments');
    const rydFiler = async (q, db) => { await require('./holdside').rydFiler(q, db); await require('./dokumenter').rydFiler(q, db); };
    const idag = koebenhavnNu().dato;
    // Slået fra, før datoen blev gemt: fristen regnes fra nu
    await masterDb.query("UPDATE clubs SET klubstyring_fra = NOW(), updated_at = updated_at WHERE klubstyring = 0 AND klubstyring_dele <> '' AND klubstyring_fra IS NULL");
    const klubber = await masterDb.query(
        `SELECT id, db_name, (klubstyring = 0 AND klubstyring_fra <= NOW() - INTERVAL ${FRISTER.slaaetFraDage} DAY) AS toemmes FROM clubs`);
    for (const k of klubber) {
        if (kun && !kun.includes(k.id)) continue;
        try {
            const brugere = await runWithTenant(k.db_name, () => transaktion(({ query: q }) => rydInaktive(q, idag)));
            if (brugere) log.log(`🧹 ${k.db_name}: ${brugere} bruger(e) slettet efter 3 år uden login`);
        } catch (e) {
            log.error(`❌ Sletning af inaktive brugere fejlede for ${k.db_name}:`, e.message);
        }
        try {
            if (Number(k.toemmes) === 1) {
                await runWithTenant(k.db_name, () => transaktion(({ query: q }) => toem(q)));
                await runWithTenant(k.db_name, () => rydFiler(query, k.db_name));
                await masterDb.query("UPDATE clubs SET klubstyring_fra = NULL, klubstyring_dele = '', updated_at = updated_at WHERE id = ? AND klubstyring = 0", [k.id]);
                log.log(`🧹 ${k.db_name}: medlemsoplysninger slettet, klubstyring har været slået fra i ${FRISTER.slaaetFraDage} dage`);
                continue;
            }
            const antal = await runWithTenant(k.db_name, () => transaktion(({ query: q }) => ryd(q, idag)));
            await runWithTenant(k.db_name, () => rydFiler(query, k.db_name));
            const tekst = Object.entries(antal).filter(([, n]) => n).map(([navn, n]) => `${navn} ${n}`).join(', ');
            if (tekst) log.log(`🧹 ${k.db_name}: slettet efter fristerne: ${tekst}`);
        } catch (e) {
            log.error(`❌ Sletning af medlemsoplysninger fejlede for ${k.db_name}:`, e.message);
        }
    }
}

module.exports = { FRISTER, TABELLER, slettesDatoer, rydTommeFamilier, ryd, toem, koerAlle };
