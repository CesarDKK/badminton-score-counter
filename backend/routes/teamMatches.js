const express = require('express');
const { doubleHalvbaneAfvist } = require('../config/halvbaner');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { authMiddleware, requireWriteAuthInClubMode } = require('../middleware/auth');
const { requirePage } = require('../middleware/pagePermission');
const { dommerLimiter } = require('../middleware/rateLimiter');
const { erQrSession, baneFraDestination } = require('../middleware/qrSession');
const { currentTenant } = require('../config/tenantPools');
const { banensStartTid } = require('../config/matchTiming');
const { publishGameStateChange, publishHoldkampChange } = require('../events/gameStateEvents');
const { invalidateCourtTokens } = require('./matchSessionTokens');
const { rydAfsluttetBane, rydBanerForSlettedeKampe } = require('../config/banerydning');
const holdkampFormater = require('../config/holdkampFormater');
const { KLADDE_MULIG } = require('../config/bpResultat'); // kun om koden er sat — aldrig koden selv
const { historikSide } = require('../config/historikSide');
const { banenErIGang, delkampAendringAfvist, forkertDelkamp, qrDelkampAfvist, sammeBane } = require('../config/delkampRegler');
const turneringEnhed = require('../config/turneringEnhed'); // hvem er en tablet, og hvilken bane er dens
const baneTildeling = require('../config/baneTildeling');
const papirkurv = require('../config/papirkurv');
const { erDemo } = require('../config/demo');

// Banens stilling (point, sæt, ur) — til "er banen i gang?" i banenErIGang
function banensStilling(courtNumber) {
    return queryOne(
        `SELECT gs.player1_score, gs.player2_score,
                gs.player1_games, gs.player2_games, gs.timer_seconds, gs.match_completed
         FROM courts c
         JOIN game_states gs ON c.id = gs.court_id
         WHERE c.court_number = ?`,
        [courtNumber]
    );
}

// Efter enhver vellykket ændring (opret, golden set, logoer, delkamp, afslut,
// slet) får oversigten og admin et 'holdkamp'-event og henter holdkampene igen.
// De bane-bundne 'assignment'-events nedenfor når kun de berørte baner — en
// ny holdkamp eller et resultat uden bane gav før intet event.
router.use((req, res, next) => {
    if (req.method !== 'GET') {
        res.on('finish', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) publishHoldkampChange(req);
        });
    }
    next();
});

/**
 * Opretter en holdkamp med dens delkampe.
 *
 * Ligger som funktion og ikke kun i ruten, fordi den automatiske hentning af
 * holdsedler (importHoldkamp.js) opretter holdkampe uden om HTTP-laget. Begge
 * veje skal have samme regler — herunder at der ikke maa koere en turnering
 * samtidig.
 *
 * Kaster en fejl med .status = 409 hvis en turnering blokerer.
 *
 * Alt sker i én transaktion (nr. 81): fejler en delkamp, findes holdkampen
 * ikke halvt. `efter(tx, teamMatchId)` køres i samme transaktion — holdkamp-
 * køen markerer sin kamp som oprettet der.
 *
 * sourceMatchId (nr. 45): kampens id på badmintonplayer.dk, når holdkampen
 * kommer fra en import eller køen. Der kan kun være én AKTIV holdkamp pr. kilde
 * (aktiv_kilde_id er unik, migration 045, og nulstilles, når holdkampen
 * afsluttes) — et dobbeltklik på "Opret Holdkamp" eller import + kø gav før to.
 * Findes den allerede, kastes 409 med .code = 'holdkamp_findes' og .teamMatchId.
 *
 * ungdom (migration 054): ungdomsholdkamp — sendes ikke af sig selv på
 * livestream. Uden et valg: U9-formatet er altid ungdom, de andre formater
 * spilles også af seniorer, så de er det ikke.
 */
const KILDE_ID = /^[A-Za-z0-9_-]{1,40}$/;

function erUngdom(ungdom, format) {
    return typeof ungdom === 'boolean' ? ungdom : format === 'u9_3spillere';
}

function holdkampFindes(tm) {
    const err = new Error(`Holdkampen ${tm.team1_name} – ${tm.team2_name} er allerede oprettet fra samme kamp på badmintonplayer.dk.`);
    err.status = 409;
    err.code = 'holdkamp_findes';
    err.teamMatchId = tm.id;
    return err;
}

async function opretHoldkamp({ format, team1Name, team2Name, games, team1LogoId, team2LogoId, sourceMatchId = null, ungdom }, efter = null) {
    const kilde = sourceMatchId === null || sourceMatchId === undefined || sourceMatchId === '' ? null : String(sourceMatchId);
    if (kilde !== null && !KILDE_ID.test(kilde)) {
        const err = new Error('Ugyldigt kamp-id');
        err.status = 400;
        throw err;
    }
    try {
        return await transaktion(async (tx) => {
            const activeTournament = await tx.queryOne(
                `SELECT id, name FROM tournaments WHERE status = 'active' LIMIT 1`
            );
            if (activeTournament) {
                const err = new Error(`Du har en aktiv turnering ("${activeTournament.name}"). Afslut eller slet den før du opretter en holdkamp.`);
                err.status = 409;
                throw err;
            }

            if (kilde !== null) {
                const findes = await tx.queryOne(
                    'SELECT id, team1_name, team2_name FROM team_matches WHERE aktiv_kilde_id = ?', [kilde]);
                if (findes) throw holdkampFindes(findes);
            }

            const result = await tx.query(
                `INSERT INTO team_matches (format, team1_name, team2_name, team1_logo_id, team2_logo_id, status, aktiv_kilde_id, ungdom)
                 VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
                [format, team1Name, team2Name, team1LogoId || null, team2LogoId || null, kilde, erUngdom(ungdom, format) ? 1 : 0]
            );
            const teamMatchId = result.insertId;

            for (let i = 0; i < games.length; i++) {
                const g = games[i];
                await tx.query(
                    `INSERT INTO team_match_games
                     (team_match_id, game_number, category, team1_player1, team1_player2, team2_player1, team2_player2)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [teamMatchId, i + 1, g.category,
                     g.team1Player1 || null, g.team1Player2 || null,
                     g.team2Player1 || null, g.team2Player2 || null]
                );
            }

            if (efter) await efter(tx, teamMatchId);
            return teamMatchId;
        });
    } catch (error) {
        // To samtidige kald: begge så ingen, den unikke nøgle afviste det andet
        if (kilde !== null && (error.errno === 1062 || error.code === 'ER_DUP_ENTRY')) {
            const findes = await queryOne(
                'SELECT id, team1_name, team2_name FROM team_matches WHERE aktiv_kilde_id = ?', [kilde]);
            throw holdkampFindes(findes || { id: null, team1_name: team1Name, team2_name: team2Name });
        }
        throw error;
    }
}

// GET /api/team-matches/export.csv - delkampene i alle afsluttede holdkampe som
// CSV til Excel (nr. 48), én række pr. delkamp. Samme adgang som historikken;
// hentes i bidder (config/historikEksport.js).
router.get('/export.csv', authMiddleware, requirePage('history'), async (req, res, next) => {
    const eksport = require('../config/historikEksport');
    try {
        await eksport.skrivCsv(res, eksport.filnavn('holdkampe'), eksport.HOLD_HOVED,
            (efter, antal) => query(
                `SELECT g.id, g.category, g.court_number, g.status, g.winner_team, g.set_scores,
                        g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2,
                        g.started_at, g.finished_at, tm.team1_name, tm.team2_name, tm.created_at
                 FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
                 WHERE tm.status = 'finished' ${efter === null ? '' : 'AND g.id < ?'}
                 ORDER BY g.id DESC LIMIT ${Number(antal)}`,
                efter === null ? [] : [efter]),
            eksport.holdRaekke);
    } catch (error) {
        if (res.headersSent) { console.error('Eksport af holdkampe fejlede:', error.message); return res.destroy(); }
        next(error);
    }
});

// GET /api/team-matches/history - afsluttede holdkampe med delkampe, nyeste først.
// Kun admin (siden Kamphistorik) og højst 200 pr. side (?limit=, ?offset=) —
// nr. 88: før uden login og uden loft. Oversigt og TV bruger /active og /by-court.
router.get('/history', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const { limit, offset } = historikSide(req.query);
        const teamMatches = await query(
            `SELECT id, format, team1_name, team2_name, status, created_at,
                    ${KLADDE_MULIG} AS bp_kladde
             FROM team_matches WHERE status = 'finished'
             ORDER BY created_at DESC
             LIMIT ${limit} OFFSET ${offset}`
        );

        // Alle delkampe på siden i én forespørgsel
        const ids = teamMatches.map(tm => tm.id);
        const games = ids.length ? await query(
            `SELECT id, team_match_id, game_number, category,
                    team1_player1, team1_player2, team2_player1, team2_player2,
                    court_number, status, winner_team, set_scores,
                    started_at, finished_at
             FROM team_match_games
             WHERE team_match_id IN (${ids.map(() => '?').join(', ')})
             ORDER BY team_match_id, game_number ASC`,
            ids
        ) : [];
        const result = teamMatches.map(tm => ({
            ...tm,
            games: games.filter(g => g.team_match_id === tm.id).map(({ team_match_id, ...g }) => g)
        }));

        res.json(result);
    } catch (error) {
        next(error);
    }
});

// GET /api/team-matches/active - Get active team match with all games (public)
router.get('/active', async (req, res, next) => {
    try {
        const teamMatch = await queryOne(
            `SELECT id, format, team1_name, team2_name, team1_logo_id, team2_logo_id, status, created_at
             FROM team_matches WHERE status = 'active' ORDER BY created_at DESC LIMIT 1`
        );

        if (!teamMatch) {
            return res.json(null);
        }

        const games = await query(
            `SELECT id, game_number, category,
                    team1_player1, team1_player2, team2_player1, team2_player2,
                    court_number, status, winner_team, set_scores
             FROM team_match_games
             WHERE team_match_id = ?
             ORDER BY game_number ASC`,
            [teamMatch.id]
        );

        res.json({ ...teamMatch, games });
    } catch (error) {
        next(error);
    }
});

// GET /api/team-matches/active-all - Alle aktive holdkampe med delkampe (public)
router.get('/active-all', async (req, res, next) => {
    try {
        const teamMatches = await query(
            `SELECT id, format, team1_name, team2_name, team1_logo_id, team2_logo_id, status, created_at, ungdom, dommer
             FROM team_matches WHERE status = 'active'
             ORDER BY created_at ASC`
        );

        const result = [];
        for (const tm of teamMatches) {
            // finished_at sendes med, så Oversigten kan skjule en færdigspillet
            // holdkamp 10 min efter sidste delkamp (se HK_FINISHED_DISPLAY_MS).
            const games = await query(
                `SELECT id, game_number, category,
                        team1_player1, team1_player2, team2_player1, team2_player2,
                        court_number, status, winner_team, set_scores, finished_at,
                        COALESCE(dommer, ?) AS dommer
                 FROM team_match_games
                 WHERE team_match_id = ?
                 ORDER BY game_number ASC`,
                [tm.dommer, tm.id]
            );
            result.push({ ...tm, games });
        }

        res.json(result);
    } catch (error) {
        next(error);
    }
});

// GET /api/team-matches/by-court/:courtId - Den aktive delkamp på en bane + dens holdkamp (public)
router.get('/by-court/:courtId', async (req, res, next) => {
    try {
        const courtNumber = parseInt(req.params.courtId, 10);
        if (!courtNumber) return res.json(null);

        const game = await queryOne(
            `SELECT g.id, g.team_match_id, g.game_number, g.category,
                    g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2,
                    g.court_number, g.status, g.winner_team, g.set_scores,
                    COALESCE(g.dommer, tm.dommer) AS dommer
             FROM team_match_games g
             JOIN team_matches tm ON tm.id = g.team_match_id
             WHERE g.court_number = ? AND g.status = 'active' AND tm.status = 'active'
             LIMIT 1`,
            [courtNumber]
        );
        if (!game) return res.json(null);

        const teamMatch = await queryOne(
            `SELECT id, format, team1_name, team2_name, team1_logo_id, team2_logo_id, status, created_at
             FROM team_matches WHERE id = ?`,
            [game.team_match_id]
        );
        if (!teamMatch) return res.json(null);

        res.json({ ...teamMatch, game });
    } catch (error) {
        next(error);
    }
});

// POST /api/team-matches - Create new team match (requires auth)
router.post('/', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const { format, team1Name, team2Name, games, team1LogoId, team2LogoId, sourceMatchId, ungdom } = req.body;

        if (!format || !team1Name || !team2Name || !games || !Array.isArray(games)) {
            return res.status(400).json({ error: 'Alle felter er påkrævet' });
        }
        // Formatet vises i admin og styrer reglerne — kun kendte formater
        // (inkl. 'imported' fra holdsedler, der ikke passer på et af dem)
        if (!holdkampFormater.kendtFormat(format)) {
            return res.status(400).json({ error: 'Ukendt holdkamp-format' });
        }

        if (ungdom !== undefined && typeof ungdom !== 'boolean') {
            return res.status(400).json({ error: 'Ugyldigt valg for ungdomsholdkamp' });
        }
        const teamMatchId = await opretHoldkamp({ format, team1Name, team2Name, games, team1LogoId, team2LogoId, sourceMatchId, ungdom });
        res.json({ success: true, id: teamMatchId });
    } catch (error) {
        if (error.status === 409) {
            return res.status(409).json({ error: error.message, ...(error.code ? { code: error.code, teamMatchId: error.teamMatchId } : {}) });
        }
        if (error.status === 400) return res.status(400).json({ error: error.message });
        next(error);
    }
});

// POST /api/team-matches/:id/golden-set — opret golden set (4 spillere / 4 piger, 6 kampe).
//
// § 7 stk. 1 e: ender holdkampen 3–3, spilles et golden set "med en ikke
// tidligere anvendt doublekonstellation af de spillere, som har deltaget i
// ungdomsholdkampen". Golden set spilles som et 3. sæt (ét sæt) og vinderen
// vinder holdkampen 4–3. Body: { team1Player1, team1Player2, team2Player1, team2Player2 }.
router.post('/:id/golden-set', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const tm = await queryOne('SELECT id, format, status FROM team_matches WHERE id = ?', [req.params.id]);
        if (!tm) return res.status(404).json({ error: 'Holdkamp ikke fundet' });
        if (tm.status !== 'active') return res.status(409).json({ error: 'Holdkampen er afsluttet' });
        tm.games = await query(
            `SELECT id, game_number, category, team1_player1, team1_player2, team2_player1, team2_player2,
                    status, winner_team
               FROM team_match_games WHERE team_match_id = ? ORDER BY game_number`,
            [tm.id]
        );

        const status = holdkampFormater.goldenSetStatus(tm);
        if (!status.muligt) return res.status(400).json({ error: 'Golden set findes kun i 4 spillere / 4 piger med 6 kampe' });
        if (status.findes) return res.status(409).json({ error: 'Der er allerede oprettet et golden set' });
        if (!status.kraeves) return res.status(409).json({ error: 'Golden set spilles først, når alle 6 kampe er færdige og stillingen er 3–3' });

        const b = req.body || {};
        const t = (v) => String(v || '').trim();
        const valg = { 1: [t(b.team1Player1), t(b.team1Player2)], 2: [t(b.team2Player1), t(b.team2Player2)] };
        for (const hold of [1, 2]) {
            const fejl = holdkampFormater.tjekGoldenSetPar(status, hold, ...valg[hold]);
            if (fejl) return res.status(400).json({ error: `Hold ${hold}: ${fejl}`, hold });
        }

        const nr = Math.max(0, ...tm.games.map(g => g.game_number || 0)) + 1;
        const r = await query(
            `INSERT INTO team_match_games
               (team_match_id, game_number, category, team1_player1, team1_player2, team2_player1, team2_player2)
             VALUES (?, ?, 'GS', ?, ?, ?, ?)`,
            [tm.id, nr, ...valg[1], ...valg[2]]
        );
        res.json({ success: true, gameId: r.insertId });
    } catch (error) { next(error); }
});

// PUT /api/team-matches/:id/logos - opdater hold-logoer (requires auth)
// Tilstande pr. hold: null = auto-match paa holdnavn, 0 = intet logo, >0 = bestemt logo
router.put('/:id/logos', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const norm = v => (v === null || v === undefined || v === '') ? null : Number(v);
        const result = await query(
            'UPDATE team_matches SET team1_logo_id = ?, team2_logo_id = ? WHERE id = ?',
            [norm(req.body.team1LogoId), norm(req.body.team2LogoId), req.params.id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Holdkamp ikke fundet' });
        res.json({ success: true });
    } catch (error) { next(error); }
});

// PUT /api/team-matches/:id/ungdom { ungdom } — ret fluebenet "Ungdomsholdkamp"
// bagefter. Sættes det, mens delkampe sendes, stopper de, og det, der er sendt af
// dem, slettes på YouTube, som når en delkamp stoppes (afgjorte bliver liggende)
router.put('/:id/ungdom', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const { ungdom } = req.body || {};
        if (typeof ungdom !== 'boolean') return res.status(400).json({ error: 'Ugyldigt valg for ungdomsholdkamp' });
        const tm = await queryOne("SELECT id FROM team_matches WHERE id = ? AND status = 'active'", [req.params.id]);
        if (!tm) return res.status(404).json({ error: 'Holdkampen findes ikke eller er afsluttet' });
        await query('UPDATE team_matches SET ungdom = ? WHERE id = ?', [ungdom ? 1 : 0, tm.id]);
        await query(
            `UPDATE court_streams SET yt_slet = ?
              WHERE yt_broadcast_id IS NOT NULL AND yt_delkamp IN
                (SELECT id FROM team_match_games WHERE team_match_id = ? AND status <> 'finished')`, [ungdom ? 1 : 0, tm.id]);
        res.json({ success: true, ungdom });
    } catch (error) { next(error); }
});

// PUT /api/team-matches/:id/dommer { dommer, gameId? } — dommerknapper på tabletten:
// for hele holdkampen (så følger alle delkampe med igen) eller kun for én delkamp
router.put('/:id/dommer', dommerLimiter, authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const { dommer, gameId } = req.body || {};
        if (typeof dommer !== 'boolean') return res.status(400).json({ error: 'Ugyldigt valg for dommer' });
        const tm = await queryOne("SELECT id FROM team_matches WHERE id = ? AND status = 'active'", [req.params.id]);
        if (!tm) return res.status(404).json({ error: 'Holdkampen findes ikke eller er afsluttet' });
        const enKamp = gameId !== undefined;
        if (enKamp) {
            const r = await query('UPDATE team_match_games SET dommer = ? WHERE id = ? AND team_match_id = ?', [dommer ? 1 : 0, gameId, tm.id]);
            if (!r.affectedRows) return res.status(404).json({ error: 'Delkamp ikke fundet' });
        } else {
            await query('UPDATE team_matches SET dommer = ? WHERE id = ?', [dommer ? 1 : 0, tm.id]);
            await query('UPDATE team_match_games SET dommer = NULL WHERE team_match_id = ?', [tm.id]);
        }
        const baner = await query(
            `SELECT court_number FROM team_match_games
              WHERE team_match_id = ? AND status = 'active' AND court_number IS NOT NULL${enKamp ? ' AND id = ?' : ''}`,
            enKamp ? [tm.id, gameId] : [tm.id]);
        for (const b of baner) publishGameStateChange(req, b.court_number, 'assignment');
        res.json({ success: true, dommer });
    } catch (error) { next(error); }
});

// PUT /api/team-matches/:id/games/:gameId - Update a game (bruges fra court-siden;
// i club-mode kræves device/club_admin-token ligesom game-states — åben var den
// et hul hvor enhver kunne omskrive spillere og vindere i en igangværende holdkamp).
// En QR-telefon må kun røre delkampe på sin egen bane (qrDelkampAfvist).
router.put('/:id/games/:gameId', requireWriteAuthInClubMode, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const { id, gameId } = req.params;
        const { courtNumber, status, winnerTeam, setScores, team1Player1, team1Player2, team2Player1, team2Player2 } = req.body;

        // Verify game belongs to this team match
        const game = await queryOne(
            `SELECT id, court_number, started_at, status, category, team1_player2, team2_player2 FROM team_match_games WHERE id = ? AND team_match_id = ?`,
            [gameId, id]
        );

        if (!game) {
            return res.status(404).json({ error: 'Delkamp ikke fundet' });
        }

        // QR-telefonen (scannet på banens TV): kun delkampe på sin egen bane
        const qr = erQrSession(req.user);
        const egenBane = qr ? baneFraDestination(req.user.destination) : null;
        if (qr) {
            const afvist = qrDelkampAfvist({ egenBane, delkamp: game, courtNumber });
            if (afvist) return res.status(403).json({ error: afvist });
        }

        // En tablet (adgangslink) må ikke genåbne en færdig delkamp eller trække
        // en, der spilles på en anden bane, over til sig — se delkampRegler.js.
        // Admin må stadig.
        const erEnhed = req.user?.role === 'device';
        if (erEnhed) {
            const flytterIgangvaerende = game.status === 'active' && game.court_number !== null
                && courtNumber !== undefined && courtNumber !== null
                && !sammeBane(courtNumber, game.court_number);
            const egenBaneIGang = flytterIgangvaerende && banenErIGang(await banensStilling(game.court_number));
            const afvist = delkampAendringAfvist({ erEnhed, delkamp: game, status, courtNumber, egenBaneIGang });
            if (afvist) return res.status(409).json({ error: afvist });
        }

        // Tabletten er bundet til en delkamp, admin har afsluttet eller byttet ud
        // (forkertDelkamp). Svaret er 200 uden ændring, som for turneringer (nr. 105)
        if (turneringEnhed.erEnhed(req)) {
            const bane = turneringEnhed.egenBane(req);
            const stilling = !bane && status === 'finished' && game.status === 'active' && game.court_number !== null
                ? await banensStilling(game.court_number) : null;
            const grund = forkertDelkamp({ delkamp: game, courtNumber, status, bane, baneAfgjort: !!(stilling && stilling.match_completed) });
            if (grund) {
                console.log(`Delkamp #${game.id}: tablettens ændring (${status || 'ingen status'}) ignoreret — ${grund}`);
                return res.json({ success: true, uaendret: true });
            }
        }

        const fields = [];
        const values = [];

        // En double på en U9-halvbane: admin får en advarsel og kan bekræfte
        // (tilladDoubleHalvbane) — docs/u9-halvbaner.md
        if (courtNumber !== undefined && courtNumber !== null && !erEnhed
            && Number(courtNumber) !== Number(game.court_number)) {
            // Kategorien tæller også (HD/DD/MD/"Double"), så en double uden
            // opstillede makkere endnu også giver advarslen
            const erDouble = /\b(HD|DD|MD|Double)\b/i.test(game.category || '')
                || !!((team1Player2 !== undefined ? team1Player2 : game.team1_player2)
                || (team2Player2 !== undefined ? team2Player2 : game.team2_player2));
            const afvist = await doubleHalvbaneAfvist(courtNumber, erDouble, req.body.tilladDoubleHalvbane);
            if (afvist) return res.status(409).json(afvist);
        }

        if (courtNumber !== undefined) {
            if (courtNumber !== null) {
                // Find enhver ANDEN aktiv delkamp på samme bane — også i andre holdkampe.
                const occupant = await queryOne(
                    `SELECT g.id, g.team_match_id
                     FROM team_match_games g
                     JOIN team_matches tm ON tm.id = g.team_match_id
                     WHERE g.court_number = ? AND g.status = 'active'
                       AND tm.status = 'active' AND g.id != ?`,
                    [courtNumber, gameId]
                );

                if (occupant) {
                    // Er banen i gang? (samme definition som admin-dropdownen)
                    if (banenErIGang(await banensStilling(courtNumber))) {
                        return res.status(409).json({
                            error: 'Bane optaget — der spilles allerede en kamp på denne bane.'
                        });
                    }
                    // Admin sætter kun kampe på ledige baner: er banen taget, siden siden
                    // blev hentet (to holdledere med hver sin telefon), må den anden
                    // holdkamps delkamp ikke skubbes væk
                    if (req.body.kunLedig === true) {
                        return res.status(409).json({
                            error: 'Banen er lige blevet taget af en anden kamp. Vælg en anden bane.',
                            code: 'bane_taget'
                        });
                    }
                    // Ikke startet: frigør den siddende delkamp (uanset holdkamp).
                    await query(
                        `UPDATE team_match_games SET court_number = NULL, status = 'pending'
                         WHERE id = ?`,
                        [occupant.id]
                    );
                } else if (Number(courtNumber) !== Number(game.court_number)) {
                    // Spilles der på banen (fri kamp, turnering, planner), afvises
                    // admins tildeling, til admin bekræfter (force) — nr. 78
                    if (!erEnhed) {
                        const afvist = await baneTildeling.tjekOgRydBane(courtNumber, req);
                        if (afvist) return res.status(409).json(afvist);
                    }
                    // Står forrige kamps resultat stadig på banen (ingen trykkede
                    // "Ryd banen" på tabletten), ryddes den, så den nye delkamp kan
                    // starte. En afsluttet kamp, hvis delkamp stadig er 'active'
                    // (resultatet er ikke meldt ind), rammer 409 ovenfor i stedet.
                    await rydAfsluttetBane(courtNumber, req);
                }
            }
            fields.push('court_number = ?');
            values.push(courtNumber);
        }
        if (status !== undefined) {
            fields.push('status = ?'); values.push(status);
            if (status === 'active') {
                // Starttid = tildelingen til banen (fallback). Ved afslutning
                // erstattes den af banens rigtige starttid (foerste serv).
                fields.push('started_at = COALESCE(started_at, CURRENT_TIMESTAMP)');
            }
            // Naar en delkamp markeres 'finished', stempler vi tidspunktet saa
            // admin-baneoversigtens "Seneste kamp" kan sortere paa tvaers af
            // match_history, team_match_games og tournament_matches — og saa
            // Kamphistorik kan vise varighed (finished_at - started_at).
            // En rettelse af en kamp, der allerede er færdig, flytter ikke dens tider
            // (som turneringskampe, nr. 106) — varighed og rækkefølge
            // blev ellers forkerte
            if (status === 'finished' && game.status !== 'finished') {
                fields.push('finished_at = CURRENT_TIMESTAMP');
                const start = await banensStartTid(game.court_number, game.started_at);
                if (start) { fields.push('started_at = ?'); values.push(start); }
            }
        }
        if (winnerTeam !== undefined) { fields.push('winner_team = ?'); values.push(winnerTeam); }
        if (setScores !== undefined) { fields.push('set_scores = ?'); values.push(setScores); }
        if (team1Player1 !== undefined) { fields.push('team1_player1 = ?'); values.push(team1Player1 || null); }
        if (team1Player2 !== undefined) { fields.push('team1_player2 = ?'); values.push(team1Player2 || null); }
        if (team2Player1 !== undefined) { fields.push('team2_player1 = ?'); values.push(team2Player1 || null); }
        if (team2Player2 !== undefined) { fields.push('team2_player2 = ?'); values.push(team2Player2 || null); }

        if (fields.length === 0) {
            return res.status(400).json({ error: 'Ingen felter at opdatere' });
        }

        values.push(gameId);
        await query(`UPDATE team_match_games SET ${fields.join(', ')} WHERE id = ?`, values);

        // Poke SSE-lyttere for de baner tildelingen beroerer — baade den bane
        // delkampen kom fra (frigivelse/flytning) og den den lander paa —
        // saa taeller/TV/oversigt ser tildelingen med det samme
        const affectedCourts = new Set();
        if (game.court_number) affectedCourts.add(game.court_number);
        if (courtNumber !== undefined && courtNumber !== null) affectedCourts.add(courtNumber);
        for (const c of affectedCourts) publishGameStateChange(req, c, 'assignment');

        // Admin eller en tablet tildeler delkampen en bane → ryd evt. QR-session,
        // så en telefon fra forrige kamp ikke tæller med. Tildeler QR-telefonen
        // selv delkampen til sin bane, beholder den sin session — den skal tælle.
        if (courtNumber !== undefined && courtNumber !== null) {
            if (!qr) {
                try { await invalidateCourtTokens(courtNumber); } catch (e) { console.error('QR-token oprydning fejlede:', e); }
            }
            // Banen er nu en holdkampbane: en tidligere badmintonplanner-tildeling
            // må ikke få delkampens resultat meldt ind som sit (nr. 78)
            await baneTildeling.fjernPlannerTildeling(courtNumber);
        }

        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/team-matches/:id/finish - Mark team match as finished (requires auth)
router.put('/:id/finish', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        await afslutHoldkamp(req.params.id, req);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

/**
 * Afslutter en holdkamp og giver de involverede baner besked (SSE 'assignment'),
 * så en bane med en delkamp fra holdkampen slipper bindingen. Deles af den
 * manuelle "Afslut Holdkamp" i admin og den automatiske lukning nedenfor, så de
 * to aldrig kan komme til at opføre sig forskelligt.
 * `req` bruges kun til at finde tenanten for SSE — baggrundsjobbet giver et
 * minimalt objekt med clubDbName.
 */
async function afslutHoldkamp(id, req) {
    const games = await query(
        `SELECT court_number, team1_player1, team1_player2, team2_player1, team2_player2
         FROM team_match_games
         WHERE team_match_id = ? AND court_number IS NOT NULL`,
        [id]
    );
    const courts = [...new Set(games.map(g => g.court_number))];
    // aktiv_kilde_id nulstilles: kun aktive holdkampe spærrer for samme kilde (nr. 45)
    await query(`UPDATE team_matches SET status = 'finished', aktiv_kilde_id = NULL WHERE id = ?`, [id]);

    // Baner, hvor en af holdkampens afsluttede kampe stadig står (ingen trykkede
    // "Ryd banen"), ryddes. Kun når navnene på banen er holdkampens egne fra
    // den bane — en anden kamp, der er spillet der siden, røres ikke.
    for (const court of courts) {
        const navne = new Set();
        for (const g of games.filter(g => g.court_number === court)) {
            for (const n of [g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2]) {
                if (n) navne.add(n);
            }
        }
        try {
            await rydAfsluttetBane(court, req,
                row => navne.has(row.player1_name) && navne.has(row.player2_name));
        } catch (e) {
            console.error(`Kunne ikke rydde bane ${court} efter holdkamp #${id}:`, e.message);
        }
    }
    for (const court of courts) publishGameStateChange(req, court, 'assignment');
    // Også den automatiske lukning (baggrundsjobbet) skal ses på oversigten med det samme
    publishHoldkampChange(req);
}

// Automatisk lukning: når ALLE delkampe i en holdkamp er færdige, lukkes den
// af sig selv 10 minutter efter den sidste delkamp — tid nok til at se, at alt
// er kommet ind, og et resultat kan stadig rettes bagefter under Kamphistorik.
// Oversigten skjuler den også efter 10 min (frontend); det her er status-skiftet.
//
// Konservativt: en holdkamp uden delkampe, med en delkamp der ikke er
// 'finished', eller med en delkamp uden finished_at, røres ALDRIG — så en
// walkover der aldrig blev tastet, eller gamle rækker uden tidsstempel, kræver
// stadig et manuelt tryk på "Afslut Holdkamp".
const AUTO_AFSLUT_EFTER_MIN = 10;

async function autoAfslutHoldkampe() {
    const klar = await query(
        `SELECT tm.id, tm.team1_name, tm.team2_name
           FROM team_matches tm
           JOIN team_match_games g ON g.team_match_id = tm.id
          WHERE tm.status = 'active'
          GROUP BY tm.id, tm.team1_name, tm.team2_name
         HAVING SUM(g.status <> 'finished') = 0
            AND SUM(g.finished_at IS NULL) = 0
            AND MAX(g.finished_at) <= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
        [AUTO_AFSLUT_EFTER_MIN]
    );
    if (!klar.length) return 0;

    // Samme tenant-nøgle som et rigtigt request ville give (se gameStateEvents.tenantKey)
    const req = { clubDbName: currentTenant() };
    let lukket = 0;
    for (const tm of klar) {
        // 4 spillere / 4 piger på 3–3: der mangler et golden set (§ 7 stk. 1 e).
        // Lukkes ikke automatisk — admin opretter golden set eller afslutter selv.
        const fuld = await queryOne('SELECT format FROM team_matches WHERE id = ?', [tm.id]);
        fuld.games = await query(
            'SELECT category, status, winner_team FROM team_match_games WHERE team_match_id = ?',
            [tm.id]
        );
        if (holdkampFormater.goldenSetStatus(fuld).kraeves) continue;
        lukket++;
        await afslutHoldkamp(tm.id, req);
        console.log(`✓ Holdkamp afsluttet automatisk (${AUTO_AFSLUT_EFTER_MIN} min efter sidste delkamp): ${tm.team1_name} – ${tm.team2_name} (#${tm.id})`);
    }
    return lukket;
}

// DELETE /api/team-matches - Slet alle AFSLUTTEDE holdkampe (kræver auth)
// Knappen står under Kamphistorik, som kun viser afsluttede holdkampe — en
// holdkamp, der spilles lige nu, må ikke forsvinde med historikken (som for
// turneringer). De lægges i papirkurven (config/papirkurv.js).
router.delete('/', authMiddleware, requirePage('history'), async (req, res, next) => {
    try {
        const deleted = await papirkurv.sletAfsluttede('holdkamp', { demo: erDemo(req) });
        res.json({ success: true, deleted });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/team-matches/:id - Læg holdkampen i papirkurven (kræver auth).
// Banerne med holdkampens delkampe ryddes, så navnene ikke bliver stående
router.delete('/:id', authMiddleware, requirePage('holdkamp'), async (req, res, next) => {
    try {
        const { id } = req.params;
        const kampe = await query(
            `SELECT court_number, status, team1_player1 AS p1, team1_player2 AS p2,
                    team2_player1 AS p3, team2_player2 AS p4
               FROM team_match_games WHERE team_match_id = ? AND court_number IS NOT NULL`,
            [id]);
        await papirkurv.slet('holdkamp', id, { demo: erDemo(req) });
        const ryddet = await rydBanerForSlettedeKampe(Array.isArray(kampe) ? kampe : [], req);
        if (ryddet.length) publishHoldkampChange(req);
        res.json({ success: true, ryddet });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
module.exports.opretHoldkamp = opretHoldkamp;
module.exports.erUngdom = erUngdom;

// Bruges af scheduleren (automatisk lukning af faerdigspillede holdkampe)
module.exports.autoAfslutHoldkampe = autoAfslutHoldkampe;
module.exports.AUTO_AFSLUT_EFTER_MIN = AUTO_AFSLUT_EFTER_MIN;
