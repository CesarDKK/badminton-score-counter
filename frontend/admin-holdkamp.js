// ==================== HOLDKAMP (admin.html#holdkamp, 2026-12) ====================
// De aktive holdkampe som tabel: én linje pr. delkamp, det der skal gøres øverst
// (resultat mangler → venter → i gang → færdig), og stillingen, regeltjekket og
// badmintonplayer.dk til højre. "Ret" folder spillere og resultat ud under linjen.
//
// Siden hentes hvert 3. sekund (showHoldkamp i admin-script.js). Hver linje og
// hvert kort tegnes kun forfra, når det er ændret, og en åben "Ret" røres aldrig —
// så stillingen på de andre baner løber videre, mens man taster et resultat.
// Gem, tildel bane, hent resultat, livescore m.m. ligger stadig i admin-script.js.

// Er "Ny holdkamp" foldet ud, mens der er en holdkamp i gang? null = afgøres af,
// om man er i gang med at udfylde den; true/false = brugeren har selv valgt
let nyHoldkampAaben = null;

// ---- Fælles med Oversigt ----

function holdkampTal(tm) {
    const g = tm.games || [];
    const n = (st) => g.filter(x => x.status === st).length;
    return {
        alle: g.length, faerdige: n('finished'), iGang: n('active'), venter: n('pending'),
        hold1: g.filter(x => x.winner_team === 1).length, hold2: g.filter(x => x.winner_team === 2).length
    };
}

function holdkampStillingHtml(tm) {
    const t = holdkampTal(tm);
    const pct = t.alle ? Math.round(t.faerdige / t.alle * 100) : 0;
    return `<div class="am-stilling"><span>${escapeHtml(tm.team1_name)}</span><b>${t.hold1} – ${t.hold2}</b><span>${escapeHtml(tm.team2_name)}</span></div>
        <div class="am-bar" role="img" aria-label="${t.faerdige} af ${t.alle} kampe færdige"><i style="width:${pct}%"></i></div>`;
}

// ---- Hentning ----

async function loadActiveHoldkamp() {
    // "Hent resultat" på Oversigt bruger de samme handlinger som her — så er det
    // Oversigt, der skal opdateres, og Holdkamps poller må ikke starte
    if (document.getElementById('holdkampSection').style.display === 'none') return ovOpdaterNu();
    try {
        const [teamMatches, allGameStates, settings, activeTournaments] = await Promise.all([
            api.getActiveTeamMatches(),
            api.getAllGameStates(),
            api.getSettings(),
            api.getActiveTournaments()
        ]);
        const blokeret = activeTournaments && activeTournaments.length > 0 ? activeTournaments[0] : null;
        const aktive = blokeret ? [] : (teamMatches || []);
        sidsteHoldkampe = aktive;

        renderHoldkampBlocker(blokeret);
        visNyHoldkampBoks(aktive.length, !!blokeret);

        const t = aktive.length === 1 ? holdkampTal(aktive[0]) : null;
        document.getElementById('holdkampUnder').textContent = t ? `${t.alle} kampe · oprettet ${hkOprettet(aktive[0].created_at)}`
            : aktive.length ? `${aktive.length} holdkampe i gang` : '';

        if (!aktive.length) {
            hkTegn([], [], 0, '');
            stopHoldkampPoll(); // kun score-pollingen — køen med ventende kampe skal blive ved med at tælle ned
            return;
        }

        // Livescore til badmintonplayer.dk: status pr. holdkamp (højst hvert 15. sek.)
        await hentBpLivescoreStatus(aktive);
        startHoldkampPoll(); // står stille, når der ikke var nogen holdkamp
        hkTegn(aktive, allGameStates || [], settings.courtCount || 5, settings.defaultGameMode || '15');
    } catch (error) {
        console.error('Failed to load holdkamp:', error);
    }
}

function hkOprettet(v) {
    const t = AdminHandling.hvornaar(v);
    return t.startsWith('I dag') ? `kl. ${t.slice(6)}` : t.replace(/^I går/, 'i går');
}

// ---- Ny holdkamp: hentning fra badmintonplayer.dk og den tomme formular ----

// Er man i gang med at udfylde, må formularen ikke forsvinde, fordi køen opretter
// en anden holdkamp imens
function nyHoldkampIBrug() {
    const v = (id) => document.getElementById(id).value.trim();
    return !!(v('bpImportUrl') || v('holdkampTeam1Name') || v('holdkampTeam2Name') || v('holdkampFormat'))
        || document.getElementById('bpImportPreview').style.display === 'block'
        || document.getElementById('nyHoldkampBoks').contains(document.activeElement);
}

function visNyHoldkampBoks(antal, blokeret) {
    const boks = document.getElementById('nyHoldkampBoks');
    if (!antal) nyHoldkampAaben = null;
    // Under en turnering kan der ikke oprettes en holdkamp, men et link til en
    // senere kamp kan godt sættes i kø
    const vis = blokeret || !antal || (nyHoldkampAaben ?? nyHoldkampIBrug());
    boks.hidden = !vis;
    document.getElementById('createHoldkampForm').style.display = blokeret ? 'none' : 'block';
    document.getElementById('nyHoldkampBtn').hidden = blokeret || !antal;
    nyHoldkampKnap(vis);
}

function nyHoldkampKnap(vis) {
    const knap = document.getElementById('nyHoldkampBtn');
    knap.setAttribute('aria-expanded', String(vis));
    saetHtml(knap, vis ? 'Skjul ny holdkamp' : `${Ikon('plus')} Ny holdkamp`);
}

function skiftNyHoldkamp() {
    const boks = document.getElementById('nyHoldkampBoks');
    nyHoldkampAaben = boks.hidden;   // det indtastede bliver stående i felterne
    boks.hidden = !nyHoldkampAaben;
    nyHoldkampKnap(nyHoldkampAaben);
    if (nyHoldkampAaben) rulTilNyHoldkamp();
}

function rulTilNyHoldkamp() {
    const blid = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('nyHoldkampBoks').scrollIntoView({ behavior: blid ? 'auto' : 'smooth', block: 'start' });
}

// "+ Ny holdkamp" på Oversigt
async function aabnNyHoldkamp() {
    nyHoldkampAaben = true;
    await showHoldkamp();
    if (sidsteHoldkampe.length) rulTilNyHoldkamp();
}

function renderHoldkampBlocker(activeTournament) {
    const boks = document.getElementById('holdkampBlokering');
    boks.hidden = !activeTournament;
    saetHtml(boks, !activeTournament ? '' : `
        <h3>${Ikon('advarsel')} Der er en turnering i gang</h3>
        <p><strong>${escapeHtml(activeTournament.name)}</strong> skal afsluttes eller slettes, før der kan oprettes en holdkamp.</p>
        ${AdminMenu.maaSe('tournament') ? '<a href="#tournament" class="btn-primary">Gå til Turnering</a>' : ''}`);
}

// ---- Tabellen ----

const hkVist = new Map();      // holdkampens id → holdkampen, som den sidst blev tegnet
function kopierVistHoldkamp(id, knap) { return kopierHoldkamp(hkVist.get(id), knap); }
const hkAaben = new Set();     // delkampe med "Ret" foldet ud

const HK_ORDEN = { mangler: 0, venter: 1, igang: 2, faerdig: 3 };

function hkTilstand(g, states) {
    if (g.status === 'finished') return 'faerdig';
    if (g.status !== 'active') return 'venter';
    return resultatFraBane(g, states.find(c => c.courtId === g.court_number)) ? 'mangler' : 'igang';
}

function hkTegn(teamMatches, states, courtCount, gameMode) {
    const container = document.getElementById('activeHoldkampContainer');
    container.hidden = !teamMatches.length;
    const ids = teamMatches.map(tm => String(tm.id));
    for (const el of [...container.children]) if (!ids.includes(el.dataset.holdkampId)) el.remove();

    // Optagne baner på tværs af ALLE aktive holdkampe
    const optaget = new Set(teamMatches.flatMap(tm => tm.games || [])
        .filter(g => g.status === 'active' && g.court_number).map(g => g.court_number));
    // En afsluttet kamp, som ingen har ryddet på tabletten, optager ikke banen —
    // serveren rydder den, når delkampen tildeles
    for (const c of states) {
        if (c.isActive && !c.matchCompleted && (AdminHandling.spilles(c) || c.timerSeconds > 0)) optaget.add(c.courtId);
    }

    teamMatches.forEach((tm, i) => {
        let blok = container.querySelector(`:scope > [data-holdkamp-id="${tm.id}"]`);
        if (!blok) {
            blok = document.createElement('div');
            blok.className = 'holdkamp-block';
            blok.dataset.holdkampId = tm.id;
            blok.innerHTML = `<div data-del="ny"></div>
                <div class="am-spalter am-spalter--stak">
                    <div class="am-kort hk-tabel-kort"><table class="am-tabel am-tabel--kort hk-tabel"><thead></thead></table></div>
                    <div class="hk-side" data-del="side"><section class="am-kort" data-del="stilling"></section>
                        <section class="am-kort" data-del="regler"></section><section class="am-kort" data-del="bp"></section></div>
                </div>`;
        }
        if (container.children[i] !== blok) container.insertBefore(blok, container.children[i] || null);
        hkTegnHoldkamp(blok, tm, states, optaget, courtCount, gameMode);
    });
}

function hkTegnHoldkamp(blok, tm, states, optaget, courtCount, gameMode) {
    const del = (n) => blok.querySelector(`[data-del="${n}"]`);
    const ny = !!(nyHoldkamp && nyHoldkamp.id === tm.id && Date.now() < nyHoldkamp.til);
    blok.classList.toggle('holdkamp-block--ny', ny);
    saetHtml(del('ny'), ny ? '<div class="holdkamp-oprettet" role="status">✓ Holdkampen er oprettet</div>' : '');

    const tabel = blok.querySelector('.hk-tabel');
    saetHtml(tabel.tHead, `<tr><th>Kamp</th><th>${escapeHtml(tm.team1_name)}</th><th>${escapeHtml(tm.team2_name)}</th><th>Sæt</th><th>Status</th><th><span class="am-kun-laeser">Handlinger</span></th></tr>`);

    const games = tm.games || [];
    const raekker = new Map([...tabel.tBodies].map(b => [Number(b.dataset.delkamp), b]));
    for (const [id, b] of raekker) if (!games.some(g => g.id === id)) { b.remove(); hkAaben.delete(id); }
    for (const g of games) {
        let b = raekker.get(g.id);
        if (!b) {
            b = document.createElement('tbody');
            b.dataset.delkamp = g.id;
            b.innerHTML = '<tr></tr>';
            raekker.set(g.id, b);
            tabel.append(b);
        }
        b._g = g; b._tm = tm; b._gameMode = gameMode;   // til "Ret"
        const tilstand = hkTilstand(g, states);
        b.className = `hk-delkamp hk-delkamp--${tilstand}`;
        // Den valgte bane overlever, at linjen tegnes igen
        const valgt = b.querySelector('select')?.value;
        if (saetHtml(b.rows[0], hkRaekkeHtml(tm, g, tilstand, states, optaget, courtCount)) && valgt) {
            const o = b.querySelector(`select option[value="${valgt}"]`);
            if (o && !o.disabled) o.selected = true;
        }
    }

    // Rækkefølgen: det, der skal gøres, øverst. Den ligger stille, mens man er i
    // gang med en linje — ellers ville den hoppe væk under fingrene.
    const iBrug = games.some(g => hkAaben.has(g.id)) || (tabel.contains(document.activeElement) && document.activeElement.matches('select, input'));
    if (!iBrug) {
        const orden = games.map((g, i) => ({ id: g.id, i, o: HK_ORDEN[hkTilstand(g, states)] }))
            .sort((a, b) => a.o - b.o || a.i - b.i).map(x => raekker.get(x.id));
        if (orden.some((b, i) => tabel.tBodies[i] !== b)) tabel.append(...orden);
    }

    saetHtml(del('stilling'), hkStillingKort(tm, states));
    const regler = renderHoldkampRegelBlok(tm);
    saetHtml(del('regler'), `<h2 class="am-kort__titel">Regeltjek</h2>${regler || `<div class="am-lille">${Ikon('flueben')} Ingen bemærkninger til opstillingen</div>`}`);
    const bp = renderBpLivescoreBlok(tm);
    del('bp').hidden = !bp;
    saetHtml(del('bp'), bp && `<h2 class="am-kort__titel">badmintonplayer.dk</h2>${bp}`);
}

function hkStillingKort(tm, states) {
    hkVist.set(tm.id, tm);
    const t = holdkampTal(tm);
    const mangler = (tm.games || []).filter(g => hkTilstand(g, states) === 'mangler').length;
    const iGang = t.iGang - mangler;
    const linje = [`${t.faerdige} af ${t.alle} færdige`, iGang && `${iGang} i gang`, mangler && `${mangler} mangler resultat`, t.venter && `${t.venter} venter`]
        .filter(Boolean).join(' · ');
    const format = HOLDKAMP_FORMATS[tm.format]?.name || tm.format || '';
    return `<h2 class="am-kort__titel">Stilling<small>${escapeHtml(format)}</small></h2>
        ${holdkampStillingHtml(tm)}
        <div class="am-lille">${linje}</div>
        ${renderHoldkampAabenStatus(tm, states)}
        <label class="toggle-label luft-over-12"><input type="checkbox"${tm.ungdom ? ' checked' : ''} data-skift="skiftHoldkampUngdom(${tm.id}, this)">
            <span class="toggle-text">Ungdomsholdkamp — sendes ikke af sig selv på livestream</span></label>
        <div class="raekke luft-over-12">
            <button data-klik="finishHoldkamp(${tm.id})" class="btn-secondary btn-sm">Afslut holdkamp</button>
            ${t.faerdige ? `<button data-klik="kopierVistHoldkamp(${tm.id}, this)" class="btn-secondary btn-sm">Kopiér resultat</button>` : ''}
            <button data-klik="editHoldkampLogos(${tm.id})" class="btn-secondary btn-sm">Logoer</button>
            <button data-klik="deleteHoldkamp(${tm.id})" class="btn-danger btn-sm">Slet</button>
        </div>`;
}

// Fluebenet "Ungdomsholdkamp" rettet bagefter. Fjernes det, begynder kampene at
// blive sendt af sig selv — så der spørges først
async function skiftHoldkampUngdom(id, felt) {
    const ungdom = felt.checked;
    if (!ungdom && !await BadmintonUtils.confirmDialog('Er alle spillere over 18?',
        'Uden fluebenet sendes holdkampen af sig selv på baner med livestream. Spillere under 18 og deres forældre skal have sagt ja.',
        { okText: 'Ja, fjern fluebenet' })) {
        felt.checked = true;
        return;
    }
    try {
        await api.setTeamMatchYouth(id, ungdom);
    } catch (e) {
        felt.checked = !ungdom;
        showMessage('Fejl', e.message || 'Kunne ikke gemme — prøv igen');
        return;
    }
    await loadActiveHoldkamp();
}

// Sættene fra holdenes side (hold 1 først), også når siderne er byttet på banen
function hkSaet(g, state) {
    if (g.status === 'finished') {
        if (g.set_scores === 'W.O.') return 'W.O.';
        const navn = g.team1_player2 ? `${g.team1_player1 || ''} / ${g.team1_player2}` : (g.team1_player1 || '');
        return orientHistorySetScoreNumbers(g.set_scores, navn).map(s => s.replace('-', '–')).join('<i></i>');
    }
    if (g.status !== 'active' || !state || !state.isActive) return '';
    const { saet, point } = AdminHandling.stilling(state);
    if (!AdminHandling.spilles(state) && !state.matchCompleted) return '';
    const hold1 = [g.team1_player1, g.team1_player2].filter(Boolean);
    const vend = !hold1.includes(state.player1.name) && hold1.includes(state.player2.name);
    return [...saet, point].map(([a, b]) => (vend ? `${b}–${a}` : `${a}–${b}`)).join('<i></i>');
}

function hkRaekkeHtml(tm, g, tilstand, states, optaget, courtCount) {
    const dbl = DOUBLES_CATEGORIES.includes(g.category);
    const navne = (a, b) => (dbl ? [a || '?', b || '?'] : [a || '?']).map(n => escapeHtml(n)).join(' / ');
    const state = g.status === 'active' ? states.find(c => c.courtId === g.court_number) : null;
    const bane = g.court_number ? baneNavnAdmin(g.court_number) : '?';
    const ret = `<button type="button" data-klik="skiftRetDelkamp(${g.id})" aria-expanded="${hkAaben.has(g.id)}" class="btn-secondary btn-sm">${hkAaben.has(g.id) ? 'Luk' : 'Ret'}</button>`;
    let status, knapper = ret;

    if (tilstand === 'mangler') {
        // Spillet færdigt på banen, men resultatet kom aldrig ind (fx mistede tabletten
        // forbindelsen) — så lukker holdkampen aldrig af sig selv
        status = `<span class="maerke maerke--fare">Bane ${bane} · resultat mangler</span>`;
        knapper = `<button type="button" data-klik="meldResultatFraBane(${tm.id}, ${g.id})" class="btn-primary btn-sm">Hent resultat</button>${ret}`;
    } else if (tilstand === 'venter') {
        status = '<span class="maerke maerke--neutral">Afventer</span>';
        // En delt U9-bane giver to valg: 3A og 3B (bane 103) — js/halvbaner.js
        const valg = Halvbaner.baneValg(adminSettings, courtCount).map(({ nr, navn }) =>
            `<option value="${nr}"${optaget.has(nr) ? ' disabled' : ''}>Bane ${navn}${optaget.has(nr) ? ' (optaget)' : ''}</option>`).join('');
        knapper = `<select id="courtSelect_${g.id}" aria-label="Bane" class="admin-input admin-input--sm hk-bane">${valg}</select>
            <button type="button" data-klik="assignCourtToGame(${tm.id}, ${g.id})" class="btn-primary btn-sm">Sæt på bane</button>${ret}`;
    } else if (tilstand === 'igang') {
        status = `<span class="maerke maerke--igang">Bane ${bane} · ${state && (AdminHandling.spilles(state) || state.matchCompleted) ? 'i gang' : 'ikke begyndt'}</span>`;
    } else {
        const wo = g.set_scores === 'W.O.';
        status = `<span class="maerke ${wo ? 'maerke--fare' : 'maerke--vundet'}">✓ ${escapeHtml(g.winner_team === 1 ? tm.team1_name : tm.team2_name)}${wo ? ' (W.O.)' : ''}</span>`;
    }

    const vinder = (hold) => (g.status !== 'finished' ? '' : g.winner_team === hold ? ' hk-vandt' : ' hk-tabte');
    const ens = (tm.games || []).filter(x => x.category === g.category);
    const navn = HoldkampFormater.kategoriNavn(g.category, ens.findIndex(x => x.id === g.id) + 1);
    return `<td class="hk-kamp"><span class="hk-kat${HoldkampFormater.erGoldenSet(g.category) ? ' hk-kat--golden' : ''}">${escapeHtml(navn)}</span></td>
        <td class="hk-navne${vinder(1)}">${navne(g.team1_player1, g.team1_player2)}</td>
        <td class="hk-navne${vinder(2)}">${navne(g.team2_player1, g.team2_player2)}</td>
        <td class="am-tal hk-saet">${hkSaet(g, state)}</td>
        <td class="hk-status">${status}</td>
        <td class="am-knapper">${knapper}</td>`;
}

// ---- "Ret": spillere og resultat foldet ud under linjen ----

function skiftRetDelkamp(gameId) {
    if (hkAaben.has(gameId)) { lukRetDelkamp(gameId); return; }
    const b = document.querySelector(`tbody[data-delkamp="${gameId}"]`);
    if (!b) return;
    hkAaben.add(gameId);
    const tr = document.createElement('tr');
    tr.className = 'hk-ret';
    tr.innerHTML = `<td colspan="6">${hkRetHtml(b._tm, b._g, b._gameMode)}</td>`;
    b.append(tr);
    hkRetKnap(b, true);
    if (matchMedia('(hover: hover)').matches) tr.querySelector('input')?.focus({ preventScroll: true });
    tr.scrollIntoView({ block: 'nearest' });
}

function lukRetDelkamp(gameId) {
    hkAaben.delete(gameId);
    const b = document.querySelector(`tbody[data-delkamp="${gameId}"]`);
    if (!b) return;
    b.querySelector('.hk-ret')?.remove();
    hkRetKnap(b, false);
}

function hkRetKnap(b, aaben) {
    const knap = [...b.rows[0].querySelectorAll('button')].pop();
    if (!knap) return;
    knap.textContent = aaben ? 'Luk' : 'Ret';
    knap.setAttribute('aria-expanded', String(aaben));
    b.rows[0]._html = null;   // linjen er ændret uden om saetHtml
}

function hkRetHtml(tm, g, gameMode) {
    const dbl = DOUBLES_CATEGORIES.includes(g.category);
    const felt = (id, v, tekst) => `<input id="eg_${g.id}_${id}" type="text" value="${escapeHtml(v || '')}" placeholder="${tekst}" aria-label="${tekst}" autocomplete="off" class="admin-input admin-input--sm luft-under-6">`;
    const spillere = g.status === 'finished' ? '' : `
        <div class="formular-boks">
            <div class="hk-ret__titel">Spillere</div>
            <div class="formular-boks__gitter">
                <div><div class="hold-navn hold-navn--1">${escapeHtml(tm.team1_name)}</div>
                    ${felt('t1p1', g.team1_player1, 'Spiller')}${dbl ? felt('t1p2', g.team1_player2, 'Makker') : ''}</div>
                <div><div class="hold-navn hold-navn--2">${escapeHtml(tm.team2_name)}</div>
                    ${felt('t2p1', g.team2_player1, 'Spiller')}${dbl ? felt('t2p2', g.team2_player2, 'Makker') : ''}</div>
            </div>
            <button type="button" data-klik="saveEditGame(${tm.id}, ${g.id}, ${dbl})" class="btn-primary btn-sm">Gem spillere</button>
        </div>`;

    const tal = (g.set_scores && g.set_scores !== 'W.O.')
        ? orientHistorySetScoreNumbers(g.set_scores, g.team1_player2 ? `${g.team1_player1} / ${g.team1_player2}` : g.team1_player1).map(s => s.split('-')) : [];
    const score = (s, hold) => (tal[s - 1] ? escapeHtml(tal[s - 1][hold - 1] || '') : '');
    const wo = g.set_scores === 'W.O.';
    // Golden set spilles som ét sæt (et 3. sæt) — kun ét sæt-felt og vinder efter 1 sæt
    const gs = HoldkampFormater.erGoldenSet(g.category);
    const saetFelt = (s, hold) => `<input id="manualS${s}t${hold}_${g.id}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" placeholder="–" value="${score(s, hold)}"
        aria-label="${gs ? 'Golden set' : `Sæt ${s}`}, ${escapeHtml(hold === 1 ? tm.team1_name : tm.team2_name)}"
        data-tast="kunTal(this); determineHoldkampWinner(${g.id}, '${gameMode}', ${gs ? 1 : 2})" class="saet-felt saet-felt--${hold}">`;
    const vinder = (hold, navn) => `<label class="vinder-valg vinder-valg--${hold}">
        <input type="radio" name="manualWinner_${g.id}" value="${hold}" ${g.winner_team === hold ? 'checked' : ''}> ${escapeHtml(navn)}</label>`;
    const resultat = `
        <div id="manualResult_${g.id}" class="formular-boks" data-wo="${wo}" data-saet="${gs ? 1 : 3}">
            <div class="hk-ret__titel">Resultat</div>
            <div class="saet-felter">${(gs ? [1] : [1, 2, 3]).map(s => `
                <div class="saet-kolonne"><span class="tekst-daempet tekst-lille">${gs ? 'Golden set' : `Sæt ${s}`}</span>
                    <div class="saet-par">${saetFelt(s, 1)}<span class="tekst-daempet">–</span>${saetFelt(s, 2)}</div></div>`).join('')}
            </div>
            <div class="formular-boks__note luft-under-10">${gs ? 'Golden set er ét sæt, spillet som et 3. sæt' : 'Sæt 3 kun, hvis det blev spillet'}</div>
            <div class="raekke luft-under-10"><span class="tekst-daempet tekst-mindre">Vinder</span>${vinder(1, tm.team1_name)}${vinder(2, tm.team2_name)}
                <button type="button" id="woToggle_${g.id}" data-klik="toggleWO(${g.id})" class="btn-secondary btn-sm${wo ? ' er-valgt' : ''}" title="Walkover: kampen blev ikke spillet">W.O.</button></div>
            <button type="button" data-klik="saveManualResult(${tm.id}, ${g.id}, '${gameMode}')" class="btn-primary btn-sm">Gem resultat</button>
        </div>`;
    return `<div class="hk-ret__bokse">${spillere}${resultat}</div>`;
}
