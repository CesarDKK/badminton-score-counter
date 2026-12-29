// Indstillinger (settings.html): ét emne ad gangen. Temaet ligger i theme-script.js.
const api = window.BadmintonAPI;

// Initialize
document.addEventListener('DOMContentLoaded', function() {
    initializeSettings();
    setupEventListeners();
});

function initializeSettings() {
    if (!AdminMenu.adgang) return;   // på vej til den første side, brugeren må se
    if (api.token) {
        showSettingsDashboard();
    }
}

// ==================== EMNERNE ====================
// Adressen bestemmer emnet (settings.html#tv-skaerme), så links og tilbage-knappen
// virker. Hvert emne henter først sine oplysninger, når det bliver åbnet.

// Det, brugeren ikke har adgang til, kan hverken ses i menuen eller åbnes fra adressen
const skjulteEmner = new Set(['mail']);   // Mail vises først, når klubben har klubstyring
const hentet = new Set();
const HENT = {
    tema: () => Tema.start(),
    'tablet-app': () => loadTabletAppInfo(),
    'tv-skaerme': () => loadTvBilleder(),
    mail: () => KlubMail.start(),
    backup: () => loadAutoBackups()
};

function emner() {
    return [...document.querySelectorAll('.indst-emne')].map(e => e.id);
}

function visEmne() {
    const mulige = emner().filter(id => !skjulteEmner.has(id));
    const oensket = location.hash.slice(1);
    const valgt = mulige.includes(oensket) ? oensket : mulige[0];
    for (const id of emner()) document.getElementById(id).hidden = id !== valgt;
    document.querySelectorAll('#indstMenu a').forEach(a => {
        const id = a.hash.slice(1);
        a.hidden = skjulteEmner.has(id);
        if (id === valgt) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
    if (HENT[valgt] && !hentet.has(valgt)) {
        hentet.add(valgt);
        HENT[valgt]();
    }
}

function skjulEmne(id) {
    skjulteEmner.add(id);
    if (!document.getElementById('settingsDashboard').dataset.klar) return;
    visEmne();
}

function visSkjultEmne(id) {
    skjulteEmner.delete(id);
    if (document.getElementById('settingsDashboard').dataset.klar) visEmne();
}

// Holdleder: klubbens klub hos badmintonplayer.dk (backend/routes/hold.js).
// Vælges én gang her; siden Holdleder henter holdkampe og point for den.
function visBpKlub(k) {
    const nu = document.getElementById('bpKlubNu');
    nu.textContent = '';
    const tekst = document.createElement('span');
    tekst.textContent = k ? 'Valgt klub: ' : 'Ingen klub er valgt endnu.';
    nu.appendChild(tekst);
    if (k) {
        const navn = document.createElement('strong');
        navn.textContent = k.navn;
        nu.appendChild(navn);
    }
}

// Klubbens hjemmehal. Har klubben ikke selv skrevet en, viser feltet den, kampprogrammet
// peger på (backend: fundneHaller). Den fundne gemmes ikke, så den følger med, når
// kampprogrammet ændrer sig — og den kan aldrig overskrive det, klubben selv har skrevet.
let _hal = { haller: [], fundet: [] };
let _halVist = '';

function visHjemmehal() {
    const felt = document.getElementById('hjemmehal');
    const selv = _hal.haller.length > 0;
    // Er man midt i at skrive, må et svar fra serveren ikke rive teksten væk
    const roert = felt.value !== _halVist;
    _halVist = (selv ? _hal.haller : _hal.fundet || []).join(', ');
    if (!roert) felt.value = _halVist;
    const fundet = (_hal.fundet || []).join(', ');
    document.getElementById('hjemmehalStatus').textContent = selv
        ? 'Skrevet af jer — den bliver ikke ændret automatisk.'
        : fundet ? 'Fundet i kampprogrammet hos badmintonplayer.dk. Følger selv med, hvis den ændrer sig.'
            : !_hal.fundet ? 'Kampprogrammet kan ikke hentes lige nu. Prøv igen om lidt.'
            : 'Ikke fundet endnu. Hallen kommer frem her, når Holdleder har hentet jeres kampe.';
    const auto = document.getElementById('hjemmehalAuto');
    auto.hidden = !selv;
    auto.textContent = fundet ? `Brug den fundne: ${fundet}` : 'Find den automatisk';
    visHalKnap();
}

// Gem kan kun trykkes, når der er skrevet noget nyt: ellers kunne et tryk låse den fundne hal fast
function visHalKnap() {
    document.getElementById('hjemmehalBtn').disabled = document.getElementById('hjemmehal').value.trim() === _halVist;
}

async function hentHjemmehal() {
    try {
        _hal = await api.request('/hold/hjemmehal', { timeout: 40000 }, 1);
    } catch {
        document.getElementById('hjemmehalStatus').textContent = 'Hallen kunne ikke hentes lige nu. Genindlæs siden, og prøv igen.';
        return;
    }
    visHjemmehal();
}

async function gemHjemmehal(haller) {
    const felt = document.getElementById('hjemmehal');
    const knapper = [document.getElementById('hjemmehalBtn'), document.getElementById('hjemmehalAuto')];
    knapper.forEach(k => { k.disabled = true; });
    try {
        const svar = await api.request('/hold/hjemmehal', { method: 'PUT', body: JSON.stringify({ haller }) }, 1);
        _hal = { ..._hal, haller: svar.haller || [] };
        felt.value = _halVist;   // det skrevne er gemt — vis det, der nu gælder
        AdminUI.kvittering(_hal.haller.length ? 'Klubbens hjemmehal er gemt.' : 'Hjemmehallen findes nu automatisk i kampprogrammet.');
        visHjemmehal();
    } catch (e) {
        showMessage('Fejl', e.message || 'Hallen kunne ikke gemmes.');
        visHalKnap();
    }
    knapper[1].disabled = false;
}

// Hvornår forældrenes link viser opstillingen (backend: H.VIS_VALG). Gemmes, når der vælges.
async function startVisOpstilling() {
    const felt = document.getElementById('visOpstilling');
    let gemt;
    try {
        gemt = String((await api.request('/hold/vis-opstilling', {}, 1)).vis);
    } catch {
        document.getElementById('visOpstillingStatus').textContent = 'Indstillingen kunne ikke hentes lige nu. Genindlæs siden, og prøv igen.';
        return;
    }
    felt.value = gemt;
    felt.disabled = false;
    felt.addEventListener('change', async () => {
        const vis = felt.value === 'altid' ? 'altid' : Number(felt.value);
        felt.disabled = true;
        try {
            gemt = String((await api.request('/hold/vis-opstilling', { method: 'PUT', body: JSON.stringify({ vis }) }, 1)).vis);
            AdminUI.kvittering('Gemt. Det gælder forældrenes links med det samme.');
        } catch (err) {
            showMessage('Fejl', err.message || 'Indstillingen kunne ikke gemmes.');
        } finally {
            felt.value = gemt;
            felt.disabled = false;
        }
    });
}

function startHjemmehal() {
    const felt = document.getElementById('hjemmehal');
    felt.addEventListener('input', visHalKnap);
    document.getElementById('hjemmehalBtn').addEventListener('click', () => gemHjemmehal(felt.value));
    document.getElementById('hjemmehalAuto').addEventListener('click', () => gemHjemmehal(''));
    hentHjemmehal();
}

async function initBpKlub() {
    let valgt;
    try {
        valgt = await api.request('/hold/bp-klub', {}, 1);
    } catch {
        skjulEmne('holdleder'); // ingen adgang, eller ikke en klub-installation
        return;
    }
    visBpKlub(valgt.bpKlub);
    startHjemmehal();
    startVisOpstilling();
    const felt = document.getElementById('bpKlubSoeg');
    const knap = document.getElementById('bpKlubSoegBtn');
    const traef = document.getElementById('bpKlubTraef');
    const soeg = async () => {
        const q = felt.value.trim();
        if (q.length < 2) return;
        knap.disabled = true;
        traef.textContent = 'Søger …';
        try {
            const r = await api.request(`/hold/klubsoegning?q=${encodeURIComponent(q)}`, { timeout: 30000 }, 1);
            const klubber = r.klubber || [];
            const vaelg = async (k) => {
                try {
                    const svar = await api.request('/hold/bp-klub', { method: 'PUT', body: JSON.stringify({ id: String(k.id), navn: k.navn }) }, 1);
                    visBpKlub(svar.bpKlub);
                    hentHjemmehal();   // en anden klub har en anden hal
                    traef.textContent = '';
                    felt.value = '';
                } catch (e) {
                    showMessage('Fejl', e.message || 'Klubben kunne ikke gemmes.');
                }
            };
            // Kun ét træf: der er ikke noget at vælge imellem
            if (klubber.length === 1) { await vaelg(klubber[0]); return; }
            traef.textContent = klubber.length ? '' : 'Ingen klubber matcher. Prøv en anden stavemåde.';
            klubber.slice(0, 20).forEach(k => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn-secondary btn-sm';
                b.textContent = k.navn;
                b.addEventListener('click', () => vaelg(k));
                traef.appendChild(b);
            });
        } catch (e) {
            traef.textContent = e.message || 'Søgningen fejlede — prøv igen.';
        } finally {
            knap.disabled = false;
        }
    };
    knap.addEventListener('click', soeg);
    felt.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); soeg(); } });
}

// TV-skærmenes billeder (PC-USB og Raspberry Pi) ligger som GitHub-udgivelse
// (tag tv-usb-v…, lavet af .github/workflows/tv-usb.yml). De er ~700 MB — for
// store til /downloads/ bag Cloudflare. Udgivelsens filer udløber ikke; den
// nyeste tv-usb-udgivelse slås op her, så knapperne altid peger på den.
const TV_REPO = 'CesarDKK/badminton-score-counter';

async function loadTvBilleder() {
    const info = document.getElementById('tvBillederInfo');
    if (!info) return;
    try {
        const r = await fetch(`https://api.github.com/repos/${TV_REPO}/releases?per_page=20`, {
            headers: { Accept: 'application/vnd.github+json' }
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const udgivelse = (await r.json()).find(u => !u.draft && !u.prerelease && /^tv-usb-v/.test(u.tag_name));
        if (!udgivelse) throw new Error('ingen udgivelse');
        const fil = (re) => (udgivelse.assets || []).find(a => re.test(a.name));
        const mb = (a) => a ? ` (${Math.round(a.size / 1048576)} MB)` : '';
        const saet = (id, a, tekst) => {
            const el = document.getElementById(id);
            if (!el || !a) return;
            el.href = a.browser_download_url;
            el.removeAttribute('target');
            el.textContent = tekst + mb(a);
        };
        const zip = fil(/^badminton-tv-usb-.*\.zip$/), img = fil(/^badminton-tv-usb-.*\.img$/);
        saet('tvPcZip', zip, 'Hent USB-nøglen (zip)');
        saet('tvPiImg', fil(/^badminton-tv-pi-.*\.img\.xz$/), 'Hent SD-kortet (.img.xz)');
        const version = udgivelse.tag_name.replace(/^tv-usb-v/, '');
        const dato = udgivelse.published_at ? new Date(udgivelse.published_at).toLocaleDateString('da-DK') : '';
        info.textContent = `Version ${version}${dato ? ` · udgivet ${dato}` : ''}`;
        // PC'ens blok: USB-nøglen som ét billede, til dem der hellere skriver med et værktøj
        const pcEkstra = document.getElementById('tvPcEkstra');
        if (pcEkstra && img) {
            pcEkstra.innerHTML = `Eller hent den som <a href="${img.browser_download_url}">.img</a> og skriv den til nøglen med balenaEtcher/Rufus.`;
        }
        // Fælles for begge, nederst i kortet
        const ekstra = document.getElementById('tvBillederEkstra');
        if (ekstra) {
            const dele = [];
            const sum = fil(/^SHA256SUMS/);
            if (sum) dele.push(`<a href="${sum.browser_download_url}">kontrolsummer</a>`);
            dele.push(`<a href="${udgivelse.html_url}" target="_blank" rel="noopener">alle filer og ændringer</a>`);
            ekstra.innerHTML = 'Begge: ' + dele.join(' · ');
        }
    } catch {
        // GitHub tillader 60 opslag i timen pr. IP uden login — knapperne peger
        // så bare på udgivelsessiden, hvor filerne ligger
        info.textContent = 'Versionsoplysninger kunne ikke hentes — knapperne åbner udgivelsessiden på GitHub.';
    }
}

// Tablet-appen: version, størrelse og byggedato fra /downloads/badminton-app.json
// (skrives af android-app/build-apk.ps1 -Release sammen med selve APK'en).
async function loadTabletAppInfo() {
    const el = document.getElementById('tabletAppInfo');
    if (!el) return;
    try {
        // Cloudflare cacher /downloads/ i 4 timer uanset vores no-cache. Manifestet
        // hentes derfor med et tidsstempel (altid frisk), og hent-linket bærer
        // versionsnummeret, så en ny version er en ny adresse — tablets får aldrig
        // en gammel APK fra cachen.
        const r = await fetch(`/downloads/badminton-app.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const m = await r.json();
        const mb = m.sizeBytes ? (m.sizeBytes / 1048576).toFixed(1).replace('.', ',') + ' MB' : '';
        const dato = m.builtAt ? new Date(m.builtAt).toLocaleDateString('da-DK') : '';
        el.textContent = `Version ${m.version || '?'}${dato ? ` · bygget ${dato}` : ''}${mb ? ` · ${mb}` : ''}${m.minAndroid ? ` · kræver Android ${m.minAndroid} eller nyere` : ''}`;
        const link = document.getElementById('tabletAppDownload');
        if (link && (m.versionCode || m.version)) {
            link.href = `/downloads/${m.file || 'BadmintonApp.apk'}?v=${encodeURIComponent(m.versionCode || m.version)}`;
        }
    } catch {
        el.textContent = 'Versionsoplysninger kunne ikke hentes — knappen virker stadig.';
    }
}

async function tilpasTilKlubAdmin() {
    try {
        const mode = await api.getMode();
        if (mode.mode !== 'club' || !api.isClubAdminSession()) return;
        if ((mode.klubstyring || []).length) visSkjultEmne('mail');
        // Super-admin inde i klubben har ingen adgangskode her (skiftes i super-admin)
        // Fra Min side: adgangskoden er den til Min side og skiftes dér
        if (api.isSuperAdgangSession() || api.isMinsideSession()) { skjulEmne('adgangskode'); return; }
        document.getElementById('currentPasswordWrap').hidden = false;
        document.getElementById('adgangskodeHjaelp').textContent = 'Din egen kode til admin. De andre brugeres koder ændres ikke.';
        visEksterneKonti(mode.eksternLogin || []);
    } catch { /* lokal installation */ }
}

// Adgangskode: brugerens egen Google- eller Microsoft-konto. Koblingen laves,
// mens man er logget ind — en konto, ingen har koblet på, giver ikke adgang.
async function visEksterneKonti(udbydere) {
    const EL = window.EksternLogin;
    const liste = document.getElementById('eksternKontiListe');
    const rækker = [];
    for (const u of udbydere.filter(x => EL.NAVNE[x])) {
        try { rækker.push({ u, ...(await api.request(`/${u}/kobling`)) }); } catch { /* udbyderen vises ikke */ }
    }
    document.getElementById('eksternKonti').hidden = !rækker.length;
    liste.textContent = '';
    for (const r of rækker) {
        const linje = document.createElement('div');
        linje.className = 'am-linje ekstern-konto';
        const tekst = document.createElement('span');
        tekst.textContent = r.koblet ? `${EL.NAVNE[r.u]}: ${r.koblet}` : `${EL.NAVNE[r.u]}: ikke koblet på`;
        const knap = document.createElement('button');
        knap.type = 'button';
        knap.className = 'btn-secondary btn-sm';
        knap.dataset.udbyder = r.u;
        knap.textContent = r.koblet ? 'Fjern' : `Kobl ${EL.NAVNE[r.u]} på`;
        knap.addEventListener('click', async () => {
            knap.disabled = true;
            try {
                if (r.koblet) {
                    await api.request(`/${r.u}/kobling`, { method: 'DELETE' });
                    AdminUI.kvittering(`${EL.NAVNE[r.u]}-kontoen er fjernet`);
                    visEksterneKonti(udbydere);
                } else {
                    await EL.start(r.u, 'kobl', { Authorization: 'Bearer ' + sessionStorage.getItem('authToken') });
                }
            } catch (e) {
                knap.disabled = false;
                showMessage('Fejl', e.message);
            }
        });
        linje.append(tekst, knap);
        liste.appendChild(linje);
    }
    // Tilbage fra udbyderen: settings.html?konto=koblet#adgangskode
    const p = new URLSearchParams(window.location.search);
    const svar = p.get('konto');
    if (!svar) return;
    p.delete('konto');
    history.replaceState(null, '', window.location.pathname + (p.toString() ? '?' + p : '') + window.location.hash);
    if (svar === 'koblet') AdminUI.kvittering('Kontoen er koblet på');
    else showMessage('Fejl', EL.tekst(svar.replace(/^fejl-/, '')));
}

function setupEventListeners() {
    // Login
    document.getElementById('loginBtn').addEventListener('click', handleLogin);
    // keydown (ikke det forældede keypress) saa Enter altid udloeser login,
    // ogsaa naar felterne er udfyldt af en password manager.
    document.getElementById('adminPassword').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleLogin();
        }
    });

    // Logout
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);

    // Court Count
    document.getElementById('saveCourtBtn').addEventListener('click', saveCourtCount);

    // Til/fra og kamptilstand gemmes med det samme
    document.getElementById('turneringstilstand').addEventListener('change', gemTurneringstilstand);
    document.getElementById('visTvQr').addEventListener('change', gemTvQr);
    document.getElementById('urTaelling').addEventListener('change', gemUrTaelling);
    document.getElementById('defaultGameMode').addEventListener('change', saveDefaultGameMode);

    // Password
    document.getElementById('adgangskodeForm').addEventListener('submit', changePassword);

    window.addEventListener('hashchange', visEmne);

    // Backup
    document.getElementById('downloadBackupBtn').addEventListener('click', downloadBackup);
    document.getElementById('chooseRestoreFileBtn').addEventListener('click', () =>
        document.getElementById('restoreFileInput').click()
    );
    document.getElementById('restoreFileInput').addEventListener('change', onRestoreFileChosen);
    document.getElementById('restoreBtn').addEventListener('click', doRestore);

    // Message overlay
    document.getElementById('messageOkBtn').addEventListener('click', hideMessage);
}

async function handleLogin() {
    const password = document.getElementById('adminPassword').value;

    if (!password) {
        showMessage('Fejl', 'Indtast venligst en adgangskode!');
        return;
    }

    try {
        await api.login(password);
        showSettingsDashboard();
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
    document.getElementById('settingsDashboard').style.display = 'none';
    document.getElementById('loginScreen').style.display = 'block';
    document.getElementById('adminPassword').value = '';
}

async function showSettingsDashboard() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('settingsDashboard').style.display = 'block';

    // Backuppen rummer alle klubbens data og kræver adgang til alle sider (requireFuldAdgang)
    if (!AdminMenu.altAdgang()) skjulteEmner.add('backup');
    document.getElementById('settingsDashboard').dataset.klar = '1';
    visEmne();
    tilpasTilKlubAdmin();
    initBpKlub();
    await loadSettings();
}

// Det gemte "Antal baner" — så gemningen kan spørge, før antallet sænkes
let gemtAntalBaner = null;

async function loadSettings() {
    try {
        const settings = await api.getSettings();
        document.getElementById('courtCount').value = settings.courtCount;
        gemtAntalBaner = parseInt(settings.courtCount, 10) || null;
        // Serveren gemmer det modsatte af kontakterne: "vis nulstil-knappen" og "skjul QR"
        document.getElementById('turneringstilstand').checked = settings.showResetButton === false;
        document.getElementById('visTvQr').checked = settings.hideTvQr !== true;
        document.getElementById('urTaelling').checked = settings.urTaelling === true;
        document.getElementById('defaultGameMode').value = settings.defaultGameMode || '15';
    } catch (error) {
        console.error('Failed to load settings:', error);
        showMessage('Fejl', 'Kunne ikke indlæse indstillinger');
    }
}

async function saveCourtCount() {
    const courtCount = parseInt(document.getElementById('courtCount').value, 10);

    // isNaN-tjek først: uden det passerer et tomt/ugyldigt felt valideringen
    // (NaN < 1 og NaN > 20 er begge false) og sender NaN videre til serveren.
    if (isNaN(courtCount) || courtCount < 1 || courtCount > 20) {
        showMessage('Fejl', 'Antal baner skal være et tal mellem 1 og 20');
        return;
    }

    // Færre baner: de øverste forsvinder fra tablet, TV, oversigt og admin.
    // Kamphistorikken bevares, og banerne kommer igen, hvis antallet hæves.
    if (gemtAntalBaner && courtCount < gemtAntalBaner) {
        const skjules = courtCount + 1 === gemtAntalBaner
            ? `Bane ${gemtAntalBaner}`
            : `Bane ${courtCount + 1}–${gemtAntalBaner}`;
        const ok = await showConfirm('Færre baner',
            `${skjules} forsvinder fra tabletterne, TV'erne, oversigten og admin. ` +
            'Kamphistorikken bevares, og banerne kommer tilbage, hvis du sætter antallet op igen.',
            `Sæt ned til ${courtCount}`);
        if (!ok) return;
    }

    try {
        await api.updateCourtCount(courtCount);
        gemtAntalBaner = courtCount;
        AdminUI.kvittering('Antal baner er gemt');
    } catch (error) {
        showMessage('Fejl', error.message);
    }
}

async function changePassword(e) {
    e.preventDefault();
    const newPassword = document.getElementById('newPassword').value;
    const newPasswordConfirm = document.getElementById('newPasswordConfirm').value;
    const isClubAdmin = api.isClubAdminSession();

    if (!newPassword || newPassword.length < 8) {
        showMessage('Fejl', 'Adgangskode skal være mindst 8 tegn');
        return;
    }
    // Bekræftelsesfelt: fanger en tastefejl, så admin ikke låser sig selv ude
    if (newPassword !== newPasswordConfirm) {
        showMessage('Fejl', 'De to adgangskoder er ikke ens');
        return;
    }

    try {
        if (isClubAdmin) {
            // Club-mode: skift klub-adminens adgangskode (kræver nuværende)
            const currentPassword = document.getElementById('currentPassword').value;
            if (!currentPassword) {
                showMessage('Fejl', 'Indtast venligst din nuværende adgangskode');
                return;
            }
            await api.changeClubAdminPassword(currentPassword, newPassword);
            document.getElementById('currentPassword').value = '';
        } else {
            // Lokal/direkte installation: skift simpel admin-adgangskode
            await api.updatePassword(newPassword);
        }
        AdminUI.kvittering('Adgangskoden er skiftet');
        document.getElementById('newPassword').value = '';
        document.getElementById('newPasswordConfirm').value = '';
    } catch (error) {
        console.error('Failed to change password:', error);
        showMessage('Fejl', error.message);
    }
}

// En kontakt gemmes med det samme. Går det galt, hopper den tilbage.
async function gemKontakt(id, gem, tilTekst, fraTekst) {
    const kontakt = document.getElementById(id);
    const til = kontakt.checked;
    kontakt.disabled = true;
    try {
        await gem(til);
        AdminUI.kvittering(til ? tilTekst : fraTekst);
    } catch (error) {
        kontakt.checked = !til;
        showMessage('Fejl', error.message);
    }
    kontakt.disabled = false;
}

const gemTurneringstilstand = () => gemKontakt('turneringstilstand', (til) => api.updateResetButtonVisibility(!til),
    'Turneringstilstand er slået til — knapperne er skjult på tabletten',
    'Turneringstilstand er slået fra — alle knapper vises igen');
const gemTvQr = () => gemKontakt('visTvQr', (til) => api.updateTvQrVisibility(!til),
    'QR-koden vises på TV\'et', 'QR-koden er skjult på TV\'et');
const gemUrTaelling = () => gemKontakt('urTaelling', (til) => api.updateUrTaelling(til),
    'Tæl fra uret er slået til — koden vises på TV\'et under QR-koden', 'Tæl fra uret er slået fra');

async function saveDefaultGameMode() {
    const gameMode = document.getElementById('defaultGameMode').value;
    try {
        await api.updateDefaultGameMode(gameMode);
        AdminUI.kvittering(`Kamptilstanden er sat til ${gameMode === '21' ? '21/30' : '15/21'} point`);
    } catch (error) {
        showMessage('Fejl', error.message);
    }
}

// ==================== BACKUP ====================

// Hent en backup som fil i browseren (serveren navngiver filen)
async function hentBackupFil(url) {
    const token = api.token || sessionStorage.getItem('authToken');
    const res = await fetch(url, { headers: { 'Authorization': `Bearer ${token}` } });
    if (!res.ok) {
        const fejl = await res.json().catch(() => ({}));
        throw new Error(fejl.error || res.statusText);
    }
    const blob = await res.blob();
    const match = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = match ? match[1] : 'backup.json';
    a.click();
    URL.revokeObjectURL(a.href);
}

async function downloadBackup() {
    const btn = document.getElementById('downloadBackupBtn');
    btn.disabled = true;
    btn.textContent = 'Henter …';
    try {
        await hentBackupFil('/api/backup');
    } catch (err) {
        showMessage('Fejl', 'Backup fejlede: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Hent backup nu';
    }
}

// ── Automatiske ugentlige backups (mandag kl. 02.00, de 4 nyeste gemmes) ──
// Lige før en gendannelse tager serveren en "før gendannelse"-backup af det
// nuværende, så en gendannelse kan fortrydes — den står også på listen.

const DK_DATO = { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' };
const DK_KL = { hour: '2-digit', minute: '2-digit' };

function backupTidspunkt(iso) {
    const d = new Date(iso);
    const dato = d.toLocaleDateString('da-DK', DK_DATO);
    return `${dato.charAt(0).toUpperCase()}${dato.slice(1)} kl. ${d.toLocaleTimeString('da-DK', DK_KL)}`;
}

function backupStoerrelse(bytes) {
    return bytes >= 1048576
        ? `${(bytes / 1048576).toLocaleString('da-DK', { maximumFractionDigits: 1 })} MB`
        : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function loadAutoBackups() {
    let data;
    try {
        data = await api.request('/backup/automatisk', {}, 1);
    } catch (err) {
        return; // fx ingen fuld adgang — knapperne giver selv besked
    }
    if (!data.aktiv) {
        document.getElementById('autoBackupInfo').textContent = 'Automatisk backup er ikke slået til her — kun på klubbernes egne adresser.';
        return;
    }

    const naeste = data.naeste ? backupTidspunkt(data.naeste).toLowerCase() : null;
    document.getElementById('autoBackupInfo').textContent =
        `Der tages automatisk en backup hver mandag kl. 02.00, og de ${data.behold} nyeste gemmes.`
        + (naeste ? ` Næste: ${naeste}.` : '');
    document.getElementById('restoreAdvarsel').textContent =
        'Gendannelse overskriver alle nuværende data. Lige før gemmes en backup af det nuværende ("Før gendannelse"), så det kan fortrydes. Adgangslinks og admin-logins røres ikke.';

    if (!data.backups.length) {
        document.getElementById('autoBackupInfo').textContent += ' Der er ingen endnu — den første tages på mandag.';
        return;
    }
    const tabel = document.getElementById('autoBackupList');
    tabel.hidden = false;
    tabel.tBodies[0].replaceChildren(...data.backups.map(b => {
        const raekke = document.createElement('tr');
        raekke.innerHTML = `
            <td data-navn="Taget">${backupTidspunkt(b.tidspunkt)}</td>
            <td data-navn="Type">${b.type === 'auto' ? 'Ugentlig backup' : 'Før gendannelse'}</td>
            <td data-navn="Størrelse">${backupStoerrelse(b.stoerrelse)}</td>
            <td class="am-knapper">
                <button class="btn-secondary btn-sm" data-handling="hent">Hent</button>
                <button class="btn-danger btn-sm" data-handling="gendan">Gendan …</button></td>`;
        raekke.querySelector('[data-handling="hent"]').addEventListener('click', async (e) => {
            e.target.disabled = true;
            try { await hentBackupFil(`/api/backup/automatisk/${encodeURIComponent(b.fil)}`); }
            catch (err) { showMessage('Fejl', 'Backuppen kunne ikke hentes: ' + err.message); }
            finally { e.target.disabled = false; }
        });
        raekke.querySelector('[data-handling="gendan"]').addEventListener('click', () => gendanAutoBackup(b));
        return raekke;
    }));
}

async function gendanAutoBackup(b) {
    const ok = await showConfirmTekst(
        'Gendan backup?',
        `Alle klubbens nuværende data erstattes med backuppen fra ${backupTidspunkt(b.tidspunkt).toLowerCase()} (adgangslinks og admin-logins bevares). Skriv GENDAN for at fortsætte.`,
        'GENDAN',
        'Gendan'
    );
    if (!ok) return;
    showMessage('Gendanner...', 'Et øjeblik — klubbens data gendannes.');
    const okBtn = document.getElementById('messageOkBtn');
    okBtn.style.display = 'none';
    try {
        const data = await api.request(`/backup/automatisk/${encodeURIComponent(b.fil)}/gendan`,
            { method: 'POST', timeout: 120000 }, 1);
        okBtn.style.display = '';
        visGendannelsesResultat(data);
    } catch (err) {
        okBtn.style.display = '';
        showMessage('Fejl', 'Gendannelse fejlede: ' + err.message);
    }
}

function visGendannelsesResultat(data) {
    const rows = Object.entries(data.restored)
        .map(([t, n]) => `${t}: ${n} rækker`)
        .join('\n');
    const fortryd = data.foerGendannelse
        ? '\n\nDet, der var før, er gemt som "Før gendannelse" under Backup.'
        : '';
    showMessage('Gendannelse fuldført', `Data er gendannet.\n\n${rows}\nBilleder: ${data.files}${fortryd}`, true);
}

let restoreFile = null;

function onRestoreFileChosen(e) {
    restoreFile = e.target.files[0] || null;
    const info = document.getElementById('restoreFileInfo');
    info.hidden = !restoreFile;
    if (restoreFile) info.querySelector('span').textContent = `Valgt fil: ${restoreFile.name} (${backupStoerrelse(restoreFile.size)})`;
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

async function doRestore() {
    if (!restoreFile) return;
    if (!await showConfirmTekst('Gendan fra fil?',
        `Alle klubbens nuværende data erstattes med indholdet af ${restoreFile.name} (adgangslinks og admin-logins bevares). Skriv GENDAN for at fortsætte.`,
        'GENDAN', 'Gendan')) return;

    const btn = document.getElementById('restoreBtn');
    btn.disabled = true;
    btn.textContent = 'Gendanner...';
    try {
        const token = api.token || sessionStorage.getItem('authToken');
        const form = new FormData();
        form.append('backup', restoreFile);

        const res = await fetch('/api/backup/restore', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: form
        });
        const data = await uploadSvar(res);
        if (!res.ok) throw new Error(data.error || res.statusText);

        visGendannelsesResultat(data);
    } catch (err) {
        showMessage('Fejl', 'Gendannelse fejlede: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Gendan nu';
    }
}

// Nulstiller knapperne efter en bekræftelse (showConfirm låner samme overlay)
function resetMessageButtons() {
    const okBtn = document.getElementById('messageOkBtn');
    okBtn.textContent = 'OK';
    okBtn.className = 'btn-primary';
    const cancelBtn = document.getElementById('messageCancelBtn');
    cancelBtn.style.display = 'none';
    cancelBtn.onclick = null;
}

// Bekræftelse med Annuller + en farlig knap. Giver true, hvis brugeren bekræfter.
function showConfirm(title, text, confirmLabel) {
    return new Promise(resolve => {
        document.getElementById('messageTitle').textContent = title;
        document.getElementById('messageText').textContent = text;
        const okBtn = document.getElementById('messageOkBtn');
        const cancelBtn = document.getElementById('messageCancelBtn');
        okBtn.textContent = confirmLabel;
        okBtn.className = 'btn-danger';
        cancelBtn.style.display = '';
        const done = answer => {
            hideMessage();
            resetMessageButtons();
            resolve(answer);
        };
        okBtn.onclick = () => done(true);
        cancelBtn.onclick = () => done(false);
        document.getElementById('messageOverlay').style.display = 'flex';
    });
}

// Bekræftelse, hvor brugeren skal skrive et ord (fx GENDAN), før den farlige
// knap virker. Giver true, hvis brugeren bekræfter.
async function showConfirmTekst(title, text, ord, confirmLabel) {
    const felt = document.createElement('input');
    felt.type = 'text';
    felt.className = 'bekraeft-tekst';
    felt.autocomplete = 'off';
    felt.setAttribute('aria-label', `Skriv ${ord}`);
    felt.placeholder = ord;
    document.getElementById('messageText').after(felt);
    const okBtn = document.getElementById('messageOkBtn');
    const tjek = () => { okBtn.disabled = felt.value.trim().toUpperCase() !== ord; };
    felt.addEventListener('input', tjek);
    const svar = showConfirm(title, text, confirmLabel);
    tjek();
    felt.focus();
    const ok = await svar;
    felt.remove();
    okBtn.disabled = false;
    return ok;
}

function showMessage(title, text, requireReload = false) {
    const overlay = document.getElementById('messageOverlay');
    document.getElementById('messageTitle').textContent = title;
    document.getElementById('messageText').textContent = text;
    resetMessageButtons();

    const okBtn = document.getElementById('messageOkBtn');
    okBtn.onclick = () => {
        hideMessage();
        if (requireReload) {
            location.reload();
        }
    };

    overlay.style.display = 'flex';
}

function hideMessage() {
    document.getElementById('messageOverlay').style.display = 'none';
}
