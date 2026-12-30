const { AsyncLocalStorage } = require('async_hooks');
const mysql = require('mysql2/promise');

// Holder styr på hvilken database den aktuelle request tilhører
const tenantStorage = new AsyncLocalStorage();

// Cache af connection pools — én per klub-database
const pools = new Map();

// Hver forbindelse kører i UTC — også databasens egne NOW(), CURRENT_TIMESTAMP og
// TIMESTAMP-kolonner. `timezone: '+00:00'` herunder styrer kun, hvordan driveren
// fortolker datoer; uden SET time_zone fulgte NOW() databasens tidszone, og en
// server på CET sammenlignede dansk tid med appens UTC-tider (holdkamp-køen
// opgav fx kampe to timer for tidligt). Nu er det ligegyldigt, hvad serveren,
// containeren eller MySQL står på.
function utcSession(pool) {
    pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
    return pool;
}

// mysql2 fra 3.26 henter ikke længere selv databasens offentlige nøgle uden TLS, og uden
// den kan ingen logge ind, når MySQL lige er genstartet (caching_sha2_password). Vores
// database nås kun på Dockers eget net på samme server, så der er ingen fremmed på vejen,
// der kan bytte nøglen ud. SKAL med på alle forbindelser — ellers starter appen ikke.
const DB_LOGIN = { allowPublicKeyRetrieval: true };

function createPool(dbName) {
    return utcSession(mysql.createPool(poolIndstillinger(dbName)));
}

// Ledige forbindelser (nr. 85): før holdt hver klubs pulje på alle de
// forbindelser, den nogensinde havde åbnet, så summen over klubberne kunne nå
// MySQL's 151 efter en travl dag — og så fik en ny klub "Too many connections".
// mysql2 rydder kun op, når maxIdle er mindre end connectionLimit (som standard
// er de ens, og så kører oprydningen aldrig). Oprydningen lukker så hver
// forbindelse, der har været ledig i idleTimeout (DB_POOL_IDLE_MS, 60 s), og
// straks dem over maxIdle. maxIdle sættes derfor til connectionLimit − 1: under
// en turnering beholdes forbindelserne og genbruges som før, og når klubben har
// været stille i et minut, er puljen tom. Første forespørgsel bagefter åbner
// en ny forbindelse (et par ms).
function poolIndstillinger(dbName) {
    const connectionLimit = Number(process.env.DB_POOL_SIZE) || 15;
    return {
        ...DB_LOGIN,
        host: process.env.DB_HOST || 'localhost',
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || 'badminton_user',
        password: process.env.DB_PASSWORD || '',
        database: dbName,
        waitForConnections: true,
        // 15 (var 5). Under en turnering poller oversigt + hver TV + hver tablet
        // samtidig; med kun 5 forbindelser står resten og venter i kø, og et lille
        // hik vokser til synlige timeouts på alle skærme.
        // NB: MySQL 8 tillader 151 forbindelser i alt, og puljen er PER klub-database
        // — 15 × antal aktive klubber (+ fodbold-appens 10) skal holdes under den grænse.
        connectionLimit,
        // Bundet kø (var 0 = ubegrænset). Med ubegrænset kø hobede requests sig op
        // under pres, og klienterne løb i timeout efter at have ventet i lang tid.
        // Med en grænse fejler de overskydende straks — skærmene prøver bare igen
        // ved næste poll i stedet for at trække serveren længere ned.
        queueLimit: Number(process.env.DB_QUEUE_LIMIT) || 60,
        maxIdle: Math.max(0, connectionLimit - 1),
        idleTimeout: Number(process.env.DB_POOL_IDLE_MS) || 60000,
        enableKeepAlive: true,
        keepAliveInitialDelay: 0,
        timezone: '+00:00'   // Fortolk TIMESTAMP/DATETIME som UTC — undgår +2t fejl i sommertid
    };
}

// Returnerer pool for den aktuelle tenant (eller default hvis ingen tenant)
function getPool() {
    const dbName = tenantStorage.getStore() || process.env.DB_NAME || 'badminton_counter';
    if (!pools.has(dbName)) {
        pools.set(dbName, createPool(dbName));
    }
    return pools.get(dbName);
}

// Kør en funktion i kontekst af en specifik tenant-database
function runWithTenant(dbName, fn) {
    return tenantStorage.run(dbName, fn);
}

// Upload-middleware (multer) skal ALTID bruges gennem bevarKlub.
//
// multer kalder next() fra request-streamens hændelser, og de kører uden for
// den kontekst, tenant-middlewaren satte. Efter en upload, der kommer i flere
// bidder (fra ca. 64 KB), var klubben derfor væk, og getPool() faldt tilbage til
// demoens database: "Gendan fra fil" på et klub-subdomæne svarede "gendannet",
// men tømte og fyldte demoen, mens klubbens egne data stod urørt.
// Her sættes klubben igen ud fra req.clubDbName, før ruten fortsætter.
// Uden for club-mode (demoen, lokal installation, admin.) ændres intet.
// (multer 2.x bevarer selv konteksten; bevarKlub er stadig den ene indgang.)
function bevarKlub(middleware) {
    return (req, res, next) => middleware(req, res, (err) => {
        maerkUploadFejl(err);
        if (req.clubDbName) return runWithTenant(req.clubDbName, () => next(err));
        next(err);
    });
}

// En fejl fra upload-middlewaren uden HTTP-status og uden systemkald er
// klientens: en afkortet, ødelagt eller afbrudt multipart-krop (busboy:
// "Unexpected end of form", "Malformed part header", "Multipart: Boundary not
// found" …) eller multers egne MulterError (LIMIT_*, MISSING_FIELD_NAME …).
// Den mærkes, så fejlhåndteringen svarer 400 i stedet for 500 (nr. 58c).
// Diskfejl (ENOSPC, EACCES) har syscall og forbliver 500; express.raw's fejl
// har allerede en status.
function maerkUploadFejl(err) {
    if (err && typeof err === 'object' && err.status === undefined && err.statusCode === undefined && !err.syscall) {
        err.uploadFejl = true;
    }
}

// Luk alle pools ved graceful shutdown
async function closeAll() {
    for (const pool of pools.values()) {
        await pool.end();
    }
    pools.clear();
}

// Navnet på den aktuelle tenant-database (eller 'direct' uden for tenant-kontekst).
// Bruges til at nøgle in-memory state pr. klub, så to klubber ikke kolliderer.
function currentTenant() {
    return tenantStorage.getStore() || 'direct';
}

// Antal puljer, processen har åbnet (én pr. klub-database + demoen), til
// super-admins helbredskort (nr. 55)
function antalPuljer() {
    return pools.size;
}

module.exports = { getPool, runWithTenant, bevarKlub, maerkUploadFejl, closeAll, currentTenant, utcSession, DB_LOGIN, poolIndstillinger, antalPuljer };
