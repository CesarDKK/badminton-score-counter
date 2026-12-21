const express = require('express');
const router = express.Router();
const { query } = require('../config/database');
const LogoMatch = require('../config/logoMatch');
const { requireWriteAuthInClubMode } = require('../middleware/auth');
const { erQrSession } = require('../middleware/qrSession');

// Har kaldet klubbens login eller et fast adgangslink? Svarer aldrig selv.
const medAdgang = (req) => new Promise((klar) => {
    const nej = { status: () => ({ json: () => klar(false) }) };
    requireWriteAuthInClubMode(req, nej, (fejl) => klar(!fejl && !erQrSession(req.user)));
});

// Navnene, alle alligevel kan se nu: på banerne, i holdkampe og i stævner i gang
async function navneNu() {
    const [baner, holdkampe, kampe] = await Promise.all([
        query('SELECT player1_name AS a, player1_name2 AS b, player2_name AS c, player2_name2 AS d FROM game_states'),
        query(`SELECT g.team1_player1 AS a, g.team1_player2 AS b, g.team2_player1 AS c, g.team2_player2 AS d
                 FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id WHERE tm.status = 'active'`),
        query(`SELECT m.side1_player1 AS a, m.side1_player2 AS b, m.side2_player1 AS c, m.side2_player2 AS d
                 FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id WHERE t.status = 'active'`)
    ]);
    return new Set([...baner, ...holdkampe, ...kampe].flatMap(r => [r.a, r.b, r.c, r.d]).filter(Boolean).map(LogoMatch.normalizeName));
}

// GET /api/player-clubs — navn->klub fra de importerede turneringer, til klublogoet
// ud for navnet på TV, oversigt og tablet. Med login eller adgangslink: alle.
// Uden (oversigten er åben for alle): kun dem, der spiller nu — før kunne enhver
// hente navn og klub på alle spillere fra alle importerede turneringer.
router.get('/', async (req, res, next) => {
    try {
        const raekker = await query('SELECT player_name AS name, club FROM tournament_player_clubs');
        const byName = new Map();
        for (const r of raekker) if (r.name && r.club) byName.set(r.name, r.club);
        let ud = [...byName.entries()];
        if (ud.length && !await medAdgang(req)) {
            const nu = await navneNu();
            ud = ud.filter(([navn]) => nu.has(LogoMatch.normalizeName(navn)));
        }
        res.json(ud.map(([name, club]) => ({ name, club })));
    } catch (error) { next(error); }
});

module.exports = router;
