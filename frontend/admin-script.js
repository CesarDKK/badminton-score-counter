// Admin JavaScript
const api = window.BadmintonAPI;

// ── Pollerne: pause i en skjult fane og "Ingen forbindelse" (nr. 49) ──
// Én fælles mekanisme for alle admins pollere (baneoversigt, holdkamp, kø,
// turnering, skærmstatus, livestream):
//  - synligInterval(fn, ms) er setInterval, der springer over, mens fanen er
//    skjult, og kalder fn med det samme, når fanen ses igen. stopInterval stopper.
//  - Forbindelse: api.request pakkes ind her (kun på admin-siden; api.js er
//    urørt). Efter 2 fejlede kald i træk — netværk, timeout eller 5xx, og api.js
//    har allerede prøvet hvert kald 3 gange — vises "Ingen forbindelse — viser
//    tal fra kl. HH:MM" øverst. Det første vellykkede svar fjerner den.
//    401/403 (login udløbet) håndteres som før af api.js og tæller ikke; andre
//    4xx betyder, at serveren svarer.
const synligeIntervaller = new Map();   // interval-id → fn
function synligInterval(fn, ms) {
    const id = setInterval(() => { if (!document.hidden) fn(); }, ms);
    synligeIntervaller.set(id, fn);
    return id;
}
function stopInterval(id) {
    if (!id) return;
    clearInterval(id);
    synligeIntervaller.delete(id);
}
document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    for (const fn of new Set(synligeIntervaller.values())) {
        try { fn(); } catch (e) { console.error('Opdatering ved synlig fane fejlede:', e); }
    }
});

const Forbindelse = (() => {
    const GRAENSE = 2;
    let fejlITraek = 0;
    let sidstOk = null;
    const kl = (d) => d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    function maerke() { return document.getElementById('forbindelseMaerke'); }
    function ok() {
        fejlITraek = 0;
        sidstOk = new Date();
        const el = maerke();
        if (el && !el.hidden) el.hidden = true;
    }
    function fejl(err) {
        const status = err && err.status;
        if (status === 401 || status === 403) return;   // login — som før
        if (status && status < 500) { ok(); return; }   // serveren svarede
        if (++fejlITraek < GRAENSE) return;
        const el = maerke();
        if (!el) return;
        el.textContent = sidstOk
            ? `Ingen forbindelse — viser tal fra kl. ${kl(sidstOk)}`
            : 'Ingen forbindelse — prøver igen …';
        el.hidden = false;
    }
    return { ok, fejl, GRAENSE };
})();
{
    const _request = api.request.bind(api);
    api.request = async function (...args) {
        try {
            const svar = await _request(...args);
            Forbindelse.ok();
            return svar;
        } catch (err) {
            Forbindelse.fejl(err);
            throw err;
        }
    };
}
let refreshInterval = null;
let liveUpdatesHandle = null; // SSE-forbindelse til live game-state opdateringer
let _overviewCourtCount = null; // cachet courtCount til baneoversigten (nulstilles ved 'settings'-event)

// U9-halvbaner (docs/u9-halvbaner.md, js/halvbaner.js): de seneste indstillinger
// (u9Halvbaner = de delte baner). Hver api.getSettings() på siden opdaterer dem,
// så "Bane 3A"/"3B" og banevælgerne følger med uden ekstra kald.
let adminSettings = null;
function baneNavnAdmin(nr) {
    return window.Halvbaner ? Halvbaner.banenavn(nr, adminSettings) : String(nr);
}
// Lille "U9"-mærke på banekortet, når banen er delt
function u9Maerke(nr) {
    if (!window.Halvbaner || !Halvbaner.erDelt(nr, adminSettings)) return '';
    const hel = (adminSettings.u9HelNaarFaerdig || []).includes(Halvbaner.fysiskNr(nr));
    return ` <span class="maerke maerke--kategori u9-maerke" title="U9-halvbane${hel ? ' — bliver hel, når begge halvdele er ledige' : ''}">U9${hel ? ' · bliver hel' : ''}</span>`;
}
(function () {
    const hent = api.getSettings.bind(api);
    api.getSettings = async (...args) => {
        const s = await hent(...args);
        if (s && typeof s === 'object') adminSettings = s;
        return s;
    };
})();
let currentEditingCourt = null;
let allMatchesDisplayCount = 30;
let courtTimers = {}; // Store timer values and timestamps for each court
let timerUpdateInterval = null;
let allMatchesData = []; // Store all matches for filtering/sorting
let currentSearchTerm = '';
let currentCourtFilter = 'all';

// Holdkamp-formater og -regler kommer fra js/holdkamp-formater.js (deles med
// backend, tæller og oversigt). Her blot i den form resten af admin bruger.
const HOLDKAMP_FORMATS = Object.fromEntries(
    Object.entries(HoldkampFormater.FORMATER).map(([id, f]) => [id, { name: f.navn, games: f.kampe, note: f.note || '' }])
);
const DOUBLES_CATEGORIES = HoldkampFormater.DOUBLE_KATEGORIER;

// Initialize
document.addEventListener('DOMContentLoaded', function() {
    initializeAdmin();
    setupEventListeners();
});

async function initializeAdmin() {
    // Multi-tenant: klub admin login via club-login.html — redirect hertil hvis ikke logget ind
    try {
        const mode = await api.getMode();
        if (mode.mode === 'club' && !api.token) {
            window.location.href = '/club-login.html';
            return;
        }
        // Vis "Adgangslinks" og "Livestream" kun til klub admins på klub-subdomains
        if (mode.mode === 'club' && api.isClubAdminSession()) {
            document.getElementById('deviceTokensBtn').style.display = 'inline-block';
            document.getElementById('livestreamBtn').style.display = 'inline-block';
            // Brugere: applyPagePermissions skjuler den igen uden side-rettigheden users
            document.getElementById('brugereBtn').style.display = 'inline-block';
            // Super-admin inde i klubben ("Åbn klubbens admin"): et mærke med
            // tidspunktet, hvor de 4 timer slutter — kun i super-admin's egen fane
            if (api.isSuperAdgangSession()) visSuperAdgangMaerke();
        }
    } catch {}

    if (api.token) {
        showDashboard();
    }
}

function visSuperAdgangMaerke() {
    const ud = document.getElementById('logoutBtn');
    if (!ud || document.getElementById('superAdgangMaerke')) return;
    const p = api.getTokenPayload() || {};
    const slut = p.loggetInd ? (p.loggetInd + 4 * 3600) : p.exp;
    const kl = slut ? new Date(slut * 1000).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '';
    const m = document.createElement('span');
    m.id = 'superAdgangMaerke';
    m.className = 'maerke maerke--afventer';
    m.title = 'Du er inde i klubben som super-admin med fuld adgang. Åbn klubben igen fra super-admin, når tiden er gået.';
    m.textContent = kl ? `Super-admin · til kl. ${kl}` : 'Super-admin';
    ud.parentNode.insertBefore(m, ud);
}

function setupEventListeners() {
    // Login
    document.getElementById('loginBtn').addEventListener('click', handleLogin);
    // keydown (ikke det forældede keypress) saa Enter altid udloeser login.
    document.getElementById('adminPassword').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleLogin();
        }
    });

    // Logout
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);

    // Device Tokens
    document.getElementById('deviceTokensBtn').addEventListener('click', showDeviceTokens);
    document.getElementById('livestreamBtn').addEventListener('click', showLivestream);
    document.getElementById('brugereBtn').addEventListener('click', showBrugere);
    document.getElementById('opretBrugerBtn').addEventListener('click', opretBruger);
    document.getElementById('createDtBtn').addEventListener('click', handleCreateDeviceToken);

    // Badmintonplanner
    document.getElementById('plannerBtn').addEventListener('click', showPlanner);
    document.getElementById('createPlannerTokenBtn').addEventListener('click', handleCreatePlannerToken);
    document.getElementById('savePlannerConfigBtn').addEventListener('click', () => savePlannerConfig(false));
    document.getElementById('plannerEnabled').addEventListener('change', () => savePlannerConfig(true));
    document.getElementById('togglePlannerLogBtn').addEventListener('click', togglePlannerLog);
    document.getElementById('refreshPlannerLogBtn').addEventListener('click', loadPlannerLog);
    document.getElementById('addPlannerSlotBtn').addEventListener('click', addPlannerSlot);
    document.getElementById('togglePlannerTestBtn').addEventListener('click', togglePlannerTest);
    document.getElementById('ptStatusBtn').addEventListener('click', () => ptKald('status', null));
    // Dagens resultater (dansk dato) — samme kald som badmintonplanner.dk bruger
    document.getElementById('ptResultsBtn').addEventListener('click', () => {
        const idag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
        ptKald(`results?date=${idag}`, null);
    });
    document.getElementById('ptSendBtn').addEventListener('click', () => ptKald('planned-round', ptByg(false)));
    document.getElementById('ptClearBtn').addEventListener('click', () => ptKald('planned-round', ptByg(true)));

    // Nav overview button
    document.getElementById('backToOverviewNavBtn').addEventListener('click', showCourtOverview);

    // Holdkamp
    document.getElementById('holdkampBtn').addEventListener('click', showHoldkamp);
    document.getElementById('backFromHoldkampBtn').addEventListener('click', showCourtOverview);
    document.getElementById('holdkampFormat').addEventListener('change', onHoldkampFormatChange);
    document.getElementById('startHoldkampBtn').addEventListener('click', startHoldkamp);
    document.getElementById('resetHoldkampFormBtn').addEventListener('click', resetHoldkampForm);

    // Tournament
    document.getElementById('tournamentBtn').addEventListener('click', showTournament);
    document.getElementById('createTournamentBtn').addEventListener('click', handleCreateTournament);
    document.getElementById('tournamentNameInput').addEventListener('keypress', e => {
        if (e.key === 'Enter') handleCreateTournament();
    });
    document.getElementById('tsImportBtn').addEventListener('click', handleTournamentImportPreview);
    document.getElementById('tsImportUrl').addEventListener('keypress', e => {
        if (e.key === 'Enter') handleTournamentImportPreview();
    });
    document.getElementById('testTurneringBtn').addEventListener('click', handleTestTurneringPreview);

    // badmintonplayer.dk import
    document.getElementById('bpImportBtn').addEventListener('click', bpImport);
    document.getElementById('bpImportUrl').addEventListener('keypress', e => { if (e.key === 'Enter') bpImport(); });

    // Match History
    document.getElementById('matchHistoryBtn').addEventListener('click', showMatchHistory);
    document.getElementById('backToOverviewBtn').addEventListener('click', showCourtOverview);

    // Match History Search and Filter
    document.getElementById('matchSearchInput').addEventListener('input', handleMatchSearch);
    document.getElementById('courtFilterSelect').addEventListener('change', handleCourtFilter);
    document.getElementById('deleteAllMatchHistoryBtn').addEventListener('click', deleteAllMatchHistory);
    // Eksport til Excel — én knap pr. historik-fane (nr. 48)
    document.querySelectorAll('[data-eksport]').forEach(knap =>
        knap.addEventListener('click', () => eksporterHistorik(knap.dataset.eksport, knap)));

    // Edit Court Modal
    const modal = document.getElementById('editCourtModal');
    const closeBtn = document.querySelector('.close-modal');

    closeBtn.onclick = function() {
        modal.style.display = 'none';
        currentEditingCourt = null;
    };

    window.onclick = function(event) {
        if (event.target == modal) {
            modal.style.display = 'none';
            currentEditingCourt = null;
        }
    };

    document.getElementById('saveCourtChanges').addEventListener('click', saveCourtChanges);
    document.getElementById('resetCourt').addEventListener('click', resetCourtConfirm);
    document.getElementById('editDoublesMode').addEventListener('change', toggleEditDoublesMode);
    document.getElementById('editTournamentMatchSelect').addEventListener('change', onEditTournamentMatchChange);
    document.getElementById('editTournamentMatchSearch').addEventListener('input', visTurneringsValg);

    // Setup autocomplete for player name fields
    setupPlayerNameAutocomplete('editPlayer1Name');
    setupPlayerNameAutocomplete('editPlayer1Name2');
    setupPlayerNameAutocomplete('editPlayer2Name');
    setupPlayerNameAutocomplete('editPlayer2Name2');
}

function toggleEditDoublesMode() {
    const isDoubles = document.getElementById('editDoublesMode').checked;
    const player1Name2 = document.getElementById('editPlayer1Name2');
    const player2Name2 = document.getElementById('editPlayer2Name2');
    const player1Name2Label = document.getElementById('editPlayer1Name2Label');
    const player2Name2Label = document.getElementById('editPlayer2Name2Label');

    if (isDoubles) {
        player1Name2.style.display = 'block';
        player2Name2.style.display = 'block';
        player1Name2Label.style.display = 'block';
        player2Name2Label.style.display = 'block';
    } else {
        player1Name2.style.display = 'none';
        player2Name2.style.display = 'none';
        player1Name2Label.style.display = 'none';
        player2Name2Label.style.display = 'none';
    }
}

async function handleLogin() {
    const password = document.getElementById('adminPassword').value;

    if (!password) {
        showMessage('Fejl', 'Indtast venligst en adgangskode!');
        return;
    }

    try {
        await api.login(password);
        showDashboard();
    } catch (error) {
        console.error('Login failed:', error);
        showMessage('Fejl', 'Forkert adgangskode!');
        document.getElementById('adminPassword').value = '';
    }
}

async function handleLogout() {
    // Klub-subdomæne: til klub-login (brugernavn + kode) i stedet for sidens eget kodeord-login
    if (await api.logoutTilLogin()) return;
    api.logout();
    stopAutoRefresh();
    document.getElementById('loginScreen').style.display = 'block';
    document.getElementById('adminDashboard').style.display = 'none';
    document.getElementById('adminPassword').value = '';
}

// Skjuler de menu-punkter en klub-admin ikke har adgang til. Rettigheder
// kommer fra JWT'en (null = alle sider). Gælder kun klub-admin-sessioner —
// direkte-mode (ét fælles password) har uændret fuld adgang.
function applyPagePermissions() {
    // Holdopstilling ligger på hold.badmintonapp.dk/<klub> — kun for klubber på et klub-subdomæne
    const holdLink = document.getElementById('holdLink');
    const klubHost = /^([a-z0-9-]+)\.badmintonapp\.dk$/.exec(location.hostname);
    if (holdLink && klubHost && !['app', 'api', 'admin', 'www', 'hold'].includes(klubHost[1])) {
        holdLink.href = `https://hold.badmintonapp.dk/${klubHost[1]}`;
        holdLink.style.display = '';
    }
    const permissions = api.getPagePermissions();
    if (!permissions) return; // null = alle sider (eller ikke klub-admin)
    const allowed = new Set(permissions);
    document.querySelectorAll('#adminNavRow [data-page]').forEach(el => {
        if (!allowed.has(el.dataset.page)) el.style.display = 'none';
    });
    // En gruppe ("Kampe"/"Klub") uden tilladte punkter skjules helt — ellers står mærket alene
    document.querySelectorAll('#adminNavRow .admin-nav-group').forEach(group => {
        const anyAllowed = [...group.querySelectorAll('[data-page]')].some(el => allowed.has(el.dataset.page));
        if (!anyAllowed) group.style.display = 'none';
    });
    return allowed;
}

async function showDashboard() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('adminDashboard').style.display = 'block';

    // Skjul menu-punkter brugeren ikke må tilgå (klub-admin med begrænset adgang)
    const allowedPages = applyPagePermissions();
    const canAccess = page => !allowedPages || allowedPages.has(page);

    try {
        // Load and display court overview
        await loadCourtOverview();

        // Start auto-refresh every 2 seconds
        startAutoRefresh();

        // Navigate to section specified in URL hash (e.g. admin.html#holdkamp).
        // Spring over hvis brugeren ikke har adgang til den side.
        const hash = window.location.hash;
        if (hash === '#planner' && canAccess('planner')) {
            await showPlanner();
        } else if (hash === '#holdkamp' && canAccess('holdkamp')) {
            await showHoldkamp();
        } else if (hash === '#tournament' && canAccess('tournament')) {
            await showTournament();
        } else if (hash === '#history' && canAccess('history')) {
            await showMatchHistory();
        } else if (hash === '#device-tokens' && canAccess('devicetokens')) {
            showDeviceTokens();
        } else if (hash === '#brugere' && canAccess('users') && api.isClubAdminSession()) {
            showBrugere();
        } else if (hash === '#livestream' && canAccess('livestream')) {
            showLivestream();
        }
    } catch (error) {
        console.error('Failed to load dashboard:', error);
        showMessage('Fejl', 'Kunne ikke indlæse dashboard data. Tjek din forbindelse.');
    }
}

function startAutoRefresh() {
    // Kaldes igen ved retur til baneoversigten — start ikke to pollere
    stopInterval(refreshInterval);
    loadCourtOverview();
    // Reduced from 1000ms to 2500ms to decrease server load (saves 60% API calls)
    refreshInterval = synligInterval(loadCourtOverview, 2500);

    // SSE-poke: opdater med det samme naar en bane aendrer sig i stedet for
    // at vente paa naeste poll. Pollingen beholdes uaendret som sikkerhedsnet.
    if (window.LiveUpdates && !liveUpdatesHandle) {
        liveUpdatesHandle = window.LiveUpdates.connect({
            onEvent: (event) => {
                // 'settings'-config-event: courtCount kan være ændret — nulstil cachen
                if (event && event.type === 'config' && event.scope === 'settings') {
                    _overviewCourtCount = null;
                    turneringBaneAntal = null;
                    // Tabletten kan dele banen, mens "Redigér bane" er åben
                    if (currentEditingCourt != null && document.getElementById('editCourtModal')?.style.display === 'block') {
                        api.getSettings().then(() => opdaterU9IDialog()).catch(() => {});
                    }
                }
                scheduleOverviewRefresh();
            }
        });
    }

    // Start timer update interval (every second for smooth display)
    if (!timerUpdateInterval) {
        timerUpdateInterval = setInterval(updateAllTimerDisplays, 1000);
    }
}

// Saml hurtige events til een opdatering (fx naar flere baner gemmer samtidig)
let _overviewRefreshTimer = null;
function scheduleOverviewRefresh() {
    if (_overviewRefreshTimer || document.hidden) return;   // skjult fane: hentes, når den ses igen
    _overviewRefreshTimer = setTimeout(() => {
        _overviewRefreshTimer = null;
        loadCourtOverview();
    }, 150);
}

function stopAutoRefresh() {
    if (refreshInterval) {
        stopInterval(refreshInterval);
        refreshInterval = null;
    }
    if (timerUpdateInterval) {
        clearInterval(timerUpdateInterval);
        timerUpdateInterval = null;
    }
    if (liveUpdatesHandle) {
        liveUpdatesHandle.close();
        liveUpdatesHandle = null;
    }
}

function updateAllTimerDisplays() {
    // Update all court timer displays based on match start time
    Object.keys(courtTimers).forEach(courtNumber => {
        const timerData = courtTimers[courtNumber];
        if (timerData && timerData.isActive && timerData.matchStartTime) {
            const startTime = new Date(timerData.matchStartTime);
            const endTime = timerData.matchEndTime ? new Date(timerData.matchEndTime) : new Date();
            const elapsedMs = endTime - startTime;
            const currentSeconds = Math.floor(elapsedMs / 1000);

            // Find the timer element for this court
            const timerElement = document.querySelector(`[data-court-timer="${courtNumber}"]`);
            if (timerElement) {
                timerElement.textContent = formatDuration(currentSeconds);
            }
        }
    });
}

async function loadCourtOverview() {
    // Baneoversigten poller (+ SSE) kører hele tiden, men skal ikke hente og
    // rendere når dens sektion er skjult (admin er på Holdkamp/Turnering/Historik).
    const section = document.getElementById('courtOverviewSection');
    if (!section || section.style.display === 'none') return;
    try {
        // courtCount cachet — det ændres sjældent (og et 'settings'-config-event
        // nulstiller cachen). Undgår et getSettings-kald i hvert 2,5s-tick.
        if (_overviewCourtCount == null) {
            const settings = await api.getSettings();
            _overviewCourtCount = settings.courtCount;
        }
        const courtCount = _overviewCourtCount;
        const courtOverview = document.getElementById('courtOverview');

        // Tablets' batteri hvert 30. sekund (ikke i hvert 2,5 s-tick) — venter ikke
        if (Date.now() - _batterierHentet > BATTERI_HENT_MS) hentTabletBatterier();

        // Ét batch-kald til alle baner i stedet for ét getGameState pr. bane
        // (før: N+1 sekventielle requests hver 2,5 sek — 8 baner = 8 kald/tick).
        const allStates = await api.getAllGameStates();
        const byCourt = {};
        (allStates || []).forEach(s => { if (s && s.courtId != null) byCourt[s.courtId] = s; });

        // Build all cards first before updating DOM (prevents flickering)
        const fragment = document.createDocumentFragment();

        for (let i = 1; i <= courtCount; i++) {
            fragment.appendChild(createCourtCard(i, byCourt[i]));
            // Delt U9-bane: 3B (bane 103) står lige efter 3A
            if (window.Halvbaner && Halvbaner.erDelt(i, adminSettings)) {
                const b = Halvbaner.halvBNr(i);
                fragment.appendChild(createCourtCard(b, byCourt[b]));
            }
        }

        // Update DOM in one operation
        courtOverview.innerHTML = '';
        courtOverview.appendChild(fragment);
    } catch (error) {
        console.error('Failed to load court overview:', error);
        // Don't show alert during auto-refresh, just log
    }
}

// ── Tablets' batteri (klubbens egne tablets, dvs. faste bane-adgangslinks) ──
// Tælleren sender batteriet med sit livstegn hvert 10. sekund, mens skærmen er
// tændt; serveren holder det i hukommelsen (backend/taeller/batteri.js).
// Private telefoner (QR-koden) er der aldrig.
const BATTERI_HENT_MS = 30000;
const BATTERI_GAMMEL_SEK = 120;          // ældre = skærmen slukket / ingen forbindelse
const BATTERI_SKJUL_SEK = 2 * 3600;      // baneoversigten viser ikke en tablet, der har været væk i timevis
let _tabletBatterier = [];
let _batterierHentet = 0;

async function hentTabletBatterier() {
    _batterierHentet = Date.now();
    try {
        const liste = await api.getTabletBatterier();
        _tabletBatterier = (liste || []).map(b => ({ ...b, hentet: Date.now() }));
    } catch { /* batteriet er en bonus — behold det sidste */ }
    return _tabletBatterier;
}

// Sekunder siden tabletten sidst meldte sig, regnet frem til nu
function batteriAlder(b) {
    return (b.sekunderSiden || 0) + Math.round((Date.now() - (b.hentet || Date.now())) / 1000);
}

function batteriTekst(b) {
    const alder = batteriAlder(b);
    return `${escapeHtml(b.enhed || 'Tablet')}: ${b.procent} %${b.lader ? ', lader' : ''}`
        + (alder > BATTERI_GAMMEL_SEK ? ` — sidst set for ${skaermVarighed(alder)} siden` : '');
}

// Mærket: grøn når den lader, gul under 20 %, rød under 10 %; dæmpet når tallet er gammelt
function batteriMaerke(b) {
    const alder = batteriAlder(b);
    const type = b.lader ? 'vundet' : b.procent <= 10 ? 'fare' : b.procent <= 20 ? 'afventer' : 'neutral';
    const gammel = alder > BATTERI_GAMMEL_SEK;
    return `<span class="maerke maerke--${type} batteri-maerke${gammel ? ' batteri-maerke--gammel' : ''}" title="${batteriTekst(b)}">`
        + `${Ikon(b.lader ? 'lyn' : 'batteri')} ${b.procent} %${gammel ? ` · ${skaermVarighed(alder)}` : ''}</span>`;
}

// Baneoversigten: den tablet på banen, der senest har meldt sig
function baneBatteriHtml(courtNumber) {
    const b = _tabletBatterier
        .filter(x => x.bane === courtNumber && batteriAlder(x) <= BATTERI_SKJUL_SEK)
        .sort((x, y) => batteriAlder(x) - batteriAlder(y))[0];
    return b ? batteriMaerke(b) : '';
}

// Adgangslinks: alle tablets, der bruger linket
function renderTabletBatterier(liste) {
    if (!liste.length) return '';
    return liste.map(b => {
        const alder = batteriAlder(b);
        const hvornaar = alder > BATTERI_GAMMEL_SEK ? `sidst set for ${skaermVarighed(alder)} siden` : 'lige nu';
        return `
        <div class="tekst-daempet tekst-lille luft-over-4">${batteriMaerke(b)}
            ${escapeHtml(b.enhed || 'Tablet')}${b.bane ? ` på bane ${b.bane}` : ''}${b.lader ? ' · lader' : ''} · ${hvornaar}</div>`;
    }).join('');
}

function createCourtCard(courtNumber, state) {
    const card = document.createElement('div');
    card.className = 'court-card';
    const batteriHtml = baneBatteriHtml(courtNumber);

    try {
        if (!state || !state.isActive) {
            // Remove from active timers if court is inactive
            if (courtTimers[courtNumber]) {
                delete courtTimers[courtNumber];
            }

            card.innerHTML = `
                <div class="court-header">
                    <h3>Bane ${baneNavnAdmin(courtNumber)}${u9Maerke(courtNumber)}</h3>
                    <span class="court-header__hoejre">${batteriHtml}<span class="court-status inactive">Inaktiv</span></span>
                </div>
                <div class="court-empty">
                    Ingen aktiv kamp
                </div>
                <div class="court-actions">
                    <button class="btn-secondary" onclick="openEditModal(${courtNumber})">Redigér bane</button>
                    <button class="btn-secondary btn-sm btn-latest-match" onclick="showLatestMatch(${courtNumber})">Seneste kamp</button>
                </div>
            `;
            return card;
        }

        const isActive = state.isActive;
        const isDoubles = state.isDoubles || false;
        const player1Display = isDoubles && state.player1.name2
            ? `${escapeHtml(state.player1.name)}<br>${escapeHtml(state.player1.name2)}`
            : escapeHtml(state.player1.name);
        const player2Display = isDoubles && state.player2.name2
            ? `${escapeHtml(state.player2.name)}<br>${escapeHtml(state.player2.name2)}`
            : escapeHtml(state.player2.name);

        // Store timer data for continuous updates
        courtTimers[courtNumber] = {
            matchStartTime: state.matchStartTime,
            matchEndTime: state.matchEndTime,
            isActive: isActive
        };

        card.innerHTML = `
            <div class="court-header">
                <h3>Bane ${baneNavnAdmin(courtNumber)}${u9Maerke(courtNumber)}${isDoubles ? ' <span style="font-size: 0.7em; color: var(--color-accent);">(Double)</span>' : ''}</h3>
                <span class="court-header__hoejre">${batteriHtml}<span class="court-status ${isActive ? 'active' : 'inactive'}">
                    ${isActive ? 'Aktiv' : 'Inaktiv'}
                </span></span>
            </div>
            <div class="court-match">
                <div class="court-players">
                    <div class="player-info">
                        <div class="player-name">${player1Display}</div>
                        <div class="player-score">${state.player1.score}</div>
                    </div>
                    <div class="vs-divider">VS</div>
                    <div class="player-info">
                        <div class="player-name">${player2Display}</div>
                        <div class="player-score">${state.player2.score}</div>
                    </div>
                </div>
                <div class="court-meta">
                    <div class="meta-item">
                        <span class="meta-label">Sæt Vundet</span>
                        <span class="meta-value">${state.player1.games} - ${state.player2.games}</span>
                    </div>
                    <div class="meta-item">
                        <span class="meta-label">Varighed</span>
                        <span class="meta-value" data-court-timer="${courtNumber}">${calculateElapsedTime(state)}</span>
                    </div>
                </div>
            </div>
            <div class="court-actions">
                <button class="btn-secondary" onclick="openEditModal(${courtNumber})">Redigér bane</button>
                <button class="btn-secondary btn-sm btn-latest-match" onclick="showLatestMatch(${courtNumber})">Seneste kamp</button>
            </div>
        `;

        return card;
    } catch (error) {
        console.error(`Failed to load court ${courtNumber}:`, error);
        // Show empty court card on error
        card.innerHTML = `
            <div class="court-header">
                <h3>Bane ${baneNavnAdmin(courtNumber)}${u9Maerke(courtNumber)}</h3>
                <span class="court-header__hoejre">${batteriHtml}<span class="court-status inactive">Inaktiv</span></span>
            </div>
            <div class="court-empty">
                Kunne ikke indlæse data
            </div>
            <div class="court-actions">
                <button class="btn-secondary" onclick="openEditModal(${courtNumber})">Redigér bane</button>
                <button class="btn-secondary btn-sm btn-latest-match" onclick="showLatestMatch(${courtNumber})">Seneste kamp</button>
            </div>
        `;
        return card;
    }
}

// escapeHtml moved to utils.js
const escapeHtml = window.BadmintonUtils.escapeHtml;

function formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// Varighed for holdkamp-delkampe og turneringskampe ud fra started_at/finished_at
// (migration 026). Tom streng hvis en af dem mangler — fx kampe spillet før
// starttiden blev gemt.
function varighedFra(startedAt, finishedAt) {
    if (!startedAt || !finishedAt) return '';
    const s = Math.round((new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 1000);
    return Number.isFinite(s) && s >= 0 ? formatDuration(s) : '';
}

function calculateElapsedTime(state) {
    if (!state.matchStartTime) {
        return '00:00';
    }

    const startTime = new Date(state.matchStartTime);
    const endTime = state.matchEndTime ? new Date(state.matchEndTime) : new Date();
    const elapsedMs = endTime - startTime;
    const elapsedSeconds = Math.floor(elapsedMs / 1000);

    return formatDuration(elapsedSeconds);
}

// saveCourtCount and changePassword functions moved to settings-script.js

async function deleteAllMatchHistory() {
    // Tre forskellige modes — én pr. tab. Tidligere faldt 'tournament' fejlagtigt i
    // 'single'-grenen, hvilket sletter ALLE enkelt-kampe i stedet for turneringerne.
    const mode = activeHistoryTab === 'team' ? 'team'
               : activeHistoryTab === 'tournament' ? 'tournament'
               : 'single';

    const config = {
        single: {
            msg1: 'Er du sikker på at du vil slette ALT kamphistorik for enkelt-kampe? Dette kan ikke fortrydes!',
            msg2: 'Dette vil permanent slette hele enkelt-kamphistorikken. Er du helt sikker?',
            success: 'Alt enkelt-kamphistorik er blevet slettet!',
            apiCall: () => api.deleteAllMatchHistory(),
            refresh: () => loadAllMatches()
        },
        team: {
            msg1: 'Er du sikker på at du vil slette al holdkamphistorik? (holdkampe i gang bevares)',
            msg2: 'Dette vil permanent slette alle AFSLUTTEDE holdkampe og deres kampe. Holdkampe i gang bevares. Er du helt sikker?',
            success: 'Al holdkamphistorik er blevet slettet!',
            apiCall: () => api.deleteAllTeamMatches(),
            refresh: () => loadTeamMatchHistory()
        },
        tournament: {
            msg1: 'Er du sikker på at du vil slette al turneringshistorik? (aktive turneringer bevares)',
            msg2: 'Dette vil permanent slette alle AFSLUTTEDE turneringer og deres kampe. Aktive turneringer bevares. Er du helt sikker?',
            success: 'Al turneringshistorik er blevet slettet!',
            apiCall: () => api.deleteAllTournaments(),
            refresh: () => loadTournamentMatchHistory()
        }
    }[mode];

    showMessage(
        'ADVARSEL',
        config.msg1,
        [
            {
                text: 'Ja, fortsæt',
                callback: () => {
                    showMessage(
                        'SIDSTE ADVARSEL',
                        config.msg2,
                        [
                            {
                                text: 'Ja, slet alt',
                                callback: async () => {
                                    try {
                                        await config.apiCall();
                                        showMessage('Succes', config.success);
                                        await config.refresh();
                                    } catch (error) {
                                        console.error('Failed to delete match history:', error);
                                        showMessage('Fejl', 'Kunne ikke slette historik. Tjek din forbindelse.');
                                    }
                                },
                                style: 'danger'
                            },
                            { text: 'Annuller', callback: null, style: 'secondary' }
                        ]
                    );
                },
                style: 'danger'
            },
            { text: 'Annuller', callback: null, style: 'secondary' }
        ]
    );
}

async function openEditModal(courtNumber) {
    currentEditingCourt = courtNumber;

    try { await api.getSettings(); } catch (e) { /* de seneste kendte indstillinger */ }
    document.getElementById('editCourtNumber').textContent = baneNavnAdmin(courtNumber);
    opdaterU9Boks();

    try {
        const state = await api.getGameState(courtNumber);

        if (state && state.player1 && state.player2) {
            // Only set values if they're not the default placeholder text
            document.getElementById('editPlayer1Name').value = (state.player1.name && state.player1.name !== 'Spiller 1') ? state.player1.name : '';
            document.getElementById('editPlayer2Name').value = (state.player2.name && state.player2.name !== 'Spiller 2') ? state.player2.name : '';
            document.getElementById('editPlayer1Name2').value = (state.player1.name2 && state.player1.name2 !== 'Makker 1') ? state.player1.name2 : '';
            document.getElementById('editPlayer2Name2').value = (state.player2.name2 && state.player2.name2 !== 'Makker 2') ? state.player2.name2 : '';
            document.getElementById('editCourtActive').checked = state.isActive || false;
            document.getElementById('editDoublesMode').checked = state.isDoubles || false;
            document.getElementById('editGameMode').checked = (state.gameMode === '15');
        } else {
            // Empty values for new court (placeholder will show)
            document.getElementById('editPlayer1Name').value = '';
            document.getElementById('editPlayer2Name').value = '';
            document.getElementById('editPlayer1Name2').value = '';
            document.getElementById('editPlayer2Name2').value = '';
            document.getElementById('editCourtActive').checked = false;
            document.getElementById('editDoublesMode').checked = false;
            document.getElementById('editGameMode').checked = false;
        }

        // Update visibility of partner fields
        _dialogDelt = Halvbaner.erDelt(Halvbaner.fysiskNr(courtNumber), adminSettings);
        laasDoubleVedU9();
        toggleEditDoublesMode();

        // Populér "Planlagt kamp" dropdown med pending matches fra aktive turneringer
        await populateEditTournamentDropdown();

        document.getElementById('editCourtModal').style.display = 'block';
    } catch (error) {
        console.error(`Failed to load court ${courtNumber} for editing:`, error);
        showMessage('Fejl', 'Kunne ikke indlæse banedata. Tjek din forbindelse.');
    }
}

// ---- U9-halvbane i "Redigér bane" (docs/u9-halvbaner.md) ----
// Bruges sjældent, så det er bare en kontakt i dialogen. Den gemmes med det
// samme (uafhængigt af "Gem ændringer"). Spilles der på en halvdel, kan banen
// ikke gøres hel — admin kan i stedet bede om, at den bliver hel, når begge
// halvdele er ledige. Banen bliver også hel af sig selv efter 2 timer uden kampe.
function opdaterU9Boks(fejl) {
    const boks = document.getElementById('editU9Boks');
    if (!boks || !window.Halvbaner) return;
    const nr = currentEditingCourt;
    const fysisk = Halvbaner.fysiskNr(nr);
    const delt = Halvbaner.erDelt(fysisk, adminSettings);
    const helNaarFaerdig = delt && (adminSettings?.u9HelNaarFaerdig || []).includes(fysisk);
    boks.style.display = '';
    const kontakt = document.getElementById('editU9Delt');
    const tekst = document.getElementById('editU9Tekst');
    const venter = document.getElementById('editU9Venter');
    const venterTekst = document.getElementById('editU9VenterTekst');
    const knap = document.getElementById('editU9HelNaarFaerdig');
    document.getElementById('editU9Navne').textContent = `${fysisk}A/${fysisk}B`;

    if (Halvbaner.erHalvB(nr)) {
        // Halvdel B: banen gøres hel fra bane 3 (3A)
        kontakt.closest('.active-toggle').style.display = 'none';
        tekst.textContent = `Halvbane ${fysisk}B tælles med telefon via QR-koden på TV'et. Banen gøres hel igen under Bane ${fysisk}A.`;
        venter.style.display = 'none';
        return;
    }
    kontakt.closest('.active-toggle').style.display = '';
    kontakt.checked = delt;
    kontakt.disabled = false;
    tekst.textContent = delt
        ? `Bane ${fysisk} er delt. Tabletten tæller ${fysisk}A, og ${fysisk}B tælles med telefon via QR-koden på TV'et. Banen bliver hel igen af sig selv efter 2 timer uden kampe.`
        : 'Til U9, der spiller single på halv bane: banen deles i to, så der kan spilles to kampe på én bane.';

    if (helNaarFaerdig) {
        venter.style.display = '';
        venterTekst.textContent = `Banen bliver hel, når begge halvdele er ledige.`;
        knap.textContent = 'Fortryd';
        knap.onclick = () => saetU9(fysisk, { fortryd: true });
    } else if (fejl) {
        venter.style.display = '';
        venterTekst.textContent = fejl;
        knap.textContent = 'Gør hel, når begge halvdele er færdige';
        knap.onclick = () => saetU9(fysisk, { delt: false, naarFaerdig: true });
    } else {
        venter.style.display = 'none';
    }
}

// U9-halvbaner er til single: på en delt bane kan "Double" ikke slås til her.
// En double, der allerede er i gang, bliver stående (serveren rydder kun
// Double, når banen deles, mens den er ledig).
function laasDoubleVedU9() {
    const double = document.getElementById('editDoublesMode');
    if (!double || !window.Halvbaner || currentEditingCourt == null) return;
    const delt = Halvbaner.erDelt(Halvbaner.fysiskNr(currentEditingCourt), adminSettings);
    double.disabled = delt;
    double.closest('label').title = delt ? 'Banen er delt til U9 (single). Gør banen hel for at spille double.' : '';
    double.closest('label').style.opacity = delt ? '0.5' : '';
}

// U9-boksen og Double-kontakten i den åbne dialog efter en ændring af delingen
// (herfra eller fra tabletten). Double følger serverens bane, når delingen
// har ændret sig: serveren rydder Double, når en ledig bane deles.
let _dialogDelt = null;
async function opdaterU9IDialog(fejl) {
    if (currentEditingCourt == null) return;
    opdaterU9Boks(fejl);
    const delt = Halvbaner.erDelt(Halvbaner.fysiskNr(currentEditingCourt), adminSettings);
    if (delt !== _dialogDelt) {
        _dialogDelt = delt;
        try {
            const state = await api.getGameState(currentEditingCourt);
            document.getElementById('editDoublesMode').checked = !!(state && state.isDoubles);
        } catch (e) { /* uændret */ }
    }
    laasDoubleVedU9();
    toggleEditDoublesMode();
}

async function saetU9(fysisk, data) {
    const kontakt = document.getElementById('editU9Delt');
    kontakt.disabled = true;
    let fejl = null;
    try {
        await api.saetU9Halvbane(fysisk, data);
    } catch (error) {
        if (error.status === 409 && error.body?.code === 'halvbane_i_brug') fejl = error.body.error;
        else showMessage('Fejl', error.body?.error || error.message || 'U9-halvbanen kunne ikke gemmes. Prøv igen.');
    }
    try { await api.getSettings(); } catch (e) { /* vises med de seneste kendte */ }
    await opdaterU9IDialog(fejl);
    _overviewCourtCount = null;
    scheduleOverviewRefresh();
}

document.addEventListener('DOMContentLoaded', () => {
    const kontakt = document.getElementById('editU9Delt');
    if (kontakt) kontakt.addEventListener('change', () => saetU9(Halvbaner.fysiskNr(currentEditingCourt), { delt: kontakt.checked }));
});

// ---- Turneringskampe: tidspunkt, søgning og spillere i gang ----

const UGEDAG_KORT = ['sø', 'ma', 'ti', 'on', 'to', 'fr', 'lø'];

// TS' planlagte tidspunkt ("2026-11-21 09:30") som "lø 09:30"; '' uden tidspunkt
function turneringTid(planned) {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})$/.exec(planned || '');
    if (!m) return '';
    const dag = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay();
    return `${UGEDAG_KORT[dag]} ${m[4]}`;
}

// Rækken: label uden runde ("U11 D HS — Runde 2" → "U11 D HS")
function turneringRaekke(label) {
    return String(label || '').split(' — ')[0].trim();
}

function turneringSide(m, side) {
    const a = m[`side${side}_player1`], b = m[`side${side}_player2`];
    return m.doubles ? `${a || '?'}${b ? ' & ' + b : ''}` : (a || '?');
}

// Navn uden seed-mærke ("Anna [3/4]" → "anna"), til sammenligning
const turneringNavn = (s) => String(s || '').replace(/\s*\[[^\]]*\]\s*$/, '').trim().toLowerCase();

// Rækken uden pulje ("U15 B DS - Pulje 4 — Runde 1" og "U15 B DS — Kvartfinale" → "U15 B DS")
function turneringRaekkeUdenPulje(label) {
    return turneringRaekke(label).replace(/\s*[-–]\s*pulje\b.*$/i, '').trim();
}

// Søgetekst: små bogstaver, uden accenter, ø/æ som o/ae ("Østergaard" findes med "oster")
function forslagNorm(s) {
    return String(s || '').toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae')
        .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Turneringens spillere ud fra kampene: navnet som det står i kampene (så klub og
// logo følger med) og de rækker, spilleren er med i
function turneringSpillere(tournamentId) {
    const t = sidsteTurneringer.find(x => x.id === tournamentId);
    const spillere = new Map();
    for (const m of (t && t.matches) || []) {
        const raekke = turneringRaekkeUdenPulje(m.label);
        for (const felt of ['side1_player1', 'side1_player2', 'side2_player1', 'side2_player2']) {
            const navn = String(m[felt] || '').trim();
            const noegle = turneringNavn(navn);
            if (!noegle || noegle === '?') continue;
            let s = spillere.get(noegle);
            if (!s) { s = { navn, raekker: new Map() }; spillere.set(noegle, s); }
            if (raekke) s.raekker.set(raekke.toLowerCase(), raekke);
        }
    }
    return [...spillere.values()];
}

// Forslag til navnefelterne i "Tilføj kamp" og "Rediger": turneringens spillere,
// søgbare på navn og klub. Spillere fra kampens egen række (labelfeltet) står først;
// med tomt felt vises kun dem — så en kvartfinale kan udfyldes med to tryk.
function turneringSpillerForslag(tournamentId, term, labelInputId) {
    const labelEl = document.getElementById(labelInputId);
    const raekke = turneringRaekkeUdenPulje(labelEl ? labelEl.value : '').toLowerCase();
    const ord = forslagNorm(term).split(/\s+/).filter(Boolean);
    const klubAf = (navn) => (window.LogoMatch && _adminClubByName[LogoMatch.normalizeName(navn)]) || '';
    const fund = [];
    for (const s of turneringSpillere(tournamentId)) {
        // "U15 B HS — Kvartfinale" og "U15 B HS kvartfinale" hører begge til "U15 B HS"
        const iRaekke = !!raekke && [...s.raekker.keys()].some(k => raekke === k || raekke.startsWith(k + ' '));
        if (!ord.length && !iRaekke) continue;
        const klub = klubAf(s.navn);
        let starter = false;
        if (ord.length) {
            if (!ord.every(o => forslagNorm(`${s.navn} ${klub}`).includes(o))) continue;
            starter = forslagNorm(s.navn).split(/\s+/).some(w => w.startsWith(ord[0]));
        }
        fund.push({ s, klub, iRaekke, starter });
    }
    fund.sort((a, b) => (b.iRaekke - a.iRaekke) || (b.starter - a.starter) ||
        a.s.navn.localeCompare(b.s.navn, 'da'));
    return fund.slice(0, ord.length ? 12 : 40).map(({ s, klub }) => {
        const logo = window.LogoMatch && LogoMatch.resolvePlayerLogo
            ? LogoMatch.resolvePlayerLogo(s.navn, {
                playerLogos: _adminPlayerLogos, clubByName: _adminClubByName, logos: _adminLogoCache
              })
            : null;
        return {
            name: s.navn,
            info: [klub, [...s.raekker.values()].join(', ')].filter(Boolean).join(' · '),
            logoUrl: logo ? logo.url : null
        };
    });
}

// Spillere i en igangværende turneringskamp → banen ("anna" → 3)
function spillereIGang(tournaments) {
    const iGang = new Map();
    for (const t of (tournaments || [])) {
        for (const m of (t.matches || [])) {
            if (m.status !== 'active' || m.court_number == null) continue;
            for (const n of [m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2]) {
                if (n) iGang.set(turneringNavn(n), m.court_number);
            }
        }
    }
    return iGang;
}

// "Anna (bane 3)" for kampens spillere, der lige nu spiller på en anden bane
function travleSpillere(m, iGang, egenBane = null) {
    const ud = [];
    for (const n of [m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2]) {
        const bane = n ? iGang.get(turneringNavn(n)) : undefined;
        if (bane != null && bane !== egenBane) ud.push(`${n} (bane ${baneNavnAdmin(bane)})`);
    }
    return ud;
}

// ---- Tildel bane direkte fra turneringen (kontrolcenteret, admin-turnering.js) ----
let turneringBaneAntal = null;              // klubbens antal baner (nulstilles ved 'settings')
let turneringOptagneBaner = new Map();      // bane → { match } (turneringskamp) eller { spilles: true }

// Baner med en turneringskamp i gang, eller hvor der tælles på tabletten lige nu
function optagneBaner(tournaments, gameStates) {
    const optaget = new Map();
    for (const t of (tournaments || [])) {
        for (const m of (t.matches || [])) {
            if (m.status === 'active' && m.court_number != null) optaget.set(Number(m.court_number), { match: m });
        }
    }
    for (const c of (gameStates || [])) {
        const spilles = c && c.isActive && !c.matchCompleted && (c.player1?.score > 0 || c.player2?.score > 0
            || c.player1?.games > 0 || c.player2?.games > 0 || c.timerSeconds > 0);
        if (spilles && !optaget.has(Number(c.courtId))) optaget.set(Number(c.courtId), { spilles: true });
    }
    return optaget;
}

// Samme vej som bane-dialogen: tildel kampen (serveren afviser, hvis der
// spilles på banen), og skriv navnene på banen, så baneoversigten viser dem
// med det samme — tabletten henter selv kampen.
async function tildelTurneringskampBane(tournamentId, matchId, bane) {
    const t = sidsteTurneringer.find(x => x.id === tournamentId);
    const m = t && (t.matches || []).find(x => x.id === matchId);
    if (!m || !bane) return;

    const advarsler = [];
    const paaBanen = turneringOptagneBaner.get(bane);
    if (paaBanen && paaBanen.match && paaBanen.match.id !== m.id) {
        const a = paaBanen.match;
        // Tabletten skifter selv til den nye kamp (også single/double), når der
        // ikke er talt på den gamle — ingen genindlæsning (nr. 105)
        advarsler.push(`Bane ${baneNavnAdmin(bane)} har allerede kampen ${turneringSide(a, 1)} vs ${turneringSide(a, 2)}. Den kommer tilbage på listen som ventende.`);
    }
    const travle = travleSpillere(m, spillereIGang(sidsteTurneringer), bane);
    if (travle.length) advarsler.push(`Spiller lige nu: ${travle.join(', ')}.`);
    if (advarsler.length) {
        const ok = await BadmintonUtils.confirmDialog(`Sæt kampen på bane ${baneNavnAdmin(bane)}?`, advarsler.join('\n\n'),
            { okText: 'Sæt på bane' });
        if (!ok) return;
    }

    try {
        const svar = await medBaneBekraeftelse((force, ekstra) => api.updateTournamentMatch(tournamentId, matchId, {
            courtNumber: bane,
            status: 'active',
            ...(force ? { force: true } : {}),
            ...ekstra
        }));
        if (svar === BANE_ANNULLERET) return;
    } catch (error) {
        console.error('Failed to assign tournament match from list:', error);
        showMessage('Fejl', baneAfvistTekst(error) || 'Kampen kunne ikke sættes på banen. Prøv igen.');
        return;
    }

    try {
        // En double på en U9-halvbane er allerede bekræftet ovenfor (medBaneBekraeftelse)
        await api.updateCourt(bane, { isActive: true, isDoubles: !!m.doubles, tilladDoubleHalvbane: true });
        await api.updateGameState(bane, {
            player1: { name: m.side1_player1 || 'Spiller 1', name2: m.side1_player2 || 'Makker 1' },
            player2: { name: m.side2_player1 || 'Spiller 2', name2: m.side2_player2 || 'Makker 2' }
        }, true);
    } catch (error) {
        // Kampen ER tildelt — tabletten henter den selv; kun baneoversigten venter lidt
        console.error('Names to court after assignment failed:', error);
    }
    await loadActiveTournaments();
}

// ---- Manuelt resultat for en turneringskamp (baner uden tæller) ----
// kamp-id → hvor formularen er åben: 'turnering' (Turnering-siden) eller
// 'historik' (Kamphistorik → Turnering). Kun ét sted ad gangen, så felternes
// id'er aldrig findes to gange i siden.
const turneringResultatAaben = new Map();
const turneringResultatKladde = new Map();     // kamp-id → { saet: [[a,b] x3], vinder, wo, foerTid } — overlever genoptegningen

const turneringHold = (a, b) => [a, b].filter(Boolean).join(' / ');
const AFSLUTTET_FOER_TID = ' (afsluttet før tid)';

// Eksisterende resultat som udgangspunkt (Ret resultat)
function turneringResultatFraKamp(m) {
    const wo = m.set_scores === 'W.O.';
    const foerTid = !wo && String(m.set_scores || '').endsWith(AFSLUTTET_FOER_TID);
    const tal = wo ? [] : orientHistorySetScoreNumbers(m.set_scores, turneringHold(m.side1_player1, m.side1_player2));
    const saet = [0, 1, 2].map(i => (tal[i] ? tal[i].split('-') : ['', '']));
    return { saet, vinder: m.winner_team === 1 || m.winner_team === 2 ? m.winner_team : null, wo, foerTid };
}

function laesTurneringResultat(id) {
    const form = document.querySelector(`[data-turnering-resultat="${id}"]`);
    const vaerdi = el => (document.getElementById(el)?.value || '').trim();
    const vinder = document.querySelector(`input[name="trVinder_${id}"]:checked`);
    return {
        saet: [1, 2, 3].map(s => [vaerdi(`trS${s}a_${id}`), vaerdi(`trS${s}b_${id}`)]),
        vinder: vinder ? Number(vinder.value) : null,
        wo: form?.dataset.wo === 'true',
        foerTid: form?.dataset.foerTid === 'true'
    };
}

function toggleTurneringResultat(id, hvor = 'turnering') {
    if (turneringResultatAaben.get(id) === hvor) {
        turneringResultatAaben.delete(id);
        turneringResultatKladde.delete(id);
    } else {
        turneringResultatAaben.set(id, hvor);
    }
    if (hvor === 'historik') visTurneringHistorik();
    else renderTournaments(sidsteTurneringer);
}

// Kampen fra den liste, formularen er tegnet fra: Turnering-siden eller
// historikken (også afsluttede turneringer). Før blev Turnering-sidens liste
// altid spurgt først — men den fryser, når admin forlader siden, så "Ret
// resultat" i historikken kunne se en færdig kamp som stadig på banen og
// rydde den kamp, der spilles der nu (nr. 106)
function findTurneringskamp(tournamentId, matchId, hvor = 'turnering') {
    const liste = hvor === 'historik' ? sidsteTurneringHistorik : sidsteTurneringer;
    const t = (liste || []).find(x => x.id === tournamentId);
    return (t && (t.matches || []).find(x => x.id === matchId)) || null;
}

function renderTurneringResultatForm(tournamentId, m, hvor = 'turnering') {
    const k = turneringResultatKladde.get(m.id) || turneringResultatFraKamp(m);
    const side = n => escapeHtml(n === 1 ? turneringSide(m, 1) : turneringSide(m, 2));
    const felt = (s, i) => `<input id="trS${s}${i ? 'b' : 'a'}_${m.id}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2"
        placeholder="–" value="${escapeHtml(k.saet[s - 1][i] || '')}" class="saet-felt saet-felt--${i + 1}"
        oninput="this.value=this.value.replace(/[^0-9]/g,''); turneringResultatVinder(${m.id})">`;
    const paaBane = m.status === 'active' && m.court_number != null
        ? `<div class="formular-boks__note">Kampen står på bane ${m.court_number}. Når resultatet gemmes, ryddes banen.</div>` : '';
    return `
        <div data-turnering-resultat="${m.id}" data-wo="${k.wo}" data-foer-tid="${!!k.foerTid}" class="formular-boks formular-boks--advarsel">
            <div class="formular-boks__titel">${m.status === 'finished' ? 'Ret resultat' : 'Indtast resultat'}</div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Sætscore (${side(1)} – ${side(2)})</div>
                <div class="saet-felter">
                    ${[1, 2, 3].map(s => `
                    <div class="saet-kolonne">
                        <span class="tekst-daempet tekst-lille">Sæt ${s}${s === 3 ? ' *' : ''}</span>
                        <div class="saet-par">${felt(s, 0)}<span class="tekst-daempet" style="font-size:1.2em;">–</span>${felt(s, 1)}</div>
                    </div>`).join('')}
                </div>
                <div class="formular-boks__note">* Sæt 3 kun hvis nødvendigt. "Før tid": kampen blev stoppet (fx skade) — kun sidste sæt må være uafsluttet, og vinderen er den, du vælger.</div>
            </div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Vinder</div>
                <div class="formular-boks__knapper">
                    <label class="vinder-valg vinder-valg--1"><input type="radio" name="trVinder_${m.id}" value="1" ${k.vinder === 1 ? 'checked' : ''}> ${side(1)}</label>
                    <label class="vinder-valg vinder-valg--2"><input type="radio" name="trVinder_${m.id}" value="2" ${k.vinder === 2 ? 'checked' : ''}> ${side(2)}</label>
                    <button id="trWO_${m.id}" onclick="toggleTurneringWO(${m.id})" class="btn-secondary btn-sm${k.wo ? ' er-valgt' : ''}">W.O.</button>
                    <button id="trFoerTid_${m.id}" onclick="toggleTurneringFoerTid(${m.id})" class="btn-secondary btn-sm${k.foerTid ? ' er-valgt' : ''}">Før tid</button>
                </div>
            </div>
            ${paaBane}
            <div class="formular-boks__knapper">
                <button onclick="gemTurneringResultat(${tournamentId}, ${m.id})" class="btn-primary btn-sm">Gem resultat</button>
                <button onclick="toggleTurneringResultat(${m.id}, '${hvor}')" class="btn-secondary btn-sm">Annuller</button>
            </div>
        </div>`;
}

function toggleTurneringWO(id) {
    const form = document.querySelector(`[data-turnering-resultat="${id}"]`);
    if (!form) return;
    const wo = form.dataset.wo !== 'true';
    form.dataset.wo = String(wo);
    document.getElementById(`trWO_${id}`)?.classList.toggle('er-valgt', wo);
    if (wo) {
        form.dataset.foerTid = 'false';
        document.getElementById(`trFoerTid_${id}`)?.classList.remove('er-valgt');
    }
}

// "Før tid": kampen blev stoppet (skade, opgivet) — sidste sæt må være
// uafsluttet, og vinderen vælges frit (nr. 48). Udelukker W.O.
function toggleTurneringFoerTid(id) {
    const form = document.querySelector(`[data-turnering-resultat="${id}"]`);
    if (!form) return;
    const til = form.dataset.foerTid !== 'true';
    form.dataset.foerTid = String(til);
    document.getElementById(`trFoerTid_${id}`)?.classList.toggle('er-valgt', til);
    if (til) {
        form.dataset.wo = 'false';
        document.getElementById(`trWO_${id}`)?.classList.remove('er-valgt');
    }
}

// Sættenes vinder: den højeste score (pointreglerne er forskellige fra række
// til række, 15 eller 21, så her tælles kun hvem der fik flest i sættet)
function turneringSaetVinder([a, b]) {
    if (a === '' || b === '') return null;
    const x = Number(a), y = Number(b);
    return x > y ? 1 : y > x ? 2 : null;
}

function turneringResultatVinder(id) {
    const { saet } = laesTurneringResultat(id);
    let v1 = 0, v2 = 0;
    for (const s of saet) { const w = turneringSaetVinder(s); if (w === 1) v1++; else if (w === 2) v2++; }
    const vinder = v1 >= 2 ? 1 : v2 >= 2 ? 2 : null;
    if (vinder) {
        const radio = document.querySelector(`input[name="trVinder_${id}"][value="${vinder}"]`);
        if (radio) radio.checked = true;
    }
}

async function gemTurneringResultat(tournamentId, matchId) {
    const hvor = turneringResultatAaben.get(matchId) || 'turnering';
    const m = findTurneringskamp(tournamentId, matchId, hvor);
    if (!m) return;
    const { saet, vinder, wo, foerTid } = laesTurneringResultat(matchId);
    if (!vinder) { showMessage('Mangler vinder', 'Vælg hvem der vandt kampen.'); return; }

    let setScores = 'W.O.';
    if (!wo) {
        const udfyldt = saet.filter(([a, b]) => a !== '' && b !== '');
        if (saet.some(([a, b]) => (a === '') !== (b === ''))) {
            showMessage('Mangler score', 'Udfyld begge felter i hvert sæt, der er spillet.'); return;
        }
        // Sættene skal stå i rækkefølge (et tomt sæt 2 før et udfyldt sæt 3 giver ikke mening)
        const sidsteUdfyldte = saet.reduce((n, [a], i) => (a !== '' ? i + 1 : n), 0);
        if (udfyldt.length !== sidsteUdfyldte) { showMessage('Mangler sætscore', 'Udfyld sættene i rækkefølge.'); return; }
        if (foerTid && !udfyldt.length) { showMessage('Mangler sætscore', 'Udfyld mindst det sæt, kampen blev stoppet i.'); return; }
        if (!foerTid && udfyldt.length < 2) { showMessage('Mangler sætscore', 'Udfyld sæt 1 og 2 — eller vælg W.O. eller "Før tid".'); return; }
        // Badmintonreglerne (js/taeller-regler.js, samme som tavlen): lovlige sæt
        // (15/21 eller 21/30 — rækken kan spille begge, men alle sæt efter den
        // samme), ikke flere sæt end kampen varer, og vinderen passer
        const tjek = TaellerRegler.tjekResultat(udfyldt, { foerTid });
        if (!tjek.ok) { showMessage('Ugyldig score', tjek.fejl); return; }
        if (!foerTid && tjek.vinder !== vinder) {
            showMessage('Vinderen passer ikke', 'Den valgte vinder har ikke vundet kampen efter sætscoren. Ret vinderen eller sætscoren.'); return;
        }
        const s1 = turneringHold(m.side1_player1, m.side1_player2) || 'Side 1';
        const s2 = turneringHold(m.side2_player1, m.side2_player2) || 'Side 2';
        setScores = udfyldt.map(([a, b]) => `${s1} ${Number(a)}-${Number(b)} ${s2}`).join(', ')
            + (foerTid ? AFSLUTTET_FOER_TID : '');
    }

    // Fra historikken rettes kun resultatet: ingen status og ingen bane (nr. 106).
    // Fra Turnering-siden: står kampen på en bane, ryddes den — admin bekræfter
    // først, og serveren rydder kun, hvis kampen stadig står på netop den bane,
    // når kaldet lander (før: et separat "Ryd banen" ud fra admins kopi)
    const fraHistorik = hvor === 'historik';
    const bane = !fraHistorik && m.status === 'active' && m.court_number != null ? Number(m.court_number) : null;
    if (bane) {
        const ok = await BadmintonUtils.confirmDialog(`Gem resultat og ryd bane ${bane}?`,
            `Kampen står på bane ${bane}. Tælles der på banen lige nu, går den stilling tabt.`,
            { danger: true, okText: 'Gem og ryd banen' });
        if (!ok) return;
    }

    try {
        await api.updateTournamentMatch(tournamentId, matchId, {
            ...(!fraHistorik && m.status !== 'finished' ? { status: 'finished' } : {}),
            ...(bane ? { rydBane: bane } : {}),
            winnerTeam: vinder,
            setScores
        });
    } catch (error) {
        console.error('Failed to save tournament result:', error);
        showMessage('Fejl', 'Resultatet kunne ikke gemmes. Prøv igen.');
        return;
    }
    turneringResultatAaben.delete(matchId);
    turneringResultatKladde.delete(matchId);
    await loadActiveTournaments();
    if (hvor === 'historik') await loadTournamentMatchHistory();
}

// Søgningen skal stå samlet i række, spillere eller turnering ("u11 c hs",
// "anna berg"). Hvert ord for sig var for løst: "c" fandt alle med et c i navnet.
function turneringMatcher(soegning, tekst) {
    const s = String(soegning || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return !s || tekst.toLowerCase().replace(/\s+/g, ' ').includes(s);
}

let editTurneringsValg = { items: [], flereTurneringer: false, iGang: new Map() };

// Tegn listen over ventende kampe i bane-dialogen, filtreret på søgefeltet og
// grupperet efter TS' tidspunkt. Det valgte bevares, hvis det stadig er med.
function visTurneringsValg() {
    const select = document.getElementById('editTournamentMatchSelect');
    if (!select) return;
    const soegning = document.getElementById('editTournamentMatchSearch')?.value || '';
    const valgt = select.value;
    const { items, flereTurneringer, iGang } = editTurneringsValg;

    select.innerHTML = '<option value="">-- Manuel (skriv navne nedenfor) --</option>';
    let gruppe = null, gruppeNavn = null, vist = 0;
    for (const { tournament, match } of items) {
        const side1 = turneringSide(match, 1), side2 = turneringSide(match, 2);
        const soegetekst = `${match.label || ''} ${side1} ${side2} ${tournament.name}`;
        // Den valgte kamp bliver stående, selv om søgningen ændres — ellers
        // forsvandt valget, mens navnene stod udfyldt nedenfor
        if (!turneringMatcher(soegning, soegetekst) && `${tournament.id}:${match.id}` !== valgt) continue;

        const tid = turneringTid(match.planned_time) || 'Uden tidspunkt';
        if (tid !== gruppeNavn) {
            gruppeNavn = tid;
            gruppe = document.createElement('optgroup');
            gruppe.label = tid;
            select.appendChild(gruppe);
        }
        const travle = travleSpillere(match, iGang, currentEditingCourt);
        const opt = document.createElement('option');
        opt.value = `${tournament.id}:${match.id}`;
        opt.textContent = `${travle.length ? '⚠ ' : ''}${flereTurneringer ? tournament.name + ': ' : ''}`
            + `${match.label ? match.label + ' — ' : ''}${side1} vs ${side2}`
            + (travle.length ? `  (spiller nu: ${travle.join(', ')})` : '');
        opt.dataset.match = JSON.stringify({
            id: match.id,
            doubles: !!match.doubles,
            side1_player1: match.side1_player1 || '',
            side1_player2: match.side1_player2 || '',
            side2_player1: match.side2_player1 || '',
            side2_player2: match.side2_player2 || ''
        });
        if (opt.value === valgt) opt.selected = true;
        gruppe.appendChild(opt);
        vist++;
    }

    const antal = document.getElementById('editTournamentMatchCount');
    if (antal) {
        antal.textContent = soegning.trim()
            ? `${vist} af ${items.length} ventende kampe`
            : `${items.length} ventende kampe`;
    }
}

async function populateEditTournamentDropdown() {
    const wrap = document.getElementById('editTournamentMatchWrap');
    const select = document.getElementById('editTournamentMatchSelect');
    if (!wrap || !select) return;

    try {
        const tournaments = await api.getActiveTournaments();
        // Saml alle pending matches på tværs af aktive turneringer (serveren
        // sorterer efter TS' planlagte tidspunkt)
        const items = [];
        for (const t of (tournaments || [])) {
            for (const m of (t.matches || [])) {
                if (m.status === 'pending') {
                    items.push({ tournament: t, match: m });
                }
            }
        }
        editTurneringsValg = {
            items,
            flereTurneringer: (tournaments || []).length > 1,
            iGang: spillereIGang(tournaments)
        };

        const soeg = document.getElementById('editTournamentMatchSearch');
        if (soeg) soeg.value = '';
        const advarsel = document.getElementById('editTournamentMatchWarn');
        if (advarsel) advarsel.style.display = 'none';

        if (items.length === 0) {
            wrap.style.display = 'none';
            select.innerHTML = '<option value="">-- Manuel (skriv navne nedenfor) --</option>';
            return;
        }

        visTurneringsValg();
        wrap.style.display = 'block';
    } catch (error) {
        console.error('Failed to populate tournament dropdown:', error);
        wrap.style.display = 'none';
    }
}

async function saveCourtChanges() {
    if (!currentEditingCourt) return;

    // Get values, use placeholder text only if field is empty
    const player1Value = document.getElementById('editPlayer1Name').value.trim();
    const player2Value = document.getElementById('editPlayer2Name').value.trim();
    const player1Value2 = document.getElementById('editPlayer1Name2').value.trim();
    const player2Value2 = document.getElementById('editPlayer2Name2').value.trim();

    const newPlayer1Name = player1Value || 'Spiller 1';
    const newPlayer2Name = player2Value || 'Spiller 2';
    const newPlayer1Name2 = player1Value2 || 'Makker 1';
    const newPlayer2Name2 = player2Value2 || 'Makker 2';
    const isActive = document.getElementById('editCourtActive').checked;
    const isDoubles = document.getElementById('editDoublesMode').checked;
    const gameMode = document.getElementById('editGameMode').checked ? '15' : '21';

    // Check if any changes have been made (names entered or settings changed)
    const hasChanges = player1Value || player2Value || player1Value2 || player2Value2;

    // If changes were made but court is not marked as active, ask user
    if (hasChanges && !isActive) {
        showMessage(
            'Markér banen som aktiv?',
            'Du har lavet ændringer til banen. Vil du markere banen som aktiv?',
            [
                {
                    text: 'Ja, Markér som Aktiv',
                    callback: () => {
                        // Set checkbox to checked and save
                        document.getElementById('editCourtActive').checked = true;
                        performSaveCourtChanges(true);
                    },
                    style: 'primary'
                },
                {
                    text: 'Nej, Gem uden at Aktivere',
                    callback: () => {
                        performSaveCourtChanges(false);
                    },
                    style: 'secondary'
                },
                {
                    text: 'Annuller',
                    callback: null,
                    style: 'secondary'
                }
            ]
        );
        return;
    }

    // No changes or already active - save directly
    await performSaveCourtChanges(isActive);
}

function onEditTournamentMatchChange() {
    const sel = document.getElementById('editTournamentMatchSelect');
    const value = sel?.value || '';

    // Advarsel, hvis en af kampens spillere lige nu spiller på en anden bane
    const advarsel = document.getElementById('editTournamentMatchWarn');
    if (advarsel) {
        const item = editTurneringsValg.items.find(x => `${x.tournament.id}:${x.match.id}` === value);
        const travle = item ? travleSpillere(item.match, editTurneringsValg.iGang, currentEditingCourt) : [];
        advarsel.textContent = travle.length ? `⚠ Spiller lige nu: ${travle.join(', ')}` : '';
        advarsel.style.display = travle.length ? 'block' : 'none';
    }
    if (!value) return;

    // Værdien er "tournamentId:matchId" og option text indeholder allerede spillerne.
    // Vi har dog ikke direct adgang til match-objektet her, så vi henter den via et data-attr.
    const opt = sel.options[sel.selectedIndex];
    const matchData = opt?.dataset?.match;
    if (!matchData) return;
    try {
        const match = JSON.parse(matchData);
        document.getElementById('editPlayer1Name').value = match.side1_player1 || '';
        document.getElementById('editPlayer1Name2').value = match.side1_player2 || '';
        document.getElementById('editPlayer2Name').value = match.side2_player1 || '';
        document.getElementById('editPlayer2Name2').value = match.side2_player2 || '';
        document.getElementById('editDoublesMode').checked = !!match.doubles;
        document.getElementById('editCourtActive').checked = true;
        toggleEditDoublesMode();
    } catch (e) {
        console.error('Failed to parse match data:', e);
    }
}

async function performSaveCourtChanges(isActive) {
    if (!currentEditingCourt) return;

    // Tjek om en planlagt turneringskamp er valgt — skal i givet fald låses som aktiv på banen
    const tSel = document.getElementById('editTournamentMatchSelect');
    const tournamentSelection = tSel?.value || '';
    let tournamentId = null;
    let tournamentMatchId = null;
    if (tournamentSelection) {
        const [tId, mId] = tournamentSelection.split(':').map(Number);
        if (tId && mId) { tournamentId = tId; tournamentMatchId = mId; }
    }

    // Get values again
    const player1Value = document.getElementById('editPlayer1Name').value.trim();
    const player2Value = document.getElementById('editPlayer2Name').value.trim();
    const player1Value2 = document.getElementById('editPlayer1Name2').value.trim();
    const player2Value2 = document.getElementById('editPlayer2Name2').value.trim();

    const newPlayer1Name = player1Value || 'Spiller 1';
    const newPlayer2Name = player2Value || 'Spiller 2';
    const newPlayer1Name2 = player1Value2 || 'Makker 1';
    const newPlayer2Name2 = player2Value2 || 'Makker 2';
    const isDoubles = document.getElementById('editDoublesMode').checked;
    const gameMode = document.getElementById('editGameMode').checked ? '15' : '21';

    try {
        // Valgt planlagt kamp: tildel den FØRST. Spilles der på banen, afviser
        // serveren (nr. 78), og admin skal bekræfte, at kampen afbrydes — ellers
        // gemmes intet. Før blev navnene skrevet først, og den igangværende kamps
        // stilling stod videre under turneringskampens navne.
        // Backend frigør automatisk samme bane fra andre matches i samme turnering.
        if (tournamentId && tournamentMatchId) {
            try {
                const svar = await medBaneBekraeftelse((force, ekstra) => api.updateTournamentMatch(tournamentId, tournamentMatchId, {
                    courtNumber: currentEditingCourt,
                    status: 'active',
                    ...(force ? { force: true } : {}),
                    ...ekstra
                }));
                if (svar === BANE_ANNULLERET) return;
            } catch (e) {
                console.error('Failed to assign tournament match:', e);
                showMessage('Fejl', baneAfvistTekst(e) || 'Turneringskampen kunne ikke tildeles banen, så intet er gemt. Prøv igen.');
                return;
            }
        }

        // Update court settings (isActive, isDoubles, gameMode) - separate endpoint
        const courtResult = await api.updateCourt(currentEditingCourt, {
            isActive: isActive,
            isDoubles: isDoubles,
            gameMode: gameMode,
            // En turneringsdouble på en U9-halvbane er bekræftet ovenfor
            ...(tournamentId && tournamentMatchId ? { tilladDoubleHalvbane: true } : {})
        });

        // Opdater KUN spillernavne — backend merger med den eksisterende tilstand,
        // så score/sæthistorik/servestatus ikke røres. Tidligere blev hele
        // tilstanden sendt fra en frisk læsning: et point scoret imellem læsning
        // og gem blev overskrevet, og sæthistorik + servestatus blev nulstillet.
        // skipAutoActive=true: banens aktiv-status er netop sat via updateCourt.
        const updatedState = {
            player1: { name: newPlayer1Name, name2: newPlayer1Name2 },
            player2: { name: newPlayer2Name, name2: newPlayer2Name2 }
        };

        const stateResult = await api.updateGameState(currentEditingCourt, updatedState, true);

        document.getElementById('editCourtModal').style.display = 'none';
        currentEditingCourt = null;
        await loadCourtOverview();
    } catch (error) {
        console.error('Failed to save court changes:', error);
        showMessage('Fejl', 'Kunne ikke gemme ændringer. Tjek din forbindelse.');
    }
}

async function resetCourtConfirm() {
    if (!currentEditingCourt) return;

    showMessage(
        'Bekræft Nulstilling',
        `Er du sikker på at du vil nulstille Bane ${baneNavnAdmin(currentEditingCourt)}? Dette vil rydde alle point og tidtagerdata for denne bane.`,
        [
            {
                text: 'Ja, Nulstil',
                callback: async () => {
                    try {
                        await api.resetGameState(currentEditingCourt);

                        document.getElementById('editCourtModal').style.display = 'none';
                        currentEditingCourt = null;
                        await loadCourtOverview();
                    } catch (error) {
                        console.error('Failed to reset court:', error);
                        showMessage('Fejl', 'Kunne ikke nulstille bane. Tjek din forbindelse.');
                    }
                },
                style: 'danger'
            },
            { text: 'Annuller', callback: null, style: 'secondary' }
        ]
    );
}

let activeHistoryTab = 'single';

async function showMatchHistory() {
    stopHoldkampRefresh();
    hideAllSections();
    document.getElementById('matchHistorySection').style.display = 'block';
    setNavActive('history');
    history.replaceState(null, '', '#history');
    await loadActiveHistoryTab();
}

function switchHistoryTab(tab) {
    activeHistoryTab = tab;

    const tabs = [
        { key: 'single', btnId: 'tabSingleMatches', paneId: 'singleMatchesTab' },
        { key: 'team', btnId: 'tabTeamMatches', paneId: 'teamMatchesTab' },
        { key: 'tournament', btnId: 'tabTournamentMatches', paneId: 'tournamentMatchesTab' }
    ];

    for (const t of tabs) {
        const isActive = t.key === tab;
        const pane = document.getElementById(t.paneId);
        if (pane) pane.style.display = isActive ? 'block' : 'none';
        const btn = document.getElementById(t.btnId);
        if (btn) {
            btn.style.background = isActive ? 'var(--color-primary)' : 'transparent';
            btn.style.color = isActive ? '#fff' : '#aaa';
            btn.style.borderBottomColor = isActive ? 'var(--color-primary)' : 'transparent';
        }
    }

    const btn = document.getElementById('deleteAllMatchHistoryBtn');
    if (btn) {
        if (tab === 'team') btn.textContent = 'Slet al holdkamphistorik';
        else if (tab === 'tournament') btn.textContent = 'Slet al turneringshistorik';
        else btn.textContent = 'Slet al kamphistorik';
    }

    loadActiveHistoryTab();
}

async function loadActiveHistoryTab() {
    if (activeHistoryTab === 'single') {
        await loadAllMatches();
    } else if (activeHistoryTab === 'team') {
        await loadTeamMatchHistory();
    } else if (activeHistoryTab === 'tournament') {
        await loadTournamentMatchHistory();
    }
}

// Turneringerne i historik-fanen (aktive + afsluttede) — "Ret resultat" slår op her
let sidsteTurneringHistorik = [];
// Turneringer, hvis kampliste er foldet ud (overlever genoptegningen)
const turneringHistorikUdfoldet = new Set();

async function loadTournamentMatchHistory() {
    const container = document.getElementById('tournamentMatchHistoryContainer');
    if (!container) return;
    try {
        // Hent BÅDE aktive og afsluttede turneringer — finished matches skal vises selv
        // hvis deres turnering stadig er aktiv (ellers gemmer historikken først ved
        // turneringens afslutning, hvilket ikke giver mening for løbende stævner).
        const [active, history] = await Promise.all([
            api.getActiveTournaments(),
            api.getTournamentHistory()
        ]);
        sidsteTurneringHistorik = [...(active || []), ...(history || [])];
        visTurneringHistorik();
    } catch (error) {
        console.error('Failed to load tournament history:', error);
        container.innerHTML = '<p class="tekst-fare">Kunne ikke indlæse turneringshistorik.</p>';
    }
}

function toggleTurneringHistorikGruppe(id) {
    if (turneringHistorikUdfoldet.has(id)) turneringHistorikUdfoldet.delete(id);
    else turneringHistorikUdfoldet.add(id);
    visTurneringHistorik();
}

function visTurneringHistorik() {
    const container = document.getElementById('tournamentMatchHistoryContainer');
    if (!container) return;
    captureTournamentDrafts();
    try {
        // Kun turneringer der har mindst én afsluttet kamp
        const tournaments = sidsteTurneringHistorik.filter(t => (t.matches || []).some(m => m.status === 'finished'));

        if (tournaments.length === 0) {
            container.innerHTML = '<p class="tom-tekst">Ingen afsluttede turneringskampe endnu.</p>';
            return;
        }

        const cards = tournaments.map(t => {
            // I historik-visning viser vi KUN færdige kampe (pending/active er irrelevant her)
            // Senest færdige øverst — under et stævne er det de nye resultater, man leder efter
            const faerdigTid = m => (m.finished_at ? new Date(m.finished_at).getTime() : 0) || 0;
            const finishedMatches = (t.matches || []).filter(m => m.status === 'finished')
                .sort((a, b) => faerdigTid(b) - faerdigTid(a));
            const playedCount = finishedMatches.length;
            const totalCount = (t.matches || []).length;
            const date = new Date(t.created_at).toLocaleDateString('da-DK', { day: '2-digit', month: 'short', year: 'numeric' });
            const statusBadge = t.status === 'active'
                ? '<span class="maerke maerke--igang">PÅGÅR</span>'
                : '';

            const matchRows = finishedMatches.map(m => {
                const side1 = m.doubles
                    ? `${m.side1_player1 || '?'}${m.side1_player2 ? ' & ' + m.side1_player2 : ''}`
                    : (m.side1_player1 || '?');
                const side2 = m.doubles
                    ? `${m.side2_player1 || '?'}${m.side2_player2 ? ' & ' + m.side2_player2 : ''}`
                    : (m.side2_player1 || '?');

                const winnerLabel = m.winner_team === 1 ? side1 : (m.winner_team === 2 ? side2 : '?');
                const winnerColor = m.winner_team === 1 ? 'var(--color-win, #45d17e)' : 'var(--color-accent)';
                // Orienter scoren til side1 (visningens venstre kolonne) saa raekken
                // matcher "side1 vs side2"-rækkefoelgen ovenfor uafhaengigt af
                // hvilken side spillerne stod paa da saettet blev gemt.
                const side1Key = m.doubles && m.side1_player2
                    ? `${m.side1_player1 || ''} / ${m.side1_player2}`
                    : (m.side1_player1 || '');
                const foerTid = String(m.set_scores || '').endsWith(AFSLUTTET_FOER_TID) ? ' · før tid' : '';
                const scoreNums = m.set_scores === 'W.O.' ? 'W.O.' : orientHistorySetScoreNumbers(m.set_scores, side1Key).join(' · ') + foerTid;
                const scores = scoreNums ? `<span class="tekst-daempet tekst-lille luft-venstre">${scoreNums}</span>` : '';
                const resultHtml = `<span class="resultat" style="color:${winnerColor};">✓ ${escapeHtml(winnerLabel)}</span>${scores}`;
                const varighed = varighedFra(m.started_at, m.finished_at);
                const varighedHtml = varighed ? `<span class="tekst-daempet tekst-lille nowrap">${Ikon('ur')} ${varighed}</span>` : '';

                const labelBadge = m.label
                    ? `<span class="maerke maerke--kategori">${escapeHtml(m.label)}</span>`
                    : `<span class="maerke maerke--neutral">#${m.match_order}</span>`;

                // Ret resultatet (nr. 48) — også i en afsluttet turnering. TS-synken
                // rører aldrig en afsluttet kamp, så rettelsen bliver stående.
                const aaben = turneringResultatAaben.get(m.id) === 'historik';
                const retBtn = `<button onclick="toggleTurneringResultat(${m.id}, 'historik')" class="btn-secondary btn-sm historik-raekke__knap${aaben ? ' er-valgt' : ''}">Ret resultat</button>`;
                return `<div class="historik-raekke" style="border-left-color:${winnerColor};">
                    ${labelBadge}
                    <span class="kamp-raekke__navne tekst-mindre">${escapeHtml(side1)} <span class="tekst-daempet">vs</span> ${escapeHtml(side2)}</span>
                    ${resultHtml}
                    ${varighedHtml}
                    ${retBtn}
                </div>
                ${aaben ? renderTurneringResultatForm(t.id, m, 'historik') : ''}`;
            }).join('');

            // Aktive turneringer er foldet ud fra start; ellers som brugeren satte dem
            const udfoldet = turneringHistorikUdfoldet.has(t.id) !== (t.status === 'active');
            return `<div class="historik-gruppe">
                <div class="historik-gruppe__hoved" onclick="toggleTurneringHistorikGruppe(${t.id})">
                    <div class="historik-gruppe__titel-linje">
                        <span class="historik-gruppe__titel">${escapeHtml(t.name)}${statusBadge}</span>
                        <span class="tekst-daempet tekst-mindre">${playedCount}/${totalCount} kampe spillet</span>
                        <span class="tekst-daempet tekst-lille">${date}</span>
                    </div>
                    <span class="tekst-daempet tekst-mindre">▼ Se kampe</span>
                </div>
                <div class="historik-gruppe__indhold" style="display:${udfoldet ? 'block' : 'none'};">
                    ${matchRows}
                </div>
            </div>`;
        }).join('');

        container.innerHTML = `
            <h3 class="historik-overskrift">${Ikon('pokal')} Turneringer (${tournaments.length})</h3>
            ${cards}`;
    } catch (error) {
        console.error('Failed to render tournament history:', error);
        container.innerHTML = '<p class="tekst-fare">Kunne ikke vise turneringshistorik.</p>';
    }
}

async function loadTeamMatchHistory() {
    const container = document.getElementById('teamMatchHistoryContainer');
    try {
        const matches = await api.getTeamMatchHistory();
        if (!matches || matches.length === 0) {
            container.innerHTML = '';
            return;
        }

        const formatNames = Object.fromEntries(Object.entries(HOLDKAMP_FORMATS).map(([id, f]) => [id, f.name]));
        const DOUBLES = DOUBLES_CATEGORIES;

        const cards = matches.map((tm, i) => {
            const team1Wins = tm.games.filter(g => g.winner_team === 1).length;
            const team2Wins = tm.games.filter(g => g.winner_team === 2).length;
            const date = new Date(tm.created_at).toLocaleDateString('da-DK', { day: '2-digit', month: 'short', year: 'numeric' });
            const formatLabel = formatNames[tm.format] || tm.format;

            const counts = {};
            const gameRows = tm.games.map(g => {
                counts[g.category] = (counts[g.category] || 0) + 1;
                const num = counts[g.category];
                const isDoubles = DOUBLES.includes(g.category);
                const t1 = isDoubles
                    ? `${g.team1_player1 || '?'}${g.team1_player2 ? ' & ' + g.team1_player2 : ''}`
                    : (g.team1_player1 || '?');
                const t2 = isDoubles
                    ? `${g.team2_player1 || '?'}${g.team2_player2 ? ' & ' + g.team2_player2 : ''}`
                    : (g.team2_player1 || '?');

                let resultHtml = '<span class="tekst-daempet tekst-lille">Ikke spillet</span>';
                let rowBorder = '#444';
                if (g.status === 'finished' && g.winner_team) {
                    const winnerName = g.winner_team === 1 ? tm.team1_name : tm.team2_name;
                    const winnerColor = g.winner_team === 1 ? 'var(--color-win, #45d17e)' : 'var(--color-accent)';
                    // Orienter scoren til team1 (raekkens venstre side) saa scoren matcher
                    // navnene ovenfor uanset hvilken side spillerne stod paa pr saet.
                    const side1Key = isDoubles && g.team1_player2
                        ? `${g.team1_player1 || ''} / ${g.team1_player2}`
                        : (g.team1_player1 || '');
                    const scoreNums = orientHistorySetScoreNumbers(g.set_scores, side1Key).join(' · ');
                    const scores = scoreNums ? `<span class="tekst-daempet tekst-lille luft-venstre">${scoreNums}</span>` : '';
                    resultHtml = `<span class="resultat" style="color:${winnerColor};">✓ ${escapeHtml(winnerName)}</span>${scores}`;
                    rowBorder = winnerColor;
                }
                const varighed = g.status === 'finished' ? varighedFra(g.started_at, g.finished_at) : '';
                const varighedHtml = varighed ? `<span class="tekst-daempet tekst-lille nowrap">${Ikon('ur')} ${varighed}</span>` : '';

                return `<div class="historik-raekke" style="border-left-color:${rowBorder};">
                    <span class="maerke maerke--kategori">${escapeHtml(HoldkampFormater.kategoriNavn(g.category, num))}</span>
                    <span class="kamp-raekke__navne tekst-mindre">${escapeHtml(t1)} <span class="tekst-daempet">vs</span> ${escapeHtml(t2)}</span>
                    ${resultHtml}
                    ${varighedHtml}
                </div>`;
            }).join('');

            return `<div class="historik-gruppe">
                <div class="historik-gruppe__hoved" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
                    <div class="historik-gruppe__titel-linje">
                        <span class="historik-gruppe__titel">${escapeHtml(tm.team1_name)} <span class="hold-farve--1">${team1Wins}</span> – <span class="hold-farve--2">${team2Wins}</span> ${escapeHtml(tm.team2_name)}</span>
                        <span class="tekst-daempet tekst-lille">${escapeHtml(formatLabel || '')}</span>
                        <span class="tekst-daempet tekst-lille">${date}</span>
                    </div>
                    <span class="tekst-daempet tekst-mindre">▼ Se delkampe</span>
                </div>
                <div class="historik-gruppe__indhold" style="display:none;">
                    ${Number(tm.bp_kladde) ? `<div class="raekke luft-under-6"><span class="fyld tekst-daempet tekst-mindre">Hentet fra badmintonplayer.dk med livescore-kode</span>
                        <button onclick="visBpKladde(${tm.id})" class="btn-secondary btn-sm">Overfør resultater til badmintonplayer.dk</button></div>` : ''}
                    ${gameRows}
                </div>
            </div>`;
        }).join('');

        container.innerHTML = `
            <h3 class="historik-overskrift"><svg viewBox="0 0 24 24" fill="currentColor" class="ikon-tekst" aria-hidden="true"><g transform="translate(0 1.2)"><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-33 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(33 12 14.5)"/><rect x="9.4" y="14.3" width="5.2" height="1.7" rx="0.85"/><path d="M9.7 16.6h4.6v0.5a2.3 2.3 0 0 1-4.6 0z"/></g></svg> Holdkampe (${matches.length})</h3>
            ${cards}`;
    } catch (error) {
        console.error('Failed to load team match history:', error);
        container.innerHTML = '';
    }
}

function hideAllSections() {
    // Stop ALLE sektions-pollere når vi skifter væk. Tidligere stoppede hver
    // show*-funktion kun nogle af dem, så fx holdkamp- og turnerings-pollerne
    // (3 sek.) kunne blive ved med at køre — og hobe sig op — resten af sessionen.
    // Baneoversigtens poller stoppes også her; showCourtOverview starter den igen.
    stopHoldkampRefresh();
    stopTournamentRefresh();
    stopAutoRefresh();

    ['courtOverviewSection', 'holdkampSection', 'tournamentSection', 'matchHistorySection', 'deviceTokensSection', 'livestreamSection', 'brugereSection', 'plannerSection']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
}

function showCourtOverview() {
    stopHoldkampRefresh();
    stopTournamentRefresh();
    document.getElementById('matchHistorySection').style.display = 'none';
    document.getElementById('holdkampSection').style.display = 'none';
    const tournamentSection = document.getElementById('tournamentSection');
    if (tournamentSection) tournamentSection.style.display = 'none';
    document.getElementById('deviceTokensSection').style.display = 'none';
    document.getElementById('livestreamSection').style.display = 'none';
    document.getElementById('brugereSection').style.display = 'none';
    const plannerSection = document.getElementById('plannerSection');
    if (plannerSection) plannerSection.style.display = 'none';
    document.getElementById('courtOverviewSection').style.display = 'block';
    setNavActive('overview');
    history.replaceState(null, '', '#');
    // Tegn straks, og start poller, SSE og ur igen: hideAllSections stoppede dem,
    // da en anden fane blev åbnet (også ved start på admin.html#holdkamp) — uden
    // dette stod point, status og varighed stille, til siden blev genindlæst
    startAutoRefresh();
}

function setNavActive(section) {
    document.querySelectorAll('#adminNavRow .btn-primary').forEach(btn => {
        btn.classList.remove('admin-nav-active');
    });
    const btn = document.querySelector(`#adminNavRow [data-section="${section || 'overview'}"]`);
    if (btn) btn.classList.add('admin-nav-active');
}

// ==================== HOLDKAMP ====================

let holdkampRefreshTimer = null;
let holdkampEditOpen = false;
let holdkampCourtSelectOpen = false; // true mens en bane-dropdown er i fokus/aaben
let nyHoldkamp = null; // { id, til }: den netop oprettede holdkamp markeres et øjeblik
let opretterHoldkamp = false; // spærrer "Start holdkamp" mens oprettelsen kører

// --- Klub-logoer (delt med turnering) ---
let _adminLogoCache = [];
async function ensureAdminLogos() {
    if (_adminLogoCache.length) return _adminLogoCache;
    try { _adminLogoCache = await api.getPublicLogos(); } catch (e) { _adminLogoCache = []; }
    return _adminLogoCache;
}

// Spiller-logo-data til turnerings-listen. Hentes friskt (ikke cache-once) saa et
// netop redigeret logo slaar igennem ved naeste render af listen.
let _adminPlayerLogos = [];
let _adminClubByName = {};
async function refreshAdminPlayerLogoData() {
    await ensureAdminLogos();
    try {
        _adminPlayerLogos = await api.getPlayerLogos() || [];
        const clubs = await api.getPlayerClubs() || [];
        _adminClubByName = {};
        clubs.forEach(c => { if (c && c.name) _adminClubByName[LogoMatch.normalizeName(c.name)] = c.club; });
    } catch (e) {
        _adminPlayerLogos = [];
        _adminClubByName = {};
    }
}
function fillHoldkampLogoSelect(selectEl) {
    selectEl.innerHTML = '<option value="">Logo: automatisk</option>' +
        _adminLogoCache.map(l => `<option value="${l.id}">${escapeHtml(l.club_name)}</option>`).join('');
}
function autoHoldkampLogoId(name) {
    const m = window.LogoMatch.matchLogo(name || '', _adminLogoCache);
    return m ? m.id : null;
}

async function showHoldkamp() {
    hideAllSections();
    document.getElementById('holdkampSection').style.display = 'block';
    setNavActive('holdkamp');
    history.replaceState(null, '', '#holdkamp');
    ensureAdminLogos().then(() => {
        const s1 = document.getElementById('holdkampTeam1Logo');
        const s2 = document.getElementById('holdkampTeam2Logo');
        if (s1) fillHoldkampLogoSelect(s1);
        if (s2) fillHoldkampLogoSelect(s2);
    });
    await loadActiveHoldkamp();
    bpStartWatcherRefresh();
    // Poll every 3 seconds for live scores
    if (!holdkampRefreshTimer) {
        holdkampRefreshTimer = synligInterval(loadActiveHoldkamp, 3000);
    }
}

// Kun score-pollingen (hvert 3. sek.). Bruges når der ikke er nogen aktiv
// holdkamp at vise — køen med ventende kampe kører videre for sig.
function stopHoldkampPoll() {
    if (holdkampRefreshTimer) {
        stopInterval(holdkampRefreshTimer);
        holdkampRefreshTimer = null;
    }
}

function startHoldkampPoll() {
    if (!holdkampRefreshTimer) {
        holdkampRefreshTimer = synligInterval(loadActiveHoldkamp, 3000);
    }
}

// Forlader holdkamp-fanen: stop både score-polling og køens opdatering.
function stopHoldkampRefresh() {
    stopHoldkampPoll();
    bpStopWatcherRefresh();
}

async function loadActiveHoldkamp() {
    try {
        const [teamMatches, allGameStates, settings, activeTournaments] = await Promise.all([
            api.getActiveTeamMatches(),
            api.getAllGameStates(),
            api.getSettings(),
            api.getActiveTournaments()
        ]);
        const container = document.getElementById('activeHoldkampContainer');
        const createForm = document.getElementById('createHoldkampForm');
        const courtCount = settings.courtCount || 5;

        if (activeTournaments && activeTournaments.length > 0) {
            // Aktiv turnering blokerer holdkampe
            stopHoldkampPoll(); // kun score-pollingen — køen med ventende kampe skal blive ved med at tælle ned
            container.style.display = 'none';
            createForm.style.display = 'none';
            renderHoldkampBlocker(activeTournaments[0]);
            return;
        }

        renderHoldkampBlocker(null);
        createForm.style.display = 'block'; // opret-formular ALTID synlig

        if (!teamMatches || teamMatches.length === 0) {
            container.style.display = 'none';
            container.innerHTML = '';
            stopHoldkampPoll(); // kun score-pollingen — køen med ventende kampe skal blive ved med at tælle ned
            return;
        }

        container.style.display = 'block';

        // Livescore til badmintonplayer.dk: status pr. holdkamp (højst hvert 15. sek.)
        await hentBpLivescoreStatus(teamMatches);

        // Polling may have been stopped when there was no active match; restart it.
        if (!holdkampRefreshTimer) {
            holdkampRefreshTimer = synligInterval(loadActiveHoldkamp, 3000);
        }

        // Don't re-render while an edit form is open eller mens en bane-dropdown
        // er aaben — re-render ville lukke dropdownen / rydde brugerens input.
        if (!holdkampEditOpen && !holdkampCourtSelectOpen) {
            // Bevar brugerens valgte baner i dropdowns, saa 3-sek refreshen ikke
            // nulstiller dem til Bane 1 mens man er ved at tildele en bane.
            const selectedCourts = {};
            container.querySelectorAll('select[id^="courtSelect_"], select[id^="gs_"]').forEach(sel => {
                selectedCourts[sel.id] = sel.value;
            });
            sidsteHoldkampe = teamMatches;
            // Optaget-baner beregnes på tværs af ALLE aktive holdkampe.
            const allActiveGames = teamMatches.flatMap(tm => tm.games || []);
            const ny = nyHoldkamp && Date.now() < nyHoldkamp.til ? nyHoldkamp.id : null;
            container.innerHTML = teamMatches.map(tm =>
                `<div class="holdkamp-block luft-under-18${tm.id === ny ? ' holdkamp-block--ny' : ''}" data-holdkamp-id="${tm.id}">` +
                (tm.id === ny ? `<div class="holdkamp-oprettet" role="status">✓ Holdkampen er oprettet</div>` : '') +
                renderActiveHoldkampBlock(tm, allGameStates, courtCount, settings.defaultGameMode || '15', allActiveGames) +
                `</div>`
            ).join('');
            Object.entries(selectedCourts).forEach(([id, val]) => {
                const sel = document.getElementById(id);
                if (sel && val && sel.querySelector(`option[value="${val}"]`)) sel.value = val;
            });
        }
    } catch (error) {
        console.error('Failed to load holdkamp:', error);
    }
}

function renderHoldkampBlocker(activeTournament) {
    let blocker = document.getElementById('holdkampBlocker');
    if (!activeTournament) {
        if (blocker) blocker.remove();
        return;
    }
    if (!blocker) {
        blocker = document.createElement('div');
        blocker.id = 'holdkampBlocker';
        blocker.className = 'advarsel-boks';
        const section = document.getElementById('holdkampSection');
        // Indsæt øverst efter h2-headeren
        const h2Wrap = section.querySelector('div');
        h2Wrap.insertAdjacentElement('afterend', blocker);
    }
    blocker.innerHTML = `
        <h3>${Ikon('advarsel')} Aktiv turnering findes</h3>
        <p>
            Du har en aktiv turnering: <strong>${escapeHtml(activeTournament.name)}</strong>.<br>
            Du kan kun have én aktiv holdkamp ELLER turnering ad gangen. Afslut eller slet turneringen først.
        </p>
        <a href="#tournament" onclick="event.preventDefault(); showTournament();" class="btn-primary">Gå til Turnering</a>
    `;
}

function renderActiveHoldkampBlock(teamMatch, allGameStates = [], courtCount = 5, gameMode = '21', allActiveGames = null) {
    const team1Wins = teamMatch.games.filter(g => g.winner_team === 1).length;
    const team2Wins = teamMatch.games.filter(g => g.winner_team === 2).length;

    const formatName = HOLDKAMP_FORMATS[teamMatch.format]?.name || teamMatch.format;

    const counts = {};
    let gamesHtml = teamMatch.games.map(g => {
        counts[g.category] = (counts[g.category] || 0) + 1;
        const num = counts[g.category];
        const isDoubles = DOUBLES_CATEGORIES.includes(g.category);
        const t1 = isDoubles
            ? `${g.team1_player1 || '?'}${g.team1_player2 ? ' & ' + g.team1_player2 : ''}`
            : (g.team1_player1 || '?');
        const t2 = isDoubles
            ? `${g.team2_player1 || '?'}${g.team2_player2 ? ' & ' + g.team2_player2 : ''}`
            : (g.team2_player1 || '?');

        let statusBadge = '';
        let winnerBadge = '';
        let editBtn = '';
        let liveScore = '';
        let courtAssign = '';

        if (g.status === 'pending') {
            statusBadge = '<span class="maerke maerke--afventer">Afventer</span>';
            editBtn = `<button onclick="toggleEditGame(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Rediger</button>
                       <button onclick="toggleManualResult(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Manuel</button>`;

            // Courts occupied by other active holdkamp games or active game states.
            // Beregn på tværs af ALLE aktive holdkampe når listen er tilgængelig.
            const occupiedByCourts = new Set(
                (allActiveGames || teamMatch.games)
                    .filter(og => og.status === 'active' && og.court_number)
                    .map(og => og.court_number)
            );
            // En afsluttet kamp, som ingen har ryddet på tabletten, optager ikke
            // banen — serveren rydder den, når delkampen tildeles
            const occupiedByGameState = new Set(
                allGameStates
                    .filter(c => c.isActive && !c.matchCompleted && (c.player1.score > 0 || c.player2.score > 0 || c.player1.games > 0 || c.player2.games > 0 || c.timerSeconds > 0))
                    .map(c => c.courtId)
            );

            // En delt U9-bane giver to valg: 3A og 3B (bane 103) — js/halvbaner.js
            const courtOptions = Halvbaner.baneValg(adminSettings, courtCount).map(({ nr: n, navn }) => {
                const inUse = occupiedByCourts.has(n) || occupiedByGameState.has(n);
                return `<option value="${n}" ${inUse ? 'disabled' : ''}>Bane ${navn}${inUse ? ' (optaget)' : ''}</option>`;
            }).join('');

            courtAssign = `
                <div class="kamp-raekke__bane">
                    <select id="courtSelect_${g.id}" onfocus="holdkampCourtSelectOpen=true" onblur="holdkampCourtSelectOpen=false" class="admin-input admin-input--sm" style="width:auto;">
                        ${courtOptions}
                    </select>
                    <button onclick="assignCourtToGame(${teamMatch.id}, ${g.id})" class="btn-primary btn-sm">Tildel bane</button>
                </div>`;
        } else if (g.status === 'active') {
            const courtData = allGameStates.find(c => c.courtId === g.court_number);
            if (resultatFraBane(g, courtData)) {
                // Spillet færdigt på banen, men resultatet kom aldrig ind (fx mistede
                // tabletten forbindelsen) — så lukker holdkampen aldrig af sig selv
                statusBadge = `<span class="maerke maerke--fare">Bane ${baneNavnAdmin(g.court_number)} · spillet færdig, resultat mangler</span>`;
                editBtn = `<button onclick="meldResultatFraBane(${teamMatch.id}, ${g.id})" class="btn-primary btn-sm">Hent resultat fra banen</button>
                           <button onclick="toggleManualResult(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Manuel</button>`;
            } else {
                let scoreText = '';
                if (courtData) {
                    scoreText = ` · ${courtData.player1.score}–${courtData.player2.score} (${courtData.player1.games}–${courtData.player2.games} sæt)`;
                }
                statusBadge = `<span class="maerke maerke--igang">Bane ${g.court_number ? baneNavnAdmin(g.court_number) : '?'} ▶${scoreText}</span>`;
                editBtn = `<button onclick="toggleEditGame(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Rediger</button>
                           <button onclick="toggleManualResult(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Manuel</button>`;
            }
        } else if (g.status === 'finished') {
            const winner = g.winner_team === 1 ? teamMatch.team1_name : teamMatch.team2_name;
            const isWO = g.set_scores === 'W.O.';
            // Orienter scoren til team1 (venstre side) saa den matcher vinder-navnet,
            // uanset hvilken side spillerne stod paa pr saet (samme som Kamphistorik).
            const side1Key = isDoubles && g.team1_player2
                ? `${g.team1_player1 || ''} / ${g.team1_player2}`
                : (g.team1_player1 || '');
            const scoreNums = (g.set_scores && !isWO) ? orientHistorySetScoreNumbers(g.set_scores, side1Key).join(' · ') : '';
            const scoreText = scoreNums ? `<span class="tekst-daempet tekst-lille">${scoreNums}</span>` : '';
            winnerBadge = `<span class="maerke ${isWO ? 'maerke--fare' : 'maerke--vundet'}">✓ ${escapeHtml(winner)}${isWO ? ' (W.O.)' : ''}</span>${scoreText}`;
            editBtn = `<button onclick="toggleManualResult(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Rediger</button>`;
        }

        const editForm = g.status !== 'finished' ? `
        <div id="editGame_${g.id}" class="formular-boks" style="display:none;">
            <div class="formular-boks__gitter">
                <div>
                    <div class="hold-navn hold-navn--1">${escapeHtml(teamMatch.team1_name)}</div>
                    <input id="eg_${g.id}_t1p1" type="text" value="${escapeHtml(g.team1_player1 || '')}" placeholder="Spiller 1" class="admin-input admin-input--sm luft-under-6">
                    ${isDoubles ? `<input id="eg_${g.id}_t1p2" type="text" value="${escapeHtml(g.team1_player2 || '')}" placeholder="Makker" class="admin-input admin-input--sm">` : ''}
                </div>
                <div>
                    <div class="hold-navn hold-navn--2">${escapeHtml(teamMatch.team2_name)}</div>
                    <input id="eg_${g.id}_t2p1" type="text" value="${escapeHtml(g.team2_player1 || '')}" placeholder="Spiller 1" class="admin-input admin-input--sm luft-under-6">
                    ${isDoubles ? `<input id="eg_${g.id}_t2p2" type="text" value="${escapeHtml(g.team2_player2 || '')}" placeholder="Makker" class="admin-input admin-input--sm">` : ''}
                </div>
            </div>
            <div class="formular-boks__knapper">
                <button onclick="saveEditGame(${teamMatch.id}, ${g.id}, ${isDoubles})" class="btn-primary btn-sm">Gem</button>
                <button onclick="toggleEditGame(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Annuller</button>
            </div>
        </div>` : '';

        const rawScores = (g.set_scores && g.set_scores !== 'W.O.') ? g.set_scores.split(' ') : [];
        const getScore = (si, ti) => rawScores[si] ? (rawScores[si].split('-')[ti] || '') : '';
        const initWO = g.set_scores === 'W.O.';
        // Golden set spilles som ét sæt (et 3. sæt) — kun ét sæt-felt og vinder efter 1 sæt
        const erGS = HoldkampFormater.erGoldenSet(g.category);
        const saetFelter = erGS ? [1] : [1, 2, 3];
        const isFinished = g.status === 'finished';
        const formTitle = isFinished ? 'Rediger resultat' : 'Manuel resultat';
        const saveLabel = isFinished ? 'Gem ændringer' : 'Gem resultat';

        const manualForm = `
        <div id="manualResult_${g.id}" class="formular-boks formular-boks--advarsel" style="display:none;" data-wo="${initWO}" data-saet="${erGS ? 1 : 3}">
            <div class="formular-boks__titel">${formTitle}</div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Vinder</div>
                <div class="formular-boks__knapper">
                    <label class="vinder-valg vinder-valg--1">
                        <input type="radio" name="manualWinner_${g.id}" value="1" ${g.winner_team === 1 ? 'checked' : ''}> ${escapeHtml(teamMatch.team1_name)}
                    </label>
                    <label class="vinder-valg vinder-valg--2">
                        <input type="radio" name="manualWinner_${g.id}" value="2" ${g.winner_team === 2 ? 'checked' : ''}> ${escapeHtml(teamMatch.team2_name)}
                    </label>
                </div>
            </div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Sætscore</div>
                <div class="saet-felter">
                    ${saetFelter.map(s => `
                    <div class="saet-kolonne">
                        <span class="tekst-daempet tekst-lille">${erGS ? 'Golden set' : `Sæt ${s}${s===3?' *':''}`}</span>
                        <div class="saet-par">
                            <input id="manualS${s}t1_${g.id}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" placeholder="–" value="${getScore(s-1, 0)}"
                                   oninput="this.value=this.value.replace(/[^0-9]/g,''); determineHoldkampWinner(${g.id}, '${gameMode}', ${erGS ? 1 : 2})"
                                   class="saet-felt saet-felt--1">
                            <span class="tekst-daempet" style="font-size:1.2em;">–</span>
                            <input id="manualS${s}t2_${g.id}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" placeholder="–" value="${getScore(s-1, 1)}"
                                   oninput="this.value=this.value.replace(/[^0-9]/g,''); determineHoldkampWinner(${g.id}, '${gameMode}', ${erGS ? 1 : 2})"
                                   class="saet-felt saet-felt--2">
                        </div>
                    </div>`).join('')}
                </div>
                <div class="formular-boks__note">${erGS ? 'Golden set er ét sæt, spillet som et 3. sæt' : '* Sæt 3 kun hvis nødvendigt'}</div>
            </div>
            <div class="formular-boks__afsnit">
                <button id="woToggle_${g.id}" onclick="toggleWO(${g.id})" class="btn-secondary btn-sm${initWO ? ' er-valgt' : ''}">W.O.</button>
            </div>
            <div class="formular-boks__knapper">
                <button onclick="saveManualResult(${teamMatch.id}, ${g.id}, '${gameMode}')" class="btn-primary btn-sm">${saveLabel}</button>
                <button onclick="toggleManualResult(${teamMatch.id}, ${g.id})" class="btn-secondary btn-sm">Annuller</button>
            </div>
        </div>`;

        return `
        <div class="kamp-raekke">
            <div class="kamp-raekke__top">
                <span class="maerke ${erGS ? 'maerke--golden' : 'maerke--kategori'}">${escapeHtml(HoldkampFormater.kategoriNavn(g.category, num))}</span>
                <span class="kamp-raekke__navne">${escapeHtml(t1)} <span class="tekst-daempet">vs</span> ${escapeHtml(t2)}</span>
                ${statusBadge}
                ${winnerBadge}
                ${editBtn}
            </div>
            ${courtAssign}
            ${editForm}
            ${manualForm}
        </div>`;
    }).join('');

    return `
        <div class="holdkamp-panel">
            <div class="holdkamp-panel__hoved">
                <div>
                    <div class="holdkamp-panel__format">${escapeHtml(formatName)}</div>
                    <div class="holdkamp-panel__stilling">
                        <span class="hold-farve--1">${escapeHtml(teamMatch.team1_name)}</span>
                        <span class="holdkamp-panel__score">${team1Wins} – ${team2Wins}</span>
                        <span class="hold-farve--2">${escapeHtml(teamMatch.team2_name)}</span>
                    </div>
                </div>
                <div class="raekke">
                    <button onclick="editHoldkampLogos(${teamMatch.id})" class="btn-secondary">Logoer</button>
                    <button onclick="finishHoldkamp(${teamMatch.id})" class="btn-secondary">Afslut holdkamp</button>
                    <button onclick="deleteHoldkamp(${teamMatch.id})" class="btn-danger">Slet</button>
                </div>
            </div>
            ${renderHoldkampRegelBlok(teamMatch)}
            ${renderBpLivescoreBlok(teamMatch)}
            ${renderHoldkampAabenStatus(teamMatch, allGameStates)}
            <div>${gamesHtml}</div>
        </div>
    `;
}

function onHoldkampFormatChange() {
    const format = document.getElementById('holdkampFormat').value;
    const container = document.getElementById('holdkampGamesInputContainer');
    const playerInputs = document.getElementById('holdkampPlayerInputs');
    // U9-formatet er altid ungdom; de andre spilles også af seniorer (admin vælger)
    if (format === 'u9_3spillere') document.getElementById('holdkampUngdom').checked = true;

    if (!format || !HOLDKAMP_FORMATS[format]) {
        playerInputs.style.display = 'none';
        return;
    }

    const games = HOLDKAMP_FORMATS[format].games;
    const team1Name = document.getElementById('holdkampTeam1Name').value || 'Hold 1';
    const team2Name = document.getElementById('holdkampTeam2Name').value || 'Hold 2';

    // Count occurrences of each category for numbering
    const counts = {};
    container.innerHTML = games.map((cat, i) => {
        counts[cat] = (counts[cat] || 0) + 1;
        const num = counts[cat];
        const isDoubles = DOUBLES_CATEGORIES.includes(cat);
        const label = `${cat} ${num}`;

        if (isDoubles) {
            return `
            <div class="opsaetning-kort">
                <div class="opsaetning-kort__titel">${label}</div>
                <div class="gitter-2">
                    <div>
                        <div class="hold-navn hold-navn--1">${escapeHtml(team1Name)}</div>
                        <input type="text" placeholder="Spiller 1" data-game="${i}" data-field="t1p1" class="admin-input admin-input--sm luft-under-6">
                        <input type="text" placeholder="Makker" data-game="${i}" data-field="t1p2" class="admin-input admin-input--sm">
                    </div>
                    <div>
                        <div class="hold-navn hold-navn--2">${escapeHtml(team2Name)}</div>
                        <input type="text" placeholder="Spiller 1" data-game="${i}" data-field="t2p1" class="admin-input admin-input--sm luft-under-6">
                        <input type="text" placeholder="Makker" data-game="${i}" data-field="t2p2" class="admin-input admin-input--sm">
                    </div>
                </div>
            </div>`;
        } else {
            return `
            <div class="opsaetning-kort">
                <div class="opsaetning-kort__titel">${label}</div>
                <div class="gitter-2">
                    <div>
                        <div class="hold-navn hold-navn--1">${escapeHtml(team1Name)}</div>
                        <input type="text" placeholder="Spillernavn" data-game="${i}" data-field="t1p1" class="admin-input admin-input--sm">
                    </div>
                    <div>
                        <div class="hold-navn hold-navn--2">${escapeHtml(team2Name)}</div>
                        <input type="text" placeholder="Spillernavn" data-game="${i}" data-field="t2p1" class="admin-input admin-input--sm">
                    </div>
                </div>
            </div>`;
        }
    }).join('');

    // Formatets regler som note + løbende regeltjek mens navnene tastes ind
    const noteEl = document.getElementById('holdkampFormatNote');
    if (noteEl) {
        noteEl.textContent = HOLDKAMP_FORMATS[format].note || '';
        noteEl.style.display = HOLDKAMP_FORMATS[format].note ? 'block' : 'none';
    }
    container.querySelectorAll('input').forEach(inp => inp.addEventListener('input', opdaterHoldkampFormRegler));
    opdaterHoldkampFormRegler();

    playerInputs.style.display = 'block';
}

// Nulstiller oprettelses-formularen så man kan starte forfra uden at oprette
// og slette en kamp. Bekræfter kun hvis der allerede er indtastet noget.
async function resetHoldkampForm() {
    const team1 = document.getElementById('holdkampTeam1Name');
    const team2 = document.getElementById('holdkampTeam2Name');
    const format = document.getElementById('holdkampFormat');
    const container = document.getElementById('holdkampGamesInputContainer');

    const hasInput = team1.value.trim() || team2.value.trim() || format.value ||
        Array.from(container.querySelectorAll('input')).some(i => i.value.trim());
    if (hasInput && !await BadmintonUtils.confirmDialog('Nulstil formular', 'Nulstil formularen og start forfra? Indtastede navne ryddes.')) return;

    rydHoldkampForm();
}

// Tømmer formularen uden at spørge (efter "Nulstil" eller en oprettet holdkamp)
function rydHoldkampForm() {
    document.getElementById('holdkampTeam1Name').value = '';
    document.getElementById('holdkampTeam2Name').value = '';
    document.getElementById('holdkampFormat').value = '';
    document.getElementById('holdkampUngdom').checked = false;
    ['holdkampTeam1Logo', 'holdkampTeam2Logo'].forEach(id => {
        const sel = document.getElementById(id);
        if (sel) sel.value = '';
    });
    document.getElementById('holdkampGamesInputContainer').innerHTML = '';
    document.getElementById('holdkampPlayerInputs').style.display = 'none';
}

// Aktiv holdkamp med de samme to hold (i vilkårlig rækkefølge), ellers null
function findAktivHoldkampMedSammeHold(teamMatches, team1Name, team2Name) {
    const norm = s => String(s || '').trim().toLowerCase();
    const ny = [norm(team1Name), norm(team2Name)].sort().join('|');
    return (teamMatches || []).find(tm =>
        [norm(tm.team1_name), norm(tm.team2_name)].sort().join('|') === ny) || null;
}

async function startHoldkamp() {
    // Et ekstra klik (eller dobbeltklik), mens holdkampen oprettes, gør intet
    if (opretterHoldkamp) return;
    const btn = document.getElementById('startHoldkampBtn');
    opretterHoldkamp = true;
    btn.disabled = true;
    btn.textContent = 'Opretter …';
    try {
        await opretHoldkampFraForm();
    } finally {
        opretterHoldkamp = false;
        btn.disabled = false;
        btn.textContent = 'Start holdkamp';
    }
}

async function opretHoldkampFraForm() {
    const format = document.getElementById('holdkampFormat').value;
    const team1Name = document.getElementById('holdkampTeam1Name').value.trim();
    const team2Name = document.getElementById('holdkampTeam2Name').value.trim();

    if (!format || !team1Name || !team2Name) {
        showMessage('Mangler oplysninger', 'Udfyld venligst holdnavne og vælg format.');
        return;
    }

    const games = holdkampFormGames(format);

    // Opstillingen tjekkes mod reglementet — advarsel, ikke blokering (navne
    // tastes frit, og en reserve kan gøre en opstilling lovlig).
    const fund = HoldkampFormater.tjekOpstilling(format, games, { 1: team1Name, 2: team2Name });
    if (fund.length) {
        const ok = await BadmintonUtils.confirmDialog(
            'Opstillingen bryder reglerne',
            fund.map(f => '• ' + f.tekst).join('\n') + '\n\nOpret holdkampen alligevel?'
        );
        if (!ok) return;
    }

    try {
        // Samme to hold kører allerede: advarsel, ikke blokering (flere holdkampe
        // kan køre samtidig), men fanger den holdkamp, der blev oprettet to gange
        const aktive = await api.getActiveTeamMatches();
        const dublet = findAktivHoldkampMedSammeHold(aktive, team1Name, team2Name);
        if (dublet && !await BadmintonUtils.confirmDialog(
            'Holdkampen findes allerede',
            `Der findes allerede en aktiv holdkamp ${dublet.team1_name} – ${dublet.team2_name}.\n\nOpret alligevel?`
        )) return;

        const t1LogoSel = document.getElementById('holdkampTeam1Logo');
        const t2LogoSel = document.getElementById('holdkampTeam2Logo');
        const team1LogoId = t1LogoSel && t1LogoSel.value ? parseInt(t1LogoSel.value, 10) : autoHoldkampLogoId(team1Name);
        const team2LogoId = t2LogoSel && t2LogoSel.value ? parseInt(t2LogoSel.value, 10) : autoHoldkampLogoId(team2Name);
        const ungdom = document.getElementById('holdkampUngdom').checked;
        const res = await api.createTeamMatch({ format, team1Name, team2Name, games, team1LogoId, team2LogoId, ungdom });

        // Oprettet: formularen tømmes, og siden ruller op til den nye holdkamp,
        // der markeres et øjeblik — ellers ligner det, at intet skete
        rydHoldkampForm();
        nyHoldkamp = res && res.id ? { id: res.id, til: Date.now() + 8000 } : null;
        await loadActiveHoldkamp();
        visNyHoldkamp();
    } catch (error) {
        console.error('Failed to create holdkamp:', error);
        // 409: backend afviste fordi en turnering er aktiv — vis dens besked direkte
        const friendly = error.status === 409 ? error.message : 'Kunne ikke oprette holdkamp. Prøv igen.';
        showMessage(error.status === 409 ? 'Kan ikke oprette holdkamp' : 'Fejl', friendly);
    }
}

// Ruller til den netop oprettede holdkamp og fjerner markeringen igen bagefter
function visNyHoldkamp() {
    const container = document.getElementById('activeHoldkampContainer');
    const blok = nyHoldkamp && container.querySelector(`[data-holdkamp-id="${nyHoldkamp.id}"]`);
    const blid = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (blok || container).scrollIntoView({ behavior: blid ? 'auto' : 'smooth', block: 'start' });
    if (!nyHoldkamp) return;
    const id = nyHoldkamp.id;
    setTimeout(() => {
        if (!nyHoldkamp || nyHoldkamp.id !== id) return;
        nyHoldkamp = null;
        const el = container.querySelector(`[data-holdkamp-id="${id}"]`);
        if (el) {
            el.classList.remove('holdkamp-block--ny');
            el.querySelector('.holdkamp-oprettet')?.remove();
        }
    }, Math.max(0, nyHoldkamp.til - Date.now()));
}

// Serveren afviser at sætte en kamp på en bane, hvor der spilles (409 med
// code 'bane_i_gang', nr. 78) — admin-sidens egen liste over optagne baner kan
// være minutter gammel. Admin får det at vide og kan afbryde kampen på banen:
// kald(force) sendes så igen med force. Returnerer BANE_ANNULLERET, hvis admin
// fortryder; andre fejl kastes videre.
const BANE_ANNULLERET = Symbol('bane-annulleret');
// En double på en U9-halvbane (409 med code 'halvbane_double', docs/u9-halvbaner.md):
// admin får en advarsel og kan sætte kampen på alligevel — så sendes kaldet igen
// med { tilladDoubleHalvbane: true } (kald(force, ekstra)).
async function medBaneBekraeftelse(kald) {
    let force = false;
    const ekstra = {};
    for (let forsoeg = 0; ; forsoeg++) {
        try {
            return await kald(force, ekstra);
        } catch (error) {
            const kode = error.status === 409 ? error.body?.code : null;
            if (forsoeg < 2 && kode === 'halvbane_double' && !ekstra.tilladDoubleHalvbane) {
                const ok = await BadmintonUtils.confirmDialog('Double på en U9-halvbane',
                    (error.body.error || 'Banen er en U9-halvbane, og det her er en double.') +
                    '\n\nVil du sætte kampen på alligevel?',
                    { okText: 'Sæt kampen på' });
                if (!ok) return BANE_ANNULLERET;
                ekstra.tilladDoubleHalvbane = true;
                continue;
            }
            if (forsoeg < 2 && kode === 'bane_i_gang' && !force) {
                const ok = await BadmintonUtils.confirmDialog('Der spilles på banen',
                    'Der er en kamp i gang på banen lige nu. Vil du afbryde den og sætte den nye kamp på? Stillingen i den igangværende kamp går tabt.',
                    { danger: true, okText: 'Afbryd kampen' });
                if (!ok) return BANE_ANNULLERET;
                force = true;
                continue;
            }
            throw error;
        }
    }
}

// Serverens forklaring, når banen ikke kan tages, fordi forrige kamps resultat
// ikke er meldt ind (nr. 104) — ellers null, og kalderen viser sin egen tekst
function baneAfvistTekst(error) {
    return error && error.status === 409 && error.body?.code === 'bane_resultat_mangler' && error.body.error
        ? error.body.error : null;
}

// Banens tilstand for en delkamp, der netop er sat på banen: navnene og en ny
// kamp fra 0-0 — og intet andet. Før blev hele den læste tilstand sendt med
// tilbage (inkl. forrige kamps sidebytte og golden set) uden versionstjek, så en
// tablet, der var gået i gang imellem læsning og gemning, fik sine point
// overskrevet. Nu medsendes versionen fra læsningen (409 i stedet) — nr. 89.
function delkampPaaBaneKrop(game, teamMatch, currentState) {
    const krop = {
        player1: {
            name: game.team1_player1 || `${teamMatch.team1_name} spiller`,
            name2: game.team1_player2 || '',
            score: 0, games: 0
        },
        player2: {
            name: game.team2_player1 || `${teamMatch.team2_name} spiller`,
            name2: game.team2_player2 || '',
            score: 0, games: 0
        },
        isActive: true,
        isDoubles: DOUBLES_CATEGORIES.includes(game.category),
        setsToWin: HoldkampFormater.saetForSejr(game.category),
        matchStartTime: null,
        matchEndTime: null,
        matchCompleted: false,
        timerSeconds: 0,
        servingPlayer: null,
        initialServer: null,
        servingTeam: null,
        servingPlayerOnTeam: null,
        setScoresHistory: [],
        restBreakActive: false,
        restBreakSecondsLeft: 0,
        restBreakTitle: '',
        restBreakTaken: false,
        decidingGameSwitched: false,
        sidesManuallySwitched: false,
        sidesSwapped: false,
        team1RightCourt: 1,
        team2RightCourt: 1,
        betweenSets: false,
        expectedVersion: (currentState && typeof currentState.version === 'number') ? currentState.version : 0
    };
    if (currentState && currentState.gameMode) krop.gameMode = currentState.gameMode;
    return krop;
}

async function assignCourtToGame(teamMatchId, gameId) {
    const select = document.getElementById(`courtSelect_${gameId}`);
    const courtNumber = parseInt(select?.value);
    if (!courtNumber) return;
    if (select?.options[select.selectedIndex]?.disabled) {
        showMessage('Bane optaget', 'Denne bane er allerede i brug. Vælg en ledig bane.');
        return;
    }
    try {
        const svar = await medBaneBekraeftelse((force, ekstra) => api.updateTeamMatchGame(teamMatchId, gameId, {
            courtNumber,
            status: 'active',
            ...(force ? { force: true } : {}),
            ...ekstra
        }));
        if (svar === BANE_ANNULLERET) { await loadActiveHoldkamp(); return; }

        // Pre-populate game state med spillernavne så banen vises på baneoversigten
        const teamMatches = await api.getActiveTeamMatches();
        const teamMatch = (teamMatches || []).find(tm => tm.id === teamMatchId);
        const game = teamMatch?.games?.find(g => g.id === gameId);
        if (game) {
            const currentState = await api.getGameState(courtNumber);
            try {
                await api.updateGameState(courtNumber, delkampPaaBaneKrop(game, teamMatch, currentState));
            } catch (e) {
                // 409: tabletten har skrevet på banen siden læsningen (typisk fordi
                // den allerede har hentet delkampen og er gået i gang) — så er
                // banen dens, og den nye kamp må ikke nulstilles oven i pointene (nr. 89)
                if (e.status !== 409) throw e;
                console.warn('Banen er ændret siden læsningen — delkampens navne skrives ikke');
            }
        }

        await loadActiveHoldkamp();
    } catch (error) {
        console.error('Failed to assign court:', error);
        const msg = error.status === 409 ? error.message : 'Kunne ikke tildele bane. Prøv igen.';
        showMessage(error.status === 409 ? 'Bane optaget' : 'Fejl', msg);
    }
}

function toggleEditGame(teamMatchId, gameId) {
    const form = document.getElementById(`editGame_${gameId}`);
    if (form) {
        const opening = form.style.display === 'none';
        form.style.display = opening ? 'block' : 'none';
        holdkampEditOpen = opening;
    }
}

async function saveEditGame(teamMatchId, gameId, isDoubles) {
    const t1p1 = document.getElementById(`eg_${gameId}_t1p1`)?.value.trim() || '';
    const t1p2 = isDoubles ? (document.getElementById(`eg_${gameId}_t1p2`)?.value.trim() || '') : '';
    const t2p1 = document.getElementById(`eg_${gameId}_t2p1`)?.value.trim() || '';
    const t2p2 = isDoubles ? (document.getElementById(`eg_${gameId}_t2p2`)?.value.trim() || '') : '';

    try {
        await api.updateTeamMatchGame(teamMatchId, gameId, {
            team1Player1: t1p1,
            team1Player2: t1p2,
            team2Player1: t2p1,
            team2Player2: t2p2
        });
        holdkampEditOpen = false;
        await loadActiveHoldkamp();
    } catch (error) {
        console.error('Failed to save game edit:', error);
        showMessage('Fejl', 'Kunne ikke gemme ændringerne. Prøv igen.');
    }
}

function toggleManualResult(teamMatchId, gameId) {
    const form = document.getElementById(`manualResult_${gameId}`);
    if (!form) return;
    const opening = form.style.display === 'none';
    // Close edit form if open
    const editForm = document.getElementById(`editGame_${gameId}`);
    if (editForm) editForm.style.display = 'none';
    form.style.display = opening ? 'block' : 'none';
    holdkampEditOpen = opening;
}

function determineHoldkampWinner(gameId, gameMode, saetForSejr = 2) {
    const winTarget = gameMode === '15' ? 15 : 21;
    const cap = gameMode === '15' ? 21 : 30;

    function setWinner(t1, t2) {
        const a = parseInt(t1), b = parseInt(t2);
        if (isNaN(a) || isNaN(b)) return null;
        if (Math.max(a, b) >= cap) return a > b ? 1 : 2;
        if (Math.max(a, b) >= winTarget && Math.abs(a - b) >= 2) return a > b ? 1 : 2;
        return null;
    }

    let t1Sets = 0, t2Sets = 0;
    for (let s = 1; s <= 3; s++) {
        const t1 = document.getElementById(`manualS${s}t1_${gameId}`)?.value.trim() || '';
        const t2 = document.getElementById(`manualS${s}t2_${gameId}`)?.value.trim() || '';
        const w = setWinner(t1, t2);
        if (w === 1) t1Sets++;
        else if (w === 2) t2Sets++;
    }

    const winner = t1Sets >= saetForSejr ? 1 : t2Sets >= saetForSejr ? 2 : null;
    if (winner !== null) {
        const radio = document.querySelector(`input[name="manualWinner_${gameId}"][value="${winner}"]`);
        if (radio) radio.checked = true;
    }
}

function toggleWO(gameId) {
    const form = document.getElementById(`manualResult_${gameId}`);
    const btn = document.getElementById(`woToggle_${gameId}`);
    const isWO = form.dataset.wo === 'true';
    form.dataset.wo = isWO ? 'false' : 'true';
    btn.classList.toggle('er-valgt', !isWO);
}

async function saveManualResult(teamMatchId, gameId, gameMode = '21') {
    const winnerRadio = document.querySelector(`input[name="manualWinner_${gameId}"]:checked`);
    if (!winnerRadio) {
        showMessage('Mangler vinder', 'Vælg venligst en vinder.');
        return;
    }
    const winnerTeam = parseInt(winnerRadio.value);

    const form = document.getElementById(`manualResult_${gameId}`);
    const isWO = form?.dataset.wo === 'true';

    let setScores = null;

    if (isWO) {
        setScores = 'W.O.';
    } else if (form?.dataset.saet === '1') {
        // Golden set: ét sæt
        const t1 = document.getElementById(`manualS1t1_${gameId}`)?.value.trim();
        const t2 = document.getElementById(`manualS1t2_${gameId}`)?.value.trim();
        if (!t1 || !t2) {
            showMessage('Mangler score', 'Udfyld scoren i golden set.');
            return;
        }
        const tjek = TaellerRegler.tjekResultat([[t1, t2]], { gameMode, setsToWin: 1 });
        if (!tjek.ok) { showMessage('Ugyldig score', tjek.fejl); return; }
        if (tjek.vinder !== winnerTeam) {
            showMessage('Vinderen passer ikke', 'Den valgte vinder har ikke vundet golden set. Ret vinderen eller scoren.'); return;
        }
        setScores = `${t1}-${t2}`;
    } else {
        const sets = [1, 2, 3].map(s => {
            const t1 = document.getElementById(`manualS${s}t1_${gameId}`)?.value.trim();
            const t2 = document.getElementById(`manualS${s}t2_${gameId}`)?.value.trim();
            return (t1 !== '' && t2 !== '') ? `${t1}-${t2}` : null;
        });

        if (!sets[0] || !sets[1]) {
            showMessage('Mangler sætscore', 'Udfyld venligst sætscore for sæt 1 og 2.');
            return;
        }

        // Badmintonreglerne for holdkampens spilletype (js/taeller-regler.js):
        // lovlige sæt, sæt 3 kun ved 1-1, og vinderen passer
        const tjek = TaellerRegler.tjekResultat(sets.filter(Boolean).map(s => s.split('-')), { gameMode });
        if (!tjek.ok) { showMessage('Ugyldig score', tjek.fejl); return; }
        if (tjek.vinder !== winnerTeam) {
            showMessage('Vinderen passer ikke', 'Den valgte vinder har ikke vundet kampen efter sætscoren. Ret vinderen eller sætscoren.'); return;
        }

        setScores = sets.filter(Boolean).join(' ');
    }

    try {
        await api.updateTeamMatchGame(teamMatchId, gameId, {
            status: 'finished',
            winnerTeam,
            ...(setScores ? { setScores } : {})
        });
        holdkampEditOpen = false;
        await loadActiveHoldkamp();
    } catch (error) {
        console.error('Failed to save manual result:', error);
        showMessage('Fejl', 'Kunne ikke gemme resultatet. Prøv igen.');
    }
}

// Holdkampen lukker af sig selv, når alle delkampe har et resultat (se
// AUTO_AFSLUT_EFTER_MIN i backend/routes/teamMatches.js)
const HOLDKAMP_AUTO_AFSLUT_MIN = 10;

// Resultatet af en delkamp, der er spillet færdig på banen, men aldrig meldt ind:
// { winnerTeam, setScores, vinder, taber, saet } ud fra banens tilstand — eller
// null, hvis kampen ikke er afgjort, eller en anden kamp står på banen.
function resultatFraBane(g, courtData) {
    if (!courtData || !courtData.matchCompleted) return null;
    const hold1 = [g.team1_player1, g.team1_player2].filter(Boolean);
    const hold2 = [g.team2_player1, g.team2_player2].filter(Boolean);
    const hold = p => (hold1.includes(p.name) ? 1 : hold2.includes(p.name) ? 2 : 0);
    const h1 = hold(courtData.player1), h2 = hold(courtData.player2);
    if (!h1 || !h2 || h1 === h2) return null;

    const s1 = courtData.player1.games || 0, s2 = courtData.player2.games || 0;
    const vinderSide = courtData.resultWinner === 1 || courtData.resultWinner === 2
        ? courtData.resultWinner : (s1 > s2 ? 1 : s2 > s1 ? 2 : 0);
    if (!vinderSide) return null;

    // Samme tekst som tælleren melder ind ("Anna 21-15 Bo, ..."), så Kamphistorik
    // kan vende scoren efter navnene
    const navne = (n, n2) => (courtData.isDoubles && n2 && n2 !== 'Makker 1' && n2 !== 'Makker 2') ? `${n} & ${n2}` : n;
    const setScores = courtData.resultOutcome === 'walkover' ? 'W.O.'
        : (courtData.setScoresHistory || []).map(set => typeof set === 'string' ? set
            : `${navne(set.player1Name, set.player1Name2)} ${set.score} ${navne(set.player2Name, set.player2Name2)}`).join(', ');
    const [v, t] = vinderSide === 1 ? [courtData.player1, courtData.player2] : [courtData.player2, courtData.player1];
    return {
        winnerTeam: vinderSide === 1 ? h1 : h2,
        setScores,
        vinder: navne(v.name, v.name2),
        taber: navne(t.name, t.name2),
        saet: `${Math.max(s1, s2)}–${Math.min(s1, s2)}`
    };
}

async function meldResultatFraBane(teamMatchId, gameId) {
    try {
        const [teamMatches, allGameStates] = await Promise.all([api.getActiveTeamMatches(), api.getAllGameStates()]);
        const g = (teamMatches || []).find(tm => tm.id === teamMatchId)?.games?.find(x => x.id === gameId);
        const courtData = g && allGameStates.find(c => c.courtId === g.court_number);
        const res = g && g.status === 'active' ? resultatFraBane(g, courtData) : null;
        if (!res) {
            showMessage('Intet resultat på banen', 'Kampen på banen er ikke afgjort længere. Brug "Manuel" til at taste resultatet.');
            await loadActiveHoldkamp();
            return;
        }
        const ok = await BadmintonUtils.confirmDialog('Hent resultat fra banen',
            `Bane ${baneNavnAdmin(g.court_number)}: ${res.vinder} vandt ${res.saet} over ${res.taber}.\n\nMeld resultatet ind?`,
            { okText: 'Meld ind' });
        if (!ok) return;
        await api.updateTeamMatchGame(teamMatchId, gameId, {
            status: 'finished',
            winnerTeam: res.winnerTeam,
            ...(res.setScores ? { setScores: res.setScores } : {})
        });
        await loadActiveHoldkamp();
    } catch (error) {
        console.error('Failed to report result from court:', error);
        showMessage('Fejl', 'Kunne ikke melde resultatet ind. Prøv igen, eller brug "Manuel".');
    }
}

// Hvad holder holdkampen åben? Vises, når ingen delkamp er i gang — ellers er
// det åbenlyst. Holdkampen lukker først af sig selv, når alle delkampe har et
// resultat; golden set har sin egen boks i renderHoldkampRegelBlok.
function renderHoldkampAabenStatus(tm, allGameStates = []) {
    const games = tm.games || [];
    if (!games.length || HoldkampFormater.goldenSetStatus(tm).kraeves) return '';

    const counts = {};
    const mangler = [];
    let iGang = false;
    for (const g of games) {
        counts[g.category] = (counts[g.category] || 0) + 1;
        if (g.status === 'finished') continue;
        const navn = `${g.category} ${counts[g.category]}`;
        if (g.status === 'active' && resultatFraBane(g, allGameStates.find(c => c.courtId === g.court_number))) {
            mangler.push(`${navn} (spillet færdig på bane ${g.court_number}, resultatet er ikke meldt ind)`);
        } else if (g.status === 'active') {
            iGang = true;
        } else {
            mangler.push(`${navn} (ikke spillet)`);
        }
    }
    if (iGang) return '';

    if (!mangler.length) {
        const sidst = Math.max(...games.map(g => (g.finished_at ? new Date(g.finished_at).getTime() : 0)));
        const kl = sidst ? new Date(sidst + HOLDKAMP_AUTO_AFSLUT_MIN * 60000)
            .toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : null;
        return regelBoks('69,209,126',
            `Alle delkampe har et resultat. Holdkampen afsluttes automatisk${kl ? ` kl. ${kl}` : ''}, og banerne ryddes. Du kan også trykke "Afslut holdkamp" nu.`);
    }
    return regelBoks('240,165,0',
        `<div class="tekst-advarsel fed luft-under-4">Holdkampen afsluttes først, når alle delkampe har et resultat</div>` +
        mangler.map(m => `<div>• ${escapeHtml(m)}</div>`).join(''));
}

// ===== Livescore til badmintonplayer.dk =====
// Stillingen fra tabletten sendes til badmintonplayer.dk's livescore for en
// holdkamp hentet derfra (routes/bpLivescore.js). Status hentes højst hvert
// 15. sekund — holdkamp-kortet tegnes hvert 3. sekund.
const bpLivescoreStatus = new Map();   // holdkamp-id → svar fra GET /bp-livescore/:id
let bpLivescoreHentet = 0;
let bpLivescoreFormAaben = null;       // holdkamp-id med åben kodeformular

async function hentBpLivescoreStatus(teamMatches, tving = false) {
    if (!tving && Date.now() - bpLivescoreHentet < 15000) return;
    bpLivescoreHentet = Date.now();
    await Promise.all(teamMatches.map(async tm => {
        try { bpLivescoreStatus.set(tm.id, await api.getBpLivescore(tm.id)); } catch (e) { /* vises bare ikke */ }
    }));
}

function renderBpLivescoreBlok(tm) {
    const s = bpLivescoreStatus.get(tm.id);
    if (!s || !s.kanBruges) return '';
    const titel = `<div class="fed luft-under-4">Livescore på badmintonplayer.dk</div>`;

    if (bpLivescoreFormAaben === tm.id) {
        return regelBoks('74,144,226', titel +
            `<div class="luft-under-6">Hjemmeklubben åbner for livescore på badmintonplayer.dk under klubnavn → "Indberet resultat" → "Åben for Live Score" og får en kode. Skriv koden her (står der ingen kode, så lad feltet være tomt).</div>
             <div class="raekke">
                <input id="bpKode_${tm.id}" type="text" autocomplete="off" maxlength="64" placeholder="Livescore-kode" class="admin-input admin-input--sm" style="width:auto;">
                <button onclick="gemBpLivescore(${tm.id})" class="btn-primary btn-sm">Send livescore</button>
                <button onclick="lukBpLivescore()" class="btn-secondary btn-sm">Annuller</button>
             </div>`);
    }

    // Kun med en gemt kode — den giver lov til at gemme kladden
    const overfoer = s.kodeSat
        ? `<button onclick="visBpKladde(${tm.id})" class="btn-secondary btn-sm">Overfør resultater</button>` : '';

    if (!s.til) {
        return regelBoks('128,128,128', titel +
            `<div class="raekke"><span class="fyld">Stillingen fra banerne sendes ikke til badmintonplayer.dk (kamp ${escapeHtml(String(s.kampnr))}).</span>
             ${overfoer}
             <button onclick="aabnBpLivescore(${tm.id})" class="btn-secondary btn-sm">Send livescore</button></div>`);
    }

    const kl = s.sidstSendt ? new Date(s.sidstSendt).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : null;
    const fejl = s.status && s.status !== 'ok';
    const linjer = [
        fejl ? `<div class="tekst-advarsel">${escapeHtml(s.status)}</div>`
             : `<div>Stillingen sendes, mens der spilles${kl ? ` · sidst sendt kl. ${kl}` : ''}.</div>`,
        s.ukoblede && s.ukoblede.length
            ? `<div class="tekst-advarsel">${s.koblede} af ${s.delkampe} delkampe er fundet på badmintonplayer.dk — de øvrige sendes ikke.</div>`
            : ''
    ].join('');
    return regelBoks(fejl ? '240,165,0' : '69,209,126', titel +
        `<div class="raekke"><div class="fyld">${linjer}</div>
         ${overfoer}
         <button onclick="stopBpLivescore(${tm.id})" class="btn-secondary btn-sm">Stop livescore</button></div>`);
}

// ----- Overfør resultater som kladde (routes/bpLivescore.js, config/bpResultat.js) -----
// Viser først, hvad der vil blive skrevet for hver delkamp, og gemmer kun de
// afkrydsede. Hjemmeklubben godkender og indsender selv på badmintonplayer.dk.

function bpKladdeListe(svar, medValg) {
    const tal = {};
    const saet = (s) => (s || []).map(([a, b]) => `${a}-${b}`).join(' ');
    const raekker = svar.linjer.map(l => {
        tal[l.kategori] = (tal[l.kategori] || 0) + 1;
        const navn = HoldkampFormater.kategoriNavn(l.kategori, tal[l.kategori]);
        const spillere = `${escapeHtml(l.hold1 || '?')} <span class="tekst-daempet">vs</span> ${escapeHtml(l.hold2 || '?')}`;
        let hoejre;
        if (l.handling === 'skriv') {
            const valg = medValg ? `<input type="checkbox" class="bp-kladde-valg" value="${l.gameId}" checked aria-label="Overfør ${escapeHtml(navn)}"> ` : '';
            const efter = l.bekraeftet === true ? ' ✓' : l.bekraeftet === false ? ' <span class="tekst-advarsel">(kunne ikke ses bagefter)</span>' : '';
            hoejre = `<label class="nowrap fed">${valg}${escapeHtml(saet(l.saet))}${efter}</label>`;
        } else if (l.handling === 'findes') {
            hoejre = `<span class="tekst-daempet">${escapeHtml(saet(l.saet))} — står der allerede</span>`;
        } else {
            hoejre = `<span class="tekst-daempet">Springes over: ${escapeHtml(l.grund || '')}</span>`;
        }
        return `<div class="historik-raekke">
            <span class="maerke maerke--kategori">${escapeHtml(navn)}</span>
            <span class="kamp-raekke__navne tekst-mindre">${spillere}</span>
            <span class="tekst-mindre">${hoejre}</span></div>`;
    }).join('');
    return `<div class="rulle-liste">${raekker}</div>`;
}

// Samme opbygning som de andre lister i besked-dialogen (venstrestillet, mindre tekst)
const bpKladdeKrop = (...dele) => `<div class="tekst-venstre" style="font-size:0.62em;">${dele.join('')}</div>`;

async function visBpKladde(id) {
    showMessage('Overfør resultater', 'Henter holdkampen fra badmintonplayer.dk …', []);
    let svar;
    try {
        svar = await api.getBpKladde(id);
    } catch (e) {
        showMessage('Overfør resultater', e.message || 'Kunne ikke hente holdkampen fra badmintonplayer.dk');
        return;
    }
    const n = svar.linjer.filter(l => l.handling === 'skriv').length;
    const hoved = `<div class="tekst-sekundaer luft-under-12">Kamp ${escapeHtml(String(svar.kampnr))} på badmintonplayer.dk. Hjemmeholdet står først, som på badmintonplayer.</div>`;
    if (svar.spaerret || !n) {
        const grund = svar.spaerret || 'Der er ingen færdigspillede delkampe at overføre lige nu.';
        showMessage('Overfør resultater', '', undefined, {
            bodyHtml: bpKladdeKrop(`<div class="tekst-advarsel fed luft-under-12">${escapeHtml(grund)}</div>`, hoved, bpKladdeListe(svar, false))
        });
        return;
    }
    showMessage('Overfør resultater', '', [
        { text: 'Gem som kladde', style: 'primary', callback: () => {
            const valgte = [...document.querySelectorAll('#messageText .bp-kladde-valg:checked')].map(x => Number(x.value));
            gemBpKladde(id, valgte);
        } },
        { text: 'Annuller', style: 'secondary', callback: null }
    ], {
        bodyHtml: bpKladdeKrop(hoved,
            `<div class="luft-under-12">De afkrydsede delkampe gemmes som <b>kladde</b>. Bagefter åbner hjemmeklubben "Indberet resultat" på badmintonplayer.dk, tjekker tallene og indsender. Delkampe, der allerede har et resultat dér, røres ikke.</div>`,
            bpKladdeListe(svar, true))
    });
}

async function gemBpKladde(id, gameIds) {
    if (!gameIds.length) {
        showMessage('Overfør resultater', 'Ingen delkampe var valgt — intet er gemt.');
        return;
    }
    showMessage('Overfør resultater', 'Gemmer kladden på badmintonplayer.dk …', []);
    try {
        const svar = await api.gemBpKladde(id, gameIds);
        const usikker = svar.bekraeftet == null
            ? '<div class="tekst-advarsel luft-under-12">Kampen kunne ikke hentes igen bagefter — tjek selv på badmintonplayer.dk.</div>'
            : svar.bekraeftet < svar.skrevet
                ? `<div class="tekst-advarsel luft-under-12">Kun ${svar.bekraeftet} af ${svar.skrevet} kunne ses på badmintonplayer.dk bagefter — tjek dem under "Indberet resultat".</div>`
                : '';
        showMessage('Kladden er gemt', '', undefined, {
            bodyHtml: bpKladdeKrop(
                `<div class="luft-under-12">${svar.skrevet} ${svar.skrevet === 1 ? 'delkamp er' : 'delkampe er'} gemt som kladde på badmintonplayer.dk (kamp ${escapeHtml(String(svar.kampnr))}). Hjemmeklubben skal nu åbne "Indberet resultat", tjekke tallene og indsende.</div>`,
                usikker, bpKladdeListe(svar, false))
        });
    } catch (e) {
        showMessage('Overfør resultater', e.message || 'Kladden blev ikke gemt');
    }
}

async function aabnBpLivescore(id) {
    bpLivescoreFormAaben = id;
    // Tegn formularen først — mens holdkampEditOpen er sat, tegnes kortet ikke igen
    holdkampEditOpen = false;
    await tegnHoldkampeIgen();
    holdkampEditOpen = true;
    const felt = document.getElementById(`bpKode_${id}`);
    if (felt) felt.focus();
}

function lukBpLivescore() {
    bpLivescoreFormAaben = null;
    holdkampEditOpen = false;
    tegnHoldkampeIgen();
}

async function gemBpLivescore(id) {
    const felt = document.getElementById(`bpKode_${id}`);
    const kode = felt ? felt.value.trim() : '';
    try {
        const s = await api.setBpLivescore(id, { til: true, kode });
        bpLivescoreStatus.set(id, s);
        bpLivescoreFormAaben = null;
        holdkampEditOpen = false;
        tegnHoldkampeIgen();
        if (s.ukoblede && s.ukoblede.length) {
            showMessage('Livescore', `${s.koblede} af ${s.delkampe} delkampe blev fundet på badmintonplayer.dk. De øvrige sendes ikke — tjek at spillernes navne er de samme som på holdsedlen.`);
        }
    } catch (e) {
        showMessage('Livescore', e.message || 'Livescore kunne ikke slås til');
    }
}

function stopBpLivescore(id) {
    showMessage('Stop livescore?', 'Stillingen fra banerne sendes ikke længere til badmintonplayer.dk for denne holdkamp. Det, der allerede er sendt, bliver stående.', [
        { text: 'Stop livescore', style: 'danger', callback: async () => {
            try {
                bpLivescoreStatus.set(id, await api.setBpLivescore(id, { til: false }));
                tegnHoldkampeIgen();
            } catch (e) {
                showMessage('Livescore', e.message || 'Livescore kunne ikke stoppes');
            }
        } },
        { text: 'Fortsæt', style: 'secondary', callback: null }
    ]);
}

// Tegn holdkamp-kortene igen med det samme (uden at vente på næste opdatering)
function tegnHoldkampeIgen() {
    bpLivescoreHentet = Date.now();   // status er lige hentet/sat — ingen ny hentning
    return loadActiveHoldkamp();
}

// ===== Genbrugelig logo-vælger modal =====
// targets: [{ key, label, value, autoName }]
// value-tilstande: null = auto (udled ud fra navn), 0 = intet logo, >0 = bestemt logo
let _logoModalSave = null;
function openLogoModal(title, targets, onSave) {
    _logoModalSave = onSave;
    document.getElementById('logoModalTitle').textContent = title;
    const body = document.getElementById('logoModalBody');
    const optionsHtml = [
        '<option value="">Automatisk (ud fra navn)</option>',
        '<option value="none">Intet logo (vis ikke)</option>',
        ..._adminLogoCache.map(l => `<option value="${l.id}">${escapeHtml(l.club_name)}</option>`)
    ].join('');
    body.innerHTML = targets.map(t => `
        <div class="logo-target" data-key="${escapeHtml(String(t.key))}" data-auto="${escapeHtml(t.autoName || '')}" data-club="${escapeHtml(t.club || '')}" style="display:flex; align-items:center; gap:14px; padding:12px 0; border-bottom:1px solid rgba(255,255,255,0.08);">
            <img class="logo-target-img" alt="" style="width:54px; height:54px; object-fit:contain; background:rgba(255,255,255,0.06); border-radius:8px; flex-shrink:0; display:none;">
            <div class="fyld">
                <div style="color:var(--text-primary, #eaeaea); font-weight:bold; margin-bottom:6px;">${escapeHtml(t.label)}${t.club ? `<span style="font-weight:normal; color:#9ab; font-size:0.85em;"> — ${escapeHtml(t.club)}</span>` : ''}</div>
                <select class="logo-target-sel admin-input">${optionsHtml}</select>
                <div class="logo-target-hint tekst-daempet tekst-lille luft-over-4"></div>
            </div>
        </div>`).join('');

    body.querySelectorAll('.logo-target').forEach(row => {
        const t = targets.find(x => String(x.key) === row.dataset.key);
        const sel = row.querySelector('.logo-target-sel');
        sel.value = (t.value === 0) ? 'none' : (t.value ? String(t.value) : '');
        sel.addEventListener('change', () => updateLogoModalRow(row));
        updateLogoModalRow(row);
    });

    document.getElementById('logoModalCancel').onclick = closeLogoModal;
    document.getElementById('logoModalSave').onclick = saveLogoModal;
    document.getElementById('logoModal').style.display = 'flex';
}
function updateLogoModalRow(row) {
    const sel = row.querySelector('.logo-target-sel');
    const img = row.querySelector('.logo-target-img');
    const hint = row.querySelector('.logo-target-hint');
    const v = sel.value;
    const club = row.dataset.club || '';
    if (v === 'none') {
        img.style.display = 'none';
        hint.textContent = 'Der vises intet logo.';
    } else if (v === '') {
        const logo = window.LogoMatch.matchLogo(row.dataset.auto || '', _adminLogoCache);
        if (logo) { img.src = logo.url; img.style.display = ''; hint.textContent = `Automatisk: ${logo.club_name}`; }
        else {
            img.style.display = 'none';
            hint.textContent = club
                ? `Klub: ${club} — intet logo i biblioteket endnu. Tilføj "${club}" i logo-biblioteket for fremtidig brug.`
                : 'Automatisk (intet match endnu — udledes ved visning).';
        }
    } else {
        const logo = _adminLogoCache.find(l => String(l.id) === v);
        if (logo) { img.src = logo.url; img.style.display = ''; hint.textContent = `Valgt: ${logo.club_name}`; }
    }
}
function closeLogoModal() {
    document.getElementById('logoModal').style.display = 'none';
    _logoModalSave = null;
}
async function saveLogoModal() {
    const cb = _logoModalSave;
    const result = {};
    document.querySelectorAll('#logoModalBody .logo-target').forEach(row => {
        const v = row.querySelector('.logo-target-sel').value;
        result[row.dataset.key] = (v === 'none') ? 0 : (v === '' ? null : parseInt(v, 10));
    });
    closeLogoModal();
    if (cb) await cb(result);
}

async function editHoldkampLogos(teamMatchId) {
    await ensureAdminLogos();
    const matches = await api.getActiveTeamMatches();
    const tm = (matches || []).find(m => m.id === teamMatchId);
    if (!tm) return;
    openLogoModal(`Logoer — ${tm.team1_name} vs ${tm.team2_name}`, [
        { key: 't1', label: tm.team1_name, value: tm.team1_logo_id, autoName: tm.team1_name },
        { key: 't2', label: tm.team2_name, value: tm.team2_logo_id, autoName: tm.team2_name }
    ], async (res) => {
        await api.updateTeamMatchLogos(teamMatchId, res.t1, res.t2);
        await loadActiveHoldkamp();
    });
}

// Mærke-knap til en turneringsspiller (tom navn -> ingen knap)
function tPlayerLogoBtn(name) {
    if (!name) return '';
    // Navnet lægges i en data-attribut (attribut-sikkert via escapeHtml) og læses
    // med this.dataset — interpolation i selve onclick-JS'en kan brydes af ' og \
    const safe = escapeHtml(name);
    // Resolve spillerens logo med de samme regler som TV/Oversigt (override -> klub -> matchLogo)
    const logo = (window.LogoMatch && LogoMatch.resolvePlayerLogo)
        ? LogoMatch.resolvePlayerLogo(name, {
            playerLogos: _adminPlayerLogos, clubByName: _adminClubByName, logos: _adminLogoCache
          })
        : null;

    if (logo) {
        // Logo fundet → klikbart mini-logo (åbner samme redigerings-modal)
        return `<img data-player="${safe}" onclick="setTournamentPlayerLogo(this.dataset.player)" src="${escapeHtml(logo.url)}" title="Skift klub-logo — ${safe}" onerror="this.style.display='none'" style="height:22px; width:auto; max-width:40px; object-fit:contain; margin-left:4px; vertical-align:middle; cursor:pointer;">`;
    }
    // Intet logo → tydelig stiplet "mangler"-markør (klik for at tilføje)
    return `<button data-player="${safe}" onclick="setTournamentPlayerLogo(this.dataset.player)" title="Tilføj klub-logo — ${safe}" style="padding:1px 5px; margin-left:4px; background:transparent; color:var(--color-warning, #ffb02e); border:1px dashed var(--color-warning, #ffb02e); border-radius:3px; cursor:pointer; font-size:0.72em; vertical-align:middle;">${Ikon('maerke')}</button>`;
}

// Saet/ret en turneringsspillers klub-logo (gemmes pr. navn i player_logos -> slaar
// igennem alle kampe spilleren er i, og i Spiller info).
async function setTournamentPlayerLogo(playerName) {
    if (!playerName) return;
    await ensureAdminLogos();
    const existing = (await api.getPlayerLogos().catch(() => []))
        .find(p => p.player_name === playerName);
    const curVal = existing ? existing.logo_id : null; // null=auto, 0=intet, >0=bestemt
    const club = (_adminClubByName && LogoMatch && _adminClubByName[LogoMatch.normalizeName(playerName)]) || '';
    openLogoModal(`Logo — ${playerName}`, [
        { key: 'p', label: playerName, value: curVal, autoName: playerName, club }
    ], async (res) => {
        const v = res.p;
        if (v === null) await api.clearPlayerLogo(playerName);  // auto
        else await api.setPlayerLogo(playerName, v);            // 0 = intet, >0 = bestemt
        if (typeof loadActiveTournaments === 'function') await loadActiveTournaments();
    });
}

// "Holdkampen Hold A – Hold B" (nr. 46: bekræftelser siger, hvad der rammes)
function holdkampBetegnelse(id) {
    const tm = sidsteHoldkampe.find(t => t.id === id);
    return tm ? `Holdkampen ${tm.team1_name} – ${tm.team2_name}` : 'Holdkampen';
}

function finishHoldkamp(id) {
    const tm = sidsteHoldkampe.find(t => t.id === id);
    const manglerGoldenSet = tm && HoldkampFormater.goldenSetStatus(tm).kraeves;
    const navn = holdkampBetegnelse(id);
    showMessage(
        'Afslut holdkamp',
        manglerGoldenSet
            ? `${navn} står 3–3, og golden set er ikke spillet. Afsluttes den uden golden set, får hvert hold 2 stillingspoint (§ 18 stk. 3). Holdkampen kan ikke genoptages.`
            : `${navn} afsluttes og kan ikke genoptages.`,
        [
            {
                text: 'Afslut',
                style: 'primary',
                callback: async () => {
                    try {
                        await api.finishTeamMatch(id);
                        await loadActiveHoldkamp();
                    } catch (error) {
                        showMessage('Fejl', 'Kunne ikke afslutte holdkampen: ' + (error.message || 'Ukendt fejl'));
                    }
                }
            },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

function deleteHoldkamp(id) {
    showMessage(
        'Slet holdkamp',
        `${holdkampBetegnelse(id)} og alle dens delkampe og resultater slettes permanent. Det kan ikke fortrydes.`,
        [
            {
                text: 'Slet',
                style: 'danger',
                callback: async () => {
                    try {
                        await api.deleteTeamMatch(id);
                        document.getElementById('activeHoldkampContainer').style.display = 'none';
                        document.getElementById('createHoldkampForm').style.display = 'block';
                    } catch (error) {
                        showMessage('Fejl', 'Kunne ikke slette holdkampen: ' + (error.message || 'Ukendt fejl'));
                    }
                }
            },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

async function loadAllMatches() {
    try {
        // Hent HELE historikken i sider a 1000 (backendens max pr. kald).
        // API'ets default-limit er 30, så uden eksplicit paging dækkede
        // søgning og filtre kun de seneste 30 kampe. Sikkerhedsloft på 20
        // sider (20.000 kampe) mod runaway-loop.
        const pageSize = 1000;
        allMatchesData = [];
        for (let offset = 0; offset < 20000; offset += pageSize) {
            const page = await api.getAllMatchHistory(pageSize, offset);
            allMatchesData.push(...page);
            if (page.length < pageSize) break;
        }

        // Populate court filter dropdown
        populateCourtFilter();

        // Apply current filters and display
        displayFilteredMatches();
    } catch (error) {
        console.error('Failed to load match history:', error);
        const container = document.getElementById('allMatchesContainer');
        container.innerHTML = '<div class="tom-besked tom-besked--fejl">Kunne ikke indlæse kamphistorik. Tjek din forbindelse.</div>';
    }
}

function populateCourtFilter() {
    // Get unique court numbers from matches
    const courtNumbers = [...new Set(allMatchesData.map(match => match.court_id))].sort((a, b) => a - b);

    // Populate dropdown
    const select = document.getElementById('courtFilterSelect');

    // Keep "Alle baner" option and remove old court options
    while (select.options.length > 1) {
        select.remove(1);
    }

    // Add court number options
    courtNumbers.forEach(courtNum => {
        const option = document.createElement('option');
        option.value = courtNum;
        option.textContent = `Bane ${Halvbaner.banenavn(courtNum, null)}`;   // 103 = 3B (U9-halvbane)
        select.appendChild(option);
    });
}

function displayFilteredMatches() {
    const container = document.getElementById('allMatchesContainer');

    if (allMatchesData.length === 0) {
        container.innerHTML = '<div class="tom-besked">Ingen kamphistorik tilgængelig</div>';
        return;
    }

    // Filter matches by search term and court number
    let filteredMatches = allMatchesData.filter(match => {
        // Filter by search term
        if (currentSearchTerm) {
            const searchLower = currentSearchTerm.toLowerCase();
            const matchesSearch = match.winner_name.toLowerCase().includes(searchLower) ||
                                 match.loser_name.toLowerCase().includes(searchLower);
            if (!matchesSearch) return false;
        }

        // Filter by court number
        if (currentCourtFilter !== 'all') {
            const courtId = parseInt(currentCourtFilter);
            if (match.court_id !== courtId) return false;
        }

        return true;
    });

    // Always sort by date (newest first)
    filteredMatches.sort((a, b) => new Date(b.match_date) - new Date(a.match_date));

    // Clear container
    container.innerHTML = '';

    if (filteredMatches.length === 0) {
        container.innerHTML = '<div class="tom-besked">Ingen kampe fundet</div>';
        return;
    }

    // Display matches (up to allMatchesDisplayCount)
    const displayMatches = filteredMatches.slice(0, allMatchesDisplayCount);

    displayMatches.forEach((match, index) => {
        const matchCard = createMatchCard(match, index);
        container.appendChild(matchCard);
    });

    // Add "Show More" button if there are more than allMatchesDisplayCount matches
    if (filteredMatches.length > allMatchesDisplayCount) {
        const showMoreBtn = document.createElement('button');
        showMoreBtn.textContent = `Vis Flere Kampe (${filteredMatches.length - allMatchesDisplayCount} flere)`;
        showMoreBtn.style.cssText = 'width: 100%; padding: 15px; background: var(--color-primary); color: white; border: none; border-radius: 10px; cursor: pointer; font-size: 1em; font-weight: bold; margin-top: 10px;';
        showMoreBtn.onclick = showMoreMatches;
        container.appendChild(showMoreBtn);
    }
}

function handleMatchSearch(e) {
    currentSearchTerm = e.target.value.trim();
    allMatchesDisplayCount = 30; // Reset display count when searching
    displayFilteredMatches();
}

function handleCourtFilter(e) {
    currentCourtFilter = e.target.value;
    displayFilteredMatches();
}

function formatSetScoreWithBold(scoreText) {
    // Format can be either "21-19" or "Player1 21-19 Player2"
    const trimmed = scoreText.trim();

    // Try to match pattern: "Name Score-Score Name" or just "Score-Score"
    const fullMatch = trimmed.match(/^(.+?)\s+(\d+)-(\d+)\s+(.+)$/);

    if (fullMatch) {
        // Format: "Player1 21-19 Player2"
        const player1Name = fullMatch[1];
        const score1 = parseInt(fullMatch[2]);
        const score2 = parseInt(fullMatch[3]);
        const player2Name = fullMatch[4];

        if (isNaN(score1) || isNaN(score2)) {
            return escapeHtml(trimmed);
        }

        // Put winner first (name and score in bold)
        if (score1 > score2) {
            return `<strong>${escapeHtml(player1Name)} ${score1}</strong>-${score2} ${escapeHtml(player2Name)}`;
        } else if (score2 > score1) {
            // Swap order so winner is first
            return `<strong>${escapeHtml(player2Name)} ${score2}</strong>-${score1} ${escapeHtml(player1Name)}`;
        } else {
            return `${escapeHtml(player1Name)} ${score1}-${score2} ${escapeHtml(player2Name)}`;
        }
    } else {
        // Try simpler format: just "Score-Score"
        const scoreMatch = trimmed.match(/(\d+)-(\d+)/);

        if (!scoreMatch) {
            return escapeHtml(trimmed);
        }

        const score1 = parseInt(scoreMatch[1]);
        const score2 = parseInt(scoreMatch[2]);

        if (isNaN(score1) || isNaN(score2)) {
            return escapeHtml(trimmed);
        }

        // Put higher score first
        if (score1 > score2) {
            return `<strong>${score1}</strong>-${score2}`;
        } else if (score2 > score1) {
            return `<strong>${score2}</strong>-${score1}`;
        } else {
            return `${score1}-${score2}`;
        }
    }
}

// Parse set score string into structured data
function parseSetScore(setScoreStr) {
    // Format: "Player1 21-19 Player2" or just "21-19"
    const trimmed = setScoreStr.trim();
    const match = trimmed.match(/^(.+?)\s+(\d+)-(\d+)\s+(.+)$/);

    if (match) {
        return {
            player1: match[1],
            score1: parseInt(match[2]),
            score2: parseInt(match[3]),
            player2: match[4],
            winner: parseInt(match[2]) > parseInt(match[3]) ? match[1] : match[4]
        };
    } else {
        // Just scores: "21-19"
        const scores = trimmed.split('-');
        if (scores.length === 2) {
            return {
                player1: null,
                score1: parseInt(scores[0]),
                score2: parseInt(scores[1]),
                player2: null,
                winner: parseInt(scores[0]) > parseInt(scores[1]) ? 'player1' : 'player2'
            };
        }
    }
    return null;
}

// Calculate match statistics
function calculateMatchStats(setScoresArray) {
    if (!setScoresArray || setScoresArray.length === 0) {
        return null;
    }

    const parsedSets = setScoresArray.map(s => parseSetScore(s)).filter(s => s !== null);
    if (parsedSets.length === 0) return null;

    // Calculate point differences
    const pointDifferences = parsedSets.map(set => Math.abs(set.score1 - set.score2));
    const totalPoints = parsedSets.reduce((sum, set) => sum + set.score1 + set.score2, 0);

    // Find closest and longest sets
    const closestSetDiff = Math.min(...pointDifferences);
    const closestSetIndex = pointDifferences.indexOf(closestSetDiff);
    const longestSetPoints = Math.max(...parsedSets.map(set => Math.max(set.score1, set.score2)));

    return {
        parsedSets,
        avgPointsPerSet: (totalPoints / parsedSets.length).toFixed(1),
        closestSet: {
            index: closestSetIndex + 1,
            diff: closestSetDiff,
            set: parsedSets[closestSetIndex]
        },
        longestSetPoints,
        totalSets: parsedSets.length
    };
}

function createMatchCard(match, index) {
    const card = document.createElement('div');
    card.className = 'match-card';
    card.dataset.matchId = index;

    // Parse set scores if available
    const setScoresArray = match.set_scores ? match.set_scores.split(', ') : [];
    const hasSetDetails = setScoresArray.length > 0;
    const stats = calculateMatchStats(setScoresArray);

    // Determine if doubles (check for "/" or " & " in names)
    const isDoubles = match.winner_name.includes('/') || match.loser_name.includes('/') ||
                      match.winner_name.includes(' & ') || match.loser_name.includes(' & ');
    const gameTypeIcon = Ikon(isDoubles ? 'personer' : 'person');
    const gameTypeText = isDoubles ? 'Double' : 'Single';

    // Create set overview badges
    let setOverviewBadges = '';
    if (stats && stats.parsedSets.length > 0) {
        const winnerName = match.winner_name;
        setOverviewBadges = stats.parsedSets.map((set, i) => {
            const wonSet = set.winner === winnerName ||
                          winnerName.startsWith(set.winner) ||
                          (set.winner === 'player1' && set.score1 > set.score2) ||
                          (set.winner === 'player2' && set.score2 > set.score1);
            // Vundet sæt tonet grønt, tabt sæt tonet rødt (.maerke, som resten af admin)
            const badgeKlasse = wonSet ? 'maerke--vundet' : 'maerke--fare';
            const badgeIcon = wonSet ? '✓' : '✗';
            return `<span class="maerke ${badgeKlasse}" style="margin-right: 5px;">${badgeIcon} Sæt ${i + 1}</span>`;
        }).join('');
    }

    // Main match info (always visible)
    const mainInfo = document.createElement('div');
    mainInfo.className = 'match-main-info';
    mainInfo.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; cursor: ${hasSetDetails ? 'pointer' : 'default'}; gap: 15px;">
            <div class="fyld">
                <div class="raekke luft-under-8">
                    <span style="font-size: 1.3em;">${gameTypeIcon}</span>
                    <span style="background: rgba(var(--color-primary-rgb), 0.3); color: var(--color-accent); padding: 3px 8px; border-radius: 5px; font-size: 0.8em; font-weight: bold;">${gameTypeText}</span>
                </div>
                <div style="font-weight: bold; font-size: 1.2em; margin-bottom: 8px;">
                    <span class="hold-farve--1">${escapeHtml(match.winner_name)}</span>
                    <span style="color: var(--text-muted, rgba(255, 255, 255, 0.62)); margin: 0 8px;">besejrede</span>
                    <span class="hold-farve--2">${escapeHtml(match.loser_name)}</span>
                </div>
                ${setOverviewBadges ? `<div style="margin: 10px 0;">${setOverviewBadges}</div>` : ''}
                <div style="color: var(--text-muted, rgba(255, 255, 255, 0.62)); font-size: 0.9em; margin-top: 8px;">
                    <span style="margin-right: 15px;">${Ikon('ur')} ${escapeHtml(match.duration || '')}</span>
                    <span style="margin-right: 15px;"><svg viewBox="0 0 24 24" fill="currentColor" class="ikon-tekst" aria-hidden="true"><g transform="translate(0 1.2)"><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-33 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(-14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(14 12 14.5)"/><ellipse cx="12" cy="7.7" rx="1.5" ry="6.8" transform="rotate(33 12 14.5)"/><rect x="9.4" y="14.3" width="5.2" height="1.7" rx="0.85"/><path d="M9.7 16.6h4.6v0.5a2.3 2.3 0 0 1-4.6 0z"/></g></svg> Bane ${Halvbaner.banenavn(match.court_id, null)}</span>
                    <span>${Ikon('kalender')} ${new Date(match.match_date).toLocaleDateString('da-DK', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                </div>
            </div>
            ${hasSetDetails ? '<div class="expand-icon" style="color: var(--color-accent); font-size: 1.5em; padding: 10px;">▼</div>' : ''}
        </div>
    `;

    // Details section (hidden by default)
    const details = document.createElement('div');
    details.className = 'match-details';
    details.style.display = 'none';

    if (hasSetDetails && stats) {
        let setsHtml = '';

        stats.parsedSets.forEach((set, i) => {
            const player1Won = set.score1 > set.score2;
            const player1Color = player1Won ? 'var(--color-win, #45d17e)' : 'var(--color-accent)';
            const player2Color = player1Won ? 'var(--color-accent)' : 'var(--color-win, #45d17e)';
            const player1Weight = player1Won ? 'bold' : 'normal';
            const player2Weight = player1Won ? 'normal' : 'bold';

            const player1Name = set.player1 || match.winner_name;
            const player2Name = set.player2 || match.loser_name;

            setsHtml += `
                <div style="padding: 12px 15px; background: rgba(var(--color-primary-rgb), 0.2); border-radius: 8px; margin-bottom: 10px; border-left: 4px solid ${player1Won ? player1Color : player2Color};">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px;">
                        <span style="font-weight: bold; color: var(--text-primary, #eaeaea); font-size: 0.9em;">SÆT ${i + 1}</span>
                        <span class="maerke maerke--vundet">✓ ${escapeHtml(player1Won ? player1Name : player2Name)}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 1.1em;">
                        <span style="color: ${player1Color}; font-weight: ${player1Weight};">${escapeHtml(player1Name)}</span>
                        <span style="color: white; font-weight: bold; font-size: 1.3em; margin: 0 15px;">${set.score1} - ${set.score2}</span>
                        <span style="color: ${player2Color}; font-weight: ${player2Weight};">${escapeHtml(player2Name)}</span>
                    </div>
                </div>
            `;
        });

        // Statistics section
        const statsHtml = `
            <div style="margin-top: 15px; padding: 15px; background: rgba(var(--color-primary-rgb), 0.15); border-radius: 8px; border: 1px solid rgba(var(--color-primary-rgb), 0.3);">
                <div style="font-weight: bold; margin-bottom: 12px; color: var(--color-accent); font-size: 1em;">${Ikon('statistik')} KAMPSTATISTIK</div>
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px;">
                    <div class="statistik-kort">
                        <div class="statistik-kort__etiket">Gennemsnitlige Point pr. Sæt</div>
                        <div class="statistik-kort__vaerdi">${stats.avgPointsPerSet} point</div>
                    </div>
                    <div class="statistik-kort">
                        <div class="statistik-kort__etiket">Tættest Sæt</div>
                        <div class="statistik-kort__vaerdi">Sæt ${stats.closestSet.index} (${stats.closestSet.diff} points forskel)</div>
                    </div>
                    <div class="statistik-kort">
                        <div class="statistik-kort__etiket">Højeste Score i et Sæt</div>
                        <div class="statistik-kort__vaerdi">${stats.longestSetPoints} point</div>
                    </div>
                </div>
            </div>
        `;

        details.innerHTML = `
            <div style="margin-top: 15px; padding-top: 15px; border-top: 2px solid rgba(var(--color-accent-rgb), 0.3);">
                <div style="font-weight: bold; margin-bottom: 15px; color: var(--text-primary, #eaeaea); font-size: 1.1em;">${Ikon('pokal')} SÆT DETALJER</div>
                ${setsHtml}
                ${statsHtml}
            </div>
        `;

        // Add click handler to toggle details
        mainInfo.addEventListener('click', () => {
            const isExpanded = details.style.display === 'block';
            details.style.display = isExpanded ? 'none' : 'block';
            const icon = mainInfo.querySelector('.expand-icon');
            if (icon) {
                icon.textContent = isExpanded ? '▼' : '▲';
            }
        });
    }

    card.appendChild(mainInfo);

    // Ret / slet netop denne kamp (nr. 48). Uden for mainInfo, så et tryk ikke
    // også folder sætdetaljerne ud.
    if (match.id != null) {
        const handlinger = document.createElement('div');
        handlinger.className = 'knap-raekke historik-handlinger';
        handlinger.innerHTML = `
            <button type="button" class="btn-secondary btn-sm" data-handling="ret">${historikRetId === match.id ? 'Luk' : 'Ret resultat'}</button>
            <button type="button" class="btn-danger btn-sm knap-raekke__fare" data-handling="slet">Slet</button>`;
        handlinger.querySelector('[data-handling="ret"]').addEventListener('click', () => toggleHistorikRet(match.id));
        handlinger.querySelector('[data-handling="slet"]').addEventListener('click', () => sletHistorikKamp(match.id));
        card.appendChild(handlinger);
        if (historikRetId === match.id) {
            const form = document.createElement('div');
            form.innerHTML = renderHistorikRetForm(match);
            card.appendChild(form.firstElementChild);
        }
    }

    card.appendChild(details);

    return card;
}

// ---- Ret eller slet én kamp i kamphistorikken (nr. 48) ----
// Reglerne (15/21, 2 vundne sæt, kun sidste sæt afbrudt, walkover) håndhæves
// af serveren med tællerens egen validering (config/kampResultat.js); her
// vises bare, hvad serveren siger.
let historikRetId = null;   // id på kampen, hvis formular er åben (kun én ad gangen)

function toggleHistorikRet(id) {
    historikRetId = historikRetId === id ? null : id;
    displayFilteredMatches();
}

// 21-format, hvis et sæt gik over 21 eller blev vundet ved 21 med mere end 2 i forspring
function gaetPointformat(saet) {
    for (const [a, b] of saet) {
        const hoj = Math.max(a, b), lav = Math.min(a, b);
        if (hoj > 21 || (hoj === 21 && lav <= 19)) return '21';
    }
    return '15';
}

function renderHistorikRetForm(match) {
    const wo = match.games_won === 'W.O.';
    // Sættene set fra vinderen (side 1 i formularen = den nuværende vinder)
    const tal = wo ? [] : orientHistorySetScoreNumbers(match.set_scores, match.winner_name)
        .map(t => t.split('-').map(Number));
    const format = gaetPointformat(tal);
    const felt = (s, i) => `<input id="hrS${s}${i ? 'b' : 'a'}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2"
        placeholder="–" value="${tal[s - 1] ? tal[s - 1][i] : ''}" class="saet-felt saet-felt--${i + 1}"
        oninput="this.value=this.value.replace(/[^0-9]/g,'')">`;
    return `
        <div class="formular-boks formular-boks--advarsel" data-historik-ret="${match.id}" data-wo="${wo}">
            <div class="formular-boks__titel">Ret resultat</div>
            <div class="formular-boks__gitter">
                <label class="formular-felt"><span class="formular-boks__etiket">Side 1</span>
                    <input id="hrNavn1" type="text" maxlength="100" value="${escapeHtml(match.winner_name || '')}"></label>
                <label class="formular-felt"><span class="formular-boks__etiket">Side 2</span>
                    <input id="hrNavn2" type="text" maxlength="100" value="${escapeHtml(match.loser_name || '')}"></label>
            </div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Sæt til</div>
                <select id="hrFormat">
                    <option value="15"${format === '15' ? ' selected' : ''}>15 point</option>
                    <option value="21"${format === '21' ? ' selected' : ''}>21 point</option>
                </select>
            </div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Sætscore (side 1 – side 2)</div>
                <div class="saet-felter">
                    ${[1, 2, 3].map(s => `
                    <div class="saet-kolonne">
                        <span class="tekst-daempet tekst-lille">Sæt ${s}</span>
                        <div class="saet-par">${felt(s, 0)}<span class="tekst-daempet">–</span>${felt(s, 1)}</div>
                    </div>`).join('')}
                </div>
                <div class="formular-boks__note">Kun sidste sæt må være uafsluttet — så gemmes kampen som "afsluttet før tid", og vinderen er den, du vælger.</div>
            </div>
            <div class="formular-boks__afsnit">
                <div class="formular-boks__etiket">Vinder</div>
                <div class="formular-boks__knapper">
                    <label class="vinder-valg vinder-valg--1"><input type="radio" name="hrVinder" value="1" checked> Side 1</label>
                    <label class="vinder-valg vinder-valg--2"><input type="radio" name="hrVinder" value="2"> Side 2</label>
                    <button type="button" id="hrWO" onclick="toggleHistorikWO()" class="btn-secondary btn-sm${wo ? ' er-valgt' : ''}">W.O.</button>
                </div>
            </div>
            <div id="hrFejl" class="tekst-fare tekst-lille" role="alert"></div>
            <div class="formular-boks__knapper">
                <button type="button" onclick="gemHistorikRet(${match.id})" class="btn-primary btn-sm">Gem resultat</button>
                <button type="button" onclick="toggleHistorikRet(${match.id})" class="btn-secondary btn-sm">Annuller</button>
            </div>
        </div>`;
}

function toggleHistorikWO() {
    const form = document.querySelector('[data-historik-ret]');
    if (!form) return;
    const wo = form.dataset.wo !== 'true';
    form.dataset.wo = String(wo);
    document.getElementById('hrWO')?.classList.toggle('er-valgt', wo);
}

async function gemHistorikRet(id) {
    const form = document.querySelector(`[data-historik-ret="${id}"]`);
    if (!form) return;
    const fejl = document.getElementById('hrFejl');
    const vis = (t) => { fejl.textContent = t; };
    const v = (el) => (document.getElementById(el)?.value || '').trim();
    const walkover = form.dataset.wo === 'true';
    const saet = [1, 2, 3].map(s => [v(`hrS${s}a`), v(`hrS${s}b`)]);
    if (!walkover && saet.some(([a, b]) => (a === '') !== (b === ''))) return vis('Udfyld begge felter i hvert sæt, der er spillet.');
    const sidste = saet.reduce((n, [a], i) => (a !== '' ? i + 1 : n), 0);
    const udfyldt = saet.slice(0, sidste);
    if (!walkover && udfyldt.some(([a]) => a === '')) return vis('Udfyld sættene i rækkefølge.');
    const body = {
        side1: v('hrNavn1'), side2: v('hrNavn2'), gameMode: v('hrFormat'),
        winner: Number(form.querySelector('input[name="hrVinder"]:checked')?.value),
        walkover,
        sets: walkover ? [] : udfyldt.map(([a, b]) => [Number(a), Number(b)])
    };
    try {
        const svar = await api.request(`/match-history/${id}`, { method: 'PUT', body: JSON.stringify(body) });
        const i = allMatchesData.findIndex(m => m.id === id);
        if (i >= 0 && svar && svar.match) allMatchesData[i] = svar.match;
        historikRetId = null;
        displayFilteredMatches();
    } catch (error) {
        if (error.status === 422 || error.status === 400) return vis(error.message);
        if (error.status === 404) { historikRetId = null; await loadAllMatches(); return showMessage('Findes ikke', 'Kampen er slettet i mellemtiden.'); }
        console.error('Rettelse af kamp fejlede:', error);
        vis('Resultatet kunne ikke gemmes. Prøv igen.');
    }
}

async function sletHistorikKamp(id) {
    const m = allMatchesData.find(x => x.id === id);
    if (!m) return;
    const dato = formatHistoryDate(m.match_date);
    const ok = await BadmintonUtils.confirmDialog('Slet kampen?',
        `${m.winner_name} – ${m.loser_name} (${dato}) slettes fra kamphistorikken og statistikken. Det kan ikke fortrydes.`,
        { danger: true, okText: 'Slet kampen' });
    if (!ok) return;
    try {
        await api.request(`/match-history/${id}`, { method: 'DELETE' });
    } catch (error) {
        if (error.status !== 404) {
            console.error('Sletning af kamp fejlede:', error);
            return showMessage('Fejl', 'Kampen kunne ikke slettes. Prøv igen.');
        }
    }
    allMatchesData = allMatchesData.filter(x => x.id !== id);
    if (historikRetId === id) historikRetId = null;
    displayFilteredMatches();
}

// ---- Eksport til Excel (nr. 48) ----
// Serveren bygger CSV'en (UTF-8 med BOM, semikolon, dansk dato) med samme
// adgangskrav som historikken; her hentes den med login og gemmes som fil.
const EKSPORT_STIER = {
    single: '/match-history/export.csv',
    team: '/team-matches/export.csv',
    tournament: '/tournaments/export.csv'
};

async function eksporterHistorik(type, knap) {
    const sti = EKSPORT_STIER[type];
    if (!sti) return;
    const tekst = knap.textContent;
    knap.disabled = true;
    knap.textContent = 'Henter …';
    try {
        const svar = await fetch(API_BASE_URL + sti, { headers: api.token ? { Authorization: `Bearer ${api.token}` } : {} });
        if (!svar.ok) {
            const b = await svar.json().catch(() => ({}));
            if (svar.status === 401 && b.sessionExpired) return api.sessionUdloebet();
            if (svar.status === 401 && b.sessionEnded) return api.afslutSession(b.error);
            return showMessage('Eksport', b.error || 'Eksporten kunne ikke hentes. Prøv igen.');
        }
        const blob = await svar.blob();
        const navn = ((svar.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'kamphistorik.csv';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = navn;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (error) {
        console.error('Eksport fejlede:', error);
        showMessage('Eksport', 'Eksporten kunne ikke hentes. Tjek forbindelsen og prøv igen.');
    } finally {
        knap.disabled = false;
        knap.textContent = tekst;
    }
}

function showMoreMatches() {
    allMatchesDisplayCount += 30;
    displayFilteredMatches();
}

// Message overlay functions (replaces alert/confirm dialogs)
// options.bodyHtml: hvis sat indsaettes som innerHTML i stedet for text.
// Besked-overlay er nu delt i js/utils.js (samme markup + adfærd)
const showMessage = window.BadmintonUtils.showMessage;
const hideMessage = window.BadmintonUtils.hideMessage;

// Returnerer saet-score-strings ("X-Y") orienteret saa side1Key altid staar paa
// venstre side af tallene. Bruges i turnerings/holdkamp-listerne hvor
// raw-scoren ellers ville flippe rundt pr saet hvis siderne blev byttet, og
// brugeren ikke kan gennemskue hvem der fik hvilket sæt-resultat.
//   rawSetScores: "Jens / Bo 21-15 Anders / Peter, Anders / Peter 21-19 Jens / Bo, ..."
//   side1Key: "Jens / Bo" (turneringskampens side1 i samme format som
//             formatPlayerNames laver). Tomt -> ingen orientering, kun raw scores.
function orientHistorySetScoreNumbers(rawSetScores, side1Key) {
    if (!rawSetScores) return [];
    rawSetScores = String(rawSetScores).replace(/ \(afsluttet før tid\)$/, '');

    // Del et holdnavn op i medlemmer — court-siden gemmer doubles med " & ",
    // visningerne bygger side1Key med " / "; begge separatorer accepteres
    const teamMembers = s => String(s).trim().split(/\s*[/&]\s*/).map(p => p.trim()).filter(Boolean);
    // Sammenlign hold uafhaengigt af makker-raekkefoelge — court-sidens
    // ⇅-knap kan bytte hovedspiller/makker, saa "A & B" og "B & A" er samme hold
    const teamKey = s => teamMembers(s).sort().join(' / ');
    const anchor = side1Key ? teamKey(side1Key) : null;
    const anchorMembers = side1Key ? teamMembers(side1Key) : [];

    const out = [];
    for (const part of rawSetScores.split(', ')) {
        const m = part.match(/^(.*?)\s+(\d+)-(\d+)\s+(.*?)$/);
        if (m && anchor) {
            if (teamKey(m[1]) === anchor) { out.push(`${m[2]}-${m[3]}`); continue; }
            if (teamKey(m[4]) === anchor) { out.push(`${m[3]}-${m[2]}`); continue; }
            // Loes fallback: praecis ét af holdene indeholder en af side1's
            // spillere (daekker navne der er redigeret let paa banen)
            const p1Has = anchorMembers.some(n => n && m[1].includes(n));
            const p2Has = anchorMembers.some(n => n && m[4].includes(n));
            if (p1Has && !p2Has) { out.push(`${m[2]}-${m[3]}`); continue; }
            if (p2Has && !p1Has) { out.push(`${m[3]}-${m[2]}`); continue; }
            // Ingen navne-match — bevarer raekkefoelgen
            out.push(`${m[2]}-${m[3]}`);
            continue;
        }
        if (m) {
            out.push(`${m[2]}-${m[3]}`);
            continue;
        }
        // Segment uden navne — manuelt resultat ("21-15 21-18") eller
        // legacy-format ("21-15"); traek alle scores ud i raekkefoelge
        const nums = part.match(/\d+-\d+/g);
        if (nums) out.push(...nums);
    }
    return out;
}

// Parser set_scores-strengen fra match_history (fx "Jens 21-15 Bo, Jens 19-21 Bo")
// til en raekke struktureret-data per saet. Foldback-haandterer ogsaa det gamle
// format hvor strengen kun er "21-15, 19-21".
function parseHistorySetScores(raw) {
    if (!raw || typeof raw !== 'string' || raw === 'W.O.') return [];
    return raw.split(', ').map(part => {
        const withNames = part.match(/^(.*?)\s+(\d+-\d+)\s+(.*?)$/);
        if (withNames) {
            return { player1: withNames[1].trim(), score: withNames[2], player2: withNames[3].trim() };
        }
        if (/^\d+-\d+$/.test(part.trim())) {
            return { player1: null, score: part.trim(), player2: null };
        }
        return null;
    }).filter(Boolean);
}

function formatHistoryDate(raw) {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return raw;
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Vis seneste kamp paa baneoversigtens kort. Henter den oeverste row fra
// match_history for banen og rendrer den i message-overlayet med en lille
// saet-tabel der fremhaever vinderen pr saet.
async function showLatestMatch(courtNumber) {
    try {
        // Henter nyeste paa tvaers af match_history, tournament_matches og
        // team_match_games — turneringskampe gemmes ikke i match_history saa
        // et ren-historik-opslag ville misse dem.
        const m = await api.getLatestMatchForCourt(courtNumber);
        if (!m) {
            showMessage(
                `Seneste kamp — Bane ${baneNavnAdmin(courtNumber)}`,
                `Der er ingen registrerede kampe på denne bane endnu.`
            );
            return;
        }
        const sets = parseHistorySetScores(m.set_scores);
        const WIN_GREEN = 'var(--color-win, #45d17e)';
        const MUTED = '#9aa0a8';

        const winner = escapeHtml(m.winner_name || '');
        const loser = escapeHtml(m.loser_name || '');
        const games = escapeHtml(m.games_won || '');
        const duration = escapeHtml(m.duration || '');
        const dateText = escapeHtml(formatHistoryDate(m.match_date));

        // Til doubles stacker vi makker under hovedspilleren, saa et hold staar
        // paa to linjer i stedet for at presse alt paa en lang vandret raekke.
        const stackPartnerNames = (rawName) => {
            if (!rawName) return '';
            const parts = String(rawName).split(' / ').map(p => p.trim()).filter(Boolean);
            return parts.map(p => escapeHtml(p)).join('<br>');
        };

        // Match-vinderens fulde navn (formatPlayerNames-format, matcher set-historiens
        // strings). Bruges til at orientere alle raekker, saa vinderen altid staar til
        // venstre selv om siderne blev byttet mellem saet.
        const winnerKey = (m.winner_name || '').trim();

        let setsHtml = '';
        if (sets.length) {
            const rows = sets.map((s, i) => {
                const scoreParts = (s.score || '').split('-').map(n => parseInt(n.trim(), 10));
                let leftName = (s.player1 || '').trim();
                let rightName = (s.player2 || '').trim();
                let leftScore = scoreParts[0];
                let rightScore = scoreParts[1];

                // Hvis vinderen var i positionsslot 2 da saettet blev gemt
                // (typisk efter et sideskift), vendes baade navne og score saa
                // visningen forbliver konsistent — vinder venstre, taber hoejre.
                if (winnerKey && rightName === winnerKey && leftName !== winnerKey) {
                    [leftName, rightName] = [rightName, leftName];
                    [leftScore, rightScore] = [rightScore, leftScore];
                }

                const leftWonSet = leftScore > rightScore;
                const leftStyle = leftWonSet ? `color:${WIN_GREEN};font-weight:bold;` : `color:${MUTED};`;
                const rightStyle = !leftWonSet ? `color:${WIN_GREEN};font-weight:bold;` : `color:${MUTED};`;
                return `
                    <tr>
                        <td style="text-align:right;padding:8px 14px;line-height:1.35;${leftStyle}">${stackPartnerNames(leftName)}</td>
                        <td style="text-align:center;padding:8px 18px;font-weight:bold;white-space:nowrap;min-width:90px;">${isNaN(leftScore) ? '' : leftScore} - ${isNaN(rightScore) ? '' : rightScore}</td>
                        <td style="text-align:left;padding:8px 14px;line-height:1.35;${rightStyle}">${stackPartnerNames(rightName)}</td>
                        <td style="text-align:center;padding:8px 12px;color:${MUTED};font-size:0.85em;white-space:nowrap;">Sæt ${i + 1}</td>
                    </tr>`;
            }).join('');
            setsHtml = `
                <table style="margin:14px auto 0;border-collapse:collapse;font-size:1em;">
                    <tbody>${rows}</tbody>
                </table>`;
        } else if (m.set_scores) {
            setsHtml = `<div style="margin-top:14px;color:${MUTED};font-size:0.9em;">${escapeHtml(m.set_scores)}</div>`;
        }

        // Vis hvor kampen stammer fra, saa det er tydeligt at en turnerings-
        // eller holdkamp er nyere end den seneste ad-hoc kamp i historikken.
        let sourceBadgeHtml = '';
        if (m.source === 'tournament') {
            const label = m.label ? ` — ${escapeHtml(m.label)}` : '';
            const name = m.tournament_name ? escapeHtml(m.tournament_name) : 'Turnering';
            sourceBadgeHtml = `<div style="color:#7c4dff;font-size:0.85em;font-weight:bold;margin-bottom:4px;">Turnering: ${name}${label}</div>`;
        } else if (m.source === 'team') {
            const teams = [m.team1_name, m.team2_name].filter(Boolean).map(escapeHtml).join(' vs ');
            const cat = m.category ? ` (${escapeHtml(m.category)})` : '';
            sourceBadgeHtml = `<div style="color:#ff7043;font-size:0.85em;font-weight:bold;margin-bottom:4px;">Holdkamp: ${teams}${cat}</div>`;
        }

        // Turnerings- og holdkampe tracker ikke varighed, saa drop "Varighed"-
        // prefikset hvis vi ikke har en vaerdi at vise.
        const durationHtml = duration ? `Varighed ${duration} &nbsp;·&nbsp; ` : '';

        const bodyHtml = `
            <div style="display:flex;flex-direction:column;align-items:center;">
                ${sourceBadgeHtml}
                <div style="font-size:1.2em;color:${WIN_GREEN};font-weight:bold;margin-bottom:6px;">
                    ✓ ${winner} vinder ${games}
                </div>
                <div style="color:${MUTED};font-size:0.92em;">mod ${loser}</div>
                <div style="color:${MUTED};font-size:0.85em;margin-top:8px;">
                    ${durationHtml}${dateText}
                </div>
                ${setsHtml}
            </div>`;

        showMessage(`Seneste kamp — Bane ${baneNavnAdmin(courtNumber)}`, '', [
            { text: 'Luk', callback: null, style: 'primary' }
        ], { bodyHtml });
    } catch (err) {
        console.error('Failed to load latest match:', err);
        showMessage('Fejl', 'Kunne ikke hente seneste kamp. Tjek din forbindelse.');
    }
}

// Cleanup on page unload — pagehide (ikke beforeunload) bevarer browserens bfcache
window.addEventListener('pagehide', function() {
    stopAutoRefresh();

    // Clear autocomplete timeout to prevent memory leaks
    if (autocompleteTimeout) {
        clearTimeout(autocompleteTimeout);
        autocompleteTimeout = null;
    }
});

// ===== Player Name Autocomplete Functionality =====
// Forslag under et navnefelt. Uden lokalKilde: klubbens spillerdatabase (søges på
// serveren). Med lokalKilde (turneringens felter): turneringens egne spillere først,
// med klub og logo, og klubbens database bagefter. Fri indtastning virker altid.

let autocompleteTimeout = null;
let activeAutocompleteField = null;

function setupPlayerNameAutocomplete(inputId, lokalKilde = null) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.setAttribute('autocomplete', 'off');
    if (lokalKilde) input.parentNode.classList.add('har-forslag');

    // Create autocomplete container
    const autocompleteContainer = document.createElement('div');
    autocompleteContainer.id = `${inputId}-autocomplete`;
    autocompleteContainer.className = 'autocomplete-dropdown';
    autocompleteContainer.style.display = 'none';

    // Insert after input field
    input.parentNode.insertBefore(autocompleteContainer, input.nextSibling);

    const visLokale = () => {
        const lokale = lokalKilde(input.value.trim());
        showAutocompleteResults(lokale, inputId);
        return lokale;
    };

    // Add input event listener
    input.addEventListener('input', function(e) {
        const searchTerm = e.target.value.trim();

        // Clear previous timeout
        if (autocompleteTimeout) {
            clearTimeout(autocompleteTimeout);
            autocompleteTimeout = null;
        }

        // Turneringens spillere vises med det samme
        const lokale = lokalKilde ? visLokale() : [];

        // Hide dropdown if search term is empty
        if (searchTerm.length === 0) {
            if (!lokalKilde) hideAutocomplete(inputId);
            return;
        }

        // Debounce search - wait 300ms after user stops typing
        autocompleteTimeout = setTimeout(async () => {
            try {
                await searchPlayers(searchTerm, inputId, lokale);
            } catch (error) {
                console.error('Autocomplete search failed:', error);
                if (!lokale.length) hideAutocomplete(inputId);
            } finally {
                autocompleteTimeout = null;
            }
        }, 300);
    });

    // Piletaster, Enter og Escape i listen
    input.addEventListener('keydown', function(e) {
        if (autocompleteContainer.style.display === 'none') return;
        const items = [...autocompleteContainer.querySelectorAll('.autocomplete-item')];
        if (!items.length) return;
        let i = items.findIndex(el => el.classList.contains('autocomplete-item--aktiv'));
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            i = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
            items.forEach((el, n) => el.classList.toggle('autocomplete-item--aktiv', n === i));
            items[i].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && i >= 0) {
            e.preventDefault();
            selectPlayer(items[i].dataset.navn, inputId);
        } else if (e.key === 'Escape') {
            hideAutocomplete(inputId);
        }
    });

    // Handle focus — turneringsfelter viser rækkens spillere straks
    input.addEventListener('focus', function() {
        activeAutocompleteField = inputId;
        if (lokalKilde) visLokale();
    });

    // Handle blur with delay to allow clicking on dropdown
    // (også når man er gået direkte til et andet navnefelt — så lukker den gamle liste)
    input.addEventListener('blur', function() {
        setTimeout(() => {
            if (document.activeElement !== input) {
                hideAutocomplete(inputId);
            }
        }, 200);
    });
}

async function searchPlayers(searchTerm, inputId, lokale = []) {
    try {
        // Med admin-tokenet: søgningen kræver admin (nr. 13)
        const players = await api.searchPlayers(searchTerm);
        // Svaret kom for sent: der er skrevet videre, eller feltet er forladt
        const input = document.getElementById(inputId);
        if (!input || input.value.trim() !== searchTerm || document.activeElement !== input) return;
        const set = new Set(lokale.map(p => turneringNavn(p.name)));
        const ekstra = (players || []).filter(p => p && p.name && !set.has(turneringNavn(p.name)));
        showAutocompleteResults(lokale.concat(ekstra).slice(0, Math.max(10, lokale.length)), inputId);
    } catch (error) {
        console.error('Error searching players:', error);
    }
}

function showAutocompleteResults(players, inputId) {
    const container = document.getElementById(`${inputId}-autocomplete`);
    if (!container) return;

    // Clear previous results
    container.innerHTML = '';

    if (players.length === 0) {
        container.style.display = 'none';
        return;
    }

    // Logo-kolonnen kun hvis mindst ét forslag har et logo
    const logoKolonne = players.some(p => p.logoUrl);

    // Create dropdown items
    players.forEach(player => {
        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        item.dataset.navn = player.name;

        // Display name with club and age group info
        const infoText = player.info != null
            ? player.info
            : [player.club, player.age_group, player.gender].filter(x => x).join(' • ');

        const logo = !logoKolonne ? ''
            : player.logoUrl
                ? `<img class="autocomplete-logo" src="${escapeHtml(player.logoUrl)}" alt="" onerror="this.style.visibility='hidden'">`
                : '<span class="autocomplete-logo"></span>';

        item.innerHTML = `
            ${logo}
            <div class="autocomplete-tekst">
                <div class="autocomplete-name">${escapeHtml(player.name)}</div>
                ${infoText ? `<div class="autocomplete-info">${escapeHtml(infoText)}</div>` : ''}
            </div>
        `;

        item.addEventListener('mousedown', function(e) {
            e.preventDefault(); // Prevent input blur
            selectPlayer(player.name, inputId);
        });

        container.appendChild(item);
    });

    container.style.display = 'block';
}

function selectPlayer(playerName, inputId) {
    const input = document.getElementById(inputId);
    if (input) {
        input.value = playerName;
    }
    hideAutocomplete(inputId);
}

function hideAutocomplete(inputId) {
    const container = document.getElementById(`${inputId}-autocomplete`);
    if (container) {
        container.style.display = 'none';
    }
    if (activeAutocompleteField === inputId) {
        activeAutocompleteField = null;
    }
}

// ═══════════════════════════════════════════
// BRUGERE (klubbens egne admins — side-rettigheden users, routes/klubBrugere.js)
// ═══════════════════════════════════════════
// Serveren håndhæver reglerne (ikke sig selv, mindst én med Brugere); her
// vises de bare, så knapperne ikke tilbydes, hvor de alligevel afvises.

let _brugere = [];      // klubbens brugere fra serveren
let _brugerSider = [];  // [{ key, navn }] — siderne, der kan gives adgang til
let _brugerRedigerer = null; // id på brugeren, hvis adgang er foldet ud

async function showBrugere() {
    hideAllSections();
    document.getElementById('brugereSection').style.display = 'block';
    setNavActive('brugere');
    history.replaceState(null, '', '#brugere');
    _brugerRedigerer = null;
    await hentBrugere();
}

async function hentBrugere() {
    const liste = document.getElementById('brugereListe');
    if (!_brugere.length) liste.innerHTML = '<p class="tom-besked tom-besked--lille">Indlæser...</p>';
    try {
        const svar = await api.getKlubBrugere();
        _brugere = svar.brugere || [];
        _brugerSider = svar.sider || [];
        // Opret-formularen: alle sider undtagen Brugere som udgangspunkt
        const nyeSider = document.getElementById('nyBrugerSider');
        if (!nyeSider.dataset.klar) {
            nyeSider.innerHTML = brugerSiderHtml('nyBruger', _brugerSider.map(s => s.key).filter(k => k !== 'users'));
            nyeSider.dataset.klar = '1';
        }
        tegnBrugere();
    } catch (err) {
        liste.innerHTML = `<p class="tom-besked tom-besked--lille tom-besked--fejl">Brugerne kunne ikke hentes: ${escapeHtml(err.message)}</p>`;
    }
    hentBrugerLog();
}

// Afkrydsning af sider. valgte = null betyder alle sider.
function brugerSiderHtml(prefix, valgte) {
    const alle = valgte === null;
    const har = new Set(alle ? _brugerSider.map(s => s.key) : valgte);
    const bokse = _brugerSider.map(s => `
        <label class="bruger-side${s.key === 'users' ? ' bruger-side--brugere' : ''}">
            <input type="checkbox" class="${prefix}-side" value="${s.key}" ${har.has(s.key) ? 'checked' : ''} onchange="synkBrugerAlle('${prefix}')">
            ${escapeHtml(s.navn)}
        </label>`).join('');
    return `
        <label class="bruger-side bruger-side--alle">
            <input type="checkbox" id="${prefix}-alle" ${alle ? 'checked' : ''} onchange="brugerAlleSider('${prefix}')">
            Alle sider (fuld adgang)
        </label>
        <div class="bruger-sider">${bokse}</div>`;
}

function brugerAlleSider(prefix) {
    const alle = document.getElementById(`${prefix}-alle`).checked;
    document.querySelectorAll(`.${prefix}-side`).forEach(c => { c.checked = alle; });
}

function synkBrugerAlle(prefix) {
    const bokse = [...document.querySelectorAll(`.${prefix}-side`)];
    document.getElementById(`${prefix}-alle`).checked = bokse.length > 0 && bokse.every(c => c.checked);
}

// null = alle sider (fuld adgang), ellers listen af valgte
function laesBrugerSider(prefix) {
    const valgte = [...document.querySelectorAll(`.${prefix}-side`)].filter(c => c.checked).map(c => c.value);
    return valgte.length === _brugerSider.length ? null : valgte;
}

function brugerAdgangTekst(perms) {
    if (perms === null) return 'Alle sider';
    if (!perms.length) return 'Ingen sider';
    return perms.map(k => (_brugerSider.find(s => s.key === k) || {}).navn || k).join(', ');
}

// Advarslen, når nogen får siden Brugere uden at få fuld adgang (Jesper
// 2026-12-09: ikke ved fuld adgang). Svarer true, hvis man vil fortsætte.
async function bekraeftBrugerRet(navn, foer, efter) {
    const faar = Array.isArray(efter) && efter.includes('users');
    const havde = foer === null || (Array.isArray(foer) && foer.includes('users'));
    if (!faar || havde) return true;
    return BadmintonUtils.confirmDialog(
        `Giv ${navn} adgang til Brugere?`,
        `Med adgang til Brugere kan ${navn}:\n` +
        '• oprette og slette brugere i klubben\n' +
        '• nulstille andres adgangskoder\n' +
        '• give andre adgang til alle sider — også fuld adgang og Brugere\n\n' +
        'Giv kun den adgang til personer, du stoler på.',
        { okText: 'Ja, giv adgang', cancelText: 'Annuller' }
    );
}

function sidstLoginKort(tid) {
    if (!tid) return 'Aldrig logget ind';
    return 'Sidst logget ind ' + new Date(tid).toLocaleString('da-DK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function tegnBrugere() {
    const liste = document.getElementById('brugereListe');
    const kort = _brugere.map(b => {
        const navn = escapeHtml(b.username);
        const maerker = [
            b.er_mig ? '<span class="maerke maerke--neutral">Dig</span>' : '',
            b.page_permissions === null ? '<span class="maerke maerke--igang">Fuld adgang</span>' : '',
            b.must_change_password ? '<span class="maerke maerke--afventer">Skal vælge sin kode</span>' : ''
        ].join('');
        const knapper = b.er_mig
            ? '<span class="tekst-daempet tekst-mindre">Din egen kode skifter du under Indstillinger</span>'
            : `<button class="btn-secondary btn-sm" onclick="visBrugerAdgang(${b.id})">${_brugerRedigerer === b.id ? 'Luk' : 'Adgang og mail'}</button>
               <button class="btn-secondary btn-sm" onclick="nulstilBrugerKode(${b.id})">Nulstil kode</button>
               <button class="btn-danger btn-sm" onclick="sletBruger(${b.id})">Slet</button>`;
        const redigering = _brugerRedigerer === b.id ? `
            <div class="formular-boks bruger-rediger">
                <label class="admin-field-label" for="retBrugerMail">Mail <span class="tekst-daempet">(valgfri)</span></label>
                <input type="email" id="retBrugerMail" class="admin-input luft-under-12" value="${escapeHtml(b.email || '')}" maxlength="200" autocomplete="off">
                <span class="admin-field-label">Adgang til sider</span>
                ${brugerSiderHtml('retBruger', b.page_permissions)}
                <div class="raekke bruger-opret-knapper">
                    <button class="btn-primary btn-sm" onclick="gemBrugerAdgang(${b.id})">Gem</button>
                    <button class="btn-secondary btn-sm" onclick="visBrugerAdgang(${b.id})">Annuller</button>
                </div>
            </div>` : '';
        return `
            <div class="bruger-kort${b.er_mig ? ' bruger-kort--mig' : ''}" id="bruger-${b.id}">
                <div class="bruger-kort__top">
                    <div class="bruger-kort__info">
                        <div class="bruger-kort__navn">${navn} ${maerker}</div>
                        ${b.email ? `<div class="tekst-daempet tekst-mindre">${escapeHtml(b.email)}</div>` : ''}
                        <div class="tekst-sekundaer tekst-mindre">Adgang: ${escapeHtml(brugerAdgangTekst(b.page_permissions))}</div>
                        <div class="tekst-daempet tekst-lille">${sidstLoginKort(b.last_login_at)}</div>
                    </div>
                    <div class="raekke bruger-kort__knapper">${knapper}</div>
                </div>
                ${redigering}
            </div>`;
    }).join('');
    liste.innerHTML = `<h3 class="bruger-liste-titel">Klubbens brugere (${_brugere.length})</h3>${kort}`;
}

function visBrugerAdgang(id) {
    _brugerRedigerer = _brugerRedigerer === id ? null : id;
    tegnBrugere();
}

// Den midlertidige kode vises én gang — med en knap til at kopiere den
function visMidlertidigKode(titel, navn, kode) {
    const adresse = `${location.origin}/club-login.html`;
    showMessage(titel, '', [{ text: 'Jeg har givet koden videre', style: 'primary' }], {
        bodyHtml: `
            <p>Giv koden til <strong>${escapeHtml(navn)}</strong>. Den vises kun nu.</p>
            <div class="bruger-kode">
                <code id="midlertidigKode">${escapeHtml(kode)}</code>
                <button type="button" class="btn-secondary btn-sm" onclick="kopierMidlertidigKode(this)">Kopiér</button>
            </div>
            <p class="tekst-daempet tekst-mindre">${escapeHtml(navn)} logger ind på <strong>${escapeHtml(adresse)}</strong> og vælger sin egen kode ved første login.</p>`
    });
}

async function kopierMidlertidigKode(knap) {
    try {
        await navigator.clipboard.writeText(document.getElementById('midlertidigKode').textContent);
        knap.textContent = 'Kopieret';
    } catch {
        knap.textContent = 'Markér og kopiér selv';
    }
}

async function opretBruger() {
    const navnFelt = document.getElementById('nyBrugerNavn');
    const mailFelt = document.getElementById('nyBrugerMail');
    const navn = navnFelt.value.trim();
    if (!navn) { showMessage('Mangler brugernavn', 'Skriv et brugernavn til den nye bruger.'); return; }
    const sider = laesBrugerSider('nyBruger');
    if (!(await bekraeftBrugerRet(navn, [], sider))) return;

    const knap = document.getElementById('opretBrugerBtn');
    knap.disabled = true;
    try {
        const svar = await api.opretKlubBruger(navn, mailFelt.value.trim() || undefined, sider);
        navnFelt.value = '';
        mailFelt.value = '';
        document.getElementById('nyBrugerSider').dataset.klar = '';
        await hentBrugere();
        visMidlertidigKode('Brugeren er oprettet', svar.bruger.username, svar.midlertidigKode);
    } catch (err) {
        showMessage('Brugeren blev ikke oprettet', err.message);
    } finally {
        knap.disabled = false;
    }
}

async function gemBrugerAdgang(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const sider = laesBrugerSider('retBruger');
    const mail = document.getElementById('retBrugerMail').value.trim();
    if (!(await bekraeftBrugerRet(b.username, b.page_permissions, sider))) return;
    try {
        await api.retKlubBruger(id, { pagePermissions: sider, email: mail });
        _brugerRedigerer = null;
        await hentBrugere();
    } catch (err) {
        showMessage('Ændringen blev ikke gemt', err.message);
    }
}

async function nulstilBrugerKode(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const ok = await BadmintonUtils.confirmDialog(
        `Nulstil koden for ${b.username}?`,
        `${b.username} bliver logget ud med det samme og får en midlertidig kode, som du giver videre. Den gamle kode virker ikke længere.`,
        { okText: 'Nulstil kode', cancelText: 'Annuller' }
    );
    if (!ok) return;
    try {
        const svar = await api.nulstilKlubBrugerKode(id);
        await hentBrugere();
        visMidlertidigKode('Koden er nulstillet', b.username, svar.midlertidigKode);
    } catch (err) {
        showMessage('Koden blev ikke nulstillet', err.message);
    }
}

async function sletBruger(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const ok = await BadmintonUtils.confirmDialog(
        `Slet ${b.username}?`,
        `${b.username} bliver logget ud med det samme og kan ikke logge ind igen. Det kan ikke fortrydes.`,
        { okText: 'Slet bruger', cancelText: 'Annuller', danger: true }
    );
    if (!ok) return;
    try {
        await api.sletKlubBruger(id);
        if (_brugerRedigerer === id) _brugerRedigerer = null;
        await hentBrugere();
    } catch (err) {
        showMessage('Brugeren blev ikke slettet', err.message);
    }
}

// ── Loggen: hvem oprettede, slettede eller ændrede hvem og hvornår ──
const BRUGER_LOG_TEKST = {
    oprettet: (r) => `oprettede ${r.bruger}`,
    slettet: (r) => `slettede ${r.bruger}`,
    rettigheder: (r) => `ændrede adgang for ${r.bruger}`,
    mail: (r) => `ændrede mail for ${r.bruger}`,
    kode_nulstillet: (r) => `nulstillede koden for ${r.bruger}`,
    kode_sat: (r) => `satte en ny kode for ${r.bruger}`,
    kode_skiftet: () => 'skiftede sin adgangskode'
};

function brugerLogLinje(r) {
    const hvem = r.rolle === 'super' ? 'Super-admin' : r.udfoert_af;
    const hvad = (BRUGER_LOG_TEKST[r.handling] || (() => `${r.handling} ${r.bruger}`))(r);
    return `${hvem} ${hvad}`;
}

let _brugerLogAaben = false;
async function hentBrugerLog() {
    const boks = document.getElementById('brugerLog');
    let raekker;
    try {
        raekker = await api.getKlubBrugerLog();
    } catch {
        boks.innerHTML = '';
        return;
    }
    const linjer = raekker.map(r => `
        <div class="bruger-log-raekke">
            <span class="tid">${new Date(r.tidspunkt).toLocaleString('da-DK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            <span>${escapeHtml(brugerLogLinje(r))}${r.detaljer ? `<br><span class="tekst-daempet tekst-mindre">${escapeHtml(r.detaljer)}</span>` : ''}</span>
        </div>`).join('');
    boks.innerHTML = `
        <details class="dt-gruppe" id="brugerLogGruppe"${_brugerLogAaben ? ' open' : ''}>
            <summary>
                <span class="dt-gruppe-titel">Log over ændringer</span>
                <span class="dt-gruppe-antal">${raekker.length ? `${raekker.length} seneste` : 'ingen endnu'}</span>
            </summary>
            <div class="dt-gruppe-indhold">
                ${linjer || '<p class="dt-gruppe-tom">Ingen ændringer endnu</p>'}
            </div>
        </details>`;
    document.getElementById('brugerLogGruppe').addEventListener('toggle', (e) => { _brugerLogAaben = e.target.open; });
}

// ═══════════════════════════════════════════
// DEVICE TOKENS (Adgangslinks)
// ═══════════════════════════════════════════

async function showDeviceTokens() {
    hideAllSections();
    document.getElementById('deviceTokensSection').style.display = 'block';
    setNavActive('deviceTokens');
    stopAutoRefresh();

    // Udfyld bane-vælger dynamisk ud fra antal baner i indstillinger
    try {
        const settings = await api.getSettings();
        const courtCount = settings.courtCount || 4;
        const courtSelect = document.getElementById('dtCourt');
        courtSelect.innerHTML = Array.from({ length: courtCount }, (_, i) =>
            `<option value="${i + 1}">Bane ${i + 1}</option>`
        ).join('');
    } catch {}

    loadDeviceTokens();
}

// De viste adgangslinks — dialogerne navngiver linket (nr. 44)
let sidsteAdgangslinks = [];
function adgangslinkNavn(id) {
    const t = sidsteAdgangslinks.find(x => x.id === id);
    return t ? `"${t.name}"` : 'dette link';
}

async function loadDeviceTokens() {
    const listEl = document.getElementById('deviceTokensList');
    listEl.innerHTML = '<p class="tom-besked tom-besked--lille">Indlæser...</p>';

    try {
        const tokens = await api.getDeviceTokens();
        sidsteAdgangslinks = tokens || [];
        renderDeviceTokens(tokens);
        await loadSkaermLog();
        await refreshSkaermStatus();
        startSkaermStatusRefresh();
    } catch (err) {
        listEl.innerHTML = `<p style="color:var(--color-accent);text-align:center;padding:20px;">Fejl: ${err.message}</p>`;
    }
}

// ── Skærm-status: TV'er der bruger hvert adgangslink (livstegn hvert 20. sek.) ──
let skaermStatusInterval = null;
let skaermStatusTik = 0;

function startSkaermStatusRefresh() {
    stopInterval(skaermStatusInterval);
    skaermStatusInterval = synligInterval(async () => {
        // Stop af sig selv, når siden er skiftet væk fra Adgangslinks
        if (document.getElementById('deviceTokensSection').style.display === 'none') {
            stopInterval(skaermStatusInterval);
            skaermStatusInterval = null;
            return;
        }
        // Hændelsesloggen hvert minut, statussen hvert 15. sekund
        if (++skaermStatusTik % 4 === 0) await loadSkaermLog();
        refreshSkaermStatus();
    }, 15000);
}

// ── Livestream: USB-kamera på TV-PC'en → YouTube (se backend/screens/livestream.js) ──
// Nøglen vises aldrig igen, når den er gemt — kun de sidste 4 tegn
let _livestream = null;
let _livestreamBaner = 0;
let livestreamInterval = null;

async function showLivestream() {
    hideAllSections();
    document.getElementById('livestreamSection').style.display = 'block';
    setNavActive('livestream');
    // Tilbage fra Googles login: ?youtube=forbundet|afbrudt|fejl&besked=…
    const svar = new URLSearchParams(location.search);
    const ytSvar = svar.get('youtube');
    history.replaceState(null, '', location.pathname + '#livestream');
    document.getElementById('livestreamBox').innerHTML = '<p class="tom-besked tom-besked--lille">Indlæser...</p>';
    await loadLivestream();
    if (ytSvar === 'forbundet') livestreamYoutubeBesked('YouTube-kanalen er forbundet');
    else if (ytSvar === 'afbrudt') livestreamYoutubeBesked('Afbrudt hos Google — intet er ændret', true);
    else if (ytSvar === 'fejl') livestreamYoutubeBesked(svar.get('besked') || 'Kanalen kunne ikke forbindes', true);
    // Statussen hvert 10. sekund — stopper af sig selv, når siden er skiftet væk
    stopInterval(livestreamInterval);
    livestreamInterval = synligInterval(() => {
        if (document.getElementById('livestreamSection').style.display === 'none') {
            stopInterval(livestreamInterval);
            livestreamInterval = null;
            return;
        }
        refreshLivestreamStatus();
    }, 10000);
}

// gemt: det, der lige er gemt (et banenummer eller 'faelles') — dets felter
// tegnes fra serveren; alle andre ugemte ændringer bevares (nr. 43)
async function loadLivestream(gemt = null) {
    try {
        _livestream = await api.getLivestream();
        _livestreamBaner = (await api.getSettings()).courtCount || 4;
    } catch (e) {
        document.getElementById('livestreamBox').innerHTML =
            `<p class="tom-besked tom-besked--lille">Kunne ikke hente livestream: ${escapeHtml(e.message)}</p>`;
        return;
    }
    renderLivestream(gemt);
}

// ---- Ugemte ændringer (nr. 43) ----
// Siden tegnes forfra efter hver "Gem", kameravalg, logo m.m. Før mistede de
// andre baner (og de fælles indstillinger) det, admin havde ændret uden at gemme.
// Nu huskes hvert ændret felt (forskelligt fra det, siden blev tegnet med) og
// sættes ind igen; kortet viser "Ikke gemt", til det gemmes.
const LS_UGEMTE_FELTER = '.ls-noegle, .ls-til, .ls-overlay, .ls-vend, .ls-spejl, .ls-autofokus, .ls-lyd, .ls-logo-valg, .ls-faelles select[data-felt]';

function lsFeltAendret(f) {
    if (f.type === 'checkbox') return f.checked !== f.defaultChecked;
    if (f.tagName === 'SELECT') return [...f.options].some(o => o.selected !== o.defaultSelected);
    return f.value !== f.defaultValue;
}

// "3:ls-vend" eller "faelles:oploesning"
function lsFeltNoegle(f) {
    const kort = f.closest('.ls-bane');
    const navn = f.dataset.felt || [...f.classList].find(c => c.startsWith('ls-'));
    return `${kort ? kort.dataset.bane : 'faelles'}:${navn}`;
}

// Ændrede felter under rod som Map(nøgle → værdi); undtagen: et banenummer
// eller 'faelles', hvis ændringer lige er gemt
function lsUgemteAendringer(rod, undtagen = null) {
    const aendringer = new Map();
    if (!rod) return aendringer;
    rod.querySelectorAll(LS_UGEMTE_FELTER).forEach(f => {
        if (!lsFeltAendret(f)) return;
        const n = lsFeltNoegle(f);
        if (undtagen !== null && n.startsWith(`${undtagen}:`)) return;
        aendringer.set(n, f.type === 'checkbox' ? f.checked : f.value);
    });
    return aendringer;
}

function lsGenskabAendringer(rod, aendringer) {
    if (!rod || !aendringer.size) return;
    // DOM-rækkefølgen: nøglen før "slået til", så fluebenet, nøglen låser op, kan sættes bagefter
    rod.querySelectorAll(LS_UGEMTE_FELTER).forEach(f => {
        const n = lsFeltNoegle(f);
        if (!aendringer.has(n)) return;
        const v = aendringer.get(n);
        if (f.type === 'checkbox') { if (!f.disabled) f.checked = v; }
        else f.value = v;
        if (f.classList.contains('ls-noegle')) livestreamNoegleIndtastet(f);
        if (f.classList.contains('ls-lyd')) livestreamLydAendret(f);
    });
    if ([...aendringer.keys()].some(n => n.startsWith('faelles:'))) livestreamIndstillingAendret();
}

// "Ikke gemt" ved hvert kort (og de fælles indstillinger) med ugemte ændringer
function lsMarkerUgemte() {
    const boks = document.getElementById('livestreamBox');
    if (!boks) return;
    boks.querySelectorAll('.ls-bane, .ls-faelles').forEach(kort => {
        const maerke = kort.querySelector('.ls-ugemt');
        if (!maerke) return;
        const felter = kort.classList.contains('ls-bane')
            ? kort.querySelectorAll(LS_UGEMTE_FELTER)
            : kort.querySelectorAll('select[data-felt]');
        maerke.hidden = ![...felter].some(lsFeltAendret);
    });
}

async function refreshLivestreamStatus() {
    if (!_livestream) return;
    try { _livestream = await api.getLivestream(); } catch { return; }
    // En bane, der har fået eller mistet sit kamera (TV-PC'en satte det selv på),
    // flytter mellem kortene og listen "Uden kamera" — siden tegnes forfra (ugemte
    // felter og åbne afsnit bevares). Ellers kun kortets kant.
    const flyttet = [...document.querySelectorAll('.ls-bane')].some(el => {
        const b = _livestream.baner.find(x => x.bane === Number(el.dataset.bane));
        if (!b) return false;
        const tom = livestreamBaneTom(b);
        // Et kort med ugemte ændringer klappes ikke sammen — ændringerne ville gå tabt
        return el.classList.contains('ls-bane--tom') !== tom && !(tom && lsUgemteAendringer(el).size);
    });
    if (flyttet) { renderLivestream(); return; }
    document.querySelectorAll('.ls-bane:not(.ls-bane--tom)').forEach(el => {
        el.dataset.tilstand = livestreamTilstand(Number(el.dataset.bane));
    });
    // PC'ens USB-kameraer (valget tegnes ikke om, mens admin er ved at vælge)
    document.querySelectorAll('.ls-usb').forEach(el => {
        if (el.contains(document.activeElement)) return;
        const pc = _livestream.kameraer.find(k => k.bane === Number(el.dataset.bane));
        if (pc) el.innerHTML = livestreamUsbHtml(pc);
    });
    // Kun statusserne — felterne, admin er i gang med at udfylde, må ikke ryddes
    document.querySelectorAll('.ls-status').forEach(el => {
        el.innerHTML = livestreamStatusHtml(Number(el.dataset.bane));
    });
    document.querySelectorAll('.ls-yt').forEach(el => {
        const b = _livestream.baner.find(x => x.bane === Number(el.dataset.bane));
        if (b) el.innerHTML = livestreamYtBaneHtml(b);
    });
    // … og om banen er startet (tabletten kan have startet den imens)
    document.querySelectorAll('.ls-start').forEach(el => {
        const b = _livestream.baner.find(x => x.bane === Number(el.dataset.bane));
        if (b) el.innerHTML = livestreamStartHtml(b);
    });
    // … og kameravisningen på TV'et (lukker af sig selv efter 5 minutter)
    document.querySelectorAll('.ls-visning').forEach(el => {
        el.innerHTML = livestreamVisningHtml(Number(el.dataset.bane));
    });
    // … og netværkskameraerne, TV-PC'en har fundet (felterne røres ikke)
    document.querySelectorAll('.ls-net-fundet').forEach(el => {
        const pc = _livestream.kameraer.find(k => k.bane === Number(el.dataset.bane));
        if (pc) el.innerHTML = livestreamNetFundetHtml(pc);
    });
}

// ── Kameravisning på TV'et: banens kamera i fuld skærm på TV'et ved kameraet ──
// (backend: POST /api/livestream/kamera/:tokenId/visning, TV: js/kamera-visning.js)

// Samme grunde som serveren (ls.visningSpaerret) — knappen er grå, og grunden står ved den
function livestreamVisningSpaerret(s) {
    if (!s || !s.online) return 'TV-PC\'en har ikke meldt sig det seneste minut — er den tændt?';
    if (!s.kamera) return s.netKamera ? 'Netværkskameraet svarer ikke' : 'TV-PC\'en finder intet USB-kamera';
    // Browseren kan ikke åbne et netværkskamera (RTSP) — samme grund som serveren
    if (s.netKamera) return 'Et netværkskamera kan ikke vises på TV\'et — stil det op med kameraets egen side i en browser (kameraets IP-adresse)';
    if (!s.kanVise) return 'Kræver en nyere Badminton TV-version på PC\'en (den opdaterer selv)';
    if (s.sender) return 'Kameraet sender lige nu — det kan vises på TV\'et, når udsendelsen er slut';
    if (s.skalSende || s.grund === 'kamera-visning') return 'Banen skal sendes nu — kameraet kan vises på TV\'et, når udsendelsen er slut';
    return null;
}

function livestreamVisningHtml(bane) {
    const pc = (_livestream?.kameraer || []).find(k => k.bane === bane);
    // Et netværkskamera stilles op med kameraets egen side — knappen ville altid være grå
    if (!pc || pc.net) return '';
    if (pc.visning) {
        const til = new Date(pc.visning.til).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
        return `<span class="maerke maerke--igang">Kameraet vises på TV'et</span>
            <span class="tekst-mindre tekst-daempet">ved ${escapeHtml(pc.navn)} til kl. ${til} — stil kameraet, mens du ser billedet. Starter en kamp, der skal sendes, lukker visningen af sig selv</span>
            <button class="btn-secondary btn-sm" onclick="livestreamKameraVisning(${Number(pc.tokenId)}, false, ${Number(bane)})">Luk kameravisningen</button>`;
    }
    const spaerret = livestreamVisningSpaerret(pc.status);
    return `<button class="btn-secondary btn-sm" onclick="livestreamKameraVisning(${Number(pc.tokenId)}, true, ${Number(bane)})"${spaerret ? ' disabled' : ''}>Vis kamera på TV'et</button>
        <span class="tekst-mindre tekst-daempet">${spaerret ? escapeHtml(spaerret)
            : `Kameraets billede i 5 minutter på TV'et ved ${escapeHtml(pc.navn)}, med hjælpelinjer og scoreboardets plads — til at stille kameraet op`}</span>`;
}

async function livestreamKameraVisning(tokenId, vis, bane) {
    try {
        await api.request(`/livestream/kamera/${encodeURIComponent(tokenId)}/visning`, {
            method: 'POST', body: JSON.stringify({ vis })
        });
        livestreamBesked(bane, '');
    } catch (e) {
        livestreamBesked(bane, e.message, true);
    }
    await refreshLivestreamStatus();
}

const LS_GRUND = {
    'ingen-kamp': 'Klar — venter på en kamp',
    'afsluttet': 'Klar — venter på næste kamp',
    'ikke-startet': 'Klar — kampen er ikke startet på tabletten (kun holdkampe sendes af sig selv)',
    'slaaet-fra': 'Klar — livestream er slået fra for banen',
    'mangler-noegle': 'Mangler stream-nøgle',
    'badmintonplanner': 'Badmintonplanner-kamp — sendes ikke',
    'youtube-fejl': 'Venter på YouTube — se fejlen ved banen',
    'stille': 'Sender ikke: kampen står stille — ingen har talt på kampen i 30 minutter. Tæl et point for at sende igen, eller afslut/nulstil banen',
    'holdkamp-stoppet': 'Holdkampen er stoppet for i dag — sendes ikke af sig selv',
    'holdkamp-ungdom': 'Klar — ungdomsholdkamp, sendes ikke af sig selv (kan startes på tabletten)',
    'holdkamp-sprunget-over': 'Klar — delkampen er stoppet på tabletten, den næste delkamp sendes af sig selv',
    'kamera-visning': 'Starter — kameravisningen på TV\'et lukkes, så udsendelsen kan få kameraet',
    'ingen-bane': 'Banen findes ikke'
};

function livestreamStatusHtml(bane) {
    const pc = (_livestream?.kameraer || []).find(k => k.bane === bane);
    if (!pc) return '<span class="tekst-daempet">Intet kamera valgt</span>';
    // Flere TV-PC'er på samme adgangslink: kun den første med kamera sender
    const a = pc.status && pc.status.online && pc.status.andenPc;
    const anden = a
        ? `<div class="tekst-advarsel tekst-mindre luft-over-4">⚠ En anden TV-PC${a.navn ? ` (${escapeHtml(a.navn)})` : ''} bruger også adgangslinket ${escapeHtml(pc.navn)}${a.kamera ? ' og har et kamera' : ''}. Kun én PC kan sende banen — giv den anden PC sit eget adgangslink, eller tag kameraet ud af den.</div>`
        : '';
    // Sat på banen af sig selv, da TV-PC'en fandt kameraet — livestream slås ikke til af sig selv
    const b = (_livestream?.baner || []).find(x => x.bane === bane);
    const auto = pc.automatisk
        ? `<div class="tekst-daempet tekst-mindre luft-over-4">Kameraet ved ${escapeHtml(pc.navn)} blev sat på banen af sig selv, da PC'en fandt det.${b && !b.enabled ? ' Sæt flueben i "Livestream slået til" for at sende banen.' : ''}</div>`
        : '';
    return livestreamPcStatusHtml(pc, bane) + anden + auto;
}

function livestreamPcStatusHtml(pc, bane) {
    const s = pc.status;
    if (!s || !s.online) {
        return `<span class="maerke maerke--neutral">Ikke meldt</span> <span class="tekst-daempet">${escapeHtml(pc.navn)} har ikke spurgt serveren det seneste minut — slukket, eller ældre Badminton TV uden livestream</span>`;
    }
    // Netværkskameraet: PC'en har ikke fået det endnu (ældre Badminton TV), eller det svarer ikke
    if (!s.kamera && pc.net) {
        if (!s.netKamera) return `<span class="maerke maerke--afventer">Netværkskamera</span> <span class="tekst-daempet">${escapeHtml(pc.navn)} bruger ikke netværkskameraet endnu — kræver en nyere Badminton TV-version på PC'en (den opdaterer selv)</span>`;
        return s.fejl
            ? `<span class="maerke maerke--fare">Netværkskamera</span> ${escapeHtml(s.fejl)}`
            : `<span class="maerke maerke--afventer">Netværkskamera</span> <span class="tekst-daempet">${escapeHtml(pc.navn)} forbinder til ${escapeHtml(pc.net.vaert)} …</span>`;
    }
    if (!s.kamera) return `<span class="maerke maerke--afventer">Intet kamera</span> <span class="tekst-daempet">${escapeHtml(pc.navn)} finder intet USB-kamera</span>`;
    if (s.fejl) return `<span class="maerke maerke--fare">Fejl</span> ${escapeHtml(s.fejl)}${livestreamFejlDetaljer(s, bane)}`;
    // Kameraets formater som værktøjstip på navnet (nye Badminton TV-versioner).
    // Valget af PC'ens kamera står i kortets Kamera-række, ikke her
    const kamera = `<span${s.kameraFormater ? ` title="Kameraet kan: ${escapeHtml(s.kameraFormater)}"` : ''}>${escapeHtml(s.kamera)}</span>`;
    if (s.sender) {
        const siden = s.senderSiden ? new Date(s.senderSiden).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '';
        const b = _livestream.baner.find(x => x.bane === bane);
        // Det, kameraet leverer, og noden ("fra kameraet MJPEG 1920×1080, video0 ·
        // interface 00"): et infrarødt Windows Hello-kamera har samme navn som billedet
        const fra = s.kameraInput || s.kameraNode
            ? ` (fra kameraet ${escapeHtml([s.kameraInput && s.kameraInput.replace('x', '×'), s.kameraNode].filter(Boolean).join(', '))})`
            : '';
        // Prøvebillederne kunne ikke skille PC'ens kameraer ad (for mørkt i hallen):
        // valgt efter navn, formater og interface — prøven tages igen før næste start
        const uafgjort = s.kameraValg === 'uafgjort' ? ' · kameraet valgt uden prøvebillede (for mørkt) — tjek billedet' : '';
        return `<span class="maerke maerke--igang">● Sender</span> <span class="tekst-daempet">siden kl. ${siden} · ${kamera}${fra}${uafgjort}${livestreamFormatTekst(s.format, s.billedhastighed)}${s.koder === 'x264' ? ' · kodes af processoren (uden grafikkortets hjælp)' : ''}${b && b.lyd ? (s.mikrofon ? ' · med lyd' : s.netKamera ? ' · uden lyd (netværkskamera)' : ' · uden lyd (ingen mikrofon i kameraet)') : ''}</span>`;
    }
    // "Klar — venter på en kamp" → mærket "Klar" + resten; andre grunde i gult
    const [hoved, rest] = (LS_GRUND[s.grund] || 'Klar').split(' — ');
    const uafgjortKlar = s.kameraValg === 'uafgjort' ? ' · kameraet valgt uden prøvebillede (for mørkt) — tages igen før start' : '';
    return `<span class="maerke ${hoved === 'Klar' ? 'maerke--neutral' : 'maerke--afventer'}">${escapeHtml(hoved)}</span> <span class="tekst-daempet">${rest ? `${escapeHtml(rest)} · ` : ''}${kamera}${uafgjortKlar}</span>`;
}

// Banekortets tilstand (farven på kortets venstre kant): ingen, afventer, fejl, klar, sender
function livestreamTilstand(bane) {
    const pc = (_livestream?.kameraer || []).find(k => k.bane === bane);
    if (!pc) return 'ingen';
    const s = pc.status;
    if (!s || !s.online || !s.kamera) return 'afventer';
    if (s.fejl) return 'fejl';
    if (s.sender) return 'sender';
    return LS_GRUND[s.grund] && !LS_GRUND[s.grund].startsWith('Klar') ? 'afventer' : 'klar';
}

// Fejlens detaljer fra TV-PC'en: det, kameraet selv siger, det kan, og ffmpegs
// sidste linjer. Åben/lukket huskes pr. bane, da statussen tegnes igen hvert 10. s
const _lsFejlAabne = new Set();

function livestreamFejlDetaljer(s, bane) {
    if (!s.kameraFormater && !(s.fejllog && s.fejllog.length)) return '';
    const aaben = _lsFejlAabne.has(bane);
    const tekst = (s.kameraFormater ? `Kameraet kan: ${s.kameraFormater}\n` : '')
        + (s.fejllog && s.fejllog.length ? `\nKodningens sidste linjer:\n${s.fejllog.join('\n')}` : '');
    return ` <a href="#" onclick="visLivestreamFejl(${Number(bane)});return false;" class="haendelse-log-link">${aaben ? 'Skjul detaljer' : 'Vis detaljer'}</a>`
        + (aaben ? `<pre class="haendelse-log">${escapeHtml(tekst.trim())}</pre>` : '');
}

function visLivestreamFejl(bane) {
    if (_lsFejlAabne.has(bane)) _lsFejlAabne.delete(bane); else _lsFejlAabne.add(bane);
    document.querySelectorAll(`.ls-status[data-bane="${bane}"]`).forEach(el => {
        el.innerHTML = livestreamStatusHtml(bane);
    });
}

// " · 1280×720, 30 billeder/s" — og hvorfor, hvis kameraet ikke kan det valgte.
// format: det PC'en melder (nye Badminton TV-versioner), fx "1280x720@30"
function livestreamFormatTekst(format, faktisk = null) {
    const m = /^(\d+)x(\d+)@(\d+)$/.exec(format || '');
    if (!m) return '';
    const i = _livestream.indstillinger;
    const [h, fps] = [Number(m[2]), Number(m[3])];
    const mangler = [h < i.oploesning ? `${i.oploesning}p` : '', fps < i.billeder ? `${i.billeder} billeder/s` : '']
        .filter(Boolean).join(' eller ');
    return ` · ${m[1]}×${h}, ${fps} billeder/s${mangler ? ` (kameraet kan ikke ${mangler})` : ''}${livestreamFaktiskTekst(fps, faktisk)}`;
}

// De billeder i sekundet, kameraet faktisk leverer (de seneste ca. 10 sekunder).
// Under 90 % af det bedte hakker billedet — typisk et kamera, der selv sænker
// billedhastigheden i svagt lys (nye Badminton TV-versioner slår det fra)
function livestreamFaktiskTekst(bedt, faktisk) {
    if (typeof faktisk !== 'number') return '';
    const tal = faktisk.toLocaleString('da-DK', { maximumFractionDigits: 1 });
    return faktisk < bedt * 0.9
        ? ` · <span class="tekst-advarsel">kameraet leverer kun ${tal} billeder/s — billedet hakker</span>`
        : ` · faktisk ${tal} billeder/s`;
}

// Kvaliteten i Mbit/s for opløsning og billeder — samme tabel som TV-PC'en
// (kiosk: stream, BITRATE). Vist i admin, så man kan se, hvad hallens net skal klare
function livestreamMbit(oploesning, billeder, kvalitet) {
    const normal = { 480: [1500, 2500], 720: [3500, 5000], 1080: [6000, 9000] }[oploesning] || [3500, 5000];
    const kbit = normal[billeder > 30 ? 1 : 0] * ({ lav: 0.6, normal: 1, hoej: 1.5 }[kvalitet] || 1);
    return Math.min(Math.round(kbit), 12000) / 1000;
}

const mbitTekst = (mbit) => mbit.toLocaleString('da-DK', { maximumFractionDigits: 1 });

const LS_VALG = {
    oploesning: [[480, '480p (854×480)'], [720, '720p (1280×720)'], [1080, '1080p (1920×1080)']],
    billeder: [[25, '25'], [30, '30'], [50, '50'], [60, '60']],
    kvalitet: [['lav', 'Lav'], ['normal', 'Normal'], ['hoej', 'Høj']],
    placering: [['top-venstre', 'Øverst til venstre'], ['top-hoejre', 'Øverst til højre'],
        ['bund-venstre', 'Nederst til venstre'], ['bund-hoejre', 'Nederst til højre']],
    stoerrelse: [['lille', 'Lille'], ['normal', 'Normal'], ['stor', 'Stor']],
    efterMin: Array.from({ length: 11 }, (_, n) => [n, n === 0 ? 'Stop med det samme' : `${n} min`])
};

function livestreamValg(felt, vaerdi) {
    return `<select class="admin-input admin-input--sm" data-felt="${felt}" onchange="livestreamIndstillingAendret()">
        ${LS_VALG[felt].map(([v, t]) => `<option value="${v}"${String(v) === String(vaerdi) ? ' selected' : ''}>${t}</option>`).join('')}
    </select>`;
}

// Fælles for alle baner: billede, overlay, tid efter kampen og klubbens logo
function livestreamIndstillingerHtml() {
    const i = _livestream.indstillinger;
    const navn = (felt, v) => (LS_VALG[felt].find(([x]) => String(x) === String(v)) || [, ''])[1];
    const resume = [`${i.oploesning}p`, `${i.billeder} billeder/s`, `${navn('kvalitet', i.kvalitet).toLowerCase()} kvalitet`,
        `scoreboard ${navn('placering', i.placering).toLowerCase()}`].join(' · ');
    return `
        <details class="ls-faelles" data-husk="faelles">
            <summary><span class="ls-overskrift">Billede, scoreboard og logo</span>
                <span class="tekst-mindre tekst-daempet">${escapeHtml(resume)}</span>
                <span class="maerke maerke--afventer ls-ugemt" hidden>Ikke gemt</span></summary>
            <div class="ls-faelles-felter">
                <label><span class="felt-etiket">Opløsning</span>${livestreamValg('oploesning', i.oploesning)}</label>
                <label><span class="felt-etiket">Billeder i sekundet</span>${livestreamValg('billeder', i.billeder)}</label>
                <label><span class="felt-etiket">Kvalitet</span>${livestreamValg('kvalitet', i.kvalitet)}</label>
                <label><span class="felt-etiket">Scoreboard: placering</span>${livestreamValg('placering', i.placering)}</label>
                <label><span class="felt-etiket">Scoreboard: størrelse</span>${livestreamValg('stoerrelse', i.stoerrelse)}</label>
                <label><span class="felt-etiket">Efter kampen</span>${livestreamValg('efterMin', i.efterMin)}</label>
            </div>
            <p class="tekst-mindre tekst-daempet ls-hjaelp" id="lsFaellesHjaelp">${livestreamFaellesHjaelp(i)}</p>
            ${livestreamKlubLogoHtml()}
            <div class="ls-faelles-gem">
                <button class="btn-primary btn-sm" onclick="gemLivestreamIndstillinger()">Gem fælles indstillinger</button>
                <span class="ls-besked tekst-mindre" id="lsFaellesBesked" hidden></span>
            </div>
        </details>`;
}

// ---- YouTube-kanalen (kun når serveren har YouTube-API'et) ----

// Kanalen er forbundet og virker: nøgler og udsendelser kommer fra YouTube
const livestreamYoutubeVirker = () => !!(_livestream?.youtube?.forbundet && !_livestream.youtube.fejl);

const LS_SYNLIGHED = [['public', 'Alle (offentlig)'], ['unlisted', 'Kun med linket (ikke opført)'], ['private', 'Kun kanalen (privat)']];

function livestreamYoutubeHtml() {
    const y = _livestream.youtube;
    if (!y) return '';
    const besked = '<span class="ls-besked tekst-mindre" id="lsYoutubeBesked" hidden></span>';
    if (!y.forbundet) {
        return `
        <details class="ls-faelles ls-youtube" data-husk="youtube" open>
            <summary><span class="ls-overskrift">YouTube-kanal</span>
                <span class="maerke maerke--neutral">Ikke forbundet</span></summary>
            <p class="tekst-mindre ls-hjaelp">Forbind klubbens YouTube-kanal, så opretter Badmintonapp selv en ny udsendelse, hver gang en bane
                begynder at sende — ingen skal ind i YouTube Studio først. Stream-nøglerne til banerne oprettes også af sig selv.</p>
            <div class="ls-faelles-gem">
                <button class="btn-primary btn-sm" onclick="forbindLivestreamYoutube()">Forbind YouTube-kanal</button>
                <span class="tekst-mindre tekst-daempet">Log ind med den Google-konto, der ejer kanalen. Kanalen skal have livestreaming slået til.</span>
            </div>
            <p class="tekst-mindre tekst-daempet ls-hjaelp">Ved at forbinde kanalen accepterer klubben
                <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTubes servicevilkår</a>
                (se også <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Googles privatlivspolitik</a>).
                Hvad Badmintonapp bruger adgangen til, står i
                <a href="https://badmintonapp.dk/privatliv.html" target="_blank" rel="noopener">privatlivspolitikken</a>.</p>
            ${besked}
        </details>`;
    }
    const i = _livestream.indstillinger;
    const synlighed = (LS_SYNLIGHED.find(([v]) => v === i.ytSynlighed) || [, ''])[1];
    const status = y.fejl
        ? `<span class="maerke maerke--fare">Virker ikke</span>`
        : `<span class="maerke maerke--vundet">✓ Forbundet</span> <strong>${escapeHtml(y.kanal || 'YouTube-kanal')}</strong>
           <span class="tekst-mindre tekst-daempet">· ${escapeHtml(synlighed.toLowerCase())}${i.ytBoern ? ' · lavet til børn' : ''}</span>`;
    // En fejl skal ses: afsnittet står åbent, til kanalen virker igen
    return `
        <details class="ls-faelles ls-youtube" data-husk="youtube"${y.fejl ? ' open' : ''}>
            <summary><span class="ls-overskrift">YouTube-kanal</span> ${status}</summary>
            <div class="ls-youtube-raekke">${y.fejl
                ? `<span class="tekst-mindre">${escapeHtml(y.fejl)}</span>
                   <button class="btn-primary btn-sm" onclick="forbindLivestreamYoutube()">Forbind igen</button>`
                : ''}
                <button class="btn-danger btn-sm" onclick="fjernLivestreamYoutube()">Fjern forbindelsen</button></div>
            <div class="ls-faelles-felter">
                <label><span class="felt-etiket">Hvem kan se udsendelserne</span>
                    <select class="admin-input admin-input--sm" id="lsYtSynlighed" onchange="gemLivestreamYoutube()">
                        ${LS_SYNLIGHED.map(([v, t]) => `<option value="${v}"${i.ytSynlighed === v ? ' selected' : ''}>${t}</option>`).join('')}
                    </select></label>
                <label class="ls-flueben"><input type="checkbox" id="lsYtBoern"${i.ytBoern ? ' checked' : ''} onchange="gemLivestreamYoutube()"> Lavet til børn</label>
            </div>
            <p class="tekst-mindre tekst-daempet ls-hjaelp">En ny udsendelse oprettes, hver gang en bane begynder at sende — én pr. holdkamp,
                pr. kamp startet på tabletten og pr. "Send hele dagen". Den går live af sig selv og afsluttes, når banen holder op; videoen
                bliver liggende på kanalen. YouTube kræver, at udsendelser for børn markeres "Lavet til børn" — så er chat og kommentarer
                slået fra. Ændringer gælder de næste udsendelser.</p>
            <p class="tekst-mindre ls-hjaelp">Udsendelser bliver automatisk "kun med linket" efter 60 dage.</p>
            <p class="tekst-mindre ls-hjaelp">Klubbens live-side viser de baner, der sender, med videoen og stillingen — link til den fra
                klubbens hjemmeside: <a href="/live" target="_blank" rel="noopener">${escapeHtml(location.host)}/live</a>
                ${i.ytSynlighed === 'private' ? '<span class="tekst-daempet">(private udsendelser vises ikke på siden)</span>' : ''}</p>
            ${besked}
        </details>`;
}

// Ved banen: nøglen fra YouTube, udsendelsen lige nu og en fejl hos YouTube
function livestreamYtBaneHtml(b) {
    if (!livestreamYoutubeVirker() || !b.yt) return '';
    const dele = [b.yt.noegle
        ? '<span class="maerke maerke--vundet">✓ Nøgle fra YouTube</span>'
        : '<span class="tekst-mindre tekst-daempet">Nøglen oprettes på YouTube, første gang banen sender</span>'];
    if (b.yt.udsendelse) {
        dele.push(`<a class="btn-secondary btn-sm" href="https://www.youtube.com/watch?v=${encodeURIComponent(b.yt.udsendelse)}" target="_blank" rel="noopener">Se udsendelsen på YouTube</a>`);
        // Udsendelsen står åben, men PC'en er tavs: YouTube lukker den ikke selv
        // (et kort udfald bliver i samme video) — serveren lukker efter 10 minutter
        if (b.yt.afsluttesOmSek != null) {
            const tavs = b.yt.pcTavsSek == null ? 'PC\'en har ikke meldt sig siden serveren startede'
                : `PC'en har ikke meldt sig i ${Math.max(1, Math.round(b.yt.pcTavsSek / 60))} min`;
            const om = b.yt.afsluttesOmSek <= 30 ? 'om lidt' : `om ${Math.max(1, Math.round(b.yt.afsluttesOmSek / 60))} min`;
            dele.push(`<span class="maerke maerke--afventer">PC'en tavs</span> <span class="tekst-mindre">${tavs} — udsendelsen afsluttes ${om}, hvis den ikke kommer tilbage (et kort udfald bliver i samme video)</span>`);
        }
    }
    if (b.yt.fejl) dele.push(`<span class="maerke maerke--fare">YouTube</span> <span class="tekst-mindre">${escapeHtml(b.yt.fejl)} — prøver igen om lidt</span>`);
    return dele.join(' ');
}

function livestreamYoutubeBesked(tekst, fejl = false) {
    const el = document.getElementById('lsYoutubeBesked');
    if (!el) return;
    el.hidden = !tekst;
    el.textContent = tekst || '';
    el.classList.toggle('ls-besked--fejl', fejl);
}

async function forbindLivestreamYoutube() {
    try {
        const { url } = await api.connectLivestreamYoutube();
        window.location.href = url;
    } catch (e) {
        livestreamYoutubeBesked(e.message, true);
    }
}

async function fjernLivestreamYoutube() {
    if (!await BadmintonUtils.confirmDialog('Fjern YouTube-kanalen',
        'Fjern forbindelsen til YouTube-kanalen? Udsendelser, der kører nu, afsluttes, og banerne bruger igen deres egen stream-nøgle (hvis der er indtastet en).',
        { danger: true, okText: 'Fjern forbindelsen' })) return;
    try {
        await api.disconnectLivestreamYoutube();
    } catch (e) {
        livestreamYoutubeBesked(e.message, true);
        return;
    }
    await loadLivestream();
    livestreamYoutubeBesked('Forbindelsen er fjernet');
}

async function gemLivestreamYoutube() {
    const data = {
        ytSynlighed: document.getElementById('lsYtSynlighed').value,
        ytBoern: document.getElementById('lsYtBoern').checked
    };
    try {
        await api.saveLivestreamSettings(data);
    } catch (e) {
        livestreamYoutubeBesked(e.message, true);
        return;
    }
    Object.assign(_livestream.indstillinger, data);
    renderLivestream();   // afsnittets overskrift viser synligheden
    livestreamYoutubeBesked('Gemt — gælder de næste udsendelser');
    setTimeout(() => livestreamYoutubeBesked(''), 4000);
}

// Klubbens logo: fra logo-databasen (klubnavnet) som standard — et uploadet vinder
function livestreamKlubLogoHtml() {
    const k = _livestream.klubLogo || {};
    const db = k.database;
    const vist = k.upload || (db && db.url);
    const kilde = k.upload
        ? `Eget logo${db ? ` — i stedet for "${escapeHtml(db.navn)}" fra logo-databasen` : ''}`
        : db ? `Fra logo-databasen: ${escapeHtml(db.navn)}`
        : `Intet logo i logo-databasen${k.klubnavn ? ` for ${escapeHtml(k.klubnavn)}` : ''} — upload klubbens eget`;
    return `
        <div class="ls-logo">
            <span class="felt-etiket">Klubbens logo i streamen</span>
            <div class="ls-logo-raekke">
                ${vist ? `<img class="ls-logo-billede" src="${escapeHtml(vist)}" alt="Klubbens logo">` : ''}
                <span class="tekst-mindre">${kilde}</span>
                <label class="btn-secondary btn-sm ls-logo-vaelg">${k.upload ? 'Skift logo' : 'Upload et andet logo'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" hidden onchange="uploadLivestreamLogo(this)"></label>
                ${k.upload ? `<button class="btn-danger btn-sm" onclick="fjernLivestreamLogo()">${db ? 'Brug logo-databasens igen' : 'Fjern'}</button>` : ''}
            </div>
            <span class="tekst-mindre tekst-daempet">Vises i hjørnet på alle baner — under banens kamera kan "Logo i hjørnet" sættes til banens sponsor eller intet logo. Et eget logo: PNG med gennemsigtig baggrund ser bedst ud.
                Spillernes klublogoer står ud for navnene i scoreboardet, som på TV'et.</span>
        </div>`;
}

function livestreamFaellesHjaelp(i) {
    const baner = (_livestream?.baner || []).filter(b => b.enabled && b.bane <= _livestreamBaner).length || 1;
    const mbit = livestreamMbit(Number(i.oploesning), Number(i.billeder), i.kvalitet);
    return `Ca. ${mbitTekst(mbit)} Mbit/s upload pr. bane${baner > 1 ? ` — ${baner} baner på én gang kræver ca. ${mbitTekst(mbit * baner)} Mbit/s` : ''}.
        Kan kameraet ikke det valgte, sender det det bedste, det kan — statussen ved banen viser, hvad der faktisk sendes.
        Kræver den nye Badminton TV-version på TV-PC'en (kommer med den automatiske opdatering) — ældre sender 720p med 30 billeder/s.`;
}

function livestreamFaellesData() {
    const data = {};
    document.querySelectorAll('.ls-faelles select[data-felt]').forEach(s => { data[s.dataset.felt] = s.value; });
    return data;
}

function livestreamIndstillingAendret() {
    const el = document.getElementById('lsFaellesHjaelp');
    if (el) el.innerHTML = livestreamFaellesHjaelp(livestreamFaellesData());
}

function livestreamFaellesBesked(tekst, fejl = false) {
    const el = document.getElementById('lsFaellesBesked');
    if (!el) return;
    el.hidden = !tekst;
    el.textContent = tekst || '';
    el.classList.toggle('ls-besked--fejl', fejl);
}

async function gemLivestreamIndstillinger() {
    const data = livestreamFaellesData();
    data.efterMin = Number(data.efterMin);
    try {
        await api.saveLivestreamSettings(data);
    } catch (e) {
        livestreamFaellesBesked(e.message, true);
        return;
    }
    await loadLivestream('faelles');
    livestreamFaellesBesked('Gemt — TV-PC\'er, der sender nu, genstarter streamen med de nye indstillinger');
    setTimeout(() => livestreamFaellesBesked(''), 5000);
}

async function uploadLivestreamLogo(input) {
    const fil = input.files && input.files[0];
    if (!fil) return;
    try {
        await api.uploadLivestreamLogo(fil);
    } catch (e) {
        livestreamFaellesBesked(e.message, true);
        return;
    }
    await loadLivestream();
    livestreamFaellesBesked('Logoet er gemt');
    setTimeout(() => livestreamFaellesBesked(''), 3000);
}

async function fjernLivestreamLogo() {
    const db = _livestream.klubLogo && _livestream.klubLogo.database;
    if (!await BadmintonUtils.confirmDialog(db ? 'Brug logo-databasens logo' : 'Fjern logoet',
        db ? `Fjern det uploadede logo og brug "${db.navn}" fra logo-databasen igen?` : 'Fjern klubbens logo fra streamen?',
        { danger: !db, okText: db ? 'Brug logo-databasens' : 'Fjern' })) return;
    try {
        await api.deleteLivestreamLogo();
    } catch (e) {
        livestreamFaellesBesked(e.message, true);
        return;
    }
    await loadLivestream();
}

// Lyden fra kameraets mikrofon: musik i hallen kan give problemer med ophavsretten
function livestreamLydAendret(input) {
    const advarsel = input.closest('.ls-bane').querySelector('.ls-lyd-advarsel');
    if (advarsel) advarsel.hidden = !input.checked;
}

// Holdkampen bag banen: holdkampe sendes af sig selv, så her står hvorfor banen
// sendes (eller ikke gør), og den kan stoppes for resten af dagen. Før kunne en
// holdkamp kun stoppes ved at slå livestream fra for banen.
function livestreamHoldkampHtml(b) {
    const h = b.holdkamp;
    if (!h) return '';
    const hold = escapeHtml(h.hold);
    const varighed = (min) => (min >= 60 ? `${Math.floor(min / 60)} t ${min % 60} min` : `${min} min`);
    // En delkamp, der har stået længe som i gang (walkover ikke tastet, skade),
    // er oftest forklaringen — sig hvilken
    const d = h.delkamp;
    const delkamp = d && d.min !== null && d.min >= 45
        ? ` · ${escapeHtml(d.navne)}${d.bane ? ` på bane ${d.bane}` : ''} har stået som i gang i ${varighed(d.min)}`
        : '';
    // Ungdomsholdkamp (migration 054): sendes aldrig af sig selv — "Stop for i
    // dag" giver ingen mening, men den kan startes på tabletten eller hele dagen
    if (h.ungdom) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--neutral">Ungdom</span>
            <span class="tekst-mindre tekst-daempet">Holdkampen ${hold} er en ungdomsholdkamp og sendes ikke af sig selv
            (Badminton Danmark og DIF anbefaler ikke livestream af spillere under 18). En kamp kan stadig startes på tabletten</span></div>`;
    }
    if (h.stoppet) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--neutral">Stoppet for i dag</span>
            <span class="tekst-mindre tekst-daempet">Holdkampen ${hold} sendes ikke af sig selv før i morgen</span>
            <button class="btn-secondary btn-sm" onclick="stopLivestreamHoldkamp(${b.bane}, false)">Send holdkampen igen</button></div>`;
    }
    // Tablettens "Stop for denne kamp" (migration 055): kun delkampen på banen
    if (h.sprunget) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--neutral">Kampen stoppet</span>
            <span class="tekst-mindre tekst-daempet">Delkampen på banen i ${hold} er stoppet på tabletten. Den næste delkamp sendes igen af sig selv</span>
            <button class="btn-danger btn-sm" onclick="stopLivestreamHoldkamp(${b.bane}, true)">Stop for i dag</button></div>`;
    }
    if (h.sendes) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--igang">Holdkamp</span>
            <span class="tekst-mindre tekst-daempet">${hold} sendes af sig selv, så længe den spilles${delkamp}</span>
            <button class="btn-danger btn-sm" onclick="stopLivestreamHoldkamp(${b.bane}, true)">Stop for i dag</button></div>`;
    }
    const hvorfor = h.forladt === 'ny-dag' ? 'den er fra en tidligere dag'
        : h.forladt === 'stille' ? 'ingen har talt på den i 30 minutter'
        : 'den venter på en delkamp';
    return `<div class="ls-holdkamp"><span class="tekst-mindre tekst-daempet">Holdkampen ${hold} sendes ikke af sig selv: ${hvorfor}${delkamp}</span></div>`;
}

// "Send hele dagen" (en turnering), eller hvad tabletten har startet
function livestreamStartHtml(b) {
    if (!b.enabled || !(b.noegle || livestreamYoutubeVirker())) return '';
    const kl = (iso) => new Date(iso).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const stop = `<button class="btn-danger btn-sm" onclick="stopLivestreamBane(${b.bane})">Stop</button>`;
    if (b.start === 'hele-dagen') {
        // Hele dagen sender alt på banen — holdkampens egen linje ville kun forvirre
        return `<span class="maerke maerke--igang">Sendes hele dagen</span>
            <span class="tekst-mindre tekst-daempet">også mellem kampene, til kl. ${kl(b.til)}</span>${stop}`;
    }
    const holdkamp = livestreamHoldkampHtml(b);
    if (b.start === 'valgt') return `${holdkamp}<span class="tekst-mindre tekst-daempet">Startet på tabletten — kampen på banen sendes</span>${stop}`;
    if (b.start === 'klar') return `${holdkamp}<span class="tekst-mindre tekst-daempet">Startet på tabletten — den næste kamp sendes, hvis den starter inden kl. ${kl(b.til)}</span>${stop}`;
    return `${holdkamp}<button class="btn-secondary btn-sm" onclick="startLivestreamHeleDagen(${b.bane})">Send hele dagen</button>
        <span class="tekst-mindre tekst-daempet">fx til en turnering: alt på banen, også mellem kampene, til TV-PC'en slukker kl. 23:59</span>`;
}

// "Stop for i dag" (stop = true) eller "Send holdkampen igen"
async function stopLivestreamHoldkamp(bane, stop) {
    const b = _livestream && _livestream.baner.find(x => x.bane === bane);
    const hold = b && b.holdkamp ? b.holdkamp.hold : '';
    if (stop && !await BadmintonUtils.confirmDialog('Stop udsendelsen for i dag',
        `Stop udsendelsen af ${hold ? `holdkampen ${hold}` : 'holdkampen'} på bane ${bane}? Den sendes ikke af sig selv igen før i morgen. ` +
        'Er en delkamp i gang, slettes det, der er sendt af den, på YouTube.',
        { danger: true, okText: 'Stop for i dag' })) return;
    try {
        await api.request(`/livestream/baner/${bane}/holdkamp-stop`, { method: stop ? 'POST' : 'DELETE' });
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
}

async function startLivestreamHeleDagen(bane) {
    try {
        await api.request(`/livestream/baner/${bane}/hele-dagen`, { method: 'POST' });
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
}

async function stopLivestreamBane(bane) {
    if (!await BadmintonUtils.confirmDialog('Stop udsendelsen',
        `Stop udsendelsen fra bane ${bane}? Seerne på YouTube ser den slutte med det samme. ` +
        'En kamp startet på tabletten, som ikke er afgjort, slettes på YouTube.',
        { danger: true, okText: 'Stop' })) return;
    try {
        await api.request(`/livestream/baner/${bane}/hele-dagen`, { method: 'DELETE' });
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
}

function renderLivestream(gemt = null) {
    const boks = document.getElementById('livestreamBox');
    if (!boks || !_livestream) return;
    const baner = _livestream.baner.filter(b => b.bane <= _livestreamBaner);
    const medKamera = baner.filter(b => !livestreamBaneTom(b));
    const tomme = baner.filter(livestreamBaneTom);
    const til = medKamera.filter(b => b.enabled).length;
    // Foldede afsnit står, som admin efterlod dem, når siden tegnes igen efter "Gem"
    const aabne = lsAabneAfsnit(boks);
    // … og det, der er ændret uden at blive gemt, står der stadig bagefter
    const ugemte = lsUgemteAendringer(boks, gemt === null ? null : String(gemt));
    const yt = livestreamYoutubeVirker();

    const efter = _livestream.indstillinger.efterMin;
    // Rækkefølgen efter brug: banerne (kampdagen) øverst, det fælles (sættes én gang) nederst
    boks.innerHTML = `
        <details class="ls-intro" data-husk="intro">
            <summary class="tekst-mindre tekst-daempet">Et kamera ved TV-PC'en sender banen til YouTube. Sådan virker det</summary>
            <p class="tekst-mindre tekst-daempet ls-hjaelp">
            Kameraet er et USB-kamera i TV-PC'en eller et netværkskamera (AXIS) på hallens net. Holdkampe sendes af sig selv — uden afbrydelser, fra første delkamp
            sættes på banen, til ${efter ? `${efter} ${efter === 1 ? 'minut' : 'minutter'} efter` : 'lige når'} den sidste delkamp er afgjort.
            Andre kampe startes på tabletten (Indstillinger → Start livestream) — én kamp ad gangen — eller her med "Send hele dagen".
            Badmintonplanner-kampe sendes ikke. ${yt
                ? 'Udsendelserne og stream-nøglerne oprettes af sig selv på klubbens YouTube-kanal.'
                : 'Stream-nøglen finder du i YouTube Studio → Gå live → Stream. Én nøgle pr. bane.'}
            </p>
        </details>
        <div class="ls-afsnit-top">
            <h3 class="ls-afsnit">Baner</h3>
            <span class="tekst-mindre tekst-daempet">${medKamera.length
                ? `${til} af ${medKamera.length} ${medKamera.length === 1 ? 'bane' : 'baner'} med kamera slået til`
                : 'Ingen baner har et kamera endnu — vælg TV-PC\'en ved banen herunder'}</span>
        </div>
        ${medKamera.length ? `<div class="ls-baner">${medKamera.map(livestreamBaneHtml).join('')}</div>` : ''}
        ${tomme.length ? `
        <div class="ls-tomme">
            <span class="felt-etiket">${medKamera.length ? 'Uden kamera' : 'Vælg TV-PC'}</span>
            <div class="ls-tomme-liste">${tomme.map(livestreamBaneHtml).join('')}</div>
        </div>` : ''}
        <h3 class="ls-afsnit">Fælles for alle baner</h3>
        ${livestreamYoutubeHtml()}
        ${livestreamIndstillingerHtml()}`;
    lsGenskabAabne(boks, aabne);
    lsGenskabAendringer(boks, ugemte);
    lsMarkerUgemte();
    boks.oninput = boks.onchange = lsMarkerUgemte;
}

// Foldede afsnit (details[data-husk]): åben/lukket som admin efterlod dem —
// også de lukkede, så et afsnit, der står åbent som standard, kan lukkes
function lsAabneAfsnit(rod) {
    return new Map([...rod.querySelectorAll('details[data-husk]')].map(d => [d.dataset.husk, d.open]));
}

function lsGenskabAabne(rod, aabne) {
    rod.querySelectorAll('details[data-husk]').forEach(d => {
        if (aabne.has(d.dataset.husk)) d.open = aabne.get(d.dataset.husk);
    });
}

function livestreamKameraValg(bane) {
    const valgt = _livestream.kameraer.find(k => k.bane === bane);
    return `<select class="admin-input admin-input--sm" aria-label="Kamera til bane ${bane}" onchange="saetLivestreamKamera(${bane}, this.value)">
        <option value="">Intet kamera</option>
        ${_livestream.kameraer.map(k => `<option value="${k.tokenId}"${valgt && valgt.tokenId === k.tokenId ? ' selected' : ''}>${escapeHtml(k.navn)}${k.bane && k.bane !== bane ? ` (bane ${k.bane})` : ''}</option>`).join('')}
    </select>`;
}

// Hvilket af TV-PC'ens kameraer der sender. Nogle webcams (Windows Hello, fx
// Lenovo 500 FHD) er to kameraer med samme navn: billedet og et infrarødt.
// PC'en vælger selv billedet (prøvebillede i farver); valget her er kun, hvis
// den en dag tager fejl. Det står i statuslinjen, hvor kameraets navn står:
// navnet er selv et lille valg, når PC'en har meldt sine kameraer (eller et er
// valgt) — ellers ren tekst (navn: kameraets navn som HTML, med værktøjstip)
function livestreamPcKameraValg(pc, navn) {
    const s = pc.status || {};
    const liste = s.kameraer || [];
    // Med et netværkskamera bruges USB-kameraerne ikke — intet valg
    if (pc.net || (!liste.length && !pc.enhed)) return navn;
    const tekst = (k) => [k.navn, k.node && `${k.node}${k.interface ? ` · interface ${k.interface}` : ''}`,
        k.format && k.format.replace('x', '×'),
        k.billede === 'graa' ? 'gråt billede (infrarødt)' : k.billede === 'farve' ? 'billede i farver'
            : k.billede === 'moerk' ? 'for mørkt til prøvebillede' : '']
        .filter(Boolean).join(' · ');
    const kendt = liste.some(k => k.id === pc.enhed);
    // Det automatiske valg viser det kamera, PC'en selv har valgt
    const auto = s.kamera ? `${s.kamera} · automatisk` : 'Automatisk (anbefalet)';
    return `<select class="admin-input admin-input--sm ls-kamera-valg" aria-label="Kamera på PC'en til bane ${pc.bane}"${s.kameraFormater ? ` title="Kameraet kan: ${escapeHtml(s.kameraFormater)}"` : ''} onchange="saetLivestreamPcKamera(${pc.bane}, ${Number(pc.tokenId)}, this.value)">
            <option value="">${escapeHtml(auto)}</option>
            ${liste.map(k => `<option value="${escapeHtml(k.id)}"${k.id === pc.enhed ? ' selected' : ''}>${escapeHtml(tekst(k))}</option>`).join('')}
            ${pc.enhed && !kendt ? `<option value="${escapeHtml(pc.enhed)}" selected>${escapeHtml(pc.enhed)} (ikke fundet på PC'en)</option>` : ''}
        </select>`;
}

async function saetLivestreamPcKamera(bane, tokenId, enhed) {
    try {
        await api.setLivestreamPcKamera(tokenId, enhed || null);
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
    livestreamBesked(bane, enhed ? 'Kameraet er valgt — PC\'en skifter inden for få sekunder' : 'PC\'en vælger selv kameraet igen');
    setTimeout(() => livestreamBesked(bane, ''), 5000);
}

// En bane uden kamera har intet at indstille — den står som én linje under
// "Uden kamera", til der vælges en TV-PC. Også når den var slået til eller har
// en egen nøgle: før blev kortet stående åbent, når kameraet blev fjernet igen
// (slået til og nøglen beholdes — vælges kameraet igen, er banen som før)
function livestreamBaneTom(b) {
    return !_livestream.kameraer.some(k => k.bane === b.bane);
}

// Ét kort pr. bane med kamera: top (navn + status + udsendelsen), tre rækker —
// Kamera, Billede, YouTube — og en bund med "slået til" og "Gem". Kanten farves
// efter tilstanden.
function livestreamBaneHtml(b) {
    if (livestreamBaneTom(b)) {
        return `
        <div class="ls-bane ls-bane--tom" data-bane="${b.bane}" data-tilstand="ingen">
            <strong class="ls-bane-navn">Bane ${b.bane}</strong>
            <span class="ls-tom-valg">${livestreamKameraValg(b.bane)}</span>
            <div class="ls-besked tekst-mindre" hidden></div>
        </div>`;
    }
    const pc = _livestream.kameraer.find(k => k.bane === b.bane);
    const mangler = livestreamMangler(b), laast = !!mangler && !b.enabled;
    const net = livestreamKildeNet(pc);
    return `
        <div class="ls-bane" data-bane="${b.bane}" data-tilstand="${livestreamTilstand(b.bane)}">
            <div class="ls-bane-top">
                <strong class="ls-bane-navn">Bane ${b.bane}</strong>
                <span class="ls-status" data-bane="${b.bane}">${livestreamStatusHtml(b.bane)}</span>
            </div>
            <div class="ls-start" data-bane="${b.bane}">${livestreamStartHtml(b)}</div>
            <div class="ls-raekker">
                <div class="ls-raekke">
                    <span class="ls-raekke-navn">Kamera</span>
                    <div class="ls-raekke-indhold">
                        <div class="ls-kamera-linje">
                            <label><span class="felt-etiket">TV-PC</span>${livestreamKameraValg(b.bane)}</label>
                            <label><span class="felt-etiket">Kameraet</span>
                                <select class="admin-input admin-input--sm ls-kilde" aria-label="USB- eller netværkskamera på bane ${b.bane}" onchange="livestreamKilde(${b.bane}, this.value)">
                                    <option value="usb"${net ? '' : ' selected'}>USB-kamera i PC'en</option>
                                    <option value="net"${net ? ' selected' : ''}>Netværkskamera (AXIS)</option>
                                </select></label>
                            <span class="ls-usb" data-bane="${b.bane}"${net ? ' hidden' : ''}>${livestreamUsbHtml(pc)}</span>
                        </div>
                        ${livestreamNetHtml(b.bane, net)}
                        <div class="ls-visning" data-bane="${b.bane}">${livestreamVisningHtml(b.bane)}</div>
                    </div>
                </div>
                <div class="ls-raekke">
                    <span class="ls-raekke-navn">Billede</span>
                    <details class="ls-kamera ls-raekke-indhold" data-husk="billede-${b.bane}">
                        <summary class="tekst-mindre">${livestreamKameraResume(b)}</summary>
                        <div class="ls-kamera-felter">
                            <label class="ls-flueben"><input type="checkbox" class="ls-overlay"${b.overlay ? ' checked' : ''}> Navne og stilling i billedet</label>
                            <label class="ls-flueben"><input type="checkbox" class="ls-vend"${b.vend ? ' checked' : ''}> Vend billedet 180°</label>
                            <label class="ls-flueben"><input type="checkbox" class="ls-spejl"${b.spejl ? ' checked' : ''}> Spejlvend</label>
                            <label class="ls-flueben"><input type="checkbox" class="ls-autofokus"${b.autofokus ? ' checked' : ''}> Autofokus</label>
                            <label class="ls-flueben"><input type="checkbox" class="ls-lyd"${b.lyd ? ' checked' : ''} onchange="livestreamLydAendret(this)"> Lyd fra kameraets mikrofon</label>
                            <label><span class="felt-etiket">Logo i hjørnet</span>
                                <select class="admin-input admin-input--sm ls-logo-valg">
                                    <option value="ingen"${b.logo === 'ingen' ? ' selected' : ''}>Intet logo</option>
                                    <option value="sponsor"${b.logo === 'sponsor' ? ' selected' : ''}>Banens sponsor</option>
                                    <option value="klub"${b.logo === 'klub' ? ' selected' : ''}>Klubbens logo${livestreamHarKlubLogo() ? '' : ' (klubben har intet logo)'}</option>
                                </select></label>
                        </div>
                        <div class="advarsel-boks tekst-mindre ls-lyd-advarsel"${b.lyd ? '' : ' hidden'}>
                            <strong>Pas på med musik i hallen.</strong> Spilles der musik (opvarmning, højttalere, en telefon), kan YouTube
                            slå lyden fra eller blokere streamen på grund af ophavsretten til musikken. Slå kun lyden til, når der ikke spilles musik.
                        </div>
                        <p class="tekst-mindre tekst-daempet ls-hjaelp">Autofokus er fra som standard: det "pumper", når spillerne løber, så fast fokus på lang afstand er
                            normalt skarpest. "Banens sponsor" er bane-bannerne fra Sponsorer — de skifter som på TV'et. Lyd virker kun med et USB-kamera.</p>
                    </details>
                </div>
                <div class="ls-raekke">
                    <span class="ls-raekke-navn">YouTube</span>
                    <div class="ls-raekke-indhold">${livestreamNoegleHtml(b)}</div>
                </div>
            </div>
            <div class="ls-bane-bund">
                <label class="ls-flueben ls-til-felt${laast ? ' ls-flueben--laast' : ''}"><input type="checkbox" class="ls-til"${b.enabled ? ' checked' : ''}${laast ? ' disabled' : ''}> Livestream slået til
                    <small class="ls-mangler"${laast ? '' : ' hidden'}>${escapeHtml(mangler)}</small></label>
                <span class="ls-besked tekst-mindre" hidden></span>
                <span class="raekke ls-gem"><span class="maerke maerke--afventer ls-ugemt" hidden>Ikke gemt</span>
                    <button class="btn-primary btn-sm" onclick="gemLivestream(${b.bane})">Gem bane ${b.bane}</button></span>
            </div>
        </div>`;
}

// YouTube-rækken: nøglen fra kanalen (og udsendelsen lige nu) — eller den
// indtastede nøgle. Med kanalen forbundet er en indtastet nøgle kun reserve og
// gemt væk under en fold
function livestreamNoegleHtml(b) {
    const yt = livestreamYoutubeVirker();
    const felt = `<input type="password" class="admin-input admin-input--sm ls-noegle" autocomplete="off" spellcheck="false"
                aria-label="Stream-nøgle til bane ${b.bane}" oninput="livestreamNoegleIndtastet(this)"
                placeholder="${b.noegle ? 'Indsæt for at skifte nøgle' : yt ? 'Kun hvis YouTube-kanalen ikke virker' : 'Indsæt nøglen fra YouTube Studio'}">`;
    const gemt = b.noegle
        ? `<span class="maerke maerke--vundet">✓ ${yt ? 'Egen nøgle gemt' : 'Nøgle gemt'}</span>
           <span class="tekst-mindre tekst-daempet">slutter på <code>${escapeHtml(b.noegle.replace(/^…/, ''))}</code>${yt ? ' — bruges, hvis YouTube-kanalen ikke virker' : ''}</span>
           <button class="btn-danger btn-sm" onclick="fjernLivestreamNoegle(${b.bane})">Fjern nøglen</button>`
        : yt ? '' : '<span class="maerke maerke--afventer">Ingen nøgle</span>';
    if (!yt) {
        return `<div class="ls-noegle-status">${gemt}</div>
            <label class="ls-noegle-felt"><span class="felt-etiket">Stream-nøgle</span>${felt}</label>`;
    }
    return `<div class="ls-noegle-status ls-yt" data-bane="${b.bane}">${livestreamYtBaneHtml(b)}</div>
        <details class="ls-reserve" data-husk="reserve-${b.bane}"${b.noegle ? ' open' : ''}>
            <summary class="tekst-mindre tekst-daempet">Egen stream-nøgle (reserve)</summary>
            ${gemt ? `<div class="ls-noegle-status">${gemt}</div>` : ''}
            <label class="ls-noegle-felt">${felt}</label>
        </details>`;
}

// PC'ens USB-kamera: valget, når PC'en har meldt sine kameraer — ellers navnet
function livestreamUsbHtml(pc) {
    const s = pc.status || {};
    if (!pc.net && ((s.kameraer || []).length || pc.enhed)) return livestreamPcKameraValg({ ...pc, net: null }, '');
    const tekst = !s.online ? 'PC\'en har ikke meldt sig'
        : s.kamera && !s.netKamera ? s.kamera
        : 'PC\'en finder intet USB-kamera';
    return `<span class="tekst-mindre tekst-daempet">${escapeHtml(tekst)}</span>`;
}

// Kameraet ved banen: USB-kameraet i PC'en eller et netværkskamera. Admin kan
// vælge netværkskamera, før det er gemt — valget huskes, til siden genindlæses
const _lsNetValgt = new Set();

function livestreamKildeNet(pc) {
    return !!(pc && (pc.net || _lsNetValgt.has(pc.bane)));
}

async function livestreamKilde(bane, valg) {
    const el = document.querySelector(`.ls-bane[data-bane="${bane}"]`);
    const pc = _livestream.kameraer.find(k => k.bane === bane);
    if (!el || !pc) return;
    // Tilbage til USB med et gemt netværkskamera: det slettes (efter et ja)
    if (valg === 'usb' && pc.net) {
        if (!await fjernNetKamera(bane, Number(pc.tokenId))) el.querySelector('.ls-kilde').value = 'net';
        return;
    }
    if (valg === 'net') _lsNetValgt.add(bane); else _lsNetValgt.delete(bane);
    el.querySelector('.ls-net').hidden = valg !== 'net';
    el.querySelector('.ls-usb').hidden = valg === 'net';
    if (valg === 'net') el.querySelector('.ls-net-vaert').focus();
}

// ── Netværkskamera (AXIS eller et andet RTSP-kamera) ved banens TV-PC ──
// (backend: PUT /api/livestream/kamera/:tokenId { net }, migration 060; PC'en:
// kiosk stream). Hører til TV-PC'en (adgangslinket), ikke banen — derfor sin egen
// "Gem". Koden vises aldrig igen, kun at der er en.
function livestreamNetHtml(bane, vis) {
    const pc = (_livestream?.kameraer || []).find(k => k.bane === bane);
    if (!pc) return '';
    const n = pc.net || { vaert: '', bruger: '', kode: false };
    const id = Number(pc.tokenId);
    return `
                <div class="ls-net"${vis ? '' : ' hidden'}>
                    <div class="ls-kamera-felter">
                        <label><span class="felt-etiket">IP-adresse</span>
                            <input type="text" class="admin-input admin-input--sm ls-net-vaert" value="${escapeHtml(n.vaert)}"
                                placeholder="fx 192.168.1.50" spellcheck="false" autocomplete="off"></label>
                        <label><span class="felt-etiket">Brugernavn</span>
                            <input type="text" class="admin-input admin-input--sm ls-net-bruger" value="${escapeHtml(n.bruger)}"
                                spellcheck="false" autocomplete="off"></label>
                        <label><span class="felt-etiket">Adgangskode</span>
                            <input type="password" class="admin-input admin-input--sm ls-net-kode" autocomplete="new-password"
                                placeholder="${n.kode ? 'Gemt — skriv for at skifte' : ''}"></label>
                        <button class="btn-secondary btn-sm" onclick="gemNetKamera(${Number(bane)}, ${id})">${pc.net ? 'Gem ændringen' : 'Gem netværkskameraet'}</button>
                    </div>
                    <div class="ls-net-fundet tekst-mindre" data-bane="${Number(bane)}">${livestreamNetFundetHtml(pc)}</div>
                    <p class="tekst-mindre tekst-daempet ls-hjaelp">Alle AXIS-kameraer: skriv kun kameraets IP-adresse — modellen er ligegyldig.
                        Andre mærker: skriv kameraets fulde RTSP-adresse (rtsp://…, se kameraets vejledning) og brugernavn/adgangskode i felterne.
                        Opret gerne en bruger med rollen "Viewer" på kameraet, så koden her kun kan se billedet.
                        Kameraet skal være på samme netværk som TV-PC'en (helst på kabel). Stil billedet op på kameraets egen side i en browser.</p>
                </div>`;
}

// Har klubben et logo til streamen (uploadet eller fra logo-databasen)?
function livestreamHarKlubLogo() {
    const k = _livestream?.klubLogo || {};
    return !!(k.upload || (k.database && k.database.url));
}

// Billedet på banen i én linje — overskriften på den foldede Billede-række
function livestreamKameraResume(b) {
    const logo = b.logo === 'sponsor' ? 'sponsor-logo' : b.logo === 'klub' && livestreamHarKlubLogo() ? 'klublogo' : 'intet logo';
    return [b.overlay ? 'Navne og stilling i billedet' : 'Uden navne og stilling', logo, b.vend && 'vendt 180°',
        b.spejl && 'spejlvendt', b.autofokus && 'autofokus', b.lyd && 'med lyd'].filter(Boolean).join(' · ');
}

// De AXIS-kameraer, TV-PC'en har fundet på sit netværk — et klik sætter IP-adressen ind
function livestreamNetFundetHtml(pc) {
    const fundet = (pc.status && pc.status.online && pc.status.netKameraer) || [];
    if (!fundet.length) return '';
    return `Fundet på netværket ved ${escapeHtml(pc.navn)}: ` + fundet.map(k =>
        `<button type="button" class="btn-secondary btn-sm" onclick="brugNetKamera(${Number(pc.bane)}, '${escapeHtml(k.vaert)}')"
            title="Sæt IP-adressen ind">${escapeHtml(k.navn)} · ${escapeHtml(k.vaert)}</button>`).join(' ');
}

function brugNetKamera(bane, vaert) {
    const el = document.querySelector(`.ls-bane[data-bane="${bane}"]`);
    if (!el || !/^\d{1,3}(\.\d{1,3}){3}$/.test(vaert)) return;
    el.querySelector('.ls-net-vaert').value = vaert;
    el.querySelector('.ls-net-bruger').focus();
}

async function gemNetKamera(bane, tokenId) {
    const el = document.querySelector(`.ls-bane[data-bane="${bane}"]`);
    if (!el) return;
    const kode = el.querySelector('.ls-net-kode').value;
    const net = { vaert: el.querySelector('.ls-net-vaert').value.trim(), bruger: el.querySelector('.ls-net-bruger').value.trim() };
    // Tom kode: behold den gemte (feltet er altid tomt, når siden tegnes)
    if (kode) net.kode = kode;
    // Intet brugernavn: heller ingen kode
    if (!net.bruger) net.kode = '';
    try {
        await api.setLivestreamNetKamera(tokenId, net);
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
    livestreamBesked(bane, 'Netværkskameraet er gemt — TV-PC\'en forbinder inden for få sekunder');
    setTimeout(() => livestreamBesked(bane, ''), 6000);
}

async function fjernNetKamera(bane, tokenId) {
    if (!await BadmintonUtils.confirmDialog('Brug USB-kameraet igen',
        `Fjern netværkskameraet fra TV-PC'en ved bane ${bane}? Adresse, brugernavn og adgangskode slettes, og PC'en bruger sit USB-kamera igen.`,
        { okText: 'Fjern netværkskameraet' })) return false;
    try {
        await api.setLivestreamNetKamera(tokenId, null);
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return false;
    }
    _lsNetValgt.delete(bane);
    await loadLivestream();
    livestreamBesked(bane, 'Netværkskameraet er fjernet — PC\'en bruger USB-kameraet igen');
    setTimeout(() => livestreamBesked(bane, ''), 5000);
    return true;
}

function livestreamBesked(bane, tekst, fejl = false) {
    const el = document.querySelector(`.ls-bane[data-bane="${bane}"] .ls-besked`);
    if (!el) return;
    el.hidden = !tekst;
    el.textContent = tekst || '';
    el.classList.toggle('ls-besked--fejl', fejl);
}

async function gemLivestream(bane, ekstra = {}) {
    const el = document.querySelector(`.ls-bane[data-bane="${bane}"]`);
    if (!el) return;
    const data = {
        enabled: el.querySelector('.ls-til').checked && !el.querySelector('.ls-til').disabled,
        overlay: el.querySelector('.ls-overlay').checked,
        streamKey: el.querySelector('.ls-noegle').value.trim(),
        vend: el.querySelector('.ls-vend').checked,
        spejl: el.querySelector('.ls-spejl').checked,
        autofokus: el.querySelector('.ls-autofokus').checked,
        lyd: el.querySelector('.ls-lyd').checked,
        logo: el.querySelector('.ls-logo-valg').value,
        ...ekstra
    };
    try {
        await api.saveLivestream(bane, data);
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream(bane);
    livestreamBesked(bane, 'Gemt');
    setTimeout(() => livestreamBesked(bane, ''), 3000);
}

// "Livestream slået til" kan først sættes, når banen kan sende: et kamera og en
// nøgle (indtastet eller fra YouTube-kanalen). Returnerer det, der mangler.
function livestreamMangler(b, nyNoegle = false) {
    const kamera = _livestream.kameraer.some(k => k.bane === b.bane);
    const noegle = !!b.noegle || nyNoegle || livestreamYoutubeVirker();
    if (!kamera && !noegle) return 'Mangler kamera og nøgle';
    if (!kamera) return 'Vælg kamera først';
    return noegle ? '' : 'Indsæt nøgle først';
}

// En ny nøgle betyder, at banen skal sendes — så man ikke glemmer fluebenet
function livestreamNoegleIndtastet(input) {
    const el = input.closest('.ls-bane');
    const b = _livestream.baner.find(x => x.bane === Number(el.dataset.bane));
    const ny = !!input.value.trim();
    const mangler = livestreamMangler(b, ny);
    const laast = !!mangler && !b.enabled;
    const til = el.querySelector('.ls-til');
    til.disabled = laast;
    el.querySelector('.ls-til-felt').classList.toggle('ls-flueben--laast', laast);
    const tekst = el.querySelector('.ls-mangler');
    tekst.textContent = mangler;
    tekst.hidden = !laast;
    if (ny && !laast) til.checked = true;
}

async function fjernLivestreamNoegle(bane) {
    // Med YouTube-kanalen forbundet sendes banen stadig — med nøglen derfra
    if (livestreamYoutubeVirker()) {
        if (!await BadmintonUtils.confirmDialog('Fjern reserve-nøglen',
            `Fjern den indtastede reserve-nøgle for bane ${bane}? Banen sender stadig med nøglen fra YouTube-kanalen.`,
            { okText: 'Fjern nøglen' })) return;
        gemLivestream(bane, { fjernNoegle: true, streamKey: '' });
        return;
    }
    if (!await BadmintonUtils.confirmDialog('Fjern stream-nøglen',
        `Fjern stream-nøglen for bane ${bane}? Banen sendes ikke, før en ny nøgle er indtastet.`,
        { danger: true, okText: 'Fjern nøglen' })) return;
    gemLivestream(bane, { fjernNoegle: true, enabled: false, streamKey: '' });
}

async function saetLivestreamKamera(bane, tokenId) {
    // Får banen sit første kamera og har den en nøgle, slås den til af sig selv
    const b = _livestream.baner.find(x => x.bane === bane);
    const foersteKamera = tokenId && b && !b.enabled && !_livestream.kameraer.some(k => k.bane === bane);
    try {
        if (tokenId) {
            await api.setLivestreamCamera(Number(tokenId), bane);
        } else {
            const nu = _livestream.kameraer.find(k => k.bane === bane);
            if (nu) await api.setLivestreamCamera(nu.tokenId, null);
        }
    } catch (e) {
        livestreamBesked(bane, e.message, true);
        return;
    }
    await loadLivestream();
    if (foersteKamera && !livestreamMangler(_livestream.baner.find(x => x.bane === bane) || b)) {
        await gemLivestream(bane, { enabled: true });
        livestreamBesked(bane, 'Kameraet er valgt, og livestream er slået til for banen');
        setTimeout(() => livestreamBesked(bane, ''), 5000);
    }
}

// ── Skærmenes hændelseslog (30 dage, gemt på serveren) ──
let _skaermLog = [];
let _skaermLogFilter = '';

const skaermNoegle = (h) => h.navn || h.klient_id || h.klientId;

function skaermHaendelseTekst(h) {
    const v = skaermVarighed(h.sek || 0);
    switch (h.type) {
        case 'frys': return `Browseren stod stille i ${v}`;
        case 'net': return `Ingen forbindelse til serveren i ${v}`;
        case 'genstart': return `Væk i ${v} og startet forfra — genstartet, eller den frøs`;
        case 'vaek': return `Ingen livstegn i ${v} — kom tilbage af sig selv`;
        // TV-PC'ens egen rapport — teksten kommer fra PC'en (kiosk: rapport)
        case 'pc-brat': return h.tekst || "PC'en stoppede brat — frøs, eller mistede strømmen";
        case 'pc-panik': return h.tekst || "Kernenedbrud — PC'en genstartede af sig selv";
        case 'pc-knap': return h.tekst || 'Slukket på tænd/sluk-knappen';
        case 'pc-genstart': return h.tekst || "PC'en blev genstartet";
        case 'net-wifi': return h.tekst || 'WiFi-forbindelsen var væk og kom igen';
        case 'net-server': return h.tekst || 'Ingen forbindelse til serveren, men hallens netværk virkede';
        case 'net-ipv6': return h.tekst || 'Serveren kunne kun nås over IPv4 — hallens IPv6 driller';
        case 'net-genstart': return h.tekst || "Ingen WiFi-forbindelse — PC'en blev genstartet";
        case 'net-kort': return h.tekst || "WiFi-kortet svarer ikke — træk strømstikket ud i 1 minut";
        // Den automatiske opdatering (nr. 99)
        case 'opd-fejl': return h.tekst || 'Den automatiske opdatering fejlede';
        case 'opd-tilbage': return h.tekst || "En ny version startede ikke rigtigt — PC'en kører den forrige igen";
        case 'browser-genstart': return 'Browseren frøs og blev genstartet af browser-vagten'
            + (h.tekst ? ` (${h.tekst})` : '');
        default: return h.tekst || h.type;
    }
}

// Loguddrag fra TV-PC'ens rapporter: hentet én gang, og åbne forbliver åbne,
// når loggen tegnes igen (hvert minut)
const _haendelseLogs = new Map();
const _aabneLogs = new Set();

async function visHaendelseLog(id) {
    if (_aabneLogs.has(id)) {
        _aabneLogs.delete(id);
    } else {
        if (!_haendelseLogs.has(id)) {
            try { _haendelseLogs.set(id, await api.getScreenEventLog(id)); }
            catch (e) { _haendelseLogs.set(id, `Loggen kunne ikke hentes: ${e.message}`); }
        }
        _aabneLogs.add(id);
    }
    renderSkaermLog();
}

function haendelseLogHtml(h) {
    if (!h.har_log) return '';
    const aaben = _aabneLogs.has(h.id);
    return ` <a href="#" onclick="visHaendelseLog(${Number(h.id)});return false;" class="haendelse-log-link">${aaben ? 'Skjul log' : 'Vis log'}</a>`
        + (aaben ? `<pre class="haendelse-log">${escapeHtml(_haendelseLogs.get(h.id) || '')}</pre>` : '');
}

async function loadSkaermLog() {
    try { _skaermLog = await api.getScreenEvents(30); } catch { return; } // bonus — lad loggen stå
    renderSkaermLog();
}

function visSkaermLog(noegle) {
    _skaermLogFilter = noegle || '';
    renderSkaermLog();
    const boks = document.querySelector('#skaermLogBox details');
    if (boks) { boks.open = true; boks.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

function renderSkaermLog() {
    const boks = document.getElementById('skaermLogBox');
    if (!boks) return;
    const doegn = Date.now() - 24 * 3600 * 1000;
    const senesteDoegn = _skaermLog.filter(h => new Date(h.fra).getTime() >= doegn).length;
    const skaerme = [...new Set(_skaermLog.map(skaermNoegle))].sort((a, b) => a.localeCompare(b, 'da'));
    if (_skaermLogFilter && !skaerme.includes(_skaermLogFilter)) _skaermLogFilter = '';
    const viste = _skaermLog.filter(h => !_skaermLogFilter || skaermNoegle(h) === _skaermLogFilter);

    const dagNavn = (d) => {
        const i = new Date(); i.setHours(0, 0, 0, 0);
        const dag = new Date(d); dag.setHours(0, 0, 0, 0);
        const forskel = Math.round((i - dag) / 86400000);
        if (forskel === 0) return 'I dag';
        if (forskel === 1) return 'I går';
        return dag.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
    };
    let sidsteDag = '';
    const raekker = viste.map(h => {
        const d = new Date(h.fra);
        const dag = dagNavn(d);
        const overskrift = dag !== sidsteDag ? `<div class="felt-etiket luft-over-12">${escapeHtml(dag)}</div>` : '';
        sidsteDag = dag;
        const hvor = h.side === 'oversigt' ? 'Oversigt' : `Bane ${h.bane || '?'}`;
        return `${overskrift}
            <div class="skaerm-log-raekke tekst-mindre">
                <span class="tid">${d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}</span>
                <span class="skaerm"><strong>${escapeHtml(skaermNoegle(h))}</strong> <small>${hvor}</small></span>
                <span class="hvad">${escapeHtml(skaermHaendelseTekst(h))}${haendelseLogHtml(h)}</span>
            </div>`;
    }).join('');

    const aaben = boks.querySelector('details')?.open ?? dtGruppeAaben('haendelser');
    boks.innerHTML = `
        <details class="dt-gruppe" data-gruppe="haendelser"${aaben ? ' open' : ''}>
            <summary>
                <span class="dt-gruppe-titel">Skærmenes hændelser</span>
                <span class="dt-gruppe-antal">${senesteDoegn} seneste døgn · ${_skaermLog.length} på 30 dage</span>
            </summary>
            <div class="dt-gruppe-indhold">
                <p class="tekst-mindre" style="color:var(--text-muted, rgba(255, 255, 255, 0.62));margin:0 0 10px;">
                    Når en TV-skærm eller oversigt har stået stille, mistet forbindelsen eller er startet forfra — også når nogen i hallen har genstartet den. Gemmes i 30 dage.
                </p>
                ${skaerme.length > 1 ? `
                <select onchange="visSkaermLog(this.value)" style="background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.1);border-radius:8px;padding:8px 10px;color:var(--text-primary, #eaeaea);margin-bottom:6px;">
                    <option value="">Alle skærme</option>
                    ${skaerme.map(n => `<option value="${escapeHtml(n)}"${n === _skaermLogFilter ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}
                </select>` : ''}
                ${raekker || '<p class="dt-gruppe-tom">Ingen hændelser de seneste 30 dage</p>'}
            </div>
        </details>`;
    boks.querySelector('details').addEventListener('toggle', (e) => saetDtGruppeAaben('haendelser', e.target.open));
}

async function fjernSkaerm(klientId) {
    try {
        await api.deleteScreen(klientId);
    } catch (e) {
        if (e.status !== 404) { BadmintonUtils.showMessage('Skærmen kunne ikke fjernes', e.message); return; }
    }
    refreshSkaermStatus();
}

// "Installér nyeste nu": TV-PC'en henter ellers selv en ny version et døgn efter
// udgivelsen (oversigten med det samme). Den spørger hvert 2. minut, om den skal
// tage den nu (backend/screens/pcOpdatering.js).
async function opdaterSkaerm(klientId, navn) {
    if (!await BadmintonUtils.confirmDialog('Installér nyeste version',
        `Installér nyeste version på ${navn} nu?\n\n` +
        'PC\'en henter den inden for et par minutter og genstarter, så snart den er klar — ' +
        'skærmen er sort i 1–2 minutter. Kører den allerede den nyeste version, sker der intet.',
        { okText: 'Installér nu' })) return;
    try {
        await api.requestScreenUpdate(klientId);
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke bede PC\'en om at opdatere', e.message);
    }
    refreshSkaermStatus();
}

async function fortrydSkaermOpdatering(klientId) {
    try {
        await api.cancelScreenUpdate(klientId);
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke fortryde opdateringen', e.message);
    }
    refreshSkaermStatus();
}

// "Hent fejllog": TV-PC'en samler sin log (det samme som "Hent fejllog" fra
// USB-nøglen) og sender den til serveren. Den spørger hvert 2. minut
// (backend/screens/pcFejllog.js, kiosk: /usr/lib/badminton-tv/fejllog).
async function bestilSkaermFejllog(klientId) {
    try {
        await api.request(`/screens/${encodeURIComponent(klientId)}/fejllog`, { method: 'POST' });
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke bede PC\'en om fejlloggen', e.message);
    }
    refreshSkaermStatus();
}

// Zip'en hentes med admins login (Authorization), så den kan ikke være et
// almindeligt link — den hentes som blob og gemmes med serverens filnavn
async function downloadSkaermFejllog(klientId) {
    try {
        const svar = await fetch(`/api/screens/${encodeURIComponent(klientId)}/fejllog`, {
            headers: api.token ? { Authorization: `Bearer ${api.token}` } : {},
            cache: 'no-store'
        });
        if (!svar.ok) {
            const fejl = await svar.json().catch(() => ({}));
            throw new Error(fejl.error || `HTTP ${svar.status}`);
        }
        const navn = /filename="([^"]+)"/.exec(svar.headers.get('Content-Disposition') || '')?.[1] || 'fejllog.zip';
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await svar.blob());
        a.download = navn;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
        BadmintonUtils.showMessage('Fejlloggen kunne ikke hentes', e.message);
    }
}

// Mens en PC er ved at opdatere eller samle sin fejllog, følges den uden at siden skal genindlæses
const SKAERM_OPDATERING_IGANG = new Set(['bestilt', 'i-gang', 'venter', 'genstarter']);
const SKAERM_FEJLLOG_IGANG = new Set(['bestilt', 'samler']);
let _skaermOpdateringTimer = null;

// Nyeste udgivne Badminton TV-version (samme opslag som Indstillinger → TV-skærme;
// pre-releases tæller ikke, ligesom for PC'ernes automatiske opdatering). En PC,
// der kører den, får ingen "Installér nyeste nu"-knap. Slås op én gang pr.
// sideindlæsning — GitHub tillader 60 opslag i timen pr. IP uden login. Kan det
// ikke, er den null, og knappen vises som før.
const TV_REPO = 'CesarDKK/badminton-score-counter';
let _nyesteTvVersion = null;
function hentNyesteTvVersion() {
    _nyesteTvVersion = _nyesteTvVersion || fetch(`https://api.github.com/repos/${TV_REPO}/releases?per_page=20`, {
        headers: { Accept: 'application/vnd.github+json' }
    })
        .then(r => r.ok ? r.json() : [])
        .then(liste => {
            const u = liste.find(x => !x.draft && !x.prerelease && /^tv-usb-v/.test(x.tag_name));
            return u ? u.tag_name.replace(/^tv-usb-v/, '') : null;
        })
        .catch(() => null);
    return _nyesteTvVersion;
}

// Er version a nyere end b? Som PC'ens sort -V: tal for tal
function tvVersionNyere(a, b) {
    const da = a.split(/[.-]/), db = b.split(/[.-]/);
    for (let i = 0; i < Math.max(da.length, db.length); i++) {
        const x = da[i] ?? '', y = db[i] ?? '';
        if (x === y) continue;
        return /^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) > Number(y) : x > y;
    }
    return false;
}

async function refreshSkaermStatus() {
    let skaerme;
    const nyeste = hentNyesteTvVersion();
    const batterier = hentTabletBatterier();
    try { skaerme = await api.getScreens(); } catch { return; } // status er en bonus — lad listen stå
    const nyesteVersion = await nyeste;
    const tablets = await batterier;
    const bokse = document.querySelectorAll('.dt-skaerme');
    bokse.forEach(el => {
        const id = Number(el.dataset.tokenId);
        el.innerHTML = renderSkaerme(skaerme.filter(s => s.tokenId === id), nyesteVersion)
            + renderTabletBatterier(tablets.filter(b => b.tokenId === id));
    });
    clearTimeout(_skaermOpdateringTimer);
    if (bokse.length && skaerme.some(s => (s.opdatering && SKAERM_OPDATERING_IGANG.has(s.opdatering.status))
            || (s.fejllog && SKAERM_FEJLLOG_IGANG.has(s.fejllog.status)))) {
        _skaermOpdateringTimer = setTimeout(refreshSkaermStatus, 15000);
    }
}

// ── kiosk.conf til TV-PC'er / Raspberry Pi (kiosk-USB'en, se Indstillinger → TV-skærme) ──
// Filen bygges i browseren: WiFi-koden sendes aldrig til serveren.

// Samme regler som kiosk-PC'ens conf.sh (_bt_valider): æøå skrives om, kun a-z,
// 0-9 og bindestreg — så viser formularen det navn, skærmen faktisk får.
function kioskNavn(tekst) {
    const n = String(tekst || '').toLowerCase()
        .replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
        .replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
        .slice(0, 63).replace(/-$/, '');
    return n || 'badminton-tv';
}

function visKioskConfForm(tokenId) {
    const boks = document.getElementById(`kioskConf-${tokenId}`);
    if (!boks) return;
    if (boks.style.display !== 'none') { boks.style.display = 'none'; return; }
    boks.innerHTML = `
        <div style="margin-top:10px;padding:14px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:8px;">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
                <div><label class="felt-etiket">Skærmens navn</label>
                    <input id="kc-navn-${tokenId}" class="admin-input admin-input--sm" value="${escapeHtml(kioskNavn(boks.dataset.navn))}" placeholder="fx tv-bane-1a"
                        oninput="document.getElementById('kc-navnvis-${tokenId}').textContent = kioskNavn(this.value)">
                    <div class="tekst-daempet tekst-lille luft-over-4">Bliver til: <span id="kc-navnvis-${tokenId}">${escapeHtml(kioskNavn(boks.dataset.navn))}</span></div></div>
                <div><label class="felt-etiket">WiFi-navn (tom = kabel)</label>
                    <input id="kc-wifi-${tokenId}" class="admin-input admin-input--sm" autocomplete="off"></div>
                <div><label class="felt-etiket">WiFi-kode</label>
                    <input id="kc-kode-${tokenId}" type="password" class="admin-input admin-input--sm" autocomplete="new-password"></div>
                <div><label class="felt-etiket">Sluk selv kl.</label>
                    <input id="kc-sluk-${tokenId}" class="admin-input admin-input--sm" value="23:59" placeholder="TT:MM eller aldrig"></div>
            </div>
            <div style="display:flex;align-items:center;gap:12px;margin-top:12px;flex-wrap:wrap;">
                <button onclick="hentKioskConf(${tokenId})" class="btn-primary btn-sm">Download kiosk.conf</button>
                <span class="tekst-daempet tekst-lille">Filen laves her i browseren — WiFi-koden sendes ikke til serveren.
                    Læg den på USB-nøglen / SD-kortet i stedet for den, der ligger der. Én fil pr. skærm.</span>
            </div>
        </div>`;
    boks.style.display = 'block';
}

function hentKioskConf(tokenId) {
    const boks = document.getElementById(`kioskConf-${tokenId}`);
    const v = (id) => document.getElementById(`kc-${id}-${tokenId}`).value;
    const navn = kioskNavn(v('navn'));
    const wifi = v('wifi').trim();
    const kode = v('kode');
    const sluk = v('sluk').trim() || '23:59';
    // Altid i anførselstegn: conf.sh fjerner ét ydre par, så mellemrum i
    // starten/slutningen og anførselstegn inde i koden overlever
    const citer = (s) => s ? `"${s}"` : '';

    // Samme opbygning som kiosk/usb/kiosk.conf — ret begge steder
    const linjer = [
        '# ============================================================',
        '#  BADMINTON TV — INDSTILLINGER',
        `#  Lavet på admin-siden ${new Date().toLocaleString('da-DK')} til skærmen "${navn}"`,
        '# ============================================================',
        '#',
        '#  Læg filen på USB-nøglen (PC) eller SD-kortet (Raspberry Pi) i',
        '#  stedet for den kiosk.conf, der ligger der. Én fil pr. skærm.',
        '#  Linjer der starter med # er kommentarer og bliver ignoreret.',
        '#',
        '# ------------------------------------------------------------',
        '',
        '# Siden TV\'et skal vise (adgangslink fra admin-siden).',
        `TV_URL=${boks.dataset.link}`,
        '',
        '# WiFi. Begge tomme, hvis PC\'en bruger netværkskabel.',
        `WIFI_NAVN=${citer(wifi)}`,
        `WIFI_KODE=${citer(kode)}`,
        '',
        '# Skærmens navn — vises under Adgangslinks og i fejlloggen.',
        `NAVN=${navn}`,
        '',
        '# Klokkeslæt hvor PC\'en slukker af sig selv. "aldrig" slår det fra.',
        `SLUK_KL=${sluk}`,
        '',
        '# ------------------------------------------------------------',
        '#  Avanceret — behøver normalt ikke at blive ændret',
        '# ------------------------------------------------------------',
        '',
        '# Tænd/sluk TV\'et via HDMI-CEC: auto eller fra.',
        'CEC=auto',
        '',
        '# Størrelse på skærmen: auto eller et tal, fx 1.5',
        'SKALERING=auto',
        '',
        '# Kun PC: Har PC\'en mere end én disk, så skriv hvilken, fx DISK=/dev/nvme0n1',
        'DISK=',
        ''
    ];
    // CRLF, så filen ser rigtig ud i Windows' Notesblok (conf.sh tåler begge)
    const blob = new Blob([linjer.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kiosk.conf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function skaermVarighed(sek) {
    if (sek < 90) return `${sek} s`;
    if (sek < 5400) return `${Math.round(sek / 60)} min`;
    return `${Math.round(sek / 3600)} t`;
}

// "Installér nyeste nu" for en TV-PC: knappen (kun når PC'en har spurgt de
// seneste minutter, dvs. kører og har en version, der kan det, og ikke allerede
// kører den nyeste) og hvordan det går
function skaermOpdateringHtml(s, kl, paaNyeste) {
    const o = s.opdatering;
    if (!o) return { linje: '', knap: '' };
    const tid = o.tid ? ` (kl. ${kl(o.tid)})` : '';
    const tekst = o.tekst ? ` — ${escapeHtml(o.tekst.replace(/^FEJL:\s*/, ''))}` : '';
    const maal = escapeHtml(o.maal || '');
    const [farve, beskrivelse] = {
        bestilt: ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Bedt om nyeste version${tid} — PC'en spørger hvert 2. minut`],
        'i-gang': ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Henter nyeste version${tid} — det kan tage 5–15 minutter`],
        venter: ['var(--color-warning, #ffb02e)', `Venter med at opdatere${tid}${tekst} — prøver igen om 2 minutter`],
        genstarter: ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Genstarter med version ${maal}${tid}`],
        opdateret: ['var(--color-win)', `Opdateret til version ${maal}${tid}`],
        nyeste: ['var(--color-win)', `Kører allerede den nyeste version${tid}`],
        fra: ['var(--color-warning, #ffb02e)', `Automatisk opdatering er slået fra i PC'ens kiosk.conf (OPDATERING=fra)${tid}`],
        'kan-ikke': ['var(--color-warning, #ffb02e)', `Kan ikke opdatere${tid}${tekst}`],
        fejl: ['var(--color-danger)', `Opdateringen mislykkedes${tid}${tekst}`],
        mislykket: ['var(--color-danger)', `Version ${maal} startede ikke rigtigt — PC'en er gået tilbage til ${escapeHtml(s.kioskVersion || 'den forrige')}${tid}`]
    }[o.status] || [];
    const linje = beskrivelse
        ? `<div style="color:${farve};font-size:0.9em;margin-top:2px;">${beskrivelse}</div>` : '';
    let knap = '';
    if (o.status === 'bestilt') {
        knap = `<button type="button" class="btn-secondary btn-sm ingen-krymp" onclick="fortrydSkaermOpdatering('${escapeHtml(s.klientId)}')"
            title="PC'en er ikke gået i gang endnu">Fortryd</button>`;
    } else if (o.kan && !paaNyeste && !SKAERM_OPDATERING_IGANG.has(o.status)) {
        knap = `<button type="button" class="btn-secondary btn-sm ingen-krymp"
            onclick="opdaterSkaerm(this.dataset.klient, this.dataset.navn)" data-klient="${escapeHtml(s.klientId)}" data-navn="${escapeHtml(s.navn)}"
            title="Hent nyeste version af Badminton TV nu i stedet for et døgn efter udgivelsen. PC'en genstarter, når den er klar.">Installér nyeste nu</button>`;
    }
    return { linje, knap };
}

// "Hent fejllog" for en TV-PC: knappen (kun når PC'en har spurgt de seneste
// minutter — den kører og har en version, der kan det), hvordan det går, og
// den seneste log (højst 7 dage), der kan hentes
function skaermFejllogHtml(s, kl) {
    const f = s.fejllog;
    if (!f) return { linje: '', knap: '' };
    const tid = f.tid ? ` (kl. ${kl(f.tid)})` : '';
    const tekst = f.tekst ? ` — ${escapeHtml(f.tekst)}` : '';
    const linjer = [];
    if (f.status === 'bestilt') {
        linjer.push(`<div class="tekst-daempet" style="font-size:0.9em;margin-top:2px;">Bedt om fejlloggen${tid} — PC'en spørger hvert 2. minut</div>`);
    } else if (f.status === 'samler') {
        linjer.push(`<div class="tekst-daempet" style="font-size:0.9em;margin-top:2px;">Samler og sender fejlloggen${tid} — det tager et par minutter</div>`);
    } else if (f.status === 'fejl') {
        linjer.push(`<div style="color:var(--color-danger);font-size:0.9em;margin-top:2px;">Fejlloggen kom ikke${tid}${tekst}</div>`);
    }
    if (f.fil) {
        const dato = new Date(f.fil.tid).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const kb = Math.max(1, Math.round(f.fil.stoerrelse / 1024));
        const opstarter = f.fil.opstarter ? `, ${f.fil.opstarter} opstarter` : '';
        linjer.push(`<div class="tekst-daempet" style="font-size:0.9em;margin-top:2px;">Fejllog fra ${escapeHtml(dato)} (${kb} KB${opstarter}) —
            <a href="#" onclick="downloadSkaermFejllog(this.dataset.klient);return false;" data-klient="${escapeHtml(s.klientId)}"
                style="color:inherit;">Download</a></div>`);
    }
    const knap = f.kan && !SKAERM_FEJLLOG_IGANG.has(f.status)
        ? `<button type="button" class="btn-secondary btn-sm ingen-krymp"
            onclick="bestilSkaermFejllog(this.dataset.klient)" data-klient="${escapeHtml(s.klientId)}"
            title="PC'en samler sin log (som &quot;Hent fejllog&quot; fra USB-nøglen) og sender den hertil inden for et par minutter. Skærmen mærker det ikke.">Hent fejllog</button>`
        : '';
    return { linje: linjer.join(''), knap };
}

// Den automatiske opdatering gik galt (nr. 99): PC'en melder det i sin rapport
// (opd-fejl: hentningen fejlede, opd-tilbage: en ny version startede ikke
// rigtigt, så den forrige kører igen). Den seneste fra de sidste 7 dage vises
// med rødt ved PC'en — indtil den kører den nyeste version.
const OPD_HAENDELSER = ['opd-fejl', 'opd-tilbage'];
function skaermOpdateringFejlHtml(noegle, paaNyeste) {
    if (paaNyeste) return '';
    const uge = Date.now() - 7 * 24 * 3600 * 1000;
    const h = _skaermLog
        .filter(x => skaermNoegle(x) === noegle && OPD_HAENDELSER.includes(x.type) && new Date(x.fra).getTime() >= uge)
        .sort((a, b) => new Date(b.fra) - new Date(a.fra))[0];
    if (!h) return '';
    const tid = new Date(h.fra).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<div style="color:var(--color-danger);font-size:0.9em;margin-top:2px;">
        ${Ikon('advarsel')} ${escapeHtml(skaermHaendelseTekst(h))} (${escapeHtml(tid)})
        <a href="#" onclick="visSkaermLog(this.dataset.skaerm);return false;" data-skaerm="${escapeHtml(noegle)}"
            style="color:inherit;">Vis log</a></div>`;
}

// "Spejlvendt" pr. skærm (U9-halvbaner, docs/u9-halvbaner.md): TV'et i den
// modsatte ende af en delt bane viser B til venstre og A til højre. To TV'er kan
// derfor bruge det samme adgangslink — kun den ene slås til her. Skærmen skifter
// selv inden for 20 sekunder (svaret på dens livstegn).
function skaermSpejlHtml(s) {
    if (!s.tokenId || s.side === 'oversigt') return '';
    return `<label class="skaerm-spejl ingen-krymp" title="Til TV'et i den modsatte ende af en delt U9-bane: halvbanerne vises byttet om (B til venstre, A til højre). Har kun betydning, når banen er delt. Skærmen skifter selv inden for 20 sekunder.">
        <input type="checkbox" ${s.spejlvendt ? 'checked' : ''} onchange="saetSkaermSpejl(this.dataset.klient, this)" data-klient="${escapeHtml(s.klientId)}"> Spejlvendt</label>`;
}

async function saetSkaermSpejl(klientId, boks) {
    boks.disabled = true;
    try {
        await api.request(`/screens/${encodeURIComponent(klientId)}/spejl`, {
            method: 'PUT', body: JSON.stringify({ spejlvendt: boks.checked })
        });
    } catch (e) {
        boks.checked = !boks.checked;
        BadmintonUtils.showMessage('Spejlvendt kunne ikke gemmes', e.message);
    }
    boks.disabled = false;
    refreshSkaermStatus();
}

function renderSkaerme(skaerme, nyesteVersion) {
    if (!skaerme.length) return '';
    const kl = (ms) => new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    // Fast rækkefølge efter navn (tv2 før tv10) — serverens rækkefølge følger
    // livstegnene, så skærmene byttede plads hen ad vejen. Uden navn: klient-id.
    const linjer = [...skaerme].sort((a, b) =>
        (a.navn || a.klientId || '').localeCompare(b.navn || b.klientId || '', 'da', { numeric: true })
    ).map(s => {
        const farve = s.sekunderSiden < 60 ? 'var(--color-win)'
            : s.sekunderSiden < 300 ? 'var(--color-warning, #ffb02e)' : 'var(--color-danger)';
        const status = s.sekunderSiden < 60 ? 'Kører'
            : `Ingen livstegn i ${skaermVarighed(s.sekunderSiden)}`;
        const navn = s.navn
            ? escapeHtml(s.navn)
            : `Skærm uden navn <span style="opacity:0.6;">(${escapeHtml(s.klientId)} — opdatér kiosk-PC'en for at få navnet med)</span>`;
        const data = s.dataAlderSek != null && s.dataAlderSek > 30
            ? ` &nbsp;•&nbsp; <span class="tekst-advarsel">data ${skaermVarighed(s.dataAlderSek)} gamle</span>` : '';
        const haendelser = (s.haendelser || []).slice(0, 3).map(h => {
            const hvad = { frys: 'Stod stille', net: 'Uden forbindelse', genstart: 'Startet forfra efter', vaek: 'Væk i' }[h.type] || h.type;
            return `${hvad} ${skaermVarighed(h.sek)} kl. ${kl(h.fra)}`;
        }).join(' &nbsp;•&nbsp; ');
        // Antal i hændelsesloggen det seneste døgn — klik viser skærmens log
        const doegn = Date.now() - 24 * 3600 * 1000;
        const noegle = s.navn || s.klientId;
        const iLog = _skaermLog.filter(h => skaermNoegle(h) === noegle && new Date(h.fra).getTime() >= doegn).length;
        const logLink = iLog
            ? ` &nbsp;•&nbsp; <a href="#" onclick="visSkaermLog(this.dataset.skaerm);return false;" data-skaerm="${escapeHtml(noegle)}"
                style="color:var(--color-warning, #ffb02e);">${iLog} ${iLog === 1 ? 'hændelse' : 'hændelser'} seneste døgn</a>` : '';
        // Kører den nyeste udgivne version (eller en nyere testudgave)?
        const paaNyeste = !!(nyesteVersion && s.kioskVersion && !tvVersionNyere(nyesteVersion, s.kioskVersion));
        const version = !s.kioskVersion ? ''
            : ` &nbsp;•&nbsp; Badminton TV ${escapeHtml(s.kioskVersion)}` + (!nyesteVersion ? ''
                : paaNyeste ? ' (nyeste)' : ` <span class="tekst-advarsel">(${escapeHtml(nyesteVersion)} er udgivet)</span>`);
        const opd = skaermOpdateringHtml(s, kl, paaNyeste);
        const opdFejl = skaermOpdateringFejlHtml(noegle, paaNyeste);
        const fejllog = skaermFejllogHtml(s, kl);
        return `
            <div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid rgba(255,255,255,0.06);">
                <span style="width:9px;height:9px;border-radius:50%;background:${farve};margin-top:6px;flex-shrink:0;"></span>
                <div class="fyld tekst-mindre">
                    <div><strong>${navn}</strong> &nbsp;<span style="color:${farve};">${status}</span></div>
                    <div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.9em;margin-top:2px;">
                        ${s.side === 'oversigt' ? 'Oversigt' : `Bane ${s.bane || '?'}`}${version} &nbsp;•&nbsp; sidst set ${skaermVarighed(s.sekunderSiden)} siden &nbsp;•&nbsp; IP ${escapeHtml(s.ip || '?')}${data}${logLink}
                    </div>
                    ${haendelser ? `<div style="color:var(--color-warning, #ffb02e);font-size:0.9em;margin-top:2px;">${Ikon('advarsel')} ${haendelser}</div>` : ''}
                    ${opd.linje}
                    ${opdFejl}
                    ${fejllog.linje}
                </div>
                ${skaermSpejlHtml(s)}
                ${opd.knap}
                ${fejllog.knap}
                ${s.sekunderSiden >= 60 ? `<button type="button" class="btn-secondary btn-sm ingen-krymp" onclick="fjernSkaerm('${escapeHtml(s.klientId)}')"
                    title="Fjern skærmen fra listen. Tænder den igen, kommer den tilbage af sig selv.">Fjern</button>` : ''}
            </div>`;
    }).join('');
    return `
        <div class="luft-over-12">
            <div class="felt-etiket">
                Skærme på dette link (${skaerme.length})
            </div>
            ${linjer}
        </div>`;
}

// Listen deles i to grupper, der kan foldes ud: tablets (bane-visning til
// tælleren) og alle andre links (TV-skærme og oversigt). Om en gruppe er åben,
// huskes i browseren; et nyoprettet link åbner sin gruppe.
const DT_GRUPPER = [
    { noegle: 'tablets', titel: 'Tablets', tom: 'Ingen tablets endnu',
      erMed: dest => dest.startsWith('court/') },
    { noegle: 'skaerme', titel: 'TV-skærme og oversigt', tom: 'Ingen TV-skærme endnu',
      erMed: dest => !dest.startsWith('court/') }
];

function dtGruppeFor(destination) {
    return DT_GRUPPER.find(g => g.erMed(destination)).noegle;
}

function dtGruppeAaben(noegle) {
    try { return localStorage.getItem('adgangslinks-gruppe:' + noegle) === 'aaben'; } catch { return false; }
}

function saetDtGruppeAaben(noegle, aaben) {
    try { localStorage.setItem('adgangslinks-gruppe:' + noegle, aaben ? 'aaben' : 'lukket'); } catch {}
}

// Aktive før tilbagekaldte, oversigten først, derefter efter banenummer og navn
function dtSorteringsNoegle(t) {
    const bane = Number(t.destination.split('/')[1]) || 0;
    return [t.is_active ? 0 : 1, t.destination === 'oversigt' ? 0 : 1, bane, (t.name || '').toLowerCase()];
}

function sammenlignDt(a, b) {
    const ka = dtSorteringsNoegle(a), kb = dtSorteringsNoegle(b);
    for (let i = 0; i < ka.length; i++) {
        if (ka[i] < kb[i]) return -1;
        if (ka[i] > kb[i]) return 1;
    }
    return 0;
}

let _dtTokens = []; // seneste liste — redigér-formularen udfyldes herfra

function renderDeviceTokens(tokens) {
    const listEl = document.getElementById('deviceTokensList');
    _dtTokens = tokens;

    if (tokens.length === 0) {
        listEl.innerHTML = '<p class="tom-besked tom-besked--lille">Ingen adgangslinks endnu</p>';
        return;
    }

    listEl.innerHTML = DT_GRUPPER.map(g => {
        const medlemmer = tokens.filter(t => g.erMed(t.destination)).sort(sammenlignDt);
        const tilbagekaldte = medlemmer.filter(t => !t.is_active).length;
        const aktive = medlemmer.length - tilbagekaldte;
        const antal = `${aktive} ${aktive === 1 ? 'link' : 'links'}`
            + (tilbagekaldte ? ` · ${tilbagekaldte} tilbagekaldt` : '');
        const indhold = medlemmer.length
            ? deviceTokenKort(medlemmer)
            : `<p class="dt-gruppe-tom">${g.tom}</p>`;
        return `
        <details class="dt-gruppe" data-gruppe="${g.noegle}"${dtGruppeAaben(g.noegle) ? ' open' : ''}>
            <summary>
                <span class="dt-gruppe-titel">${g.titel}</span>
                <span class="dt-gruppe-antal">${antal}</span>
            </summary>
            <div class="dt-gruppe-indhold">${indhold}</div>
        </details>`;
    }).join('');

    // toggle-hændelsen bobler ikke op — lyt på hver gruppe
    listEl.querySelectorAll('.dt-gruppe').forEach(el => {
        el.addEventListener('toggle', () => saetDtGruppeAaben(el.dataset.gruppe, el.open));
    });
}

function deviceTokenKort(tokens) {
    const baseUrl = window.location.origin;
    return tokens.map(t => {
        const link = `${baseUrl}/t/${t.token}`;
        const lastUsed = t.last_used_at
            ? new Date(t.last_used_at).toLocaleString('da-DK')
            : 'Aldrig';
        const dest = t.destination;
        const destLabel = dest === 'oversigt' ? 'Oversigt'
            : dest.startsWith('tv/') ? `TV — Bane ${dest.split('/')[1]}`
            : dest.startsWith('court/') ? `Bane visning — Bane ${dest.split('/')[1]}`
            : dest;
        const qrBadge = dest.startsWith('tv/')
            ? ` &nbsp;•&nbsp; ${Ikon('telefon')} ${t.show_qr_on_tv ? 'QR vises' : 'QR skjult'}`
            : '';

        return `
        <div style="background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:16px 20px;margin-bottom:12px;${!t.is_active ? 'opacity:0.45;' : ''}">
            <div class="historik-gruppe__titel-linje">
                <div class="kamp-linje__info">
                    <div class="fed luft-under-4">${escapeHtml(t.name)}</div>
                    <div class="tekst-daempet tekst-lille">
                        ${Ikon('sted')} ${destLabel} &nbsp;•&nbsp;
                        ${Ikon('laas')} ${t.locked ? 'Låst' : 'Fri navigation'}${qrBadge} &nbsp;•&nbsp;
                        Sidst brugt: ${lastUsed}
                    </div>
                    <div style="margin-top:8px;display:flex;align-items:center;gap:8px;">
                        <input readonly value="${link}" style="flex:1;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:6px 10px;color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.78em;font-family:monospace;"
                            onclick="this.select()">
                        <button onclick="copyLink(this.parentElement.querySelector('input').value, this)" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:6px 12px;color:var(--text-primary, #eaeaea);font-size:0.8em;cursor:pointer;white-space:nowrap;">
                            Kopiér
                        </button>
                    </div>
                    ${t.is_active && (dest.startsWith('tv/') || dest === 'oversigt') ? `
                    <button onclick="visKioskConfForm(${t.id})" style="margin-top:10px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:6px 12px;color:var(--text-primary, #eaeaea);font-size:0.8em;cursor:pointer;">
                        Hent kiosk.conf til en TV-PC / Raspberry Pi
                    </button>
                    <div class="dt-kioskconf" id="kioskConf-${t.id}" data-link="${escapeHtml(link)}" data-navn="${escapeHtml(t.name)}" style="display:none;"></div>` : ''}
                    <div class="dt-skaerme" data-token-id="${t.id}"></div>
                    <div class="dt-rediger" id="dtRediger-${t.id}" style="display:none;"></div>
                </div>
                <div class="raekke ingen-krymp">
                    ${t.is_active
                        ? `<button onclick="visRedigerDt(${t.id})" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:6px 14px;color:var(--text-primary, #eaeaea);font-size:0.85em;cursor:pointer;">
                            Redigér
                           </button>
                           <button onclick="handleDeleteDeviceToken(${t.id})" style="background:rgba(var(--color-accent-rgb),0.12);border:1px solid rgba(var(--color-accent-rgb),0.25);border-radius:6px;padding:6px 14px;color:var(--color-accent);font-size:0.85em;cursor:pointer;">
                            Tilbagekald
                           </button>`
                        : `<span class="tekst-daempet tekst-lille status-tekst">Tilbagekaldt</span>
                           <button onclick="handleGenaktiverDeviceToken(${t.id})" class="btn-secondary btn-sm">Genaktivér</button>
                           <button onclick="handlePermanentDeleteDeviceToken(${t.id})" style="background:rgba(var(--color-accent-rgb),0.18);border:1px solid rgba(var(--color-accent-rgb),0.35);border-radius:6px;padding:6px 14px;color:var(--color-accent);font-size:0.85em;cursor:pointer;">
                            ${Ikon('slet')} Slet
                           </button>`
                    }
                </div>
            </div>
        </div>`;
    }).join('');
}

// ── Redigér et adgangslink: navn, type, bane, navigation og QR ──
// Enheder, der bruger linket, opdager ændringen selv inden for et minut og
// skifter side (js/adgangslink-vagt.js) — linket skal ikke sættes ind igen.

function visRedigerDt(id) {
    const boks = document.getElementById(`dtRediger-${id}`);
    const t = _dtTokens.find(x => x.id === id);
    if (!boks || !t) return;
    if (boks.style.display !== 'none') { boks.style.display = 'none'; return; }

    const [type, bane] = t.destination === 'oversigt' ? ['oversigt', '1']
        : t.destination.startsWith('tv/') ? ['tv', t.destination.split('/')[1]]
        : ['court', t.destination.split('/')[1]];
    // Banerne som i "Opret nyt link" (antal fra indstillingerne)
    const baner = document.getElementById('dtCourt').innerHTML;

    boks.innerHTML = `
        <div style="margin-top:14px;padding:16px;border:1px solid rgba(255,255,255,0.1);border-radius:10px;background:rgba(255,255,255,0.03);">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:12px;">
                <div><label class="felt-etiket">Navn</label>
                    <input type="text" class="dtr-navn admin-input admin-input--sm" maxlength="100"></div>
                <div><label class="felt-etiket">Type</label>
                    <select class="dtr-type admin-input admin-input--sm">
                        <option value="tv">TV visning</option>
                        <option value="court">Bane visning</option>
                        <option value="oversigt">Oversigt</option>
                    </select></div>
                <div class="dtr-bane-wrap"><label class="felt-etiket">Bane</label>
                    <select class="dtr-bane admin-input admin-input--sm">${baner}</select></div>
                <div><label class="felt-etiket">Navigation</label>
                    <select class="dtr-laast admin-input admin-input--sm">
                        <option value="1">Låst</option>
                        <option value="0">Fri</option>
                    </select></div>
            </div>
            <label class="dtr-qr-wrap" style="display:flex;align-items:center;gap:8px;margin-bottom:12px;font-size:0.9em;color:rgba(255,255,255,0.75);cursor:pointer;">
                <input type="checkbox" class="dtr-qr" style="width:18px;height:18px;accent-color:var(--color-accent);"> Vis QR-kode på TV
            </label>
            <p class="tekst-daempet tekst-lille luft-under-12">
                Skærme og tablets, der bruger linket, skifter selv inden for et minut. Linket er det samme.
            </p>
            <div class="raekke">
                <button class="btn-primary dtr-gem">Gem</button>
                <button class="btn-secondary dtr-annuller">Annullér</button>
            </div>
            <div class="dtr-besked" style="display:none;margin-top:10px;padding:8px 12px;border-radius:8px;font-size:0.85em;"></div>
        </div>`;

    const $ = (k) => boks.querySelector(k);
    $('.dtr-navn').value = t.name;
    $('.dtr-type').value = type;
    if (![...$('.dtr-bane').options].some(o => o.value === bane)) {
        // Banen findes ikke længere i indstillingerne — vis den alligevel
        $('.dtr-bane').insertAdjacentHTML('beforeend', `<option value="${escapeHtml(bane)}">Bane ${escapeHtml(bane)}</option>`);
    }
    $('.dtr-bane').value = bane;
    $('.dtr-laast').value = t.locked ? '1' : '0';
    $('.dtr-qr').checked = !!t.show_qr_on_tv;

    const opdaterFelter = () => {
        const ty = $('.dtr-type').value;
        $('.dtr-bane-wrap').style.visibility = ty === 'oversigt' ? 'hidden' : 'visible';
        $('.dtr-qr-wrap').style.display = ty === 'tv' ? 'flex' : 'none';
    };
    $('.dtr-type').addEventListener('change', opdaterFelter);
    opdaterFelter();

    $('.dtr-annuller').addEventListener('click', () => { boks.style.display = 'none'; });
    $('.dtr-gem').addEventListener('click', () => gemRedigeretDt(id, boks));

    boks.style.display = 'block';
    $('.dtr-navn').focus();
}

async function gemRedigeretDt(id, boks) {
    const $ = (k) => boks.querySelector(k);
    const name = $('.dtr-navn').value.trim();
    const type = $('.dtr-type').value;
    const destination = type === 'oversigt' ? 'oversigt' : `${type}/${$('.dtr-bane').value}`;
    const besked = $('.dtr-besked');
    if (!name) { showDtMsg(besked, 'Linket skal have et navn', 'error'); return; }

    const knap = $('.dtr-gem');
    knap.disabled = true;
    knap.textContent = 'Gemmer...';
    try {
        await api.updateDeviceToken(id, {
            name,
            destination,
            locked: $('.dtr-laast').value === '1',
            showQrOnTv: $('.dtr-qr').checked
        });
        saetDtGruppeAaben(dtGruppeFor(destination), true); // linket kan have skiftet gruppe
        await loadDeviceTokens();
    } catch (err) {
        showDtMsg(besked, err.message || 'Kunne ikke gemme', 'error');
        knap.disabled = false;
        knap.textContent = 'Gem';
    }
}

function toggleDtCourt() {
    const type = document.getElementById('dtType').value;
    document.getElementById('dtCourtWrap').style.visibility = type === 'oversigt' ? 'hidden' : 'visible';
    // QR-flaget er kun relevant for TV-destinationer
    const qrWrap = document.getElementById('dtQrWrap');
    if (qrWrap) qrWrap.style.display = type === 'tv' ? 'flex' : 'none';
}

async function handleCreateDeviceToken() {
    const name = document.getElementById('dtName').value.trim();
    const type = document.getElementById('dtType').value;
    const court = document.getElementById('dtCourt').value;
    const destination = type === 'oversigt' ? 'oversigt' : `${type}/${court}`;
    const locked = document.getElementById('dtLocked').value === '1';
    const showQrOnTv = type === 'tv' ? document.getElementById('dtShowQr').checked : true;
    const btn = document.getElementById('createDtBtn');
    const msgEl = document.getElementById('dtCreateMsg');

    if (!name) {
        showDtMsg(msgEl, 'Indtast et navn til linket', 'error');
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Opretter...';

    try {
        await api.createDeviceToken(name, destination, locked, showQrOnTv);
        saetDtGruppeAaben(dtGruppeFor(destination), true); // vis det nye link
        document.getElementById('dtName').value = '';
        document.getElementById('dtShowQr').checked = true;
        showDtMsg(msgEl, '✓ Link oprettet', 'success');
        await loadDeviceTokens();
    } catch (err) {
        showDtMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '+ Opret link';
    }
}

function handleDeleteDeviceToken(id) {
    showMessage(
        'Tilbagekald adgangslink',
        `Enheder, der bruger linket ${adgangslinkNavn(id)}, mister adgang med det samme.

Linket kan genaktiveres bagefter, men får så en ny adresse — enhederne skal have det nye link.`,
        [
            {
                text: 'Tilbagekald',
                style: 'danger',
                callback: async () => {
                    try {
                        await api.deleteDeviceToken(id);
                        await loadDeviceTokens();
                    } catch (err) {
                        showMessage('Fejl', err.message);
                    }
                }
            },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

// Et tilbagekaldt link tages i brug igen (nr. 44). Serveren giver det en ny
// adresse, og de gamle sessioner virker ikke igen — enhederne skal have det nye link.
async function handleGenaktiverDeviceToken(id) {
    if (!await BadmintonUtils.confirmDialog('Genaktivér adgangslink',
        `Genaktivér linket ${adgangslinkNavn(id)}?

Det får en ny adresse: den gamle virker ikke igen, og enheder, der brugte linket før, skal have det nye link (eller en ny kiosk.conf). Navn, bane og indstillinger bevares.`,
        { okText: 'Genaktivér' })) return;
    try {
        await api.request(`/device-tokens/${id}/genaktiver`, { method: 'PUT' });
        await loadDeviceTokens();
    } catch (err) {
        showMessage('Fejl', err.message);
    }
}

function handlePermanentDeleteDeviceToken(id) {
    showMessage(
        'Slet permanent',
        `Adgangslinket ${adgangslinkNavn(id)} slettes permanent og kan ikke gendannes.`,
        [
            {
                text: 'Slet',
                style: 'danger',
                callback: async () => {
                    try {
                        await api.permanentlyDeleteDeviceToken(id);
                        await loadDeviceTokens();
                    } catch (err) {
                        showMessage('Fejl', err.message);
                    }
                }
            },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

function copyLink(link, btn) {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(link).then(() => {
            btn.textContent = '✓ Kopieret';
            setTimeout(() => { btn.textContent = 'Kopiér'; }, 2000);
        });
    } else {
        // Fallback til execCommand for HTTP
        const ta = document.createElement('textarea');
        ta.value = link;
        ta.style.cssText = 'position:fixed;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        btn.textContent = '✓ Kopieret';
        setTimeout(() => { btn.textContent = 'Kopiér'; }, 2000);
    }
}

function showDtMsg(el, msg, type) {
    el.textContent = msg;
    el.style.display = 'block';
    el.style.background = type === 'error' ? 'rgba(var(--color-danger-rgb, 217, 44, 63),0.12)' : 'rgba(var(--color-win-rgb, 69, 209, 126),0.1)';
    el.style.border = type === 'error' ? '1px solid rgba(var(--color-danger-rgb, 217, 44, 63),0.3)' : '1px solid rgba(var(--color-win-rgb, 69, 209, 126),0.25)';
    el.style.color = type === 'error' ? 'var(--color-danger, #d92c3f)' : 'var(--color-win, #45d17e)';
}

// ==================== BADMINTONPLAYER.DK IMPORT ====================

async function bpImport() {
    const url = document.getElementById('bpImportUrl').value.trim();
    if (!url) { bpStatus('Indsæt venligst et link fra badmintonplayer.dk', 'error'); return; }

    const btn = document.getElementById('bpImportBtn');
    btn.disabled = true;
    btn.textContent = 'Henter...';
    bpStatus('Henter kampdata fra badmintonplayer.dk...', 'info');
    document.getElementById('bpImportPreview').style.display = 'none';

    try {
        const data = await api.request('/import/holdkamp-url', {
            method: 'POST',
            body: JSON.stringify({ url })
        });

        if (data.pending) {
            // Holdsammensætningen er ikke frigivet endnu — den frigives typisk
            // omkring en time før kampstart, og så henter serveren den selv.
            document.getElementById('bpImportUrl').value = '';
            bpStatus(`${data.team1Name} – ${data.team2Name} spiller ${bpFormatStart(data.startTime)}. `
                   + 'Holdsammensætningen er ikke frigivet endnu — den hentes automatisk, når den kommer, '
                   + 'og holdkampen bliver oprettet af sig selv.', 'info');
            await bpLoadWatchers();
            return;
        }

        bpRenderPreview(data);
        bpStatus(`✓ Importeret: ${data.team1Name} vs ${data.team2Name} — ${data.games.length} kampe`, 'success');
    } catch (err) {
        bpStatus('Fejl: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Hent kampdata';
    }
}

// ── Kampe der venter på holdsammensætningen ─────────────────────────────────

let bpWatcherTimer = null;
let bpWatcherTick = null;
// id -> tidspunkt (browserens ur) for næste automatiske tjek. Serveren sender
// "sekunder til næste tjek", så nedtællingen ikke afhænger af at browserens og
// serverens ure går ens.
let bpNaesteTjek = {};
let bpGenindlaesPlanlagt = false;
let bpTjekBesked = {}; // id -> kort besked efter "Tjek nu"
let bpSidsteListe = [];  // de viste kampe i kø (Stop-bekræftelsen navngiver kampen)
let bpSidsteStatus = {}; // id -> status ved forrige indlæsning (opdager venter → oprettet)

function bpFormatStart(iso) {
    if (!iso) return 'på et ukendt tidspunkt';
    const d = new Date(iso);
    if (isNaN(d)) return 'på et ukendt tidspunkt';
    const dag = d.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
    const kl = d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    return `${dag} kl. ${kl}`;
}

function bpKlokken(d, medSekunder) {
    return d.toLocaleTimeString('da-DK', medSekunder
        ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
        : { hour: '2-digit', minute: '2-digit' });
}

/** Teksten i nedtællingen for én kamp ud fra tidspunktet for næste tjek. */
function bpNedtaellingTekst(naeste) {
    const sek = Math.ceil((naeste - Date.now()) / 1000);
    if (sek <= 0) return 'Tjekker nu…';
    if (sek > 3600) {
        const d = new Date(naeste);
        const iDag = d.toDateString() === new Date().toDateString();
        const dag = iDag ? '' : d.toLocaleDateString('da-DK', { weekday: 'long' }) + ' ';
        return `Næste tjek ${dag}kl. ${bpKlokken(d, true)}`;
    }
    const m = Math.floor(sek / 60), s = sek % 60;
    return `Næste tjek om ${m}:${String(s).padStart(2, '0')}`;
}

/** Kører hvert sekund: opdaterer nedtællingerne og genindlæser lige efter et tjek. */
function bpTikNedtaelling() {
    let forfalden = false;
    document.querySelectorAll('#bpWatchers [data-bp-naeste]').forEach(el => {
        const naeste = bpNaesteTjek[el.dataset.bpNaeste];
        if (!naeste) return;
        const tekst = bpNedtaellingTekst(naeste);
        if (el.textContent !== tekst) el.textContent = tekst;
        if (naeste <= Date.now()) forfalden = true;
    });
    // Vagten tjekker i samme sekund som nedtællingen rammer 0 — hent resultatet
    // et par sekunder efter (badmintonplayer skal også nå at svare).
    if (forfalden && !bpGenindlaesPlanlagt) {
        bpGenindlaesPlanlagt = true;
        setTimeout(async () => {
            await bpLoadWatchers();
            bpGenindlaesPlanlagt = false;
        }, 4000);
    }
}

async function bpLoadWatchers() {
    const box = document.getElementById('bpWatchers');
    if (!box) return;

    let liste;
    try {
        liste = await api.getHoldkampWatchers();
    } catch (err) {
        box.style.display = 'none';
        return;
    }

    if (!liste || liste.length === 0) {
        box.style.display = 'none';
        box.innerHTML = '';
        bpNaesteTjek = {};
        return;
    }

    // Er en ventende kamp netop blevet til en holdkamp, vises den med det samme
    // (score-pollingen står stille, når der ikke var nogen aktiv holdkamp).
    const nyOprettet = liste.some(w => w.status === 'oprettet' && bpSidsteStatus[w.id] === 'venter');
    bpSidsteStatus = {};
    bpSidsteListe = liste;
    liste.forEach(w => { bpSidsteStatus[w.id] = w.status; });
    if (nyOprettet) {
        loadActiveHoldkamp();
        startHoldkampPoll();
    }

    const modtaget = Date.now();
    bpNaesteTjek = {};
    liste.forEach(w => {
        if (w.status === 'venter' && typeof w.seconds_to_next === 'number') {
            bpNaesteTjek[w.id] = modtaget + w.seconds_to_next * 1000;
        }
    });

    const badge = (tekst, farve) =>
        `<span style="background:rgba(${farve},0.15);color:rgb(${farve});border:1px solid rgba(${farve},0.35);`
        + `border-radius:100px;padding:2px 10px;font-size:0.82em;white-space:nowrap;">${tekst}</span>`;

    const raekker = liste.map(w => {
        const venter = w.status === 'venter';
        const status =
            venter                  ? badge('Venter på holdsammensætning', '170,170,170') :
            w.status === 'oprettet' ? badge('Holdkamp oprettet', '69,209,126') :
            w.status === 'opgivet'  ? badge('Kom aldrig', '170,170,170') :
                                      badge('Kunne ikke oprettes', '217,44,63');

        const fejl = w.last_error && (w.status !== 'opgivet' || w.last_error.startsWith('Opgivet.'))
            ? `<div style="color:var(--color-danger-text, #ff6b7a);font-size:0.82em;margin-top:4px;">${escapeHtml(w.last_error)}</div>`
            : '';

        // Sidst tjekket + nedtælling til næste automatiske tjek
        const sidst = w.last_checked_iso ? `Sidst tjekket kl. ${bpKlokken(new Date(w.last_checked_iso), true)}` : 'Ikke tjekket endnu';
        const tjekLinje = venter
            ? `<div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.82em;margin-top:4px;">
                   <span data-bp-naeste="${w.id}" style="color:var(--color-accent);font-variant-numeric:tabular-nums;">${bpNaesteTjek[w.id] ? bpNedtaellingTekst(bpNaesteTjek[w.id]) : ''}</span>
                   <span style="opacity:0.7;"> · ${sidst}</span>
                   ${bpTjekBesked[w.id] ? `<span style="opacity:0.9;"> · ${escapeHtml(bpTjekBesked[w.id])}</span>` : ''}
               </div>`
            : '';

        const knapper = venter
            ? `<button onclick="bpTjekNu(${w.id}, this)" class="btn-primary btn-sm">Tjek nu</button>
               <button onclick="bpStopWatcher(${w.id})" class="btn-secondary btn-sm">Stop</button>`
            // Afsluttede rækker ("Kom aldrig", "Kunne ikke oprettes", "Holdkamp
            // oprettet") stod ellers i 12 timer uden mulighed for at fjerne dem.
            // Fjerner kun linjen her — en oprettet holdkamp ligger i sin egen tabel.
            : `<button onclick="bpStopWatcher(${w.id})" class="btn-secondary btn-sm"
                       title="Fjern linjen fra listen${w.status === 'oprettet' ? ' (selve holdkampen bevares)' : ''}">Fjern</button>`;

        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;
                            padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.06);">
                    <div style="min-width:0;">
                        <div class="tekst-primaer">${escapeHtml(w.team1_name || '?')} – ${escapeHtml(w.team2_name || '?')}</div>
                        <div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.84em;">${bpFormatStart(w.start_time_iso)}</div>
                        ${tjekLinje}
                        ${fejl}
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">${status}${knapper}</div>
                </div>`;
    }).join('');

    box.innerHTML = `
        <h4 style="color:var(--color-accent);margin-bottom:6px;font-size:0.95em;">Venter på holdsammensætning</h4>
        <p style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.84em;margin-bottom:8px;">
            Holdsedlen frigives en time før kampstart. Indtil da genlæses kamptidspunktet, så en flyttet kamp opdages:
            hver 6. time, hver 2. time det sidste døgn og hvert 30. minut de sidste 4 timer.
            Fra 59 min og 50 sek før start tjekkes der hvert 30. sekund i 10 minutter og derefter hvert 2. minut.
            Holdkampen oprettes, så snart holdsedlen er der. "Tjek nu" tjekker med det samme.
        </p>
        <div style="background:rgba(0,0,0,0.2);border-radius:8px;">${raekker}</div>`;
    box.style.display = 'block';
}

/** "Tjek nu": samme tjek som det automatiske, bare med det samme. */
async function bpTjekNu(id, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Tjekker…'; }
    try {
        const r = await api.checkHoldkampWatcher(id);
        const kl = bpKlokken(new Date(), true);
        bpTjekBesked[id] =
            r.udfald === 'oprettet'      ? '' :
            r.udfald === 'ikke_frigivet' ? `Ikke frigivet endnu (tjekket manuelt kl. ${kl})` :
            r.udfald === 'optaget'       ? 'Et tjek er allerede i gang' :
            r.udfald === 'fejl'          ? '' : '';
        await bpLoadWatchers();
        // Holdkampen er oprettet → vis den med det samme
        if (r.udfald === 'oprettet') { loadActiveHoldkamp(); startHoldkampPoll(); }
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke tjekke: ' + err.message);
        if (btn) { btn.disabled = false; btn.textContent = 'Tjek nu'; }
    }
}

// ── Log for holdkamp-køen (i bunden af Holdkamp-siden) ──
let bpVagtLogTekst = '';

async function bpLoadVagtLog() {
    const boks = document.getElementById('bpVagtLog');
    if (!boks) return;
    const filter = document.getElementById('bpVagtLogFilter');
    let data;
    try {
        data = await api.getHoldkampVagtLog(filter && filter.value);
    } catch (err) {
        boks.innerHTML = `<p class="tekst-fare">Loggen kunne ikke hentes: ${escapeHtml(err.message)}</p>`;
        return;
    }
    const d = data.diagnose || {};
    const kl = (ms) => new Date(ms).toLocaleString('da-DK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // Diagnose: kører vagten, og går databasens ur rigtigt?
    const ok = (t) => `<span class="hold-farve--1">${t}</span>`;
    const galt = (t) => `<span style="color:var(--color-danger-text, #ff6b7a);font-weight:600;">${t}</span>`;
    const vagtTekst = d.vagtSidstKoertSekSiden == null
        ? galt('har ikke kørt siden serveren startede')
        : d.vagtSidstKoertSekSiden <= 60 ? ok(`kørte for ${d.vagtSidstKoertSekSiden} sek. siden`)
        : galt(`kørte sidst for ${Math.round(d.vagtSidstKoertSekSiden / 60)} min. siden — den skal køre hvert 10. sekund`);
    const urTekst = d.databaseAfvigelseMin === 0 ? ok('går rigtigt (UTC)')
        : galt(`afviger ${d.databaseAfvigelseMin} min. fra UTC (tidszone ${escapeHtml(String(d.databaseTidszone))}) — kampe opgives for tidligt`);
    document.getElementById('bpVagtDiagnose').innerHTML =
        `Vagten ${vagtTekst} · Databasens ur ${urTekst} · Serverens tid ${kl(d.serverTid)}`;

    // Kampfilteret udfyldes ud fra de kampe, der står i loggen
    const log = data.log || [];
    if (filter && !filter.value) {
        const kampe = new Map();
        log.forEach(l => { if (l.watcher_id && !kampe.has(l.watcher_id)) kampe.set(l.watcher_id, l); });
        filter.innerHTML = '<option value="">Alle kampe</option>' + [...kampe.values()].map(l =>
            `<option value="${l.watcher_id}">${escapeHtml(l.team1_name ? `${l.team1_name} – ${l.team2_name}` : `kamp ${l.league_match_id}`)}</option>`
        ).join('');
    }

    const farve = { info: 'rgba(255,255,255,0.75)', advarsel: 'var(--color-warning, #ffb02e)', fejl: 'var(--color-danger,#d92c3f)' };
    const navn = (l) => l.team1_name ? `${l.team1_name} – ${l.team2_name}` : (l.league_match_id ? `kamp ${l.league_match_id}` : '');
    boks.innerHTML = log.length
        ? log.map(l => `
            <div style="display:grid;grid-template-columns:120px 1fr;gap:10px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,0.05);">
                <span style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-variant-numeric:tabular-nums;">${kl(l.tid_unix * 1000)}</span>
                <span style="color:${farve[l.niveau] || farve.info};">
                    ${navn(l) ? `<b style="color:var(--text-secondary, rgba(255, 255, 255, 0.78));font-weight:600;">${escapeHtml(navn(l))}:</b> ` : ''}${escapeHtml(l.besked)}
                </span>
            </div>`).join('')
        : '<p class="tekst-daempet">Ingen hændelser endnu. Loggen fyldes, når en kamp sættes i kø fra badmintonplayer.dk.</p>';

    // Tekstudgave til "Kopiér log" — med diagnosen øverst, så den kan sendes videre
    bpVagtLogTekst = [
        `Holdkamp-kø — log hentet ${kl(Date.now())}`,
        `Vagt sidst kørt: ${d.vagtSidstKoertSekSiden == null ? 'aldrig' : d.vagtSidstKoertSekSiden + ' sek. siden'}`,
        `Database: NOW ${d.databaseNu} / UTC ${d.databaseUtc} (afvigelse ${d.databaseAfvigelseMin} min, tidszone ${d.databaseTidszone})`,
        `Server: ${d.serverTid}`,
        '',
        ...log.map(l => `${kl(l.tid_unix * 1000)}  [${l.niveau}]  ${navn(l) ? navn(l) + ': ' : ''}${l.besked}`)
    ].join('\n');
}

async function bpKopierVagtLog(knap) {
    try {
        await navigator.clipboard.writeText(bpVagtLogTekst);
        const tekst = knap.textContent;
        knap.textContent = 'Kopieret ✓';
        setTimeout(() => { knap.textContent = tekst; }, 2000);
    } catch {
        showMessage('Kopiér log', 'Kopiering blev afvist af browseren. Markér teksten i loggen og kopiér manuelt.');
    }
}

async function bpStopWatcher(id) {
    const w = bpSidsteListe.find(x => x.id === id);
    const hvad = w ? `${w.team1_name || '?'} – ${w.team2_name || '?'}` : 'kampen';
    if (!await BadmintonUtils.confirmDialog('Stop overvågningen',
        `Stop med at holde øje med ${hvad}? Holdkampen bliver så ikke oprettet af sig selv, når holdsammensætningen kommer — du kan sætte linket i kø igen.`,
        { danger: true, okText: 'Stop overvågningen' })) return;
    try {
        await api.deleteHoldkampWatcher(id);
        delete bpTjekBesked[id];
        await bpLoadWatchers();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke fjerne overvågningen: ' + err.message);
    }
}

/** Holder listen frisk mens holdkamp-fanen er åben. */
function bpStartWatcherRefresh() {
    bpStopWatcherRefresh();
    bpLoadWatchers();
    bpWatcherTimer = synligInterval(() => {
        bpLoadWatchers();
        const logBoks = document.getElementById('bpVagtLogBoks');
        if (logBoks && logBoks.open) bpLoadVagtLog();
    }, 60000);
    bpWatcherTick = synligInterval(bpTikNedtaelling, 1000);
}

function bpStopWatcherRefresh() {
    if (bpWatcherTimer) { stopInterval(bpWatcherTimer); bpWatcherTimer = null; }
    if (bpWatcherTick) { stopInterval(bpWatcherTick); bpWatcherTick = null; }
}

function bpStatus(msg, type) {
    const el = document.getElementById('bpImportStatus');
    if (!msg) { el.style.display = 'none'; return; }
    el.textContent = msg;
    el.style.display = 'block';
    el.style.background = type === 'success' ? 'rgba(var(--color-win-rgb, 69, 209, 126),0.12)'
                        : type === 'error'   ? 'rgba(var(--color-danger-rgb, 217, 44, 63),0.12)'
                        :                      'rgba(var(--color-primary-rgb),0.18)';
    el.style.color     = type === 'success' ? 'var(--color-win, #45d17e)'
                        : type === 'error'   ? 'var(--color-danger, #d92c3f)'
                        :                      '#aaa';
    el.style.border    = type === 'success' ? '1px solid rgba(var(--color-win-rgb, 69, 209, 126),0.25)'
                        : type === 'error'   ? '1px solid rgba(var(--color-danger-rgb, 217, 44, 63),0.25)'
                        :                      '1px solid rgba(var(--color-primary-rgb),0.3)';
}

function bpRenderPreview(data) {
    const { team1Name, team2Name, games } = data;
    const preview = document.getElementById('bpImportPreview');

    const inpStyle = 'width:100%;padding:8px;background:var(--color-bg-dark);color:var(--text-primary, #eaeaea);border:1px solid var(--color-primary);border-radius:4px;margin-bottom:4px;box-sizing:border-box;';

    const counts = {};
    const gameRows = games.map((g, i) => {
        counts[g.category] = (counts[g.category] || 0) + 1;
        const label = escapeHtml(HoldkampFormater.kategoriNavn(g.category, counts[g.category]));
        const isDoubles = DOUBLES_CATEGORIES.includes(g.category);
        const inp = (id, val, ph) =>
            `<input type="text" id="bp_${id}_${i}" value="${escapeHtml(val || '')}" placeholder="${ph}" style="${inpStyle}">`;

        return `<div style="background:rgba(var(--color-primary-rgb),0.1);border-radius:8px;padding:14px;margin-bottom:8px;">
            <div class="opsaetning-kort__titel">${label}</div>
            <div class="gitter-2">
                <div>
                    <div class="hold-navn hold-navn--1">${escapeHtml(team1Name)}</div>
                    ${inp('t1p1', g.team1Player1, 'Spiller')}
                    ${isDoubles ? inp('t1p2', g.team1Player2, 'Makker') : ''}
                </div>
                <div>
                    <div class="hold-navn hold-navn--2">${escapeHtml(team2Name)}</div>
                    ${inp('t2p1', g.team2Player1, 'Spiller')}
                    ${isDoubles ? inp('t2p2', g.team2Player2, 'Makker') : ''}
                </div>
            </div>
        </div>`;
    }).join('');

    preview.innerHTML = `
        <div style="background:rgba(255,255,255,0.03);border:1px solid var(--color-primary);border-radius:10px;padding:20px;">
            <div class="admin-panel-head bp-gennemse-head">
                <div>
                    <h4 style="color:var(--text-primary, #eaeaea);margin-bottom:6px;">Gennemse og ret inden oprettelse</h4>
                    <div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.88em;">Format: ${escapeHtml(HOLDKAMP_FORMATS[data.format]?.name || 'ukendt — oprettes med kampene som de står på holdsedlen')}</div>
                </div>
                <!-- Samme knap i toppen, så man ikke skal rulle forbi alle delkampe -->
                <button onclick="bpCreate()" type="button" class="btn-primary bp-opret-knap nowrap">Opret Holdkamp</button>
            </div>
            <div class="gitter-2 luft-under-18">
                <div>
                    <label class="tekst-daempet tekst-mindre">Hold 1</label>
                    <input id="bp_team1" value="${escapeHtml(team1Name)}" class="admin-input admin-input--hold1 luft-over-4">
                </div>
                <div>
                    <label class="tekst-daempet tekst-mindre">Hold 2</label>
                    <input id="bp_team2" value="${escapeHtml(team2Name)}" class="admin-input admin-input--hold2 luft-over-4">
                </div>
            </div>
            <label class="toggle-label">
                <input type="checkbox" id="bp_ungdom" ${data.ungdom ? 'checked' : ''}>
                <span class="toggle-text">Ungdomsholdkamp (spillere under 18)${data.aldersgruppe ? ` — rækken er ${escapeHtml(data.aldersgruppe)} på badmintonplayer.dk` : ''}</span>
            </label>
            <div class="toggle-hint luft-under-18">Sendes ikke automatisk på livestream — Badminton Danmark og DIF anbefaler ikke livestream af børn og unge. Kampen kan stadig startes med vilje fra tabletten.</div>
            ${gameRows}
            <button onclick="bpCreate()" id="bpCreateBtn" type="button" class="btn-primary btn-lg btn-block luft-over-8 bp-opret-knap">
                Opret Holdkamp
            </button>
        </div>`;

    // Store original game structure for bpCreate
    preview.dataset.games   = JSON.stringify(games);
    preview.dataset.format  = data.format;
    preview.dataset.kilde   = data.sourceMatchId || '';
    preview.style.display   = 'block';

    // Scroll to preview
    preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Et ekstra klik (eller dobbeltklik), mens holdkampen oprettes, gør intet (nr. 45)
let bpOpretter = false;

async function bpCreate() {
    if (bpOpretter) return;
    const preview  = document.getElementById('bpImportPreview');
    const games    = JSON.parse(preview.dataset.games);
    const format   = preview.dataset.format;
    const team1Name = document.getElementById('bp_team1').value.trim();
    const team2Name = document.getElementById('bp_team2').value.trim();

    if (!team1Name || !team2Name) {
        showMessage('Mangler oplysninger', 'Udfyld venligst begge holdnavne.');
        return;
    }

    const gamesData = games.map((g, i) => {
        const isDoubles = DOUBLES_CATEGORIES.includes(g.category);
        return {
            category:     g.category,
            team1Player1: document.getElementById(`bp_t1p1_${i}`)?.value.trim() || '',
            team1Player2: isDoubles ? (document.getElementById(`bp_t1p2_${i}`)?.value.trim() || '') : '',
            team2Player1: document.getElementById(`bp_t2p1_${i}`)?.value.trim() || '',
            team2Player2: isDoubles ? (document.getElementById(`bp_t2p2_${i}`)?.value.trim() || '') : '',
        };
    });

    const knapper = document.querySelectorAll('#bpImportPreview .bp-opret-knap');
    bpOpretter = true;
    knapper.forEach(k => { k.disabled = true; k.textContent = 'Opretter …'; });
    try {
        const sourceMatchId = preview.dataset.kilde || undefined;
        const ungdom = !!document.getElementById('bp_ungdom')?.checked;
        await api.createTeamMatch({ format, team1Name, team2Name, games: gamesData, sourceMatchId, ungdom });
        // Reset import section
        document.getElementById('bpImportUrl').value = '';
        preview.style.display = 'none';
        bpStatus('', '');
        // Reload active holdkamp view
        await loadActiveHoldkamp();
    } catch (err) {
        if (err.status === 409) {
            showMessage(err.body?.code === 'holdkamp_findes' ? 'Holdkampen findes allerede' : 'Kan ikke oprette holdkamp', err.message);
        } else {
            showMessage('Fejl', 'Kunne ikke oprette holdkamp: ' + err.message);
        }
    } finally {
        bpOpretter = false;
        knapper.forEach(k => { k.disabled = false; k.textContent = 'Opret Holdkamp'; });
    }
}

// ==================== TOURNAMENT (Planlagte kampe) ====================

let tournamentRefreshTimer = null;
let tournamentAutocompleteSetupIds = new Set();
// Match-IDs som er åbnet i inline-edit-mode. Re-render bevarer denne tilstand.
let editingTournamentMatchIds = new Set();

async function showTournament() {
    hideAllSections();
    document.getElementById('tournamentSection').style.display = 'block';
    setNavActive('tournament');
    history.replaceState(null, '', '#tournament');
    await loadActiveTournaments();
    if (!tournamentRefreshTimer) {
        tournamentRefreshTimer = synligInterval(loadActiveTournaments, 3000);
    }
}

function stopTournamentRefresh() {
    kcFuld(false);                  // kontrolcenterets fulde bredde gælder kun Turnering-siden
    if (tournamentRefreshTimer) {
        stopInterval(tournamentRefreshTimer);
        tournamentRefreshTimer = null;
    }
}

async function loadActiveTournaments() {
    try {
        const [tournaments, activeTeamMatch, gameStates] = await Promise.all([
            api.getActiveTournaments(),
            api.getActiveTeamMatch(),
            api.getAllGameStates().catch(() => [])
        ]);
        if (turneringBaneAntal == null) {
            try { turneringBaneAntal = (await api.getSettings()).courtCount || 0; } catch (e) { /* prøv igen næste gang */ }
        }
        turneringOptagneBaner = optagneBaner(tournaments, gameStates);
        // Kontrolcenterets banetavle (admin-turnering.js)
        kcGameStates = gameStates || [];
        if (tournaments && tournaments.length) await kcHentKamera();

        const createForm = document.getElementById('createTournamentForm');
        const tsImportForm = document.getElementById('tsImportForm');
        const container = document.getElementById('activeTournamentsContainer');

        // Aktiv holdkamp blokerer oprettelse af ny turnering — men hvis der allerede
        // findes aktive turneringer vises de stadig (de skal kunne administreres til ende).
        if (activeTeamMatch && (!tournaments || tournaments.length === 0)) {
            if (createForm) createForm.style.display = 'none';
            if (tsImportForm) tsImportForm.style.display = 'none';
            renderTournamentBlocker(activeTeamMatch);
            if (container) container.innerHTML = '';
            return;
        }

        // Skjul blocker hvis tilstanden er normal igen
        renderTournamentBlocker(null);
        // Med en turnering i gang fylder kontrolcenteret skærmen — "Opret" og
        // "Importér" vises kun, når admin beder om dem (⋯ i kontrolcenteret)
        const visOpret = !activeTeamMatch && (!(tournaments && tournaments.length) || kcOpretAaben);
        if (createForm) createForm.style.display = visOpret ? 'block' : 'none';
        if (tsImportForm) tsImportForm.style.display = visOpret ? 'block' : 'none';

        // Spring re-render over hvis brugeren skriver i et input i turnerings-sektionen.
        // Vigtigt: tjek KUN for input/textarea — ellers blokerer et fokuseret button
        // (efter klik på "Tilføj kamp" eller "Slet") også re-render.
        const active = document.activeElement;
        // Undtagen søgefeltet over kamplisten — det genskabes med fokus og markør.
        // Valglister (banevælgeren og filtrene "Alle rækker"/"Ikke færdige") må heller
        // ikke genskabes, mens de er åbne — så lukker de efter 2-3 sek. Filtrene slipper
        // selv fokus, når man har valgt, så opdateringen går i gang igen.
        if (container && active && container.contains(active) &&
            (((active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
              !active.classList.contains('turnering-filter__soeg')) ||
             active.tagName === 'SELECT')) {
            return;
        }

        await refreshAdminPlayerLogoData();
        renderTournaments(tournaments);
    } catch (error) {
        console.error('Failed to load tournaments:', error);
    }
}

function renderTournamentBlocker(activeTeamMatch) {
    let blocker = document.getElementById('tournamentBlocker');
    if (!activeTeamMatch) {
        if (blocker) blocker.remove();
        return;
    }
    if (!blocker) {
        blocker = document.createElement('div');
        blocker.id = 'tournamentBlocker';
        blocker.className = 'advarsel-boks';
        const section = document.getElementById('tournamentSection');
        const headerWrap = section.querySelector('div');
        headerWrap.insertAdjacentElement('afterend', blocker);
    }
    blocker.innerHTML = `
        <h3>${Ikon('advarsel')} Aktiv holdkamp findes</h3>
        <p>
            Du har en aktiv holdkamp: <strong>${escapeHtml(activeTeamMatch.team1_name)} vs ${escapeHtml(activeTeamMatch.team2_name)}</strong>.<br>
            Du kan kun have én aktiv holdkamp ELLER turnering ad gangen. Afslut eller slet holdkampen først.
        </p>
        <a href="#holdkamp" onclick="event.preventDefault(); showHoldkamp();" class="btn-primary">Gå til Holdkamp</a>
    `;
}

async function handleCreateTournament() {
    const input = document.getElementById('tournamentNameInput');
    const name = input.value.trim();
    if (!name) {
        showMessage('Fejl', 'Indtast et navn til turneringen');
        return;
    }
    try {
        await api.createTournament(name);
        input.value = '';
        await loadActiveTournaments();
    } catch (err) {
        // 409: backend afviste fordi en holdkamp er aktiv — vis dens besked direkte
        if (err.status === 409) {
            showMessage('Kan ikke oprette turnering', err.message);
        } else {
            showMessage('Fejl', 'Kunne ikke oprette turnering: ' + (err.message || err));
        }
    }
}

// Bevarer åbne "tilføj kamp"-forms mellem refresh så brugerens input ikke forsvinder.
// Map<tournamentId, { label, doubles, p1, p2, p3, p4 }>
const tournamentDraftState = new Map();
// Det, der er tastet i "Rediger kamp", pr. kamp-id (nr. 45): listen tegnes forfra
// hvert 3. sekund, og uden fokus i et felt (klik på et autoforslag, rul på siden)
// stod kampens gemte navne der igen bagefter.
const tournamentEditDrafts = new Map();
const TE_FELTER = ['label', 's1p1', 's1p2', 's2p1', 's2p2'];

// Turneringer der lige nu opdateres fra Tournament Software (Set<string tournamentId>).
// Bruges til at deaktivere knappen + genanvende "Opdaterer…"-tilstand efter 3-sek auto-refresh.
const tournamentSyncInProgress = new Set();

// Genhent TS-data og opdatér turneringen. Opdaterer pending-kampe automatisk og viser
// eventuelle nye TS-kampe i en bekræftelses-liste før de tilføjes.
async function handleSyncTournament(tournamentId, tournamentName) {
    const key = String(tournamentId);
    if (tournamentSyncInProgress.has(key)) return; // allerede i gang
    tournamentSyncInProgress.add(key);

    const btn = document.getElementById(`t${tournamentId}_syncBtn`);
    if (btn) { btn.disabled = true; btn.textContent = '↻ Opdaterer…'; }

    try {
        const res = await api.syncTournamentImport(tournamentId);
        const candidates = res.newCandidates || [];
        const added = res.added || 0;
        const summary = `Opdaterede navne: <strong>${res.updated}</strong><br>`
            + `Automatisk tilføjede kampe: <strong>${added}</strong><br>`
            + `Uændrede: <strong>${res.unchanged}</strong><br>`
            + `Sprunget over (aktive/afsluttede): <strong>${res.skipped}</strong><br>`
            + `Nye kampe i ny kategori: <strong>${candidates.length}</strong>`;

        await loadActiveTournaments(); // vis de opdaterede navne med det samme

        // Kun genuint nye kategorier (draw vi ikke tracker) kræver godkendelse —
        // navne-fills og bracket-progression (fx semifinaler) er allerede tilføjet
        if (candidates.length > 0) {
            showNewMatchCandidates(tournamentId, candidates, summary);
        } else {
            showMessage('Opdatering færdig', '', [{ text: 'OK', style: 'primary' }], { bodyHtml: summary });
        }
    } catch (err) {
        const msg = err.status === 409
            ? (err.message || 'Opdatering kører allerede.')
            : ('Kunne ikke opdatere: ' + (err.message || err));
        showMessage('Fejl', msg);
    } finally {
        tournamentSyncInProgress.delete(key);
        const b = document.getElementById(`t${tournamentId}_syncBtn`);
        if (b) { b.disabled = false; b.textContent = '↻ Opdater fra Tournament Software'; }
    }
}

// ==================== AUTO-OPDATERING FRA TOURNAMENT SOFTWARE ====================
// Flueben pr. turnering ("Auto-opdater hvert 2. minut", default FRA). Flaget
// gemmes i databasen, og selve opdateringen kører i BACKENDens scheduler hvert
// 2. minut — den fortsætter altså selv om admin-siden/browseren lukkes.
// Nye TS-kampe tilføjes aldrig automatisk; statuslinjen viser når der ligger
// nogle, og de bekræftes via den manuelle Opdater-knap som hidtil.

async function toggleTournamentAutoSync(tournamentId, checkbox) {
    const enabled = checkbox.checked;
    try {
        await api.setTournamentAutoSync(tournamentId, enabled);
    } catch (err) {
        checkbox.checked = !enabled; // rul UI'et tilbage — serveren afviste
        showMessage('Fejl', 'Kunne ikke ændre auto-opdatering: ' + (err.message || err));
    }
}

// Lille statuslinje under sync-knappen: seneste auto-kørsel. Navne-fills og
// bracket-progression (semifinaler mv.) tilføjes automatisk; kun genuint nye
// kategorier kræver manuel godkendelse og nævnes med en orange note.
function autoSyncStatusHtml(t) {
    if (!t.auto_sync) return '';
    const s = t.autoSyncStatus;
    if (!s) return `<div class="status-linje">Auto-opdatering aktiv — venter på første kørsel…</div>`;
    const kl = (ms) => new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    // Pauser (serveren skåner Tournament Software) — "Opdater"-knappen virker altid
    if (s.pause === 'nat') return `<div class="status-linje">Auto-opdatering holder pause om natten (kl. 22–7)</div>`;
    if (s.pause === 'slut') return `<div class="status-linje">Turneringens dage er ovre — auto-opdatering holder pause</div>`;
    if (!s.at) return `<div class="status-linje">Auto-opdatering aktiv — venter på første kørsel…</div>`;
    const time = kl(s.at);
    if (s.error) {
        const igen = s.naeste ? `prøver igen kl. ${kl(s.naeste)}` : 'prøver igen om lidt';
        return `<div class="status-linje status-linje--fejl">Auto-opdatering fejlede kl. ${time} — ${igen}</div>`;
    }
    const added = s.added > 0 ? ` · ${s.added} nye kampe tilføjet` : '';
    const candidates = s.newCandidates > 0
        ? ` · <span class="tekst-advarsel fed">${s.newCandidates} kampe i ny kategori — tryk Opdater for at tilføje</span>`
        : '';
    const udenfor = s.pause === 'udenfor' && s.naeste ? ` · ikke en turneringsdag, næste kl. ${kl(s.naeste)}` : '';
    return `<div class="status-linje">Auto-opdateret kl. ${time}${added}${candidates}${udenfor}</div>`;
}

// Holder kandidaterne for det åbne bekræftelses-modal så "Tilføj valgte" kan finde dem.
let pendingSyncCandidates = [];

// Vis nye TS-kampe i en checkbox-liste (samme stil som import-preview) til bekræftelse.
function showNewMatchCandidates(tournamentId, candidates, summaryHtml) {
    pendingSyncCandidates = candidates;
    const rows = candidates.map((m, idx) => {
        const side1 = m.doubles
            ? `${m.side1Player1 || '?'}${m.side1Player2 ? ' & ' + m.side1Player2 : ''}`
            : (m.side1Player1 || '?');
        const side2 = m.doubles
            ? `${m.side2Player1 || '?'}${m.side2Player2 ? ' & ' + m.side2Player2 : ''}`
            : (m.side2Player1 || '?');
        const dayBadge = m.dayLabel ? `<span class="maerke maerke--neutral">${escapeHtml(m.dayLabel)}</span>` : '';
        const catBadge = m.label ? `<span class="maerke maerke--kategori">${escapeHtml(m.label)}</span>` : '';
        return `<label class="vaelg-raekke">
            <input type="checkbox" class="sync-cand-check afkrydsning-boks" data-idx="${idx}" checked>
            ${dayBadge}${catBadge}
            <span class="kamp-raekke__navne tekst-mindre">${escapeHtml(side1)} <span class="tekst-daempet">vs</span> ${escapeHtml(side2)}</span>
        </label>`;
    }).join('');

    const bodyHtml = `
        <div class="tekst-venstre">
            <div class="tekst-sekundaer luft-under-12">${summaryHtml}</div>
            <div class="felt-overskrift">Nye kampe på Tournament Software — vælg hvilke der skal tilføjes:</div>
            <div class="rulle-liste">${rows}</div>
        </div>`;

    showMessage('Opdatering færdig', '', [
        { text: 'Tilføj valgte', style: 'primary', callback: () => addSelectedNewCandidates(tournamentId) },
        { text: 'Spring over', style: 'secondary' }
    ], { bodyHtml });
}

async function addSelectedNewCandidates(tournamentId) {
    // Checkbox-noderne lever stadig i message-overlayet (hideMessage skjuler kun).
    const checks = Array.from(document.querySelectorAll('.sync-cand-check')).filter(cb => cb.checked);
    const selected = checks
        .map(cb => pendingSyncCandidates[parseInt(cb.getAttribute('data-idx'), 10)])
        .filter(Boolean)
        .map(m => ({
            label: m.label,
            doubles: !!m.doubles,
            sourceMatchId: m.sourceMatchId || null,
            plannedAt: m.plannedAt || '',
            tsStatus: m.tsStatus || '',
            tsWinner: m.tsWinner || null,
            tsSets: m.tsSets || [],
            side1Player1: m.side1Player1, side1Player2: m.side1Player2,
            side2Player1: m.side2Player1, side2Player2: m.side2Player2
        }));
    pendingSyncCandidates = [];
    if (selected.length === 0) return;
    try {
        await api.addTournamentMatchesBulk(tournamentId, selected);
        await loadActiveTournaments();
        showMessage('Tilføjet', `${selected.length} nye kampe blev tilføjet til turneringen.`);
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke tilføje kampe: ' + (err.message || err));
    }
}

function captureTournamentDrafts() {
    document.querySelectorAll('[data-turnering-resultat]').forEach(form => {
        const id = Number(form.getAttribute('data-turnering-resultat'));
        if (turneringResultatAaben.has(id)) turneringResultatKladde.set(id, laesTurneringResultat(id));
    });
    document.querySelectorAll('[data-tournament-edit]').forEach(form => {
        const id = Number(form.getAttribute('data-tournament-edit'));
        if (!editingTournamentMatchIds.has(id)) return;
        const draft = { doubles: !!form.querySelector(`#te_${id}_doubles`)?.checked };
        TE_FELTER.forEach(f => { draft[f] = form.querySelector(`#te_${id}_${f}`)?.value ?? ''; });
        tournamentEditDrafts.set(id, draft);
    });
    document.querySelectorAll('[data-tournament-add-form]').forEach(form => {
        const tId = form.getAttribute('data-tournament-add-form');
        const draft = {
            label: form.querySelector(`#t${tId}_label`)?.value || '',
            doubles: form.querySelector(`#t${tId}_doubles`)?.checked || false,
            p1: form.querySelector(`#t${tId}_side1p1`)?.value || '',
            p2: form.querySelector(`#t${tId}_side1p2`)?.value || '',
            p3: form.querySelector(`#t${tId}_side2p1`)?.value || '',
            p4: form.querySelector(`#t${tId}_side2p2`)?.value || ''
        };
        if (draft.label || draft.p1 || draft.p2 || draft.p3 || draft.p4) {
            tournamentDraftState.set(tId, draft);
        }
    });
}

// De viste turneringer — bekræftelserne navngiver kampen, der slettes
let sidsteTurneringer = [];

// "Herresingle 1: A – B" eller "A – B"
function turneringskampBetegnelse(tournamentId, matchId) {
    const t = sidsteTurneringer.find(x => x.id === tournamentId);
    const m = t && (t.matches || []).find(x => x.id === matchId);
    if (!m) return 'på listen';
    const side = (a, b) => [a, b].filter(Boolean).join(' / ') || '?';
    const navne = `${side(m.side1_player1, m.side1_player2)} – ${side(m.side2_player1, m.side2_player2)}`;
    return m.label ? `"${m.label}": ${navne}` : navne;
}

function renderTournaments(tournaments) {
    captureTournamentDrafts();
    sidsteTurneringer = tournaments || [];

    const container = document.getElementById('activeTournamentsContainer');
    if (!container) return;

    if (!tournaments || tournaments.length === 0) {
        kcFuld(false);
        container.innerHTML = '<p class="tom-tekst">Ingen aktive turneringer. Opret en ovenfor for at komme i gang.</p>';
        return;
    }

    // Søgefeltet over kamplisten må gerne have fokus under genoptegningen —
    // fokus og markøren sættes tilbage bagefter
    const fokus = document.activeElement;
    const fokusId = fokus && fokus.classList && fokus.classList.contains('turnering-filter__soeg') ? fokus.id : null;
    const markoer = fokusId ? [fokus.selectionStart, fokus.selectionEnd] : null;

    // Kontrolcenteret (admin-turnering.js): tegnes kun om, når noget er ændret,
    // og ikke mens en menu er åben — så er der heller intet at binde igen
    const iGang = spillereIGang(tournaments);
    kcFuld(true);
    if (!kcTegn(container, tournaments, iGang)) return;

    if (fokusId) {
        const el = document.getElementById(fokusId);
        if (el) { el.focus(); try { el.setSelectionRange(markoer[0], markoer[1]); } catch (e) { /* type=search */ } }
    }

    // DOM-elementer er lige genskabt — gamle autocomplete-listeners er bundet til
    // forsvundne nodes. Nulstil cachen så bind sker på de NYE input-elementer.
    tournamentAutocompleteSetupIds.clear();

    // Re-attach event listeners + autocomplete on the newly rendered forms
    tournaments.forEach(t => {
        const addBtn = document.getElementById(`t${t.id}_addBtn`);
        if (addBtn) addBtn.addEventListener('click', () => addTournamentMatchFromForm(t.id));

        const doublesToggle = document.getElementById(`t${t.id}_doubles`);
        if (doublesToggle) doublesToggle.addEventListener('change', () => toggleTournamentDoublesUI(t.id));
        toggleTournamentDoublesUI(t.id);

        const syncBtn = document.getElementById(`t${t.id}_syncBtn`);
        if (syncBtn) {
            syncBtn.addEventListener('click', () => handleSyncTournament(t.id, t.name));
            // Genanvend "Opdaterer…"-tilstand hvis 3-sek auto-refresh genskabte knappen midt i et kald
            if (tournamentSyncInProgress.has(String(t.id))) {
                syncBtn.disabled = true;
                syncBtn.textContent = '↻ Opdaterer…';
            }
        }

        // Auto-opdaterings-flueben: afspejler server-flaget (auto_sync i DB)
        const autoSyncCheck = document.getElementById(`t${t.id}_autoSync`);
        if (autoSyncCheck) {
            autoSyncCheck.addEventListener('change', () => toggleTournamentAutoSync(t.id, autoSyncCheck));
        }

        const finishBtn = document.getElementById(`t${t.id}_finishBtn`);
        if (finishBtn) finishBtn.addEventListener('click', () => handleFinishTournament(t.id, t.name));

        const deleteBtn = document.getElementById(`t${t.id}_deleteBtn`);
        if (deleteBtn) deleteBtn.addEventListener('click', () => handleDeleteTournament(t.id, t.name));

        // Setup autocomplete én gang per input — undgå dobbelt-binding ved refresh
        ['side1p1', 'side1p2', 'side2p1', 'side2p2'].forEach(slot => {
            const inputId = `t${t.id}_${slot}`;
            if (!tournamentAutocompleteSetupIds.has(inputId)) {
                setupPlayerNameAutocomplete(inputId,
                    (term) => turneringSpillerForslag(t.id, term, `t${t.id}_label`));
                tournamentAutocompleteSetupIds.add(inputId);
            }
        });

        // Setup edit-form inputs for kampe i edit-mode i denne turnering
        for (const m of (t.matches || [])) {
            if (!editingTournamentMatchIds.has(m.id)) continue;

            // Det tastede står der igen efter genoptegningen
            const editDraft = tournamentEditDrafts.get(m.id);
            if (editDraft) {
                TE_FELTER.forEach(f => {
                    const el = document.getElementById(`te_${m.id}_${f}`);
                    if (el) el.value = editDraft[f];
                });
                const d = document.getElementById(`te_${m.id}_doubles`);
                if (d) d.checked = editDraft.doubles;
                toggleEditMatchDoublesUI(m.id);
            }

            const editDoublesEl = document.getElementById(`te_${m.id}_doubles`);
            if (editDoublesEl) editDoublesEl.addEventListener('change', () => toggleEditMatchDoublesUI(m.id));

            ['s1p1', 's1p2', 's2p1', 's2p2'].forEach(slot => {
                const inputId = `te_${m.id}_${slot}`;
                if (!tournamentAutocompleteSetupIds.has(inputId)) {
                    setupPlayerNameAutocomplete(inputId,
                        (term) => turneringSpillerForslag(t.id, term, `te_${m.id}_label`));
                    tournamentAutocompleteSetupIds.add(inputId);
                }
            });
        }

        // Genskab draft hvis brugeren havde påbegyndt input før refresh
        const draft = tournamentDraftState.get(String(t.id));
        if (draft) {
            const labelEl = document.getElementById(`t${t.id}_label`);
            const doublesEl = document.getElementById(`t${t.id}_doubles`);
            if (labelEl) labelEl.value = draft.label;
            if (doublesEl) doublesEl.checked = draft.doubles;
            const p1 = document.getElementById(`t${t.id}_side1p1`);
            const p2 = document.getElementById(`t${t.id}_side1p2`);
            const p3 = document.getElementById(`t${t.id}_side2p1`);
            const p4 = document.getElementById(`t${t.id}_side2p2`);
            if (p1) p1.value = draft.p1;
            if (p2) p2.value = draft.p2;
            if (p3) p3.value = draft.p3;
            if (p4) p4.value = draft.p4;
            toggleTournamentDoublesUI(t.id);
        }
    });
}

function renderTournamentMatchEditForm(tournamentId, m) {
    const isActive = m.status === 'active';
    const warningHtml = isActive
        ? `<div class="advarsel-boks advarsel-boks--lille tekst-lille tekst-advarsel">${Ikon('advarsel')} Kampen er i gang på Bane ${baneNavnAdmin(m.court_number)}. Navneændringer pusher til banen indenfor 5 sekunder.</div>`
        : '';
    return `
        <div data-tournament-edit="${m.id}" class="formular-boks formular-boks--kant">
            ${warningHtml}
            <div class="gitter-felt-tjek">
                <input type="text" id="te_${m.id}_label" value="${escapeHtml(m.label || '')}" placeholder="Label (valgfri)" class="admin-input admin-input--sm">
                <label class="afkrydsning">
                    <input type="checkbox" id="te_${m.id}_doubles" ${m.doubles ? 'checked' : ''} class="afkrydsning-boks">
                    Double
                </label>
            </div>
            <div class="gitter-2 luft-under-12">
                <div>
                    <label class="felt-etiket">Side 1 – spiller 1</label>
                    <input type="text" id="te_${m.id}_s1p1" value="${escapeHtml(m.side1_player1 || '')}" placeholder="Spillernavn" class="admin-input admin-input--sm">
                </div>
                <div>
                    <label class="felt-etiket">Side 2 – spiller 1</label>
                    <input type="text" id="te_${m.id}_s2p1" value="${escapeHtml(m.side2_player1 || '')}" placeholder="Spillernavn" class="admin-input admin-input--sm">
                </div>
                <div id="te_${m.id}_s1p2_wrap" style="display:${m.doubles ? 'block' : 'none'};">
                    <label class="felt-etiket">Side 1 – makker</label>
                    <input type="text" id="te_${m.id}_s1p2" value="${escapeHtml(m.side1_player2 || '')}" placeholder="Makker" class="admin-input admin-input--sm">
                </div>
                <div id="te_${m.id}_s2p2_wrap" style="display:${m.doubles ? 'block' : 'none'};">
                    <label class="felt-etiket">Side 2 – makker</label>
                    <input type="text" id="te_${m.id}_s2p2" value="${escapeHtml(m.side2_player2 || '')}" placeholder="Makker" class="admin-input admin-input--sm">
                </div>
            </div>
            <div class="raekke">
                <button onclick="saveEditTournamentMatch(${tournamentId}, ${m.id})" class="btn-primary">Gem</button>
                <button onclick="cancelEditTournamentMatch(${m.id})" class="btn-secondary">Annuller</button>
            </div>
        </div>
    `;
}

function toggleTournamentDoublesUI(tournamentId) {
    const doublesEl = document.getElementById(`t${tournamentId}_doubles`);
    const isDoubles = !!doublesEl?.checked;
    const wrap1 = document.getElementById(`t${tournamentId}_side1p2_wrap`);
    const wrap2 = document.getElementById(`t${tournamentId}_side2p2_wrap`);
    if (wrap1) wrap1.style.display = isDoubles ? 'block' : 'none';
    if (wrap2) wrap2.style.display = isDoubles ? 'block' : 'none';
}

async function addTournamentMatchFromForm(tournamentId) {
    const label = document.getElementById(`t${tournamentId}_label`)?.value.trim() || '';
    const doubles = !!document.getElementById(`t${tournamentId}_doubles`)?.checked;
    const side1Player1 = document.getElementById(`t${tournamentId}_side1p1`)?.value.trim() || '';
    const side1Player2 = doubles ? (document.getElementById(`t${tournamentId}_side1p2`)?.value.trim() || '') : '';
    const side2Player1 = document.getElementById(`t${tournamentId}_side2p1`)?.value.trim() || '';
    const side2Player2 = doubles ? (document.getElementById(`t${tournamentId}_side2p2`)?.value.trim() || '') : '';

    if (!side1Player1 || !side2Player1) {
        showMessage('Fejl', 'Begge sider skal mindst have spiller 1 udfyldt');
        return;
    }
    if (doubles && (!side1Player2 || !side2Player2)) {
        showMessage('Fejl', 'For double skal alle 4 spillerfelter udfyldes');
        return;
    }

    try {
        await api.addTournamentMatch(tournamentId, {
            label, doubles, side1Player1, side1Player2, side2Player1, side2Player2
        });
        tournamentDraftState.delete(String(tournamentId));
        kcEfterTilfoej(tournamentId);        // kontrolcenterets dialog lukker
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke tilføje kamp: ' + (err.message || err));
    }
}

async function confirmDeleteTournamentMatch(tournamentId, matchId) {
    if (!await BadmintonUtils.confirmDialog('Slet kamp', `Slet kampen ${turneringskampBetegnelse(tournamentId, matchId)}?`, { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteTournamentMatch(tournamentId, matchId);
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke slette kamp: ' + (err.message || err));
    }
}

async function handleFinishTournament(tournamentId, name) {
    if (!await BadmintonUtils.confirmDialog('Afslut turnering', `Afslut turneringen "${name}"? Den flyttes til historikken.`, { okText: 'Afslut' })) return;
    try {
        await api.finishTournament(tournamentId);
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke afslutte turnering: ' + (err.message || err));
    }
}

async function handleDeleteTournament(tournamentId, name) {
    if (!await BadmintonUtils.confirmDialog('Slet turnering', `Slet turneringen "${name}" og alle dens kampe? Dette kan ikke fortrydes.`, { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteTournament(tournamentId);
        tournamentDraftState.delete(String(tournamentId));
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke slette turnering: ' + (err.message || err));
    }
}

function startEditTournamentMatch(tournamentId, matchId) {
    editingTournamentMatchIds.add(matchId);
    loadActiveTournaments();
}

function cancelEditTournamentMatch(matchId) {
    editingTournamentMatchIds.delete(matchId);
    tournamentEditDrafts.delete(matchId);
    loadActiveTournaments();
}

function toggleEditMatchDoublesUI(matchId) {
    const doublesEl = document.getElementById(`te_${matchId}_doubles`);
    const isDoubles = !!doublesEl?.checked;
    const wrap1 = document.getElementById(`te_${matchId}_s1p2_wrap`);
    const wrap2 = document.getElementById(`te_${matchId}_s2p2_wrap`);
    if (wrap1) wrap1.style.display = isDoubles ? 'block' : 'none';
    if (wrap2) wrap2.style.display = isDoubles ? 'block' : 'none';
}

async function saveEditTournamentMatch(tournamentId, matchId) {
    const label = document.getElementById(`te_${matchId}_label`)?.value.trim() || '';
    const doubles = !!document.getElementById(`te_${matchId}_doubles`)?.checked;
    const side1Player1 = document.getElementById(`te_${matchId}_s1p1`)?.value.trim() || '';
    const side1Player2 = doubles ? (document.getElementById(`te_${matchId}_s1p2`)?.value.trim() || '') : '';
    const side2Player1 = document.getElementById(`te_${matchId}_s2p1`)?.value.trim() || '';
    const side2Player2 = doubles ? (document.getElementById(`te_${matchId}_s2p2`)?.value.trim() || '') : '';

    try {
        await api.updateTournamentMatch(tournamentId, matchId, {
            label, doubles,
            side1Player1, side1Player2,
            side2Player1, side2Player2
        });
        editingTournamentMatchIds.delete(matchId);
        tournamentEditDrafts.delete(matchId);
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke gemme ændringer: ' + (err.message || err));
    }
}

// ==================== TOURNAMENT IMPORT (tournamentsoftware.com) ====================

// Holder den seneste preview-data så confirm-knappen kan finde de valgte kampe igen.
let tsImportData = null;

function tsImportStatus(text, type) {
    const el = document.getElementById('tsImportStatus');
    if (!el) return;
    if (!text) {
        el.style.display = 'none';
        return;
    }
    const colors = {
        info: { bg: 'rgba(var(--color-info-rgb, 52, 152, 219),0.15)', border: 'var(--color-info, #3498db)', text: 'var(--color-info-text, #7fc7f0)' },
        success: { bg: 'rgba(var(--color-win-rgb, 69, 209, 126),0.15)', border: 'var(--color-win, #45d17e)', text: '#90df93' },
        error: { bg: 'rgba(var(--color-danger-rgb, 217, 44, 63),0.15)', border: 'var(--color-danger, #d92c3f)', text: '#f0867a' }
    };
    const c = colors[type] || colors.info;
    el.style.display = 'block';
    el.style.background = c.bg;
    el.style.border = `1px solid ${c.border}`;
    el.style.color = c.text;
    el.textContent = text;
}

// Render en progressbar i import-status-boksen. total<=0 => vis kun label (fx mens
// turneringsdata hentes, før antal klubber er kendt).
function tsImportProgress(label, current, total) {
    const el = document.getElementById('tsImportStatus');
    if (!el) return;
    el.style.display = 'block';
    el.style.background = 'rgba(var(--color-info-rgb, 52, 152, 219),0.12)';
    el.style.border = '1px solid var(--color-info, #3498db)';
    el.style.color = 'var(--color-info-text, #7fc7f0)';
    if (total > 0) {
        const pct = Math.min(100, Math.round((current / total) * 100));
        el.innerHTML = `
            <div class="luft-under-8">${escapeHtml(label)} (${current}/${total}) — ${pct}%</div>
            <div class="fremdrift">
                <div class="fremdrift__fyld" style="width:${pct}%;"></div>
            </div>`;
    } else {
        el.innerHTML = `<div>${escapeHtml(label)}</div>`;
    }
}

// Poll baggrunds-klub-opsamlingen og opdatér progressbaren indtil den er færdig.
// Klub-opsamling er best-effort, så ved poll-fejl stopper vi bare pænt.
async function pollClubCaptureProgress(tournamentId) {
    const phaseLabels = {
        'fetching-matches': 'Henter turneringsdata…',
        'fetching-clubs': 'Henter klubinfo',
        'saving': 'Gemmer klubinfo'
    };
    while (true) {
        let p;
        try {
            p = await api.getTournamentImportProgress(tournamentId);
        } catch (e) {
            return; // best-effort — stop stille ved fejl
        }
        if (p.phase === 'done' || p.phase === 'error' || !p.phase) return;
        tsImportProgress(phaseLabels[p.phase] || 'Behandler…', p.current || 0, p.total || 0);
        await new Promise(r => setTimeout(r, 700));
    }
}

async function handleTournamentImportPreview() {
    const url = document.getElementById('tsImportUrl').value.trim();
    if (!url) {
        tsImportStatus('Indsæt en URL fra tournamentsoftware.com først.', 'error');
        return;
    }

    tsImportStatus('Henter kampdata fra Tournament Software... (kan tage 10-20 sekunder)', 'info');
    document.getElementById('tsImportPreview').style.display = 'none';
    document.getElementById('tsImportBtn').disabled = true;

    try {
        const data = await api.previewTournamentImport(url);
        tsImportData = data;
        tsImportStatus(`✓ Fandt ${data.matchCount} kampe i "${data.tournamentName}"`, 'success');
        renderTournamentImportPreview(data);
    } catch (err) {
        tsImportStatus('Fejl: ' + (err.message || err), 'error');
        tsImportData = null;
    } finally {
        document.getElementById('tsImportBtn').disabled = false;
    }
}

// Testturnering: samme preview og import som en TS-turnering, men kampene laves
// af serveren (backend/config/testTurnering.js) — ingen URL
async function handleTestTurneringPreview() {
    const btn = document.getElementById('testTurneringBtn');
    const startOmMin = Number(document.getElementById('testTurneringStart').value);
    const stor = document.getElementById('testTurneringStoerrelse').value === 'stor';
    document.getElementById('tsImportPreview').style.display = 'none';
    btn.disabled = true;
    try {
        const data = await api.previewTestTournament(startOmMin, stor);
        tsImportData = data;
        tsImportStatus(`✓ Testturnering med ${data.matchCount} kampe — vælg spillested(er) og opret den nedenfor`, 'success');
        renderTournamentImportPreview(data);
    } catch (err) {
        tsImportStatus('Fejl: ' + (err.message || err), 'error');
        tsImportData = null;
    } finally {
        btn.disabled = false;
    }
}

function renderTournamentImportPreview(data) {
    const preview = document.getElementById('tsImportPreview');
    if (!preview) return;

    // BEVAR source-rækkefølgen fra tournamentsoftware.com — den afspejler den planlagte
    // afviklings-rækkefølge. Næste kamp ligger altid øverst i bunken.
    // Kategorien vises som badge på hver række så den stadig er synlig uden gruppering.
    const allCategories = new Set();
    data.matches.forEach(m => { if (m.category) allCategories.add(m.category); });
    // Spillesteder — kun når turneringen spilles flere steder. Der startes uden
    // valgt sted, så man ikke ved et uheld importerer alle stedernes kampe.
    const steder = Array.isArray(data.locations) && data.locations.length > 1 ? data.locations : [];

    const rows = data.matches.map((m, idx) => {
        const side1 = m.doubles
            ? `${m.side1Player1 || '?'}${m.side1Player2 ? ' & ' + m.side1Player2 : ''}`
            : (m.side1Player1 || '?');
        const side2 = m.doubles
            ? `${m.side2Player1 || '?'}${m.side2Player2 ? ' & ' + m.side2Player2 : ''}`
            : (m.side2Player1 || '?');
        const numBadge = `<span class="maerke maerke--neutral maerke--nummer">#${idx + 1}</span>`;
        const dayBadge = m.dayLabel
            ? `<span class="maerke maerke--neutral">${escapeHtml(m.dayLabel)}</span>`
            : '';
        const catBadge = m.category
            ? `<span class="maerke maerke--kategori">${escapeHtml(m.category)}</span>`
            : '';
        const roundBadge = m.round
            ? `<span class="tekst-daempet tekst-lille nowrap">${escapeHtml(m.round)}</span>`
            : '';
        const tidBadge = m.plannedTime
            ? `<span class="tekst-daempet tekst-lille nowrap">kl. ${escapeHtml(m.plannedTime)}</span>`
            : '';
        // TS' status: aflyste kampe importeres ikke, spillede/walkover kommer ind som færdige
        const tsTekst = { aflyst: 'Aflyst — importeres ikke', walkover: 'Walkover', spillet: 'Spillet' }[m.tsStatus] || '';
        const tsBadge = tsTekst ? `<span class="maerke maerke--neutral">${tsTekst}</span>` : '';
        const stedBadge = steder.length && m.location
            ? `<span class="tekst-daempet tekst-lille nowrap">${escapeHtml(m.location)}</span>`
            : '';
        return `<label data-category="${escapeHtml(m.category || '')}" data-day="${escapeHtml(m.day || '')}" data-location="${escapeHtml(m.location || '')}" class="ts-import-row vaelg-raekke">
            <input type="checkbox" class="ts-import-check afkrydsning-boks" data-idx="${idx}" ${m.tsStatus === 'aflyst' ? 'disabled' : 'checked'}>
            ${numBadge}
            ${dayBadge}
            ${tidBadge}
            ${stedBadge}
            ${catBadge}
            ${roundBadge}
            ${tsBadge}
            <span class="kamp-raekke__navne tekst-mindre">${escapeHtml(side1)} <span class="tekst-daempet">vs</span> ${escapeHtml(side2)}</span>
        </label>`;
    }).join('');

    // Dag-filter UI — vises kun hvis turneringen har 2+ dage
    const dayFilterHtml = (data.days && data.days.length > 1)
        ? `<div class="tilfoej-boks luft-under-12">
            <div class="felt-overskrift">Vælg dage at importere:</div>
            <div class="raekke raekke--bred">
                ${data.days.map(d => {
                    const count = data.matches.filter(m => m.day === d.date).length;
                    return `<label class="afkrydsning">
                        <input type="checkbox" class="ts-day-check afkrydsning-boks" data-day="${escapeHtml(d.date)}" checked>
                        <span class="tekst-primaer">${escapeHtml(d.label)} <span class="tekst-daempet">(${count})</span></span>
                    </label>`;
                }).join('')}
            </div>
        </div>`
        : '';

    const stedFilterHtml = steder.length
        ? `<div class="tilfoej-boks luft-under-12">
            <div class="felt-overskrift">Vælg spillested — kun kampene herfra importeres og opdateres:</div>
            <div class="raekke raekke--bred">
                ${steder.map(s => `<label class="afkrydsning">
                        <input type="checkbox" class="ts-location-check afkrydsning-boks" data-location="${escapeHtml(s.name)}">
                        <span class="tekst-primaer">${escapeHtml(s.name)} <span class="tekst-daempet">(${s.count})</span></span>
                    </label>`).join('')}
            </div>
        </div>`
        : '';

    // Build kategori-filter dropdown så brugeren stadig kan vælge/fravælge per kategori
    // uden at vi behøver omgruppere rækkerne
    const categoryOptions = ['<option value="">-- Vælg kategori --</option>']
        .concat(Array.from(allCategories).sort().map(c =>
            `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`
        )).join('');

    preview.innerHTML = `
        <div class="luft-under-16">
            <label class="felt-etiket">Turneringens navn (kan redigeres):</label>
            <input type="text" id="tsImportTournamentName" value="${escapeHtml(data.tournamentName || '')}" class="admin-input">
        </div>

        <p class="tekst-daempet tekst-lille luft-under-12">
            Kampene importeres i denne rækkefølge — den næste til afvikling ligger øverst.
        </p>

        ${stedFilterHtml}
        ${dayFilterHtml}

        <div class="raekke luft-under-12">
            <button type="button" id="tsCheckAllBtn" class="btn-secondary btn-sm">Vælg alle</button>
            <button type="button" id="tsUncheckAllBtn" class="btn-secondary btn-sm">Fravælg alle</button>
            <select id="tsCategoryFilter" class="admin-input admin-input--sm" style="width:auto;">
                ${categoryOptions}
            </select>
            <button type="button" id="tsToggleCategoryBtn" class="btn-secondary btn-sm">Toggle valgte kategori</button>
            <span id="tsSelectedCount" class="tekst-daempet tekst-mindre skub-hoejre"></span>
        </div>

        <div class="rulle-liste rulle-liste--hoej luft-under-16">
            ${rows}
        </div>

        <button type="button" id="tsConfirmImportBtn" class="btn-primary btn-block btn-lg">
            Opret turnering med valgte kampe
        </button>
    `;
    preview.style.display = 'block';

    // Listeners
    preview.querySelectorAll('.ts-import-check').forEach(cb => {
        cb.addEventListener('change', updateTsSelectedCount);
    });
    // "Vælg alle" og kategori-knappen rører kun de synlige rækker — ellers kom
    // de fravalgte dages/spillesteders kampe med igen
    const synlig = (r) => r.style.display !== 'none';
    document.getElementById('tsCheckAllBtn').addEventListener('click', () => {
        preview.querySelectorAll('.ts-import-row').forEach(r => {
            const cb = r.querySelector('.ts-import-check');
            if (cb && !cb.disabled && synlig(r)) cb.checked = true;
        });
        updateTsSelectedCount();
    });
    document.getElementById('tsUncheckAllBtn').addEventListener('click', () => {
        preview.querySelectorAll('.ts-import-check').forEach(cb => cb.checked = false);
        updateTsSelectedCount();
    });
    document.getElementById('tsToggleCategoryBtn').addEventListener('click', () => {
        const cat = document.getElementById('tsCategoryFilter').value;
        if (!cat) return;
        const rows = Array.from(preview.querySelectorAll(`.ts-import-row[data-category="${cat.replace(/"/g, '\\"')}"]`)).filter(synlig);
        if (rows.length === 0) return;
        // Toggle: hvis nogen er valgte i kategorien, fravælg alle; ellers vælg alle
        const anyChecked = Array.from(rows).some(r => r.querySelector('.ts-import-check').checked);
        rows.forEach(r => { const cb = r.querySelector('.ts-import-check'); if (!cb.disabled) cb.checked = !anyChecked; });
        updateTsSelectedCount();
    });
    // Dag- og spillested-filter: en række vises, når både dens dag og dens
    // spillested er valgt. Rækker, der skjules, fravælges, og rækker, der
    // kommer frem, vælges (importen respekterer per-række-checkboxes). Kun de
    // rækker, hvis synlighed skifter, røres — et enkelt fravalg bevares.
    const valgte = (sel, attr) => new Set(Array.from(preview.querySelectorAll(sel))
        .filter(cb => cb.checked).map(cb => cb.getAttribute(attr)));
    const anvendFiltre = () => {
        const harDage = preview.querySelector('.ts-day-check');
        const harSteder = preview.querySelector('.ts-location-check');
        const dage = valgte('.ts-day-check', 'data-day');
        const steder = valgte('.ts-location-check', 'data-location');
        preview.querySelectorAll('.ts-import-row').forEach(r => {
            const vis = (!harDage || dage.has(r.getAttribute('data-day')))
                && (!harSteder || steder.has(r.getAttribute('data-location')));
            if (vis === synlig(r)) return;
            r.style.display = vis ? 'flex' : 'none';
            const cb = r.querySelector('.ts-import-check');
            if (cb && !cb.disabled) cb.checked = vis;
        });
        updateTsSelectedCount();
    };
    preview.querySelectorAll('.ts-day-check, .ts-location-check').forEach(cb => {
        cb.addEventListener('change', anvendFiltre);
    });

    document.getElementById('tsConfirmImportBtn').addEventListener('click', confirmTournamentImport);
    anvendFiltre();
}

function updateTsSelectedCount() {
    const rows = Array.from(document.querySelectorAll('#tsImportPreview .ts-import-row'))
        .filter(r => r.style.display !== 'none');
    const total = rows.length;
    const checked = rows.filter(r => r.querySelector('.ts-import-check')?.checked).length;
    const el = document.getElementById('tsSelectedCount');
    if (!el) return;
    el.textContent = document.querySelector('#tsImportPreview .ts-location-check') && total === 0
        ? 'Vælg et spillested'
        : `${checked} af ${total} kampe valgt`;
}

async function confirmTournamentImport() {
    if (!tsImportData) return;
    const nameEl = document.getElementById('tsImportTournamentName');
    const name = (nameEl?.value || tsImportData.tournamentName || '').trim();
    if (!name) {
        tsImportStatus('Turneringen skal have et navn.', 'error');
        return;
    }

    // Sortér eksplicit på data-idx (source-rækkefølgen) så match_order i DB
    // afspejler præcis afviklings-rækkefølgen fra tournamentsoftware.com
    const selectedIdxs = Array.from(document.querySelectorAll('#tsImportPreview .ts-import-check'))
        .filter(cb => cb.checked)
        .map(cb => parseInt(cb.getAttribute('data-idx'), 10))
        .sort((a, b) => a - b);

    // Valgte spillesteder (kun når turneringen har flere) — gemmes på
    // turneringen, så "Opdater" heller ikke henter de andre steders kampe.
    // Alle valgt = intet filter (null).
    const stedChecks = Array.from(document.querySelectorAll('#tsImportPreview .ts-location-check'));
    const valgteSteder = stedChecks.filter(cb => cb.checked).map(cb => cb.getAttribute('data-location'));
    if (stedChecks.length && valgteSteder.length === 0) {
        tsImportStatus('Vælg mindst ét spillested.', 'error');
        return;
    }
    const sourceLocations = stedChecks.length && valgteSteder.length < stedChecks.length ? valgteSteder : null;

    if (selectedIdxs.length === 0) {
        tsImportStatus('Vælg mindst én kamp at importere.', 'error');
        return;
    }

    // Byg matches-array med label = "kategori (runde)" så brugeren kan se hvad det er.
    // sourceMatchId medsendes så turneringen senere kan opdateres ("Opdater"-knap).
    const matches = selectedIdxs.map(i => {
        const m = tsImportData.matches[i];
        const label = m.round ? `${m.category} — ${m.round}` : m.category;
        return {
            label,
            doubles: !!m.doubles,
            sourceMatchId: m.sourceMatchId || null,
            // TS' tidspunkt og status (walkover/spillet gemmes som færdig, aflyst springes over)
            plannedAt: m.plannedAt || '',
            tsStatus: m.tsStatus || '',
            tsWinner: m.tsWinner || null,
            tsSets: m.tsSets || [],
            side1Player1: m.side1Player1,
            side1Player2: m.side1Player2,
            side2Player1: m.side2Player1,
            side2Player2: m.side2Player2
        };
    });

    const btn = document.getElementById('tsConfirmImportBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Opretter...'; }
    tsImportStatus(`Opretter turnering og importerer ${matches.length} kampe...`, 'info');

    try {
        // Turnering og kampe oprettes i ét kald — fejler det, er intet oprettet
        const created = await api.importTournament(name, tsImportData.tournamentId || null, matches, sourceLocations);
        const bulkResult = created;

        // Kampene er oprettet. Er turneringen TS-importeret, henter serveren nu
        // klubinfo (til logoer) i baggrunden — vis en progressbar mens det kører,
        // så det ikke ligner at importen hænger.
        if (bulkResult && bulkResult.clubCapture) {
            if (btn) btn.textContent = 'Henter klubinfo...';
            await pollClubCaptureProgress(created.id);
        }

        tsImportStatus(`✓ Importeret: "${name}" med ${matches.length} kampe`, 'success');
        // Nulstil import-state
        tsImportData = null;
        document.getElementById('tsImportUrl').value = '';
        document.getElementById('tsImportPreview').style.display = 'none';
        await loadActiveTournaments();
    } catch (err) {
        if (err.status === 409) {
            tsImportStatus(err.message, 'error');
        } else {
            tsImportStatus('Fejl ved import: ' + (err.message || err), 'error');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Opret turnering med valgte kampe'; }
    }
}


// ==================== BADMINTONPLANNER (integration) ====================
//
// Fanen Badmintonplanner: tænd/sluk, API-nøgler, ugeplan (tidsrum + baner pr.
// ugedag) og kald-log. Selve API'et ligger i backend/routes/plannerIntegration.js.

const PL_DAGE = [[1, 'Mandag'], [2, 'Tirsdag'], [3, 'Onsdag'], [4, 'Torsdag'], [5, 'Fredag'], [6, 'Lørdag'], [7, 'Søndag']];
const PL_TIDLIGST = 7 * 60;
const PL_SENEST = 23 * 60;
let plannerCourtCount = 4;
let plannerLogVisible = false;

async function showPlanner() {
    hideAllSections();
    document.getElementById('plannerSection').style.display = 'block';
    setNavActive('planner');
    history.replaceState(null, '', '#planner');

    try {
        const settings = await api.getSettings();
        plannerCourtCount = settings.courtCount || 4;
    } catch {}

    // Nøglerne først: tidsrummene har en nøgle-vælger, der skal kende dem
    await loadPlannerTokens();
    await loadPlannerConfig();
    if (plannerLogVisible) loadPlannerLog();
}

function plTid(min) {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function plDagNavn(n) {
    const d = PL_DAGE.find(x => x[0] === Number(n));
    return d ? d[1] : '';
}

function plVindueTekst(v) {
    return `${plDagNavn(v.ugedag).toLowerCase()} ${v.from.replace(':', '.')}–${v.to.replace(':', '.')}`;
}

// Kvarter-trin mellem 07:00 og 23:00 (fra: til og med 22:45, til: fra 07:15)
function plTidOptions(fraMin, tilMin, valgt) {
    const out = [];
    for (let m = fraMin; m <= tilMin; m += 15) {
        out.push(`<option value="${plTid(m)}"${plTid(m) === valgt ? ' selected' : ''}>${plTid(m).replace(':', '.')}</option>`);
    }
    return out.join('');
}

// ---- Tidsrum (én række pr. tidsrum: dage, fra, til, baner, nøgle) ----
// Ét tidsrum kan dække flere ugedage, og en dag kan have flere tidsrum med
// hver sin nøgle. Ugeoversigten under tabellen tegner fordelingen.

let plannerTokensCache = [];

// "Gem tidsrum" er kun aktiv når tabellen afviger fra det senest gemte.
// Snapshot = JSON af tidsrummene som de stod efter indlæsning/gem.
let plannerGemtSnapshot = null;
function plUpdateSaveState() {
    const btn = document.getElementById('savePlannerConfigBtn');
    if (!btn) return;
    const nu = JSON.stringify(readPlannerConfig().slots);
    btn.disabled = plannerGemtSnapshot !== null && nu === plannerGemtSnapshot;
}
const PL_FARVER = ['#7c5cbf', '#2f9e8f', '#d98a2c', '#3b7dd8', '#c94f7c', '#5f9e3b', '#8a6d3b', '#4b6a9b'];

function plTokenNavn(tokenId) {
    if (tokenId === null || tokenId === undefined) return 'Alle nøgler';
    const t = plannerTokensCache.find(x => x.id === Number(tokenId));
    return t ? t.name + (t.is_active ? '' : ' (tilbagekaldt)') : `Nøgle #${tokenId}`;
}

function plTokenFarve(tokenId) {
    if (tokenId === null || tokenId === undefined) return 'rgba(255,255,255,0.28)';
    const i = plannerTokensCache.findIndex(x => x.id === Number(tokenId));
    return PL_FARVER[(i >= 0 ? i : Number(tokenId)) % PL_FARVER.length];
}

function plTokenOptions(valgt) {
    const opts = [`<option value=""${valgt === null || valgt === undefined ? ' selected' : ''}>Alle nøgler</option>`];
    plannerTokensCache.forEach(t => {
        if (!t.is_active && Number(valgt) !== t.id) return; // tilbagekaldte vises kun hvis de allerede er valgt
        opts.push(`<option value="${t.id}"${Number(valgt) === t.id ? ' selected' : ''}>${escapeHtml(t.name)}${t.is_active ? '' : ' (tilbagekaldt)'}</option>`);
    });
    return opts.join('');
}

function plSlotRowHtml(slot) {
    const alleBaner = Array.from({ length: plannerCourtCount }, (_, i) => i + 1);
    // Én dag pr. række — samme nøgle kan optræde i flere rækker (fx mandag
    // 12–14 og mandag 16–17). Nøgle-vælgeren står lige efter dagen, så en
    // række læses "mandag 12.00–14.00, Senior, bane 1–4".
    const dag = (slot.days && slot.days[0]) || 1;
    const courts = new Set(slot.courts || alleBaner);
    const dayOptions = PL_DAGE.map(([n, navn]) =>
        `<option value="${n}"${n === dag ? ' selected' : ''}>${navn}</option>`
    ).join('');
    const courtBoxes = alleBaner.map(c =>
        `<label><input type="checkbox" class="pl-check pl-court" value="${c}" ${courts.has(c) ? 'checked' : ''} onchange="renderPlannerOverview()"> ${c}</label>`
    ).join('');
    return `
        <tr class="pl-slot">
            <td><select class="pl-select pl-slot-day" onchange="renderPlannerOverview()">${dayOptions}</select></td>
            <td><select class="pl-select pl-from" onchange="renderPlannerOverview()">${plTidOptions(PL_TIDLIGST, PL_SENEST - 15, slot.from || '18:00')}</select></td>
            <td><select class="pl-select pl-to" onchange="renderPlannerOverview()">${plTidOptions(PL_TIDLIGST + 15, PL_SENEST, slot.to || '20:00')}</select></td>
            <td><div class="pl-courts">${courtBoxes}</div></td>
            <td><select class="pl-select pl-token" onchange="renderPlannerOverview()">${plTokenOptions(slot.tokenId)}</select></td>
            <td><button type="button" class="pl-slot-del" title="Fjern tidsrum" onclick="this.closest('tr').remove(); renderPlannerOverview()">✕</button></td>
        </tr>`;
}

function renderPlannerSlots(config) {
    const body = document.getElementById('plannerSlotsBody');
    const slots = (config && Array.isArray(config.slots)) ? config.slots : [];
    // Et gemt tidsrum med flere dage (ældre opsætning) vises som én række pr. dag;
    // rækkerne sorteres efter dag og starttid, så ugen læses oppefra og ned.
    const rows = slots.flatMap(s => (s.days && s.days.length ? s.days : [1]).map(d => ({ ...s, days: [d] })));
    rows.sort((a, b) => a.days[0] - b.days[0] || a.from.localeCompare(b.from));
    body.innerHTML = rows.map(plSlotRowHtml).join('');
    // Det viste (én række pr. dag) ER det gemte — snapshot tages fra tabellen
    plannerGemtSnapshot = JSON.stringify(readPlannerConfig().slots);
    renderPlannerOverview();
}

function addPlannerSlot() {
    const body = document.getElementById('plannerSlotsBody');
    const sidste = readPlannerConfig().slots.slice(-1)[0];
    // Nyt tidsrum starter hvor det sidste sluttede — det typiske er "næste hold samme aften"
    const from = sidste && sidste.to < '23:00' ? sidste.to : '18:00';
    const toMin = Math.min(PL_SENEST, (Number(from.slice(0, 2)) * 60 + Number(from.slice(3))) + 120);
    body.insertAdjacentHTML('beforeend', plSlotRowHtml({
        days: sidste ? sidste.days : [1], from, to: plTid(toMin),
        courts: Array.from({ length: plannerCourtCount }, (_, i) => i + 1), tokenId: null
    }));
    renderPlannerOverview();
}

function readPlannerConfig() {
    const slots = [];
    document.querySelectorAll('#plannerSlotsBody tr.pl-slot').forEach(row => {
        const tokenVal = row.querySelector('.pl-token').value;
        slots.push({
            days: [Number(row.querySelector('.pl-slot-day').value)],
            from: row.querySelector('.pl-from').value,
            to: row.querySelector('.pl-to').value,
            courts: Array.from(row.querySelectorAll('.pl-court:checked')).map(c => Number(c.value)),
            tokenId: tokenVal === '' ? null : Number(tokenVal)
        });
    });
    return { enabled: document.getElementById('plannerEnabled').checked, slots };
}

// Ugeoversigt: 7 kolonner (man–søn), 07–23, ét farvet felt pr. tidsrum og dag
function renderPlannerOverview() {
    plUpdateSaveState(); // kaldes ved enhver ændring i tabellen (også tilføj/fjern)
    const el = document.getElementById('plannerWeekOverview');
    if (!el) return;
    const slots = readPlannerConfig().slots;
    if (!slots.length) { el.innerHTML = ''; return; }
    const span = PL_SENEST - PL_TIDLIGST;
    const min = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const timer = [];
    for (let h = 7; h <= 23; h += 4) timer.push(`<span style="top:${((h * 60 - PL_TIDLIGST) / span) * 100}%">${h}</span>`);
    const cols = PL_DAGE.map(([n]) => {
        const blocks = slots.filter(s => s.days.includes(n) && min(s.to) > min(s.from)).map(s => {
            const top = ((min(s.from) - PL_TIDLIGST) / span) * 100;
            const h = ((min(s.to) - min(s.from)) / span) * 100;
            return `<div class="pl-ov-block" style="top:${top}%;height:${h}%;background:${plTokenFarve(s.tokenId)};" title="${escapeHtml(plTokenNavn(s.tokenId))} ${s.from.replace(':', '.')}–${s.to.replace(':', '.')}, bane ${s.courts.join(', ')}">
                ${escapeHtml(plTokenNavn(s.tokenId))}<small>${s.from.replace(':', '.')}–${s.to.replace(':', '.')} · bane ${s.courts.join(',')}</small></div>`;
        }).join('');
        return `<div class="pl-ov-col">${blocks}</div>`;
    }).join('');
    el.innerHTML = `<div></div>${PL_DAGE.map(([, navn]) => `<div class="pl-ov-head">${navn.slice(0, 3)}</div>`).join('')}
        <div class="pl-ov-hours">${timer.join('')}</div>${cols}`;
}

function renderPlannerStatus(status) {
    const badge = document.getElementById('plannerStatusBadge');
    const text = document.getElementById('plannerStatusText');
    if (!status) { badge.textContent = ''; text.textContent = ''; return; }
    if (!status.integrationEnabled) {
        badge.className = 'pl-badge off';
        badge.textContent = 'Slået fra';
        text.textContent = 'badmintonplanner.dk afvises på alle kald, indtil integrationen slås til.';
    } else if (status.openNow) {
        badge.className = 'pl-badge open';
        badge.textContent = 'Åbent nu';
        const dele = (status.openSlots || []).map(s =>
            `${plTokenNavn(s.tokenId)} ${s.from.replace(':', '.')}–${s.to.replace(':', '.')} på bane ${s.courts.join(', ')}`);
        text.textContent = dele.length
            ? `Åbent nu: ${dele.join(' · ')}.`
            : `badmintonplanner.dk må sende data nu (${plVindueTekst(status.window)}) til bane ${status.courtsNow.join(', ')}.`;
    } else {
        badge.className = 'pl-badge closed';
        badge.textContent = 'Lukket';
        text.textContent = status.nextWindow
            ? `Næste åbne tidsrum: ${plVindueTekst(status.nextWindow)}, bane ${status.nextWindow.courts.join(', ')} (${plTokenNavn(status.nextWindow.tokenId).toLowerCase()}).`
            : 'Ingen tidsrum er oprettet endnu.';
    }
}

async function loadPlannerConfig() {
    try {
        const config = await api.getPlannerConfig();
        document.getElementById('plannerEnabled').checked = !!config.enabled;
        renderPlannerSlots(config);
        renderPlannerStatus(config.status);
    } catch (err) {
        showDtMsg(document.getElementById('plannerConfigMsg'), `Kunne ikke hente opsætningen: ${err.message}`, 'error');
    }
}

// kunTaendSluk: kaldt fra "Integration aktiv"-boksen — gemmer hele opsætningen
// som den står, så ændringen slår igennem med det samme.
async function savePlannerConfig(kunTaendSluk) {
    const msgEl = document.getElementById('plannerConfigMsg');
    const btn = document.getElementById('savePlannerConfigBtn');
    const config = readPlannerConfig();
    const daarlig = config.slots.findIndex(s => !s.days.length || !s.courts.length || s.from >= s.to);
    if (daarlig >= 0) {
        const s = config.slots[daarlig];
        const hvorfor = !s.days.length ? 'vælg mindst én ugedag' : !s.courts.length ? 'vælg mindst én bane' : 'sluttid skal være efter starttid';
        showDtMsg(msgEl, `Tidsrum ${daarlig + 1}: ${hvorfor}`, 'error');
        if (kunTaendSluk) document.getElementById('plannerEnabled').checked = !config.enabled;
        return;
    }
    btn.disabled = true;
    try {
        const saved = await api.savePlannerConfig(config);
        plannerGemtSnapshot = JSON.stringify(config.slots);
        renderPlannerStatus(saved.status);
        showDtMsg(msgEl, kunTaendSluk ? (config.enabled ? '✓ Integrationen er slået til' : '✓ Integrationen er slået fra') : '✓ Tidsrum gemt', 'success');
    } catch (err) {
        showDtMsg(msgEl, err.message || 'Kunne ikke gemme', 'error');
        if (kunTaendSluk) document.getElementById('plannerEnabled').checked = !config.enabled;
    } finally {
        plUpdateSaveState(); // grå igen efter gem; aktiv igen hvis gem fejlede
    }
}

async function loadPlannerTokens() {
    const listEl = document.getElementById('plannerTokensList');
    try {
        const tokens = await api.getPlannerTokens();
        plannerTokensCache = tokens;
        renderPlannerTokens(tokens);
        // Nøgle-vælgerne i tidsrummene skal kende nye/tilbagekaldte nøgler
        document.querySelectorAll('#plannerSlotsBody .pl-token').forEach(sel => {
            const valgt = sel.value === '' ? null : Number(sel.value);
            sel.innerHTML = plTokenOptions(valgt);
        });
        renderPlannerOverview();
    } catch (err) {
        listEl.innerHTML = `<p style="color:var(--color-accent);padding:12px 0;">Fejl: ${escapeHtml(err.message)}</p>`;
    }
}

function renderPlannerTokens(tokens) {
    const listEl = document.getElementById('plannerTokensList');
    const url = `${window.location.origin}/api/integrations/planned-round`;
    if (!tokens.length) {
        listEl.innerHTML = '<p style="color:var(--text-muted, rgba(255, 255, 255, 0.62));padding:12px 0;">Ingen nøgle oprettet endnu. Opret én og sæt den ind i badmintonplanner.dk.</p>';
        ptFillTokens(tokens);
        return;
    }
    const copyRow = (label, value) => `
        <div class="pl-copy">
            <span style="font-size:0.72em;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted, rgba(255, 255, 255, 0.62));width:70px;flex-shrink:0;">${label}</span>
            <input readonly value="${escapeHtml(value)}" onclick="this.select()">
            <button class="btn-secondary btn-sm" onclick="copyLink(this.parentElement.querySelector('input').value, this)">Kopiér</button>
        </div>`;
    listEl.innerHTML = tokens.map(t => {
        const lastUsed = t.last_used_at ? new Date(t.last_used_at).toLocaleString('da-DK') : 'Aldrig';
        return `
        <div style="background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:16px 20px;margin-bottom:12px;${t.is_active ? '' : 'opacity:0.45;'}">
            <div style="display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;">
                <div style="flex:1;min-width:240px;">
                    <div style="font-weight:600;margin-bottom:2px;">${escapeHtml(t.name)}</div>
                    <div class="tekst-daempet tekst-lille">Oprettet ${new Date(t.created_at).toLocaleDateString('da-DK')} &nbsp;•&nbsp; Sidst brugt: ${lastUsed}</div>
                    ${t.is_active ? copyRow('Adresse', url) + copyRow('Nøgle', t.token) : ''}
                </div>
                <div class="raekke ingen-krymp">
                    ${t.is_active
                        ? `<button class="btn-danger btn-sm" onclick="handleRevokePlannerToken(${t.id})">Tilbagekald</button>`
                        : `<span class="tekst-daempet tekst-lille status-tekst">Tilbagekaldt</span>
                           <button class="btn-danger btn-sm" onclick="handlePermanentDeletePlannerToken(${t.id})">${Ikon('slet')} Slet</button>`}
                </div>
            </div>
        </div>`;
    }).join('');
    ptFillTokens(tokens);
}

async function handleCreatePlannerToken() {
    const nameEl = document.getElementById('plannerTokenName');
    const msgEl = document.getElementById('plannerTokenMsg');
    const btn = document.getElementById('createPlannerTokenBtn');
    const name = nameEl.value.trim();
    if (!name) { showDtMsg(msgEl, 'Giv nøglen et navn', 'error'); return; }
    btn.disabled = true;
    try {
        await api.createPlannerToken(name);
        nameEl.value = '';
        showDtMsg(msgEl, '✓ Nøgle oprettet — kopiér adresse og nøgle ind i badmintonplanner.dk', 'success');
        await loadPlannerTokens();
    } catch (err) {
        showDtMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
    }
}

function plannerNoegleNavn(id) {
    const t = (plannerTokensCache || []).find(x => x.id === id);
    return t && t.name ? `"${t.name}"` : '';
}

function handleRevokePlannerToken(id) {
    showMessage(
        'Tilbagekald API-nøgle',
        `Nøglen ${plannerNoegleNavn(id)} tilbagekaldes: badmintonplanner.dk mister adgang med den med det samme. Du kan oprette en ny nøgle bagefter.`,
        [
            { text: 'Tilbagekald', style: 'danger', callback: async () => {
                try { await api.revokePlannerToken(id); await loadPlannerTokens(); }
                catch (err) { showMessage('Fejl', err.message); }
            } },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

function handlePermanentDeletePlannerToken(id) {
    showMessage(
        'Slet nøgle',
        `Nøglen ${plannerNoegleNavn(id)} slettes permanent.`,
        [
            { text: 'Slet', style: 'danger', callback: async () => {
                try { await api.permanentlyDeletePlannerToken(id); await loadPlannerTokens(); }
                catch (err) { showMessage('Fejl', err.message); }
            } },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
}

function togglePlannerLog() {
    plannerLogVisible = !plannerLogVisible;
    document.getElementById('plannerLogPanel').style.display = plannerLogVisible ? 'block' : 'none';
    document.getElementById('refreshPlannerLogBtn').style.display = plannerLogVisible ? 'inline-block' : 'none';
    document.getElementById('togglePlannerLogBtn').textContent = plannerLogVisible ? 'Skjul log' : 'Vis log';
    if (plannerLogVisible) loadPlannerLog();
}

async function loadPlannerLog() {
    const panel = document.getElementById('plannerLogPanel');
    panel.innerHTML = '<p class="tekst-daempet">Indlæser…</p>';
    try {
        const rows = await api.getPlannerLog(100);
        renderPlannerLog(rows);
    } catch (err) {
        panel.innerHTML = `<p class="hold-farve--2">Fejl: ${escapeHtml(err.message)}</p>`;
    }
}

const PL_AARSAG = {
    match_in_progress: 'kamp i gang',
    court_not_allowed: 'bane ikke åben i dag',
    court_not_found: 'banen findes ikke'
};

function renderPlannerLog(rows) {
    const panel = document.getElementById('plannerLogPanel');
    if (!rows.length) {
        panel.innerHTML = '<p class="tekst-daempet">Ingen kald endnu.</p>';
        return;
    }
    const linjer = rows.map(r => {
        const ok = r.http_status >= 200 && r.http_status < 300;
        let resultat = '';
        if (Array.isArray(r.result)) {
            const t = { shown: 0, cleared: 0, rejected: 0 };
            r.result.forEach(x => { if (t[x.status] !== undefined) t[x.status]++; });
            const detaljer = r.result.map(x =>
                `Bane ${x.courtNumber}: ${x.status === 'shown' ? 'vist' : x.status === 'cleared' ? 'ryddet' : 'afvist'}${x.reason ? ` (${PL_AARSAG[x.reason] || x.reason})` : ''}`
            ).join('<br>');
            resultat = `<details><summary>${t.shown} vist · ${t.cleared} ryddet · ${t.rejected} afvist</summary><div style="padding:6px 0 0 12px;color:var(--text-muted, rgba(255, 255, 255, 0.62));">${detaljer}</div></details>`;
        } else if (r.result && Array.isArray(r.result.cleared)) {
            resultat = r.result.cleared.length ? `Ryddet bane ${r.result.cleared.join(', ')}` : 'Ingen baner at rydde';
        }
        const antal = (r.endpoint === 'planned-round' && r.match_count !== null && r.match_count !== undefined)
            ? ` <span class="tekst-daempet">(${r.match_count} baner)</span>` : '';
        return `
        <tr>
            <td class="nowrap">${new Date(r.received_at).toLocaleString('da-DK')}</td>
            <td class="${ok ? 'pl-status-ok' : 'pl-status-err'}">${r.http_status}</td>
            <td>${escapeHtml(r.endpoint || '')}</td>
            <td>${escapeHtml(r.label || '')}${antal}</td>
            <td>${resultat}</td>
            <td style="color:${ok ? 'rgba(255,255,255,0.6)' : 'var(--color-danger,#d92c3f)'};">${escapeHtml(r.error_text || '')}</td>
        </tr>`;
    }).join('');
    panel.innerHTML = `
        <table class="pl-log">
            <thead><tr><th>Tidspunkt</th><th>Svar</th><th>Kald</th><th>Runde</th><th>Baner</th><th>Besked</th></tr></thead>
            <tbody>${linjer}</tbody>
        </table>`;
}


// ==================== BADMINTONPLANNER — TESTVÆRKTØJ ====================
//
// Sender en runde gennem det RIGTIGE integrations-API (Bearer = klubbens
// planner-nøgle), præcis som badmintonplanner.dk gør — så tidsvindue, baner,
// rate limit og visning på TV/oversigt kan prøves af i produktion uden konsol.

const PT_NAVNE = [
    ['Anders Jensen / Bo Nielsen', 'Carsten Hansen / Dan Petersen', 'Erik Larsen', ''],
    ['Finn Madsen / Hans Berg', 'Gert Olsen / Ib Kruse', '', 'Halvbane: Finn–Gert og Hans–Ib'],
    ['Jens Holm', 'Kim Lund', '', ''],
    ['Lars Poulsen / Mads Friis', 'Niels Aagaard / Ole Bak', 'Per Kjær', ''],
];
let plannerTestVisible = false;

function togglePlannerTest() {
    plannerTestVisible = !plannerTestVisible;
    document.getElementById('plannerTestPanel').style.display = plannerTestVisible ? 'block' : 'none';
    document.getElementById('togglePlannerTestBtn').textContent = plannerTestVisible ? 'Skjul testværktøj' : 'Vis testværktøj';
    if (plannerTestVisible) renderPlannerTestCourts();
}

function ptFillTokens(tokens) {
    const sel = document.getElementById('ptToken');
    if (!sel) return;
    const aktive = (tokens || []).filter(t => t.is_active);
    sel.innerHTML = aktive.length
        ? aktive.map(t => `<option value="${escapeHtml(t.token)}">${escapeHtml(t.name)}</option>`).join('')
        : '<option value="">Ingen aktiv nøgle — opret én ovenfor</option>';
}

function renderPlannerTestCourts() {
    const body = document.getElementById('ptCourts');
    if (!body || body.children.length) return; // behold brugerens indtastning
    body.innerHTML = Array.from({ length: plannerCourtCount }, (_, i) => {
        const n = i + 1;
        const d = PT_NAVNE[i % PT_NAVNE.length];
        const inp = (cls, val, ph) => `<input type="text" class="pl-input ${cls} admin-input admin-input--sm" value="${escapeHtml(val)}" placeholder="${ph}">`;
        return `
        <tr data-court="${n}">
            <td><label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600;white-space:nowrap;">
                <input type="checkbox" class="pl-check pt-on" ${n <= 3 ? 'checked' : ''}> Bane ${n}
            </label></td>
            <td style="min-width:180px;">${inp('pt-s1', d[0], 'Navn / Makker')}</td>
            <td style="min-width:180px;">${inp('pt-s2', d[1], 'Navn / Makker')}</td>
            <td style="min-width:140px;">${inp('pt-subs', d[2], 'Navn, Navn')}</td>
            <td style="min-width:160px;">${inp('pt-note', d[3], 'fx Halvbane')}</td>
        </tr>`;
    }).join('');
}

function ptByg(tom) {
    const split = (s, sep) => String(s || '').split(sep).map(x => x.trim()).filter(Boolean);
    const matches = [];
    if (!tom) {
        document.querySelectorAll('#ptCourts tr[data-court]').forEach(row => {
            if (!row.querySelector('.pt-on').checked) return;
            const s1 = split(row.querySelector('.pt-s1').value, '/');
            const s2 = split(row.querySelector('.pt-s2').value, '/');
            const m = { courtNumber: Number(row.dataset.court), side1Player1: s1[0] || '', side2Player1: s2[0] || '' };
            if (s1[1]) m.side1Player2 = s1[1];
            if (s2[1]) m.side2Player2 = s2[1];
            const subs = split(row.querySelector('.pt-subs').value, ',');
            if (subs.length) m.substitutes = subs;
            const note = row.querySelector('.pt-note').value.trim();
            if (note) m.note = note;
            matches.push(m);
        });
    }
    return {
        roundId: `admin-test-${Date.now()}`,
        label: tom ? '' : document.getElementById('ptLabel').value.trim(),
        nextRoundStartsAt: tom ? '' : document.getElementById('ptNext').value.trim(),
        note: tom ? '' : document.getElementById('ptNote').value.trim(),
        forceNewMatch: document.getElementById('ptForce').checked,
        matches
    };
}

async function ptKald(sti, body) {
    const token = document.getElementById('ptToken').value;
    const out = document.getElementById('ptResult');
    out.style.display = 'block';
    if (!token) { out.innerHTML = '<span class="pl-status-err">Opret først en API-nøgle ovenfor.</span>'; return; }
    out.textContent = 'Sender…';
    const t0 = performance.now();
    try {
        const res = await fetch(`/api/integrations/${sti}`, {
            method: body ? 'POST' : 'GET',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined
        });
        const ms = Math.round(performance.now() - t0);
        let data = null;
        try { data = await res.json(); } catch { /* tomt svar */ }
        out.innerHTML = ptSvarHtml(res.status, ms, data);
        if (plannerLogVisible) loadPlannerLog();
    } catch (err) {
        out.innerHTML = `<span class="pl-status-err">Netværksfejl: ${escapeHtml(err.message)}</span>`;
    }
}

// Svar fra GET /api/integrations/results: en tabel + det rå JSON, som badmintonplanner.dk får
const PT_RESULTAT_STATUS = {
    completed: 'Færdigspillet',
    ended_early: 'Afsluttet før tid',
    walkover: 'Walkover',
    unfinished: 'Afbrudt (talt, ikke afgjort)'
};

function ptResultaterHtml(data) {
    const side = s => (s || []).filter(Boolean).map(escapeHtml).join(' / ');
    if (!data.results.length) {
        return '<div class="tekst-daempet luft-over-8">Ingen resultater i dag for denne nøgle endnu.</div>';
    }
    const raekker = data.results.map(r => {
        const saet = r.sets.length ? r.sets.map(x => `${x.side1}-${x.side2}`).join(', ') : '—';
        const vinder = r.winner === 1 ? side(r.side1) : r.winner === 2 ? side(r.side2) : '—';
        const rettet = r.updatedAt !== r.recordedAt ? ' <span class="tekst-daempet">(rettet)</span>' : '';
        return `<tr>
            <td>${r.courtNumber}</td>
            <td>${escapeHtml(r.label || r.roundId || '')}</td>
            <td>${side(r.side1)}</td>
            <td>${side(r.side2)}</td>
            <td class="nowrap">${escapeHtml(saet)}</td>
            <td>${escapeHtml(PT_RESULTAT_STATUS[r.status] || r.status)}</td>
            <td>${vinder}</td>
            <td>${r.source === 'entered' ? 'Tastet' : 'Talt'}</td>
            <td class="nowrap">${new Date(r.updatedAt).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}${rettet}</td>
        </tr>`;
    }).join('');
    return `<div style="overflow-x:auto;margin-top:8px;">
            <table class="pl-week">
                <thead><tr><th>Bane</th><th>Runde</th><th>Side 1</th><th>Side 2</th><th>Sæt</th><th>Status</th><th>Vinder</th><th>Kilde</th><th>Kl.</th></tr></thead>
                <tbody>${raekker}</tbody>
            </table>
        </div>
        <details class="luft-over-8"><summary style="cursor:pointer;color:var(--text-muted, rgba(255, 255, 255, 0.62));">Vis JSON (som badmintonplanner.dk får det)</summary>
            <pre style="white-space:pre-wrap;word-break:break-word;font-size:0.85em;margin:8px 0 0;">${escapeHtml(JSON.stringify(data, null, 2))}</pre>
        </details>`;
}

function ptSvarHtml(status, ms, data) {
    const ok = status >= 200 && status < 300;
    let html = `<div><span class="${ok ? 'pl-status-ok' : 'pl-status-err'}">HTTP ${status}</span> <span class="tekst-daempet">· ${ms} ms</span></div>`;
    if (!data) return html;
    if (ok && Array.isArray(data.results) && 'hasMore' in data) return html + ptResultaterHtml(data);
    if (data.error) html += `<div class="luft-over-6">${escapeHtml(data.error)}${data.code ? ` <span class="tekst-daempet">(${escapeHtml(data.code)})</span>` : ''}</div>`;
    if (Array.isArray(data.details)) html += `<div class="tekst-daempet">${data.details.map(escapeHtml).join('<br>')}</div>`;
    if (Array.isArray(data.results)) {
        html += '<div class="luft-over-8">' + data.results.map(r => {
            const s = r.status === 'shown' ? '✓ vist' : r.status === 'cleared' ? '– ryddet' : `✗ afvist (${PL_AARSAG[r.reason] || r.reason})`;
            const prev = r.previous ? ` <span class="tekst-daempet">før: ${escapeHtml(r.previous.side1)} vs ${escapeHtml(r.previous.side2)}${r.previous.counted ? `, ${escapeHtml(r.previous.sets)} sæt` : ''}</span>` : '';
            return `<div>Bane ${r.courtNumber}: ${s}${prev}</div>`;
        }).join('') + '</div>';
        if (data.replayed) html += '<div class="tekst-daempet">Gentaget kald — samme roundId som sidst, banerne blev ikke rørt.</div>';
    }
    if (data.integrationEnabled !== undefined && !Array.isArray(data.results)) {
        const v = w => w ? `${plDagNavn(w.ugedag).toLowerCase()} ${w.from.replace(':', '.')}–${w.to.replace(':', '.')}` : '';
        html += `<div class="luft-over-8">Integration: ${data.integrationEnabled ? 'aktiv' : 'slået fra'} · ${data.openNow ? `<span class="pl-status-ok">åbent nu</span> (${v(data.window)}), bane ${data.courtsNow.join(', ')}` : `lukket${data.nextWindow ? `, næste: ${v(data.nextWindow)}` : ''}`}</div>`;
        if (data.currentRound) html += `<div>Vist runde: ${escapeHtml(data.currentRound.label || data.currentRound.roundId || '')} (modtaget ${new Date(data.currentRound.receivedAt).toLocaleTimeString('da-DK')})</div>`;
        else html += '<div class="tekst-daempet">Ingen runde vises lige nu.</div>';
    }
    return html;
}

// ==================== HOLDKAMP: REGLER, U9-BYT OG GOLDEN SET ====================
//
// Reglerne (Fælles reglement for ungdomsholdturneringen, § 7, § 15 og § 22)
// ligger i js/holdkamp-formater.js. Her vises de på det aktive holdkamp-kort:
// bemærkninger til opstillingen, U9-bytteforslaget og golden set ved 3–3.

let sidsteHoldkampe = []; // seneste aktive holdkampe (til afslut-advarslen)

const regelBoks = (farve, indhold) =>
    `<div style="margin-bottom:12px;padding:10px 14px;border-radius:8px;font-size:0.88em;line-height:1.5;
                 background:rgba(${farve},0.10);border:1px solid rgba(${farve},0.35);color:var(--text-primary, #eaeaea);">${indhold}</div>`;

function renderHoldkampRegelBlok(tm) {
    let html = '';
    const navne = { 1: tm.team1_name, 2: tm.team2_name };

    const fund = HoldkampFormater.tjekOpstilling(tm.format, tm.games || [], navne);
    if (fund.length) {
        html += regelBoks('240,165,0',
            `<div class="tekst-advarsel fed luft-under-4">Bemærkninger til opstillingen</div>` +
            fund.map(f => `<div>• ${escapeHtml(f.tekst)}</div>`).join(''));
    }

    // U9: de samme to spillere mødes to gange i single (§ 7 stk. 6 c)
    if (tm.format === 'u9_3spillere') {
        const moeder = HoldkampFormater.dobbeltMoeder(tm.games || []);
        if (moeder.length) {
            const m = moeder[0];
            const f = HoldkampFormater.byttForslag(tm.games || []);
            const gA = f && tm.games[f.idxA], gB = f && tm.games[f.idxB];
            const kanByttes = f && gA.status === 'pending' && gB.status === 'pending';
            const knap = kanByttes
                ? `<button onclick="byttU9Singler(${tm.id}, ${gA.id}, ${gB.id}, ${f.hold}, ${f.a}, ${f.b})" class="btn-primary btn-sm luft-over-8">Byt ${escapeHtml(navne[f.hold])}s spillere i ${f.a}. og ${f.b}. single</button>`
                : '';
            html += regelBoks('217,44,63',
                `<div class="fed luft-under-4">${escapeHtml(m.spiller1)} og ${escapeHtml(m.spiller2)} mødes i både ${m.a}. og ${m.b}. single</div>
                 <div style="color:var(--text-secondary, rgba(255, 255, 255, 0.78));">Hvis begge klubber er enige, kan der byttes rundt på to singler fra toppen af holdskemaet (§ 7 stk. 6 c).</div>
                 ${f ? '' : '<div class="tekst-sekundaer luft-over-4">Der er ikke fundet et byt, der løser det — ret spillerne under Rediger.</div>'}
                 ${f && !kanByttes ? '<div class="tekst-sekundaer luft-over-4">En af kampene er allerede i gang, så der kan ikke byttes.</div>' : ''}
                 ${knap}`);
        }
    }

    // Golden set ved 3–3 (§ 7 stk. 1 e)
    const gs = HoldkampFormater.goldenSetStatus(tm);
    if (gs.kraeves) {
        const vaelger = (hold, n) => {
            const id = `gs_${tm.id}_${hold}_${n}`;
            const opts = gs.deltagere[hold].map(navn => `<option value="${escapeHtml(navn)}">${escapeHtml(navn)}</option>`).join('');
            return `<select id="${id}" onfocus="holdkampCourtSelectOpen=true" onblur="holdkampCourtSelectOpen=false"
                            class="admin-input admin-input--sm luft-under-6">
                        <option value="">— Vælg spiller —</option>${opts}</select>`;
        };
        html += regelBoks('201,162,39',
            `<div style="color:var(--color-warning, #ffb02e);font-weight:bold;font-size:1.05em;margin-bottom:4px;">3–3: Der skal spilles golden set</div>
             <div style="color:var(--text-secondary, rgba(255, 255, 255, 0.78));margin-bottom:10px;">Ét sæt, spillet som et 3. sæt, med en double i en ny konstellation af spillere, der har deltaget i holdkampen.
                 Vinderen vinder holdkampen 4–3 (§ 7 stk. 1 e).</div>
             <div class="gitter-2">
                 <div><div class="hold-navn hold-navn--1">${escapeHtml(tm.team1_name)}</div>${vaelger(1, 1)}${vaelger(1, 2)}</div>
                 <div><div class="hold-navn hold-navn--2">${escapeHtml(tm.team2_name)}</div>${vaelger(2, 1)}${vaelger(2, 2)}</div>
             </div>
             <button onclick="opretGoldenSet(${tm.id})" class="btn-primary luft-over-6">Opret golden set</button>
             <div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.82em;margin-top:8px;">Kan et hold ikke stille et nyt par (fx ved afbud fra 2 spillere), tabes golden set uden kamp (§ 22 stk. 1 c).
                 Opret det så med de spillere, der er, og registrér W.O. under Manuel.</div>`);
    }
    return html;
}

async function opretGoldenSet(tmId) {
    const tm = sidsteHoldkampe.find(t => t.id === tmId);
    if (!tm) return;
    const v = (hold, n) => document.getElementById(`gs_${tmId}_${hold}_${n}`)?.value || '';
    const status = HoldkampFormater.goldenSetStatus(tm);
    for (const hold of [1, 2]) {
        const fejl = HoldkampFormater.tjekGoldenSetPar(status, hold, v(hold, 1), v(hold, 2));
        if (fejl) {
            showMessage('Golden set', `${hold === 1 ? tm.team1_name : tm.team2_name}: ${fejl}`);
            return;
        }
    }
    try {
        await api.createGoldenSet(tmId, {
            team1Player1: v(1, 1), team1Player2: v(1, 2),
            team2Player1: v(2, 1), team2Player2: v(2, 2)
        });
        holdkampCourtSelectOpen = false;
        await loadActiveHoldkamp();
    } catch (error) {
        showMessage('Kunne ikke oprette golden set', error.message || 'Ukendt fejl');
    }
}

async function byttU9Singler(tmId, gameIdA, gameIdB, hold, a, b) {
    const tm = sidsteHoldkampe.find(t => t.id === tmId);
    const gA = tm && tm.games.find(g => g.id === gameIdA);
    const gB = tm && tm.games.find(g => g.id === gameIdB);
    if (!gA || !gB) return;
    const holdnavn = hold === 1 ? tm.team1_name : tm.team2_name;
    const felt = `team${hold}_player1`;
    const ok = await BadmintonUtils.confirmDialog(
        'Byt singler',
        `${holdnavn}: ${gA[felt] || '?'} flyttes til ${b}. single og ${gB[felt] || '?'} til ${a}. single.\n\n` +
        'Det må kun gøres, hvis begge klubber er enige (§ 7 stk. 6 c).'
    );
    if (!ok) return;
    const key = `team${hold}Player1`;
    try {
        await api.updateTeamMatchGame(tmId, gameIdA, { [key]: gB[felt] || '' });
        await api.updateTeamMatchGame(tmId, gameIdB, { [key]: gA[felt] || '' });
        await loadActiveHoldkamp();
    } catch (error) {
        showMessage('Fejl', 'Kunne ikke bytte singlerne: ' + (error.message || 'Ukendt fejl'));
    }
}

// Regeltjek i "Opret ny holdkamp"-formularen (opdateres mens der tastes)
function holdkampFormGames(format) {
    const formatDef = HOLDKAMP_FORMATS[format];
    if (!formatDef) return [];
    const data = {};
    document.getElementById('holdkampGamesInputContainer').querySelectorAll('input').forEach(input => {
        (data[input.dataset.game] = data[input.dataset.game] || {})[input.dataset.field] = input.value.trim();
    });
    return formatDef.games.map((cat, i) => ({
        category: cat,
        team1Player1: data[i]?.t1p1 || '',
        team1Player2: data[i]?.t1p2 || '',
        team2Player1: data[i]?.t2p1 || '',
        team2Player2: data[i]?.t2p2 || ''
    }));
}

function opdaterHoldkampFormRegler() {
    const el = document.getElementById('holdkampRegler');
    if (!el) return;
    const format = document.getElementById('holdkampFormat').value;
    const navne = {
        1: document.getElementById('holdkampTeam1Name').value.trim() || 'Hold 1',
        2: document.getElementById('holdkampTeam2Name').value.trim() || 'Hold 2'
    };
    const games = holdkampFormGames(format);
    const fund = HoldkampFormater.tjekOpstilling(format, games, navne);
    let html = '';
    if (fund.length) {
        html += regelBoks('240,165,0',
            `<div class="tekst-advarsel fed luft-under-4">Bemærkninger til opstillingen</div>` +
            fund.map(f => `<div>• ${escapeHtml(f.tekst)}</div>`).join(''));
    }
    if (format === 'u9_3spillere') {
        const m = HoldkampFormater.dobbeltMoeder(games)[0];
        if (m) {
            html += regelBoks('217,44,63',
                `${escapeHtml(m.spiller1)} og ${escapeHtml(m.spiller2)} mødes i både ${m.a}. og ${m.b}. single. ` +
                'Hvis begge klubber er enige, kan der byttes rundt på to singler fra toppen af holdskemaet (§ 7 stk. 6 c).');
        }
    }
    el.innerHTML = html;
}
