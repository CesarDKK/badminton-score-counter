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
let courtTimers = {}; // Store timer values and timestamps for each court
let timerUpdateInterval = null;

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
    if (!AdminMenu.adgang) return;   // på vej til den første side, brugeren må se
    // Multi-tenant: klub admin login via club-login.html — redirect hertil hvis ikke logget ind
    try {
        const mode = await api.getMode();
        if (mode.mode === 'club' && !api.token) {
            // Blev sessionen afvist imens, er api.js på vej til det rigtige login (fx Min side)
            if (!api._afslutter) window.location.href = '/club-login.html';
            return;
        }
    } catch {}

    if (api.token) {
        showDashboard();
    }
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

    // Holdkamp
    document.getElementById('holdkampFormat').addEventListener('change', onHoldkampFormatChange);
    document.getElementById('startHoldkampBtn').addEventListener('click', startHoldkamp);
    document.getElementById('resetHoldkampFormBtn').addEventListener('click', resetHoldkampForm);

    // Tournament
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

    // Banens skuffe (admin-oversigt.js)
    document.querySelector('#editCourtModal .close-modal').addEventListener('click', lukSkuffe);

    document.getElementById('saveCourtChanges').addEventListener('click', saveCourtChanges);
    document.getElementById('resetCourt').addEventListener('click', resetCourtConfirm);
    document.getElementById('editDoublesMode').addEventListener('change', toggleEditDoublesMode);
    document.getElementById('editTournamentMatchSelect').addEventListener('change', onEditTournamentMatchChange);
    document.getElementById('editTournamentMatchSearch').addEventListener('input', visTurneringsValg);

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

// Afsnittene på admin.html: adressen efter # → siden i menuen (js/admin-menu.js)
// og funktionen, der viser den. Ukendt adresse eller ingen adgang: Oversigt.
const AFSNIT = {
    oversigt: { side: 'oversigt', vis: () => showCourtOverview() },
    holdkamp: { side: 'holdkamp', vis: () => showHoldkamp() },
    tournament: { side: 'tournament', vis: () => showTournament() },
    history: { side: 'history', vis: () => showMatchHistory() },
    'device-tokens': { side: 'devicetokens', vis: () => showDeviceTokens() },
    livestream: { side: 'livestream', vis: () => showLivestream() },
    brugere: { side: 'users', vis: () => showBrugere() },
    planner: { side: 'planner', vis: () => showPlanner() }
};

function visAfsnit() {
    const a = AFSNIT[window.location.hash.slice(1)];
    return (a && AdminMenu.maaSe(a.side) ? a : AFSNIT.oversigt).vis();
}
window.addEventListener('hashchange', () => { if (api.token) visAfsnit(); });

async function showDashboard() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('adminDashboard').style.display = 'block';

    try {
        // Load and display court overview
        await loadCourtOverview();

        // Start auto-refresh every 2 seconds
        startAutoRefresh();
        // Tallene ved menupunkterne, også mens en anden del af admin er åben
        synligInterval(opdaterHandling, 30000);

        // Afsnittet i adressen (fx admin.html#holdkamp), hvis brugeren har adgang
        if (window.location.hash.length > 1) await visAfsnit();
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
                    if (currentEditingCourt != null) {
                        api.getSettings().then(() => opdaterU9IDialog()).catch(() => {});
                    }
                }
                // En delkamp er tildelt eller har fået resultat: hent holdkampene nu
                if (event && event.type === 'holdkamp') ov.kampeHentet = 0;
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

// ── Tablets' batteri (klubbens egne tablets, dvs. faste bane-adgangslinks) ──
// Tælleren sender batteriet med sit livstegn hvert 10. sekund, mens skærmen er
// tændt; serveren holder det i hukommelsen (backend/taeller/batteri.js).
// Private telefoner (QR-koden) er der aldrig.
const BATTERI_GAMMEL_SEK = 120;          // ældre = skærmen slukket / ingen forbindelse
let _tabletBatterier = [];

async function hentTabletBatterier() {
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

// Adgangslinks: alle tablets, der bruger linket
function renderTabletBatterier(liste) {
    if (!liste.length) return '';
    return liste.map(b => {
        const alder = batteriAlder(b);
        const hvornaar = alder > BATTERI_GAMMEL_SEK ? `sidst set for ${skaermVarighed(alder)} siden` : 'lige nu';
        return `<section class="dt-enhed">
            <div class="dt-enhed__top"><strong>${escapeHtml(b.enhed || 'Tablet')}</strong><span>${batteriMaerke(b)}</span></div>
            <div class="dt-linje tekst-daempet">${[b.bane ? `Bane ${b.bane}` : '', b.lader ? 'lader' : '', hvornaar].filter(Boolean).join(' · ')}</div>
        </section>`;
    }).join('');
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

async function openEditModal(courtNumber) {
    if (!await maaSkifteBane(courtNumber)) return;
    currentEditingCourt = courtNumber;

    try { await api.getSettings(); } catch (e) { /* de seneste kendte indstillinger */ }
    document.getElementById('editCourtNumber').textContent = baneNavnAdmin(courtNumber);
    opdaterU9Boks();

    try {
        const state = await api.getGameState(courtNumber);
        if (currentEditingCourt !== courtNumber) return;   // en anden bane er åbnet imens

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
        if (currentEditingCourt !== courtNumber) return;

        visSkuffe(courtNumber);
    } catch (error) {
        console.error(`Failed to load court ${courtNumber} for editing:`, error);
        lukSkuffe();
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
        data-tast="kunTal(this); turneringResultatVinder(${m.id})">`;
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
                    <button id="trWO_${m.id}" data-klik="toggleTurneringWO(${m.id})" class="btn-secondary btn-sm${k.wo ? ' er-valgt' : ''}">W.O.</button>
                    <button id="trFoerTid_${m.id}" data-klik="toggleTurneringFoerTid(${m.id})" class="btn-secondary btn-sm${k.foerTid ? ' er-valgt' : ''}">Før tid</button>
                </div>
            </div>
            ${paaBane}
            <div class="formular-boks__knapper">
                <button data-klik="gemTurneringResultat(${tournamentId}, ${m.id})" class="btn-primary btn-sm">Gem resultat</button>
                <button data-klik="toggleTurneringResultat(${m.id}, '${hvor}')" class="btn-secondary btn-sm">Annuller</button>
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
    if (hvor === 'historik') await hentHistorikFane('tournament');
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

        lukSkuffe();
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

                        lukSkuffe();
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

function hideAllSections() {
    // Stop ALLE sektions-pollere når vi skifter væk. Tidligere stoppede hver
    // show*-funktion kun nogle af dem, så fx holdkamp- og turnerings-pollerne
    // (3 sek.) kunne blive ved med at køre — og hobe sig op — resten af sessionen.
    // Baneoversigtens poller stoppes også her; showCourtOverview starter den igen.
    stopHoldkampRefresh();
    stopTournamentRefresh();
    stopAutoRefresh();
    lukSkuffe();
    AdminUI.lukSkuffe();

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
    AdminMenu.saetAktiv('oversigt');
    history.replaceState(null, '', '#oversigt');
    // Tegn straks, og start poller, SSE og ur igen: hideAllSections stoppede dem,
    // da en anden fane blev åbnet (også ved start på admin.html#holdkamp) — uden
    // dette stod point, status og varighed stille, til siden blev genindlæst
    startAutoRefresh();
}


// ==================== HOLDKAMP ====================

let holdkampRefreshTimer = null;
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
    AdminMenu.saetAktiv('holdkamp');
    Papirkurv.hent();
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
        nyHoldkampAaben = null;   // foldes sammen igen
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

// bane: valgt i telefonens ark (admin-holdkamp.js) — ellers står den i linjens liste.
// Svarer true, når kampen er sat på banen
async function assignCourtToGame(teamMatchId, gameId, bane = null) {
    const select = bane ? null : document.getElementById(`courtSelect_${gameId}`);
    const courtNumber = bane || parseInt(select?.value);
    if (!courtNumber) return;
    if (select?.options[select.selectedIndex]?.disabled) {
        showMessage('Bane optaget', 'Denne bane er allerede i brug. Vælg en ledig bane.');
        return;
    }
    try {
        const svar = await medBaneBekraeftelse((force, ekstra) => api.updateTeamMatchGame(teamMatchId, gameId, {
            courtNumber,
            status: 'active',
            kunLedig: true,   // en anden holdleder kan have taget banen, siden listen blev hentet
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
        return true;
    } catch (error) {
        console.error('Failed to assign court:', error);
        const msg = error.status === 409 ? error.message : 'Kunne ikke tildele bane. Prøv igen.';
        showMessage(error.status === 409 ? 'Bane optaget' : 'Fejl', msg);
        if (error.status === 409) await loadActiveHoldkamp();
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
        lukRetDelkamp(gameId);
        await loadActiveHoldkamp();
    } catch (error) {
        console.error('Failed to save game edit:', error);
        showMessage('Fejl', 'Kunne ikke gemme ændringerne. Prøv igen.');
    }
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
        lukRetDelkamp(gameId);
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
            showMessage('Intet resultat på banen', 'Kampen på banen er ikke afgjort længere. Tast resultatet under "Ret".');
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
        showMessage('Fejl', 'Kunne ikke melde resultatet ind. Prøv igen, eller tast det under "Ret".');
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
            mangler.push(`${navn} (spillet færdig på bane ${baneNavnAdmin(g.court_number)}, resultatet er ikke meldt ind)`);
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

    if (bpLivescoreFormAaben === tm.id) {
        return `<div class="am-lille luft-under-6">Hjemmeklubben åbner for livescore på badmintonplayer.dk under klubnavn → "Indberet resultat" → "Åben for Live Score" og får en kode. Skriv koden her (står der ingen kode, så lad feltet være tomt).</div>
             <div class="raekke">
                <input id="bpKode_${tm.id}" type="text" autocomplete="off" maxlength="64" placeholder="Livescore-kode" class="admin-input admin-input--sm" style="width:auto;">
                <button data-klik="gemBpLivescore(${tm.id})" class="btn-primary btn-sm">Send livescore</button>
                <button data-klik="lukBpLivescore()" class="btn-secondary btn-sm">Annuller</button>
             </div>`;
    }

    // Kun med en gemt kode — den giver lov til at gemme kladden
    const overfoer = s.kodeSat
        ? `<button data-klik="visBpKladde(${tm.id})" class="btn-secondary btn-sm">Overfør resultater</button>` : '';

    if (!s.til) {
        return `<div><span class="am-prik am-prik--graa"></span>Livescore sendes ikke (kamp ${escapeHtml(String(s.kampnr))})</div>
            <div class="raekke luft-over-12"><button data-klik="aabnBpLivescore(${tm.id})" class="btn-secondary btn-sm">Send livescore</button>${overfoer}</div>`;
    }

    const kl = s.sidstSendt ? new Date(s.sidstSendt).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : null;
    const fejl = s.status && s.status !== 'ok';
    const linjer = [
        fejl ? `<div class="tekst-advarsel">${escapeHtml(s.status)}</div>`
             : `<div><span class="am-prik"></span>Livescore sendes${kl ? ` · sidst kl. ${kl}` : ''}</div>`,
        s.ukoblede && s.ukoblede.length
            ? `<div class="tekst-advarsel">${s.koblede} af ${s.delkampe} delkampe er fundet på badmintonplayer.dk — de øvrige sendes ikke.</div>`
            : ''
    ].join('');
    return `${linjer}<div class="raekke luft-over-12">${overfoer}
         <button data-klik="stopBpLivescore(${tm.id})" class="btn-secondary btn-sm">Stop livescore</button></div>`;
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
    await tegnHoldkampeIgen();
    const felt = document.getElementById(`bpKode_${id}`);
    if (felt) felt.focus();
}

function lukBpLivescore() {
    bpLivescoreFormAaben = null;
    tegnHoldkampeIgen();
}

async function gemBpLivescore(id) {
    const felt = document.getElementById(`bpKode_${id}`);
    const kode = felt ? felt.value.trim() : '';
    try {
        const s = await api.setBpLivescore(id, { til: true, kode });
        bpLivescoreStatus.set(id, s);
        bpLivescoreFormAaben = null;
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
        return `<img data-player="${safe}" data-klik="setTournamentPlayerLogo(this.dataset.player)" src="${escapeHtml(logo.url)}" title="Skift klub-logo — ${safe}" data-billedfejl="skjul" style="height:22px; width:auto; max-width:40px; object-fit:contain; margin-left:4px; vertical-align:middle; cursor:pointer;">`;
    }
    // Intet logo → tydelig stiplet "mangler"-markør (klik for at tilføje)
    return `<button data-player="${safe}" data-klik="setTournamentPlayerLogo(this.dataset.player)" title="Tilføj klub-logo — ${safe}" style="padding:1px 5px; margin-left:4px; background:transparent; color:var(--color-warning, #ffb02e); border:1px dashed var(--color-warning, #ffb02e); border-radius:3px; cursor:pointer; font-size:0.72em; vertical-align:middle;">${Ikon('maerke')}</button>`;
}

// Saet/ret en turneringsspillers klub-logo (gemmes pr. navn i player_logos -> slaar
// igennem alle kampe spilleren er i).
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
        `${holdkampBetegnelse(id)} og alle dens delkampe og resultater slettes. Holdkampen kan hentes tilbage fra papirkurven i 30 dage.`,
        [
            {
                text: 'Slet',
                style: 'danger',
                callback: async () => {
                    try {
                        await api.deleteTeamMatch(id);
                        AdminUI.kvittering('Holdkampen er lagt i papirkurven');
                        Papirkurv.hent();
                        await loadActiveHoldkamp();
                    } catch (error) {
                        showMessage('Fejl', 'Kunne ikke slette holdkampen: ' + (error.message || 'Ukendt fejl'));
                    }
                }
            },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]
    );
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
    // Indtastet i hånden ("15-11 12-15 15-9", side 1 først): ingen navne at vende efter.
    // Med tre sæt lignede det ellers "<navn> 12-15 <navn>", så kun andet sæt kom med
    if (/^\d+-\d+(\s+\d+-\d+)*$/.test(rawSetScores.trim())) return rawSetScores.trim().split(/\s+/);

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

// Cleanup on page unload — pagehide (ikke beforeunload) bevarer browserens bfcache
window.addEventListener('pagehide', function() {
    stopAutoRefresh();
});

// Navneforslag i turneringens felter: lokalKilde(det skrevne) giver turneringens egne
// spillere ([{ name, info, logoUrl }]). Fri indtastning virker stadig.
function setupPlayerNameAutocomplete(inputId, lokalKilde) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.setAttribute('autocomplete', 'off');
    input.parentNode.classList.add('har-forslag');

    // Create autocomplete container
    const autocompleteContainer = document.createElement('div');
    autocompleteContainer.id = `${inputId}-autocomplete`;
    autocompleteContainer.className = 'autocomplete-dropdown';
    autocompleteContainer.style.display = 'none';

    // Insert after input field
    input.parentNode.insertBefore(autocompleteContainer, input.nextSibling);

    const visForslag = () => showAutocompleteResults(lokalKilde(input.value.trim()), inputId);

    input.addEventListener('input', visForslag);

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
        visForslag();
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


        const logo = !logoKolonne ? ''
            : player.logoUrl
                ? `<img class="autocomplete-logo" src="${escapeHtml(player.logoUrl)}" alt="" data-billedfejl="usynlig">`
                : '<span class="autocomplete-logo"></span>';

        item.innerHTML = `
            ${logo}
            <div class="autocomplete-tekst">
                <div class="autocomplete-name">${escapeHtml(player.name)}</div>
                ${player.info ? `<div class="autocomplete-info">${escapeHtml(player.info)}</div>` : ''}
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
}

// ── Livestream: USB-kamera på TV-PC'en → YouTube (se backend/screens/livestream.js) ──
// Nøglen vises aldrig igen, når den er gemt — kun de sidste 4 tegn
let _livestream = null;
let _livestreamBaner = 0;
let livestreamInterval = null;

async function showLivestream() {
    hideAllSections();
    document.getElementById('livestreamSection').style.display = 'block';
    AdminMenu.saetAktiv('livestream');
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
            <button class="btn-secondary btn-sm" data-klik="livestreamKameraVisning(${Number(pc.tokenId)}, false, ${Number(bane)})">Luk kameravisningen</button>`;
    }
    const spaerret = livestreamVisningSpaerret(pc.status);
    return `<button class="btn-secondary btn-sm" data-klik="livestreamKameraVisning(${Number(pc.tokenId)}, true, ${Number(bane)})"${spaerret ? ' disabled' : ''}>Vis kamera på TV'et</button>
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
    'turneringskamp-sprunget-over': 'Klar — turneringskampen er stoppet på tabletten, den næste med "Stream kampen" sendes af sig selv',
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
    return ` <a href="#" data-klik="visLivestreamFejl(${Number(bane)});return false;" class="haendelse-log-link">${aaben ? 'Skjul detaljer' : 'Vis detaljer'}</a>`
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
    return `<select class="admin-input admin-input--sm" data-felt="${felt}" data-skift="livestreamIndstillingAendret()">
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
                <button class="btn-primary btn-sm" data-klik="gemLivestreamIndstillinger()">Gem fælles indstillinger</button>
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
                <button class="btn-primary btn-sm" data-klik="forbindLivestreamYoutube()">Forbind YouTube-kanal</button>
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
                   <button class="btn-primary btn-sm" data-klik="forbindLivestreamYoutube()">Forbind igen</button>`
                : ''}
                <button class="btn-danger btn-sm" data-klik="fjernLivestreamYoutube()">Fjern forbindelsen</button></div>
            <div class="ls-faelles-felter">
                <label><span class="felt-etiket">Hvem kan se udsendelserne</span>
                    <select class="admin-input admin-input--sm" id="lsYtSynlighed" data-skift="gemLivestreamYoutube()">
                        ${LS_SYNLIGHED.map(([v, t]) => `<option value="${v}"${i.ytSynlighed === v ? ' selected' : ''}>${t}</option>`).join('')}
                    </select></label>
                <label class="ls-flueben"><input type="checkbox" id="lsYtBoern"${i.ytBoern ? ' checked' : ''} data-skift="gemLivestreamYoutube()"> Lavet til børn</label>
            </div>
            <p class="tekst-mindre tekst-daempet ls-hjaelp">En ny udsendelse oprettes, hver gang en bane begynder at sende — én pr. delkamp i en holdkamp,
                pr. turneringskamp, pr. kamp startet på tabletten og pr. "Send hele dagen". Den går live af sig selv og afsluttes, når banen holder op; videoen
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
                    <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-skift="uploadLivestreamLogo(this)"></label>
                ${k.upload ? `<button class="btn-danger btn-sm" data-klik="fjernLivestreamLogo()">${db ? 'Brug logo-databasens igen' : 'Fjern'}</button>` : ''}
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
            <button class="btn-secondary btn-sm" data-klik="stopLivestreamHoldkamp(${b.bane}, false)">Send holdkampen igen</button></div>`;
    }
    // Tablettens "Stop for denne kamp" (migration 055): kun delkampen på banen
    if (h.sprunget) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--neutral">Kampen stoppet</span>
            <span class="tekst-mindre tekst-daempet">Delkampen på banen i ${hold} er stoppet på tabletten. Den næste delkamp sendes igen af sig selv</span>
            <button class="btn-danger btn-sm" data-klik="stopLivestreamHoldkamp(${b.bane}, true)">Stop for i dag</button></div>`;
    }
    if (h.sendes) {
        return `<div class="ls-holdkamp"><span class="maerke maerke--igang">Holdkamp</span>
            <span class="tekst-mindre tekst-daempet">${hold} sendes af sig selv, så længe den spilles${delkamp}</span>
            <button class="btn-danger btn-sm" data-klik="stopLivestreamHoldkamp(${b.bane}, true)">Stop for i dag</button></div>`;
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
    const stop = `<button class="btn-danger btn-sm" data-klik="stopLivestreamBane(${b.bane})">Stop</button>`;
    if (b.start === 'hele-dagen') {
        // Hele dagen sender alt på banen — holdkampens egen linje ville kun forvirre
        return `<span class="maerke maerke--igang">Sendes hele dagen</span>
            <span class="tekst-mindre tekst-daempet">også mellem kampene, til kl. ${kl(b.til)}</span>${stop}`;
    }
    const holdkamp = livestreamHoldkampHtml(b);
    if (b.start === 'valgt') return `${holdkamp}<span class="tekst-mindre tekst-daempet">Startet på tabletten — kampen på banen sendes</span>${stop}`;
    if (b.start === 'klar') return `${holdkamp}<span class="tekst-mindre tekst-daempet">Startet på tabletten — den næste kamp sendes, hvis den starter inden kl. ${kl(b.til)}</span>${stop}`;
    return `${holdkamp}<button class="btn-secondary btn-sm" data-klik="startLivestreamHeleDagen(${b.bane})">Send hele dagen</button>
        <span class="tekst-mindre tekst-daempet">alt på banen, også mellem kampene, til TV-PC'en slukker kl. 23:59 — kun når alle spillere har sagt ja</span>`;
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
    // Hele dagen spørger ikke kampene: også ungdom og turneringskampe uden "Stream kampen" sendes
    if (!await BadmintonUtils.confirmDialog('Har alle sagt ja?',
        `Alle kampe på bane ${baneNavnAdmin(bane)} sendes resten af dagen — også ungdomskampe og turneringskampe, hvor "Stream kampen" ikke er sat. ` +
        'Alle spillere, og forældre til spillere under 18, skal have sagt ja.\n\n' +
        'Er det kun nogle af kampene? Så sæt "Stream kampen" på dem under Turnering — de sendes af sig selv.',
        { okText: 'Alle har sagt ja — send' })) return;
    try {
        await api.request(`/livestream/baner/${bane}/hele-dagen`, { method: 'POST', body: JSON.stringify({ bekraeftet: true }) });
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
            Kameraet er et USB-kamera i TV-PC'en eller et netværkskamera (AXIS) på hallens net. Holdkampe sendes af sig selv — én video pr. delkamp, fra den
            sættes på banen, til ${efter ? `${efter} ${efter === 1 ? 'minut' : 'minutter'} efter` : 'lige når'} den er afgjort. Ungdomsholdkampe
            sendes ikke af sig selv (fluebenet kan rettes under Holdkamp). Turneringskampe med "Stream kampen" sendes også af sig selv.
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
    return `<select class="admin-input admin-input--sm" aria-label="Kamera til bane ${bane}" data-skift="saetLivestreamKamera(${bane}, this.value)">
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
    return `<select class="admin-input admin-input--sm ls-kamera-valg" aria-label="Kamera på PC'en til bane ${pc.bane}"${s.kameraFormater ? ` title="Kameraet kan: ${escapeHtml(s.kameraFormater)}"` : ''} data-skift="saetLivestreamPcKamera(${pc.bane}, ${Number(pc.tokenId)}, this.value)">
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
                                <select class="admin-input admin-input--sm ls-kilde" aria-label="USB- eller netværkskamera på bane ${b.bane}" data-skift="livestreamKilde(${b.bane}, this.value)">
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
                            <label class="ls-flueben"><input type="checkbox" class="ls-lyd"${b.lyd ? ' checked' : ''} data-skift="livestreamLydAendret(this)"> Lyd fra kameraets mikrofon</label>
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
                    <button class="btn-primary btn-sm" data-klik="gemLivestream(${b.bane})">Gem bane ${b.bane}</button></span>
            </div>
        </div>`;
}

// YouTube-rækken: nøglen fra kanalen (og udsendelsen lige nu) — eller den
// indtastede nøgle. Med kanalen forbundet er en indtastet nøgle kun reserve og
// gemt væk under en fold
function livestreamNoegleHtml(b) {
    const yt = livestreamYoutubeVirker();
    const felt = `<input type="password" class="admin-input admin-input--sm ls-noegle" autocomplete="off" spellcheck="false"
                aria-label="Stream-nøgle til bane ${b.bane}" data-tast="livestreamNoegleIndtastet(this)"
                placeholder="${b.noegle ? 'Indsæt for at skifte nøgle' : yt ? 'Kun hvis YouTube-kanalen ikke virker' : 'Indsæt nøglen fra YouTube Studio'}">`;
    const gemt = b.noegle
        ? `<span class="maerke maerke--vundet">✓ ${yt ? 'Egen nøgle gemt' : 'Nøgle gemt'}</span>
           <span class="tekst-mindre tekst-daempet">slutter på <code>${escapeHtml(b.noegle.replace(/^…/, ''))}</code>${yt ? ' — bruges, hvis YouTube-kanalen ikke virker' : ''}</span>
           <button class="btn-danger btn-sm" data-klik="fjernLivestreamNoegle(${b.bane})">Fjern nøglen</button>`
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
                        <button class="btn-secondary btn-sm" data-klik="gemNetKamera(${Number(bane)}, ${id})">${pc.net ? 'Gem ændringen' : 'Gem netværkskameraet'}</button>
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
        `<button type="button" class="btn-secondary btn-sm" data-klik="brugNetKamera(${Number(pc.bane)}, '${escapeHtml(k.vaert)}')"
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
            ? `<button data-klik="bpTjekNu(${w.id}, this)" class="btn-primary btn-sm">Tjek nu</button>
               <button data-klik="bpStopWatcher(${w.id})" class="btn-secondary btn-sm">Stop</button>`
            // Afsluttede rækker ("Kom aldrig", "Kunne ikke oprettes", "Holdkamp
            // oprettet") stod ellers i 12 timer uden mulighed for at fjerne dem.
            // Fjerner kun linjen her — en oprettet holdkamp ligger i sin egen tabel.
            : `<button data-klik="bpStopWatcher(${w.id})" class="btn-secondary btn-sm"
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

document.getElementById('bpVagtLogBoks').addEventListener('toggle', (e) => { if (e.target.open) bpLoadVagtLog(); });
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
                <button data-klik="bpCreate()" type="button" class="btn-primary bp-opret-knap nowrap">Opret Holdkamp</button>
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
            <button data-klik="bpCreate()" id="bpCreateBtn" type="button" class="btn-primary btn-lg btn-block luft-over-8 bp-opret-knap">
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
        nyHoldkampAaben = null;   // foldes sammen igen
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
    AdminMenu.saetAktiv('tournament');
    Papirkurv.hent();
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
        if (visOpret) fyldSkaermValg(document.getElementById('opretSkaermValg'));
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
        ${AdminMenu.maaSe('holdkamp') ? '<a href="#holdkamp" class="btn-primary">Gå til Holdkamp</a>' : ''}
    `;
}

// ---- Turneringstilstand og QR-kode, der følger turneringen ----
// Den, der opretter, får det at vide på forhånd og kan sige nej
// (backend/config/turneringSkaerme.js). Samme felter under "Opret" og "Importer".
const SKJULTE_KNAPPER = '"Ryd banen", "Skift til double", "Format" og "Del banen til U9"';

// import: kampenes tider er kendt, så tilstanden kan vente til første kampdag
function skaermValgHtml(tilImport = false) {
    const naar = tilImport
        ? 'Det sker på dagen for den første kamp — er det i dag, så med det samme —'
        : 'Det sker med det samme, når du opretter turneringen,';
    const qrVist = adminSettings?.hideTvQr !== true;   // QR-koden bliver, som klubben har den
    return `<div class="skaerm-valg">
        <div class="skaerm-valg__titel">${Ikon('laas')} Imens turneringen er i gang</div>
        <label class="am-kontakt"><span>Slå turneringstilstand til
            <small>Skjuler ${SKJULTE_KNAPPER} på alle tablets, så ingen rammer dem ved en fejl. ${naar} og slås fra igen, når turneringen afsluttes eller slettes.</small></span>
            <input type="checkbox" data-skaerm="tilstand" checked data-skift="skaermValgAendret(this)"></label>
        <label class="am-kontakt"><span>Vis QR-koden på TV'et
            <small>Spillerne kan scanne koden og tælle fra telefonen.</small></span>
            <input type="checkbox" data-skaerm="qr" ${qrVist ? 'checked' : ''}></label>
    </div>`;
}

function fyldSkaermValg(boks) {
    if (boks && !boks.firstElementChild) boks.innerHTML = skaermValgHtml();
}

// QR-valget hører til turneringstilstanden — uden den bestemmer Indstillinger
function skaermValgAendret(felt) {
    const qr = felt.closest('.skaerm-valg').querySelector('[data-skaerm="qr"]');
    qr.disabled = !felt.checked;
}

function laesSkaermValg(boks) {
    const tilstand = boks?.querySelector('[data-skaerm="tilstand"]');
    if (!tilstand) return null;
    return { tilstand: tilstand.checked, visQr: boks.querySelector('[data-skaerm="qr"]').checked };
}

const skaermDato = (dag) => `${Number(dag.slice(8, 10))}/${Number(dag.slice(5, 7))}`;

// Det, der skete med skærmene, i én sætning (svaret fra serveren)
function skaermBesked(s) {
    if (!s) return '';
    if (s.venter) return `Turneringstilstand slås til den ${skaermDato(s.venter)}.`;
    if (!s.tilstand) return 'Turneringstilstand er slået fra.';
    return `Turneringstilstand er slået til, og QR-koden ${s.qr ? 'vises' : 'er skjult'} på TV'et.`;
}

async function handleCreateTournament() {
    const input = document.getElementById('tournamentNameInput');
    const name = input.value.trim();
    if (!name) {
        showMessage('Fejl', 'Indtast et navn til turneringen');
        return;
    }
    try {
        const svar = await api.createTournament(name, null, laesSkaermValg(document.getElementById('opretSkaermValg')));
        input.value = '';
        AdminUI.kvittering(`Turneringen er oprettet. ${skaermBesked(svar.skaerme)}`.trim());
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
        container.innerHTML = '<p class="tom-tekst">Ingen turnering i gang.</p>';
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
                <button data-klik="saveEditTournamentMatch(${tournamentId}, ${m.id})" class="btn-primary">Gem</button>
                <button data-klik="cancelEditTournamentMatch(${m.id})" class="btn-secondary">Annuller</button>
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
        kcLukTilfoej(tournamentId);        // kontrolcenterets dialog lukker, og kladden glemmes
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
        const svar = await api.finishTournament(tournamentId);
        AdminUI.kvittering(`Turneringen er afsluttet${svar.tilstandSlaaetFra ? ', og turneringstilstand er slået fra' : ''}`);
        await loadActiveTournaments();
    } catch (err) {
        showMessage('Fejl', 'Kunne ikke afslutte turnering: ' + (err.message || err));
    }
}

async function handleDeleteTournament(tournamentId, name) {
    // Testturneringer kommer ikke i papirkurven
    const test = kcErTest(sidsteTurneringer.find(t => t.id === tournamentId) || {});
    const besked = test ? 'Testturneringen kan ikke hentes tilbage.' : 'Den kan hentes tilbage fra papirkurven i 30 dage.';
    if (!await BadmintonUtils.confirmDialog('Slet turnering', `Slet turneringen "${name}" og alle dens kampe? ${besked}`, { danger: true, okText: 'Slet' })) return;
    try {
        const svar = await api.deleteTournament(tournamentId);
        AdminUI.kvittering(`Turneringen er ${test ? 'slettet' : 'lagt i papirkurven'}${svar.tilstandSlaaetFra ? ', og turneringstilstand er slået fra' : ''}`);
        Papirkurv.hent();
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

        ${skaermValgHtml(true)}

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
        const created = await api.importTournament(name, tsImportData.tournamentId || null, matches, sourceLocations,
            laesSkaermValg(document.getElementById('tsImportPreview')));
        const bulkResult = created;

        // Kampene er oprettet. Er turneringen TS-importeret, henter serveren nu
        // klubinfo (til logoer) i baggrunden — vis en progressbar mens det kører,
        // så det ikke ligner at importen hænger.
        if (bulkResult && bulkResult.clubCapture) {
            if (btn) btn.textContent = 'Henter klubinfo...';
            await pollClubCaptureProgress(created.id);
        }

        tsImportStatus(`✓ Importeret: "${name}" med ${matches.length} kampe. ${skaermBesked(created.skaerme)}`, 'success');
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


// ==================== HOLDKAMP: REGLER, U9-BYT OG GOLDEN SET ====================
//
// Reglerne (Fælles reglement for ungdomsholdturneringen, § 7, § 15 og § 22)
// ligger i js/holdkamp-formater.js. Her vises de på det aktive holdkamp-kort:
// bemærkninger til opstillingen, U9-bytteforslaget og golden set ved 3–3.

let sidsteHoldkampe = []; // seneste aktive holdkampe (til afslut-advarslen)

const regelBoks = (farve, indhold) =>
    `<div class="regel-boks" style="--boks:${farve}">${indhold}</div>`;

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
                ? `<button data-klik="byttU9Singler(${tm.id}, ${gA.id}, ${gB.id}, ${f.hold}, ${f.a}, ${f.b})" class="btn-primary btn-sm luft-over-8">Byt ${escapeHtml(navne[f.hold])}s spillere i ${f.a}. og ${f.b}. single</button>`
                : '';
            html += regelBoks('217,44,63',
                `<div class="fed luft-under-4">${escapeHtml(m.spiller1)} og ${escapeHtml(m.spiller2)} mødes i både ${m.a}. og ${m.b}. single</div>
                 <div style="color:var(--text-secondary, rgba(255, 255, 255, 0.78));">Hvis begge klubber er enige, kan der byttes rundt på to singler fra toppen af holdskemaet (§ 7 stk. 6 c).</div>
                 ${f ? '' : '<div class="tekst-sekundaer luft-over-4">Der er ikke fundet et byt, der løser det — ret spillerne under "Ret".</div>'}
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
            return `<select id="${id}" class="admin-input admin-input--sm luft-under-6">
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
             <button data-klik="opretGoldenSet(${tm.id})" class="btn-primary luft-over-6">Opret golden set</button>
             <div style="color:var(--text-muted, rgba(255, 255, 255, 0.62));font-size:0.82em;margin-top:8px;">Kan et hold ikke stille et nyt par (fx ved afbud fra 2 spillere), tabes golden set uden kamp (§ 22 stk. 1 c).
                 Opret det så med de spillere, der er, og registrér W.O. under "Ret".</div>`);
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
