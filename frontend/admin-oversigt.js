// ==================== OVERSIGT (admin.html#oversigt, 2026-12) ====================
// Siden man lander på: "Kræver handling" øverst, et kompakt kort pr. bane, de
// seneste kampe — og til højre holdkamp/turnering, livestream og udstyr. Man ser
// kun det, man har adgang til: AdminMenu.maaSe(side) spørges, FØR noget hentes.
// Hvad der kræver handling, afgøres i js/admin-handling.js (uden DOM, testet).
//
// Klik på en bane åbner skuffen til højre (#editCourtModal): navne, double, 15/21,
// U9-halvbane, turneringskamp, nulstil — og banens seneste kamp.
//
// Banernes stilling hentes hvert 2,5 sekund og ved SSE-puf (startAutoRefresh i
// admin-script.js); resten sjældnere. Et kort tegnes kun forfra, når det er
// ændret, så fokus og markeringer ikke forsvinder.

const OV_KAMPE_MS = 10000;     // holdkampe og turneringsprogram (straks ved SSE 'holdkamp')
const OV_UDSTYR_MS = 30000;    // skærme, livestream, seneste kampe

// Seneste svar. null = ikke hentet endnu (eller ingen adgang)
const ov = {
    states: null, holdkampe: null, turneringer: null, skaerme: null,
    livestream: null, seneste: null, slut: null, kampeHentet: 0, udstyrHentet: 0
};

const ovEsc = (s) => escapeHtml(String(s ?? ''));

// innerHTML kun når noget er ændret — og aldrig mens man er i gang i feltet
function saetHtml(el, html) {
    if (!el || el._html === html) return false;
    const a = document.activeElement;
    if (a && a !== el && el.contains(a) && a.matches('input, select, textarea')) return false;
    el.innerHTML = html;
    el._html = html;
    return true;
}

// ---- Hentning ----

const ovHent = (kald) => kald.catch(e => { console.warn('Oversigt:', e.message); return undefined; });   // behold det sidste

async function ovHentKampe() {
    ov.kampeHentet = Date.now();
    const [holdkampe, turneringer] = await Promise.all([
        ovHent(api.getActiveTeamMatches()), ovHent(api.getTurneringsprogram())
    ]);
    if (holdkampe !== undefined) ov.holdkampe = holdkampe || [];
    if (turneringer !== undefined) ov.turneringer = turneringer || [];
}

async function ovHentUdstyr() {
    ov.udstyrHentet = Date.now();
    const [skaerme, livestream, seneste, slut] = await Promise.all([
        AdminMenu.maaSe('devicetokens') ? ovHent(api.getScreens()) : null,
        AdminMenu.maaSe('livestream') ? ovHent(api.getLivestream()) : null,
        AdminMenu.maaSe('history') ? ovHent(api.getAllMatchHistory(6)) : null,
        ovHent(api.request('/match-history/seneste-slut')),
        hentTabletBatterier()
    ]);
    if (skaerme !== undefined) ov.skaerme = skaerme;
    if (livestream !== undefined) ov.livestream = livestream;
    if (seneste !== undefined) ov.seneste = seneste;
    if (slut !== undefined) ov.slut = slut || {};
}

async function loadCourtOverview() {
    // Polleren kører også, mens en anden del af admin er åben: så holdes kun
    // tallene i menuen ved lige (opdaterHandling)
    const section = document.getElementById('courtOverviewSection');
    if (!section || section.style.display === 'none') return;
    try {
        // courtCount cachet — det ændres sjældent (og et 'settings'-config-event
        // nulstiller cachen). Undgår et getSettings-kald i hvert 2,5s-tick.
        if (_overviewCourtCount == null) _overviewCourtCount = (await api.getSettings()).courtCount;

        const nu = Date.now();
        const venter = [];
        if (nu - ov.kampeHentet > OV_KAMPE_MS) venter.push(ovHentKampe());
        if (nu - ov.udstyrHentet > OV_UDSTYR_MS) venter.push(ovHentUdstyr());
        ov.states = await api.getAllGameStates() || [];
        ovTegn();
        // Resten må ikke holde banernes stilling tilbage
        if (venter.length) { await Promise.all(venter); ovTegn(); }
    } catch (error) {
        console.error('Failed to load court overview:', error);
        // Ingen dialog ved den automatiske opdatering — "Ingen forbindelse" vises øverst
    }
}

// Hent det hele igen nu (efter "Hent resultat" m.m.)
function ovOpdaterNu() {
    ov.kampeHentet = 0;
    return loadCourtOverview();
}

// Tallene i menuen, mens en anden del af admin er åben (hvert 30. sekund)
async function opdaterHandling() {
    if (document.getElementById('courtOverviewSection').style.display !== 'none') return;
    try {
        const [states] = await Promise.all([api.getAllGameStates(), ovHentKampe(), ovHentUdstyr()]);
        ov.states = states || [];
        ovMenuTal(ovPunkter());
    } catch (e) { /* tallet i menuen er en hjælp — prøver igen om lidt */ }
}

// ---- Kræver handling ----

// "DD 1" — nummeret er delkampens plads i sin kategori
function delkampNavn(tm, g) {
    const ens = (tm.games || []).filter(x => x.category === g.category);
    return HoldkampFormater.kategoriNavn(g.category, ens.findIndex(x => x.id === g.id) + 1);
}

function ovPunkter() {
    return AdminHandling.punkter({
        nu: Date.now(), maaSe: AdminMenu.maaSe, baneNavn: baneNavnAdmin,
        states: ov.states, holdkampe: ov.holdkampe, turneringer: ov.turneringer,
        skaerme: ov.skaerme, livestream: ov.livestream,
        tablets: _tabletBatterier.map(b => ({ ...b, alder: batteriAlder(b) })),
        resultatFraBane, delkampNavn,
        goldenSet: (tm) => HoldkampFormater.goldenSetStatus(tm).kraeves
    });
}

function ovMenuTal(punkter) {
    const n = AdminHandling.antal(punkter);
    for (const side of Object.keys(n)) {
        AdminMenu.maerke(side, { antal: n[side], tekst: n[side] === 1 ? '1 ting kræver handling' : `${n[side]} ting kræver handling` });
    }
}

function ovPunktHtml(p) {
    const k = p.knap;
    const knap = !k ? '' : k.hent
        ? `<button type="button" class="btn-secondary btn-sm" data-klik="ovHentResultat(${k.hent[0]}, ${k.hent[1]})">${ovEsc(k.tekst)}</button>`
        : `<a class="btn-secondary btn-sm" href="${k.href}">${ovEsc(k.tekst)}</a>`;
    return `<div class="ov-punkt ov-punkt--${p.slags}">
        <span class="ov-punkt__ikon">${Ikon(p.ikon)}</span>
        <div class="ov-punkt__tekst"><strong>${ovEsc(p.titel)}</strong><small>${ovEsc(p.tekst)}</small></div>
        ${knap}
    </div>`;
}

async function ovHentResultat(tmId, gameId) {
    await meldResultatFraBane(tmId, gameId);
    if (currentEditingCourt != null) visResultatMangler(currentEditingCourt);
}

// ---- Banekortene ----

// Hvad spilles der på banen: { tekst, tmId?, gameId?, mangler }
function ovHvad(n, s) {
    for (const tm of ov.holdkampe || []) {
        const g = (tm.games || []).find(x => x.status === 'active' && x.court_number === n);
        if (g) {
            const punkt = ovSidstePunkter.find(p => p.id === `hk-${g.id}`);
            return { tekst: `Holdkamp · ${delkampNavn(tm, g)}`, hent: punkt ? punkt.knap.hent : null };
        }
        // Resultatet er meldt ind, men kampen står der endnu
        const slut = s.matchCompleted && (tm.games || []).find(x => x.status === 'finished' && x.court_number === n && resultatFraBane(x, s));
        if (slut) return { tekst: `Holdkamp · ${delkampNavn(tm, slut)}` };
    }
    for (const t of ov.turneringer || []) {
        const k = (t.kampe || []).find(x => x.status === 'active' && x.bane === n);
        if (k) return { tekst: k.raekke || 'Turnering', mangler: ovSidstePunkter.some(p => p.id === `tu-${k.id}`) };
    }
    return { tekst: s.planner ? 'Badmintonplanner' : 'Enkelt kamp' };
}
let ovSidstePunkter = [];

// Batteriet på kortet kun, når det er ved at være tomt — resten står i "Udstyr i hallen"
function ovBatteri(n) {
    const b = _tabletBatterier
        .filter(x => x.bane === n && batteriAlder(x) <= BATTERI_GAMMEL_SEK)
        .sort((x, y) => batteriAlder(x) - batteriAlder(y))[0];
    if (!b || b.lader || b.procent > AdminHandling.BATTERI_LAV) return '';
    return `<span class="ov-bane__batteri${b.procent <= 10 ? ' ov-bane__batteri--fare' : ''}" title="${batteriTekst(b)}">${Ikon('batteri')} ${b.procent} %</span>`;
}

function ovBaneHtml(n, s) {
    const navn = baneNavnAdmin(n);
    const knap = `<button type="button" class="ov-bane__nr" data-klik="openEditModal(${n})" aria-label="Bane ${navn}: åbn">Bane ${navn}</button>${u9Maerke(n)}`;
    if (!s || !s.isActive) {
        const slut = ov.slut && ov.slut[n];
        const sidst = !ov.slut ? '' : !slut ? 'Ikke brugt den seneste uge'
            : AdminHandling.hvornaar(slut).startsWith('I dag') ? `Seneste kamp slut kl. ${AdminHandling.hvornaar(slut).slice(6)}` : 'Ikke brugt i dag';
        return `<div class="ov-bane__hoved">${knap}<span class="ov-bane__hvad">Ledig</span>${ovBatteri(n)}</div>
            <div class="ov-bane__ledig"><span>${sidst}</span>
                <button type="button" class="btn-secondary btn-sm" data-klik="openEditModal(${n})">Sæt kamp på</button></div>`;
    }
    const hvad = ovHvad(n, s);
    const { saet, point, foran } = AdminHandling.stilling(s);
    const side = (nr) => {
        const p = s[`player${nr}`], i = nr - 1;
        const navne = [p.name, s.isDoubles ? p.name2 : null].filter(Boolean);
        return `<div class="ov-side${foran === nr ? ' ov-side--foran' : ''}">
            <div class="ov-side__navne">${navne.map(x => `<div title="${ovEsc(x)}">${ovEsc(x)}</div>`).join('')}</div>
            <div class="ov-side__saet">${saet.map(x => (x[i] > x[1 - i] ? `<b>${x[i]}</b>` : `<span>${x[i]}</span>`)).join('')}</div>
            <div class="ov-side__point">${point[i]}</div>
        </div>`;
    };
    const wo = s.resultOutcome === 'walkover' ? 'Walkover' : s.resultOutcome === 'ended_early' ? 'Afsluttet før tid' : 'Kampen er færdig';
    const fod = hvad.hent
        ? `<div class="ov-bane__fod"><span class="tekst-fare">Færdig, resultat mangler</span>
            <button type="button" class="btn-secondary btn-sm" data-klik="ovHentResultat(${hvad.hent[0]}, ${hvad.hent[1]})">Hent resultat</button></div>`
        : hvad.mangler
            ? `<div class="ov-bane__fod"><span class="tekst-fare">Færdig, resultat mangler</span><a class="btn-secondary" href="#tournament">Indtast</a></div>`
            : s.matchCompleted ? `<div class="ov-bane__fod">${Ikon('flueben')} ${wo}</div>`
                : s.restBreakActive ? '<div class="ov-bane__fod">Pause</div>' : '';
    return `<div class="ov-bane__hoved">${knap}<span class="ov-bane__hvad" title="${ovEsc(hvad.tekst)}">${ovEsc(hvad.tekst)}</span>
            ${ovBatteri(n)}<span class="ov-bane__tid" data-court-timer="${n}"></span></div>
        ${side(1)}${side(2)}${fod}`;
}

function ovTegnBaner(baner, byCourt) {
    const gitter = document.getElementById('courtOverview');
    const kort = new Map([...gitter.children].map(el => [Number(el.dataset.bane), el]));
    for (const [n, el] of kort) if (!baner.includes(n)) { el.remove(); delete courtTimers[n]; }
    baner.forEach((n, i) => {
        let el = kort.get(n);
        if (!el) {
            el = document.createElement('div');
            el.dataset.bane = n;
            // Hele kortet kan trykkes på; knapperne på kortet gør deres eget
            el.addEventListener('click', (e) => { if (!e.target.closest('button, a')) openEditModal(n); });
        }
        if (gitter.children[i] !== el) gitter.insertBefore(el, gitter.children[i] || null);
        const s = byCourt[n];
        const aktiv = !!(s && s.isActive);
        if (aktiv) courtTimers[n] = { matchStartTime: s.matchStartTime, matchEndTime: s.matchEndTime, isActive: true };
        else delete courtTimers[n];
        const mangler = ovSidstePunkter.some(p => p.slags === 'kritisk' && p.bane === n);
        el.className = `ov-bane${aktiv ? '' : ' ov-bane--ledig'}${mangler ? ' ov-bane--fejl' : ''}`;
        if (currentEditingCourt === n) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
        saetHtml(el, ovBaneHtml(n, s));
        const ur = el.querySelector('[data-court-timer]');
        if (ur) ur.textContent = s.matchStartTime ? calculateElapsedTime(s) : '';
    });
}

// ---- Højre side ----

function ovKort(titel, href, knapTekst, krop) {
    return `<section class="am-kort"><h2 class="am-kort__titel">${titel}<a class="btn-secondary btn-sm" href="${href}">${knapTekst}</a></h2>${krop}</section>`;
}

function ovHoldkampKort() {
    if (!AdminMenu.maaSe('holdkamp') || !(ov.holdkampe || []).length) return '';
    return ov.holdkampe.map(tm => {
        const t = holdkampTal(tm);
        return ovKort('Holdkamp i gang', '#holdkamp', 'Åbn',
            `${holdkampStillingHtml(tm)}<div class="am-lille">${t.faerdige} af ${t.alle} kampe færdige${t.iGang ? ` · ${t.iGang} i gang` : ''}</div>`);
    }).join('');
}

function ovTurneringKort() {
    if (!AdminMenu.maaSe('tournament') || !(ov.turneringer || []).length) return '';
    return ov.turneringer.map(t => {
        const n = (st) => (t.kampe || []).filter(k => k.status === st).length;
        const f = n('finished'), alle = (t.kampe || []).length;
        return ovKort('Turnering i gang', '#tournament', 'Åbn',
            `<div class="fed">${ovEsc(t.navn)}</div>${ovBar(f, alle)}
             <div class="am-lille">${f} af ${alle} kampe færdige${n('active') ? ` · ${n('active')} i gang` : ''}</div>`);
    }).join('');
}

const ovBar = (f, alle) => `<div class="am-bar" role="img" aria-label="${f} af ${alle} færdige"><i style="width:${alle ? Math.round(f / alle * 100) : 0}%"></i></div>`;

function ovLivestreamKort() {
    const ls = ov.livestream;
    if (!ls) return '';
    // Klubber uden kamera har intet at se her
    if (!(ls.kameraer || []).some(k => k.bane) && !(ls.baner || []).some(b => b.enabled)) return '';
    const sender = (ls.kameraer || []).filter(k => k.bane && k.status && k.status.online && k.status.sender).map(k => k.bane).sort((a, b) => a - b);
    const tekst = !sender.length ? '<span class="am-prik am-prik--graa"></span>Ingen baner sender lige nu'
        : `<span class="am-prik am-prik--fare"></span>Bane ${sender.length > 1 ? `${sender.slice(0, -1).join(', ')} og ${sender[sender.length - 1]}` : sender[0]} sender`;
    return ovKort('Livestream', '#livestream', 'Åbn', `<div>${tekst}</div>`);
}

function ovUdstyrKort(antalBaner) {
    if (!AdminMenu.maaSe('devicetokens') || !ov.skaerme) return '';
    if (!ov.skaerme.length && !_tabletBatterier.length) return '';
    const tv = (liste) => {
        const s = [...liste].sort((a, b) => a.sekunderSiden - b.sekunderSiden)[0];
        if (!s) return '<span class="tekst-daempet">–</span>';
        return s.sekunderSiden < 60 ? '<span class="am-prik"></span>Kører'
            : `<span class="am-prik am-prik--${s.sekunderSiden < AdminHandling.TV_TAVS_SEK ? 'adv' : 'graa'}"></span>Væk i ${AdminHandling.varighed(s.sekunderSiden)}`;
    };
    const tablet = (n) => {
        const b = _tabletBatterier.filter(x => x.bane === n || Halvbaner.fysiskNr(x.bane) === n)
            .sort((x, y) => batteriAlder(x) - batteriAlder(y))[0];
        if (!b) return '<span class="tekst-daempet">–</span>';
        const gammel = batteriAlder(b) > BATTERI_GAMMEL_SEK;
        const farve = gammel ? 'graa' : b.lader || b.procent > AdminHandling.BATTERI_LAV ? '' : b.procent <= 10 ? 'fare' : 'adv';
        return `<span title="${batteriTekst(b)}"><span class="am-prik${farve ? ` am-prik--${farve}` : ''}"></span>${gammel ? 'Slukket' : `${b.procent} %${b.lader ? ` ${Ikon('lyn')}` : ''}`}</span>`;
    };
    let raekker = '';
    for (let n = 1; n <= antalBaner; n++) {
        raekker += `<tr><td>${n}</td><td>${tv(ov.skaerme.filter(s => s.side !== 'oversigt' && Halvbaner.fysiskNr(Number(s.bane)) === n))}</td><td>${tablet(n)}</td></tr>`;
    }
    const oversigter = ov.skaerme.filter(s => s.side === 'oversigt');
    if (oversigter.length) raekker += `<tr><td>Oversigt</td><td>${tv(oversigter)}</td><td></td></tr>`;
    return ovKort('Udstyr i hallen', '#device-tokens', 'Åbn',
        `<table class="am-tabel am-tabel--taet"><thead><tr><th>Bane</th><th>TV</th><th>Tablet</th></tr></thead><tbody>${raekker}</tbody></table>`);
}

function ovSenesteHtml() {
    if (!AdminMenu.maaSe('history') || !ov.seneste || !ov.seneste.length) return '';
    const raekker = ov.seneste.map(m => `<tr>
        <td class="am-tal" data-navn="Slut">${ovEsc(AdminHandling.hvornaar(m.match_date))}</td>
        <td data-navn="Bane">${ovEsc(Halvbaner.banenavn(m.court_number, null))}</td>
        <td class="fed ov-navne" data-navn="Vinder">${ovEsc(m.winner_name)}</td>
        <td class="ov-navne" data-navn="Taber">${ovEsc(m.loser_name)}</td>
        <td class="am-tal" data-navn="Sæt">${m.set_scores === 'W.O.' || m.games_won === 'W.O.' ? 'W.O.' : ovEsc(orientHistorySetScoreNumbers(m.set_scores, m.winner_name).join(' ').replace(/-/g, '–'))}</td>
        <td class="am-tal" data-navn="Varighed">${ovEsc(m.duration)}</td></tr>`).join('');
    return `<section class="am-kort"><h2 class="am-kort__titel">Seneste enkelte kampe<a class="btn-secondary btn-sm" href="#history">Hele historikken</a></h2>
        <table class="am-tabel am-tabel--kort"><thead><tr><th>Slut</th><th>Bane</th><th>Vinder</th><th>Taber</th><th>Sæt</th><th>Varighed</th></tr></thead><tbody>${raekker}</tbody></table></section>`;
}

// ---- Hele siden ----

function ovTegn() {
    if (!ov.states || _overviewCourtCount == null) return;
    const byCourt = {};
    ov.states.forEach(s => { if (s && s.courtId != null) byCourt[s.courtId] = s; });
    const baner = Halvbaner.baneValg(adminSettings, _overviewCourtCount).map(b => b.nr);

    ovSidstePunkter = ov.holdkampe ? ovPunkter() : [];
    const iBrug = baner.filter(n => byCourt[n] && byCourt[n].isActive).length;
    document.getElementById('oversigtIBrug').textContent = `${iBrug} af ${baner.length} baner i brug`;

    // Én ting ad gangen: serveren afviser en holdkamp under en turnering og omvendt
    const tur = (ov.turneringer || []).length, hold = (ov.holdkampe || []).length;
    const klar = ov.holdkampe && ov.turneringer;
    saetHtml(document.getElementById('oversigtKnapper'),
        (klar && AdminMenu.maaSe('holdkamp') && !tur ? `<button type="button" class="btn-secondary" data-klik="aabnNyHoldkamp()">${Ikon('plus')} Ny holdkamp</button>` : '')
        + (klar && AdminMenu.maaSe('tournament') && !tur && !hold ? `<a class="btn-secondary btn-sm" href="#tournament">${Ikon('plus')} Ny turnering</a>` : ''));

    // "Alt kører" først, når vi har spurgt
    if (ov.holdkampe) {
        saetHtml(document.getElementById('oversigtHandling'), ovSidstePunkter.length
            ? ovSidstePunkter.map(ovPunktHtml).join('')
            : `<div class="ov-ok">${Ikon('flueben')} Alt kører – intet kræver handling lige nu</div>`);
        ovMenuTal(ovSidstePunkter);
    }

    ovTegnBaner(baner, byCourt);
    saetHtml(document.getElementById('oversigtSeneste'), ovSenesteHtml());
    const side = document.getElementById('oversigtSide');
    saetHtml(side, ovHoldkampKort() + ovTurneringKort() + ovLivestreamKort() + ovUdstyrKort(_overviewCourtCount));
    side.parentElement.classList.toggle('am-spalter--en', !side._html);
}

// ---- Skuffen til højre ----

let skuffeStart = '';      // felterne, som de så ud, da banen blev åbnet
let skuffeFokus = null;    // hertil går fokus tilbage, når den lukkes

const skuffeFelter = () => JSON.stringify([...document.querySelectorAll(
    '#editCourtModal input[type="text"], #editCourtActive, #editDoublesMode, #editGameMode, #editTournamentMatchSelect')]
    .map(f => (f.type === 'checkbox' ? f.checked : f.value)));

// Spørger kun, når man skifter til en anden bane med ugemte ændringer
async function maaSkifteBane(n) {
    if (currentEditingCourt == null || currentEditingCourt === n || skuffeFelter() === skuffeStart) return true;
    return BadmintonUtils.confirmDialog('Ikke gemt', `Ændringerne på bane ${baneNavnAdmin(currentEditingCourt)} er ikke gemt. Vil du fortsætte uden at gemme?`,
        { okText: 'Fortsæt uden at gemme' });
}

function visSkuffe(n) {
    const skuffe = document.getElementById('editCourtModal');
    const varAaben = skuffe.classList.contains('skuffe--aaben');
    if (!varAaben) skuffeFokus = document.activeElement;
    skuffe.classList.add('skuffe--aaben');
    skuffe.setAttribute('aria-hidden', 'false');
    skuffeStart = skuffeFelter();
    document.querySelectorAll('.ov-bane').forEach(el => {
        if (Number(el.dataset.bane) === n) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    });
    visResultatMangler(n);
    visSenesteKamp(n);
    if (!varAaben) {
        skuffe.scrollTop = 0;
        skuffe.querySelector('.close-modal').focus({ preventScroll: true });
    }
}

function lukSkuffe() {
    const skuffe = document.getElementById('editCourtModal');
    currentEditingCourt = null;
    if (!skuffe.classList.contains('skuffe--aaben')) return;
    skuffe.classList.remove('skuffe--aaben');
    skuffe.setAttribute('aria-hidden', 'true');
    document.querySelectorAll('.ov-bane[aria-current]').forEach(el => el.removeAttribute('aria-current'));
    if (skuffe.contains(document.activeElement) && skuffeFokus && skuffeFokus.isConnected) skuffeFokus.focus({ preventScroll: true });
    skuffeFokus = null;
}

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || currentEditingCourt == null) return;
    if (document.getElementById('messageOverlay').style.display === 'flex') return;   // dialogen ligger oven på
    // Er navnelisten åben, lukker Escape den først (derfor capture: før feltets egen lytter)
    if ([...document.querySelectorAll('#editCourtModal .autocomplete-dropdown')].some(l => l.style.display !== 'none')) return;
    lukSkuffe();
}, true);

function visResultatMangler(n) {
    const boks = document.getElementById('editResultatMangler');
    const s = (ov.states || []).find(x => x.courtId === n);
    const hvad = s && s.isActive ? ovHvad(n, s) : {};
    boks.hidden = !hvad.hent;
    boks.innerHTML = hvad.hent ? `<p>Kampen er færdig, men resultatet kom ikke ind i holdkampen.</p>
        <button type="button" class="btn-primary btn-sm" data-klik="ovHentResultat(${hvad.hent[0]}, ${hvad.hent[1]})">Hent resultat</button>` : '';
}

// Banens seneste kamp (på tværs af enkelte kampe, turneringer og holdkampe) nederst
// i skuffen. Scoren vendes efter vinderen — siderne kan være byttet mellem sættene.
async function visSenesteKamp(n) {
    const boks = document.getElementById('editSenesteKamp');
    boks.textContent = '';
    let m;
    try { m = await api.getLatestMatchForCourt(n); }
    catch { if (currentEditingCourt === n) boks.textContent = 'Kunne ikke hente den seneste kamp.'; return; }
    if (currentEditingCourt !== n) return;   // en anden bane er åbnet imens
    if (!m) { boks.textContent = 'Der er ikke spillet en kamp på banen endnu.'; return; }
    let saet = 'W.O.';
    if (m.set_scores !== 'W.O.') {
        const tal = orientHistorySetScoreNumbers(m.set_scores, m.winner_name).map(s => s.split('-'));
        // Indtastet i hånden: ingen navne i teksten, side 1 står først
        if (m.winner_team === 2 && /^[\d\s-]+$/.test(m.set_scores || '')) tal.forEach(s => s.reverse());
        saet = tal.map(s => s.join('–')).join(' ');
    }
    const kilde = m.source === 'tournament' ? [m.tournament_name || 'Turnering', m.label].filter(Boolean).join(' · ')
        : m.source === 'team' ? `Holdkamp · ${[m.team1_name, m.team2_name].filter(Boolean).join(' – ')}${m.category ? ` · ${m.category}` : ''}` : '';
    boks.innerHTML = `<b>${ovEsc(m.winner_name)}</b> slog ${ovEsc(m.loser_name)} ${ovEsc(saet)}
        <div class="tekst-daempet">${ovEsc([kilde, AdminHandling.hvornaar(m.match_date), m.duration ? `varede ${m.duration}` : ''].filter(Boolean).join(' · '))}</div>`;
}
