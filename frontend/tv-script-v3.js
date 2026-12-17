// TV Display Script V3 - Minimalist layout with set score boxes
const api = window.BadmintonAPI;

const urlParams = new URLSearchParams(window.location.search);
const courtId = parseInt(urlParams.get('id') || urlParams.get('court')) || 1;

let refreshInterval = null;
let slideshowInterval = null;
let screensaverAnimFrame = null;
let currentSlideIndex = 0;
let isShowingSlideshow = false;
let cachedSponsorImages = [];
let cachedCourtBanners = [];      // bane-bannere for netop denne bane, i visningsrækkefølge
let currentBannerIndex = 0;
let bannerInterval = null;
let cachedSlideDuration = 10000;
let cachedBannerDuration = 20000; // bane-bannerne skifter langsommere end slideshowet
let timerInterval = null;
let isMatchCurrentlyActive = false;
let wasMatchPreviouslyActive = false;
// Logo-lister caches én gang (hold-logoer del C + spiller-logoer C2)
// Holdkamp-binding pr. bane: cachet, så getTeamMatchByCourt ikke kaldes ved
// hvert point-event. _tvByCourtDirty sættes ved ny kamp / assignment / sikkerhedsnet.
let _tvByCourt = null;
let _tvByCourtDirty = true;
let _tvLogos = null;
let _tvPlayerLogos = null;
let _tvClubByName = null;
// Track original player names to keep consistent TV display
let originalPlayer1Name = null;
let originalPlayer1Name2 = null;
let originalPlayer2Name = null;
let originalPlayer2Name2 = null;
let matchStartTime = null;
let matchEndTime = null;
// Rest break timer tracking
let restBreakInterval = null;
let localRestBreakSecondsLeft = 0;
let restBreakEndAt = 0; // vægur-anker (ms): pausens forventede sluttidspunkt
let isRestBreakActive = false;
let wasRestBreakActive = false; // Track previous rest break state
// Cache scores we see during gameplay as fallback until database history updates
// null = sættet er endnu ikke observeret (skelnes fra en ægte score på 0,
// så fx et sæt tabt 0-21 vises som "0" og ikke "-")
let cachedSetScores = {
    team1: { set1: null, set2: null, set3: null },
    team2: { set1: null, set2: null, set3: null }
};
// QR counter — kun aktiv i klub-mode; vises når banen er ledig, gemmes når kampen starter
let qrCounterEnabled = false;
let qrCounterObjectUrl = null; // blob-URL til den senest hentede QR-kode
let qrCounterVisible = false;
let qrCounterMode = null; // 'idle' | 'resume' | 'finished' | 'planner' (+ '|nøgle') | null
// Hent QR-koden igen ved næste visning, selv i samme tilstand ('reset'-event og
// 5-minutters-sikkerhedsnettet) — den viste står, til den nye er hentet
let qrGenhent = false;
let qrHentNr = 0; // kun det nyeste QR-svar må skifte billedet

// U9-halvbane (docs/u9-halvbaner.md): er banen delt i 3A/3B, viser TV'et
// begge kampe (tv-delt.js) i stedet for den almindelige visning
async function startDeltHvisHalvbane() {
    if (!window.TvDelt || !window.Halvbaner || Halvbaner.erHalvB(courtId)) return false;
    let settings;
    try { settings = await api.getSettings(); } catch { return false; }
    if (!Halvbaner.erDelt(courtId, settings) || !Halvbaner.erGyldigBane(courtId, settings)) return false;
    let qrIMode = false;
    try { qrIMode = !!(await (await fetch('/api/mode')).json()).qrCounter; } catch { /* ingen QR, til siden genindlæses */ }
    // Spejlvendt sættes pr. skærm under Adgangslinks (TV'et i den modsatte ende
    // af banen bruger samme link). ?spejl=1 i adressen virker også (uden link).
    let spejlAdmin = false;
    try {
        spejlAdmin = !!(await api.request(`/screens/mit-spejl?navn=${encodeURIComponent(SKAERM_NAVN)}&klientId=${encodeURIComponent(SKAERM_ID)}`,
            { timeout: 5000 }, 1)).spejlvendt;   // ét forsøg: livstegnet retter det alligevel
    } catch { /* uden svar: ikke spejlvendt — livstegnet retter det */ }
    tvSpejlAktiv = urlParams.get('spejl') === '1' || spejlAdmin;
    window.TvDelt.start({
        court: courtId,
        settings,
        spejl: tvSpejlAktiv,
        qrTilladtAfToken: urlParams.get('qr') !== '0',
        qrIMode
    });
    tvDeltAktiv = true;
    startSkaermStatus();
    startAutoOpdatering();
    return true;
}
let tvDeltAktiv = false;
let tvSpejlAktiv = false;   // vises den delte U9-visning spejlvendt lige nu?

// Initialize
document.addEventListener('DOMContentLoaded', async function() {
    if (await startDeltHvisHalvbane()) return;
    // Sikkerhedsnet, hvis SSE var nede (eller indstillingerne ikke kunne hentes
    // ved opstart), da banen blev delt: tjek hvert minut og skift visning
    if (window.Halvbaner && !Halvbaner.erHalvB(courtId)) {
        setInterval(async () => {
            try { if (Halvbaner.erDelt(courtId, await api.getSettings())) location.reload(); } catch { /* næste minut */ }
        }, 60000);
    }
    await initializeTVDisplay();
    setupPlayerNameAutoFit();
    // Marquee-funktionen er midlertidigt slaaet fra mens UX'en revurderes.
    // Navnene vises som fornavn (NameDisplay.visningsnavne) — efternavnet
    // vises derfor ikke, saa laenge marqueen er slaaet fra.
    // setupPlayerNameMarquee();
    loadCourtData();
    startAutoRefresh();
    startLocalTimer();
    startSkaermStatus();
    // Admin → Livestream → "Vis kamera på TV'et" (kun på en Badminton TV-PC)
    if (window.KameraVisning) window.KameraVisning.start({ skaermNavn: SKAERM_NAVN, kiosk: !!KIOSK_VERSION });
    startAutoOpdatering();
    // Sponsorer/logoer/settings/tema opdateres nu via SSE-config-events (push).
    // Et langsomt sikkerhedsnet (5 min) selvheler ved missede events (SSE-
    // reconnect-huller) og fanger super-admins centrale logo-ændringer, som
    // ikke pushes pr. tenant. Erstatter den gamle 10 s-sponsor-timer.
    setInterval(() => {
        refreshSponsorSettings();
        invalidateTvLogoCache();
        _tvByCourtDirty = true; // genhent også holdkamp-bindingen som sikkerhedsnet
        qrGenhent = true;       // og QR-koden (et misset 'reset'-event må ikke efterlade en død QR)
        scheduleCourtDataLoad();
    }, 5 * 60 * 1000);
});

// Nulstil logo-caches så de hentes på ny ved næste render (fx efter et
// 'logos'-config-event eller sikkerhedsnettets tick).
function invalidateTvLogoCache() {
    _tvLogos = null;
    _tvPlayerLogos = null;
    _tvClubByName = null;
}

// Reager på et SSE config-event (hjælpe-data ændret et andet sted end game-state)
async function handleTvConfigEvent(scope) {
    if (scope === 'kamera-visning') {
        if (window.KameraVisning) window.KameraVisning.tjek();
    } else if (scope === 'sponsors') {
        await refreshSponsorSettings();
    } else if (scope === 'logos') {
        invalidateTvLogoCache();
        scheduleCourtDataLoad(); // gen-render med friske logoer
    } else if (scope === 'theme') {
        if (window.loadTheme) await window.loadTheme();
    } else if (scope === 'settings') {
        // hideTvQr / courtCount kan være ændret — genlæs settings + gen-render
        try {
            const settings = await api.getSettings();
            // Banen er delt i U9-halvbaner: skift til den delte visning
            if (window.Halvbaner && Halvbaner.erDelt(courtId, settings) && !Halvbaner.erHalvB(courtId)) {
                location.reload();
                return;
            }
            const qrParam = urlParams.get('qr');
            qrCounterEnabled = !!(await (await fetch('/api/mode')).json()).qrCounter
                && qrParam !== '0' && !settings.hideTvQr;
        } catch {}
        scheduleCourtDataLoad();
    }
}

async function initializeTVDisplay() {
    document.getElementById('courtNumber').textContent = courtId;

    // Spørg backend om QR-counter funktionen er tilgængelig (kun i klub-mode).
    // Ud over mode-flaget kan tokenet have slået QR fra via admin-siden;
    // det flag kommer med som &qr=0/1 på URL'en fra /t/:token redirect.
    const qrParam = urlParams.get('qr');
    const qrAllowedByToken = qrParam !== '0'; // default ON hvis param mangler (fx direkte TV-adgang)
    try {
        const modeResp = await fetch('/api/mode');
        const modeData = await modeResp.json();
        qrCounterEnabled = !!modeData.qrCounter && qrAllowedByToken;
    } catch (e) {
        qrCounterEnabled = false;
        // Kiosk-PC'en kan nå at åbne siden, før nettet er klar: uden et nyt
        // forsøg stod TV'et uden QR-kode resten af dagen
        hentQrTilladelseIgen(qrAllowedByToken);
    }

    try {
        // Ét getSettings-kald (før: to back-to-back) — bruges til både QR-flag
        // og bane-validering.
        const settings = await api.getSettings();
        if (settings.hideTvQr) qrCounterEnabled = false;

        const courtCount = settings.courtCount;
        if (courtId < 1 || courtId > courtCount) {
            document.querySelector('.tv-container').innerHTML = `
                <div style="display: flex; align-items: center; justify-content: center; height: 100vh; flex-direction: column; gap: 20px;">
                    <h1 style="font-size: 4em; color: var(--color-accent);">Bane ${courtId} Ikke Fundet</h1>
                    <a href="landing.html" style="color: #fff; font-size: 2em; text-decoration: underline;">Tilbage til Landingsside</a>
                </div>
            `;
        }

        await refreshSponsorSettings();
    } catch (error) {
        console.error('Failed to initialize TV display:', error);
    }
}

// /api/mode svarede ikke ved start: prøv igen hvert 15. sekund, til svaret er
// der, og vis så QR-koden (hideTvQr læses med, som ved start)
const QR_TILLADELSE_RETRY_MS = 15000;
function hentQrTilladelseIgen(qrAllowedByToken) {
    setTimeout(async () => {
        try {
            const modeData = await (await fetch('/api/mode')).json();
            let skjult = false;
            try { skjult = !!(await api.getSettings()).hideTvQr; } catch { /* settings følger ved næste config-event */ }
            qrCounterEnabled = !!modeData.qrCounter && qrAllowedByToken && !skjult;
            scheduleCourtDataLoad();
        } catch {
            hentQrTilladelseIgen(qrAllowedByToken);
        }
    }, QR_TILLADELSE_RETRY_MS);
}

// Med SSE er polling kun et sikkerhedsnet; uden SSE polles som hidtil.
// Sikkerhedspollen er 5s (var 15s): selv med vagthunden i LiveUpdates kan en
// forbindelse nå at være tavs et stykke tid, og på en scoreboard er 15s gammel
// stilling meget synligt. 5s koster stadig kun ~1/7 af fallback-lasten.
const FALLBACK_POLL_MS = 2000;
const SAFETY_POLL_MS = 5000;
let liveUpdatesHandle = null;

function startAutoRefresh() {
    startPolling(FALLBACK_POLL_MS);

    if (window.LiveUpdates) {
        liveUpdatesHandle = window.LiveUpdates.connect({
            court: courtId,
            onEvent: (event) => {
                // Config-events (sponsorer/logoer/settings/tema) håndteres målrettet;
                // alt andet er en game-state-poke → hent frisk banestilstand.
                if (event && event.type === 'config') {
                    handleTvConfigEvent(event.scope);
                } else {
                    // 'assignment': admin har (af)tildelt en holdkamp til banen →
                    // genhent bindingen så hold-logoerne opdateres.
                    if (event && event.type === 'assignment') _tvByCourtDirty = true;
                    // 'reset': banen er ryddet, og serveren har slettet banens
                    // QR-token. Stod TV'et allerede på "ledig" (admin nulstillede en
                    // tom bane, eller en QR-telefon trykkede "Ryd banen"), skiftede
                    // tilstanden ikke, og den gamle, døde QR-kode blev stående
                    // resten af dagen — "Ugyldigt eller deaktiveret adgangslink"
                    // ved scanning. Hent den igen
                    if (event && event.type === 'reset') qrGenhent = true;
                    scheduleCourtDataLoad();
                }
            },
            onStateChange: (connected) => startPolling(connected ? SAFETY_POLL_MS : FALLBACK_POLL_MS)
        });
    }
}

let _pollTimeout = null;
let _currentPollMs = null;

function stopPolling() {
    if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
    if (_pollTimeout) { clearTimeout(_pollTimeout); _pollTimeout = null; }
}

function startPolling(ms) {
    // Uændret interval? Lad den køre. onStateChange kan fyre gentagne gange mens
    // EventSource forsøger at genforbinde — og genstartede vi timeren hver gang,
    // ville pollen blive nulstillet igen og igen og i værste fald aldrig fyre.
    if (_currentPollMs === ms && (refreshInterval || _pollTimeout)) return;
    _currentPollMs = ms;
    stopPolling();

    // Spredning: efter et fælles udfald starter alle skærme deres interval i
    // præcis samme sekund og rammer så serveren som en mur. Et tilfældigt offset
    // fordeler dem ud over intervallet.
    const offset = Math.floor(Math.random() * Math.min(ms, 2000));
    _pollTimeout = setTimeout(() => {
        _pollTimeout = null;
        scheduleCourtDataLoad();
        refreshInterval = setInterval(scheduleCourtDataLoad, ms);
    }, offset);
}

// Saml hurtige SSE-events/poll-ticks til een fetch ad gangen — kommer der
// events mens en fetch koerer, hentes der praecis een gang til bagefter
let _loadRunning = false;
let _loadPending = false;
let _loadStartedAt = 0;
let _loadGeneration = 0;
// Ingen hentning tager så lang tid (alle kald har timeout) — hænger en alligevel,
// opgives den, så én fastlåst hentning ikke fryser stillingen resten af dagen
const LOAD_STUCK_MS = 45000;
async function scheduleCourtDataLoad() {
    if (_loadRunning && Date.now() - _loadStartedAt < LOAD_STUCK_MS) {
        _loadPending = true;
        return;
    }
    if (_loadRunning) console.warn('Hentning hang i over 45 s — starter forfra');
    const generation = ++_loadGeneration;
    _loadRunning = true;
    _loadStartedAt = Date.now();
    try {
        await loadCourtData();
    } finally {
        // En opgivet hentning der alligevel bliver færdig, må ikke røre flagene
        if (generation !== _loadGeneration) return;
        _loadRunning = false;
        if (_loadPending) {
            _loadPending = false;
            scheduleCourtDataLoad();
        }
    }
}

// TV'ets rækkefølge (originalPlayer1 øverst, originalPlayer2 nederst) holdes
// ajour ved HVER opdatering. Før blev den husket én gang, da TV'et opdagede
// kampen — men banen er "aktiv", før navnene er skrevet ind, så TV'et huskede
// fx "Spiller 1"/"Spiller 2", og sæt-historikken (gemt med de rigtige navne)
// blev vendt om: vinderen af 1. sæt stod som taber.
//
// Reglerne:
// - Samme to spillere (også efter "Skift side", før eller under kampen):
//   rækkefølgen står fast — navnene må ikke hoppe op og ned på TV'et.
// - Ét navn rettet: den uændrede spiller beholder sin række.
// - Nye spillere (ny kamp / navnene skrevet ind / TV'et genstartet): sæt 1's
//   sider, hvis et sæt er spillet, ellers de nuværende.
// Sæt-scorerne vendes efter navn (orientSetScore), så de passer uanset rækkefølge.
// Er navnene ens på begge sider ("Emil" mod "Emil"), kan de ikke afgøre noget —
// så står den side, der begyndte som player1, øverst, og serverens sidesSwapped
// siger, hvor den står nu (nr. 28; se sidernByttet).
function laesOprindeligeSider(gameState) {
    const p1 = gameState.player1, p2 = gameState.player2;
    const saet = (a, b) => {
        originalPlayer1Name = a.name;
        originalPlayer1Name2 = a.name2 || null;
        originalPlayer2Name = b.name;
        originalPlayer2Name2 = b.name2 || null;
    };
    const o1 = originalPlayer1Name, o2 = originalPlayer2Name;

    if (o1 !== null && o2 !== null) {
        if (p1.name === o1 && p2.name === o2) return saet(p1, p2);
        if (p1.name === o2 && p2.name === o1) return saet(p2, p1);
        if (p1.name === o1 || p2.name === o2) return saet(p1, p2);
        if (p1.name === o2 || p2.name === o1) return saet(p2, p1);
    }

    const h = gameState.setScoresHistory;
    const foerste = Array.isArray(h) && h[0] && typeof h[0] === 'object' && h[0].player1Name ? h[0] : null;
    const sammePar = foerste &&
        ((foerste.player1Name === p1.name && foerste.player2Name === p2.name) ||
         (foerste.player1Name === p2.name && foerste.player2Name === p1.name));
    if (sammePar) {
        return saet({ name: foerste.player1Name, name2: foerste.player1Name2 },
                    { name: foerste.player2Name, name2: foerste.player2Name2 });
    }
    saet(p1, p2);
}

// Ens navne på begge sider: navnene kan ikke skille siderne ad
const ensNavne = (gs) => !!(gs && gs.player1 && gs.player2) && gs.player1.name === gs.player2.name;

// Står player2 øverst på tavlen (siderne byttet i forhold til TV'ets rækkefølge)?
function sidernByttet(gs) {
    if (ensNavne(gs) && typeof gs.sidesSwapped === 'boolean') return gs.sidesSwapped;
    return !!originalPlayer1Name && gs.player1.name === originalPlayer2Name;
}

function startLocalTimer() {
    // 500 ms-tick så et sekundskifte aldrig springes over ved interval-jitter;
    // DOM'en opdateres kun når det viste tal faktisk ændrer sig
    timerInterval = setInterval(function() {
        if (isMatchCurrentlyActive) {
            updateTimerDisplay();
        }
        updatePlannerCountdown(); // no-op uden planner-runde; skriver kun ved ændring
    }, 500);
}

/* ── Skærm-status (admin → Adgangslinks) ──
   Livstegn hvert 20. sekund med skærmens navn (kiosk-PC'en sætter ?skaerm= fra
   sin config-fil) og hændelser siden sidst:
   - 'frys': browseren stod stille (et 1-sekunds-tik kom over 5 sek. for sent)
   - 'net':  livstegnene kunne ikke nå serveren (fra første fejl til næste succes)
   Så kan en skærm, der "går i stå", undersøges uden at køre ud til den. */
const SKAERM_NAVN = (urlParams.get('skaerm') || '').slice(0, 60);
// Badminton TV-PC'ens version (kiosk-PC'en sætter ?kioskversion=), så admin kan
// følge den automatiske opdatering
const KIOSK_VERSION = (urlParams.get('kioskversion') || '').slice(0, 30);
// Samme id efter genindlæsning (ny version, frys-vagt): ellers dukkede skærmen
// op som en ny skærm hver gang, og den gamle stod tilbage med rød lampe
const SKAERM_ID = (() => {
    const nyt = 'tv-' + Math.random().toString(36).slice(2, 10);
    try {
        const gemt = localStorage.getItem('btSkaermId');
        if (gemt && /^tv-[a-z0-9]{6,12}$/.test(gemt)) return gemt;
        localStorage.setItem('btSkaermId', nyt);
    } catch { /* privat vindue — så et nyt id pr. indlæsning */ }
    return nyt;
})();
const SKAERM_INTERVAL_MS = 20000;
let _sidsteDataOk = null;
let _skaermHaendelser = [];
let _netFejlFra = null;

/* ── Automatisk opdatering ──
   Et TV kører hele dagen og indlæser ellers først en ny version, når PC'en
   genstarter. Hvert 5. minut (med tilfældigt forskud, så hallens skærme ikke
   spørger samtidig) hentes tv-v3.html, og dens ?v=-numre sammenlignes med dem,
   siden kører med — er et bumpet, er der deployet en ny version. Siden
   genindlæses kun, når banen er ledig (ingen kamp, heller ikke en afsluttet,
   der ikke er ryddet, og ingen pause), så en kamp aldrig afbrydes. */
const OPDATERING_INTERVAL_MS = 5 * 60 * 1000;

function versionsSignatur(urls) {
    return urls.filter(u => /[?&]v=/.test(u)).map(u => u.replace(/^\.?\//, '')).sort().join(' ');
}

function egenSignatur() {
    const urls = [...document.querySelectorAll('script[src], link[href]')]
        .map(el => el.getAttribute('src') || el.getAttribute('href'));
    return versionsSignatur(urls);
}

let _ventendeVersion = null;

async function tjekNyVersion() {
    try {
        const res = await fetch('/tv-v3.html', { cache: 'no-store' });
        if (!res.ok) return;
        const html = await res.text();
        const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]);
        const ny = versionsSignatur(urls);
        _ventendeVersion = ny && ny !== egenSignatur() ? ny : null;
        genindlaesHvisLedig();
    } catch (e) { /* intet net — prøv igen næste gang */ }
}

function genindlaesHvisLedig() {
    if (!_ventendeVersion || isMatchCurrentlyActive || isRestBreakActive) return;
    if (tvDeltAktiv && window.TvDelt.kampIGang()) return;
    // Ikke midt i en kameravisning (den kommer ellers igen efter genindlæsningen, men blinker)
    if (document.documentElement.classList.contains('kamera-visning-aaben')) return;
    // Kun ét forsøg pr. ny version: serverer en cache stadig den gamle side
    // efter genindlæsningen, må TV'et ikke genindlæse i ring
    try {
        if (sessionStorage.getItem('tvGenindlaestFor') === _ventendeVersion) return;
        sessionStorage.setItem('tvGenindlaestFor', _ventendeVersion);
    } catch (e) { return; }
    console.log('[TV V3] Ny version deployet — genindlæser, mens banen er ledig');
    location.reload();
}

function startAutoOpdatering() {
    setTimeout(() => {
        tjekNyVersion();
        setInterval(tjekNyVersion, OPDATERING_INTERVAL_MS);
    }, Math.floor(Math.random() * OPDATERING_INTERVAL_MS));
}

function startSkaermStatus() {
    // Frys-vagt: tikker hvert sekund og måler med det monotone ur. En skjult
    // fane bremses bevidst af browseren — det er ikke en frysning.
    let sidsteTik = performance.now();
    let sidsteTikKl = Date.now();
    let varSkjult = document.hidden;
    setInterval(() => {
        // Hjerteslag til kiosk-PC'ens browser-vagt (læses via Chromiums lokale
        // fejlsøgningsport): står det stille, genstartes browseren
        window.__btTik = Date.now();
        const nu = performance.now();
        const hul = nu - sidsteTik;
        if (hul > 5000 && !document.hidden && !varSkjult) {
            _skaermHaendelser.push({ type: 'frys', fra: sidsteTikKl, sek: Math.round(hul / 1000) });
        }
        sidsteTik = nu;
        sidsteTikKl = Date.now();
        varSkjult = document.hidden;
    }, 1000);

    // Billed-hjerteslag til browser-vagten: sættes kun, når browseren faktisk
    // tegner et billede (ét pr. sekund er nok — ikke 60). Hænger grafikken
    // (eller skærmudgangen), mens JavaScript kører videre, står __btTik ikke
    // stille — men det gør dette, og vagten genstarter browseren, så TV'et
    // ikke står frosset.
    setInterval(() => requestAnimationFrame(() => { window.__btBillede = Date.now(); }), 1000);

    sendLivstegn();
    setInterval(sendLivstegn, SKAERM_INTERVAL_MS);
}

async function sendLivstegn() {
    const haendelser = _skaermHaendelser.slice(0, 10);
    try {
        const svar = await api.sendScreenHeartbeat({
            klientId: SKAERM_ID,
            navn: SKAERM_NAVN,
            bane: courtId,
            version: (document.querySelector('script[src*="tv-script-v3.js"]')?.src.split('v=')[1] || ''),
            kioskVersion: KIOSK_VERSION,
            // Hvornår siden blev indlæst — skifter den efter et hul, er TV'et
            // startet forfra (genstart), og det ses i admins hændelseslog
            sideStartet: Math.round(performance.timeOrigin),
            dataAlderSek: (() => { const ok = tvDeltAktiv ? window.TvDelt.sidsteDataOk() : _sidsteDataOk; return ok ? Math.round((Date.now() - ok) / 1000) : null; })(),
            haendelser
        });
        _skaermHaendelser = _skaermHaendelser.slice(haendelser.length);
        // Admin har slået "Spejlvendt" til/fra for denne skærm: tegn om
        if (tvDeltAktiv && svar && typeof svar.spejlvendt === 'boolean'
            && (urlParams.get('spejl') === '1' || svar.spejlvendt) !== tvSpejlAktiv) {
            location.reload();
            return;
        }
        if (_netFejlFra) {
            // Forbindelsen er tilbage — meld hullet med det samme, men kun hvis
            // det varede mindst et minut (ét tabt livstegn er et wifi-hik eller
            // en server-genstart, ikke noget admin skal advares om)
            const hul = Date.now() - _netFejlFra;
            _netFejlFra = null;
            if (hul >= 60000) {
                _skaermHaendelser.push({ type: 'net', fra: Date.now() - hul, til: Date.now() });
                sendLivstegn();
            }
        }
    } catch (e) {
        // Et 4xx-svar (fx 401) betyder, at serveren kunne nås — timeout,
        // netværksfejl og 5xx (server/Cloudflare nede) er et hul i forbindelsen
        if ((!e.status || e.status >= 500) && !_netFejlFra) _netFejlFra = Date.now();
        // Hold køen kort, hvis serveren er væk længe
        if (_skaermHaendelser.length > 30) _skaermHaendelser = _skaermHaendelser.slice(-30);
    }
}

/* ── Kamp-timer: server-forankret og monotonisk ──
   TV'ets eget ur kan være skævt ift. serverens (og tælleren, der startede
   kampen) — så i stedet for at regne "lokal tid minus starttid" ankres
   visningen i serverens elapsedSeconds og tælles videre lokalt med
   performance.now(), som er monotonisk og ikke kan hoppe. Re-ankres kun
   ved drift > 1,5 sek. så tallet ikke flimrer ved hver dataopdatering. */
let timerAnchor = null; // { base: sekunder, at: performance.now(), frozen: bool }

function anchoredElapsedSeconds() {
    if (!timerAnchor) return null;
    if (timerAnchor.frozen) return Math.max(0, Math.floor(timerAnchor.base));
    return Math.max(0, Math.floor(timerAnchor.base + (performance.now() - timerAnchor.at) / 1000));
}

function syncTimerAnchor(gameState) {
    if (!gameState.matchStartTime) {
        timerAnchor = null;
        return;
    }
    let serverElapsed = (typeof gameState.elapsedSeconds === 'number') ? gameState.elapsedSeconds : null;
    if (serverElapsed === null) {
        // Ældre backend uden elapsedSeconds — fald tilbage til dato-math, men clamp ≥ 0
        const end = gameState.matchEndTime ? new Date(gameState.matchEndTime) : new Date();
        serverElapsed = Math.max(0, (end - new Date(gameState.matchStartTime)) / 1000);
    }
    const frozen = !!gameState.matchEndTime;
    if (timerAnchor && timerAnchor.frozen === frozen && !frozen) {
        const local = anchoredElapsedSeconds();
        if (local !== null && Math.abs(local - serverElapsed) <= 1.5) return; // behold glat lokal tælling
    }
    timerAnchor = { base: serverElapsed, at: performance.now(), frozen };
}

let _lastTimerText = null;
function updateTimerDisplay() {
    const timerElement = document.getElementById('timerDisplay');
    if (!timerElement) return;

    // Resultat-snapshot efter rydning har ingen kamptid — vis ingen tid
    // (headeren siger bare "AFGJORT") i stedet for 00:00
    if (!timerAnchor && document.querySelector('.tv-container.afgjort')) {
        if (_lastTimerText !== '') {
            _lastTimerText = '';
            timerElement.textContent = '';
        }
        return;
    }

    const elapsedSeconds = anchoredElapsedSeconds() ?? 0;

    const hours = Math.floor(elapsedSeconds / 3600);
    const minutes = Math.floor((elapsedSeconds % 3600) / 60);
    const seconds = elapsedSeconds % 60;

    const text = hours > 0
        ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
        : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

    // Timeren tikker hvert 500 ms, men tallet ændrer sig kun hvert sekund —
    // skriv kun til DOM når teksten faktisk skifter (undgår unødig reflow).
    if (text !== _lastTimerText) {
        _lastTimerText = text;
        timerElement.textContent = text;
    }
}

// Tæller på hinanden følgende fetch-fejl. Ét blip (fx flaky hal-wifi) må ikke
// rive stillingen ned og skifte til sponsor-slideshow — vi beholder sidste
// kendte skærmbillede og viser en diskret "forbindelse mistet"-badge, indtil
// flere forsøg i træk fejler.
//
// To trin, så et lille udfald ikke giver et stort udslag på skærmen:
//   1. Første fejl: kun det lille mærke i hjørnet. Stillingen står urørt.
//   2. Et længere udfald (mindst to fejl i træk OG 30 s uden data): var der en
//      kamp på banen, bliver stillingen stående, nedtonet, med en tydelig
//      besked om, hvornår den er fra. Før skiftede TV'et til sponsorer eller
//      "LEDIG" — på en bane, hvor kampen stadig blev spillet. Kun en bane
//      uden kamp går til sponsorer/"LEDIG" som før.
let _loadFailCount = 0;
const LOAD_FAILS_BEFORE_TRIN2 = 2;
// De 30 s: før var det 4 fejl i træk (~8 s), så alle TV'er skiftede midt i
// kampene ved hver deploy, mens backenden genstartede.
const OFFLINE_MS_BEFORE_TRIN2 = 30000;
// Var der en kamp på banen (i gang, eller navne sat på), sidst der kom data?
let _kampVedSidsteData = false;

async function loadCourtData() {
    try {
        const gameState = await api.getGameState(courtId);

        _sidsteDataOk = Date.now(); // til skærm-status (dataAlderSek)
        // Succesfuldt hentet — nulstil fejltæller og skjul evt. forbindelsesbadge
        _loadFailCount = 0;
        setTvConnectionLost(false);

        // Livestream: banens TV-PC sender kameraet — rød ramme og LIVE (tv-v3-styles.css)
        document.body.classList.toggle('tv-live', gameState.livestream === true);

        // Vis kampen paa TV saa snart navne er sat — selv foer is_active flippes,
        // saa holdkamp/turneringskamp/admin-redigering rammer skaermen straks.
        const hasRealPlayerNames =
            (gameState.player1 && gameState.player1.name && gameState.player1.name !== 'Spiller 1') ||
            (gameState.player2 && gameState.player2.name && gameState.player2.name !== 'Spiller 2');

        const isMatchActive = gameState.isActive === true || hasRealPlayerNames;
        _kampVedSidsteData = isMatchActive;

        // Check if there's any game activity OR if a serving player has been selected
        const hasGameActivity =
            gameState.player1.score > 0 ||
            gameState.player2.score > 0 ||
            gameState.player1.games > 0 ||
            gameState.player2.games > 0 ||
            gameState.timerSeconds > 0 ||
            gameState.servingPlayer != null ||  // Serving player selected (singles)
            gameState.servingTeam != null;      // Serving team selected (doubles)

        isMatchCurrentlyActive = isMatchActive && hasGameActivity;

        // Planner-runde, hvor ingen tæller: kun navnene, i fuld bredde
        setPlannerNavneVisning(isMatchActive && !!gameState.planner && !hasGameActivity);
        if (!isMatchCurrentlyActive) genindlaesHvisLedig(); // ventende ny version → nu, banen er ledig

        // Hold-logoer (kun holdkamp-delkampe) — fire-and-forget, fejl skjuler logoer
        updateTvTeamLogos(gameState, isMatchActive);

        if (!isMatchActive) {
            matchStartTime = null;
            matchEndTime = null;
            timerAnchor = null;
            isMatchCurrentlyActive = false;
            wasMatchPreviouslyActive = false;
            hideRestBreak();

            // Når banen netop er ryddet beholder vi resultatet i 5 min — backend
            // leverer et snapshot her indtil det udløber eller en ny kamp overtager.
            // Banen er reelt LEDIG imens, så vis idle-QR'en oven på resultatet:
            // så kan næste par scanne og starte en ny kamp med det samme i stedet
            // for at vente på at snapshottet udløber.
            if (gameState.lastFinishedMatch) {
                showFinishedSnapshot(gameState.lastFinishedMatch);
                showQrCounter('idle');
                return;
            }

            originalPlayer1Name = null;
            originalPlayer1Name2 = null;
            originalPlayer2Name = null;
            originalPlayer2Name2 = null;
            hideMatchFinished();
            updatePlannerDisplay(null, false);
            showSponsorSlideshow();
            showQrCounter('idle');
            return;
        }

        // Detect new match starting
        if (isMatchActive && !wasMatchPreviouslyActive) {
            console.log('[TV V3] New match detected');
            _tvByCourtDirty = true; // ny kamp — genhent holdkamp-bindingen én gang

            // Reset cached scores for new match
            cachedSetScores = {
                team1: { set1: null, set2: null, set3: null },
                team2: { set1: null, set2: null, set3: null }
            };

            // Reset rest break tracker
            wasRestBreakActive = false;

            // Ikke await: loadCourtData er serialiseret (scheduleCourtDataLoad),
            // så et hængende tema-kald her frøs al opdatering af stillingen,
            // mens uret og livstegnet kørte videre
            if (window.loadTheme) {
                window.loadTheme();
            }
            wasMatchPreviouslyActive = true;
        }

        hideSponsorSlideshow();

        laesOprindeligeSider(gameState);

        // Check if players have been swapped
        const playersSwapped = sidernByttet(gameState);

        // Check if match is finished
        // Også en kamp, hvis resultat er tastet ind (afsluttet før tid / walkover)
        const matchFinished = gameState.matchCompleted || gameState.player1.games >= 2 || gameState.player2.games >= 2;

        if (matchFinished) {
            // Tavlen bag resultatboksen skal vise slutstillingen — ellers står
            // sidste sæt fast på den stilling, TV'et nåede at se før matchbolden
            updatePlayerNames(gameState, playersSwapped);
            updateSetScores(gameState, playersSwapped);
            showMatchFinished(gameState, playersSwapped);
            // Runde, udskiftere og banner står også, mens resultatet vises, og
            // headeren viser den samlede kamptid (frosset ved kampslut)
            updatePlannerDisplay(gameState.planner, true);
            matchStartTime = gameState.matchStartTime;
            matchEndTime = gameState.matchEndTime;
            syncTimerAnchor(gameState);
            updateTimerDisplay();
            updateCourtBanner();
            // Kampen er afgjort men banen ikke ryddet: vis "SCAN FOR NY KAMP"-QR
            // med det samme (kun hvis banen kører i QR-selvbetjening) — så et nyt
            // par kan gå i gang uden at nogen først skal trykke "Ryd bane".
            // Planner-bane: fuld QR, så resultatet kan rettes fra en telefon
            showQrCounter(gameState.planner ? 'planner' : 'finished', plannerQrNoegle(gameState));
            return;
        } else {
            hideMatchFinished();
        }

        // Check for rest break
        // Pausen står på selve tavlen, så bundbjælken og QR'en bliver stående
        if (gameState.restBreakActive) {
            showRestBreak(gameState.restBreakSecondsLeft, gameState.restBreakTitle, gameState, playersSwapped);
        } else {
            hideRestBreak();
        }
        // Aktivt spil: vis kompakt "genoptag"-QR hvis banen kører i QR-selvbetjening.
        // En planner-runde sætter navne på banen, før nogen tæller — der er
        // der ingen QR-session endnu, så vis den fulde QR (tæl eller tast resultat)
        showQrCounter(gameState.planner && !gameState.matchStartTime ? 'planner' : 'resume',
            plannerQrNoegle(gameState));

        // Detect when rest break ends (timer disappears)
        // This is the perfect time to refresh data from database
        // because backend has finished saving setScoresHistory by then
        if (wasRestBreakActive && !gameState.restBreakActive) {
            console.log('[TV V3] Rest break ended. Refreshing data from database to get updated set scores...');

            // Immediately fetch fresh data from database
            setTimeout(async () => {
                try {
                    const freshGameState = await api.getGameState(courtId);
                    console.log(`[TV V3] Fresh data after rest break. setScoresHistory length: ${freshGameState.setScoresHistory?.length || 0}`);

                    // Re-determine swap status
                    const freshPlayersSwapped = sidernByttet(freshGameState);

                    // Update display with fresh data from database
                    updateSetScores(freshGameState, freshPlayersSwapped);
                } catch (error) {
                    console.error('[TV V3] Failed to refresh data after rest break:', error);
                }
            }, 100); // Small delay just to ensure database transaction is committed
        }

        // Track rest break state for next iteration
        wasRestBreakActive = gameState.restBreakActive;

        // Update display elements with v3 layout
        updatePlayerNames(gameState, playersSwapped);
        updateSetScores(gameState, playersSwapped);
        updateServingHighlight(gameState, playersSwapped);
        // badmintonplanner.dk: rundenavn/næste runde i headeren, udskiftere/noter i strip
        updatePlannerDisplay(gameState.planner, hasGameActivity);

        // Update match timing
        matchStartTime = gameState.matchStartTime;
        matchEndTime = gameState.matchEndTime;
        syncTimerAnchor(gameState);

        updateTimerDisplay();
        updateCourtBanner();
    } catch (error) {
        console.error('Failed to load court data:', error);
        // Data blev hentet lige nu — fejlen er i visningen, ikke forbindelsen.
        // Den må ikke vise "Forbindelse mistet" eller skifte til sponsorer.
        if (_sidsteDataOk && Date.now() - _sidsteDataOk < 2000) return;
        _loadFailCount++;
        const laengereUdfald = _loadFailCount >= LOAD_FAILS_BEFORE_TRIN2 &&
            Date.now() - (_sidsteDataOk || 0) >= OFFLINE_MS_BEFORE_TRIN2;
        // Trin 2 med en kamp på banen: behold stillingen, nedtonet og mærket
        const beholdStilling = laengereUdfald && !!_sidsteDataOk && _kampVedSidsteData;
        setTvConnectionLost(true, beholdStilling);
        // Trin 2 uden kamp (tom bane, eller et afgjort resultat): sponsorer/"LEDIG"
        if (laengereUdfald && !beholdStilling) showSponsorSlideshow();
    }
}

// "Forbindelse mistet" på TV — bygges on demand, så den ikke kræver ændringer
// i tv-v3.html. Udseendet ligger i tv-v3-styles.css (#tvConnectionBadge).
//   lost:      det lille mærke i hjørnet
//   udenData:  længere udfald midt i en kamp — body.tv-uden-data toner
//              stillingen ned, og mærket bliver til en tydelig besked med
//              klokkeslættet for den stilling, der vises
let _tvConnBadge = null;
const TV_CONN_IKON = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-0.125em" aria-hidden="true"><path d="M12 3 2 21h20zM12 10v5M12 18h.01"/></svg>';
function setTvConnectionLost(lost, udenData = false) {
    document.body.classList.toggle('tv-uden-data', lost && udenData);
    if (!lost) {
        if (_tvConnBadge) _tvConnBadge.style.display = 'none';
        return;
    }
    if (!_tvConnBadge) {
        _tvConnBadge = document.createElement('div');
        _tvConnBadge.id = 'tvConnectionBadge';
        document.body.appendChild(_tvConnBadge);
    }
    const tekst = udenData && _sidsteDataOk
        ? `Forbindelse mistet <span class="tv-conn-fra">· stillingen er fra kl. ${
            new Date(_sidsteDataOk).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}</span>`
        : 'Forbindelse mistet';
    // Skriv kun til DOM, når teksten skifter (fejlene kommer med få sekunders mellemrum)
    if (_tvConnBadge.dataset.tekst !== tekst) {
        _tvConnBadge.dataset.tekst = tekst;
        _tvConnBadge.innerHTML = `${TV_CONN_IKON} ${tekst}`;
    }
    _tvConnBadge.style.display = 'block';
}

// ---- Hold-logoer på TV (kun holdkamp-delkampe) ----
function tvNormName(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Hvilket hold (1/2) i delkampen tilhører en spiller med dette navn?
function tvTeamForName(name, game) {
    const n = tvNormName(name);
    if (!n) return null;
    const t1 = [game.team1_player1, game.team1_player2].map(tvNormName).filter(Boolean);
    const t2 = [game.team2_player1, game.team2_player2].map(tvNormName).filter(Boolean);
    if (t1.includes(n)) return 1;
    if (t2.includes(n)) return 2;
    return null;
}

// Sæt logo idempotent — skift kun src/visning når værdien ændrer sig (undgå flicker).
function applyTvLogo(img, logo) {
    if (!img) return;
    const url = logo ? logo.url : '';
    if (img.dataset.logoUrl === url) return;
    img.dataset.logoUrl = url;
    if (url) {
        img.src = url;
        img.style.display = '';
    } else {
        img.removeAttribute('src');
        img.style.display = 'none';
    }
}

// Vis hold-logoer (holdkamp) ELLER spiller-logoer (individuelle/turnering) — aldrig begge.
async function updateTvTeamLogos(gameState, isMatchActive) {
    const imgT1 = document.getElementById('team1Logo');
    const imgT2 = document.getElementById('team2Logo');
    const pImgs = {
        1: document.getElementById('player1Logo'),
        12: document.getElementById('player1Logo2'),
        2: document.getElementById('player2Logo'),
        22: document.getElementById('player2Logo2')
    };
    const hideAll = () => {
        applyTvLogo(imgT1, null); applyTvLogo(imgT2, null);
        Object.values(pImgs).forEach(el => applyTvLogo(el, null));
    };

    if (!isMatchActive || !window.LogoMatch) { hideAll(); return; }

    try {
        if (_tvLogos === null) _tvLogos = (await api.getPublicLogos()) || [];
        // Holdkamp-bindingen ændres kun ved tildeling (fyrer et 'assignment'-event)
        // eller ny kamp — hent kun da, brug ellers cachen (før: kald pr. point-event).
        if (_tvByCourtDirty) {
            _tvByCourt = await api.getTeamMatchByCourt(courtId);
            _tvByCourtDirty = false;
        }
        const byCourt = _tvByCourt;

        // Bestem viste venstre/højre spiller (samme swap-logik som updatePlayerNames)
        const playersSwapped = sidernByttet(gameState);
        const left = playersSwapped ? gameState.player2 : gameState.player1;
        const right = playersSwapped ? gameState.player1 : gameState.player2;

        if (byCourt && byCourt.game) {
            // HOLDKAMP → hold-logoer (del C), skjul spiller-logoer
            Object.values(pImgs).forEach(el => applyTvLogo(el, null));
            const game = byCourt.game;
            let leftTeam = tvTeamForName(left.name, game) || tvTeamForName(left.name2, game);
            let rightTeam = leftTeam === 1 ? 2 : (leftTeam === 2 ? 1 : null);
            if (!leftTeam) {
                rightTeam = tvTeamForName(right.name, game) || tvTeamForName(right.name2, game);
                leftTeam = rightTeam === 1 ? 2 : (rightTeam === 2 ? 1 : 1);
                if (!rightTeam) rightTeam = 2;
            }
            applyTvLogo(imgT1, LogoMatch.resolveTeamLogo(byCourt, leftTeam, _tvLogos));
            applyTvLogo(imgT2, LogoMatch.resolveTeamLogo(byCourt, rightTeam, _tvLogos));
            return;
        }

        // INDIVIDUEL/TURNERING → spiller-logoer, skjul hold-logoer
        applyTvLogo(imgT1, null); applyTvLogo(imgT2, null);
        if (_tvPlayerLogos === null) _tvPlayerLogos = (await api.getPlayerLogos()) || [];
        if (_tvClubByName === null) {
            const clubs = (await api.getPlayerClubs()) || [];
            _tvClubByName = {};
            clubs.forEach(c => { if (c && c.name) _tvClubByName[LogoMatch.normalizeName(c.name)] = c.club; });
        }
        const opts = { playerLogos: _tvPlayerLogos, clubByName: _tvClubByName, logos: _tvLogos };
        applyTvLogo(pImgs[1], LogoMatch.resolvePlayerLogo(left.name, opts));
        applyTvLogo(pImgs[12], LogoMatch.resolvePlayerLogo(left.name2, opts));
        applyTvLogo(pImgs[2], LogoMatch.resolvePlayerLogo(right.name, opts));
        applyTvLogo(pImgs[22], LogoMatch.resolvePlayerLogo(right.name2, opts));
    } catch (e) {
        hideAll();
    }
}

// Extract first name (before '/') for doubles display
// Visningsnavne (kun fornavn, forbogstav ved sammenfald) ligger i
// js/name-display.js (window.NameDisplay), saa de kan unit-testes i CI.

// Update player names display
function updatePlayerNames(gameState, playersSwapped) {
    const isDoubles = gameState.isDoubles || false;

    // Determine display players based on swap status
    let displayPlayer1, displayPlayer2;
    if (playersSwapped) {
        displayPlayer1 = gameState.player2;
        displayPlayer2 = gameState.player1;
    } else {
        displayPlayer1 = gameState.player1;
        displayPlayer2 = gameState.player2;
    }

    // VIGTIGT: loadCourtData() poller hver 2s og kalder os hver gang. Hvis vi
    // bare skrev textContent og kaldte cancelAllMarquees ubetinget, ville en
    // igangvaerende 5-sek marquee blive draebt efter ca. 2 sek (= "navnet
    // blinker"). setName skriver kun til DOM hvis navnet faktisk har aendret
    // sig — saa pollingen er en no-op for et stabilt scoreboard.
    let anyChanged = false;
    // setName skriver kun til DOM hvis kilden (fullText) ELLER visningen
    // (displayText) er aendret. Visningen kan aendre sig uden at kilden goer
    // det — fx naar en modstander med samme fornavn kommer til, saa "Anna"
    // bliver til "Anna J." (se NameDisplay.visningsnavne).
    const setName = (el, full, display) => {
        if (!el) return;
        const trimmed = (full || '').trim();
        if (el.dataset.fullText === trimmed && el.dataset.displayText === display) return;

        // Aendret navn → annuller evt. marquee paa netop dette element
        if (el.classList.contains('is-marquee')) {
            el.classList.remove('is-marquee');
            delete el.dataset.marqueeShort;
        }
        el.textContent = display;
        if (trimmed) {
            el.dataset.fullText = trimmed;
            el.dataset.displayText = display;
        } else {
            delete el.dataset.fullText;
            delete el.dataset.displayText;
        }
        anyChanged = true;
    };

    const p1 = document.getElementById('player1Name');
    const p1m = document.getElementById('player1Name2');
    const p2 = document.getElementById('player2Name');
    const p2m = document.getElementById('player2Name2');

    const d1 = isDoubles && displayPlayer1.name2;
    const d2 = isDoubles && displayPlayer2.name2;
    // Double: to navne pr. række — CSS bruger en lidt mindre navnestørrelse
    const container = document.querySelector('.tv-container');
    if (container) container.classList.toggle('is-double', !!(d1 || d2));

    // Kun fornavn paa TV-skaermen; forbogstav ved sammenfald paa tvaers af
    // alle fire pladser (ogsaa modstandere). Tom streng = pladsen er ikke i brug.
    // Udskiftere (badmintonplanner.dk) koeres med i samme beregning, saa et
    // sammenfald mellem en udskifter og en spiller ogsaa faar forbogstav.
    const subs = (gameState.planner && Array.isArray(gameState.planner.substitutes))
        ? gameState.planner.substitutes : [];
    // Navne fra badmintonplanner.dk er allerede forkortet dér — vis dem, som de er
    const visning = NameDisplay.visningsnavne([
        displayPlayer1.name, d1 ? displayPlayer1.name2 : '',
        displayPlayer2.name, d2 ? displayPlayer2.name2 : '',
        ...subs
    ], { uforkortet: !!gameState.planner });
    const [v1, v1m, v2, v2m] = visning;
    _plannerSubsDisplay = visning.slice(4);

    // Player 1
    setName(p1, displayPlayer1.name, v1);
    if (d1) {
        setName(p1m, displayPlayer1.name2, v1m);
        if (p1m.style.display !== 'block') p1m.style.display = 'block';
    } else if (p1m.style.display !== 'none') {
        p1m.style.display = 'none';
    }

    // Player 2
    setName(p2, displayPlayer2.name, v2);
    if (d2) {
        setName(p2m, displayPlayer2.name2, v2m);
        if (p2m.style.display !== 'block') p2m.style.display = 'block';
    } else if (p2m.style.display !== 'none') {
        p2m.style.display = 'none';
    }

    // Kun re-fit hvis noget faktisk aendrede sig — fit-loopet hver 2s ville
    // ellers nulstille --fit-scale midt i en marquee.
    if (anyChanged) {
        requestAnimationFrame(fitAllPlayerNames);
    }
}

// ===== Auto-fit player names =====
// Default-fonten i CSS er stor (god til korte navne); naar et navn er for
// langt til at faa plads i sin raekke, saetter vi en CSS-variabel der ganger
// fonten ned saa hele navnet vises uden ellipsis.
//
// Skaleringen beregnes PR. HOLD (.team-names), ikke pr. navn: i double/mix
// faar begge navne den samme --fit-scale (den mindste der er noedvendig), saa
// makkerne staar i samme stoerrelse. Tidligere skalerede hver linje for sig,
// og saa stod "Bo" i fuld stoerrelse over en krympet "Christoffer".
const PLAYER_NAME_MIN_SCALE = 0.45; // under det her er teksten ulaeselig; tag ellipsis i stedet

function fitTeamNames(teamNames) {
    if (!teamNames) return;
    const navne = [...teamNames.querySelectorAll('.player-name')]
        .filter(el => el.offsetParent !== null && !el.classList.contains('is-marquee'));
    if (!navne.length) return;

    // Nulstil ALLE foerst, saa vi maaler unconstrained tekstbredde
    navne.forEach(el => el.style.setProperty('--fit-scale', '1'));

    let scale = 1;
    for (const el of navne) {
        const row = el.parentElement;  // .tv-player-row (logo + navn)
        const containerW = row ? row.clientWidth : 0;
        if (!containerW) continue;
        const textW = el.scrollWidth;
        if (textW > containerW) {
            // 0.98 marginal for at undgaa sub-pixel rounding der ellers stadig giver ellipsis
            scale = Math.min(scale, (containerW / textW) * 0.98);
        }
    }
    scale = Math.max(scale, PLAYER_NAME_MIN_SCALE);
    if (scale < 1) navne.forEach(el => el.style.setProperty('--fit-scale', scale.toFixed(3)));
}

// Bagudkompatibel: fit et enkelt navn = fit hele holdet det hoerer til
function fitPlayerName(el) {
    if (!el) return;
    fitTeamNames(el.closest('.team-names'));
}

function fitAllPlayerNames() {
    document.querySelectorAll('.team-names').forEach(fitTeamNames);
}

let playerNameResizeObserver = null;
function setupPlayerNameAutoFit() {
    if (playerNameResizeObserver || typeof ResizeObserver === 'undefined') return;
    let rafPending = false;
    playerNameResizeObserver = new ResizeObserver(() => {
        // Coalesce resize-stoejen (window-drag) til én maaling per frame
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            rafPending = false;
            fitAllPlayerNames();
        });
    });
    document.querySelectorAll('.team-names').forEach(el => playerNameResizeObserver.observe(el));
}

// ===== Marquee: scroll det fulde navn igennem en gang imellem =====
// Compact-visningen viser kun fornavn(e); marqueen er den maade vi alligevel
// faar vist efternavnet paa, uden permanent at ofre font-stoerrelsen.
const MARQUEE_INTERVAL_MS = 10000;     // pause mellem at sidste scroll er faerdig og naeste starter
const MARQUEE_PX_PER_SECOND = 104;     // konstant scroll-fart — lange navne tager laengere

function runMarqueeOnce(el, fullText) {
    if (!el || !fullText) return;
    if (el.classList.contains('is-marquee')) return;
    const shortText = el.textContent;
    if (fullText === shortText) return;  // intet skjult — spring over

    // Wrap teksten i en inline-block span. Animationen scroller fra
    // translateX(0) (foerste bogstav lige hvor compact-versionens foerste
    // bogstav stod) til translateX(-span.scrollWidth) (hele teksten passeret
    // ud af venstre side). Distance + konstant fart = lange navne tager
    // laengere tid, saa alle marquees starter samtidig men slutter forskudt.
    el.dataset.marqueeShort = shortText;
    el.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'marquee-text';
    span.textContent = fullText;
    el.appendChild(span);
    el.classList.add('is-marquee');
    // Vi rorer IKKE --fit-scale her — marqueeen skal rendere ved samme font-
    // stoerrelse som compact-versionen, ellers "hopper" teksten op/ned i
    // stoerrelse i overgangen. Span'et arver parent's font-size via calc().

    // scrollWidth maales efter span er i DOM (med den aktuelle fit-scale)
    const distance = span.scrollWidth;
    const durationS = Math.max(1.5, distance / MARQUEE_PX_PER_SECOND);
    span.style.setProperty('--marquee-dx', `-${distance}px`);
    span.style.animationDuration = `${durationS}s`;

    span.addEventListener('animationend', () => {
        // Hvis updatePlayerNames har koert imellemtiden, har den ryddet
        // is-marquee og dataset — saa lader vi den nye state staa.
        if (!el.classList.contains('is-marquee')) return;
        el.classList.remove('is-marquee');
        el.textContent = el.dataset.marqueeShort || shortText;
        delete el.dataset.marqueeShort;
        fitPlayerName(el);
    }, { once: true });
}

function cancelAllMarquees() {
    document.querySelectorAll('.player-name.is-marquee').forEach(el => {
        el.classList.remove('is-marquee');
        delete el.dataset.marqueeShort;
        // innerHTML/textContent overskrives af kalderen (updatePlayerNames)
    });
}

// Starter marquee paa alle synlige navne med skjult del og venter til hver
// enkelt animation er faerdig. Returnerer naar alt er done.
async function tickAndWaitForMarquees() {
    const candidates = [];
    document.querySelectorAll('.player-name').forEach(el => {
        if (el.offsetParent === null) return;       // skjult (singles makker)
        if (el.classList.contains('is-marquee')) return;
        const fullText = el.dataset.fullText;
        if (!fullText) return;
        if (fullText === el.textContent) return;    // intet skjult
        candidates.push(el);
    });
    if (!candidates.length) return;

    const waits = candidates.map(el => new Promise(resolve => {
        runMarqueeOnce(el, el.dataset.fullText);
        const span = el.querySelector('.marquee-text');
        if (!span) { resolve(); return; }
        // Safety-net hvis marqueeen bliver annulleret mid-flight (textContent
        // overskrevet af updatePlayerNames pga. navne-aendring) — vi skal
        // ikke faa loopet til at haenge i evig venten.
        const durationS = parseFloat(span.style.animationDuration) || 5;
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        span.addEventListener('animationend', finish, { once: true });
        setTimeout(finish, durationS * 1000 + 500);
    }));

    await Promise.all(waits);
}

let marqueeLoopStarted = false;
async function setupPlayerNameMarquee() {
    if (marqueeLoopStarted) return;
    marqueeLoopStarted = true;
    // Loop: pause -> scroll alt -> vent til faerdig -> pause -> ...
    // Det giver eksakt MARQUEE_INTERVAL_MS mellem at sidste scroll slutter
    // og naeste starter, i stedet for at intervallet talte fra start-tidspunkt.
    while (true) {
        await new Promise(r => setTimeout(r, MARQUEE_INTERVAL_MS));
        await tickAndWaitForMarquees();
    }
}

// Update set score boxes
function updateSetScores(gameState, playersSwapped) {
    const setHistory = gameState.setScoresHistory || [];
    // Afgjort kamp har intet igangværende sæt — ellers viste en 2-0-kamp
    // slutscoren igen i 3. sæts boks
    const matchFinished = gameState.matchCompleted || gameState.player1.games >= 2 || gameState.player2.games >= 2;
    const currentSetIndex = matchFinished ? -1 : gameState.player1.games + gameState.player2.games;

    // Determine display players
    let displayPlayer1, displayPlayer2;
    if (playersSwapped) {
        displayPlayer1 = gameState.player2;
        displayPlayer2 = gameState.player1;
    } else {
        displayPlayer1 = gameState.player1;
        displayPlayer2 = gameState.player2;
    }

    // Update set boxes for both teams
    updateTeamSetBoxes('team1', displayPlayer1, setHistory, currentSetIndex, gameState, playersSwapped);
    updateTeamSetBoxes('team2', displayPlayer2, setHistory, currentSetIndex, gameState, playersSwapped);

    // "2. SÆT" i headeren foran kamptiden. En afgjort kamp sætter sin egen
    // tekst i showMatchFinished, pausen i showRestBreak.
    if (!matchFinished && !isRestBreakActive) setTvSetLabel(`${Math.min(currentSetIndex + 1, 3)}. SÆT`);
}

// Teksten foran kamptiden i headeren ("2. SÆT", "AFGJORT" …). Tom = kun tiden.
// medTid=false: teksten står alene (pausen skjuler kamptiden).
let _tvSetLabel = null;
function setTvSetLabel(tekst, medTid = true) {
    const noegle = medTid ? tekst : `${tekst}|alene`;
    if (noegle === _tvSetLabel) return;
    _tvSetLabel = noegle;
    const el = document.getElementById('tvSetLabel');
    if (el) el.textContent = tekst ? (medTid ? `${tekst} · ` : tekst) : '';
}

// Layout A: de små bokse viser kun AFSLUTTEDE sæt; pointene i det sæt, der
// spilles nu, står i det store felt (#team1Score/#team2Score). Ikke spillede
// sæt skjules (.tom), så der ikke står tomme bokse og stjæler plads fra navnene.
function updateTeamSetBoxes(teamId, playerData, setHistory, currentSetIndex, gameState, playersSwapped) {
    // Determine which team we're displaying (1 or 2)
    const isTeam1 = teamId === 'team1';

    // Set 1/2/3 håndteres ens (var før tre copy-paste-blokke)
    for (let setNum = 1; setNum <= 3; setNum++) {
        const idx = setNum - 1;
        const box = document.getElementById(`${teamId}Set${setNum}`);
        const cacheKey = 'set' + setNum;

        if (setHistory.length >= setNum) {
            // Sættet er færdigt — vis autoritativ score fra historikken
            box.textContent = extractTeamScore(setHistory[idx], isTeam1);
            box.className = 'set-box';
            markSetResult(teamId, setNum, setHistory[idx], isTeam1);
        } else if (currentSetIndex === idx) {
            // Igangværende sæt — cache aktuel score (max) som fallback, til
            // historikken er opdateret. Selve pointene står i det store felt —
            // undtagen i pausen midt i sættet, hvor nedtællingen har feltet:
            // så står stillingen i sættets egen boks.
            const currentScore = playerData.score;
            if (currentScore > (cachedSetScores[teamId][cacheKey] ?? -1)) {
                cachedSetScores[teamId][cacheKey] = currentScore;
            }
            if (isRestBreakActive && !saetAfgjort(gameState.player1.score, gameState.player2.score, gameState.gameMode)) {
                box.textContent = currentScore ?? 0;
                box.className = 'set-box igang';
            } else {
                box.textContent = '';
                box.className = 'set-box tom';
            }
        } else if (currentSetIndex > idx && cachedSetScores[teamId][cacheKey] != null) {
            // Sættet er slut men historikken ikke opdateret endnu — cachet fallback
            box.textContent = cachedSetScores[teamId][cacheKey];
            box.className = 'set-box';
        } else {
            // Ikke startet endnu
            box.textContent = '';
            box.className = 'set-box tom';
        }
    }

    // Det store pointfelt. Pausen mellem sæt: tælleren nulstiller først
    // pointene, når pausen slutter, så stillingen er det netop afsluttede sæts
    // — vis 0 i stedet (feltet er skjult under pausen, men ikke et øjeblik efter).
    const scoreEl = document.getElementById(`${teamId}Score`);
    if (scoreEl) {
        const iPause = currentSetIndex >= 0 && (gameState.gameMode === '15' || gameState.gameMode === '21') &&
            gameState.player1.score + gameState.player2.score > 0 &&
            saetAfgjort(gameState.player1.score, gameState.player2.score, gameState.gameMode);
        const tekst = String(iPause ? 0 : (playerData.score ?? 0));
        if (scoreEl.textContent !== tekst) scoreEl.textContent = tekst;
    }
}

// Orientér et sæts score til [team1Score, team2Score] — team1 er altid den
// oprindelige player1-side, uanset om siderne var byttet da sættet blev gemt.
// Delt af extractTeamScore og markSetResult (var før tredobbelt-dupleret).
// Er sættet spillet færdigt? (15/21 eller 21/30: vind med 2, dog højst loftet)
function saetAfgjort(a, b, gameMode) {
    if (gameMode !== '15' && gameMode !== '21') return true; // ukendt format (fx snapshot) — antag afgjort
    const vind = gameMode === '21' ? 21 : 15, maks = gameMode === '21' ? 30 : 21;
    const hoj = Math.max(a, b), lav = Math.min(a, b);
    return (hoj >= vind && hoj - lav >= 2) || hoj === maks;
}

function orientSetScore(setData) {
    let scoreText;
    if (typeof setData === 'string') {
        scoreText = setData; // gammelt format: "21-15"
    } else if (setData.player1Name === setData.player2Name && typeof setData.byttet === 'boolean') {
        // Ens navne (nr. 28): sættet ved selv, om siderne var byttet
        const s = setData.score.split('-').map(x => x.trim());
        scoreText = setData.byttet ? `${s[1]}-${s[0]}` : setData.score;
    } else if (setData.player1Name === originalPlayer1Name ||
               setData.player2Name === originalPlayer2Name) {
        // Navne i original rækkefølge — også når kun det ene navn genkendes
        // (det andet er rettet undervejs)
        scoreText = setData.score;
    } else {
        // Navnene var byttet da sættet blev gemt — vend scoren tilbage
        const s = setData.score.split('-').map(x => x.trim());
        scoreText = `${s[1]}-${s[0]}`;
    }
    const scores = scoreText.split('-').map(s => parseInt(s.trim()));
    return [scores[0], scores[1]];
}

function extractTeamScore(setData, isTeam1) {
    const [t1, t2] = orientSetScore(setData);
    return isTeam1 ? t1 : t2;
}

function markSetResult(teamId, setNum, setData, isTeam1) {
    const box = document.getElementById(`${teamId}Set${setNum}`);
    const [t1, t2] = orientSetScore(setData);
    const won = isTeam1 ? t1 > t2 : t2 > t1;
    box.classList.add(won ? 'won' : 'lost');
}

// Update serving team highlight
function updateServingHighlight(gameState, playersSwapped) {
    const team1Row = document.getElementById('team1Row');
    const team2Row = document.getElementById('team2Row');

    // Remove existing highlights
    team1Row.classList.remove('serving');
    team2Row.classList.remove('serving');

    // Determine serving team based on game type
    let servingTeam = null;

    if (gameState.isDoubles) {
        // For doubles: use servingTeam (which team is serving)
        servingTeam = gameState.servingTeam || gameState.serving_team;
    } else {
        // For singles: use servingPlayer (which player is serving, 1 or 2)
        // servingPlayer directly maps to team (player 1 = team 1, player 2 = team 2)
        servingTeam = gameState.servingPlayer || gameState.serving_player;
    }

    // Validate serving team
    if (!servingTeam || (servingTeam !== 1 && servingTeam !== 2)) {
        // No valid serving team - don't highlight anything
        return;
    }

    // If players are swapped, swap the serving indicator for consistent TV display
    if (playersSwapped) {
        servingTeam = servingTeam === 1 ? 2 : 1;
    }

    // Add serving highlight to correct team
    if (servingTeam === 1) {
        team1Row.classList.add('serving');
    } else if (servingTeam === 2) {
        team2Row.classList.add('serving');
    }
}

// ========== SPONSOR AND BANNER FUNCTIONS (UNCHANGED FROM V2) ==========

async function refreshSponsorSettings() {
    try {
        const oldImages = cachedSponsorImages;
        const images = await api.getSponsorImages('slideshow');

        const imagesChanged = !oldImages ||
                             oldImages.length !== images.length ||
                             !oldImages.every((img, idx) => images[idx] && img.id === images[idx].id);

        cachedSponsorImages = images;

        const courtBanners = await api.getSponsorImages('court');
        const oldBanners = cachedCourtBanners;

        // 'alle' er standard for nye bannere; 'valgte' begrænser til bane-listen.
        // Ældre bannere uden court_scope behandles som 'valgte' — samme som før.
        cachedCourtBanners = courtBanners.filter(banner => {
            const scope = banner.court_scope || 'valgte';
            if (scope === 'alle') return true;
            return Array.isArray(banner.assignedCourts) && banner.assignedCourts.includes(courtId);
        });

        const bannersChanged = oldBanners.length !== cachedCourtBanners.length ||
                              !oldBanners.every((b, i) => cachedCourtBanners[i] && b.id === cachedCourtBanners[i].id);

        const settings = await api.getSponsorSettings();
        cachedSlideDuration = settings.slideDuration * 1000;
        const nyBannerVarighed = (settings.bannerDuration || 20) * 1000;
        const varighedAendret = nyBannerVarighed !== cachedBannerDuration;
        cachedBannerDuration = nyBannerVarighed;

        if (imagesChanged && isShowingSlideshow) {
            console.log('Sponsor images changed, restarting slideshow');
            restartSlideshow();
        }

        if ((bannersChanged || varighedAendret) && isMatchCurrentlyActive) {
            currentBannerIndex = 0;
            _bannerSignatur = null;   // tving en genopbygning med den nye liste
            updateCourtBanner();
        }
    } catch (error) {
        console.error('Failed to refresh sponsor settings:', error);
    }
}

/**
 * Bane-banneret i footeren. Er der flere bannere til banen, roterer de med
 * bannerDuration imellem. Ét banner står bare stille — ingen timer, ingen
 * flimmer. Uden bannere vises LIVE-indikatoren som før.
 *
 * VIGTIGT: funktionen kaldes fra loadCourtData(), altså ved hver eneste
 * opdatering af stillingen. Derfor bygges footeren kun om når indholdet
 * faktisk ændrer sig — ellers ville rotationstimeren blive nulstillet hvert
 * par sekunder og aldrig nå at tikke.
 */
let _bannerSignatur = null;

function updateCourtBanner() {
    const footer = document.querySelector('.tv-footer');
    const slot = document.getElementById('tvFooterBanner');
    if (!footer || !slot) return;

    const isMatchActive = !isShowingSlideshow;
    const viserBanner = isMatchActive && cachedCourtBanners.length > 0;
    const signatur = viserBanner
        ? cachedCourtBanners.map(b => b.id).join(',') + '@' + cachedBannerDuration
        : 'tom';

    // Uændret indhold og pladsen står som vi forlod den → lad den være
    if (signatur === _bannerSignatur && (!viserBanner || slot.querySelector('#courtBannerImage'))) return;

    _bannerSignatur = signatur;
    stopBannerRotation();

    // Banneret har sin egen plads i bundbjælken, så udskiftere/banenote
    // (planner-strippen) og QR-koden står ved siden af det. Uden banner er
    // pladsen tom — "LIVE"-teksten er fjernet (sagde ikke noget).
    if (viserBanner) {
        if (currentBannerIndex >= cachedCourtBanners.length) currentBannerIndex = 0;
        footer.classList.add('has-banner');
        slot.innerHTML = `
            <img id="courtBannerImage"
                 src="/uploads/${cachedCourtBanners[currentBannerIndex].filename}"
                 alt="Bane-sponsor"
                 class="court-banner-image">
        `;
        if (cachedCourtBanners.length > 1) startBannerRotation();
    } else {
        footer.classList.remove('has-banner');
        slot.innerHTML = '';
    }
}

function startBannerRotation() {
    forudindlaesBannere();
    bannerInterval = setInterval(() => {
        const img = document.getElementById('courtBannerImage');
        if (!img) return stopBannerRotation();
        currentBannerIndex = (currentBannerIndex + 1) % cachedCourtBanners.length;
        img.src = `/uploads/${cachedCourtBanners[currentBannerIndex].filename}`;
    }, cachedBannerDuration);
}

function stopBannerRotation() {
    if (bannerInterval) {
        clearInterval(bannerInterval);
        bannerInterval = null;
    }
}

/** Henter billederne på forhånd, så skiftet ikke blinker på en langsom hal-wifi. */
function forudindlaesBannere() {
    for (const banner of cachedCourtBanners) {
        const img = new Image();
        img.src = `/uploads/${banner.filename}`;
    }
}

// Fjern ALLE slideshow-containere. Bliver en gammel liggende, dækker den
// (fuldskærm, opak) den næste kamp, fordi oprydningen kun fandt den første.
function fjernSlideshowContainere() {
    document.querySelectorAll('.sponsor-slideshow').forEach(el => el.remove());
    document.body.classList.remove('tv-ledig-kort');
}

function restartSlideshow() {
    if (slideshowInterval) {
        clearInterval(slideshowInterval);
        slideshowInterval = null;
    }
    stopScreensaver();
    fjernSlideshowContainere();
    isShowingSlideshow = false;
    currentSlideIndex = 0;
    showSponsorSlideshow();
}

function getSponsorImages() {
    return cachedSponsorImages;
}

function getSlideDuration() {
    return cachedSlideDuration;
}

function showSponsorSlideshow() {
    const images = getSponsorImages();

    if (images.length === 0) {
        if (!isShowingSlideshow) {
            hideScoreboard();
            showDefaultMessage();
            isShowingSlideshow = true;
            updateCourtBanner();
        }
        return;
    }

    if (!isShowingSlideshow) {
        hideScoreboard();
        createSlideshowContainer();
        isShowingSlideshow = true;
        currentSlideIndex = 0;

        displayCurrentSlide(images);
        updateCourtBanner();

        if (images.length > 1) {
            const duration = getSlideDuration();
            slideshowInterval = setInterval(function() {
                const imgs = getSponsorImages();
                if (imgs.length > 1) {
                    currentSlideIndex = (currentSlideIndex + 1) % imgs.length;
                    displayCurrentSlide(imgs);
                }
            }, duration);
        }
    }
}

function hideSponsorSlideshow() {
    if (isShowingSlideshow) {
        if (slideshowInterval) {
            clearInterval(slideshowInterval);
            slideshowInterval = null;
        }

        stopScreensaver();
        fjernSlideshowContainere();

        showScoreboard();
        isShowingSlideshow = false;
        updateCourtBanner();
    }
}

function hideScoreboard() {
    const scoreboard = document.querySelector('.scoreboard');
    const header = document.querySelector('.tv-header');
    const footer = document.querySelector('.tv-footer');

    if (scoreboard) scoreboard.style.display = 'none';
    if (header) header.style.display = 'none';
    if (footer) footer.style.display = 'none';
    // Uden header hænger LIVE-mærket i rammens hjørne i stedet
    document.body.classList.add('tv-uden-top');
}

function showScoreboard() {
    const scoreboard = document.querySelector('.scoreboard');
    const header = document.querySelector('.tv-header');
    const footer = document.querySelector('.tv-footer');

    if (scoreboard) scoreboard.style.display = 'flex';
    if (header) header.style.display = 'flex';
    if (footer) footer.style.display = 'flex';
    document.body.classList.remove('tv-uden-top');
}

function createSlideshowContainer() {
    fjernSlideshowContainere();

    const container = document.createElement('div');
    container.id = 'sponsorSlideshowContainer';
    container.className = 'sponsor-slideshow active';
    document.querySelector('.tv-container').appendChild(container);
}

function displayCurrentSlide(images) {
    const container = document.getElementById('sponsorSlideshowContainer');
    if (!container || images.length === 0) return;

    const image = images[currentSlideIndex];

    container.innerHTML = `
        <img src="/uploads/${image.filename}"
             alt="${escapeHtml(image.original_name)}"
             class="sponsor-slide-image">
    `;
}

// "Ingen aktiv kamp" (ingen sponsorbilleder): ét kort med banenummer, LEDIG og
// — i klub-mode — QR-koden. Hele kortet glider langsomt rundt og preller af
// kanterne (DVD-bounce), så intet står fast på skærmen og brænder fast.
// Gløden er kortets egen skygge og følger med.
function showDefaultMessage() {
    fjernSlideshowContainere();
    const container = document.createElement('div');
    container.id = 'sponsorSlideshowContainer';
    container.className = 'sponsor-slideshow active ledig';
    container.innerHTML = `
        <div class="screensaver-text ledig-kort">
            <div class="ledig-tekst">
                <div class="ledig-bane">BANE <span>${escapeHtml(courtId)}</span></div>
                <div class="ledig-pille">LEDIG</div>
                <div class="ledig-kald">TÆL KAMPEN MED<br>DIN TELEFON</div>
                <div class="ledig-hjaelp">Scan koden og start kampen på telefonen.</div>
                <div class="ledig-ur" style="display: none;"></div>
            </div>
            <img class="ledig-qr" alt="Scan med telefon for at tælle kampen">
        </div>
    `;
    document.querySelector('.tv-container').appendChild(container);
    synkLedigQr();
    startScreensaver();
}

// Ledig-kortet viser selv QR-koden (den faste QR-boks skjules imens), så
// koden glider med rundt i stedet for at stå stille i hjørnet
function synkLedigQr() {
    const kort = document.querySelector('#sponsorSlideshowContainer .ledig-kort');
    const vis = !!(kort && qrCounterVisible && qrCounterObjectUrl &&
        String(qrCounterMode || '').split('|')[0] === 'idle');
    document.body.classList.toggle('tv-ledig-kort', vis);
    if (!kort) return;
    kort.classList.toggle('har-qr', vis);
    const img = kort.querySelector('.ledig-qr');
    if (vis && img && img.src !== qrCounterObjectUrl) img.src = qrCounterObjectUrl;
    const ur = kort.querySelector('.ledig-ur');
    if (ur) {
        ur.textContent = vis && qrUrKode ? `Apple Watch: tæl med koden ${urKodeTekst()}` : '';
        ur.style.display = vis && qrUrKode ? 'block' : 'none';
    }
}

function startScreensaver() {
    stopScreensaver();

    let x = -1;
    let y = -1;
    let dx = 0;
    let dy = 0;
    let lastTime = null;

    function animate(timestamp) {
        const c = document.getElementById('sponsorSlideshowContainer');
        const t = c ? c.querySelector('.screensaver-text') : null;
        if (!c || !t) return;

        if (x < 0) {
            // Initialize once sizes are known
            const maxX = c.offsetWidth - t.offsetWidth;
            const maxY = c.offsetHeight - t.offsetHeight;
            x = Math.max(0, maxX / 2);
            y = Math.max(0, maxY / 2);
            // Langsomt: ca. 15 px/s på Full HD (skaleres med skærmhøjden),
            // så kortet glider og ikke tiltrækker sig opmærksomhed
            const speed = 15 * Math.max(1, c.offsetHeight / 1080);
            const angle = Math.random() * 2 * Math.PI;
            dx = Math.cos(angle) * speed;
            dy = Math.sin(angle) * speed;
            if (Math.abs(dx) < 5) dx = dx < 0 ? -5 : 5;
            if (Math.abs(dy) < 5) dy = dy < 0 ? -5 : 5;
        }

        if (!lastTime) lastTime = timestamp;
        const delta = Math.min((timestamp - lastTime) / 1000, 0.1);
        lastTime = timestamp;

        x += dx * delta;
        y += dy * delta;

        const maxX = Math.max(0, c.offsetWidth - t.offsetWidth);
        const maxY = Math.max(0, c.offsetHeight - t.offsetHeight);

        if (x <= 0) { x = 0; dx = Math.abs(dx); }
        if (x >= maxX) { x = maxX; dx = -Math.abs(dx); }
        if (y <= 0) { y = 0; dy = Math.abs(dy); }
        if (y >= maxY) { y = maxY; dy = -Math.abs(dy); }

        t.style.left = Math.round(x) + 'px';
        t.style.top = Math.round(y) + 'px';

        screensaverAnimFrame = requestAnimationFrame(animate);
    }

    screensaverAnimFrame = requestAnimationFrame(animate);
}

function stopScreensaver() {
    if (screensaverAnimFrame) {
        cancelAnimationFrame(screensaverAnimFrame);
        screensaverAnimFrame = null;
    }
}

function escapeHtml(text) {
    // Escaper også anførselstegn — sikkert i både tekst- og attribut-kontekster
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ========== REST BREAK FUNCTIONS (UNCHANGED FROM V2) ==========

// Samlet pauselængde — bruges til progress-ringen. Kendes fra secondsLeft ved
// pausens start; loader TV'et midt i en pause, gættes den ud fra titlen
// ("Pause 1 minut" / "Pause mellem sæt - 2 minutter").
let localRestBreakTotal = 0;

function guessRestBreakTotal(title, secondsLeft) {
    const m = /(\d+)\s*minut/i.exec(title || '');
    if (m) return parseInt(m[1], 10) * 60;
    return Math.max(secondsLeft || 0, 60);
}

// Pausen tegnes på selve tavlen (layout A): navne og sæt bliver stående, og
// nedtællingen (#tvPausePanel) erstatter pointfeltet i begge rækker. Headeren
// siger "PAUSE · 3. SÆT NÆSTE" i stedet for kamptiden, og en streg i bunden af
// headeren viser, hvor meget af pausen der er gået.
function renderRestBreakCountdown() {
    const tal = document.getElementById('tvPauseTal');
    if (!tal) return;

    const s = Math.max(0, localRestBreakSecondsLeft);
    const tekst = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (tal.textContent !== tekst) tal.textContent = tekst;
    tal.classList.toggle('is-final', s <= 20); // de sidste 20 sekunder pulserer

    const af = document.getElementById('tvPauseAf');
    if (af) {
        const min = Math.round(localRestBreakTotal / 60);
        const afTekst = min >= 1 ? `AF ${min} ${min === 1 ? 'MINUT' : 'MINUTTER'}` : '';
        if (af.textContent !== afTekst) af.textContent = afTekst;
    }

    const streg = document.getElementById('tvPauseFremdrift');
    if (streg) {
        const gaaet = localRestBreakTotal > 0 ? 1 - Math.min(1, s / localRestBreakTotal) : 0;
        streg.style.width = `${(gaaet * 100).toFixed(1)}%`;
    }
}

function showRestBreak(secondsLeft, title, gameState, playersSwapped) {
    const container = document.querySelector('.tv-container');
    if (!container) return;

    const isNewRestBreak = !isRestBreakActive;

    if (isNewRestBreak) {
        localRestBreakSecondsLeft = secondsLeft || 0;
        localRestBreakTotal = guessRestBreakTotal(title, secondsLeft);
        isRestBreakActive = true;
        // Vægur-anker: regn nedtællingen ud fra et fast sluttidspunkt i stedet for
        // at dekrementere en tæller. Det er selv-korrigerende (immunt mod at fanen
        // throttles/skærmen slukkes) og betyder at vi ALDRIG behøver at "rette"
        // visningen mod serverens grove værdi — hvilket ellers gav synlige hop.
        restBreakEndAt = Date.now() + (secondsLeft || 0) * 1000;

        if (restBreakInterval) {
            clearInterval(restBreakInterval);
            restBreakInterval = null;
        }

        if (localRestBreakSecondsLeft > 0) {
            restBreakInterval = setInterval(() => {
                localRestBreakSecondsLeft = Math.max(0, Math.round((restBreakEndAt - Date.now()) / 1000));
                renderRestBreakCountdown();
            }, 1000);
        }
    } else if (typeof secondsLeft === 'number' && secondsLeft > localRestBreakSecondsLeft + 30) {
        // Sikkerhedsventil: serveren viser MEGET mere tid => en helt ny pause er
        // startet uden at vi nåede at se restBreakActive=false. Re-ankr. Normal
        // staleness (serverværdien er ≤ ~10-20s forældet) udløser den aldrig, så
        // den glatte vægur-nedtælling forstyrres ikke.
        localRestBreakSecondsLeft = secondsLeft;
        localRestBreakTotal = guessRestBreakTotal(title, secondsLeft);
        restBreakEndAt = Date.now() + secondsLeft * 1000;
    }

    renderRestBreakCountdown();

    // Pause mellem sæt: sættet er gemt i historikken, og pointene står stadig
    // på det afsluttede sæts stilling, til pausen slutter. Ellers er det
    // pausen midt i sættet (ved 11/8).
    if (gameState) {
        const p1 = gameState.player1, p2 = gameState.player2;
        const naeste = Math.min((p1.games || 0) + (p2.games || 0) + 1, 3);
        const mellemSaet = p1.score + p2.score > 0 && saetAfgjort(p1.score, p2.score, gameState.gameMode);
        setTvSetLabel(mellemSaet ? `PAUSE · ${naeste}. SÆT NÆSTE` : `PAUSE · ${naeste}. SÆT`, false);
    }

    if (!container.classList.contains('i-pause')) {
        container.classList.add('i-pause');
        requestAnimationFrame(fitAllPlayerNames); // pointfeltet er væk — navnene får mere plads
    }
}

function hideRestBreak() {
    const container = document.querySelector('.tv-container');
    if (container && container.classList.contains('i-pause')) {
        container.classList.remove('i-pause');
        _tvSetLabel = null; // tegnes igen af updateSetScores
        requestAnimationFrame(fitAllPlayerNames);
    }

    if (restBreakInterval) {
        clearInterval(restBreakInterval);
        restBreakInterval = null;
    }

    isRestBreakActive = false;
    localRestBreakSecondsLeft = 0;
    localRestBreakTotal = 0;
    restBreakEndAt = 0;

    const tal = document.getElementById('tvPauseTal');
    if (tal) tal.classList.remove('is-final');
    const streg = document.getElementById('tvPauseFremdrift');
    if (streg) streg.style.width = '0';
}

// ========== MATCH FINISHED FUNCTIONS (UNCHANGED FROM V2) ==========

function formatPlayerNames(playerName, playerName2, isDoubles) {
    // Only show partner name if it's a doubles match AND partner name exists
    if (isDoubles && playerName2 && typeof playerName2 === 'string' && playerName2.trim() !== '') {
        return `${playerName} / ${playerName2}`;
    }
    return playerName;
}

// Afgjort kamp (layout A): tavlen skifter selv til "alle sæt i stor størrelse".
// Navne og sæt er allerede tegnet (updatePlayerNames/updateSetScores) — her
// markeres vinderens række grøn og taberens tones ned, og headeren siger
// AFGJORT / WALKOVER / AFSLUTTET foran kamptiden. Står, til banen ryddes, og
// derefter i snapshot-perioden (backend: last_finished_matches, 5 min).
function showMatchFinished(gameState, playersSwapped) {
    const container = document.querySelector('.tv-container');
    if (!container) return;

    // Vinderen i data-orientering (player1/player2) — indtastet resultat kan
    // have valgt en vinder, der var bagud
    let vinder = gameState.resultWinner === 1 || gameState.resultWinner === 2
        ? gameState.resultWinner
        : (gameState.player1.games > gameState.player2.games ? 1
            : gameState.player2.games > gameState.player1.games ? 2 : null);
    // På tavlen står player2 øverst, hvis siderne er byttet
    if (vinder && playersSwapped) vinder = vinder === 1 ? 2 : 1;

    const r1 = document.getElementById('team1Row');
    const r2 = document.getElementById('team2Row');
    [r1, r2].forEach((row, i) => {
        if (!row) return;
        row.classList.remove('serving');
        row.classList.toggle('vinder', vinder === i + 1);
        row.classList.toggle('taber', vinder !== null && vinder !== i + 1);
    });

    container.classList.add('afgjort');
    container.classList.toggle('walkover', gameState.resultOutcome === 'walkover');
    setTvSetLabel(gameState.resultOutcome === 'walkover' ? 'WALKOVER'
        : gameState.resultOutcome === 'ended_early' ? 'AFSLUTTET'
        : 'AFGJORT');
    requestAnimationFrame(fitAllPlayerNames);
}

// Vis resultatet fra et snapshot (gemt da banen blev ryddet). Navne og sæt
// tegnes på tavlen ud fra et minimalt gameState-objekt; snapshot-positionen
// bruges også som "original", så sæt-historikken ikke fejlagtigt byttes om.
function showFinishedSnapshot(snap) {
    hideSponsorSlideshow();

    originalPlayer1Name = snap.player1.name;
    originalPlayer1Name2 = snap.player1.name2 || null;
    originalPlayer2Name = snap.player2.name;
    originalPlayer2Name2 = snap.player2.name2 || null;

    const fakeGameState = {
        player1: { name: snap.player1.name, name2: snap.player1.name2, score: 0, games: snap.player1.games || 0 },
        player2: { name: snap.player2.name, name2: snap.player2.name2, score: 0, games: snap.player2.games || 0 },
        setScoresHistory: snap.setScoresHistory || [],
        isDoubles: !!snap.isDoubles,
        matchCompleted: true
    };

    updatePlannerDisplay(null, false);
    updatePlayerNames(fakeGameState, false);
    updateSetScores(fakeGameState, false);
    showMatchFinished(fakeGameState, false);
    // Snapshottet har ingen kamptid — vis kun "AFGJORT"
    timerAnchor = null;
    _lastTimerText = '';
    const t = document.getElementById('timerDisplay');
    if (t) t.textContent = '';
    if (_tvSetLabel) {
        const el = document.getElementById('tvSetLabel');
        if (el) el.textContent = _tvSetLabel;
    }
}

function hideMatchFinished() {
    const container = document.querySelector('.tv-container');
    if (!container || !container.classList.contains('afgjort')) return;
    container.classList.remove('afgjort', 'walkover');
    ['team1Row', 'team2Row'].forEach(id => {
        const row = document.getElementById(id);
        if (row) row.classList.remove('vinder', 'taber');
    });
    _tvSetLabel = null; // tegnes igen af updateSetScores
    requestAnimationFrame(fitAllPlayerNames);
}

// ========== QR COUNTER ==========

// QR-tilstande:
//  idle     — fuld QR når banen er ledig (opretter en token så en kamp kan startes)
//  resume   — kompakt QR under aktivt spil (gæst der lukkede browseren kan scanne igen)
//  finished — fuld QR når en kamp lige er afgjort men ikke ryddet endnu; et scan
//             starter en frisk kamp, så man ikke behøver "Ryd bane" først
// peek=true (resume/finished): backend henter KUN en QR hvis banen har en aktiv
// guest-session (kampen kører i QR-selvbetjening). Ellers 404 → QR skjules, så
// holdkamp/turneringskampe aldrig viser en overtag-/ny-kamp-QR.
const QR_MODES = {
    idle:     { peek: false, compact: false, label: 'TÆL MED DIN TELEFON' },
    resume:   { peek: true,  compact: true,  label: 'STYR KAMPEN'         },
    finished: { peek: true,  compact: false, label: 'SCAN FOR NY KAMP'    },
    // Kamp fra badmintonplanner.dk: spillerne tæller eller taster resultatet selv
    planner:  { peek: false, compact: false, label: 'TÆL ELLER TAST RESULTAT' }
};

// En ny runde lukker banens QR-session (serveren sletter tokenet), så QR'en skal
// hentes igen, når runden skifter — nøglen gør tilstanden ny for showQrCounter
function plannerQrNoegle(gs) {
    if (!gs.planner) return '';
    return [gs.planner.round, gs.player1.name, gs.player2.name].join('|');
}

function showQrCounter(mode = 'idle', noegle = '') {
    // Slået fra, mens koden står på skærmen (Indstillinger eller en turnering):
    // tag den ned — før blev den stående, til banen skiftede tilstand
    if (!qrCounterEnabled) { hideQrCounter(); return; }
    const cfg = QR_MODES[mode] || QR_MODES.idle;
    const container = document.getElementById('qrCounter');
    const img = document.getElementById('qrCounterImage');
    if (!container || !img) return;

    const tilstand = noegle ? `${mode}|${noegle}` : mode;
    // allerede vist i denne tilstand (og ingen har bedt om en frisk kode)
    if (qrCounterMode === tilstand && !qrGenhent) return;
    // Vises koden allerede i samme tilstand, hentes den nye i baggrunden, og
    // billedet og ur-koden skiftes først, når svaret er der. Før blev boksen
    // skjult, til den nye var hentet — QR-koden blinkede hvert 5. minut og ved
    // hvert 'reset' (nr. 68)
    const iBaggrunden = qrCounterMode === tilstand && qrCounterVisible;
    qrGenhent = false;
    qrCounterMode = tilstand;
    const hentNr = ++qrHentNr;

    const label = container.querySelector('.qr-counter__label');
    container.classList.toggle('qr-counter--compact', cfg.compact);
    if (label) label.textContent = cfg.label;

    // QR-koden udsteder skriveadgang til banen, så backend udleverer den kun til
    // banens TV: den hentes med TV'ets adgangslink og vises som blob. Boksen vises
    // først, når billedet er hentet — så en bane uden guest-session (fx holdkamp,
    // 404 i peek-tilstand) ikke blinker en tom QR-ramme.
    if (!iBaggrunden) {
        container.style.display = 'none';
        qrCounterVisible = false; markerQrPlads(false);
    }
    const q = cfg.peek ? 'resume=1' : '';
    const headers = api.token ? { Authorization: `Bearer ${api.token}` } : {};
    fetch(`/api/qr-code/${courtId}?${q}`, { headers, cache: 'no-store' })
        .then((res) => {
            if (!res.ok) return Promise.reject(res.status);
            // Tæl fra uret slået til: serveren sender banens ur-kode med
            const urKode = res.headers.get('X-Ur-Kode') || null;
            return res.blob().then((blob) => ({ blob, urKode }));
        })
        .then(({ blob, urKode }) => {
            // Kun det nyeste svar i den aktuelle tilstand må skifte billedet
            if (hentNr !== qrHentNr || qrCounterMode !== tilstand) return;
            qrUrKode = urKode;
            visUrKode();
            if (qrCounterObjectUrl) URL.revokeObjectURL(qrCounterObjectUrl);
            qrCounterObjectUrl = URL.createObjectURL(blob);
            img.src = qrCounterObjectUrl;
            container.style.display = 'flex';
            qrCounterVisible = true; markerQrPlads(true);
        })
        .catch((status) => {
            if (hentNr !== qrHentNr || qrCounterMode !== tilstand) return;
            if (status === 404) {
                // Ingen QR i denne tilstand (fx holdkamp/turnering) — husk
                // tilstanden, så den ikke hentes igen ved hver eneste poll
                container.style.display = 'none';
                qrCounterVisible = false; markerQrPlads(false);
                return;
            }
            if (iBaggrunden) {
                // Intet net lige nu: behold den viste kode og prøv igen ved næste poll
                qrGenhent = true;
                return;
            }
            hideQrCounter(); // andre fejl: prøv igen ved næste poll
        });
}

// Banens ur-kode (Tæl fra uret) under QR-koden og på ledig-kortet, "482 913"
let qrUrKode = null;
function urKodeTekst() {
    return qrUrKode ? `${qrUrKode.slice(0, 3)} ${qrUrKode.slice(3)}` : '';
}
function visUrKode() {
    const el = document.getElementById('qrUrKode');
    if (!el) return;
    el.textContent = qrUrKode ? `APPLE WATCH ${urKodeTekst()}` : '';
    el.style.display = qrUrKode ? 'block' : 'none';
}

// Mens QR-boksen vises, reserverer CSS'en plads til højre i holdrækkerne
// (body.tv-qr-synlig), så boksen aldrig dækker sidste sætboks ved 3 sæt
function markerQrPlads(synlig) {
    document.body.classList.toggle('tv-qr-synlig', synlig);
    synkLedigQr();
}

function hideQrCounter() {
    const container = document.getElementById('qrCounter');
    if (!container) return;
    if (qrCounterVisible) {
        container.style.display = 'none';
        qrCounterVisible = false; markerQrPlads(false);
    }
    qrCounterMode = null;
}

// Cleanup on page unload — pagehide (ikke beforeunload) bevarer browserens bfcache
window.addEventListener('pagehide', function() {
    stopPolling();
    if (slideshowInterval) clearInterval(slideshowInterval);
    stopBannerRotation();
    stopScreensaver();
});



// ===== badmintonplanner.dk: runde-visning =====
// Backend leverer gameState.planner = { label, note, nextRoundAt (ISO/UTC),
// substitutes[], courtNote } naar banen viser en runde fra badmintonplanner.dk.
// Headeren faar rundenavn + "Naeste runde 19.30 · om 12 min", og en strip over
// footeren viser udskiftere (fornavne, samme regel som spillerne), banenote og
// rundenote. Uden planner-blok skjules det hele — scoreboardet er som foer.

let _plannerSubsDisplay = [];      // visningsnavne for udskiftere (sat i updatePlayerNames)
let _plannerNextRoundAt = null;    // Date eller null
let _plannerSignatur = null;
let _plannerNextText = null;

function plannerKlokkeslaet(date) {
    return new Intl.DateTimeFormat('da-DK', {
        timeZone: 'Europe/Copenhagen', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(date).replace(':', '.');
}

// Strippen tager ~7vh — .has-planner skalerer saet-bokse og navne lidt ned
// (se CSS), saa alt stadig passer i 100vh. Re-fit navnene naar fonten skifter.
let _plannerLayoutOn = false;
function setPlannerLayout(on) {
    if (on === _plannerLayoutOn) return;
    _plannerLayoutOn = on;
    const c = document.querySelector('.tv-container');
    if (c) c.classList.toggle('has-planner', on);
    if (typeof fitAllPlayerNames === 'function') requestAnimationFrame(fitAllPlayerNames);
}

// Kampe fra badmintonplanner.dk tælles sjældent, så før første point (eller
// valgt server) viser TV'et kun navnene — store, i fuld bredde, uden de tomme
// pointbokse. Tælles der (tablet eller QR), skiftes til den normale tavle.
let _plannerNavneOn = false;
function setPlannerNavneVisning(on) {
    if (on === _plannerNavneOn) return;
    _plannerNavneOn = on;
    const c = document.querySelector('.tv-container');
    if (c) c.classList.toggle('planner-navne', on);
    // Mål med det samme: navnenes bredde skifter markant. (requestAnimationFrame
    // alene venter, til siden er synlig — er TV'et slukket, kom målingen først,
    // når det blev tændt, og indtil da stod navnene i den gamle størrelse.)
    if (typeof fitAllPlayerNames === 'function') fitAllPlayerNames();
}

function updatePlannerDisplay(planner, hasGameActivity) {
    const head = document.getElementById('tvPlannerHead');
    const strip = document.getElementById('tvPlannerStrip');
    const header = document.querySelector('.tv-header');
    if (!head || !strip) return;

    if (!planner) {
        if (head.style.display !== 'none') head.style.display = 'none';
        if (strip.style.display !== 'none') strip.style.display = 'none';
        if (header) header.classList.remove('planner-idle');
        setPlannerLayout(false);
        _plannerNextRoundAt = null;
        _plannerSignatur = null;
        _plannerNextText = null;
        return;
    }

    // Timeren staar paa 00:00 indtil der taelles — i planner-tilstand er den
    // bare stoej, saa den skjules til foerste point.
    if (header) header.classList.toggle('planner-idle', !hasGameActivity);

    const next = planner.nextRoundAt ? new Date(planner.nextRoundAt) : null;
    _plannerNextRoundAt = next && !isNaN(next.getTime()) ? next : null;

    const signatur = JSON.stringify([
        planner.label, planner.note, planner.nextRoundAt, planner.courtNote, _plannerSubsDisplay
    ]);
    if (signatur === _plannerSignatur) {
        updatePlannerCountdown();
        return;
    }
    _plannerSignatur = signatur;

    // Header: rundenavn (+ naeste runde via countdown)
    const labelEl = document.getElementById('tvPlannerLabel');
    labelEl.textContent = planner.label || '';
    labelEl.style.display = planner.label ? '' : 'none';
    head.style.display = (planner.label || _plannerNextRoundAt) ? 'flex' : 'none';
    _plannerNextText = null;
    updatePlannerCountdown();

    // Strip (een linje): udskiftere og banenote. Rundenoten vises kun paa
    // oversigten sammen med rundenavnet — ikke paa banens TV.
    const subsWrap = document.getElementById('tvPlannerSubs');
    const subsNames = document.getElementById('tvPlannerSubsNames');
    const courtNote = document.getElementById('tvPlannerCourtNote');

    const harSubs = _plannerSubsDisplay.length > 0;
    subsNames.textContent = _plannerSubsDisplay.join('  ·  ');
    subsWrap.style.display = harSubs ? 'flex' : 'none';

    courtNote.textContent = planner.courtNote || '';
    courtNote.style.display = planner.courtNote ? 'block' : 'none';

    const visStrip = !!(harSubs || planner.courtNote);
    strip.style.display = visStrip ? 'flex' : 'none';
    setPlannerLayout(visStrip);
}

// "Naeste runde 19.30 · om 12 min" — kaldes hvert halve sekund fra timer-loopet,
// men skriver kun til DOM naar teksten aendrer sig (dvs. hvert minut).
function updatePlannerCountdown() {
    const el = document.getElementById('tvPlannerNext');
    if (!el || _plannerSignatur === null) return;
    let text = '';
    let due = false;
    if (_plannerNextRoundAt) {
        const diffMin = Math.ceil((_plannerNextRoundAt.getTime() - Date.now()) / 60000);
        const kl = plannerKlokkeslaet(_plannerNextRoundAt);
        if (diffMin > 1) text = `Næste runde ${kl} · om ${diffMin} min`;
        else if (diffMin === 1) text = `Næste runde ${kl} · om 1 min`;
        else { text = `Næste runde ${kl} · nu`; due = true; }
    }
    if (text !== _plannerNextText) {
        _plannerNextText = text;
        el.textContent = text;
        el.style.display = text ? '' : 'none';
        el.classList.toggle('is-due', due);
    }
}
