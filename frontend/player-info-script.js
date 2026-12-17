// Spillere (player-info.html): søgeliste efter årgang. En spiller tilføjes og rettes
// i skuffen til højre (js/admin-ui.js).
const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);

const AARGANGE = ['U9', 'U11', 'U13', 'U15', 'U17', 'U19', 'U23', 'UNG', 'SEN', 'SEN+30', 'SEN+35', 'SEN+40',
    'SEN+45', 'SEN+50', 'SEN+55', 'SEN+60', 'SEN+65', 'SEN+70', 'SEN+75', 'SEN+80'];

let spillere = [];
let valgtAargang = null;      // null = alle
let redigerer = null;         // spilleren i skuffen; null = en ny

document.addEventListener('DOMContentLoaded', () => {
    // Log ind / log ud
    el('loginBtn').addEventListener('click', handleLogin);
    // keydown (ikke det forældede keypress), så Enter altid udløser login, også når
    // felterne er udfyldt af en password manager
    el('adminPassword').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); handleLogin(); }
    });
    el('logoutBtn').addEventListener('click', handleLogout);

    el('playerAgeGroup').append(...AARGANGE.map(a => new Option(a, a)));
    el('playerSearch').addEventListener('input', visSpillere);
    el('aargange').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-aargang]');
        if (!chip) return;
        valgtAargang = chip.dataset.aargang || null;
        visSpillere();
    });
    el('playersListContainer').addEventListener('click', (e) => {
        const spiller = e.target.closest('[data-spiller]');
        const slet = e.target.closest('[data-slet-aargang]');
        if (spiller) aabnSpiller(spillere.find(s => s.id === Number(spiller.dataset.spiller)));
        else if (slet) sletAargang(slet.dataset.sletAargang);
    });
    el('tilfoejBtn').addEventListener('click', () => aabnSpiller(null));
    el('spillerForm').addEventListener('submit', gemSpiller);
    el('sletSpillerBtn').addEventListener('click', sletSpiller);
    el('spillerLogo').addEventListener('change', visLogo);
    el('playerClub').addEventListener('input', visLogo);

    el('importXmlBtn').addEventListener('click', () => el('xmlFileInput').click());
    el('xmlFileInput').addEventListener('change', importerXml);

    if (api.token && AdminMenu.adgang) showPlayerInfoDashboard();
});

async function handleLogin() {
    const password = el('adminPassword').value;
    if (!password) return showMessage('Fejl', 'Indtast venligst en adgangskode!');
    try {
        await api.login(password);
        showPlayerInfoDashboard();
    } catch (error) {
        console.error('Login fejlede:', error);
        showMessage('Fejl', 'Forkert adgangskode!');
        el('adminPassword').value = '';
    }
}

async function handleLogout() {
    // Klub-subdomæne: til klub-login (brugernavn + kode) i stedet for sidens eget kodeord-login
    if (await api.logoutTilLogin()) return;
    api.logout();
    el('playerInfoDashboard').style.display = 'none';
    el('loginScreen').style.display = 'block';
    el('adminPassword').value = '';
}

async function showPlayerInfoDashboard() {
    el('loginScreen').style.display = 'none';
    el('playerInfoDashboard').style.display = 'block';
    await hentSpillere();
}

// ==================== LISTEN ====================

async function hentSpillere() {
    try {
        spillere = await api.getPlayers();
    } catch (error) {
        console.error('Spillerne kunne ikke hentes:', error);
        el('playersListContainer').innerHTML = '<p class="tekst-fare">Spillerne kunne ikke hentes. Prøv at genindlæse siden.</p>';
        return;
    }
    el('spillerAntal').textContent = spillere.length.toLocaleString('da-DK');
    el('klubliste').replaceChildren(...[...new Set(spillere.map(s => s.club))].sort((a, b) => a.localeCompare(b, 'da')).map(k => new Option(k)));
    visSpillere();
}

const initialer = (navn) => {
    const dele = String(navn || '?').trim().split(/\s+/);
    return (dele[0][0] + (dele.length > 1 ? dele[dele.length - 1][0] : '')).toUpperCase();
};

function visSpillere() {
    const soeg = el('playerSearch').value.trim().toLowerCase();
    const fundet = spillere.filter(s => !soeg || `${s.name}\n${s.club}`.toLowerCase().includes(soeg));
    const grupper = new Map();
    for (const a of [...AARGANGE, ...new Set(spillere.map(s => s.age_group))]) if (!grupper.has(a)) grupper.set(a, []);
    for (const s of fundet) grupper.get(s.age_group).push(s);
    if (valgtAargang && !spillere.some(s => s.age_group === valgtAargang)) valgtAargang = null;

    // Årgangene: tallene følger søgningen
    const chip = (a, navn, antal) => `<button type="button" class="am-chip" data-aargang="${escapeHtml(a)}" aria-pressed="${(valgtAargang || '') === a}">${escapeHtml(navn)}<span>${antal}</span></button>`;
    const brugte = [...grupper.keys()].filter(a => spillere.some(s => s.age_group === a));
    el('aargange').innerHTML = brugte.length > 1
        ? chip('', 'Alle', fundet.length) + brugte.map(a => chip(a, a, grupper.get(a).length)).join('') : '';

    const liste = el('playersListContainer');
    if (!spillere.length) {
        liste.innerHTML = '<p class="am-lille">Ingen spillere endnu. Tilføj den første, eller importér dem fra en turnerings XML-fil.</p>';
        return;
    }
    const vises = [...grupper].filter(([a, l]) => l.length && (!valgtAargang || a === valgtAargang));
    liste.innerHTML = vises.map(([aargang, l]) => `
        <section class="spiller-gruppe">
            <div class="spiller-gruppe__top">
                <h2>${escapeHtml(aargang)}</h2><span class="am-antal">${l.length} ${l.length === 1 ? 'spiller' : 'spillere'}</span>
                ${valgtAargang && !soeg ? `<button type="button" class="btn-danger btn-sm" data-slet-aargang="${escapeHtml(aargang)}">Slet alle i ${escapeHtml(aargang)} …</button>` : ''}
            </div>
            <div class="spillere">${l.map(s => `
                <button type="button" class="spiller" data-spiller="${s.id}"${redigerer && redigerer.id === s.id ? ' aria-current="true"' : ''}>
                    <span class="spiller__initialer" aria-hidden="true">${escapeHtml(initialer(s.name))}</span>
                    <span>${escapeHtml(s.name)}<small>${escapeHtml(s.club)} · ${escapeHtml(s.gender)}</small></span>
                </button>`).join('')}</div>
        </section>`).join('') || '<p class="am-lille">Ingen spillere passer til søgningen.</p>';
}

// ==================== SKUFFEN ====================

let logoer = [];

async function hentLogoer() {
    if (logoer.length) return;
    try { logoer = await api.getPublicLogos(); } catch { logoer = []; }
    el('spillerLogo').replaceChildren(new Option('Automatisk ud fra klubben', ''), new Option('Intet logo', 'none'),
        ...logoer.map(l => new Option(l.club_name, l.id)));
}

// Det logo, der bliver vist: det valgte, eller det, klubnavnet passer til
function visLogo() {
    const valg = el('spillerLogo').value, klub = el('playerClub').value.trim();
    const logo = valg === 'none' ? null
        : valg ? logoer.find(l => String(l.id) === valg)
        : window.LogoMatch.matchLogo(klub, logoer);
    el('spillerLogoImg').hidden = !logo;
    if (logo) el('spillerLogoImg').src = logo.url;
    el('spillerLogoHint').textContent = valg === 'none' ? 'Der vises intet logo'
        : logo ? logo.club_name : klub ? 'Intet logo passer til klubben — vælg et selv' : '';
}

async function aabnSpiller(s) {
    redigerer = s;
    el('spillerForm').reset();
    el('spillerTitel').textContent = s ? 'Ret spiller' : 'Tilføj spiller';
    el('gemSpillerBtn').textContent = s ? 'Gem' : 'Tilføj';
    el('sletSpillerBtn').hidden = !s;
    el('playerName').value = s ? s.name : '';
    el('playerClub').value = s ? s.club : '';
    el('playerGender').value = s ? s.gender : '';
    el('playerAgeGroup').value = s ? s.age_group : (valgtAargang || '');
    visSpillere();
    AdminUI.aabnSkuffe(el('spillerSkuffe'), { vedLuk: () => { redigerer = null; visSpillere(); } });
    if (!s) el('playerName').focus();

    await hentLogoer();
    if (s) {
        const valgte = await api.getPlayerLogos().catch(() => []);
        const eget = valgte.find(p => p.player_name === s.name);
        if (redigerer !== s) return;           // en anden spiller er åbnet imens
        el('spillerLogo').value = eget ? (eget.logo_id === 0 ? 'none' : String(eget.logo_id)) : '';
    }
    visLogo();
}

async function gemSpiller(e) {
    e.preventDefault();
    const s = redigerer;
    const data = {
        name: el('playerName').value.trim(), club: el('playerClub').value.trim(),
        gender: el('playerGender').value, ageGroup: el('playerAgeGroup').value
    };
    if (!data.name || !data.club || !data.gender || !data.ageGroup) return showMessage('Mangler noget', 'Udfyld navn, klub, køn og årgang.');
    const logo = el('spillerLogo').value;
    const knap = el('gemSpillerBtn');
    knap.disabled = true;
    try {
        if (s) await api.updatePlayer(s.id, data);
        else await api.createPlayer(data);

        // Logoet hører til navnet. Tomt = automatisk, så der gemmes intet
        if (logo) await api.setPlayerLogo(data.name, logo === 'none' ? 0 : parseInt(logo, 10));
        else if (s) await api.clearPlayerLogo(data.name);
        // Nyt navn: ryd valget under det gamle, så det ikke ligger tilbage uden en spiller
        if (s && s.name !== data.name) await api.clearPlayerLogo(s.name).catch(() => {});
    } catch (error) {
        console.error('Spilleren kunne ikke gemmes:', error);
        showMessage('Fejl', error.message || 'Spilleren kunne ikke gemmes. Prøv igen.');
        return;
    } finally {
        knap.disabled = false;
    }
    AdminUI.kvittering(s ? `${data.name} er gemt` : `${data.name} er tilføjet`);
    if (s) {
        AdminUI.lukSkuffe(el('spillerSkuffe'));
    } else {
        // Klar til den næste fra samme klub og årgang
        el('playerName').value = '';
        el('spillerLogo').value = '';
        visLogo();
        el('playerName').focus();
    }
    await hentSpillere();
}

async function sletSpiller() {
    const s = redigerer;
    if (!s || !await confirmDialog('Slet spiller?', `${s.name} (${s.club}) slettes fra listen.`, { danger: true, okText: 'Slet' })) return;
    try {
        await api.deletePlayer(s.id);
    } catch (error) {
        console.error('Spilleren kunne ikke slettes:', error);
        return showMessage('Fejl', error.message || 'Spilleren kunne ikke slettes. Prøv igen.');
    }
    AdminUI.lukSkuffe(el('spillerSkuffe'));
    AdminUI.kvittering(`${s.name} er slettet`);
    await hentSpillere();
}

async function sletAargang(aargang) {
    const antal = spillere.filter(s => s.age_group === aargang).length;
    if (!await confirmDialog(`Slet alle i ${aargang}?`, `Alle ${antal} spillere i ${aargang} slettes fra listen. Det kan ikke fortrydes.`, { danger: true, okText: 'Fortsæt' })) return;
    if (!await confirmDialog('Er du helt sikker?', `Nu slettes alle ${antal} spillere i ${aargang} for altid.`, { danger: true, okText: 'Ja, slet' })) return;
    try {
        await api.deletePlayersByAgeGroup(aargang);
        AdminUI.kvittering(`Alle i ${aargang} er slettet`);
    } catch (error) {
        console.error('Årgangen kunne ikke slettes:', error);
        showMessage('Fejl', error.message || 'Spillerne kunne ikke slettes. Prøv igen.');
    }
    await hentSpillere();
}

// ==================== IMPORT FRA XML ====================

// Spillerne i en turnerings XML-fil (TPTournament)
function laesXml(tekst) {
    const xmlDoc = new DOMParser().parseFromString(tekst, 'text/xml');
    if (xmlDoc.querySelector('parsererror')) throw new Error('Filen kunne ikke læses som XML');

    const klubber = {};
    xmlDoc.querySelectorAll('Club').forEach(k => {
        const id = k.getAttribute('clubId'), navn = k.getAttribute('clubName');
        if (id && navn) klubber[id] = navn;
    });

    const fundet = new Map();      // navn + årgang → spiller (samme spiller står i flere rækker)
    xmlDoc.querySelectorAll('TournamentClass').forEach(klasse => {
        const aargang = klasse.getAttribute('ageGroup');
        if (!aargang) return;
        const ageGroup = aargang.replace(/^U0?(\d+)$/, 'U$1');       // U09 → U9
        klasse.querySelectorAll('Player').forEach(p => {
            const fornavn = p.getAttribute('firstName'), efternavn = p.getAttribute('lastName');
            const klub = p.getAttribute('clubId');
            const gender = { M: 'Herre', F: 'Dame' }[p.getAttribute('gender')];
            if (!fornavn || !efternavn || !klub || !gender) return;
            const name = `${fornavn} ${efternavn}`;
            const noegle = `${name}|${ageGroup}`;
            if (!fundet.has(noegle)) fundet.set(noegle, { name, club: klubber[klub] || `Klub ${klub}`, gender, ageGroup });
        });
    });
    if (!fundet.size) throw new Error('Der er ingen spillere i filen');
    return [...fundet.values()];
}

async function importerXml(e) {
    const fil = e.target.files[0];
    e.target.value = '';           // samme fil kan vælges igen
    if (!fil) return;
    const knap = el('importXmlBtn');
    try {
        const nye = laesXml(await fil.text());
        if (!await confirmDialog('Importér spillere?', `${fil.name} har ${nye.length} spillere. Dem, der allerede er på listen, springes over.`, { okText: 'Importér' })) return;
        knap.disabled = true;
        const svar = await api.importPlayers(nye);
        AdminUI.kvittering(svar.message || `${svar.imported} spillere importeret, ${svar.skipped} sprunget over`);
        await hentSpillere();
    } catch (error) {
        console.error('Importen fejlede:', error);
        showMessage('Importen gik galt', error.message);
    } finally {
        knap.disabled = false;
    }
}
