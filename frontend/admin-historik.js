// Kamphistorik (admin.html#history): enkelte kampe, holdkampe og turneringer som
// tabeller. En kamp rettes i linjen under den. Adgangen til siden er 'history';
// turneringskampe kan kun rettes med adgang til Turnering, og holdkampe kun overføres
// med adgang til Holdkamp — ellers vises knapperne ikke.
// Bruger orientHistorySetScoreNumbers, varighedFra, showMessage og turneringens
// resultatformular fra admin-script.js.

let activeHistoryTab = 'single';
const HISTORIK_SIDE = 50;                  // enkelte kampe pr. "Vis flere"
let historikVis = HISTORIK_SIDE;
let historikSoeg = '';
let historikBane = 'all';
let allMatchesData = [];                   // enkelte kampe, nyeste først
let sidsteHoldkampHistorik = [];
let sidsteTurneringHistorik = [];          // "Ret" i en turnering slår op her (aktive + afsluttede)
// Grupper, brugeren selv har foldet ud eller sammen (overlever genoptegning):
// 'h12' = holdkamp 12, 't5' = turnering 5 → true/false
const historikFoldet = new Map();

const HISTORIK = {
    single: {
        hent: hentEnkelteKampe, tegn: visEnkelteKampe, antal: () => allMatchesData.length,
        slet: () => api.deleteAllMatchHistory(),
        sletTekst: 'alle enkelte kampe', bevares: '', tom: 'Ingen kampe endnu. De kommer her, når en kamp på en bane er færdig.'
    },
    team: {
        hent: hentHoldkampHistorik, tegn: visHoldkampHistorik, antal: () => sidsteHoldkampHistorik.length,
        slet: () => api.deleteAllTeamMatches(),
        sletTekst: 'alle afsluttede holdkampe og deres kampe', bevares: ' Holdkampe i gang bevares.', tom: 'Ingen afsluttede holdkampe endnu.'
    },
    tournament: {
        hent: hentTurneringHistorik, tegn: visTurneringHistorik, antal: () => historikTurneringer().length,
        slet: () => api.deleteAllTournaments(),
        sletTekst: 'alle afsluttede turneringer og deres kampe', bevares: ' Turneringer i gang bevares.', tom: 'Ingen afsluttede turneringskampe endnu.'
    },
    // Tal på tværs af de tre andre — har intet at søge i, eksportere eller slette
    baner: { hent: hentBaneforbrug, tegn: visBaneforbrug, antal: () => 0 }
};

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('#historikFaner [data-fane]').forEach(k =>
        k.addEventListener('click', () => switchHistoryTab(k.dataset.fane)));
    document.getElementById('matchSearchInput').addEventListener('input', (e) => {
        historikSoeg = e.target.value.trim().toLowerCase();
        historikVis = HISTORIK_SIDE;
        HISTORIK[activeHistoryTab].tegn();
    });
    document.getElementById('courtFilterSelect').addEventListener('change', (e) => {
        historikBane = e.target.value;
        historikVis = HISTORIK_SIDE;
        visEnkelteKampe();
    });
    document.getElementById('deleteAllMatchHistoryBtn').addEventListener('click', deleteAllMatchHistory);
    const eksport = document.getElementById('historikEksportBtn');
    eksport.addEventListener('click', () => eksporterHistorik(activeHistoryTab, eksport));

    // Tabellerne tegnes om hele tiden, så knapperne lyttes der efter ét sted
    const liste = document.getElementById('historikListe');
    liste.addEventListener('click', (e) => {
        const knap = e.target.closest('[data-hi]');
        if (!knap) return;
        const id = Number(knap.dataset.id);
        if (knap.dataset.hi === 'ret') toggleHistorikRet(id);
        else if (knap.dataset.hi === 'seddel') visDommerseddel(knap.dataset.kilde, id, knap);
        else if (knap.dataset.hi === 'slet') sletHistorikKamp(id);
        else if (knap.dataset.hi === 'gem') gemHistorikRet(id);
        else if (knap.dataset.hi === 'wo') toggleHistorikWO();
        else if (knap.dataset.hi === 'kopier-holdkamp') kopierHoldkamp(sidsteHoldkampHistorik.find(t => t.id === id), knap);
        else if (knap.dataset.hi === 'kopier-opsamling') kopierOpsamling(id, knap);
        else if (knap.dataset.hi === 'flere') { historikVis += HISTORIK_SIDE; visEnkelteKampe(); }
    });
    liste.addEventListener('change', (e) => {
        if (e.target.id === 'bfFra' || e.target.id === 'bfTil') { baneforbrugPeriode[e.target.id === 'bfFra' ? 'fra' : 'til'] = e.target.value; hentHistorikFane('baner'); }
    });
    // toggle bobler ikke — capture
    liste.addEventListener('toggle', (e) => {
        if (e.target.dataset && e.target.dataset.gruppe) historikFoldet.set(e.target.dataset.gruppe, e.target.open);
    }, true);
});

async function showMatchHistory() {
    hideAllSections();
    document.getElementById('matchHistorySection').style.display = 'block';
    AdminMenu.saetAktiv('history');
    history.replaceState(null, '', '#history');
    // Alle tre hentes, så fanerne viser, hvor der er noget
    await Promise.all(Object.keys(HISTORIK).filter((f) => f !== 'baner' || activeHistoryTab === 'baner').map(hentHistorikFane));
}

async function hentHistorikFane(fane) {
    try {
        await Promise.all([HISTORIK[fane].hent(), fane === 'baner' ? null : hentSedler()]);
        const antal = document.querySelector(`#historikFaner [data-fane="${fane}"] .am-antal`);
        if (antal) antal.textContent = HISTORIK[fane].antal().toLocaleString('da-DK');
        if (fane === activeHistoryTab) HISTORIK[fane].tegn();
    } catch (error) {
        console.error('Kamphistorikken kunne ikke hentes:', error);
        if (fane === activeHistoryTab) historikBesked('Kamphistorikken kunne ikke hentes. Tjek forbindelsen, og prøv igen.', true);
    }
}

// ==================== Dommersedler (js/dommerseddel.js) ====================

let historikSedler = { enkelt: new Set(), holdkamp: new Set(), turnering: new Set() };
let sedlerHentes = null;

// De tre faner hentes samtidig: én forespørgsel til dem alle. Uden svar vises
// historikken bare uden knapperne
function hentSedler() {
    if (!sedlerHentes) {
        sedlerHentes = api.request('/match-history/sedler')
            .then((r) => { for (const k of Object.keys(historikSedler)) historikSedler[k] = new Set(r[k]); })
            .catch((e) => console.error('Dommersedlerne kunne ikke hentes:', e))
            .finally(() => { sedlerHentes = null; });
    }
    return sedlerHentes;
}

const seddelKnap = (kilde, id) => (historikSedler[kilde].has(id)
    ? `<button type="button" class="btn-secondary btn-sm" data-hi="seddel" data-kilde="${kilde}" data-id="${id}">Dommerseddel</button>` : '');

async function visDommerseddel(kilde, id, knap) {
    knap.disabled = true;
    try {
        const k = await api.request(`/match-history/seddel/${kilde}/${id}`);
        const slut = k.slut ? new Date(k.slut) : null;
        const kategori = kilde === 'holdkamp' ? HoldkampFormater.kategoriNavn(k.kamp) : k.kamp;
        const fakta = [k.staevne, kategori, k.bane != null && `Bane ${Halvbaner.banenavn(k.bane, null)}`,
            slut && slut.toLocaleString('da-DK', { dateStyle: 'long', timeStyle: 'short' }), k.varighed && `Varighed ${k.varighed}`].filter(Boolean);
        const hold = (n) => k.seddel.navne[n].filter(Boolean).join(' & ');
        const v = document.createElement('dialog');
        v.className = 'ds-vindue';
        v.setAttribute('aria-labelledby', 'dsTitel');
        v.innerHTML = `<div class="ds-top"><div><h2 id="dsTitel">${escapeHtml(hold(0))} – ${escapeHtml(hold(1))}</h2>
                <p class="am-lille">${fakta.map((f) => escapeHtml(String(f))).join(' · ')}</p></div>
                <div class="ds-knapper"><button type="button" class="btn-secondary btn-sm" data-ds="udskriv">Udskriv</button>
                <button type="button" class="btn-secondary btn-sm" data-ds="luk">Luk</button></div></div>
            ${Dommerseddel.rettet(k.seddel, k.set_scores) ? '<p class="tekst-fare">Resultatet i historikken er rettet bagefter. Sedlen viser de point, der blev talt på banen.</p>' : ''}
            ${Dommerseddel.html(k.seddel)}
            <p class="am-lille ds-forklaring">Hver kolonne er en duel. Tallet er vinderens nye point og står ud for den spiller, der server næste gang. S = server først${k.seddel.double ? ', R = modtager først' : ''}.</p>`;
        v.addEventListener('click', (e) => {
            const h = e.target.dataset.ds;
            if (h === 'luk' || e.target === v) v.close();
            if (h === 'udskriv') window.print();
        });
        v.addEventListener('close', () => { document.body.classList.remove('ds-udskriv'); v.remove(); knap.focus(); });
        document.body.append(v);
        document.body.classList.add('ds-udskriv');
        v.showModal();
    } catch (error) {
        console.error('Dommersedlen kunne ikke vises:', error);
        showMessage('Dommerseddel', error.status === 404 ? 'Der er ingen dommerseddel for kampen.' : 'Dommersedlen kunne ikke hentes. Tjek forbindelsen, og prøv igen.');
    } finally {
        knap.disabled = false;
    }
}

function switchHistoryTab(fane) {
    activeHistoryTab = fane;
    AdminUI.vaelgFane(document.getElementById('historikFaner'), fane);
    document.getElementById('courtFilterSelect').hidden = fane !== 'single';
    for (const id of ['historikFiltre', 'historikSlet', 'historikEksportBtn']) document.getElementById(id).hidden = fane === 'baner';
    document.getElementById('matchSearchInput').placeholder = fane === 'single' ? 'Søg efter spiller'
        : fane === 'team' ? 'Søg efter hold eller spiller' : 'Søg efter spiller, række eller turnering';
    HISTORIK[fane].tegn();
    hentHistorikFane(fane);
}

function historikBesked(tekst, fejl = false) {
    const p = document.createElement('p');
    p.className = fejl ? 'tekst-fare' : 'am-lille';
    p.textContent = tekst;
    document.getElementById('historikListe').replaceChildren(p);
}

// "21-9" → "21–9", altid med vinderens/venstre sides point først
const historikSaet = (saet) => `<span class="am-tal">${saet.map(s => escapeHtml(s.replace('-', '–'))).join('<i></i>')}</span>`;

function historikSlut(dato) {
    const d = new Date(dato);
    if (isNaN(d)) return '';
    const iAar = d.getFullYear() === new Date().getFullYear();
    const dag = d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short', ...(iAar ? {} : { year: 'numeric' }) });
    return `${dag} <span class="am-antal">${d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}</span>`;
}

// ==================== Enkelte kampe ====================

async function hentEnkelteKampe() {
    // Hele historikken i sider a 1000 (serverens loft pr. kald), så søgning og filter
    // dækker alt. Loft på 20.000 kampe mod en løbsk løkke.
    const antalPrSide = 1000;
    const alle = [];
    for (let offset = 0; offset < 20000; offset += antalPrSide) {
        const side = await api.getAllMatchHistory(antalPrSide, offset);
        alle.push(...side);
        if (side.length < antalPrSide) break;
    }
    allMatchesData = alle.sort((a, b) => new Date(b.match_date) - new Date(a.match_date));

    const vaelger = document.getElementById('courtFilterSelect');
    const baner = [...new Set(alle.map(m => m.court_id))].sort((a, b) => a - b);
    vaelger.replaceChildren(new Option('Alle baner', 'all'),
        ...baner.map(b => new Option(`Bane ${Halvbaner.banenavn(b, null)}`, b)));   // 103 = 3B (U9-halvbane)
    vaelger.value = historikBane;
    if (vaelger.value !== historikBane) { historikBane = 'all'; vaelger.value = 'all'; }
}

function visEnkelteKampe() {
    if (activeHistoryTab !== 'single') return;
    if (!allMatchesData.length) return historikBesked(HISTORIK.single.tom);
    const kampe = allMatchesData.filter(m =>
        (!historikSoeg || `${m.winner_name}\n${m.loser_name}`.toLowerCase().includes(historikSoeg))
        && (historikBane === 'all' || m.court_id === Number(historikBane)));
    if (!kampe.length) return historikBesked('Ingen kampe passer til søgningen.');

    const raekker = kampe.slice(0, historikVis).map(m => {
        const wo = m.games_won === 'W.O.' || m.set_scores === 'W.O.';
        const foerTid = String(m.set_scores || '').endsWith(AFSLUTTET_FOER_TID);
        const aaben = historikRetId === m.id;
        return `<tr>
            <td data-navn="Slut">${historikSlut(m.match_date)}</td>
            <td data-navn="Bane">${escapeHtml(Halvbaner.banenavn(m.court_id, null))}</td>
            <td data-navn="Vinder"><strong>${escapeHtml(m.winner_name)}</strong></td>
            <td data-navn="Taber">${escapeHtml(m.loser_name)}</td>
            <td data-navn="Sæt">${wo ? 'W.O.' : historikSaet(orientHistorySetScoreNumbers(m.set_scores, m.winner_name))}${foerTid ? ' <span class="am-antal">før tid</span>' : ''}</td>
            <td data-navn="Varighed" class="am-tal">${escapeHtml(m.duration || '')}</td>
            <td class="am-knapper">${m.id == null ? '' : `${seddelKnap('enkelt', m.id)} <button type="button" class="btn-secondary btn-sm" data-hi="ret" data-id="${m.id}" aria-expanded="${aaben}">${aaben ? 'Luk' : 'Ret'}</button>`}</td>
        </tr>${aaben ? `<tr><td colspan="7">${renderHistorikRetForm(m)}</td></tr>` : ''}`;
    }).join('');
    const flere = kampe.length - historikVis;
    document.getElementById('historikListe').innerHTML = `
        <table class="am-tabel am-tabel--kort hi-tabel">
            <thead><tr><th>Slut</th><th>Bane</th><th>Vinder</th><th>Taber</th><th>Sæt</th><th>Varighed</th><th><span class="am-kun-laeser">Ret</span></th></tr></thead>
            <tbody>${raekker}</tbody>
        </table>
        ${flere > 0 ? `<div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-hi="flere">Vis flere (${flere.toLocaleString('da-DK')})</button></div>` : ''}`;
}

// ---- Ret eller slet én kamp (nr. 48) ----
// Reglerne (15/21, 2 vundne sæt, kun sidste sæt afbrudt, walkover) håndhæves af
// serveren med tællerens egen validering (config/kampResultat.js); her vises bare,
// hvad serveren siger.
let historikRetId = null;   // id på kampen, hvis formular er åben (kun én ad gangen)

function toggleHistorikRet(id) {
    historikRetId = historikRetId === id ? null : id;
    visEnkelteKampe();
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
        data-tast="kunTal(this)">`;
    return `
        <div class="formular-boks formular-boks--advarsel" data-historik-ret="${match.id}" data-wo="${wo}">
            <div class="formular-boks__titel">Ret resultat</div>
            <div class="formular-boks__gitter">
                <label class="am-felt">Side 1
                    <input id="hrNavn1" type="text" maxlength="100" value="${escapeHtml(match.winner_name || '')}"></label>
                <label class="am-felt">Side 2
                    <input id="hrNavn2" type="text" maxlength="100" value="${escapeHtml(match.loser_name || '')}"></label>
            </div>
            <label class="am-felt">Sæt til
                    <select id="hrFormat">
                    <option value="15"${format === '15' ? ' selected' : ''}>15 point</option>
                    <option value="21"${format === '21' ? ' selected' : ''}>21 point</option>
                </select></label>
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
                    <button type="button" id="hrWO" data-hi="wo" class="btn-secondary btn-sm${wo ? ' er-valgt' : ''}">W.O.</button>
                </div>
            </div>
            <div id="hrFejl" class="tekst-fare tekst-lille" role="alert"></div>
            <div class="formular-boks__knapper">
                <button type="button" class="btn-primary btn-sm" data-hi="gem" data-id="${match.id}">Gem resultat</button>
                <button type="button" class="btn-secondary btn-sm" data-hi="ret" data-id="${match.id}">Annuller</button>
                <button type="button" class="btn-danger btn-sm hi-slet" data-hi="slet" data-id="${match.id}">Slet kampen …</button>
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
        visEnkelteKampe();
        AdminUI.kvittering('Resultatet er rettet');
    } catch (error) {
        if (error.status === 422 || error.status === 400) return vis(error.message);
        if (error.status === 404) { historikRetId = null; await hentHistorikFane('single'); return showMessage('Findes ikke', 'Kampen er slettet i mellemtiden.'); }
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
    document.querySelector('#historikFaner [data-fane="single"] .am-antal').textContent = HISTORIK.single.antal().toLocaleString('da-DK');
    visEnkelteKampe();
    AdminUI.kvittering('Kampen er slettet');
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

// ---- Slet hele historikken på den valgte fane ----
async function deleteAllMatchHistory() {
    const fane = activeHistoryTab;
    const { slet, sletTekst, bevares } = HISTORIK[fane];
    const ja = (titel, tekst, okText) => BadmintonUtils.confirmDialog(titel, tekst, { danger: true, okText });
    if (!await ja('Slet historik?', `Du er ved at slette ${sletTekst}.${bevares} Det kan ikke fortrydes.`, 'Fortsæt')) return;
    if (!await ja('Er du helt sikker?', `Nu slettes ${sletTekst} for altid — også fra statistikken.${bevares}`, 'Ja, slet')) return;
    try {
        await slet();
        AdminUI.kvittering('Historikken er slettet');
    } catch (error) {
        console.error('Historikken kunne ikke slettes:', error);
        showMessage('Fejl', 'Historikken kunne ikke slettes. Tjek forbindelsen.');
    }
    await hentHistorikFane(fane);
}

// ==================== Holdkampe og turneringer: en linje pr. stk., kampene foldes ud ====================

function historikGruppe(noegle, aabenFraStart, hoved, indhold) {
    const aaben = historikFoldet.has(noegle) ? historikFoldet.get(noegle) : aabenFraStart;
    return `<details class="hi-gruppe am-fold-ud" data-gruppe="${noegle}"${aaben ? ' open' : ''}>
        <summary>${hoved}</summary>${indhold}</details>`;
}

const historikDato = (d) => new Date(d).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });

// Den ene side af en kamp — vinderen med fed
const historikSide = (navne, vandt) => {
    const tekst = escapeHtml(navne || '?');
    return vandt ? `<strong>${tekst}</strong>` : tekst;
};

async function hentHoldkampHistorik() {
    sidsteHoldkampHistorik = await api.getTeamMatchHistory() || [];
}

function visHoldkampHistorik() {
    if (activeHistoryTab !== 'team') return;
    if (!sidsteHoldkampHistorik.length) return historikBesked(HISTORIK.team.tom);
    const passer = (tm) => !historikSoeg || [tm.team1_name, tm.team2_name,
        ...tm.games.flatMap(g => [g.team1_player1, g.team1_player2, g.team2_player1, g.team2_player2])]
        .some(t => String(t || '').toLowerCase().includes(historikSoeg));
    const fundne = sidsteHoldkampHistorik.filter(passer);
    if (!fundne.length) return historikBesked('Ingen holdkampe passer til søgningen.');

    document.getElementById('historikListe').innerHTML = fundne.map(tm => {
        const sejre = (hold) => tm.games.filter(g => g.winner_team === hold).length;
        const format = HOLDKAMP_FORMATS[tm.format] ? HOLDKAMP_FORMATS[tm.format].name : tm.format;
        const nr = {};
        const raekker = tm.games.map(g => {
            nr[g.category] = (nr[g.category] || 0) + 1;
            const double = DOUBLES_CATEGORIES.includes(g.category);
            const side = (n) => [g[`team${n}_player1`], double && g[`team${n}_player2`]].filter(Boolean);
            const faerdig = g.status === 'finished' && g.winner_team;
            const saet = !faerdig ? '<span class="am-antal">Ikke spillet</span>'
                : g.set_scores === 'W.O.' ? 'W.O.' : historikSaet(orientHistorySetScoreNumbers(g.set_scores, side(1).join(' / ')));
            return `<tr>
                <td><span class="hk-kat">${escapeHtml(HoldkampFormater.kategoriNavn(g.category, nr[g.category]))}</span></td>
                <td data-navn="Hjemme">${historikSide(side(1).join(' & '), g.winner_team === 1)}</td>
                <td data-navn="Ude">${historikSide(side(2).join(' & '), g.winner_team === 2)}</td>
                <td data-navn="Sæt">${saet}</td>
                <td data-navn="Varighed" class="am-tal">${faerdig ? varighedFra(g.started_at, g.finished_at) : ''}</td>
                <td class="am-knapper">${faerdig ? seddelKnap('holdkamp', g.id) : ''}</td>
            </tr>`;
        }).join('');
        // Kladden til badmintonplayer.dk kræver adgang til Holdkamp
        const overfoer = `<div class="am-knaprad hi-overfoer">
            <button type="button" data-hi="kopier-holdkamp" data-id="${tm.id}" class="btn-secondary btn-sm">Kopiér resultat</button>${Number(tm.bp_kladde) && AdminMenu.maaSe('holdkamp')
            ? `<button type="button" data-klik="visBpKladde(${tm.id})" class="btn-secondary btn-sm">Overfør resultater til badmintonplayer.dk</button>` : ''}</div>`;
        return historikGruppe(`h${tm.id}`, false,
            `<strong>${escapeHtml(tm.team1_name)} <span class="am-tal">${sejre(1)}–${sejre(2)}</span> ${escapeHtml(tm.team2_name)}</strong>
             <span class="am-antal">${escapeHtml(format || '')}</span><span class="am-antal hi-dato">${historikDato(tm.created_at)}</span>`,
            `${overfoer}<table class="am-tabel am-tabel--taet am-tabel--kort hi-tabel">
                <thead><tr><th>Kamp</th><th>Hjemme</th><th>Ude</th><th>Sæt</th><th>Varighed</th><th><span class="am-kun-laeser">Dommerseddel</span></th></tr></thead>
                <tbody>${raekker}</tbody></table>`);
    }).join('');
}

// Både turneringer i gang og afsluttede: resultaterne skal kunne ses under et stævne
async function hentTurneringHistorik() {
    const [iGang, afsluttede] = await Promise.all([api.getActiveTournaments(), api.getTournamentHistory()]);
    sidsteTurneringHistorik = [...(iGang || []), ...(afsluttede || [])];
}

// Kun turneringer, hvor der er spillet noget
function historikTurneringer() {
    return sidsteTurneringHistorik.filter(t => (t.matches || []).some(m => m.status === 'finished'));
}

function visTurneringHistorik() {
    if (activeHistoryTab !== 'tournament') return;
    captureTournamentDrafts();
    const turneringer = historikTurneringer();
    if (!turneringer.length) return historikBesked(HISTORIK.tournament.tom);

    // Senest færdige øverst — under et stævne er det de nye resultater, man leder efter
    const faerdigTid = m => (m.finished_at ? new Date(m.finished_at).getTime() : 0) || 0;
    const maaRette = AdminMenu.maaSe('tournament');
    const grupper = turneringer.map(t => {
        const heleTurneringen = !historikSoeg || t.name.toLowerCase().includes(historikSoeg);
        const faerdige = t.matches.filter(m => m.status === 'finished');
        const kampe = faerdige
            .filter(m => heleTurneringen || [m.label, m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2]
                .some(x => String(x || '').toLowerCase().includes(historikSoeg)))
            .sort((a, b) => faerdigTid(b) - faerdigTid(a));
        if (!kampe.length) return '';
        const raekker = kampe.map(m => {
            const side = (n) => [m[`side${n}_player1`], m.doubles && m[`side${n}_player2`]].filter(Boolean);
            const foerTid = String(m.set_scores || '').endsWith(AFSLUTTET_FOER_TID) ? ' <span class="am-antal">før tid</span>' : '';
            const saet = m.set_scores === 'W.O.' ? 'W.O.' : historikSaet(orientHistorySetScoreNumbers(m.set_scores, side(1).join(' / '))) + foerTid;
            // Ret resultatet (nr. 48) — også i en afsluttet turnering. TS-synken rører
            // aldrig en afsluttet kamp, så rettelsen bliver stående.
            const aaben = maaRette && turneringResultatAaben.get(m.id) === 'historik';
            return `<tr>
                <td data-navn="Slut">${m.finished_at ? historikSlut(m.finished_at) : ''}</td>
                <td data-navn="Række">${escapeHtml(m.label || `#${m.match_order}`)}</td>
                <td data-navn="Side 1">${historikSide(side(1).join(' & '), m.winner_team === 1)}</td>
                <td data-navn="Side 2">${historikSide(side(2).join(' & '), m.winner_team === 2)}</td>
                <td data-navn="Sæt">${saet}</td>
                <td data-navn="Varighed" class="am-tal">${varighedFra(m.started_at, m.finished_at)}</td>
                <td class="am-knapper">${seddelKnap('turnering', m.id)} ${maaRette ? `<button type="button" class="btn-secondary btn-sm" data-klik="toggleTurneringResultat(${m.id}, 'historik')" aria-expanded="${aaben}">${aaben ? 'Luk' : 'Ret'}</button>` : ''}</td>
            </tr>${aaben ? `<tr><td colspan="7">${renderTurneringResultatForm(t.id, m, 'historik')}</td></tr>` : ''}`;
        }).join('');
        return historikGruppe(`t${t.id}`, t.status === 'active' || (historikSoeg !== '' && !heleTurneringen),
            `<strong>${escapeHtml(t.name)}</strong>${t.status === 'active' ? '<span class="maerke maerke--igang">I gang</span>' : ''}
             <span class="am-antal">${faerdige.length} af ${t.matches.length} kampe spillet</span><span class="am-antal hi-dato">${historikDato(t.created_at)}</span>`,
            `${opsamlingHtml(t)}<table class="am-tabel am-tabel--taet am-tabel--kort hi-tabel">
                <thead><tr><th>Slut</th><th>Række</th><th>Side 1</th><th>Side 2</th><th>Sæt</th><th>Varighed</th><th><span class="am-kun-laeser">Ret</span></th></tr></thead>
                <tbody>${raekker}</tbody></table>`);
    }).join('');
    if (!grupper) return historikBesked('Ingen turneringskampe passer til søgningen.');
    document.getElementById('historikListe').innerHTML = grupper;
}

// ==================== Kopiér resultat ====================

// Kopierer og viser det på knappen. Uden adgang til udklipsholderen vises teksten, så den kan markeres
async function kopierTilUdklip(tekst, knap) {
    const foer = knap.textContent;
    try {
        await navigator.clipboard.writeText(tekst);
        knap.textContent = 'Kopieret';
        setTimeout(() => { knap.textContent = foer; }, 2000);
    } catch {
        showMessage('Kopiér teksten', tekst);
    }
}

// Også fra siden Holdkamp (admin-holdkamp.js), mens holdkampen er i gang
function kopierHoldkamp(tm, knap) {
    if (!tm) return;
    kopierTilUdklip(HistorikOpsamling.holdkampTekst(tm, {
        kategori: (k, nr) => HoldkampFormater.kategoriNavn(k, nr),
        erDouble: (k) => DOUBLES_CATEGORIES.includes(k),
        saet: orientHistorySetScoreNumbers
    }), knap);
}

// ==================== Opsamling efter en turnering ====================

function opsamlingHtml(t) {
    const o = HistorikOpsamling.turneringOpsamling(t.matches);
    if (o.medTid < 3) return '';   // for lidt til at sige noget
    const m = HistorikOpsamling.minTekst;
    const kl = (x) => new Date(x).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const tal = (navn, vaerdi, note = '') => `<div><dt>${navn}</dt><dd>${vaerdi}${note ? `<small>${note}</small>` : ''}</dd></div>`;
    const v = o.ventetid && o.ventetid.laengste[0];
    return `<details class="hi-opsamling" data-gruppe="o${t.id}"${historikFoldet.get(`o${t.id}`) ? ' open' : ''}>
        <summary>Opsamling: kamptider, forsinkelser og ventetid</summary>
        <dl class="hi-noegletal">
            ${tal('Kamptid i snit', m(o.snit), `${o.medTid} kampe på ${o.baner} ${o.baner === 1 ? 'bane' : 'baner'}`)}
            ${o.forsinkelse ? tal('Forsinkelse i snit', m(o.forsinkelse.snit), `${o.forsinkelse.over15} af ${o.forsinkelse.kampe} over 15 min · størst ${m(o.forsinkelse.stoerst)}`) : ''}
            ${v ? tal('Længste ventetid', m(v.min), `${escapeHtml(v.navn)}, kl. ${kl(v.fra)}–${kl(v.til)}`) : ''}
            ${o.wo || o.foerTid ? tal('Ikke spillet færdig', String(o.wo + o.foerTid), `${o.wo} W.O. · ${o.foerTid} før tid`) : ''}
        </dl>
        <table class="am-tabel am-tabel--taet hi-raekketid">
            <thead><tr><th>Række</th><th>Kampe</th><th>Kamptid i snit</th><th>Længste</th></tr></thead>
            <tbody>${o.raekker.map(r => `<tr><td>${escapeHtml(r.navn)}</td><td class="am-tal">${r.kampe}</td><td class="am-tal">${m(r.snit)}</td><td class="am-tal">${m(r.laengste)}</td></tr>`).join('')}</tbody></table>
        <div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-hi="kopier-opsamling" data-id="${t.id}">Kopiér opsamling</button></div>
    </details>`;
}

function kopierOpsamling(id, knap) {
    const t = sidsteTurneringHistorik.find(x => x.id === id);
    if (t) kopierTilUdklip(HistorikOpsamling.opsamlingTekst(t.name, HistorikOpsamling.turneringOpsamling(t.matches)), knap);
}

// ==================== Baneforbrug ====================

let baneforbrug = null;
const baneforbrugPeriode = { fra: '', til: '' };   // tom = serverens standard, de seneste 90 dage
const UGEDAGE = ['', 'Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];

async function hentBaneforbrug() {
    baneforbrug = await api.getBaneforbrug(baneforbrugPeriode);
}

function visBaneforbrug() {
    if (activeHistoryTab !== 'baner') return;
    if (!baneforbrug) return historikBesked('Henter …');
    const b = baneforbrug;
    const tal = (x) => x.toLocaleString('da-DK', { maximumFractionDigits: 1 });
    const kl = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}.${String(min % 60).padStart(2, '0')}`;
    const felter = `<div class="hi-periode">
        <label>Fra <input type="date" id="bfFra" value="${escapeHtml(b.fra)}"></label>
        <label>Til <input type="date" id="bfTil" value="${escapeHtml(b.til)}"></label></div>`;
    const boks = document.getElementById('historikListe');
    if (!b.kampe) {
        boks.innerHTML = `${felter}<p class="am-lille">Der er ikke talt kampe i perioden.</p>`;
        return;
    }
    // Kun de timer på dagen, hvor der er spillet
    const brugt = [...Array(24).keys()].filter(t => b.ugedage.some(u => u.timer[t] > 0));
    const timer = []; for (let t = brugt[0]; t <= brugt[brugt.length - 1]; t++) timer.push(t);
    const maks = Math.max(...b.ugedage.flatMap(u => u.timer));
    boks.innerHTML = `${felter}
        <p>${b.kampe.toLocaleString('da-DK')} kampe · ${tal(b.banetimer)} banetimer</p>
        <h2 class="am-kort__titel">Baner i brug i gennemsnit<small>pr. ugedag og time</small></h2>
        <div class="hi-varme-rul"><table class="hi-varme">
            <thead><tr><th scope="col">Dag</th>${timer.map(t => `<th scope="col">${t}</th>`).join('')}<th scope="col">Banetimer i alt</th></tr></thead>
            <tbody>${b.ugedage.map(u => `<tr><th scope="row">${UGEDAGE[u.ugedag]}</th>${timer.map(t => {
                const v = u.timer[t];
                return `<td style="--styrke:${maks ? (v / maks).toFixed(2) : 0}" title="${UGEDAGE[u.ugedag]} kl. ${t}–${t + 1}: ${tal(v)} baner i gennemsnit">${v ? tal(v) : ''}</td>`;
            }).join('')}<td class="hi-varme-sum">${u.banetimer ? tal(u.banetimer) : ''}</td></tr>`).join('')}</tbody></table></div>
        <p class="am-lille">2 betyder, at to baner i gennemsnit var i brug den time. Gennemsnittet tager alle dage i perioden med, også dem uden kampe. Kun kampe, der er talt eller tastet på banerne, tæller — træning uden tæller er ikke med.</p>
        <h2 class="am-kort__titel">Dag for dag</h2>
        <table class="am-tabel am-tabel--taet am-tabel--kort">
            <thead><tr><th>Dato</th><th>Kampe</th><th>Baner</th><th>Banetimer</th><th>Tidsrum</th></tr></thead>
            <tbody>${b.dage.slice(0, 200).map(d => `<tr><td data-navn="Dato">${UGEDAGE[((new Date(d.dato + 'T12:00:00').getDay() + 6) % 7) + 1].slice(0, 3)} ${historikDato(d.dato + 'T12:00:00')}</td>
                <td data-navn="Kampe" class="am-tal">${d.kampe}</td><td data-navn="Baner" class="am-tal">${d.baner}</td><td data-navn="Banetimer" class="am-tal">${tal(d.banetimer)}</td><td data-navn="Tidsrum" class="am-tal">${kl(d.fra)}–${kl(d.til)}</td></tr>`).join('')}</tbody></table>`;
}
