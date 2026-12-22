/**
 * API for badmintonplanner.dk.
 *
 * badmintonplanner.dk sender én "runde" pr. rundestart på en træningsaften:
 * spillernavne pr. bane. Navnene skrives ind på banerne (game_states), så TV
 * og oversigt viser dem præcis som når admin tildeler en kamp — og tælles der
 * på en bane, kører tælleren som i dag. Baner i tokenets baneliste som IKKE er
 * med i runden ryddes, så gamle navne ikke bliver hængende.
 *
 * Adgang: Bearer <API-nøgle> (oprettes under fanen Badmintonplanner). Klubben
 * afgøres af Host-headeren (tenant-middleware), og nøglen slås op i klubbens
 * egen database — en nøgle kan derfor aldrig ramme en anden klub. Uden for
 * klubbens ugentlige tidsvinduer svares 403 uanset indhold.
 *
 * Alle kald logges i planner_log (fanen har en "Vis log"-knap til fejlsøgning).
 *
 * Routes:
 *   POST /api/integrations/planned-round
 *   GET  /api/integrations/status
 *   GET  /api/integrations/results   (talte og indtastede resultater)
 */
const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { synligBane } = require('../config/baner');
const { glemFrigivetKamp } = require('../config/frigivneKampe');
const { currentTenant } = require('../config/tenantPools');
const { invalidateCourtTokens } = require('./matchSessionTokens');
const { publishGameStateChange } = require('../events/gameStateEvents');
const { plannerTokenLimiter, plannerIpLimiter, klientIp, graenseIp } = require('../middleware/rateLimiter');
const { varighedTekst } = require('../config/matchTiming');
const { seddelFraBane, gemSeddel } = require('../config/dommerseddel');
const tid = require('../config/plannerTid');
const { danskVaeggurTilUtc } = require('./importHoldkamp');

const ENDPOINT_STI = '/api/integrations/planned-round';
const LOG_MAKS = 200;

// ---------- Hjælpere ----------

async function hentConfig() {
    const row = await queryOne(`SELECT setting_value FROM settings WHERE setting_key = 'planner_config'`);
    if (!row || !row.setting_value) return tid.tomConfig();
    try {
        const n = tid.normaliserConfig(JSON.parse(row.setting_value));
        return n.value || tid.tomConfig();
    } catch {
        return tid.tomConfig();
    }
}

async function gemConfig(config) {
    const json = JSON.stringify(config);
    await query(
        `INSERT INTO settings (setting_key, setting_value) VALUES ('planner_config', ?)
         ON DUPLICATE KEY UPDATE setting_value = ?`,
        [json, json]
    );
}

// Event-hub'en er keyet på tenant; uden et rigtigt req (scheduler) laver vi et
// req-lignende objekt ud fra den aktuelle tenant-kontekst.
function eventReq() {
    const t = currentTenant();
    return { clubDbName: t === 'direct' ? null : t };
}

async function gemLog({ req, tokenName, endpoint, status, roundId, label, matchCount, result, error }) {
    try {
        const r = await query(
            `INSERT INTO planner_log (token_name, ip, endpoint, http_status, round_id, label, match_count, result_json, error_text)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                tokenName || null,
                req ? klientIp(req).slice(0, 64) : null,
                endpoint,
                status,
                roundId || null,
                label || null,
                matchCount === undefined ? null : matchCount,
                result ? JSON.stringify(result) : null,
                error ? String(error).slice(0, 255) : null
            ]
        );
        await query(
            `DELETE FROM planner_log WHERE id NOT IN (
                SELECT id FROM (SELECT id FROM planner_log ORDER BY id DESC LIMIT ${LOG_MAKS}) x)`
        );
        return r && r.insertId;
    } catch (e) {
        console.error('planner_log fejlede:', e.message);
        return null;
    }
}

// Kald uden gyldig nøgle (nr. 94): loggen har et fast loft (LOG_MAKS), så en
// strøm af forkerte kald skyllede de nyttige linjer væk. Nu én linje pr.
// adresse (IPv6 pr. /64) pr. time i klubbens log; de følgende kald tælles i
// den samme linje.
const AFVIST_VINDUE_MS = 60 * 60 * 1000;
const AFVIST_TEKST = 'Ugyldig eller tilbagekaldt API-nøgle';
const _afviste = new Map(); // "klub|adresse" -> { id, antal, start }

async function logAfvist(req, nu = Date.now()) {
    const noegle = `${req.clubDbName || currentTenant() || 'direct'}|${graenseIp(req)}`;
    const f = _afviste.get(noegle);
    if (f && f.id && nu - f.start < AFVIST_VINDUE_MS) {
        f.antal++;
        try {
            await query('UPDATE planner_log SET error_text = ? WHERE id = ?',
                [`${AFVIST_TEKST} — ${f.antal} afviste kald fra adressen den seneste time`, f.id]);
        } catch (e) {
            console.error('planner_log fejlede:', e.message);
        }
        return;
    }
    if (_afviste.size > 1000) {
        for (const [k, v] of _afviste) if (nu - v.start >= AFVIST_VINDUE_MS) _afviste.delete(k);
    }
    const id = await gemLog({ req, endpoint: req.path, status: 401, error: AFVIST_TEKST });
    _afviste.set(noegle, { id, antal: 1, start: nu });
}

function parseSetScores(raw) {
    if (!raw) return [];
    if (typeof raw === 'string') { try { return JSON.parse(raw); } catch { return []; } }
    return Array.isArray(raw) ? raw : [];
}

function erDefaultMakker(n) {
    return !n || /^Makker [12]$/.test(n);
}

// Tælles der på banen lige nu? Navne alene tæller IKKE — kun point/sæt.
function kampIGang(gs) {
    return !!gs && !gs.match_completed &&
        (gs.player1_score > 0 || gs.player2_score > 0 || gs.player1_games > 0 || gs.player2_games > 0);
}

/** Det der stod på banen før skiftet — sendes tilbage som `previous`. */
function tidligereTilstand(gs, court) {
    if (!gs) return null;
    const navn = (a, b) => (court.is_doubles && !erDefaultMakker(b)) ? `${a} / ${b}` : a;
    const saet = parseSetScores(gs.set_scores_history).map(s => (typeof s === 'string' ? s : s.score)).filter(Boolean);
    if (!gs.match_completed && (gs.player1_score > 0 || gs.player2_score > 0)) {
        saet.push(`${gs.player1_score}-${gs.player2_score}`);
    }
    return {
        side1: navn(gs.player1_name, gs.player1_name2),
        side2: navn(gs.player2_name, gs.player2_name2),
        sets: `${gs.player1_games || 0}-${gs.player2_games || 0}`,
        score: saet.join(', '),
        completed: !!gs.match_completed,
        counted: kampIGang(gs) || !!gs.match_completed
    };
}

/**
 * En talt kamp med mindst ét færdigt sæt, som overskrives eller ryddes,
 * gemmes i Kamphistorik så resultatet ikke går tabt. Færdigspillede kampe har
 * bane-siden allerede gemt selv — dem rører vi ikke.
 */
async function gemAfbrudtIKamphistorik(courtPk, gs, court) {
    if (!kampIGang(gs) || (gs.player1_games === 0 && gs.player2_games === 0)) return false;
    const navn = (a, b) => (court.is_doubles && !erDefaultMakker(b)) ? `${a} / ${b}` : a;
    const s1 = navn(gs.player1_name, gs.player1_name2);
    const s2 = navn(gs.player2_name, gs.player2_name2);
    const forende1 = gs.player1_games >= gs.player2_games;
    const saetTekst = parseSetScores(gs.set_scores_history).map(s => {
        if (typeof s === 'string') return s;
        return `${s.player1Name}${s.player1Name2 && !erDefaultMakker(s.player1Name2) ? ' / ' + s.player1Name2 : ''} ${s.score} ${s.player2Name}${s.player2Name2 && !erDefaultMakker(s.player2Name2) ? ' / ' + s.player2Name2 : ''}`;
    }).join(', ');
    const r = await query(
        `INSERT INTO match_history (court_id, winner_name, loser_name, games_won, duration, set_scores)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
            courtPk,
            forende1 ? s1 : s2,
            forende1 ? s2 : s1,
            forende1 ? `${gs.player1_games}-${gs.player2_games}` : `${gs.player2_games}-${gs.player1_games}`,
            varighedTekst(gs.match_start_time, new Date()) || '00:00',
            saetTekst || null
        ]
    );
    await gemSeddel('enkelt', r.insertId, seddelFraBane(gs, { erDouble: !!court.is_doubles, gameMode: court.game_mode }));
    return true;
}

// ---------- Resultater til badmintonplanner ----------

/**
 * Gemmer (eller retter) resultatet for banens planner-kamp ud fra banens
 * game_state-række. Alt udledes af rækken, så talte og indtastede kampe går
 * samme vej:
 *   - match_completed + result_outcome  → indtastet (ended_early/walkover/completed)
 *   - match_completed uden              → talt færdig ('completed', vinder efter sæt)
 *   - ellers                            → 'unfinished' (talt, men afbrudt)
 * Sættene vendes, så side1/side2 er badmintonplanners sider — på banen bytter
 * spillerne plads mellem sættene. Returnerer false hvis banen ikke har en
 * planner-kamp. kunHvisFindes: ret kun et eksisterende resultat (bruges når en
 * afsluttet kamp fortrydes — så opretter hvert point ikke et resultat).
 */
async function gemPlannerResultat(courtNumber, gs, { kunHvisFindes = false } = {}) {
    if (!gs) return false;
    const a = await queryOne(
        `SELECT a.*, r.id AS round_pk, r.round_id AS round_ref, r.sequence, r.label, r.token_id
           FROM planner_court_assignments a JOIN planner_rounds r ON r.id = a.round_id
          WHERE a.court_number = ?`,
        [courtNumber]
    );
    if (!a) return false;
    if (kunHvisFindes) {
        const fandtes = await queryOne('SELECT id FROM planner_results WHERE round_pk = ? AND court_number = ?', [a.round_pk, courtNumber]);
        if (!fandtes) return false;
    }

    // Hvilken planner-side står et navn på? 1, 2 eller null (navnet er rettet på banen)
    const side1 = [a.side1_player1, a.side1_player2].filter(Boolean);
    const side2 = [a.side2_player1, a.side2_player2].filter(Boolean);
    const sideFor = (navn) => side1.includes(navn) ? 1 : side2.includes(navn) ? 2 : null;
    // Står banens "player1" på planner-side 1? Kan navnet ikke genkendes, antages det
    const slot1ErSide1 = sideFor(gs.player1_name) !== 2 && sideFor(gs.player2_name) !== 1;

    const saet = [];
    for (const s of parseSetScores(gs.set_scores_history)) {
        const raw = typeof s === 'string' ? s : s.score;
        const [x, y] = String(raw || '').split('-').map(n => parseInt(n, 10));
        if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
        let ret = slot1ErSide1;
        if (typeof s === 'object' && s.player1Name) {
            const side = sideFor(s.player1Name);
            if (side) ret = side === 1;
        }
        saet.push(ret ? { side1: x, side2: y } : { side1: y, side2: x });
    }

    let outcome, winnerSlot = null;
    if (gs.match_completed) {
        outcome = gs.result_outcome || 'completed';
        winnerSlot = gs.result_winner ||
            (gs.player1_games === gs.player2_games ? null : (gs.player1_games > gs.player2_games ? 1 : 2));
    } else {
        outcome = 'unfinished';
        // Det igangværende sæt tages med, så badmintonplanner kan se stillingen
        if (gs.player1_score > 0 || gs.player2_score > 0) {
            saet.push(slot1ErSide1
                ? { side1: gs.player1_score, side2: gs.player2_score }
                : { side1: gs.player2_score, side2: gs.player1_score });
        }
    }
    const winner = winnerSlot ? (slot1ErSide1 ? winnerSlot : 3 - winnerSlot) : null;
    const source = gs.result_outcome ? 'entered' : 'counted';

    await query(
        `INSERT INTO planner_results
            (round_pk, token_id, round_ref, round_sequence, round_label, match_ref, court_number,
             side1_player1, side1_player2, side2_player1, side2_player2,
             outcome, winner, sets_json, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE outcome = VALUES(outcome), winner = VALUES(winner),
             sets_json = VALUES(sets_json), source = VALUES(source)`,
        [a.round_pk, a.token_id, a.round_ref, a.sequence, a.label, a.match_ref || null, courtNumber,
         a.side1_player1, a.side1_player2, a.side2_player1, a.side2_player2,
         outcome, winner, JSON.stringify(saet), source]
    );
    return true;
}

/** Et resultat som badmintonplanner.dk får det. */
function resultatTilApi(r) {
    let sets = [];
    try { sets = JSON.parse(r.sets_json) || []; } catch { /* tomt */ }
    const iso = d => (d ? new Date(d).toISOString() : null);
    return {
        resultId: r.id,
        roundId: r.round_ref,
        sequence: r.round_sequence,
        label: r.round_label,
        matchId: r.match_ref,
        courtNumber: r.court_number,
        side1: [r.side1_player1, r.side1_player2 || null],
        side2: [r.side2_player1, r.side2_player2 || null],
        status: r.outcome,
        winner: r.winner || null,
        sets,
        source: r.source,
        recordedAt: iso(r.created_at),
        updatedAt: iso(r.updated_at)
    };
}

/** "2026-09-24" → [start, slut) i UTC for den danske kalenderdag. */
function danskDagTilUtc(dato) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dato || ''));
    if (!m) return null;
    const aar = Number(m[1]), maaned = Number(m[2]) - 1, dag = Number(m[3]);
    const start = danskVaeggurTilUtc(aar, maaned, dag, 0, 0);
    const naeste = new Date(Date.UTC(aar, maaned, dag + 1));
    const slut = danskVaeggurTilUtc(naeste.getUTCFullYear(), naeste.getUTCMonth(), naeste.getUTCDate(), 0, 0);
    if (isNaN(start.getTime()) || isNaN(slut.getTime())) return null;
    return [start, slut];
}

const RESULTAT_GRAENSE = 500;
const RESULTAT_MAKS = 1000;

// Frigiv holdkamp-/turneringstildelinger på banen (som "Ryd bane" gør) —
// ellers re-binder bane-siden dem og navnene kommer tilbage.
// Hver frigivelse for sig, som i "Ryd bane": et manglende skema-element på én
// klub (fx turneringstabeller, se migration 028) må ikke vælte hele runden.
async function frigivTildelinger(courtNumber) {
    try {
        await query(`UPDATE team_match_games SET status = 'pending', court_number = NULL, started_at = NULL
                     WHERE court_number = ? AND status = 'active'`, [courtNumber]);
    } catch (e) { console.error('Planner: frigivelse af holdkamp-delkamp fejlede:', e.message); }
    try {
        await query(`UPDATE tournament_matches SET status = 'pending', court_number = NULL, started_at = NULL
                     WHERE court_number = ? AND status = 'active'`, [courtNumber]);
    } catch (e) { console.error('Planner: frigivelse af turneringskamp fejlede:', e.message); }
}

/** Skriv rundens navne på banen — frisk game_state, banen aktiv, ingen snapshot. */
async function visNavne(court, m) {
    const erDouble = !!(m.side1[1] || m.side2[1]);
    await query('DELETE FROM game_states WHERE court_id = ?', [court.id]);
    await glemFrigivetKamp(court.id);   // ryddet med vilje (rest af nr. 4)
    await query(
        `INSERT INTO game_states (court_id, player1_name, player1_name2, player2_name, player2_name2)
         VALUES (?, ?, ?, ?, ?)`,
        [court.id, m.side1[0], m.side1[1] || 'Makker 1', m.side2[0], m.side2[1] || 'Makker 2']
    );
    await query('UPDATE courts SET is_active = TRUE, is_doubles = ? WHERE id = ?', [erDouble, court.id]);
    await query('DELETE FROM last_finished_matches WHERE court_id = ?', [court.id]);
    await frigivTildelinger(court.court_number);
    try { await invalidateCourtTokens(court.court_number); } catch (e) { console.error('QR-token oprydning fejlede:', e.message); }
    publishGameStateChange(eventReq(), court.court_number, 'update');
}

/** Ryd banen helt (tilbage til sponsor-slideshow). */
async function rydBane(court) {
    await query('DELETE FROM game_states WHERE court_id = ?', [court.id]);
    await glemFrigivetKamp(court.id);   // ryddet med vilje (rest af nr. 4)
    await query('UPDATE courts SET is_active = FALSE, is_doubles = FALSE WHERE id = ?', [court.id]);
    await query('DELETE FROM last_finished_matches WHERE court_id = ?', [court.id]);
    await frigivTildelinger(court.court_number);
    try { await invalidateCourtTokens(court.court_number); } catch (e) { console.error('QR-token oprydning fejlede:', e.message); }
    publishGameStateChange(eventReq(), court.court_number, 'reset');
}

/**
 * Anvender en valideret runde på de tilladte baner.
 * Returnerer results-listen (status pr. bane).
 */
async function anvendRunde(runde, tilladteBaner) {
    const results = [];
    const pr = new Map(runde.matches.map(m => [m.courtNumber, m]));
    const tilladt = new Set(tilladteBaner);

    // Baner i runden som klubben ikke har åbnet for i dag
    for (const m of runde.matches) {
        if (!tilladt.has(m.courtNumber)) {
            results.push({ courtNumber: m.courtNumber, status: 'rejected', reason: 'court_not_allowed', previous: null });
        }
    }

    for (const courtNumber of [...tilladt].sort((a, b) => a - b)) {
        const m = pr.get(courtNumber) || null;
        const court = await queryOne(`SELECT id, court_number, is_active, is_doubles FROM courts WHERE court_number = ? AND ${synligBane()}`, [courtNumber]);
        if (!court) {
            if (m) results.push({ courtNumber, status: 'rejected', reason: 'court_not_found', previous: null });
            continue;
        }
        const gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
        const previous = tidligereTilstand(gs, court);

        // Samme kamp som banen allerede har fra en tidligere runde, og den er
        // ikke spillet færdig (nr. 76): et genforsøg med hele runden må ikke
        // nulstille den — heller ikke, hvis der tælles på den. Banen og dens
        // tildeling bliver stående, så resultatet når frem som før.
        if (m && gs && !gs.match_completed) {
            const a = await queryOne(
                `SELECT side1_player1, side1_player2, side2_player1, side2_player2
                   FROM planner_court_assignments WHERE court_number = ?`, [courtNumber]);
            if (a && sammeKamp(a, m)) {
                results.push({ courtNumber, status: 'shown', unchanged: true, previous });
                continue;
            }
        }

        if (kampIGang(gs) && !runde.forceNewMatch) {
            results.push({ courtNumber, status: 'rejected', reason: 'match_in_progress', previous });
            continue;
        }
        if (gs) await gemAfbrudtIKamphistorik(court.id, gs, court);
        // En talt, ikke afsluttet kamp fra forrige runde afleveres som 'unfinished'
        // (afsluttede kampe har allerede deres resultat)
        if (kampIGang(gs)) {
            try { await gemPlannerResultat(courtNumber, gs); } catch (e) { console.error('Planner-resultat fejlede:', e.message); }
        }

        if (m) {
            await visNavne(court, m);
            results.push({ courtNumber, status: 'shown', previous });
        } else {
            if (gs || court.is_active) await rydBane(court);
            results.push({ courtNumber, status: 'cleared', previous });
        }
    }
    return results;
}

// Har banen allerede netop denne kamp? (samme fire pladser; tomme makkere ens)
function sammeKamp(a, m) {
    const n = (x) => x || null;
    return n(a.side1_player1) === n(m.side1[0]) && n(a.side1_player2) === n(m.side1[1])
        && n(a.side2_player1) === n(m.side2[0]) && n(a.side2_player2) === n(m.side2[1]);
}

// Baner, hvis tildeling fra en tidligere runde skal blive stående (nr. 76):
// afvist fordi der tælles (forceNewMatch: false), eller uændret samme kamp.
function beholdTildeling(results) {
    return results
        .filter(x => (x.status === 'rejected' && x.reason === 'match_in_progress') || (x.status === 'shown' && x.unchanged))
        .map(x => x.courtNumber);
}

/** Gem runden som "aktuel runde" (kun én ad gangen) med bane-tildelinger. */
async function gemRunde(runde, tokenId, results) {
    // Én aktuel runde PR. NØGLE: to nøgler kan dele en aften på hver sine baner
    // uden at overskrive hinandens rundedata (label, udskiftere, noter).
    // Nøglens tidligere runder slettes — men en bane, der beholder sin kamp
    // (beholdTildeling), beholder også sin tildeling og den runde, den hører
    // til. Før slettede runden den med (ON DELETE CASCADE), og kampen, der blev
    // talt færdig bagefter, gav aldrig et resultat til badmintonplanner (nr. 76).
    const behold = beholdTildeling(results);
    await query(
        `DELETE a FROM planner_court_assignments a JOIN planner_rounds r ON r.id = a.round_id
          WHERE (r.token_id = ? OR r.token_id IS NULL)${behold.length ? ` AND a.court_number NOT IN (${behold.map(() => '?').join(', ')})` : ''}`,
        [tokenId, ...behold]);
    await query(
        `DELETE FROM planner_rounds WHERE (token_id = ? OR token_id IS NULL)
            AND id NOT IN (SELECT round_id FROM planner_court_assignments)`, [tokenId]);
    const naeste = runde.nextRoundStartsAt ? tid.klokkeslaetIDagTilUtc(runde.nextRoundStartsAt) : null;
    const r = await query(
        `INSERT INTO planner_rounds (round_id, sequence, label, note, next_round_at, token_id, result_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [runde.roundId, runde.sequence, runde.label || null, runde.note || null,
         naeste ? naeste.toISOString().slice(0, 19).replace('T', ' ') : null,
         tokenId, JSON.stringify(results)]
    );
    // En uændret bane (unchanged) har stadig sin gamle tildeling — den røres ikke
    const vist = new Set(results.filter(x => x.status === 'shown' && !x.unchanged).map(x => x.courtNumber));
    for (const m of runde.matches) {
        if (!vist.has(m.courtNumber)) continue;
        await query(
            `INSERT INTO planner_court_assignments
                (court_number, round_id, side1_player1, side1_player2, side2_player1, side2_player2, substitutes, note, match_ref)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [m.courtNumber, r.insertId, m.side1[0], m.side1[1], m.side2[0], m.side2[1],
             m.substitutes.length ? JSON.stringify(m.substitutes) : null, m.note || null, m.matchId || null]
        );
    }
    return r.insertId;
}

/**
 * Kaldes hvert minut af scheduler'en. Er der en runde på skærmene, men
 * vinduet er lukket (eller integrationen slået fra), ryddes planner-banerne
 * så klubben er tilbage i normal drift. En bane hvor der tælles, får lov at
 * spille færdig — den rydder inaktivitets- og midnats-oprydningen som i dag.
 */
async function plannerVindueLuk() {
    const runder = await query('SELECT id, token_id FROM planner_rounds ORDER BY id');
    if (!runder.length) return;
    const config = await hentConfig();
    for (const runde of runder) {
        // Vinduet vurderes for den nøgle der sendte runden: er dens tidsrum forbi
        // (eller nøglen tilbagekaldt), ryddes dens baner — også selv om en anden
        // nøgle har et åbent tidsrum og endnu ikke har sendt sin første runde.
        const token = runde.token_id
            ? await queryOne('SELECT id, name FROM planner_tokens WHERE id = ? AND is_active = 1', [runde.token_id])
            : null;
        if (token && tid.aabneBaner(config, new Date(), token.id).aaben) continue;

        const baner = await query('SELECT court_number FROM planner_court_assignments WHERE round_id = ?', [runde.id]);
        const ryddet = [];
        for (const { court_number } of baner) {
            const court = await queryOne(`SELECT id, court_number, is_active, is_doubles FROM courts WHERE court_number = ? AND ${synligBane()}`, [court_number]);
            if (!court) continue;
            const gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
            if (kampIGang(gs)) continue;
            if (gs || court.is_active) await rydBane(court);
            ryddet.push(court_number);
        }
        await query('DELETE FROM planner_rounds WHERE id = ?', [runde.id]);
        await gemLog({
            endpoint: 'auto-clear', status: 200, tokenName: token ? token.name : null, matchCount: ryddet.length,
            result: { cleared: ryddet },
            error: !config.enabled ? 'Integration slået fra — baner ryddet'
                : !token ? 'Nøglen er tilbagekaldt — baner ryddet'
                : 'Tidsrum slut — baner ryddet'
        });
    }
}

/**
 * Den aktuelle runde til visning på TV og oversigt (fase 2), eller null.
 * { label, note, nextRoundAt (ISO/UTC), receivedAt, courts: { [nr]: { substitutes, note } } }
 */
async function hentPlannerVisning() {
    // Der kan være én runde pr. nøgle samtidig (to hold deler aftenen på hver
    // sine baner). Hver bane bærer sin egen rundes label/note/næste runde;
    // topniveau (oversigtens banner) er den senest modtagne runde.
    const runder = await query(
        'SELECT id, label, note, next_round_at, received_at FROM planner_rounds ORDER BY id DESC'
    );
    if (!runder.length) return null;
    const rows = await query(
        `SELECT a.court_number, a.substitutes, a.note, a.round_id
           FROM planner_court_assignments a`
    );
    const iso = d => (d ? new Date(d).toISOString() : null);
    const prRunde = new Map(runder.map(r => [r.id, r]));
    const courts = {};
    for (const a of rows) {
        const r = prRunde.get(a.round_id);
        if (!r) continue;
        let subs = [];
        if (a.substitutes) { try { subs = JSON.parse(a.substitutes) || []; } catch { /* tomt */ } }
        courts[a.court_number] = {
            substitutes: subs, note: a.note || '',
            label: r.label || '', roundNote: r.note || '', nextRoundAt: iso(r.next_round_at),
            round: r.id
        };
    }
    const r = runder[0];
    return {
        label: r.label || '',
        note: r.note || '',
        nextRoundAt: iso(r.next_round_at),
        receivedAt: iso(r.received_at),
        courts
    };
}

/** Planner-blokken for én bane (til game-state-svaret), eller null. */
function plannerForBane(visning, courtNumber) {
    if (!visning) return null;
    const c = visning.courts[courtNumber];
    if (!c) return null;
    return {
        label: c.label,
        note: c.roundNote,
        nextRoundAt: c.nextRoundAt,
        substitutes: c.substitutes,
        courtNote: c.note,
        // Vores id for runden — nyt ved hver runde (TV'et henter så en ny QR-kode,
        // fordi runden lukker banens QR-session)
        round: c.round
    };
}

// ---------- Middleware ----------

async function plannerAuth(req, res, next) {
    try {
        const h = req.headers.authorization || '';
        const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
        const row = /^[a-f0-9]{64}$/.test(token)
            ? await queryOne('SELECT id, name FROM planner_tokens WHERE token = ? AND is_active = 1', [token])
            : null;
        if (!row) {
            await logAfvist(req);
            return res.status(401).json({ error: 'Ugyldig eller manglende API-nøgle', code: 'invalid_token' });
        }
        req.plannerToken = row;
        query('UPDATE planner_tokens SET last_used_at = NOW() WHERE id = ?', [row.id]).catch(() => {});
        next();
    } catch (e) {
        next(e);
    }
}

// tokenId: kun tidsrum for denne nøgle (eller alle nøgler); undefined = alle
// tidsrum (admin-status). Tidsrum kan være knyttet til én bestemt nøgle, så
// fx nøgle A må sende 18–20 og nøgle B 20–22 samme aften.
function statusFor(config, nu = new Date(), tokenId) {
    const aaben = tid.aabneBaner(config, nu, tokenId);
    const naeste = tid.naesteVindue(config, nu, tokenId);
    return {
        integrationEnabled: !!config.enabled,
        openNow: aaben.aaben,
        courtsNow: aaben.baner,
        window: aaben.vindue,
        openSlots: aaben.slots.map(s => ({ from: s.from, to: s.to, courts: s.courts, tokenId: s.tokenId })),
        nextWindow: naeste,
        serverTime: nu.toISOString()
    };
}

// ---------- Routes ----------

// GET /api/integrations/status — lader badmintonplanner tjekke nøgle og vindue
router.get('/status', plannerIpLimiter, plannerAuth, plannerTokenLimiter, async (req, res, next) => {
    try {
        const config = await hentConfig();
        const runde = await queryOne(
            'SELECT round_id, label, received_at FROM planner_rounds WHERE token_id = ? ORDER BY id DESC LIMIT 1',
            [req.plannerToken.id]
        );
        res.json({
            ...statusFor(config, new Date(), req.plannerToken.id),
            tokenName: req.plannerToken.name,
            currentRound: runde ? { roundId: runde.round_id, label: runde.label, receivedAt: runde.received_at } : null
        });
    } catch (e) {
        next(e);
    }
});

// POST /api/integrations/planned-round — én runde
router.post('/planned-round', plannerIpLimiter, plannerAuth, plannerTokenLimiter, async (req, res, next) => {
    const tokenName = req.plannerToken.name;
    const log = (status, ekstra) => gemLog({ req, tokenName, endpoint: 'planned-round', status, ...ekstra });
    try {
        const v = tid.validerRunde(req.body);
        if (v.error) {
            await log(422, { error: v.details.join('; ') });
            return res.status(422).json({ error: v.error, code: 'invalid_payload', details: v.details });
        }
        const runde = v.runde;
        const logFelter = { roundId: runde.roundId, label: runde.label, matchCount: runde.matches.length };

        const config = await hentConfig();
        const status = statusFor(config, new Date(), req.plannerToken.id);
        if (!config.enabled) {
            await log(403, { ...logFelter, error: 'Integrationen er slået fra' });
            return res.status(403).json({ error: 'Integrationen er slået fra i klubbens opsætning', code: 'integration_disabled', ...status });
        }
        if (!status.openNow) {
            await log(403, { ...logFelter, error: 'Uden for tidsvindue' });
            return res.status(403).json({ error: 'Uden for klubbens tidsvindue', code: 'outside_window', ...status });
        }

        // Idempotens: samme roundId som sidst → samme svar, banerne røres ikke.
        const sidste = await queryOne(
            'SELECT round_id, sequence, result_json FROM planner_rounds WHERE token_id = ? ORDER BY id DESC LIMIT 1',
            [req.plannerToken.id]
        );
        if (sidste && runde.roundId && sidste.round_id === runde.roundId) {
            let results = [];
            try { results = JSON.parse(sidste.result_json) || []; } catch { /* tomt */ }
            await log(200, { ...logFelter, error: 'Gentaget kald (samme roundId) — ikke anvendt igen' });
            return res.json({ results, roundId: runde.roundId, replayed: true });
        }
        if (sidste && runde.sequence !== null && sidste.sequence !== null && runde.sequence < sidste.sequence) {
            await log(409, { ...logFelter, error: `Ældre runde (sequence ${runde.sequence} < ${sidste.sequence})` });
            return res.status(409).json({ error: 'En nyere runde er allerede modtaget', code: 'round_superseded' });
        }

        const results = await anvendRunde(runde, status.courtsNow);
        await gemRunde(runde, req.plannerToken.id, results);
        await log(200, { ...logFelter, result: results });
        res.json({ results, roundId: runde.roundId, receivedAt: new Date().toISOString() });
    } catch (e) {
        await log(500, { error: e.message });
        next(e);
    }
});

// GET /api/integrations/results — resultater for nøglens egne runder.
// Filtre (kan kombineres): roundId, date (dansk dato, åååå-mm-dd) og since
// (ISO-tid; resultater oprettet eller rettet fra og med). Virker også uden for
// tidsrummet, så en hel aften kan hentes samlet bagefter.
router.get('/results', plannerIpLimiter, plannerAuth, plannerTokenLimiter, async (req, res, next) => {
    try {
        const fejl = [];
        const hvor = ['token_id = ?'];
        const params = [req.plannerToken.id];

        if (req.query.roundId !== undefined) {
            const roundId = tid.rensTekst(req.query.roundId, 100);
            if (!roundId) fejl.push('roundId må ikke være tom');
            hvor.push('round_ref = ?'); params.push(roundId);
        }
        if (req.query.date !== undefined) {
            const dag = danskDagTilUtc(req.query.date);
            if (!dag) fejl.push('date skal være åååå-mm-dd');
            else { hvor.push('created_at >= ? AND created_at < ?'); params.push(dag[0], dag[1]); }
        }
        if (req.query.since !== undefined) {
            const since = new Date(String(req.query.since));
            if (isNaN(since.getTime())) fejl.push('since skal være en ISO-tid, fx 2026-09-24T17:00:00Z');
            else { hvor.push('updated_at >= ?'); params.push(since); }
        }
        let limit = RESULTAT_GRAENSE;
        if (req.query.limit !== undefined) {
            limit = Number(req.query.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > RESULTAT_MAKS) fejl.push(`limit skal være 1–${RESULTAT_MAKS}`);
        }
        if (fejl.length) {
            return res.status(422).json({ error: 'Ugyldige parametre', code: 'invalid_query', details: fejl });
        }

        // serverTime tages FØR opslaget: bruges den som næste "since", kommer et
        // resultat, der skrives imens, med i næste kald (dubletter kendes på resultId)
        const serverTime = new Date().toISOString();
        const rows = await query(
            `SELECT * FROM planner_results WHERE ${hvor.join(' AND ')}
              ORDER BY updated_at, id LIMIT ${limit + 1}`,
            params
        );
        const flere = rows.length > limit;
        res.json({
            results: rows.slice(0, limit).map(resultatTilApi),
            hasMore: flere,
            serverTime
        });
    } catch (e) {
        next(e);
    }
});

// GET /api/integrations/current-round — offentlig (som game-states): oversigten
// viser rundenavn, næste runde og note som banner. null når ingen runde vises.
router.get('/current-round', async (req, res, next) => {
    try {
        res.json(await hentPlannerVisning());
    } catch (e) {
        next(e);
    }
});

module.exports = router;
module.exports.hentPlannerVisning = hentPlannerVisning;
module.exports.plannerForBane = plannerForBane;
module.exports.gemPlannerResultat = gemPlannerResultat;
module.exports.danskDagTilUtc = danskDagTilUtc;
module.exports.resultatTilApi = resultatTilApi;
module.exports.hentConfig = hentConfig;
module.exports.gemConfig = gemConfig;
module.exports.statusFor = statusFor;
module.exports.plannerVindueLuk = plannerVindueLuk;
module.exports.anvendRunde = anvendRunde;
module.exports.tidligereTilstand = tidligereTilstand;
module.exports.kampIGang = kampIGang;
module.exports.sammeKamp = sammeKamp;
module.exports.beholdTildeling = beholdTildeling;
module.exports.gemRunde = gemRunde;
module.exports.ENDPOINT_STI = ENDPOINT_STI;
module.exports._logAfvist = logAfvist;
