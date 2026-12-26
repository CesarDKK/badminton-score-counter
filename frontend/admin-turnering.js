// ==================== TURNERINGENS KONTROLCENTER (2026-12) ====================
// admin.html#tournament, når en turnering er i gang: banetavlen (alle baner med
// stilling, pause, skøn over hvornår kampen er færdig og næste kamp i kø),
// "Klar til bane" (de ventende kampe) og "Til Tournament Software" (de færdige,
// der skal tastes ind) — på én skærm i fuld bredde.
//
// Før (Lyngby, nov. 2026): en færdig bane, hvor tabletten ikke fik holdt
// knappen nede, kunne kun frigives med "Rediger bane → Nulstil bane", og man
// sad med oversigt.html ved siden af for at se, hvor langt kampene var.
//
// Siden tegnes kun forfra, når der er ændret noget, og aldrig mens en menu er
// åben. Urene (kampens tid, pausen, nedtællingen) tikker hvert sekund for sig.
// Bruger admin-script.js' fælles turneringskode (sidsteTurneringer, formularerne
// til resultat/ret kamp/tilføj kamp, tildelTurneringskampBane m.fl.).

const KC_AUTO_RYD_MS = 5 * 60 * 1000;          // som serverens AUTO_RYD_EFTER_MIN

let kcGameStates = [];                          // /game-states/batch/all fra seneste hentning
let kcKameraBaner = null;                       // Set: baner med kamera til livestream (null = ikke hentet)
let kcKameraHentet = 0;
const kcFiltre = new Map();                     // turnering-id → filtrene i "Klar til bane" og "Til TS"
const kcTastetNu = new Set();                   // sat som tastet lige nu — bliver stående i listen
const kcTilfoejAaben = new Set();               // turneringer med "Tilføj kamp" åben
let kcOpretAaben = false;                       // "Opret/importér turnering" vist over kontrolcenteret
const kcUrStart = new Map();                    // bane → kampens start (ms), stabil mellem hentningerne
const kcPauseSlut = new Map();                  // bane → pausens slut (ms)
const kcLedigSiden = new Map();                 // bane → set ledig første gang (ms)
const kcBaneData = new Map();                   // turnering-id → banernes tilstand fra seneste tegning
let kcSidsteHtml = '';

function kcFilter(id) {
    if (!kcFiltre.has(id)) kcFiltre.set(id, { raekke: '', soeg: '', mangler: false, skjulte: false, tastede: false });
    return kcFiltre.get(id);
}

// ---- Små hjælpere ----
const kcEsc = (s) => escapeHtml(String(s ?? ''));
const kcTo = (n) => String(n).padStart(2, '0');
function kcKl(ms) { const d = new Date(ms); return `${kcTo(d.getHours())}:${kcTo(d.getMinutes())}`; }
function kcMmss(sek) {
    sek = Math.max(0, Math.round(sek));
    const t = Math.floor(sek / 3600), m = Math.floor((sek % 3600) / 60), s = sek % 60;
    return t ? `${t}:${kcTo(m)}:${kcTo(s)}` : `${m}:${kcTo(s)}`;
}
function kcMs(v) { const t = v ? new Date(v).getTime() : NaN; return Number.isFinite(t) ? t : null; }
// Samme tid fra hentning til hentning (serverens sekunder flytter sig lidt)
function kcStabil(map, noegle, ms, tol = 3000) {
    const g = map.get(noegle);
    if (g != null && Math.abs(g - ms) < tol) return g;
    map.set(noegle, ms);
    return ms;
}

const kcManglerNavn = (n) => { const s = String(n || '').trim(); return !s || s === '?'; };
function kcManglerNavne(m) {
    return kcManglerNavn(m.side1_player1) || kcManglerNavn(m.side2_player1)
        || (!!m.doubles && (kcManglerNavn(m.side1_player2) || kcManglerNavn(m.side2_player2)));
}
// Advarslen om manglende navne først 30 min før kampens planlagte start — ellers
// står den hele dagen for finalerne (Jesper 2026-12-01). Uden planlagt tid: med det samme.
const KC_NAVNE_VARSEL_MS = 30 * 60 * 1000;
function kcPlanMs(m) {
    // planned_time er hallens lokale tid: "2026-11-28 13:40"
    const p = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(m.planned_time || '');
    return p ? new Date(+p[1], +p[2] - 1, +p[3], +p[4], +p[5]).getTime() : null;
}
function kcManglerNavneSnart(m, nu = Date.now()) {
    if (!kcManglerNavne(m)) return false;
    const plan = kcPlanMs(m);
    return plan == null || plan - nu <= KC_NAVNE_VARSEL_MS;
}
// Testturnering (backend/config/testTurnering.js) — kilde-id "test-…"
const kcErTest = (t) => /^test-/.test(String(t.source_tournament_id || ''));

// ---- Spillerens klub og klublogo (samme opslag som oversigten og TV'et:
// spiller-logo, ellers klubben fra turneringen → centralt logo) ----
function kcKlub(navn) {
    if (kcManglerNavn(navn) || !window.LogoMatch) return '';
    return (typeof _adminClubByName === 'object' && _adminClubByName && _adminClubByName[LogoMatch.normalizeName(navn)]) || '';
}
function kcLogo(navn) {
    if (kcManglerNavn(navn) || !window.LogoMatch || !LogoMatch.resolvePlayerLogo) return null;
    return LogoMatch.resolvePlayerLogo(navn, {
        playerLogos: _adminPlayerLogos, clubByName: _adminClubByName, logos: _adminLogoCache
    });
}
// "Gentofte Badminton Klub" → "Gentofte" (det fulde navn står i title)
function kcKortKlub(k) {
    const kort = String(k || '').replace(/\s+(badminton\s*klub|badmintonklub|badminton\s*club|badmintonforening|badminton)\s*$/i, '').trim();
    return kort || String(k || '');
}
const kcLogoImg = (logo) => (logo ? `<img class="kc-logo" src="${kcEsc(logo.url)}" alt="" data-billedfejl="fjern">` : '');
const kcKlubHtml = (klubber) => (klubber.length
    ? `<span class="kc-klub" title="${kcEsc(klubber.join(' / '))}">${kcEsc(klubber.map(kcKortKlub).join(' / '))}</span>` : '');

// hvad: '' (kun navne), 'logo' (logo foran) eller 'klub' (logo foran, klub efter).
// En double fra samme klub får ét logo og klubben én gang.
function kcHold(m, side, hvad = '') {
    const navn = (n) => (kcManglerNavn(n) ? '<span class="kc-ukendt">?</span>' : kcEsc(n));
    const a = m[`side${side}_player1`], b = m[`side${side}_player2`];
    const navne = m.doubles ? `${navn(a)} / ${navn(b)}` : navn(a);
    if (!hvad) return navne;
    const spillere = m.doubles ? [a, b] : [a];
    const logoer = [];
    for (const s of spillere) { const l = kcLogo(s); if (l && !logoer.some(x => x.id === l.id)) logoer.push(l); }
    const klubber = hvad === 'klub' ? [...new Set(spillere.map(kcKlub).filter(Boolean))] : [];
    return `<span class="kc-hold">${logoer.map(kcLogoImg).join('')}${navne}${kcKlubHtml(klubber)}</span>`;
}
function kcNavne(m, vinder = 0, hvad = '') {
    const s = (side) => (vinder === side ? `<b>${kcHold(m, side, hvad)}</b>` : kcHold(m, side, hvad));
    return `${s(1)} <i>mod</i> ${s(2)}`;
}
// Én linje på banekortet: logo, navn og klub (klubben giver plads først).
// plads: et af kortets navne har et logo — de andre får en tom plads, så
// navnene står på linje.
function kcNavnLinje(navn, ekstra = '', plads = false) {
    const tom = plads ? '<span class="kc-logo kc-logo--tom"></span>' : '';
    if (kcManglerNavn(navn)) return `<div class="kc-navn"${ekstra}>${tom}<span class="kc-ukendt">?</span></div>`;
    const klub = kcKlub(navn);
    const logo = kcLogo(navn);
    return `<div class="kc-navn"${ekstra}>${logo ? kcLogoImg(logo) : tom}<span class="kc-navn__tekst">${kcEsc(navn)}</span>${kcKlubHtml(klub ? [klub] : [])}</div>`;
}
const kcLogoPlads = (navne) => navne.some(n => !!kcLogo(n));
// "U15 A HD — Kvartfinale" → ["U15 A HD", "Kvartfinale"]
function kcLabel(label) {
    const s = String(label || '');
    const i = s.indexOf(' — ');
    return i < 0 ? [s.trim(), ''] : [s.slice(0, i).trim(), s.slice(i + 3).trim()];
}
// Række, spillere og deres klubber — så man også kan søge en klubs kampe frem
function kcSoegetekst(m) {
    const klubber = [m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2].map(kcKlub).filter(Boolean);
    return `${m.label || ''} ${turneringSide(m, 1)} ${turneringSide(m, 2)} ${[...new Set(klubber)].join(' ')}`;
}
// "lør 13:40" → ["13:40", "lør"]
function kcPlanTid(m) {
    const t = turneringTid(m.planned_time);
    const [dag, kl] = t.split(' ');
    return kl ? [kl, dag] : ['', ''];
}
const kcSynlige = (t) => (t.matches || []).filter(m => !m.skjult);
const kcVentende = (t) => kcSynlige(t).filter(m => m.status === 'pending');

// ---- Sættene på banen (som oversigten: orienteret efter kortets rækker) ----
function kcSaetVendt(set, p1, p2) {
    if (!set || typeof set !== 'object' || !set.player1Name) return false;
    return !(set.player1Name === p1 || (p2 && set.player2Name === p2));
}
function kcSaet(gs) {
    return (gs.setScoresHistory || []).map(set => {
        const [a, b] = TurneringEstimat.saetTal(set);
        return kcSaetVendt(set, gs.player1?.name, gs.player2?.name) ? [b, a] : [a, b];
    });
}
// Pausen mellem sæt: pointene er stadig det afsluttede sæts
function kcMellemSaet(gs, saet) {
    if (!gs.restBreakActive || !saet.length) return false;
    const [a, b] = saet[saet.length - 1];
    const s1 = gs.player1.score, s2 = gs.player2.score;
    return (s1 === a && s2 === b) || (s1 === b && s2 === a);
}
function kcStartet(gs) {
    return !!gs && (gs.player1?.score > 0 || gs.player2?.score > 0 || gs.player1?.games > 0
        || gs.player2?.games > 0 || gs.timerSeconds > 0 || !!gs.matchStartTime);
}
// Er gs-navnene kampens? (en færdig kamp på banen ↔ turneringskampen)
function kcSammeKamp(gs, m) {
    if (!gs || !m) return false;
    const navne = [m.side1_player1, m.side1_player2, m.side2_player1, m.side2_player2].filter(Boolean).map(turneringNavn);
    return navne.includes(turneringNavn(gs.player1?.name)) && navne.includes(turneringNavn(gs.player2?.name));
}

// Dagens tempo (sek. pr. point) ud fra de færdige kampe på banerne
function kcTempo(t, gameMode) {
    const varigheder = kcSynlige(t)
        .filter(m => m.status === 'finished' && m.court_number != null && m.set_scores && m.set_scores !== 'W.O.')
        .map(m => ((kcMs(m.finished_at) || 0) - (kcMs(m.started_at) || 0)) / 1000);
    return TurneringEstimat.tempoFraKampe(varigheder, gameMode);
}

// ---- Banens tilstand ----
// ledig | venter (kampen er sat på, tabletten er ikke startet) | igang | pause | faerdig
function kcBane(t, n, gsMap, tempo) {
    const gs = gsMap.get(n) || null;
    const kampe = t.matches || [];
    const aktiv = kampe.find(m => m.status === 'active' && Number(m.court_number) === n) || null;
    const naeste = kampe.find(m => m.status === 'pending' && !m.skjult && Number(m.naeste_bane) === n) || null;
    const startet = kcStartet(gs);
    const b = { n, gs, aktiv, naeste, kamp: aktiv, rest: null, lang: null, sikker: false };

    if (gs && gs.matchCompleted && startet) {
        b.tilstand = 'faerdig';
        if (!aktiv || !kcSammeKamp(gs, aktiv)) {
            // Tabletten har meldt resultatet ind: den seneste færdige kamp fra banen
            const faerdige = kampe.filter(m => m.status === 'finished' && Number(m.court_number) === n && kcSammeKamp(gs, m))
                .sort((x, y) => (kcMs(y.finished_at) || 0) - (kcMs(x.finished_at) || 0));
            b.kamp = faerdige[0] || null;
            b.gemt = !!b.kamp;
        } else {
            b.gemt = false;          // kampen står stadig 'active': resultatet er ikke meldt ind
        }
        const slut = kcMs(gs.matchEndTime);
        b.ryddes = slut ? slut + KC_AUTO_RYD_MS : null;
    } else if (startet) {
        b.tilstand = gs.restBreakActive ? 'pause' : 'igang';
        if (aktiv && !kcSammeKamp(gs, aktiv)) b.kamp = null;
        const saet = kcSaet(gs);
        const mellem = kcMellemSaet(gs, saet);
        const r = TurneringEstimat.restTid({
            score: [gs.player1.score, gs.player2.score],
            games: [gs.player1.games, gs.player2.games],
            saet: gs.setScoresHistory || [],
            elapsedSec: gs.elapsedSeconds || 0,
            gameMode: gs.gameMode,
            setsToWin: 2,
            pauseSekTilbage: gs.restBreakActive ? (gs.restBreakSecondsLeft || 0) : 0,
            mellemSaet: mellem
        }, tempo);
        b.rest = r.kort;
        b.lang = r.lang;
        b.sikker = r.sikker;
    } else if (aktiv) {
        b.tilstand = 'venter';
        b.rest = TurneringEstimat.helKamp(gs && gs.gameMode, tempo);
    } else {
        b.tilstand = 'ledig';
    }
    return b;
}

// Den kamp, der foreslås til en ledig bane: den første i planen, der ikke står
// i kø et andet sted, har alle navne og ingen spiller på en bane lige nu
function kcForslag(t, iGang) {
    return kcVentende(t).find(m => m.naeste_bane == null && !kcManglerNavne(m) && !travleSpillere(m, iGang).length) || null;
}

// ==================== Tegning ====================
function renderKontrolcenter(t, iGang) {
    const gsMap = new Map((kcGameStates || []).map(g => [Number(g.courtId), g]));
    const tilstande = [...gsMap.values()].map(g => g.gameMode).filter(Boolean);
    const gameMode = tilstande.filter(x => x === '21').length > tilstande.length / 2 ? '21' : '15';
    const tempo = kcTempo(t, gameMode);
    const antal = turneringBaneAntal || Math.max(0, ...[...gsMap.keys()].filter(n => n <= 100)); // 103 = halvbane 3B
    // En delt U9-bane giver to baner (3A og 3B = bane 103) — js/halvbaner.js
    const baner = Halvbaner.baneValg(adminSettings, antal).map(v => kcBane(t, v.nr, gsMap, tempo));
    kcBaneData.set(t.id, baner);
    const forslag = kcForslag(t, iGang);

    return `<div class="kc" data-tournament-id="${t.id}">
        ${kcTopHtml(t, baner)}
        <div class="kc-hoved">
            <section class="kc-baner" aria-label="Baner" data-kc-rul="baner-${t.id}">
                ${baner.map(b => kcBaneHtml(t, b, forslag, iGang)).join('') || '<p class="kc-liste__tom">Klubben har ingen baner sat op.</p>'}
            </section>
            <div class="kc-hoejre">
                ${kcKlarHtml(t, iGang, baner)}
                ${kcTsHtml(t)}
            </div>
        </div>
        ${kcDialogHtml(t)}
    </div>`;
}

function kcPrikker(label) {
    return `<summary class="kc-ikonknap kc-prikker" aria-label="${kcEsc(label)}">${Ikon('prikker')}</summary>`;
}

// Turneringstilstand og QR-kode på skærmene. Gælder alle baner og alle aktive
// turneringer — t.skaerme er det, der gælder lige nu (config/turneringSkaerme.js)
function kcSkaermeHtml(t) {
    const s = t.skaerme;
    if (!s) return '';
    const venter = !s.tilstand && s.venter;
    const status = s.tilstand ? 'Turneringstilstand: til' : venter ? `Turneringstilstand starter ${skaermDato(s.venter)}` : 'Turneringstilstand: slået fra';
    const qr = venter ? s.venterQr : s.qr;
    const qrKontakt = `<label class="am-kontakt"><span>Vis QR-koden på TV'et
            <small>Spillerne kan scanne koden og tælle fra telefonen.</small></span>
            <input type="checkbox" ${qr ? 'checked' : ''} data-skift="kcSkaerme(this, true, this.checked, false)"></label>`;
    const indhold = venter ? `
        <p class="kc-skaerme__tekst">Slås til af sig selv den ${skaermDato(s.venter)}, når første kamp skal spilles. Indtil da har alle tablets deres knapper.</p>
        ${qrKontakt}
        <div class="kc-skaerme__knapper">
            <button class="btn-secondary btn-sm" type="button" data-klik="kcSkaerme(this, true, ${!!qr}, true)">Slå til nu</button>
            <button class="btn-secondary btn-sm" type="button" data-klik="kcSkaerme(this, false, ${!!qr}, false)">Slå den ikke til</button>
        </div>` : `
        <label class="am-kontakt"><span>Turneringstilstand
            <small>Skjuler ${SKJULTE_KNAPPER} på alle tablets.${s.foelger ? ' Slås fra af sig selv, når turneringen afsluttes eller slettes.' : ''}</small></span>
            <input type="checkbox" ${s.tilstand ? 'checked' : ''} data-skift="kcSkaerme(this, this.checked, ${!!qr}, true)"></label>
        ${s.tilstand ? qrKontakt : ''}`;
    const dommer = `<label class="am-kontakt"><span>Dommer på alle kampe
            <small>Tabletten får knapper til kort, bolde og skade. Gælder kun denne turnering.</small></span>
            <input type="checkbox" ${t.dommer ? 'checked' : ''} data-skift="kcDommer(${t.id}, this.checked)"></label>`;
    return `<details class="kc-menu kc-skaerme">
        <summary class="kc-skaerme__knap${s.tilstand ? ' kc-skaerme__knap--til' : ''}" title="Tabletternes knapper og QR-koden på TV'et">${Ikon('laas')} ${status}</summary>
        <div class="kc-menu__liste">${indhold}${dommer}</div>
    </details>`;
}

function kcTopHtml(t, baner) {
    const synlige = kcSynlige(t);
    const faerdige = synlige.filter(m => m.status === 'finished').length;
    const pct = synlige.length ? Math.round(faerdige / synlige.length * 1000) / 10 : 0;
    const ventende = kcVentende(t);
    const mangler = ventende.filter(m => kcManglerNavneSnart(m)).length;
    const f = kcFilter(t.id);

    const steder = Array.isArray(t.source_locations) && t.source_locations.length ? t.source_locations.join(', ') : '';
    const sync = t.source_tournament_id ? `
        <span class="kc-top__skille"></span>
        <div class="kc-sync">
            ${autoSyncStatusHtml(t) || `<div class="status-linje">${kcErTest(t) ? 'Testdata' : 'Tournament Software'}</div>`}
            <label class="afkrydsning kc-skjul-smal">
                <input type="checkbox" id="t${t.id}_autoSync" ${t.auto_sync ? 'checked' : ''} class="afkrydsning-boks">
                Auto hvert 2. min
            </label>
            <button id="t${t.id}_syncBtn" class="btn-secondary btn-sm" type="button">${Ikon('opdater')} Opdater nu</button>
        </div>` : '';

    return `<div class="kc-top">
        <div class="kc-top__navn">
            <h3>${kcErTest(t) ? `<span class="maerke maerke--afventer kc-test" title="Testturnering med opdigtede spillere — slettes et døgn efter start">TEST</span> ` : ''}${kcEsc(t.name)}</h3>
            <p>${kcEsc(steder || 'Turneringens kontrolcenter')} · ${baner.length} baner</p>
        </div>
        ${sync}
        <span class="kc-top__skille"></span>
        <div class="kc-fremdrift">
            <span class="kc-fremdrift__tekst"><b class="kc-tal">${faerdige}</b> af ${synlige.length} kampe færdige</span>
            <div class="kc-bjaelke" role="progressbar" aria-valuenow="${faerdige}" aria-valuemin="0" aria-valuemax="${synlige.length}"><i style="width:${pct}%"></i></div>
        </div>
        <div class="kc-top__hoejre">
            ${mangler ? `<button class="kc-mangler" type="button" aria-pressed="${f.mangler}" data-klik="kcSkiftFilter(${t.id}, 'mangler')"
                title="Kampe inden for 30 min, der mangler navne">${Ikon('advarsel')} ${mangler} ${mangler === 1 ? 'kamp mangler' : 'kampe mangler'} navne</button>` : ''}
            ${kcSkaermeHtml(t)}
            <span class="kc-ur kc-tal" data-kc-klok>${kcKl(Date.now())}</span>
            <details class="kc-menu">
                ${kcPrikker('Flere valg for turneringen')}
                <div class="kc-menu__liste">
                    <button class="kc-menu__punkt" type="button" data-klik="kcAabnTilfoej(${t.id})">${Ikon('plus')} Tilføj kamp</button>
                    <button class="kc-menu__punkt" type="button" data-klik="kcSkiftOpret()">${kcOpretAaben ? 'Skjul' : 'Vis'} "Opret/importér turnering"</button>
                    <button class="kc-menu__punkt" type="button" data-klik="kcAabnOversigt()">${Ikon('tv')} Åbn oversigten</button>
                    <div class="kc-menu__streg"></div>
                    <button id="t${t.id}_finishBtn" class="kc-menu__punkt" type="button">Afslut turneringen</button>
                    <button id="t${t.id}_deleteBtn" class="kc-menu__punkt kc-menu__punkt--fare" type="button">${Ikon('slet')} Slet turneringen …</button>
                </div>
            </details>
        </div>
    </div>`;
}

// ---- Banekortet ----
function kcBaneHtml(t, b, forslag, iGang) {
    const { n, gs, kamp } = b;
    const nr = gs ? Math.min((gs.player1?.games || 0) + (gs.player2?.games || 0) + 1, 3) : 1;
    let status, indhold = '', klasse = b.tilstand;

    if (b.tilstand === 'ledig') {
        kcLedigSiden.has(n) || kcLedigSiden.set(n, Date.now());
        return kcLedigHtml(t, b, forslag, iGang);
    }
    kcLedigSiden.delete(n);

    if (b.tilstand === 'faerdig') {
        const ud = gs.resultOutcome === 'walkover' ? 'WALKOVER' : gs.resultOutcome === 'ended_early' ? 'AFSLUTTET FØR TID' : 'KAMP FÆRDIG';
        const slut = kcMs(gs.matchEndTime);
        status = `${ud}${slut ? ` · ${kcKl(slut)}` : ''}`;
        if (!b.gemt) klasse += ' kc-bane--uden-resultat';
        indhold = kcSiderHtml(b) + kcFaerdigHtml(t, b);
    } else if (b.tilstand === 'venter') {
        status = 'VENTER PÅ START';
        const sat = kcMs(b.aktiv.started_at);
        indhold = kcSiderFraKampHtml(b.aktiv) + `<div class="kc-venter">
            <span>${sat ? `Sat på <b class="kc-tal">${kcKl(sat)}</b> · ` : ''}tabletten er ikke startet endnu</span>
            <button class="btn-ghost btn-sm" type="button" data-klik="kcTagAf(${t.id}, ${b.aktiv.id}, ${n}, false)">Tag af banen</button>
        </div>`;
    } else {
        const start = kcStabil(kcUrStart, n, Date.now() - (gs.elapsedSeconds || 0) * 1000);
        if (b.tilstand === 'pause') {
            status = kcMellemSaet(gs, kcSaet(gs)) ? `${nr}. SÆT NÆSTE` : `${nr}. SÆT · PAUSE`;
        } else {
            status = `${nr}. SÆT · <span data-kc-op="${start}">${kcMmss((Date.now() - start) / 1000)}</span>`;
        }
        indhold = kcSiderHtml(b) + kcEstimatHtml(b, start);
    }

    return `<article class="kc-bane kc-bane--${klasse}" aria-label="Bane ${kcEsc(baneNavnAdmin(n))}">
        <div class="kc-bane__top">
            <div class="kc-bane__nr">BANE <span>${kcEsc(baneNavnAdmin(n))}</span></div>
            <div class="kc-bane__status">${status}</div>
            ${kcBaneMenuHtml(t, b)}
        </div>
        ${kcBaneKampHtml(b)}
        ${indhold}
        ${kcNaesteHtml(t, b)}
    </article>`;
}

function kcBaneKampHtml(b) {
    const m = b.kamp;
    if (!m) {
        return b.gs && b.tilstand !== 'venter'
            ? '<div class="kc-bane__kamp"><span>Kamp uden for turneringen</span></div>' : '';
    }
    const [raekke, runde] = kcLabel(m.label);
    const stream = m.stream ? `<span class="maerke maerke--info">${Ikon('kamera')} Streames</span>` : '';
    return `<div class="kc-bane__kamp">${raekke ? `<span class="maerke maerke--neutral">${kcEsc(raekke)}</span>` : ''}<span>${kcEsc(runde)}</span>${stream}</div>`;
}

function kcSiderHtml(b) {
    const gs = b.gs;
    const saet = kcSaet(gs);
    const faerdig = b.tilstand === 'faerdig';
    const pause = b.tilstand === 'pause';
    const mellem = kcMellemSaet(gs, saet);
    const serv = faerdig ? 0 : (gs.isDoubles ? gs.servingTeam : gs.servingPlayer);
    const g1 = gs.player1?.games ?? 0, g2 = gs.player2?.games ?? 0;
    const vinder = !faerdig ? 0 : (gs.resultWinner || (g1 > g2 ? 1 : g2 > g1 ? 2 : 0));
    // Pausen mellem sæt viser ikke point (de er stadig det afsluttede sæts); pausen ved 8/11 gør
    const medPoint = !faerdig && !mellem;

    const plads = kcLogoPlads(gs.isDoubles ? [gs.player1?.name, gs.player1?.name2, gs.player2?.name, gs.player2?.name2] : [gs.player1?.name, gs.player2?.name]);
    const side = (i) => {
        const p = i === 1 ? gs.player1 : gs.player2;
        const navne = gs.isDoubles ? [p?.name, p?.name2] : [p?.name];
        const klasser = ['kc-side', serv === i ? 'kc-side--serv' : '', vinder === i ? 'kc-side--vinder' : '', vinder && vinder !== i ? 'kc-side--taber' : ''].join(' ');
        const bokse = saet.map(([a, bb]) => {
            const egen = i === 1 ? a : bb, mod = i === 1 ? bb : a;
            return `<span class="kc-boks ${egen > mod ? 'won' : 'lost'}">${egen}</span>`;
        }).join('');
        return `<div class="${klasser}">
            <span class="kc-streg"></span>
            <div class="kc-navne${gs.isDoubles ? ' kc-navne--double' : ''}">${navne.map(x => kcNavnLinje(x, ` title="${kcEsc(x)}"`, plads)).join('')}</div>
            ${vinder === i ? '<span class="maerke maerke--vundet">Vinder</span>' : ''}
            ${serv === i && medPoint ? '<span class="kc-servprik" title="Server"></span>' : ''}
            ${bokse ? `<div class="kc-saet">${bokse}</div>` : ''}
            ${medPoint ? `<span class="kc-point">${p?.score ?? 0}</span>` : ''}
        </div>`;
    };
    let pauseboks = '';
    if (pause) {
        const slut = kcStabil(kcPauseSlut, b.n, Date.now() + (gs.restBreakSecondsLeft || 0) * 1000);
        pauseboks = `<div class="kc-pauseboks"><span>PAUSE</span><b data-kc-ned="${slut}">${kcMmss((slut - Date.now()) / 1000)}</b></div>`;
    }
    return `<div class="kc-sider${pause ? ' kc-sider--pause' : ''}">${side(1)}${side(2)}${pauseboks}</div>`;
}

// Venter på start: navnene fra kampen (ingen 0-0)
function kcSiderFraKampHtml(m) {
    const plads = kcLogoPlads([m.side1_player1, m.side2_player1, ...(m.doubles ? [m.side1_player2, m.side2_player2] : [])]);
    const side = (i) => {
        const navne = m.doubles ? [m[`side${i}_player1`], m[`side${i}_player2`]] : [m[`side${i}_player1`]];
        return `<div class="kc-side"><span class="kc-streg"></span>
            <div class="kc-navne${m.doubles ? ' kc-navne--double' : ''}">${navne.map(x => kcNavnLinje(x, '', plads)).join('')}</div>
        </div>`;
    };
    return `<div class="kc-sider">${side(1)}${side(2)}</div>`;
}

function kcEstimatHtml(b, start) {
    if (b.rest == null) return '';
    const spillet = Math.max(0, (Date.now() - start) / 1000);
    const pct = Math.max(4, Math.min(98, Math.round(spillet / (spillet + b.rest) * 100)));
    // To udfald, ikke et gennemsnit: slut i 2 sæt — eller i 3., hvis det kan nå at komme
    const linje = (tekst, sek, ekstra = '') => `<div class="kc-estimat__linje${ekstra}">
        <span>${tekst} <b class="kc-tal">ca. ${kcKl(Date.now() + sek * 1000)}</b></span><span>om ~${Math.max(1, Math.round(sek / 60))} min</span></div>`;
    const tre = b.lang != null && b.lang - b.rest >= 60;
    return `<div class="kc-estimat" title="Et skøn ud fra kampens tempo${b.sikker ? '' : ' (tidligt i kampen: mest dagens tempo)'}">
        <div class="kc-bjaelke"><i style="width:${pct}%"></i></div>
        ${linje(tre ? 'Færdig i 2 sæt' : 'Færdig', b.rest)}
        ${tre ? linje('Ved 3. sæt', b.lang, ' kc-estimat__linje--lang') : ''}
    </div>`;
}

function kcFaerdigHtml(t, b) {
    const naeste = b.naeste;
    let linje, knapper;
    if (!b.kamp) {
        // En kamp uden for turneringen
        linje = '<span>Kampen er slut</span>';
        knapper = `<button class="btn-primary btn-lg kc-frigiv" type="button" data-klik="kcFrigiv(${t.id}, ${b.n}, false)">Frigiv banen nu</button>`;
    } else if (!b.gemt) {
        linje = `<span class="kc-faerdig__mangler">${Ikon('advarsel')} Resultatet er ikke meldt ind fra tabletten</span>`;
        knapper = `<button class="btn-primary btn-lg" type="button" data-klik="kcAabnResultat(${t.id}, ${b.kamp.id})">Indtast resultatet</button>`;
    } else {
        const ned = b.ryddes
            ? `<span>${naeste ? 'Næste kamp kommer på' : 'Banen frigives'} om <b class="kc-tal" data-kc-ned="${b.ryddes}">${kcMmss((b.ryddes - Date.now()) / 1000)}</b></span>` : '';
        linje = `<span class="kc-faerdig__gemt">${Ikon('flueben')} Resultatet er gemt</span>${ned}`;
        knapper = naeste
            ? `<button class="btn-primary btn-lg" type="button" data-klik="kcStartNaeste(${t.id}, ${b.n})">Start næste kamp nu</button>`
            : `<button class="btn-primary btn-lg kc-frigiv" type="button" data-klik="kcFrigiv(${t.id}, ${b.n}, false)">Frigiv banen nu</button>`;
    }
    return `<div class="kc-faerdig">
        <div class="kc-faerdig__linje">${linje}</div>
        <div class="kc-faerdig__knapper">${knapper}</div>
    </div>`;
}

function kcLedigHtml(t, b, forslag, iGang) {
    const { n } = b;
    const siden = kcLedigSiden.get(n);
    // Står der en kamp i kø til banen (fx efter "Tag af banen"), er det den
    const m = b.naeste || forslag;
    const forslagHtml = m ? `<div class="kc-ledig__forslag">
            <small>${b.naeste ? 'Næste kamp i kø' : 'Næste i planen'}${kcPlanTid(m)[0] ? ` · ${kcEsc(turneringTid(m.planned_time))}` : ''}${m.label ? ` · ${kcEsc(m.label)}` : ''}</small>
            <b>${kcHold(m, 1, 'klub')}</b> <i>mod</i> <b>${kcHold(m, 2, 'klub')}</b>
        </div>` : '<div class="kc-ledig__tom">Ingen kampe klar i planen</div>';
    const knapper = `<div class="kc-ledig__knapper">
        ${m ? `<button class="btn-primary btn-lg" type="button" data-klik="kcSaetPaa(${t.id}, ${m.id}, ${n})">Sæt på bane ${kcEsc(baneNavnAdmin(n))}</button>` : ''}
        ${kcVaelgerHtml(t, n, 'paa', m ? 'Anden kamp' : 'Vælg kamp', m ? 'btn-secondary btn-lg' : 'btn-primary btn-lg')}
    </div>`;
    return `<article class="kc-bane kc-bane--ledig" aria-label="Bane ${kcEsc(baneNavnAdmin(n))}">
        <div class="kc-bane__top">
            <div class="kc-bane__nr">BANE <span>${kcEsc(baneNavnAdmin(n))}</span></div>
            <div class="kc-bane__status">LEDIG${siden ? ` · <span data-kc-op="${siden}">${kcMmss((Date.now() - siden) / 1000)}</span>` : ''}</div>
        </div>
        <div class="kc-ledig">
            <div class="kc-ledig__ord">LEDIG</div>
            ${forslagHtml}
            ${knapper}
        </div>
    </article>`;
}

// Vælgeren: en <details>, hvis liste først bygges, når den åbnes
function kcVaelgerHtml(t, n, hvad, tekst, klasse) {
    return `<details class="kc-vaelger" data-tid="${t.id}" data-bane="${n}" data-hvad="${hvad}" data-fold="kcVaelgerToggle(this)">
        <summary class="${klasse}">${tekst} ${Ikon('pilned')}</summary>
        <div class="kc-vaelger__panel"></div>
    </details>`;
}

function kcNaesteHtml(t, b) {
    const m = b.naeste;
    if (!m) {
        return `<details class="kc-vaelger" data-tid="${t.id}" data-bane="${b.n}" data-hvad="koe" data-fold="kcVaelgerToggle(this)">
            <summary class="kc-naeste--tom">${Ikon('plus')} Sæt næste kamp i kø</summary>
            <div class="kc-vaelger__panel"></div>
        </details>`;
    }
    const kaldt = kcMs(m.kaldt_op);
    const under = [m.label, kaldt ? `kaldt op ${kcKl(kaldt)}` : '', m.stream ? 'streames' : ''].filter(Boolean).map(kcEsc).join(' · ');
    return `<div class="kc-naeste">
        <span class="kc-naeste__maerke">Næste</span>
        <div class="kc-naeste__tekst"><b>${kcHold(m, 1, 'logo')} <i>mod</i> ${kcHold(m, 2, 'logo')}</b>${under ? `<small>${under}</small>` : ''}</div>
        <button class="kc-ikonknap" type="button" data-klik="kcFjernKoe(${t.id}, ${m.id})" aria-label="Fjern næste kamp fra bane ${kcEsc(baneNavnAdmin(b.n))}" title="Fjern fra køen">${Ikon('kryds')}</button>
    </div>`;
}

function kcBaneMenuHtml(t, b) {
    const punkter = [];
    const m = b.aktiv;
    if (b.tilstand === 'faerdig') {
        if (b.naeste && b.gemt) punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcFrigiv(${t.id}, ${b.n}, true)">Frigiv banen uden næste kamp</button>`);
        if (!b.kamp) return '';
        if (!b.gemt) punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcTagAf(${t.id}, ${b.kamp.id}, ${b.n}, true)">Frigiv banen — kampen tilbage på listen</button>`);
        else punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcAabnResultat(${t.id}, ${b.kamp.id})">Ret resultat</button>`);
    } else if (m) {
        punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcAabnRet(${t.id}, ${m.id})">Ret navne</button>`);
        punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcAabnResultat(${t.id}, ${m.id})">Indtast resultat / W.O.</button>`);
        punkter.push(kcDommerPunkt(t, m));
        if (kcKameraBaner && kcKameraBaner.size) {
            punkter.push(`<button class="kc-menu__punkt" type="button" data-klik="kcStream(${t.id}, ${m.id}, ${!m.stream})">${Ikon('kamera')} ${m.stream ? 'Stop streamen af kampen' : 'Stream kampen'}${!kcKameraBaner.has(b.n) ? '<small>intet kamera</small>' : ''}</button>`);
        }
        if (b.tilstand !== 'venter') {
            punkter.push('<div class="kc-menu__streg"></div>');
            punkter.push(`<button class="kc-menu__punkt kc-menu__punkt--fare" type="button" data-klik="kcTagAf(${t.id}, ${m.id}, ${b.n}, true)">Tag kampen af banen …</button>`);
        }
    } else {
        return '';
    }
    return `<details class="kc-menu">${kcPrikker(`Flere valg for bane ${baneNavnAdmin(b.n)}`)}<div class="kc-menu__liste">${punkter.join('')}</div></details>`;
}

// ---- Klar til bane ----
function kcKlarHtml(t, iGang, baner) {
    const f = kcFilter(t.id);
    const alle = (t.matches || []).filter(m => m.status === 'pending');
    const skjulte = alle.filter(m => m.skjult).length;
    const ventende = alle.filter(m => !m.skjult);
    const mangler = ventende.filter(m => kcManglerNavneSnart(m)).length;
    const raekker = [...new Set(alle.map(m => turneringRaekke(m.label)).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));
    if (f.raekke && !raekker.includes(f.raekke)) f.raekke = '';

    const viste = alle.filter(m => {
        if (m.skjult && !f.skjulte) return false;
        if (f.mangler && !kcManglerNavneSnart(m)) return false;
        if (f.raekke && turneringRaekke(m.label) !== f.raekke) return false;
        return turneringMatcher(f.soeg, kcSoegetekst(m));
    });
    const ledig = baner.find(b => b.tilstand === 'ledig' && !b.naeste);

    return `<section class="kc-panel" aria-label="Klar til bane">
        <div class="kc-panel__top">
            <h3>Klar til bane</h3>
            <span class="kc-panel__antal">${ventende.length} venter · i planens rækkefølge</span>
            <button class="btn-ghost btn-sm kc-skub" type="button" data-klik="kcAabnTilfoej(${t.id})">${Ikon('plus')} Tilføj kamp</button>
        </div>
        <div class="kc-filter">
            ${raekker.length > 1 ? `<select class="kc-felt" aria-label="Række" data-skift="kcSaetFilter(${t.id}, 'raekke', this.value); slipFokus(this)">
                <option value="">Alle rækker</option>
                ${raekker.map(r => `<option value="${kcEsc(r)}" ${r === f.raekke ? 'selected' : ''}>${kcEsc(r)}</option>`).join('')}
            </select>` : ''}
            <input type="search" id="t${t.id}_kcSoeg" class="kc-felt kc-soeg turnering-filter__soeg" placeholder="Søg spiller eller række"
                aria-label="Søg" value="${kcEsc(f.soeg)}" autocomplete="off" data-tast="kcSoeg(${t.id}, this.value)">
            ${mangler || f.mangler ? `<button class="kc-chip kc-chip--advarsel" type="button" aria-pressed="${f.mangler}" data-klik="kcSkiftFilter(${t.id}, 'mangler')">${Ikon('advarsel')} Mangler navne · ${mangler}</button>` : ''}
            ${skjulte ? `<button class="kc-chip" type="button" aria-pressed="${f.skjulte}" data-klik="kcSkiftFilter(${t.id}, 'skjulte')">Vis skjulte · ${skjulte}</button>` : ''}
        </div>
        <div class="kc-liste" data-kc-rul="klar-${t.id}">
            ${viste.length ? viste.map(m => kcKampHtml(t, m, iGang, ledig)).join('')
                : `<p class="kc-liste__tom">${alle.length ? 'Ingen kampe passer til filteret.' : 'Ingen kampe venter.'}</p>`}
        </div>
    </section>`;
}

function kcKampHtml(t, m, iGang, ledig) {
    const [kl, dag] = kcPlanTid(m);
    const maerker = [];
    if (m.skjult) maerker.push('<span class="maerke maerke--neutral">Skjult · spilles ikke med appen</span>');
    if (m.naeste_bane != null) maerker.push(`<span class="maerke maerke--info">Næste på bane ${kcEsc(baneNavnAdmin(m.naeste_bane))}</span>`);
    for (const s of travleSpillere(m, iGang)) maerker.push(`<span class="maerke maerke--afventer">${Ikon('advarsel')} ${kcEsc(s.replace(/ \(bane (\w+)\)$/, ' spiller nu på bane $1'))}</span>`);
    // Navnene kan rettes hele tiden; advarslen kommer først 30 min før start
    if (kcManglerNavneSnart(m)) maerker.push(`<span class="maerke maerke--afventer">${Ikon('advarsel')} Mangler navn</span>`);
    if (kcManglerNavne(m)) maerker.push(`<button class="kc-link" type="button" data-klik="kcAabnRet(${t.id}, ${m.id})">Ret navne</button>`);
    if (m.dommer) maerker.push('<span class="maerke maerke--info">Dommer</span>');
    if (m.stream) maerker.push(`<span class="maerke maerke--info">${Ikon('kamera')} Streames</span>`);

    let valg = '';
    if (m.skjult) {
        valg = `<button class="btn-secondary btn-sm" type="button" data-klik="kcSkjul(${t.id}, [${m.id}], false)">Vis kampen igen</button>`;
    } else {
        const kaldt = kcMs(m.kaldt_op);
        valg = `<label class="kc-kaldt"><input type="checkbox" ${kaldt ? 'checked' : ''} data-skift="kcKaldtOp(${t.id}, ${m.id}, this)">${Ikon('raab')}<span class="fra">Kald op</span><span class="til">Kaldt op${kaldt ? ` ${kcKl(kaldt)}` : ''}</span></label>`;
        if (m.naeste_bane != null) {
            valg += `<div class="kc-saetpaa kc-saetpaa--sekundaer">
                <details class="kc-menu" data-tid="${t.id}" data-kamp="${m.id}" data-fold="kcBanemenuToggle(this)">
                    <summary class="btn-secondary btn-sm kc-saetpaa__alene">Flyt ${Ikon('pilned')}</summary>
                    <div class="kc-menu__liste"></div>
                </details>
            </div>`;
        } else {
            const hoved = ledig
                ? `<button class="btn-primary btn-sm kc-saetpaa__hoved" type="button" data-klik="kcSaetPaa(${t.id}, ${m.id}, ${ledig.n})">Sæt på bane ${kcEsc(baneNavnAdmin(ledig.n))}</button>`
                : '';
            valg += `<div class="kc-saetpaa ${ledig ? 'kc-saetpaa--primaer' : 'kc-saetpaa--sekundaer'}">${hoved}
                <details class="kc-menu" data-tid="${t.id}" data-kamp="${m.id}" data-fold="kcBanemenuToggle(this)">
                    <summary ${ledig ? 'aria-label="Vælg en anden bane"' : 'class="btn-secondary btn-sm kc-saetpaa__alene"'}>${ledig ? '' : 'Sæt i kø '}${Ikon('pilned')}</summary>
                    <div class="kc-menu__liste"></div>
                </details>
            </div>`;
        }
    }
    valg += kcKampMenuHtml(t, m);

    return `<div class="kc-kamp${m.skjult ? ' kc-kamp--skjult' : ''}">
        <div class="kc-kamp__tid">${kl ? `<b>${kl}</b><small>${kcEsc(dag)}</small>` : '<small>–</small>'}</div>
        <div class="kc-kamp__info">
            <div class="kc-kamp__raekke">${kcEsc(m.label || '')}</div>
            <div class="kc-kamp__navne">${kcNavne(m, 0, 'klub')}</div>
        </div>
        <div class="kc-kamp__fod">
            <div class="kc-kamp__maerker">${maerker.join('')}</div>
            <div class="kc-kamp__valg">${valg}</div>
        </div>
    </div>`;
}

const kcDommerPunkt = (t, m) => `<button class="kc-menu__punkt" type="button" data-klik="kcDommer(${t.id}, ${!m.dommer}, ${m.id})">${m.dommer ? 'Ingen dommer på kampen' : 'Dommer på kampen'}</button>`;

function kcKampMenuHtml(t, m) {
    const raekke = turneringRaekke(m.label);
    const p = [];
    p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcAabnRet(${t.id}, ${m.id})">Ret kampen (navne, række)</button>`);
    p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcAabnResultat(${t.id}, ${m.id})">Indtast resultat / W.O.</button>`);
    if (!m.skjult && kcKameraBaner && kcKameraBaner.size) {
        p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcStream(${t.id}, ${m.id}, ${!m.stream})">${Ikon('kamera')} ${m.stream ? 'Stream ikke kampen' : 'Stream kampen …'}</button>`);
    }
    if (!m.skjult && m.status !== 'finished') p.push(kcDommerPunkt(t, m));
    p.push('<div class="kc-menu__streg"></div>');
    if (m.skjult) {
        p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcSkjul(${t.id}, [${m.id}], false)">Vis kampen igen</button>`);
        if (raekke) p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcSkjulRaekke(${t.id}, ${m.id}, false)">Vis hele rækken igen<small>${kcEsc(raekke)}</small></button>`);
    } else {
        p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcSkjul(${t.id}, [${m.id}], true)">Skjul kampen<small>spilles ikke med appen</small></button>`);
        if (raekke) p.push(`<button class="kc-menu__punkt" type="button" data-klik="kcSkjulRaekke(${t.id}, ${m.id}, true)">Skjul hele rækken …<small>${kcEsc(raekke)}</small></button>`);
    }
    p.push(`<button class="kc-menu__punkt kc-menu__punkt--fare" type="button" data-klik="kcLukMenuer(); confirmDeleteTournamentMatch(${t.id}, ${m.id})">${Ikon('slet')} Slet kampen …</button>`);
    return `<details class="kc-menu">${kcPrikker('Flere valg for kampen')}<div class="kc-menu__liste">${p.join('')}</div></details>`;
}

// ---- Til Tournament Software ----
function kcResultatTekst(m) {
    if (m.set_scores === 'W.O.') {
        const vinder = m.winner_team === 1 || m.winner_team === 2 ? m.winner_team : 0;
        // Sætningen står under navnene (venstre kolonne), så en double ikke presser kortet
        return { tal: 'W.O.', note: '', wo: vinder ? `${turneringSide(m, vinder).replace(' & ', ' / ')} vinder på W.O.` : '', maerke: 'W.O.' };
    }
    const foerTid = String(m.set_scores || '').endsWith(AFSLUTTET_FOER_TID);
    const tal = orientHistorySetScoreNumbers(m.set_scores, turneringHold(m.side1_player1, m.side1_player2)).join(', ');
    return { tal: tal || '–', note: foerTid ? 'afsluttet før tid' : '', maerke: foerTid ? 'Afsluttet før tid' : '' };
}

function kcTsHtml(t) {
    const f = kcFilter(t.id);
    const faerdige = kcSynlige(t).filter(m => m.status === 'finished')
        .sort((a, b) => (kcMs(b.finished_at) || 0) - (kcMs(a.finished_at) || 0));
    const mangler = faerdige.filter(m => !m.ts_tastet).length;
    const tastede = faerdige.length - mangler;
    const viste = faerdige.filter(m => !m.ts_tastet || f.tastede || kcTastetNu.has(m.id));

    const linjer = viste.map(m => {
        const r = kcResultatTekst(m);
        const tid = kcMs(m.finished_at);
        const hvor = [tid ? kcKl(tid) : '', m.label || '', m.court_number != null ? `bane ${baneNavnAdmin(m.court_number)}` : ''].filter(Boolean).map(kcEsc).join(' · ');
        return `<div class="kc-ts">
            <div>
                <div class="kc-ts__raekke">${hvor}</div>
                <div class="kc-ts__navne">${kcNavne(m, m.winner_team)}</div>
                ${r.wo ? `<div class="kc-ts__wo">${kcEsc(r.wo)}</div>` : ''}
                <div class="kc-ts__under">${r.maerke ? `<span class="maerke maerke--afventer">${kcEsc(r.maerke)}</span>` : ''}<button class="kc-link" type="button" data-klik="kcAabnResultat(${t.id}, ${m.id})">Ret resultat</button></div>
            </div>
            <div class="kc-ts__resultat">${kcEsc(r.tal)}${r.note ? `<small>${kcEsc(r.note)}</small>` : ''}</div>
            <label class="kc-tastet" title="Tastet i Tournament Software"><input type="checkbox" aria-label="Tastet i Tournament Software" ${m.ts_tastet ? 'checked' : ''}
                data-skift="kcTastet(${t.id}, ${m.id}, this)"><span>${Ikon('flueben')}</span></label>
        </div>`;
    }).join('');

    return `<section class="kc-panel" aria-label="Til Tournament Software">
        <div class="kc-panel__top">
            <h3>Til Tournament Software</h3>
            ${mangler ? `<span class="maerke maerke--afventer">${mangler} mangler at blive tastet</span>` : '<span class="maerke maerke--vundet">Alt er tastet</span>'}
            <span class="kc-panel__antal kc-skub kc-skjul-smal">nyeste øverst</span>
        </div>
        ${kcErTest(t) ? `<p class="kc-test-hjaelp">Testturnering: flueben i <b>Tastet</b> = tastet i Tournament Software. Så får næste runde navne (og Swiss-rækken sin næste runde) ved næste opdatering.</p>` : ''}
        <div class="kc-ts-kolonner"><span>Kamp · vinderen med fed</span><span>Set fra side 1</span><span>Tastet</span></div>
        <div class="kc-liste" data-kc-rul="ts-${t.id}">
            ${linjer || `<p class="kc-liste__tom">${faerdige.length ? 'Alle resultater er tastet.' : 'Ingen færdige kampe endnu.'}</p>`}
        </div>
        <div class="kc-panel__fod">
            <b>${Ikon('flueben')} ${tastede} tastet</b>
            ${tastede ? `<button class="btn-ghost btn-sm" type="button" data-klik="kcSkiftFilter(${t.id}, 'tastede')">${f.tastede ? 'Skjul de tastede' : 'Vis de tastede'}</button>` : ''}
        </div>
    </section>`;
}

// ---- Dialogen: Ret kamp / Resultat / Tilføj kamp (formularerne fra admin-script.js) ----
function kcDialogHtml(t) {
    const kampe = t.matches || [];
    const kamp = (id) => kampe.find(m => m.id === id);
    const ramme = (titel, under, indhold, luk) => `<div class="kc-dialog" role="dialog" aria-modal="true" aria-label="${kcEsc(titel)}">
        <div class="kc-dialog__boks">
            <div class="kc-dialog__titel"><h3>${kcEsc(titel)}</h3><button class="kc-ikonknap" type="button" data-klik="${luk}" aria-label="Luk">${Ikon('kryds')}</button></div>
            ${under ? `<p class="kc-dialog__under">${under}</p>` : ''}
            ${indhold}
        </div>
    </div>`;
    const beskriv = (m) => `${m.label ? `${kcEsc(m.label)} · ` : ''}${kcNavne(m)}`;

    for (const [id, hvor] of turneringResultatAaben) {
        const m = hvor === 'turnering' && kamp(id);
        if (m) return ramme(m.status === 'finished' ? 'Ret resultat' : 'Indtast resultat', beskriv(m),
            renderTurneringResultatForm(t.id, m), `toggleTurneringResultat(${m.id})`);
    }
    for (const id of editingTournamentMatchIds) {
        const m = kamp(id);
        if (m) return ramme('Ret kampen', beskriv(m), renderTournamentMatchEditForm(t.id, m), `cancelEditTournamentMatch(${m.id})`);
    }
    if (kcTilfoejAaben.has(t.id)) {
        return ramme('Tilføj kamp', 'Kampen kommer nederst i "Klar til bane".', `
            <div data-tournament-add-form="${t.id}" class="tilfoej-boks">
                <div class="gitter-felt-tjek">
                    <input type="text" id="t${t.id}_label" placeholder="Række – fx 'U13 HS — Finale'" class="admin-input admin-input--sm">
                    <label class="afkrydsning"><input type="checkbox" id="t${t.id}_doubles" class="afkrydsning-boks"> Double</label>
                </div>
                <div class="gitter-2 luft-under-10">
                    <div><label class="felt-etiket">Side 1 – spiller 1</label><input type="text" id="t${t.id}_side1p1" placeholder="Spillernavn" class="admin-input admin-input--sm"></div>
                    <div><label class="felt-etiket">Side 2 – spiller 1</label><input type="text" id="t${t.id}_side2p1" placeholder="Spillernavn" class="admin-input admin-input--sm"></div>
                    <div id="t${t.id}_side1p2_wrap" style="display:none;"><label class="felt-etiket">Side 1 – makker</label><input type="text" id="t${t.id}_side1p2" placeholder="Makker" class="admin-input admin-input--sm"></div>
                    <div id="t${t.id}_side2p2_wrap" style="display:none;"><label class="felt-etiket">Side 2 – makker</label><input type="text" id="t${t.id}_side2p2" placeholder="Makker" class="admin-input admin-input--sm"></div>
                </div>
                <div class="raekke">
                    <button id="t${t.id}_addBtn" class="btn-primary" type="button">Tilføj kamp</button>
                    <button class="btn-secondary" type="button" data-klik="kcLukTilfoej(${t.id})">Annuller</button>
                </div>
            </div>`, `kcLukTilfoej(${t.id})`);
    }
    return '';
}

// ==================== Genoptegning, rul og ure ====================
// Kaldes af renderTournaments. Returnerer false, når intet skal tegnes om.
function kcTegn(container, tournaments, iGang) {
    // En åben menu eller vælger lukker ikke af sig selv hvert 3. sekund
    if (container.querySelector('.kc details[open]')) return false;
    const html = tournaments.map(t => renderKontrolcenter(t, iGang)).join('');
    if (html === kcSidsteHtml && container.querySelector('.kc')) return false;
    kcSidsteHtml = html;
    const rul = {};
    container.querySelectorAll('[data-kc-rul]').forEach(el => { rul[el.dataset.kcRul] = el.scrollTop; });
    container.innerHTML = html;
    container.querySelectorAll('[data-kc-rul]').forEach(el => {
        if (rul[el.dataset.kcRul]) el.scrollTop = rul[el.dataset.kcRul];
    });
    // Kontrolcenteret fylder resten af skærmen under admins top og menu
    const kc = container.querySelector('.kc');
    if (kc) kc.style.setProperty('--kc-top', `${Math.round(kc.getBoundingClientRect().top + window.scrollY)}px`);
    kcLayoutBaner(container);
    kcTik();
    return true;
}

// ==================== Banernes layout ====================
// Banerne fylder feltet: kolonner og rækker vælges, så alle baner står uden at
// rulle, og kortene bliver så store som muligt — 5 baner på en stor skærm er
// 3 + 2 i fuld højde, ikke 4 + 1 og en tom halvdel. Indholdet vokser med
// kortet (--kc-s; knapper og småtekst halvt så meget, --kc-s2) — og skrumper
// lidt (ned til KC_SKALA_MIN), så 7–10 baner kan stå uden at rulle. Ved
// mange baner bliver højre kolonne smallere (kc-hoved--mange). Kan banerne
// stadig ikke stå (mange baner, lille skærm), ruller feltet som før.
const KC_KORT = { bredde: 340, hoejde: 350, minBredde: 300 }; // kortet ved skala 1 (det højeste: færdig double med næste kamp)
const KC_SKALA_MIN = 0.75;
const KC_SKALA_MAX = 1.8;
const KC_MANGE_BANER = 7;

// Bedste { kol, raekker, s } for n kort i et felt på W × H, eller null
function kcVaelgLayout(n, W, H, gap = 12) {
    let bedst = null;
    for (let kol = 1; kol <= n; kol++) {
        const raekker = Math.ceil(n / kol);
        const b = (W - (kol - 1) * gap) / kol;
        const h = (H - (raekker - 1) * gap) / raekker;
        const s = Math.min(b / KC_KORT.bredde, h / KC_KORT.hoejde);
        if (s < KC_SKALA_MIN || b < KC_KORT.minBredde) continue;
        // Størst muligt kort; ved lige store færrest tomme pladser
        const tomme = kol * raekker - n;
        if (!bedst || s > bedst.raa + 0.01 || (Math.abs(s - bedst.raa) <= 0.01 && tomme < bedst.tomme)) {
            bedst = { kol, raekker, raa: s, tomme };
        }
    }
    return bedst && { kol: bedst.kol, raekker: bedst.raekker, s: Math.min(KC_SKALA_MAX, bedst.raa) };
}

let kcLayoutObs = null;
function kcLayoutBaner(container = document) {
    if (kcLayoutObs) kcLayoutObs.disconnect();
    container.querySelectorAll('.kc-baner').forEach(el => {
        kcSaetLayout(el);
        if (typeof ResizeObserver === 'function') {
            kcLayoutObs = kcLayoutObs || new ResizeObserver(poster => poster.forEach(p => {
                const baner = p.target.querySelector('.kc-baner');
                if (baner) kcSaetLayout(baner);
            }));
            kcLayoutObs.observe(el.parentElement);
        }
    });
}

function kcSaetLayout(el) {
    const hoved = el.parentElement;
    const n = el.querySelectorAll(':scope > .kc-bane').length;
    let valg = null;
    // Under 1100 px står banerne over listerne, og siden ruller
    const bred = window.innerWidth > 1100;
    if (hoved) hoved.classList.toggle('kc-hoved--mange', bred && n >= KC_MANGE_BANER);
    if (n && hoved && bred) {
        const st = getComputedStyle(hoved);
        const H = hoved.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom);
        valg = kcVaelgLayout(n, el.getBoundingClientRect().width, H, parseFloat(getComputedStyle(el).rowGap) || 12);
    }
    const noegle = valg ? `${valg.kol}x${valg.raekker}@${valg.s.toFixed(2)}` : '';
    if (el.dataset.kcLayout === noegle) return;
    el.dataset.kcLayout = noegle;
    el.classList.toggle('kc-baner--fyld', !!valg);
    if (valg) {
        el.style.setProperty('--kc-kol', valg.kol);
        el.style.setProperty('--kc-raekker', valg.raekker);
        el.style.setProperty('--kc-s', valg.s.toFixed(3));
        el.style.setProperty('--kc-s2', (1 + (valg.s - 1) / 2).toFixed(3));
    } else {
        ['--kc-kol', '--kc-raekker', '--kc-s', '--kc-s2'].forEach(v => el.style.removeProperty(v));
    }
}

function kcFuld(til) {
    const synlig = document.getElementById('tournamentSection')?.style.display !== 'none';
    document.body.classList.toggle('kc-fuld', !!til && synlig);
    if (!til) kcSidsteHtml = '';
}

// Tegn nu (efter et klik), også selv om data er de samme
function kcTegnNu() {
    kcSidsteHtml = '';
    renderTournaments(sidsteTurneringer);
}

function kcTik() {
    const nu = Date.now();
    document.querySelectorAll('.kc [data-kc-op]').forEach(el => { el.textContent = kcMmss((nu - Number(el.dataset.kcOp)) / 1000); });
    document.querySelectorAll('.kc [data-kc-ned]').forEach(el => { el.textContent = kcMmss((Number(el.dataset.kcNed) - nu) / 1000); });
    document.querySelectorAll('.kc [data-kc-klok]').forEach(el => { el.textContent = kcKl(nu); });
}
setInterval(() => { if (document.body.classList.contains('kc-fuld')) kcTik(); }, 1000);

function kcLukMenuer(undtagen = null) {
    document.querySelectorAll('.kc details[open]').forEach(d => {
        if (d !== undtagen && !(undtagen && d.contains(undtagen))) d.open = false;
    });
}
// Klik ved siden af lukker menuerne; Escape lukker menu og dialog
document.addEventListener('click', (e) => {
    document.querySelectorAll('.kc details[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
});
// Menuerne lægger sig oven på alt (position: fixed) ud fra knappen — inde i de
// rullende lister blev de ellers klippet af listens kant. Under knappen, eller
// over den, når der er mere plads dér
document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.open || !d.matches || !d.matches('.kc details.kc-menu')) return;
    const liste = d.querySelector('.kc-menu__liste');
    const r = d.querySelector('summary').getBoundingClientRect();
    const under = window.innerHeight - r.bottom, over = r.top;
    Object.assign(liste.style, { position: 'fixed', left: 'auto', right: `${Math.max(8, window.innerWidth - r.right)}px` });
    if (under < 320 && over > under) {
        Object.assign(liste.style, { top: 'auto', bottom: `${window.innerHeight - r.top + 6}px`, maxHeight: `${over - 16}px` });
    } else {
        Object.assign(liste.style, { bottom: 'auto', top: `${r.bottom + 6}px`, maxHeight: `${under - 16}px` });
    }
    // Telefon: en bred menu under en knap midt på skærmen må ikke stikke ud til venstre
    const ud = 8 - liste.getBoundingClientRect().left;
    if (ud > 0) liste.style.right = `${Math.max(8, window.innerWidth - r.right - ud)}px`;
}, true);
// Rulles der (siden eller en liste), lukker de åbne menuer — de står fast på skærmen
document.addEventListener('scroll', (e) => {
    const el = e.target;
    if (el && el.closest && el.closest('.kc-menu__liste, .kc-vaelger__panel')) return;
    if (document.querySelector('.kc details.kc-menu[open]')) {
        document.querySelectorAll('.kc details.kc-menu[open]').forEach(d => { d.open = false; });
    }
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !document.body.classList.contains('kc-fuld')) return;
    if (document.querySelector('.kc details[open]')) { kcLukMenuer(); return; }
    const luk = document.querySelector('.kc-dialog .kc-dialog__titel .kc-ikonknap');
    if (luk) luk.click();
});

// Baner med kamera (livestream) — til "Stream kampen". Hentes højst hvert minut;
// uden adgang til livestream (rolle) vises valget ikke
async function kcHentKamera() {
    if (!AdminMenu.maaSe('livestream') || Date.now() - kcKameraHentet < 60000) return;
    kcKameraHentet = Date.now();
    try {
        const ls = await api.getLivestream();
        const aktive = new Set((ls.baner || []).filter(b => b.enabled).map(b => b.bane));
        kcKameraBaner = new Set((ls.kameraer || []).map(k => Number(k.bane)).filter(n => n && aktive.has(n)));
    } catch (e) {
        kcKameraBaner = new Set();
    }
}

// ==================== Handlinger ====================
// Skærmene skifter med det samme (config-event); går det galt, hopper kontakten tilbage
// Fra knapperne (data-klik/data-skift): "nu" kun, når den skal slås til med det samme
const kcSkaermeValg = (tilstand, visQr, nu) => (nu ? { tilstand, visQr, nu: true } : { tilstand, visQr });
function kcSkaerme(felt, tilstand, visQr, nu) { return kcSaetSkaerme(felt, kcSkaermeValg(tilstand, visQr, nu)); }
function kcAabnOversigt() { kcLukMenuer(); window.open('oversigt.html', '_blank'); }

async function kcSaetSkaerme(felt, valg) {
    felt.disabled = true;
    try {
        const { skaerme } = await api.setTurneringSkaerme(valg);
        AdminUI.kvittering(skaermBesked(skaerme));
        kcLukMenuer();
        await loadActiveTournaments();
    } catch (err) {
        if (felt.type === 'checkbox') felt.checked = !felt.checked;
        showMessage('Fejl', 'Kunne ikke ændre skærmene: ' + (err.message || err));
    }
    felt.disabled = false;
}

function kcFind(tid, mid) {
    const t = sidsteTurneringer.find(x => x.id === tid);
    return t && (t.matches || []).find(m => m.id === mid);
}
async function kcGoer(fn, fejltekst) {
    kcLukMenuer();
    try {
        await fn();
    } catch (err) {
        showMessage('Fejl', (err && err.status === 409 && err.message) || `${fejltekst} ${err && err.message ? `(${err.message})` : ''}`);
    }
    await loadActiveTournaments();
    kcTegnNu();
}

function kcSaetFilter(tid, noegle, vaerdi) { kcFilter(tid)[noegle] = vaerdi; kcTegnNu(); }
function kcSkiftFilter(tid, noegle) { const f = kcFilter(tid); f[noegle] = !f[noegle]; if (noegle === 'tastede') kcTastetNu.clear(); kcTegnNu(); }
let kcSoegTimer = null;
function kcSoeg(tid, vaerdi) {
    kcFilter(tid).soeg = vaerdi;
    clearTimeout(kcSoegTimer);
    kcSoegTimer = setTimeout(kcTegnNu, 200);
}

function kcSkiftOpret() {
    kcLukMenuer();
    kcOpretAaben = !kcOpretAaben;
    loadActiveTournaments().then(kcTegnNu);
    if (kcOpretAaben) window.scrollTo({ top: 0, behavior: 'smooth' });
}
function kcAabnTilfoej(tid) { kcLukMenuer(); kcTilfoejAaben.add(tid); kcTegnNu(); document.getElementById(`t${tid}_label`)?.focus(); }
// Lukkes også, når kampen er tilføjet (addTournamentMatchFromForm i admin-script.js).
// Formularen fjernes før genoptegningen: ellers gemte captureTournamentDrafts den som
// kladde igen, og næste kamp startede med den forriges navne og Double
function kcLukTilfoej(tid) {
    kcTilfoejAaben.delete(tid);
    document.querySelector(`[data-tournament-add-form="${tid}"]`)?.remove();
    tournamentDraftState.delete(String(tid));
    kcTegnNu();
}
function kcAabnRet(tid, mid) { kcLukMenuer(); editingTournamentMatchIds.clear(); editingTournamentMatchIds.add(mid); kcTegnNu(); }
function kcAabnResultat(tid, mid) {
    kcLukMenuer();
    turneringResultatAaben.clear();
    turneringResultatKladde.clear();
    turneringResultatAaben.set(mid, 'turnering');
    kcTegnNu();
}

// Sæt kampen på banen nu (samme vej som før: tildelTurneringskampBane)
async function kcSaetPaa(tid, mid, bane) {
    kcLukMenuer();
    await tildelTurneringskampBane(tid, mid, bane);
    kcTegnNu();
}
function kcSaetIKoe(tid, mid, bane) {
    return kcGoer(() => api.updateTournamentMatch(tid, mid, { naesteBane: bane }), 'Kampen kunne ikke sættes i kø.');
}
function kcFjernKoe(tid, mid) {
    return kcGoer(() => api.updateTournamentMatch(tid, mid, { naesteBane: null }), 'Kampen kunne ikke fjernes fra køen.');
}

// Banen er færdig: frigiv den. Står der en kamp i kø, kommer den på (serveren)
function kcStartNaeste(tid, bane) {
    return kcGoer(() => api.resetGameState(bane), `Bane ${baneNavnAdmin(bane)} kunne ikke frigives.`);
}
async function kcFrigiv(tid, bane, udenNaeste) {
    const b = (kcBaneData.get(tid) || []).find(x => x.n === bane);
    if (udenNaeste && b && b.naeste) {
        const ok = await BadmintonUtils.confirmDialog(`Frigiv bane ${baneNavnAdmin(bane)}?`,
            `Banen bliver ledig, og den næste kamp (${turneringSide(b.naeste, 1)} mod ${turneringSide(b.naeste, 2)}) kommer tilbage på listen.`,
            { okText: 'Frigiv banen' });
        if (!ok) return;
    }
    return kcGoer(async () => {
        if (udenNaeste && b && b.naeste) await api.updateTournamentMatch(tid, b.naeste.id, { naesteBane: null });
        await api.resetGameState(bane);
    }, `Bane ${baneNavnAdmin(bane)} kunne ikke frigives.`);
}

// Kampen af banen og tilbage på listen som ventende (stillingen på banen ryddes)
async function kcTagAf(tid, mid, bane, spurgt) {
    kcLukMenuer();
    const m = kcFind(tid, mid);
    if (spurgt) {
        const ok = await BadmintonUtils.confirmDialog(`Tag kampen af bane ${baneNavnAdmin(bane)}?`,
            `${m ? `${turneringSide(m, 1)} mod ${turneringSide(m, 2)}` : 'Kampen'} kommer tilbage på listen som ventende. Stillingen på banen går tabt.`,
            { danger: true, okText: 'Tag af banen' });
        if (!ok) return;
    }
    return kcGoer(async () => {
        await api.updateTournamentMatch(tid, mid, { status: 'pending', courtNumber: null });
        await api.resetGameState(bane);
    }, 'Kampen kunne ikke tages af banen.');
}

async function kcKaldtOp(tid, mid, el) {
    el.blur();
    const til = el.checked;
    try {
        await api.updateTournamentMatch(tid, mid, { kaldtOp: til });
    } catch (err) {
        el.checked = !til;
        showMessage('Fejl', 'Kunne ikke gemme "Kaldt op".');
        return;
    }
    await loadActiveTournaments();
}

async function kcTastet(tid, mid, el) {
    el.blur();
    const til = el.checked;
    kcTastetNu.add(mid);                 // bliver stående, så et fejlklik kan rettes
    try {
        await api.updateTournamentMatch(tid, mid, { tsTastet: til });
    } catch (err) {
        el.checked = !til;
        showMessage('Fejl', 'Kunne ikke gemme "Tastet i TS".');
        return;
    }
    await loadActiveTournaments();
}

function kcSkjul(tid, ids, skjult) {
    return kcGoer(() => api.skjulTurneringskampe(tid, ids, skjult), skjult ? 'Kampene kunne ikke skjules.' : 'Kampene kunne ikke vises igen.');
}
async function kcSkjulRaekke(tid, mid, skjult) {
    kcLukMenuer();
    const t = sidsteTurneringer.find(x => x.id === tid);
    const m = kcFind(tid, mid);
    if (!t || !m) return;
    const raekke = turneringRaekke(m.label);
    const ids = (t.matches || []).filter(x => x.status === 'pending' && !!x.skjult !== skjult && turneringRaekke(x.label) === raekke).map(x => x.id);
    if (!ids.length) return;
    if (skjult) {
        const ok = await BadmintonUtils.confirmDialog(`Skjul rækken "${raekke}"?`,
            `De ${ids.length} ventende kampe i rækken spilles ikke med appen (fx i en anden hal). De står ikke i listerne og tæller ikke med — også når turneringen opdateres fra Tournament Software. Du kan vise dem igen under "Vis skjulte".`,
            { okText: `Skjul ${ids.length} kampe` });
        if (!ok) return;
    }
    return kcSkjul(tid, ids, skjult);
}

// Dommerknapper på tabletten: hele turneringen, eller kun én kamp (mid)
function kcDommer(tid, til, mid) {
    kcLukMenuer();
    return kcGoer(() => api.setTurneringDommer(tid, til, mid), 'Kunne ikke gemme. Prøv igen.');
}

// Stream én kamp: kun når begge spillere (og forældre til spillere under 18) har sagt ja
async function kcStream(tid, mid, til) {
    kcLukMenuer();
    const m = kcFind(tid, mid);
    if (!m) return;
    if (til) {
        const ok = await BadmintonUtils.confirmDialog('Stream kampen?',
            `${turneringSide(m, 1)} mod ${turneringSide(m, 2)} sendes live på YouTube, når kampen spilles på en bane med kamera — én video for kampen.\n\n`
            + 'Sig kun ja, hvis begge spillere har sagt ja til at blive optaget — og deres forældre, hvis en spiller er under 18 år.\n\n'
            + 'Videoens titel viser række, klub og bane — ikke spillernes navne.',
            { okText: 'Ja, alle har sagt ja' });
        if (!ok) return;
    } else if (m.status === 'active') {
        const ok = await BadmintonUtils.confirmDialog('Stop streamen?',
            'Kampen er i gang. Udsendelsen stoppes, og det, der er sendt af kampen, slettes på YouTube.',
            { danger: true, okText: 'Stop og slet' });
        if (!ok) return;
    }
    return kcGoer(() => api.updateTournamentMatch(tid, mid, { stream: til }), 'Kunne ikke ændre streamen.');
}

// ---- Vælgerne (bygges, når de åbnes) ----
function kcVaelgerToggle(el) {
    if (!el.open) return;
    kcLukMenuer(el);
    const tid = Number(el.dataset.tid), bane = Number(el.dataset.bane), hvad = el.dataset.hvad;
    const t = sidsteTurneringer.find(x => x.id === tid);
    if (!t) return;
    const iGang = spillereIGang(sidsteTurneringer);
    const kandidater = kcVentende(t).filter(m => m.naeste_bane == null);
    const forslag = kcForslag(t, iGang);
    const panel = el.querySelector('.kc-vaelger__panel');
    panel.innerHTML = `
        <div class="kc-vaelger__titel"><span>${hvad === 'koe' ? `Næste kamp på bane ${kcEsc(baneNavnAdmin(bane))}` : `Kamp til bane ${kcEsc(baneNavnAdmin(bane))}`}</span>
            <button class="kc-ikonknap" type="button" data-klik="lukDetails(this)" aria-label="Luk">${Ikon('kryds')}</button></div>
        <input type="search" class="kc-felt" placeholder="Søg spiller eller række" aria-label="Søg" data-tast="kcVaelgerSoeg(this)">
        <div class="kc-vaelger__liste">
            ${kandidater.map(m => {
                const travle = travleSpillere(m, iGang);
                const note = travle.length ? `<span class="maerke maerke--afventer" title="${kcEsc(travle.join(', '))}">Spiller nu</span>`
                    : kcManglerNavne(m) ? '<span class="maerke maerke--afventer">Mangler navn</span>'
                    : m === forslag ? '<span class="maerke maerke--vundet">Forslag</span>' : '<span></span>';
                return `<button class="kc-vaelger__kamp" type="button" data-soeg="${kcEsc(kcSoegetekst(m).toLowerCase())}"
                    data-klik="kcVaelg(${tid}, ${m.id}, ${bane}, '${hvad}')">
                    <span class="kc-vaelger__tid">${kcEsc(kcPlanTid(m)[0] || '–')}</span>
                    <span><b>${kcHold(m, 1, 'klub')} <i>mod</i> ${kcHold(m, 2, 'klub')}</b><small>${kcEsc(m.label || '')}</small></span>
                    ${note}
                </button>`;
            }).join('') || '<p class="kc-vaelger__tom">Ingen ventende kampe.</p>'}
        </div>`;
}
function kcVaelgerSoeg(input) {
    const s = input.value.toLowerCase().replace(/\s+/g, ' ').trim();
    input.closest('.kc-vaelger__panel').querySelectorAll('.kc-vaelger__kamp').forEach(k => {
        k.hidden = !!s && !k.dataset.soeg.includes(s);
    });
}
function kcVaelg(tid, mid, bane, hvad) {
    kcLukMenuer();
    return hvad === 'koe' ? kcSaetIKoe(tid, mid, bane) : kcSaetPaa(tid, mid, bane);
}

// "Sæt på bane ▾" / "Flyt ▾" i listen: banerne nu og i kø
function kcBanemenuToggle(el) {
    if (!el.open) return;
    kcLukMenuer(el);
    const tid = Number(el.dataset.tid), mid = Number(el.dataset.kamp);
    const m = kcFind(tid, mid);
    const baner = kcBaneData.get(tid) || [];
    if (!m) return;
    const kamera = (n) => (m.stream && kcKameraBaner && !kcKameraBaner.has(n) ? ' · intet kamera' : '');
    const punkt = (n, tekst, lille, fn, forslag = false) => `<button class="kc-menu__punkt${forslag ? ' kc-menu__punkt--forslag' : ''}" type="button"
        data-klik="${fn}"><span class="kc-bane-nr">BANE ${kcEsc(baneNavnAdmin(n))}</span>${tekst}${kamera(n)}<small>${lille}</small></button>`;

    const nu = baner.filter(b => (b.tilstand === 'ledig' && !b.naeste) || (b.tilstand === 'faerdig' && b.gemt && !b.naeste));
    const koe = baner.filter(b => !nu.includes(b) && !b.naeste && b.tilstand !== 'ledig')
        .sort((a, b) => (a.rest ?? 1e9) - (b.rest ?? 1e9));
    const optaget = baner.filter(b => b.naeste && b.naeste.id !== mid).map(b => b.n);
    const ud = [];
    if (nu.length) {
        ud.push('<div class="kc-menu__titel">Sæt på bane nu</div>');
        nu.forEach((b, i) => ud.push(punkt(b.n, b.tilstand === 'ledig' ? 'Ledig' : 'Kamp færdig', i === 0 ? 'forslag' : '',
            `kcSaetPaa(${tid}, ${mid}, ${b.n})`, i === 0)));
    }
    if (koe.length) {
        ud.push('<div class="kc-menu__titel">Sæt i kø som næste kamp</div>');
        koe.forEach(b => {
            const lille = b.tilstand === 'venter' ? 'venter på start'
                : b.tilstand === 'faerdig' ? 'kamp færdig'
                : b.rest != null ? `færdig ca. ${kcKl(Date.now() + b.rest * 1000)}`
                    + (b.lang != null && b.lang - b.rest >= 60 ? ` · 3. sæt ${kcKl(Date.now() + b.lang * 1000)}` : '') : '';
            const tekst = { igang: 'I gang', pause: 'Pause', venter: 'Venter', faerdig: 'Færdig' }[b.tilstand] || '';
            ud.push(punkt(b.n, tekst, lille, `kcSaetIKoe(${tid}, ${mid}, ${b.n})`));
        });
    }
    if (m.naeste_bane != null) {
        ud.push('<div class="kc-menu__streg"></div>');
        ud.push(`<button class="kc-menu__punkt" type="button" data-klik="kcFjernKoe(${tid}, ${mid})">${Ikon('kryds')} Fjern fra køen på bane ${kcEsc(baneNavnAdmin(m.naeste_bane))}</button>`);
    }
    if (optaget.length) {
        ud.push('<div class="kc-menu__streg"></div>');
        ud.push(`<div class="kc-menu__punkt kc-menu__punkt--info">${optaget.length === 1 ? `Bane ${baneNavnAdmin(optaget[0])} har` : `Bane ${optaget.slice(0, -1).map(baneNavnAdmin).join(', ')} og ${baneNavnAdmin(optaget[optaget.length - 1])} har`} allerede en næste kamp</div>`);
    }
    if (!ud.length) ud.push('<div class="kc-menu__punkt kc-menu__punkt--info">Ingen baner sat op</div>');
    el.querySelector('.kc-menu__liste').innerHTML = ud.join('');
}
