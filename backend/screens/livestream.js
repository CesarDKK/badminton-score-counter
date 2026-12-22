// Livestream fra TV-PC'ens USB-kamera (kiosk: /usr/lib/badminton-tv/stream).
//
// Klubben indtaster en stream-nøgle pr. bane (court_streams), og adgangslinket
// til TV-PC'en med kameraet får "kameraet filmer bane N" (device_tokens.
// camera_court). PC'en spørger hvert par sekunder med sit adgangslink, og
// serveren afgør, om der skal sendes — så reglen ligger ét sted:
//
//   - holdkampe sendes af sig selv, én video pr. delkamp (Jespers valg
//     2026-11-21): mens delkampen spilles på banen og 2 minutter efter, den er
//     afgjort — ikke mellem delkampene. En anden kamp på banen, efter dens
//     delkamp er færdig, er ikke holdkampens og sendes ikke af sig selv
//   - en afgjort kamp sendes 2 minutter mere (admin: 0–10) — også hvis banen ryddes inden
//     (sidste afsluttede kamp)
//   - andre kampe kun, når nogen har trykket "Start livestream" på tabletten:
//     kampen på banen, eller den næste, hvis den starter inden 5 minutter —
//     og kun den ene kamp (Jespers valg 2026-10-29)
//   - "Send hele dagen" i admin: alt på banen, også mellem kampene, til
//     PC'en slukker om aftenen (en turnering med mange kampe i træk)
//   - badmintonplanner-kampe sendes aldrig (Jespers valg 2026-10-28)
//   - en kamp, ingen har rørt i 30 minutter, er glemt på banen — ingen stream
//
// Ren logik (validering, beslutning, overlay, PC'ernes status) — ruterne ligger
// i routes/livestream.js.

const LogoMatch = require('../config/logoMatch');
const NameDisplay = require('../config/nameDisplay');

const STANDARD_URL = 'rtmps://a.rtmps.youtube.com:443/live2';
const EFTER_MS = 2 * 60 * 1000;
const STILLE_MS = 30 * 60 * 1000;
const KLAR_MS = 5 * 60 * 1000;           // "Start livestream" venter så længe på en kamp
const VALGT_MAX_MS = 4 * 60 * 60 * 1000; // en valgt kamp glemmes senest efter 4 timer
const SIDSTE_MS = 5 * 60 * 1000;         // hele dagen: den sidste kamp i billedet så længe (som TV'et)
const HOLDKAMP_PAUSE_MS = 45 * 60 * 1000; // holdkamp uden start/slut på en delkamp så længe (og ingen tælling i STILLE_MS): forladt
const NAVN_MAX = 26;

const tekst = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

function tid(v) {
    if (v == null) return null;
    const t = v instanceof Date ? v.getTime() : new Date(v).getTime();
    return Number.isFinite(t) ? t : null;
}

// ---------- Opsætning (admin) ----------

// rtmp:// eller rtmps:// med en vært — YouTube, Facebook og andre RTMP-tjenester
function gyldigUrl(url) {
    if (typeof url !== 'string' || url.length > 255 || /\s/.test(url)) return false;
    try {
        const u = new URL(url);
        return (u.protocol === 'rtmp:' || u.protocol === 'rtmps:') && !!u.hostname && !u.username && !u.password;
    } catch {
        return false;
    }
}

// Nøglen sættes efter adressen (…/live2/<nøgle>). Facebooks nøgler har
// ?s_bl=…&a=… med, så synlige ASCII-tegn er tilladt — men ingen skråstreg
function gyldigNoegle(n) {
    return typeof n === 'string' && /^[\x21-\x2e\x30-\x7e]{4,300}$/.test(n);
}

// Admins PUT /api/livestream/baner/:bane. Returnerer { fejl } eller felterne
// der skal gemmes. stream_key: undefined = uændret, null = fjern.
function rensOpsaetning(body) {
    if (!body || typeof body !== 'object') return { fejl: 'Ugyldige data' };
    const ud = {
        enabled: !!body.enabled,
        overlay: body.overlay === undefined ? true : !!body.overlay,
        stream_url: body.streamUrl ? tekst(body.streamUrl, 255) : STANDARD_URL
    };
    if (!gyldigUrl(ud.stream_url)) return { fejl: 'Stream-adressen skal starte med rtmp:// eller rtmps://' };
    // Kameraet på banen (migration 035) — undefined = uændret
    for (const [felt, kolonne] of [['vend', 'flip_180'], ['spejl', 'mirror'], ['autofokus', 'autofocus'], ['lyd', 'sound']]) {
        if (body[felt] !== undefined) ud[kolonne] = !!body[felt];
    }
    if (body.logo !== undefined) {
        if (!LOGOER.includes(body.logo)) return { fejl: 'Ugyldigt logo' };
        ud.logo = body.logo;
    }
    if (body.fjernNoegle) {
        ud.stream_key = null;
    } else if (body.streamKey !== undefined && body.streamKey !== '') {
        const n = String(body.streamKey).trim();
        if (!gyldigNoegle(n)) return { fejl: 'Stream-nøglen ser forkert ud — kopiér den igen fra YouTube Studio' };
        ud.stream_key = n;
    }
    return ud;
}

// Til admin: kun slutningen af nøglen, så den kan genkendes
function noegleSlut(n) {
    return n ? '…' + String(n).slice(-4) : null;
}

// ---------- Indstillinger for streamen (admin → Livestream) ----------
//
// Fælles for klubben: settings 'livestream' (JSON). Pr. bane: court_streams
// (vend, spejl, autofokus, lyd, logo). PC'en får det hele i svaret og falder
// selv tilbage til det bedste, kameraet kan (fx 30 billeder i sekundet, når
// kameraet ikke kan 60) — og melder, hvad den faktisk sender (format).

const OPLOESNINGER = { 480: [854, 480], 720: [1280, 720], 1080: [1920, 1080] };
const BILLEDER = [25, 30, 50, 60];
const KVALITETER = ['lav', 'normal', 'hoej'];
const PLACERINGER = ['top-venstre', 'top-hoejre', 'bund-venstre', 'bund-hoejre'];
const STOERRELSER = ['lille', 'normal', 'stor'];
const LOGOER = ['ingen', 'sponsor', 'klub'];
const EFTER_MAX_MIN = 10;
// YouTube-udsendelserne (kun når kanalen er forbundet): synlighed og "lavet til
// børn" — Jespers standard er offentlig og lavet til børn (chat og kommentarer fra)
const SYNLIGHEDER = ['public', 'unlisted', 'private'];
const STANDARD_INDSTILLINGER = Object.freeze({
    oploesning: 720, billeder: 30, kvalitet: 'normal', placering: 'top-venstre',
    stoerrelse: 'normal', efterMin: 2, logo: null, ytSynlighed: 'public', ytBoern: true
});

// Klubbens logo: et filnavn i klubbens upload-mappe (routes: livestream-logo-….png)
const gyldigLogoFil = (v) => typeof v === 'string' && /^livestream-logo-[a-f0-9]{16,32}\.png$/.test(v);

// settings-værdien (JSON-tekst eller null) → indstillingerne; ukendte eller
// ugyldige felter bliver standard, så en ødelagt værdi aldrig stopper streamen
function laesIndstillinger(vaerdi) {
    let r = {};
    try { r = typeof vaerdi === 'string' ? JSON.parse(vaerdi) || {} : vaerdi || {}; } catch { r = {}; }
    const ud = { ...STANDARD_INDSTILLINGER };
    if (OPLOESNINGER[r.oploesning]) ud.oploesning = Number(r.oploesning);
    if (BILLEDER.includes(Number(r.billeder))) ud.billeder = Number(r.billeder);
    if (KVALITETER.includes(r.kvalitet)) ud.kvalitet = r.kvalitet;
    if (PLACERINGER.includes(r.placering)) ud.placering = r.placering;
    if (STOERRELSER.includes(r.stoerrelse)) ud.stoerrelse = r.stoerrelse;
    if (Number.isInteger(r.efterMin) && r.efterMin >= 0 && r.efterMin <= EFTER_MAX_MIN) ud.efterMin = r.efterMin;
    if (gyldigLogoFil(r.logo)) ud.logo = r.logo;
    if (SYNLIGHEDER.includes(r.ytSynlighed)) ud.ytSynlighed = r.ytSynlighed;
    if (typeof r.ytBoern === 'boolean') ud.ytBoern = r.ytBoern;
    return ud;
}

// Admins PUT /api/livestream/indstillinger: { fejl } eller de nye indstillinger
// (logoet ændres kun med upload/slet og bevares fra foer)
function rensIndstillinger(body, foer = STANDARD_INDSTILLINGER) {
    if (!body || typeof body !== 'object') return { fejl: 'Ugyldige data' };
    const ud = { ...laesIndstillinger(foer) };
    const efter = Number(body.efterMin);
    if (body.oploesning !== undefined) {
        if (!OPLOESNINGER[body.oploesning]) return { fejl: 'Ugyldig opløsning' };
        ud.oploesning = Number(body.oploesning);
    }
    if (body.billeder !== undefined) {
        if (!BILLEDER.includes(Number(body.billeder))) return { fejl: 'Ugyldigt antal billeder i sekundet' };
        ud.billeder = Number(body.billeder);
    }
    if (body.kvalitet !== undefined) {
        if (!KVALITETER.includes(body.kvalitet)) return { fejl: 'Ugyldig kvalitet' };
        ud.kvalitet = body.kvalitet;
    }
    if (body.placering !== undefined) {
        if (!PLACERINGER.includes(body.placering)) return { fejl: 'Ugyldig placering' };
        ud.placering = body.placering;
    }
    if (body.stoerrelse !== undefined) {
        if (!STOERRELSER.includes(body.stoerrelse)) return { fejl: 'Ugyldig størrelse' };
        ud.stoerrelse = body.stoerrelse;
    }
    if (body.efterMin !== undefined) {
        if (!Number.isInteger(efter) || efter < 0 || efter > EFTER_MAX_MIN) {
            return { fejl: `Minutter efter kampen skal være 0–${EFTER_MAX_MIN}` };
        }
        ud.efterMin = efter;
    }
    if (body.ytSynlighed !== undefined) {
        if (!SYNLIGHEDER.includes(body.ytSynlighed)) return { fejl: 'Ugyldig synlighed' };
        ud.ytSynlighed = body.ytSynlighed;
    }
    if (body.ytBoern !== undefined) {
        if (typeof body.ytBoern !== 'boolean') return { fejl: 'Ugyldigt valg for "lavet til børn"' };
        ud.ytBoern = body.ytBoern;
    }
    return ud;
}

// Til PC'en, når der skal sendes: hvad den skal sende, og hvordan kameraet sidder
function videoTilPc(indst, o) {
    const [bredde, hoejde] = OPLOESNINGER[indst.oploesning] || OPLOESNINGER[720];
    return {
        bredde, hoejde,
        billeder: indst.billeder,
        kvalitet: indst.kvalitet,
        placering: indst.placering,
        stoerrelse: indst.stoerrelse,
        vend: !!(o && o.flip_180),
        spejl: !!(o && o.mirror),
        autofokus: !!(o && o.autofocus),
        lyd: !!(o && o.sound)
    };
}

// Banens sponsor-banner i streamen: bannerne roterer som på TV'et (varighed i
// sekunder), så PC'en får det, der står nu. bannere: { filename } i visningsrækkefølge
function sponsorNu(bannere, varighed, nu = Date.now()) {
    if (!Array.isArray(bannere) || !bannere.length) return null;
    const ms = Math.max(5, Number(varighed) || 20) * 1000;
    return bannere[Math.floor(nu / ms) % bannere.length].filename || null;
}

// ---------- Skal banen sendes nu? ----------

function rigtigeNavne(gs) {
    return (gs.player1_name && gs.player1_name !== 'Spiller 1') ||
        (gs.player2_name && gs.player2_name !== 'Spiller 2');
}

function aktivitet(gs) {
    return gs.player1_score > 0 || gs.player2_score > 0 || gs.player1_games > 0 ||
        gs.player2_games > 0 || gs.match_start_time != null;
}

// Banens kamp lige nu: 'kamp' (i gang eller sat på), 'afgjort' (med slut og
// om det er den ryddede, sidste kamp), 'stille' eller 'ingen-kamp'
function kampNu(gs, sidste, nu) {
    if (gs) {
        if (gs.match_completed || gs.match_end_time) {
            return { tilstand: 'afgjort', slut: tid(gs.match_end_time) ?? tid(gs.updated_at) };
        }
        if (!rigtigeNavne(gs) && !aktivitet(gs)) return { tilstand: 'ingen-kamp' };
        const sidstRoert = tid(gs.updated_at);
        if (sidstRoert !== null && nu - sidstRoert > STILLE_MS) return { tilstand: 'stille' };
        return { tilstand: 'kamp' };
    }
    const slut = sidste ? tid(sidste.match_end_time) : null;
    return slut !== null ? { tilstand: 'afgjort', slut, ryddet: true } : { tilstand: 'ingen-kamp' };
}

// Hvad der er startet med en knap: 'hele-dagen' (admin), 'valgt' (kampen på
// banen, fra tabletten) eller 'klar' (tabletten venter på næste kamp) — eller null
function startet(o, nu = Date.now()) {
    if (!o) return null;
    const dag = tid(o.all_day_until);
    if (dag !== null && dag > nu) return { start: 'hele-dagen', til: dag };
    const valgt = tid(o.manual_since);
    if (valgt !== null && nu - valgt < VALGT_MAX_MS) return { start: 'valgt' };
    const klar = tid(o.armed_until);
    if (klar !== null && klar > nu) return { start: 'klar', til: klar };
    return null;
}

// Datoen i dansk tid ('2026-11-06') — en holdkamp sendes kun den dag, den spilles
const danskDato = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen' }).format(ms);

// Holdkampen, banen er med i (routes: holdkampPaaBane): { mangler, igang,
// slut, start, roert } — delkampe der ikke er færdige, delkampe i gang, hvornår
// den seneste sluttede og startede (blev sat på en bane), og hvornår der sidst
// blev talt på en bane med en delkamp i gang. koerer: der er delkampe tilbage,
// og holdkampen er ikke forladt; slut: alle delkampe er færdige, den sidste da.
//
// Forladt (forladt: 'stille' eller 'ny-dag') er en holdkamp, hvor
//   - ingen delkamp er startet eller afsluttet i 45 minutter, og der ikke er
//     talt på en delkamp i gang i 30 minutter. Før holdt en delkamp, der bare
//     STOD som i gang (walkover aldrig tastet, skade), banen i luften uden
//     grænse — også dagen efter, mens andre trænede på den;
//   - eller den seneste delkamp startede eller sluttede en tidligere dag. En
//     holdkamp fra i går sendes aldrig af sig selv, heller ikke hvis nogen
//     tæller på dens bane i dag. (Sættes delkampene på banerne dagen før,
//     sendes der derfor først fra den første, der startes eller afsluttes på dagen.)
// Ungdomsholdkamp (team_matches.ungdom, migration 054): sendes ikke af sig selv
const erUngdomsHoldkamp = (h) => !!h && Number(h.ungdom) > 0;

function holdkampNu(h, nu = Date.now()) {
    if (!h) return { koerer: false, slut: null };
    if (Number(h.mangler) > 0) {
        const sidst = Math.max(tid(h.slut) ?? 0, tid(h.start) ?? 0);
        if (!sidst) return { koerer: false, slut: null };   // ingen delkamp har været på en bane
        if (danskDato(sidst) !== danskDato(nu)) return { koerer: false, slut: null, forladt: 'ny-dag' };
        const nylig = nu - sidst < HOLDKAMP_PAUSE_MS;
        const roert = tid(h.roert);
        const taelles = Number(h.igang) > 0 && roert !== null && nu - roert < STILLE_MS;
        if (nylig || taelles) return { koerer: true, slut: null };
        return { koerer: false, slut: null, forladt: 'stille' };
    }
    return { koerer: false, slut: tid(h.slut) };
}

// opsaetning: court_streams-rækken; gs: banens game_states-række; sidste:
// last_finished_matches (banen er ryddet); planner: banen har en
// badmintonplanner-tildeling; holdkamp: holdkampen, banen er med i
// (se holdkampNu); senderNu: PC'en sender allerede; efterMs: så længe sendes der
// efter kampen (admin, standard 2 minutter). Tiden efter en afgjort
// kamp er kun en forlængelse — en stream startes aldrig på en afgjort kamp
// (fx en badmintonplanner-kamp, hvis tildeling forsvinder, når banen ryddes).
// youtube: klubbens YouTube-kanal er forbundet (nøglen kommer derfra).
// Returnerer { send, grund, kilde } — kilde: hvis kamp der står i billedet
// ('gs', 'sidste' eller null). vaelg: tablettens "klar" bliver til kampen på
// banen; glem: den valgte kamp er forbi, så den næste ikke sendes; glemKlar:
// tablettens start blev trykket, mens kampen allerede sendes af sig selv —
// den må ikke gemme sig til den næste kamp, som ingen har sagt ja til.
function beslutning({ opsaetning, gs, sidste, planner, holdkamp = null, turneringskamp = null, senderNu = false,
    efterMs = EFTER_MS, youtube = false, nu = Date.now() }) {
    if (!opsaetning || !opsaetning.enabled) return { send: false, grund: 'slaaet-fra' };
    if (!opsaetning.stream_key && !youtube) return { send: false, grund: 'mangler-noegle' };
    if (planner) return { send: false, grund: 'badmintonplanner' };
    const k = kampNu(gs, sidste, nu);
    const s = startet(opsaetning, nu);
    const hk = holdkampNu(holdkamp, nu);
    const glem = s && s.start === 'valgt' && k.tilstand !== 'kamp' ? { glem: true } : {};
    // Kampen sendes af sig selv: tablettens start er brugt op
    const brugt = s && s.start === 'valgt' ? { glem: true } : s && s.start === 'klar' ? { glemKlar: true } : {};
    // Sendes hele banen (også mellem kampene): kampen på banen i billedet,
    // ellers den ryddede i 5 minutter, ellers et tomt scoreboard
    const kilde = k.tilstand === 'kamp' || (k.tilstand === 'afgjort' && !k.ryddet) ? 'gs'
        : k.tilstand === 'afgjort' && nu - k.slut < SIDSTE_MS ? 'sidste' : null;

    if (s && s.start === 'hele-dagen') return { send: true, grund: 'hele-dagen', kilde, ...glem };
    // Admin har trykket "Stop for i dag": holdkampen sendes ikke af sig selv —
    // men det, der er startet med en knap, sendes stadig
    const stoppet = hk.koerer && holdkampStoppet(opsaetning, nu);
    // En ungdomsholdkamp sendes heller ikke af sig selv (migration 054: Badminton
    // Danmark/DIF anbefaler ikke livestream af spillere under 18) — men kan
    // startes med vilje som en almindelig kamp (tabletten, "Send hele dagen")
    const ungdom = hk.koerer && erUngdomsHoldkamp(holdkamp);
    // Tablettens "Stop for denne kamp" (migration 055): kun delkampen på banen —
    // den næste delkamp sendes igen af sig selv
    const sprunget = hk.koerer && delkampSprungetOver(opsaetning, holdkamp);
    const hkGrund = stoppet ? 'holdkamp-stoppet' : ungdom ? 'holdkamp-ungdom'
        : sprunget ? 'holdkamp-sprunget-over' : null;
    // Holdkampe sendes af sig selv — én udsendelse pr. delkamp (Jesper
    // 2026-11-21): mens delkampen spilles på banen og minutterne efter, den er
    // afgjort (som enhver kamp herunder). Mellem delkampene sendes der ikke, så
    // hver delkamp bliver sin egen video på YouTube. delkamp: team_match_games.id
    // — ytStyr afslutter udsendelsen og opretter en ny, når den skifter.
    // Er banens delkamp færdig, er en kamp på banen ikke holdkampens (fx børn, der
    // spiller, mens holdkampen fortsætter på de andre baner): den skal startes med vilje
    if (hk.koerer && !hkGrund && k.tilstand === 'kamp' && !holdkamp.delkampFaerdig) {
        return { send: true, grund: 'holdkamp', kilde: 'gs', delkamp: holdkamp.delkamp ?? null, ...brugt };
    }
    // En turneringskamp, der skal streames (tournament_matches.stream, migration
    // 059: begge spillere — og forældre til spillere under 18 — har sagt ja):
    // mens den spilles, som en delkamp. Én video pr. kamp: delkamp er kampens id
    // med minus foran, så den aldrig forveksles med en delkamps id (yt_delkamp)
    // Tablettens "Stop for denne kamp" gælder også den (holdkamp_spring_over = -id).
    // Banens egen holdkamp-delkamp går forud, til den er færdig
    const turn = turneringskamp && turneringskamp.id && k.tilstand === 'kamp' && (!hk.koerer || holdkamp.delkampFaerdig)
        ? -Number(turneringskamp.id) : null;
    if (turn !== null && !delkampSprungetOver(opsaetning, { delkamp: turn })) {
        return { send: true, grund: 'turneringskamp', kilde: 'gs', delkamp: turn, ...brugt };
    }
    // Stoppet for denne kamp: heller ikke minutterne efter, den er afgjort
    if (hkGrund === 'holdkamp-sprunget-over' && !s) return { send: false, grund: hkGrund };
    if (k.tilstand === 'kamp') {
        if (s && s.start === 'valgt') return { send: true, grund: 'valgt', kilde: 'gs' };
        if (s && s.start === 'klar') return { send: true, grund: 'valgt', kilde: 'gs', vaelg: true };
        return { send: false, grund: turn !== null ? 'turneringskamp-sprunget-over' : hkGrund || 'ikke-startet' };
    }
    if (k.tilstand === 'afgjort') {
        return senderNu && k.slut !== null && nu - k.slut < efterMs
            ? { send: true, grund: 'afgjort', kilde: k.ryddet ? 'sidste' : 'gs', ...glem }
            : { send: false, grund: hkGrund || (k.ryddet ? 'ingen-kamp' : 'afsluttet'), ...glem };
    }
    return { send: false, grund: hkGrund || k.tilstand, ...glem };
}

// "Stop for i dag" i admin (court_streams.holdkamp_stop_until, migration 042)
function holdkampStoppet(o, nu = Date.now()) {
    const til = tid(o && o.holdkamp_stop_until);
    return til !== null && til > nu;
}

// Tablettens "Stop for denne kamp" (court_streams.holdkamp_spring_over,
// migration 055): er delkampen på banen (holdkampPaaBane.delkamp) sprunget over?
function delkampSprungetOver(o, h) {
    const over = o && o.holdkamp_spring_over;
    return over != null && !!h && h.delkamp != null && Number(over) === Number(h.delkamp);
}

// ---------- Én YouTube-udsendelse pr. delkamp (migration 056) ----------
// court_streams.yt_delkamp: delkampen, banens åbne udsendelse blev oprettet
// til. Skifter delkampen på banen, mens der sendes (den næste sættes på inden
// for minutterne efter den forrige), afsluttes udsendelsen, og en ny oprettes
// — to delkampe havner aldrig i samme video.
// Det samme gælder en kamp startet på tabletten ('valgt'): er udsendelsen fra
// før, kampen blev valgt (manual_since), hører den til kampen før. "Hele dagen"
// er én lang video og skifter aldrig.
function ytSkiftDelkamp(o, b) {
    if (!b || !b.send || !o || !o.yt_broadcast_id) return false;
    if (b.delkamp != null) return o.yt_delkamp == null || Number(b.delkamp) !== Number(o.yt_delkamp);
    if (b.grund !== 'valgt') return false;
    const valgt = tid(o.manual_since);
    const start = tid(o.yt_broadcast_start);
    return !!b.vaelg || (valgt !== null && start !== null && valgt > start);
}

// Stoppes en kamp, mens den spilles (tablettens "Stop for denne kamp" eller
// "Stop livestream", admins "Stop for i dag"), slettes det, der er sendt til
// YouTube — så ligger der ingen halve kampe (Jesper 2026-11-21). En afgjort kamp
// er hel og bliver liggende. delkamp: den stoppede delkamp — udsendelsen slettes
// kun, hvis den hører til den (null: banens kamp uden for en holdkamp).
// Returnerer true, når court_streams.yt_slet skal sættes.
function sletVedStop(o, { faerdig, delkamp = null }) {
    if (!o || !o.yt_broadcast_id || faerdig) return false;
    // Den åbne video er stadig kampen før (skiftet er ikke nået): den er hel og bliver
    if (delkamp == null && ytSkiftDelkamp(o, { send: true, grund: 'valgt' })) return false;
    return delkamp == null || (o.yt_delkamp != null && Number(o.yt_delkamp) === Number(delkamp));
}

// Delkampens navn i titlen: "HD1", "DS2", "Single 3" — "Golden set" for golden set.
// nr: nummeret blandt holdkampens delkampe i samme kategori
function delkampNavn(kat, nr) {
    const k = tekst(kat, 10);
    if (!k) return null;
    if (k === 'GS') return 'Golden set';
    if (!nr) return k;
    return k.length <= 2 ? `${k}${nr}` : `${k} ${nr}`;
}

// Til admin (Livestream): banens holdkamp, og hvorfor den sendes eller ikke.
// h: holdkampPaaBane; info: { hold1, hold2, delkamp } — delkamp er den, der har
// stået længst som i gang: { side1, side2, bane, start }. null: ingen holdkamp
// med delkampe tilbage. sendes: holdkampen får banen til at sende nu.
function holdkampTilAdmin({ holdkamp, info, opsaetning, nu = Date.now() }) {
    if (!holdkamp || !info || !(Number(holdkamp.mangler) > 0)) return null;
    const hk = holdkampNu(holdkamp, nu);
    const stoppet = holdkampStoppet(opsaetning, nu);
    const d = info.delkamp;
    const start = d ? tid(d.start) : null;
    return {
        hold: `${info.hold1 || 'Hold 1'} – ${info.hold2 || 'Hold 2'}`,
        sendes: hk.koerer && !stoppet && !erUngdomsHoldkamp(holdkamp) && !delkampSprungetOver(opsaetning, holdkamp),
        stoppet,
        // Ungdomsholdkamp: sendes aldrig af sig selv (migration 054)
        ungdom: erUngdomsHoldkamp(holdkamp),
        // Delkampen på banen er sprunget over på tabletten (migration 055)
        sprunget: delkampSprungetOver(opsaetning, holdkamp),
        // 'stille' (ingen har talt i 30 min) eller 'ny-dag' — null: ikke forladt
        forladt: hk.forladt || null,
        delkamp: d ? {
            navne: `${d.side1 || 'Hold 1'} – ${d.side2 || 'Hold 2'}`,
            bane: d.bane || null,
            // Hele minutter, delkampen har stået som i gang (sat på en bane)
            min: start !== null ? Math.max(0, Math.floor((nu - start) / 60000)) : null
        } : null
    };
}

// Til tabletten: kan banen sendes, og hvad er startet? kamera: et adgangslink
// har kameraet på banen; pc: dets status (statusFor). kameraKlar: PC'en er
// tændt og finder et USB-kamera — ellers skjuler tabletten knappen.
// efterMin: hvor længe der sendes efter kampen (indstillingerne).
// synlighed: udsendelsens synlighed på YouTube (indstillingerne) — kun når
// klubbens kanal er forbundet; med en indtastet nøgle ved serveren det ikke
// (null). Tablettens bekræftelse før "Start livestream" siger det (nr. 12B).
// turneringskamp: kampen på banen med "Stream kampen" ({ id }) — den sendes af
// sig selv. kampIGang: der spilles på banen (en kamp efter banens færdige
// delkamp er ikke holdkampens).
function tabletStatus({ opsaetning, kamera, pc, holdkamp = null, turneringskamp = null, kampIGang = false, planner = false, youtube = false,
    efterMin = EFTER_MS / 60000, ytSynlighed = null, nu = Date.now() }) {
    const fremmed = !!(holdkamp && holdkamp.delkampFaerdig && kampIGang);
    const hkSendes = holdkampNu(holdkamp, nu).koerer && !holdkampStoppet(opsaetning, nu) && !erUngdomsHoldkamp(holdkamp) && !fremmed;
    const turn = turneringskamp && turneringskamp.id && kampIGang && (fremmed || !holdkampNu(holdkamp, nu).koerer)
        ? { delkamp: -Number(turneringskamp.id) } : null;
    const kan = !!(opsaetning && opsaetning.enabled && (opsaetning.stream_key || youtube) && kamera);
    const s = kan ? startet(opsaetning, nu) : null;
    return {
        kan,
        start: s ? s.start : null,
        til: s && s.til ? new Date(s.til).toISOString() : null,
        // "● Livestream: holdkampen sendes" på tabletten — ikke når admin har stoppet
        // den for i dag, og aldrig for en ungdomsholdkamp (sendes ikke af sig selv)
        holdkamp: hkSendes && !delkampSprungetOver(opsaetning, holdkamp),
        // Turneringskampen på banen sendes af sig selv ("Stream kampen" i Turnering)
        turnering: !!turn && !delkampSprungetOver(opsaetning, turn),
        // Holdkampen (eller turneringskampen) ville sende, men tabletten har sprunget delkampen over
        // ("Stop for denne kamp") — knappen tilbyder "Send kampen alligevel"
        sprunget: (hkSendes && delkampSprungetOver(opsaetning, holdkamp)) || (!!turn && delkampSprungetOver(opsaetning, turn)),
        planner: !!planner,
        sender: !!(pc && pc.online && pc.sender),
        kameraKlar: !!(pc && pc.online && pc.kamera),
        efterMin,
        synlighed: youtube && SYNLIGHEDER.includes(ytSynlighed) ? ytSynlighed : null,
        // YouTubes egen status (nr. 40): 'live', når YouTube viste udsendelsen ved
        // seneste tjek, ellers 'starter' (ingen udsendelse endnu, eller den er ikke
        // gået live). null uden forbundet kanal — så ved tabletten kun, at der sendes
        youtube: youtube
            ? (opsaetning && opsaetning.yt_broadcast_id && opsaetning.yt_status === 'live' ? 'live' : 'starter')
            : null
    };
}

// Slutningen af dagen i dansk tid (kl. 23:59, når TV-PC'en slukker) som ms
function dagensSlut(nu = Date.now(), tz = 'Europe/Copenhagen') {
    const dele = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(t).map(p => [p.type, p.value]));
    const d = dele(nu);
    const slut = Date.UTC(+d.year, +d.month - 1, +d.day, 23, 59);
    // slut er 23:59 UTC — træk tidszonens forskydning på det tidspunkt fra
    const x = dele(slut);
    return slut - (Date.UTC(+x.year, +x.month - 1, +x.day, +x.hour, +x.minute) - slut);
}

// ---------- Overlay i billedet ----------

function parseSaet(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { return JSON.parse(raw) || []; } catch { return []; }
}

// Navnet pr. side. Double: fornavne med forbogstav ved sammenfald — som TV'et
// og oversigten (name-display.js) — så begge makkere kan stå der. Single: hele navnet.
function sideNavne(rk, double) {
    const makker = (n, std) => { const b = tekst(n, 60); return double && b && b !== std ? b : ''; };
    const fulde = [tekst(rk.player1_name, 60), makker(rk.player1_name2, 'Makker 1'),
        tekst(rk.player2_name, 60), makker(rk.player2_name2, 'Makker 2')];
    const vis = double ? NameDisplay.visningsnavne(fulde) : fulde;
    const side = (a, b) => {
        const fuld = b ? `${a} / ${b}` : a;
        return fuld.length > NAVN_MAX ? fuld.slice(0, NAVN_MAX - 1) + '…' : fuld;
    };
    return [side(vis[0], vis[1]), side(vis[2], vis[3])];
}

// Scoreboardet i billedet (PC'en tegner det): én række pr. side med navn,
// afsluttede sæt, stillingen i det igangværende sæt og hvem der server.
// Rækkerne står som i 1. sæt — spillerne hopper ikke, når de bytter side
// (som oversigten). Tallene er orienteret til rækkerne.
// rk: game_states- eller last_finished_matches-række; double: banen er double;
// logoer: [player1-sidens, player2-sidens] klublogo (spillerLogoer) eller null.
function overlayTavle(rk, double, bane = null, logoer = null) {
    if (!rk) return null;
    const navne = sideNavne(rk, double);
    const historik = parseSaet(rk.set_scores_history);
    const saet = [];
    for (const s of historik) {
        const score = typeof s === 'string' ? s : s && s.score;
        const m = /^(\d{1,2})-(\d{1,2})$/.exec(String(score || ''));
        if (!m) continue;
        // Sæt-historikken gemmer player1 først — men siderne kan være byttet siden
        const byttet = s && typeof s === 'object' && s.player1Name &&
            s.player1Name === rk.player2_name && s.player1Name !== rk.player1_name;
        saet.push(byttet ? [+m[2], +m[1]] : [+m[1], +m[2]]);
    }
    let iGang = rk.player1_score !== undefined && !rk.match_completed && !rk.match_end_time;
    // Pausen efter et sæt: tælleren har gemt sættet, men nulstiller først
    // stillingen, når pausen er slut — så står det afsluttede sæts point stadig
    // som stillingen. Dem viser sætkolonnen allerede; ingen stilling før næste sæt
    const sidste = saet[saet.length - 1];
    if (iGang && sidste && saet.length === (Number(rk.player1_games) || 0) + (Number(rk.player2_games) || 0) &&
        sidste[0] === (Number(rk.player1_score) || 0) && sidste[1] === (Number(rk.player2_score) || 0)) {
        iGang = false;
    }
    const nu = iGang ? [Number(rk.player1_score) || 0, Number(rk.player2_score) || 0] : null;
    const s = double ? rk.serving_team : rk.serving_player;
    const serve = iGang && (s === 1 || s === 2) ? s : null;
    const t = { bane, navne, saet, nu, serve };
    if (logoer) t.logoer = logoer;
    // Stod siderne omvendt i 1. sæt? Så vendes det hele tilbage
    const f = historik[0] && typeof historik[0] === 'object' ? historik[0] : null;
    if (f && f.player1Name && f.player1Name === rk.player2_name && f.player2Name === rk.player1_name) {
        const vend = (par) => [par[1], par[0]];
        t.navne = vend(navne);
        t.saet = saet.map(vend);
        t.nu = nu && vend(nu);
        t.serve = serve && 3 - serve;
        if (logoer) t.logoer = vend(logoer);
    }
    return t;
}

// Hvilket hold (1/2) i holdkampens delkamp spiller en side med disse navne for?
function holdFor(navne, game) {
    const n = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const hold1 = [game.team1_player1, game.team1_player2].map(n).filter(Boolean);
    const hold2 = [game.team2_player1, game.team2_player2].map(n).filter(Boolean);
    for (const navn of navne.map(n).filter(Boolean)) {
        if (hold1.includes(navn)) return 1;
        if (hold2.includes(navn)) return 2;
    }
    return null;
}

// Klublogoerne ud for navnene i streamen — samme regler som TV'et
// (tv-script-v3.js, updateTvTeamLogos): i en holdkamp holdenes logoer, ellers
// spillernes (player_logos vinder, ellers spillerens klub). I double tages
// makkerens, hvis spilleren ingen har. Returnerer [player1-sidens,
// player2-sidens] adresse (null: intet logo), eller null uden nogen logoer.
// holdkamp: team_matches-rækken med .game (delkampen på banen); logos: de
// centrale logoer med url; clubByName: normaliseret spillernavn → klub.
function spillerLogoer(rk, double, { holdkamp = null, logos = [], playerLogos = [], clubByName = {} } = {}) {
    if (!rk || !logos.length) return null;
    const sider = [1, 2].map(i => [rk[`player${i}_name`], double ? rk[`player${i}_name2`] : null]);
    const url = (l) => (l && l.url) || null;
    let ud;
    const hold = holdkamp && holdkamp.game ? sider.map(navne => holdFor(navne, holdkamp.game)) : [null, null];
    // Kun når mindst én side spiller i holdkampen — ellers er det en anden kamp
    // på banen (holdkampen havde banen tidligere), og spillernes logoer gælder
    if (hold[0] || hold[1]) {
        if (!hold[1]) hold[1] = 3 - hold[0];
        if (!hold[0]) hold[0] = 3 - hold[1];
        ud = hold.map(n => url(LogoMatch.resolveTeamLogo(holdkamp, n, logos)));
    } else {
        const o = { playerLogos, clubByName, logos };
        ud = sider.map(([a, b]) => url(LogoMatch.resolvePlayerLogo(a, o) || (b ? LogoMatch.resolvePlayerLogo(b, o) : null)));
    }
    return ud.some(Boolean) ? ud : null;
}

// Klubbens eget logo i logo-databasen (klubnavnet fra master-databasen), eller null
function klubLogoFraDatabase(klubnavn, logos) {
    const l = klubnavn ? LogoMatch.matchLogo(klubnavn, logos) : null;
    return l ? { url: l.url, navn: l.club_name } : null;
}

// Den gamle tekstudgave (Badminton TV 2026.10.28 tegner ikke scoreboardet):
// to linjer i en fast-bredde skrift, så tallene står under hinanden.
//   Hansen / Berg     21 11
//   Jensen / Olsen    15  8
function overlayLinjer(rk, double) {
    const t = overlayTavle(rk, double);
    if (!t) return [];
    const kol = t.nu ? [...t.saet, t.nu] : t.saet;
    const bredde = Math.max(t.navne[0].length, t.navne[1].length);
    const linje = (i) => t.navne[i].padEnd(bredde) + kol.map(k => ' ' + String(k[i]).padStart(2)).join('');
    return [linje(0), linje(1)];
}

// ---------- PC'ernes status (til admin) ----------

const status = new Map();   // tenant -> Map(tokenId -> status)
const TABT_MS = 60 * 1000;  // ingen forespørgsel i et minut: PC'en er væk
// Vagten over udsendelserne: en PC, der har været tavs så længe, får sin
// YouTube-udsendelse afsluttet af serveren (se ytVagtGrund)
const YT_PC_TAVS_MS = 10 * 60 * 1000;
// … og en udsendelse lukkes senest efter så længe, også med PC'en i live: YouTube
// gemmer kun udsendelser under 12 timer som video
const YT_MAKS_MS = 11 * 60 * 60 * 1000;

// Skal vagten (scheduler, hvert minut) afslutte banens udsendelse? YouTube
// lukker ikke længere udsendelser selv (config/youtube.js opretUdsendelse,
// enableAutoStop: false), så et kort udfald bliver i samme video — til gengæld
// må serveren selv lukke, når PC'en er væk for alvor (slukket, uden net, kommer
// først igen i morgen), ellers står udsendelsen åben hele natten. send/grund:
// beslutning() for banen; pcSidst: hvornår banens PC sidst spurgte serveren
// (eller udsendelsen sidst blev tjekket) — null: aldrig set siden opstarten; start:
// hvornår udsendelsen begyndte (null: ukendt). → 'pc-tavs', beslutningens grund
// (send: false), 'for-lang' (11 timer), 'ny-dag' (midnat i dansk tid — en PC, der
// sender videre, må ikke holde én video åben i døgnvis) eller null (lad den køre).
function ytVagtGrund({ send, grund = null, pcSidst = null, start = null, nu = Date.now() }) {
    if (!send) return grund || 'send-ikke';
    if (pcSidst === null || nu - pcSidst >= YT_PC_TAVS_MS) return 'pc-tavs';
    if (start !== null && nu - start >= YT_MAKS_MS) return 'for-lang';
    if (start !== null && danskDato(start) !== danskDato(nu)) return 'ny-dag';
    return null;
}

// Et kamera på TV-PC'en: by-id-linket, fx usb-17ef_Lenovo_500_RGB_Camera_…-if00-video-index0
// (null hvis ugyldigt)
function rensKameraEnhed(v) {
    return typeof v === 'string' && /^[\w.:+-]{1,160}$/.test(v) && /-video-index\d+$/.test(v) ? v : null;
}

// PC'ens kameraer (højst 6) til admins valg: link, navn, node, interface, bedste
// format og prøvebilledet ('farve' / 'graa' / 'moerk' = for mørkt til at afgøre
// det / null = ikke optaget)
function rensKameraListe(v) {
    if (!Array.isArray(v)) return null;
    const liste = v.slice(0, 6).map(k => k && typeof k === 'object' && rensKameraEnhed(k.id) ? {
        id: k.id,
        navn: tekst(k.navn, 100),
        node: typeof k.node === 'string' && /^video\d{1,3}$/.test(k.node) ? k.node : null,
        interface: typeof k.interface === 'string' && /^\d{2}$/.test(k.interface) ? k.interface : null,
        format: typeof k.format === 'string' && /^(MJPEG|YUYV) \d{2,4}x\d{2,4}$/.test(k.format) ? k.format : null,
        billede: ['farve', 'graa', 'moerk'].includes(k.billede) ? k.billede : null
    } : null).filter(Boolean);
    return liste.length ? liste : null;
}

// ---------- Netværkskameraet (migration 060) ----------
// Adressen: en IP-adresse/et værtsnavn (AXIS — PC'en bruger VAPIX-adressen
// /axis-media/media.amp) eller en fuld rtsp://-adresse til andre mærker. Bruger og
// kode står i felterne, aldrig i adressen (så koden kan krypteres og skjules).
const NET_VAERT = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})(?::\d{1,5})?$/;
const NET_URL = /^rtsps?:\/\/[^\s@/?#]+(?:[/?#]\S*)?$/i;

// { vaert, bruger, kode } fra admin → { vaert, bruger, kode } renset, eller { fejl }.
// kode: undefined = behold den gemte, '' = ingen kode
function rensNetKamera(v) {
    if (!v || typeof v !== 'object') return { fejl: 'Ugyldigt netværkskamera' };
    let vaert = typeof v.vaert === 'string' ? v.vaert.trim() : '';
    if (!/^rtsps?:/i.test(vaert)) vaert = vaert.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!vaert) return { fejl: 'Skriv kameraets IP-adresse' };
    if (/^rtsps?:\/\/[^/]*@/i.test(vaert)) return { fejl: 'Skriv brugernavn og adgangskode i felterne — ikke i adressen' };
    if (vaert.length > 300 || !(NET_VAERT.test(vaert) || NET_URL.test(vaert))) {
        return { fejl: 'Ugyldig adresse — skriv kameraets IP-adresse (fx 192.168.1.50) eller en fuld rtsp://-adresse' };
    }
    const bruger = typeof v.bruger === 'string' ? v.bruger.trim() : '';
    if (bruger && !/^[^\s:@/]{1,64}$/.test(bruger)) return { fejl: 'Ugyldigt brugernavn (ingen mellemrum, :, @ eller /)' };
    let kode;
    if (v.kode !== undefined && v.kode !== null) {
        if (typeof v.kode !== 'string' || v.kode.length > 128 || /[\x00-\x1f]/.test(v.kode)) return { fejl: 'Ugyldig adgangskode' };
        kode = v.kode;
    }
    return { vaert, bruger, kode };
}

// AXIS-kameraerne, PC'en har fundet på sit netværk (mDNS) — højst 10
function rensNetListe(v) {
    if (!Array.isArray(v)) return null;
    const liste = v.slice(0, 10).map(k => k && typeof k === 'object' && k.navn
        && typeof k.vaert === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(k.vaert)
        ? { navn: tekst(k.navn, 100), vaert: k.vaert } : null).filter(Boolean);
    return liste.length ? liste : null;
}

// Det PC'en fortæller i sin forespørgsel
function rensStatus(body) {
    const b = body && typeof body === 'object' ? body : {};
    const navn = tekst(b.navn, 60);
    return {
        navn: /^[a-z0-9][a-z0-9-]{0,59}$/i.test(navn) ? navn : '',
        kioskVersion: tekst(b.kioskVersion, 30),
        kamera: b.kamera ? tekst(b.kamera, 100) : null,
        sender: !!b.sender,
        koder: ['vaapi', 'x264'].includes(b.koder) ? b.koder : null,
        // Det, PC'en faktisk sender (kameraet kan måske ikke det valgte): 1280x720@30
        format: typeof b.format === 'string' && /^\d{3,4}x\d{3,4}@\d{1,3}$/.test(b.format) ? b.format : null,
        // Kameraets mikrofon, når lyden er slået til (null: ingen fundet eller lyd fra)
        mikrofon: b.mikrofon ? tekst(b.mikrofon, 100) : null,
        fejl: b.fejl ? tekst(b.fejl, 300) : null,
        // ffmpegs sidste linjer til fejlen og det, kameraet selv siger, det kan
        // (nye Badminton TV-versioner) — så fejlen kan ses i admin uden PC'ens log
        fejllog: Array.isArray(b.fejllog) && b.fejllog.length
            ? b.fejllog.slice(-12).map(l => tekst(l, 300)).filter(Boolean) : null,
        kameraFormater: b.kameraFormater ? tekst(b.kameraFormater, 400) : null,
        // Det, kameraet leverer til den kørende stream: "MJPEG 1920x1080". Et
        // infrarødt Windows Hello-kamera ses som fx "YUYV 640x360"
        // — et netværkskamera som "RTSP H.264 1920x1080"
        kameraInput: typeof b.kameraInput === 'string'
            && /^(MJPEG|YUYV|RTSP (H\.264|H\.265|MJPEG|AV1|video)) \d{2,4}x\d{2,4}$/.test(b.kameraInput)
            ? b.kameraInput : null,
        // Den node, der sender: "video0 · interface 00" (billedet er typisk 00, IR'en 02)
        kameraNode: typeof b.kameraNode === 'string' && /^video\d{1,3}( · interface \d{2})?$/.test(b.kameraNode)
            ? b.kameraNode : null,
        kameraer: rensKameraListe(b.kameraer),
        // Hvordan PC'en valgte kameraet: admin, eneste, proeve (prøvebilledet) eller
        // uafgjort (prøvebillederne for mørke — valgt efter navn, formater og interface)
        kameraValg: ['admin', 'eneste', 'proeve', 'uafgjort'].includes(b.kameraValg) ? b.kameraValg : null,
        // De billeder i sekundet, kameraet faktisk leverer (de seneste ca. 10 s) —
        // fx en Brio, der sænker billedhastigheden i svagt lys
        billedhastighed: typeof b.billedhastighed === 'number' && Number.isFinite(b.billedhastighed)
            && b.billedhastighed >= 0 && b.billedhastighed <= 240 ? Math.round(b.billedhastighed * 10) / 10 : null,
        // PC'ens eget id (et hash af maskine-id'et) — nye Badminton TV-versioner
        pcId: typeof b.pcId === 'string' && /^[a-f0-9]{16,64}$/.test(b.pcId) ? b.pcId : null,
        // Kameravisningen på TV'et (nye Badminton TV-versioner): PC'ens browser må
        // åbne kameraet, og kameraets navn fra kernen og USB-id'et ("17ef:4831"), så
        // TV-siden kan finde det samme kamera som streamen blandt browserens kameraer
        kanVise: b.kameraVisning === true,
        kameraKort: b.kameraKort ? tekst(b.kameraKort, 100) : null,
        kameraUsb: typeof b.kameraUsb === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}$/.test(b.kameraUsb) ? b.kameraUsb : null,
        // Netværkskameraet (nye Badminton TV-versioner): PC'en bruger et, og de
        // AXIS-kameraer, den har fundet på sit netværk
        netKamera: b.netKamera === true,
        netKameraer: rensNetListe(b.netKameraer)
    };
}

// ---------- Én PC pr. adgangslink sender ----------
// Flere TV-PC'er kan bruge samme adgangslink (skærm-status skelner dem på
// navnet), men banens kamera er sat på linket. Sendte de alle, gik de til den
// samme YouTube-nøgle, og YouTube tager kun imod én: streamen hakkede, og
// statussen i admin hoppede mellem dem. Den første PC med et kamera får derfor
// linkets kamera og beholder det, så længe den spørger og har kameraet; de andre
// sender ikke, og admin får besked om dem.

const ejere = new Map();    // tenant -> Map(tokenId -> { pc, sidst })
const andre = new Map();    // tenant -> Map(tokenId -> { navn, ip, kamera, sidst })

// Hvem PC'en er: maskine-id'et, ellers navnet, ellers IP'en (ældre versioner).
// To ældre PC'er med samme navn bag samme IP kan ikke skelnes
function pcNoegle(pc, ip) {
    return pc.pcId ? `id:${pc.pcId}` : pc.navn ? `navn:${pc.navn}` : `ip:${ip || '?'}`;
}

// Må PC'en bruge linkets kamera? false: en anden PC med kamera har det
function maaBrugeKamera(tenant, tokenId, noegle, harKamera, nu = Date.now()) {
    if (!ejere.has(tenant)) ejere.set(tenant, new Map());
    const klub = ejere.get(tenant);
    const e = klub.get(tokenId);
    if (e && e.pc !== noegle && nu - e.sidst < TABT_MS) return false;
    // Ledigt, eller PC'en har det selv: et kamera i stikket holder fast i det,
    // uden kamera gives det fri, så en anden PC med kamera kan tage over
    if (harKamera) klub.set(tokenId, { pc: noegle, sidst: nu });
    else klub.delete(tokenId);
    return true;
}

// En PC, der ikke må sende, fordi en anden har linkets kamera. Dens status
// skriver ikke over den sendende PC's — admin ser den som en advarsel
function registrerAnden(tenant, tokenId, pc, ip, nu = Date.now()) {
    if (!andre.has(tenant)) andre.set(tenant, new Map());
    andre.get(tenant).set(tokenId, { navn: pc.navn || null, ip: ip || null, kamera: pc.kamera || null, sidst: nu });
}

// Svaret til en PC, der ikke må bruge linkets kamera. Har den selv et kamera,
// er der to kameraer på ét link — det skal admin se (advar). Uden kamera er den
// bare endnu en skærm ved banen (flere TV'er på samme link er almindeligt): den
// skal hverken give en advarsel eller skrive over den sendende PC's status
function svarTilAnden(pc, bane) {
    return pc.kamera
        ? { advar: true, svar: { kamera: true, bane, send: false, grund: 'anden-pc' } }
        : { advar: false, svar: { kamera: false, send: false, grund: 'intet-kamera' } };
}

// Sættes et USB-kamera i en TV-PC, filmer det som regel PC'ens egen bane. Den
// bane (linkets tv/N) får kameraet af sig selv, når linket ikke har en bane, og
// admin aldrig har valgt for linket (camera_manual, migration 038) — admins valg
// vinder altid, også "Intet kamera". Om banen allerede har et kamera, tjekker
// ruten. Livestream slås IKKE til: det gør admin (holdkampe sendes offentligt).
function autoKameraBane(link, harKamera) {
    if (!harKamera || !link || link.camera_court || link.camera_manual || link.kamera_spaerret || link.token_type !== 'permanent') return null;
    const m = /^tv\/(\d{1,2})$/.exec(String(link.destination || ''));
    return m ? Number(m[1]) : null;
}

function registrer(tenant, tokenId, data, ip, nu = Date.now()) {
    if (!status.has(tenant)) status.set(tenant, new Map());
    const klub = status.get(tenant);
    const foer = klub.get(tokenId);
    const ny = { ...data, ip: ip || null, sidst: nu,
        senderSiden: data.sender ? (foer && foer.sender ? foer.senderSiden : nu) : null };
    klub.set(tokenId, ny);
    return { foer, ny };
}

function statusFor(tenant, nu = Date.now()) {
    const ud = {};
    const anden = andre.get(tenant) || new Map();
    for (const [tokenId, s] of status.get(tenant) || []) {
        const a = anden.get(tokenId);
        ud[tokenId] = { ...s, online: nu - s.sidst < TABT_MS,
            andenPc: a && nu - a.sidst < TABT_MS ? { navn: a.navn, ip: a.ip, kamera: a.kamera } : null };
    }
    return ud;
}

// Sender en TV-PC banen lige nu? Til TV'ets LIVE-mærke — kun det, PC'en selv
// har meldt (ikke bare at banen er sat op til det), og uden databaseopslag
function senderBane(tenant, bane, nu = Date.now()) {
    for (const s of (status.get(tenant) || new Map()).values()) {
        if (s.bane === bane && s.sender && nu - s.sidst < TABT_MS) return true;
    }
    return false;
}

// Hvornår en TV-PC på banen sidst spurgte serveren (ms) — null: ingen PC på
// banen har spurgt siden opstarten. Til vagten over udsendelserne (ytVagtGrund).
function pcSidstPaaBane(tenant, bane) {
    let sidst = null;
    for (const s of (status.get(tenant) || new Map()).values()) {
        if (s.bane === bane && (sidst === null || s.sidst > sidst)) sidst = s.sidst;
    }
    return sidst;
}

// ---------- Klubbens live-side (/live) ----------

// Banerne, der sender lige nu, til den offentlige live-side: scoreboardet, som
// TV-PC'en fik det (kamp: null mellem kampene), og banens YouTube-udsendelse.
// Kun når PC'en sender, og serveren har bedt den om det (ikke de sidste
// sekunder, efter banen er stoppet).
// status: statusFor(); udsendelser: Map(bane -> yt_broadcast_id); video: må
// udsendelserne vises (kanalen forbundet og ikke privat)?
// live (nr. 40): med klubbens YouTube-kanal forbundet (kanal) kun, når YouTube
// selv sagde 'live' ved seneste tjek (ytStatus: Map(bane -> court_streams.yt_status))
// — ellers starter udsendelsen stadig. Uden kanal (egen nøgle) ved serveren
// ikke mere end, at PC'en sender: live som før.
const YT_VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
function liveBaner(status, udsendelser, { video = false, kanal = false, ytStatus = null } = {}) {
    const baner = new Map();
    for (const s of Object.values(status || {})) {
        if (s.online && s.sender && s.skalSende && Number.isInteger(s.bane) && !baner.has(s.bane)) {
            const id = video ? udsendelser.get(s.bane) : null;
            baner.set(s.bane, {
                bane: s.bane,
                kamp: s.tavle || null,
                video: id && YT_VIDEO_ID.test(id) ? { id, url: `https://www.youtube.com/watch?v=${id}` } : null,
                live: kanal ? !!udsendelser.get(s.bane) && !!ytStatus && ytStatus.get(s.bane) === 'live' : true
            });
        }
    }
    return [...baner.values()].sort((a, b) => a.bane - b.bane);
}

// ---------- YouTube-udsendelserne (kanalen forbundet med API'et) ----------
//
// Én udsendelse pr. "send-periode": fra beslutning() siger send, til den ikke
// gør længere — en delkamp, en turneringskamp, en dag ("Send hele dagen") eller
// én kamp startet på tabletten. Routes (routes/livestream.js) gør det, ytHandling siger.

const YT_TJEK_MS = 5 * 60 * 1000;        // udsendelsen tjekkes så tit, mens der sendes (afsluttet i Studio?)
// Mens udsendelsen venter på at gå live, tjekkes den så tit (nr. 38) — men kun
// de første YT_TJEK_MS efter oprettelsen, så en udsendelse, der aldrig går
// live, ikke koster et kald hvert halve minut hele dagen
const YT_LIVE_TJEK_MS = 30 * 1000;
const YT_FOERSTE_TJEK_MS = 60 * 1000;    // første tjek efter oprettelsen: gik den live, da billedet kom?

// Værdien til court_streams.yt_broadcast_tjek, så ytHandling giver 'tjek' om
// omMs (den tjekker igen YT_TJEK_MS efter værdien).
function ytTjekOm(omMs, nu = Date.now()) {
    return new Date(nu - YT_TJEK_MS + omMs);
}

// Hvornår udsendelsen tjekkes næste gang, efter et tjek, der så status (nr. 38).
// Før blev det altid om 5 minutter: PC'en melder "sender" få sekunder efter
// oprettelsen, og det tvungne tjek dér (endnu ikke 60 s billede, så ikke
// gaaLive) flyttede det planlagte tjek efter et minut 5 minutter frem — og
// gik udsendelsen ikke live af sig selv, manglede kampens første minutter.
// live: om 5 minutter. Ellers om 30 sekunder, men kun i et vindue på 5 minutter,
// der regnes fra det seneste af udsendelsens oprettelse (start) og tidspunktet,
// PC'en begyndte at sende (billede, ms — null: den sender ikke, og så kan den
// alligevel ikke sættes live). Kom billedet først 10 minutter efter
// oprettelsen, er vinduet altså stadig åbent. Uden for vinduet hvert 5. minut,
// også når YouTube hænger i 'liveStarting' — kvoten er fælles for alle klubber.
// satLive: vi har lige selv sat den live (gaaLive) — ét hurtigt gentjek, så
// "LIVE" vises, når YouTube er live (nr. 40), og ikke først 5 minutter senere.
function ytNaesteTjek(status, start, nu = Date.now(), { billede = null, satLive = false } = {}) {
    if (satLive) return ytTjekOm(YT_LIVE_TJEK_MS, nu);
    const b = tid(billede);
    const fra = b === null ? null : Math.max(b, tid(start) ?? b);
    const venter = status !== 'live' && fra !== null && nu - fra < YT_TJEK_MS;
    return ytTjekOm(venter ? YT_LIVE_TJEK_MS : YT_TJEK_MS, nu);
}
const YT_FEJL_PAUSE_MS = 2 * 60 * 1000;  // efter en fejl hos YouTube prøves der igen efter så længe
// Fejl, der ikke går over af sig selv på to minutter: kanalen har ikke
// livestreaming slået til (tager op til 24 timer første gang), er spærret, eller
// Badmintonapp mangler adgang — og dagens kvote er brugt op. Der prøves sjældnere.
const YT_VARIG_PAUSE_MS = 30 * 60 * 1000;
const YT_KVOTE_PAUSE_MS = 60 * 60 * 1000;
const YT_VARIGE_FEJL = new Set(['liveStreamingNotEnabled', 'livePermissionBlocked', 'insufficientLivePermissions',
    'insufficientPermissions', 'forbidden',
    // For mange kald fra kanalen på kort tid — hvert nyt forsøg koster 50 enheder
    'userRequestsExceedRateLimit']);
const YT_KVOTE_FEJL = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);

// Hvor længe der ventes efter en fejl fra YouTube med denne årsag (e.grund)
function ytFejlPauseMs(grund) {
    if (YT_KVOTE_FEJL.has(grund)) return YT_KVOTE_PAUSE_MS;
    if (YT_VARIGE_FEJL.has(grund)) return YT_VARIG_PAUSE_MS;
    return YT_FEJL_PAUSE_MS;
}

// Er banen i pause efter en fejl? fejlTid: court_streams.yt_fejl_tid (de to
// minutter, som overlever en genstart); pauseTil: den længere pause for varige
// fejl (ms, i hukommelsen). I pausen kaldes YouTube SLET ikke for banen.
function ytIPause(fejlTid, pauseTil = null, nu = Date.now()) {
    if (pauseTil && nu < pauseTil) return true;
    return tid(fejlTid) !== null && nu - tid(fejlTid) < YT_FEJL_PAUSE_MS;
}

// send: beslutningen; udsendelse: banens yt_broadcast_id; tjek: sidste tjek;
// fejlTid: sidste fejl. → 'opret', 'tjek', 'afslut' eller null.
// Pausen efter en fejl gælder alle tre: før gjaldt den ikke tjekket, så en
// fejl dér (YouTube nede, udsendelsen ville ikke gå live) blev gentaget ved
// hver forespørgsel fra PC'en — hvert 3. sekund, op til 51 enheder pr. gang.
function ytHandling({ send, udsendelse, tjek = null, fejlTid = null, skift = false, nu = Date.now() }) {
    if (ytIPause(fejlTid, null, nu)) return null;
    if (!send) return udsendelse ? 'afslut' : null;
    // En ny delkamp på banen (ytSkiftDelkamp): den gamle udsendelse afsluttes
    // nu, og den nye oprettes ved næste forespørgsel
    if (skift && udsendelse) return 'afslut';
    if (!udsendelse) return 'opret';
    return tid(tjek) === null || nu - tid(tjek) >= YT_TJEK_MS ? 'tjek' : null;
}

const datoTekst = (nu = Date.now()) => new Intl.DateTimeFormat('da-DK',
    { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Copenhagen' }).format(nu);

// Udsendelsens titel (højst 100 tegn, uden < og >, som YouTube kræver):
// holdkampens hold, ellers klubben og banen. Spillernes navne kommer ikke i
// titlen (nr. 12A): en kamp startet fra tabletten er ofte børn og unge, og
// titlen er det, YouTube og søgemaskiner viser og finder videoen på — også når
// den er gammel. Kampene kendes i stedet på klokkeslættet. Navnene står stadig i scoreboardet i billedet og på /live.
// delkamp: delkampens navn ("HD1", se delkampNavn) — først, så kampene er
// lette at finde i kanalens liste bagefter (én video pr. delkamp, migration 056)
// raekke: en turneringskamps række og runde ("U13 A HS — Semifinale") — heller
// ikke her spillernes navne
function ytTitel({ grund, bane, hold = null, delkamp = null, raekke = null, klubnavn = null, nu = Date.now() }) {
    const ren = (s) => tekst(s, 100).replace(/[<>]/g, '');
    let titel;
    if (grund === 'holdkamp' && hold && hold[0] && hold[1]) {
        titel = `${delkamp ? `${ren(delkamp)}: ` : ''}${ren(hold[0])} – ${ren(hold[1])} (bane ${bane}, ${datoTekst(nu)})`;
    } else if (grund === 'turneringskamp' && raekke) {
        titel = `${ren(raekke)}${klubnavn ? ` – ${ren(klubnavn)}` : ''} (bane ${bane}, ${datoTekst(nu)})`;
    } else {
        const kl = grund === 'valgt' ? ` kl. ${new Intl.DateTimeFormat('da-DK',
            { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Copenhagen' }).format(nu)}` : '';
        titel = `${klubnavn ? `${ren(klubnavn)} – ` : ''}Bane ${bane} (${datoTekst(nu)}${kl})`;
    }
    return titel.length > 100 ? titel.slice(0, 99) + '…' : titel;
}

// Appens faste sætning i hver udsendelses beskrivelse (sådan siden den første
// udsendelse, 98906d0). Den er kendetegnet for "oprettet af Badmintonapp", når
// ældre udsendelser findes på kanalen (nr. 12C) — ændr den ikke.
const YT_KENDETEGN = 'Sendt automatisk fra banen med Badmintonapp';

function ytBeskrivelse(klubnavn = null) {
    return `${klubnavn ? `${tekst(klubnavn, 100).replace(/[<>]/g, '')}. ` : ''}` +
        `${YT_KENDETEGN} — https://badmintonapp.dk`;
}

// ---------- "Kun med linket" efter 60 dage (nr. 12C, routes/livestream.js ytSynlighedJob) ----------
// Appens egne udsendelser, der er over YT_SYNLIG_DAGE gamle og stadig
// offentlige, bliver "kun med linket" (unlisted) — én gang om natten, højst
// YT_SYNLIG_MAKS pr. klub (50 enheder hver af den fælles kvote).
const YT_SYNLIG_DAGE = 60;
const YT_SYNLIG_MAKS = 20;

const erAppensUdsendelse = (beskrivelse) => typeof beskrivelse === 'string' && beskrivelse.includes(YT_KENDETEGN);

// Stopper fejlen nattens kørsel for klubben (kvoten brugt, adgangen væk,
// YouTube nede eller ikke nået) — eller gælder den kun den ene video (findes
// ikke, afvist)? En video-fejl noteres på rækken, så den ikke prøves igen.
function ytSynligFejlStopper(e) {
    return !e.status || e.status >= 500 || e.status === 401 || YT_KVOTE_FEJL.has(e.grund) ||
        e.grund === 'insufficientPermissions' || e.grund === 'invalid_grant';
}

// Hvad jobbet gør ved en video: status fra YouTube (videos.list) eller
// undefined, når den ikke findes. → { saet: true } eller { resultat }.
// Klubbens nuværende indstilling er ligegyldig: kun offentlige videoer røres.
function ytSynligHandling(status) {
    if (!status) return { resultat: 'findes ikke' };
    if (status.privacyStatus !== 'public') return { resultat: `allerede ${status.privacyStatus || 'ukendt'}` };
    return { saet: true };
}

// ---------- Kameravisning på TV'et ----------
// Admin trykker "Vis kamera på TV'et": TV-PC'ens browser viser kameraet i fuld
// skærm i VISNING_MS, så kameraet kan stilles, mens man ser billedet (ingen
// YouTube-udsendelse). Kameraet kan kun bruges af én ad gangen: mens det vises,
// sender PC'en ikke og tager ingen prøvebilleder. Skal banen sendes, slutter
// visningen, og streamen venter VISNING_FRIGIV_MS, så browseren har sluppet kameraet.
// Kun i hukommelsen — en genstart af serveren lukker visningen.

const VISNING_MS = 5 * 60 * 1000;
const VISNING_FRIGIV_MS = 5000;
const visninger = new Map();   // tenant -> Map(tokenId -> { til, navn, frigiv })

function startVisning(tenant, tokenId, navn, nu = Date.now()) {
    if (!visninger.has(tenant)) visninger.set(tenant, new Map());
    const til = nu + VISNING_MS;
    visninger.get(tenant).set(tokenId, { til, navn: navn || '', frigiv: null });
    return til;
}

// true, hvis en visning var i gang
function stopVisning(tenant, tokenId, nu = Date.now()) {
    const v = (visninger.get(tenant) || new Map()).get(tokenId);
    if (!v || v.til <= nu) return false;
    v.til = nu;
    v.frigiv = nu + VISNING_FRIGIV_MS;
    return true;
}

// { til, navn } for en visning i gang — ellers null (en udløbet glemmes)
function visning(tenant, tokenId, nu = Date.now()) {
    const klub = visninger.get(tenant);
    const v = klub && klub.get(tokenId);
    if (!v) return null;
    if (v.til > nu) return { til: v.til, navn: v.navn };
    // Udløbet af sig selv: browseren slipper kameraet lige så hurtigt som ved et stop
    if (v.frigiv === null) v.frigiv = v.til + VISNING_FRIGIV_MS;
    if (v.frigiv <= nu) klub.delete(tokenId);
    return null;
}

// Har browseren kameraet (eller er den ved at slippe det)? Så må PC'en ikke sende
function visningHolderKamera(tenant, tokenId, nu = Date.now()) {
    if (visning(tenant, tokenId, nu)) return true;
    const v = (visninger.get(tenant) || new Map()).get(tokenId);
    return !!(v && v.frigiv > nu);
}

// Hvorfor kameraet ikke kan vises på TV'et lige nu (til admin) — null: det kan
function visningSpaerret(s) {
    if (!s || !s.online) return 'TV-PC\'en har ikke meldt sig det seneste minut — er den tændt?';
    if (!s.kamera) return s.netKamera ? 'Netværkskameraet svarer ikke' : 'TV-PC\'en finder intet USB-kamera';
    // Browseren kan ikke åbne et netværkskamera (RTSP)
    if (s.netKamera) return 'Et netværkskamera kan ikke vises på TV\'et — stil det op med kameraets egen side i en browser (kameraets IP-adresse)';
    if (!s.kanVise) return 'Kræver en nyere Badminton TV-version på PC\'en (den opdaterer selv)';
    if (s.sender) return 'Kameraet sender lige nu — det kan vises på TV\'et, når udsendelsen er slut';
    // Banen skal sendes (PC'en venter kun på, at browseren slipper kameraet)
    if (s.skalSende || s.grund === 'kamera-visning') return 'Banen skal sendes nu — kameraet kan vises på TV\'et, når udsendelsen er slut';
    return null;
}

// Til TV-siden: det, den skal bruge for at vise kameraet, som streamen ser det.
// harLogo: står der et logo i streamen (klubben har et, eller banen en sponsor)?
// Uden: ud fra banens valg alene
function visningTilTv({ v, s, indst, opsaetning, bane, harLogo, nu = Date.now() }) {
    return {
        aktiv: true,
        sekunder: Math.max(0, Math.round((v.til - nu) / 1000)),
        // PC'ens navn: flere skærme kan bruge samme adgangslink — kun PC'en med kameraet viser det
        navn: v.navn || null,
        kamera: { navn: (s && s.kamera) || null, kort: (s && s.kameraKort) || null, usb: (s && s.kameraUsb) || null },
        video: videoTilPc(indst, opsaetning),
        bane: bane || null,
        overlay: opsaetning ? !!opsaetning.overlay : true,
        logo: typeof harLogo === 'boolean' ? harLogo : !!(opsaetning && opsaetning.logo && opsaetning.logo !== 'ingen')
    };
}

// Til tests: glem alle PC'er (status, ejere, andre) og kameravisninger
function _nulstilStatus() {
    status.clear();
    ejere.clear();
    andre.clear();
    visninger.clear();
}

module.exports = {
    STANDARD_URL, EFTER_MS, STILLE_MS, KLAR_MS, YT_TJEK_MS, YT_LIVE_TJEK_MS, YT_FOERSTE_TJEK_MS, ytTjekOm, ytNaesteTjek, YT_FEJL_PAUSE_MS, YT_PC_TAVS_MS, YT_MAKS_MS, ytVagtGrund,
    ytHandling, ytIPause, ytFejlPauseMs, YT_VARIG_PAUSE_MS, YT_KVOTE_PAUSE_MS, ytTitel, ytBeskrivelse,
    YT_KENDETEGN, YT_SYNLIG_DAGE, YT_SYNLIG_MAKS, erAppensUdsendelse, ytSynligFejlStopper, ytSynligHandling,
    gyldigUrl, gyldigNoegle, rensOpsaetning, noegleSlut,
    STANDARD_INDSTILLINGER, laesIndstillinger, rensIndstillinger, videoTilPc, sponsorNu, gyldigLogoFil,
    beslutning, kampNu, danskDato, startet, holdkampNu, holdkampStoppet, erUngdomsHoldkamp, delkampSprungetOver, ytSkiftDelkamp, sletVedStop, delkampNavn, holdkampTilAdmin, tabletStatus, dagensSlut, overlayTavle, overlayLinjer,
    spillerLogoer, klubLogoFraDatabase,
    rensStatus, rensKameraEnhed, rensNetKamera, rensNetListe, registrer, statusFor, senderBane, pcSidstPaaBane, liveBaner,
    pcNoegle, maaBrugeKamera, registrerAnden, svarTilAnden, autoKameraBane,
    VISNING_MS, VISNING_FRIGIV_MS, startVisning, stopVisning, visning, visningHolderKamera, visningSpaerret, visningTilTv,
    _nulstilStatus
};
