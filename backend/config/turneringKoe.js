// Næste kamp i kø pr. bane (turneringens kontrolcenter, migration 059).
//
// Ved bordet sættes næste kamp i kø på en bane, mens kampen der stadig spilles.
// Når banens kamp er færdig og banen ryddes — tabletten "Start næste kamp",
// admin "Frigiv banen", admins manuelle resultat for kampen på banen eller den
// automatiske rydning 5 min efter kampslut — kommer kampen i køen på banen:
// den sættes i gang, og navnene skrives på banen, så tablet og TV står klar,
// når spillerne går ind på banen.
//
// Kun når banen er ledig: ingen turnerings- eller holdkampskamp i gang på den
// og ingen talt kamp. En kamp, admin afbryder ("Nulstil bane" midt i en kamp),
// sætter ikke køen i gang — kalderen kalder kun her, når banens kamp er færdig.

const { query, queryOne } = require('./database');
const { glemFrigivetKamp } = require('./frigivneKampe');
const { publishGameStateChange } = require('../events/gameStateEvents');

/** Ren regel: er banens stilling (game_states-rækken eller null) ledig? */
function stillingLedig(gs) {
    if (!gs) return true;
    if (gs.match_completed || gs.match_start_time) return false;
    return !gs.player1_score && !gs.player2_score && !gs.player1_games && !gs.player2_games
        && !gs.timer_seconds;
}

// Kampen i kø til banen (kun en ventende kamp i en aktiv turnering)
function kampIKoe(courtNumber) {
    return queryOne(
        `SELECT m.id, m.tournament_id, m.doubles, m.label,
                m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2
           FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
          WHERE t.status = 'active' AND m.naeste_bane = ? AND m.status = 'pending'
          ORDER BY m.id LIMIT 1`,
        [courtNumber]
    );
}

/**
 * Sæt banens kamp i kø på banen, hvis banen er ledig. Returnerer kampens id
 * eller null. Fejler aldrig kalderen (en fejl logges) — rydningen er sket.
 */
async function saetNaesteKampPaa(courtNumber, req) {
    try {
        const bane = Number(courtNumber);
        if (!Number.isFinite(bane)) return null;
        const m = await kampIKoe(bane);
        if (!m) return null;

        const court = await queryOne('SELECT id FROM courts WHERE court_number = ?', [bane]);
        if (!court) return null;
        const gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
        if (!stillingLedig(gs)) return null;
        const optaget = await queryOne(
            `SELECT m.id FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
              WHERE t.status = 'active' AND m.court_number = ? AND m.status = 'active' LIMIT 1`, [bane]);
        if (optaget) return null;
        try {
            const delkamp = await queryOne(
                `SELECT g.id FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
                  WHERE g.court_number = ? AND g.status = 'active' AND tm.status = 'active' LIMIT 1`, [bane]);
            if (delkamp) return null;
        } catch (e) { /* holdkamp-tabellerne mangler — ingen holdkamp */ }

        // Kun hvis kampen stadig står i kø (to rydninger på én gang tager den ikke to gange)
        const r = await query(
            `UPDATE tournament_matches
                SET status = 'active', court_number = ?, started_at = CURRENT_TIMESTAMP, naeste_bane = NULL
              WHERE id = ? AND status = 'pending' AND naeste_bane = ?`,
            [bane, m.id, bane]
        );
        if (!r || !r.affectedRows) return null;

        // Navnene på banen, som når admin sætter kampen på (tildelTurneringskampBane)
        await query('DELETE FROM game_states WHERE court_id = ?', [court.id]);
        await glemFrigivetKamp(court.id);
        await query(
            `INSERT INTO game_states (court_id, player1_name, player1_name2, player2_name, player2_name2)
             VALUES (?, ?, ?, ?, ?)`,
            [court.id, m.side1_player1 || 'Spiller 1', m.side1_player2 || 'Makker 1',
             m.side2_player1 || 'Spiller 2', m.side2_player2 || 'Makker 2']
        );
        await query('UPDATE courts SET is_active = TRUE, is_doubles = ? WHERE id = ?', [!!m.doubles, court.id]);
        await query('DELETE FROM last_finished_matches WHERE court_id = ?', [court.id]);
        try {
            const { invalidateCourtTokens } = require('../routes/matchSessionTokens');
            await invalidateCourtTokens(bane);
        } catch (e) { console.error('QR-token oprydning fejlede:', e.message); }
        try {
            await query('DELETE FROM planner_court_assignments WHERE court_number = ?', [bane]);
        } catch (e) { /* tabellen findes først efter migration 027 */ }

        publishGameStateChange(req, bane, 'assignment');
        console.log(`✓ Bane ${bane}: næste kamp i kø (#${m.id}) sat på`);
        return m.id;
    } catch (e) {
        console.error(`Næste kamp i kø på bane ${courtNumber} fejlede:`, e.message);
        return null;
    }
}

module.exports = { saetNaesteKampPaa, stillingLedig, kampIKoe };
