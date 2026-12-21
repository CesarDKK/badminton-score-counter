'use strict';
const express = require('express');
const router = express.Router();
const { brugerTekst } = require('../config/brugerTekst');
const { authMiddleware } = require('../middleware/auth');
const { requirePage } = require('../middleware/pagePermission');
const testTurnering = require('../config/testTurnering');
const { queryOne } = require('../config/database');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const TS_BASE = 'https://badmintondenmark.tournamentsoftware.com';

// Cache consent-cookies pr. host i ~12t — siden ændrer dem sjældent, og vi sparer
// to ekstra requests per import.
let _consentCookieHeader = null;
let _consentCookieExpires = 0;

// Etablér consent-session ved at GET /cookiewall (sætter initial st-cookie)
// efterfulgt af POST /cookiewall/Save (opdaterer st til c=1&cp=7).
// Returnerer en Cookie-header der kan genbruges til efterfølgende requests.
async function establishConsent(force = false) {
    if (!force && _consentCookieHeader && Date.now() < _consentCookieExpires) {
        return _consentCookieHeader;
    }

    // Step 1: GET cookiewall for at få ASP.NET_SessionId + initial st-cookie
    const initResp = await fetch(`${TS_BASE}/cookiewall?returnurl=%2F`, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(12000),
        redirect: 'manual'
    });
    const cookies = collectCookies(initResp.headers);

    // Step 2: POST consent-form. 302-redirect forventet — vi følger ikke (vi vil bare have cookien).
    const formData = new URLSearchParams();
    formData.append('ReturnUrl', '/');
    formData.append('SettingsOpen', 'false');
    formData.append('CookiePurposes', '1');
    formData.append('CookiePurposes', '2');
    formData.append('CookiePurposes', '3');
    formData.append('CookiePurposes', '4');

    const saveResp = await fetch(`${TS_BASE}/cookiewall/Save`, {
        method: 'POST',
        headers: {
            'User-Agent': BROWSER_UA,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Cookie': cookieHeader(cookies)
        },
        body: formData.toString(),
        signal: AbortSignal.timeout(12000),
        redirect: 'manual'
    });
    mergeCookies(cookies, saveResp.headers);

    const header = cookieHeader(cookies);
    _consentCookieHeader = header;
    _consentCookieExpires = Date.now() + 12 * 60 * 60 * 1000;
    return header;
}

// Saml cookies fra Set-Cookie headers til simpel {name: value}-map
function collectCookies(headers) {
    const cookies = {};
    // node fetch lavet headers.getSetCookie() i nyere versioner
    const setCookies = typeof headers.getSetCookie === 'function'
        ? headers.getSetCookie()
        : headers.raw ? headers.raw()['set-cookie'] || [] : [];
    for (const sc of setCookies) {
        const eq = sc.indexOf('=');
        const semi = sc.indexOf(';');
        if (eq === -1) continue;
        const name = sc.substring(0, eq).trim();
        const value = sc.substring(eq + 1, semi === -1 ? sc.length : semi).trim();
        cookies[name] = value;
    }
    return cookies;
}

function mergeCookies(existing, headers) {
    const fresh = collectCookies(headers);
    Object.assign(existing, fresh);
}

function cookieHeader(cookies) {
    return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
}

// Træk tournament ID ud af brugerens URL — accepterer hele tournament-URL eller bare UUID
function extractTournamentId(input) {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const m = trimmed.match(uuidRegex);
    return m ? m[0].toLowerCase() : null;
}

// Hent en page fra tournamentsoftware.com med etableret consent-session
function fetchTournamentPage(tournamentId, subPage, valg) {
    return fetchTsSti(subPage ? `/tournament/${tournamentId}/${subPage}` : `/tournament/${tournamentId}`, valg);
}

// Sider hentet fra TS ("sti" -> { html, at }). Den automatiske opdatering
// genbruger en side, der er yngre end maxAlder, så TS ikke rammes unødigt
// (fx søndagens kampe om lørdagen). maxAlder 0 = hent altid (import og
// "Opdater"-knappen). Ryddes for sider ældre end en time.
const _sideCache = new Map();
const SIDE_CACHE_RYD_MS = 60 * 60 * 1000;

// Hent en vilkårlig sti på TS (fx /sport/drawmatches.aspx?...) med consent-session
async function fetchTsSti(sti, { maxAlder = 0 } = {}) {
    const nu = Date.now();
    const gemt = _sideCache.get(sti);
    if (maxAlder > 0 && gemt && nu - gemt.at < maxAlder) return gemt.html;
    const html = await hentTsSti(sti);
    for (const [k, v] of _sideCache) if (nu - v.at > SIDE_CACHE_RYD_MS) _sideCache.delete(k);
    _sideCache.set(sti, { html, at: nu });
    return html;
}

async function hentTsSti(sti, _retry = 0) {
    const cookie = await establishConsent(_retry > 0);
    const url = `${TS_BASE}${sti}`;
    const resp = await fetch(url, {
        headers: {
            'User-Agent': BROWSER_UA,
            'Accept': 'text/html,application/xhtml+xml',
            'Cookie': cookie
        },
        signal: AbortSignal.timeout(20000)
    });
    if (!resp.ok) {
        const err = new Error(`Kunne ikke hente turneringsside (HTTP ${resp.status})`);
        err.status = resp.status;
        throw err;
    }
    const html = await resp.text();
    const isWall = html.includes('class="message-page__modal"') && html.includes('cookiewall');
    // Hvis vi stadig får cookie-wall-siden, prøv at re-etablere consent én gang
    if (isWall && _retry < 1) {
        return hentTsSti(sti, _retry + 1);
    }
    return html;
}

// Decode de almindelige HTML-entiteter vi ser i navne
function decodeHtmlEntities(s) {
    if (!s) return s;
    return s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

// Træk turneringsnavn fra <title>...</title> eller <h2 class="hgroup__heading">
function parseTournamentName(html) {
    const h2 = html.match(/<h2[^>]*class="[^"]*hgroup__heading[^"]*"[^>]*>\s*([^<]+?)\s*<\/h2>/);
    if (h2) return decodeHtmlEntities(h2[1]).trim();
    const title = html.match(/<title>\s*([^<|]+?)\s*(?:\||<)/i);
    if (title) return decodeHtmlEntities(title[1]).trim();
    return '';
}

// ---- Spillesteder ----
//
// En turnering kan spilles flere steder (fx Valbyhallen, KMB 2010, BC37). Kampe-
// siden har en vælger <select class="js-location-selection-select"> med
// stederne (value = TS' locationid, 0 = "Alle spillesteder"), og hver kamp har
// sit sted i hovedets info-knap: title="Valbyhallen", eller når kampen har en
// bane og en varighed: title="Varighed: 19m | Engelsborghallen - 06".
// Returnerer [{ id, name }] (tom, hvis turneringen ikke har vælgeren).
function parseTournamentLocations(html) {
    const sel = String(html || '').match(/<select[^>]*js-location-selection-select[^>]*>([\s\S]*?)<\/select>/);
    if (!sel) return [];
    const steder = [];
    for (const o of sel[1].matchAll(/<option[^>]*value="(\d+)"[^>]*>\s*([^<]*?)\s*<\/option>/g)) {
        const id = parseInt(o[1], 10);
        const name = decodeHtmlEntities(o[2]).trim();
        if (id > 0 && name && !steder.some(s => s.name === name)) steder.push({ id, name });
    }
    return steder;
}

// Kampens spillested ud fra info-knappens title: det længste kendte sted, der
// står i teksten (så "Gladsaxe Søborg U9" ikke bliver til "Gladsaxe Søborg").
// '' hvis intet kendt sted står der.
function kampensSpillested(title, steder) {
    const t = String(title || '').toLowerCase();
    if (!t) return '';
    let bedst = '';
    for (const s of steder) {
        if (s.name.length > bedst.length && t.includes(s.name.toLowerCase())) bedst = s.name;
    }
    return bedst;
}

// Kun kampe fra de valgte spillesteder. steder: navne, eller tom/null = alle.
function filtrerSpillesteder(matches, steder) {
    if (!Array.isArray(steder) || steder.length === 0) return matches;
    const valgt = new Set(steder);
    return matches.filter(m => valgt.has(m.location || ''));
}

// Parser dag-tabs fra Matches-siden — strukturen er <a data-value="YYYYMMDD">
// med en <time datetime="YYYY-MM-DDTHH:MM:SS"> indeni + dansk dato-display.
// Returnerer liste af {date: "YYYY-MM-DD", value: "YYYYMMDD", label: "lø 30. maj"}
function parseTournamentDays(html) {
    const days = [];
    const tabRegex = /<a[^>]*data-value="(\d{8})"[^>]*data-href="[^"]*MatchesInDay[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = tabRegex.exec(html)) !== null) {
        const value = m[1]; // YYYYMMDD
        const inner = m[2];
        const isoDate = `${value.substring(0, 4)}-${value.substring(4, 6)}-${value.substring(6, 8)}`;

        // Træk display-fragmenter ud af <time>-elementet
        const weekday = (inner.match(/class="date__weekday"[^>]*>([^<]+)</)?.[1] || '').trim();
        const day = (inner.match(/class="date__day"[^>]*>([^<]+)</)?.[1] || '').trim();
        const month = (inner.match(/class="date__month"[^>]*>([^<]+)</)?.[1] || '').trim();

        const label = [decodeHtmlEntities(weekday), day && `${day}.`, decodeHtmlEntities(month)]
            .filter(Boolean)
            .join(' ');

        if (!days.find(d => d.value === value)) {
            days.push({ date: isoDate, value, label: label || isoDate });
        }
    }
    return days;
}

// Parser hele Matches-siden — returnerer en liste af kampe.
// HTML-strukturen er konsistent: hver kamp er i <div class="match match--list"> med
// to <div class="match__row">-sektioner (én per side), og hver række har 1-2
// <a data-player-id="..."><span class="nav-link__value">NAVN</span></a>.
function parseMatchesHtml(html) {
    const matches = [];
    const alle = html.split('<div class="match match--list">');
    const chunks = alle.slice(1);
    // Kampene står grupperet under et tidspunkt (<h5 class="match-group__header">09:30</h5>).
    // Overskriften for den næste gruppe står sidst i den forrige kamps stykke.
    let tid = sidsteTidsoverskrift(alle[0]) || '';

    for (const chunk of chunks) {
        const plannedTime = tid;
        const nyTid = sidsteTidsoverskrift(chunk);
        if (nyTid !== null) tid = nyTid;

        // Begræns til denne match-blok. Vi splittede allerede på match__list-opener,
        // så chunk indeholder denne match + start af næste matchs <li>-wrapper. Cut'er
        // ved den næste match-group__item så vi ikke ved en fejl plukker den næste
        // match's header op. (NB: kan IKKE bruge </li> som markør — match-headeren har
        // selv interne <li>-items.)
        const nextWrapperIdx = chunk.indexOf('<li class="match-group__item">');
        const block = nextWrapperIdx > -1 ? chunk.substring(0, nextWrapperIdx) : chunk;

        // Header indeholder kategori + runde
        const bodyStart = block.indexOf('<div class="match__body">');
        const header = bodyStart > -1 ? block.substring(0, bodyStart) : block;
        const body = bodyStart > -1 ? block.substring(bodyStart) : '';

        // Kategori — første nav-link__value i headeren (peger på draw-linket)
        const categoryMatch = header.match(/class="nav-link__value">\s*([^<]+?)\s*<\/span>/);
        const category = categoryMatch ? decodeHtmlEntities(categoryMatch[1]).trim() : '';

        // Draw-id — TS eksponerer intet per-kamp GUID, men hver kamp-header linker til
        // sin draw (pulje/lodtrækning) via draw.aspx?...&draw=NN. draw er globalt unikt
        // pr. turnering, og sammen med runde + ordinal udgør det vores stabile join-nøgle
        // ved gen-import. &amp; pga. HTML-escaping i href.
        const drawMatch = header.match(/draw\.aspx\?id=[^"&]+&(?:amp;)?draw=(\d+)/);
        const drawId = drawMatch ? drawMatch[1] : '';

        // Runde — round-spanet har strukturen <span title="X" class="nav-link"><span class="nav-link__value">
        // Dette mønster matcher KUN round-spanet og IKKE venue-spanet (venuen har class før title
        // og flere klasse-navne). Dækker "Runde 1/2/3", "1/8", "Kvartfinale", "Semifinale", "Finale" osv.
        const roundMatch = header.match(/<span title="([^"]+)" class="nav-link"><span class="nav-link__value">/);
        const round = roundMatch ? decodeHtmlEntities(roundMatch[1]).trim() : '';

        // Spillestedet står i info-knappens title (se kampensSpillested)
        const asideMatch = header.match(/match__header-aside[\s\S]*?\stitle="([^"]*)"/);
        const venueTitle = asideMatch ? decodeHtmlEntities(asideMatch[1]).trim() : '';

        // Find positionerne af side 1 og side 2's match__row åbnere
        const rowOpener = /<div class="match__row\s/g;
        const rowPositions = [];
        let m;
        while ((m = rowOpener.exec(body)) !== null) {
            rowPositions.push(m.index);
            if (rowPositions.length >= 2) break;
        }
        if (rowPositions.length < 2) continue;

        // Side 1: fra første row til anden row
        const side1Section = body.substring(rowPositions[0], rowPositions[1]);
        // Side 2: fra anden row til match__result / match__btn / match__footer / match__row-wrapper-end
        const candidateEnds = ['<div class="match__result"', '<div class="match__btn"', '<div class="match__footer"'];
        let side2End = body.length;
        for (const marker of candidateEnds) {
            const idx = body.indexOf(marker, rowPositions[1]);
            if (idx > -1 && idx < side2End) side2End = idx;
        }
        const side2Section = body.substring(rowPositions[1], side2End);

        const side1Full = extractPlayers(side1Section);
        const side2Full = extractPlayers(side2Section);
        const ts = kampStatus(body, rowPositions, {
            1: side1Full.some(p => p.afmeldt),
            2: side2Full.some(p => p.afmeldt)
        });
        const side1Players = side1Full.map(p => p.name);
        const side2Players = side2Full.map(p => p.name);

        // Vi importerer ALLE kampe — inkl. semi/finaler hvor spillerne endnu ikke er kendt
        // (TBD/placeholder-kampe). Brugeren kan så redigere navnene løbende når de afgøres.

        // Bestem doubles ud fra kategori-suffix (HD/DD/MD) — kan ikke baseres på antal
        // spillere når sliderne er tomme i placeholder-kampe
        const isDoubles = /\b(HD|DD|MD)\b/i.test(category) ||
                         (side1Players.length >= 2 || side2Players.length >= 2);

        matches.push({
            category,
            round,
            drawId,
            doubles: isDoubles,
            plannedTime,
            venueTitle,
            tsStatus: ts.status,
            tsWinner: ts.winner,
            tsSets: ts.sets,
            side1Player1: side1Players[0] || '',
            side1Player2: side1Players[1] || '',
            side2Player1: side2Players[0] || '',
            side2Player2: side2Players[1] || '',
            side1: side1Full,
            side2: side2Full
        });
    }

    return matches;
}

// Seneste tidsoverskrift i et stykke HTML: "HH:MM", '' hvis overskriften ikke er
// et tidspunkt, og null hvis stykket ingen overskrift har.
function sidsteTidsoverskrift(s) {
    const alle = [...String(s || '').matchAll(/class="[^"]*match-group__header[^"]*"[^>]*>\s*([^<]*?)\s*</g)];
    if (!alle.length) return null;
    const t = alle[alle.length - 1][1];
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

// Kampens status på TS: 'aflyst', 'walkover', 'spillet' (resultat indtastet)
// eller '' (ikke spillet). winner er 1/2 (has-won på rækken), sets [[s1, s2], ...].
// afmeldt = { 1: bool, 2: bool }: siden har en afmeldt spiller (gennemstreget
// "[WDN]" på TS). Før stævnekontoret taster walkoveren, står kampen uden
// resultat — den kan ikke spilles, så den regnes som walkover til den anden
// side (begge sider afmeldt: aflyst).
function kampStatus(body, rowPositions, afmeldt = {}) {
    const besked = [...body.matchAll(/match__message">\s*([^<]*?)\s*</g)].map(m => m[1].toLowerCase()).join(' ');
    const vandt = (i) => /^<div class="match__row\s[^"]*has-won/.test(body.substring(rowPositions[i], rowPositions[i] + 60));
    const winner = vandt(0) ? 1 : (vandt(1) ? 2 : null);
    const sets = [];
    const resIdx = body.indexOf('<div class="match__result"');
    if (resIdx > -1) {
        const res = body.substring(resIdx, body.indexOf('</div>', resIdx));
        for (const ul of res.split('<ul class="points">').slice(1)) {
            const tal = [...ul.matchAll(/points__cell[^>]*>\s*(\d+)\s*</g)].map(m => parseInt(m[1], 10));
            if (tal.length >= 2) sets.push([tal[0], tal[1]]);
        }
    }
    let status = '';
    if (/aflyst|cancel/.test(besked)) status = 'aflyst';
    else if (/walkover|w\.o/.test(besked)) status = 'walkover';
    else if (winner) status = 'spillet';
    else if (afmeldt[1] && afmeldt[2]) status = 'aflyst';
    else if (afmeldt[1] || afmeldt[2]) return { status: 'walkover', winner: afmeldt[1] ? 2 : 1, sets };
    return { status, winner, sets };
}

// Træk spillernavne ud af en match__row-sektion. Kun navne i anchors med data-player-id —
// det filtrerer "Bye"-tekster og lignende ud fordi de ikke har player-anchor.
// Træk spillere (navn + player-id + club-id) ud af en match__row-sektion.
// club-id kan være tom (=> ingen klub for spilleren).
// En afmeldt spiller står gennemstreget: <s title="Frasorteret/Afmeldt">Navn [WDN]</s>
// (med seed: "[2, WDN]"). Han kommer med under sit navn (uden WDN) og afmeldt: true.
function extractPlayers(section) {
    const players = [];
    const re = /data-player-id="(\d+)"[^>]*?data-club-id="(\d*)"[^>]*>\s*<span class="nav-link__value">\s*(<s\b[^>]*>\s*)?([^<]+?)\s*(?:<\/s>\s*)?<\/span>/g;
    let m;
    while ((m = re.exec(section)) !== null) {
        const name = udenWdn(decodeHtmlEntities(m[4]).trim());
        if (name && !players.some(p => p.name === name)) {
            players.push({ name, playerId: m[1], clubId: m[2] || '', afmeldt: !!m[3] });
        }
    }
    return players;
}

// "Navn [WDN]" → "Navn", "Navn [2, WDN]" → "Navn [2]"
function udenWdn(navn) {
    return navn.replace(/\s*\[([^\]]*)\]\s*$/, (hel, inde) => {
        const rest = inde.split(',').map(s => s.trim()).filter(s => s && !/^wdn$/i.test(s));
        return rest.length ? ` [${rest.join(', ')}]` : '';
    });
}

// Bagudkompatibel: kun navne (bruges af den eksisterende flad-felt-mapping)
function extractPlayerNames(section) {
    return extractPlayers(section).map(p => p.name);
}

// Beregn en stabil sourceMatchId pr. kamp: "draw#runde#ordinal". ordinal er kampens
// løbenummer indenfor (draw, runde) i kilde-rækkefølgen over HELE turneringen, så den er
// ens ved import og senere gen-import (sync). Falder tilbage til kategori hvis draw mangler.
// Muterer matches in-place (sætter m.sourceMatchId) og returnerer samme array.
function assignSourceMatchIds(matches) {
    const ordinalCounters = new Map();
    for (const m of matches) {
        const scope = `${m.drawId || m.category || '?'}#${m.round || '?'}`;
        const ord = ordinalCounters.get(scope) || 0;
        ordinalCounters.set(scope, ord + 1);
        m.sourceMatchId = `${scope}#${ord}`;
    }
    return matches;
}

// Genbrugelig kerne: hent + parse alle kampe for en TS-turnering på tværs af alle dage.
// Bruges både af /preview (import) og af tournaments.js' sync-import (gen-import).
// Returnerer { tournamentName, days, matches } hvor hver match har sourceMatchId.
//
// auto (den automatiske opdatering): sider, der sjældent ændrer sig, genbruges
// i op til AUTO_GEMT_MS — forsiden (navn og dage), de andre dages kampe og
// Swiss-rækker, hvor vi stadig har ventende kampe (rækken kan ikke få en ny
// runde, før de er spillet). Dagens kampe og en Swiss-række, der venter på
// næste runde, hentes hver gang. Alle dage er stadig med (fra cachen), så
// løbenumrene i kilde-id'erne er de samme som ved importen.
//   auto = { idag: 'YYYY-MM-DD', travleSwiss: Set<drawId> }
// rows: turneringens kampe i databasen — kun testturneringen bruger dem
// (fluebenet "Tastet", se config/testTurnering.js); TS hentes aldrig for den.
const AUTO_GEMT_MS = 15 * 60 * 1000;

async function fetchAndParseTournamentMatches(tournamentId, auto = null, rows = null) {
    if (testTurnering.erTest(tournamentId)) return testTurnering.generer(tournamentId, { rows: rows || [] });
    const gemt = auto ? { maxAlder: AUTO_GEMT_MS } : undefined;
    // Hent Matches-siden — bruges til at extrahere turneringsnavn + liste af dage.
    // OBS: /Matches defaulter til dag 1's kampe, så vi henter eksplicit per-dag bagefter
    // for at få ALLE kampe på tværs af multi-day turneringer.
    const mainHtml = await fetchTournamentPage(tournamentId, 'Matches', gemt);
    const tournamentName = parseTournamentName(mainHtml);
    const days = parseTournamentDays(mainHtml);

    let allMatches = [];
    const locations = parseTournamentLocations(mainHtml);
    const flereSteder = (html) => {
        for (const s of parseTournamentLocations(html)) {
            if (!locations.some(x => x.name === s.name)) locations.push(s);
        }
    };

    if (days.length === 0) {
        // Ingen dag-tabs (måske kun én dag uden tab-UI) — parser main-siden direkte
        allMatches = parseMatchesHtml(mainHtml);
    } else {
        // Hent hver dag parallelt og tag kampene med deres dag
        const dayHtmls = await Promise.all(
            days.map(d => fetchTournamentPage(tournamentId, `matches/${d.value}`,
                auto && d.date !== auto.idag ? gemt : undefined))
        );
        dayHtmls.forEach(flereSteder);
        for (let i = 0; i < days.length; i++) {
            const dayMatches = parseMatchesHtml(dayHtmls[i]);
            const tagged = dayMatches.map(m => ({ ...m, day: days[i].date, dayLabel: days[i].label }));
            allMatches.push(...tagged);
        }
    }

    assignSourceMatchIds(allMatches);
    for (const m of allMatches) {
        m.plannedAt = m.day && m.plannedTime ? `${m.day} ${m.plannedTime}` : '';
        m.location = kampensSpillested(m.venueTitle, locations);
        delete m.venueTitle;
    }
    // NB: kilde-id'erne (løbenumrene) regnes over ALLE spillesteder, så de er
    // de samme, uanset hvilke steder en turnering er importeret med —
    // filtrér først bagefter (filtrerSpillesteder)
    await supplerSwissKampe(tournamentId, allMatches,
        auto ? (d) => (auto.travleSwiss && auto.travleSwiss.has(d) ? gemt : undefined) : () => undefined);
    return { tournamentName, days, locations, matches: allMatches };
}

// ---- Swiss ladder: kampe der endnu ikke har en dato ----
//
// En Swiss-række (TS viser ingen runde på dens kampe) får sin næste runde, når
// stævnekontoret har tastet den forriges resultater i Tournament Planner. Kampe-
// siden viser kun kampe med en dato, så en ny runde, der ikke er planlagt
// endnu, ville ikke komme med. Rækkens egen kampliste (drawmatches.aspx)
// viser alle rækkens kampe — de kampe derfra, der ikke står på Kampe-siden,
// tilføjes med kilde-id "draw#?#u<TS' kamp-nr>". Når kampen senere får en
// dato, kender synken den igen på spillerne (samme draw og runde "?").

const SWISS_HENT_HOLD = 3;

// Parser /sport/drawmatches.aspx: én række pr. kamp, afsluttet af et
// match-info-link med TS' faste kamp-nr. Returnerer
// [{ tsId, plannedAt, side1: [navne], side2: [navne], walkover }]
function parseDrawMatchesHtml(html) {
    const ud = [];
    const tbody = html.indexOf('<tbody');
    if (tbody === -1) return ud;
    const links = [...html.matchAll(/\/match-info\/[0-9a-f-]+\/\d+\/(\d+)/gi)].filter(l => l.index > tbody);
    let fra = tbody;
    for (const l of links) {
        const seg = html.substring(fra, l.index);
        fra = l.index + l[0].length;
        const s1 = seg.indexOf('<table align="Right">');
        if (s1 === -1) continue;
        const e1 = seg.indexOf('</table>', s1);
        const s2 = seg.indexOf('<table', e1);
        const e2 = s2 > -1 ? seg.indexOf('</table>', s2) : -1;
        if (e1 === -1 || s2 === -1 || e2 === -1) continue;
        const navne = (del) => [...del.matchAll(/player=\d+"[^>]*>([^<]+)<\/a>/g)]
            .map(m => decodeHtmlEntities(m[1]).trim()).filter(Boolean);
        const side1 = navne(seg.substring(s1, e1));
        const side2 = navne(seg.substring(s2, e2));
        const t = seg.match(/(\d{2})-(\d{2})-(\d{4})\s*<span class="time">\s*(\d{1,2}):(\d{2})/);
        const plannedAt = t ? `${t[3]}-${t[2]}-${t[1]} ${t[4].padStart(2, '0')}:${t[5]}` : '';
        const score = (seg.match(/<span class="score">([\s\S]*?)<\/span>\s*<\/td>/) || [])[1] || '';
        ud.push({ tsId: l[1], plannedAt, side1, side2, walkover: /w\.o/i.test(score) });
    }
    return ud;
}

const sammenlignNavn = (s) => String(s || '').replace(/\s*\[[^\]]*\]\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
const spillerNoegle = (a, b) => [a.map(sammenlignNavn).sort().join('+'), b.map(sammenlignNavn).sort().join('+')].sort().join('|');

// hentValg(drawId) → valg til fetchTsSti (fx { maxAlder }) eller undefined
async function supplerSwissKampe(tournamentId, matches, hentValg = () => undefined) {
    const swiss = new Map(); // drawId -> en kamp fra rækken (kategori, double)
    for (const m of matches) {
        if (m.drawId && !m.round && !swiss.has(m.drawId)) swiss.set(m.drawId, m);
    }
    const draws = [...swiss.keys()];
    for (let i = 0; i < draws.length; i += SWISS_HENT_HOLD) {
        const hold = draws.slice(i, i + SWISS_HENT_HOLD);
        const svar = await Promise.all(hold.map(async (d) => {
            try {
                return [d, parseDrawMatchesHtml(await fetchTsSti(`/sport/drawmatches.aspx?id=${tournamentId}&draw=${d}`, hentValg(d)))];
            } catch (e) {
                // TS beder os holde igen: hele opdateringen fejler, så den
                // automatiske opdatering venter længere (se runTournamentAutoSync)
                if (e.status === 429 || e.status === 503) throw e;
                console.error(`Swiss-række ${d}: kunne ikke hente rækkens kampe:`, e.message);
                return [d, []];
            }
        }));
        for (const [d, raekker] of svar) {
            const paaKampesiden = matches.filter(m => m.drawId === d).map(m => ({
                noegle: spillerNoegle(m.side1.map(p => p.name), m.side2.map(p => p.name)),
                navne: [...m.side1, ...m.side2].map(p => sammenlignNavn(p.name)),
                plannedAt: m.plannedAt || '',
                brugt: false
            }));
            // Kendt på Kampe-siden: 1) samme spillere — 2) ellers (en kamp med en
            // afmeldt spiller: Kampe-siden viser ikke hans navn, rækkesiden gør)
            // samme tidspunkt, og alle Kampe-sidens navne findes i rækkens kamp.
            // Hver kamp på Kampe-siden dækker højst én række, eksakte par først.
            const tag = (find) => { const k = paaKampesiden.find(x => !x.brugt && find(x)); if (k) k.brugt = true; return !!k; };
            const forbillede = swiss.get(d);
            const ukendte = raekker
                .filter(r => r.side1.length && r.side2.length) // ikke oversidderen (bye)
                .filter(r => !tag(x => x.noegle === spillerNoegle(r.side1, r.side2)))
                .filter(r => {
                    if (!r.plannedAt) return true;
                    const rn = new Set([...r.side1, ...r.side2].map(sammenlignNavn));
                    return !tag(x => x.plannedAt === r.plannedAt && x.navne.length > 0 && x.navne.every(n => rn.has(n)));
                });
            for (const r of ukendte) {
                matches.push({
                    category: forbillede.category,
                    round: '',
                    drawId: d,
                    doubles: forbillede.doubles || r.side1.length > 1 || r.side2.length > 1,
                    plannedTime: r.plannedAt ? r.plannedAt.slice(11) : '',
                    plannedAt: r.plannedAt,
                    day: r.plannedAt ? r.plannedAt.slice(0, 10) : '',
                    dayLabel: '',
                    // rækkens kampliste viser ikke stedet — rækken spilles ét sted
                    location: forbillede.location || '',
                    tsStatus: r.walkover ? 'walkover' : '',
                    tsWinner: null,
                    tsSets: [],
                    side1Player1: r.side1[0] || '', side1Player2: r.side1[1] || '',
                    side2Player1: r.side2[0] || '', side2Player2: r.side2[1] || '',
                    side1: r.side1.map(name => ({ name, playerId: '', clubId: '' })),
                    side2: r.side2.map(name => ({ name, playerId: '', clubId: '' })),
                    sourceMatchId: `${d}#?#u${r.tsId}`
                });
            }
        }
    }
    return matches;
}

// POST /api/import/tournament/preview
// Body: { url } — URL fra tournamentsoftware.com (eller bare UUID)
//   eller { test: { startOmMin, stor } } — en testturnering (config/testTurnering.js)
//   på klubbens baner, der starter om startOmMin minutter (negativ = i gang)
// Returnerer: { tournamentName, matchCount, matches: [...], days: [{date, value, label}] }
router.post('/preview', authMiddleware, requirePage('tournament'), async (req, res, next) => {
    try {
        const { url, test } = req.body || {};
        let tournamentId;
        if (test && typeof test === 'object') {
            const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', ['court_count']);
            tournamentId = testTurnering.nytId({
                startOmMin: test.startOmMin, stor: test.stor === true, baner: parseInt(r?.setting_value || '4', 10)
            });
        } else if (!url || typeof url !== 'string') {
            return res.status(400).json({ error: 'URL er påkrævet' });
        } else {
            tournamentId = extractTournamentId(url);
        }
        if (!tournamentId) {
            return res.status(400).json({
                error: 'Kunne ikke finde turnerings-ID i URL — kopiér linket direkte fra tournamentsoftware.com'
            });
        }

        const { tournamentName, days, locations, matches: allMatches } = await fetchAndParseTournamentMatches(tournamentId);

        if (allMatches.length === 0) {
            return res.status(404).json({
                error: 'Ingen kampe fundet på siden — er turneringen offentliggjort, og er der lavet lodtrækninger?'
            });
        }

        res.json({
            tournamentId,
            tournamentName,
            matchCount: allMatches.length,
            days, // tom array hvis kun én dag uden tabs
            // spillesteder med antal kampe — tom hvis turneringen ikke har flere
            locations: locations
                .map(l => ({ ...l, count: allMatches.filter(m => m.location === l.name).length }))
                .filter(l => l.count > 0),
            matches: allMatches
        });
    } catch (error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
            return res.status(504).json({ error: 'Forbindelsen til tournamentsoftware.com timed out — prøv igen' });
        }
        console.error('Tournament import preview failed:', error);
        res.status(502).json({ error: brugerTekst(error, 'Turneringen kunne ikke hentes. Prøv igen om lidt.') });
    }
});

// Slå klubnavne op for de distinkte club-id'er i en turnerings kampe.
// TS' kampliste har kun et turnerings-lokalt club-id; klubnavnet hentes fra
// klub-siden /tournament/<id>/club/<cid>, hvor <title> har formen
// "... - Klub: <Klubnavn> (<nr>) - Oversigt". (Spillerens profilside dur IKKE:
// dens overskrift er turneringens arrangoer-branding, ens for alle spillere.)
// Returnerer Map<clubId, clubName>.
//
// Klubnavne ændrer sig ikke i løbet af en turnering, så opslag caches i 24t —
// gentagne opdateringer rammer dermed kun TS' klubsider første gang. De opslag
// der mangler, hentes i små hold med pause imellem: en parallel byge på 20-50
// samtidige requests ligner bot-trafik og risikerer at TS rate-limiter os.
const _clubNameCache = new Map(); // "tournamentId:clubId" -> { name, expires }
const CLUB_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CLUB_FETCH_BATCH_SIZE = 3;
const CLUB_FETCH_BATCH_DELAY_MS = 300;

// onProgress (valgfri): kaldes med (fetchedCount, totalToFetch) efter hvert hold,
// så et import-flow kan vise en progressbar. totalToFetch er kun de klubber der
// faktisk hentes over nettet (cache-hits tæller ikke, de er øjeblikkelige).
async function resolveClubNames(tournamentId, matches, onProgress = null) {
    const clubIds = new Set();
    for (const m of matches) {
        for (const p of [...(m.side1 || []), ...(m.side2 || [])]) {
            if (p.clubId) clubIds.add(p.clubId);
        }
    }

    // Testturneringen kender selv sine klubber
    if (testTurnering.erTest(tournamentId)) {
        const alle = testTurnering.klubNavne();
        if (typeof onProgress === 'function') onProgress(0, 0);
        return new Map([...clubIds].filter(c => alle.has(c)).map(c => [c, alle.get(c)]));
    }

    const map = new Map();
    const toFetch = [];
    const now = Date.now();
    for (const clubId of clubIds) {
        const cached = _clubNameCache.get(`${tournamentId}:${clubId}`);
        if (cached && now < cached.expires) {
            if (cached.name) map.set(clubId, cached.name);
        } else {
            toFetch.push(clubId);
        }
    }

    if (typeof onProgress === 'function') onProgress(0, toFetch.length);

    let fetched = 0;
    for (let i = 0; i < toFetch.length; i += CLUB_FETCH_BATCH_SIZE) {
        const batch = toFetch.slice(i, i + CLUB_FETCH_BATCH_SIZE);
        const results = await Promise.all(batch.map(async (clubId) => {
            try {
                const html = await fetchTournamentPage(tournamentId, `club/${clubId}`);
                const m = html.match(/<title>[^<]*\bKlub:\s*(.+?)\s*\(\d+\)/i);
                const club = m ? decodeHtmlEntities(m[1]).trim() : '';
                return [clubId, club];
            } catch (e) {
                console.error(`Klubnavn-opslag fejlede for club-id ${clubId}:`, e.message);
                return [clubId, null]; // null = fejl — caches ikke, prøves igen næste gang
            }
        }));
        for (const [clubId, club] of results) {
            if (club !== null) {
                _clubNameCache.set(`${tournamentId}:${clubId}`, { name: club, expires: now + CLUB_CACHE_TTL_MS });
            }
            if (club) map.set(clubId, club);
        }
        fetched += batch.length;
        if (typeof onProgress === 'function') onProgress(fetched, toFetch.length);
        if (i + CLUB_FETCH_BATCH_SIZE < toFetch.length) {
            await new Promise(r => setTimeout(r, CLUB_FETCH_BATCH_DELAY_MS));
        }
    }

    return map;
}

// Byg name->club-rækker (dedup pr. player_name) ud fra kampe + clubId->navn-map.
function buildPlayerClubRows(matches, clubIdToName) {
    const byName = new Map();
    for (const m of matches) {
        for (const p of [...(m.side1 || []), ...(m.side2 || [])]) {
            const club = p.clubId ? clubIdToName.get(p.clubId) : null;
            if (p.name && club && !byName.has(p.name)) {
                byName.set(p.name, { player_name: p.name, club, source_player_id: p.playerId || null });
            }
        }
    }
    return [...byName.values()];
}

module.exports = router;
// Eksportér genbrugskernen som property på routeren (routeren er en funktion, så
// app.use('/api/import/tournament', require(...)) virker stadig).
module.exports.fetchAndParseTournamentMatches = fetchAndParseTournamentMatches;
module.exports.extractTournamentId = extractTournamentId;
module.exports.resolveClubNames = resolveClubNames;
module.exports.buildPlayerClubRows = buildPlayerClubRows;
module.exports.filtrerSpillesteder = filtrerSpillesteder;
module.exports.parseTournamentLocations = parseTournamentLocations;
module.exports.kampensSpillested = kampensSpillested;
// Rene parsere til unit-tests
module.exports.parseMatchesHtml = parseMatchesHtml;
module.exports.parseDrawMatchesHtml = parseDrawMatchesHtml;
module.exports.supplerSwissKampe = supplerSwissKampe;
