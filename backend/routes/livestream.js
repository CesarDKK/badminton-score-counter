const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { synligBane, fysiskSynligBane } = require('../config/baner');
const { authMiddleware, requireWriteAuthInClubMode } = require('../middleware/auth');
const { ikkeQrSession } = require('../middleware/qrSession');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { klientIp, uploadLimiter } = require('../middleware/rateLimiter');
const { linkProtokol } = require('./matchSessionTokens');
const upload = require('../config/multer');
const { bevarKlub, currentTenant } = require('../config/tenantPools');
const { validateImageMagic } = require('../config/imageUpload');
const { UPLOAD_DIR, klubMappe } = require('../config/sponsorFiler');
const { gyldigtToken } = require('../screens/pcRapport');
const ls = require('../screens/livestream');
const { publishConfigChange } = require('../events/gameStateEvents');
const masterDb = require('../config/masterDatabase');
const LogoMatch = require('../config/logoMatch');
const youtube = require('../config/youtube');
const youtubeKvote = require('../config/youtubeKvote');
const { krypter, dekrypter } = require('../config/hemmelig');
const sharp = require('sharp');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const fs = require('fs').promises;
const path = require('path');

// Livestream fra TV-PC'ernes USB-kamera — se screens/livestream.js

const tenantKey = (req) => req.clubDbName || 'direct';

// ---- YouTube-kanalen (config/youtube.js) ----
// Kun for klubberne — demoen (app.) er åben for alle. Lokalt/i test kan det
// slås til i direct-mode med YOUTUBE_DIREKTE=1.
const ytTilladt = (req) => youtube.konfigureret() &&
    (req.accessMode === 'club' || (req.accessMode === 'direct' && process.env.YOUTUBE_DIREKTE === '1'));

// Klubbens forbindelse ({ …række, refresh }) eller null
async function ytForbindelse(req) {
    if (!ytTilladt(req)) return null;
    const r = await queryOne('SELECT * FROM livestream_youtube WHERE id = 1');
    return r ? { ...r, refresh: dekrypter(r.refresh_token) } : null;
}

// Forbindelsen virker (ellers bruges den indtastede nøgle, hvis der er en)
const ytBrugbar = (f) => !!(f && f.refresh && !f.fejl);

// Adgangen udløb, mens banen sendte: stream-nøglen virker stadig, og udsendelsen
// står åben — så PC'en sender kampen færdig på den i stedet for at stoppe midt i.
// Kun til den kamp (og den dag), udsendelsen er til — en ny kamp kræver en ny.
// → { url, noegle } eller null. f: forbindelsen, o: court_streams-rækken
function ytNoedKilde(f, o, b = null, nu = Date.now()) {
    if (!f || ytBrugbar(f) || !o || !o.yt_broadcast_id || !o.yt_stream_key || Number(o.yt_slet)) return null;
    if (o.yt_broadcast_start && ls.danskDato(new Date(o.yt_broadcast_start).getTime()) !== ls.danskDato(nu)) return null;
    if (b && ls.ytSkiftDelkamp(o, b)) return null;
    return { url: o.yt_ingest_url, noegle: o.yt_stream_key };
}

// Afslut alle åbne udsendelser på kanalen (forbindelsen fjernes eller fornyes):
// YouTube lukker dem ikke selv, og bagefter kender serveren dem ikke. En kamp, der
// blev stoppet undervejs (yt_slet), slettes. Fejler én, fortsætter vi med resten.
async function ytAfslutAabne(req, token) {
    const aabne = await query('SELECT court_number, yt_broadcast_id, yt_slet FROM court_streams WHERE yt_broadcast_id IS NOT NULL');
    for (const r of aabne) {
        try {
            if (!Number(r.yt_slet)) { await youtube.afslut(token, r.yt_broadcast_id); continue; }
            await youtube.slet(token, r.yt_broadcast_id);
            await query('DELETE FROM yt_udsendelser WHERE broadcast_id = ?', [r.yt_broadcast_id]);
        } catch (e) {
            if (!(e instanceof youtube.YoutubeFejl)) throw e;
            console.warn(`[livestream] ${tenantKey(req)} bane ${r.court_number}: udsendelsen ${r.yt_broadcast_id} kunne ikke afsluttes — ${e.message}`);
        }
    }
}

// Adgang til kanalen. Udløbet/fjernet adgang skrives på forbindelsen, så
// admin kan se, at kanalen skal forbindes igen
async function ytToken(req, f) {
    try {
        return await youtube.adgangsToken(tenantKey(req), f.refresh);
    } catch (e) {
        if (e.grund === 'invalid_grant' || e.grund === 'unauthorized_client') {
            await query('UPDATE livestream_youtube SET fejl = ? WHERE id = 1', [e.message.slice(0, 255)]);
            console.log(`[livestream] ${tenantKey(req)}: YouTube-adgangen virker ikke længere — ${e.message}`);
        }
        throw e;
    }
}

const ytStreamFelter = 'yt_stream_id = NULL, yt_ingest_url = NULL, yt_stream_key = NULL, ' +
    'yt_broadcast_id = NULL, yt_broadcast_start = NULL, yt_delkamp = NULL, yt_slet = 0, yt_broadcast_tjek = NULL, yt_fejl = NULL, yt_fejl_tid = NULL';

// Udsendelsens titel: delkampen og holdkampens hold ("HD1: Lyngby 2 – Gentofte"),
// ellers klubben og banen (ingen spillernavne, nr. 12A). Delkampens nummer er
// dens plads blandt holdkampens delkampe i samme kategori.
async function ytTitelFor(req, bane, b) {
    const hk = b.grund !== 'holdkamp' ? null : b.delkamp != null ? await queryOne(
        `SELECT tm.team1_name, tm.team2_name, g.category,
                (SELECT COUNT(*) FROM team_match_games x WHERE x.team_match_id = g.team_match_id
                    AND x.category = g.category AND x.game_number <= g.game_number) AS nr
           FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id WHERE g.id = ?`, [b.delkamp])
        : await queryOne(
        `SELECT tm.team1_name, tm.team2_name FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
          WHERE g.court_number = ? AND tm.status = 'active' ORDER BY g.status = 'active' DESC, g.started_at DESC LIMIT 1`,
        [bane]);
    const klubnavn = (await klubLogoData(req).catch(() => ({}))).klubnavn || null;
    // En turneringskamp (delkamp = -kampens id): rækken og runden, ikke navnene
    const tk = b.grund === 'turneringskamp' && b.delkamp != null
        ? await queryOne('SELECT label FROM tournament_matches WHERE id = ?', [-Number(b.delkamp)]) : null;
    return {
        titel: ls.ytTitel({ grund: b.grund, bane, hold: hk && [hk.team1_name, hk.team2_name],
            delkamp: hk && hk.category ? ls.delkampNavn(hk.category, Number(hk.nr)) : null,
            raekke: tk && tk.label, klubnavn }),
        beskrivelse: ls.ytBeskrivelse(klubnavn)
    };
}

// Én ad gangen pr. bane (PC'en spørger igen, før YouTube har svaret)
const _ytLaas = new Set();
// Den lange pause efter en varig fejl (se ls.ytFejlPauseMs): 'klub:bane' -> ms.
// Kun i hukommelsen — efter en genstart gælder de to minutter fra yt_fejl_tid.
const _ytPauseTil = new Map();
// Kanalen er forbundet igen (eller fjernet): det, der var galt, kan være rettet
function ytGlemPauser(tenant) {
    for (const k of [..._ytPauseTil.keys()]) {
        if (k.startsWith(`${tenant}:`)) _ytPauseTil.delete(k);
    }
}

// Banens stream og udsendelse på YouTube, som beslutningen siger (ls.ytHandling).
// Returnerer { url, noegle } at sende til — eller null (så bruges den
// indtastede nøgle). En fejl hos YouTube stopper aldrig streamen: den gemmes
// på banen, vises i admin, og der prøves igen om lidt.
// billede: hvornår PC'en begyndte at sende (ms), null når den ikke sender —
// vinduet for de hyppige tjek regnes derfra (ls.ytNaesteTjek, nr. 38).
async function ytStyr(req, f, bane, o, b, { senderNu, tvingTjek, billede = null, vagt = null }) {
    const laas = `${tenantKey(req)}:${bane}`;
    const gemt = o.yt_stream_key ? { url: o.yt_ingest_url, noegle: o.yt_stream_key } : null;
    if (_ytLaas.has(laas)) return gemt;
    // I pausen efter en fejl kaldes YouTube slet ikke for banen. Før gjaldt
    // pausen kun oprettelse og afslutning af udsendelsen: manglede banen en
    // stream-nøgle (fx en ny kanal uden livestreaming slået til), blev den
    // forsøgt oprettet ved hver forespørgsel fra PC'en — 50 enheder hvert 3.
    // sekund af den kvote, alle klubber deler.
    if (ls.ytIPause(o.yt_fejl_tid, _ytPauseTil.get(laas))) {
        // Kvoten er brugt, og der er ingen udsendelse: PC'en skal ikke sende ud i det blå
        return b.send && !o.yt_broadcast_id && youtubeKvote.opbrugtIDag() ? null : gemt;
    }
    const handling = ls.ytHandling({ send: b.send, udsendelse: o.yt_broadcast_id,
        tjek: tvingTjek ? null : o.yt_broadcast_tjek, fejlTid: o.yt_fejl_tid, skift: ls.ytSkiftDelkamp(o, b) });
    if (!handling && (gemt || !b.send)) return gemt;
    // Skal der oprettes noget nyt (nøgle eller udsendelse)? Ikke når Google har
    // meldt dagens kvote brugt op — kaldet ville bare blive afvist. Der er intet
    // loft pr. klub. En udsendelse, der kører, tjekkes og afsluttes stadig.
    if (handling === 'opret' || (b.send && !gemt)) {
        if (youtubeKvote.opbrugtIDag()) {
            const kl = new Date(youtubeKvote.nulstilles()).toLocaleTimeString('da-DK',
                { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Copenhagen' });
            const besked = `YouTube-API'ets kvote for i dag er brugt op — nye udsendelser kan oprettes igen kl. ${kl}`;
            await query('UPDATE court_streams SET yt_fejl = ?, yt_fejl_tid = UTC_TIMESTAMP() WHERE court_number = ?', [besked, bane]);
            _ytPauseTil.set(laas, Date.now() + ls.YT_KVOTE_PAUSE_MS);
            if (o.yt_fejl !== besked) console.log(`[livestream] ${laas}: ${besked}`);
            // Uden udsendelse er der intet at sende til — PC'en skal ikke sende ud i det blå
            return null;
        }
    }
    _ytLaas.add(laas);
    let stream = gemt;
    try {
        const token = await ytToken(req, f);
        if (b.send && !stream) {
            const s = await youtube.opretStream(token, `Badmintonapp – bane ${bane}`);
            await query('UPDATE court_streams SET yt_stream_id = ?, yt_ingest_url = ?, yt_stream_key = ? WHERE court_number = ?',
                [s.id, s.url, s.noegle, bane]);
            o = { ...o, yt_stream_id: s.id };
            stream = { url: s.url, noegle: s.noegle };
            console.log(`[livestream] ${tenantKey(req)} bane ${bane}: stream-nøgle oprettet på YouTube`);
        }
        if (handling === 'opret') {
            const { titel, beskrivelse } = await ytTitelFor(req, bane, b);
            const indst = await hentIndstillinger();
            const id = await youtube.opretUdsendelse(token, { titel, beskrivelse, synlighed: indst.ytSynlighed,
                boern: indst.ytBoern, streamId: o.yt_stream_id });
            await ytHuskUdsendelse(req, bane, id, titel);
            // Første tjek efter et minut: gik den live, da billedet kom?
            // yt_status: YouTubes status kendes først ved tjekket (nr. 40)
            // yt_delkamp: delkampen, udsendelsen er til (én video pr. delkamp, migration 056)
            await query(`UPDATE court_streams SET yt_broadcast_id = ?, yt_broadcast_start = UTC_TIMESTAMP(), yt_delkamp = ?, yt_slet = 0, yt_broadcast_tjek = ?, yt_status = NULL, yt_fejl = NULL, yt_fejl_tid = NULL
                          WHERE court_number = ?`, [id, b.delkamp ?? null, ls.ytTjekOm(ls.YT_FOERSTE_TJEK_MS), bane]);
            console.log(`[livestream] ${tenantKey(req)} bane ${bane}: YouTube-udsendelse oprettet "${titel}" (${id})`);
        } else if (handling === 'tjek') {
            const status = await youtube.udsendelsesStatus(token, o.yt_broadcast_id);
            if (!status || status === 'complete' || status === 'revoked') {
                // Afsluttet på YouTube (i Studio, eller billedet var væk i over et minut) — en ny oprettes
                await query('UPDATE court_streams SET yt_broadcast_id = NULL, yt_broadcast_start = NULL, yt_delkamp = NULL, yt_slet = 0, yt_broadcast_tjek = NULL WHERE court_number = ?', [bane]);
                console.log(`[livestream] ${tenantKey(req)} bane ${bane}: YouTube-udsendelsen er ${status || 'væk'} — opretter en ny`);
            } else {
                // Billedet kommer, men udsendelsen er ikke gået live af sig selv
                let nu = status;
                let satLive = false;
                if (status === 'ready' && senderNu) {
                    await youtube.gaaLive(token, o.yt_broadcast_id);
                    // YouTube skifter til 'liveStarting' og et øjeblik efter 'live' —
                    // det næste tjek (om 30 s) ser, at den er live
                    nu = 'liveStarting';
                    satLive = true;
                    console.log(`[livestream] ${tenantKey(req)} bane ${bane}: YouTube-udsendelsen sat live`);
                }
                // Venter den stadig på at gå live, tjekkes den igen om 30 s inden for
                // vinduet fra billedet kom (nr. 38).
                // yt_status: det YouTube sagde — "LIVE" kun ved 'live' (nr. 40)
                await query('UPDATE court_streams SET yt_broadcast_tjek = ?, yt_status = ?, yt_fejl = NULL, yt_fejl_tid = NULL WHERE court_number = ?',
                    [ls.ytNaesteTjek(nu, o.yt_broadcast_start, Date.now(), { billede, satLive }), String(nu).slice(0, 20), bane]);
            }
        } else if (handling === 'afslut') {
            // yt_slet: kampen blev stoppet, mens den blev spillet (ls.sletVedStop) —
            // så slettes udsendelsen, i stedet for at blive liggende som en halv kamp
            const sletIt = !!Number(o.yt_slet);
            const hvad = sletIt ? await youtube.slet(token, o.yt_broadcast_id) : await youtube.afslut(token, o.yt_broadcast_id);
            await query('UPDATE court_streams SET yt_broadcast_id = NULL, yt_broadcast_start = NULL, yt_delkamp = NULL, yt_slet = 0, yt_broadcast_tjek = NULL, yt_fejl = NULL, yt_fejl_tid = NULL WHERE court_number = ?', [bane]);
            if (sletIt) await query('DELETE FROM yt_udsendelser WHERE broadcast_id = ?', [o.yt_broadcast_id]);
            console.log(`[livestream] ${tenantKey(req)} bane ${bane}: YouTube-udsendelsen ${hvad}` +
                (sletIt ? ' (kampen blev stoppet undervejs)' : '') + (vagt ? ` af vagten (${vagt})` : ''));
        }
    } catch (e) {
        if (!(e instanceof youtube.YoutubeFejl)) throw e;
        await query('UPDATE court_streams SET yt_fejl = ?, yt_fejl_tid = UTC_TIMESTAMP() WHERE court_number = ?',
            [e.message.slice(0, 255), bane]);
        // To minutters pause (yt_fejl_tid) — længere for fejl, der ikke går over af sig selv
        const pause = ls.ytFejlPauseMs(e.grund);
        if (pause > ls.YT_FEJL_PAUSE_MS) _ytPauseTil.set(laas, Date.now() + pause);
        else _ytPauseTil.delete(laas);
        // Streamen findes ikke længere på kanalen (slettet i Studio): en ny næste gang
        if (e.status === 404 && /stream/i.test(e.grund)) {
            await query(`UPDATE court_streams SET ${ytStreamFelter}, yt_fejl = ?, yt_fejl_tid = UTC_TIMESTAMP() WHERE court_number = ?`,
                [e.message.slice(0, 255), bane]);
            stream = null;
        }
        // Udsendelsen findes ikke længere: glem den
        if (handling === 'afslut' && e.status === 404) {
            await query('UPDATE court_streams SET yt_broadcast_id = NULL, yt_broadcast_start = NULL, yt_delkamp = NULL, yt_slet = 0 WHERE court_number = ?', [bane]);
        }
        if (o.yt_fejl !== e.message) console.log(`[livestream] ${tenantKey(req)} bane ${bane}: YouTube-fejl (${handling || 'nøgle'}): ${e.message}`);
    } finally {
        _ytLaas.delete(laas);
    }
    return stream;
}

// Klubbens fælles indstillinger (settings 'livestream', se ls.laesIndstillinger)
const hentIndstillinger = async () => ls.laesIndstillinger(
    (await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'livestream'"))?.setting_value);
const gemIndstillinger = (indst) => query(
    "INSERT INTO settings (setting_key, setting_value) VALUES ('livestream', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
    [JSON.stringify(indst)]);

const logoUrl = (req, fil) => fil ? `/uploads/${klubMappe(req)}/${fil}` : null;
const logoSti = (req, fil) => ls.gyldigLogoFil(fil) ? path.join(UPLOAD_DIR, klubMappe(req), fil) : null;

// Banens sponsor-banner lige nu (som TV'ets bundbjælke), eller null
async function sponsorPaaBane(bane) {
    const bannere = await query(
        `SELECT s.filename FROM sponsor_images s
          WHERE s.type = 'court' AND s.is_active = TRUE
            AND (s.court_scope = 'alle' OR EXISTS (SELECT 1 FROM sponsor_image_courts c
                  WHERE c.sponsor_image_id = s.id AND c.court_number = ?))
          ORDER BY s.display_order, s.upload_date DESC`, [bane]);
    const varighed = (await queryOne('SELECT banner_duration FROM sponsor_settings LIMIT 1'))?.banner_duration;
    const fil = ls.sponsorNu(bannere, varighed);
    return fil ? `/uploads/${fil}` : null;
}

// ---- Klublogoer: den centrale logo-database (master) og klubbens spillere ----
// PC'en spørger hvert 3. sekund, så listerne huskes et minut ad gangen. Ændres
// et logo, står det rigtigt i streamen senest et minut efter.
const LOGO_CACHE_MS = 60 * 1000;
let _logoer = null;              // { t, logos } — fælles for alle klubber
const _klubLogoData = new Map(); // tenant -> { t, klubnavn, playerLogos, clubByName }

async function centraleLogoer() {
    if (_logoer && Date.now() - _logoer.t < LOGO_CACHE_MS) return _logoer.logos;
    const rows = await masterDb.query('SELECT id, club_name, aliases, filename FROM club_logos');
    const logos = rows.map(r => ({ id: r.id, club_name: r.club_name, aliases: r.aliases, url: `/uploads/${r.filename}` }));
    _logoer = { t: Date.now(), logos };
    return logos;
}

async function klubLogoData(req) {
    const gemt = _klubLogoData.get(tenantKey(req));
    if (gemt && Date.now() - gemt.t < LOGO_CACHE_MS) return gemt;
    const [klub, playerLogos, tpc] = await Promise.all([
        req.clubSubdomain ? masterDb.queryOne('SELECT name FROM clubs WHERE subdomain = ?', [req.clubSubdomain]) : null,
        query('SELECT player_name, logo_id FROM player_logos'),
        query('SELECT player_name AS name, club FROM tournament_player_clubs')
    ]);
    // Som /api/player-clubs: klubberne fra turneringerne
    const clubByName = {};
    for (const r of tpc) {
        if (r.name && r.club) clubByName[LogoMatch.normalizeName(r.name)] = r.club;
    }
    const data = { t: Date.now(), klubnavn: klub ? klub.name : null, playerLogos, clubByName };
    _klubLogoData.set(tenantKey(req), data);
    return data;
}

// Klubbens logo i streamen: det uploadede, ellers klubbens eget fra logo-databasen
async function klubLogo(req, indst) {
    const upload = logoUrl(req, indst.logo);
    const database = ls.klubLogoFraDatabase((await klubLogoData(req)).klubnavn, await centraleLogoer());
    return { upload, database, url: upload || (database && database.url) || null };
}

// Logoerne ud for navnene: holdkampens delkamp på banen (også en afgjort, så
// logoerne bliver stående de sidste minutter), ellers spillernes klubber
async function navneLogoer(req, rk, double, bane) {
    const r = await queryOne(
        `SELECT tm.team1_name, tm.team2_name, tm.team1_logo_id, tm.team2_logo_id,
                g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2
           FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
          WHERE g.court_number = ? AND tm.status = 'active'
          ORDER BY g.status = 'active' DESC, g.started_at DESC LIMIT 1`, [bane]);
    const holdkamp = r && { ...r, game: r };
    const d = await klubLogoData(req);
    return ls.spillerLogoer(rk, double, { holdkamp, logos: await centraleLogoer(),
        playerLogos: d.playerLogos, clubByName: d.clubByName });
}

// Siden Livestream (side-rettigheden livestream, nr. 21a — før fulgte den
// Adgangslinks, devicetokens; migration 053 gav den til alle, der havde den);
// i direct-mode det lokale login
const livestreamAdmin = (req, res, next) => {
    if (req.accessMode !== 'club') return authMiddleware(req, res, next);
    clubAdminAuth(req, res, (err) => {
        if (err) return next(err);
        requirePage('livestream')(req, res, next);
    });
};

const baneNr = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 20 ? n : null;
};

const plannerPaaBane = (bane) => queryOne(
    `SELECT a.court_number FROM planner_court_assignments a
       JOIN planner_rounds r ON r.id = a.round_id WHERE a.court_number = ?`, [bane]);

// Den igangværende holdkamp, banen har haft en delkamp i — kun holdkampe
// sendes af sig selv, og hele holdkampen i ét (se ls.holdkampNu). null: ingen.
// roert: hvornår der sidst blev gemt en stilling på en bane med en delkamp i
// gang (game_states.updated_at — tablettens livstegn flytter den ikke)
const holdkampPaaBane = async (bane) => {
    const r = await queryOne(
        `SELECT SUM(g.status <> 'finished') AS mangler, SUM(g.status = 'active') AS igang,
                MAX(g.finished_at) AS slut, MAX(g.started_at) AS start,
                MAX(CASE WHEN g.status = 'active' THEN gs.updated_at END) AS roert,
                MAX(tm.ungdom) AS ungdom
           FROM team_matches tm
           JOIN team_match_games g ON g.team_match_id = tm.id
           LEFT JOIN courts c ON c.court_number = g.court_number
           LEFT JOIN game_states gs ON gs.court_id = c.id
          WHERE tm.status = 'active'
            AND tm.id IN (SELECT team_match_id FROM team_match_games WHERE court_number = ?)`, [bane]);
    if (!r || r.mangler == null) return null;
    // delkamp: den delkamp, der står på banen — den i gang, ellers den senest
    // startede (tablettens "Stop for denne kamp", migration 055)
    const d = await queryOne(
        `SELECT g.id, g.status FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
          WHERE g.court_number = ? AND tm.status = 'active' AND g.started_at IS NOT NULL
          ORDER BY g.status = 'active' DESC, g.started_at DESC, g.id DESC LIMIT 1`, [bane]);
    return { ...r, delkamp: d ? d.id : null, delkampFaerdig: !!d && d.status === 'finished' };
};

// Er kampen på banen afgjort? (en stoppet kamp, der er afgjort, er hel og
// bliver liggende på YouTube — ls.sletVedStop). En nulstillet eller ryddet
// kamp uden resultat er ikke afgjort.
async function banensKampAfgjort(bane) {
    const court = await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [bane]);
    if (!court) return false;
    const gs = await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
    const sidste = !gs && await queryOne('SELECT * FROM last_finished_matches WHERE court_id = ?', [court.id]);
    return ls.kampNu(gs, sidste, Date.now()).tilstand === 'afgjort';
}

// En holdkamps delkamp stoppes (tabletten eller admin): skal udsendelsen slettes?
async function sletDelkampVedStop(bane, h) {
    const o = await queryOne('SELECT yt_broadcast_id, yt_delkamp FROM court_streams WHERE court_number = ?', [bane]);
    return ls.sletVedStop(o, { delkamp: h.delkamp, faerdig: h.delkampFaerdig || await banensKampAfgjort(bane) });
}

// Turneringskampen i gang på banen, der skal streames (migration 059), eller null
async function streamTurneringskamp(bane) {
    try {
        return await queryOne(
            `SELECT m.id FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
              WHERE t.status = 'active' AND m.court_number = ? AND m.status = 'active' AND m.stream = TRUE
              LIMIT 1`, [bane]);
    } catch (e) { return null; }   // før migration 059
}

// Skal banen sende lige nu (ls.beslutning) — og det, beslutningen bygger på.
// Bruges af PC'ens forespørgsel (POST /pc) og af vagten over udsendelserne
// (ytVagt), så de to aldrig dømmer forskelligt. court: null, når banen ikke
// findes (eller er skjult) — så sendes der ikke ('ingen-bane').
async function banensBeslutning(bane, { senderNu, indst, yt, nu = Date.now() }) {
    const court = await queryOne(`SELECT id, is_doubles FROM courts WHERE court_number = ? AND ${synligBane()}`, [bane]);
    const opsaetning = await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]);
    const gs = court && await queryOne('SELECT * FROM game_states WHERE court_id = ?', [court.id]);
    const sidste = court && !gs && await queryOne('SELECT * FROM last_finished_matches WHERE court_id = ?', [court.id]);
    const planner = await plannerPaaBane(bane);
    const b = court
        ? ls.beslutning({ opsaetning, gs, sidste, planner, holdkamp: await holdkampPaaBane(bane),
            turneringskamp: await streamTurneringskamp(bane),
            senderNu, efterMs: indst.efterMin * 60 * 1000, youtube: ytBrugbar(yt) || !!ytNoedKilde(yt, opsaetning, null, nu), nu })
        : { send: false, grund: 'ingen-bane' };
    return { court, opsaetning, gs, sidste, b };
}

// Hvornår banens PC sidst var i kontakt med serveren (ms) — PC'ens egen
// forespørgsel, ellers det seneste tjek af udsendelsen (overlever en genstart af
// backenden, hvor PC-statussen i hukommelsen er tom). null: aldrig.
const tid = (v) => { if (v == null) return null; const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; };

// Første gang vagten så udsendelsen ('klub:bane:id' -> ms): reserve for livstegn
// og starttid efter en genstart af backenden, hvor PC-statussen i hukommelsen er
// tom og yt_broadcast_tjek kan være op til 5 minutter gammel — så går der altid
// mindst 10 minutter efter en genstart, før en udsendelse lukkes
const _ytSet = new Map();
function ytSetFoerst(tenant, bane, o, nu = Date.now()) {
    const k = `${tenant}:${bane}:${o.yt_broadcast_id}`;
    if (!_ytSet.has(k)) {
        _ytSet.set(k, nu);
        if (_ytSet.size > 1000) _ytSet.delete(_ytSet.keys().next().value);
    }
    return _ytSet.get(k);
}

function pcSidstFor(tenant, bane, opsaetning, nu = Date.now()) {
    const t = [ls.pcSidstPaaBane(tenant, bane), tid(opsaetning && opsaetning.yt_broadcast_tjek),
        opsaetning && opsaetning.yt_broadcast_id ? ytSetFoerst(tenant, bane, opsaetning, nu) : null].filter(x => x !== null);
    return t.length ? Math.max(...t) : null;
}

// Hvornår udsendelsen begyndte: yt_broadcast_start (migration 048) — for en
// udsendelse fra før migrationen, første gang vagten så den
function ytStartFor(tenant, bane, o, nu = Date.now()) {
    return tid(o.yt_broadcast_start) ?? ytSetFoerst(tenant, bane, o, nu);
}

// Til admin (GET /): står udsendelsen åben, mens banens PC er tavs (over et
// minut)? → { pcTavsSek, afsluttesOmSek } — pcTavsSek null: ingen PC har meldt
// sig siden serveren startede. Ellers {}.
function pcTavsTilAdmin(tenant, bane, o, nu = Date.now()) {
    if (!o || !o.yt_broadcast_id) return {};
    const sidst = pcSidstFor(tenant, bane, o);
    const tavs = sidst === null ? null : nu - sidst;
    if (tavs !== null && tavs < 60 * 1000) return {};
    return {
        pcTavsSek: tavs === null ? null : Math.round(tavs / 1000),
        afsluttesOmSek: tavs === null ? 0 : Math.max(0, Math.round((ls.YT_PC_TAVS_MS - tavs) / 1000))
    };
}

// ---- Vagten over udsendelserne (scheduler.js startYoutubeVagt, hvert minut) ----
// YouTube lukker ikke længere udsendelser selv (config/youtube.js
// opretUdsendelse), så serveren må: ellers står en udsendelse åben hele
// natten, når PC'en dør og først kommer igen i morgen — og indtil da spurgte
// kun PC'en selv (POST /pc), så en død PC afsluttede aldrig noget. Afslutter
// banens udsendelse, når PC'en har været tavs i 10 minutter (ls.YT_PC_TAVS_MS)
// eller beslutningen siger "send ikke" (holdkampen slut eller forladt, dagen
// omme, slået fra …). Pausen efter en YouTube-fejl og kvoten respekteres af
// ytStyr; udsendelsen glemmes, når den er afsluttet, så der prøves ikke igen
// og igen. Returnerer [{ bane, grund }] for det, der blev afsluttet (til log/test).
async function ytVagt(nu = Date.now()) {
    const tenant = currentTenant();
    const req = { clubDbName: tenant === 'direct' ? null : tenant, accessMode: tenant === 'direct' ? 'direct' : 'club' };
    if (!ytTilladt(req)) return [];
    const aabne = await query('SELECT court_number FROM court_streams WHERE yt_broadcast_id IS NOT NULL');
    if (!aabne.length) return [];
    const yt = await ytForbindelse(req);
    if (!ytBrugbar(yt)) return [];
    const indst = await hentIndstillinger();
    const ud = [];
    for (const { court_number: bane } of aabne) {
        try {
            const pcSidst0 = ls.pcSidstPaaBane(tenant, bane);
            const senderNu = pcSidst0 !== null && nu - pcSidst0 < 60 * 1000 && ls.senderBane(tenant, bane, nu);
            const { opsaetning, b } = await banensBeslutning(bane, { senderNu, indst, yt, nu });
            if (!opsaetning || !opsaetning.yt_broadcast_id) continue;   // afsluttet imens
            const grund = ls.ytVagtGrund({ send: b.send, grund: b.grund, pcSidst: pcSidstFor(tenant, bane, opsaetning, nu),
                start: ytStartFor(tenant, bane, opsaetning, nu), nu });
            if (!grund) continue;
            await ytStyr(req, yt, bane, opsaetning, { send: false, grund }, { senderNu: false, tvingTjek: false, vagt: grund });
            ud.push({ bane, grund });
        } catch (e) {
            console.error(`[livestream] ${tenant} bane ${bane}: vagten over udsendelsen fejlede — ${e.message}`);
        }
    }
    return ud;
}

// ---- "Kun med linket" efter 60 dage (nr. 12C) ----
//
// Udsendelser, appen har oprettet, bliver "kun med linket", når de er over
// ls.YT_SYNLIG_DAGE gamle og stadig offentlige. Kun appens egne (tabellen
// yt_udsendelser, migration 050) — klubbens andre videoer røres ikke. Kører én
// gang om natten pr. klub (scheduler startYoutubeSynlighed).

const mysqlTid = (t) => {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
};

// Udsendelsen er oprettet: husk den. En fejl her må aldrig stoppe streamen
async function ytHuskUdsendelse(req, bane, id, titel) {
    try {
        await query('INSERT IGNORE INTO yt_udsendelser (broadcast_id, bane, titel, oprettet) VALUES (?, ?, ?, UTC_TIMESTAMP())',
            [id, bane, String(titel || '').slice(0, 255)]);
    } catch (e) {
        console.error(`[livestream] ${tenantKey(req)} bane ${bane}: udsendelsen ${id} kunne ikke huskes — ${e.message}`);
    }
}

const YT_BACKFILL_NOEGLE = 'yt_udsendelser_backfill';
const YT_BACKFILL_SIDER = 20;      // højst 1000 ældre udsendelser (1 enhed pr. side à 50)
// Jobbet bruger af den fælles kvote, som klubbernes udsendelser skal have:
// det kalder ikke YouTube, når Google har meldt kvoten brugt, eller når over
// 80 % af dagens kvote er brugt (det kører om natten, sidst i Googles døgn).
const YT_SYNLIG_KVOTE_ANDEL = 0.8;
function ytKvoteTilJob(enheder) {
    if (youtubeKvote.opbrugtIDag()) return false;
    const s = youtubeKvote.status();
    return s.enheder + enheder <= s.graense * YT_SYNLIG_KVOTE_ANDEL;
}

// Er en af klubbens baner i pausen efter en fejl hos YouTube (ytStyr)? Så
// venter jobbet til næste nat
function ytKlubIPause(tenant, nu = Date.now()) {
    for (const [k, til] of _ytPauseTil) if (k.startsWith(`${tenant}:`) && til > nu) return true;
    return false;
}

// Udsendelser fra før tabellen: én gang pr. klub findes kanalens afsluttede
// udsendelser med appens faste sætning i beskrivelsen (ls.YT_KENDETEGN).
// Returnerer antallet fundet — null, når den ikke blev færdig (prøves igen
// næste nat; INSERT IGNORE gør det ufarligt) — eller 0, når den er gjort før.
async function ytBackfill(token, tenant, nu) {
    if (await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [YT_BACKFILL_NOEGLE])) return 0;
    let side = null;
    let fundet = 0;
    let sider = 0;
    do {
        if (!ytKvoteTilJob(1)) return null;
        const r = await youtube.afsluttedeUdsendelser(token, side);
        sider++;
        for (const b of r.items) {
            if (!b.id || !ls.erAppensUdsendelse(b.beskrivelse)) continue;
            await query('INSERT IGNORE INTO yt_udsendelser (broadcast_id, titel, oprettet) VALUES (?, ?, COALESCE(?, UTC_TIMESTAMP()))',
                [b.id, String(b.titel || '').slice(0, 255), mysqlTid(b.start)]);
            fundet++;
        }
        side = r.naeste;
    } while (side && sider < YT_BACKFILL_SIDER);
    await query('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
        [YT_BACKFILL_NOEGLE, new Date(nu).toISOString()]);
    console.log(`[livestream] ${tenant}: ${fundet} ældre udsendelser fra Badmintonapp fundet på kanalen` +
        (side ? ` (stoppede efter ${sider * 50} — de resterende kommer ikke med)` : ''));
    return fundet;
}

// Nattens kørsel for klubben (currentTenant). Returnerer null, når klubben
// ikke har en forbundet kanal, ellers { backfill, unlisted, uaendret, fejl,
// sprunget, stoppet } (til log og test).
async function ytSynlighedJob(nu = Date.now()) {
    const tenant = currentTenant();
    const req = { clubDbName: tenant === 'direct' ? null : tenant, accessMode: tenant === 'direct' ? 'direct' : 'club' };
    if (!ytTilladt(req)) return null;
    const yt = await ytForbindelse(req);
    if (!ytBrugbar(yt)) return null;
    const ud = { backfill: 0, unlisted: 0, uaendret: 0, fejl: 0, sprunget: null, stoppet: null };
    if (ytKlubIPause(tenant, nu)) { ud.sprunget = 'fejlpause'; return ud; }
    if (!ytKvoteTilJob(1)) { ud.sprunget = 'kvote'; return ud; }
    try {
        const token = await ytToken(req, yt);
        ud.backfill = await ytBackfill(token, tenant, nu);
        const raekker = await query(
            `SELECT broadcast_id FROM yt_udsendelser
              WHERE synlighed_sat_at IS NULL AND oprettet < UTC_TIMESTAMP() - INTERVAL ${ls.YT_SYNLIG_DAGE} DAY
              ORDER BY oprettet LIMIT ${ls.YT_SYNLIG_MAKS}`);
        if (raekker.length && ytKvoteTilJob(1)) {
            const ids = raekker.map(r => r.broadcast_id);
            const status = await youtube.videoStatus(token, ids);
            for (const id of ids) {
                const h = ls.ytSynligHandling(status.get(id));
                let resultat = h.resultat;
                if (h.saet) {
                    if (!ytKvoteTilJob(50)) { ud.sprunget = 'kvote'; break; }
                    try {
                        await youtube.saetSynlighed(token, id, status.get(id), 'unlisted');
                        resultat = 'kun med linket';
                        ud.unlisted++;
                    } catch (e) {
                        if (!(e instanceof youtube.YoutubeFejl) || ls.ytSynligFejlStopper(e)) throw e;
                        resultat = `fejl: ${e.message}`;
                        ud.fejl++;
                    }
                } else {
                    ud.uaendret++;
                }
                await query('UPDATE yt_udsendelser SET synlighed_sat_at = UTC_TIMESTAMP(), resultat = ? WHERE broadcast_id = ?',
                    [resultat.slice(0, 255), id]);
            }
        }
    } catch (e) {
        if (!(e instanceof youtube.YoutubeFejl)) throw e;
        // Kvoten, adgangen eller YouTube selv: ingen videoer noteres — næste nat igen
        ud.stoppet = e.message;
        console.log(`[livestream] ${tenant}: "kun med linket" efter ${ls.YT_SYNLIG_DAGE} dage stoppet — ${e.message}`);
    }
    if (ud.unlisted || ud.fejl) {
        console.log(`[livestream] ${tenant}: ${ud.unlisted} udsendelser over ${ls.YT_SYNLIG_DAGE} dage sat til "kun med linket"` +
            (ud.fejl ? `, ${ud.fejl} afvist af YouTube` : ''));
    }
    return ud;
}

// Til admin: holdkampens navn og den delkamp, der har stået længst som i gang
// (se ls.holdkampTilAdmin). Kaldes kun, når banen har en holdkamp.
const holdkampInfo = async (bane) => {
    const banens = 'tm.id IN (SELECT team_match_id FROM team_match_games WHERE court_number = ?)';
    const tm = await queryOne(
        `SELECT tm.team1_name, tm.team2_name FROM team_matches tm
          WHERE tm.status = 'active' AND ${banens} ORDER BY tm.id DESC LIMIT 1`, [bane]);
    if (!tm) return null;
    const g = await queryOne(
        `SELECT g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2, g.court_number, g.started_at
           FROM team_match_games g JOIN team_matches tm ON tm.id = g.team_match_id
          WHERE tm.status = 'active' AND g.status = 'active' AND ${banens}
          ORDER BY g.started_at, g.id LIMIT 1`, [bane]);
    const side = (a, b) => [a, b].filter(Boolean).join(' & ') || null;
    return {
        hold1: tm.team1_name,
        hold2: tm.team2_name,
        delkamp: g ? {
            side1: side(g.team1_player1, g.team1_player2), side2: side(g.team2_player1, g.team2_player2),
            bane: g.court_number, start: g.started_at
        } : null
    };
};

// Tablettens og admins oversigt over én bane
async function baneStatus(req, bane) {
    const opsaetning = await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]);
    const link = await queryOne(
        'SELECT id FROM device_tokens WHERE camera_court = ? AND is_active = 1 LIMIT 1', [bane]);
    const indst = await hentIndstillinger();
    const yt = await ytForbindelse(req);
    const gs = await queryOne(
        `SELECT g.* FROM game_states g JOIN courts c ON c.id = g.court_id WHERE c.court_number = ? AND ${synligBane('c')}`, [bane]);
    return ls.tabletStatus({
        opsaetning,
        kamera: !!link,
        pc: link ? ls.statusFor(tenantKey(req))[link.id] : null,
        holdkamp: await holdkampPaaBane(bane),
        turneringskamp: await streamTurneringskamp(bane),
        kampIGang: ls.kampNu(gs, null, Date.now()).tilstand === 'kamp',
        planner: !!await plannerPaaBane(bane),
        youtube: ytBrugbar(yt) || !!ytNoedKilde(yt, opsaetning),
        efterMin: indst.efterMin,
        ytSynlighed: indst.ytSynlighed
    });
}

// GET /api/livestream — banernes opsætning og TV-PC'erne, der kan have kamera
router.get('/', livestreamAdmin, async (req, res, next) => {
    try {
        const baner = await query(`SELECT court_number FROM courts WHERE ${fysiskSynligBane()} ORDER BY court_number`);
        const opsaetning = new Map((await query('SELECT * FROM court_streams')).map(r => [r.court_number, r]));
        const links = await query(
            `SELECT id, name, destination, camera_court, camera_manual, camera_device,
                    camera_net_host, camera_net_user, camera_net_pass FROM device_tokens
              WHERE is_active = 1 AND token_type = 'permanent' AND destination LIKE 'tv%'
              ORDER BY name`);
        const status = ls.statusFor(tenantKey(req));
        const indst = await hentIndstillinger();
        const klub = await klubLogo(req, indst).catch(() => ({ upload: logoUrl(req, indst.logo), database: null }));
        const yt = await ytForbindelse(req);
        // Holdkampen bag hver bane: sendes den, er den stoppet for i dag eller forladt?
        const holdkampe = new Map();
        for (const { court_number: n } of baner) {
            const h = await holdkampPaaBane(n);
            if (h) holdkampe.set(n, ls.holdkampTilAdmin({ holdkamp: h, info: await holdkampInfo(n), opsaetning: opsaetning.get(n) }));
        }
        res.json({
            standardUrl: ls.STANDARD_URL,
            indstillinger: { ...indst, logo: logoUrl(req, indst.logo) },
            // null: YouTube-API'et er ikke sat op på serveren (eller demoen)
            youtube: ytTilladt(req) ? {
                forbundet: !!yt,
                kanal: yt ? yt.kanal_navn : null,
                fejl: yt ? (yt.fejl || (yt.refresh ? null : 'Adgangen kan ikke læses længere — forbind kanalen igen')) : null
            } : null,
            // Klubbens logo: det uploadede vinder over logo-databasens
            klubLogo: { upload: klub.upload, database: klub.database, klubnavn: _klubLogoData.get(tenantKey(req))?.klubnavn || null },
            baner: baner.map(({ court_number: n }) => {
                const o = opsaetning.get(n);
                const s = ls.startet(o);
                return {
                    bane: n,
                    enabled: !!(o && o.enabled),
                    streamUrl: o ? o.stream_url : ls.STANDARD_URL,
                    noegle: o ? ls.noegleSlut(o.stream_key) : null,
                    overlay: o ? !!o.overlay : true,
                    vend: !!(o && o.flip_180),
                    spejl: !!(o && o.mirror),
                    autofokus: !!(o && o.autofocus),
                    lyd: !!(o && o.sound),
                    logo: (o && o.logo) || 'klub',
                    // Banens stream og udsendelse på den forbundne kanal — og om PC'en er
                    // tavs, mens udsendelsen står åben (vagten lukker den efter 10 min)
                    yt: yt && o ? { noegle: !!o.yt_stream_key, udsendelse: o.yt_broadcast_id || null, fejl: o.yt_fejl || null,
                        ...pcTavsTilAdmin(tenantKey(req), n, o) } : null,
                    start: s ? s.start : null,
                    til: s && s.til ? new Date(s.til).toISOString() : null,
                    // null: banen er ikke med i en holdkamp med delkampe tilbage
                    holdkamp: holdkampe.get(n) || null
                };
            }),
            kameraer: links.map(l => ({
                tokenId: l.id,
                navn: l.name,
                destination: l.destination,
                bane: l.camera_court,
                // Sat af sig selv, da PC'en fandt kameraet (admin har ikke valgt)
                automatisk: !!l.camera_court && !l.camera_manual,
                // Kameraet på PC'en, admin har valgt (by-id-link) — null: PC'en vælger selv
                enhed: l.camera_device || null,
                // Netværkskameraet (migration 060) — koden vises aldrig, kun om der er en
                net: l.camera_net_host
                    ? { vaert: l.camera_net_host, bruger: l.camera_net_user || '', kode: !!l.camera_net_pass } : null,
                status: status[l.id] || null,
                // Kameraet vises på PC'ens TV lige nu (til = hvornår det lukker af sig selv)
                visning: (v => v ? { til: new Date(v.til).toISOString() } : null)(ls.visning(tenantKey(req), l.id))
            }))
        });
    } catch (error) {
        next(error);
    }
});

// PUT /api/livestream/indstillinger — klubbens fælles indstillinger for streamen
router.put('/indstillinger', livestreamAdmin, async (req, res, next) => {
    try {
        const indst = ls.rensIndstillinger(req.body, await hentIndstillinger());
        if (indst.fejl) return res.status(400).json({ error: indst.fejl });
        await gemIndstillinger(indst);
        console.log(`[livestream] ${tenantKey(req)}: indstillinger ${indst.oploesning}p ${indst.billeder} bill./s ` +
            `${indst.kvalitet}, overlay ${indst.placering} ${indst.stoerrelse}, ${indst.efterMin} min efter`);
        res.json({ success: true, indstillinger: { ...indst, logo: logoUrl(req, indst.logo) } });
    } catch (error) {
        next(error);
    }
});

// POST /api/livestream/logo — klubbens logo i streamen (felt "logo"). Gemmes
// som PNG (gennemsigtighed bevares) i højst 600x240, så PC'en ikke skal skalere meget
router.post('/logo', uploadLimiter, livestreamAdmin, bevarKlub(upload.single('logo')), validateImageMagic, async (req, res, next) => {
    const fil = req.file;
    try {
        if (!fil) return res.status(400).json({ error: 'Vælg et billede' });
        const navn = `livestream-logo-${crypto.randomBytes(8).toString('hex')}.png`;
        try {
            await sharp(fil.path).rotate().resize(600, 240, { fit: 'inside', withoutEnlargement: true })
                .png().toFile(logoSti(req, navn));
        } finally {
            // Den uploadede fil er væk, før der svares — også når billedet ikke kan læses
            const midlertidig = path.resolve(fil.path);
            if (midlertidig.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) await fs.unlink(midlertidig).catch(() => {});
        }
        const foer = await hentIndstillinger();
        await gemIndstillinger({ ...foer, logo: navn });
        const gammel = logoSti(req, foer.logo);
        if (gammel) await fs.unlink(gammel).catch(() => {});
        console.log(`[livestream] ${tenantKey(req)}: nyt klublogo`);
        res.json({ success: true, logo: logoUrl(req, navn) });
    } catch (error) {
        next(error);
    }
});

router.delete('/logo', livestreamAdmin, async (req, res, next) => {
    try {
        const foer = await hentIndstillinger();
        await gemIndstillinger({ ...foer, logo: null });
        const gammel = logoSti(req, foer.logo);
        if (gammel) await fs.unlink(gammel).catch(() => {});
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/livestream/baner/:bane — til/fra, adresse, nøgle, overlay og kameraet
// (vend, spejl, autofokus, lyd, logo — felter, der ikke er med, er uændrede)
router.put('/baner/:bane', livestreamAdmin, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane || !await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [bane])) {
            return res.status(404).json({ error: 'Bane ikke fundet' });
        }
        const o = ls.rensOpsaetning(req.body);
        if (o.fejl) return res.status(400).json({ error: o.fejl });
        const nu = await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]);
        const noegle = o.stream_key === undefined ? (nu ? nu.stream_key : null) : o.stream_key;
        if (o.enabled && !noegle && !ytBrugbar(await ytForbindelse(req))) {
            return res.status(400).json({ error: 'Indtast stream-nøglen (eller forbind YouTube-kanalen), før banen slås til' });
        }
        const kamera = (kolonne, standard) => o[kolonne] !== undefined ? o[kolonne] : nu ? nu[kolonne] : standard;
        await query(
            `INSERT INTO court_streams (court_number, enabled, stream_url, stream_key, overlay,
                flip_180, mirror, autofocus, sound, logo)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), stream_url = VALUES(stream_url),
                stream_key = VALUES(stream_key), overlay = VALUES(overlay), flip_180 = VALUES(flip_180),
                mirror = VALUES(mirror), autofocus = VALUES(autofocus), sound = VALUES(sound), logo = VALUES(logo)`,
            [bane, o.enabled, o.stream_url, noegle, o.overlay, !!kamera('flip_180', false), !!kamera('mirror', false),
                !!kamera('autofocus', false), !!kamera('sound', false), kamera('logo', 'klub')]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: ${o.enabled ? 'slået til' : 'slået fra'}` +
            (o.stream_key !== undefined ? (o.stream_key ? ', ny nøgle' : ', nøgle fjernet') : ''));
        res.json({ success: true, noegle: ls.noegleSlut(noegle) });
    } catch (error) {
        next(error);
    }
});

// ---- YouTube-kanalen: forbind (Google-login) og fjern ----
//
// 1. Admin trykker "Forbind YouTube-kanal": POST /youtube/forbind giver adressen
//    til Googles login med en signeret state (klubbens adresse, 15 minutter).
// 2. Google sender tilbage til den fælles adresse (https://badmintonapp.dk/youtube/callback
//    → nginx → GET /youtube/svar på roddomænet), der sender videre til klubbens
//    eget subdomæne — Google tillader ikke *.badmintonapp.dk som adresse.
// 3. Klubbens GET /youtube/svar bytter koden til en varig adgang og gemmer den krypteret.
//
// Svaret skal komme tilbage til den browser, der startede (nr. 17): stateens
// engangs-nonce lægges også i en kort HttpOnly-cookie på klubbens adresse, og
// /youtube/svar kræver den. Uden det kunne en klub-admin sende Google-adressen
// til en anden, og den andens kanal blev forbundet til klubben, når vedkommende
// godkendte på Googles (ægte) side. SameSite=Lax: Googles svar er en
// almindelig navigation (Google → roddomænet → klubbens adresse), og den
// sender Lax-cookies med.

const STATE_LEVETID = '15m';
const tekst255 = (v) => String(v || '').slice(0, 255);
const _brugteStates = new Map(); // nonce -> udløb (ms): en state kan kun bruges én gang
const YT_COOKIE = 'yt_forbind';
const YT_COOKIE_STI = '/api/livestream/youtube';
const ytCookieValg = (req) => ({ httpOnly: true, sameSite: 'lax', path: YT_COOKIE_STI, secure: linkProtokol(req) === 'https' });

// En cookie fra Cookie-headeren (ingen cookie-parser i appen)
function laesCookie(req, navn) {
    for (const del of String(req.headers.cookie || '').split(';')) {
        const i = del.indexOf('=');
        if (i > 0 && del.slice(0, i).trim() === navn) return decodeURIComponent(del.slice(i + 1).trim());
    }
    return null;
}
const sammeNonce = (a, b) => !!a && !!b && a.length === b.length &&
    crypto.timingSafeEqual(Buffer.from(String(a)), Buffer.from(String(b)));

router.post('/youtube/forbind', livestreamAdmin, async (req, res, next) => {
    try {
        if (!ytTilladt(req)) return res.status(404).json({ error: 'YouTube er ikke sat op på serveren' });
        const n = crypto.randomBytes(12).toString('hex');
        const state = jwt.sign({ typ: 'youtube', vaert: req.hostname, tenant: tenantKey(req), n },
            process.env.JWT_SECRET, { expiresIn: STATE_LEVETID });
        res.cookie(YT_COOKIE, n, { ...ytCookieValg(req), maxAge: 15 * 60 * 1000 });
        res.json({ url: youtube.loginAdresse(state) });
    } catch (error) {
        next(error);
    }
});

router.get('/youtube/svar', async (req, res, next) => {
    let s;
    try {
        s = jwt.verify(String(req.query.state || ''), process.env.JWT_SECRET);
        if (s.typ !== 'youtube') throw new Error('forkert state');
    } catch {
        return res.status(400).type('text/plain; charset=utf-8')
            .send('Linket er udløbet eller ugyldigt. Gå tilbage til admin → Livestream og tryk "Forbind YouTube-kanal" igen.');
    }
    // Roddomænet: videre til klubbens eget subdomæne med det samme svar fra Google
    if (req.accessMode === 'marketing') {
        const domaene = process.env.APP_DOMAIN;
        if (!domaene || !String(s.vaert).endsWith('.' + domaene)) return res.status(400).send('Ugyldig adresse');
        const q = new URLSearchParams(req.query).toString();
        return res.redirect(302, `https://${s.vaert}/api/livestream/youtube/svar?${q}`);
    }
    const tilAdmin = (status, besked) => res.redirect(302,
        `/admin.html?youtube=${status}${besked ? `&besked=${encodeURIComponent(besked)}` : ''}#livestream`);
    try {
        if (!ytTilladt(req) || s.vaert !== req.hostname || s.tenant !== tenantKey(req)) {
            return res.status(400).send('Ugyldig adresse');
        }
        const nu = Date.now();
        for (const [n, udloeb] of _brugteStates) if (udloeb < nu) _brugteStates.delete(n);
        if (_brugteStates.has(s.n)) return tilAdmin('fejl', 'Linket er allerede brugt — prøv igen');
        _brugteStates.set(s.n, s.exp * 1000);
        const cookie = laesCookie(req, YT_COOKIE);
        res.clearCookie(YT_COOKIE, ytCookieValg(req));
        if (!sammeNonce(cookie, s.n)) {
            console.warn(`[livestream] ${tenantKey(req)}: YouTube-svar uden browserens cookie afvist`);
            return tilAdmin('fejl', 'Forbindelsen skal gøres færdig i den browser, hvor du trykkede "Forbind YouTube-kanal" — prøv igen');
        }
        // Afbrudt hos Google (fx "Annuller")
        if (req.query.error || !req.query.code) return tilAdmin('afbrudt');

        const t = await youtube.byttKode(String(req.query.code));
        const k = await youtube.kanal(t.access_token);
        if (!k) {
            await youtube.tilbagekald(t.refresh_token);
            return tilAdmin('fejl', 'Google-kontoen har ingen YouTube-kanal. Opret kanalen på YouTube, eller vælg en anden konto');
        }
        // Udsendelser fra den forrige forbindelse (fx udløbet midt i en kamp) lukkes,
        // før de glemmes: med den nye adgang, når det er samme kanal — ellers med den gamle
        const foer = await ytForbindelse(req);
        if (foer) {
            const token = foer.kanal_id === k.id ? t.access_token
                : ytBrugbar(foer) ? await ytToken(req, foer).catch(() => null) : null;
            if (token) await ytAfslutAabne(req, token);
        }
        await query(
            `INSERT INTO livestream_youtube (id, refresh_token, kanal_id, kanal_navn, fejl) VALUES (1, ?, ?, ?, NULL)
             ON DUPLICATE KEY UPDATE refresh_token = VALUES(refresh_token), kanal_id = VALUES(kanal_id),
                kanal_navn = VALUES(kanal_navn), fejl = NULL, forbundet = CURRENT_TIMESTAMP`,
            [krypter(t.refresh_token), k.id, tekst255(k.navn)]);
        // Nøglerne hører til kanalen — en anden (eller samme igen) får nye
        await query(`UPDATE court_streams SET ${ytStreamFelter}`);
        youtube.glemAdgang(tenantKey(req));
        ytGlemPauser(tenantKey(req));
        console.log(`[livestream] ${tenantKey(req)}: YouTube-kanalen "${k.navn}" er forbundet`);
        tilAdmin('forbundet');
    } catch (error) {
        if (error instanceof youtube.YoutubeFejl) return tilAdmin('fejl', error.message);
        next(error);
    }
});

// DELETE /api/livestream/youtube — fjern forbindelsen: igangværende udsendelser
// afsluttes, adgangen tilbagekaldes hos Google, og banerne bruger igen den
// indtastede nøgle (hvis der er en)
router.delete('/youtube', livestreamAdmin, async (req, res, next) => {
    try {
        const f = await ytForbindelse(req);
        if (f && f.refresh) {
            const token = await ytToken(req, f).catch(() => null);
            if (token) await ytAfslutAabne(req, token);
            await youtube.tilbagekald(f.refresh);
        }
        await query('DELETE FROM livestream_youtube WHERE id = 1');
        await query(`UPDATE court_streams SET ${ytStreamFelter}`);
        youtube.glemAdgang(tenantKey(req));
        ytGlemPauser(tenantKey(req));
        console.log(`[livestream] ${tenantKey(req)}: YouTube-kanalen er fjernet`);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/livestream/kamera/:tokenId — kameraet ved denne TV-PC filmer bane N
// (null = intet kamera). Ét adgangslink pr. bane: to PC'er på samme nøgle
// afviser hinanden — og bruger flere PC'er linket, sender kun én (POST /pc)
router.put('/kamera/:tokenId', livestreamAdmin, async (req, res, next) => {
    try {
        const id = Number(req.params.tokenId);
        const link = Number.isInteger(id) && await queryOne(
            "SELECT id FROM device_tokens WHERE id = ? AND token_type = 'permanent'", [id]);
        if (!link) return res.status(404).json({ error: 'Adgangslinket findes ikke' });
        // Netværkskameraet ({ net: { vaert, bruger, kode } } eller { net: null } = USB igen).
        // kode udeladt: den gemte beholdes; '' fjerner den. Krypteres (config/hemmelig.js)
        if (req.body && 'net' in req.body) {
            if (req.body.net === null) {
                await query('UPDATE device_tokens SET camera_net_host = NULL, camera_net_user = NULL, camera_net_pass = NULL WHERE id = ?', [id]);
                console.log(`[livestream] ${tenantKey(req)} adgangslink ${id}: netværkskameraet fjernet — USB-kameraet bruges`);
                return res.json({ success: true });
            }
            const net = ls.rensNetKamera(req.body.net);
            if (net.fejl) return res.status(400).json({ error: net.fejl });
            const kode = net.kode === undefined ? undefined : net.kode ? krypter(net.kode) : null;
            await query(`UPDATE device_tokens SET camera_net_host = ?, camera_net_user = ?${kode !== undefined ? ', camera_net_pass = ?' : ''}
                          WHERE id = ?`, [net.vaert, net.bruger || null, ...(kode !== undefined ? [kode] : []), id]);
            // Aldrig koden i loggen — kun om den er skiftet
            console.log(`[livestream] ${tenantKey(req)} adgangslink ${id}: netværkskamera ${net.vaert.replace(/[?#].*$/, '')}` +
                (net.bruger ? ` (bruger ${net.bruger})` : '') + (kode !== undefined ? (kode ? ', ny kode' : ', kode fjernet') : ''));
            return res.json({ success: true });
        }
        // Kun kameraet på PC'en ({ enhed }): by-id-linket, eller null = PC'en vælger selv.
        // Banen røres ikke
        if (req.body && 'enhed' in req.body && !('bane' in req.body)) {
            const enhed = ls.rensKameraEnhed(req.body.enhed);
            if (req.body.enhed != null && !enhed) return res.status(400).json({ error: 'Ugyldigt kamera' });
            await query('UPDATE device_tokens SET camera_device = ? WHERE id = ?', [enhed, id]);
            return res.json({ success: true });
        }
        const bane = req.body && req.body.bane != null ? baneNr(req.body.bane) : null;
        if (req.body && req.body.bane != null && !bane) return res.status(400).json({ error: 'Ugyldig bane' });
        if (bane) await query('UPDATE device_tokens SET camera_court = NULL WHERE camera_court = ? AND id <> ?', [bane, id]);
        // camera_manual: admin har valgt — den automatiske (POST /pc) rører ikke linket mere
        await query('UPDATE device_tokens SET camera_court = ?, camera_manual = 1 WHERE id = ?', [bane, id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// ---- Kameravisning på TV'et (se ls.startVisning) ----

// POST /api/livestream/kamera/:tokenId/visning { vis: true|false } — admin viser
// kameraet ved denne TV-PC på PC'ens eget TV i 5 minutter (eller lukker det igen).
// TV-siden får besked med det samme (config-event) og henter GET /tv/kamera-visning
router.post('/kamera/:tokenId/visning', livestreamAdmin, async (req, res, next) => {
    try {
        const id = Number(req.params.tokenId);
        const link = Number.isInteger(id) && await queryOne(
            `SELECT id, name FROM device_tokens WHERE id = ? AND is_active = 1 AND token_type = 'permanent'
                AND destination LIKE 'tv%'`, [id]);
        if (!link) return res.status(404).json({ error: 'Adgangslinket findes ikke' });
        const tenant = tenantKey(req);
        if (!req.body || req.body.vis !== true) {
            if (ls.stopVisning(tenant, id)) {
                console.log(`[livestream] ${tenant} "${link.name}": kameravisningen på TV'et lukket af admin`);
                publishConfigChange(req, 'kamera-visning');
            }
            return res.json({ visning: null });
        }
        const s = ls.statusFor(tenant)[id];
        const spaerret = ls.visningSpaerret(s);
        if (spaerret) return res.status(409).json({ error: spaerret });
        const til = ls.startVisning(tenant, id, s.navn);
        console.log(`[livestream] ${tenant} "${s.navn || link.name}": kameraet vises på TV'et i ${ls.VISNING_MS / 60000} min`);
        publishConfigChange(req, 'kamera-visning');
        res.json({ visning: { til: new Date(til).toISOString() } });
    } catch (error) {
        next(error);
    }
});

// GET /api/livestream/tv/kamera-visning — TV-siden: skal den vise kameraet nu?
// Med skærmens eget adgangslink (TV-linket på PC'en med kameraet). Vend, spejl
// og opløsning som i streamen, så billedet på TV'et er det, YouTube vil få
router.get('/tv/kamera-visning', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        // I direct-mode (lokal installation) sætter middlewaren ingen bruger: læs selv linkets token
        let bruger = req.user;
        if (!bruger && req.accessMode !== 'club' && /^Bearer /.test(req.get('Authorization') || '')) {
            try { bruger = jwt.verify(req.get('Authorization').slice(7), process.env.JWT_SECRET); } catch { bruger = null; }
        }
        const tokenId = bruger && bruger.role === 'device' && Number.isInteger(bruger.tokenId) ? bruger.tokenId : null;
        const tenant = tenantKey(req);
        const v = tokenId ? ls.visning(tenant, tokenId) : null;
        if (!v) return res.json({ aktiv: false });
        const link = await queryOne('SELECT camera_court FROM device_tokens WHERE id = ? AND is_active = 1', [tokenId]);
        const bane = link ? link.camera_court : null;
        const opsaetning = bane ? await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]) : null;
        const indst = await hentIndstillinger();
        // Logoet i hjørnet: banens valg (standard klubbens), men kun hvis der er et logo at vise
        const logoValg = (opsaetning && opsaetning.logo) || 'klub';
        const harLogo = logoValg === 'klub'
            ? !!(await klubLogo(req, indst).catch(() => ({ url: logoUrl(req, indst.logo) }))).url
            : logoValg === 'sponsor' && bane ? !!(await sponsorPaaBane(bane).catch(() => null)) : false;
        res.json(ls.visningTilTv({ v, s: ls.statusFor(tenant)[tokenId], indst, opsaetning, bane, harLogo }));
    } catch (error) {
        next(error);
    }
});

// POST/DELETE /api/livestream/baner/:bane/hele-dagen — admin starter banen
// for resten af dagen (en turnering): alt sendes, også mellem kampene, til
// TV-PC'en slukker kl. 23:59. Alle kampe sendes, også ungdom og turneringskampe
// uden "Stream kampen" — så admin skal have bekræftet, at alle er spurgt
router.post('/baner/:bane/hele-dagen', livestreamAdmin, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        const o = bane && await queryOne('SELECT enabled, stream_key FROM court_streams WHERE court_number = ?', [bane]);
        if (!o || !o.enabled || (!o.stream_key && !ytBrugbar(await ytForbindelse(req)))) {
            return res.status(400).json({ error: 'Banen skal have en stream-nøgle (eller en forbundet YouTube-kanal) og flueben i "Livestream slået til" først' });
        }
        if (!req.body || req.body.bekraeftet !== true) {
            return res.status(400).json({ error: 'Bekræft, at alle spillere — og forældre til spillere under 18 — har sagt ja til at blive sendt. Genindlæs siden, hvis du ikke bliver spurgt' });
        }
        await query('UPDATE court_streams SET all_day_until = ? WHERE court_number = ?', [new Date(ls.dagensSlut()), bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: sendes hele dagen`);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.delete('/baner/:bane/hele-dagen', livestreamAdmin, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        // En kamp startet på tabletten, stoppet midt i: det sendte slettes på
        // YouTube (ls.sletVedStop). Hele dagen (en turnering) slettes aldrig
        const o = await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]);
        const s = ls.startet(o);
        const slet = !!s && s.start === 'valgt' && ls.sletVedStop(o, { faerdig: await banensKampAfgjort(bane) });
        await query(`UPDATE court_streams SET all_day_until = NULL, armed_until = NULL, manual_since = NULL${slet ? ', yt_slet = 1' : ''} WHERE court_number = ?`, [bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: stoppet i admin${slet ? ' — udsendelsen slettes' : ''}`);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// POST/DELETE /api/livestream/baner/:bane/holdkamp-stop — "Stop for i dag":
// banen sendes ikke af sig selv på grund af en holdkamp resten af dagen (til
// kl. 23:59). DELETE: "Send holdkampen igen". Det, der er startet med en knap
// (hele dagen, tablettens start), røres ikke — det har sit eget Stop.
router.post('/baner/:bane/holdkamp-stop', livestreamAdmin, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        const o = bane && await queryOne('SELECT court_number FROM court_streams WHERE court_number = ?', [bane]);
        if (!o) return res.status(404).json({ error: 'Banen har ingen livestream-opsætning' });
        // Stoppet midt i en delkamp: det sendte slettes på YouTube (ls.sletVedStop)
        const h = await holdkampPaaBane(bane);
        const slet = !!h && !!h.delkamp && await sletDelkampVedStop(bane, h);
        await query(`UPDATE court_streams SET holdkamp_stop_until = ?${slet ? ', yt_slet = 1' : ''} WHERE court_number = ?`, [new Date(ls.dagensSlut()), bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: holdkampen stoppet for i dag i admin${slet ? ' — udsendelsen slettes' : ''}`);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.delete('/baner/:bane/holdkamp-stop', livestreamAdmin, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        await query('UPDATE court_streams SET holdkamp_stop_until = NULL, yt_slet = 0 WHERE court_number = ?', [bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: holdkampen sendes igen`);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// Tabletten på banen (Indstillinger → Start livestream). Ikke QR-telefoner:
// det er klubbens tablet, der beslutter, om kampen kommer på YouTube
const tablet = [requireWriteAuthInClubMode, ikkeQrSession];

// GET /api/livestream/bane/:bane — kan banen sendes, og er den startet?
router.get('/bane/:bane', tablet, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        res.json(await baneStatus(req, bane));
    } catch (error) {
        next(error);
    }
});

// POST /api/livestream/bane/:bane/start — kampen på banen sendes, eller den
// næste, hvis den starter inden 5 minutter
router.post('/bane/:bane/start', tablet, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        const foer = await baneStatus(req, bane);
        if (!foer.kan) return res.status(409).json({ error: 'Livestream er ikke sat op til banen i admin' });
        // Sendes kampen allerede (af sig selv eller valgt), er der intet at starte —
        // ellers ville trykket gælde den næste kamp, som ingen har sagt ja til
        const sendes = foer.holdkamp || foer.turnering || (foer.start === 'valgt' && !await banensKampAfgjort(bane));
        if (foer.start !== 'hele-dagen' && !sendes) {
            await query('UPDATE court_streams SET armed_until = ?, manual_since = NULL WHERE court_number = ?',
                [new Date(Date.now() + ls.KLAR_MS), bane]);
            console.log(`[livestream] ${tenantKey(req)} bane ${bane}: startet på tabletten`);
        }
        res.json(await baneStatus(req, bane));
    } catch (error) {
        next(error);
    }
});

// POST /api/livestream/bane/:bane/stop — tablettens start fortrydes. Hele
// dagen stoppes kun i admin, og holdkampe sendes stadig af sig selv
router.post('/bane/:bane/stop', tablet, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        // Stoppet midt i kampen: det sendte slettes på YouTube (ls.sletVedStop)
        const o = await queryOne('SELECT * FROM court_streams WHERE court_number = ?', [bane]);
        const s = ls.startet(o);
        const slet = !!s && s.start === 'valgt' && ls.sletVedStop(o, { faerdig: await banensKampAfgjort(bane) });
        await query(`UPDATE court_streams SET armed_until = NULL, manual_since = NULL${slet ? ', yt_slet = 1' : ''} WHERE court_number = ?`, [bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: stoppet på tabletten${slet ? ' — udsendelsen slettes' : ''}`);
        res.json(await baneStatus(req, bane));
    } catch (error) {
        next(error);
    }
});

// POST /api/livestream/bane/:bane/spring-over — "Stop for denne kamp" under en
// holdkamp: delkampen på banen sendes ikke (migration 055). Den næste delkamp,
// der sættes på banen, sendes igen af sig selv. Det samme gælder en
// turneringskamp med "Stream kampen". DELETE: "Send kampen alligevel".
router.post('/bane/:bane/spring-over', tablet, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        // Turneringskampen, der sendes, huskes som -id (som yt_delkamp)
        const t = (await baneStatus(req, bane)).turnering ? await streamTurneringskamp(bane) : null;
        const h = t ? { delkamp: -Number(t.id), delkampFaerdig: false } : await holdkampPaaBane(bane);
        if (!h || !h.delkamp) return res.status(409).json({ error: 'Kampen på banen sendes ikke af sig selv' });
        const slet = await sletDelkampVedStop(bane, h);
        await query(`UPDATE court_streams SET holdkamp_spring_over = ?${slet ? ', yt_slet = 1' : ''} WHERE court_number = ?`, [h.delkamp, bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: delkamp ${h.delkamp} sprunget over på tabletten${slet ? ' — udsendelsen slettes' : ''}`);
        res.json(await baneStatus(req, bane));
    } catch (error) {
        next(error);
    }
});

router.delete('/bane/:bane/spring-over', tablet, async (req, res, next) => {
    try {
        const bane = baneNr(req.params.bane);
        if (!bane) return res.status(404).json({ error: 'Bane ikke fundet' });
        await query('UPDATE court_streams SET holdkamp_spring_over = NULL, yt_slet = 0 WHERE court_number = ?', [bane]);
        console.log(`[livestream] ${tenantKey(req)} bane ${bane}: delkampen sendes alligevel`);
        res.json(await baneStatus(req, bane));
    } catch (error) {
        next(error);
    }
});

// POST /api/livestream/pc — TV-PC'ens stream-tjeneste (kiosk: stream) spørger
// hvert par sekunder, om den skal sende, og fortæller, hvordan det går. Ingen
// login: adgangslinkets token i X-Adgangslink, som rapporten (pc-rapport).
// Nøglen er kun med, når der skal sendes.
router.post('/pc', async (req, res, next) => {
    try {
        if (req.accessMode !== 'club' && req.accessMode !== 'direct') {
            return res.status(404).json({ error: 'Endpoint ikke fundet' });
        }
        const token = req.get('X-Adgangslink');
        if (!gyldigtToken(token)) return res.status(401).json({ error: 'Mangler adgangslink' });
        // Ikke QR-kodens link (match_session, nr. 21d): dets token står i QR-koden
        const link = await queryOne(
            `SELECT id, camera_court, camera_manual, kamera_spaerret, camera_device, destination, token_type,
                    camera_net_host, camera_net_user, camera_net_pass
               FROM device_tokens WHERE token = ? AND is_active = 1
                AND COALESCE(token_type, 'permanent') <> 'match_session'`, [token]);
        if (!link) return res.status(403).json({ error: 'Ugyldigt eller tilbagekaldt adgangslink' });

        const pc = ls.rensStatus(req.body);
        const tenant = tenantKey(req);
        let bane = link.camera_court;
        // Nyt kamera i en TV-PC: på linkets egen bane, hvis den er ledig (se ls.autoKameraBane)
        const auto = ls.autoKameraBane(link, !!pc.kamera);
        if (auto) {
            const findes = await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [auto]);
            const optaget = await queryOne(
                'SELECT id FROM device_tokens WHERE camera_court = ? AND is_active = 1 AND id <> ?', [auto, link.id]);
            if (findes && !optaget) {
                await query('UPDATE device_tokens SET camera_court = ? WHERE id = ? AND camera_court IS NULL AND camera_manual = 0',
                    [auto, link.id]);
                bane = auto;
                console.log(`[livestream] ${tenant} bane ${auto}: kameraet ved "${pc.navn || link.id}" (${pc.kamera}) sat på banen af sig selv`);
            }
        }
        // Én PC pr. adgangslink sender (se ls.maaBrugeKamera). De andre får
        // "anden-pc" og ser ikke nøglen; banen og statussen røres ikke (og
        // en PC uden kamera er ikke en advarsel værd — se ls.svarTilAnden)
        if (bane && !ls.maaBrugeKamera(tenant, link.id, ls.pcNoegle(pc, klientIp(req)), !!pc.kamera)) {
            const { advar, svar } = ls.svarTilAnden(pc, bane);
            if (advar) ls.registrerAnden(tenant, link.id, pc, klientIp(req));
            return res.json(svar);
        }
        const foer = ls.statusFor(tenant)[link.id];
        // Et kamera, men ingen bane endnu: "kamera: true" får PC'en til at spørge
        // hvert 10. sekund (ellers hvert 5. minut) — så admin ser den med det
        // samme og den er klar, så snart en bane vælges
        let svar = { kamera: !!pc.kamera, send: false, grund: pc.kamera ? 'ingen-bane-valgt' : 'intet-kamera' };
        let livetavle = null;   // til live-siden — også når overlayet er slået fra
        if (bane) {
            const indst = await hentIndstillinger();
            const yt = await ytForbindelse(req);
            const { court, opsaetning, gs, sidste, b } = await banensBeslutning(bane, {
                // Lige efter en genstart kender serveren ikke PC'en: så gælder det, den selv siger
                senderNu: foer ? !!(foer.online && foer.sender) : !!pc.sender, indst, yt });
            // Tablettens "Start livestream" gælder nu kampen på banen — og kun den
            if (b.vaelg) {
                await query('UPDATE court_streams SET manual_since = UTC_TIMESTAMP(), armed_until = NULL WHERE court_number = ?', [bane]);
            } else if (b.glem) {
                await query('UPDATE court_streams SET manual_since = NULL WHERE court_number = ?', [bane]);
            } else if (b.glemKlar) {
                await query('UPDATE court_streams SET armed_until = NULL WHERE court_number = ?', [bane]);
            }
            // Hele dagen mellem kampene: et tomt scoreboard (gennemsigtigt billede)
            const rk = b.kilde === 'gs' ? gs : b.kilde === 'sidste' ? sidste : null;
            const dbl = rk && rk.is_doubles != null ? !!rk.is_doubles : !!(court && court.is_doubles);
            // YouTube-kanalen forbundet: banens nøgle derfra, en ny udsendelse, når
            // banen begynder at sende, og den afsluttes, når banen holder op
            const ytKilde = ytBrugbar(yt) && opsaetning && (b.send || opsaetning.yt_broadcast_id)
                ? await ytStyr(req, yt, bane, opsaetning, b, {
                    senderNu: !!(foer && foer.sender && pc.sender && Date.now() - foer.senderSiden >= 60 * 1000),
                    tvingTjek: !!(pc.sender && foer && !foer.sender),
                    // Hvornår billedet kom (registrer() sætter senderSiden lidt efter)
                    billede: pc.sender ? (foer && foer.sender ? foer.senderSiden : Date.now()) : null })
                : null;
            const kilde = ytKilde || (b.send ? ytNoedKilde(yt, opsaetning, b) : null) ||
                (opsaetning && opsaetning.stream_key ? { url: opsaetning.stream_url, noegle: opsaetning.stream_key } : null);
            svar = { kamera: true, bane, send: b.send && !!kilde, grund: b.send && !kilde ? 'youtube-fejl' : b.grund };
            if (svar.send) {
                svar.url = kilde.url;
                svar.noegle = kilde.noegle;
                svar.overlay = !!opsaetning.overlay;
                svar.linjer = opsaetning.overlay ? ls.overlayLinjer(rk, dbl) : [];
                // Klublogoerne ud for navnene (som på TV'et) — en fejl i logoerne må
                // aldrig stoppe streamen
                const navnLogoer = opsaetning.overlay && rk
                    ? await navneLogoer(req, rk, dbl, bane).catch(e => { console.error('[livestream] logoer:', e.message); return null; })
                    : null;
                svar.tavle = opsaetning.overlay ? ls.overlayTavle(rk, dbl, bane, navnLogoer) : null;
                // Nye Badminton TV-versioner: opløsning, kvalitet, kameraet og logoet (ældre ser bort fra det)
                svar.video = ls.videoTilPc(indst, opsaetning);
                svar.logo = opsaetning.logo === 'klub'
                    ? (await klubLogo(req, indst).catch(() => ({ url: logoUrl(req, indst.logo) }))).url
                    : opsaetning.logo === 'sponsor' ? await sponsorPaaBane(bane) : null;
                livetavle = svar.tavle || ls.overlayTavle(rk, dbl, bane);
            }
        }
        // Kameraet vises på TV'et (admin: "Vis kamera på TV'et"): skal banen sendes
        // (eller sender PC'en allerede), går udsendelsen forud — visningen lukkes, og
        // PC'en venter et par sekunder, til browseren har sluppet kameraet
        if ((svar.send || pc.sender) && ls.visningHolderKamera(tenant, link.id)) {
            if (ls.stopVisning(tenant, link.id)) {
                console.log(`[livestream] ${tenant} "${pc.navn || link.id}" bane ${bane || '-'}: kameravisningen på TV'et lukket — banen skal sendes`);
                publishConfigChange(req, 'kamera-visning');
            }
            if (!pc.sender) {
                svar = { kamera: true, bane, send: false, grund: 'kamera-visning' };
                livetavle = null;
            }
        }
        // Mens browseren har kameraet, tager PC'en ingen prøvebilleder (nye versioner)
        svar.kameraVisning = ls.visningHolderKamera(tenant, link.id);
        const { ny } = ls.registrer(tenant, link.id, { ...pc, bane: bane || null, grund: svar.grund, skalSende: !!svar.send, tavle: livetavle }, klientIp(req));
        // Til backend-loggen, når PC'en begynder/holder op med at sende eller får en ny fejl
        if (!foer || foer.sender !== ny.sender || (ny.fejl && foer.fejl !== ny.fejl)) {
            console.log(`[livestream] ${tenant} "${ny.navn || link.id}" bane ${bane || '-'}: ` +
                (ny.fejl ? `fejl: ${ny.fejl}` : ny.sender ? 'sender' : `sender ikke (${svar.grund})`));
        }
        // Kameraet, admin har valgt for PC'en (migration 047) — null: PC'en vælger selv
        svar.kameraEnhed = link.camera_device || null;
        // Netværkskameraet (migration 060): adresse, bruger og koden (dekrypteret) —
        // kun til PC'en med adgangslinket. Med et netværkskamera spørger PC'en ofte
        // (kamera: true), også før det har svaret, så admin ser fejlen med det samme
        if (link.camera_net_host) {
            svar.netKamera = { vaert: link.camera_net_host, bruger: link.camera_net_user || '',
                kode: link.camera_net_pass ? (dekrypter(link.camera_net_pass) || '') : '' };
            svar.kamera = true;
        }
        res.json(svar);
    } catch (error) {
        next(error);
    }
});

// ---- Klubbens live-side (/live) ----
// Offentlig som oversigten: banerne, der sender lige nu, med stillingen og
// YouTube-udsendelsen. Kun det, seerne alligevel kan se — private udsendelser
// vises ikke. Svaret gemmes et par sekunder, så mange seere ikke giver mange opslag.
const LIVE_CACHE_MS = 3000;
const _live = new Map();   // tenant -> { t, data }
const INDLEJR_CACHE_MS = 10 * 60 * 1000;
const _indlejr = new Map(); // video-id -> { t, ok }

// Må udsendelsen vises på andre sider? YouTubes oEmbed svarer 401, når kanalen
// ikke tillader indlejring (så viser live-siden et billede med link i stedet)
async function kanIndlejres(id) {
    const gemt = _indlejr.get(id);
    if (gemt && Date.now() - gemt.t < INDLEJR_CACHE_MS) return gemt.ok;
    let ok = false;
    try {
        const r = await fetch('https://www.youtube.com/oembed?format=json&url=' +
            encodeURIComponent(`https://www.youtube.com/watch?v=${id}`), { signal: AbortSignal.timeout(5000) });
        ok = r.ok;
    } catch { /* YouTube kunne ikke nås: link i stedet */ }
    _indlejr.set(id, { t: Date.now(), ok });
    if (_indlejr.size > 500) _indlejr.delete(_indlejr.keys().next().value);
    return ok;
}

// GET /api/livestream/live — til live-siden, uden login
router.get('/live', async (req, res, next) => {
    try {
        if (req.accessMode !== 'club' && req.accessMode !== 'direct') {
            return res.status(404).json({ error: 'Endpoint ikke fundet' });
        }
        const tenant = tenantKey(req);
        const gemt = _live.get(tenant);
        if (gemt && Date.now() - gemt.t < LIVE_CACHE_MS) return res.json(gemt.data);

        const indst = await hentIndstillinger();
        const yt = await ytForbindelse(req);
        const video = ytBrugbar(yt) && indst.ytSynlighed !== 'private';
        const raekker = await query('SELECT court_number, yt_broadcast_id, yt_status FROM court_streams');
        const udsendelser = new Map(raekker.map(r => [r.court_number, r.yt_broadcast_id]));
        // "LIVE" kun når YouTube selv er live (nr. 40) — kun med forbundet kanal
        const ytStatus = new Map(raekker.map(r => [r.court_number, r.yt_status]));
        const baner = ls.liveBaner(ls.statusFor(tenant), udsendelser, { video, kanal: ytBrugbar(yt), ytStatus });
        for (const b of baner) if (b.video) b.video.indlejres = await kanIndlejres(b.video.id);
        const klub = await klubLogoData(req).catch(() => ({}));
        const logo = await klubLogo(req, indst).catch(() => ({ url: null }));
        const data = {
            klub: klub.klubnavn || null,
            logo: logo.url || null,
            kanal: yt && yt.kanal_id && video
                ? { navn: yt.kanal_navn || '', url: `https://www.youtube.com/channel/${encodeURIComponent(yt.kanal_id)}` } : null,
            baner
        };
        _live.set(tenant, { t: Date.now(), data });
        res.set('Cache-Control', 'no-store');
        res.json(data);
    } catch (error) {
        next(error);
    }
});

module.exports = router;
module.exports.ytVagt = ytVagt;
module.exports._ytGlemSet = () => _ytSet.clear();   // til tests
module.exports.ytSynlighedJob = ytSynlighedJob;
module.exports._ytPauseTil = _ytPauseTil;        // til tests
