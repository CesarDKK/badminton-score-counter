const api = window.BadmintonAPI;
let clubs = [];
let selectedClubId = null;
let currentAdmins = []; // klub-admins vist i admin-modalen (til opslag ved redigering af adgang)

// De Admin-sider der kan til-/fravælges pr. klub-admin. Nøgler matcher
// data-page i admin.html og SIDER i backend/config/klubBrugere.js.
// klubstyring: siden findes kun for klubber, der har den del af klubstyringen.
const ALLE_SIDER = [
    { key: 'holdkamp',   label: 'Holdkamp' },
    { key: 'tournament', label: 'Turnering' },
    { key: 'history',    label: 'Kamphistorik' },
    { key: 'settings',   label: 'Indstillinger' },
    { key: 'sponsors',   label: 'Sponsorer' },
    { key: 'devicetokens', label: 'Tablets og TV' },
    { key: 'livestream', label: 'Livestream' },
    { key: 'planner',    label: 'Badmintonplanner' },
    // Siden Holdleder (holdopstilling) i klubbens admin
    { key: 'holdleder',  label: 'Holdleder' },
    { key: 'medlemmer',  label: 'Medlemmer', klubstyring: 'medlemmer' },
    { key: 'traeningshold', label: 'Træningshold', klubstyring: 'traening' },
    { key: 'fremmoede',  label: 'Fremmøde', klubstyring: 'traening' },
    { key: 'betaling',   label: 'Betaling', klubstyring: 'betaling' },
    { key: 'arrangementer', label: 'Arrangementer', klubstyring: 'arrangementer' },
    { key: 'dokumenter', label: 'Dokumenter', klubstyring: 'dokumenter' },
    // Klubbens egen brugeradministration: opret/slet brugere og ret deres adgang
    { key: 'users',      label: 'Brugere' }
];

// Klubstyring: delene, der kan slås til pr. klub (backend/config/klubstyring.js)
const KLUBSTYRING_DELE = [
    { key: 'medlemmer', navn: 'Medlemmer', tekst: 'Kartotek, familier og import fra fil' },
    { key: 'traening', navn: 'Træningshold', tekst: 'Hold, venteliste, ferier og trænerens fremmøde', kraever: 'medlemmer' },
    // Åbner klubbens adresse for login udefra: slås kun til med vilje, ikke sammen med hovedkontakten
    { key: 'minside', navn: 'Min side', tekst: 'Login for medlemmer og forældre, og tilmelding til hold', kraever: 'medlemmer', kunValgt: true },
    { key: 'betaling', navn: 'Betaling', tekst: 'Kontingent pr. hold, rabat ved flere hold og kassererens liste', kraever: 'traening', kunValgt: true },
    { key: 'billeder', navn: 'Nej til billeder', tekst: 'Familier kan på Min side sige nej til, at klubben viser billeder', kraever: 'minside', kunValgt: true },
    { key: 'aflysning', navn: 'Aflys træning', tekst: 'Træneren eller klubben aflyser en træning, og holdet får mail', kraever: 'traening', kunValgt: true },
    { key: 'boerneattester', navn: 'Børneattester', tekst: 'Hvem mangler en attest, og hvornår den er indhentet. Kun for dem, klubben udpeger', kunValgt: true },
    { key: 'arrangementer', navn: 'Arrangementer', tekst: 'Sommerlejr, klubmesterskab og andet med tilmelding på Min side', kraever: 'minside', kunValgt: true },
    { key: 'dokumenter', navn: 'Dokumenter', tekst: 'Fælles filer for bestyrelse, udvalg og trænere, også video. Kun dem, der er med, kan åbne filerne', kraever: 'minside', kunValgt: true }
];
const klubDele = (club) => (club && club.klubstyring ? club.klubstyring_dele || [] : []);

// Siderne for den klub, hvis brugere er åbne (selectedClubId)
function sideValg() {
    const dele = klubDele(clubs.find(c => c.id === selectedClubId));
    return ALLE_SIDER.filter(p => !p.klubstyring || dele.includes(p.klubstyring));
}

// Bygger HTML for et rettigheds-vaelger-saet. permissions = null betyder alle sider.
// De enkelte sider er altid synlige; "Alle sider" er blot en vælg-alle-knap.
function permissionCheckboxesHtml(idPrefix, permissions) {
    const all = permissions === null || permissions === undefined;
    const allowed = new Set(all ? sideValg().map(p => p.key) : permissions);
    const rows = sideValg().map(p => `
        <label style="display:flex;align-items:center;gap:8px;font-size:0.9em;color:var(--text-primary, #eaeaea);cursor:pointer;">
            <input type="checkbox" class="${idPrefix}-page" value="${p.key}" ${allowed.has(p.key) ? 'checked' : ''} data-skift="syncPermAll('${idPrefix}')">
            ${p.label}
        </label>`).join('');
    return `
        <label style="display:flex;align-items:center;gap:8px;font-size:0.9em;color:var(--text-primary, #eaeaea);cursor:pointer;margin-bottom:8px;font-weight:600;border-bottom:1px solid rgba(255,255,255,0.08);padding-bottom:8px;">
            <input type="checkbox" id="${idPrefix}-all" ${all ? 'checked' : ''} data-skift="togglePermAll('${idPrefix}')">
            Alle sider
        </label>
        <div id="${idPrefix}-list" style="display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;padding-left:6px;">
            ${rows}
        </div>`;
}

// "Alle sider" som vælg-alle: sætter alle enkeltbokse til samme tilstand.
function togglePermAll(idPrefix) {
    const allEl = document.getElementById(`${idPrefix}-all`);
    if (!allEl) return;
    document.querySelectorAll(`.${idPrefix}-page`).forEach(c => { c.checked = allEl.checked; });
}

// Når en enkeltboks ændres: hold "Alle sider" markeret kun hvis alle er valgt.
function syncPermAll(idPrefix) {
    const allEl = document.getElementById(`${idPrefix}-all`);
    if (!allEl) return;
    const checks = Array.from(document.querySelectorAll(`.${idPrefix}-page`));
    allEl.checked = checks.length > 0 && checks.every(c => c.checked);
}

// Læser valget: null = alle sider (= fuld adgang), ellers array af valgte side-nøgler.
function readPermissionSelection(idPrefix) {
    const checks = Array.from(document.querySelectorAll(`.${idPrefix}-page`));
    const selected = checks.filter(c => c.checked).map(c => c.value);
    if (selected.length === sideValg().length) return null;
    return selected;
}

// Kort tekst-resumé af en admins adgang til visning i listen.
function permissionsSummary(permissions) {
    if (permissions === null || permissions === undefined) return 'Alle sider';
    if (permissions.length === 0) return 'Ingen sider';
    return permissions
        .map(k => (ALLE_SIDER.find(p => p.key === k) || {}).label || k)
        .join(', ');
}

// Football-state — adskilt fra badminton-state så vi ikke krydsforurener
let footballClubs = [];
let currentFootballAdmins = [];
let selectedFootballClubId = null;
let pendingDeleteFootballClubId = null;
let pendingDeleteFootballAdminId = null;

document.addEventListener('DOMContentLoaded', function () {
    opsaetMenu();

    // Hvis allerede logget ind som super admin
    if (api.isSuperAdminSession()) {
        // Et must-change-token (fx efter genindlæsning midt i skiftet) skal
        // sende brugeren til skift-skærmen, ikke til dashboardet (som ville
        // fejle med 403 på alle kald).
        const payload = api.getTokenPayload && api.getTokenPayload();
        if (payload && payload.mustChange) {
            showForcedPasswordChange('');
        } else {
            showDashboard();
        }
    }

    // Login
    document.getElementById('saLoginBtn').addEventListener('click', handleLogin);
    // keydown (ikke det forældede keypress) saa Enter altid udloeser login.
    document.getElementById('saPassword').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); handleLogin(); } });
    document.getElementById('saUsername').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('saPassword').focus(); } });

    // Tvunget password-skift
    document.getElementById('fpSubmitBtn').addEventListener('click', handleForcedPasswordChange);
    document.getElementById('fpConfirm').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); handleForcedPasswordChange(); } });

    // Logout
    document.getElementById('saLogoutBtn').addEventListener('click', handleLogout);

    // Opret klub
    document.getElementById('createClubBtn').addEventListener('click', handleCreateClub);
    opsaetPlaceringer();

    // Opdater klubber
    opdaterKnap('refreshClubsBtn', 'klubber');
    opdaterKnap('overblikOpdaterBtn', 'overblik');
    foldKnap('nyKlubBtn', 'nyKlubKort', 'newClubName');
    document.getElementById('klubSoeg').addEventListener('input', renderClubs);

    // Skærm-hændelser
    opdaterKnap('refreshSkaermLogBtn', 'skaerme');
    document.getElementById('skaermLogDage').addEventListener('change', loadSkaermLog);
    ['skaermLogKlub', 'skaermLogType'].forEach(id => document.getElementById(id).addEventListener('change', function () {
        this.dataset.valgt = this.value;
        renderSkaermLog();
    }));

    // Klub-logoer
    document.getElementById('logoSoeg').addEventListener('input', visLogos);
    document.getElementById('udenLogoSoeg').addEventListener('input', visMissingLogos);
    document.getElementById('uploadLogoBtn').addEventListener('click', handleUploadLogo);
    opdaterKnap('refreshLogosBtn', 'logoer');
    document.querySelectorAll('[data-logofane]').forEach(k => k.addEventListener('click', () => visLogoFane(k.dataset.logofane)));
    document.getElementById('downloadSeedBundleBtn').addEventListener('click', downloadSeedBundle);
    document.getElementById('importSeedBundleBtn').addEventListener('click', triggerImportSeedBundle);

    // YouTube (login-klienten hos Google)
    opdaterKnap('ytOpdaterBtn', 'youtube');
    opdaterKnap('noeglerOpdaterBtn', 'noegler');
    document.getElementById('ytGemBtn').addEventListener('click', gemYoutube);
    document.getElementById('ytFjernBtn').addEventListener('click', fjernYoutube);
    document.getElementById('ytKvoteGemBtn').addEventListener('click', gemYoutubeKvote);
    document.getElementById('ytKopierBtn').addEventListener('click', kopierYoutubeAdresse);
    bindEnterSubmit(['ytClientId', 'ytClientSecret'], gemYoutube);

    // Serverens helbred (Hetzner)
    document.getElementById('helbredPeriode').addEventListener('change', loadHelbred);
    opdaterKnap('helbredOpdaterBtn', 'server');
    document.getElementById('helbredDiskKopierBtn').addEventListener('click', kopierDiskforbrug);
    document.getElementById('helbredGemBtn').addEventListener('click', gemHetzner);
    document.getElementById('helbredFjernBtn').addEventListener('click', fjernHetzner);
    document.getElementById('helbredVaelgBtn').addEventListener('click', vaelgHetznerServer);
    bindEnterSubmit(['helbredToken'], gemHetzner);

    // Admin modal
    document.getElementById('adminModalClose').addEventListener('click', closeModal);
    document.getElementById('createAdminBtn').addEventListener('click', handleCreateAdmin);

    // Slet klub-modal
    document.getElementById('deleteCancelBtn').addEventListener('click', closeDeleteModal);
    document.getElementById('deleteConfirmBtn').addEventListener('click', confirmDeleteClub);
    document.getElementById('deleteConfirmInput').addEventListener('input', function () {
        document.getElementById('deleteConfirmBtn').disabled = this.value !== 'SLET';
    });

    // Slet admin-modal
    document.getElementById('deleteAdminCancelBtn').addEventListener('click', closeDeleteAdminModal);
    document.getElementById('deleteAdminConfirmBtn').addEventListener('click', confirmDeleteAdmin);

    // Skift adgangskode
    document.getElementById('changePasswordBtn').addEventListener('click', handleChangeSuperAdminPassword);

    // Football-flow
    document.getElementById('createFootballClubBtn').addEventListener('click', handleCreateFootballClub);
    opdaterKnap('refreshFootballClubsBtn', 'football');
    foldKnap('nyFootballKlubBtn', 'nyFootballKlubKort', 'newFootballClubName');
    document.getElementById('footballAdminModalClose').addEventListener('click', closeFootballAdminModal);
    document.getElementById('createFootballAdminBtn').addEventListener('click', handleCreateFootballAdmin);

    // Enter-submit på opret-/skift-felter, så man ikke skal klikke knappen med musen.
    // Sidste felt i hver gruppe udløser handleren; øvrige felter springer til næste.
    bindEnterSubmit(['newClubName', 'newClubSubdomain'], handleCreateClub);
    bindEnterSubmit(['newAdminUsername', 'newAdminPassword', 'newAdminEmail'], handleCreateAdmin);
    bindEnterSubmit(['currentPassword', 'newPassword', 'confirmPassword'], handleChangeSuperAdminPassword);
    bindEnterSubmit(['newFootballClubName', 'newFootballClubSubdomain'], handleCreateFootballClub);
    bindEnterSubmit(['newFootballAdminUsername', 'newFootballAdminPassword', 'newFootballAdminEmail'], handleCreateFootballAdmin);

});

// "Opdater" på en side: henter sidens data igen; knappen er slukket imens
function opdaterKnap(id, side) {
    const knap = document.getElementById(id);
    knap.addEventListener('click', async () => {
        knap.disabled = true;
        try { await hentSide(side); } finally { knap.disabled = false; }
    });
}

// En knap, der folder et kort ud og sætter markøren i det første felt
function foldKnap(id, kortId, feltId) {
    const knap = document.getElementById(id), kort = document.getElementById(kortId);
    knap.addEventListener('click', () => {
        kort.hidden = !kort.hidden;
        knap.setAttribute('aria-expanded', String(!kort.hidden));
        if (!kort.hidden) document.getElementById(feltId).focus();
    });
}

// Bind Enter på en række felter: sidste felt kalder submit-handleren, de
// øvrige flytter fokus til næste felt. Manglende felter springes stille over.
function bindEnterSubmit(ids, handler) {
    ids.forEach((id, i) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (i < ids.length - 1) {
                const next = document.getElementById(ids[i + 1]);
                if (next) next.focus();
            } else {
                handler();
            }
        });
    });
}

// ==================== SIDERNE OG LANGE LISTER ====================
// Én side ad gangen, valgt i menuen. Siden står i adressens #-del, så
// tilbage-knappen og et bogmærke virker. Data hentes, når siden åbnes første
// gang, og igen hvis de er over HENT_IGEN_MS gamle.

const HENT_IGEN_MS = 2 * 60 * 1000;
const SIDER = {
    overblik: { titel: 'Overblik', hent: hentOverblik },
    klubber: { titel: 'Klubber', hent: loadClubs },
    skaerme: { titel: 'Skærm-hændelser', hent: loadSkaermLog },
    logoer: { titel: 'Logoer', hent: () => Promise.all([loadLogos(), loadMissingLogos()]) },
    youtube: { titel: 'YouTube', hent: loadYoutube },
    placeringer: { titel: 'Placeringer', hent: loadPlaceringer },
    football: { titel: 'Football-klubber', hent: loadFootballClubs },
    server: { titel: 'Serverens helbred', hent: loadHelbred },
    noegler: { titel: 'Login og mail', hent: loadNoegler },
    adgangskode: { titel: 'Skift adgangskode' }
};
const sideHentet = {};     // side → hvornår dens data sidst blev hentet
let aktivSide = null;

const LISTE_TRIN = 25;     // rækker ad gangen i de lange lister
const visAntal = {};       // liste → antal viste rækker (Infinity = alle)
const hentet = new Set();  // lister hvis data er hentet (før det står spinneren)
const LISTER = {
    skaerm: () => renderSkaermLog(),
    'uden-logo': () => visMissingLogos(),
    logoer: () => visLogos()
};

function opsaetMenu() {
    document.querySelectorAll('#saMenuPunkter a').forEach(a => {
        a.innerHTML = `${Ikon(a.dataset.ikon)}<span>${escapeHtml(a.textContent)}</span><span class="sa-menu-maerke" hidden></span>`;
    });
    document.getElementById('saMenuKnap').addEventListener('click', () => {
        visMenu(!document.getElementById('saMenu').classList.contains('sa-menu--aaben'));
    });
    // Også et klik på den side, man allerede er på, lukker menuen på mobilen
    document.getElementById('saMenuPunkter').addEventListener('click', e => { if (e.target.closest('a')) visMenu(false); });
    window.addEventListener('hashchange', () => { if (aktivSide) visSide(sideFraAdressen()); });
}

// Menuen på mobilen (på skrivebordet er den altid fremme)
function visMenu(aaben) {
    document.getElementById('saMenu').classList.toggle('sa-menu--aaben', aaben);
    document.getElementById('saMenuKnap').setAttribute('aria-expanded', String(aaben));
}

// Uden (kendt) side i adressen: overblikket — på admin.footballapp.dk football
function sideFraAdressen() {
    const navn = window.location.hash.slice(1);
    if (Object.hasOwn(SIDER, navn)) return navn;
    return window.location.host.includes('footballapp.dk') ? 'football' : 'overblik';
}

function visSide(navn) {
    const skift = navn !== aktivSide;
    aktivSide = navn;
    document.querySelectorAll('.sa-side').forEach(s => { s.hidden = s.dataset.side !== navn; });
    document.querySelectorAll('#saMenuPunkter a').forEach(a => {
        if (a.getAttribute('href') === `#${navn}`) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
    });
    document.title = `${SIDER[navn].titel} — Super Admin`;
    visMenu(false);
    if (skift) window.scrollTo(0, 0);
    if (navn === 'server') renderHelbredGrafer();   // graferne kræver sidens bredde
    if (SIDER[navn].hent && !(Date.now() - sideHentet[navn] < HENT_IGEN_MS)) hentSide(navn);
}

function hentSide(navn) {
    sideHentet[navn] = Date.now();
    return SIDER[navn].hent();
}

// Gå til en side fra en knap eller et link på en anden side
function gaaTil(navn) {
    if (window.location.hash === `#${navn}`) visSide(navn);
    else window.location.hash = navn;
}

// Kort tekst (antal) efter sidens overskrift
function saetResume(navn, tekst) {
    const el = document.querySelector(`.sa-resume[data-resume="${navn}"]`);
    if (el) el.textContent = tekst || '';
}

// De første rækker af en lang liste + knapper til resten
function begraens(liste, raekker) {
    const n = visAntal[liste] || LISTE_TRIN;
    const resten = raekker.length - n;
    if (resten <= 0) return { viste: raekker, flere: '' };
    const mere = resten > LISTE_TRIN
        ? `<button type="button" class="btn-secondary btn-sm" data-klik="visFlere('${liste}', ${LISTE_TRIN})">Vis ${LISTE_TRIN} mere</button>`
        : '';
    return {
        viste: raekker.slice(0, n),
        flere: `<div class="vis-flere">${mere}<button type="button" class="btn-secondary btn-sm" data-klik="visFlere('${liste}', Infinity)">Vis ${resten > LISTE_TRIN ? `alle (${resten} mere)` : `de sidste ${resten}`}</button></div>`
    };
}

function visFlere(liste, flere) {
    visAntal[liste] = (visAntal[liste] || LISTE_TRIN) + flere;
    LISTER[liste]();
}

// Søgefeltets tekst, til sammenligning uden store/små bogstaver
function soegeOrd(id) {
    return document.getElementById(id).value.trim().toLocaleLowerCase('da');
}

function passer(ord, ...felter) {
    return !ord || felter.some(f => (f || '').toLocaleLowerCase('da').includes(ord));
}

async function handleLogin() {
    const username = document.getElementById('saUsername').value.trim();
    const password = document.getElementById('saPassword').value;
    const btn = document.getElementById('saLoginBtn');
    const errEl = document.getElementById('loginError');

    if (!username || !password) {
        showMsg(errEl, 'Udfyld brugernavn og adgangskode', 'error');
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Logger ind...';
    errEl.style.display = 'none';

    try {
        const result = await api.loginAsSuperAdmin(username, password);
        if (result && result.mustChangePassword) {
            showForcedPasswordChange(password);
        } else {
            showDashboard();
        }
    } catch (err) {
        showMsg(errEl, err.message || 'Login mislykkedes', 'error');
        btn.disabled = false;
        btn.textContent = 'Log ind';
        document.getElementById('saPassword').value = '';
    }
}

// Tvunget password-skift: vises når man logger ind med standard-adgangskoden.
// Kan ikke springes over — backenden afviser alle andre kald indtil skiftet.
function showForcedPasswordChange(currentPassword) {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('dashboard').style.display = 'none';
    document.getElementById('forcedPwScreen').style.display = 'block';
    const cur = document.getElementById('fpCurrent');
    if (currentPassword) cur.value = currentPassword; // forudfyld fra login
    document.getElementById('fpNew').focus();
}

async function handleForcedPasswordChange() {
    const current = document.getElementById('fpCurrent').value;
    const nyt = document.getElementById('fpNew').value;
    const gentag = document.getElementById('fpConfirm').value;
    const btn = document.getElementById('fpSubmitBtn');
    const errEl = document.getElementById('fpError');
    errEl.style.display = 'none';

    if (!current || !nyt) { return showMsg(errEl, 'Udfyld alle felter', 'error'); }
    if (nyt.length < 8) { return showMsg(errEl, 'Ny adgangskode skal være mindst 8 tegn', 'error'); }
    if (nyt !== gentag) { return showMsg(errEl, 'De to nye adgangskoder er ikke ens', 'error'); }
    if (nyt === current) { return showMsg(errEl, 'Vælg en anden adgangskode end den nuværende', 'error'); }

    btn.disabled = true;
    btn.textContent = 'Skifter...';
    try {
        await api.changeSuperAdminPassword(current, nyt);
        document.getElementById('forcedPwScreen').style.display = 'none';
        showDashboard();
    } catch (err) {
        showMsg(errEl, err.message || 'Skift mislykkedes', 'error');
        btn.disabled = false;
        btn.textContent = 'Skift og fortsæt';
    }
}

function handleLogout() {
    sessionStorage.removeItem('authToken');
    sessionStorage.removeItem('superAdminToken');
    window.location.reload();
}

function showDashboard() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('dashboard').style.display = '';
    visSide(sideFraAdressen());
    // Mærkerne i menuen (noget kræver handling) skal passe, uanset hvilken side
    // der åbnes først
    if (aktivSide !== 'overblik') hentSide('overblik');
}

// ==================== OVERBLIK ====================
// Det, der kræver handling, samlet fra klubberne, serveren og YouTube — så man
// ikke skal lede efter det på siderne. Under det nøgletal og "godt at vide".

const overblik = { klubber: null, youtube: null, helbredAdvarsler: [], fejl: {} };
let klubFilter = '';

function hentOverblik() {
    return Promise.all([loadClubs(), loadHelbred(), loadYoutube()]);
}

// Punkterne: { niveau: 'kritisk'|'advarsel', side, titel, tekst, knap? }
function overblikPunkter() {
    const punkter = [];
    const klubber = overblik.klubber || [];
    for (const [side, tekst] of Object.entries(overblik.fejl)) {
        if (tekst) punkter.push({ niveau: 'advarsel', side, titel: `${SIDER[side].titel}: kunne ikke hentes`, tekst });
    }
    for (const k of klubber) {
        if ((k.migrationsfejl || []).length) {
            punkter.push({ niveau: 'kritisk', side: 'klubber', filter: 'problem', titel: `${k.name}: databasen er ikke opdateret`, tekst: migrationsTekst(k.migrationsfejl) });
        }
        if (k.last_auto_backup_error) {
            punkter.push({ niveau: 'advarsel', side: 'klubber', filter: 'problem', titel: `${k.name}: automatisk backup fejlede`, tekst: k.last_auto_backup_error });
        }
    }
    punkter.push(...overblik.helbredAdvarsler);
    const y = overblik.youtube;
    if (y && y.ulaeselig) {
        punkter.push({ niveau: 'kritisk', side: 'youtube', titel: 'YouTube: den gemte secret kan ikke læses', tekst: 'Indtast Client ID og Client secret igen.' });
    } else if (y && y.kilde && y.kvote && (y.kvote.opbrugt || y.kvote.enheder / y.kvote.graense >= 0.7)) {
        punkter.push({ niveau: 'advarsel', side: 'youtube', titel: y.kvote.opbrugt ? 'YouTube: dagens kvote er brugt op' : 'YouTube: over 70 % af dagens kvote er brugt', tekst: `${ytTal(y.kvote.enheder)} af ${ytTal(y.kvote.graense)} enheder` });
    }
    return punkter.sort((a, b) => (a.niveau === 'kritisk' ? 0 : 1) - (b.niveau === 'kritisk' ? 0 : 1));
}

// Helbredssidens advarsler. Backend-flisens migrationsfejl tages kun med, når
// en database uden for klubberne (master, football, demo) har fejl — klubbernes
// egne står allerede med navn.
function helbredTilOverblik(d, fliser) {
    const l = d.lokal || {};
    const m = (l.backend && l.backend.migrationer) || { databaser: [] };
    const punkter = fliser.filter(f => f.niveau && !(f.titel === 'Backend' && l.backend.klar
        && (overblik.klubber || []).length
        && m.databaser.every(x => overblik.klubber.some(k => k.db_name === x.db))))
        .map(f => ({ niveau: f.niveau, side: 'server', titel: `${f.titel}: ${f.niveauTekst}`, html: f.info }));
    const o = l.serveropdatering;
    if (o) serveropdateringMaerker(o).forEach(x => punkter.push({ niveau: x.niveau, side: 'server', titel: `Serveropdatering: ${x.tekst}`, tekst: '' }));
    // Et kort udfald hos Hetzner er ikke noget at handle på, så længe målingerne er friske
    if (d.fejl && !(d.maalt && Date.now() - d.maalt < 3600 * 1000)) punkter.push({ niveau: 'advarsel', side: 'server', titel: 'Hetzner svarer ikke', tekst: d.fejl });
    const fd = fjernDeployVisning(l.fjernDeploy, l.fjernDeploy && l.fjernDeploy.noegle);
    if (fd && fd.niveau) punkter.push({ niveau: fd.niveau, side: 'noegler', titel: fd.titel, tekst: fd.tekst });
    const fw = firewallVisning(d.firewall);
    if (fw && fw.niveau) punkter.push({ niveau: fw.niveau, side: 'server', titel: fw.titel, tekst: fw.tekst });
    return punkter;
}

function renderOverblik() {
    if (helbredData) overblik.helbredAdvarsler = helbredTilOverblik(helbredData, helbredFliser);
    const punkter = overblikPunkter();
    visMenuMaerker(punkter);

    const boks = document.getElementById('overblikHandling');
    const venter = !overblik.klubber && !overblik.fejl.klubber || !helbredData && !overblik.fejl.server;
    if (punkter.length) {
        boks.innerHTML = `<div class="card sa-handling"><div class="card-title">Kræver handling <span class="sa-resume">${punkter.length}</span></div>`
            + punkter.map(p => `<div class="sa-punkt sa-punkt--${p.niveau}">
                <span class="sa-punkt-ikon">${Ikon('advarsel')}</span>
                <div class="sa-punkt-tekst"><strong>${escapeHtml(p.titel)}</strong>${p.html || p.tekst ? `<small>${p.html || escapeHtml(p.tekst)}</small>` : ''}</div>
                <button type="button" class="btn-secondary btn-sm" data-klik="${p.filter ? `visKlubber('${p.filter}')` : `gaaTil('${p.side}')`}">Se ${SIDE_KNAP[p.side]}</button>
            </div>`).join('') + '</div>';
    } else if (venter) {
        boks.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    } else {
        boks.innerHTML = `<div class="card sa-alt-ok">${Ikon('flueben')} <strong>Alt ser godt ud</strong> <span>— intet kræver handling lige nu</span></div>`;
    }
    renderOverblikFliser();
    renderOverblikInfo();
}

const SIDE_KNAP = { klubber: 'klubberne', server: 'serveren', youtube: 'YouTube', noegler: 'nøglen' };

function visMenuMaerker(punkter) {
    document.querySelectorAll('#saMenuPunkter a').forEach(a => {
        const side = a.getAttribute('href').slice(1);
        const mine = side === 'overblik' ? punkter : punkter.filter(p => p.side === side);
        const m = a.querySelector('.sa-menu-maerke');
        m.hidden = !mine.length;
        m.textContent = mine.length || '';
        m.classList.toggle('sa-menu-maerke--kritisk', mine.some(p => p.niveau === 'kritisk'));
        m.title = mine.length ? `${mine.length} ${mine.length === 1 ? 'punkt' : 'punkter'} kræver handling` : '';
    });
}

function renderOverblikFliser() {
    const fliser = [];
    const flise = (side, titel, tal, info) => fliser.push(
        `<a class="sh-flise sa-flise-link" href="#${side}"><div class="sh-flise-titel">${titel}</div><div class="sh-flise-tal">${tal}</div><div class="sh-flise-info">${info}</div></a>`);
    const k = overblik.klubber;
    if (k) {
        const aktive = k.filter(c => c.is_active).length;
        flise('klubber', 'Klubber', `${aktive} aktive`, k.length > aktive ? `${k.length - aktive} inaktive` : 'alle er aktive');
        const ramte = k.filter(c => c.skaerm_haendelser_doegn > 0);
        const antal = ramte.reduce((s, c) => s + c.skaerm_haendelser_doegn, 0);
        flise('skaerme', 'Skærm-hændelser', antal, `seneste døgn${antal ? ` · ${ramte.length} ${ramte.length === 1 ? 'klub' : 'klubber'}` : ''}`);
    }
    const l = helbredData && helbredData.lokal;
    if (l && l.disk && l.disk.total) {
        flise('server', 'Ledig diskplads', `${shTal(l.disk.ledig / l.disk.total * 100)} %`, `${shBytes(l.disk.ledig)} af ${shBytes(l.disk.total)}`);
    }
    if (l && l.fuldBackup && l.fuldBackup.senesteGode) {
        const sek = Math.max(0, (Date.now() - new Date(l.fuldBackup.senesteGode).getTime()) / 1000);
        flise('server', 'Fuld backup', `${shVarighed(sek)} siden`, 'alle databaser og billeder');
    }
    const y = overblik.youtube;
    if (y && y.kilde && y.kvote) {
        flise('youtube', 'YouTube-kvote i dag', `${Math.min(100, Math.round(y.kvote.enheder / y.kvote.graense * 100))} %`, `${ytTal(y.kvote.enheder)} af ${ytTal(y.kvote.graense)} enheder`);
    }
    document.getElementById('overblikFliser').innerHTML = fliser.join('');
}

// Godt at vide: ikke fejl, men værd at have set
function renderOverblikInfo() {
    const klubber = overblik.klubber || [];
    const raekker = klubber.filter(c => c.skaerm_haendelser_doegn > 0)
        .sort((a, b) => b.skaerm_haendelser_doegn - a.skaerm_haendelser_doegn).slice(0, 5)
        .map(c => `<div class="sa-punkt"><span class="sa-punkt-ikon">${Ikon('tv')}</span>
            <div class="sa-punkt-tekst"><strong>${escapeHtml(c.name)}</strong><small>${c.skaerm_haendelser_doegn} skærm-${c.skaerm_haendelser_doegn === 1 ? 'hændelse' : 'hændelser'} seneste døgn</small></div>
            <button type="button" class="btn-secondary btn-sm" data-klik="visSkaermLogForKlub('${escapeHtml(c.db_name)}')">Se hændelser</button></div>`);
    const stille = klubber.filter(KLUB_FILTRE.find(f => f.navn === 'login').passer);
    if (stille.length) {
        raekker.push(`<div class="sa-punkt"><span class="sa-punkt-ikon">${Ikon('ur')}</span>
            <div class="sa-punkt-tekst"><strong>${stille.length} ${stille.length === 1 ? 'klub har' : 'klubber har'} ikke logget ind i en måned</strong><small>${escapeHtml(stille.slice(0, 6).map(c => c.name).join(', '))}${stille.length > 6 ? ' …' : ''}</small></div>
            <button type="button" class="btn-secondary btn-sm" data-klik="visKlubber('login')">Se klubberne</button></div>`);
    }
    document.getElementById('overblikInfo').innerHTML = raekker.length
        ? `<div class="card"><div class="card-title">Godt at vide</div>${raekker.join('')}</div>` : '';
}

// ==================== KLUBBER ====================

async function loadClubs() {
    const listEl = document.getElementById('clubList');
    if (!clubs.length) listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        clubs = await api.getSuperAdminClubs();
        sideHentet.klubber = Date.now();
        overblik.fejl.klubber = '';
        renderClubs();
        // Kvoten pr. klub står med klubbens navn, som først kendes nu
        if (overblik.youtube) renderYoutubeKvote(overblik.youtube.kilde ? overblik.youtube.kvote : null);
    } catch (err) {
        overblik.fejl.klubber = err.message || 'ukendt fejl';
        sideHentet.klubber = sideHentet.overblik = 0;   // prøv igen næste gang siden åbnes
        listEl.innerHTML = `<div class="empty-state">Fejl: ${escapeHtml(err.message)}</div>`;
        renderOverblik();
    }
}

// Knapperne over listen. Et filter uden klubber vises ikke.
const KLUB_FILTRE = [
    { navn: '', tekst: 'Alle', passer: () => true },
    { navn: 'problem', tekst: 'Problemer', passer: c => !!c.last_auto_backup_error || (c.migrationsfejl || []).length > 0 },
    { navn: 'skaerm', tekst: 'Skærm-hændelser seneste døgn', passer: c => c.skaerm_haendelser_doegn > 0 },
    { navn: 'login', tekst: 'Ingen login i en måned', passer: c => !!c.is_active && sidstLoginGammel(c.last_login_at) },
    { navn: 'klubstyring', tekst: 'Klubstyring', passer: c => !!c.klubstyring },
    { navn: 'inaktiv', tekst: 'Inaktive', passer: c => !c.is_active && !c.slettes_at },
    { navn: 'slettes', tekst: 'Slettes snart', passer: c => !!c.slettes_at }
];

function vaelgKlubFilter(navn) {
    klubFilter = navn;
    renderClubs();
}

// Fra overblikket: klubberne med et filter slået til
function visKlubber(filter) {
    document.getElementById('klubSoeg').value = '';
    vaelgKlubFilter(filter);
    gaaTil('klubber');
}

function renderKlubFiltre() {
    const antal = f => clubs.filter(f.passer).length;
    if (klubFilter && !antal(KLUB_FILTRE.find(f => f.navn === klubFilter))) klubFilter = '';
    document.getElementById('klubFiltre').innerHTML = clubs.length < 2 ? '' : KLUB_FILTRE
        .filter(f => !f.navn || antal(f))
        .map(f => `<button type="button" class="sa-chip" aria-pressed="${f.navn === klubFilter}" data-klik="vaelgKlubFilter('${f.navn}')">${f.tekst} <span>${antal(f)}</span></button>`)
        .join('');
}

// "Mere" folder oplysninger og de sjældne/farlige knapper ud under rækken.
// Nøglen er k<id> for klubber og f<id> for football; huskes ved ny optegning.
const aabneRaekker = new Set();

function mereKnap(noegle, navn) {
    const aaben = aabneRaekker.has(noegle);
    return `<button type="button" class="btn-secondary club-mere-knap" aria-expanded="${aaben}" aria-controls="mere-${noegle}"
        aria-label="Mere om ${escapeHtml(navn)}" data-klik="visMere('${noegle}', this)">Mere ${Ikon('pilned')}</button>`;
}

function visMere(noegle, knap) {
    const aaben = !aabneRaekker.has(noegle);
    if (aaben) aabneRaekker.add(noegle); else aabneRaekker.delete(noegle);
    document.getElementById(`mere-${noegle}`).hidden = !aaben;
    knap.setAttribute('aria-expanded', String(aaben));
}

function renderClubs() {
    const listEl = document.getElementById('clubList');
    overblik.klubber = clubs;
    renderOverblik();
    renderKlubFiltre();

    if (clubs.length === 0) {
        saetResume('klubber', '');
        listEl.innerHTML = '<div class="empty-state">Ingen klubber endnu — opret den første med "+ Ny klub"</div>';
        return;
    }

    const ord = soegeOrd('klubSoeg');
    const filter = KLUB_FILTRE.find(f => f.navn === klubFilter);
    // Alfabetisk, de inaktive til sidst
    const viste = clubs.filter(club => passer(ord, club.name, club.subdomain, club.db_name) && filter.passer(club))
        .sort((a, b) => (b.is_active ? 1 : 0) - (a.is_active ? 1 : 0) || a.name.localeCompare(b.name, 'da'));
    saetResume('klubber', viste.length < clubs.length ? `${viste.length} af ${clubs.length}` : String(clubs.length));
    if (!viste.length) {
        listEl.innerHTML = '<div class="empty-state">Ingen klubber passer til søgningen</div>';
        return;
    }

    listEl.innerHTML = '<div class="club-list">' + viste.map(club => `
        <div class="club-item${club.is_active ? '' : ' club-item--inaktiv'}" id="club-${club.id}">
            <div class="club-info">
                <div class="club-name">${escapeHtml(club.name)}${club.klubstyring ? ' <span class="badge badge-active">Klubstyring</span>' : ''}${club.is_active ? '' : ` <span class="badge badge-inactive">${club.slettes_at ? `Slettes ${formatDate(club.slettes_at)}` : 'Inaktiv'}</span>`}</div>
                <div class="club-meta">
                    <span>${escapeHtml(club.subdomain)}</span>
                    <span class="${sidstLoginGammel(club.last_login_at) ? 'club-gammel' : ''}" title="Seneste login af en af klubbens brugere">Sidst logget ind: ${sidstLoginTekst(club.last_login_at)}${club.last_login_user ? ` · ${escapeHtml(club.last_login_user)}` : ''}</span>
                    ${skaermLinje(club)}
                    ${club.last_auto_backup_error ? autoBackupLinje(club) : ''}
                    ${migrationsLinje(club)}
                </div>
            </div>
            <div class="club-actions">
                ${club.is_active ? `
                <button class="btn-secondary" data-klik="aabnKlubAdmin(${club.id})"
                    title="Åbn klubbens admin med fuld adgang i 4 timer (ny fane)">
                    Åbn admin
                </button>` : ''}
                ${club.slettes_at ? `
                <button class="btn-secondary" data-klik="fortrydSletKlub(${club.id})">Fortryd sletning</button>` : `
                <button class="btn-secondary" data-klik="openAdminModal(${club.id})">
                    Brugere
                </button>`}
                ${mereKnap(`k${club.id}`, club.name)}
            </div>
            <div class="club-mere" id="mere-k${club.id}"${aabneRaekker.has(`k${club.id}`) ? '' : ' hidden'}>
                <div class="club-mere-info">
                    <span>${Ikon('kalender')} Oprettet ${formatDate(club.created_at)}</span>
                    <span>${Ikon('database')} ${escapeHtml(club.db_name)}</span>
                    ${club.last_auto_backup_error ? '' : autoBackupLinje(club)}
                </div>
                ${klubstyringHtml(club)}
                <div class="club-mere-knapper">
                    <button class="btn-secondary btn-sm" data-klik="downloadClubBackup(${club.id})">Hent backup</button>
                    <button class="btn-secondary btn-sm" data-klik="triggerClubRestore(${club.id})">Gendan fra fil</button>
                    ${club.is_active
                        ? `<button class="btn-danger btn-sm" data-klik="handleToggleClub(${club.id})">Deaktiver</button>`
                        : `${club.slettes_at ? '' : `<button class="btn-secondary btn-sm" data-klik="handleToggleClub(${club.id})">Aktiver</button>`}
                    <button class="btn-danger btn-sm" data-klik="handleDeleteClub(${club.id})">${Ikon('slet')} ${club.slettes_at ? 'Slet endeligt nu' : 'Slet'}</button>`}
                </div>
            </div>
        </div>
    `).join('') + '</div>';
}

// Klubstyring pr. klub: én hovedkontakt og en kontakt pr. del. Slået fra ser
// klubben intet til det, og medlemsoplysningerne slettes 90 dage efter.
function klubstyringHtml(club) {
    const dele = club.klubstyring_dele || [];
    return `
        <div class="sa-klubstyring">
            <label class="sa-kontakt"><span><strong>Klubstyring</strong>
                <small>Medlemmer, træningshold og kontingent. Klubben ser kun de dele, der er slået til herunder.${club.klubstyring_slettes ? ` <strong>Medlemsoplysningerne slettes ${formatDate(club.klubstyring_slettes)}, hvis klubstyring ikke slås til igen.</strong>` : ''}</small></span>
                <input type="checkbox" ${club.klubstyring ? 'checked' : ''} data-skift="saetKlubstyring(${club.id}, 'aktiv', this)"></label>
            ${club.klubstyring ? KLUBSTYRING_DELE.map(d => `
            <label class="sa-kontakt sa-kontakt--del"><span>${escapeHtml(d.navn)}<small>${escapeHtml(d.tekst)}</small></span>
                <input type="checkbox" ${dele.includes(d.key) ? 'checked' : ''} data-skift="saetKlubstyring(${club.id}, '${d.key}', this)"></label>`).join('') : ''}
        </div>`;
}

async function saetKlubstyring(clubId, hvad, felt) {
    const club = clubs.find(c => c.id === clubId);
    if (!club) return;
    let aktiv = !!club.klubstyring;
    let dele = [...(club.klubstyring_dele || [])];
    if (hvad === 'aktiv') {
        aktiv = felt.checked;
        if (!aktiv && !await confirmModal(`Slå klubstyring fra for ${club.name}?`,
            'Siderne forsvinder med det samme. Medlemmer, hold og betalinger slettes 90 dage efter. Slås klubstyring til igen inden da, er alt der stadig. Klubben bør hente sine medlemmer og betalinger som fil først.',
            { danger: true, okText: 'Slå fra' })) { renderClubs(); return; }
        // Første gang: alle dele er med, så klubben ser noget
        if (aktiv && !dele.length) dele = KLUBSTYRING_DELE.filter(d => !d.kunValgt).map(d => d.key);
    } else {
        // En del, der bygger på en anden: slås til sammen med den, og fra når den slås fra
        // (også i kæde: Betaling kræver Træningshold, som kræver Medlemmer)
        const kraever = (k) => { const d = KLUBSTYRING_DELE.find(x => x.key === k); return d && d.kraever ? [d.kraever, ...kraever(d.kraever)] : []; };
        dele = felt.checked
            ? [...new Set([...dele, hvad, ...kraever(hvad)])]
            : dele.filter(d => d !== hvad && !kraever(d).includes(hvad));
    }
    felt.disabled = true;
    try {
        const svar = await api.setClubKlubstyring(clubId, aktiv, dele);
        club.klubstyring = svar.klubstyring;
        club.klubstyring_dele = svar.klubstyring_dele;
        club.klubstyring_slettes = svar.klubstyring_slettes;
    } catch (e) {
        notify('Klubstyring blev ikke ændret: ' + e.message, 'error');
    }
    renderClubs();
}

async function handleCreateClub() {
    const name = document.getElementById('newClubName').value.trim();
    const subdomain = document.getElementById('newClubSubdomain').value.trim().toLowerCase();
    const btn = document.getElementById('createClubBtn');
    const msgEl = document.getElementById('createClubMsg');

    if (!name || !subdomain) {
        showMsg(msgEl, 'Udfyld navn og subdomain', 'error');
        return;
    }

    // Client-side format-tjek (serveren validerer også): kun små bogstaver, tal
    // og bindestreg, må ikke starte/slutte med bindestreg, 2-63 tegn (DNS-label).
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) {
        showMsg(msgEl, 'Subdomæne må kun indeholde små bogstaver, tal og bindestreg (ikke først/sidst)', 'error');
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    msgEl.style.display = 'none';

    try {
        const club = await api.createClub(name, subdomain);
        clubs.unshift(club);
        renderClubs();
        document.getElementById('newClubName').value = '';
        document.getElementById('newClubSubdomain').value = '';
        if (club.migrationsfejl && club.migrationsfejl.length) {
            // Klubben findes, men dens database er ikke helt klar — sig det tydeligt
            showMsg(msgEl, `${club.name} er oprettet, men ${migrationsTekst(club.migrationsfejl)}. Klubben kan mangle funktioner, til det er rettet.`, 'error');
        } else {
            showMsg(msgEl, `✓ ${club.name} er oprettet (${club.subdomain}.badmintonapp.dk)`, 'success');
        }
    } catch (err) {
        showMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Opret klub';
    }
}

let pendingDeleteId = null;
let pendingDeleteEndeligt = false;   // klubben er allerede markeret; denne gang slettes den

function handleDeleteClub(id) {
    // Navnet slås op i stedet for at blive sendt gennem onclick-strengen —
    // et navn med ' eller " ville ellers bryde/injecte JS i inline-handleren.
    const club = clubs.find(c => c.id === id);
    pendingDeleteId = id;
    const sletEndeligt = !!(club && club.slettes_at);
    pendingDeleteEndeligt = sletEndeligt;
    document.getElementById('deleteConfirmBtn').textContent = sletEndeligt ? 'Slet klub endeligt' : 'Slet klub';
    document.getElementById('deleteModalText').textContent =
        sletEndeligt ? `Slet "${club.name}" endeligt nu? Det kan ikke fortrydes.`
            : `Slet klubben "${club ? club.name : ''}"? Du kan fortryde i 30 dage.`;
    document.getElementById('deleteModalInfo').textContent = sletEndeligt
        ? 'Klubbens database med spillere, kampe og brugere slettes med det samme. Klubbens automatiske backups gemmes i 60 dage.'
        : 'Klubben forbliver lukket, og intet er slettet endnu. Efter 30 dage slettes databasen med spillere, kampe og brugere af sig selv.';
    document.getElementById('deleteConfirmInput').value = '';
    document.getElementById('deleteConfirmBtn').disabled = true;
    document.getElementById('deleteModalMsg').style.display = 'none';
    document.getElementById('deleteModal').style.display = 'flex';
    document.getElementById('deleteConfirmInput').focus();
}

function closeDeleteModal() {
    document.getElementById('deleteModal').style.display = 'none';
    pendingDeleteId = null;
}

async function confirmDeleteClub() {
    if (!pendingDeleteId) return;
    const btn = document.getElementById('deleteConfirmBtn');
    const msgEl = document.getElementById('deleteModalMsg');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
        const svar = await api.deleteClub(pendingDeleteId, pendingDeleteEndeligt);
        if (svar.slettet) clubs = clubs.filter(c => c.id !== pendingDeleteId);
        else {
            const club = clubs.find(c => c.id === pendingDeleteId);
            if (club) club.slettes_at = svar.slettes_at;
        }
        closeDeleteModal();
        renderClubs();
        // Pegede klubben på en systemdatabase eller en anden klubs, er kun
        // klubben fjernet — databasen står der endnu
        if (svar && svar.databaseBevaret) {
            showMsg(document.getElementById('klubBesked'),
                `Klubben er fjernet fra listen, men databasen ${svar.databaseBevaret} er ikke slettet: den bruges af andet end klubben.`, 'error');
        }
    } catch (err) {
        showMsg(msgEl, err.message || 'Sletning mislykkedes', 'error');
        btn.disabled = false;
        btn.textContent = pendingDeleteEndeligt ? 'Slet klub endeligt' : 'Slet klub';
    }
}

async function fortrydSletKlub(id) {
    try {
        await api.fortrydSletKlub(id);
        const club = clubs.find(c => c.id === id);
        if (club) club.slettes_at = null;
        renderClubs();
        notify('Sletningen er fortrudt. Klubben er stadig deaktiveret — tryk Mere og Aktiver for at åbne den.', 'success');
    } catch (err) {
        notify(err.message || 'Kunne ikke fortryde', 'error');
    }
}

async function handleToggleClub(id) {
    if (!await bekraeftDeaktiver(clubs.find(c => c.id === id))) return;
    try {
        const result = await api.toggleClub(id);
        const club = clubs.find(c => c.id === id);
        if (club) club.is_active = result.is_active;
        renderClubs();
    } catch (err) {
        notify('Fejl: ' + err.message, 'error');
    }
}

// Deaktivering lukker klubben for alle med det samme — spørg først. At aktivere
// den igen kræver ingen bekræftelse.
async function bekraeftDeaktiver(club) {
    if (!club || !club.is_active) return true;
    return confirmModal('Deaktiver klub', `Deaktiver "${club.name}"? Klubbens sider holder op med at virke for alle, til klubben aktiveres igen. Der slettes ikke noget.`, { danger: true, okText: 'Deaktiver' });
}

// "Åbn klubbens admin": super-admin kan altid komme ind i en klub — med fuld
// adgang i 4 timer, uden en bruger i klubben (config/superAdgang.js). Fanen
// åbnes med det samme (ellers stopper browseren den som pop-up) og får klubbens
// adresse, når engangskoden er hentet. Koden står i #-delen og når aldrig en
// serverlog; klubbens login-side fjerner den fra adresselinjen.
async function aabnKlubAdmin(clubId) {
    const vaert = location.host.replace(/^admin./, '');
    if (vaert === location.host) {
        notify('Åbn super-admin på admin.-adressen for at åbne en klub', 'error');
        return;
    }
    const fane = window.open('', '_blank');
    try {
        const { subdomain, kode } = await api.aabnKlubAdmin(clubId);
        const url = `${location.protocol}//${subdomain}.${vaert}/club-login.html#super=${encodeURIComponent(kode)}`;
        if (fane) {
            fane.opener = null;
            fane.location.href = url;
        } else {
            location.href = url;
        }
    } catch (err) {
        if (fane) fane.close();
        notify('Klubben kunne ikke åbnes: ' + err.message, 'error');
    }
}

function openAdminModal(clubId) {
    const club = clubs.find(c => c.id === clubId);
    selectedClubId = clubId;
    document.getElementById('adminModalTitle').textContent = `Brugere — ${club ? club.name : ''}`;
    document.getElementById('nyBruger').open = false;
    document.getElementById('newAdminUsername').value = '';
    document.getElementById('newAdminPassword').value = '';
    document.getElementById('newAdminEmail').value = '';
    document.getElementById('newAdminPermissions').innerHTML = permissionCheckboxesHtml('newAdminPerm', null);
    document.getElementById('createAdminMsg').style.display = 'none';
    document.getElementById('adminModal').style.display = 'flex';
    loadAdmins();
}

async function loadAdmins() {
    const listEl = document.getElementById('adminModalList');
    listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        const admins = await api.getClubAdmins(selectedClubId);
        renderAdmins(admins);
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${err.message}</div>`;
    }
    loadAdminLog();
}

// Loggen over ændringer af klubbens brugere — fra super-admin og fra klubbens
// egen side Brugere
const ADMIN_LOG_TEKST = {
    oprettet: 'oprettede', slettet: 'slettede', rettigheder: 'ændrede adgang for',
    mail: 'ændrede mail for', kode_nulstillet: 'nulstillede koden for', kode_sat: 'satte en ny kode for',
    boerneattest_til: 'gav adgang til Børneattester til', boerneattest_fra: 'fjernede adgang til Børneattester for',
    udvalg_til: 'satte i et udvalg:', udvalg_fra: 'tog ud af et udvalg:'
};

async function loadAdminLog() {
    const el = document.getElementById('adminModalLogIndhold');
    if (!el) return;
    try {
        const raekker = await api.getClubAdminLog(selectedClubId);
        if (!raekker.length) {
            el.innerHTML = '<div class="empty-state" style="padding:8px;">Ingen ændringer endnu</div>';
            return;
        }
        el.innerHTML = raekker.map(r => {
            const hvem = r.rolle === 'super' ? `Super-admin (${r.udfoert_af})` : r.udfoert_af;
            const hvad = r.handling === 'kode_skiftet'
                ? 'skiftede sin adgangskode'
                : `${ADMIN_LOG_TEKST[r.handling] || r.handling} ${r.bruger}`;
            return `<div class="sa-bruger-log-raekke">
                <span class="tid">${escapeHtml(new Date(r.tidspunkt).toLocaleString('da-DK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span>
                <span>${escapeHtml(`${hvem} ${hvad}`)}${r.detaljer ? `<small>${escapeHtml(r.detaljer)}</small>` : ''}</span>
            </div>`;
        }).join('');
    } catch (err) {
        el.innerHTML = `<div class="empty-state" style="padding:8px;">Loggen kunne ikke hentes: ${escapeHtml(err.message)}</div>`;
    }
}

function renderAdmins(admins) {
    currentAdmins = admins;
    const listEl = document.getElementById('adminModalList');
    if (admins.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen brugere endnu</div>';
        return;
    }
    listEl.innerHTML = admins.map(a => `
        <div class="admin-item" id="admin-row-${a.id}">
            <div>
                <div class="admin-name">${escapeHtml(a.username)}</div>
                ${a.email ? `<div class="admin-email">${escapeHtml(a.email)}</div>` : ''}
                <div class="admin-email" style="opacity:0.8;">Adgang: ${escapeHtml(permissionsSummary(a.page_permissions))}</div>
                <div class="admin-email" style="opacity:0.8;">Sidst logget ind: ${sidstLoginTekst(a.last_login_at)}</div>
                ${a.must_change_password ? '<div class="admin-email" style="color:var(--color-warning, #ffb02e);">Har en midlertidig kode — skal vælge sin egen ved næste login</div>' : ''}
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <button class="btn-secondary btn-sm"
                    data-klik="showEditPermissions(${a.id})">
                    Adgang
                </button>
                <button class="btn-secondary btn-sm"
                    data-klik="showEditEmail(${a.id})">
                    Mail
                </button>
                <button class="btn-secondary btn-sm"
                    data-klik="showChangePassword(${a.id})">
                    Skift kode
                </button>
                <button class="btn-danger btn-sm"
                    data-klik="handleDeleteAdmin(${a.id})">
                    Slet
                </button>
            </div>
        </div>
    `).join('');
}

// Inline-formular til at redigere en eksisterende admins sideadgang.
function showEditPermissions(adminId) {
    const existing = document.getElementById('edit-perm-form');
    if (existing) existing.remove();

    const admin = currentAdmins.find(a => a.id === adminId);
    if (!admin) return;

    const row = document.getElementById(`admin-row-${adminId}`);
    const form = document.createElement('div');
    form.id = 'edit-perm-form';
    form.style.cssText = 'background:rgba(255,255,255,0.04);border-radius:8px;padding:12px 14px;margin-top:4px;';
    form.innerHTML = `
        <div style="font-size:0.82em;color:var(--text-muted, rgba(255, 255, 255, 0.62));margin-bottom:8px;">
            Sideadgang for <strong>${escapeHtml(admin.username)}</strong>
        </div>
        ${permissionCheckboxesHtml('editPerm', admin.page_permissions)}
        <div style="display:flex;gap:8px;align-items:center;margin-top:12px;">
            <button class="btn-primary btn-sm"
                data-klik="handleSavePermissions(${adminId})">Gem adgang</button>
            <button class="btn-secondary btn-sm"
                data-klik="fjernElement('edit-perm-form')">Annuller</button>
        </div>
        <div id="editPermMsg" class="msg" style="display:none;margin-top:8px;"></div>
    `;
    row.insertAdjacentElement('afterend', form);
}

async function handleSavePermissions(adminId) {
    const msgEl = document.getElementById('editPermMsg');
    const perms = readPermissionSelection('editPerm');
    try {
        await api.updateClubAdminPermissions(selectedClubId, adminId, perms);
        document.getElementById('edit-perm-form').remove();
        loadAdmins();
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme adgang', 'error');
    }
}

function showChangePassword(adminId) {
    const admin = currentAdmins.find(a => a.id === adminId);
    const username = admin ? admin.username : '';
    // Fjern evt. eksisterende inline-formular
    const existing = document.getElementById('change-pw-form');
    if (existing) existing.remove();

    const row = document.getElementById(`admin-row-${adminId}`);
    const form = document.createElement('div');
    form.id = 'change-pw-form';
    form.style.cssText = 'background:rgba(255,255,255,0.04);border-radius:8px;padding:12px 14px;margin-top:4px;';
    form.innerHTML = `
        <div style="font-size:0.82em;color:var(--text-muted, rgba(255, 255, 255, 0.62));margin-bottom:8px;">
            Ny adgangskode til <strong>${escapeHtml(username)}</strong>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
            <input type="password" id="changePwInput" placeholder="Min. 8 tegn"
                style="flex:1;background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.1);
                border-radius:6px;padding:8px 10px;color:var(--text-primary, #eaeaea);font-family:'DM Sans',sans-serif;font-size:0.9em;">
            <button class="btn-primary btn-sm"
                data-klik="handleChangePassword(${adminId})">Gem</button>
            <button class="btn-secondary btn-sm"
                data-klik="fjernElement('change-pw-form')">Annuller</button>
        </div>
        <div id="changePwMsg" class="msg" style="display:none;margin-top:8px;"></div>
    `;
    row.insertAdjacentElement('afterend', form);
    document.getElementById('changePwInput').focus();
}

async function handleChangePassword(adminId) {
    const pw = document.getElementById('changePwInput').value;
    const msgEl = document.getElementById('changePwMsg');
    if (!pw || pw.length < 8) {
        showMsg(msgEl, 'Adgangskode skal være mindst 8 tegn', 'error');
        return;
    }
    try {
        await api.setClubAdminPassword(selectedClubId, adminId, pw);
        document.getElementById('change-pw-form').remove();
    } catch (err) {
        showMsg(msgEl, err.message || 'Fejl', 'error');
    }
}

// Inline-formular til at sætte/ændre/fjerne en admins mail — den kan bruges
// i stedet for brugernavnet ved login.
function showEditEmail(adminId) {
    const existing = document.getElementById('edit-mail-form');
    if (existing) existing.remove();

    const admin = currentAdmins.find(a => a.id === adminId);
    if (!admin) return;

    const row = document.getElementById(`admin-row-${adminId}`);
    const form = document.createElement('div');
    form.id = 'edit-mail-form';
    form.style.cssText = 'background:rgba(255,255,255,0.04);border-radius:8px;padding:12px 14px;margin-top:4px;';
    form.innerHTML = `
        <div style="font-size:0.82em;color:var(--text-muted, rgba(255, 255, 255, 0.62));margin-bottom:8px;">
            Mail til <strong>${escapeHtml(admin.username)}</strong> — kan bruges i stedet for brugernavnet ved login. Tom = ingen mail.
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
            <input type="email" id="editMailInput" placeholder="email@klub.dk" value="${escapeHtml(admin.email || '')}"
                style="flex:1;background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.1);
                border-radius:6px;padding:8px 10px;color:var(--text-primary, #eaeaea);font-family:'DM Sans',sans-serif;font-size:0.9em;">
            <button class="btn-primary btn-sm"
                data-klik="handleSaveEmail(${adminId})">Gem</button>
            <button class="btn-secondary btn-sm"
                data-klik="fjernElement('edit-mail-form')">Annuller</button>
        </div>
        <div id="editMailMsg" class="msg" style="display:none;margin-top:8px;"></div>
    `;
    row.insertAdjacentElement('afterend', form);
    bindEnterSubmit(['editMailInput'], () => handleSaveEmail(adminId));
    document.getElementById('editMailInput').focus();
}

async function handleSaveEmail(adminId) {
    const email = document.getElementById('editMailInput').value.trim();
    const msgEl = document.getElementById('editMailMsg');
    try {
        await api.setClubAdminEmail(selectedClubId, adminId, email);
        document.getElementById('edit-mail-form').remove();
        loadAdmins();
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme mail', 'error');
    }
}

let pendingDeleteAdminId = null;

function handleDeleteAdmin(adminId) {
    const admin = currentAdmins.find(a => a.id === adminId);
    pendingDeleteAdminId = adminId;
    document.getElementById('deleteAdminModalText').textContent =
        `Er du sikker på at du vil slette admin "${admin ? admin.username : ''}"? Dette kan ikke fortrydes.`;
    document.getElementById('deleteAdminModalMsg').style.display = 'none';
    document.getElementById('deleteAdminConfirmBtn').disabled = false;
    document.getElementById('deleteAdminConfirmBtn').textContent = 'Slet';
    document.getElementById('deleteAdminModal').style.display = 'flex';
}

function closeDeleteAdminModal() {
    document.getElementById('deleteAdminModal').style.display = 'none';
    pendingDeleteAdminId = null;
}

async function confirmDeleteAdmin() {
    if (!pendingDeleteAdminId) return;
    const btn = document.getElementById('deleteAdminConfirmBtn');
    const msgEl = document.getElementById('deleteAdminModalMsg');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
        await api.deleteClubAdmin(selectedClubId, pendingDeleteAdminId);
        closeDeleteAdminModal();
        loadAdmins();
    } catch (err) {
        showMsg(msgEl, err.message || 'Sletning mislykkedes', 'error');
        btn.disabled = false;
        btn.textContent = 'Slet';
    }
}

function closeModal() {
    document.getElementById('adminModal').style.display = 'none';
    selectedClubId = null;
}

async function handleCreateAdmin() {
    const username = document.getElementById('newAdminUsername').value.trim();
    const password = document.getElementById('newAdminPassword').value;
    const email = document.getElementById('newAdminEmail').value.trim();
    const btn = document.getElementById('createAdminBtn');
    const msgEl = document.getElementById('createAdminMsg');

    if (!username || !password) {
        showMsg(msgEl, 'Brugernavn og adgangskode er påkrævet', 'error');
        return;
    }
    if (password.length < 8) {
        showMsg(msgEl, 'Adgangskode skal være mindst 8 tegn', 'error');
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Opretter...';
    msgEl.style.display = 'none';

    try {
        const pagePermissions = readPermissionSelection('newAdminPerm');
        const admin = await api.createClubAdmin(selectedClubId, username, password, email || undefined, pagePermissions);
        showMsg(msgEl, `✓ Admin "${admin.username}" er oprettet`, 'success');
        document.getElementById('newAdminUsername').value = '';
        document.getElementById('newAdminPassword').value = '';
        document.getElementById('newAdminEmail').value = '';
        document.getElementById('newAdminPermissions').innerHTML = permissionCheckboxesHtml('newAdminPerm', null);
        loadAdmins();
    } catch (err) {
        showMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Opret bruger';
    }
}

// ==================== SKIFT ADGANGSKODE ====================

async function handleChangeSuperAdminPassword() {
    const current = document.getElementById('currentPassword').value;
    const newPw = document.getElementById('newPassword').value;
    const confirm = document.getElementById('confirmPassword').value;
    const btn = document.getElementById('changePasswordBtn');
    const msgEl = document.getElementById('changePasswordMsg');

    if (!current || !newPw || !confirm) {
        showMsg(msgEl, 'Udfyld alle felter', 'error');
        return;
    }
    if (newPw.length < 8) {
        showMsg(msgEl, 'Ny adgangskode skal være mindst 8 tegn', 'error');
        return;
    }
    if (newPw !== confirm) {
        showMsg(msgEl, 'Ny adgangskode og bekræftelse stemmer ikke overens', 'error');
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    msgEl.style.display = 'none';

    try {
        await api.changeSuperAdminPassword(current, newPw);
        showMsg(msgEl, '✓ Adgangskode er skiftet', 'success');
        document.getElementById('currentPassword').value = '';
        document.getElementById('newPassword').value = '';
        document.getElementById('confirmPassword').value = '';
    } catch (err) {
        showMsg(msgEl, err.message || 'Skift af adgangskode mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Skift adgangskode';
    }
}

// ==================== BACKUP / RESTORE ====================

let _restoreClubId = null;
const _restoreInput = (() => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
        if (inp.files[0] && _restoreClubId) doClubRestore(_restoreClubId, inp.files[0]);
        inp.value = '';
    });
    return inp;
})();

async function downloadClubBackup(clubId) {
    const club = clubs.find(c => c.id === clubId);
    const subdomain = club ? club.subdomain : clubId;
    const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
    try {
        const res = await fetch(`/api/super-admin/clubs/${clubId}/backup`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error(await res.text());
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const match = cd.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : `backup_${subdomain}.json`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename; a.click();
        URL.revokeObjectURL(url);
    } catch (err) {
        notify('Backup fejlede: ' + err.message, 'error');
    }
}

async function triggerClubRestore(clubId) {
    const club = clubs.find(c => c.id === clubId);
    // Teksten siger, hvad der faktisk sker (nr. 47): der tages en kopi først
    if (!await confirmModal('Gendan klub',
        `Alle data for klubben "${club ? club.name : ''}" overskrives med backuppen. Lige før gemmes en kopi af det nuværende ("Før gendannelse"), som klubben kan gendanne under Indstillinger → Backup & Gendannelse. Adgangslinks og admin-logins røres ikke.`,
        { danger: true, okText: 'Gendan' })) return;
    _restoreClubId = clubId;
    _restoreInput.click();
}

// Svaret på en upload. Er filen for stor til nginx eller Cloudflare, svarer de
// 413 med en HTML-side, ikke JSON — før blev det til en rå "Unexpected token"-fejl
// (nr. 83). Backenden selv svarer 413 med JSON og det rigtige loft.
async function uploadSvar(res) {
    let data = {};
    try { data = await res.json(); } catch { /* ikke JSON */ }
    if (res.status === 413 && !data.error) data.error = 'Filen er for stor til at blive sendt (højst 100 MB)';
    return data;
}

// andenKlub: super-admin har bekræftet, at backuppen fra en anden klub skal
// flyttes hertil (serveren svarer ellers 409 'anden_klub', nr. 47)
async function doClubRestore(clubId, file, andenKlub = false) {
    const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
    const form = new FormData();
    form.append('backup', file);
    try {
        const res = await fetch(`/api/super-admin/clubs/${clubId}/restore${andenKlub ? '?andenKlub=1' : ''}`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: form
        });
        const data = await uploadSvar(res);
        if (res.status === 409 && data.code === 'anden_klub' && !andenKlub) {
            const club = clubs.find(c => c.id === clubId);
            if (await confirmModal('Backup fra en anden klub',
                `Backuppen er fra ${data.fra}, ikke fra "${club ? club.name : ''}". Vil du flytte dens data over i "${club ? club.name : ''}"? Klubbens nuværende data overskrives (en kopi gemmes som "Før gendannelse").`,
                { danger: true, okText: 'Flyt data hertil' })) {
                return doClubRestore(clubId, file, true);
            }
            return;
        }
        if (!res.ok) throw new Error(data.error || res.statusText);
        notify(`Gendannelse fuldført! Billeder: ${data.files}. Det, der var før, er gemt som "Før gendannelse".`, 'success');
    } catch (err) {
        notify('Gendannelse fejlede: ' + err.message, 'error');
    }
}

// ═══════════════════════════════════════════════════════════════════════
// FOOTBALL CLUB MANAGEMENT
// Spejler badminton-flowet, men scoped til football_tournament-DB.
// Klubber identificeres ved subdomain → footballapp.dk i stedet for
// badmintonapp.dk. Football-klubber har ikke db_name (delt DB) eller
// backup-funktionalitet — det er en simplere model.
// ═══════════════════════════════════════════════════════════════════════

async function loadFootballClubs() {
    const listEl = document.getElementById('footballClubList');
    if (!footballClubs.length) listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        footballClubs = await api.getFootballClubs();
        renderFootballClubs();
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${err.message}</div>`;
    }
}

function renderFootballClubs() {
    const listEl = document.getElementById('footballClubList');
    saetResume('fb-klubber', footballClubs.length ? String(footballClubs.length) : '');
    if (footballClubs.length === 0) {
        listEl.innerHTML = '<div class="empty-state">Ingen football-klubber endnu — opret den første med "+ Ny klub"</div>';
        return;
    }
    listEl.innerHTML = '<div class="club-list">' + footballClubs.map(club => `
        <div class="club-item${club.is_active ? '' : ' club-item--inaktiv'}" id="football-club-${club.id}">
            <div class="club-info">
                <div class="club-name">${escapeHtml(club.name)}${club.is_active ? '' : ' <span class="badge badge-inactive">Inaktiv</span>'}</div>
                <div class="club-meta">
                    <span>${escapeHtml(club.subdomain)}.footballapp.dk</span>
                    <span>${club.admin_count ?? 0} ${(club.admin_count ?? 0) === 1 ? 'bruger' : 'brugere'}</span>
                </div>
            </div>
            <div class="club-actions">
                <button class="btn-secondary" data-klik="openFootballAdminModal(${club.id})">
                    Brugere
                </button>
                ${mereKnap(`f${club.id}`, club.name)}
            </div>
            <div class="club-mere" id="mere-f${club.id}"${aabneRaekker.has(`f${club.id}`) ? '' : ' hidden'}>
                <div class="club-mere-info"><span>${Ikon('kalender')} Oprettet ${formatDate(club.created_at)}</span></div>
                <div class="club-mere-knapper">
                    ${club.is_active
                        ? `<button class="btn-danger btn-sm" data-klik="handleToggleFootballClub(${club.id})">Deaktiver</button>`
                        : `<button class="btn-secondary btn-sm" data-klik="handleToggleFootballClub(${club.id})">Aktiver</button>
                    <button class="btn-danger btn-sm" data-klik="handleDeleteFootballClub(${club.id})">${Ikon('slet')} Slet</button>`}
                </div>
            </div>
        </div>
    `).join('') + '</div>';
}

async function handleCreateFootballClub() {
    const name = document.getElementById('newFootballClubName').value.trim();
    const subdomain = document.getElementById('newFootballClubSubdomain').value.trim().toLowerCase();
    const btn = document.getElementById('createFootballClubBtn');
    const msgEl = document.getElementById('createFootballClubMsg');

    if (!name || !subdomain) {
        showMsg(msgEl, 'Udfyld navn og subdomain', 'error');
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    msgEl.style.display = 'none';

    try {
        const club = await api.createFootballClub(name, subdomain);
        footballClubs.unshift(club);
        renderFootballClubs();
        document.getElementById('newFootballClubName').value = '';
        document.getElementById('newFootballClubSubdomain').value = '';
        showMsg(msgEl, `✓ ${club.name} er oprettet (${club.subdomain}.footballapp.dk)`, 'success');
    } catch (err) {
        showMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Opret klub';
    }
}

async function handleToggleFootballClub(id) {
    if (!await bekraeftDeaktiver(footballClubs.find(c => c.id === id))) return;
    try {
        const result = await api.toggleFootballClub(id);
        const club = footballClubs.find(c => c.id === id);
        if (club) club.is_active = result.is_active;
        renderFootballClubs();
    } catch (err) {
        notify('Fejl: ' + err.message, 'error');
    }
}

async function handleDeleteFootballClub(id) {
    const club = footballClubs.find(c => c.id === id);
    if (!await confirmModal('Slet football-klub', `Slet football-klubben "${club ? club.name : ''}" permanent? Dette sletter alle dens turneringer, kampe og admins. Denne handling kan ikke fortrydes.`, { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteFootballClub(id);
        footballClubs = footballClubs.filter(c => c.id !== id);
        renderFootballClubs();
    } catch (err) {
        notify('Fejl: ' + (err.message || err), 'error');
    }
}

function openFootballAdminModal(clubId) {
    const club = footballClubs.find(c => c.id === clubId);
    selectedFootballClubId = clubId;
    document.getElementById('footballAdminModalTitle').textContent = `Admins — ${club ? club.name : ''}`;
    document.getElementById('newFootballAdminUsername').value = '';
    document.getElementById('newFootballAdminPassword').value = '';
    document.getElementById('newFootballAdminEmail').value = '';
    document.getElementById('createFootballAdminMsg').style.display = 'none';
    document.getElementById('footballAdminModal').style.display = 'flex';
    loadFootballAdmins();
}

function closeFootballAdminModal() {
    document.getElementById('footballAdminModal').style.display = 'none';
    selectedFootballClubId = null;
}

async function loadFootballAdmins() {
    const listEl = document.getElementById('footballAdminModalList');
    listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        const admins = await api.getFootballClubAdmins(selectedFootballClubId);
        renderFootballAdmins(admins);
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${err.message}</div>`;
    }
}

function renderFootballAdmins(admins) {
    currentFootballAdmins = admins;
    const listEl = document.getElementById('footballAdminModalList');
    if (admins.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen brugere endnu</div>';
        return;
    }
    listEl.innerHTML = admins.map(a => `
        <div class="admin-item" id="football-admin-row-${a.id}">
            <div>
                <div class="admin-name">${escapeHtml(a.username)}</div>
                ${a.email ? `<div class="admin-email">${escapeHtml(a.email)}</div>` : ''}
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <button class="btn-secondary btn-sm"
                    data-klik="showChangeFootballPassword(${a.id})">
                    Skift kode
                </button>
                <button class="btn-danger btn-sm"
                    data-klik="handleDeleteFootballAdmin(${a.id})">
                    Slet
                </button>
            </div>
        </div>
    `).join('');
}

function showChangeFootballPassword(adminId) {
    const admin = currentFootballAdmins.find(a => a.id === adminId);
    const username = admin ? admin.username : '';
    const existing = document.getElementById('football-change-pw-form');
    if (existing) existing.remove();

    const row = document.getElementById(`football-admin-row-${adminId}`);
    const form = document.createElement('div');
    form.id = 'football-change-pw-form';
    form.style.cssText = 'background:rgba(255,255,255,0.04);border-radius:8px;padding:12px 14px;margin-top:4px;';
    form.innerHTML = `
        <div style="font-size:0.82em;color:var(--text-muted, rgba(255, 255, 255, 0.62));margin-bottom:8px;">
            Ny adgangskode til <strong>${escapeHtml(username)}</strong>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
            <input type="password" id="footballChangePwInput" placeholder="Min. 8 tegn"
                style="flex:1;background:var(--color-bg-card);border:1px solid rgba(255,255,255,0.1);
                border-radius:6px;padding:8px 10px;color:var(--text-primary, #eaeaea);font-family:'DM Sans',sans-serif;font-size:0.9em;">
            <button class="btn-primary btn-sm"
                data-klik="handleChangeFootballPassword(${adminId})">Gem</button>
            <button class="btn-secondary btn-sm"
                data-klik="fjernElement('football-change-pw-form')">Annuller</button>
        </div>
        <div id="footballChangePwMsg" class="msg" style="display:none;margin-top:8px;"></div>
    `;
    row.insertAdjacentElement('afterend', form);
    document.getElementById('footballChangePwInput').focus();
}

async function handleChangeFootballPassword(adminId) {
    const pw = document.getElementById('footballChangePwInput').value;
    const msgEl = document.getElementById('footballChangePwMsg');
    if (!pw || pw.length < 8) {
        showMsg(msgEl, 'Adgangskode skal være mindst 8 tegn', 'error');
        return;
    }
    try {
        await api.changeFootballClubAdminPassword(selectedFootballClubId, adminId, pw);
        document.getElementById('football-change-pw-form').remove();
    } catch (err) {
        showMsg(msgEl, err.message || 'Fejl', 'error');
    }
}

async function handleDeleteFootballAdmin(adminId) {
    const admin = currentFootballAdmins.find(a => a.id === adminId);
    if (!await confirmModal('Slet admin', `Slet admin "${admin ? admin.username : ''}"? Dette kan ikke fortrydes.`, { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteFootballClubAdmin(selectedFootballClubId, adminId);
        loadFootballAdmins();
    } catch (err) {
        notify('Fejl: ' + (err.message || err), 'error');
    }
}

async function handleCreateFootballAdmin() {
    const username = document.getElementById('newFootballAdminUsername').value.trim();
    const password = document.getElementById('newFootballAdminPassword').value;
    const email = document.getElementById('newFootballAdminEmail').value.trim();
    const btn = document.getElementById('createFootballAdminBtn');
    const msgEl = document.getElementById('createFootballAdminMsg');

    if (!username || !password) {
        showMsg(msgEl, 'Udfyld brugernavn og adgangskode', 'error');
        return;
    }
    if (password.length < 8) {
        showMsg(msgEl, 'Adgangskode skal være mindst 8 tegn', 'error');
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Opretter...';
    try {
        await api.createFootballClubAdmin(selectedFootballClubId, username, password, email || null);
        document.getElementById('newFootballAdminUsername').value = '';
        document.getElementById('newFootballAdminPassword').value = '';
        document.getElementById('newFootballAdminEmail').value = '';
        showMsg(msgEl, `✓ Admin '${username}' oprettet`, 'success');
        loadFootballAdmins();
        // Bump admin count i klub-listen
        const club = footballClubs.find(c => c.id === selectedFootballClubId);
        if (club) {
            club.admin_count = (club.admin_count || 0) + 1;
            renderFootballClubs();
        }
    } catch (err) {
        showMsg(msgEl, err.message || 'Oprettelse mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Opret bruger';
    }
}

// ==================== YOUTUBE ====================

async function loadYoutube() {
    try {
        renderYoutube(await api.getSuperAdminYoutube());
        sideHentet.youtube = Date.now();
        overblik.fejl.youtube = '';
        renderOverblik();
    } catch (err) {
        overblik.fejl.youtube = err.message || 'ukendt fejl';
        sideHentet.youtube = sideHentet.overblik = 0;
        renderOverblik();
        document.getElementById('ytStatus').textContent = 'Fejl: ' + (err.message || 'kunne ikke hente YouTube-opsætningen');
    }
}

function renderYoutube(s) {
    overblik.youtube = s;
    const status = document.getElementById('ytStatus');
    document.getElementById('ytTilbage').textContent = s.tilbageAdresse;
    const env = s.kilde === 'env';
    if (env) {
        status.innerHTML = `<strong>✓ Sat op i serverens .env</strong> <small>(${escapeHtml(s.clientId)}) — ændres der, ikke her</small>`;
    } else if (s.kilde === 'admin') {
        const dato = s.opdateret ? ` · gemt ${escapeHtml(formatDate(s.opdateret))}` : '';
        status.innerHTML = `<strong>✓ Sat op</strong> <small>${escapeHtml(s.clientId)}${dato}</small><br><small>Klubberne kan forbinde deres kanal. Gem nye nøgler under Opsætning for at skifte dem — så skal klubberne forbinde igen.</small>`;
    } else if (s.ulaeselig) {
        status.innerHTML = '<strong>Den gemte secret kan ikke læses</strong> <small>(serverens JWT_SECRET er skiftet) — indtast nøglerne igen</small>';
    } else {
        status.innerHTML = '<strong>Ikke sat op</strong> <small>— klubberne kan ikke forbinde YouTube endnu</small>';
    }
    if (!s.kilde) document.getElementById('ytOpsaetning').open = true;
    document.getElementById('ytFelter').style.display = env ? 'none' : '';
    document.getElementById('ytFjernBtn').style.display = s.kilde === 'admin' ? '' : 'none';
    document.getElementById('ytVejledning').open = !s.kilde;
    const idFelt = document.getElementById('ytClientId');
    if (!idFelt.value) idFelt.value = s.kilde === 'admin' ? s.clientId : '';
    renderYoutubeKvote(s.kilde ? s.kvote : null);
}

// En udsendelse koster ca. 175 enheder: opret + kobl + afslut (50 hver) og
// statustjek (1 hver 5. minut)
const YT_ENHEDER_PR_UDSENDELSE = 175;
const ytTal = (n) => Number(n).toLocaleString('da-DK');

function renderYoutubeKvote(k) {
    const boks = document.getElementById('ytKvote');
    boks.style.display = k ? '' : 'none';
    if (!k) return;
    const pct = Math.min(100, Math.round(k.enheder / k.graense * 100));
    document.getElementById('ytKvoteTal').textContent = `${ytTal(k.enheder)} af ${ytTal(k.graense)} enheder (${pct} %)`;
    const fyld = document.getElementById('ytKvoteFyld');
    fyld.style.width = `${pct}%`;
    fyld.className = k.opbrugt ? 'yt-kvote--opbrugt' : pct >= 70 ? 'yt-kvote--hoej' : '';
    const tilbage = Math.max(0, Math.floor((k.graense - k.enheder) / YT_ENHEDER_PR_UDSENDELSE));
    const kl = new Date(k.nulstilles).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const plads = k.opbrugt || tilbage === 0
        ? 'Ikke plads til flere udsendelser i dag'
        : `Plads til ca. ${ytTal(tilbage)} ${tilbage === 1 ? 'udsendelse' : 'udsendelser'} mere i dag`;
    document.getElementById('ytKvoteInfo').textContent =
        `${plads} (ca. ${YT_ENHEDER_PR_UDSENDELSE} enheder pr. udsendelse) · ${ytTal(k.kald)} kald. ` +
        `Google nulstiller kvoten kl. ${kl} dansk tid. Fælles for alle klubber.`;
    const advarsel = document.getElementById('ytKvoteAdvarsel');
    const formular = '<a href="https://support.google.com/youtube/contact/yt_api_form" target="_blank" rel="noopener">Googles formular</a>';
    if (k.opbrugt) {
        advarsel.innerHTML = `<strong>Kvoten blev brugt op i dag</strong> — der kunne ikke oprettes flere udsendelser, før den nulstilles. Baner med en egen stream-nøgle sendte videre med den. Søg om mere kvote med ${formular}.`;
    } else if (pct >= 70) {
        advarsel.innerHTML = `Over 70 % af dagens kvote er brugt. Sker det ofte, så søg om mere kvote med ${formular}.`;
    }
    advarsel.style.display = k.opbrugt || pct >= 70 ? '' : 'none';
    const hist = (k.historik || []).map(h => {
        const [, m, d] = h.dag.split('-');
        return `${+d}/${+m}: ${ytTal(h.enheder)}${h.opbrugt ? ' (opbrugt)' : ''}`;
    });
    document.getElementById('ytKvoteHistorik').textContent = hist.length ? `Seneste dage: ${hist.join(' · ')}` : '';
    // Hvem bruger hvad: pr. klub i dag (med andel af dagens kvote) og de seneste
    // 7 dage. Der er intet loft pr. klub — tallene er til at tage en snak ud fra.
    // Klubben står med navn, når den kendes (db_name ellers; 'direct' er demoen).
    const klubNavn = (db) => (db === 'direct' ? 'demoen' : ((clubs || []).find(c => c.db_name === db) || {}).name || db);
    const prKlub = (k.klubber || []).map(x =>
        `${klubNavn(x.klub)}: ${ytTal(x.enheder)} i dag (${Math.round(x.enheder / k.graense * 100)} %), ${ytTal(x.uge)} på 7 dage`);
    document.getElementById('ytKvoteKlubber').textContent = prKlub.length
        ? `Pr. klub: ${prKlub.join(' · ')}. Klubberne bruger frit af den fælles kvote.`
        : '';
    const felt = document.getElementById('ytKvoteGraense');
    if (document.activeElement !== felt) felt.value = k.graense;
}

async function gemYoutubeKvote() {
    const msgEl = document.getElementById('ytMsg');
    const graense = Number(document.getElementById('ytKvoteGraense').value);
    try {
        renderYoutube(await api.saveSuperAdminYoutubeKvote(graense));
        showMsg(msgEl, `Daglig kvote sat til ${ytTal(graense)} enheder`, 'success');
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme kvoten', 'error');
    }
}

async function gemYoutube() {
    const msgEl = document.getElementById('ytMsg');
    const btn = document.getElementById('ytGemBtn');
    const clientId = document.getElementById('ytClientId').value.trim();
    const clientSecret = document.getElementById('ytClientSecret').value.trim();
    if (!clientId || !clientSecret) return showMsg(msgEl, 'Udfyld både Client ID og Client secret', 'error');
    btn.disabled = true;
    btn.textContent = 'Tjekker hos Google…';
    try {
        const s = await api.saveSuperAdminYoutube(clientId, clientSecret);
        document.getElementById('ytClientSecret').value = '';
        renderYoutube(s);
        showMsg(msgEl, 'Gemt — Google kender nøglerne. Klubberne kan nu forbinde deres kanal under Livestream.', 'success');
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Gem';
    }
}

async function fjernYoutube() {
    const ok = await confirmModal('Fjern YouTube-nøglerne?',
        'Klubberne kan ikke længere oprette udsendelser på YouTube. Baner med en indtastet stream-nøgle sender stadig til den.',
        { danger: true, okText: 'Fjern' });
    if (!ok) return;
    const msgEl = document.getElementById('ytMsg');
    try {
        document.getElementById('ytClientId').value = '';
        renderYoutube(await api.removeSuperAdminYoutube());
        showMsg(msgEl, 'Nøglerne er fjernet', 'success');
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke fjerne', 'error');
    }
}

// ==================== LOGIN, MAIL OG SMS ====================
// Nøglerne til login med Google og Microsoft og opsætningen af mail (SMTP) og SMS (Brevo).
// Serveren (config/serverNoegler.js) sender aldrig en hemmelig værdi tilbage —
// kun om den er gemt. Et tomt hemmeligt felt beholder det gemte.
const NOEGLE_KORT = [
    { gruppe: 'google', titel: 'Login med Google', sat: 'Medlemmer, forældre og klubbernes brugere kan logge ind med Google.', ikke: 'knappen "Fortsæt med Google" vises ikke',
        felter: [['GOOGLE_CLIENT_ID', 'Client ID', '…apps.googleusercontent.com'], ['GOOGLE_CLIENT_SECRET', 'Client secret', 'GOCSPX-…']],
        trin: ['Gå til <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a>, og vælg projektet <strong>Badmintonapp</strong> (det samme som til YouTube).',
            '<strong>Google Auth Platform</strong> → <strong>Clients</strong> → <strong>Create client</strong>. Type: <strong>Web application</strong>. Navn: <code>Badmintonapp login</code>. Lav en ny klient — brug ikke den til YouTube.',
            'Under <strong>Authorized redirect URIs</strong> indsættes præcis denne adresse: {retur}',
            'Tryk <strong>Create</strong>, og kopiér Client ID og Client secret herned.'] },
    { gruppe: 'microsoft', titel: 'Login med Microsoft', sat: 'Medlemmer, forældre og klubbernes brugere kan logge ind med en privat Microsoft-konto (Outlook, Hotmail, Live).', ikke: 'knappen "Fortsæt med Microsoft" vises ikke',
        felter: [['MICROSOFT_CLIENT_ID', 'Application (client) ID', '00000000-0000-0000-0000-000000000000'], ['MICROSOFT_CLIENT_SECRET', 'Client secret (Value)', '']],
        trin: ['Gå til <a href="https://entra.microsoft.com" target="_blank" rel="noopener">entra.microsoft.com</a> → <strong>App registrations</strong> → <strong>New registration</strong>. Navn: <code>Badmintonapp</code>. Kontotype: <strong>Personal Microsoft accounts</strong>.',
            '<strong>Authentication</strong> → <strong>Add a platform</strong> → <strong>Web</strong>, med præcis denne adresse: {retur}',
            '<strong>Token configuration</strong> → <strong>Add optional claim</strong> → <strong>ID</strong>: vælg <code>email</code> og <code>xms_edov</code>. Uden dem afvises login på Min side.',
            '<strong>Certificates &amp; secrets</strong> → <strong>New client secret</strong>. Kopiér feltet <strong>Value</strong> herned. Den gælder højst 24 måneder og skal fornyes inden da.',
            'Application (client) ID står på siden <strong>Overview</strong>.'] },
    { gruppe: 'mail', titel: 'Mail (SMTP)', sat: 'Serveren kan sende mail: koder til Min side, invitationer, rykkere og mail til hold.', ikke: 'der sendes ingen mail',
        felter: [['SMTP_HOST', 'Server', 'smtp-relay.brevo.com'], ['SMTP_PORT', 'Port', '587'], ['SMTP_USER', 'Brugernavn', ''], ['SMTP_PASS', 'Adgangskode (SMTP-nøgle)', ''],
            ['MAIL_FROM', 'Afsender', 'Badmintonapp <noreply@badmintonapp.dk>'], ['MAIL_FROM_KODER', 'Afsender til koder (tom = samme afsender)', 'Badmintonapp <kode@badmintonapp.dk>'], ['MAIL_FROM_NYHEDER', 'Afsender til nyhedsbreve (tom = samme afsender)', 'Badmintonapp <nyhedsbrev@badmintonapp.dk>'], ['MAIL_SVAR_TIL', 'Svar til (når mailen ikke har sin egen)', 'info@badmintonapp.dk'], ['MAIL_DAGLOFT', 'Mails pr. dag hos udbyderen (0 = intet loft)', '300']],
        trin: ['Hos Brevo findes server, brugernavn og SMTP-nøgle under <strong>SMTP &amp; API</strong>.',
            'Afsenderens domæne skal være godkendt hos udbyderen (DNS-poster), og serverens IP skal stå som godkendt afsender. Ellers bliver mailen afvist eller havner i spam.',
            'Giv koder til login deres egen afsender, fx <code>Badmintonapp &lt;kode@badmintonapp.dk&gt;</code>. Brevo sætter selv "Afmeld" på alle mails, og en afmelding spærrer for den afsender, mailen kom fra. Så mister den, der afmelder en rykker, ikke sine koder. Nyhedsbreve kan få deres egen på samme måde.',
            '<strong>Mails pr. dag</strong>: Brevos gratis niveau er 300 for alle klubber tilsammen. Mails til mange medlemmer stopper 50 før loftet, så der altid er plads til koder.',
            '<strong>Svar til</strong> er den adresse, svar havner hos. Den skal kunne modtage mail. Holdmails og rykkere bruger klubbens egen svaradresse, når klubben har skrevet en.',
            'Gem, og brug <strong>Send en testmail</strong> nedenfor. Fejler den, vises udbyderens egen fejlbesked.'] },
    { gruppe: 'sms', titel: 'SMS (Brevo)', sat: 'Serveren kan sende SMS. Ingen funktion hos klubberne bruger det endnu.', ikke: 'der sendes ingen SMS',
        felter: [['SMS_API_KEY', 'API-nøgle', 'xkeysib-…'], ['SMS_AFSENDER', 'Afsender (højst 11 tegn)', 'Badminton']],
        trin: ['Hos Brevo købes SMS-kreditter under <strong>My Plan</strong> → <strong>SMS &amp; WhatsApp messages</strong>. Hver SMS koster, også testen her.',
            'Lav en nøgle under <strong>SMTP &amp; API</strong> → <strong>API keys</strong>. Den begynder med <code>xkeysib-</code> og er ikke den samme som SMTP-nøglen til mail.',
            'Afsenderen er det navn, modtageren ser. Brevo kan kræve, at navnet er registreret hos dem først.',
            'Gem, og brug <strong>Send en test-SMS</strong> nedenfor. Fejler den, vises Brevos egen fejlbesked.'] },
    { gruppe: 'server', titel: 'Deploy fra telefonen', sat: 'Serveren kan hente nye versioner, når du beder om det.', ikke: 'deploy kræver login på serveren',
        felter: [['DEPLOY_NOEGLE', 'Nøgle fra GitHub', 'github_pat_…']],
        trin: ['Åbn <a href="https://github.com/settings/personal-access-tokens/new?name=BadmintonApp%20server&amp;description=Deploy%20fra%20telefonen&amp;target_name=CesarDKK&amp;expires_in=366&amp;deployments=write" target="_blank" rel="noopener">en ny nøgle på GitHub</a>.',
            'Under <strong>Repository access</strong>: vælg <strong>Only select repositories</strong> og badminton-score-counter.',
            'Under <strong>Permissions</strong> skal der stå <strong>Deployments: Read and write</strong>.',
            'Tryk <strong>Generate token</strong>, kopiér nøglen, sæt den ind herunder, og tryk <strong>Gem</strong>. Den bliver prøvet hos GitHub, før den gemmes.',
            'Skal den skiftes, så gør det samme igen, og slet den gamle nøgle på GitHub.'] }
];
const NOEGLE_HEMMELIG = ['GOOGLE_CLIENT_SECRET', 'MICROSOFT_CLIENT_SECRET', 'SMTP_PASS', 'SMS_API_KEY', 'DEPLOY_NOEGLE'];

// Deploy fra telefonen (backend/config/fjernDeploy.js). { niveau, titel, tekst } — niveau, når
// der skal gøres noget; så kommer det også med på overblikket. harNoegle: er en nøgle gemt?
function fjernDeployVisning(f, harNoegle) {
    if (!f || !harNoegle) return null;
    if (f.udloeber && f.dage < 0) return { niveau: 'kritisk', titel: 'Deploy: nøglen er udløbet', tekst: 'Lav en ny på GitHub, og sæt den ind under Login og mail.' };
    if (f.tilstand === 'afvist') return { niveau: 'kritisk', titel: 'Deploy: GitHub afviser nøglen', tekst: 'Lav en ny på GitHub, og sæt den ind under Login og mail.' };
    if (f.tilstand === 'ikke-sat-op') return { niveau: '', titel: 'Serveren lytter ikke endnu', tekst: 'Kør scripts/fjern-deploy-opsaet.sh på serveren én gang.' };
    if (f.tilstand === 'stille') return { niveau: 'advarsel', titel: 'Deploy: serveren lytter ikke', tekst: `Sidst set ${formatDate(f.set)}. Der kan ikke deployes fra telefonen.` };
    if (f.snart) return { niveau: 'advarsel', titel: `Deploy: nøglen udløber ${f.dage < 1 ? 'i dag' : f.dage === 1 ? 'i morgen' : `om ${f.dage} dage`}`, tekst: 'Lav en ny på GitHub, og sæt den ind under Login og mail.' };
    const udloeb = f.udloeber ? `Nøglen udløber ${formatDate(f.udloeber)}.` : f.ukendt ? 'Udløbsdatoen kendes ikke endnu.' : 'Nøglen udløber ikke.';
    if (f.tilstand === 'net') return { niveau: '', titel: 'GitHub svarer ikke lige nu', tekst: udloeb };
    if (f.tilstand === 'mangler') return { niveau: '', titel: 'Serveren henter nøglen', tekst: udloeb };
    return { niveau: '', titel: 'Serveren lytter', tekst: udloeb };
}

async function loadNoegler() {
    const holder = document.getElementById('noeglerKort');
    try {
        renderNoegler(await api.getSuperAdminNoegler());
        sideHentet.noegler = Date.now();
    } catch (err) {
        sideHentet.noegler = 0;
        holder.textContent = 'Fejl: ' + (err.message || 'kunne ikke hente opsætningen');
    }
}

function renderNoegler(s, besked) {
    const holder = document.getElementById('noeglerKort');
    holder.innerHTML = NOEGLE_KORT.map(k => {
        const g = s[k.gruppe];
        const env = g.kilde === 'env';
        const dato = g.opdateret ? ` · gemt ${escapeHtml(formatDate(g.opdateret))}` : '';
        const status = env ? '<strong>✓ Sat op i serverens .env</strong> <small>— ændres der, ikke her</small>'
            : g.ulaeselig ? '<strong>Den gemte nøgle kan ikke læses</strong> <small>(serverens JWT_SECRET er skiftet) — indtast den igen</small>'
            : g.kilde === 'admin' ? `<strong>✓ Sat op</strong> <small>${escapeHtml(k.sat)}${dato}</small>`
            : `<strong>Ikke sat op</strong> <small>— ${escapeHtml(k.ikke)}</small>`;
        const retur = s.retur[k.gruppe]
            ? `<span class="yt-kopi"><code>${escapeHtml(s.retur[k.gruppe])}</code> <button type="button" class="btn-secondary btn-sm" data-kopier="${escapeHtml(s.retur[k.gruppe])}">Kopiér</button></span>` : '';
        const felter = k.felter.map(([felt, navn, eksempel]) => {
            const hemmelig = NOEGLE_HEMMELIG.includes(felt);
            const f = g.felter[felt];
            const pladsholder = hemmelig && f.gemt ? 'Gemt — skriv kun for at skifte den' : eksempel;
            return `<div class="form-group"><label for="nk-${felt}">${escapeHtml(navn)}</label>
                <input type="${hemmelig ? 'password' : 'text'}" id="nk-${felt}" data-felt="${felt}" value="${hemmelig ? '' : escapeHtml(f.vaerdi || '')}"
                    placeholder="${escapeHtml(pladsholder)}" autocomplete="${hemmelig ? 'new-password' : 'off'}" spellcheck="false"></div>`;
        }).join('');
        const fd = k.gruppe === 'server' && fjernDeployVisning(s.fjernDeploy, g.kilde === 'admin');
        const lytter = fd ? `<div class="yt-status">${fd.niveau ? `<span class="sh-advarsel">${ikonAdvarsel()} <strong>${escapeHtml(fd.titel)}</strong></span>` : `<strong>${escapeHtml(fd.titel)}</strong>`} <small>${escapeHtml(fd.tekst)}</small></div>` : '';
        const test = k.gruppe === 'mail' ? `<div class="nk-test"${s.mailVirker ? '' : ' hidden'}>
                <div class="form-group"><label for="nkTestTil">Send en testmail til</label>
                <input type="email" id="nkTestTil" placeholder="din@mail.dk" autocomplete="email"></div>
                <button type="button" class="btn-secondary" data-testmail>Send en testmail</button></div>`
            : k.gruppe === 'sms' ? `<div class="nk-test"${s.smsVirker ? '' : ' hidden'}>
                <div class="form-group"><label for="nkTestSmsTil">Send en test-SMS til (koster én SMS)</label>
                <input type="tel" id="nkTestSmsTil" placeholder="20 11 22 33" autocomplete="tel"></div>
                <button type="button" class="btn-secondary" data-testsms>Send en test-SMS</button></div>` : '';
        return `<div class="card nk-kort" data-gruppe="${k.gruppe}">
            <div class="card-title">${escapeHtml(k.titel)}</div>
            <div class="yt-status">${status}</div>${lytter}
            <details class="yt-vejledning"${g.kilde ? '' : ' open'}><summary>Sådan gør du</summary><ol>${k.trin.map(t => `<li>${t.replace('{retur}', retur)}</li>`).join('')}</ol></details>
            <div class="create-form"${env ? ' hidden' : ''}>${felter}
                <div class="yt-knapper"><button type="button" class="btn-primary" data-gem>Gem</button>
                <button type="button" class="btn-danger" data-fjern${g.kilde === 'admin' || g.ulaeselig ? '' : ' hidden'}>Fjern</button></div></div>
            ${test}
            <div class="msg" style="display:none;"></div></div>`;
    }).join('');
    if (besked) showMsg(holder.querySelector(`[data-gruppe="${besked.gruppe}"] .msg`), besked.tekst, besked.type);
}

document.addEventListener('click', async (e) => {
    const kort = e.target.closest('.nk-kort');
    if (!kort) return;
    const gruppe = kort.dataset.gruppe;
    const msgEl = kort.querySelector('.msg');
    const knap = e.target.closest('button');
    if (!knap) return;
    if (knap.dataset.kopier) {
        try { await navigator.clipboard.writeText(knap.dataset.kopier); notify('Adressen er kopieret', 'success'); } catch { notify('Kunne ikke kopiere — markér adressen og kopiér den selv', 'error'); }
        return;
    }
    if ('gem' in knap.dataset) {
        const felter = {};
        for (const i of kort.querySelectorAll('input[data-felt]')) felter[i.dataset.felt] = i.value;
        knap.disabled = true;
        try {
            renderNoegler(await api.saveSuperAdminNoegler(gruppe, felter), { gruppe, tekst: 'Gemt — det virker med det samme.', type: 'success' });
        } catch (err) {
            showMsg(msgEl, err.message || 'Kunne ikke gemme', 'error');
            knap.disabled = false;
        }
    } else if ('fjern' in knap.dataset) {
        const navn = NOEGLE_KORT.find(k => k.gruppe === gruppe).titel;
        const ok = await confirmModal(`Fjern ${navn}?`, gruppe === 'mail'
            ? 'Serveren sender ingen mail, før opsætningen er skrevet ind igen.'
            : gruppe === 'sms' ? 'Serveren sender ingen SMS, før opsætningen er skrevet ind igen.'
            : gruppe === 'server' ? 'Der kan hverken deployes eller rulles tilbage fra telefonen, før en nøgle er sat ind igen.'
            : 'Ingen kan logge ind med den udbyder, før nøglerne er skrevet ind igen. Login med adgangskode virker stadig.', { danger: true, okText: 'Fjern' });
        if (!ok) return;
        try {
            renderNoegler(await api.removeSuperAdminNoegler(gruppe), { gruppe, tekst: 'Fjernet', type: 'success' });
        } catch (err) {
            showMsg(msgEl, err.message || 'Kunne ikke fjerne', 'error');
        }
    } else if ('testmail' in knap.dataset) {
        const til = document.getElementById('nkTestTil').value.trim();
        if (!til) return showMsg(msgEl, 'Skriv, hvem testmailen skal sendes til', 'error');
        knap.disabled = true;
        knap.textContent = 'Sender…';
        try {
            const svar = await api.sendSuperAdminTestmail(til);
            showMsg(msgEl, `${svar.antal === 2 ? 'To testmails, én fra hver afsender, er' : 'Testmailen er'} afleveret til udbyderen. Se efter i indbakken hos ${til}, også under spam.`, 'success');
        } catch (err) {
            showMsg(msgEl, err.message || 'Mailen blev ikke sendt', 'error');
        } finally {
            knap.disabled = false;
            knap.textContent = 'Send en testmail';
        }
    } else if ('testsms' in knap.dataset) {
        const til = document.getElementById('nkTestSmsTil').value.trim();
        if (!til) return showMsg(msgEl, 'Skriv, hvem test-SMS\'en skal sendes til', 'error');
        knap.disabled = true;
        knap.textContent = 'Sender…';
        try {
            await api.sendSuperAdminTestSms(til);
            showMsg(msgEl, `Test-SMS'en er afleveret til Brevo. Se efter på ${til}.`, 'success');
        } catch (err) {
            showMsg(msgEl, err.message || 'SMS\'en blev ikke sendt', 'error');
        } finally {
            knap.disabled = false;
            knap.textContent = 'Send en test-SMS';
        }
    }
});

async function kopierYoutubeAdresse() {
    const tekst = document.getElementById('ytTilbage').textContent;
    try {
        await navigator.clipboard.writeText(tekst);
        notify('Adressen er kopieret', 'success');
    } catch {
        notify('Kunne ikke kopiere — markér adressen og kopiér den selv', 'error');
    }
}

// Helpers
function showMsg(el, msg, type) {
    el.textContent = msg;
    el.className = 'msg msg-' + type;
    el.style.display = 'block';
}

// Temastylet bekræftelse (erstatter native confirm) — returnerer Promise<boolean>.
function confirmModal(title, text, opts = {}) {
    return new Promise(resolve => {
        const modal = document.getElementById('genericConfirmModal');
        document.getElementById('genericConfirmTitle').textContent = title;
        document.getElementById('genericConfirmText').textContent = text;
        const okBtn = document.getElementById('genericConfirmOk');
        const cancelBtn = document.getElementById('genericConfirmCancel');
        okBtn.className = (opts.danger ? 'btn-danger' : 'btn-primary');
        okBtn.textContent = opts.okText || 'OK';
        const cleanup = (result) => {
            modal.style.display = 'none';
            okBtn.onclick = null; cancelBtn.onclick = null;
            document.removeEventListener('keydown', onKey);
            resolve(result);
        };
        // OK har fokus, så Enter bekræfter af sig selv — men ikke, når Annuller har fokus
        const onKey = (e) => { if (e.key === 'Escape') cleanup(false); };
        okBtn.onclick = () => cleanup(true);
        cancelBtn.onclick = () => cleanup(false);
        document.addEventListener('keydown', onKey);
        modal.style.display = 'flex';
        okBtn.focus();
    });
}

// Temastylet besked (erstatter native alert). type: 'info' | 'success' | 'error'.
let _toastTimer = null;
function notify(text, type = 'info') {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    const palette = {
        info:    { bg: 'rgba(var(--color-info-rgb, 52,152,219), 0.96)',   fg: '#fff' },
        success: { bg: 'rgba(var(--color-win-rgb, 69,209,126), 0.96)',    fg: '#0d1117' },
        error:   { bg: 'rgba(var(--color-danger-rgb, 217,44,63), 0.96)',  fg: '#fff' }
    };
    const c = palette[type] || palette.info;
    el.style.background = c.bg;
    el.style.color = c.fg;
    el.style.display = 'block';
    if (_toastTimer) clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => { el.style.display = 'none'; }, type === 'error' ? 6000 : 3500);
}

function escapeHtml(str) {
    // ?? '' så null/undefined ikke renderer teksten 'null'/'undefined' (samme
    // som js/utils.js — bør på sigt konsolideres til den ene delte kopi).
    return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString('da-DK', { day: '2-digit', month: 'short', year: 'numeric' });
}

// "i dag kl. 14.32", "i går kl. 19.05", "12. okt. 2026 (for 4 dage siden)"
function sidstLoginTekst(dateStr) {
    if (!dateStr) return 'Aldrig';
    const d = new Date(dateStr);
    const kl = d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const dagStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const dage = Math.round((dagStart(new Date()) - dagStart(d)) / 86400000);
    if (dage <= 0) return `i dag kl. ${kl}`;
    if (dage === 1) return `i går kl. ${kl}`;
    return `${formatDate(dateStr)} (for ${dage} dage siden)`;
}

// Den automatiske ugentlige backup (mandag kl. 02.00): seneste, antal gemte og
// en fejl fremhævet. Deaktiverede klubber tages der ikke backup af.
function autoBackupLinje(club) {
    let tekst, fejl = false;
    if (club.last_auto_backup_error) {
        fejl = true;
        tekst = `Automatisk backup fejlede: ${escapeHtml(club.last_auto_backup_error)}`
            + (club.last_auto_backup_at ? ` (seneste gode: ${sidstLoginTekst(club.last_auto_backup_at)})` : '');
    } else if (club.last_auto_backup_at) {
        tekst = `Seneste automatiske backup: ${sidstLoginTekst(club.last_auto_backup_at)} · ${club.auto_backups || 0} gemt`;
    } else {
        tekst = club.is_active ? 'Automatisk backup: første tages mandag kl. 02.00' : 'Automatisk backup: ikke for deaktiverede klubber';
    }
    return `<span${fejl ? ' class="club-fejl"' : ''} title="Automatisk backup hver mandag kl. 02.00 — de 4 nyeste gemmes">
                ${Ikon(fejl ? 'advarsel' : 'database')} ${tekst}
            </span>`;
}

// "migrationen 040_ur_taelling.sql fejlede: …" — til klubkortet og opret-beskeden
function migrationsTekst(fejl) {
    const en = (f) => (f.fil ? `migrationen ${f.fil} fejlede: ${f.besked}` : f.besked);
    return fejl.length === 1 ? en(fejl[0]) : `${fejl.length} migrationer fejlede (${fejl.map(f => f.fil || 'databasen').join(', ')})`;
}

// En databaseændring, der ikke kunne køres for klubben ved seneste opstart: så
// mangler den kolonner eller tabeller, og de nye funktioner giver fejl for den
function migrationsLinje(club) {
    const fejl = club.migrationsfejl || [];
    if (!fejl.length) return '';
    return `<span class="club-fejl" title="${escapeHtml(fejl.map(f => `${f.fil || 'databasen'}: ${f.besked}`).join('\n'))}">
                ${Ikon('advarsel')} Databasen er ikke opdateret: ${escapeHtml(migrationsTekst(fejl))}
            </span>`;
}

// Skærm-hændelser det seneste døgn — klik viser klubbens hændelser
function skaermLinje(club) {
    const n = club.skaerm_haendelser_doegn || 0;
    if (!n) return '';
    return `<span title="TV-skærme/oversigter der har stået stille, mistet forbindelsen eller er startet forfra">
                ${Ikon('advarsel')} <button type="button" class="club-skaerm-link" data-klik="visSkaermLogForKlub('${escapeHtml(club.db_name)}')">${n} skærm-${n === 1 ? 'hændelse' : 'hændelser'} seneste døgn</button>
            </span>`;
}

// ==================== SKÆRM-HÆNDELSER (alle klubber) ====================

let skaermLogCache = [];

function skaermVarighed(sek) {
    if (sek < 90) return `${sek} s`;
    if (sek < 5400) return `${Math.round(sek / 60)} min`;
    return `${Math.round(sek / 3600)} t`;
}

// Samme tekster som klubbens hændelseslog under Adgangslinks (admin-script.js)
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

// Loguddrag fra TV-PC'ens rapporter (Vis log) — hentes, når der klikkes
const haendelseLogs = new Map();
const aabneLogs = new Set();

async function visHaendelseLog(id) {
    if (aabneLogs.has(id)) {
        aabneLogs.delete(id);
    } else {
        if (!haendelseLogs.has(id)) {
            try { haendelseLogs.set(id, await api.getScreenEventLog(id, true)); }
            catch (e) { haendelseLogs.set(id, `Loggen kunne ikke hentes: ${e.message}`); }
        }
        aabneLogs.add(id);
    }
    renderSkaermLog();
}

function haendelseLogHtml(h) {
    if (!h.har_log) return '';
    const aaben = aabneLogs.has(h.id);
    return ` <a href="#" data-klik="visHaendelseLog(${Number(h.id)});return false;" class="haendelse-log-link">${aaben ? 'Skjul log' : 'Vis log'}</a>`
        + (aaben ? `<pre class="haendelse-log">${escapeHtml(haendelseLogs.get(h.id) || '')}</pre>` : '');
}

async function loadSkaermLog() {
    const listEl = document.getElementById('skaermLogList');
    if (!listEl) return;
    const dage = document.getElementById('skaermLogDage').value;
    try {
        skaermLogCache = await api.getAllScreenEvents(dage);
        hentet.add('skaerm');
        renderSkaermLog();
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${escapeHtml(err.message)}</div>`;
    }
}

function visSkaermLogForKlub(dbName) {
    const valg = document.getElementById('skaermLogKlub');
    valg.dataset.valgt = dbName;
    document.getElementById('skaermLogType').dataset.valgt = '';
    document.getElementById('skaermLogDage').value = '1';
    hentSide('skaerme');
    gaaTil('skaerme');
}

// Slags-filteret samler hændelsestyperne i grupper; ukendte typer er "Andet"
const SKAERM_SLAGS = [
    { navn: 'frys', tekst: 'Frosset', typer: ['frys', 'browser-genstart'] },
    { navn: 'net', tekst: 'Netværk og WiFi', typer: ['net', 'net-wifi', 'net-server', 'net-ipv6', 'net-genstart', 'net-kort'] },
    { navn: 'genstart', tekst: 'Genstart, strøm og væk', typer: ['genstart', 'vaek', 'pc-brat', 'pc-panik', 'pc-knap', 'pc-genstart'] },
    { navn: 'opd', tekst: 'Opdatering', typer: ['opd-fejl', 'opd-tilbage'] }
];

function skaermSlags(h) {
    const s = SKAERM_SLAGS.find(g => g.typer.includes(h.type));
    return s ? s.navn : 'andet';
}

function renderSkaermLog() {
    const listEl = document.getElementById('skaermLogList');
    const valg = document.getElementById('skaermLogKlub');
    const slagsValg = document.getElementById('skaermLogType');
    const klubNavn = (h) => h.klub_navn || h.klub;

    // Klubvalget: alle klubber med hændelser i perioden
    const klubber = [...new Map(skaermLogCache.map(h => [h.klub, klubNavn(h)])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1], 'da'));
    const valgt = klubber.some(([k]) => k === valg.dataset.valgt) ? valg.dataset.valgt : '';
    valg.innerHTML = `<option value="">Alle klubber</option>`
        + klubber.map(([k, n]) => `<option value="${escapeHtml(k)}"${k === valgt ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('');

    // Slags-valget med antal for den valgte klub; kun slags der findes i perioden
    const iKlub = skaermLogCache.filter(h => !valgt || h.klub === valgt);
    const antal = {};
    iKlub.forEach(h => { const s = skaermSlags(h); antal[s] = (antal[s] || 0) + 1; });
    const slags = [...SKAERM_SLAGS, { navn: 'andet', tekst: 'Andet' }].filter(g => antal[g.navn]);
    const valgtSlags = slags.some(g => g.navn === slagsValg.dataset.valgt) ? slagsValg.dataset.valgt : '';
    slagsValg.innerHTML = `<option value="">Alle slags (${iKlub.length})</option>`
        + slags.map(g => `<option value="${g.navn}"${g.navn === valgtSlags ? ' selected' : ''}>${g.tekst} (${antal[g.navn]})</option>`).join('');

    const viste = iKlub.filter(h => !valgtSlags || skaermSlags(h) === valgtSlags);
    const periode = document.getElementById('skaermLogDage').selectedOptions[0];
    saetResume('skaerm', `${skaermLogCache.length} ${skaermLogCache.length === 1 ? 'hændelse' : 'hændelser'} · ${periode ? periode.textContent.toLowerCase() : ''}`
        + (viste.length < skaermLogCache.length ? ` · ${viste.length} vist` : ''));
    if (!viste.length) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen skærm-hændelser i perioden</div>';
        return;
    }
    const { viste: raekker, flere } = begraens('skaerm', viste);
    let sidsteDag = '';
    listEl.innerHTML = raekker.map(h => {
        const d = new Date(h.fra);
        const dag = d.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
        const overskrift = dag !== sidsteDag ? `<div class="skaerm-log-dag">${escapeHtml(dag)}</div>` : '';
        sidsteDag = dag;
        const hvor = h.side === 'oversigt' ? 'Oversigt' : `Bane ${h.bane || '?'}`;
        return `${overskrift}
            <div class="skaerm-log-raekke">
                <span class="tid">${d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}</span>
                <span class="klub">${escapeHtml(klubNavn(h))}</span>
                <span class="skaerm"><strong>${escapeHtml(h.navn || h.klient_id)}</strong> <small>${hvor}</small></span>
                <span class="hvad">${escapeHtml(skaermHaendelseTekst(h))}${haendelseLogHtml(h)}</span>
            </div>`;
    }).join('') + flere;
}

// Ingen login i en måned (eller aldrig): fremhæves, så inaktive klubber springer i øjnene
function sidstLoginGammel(dateStr) {
    return !dateStr || Date.now() - new Date(dateStr).getTime() > 30 * 86400000;
}

// ==================== KLUB-LOGOER ====================

let logoCache = [];
let missingLogoCache = [];
let slettedeUdenLogo = [];        // navne, super-admin har slettet fra listen
let visSlettedeUdenLogo = false;

// Logo-siden har to faner: navnene uden logo og selve biblioteket
function visLogoFane(navn) {
    document.getElementById('logoFaneUden').hidden = navn !== 'uden';
    document.getElementById('logoFaneBibliotek').hidden = navn !== 'bibliotek';
    document.querySelectorAll('[data-logofane]').forEach(k => k.setAttribute('aria-pressed', String(k.dataset.logofane === navn)));
}

async function loadLogos() {
    const listEl = document.getElementById('logoList');
    if (!listEl) return;
    if (!hentet.has('logoer')) listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        const logos = await api.getLogos();
        renderLogos(logos);
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${escapeHtml(err.message || 'kunne ikke hente logoer')}</div>`;
    }
}

function renderLogos(logos) {
    logoCache = logos || [];
    hentet.add('logoer');
    visLogos();
}

// Biblioteket filtreret efter søgefeltet, LISTE_TRIN ad gangen
function visLogos() {
    const listEl = document.getElementById('logoList');
    saetResume('logoer', logoCache.length ? `${logoCache.length} ${logoCache.length === 1 ? 'logo' : 'logoer'}` : '');
    if (logoCache.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen logoer endnu</div>';
        return;
    }
    const ord = soegeOrd('logoSoeg');
    const fundne = logoCache.filter(l => passer(ord, l.club_name, l.aliases));
    if (!fundne.length) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen logoer passer til søgningen</div>';
        return;
    }
    const { viste, flere } = begraens('logoer', fundne);
    listEl.innerHTML = (ord ? `<div class="sa-antal">${fundne.length} af ${logoCache.length}</div>` : '') + viste.map(l => `
        <div class="admin-item" id="logo-row-${l.id}" style="gap:12px;">
            <img src="${escapeHtml(l.url)}" alt="" loading="lazy" style="width:48px;height:48px;object-fit:contain;background:rgba(255,255,255,0.06);border-radius:6px;flex-shrink:0;">
            <div style="flex:1; min-width:0;">
                <div class="admin-name">${escapeHtml(l.club_name)}</div>
                ${l.aliases ? `<div class="admin-email">${escapeHtml(l.aliases)}</div>` : ''}
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <button class="btn-secondary btn-sm"
                    data-klik="showEditLogo(${l.id})">Rediger</button>
                <button class="btn-danger btn-sm"
                    data-klik="handleDeleteLogo(${l.id})">Slet</button>
            </div>
        </div>
    `).join('') + flere;
}

// ---- Klubber uden logo ----
async function loadMissingLogos() {
    const listEl = document.getElementById('missingLogoList');
    if (!listEl) return;
    if (!hentet.has('uden-logo')) listEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    try {
        const [names, logos] = await Promise.all([api.getKnownClubNames(), api.getLogos()]);
        logoCache = logos || [];
        const missing = (names || []).filter(c =>
            !(window.LogoMatch && LogoMatch.matchLogo(c.name, logoCache)));
        renderMissingLogos(missing);
    } catch (err) {
        listEl.innerHTML = `<div class="empty-state">Fejl: ${escapeHtml(err.message || 'kunne ikke hente klubber')}</div>`;
    }
}

function renderMissingLogos(list) {
    // Navnene sendes ikke gennem onclick-strengen (JS-injektion via ' og \) —
    // knapperne refererer i stedet et indeks i den cachede liste.
    missingLogoCache = list.filter(c => !c.skjult);
    slettedeUdenLogo = list.filter(c => c.skjult);
    hentet.add('uden-logo');
    visMissingLogos();
}

// Listen filtreret efter søgefeltet; indekset er stadig det i missingLogoCache
function visMissingLogos() {
    const listEl = document.getElementById('missingLogoList');
    const list = missingLogoCache;
    tegnSlettedeUdenLogo();
    saetResume('uden-logo', list.length ? `${list.length} ${list.length === 1 ? 'klub' : 'klubber'}` : 'Ingen');
    if (!list.length) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen klubber mangler et logo</div>';
        return;
    }
    const ord = soegeOrd('udenLogoSoeg');
    const fundne = list.map((c, i) => [c, i]).filter(([c]) => passer(ord, c.name));
    if (!fundne.length) {
        listEl.innerHTML = '<div class="empty-state" style="padding:12px;">Ingen klubber passer til søgningen</div>';
        return;
    }
    const opts = logoCache.map(l => `<option value="${l.id}">${escapeHtml(l.club_name)}</option>`).join('');
    const { viste, flere } = begraens('uden-logo', fundne);
    listEl.innerHTML = (ord ? `<div class="sa-antal">${fundne.length} af ${list.length}</div>` : '') + viste.map(([c, i]) => {
        const safe = escapeHtml(c.name);
        return `
        <div class="admin-item" style="gap:10px; flex-wrap:wrap;">
            <div style="flex:1; min-width:160px;">
                <div class="admin-name">${safe}</div>
                <div class="admin-email">${c.sources.join(', ')} · ${c.count}×</div>
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <button class="btn-primary btn-sm" data-klik="prefillUploadLogo(${i})">Upload logo</button>
                <select class="link-existing-sel" aria-label="Knyt ${safe} til et logo">
                    <option value="">Knyt til…</option>${opts}
                </select>
                <button class="btn-secondary btn-sm" data-klik="linkClubToLogo(${i}, this.previousElementSibling)">Knyt</button>
                <button class="btn-danger btn-sm" aria-label="Slet ${safe} fra listen" data-klik="sletUdenLogo(${i})">Slet</button>
            </div>
        </div>`;
    }).join('') + flere;
}

// De slettede navne under listen — foldet sammen, til de skal bruges
function tegnSlettedeUdenLogo() {
    const el = document.getElementById('slettedeUdenLogo');
    const n = slettedeUdenLogo.length;
    el.innerHTML = !n ? '' : `
        <div class="vis-flere"><button type="button" class="btn-secondary btn-sm" aria-expanded="${visSlettedeUdenLogo}"
            data-klik="skiftSlettedeUdenLogo()">${visSlettedeUdenLogo ? 'Skjul slettede' : `Vis slettede (${n})`}</button></div>
        ${visSlettedeUdenLogo ? `<div class="admin-list" style="margin-top:12px;">${slettedeUdenLogo.map((c, i) => `
        <div class="admin-item" style="gap:10px;">
            <div class="admin-name" style="flex:1; min-width:0;">${escapeHtml(c.name)}</div>
            <button class="btn-secondary btn-sm" aria-label="Fortryd sletning af ${escapeHtml(c.name)}" data-klik="fortrydUdenLogo(${i})">Fortryd</button>
        </div>`).join('')}</div>` : ''}`;
}

function skiftSlettedeUdenLogo() {
    visSlettedeUdenLogo = !visSlettedeUdenLogo;
    tegnSlettedeUdenLogo();
}

// Ingen bekræftelse: kun navnet på listen forsvinder, og det kan fortrydes
async function saetUdenLogoSkjult(entry, skjult) {
    if (!entry) return;
    try {
        await api.skjulKlubUdenLogo(entry.name, skjult);
        entry.skjult = skjult;
        renderMissingLogos([...missingLogoCache, ...slettedeUdenLogo].sort((a, b) => b.count - a.count));
        notify(skjult ? `${entry.name} er slettet fra listen` : `${entry.name} er på listen igen`, 'success');
    } catch (err) {
        notify(err.message || 'Kunne ikke gemme', 'error');
    }
}
function sletUdenLogo(index) { return saetUdenLogoSkjult(missingLogoCache[index], true); }
function fortrydUdenLogo(index) { return saetUdenLogoSkjult(slettedeUdenLogo[index], false); }

function prefillUploadLogo(index) {
    const entry = missingLogoCache[index];
    if (!entry) return;
    visLogoFane('bibliotek');
    const inp = document.getElementById('newLogoClubName');
    if (inp) { inp.value = entry.name; inp.focus(); inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

async function linkClubToLogo(index, selectEl) {
    const entry = missingLogoCache[index];
    if (!entry) return;
    const name = entry.name;
    const id = selectEl && selectEl.value ? parseInt(selectEl.value, 10) : 0;
    if (!id) { notify('Vælg et logo at knytte til', 'error'); return; }
    const logo = logoCache.find(l => l.id === id);
    if (!logo) return;
    const aliases = (logo.aliases || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!aliases.some(a => a.toLowerCase() === name.toLowerCase())) aliases.push(name);
    try {
        await api.updateLogo(id, logo.club_name, aliases.join(', '));
        await loadLogos();
        await loadMissingLogos();
    } catch (err) {
        notify('Kunne ikke knytte: ' + (err.message || 'ukendt fejl'), 'error');
    }
}
window.prefillUploadLogo = prefillUploadLogo;
window.linkClubToLogo = linkClubToLogo;
window.sletUdenLogo = sletUdenLogo;
window.fortrydUdenLogo = fortrydUdenLogo;
window.skiftSlettedeUdenLogo = skiftSlettedeUdenLogo;

async function downloadSeedBundle() {
    const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
    try {
        const res = await fetch('/api/super-admin/logos/seed-bundle', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) throw new Error(await res.text());
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'seed_logos_bundle.zip'; a.click();
        URL.revokeObjectURL(url);
    } catch (err) {
        notify('Seed-bundle fejlede: ' + err.message, 'error');
    }
}

// Skjult file-input til seed-bundle-import
const _importBundleInput = (() => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.zip,application/zip';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
        if (inp.files[0]) doImportSeedBundle(inp.files[0]);
        inp.value = '';
    });
    return inp;
})();

async function triggerImportSeedBundle() {
    if (!await confirmModal('Importer seed-bundle', 'Importer logoer fra seed-bundle?\n\nEksisterende klubber med samme navn FÅR overskrevet billede og aliasser.', { okText: 'Importer' })) return;
    _importBundleInput.click();
}

async function doImportSeedBundle(file) {
    const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
    const form = new FormData();
    form.append('bundle', file);
    try {
        const res = await fetch('/api/super-admin/logos/import-bundle', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: form
        });
        const data = await uploadSvar(res);
        if (!res.ok) throw new Error(data.error || res.statusText);
        notify(`✓ Import færdig: ${data.imported} nye, ${data.updated} opdateret, ${data.skipped} sprunget over, ${data.errors} fejl`, 'success');
        await loadLogos();
        await loadMissingLogos();
    } catch (err) {
        notify('Import fejlede: ' + (err.message || 'ukendt fejl'), 'error');
    }
}

async function handleUploadLogo() {
    const clubName = document.getElementById('newLogoClubName').value.trim();
    const aliases = document.getElementById('newLogoAliases').value.trim();
    const fileInput = document.getElementById('newLogoFile');
    const file = fileInput.files[0];
    const msgEl = document.getElementById('uploadLogoMsg');
    const btn = document.getElementById('uploadLogoBtn');

    if (!file) { showMsg(msgEl, 'Vælg en logo-fil', 'error'); return; }
    if (!clubName) { showMsg(msgEl, 'Klubnavn er påkrævet', 'error'); return; }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Uploader...';
    msgEl.style.display = 'none';
    try {
        await api.uploadLogo(file, clubName, aliases);
        showMsg(msgEl, '✓ Logo uploadet', 'success');
        document.getElementById('newLogoClubName').value = '';
        document.getElementById('newLogoAliases').value = '';
        fileInput.value = '';
        loadLogos();
    } catch (err) {
        showMsg(msgEl, err.message || 'Upload mislykkedes', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Upload logo';
    }
}

function showEditLogo(id) {
    const existing = document.getElementById('edit-logo-form');
    if (existing) existing.remove();
    const logo = logoCache.find(l => l.id === id);
    if (!logo) return;
    const row = document.getElementById(`logo-row-${id}`);
    const form = document.createElement('div');
    form.id = 'edit-logo-form';
    form.style.cssText = 'background:rgba(255,255,255,0.04);border-radius:8px;padding:12px 14px;margin-top:4px;';
    form.innerHTML = `
        <div class="form-group" style="margin-bottom:8px;">
            <label>Klubnavn</label>
            <input type="text" id="editLogoClubName" value="${escapeHtml(logo.club_name)}">
        </div>
        <div class="form-group" style="margin-bottom:8px;">
            <label>Aliasser (komma-separeret)</label>
            <input type="text" id="editLogoAliases" value="${escapeHtml(logo.aliases || '')}">
        </div>
        <div style="display:flex; gap:8px;">
            <button class="btn-primary btn-sm" data-klik="handleSaveLogo(${id})">Gem</button>
            <button class="btn-secondary btn-sm" data-klik="fjernElement('edit-logo-form')">Annuller</button>
        </div>
        <div id="editLogoMsg" class="msg" style="display:none;margin-top:8px;"></div>
    `;
    row.insertAdjacentElement('afterend', form);
}

async function handleSaveLogo(id) {
    const clubName = document.getElementById('editLogoClubName').value.trim();
    const aliases = document.getElementById('editLogoAliases').value.trim();
    const msgEl = document.getElementById('editLogoMsg');
    if (!clubName) { showMsg(msgEl, 'Klubnavn er påkrævet', 'error'); return; }
    try {
        await api.updateLogo(id, clubName, aliases);
        document.getElementById('edit-logo-form').remove();
        loadLogos();
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme', 'error');
    }
}

async function handleDeleteLogo(id) {
    if (!await confirmModal('Slet logo', 'Slet dette logo permanent?', { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteLogo(id);
        loadLogos();
    } catch (err) {
        notify(err.message || 'Sletning mislykkedes', 'error');
    }
}

// ==================== SERVERENS HELBRED ====================
// Hetzners målinger af prod-serveren (kun med en læse-nøgle) og det, serveren
// selv kan se: ledig diskplads, hukommelse og belastning.

const HELBRED_GRAF_H = 170;
let helbredData = null;
let helbredHenter = false;
let helbredFliser = [];   // flisernes titel, tekst og niveau — overblikket samler advarslerne

const shTal = (n, dec = 0) => Number(n).toLocaleString('da-DK', { maximumFractionDigits: dec });

function shBytes(b, dec = 1) {
    if (b == null || !Number.isFinite(b)) return '–';
    const enheder = ['B', 'kB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (Math.abs(b) >= 1000 && i < enheder.length - 1) { b /= 1000; i++; }
    return `${shTal(b, i === 0 ? 0 : dec)} ${enheder[i]}`;
}

function shVarighed(sek) {
    const d = Math.floor(sek / 86400);
    const t = Math.floor((sek % 86400) / 3600);
    if (d >= 1) return `${d} ${d === 1 ? 'dag' : 'dage'}${t ? ` og ${t} t` : ''}`;
    const m = Math.floor((sek % 3600) / 60);
    return t ? `${t} t og ${m} min` : `${m} min`;
}

async function loadHelbred() {
    if (helbredHenter) return;
    helbredHenter = true;
    const periode = document.getElementById('helbredPeriode').value;
    try {
        renderHelbred(await api.getServerHelbred(periode));
        sideHentet.server = Date.now();
        overblik.fejl.server = '';
        renderOverblik();
    } catch (err) {
        overblik.fejl.server = err.message || 'ukendt fejl';
        sideHentet.server = sideHentet.overblik = 0;
        renderOverblik();
        document.getElementById('helbredStatus').textContent = 'Fejl: ' + (err.message || 'kunne ikke hente serverens tal');
    } finally {
        helbredHenter = false;
    }
}

// "kl. 14.32" i dag, ellers "21. dec. kl. 14.32"
function shMaalt(ms) {
    const t = new Date(ms);
    const kl = `kl. ${t.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`;
    return t.toDateString() === new Date().toDateString() ? kl
        : `${t.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })} ${kl}`;
}

function renderHelbred(d) {
    helbredData = d;
    renderHelbredNoegle(d);
    renderHelbredFliser(d);

    const status = document.getElementById('helbredStatus');
    if (!d.opsat) {
        status.innerHTML = '<small>Viser kun serverens egne tal. Sæt en Hetzner-nøgle op herunder for CPU, disk og netværk over tid og månedens trafik.</small>';
    } else if (d.vaelg) {
        status.innerHTML = '<small>Vælg prod-serveren under Hetzner-nøglen herunder.</small>';
    } else if (d.fejl && d.maalt) {
        status.innerHTML = `<span class="sh-advarsel">${ikonAdvarsel()} <strong>Målt ${escapeHtml(shMaalt(d.maalt))}</strong> — Hetzner svarer ikke lige nu.</span> <small>${escapeHtml(d.fejl)}</small>`;
    } else if (d.fejl) {
        status.innerHTML = `<span class="sh-advarsel">${ikonAdvarsel()} Hetzner: ${escapeHtml(d.fejl)}</span>`;
    } else {
        status.innerHTML = '';
    }
    renderHelbredFirewall(d.firewall);
    loadCsp();
    renderHelbredGrafer();
    renderHelbredTabel();
    renderHelbredDisk(d.lokal && d.lokal.diskforbrug);
    renderHelbredOpdatering(d.lokal && d.lokal.serveropdatering);

    const disk = d.lokal && d.lokal.disk;
    const dele = [];
    if (disk && disk.total) dele.push(`${shTal(disk.ledig / disk.total * 100)} % fri disk`);
    const cpu = d.hetzner && d.hetzner.serier.cpu;
    if (cpu && cpu.length) dele.push(`CPU ${shTal(gennemsnit(cpu))} % i snit`);
    saetResume('helbred', dele.join(' · '));
}

// Firewallen foran serveren mod Cloudflares net (backend/config/cloudflareFirewall.js).
// { niveau: 'advarsel' | '', titel, tekst } — null, når der ikke er noget at vise.
// Kun det, der skal handles på, får et niveau (og kommer med på overblikket):
// et tjek, der ikke kunne gennemføres, er ikke en advarsel.
function firewallVisning(f) {
    if (!f) return null;
    if (f.fejl) return { niveau: '', titel: 'Firewall: kunne ikke tjekkes', tekst: f.fejl };
    if (f.tilstand === 'ingen') {
        return { niveau: 'advarsel', titel: 'Firewall: ingen Hetzner-firewall på serveren', tekst: 'Serveren kan nås uden om Cloudflare. Sæt en firewall på serveren i Hetzner Console, der kun åbner port 443 for Cloudflares net.' };
    }
    if (f.tilstand === 'lukket') {
        return { niveau: 'advarsel', titel: 'Firewall: port 443 er ikke åben', tekst: 'Cloudflare kan ikke nå serveren på port 443. Tjek reglerne i Hetzner Console → Firewalls.' };
    }
    const dele = [];
    if (f.manglerAntal) {
        const flere = f.manglerAntal > f.mangler.length ? ` og ${f.manglerAntal - f.mangler.length} til` : '';
        dele.push(`Port 443 mangler ${f.manglerAntal} af Cloudflares ${f.cfAntal} net: ${f.mangler.join(', ')}${flere}. Besøgende, der kommer gennem dem, får fejl 522.`);
    }
    if ((f.aabne || []).length) {
        dele.push(`Port ${f.aabne.join(' og ')} er åben for alle, så serveren kan nås uden om Cloudflare.`);
    }
    if (dele.length) {
        return { niveau: 'advarsel', titel: f.manglerAntal ? 'Firewall: Cloudflares net er ændret' : 'Firewall: serveren kan nås uden om Cloudflare',
            tekst: dele.join(' ') + ' Ret reglen i Hetzner Console → Firewalls.' };
    }
    const andre = (f.andre || []).map(a => `port ${a.port}: ${a.net.join(', ')}${a.antal > a.net.length ? ' m.fl.' : ''}`);
    return { niveau: '', titel: `Firewall: port 443 er åben for alle Cloudflares ${f.cfAntal} net`,
        tekst: andre.length ? `Også åbent for net uden for Cloudflare — ${andre.join('; ')}.` : 'Ingen webporte er åbne for andre.' };
}

// Værnet mod fremmed kode (CSP) kører i prøvetilstand: her står, hvad browserne ville
// have stoppet. Er listen tom efter nogle dage med spil, kan det slås rigtigt til.
async function loadCsp() {
    const el = document.getElementById('helbredCspIndhold'), resume = document.getElementById('helbredCspResume');
    let liste;
    try { liste = await api.getCspMeldinger(); } catch (err) {
        resume.textContent = 'Værn mod fremmed kode — kunne ikke hentes';
        el.textContent = err.message || 'Ukendt fejl';
        return;
    }
    resume.textContent = `Værn mod fremmed kode — prøvetilstand, ${liste.length === 1 ? '1 melding' : `${liste.length || 'ingen'} meldinger`}`;
    const tekst = '<p>Browserne melder, hvad værnet ville stoppe. Intet bliver stoppet endnu.</p>';
    if (!liste.length) { el.innerHTML = tekst + '<p>Ingen meldinger. Er her stadig tomt efter en dag med turnering eller holdkampe, kan værnet slås til.</p>'; return; }
    el.innerHTML = `${tekst}<div style="overflow-x:auto"><table class="sh-tabel"><thead><tr><th>Side</th><th>Slags</th><th>Hvad</th><th>Antal</th><th>Senest</th></tr></thead><tbody>${liste.map(m => `
        <tr><td>${escapeHtml(m.side)}</td><td>${escapeHtml(m.direktiv)}</td><td>${escapeHtml(m.kilde)}${m.proeve ? `<br><code>${escapeHtml(m.proeve)}</code>` : m.kilde === 'inline' ? '<br><small>Browseren sendte ikke koden med. Kan være Cloudflares bot-tjek.</small>' : ''}</td><td>${Number(m.antal)}</td><td>${escapeHtml(formatDate(m.senest))}</td></tr>`).join('')}</tbody></table></div>
        <button type="button" class="btn-secondary btn-sm" data-klik="rydCsp()">Ryd listen</button>`;
}
async function rydCsp() {
    try { await api.rydCspMeldinger(); } catch (err) { console.error('CSP-listen blev ikke ryddet:', err); }
    loadCsp();
}

function renderHelbredFirewall(f) {
    const el = document.getElementById('helbredFirewall');
    const v = firewallVisning(f);
    if (!v) { el.innerHTML = ''; return; }
    const tid = f.tjekket ? ` <small>· tjekket ${escapeHtml(new Date(f.tjekket).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }))}</small>` : '';
    el.innerHTML = v.niveau
        ? `<span class="sh-advarsel">${ikonAdvarsel()} <strong>${escapeHtml(v.titel)}</strong> — ${escapeHtml(v.tekst)}</span>${tid}`
        : `${f.fejl ? '' : '✓ '}${escapeHtml(v.titel)}. <small>${escapeHtml(v.tekst)}</small>${tid}`;
}

function ikonAdvarsel() {
    return '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-0.125em" aria-hidden="true"><path d="M12 3 2 21h20zM12 10v5M12 18h.01"/></svg>';
}

function renderHelbredNoegle(d) {
    const el = document.getElementById('helbredNoegleStatus');
    if (d.kilde === 'env') {
        el.innerHTML = '<strong>✓ Sat i serverens .env</strong> <small>(HETZNER_API_TOKEN) — ændres der, ikke her</small>';
    } else if (d.kilde === 'admin') {
        const dato = d.opdateret ? ` · gemt ${escapeHtml(formatDate(d.opdateret))}` : '';
        el.innerHTML = `<strong>✓ Sat op</strong><small>${dato}</small><br><small>Gem en ny nøgle herunder for at skifte den.</small>`;
    } else if (d.ulaeselig) {
        el.innerHTML = '<strong>Den gemte nøgle kan ikke læses</strong> <small>(serverens JWT_SECRET er skiftet) — indtast den igen</small>';
    } else {
        el.innerHTML = '<strong>Ikke sat op</strong>';
    }
    document.getElementById('helbredFelter').style.display = d.kilde === 'env' ? 'none' : '';
    document.getElementById('helbredFjernBtn').style.display = d.kilde === 'admin' ? '' : 'none';
    if (!d.opsat || d.vaelg) document.getElementById('helbredOpsaet').open = true;

    const vaelg = document.getElementById('helbredVaelg');
    vaelg.style.display = d.vaelg ? '' : 'none';
    if (d.vaelg) {
        document.getElementById('helbredServer').innerHTML = d.vaelg
            .map(s => `<option value="${Number(s.id)}">${escapeHtml(s.navn)}</option>`).join('');
    }
}

// Én flise: titel, stort tal, lille tekst og evt. en bjælke (0–1) med niveau
// ('advarsel' / 'kritisk' — altid med ikon og tekst, ikke kun farve)
function shFlise(titel, tal, info, andel, niveau, niveauTekst) {
    helbredFliser.push({ titel, info, niveau, niveauTekst });
    const bar = andel == null ? '' : `<div class="sh-bar" role="presentation"><div class="sh-bar-fyld${niveau ? ` sh-bar--${niveau}` : ''}" style="width:${Math.max(0, Math.min(100, andel * 100)).toFixed(1)}%"></div></div>`;
    const maerke = niveau ? `<div class="sh-maerke sh-maerke--${niveau}">${ikonAdvarsel()} ${niveauTekst}</div>` : '';
    return `<div class="sh-flise"><div class="sh-flise-titel">${titel}</div><div class="sh-flise-tal">${tal}</div>${bar}<div class="sh-flise-info">${info}</div>${maerke}</div>`;
}

function renderHelbredFliser(d) {
    helbredFliser = [];
    const l = d.lokal || {};
    const s = d.hetzner && d.hetzner.server;
    const fliser = [];

    if (d.drift) {
        const t = d.drift.tjenester;
        const nede = t.filter(x => !x.ok);
        fliser.push(shFlise('Tjenester', `${t.length - nede.length} af ${t.length} svarer`,
            escapeHtml(t.map(x => x.navn).join(', ')), null, nede.length ? 'kritisk' : '',
            escapeHtml(`${nede.map(x => x.navn).join(' og ')} svarer ikke`)));
    }
    if (l.disk && l.disk.total) {
        const fri = l.disk.ledig / l.disk.total;
        const niveau = fri < 0.05 ? 'kritisk' : fri < 0.15 ? 'advarsel' : '';
        fliser.push(shFlise('Ledig diskplads', `${shBytes(l.disk.ledig)} fri`,
            `af ${shBytes(l.disk.total)} (${shTal(fri * 100)} % fri)`, 1 - fri, niveau,
            niveau === 'kritisk' ? 'Disken er næsten fuld' : 'Lidt plads tilbage'));
    }
    if (l.hukommelse && l.hukommelse.total) {
        const brugt = l.hukommelse.total - l.hukommelse.tilgaengelig;
        fliser.push(shFlise('Hukommelse i brug', shBytes(brugt),
            `af ${shBytes(l.hukommelse.total)} (${shTal(brugt / l.hukommelse.total * 100)} %)`, brugt / l.hukommelse.total));
    }
    if (l.belastning) {
        const [b1, , b15] = l.belastning;
        fliser.push(shFlise('Belastning', shTal(b1, 2),
            `seneste minut · ${shTal(b15, 2)} over 15 min<br>${l.kerner} ${l.kerner === 1 ? 'kerne' : 'kerner'} — ${shTal(l.kerner)} betyder fuldt optaget`));
    }
    if (s && s.trafik && s.trafik.inkluderet) {
        const t = s.trafik;
        const andel = t.ud / t.inkluderet;
        const niveau = andel > 0.9 ? 'kritisk' : andel > 0.75 ? 'advarsel' : '';
        fliser.push(shFlise('Trafik ud denne måned', shBytes(t.ud),
            `af ${shBytes(t.inkluderet, 0)} inkluderet · ind: ${shBytes(t.ind)}`, andel, niveau,
            niveau === 'kritisk' ? 'Tæt på grænsen — mere koster ekstra' : 'Over 75 % af det inkluderede'));
    }
    // Den fulde backup (alle databaser + billeder, hver nat): den eneste kopi af
    // bl.a. master-databasen og klub-admins — så den skal kunne ses, når den fejler
    const fb = l.fuldBackup;
    if (fb && fb.opsat) {
        const alderSek = fb.senesteGode ? Math.max(0, (Date.now() - new Date(fb.senesteGode).getTime()) / 1000) : null;
        const info = [];
        if (fb.senesteGode) info.push(`${escapeHtml(formatDate(fb.senesteGode))} · ${shBytes(fb.senesteGodeBytes)}`);
        info.push(`${shTal(fb.antal)} gemt (${shTal(fb.beholdDage)} dage) · alle databaser og billeder`);
        if (!fb.ok && fb.fejl) info.push(`Seneste kørsel (${escapeHtml(formatDate(fb.tid))}): ${escapeHtml(fb.fejl)}`);
        if (fb.proeve) {
            info.push(fb.proeve.ok
                ? `Prøvet gendannet ${escapeHtml(formatDate(fb.proeve.tid))}: ${shTal(fb.proeve.databaser)} databaser, ${shTal(fb.proeve.tabeller)} tabeller`
                : `Prøven ${escapeHtml(formatDate(fb.proeve.tid))} mislykkedes: ${escapeHtml(fb.proeve.fejl)}`);
        }
        fliser.push(shFlise('Fuld backup', alderSek === null ? 'Ingen' : `${shVarighed(alderSek)} siden`,
            info.join('<br>'), null, fb.niveau || '', escapeHtml(fb.besked || '')));
    } else if (fb) {
        fliser.push(shFlise('Fuld backup', 'Ukendt',
            'Ingen status fra backup-tjenesten endnu — den skriver efter sin næste kørsel (kræver den nye docker-compose)'));
    }
    // Databasens forbindelser (nr. 55): åbne i alt mod MySQL's loft, og puljerne
    const db = l.database;
    if (db && db.maks) {
        fliser.push(shFlise('Databaseforbindelser', `${shTal(db.aabne)} åbne`,
            `af højst ${shTal(db.maks)} (${shTal(db.andel * 100)} %)<br>${shTal(db.klubPuljer)} ${db.klubPuljer === 1 ? 'klubpulje' : 'klubpuljer'} (op til ${shTal(db.puljeStoerrelse)} hver) + master og football`,
            db.andel, db.niveau || '', escapeHtml(db.besked || '')));
    }
    // Backend-processen: hvornår den startede, om opstarten lykkedes første gang,
    // og databaser, hvor en migration fejlede (så mangler de kolonner/tabeller)
    const be = l.backend;
    if (be) {
        const m = be.migrationer || { medFejl: 0, databaser: [], antal: 0 };
        const info = [`startet ${escapeHtml(formatDate(be.startet))}`];
        // Den deployede version (nr. 54, 110): commit og tidspunkt for seneste
        // deploy (deploy.sh). Backenden kan være startet før — den genstartes kun,
        // når dens image er ændret
        const v = l.version;
        if (v) info.push(`version ${escapeHtml(v.sha)}${v.deployet ? ` · deployet ${escapeHtml(formatDate(v.deployet))}` : ''}`);
        if (be.klarEfterSek !== null) info.push(`klar efter ${shTal(be.klarEfterSek)} s${be.forsoeg > 1 ? ` (${be.forsoeg} forsøg — databasen var længe om at svare)` : ''}`);
        if (!be.klar) info.push(`Opstarten er ikke færdig (${be.forsoeg} forsøg)${be.fejl ? `: ${escapeHtml(be.fejl)}` : ''} — ingen baggrundsjob kører endnu`);
        if (m.medFejl) {
            info.push(...m.databaser.map(d => `${escapeHtml(d.db)}: ${escapeHtml(migrationsTekst(d.fejl))}`));
        } else if (be.klar) {
            info.push(`migrationer kørt uden fejl for ${shTal(m.antal)} ${m.antal === 1 ? 'database' : 'databaser'}`);
        }
        const niveau = !be.klar ? 'kritisk' : m.medFejl ? 'kritisk' : '';
        fliser.push(shFlise('Backend', `kørt i ${shVarighed(be.koertSek)}`, info.join('<br>'), null, niveau,
            !be.klar ? 'Opstarten er ikke færdig' : `${m.medFejl} ${m.medFejl === 1 ? 'database' : 'databaser'} med migrationsfejl`));
    }
    // Krypteringsnøglen (nr. 21c): kan de gemte hemmeligheder læses med den
    // nuværende JWT_SECRET? Kun vist, når der er noget at sige.
    const nk = l.noegler;
    if (nk && nk.tjekket && (nk.ulaeselige.length || nk.fejl.length)) {
        const info = nk.ulaeselige.map(h => escapeHtml(h));
        if (nk.ulaeselige.length) {
            info.push('JWT_SECRET i .env er sandsynligvis skiftet. Læg den gamle .env på plads og genstart, eller indtast/forbind dem igen.');
        }
        info.push(...nk.fejl.map(f => `Kunne ikke tjekkes: ${escapeHtml(f)}`));
        fliser.push(shFlise('Krypteringsnøgle',
            nk.ulaeselige.length ? `${shTal(nk.ulaeselige.length)} ulæselig${nk.ulaeselige.length === 1 ? '' : 'e'}` : 'Ikke tjekket helt',
            info.join('<br>'), null, nk.ulaeselige.length ? 'kritisk' : 'advarsel',
            nk.ulaeselige.length ? 'Gemte hemmeligheder kan ikke læses' : 'Kontrollen kunne ikke læse alt'));
    }
    if (s || l.oppetidSek) {
        const navn = s ? `${escapeHtml(s.navn)} <small>${escapeHtml(s.type)}</small>` : 'Serveren';
        const info = [];
        if (s) info.push(`${s.kerner} kerner · ${shTal(s.hukommelseGb)} GB RAM · ${shTal(s.diskGb)} GB disk${s.by ? ` · ${escapeHtml(s.by)}` : ''}`);
        if (l.oppetidSek) info.push(`kørt i ${shVarighed(l.oppetidSek)} siden sidste genstart`);
        if (s && s.status && s.status !== 'running') info.push(`status hos Hetzner: ${escapeHtml(s.status)}`);
        fliser.push(shFlise('Server', navn, info.join('<br>')));
    }
    document.getElementById('helbredFliser').innerHTML = fliser.join('');
}

function gennemsnit(punkter) {
    return punkter.length ? punkter.reduce((sum, p) => sum + p[1], 0) / punkter.length : 0;
}

// Pænt loft for y-aksen: 1, 2, 5 eller 10 gange en tierpotens (så midten også er pæn)
function shPaentLoft(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const f of [1, 2, 5, 10]) if (v <= f * p) return f * p;
    return 10 * p;
}

// Tidsaksens mærker på hele klokkeslæt/dage (dansk tid), højst `maks` styk
const SH_TRIN_MS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map(m => m * 60000);
function shTidsMaerker(t0, t1, maks) {
    const trin = SH_TRIN_MS.find(s => (t1 - t0) / s <= maks) || SH_TRIN_MS[SH_TRIN_MS.length - 1];
    // Forskydningen til dansk tid, så mærkerne lander på hele timer og midnat
    const forskyd = -new Date(t0).getTimezoneOffset() * 60000;
    const maerker = [];
    for (let t = Math.ceil((t0 + forskyd) / trin) * trin - forskyd; t <= t1; t += trin) maerker.push(t);
    return maerker;
}

function shTidsTekst(ms, periode, lang) {
    const d = new Date(ms);
    const kl = d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const dag = `${d.getDate()}/${d.getMonth() + 1}`;
    const ugedag = d.toLocaleDateString('da-DK', { weekday: 'short' });
    if (lang) return `${ugedag} ${dag} kl. ${kl}`;
    if (periode === '1t' || periode === '24t') return kl;
    if (periode === '7d') return `${ugedag} ${dag}`;
    return dag;
}

const SH_GRAFER = [
    { titel: 'CPU', fmt: v => `${shTal(v, v < 10 ? 1 : 0)} %`, minLoft: 10, maksLoft: 100,
        serier: [{ noegle: 'cpu', navn: 'CPU', nr: 1 }] },
    { titel: 'Netværk', fmt: v => `${shBytes(v)}/s`,
        serier: [{ noegle: 'netInd', navn: 'Ind', nr: 1 }, { noegle: 'netUd', navn: 'Ud', nr: 2 }] },
    { titel: 'Disk', fmt: v => `${shBytes(v)}/s`,
        serier: [{ noegle: 'diskLaes', navn: 'Læst', nr: 1 }, { noegle: 'diskSkriv', navn: 'Skrevet', nr: 2 }] }
];

function renderHelbredGrafer() {
    const boks = document.getElementById('helbredGrafer');
    const h = helbredData && helbredData.hetzner;
    boks.closest('.card').hidden = !h;
    if (!h) { boks.innerHTML = ''; return; }
    const bredde = boks.clientWidth;
    if (!bredde) return;   // en anden side er fremme — tegnes, når denne åbnes
    boks.innerHTML = '';
    SH_GRAFER.forEach(g => {
        const serier = g.serier.map(s => ({ ...s, punkter: h.serier[s.noegle] || [] }));
        boks.appendChild(shGraf(g, serier, bredde, helbredData.periode));
    });
}

// Linjegraf med fælles tidsakse, krydsstreg og værdier ved musen/fingeren
function shGraf(g, serier, W, periode) {
    const wrap = document.createElement('div');
    wrap.className = 'sh-graf';
    const flere = serier.length > 1;
    const seneste = s => s.punkter.length ? g.fmt(s.punkter[s.punkter.length - 1][1]) : '–';
    wrap.innerHTML = `<div class="sh-graf-top"><span class="sh-graf-titel">${g.titel}</span><span class="sh-legende">`
        + (flere
            ? serier.map(s => `<span><i class="sh-prik sh-prik--${s.nr}"></i>${s.navn} <small>nu ${seneste(s)}</small></span>`).join('')
            : `<span><small>nu ${seneste(serier[0])}</small></span>`)
        + '</span></div>';

    const alle = serier.flatMap(s => s.punkter);
    if (!alle.length) {
        wrap.insertAdjacentHTML('beforeend', '<div class="sh-tom">Ingen målinger i perioden</div>');
        return wrap;
    }
    const H = HELBRED_GRAF_H, V = 64, Hm = 8, T = 8, B = 22;
    let t0 = Infinity, t1 = -Infinity, vMaks = g.minLoft || 0;
    for (const [t, v] of alle) { t0 = Math.min(t0, t); t1 = Math.max(t1, t); vMaks = Math.max(vMaks, v); }
    const loft = Math.min(g.maksLoft || Infinity, shPaentLoft(vMaks));
    const x = t => V + (t1 > t0 ? (t - t0) / (t1 - t0) : 0.5) * (W - V - Hm);
    const y = v => T + (1 - v / loft) * (H - T - B);

    let indhold = '';
    for (const andel of [0, 0.5, 1]) {
        const yy = y(loft * andel);
        indhold += `<line class="sh-gitter${andel === 0 ? ' sh-gitter--bund' : ''}" x1="${V}" x2="${W - Hm}" y1="${yy}" y2="${yy}"/>`
            + `<text class="sh-akse" x="${V - 8}" y="${yy + 4}" text-anchor="end">${escapeHtml(g.fmt(loft * andel))}</text>`;
    }
    const maerker = shTidsMaerker(t0, t1, Math.max(2, Math.min(6, Math.floor((W - V) / 90))));
    for (const t of maerker) {
        const xx = x(t);
        const anker = xx < V + 24 ? 'start' : xx > W - Hm - 24 ? 'end' : 'middle';
        indhold += `<line class="sh-gitter" x1="${xx}" x2="${xx}" y1="${H - B}" y2="${H - B + 4}"/>`
            + `<text class="sh-akse" x="${xx}" y="${H - 5}" text-anchor="${anker}">${escapeHtml(shTidsTekst(t, periode))}</text>`;
    }
    for (const s of serier) {
        if (!s.punkter.length) continue;
        const d = s.punkter.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
        indhold += `<path class="sh-linje sh-linje--${s.nr}" d="${d}"/>`;
    }
    indhold += `<line class="sh-kryds" y1="${T}" y2="${H - B}" style="display:none"/>`
        + serier.map(s => `<circle class="sh-punkt sh-punkt--${s.nr}" r="4" style="display:none"/>`).join('')
        + `<rect class="sh-flade" x="${V}" y="0" width="${W - V - Hm}" height="${H}"/>`;
    const etiket = `${g.titel}: ${serier.map(s => `${s.navn} nu ${seneste(s)}`).join(', ')}`;
    wrap.insertAdjacentHTML('beforeend', `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(etiket)}">${indhold}</svg>`);
    const svg = wrap.querySelector('svg');

    const tip = document.createElement('div');
    tip.className = 'sh-tip';
    tip.style.display = 'none';
    wrap.appendChild(tip);

    const kryds = svg.querySelector('.sh-kryds');
    const prikker = [...svg.querySelectorAll('.sh-punkt')];
    const naermeste = (pkt, t) => {
        let bedst = null;
        for (const p of pkt) if (!bedst || Math.abs(p[0] - t) < Math.abs(bedst[0] - t)) bedst = p;
        return bedst;
    };
    const vis = (e) => {
        const r = svg.getBoundingClientRect();
        const px = Math.max(V, Math.min(W - Hm, e.clientX - r.left));
        const ref = naermeste(alle, t0 + (px - V) / (W - V - Hm) * (t1 - t0));
        const xx = x(ref[0]);
        kryds.setAttribute('x1', xx);
        kryds.setAttribute('x2', xx);
        kryds.style.display = '';
        const linjer = serier.map((s, i) => {
            const p = naermeste(s.punkter, ref[0]);
            if (!p) { prikker[i].style.display = 'none'; return ''; }
            prikker[i].setAttribute('cx', x(p[0]));
            prikker[i].setAttribute('cy', y(p[1]));
            prikker[i].style.display = '';
            return `<div>${flere ? `<i class="sh-prik sh-prik--${s.nr}"></i>${s.navn}: ` : ''}<strong>${escapeHtml(g.fmt(p[1]))}</strong></div>`;
        }).join('');
        tip.innerHTML = `<div class="sh-tip-tid">${escapeHtml(shTidsTekst(ref[0], periode, true))}</div>${linjer}`;
        tip.style.display = '';
        const tw = tip.offsetWidth;
        tip.style.left = `${Math.max(0, Math.min(W - tw, xx + (xx > W / 2 ? -tw - 12 : 12)))}px`;
    };
    const skjul = () => {
        kryds.style.display = 'none';
        prikker.forEach(p => { p.style.display = 'none'; });
        tip.style.display = 'none';
    };
    const flade = svg.querySelector('.sh-flade');
    flade.addEventListener('pointermove', vis);
    flade.addEventListener('pointerdown', vis);
    flade.addEventListener('pointerleave', skjul);
    return wrap;
}

function renderHelbredTabel() {
    const boks = document.getElementById('helbredTabel');
    const h = helbredData && helbredData.hetzner;
    boks.style.display = h ? '' : 'none';
    if (!h) return;
    const raekker = SH_GRAFER.flatMap(g => g.serier.map(s => {
        const p = h.serier[s.noegle] || [];
        const maks = p.reduce((m, q) => Math.max(m, q[1]), 0);
        const navn = g.serier.length > 1 ? `${g.titel} — ${s.navn.toLowerCase()}` : g.titel;
        const tal = (f) => p.length ? escapeHtml(f()) : '–';
        return `<tr><td>${navn}</td><td>${tal(() => g.fmt(p[p.length - 1][1]))}</td><td>${tal(() => g.fmt(gennemsnit(p)))}</td><td>${tal(() => g.fmt(maks))}</td></tr>`;
    }));
    document.getElementById('helbredTabelIndhold').innerHTML =
        `<table class="sh-tabel"><thead><tr><th>Måling</th><th>Seneste</th><th>Gennemsnit</th><th>Højeste</th></tr></thead><tbody>${raekker.join('')}</tbody></table>`;
}

// Hvad fylder disken? deploy.sh måler det efter hvert deploy (scripts/diskforbrug.sh)
// — kun tal; navne og forklaringer står her. null = målingen fejlede.
function diskPoster(df) {
    const dk = df.docker || {}, my = df.mysql || {}, bu = df.backup || {}, sy = df.system || {};
    const databasen = my.total != null && my.binlogs != null ? Math.max(0, my.total - my.binlogs) : my.total;
    const binlogNote = my.binlogDage != null
        ? `MySQL's ændringslog — slettes efter ${shTal(my.binlogDage)} ${my.binlogDage === 1 ? 'dag' : 'dage'}`
        : my.binlogs === 0 ? 'MySQL\'s ændringslog — slået fra' : 'MySQL\'s ændringslog';
    const data = [
        { navn: 'Databasen (MySQL)', bytes: databasen, note: 'alle klubbers databaser' },
        { navn: 'Binlogs', bytes: my.binlogs, note: binlogNote },
        { navn: 'Fuld backup: databasedumps', bytes: bu.db, note: bu.antal != null ? `${shTal(bu.antal)} gemt` : '' },
        { navn: 'Fuld backup: billedarkiver', bytes: bu.billeder, note: 'et arkiv af alle billeder pr. backup' },
        { navn: 'Uploadede billeder', bytes: df.uploads, note: 'logoer og sponsorbilleder' },
        { navn: 'Klubbernes backups og TV-fejllogs', bytes: df.klubBackups, note: '' },
        { navn: 'Statistikkens cache', bytes: df.statistik, note: '' }
    ];
    const top = [
        { navn: 'Docker-images', bytes: dk.images, fri: dk.imagesFri, note: 'programmerne (backend, MySQL, nginx …)' },
        { navn: 'Dockers byggecache', bytes: dk.cache, fri: dk.cacheFri, note: 'rester fra byggerierne ved deploy' },
        { navn: 'Containernes egne filer', bytes: dk.containere, note: 'skrevet inde i containerne, uden for data' },
        { navn: 'Appens data (volumes)', bytes: dk.volumes, note: 'fordelt herunder', under: data },
        { navn: 'Systemets log (journald)', bytes: sy.journal, note: '' },
        { navn: 'Pakkecache (apt)', bytes: sy.apt, note: '' }
    ];
    const brugt = df.disk && df.disk.brugt;
    if (brugt != null) {
        const kendt = top.reduce((s, p) => s + (p.bytes || 0), 0);
        top.push({ navn: 'Resten: Linux og programmer', bytes: Math.max(0, brugt - kendt), note: 'beregnet — det brugte minus posterne ovenfor (ca.)' });
    }
    const stoerst = (a, b) => (b.bytes || 0) - (a.bytes || 0);
    data.sort(stoerst);
    return top.sort(stoerst);
}

function renderHelbredDisk(df) {
    const boks = document.getElementById('helbredDisk');
    boks.style.display = df ? '' : 'none';
    if (!df) return;
    const disk = df.disk || {};
    document.getElementById('helbredDiskResume').textContent = 'Hvad fylder disken?'
        + (disk.brugt != null && disk.total ? ` — ${shBytes(disk.brugt)} brugt af ${shBytes(disk.total)}` : '')
        + (df.tid ? ` · målt ved deploy ${formatDate(df.tid)}` : '');
    const helhed = disk.brugt || 0;
    const raekke = (p, under) => {
        const bar = helhed && p.bytes != null
            ? `<div class="sh-bar sh-disk-bar" role="presentation"><div class="sh-bar-fyld" style="width:${Math.min(100, p.bytes / helhed * 100).toFixed(1)}%"></div></div>` : '';
        const note = p.bytes == null ? 'kunne ikke måles' : p.note;
        return `<tr${under ? ' class="sh-disk-under"' : ''}><td>${escapeHtml(p.navn)}${note ? `<small>${escapeHtml(note)}</small>` : ''}</td>`
            + `<td>${shBytes(p.bytes)}${bar}</td><td>${p.fri ? shBytes(p.fri) : ''}</td></tr>`;
    };
    const raekker = diskPoster(df).flatMap(p => [raekke(p, false), ...(p.under || []).map(u => raekke(u, true))]);
    document.getElementById('helbredDiskIndhold').innerHTML =
        `<table class="sh-tabel sh-disk-tabel"><thead><tr><th>Hvad</th><th>Fylder</th><th>Kan frigøres</th></tr></thead><tbody>${raekker.join('')}</tbody></table>`;
}

// Som tekst, så tallene kan sendes videre uden at skrive dem af
function diskforbrugTekst(df) {
    const disk = df.disk || {};
    const linjer = [`Diskforbrug${df.tid ? ` målt ${formatDate(df.tid)}` : ''}: ${shBytes(disk.brugt)} brugt af ${shBytes(disk.total)} (${shBytes(disk.ledig)} fri)`];
    const linje = (p, ind) => `${ind}${p.navn}: ${shBytes(p.bytes)}${p.fri ? ` (kan frigøres: ${shBytes(p.fri)})` : ''}`
        + `${p.bytes == null ? ' — kunne ikke måles' : p.note ? ` — ${p.note}` : ''}`;
    diskPoster(df).forEach(p => {
        linjer.push(linje(p, '- '));
        (p.under || []).forEach(u => linjer.push(linje(u, '    - ')));
    });
    return linjer.join('\n');
}

// Seneste serveropdatering: ./opdater-server.sh skriver opsummeringen i
// deploy-info/ til sidst (også når et trin fejlede). Over 60 dage gammel,
// fejlet eller genstart mangler → mærke i overskriften, så det ses foldet.
const OPDATERING_GAMMEL_DAGE = 60;
const GENSTART_TEKST = {
    nej: 'genstart ikke nødvendig',
    noedvendig: 'genstart nødvendig',
    udfoert: 'genstartet bagefter',
    udskudt: 'genstart mangler'
};

function serveropdateringMaerker(o, nu = Date.now()) {
    const maerker = [];
    if (!o.ok) maerker.push({ niveau: 'kritisk', tekst: 'Stoppede med en fejl' });
    if (o.genstart === 'udskudt' || o.genstart === 'noedvendig') maerker.push({ niveau: 'advarsel', tekst: 'Genstart mangler' });
    const t = Date.parse(o.start || '');
    if (Number.isFinite(t) && nu - t > OPDATERING_GAMMEL_DAGE * 86400000) {
        maerker.push({ niveau: 'advarsel', tekst: `Over ${OPDATERING_GAMMEL_DAGE} dage siden` });
    }
    return maerker;
}

function renderHelbredOpdatering(o) {
    const resume = document.getElementById('helbredOpdateringResume');
    const indhold = document.getElementById('helbredOpdateringIndhold');
    if (!o) {
        resume.textContent = 'Seneste serveropdatering — ikke kørt endnu';
        indhold.innerHTML = '<p class="sh-opdatering-linje"><small>Opdatér Linux, Docker og base-images ved at køre '
            + '<code>./opdater-server.sh</code> på serveren (i appens mappe). Opsummeringen kommer så her.</small></p>';
        return;
    }
    const t = Date.parse(o.start || '');
    const dage = Number.isFinite(t) ? Math.floor((Date.now() - t) / 86400000) : null;
    const siden = dage == null ? '' : dage === 0 ? ' (i dag)' : dage === 1 ? ' (i går)' : ` (for ${dage} dage siden)`;
    resume.innerHTML = `Seneste serveropdatering — ${o.start ? escapeHtml(formatDate(o.start)) : 'ukendt tidspunkt'}${siden}`
        + serveropdateringMaerker(o).map(m => ` <span class="sh-maerke sh-maerke--${m.niveau} sh-opdatering-maerke">${ikonAdvarsel()} ${escapeHtml(m.tekst)}</span>`).join('');

    const dele = [o.ok ? '✓ Gik godt' : `Stoppede under "${o.fase || 'ukendt trin'}"`];
    if (o.opdateret != null) {
        dele.push(`${shTal(o.opdateret)} pakker opdateret` + (o.nye ? `, ${shTal(o.nye)} nye` : '') + (o.fjernet ? `, ${shTal(o.fjernet)} fjernet` : ''));
    }
    if (o.genstart) dele.push(GENSTART_TEKST[o.genstart]);
    const genstartHjaelp = o.genstart === 'udskudt' || o.genstart === 'noedvendig'
        ? '<p class="sh-opdatering-linje"><small>Genstart serveren, når der ikke er kampe: <code>reboot</code> — appen starter selv igen efter 1-2 minutter.</small></p>' : '';
    indhold.innerHTML = `<p class="sh-opdatering-linje"><strong>${escapeHtml(dele.join(' · '))}</strong></p>${genstartHjaelp}`
        + (o.tekst ? '<pre class="sh-opdatering-tekst"></pre><button type="button" class="btn-secondary sh-disk-kopier" id="helbredOpdateringKopierBtn">Kopiér som tekst</button>' : '');
    if (o.tekst) {
        // Ren tekst — aldrig HTML
        indhold.querySelector('.sh-opdatering-tekst').textContent = o.tekst;
        document.getElementById('helbredOpdateringKopierBtn').addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(o.tekst);
                notify('Opsummeringen er kopieret', 'success');
            } catch {
                notify('Kunne ikke kopiere — tag et skærmbillede i stedet', 'error');
            }
        });
    }
}

async function kopierDiskforbrug() {
    const df = helbredData && helbredData.lokal && helbredData.lokal.diskforbrug;
    if (!df) return;
    try {
        await navigator.clipboard.writeText(diskforbrugTekst(df));
        notify('Diskforbruget er kopieret', 'success');
    } catch {
        notify('Kunne ikke kopiere — tag et skærmbillede i stedet', 'error');
    }
}

async function gemHetzner() {
    const msgEl = document.getElementById('helbredMsg');
    const btn = document.getElementById('helbredGemBtn');
    const token = document.getElementById('helbredToken').value.trim();
    if (!token) return showMsg(msgEl, 'Indsæt API-nøglen', 'error');
    btn.disabled = true;
    btn.textContent = 'Tjekker hos Hetzner…';
    try {
        const d = await api.saveSuperAdminHetzner({ token });
        document.getElementById('helbredToken').value = '';
        document.getElementById('helbredPeriode').value = d.periode;
        renderHelbred(d);
        showMsg(msgEl, 'Gemt — Hetzner kender nøglen.', 'success');
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke gemme', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Gem';
    }
}

async function vaelgHetznerServer() {
    const msgEl = document.getElementById('helbredMsg');
    try {
        const d = await api.saveSuperAdminHetzner({ serverId: Number(document.getElementById('helbredServer').value) });
        document.getElementById('helbredPeriode').value = d.periode;
        renderHelbred(d);
    } catch (err) {
        showMsg(msgEl, err.message || 'Kunne ikke vælge serveren', 'error');
    }
}

async function fjernHetzner() {
    if (!await confirmModal('Fjern Hetzner-nøglen', 'Super-admin viser så kun serverens egne tal. Slet også nøglen i Hetzner Console, hvis den ikke skal bruges mere.', { danger: true, okText: 'Fjern' })) return;
    try {
        renderHelbred(await api.removeSuperAdminHetzner());
    } catch (err) {
        showMsg(document.getElementById('helbredMsg'), err.message || 'Kunne ikke fjerne nøglen', 'error');
    }
}

// Graferne følger sidens bredde; de tegnes, når siden åbnes (visSide)
let helbredResize = null;
window.addEventListener('resize', () => {
    clearTimeout(helbredResize);
    helbredResize = setTimeout(renderHelbredGrafer, 150);
});
// Hvert minut, mens serveren eller overblikket er fremme (Hetzner måler pr. minut)
setInterval(() => {
    if (document.hidden || !helbredData || !['server', 'overblik'].includes(aktivSide)) return;
    loadHelbred();
}, 60 * 1000);

// ── Placeringer: en klubs 1., 2. og 3. pladser som Excel-ark ────────────────
let plKlub = null;          // { id, navn } — den valgte klub hos badmintonplayer.dk
let plSoegTimer = null;
let plPoll = null;

const plDato = (iso) => (iso ? iso.split('-').reverse().join('-') : '');

function opsaetPlaceringer() {
    // Standardperiode: sæsonstart (1. august) til i dag
    const nu = new Date();
    const lokal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    document.getElementById('plFra').value = `${nu.getMonth() >= 6 ? nu.getFullYear() : nu.getFullYear() - 1}-08-01`;
    document.getElementById('plTil').value = lokal(nu);
    document.getElementById('plTil').max = lokal(nu);

    const soeg = document.getElementById('plKlubSoeg');
    soeg.addEventListener('input', () => {
        plKlub = null;
        clearTimeout(plSoegTimer);
        plSoegTimer = setTimeout(plSoegKlub, 350);
    });
    document.getElementById('plKlubValg').addEventListener('click', (e) => {
        const knap = e.target.closest('button[data-id]');
        if (knap) plVaelgKlub({ id: knap.dataset.id, navn: knap.dataset.navn });
    });
    document.getElementById('plStartBtn').addEventListener('click', plStart);
    document.getElementById('plListe').addEventListener('click', (e) => {
        const knap = e.target.closest('button[data-pl]');
        if (!knap) return;
        if (knap.dataset.pl === 'hent') plHent(knap.dataset.id);
        if (knap.dataset.pl === 'slet') plSlet(knap.dataset.id);
        if (knap.dataset.pl === 'igen') plIgen(knap.dataset);
    });
}

function plVaelgKlub(klub) {
    plKlub = klub;
    document.getElementById('plKlubSoeg').value = klub.navn;
    document.getElementById('plKlubValg').innerHTML = '';
}

async function plSoegKlub() {
    const q = document.getElementById('plKlubSoeg').value.trim();
    const valg = document.getElementById('plKlubValg');
    if (q.length < 2) { valg.innerHTML = ''; return; }
    try {
        const r = await api.soegPlaceringKlub(q);
        if (document.getElementById('plKlubSoeg').value.trim() !== q) return;      // der er skrevet videre imens
        const klubber = r.klubber || [];
        // Ét resultat vælges af sig selv; ellers vælger man på listen
        if (klubber.length === 1) return plVaelgKlub(klubber[0]);
        valg.innerHTML = klubber.length
            ? klubber.slice(0, 12).map(k => `<button type="button" class="btn-secondary btn-sm" data-id="${escapeHtml(k.id)}" data-navn="${escapeHtml(k.navn)}">${escapeHtml(k.navn)}</button>`).join('')
              + (klubber.length > 12 || r.afkortet ? '<span class="pl-note">Flere findes — skriv mere af navnet.</span>' : '')
            : '<span class="pl-note">Ingen klubber hos badmintonplayer.dk med det navn.</span>';
    } catch (err) {
        valg.innerHTML = `<span class="pl-note">${escapeHtml(err.message || 'Søgningen fejlede')}</span>`;
    }
}

async function plStart() {
    const msg = document.getElementById('plMsg');
    msg.style.display = 'none';
    if (!plKlub) return showMsg(msg, 'Søg klubben frem, og vælg den på listen.', 'error');
    const fra = document.getElementById('plFra').value, til = document.getElementById('plTil').value;
    if (!fra || !til) return showMsg(msg, 'Vælg en fra- og en til-dato.', 'error');
    try {
        const r = await api.startPlaceringer({ clubId: plKlub.id, clubName: plKlub.navn, fra, til });
        plFoelg(r.job);
    } catch (err) {
        showMsg(msg, err.message || 'Udtrækket kunne ikke startes', 'error');
    }
}

function plIgen(d) {
    plVaelgKlub({ id: d.klub, navn: d.navn });
    document.getElementById('plFra').value = d.fra;
    document.getElementById('plTil').value = d.til;
    plStart();
}

// Følg en kørsel, til den er færdig — den kører videre på serveren, også hvis siden lukkes
function plFoelg(job) {
    clearTimeout(plPoll);
    plVisJob(job);
    if (job.status !== 'venter' && job.status !== 'kører') return;
    plPoll = setTimeout(async () => {
        try {
            plFoelg((await api.getPlaceringJob(job.id)).job);
        } catch (err) {
            // Et enkelt mislykket opslag stopper ikke kørslen — prøv igen
            plPoll = setTimeout(() => plFoelg(job), 6000);
        }
    }, 2500);
}

function plVisJob(job) {
    const boks = document.getElementById('plStatus'), tekst = document.getElementById('plStatusTekst'), fyld = document.getElementById('plFyld');
    const knap = document.getElementById('plStartBtn');
    const igang = job.status === 'venter' || job.status === 'kører';
    knap.disabled = igang;
    boks.style.display = igang ? 'block' : 'none';
    const hvem = `${job.clubName}, ${plDato(job.fra)} til ${plDato(job.til)}`;
    if (igang) {
        const pct = job.total ? Math.round((job.faerdig / job.total) * 100) : 0;
        fyld.style.width = pct + '%';
        tekst.textContent = job.status === 'venter'
            ? `${hvem}: venter på en anden indsamling (${job.koePlads || 1} foran).`
            : `${hvem}: ${job.fase}${job.total ? ` — ${job.faerdig} af ${job.total}` : ''}. Du kan godt lukke siden; udtrækket lægger sig på listen herunder.`;
        return;
    }
    const msg = document.getElementById('plMsg');
    if (job.status === 'færdig' && job.resultat) {
        const r = job.resultat;
        showMsg(msg, `${hvem}: ${r.placeringer} individuelle placeringer, ${r.hold} hold og ${r.uafgjort} uafgjorte kategorier. Statistik og Excel-ark ligger på listen herunder.`, 'success');
    } else {
        showMsg(msg, `${hvem}: udtrækket stoppede — ${job.fejl || 'ukendt fejl'}. Det, der nåede at blive hentet, er gemt, så et nyt forsøg fortsætter derfra.`, 'error');
    }
    loadPlaceringer();
}

async function loadPlaceringer() {
    const liste = document.getElementById('plListe');
    try {
        const r = await api.getPlaceringListe();
        const udtraek = r.udtraek || [];
        liste.innerHTML = udtraek.length ? '<div class="card-title">Gemte udtræk</div>' + udtraek.map(u => `
            <div class="pl-raekke">
                <div class="pl-info">
                    <strong>${escapeHtml(u.klubNavn)}</strong> · ${plDato(u.fra)} til ${plDato(u.til)}
                    <small>${u.placeringer} placeringer, ${u.hold} hold, ${u.uafgjort} uafgjorte${u.antal && u.antal.fejlede ? ` · ${u.antal.fejlede} turneringer kunne ikke hentes` : ''} · lavet ${formatDate(u.lavet)}</small>
                </div>
                <div class="pl-knapper">
                    <a class="btn-primary btn-sm pl-link" href="super-placeringer.html?id=${encodeURIComponent(u.id)}">Se statistik</a>
                    <button type="button" class="btn-secondary btn-sm" data-pl="hent" data-id="${escapeHtml(u.id)}">Hent Excel</button>
                    <button type="button" class="btn-secondary btn-sm" data-pl="igen" data-klub="${escapeHtml(u.klubId)}" data-navn="${escapeHtml(u.klubNavn)}" data-fra="${escapeHtml(u.fra)}" data-til="${escapeHtml(u.til)}">Kør igen</button>
                    <button type="button" class="btn-secondary btn-sm" data-pl="slet" data-id="${escapeHtml(u.id)}">Slet</button>
                </div>
            </div>`).join('') : '';
        // En kørsel, der var i gang, da siden blev åbnet, følges igen
        const igang = (r.igang || [])[0];
        if (igang && !plPoll) plFoelg(igang);
    } catch (err) {
        liste.innerHTML = `<div class="pl-note">${escapeHtml(err.message || 'Listen over udtræk kunne ikke hentes')}</div>`;
    }
}

async function plHent(id) {
    const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
    try {
        const res = await fetch(`/api/super-admin/placeringer/fil/${encodeURIComponent(id)}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Arket kunne ikke hentes');
        const cd = res.headers.get('Content-Disposition') || '';
        const navn = /filename\*=UTF-8''([^;]+)/.exec(cd);
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url; a.download = navn ? decodeURIComponent(navn[1]) : `placeringer-${id}.xlsx`; a.click();
        URL.revokeObjectURL(url);
    } catch (err) {
        notify(err.message, 'error');
    }
}

async function plSlet(id) {
    const ok = await confirmModal('Slet udtrækket?', 'Excel-arket fjernes fra listen. De hentede turneringsdata bliver liggende, så et nyt udtræk stadig går hurtigt.');
    if (!ok) return;
    try { await api.sletPlacering(id); } catch (err) { notify(err.message || 'Kunne ikke slette', 'error'); }
    loadPlaceringer();
}
