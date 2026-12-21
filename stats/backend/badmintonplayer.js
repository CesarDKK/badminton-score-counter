/**
 * Klient til badmintonplayer.dk's egen holdturnerings-API.
 *
 * Siden bruger et ASMX-webservice-endpoint, GetLeagueStanding, som HoldTurnering-
 * siden selv kalder når man klikker rundt i menuerne. Vi kalder præcis samme
 * endpoint med samme parametre — der er ingen login, ingen token og ingen captcha
 * involveret i selve API'et (bot-beskyttelsen sidder på HTML-sidens skal, ikke på
 * webservicen).
 *
 * subPage bestemmer hvad man får:
 *   2 = stilling for en pulje (giver holdenes leagueGroupTeamID)
 *   3 = holdets kampprogram (giver kampnumre)
 *   5 = én kamps holdseddel (giver spillerne)
 *   6 = alle rækker en klub er tilmeldt i en sæson
 */

const ENDPOINT = 'https://www.badmintonplayer.dk/SportsResults/Components/WebService1.asmx';
const REFERER = 'https://www.badmintonplayer.dk/DBF/HoldTurnering/Stilling/';
const UA = 'BadmintonApp.dk statistik (+https://statistik.badmintonapp.dk)';

// Statisk nøgle som siden selv lægger i sin HTML. Kan skiftes uden varsel, så den
// hentes automatisk igen hvis kaldene begynder at fejle.
const DEFAULT_CONTEXT = '3E1C76F286005A1357D08419AD57AA0014A541262CDC46155C2673B67364D66DD03ADCB222A067E337848734C71C2719';

// Spillerprofilen (GetPlayerProfile) hører til en anden side end holdturneringen
// og har sin egen nøgle. Nøglerne holdes derfor pr. side, så et skift af den
// ene ikke vælter den anden.
const SPILLER_REFERER = 'https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/';
const noegler = new Map([[REFERER, process.env.BP_CONTEXT_KEY || DEFAULT_CONTEXT]]);

/** Minimum ventetid mellem to kald opstrøms — vi vil ikke belaste badmintonplayer. */
const MIN_DELAY_MS = Number(process.env.BP_MIN_DELAY_MS) || 700;
const JITTER_MS = Number(process.env.BP_JITTER_MS) || 400;

let lastCall = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Alle kald står i samme række. Før regnede hvert kald sin egen ventetid ud fra
// lastCall, og det holdt kun, så længe der var én der kaldte (indsamlingen).
// Nu henter opstillings-sitet spillerprofiler samtidig — uden rækken ville to
// kald, der ankom på samme tid, blive sendt oven i hinanden.
let raekke = Promise.resolve();

function throttle() {
    const tur = raekke.then(async () => {
        const wait = lastCall + MIN_DELAY_MS + Math.random() * JITTER_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastCall = Date.now();
    });
    raekke = tur.catch(() => {});
    // Er vi blevet afvist, mens kaldet stod i kø, sendes det ikke
    return tur.then(() => { if (pause()) throw new Afvist(pauseTekst()); });
}

// ── Pause ved afvisning ─────────────────────────────────────────────────────
// Svarer badmintonplayer med noget, der ligner en spærring (403, 429 eller en
// bot-side i stedet for data), stopper ALLE kald i en time. Vi prøver ikke
// igen og går ikke udenom — hellere gamle tal end at blive ved med at banke på.
const PAUSE_MS = (Number(process.env.BP_PAUSE_MINUTTER) || 60) * 60 * 1000;
let pauseTil = 0;

class Afvist extends Error {
    constructor(tekst) { super(tekst); this.afvist = true; }
}

/** Tidspunktet (ms) pausen varer til — eller 0, hvis der ikke er pause. */
function pause() { return pauseTil > Date.now() ? pauseTil : 0; }

function pauseTekst() {
    const kl = new Date(pauseTil).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Copenhagen' });
    return `badmintonplayer.dk afviser vores opslag lige nu. Der hentes ikke noget nyt før kl. ${kl}.`;
}

function startPause(grund) {
    pauseTil = Date.now() + PAUSE_MS;
    console.warn(`badmintonplayer afviste et kald (${grund}) — alle kald holder pause til ${new Date(pauseTil).toISOString()}`);
    return new Afvist(pauseTekst());
}

/** Kun til tests. */
function nulstilPause() { pauseTil = 0; }

/** Henter en frisk contextkey fra siden hvis den vi har er blevet ugyldig. */
async function refreshContextKey(referer = REFERER) {
    await throttle();
    const res = await fetch(referer, { headers: { 'User-Agent': UA } });
    const html = await res.text();
    const m = html.match(/CallbackContext\s*=\s*'([^']+)'/);
    if (m) {
        noegler.set(referer, m[1]);
        return true;
    }
    return false;
}

async function post(method, payload, { retryOnAuthError = true, referer = REFERER } = {}) {
    if (pause()) throw new Afvist(pauseTekst());
    // Siden uden kendt nøgle (spillerprofilen): hent den første gang
    if (!noegler.has(referer) && !(await refreshContextKey(referer))) {
        throw new Error('badmintonplayer gav ingen nøgle til ' + method);
    }
    await throttle();
    const res = await fetch(`${ENDPOINT}/${method}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': UA,
            'Referer': referer
        },
        body: JSON.stringify({ callbackcontextkey: noegler.get(referer), ...payload })
    });

    if (res.status === 500 && retryOnAuthError) {
        // Typisk symptom på en udløbet contextkey — hent en ny og prøv én gang til.
        if (await refreshContextKey(referer)) return post(method, payload, { retryOnAuthError: false, referer });
    }
    if (res.status === 403 || res.status === 429) throw startPause(`HTTP ${res.status} på ${method}`);
    if (!res.ok) throw new Error(`badmintonplayer svarede ${res.status} på ${method}`);

    const tekst = await res.text();
    let json;
    try { json = JSON.parse(tekst); } catch {
        // En HTML-side i stedet for data: bot-tjekket har taget kaldet
        if (/captcha|protection|access denied|forbidden/i.test(tekst)) throw startPause(`bot-side på ${method}`);
        throw new Error(`badmintonplayer gav et ulæseligt svar på ${method}`);
    }
    return json.d || {};
}

/** Fritekstsøgning på klubnavn. Returnerer [{ id, navn }]. */
async function searchClub(name) {
    const d = await post('SearchClub', {
        name,
        selectfunction: 'SelectClub',
        includeteams: false
    });
    const html = d.Html || '';
    const klubber = [];
    const re = /SelectClub\('(\d+)',\s*'([^']*)'\)/g;
    let m;
    while ((m = re.exec(html))) {
        klubber.push({ id: m[1], navn: decodeEntities(m[2]) });
    }
    return { klubber, afkortet: !!d.ListTruncated };
}

/** Rå HTML fra GetLeagueStanding. */
async function standing({ subPage, seasonID = '', leagueGroupID = '', ageGroupID = '',
                          regionID = '', leagueGroupTeamID = '', leagueMatchID = '',
                          clubID = '', playerID = '' }) {
    const d = await post('GetLeagueStanding', {
        subPage: String(subPage), seasonID: String(seasonID), leagueGroupID: String(leagueGroupID),
        ageGroupID: String(ageGroupID), regionID: String(regionID),
        leagueGroupTeamID: String(leagueGroupTeamID), leagueMatchID: String(leagueMatchID),
        clubID: String(clubID), playerID: String(playerID)
    });
    return d.html || '';
}

/**
 * En spillers profil for en sæson (samme kald som VisSpiller-siden laver).
 * Returnerer hele svaret: { playerid, playername, clubid, clubname, Html }.
 * Parses i spillerprofil.js, som kun beholder navn, klub, række og point.
 */
async function playerProfile(playerId, seasonId) {
    return post('GetPlayerProfile', {
        seasonid: String(seasonId), playerid: String(playerId),
        getplayerdata: true, showUserProfile: true, showheader: false
    }, { referer: SPILLER_REFERER });
}

// ── Individuelle turneringer (siden "Turneringsresultater og Program") ─────
// Bruges kun af udtrækket af placeringer (scripts/placeringer), ikke af sitet.
const TURNERING_REFERER = 'https://www.badmintonplayer.dk/DBF/Turnering/VisResultater/';

/** Sæsonplanen for en periode (datoer som DD-MM-ÅÅÅÅ). Én side ad gangen; svaret er HTML. */
async function seasonPlan({ season, fra, til, page = 0 }) {
    const d = await post('GetSeasonPlan', {
        seasonid: String(season), regionids: [], agegroupids: [], classids: [],
        strfrom: fra, strto: til, strweekno: '', strweekno2: '', georegionids: null, clubid: null,
        disciplines: null, playerid: null, birthdate: null, age: null, points: null, gender: null,
        publicseasonplan: true, showleague: false, selectclientfunction: 'SelectTournament', page
    }, { referer: TURNERING_REFERER });
    return d.html || '';
}

/** Kampene i én kategori (event) i en turneringsrække. eventId '0' = rækkens første kategori. */
async function tournamentMatches(classId, eventId = '0', pulje = 0) {
    // pulje > 0: badmintonplayers egen stilling i den pulje (fanen "Puljestilling") i stedet for kampene
    const d = await post('SearchTournamentMatches', {
        tournamentclassid: String(classId), tournamenteventid: String(eventId), clubid: '0', playerid: '0',
        tabnumber: pulje ? '5' : '0', groupnumber: String(pulje || 0), locationnumber: '0', clientselectfunction: 'X'
    }, { referer: TURNERING_REFERER });
    return { html: d.Html || '', classInfo: d.ClassInfo || '' };
}

function decodeEntities(s) {
    // &amp; afkodes SIDST. Ellers bliver "&amp;lt;" (som betyder teksten "&lt;")
    // fejlagtigt til "<" i to trin. Hex-entiteter (&#x26;) understøttes også.
    return String(s)
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        // Blød bindestreg (fx "Frederiksberg&shy;hallen") er kun et ombrydningstip
        .replace(/&shy;|\u00ad/g, '')
        .replace(/&amp;/g, '&');
}

module.exports = { searchClub, standing, playerProfile, seasonPlan, tournamentMatches, decodeEntities, refreshContextKey, MIN_DELAY_MS, pause, pauseTekst, nulstilPause, Afvist };
