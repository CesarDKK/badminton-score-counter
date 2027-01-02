const express = require('express');
const { dommerLimiter } = require('../middleware/rateLimiter');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { synligBane } = require('../config/baner');
const { authMiddleware, requireWriteAuthInClubMode, erSkaermLink } = require('../middleware/auth');
const { kunEgenBane, erQrSession } = require('../middleware/qrSession');
const { maaKampe } = require('../middleware/pagePermission');
const { turneringPaaBane } = require('../config/baneTildeling');
const { invalidateCourtTokens, nyUrKode } = require('./matchSessionTokens');
const { publishGameStateChange, subscribeGameStateChanges } = require('../events/gameStateEvents');
const { optagSse } = require('../events/sseLoft');
// Nedlukningen (nr. 54) lukker de åbne strømme aktivt og afviser nye
const nedlukning = require('../config/nedlukning');
// badmintonplanner.dk: rundenavn/næste runde/udskiftere/note pr. bane (fase 2-visning)
const { hentPlannerVisning, plannerForBane, gemPlannerResultat, kampIGang } = require('./plannerIntegration');
const { validerIndtastning, vundneSaet } = require('../config/kampResultat');
const { varighedTekst } = require('../config/matchTiming');
const { gemSidsteAfsluttedeKamp } = require('../config/banerydning');
const { glemFrigivetKamp } = require('../config/frigivneKampe');
const { fletLog, rensDommer, seddelFraBane, gemSeddel } = require('../config/dommerseddel');
const { saetNaesteKampPaa } = require('../config/turneringKoe');
// Kun én tæller ad gangen pr. bane (se taeller/ejerskab.js og migration 031)
const ejerskab = require('../taeller/ejerskab');
// Klubbens tablets' batteri til admin (kun faste bane-adgangslinks, se taeller/batteri.js)
const batteri = require('../taeller/batteri');
// Afgjorte holdkamp-/turneringskampe meldes ind af serveren
const { meldAfgjortKamp, kanMeldesInd, kampensNavne, genaabnAfgjortKamp } = require('../taeller/resultatMelding');
// TV'ets LIVE-mærke: sender banens TV-PC kameraet lige nu?
const { senderBane } = require('../screens/livestream');

// Hvor længe (i minutter) et "last finished match" snapshot vises på TV efter Ryd bane
const FINISHED_SNAPSHOT_TTL_MINUTES = 5;

function parseSetScores(raw) {
    if (!raw) return [];
    if (typeof raw === 'string') {
        try { return JSON.parse(raw); } catch { return []; }
    }
    return raw;
}

// Sekunder tilbage af pausen, regnet ud fra pausens start. Starten stemples
// altid med serverens ur (pauseStartetVed), uanset hvem der tæller — før gjorde
// den kun det for uret, mens tabletten stemplede med sit eget ur og kun gemte
// sekundtallet hvert 10. sekund. Skiftede tællingen mellem ur og tablet midt i
// en pause, regnede den ene videre på den andens ur, eller pausen stod stille
// på det sidst gemte sekundtal (nr. 30). Uden start: det gemte sekundtal.
// (Før stod pausen på 60 hele vejen for uret, og TV'et, der tæller selv og
// starter forfra, når serveren viser over 30 sek. mere, begyndte forfra.)
function pauseSekunderTilbage(row, nu = Date.now()) {
    const gemt = row.rest_break_seconds_left || 0;
    if (!row.rest_break_active || row.rest_break_started_at == null) return gemt;
    const slut = Number(row.rest_break_started_at) + (row.rest_break_duration || 60) * 1000;
    if (!Number.isFinite(slut)) return gemt;
    return Math.max(0, Math.min(row.rest_break_duration || 60, Math.ceil((slut - nu) / 1000)));
}

// Hvornår begyndte pausen (serverens ur, ms)? En ny pause — eller en pause med
// en anden titel eller længde (tabletten genoptager efter genindlæsning med det,
// der er tilbage) — stemples nu; en pause, der kører videre, beholder sin start.
// Klientens restBreakStartedAt bruges ikke: tablettens ur kan gå forkert (nr. 30)
function pauseStartetVed(existing, { restBreakActive, restBreakTitle, restBreakDuration }, nu = Date.now()) {
    if (!restBreakActive) return existing ? existing.rest_break_started_at : null;
    const koerer = existing && existing.rest_break_active && existing.rest_break_started_at != null &&
        (existing.rest_break_title || '') === (restBreakTitle || '') &&
        (existing.rest_break_duration || 60) === (restBreakDuration || 60);
    return koerer ? Number(existing.rest_break_started_at) : nu;
}

// Formaterer en game_states-raekke til API-formatet — bruges af GET, 409-konflikt-
// svar og PUT, saa klienterne altid ser praecis samme felt-struktur.
function formatStateRow(row, court) {
    return {
        player1: {
            name: row.player1_name,
            name2: row.player1_name2,
            score: row.player1_score,
            games: row.player1_games
        },
        player2: {
            name: row.player2_name,
            name2: row.player2_name2,
            score: row.player2_score,
            games: row.player2_games
        },
        timerSeconds: row.timer_seconds,
        decidingGameSwitched: !!row.deciding_game_switched,
        restBreakActive: !!row.rest_break_active,
        restBreakSecondsLeft: pauseSekunderTilbage(row),
        restBreakTitle: row.rest_break_title || '',
        // Resten af reglernes pausetilstand (migration 039): pausen ved 11 (8) er
        // taget i sættet, og den kørende pauses start (tablettens ur, ms) og længde
        restBreakTaken: !!row.rest_break_taken,
        restBreakStartedAt: row.rest_break_started_at == null ? null : Number(row.rest_break_started_at),
        restBreakDuration: row.rest_break_duration || 60,
        sidesManuallySwitched: !!row.sides_manually_switched,
        // Migration 046 (nr. 28): sidernes orientering uafhængigt af navnene
        sidesSwapped: !!row.sides_swapped,
        // Golden set (ét sæt) — gemmes, så det overlever en genindlæsning (nr. 30)
        setsToWin: row.sets_to_win === 1 ? 1 : 2,
        setScoresHistory: parseSetScores(row.set_scores_history),
        matchStartTime: row.match_start_time,
        matchEndTime: row.match_end_time,
        // Serverberegnet forløbet tid (sekunder) — samme ur som match_start_time,
        // så klienter slipper for at sammenligne serverens og eget ur
        elapsedSeconds: typeof row.elapsed_seconds === 'number' ? row.elapsed_seconds : null,
        matchCompleted: !!row.match_completed,
        // Sat når resultatet er indtastet i stedet for talt færdigt:
        // 'completed' | 'ended_early' | 'walkover', og vinderen (1 = player1, 2 = player2)
        resultOutcome: row.result_outcome || null,
        resultWinner: row.result_winner || null,
        isActive: !!court.is_active,
        isDoubles: !!court.is_doubles,
        gameMode: court.game_mode,
        servingPlayer: row.serving_player,
        initialServer: row.initial_server,
        servingTeam: row.serving_team,
        servingPlayerOnTeam: row.serving_player_on_team,
        team1RightCourt: row.team1_right_court || 1,
        team2RightCourt: row.team2_right_court || 1,
        betweenSets: !!row.between_sets,
        // Hvem der tæller kampen — kort id, så en enhed kan se om det er den selv
        taeller: row.taeller_id ? {
            navn: row.taeller_navn || 'En anden enhed',
            kort: ejerskab.kortId(row.taeller_id),
            aktiv: ejerskab.erAktiv(row, Date.now())
        } : null,
        version: row.version || 0
    };
}

// Navnet de andre enheder ser ("Tablet tæller denne kamp"): enhedens eget bud
// (Tablet/Telefon/App), suppleret med adgangslinkets navn; QR-telefoner hedder
// altid "Telefon (QR-kode)"
async function taellerNavn(req, hint) {
    const u = req.user;
    // QR-sessionen bruges af telefonen og af uret (ur-koden, routes/urTaeller.js)
    if (u && u.tokenType === 'match_session') return hint === 'Ur' ? 'Ur (ur-kode)' : 'Telefon (QR-kode)';
    let navn = ejerskab.rensNavn(hint) || 'En enhed';
    if (u && u.role === 'device' && u.tokenId) {
        try {
            const t = await queryOne('SELECT name FROM device_tokens WHERE id = ?', [u.tokenId]);
            if (t && t.name) navn = `${navn} (${t.name})`;
        } catch { /* navnet er kun pynt */ }
    }
    return ejerskab.rensNavn(navn);
}

// Skriv at enheden tæller banen (efter en gemning, eller når den overtager)
async function saetTaeller(req, courtPk, row, id, hint, { bumpVersion = false } = {}) {
    if (row && row.taeller_id === id) {
        await query('UPDATE game_states SET taeller_set_at = UTC_TIMESTAMP(3) WHERE court_id = ?', [courtPk]);
        return false;
    }
    const f = ejerskab.kraev(row, id, await taellerNavn(req, hint));
    await query(
        `UPDATE game_states SET taeller_id = ?, taeller_navn = ?, taeller_set_at = UTC_TIMESTAMP(3),
            forrige_taeller_id = ?, forrige_taeller_navn = ?,
            overtaget_at = ${f.overtaget ? 'UTC_TIMESTAMP(3)' : 'overtaget_at'}
            ${bumpVersion ? ', version = version + 1' : ''}
         WHERE court_id = ?`,
        [f.taeller_id, f.taeller_navn, f.forrige_taeller_id, f.forrige_taeller_navn, courtPk]
    );
    return f.overtaget;
}

// Henter og auto-udløber snapshot for en bane. Returnerer null hvis intet/udløbet.
// En kamp, scheduleren har frigivet efter inaktivitet (migration 051, rest af
// nr. 4) — vises kun på en tom bane, så en tablet, der kommer tilbage med
// kampen i gang, kan spørge "Fortsæt kampen?". Kun det, tabletten skal bruge
// til at genkende kampen og vise den.
async function hentFrigivetKamp(court) {
    try {
        const r = await queryOne(
            `SELECT data, frigivet_at FROM frigivne_kampe
              WHERE court_id = ? AND frigivet_at > NOW() - INTERVAL 24 HOUR`,
            [court.id]
        );
        if (!r) return null;
        const raekke = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
        const s = formatStateRow(raekke, court);
        return {
            frigivetAt: r.frigivet_at,
            player1: s.player1,
            player2: s.player2,
            setScoresHistory: s.setScoresHistory,
            matchStartTime: s.matchStartTime,
            taeller: s.taeller ? { kort: s.taeller.kort } : null
        };
    } catch (e) {
        return null;   // før migration 051, eller en ulæselig række: banen er bare tom
    }
}

async function fetchFinishedSnapshot(courtPk) {
    const snap = await queryOne(
        `SELECT player1_name, player1_name2, player2_name, player2_name2,
                player1_games, player2_games, set_scores_history, is_doubles,
                match_end_time, cleared_at,
                TIMESTAMPDIFF(SECOND, cleared_at, NOW()) AS age_seconds
         FROM last_finished_matches WHERE court_id = ?`,
        [courtPk]
    );
    if (!snap) return null;
    if (snap.age_seconds >= FINISHED_SNAPSHOT_TTL_MINUTES * 60) {
        await query('DELETE FROM last_finished_matches WHERE court_id = ?', [courtPk]);
        return null;
    }
    return {
        player1: {
            name: snap.player1_name,
            name2: snap.player1_name2,
            games: snap.player1_games
        },
        player2: {
            name: snap.player2_name,
            name2: snap.player2_name2,
            games: snap.player2_games
        },
        setScoresHistory: parseSetScores(snap.set_scores_history),
        isDoubles: !!snap.is_doubles,
        matchEndTime: snap.match_end_time,
        clearedAt: snap.cleared_at,
        ttlSeconds: Math.max(0, FINISHED_SNAPSHOT_TTL_MINUTES * 60 - snap.age_seconds)
    };
}

// GET /api/game-states/batch/all - Get all game states in one request (public, for overview page)
// NOTE: This route must be defined BEFORE /:courtId to avoid matching "batch" as a courtId
router.get('/batch/all', async (req, res, next) => {
    try {
        // Get all courts with their game states in a single optimized query
        const results = await query(`
            SELECT
                c.court_number as courtId,
                c.is_active as isActive,
                c.is_doubles as isDoubles,
                c.game_mode as gameMode,
                gs.player1_name, gs.player1_name2, gs.player1_score, gs.player1_games,
                gs.player2_name, gs.player2_name2, gs.player2_score, gs.player2_games,
                gs.timer_seconds, gs.deciding_game_switched,
                gs.rest_break_active, gs.rest_break_seconds_left, gs.rest_break_title,
                gs.rest_break_started_at, gs.rest_break_duration, gs.tryk_taeller, gs.taeller_id,
                gs.set_scores_history, gs.match_start_time, gs.match_end_time, gs.match_completed,
                gs.result_outcome, gs.result_winner,
                gs.serving_player, gs.serving_team,
                gs.version,
                TIMESTAMPDIFF(SECOND, gs.match_start_time, COALESCE(gs.match_end_time, NOW())) AS elapsed_seconds
            FROM courts c
            LEFT JOIN game_states gs ON c.id = gs.court_id
            WHERE ${synligBane('c')}
            ORDER BY c.court_number ASC
        `);

        let visning = null;
        try { visning = await hentPlannerVisning(); } catch { /* visning uden planner */ }

        // Format results
        const courtStates = results.map(row => {
            // parseSetScores tåler ugyldig JSON — én ødelagt række må ikke give
            // 500 for alle baner på oversigt og TV
            const setScoresHistory = parseSetScores(row.set_scores_history);

            // If no game state exists, return default values
            if (!row.player1_name) {
                return {
                    courtId: row.courtId,
                    player1: { name: 'Spiller 1', name2: 'Makker 1', score: 0, games: 0 },
                    player2: { name: 'Spiller 2', name2: 'Makker 2', score: 0, games: 0 },
                    timerSeconds: 0,
                    decidingGameSwitched: false,
                    restBreakActive: false,
                    restBreakSecondsLeft: 0,
                    restBreakTitle: '',
                    setScoresHistory: [],
                    matchStartTime: null,
                    matchEndTime: null,
                    matchCompleted: false,
                    isActive: !!row.isActive,
                    isDoubles: !!row.isDoubles,
                    gameMode: row.gameMode,
                    version: 0,
                    planner: null
                };
            }

            return {
                courtId: row.courtId,
                player1: {
                    name: row.player1_name,
                    name2: row.player1_name2,
                    score: row.player1_score,
                    games: row.player1_games
                },
                player2: {
                    name: row.player2_name,
                    name2: row.player2_name2,
                    score: row.player2_score,
                    games: row.player2_games
                },
                timerSeconds: row.timer_seconds,
                decidingGameSwitched: !!row.deciding_game_switched,
                restBreakActive: !!row.rest_break_active,
                restBreakSecondsLeft: pauseSekunderTilbage(row),
                restBreakTitle: row.rest_break_title || '',
                setScoresHistory: setScoresHistory,
                matchStartTime: row.match_start_time,
                matchEndTime: row.match_end_time,
                elapsedSeconds: typeof row.elapsed_seconds === 'number' ? row.elapsed_seconds : null,
                matchCompleted: !!row.match_completed,
                resultOutcome: row.result_outcome || null,
                resultWinner: row.result_winner || null,
                servingPlayer: row.serving_player || null,
                servingTeam: row.serving_team || null,
                isActive: !!row.isActive,
                isDoubles: !!row.isDoubles,
                gameMode: row.gameMode,
                version: row.version || 0,
                planner: plannerForBane(visning, row.courtId)
            };
        });

        res.json(courtStates);
    } catch (error) {
        next(error);
    }
});

// GET /api/game-states/events/stream - Server-Sent Events med "poke"-events (public)
// Klienter (TV/admin/oversigt) faar {courtId, type} ved hver aendring og henter
// derefter selv frisk state via GET — saa er payload-formatet altid det samme
// som ved almindelig polling, og eventet kan aldrig vise u-committet data.
// ?court=N filtrerer til een bane (TV); uden filter sendes alle baner (admin/oversigt).
// NOTE: Skal defineres FOER /:courtId saa "events" ikke matches som courtId.
router.get('/events/stream', (req, res) => {
    // ?court=3 eller ?court=3,103 (et delt U9-TV lytter på begge halvdele)
    const courtFilter = req.query.court
        ? String(req.query.court).split(',').map(n => parseInt(n, 10)).filter(Number.isInteger)
        : null;

    // Backenden lukker ned (deploy): klienten poller imens og forbinder igen
    // til den nye container
    if (nedlukning.erLukkende()) return res.status(503).json({ error: 'Serveren genstarter' });

    // Loft pr. adresse og pr. klub (nr. 93, events/sseLoft.js)
    const plads = optagSse(req);
    if (plads.afvist) return res.status(429).json({ error: plads.afvist });

    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        // Beder nginx om ikke at buffere denne response — ellers naar events
        // foerst frem naar bufferen er fuld
        'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();

    // res.flush findes naar compression-middleware er aktiv — uden flush
    // holder den paa dataene og eventet kommer aldrig ud
    const send = (payload) => {
        if (res.writableEnded) return;   // lukket af nedlukningen — ingen write after end
        res.write(payload);
        if (typeof res.flush === 'function') res.flush();
    };

    // Genforbind hurtigt ved tab af forbindelse (EventSource auto-reconnect)
    send('retry: 2000\n\n');

    const unsubscribe = subscribeGameStateChanges(req, (event) => {
        // Config-events (sponsorer/settings/tema/logoer) gaelder alle skaerme og
        // filtreres ikke pr. bane — kun bane-specifikke game-state-events goer.
        if (event.type !== 'config' && courtFilter !== null && !courtFilter.includes(event.courtId)) return;
        send(`data: ${JSON.stringify(event)}\n\n`);
    });

    // Heartbeat holder forbindelsen aaben gennem nginx' proxy_read_timeout (90s).
    // Sendes som NAVNGIVET event (ikke ": ping"-kommentar) fordi browseren aldrig
    // leverer kommentarer til klienten — og klientens vagthund skal kunne se at
    // forbindelsen stadig lever. Et navngivet event rammer ikke onmessage, saa
    // eksisterende poke-haandtering er uaendret.
    const heartbeat = setInterval(() => send('event: ping\ndata: {}\n\n'), 25000);
    const glem = nedlukning.huskStroem(res);

    req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
        plads.slip();
        glem();
    });
});

// GET /api/game-states/:courtId - Get current game state for court (public)
router.get('/:courtId', async (req, res, next) => {
    try {
        const { courtId } = req.params;

        // Get court info by court_number (not id)
        const court = await queryOne(`SELECT id, is_active, is_doubles, game_mode FROM courts WHERE court_number = ? AND ${synligBane()}`, [courtId]);

        if (!court) {
            return res.status(404).json({ error: 'Bane ikke fundet' });
        }
        const livestream = senderBane(req.clubDbName || 'direct', parseInt(courtId, 10));

        // Get game state using the actual court id from database.
        // elapsed_seconds beregnes af databasen så starttid og "nu" måles
        // med samme ur — klientens ur kan være skævt ift. serverens.
        const gameState = await queryOne(
            `SELECT *,
                    TIMESTAMPDIFF(SECOND, match_start_time, COALESCE(match_end_time, NOW())) AS elapsed_seconds
             FROM game_states WHERE court_id = ?`,
            [court.id]
        );

        if (!gameState) {
            // Return default state if no game state exists, men evt. med snapshot
            const lastFinishedMatch = await fetchFinishedSnapshot(court.id);
            const frigivetKamp = await hentFrigivetKamp(court);
            return res.json({
                ...(frigivetKamp ? { frigivetKamp } : {}),
                player1: { name: 'Spiller 1', name2: 'Makker 1', score: 0, games: 0 },
                player2: { name: 'Spiller 2', name2: 'Makker 2', score: 0, games: 0 },
                timerSeconds: 0,
                decidingGameSwitched: false,
                restBreakActive: false,
                restBreakSecondsLeft: 0,
                restBreakTitle: '',
                restBreakTaken: false,
                restBreakStartedAt: null,
                restBreakDuration: 60,
                sidesManuallySwitched: false,
                setScoresHistory: [],
                matchStartTime: null,
                matchEndTime: null,
                matchCompleted: false,
                isActive: !!court.is_active,
                isDoubles: !!court.is_doubles,
                gameMode: court.game_mode,
                servingPlayer: null,
                initialServer: null,
                servingTeam: null,
                servingPlayerOnTeam: null,
                team1RightCourt: 1,
                team2RightCourt: 1,
                betweenSets: false,
                version: 0,
                lastFinishedMatch,
                planner: null,
                livestream
            });
        }

        // Snapshot er kun relevant når banen ikke længere er aktiv —
        // mens en kamp kører ses snapshot ikke (og kan ikke eksistere samtidig
        // med game_state, da PUT rydder snapshottet ved aktivitet).
        const lastFinishedMatch = !court.is_active
            ? await fetchFinishedSnapshot(court.id)
            : null;

        // Planner-blok kun mens banen faktisk viser noget — en tildeling der
        // hænger efter "Ryd bane" må ikke tegne rundedata på en tom skærm.
        let planner = null;
        try { planner = plannerForBane(await hentPlannerVisning(), parseInt(courtId, 10)); } catch { /* visning uden planner */ }

        res.json({
            ...formatStateRow(gameState, court),
            lastFinishedMatch,
            planner,
            livestream
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/game-states/:courtId/seddel — dommersedlen for kampen på banen, til
// tablettens menu. Kun klubbens tablets og admin: sedlen er klubbens, så hverken
// QR-telefonen eller TV'ets adgangslink får den.
router.get('/:courtId/seddel', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        if (erQrSession(req.user) || erSkaermLink(req.user)) return res.status(403).json({ error: 'Dommersedlen kan kun ses af klubben' });
        const court = await queryOne(`SELECT id, is_doubles, game_mode FROM courts WHERE court_number = ? AND ${synligBane()}`, [req.params.courtId]);
        const gs = court && await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
        const seddel = gs && seddelFraBane(gs, { erDouble: !!court.is_doubles, gameMode: court.game_mode });
        if (!seddel) return res.status(404).json({ error: 'Der er ingen dommerseddel for kampen' });
        res.json({ seddel });
    } catch (error) {
        next(error);
    }
});

// GET /api/game-states/:courtId/dommer — kort, bolde og skade i kampen på banen, når
// tabletten er genindlæst eller har overtaget tællingen. Samme adgang som sedlen
router.get('/:courtId/dommer', dommerLimiter, requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        if (erQrSession(req.user) || erSkaermLink(req.user)) return res.status(403).json({ error: 'Dommertilstanden er kun for klubben' });
        const gs = await queryOne(
            `SELECT gs.dommer_log FROM game_states gs JOIN courts c ON c.id = gs.court_id
              WHERE c.court_number = ? AND ${synligBane('c')}`, [req.params.courtId]);
        res.json({ dommer: rensDommer(gs && gs.dommer_log) });
    } catch (error) {
        next(error);
    }
});

// PUT /api/game-states/:courtId - Update/create game state
// Kræver et gyldigt adgangslink i club-mode; åben i direct-mode (se middleware)
//
// Merge-semantik: felter der IKKE er med i request body beholder deres nuvaerende
// vaerdi, saa klienter kan noejes med at sende det de aendrer (fx admin: kun navne).
// Tidligere overskrev PUT alle felter — en admin-navnerettelse midt i en kamp
// nulstillede derfor saethistorik og servestatus til defaults.
//
// Optimistic concurrency: klienter medsender expectedVersion (fra seneste GET/PUT-svar).
// Ved mismatch svares 409 + serverens aktuelle tilstand, saa klienten kan merge og
// proeve igen i stedet for stiltiende at overskrive en anden enheds aendring.
// Klienter uden expectedVersion (aeldre court/tv-sider) beholder last-write-wins.
// Gemmer banens tilstand ud fra en krop som tablettens (fletter med rækken,
// tjekker tæller og version, stempler start/slut, giver TV'erne besked).
// Bruges af PUT herunder og af urets tryk (routes/urTaeller.js), så alle
// enheder gemmer på præcis samme måde. Returnerer { status, json }.
// tryk (kun uret, routes/urTaeller.js): { taeller, nr, historik } skrives i
// SAMME UPDATE/INSERT som stillingen (nr. 30). Før skrev uret løbenummeret
// bagefter: et gentaget tryk (svaret gik tabt, uret sendte igen), der kom ind
// imellem, fik 409, læste rækken igen med den nye version men det gamle
// løbenummer — og talte pointet en gang til. historik: fortryd-historikken
// (null = ingen), gemt mod den version, skrivningen giver.
async function gemTilstand(req, courtId, body, { skipAutoActive = false, tryk = null } = {}) {
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

    // Verify court exists by court_number
    const court = await queryOne(
        `SELECT id, is_active, is_doubles, game_mode FROM courts WHERE court_number = ? AND ${synligBane()}`,
        [courtId]
    );

    if (!court) {
        return { status: 404, json: { error: 'Bane ikke fundet' } };
    }

    const existing = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);

    const conflictResponse = (row) => ({ status: 409, json: {
        error: 'Banens tilstand er ændret af en anden enhed',
        conflict: true,
        version: row ? (row.version || 0) : 0,
        state: row ? formatStateRow(row, court) : null
    } });

    // Kun én tæller ad gangen: tæller en anden enhed kampen, svares 423 med
    // banens tilstand, så enheden kan vise stillingen og tilbyde "Overtag"
    const taellerId = ejerskab.rensId(body.taellerId);
    if (taellerId && !ejerskab.maaGemme(existing, taellerId, Date.now())) {
        return { status: 423, json: {
            error: 'En anden enhed tæller denne kamp',
            taellerSpaerret: true,
            ...ejerskab.status(existing, taellerId, Date.now()),
            version: existing.version || 0,
            state: formatStateRow(existing, court)
        } };
    }

    const expectedVersion = has('expectedVersion') ? Number(body.expectedVersion) : null;
    if (expectedVersion !== null) {
        if (!existing && expectedVersion > 0) {
            // Rækken er slettet siden klientens seneste læsning — banen er nulstillet
            return conflictResponse(null);
        }
        if (existing && (existing.version || 0) !== expectedVersion) {
            return conflictResponse(existing);
        }
    }

    // Ved oprettelse kræves spillerdata (som før); på eksisterende række er partiel opdatering ok
    if (!existing && (!body.player1 || !body.player2)) {
        return { status: 400, json: { error: 'Spillerdata mangler' } };
    }

    // Update court's is_active status if provided
    if (typeof body.isActive === 'boolean') {
        await query(
            'UPDATE courts SET is_active = ? WHERE court_number = ?',
            [body.isActive, courtId]
        );
    }

    // ---- Merge body med eksisterende række ----
    const mergePlayer = (provided, prefix, defName, defName2) => {
        const p = provided || {};
        const hasP = (k) => Object.prototype.hasOwnProperty.call(p, k);
        const ex = (col, def) => existing ? existing[col] : def;
        return {
            name:  hasP('name')  ? (p.name  || defName)  : ex(`${prefix}_name`, defName),
            name2: hasP('name2') ? (p.name2 || defName2) : ex(`${prefix}_name2`, defName2),
            score: hasP('score') ? (p.score || 0) : ex(`${prefix}_score`, 0),
            games: hasP('games') ? (p.games || 0) : ex(`${prefix}_games`, 0)
        };
    };
    const player1 = mergePlayer(body.player1, 'player1', 'Spiller 1', 'Makker 1');
    const player2 = mergePlayer(body.player2, 'player2', 'Spiller 2', 'Makker 2');

    const timerSeconds = has('timerSeconds') ? (body.timerSeconds || 0) : (existing ? existing.timer_seconds : 0);
    const decidingGameSwitched = has('decidingGameSwitched') ? (body.decidingGameSwitched || false) : (existing ? !!existing.deciding_game_switched : false);
    const restBreakActive = has('restBreakActive') ? (body.restBreakActive || false) : (existing ? !!existing.rest_break_active : false);
    const restBreakSecondsLeft = has('restBreakSecondsLeft') ? (body.restBreakSecondsLeft || 0) : (existing ? existing.rest_break_seconds_left : 0);
    const restBreakTitle = has('restBreakTitle') ? (body.restBreakTitle || '') : (existing ? (existing.rest_break_title || '') : '');
    const restBreakTaken = has('restBreakTaken') ? !!body.restBreakTaken : (existing ? !!existing.rest_break_taken : false);
    const restBreakDuration = has('restBreakDuration') ? (Number(body.restBreakDuration) || 60) : (existing ? (existing.rest_break_duration || 60) : 60);
    const restBreakStartedAt = pauseStartetVed(existing, { restBreakActive, restBreakTitle, restBreakDuration });
    const sidesManuallySwitched = has('sidesManuallySwitched') ? !!body.sidesManuallySwitched : (existing ? !!existing.sides_manually_switched : false);
    const matchCompleted = has('matchCompleted') ? (body.matchCompleted || false) : (existing ? !!existing.match_completed : false);
    const servingPlayer = has('servingPlayer') ? (body.servingPlayer || null) : (existing ? existing.serving_player : null);
    const initialServer = has('initialServer') ? (body.initialServer || null) : (existing ? existing.initial_server : null);
    const servingTeam = has('servingTeam') ? (body.servingTeam || null) : (existing ? existing.serving_team : null);
    const servingPlayerOnTeam = has('servingPlayerOnTeam') ? (body.servingPlayerOnTeam || null) : (existing ? existing.serving_player_on_team : null);
    const team1RightCourt = has('team1RightCourt') ? (body.team1RightCourt || 1) : (existing ? (existing.team1_right_court || 1) : 1);
    const team2RightCourt = has('team2RightCourt') ? (body.team2RightCourt || 1) : (existing ? (existing.team2_right_court || 1) : 1);
    const betweenSets = has('betweenSets') ? (body.betweenSets || false) : (existing ? !!existing.between_sets : false);
    const setScoresHistoryJson = has('setScoresHistory')
        ? (body.setScoresHistory ? JSON.stringify(body.setScoresHistory) : '[]')
        : (existing && existing.set_scores_history
            ? (typeof existing.set_scores_history === 'string'
                ? existing.set_scores_history
                : JSON.stringify(existing.set_scores_history))
            : '[]');

    // Hvert point til dommersedlen — svares aldrig ud igen (config/dommerseddel.js)
    const nyPointLog = has('pointLog') ? fletLog(existing && existing.point_log, body.pointLog) : undefined;

    // Kort, bolde og skade (dommertilstand) — heller aldrig i den offentlige tilstand.
    // Kun tabletten kender dem: uret og QR-telefonen sender dem ikke, så de bliver stående
    const nyDommer = has('dommer') ? rensDommer(body.dommer) : undefined;

    // Check if frontend explicitly provided matchStartTime
    const hasExplicitStartTime = has('matchStartTime') && !!body.matchStartTime;

    // Sentinel 'now': klienten beder serveren stemple starttiden med sit
    // eget ur (NOW()) — klient-ure kan være skæve, og skævheden ville ellers
    // lande direkte i den viste kamptid på TV/oversigt.
    const startTimeIsNow = hasExplicitStartTime && body.matchStartTime === 'now';

    // Convert ISO 8601 timestamp to MySQL datetime format
    let mysqlStartTime = null;
    if (hasExplicitStartTime && !startTimeIsNow) {
        // Convert '2026-01-21T10:34:08.440Z' to '2026-01-21 10:34:08'
        mysqlStartTime = new Date(body.matchStartTime).toISOString().slice(0, 19).replace('T', ' ');
    }

    // Check if frontend explicitly wants to clear matchEndTime (undo scenario)
    const shouldClearMatchEndTime = has('matchEndTime') && body.matchEndTime === null;

    // Aktivitet vurderes på den MERGEDE tilstand — en partiel opdatering
    // (fx navnerettelse) midt i en kamp må ikke ligne et reset
    const existingStartTime = existing ? existing.match_start_time : null;
    const hasActivity =
        (player1.score > 0) ||
        (player2.score > 0) ||
        (player1.games > 0) ||
        (player2.games > 0) ||
        (timerSeconds > 0) ||
        hasExplicitStartTime ||
        (!has('matchStartTime') && existingStartTime !== null);

    // Check if this is a reset (no activity at all)
    const isReset = !hasActivity;
    // En ny kamp begynder altid med siderne, som de står (reglernes nyKamp);
    // en ældre tablet, der ikke kender feltet, må ikke tage det med videre
    const sidesSwapped = has('sidesSwapped') ? !!body.sidesSwapped
        : (isReset ? false : (existing ? !!existing.sides_swapped : false));
    // Golden set: 1, ellers 2. Samme regel for en ældre tablet ved ny kamp
    const setsToWin = has('setsToWin') ? (Number(body.setsToWin) === 1 ? 1 : 2)
        : (isReset ? 2 : (existing && existing.sets_to_win === 1 ? 1 : 2));

    // Kampen er slut: en side har vundet 2 sæt. En kamp der meldes afsluttet
    // på anden vis (golden set = ét sæt, slutter 1–0) får sluttid længere nede.
    const matchEnding = (player1.games >= 2 || player2.games >= 2);

    // Hvis match_start_time ændres fra null til værdi, invalidér QR-tokens for banen
    const matchIsStarting =
        (!existing || existing.match_start_time === null) &&
        (hasExplicitStartTime || player1.score > 0 || player2.score > 0);

    // Ryd snapshot når en ny kamp/tildeling påvirker banen:
    //  - der er reel aktivitet (point/games/start)
    //  - eller navne er ikke længere defaults (typisk fordi en holdkamp/
    //    turneringskamp er tildelt eller en bruger har indtastet spillere)
    const hasRealPlayerNames =
        (player1.name && player1.name !== 'Spiller 1') ||
        (player2.name && player2.name !== 'Spiller 2');
    if (hasActivity || hasRealPlayerNames) {
        await query('DELETE FROM last_finished_matches WHERE court_id = ?', [court.id]);
    }

    // Urets løbenummer i samme skrivning (se tryk ovenfor)
    const nyVersion = (existing ? (existing.version || 0) : 0) + 1;
    const trykHistorik = tryk && tryk.historik ? JSON.stringify({ version: nyVersion, historik: tryk.historik }) : null;
    const pointLog = nyPointLog !== undefined ? nyPointLog : (isReset || !existing ? null : existing.point_log ?? null);
    // En nulstilling af en kamp, der var begyndt, tager dommerens noter med
    const dommerLog = nyDommer !== undefined ? (nyDommer && JSON.stringify(nyDommer))
        : (!existing || (isReset && existing.match_start_time) ? null : existing.dommer_log ?? null);
    const trykSet = tryk ? ', tryk_taeller = ?, tryk_nr = ?, tryk_at = NOW(), fortryd_historik = ?' : '';
    const trykKolonner = tryk ? ', tryk_taeller, tryk_nr, tryk_at, fortryd_historik' : '';
    const trykVaerdier = tryk ? ', ?, ?, NOW(), ?' : '';
    const trykParams = tryk ? [tryk.taeller, tryk.nr, trykHistorik] : [];

    // ---- Skriv rækken ----
    // match_start_time/match_end_time har betinget logik — udtrykkene bygges
    // som SQL-fragmenter så NOW() evalueres i databasen præcis som før
    const columnValues = [
        player1.name, player1.name2, player1.score, player1.games,
        player2.name, player2.name2, player2.score, player2.games,
        timerSeconds, decidingGameSwitched,
        restBreakActive, restBreakSecondsLeft, restBreakTitle,
        restBreakTaken, restBreakStartedAt, restBreakDuration, sidesManuallySwitched, sidesSwapped, setsToWin,
        setScoresHistoryJson, matchCompleted,
        servingPlayer, initialServer, servingTeam, servingPlayerOnTeam,
        team1RightCourt, team2RightCourt, betweenSets, pointLog, dommerLog
    ];

    if (existing) {
        let startExpr;
        let startParams = [];
        if (isReset) {
            startExpr = 'NULL';
        } else if (startTimeIsNow) {
            // Bevar en allerede sat starttid — 'now' må ikke nulstille et
            // gentaget/forsinket start-kald midt i en kamp
            startExpr = 'COALESCE(match_start_time, NOW())';
        } else if (hasExplicitStartTime) {
            startExpr = '?';
            startParams = [mysqlStartTime];
        } else {
            startExpr = `COALESCE(match_start_time, ${hasActivity ? 'NOW()' : 'NULL'})`;
        }

        let endExpr;
        if (isReset || shouldClearMatchEndTime) {
            endExpr = 'NULL';
        } else if (matchEnding) {
            endExpr = 'COALESCE(match_end_time, NOW())'; // ellers flytter en navnerettelse efter kampen sluttiden
        } else if (matchCompleted && (player1.games >= 1 || player2.games >= 1)) {
            // Golden set (ét sæt) meldt afsluttet ved 1–0 — sæt sluttid én gang
            endExpr = 'COALESCE(match_end_time, NOW())';
        } else {
            endExpr = 'match_end_time';
        }

        // Compare-and-swap: med expectedVersion opdateres kun hvis versionen
        // stadig matcher — ellers har en anden enhed skrevet imellem, og vi
        // svarer 409 i stedet for at overskrive dens ændring
        const casClause = expectedVersion !== null ? ' AND version = ?' : '';
        const casParams = expectedVersion !== null ? [expectedVersion] : [];

        const result = await query(
            `UPDATE game_states SET
                player1_name = ?, player1_name2 = ?, player1_score = ?, player1_games = ?,
                player2_name = ?, player2_name2 = ?, player2_score = ?, player2_games = ?,
                timer_seconds = ?, deciding_game_switched = ?,
                rest_break_active = ?, rest_break_seconds_left = ?, rest_break_title = ?,
                rest_break_taken = ?, rest_break_started_at = ?, rest_break_duration = ?, sides_manually_switched = ?, sides_swapped = ?, sets_to_win = ?,
                set_scores_history = ?, match_completed = ?,
                serving_player = ?, initial_server = ?, serving_team = ?, serving_player_on_team = ?,
                team1_right_court = ?, team2_right_court = ?, between_sets = ?, point_log = ?, dommer_log = ?,
                match_start_time = ${startExpr},
                match_end_time = ${endExpr},
                version = version + 1${trykSet}
             WHERE court_id = ?${casClause}`,
            [...columnValues, ...startParams, ...trykParams, court.id, ...casParams]
        );

        if (result.affectedRows === 0) {
            const fresh = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
            return conflictResponse(fresh);
        }
    } else {
        const startExprInsert = startTimeIsNow ? 'NOW()'
            : hasExplicitStartTime ? '?'
            : (hasActivity ? 'NOW()' : 'NULL');
        const startParamsInsert = (hasExplicitStartTime && !startTimeIsNow) ? [mysqlStartTime] : [];
        try {
            await query(
                `INSERT INTO game_states (
                    court_id,
                    player1_name, player1_name2, player1_score, player1_games,
                    player2_name, player2_name2, player2_score, player2_games,
                    timer_seconds, deciding_game_switched,
                    rest_break_active, rest_break_seconds_left, rest_break_title,
                    rest_break_taken, rest_break_started_at, rest_break_duration, sides_manually_switched, sides_swapped, sets_to_win,
                    set_scores_history, match_completed,
                    serving_player, initial_server, serving_team, serving_player_on_team,
                    team1_right_court, team2_right_court, between_sets, point_log, dommer_log,
                    match_start_time, match_end_time, version${trykKolonner}
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${startExprInsert}, NULL, 1${trykVaerdier})`,
                [court.id, ...columnValues, ...startParamsInsert, ...trykParams]
            );
        } catch (error) {
            if (error && error.code === 'ER_DUP_ENTRY') {
                // To klienter oprettede tilstanden samtidig — den anden vandt
                const fresh = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
                return conflictResponse(fresh);
            }
            throw error;
        }
        // Banen har en ny række (ny kamp, "Fortsæt kampen", en tildeling): en
        // tidligere frigivet kamp må ikke tilbydes igen (rest af nr. 4)
        await glemFrigivetKamp(court.id);
    }

    // Et indtastet resultat hører kun til en afsluttet kamp — fortrydes den,
    // eller starter en ny, glemmes det
    if (!matchCompleted && existing && (existing.result_outcome || existing.result_winner || existing.result_history_id)) {
        // Fortrudt matchbold (samme kamp spiller videre): kampen er ikke afgjort
        // alligevel, så dens række i kamphistorikken slettes. Vindes den igen,
        // gemmes en ny — før gav det to rækker for samme kamp. En ny kamp
        // (isReset) beholder selvfølgelig den forriges række.
        if (existing.match_completed && !isReset && existing.result_history_id) {
            await query('DELETE FROM match_history WHERE id = ? AND court_id = ?',
                [existing.result_history_id, court.id]);
        }
        await query(
            'UPDATE game_states SET result_outcome = NULL, result_winner = NULL, result_history_id = NULL WHERE court_id = ?',
            [court.id]
        );
    }

    // badmintonplanner: resultatet gemmes, når en talt kamp bliver afgjort, og
    // rettes til 'unfinished', hvis afslutningen fortrydes
    const varAfsluttet = !!(existing && existing.match_completed);
    if (matchCompleted !== varAfsluttet) {
        let frisk = null;
        try {
            frisk = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
            await gemPlannerResultat(parseInt(courtId, 10), frisk, { kunHvisFindes: !matchCompleted });
        } catch (e) { console.error('Planner-resultat fejlede:', e.message); }

        // Holdkamp/turnering: kampen er netop afgjort — serveren melder selv
        // resultatet ind til delkampen/turneringskampen på banen, så det ikke
        // afhænger af, at tablettens eget kald når frem (taeller/resultatMelding.js)
        // Fra en QR-session kun en holdkamps delkamp — aldrig en turneringskamp (nr. 82)
        if (matchCompleted && frisk) {
            try { await meldAfgjortKamp(req, courtId, frisk, { kunHoldkamp: erQrSession(req.user) }); }
            catch (e) { console.error('Indmelding af kampresultat fejlede:', e.message); }
        }
        // Matchbolden er fortrudt (samme kamp spiller videre): kampen, der lige
        // blev meldt ind fra banen, står i gang igen (tablettens "Fortryd sidste
        // point" i 7 sekunder efter kampslut)
        if (!matchCompleted && varAfsluttet && !isReset) {
            try { await genaabnAfgjortKamp(req, courtId, existing, { kunHoldkamp: erQrSession(req.user) }); }
            catch (e) { console.error('Genåbning af kampen fejlede:', e.message); }
        }
    }

    // Auto-update court active status based on activity (unless skipped by admin)
    // Only set to active if there IS activity, never set to inactive
    // This allows admin to manually mark courts as active without gameplay interference
    if (!skipAutoActive && hasActivity) {
        await query('UPDATE courts SET is_active = TRUE WHERE id = ?', [court.id]);
    }

    // Update court's isDoubles setting if provided
    if (body.isDoubles !== undefined && typeof body.isDoubles === 'boolean') {
        await query('UPDATE courts SET is_doubles = ? WHERE id = ?', [body.isDoubles, court.id]);
    }

    // Update court's gameMode (21/30 vs 15/21) if provided — synker court-sidens
    // toggle med DB saa periodic sync ikke ruller den tilbage.
    if (body.gameMode !== undefined && (body.gameMode === '15' || body.gameMode === '21')) {
        await query('UPDATE courts SET game_mode = ? WHERE id = ?', [body.gameMode, court.id]);
    }

    // NB: QR-token'et slettes IKKE ved kampstart mere. Det bevares under hele
    // kampen, så en gæst der lukker browseren kan scanne QR'en på TV'et igen
    // og genoptage kampen med stillingen intakt. Token'et ryddes først når
    // banen nulstilles (DELETE) eller tildeles en holdkamp/turnering.
    // matchIsStarting bruges ikke længere her, men beholdes hvis anden logik
    // senere skal reagere på kampstart.
    void matchIsStarting;

    // Enheden der gemte, tæller nu banen (og giver lyd) — men kun når der
    // tælles en kamp. Navne, double/single eller valg af server gør ikke en
    // tablet til tæller (ellers spærrede den for QR-telefonen, der skal tælle).
    // En nulstilling glemmer tællerne, så ingen får "overtaget" om en gammel kamp.
    try {
        if (isReset) {
            await query(
                `UPDATE game_states SET taeller_id = NULL, taeller_navn = NULL, taeller_set_at = NULL,
                    forrige_taeller_id = NULL, forrige_taeller_navn = NULL, overtaget_at = NULL
                 WHERE court_id = ?`, [court.id]);
            // En kamp er slut (eller opgivet): koden til uret skifter
            if (existing && (existing.match_start_time || existing.match_completed)) {
                await nyUrKode(parseInt(courtId, 10));
            }
        } else if (taellerId && (hasActivity || (existing && existing.taeller_id === taellerId))) {
            await saetTaeller(req, court.id, existing, taellerId, body.taellerNavn);
        }
    } catch (e) { console.error('Kunne ikke registrere tælleren:', e.message); }

    const updatedRow = await queryOne('SELECT version FROM game_states WHERE court_id = ?', [court.id]);

    publishGameStateChange(req, courtId, 'update');

    return { status: 200, json: { success: true, version: updatedRow ? updatedRow.version : 1 } };
}

// En QR-session må ikke tælle eller rydde en bane, der spiller en
// turneringskamp (nr. 82). Tildelingen ugyldiggør banens QR-session, og et TV
// udsteder ikke en ny, så længe kampen står på banen — dette er
// sikkerhedsnettet, hvis en session alligevel findes. En holdkamps delkamp må
// telefonen gerne tælle (Jesper, 2026-11-13).
async function qrIkkeOfficielBane(req, res, next) {
    try {
        if (!erQrSession(req.user)) return next();
        if (await turneringPaaBane(parseInt(req.params.courtId, 10))) {
            return res.status(403).json({ error: 'QR-tælleren kan ikke bruges, mens banen spiller en turneringskamp' });
        }
        next();
    } catch (error) {
        next(error);
    }
}

router.put('/:courtId', requireWriteAuthInClubMode, kunEgenBane('courtId'), qrIkkeOfficielBane, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        // skipAutoActive: admins redigering må ikke gøre banen aktiv
        const r = await gemTilstand(req, req.params.courtId, req.body || {},
            { skipAutoActive: req.query.skipAutoActive === 'true' });
        res.status(r.status).json(r.json);
    } catch (error) {
        next(error);
    }
});

// POST /api/game-states/:courtId/taeller - livstegn fra tælleren, eller "Overtag"
// Body: { taellerId, taellerNavn, handling: 'ping' | 'overtag', batteri?: { niveau, lader } }
// Svar: { ejer, ledig, taeller: {navn, sekSidenLyd, aktiv} | null, overtagetFraDig }
// batteri gemmes kun fra klubbens egne tablets (fast adgangslink til en bane) —
// en privat telefon (QR-koden) eller uret sender det ikke, og det ignoreres.
router.post('/:courtId/taeller', requireWriteAuthInClubMode, kunEgenBane('courtId'), qrIkkeOfficielBane, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const body = req.body || {};
        const id = ejerskab.rensId(body.taellerId);
        if (!id) return res.status(400).json({ error: 'Ugyldigt tæller-id' });

        const court = await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [req.params.courtId]);
        if (!court) return res.status(404).json({ error: 'Bane ikke fundet' });

        if (body.batteri) {
            batteri.registrer(req.clubDbName || 'direct', req.user, {
                taellerId: id, bane: req.params.courtId, enhed: body.taellerNavn, batteri: body.batteri
            });
        }

        const hent = () => queryOne(
            `SELECT taeller_id, taeller_navn, taeller_set_at, forrige_taeller_id, forrige_taeller_navn,
                    match_start_time, match_completed
             FROM game_states WHERE court_id = ?`, [court.id]);
        let row = await hent();

        if (body.handling === 'overtag') {
            // Uden række er der intet at overtage — den første gemning gør enheden til tæller
            if (row) {
                // version + 1: en gemning fra den gamle tæller, der allerede er
                // undervejs, får 409 → prøver igen → 423, i stedet for at lande
                // efter at den nye har hentet stillingen (så tabtes et point)
                await saetTaeller(req, court.id, row, id, body.taellerNavn, { bumpVersion: true });
                row = await hent();
                // Den der tællede, får besked med det samme (via sin sync)
                publishGameStateChange(req, req.params.courtId, 'taeller');
            }
        } else if (row && row.taeller_id === id) {
            // updated_at = updated_at: et livstegn er ikke en ændring af stillingen.
            // updated_at er "sidst talt/gemt" (livestreamens "ingen har rørt kampen i
            // 30 minutter") — før flyttede livstegnet den hvert 10. sekund, så en
            // tablet, der bare stod tændt på en forladt kamp, så aktiv ud. Om
            // enheden lever, står i taeller_set_at (se scheduler: frigivelse efter 10 min).
            await query('UPDATE game_states SET taeller_set_at = UTC_TIMESTAMP(3), updated_at = updated_at WHERE court_id = ?', [court.id]);
            row = await hent();
        }

        res.json(ejerskab.status(row, id, Date.now()));
    } catch (error) {
        next(error);
    }
});

// POST /api/game-states/:courtId/result - Indtast resultatet i stedet for at tælle
//
// Til baner med en delkamp (holdkamp) eller turneringskamp, der ender med en skade
// eller W.O. — og til baner med en kamp fra badmintonplanner.dk, hvor der typisk ikke er en
// tæller: spillerne taster sættene bagefter (også en kamp, der blev stoppet
// før tid, fx 15-7 13-4) og vælger vinderen, eller registrerer walkover.
// Body: { sets: [[p1, p2], ...], winner: 1|2, walkover: bool, expectedVersion? }
// — set fra banens player1/player2, som tællersiden viser dem. Kan kaldes igen
// for at rette resultatet.
router.post('/:courtId/result', requireWriteAuthInClubMode, kunEgenBane('courtId'), qrIkkeOfficielBane, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const courtNumber = parseInt(req.params.courtId, 10);
        const court = await queryOne(
            `SELECT id, is_active, is_doubles, game_mode FROM courts WHERE court_number = ? AND ${synligBane()}`,
            [courtNumber]
        );
        if (!court) return res.status(404).json({ error: 'Bane ikke fundet' });

        let plannerKamp = null;
        try {
            plannerKamp = await queryOne('SELECT court_number FROM planner_court_assignments WHERE court_number = ?', [courtNumber]);
        } catch (e) { /* tabellen findes først efter migration 027 */ }
        // Holdkamp eller turnering: skade og W.O. meldes ind på kampen med det samme
        let kampType = null;
        if (!plannerKamp) {
            kampType = await queryOne(
                `SELECT 1 FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
                  WHERE g.court_number = ? AND g.status = 'active' AND tm.status = 'active' LIMIT 1`, [courtNumber])
                ? 'holdkamp' : await turneringPaaBane(courtNumber) ? 'turnering' : null;
            // En almindelig kamp med dommer: en spiller, der trækker sig, afslutter kampen
            const medDommer = !kampType && !erQrSession(req.user)
                && rensDommer((await queryOne('SELECT dommer_log FROM game_states WHERE court_id = ?', [court.id]))?.dommer_log)?.til;
            if (!kampType && !medDommer) {
                return res.status(409).json({ error: 'Der er ingen holdkamp eller turneringskamp i gang på banen', code: 'not_planner_court' });
            }
        }

        let gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
        if (!gs && kampType) {
            // En spiller, der ikke møder op: tabletten har endnu ikke gemt noget, så banen
            // får kampens navne først (side 1 til venstre, som tabletten sætter dem)
            const k = await kampensNavne(courtNumber);
            if (k) {
                court.is_doubles = k.erDouble ? 1 : 0;
                await query('UPDATE courts SET is_doubles = ? WHERE id = ?', [k.erDouble, court.id]);
                await query(
                    `INSERT IGNORE INTO game_states (court_id, player1_name, player1_name2, player2_name, player2_name2, version)
                     VALUES (?, ?, ?, ?, ?, 0)`,
                    [court.id, k.hold1[0], k.erDouble ? k.hold1[1] || null : null, k.hold2[0], k.erDouble ? k.hold2[1] || null : null]);
                gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
            }
        }
        if (!gs) return res.status(409).json({ error: 'Der er ingen kamp på banen', code: 'no_match' });

        const body = req.body || {};
        if (body.expectedVersion !== undefined && body.expectedVersion !== null &&
            Number(body.expectedVersion) !== (gs.version || 0)) {
            return res.status(409).json({
                error: 'Banens tilstand er ændret af en anden enhed',
                conflict: true,
                version: gs.version || 0,
                state: formatStateRow(gs, court)
            });
        }

        const v = validerIndtastning(body, court.game_mode);
        if (v.error) return res.status(422).json({ error: v.error, code: 'invalid_result' });
        const { sets, winner, walkover, outcome } = v.resultat;
        // En rettelse af resultatet flytter ikke sluttiden (match_end_time
        // COALESCE herunder): før forlængede hver rettelse kampens varighed i
        // kamphistorikken og statistikken (nr. 30)

        const navne = {
            player1Name: gs.player1_name, player1Name2: gs.player1_name2 || null,
            player2Name: gs.player2_name, player2Name2: gs.player2_name2 || null
        };
        const historik = sets.map(([a, b]) => ({ ...navne, score: `${a}-${b}` }));
        const [g1, g2] = vundneSaet(sets, court.game_mode);

        // Passer banens navne ikke til kampen, kan resultatet ikke meldes ind — sig det,
        // før noget gemmes, i stedet for at lade kampen stå uden resultat
        if (kampType) {
            const proeve = { ...gs, match_completed: 1, result_outcome: outcome, result_winner: winner, match_start_time: null };
            if (!await kanMeldesInd(courtNumber, proeve, !!court.is_doubles)) {
                return res.status(409).json({ error: 'Navnene på banen passer ikke til kampen. Lad admin indtaste resultatet.', code: 'names_mismatch' });
            }
        }

        const opdateret = await query(
            `UPDATE game_states SET
                player1_score = 0, player2_score = 0, player1_games = ?, player2_games = ?,
                set_scores_history = ?, match_completed = TRUE,
                result_outcome = ?, result_winner = ?,
                rest_break_active = FALSE, rest_break_seconds_left = 0, between_sets = FALSE,
                match_start_time = COALESCE(match_start_time, NOW()),
                match_end_time = COALESCE(match_end_time, NOW()),
                version = version + 1
             WHERE court_id = ? AND version = ?`,
            [g1, g2, JSON.stringify(historik), outcome, winner, court.id, gs.version || 0]
        );
        // Compare-and-swap mod den version vi læste: to enheder der indtaster
        // samtidigt ville ellers begge se result_history_id = NULL og hver lave
        // sin række i kamphistorikken. Den sidste får 409 og læser forfra.
        if (!opdateret.affectedRows) {
            const nyeste = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
            return res.status(409).json({
                error: 'Banens tilstand er ændret af en anden enhed',
                conflict: true,
                version: (nyeste && nyeste.version) || 0,
                state: nyeste ? formatStateRow(nyeste, court) : null
            });
        }
        await query('UPDATE courts SET is_active = TRUE WHERE id = ?', [court.id]);
        await query('DELETE FROM last_finished_matches WHERE court_id = ?', [court.id]);

        // Kamphistorik — en rettelse opdaterer samme række i stedet for at lave en dublet
        const frisk = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
        const erDouble = !!court.is_doubles;
        const sideNavn = (n1, n2) => (erDouble && n2 && !/^Makker [12]$/.test(n2) ? `${n1} & ${n2}` : n1).slice(0, 100);
        const s1 = sideNavn(gs.player1_name, gs.player1_name2);
        const s2 = sideNavn(gs.player2_name, gs.player2_name2);
        const vinderSaet = winner === 1 ? g1 : g2, taberSaet = winner === 1 ? g2 : g1;
        const historikTekst = walkover ? 'Walkover'
            : historik.map(h => `${s1} ${h.score} ${s2}`).join(', ') + (outcome === 'ended_early' ? ' (afsluttet før tid)' : '');
        const felter = [
            winner === 1 ? s1 : s2,
            winner === 1 ? s2 : s1,
            walkover ? 'W.O.' : `${vinderSaet}-${taberSaet}`,
            varighedTekst(frisk.match_start_time, frisk.match_end_time) || '00:00',
            historikTekst
        ];
        // Turneringskampe står kun under Turnering, ikke i kamphistorikken (som talte kampe)
        if (kampType) {
            try { await meldAfgjortKamp(req, courtNumber, frisk, { erDouble, indtastet: true, kunHoldkamp: erQrSession(req.user) }); }
            catch (e) { console.error('Indmelding af det indtastede resultat fejlede:', e.message); }
        }
        let historyId = gs.result_history_id || null;
        if (historyId) {
            const r = await query(
                'UPDATE match_history SET winner_name = ?, loser_name = ?, games_won = ?, duration = ?, set_scores = ? WHERE id = ?',
                [...felter, historyId]
            );
            if (!r.affectedRows) historyId = null; // rækken er slettet i mellemtiden
        }
        if (!historyId && kampType !== 'turnering') {
            const r = await query(
                `INSERT INTO match_history (court_id, winner_name, loser_name, games_won, duration, set_scores)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [court.id, ...felter]
            );
            historyId = r.insertId;
            // Talt undervejs og stoppet før tid: sedlen viser de point, der blev talt
            await gemSeddel('enkelt', historyId, seddelFraBane(frisk, { erDouble, gameMode: court.game_mode }));
        }
        await query('UPDATE game_states SET result_history_id = ? WHERE court_id = ?', [historyId, court.id]);

        try { await gemPlannerResultat(courtNumber, frisk); }
        catch (e) { console.error('Planner-resultat fejlede:', e.message); }

        publishGameStateChange(req, courtNumber, 'update');

        res.json({
            success: true,
            outcome,
            version: frisk.version,
            state: formatStateRow(frisk, { ...court, is_active: true })
        });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/game-states/:courtId - Reset court (public - used during gameplay)
router.delete('/:courtId', requireWriteAuthInClubMode, kunEgenBane('courtId'), qrIkkeOfficielBane, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const { courtId } = req.params;

        // Get court by court_number
        const court = await queryOne(`SELECT id, is_doubles FROM courts WHERE court_number = ? AND ${synligBane()}`, [courtId]);

        if (!court) {
            return res.status(404).json({ error: 'Bane ikke fundet' });
        }

        // Hvis en kamp er afsluttet (mindst én side vandt 2 sæt eller match_completed=true),
        // gem et snapshot så TV kan vise resultatet i et par minutter efter Ryd bane.
        const existing = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);

        // badmintonplanner: en talt kamp, der ryddes før den er afgjort, afleveres
        // som 'unfinished' (afsluttede kampe har allerede deres resultat)
        if (kampIGang(existing)) {
            try { await gemPlannerResultat(parseInt(courtId, 10), existing); }
            catch (e) { console.error('Planner-resultat fejlede:', e.message); }
        }

        if (existing) {
            const finished = !!existing.match_completed ||
                             existing.player1_games >= 2 ||
                             existing.player2_games >= 2;

            if (finished) await gemSidsteAfsluttedeKamp(court.id, existing);
        }

        // En afgjort kamp, hvis delkamp/turneringskamp stadig står som i gang
        // (indmeldingen nåede ikke frem), meldes ind nu — ellers satte linjerne
        // herunder den tilbage til "afventer", og resultatet var væk.
        // FØR banen nulstilles (nr. 71): nulstillingen sætter is_doubles = FALSE,
        // og en afgjort double blev så aldrig genkendt som sin double-delkamp
        // Fra en QR-session kun en holdkamps delkamp (nr. 82)
        if (existing && existing.match_completed) {
            try { await meldAfgjortKamp(req, courtId, existing, { erDouble: !!court.is_doubles, indtastet: true, kunHoldkamp: erQrSession(req.user) }); }
            catch (e) { console.error('Indmelding af kampresultat fejlede:', e.message); }
        }

        // Delete game state
        await query('DELETE FROM game_states WHERE court_id = ?', [court.id]);
        // Banen er ryddet med vilje: en frigivet kamp skal ikke tilbydes igen
        await glemFrigivetKamp(court.id);

        // Set court to inactive and reset doubles mode
        await query('UPDATE courts SET is_active = FALSE, is_doubles = FALSE WHERE id = ?', [court.id]);

        // Frigiv aktive tildelinger fra holdkamp/turnering — ellers vil court-sidens
        // næste sync re-binde den samme tildeling og bringe navnene tilbage straks
        // efter at admin har trykket Nulstil bane. Kun status='active' rammes; en
        // 'finished' kamp må ikke nedgraderes til 'pending'.
        try {
            await query(
                `UPDATE team_match_games
                 SET status = 'pending', court_number = NULL, started_at = NULL
                 WHERE court_number = ? AND status = 'active'`,
                [parseInt(courtId, 10)]
            );
        } catch (e) { console.error('Failed to release team_match_games on court reset:', e); }
        try {
            await query(
                `UPDATE tournament_matches
                 SET status = 'pending', court_number = NULL, started_at = NULL
                 WHERE court_number = ? AND status = 'active'`,
                [parseInt(courtId, 10)]
            );
        } catch (e) { console.error('Failed to release tournament_matches on court reset:', e); }

        // badmintonplanner-tildeling på banen fjernes, så rundedata ikke bliver
        // hængende på en bane admin har ryddet (ny runde skriver den igen)
        try {
            await query('DELETE FROM planner_court_assignments WHERE court_number = ?', [parseInt(courtId, 10)]);
        } catch (e) { /* tabellen findes først efter migration 027 */ }

        // Livestream: kampen, der blev startet på tabletten, er væk — den næste
        // sendes ikke (et "Start livestream" lige før Ryd banen gælder stadig)
        try {
            await query('UPDATE court_streams SET manual_since = NULL WHERE court_number = ?', [parseInt(courtId, 10)]);
        } catch (e) { /* kolonnen findes først efter migration 034 */ }

        // Invalidér eventuelle aktive QR-tokens — næste TV-request genererer en ny
        try { await invalidateCourtTokens(parseInt(courtId, 10)); } catch (e) { console.error('Token invalidation failed:', e); }

        publishGameStateChange(req, courtId, 'reset');

        // Kampen var færdig: står der en turneringskamp i kø til banen, kommer den
        // på nu (tablettens "Start næste kamp", admins "Frigiv banen"). En kamp,
        // der afbrydes (Nulstil midt i kampen), sætter ikke køen i gang
        if (existing && existing.match_completed && !erQrSession(req.user)) {
            await saetNaesteKampPaa(parseInt(courtId, 10), req);
        }

        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
module.exports.gemTilstand = gemTilstand;
module.exports.formatStateRow = formatStateRow;
module.exports.hentFrigivetKamp = hentFrigivetKamp;

module.exports.pauseSekunderTilbage = pauseSekunderTilbage;
module.exports.pauseStartetVed = pauseStartetVed;
