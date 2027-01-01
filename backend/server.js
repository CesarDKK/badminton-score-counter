const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const path = require('path');
require('dotenv').config({ quiet: true });

const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { startMidnightReset, startExpirationCheck, startInactivityCheck, startTournamentAutoSync, startHoldkampWatch, startHoldkampAutoAfslut, startPlannerVindueLuk, startUgentligBackup, startSkaermLogOprydning, startMedlemSletning, startBoerneattestPaamindelse, startTilbudNat, startSlettetOprydning, startUrPauser, startYoutubeVagt, startYoutubeSynlighed, startHoldKampdata } = require('./scheduler');
const opstart = require('./config/opstart');

const app = express();
const PORT = process.env.PORT || 3000;

// Stol IKKE på X-Forwarded-*-headere: dem kan klienten selv sende med gennem
// Cloudflare og nginx. Med 'trust proxy' slået til afgjorde X-Forwarded-Host
// klubben (req.hostname) og X-Forwarded-For IP'en. Klubben tages nu fra Host,
// som nginx sætter, og IP'en fra CF-Connecting-IP/X-Real-IP (middleware/rateLimiter.js).
app.set('trust proxy', false);

app.use(helmet());
app.use(cors());
app.use(compression());
// JSON-kroppe: 100 kB som standard. Turneringsimporten sender alle kampe på én
// gang (ca. 250 byte pr. kamp), så over ca. 400 kampe fik den 413 — og efterlod
// en tom, aktiv turnering, der spærrede holdkamp-køen (nr. 75). Netop de ruter
// må få 5 MB; resten har stadig standarden. De læser selv kroppen, EFTER login
// (routes/tournaments.js): her kunne et kald på 5 kB (pakket) uden login optage
// hele backenden i 0,3 s med at pakke ud og læse 5 MB.
// Medlemsimporten (routes/medlemmer.js) gør det samme med 2 MB.
const STOR_JSON = /^\/api\/(tournaments\/(import|\d+\/matches\/bulk)|medlemmer\/import)\/?$/i;
const almJson = express.json();
app.use((req, res, next) => (STOR_JSON.test(req.path) ? next() : almJson(req, res, next)));
app.use(express.urlencoded({ extended: true }));

// dotfiles: undermappen .dokumenter (config/dokumenter.js) må aldrig kunne hentes herfra
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { dotfiles: 'ignore' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Offentlig helbredsadresse til overvågning udefra (nr. 53): 200/503 uden
// detaljer, 5 s cache. Før klub-opslaget, så den virker på alle subdomæner og
// ikke koster et opslag i master-databasen pr. kald.
app.get('/api/health', require('./config/offentligHelbred').rute);
app.get('/api/health/drift', require('./config/drift').rute);

// Browsernes meldinger om indhold, som CSP'en ville stoppe (nginx-app-csp.conf). Åben
// og uden klub-opslag: den kaldes fra alle sites. Svaret siger aldrig, om den blev gemt.
app.post('/api/csp-rapport', require('./middleware/rateLimiter').cspLimiter,
    express.json({ type: ['application/csp-report', 'application/json'], limit: '16kb' }),
    (req, res) => { require('./config/cspRapport').cspRapport().modtag(req.body); res.status(204).end(); });

// Tenant middleware kører på alle requests og sætter req.accessMode
app.use(require('./middleware/tenant'));

// Mode endpoint — frontend bruger dette til at kende adgangskonteksten
// qrCounter: kun tilgængelig i klub-mode (kræver at server og telefon ikke deler lokalt netværk)
const eksternLogin = require('./config/eksternLogin');
app.get('/api/mode', (req, res) => {
    res.json({
        mode: req.accessMode || 'direct',
        qrCounter: req.accessMode === 'club',
        klub: req.klubNavn || null,   // klubbens navn øverst i adminmenuen
        klubstyring: req.klubstyring || [],   // slåede dele: menuen viser kun dem
        // Login med Google/Microsoft: kun på en klubs adresse, og kun med nøgler i .env
        eksternLogin: req.accessMode === 'club' ? ['google', 'microsoft'].filter(eksternLogin.opsat) : []
    });
});

// Health check. Først "healthy", når opstarten er færdig: databasen har svaret,
// migrationerne er kørt, og baggrundsjobbene er startet (config/opstart.js). Før
// var den grøn, så snart databasen svarede — også når opstarten havde givet op.
app.get('/health', async (req, res) => {
    const felter = { timestamp: new Date().toISOString(), uptime: process.uptime() };
    if (!opstart.erKlar()) {
        return res.status(503).json({ status: 'starting', ...felter, database: 'waiting' });
    }
    try {
        const db = require('./config/database');
        await db.query('SELECT 1');
        res.json({ status: 'healthy', ...felter, database: 'connected' });
    } catch (error) {
        // Fejlteksten (fx adresse og bruger på databasen) hører ikke hjemme i et offentligt svar
        console.error('✗ /health: databasen svarer ikke:', error.message);
        res.status(503).json({ status: 'unhealthy', ...felter, database: 'disconnected' });
    }
});

// Routes
const { loginLimiter, superAdminLoginLimiter } = require('./middleware/rateLimiter');

app.use('/api/super-admin/login', superAdminLoginLimiter);
app.use('/api/super-admin/placeringer', require('./routes/superPlaceringer'));
app.use('/api/super-admin', require('./routes/superAdmin'));
app.use('/api/auth', loginLimiter, require('./routes/auth'));
app.use('/api/session', require('./routes/session'));
// Login med Google og Microsoft (config/eksternLogin.js). Uden nøgler i .env svarer ruterne 404.
app.use('/api/google', require('./routes/eksternLogin')('google'));
app.use('/api/microsoft', require('./routes/eksternLogin')('microsoft'));
app.use('/api/club-admin/login', loginLimiter);
// "Åbn klubbens admin" fra super-admin (engangskoden byttes til et klub-token)
app.use('/api/club-admin/super-adgang', loginLimiter);
// Siden Brugere: klubbens egne admins opretter/sletter brugere (side-rettigheden users)
app.use('/api/club-admin/users', require('./routes/klubBrugere'));
app.use('/api/club-admin', require('./routes/clubAdmin'));
app.use('/api/device-tokens', require('./routes/deviceTokens'));
app.use('/api/screens', require('./routes/screens'));
app.use('/api/livestream', require('./routes/livestream'));

// Device token entry point — tablet/TV åbner dette bogmærke-link
app.get('/t/:token', async (req, res, next) => {
    try {
        const { query, queryOne } = require('./config/database');
        const { adgangslinkSession } = require('./middleware/adgangslinkSession');
        const { matchSessionFrisk } = require('./routes/matchSessionTokens');

        // En udløbet QR-session (nr. 16) giver ikke en ny session
        const deviceToken = await queryOne(
            `SELECT id, name, destination, locked, token_type, consumed_at, show_qr_on_tv FROM device_tokens
              WHERE token = ? AND is_active = 1 AND (token_type <> 'match_session' OR ${matchSessionFrisk()})`,
            [req.params.token]
        );

        if (!deviceToken) {
            return res.status(401).send('Ugyldigt eller deaktiveret adgangslink');
        }

        // Sæt consumed_at første gang en match-session token bruges (sporing)
        if (deviceToken.token_type === 'match_session' && !deviceToken.consumed_at) {
            await query('UPDATE device_tokens SET last_used_at = NOW(), consumed_at = NOW() WHERE id = ?', [deviceToken.id]);
        } else {
            await query('UPDATE device_tokens SET last_used_at = NOW() WHERE id = ?', [deviceToken.id]);
        }

        // Session (JWT) og siden, linket åbner (middleware/adgangslinkSession.js)
        let targetUrl = adgangslinkSession(deviceToken, req.clubSubdomain).url;

        // Skærmens navn (kiosk-PC'en sætter ?skaerm=<navn fra config-filen>) går
        // videre til siden, så den kan melde sig med navn i admins skærm-status
        const skaerm = String(req.query.skaerm || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
        if (skaerm) targetUrl += `&skaerm=${encodeURIComponent(skaerm)}`;
        // Badminton TV-PC'ens version følger med på samme måde (admin viser den)
        const kioskversion = String(req.query.kioskversion || '').replace(/[^0-9A-Za-z.-]/g, '').slice(0, 30);
        if (kioskversion) targetUrl += `&kioskversion=${encodeURIComponent(kioskversion)}`;

        res.redirect(targetUrl);
    } catch (error) {
        next(error);
    }
});

app.use('/api/qr-code', require('./routes/matchSessionTokens'));
app.use('/api/ur', require('./routes/urTaeller'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/player-logos', require('./routes/playerLogos'));
app.use('/api/player-clubs', require('./routes/playerClubs'));
app.use('/api/logos', require('./routes/logos'));
app.use('/api/courts', require('./routes/courts'));
app.use('/api/game-states', require('./routes/gameStates'));
app.use('/api/match-history', require('./routes/matchHistory'));
app.use('/api/sponsors', require('./routes/sponsors'));
app.use('/api/team-matches', require('./routes/teamMatches'));
// Livescore til badmintonplayer.dk for holdkampe (opsætning + afsendelse)
app.use('/api/bp-livescore', require('./routes/bpLivescore'));
app.use('/api/tournaments', require('./routes/tournaments'));
app.use('/api/import', require('./routes/importHoldkamp'));
app.use('/api/import/tournament', require('./routes/importTournament'));
app.use('/api/papirkurv', require('./routes/papirkurv'));
app.use('/api/backup', require('./routes/backup'));
// badmintonplanner.dk: eksternt API (API-nøgle) + admin-opsætning (fanen Badmintonplanner)
app.use('/api/integrations', require('./routes/plannerIntegration'));
app.use('/api/planner', require('./routes/plannerAdmin'));
// Holdleder: holdopstilling i klubbens admin (docs/hold-site.md)
app.use('/api/hold', require('./routes/hold'));
app.use('/api/medlemmer', require('./routes/medlemmer'));
app.use('/api/traening', require('./routes/traening'));
app.use('/api/holdside', require('./routes/holdside'));
app.use('/api/aflysning', require('./routes/aflysning'));
app.use('/api/minside', require('./routes/minside'));
app.use('/api/medlem-mail', require('./routes/medlemMail'));
app.use('/api/klub-mail', require('./routes/klubMail'));
app.use('/api/betaling', require('./routes/betaling'));
app.use('/api/boerneattester', require('./routes/boerneattester'));
app.use('/api/dokumenter', require('./routes/dokumenter'));
app.use('/api/arrangementer', require('./routes/arrangementer'));
app.use('/api/klub-hold', require('./routes/klubHold'));
app.use('/api/tilbud', require('./routes/tilbud'));
app.use('/api/fordeling', require('./routes/fordeling'));
app.use('/api/plads', require('./routes/plads'));
app.use('/api/klub-arrangement', require('./routes/klubArrangement'));

app.use(notFoundHandler);
app.use(errorHandler);

// Venter på databasen er klar — retrier med eksponentiel backoff
async function waitForDatabase(maxRetries = 10, initialDelayMs = 2000) {
    const db = require('./config/database');
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await db.query('SELECT 1');
            return;
        } catch (error) {
            if (attempt === maxRetries) throw error;
            const delay = Math.min(initialDelayMs * Math.pow(1.5, attempt - 1), 15000);
            console.log(`⏳ Database ikke klar (forsøg ${attempt}/${maxRetries}) — prøver igen om ${Math.round(delay / 1000)}s...`);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
}

// Opstarten: vent på databasen, klargør master-databasen, kør migrationerne og
// start baggrundsjobbene. Lykkes det ikke (databasen er længe om at komme op
// efter en genstart af serveren), prøves der igen, til det gør — før gav den op
// efter ca. halvandet minut, og så kørte hverken migrationer eller job, før
// nogen tilfældigt genstartede backenden.
const OPSTART_IGEN_MS = 15000;
let jobStartet = false;

async function startOp() {
    for (;;) {
        opstart.forsoeg();
        try {
            await waitForDatabase();
            console.log('✓ Database connection successful');

            const masterDb = require('./config/masterDatabase');
            await masterDb.initialize();
            await require('./config/youtubeKlient').indlaes()
                .catch(e => console.error('✗ YouTube-klienten kunne ikke indlæses:', e.message));
            await require('./config/serverNoegler').indlaes()
                .catch(e => console.error('✗ Nøglerne til login og mail kunne ikke indlæses:', e.message));
            // Nøglen til deploy fra telefonen skal også kunne læses, når appen er nede
            try { require('./config/fjernDeploy').synkFraGemt(); } catch (e) { console.error('✗ Nøglen til deploy kunne ikke lægges klar:', e.message); }
            await require('./config/youtubeKvote').indlaes()
                .catch(e => console.error('✗ YouTube-kvoten kunne ikke indlæses:', e.message));

            const { runMigrationsForAllDatabases } = require('./config/migrationRunner');
            const m = await runMigrationsForAllDatabases();
            if (m.medFejl) console.error(`✗ ${m.medFejl} database(r) har migrationer, der fejlede — se Serverens helbred i super-admin`);

            // Kan de krypterede hemmeligheder læses med den nuværende JWT_SECRET?
            // (nr. 21c) Logger og viser det i super-admin; vælter aldrig opstarten.
            await require('./config/noeglekontrol').kontroller()
                .catch(e => console.error('✗ Kontrollen af krypteringsnøglen fejlede:', e.message));

            // Jobbene startes kun én gang, også hvis et forsøg mere bliver nødvendigt
            if (!jobStartet) {
                jobStartet = true;
                startMidnightReset();
                startExpirationCheck();
                startInactivityCheck();
                startTournamentAutoSync();
                startHoldkampWatch();
                startHoldkampAutoAfslut();
                startPlannerVindueLuk();
                startUgentligBackup();
                startMedlemSletning();
                startBoerneattestPaamindelse();
                startTilbudNat();
                startSkaermLogOprydning();
                startSlettetOprydning();
                startUrPauser();
                startYoutubeVagt();
                startYoutubeSynlighed();
                startHoldKampdata();
                require('./config/video').start();
            }

            opstart.nuKlar();
            console.log('✓ Opstarten er færdig — baggrundsjobbene kører');
            return;
        } catch (error) {
            opstart.fejlede(error.message);
            console.error(`✗ Opstarten lykkedes ikke (${error.message}) — prøver igen om ${OPSTART_IGEN_MS / 1000} s. Ingen baggrundsjob kører endnu.`);
            await new Promise(resolve => setTimeout(resolve, OPSTART_IGEN_MS));
        }
    }
}

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`✓ Server running on port ${PORT}`);
    console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`✓ APP_DOMAIN: ${process.env.APP_DOMAIN || '(ikke sat — lokal mode)'}`);
    console.log(`✓ Health check: http://localhost:${PORT}/health`);
    startOp();
});

// Nedlukning ved deploy/genstart (nr. 54, config/nedlukning.js): de åbne
// live-strømme lukkes aktivt, så processen er ude på få sekunder i stedet for
// at vente på Dockers SIGKILL efter 10 s
const gracefulShutdown = require('./config/nedlukning').lavNedlukning({
    server,
    oprydning: [
        // Dagens YouTube-forbrug gemmes ellers først et par sekunder efter sidste kald
        () => require('./config/youtubeKvote').gem(),
        async () => {
            await require('./config/tenantPools').closeAll();
            await require('./config/masterDatabase').pool.end();
            await require('./config/footballDatabase').pool.end();
            console.log('✓ Database-puljerne er lukket');
        }
    ]
});

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

// Uhåndterede fejl logges i stedet for at lade processen dø stille (nr. 95)
require('./config/procesNet').installer({
    foerAfslut: () => require('./config/youtubeKvote').gem()
});
