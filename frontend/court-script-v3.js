// Court V3 Script - New version of court page
const api = window.BadmintonAPI;

// ── Screen Wake Lock ──
// Holder tablettens skærm tændt under en kamp, så den ikke går i dvale mellem
// point. Frigives ved kampslut/rydning. Genanskaffes på visibilitychange, fordi
// systemet automatisk slipper wake lock'en når fanen skjules/skærmen låses.
let _wakeLock = null;
async function acquireWakeLock() {
    if (!('wakeLock' in navigator)) return; // ikke understøttet (fx iOS < 16.4)
    try {
        _wakeLock = await navigator.wakeLock.request('screen');
        _wakeLock.addEventListener('release', () => { _wakeLock = null; });
    } catch (e) {
        // Afvises fx hvis fanen ikke er synlig — prøves igen ved visibilitychange
        console.warn('Wake Lock kunne ikke aktiveres:', e && e.message);
    }
}
async function releaseWakeLock() {
    if (_wakeLock) {
        try { await _wakeLock.release(); } catch {}
        _wakeLock = null;
    }
}
// Er kampen i gang (skærmen bør holdes vågen)?
function matchIsLive() {
    return gameState && gameState.isActive && !gameState.matchEndTime;
}

// ── Sync-status (offline-indikator) ──
// Mærket "Ingen forbindelse — tæl videre, det gemmes her" vises, når en gemning
// er fejlet (api.js har da allerede prøvet tre gange), eller når en gemning har
// hængt i SYNC_LANGSOM_MS uden svar — før kom det først efter to fejlede
// gemninger, dvs. 11 s ved dødt net og op mod 80 s ved halvdødt wifi, mens
// TV'et stod stille uden et ord. Det ligger over dialogerne (sæt vundet, pause,
// kampslut), så det ses midt i en sætpause. Skjules, når en gemning lykkes.
const SYNC_LANGSOM_MS = 5000;
let _syncLangsomTimer = null;
function setSyncStatus(ok) {
    const badge = document.getElementById('syncStatusBadge');
    if (!badge) return;
    badge.style.display = ok ? 'none' : 'flex';
}
// En gemning er begyndt: viser mærket, hvis den ikke er færdig om SYNC_LANGSOM_MS
function syncGemningBegyndt() {
    if (_syncLangsomTimer) clearTimeout(_syncLangsomTimer);
    _syncLangsomTimer = setTimeout(() => { _syncLangsomTimer = null; setSyncStatus(false); }, SYNC_LANGSOM_MS);
}
function syncGemningFaerdig() {
    if (_syncLangsomTimer) { clearTimeout(_syncLangsomTimer); _syncLangsomTimer = null; }
}

// ── Kun én tæller ad gangen pr. bane ──
// Tælleren gemmer hele banens tilstand, så to enheder der tællede samme kamp,
// overskrev hinandens point. Nu tæller kun én enhed: den melder sig hvert 10.
// sekund, og andre enheder SER MED (stillingen følger serveren, og alt andet er
// spærret) med knappen "Overtag tællingen". Den der blev overtaget fra, får
// besked og kan tage tællingen tilbage — fx tablet løbet tør, telefonen tæller
// imens, tabletten er ladet op igen. Se backend/taeller/ejerskab.js.
const TAELLER_PING_MS = 10000;
const TAELLER_ID = (() => {
    const nyt = () => 't' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    // Gemmes på enheden (ikke kun fanen), så en tablet der genstartes efter at
    // være løbet tør, genkendes og får tilbudt at tage tællingen tilbage
    try {
        let id = localStorage.getItem('btTaellerId');
        if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
            id = nyt();
            localStorage.setItem('btTaellerId', id);
        }
        return id;
    } catch {
        return nyt();
    }
})();
// Hvad de andre enheder ser: "Tablet tæller denne kamp"
const TAELLER_NAVN = (() => {
    const app = /; wv\)/.test(navigator.userAgent) ? ' i appen' : '';
    if (!(navigator.maxTouchPoints > 0)) return 'Computer' + app;
    return (Math.min(screen.width, screen.height) >= 600 ? 'Tablet' : 'Telefon') + app;
})();
let serMed = false;          // en anden enhed tæller — her vises kun stillingen
let _taellerPingTimer = null;
let adgangSlut = false;      // QR-sessionen eller adgangslinket er slut — siden spørger ikke serveren mere

function minTaeller(t) {
    return !!t && t.kort === TAELLER_ID.slice(0, 8);
}

// Batteriet til admin (Chrome/Android og tablet-appen; iPad/Firefox har ikke
// navigator.getBattery). Kun fra klubbens egne tablets (fast adgangslink til en
// bane) — en privat telefon via QR-koden sender det ikke, og serveren ville
// alligevel smide det væk (taeller/batteri.js).
function erKlubbensTablet() {
    const p = getDeviceTokenPayload();
    return !!p && p.role === 'device' && p.tokenType !== 'match_session'
        && /^court\/\d+$/.test(p.destination || '');
}
let _batteriMaaler = null;
function batteriNu() {
    if (!erKlubbensTablet()) return null;
    if (!_batteriMaaler && typeof navigator.getBattery === 'function') {
        _batteriMaaler = 'venter';
        navigator.getBattery().then(b => { _batteriMaaler = b; }).catch(() => { _batteriMaaler = 'ingen'; });
    }
    const b = _batteriMaaler;
    if (!b || typeof b.level !== 'number') return null;
    return { niveau: b.level, lader: !!b.charging };
}

async function taellerPing(handling = 'ping') {
    if (adgangSlut) return null;
    try {
        const svar = await api.taeller(courtId, TAELLER_ID, TAELLER_NAVN, handling, batteriNu());
        taellerStatus(svar);
        return svar;
    } catch (e) {
        // Udløbet adgang (fx QR-sessionen efter Ryd bane): vis det — ellers
        // hang en telefon, der så med, over en tom bane
        if (e && e.status === 401) handleAuthExpired(e.body);
        return null; // offline: næste livstegn prøver igen
    }
}

function startTaellerPing() {
    if (_taellerPingTimer) return;
    _taellerPingTimer = setInterval(() => {
        if (document.visibilityState === 'visible') taellerPing();
    }, TAELLER_PING_MS);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') taellerPing();
    });
}

// Svar fra serveren (livstegn eller en spærret gemning)
function taellerStatus(s) {
    if (!s) return;
    if (s.ejer) {
        if (serMed) {
            forladSerMed();
            genoptagEfterSerMed();
        }
        return;
    }
    if (s.ledig) {
        // Ingen tæller: ser vi med på en tom bane (kampen er ryddet), tæller
        // vi bare herfra. Står der en kamp, tilbydes "Overtag" stadig.
        if (serMed && !kampIGang()) forladSerMed();
        else if (serMed) opdaterSerMedBanner(s);
        return;
    }
    if (!serMed) gaaTilSerMed(s);
    else opdaterSerMedBanner(s);
}

function gaaTilSerMed(s) {
    serMed = true;
    // Vores pause, ventende gemninger og kobling til holdkamp/turnering hører
    // nu til den anden enhed
    if (gameState.restBreakInterval) {
        clearInterval(gameState.restBreakInterval);
        gameState.restBreakInterval = null;
    }
    gameState.restBreakCallback = null;
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    if (_gemIgenTimer) { clearTimeout(_gemIgenTimer); _gemIgenTimer = null; }
    pendingSave = false;
    _usendt = false;
    _genskabt = false;
    lager.sletKopi();
    slipUbekraeftede();
    gameState.dommer = undefined;   // den anden enhed noterer; hentes igen, hvis vi overtager
    assignedHoldkampGameId = null;
    activeTeamMatch = null;
    assignedTournamentMatchId = null;
    activeTournament = null;
    const pause = document.getElementById('restBreakOverlay');
    if (pause) pause.style.display = 'none';
    const panel = document.getElementById('holdkampPanel');
    if (panel) panel.style.display = 'none';
    closeSettingsMenu();
    if (resultForm.open) closeResultForm();
    hideMessage();
    releaseWakeLock();

    document.documentElement.classList.add('cv-ser-med');
    opdaterSerMedBanner(s);

    if (s.overtagetFraDig) {
        const navn = (s.taeller && s.taeller.navn) || 'En anden enhed';
        showMessage(
            'Tællingen er overtaget',
            `${navn} tæller nu kampen. Her vises stillingen, indtil du tager tællingen tilbage.`,
            [
                { text: 'Tag tællingen tilbage', callback: () => overtagTaelling(true), style: 'primary' },
                { text: 'Se med', callback: null, style: 'secondary' }
            ]
        );
    }
    runServerSync('update');
}

function forladSerMed() {
    serMed = false;
    document.documentElement.classList.remove('cv-ser-med');
}

function opdaterSerMedBanner(s) {
    const tekst = document.getElementById('serMedTekst');
    if (!tekst) return;
    const t = s && s.taeller;
    if (t && t.aktiv) {
        tekst.textContent = `${t.navn} tæller denne kamp`;
    } else if (t) {
        tekst.textContent = `${t.navn} har ikke givet lyd i et stykke tid`;
    } else {
        tekst.textContent = 'Ingen enhed tæller kampen lige nu';
    }
}

// Stillingen fra serveren, som den anden enhed har talt den
function visSomSerMed(loaded) {
    const foer = [gameState.player1.name, gameState.player1.name2, gameState.player2.name, gameState.player2.name2].join('|');
    applyLoadedState(loaded);
    if (gameState.matchStartTime && !gameState.matchEndTime) {
        if (!gameState.timerInterval) startTimer();
    } else if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    updateTimer();
    updateDisplay();
    const pauseTekst = document.getElementById('serMedPause');
    if (pauseTekst) pauseTekst.textContent = loaded.restBreakActive ? 'Pause' : '';
    const efter = [gameState.player1.name, gameState.player1.name2, gameState.player2.name, gameState.player2.name2].join('|');
    if (foer !== efter) refreshCourtLogos();
    // Ingen tæller mere (ryddet/frigivet) eller os selv: spørg hvor vi står
    if (!loaded.taeller || !loaded.taeller.aktiv || minTaeller(loaded.taeller)) taellerPing();
}

// "Overtag tællingen" (bekræft = spørg først, hvis en anden tæller aktivt)
async function overtagTaelling(bekraeftet = false) {
    if (!bekraeftet) {
        const s = await taellerPing();
        if (s && !s.ejer && !s.ledig && s.taeller && s.taeller.aktiv) {
            showMessage(
                'Overtag tællingen?',
                `${s.taeller.navn} tæller kampen lige nu. Overtager du, kan den ikke tælle mere og får besked om det.`,
                [
                    { text: 'Overtag', callback: () => overtagTaelling(true), style: 'primary' },
                    { text: 'Annuller', callback: null, style: 'secondary' }
                ]
            );
            return;
        }
    }
    try {
        await api.taeller(courtId, TAELLER_ID, TAELLER_NAVN, 'overtag');
        // Fortsæt fra stillingen, som den anden enhed har talt den
        const frisk = await api.getGameState(courtId);
        forladSerMed();
        hideMessage();
        applyLoadedState(frisk);
        genoptagEfterSerMed();
    } catch (e) {
        console.error('Kunne ikke overtage tællingen:', e);
        showMessage('Kunne ikke overtage', 'Tællingen kunne ikke overtages. Tjek forbindelsen og prøv igen.');
    }
}

// Tæl videre fra den stilling, vi har vist (timer, skærm, pause, holdkamp)
function genoptagEfterSerMed() {
    updateDisplay();
    updateTimer();
    if (gameState.matchStartTime && !gameState.matchEndTime) {
        startTimer();
        acquireWakeLock();
    }
    genoptagPause();
    refreshCourtLogos();
    hentDommer();
    // Bind holdkamp/turneringskamp igen (navnene beholdes, hvor de står)
    runServerSync('poll');
}

// Banneret og et gennemsigtigt lag over tælleren, mens vi ser med
function byggSerMedVisning() {
    if (document.getElementById('serMedBanner')) return;
    const laag = document.createElement('div');
    laag.id = 'serMedLaag';
    laag.className = 'ser-med-laag';
    const banner = document.createElement('div');
    banner.id = 'serMedBanner';
    banner.className = 'ser-med-banner';
    banner.innerHTML = `
        <div class="ser-med-info">
            <span class="ser-med-maerke">Ser med</span>
            <span id="serMedTekst" class="ser-med-tekst"></span>
            <span id="serMedPause" class="ser-med-pause"></span>
        </div>
        <button type="button" id="serMedOvertag" class="btn-primary ser-med-knap">Overtag tællingen</button>`;
    // Et tryk på tælleren mens vi ser med: gør opmærksom på banneret
    laag.addEventListener('click', () => {
        banner.classList.remove('ser-med-blink');
        void banner.offsetWidth;
        banner.classList.add('ser-med-blink');
    });
    document.body.appendChild(laag);
    document.body.appendChild(banner);
    document.getElementById('serMedOvertag').addEventListener('click', () => overtagTaelling(false));
}

// PWA Install
let _pwaPrompt = null;

function _isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _pwaPrompt = e;
    const btn = document.getElementById('installAppBtn');
    if (btn && !_isStandalone()) btn.style.display = '';
});

window.addEventListener('appinstalled', () => {
    _pwaPrompt = null;
    const btn = document.getElementById('installAppBtn');
    if (btn) btn.style.display = 'none';
});

// Get court ID from URL
const urlParams = new URLSearchParams(window.location.search);
const courtId = parseInt(urlParams.get('id') || urlParams.get('court')) || 1;

let isTournamentMode = false;

// Holdkamp state
let activeTeamMatch = null;
let assignedHoldkampGameId = null;

// gameState.setsToWin: 2 — men 1 i golden set (holdkamp, § 7 stk. 1 e), som er
// ét sæt spillet som et 3. sæt. Sættes ud fra den bundne delkamps kategori
// (applyHoldkampGameToState og holdkamp-synken) og nulstilles ved afbinding.
let holdkampSelectFocused = false; // true mens delkamp-dropdownen er i fokus/aaben
for (const id of ['holdkampMatchSelect', 'holdkampGameSelect']) {
    const valg = document.getElementById(id);
    if (!valg) continue;
    valg.addEventListener('focus', () => { holdkampSelectFocused = true; });
    valg.addEventListener('blur', () => { holdkampSelectFocused = false; });
}
let holdkampMatches = []; // alle aktive holdkampe (cache til de to dropdowns)

// Tournament (planlagte kampe) state
let activeTournament = null;
let assignedTournamentMatchId = null;

// Game state
let gameState = {
    player1: {
        name: 'Spiller 1',
        name2: 'Makker 1',
        score: 0,
        games: 0
    },
    player2: {
        name: 'Spiller 2',
        name2: 'Makker 2',
        score: 0,
        games: 0
    },
    timerSeconds: 0,
    timerRunning: false,
    timerInterval: null,
    matchStartTime: null,
    matchEndTime: null,
    currentCourt: courtId,
    isActive: false,
    isDoubles: false,
    gameMode: '15',   // standarden i hele systemet — overskrives af settings/banens tilstand ved indlæsning
    decidingGameSwitched: false,
    // True når brugeren manuelt har trykket "Skift side" og swappet player1/player2.
    // Beskytter swap'et mod at blive overskrevet af sync-loopet mens en holdkamp/
    // turneringskamp er tildelt. Ephemeral — nulstilles ved ny tildeling/clearCourt/reset.
    sidesManuallySwitched: false,
    // Sidernes orientering uafhængigt af navnene (taeller-regler.js, nr. 28)
    sidesSwapped: false,
    setScoresHistory: [],
    restBreakTaken: false,
    restBreakActive: false,
    restBreakInterval: null,
    restBreakCallback: null,
    restBreakSecondsLeft: 0,
    restBreakTitle: '',
    restBreakStartedAt: null,
    restBreakDuration: 60,
    matchCompleted: false,
    // Indtastet resultat (badmintonplanner-kampe): 'completed' | 'ended_early' |
    // 'walkover' og vinderen (1 = player1, 2 = player2). null ved talte kampe.
    resultOutcome: null,
    resultWinner: null,
    // Serverens planner-blok: banens kamp kommer fra badmintonplanner.dk, så
    // resultatet kan tastes i stedet for at tælles
    planner: null,
    servingPlayer: null,  // 1 or 2, null if not yet selected (used for singles)
    initialServer: null,  // Track who served first for set resets
    servingTeam: null,  // 1 or 2, which team is serving (for doubles)
    servingPlayerOnTeam: null,  // 1 or 2, which player on the team (1=main player, 2=partner)

    // Track which player is in right court for each team (1=main, 2=partner)
    // This determines positions and who serves based on score
    team1RightCourt: 1,  // Player 1 main starts in right court
    team2RightCourt: 1,  // Player 2 main starts in right court

    // Track if we're between sets (allows position swapping in doubles)
    betweenSets: false,

    // Optimistic concurrency — serverens version fra seneste GET/PUT
    version: 0,

    history: [],
    pointLog: { fra: 0, p: [] }   // hvert point til dommersedlen (taeller-regler.js)
};

// ===== Intet går tabt uden net (js/tablet-lager.js) =====
// Kampen skrives i tablettens eget lager ved hvert point, før den sendes, og et
// resultat bliver i køen, til serveren har svaret. Før fandtes begge dele kun i
// sidens hukommelse: en genindlæsning uden net kostede de seneste point, og et
// resultat, der ikke kom igennem første gang, var væk.
const lager = TabletLager.opret(courtId, (() => {
    try { return window.localStorage; } catch (e) { return null; }
})());
let _usendt = false;       // serveren mangler noget af det, der er talt her
let _genskabt = false;     // kampen kom fra kopien, og serveren har ikke svaret på den endnu
let _aendringNr = 0;       // tæller ændringer, så et svar kun kvitterer for det, det dækker
let _kampSlutPost = null;  // den seneste kamps id i resultatkøen

// Skriv kampen i lageret. usendt = false: serveren har alt
function huskKamp(usendt = true) {
    if (serMed) return;
    _usendt = usendt;
    if (usendt) _aendringNr++;
    if (!gameState.matchStartTime) { lager.sletKopi(); return; }
    const state = {};
    for (const k of KOPI_FELTER) state[k] = gameState[k];
    lager.gemKopi({
        usendt,
        startUsendt: !!gameState._sendStartNow,
        sek: (_timerFrozen !== null ? _timerFrozen : anchoredElapsed()) || 0,
        rapporteret: gameState.matchCompleted && _kampSlutRapporteret,
        // Bindingen følger med, så en kamp, der afgøres uden net efter en
        // genindlæsning, stadig er holdkampens eller turneringens
        gameId: assignedHoldkampGameId, teamMatch: assignedHoldkampGameId ? activeTeamMatch : null,
        matchId: assignedTournamentMatchId, tournament: assignedTournamentMatchId ? activeTournament : null,
        state
    });
}
const KOPI_FELTER = ['player1', 'player2', 'timerSeconds', 'isActive', 'isDoubles', 'gameMode', 'decidingGameSwitched',
    'matchStartTime', 'matchEndTime', 'setScoresHistory', 'matchCompleted', 'resultOutcome', 'resultWinner', 'planner',
    'restBreakActive', 'restBreakSecondsLeft', 'restBreakTitle', 'restBreakTaken', 'restBreakStartedAt', 'restBreakDuration',
    'sidesManuallySwitched', 'sidesSwapped', 'setsToWin', 'servingPlayer', 'initialServer', 'servingTeam',
    'servingPlayerOnTeam', 'team1RightCourt', 'team2RightCourt', 'betweenSets', 'pointLog', 'dommer', 'version'];

// Tæl videre fra kopien. server: banens tilstand, eller null uden forbindelse
function genskabKamp(kopi, server) {
    console.warn('Fortsætter kampen fra tablettens egen kopi', server ? '' : '(ingen forbindelse)');
    applyLoadedState(TabletLager.kopiSomTilstand(kopi));
    gameState._sendStartNow = !!kopi.startUsendt;
    assignedHoldkampGameId = kopi.gameId || null;
    if (kopi.teamMatch) activeTeamMatch = kopi.teamMatch;
    assignedTournamentMatchId = kopi.matchId || null;
    if (kopi.tournament) activeTournament = kopi.tournament;
    _kampSlutRapporteret = !!kopi.rapporteret;
    if (server) {
        gameState.version = server.version || 0;
        gameState.planner = server.planner || null;
        const navne = kopi.gameId || kopi.matchId || !server.matchStartTime ? null : navneEfterKonflikt(gameState, server);
        if (navne) {
            Object.assign(gameState.player1, navne.player1);
            Object.assign(gameState.player2, navne.player2);
        }
    }
    _genskabt = true;
    _usendt = !!kopi.usendt;
    if (kopi.usendt) saveGameState();
}

// Banens tilstand er hentet ved indlæsning: serverens, eller kopien, hvis
// serveren mangler det seneste
function tagBanenIBrug(loaded, kopi) {
    gameState.dommer = undefined;   // kopien kender dommerens noter, ellers hentes de (hentDommer)
    if (TabletLager.kopiGaelder(kopi, loaded, TAELLER_ID.slice(0, 8))) {
        genskabKamp(kopi, loaded);
        return;
    }
    // Frigivet efter inaktivitet, mens tabletten var væk: vis kampen, så
    // spørger synken "Fortsæt kampen?" (haandterTomBane)
    if (kopi && !loaded.matchStartTime && !isMatchSessionToken() && erFrigivetKampHer(kopi.state, loaded.frigivetKamp)) {
        genskabKamp({ ...kopi, usendt: false }, null);
        return;
    }
    applyLoadedState(loaded);
    if (kopi) lager.sletKopi();
    const anden = loaded.matchStartTime && loaded.taeller && !minTaeller(loaded.taeller);
    if (anden) slipUbekraeftede(); else bekraeftResultater();
}

// ---- "Ny kamp"/"Ryd banen", mens nettet er væk ----
// Tabletten er klar til næste kamp med det samme; banen ryddes på serveren, så
// snart den svarer, og før noget nyt gemmes — ellers fik den nye kamp den
// gamles starttid og navne. Returnerer false, når serveren stadig ikke svarer.
let _rydder = null;
function sendRydning({ tjek = true } = {}) {
    if (_rydder) return _rydder;
    _rydder = (async () => {
        const r = lager.hentRydning();
        if (!r && tjek) return true;
        try {
            if (tjek) {
                // Er banen brugt af andre imens, røres den ikke
                const nu = await api.getGameState(courtId);
                const vores = nu.matchStartTime ? minTaeller(nu.taeller)
                    : (nu.version || 0) > 0 && (nu.version || 0) === (r.version || 0);
                if (!vores) { lager.sletRydning(); _genskabt = true; return true; }
            }
            await api.resetGameState(courtId);
            lager.sletRydning();
            return true;
        } catch (e) {
            if (TabletLager.skalProevesIgen(e)) return false;
            lager.sletRydning();
            throw e;
        }
    })().finally(() => { _rydder = null; });
    return _rydder;
}

// ---- Resultatkøen ----
// En post er én afgjort kamp: { id, at, bekraeftet, historik, holdkamp, turnering, opslag, ... }.
// Den sendes først, når serveren har kampens slutstilling (bekræftet) — er
// tællingen overtaget af en anden enhed, skal intet meldes ind herfra.
function bekraeftResultater() {
    for (const p of lager.koe().filter(x => !x.bekraeftet)) lager.gemPost({ ...p, bekraeftet: true });
    if (lager.koe().length) sendResultater();
}
function slipUbekraeftede() {
    for (const p of lager.koe().filter(x => !x.bekraeftet)) lager.sletPost(p.id);
}
const iKoe = (id) => lager.koe().some(p => p.id === id);

let _koeSender = null;
function sendResultater() {
    if (_koeSender) return _koeSender;
    _koeSender = (async () => {
        for (const post of lager.koe().filter(p => p.bekraeftet)) {
            try {
                await sendPost(post);
                lager.sletPost(post.id);
            } catch (e) {
                if (TabletLager.skalProevesIgen(e)) return;   // ingen forbindelse: resten venter også
                console.error('Resultatet blev afvist af serveren:', e);
                lager.sletPost(post.id);
                if (post.id === _kampSlutPost && gameState.matchCompleted) {
                    visAdvarselOgKampSlut('Kampresultatet kunne ikke gemmes: ' + (e.message || 'afvist af serveren'), !post.historik || !!post.holdkamp);
                }
            }
        }
    })().finally(() => { _koeSender = null; });
    return _koeSender;
}

// Hver del nulstilles, når den er nået frem, så et genforsøg kun sender resten.
// Fortrydes matchbolden imens, er posten væk, og resten sendes ikke.
async function sendPost(post) {
    const videre = (aendring) => {
        Object.assign(post, aendring);
        if (iKoe(post.id)) lager.gemPost(post);
        return iKoe(post.id);
    };
    if (post.opslag) {
        await slaaKampenOp(post);
        if (!videre({ opslag: false })) return;
    }
    if (post.historik) {
        const alderSek = Math.max(0, Math.round((Date.now() - post.at) / 1000));
        await api.saveMatchResult({ ...post.historik, klientId: post.id, alderSek });
        if (!videre({ historik: null })) return;
    }
    if (post.holdkamp) {
        const h = post.holdkamp;
        await reportHoldkampResult(h.winnerTeam, h.setScores, h.teamMatchId, h.gameId);
        if (!videre({ holdkamp: null })) return;
    }
    if (post.turnering) {
        const t = post.turnering;
        await reportTournamentResult(t.winnerTeam, t.setScores, t.tournamentId, t.matchId);
        videre({ turnering: null });
    }
}

// Når nettet er tilbage: det, der venter, sendes med det samme
function toemLager() {
    if (serMed) return;
    if (_usendt) { if (!isSaving) performSave(); return; }
    if (!isSaving && lager.hentRydning()) sendRydning().catch(e => console.error('Banen kunne ikke ryddes:', e));
    if (lager.koe().some(p => p.bekraeftet)) sendResultater();
}
window.addEventListener('online', () => toemLager());

// Må en ny version hentes nu? Kun på en ledig bane, hvor intet venter på at blive
// sendt, og ingen er i gang med en dialog. Fuld skærm slås fra af en genindlæsning,
// så dér venter den, til siden åbnes næste gang.
function maaGenindlaese() {
    const i = [gameState.player1, gameState.player2];
    return !gameState.matchStartTime && !gameState.matchCompleted && !i.some(p => p.score || p.games)
        && !_usendt && !isSaving && !saveTimeout && !lager.koe().length && !lager.hentRydning()
        && !holdkampSelectFocused && !_fortsaetSpoerges && !document.fullscreenElement
        && ![...document.querySelectorAll('.settings-menu, .court-overlay, [role="dialog"], dialog[open]')].some(e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
}

// Debouncing variables
let saveTimeout = null;
let _gemIgenTimer = null;   // højst ét planlagt genforsøg ad gangen
const GEM_IGEN_MS = 5000;
let isSaving = false;
let pendingSave = false;
let _fortsaetSpoerges = false;   // "Fortsæt kampen?" står fremme (rest af nr. 4, se haandterTomBane)
// Tidspunkt for seneste egen gemning — bruges til at ignorere SSE-events
// udløst af vores egne skrivninger (se handleCourtEvent)
let lastOwnSaveAt = 0;

// ===== U9-halvbaner (docs/u9-halvbaner.md, js/halvbaner.js) =====
// Bane 3 delt: tabletten på bane 3 tæller 3A, telefonen fra QR-koden 3B (bane 103).
let tabletSettings = null;
const banenavn = () => Halvbaner.banenavn(courtId, tabletSettings);
const erHalvbane = () => Halvbaner.erHalvbane(courtId, tabletSettings);

function opdaterHalvbane() {
    const courtNameDisplay = document.getElementById('courtNameDisplay');
    if (courtNameDisplay) courtNameDisplay.textContent = 'Bane ' + banenavn();
    const halv = erHalvbane();
    document.body.classList.toggle('u9-halvbane', halv);
    // Halvbanen tegnes som en halv bane: 3A (tabletten) spiller på den øverste
    // halvdel, 3B (telefonen) på den nederste — som på TV'et og tabletten. Den
    // anden halvdel tones ned med en tekst om, hvor den tælles.
    const erB = Halvbaner.erHalvB(courtId);
    const f = Halvbaner.fysiskNr(courtId);
    document.body.classList.toggle('u9-halvbane-a', halv && !erB);
    document.body.classList.toggle('u9-halvbane-b', halv && erB);
    // Stående visning er bygget til den hele bane — ikke tilgængelig på en halvbane
    const staaende = document.getElementById('standingToggle');
    if (staaende) staaende.style.display = halv ? 'none' : '';
    if (halv && document.documentElement.classList.contains('cv-standing')) setStanding(false);
    const id = document.getElementById('u9AndenHalvdelId');
    if (id) id.textContent = erB ? `${f}A` : `${f}B`;
    const overskrift = document.getElementById('u9AndenHalvdelOverskrift');
    if (overskrift) overskrift.textContent = erB ? 'Tælles på tabletten' : 'Tælles med telefon';
    const tekst = document.getElementById('u9AndenHalvdelTekst');
    if (tekst) tekst.textContent = erB ? `Den anden U9-kamp på bane ${f}` : `Scan QR-koden for ${f}B på TV'et`;
    opdaterU9Knap();
}

// ---- "Del banen til U9" fra tablettens menu (docs/u9-halvbaner.md) ----
// Kun banens egen faste tablet (eller en lokal installation uden adgangslinks)
// — ikke QR-telefonen og ikke på 3B. Samme regler som i admin: banen kan ikke
// gøres hel, mens der spilles på en halvdel ("Gør hel, når færdig" i stedet).
function kanDeleBanen() {
    // I turneringstilstand er det admin, der bestemmer, om banen er U9
    if (isTournamentMode || Halvbaner.erHalvB(courtId) || isMatchSessionToken()) return false;
    // Uden adgangslink: lokal installation eller en klub-admin, der er logget ind.
    // Med adgangslink: kun den faste tablet til netop denne bane.
    const p = getDeviceTokenPayload();
    return !p || (erKlubbensTablet() && p.destination === `court/${Halvbaner.fysiskNr(courtId)}`);
}

function u9HelNaarFaerdig() {
    return ((tabletSettings && tabletSettings.u9HelNaarFaerdig) || []).map(Number).includes(Halvbaner.fysiskNr(courtId));
}

function opdaterU9Knap() {
    const btn = document.getElementById('u9Toggle');
    if (!btn) return;
    btn.style.display = kanDeleBanen() ? '' : 'none';
    const f = Halvbaner.fysiskNr(courtId);
    btn.textContent = !erHalvbane() ? `Del banen til U9 (${f}A/${f}B)`
        : u9HelNaarFaerdig() ? 'U9: fortryd "gør hel, når færdig"'
        : 'Gør banen hel (ikke U9)';
}

async function sendU9(data) {
    try {
        await api.request(`/courts/${Halvbaner.fysiskNr(courtId)}/u9/tablet`, { method: 'PUT', body: JSON.stringify(data) }, 1);
        await genlaesIndstillinger();
        return null;
    } catch (error) {
        return error;
    }
}

async function toggleU9() {
    const f = Halvbaner.fysiskNr(courtId);
    const kampIGang = gameState.matchStartTime && !gameState.matchEndTime;
    if (!erHalvbane()) {
        if (kampIGang) {
            showMessage('Ikke muligt', 'Banen kan ikke deles, mens en kamp er i gang. Ryd banen først.');
            return;
        }
        showMessage('Del banen til U9',
            `Bane ${f} deles i to halvbaner, så U9 kan spille to singler på én bane.\n\n` +
            `Tabletten tæller ${f}A. ${f}B tælles med telefon via QR-koden på TV'et.\n\n` +
            'Banen bliver hel igen af sig selv efter 2 timer uden kampe.',
            [
                { text: 'Del banen', style: 'primary', callback: async () => {
                    const fejl = await sendU9({ delt: true });
                    if (fejl) showMessage('Banen blev ikke delt', fejl.body?.error || fejl.message || 'Prøv igen.');
                } },
                { text: 'Annuller', style: 'secondary', callback: () => {} }
            ]);
        return;
    }
    if (u9HelNaarFaerdig()) {
        const fejl = await sendU9({ fortryd: true });
        if (fejl) showMessage('Fejl', fejl.body?.error || fejl.message || 'Prøv igen.');
        return;
    }
    showMessage('Gør banen hel', `Bane ${f} bliver en almindelig bane igen (ikke U9).`, [
        { text: 'Gør hel', style: 'primary', callback: async () => {
            const fejl = await sendU9({ delt: false });
            if (!fejl) return;
            if (fejl.status === 409 && fejl.body?.code === 'halvbane_i_brug') {
                showMessage('Der spilles stadig', fejl.body.error, [
                    { text: 'Gør hel, når begge er færdige', style: 'primary', callback: async () => {
                        const f2 = await sendU9({ delt: false, naarFaerdig: true });
                        if (f2) showMessage('Fejl', f2.body?.error || f2.message || 'Prøv igen.');
                    } },
                    { text: 'Annuller', style: 'secondary', callback: () => {} }
                ]);
            } else {
                showMessage('Banen blev ikke gjort hel', fejl.body?.error || fejl.message || 'Prøv igen.');
            }
        } },
        { text: 'Annuller', style: 'secondary', callback: () => {} }
    ]);
}

// På en halvbane spilles der single. Stod tabletten på double, da banen blev
// delt, skal den selv skifte: serveren har slået banens double fra (delBane),
// men navnene lå oven i hinanden, til siden blev genindlæst. Som på serveren
// røres en kamp, der er i gang, ikke — og heller ikke en tildelt kamp.
function slaaDoubleFraPaaHalvbane() {
    if (!erHalvbane() || !gameState.isDoubles || gameState.matchStartTime) return false;
    if (assignedHoldkampGameId || assignedTournamentMatchId || gameState.planner) return false;
    gameState.isDoubles = false;
    // Serven var valgt for et hold — den vælges igen for en spiller
    gameState.servingPlayer = null;
    gameState.initialServer = null;
    gameState.servingTeam = null;
    gameState.servingPlayerOnTeam = null;
    return true;
}

// Banen er delt eller gjort hel (config-event 'settings'): hent indstillingerne igen
async function genlaesIndstillinger() {
    try {
        const settings = await api.getSettings();
        const varHalv = erHalvbane();
        try { localStorage.setItem(INDSTILLINGER_NOEGLE, JSON.stringify(settings)); } catch (e) { /* privat tilstand */ }
        if (anvendIndstillinger(settings, { fraServeren: true }) === false) return;
        const blevSingle = slaaDoubleFraPaaHalvbane();
        if (blevSingle || varHalv !== erHalvbane()) updateDisplay();
    } catch (e) { /* næste config-event eller genindlæsning */ }
}

// Initialize app
document.addEventListener('DOMContentLoaded', async function() {
    // U9-halvbane: deles banen (eller bliver den hel), mens SSE er nede, opdager
    // tabletten det alligevel inden for et minut
    setInterval(genlaesIndstillinger, 60000);
    // Set court name label
    const courtNameDisplay = document.getElementById('courtNameDisplay');
    if (courtNameDisplay) courtNameDisplay.textContent = 'Bane ' + Halvbaner.banenavn(courtId, gemteIndstillinger());

    // false: ugyldig bane, siden er på vej til landing
    if (await initializeApp() === false) return;
    await loadGameState();
    updateDisplay();
    setupEventListeners();
    byggSerMedVisning();
    await taellerPing();
    hentDommer();
    startTaellerPing();
    genoptagPause();

    // Start timer if match is already in progress
    if (gameState.matchStartTime && !gameState.matchEndTime) {
        startTimer();
    }

    // Genindlæst midt i en aktiv kamp — hold skærmen vågen med det samme
    if (matchIsLive()) acquireWakeLock();

    // Start periodic sync to detect admin resets
    startPeriodicSync();
    // Resultater og rydninger, der venter på nettet
    toemLager();
    setInterval(toemLager, 10000);

    // Load holdkamp panel
    await initHoldkampPanel();

    // Banen står med en afsluttet kamp (ikke ryddet endnu): QR-gæsten tilbydes
    // en frisk kamp i samme session, den faste tablet får kampslut-dialogen igen.
    // Efter holdkamp-bindingen, så en delkamp, der stadig er aktiv (resultatet
    // nåede ikke frem), får hold-knappen og dommerbeskeden som ved kampslut
    promptStartFreshIfCompleted();

    // Klublogoer ved scoren (navnene kendes nu)
    refreshCourtLogos();

    // Tournament-tildelinger sker udelukkende fra admin baneoversigt —
    // sync-loopet detekterer når en kamp er sat på denne bane.

    console.log('Court V3 initialized for court', courtId);

    // Service worker registreres nu centralt i js/theme-loader.js (alle sider).

    if (window.AutoOpdatering) AutoOpdatering.start({ side: '/court-v3.html', ledig: maaGenindlaese });

    // Install button — vises kun hvis browser tilbyder installation og appen ikke allerede er installeret
    const installBtn = document.getElementById('installAppBtn');
    if (installBtn) {
        if (_isStandalone()) installBtn.style.display = 'none';
        installBtn.addEventListener('click', async () => {
            if (!_pwaPrompt) return;
            _pwaPrompt.prompt();
            const { outcome } = await _pwaPrompt.userChoice;
            if (outcome === 'accepted') {
                _pwaPrompt = null;
                installBtn.style.display = 'none';
            }
            closeSettingsMenu();
        });
    }
});

function setupEventListeners() {
    // Point buttons
    document.getElementById('addPointPlayer1').addEventListener('click', () => addPoint(1));
    document.getElementById('addPointPlayer2').addEventListener('click', () => addPoint(2));

    // Serve selection buttons
    document.getElementById('startServPlayer1').addEventListener('click', () => selectServer(1));
    document.getElementById('startServPlayer2').addEventListener('click', () => selectServer(2));

    // Swap players buttons
    document.getElementById('swapPlayer1Btn').addEventListener('click', () => swapPlayers(1));
    document.getElementById('swapPlayer2Btn').addEventListener('click', () => swapPlayers(2));

    // Control buttons
    document.getElementById('startMatchBtn').addEventListener('click', startMatch);
    document.getElementById('undoBtn').addEventListener('click', undoLastAction);
    document.getElementById('skipRestBreak').addEventListener('click', endRestBreak);
    document.getElementById('undoInRestBreak').addEventListener('click', undoLastAction);
    document.getElementById('clearCourtBtn').addEventListener('click', clearCourt);

    // Settings menu
    document.getElementById('settingsBtn').addEventListener('click', openSettingsMenu);
    document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsMenu);
    document.getElementById('switchSidesCourtBtn').addEventListener('click', switchSides);
    document.getElementById('doublesToggle').addEventListener('click', () => {
        toggleDoubles();
        closeSettingsMenu();
    });

    document.getElementById('u9Toggle').addEventListener('click', () => {
        closeSettingsMenu();
        toggleU9();
    });

    document.getElementById('gameModeToggle').addEventListener('click', () => {
        toggleGameMode();
        closeSettingsMenu();
    });

    document.getElementById('standingToggle').addEventListener('click', () => {
        setStanding(!document.documentElement.classList.contains('cv-standing'));
        closeSettingsMenu();
    });

    // Close settings menu when clicking outside
    document.getElementById('settingsMenu').addEventListener('click', (e) => {
        if (e.target.id === 'settingsMenu') {
            closeSettingsMenu();
        }
    });

    // Holdkamp-panel listeners (registreres én gang — init kaldes flere gange)
    document.getElementById('closeHoldkampPanelBtn').addEventListener('click', () => {
        document.getElementById('holdkampPanel').style.display = 'none';
    });
    document.getElementById('assignHoldkampBtn').addEventListener('click', assignHoldkampGame);
    document.getElementById('showHoldkampPanelBtn').addEventListener('click', async () => {
        document.getElementById('settingsMenu').style.display = 'none';
        if (holdkampIGang()) {
            showMessage('Holdkamp i gang', 'Delkampen på banen er i gang. Ryd banen, før du vælger en anden delkamp.');
            return;
        }
        await refreshHoldkampPanel();
    });
    document.getElementById('holdkampMatchSelect').addEventListener('change', onHoldkampMatchChange);

    // Indtast resultat (kampe fra badmintonplanner.dk)
    document.getElementById('enterResultBtn').addEventListener('click', () => openResultForm());
    document.getElementById('enterResultMenuBtn').addEventListener('click', () => {
        closeSettingsMenu();
        openResultForm();
    });
    setupResultForm();
    document.getElementById('seddelMenuBtn').addEventListener('click', () => { closeSettingsMenu(); visDommerseddel(); });

    // Livestream fra TV-PC'ens kamera (kun når banen er sat op til det i admin)
    document.getElementById('livestreamMenuBtn').addEventListener('click', livestreamKnap);
    document.getElementById('urMenuBtn').addEventListener('click', sendUrLink);

    // Editable player names
    // Top fields edit main player names, bottom fields can edit partner names in doubles
    setupEditablePlayerName('player1Name1Display', 'player1', 'name', 'name2');
    setupEditablePlayerName('player1Name2Display', 'player1', 'name2', 'name');
    setupEditablePlayerName('player2Name1Display', 'player2', 'name', 'name2');
    setupEditablePlayerName('player2Name2Display', 'player2', 'name2', 'name');
}

function toggleDoubles() {
    if (gameState.matchStartTime && !gameState.matchEndTime) {
        return; // Cannot change during active match
    }
    const newMode = gameState.isDoubles ? 'single' : 'double';
    showMessage(
        'Skift Spil Tilstand',
        `Er du sikker på at du vil skifte til ${newMode} tilstand?`,
        [
            {
                text: 'Ja',
                callback: () => {
                    gameState.isDoubles = !gameState.isDoubles;
                    updateDisplay();
                    saveGameState();
                },
                style: 'primary'
            },
            {
                text: 'Annuller',
                callback: () => {},
                style: 'secondary'
            }
        ]
    );
}

function toggleGameMode() {
    if (gameState.matchStartTime && !gameState.matchEndTime) {
        showMessage('Ikke muligt', 'Kamptilstand kan ikke ændres mens en kamp er i gang.');
        return;
    }
    const newMode = gameState.gameMode === '21' ? '15' : '21';
    const label   = newMode === '21' ? '21/30 point' : '15/21 point';
    showMessage(
        'Skift Kamptilstand',
        `Skift til ${label} format?`,
        [
            {
                text: 'Ja',
                callback: () => {
                    gameState.gameMode = newMode;
                    updateGameModeButton();
                    saveGameState();
                },
                style: 'primary'
            },
            { text: 'Annuller', callback: () => {}, style: 'secondary' }
        ]
    );
}

function updateGameModeButton() {
    const btn = document.getElementById('gameModeToggle');
    if (btn) btn.textContent = gameState.gameMode === '21' ? 'Skift til 15/21' : 'Skift til 21/30';
}

// Stående visning: tabletten holdes på højkant (drejet med uret) fra enden af
// banen. Layoutet og knapperne bliver hvor de er — kun teksten drejes 90° mod
// uret (.cv-standing i CSS). Huskes bevidst ikke: hver kamp starter liggende,
// og setStanding(false) kaldes når banen ryddes/nulstilles.
function setStanding(on) {
    document.documentElement.classList.toggle('cv-standing', on);
    const btn = document.getElementById('standingToggle');
    if (btn) btn.textContent = on ? 'Liggende visning' : 'Stående visning';
    fitPlayerNames();
    positionScoreLogos();
}

function openSettingsMenu() {
    document.getElementById('settingsMenu').style.display = 'flex';
    updateResultButtons();
    opdaterDommerMenu();
    document.getElementById('seddelMenuBtn').style.display = kanViseSeddel() ? 'block' : 'none';
    opdaterU9Knap();
    opdaterLivestreamKnap();
    opdaterUrKnap();
}

// ===== Dommersedlen (js/dommerseddel.js) =====
// Point for point, fx når spillerne er uenige om stillingen eller serven. Kun på
// klubbens egne tablets: sedlen er klubbens, så QR-telefonen får den ikke (heller
// ikke fra serveren, GET /game-states/:courtId/seddel).
const kanViseSeddel = () => !isMatchSessionToken() && !!gameState.matchStartTime
    && gameState.resultOutcome !== 'walkover' && !!(gameState.pointLog.fra || gameState.pointLog.p.length);

let _seddelVindue = null;
async function visDommerseddel() {
    if (_seddelVindue) return;
    // Har tabletten selv talt hele kampen, virker den også uden net
    let seddel = TaellerRegler.bygSeddel(gameState);
    if (!seddel) {
        try {
            seddel = (await api.request(`/game-states/${encodeURIComponent(courtId)}/seddel`)).seddel;
        } catch (e) {
            const tekst = e.status === 404 ? 'Der mangler nogle af kampens point, så sedlen kan ikke vises.'
                : 'Dommersedlen kunne ikke hentes. Tjek forbindelsen, og prøv igen.';
            // Efter kampen fører OK tilbage til resultatet, ellers stod tavlen uden knapper
            showMessage('Dommerseddel', tekst, [{ text: 'OK', style: 'primary', callback: () => { if (gameState.matchCompleted) showMatchWonMessage(_kampSlutRapporteret); } }]);
            return;
        }
    }
    if (_seddelVindue) return;
    _seddelVindue = Dommerseddel.vis(seddel, { fakta: [`Bane ${banenavn()}`], tablet: true, iGang: !gameState.matchCompleted, lukket: () => { _seddelVindue = null; } });
}

// ===== Tæl fra uret (backend/routes/urTaeller.js) =====
// QR-telefonen kan sende sig selv et link med banens ur-kode i Beskeder; på
// uret åbnes linket, og uret tæller kampen. Kun når klubben har slået det til
// (serveren svarer 404 ellers) og kun for QR-telefonen — knappen er skjult ellers.
let urKode = null;

async function opdaterUrKnap() {
    const btn = document.getElementById('urMenuBtn');
    urKode = null;
    btn.style.display = 'none';
    if (!isMatchSessionToken()) return;
    if (erHalvbane()) return;   // der tælles ikke med ur på en U9-halvbane
    try {
        urKode = (await api.request('/ur/kode', {}, 1)).kode;
    } catch {
        return;   // slået fra, ældre server eller intet net
    }
    btn.style.display = urKode ? 'block' : 'none';
}

function sendUrLink() {
    if (!urKode) return;
    closeSettingsMenu();
    // b: banen — en død kode fra linket må kun falde tilbage til urets gemte
    // kobling, når den er til samme bane (ur-script.js, nr. 70)
    const link = `${location.origin}/ur.html?k=${urKode}&b=${courtId}`;
    showMessage(
        'Tæl fra dit Apple Watch',
        'Beskeder åbner med et link til uret. Skriv dig selv som modtager, og tryk send.\n\n' +
        'Åbn så beskeden på uret og tryk på linket — uret tæller banen. Kampen kan stadig tælles her på telefonen.',
        [
            { text: 'Åbn Beskeder', style: 'primary',
              callback: () => { location.href = 'sms:&body=' + encodeURIComponent(`Tæl kampen på bane ${banenavn()}: ${link}`); } },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

function closeSettingsMenu() {
    document.getElementById('settingsMenu').style.display = 'none';
}

// ===== Livestream (se backend/screens/livestream.js) =====
// Holdkampe sendes af sig selv. Ellers starter tabletten kampen på banen —
// eller den næste, hvis den sættes på inden 5 minutter — og kun den ene kamp.
// "Hele dagen" startes og stoppes i admin.
let livestream = null;

// Hvornår streamen stopper: "2 minutter efter kampen er afgjort" — efter
// klubbens indstilling i admin
function livestreamStopTekst(l, kamp = 'kampen') {
    const min = l && Number.isInteger(l.efterMin) ? l.efterMin : 2;
    return min === 0 ? `når ${kamp} er afgjort` : `${min} ${min === 1 ? 'minut' : 'minutter'} efter ${kamp} er afgjort`;
}

async function opdaterLivestreamKnap() {
    const btn = document.getElementById('livestreamMenuBtn');
    try {
        livestream = await api.request(`/livestream/bane/${courtId}`, {}, 1);
    } catch {
        livestream = null;   // QR-telefon, ældre server eller intet net: ingen knap
    }
    const l = livestream;
    // Badmintonplanner-kampe sendes aldrig — så heller ingen knap. Heller ikke,
    // når TV-PC'en er slukket eller intet kamera finder, medmindre noget er
    // startet (så det kan stoppes)
    btn.style.display = l && l.kan && !l.planner && (l.kameraKlar || l.start) ? 'block' : 'none';
    if (!l) return;
    const k = livestreamKnapTekst(l);
    btn.classList.toggle('menu-item--live', k.live);
    btn.textContent = k.tekst;
}

// Knappens tekst, og om den viser "live" (●). Med klubbens YouTube-kanal
// forbundet (l.youtube) kun, når YouTube selv viser udsendelsen (nr. 40) —
// før det "starter". Uden kanal (egen nøgle) som før: startet = live.
function livestreamKnapTekst(l) {
    const sendes = l.start === 'hele-dagen' || l.start === 'valgt' || (!l.start && (l.holdkamp || l.turnering));
    const starter = !!sendes && l.youtube === 'starter';
    const live = !!(l.start || l.holdkamp || l.turnering) && !starter;
    const tekst =
        l.start === 'hele-dagen' ? (starter ? 'Livestream starter (hele dagen) …' : '● Livestream kører hele dagen')
        : l.start === 'valgt' ? (starter ? 'Livestream starter … — stop' : '● Stop livestream')
        : l.start === 'klar' ? 'Livestream venter på kampen — fortryd'
        : l.holdkamp ? (starter ? 'Livestream: holdkampen starter …' : '● Livestream: holdkampen sendes — stop')
        : l.turnering ? (starter ? 'Livestream: kampen starter …' : '● Livestream: kampen sendes — stop')
        : l.sprunget ? 'Livestream: kampen sendes ikke — send alligevel'
        : 'Start livestream';
    return { tekst, live };
}

// Bekræftelsen før "Start livestream" (nr. 12B): videoen bliver liggende på
// klubbens kanal — spillerne skal vide det. synlighed: klubbens indstilling i
// admin (kun når kanalen er forbundet; ellers ved tabletten det ikke og siger
// "offentlig", det mest vidtgående).
function livestreamBekraeftTekst(l) {
    const hvor = l && l.synlighed === 'unlisted' ? 'lægges på klubbens YouTube-kanal (kun med linket)'
        : l && l.synlighed === 'private' ? 'lægges på klubbens YouTube-kanal (privat)'
        : 'er offentlig på klubbens YouTube-kanal';
    return `Udsendelsen ${hvor} og bliver liggende. Spillerne skal have sagt ja — er de under 18, også deres forældre.`;
}

async function livestreamKnap() {
    const l = livestream;
    if (!l) return;
    if (l.start === 'hele-dagen') {
        showMessage('Livestream', 'Banen sendes hele dagen, også mellem kampene. Det er startet i admin under Livestream, og stoppes også der.');
        return;
    }
    // Holdkampen sendes af sig selv: tabletten kan springe delkampen på banen
    // over (migration 055) — den næste delkamp sendes igen af sig selv
    if (l.holdkamp && !l.start) {
        closeSettingsMenu();
        showMessage('Stop livestream for denne kamp?',
            `Holdkampe sendes af sig selv og stopper ${livestreamStopTekst(l, 'delkampen')}.\n\n` +
            'Stopper du nu, sendes denne kamp ikke, og det, der er sendt af den, slettes på YouTube. ' +
            'Den næste delkamp, der sættes på banen, sendes igen af sig selv.', [
            { text: 'Stop for denne kamp', style: 'danger', callback: () => livestreamSpringOver(true) },
            { text: 'Fortsæt livestream', style: 'secondary', callback: null }
        ], { spaerMs: 800 });
        return;
    }
    // En turneringskamp med "Stream kampen" (admin) sendes også af sig selv
    if (l.turnering && !l.start) {
        closeSettingsMenu();
        showMessage('Stop livestream for denne kamp?',
            `Kampen sendes af sig selv og stopper ${livestreamStopTekst(l)}.\n\n` +
            'Stopper du nu, sendes den ikke længere, og det, der er sendt af den, slettes på YouTube.', [
            { text: 'Stop for denne kamp', style: 'danger', callback: () => livestreamSpringOver(true) },
            { text: 'Fortsæt livestream', style: 'secondary', callback: null }
        ], { spaerMs: 800 });
        return;
    }
    if (l.sprunget && !l.start) {
        closeSettingsMenu();
        showMessage('Send kampen alligevel?', livestreamBekraeftTekst(l), [
            { text: 'Send kampen', style: 'primary', callback: () => livestreamSpringOver(false) },
            { text: 'Fortryd', style: 'secondary', callback: null }
        ], { spaerMs: 800 });
        return;
    }
    closeSettingsMenu();
    // En kamp, der sendes: det sendte slettes på YouTube, hvis kampen ikke er
    // afgjort (migration 056) — derfor spørges der først
    if (l.start === 'valgt') {
        showMessage('Stop livestream?', 'Kampen sendes ikke længere, og det, der er sendt af den, slettes på YouTube — medmindre kampen er afgjort.', [
            { text: 'Stop livestream', style: 'danger', callback: () => livestreamSkift('stop', l) },
            { text: 'Fortsæt livestream', style: 'secondary', callback: null }
        ], { spaerMs: 800 });
        return;
    }
    if (l.start) {
        await livestreamSkift('stop', l);
        return;
    }
    // Hver gang, ingen "husk mit valg". Knapperne er spærret et øjeblik, så et
    // dobbelttryk på menuknappen ikke også rammer "Start livestream" (som nr. 22)
    showMessage('Start livestream?', livestreamBekraeftTekst(l), [
        { text: 'Start livestream', style: 'primary', callback: () => livestreamSkift('start', l) },
        { text: 'Fortryd', style: 'secondary', callback: null }
    ], { spaerMs: 800 });
}

let _livestreamIgang = false;   // ét kald ad gangen — et dobbelttryk starter ikke to gange
async function livestreamSkift(handling, l) {
    if (_livestreamIgang) return;
    _livestreamIgang = true;
    try {
        livestream = await api.request(`/livestream/bane/${courtId}/${handling}`, { method: 'POST' });
    } catch (e) {
        showMessage('Livestream', e.message || 'Kunne ikke nå serveren — prøv igen');
        return;
    } finally {
        _livestreamIgang = false;
    }
    if (handling === 'start') {
        showMessage('Livestream startet', 'Kampen på banen sendes — eller den næste, hvis den sættes på inden 5 minutter. ' +
            `Streamen stopper ${livestreamStopTekst(livestream)}, og den næste kamp sendes ikke.`);
    } else {
        showMessage('Livestream stoppet', l.start === 'klar' ? 'Den næste kamp sendes ikke.' : 'Kampen sendes ikke længere.');
    }
}

// "Stop for denne kamp" (over = true) eller "Send kampen alligevel" under en holdkamp
async function livestreamSpringOver(over) {
    if (_livestreamIgang) return;
    _livestreamIgang = true;
    const turnering = !!(livestream && livestream.turnering);
    try {
        livestream = await api.request(`/livestream/bane/${courtId}/spring-over`, { method: over ? 'POST' : 'DELETE' });
    } catch (e) {
        showMessage('Livestream', e.message || 'Kunne ikke nå serveren — prøv igen');
        return;
    } finally {
        _livestreamIgang = false;
    }
    opdaterLivestreamKnap();
    showMessage(over ? 'Livestream stoppet' : 'Livestream startet', over
        ? 'Denne kamp sendes ikke, og det sendte slettes på YouTube.' + (turnering ? '' : ' Den næste delkamp på banen sendes igen af sig selv.')
        : `Kampen sendes igen og stopper ${livestreamStopTekst(livestream)}.`);
}

function swapPlayers(team) {
    // Double, før kampen eller mellem sæt (regler: TaellerRegler.bytPladser)
    if (!TaellerRegler.bytPladser(gameState, team).ok) return;
    updateDisplay();
    saveGameState();
}

// Dobbelttryk-værn: to point på SAMME spiller inden for 250 ms er næsten altid
// et utilsigtet dobbelttryk (touch+click eller fed finger) — ægte point kan ikke
// falde så hurtigt. Vagten er pr. spiller, så hurtig 1→2-veksling stadig tæller.
let _lastPointTime = 0;
let _lastPointPlayer = null;

function addPoint(player) {
    if (skadeIGang()) return;   // først "Spil videre"
    const now = Date.now();
    if (player === _lastPointPlayer && (now - _lastPointTime) < 250) {
        return;
    }

    // Reglerne (serv, pause, sideskift, sæt og kamp) ligger i TaellerRegler —
    // her vises det, der skete. Et afvist tryk (afgjort kamp, sætpausen, ingen
    // server) skal dobbelttryk-værnet ikke huske
    const { ok, haendelser, vinder } = TaellerRegler.point(gameState, player, now);
    if (!ok) return;
    _lastPointTime = now;
    _lastPointPlayer = player;

    if (haendelser.includes('start')) {
        gameState._sendStartNow = true; // serveren stempler starttiden med sit eget ur
        anchorTimer(0);
        document.getElementById('holdkampPanel').style.display = 'none';
        startTimer();
    }

    // Pausen ved 11 (8): reglerne har sat den, her tælles den ned
    if (haendelser.includes('pause')) {
        startRestBreak(TaellerRegler.PAUSE_11.sek, TaellerRegler.PAUSE_11.titel);
    }

    // Sideskift ved 11 (8) i det afgørende sæt. Gemmes straks — ellers kan
    // sync-loopet nå at rulle det tilbage
    if (haendelser.includes('sideskift')) {
        performSave();
        showMessage('Skift Sider!', `Point har nået ${TaellerRegler.midtpunkt(gameState)} i afgørende sæt. Spillere har skiftet side!`);
    }

    if (haendelser.includes('kamp')) kampVundet(vinder);
    else if (haendelser.includes('saet')) saetVundet();

    updateDisplay();
    flashPointFeedback(player);
    saveGameState();
}

// Visuel + haptisk feedback når et point gives (punkt 2).
// player1 = venstre side, player2 = højre side (se switchSides, der bytter selve data'en).
function flashPointFeedback(player) {
    // Haptisk feedback på touch-enheder (tablet/telefon). Ignoreres lydløst på desktop.
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(35); } catch (e) {}
    }

    // Respektér brugere der har slået bevægelse fra
    const reduceMotion = typeof window !== 'undefined' && window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    // Puls på score-tallet for den side der scorede
    const scoreEl = document.getElementById(player === 1 ? 'player1PointScore' : 'player2PointScore');
    if (scoreEl) {
        scoreEl.classList.remove('score-pulse');
        void scoreEl.offsetWidth; // tving reflow så animationen kan starte forfra ved hurtige tap
        scoreEl.classList.add('score-pulse');
    }

    // Kort lysglimt på den scorende banehalvdel
    const surface = document.querySelector('.court-surface');
    if (surface) {
        const flash = document.createElement('div');
        flash.className = 'court-half-flash ' + (player === 1 ? 'flash-left' : 'flash-right');
        surface.appendChild(flash);
        setTimeout(() => { flash.remove(); }, 500);
    }
}

// Opdater score-fremhævning + label ud fra boldpoint-status (punkt 3):
// 'match' | 'set' | null pr. spiller — reglerne i TaellerRegler.boldpoint
function updateBoldpointIndicator() {
    const state = TaellerRegler.boldpoint(gameState);
    const sides = [
        { key: 'player1', scoreId: 'player1PointScore', labelId: 'player1Boldpoint' },
        { key: 'player2', scoreId: 'player2PointScore', labelId: 'player2Boldpoint' }
    ];

    sides.forEach(({ key, scoreId, labelId }) => {
        const scoreEl = document.getElementById(scoreId);
        const labelEl = document.getElementById(labelId);
        const status = state[key];

        if (scoreEl) {
            scoreEl.classList.toggle('is-setpoint', status === 'set');
            scoreEl.classList.toggle('is-matchpoint', status === 'match');
        }
        if (labelEl) {
            if (status === 'match') {
                labelEl.innerHTML = '<span class="boldpoint-pill boldpoint-match">Matchbold</span>';
            } else if (status === 'set') {
                labelEl.innerHTML = '<span class="boldpoint-pill boldpoint-set">Sætbold</span>';
            } else {
                labelEl.innerHTML = '';
            }
        }
    });
}

// Kampen er vundet af side 1 eller 2, som de står nu (reglerne har sat
// matchCompleted og sluttiden; siderne byttes først, når sætpausen slutter)
function kampVundet(vinder) {
    const winnerKey = vinder === 1 ? 'player1' : 'player2';
    const loserKey = vinder === 1 ? 'player2' : 'player1';
    const winner = gameState[winnerKey];
    const loser = gameState[loserKey];
    // Frys den forløbne tid og stop interval'et — tiden ændrer sig ikke mere,
    // så det er spild at lade timeren tikke videre og skrive samme tal hvert sek.
    updateTimer();
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    const winnerNames = formatPlayerNames(winner.name, winner.name2);
    const loserNames = formatPlayerNames(loser.name, loser.name2);
    // Fang FOR saveMatchResult, fordi den synkront nuller de globale assigned-vars.
    const isReportedMatch = !!(assignedHoldkampGameId || assignedTournamentMatchId);
    // "Fortryd sidste point" i 7 sek. efter matchbolden: kampens binding skal
    // kunne sættes tilbage, så det nye resultat meldes ind på samme kamp
    _fortrydBinding = {
        gameId: assignedHoldkampGameId, teamMatch: activeTeamMatch,
        matchId: assignedTournamentMatchId, tournament: activeTournament
    };
    _kampSlutInfo = kampSlutInfo();
    _kampSlutRapporteret = isReportedMatch;

    // Gem øjeblikkeligt (afbryd debounced timer) så oversigt ser matchCompleted=true
    // inden brugeren evt. klikker "Ny Kamp" og nulstiller tilstanden.
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    const kampGemt = performSave();

    // Resultatet lægges i køen med det samme og sendes, når kampslut er gemt (er
    // tællingen overtaget, må denne enhed ikke melde resultatet ind)
    saveMatchResult(winnerNames, loserNames, winner.games, loser.games, winnerKey, kampGemt)
        .catch(e => console.error('Indmelding af resultatet fejlede:', e));

    showMatchWonMessage(isReportedMatch);
}

// Et sæt er vundet, men ikke kampen: reglerne har sat sætpausen (2 min), og
// nedtællingen vises med det samme. Før kom en "Sæt Vundet!"-dialog med
// Fortsæt/Fortryd først — det samme valg som pausen selv har (Jesper
// 2026-12-02). Hvem der vandt sættet står i pausen (pauseSaetTekst). Næste sæt
// begynder, når pausen slutter (naesteSaet)
function saetVundet() {
    startRestBreak(TaellerRegler.PAUSE_SAET.sek, TaellerRegler.PAUSE_SAET.titel, naesteSaet, true);
}

// "Mikkel Hansen vinder 1. sæt 15-11" i sætpausen — tom i pausen ved 11 (8).
// Pointene står stadig på det afsluttede sæt, til næste sæt begynder
function pauseSaetTekst() {
    if (!erSaetAfgjort()) return '';
    const a = gameState.player1, b = gameState.player2;
    const v = (a.score || 0) > (b.score || 0) ? a : b;
    const t = v === a ? b : a;
    const nr = (a.games || 0) + (b.games || 0);
    return `${formatPlayerNames(v.name, v.name2)} vinder ${nr}. sæt ${v.score || 0}-${t.score || 0}`;
}

// Efter sætpausen: nyt sæt, siderne byttes (TaellerRegler.nytSaet)
function naesteSaet() {
    TaellerRegler.nytSaet(gameState);
    showDoublesPositionMessage();
    updateDisplay();
    performSave();
}

// Står scoren til et vundet sæt? En indlæst tilstand uden spilletype læses
// med banens
function erSaetAfgjort(st = gameState) {
    return TaellerRegler.erSaetAfgjort({ ...st, gameMode: st.gameMode || gameState.gameMode });
}

// To enheder på samme bane: den anden har afsluttet pausen (sprunget den over)
// og spiller videre, mens vi stadig står i pausen. Så skal vi følge med — ellers
// overskrev vores pause (eller dens afslutning) de point, den anden har talt.
// Kun når serveren tydeligt er kommet videre: samme antal vundne sæt, ingen
// pause, og enten et nyt sæt (vi står på et vundet sæt) eller flere point end vi.
function serverErVidereEfterPause(s) {
    if (!gameState.restBreakActive || !s || s.restBreakActive || !s.matchStartTime) return false;
    const saet = x => (x.player1?.games || 0) + (x.player2?.games || 0);
    const point = x => (x.player1?.score || 0) + (x.player2?.score || 0);
    if (saet(s) !== saet(gameState) || erSaetAfgjort(s)) return false;
    return erSaetAfgjort() || point(s) > point(gameState);
}

function foelgServerEfterPause(s) {
    console.warn('Pausen er afsluttet på en anden enhed — følger med');
    if (gameState.restBreakInterval) {
        clearInterval(gameState.restBreakInterval);
        gameState.restBreakInterval = null;
    }
    gameState.restBreakCallback = null;
    const overlay = document.getElementById('restBreakOverlay');
    if (overlay) overlay.style.display = 'none';
    applyLoadedState(s);
    huskKamp(false);
    updateDisplay();
}

// Siden blev genindlæst midt i en pause (fx træk-ned-for-at-opdatere). Reglernes
// pausetilstand er gemt på serveren, men nedtællingen og "hvad der sker
// bagefter" lever i tabletten — uden dette nulstillede sætpausen aldrig
// sættet: 21-15 stod, og næste point afsluttede kampen. Resten af pausen tages
// fra det gemte sekundtal (gemmes hvert 10. sekund), ikke fra starttidspunktet:
// overtages tællingen fra en anden enhed, er dens ur ikke vores.
function genoptagPause() {
    if (serMed || !gameState.restBreakActive || gameState.restBreakInterval) return;
    const setVundet = erSaetAfgjort();
    const tilbage = Math.max(0, Math.min(gameState.restBreakSecondsLeft || 0, TaellerRegler.PAUSE_SAET.sek));
    const titel = gameState.restBreakTitle || (setVundet ? TaellerRegler.PAUSE_SAET : TaellerRegler.PAUSE_11).titel;
    gameState.restBreakActive = false;
    if (tilbage > 0) {
        startRestBreak(tilbage, titel, setVundet ? naesteSaet : null, true);
    } else {
        if (setVundet) naesteSaet();
        givVentendePoint();
        performSave();
    }
}

function showDoublesPositionMessage() {
    if (!gameState.isDoubles || !gameState.betweenSets) return;
    showMessage(
        'Tjek positioner',
        'Tjek at spillerne på skærmen står på de samme pladser som på den rigtige bane. Brug ⇅ til at justere hvis det ikke passer.',
        [{ text: 'OK', callback: null, style: 'primary' }]
    );
}

// "Skift side" (knappen på banen), kun før kampen eller efter den er slut:
// begge hold bytter banehalvdel
function switchSides() {
    if (!TaellerRegler.skiftSide(gameState).ok) return;
    updateDisplay();
    // Øjeblikkelig save (ingen debounce) — ellers kan sync-loopet ramme det 500ms-vindue
    // hvor serveren stadig har de gamle navne og overskrive det netop gennemførte swap
    performSave();
}

// Selve nulstillingen — kaldes baade fra "Er du sikker"-prompten i clearCourt()
// og fra den 3-sekunders hold-knap der vises efter holdkamp/turneringskamp.
// Har serveren endnu ikke fået kampens slutresultat?
const slutUsendt = () => !!gameState.matchCompleted && _usendt;

// En holdkamp-, turnerings- eller planner-bane må ikke ryddes, før serveren har
// resultatet: rydningen sætter ellers kampen tilbage til "afventer". Det samme
// på en QR-telefon, der mister sin adgang, når banen ryddes. En almindelig kamp
// er i resultatkøen og kan ryddes uden net.
async function maaRyddes() {
    for (let i = 0; i < 6 && slutUsendt(); i++) await new Promise(ok => setTimeout(ok, 500));
    if (!slutUsendt()) return true;
    return !_kampSlutRapporteret && !gameState.planner && !isMatchSessionToken();
}

async function performClearCourtNow() {
    if (!await maaRyddes()) {
        showMessage('Resultatet er ikke sendt endnu',
            'Der er ingen forbindelse til serveren lige nu.\n\nResultatet er gemt på enheden og sendes af sig selv, når nettet er tilbage. Så kan banen ryddes.',
            [{ text: 'OK', style: 'primary', callback: () => { if (gameState.matchCompleted) showMatchWonMessage(_kampSlutRapporteret); } }]);
        return;
    }
    // Kampens historik skal være sendt, før en QR-telefon mister sin adgang
    // (højst 3 sek. — den faste tablet sender den ellers bagefter)
    bekraeftResultater();
    if (_koeSender) await Promise.race([_koeSender, new Promise(ok => setTimeout(ok, 3000))]);
    releaseWakeLock(); // banen ryddes — ingen aktiv kamp at holde skærmen vågen for
    // En afgjort kamp frigives IKKE her (nr. 71): serverens "Ryd banen" (DELETE)
    // melder resultatet ind, hvis delkampen/turneringskampen stadig står som i
    // gang, og frigiver selv resten. Satte tabletten den til "afventer" først,
    // var der intet at melde ind, og resultatet var væk
    const kampAfgjort = !!gameState.matchCompleted;
    // Release holdkamp game back to pending if assigned
    if (assignedHoldkampGameId && activeTeamMatch) {
        if (!kampAfgjort) try {
            await api.updateTeamMatchGame(activeTeamMatch.id, assignedHoldkampGameId, {
                status: 'pending',
                courtNumber: null
            });
        } catch (e) {
            console.error('Failed to release holdkamp game:', e);
        }
        assignedHoldkampGameId = null;
        gameState.setsToWin = 2;
    }

    // Release tournament match back to pending if assigned
    if (assignedTournamentMatchId && activeTournament) {
        if (!kampAfgjort) try {
            await api.updateTournamentMatch(activeTournament.id, assignedTournamentMatchId, {
                status: 'pending',
                courtNumber: null
            });
        } catch (e) {
            console.error('Failed to release tournament match:', e);
        }
        assignedTournamentMatchId = null;
    }

    // Ny kamp starter altid liggende
    setStanding(false);

    // Cancel any active rest break first
    if (gameState.restBreakActive) {
        gameState.restBreakCallback = null;
        await endRestBreak();
    }

    // Banen er tom: ingen navne, ingen kamp. Rydningen huskes, til serveren har
    // svaret — også hvis siden genindlæses imens
    lager.gemRydning({ version: gameState.version });
    nulstilKamp();
    gameState.version = 0;  // Rækken slettes — næste save opretter forfra
    lager.sletKopi();
    _usendt = false;
    _genskabt = false;

    // Update display
    updateDisplay();

    // Annullér ventende gemninger — de ville genskabe rækken efter DELETE
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    if (_gemIgenTimer) { clearTimeout(_gemIgenTimer); _gemIgenTimer = null; }
    pendingSave = false;

    // Delete game state from database completely
    try {
        if (await sendRydning({ tjek: false })) {
            console.log('Court cleared successfully');
            await refreshHoldkampPanel();
        } else {
            setSyncStatus(false);   // ryddes på serveren, når den svarer
        }
    } catch (error) {
        console.error('Failed to clear court:', error);
        showMessage('Fejl', 'Kunne ikke rydde banen i databasen.');
    }

    closeSettingsMenu();

    // QR-tæller mister adgangen når banen ryddes
    if (isMatchSessionToken()) {
        showQrSessionExpired();
    }
}

function clearCourt() {
    closeSettingsMenu();
    showMessage(
        'Ryd banen',
        'Er du sikker på at du vil rydde banen? Alle data vil blive slettet.',
        [
            {
                text: 'Ja, ryd banen',
                callback: () => performClearCourtNow(),
                style: 'danger'
            },
            {
                text: 'Annuller',
                callback: () => {},
                style: 'secondary'
            }
        ]
    );
}

// Indstillingerne (turneringstilstand, standard-spilletype, antal baner) skal
// kendes, før tælleren tager beslutninger ud fra dem (nr. 73). Før blev de
// hentet én gang; fejlede kaldet (wifi-hik ved opstart), kørte tabletten resten
// af dagen uden turneringstilstand — "Ryd Banen" og "Skift til Double" var
// synlige på en officiel bane. Nu: de seneste hentede gemmes på tabletten og
// bruges straks, hvis serveren ikke svarer; uden dem ventes der som på banen.
// Der hentes igen i baggrunden, til serveren svarer.
const INDSTILLINGER_NOEGLE = 'btTaellerIndstillinger';
const HENT_INDSTILLINGER_IGEN_MS = 3000;

function gemteIndstillinger() {
    try {
        const v = JSON.parse(localStorage.getItem(INDSTILLINGER_NOEGLE) || 'null');
        return v && typeof v === 'object' ? v : null;
    } catch (e) { return null; }
}

function anvendIndstillinger(settings, { fraServeren }) {
    // Store default game mode for use when no game state exists yet
    gameState._defaultGameMode = settings.defaultGameMode || '15';

    // U9-halvbane (js/halvbaner.js): navn, nedtonet halvdel, ingen ur/double
    tabletSettings = settings;
    opdaterHalvbane();

    // Ugyldig bane — kun på serverens svar (antallet kan være sænket siden
    // sidst, eller en U9-halvbane B er blevet hel igen)
    if (fraServeren && !Halvbaner.erGyldigBane(courtId, settings)) {
        // Send til landing uden blokerende alert, og stop resten af initialiseringen
        window.location.href = 'landing.html';
        return false;
    }

    // Show/hide elements based on tournament mode settings
    isTournamentMode = settings.showResetButton === false;
    // Hide "Ryd Banen", "Skift til Double" (updateDisplay styrer den bagefter —
    // modul-variablen bruges dér) og "Skift til 15/21" i turneringstilstand.
    // Vises igen, hvis en gemt kopi sagde turnering, og serveren siger andet
    opdaterU9Knap();
    for (const id of ['clearCourtBtn', 'doublesToggle', 'gameModeToggle']) {
        const el = document.getElementById(id);
        // På en U9-halvbane spilles der single — ingen "Skift til Double"
        if (el) el.style.display = (isTournamentMode || (id === 'doublesToggle' && erHalvbane())) ? 'none' : '';
    }
    console.log('Court V3 ready, tournament mode:', isTournamentMode, fraServeren ? '' : '(gemte indstillinger)');
    return true;
}

async function initializeApp() {
    let fejlet = false;
    let brugtGemte = false;
    for (;;) {
        try {
            const settings = await api.getSettings();
            try { localStorage.setItem(INDSTILLINGER_NOEGLE, JSON.stringify(settings)); } catch (e) { /* privat tilstand */ }
            if (fejlet && !brugtGemte) hideMessage();
            const ok = anvendIndstillinger(settings, { fraServeren: true });
            if (ok && brugtGemte) updateDisplay();
            return ok;
        } catch (error) {
            console.error('Failed to load settings:', error);
            // Et afslag fra serveren ændrer sig ikke ved at vente
            const afslag = error && error.status >= 400 && error.status < 500;
            if (!brugtGemte) {
                const gemte = gemteIndstillinger();
                if (gemte || afslag) {
                    // Tæl videre på de seneste kendte indstillinger, hent de nye i baggrunden
                    brugtGemte = true;
                    if (fejlet) hideMessage();
                    const ok = anvendIndstillinger(gemte || {}, { fraServeren: false });
                    if (!afslag) setTimeout(hentIndstillingerIgen, HENT_INDSTILLINGER_IGEN_MS);
                    return ok;
                }
                if (!fejlet) {
                    fejlet = true;
                    showMessage('Henter banen …',
                        'Der er ingen forbindelse til serveren lige nu.\nBanen hentes, så snart den svarer — du behøver ikke gøre noget.', []);
                }
            }
            await new Promise(resolve => setTimeout(resolve, HENT_INDSTILLINGER_IGEN_MS));
        }
    }
}

// Baggrundshentning efter at de gemte indstillinger er taget i brug
async function hentIndstillingerIgen() {
    try {
        const settings = await api.getSettings();
        try { localStorage.setItem(INDSTILLINGER_NOEGLE, JSON.stringify(settings)); } catch (e) { /* privat tilstand */ }
        if (anvendIndstillinger(settings, { fraServeren: true })) updateDisplay();
    } catch (error) {
        if (error && error.status >= 400 && error.status < 500) return;
        setTimeout(hentIndstillingerIgen, HENT_INDSTILLINGER_IGEN_MS);
    }
}

// Banens tilstand hentes, før der kan tælles. Svarer serveren ikke (wifi-hik,
// deploy), prøves der igen, til den gør: før fortsatte tabletten på en tom
// 0-0-bane, og den næste gemning nulstillede den kamp, der var i gang.
// Knapperne får først deres funktioner bagefter (setupEventListeners), så der
// kan ikke tælles imens — beskeden siger hvorfor.
const HENT_BANE_IGEN_MS = 3000;
// Undtagen når tabletten selv har kampen i sit lager: så tælles der videre fra
// den, og serveren får det hele, når den svarer.
const VENT_PAA_SERVER_MS = 6000;
async function loadGameState() {
    const kopi = lager.hentKopi();
    let fejlet = false;
    for (;;) {
        try {
            if (lager.hentRydning() && !await sendRydning() && !kopi) throw new Error('banen er ikke ryddet endnu');
            const hentet = api.getGameState(courtId);
            tagBanenIBrug(kopi ? await Promise.race([hentet, new Promise((_, nej) =>
                setTimeout(() => nej(new Error('serveren svarer ikke')), VENT_PAA_SERVER_MS))]) : await hentet, kopi);
            if (fejlet) hideMessage();
            return;
        } catch (error) {
            console.error('Failed to load game state:', error);
            // Et afslag fra serveren (fx banen findes ikke) ændrer sig ikke ved at vente
            if (error && error.status >= 400 && error.status < 500) return;
            if (kopi) {
                genskabKamp(kopi, null);
                setSyncStatus(false);
                return;
            }
            if (!fejlet) {
                fejlet = true;
                showMessage('Henter banen …',
                    'Der er ingen forbindelse til serveren lige nu.\nStillingen hentes, så snart den svarer — du behøver ikke gøre noget.', []);
            }
            await new Promise(resolve => setTimeout(resolve, HENT_BANE_IGEN_MS));
        }
    }
}

// Én måde at begynde en kamp på: reglernes nyKamp giver hele kamptilstanden
// (point, sæt, serv, pladser, pause, fortryd), og tabletten lægger kun det
// oveni, som ikke er kamp — det indtastede resultat og timeren. Spilletype og
// single/double er banens og beholdes, medmindre andet gives (en U9-halvbane er
// altid single). version og
// planner-blokken rører den ikke: dem bestemmer den, der kalder.
function nulstilKamp({ navne, isDoubles = gameState.isDoubles && !erHalvbane(), gameMode = gameState.gameMode } = {}) {
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    // setsToWin bliver 2 — en bundet golden set-delkamp sætter det igen via holdkamp-synken
    Object.assign(gameState, TaellerRegler.nyKamp({ navne, isDoubles, gameMode }));
    gameState.resultOutcome = null;
    gameState.resultWinner = null;
    gameState.dommer = null;            // dommertilstand gælder kun den ene kamp
    gameState._dommerValg = undefined;
}

// Overtag banens tilstand fra serveren (GET, eller svaret på et indtastet resultat)
function applyLoadedState(loaded) {
    gameState.player1 = loaded.player1;
    gameState.player2 = loaded.player2;
    gameState.timerSeconds = loaded.timerSeconds;
    gameState.currentCourt = courtId;
    gameState.isActive = loaded.isActive;
    gameState.isDoubles = loaded.isDoubles || false;
    gameState.gameMode = loaded.gameMode || gameState._defaultGameMode || '15';
    gameState.decidingGameSwitched = loaded.decidingGameSwitched || false;

    // Convert timestamps from string/ISO format to numbers
    gameState.matchStartTime = loaded.matchStartTime ? (typeof loaded.matchStartTime === 'number' ? loaded.matchStartTime : new Date(loaded.matchStartTime).getTime()) : null;
    syncTimerAnchor(loaded);
    gameState.matchEndTime = loaded.matchEndTime ? (typeof loaded.matchEndTime === 'number' ? loaded.matchEndTime : new Date(loaded.matchEndTime).getTime()) : null;

    gameState.setScoresHistory = loaded.setScoresHistory || [];
    gameState.matchCompleted = loaded.matchCompleted || false;
    gameState.resultOutcome = loaded.resultOutcome || null;
    gameState.resultWinner = loaded.resultWinner || null;
    // Svaret på et indtastet resultat har ingen planner-blok — behold den vi har
    if ('planner' in loaded) gameState.planner = loaded.planner || null;
    gameState.restBreakActive = loaded.restBreakActive || false;
    gameState.restBreakSecondsLeft = loaded.restBreakSecondsLeft || 0;
    gameState.restBreakTitle = loaded.restBreakTitle || '';
    gameState.restBreakTaken = loaded.restBreakTaken || false;
    // Serverens restBreakStartedAt er serverens ur; tabletten regner med sit
    // eget (_restBreakSecondsRemaining), så starten flyttes over på tablettens
    // ur ud fra de sekunder, serveren siger er tilbage (nr. 30)
    gameState.restBreakStartedAt = loaded.restBreakActive
        ? Date.now() - Math.max(0, (loaded.restBreakDuration || 60) - (loaded.restBreakSecondsLeft || 0)) * 1000
        : null;
    gameState.restBreakDuration = loaded.restBreakDuration || 60;
    gameState.sidesManuallySwitched = loaded.sidesManuallySwitched || false;
    gameState.sidesSwapped = !!loaded.sidesSwapped;
    // Golden set gemmes på serveren (nr. 30): en genindlæst tablet tæller ét sæt
    // med det samme — før først, når holdkamp-synken nåede at binde delkampen
    gameState.setsToWin = loaded.setsToWin === 1 ? 1 : 2;

    // Load serving state
    gameState.servingPlayer = loaded.servingPlayer || null;
    gameState.initialServer = loaded.initialServer || null;
    gameState.servingTeam = loaded.servingTeam || null;
    gameState.servingPlayerOnTeam = loaded.servingPlayerOnTeam || null;
    gameState.team1RightCourt = loaded.team1RightCourt || 1;
    gameState.team2RightCourt = loaded.team2RightCourt || 1;
    gameState.betweenSets = loaded.betweenSets || false;

    // Ensure name2 exists for backwards compatibility
    if (!gameState.player1.name2) gameState.player1.name2 = 'Makker 1';
    if (!gameState.player2.name2) gameState.player2.name2 = 'Makker 2';

    // Version til optimistic concurrency — medsendes ved næste save
    gameState.version = loaded.version || 0;

    // Clear history when loading from database (can't undo server-side state)
    gameState.history = [];
    // Fra tablettens egen kopi, ellers kun antallet: serveren har de tidligere point
    gameState.pointLog = loaded.pointLog || TaellerRegler.nyPointLog(gameState);
    // Serveren svarer aldrig med dommerens noter: dem, tabletten har, passes til stillingen
    if ('dommer' in loaded) gameState.dommer = loaded.dommer;
    TaellerRegler.afkortDommer(gameState);
    _usendt = false;
}

// Returns true if any player name differs from the default placeholder names
function hasCustomPlayerNames() {
    return gameState.player1.name !== 'Spiller 1' ||
           gameState.player1.name2 !== 'Makker 1' ||
           gameState.player2.name !== 'Spiller 2' ||
           gameState.player2.name2 !== 'Makker 2';
}

// Update display with current game state
function updateDisplay() {
    updateGameModeButton();
    // Update player names on court (for doubles only - singles names are set by updatePlayerNamePositions)
    if (gameState.isDoubles) {
        document.getElementById('player1Name1Display').textContent = gameState.player1.name;
        document.getElementById('player1Name2Display').textContent = gameState.player1.name2;
        document.getElementById('player2Name1Display').textContent = gameState.player2.name;
        document.getElementById('player2Name2Display').textContent = gameState.player2.name2;
    }

    // Update scores
    document.getElementById('player1PointScore').textContent = gameState.player1.score;
    document.getElementById('player2PointScore').textContent = gameState.player2.score;
    document.getElementById('player1SetScore').textContent = gameState.player1.games;
    document.getElementById('player2SetScore').textContent = gameState.player2.games;

    // Boldpoint-indikator (punkt 3)
    updateBoldpointIndicator();

    // Fortryd vises kun, når der er noget at fortryde — på en tom bane eller
    // efter en genindlæsning (historikken er tom) førte den kun til
    // "ingen handlinger"
    const kanFortryde = TaellerRegler.kanFortryde(gameState);
    document.getElementById('undoBtn').style.display = kanFortryde ? '' : 'none';
    document.getElementById('undoInRestBreak').style.display = kanFortryde ? '' : 'none';

    // Update doubles toggle button text
    const doublesBtn = document.getElementById('doublesToggle');
    if (doublesBtn) {
        doublesBtn.textContent = gameState.isDoubles ? 'Skift til single' : 'Skift til double';
    }

    // Show/hide serve selection buttons
    const servBtn1 = document.getElementById('startServPlayer1');
    const servBtn2 = document.getElementById('startServPlayer2');
    const addBtn1 = document.getElementById('addPointPlayer1');
    const addBtn2 = document.getElementById('addPointPlayer2');

    const serverSelected = gameState.isDoubles ? gameState.servingTeam : gameState.servingPlayer;

    if (!serverSelected && !gameState.matchStartTime) {
        // Before server is selected: show serve buttons, disable +1 buttons
        servBtn1.classList.remove('hidden');
        servBtn2.classList.remove('hidden');
        addBtn1.disabled = true;
        addBtn2.disabled = true;
    } else {
        // After server is selected: hide serve buttons
        servBtn1.classList.add('hidden');
        servBtn2.classList.add('hidden');
        // +1 låses når kampen er afgjort — ingen ekstra point efter 2 vundne sæt.
        // "Fortryd" og "Ryd bane" virker stadig.
        addBtn1.disabled = gameState.matchCompleted;
        addBtn2.disabled = gameState.matchCompleted;
    }

    // Update serve indicator
    updateServeIndicator();

    // Update player name positions based on serve
    updatePlayerNamePositions();
    opdaterDommer();
    fitPlayerNames();

    // Show/hide swap players buttons (in doubles: before match starts OR between sets)
    const swapBtn1 = document.getElementById('swapPlayer1Btn');
    const swapBtn2 = document.getElementById('swapPlayer2Btn');
    if (gameState.isDoubles && (!gameState.matchStartTime || gameState.betweenSets)) {
        swapBtn1.style.display = 'flex';
        swapBtn2.style.display = 'flex';
    } else {
        swapBtn1.style.display = 'none';
        swapBtn2.style.display = 'none';
    }

    // Hide switch-sides and doubles toggle during active match
    const matchActive = gameState.matchStartTime && !gameState.matchEndTime;
    const switchSidesCourtBtn = document.getElementById('switchSidesCourtBtn');
    if (switchSidesCourtBtn) {
        switchSidesCourtBtn.style.display = matchActive ? 'none' : 'flex';
    }
    if (doublesBtn) {
        // U9-halvbane: single — ingen "Skift til double"
        doublesBtn.style.display = (matchActive || isTournamentMode || erHalvbane()) ? 'none' : 'block';
    }

    // Show/hide start button and timer
    const startBtn = document.getElementById('startMatchBtn');
    const timerDisplay = document.getElementById('timerDisplay');

    // Disable start button if no server selected
    startBtn.disabled = !gameState.servingPlayer;

    const courtNameEl = document.getElementById('courtNameDisplay');

    if (gameState.matchStartTime && !gameState.matchEndTime) {
        startBtn.style.display = 'none';
        timerDisplay.style.display = 'block';
        if (courtNameEl) courtNameEl.style.display = 'none';
        updateTimer();
    } else if (!gameState.matchStartTime) {
        startBtn.style.display = 'block';
        timerDisplay.style.display = 'none';
        if (courtNameEl) courtNameEl.style.display = 'block';
    } else {
        startBtn.style.display = 'none';
        timerDisplay.style.display = 'block';
        if (courtNameEl) courtNameEl.style.display = 'none';
    }

    updateResultButtons();
    updateScoreLogos();
}

// ── Klublogoer ved scoren ──
// Samme opslag som oversigten: spiller-override (player_logos) vinder, ellers
// spillerens klub (player-clubs) -> centralt logo. Hentes ved start og igen
// ved et 'logos'-config-event.
let _courtLogos = [];
let _courtPlayerLogos = [];
let _courtClubByName = {};
const _renderedLogoKeys = { 1: null, 2: null };

async function refreshCourtLogos() {
    if (!window.LogoMatch) return;
    try { _courtLogos = await api.getPublicLogos() || []; } catch (e) { _courtLogos = []; }
    try {
        _courtPlayerLogos = await api.getPlayerLogos() || [];
        const clubs = await api.getPlayerClubs() || [];
        _courtClubByName = {};
        clubs.forEach(c => { if (c && c.name) _courtClubByName[LogoMatch.normalizeName(c.name)] = c.club; });
    } catch (e) {
        _courtPlayerLogos = [];
        _courtClubByName = {};
    }
    updateScoreLogos();
}

// Logoer for én side: single = spilleren, double = begge — kun ét hvis samme klub
function sideLogos(player) {
    if (!window.LogoMatch) return [];
    const names = gameState.isDoubles ? [player.name, player.name2] : [player.name];
    const placeholders = ['Spiller 1', 'Spiller 2', 'Makker 1', 'Makker 2'];
    const logos = [];
    names.forEach(name => {
        if (!name || placeholders.includes(name)) return;
        const logo = LogoMatch.resolvePlayerLogo(name, {
            playerLogos: _courtPlayerLogos, clubByName: _courtClubByName, logos: _courtLogos
        }) || holdkampTeamLogo(name);
        if (logo && !logos.some(l => l.id === logo.id)) logos.push(logo);
    });
    return logos;
}

// Reserve i holdkampe: spillere uden kendt klub får deres holds logo. Holdet
// findes via spillerens navn i delkampene, så det også passer efter "Skift side".
function holdkampTeamLogo(name) {
    const teamMatches = [activeTeamMatch, ...holdkampMatches].filter(Boolean);
    for (const tm of teamMatches) {
        const games = tm.games || (tm.game ? [tm.game] : []);
        for (const g of games) {
            if (g.team1_player1 === name || g.team1_player2 === name) return LogoMatch.resolveTeamLogo(tm, 1, _courtLogos);
            if (g.team2_player1 === name || g.team2_player2 === name) return LogoMatch.resolveTeamLogo(tm, 2, _courtLogos);
        }
    }
    return null;
}

function updateScoreLogos() {
    let changed = false;
    [1, 2].forEach(n => {
        const logos = sideLogos(gameState['player' + n]);
        const key = logos.map(l => l.id).join(',');
        if (key === _renderedLogoKeys[n]) return;
        _renderedLogoKeys[n] = key;
        changed = true;
        const el = document.getElementById('player' + n + 'Logos');
        if (!el) return;
        el.innerHTML = '';
        logos.forEach(logo => {
            const img = document.createElement('img');
            img.className = 'score-logo';
            img.alt = '';
            img.src = logo.url;
            img.onerror = () => img.remove();
            el.appendChild(img);
        });
    });
    if (changed) positionScoreLogos();
}

// Logoets midte en tredjedel af vejen fra sæt-tekstens kant mod point-tallets
// midte. offset* er layout-mål (upåvirket af transform), så det virker også
// når teksten er drejet i stående visning.
function positionScoreLogos() {
    const container = document.querySelector('.scores-container');
    const setSection = document.querySelector('.set-score-section');
    if (!container || !setSection) return;
    // Afstand fra .scores-container — summeret op gennem offsetParent, fordi en
    // drejet blok (stående visning) selv bliver offsetParent for sit indhold
    const within = (el, prop) => {
        let v = 0;
        for (let e = el; e && e !== container; e = e.offsetParent) v += e[prop];
        return v;
    };
    // Sæt-teksternes ydre kanter ("Sæt vundet" er skjult i stående visning)
    let setLeft = Infinity, setRight = -Infinity;
    setSection.querySelectorAll('.set-label, .set-score').forEach(p => {
        if (!p.offsetWidth) return;
        const left = within(p, 'offsetLeft');
        setLeft = Math.min(setLeft, left);
        setRight = Math.max(setRight, left + p.offsetWidth);
    });
    if (!isFinite(setLeft)) return;
    [1, 2].forEach(n => {
        const el = document.getElementById('player' + n + 'Logos');
        const point = document.getElementById('player' + n + 'PointScore');
        if (!el || !point) return;
        const section = point.parentElement;
        const pointCenter = within(section, 'offsetLeft') + section.offsetWidth / 2;
        // Stående: den drejede blok står om sin egen midte
        const pointMiddleY = document.documentElement.classList.contains('cv-standing')
            ? within(section, 'offsetTop') + section.offsetHeight / 2
            : within(point, 'offsetTop') + point.offsetHeight / 2;
        const setEdge = n === 1 ? setLeft : setRight;
        el.style.left = (setEdge + (pointCenter - setEdge) / 3) + 'px';
        el.style.top = pointMiddleY + 'px';
    });
}

// Stillingen er det vigtigste på skærmen: pointtallene får den højde, der ellers ville
// stå tom under knapperne. Banens størrelse er givet af bredden, så tallene fylder kun
// det, der er tilovers — er der ingen plads (telefon), står stylesheetets størrelse.
// clientHeight/offsetHeight er layout-mål og virker også, når siden er drejet på højkant.
const POINT_MAKS = 3;            // højst så mange gange stylesheetets størrelse
function fitPointScore() {
    const rod = document.documentElement;
    const point = document.getElementById('player1PointScore');
    const top = document.querySelector('.score-display-top');
    const ramme = document.querySelector('.container');
    if (!point || !top || !ramme) return;
    rod.style.removeProperty('--cv-point-fs');
    rod.style.removeProperty('--cv-setscore-fs');
    rod.classList.remove('cv-store-point');
    if (rod.classList.contains('cv-standing') || !point.offsetHeight) return;
    const krop = getComputedStyle(document.body);
    const hoejde = matchMedia('(orientation: portrait)').matches ? window.innerWidth : window.innerHeight;
    let brugt = parseFloat(krop.paddingTop) + parseFloat(krop.paddingBottom);
    for (const e of ramme.children) {
        const s = getComputedStyle(e);
        if (s.position === 'fixed' || s.position === 'absolute' || !e.offsetHeight) continue;
        brugt += e.offsetHeight + parseFloat(s.marginTop) + parseFloat(s.marginBottom);
    }
    const basis = parseFloat(getComputedStyle(point).fontSize);
    const linje = point.offsetHeight / basis;
    const plads = basis + (hoejde - brugt - 8) / linje;
    const px = Math.floor(Math.min(plads, basis * POINT_MAKS, point.parentElement.offsetWidth * 0.62));
    if (!(px > basis * 1.1)) return;
    const saet = document.getElementById('player1SetScore');
    const saetBasis = saet ? parseFloat(getComputedStyle(saet).fontSize) : 0;
    rod.style.setProperty('--cv-point-fs', px + 'px');
    if (saetBasis) rod.style.setProperty('--cv-setscore-fs', Math.round(Math.max(saetBasis, px * 0.42)) + 'px');
    rod.classList.add('cv-store-point');
}
function tilpasStoerrelser() { fitPlayerNames(); fitPointScore(); positionScoreLogos(); }

window.addEventListener('resize', tilpasStoerrelser);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(tilpasStoerrelser);
// Holdkamp-panelet under knapperne kommer og går — så er der mindre plads til tallene
if (window.ResizeObserver) {
    const se = new ResizeObserver(() => { fitPointScore(); positionScoreLogos(); });
    document.querySelectorAll('#holdkampPanel, .control-buttons-bottom, .court-middle-row').forEach((e) => se.observe(e));
}

// Select which team serves first
async function selectServer(team) {
    // Kun før kampen (TaellerRegler.vaelgServer): i double server den, der står
    // i højre side. Banen bliver aktiv, så TV'et viser den straks
    if (!TaellerRegler.vaelgServer(gameState, team).ok) return;
    updateDisplay();
    // Save immediately without debounce so TV sees the change right away
    await performSave();
}

// Get serving side based on server's score
function getServingSide() {
    if (gameState.isDoubles) {
        // In doubles: based on serving TEAM's score
        if (!gameState.servingTeam) return null;
        const teamScore = gameState.servingTeam === 1 ? gameState.player1.score : gameState.player2.score;
        return teamScore % 2 === 0 ? 'right' : 'left';
    } else {
        // In singles: based on serving player's score
        if (!gameState.servingPlayer) return null;
        const serverScore = gameState.servingPlayer === 1 ? gameState.player1.score : gameState.player2.score;
        return serverScore % 2 === 0 ? 'right' : 'left';
    }
}

// Update serve indicator visual on court
function updateServeIndicator() {
    // Remove any existing serve indicator
    const existingIndicator = document.querySelector('.serve-indicator');
    if (existingIndicator) {
        existingIndicator.remove();
    }

    // Check if server is selected
    const serverSelected = gameState.isDoubles ? gameState.servingTeam : gameState.servingPlayer;
    if (!serverSelected) return;

    const servingSide = getServingSide();
    if (!servingSide) return;

    // Create serve indicator element
    const indicator = document.createElement('div');
    indicator.className = 'serve-indicator';

    // Determine which side of court is serving
    const servingTeamSide = gameState.isDoubles ? gameState.servingTeam : gameState.servingPlayer;

    // Position based on serving team/player and serving side
    if (servingTeamSide === 1) {
        // Left side of court (opposite of right side)
        // Even score (right court) = bottom field, Odd score (left court) = top field
        if (servingSide === 'right') {
            indicator.classList.add('serve-left-bottom');
        } else {
            indicator.classList.add('serve-left-top');
        }
    } else {
        // Right side of court
        // Even score (right court) = top field, Odd score (left court) = bottom field
        if (servingSide === 'right') {
            indicator.classList.add('serve-right-top');
        } else {
            indicator.classList.add('serve-right-bottom');
        }
    }

    // Add to court surface
    document.querySelector('.court-surface').appendChild(indicator);
}

// Update player name positions based on serving position
function updatePlayerNamePositions() {
    // Get all name display elements
    const leftTop = document.getElementById('player1Name1Display');
    const leftBottom = document.getElementById('player1Name2Display');
    const rightTop = document.getElementById('player2Name1Display');
    const rightBottom = document.getElementById('player2Name2Display');

    // Helper function to safely update text content (don't update if being edited)
    function safeSetText(element, text) {
        if (element.contentEditable !== 'true') {
            element.dataset.fullName = text;
            element.textContent = text;
        }
    }

    if (gameState.isDoubles) {
        // === DOUBLES MODE ===
        // Position players based on who is in right court for each team
        // Team 1 (left side of court)
        if (gameState.team1RightCourt === 1) {
            // Main player in right court = bottom position (because right court is bottom for left side)
            safeSetText(leftTop, gameState.player1.name2);      // Partner in left court (top)
            safeSetText(leftBottom, gameState.player1.name);    // Main in right court (bottom)
        } else {
            // Partner in right court = bottom position
            safeSetText(leftTop, gameState.player1.name);       // Main in left court (top)
            safeSetText(leftBottom, gameState.player1.name2);   // Partner in right court (bottom)
        }

        // Team 2 (right side of court)
        if (gameState.team2RightCourt === 1) {
            // Main player in right court = top position (because right court is top for right side)
            safeSetText(rightTop, gameState.player2.name);      // Main in right court (top)
            safeSetText(rightBottom, gameState.player2.name2);  // Partner in left court (bottom)
        } else {
            // Partner in right court = top position
            safeSetText(rightTop, gameState.player2.name2);     // Partner in right court (top)
            safeSetText(rightBottom, gameState.player2.name);   // Main in left court (bottom)
        }
    } else {
        // === SINGLES MODE ===
        if (!gameState.servingPlayer) {
            // Before server selected
            safeSetText(leftTop, '');
            safeSetText(leftBottom, gameState.player1.name);
            safeSetText(rightTop, gameState.player2.name);
            safeSetText(rightBottom, '');
            return;
        }

        const servingSide = getServingSide();
        if (!servingSide) return;

        if (gameState.servingPlayer === 1) {
            // Player 1 (left) is serving
            if (servingSide === 'right') {
                // Player 1 bottom-left, Player 2 top-right (diagonal)
                safeSetText(leftTop, '');
                safeSetText(leftBottom, gameState.player1.name);
                safeSetText(rightTop, gameState.player2.name);
                safeSetText(rightBottom, '');
            } else {
                // Player 1 top-left, Player 2 bottom-right (diagonal)
                safeSetText(leftTop, gameState.player1.name);
                safeSetText(leftBottom, '');
                safeSetText(rightTop, '');
                safeSetText(rightBottom, gameState.player2.name);
            }
        } else {
            // Player 2 (right) is serving
            if (servingSide === 'right') {
                // Player 2 top-right, Player 1 bottom-left (diagonal)
                safeSetText(leftTop, '');
                safeSetText(leftBottom, gameState.player1.name);
                safeSetText(rightTop, gameState.player2.name);
                safeSetText(rightBottom, '');
            } else {
                // Player 2 bottom-right, Player 1 top-left (diagonal)
                safeSetText(leftTop, gameState.player1.name);
                safeSetText(leftBottom, '');
                safeSetText(rightTop, '');
                safeSetText(rightBottom, gameState.player2.name);
            }
        }
    }
}

// Stående visning: navne der ikke kan være i deres felt vises kun med fornavn.
// Det fulde navn ligger i data-full-name (sat af updatePlayerNamePositions), så
// gameState og redigering altid bruger hele navnet.
function fitPlayerNames() {
    const standing = document.documentElement.classList.contains('cv-standing');
    ['player1Name1Display', 'player1Name2Display', 'player2Name1Display', 'player2Name2Display'].forEach(id => {
        const el = document.getElementById(id);
        if (!el || el.contentEditable === 'true') return;
        const full = el.dataset.fullName;
        if (full === undefined) return;
        el.textContent = full;
        if (!standing || !full) return;
        const box = el.parentElement;
        const tooBig = Math.max(el.offsetWidth, el.scrollWidth) > box.clientWidth + 1 ||
                       Math.max(el.offsetHeight, el.scrollHeight) > box.clientHeight + 1;
        // Lodret tekst: offsetWidth er linjerne stablet. Mål én linje for at
        // tælle dem — mere end to linjer er for trangt til at læse ved banen.
        const fullWidth = el.offsetWidth;
        el.textContent = 'X';
        const oneLine = el.offsetWidth;
        el.textContent = full;
        const cs = getComputedStyle(el);
        const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const lines = Math.round((fullWidth - pad) / Math.max(1, oneLine - pad));
        if (tooBig || lines > 2) el.textContent = full.split(/\s+/)[0];
    });
}

// Undo last action
async function undoLastAction() {
    if (skadeIGang() || roedtVenter()) return;
    // TaellerRegler.fortryd: kun serveren valgt → valget fortrydes, ellers
    // tilbage til før seneste point (højst 20)
    const varPause = gameState.restBreakActive;
    const varAfgjort = gameState.matchCompleted;
    const { ok, haendelser } = TaellerRegler.fortryd(gameState);
    if (!ok) {
        // Er kampen afgjort, fører OK tilbage til kampslut-dialogen — ellers
        // lukkede den dialogen og efterlod en død tavle (nr. 67), som i
        // visAdvarselOgKampSlut
        showMessage('Fortryd', 'Der er ingen handlinger at fortryde.', [{
            text: 'OK',
            callback: () => { if (gameState.matchCompleted) showMatchWonMessage(_kampSlutRapporteret); },
            style: 'primary'
        }]);
        return;
    }

    // Matchbolden er fortrudt: resultatet skal ikke sendes. Er det på vej netop
    // nu, ventes der, så det ikke lander, efter at serveren har genåbnet kampen
    if (varAfgjort && _kampSlutPost) {
        lager.sletPost(_kampSlutPost);
        _kampSlutPost = null;
        huskKamp();
        if (_koeSender) await _koeSender;
    }

    if (haendelser.includes('server-fortrudt')) {
        if (gameState.timerInterval) {
            clearInterval(gameState.timerInterval);
            gameState.timerInterval = null;
        }
        updateDisplay();
        await performSave();  // Save immediately so TV sees the change
        return;
    }

    // Blev sætbolden fortrudt under sætpausen, er pausen annulleret — stop
    // nedtællingen uden at næste sæt begynder
    if (varPause) {
        gameState.restBreakCallback = null;
        await endRestBreak();
    }

    // Kampen kører igen — genstart uret hvis det var stoppet ved kampafslutning
    if (gameState.matchStartTime && !gameState.matchEndTime && !gameState.timerInterval) {
        startTimer();
    }

    // Fortrydes det match-afgørende point, genåbnes kampen — showMatchWonMessage
    // frigav wake lock'en, så genanskaf den hvis kampen kører igen.
    if (matchIsLive() && !_wakeLock) acquireWakeLock();

    updateDisplay();
    saveGameState();
}

async function startMatch() {
    if (!gameState.servingPlayer) {
        showMessage('Vælg Server', 'Du skal vælge hvem der server først før kampen kan startes.', [
            { text: 'OK', style: 'primary' }
        ]);
        return;
    }

    if (!TaellerRegler.startKamp(gameState, Date.now()).ok) return;   // allerede i gang
    gameState._sendStartNow = true; // serveren stempler starttiden med sit eget ur
    anchorTimer(0);
    document.getElementById('holdkampPanel').style.display = 'none';
    updateDisplay();
    startTimer();
    acquireWakeLock(); // hold skærmen tændt mens kampen spilles
    await performSave(); // Save immediately without debouncing
    console.log('Match started');
}

function startTimer() {
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
    }

    gameState.timerInterval = setInterval(() => {
        updateTimer();
    }, 1000);
}

/* ── Kamp-timer: server-forankret og monotonisk ──
   Den forløbne tid ankres i serverens elapsedSeconds (samme ur som
   starttiden i databasen) og tælles lokalt videre med performance.now(),
   som er monotonisk — den kan ikke hoppe, selv hvis maskinens vægur
   justeres. Re-ankres kun ved drift > 2 sek. så visningen ikke flimrer
   ±1 sek. ved hver dataopdatering. */
let _timerAnchor = null;   // { base: sekunder, at: performance.now() }
let _timerFrozen = null;   // fastfrosset visning mens matchEndTime er sat

function anchorTimer(baseSeconds) {
    _timerAnchor = { base: baseSeconds, at: performance.now() };
    _timerFrozen = null;
}

function anchoredElapsed() {
    if (!_timerAnchor) return null;
    return Math.max(0, Math.floor(_timerAnchor.base + (performance.now() - _timerAnchor.at) / 1000));
}

// Kaldes fra loadGameState med serverens tilstand
function syncTimerAnchor(loaded) {
    if (!loaded.matchStartTime) {
        _timerAnchor = null;
        _timerFrozen = null;
        return;
    }
    if (typeof loaded.elapsedSeconds !== 'number') return; // ældre backend — behold lokal
    const local = anchoredElapsed();
    if (local === null || Math.abs(local - loaded.elapsedSeconds) > 2) {
        anchorTimer(loaded.elapsedSeconds);
    }
}

function updateTimer() {
    if (!gameState.matchStartTime) return;

    // Fallback hvis der endnu ikke er et anker (fx side genindlæst mod ældre backend)
    let elapsed;
    if (_timerAnchor) {
        if (gameState.matchEndTime) {
            if (_timerFrozen === null) _timerFrozen = anchoredElapsed();
            elapsed = _timerFrozen;
        } else {
            _timerFrozen = null;
            elapsed = anchoredElapsed();
        }
    } else {
        const now = gameState.matchEndTime || Date.now();
        elapsed = Math.max(0, Math.floor((now - gameState.matchStartTime) / 1000));
    }

    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;

    const timerDisplay = document.getElementById('timerDisplay');
    if (timerDisplay) {
        timerDisplay.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
}

// Leading-edge throttle: foerste tryk gemmes MED DET SAMME, efterfoelgende
// tryk indenfor vinduet samles til een gemning. Tidligere var det en trailing
// debounce paa 500ms der blev nulstillet ved hvert tryk — saa ventede TV'et
// altid mindst 0,5s (og laengere ved hurtige tryk) foer point-trykket blev sendt.
const SAVE_THROTTLE_MS = 150;
let lastSaveStartedAt = 0;

function saveGameState() {
    if (serMed) return; // en anden enhed tæller
    huskKamp();         // i lageret, før der sendes noget
    // Mark that we have a pending save
    pendingSave = true;

    // En gemning er allerede planlagt — den tager denne aendring med
    if (saveTimeout) {
        return;
    }

    const sinceLastSave = Date.now() - lastSaveStartedAt;
    const wait = Math.max(0, SAVE_THROTTLE_MS - sinceLastSave);

    saveTimeout = setTimeout(async () => {
        saveTimeout = null;
        if (pendingSave && !isSaving) {
            await performSave();
        }
    }, wait);
}

// Perform the actual API save
// Byg det fulde save-payload fra gameState. Deles af performSave og
// pagehide-flushen, så flushen ikke sender en delmængde (backend merger
// per-felt, så manglende felter ville efterlade en inkonsistent tilstand —
// fx forkert servende makker/side for den gemte score).
function buildSavePayload() {
    return {
        // Kun én tæller ad gangen — serveren svarer 423, hvis en anden tæller
        taellerId: TAELLER_ID,
        taellerNavn: TAELLER_NAVN,
        player1: gameState.player1,
        player2: gameState.player2,
        timerSeconds: gameState.timerSeconds,
        // Starttid: 'now' ved kampstart (serveren stempler med sit eget ur),
        // null ved eksplicit rydning — ellers udelades feltet helt, så
        // serverens starttid aldrig overskrives med tablettens klokkeslæt
        matchStartTime: (gameState._sendStartNow && gameState.matchStartTime) ? 'now'
                      : (gameState.matchStartTime === null ? null : undefined),
        matchEndTime: gameState.matchEndTime,
        isActive: gameState.isActive,
        isDoubles: gameState.isDoubles,
        gameMode: gameState.gameMode,
        decidingGameSwitched: gameState.decidingGameSwitched,
        setScoresHistory: gameState.setScoresHistory,
        matchCompleted: gameState.matchCompleted,
        restBreakActive: gameState.restBreakActive,
        restBreakSecondsLeft: gameState.restBreakSecondsLeft,
        restBreakTitle: gameState.restBreakTitle,
        restBreakTaken: gameState.restBreakTaken,
        restBreakStartedAt: gameState.restBreakStartedAt,
        restBreakDuration: gameState.restBreakDuration,
        sidesManuallySwitched: gameState.sidesManuallySwitched,
        sidesSwapped: !!gameState.sidesSwapped,
        setsToWin: gameState.setsToWin === 1 ? 1 : 2,
        servingPlayer: gameState.servingPlayer,
        initialServer: gameState.initialServer,
        servingTeam: gameState.servingTeam,
        servingPlayerOnTeam: gameState.servingPlayerOnTeam,
        team1RightCourt: gameState.team1RightCourt,
        team2RightCourt: gameState.team2RightCourt,
        betweenSets: gameState.betweenSets,
        pointLog: gameState.pointLog,
        dommer: gameState.dommer,   // undefined (ikke hentet endnu) sendes ikke
        // Optimistic concurrency: serveren afviser med 409 hvis en anden
        // enhed har skrevet siden vores seneste læsning — i stedet for at
        // vi stiltiende overskriver dens ændring
        expectedVersion: typeof gameState.version === 'number' ? gameState.version : 0
    };
}

async function performSave() {
    if (serMed) { pendingSave = false; return; }
    // "Fortsæt kampen?" står fremme: banen er tom på serveren, og intet gemmes,
    // før der er svaret (Fortsæt gemmer selv hele kampen)
    if (_fortsaetSpoerges) {
        if (fortsaetDialogVises()) { pendingSave = false; return; }
        // En anden meddelelse har taget dialogens plads: gem igen, og få
        // spørgsmålet frem på ny (409 → handleSaveConflict → haandterTomBane)
        _fortsaetSpoerges = false;
    }
    huskKamp();
    if (isSaving) {
        // Already saving, will retry
        pendingSave = true;
        return;
    }

    isSaving = true;
    pendingSave = false;
    if (_gemIgenTimer) { clearTimeout(_gemIgenTimer); _gemIgenTimer = null; }
    lastSaveStartedAt = Date.now();
    syncGemningBegyndt();

    try {
        // Forrige kamp er ryddet uden net: banen skal ryddes på serveren først
        if (lager.hentRydning()) {
            if (!await sendRydning()) throw new Error('banen er ikke ryddet på serveren endnu');
            gameState.version = 0;
        }
        const stateToSave = buildSavePayload();
        const aendringNr = _aendringNr;

        const result = await api.updateGameState(courtId, stateToSave);
        syncGemningFaerdig();
        if (result && typeof result.version === 'number') {
            gameState.version = result.version;
        }
        if (gameState._sendStartNow) gameState._sendStartNow = false; // starttid er nu sat af serveren
        lastOwnSaveAt = Date.now();
        setSyncStatus(true); // gemning lykkedes — skjul evt. offline-badge
        _genskabt = false;
        huskKamp(_aendringNr !== aendringNr);   // talt videre imens? Så mangler serveren stadig noget
        // Serveren har slutstillingen: nu må resultatet meldes ind
        if (stateToSave.matchCompleted) bekraeftResultater();
        console.log('Game state saved');
    } catch (error) {
        syncGemningFaerdig();
        if (error && error.status === 409) {
            // Konflikt — merge og lad finally-blokken genkøre gemningen.
            // En 409 er et svar fra serveren, ikke et forbindelsestab.
            setSyncStatus(true);
            await handleSaveConflict(error.body);
            return;
        }
        if (error && error.status === 423 && error.body) {
            // En anden enhed tæller kampen (overtog den, mens vi stod med en
            // gemning) — vores ændring droppes, og vi viser dens stilling
            setSyncStatus(true);
            pendingSave = false;
            if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
            if (!serMed) gaaTilSerMed(error.body);
            if (error.body.state) visSomSerMed(error.body.state);
            return;
        }
        if (error && error.status === 401) {
            // Adgangslinket er udløbet/afvist (kun club-mode). Genindlæs så
            // auth-guard fornyer adgangen — droppes gemningen ikke i en løkke.
            handleAuthExpired(error.body);
            return;
        }
        console.error('Failed to save game state:', error);
        setSyncStatus(false); // forbindelses-/serverfejl — vis offline-badge
        // Prøv igen om 5 sek. (ikke også pendingSave — så kørte finally et
        // genforsøg mere efter 100 ms, og løkken gik uden pause)
        if (!_gemIgenTimer) {
            _gemIgenTimer = setTimeout(() => { _gemIgenTimer = null; performSave(); }, GEM_IGEN_MS);
        }
    } finally {
        isSaving = false;

        // If another save was requested while we were saving, do it now
        if (pendingSave) {
            setTimeout(performSave, 100);
        }
    }
}

// 401 fra en skrivning (kun club-mode): adgangslinket er udløbet eller afvist.
// Genindlæs siden så auth-guard kører og fornyer/omdirigerer. Reload-guard på
// 30s forhindrer en løkke hvis tilstanden ikke retter sig ved genindlæsning.
function handleAuthExpired(body) {
    // QR-tælleren: sessionen er afsluttet (banen ryddet, tildelt en turneringskamp,
    // af admin/en tablet tildelt en delkamp, eller frigivet). En genindlæsning hjælper ikke — man skal
    // scanne QR-koden på TV'et igen.
    if (isMatchSessionToken()) {
        showQrSessionExpired();
        return;
    }
    // Adgangslinket er tilbagekaldt eller slettet i admin: sig det, og glem linket,
    // så en genindlæsning ender på klub-login i stedet for at prøve igen i ring.
    if (body && body.tokenRevoked) {
        try { sessionStorage.removeItem('deviceToken'); } catch {}
        showQrSessionExpired('Adgang Tilbagekaldt', 'Adgangslinket til denne tablet er tilbagekaldt.<br>Bed klubbens admin om et nyt link.');
        return;
    }
    const now = Date.now();
    const last = Number(sessionStorage.getItem('lastAuthReload') || 0);
    if (now - last < 30000) {
        console.warn('Adgang afvist (401) — reload-guard aktiv, venter');
        return;
    }
    sessionStorage.setItem('lastAuthReload', String(now));
    console.warn('Adgang udløbet (401) — genindlæser for at forny adgangslink');
    window.location.reload();
}

// 409-konflikt fra performSave: en anden enhed har ændret banens tilstand
// siden vores seneste læsning. conflict.state === null betyder at rækken er
// slettet — banen er nulstillet (admin: Ryd bane) — og vores gemning droppes.
// Ellers adopteres serverens version + navne og gemningen prøves igen:
// tælleren er autoritativ for point/serve under spil, admin for navne.
// navneEfterKonflikt: serverens navne lagt til rette efter tablettens sider.
// Spillerobjekterne byttes ved sideskift (reglernes skiftSider), og
// sidesSwapped følger med. Står serveren med en anden orientering end
// tabletten (tabletten har byttet side, men gemningen er ikke nået frem),
// byttes serverens navne om, før de bruges.
function navneEfterKonflikt(lokal, server) {
    if (!server || !server.player1 || !server.player2) return null;
    const byttet = !!server.sidesSwapped !== !!lokal.sidesSwapped;
    const [s1, s2] = byttet ? [server.player2, server.player1] : [server.player1, server.player2];
    return {
        player1: { name: s1.name || lokal.player1.name, name2: s1.name2 || lokal.player1.name2 },
        player2: { name: s2.name || lokal.player2.name, name2: s2.name2 || lokal.player2.name2 }
    };
}

async function handleSaveConflict(conflict) {
    if (conflict && conflict.state && serverErVidereEfterPause(conflict.state)) {
        // Ikke gem igen — vores gemning ville overskrive den andens point
        foelgServerEfterPause(conflict.state);
        return;
    }
    if (!conflict || conflict.state === null || conflict.state === undefined) {
        console.warn('Save-konflikt: banen er nulstillet af en anden enhed');
        try {
            const fresh = await api.getGameState(courtId);
            await haandterTomBane(fresh);
        } catch (e) {
            console.error('Kunne ikke hente frisk tilstand efter reset-konflikt:', e);
            gameState.version = 0;
        }
        return;
    }

    const server = conflict.state;
    // Kampen kom fra tablettens kopi efter en genindlæsning uden net. Er banen
    // brugt til noget andet imens, vinder serveren — ellers skrev en gammel kamp
    // sig oven i den nye
    if (_genskabt && !TabletLager.kopiGaelder(
        { usendt: true, startUsendt: !!gameState._sendStartNow, state: gameState },
        server, TAELLER_ID.slice(0, 8))) {
        console.warn('Banen er ændret, mens tabletten var uden net — følger serveren');
        _genskabt = false;
        gameState._sendStartNow = false;
        lager.sletKopi();
        slipUbekraeftede();
        assignedHoldkampGameId = null;
        assignedTournamentMatchId = null;
        gameState.dommer = undefined;
        applyLoadedState(server);
        updateDisplay();
        hentDommer();
        showMessage('Banen er ændret', 'Banen er brugt på en anden måde, mens enheden var uden forbindelse. Her vises nu banens kamp.');
        return;
    }
    console.warn('Save-konflikt: adopterer serverversion', conflict.version, 'og prøver igen');
    gameState.version = conflict.version || server.version || 0;

    // Navne adopteres kun når de ikke styres af en holdkamp/turnering — samme
    // regel som periodic sync. Før blev de heller ikke adopteret, når siderne
    // var byttet (dvs. fra andet sæt): så skrev genforsøget tablettens gamle
    // navne oven i admins navnerettelse (nr. 89). Nu vendes serverens navne
    // efter dens egen side-orientering, før de adopteres.
    const navne = !assignedHoldkampGameId && !assignedTournamentMatchId
        ? navneEfterKonflikt(gameState, server) : null;
    if (navne) {
        Object.assign(gameState.player1, navne.player1);
        Object.assign(gameState.player2, navne.player2);
        updateDisplay();
    }

    pendingSave = true; // finally-blokken i performSave genkører gemningen
}

// ---- Rest af nr. 4: en kamp, serveren har frigivet efter inaktivitet ----
// Scheduleren frigiver en bane, hvor kampen har stået stille i 20 minutter
// (tablet uden net, ur under opvarmning, lang skadespause), men gemmer den først
// (frigivne_kampe). Kommer tabletten tilbage med kampen i gang, spørges der,
// i stedet for at begynde forfra eller skrive kampen tilbage uden at spørge.
// (_fortsaetSpoerges er erklæret ved isSaving/pendingSave)

// Er den frigivne kamp tablettens egen? Talt af den selv, eller samme spillere
// (sorteret: siderne kan være byttet)
function erFrigivetKampHer(lokal, frigivet) {
    if (!frigivet || !lokal || !lokal.matchStartTime || lokal.matchCompleted) return false;
    if (frigivet.taeller && typeof TAELLER_ID === 'string' && frigivet.taeller.kort === TAELLER_ID.slice(0, 8)) return true;
    const navne = (a, b) => [a.name, a.name2, b.name, b.name2].map(n => n || '').sort().join('|');
    return !!(frigivet.player1 && frigivet.player2) &&
        navne(frigivet.player1, frigivet.player2) === navne(lokal.player1, lokal.player2);
}

function fortsaetKampTekst(st) {
    const hold = (p) => (st.isDoubles && p.name2 ? `${p.name} / ${p.name2}` : p.name);
    const saet = (st.player1.games || st.player2.games) ? `\nSæt: ${st.player1.games}–${st.player2.games}` : '';
    return `Banen blev frigivet, fordi der ikke var nogen aktivitet i lang tid. Kampen her på tabletten står:\n\n` +
        `${hold(st.player1)}  ${st.player1.score} – ${st.player2.score}  ${hold(st.player2)}${saet}\n\n` +
        `Vil I fortsætte kampen?`;
}

// Banen er tom på serveren, mens tabletten har en kamp. Returnerer true, når
// der spørges (eller allerede spørges) — så venter kalderen på svaret.
function fortsaetDialogVises() {
    const overlay = document.getElementById('messageOverlay');
    const titel = document.getElementById('messageTitle');
    return !!(overlay && titel && overlay.style.display !== 'none' && titel.textContent === 'Fortsæt kampen?');
}

async function haandterTomBane(loaded) {
    if (_fortsaetSpoerges && fortsaetDialogVises()) return true;
    _fortsaetSpoerges = false;
    if (!serMed && !isMatchSessionToken() && loaded && erFrigivetKampHer(gameState, loaded.frigivetKamp)) {
        _fortsaetSpoerges = true;
        if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
        pendingSave = false;
        showMessage('Fortsæt kampen?', fortsaetKampTekst(gameState), [
            { text: 'Fortsæt kampen', style: 'primary', callback: () => fortsaetFrigivetKamp() },
            { text: 'Ny kamp', style: 'secondary', callback: async () => {
                _fortsaetSpoerges = false;
                await adoptServerReset(await api.getGameState(courtId).catch(() => loaded));
            } }
        ], { spaerMs: 800 });
        return true;
    }
    await adoptServerReset(loaded);
    return false;
}

// "Fortsæt kampen": tablettens kamp gemmes igen som en ny række (version 0),
// med den oprindelige starttid. Er en anden enhed gået i gang på banen
// imellem (409), følges den — dens kamp overskrives ikke.
async function fortsaetFrigivetKamp() {
    // Som en almindelig gemning (isSaving): synken ser banen som tom, indtil
    // svaret er her, og må ikke nulstille kampen imens (ownSaveRacing)
    isSaving = true;
    gameState.version = 0;
    const payload = buildSavePayload();
    payload.expectedVersion = 0;
    payload.matchStartTime = new Date(gameState.matchStartTime).toISOString();
    try {
        const svar = await api.updateGameState(courtId, payload);
        if (svar && typeof svar.version === 'number') gameState.version = svar.version;
        lastOwnSaveAt = Date.now();
        setSyncStatus(true);
    } catch (e) {
        if (e && (e.status === 409 || e.status === 423) && e.body && e.body.state) {
            applyLoadedState(e.body.state);
            updateDisplay();
            showMessage('Banen er i brug', 'En anden enhed er gået i gang på banen i mellemtiden. Tabletten viser nu banens kamp.');
        } else {
            // Ingen forbindelse: den almindelige gemning prøver igen (som en ny
            // række, version 0 — starttiden bliver så serverens nu)
            console.error('Kunne ikke fortsætte kampen:', e);
            setSyncStatus(false);
            setTimeout(performSave, 5000);
        }
    } finally {
        _fortsaetSpoerges = false;
        isSaving = false;
        if (pendingSave) setTimeout(performSave, 100);
    }
}

// Banen er nulstillet på serveren (admin: Ryd bane / Nulstil) — adopter den
// tomme servertilstand lokalt. Bruges af både periodic sync og 409-håndtering.
async function adoptServerReset(loaded) {
    // Ny kamp starter altid liggende
    setStanding(false);
    // Version sættes FØR endRestBreak — dens save skal bruge den friske version
    gameState.version = (loaded && loaded.version) || 0;

    // Er en afgjort kamp ryddet fra admin, før den nåede frem, gemmes den stadig
    // i kamphistorikken (en holdkamp afgør serveren selv)
    _genskabt = false;
    if (_gemIgenTimer) { clearTimeout(_gemIgenTimer); _gemIgenTimer = null; }
    bekraeftResultater();

    // Resultatet fra forrige kamp hører ikke til den nye
    closeResultForm();
    if (_kampSlutVist) hideMessage();
    gameState.resultOutcome = null;
    gameState.resultWinner = null;

    // Match-session tokens (QR-kode tæller) låses når banen nulstilles
    // — brugeren skal scanne QR-koden igen for at tælle næste kamp.
    if (isMatchSessionToken()) {
        showQrSessionExpired();
        return;
    }

    // Stop timer
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }

    // Cancel any active rest break
    if (gameState.restBreakActive) {
        gameState.restBreakCallback = null;
        await endRestBreak();
    }

    // Serverens tomme tilstand: navnene (admin kan have sat dem), banens
    // spilletype og single/double — men ingen point, serv, sæt eller fortryd,
    // de hører til forrige kamp (før blev de stående: TV'et viste forrige kamps
    // sæt, og Fortryd hentede forrige kamp frem)
    const p1 = loaded.player1 || {}, p2 = loaded.player2 || {};
    nulstilKamp({
        navne: { p1: p1.name, p1b: p1.name2, p2: p2.name, p2b: p2.name2 },
        isDoubles: loaded.isDoubles || false,
        gameMode: loaded.gameMode || gameState.gameMode
    });
    gameState.planner = loaded.planner || null;
    lager.sletKopi();
    _usendt = false;
    // Serveren har frigivet holdkamp-/turneringskampen — glem koblingen, ellers
    // blev banens næste resultat meldt ind på den gamle delkamp
    assignedHoldkampGameId = null;
    activeTeamMatch = null;
    assignedTournamentMatchId = null;
    activeTournament = null;
    const tilknyttet = document.getElementById('holdkampAssigned');
    if (tilknyttet) tilknyttet.style.display = 'none';

    updateDisplay();
}

// "Ny kamp" på QR-telefonen rydder banen (DELETE), og så udløber telefonens
// adgang og et ur, der er koblet på samme bane (nr. 69). Før skete det uden at
// spørge. Annuller viser kampslut-dialogen igen — ellers stod tavlen død
function bekraeftNyKampQr(isReportedMatch) {
    showMessage(
        'Ny kamp?',
        'Banen ryddes, og denne telefon og et Apple Watch, der tæller banen, logges ud.\n\n' +
        'Scan QR-koden på TV\'et igen for at tælle næste kamp.',
        [
            { text: 'Ja, ryd banen', style: 'danger', callback: () => performClearCourtNow() },
            { text: 'Annuller', style: 'secondary', callback: () => showMatchWonMessage(isReportedMatch) }
        ]
    );
}

// Ved indlæsning: hvis banen står med en afsluttet QR-kamp (ikke ryddet endnu),
// så tilbyd den scannende gæst at starte en frisk kamp. På en fast tablet vises
// kampslut-dialogen igen (resultatet og "Ny kamp") — ellers stod tavlen død med
// grå +1-knapper og ingen Start-knap, og i turneringstilstand (uden "Ryd banen"
// i menuen) kunne kun admin komme videre.
function promptStartFreshIfCompleted() {
    if (serMed || !gameState.matchCompleted) return;
    // Planner-bane: resultatet står til næste runde — vis det, så det kan rettes
    if (gameState.planner) {
        showMatchWonMessage();
        return;
    }
    if (!isMatchSessionToken()) {
        showMatchWonMessage(!!(assignedHoldkampGameId || assignedTournamentMatchId || _kampSlutRapporteret));
        return;
    }

    const p1Won = (gameState.player1.games || 0) > (gameState.player2.games || 0);
    const winnerNames = p1Won
        ? formatPlayerNames(gameState.player1.name, gameState.player1.name2)
        : formatPlayerNames(gameState.player2.name, gameState.player2.name2);

    showMessage(
        'Banen er ledig',
        '',
        [{ text: 'Start ny kamp', style: 'primary', callback: () => startFreshMatchInSession() }],
        { bodyHtml: `<div style="text-align:center;line-height:1.6;">Forrige kamp: <strong>${escapeMessageHtml(winnerNames)}</strong> vandt.<br>Tryk for at starte en ny kamp på banen.</div>` }
    );
}

// Starter en frisk kamp UDEN at rydde banen via DELETE — for en QR-session ville
// en DELETE nemlig udløbe adgangen ("scan igen"). I stedet nulstiller vi til
// defaults og gemmer (PUT), så den samme session fortsætter på et rent scoreboard.
async function startFreshMatchInSession() {
    setStanding(false); // ny kamp starter altid liggende
    if (gameState.restBreakActive) {
        gameState.restBreakCallback = null;
        await endRestBreak();
    }
    // Rent scoreboard uden navne
    nulstilKamp();

    updateDisplay();
    // PUT med det samme så serverens afsluttede tilstand overskrives før
    // sync-loopet når at læse de gamle navne tilbage. version bevares → ingen 409.
    await performSave();
}

// Helper function to format player names
function formatPlayerNames(name1, name2) {
    if (gameState.isDoubles && name2 && name2 !== 'Makker 1' && name2 !== 'Makker 2') {
        return `${name1} & ${name2}`;
    }
    return name1;
}

// Rest break functions

// Beregn resterende sekunder fra vægur — korrekt selv hvis skærmen har været slukket.
function _restBreakSecondsRemaining() {
    if (!gameState.restBreakActive || !gameState.restBreakStartedAt) return 0;
    const elapsed = (Date.now() - gameState.restBreakStartedAt) / 1000;
    return Math.max(0, Math.round(gameState.restBreakDuration - elapsed));
}

function _updateRestBreakDisplay() {
    if (!gameState.restBreakActive) return;
    const timerDisplay = document.getElementById('restBreakTimer');
    if (!timerDisplay) return;
    const secondsLeft = _restBreakSecondsRemaining();
    timerDisplay.textContent = secondsLeft;
    if (secondsLeft <= 10) {
        timerDisplay.style.color = '#e94560';
    } else if (secondsLeft <= 30) {
        timerDisplay.style.color = '#FFA500';
    } else {
        timerDisplay.style.color = 'var(--color-accent)';
    }
    return secondsLeft;
}

// Lyt på visibilitychange så vi reagerer straks når skærmen tændes igen
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        // Systemet slipper wake lock'en når fanen skjules/skærmen låses —
        // genanskaf den hvis en kamp stadig er i gang
        if (matchIsLive() && !_wakeLock) acquireWakeLock();
        if (gameState.restBreakActive) {
            const left = _updateRestBreakDisplay();
            if (left === 0) endRestBreak();
        }
    }
});

// Flush ventende gemninger når siden lukkes/skjules, så et point givet lige før
// fanen lukkes ikke går tabt. fetch med keepalive:true overlever unload (modsat
// en almindelig fetch der afbrydes) og kan — i modsætning til sendBeacon — bruge
// PUT + Authorization-header, så samme rute og auth som en normal gemning.
// pagehide (ikke beforeunload) bevarer browserens bfcache.
window.addEventListener('pagehide', () => {
    if (!pendingSave && !saveTimeout) return;
    // Banen skal ryddes først — kampen ligger i lageret og sendes ved næste indlæsning
    if (lager.hentRydning()) return;
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (api.token) headers['Authorization'] = `Bearer ${api.token}`;
        // Samme fulde payload som performSave — ellers merger backend per-felt og
        // efterlader serve-position/sider/pause uændret for den flushede score.
        const payload = buildSavePayload();
        // Er vores egen gemning stadig på vej, har serveren allerede (eller om
        // lidt) talt versionen op, som vi endnu ikke kender — med den gamle
        // version blev flushen afvist (409), og det seneste point gik tabt.
        // Flushen er hele den nyeste tilstand, og andre tællere holdes ude af
        // taellerId (423), så den sendes uden versionstjek.
        if (isSaving) delete payload.expectedVersion;
        const body = JSON.stringify(payload);
        fetch(`/api/game-states/${courtId}`, { method: 'PUT', headers, body, keepalive: true });
    } catch { /* bedst muligt — intet at gøre hvis flush fejler under unload */ }
});

async function startRestBreak(duration = 60, title = 'Pause 1 minut', callback = null, showOverlay = true) {
    gameState.restBreakActive = true;
    gameState.restBreakCallback = callback;
    gameState.restBreakStartedAt = Date.now();
    gameState.restBreakDuration = duration;
    gameState.restBreakSecondsLeft = duration;
    gameState.restBreakTitle = title;
    // restBreakTaken (pausen ved 11 er taget) sættes af reglerne (TaellerRegler.point) — ikke her

    const overlay = document.getElementById('restBreakOverlay');
    const timerDisplay = document.getElementById('restBreakTimer');
    const titleElement = document.getElementById('restBreakTitle');

    titleElement.textContent = title;
    const info = document.getElementById('restBreakInfo');
    if (info) { info.textContent = pauseSaetTekst(); info.hidden = !info.textContent; }

    if (showOverlay) {
        overlay.style.display = 'flex';
    }

    timerDisplay.textContent = duration;

    // Brug vægur-beregning i stedet for simpel decrement — robust mod slukket skærm
    gameState.restBreakInterval = setInterval(() => {
        const secondsLeft = _updateRestBreakDisplay();
        gameState.restBreakSecondsLeft = secondsLeft;
        if (secondsLeft <= 0) {
            endRestBreak();
            return;
        }
        // Gem kun hvert 10. sekund. TV tæller selv ned lokalt og bruger kun
        // serverens sekundtal til drift-korrektion (>2s) — så hvert-sekund-
        // gemning var unødig og fyrede et SSE-event til alle skærme hvert sekund.
        if (secondsLeft % 10 === 0) saveGameState();
    }, 1000);

    await performSave();
}

async function endRestBreak() {
    if (gameState.restBreakInterval) {
        clearInterval(gameState.restBreakInterval);
        gameState.restBreakInterval = null;
    }

    gameState.restBreakActive = false;
    gameState.restBreakSecondsLeft = 0;
    gameState.restBreakTitle = '';

    const overlay = document.getElementById('restBreakOverlay');
    const timerDisplay = document.getElementById('restBreakTimer');

    overlay.style.display = 'none';
    timerDisplay.style.color = 'var(--color-accent)';
    timerDisplay.textContent = '60';

    // Execute callback if one was provided
    if (gameState.restBreakCallback) {
        gameState.restBreakCallback();
        gameState.restBreakCallback = null;
    }
    givVentendePoint();   // røde kort fra pausen

    // Immediately save to database so TV page sees it ended right away
    await performSave();
}

// Message overlay functions (replaces alert/confirm dialogs)
// options.bodyHtml: hvis sat, indsaettes som innerHTML i stedet for text — bruges
// af showMatchWonMessage for at rendere en struktureret saet-tabel.
function showMessage(title, text, buttons = [{ text: 'OK', callback: null, style: 'primary' }], options = {}) {
    const overlay = document.getElementById('messageOverlay');
    const titleElement = document.getElementById('messageTitle');
    const textElement = document.getElementById('messageText');
    const buttonsContainer = document.getElementById('messageButtons');
    // Kampslut-skærmen ligger over alt andet — en dialog skal kunne ses
    skjulKampSlutSkaerm();

    titleElement.textContent = title;
    if (options.bodyHtml) {
        textElement.innerHTML = options.bodyHtml;
        textElement.style.whiteSpace = 'normal';
    } else {
        textElement.textContent = text;
        // Stoet linjeskift i meddelelsens text (textContent rendre normalt \n som mellemrum)
        textElement.style.whiteSpace = 'pre-line';
    }

    // Clear existing buttons
    buttonsContainer.innerHTML = '';

    // Add buttons
    buttons.forEach(button => {
        const btn = document.createElement('button');
        btn.className = button.style === 'secondary' ? 'btn-secondary'
                      : button.style === 'danger'    ? 'btn-danger'
                      : 'btn-primary';
        btn.style.fontSize = '1.5em';
        btn.style.padding = '15px 40px';
        btn.style.cursor = 'pointer';

        if (button.holdDurationMs && button.holdDurationMs > 0) {
            // Hold-to-confirm knap — kraever at brugeren holder museknappen/fingeren
            // nede i holdDurationMs ms foer callback fires. Beskytter mod accidental
            // clears, fx ved holdkamp hvor dommerbesked skal gives foerst.
            btn.style.position = 'relative';
            btn.style.overflow = 'hidden';

            const fill = document.createElement('span');
            fill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(255,255,255,0.3);pointer-events:none;';

            const label = document.createElement('span');
            label.textContent = button.text;
            label.style.cssText = 'position:relative;z-index:1;';

            btn.appendChild(fill);
            btn.appendChild(label);

            let holdTimer = null;
            const cancelHold = () => {
                if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
                fill.style.transition = 'width 150ms ease-out';
                fill.style.width = '0';
            };
            const beginHold = (e) => {
                if (e.cancelable) e.preventDefault();
                cancelHold();
                fill.style.transition = `width ${button.holdDurationMs}ms linear`;
                void fill.offsetWidth; // tving reflow saa transitionen starter fra 0
                fill.style.width = '100%';
                holdTimer = setTimeout(() => {
                    holdTimer = null;
                    hideMessage();
                    if (button.callback) button.callback();
                }, button.holdDurationMs);
            };

            btn.addEventListener('mousedown', beginHold);
            btn.addEventListener('touchstart', beginHold, { passive: false });
            btn.addEventListener('mouseup', cancelHold);
            btn.addEventListener('mouseleave', cancelHold);
            btn.addEventListener('touchend', cancelHold);
            btn.addEventListener('touchcancel', cancelHold);
            btn.addEventListener('contextmenu', e => e.preventDefault());
        } else {
            btn.textContent = button.text;
            btn.onclick = () => {
                hideMessage();
                if (button.callback) {
                    button.callback();
                }
            };
        }

        // options.spaerMs: knapperne virker først efter så længe (dobbelttryk-værn)
        if (options.spaerMs > 0) {
            btn.disabled = true;
            setTimeout(() => { btn.disabled = false; }, options.spaerMs);
        }

        buttonsContainer.appendChild(btn);
    });

    overlay.style.display = 'flex';
}

function hideMessage() {
    const overlay = document.getElementById('messageOverlay');
    overlay.style.display = 'none';
    skjulKampSlutSkaerm();
    _kampSlutVist = false;
}

// Lille html-escape saa spillernavne (brugerinput) ikke kan injicere markup.
function escapeMessageHtml(s) {
    if (s == null) return '';
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Vis "kamp vundet" besked med en struktureret saet-tabel saa det er klart
// hvilken spiller der fik hvilke point i hvert saet. Holdkamp/turneringskamp-
// kampe faar derudover en 3-sek hold-knap og en dommerbesked-paamindelse.
// Resultatet efter kampen — talt færdig eller indtastet (også afsluttet før
// tid og walkover). Læser alt fra gameState, så den også kan vises igen, når
// en afsluttet kamp indlæses eller et resultat er tastet på en anden enhed.
let _kampSlutVist = false;
let _kampSlutRapporteret = false; // seneste kampslut-dialog var holdkamp/turnering

// ===== Kampslut-skærmen for holdkamp- og turneringskampe =====
// Før var det en dialog med en tabel og to tekstlinjer, og i double med lange
// navne røg "Ryd banen (hold 3 sek.)" under skærmkanten (Lyngby-turneringen
// 2026-11-28). Nu en hel skærm bygget som TV-tavlen: alle højder er faste
// andele af skærmen, så handlingen altid kan ses. Står der en turneringskamp i
// kø til banen (admin → Turnering), er handlingen "Start næste kamp". I 7 sek.
// efter matchbolden kan sidste point fortrydes (Jesper 2026-12-01: muligheden
// for at snyde skal forsvinde hurtigt) — serveren åbner så kampen igen.
const FORTRYD_KAMPSLUT_MS = 7000;
const AUTO_RYD_MS = 5 * 60 * 1000;     // backend/config/banerydning.js AUTO_RYD_EFTER_MIN
let _fortrydBinding = null;            // kampens binding, som den var ved matchbolden
let _kampSlutInfo = null;              // { raekke } til skærmens top
let _kampSlutUr = null;                // sekund-uret (nedtællinger)
let _kampSlutNaeste = null;            // næste kamp i kø til banen (server) eller null
let _kampSlutNaesteHentet = 0;

// Rækken/holdene til skærmens top — fanges ved matchbolden, før bindingen slippes
function kampSlutInfo() {
    if (assignedTournamentMatchId && activeTournament) {
        const m = (activeTournament.matches || []).find(x => x.id === assignedTournamentMatchId);
        return { raekke: (m && m.label) || '' };
    }
    if (assignedHoldkampGameId && activeTeamMatch) {
        const g = (activeTeamMatch.games || []).find(x => x.id === assignedHoldkampGameId);
        const kat = g && window.HoldkampFormater ? HoldkampFormater.kategoriNavn(g.category) : '';
        return { raekke: [kat, `${activeTeamMatch.team1_name || ''} – ${activeTeamMatch.team2_name || ''}`].filter(Boolean).join(' · ') };
    }
    return { raekke: '' };
}

function mmss(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Hold-knap: fyldet vokser i ms, tallet tæller ned (3-2-1); slip = forfra
function bindHoldKnap(btn, ms, naar) {
    const fyld = btn.querySelector('.ks-holdknap__fyld');
    const ur = btn.querySelector('.ks-holdknap__ur');
    let timer = null, tik = null;
    const stop = () => {
        clearTimeout(timer); clearInterval(tik); timer = tik = null;
        btn.classList.remove('holder');
        fyld.style.transition = 'width 150ms ease-out';
        fyld.style.width = '0';
        ur.textContent = String(Math.round(ms / 1000));
    };
    const start = (e) => {
        if (e.cancelable) e.preventDefault();
        stop();
        btn.classList.add('holder');
        fyld.style.transition = `width ${ms}ms linear`;
        void fyld.offsetWidth;
        fyld.style.width = '100%';
        const t0 = Date.now();
        tik = setInterval(() => { ur.textContent = String(Math.max(1, Math.ceil((ms - (Date.now() - t0)) / 1000))); }, 100);
        timer = setTimeout(() => { stop(); naar(); }, ms);
    };
    btn.addEventListener('mousedown', start);
    btn.addEventListener('touchstart', start, { passive: false });
    for (const ev of ['mouseup', 'mouseleave', 'touchend', 'touchcancel']) btn.addEventListener(ev, stop);
    btn.addEventListener('contextmenu', e => e.preventDefault());
}

function holdKnapHtml(tekst, klasse = '') {
    return `<button type="button" class="ks-holdknap ${klasse}">
        <span class="ks-holdknap__fyld"></span><span>${escapeMessageHtml(tekst)}</span>
        <span class="ks-holdknap__ur" aria-hidden="true">3</span></button>`;
}

function kampSlutHandlingHtml(kanFortryde, fri = false) {
    const n = fri ? null : _kampSlutNaeste;
    const fortryd = kanFortryde
        ? `<button type="button" class="ks-fortryd" data-ks="fortryd">Fortryd sidste point <span data-ks-fortryd-tid></span></button>` : '';
    const seddel = kanViseSeddel() ? '<button type="button" class="ks-fortryd ks-seddel" data-ks="seddel">Dommerseddel</button>' : '';
    // Almindelig kamp: "Ny kamp" er et tryk som før — intet skal meldes ind, og
    // serveren rydder ikke banen af sig selv
    if (fri) {
        return `<footer class="ks-handling">
            <button type="button" class="ks-holdknap ks-holdknap--start ks-holdknap--ny" data-ks="ny">Ny kamp</button>
            ${fortryd}${seddel}
        </footer>`;
    }
    if (n) {
        const side = (s) => escapeMessageHtml((s || []).join(' / ') || '?');
        return `<footer class="ks-handling ks-handling--naeste">
            <div class="ks-naeste">
                <div class="ks-naeste__top"><span class="ks-naeste__maerke">Næste kamp</span><span class="ks-naeste__raekke">${escapeMessageHtml(n.label || '')}</span></div>
                <div class="ks-naeste__navne"><i></i><span>${side(n.side1)}</span><i>mod</i><span>${side(n.side2)}</span></div>
            </div>
            <div class="ks-handling__hoejre">
                ${holdKnapHtml('Start næste kamp', 'ks-holdknap--start')}
                <div class="ks-hint">Hold inde i 3 sek. · Starter automatisk om <b data-ks-auto></b></div>
                <div class="ks-smaa">${seddel}${fortryd}</div>
            </div>
        </footer>`;
    }
    return `<footer class="ks-handling">
        ${holdKnapHtml('Ryd banen')}
        <div class="ks-hint">Hold knappen inde i 3 sek. · Ryddes automatisk om <b data-ks-auto></b></div>
        ${fortryd}${seddel}
    </footer>`;
}

// Kan sidste point fortrydes? Kun en talt kamp (ikke et indtastet resultat) med
// noget at fortryde, og kun i 7 sek. efter matchbolden. En almindelig kamp
// meldes ikke ind nogen steder — dér kan der fortrydes som før, uden tidsgrænse
function kampSlutKanFortryde(fri = false) {
    const slut = Number(gameState.matchEndTime) || 0;
    return !gameState.resultOutcome && !!(gameState.history && gameState.history.length)
        && (fri || (!!slut && Date.now() - slut < FORTRYD_KAMPSLUT_MS));
}

// Linjen under resultatet siger, hvad der er sket: sendt, på vej, eller gemt på
// enheden, til nettet er tilbage. Før stod der altid "gemt og meldt ind"
const KAMPSLUT_VENTER_MS = 4000;
function kampSlutGemtStatus(slut) {
    const venter = _usendt || (_kampSlutPost ? iKoe(_kampSlutPost) : false);
    if (!venter) return 'sendt';
    return Date.now() - slut < KAMPSLUT_VENTER_MS ? 'sender' : 'venter';
}
function opdaterKampSlutGemt(el, fri, slut) {
    const linje = el.querySelector('[data-ks-gemt]');
    const status = kampSlutGemtStatus(slut);
    if (!linje || linje.dataset.status === status) return;
    linje.dataset.status = status;
    linje.classList.toggle('ks-gemt--venter', status === 'venter');
    linje.innerHTML = status === 'sendt'
        ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>${fri ? 'Resultatet er gemt i kamphistorikken' : 'Resultatet er gemt og meldt ind'}`
        : status === 'sender' ? 'Gemmer resultatet …'
        : 'Ingen forbindelse — resultatet er gemt her og sendes, når nettet er tilbage';
}

function visKampSlutSkaerm(d) {
    const el = document.getElementById('kampSlutSkaerm');
    if (!el) return false;
    const slut = Number(gameState.matchEndTime) || Date.now();
    // Tastet uden at være spillet (W.O.): ingen spilletid at vise
    const varighed = gameState.matchStartTime && gameState.matchEndTime && d.outcome !== 'walkover'
        && gameState.matchEndTime - gameState.matchStartTime >= 1000
        ? formatDuration(Math.floor((gameState.matchEndTime - gameState.matchStartTime) / 1000)) : '';
    const titel = d.outcome === 'walkover' ? 'WALKOVER' : d.outcome === 'ended_early' ? 'KAMP AFSLUTTET' : 'KAMP VUNDET';
    const raekke = (_kampSlutInfo && _kampSlutInfo.raekke) || '';
    const hold = (navne, vinder, celler) => `
        <div class="ks-hold${navne.length > 1 ? ' ks-hold--double' : ''} ${vinder ? 'ks-hold--vinder' : 'ks-hold--taber'}">
            <div class="ks-hold__navne">${navne.map(n => `<div class="ks-navn">${escapeMessageHtml(n)}</div>`).join('')}</div>
            ${vinder ? '<span class="ks-vinder">Vinder</span>' : ''}
            <div class="ks-saet">${celler.map(c => `<span class="ks-boks ${c.vandt ? 'won' : 'lost'}">${c.tal}</span>`).join('')}</div>
        </div>`;
    const cA = d.setCells.map(c => ({ tal: Number.isFinite(c.scoreA) ? c.scoreA : '', vandt: c.saetVinder === 1 }));
    const cB = d.setCells.map(c => ({ tal: Number.isFinite(c.scoreB) ? c.scoreB : '', vandt: c.saetVinder === 2 }));
    el.innerHTML = `
        <header class="ks-top">
            <div class="ks-bane">BANE <span>${banenavn()}</span></div>
            <div class="ks-titel">${titel}</div>
            <div class="ks-kamp">${raekke ? `<b>${escapeMessageHtml(raekke)}</b>` : ''}${raekke && varighed ? ' · ' : ''}${escapeMessageHtml(varighed)}</div>
        </header>
        <div class="ks-tavle">
            ${hold(d.sideA, d.sideAWinsMatch, cA)}
            ${hold(d.sideB, !d.sideAWinsMatch, cB)}
        </div>
        <div class="ks-gemt" data-ks-gemt role="status"></div>
        <div data-ks-handling>${kampSlutHandlingHtml(kampSlutKanFortryde(d.fri), d.fri)}</div>`;
    el.hidden = false;
    el.dataset.naeste = !d.fri && _kampSlutNaeste ? String(_kampSlutNaeste.id) : '';
    bindKampSlutHandling(el);

    clearInterval(_kampSlutUr);
    const opdater = () => {
        if (el.hidden) { clearInterval(_kampSlutUr); _kampSlutUr = null; return; }
        opdaterKampSlutGemt(el, d.fri, slut);
        const auto = el.querySelector('[data-ks-auto]');
        if (auto) auto.textContent = mmss(slut + AUTO_RYD_MS - Date.now());
        const f = el.querySelector('[data-ks="fortryd"]');
        if (f && !d.fri) {
            const tilbage = slut + FORTRYD_KAMPSLUT_MS - Date.now();
            if (tilbage <= 0 || !kampSlutKanFortryde()) f.remove();
            else f.querySelector('[data-ks-fortryd-tid]').textContent = `(${Math.ceil(tilbage / 1000)})`;
        }
        // Næste kamp i kø: admin kan sætte den i kø, mens skærmen står
        if (!d.fri && Date.now() - _kampSlutNaesteHentet > 5000) hentKampSlutNaeste(el);
    };
    opdater();
    _kampSlutUr = setInterval(opdater, 250);
    return true;
}

function bindKampSlutHandling(el) {
    const knap = el.querySelector('.ks-holdknap:not([data-ks])');
    if (knap) bindHoldKnap(knap, 3000, () => { hideMessage(); performClearCourtNow(); });
    // Almindelig kamp: QR-telefonen spørger først (nr. 69), den faste tablet rydder direkte
    const ny = el.querySelector('[data-ks="ny"]');
    if (ny) ny.addEventListener('click', () => { hideMessage(); if (isMatchSessionToken()) bekraeftNyKampQr(false); else performClearCourtNow(); });
    const f = el.querySelector('[data-ks="fortryd"]');
    if (f) f.addEventListener('click', fortrydMatchbold);
    const s = el.querySelector('[data-ks="seddel"]');
    if (s) s.addEventListener('click', visDommerseddel);
}

async function hentKampSlutNaeste(el) {
    _kampSlutNaesteHentet = Date.now();
    let naeste = null;
    try {
        const svar = await api.request(`/tournaments/court/${encodeURIComponent(courtId)}`);
        naeste = (svar && svar.naeste) || null;
    } catch (e) { return; }   // prøv igen om 5 sek.
    _kampSlutNaeste = naeste;
    if (el.hidden || el.dataset.naeste === (naeste ? String(naeste.id) : '')) return;
    el.dataset.naeste = naeste ? String(naeste.id) : '';
    const h = el.querySelector('[data-ks-handling]');
    if (h) { h.innerHTML = kampSlutHandlingHtml(!!el.querySelector('[data-ks="fortryd"]')); bindKampSlutHandling(el); }
}

// "Fortryd sidste point" efter matchbolden: kampens binding sættes tilbage,
// og undoLastAction tager resultatet ud af køen
async function fortrydMatchbold() {
    hideMessage();
    const b = _fortrydBinding;
    if (b && !assignedHoldkampGameId && !assignedTournamentMatchId) {
        assignedHoldkampGameId = b.gameId; activeTeamMatch = b.teamMatch || activeTeamMatch;
        assignedTournamentMatchId = b.matchId; activeTournament = b.tournament || activeTournament;
    }
    _fortrydBinding = null;
    await undoLastAction();
}

function skjulKampSlutSkaerm() {
    const el = document.getElementById('kampSlutSkaerm');
    // Næste kamp er på vej: sedlen må ikke stå foran den
    if (el && !el.hidden) { el.hidden = true; el.innerHTML = ''; if (_seddelVindue) _seddelVindue.close(); }
    clearInterval(_kampSlutUr); _kampSlutUr = null;
}

function showMatchWonMessage(isReportedMatch = false) {
    releaseWakeLock(); // kampen er afgjort — skærmen må gerne gå i dvale igen
    const history = gameState.setScoresHistory || [];
    const isDoubles = !!gameState.isDoubles;
    const outcome = gameState.resultOutcome; // null = talt færdig
    const mode = gameState.gameMode || '15';

    // Find kanonisk side A / side B fra det foerste saet — efterfoelgende saet
    // kan have positionerne ombyttet (decider-skift). Det boejer vi op igen
    // saa hver raekke i tabellen viser den samme side hele vejen ned.
    let sideAName, sideAPartner, sideBName, sideBPartner;
    if (history.length > 0 && typeof history[0] === 'object' && history[0].player1Name) {
        sideAName = history[0].player1Name;
        sideAPartner = history[0].player1Name2;
        sideBName = history[0].player2Name;
        sideBPartner = history[0].player2Name2;
    } else {
        sideAName = gameState.player1.name;
        sideAPartner = gameState.player1.name2;
        sideBName = gameState.player2.name;
        sideBPartner = gameState.player2.name2;
    }

    let sideAGames = 0;
    let sideBGames = 0;
    const setCells = history.map(set => {
        const raw = typeof set === 'string' ? set : set.score;
        const parts = String(raw || '').split('-').map(s => parseInt(s.trim(), 10));
        let scoreA = parts[0];
        let scoreB = parts[1];
        if (ensNavneISaet(set) && typeof history[0].byttet === 'boolean') {
            // Ens navne (nr. 28): sættet ved selv, om siderne var byttet i forhold til 1. sæt
            if (set.byttet !== history[0].byttet) { scoreA = parts[1]; scoreB = parts[0]; }
        } else if (typeof set === 'object' && set.player1Name && set.player1Name !== sideAName) {
            // Positioner var byttet om i dette saet — flip score saa side A altid er side A.
            scoreA = parts[1];
            scoreB = parts[0];
        }
        // 0 = sættet blev ikke spillet færdigt (kamp afsluttet før tid)
        const saetVinder = window.KampResultat
            ? window.KampResultat.saetVinder(scoreA, scoreB, mode)
            : (scoreA > scoreB ? 1 : 2);
        if (saetVinder === 1) sideAGames++;
        if (saetVinder === 2) sideBGames++;
        return { scoreA, scoreB, saetVinder };
    });

    const labelA = isDoubles && sideAPartner ? `${sideAName} / ${sideAPartner}` : sideAName;
    const labelB = isDoubles && sideBPartner ? `${sideBName} / ${sideBPartner}` : sideBName;
    // Vinderen er valgt ved indtastning; ved en talt kamp er det den med flest sæt
    let sideAWinsMatch = sideAGames > sideBGames;
    if (gameState.resultWinner) {
        const vinder = gameState.resultWinner === 1 ? gameState.player1.name : gameState.player2.name;
        sideAWinsMatch = vinder === sideAName;
    }

    // Hele skærmen som TV-tavlen (se visKampSlutSkaerm): holdkamp, turnering og
    // en almindelig kamp (Jesper 2026-12-01). Planner-banen beholder dialogen —
    // resultatet står dér til næste runde og kan rettes
    const navneAf = (n, makker) => (isDoubles && makker && !/^Makker [12]$/.test(makker) ? [n, makker] : [n]);
    if ((isReportedMatch || !gameState.planner) && visKampSlutSkaerm({
        outcome, setCells, sideAWinsMatch, fri: !isReportedMatch,
        sideA: navneAf(sideAName, sideAPartner), sideB: navneAf(sideBName, sideBPartner)
    })) {
        document.getElementById('messageOverlay').style.display = 'none';
        _kampSlutRapporteret = isReportedMatch;
        _kampSlutVist = true;
        return;
    }

    const WIN_GREEN = 'var(--color-win, #4CAF50)';
    const MUTED = '#9aa0a8';
    const NAME_COL = 'text-align:left;padding:10px 14px;';
    const SCORE_COL = 'text-align:center;padding:10px 14px;min-width:54px;white-space:nowrap;';

    const headerCells = setCells.length
        ? setCells.map((_, i) => `<th style="${SCORE_COL}font-weight:normal;color:${MUTED};">Sæt ${i + 1}</th>`).join('')
        : '';
    const celle = (score, vandt) => `<td style="${SCORE_COL}color:${vandt ? WIN_GREEN : MUTED};font-weight:${vandt ? 'bold' : 'normal'};">${score}</td>`;

    const rowA = `
        <tr style="background:${sideAWinsMatch ? 'rgba(var(--color-win-rgb, 69, 209, 126),0.10)' : 'transparent'};color:${sideAWinsMatch ? '#fff' : MUTED};">
            <td style="${NAME_COL}font-weight:${sideAWinsMatch ? 'bold' : 'normal'};">${escapeMessageHtml(labelA)}</td>
            ${setCells.map(c => celle(c.scoreA, c.saetVinder === 1)).join('')}
        </tr>`;
    const rowB = `
        <tr style="background:${!sideAWinsMatch ? 'rgba(var(--color-win-rgb, 69, 209, 126),0.10)' : 'transparent'};color:${!sideAWinsMatch ? '#fff' : MUTED};">
            <td style="${NAME_COL}font-weight:${!sideAWinsMatch ? 'bold' : 'normal'};">${escapeMessageHtml(labelB)}</td>
            ${setCells.map(c => celle(c.scoreB, c.saetVinder === 2)).join('')}
        </tr>`;

    const tableHtml = setCells.length
        ? `<table style="margin:0 auto;border-collapse:collapse;font-size:1.15em;">
                <thead>
                    <tr>
                        <th style="${NAME_COL}"></th>
                        ${headerCells}
                    </tr>
                </thead>
                <tbody>${rowA}${rowB}</tbody>
           </table>`
        : '';

    const vinderNavne = formatPlayerNames(
        sideAWinsMatch ? sideAName : sideBName,
        sideAWinsMatch ? sideAPartner : sideBPartner
    );
    const vinderTekst = outcome === 'walkover' ? `${escapeMessageHtml(vinderNavne)} vinder på walkover`
        : outcome === 'ended_early' ? `${escapeMessageHtml(vinderNavne)} vinder — afsluttet før tid`
        : `${escapeMessageHtml(vinderNavne)} vinder`;
    const winnerLine = `
        <div style="text-align:center;margin-bottom:18px;font-size:1.25em;color:${WIN_GREEN};font-weight:bold;">
            ${vinderTekst}
        </div>`;

    const noticeHtml = isReportedMatch
        ? `<div style="margin-top:22px;color:#FFA500;line-height:1.55;text-align:center;font-size:0.95em;">
                Husk at give dommerbesked om resultatet.<br>
                Hold knappen inde i 3 sekunder for at rydde banen.
           </div>`
        : gameState.planner
        ? `<div style="margin-top:22px;color:${MUTED};text-align:center;font-size:0.95em;">
                Resultatet er gemt til badmintonplanner.dk.
           </div>`
        : '';

    const bodyHtml = `<div style="display:flex;flex-direction:column;align-items:center;">${winnerLine}${tableHtml}${noticeHtml}</div>`;

    // Planner-bane: resultatet bliver stående til næste runde (TV viser det), og
    // kan rettes — "Ny kamp" ville slette rundens navne fra banen.
    // En talt kamp: "Ny kamp" rydder banen med det samme — resultatet er gemt i
    // kamphistorikken, og en bekræftelse oveni efterlod en død tavle, når man
    // trykkede Annuller (kampslut-dialogen var væk, og Start-knappen grå). En
    // forkert matchbold fortrydes her i stedet for bag dialogen
    const buttons = isReportedMatch
        ? [{ text: 'Ryd banen (hold 3 sek.)', callback: () => performClearCourtNow(), style: 'danger', holdDurationMs: 3000 }]
        : gameState.planner
        ? [{ text: 'Ret resultat', callback: () => openResultForm(), style: 'secondary' },
           { text: 'Luk', callback: null, style: 'primary' }]
        : [{ text: 'Ny kamp', style: 'primary',
             // QR-telefonen: banen ryddes, og telefonen og et koblet ur logges ud —
             // spørg først (nr. 69). Den faste tablet rydder direkte som før
             callback: () => (isMatchSessionToken() ? bekraeftNyKampQr(isReportedMatch) : performClearCourtNow()) },
           // Kun med noget at fortryde: efter en genindlæsning er historikken tom
           // (applyLoadedState), og knappen gav en død tavle (nr. 67)
           ...(outcome || !(gameState.history && gameState.history.length > 0) ? []
               : [{ text: 'Fortryd sidste point', callback: () => undoLastAction(), style: 'secondary' }])];
    _kampSlutRapporteret = isReportedMatch;

    const titel = outcome === 'walkover' ? 'Walkover'
        : outcome === 'ended_early' ? 'Kamp Afsluttet'
        : 'Kamp Vundet!';
    showMessage(titel, '', buttons, { bodyHtml });
    _kampSlutVist = true;
}

// ===== Indtast resultat (kampe fra badmintonplanner.dk) =====
// Til baner uden tæller: spillerne taster sættene bagefter — også en kamp, der
// blev stoppet før tid (fx 15-7 13-4), hvor vinderen vælges — eller registrerer
// walkover. Serveren validerer og gemmer (POST /game-states/:id/result);
// reglerne deles med serveren via js/kamp-resultat.js. Tallene tastes på et
// indbygget taltastatur: tablettens eget dækker halvdelen af skærmen i landskab.

const resultForm = {
    open: false,
    values: ['', '', '', '', '', ''], // felt 0..5: sæt 1 player1, sæt 1 player2, sæt 2 player1, ...
    active: 0,
    fresh: true,          // næste ciffer erstatter feltets værdi
    winner: null,         // 1 = player1, 2 = player2
    winnerChosen: false,  // brugeren har selv valgt → foreslå ikke længere
    walkover: false,
    touched: false,       // der er tastet noget — først da vises fejl
    saving: false
};

// Spiller banen en delkamp eller en turneringskamp?
const officielKamp = () => !!(assignedHoldkampGameId || assignedTournamentMatchId);

function updateResultButtons() {
    const planner = !!gameState.planner;
    const btn = document.getElementById('enterResultBtn');
    const menuBtn = document.getElementById('enterResultMenuBtn');
    // Før kampen: knap under "Start kamp". I menuen: altid på en planner-bane —
    // også midt i en talt kamp, der skal stoppes, og for at rette resultatet
    if (btn) btn.style.display = planner && !gameState.matchStartTime ? 'block' : 'none';
    if (menuBtn) {
        // Holdkamp og turnering: kun til en kamp, der ikke kan spilles færdig. Er den
        // afgjort, rettes den i admin
        const skade = !planner && officielKamp() && !gameState.matchCompleted;
        menuBtn.style.display = planner || skade ? 'block' : 'none';
        menuBtn.textContent = skade ? 'Skade eller W.O.' : gameState.matchCompleted ? 'Ret resultat' : 'Indtast resultat';
    }

    // Serv-hintet hører kun til før kampen, mens "Start kamp" er deaktiveret
    // (knappen er stadig deaktiveret, når et resultat er tastet uden serv), og
    // et indtastet resultat har ingen spilletid at vise
    const hint = document.querySelector('.start-hint');
    const startBtn = document.getElementById('startMatchBtn');
    if (hint) hint.style.display = !gameState.matchStartTime && startBtn && startBtn.disabled ? 'block' : 'none';
    const timer = document.getElementById('timerDisplay');
    if (timer && gameState.resultOutcome) timer.style.display = 'none';
}

function setupResultForm() {
    document.querySelectorAll('#resultTable .result-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            if (resultForm.walkover) return;
            resultForm.active = Number(cell.dataset.cell);
            resultForm.fresh = true;
            renderResultForm();
        });
    });
    document.querySelectorAll('#resultTable .result-winner-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            resultForm.winner = Number(btn.dataset.winner);
            resultForm.winnerChosen = true;
            resultForm.touched = true;
            renderResultForm();
        });
    });
    document.querySelectorAll('#resultNumpad button').forEach(btn => {
        btn.addEventListener('click', () => resultNumpadKey(btn.dataset.key));
    });
    document.getElementById('resultWalkoverBtn').addEventListener('click', () => {
        resultForm.walkover = !resultForm.walkover;
        resultForm.touched = true;
        renderResultForm();
    });
    document.getElementById('resultSaveBtn').addEventListener('click', saveResultForm);
    document.getElementById('resultCancelBtn').addEventListener('click', closeResultForm);
}

// Det, der er talt eller tastet: sættene vendt til banens nuværende sider (player1
// til venstre), og et igangværende sæt tages med
function taltSaet() {
    const saet = [];
    for (const set of (gameState.setScoresHistory || [])) {
        const raw = typeof set === 'string' ? set : set.score;
        const [a, b] = String(raw || '').split('-').map(x => parseInt(x, 10));
        if (!Number.isInteger(a) || !Number.isInteger(b)) continue;
        const vendt = ensNavneISaet(set)
            ? set.byttet !== !!gameState.sidesSwapped
            : (typeof set === 'object' && set.player1Name && set.player1Name !== gameState.player1.name);
        saet.push(vendt ? [b, a] : [a, b]);
    }
    // I sætpausen står det vundne sæt både i historikken og på tavlen
    if (!gameState.matchCompleted && !erSaetAfgjort() && (gameState.player1.score > 0 || gameState.player2.score > 0)) {
        saet.push([gameState.player1.score, gameState.player2.score]);
    }
    return saet;
}

function openResultForm() {
    // Forudfyld med det, der er talt eller tastet
    const saet = taltSaet();
    const values = ['', '', '', '', '', ''];
    saet.slice(0, 3).forEach(([a, b], i) => { values[i * 2] = String(a); values[i * 2 + 1] = String(b); });

    resultForm.values = values;
    resultForm.walkover = gameState.resultOutcome === 'walkover';
    resultForm.winner = gameState.resultWinner || null;
    // Ved en skade er det ofte den, der fører, der må stoppe: foreslå ingen vinder
    const skade = !gameState.planner && officielKamp();
    resultForm.winnerChosen = !!gameState.resultWinner || skade;
    resultForm.skade = skade;
    // Synken kan slippe bindingen, mens der gemmes — husk rækken til kampslut-skærmen
    resultForm.info = skade ? kampSlutInfo() : null;
    resultForm.touched = saet.length > 0;
    const forsteTomme = values.indexOf('');
    resultForm.active = forsteTomme === -1 ? 0 : forsteTomme;
    resultForm.fresh = true;
    resultForm.saving = false;
    resultForm.open = true;

    document.getElementById('resultTitle').textContent = skade ? 'Skade eller W.O.' : gameState.matchCompleted ? 'Ret resultat' : 'Indtast resultat';
    document.getElementById('resultName1').textContent = formatPlayerNames(gameState.player1.name, gameState.player1.name2);
    document.getElementById('resultName2').textContent = formatPlayerNames(gameState.player2.name, gameState.player2.name2);
    setResultStatus('', '');
    renderResultForm();
    document.getElementById('resultOverlay').style.display = 'flex';
}

function closeResultForm() {
    resultForm.open = false;
    resultForm.skade = false;
    const overlay = document.getElementById('resultOverlay');
    if (overlay) overlay.style.display = 'none';
}

// Sættene som tal, til og med det sidste udfyldte (tomme felte før det = 0)
function resultSaet() {
    const v = resultForm.values;
    let sidste = -1;
    for (let i = 0; i < 3; i++) if (v[i * 2] !== '' || v[i * 2 + 1] !== '') sidste = i;
    const saet = [];
    for (let i = 0; i <= sidste; i++) saet.push([Number(v[i * 2] || 0), Number(v[i * 2 + 1] || 0)]);
    return saet;
}

function resultNumpadKey(key) {
    if (resultForm.walkover || resultForm.saving) return;
    const i = resultForm.active;
    const naeste = () => { resultForm.active = (resultForm.active + 1) % 6; resultForm.fresh = true; };
    if (key === 'next') {
        naeste();
    } else if (key === 'del') {
        resultForm.values[i] = resultForm.fresh ? '' : resultForm.values[i].slice(0, -1);
        resultForm.fresh = false;
    } else {
        const { maks } = TaellerRegler.saetGraense(gameState);
        let tal = resultForm.fresh ? key : resultForm.values[i] + key;
        if (Number(tal) > maks || tal.length > 2) tal = key; // kan ikke være et point-tal → start forfra
        tal = String(Number(tal));
        resultForm.values[i] = tal;
        resultForm.fresh = false;
        resultForm.touched = true;
        // Videre til næste felt, når et ciffer mere ikke kan give et gyldigt tal
        if (tal === '0' || tal.length === 2 || Number(tal) * 10 > maks) naeste();
    }
    renderResultForm();
}

function setResultStatus(tekst, type) {
    const el = document.getElementById('resultStatus');
    if (!el) return;
    el.textContent = tekst;
    el.className = 'result-status' + (type ? ' is-' + type : '');
}

function renderResultForm() {
    const K = window.KampResultat;
    const mode = gameState.gameMode || '15';
    const saet = resultSaet();

    // Vinderen foreslås (flest sæt, ellers den førende), til brugeren selv vælger.
    // En færdigspillet kamp har kun én mulig vinder.
    if (!resultForm.walkover && saet.length) {
        if (K.afslutning(saet, mode) === 'completed') {
            const [v1, v2] = K.vundneSaet(saet, mode);
            resultForm.winner = v1 > v2 ? 1 : 2;
        } else if (!resultForm.winnerChosen) {
            resultForm.winner = K.foreslaaVinder(saet, mode);
        }
    }

    document.querySelectorAll('#resultTable .result-cell').forEach(cell => {
        const i = Number(cell.dataset.cell);
        cell.textContent = resultForm.values[i];
        cell.classList.toggle('is-active', !resultForm.walkover && i === resultForm.active);
    });
    document.querySelectorAll('#resultTable .result-winner-btn').forEach(btn => {
        btn.classList.toggle('is-winner', Number(btn.dataset.winner) === resultForm.winner);
    });
    document.getElementById('resultTable').classList.toggle('is-walkover', resultForm.walkover);
    document.getElementById('resultNumpad').classList.toggle('is-disabled', resultForm.walkover);
    document.getElementById('resultWalkoverBtn').setAttribute('aria-pressed', resultForm.walkover ? 'true' : 'false');

    const v = K.validerIndtastning({ sets: saet, winner: resultForm.winner, walkover: resultForm.walkover }, mode);
    const saveBtn = document.getElementById('resultSaveBtn');
    saveBtn.disabled = !!v.error || resultForm.saving;
    saveBtn.textContent = resultForm.saving ? 'Gemmer…' : 'Gem resultat';

    if (resultForm.saving) return;
    if (v.error) {
        if (resultForm.skade && !resultForm.winner) setResultStatus('Tryk ✓ ud for den side, der vinder kampen', '');
        else if (resultForm.touched) setResultStatus(v.error, 'error');
        else setResultStatus('Tryk på et felt og tast point — eller vælg walkover', '');
        return;
    }
    const r = v.resultat;
    const navn = r.winner === 1
        ? formatPlayerNames(gameState.player1.name, gameState.player1.name2)
        : formatPlayerNames(gameState.player2.name, gameState.player2.name2);
    if (r.outcome === 'walkover') {
        setResultStatus(`Walkover — ${navn} vinder`, 'ok');
    } else if (r.outcome === 'completed') {
        const [v1, v2] = K.vundneSaet(r.sets, mode);
        setResultStatus(`Færdigspillet — ${navn} vinder ${Math.max(v1, v2)}-${Math.min(v1, v2)}`, 'ok');
    } else {
        setResultStatus(`Afsluttet før tid — ${navn} vinder (tryk ✓ for at vælge den anden side)`, 'ok');
    }
}

async function saveResultForm() {
    if (resultForm.saving) return;
    const body = {
        sets: resultSaet(),
        winner: resultForm.winner,
        walkover: resultForm.walkover,
        expectedVersion: gameState.version
    };
    // En pause, der kører, og ventende gemninger må ikke skrive oven i resultatet
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    pendingSave = false;

    resultForm.saving = true;
    renderResultForm();
    try {
        const svar = await api.saveEnteredResult(courtId, body);
        await adoptEnteredResult(svar.state);
    } catch (error) {
        resultForm.saving = false;
        if (error.status === 401) {
            closeResultForm();
            handleAuthExpired(error.body);
            return;
        }
        if (error.status === 409 && error.body && error.body.state) {
            // En anden enhed har skrevet imens — tag den friske tilstand og bed om at gemme igen
            applyLoadedState(error.body.state);
            updateDisplay();
            renderResultForm();
            setResultStatus('Banen er ændret på en anden enhed — tjek resultatet og gem igen', 'error');
            return;
        }
        renderResultForm();
        setResultStatus(error.message || 'Resultatet kunne ikke gemmes — prøv igen', 'error');
    }
}

// Et indtastet resultat (her eller på en anden enhed) overtages og vises
async function adoptEnteredResult(loaded) {
    if (gameState.timerInterval) {
        clearInterval(gameState.timerInterval);
        gameState.timerInterval = null;
    }
    if (gameState.restBreakActive) {
        // Pausen stoppes kun lokalt — serveren har allerede afsluttet den, og en
        // gemning herfra ville gøre kampen uafsluttet igen
        gameState.restBreakCallback = null;
        if (gameState.restBreakInterval) {
            clearInterval(gameState.restBreakInterval);
            gameState.restBreakInterval = null;
        }
        gameState.restBreakActive = false;
        const pause = document.getElementById('restBreakOverlay');
        if (pause) pause.style.display = 'none';
    }
    // Skade eller W.O. i en holdkamp eller turnering: serveren har meldt kampen ind,
    // så bindingen slippes, og kampslut vises som efter en talt kamp
    const officiel = !loaded.planner && (resultForm.skade || officielKamp() || _kampSlutRapporteret);
    if (!loaded.planner && (resultForm.skade || officielKamp())) {
        _kampSlutInfo = resultForm.skade ? resultForm.info : kampSlutInfo();
        _fortrydBinding = null;
        assignedHoldkampGameId = null;
        assignedTournamentMatchId = null;
    }
    applyLoadedState(loaded);
    resultForm.saving = false;
    closeResultForm();
    updateDisplay();
    showMatchWonMessage(officiel);
}

// Den afgjorte kamp lægges i resultatkøen med det samme (før noget sendes) og
// sendes, når serveren har slutstillingen (performSave → bekraeftResultater)
async function saveMatchResult(winner, loser, winnerGames, loserGames, winnerKey, kampGemt) {
    // Fang kampens binding, og slip den straks: banen kan blive ryddet, før
    // opslag og indmelding er færdige
    const gameId = assignedHoldkampGameId, teamMatch = activeTeamMatch;
    const matchId = assignedTournamentMatchId, tournament = activeTournament;
    assignedHoldkampGameId = null;
    assignedTournamentMatchId = null;

    // Calculate duration from timestamps
    let duration = '00:00';
    if (gameState.matchStartTime && gameState.matchEndTime) {
        duration = formatDuration(Math.max(0, Math.floor((gameState.matchEndTime - gameState.matchStartTime) / 1000)));
    }
    const setScores = gameState.setScoresHistory.map(set => {
        if (typeof set === 'string') return set;
        const p1 = formatPlayerNames(set.player1Name, set.player1Name2);
        const p2 = formatPlayerNames(set.player2Name, set.player2Name2);
        return `${p1} ${set.score} ${p2}`;
    }).join(', ');

    const post = {
        id: TabletLager.nyId(),
        at: Date.now(),
        bekraeftet: false,
        // Navnene som de står nu
        spillere: { player1: { ...gameState.player1 }, player2: { ...gameState.player2 } },
        winner, winnerKey, setScores,
        historik: {
            courtId, winnerName: winner, loserName: loser,
            gamesWon: `${winnerGames}-${loserGames}`, duration, setScores,
            // Kun i brug, hvis banen er ryddet, før resultatet når frem
            seddel: TaellerRegler.bygSeddel(gameState)
        },
        holdkamp: null, turnering: null,
        // Bindingen sættes af synken. Blev kampen tildelt og afgjort, før den
        // nåede det, slås tildelingen op, inden resultatet sendes
        opslag: !gameId && !matchId
    };
    if (matchId && tournament) saetTurnering(post, tournament, matchId);
    else if (gameId && teamMatch) saetHoldkamp(post, teamMatch, gameId);
    lager.gemPost(post);
    _kampSlutPost = post.id;

    try { await kampGemt; } catch { /* performSave håndterer selv sine fejl */ }
    if (serMed) return;   // tællingen er overtaget — intet meldes ind herfra
    if (_koeSender) await _koeSender;

    // Show holdkamp panel if there are more pending games
    await refreshHoldkampPanel();
}

// Vandt hold/side 1? Ud fra vinderens plads og hvor hold 1 står (efter
// sideskift), ikke ud fra navne-tekst: "Mads Nielsen".includes("Mads") gav
// før den forkerte vinder, og manglende navne gav altid hold 2
function vinderErSide1(post, side1, side2, navne1) {
    const o = sideOrientering(side1, side2, post.spillere);
    if (!post.winnerKey || o === null) return navne1.some(name => post.winner.includes(name));
    return (post.winnerKey === 'player1') === (o === 'lige');
}

// tm kan være en fuld holdkamp (.games) eller et by-court-svar (.game)
function saetHoldkamp(post, tm, gameId) {
    const game = (tm.games || (tm.game ? [tm.game] : [])).find(g => g.id === gameId);
    // Kendes delkampen ikke, gættes der ikke på en vinder (før: altid hold 2).
    // Serveren har selv meldt kampen ind ud fra stillingen (resultatMelding.js)
    if (!game) {
        console.error('Delkampen kendes ikke på tabletten — resultatet meldes ikke ind herfra:', gameId);
        return;
    }
    const [h1, h2] = holdkampHoldNavne(game, tm);
    const navne1 = [game.team1_player1, game.team1_player2].filter(Boolean);
    post.holdkamp = {
        teamMatchId: tm.id, gameId, setScores: post.setScores,
        winnerTeam: vinderErSide1(post, h1, h2, navne1) ? 1 : 2
    };
}

// Turneringskampe gemmes IKKE i enkelt-kamp-historikken — de findes kun under
// Turnering-fanen, så historikken ikke duplikeres
function saetTurnering(post, tournament, matchId) {
    post.historik = null;
    const match = (tournament.matches || []).find(m => m.id === matchId);
    if (!match) {
        console.error('Turneringskampen kendes ikke på tabletten — resultatet meldes ikke ind herfra:', matchId);
        return;
    }
    const [s1, s2] = turneringSideNavne(match);
    const navne1 = [match.side1_player1, match.side1_player2].filter(Boolean);
    post.turnering = {
        tournamentId: tournament.id, matchId, setScores: post.setScores,
        winnerTeam: vinderErSide1(post, s1, s2, navne1) ? 1 : 2
    };
}

// Hvilken kamp stod på banen? Har resultatet ventet på nettet, kan banen have
// fået en anden kamp — så gælder opslaget kun, når navnene er kampens
const OPSLAG_FRISK_MS = 30000;
async function slaaKampenOp(post) {
    const passer = (side1, side2) => Date.now() - post.at < OPSLAG_FRISK_MS || sideOrientering(side1, side2, post.spillere) !== null;
    for (const t of (await api.getTournamentForCourt(courtId) || [])) {
        const m = (t.matches || []).find(mm => mm.court_number === courtId && mm.status === 'active');
        if (m && passer(...turneringSideNavne(m))) { saetTurnering(post, t, m.id); return; }
    }
    const byCourt = await api.getTeamMatchByCourt(courtId);
    if (byCourt && byCourt.game && passer(...holdkampHoldNavne(byCourt.game, byCourt))) saetHoldkamp(post, byCourt, byCourt.game.id);
}

// Advarslen erstatter "Kamp Vundet!"-beskeden — og dermed knappen til at rydde
// banen (i turneringstilstand den eneste vej). Vis kampslut igen bagefter.
function visAdvarselOgKampSlut(tekst, rapporteret) {
    showMessage('Advarsel', tekst, [{
        text: 'OK',
        callback: () => { if (gameState.matchCompleted) showMatchWonMessage(rapporteret); },
        style: 'primary'
    }]);
}

function formatDuration(seconds) {
    // Aldrig negativ eller brøkdel: serveren tager kun imod "MM:SS" i
    // kamphistorikken (nr. 61), og et skævt ur må ikke koste resultatet
    seconds = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// Periodic sync to detect admin resets and update player names
// Synken er event-drevet: SSE-events fra serveren udløser den med det samme
// (admin-reset, navneændringer og holdkamp/turnerings-tildelinger rammer banen
// på ~100ms). Intervallet er kun et sikkerhedsnet — 10s når SSE er forbundet,
// 5s (som før) uden SSE. Selve sync-logikken i serverSyncTick() er uændret.
// Sikkerhedspollen var 30s, men det er for længe at være uvidende om fx en
// admin-nulstilling hvis SSE-forbindelsen er tavs.
const SYNC_FALLBACK_MS = 5000;
const SYNC_SAFETY_MS = 10000;
let syncInterval = null;
let courtLiveUpdates = null;

function startPeriodicSync() {
    startSyncPolling(SYNC_FALLBACK_MS);

    if (window.LiveUpdates) {
        courtLiveUpdates = window.LiveUpdates.connect({
            court: courtId,
            onEvent: (event) => handleCourtEvent(event),
            onStateChange: (connected) => startSyncPolling(connected ? SYNC_SAFETY_MS : SYNC_FALLBACK_MS)
        });
    }
}

let _syncTimeout = null;
let _currentSyncMs = null;

function startSyncPolling(ms) {
    // Uændret interval? Lad den køre. onStateChange kan fyre gentagne gange mens
    // EventSource genforbinder — genstartede vi timeren hver gang, ville synken
    // blive nulstillet igen og igen og i værste fald aldrig fyre.
    if (_currentSyncMs === ms && (syncInterval || _syncTimeout)) return;
    _currentSyncMs = ms;
    if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
    if (_syncTimeout) { clearTimeout(_syncTimeout); _syncTimeout = null; }

    // Spredning så alle tablets ikke synker i præcis samme sekund efter et udfald
    const offset = Math.floor(Math.random() * Math.min(ms, 2000));
    _syncTimeout = setTimeout(() => {
        _syncTimeout = null;
        // Sikkerhedspollen kører altid en FULD sync (detekterer også holdkamp/
        // turnerings-tildelinger som et fallback, hvis et 'assignment'-event blev misset).
        runServerSync('poll');
        syncInterval = setInterval(() => runServerSync('poll'), ms);
    }, offset);
}

// SSE-event for denne bane: kør synken med det samme. Egne gemninger udløser
// også events (ét pr. point-gemning) — de springes over, så vi ikke henter
// tilstand vi selv lige har skrevet. Reset- og assignment-events køres altid
// (de kan ikke stamme fra vores egen point-gemning og er vigtige at reagere på).
function handleCourtEvent(event) {
    const type = event && event.type;
    if (type === 'config' && event.scope === 'logos') refreshCourtLogos();
    if (type === 'config' && event.scope === 'settings') genlaesIndstillinger();
    if (type !== 'reset' && type !== 'assignment' && Date.now() - lastOwnSaveAt < 1200) return;
    runServerSync(type);
}

// Kør én sync ad gangen — events der ankommer imens samles til én ekstra kørsel.
// reason: 'poll' | 'assignment' | 'update' | 'reset' | 'config' (SSE-event-type).
// Kun 'poll'/'assignment' (og ukendt) kører den dyre holdkamp/turnerings-
// detektion; almindelige point-events ('update') henter kun game-state.
let _syncRunning = false;
let _syncPending = false;
async function runServerSync(reason) {
    if (adgangSlut) return;
    if (_syncRunning) {
        _syncPending = true;
        return;
    }
    _syncRunning = true;
    try {
        await serverSyncTick(reason);
    } finally {
        _syncRunning = false;
        if (_syncPending) {
            _syncPending = false;
            // Opsamlingskørslen er fuld ('poll') så en evt. misset tildeling fanges
            runServerSync('poll');
        }
    }
}

async function serverSyncTick(reason) {
        // Fuld detektion (holdkamp/turnerings-tildeling) kun ved sikkerhedspoll,
        // assignment-events og ukendt grund — ikke ved almindelige point-events.
        const checkAssignments = reason !== 'update' && reason !== 'reset' && reason !== 'config';
        try {
            // Banen skal ryddes på serveren først — ellers hentes forrige kamps navne
            if (lager.hentRydning() && !await sendRydning()) return;
            const syncStartedAt = Date.now();
            const loaded = await api.getGameState(courtId);
            // En egen gemning er undervejs, eller blev færdig mens vi hentede: så
            // kan svaret være fra FØR den. Fx sender serveren sit event for pointet
            // til 11 i 3. sæt, før tælleren har gemt sideskiftet — overtog vi
            // navnene derfra, flyttede pointene men navnene blev stående. Navne/
            // format overtages først ved næste sync, når tælleren er i ro.
            const ownSaveRacing = () => isSaving || pendingSave || !!saveTimeout || lastOwnSaveAt >= syncStartedAt;

            if (serMed) {
                visSomSerMed(loaded);
                return;
            }
            // En anden enhed tæller nu (overtog tællingen) — livstegnet afgør det
            if (loaded.taeller && loaded.taeller.aktiv && !minTaeller(loaded.taeller)) {
                await taellerPing();
                if (serMed) return;
            }

            // Planner-blokken følger banen (ny runde, runden slut) — styrer "Indtast resultat"
            hentDommer();   // fejlede den ved indlæsningen (intet net), prøves der igen
            const hadPlanner = !!gameState.planner;
            gameState.planner = loaded.planner || null;
            if (hadPlanner !== !!gameState.planner) updateResultButtons();

            // Resultatet er tastet (eller rettet) på en anden enhed, fx en spillers
            // telefon via QR — overtag det og vis det her også
            if (loaded.matchCompleted && loaded.resultOutcome && !resultForm.open &&
                (loaded.version || 0) !== gameState.version) {
                await adoptEnteredResult(loaded);
                return;
            }

            // Check if court was reset from admin (matchStartTime is null and scores are 0)
            const wasReset = !loaded.matchStartTime &&
                           loaded.player1.score === 0 &&
                           loaded.player2.score === 0 &&
                           loaded.player1.games === 0 &&
                           loaded.player2.games === 0;

            // !ownSaveRacing(): en GET besvaret før vores første point blev gemt,
            // ligner ellers en nulstilling, og pointet faldt tilbage til 0-0
            if (wasReset && gameState.matchStartTime && !ownSaveRacing()) {
                // Banen er tom, mens vi har en kamp i gang: nulstillet fra admin,
                // eller frigivet efter inaktivitet (så spørges "Fortsæt kampen?")
                if (await haandterTomBane(loaded)) return;
                if (isMatchSessionToken()) return;
            } else if (!ownSaveRacing() && (loaded.version || 0) !== gameState.version &&
                       serverErVidereEfterPause(loaded)) {
                foelgServerEfterPause(loaded);
            } else if (!assignedHoldkampGameId && !assignedTournamentMatchId && !ownSaveRacing()) {
                // Just sync player names (in case they were changed from another device).
                // Springes over når banen er bundet til en holdkamp/turnering — der er
                // delkampen/kampen autoritativ (håndteres i holdkamp/turnerings-synken),
                // så vi ikke kommer til at sætte banen tilbage til single via en stale læsning.
                const namesChanged =
                    gameState.player1.name !== loaded.player1.name ||
                    gameState.player1.name2 !== loaded.player1.name2 ||
                    gameState.player2.name !== loaded.player2.name ||
                    gameState.player2.name2 !== loaded.player2.name2;

                if (namesChanged) {
                    gameState.player1.name = loaded.player1.name;
                    gameState.player1.name2 = loaded.player1.name2 || 'Makker 1';
                    gameState.player2.name = loaded.player2.name;
                    gameState.player2.name2 = loaded.player2.name2 || 'Makker 2';
                    gameState.isDoubles = loaded.isDoubles || false;
                    updateDisplay();
                }

                // Sync game mode (21/30 vs 15/21) når admin har aendret det
                if (loaded.gameMode && loaded.gameMode !== gameState.gameMode) {
                    gameState.gameMode = loaded.gameMode;
                    updateGameModeButton();
                    updateDisplay();
                }
            }
        } catch (error) {
            console.error('Failed to sync game state:', error);
        }

        // Holdkamp sync: opdag binding/ny holdkamp uden at antage én aktiv holdkamp
        try {
            if (assignedHoldkampGameId) {
                // Allerede bundet — synk spillernavne fra delkampen, men KUN før et sæt
                // er afgjort. Efter første sæt har switchSides() byttet slots, og at
                // genanvende de oprindelige navne ville efterlade navne/score forkert.
                const byCourt = await api.getTeamMatchByCourt(courtId);
                if (byCourt && byCourt.game && byCourt.game.id !== assignedHoldkampGameId) {
                    // Admin har sat en anden delkamp på banen. Tælles der allerede,
                    // røres intet: navnene hører til den gamle, og serveren afviser
                    // et resultat til en delkamp, der ikke står på banen
                    if (banebindingKanSkiftes()) bindOmTilDelkamp(byCourt);
                } else if (!byCourt || !byCourt.game) {
                    // Taget af banen eller afsluttet i admin (fx W.O.)
                    if (banebindingKanSkiftes()) await slipDelkamp();
                } else {
                    activeTeamMatch = byCourt;
                    const myGame = byCourt.game;
                    if (brugDommerValg(myGame.dommer)) { updateDisplay(); saveGameState(); }

                    // Håndhæv at banen står i samme single/double-tilstand som delkampen.
                    // Game-state-synken kan ellers kortvarigt læse en stale server-tilstand
                    // (lige efter tildeling) og sætte banen tilbage til single.
                    const shouldBeDoubles = HoldkampFormater.erDouble(myGame.category);
                    // Golden set (ét sæt) — også efter genindlæsning midt i kampen
                    gameState.setsToWin = HoldkampFormater.saetForSejr(myGame.category);
                    if (!gameState.matchStartTime && gameState.isDoubles !== shouldBeDoubles) {
                        gameState.isDoubles = shouldBeDoubles;
                        if (shouldBeDoubles) {
                            if (myGame.team1_player2) gameState.player1.name2 = myGame.team1_player2;
                            if (myGame.team2_player2) gameState.player2.name2 = myGame.team2_player2;
                        }
                        updateDisplay();
                        saveGameState();
                    }

                    const sidesHaveBeenSwitched = gameState.sidesManuallySwitched || gameState.player1.games > 0 || gameState.player2.games > 0;
                    if (myGame && !sidesHaveBeenSwitched) {
                        const namesChanged =
                            (myGame.team1_player1 && gameState.player1.name !== myGame.team1_player1) ||
                            (myGame.team1_player2 && gameState.player1.name2 !== myGame.team1_player2) ||
                            (myGame.team2_player1 && gameState.player2.name !== myGame.team2_player1) ||
                            (myGame.team2_player2 && gameState.player2.name2 !== myGame.team2_player2);
                        if (namesChanged) {
                            if (myGame.team1_player1) gameState.player1.name = myGame.team1_player1;
                            if (myGame.team1_player2) gameState.player1.name2 = myGame.team1_player2;
                            if (myGame.team2_player1) gameState.player2.name = myGame.team2_player1;
                            if (myGame.team2_player2) gameState.player2.name2 = myGame.team2_player2;
                            updateDisplay();
                            saveGameState();
                        }
                    }
                }
            } else if (!assignedTournamentMatchId && checkAssignments) {
                // Ikke bundet: er denne bane lige blevet bundet (af denne enhed eller admin)?
                // Kun ved poll/assignment — ikke ved hvert point-event.
                const byCourt = await api.getTeamMatchByCourt(courtId);
                if (byCourt && byCourt.game) {
                    activeTeamMatch = byCourt;
                    assignedHoldkampGameId = byCourt.game.id;
                    applyHoldkampGameToState(byCourt.game);
                    showHoldkampAssigned(byCourt.game);
                } else {
                    const matches = await api.getActiveTeamMatches();
                    const hasPending = (matches || []).some(tm => (tm.games || []).some(g => g.status === 'pending'));
                    const panel = document.getElementById('holdkampPanel');
                    const matchSel = document.getElementById('holdkampMatchSelect');
                    const gameSel = document.getElementById('holdkampGameSelect');
                    // Er der kun én holdkamp, sætter populateHoldkampMatchSelect selv
                    // holdkamp-valget (og skjuler det) — det er ikke brugerens valg, og
                    // talte det med, blev listen over ventende delkampe aldrig opdateret
                    const holdkampValgt = matchSel && matchSel.style.display !== 'none' && matchSel.value;
                    const userIsSelecting = holdkampSelectFocused || holdkampValgt || (gameSel && gameSel.value);
                    if (hasPending && !activeTeamMatch) {
                        // Åbn panelet én gang (activeTeamMatch markerer "initialiseret")
                        activeTeamMatch = matches[0];
                        await initHoldkampPanel();
                    } else if (panel && panel.style.display !== 'none' && !userIsSelecting) {
                        await refreshHoldkampPanel();
                    }
                }
            }
        } catch (error) {
            console.error('Failed to sync holdkamp:', error);
        }

        // Tournament sync: detect when admin har tildelt en planlagt kamp til DENNE bane,
        // og sync spillernavne hvis admin redigerer kampen mens den kører.
        // Springes helt over hvis banen er bundet til en holdkamp (kan ikke være
        // begge), og — når ubundet — kun ved poll/assignment, ikke ved point-events.
        try {
            if (assignedHoldkampGameId) return;
            if (!assignedTournamentMatchId && !checkAssignments) return;
            // Kun banens egen kamp — hele turneringen (200-300 kampe) ved hvert
            // point belastede hallens WiFi
            const tournaments = await api.getTournamentForCourt(courtId);
            let myMatch = null;
            let parentTournament = null;
            for (const t of (tournaments || [])) {
                const found = (t.matches || []).find(m =>
                    m.court_number === courtId && m.status === 'active'
                );
                if (found) {
                    myMatch = found;
                    parentTournament = t;
                    break;
                }
            }

            if (myMatch && parentTournament) {
                // Første gang vi ser tildelingen — populér gameState og lås id'erne fast
                if (!assignedTournamentMatchId) {
                    // Står en anden kamps afgjorte resultat stadig på tabletten ("Kamp vundet"),
                    // bindes først efter "Ryd banen" — ellers kom kampens navne over resultatet
                    if (gameState.matchCompleted && sideOrientering(...turneringSideNavne(myMatch)) === null) return;
                    assignedTournamentMatchId = myMatch.id;
                    activeTournament = parentTournament;
                    applyTournamentMatchToCourt(myMatch);
                } else if (myMatch.id !== assignedTournamentMatchId && banebindingKanSkiftes()) {
                    bindOmTilTurneringskamp(myMatch, parentTournament);
                } else {
                    // Allerede tildelt — opdatér state-referencen så reportTournamentResult
                    // har frisk data, og sync navne ind hvis admin har redigeret dem.
                    activeTournament = parentTournament;
                    if (myMatch.id === assignedTournamentMatchId && brugDommerValg(myMatch.dommer)) { updateDisplay(); saveGameState(); }
                    const sidesHaveBeenSwitched = gameState.sidesManuallySwitched || gameState.player1.games > 0 || gameState.player2.games > 0;
                    // Kun kampens egne navne — en anden kamp på banen (byttet, mens
                    // der tælles) må ikke skrive sine navne over den igangværende
                    if (!sidesHaveBeenSwitched && myMatch.id === assignedTournamentMatchId) {
                        const namesChanged =
                            (myMatch.side1_player1 && gameState.player1.name !== myMatch.side1_player1) ||
                            (myMatch.side1_player2 && gameState.player1.name2 !== myMatch.side1_player2) ||
                            (myMatch.side2_player1 && gameState.player2.name !== myMatch.side2_player1) ||
                            (myMatch.side2_player2 && gameState.player2.name2 !== myMatch.side2_player2);
                        if (namesChanged) {
                            if (myMatch.side1_player1) gameState.player1.name = myMatch.side1_player1;
                            if (myMatch.side1_player2) gameState.player1.name2 = myMatch.side1_player2;
                            if (myMatch.side2_player1) gameState.player2.name = myMatch.side2_player1;
                            if (myMatch.side2_player2) gameState.player2.name2 = myMatch.side2_player2;
                            updateDisplay();
                            saveGameState();
                        }
                    }
                }
            } else if (assignedTournamentMatchId && banebindingKanSkiftes()) {
                await slipTurneringskamp();
            }
        } catch (error) {
            console.error('Failed to sync tournament:', error);
        }
}

// Setup editable player name functionality
// primaryField is the main field to edit, fallbackField is used if primary is not displayed
function setupEditablePlayerName(elementId, player, primaryField, fallbackField = null) {
    const element = document.getElementById(elementId);

    element.addEventListener('click', function() {
        // Don't allow editing during active match or rest break
        if (gameState.restBreakActive) {
            return;
        }

        // Skip if element is empty
        if (!element.textContent.trim()) {
            return;
        }

        // Stående visning kan vise et forkortet navn — redigér altid hele navnet
        if (element.dataset.fullName) element.textContent = element.dataset.fullName;

        // Determine which field to edit based on current displayed text
        let fieldToEdit = primaryField;
        const currentText = element.textContent.trim();

        // Check if current text matches the fallback field (for dynamic positioning)
        if (fallbackField && gameState[player][fallbackField] === currentText && gameState[player][primaryField] !== currentText) {
            fieldToEdit = fallbackField;
        }

        // Store which field we're editing
        element.dataset.editingField = fieldToEdit;

        // Make element editable
        element.contentEditable = true;
        element.focus();

        // Select all text
        const range = document.createRange();
        range.selectNodeContents(element);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    });

    element.addEventListener('blur', function() {
        const fieldToEdit = element.dataset.editingField || primaryField;
        finishEditingName(element, player, fieldToEdit);
        delete element.dataset.editingField;
    });

    element.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            element.blur(); // Trigger blur event to save
        } else if (e.key === 'Escape') {
            e.preventDefault();
            // Revert to original name
            updateDisplay();
            element.contentEditable = false;
            delete element.dataset.editingField;
        }
    });
}

function finishEditingName(element, player, nameField) {
    element.contentEditable = false;

    // Get new name and trim whitespace
    let newName = element.textContent.trim();

    // If empty, revert to default
    if (!newName) {
        if (player === 'player1' && nameField === 'name') {
            newName = 'Spiller 1';
        } else if (player === 'player1' && nameField === 'name2') {
            newName = 'Makker 1';
        } else if (player === 'player2' && nameField === 'name') {
            newName = 'Spiller 2';
        } else if (player === 'player2' && nameField === 'name2') {
            newName = 'Makker 2';
        }
    }

    // Ret også navnet i de spillede sæt. TV og oversigt vender et sæts score
    // efter navnene i historikken — en rettet stavefejl midt i kampen vendte
    // ellers 1. sæt, så vinderen stod som taber.
    const gammeltNavn = gameState[player][nameField];
    if (gammeltNavn && gammeltNavn !== newName) {
        const felt = nameField === 'name2' ? 'Name2' : 'Name';
        (gameState.setScoresHistory || []).forEach(saet => {
            if (!saet || typeof saet !== 'object') return;
            if (saet['player1' + felt] === gammeltNavn) saet['player1' + felt] = newName;
            else if (saet['player2' + felt] === gammeltNavn) saet['player2' + felt] = newName;
        });
    }

    // Står hold 1 i player2 efter et sideskift? Afgøres FØR navnet ændres
    const holdGame = aktuelHoldkampGame();
    const holdByttet = !!holdGame &&
        sideOrientering(...holdkampHoldNavne(holdGame, activeTeamMatch)) === 'byttet';

    // Update game state
    gameState[player][nameField] = newName;

    // Update display to ensure consistency
    updateDisplay();

    // Save to database
    saveGameState();

    // Sync name change back to holdkamp game if one is assigned
    // — efter et sideskift står hold 1 i player2; før blev holdene byttet om i
    // holdkampen, og den forkerte vinder kunne blive meldt ind
    if (assignedHoldkampGameId && activeTeamMatch) {
        const hold1 = holdByttet ? gameState.player2 : gameState.player1;
        const hold2 = holdByttet ? gameState.player1 : gameState.player2;
        const navne = {
            team1Player1: hold1.name,
            team1Player2: hold1.name2 || null,
            team2Player1: hold2.name,
            team2Player2: hold2.name2 || null,
        };
        if (holdGame) {
            // Lokal kopi ajour, så vinderen findes rigtigt ved kampens slutning
            holdGame.team1_player1 = navne.team1Player1;
            holdGame.team2_player1 = navne.team2Player1;
            if (gameState.isDoubles) {
                holdGame.team1_player2 = navne.team1Player2;
                holdGame.team2_player2 = navne.team2Player2;
            }
        }
        api.updateTeamMatchGame(activeTeamMatch.id, assignedHoldkampGameId, navne)
            .catch(e => console.error('Failed to sync name to holdkamp:', e));
    }

    console.log(`Updated ${player}.${nameField} to: ${newName}`);
}

// ==================== HOLDKAMP ====================

async function initHoldkampPanel() {
    if (serMed) return; // den anden enhed har koblingen til delkampen
    try {
        // Er denne bane allerede bundet til en aktiv delkamp?
        const byCourt = await api.getTeamMatchByCourt(courtId);
        if (byCourt && byCourt.game) {
            document.getElementById('showHoldkampPanelBtn').style.display = 'block';
            activeTeamMatch = byCourt;
            assignedHoldkampGameId = byCourt.game.id;
            applyHoldkampGameToState(byCourt.game);
            showHoldkampAssigned(byCourt.game);
            return;
        }

        // Ellers: vis panel med to-trins valg fra alle aktive holdkampe
        const matches = await api.getActiveTeamMatches();
        const hasPending = (matches || []).some(tm => (tm.games || []).some(g => g.status === 'pending'));
        if (!hasPending) return;

        document.getElementById('showHoldkampPanelBtn').style.display = 'block';
        populateHoldkampMatchSelect(matches);
        document.getElementById('holdkampPanel').style.display = 'block';
    } catch (error) {
        console.error('Failed to init holdkamp panel:', error);
    }
}

// Fylder holdkamp-dropdownen med aktive holdkampe der har ventende delkampe.
function populateHoldkampMatchSelect(matches) {
    holdkampMatches = matches || [];
    const matchSel = document.getElementById('holdkampMatchSelect');
    // Kun holdkampe der har ventende delkampe er relevante at vælge.
    const selectable = holdkampMatches.filter(tm => (tm.games || []).some(g => g.status === 'pending'));

    // Kun én holdkamp: spring holdkamp-valget over og vis kun delkampene.
    if (selectable.length === 1) {
        const tm = selectable[0];
        matchSel.style.display = 'none';
        // Byg option via textContent (ikke innerHTML) — holdnavne kommer fra
        // API'et og må ikke tolkes som HTML (XSS). Samme mønster som nedenfor.
        matchSel.innerHTML = '';
        const opt = document.createElement('option');
        opt.value = tm.id;
        opt.textContent = `${tm.team1_name} vs ${tm.team2_name}`;
        matchSel.appendChild(opt);
        matchSel.value = String(tm.id);
        onHoldkampMatchChange();
        return;
    }

    // Flere holdkampe: vis holdkamp-dropdownen (to-trins valg).
    matchSel.style.display = '';
    const prev = matchSel.value;
    matchSel.innerHTML = '<option value="">-- Vælg holdkamp --</option>';
    selectable.forEach(tm => {
        const opt = document.createElement('option');
        opt.value = tm.id;
        opt.textContent = `${tm.team1_name} vs ${tm.team2_name}`;
        matchSel.appendChild(opt);
    });
    if (prev && matchSel.querySelector(`option[value="${prev}"]`)) matchSel.value = prev;
    onHoldkampMatchChange();
}

// Fylder delkamp-dropdownen ud fra den valgte holdkamp.
function onHoldkampMatchChange() {
    const matchSel = document.getElementById('holdkampMatchSelect');
    const select = document.getElementById('holdkampGameSelect');
    const tm = holdkampMatches.find(m => String(m.id) === matchSel.value);
    select.innerHTML = '<option value="">-- Vælg delkamp --</option>';
    if (!tm) return;
    const catNums = holdkampCategoryNumbers(tm.games);
    (tm.games || []).filter(g => g.status === 'pending').forEach(g => {
        const isDoubles = HoldkampFormater.erDouble(g.category);
        const t1 = isDoubles
            ? `${g.team1_player1 || '?'}${g.team1_player2 ? ' & ' + g.team1_player2 : ''}`
            : (g.team1_player1 || '?');
        const t2 = isDoubles
            ? `${g.team2_player1 || '?'}${g.team2_player2 ? ' & ' + g.team2_player2 : ''}`
            : (g.team2_player1 || '?');
        const opt = document.createElement('option');
        opt.value = g.id;
        opt.textContent = `${HoldkampFormater.kategoriNavn(g.category, catNums[g.id])}: ${t1} vs ${t2}`;
        select.appendChild(opt);
    });
}

// Bygger map game.id -> per-kategori-nummer (MD1, MD2, DS1, DS2 ...) saa numrene
// matcher Holdkamp-siden. Taeller over ALLE kampe i raekkefoelge — ikke kun
// pending — saa game_number (fortloebende) ikke laekker ind i visningen.
function holdkampCategoryNumbers(games) {
    const counts = {};
    const map = {};
    (games || []).forEach(g => {
        counts[g.category] = (counts[g.category] || 0) + 1;
        map[g.id] = counts[g.category];
    });
    return map;
}

function applyHoldkampGameToState(game) {
    const isDoubles = HoldkampFormater.erDouble(game.category);
    const [hold1, hold2] = holdkampHoldNavne(game, activeTeamMatch);

    // Genindlæst/genbundet midt i kampen: navnene står allerede (evt. efter
    // sideskift) — at skrive dem i oprindelig orientering satte navne og
    // point på hver sin side. Også når kampen er afgjort (nr. 71): en 2-0 slutter
    // med holdene byttet, og navnene tilbage på sættene gav det tabende hold
    // sejren, når tabletten gemte og serveren meldte resultatet ind
    const fortsaetter = kampStartet() && sideOrientering(hold1, hold2) !== null;
    if (!fortsaetter) {
        gameState.player1.name = hold1[0];
        gameState.player2.name = hold2[0];
        if (isDoubles) {
            gameState.player1.name2 = hold1[1];
            gameState.player2.name2 = hold2[1];
        }
    }
    gameState.isDoubles = isDoubles;
    gameState.setsToWin = HoldkampFormater.saetForSejr(game.category); // golden set = 1 sæt
    brugDommerValg(game.dommer);
    // Tildeling betragtes som aktiv — uden dette ville saveGameState saa langt
    // herefter sende isActive=false og overskrive courts.is_active i DB, saa
    // admin baneoversigt straks tabte navnene.
    gameState.isActive = true;
    // Frisk tildeling — eventuelt tidligere swap-flag nulstilles
    if (!fortsaetter) gameState.sidesManuallySwitched = false;
    updateDisplay();
    saveGameState();
}

// En kamp er i gang (startet og ikke afsluttet)
function kampIGang() {
    return !!gameState.matchStartTime && !gameState.matchCompleted;
}

// Kampen er startet (i gang eller afgjort) — navnene på banen hører til den
function kampStartet() {
    return !!gameState.matchStartTime;
}

// Holdenes navne for en delkamp, med de pladsholdere applyHoldkampGameToState
// bruger, når et navn mangler: [[hold1 spiller, makker], [hold2 spiller, makker]]
function holdkampHoldNavne(game, tm) {
    const team1 = tm?.team1_name || 'Hold 1';
    const team2 = tm?.team2_name || 'Hold 2';
    return [
        [game.team1_player1 || `${team1} spiller`, game.team1_player2 || `${team1} makker`],
        [game.team2_player1 || `${team2} spiller`, game.team2_player2 || `${team2} makker`]
    ];
}

// Står hold 1 i player1 ('lige') eller i player2 ('byttet', efter sideskift)?
// null hvis ingen af navnene genkendes. Ét genkendt navn er nok, så en rettet
// stavefejl i et af de andre ikke vender det.
// Et sæt med samme navn på begge sider ("Emil" mod "Emil"), som selv ved, om
// siderne var byttet (taeller-regler.js gemmer byttet i hvert sæt, nr. 28)
function ensNavneISaet(set) {
    return !!set && typeof set === 'object' && !!set.player1Name &&
        set.player1Name === set.player2Name && typeof set.byttet === 'boolean';
}

function sideOrientering(hold1, hold2, spillere = gameState) {
    const p1 = spillere.player1, p2 = spillere.player2;
    // Standardnavnene står på alle baner (name2 er 'Makker 1' i single) og
    // siger intet om, hvem der står hvor
    const standard = new Set(['Spiller 1', 'Spiller 2', 'Makker 1', 'Makker 2']);
    const har = (p, navne) => navne.some(n => n && !standard.has(n) && (p.name === n || p.name2 === n));
    if (har(p1, hold1) || har(p2, hold2)) return 'lige';
    if (har(p1, hold2) || har(p2, hold1)) return 'byttet';
    return null;
}

// Delkampen banen er bundet til (by-court-svar har .game, fuld holdkamp .games)
function aktuelHoldkampGame() {
    if (!assignedHoldkampGameId || !activeTeamMatch) return null;
    if (activeTeamMatch.game && activeTeamMatch.game.id === assignedHoldkampGameId) return activeTeamMatch.game;
    return (activeTeamMatch.games || []).find(g => g.id === assignedHoldkampGameId) || null;
}

async function assignHoldkampGame() {
    const matchId = parseInt(document.getElementById('holdkampMatchSelect').value, 10);
    const gameId = parseInt(document.getElementById('holdkampGameSelect').value, 10);
    if (!matchId || !gameId) return;

    // Hent listen igen lige før tildelingen: den, der står i panelet, kan være
    // flere minutter gammel, og en anden tablet kan have taget delkampen eller
    // spillet den færdig imens. Fejler hentningen, bruges den kendte liste —
    // serveren afviser selv en færdig eller igangværende delkamp (409).
    let matches = holdkampMatches;
    try {
        matches = await api.getActiveTeamMatches() || [];
    } catch (e) {
        console.warn('Kunne ikke hente holdkampene igen før tildelingen:', e);
    }
    const tm = matches.find(m => m.id === matchId);
    const game = tm && (tm.games || []).find(g => g.id === gameId);
    if (!tm || !game || game.status !== 'pending') {
        showMessage('Delkampen er ikke ledig længere',
            'Delkampen er allerede tildelt en bane eller færdigspillet. Listen er opdateret — vælg en anden.');
        populateHoldkampMatchSelect(matches);
        return;
    }

    try {
        await api.updateTeamMatchGame(matchId, gameId, { courtNumber: courtId, status: 'active' });
        activeTeamMatch = tm;
        assignedHoldkampGameId = gameId;
        applyHoldkampGameToState(game);
        showHoldkampAssigned(game);
    } catch (error) {
        console.error('Failed to assign holdkamp game:', error);
        if (error.status === 409) {
            // Serverens tekst siger hvorfor (banen optaget, delkampen færdig
            // eller i gang på en anden bane)
            showMessage('Kan ikke tildele delkampen', error.message);
            await refreshHoldkampPanel();
        } else {
            showMessage('Kan ikke tildele delkampen', 'Der skete en fejl. Prøv igen om lidt.');
        }
    }
}

function showHoldkampAssigned(game) {
    const panel = document.getElementById('holdkampPanel');
    const select = document.getElementById('holdkampGameSelect');
    const assignBtn = document.getElementById('assignHoldkampBtn');
    const assignedDiv = document.getElementById('holdkampAssigned');

    select.style.display = 'none';
    assignBtn.style.display = 'none';

    const isDoubles = HoldkampFormater.erDouble(game.category);
    const t1 = isDoubles
        ? `${game.team1_player1 || '?'}${game.team1_player2 ? ' & ' + game.team1_player2 : ''}`
        : (game.team1_player1 || '?');
    const t2 = isDoubles
        ? `${game.team2_player1 || '?'}${game.team2_player2 ? ' & ' + game.team2_player2 : ''}`
        : (game.team2_player1 || '?');

    assignedDiv.style.display = 'block';
    assignedDiv.textContent = `✓ Tilknyttet: ${HoldkampFormater.kategoriNavn(game.category)} – ${t1} vs ${t2} (${activeTeamMatch.team1_name} vs ${activeTeamMatch.team2_name})`;
    panel.style.display = 'none';
}

// Admin har sat en anden delkamp på banen, før der blev talt: som en første
// tildeling, men fra en tom kamp (svarer til bindOmTilTurneringskamp). Før blev
// tabletten ved den gamle delkamp og meldte den nyes resultat ind på den
function bindOmTilDelkamp(byCourt) {
    const [hold1, hold2] = holdkampHoldNavne(byCourt.game, byCourt);
    activeTeamMatch = byCourt;
    assignedHoldkampGameId = byCourt.game.id;
    nulstilKamp({ navne: { p1: hold1[0], p1b: hold1[1], p2: hold2[0], p2b: hold2[1] },
        isDoubles: HoldkampFormater.erDouble(byCourt.game.category) });
    applyHoldkampGameToState(byCourt.game);
    showHoldkampAssigned(byCourt.game);
}

// Banen har ingen delkamp mere (W.O. i admin, eller taget af): glem koblingen
// og vis banen, som serveren har den (svarer til slipTurneringskamp)
async function slipDelkamp() {
    const loaded = await api.getGameState(courtId);
    if (!assignedHoldkampGameId || !banebindingKanSkiftes()) return;
    const p1 = loaded.player1 || {}, p2 = loaded.player2 || {};
    if (!loaded.matchStartTime && !p1.score && !p2.score && !p1.games && !p2.games) {
        await adoptServerReset(loaded);
    } else {
        assignedHoldkampGameId = null;
        activeTeamMatch = null;
        gameState.setsToWin = 2; // golden set hørte til delkampen
        const tilknyttet = document.getElementById('holdkampAssigned');
        if (tilknyttet) tilknyttet.style.display = 'none';
        runServerSync('poll');
    }
}

// Er banen bundet til en delkamp, der er i gang?
function holdkampIGang() {
    return !!assignedHoldkampGameId && kampIGang();
}

async function refreshHoldkampPanel() {
    // Panelet afbinder delkampen (og sætter golden set tilbage til 2 sæt) —
    // aldrig midt i en kamp
    if (holdkampIGang()) return;
    try {
        const matches = await api.getActiveTeamMatches();
        const hasPending = (matches || []).some(tm => (tm.games || []).some(g => g.status === 'pending'));
        if (!hasPending) return;

        assignedHoldkampGameId = null;
        gameState.setsToWin = 2;
        const panel = document.getElementById('holdkampPanel');
        const select = document.getElementById('holdkampGameSelect');
        const assignBtn = document.getElementById('assignHoldkampBtn');
        const assignedDiv = document.getElementById('holdkampAssigned');

        // Reset panel to selection state
        assignedDiv.style.display = 'none';
        document.getElementById('holdkampMatchSelect').style.display = '';
        select.style.display = '';
        assignBtn.style.display = '';

        populateHoldkampMatchSelect(matches);
        panel.style.display = 'block';
    } catch (error) {
        console.error('Failed to refresh holdkamp panel:', error);
    }
}

// ── QR match-session lock ────────────────────────────────────────────────────

function getDeviceTokenPayload() {
    const dt = sessionStorage.getItem('deviceToken');
    if (!dt) return null;
    try { return JSON.parse(atob(dt.split('.')[1])); } catch { return null; }
}

function isMatchSessionToken() {
    const p = getDeviceTokenPayload();
    return p && p.tokenType === 'match_session';
}

function showQrSessionExpired(titel = 'Kamp Afsluttet', tekst = 'Banen er ryddet eller overtaget.<br>Scan QR-koden igen for at tælle næste kamp.') {
    // Fjern eksisterende overlay hvis det allerede vises
    const existing = document.getElementById('qrSessionExpiredOverlay');
    if (existing) return;
    adgangSlut = true;

    const overlay = document.createElement('div');
    overlay.id = 'qrSessionExpiredOverlay';
    overlay.style.cssText = `
        position: fixed; inset: 0; z-index: 9999;
        background: rgba(0,0,0,0.92);
        display: flex; flex-direction: column;
        align-items: center; justify-content: center;
        text-align: center; padding: 32px;
        font-family: inherit; color: #fff;
    `;
    overlay.innerHTML = `
        <svg viewBox="0 0 24 24" fill="rgba(255,255,255,0.85)" style="width: clamp(60px,14vw,110px); height: clamp(60px,14vw,110px); margin-bottom: 24px;"><g transform="translate(0 1.2)"><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-33 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(33 12 14.5)"/><rect x="9.4" y="14.3" width="5.2" height="1.7" rx="0.85"/><path d="M9.7 16.6h4.6v0.5a2.3 2.3 0 0 1-4.6 0z"/></g></svg>
        <h1 style="font-family: 'Bebas Neue', sans-serif; letter-spacing: 0.05em; font-size: clamp(1.8em,6vw,3em); margin-bottom: 16px; color: #fff;">${titel}</h1>
        <p style="font-size: clamp(1em,3vw,1.4em); color: var(--text-muted, rgba(255, 255, 255, 0.62)); max-width: 400px; line-height: 1.6;">
            ${tekst}
        </p>
    `;
    document.body.appendChild(overlay);

    // Deaktiver alle knapinteraktioner
    document.querySelectorAll('button').forEach(b => b.disabled = true);
}

// Fejl går videre til resultatkøen (sendResultater), som prøver igen
async function reportHoldkampResult(winnerTeam, setScores, teamMatchId, gameId) {
    await api.updateTeamMatchGame(teamMatchId, gameId, { status: 'finished', winnerTeam, setScores });
}

// ==================== TOURNAMENT (Planlagte kampe) — passiv modtagelse ====================

// Tildelinger sker fra admin baneoversigt. Court populerer kun gameState når sync-loopet
// detekterer at en planlagt kamp er aktiv på denne bane, og rapporterer resultatet
// tilbage når kampen afsluttes.

function turneringSideNavne(match) {
    return [
        [match.side1_player1 || 'Spiller 1', match.side1_player2 || 'Makker 1'],
        [match.side2_player1 || 'Spiller 2', match.side2_player2 || 'Makker 2']
    ];
}

function applyTournamentMatchToCourt(match) {
    const isDoubles = !!match.doubles;
    const [side1, side2] = turneringSideNavne(match);
    // Genindlæst midt i (eller efter) kampen: behold navnene, hvor de står (se applyHoldkampGameToState)
    const fortsaetter = kampStartet() && sideOrientering(side1, side2) !== null;
    if (!fortsaetter) {
        gameState.player1.name = side1[0];
        gameState.player2.name = side2[0];
        if (isDoubles) {
            gameState.player1.name2 = side1[1];
            gameState.player2.name2 = side2[1];
        }
    }
    gameState.isDoubles = isDoubles;
    gameState.setsToWin = 2; // turneringskampe er altid bedst af 3
    brugDommerValg(match.dommer);
    // Tildeling betragtes som aktiv — saa saveGameState ikke nedgraderer
    // courts.is_active til false naar admin lige har aktiveret banen.
    gameState.isActive = true;
    // Frisk tildeling — eventuelt tidligere swap-flag nulstilles
    if (!fortsaetter) gameState.sidesManuallySwitched = false;
    updateDisplay();
    saveGameState();
}

// Admin har byttet banens kamp (eller taget den af), før der blev talt (rest af
// nr. 105). Før fulgte tabletten kun navnene og blev ved den gamle kamp og dens
// single/double, til den blev genindlæst. Kun når tabletten står helt i ro: ingen
// kamp i gang, ingen pause, dialog eller gemning undervejs, og ikke "ser med"/QR.
function banebindingKanSkiftes() {
    const p1 = gameState.player1, p2 = gameState.player2;
    return !serMed && !isMatchSessionToken() && !kampStartet() && !gameState.matchCompleted &&
        !p1.score && !p2.score && !p1.games && !p2.games &&
        !(gameState.setScoresHistory || []).length && !gameState.restBreakActive &&
        !_kampSlutVist && !_fortsaetSpoerges && !resultForm.open &&
        !isSaving && !pendingSave && !saveTimeout;
}

// Ny kamp på banen: som en første tildeling, men fra en tom kamp, så intet fra
// den gamle hænger ved (fx makkerens navn, når en double byttes til en single)
function bindOmTilTurneringskamp(match, turnering) {
    const [side1, side2] = turneringSideNavne(match);
    assignedTournamentMatchId = match.id;
    activeTournament = turnering;
    nulstilKamp({ navne: { p1: side1[0], p1b: side1[1], p2: side2[0], p2b: side2[1] }, isDoubles: !!match.doubles });
    applyTournamentMatchToCourt(match);
}

// Banen har ingen turneringskamp mere (W.O. og ryddet, eller taget af): glem
// koblingen og vis banen, som serveren har den — en tom bane som efter "Nulstil"
async function slipTurneringskamp() {
    const loaded = await api.getGameState(courtId);
    if (!assignedTournamentMatchId || !banebindingKanSkiftes()) return;
    const p1 = loaded.player1 || {}, p2 = loaded.player2 || {};
    if (!loaded.matchStartTime && !p1.score && !p2.score && !p1.games && !p2.games) {
        await adoptServerReset(loaded);
    } else {
        assignedTournamentMatchId = null;
        activeTournament = null;
        runServerSync('poll');
    }
}

async function reportTournamentResult(winnerTeam, setScores, tournamentId, matchId) {
    await api.updateTournamentMatch(tournamentId, matchId, { status: 'finished', winnerTeam, setScores });
}
