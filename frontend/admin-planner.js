// Badmintonplanner (admin.html#planner): tænd/sluk og status øverst, og under det ét
// emne ad gangen i faner — ugens tidsrum, API-nøgler, testværktøj og kald-log.
// Selve API'et ligger i backend/routes/plannerIntegration.js.

const PL_DAGE = [[1, 'Mandag'], [2, 'Tirsdag'], [3, 'Onsdag'], [4, 'Torsdag'], [5, 'Fredag'], [6, 'Lørdag'], [7, 'Søndag']];
const PL_TIDLIGST = 7 * 60;
const PL_SENEST = 23 * 60;
let plannerCourtCount = 4;
let plannerFane = null;      // 'tidsrum' | 'noegler' | 'test' | 'log'

document.addEventListener('DOMContentLoaded', () => {
    const naar = (id, haendelse, fn) => document.getElementById(id).addEventListener(haendelse, fn);
    naar('plannerFaner', 'click', (e) => {
        const knap = e.target.closest('[data-fane]');
        if (knap) visPlannerFane(knap.dataset.fane);
    });
    naar('plannerNyNoegle', 'submit', (e) => { e.preventDefault(); handleCreatePlannerToken(); });
    naar('savePlannerConfigBtn', 'click', () => savePlannerConfig(false));
    naar('plannerEnabled', 'change', () => savePlannerConfig(true));
    naar('refreshPlannerLogBtn', 'click', loadPlannerLog);
    naar('addPlannerSlotBtn', 'click', addPlannerSlot);
    naar('ptStatusBtn', 'click', () => ptKald('status', null));
    // Dagens resultater (dansk dato) — samme kald som badmintonplanner.dk bruger
    naar('ptResultsBtn', 'click', () => {
        const idag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
        ptKald(`results?date=${idag}`, null);
    });
    naar('ptSendBtn', 'click', () => ptKald('planned-round', ptByg(false)));
    naar('ptClearBtn', 'click', () => ptKald('planned-round', ptByg(true)));
});

async function showPlanner() {
    hideAllSections();
    document.getElementById('plannerSection').style.display = 'block';
    AdminMenu.saetAktiv('planner');
    history.replaceState(null, '', '#planner');

    try { plannerCourtCount = (await api.getSettings()).courtCount || 4; } catch { /* behold det sidste */ }

    // Nøglerne først: tidsrummene har en nøgle-vælger, der skal kende dem
    await loadPlannerTokens();
    await loadPlannerConfig();
    // Uden en nøgle er det dér, man skal begynde
    visPlannerFane(plannerFane || (plannerTokensCache.some(t => t.is_active) ? 'tidsrum' : 'noegler'));
}

function visPlannerFane(fane) {
    plannerFane = fane;
    AdminUI.vaelgFane(document.getElementById('plannerFaner'), fane);
    document.querySelectorAll('#plannerSection [data-planner-fane]').forEach(el => { el.hidden = el.dataset.plannerFane !== fane; });
    if (fane === 'test') renderPlannerTestCourts();
    if (fane === 'log') loadPlannerLog();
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
        `<label><input type="checkbox" class="pl-court" value="${c}" ${courts.has(c) ? 'checked' : ''} data-skift="renderPlannerOverview()"> ${c}</label>`
    ).join('');
    return `
        <tr class="pl-slot">
            <td data-navn="Dag"><select class="pl-slot-day" aria-label="Dag" data-skift="renderPlannerOverview()">${dayOptions}</select></td>
            <td data-navn="Fra"><select class="pl-from" aria-label="Fra" data-skift="renderPlannerOverview()">${plTidOptions(PL_TIDLIGST, PL_SENEST - 15, slot.from || '18:00')}</select></td>
            <td data-navn="Til"><select class="pl-to" aria-label="Til" data-skift="renderPlannerOverview()">${plTidOptions(PL_TIDLIGST + 15, PL_SENEST, slot.to || '20:00')}</select></td>
            <td data-navn="Baner"><div class="pl-courts">${courtBoxes}</div></td>
            <td data-navn="Nøgle"><select class="pl-token" aria-label="Nøgle" data-skift="renderPlannerOverview()">${plTokenOptions(slot.tokenId)}</select></td>
            <td><button type="button" class="pl-slot-del" title="Fjern tidsrum" aria-label="Fjern tidsrum" data-klik="fjernRaekke(this); renderPlannerOverview()">✕</button></td>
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
    document.getElementById('plannerIngenSlots').hidden = slots.length > 0;
    el.hidden = !slots.length;
    if (!slots.length) return;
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
        badge.className = 'maerke maerke--fare';
        badge.textContent = 'Slået fra';
        text.textContent = 'badmintonplanner.dk afvises på alle kald, indtil integrationen slås til.';
    } else if (status.openNow) {
        badge.className = 'maerke maerke--vundet';
        badge.textContent = 'Åbent nu';
        const dele = (status.openSlots || []).map(s =>
            `${plTokenNavn(s.tokenId)} ${s.from.replace(':', '.')}–${s.to.replace(':', '.')} på bane ${s.courts.join(', ')}`);
        text.textContent = dele.length
            ? `Åbent nu: ${dele.join(' · ')}.`
            : `badmintonplanner.dk må sende data nu (${plVindueTekst(status.window)}) til bane ${status.courtsNow.join(', ')}.`;
    } else {
        badge.className = 'maerke maerke--neutral';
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
        showMessage('Opsætningen kunne ikke hentes', err.message);
    }
}

// Tænd/sluk gemmer med de tidsrum, der allerede er gemt: ændringer i tabellen er
// først gældende, når man selv trykker "Gem tidsrum".
async function savePlannerConfig(kunTaendSluk) {
    const kontakt = document.getElementById('plannerEnabled');
    const btn = document.getElementById('savePlannerConfigBtn');
    const config = readPlannerConfig();
    if (kunTaendSluk && plannerGemtSnapshot !== null) config.slots = JSON.parse(plannerGemtSnapshot);
    const daarlig = config.slots.findIndex(s => !s.days.length || !s.courts.length || s.from >= s.to);
    if (daarlig >= 0) {
        const s = config.slots[daarlig];
        const hvorfor = !s.days.length ? 'vælg mindst én ugedag' : !s.courts.length ? 'vælg mindst én bane' : 'sluttid skal være efter starttid';
        if (kunTaendSluk) kontakt.checked = !config.enabled;
        showMessage('Tidsrummene er ikke gemt', `Linje ${daarlig + 1}: ${hvorfor}.`);
        return;
    }
    btn.disabled = true;
    try {
        const saved = await api.savePlannerConfig(config);
        plannerGemtSnapshot = JSON.stringify(config.slots);
        renderPlannerStatus(saved.status);
        AdminUI.kvittering(!kunTaendSluk ? 'Tidsrummene er gemt' : config.enabled ? 'Integrationen er slået til' : 'Integrationen er slået fra');
    } catch (err) {
        if (kunTaendSluk) kontakt.checked = !config.enabled;
        showMessage('Det blev ikke gemt', err.message);
    } finally {
        plUpdateSaveState(); // grå igen efter gem; aktiv igen hvis gem fejlede
    }
}

async function loadPlannerTokens() {
    try {
        plannerTokensCache = await api.getPlannerTokens() || [];
    } catch (err) {
        document.getElementById('plannerTokensList').innerHTML = `<p class="tekst-fare">Nøglerne kunne ikke hentes: ${escapeHtml(err.message)}</p>`;
        return;
    }
    renderPlannerTokens(plannerTokensCache);
    // Nøgle-vælgerne i tidsrummene skal kende nye/tilbagekaldte nøgler
    document.querySelectorAll('#plannerSlotsBody .pl-token').forEach(sel => {
        sel.innerHTML = plTokenOptions(sel.value === '' ? null : Number(sel.value));
    });
    renderPlannerOverview();
}

function kopierPlannerLink(knap) { return copyLink(knap.parentElement.querySelector('input').value, knap); }

function renderPlannerTokens(tokens) {
    const listEl = document.getElementById('plannerTokensList');
    const url = `${window.location.origin}/api/integrations/planned-round`;
    ptFillTokens(tokens);
    if (!tokens.length) {
        listEl.innerHTML = '<p class="am-lille">Ingen nøgle endnu. Opret én, og sæt den ind i badmintonplanner.dk.</p>';
        return;
    }
    const kopi = (navn, vaerdi) => `
        <div class="am-linje">
            <label class="am-felt">${navn}<input type="text" readonly value="${escapeHtml(vaerdi)}" data-klik="markerTekst(this)"></label>
            <button type="button" class="btn-secondary btn-sm" data-klik="kopierPlannerLink(this)">Kopiér</button>
        </div>`;
    listEl.innerHTML = tokens.map(t => `
        <div class="pl-noegle${t.is_active ? '' : ' pl-noegle--lukket'}">
            <div class="pl-noegle__top">
                <div><strong>${escapeHtml(t.name)}</strong> ${t.is_active ? '' : '<span class="maerke maerke--neutral">Tilbagekaldt</span>'}
                    <div class="am-lille">Oprettet ${new Date(t.created_at).toLocaleDateString('da-DK')} · sidst brugt: ${t.last_used_at ? escapeHtml(AdminHandling.hvornaar(t.last_used_at)) : 'aldrig'}</div></div>
                ${t.is_active ? `<button type="button" class="btn-danger btn-sm" data-klik="handleRevokePlannerToken(${t.id})">Tilbagekald …</button>`
        : `<button type="button" class="btn-danger btn-sm" data-klik="handlePermanentDeletePlannerToken(${t.id})">Slet …</button>`}
            </div>
            ${t.is_active ? kopi('Adresse', url) + kopi('Nøgle', t.token) : ''}
        </div>`).join('');
}

async function handleCreatePlannerToken() {
    const nameEl = document.getElementById('plannerTokenName');
    const btn = document.getElementById('createPlannerTokenBtn');
    const name = nameEl.value.trim();
    if (!name) { showMessage('Mangler navn', 'Giv nøglen et navn, fx "Træningsaftener".'); return; }
    btn.disabled = true;
    try {
        await api.createPlannerToken(name);
        nameEl.value = '';
        await loadPlannerTokens();
        AdminUI.kvittering('Nøglen er oprettet — kopiér adresse og nøgle ind i badmintonplanner.dk');
    } catch (err) {
        showMessage('Nøglen blev ikke oprettet', err.message);
    } finally {
        btn.disabled = false;
    }
}

function plannerNoegleNavn(id) {
    const t = (plannerTokensCache || []).find(x => x.id === id);
    return t && t.name ? `"${t.name}"` : '';
}

async function handleRevokePlannerToken(id) {
    if (!await BadmintonUtils.confirmDialog('Tilbagekald API-nøgle',
        `Nøglen ${plannerNoegleNavn(id)} tilbagekaldes: badmintonplanner.dk mister adgang med den med det samme. Du kan oprette en ny nøgle bagefter.`,
        { danger: true, okText: 'Tilbagekald' })) return;
    try { await api.revokePlannerToken(id); await loadPlannerTokens(); }
    catch (err) { showMessage('Fejl', err.message); }
}

async function handlePermanentDeletePlannerToken(id) {
    if (!await BadmintonUtils.confirmDialog('Slet nøgle',
        `Nøglen ${plannerNoegleNavn(id)} slettes permanent.`, { danger: true, okText: 'Slet' })) return;
    try { await api.permanentlyDeletePlannerToken(id); await loadPlannerTokens(); }
    catch (err) { showMessage('Fejl', err.message); }
}

async function loadPlannerLog() {
    const panel = document.getElementById('plannerLogPanel');
    panel.innerHTML = '<p class="tekst-daempet">Indlæser…</p>';
    try {
        const rows = await api.getPlannerLog(100);
        renderPlannerLog(rows);
    } catch (err) {
        panel.innerHTML = `<p class="tekst-fare">Loggen kunne ikke hentes: ${escapeHtml(err.message)}</p>`;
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
            resultat = `<details><summary>${t.shown} vist · ${t.cleared} ryddet · ${t.rejected} afvist</summary><div class="pl-detaljer">${detaljer}</div></details>`;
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
            <td class="${ok ? 'tekst-daempet' : 'tekst-fare'}">${escapeHtml(r.error_text || '')}</td>
        </tr>`;
    }).join('');
    panel.innerHTML = `
        <table class="am-tabel am-tabel--taet pl-log">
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
function ptFillTokens(tokens) {
    const sel = document.getElementById('ptToken');
    if (!sel) return;
    const aktive = (tokens || []).filter(t => t.is_active);
    sel.innerHTML = aktive.length
        ? aktive.map(t => `<option value="${escapeHtml(t.token)}">${escapeHtml(t.name)}</option>`).join('')
        : '<option value="">Ingen aktiv nøgle — opret én under API-nøgler</option>';
}

function renderPlannerTestCourts() {
    const body = document.getElementById('ptCourts');
    if (!body || body.children.length) return; // behold brugerens indtastning
    body.innerHTML = Array.from({ length: plannerCourtCount }, (_, i) => {
        const n = i + 1;
        const d = PT_NAVNE[i % PT_NAVNE.length];
        const inp = (cls, val, ph) => `<input type="text" class="${cls}" value="${escapeHtml(val)}" placeholder="${ph}">`;
        return `
        <tr data-court="${n}">
            <td><label class="pl-bane">
                <input type="checkbox" class="pt-on" ${n <= 3 ? 'checked' : ''}> Bane ${n}
            </label></td>
            <td data-navn="Side 1">${inp('pt-s1', d[0], 'Navn / Makker')}</td>
            <td data-navn="Side 2">${inp('pt-s2', d[1], 'Navn / Makker')}</td>
            <td data-navn="Udskiftere">${inp('pt-subs', d[2], 'Navn, Navn')}</td>
            <td data-navn="Note">${inp('pt-note', d[3], 'fx Halvbane')}</td>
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
    out.hidden = false;
    if (!token) { out.innerHTML = '<span class="pl-status-err">Opret først en nøgle under API-nøgler.</span>'; return; }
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
    return `<div class="pl-rul luft-over-8">
            <table class="am-tabel am-tabel--taet">
                <thead><tr><th>Bane</th><th>Runde</th><th>Side 1</th><th>Side 2</th><th>Sæt</th><th>Status</th><th>Vinder</th><th>Kilde</th><th>Kl.</th></tr></thead>
                <tbody>${raekker}</tbody>
            </table>
        </div>
        <details class="luft-over-8"><summary>Vis JSON (som badmintonplanner.dk får det)</summary>
            <pre class="pl-json">${escapeHtml(JSON.stringify(data, null, 2))}</pre>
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

