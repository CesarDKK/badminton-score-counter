/**
 * YouTube-API'et (Google OAuth + YouTube Data API v3, live-delen).
 *
 * Klubben forbinder sin kanal én gang (admin → Livestream). Så kan serveren
 * oprette en udsendelse, hver gang en bane begynder at sende, og en fast
 * stream (nøgle) pr. bane. Se docs/youtube-api-opsaetning.md for opsætningen
 * hos Google. Login-klienten (Client ID + Client secret) indtastes i super-admin
 * (config/youtubeKlient.js gemmer den i master-databasen) eller sættes som
 * YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET i .env, som går forud.
 *
 * Adresserne kan peges om (YOUTUBE_*_URL) — det bruger testene til en falsk
 * Google-server.
 */

const kvote = require('./youtubeKvote');
// Hvilken klub kaldet tælles under (loftet pr. klub i config/youtubeKvote.js)
const { currentTenant } = require('./tenantPools');

const SCOPE = 'https://www.googleapis.com/auth/youtube';
const TIMEOUT_MS = 15000;

const env = (navn, standard) => process.env[navn] || standard;
const adresser = () => ({
    auth: env('YOUTUBE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
    token: env('YOUTUBE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    revoke: env('YOUTUBE_REVOKE_URL', 'https://oauth2.googleapis.com/revoke'),
    api: env('YOUTUBE_API_URL', 'https://www.googleapis.com/youtube/v3')
});

// Badmintonapps login-klient hos Google. .env går forud for den, super-admin har gemt.
let _gemt = null; // { id, secret }
function klient() {
    if (process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET) {
        return { id: process.env.YOUTUBE_CLIENT_ID, secret: process.env.YOUTUBE_CLIENT_SECRET, kilde: 'env' };
    }
    return _gemt ? { ..._gemt, kilde: 'admin' } : null;
}
const konfigureret = () => !!klient();

// Den gemte klient (fra master-databasen) — null fjerner den. Klubbernes
// adgangstokens hører til klienten, så de glemmes.
function brugKlient(id, secret) {
    _gemt = id && secret ? { id, secret } : null;
    _adgang.clear();
}

// Den fælles adresse, Google sender klubben tilbage til (registreret hos Google)
const tilbageAdresse = () => process.env.YOUTUBE_REDIRECT_URI ||
    `https://${process.env.APP_DOMAIN || 'badmintonapp.dk'}/youtube/callback`;

// Fejl fra Google — besked er på dansk og kan vises i admin
class YoutubeFejl extends Error {
    constructor(besked, { status = 0, grund = '' } = {}) {
        super(besked);
        this.status = status;
        this.grund = grund;
    }
}

const BESKEDER = {
    invalid_grant: 'Adgangen til YouTube er udløbet eller fjernet — forbind kanalen igen',
    liveStreamingNotEnabled: 'Kanalen har ikke livestreaming slået til. Slå det til i YouTube Studio → Gå live (første gang tager det op til 24 timer)',
    livePermissionBlocked: 'YouTube har spærret livestreaming på kanalen',
    authError: 'YouTube afviste adgangen — virker den ikke igen om lidt, så forbind kanalen igen',
    quotaExceeded: 'YouTube-API\'ets kvote for i dag er brugt op — prøv igen i morgen',
    insufficientPermissions: 'Badmintonapp har ikke adgang til at oprette udsendelser på kanalen — forbind kanalen igen',
    forbidden: 'YouTube afviste — Badmintonapp har ikke adgang til kanalen'
};

async function kald(url, { method = 'GET', token, body, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let data;
    if (form) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        data = new URLSearchParams(form).toString();
    } else if (body) {
        headers['Content-Type'] = 'application/json';
        data = JSON.stringify(body);
    }
    let r;
    try {
        r = await fetch(url, { method, headers, body: data, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
        throw new YoutubeFejl(`Kunne ikke nå YouTube (${e.name === 'TimeoutError' ? 'timeout' : e.message})`);
    }
    if (r.status === 204) return null;
    const json = await r.json().catch(() => null);
    if (r.ok) return json;
    // API'et: { error: { code, message, errors: [{ reason }] } }; OAuth: { error: 'invalid_grant', error_description }
    const e = json && json.error;
    const grund = typeof e === 'string' ? e : (e && e.errors && e.errors[0] && e.errors[0].reason) || '';
    const besked = BESKEDER[grund] ||
        `YouTube svarede ${r.status}${(e && e.message) || (json && json.error_description) ? `: ${(e && e.message) || json.error_description}` : ''}`;
    throw new YoutubeFejl(besked, { status: r.status, grund });
}

// Hvert kald til Data API'et tæller i dagskvoten (config/youtubeKvote.js):
// opslag 1 enhed, alt der opretter, ændrer eller sletter 50. Login (OAuth) er gratis
async function api(sti, params, opts = {}) {
    const enheder = (opts.method || 'GET') === 'GET' ? 1 : 50;
    const klub = currentTenant();
    try {
        const svar = await kald(`${adresser().api}/${sti}?${new URLSearchParams(params).toString()}`, opts);
        kvote.tael(enheder, { klub });
        return svar;
    } catch (e) {
        // Svarede Google (også med en fejl), er kaldet talt — kvoten opbrugt koster intet
        const opbrugt = e.grund === 'quotaExceeded' || e.grund === 'dailyLimitExceeded';
        if (e.status) kvote.tael(opbrugt ? 0 : enheder, { opbrugt, klub });
        // Adgangen er fjernet: glem det huskede token, så næste forsøg spørger Google
        // og får det sande svar ("forbind kanalen igen") i stedet for at vente op til en time
        if (e.status === 401) glemAdgang(klub);
        throw e;
    }
}

// ---- Login (OAuth) ----

function loginAdresse(state) {
    const q = new URLSearchParams({
        client_id: klient().id,
        redirect_uri: tilbageAdresse(),
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        // Altid samtykke-skærmen: ellers giver Google intet refresh-token, når
        // kanalen har været forbundet før
        prompt: 'consent',
        include_granted_scopes: 'true',
        state
    });
    return `${adresser().auth}?${q.toString()}`;
}

// Koden fra Google → { refresh_token, access_token, expires_in }
async function byttKode(code) {
    const t = await kald(adresser().token, { method: 'POST', form: {
        code, client_id: klient().id, client_secret: klient().secret,
        redirect_uri: tilbageAdresse(), grant_type: 'authorization_code'
    } });
    if (!t || !t.refresh_token) throw new YoutubeFejl('Google gav ingen varig adgang — prøv at forbinde igen');
    return t;
}

// Adgangstokens udløber efter en time — de huskes pr. klub, til lige før
const _adgang = new Map(); // tenant -> { refresh, token, udloeber }

async function adgangsToken(tenant, refresh) {
    const gemt = _adgang.get(tenant);
    if (gemt && gemt.refresh === refresh && gemt.udloeber - Date.now() > 60 * 1000) return gemt.token;
    const t = await kald(adresser().token, { method: 'POST', form: {
        refresh_token: refresh, client_id: klient().id,
        client_secret: klient().secret, grant_type: 'refresh_token'
    } });
    _adgang.set(tenant, { refresh, token: t.access_token, udloeber: Date.now() + (Number(t.expires_in) || 3600) * 1000 });
    return t.access_token;
}

const glemAdgang = (tenant) => _adgang.delete(tenant);

// Kender Google klienten? Et kodebytte med en ugyldig kode afslører det (ok / ukendt-id / forkert-secret):
// invalid_client = forkert Client ID eller secret, alt andet = klienten findes.
async function tjekKlient(id, secret) {
    try {
        await kald(adresser().token, { method: 'POST', form: {
            code: 'badmintonapp-tjek', client_id: id, client_secret: secret,
            redirect_uri: tilbageAdresse(), grant_type: 'authorization_code'
        } });
    } catch (e) {
        if (e.grund === 'invalid_client' || e.grund === 'unauthorized_client') {
            // Google skelner: "The OAuth client was not found." / "The provided client secret is invalid."
            return /not found/i.test(e.message) ? 'ukendt-id' : 'forkert-secret';
        }
        if (!e.status) throw e; // kunne ikke nå Google
    }
    return 'ok';
}

async function tilbagekald(refresh) {
    await kald(adresser().revoke, { method: 'POST', form: { token: refresh } }).catch(() => {});
}

// ---- Kanalen, streams og udsendelser ----

// Kanalen, adgangen gælder: { id, navn } eller null
async function kanal(token) {
    const r = await api('channels', { part: 'snippet', mine: 'true' }, { token });
    const k = r && r.items && r.items[0];
    return k ? { id: k.id, navn: (k.snippet && k.snippet.title) || '' } : null;
}

// En fast stream (nøgle) til en bane: { id, url, noegle }
async function opretStream(token, titel) {
    const s = await api('liveStreams', { part: 'snippet,cdn,contentDetails' }, { token, method: 'POST', body: {
        snippet: { title: titel },
        cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' },
        contentDetails: { isReusable: true }
    } });
    const ind = s && s.cdn && s.cdn.ingestionInfo;
    if (!ind || !ind.streamName) throw new YoutubeFejl('YouTube gav ingen stream-nøgle');
    return { id: s.id, url: ind.rtmpsIngestionAddress || ind.ingestionAddress, noegle: ind.streamName };
}

// En ny udsendelse, der går live af sig selv, når billedet kommer, koblet til
// banens stream. Serveren afslutter den, når banen holder op med at sende
// (afslut) — og vagten (routes/livestream.js ytVagt), når PC'en har været tavs
// i 10 minutter. YouTube lukker den IKKE selv (enableAutoStop: false): før
// gjorde den det ca. et minut efter, at billedet var væk, så hver genstart af
// streamen (kameraet, net-vagten, en genstart af PC'en) gav en ny video —
// holdkampen i Lyngby 2026-11-14 blev til fem. Nu bliver et kort udfald i
// samme video (seerne ser "offline" imens). Returnerer id'et.
async function opretUdsendelse(token, { titel, beskrivelse, synlighed, boern, streamId }) {
    const b = await api('liveBroadcasts', { part: 'snippet,status,contentDetails' }, { token, method: 'POST', body: {
        snippet: { title: titel, description: beskrivelse, scheduledStartTime: new Date().toISOString() },
        status: { privacyStatus: synlighed, selfDeclaredMadeForKids: !!boern },
        // enableEmbed sættes ikke: YouTube svarer invalidEmbedSetting på kanaler, der
        // ikke må indlejre livestreams — kanalens egen standard gælder
        contentDetails: {
            enableAutoStart: true, enableAutoStop: false, enableDvr: true,
            recordFromStart: true, latencyPreference: 'normal', monitorStream: { enableMonitorStream: false }
        }
    } });
    try {
        await api('liveBroadcasts/bind', { id: b.id, part: 'id,contentDetails', streamId }, { token, method: 'POST' });
    } catch (e) {
        await api('liveBroadcasts', { id: b.id }, { token, method: 'DELETE' }).catch(() => {});
        throw e;
    }
    return b.id;
}

// Udsendelsens livscyklus ('created', 'ready', 'testing', 'live', 'complete',
// 'revoked' …) eller null, når den ikke findes længere
async function udsendelsesStatus(token, id) {
    const r = await api('liveBroadcasts', { part: 'status', id }, { token });
    const b = r && r.items && r.items[0];
    return b ? b.status.lifeCycleStatus : null;
}

// Udsendelsen live med det samme (hvis auto-start ikke nåede at tage den, fordi
// billedet kom, før den var oprettet)
const gaaLive = (token, id) =>
    api('liveBroadcasts/transition', { broadcastStatus: 'live', id, part: 'status' }, { token, method: 'POST' });

// Udsendelsen er slut: en, der har været live, afsluttes (videoen bliver
// liggende på kanalen); en, der aldrig kom i gang, slettes
async function afslut(token, id) {
    const status = await udsendelsesStatus(token, id);
    if (status === 'live' || status === 'testing' || status === 'liveStarting') {
        await api('liveBroadcasts/transition', { broadcastStatus: 'complete', id, part: 'status' }, { token, method: 'POST' });
        return 'afsluttet';
    }
    if (status === 'created' || status === 'ready' || status === 'testStarting') {
        await api('liveBroadcasts', { id }, { token, method: 'DELETE' });
        return 'slettet';
    }
    return status || 'findes-ikke';
}

// Udsendelsen skal væk: en kamp blev stoppet, mens den blev spillet, og en
// halv kamp skal ikke ligge på kanalen (routes/livestream.js ytStyr, yt_slet).
// En, der er live, afsluttes først; så slettes den (en afsluttet udsendelse
// er en video med samme id). Kan YouTube ikke slette selve udsendelsen, slettes
// videoen. Returnerer 'slettet' eller 'findes-ikke'. 101–151 enheder.
async function slet(token, id) {
    const status = await udsendelsesStatus(token, id);
    if (!status) return 'findes-ikke';
    if (status === 'live' || status === 'testing' || status === 'liveStarting') {
        await api('liveBroadcasts/transition', { broadcastStatus: 'complete', id, part: 'status' }, { token, method: 'POST' })
            .catch((e) => { if (!(e instanceof YoutubeFejl)) throw e; });   // slettes alligevel herunder
    }
    try {
        await api('liveBroadcasts', { id }, { token, method: 'DELETE' });
    } catch (e) {
        if (!(e instanceof YoutubeFejl)) throw e;
        if (e.status === 404) return 'findes-ikke';
        await api('videos', { id }, { token, method: 'DELETE' });
    }
    return 'slettet';
}

// ---- Synligheden efter 60 dage (nr. 12C, routes/livestream.js ytSynlighedJob) ----

// Én side (højst 50) af kanalens afsluttede udsendelser: { items: [{ id,
// titel, beskrivelse, start }], naeste } — naeste er sidens pageToken eller null.
// broadcastStatus er selv et filter på den forbundne kanal (mine må ikke
// sendes med). 1 enhed pr. side.
async function afsluttedeUdsendelser(token, side = null) {
    const params = { part: 'snippet', broadcastStatus: 'completed', broadcastType: 'all', maxResults: '50' };
    if (side) params.pageToken = side;
    const r = await api('liveBroadcasts', params, { token });
    return {
        items: ((r && r.items) || []).map(b => ({
            id: b.id,
            titel: (b.snippet && b.snippet.title) || '',
            beskrivelse: (b.snippet && b.snippet.description) || '',
            start: (b.snippet && (b.snippet.actualStartTime || b.snippet.scheduledStartTime || b.snippet.publishedAt)) || null
        })),
        naeste: (r && r.nextPageToken) || null
    };
}

// Videoernes status (højst 50 id'er): Map id -> status-objektet. En video,
// der ikke findes (slettet i Studio), er ikke med. 1 enhed.
async function videoStatus(token, ids) {
    const r = await api('videos', { part: 'status', id: ids.join(','), maxResults: '50' }, { token });
    return new Map(((r && r.items) || []).map(v => [v.id, v.status || {}]));
}

// Ny synlighed på en video (en afsluttet udsendelse er en video med samme
// id). videos.update sletter de status-felter, der ikke sendes med, så de
// skrivbare sendes videre, som de er — kun privacyStatus ændres. publishAt
// gælder kun private videoer, der aldrig er udgivet, og sendes ikke.
// 50 enheder.
const VIDEO_STATUS_FELTER = ['embeddable', 'license', 'publicStatsViewable', 'selfDeclaredMadeForKids', 'containsSyntheticMedia'];
async function saetSynlighed(token, id, status, privacyStatus) {
    const ny = { privacyStatus };
    for (const f of VIDEO_STATUS_FELTER) if (status && status[f] !== undefined) ny[f] = status[f];
    await api('videos', { part: 'status' }, { token, method: 'PUT', body: { id, status: ny } });
}

module.exports = {
    SCOPE, YoutubeFejl, konfigureret, klient, brugKlient, tjekKlient, tilbageAdresse, loginAdresse, byttKode, adgangsToken, glemAdgang,
    tilbagekald, kanal, opretStream, opretUdsendelse, udsendelsesStatus, gaaLive, afslut, slet,
    afsluttedeUdsendelser, videoStatus, saetSynlighed
};
