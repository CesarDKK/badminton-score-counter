// U9-halvbaner (docs/u9-halvbaner.md, migration 061)
//
// U9 spiller single på halv bane. Admin kan dele en bane i to halvbaner, så der
// kan spilles to kampe samtidig: bane 3 bliver til 3A (banens egen række, så
// tablets og adgangslinks til bane 3 virker uændret) og 3B (bane 103, en ekstra
// række i courts). Hver halvdel er en almindelig bane med egen stilling, tæller,
// QR-kode og historik, så al eksisterende banelogik virker uden ændringer.
//
// Bane 103 er kun synlig (config/baner.js, synligBane), mens bane 3 er delt.
// Banen bliver hel igen:
//   - når admin gør den hel, og ingen af halvdelene er i brug
//   - af sig selv, når admin har valgt "Gør hel, når 3B er færdig", og begge
//     halvdele er ledige
//   - af sig selv efter 2 timer uden kampe på nogen af halvdelene, så banen
//     kan bruges af andre end U9 (Jesper, 2026-12-06)
//   - ved midnat (scheduler.js)

const { query, queryOne } = require('./database');
const { fysiskSynligBane, HALV_B, erHalvB, fysiskNr, halvBNr, banenavn } = require('./baner');
const { publishGameStateChange, publishConfigChange } = require('../events/gameStateEvents');

const U9_NULSTIL_EFTER_MIN = 120;

// De fysiske baner, der er delt lige nu (sorteret). Før migration 061: ingen.
async function delteBaner() {
    try {
        const r = await query(
            `SELECT court_number FROM courts WHERE u9_delt = TRUE AND ${fysiskSynligBane()} ORDER BY court_number`);
        return Array.isArray(r) ? r.map(x => Number(x.court_number)) : [];
    } catch (e) {
        if (e.code === 'ER_BAD_FIELD_ERROR') return [];
        throw e;
    }
}

// De delte baner, hvor admin har valgt "Gør hel, når … er færdig"
async function helNaarFaerdigBaner() {
    try {
        const r = await query(
            `SELECT court_number FROM courts WHERE u9_delt = TRUE AND u9_hel_naar_faerdig = TRUE AND ${fysiskSynligBane()} ORDER BY court_number`);
        return Array.isArray(r) ? r.map(x => Number(x.court_number)) : [];
    } catch (e) {
        if (e.code === 'ER_BAD_FIELD_ERROR') return [];
        throw e;
    }
}

// Er banenummeret en halvbane lige nu? (3 når bane 3 er delt, eller 103)
async function erHalvbane(nr) {
    const n = Number(nr);
    if (!Number.isInteger(n) || n < 1) return false;
    const delte = await delteBaner();
    return delte.includes(fysiskNr(n));
}

/**
 * Hvorfor er banen (et banenummer, fx 3 eller 103) i brug — eller null.
 * Samme regler som når "Antal baner" sænkes (routes/settings.js): en kamp i
 * gang, en aktiv delkamp fra en holdkamp, en aktiv turneringskamp eller en
 * badmintonplanner-kamp.
 */
async function iBrug(nr) {
    const kamp = await queryOne(
        `SELECT gs.player1_name, gs.player2_name FROM courts c JOIN game_states gs ON gs.court_id = c.id
          WHERE c.court_number = ? AND gs.match_completed = FALSE
            AND (gs.match_start_time IS NOT NULL
                 OR gs.player1_score > 0 OR gs.player2_score > 0
                 OR gs.player1_games > 0 OR gs.player2_games > 0 OR gs.timer_seconds > 0)`, [nr]);
    if (kamp) return { grund: 'kamp i gang', navne: `${kamp.player1_name} – ${kamp.player2_name}` };
    const g = await queryOne(
        `SELECT g.team1_player1, g.team2_player1 FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
          WHERE g.court_number = ? AND g.status = 'active' AND tm.status = 'active' LIMIT 1`, [nr]);
    if (g) return { grund: 'delkamp fra en holdkamp', navne: `${g.team1_player1 || '?'} – ${g.team2_player1 || '?'}` };
    const m = await queryOne(
        `SELECT m.side1_player1, m.side2_player1 FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
          WHERE m.court_number = ? AND m.status = 'active' AND t.status = 'active' LIMIT 1`, [nr]);
    if (m) return { grund: 'turneringskamp', navne: `${m.side1_player1 || '?'} – ${m.side2_player1 || '?'}` };
    try {
        if (await queryOne('SELECT court_number FROM planner_court_assignments WHERE court_number = ?', [nr])) {
            return { grund: 'kamp fra badmintonplanner', navne: '' };
        }
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    return null;
}

// Banens status til admin: { bane, delt, helNaarFaerdig, a: {...}|null, b: {...}|null }
async function status(nr) {
    const c = await queryOne(
        `SELECT court_number, u9_delt, u9_hel_naar_faerdig, u9_delt_siden FROM courts
          WHERE court_number = ? AND ${fysiskSynligBane()}`, [nr]);
    if (!c) return null;
    const delt = !!c.u9_delt;
    return {
        bane: Number(c.court_number),
        delt,
        helNaarFaerdig: !!c.u9_hel_naar_faerdig,
        deltSiden: c.u9_delt_siden,
        a: delt ? await iBrug(c.court_number) : null,
        b: delt ? await iBrug(halvBNr(c.court_number)) : null
    };
}

function sendÆndring(req, nr) {
    publishConfigChange(req, 'settings');                 // alle skærme genlæser listen over delte baner
    publishGameStateChange(req, nr, 'assignment');
    publishGameStateChange(req, halvBNr(nr), 'reset');
}

// Halvdel B's gamle tilstand væk (fra sidste gang banen var delt)
async function rydHalvdelB(nr) {
    const b = await queryOne('SELECT id FROM courts WHERE court_number = ?', [halvBNr(nr)]);
    if (!b) return;
    await query('DELETE FROM game_states WHERE court_id = ?', [b.id]);
    await query('DELETE FROM last_finished_matches WHERE court_id = ?', [b.id]);
    try { await query('DELETE FROM frigivne_kampe WHERE court_id = ?', [b.id]); } catch (e) { /* før migration 051 */ }
    await query('UPDATE courts SET is_active = FALSE, is_doubles = FALSE WHERE id = ?', [b.id]);
    // En turneringskamp sat i kø til halvdel B ("Næste på bane 3B") ville aldrig
    // starte, når banen er hel — den kommer tilbage blandt de ventende kampe
    try { await query("UPDATE tournament_matches SET naeste_bane = NULL WHERE naeste_bane = ? AND status = 'pending'", [halvBNr(nr)]); }
    catch (e) { if (e.code !== 'ER_BAD_FIELD_ERROR' && e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    const { invalidateCourtTokens } = require('../routes/matchSessionTokens');
    await invalidateCourtTokens(halvBNr(nr));
}

/**
 * Del banen i 3A/3B. Returnerer { status } eller { fejl, http }.
 */
async function delBane(nr, req) {
    const n = Number(nr);
    if (!Number.isInteger(n) || n < 1 || erHalvB(n)) return { fejl: 'Ugyldig bane', http: 400 };
    const c = await queryOne(`SELECT id, u9_delt, game_mode FROM courts WHERE court_number = ? AND ${fysiskSynligBane()}`, [n]);
    if (!c) return { fejl: 'Bane ikke fundet', http: 404 };
    if (!c.u9_delt) {
        // Halvdel B arver banens spilform (15/21)
        await query(
            `INSERT INTO courts (court_number, game_mode) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE game_mode = VALUES(game_mode)`, [halvBNr(n), c.game_mode || '15']);
        await rydHalvdelB(n);
        await query(
            'UPDATE courts SET u9_delt = TRUE, u9_delt_siden = NOW(), u9_hel_naar_faerdig = FALSE WHERE id = ?', [c.id]);
        // U9 spiller single, og tabletten har ingen "Skift til double" på en
        // halvbane — står 3A i double-tilstand uden en kamp i gang, slås den fra
        if (!await iBrug(n)) await query('UPDATE courts SET is_doubles = FALSE WHERE id = ?', [c.id]);
        sendÆndring(req, n);
    }
    return { status: await status(n) };
}

/**
 * Gør banen hel igen. Er en halvdel i brug, afvises det (409) — medmindre
 * naarFaerdig: så huskes ønsket, og banen gøres hel, når begge halvdele er
 * ledige (tjekHalvbaner). Returnerer { status } eller { fejl, http, code }.
 */
async function gorHel(nr, req, { naarFaerdig = false } = {}) {
    const n = Number(nr);
    if (!Number.isInteger(n) || n < 1 || erHalvB(n)) return { fejl: 'Ugyldig bane', http: 400 };
    const c = await queryOne(`SELECT id, u9_delt FROM courts WHERE court_number = ? AND ${fysiskSynligBane()}`, [n]);
    if (!c) return { fejl: 'Bane ikke fundet', http: 404 };
    if (!c.u9_delt) return { status: await status(n) };

    const a = await iBrug(n);
    const b = await iBrug(halvBNr(n));
    if (a || b) {
        if (naarFaerdig) {
            await query('UPDATE courts SET u9_hel_naar_faerdig = TRUE WHERE id = ?', [c.id]);
            publishConfigChange(req, 'settings');
            return { status: await status(n) };
        }
        const hvem = [a && `${banenavn(n, true)} (${a.grund}${a.navne ? ': ' + a.navne : ''})`,
            b && `${banenavn(halvBNr(n))} (${b.grund}${b.navne ? ': ' + b.navne : ''})`].filter(Boolean);
        return {
            fejl: `Der spilles stadig på ${hvem.join(' og ')}. Banen kan gøres hel, når ${hvem.length > 1 ? 'begge halvdele er ledige' : 'halvdelen er ledig'}.`,
            http: 409,
            code: 'halvbane_i_brug',
            status: await status(n)
        };
    }
    // Gør hel i ét atomart UPDATE, der kun går igennem, hvis 3B stadig er
    // ledig — så en kamp, der sættes på 3B lige nu (admin, turneringskø,
    // telefonen), ikke ender på en skjult bane. Ellers: prøv igen senere.
    const bRaekke = await queryOne('SELECT id FROM courts WHERE court_number = ?', [halvBNr(n)]);
    const r = await query(
        `UPDATE courts SET u9_delt = FALSE, u9_delt_siden = NULL, u9_hel_naar_faerdig = FALSE
          WHERE id = ? AND u9_delt = TRUE
            AND NOT EXISTS (SELECT 1 FROM game_states gs WHERE gs.court_id = ? AND gs.match_completed = FALSE
                  AND (gs.match_start_time IS NOT NULL OR gs.player1_score > 0 OR gs.player2_score > 0
                       OR gs.player1_games > 0 OR gs.player2_games > 0 OR gs.timer_seconds > 0))
            AND NOT EXISTS (SELECT 1 FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
                  WHERE g.court_number = ? AND g.status = 'active' AND tm.status = 'active')
            AND NOT EXISTS (SELECT 1 FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
                  WHERE m.court_number = ? AND m.status = 'active' AND t.status = 'active')`,
        [c.id, bRaekke ? bRaekke.id : 0, halvBNr(n), halvBNr(n)]);
    if (r && r.affectedRows === 0) {
        return { fejl: `Der er lige sat en kamp på ${banenavn(halvBNr(n))}. Prøv igen, når den er færdig.`, http: 409, code: 'halvbane_i_brug', status: await status(n) };
    }
    await rydHalvdelB(n);
    sendÆndring(req, n);
    return { status: await status(n) };
}

// Fortryd "Gør hel, når … er færdig"
async function fortrydHel(nr, req) {
    const n = Number(nr);
    if (!Number.isInteger(n) || n < 1 || erHalvB(n)) return { fejl: 'Ugyldig bane', http: 400 };
    await query('UPDATE courts SET u9_hel_naar_faerdig = FALSE WHERE court_number = ? AND u9_delt = TRUE', [Number(nr)]);
    publishConfigChange(req, 'settings');
    return { status: await status(Number(nr)) };
}

// Seneste tegn på brug af en delt bane: delt, en stilling ændret, en kamp ryddet,
// eller en holdkamp-/turneringskamp sat på eller færdigspillet på en af halvdelene
function sidstBrugtSql() {
    const halvdele = `(c.court_number, c.court_number + ${HALV_B})`;
    const nul = "TIMESTAMP('1970-01-01')";
    return `SELECT c.court_number, c.u9_hel_naar_faerdig,
                   GREATEST(
                     COALESCE(c.u9_delt_siden, ${nul}),
                     COALESCE((SELECT MAX(gs.updated_at) FROM game_states gs JOIN courts x ON x.id = gs.court_id
                                WHERE x.court_number IN ${halvdele}), ${nul}),
                     COALESCE((SELECT MAX(lf.cleared_at) FROM last_finished_matches lf JOIN courts x ON x.id = lf.court_id
                                WHERE x.court_number IN ${halvdele}), ${nul}),
                     COALESCE((SELECT MAX(GREATEST(COALESCE(g.started_at, ${nul}), COALESCE(g.finished_at, ${nul})))
                                 FROM team_match_games g WHERE g.court_number IN ${halvdele}), ${nul}),
                     COALESCE((SELECT MAX(GREATEST(COALESCE(m.started_at, ${nul}), COALESCE(m.finished_at, ${nul})))
                                 FROM tournament_matches m WHERE m.court_number IN ${halvdele}), ${nul})
                   ) < NOW() - INTERVAL ${U9_NULSTIL_EFTER_MIN} MINUTE AS gammel
              FROM courts c
             WHERE c.u9_delt = TRUE`;
}

/**
 * Hvert minut (scheduler.js): delte baner, der skal være hele igen. Returnerer
 * de baner, der blev gjort hele.
 */
async function tjekHalvbaner(req) {
    let baner;
    try {
        baner = await query(sidstBrugtSql());
    } catch (e) {
        if (e.code === 'ER_BAD_FIELD_ERROR') return [];   // før migration 061
        throw e;
    }
    const hele = [];
    for (const r of baner) {
        if (!r.u9_hel_naar_faerdig && !Number(r.gammel)) continue;
        const svar = await gorHel(r.court_number, req);
        if (!svar.fejl) {
            hele.push(Number(r.court_number));
            console.log(`✓ Bane ${r.court_number} er hel igen (${r.u9_hel_naar_faerdig ? 'admin bad om det' : `${U9_NULSTIL_EFTER_MIN} min uden U9-kampe`})`);
        }
    }
    return hele;
}

/**
 * En double på en halvbane? Kun det kan systemet se (det ved ikke, hvad en
 * U9-kamp er). Returnerer { error, code } til et 409-svar — eller null.
 * Admin kan bekræfte med tilladDoubleHalvbane: true.
 */
async function doubleHalvbaneAfvist(courtNumber, erDouble, tilladt) {
    if (!erDouble || tilladt === true || courtNumber == null) return null;
    if (!await erHalvbane(courtNumber)) return null;
    return {
        error: `Bane ${banenavn(courtNumber, true)} er en U9-halvbane, og det her er en double. Vælg en anden bane, eller gør banen hel igen.`,
        code: 'halvbane_double'
    };
}

module.exports = {
    U9_NULSTIL_EFTER_MIN, delteBaner, helNaarFaerdigBaner, erHalvbane, iBrug, status, delBane, gorHel, fortrydHel,
    tjekHalvbaner, sidstBrugtSql, doubleHalvbaneAfvist
};
