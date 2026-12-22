const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { synligBane } = require('../config/baner');
const { authMiddleware, requireWriteAuthInClubMode } = require('../middleware/auth');
const { requirePage } = require('../middleware/pagePermission');
const { kunEgenBane } = require('../middleware/qrSession');
const { varighedTekst } = require('../config/matchTiming');
const { historikFelterFejl, klientId, alderSek } = require('../config/historikFelter');
const { rettetRaekke } = require('../config/historikRettelse');
const eksport = require('../config/historikEksport');
const { KILDER, seddelFraBane, rensSeddel, gemSeddel } = require('../config/dommerseddel');
const { beregnBaneforbrug, tolkPeriode, varighedMin } = require('../config/baneforbrug');

// Én kamps id i URL'en (ikke "all")
const kampId = (v) => (/^\d{1,10}$/.test(String(v)) ? Number(v) : null);

// GET /api/match-history/all - hele kamphistorikken side for side. Kun admin
// (siden Kamphistorik, nr. 88) — før uden login.
// NOTE: This route must come BEFORE /:courtId to avoid matching "all" as a courtId
router.get('/all', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        // Validate and sanitize limit/offset to prevent SQL injection via interpolation
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 30, 1), 1000); // 1-1000
        const offset = Math.max(parseInt(req.query.offset) || 0, 0); // 0+

        // Verify they are valid integers (not NaN)
        if (!Number.isInteger(limit) || !Number.isInteger(offset)) {
            return res.status(400).json({ error: 'Ugyldige limit/offset parametre' });
        }

        // Use string interpolation for LIMIT/OFFSET as MySQL doesn't support placeholders for these
        const history = await query(
            // court_number er banens nummer (103 = 3B); court_id er kun den interne id
            `SELECT mh.id, c.court_number, mh.winner_name, mh.loser_name,
                    mh.games_won, mh.duration, mh.set_scores, mh.match_date
             FROM match_history mh JOIN courts c ON c.id = mh.court_id
             ORDER BY mh.match_date DESC
             LIMIT ${limit} OFFSET ${offset}`
        );

        res.json(history);
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/export.csv - hele kamphistorikken som CSV til Excel
// (nr. 48). Samme adgang som historikken; hentes i bidder (config/historikEksport.js).
// Skal stå før /:courtId.
router.get('/export.csv', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        await eksport.skrivCsv(res, eksport.filnavn('kamphistorik'), eksport.ENKELT_HOVED,
            (efter, antal) => query(
                `SELECT mh.id, mh.winner_name, mh.loser_name, mh.games_won, mh.duration,
                        mh.set_scores, mh.match_date, c.court_number
                 FROM match_history mh LEFT JOIN courts c ON c.id = mh.court_id
                 ${efter === null ? '' : 'WHERE mh.id < ?'}
                 ORDER BY mh.id DESC LIMIT ${Number(antal)}`,
                efter === null ? [] : [efter]),
            eksport.enkeltRaekke);
    } catch (error) {
        if (res.headersSent) { console.error('Eksport af kamphistorik fejlede:', error.message); return res.destroy(); }
        next(error);
    }
});

// GET /api/match-history/baneforbrug?fra=&til= - baner i brug pr. ugedag og time
// (config/baneforbrug.js). Kun tal, ingen navne. Skal stå før /:courtId.
router.get('/baneforbrug', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const p = tolkPeriode(req.query);
        if (p.error) return res.status(400).json({ error: p.error });
        // Et døgn ekstra i hver ende: databasen regner i UTC, perioden er danske datoer
        const historik = await query(
            `SELECT c.court_number AS bane, mh.match_date AS til, mh.duration
               FROM match_history mh JOIN courts c ON c.id = mh.court_id
              WHERE mh.match_date >= DATE_SUB(?, INTERVAL 1 DAY) AND mh.match_date < DATE_ADD(?, INTERVAL 2 DAY) AND mh.games_won <> 'W.O.'`, [p.fra, p.til]);
        const turnering = await query(
            `SELECT m.court_number AS bane, m.started_at AS fra, m.finished_at AS til
               FROM tournament_matches m
              WHERE m.status = 'finished' AND m.court_number IS NOT NULL AND m.started_at IS NOT NULL AND COALESCE(m.set_scores, '') <> 'W.O.'
                AND m.finished_at >= DATE_SUB(?, INTERVAL 1 DAY) AND m.finished_at < DATE_ADD(?, INTERVAL 2 DAY)`, [p.fra, p.til]);
        const ms = (d) => new Date(d).getTime();
        res.json(beregnBaneforbrug([
            ...historik.map((h) => ({ bane: h.bane, til: ms(h.til), fra: ms(h.til) - varighedMin(h.duration) * 60000 })),
            ...turnering.map((t) => ({ bane: t.bane, fra: ms(t.fra), til: ms(t.til) }))
        ], p.fra, p.til));
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/sedler — hvilke kampe har en dommerseddel:
// { enkelt: [id, ...], holdkamp: [...], turnering: [...] }. Kun klubbens admin med
// adgang til Kamphistorik; sedlerne kommer aldrig med i de åbne lister. Før /:courtId.
router.get('/sedler', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const ud = { enkelt: [], holdkamp: [], turnering: [] };
        for (const r of await query('SELECT history_id, holdkamp_id, turnering_id FROM dommersedler')) {
            for (const [kilde, kol] of Object.entries(KILDER)) if (r[kol] != null) ud[kilde].push(r[kol]);
        }
        res.json(ud);
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/seddel/:kilde/:id — én kamps dommerseddel
const SEDDEL_HOVED = {
    enkelt: `SELECT c.court_number AS bane, k.match_date AS slut, k.duration AS varighed, k.set_scores, NULL AS kamp, NULL AS staevne
               FROM match_history k JOIN courts c ON c.id = k.court_id WHERE k.id = ?`,
    holdkamp: `SELECT k.court_number AS bane, k.started_at AS start, k.finished_at AS slut, k.set_scores, k.category AS kamp,
                      CONCAT(t.team1_name, ' – ', t.team2_name) AS staevne
                 FROM team_match_games k JOIN team_matches t ON t.id = k.team_match_id WHERE k.id = ? AND k.status = 'finished'`,
    turnering: `SELECT k.court_number AS bane, k.started_at AS start, k.finished_at AS slut, k.set_scores, k.label AS kamp, t.name AS staevne
                  FROM tournament_matches k JOIN tournaments t ON t.id = k.tournament_id WHERE k.id = ? AND k.status = 'finished'`
};
router.get('/seddel/:kilde/:id', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const { kilde } = req.params;
        const id = kampId(req.params.id);
        if (!Object.prototype.hasOwnProperty.call(KILDER, kilde) || id === null) return res.status(400).json({ error: 'Ugyldig kamp' });
        const kamp = await queryOne(SEDDEL_HOVED[kilde], [id]);
        const r = kamp && await queryOne(`SELECT data FROM dommersedler WHERE ${KILDER[kilde]} = ?`, [id]);
        if (!r) return res.status(404).json({ error: 'Der er ingen dommerseddel for kampen' });
        res.json({ ...kamp, varighed: kamp.varighed || varighedTekst(kamp.start, kamp.slut), seddel: JSON.parse(r.data) });
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/seneste-slut - hvornår den seneste kamp sluttede på hver
// bane den seneste uge: { "7": "2026-12-17T17:42:00.000Z" }. Til Oversigt i admin
// ("Seneste kamp slut kl. 18.42" på de ledige baner) i ét kald i stedet for ét pr.
// bane. Kun tidspunkter, så alle klubbens admins må se det. Skal stå før /:courtId.
router.get('/seneste-slut', authMiddleware, async (req, res, next) => {
    try {
        const raekker = [
            ...await query(
                `SELECT c.court_number AS bane, MAX(mh.match_date) AS slut
                   FROM match_history mh JOIN courts c ON c.id = mh.court_id
                  WHERE mh.match_date > NOW() - INTERVAL 7 DAY GROUP BY c.court_number`),
            ...await query(
                `SELECT court_number AS bane, MAX(finished_at) AS slut FROM tournament_matches
                  WHERE status = 'finished' AND court_number IS NOT NULL
                    AND finished_at > NOW() - INTERVAL 7 DAY GROUP BY court_number`),
            ...await query(
                `SELECT court_number AS bane, MAX(finished_at) AS slut FROM team_match_games
                  WHERE status = 'finished' AND court_number IS NOT NULL
                    AND finished_at > NOW() - INTERVAL 7 DAY GROUP BY court_number`)
        ];
        const ud = {};
        for (const { bane, slut } of raekker) {
            const t = new Date(slut);
            if (!ud[bane] || t > new Date(ud[bane])) ud[bane] = t.toISOString();
        }
        res.json(ud);
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/:courtId/latest - Newest match on court across all sources (admin)
// match_history rummer kun ad-hoc kampe og holdkampe (turneringskampe gemmes ikke
// dér for at undgaa duplikater i Historik-fanen). Saa for at "Seneste kamp"-knappen
// paa admin-baneoversigten kan vise den faktisk-nyeste kamp, queryer vi alle tre
// kilder og vaelger den nyeste paa finished_at / match_date.
router.get('/:courtId/latest', authMiddleware, async (req, res, next) => {
    try {
        const courtNumber = parseInt(req.params.courtId, 10);
        if (!Number.isInteger(courtNumber)) {
            return res.status(400).json({ error: 'Ugyldig courtId' });
        }

        const court = await queryOne('SELECT id FROM courts WHERE court_number = ?', [courtNumber]);
        if (!court) {
            return res.json(null);
        }

        const histMatch = await queryOne(
            `SELECT id, winner_name, loser_name, games_won, duration, set_scores, match_date
             FROM match_history
             WHERE court_id = ?
             ORDER BY match_date DESC LIMIT 1`,
            [court.id]
        );

        const tournMatch = await queryOne(
            `SELECT tm.id, tm.doubles, tm.label,
                    tm.side1_player1, tm.side1_player2,
                    tm.side2_player1, tm.side2_player2,
                    tm.winner_team, tm.set_scores, tm.finished_at, tm.started_at,
                    t.name AS tournament_name
             FROM tournament_matches tm
             LEFT JOIN tournaments t ON t.id = tm.tournament_id
             WHERE tm.court_number = ? AND tm.status = 'finished' AND tm.finished_at IS NOT NULL
             ORDER BY tm.finished_at DESC LIMIT 1`,
            [courtNumber]
        );

        const teamGame = await queryOne(
            `SELECT tmg.id, tmg.category,
                    tmg.team1_player1, tmg.team1_player2,
                    tmg.team2_player1, tmg.team2_player2,
                    tmg.winner_team, tmg.set_scores, tmg.finished_at, tmg.started_at,
                    tm.team1_name, tm.team2_name
             FROM team_match_games tmg
             LEFT JOIN team_matches tm ON tm.id = tmg.team_match_id
             WHERE tmg.court_number = ? AND tmg.status = 'finished' AND tmg.finished_at IS NOT NULL
             ORDER BY tmg.finished_at DESC LIMIT 1`,
            [courtNumber]
        );

        const candidates = [];
        if (histMatch) {
            candidates.push({ source: 'history', ts: histMatch.match_date, row: histMatch });
        }
        if (tournMatch) {
            candidates.push({ source: 'tournament', ts: tournMatch.finished_at, row: tournMatch });
        }
        if (teamGame) {
            candidates.push({ source: 'team', ts: teamGame.finished_at, row: teamGame });
        }

        if (!candidates.length) {
            return res.json(null);
        }

        candidates.sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());
        const winner = candidates[0];

        // Sammensaet "Jens & Bo" (doubles) eller "Jens" (singles) i samme format som
        // court-script bruger til winner/loser-navne, saa parseHistorySetScores
        // kan matche navne mod set_scores-strengen.
        const pair = (a, b) => (a && b) ? `${a} & ${b}` : (a || b || '');

        const countSets = (raw, winnerName) => {
            if (!raw || raw === 'W.O.') return { w: 0, l: 0 };
            const sets = String(raw).split(',').map(s => s.trim()).filter(Boolean);
            let w = 0, l = 0;
            for (const s of sets) {
                const m = s.match(/^(.*?)\s+(\d+)\s*-\s*(\d+)\s+(.*?)$/);
                if (!m) continue;
                const leftName = m[1].trim();
                const leftScore = parseInt(m[2], 10);
                const rightScore = parseInt(m[3], 10);
                const leftWon = leftScore > rightScore;
                const leftIsWinner = winnerName && leftName === winnerName;
                if (leftIsWinner ? leftWon : !leftWon) w++;
                else l++;
            }
            return { w, l };
        };

        let payload;
        if (winner.source === 'history') {
            const r = winner.row;
            payload = {
                source: 'history',
                id: r.id,
                winner_name: r.winner_name,
                loser_name: r.loser_name,
                games_won: r.games_won,
                duration: r.duration,
                set_scores: r.set_scores,
                match_date: r.match_date
            };
        } else if (winner.source === 'tournament') {
            const r = winner.row;
            const side1 = pair(r.side1_player1, r.side1_player2);
            const side2 = pair(r.side2_player1, r.side2_player2);
            const winnerName = r.winner_team === 1 ? side1 : side2;
            const loserName = r.winner_team === 1 ? side2 : side1;
            const setsCount = countSets(r.set_scores, winnerName);
            payload = {
                source: 'tournament',
                id: r.id,
                winner_name: winnerName,
                loser_name: loserName,
                games_won: `${setsCount.w}-${setsCount.l}`,
                duration: varighedTekst(r.started_at, r.finished_at),
                set_scores: r.set_scores,
                match_date: r.finished_at,
                winner_team: r.winner_team,
                tournament_name: r.tournament_name,
                label: r.label
            };
        } else {
            const r = winner.row;
            const side1 = pair(r.team1_player1, r.team1_player2);
            const side2 = pair(r.team2_player1, r.team2_player2);
            const winnerName = r.winner_team === 1 ? side1 : side2;
            const loserName = r.winner_team === 1 ? side2 : side1;
            const setsCount = countSets(r.set_scores, winnerName);
            payload = {
                source: 'team',
                id: r.id,
                winner_name: winnerName,
                loser_name: loserName,
                games_won: `${setsCount.w}-${setsCount.l}`,
                duration: varighedTekst(r.started_at, r.finished_at),
                set_scores: r.set_scores,
                match_date: r.finished_at,
                winner_team: r.winner_team,
                team1_name: r.team1_name,
                team2_name: r.team2_name,
                category: r.category
            };
        }

        res.json(payload);
    } catch (error) {
        next(error);
    }
});

// GET /api/match-history/:courtId - Get history for specific court. Kræver login som
// resten af historikken: den gav før alle op til 1000 kampe pr. bane med navne
// courtId i URL'en er court_number — vi mapper til court.id (DB primary key),
// da match_history.court_id altid lagrer den interne id (sat ved POST).
router.get('/:courtId', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const { courtId } = req.params;

        // Validate and sanitize limit to prevent SQL injection via interpolation
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 1000); // 1-1000

        // Verify it's a valid integer (not NaN)
        if (!Number.isInteger(limit)) {
            return res.status(400).json({ error: 'Ugyldig limit parameter' });
        }

        const court = await queryOne('SELECT id FROM courts WHERE court_number = ?', [courtId]);
        if (!court) {
            // Bane findes ikke — returner tomt array i stedet for 404,
            // saa frontend kan vise "ingen kampe" uden at fejl-haandtere.
            return res.json([]);
        }

        // Use string interpolation for LIMIT as MySQL doesn't support placeholders for it
        const history = await query(
            `SELECT id, winner_name, loser_name, games_won, duration, set_scores, match_date
             FROM match_history
             WHERE court_id = ?
             ORDER BY match_date DESC
             LIMIT ${limit}`,
            [court.id]
        );

        res.json(history);
    } catch (error) {
        next(error);
    }
});

// POST /api/match-history - gem et kampresultat (tælleren, når en kamp er afgjort).
// Kræver et adgangslink i club-mode som de øvrige skrivninger: før kunne alle på
// internettet skrive falske resultater ind i en klubs kamphistorik. En QR-tæller
// må kun gemme resultater for sin egen bane.
router.post('/', requireWriteAuthInClubMode, kunEgenBane((req) => req.body && req.body.courtId), async (req, res, next) => {
    try {
        const { courtId, winnerName, loserName, gamesWon, duration, setScores } = req.body;

        // Validate input
        if (!courtId || !winnerName || !loserName || !gamesWon || !duration) {
            return res.status(400).json({ error: 'Alle felter er påkrævet' });
        }
        // Kun de formater, tabletten sender — felterne vises i admin (nr. 61)
        const feltFejl = historikFelterFejl({ gamesWon, duration });
        if (feltFejl) return res.status(400).json({ error: feltFejl });

        // Get court by court_number to get actual database id
        const court = await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [courtId]);

        if (!court) {
            return res.status(400).json({ error: 'Bane ikke fundet' });
        }

        // Insert match result using actual court id
        // Tabletten prøver igen, til den får svar: samme kamp-id giver kun én række.
        // En kamp, der har ventet på nettet, får den tid, den sluttede
        const id = klientId(req.body.klientId);
        const alder = alderSek(req.body.alderSek);
        let result;
        try {
            result = await query(
                `INSERT INTO match_history (court_id, winner_name, loser_name, games_won, duration, set_scores, klient_id, match_date)
                 VALUES (?, ?, ?, ?, ?, ?, ?, NOW() - INTERVAL ${alder} SECOND)`,
                [court.id, winnerName, loserName, gamesWon, duration, setScores || null, id]
            );
        } catch (e) {
            if (!id || e.code !== 'ER_DUP_ENTRY') throw e;
            const findes = await queryOne('SELECT id FROM match_history WHERE klient_id = ?', [id]);
            return res.json({ success: true, id: findes ? findes.id : null, uaendret: true });
        }

        // Husk rækken på banens kamp, så "Ret resultat" opdaterer den i stedet for
        // at lave en dublet (se POST /api/game-states/:courtId/result), og så en
        // fortrudt matchbold kan slette den igen (PUT /api/game-states/:courtId).
        // Kræver ikke match_completed: tælleren sender resultatet samtidig med
        // gemningen af "kamp afgjort", og nåede resultatet frem først, blev
        // koblingen aldrig sat. En forsinket kamp kobles kun, hvis det er den, der
        // står afgjort på banen — ellers fik den næste kamp dens række, og en
        // fortrudt matchbold slettede den forkerte.
        try {
            await query(
                `UPDATE game_states SET result_history_id = ? WHERE court_id = ? AND match_start_time IS NOT NULL
                 ${alder > 30 ? `AND match_completed AND result_history_id IS NULL
                    AND (LEFT(?, CHAR_LENGTH(player1_name)) = player1_name OR LEFT(?, CHAR_LENGTH(player2_name)) = player2_name)` : ''}`,
                alder > 30 ? [result.insertId, court.id, winnerName, winnerName] : [result.insertId, court.id]
            );
        } catch (e) { /* kolonnen findes først efter migration 029 */ }

        // Dommersedlen: banens log, når rækken er dens kamp — ellers tablettens egen
        // (banen er ryddet, mens resultatet ventede på nettet)
        const gs = await queryOne('SELECT * FROM game_states WHERE court_id = ? AND result_history_id = ? AND match_completed', [court.id, result.insertId]);
        const b = gs && await queryOne('SELECT is_doubles, game_mode FROM courts WHERE id = ?', [court.id]);
        await gemSeddel('enkelt', result.insertId,
            (gs && seddelFraBane(gs, { erDouble: !!b.is_doubles, gameMode: b.game_mode })) || rensSeddel(req.body.seddel));

        res.json({
            success: true,
            id: result.insertId
        });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/match-history/all - Delete all match history (protected - requires authentication)
router.delete('/all', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        await query('DELETE FROM match_history');

        res.json({
            success: true,
            message: 'Alt kamphistorik er blevet slettet'
        });
    } catch (error) {
        next(error);
    }
});

// PUT /api/match-history/:id - ret én kamp: navne, sætcifre, vinder, walkover
// (nr. 48). Reglerne er tællerens (config/historikRettelse.js → kampResultat.js).
router.put('/:id', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const id = kampId(req.params.id);
        if (id === null) return res.status(400).json({ error: 'Ugyldigt kamp-id' });
        const r = rettetRaekke(req.body);
        if (r.error) return res.status(422).json({ error: r.error });
        const f = r.felter;
        const svar = await query(
            'UPDATE match_history SET winner_name = ?, loser_name = ?, games_won = ?, set_scores = ? WHERE id = ?',
            [f.winner_name, f.loser_name, f.games_won, f.set_scores, id]
        );
        if (!svar.affectedRows) return res.status(404).json({ error: 'Kampen findes ikke længere' });
        const kamp = await queryOne(
            'SELECT id, court_id, winner_name, loser_name, games_won, duration, set_scores, match_date FROM match_history WHERE id = ?',
            [id]
        );
        res.json({ success: true, match: kamp });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/match-history/:id - slet én kamp (nr. 48). Efter /all, så "all"
// aldrig opfattes som et id.
router.delete('/:id', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const id = kampId(req.params.id);
        if (id === null) return res.status(400).json({ error: 'Ugyldigt kamp-id' });
        const svar = await query('DELETE FROM match_history WHERE id = ?', [id]);
        if (!svar.affectedRows) return res.status(404).json({ error: 'Kampen findes ikke længere' });
        // Banens kobling til rækken ("Ret resultat" på banen laver så en ny)
        try { await query('UPDATE game_states SET result_history_id = NULL WHERE result_history_id = ?', [id]); }
        catch (e) { /* kolonnen findes først efter migration 029 */ }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
