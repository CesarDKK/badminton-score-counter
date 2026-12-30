const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
require('dotenv').config({ quiet: true });

// Pool til normale forespørgsler mod master databasen (badminton_user).
// Forbindelserne kører i UTC som klub-databasernes (se utcSession i tenantPools).
const { utcSession, DB_LOGIN } = require('./tenantPools');
const pool = utcSession(mysql.createPool({
    ...DB_LOGIN,
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || 'badminton_user',
    password: process.env.DB_PASSWORD || '',
    database: 'badminton_master',
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    timezone: '+00:00'
}));

// Forbindelse uden valgt database, til at oprette og slette klub-databaser. Med
// appens egen bruger: den har kun lov til databaser, der hedder klub_…, og til de
// klubber, der fandtes i forvejen (scripts/klargoer.sh) — ikke til resten af MySQL.
async function createAdminConnection() {
    return mysql.createConnection({
        ...DB_LOGIN,
        host: process.env.DB_HOST || 'localhost',
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || 'badminton_user',
        password: process.env.DB_PASSWORD || '',
        multipleStatements: true
    });
}

async function query(sql, params) {
    const [results] = await pool.execute(sql, params);
    return results;
}

async function queryOne(sql, params) {
    const results = await query(sql, params);
    return results[0] || null;
}

// Opretter standard super admin ved første opstart hvis ingen findes
async function initialize() {
    try {
        await pool.getConnection().then(c => c.release());

        // must_change_password: tilfoejes idempotent saa eksisterende master-DB
        // ogsaa faar kolonnen (init.master.sql kun paa friske installationer).
        const mustChangeCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'super_admins'
               AND column_name = 'must_change_password'`
        );
        if (mustChangeCol[0].c === 0) {
            await query(
                `ALTER TABLE super_admins ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE`
            );
            console.log('✓ super_admins.must_change_password kolonne tilfoejet');
        }

        const existing = await queryOne('SELECT id FROM super_admins LIMIT 1');
        if (!existing) {
            const defaultPassword = 'superadmin123';
            const hash = await bcrypt.hash(defaultPassword, 10);
            // must_change_password = TRUE: skift tvinges ved foerste login
            await query(
                'INSERT INTO super_admins (username, password_hash, must_change_password) VALUES (?, ?, TRUE)',
                ['superadmin', hash]
            );
            console.log('');
            console.log('╔══════════════════════════════════════════════╗');
            console.log('║  STANDARD SUPER ADMIN OPRETTET               ║');
            console.log('║  Brugernavn: superadmin                      ║');
            console.log('║  Adgangskode: superadmin123                  ║');
            console.log('║  SKAL SKIFTES VED FØRSTE LOGIN               ║');
            console.log('╚══════════════════════════════════════════════╝');
            console.log('');
        }

        // Tving et skift for enhver super-admin der STADIG har standard-adgangskoden
        // (fanger ogsaa en eksisterende installation der aldrig fik skiftet den).
        // Naar den er skiftet, fejler sammenligningen, og flaget saettes ikke igen.
        const alleAdmins = await query('SELECT id, password_hash FROM super_admins');
        for (const a of alleAdmins) {
            if (await bcrypt.compare('superadmin123', a.password_hash)) {
                await query('UPDATE super_admins SET must_change_password = TRUE WHERE id = ?', [a.id]);
            }
        }

        // Centralt logo-bibliotek — oprettes idempotent saa eksisterende master-DB ogsaa faar tabellen
        await query(`
            CREATE TABLE IF NOT EXISTS club_logos (
                id INT PRIMARY KEY AUTO_INCREMENT,
                club_name VARCHAR(150) NOT NULL,
                aliases TEXT NULL,
                filename VARCHAR(255) NOT NULL,
                original_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(500) NOT NULL,
                file_size INT NOT NULL,
                width INT NULL,
                height INT NULL,
                mime_type VARCHAR(50) NOT NULL,
                upload_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_club_name (club_name)
            ) ENGINE=InnoDB
        `);

        // Klubnavne, super-admin har slettet fra listen "Klubber uden logo" (fx testhold)
        await query(`
            CREATE TABLE IF NOT EXISTS logo_skjulte_navne (
                navn VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
                oprettet TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB
        `);

        // seed_key: stabil identitet for standard-seedede logoer (kildefilnavn).
        // Manuelt uploadede logoer har NULL. Tilfoejes idempotent saa eksisterende
        // master-DB ogsaa faar kolonnen. Bruges af seedClubLogos() til re-sync uden dubletter.
        const seedKeyCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'club_logos'
               AND column_name = 'seed_key'`
        );
        if (seedKeyCol[0].c === 0) {
            await query(
                `ALTER TABLE club_logos ADD COLUMN seed_key VARCHAR(255) NULL UNIQUE`
            );
            console.log('✓ club_logos.seed_key kolonne tilfoejet');
        }

        // Klubbens seneste klub-admin-login (vises paa super-admin). Tilfoejes
        // idempotent saa eksisterende master-DB ogsaa faar kolonnerne.
        const loginCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'clubs'
               AND column_name = 'last_login_at'`
        );
        if (loginCol[0].c === 0) {
            await query(
                `ALTER TABLE clubs
                   ADD COLUMN last_login_at TIMESTAMP NULL DEFAULT NULL,
                   ADD COLUMN last_login_user VARCHAR(100) NULL DEFAULT NULL`
            );
            console.log('✓ clubs.last_login_at/last_login_user kolonner tilfoejet');
        }

        // Seneste automatiske ugentlige backup (config/autoBackup.js) og fejlen,
        // hvis den fejlede — vises paa super-admin. Tilfoejes idempotent.
        const backupCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'clubs'
               AND column_name = 'last_auto_backup_at'`
        );
        if (backupCol[0].c === 0) {
            await query(
                `ALTER TABLE clubs
                   ADD COLUMN last_auto_backup_at TIMESTAMP NULL DEFAULT NULL,
                   ADD COLUMN last_auto_backup_error VARCHAR(500) NULL DEFAULT NULL`
            );
            console.log('✓ clubs.last_auto_backup_at/last_auto_backup_error kolonner tilfoejet');
        }

        // Klubben er markeret til sletning og slettes endeligt på det tidspunkt (config/sletKlub.js)
        const sletCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'clubs'
               AND column_name = 'slettes_at'`
        );
        if (sletCol[0].c === 0) {
            await query('ALTER TABLE clubs ADD COLUMN slettes_at TIMESTAMP NULL DEFAULT NULL');
            console.log('✓ clubs.slettes_at kolonne tilfoejet');
        }

        // Klubstyring (medlemmer m.m.) slås til pr. klub i super-admin (config/klubstyring.js)
        const ksCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'clubs'
               AND column_name = 'klubstyring'`
        );
        if (ksCol[0].c === 0) {
            await query(
                `ALTER TABLE clubs
                   ADD COLUMN klubstyring BOOLEAN NOT NULL DEFAULT FALSE,
                   ADD COLUMN klubstyring_dele VARCHAR(200) NOT NULL DEFAULT ''`
            );
            console.log('✓ clubs.klubstyring/klubstyring_dele kolonner tilfoejet');
        }

        // Hvornår klubstyring blev slået fra: 90 dage efter slettes medlemsoplysningerne (config/medlemSletning.js)
        const ksFra = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'clubs'
               AND column_name = 'klubstyring_fra'`
        );
        if (ksFra[0].c === 0) {
            await query('ALTER TABLE clubs ADD COLUMN klubstyring_fra TIMESTAMP NULL DEFAULT NULL');
            console.log('✓ clubs.klubstyring_fra kolonne tilfoejet');
        }

        // Skærmenes hændelser (screens/haendelseslog.js) — idempotent
        await query(`
            CREATE TABLE IF NOT EXISTS skaerm_haendelser (
                id BIGINT PRIMARY KEY AUTO_INCREMENT,
                klub VARCHAR(100) NOT NULL,
                klient_id VARCHAR(40) NOT NULL,
                navn VARCHAR(60) NULL,
                side VARCHAR(10) NOT NULL DEFAULT 'tv',
                bane INT NULL,
                token_id INT NULL,
                type VARCHAR(20) NOT NULL,
                fra TIMESTAMP(3) NOT NULL,
                til TIMESTAMP(3) NULL,
                sek INT NULL,
                oprettet TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_klub_fra (klub, fra),
                INDEX idx_fra (fra)
            ) ENGINE=InnoDB
        `);
        // TV-PC'ens egen rapport (pc-brat, pc-panik …): en kort tekst og et
        // uddrag af PC'ens log. Tilføjes idempotent til en eksisterende tabel.
        const tekstCol = await query(
            `SELECT COUNT(*) AS c FROM information_schema.columns
             WHERE table_schema = 'badminton_master'
               AND table_name = 'skaerm_haendelser'
               AND column_name = 'tekst'`
        );
        if (tekstCol[0].c === 0) {
            await query(
                `ALTER TABLE skaerm_haendelser
                   ADD COLUMN tekst VARCHAR(300) NULL DEFAULT NULL,
                   ADD COLUMN log MEDIUMTEXT NULL DEFAULT NULL`
            );
            console.log('✓ skaerm_haendelser.tekst/log kolonner tilfoejet');
        }

        // Serverens egne indstillinger (fx YouTube-login-klienten, config/youtubeKlient.js)
        await query(`
            CREATE TABLE IF NOT EXISTS indstillinger (
                noegle VARCHAR(60) PRIMARY KEY,
                vaerdi TEXT NULL,
                opdateret TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB
        `);

        // Browsernes meldinger om indhold, CSP'en ville stoppe (config/cspRapport.js)
        await query(require('./cspRapport').SKEMA);

        // Seed standard klub-logoer (idempotent). Lazy require for at undgaa
        // cirkulaer afhaengighed (seedLogos kraever dette modul ved load).
        try {
            const { seedClubLogos } = require('./seedLogos');
            await seedClubLogos();
        } catch (e) {
            console.error('✗ Logo-seed fejlede (opstart fortsaetter):', e.message);
        }

        console.log('✓ Master database forbindelse OK');
    } catch (error) {
        console.error('✗ Master database fejl:', error.message);
        throw error;
    }
}

// Opretter en ny klub-database og kører init.sql mod den
async function createClubDatabase(dbName) {
    const fs = require('fs');
    const path = require('path');

    // Sidste værn (ruten har allerede tjekket navnet): en klub får aldrig en
    // systemdatabase, og intet oprettes oven i en database, der findes i forvejen
    // — før kørte klubbens skema ind i fx badminton_master (IF NOT EXISTS).
    const optaget = (tekst) => Object.assign(new Error(tekst), { kode: 'DATABASE_FINDES' });
    if (!/^[a-z0-9_]{1,64}$/.test(dbName) || require('./klubNavn').erBeskyttetDatabase(dbName)) {
        throw optaget(`Databasenavnet ${dbName} kan ikke bruges til en klub`);
    }

    const conn = await createAdminConnection();
    let oprettet = false;
    try {
        const [findes] = await conn.query(
            'SELECT 1 FROM information_schema.schemata WHERE schema_name = ?', [dbName]);
        if (findes.length) throw optaget(`Databasen ${dbName} findes allerede`);

        // Opret database
        await conn.query(`CREATE DATABASE \`${dbName}\`
            CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
        oprettet = true;

        // Kør klub-schema (init.sql) mod den nye database
        await conn.query(`USE \`${dbName}\``);
        const initSql = fs.readFileSync(
            path.join(__dirname, '..', 'init.sql'),
            'utf8'
        );
        // Fjern "CREATE DATABASE" og "USE" statements da vi allerede er tilkoblet
        const cleanedSql = initSql
            .replace(/CREATE DATABASE[^;]+;/gi, '')
            .replace(/USE [^;]+;/gi, '');
        try {
            await conn.query(cleanedSql);
        } catch (error) {
            // Skemaet kunne ikke køres: fjern den database, vi lige har oprettet
            // (den fandtes ikke før), så subdomænet ikke er spærret ved næste forsøg
            if (oprettet) await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``).catch(() => {});
            throw error;
        }

        console.log(`✓ Klub database oprettet: ${dbName}`);

        // Koer migrationerne paa den nye database — praecis som hoved-databasen
        // goer ved foerste opstart. init.sql er IKKE et komplet skema (fx findes
        // turneringstabellerne kun i migration 012/021), saa at markere
        // migrationerne som koerte uden at koere dem efterlod nye klubber uden
        // turneringsfunktion. Migrationskoereren ignorerer "findes allerede"
        // for alt det init.sql daekker, og opretter kun det der mangler.
        // Returnerer { db, koert, fejl } — fejl er migrationer, der ikke kunne
        // køres, så den, der opretter klubben, kan få det at vide.
        const { runMigrationsForDatabase } = require('./migrationRunner');
        return await runMigrationsForDatabase(dbName);
    } finally {
        await conn.end();
    }
}

module.exports = { pool, query, queryOne, initialize, createClubDatabase, createAdminConnection };
