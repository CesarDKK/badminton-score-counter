/**
 * Unit-tests af klubbernes backup — formatet og gendannelsen (config/klubBackup.js)
 * og den automatiske ugentlige backup (config/autoBackup.js). Ingen database:
 * forbindelsen er en falsk, der husker sine SQL-kald.
 *
 * Kør: npm run test:unit
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'klub-backup-'));
process.env.CLUB_BACKUP_DIR = path.join(TMP, 'backups');
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { BACKUP_TABLES, lavBackup, validerBackup, gendanBackup, BackupFejl } = require('../../config/klubBackup');
const autoBackup = require('../../config/autoBackup');

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// Falsk mysql2-forbindelse: SELECT giver data fra `tabeller`, alt huskes i `kald`
function falskForbindelse(tabeller = {}, { fejlVed } = {}) {
    const kald = [];
    return {
        kald,
        async query(sql, vals) {
            kald.push(sql);
            if (fejlVed && sql.includes(fejlVed)) throw new Error('INSERT fejlede');
            const m = /^SELECT \* FROM `(\w+)`/.exec(sql);
            return [m ? (tabeller[m[1]] || []) : { affectedRows: 0 }];
        },
        async beginTransaction() { kald.push('BEGIN'); },
        async commit() { kald.push('COMMIT'); },
        async rollback() { kald.push('ROLLBACK'); },
    };
}

const KLUB = { id: 1, name: 'Lyngby', subdomain: 'lyngby', db_name: 'lyngby' };

// ── Indholdet ─────────────────────────────────────────────────────────────

test('turneringer og spiller-logoer er med; klub-admins er ikke', () => {
    for (const t of ['tournaments', 'tournament_matches', 'tournament_player_clubs', 'player_logos']) {
        assert.ok(BACKUP_TABLES.includes(t), t);
    }
    assert.ok(!BACKUP_TABLES.includes('club_admins'));
    // Forældre før børn (gendannelsen sletter og indsætter i den rækkefølge)
    assert.ok(BACKUP_TABLES.indexOf('tournaments') < BACKUP_TABLES.indexOf('tournament_matches'));
    assert.ok(BACKUP_TABLES.indexOf('courts') < BACKUP_TABLES.indexOf('game_states'));
});

test('lavBackup: alle tabellerne, klubbens navn og subdomæne', async () => {
    const conn = falskForbindelse({ tournaments: [{ id: 3, name: 'Klubmesterskab' }] });
    const b = await lavBackup(conn, { mappe: 'lyngby', clubSubdomain: 'lyngby', clubName: 'Lyngby' });
    assert.equal(b.version, '1.0');
    assert.equal(b.clubSubdomain, 'lyngby');
    assert.equal(b.clubName, 'Lyngby');
    assert.deepEqual(Object.keys(b.tables), BACKUP_TABLES);
    assert.equal(b.tables.tournaments[0].name, 'Klubmesterskab');
});

// ── Validering og gendannelse ─────────────────────────────────────────────

test('validerBackup: farlige kolonne- og filnavne afvises', () => {
    assert.match(validerBackup({}), /mangler version/);
    assert.match(validerBackup({ version: '1.0', tables: { courts: [{ 'id`; DROP': 1 }] } }), /kolonnenavn/);
    assert.match(validerBackup({ version: '1.0', tables: {}, files: { '../../server.js': 'x' } }), /filnavn/);
    assert.match(validerBackup({ version: '1.0', tables: { courts: 'ikke en liste' } }), /ikke en liste/);
    assert.equal(validerBackup({ version: '1.0', tables: { courts: [{ id: 1 }] } }), null);
});

test('gendanBackup: ugyldig backup → BackupFejl, og databasen røres ikke', async () => {
    const conn = falskForbindelse();
    await assert.rejects(
        gendanBackup(conn, { version: '1.0', tables: { courts: [{ 'x y': 1 }] } }, 'lyngby'),
        (e) => e instanceof BackupFejl
    );
    assert.deepEqual(conn.kald, []);
});

test('gendanBackup: tabeller i backuppen erstattes (også tomme); manglende røres ikke', async () => {
    const conn = falskForbindelse();
    await gendanBackup(conn, {
        version: '1.0',
        tables: { courts: [{ id: 1, court_number: 1 }], tournaments: [] }, // ingen player_logos
    }, 'lyngby');
    assert.ok(conn.kald.includes('DELETE FROM `courts`'));
    assert.ok(conn.kald.includes('DELETE FROM `tournaments`'), 'tom tabel i backuppen tømmes');
    assert.ok(!conn.kald.includes('DELETE FROM `player_logos`'), 'tabel uden for backuppen røres ikke');
    assert.ok(!conn.kald.some(s => s.includes('club_admins')));
    assert.equal(conn.kald.at(-1), 'COMMIT');
});

test('gendanBackup: fejl midtvejs → rul tilbage', async () => {
    const conn = falskForbindelse({}, { fejlVed: 'INSERT INTO `courts`' });
    await assert.rejects(gendanBackup(conn, { version: '1.0', tables: { courts: [{ id: 1 }] } }, 'lyngby'));
    assert.equal(conn.kald.at(-1), 'ROLLBACK');
    assert.ok(!conn.kald.includes('COMMIT'));
});

// ── Automatisk backup: filer, oprydning, læsning ──────────────────────────

test('filnavne: kun auto-/foer-gendannelse-filer med gyldigt tidspunkt', () => {
    const fil = autoBackup.filnavnFor('auto', new Date(Date.UTC(2026, 9, 19, 0, 0, 5)));
    assert.equal(fil, 'auto-20261019-000005.json.gz');
    assert.equal(autoBackup.fortolkFilnavn(fil).tidspunkt.toISOString(), '2026-10-19T00:00:05.000Z');
    for (const ondt of ['../auto-20261019-000005.json.gz', 'auto-20261019-000005.json', 'x.json.gz', '']) {
        assert.equal(autoBackup.fortolkFilnavn(ondt), null, ondt);
    }
    assert.throws(() => autoBackup.klubDir('../master'));
});

test('tagBackup: gemmer gzippet JSON og beholder kun de 4 nyeste', async () => {
    const dir = autoBackup.klubDir(KLUB.db_name);
    fs.mkdirSync(dir, { recursive: true });
    // Fem ældre ugentlige backups og én "før gendannelse"
    for (let uge = 1; uge <= 5; uge++) {
        fs.writeFileSync(path.join(dir, autoBackup.filnavnFor('auto', new Date(Date.UTC(2026, 8, uge * 7, 0)))), 'x');
    }
    fs.writeFileSync(path.join(dir, 'foer-gendannelse-20260901-120000.json.gz'), 'x');

    const fil = await autoBackup.tagBackup(falskForbindelse({ courts: [{ id: 1 }] }), KLUB, 'auto');
    const auto = autoBackup.listBackups(KLUB.db_name).filter(b => b.type === 'auto');
    assert.equal(auto.length, 4);
    assert.equal(auto[0].fil, fil, 'den nye er nyest');
    assert.ok(!fs.existsSync(path.join(dir, autoBackup.filnavnFor('auto', new Date(Date.UTC(2026, 8, 7, 0))))), 'ældste slettet');
    assert.equal(autoBackup.listBackups(KLUB.db_name).filter(b => b.type === 'foer-gendannelse').length, 1, 'andre slags røres ikke');

    const b = await autoBackup.laesBackup(KLUB.db_name, fil);
    assert.equal(b.clubSubdomain, 'lyngby');
    assert.deepEqual(b.tables.courts, [{ id: 1 }]);
    assert.ok(zlib.gunzipSync(fs.readFileSync(path.join(dir, fil))).length > 0);
    assert.ok(!fs.readdirSync(dir).some(f => f.endsWith('.part')));
});

test('"før gendannelse": gemmes lige så mange som de ugentlige (nr. 47)', async () => {
    const klub = { ...KLUB, db_name: 'holte' };
    const dir = autoBackup.klubDir(klub.db_name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'foer-gendannelse-20260101-120000.json.gz'), 'x');
    await autoBackup.tagBackup(falskForbindelse(), klub, 'foer-gendannelse');
    assert.equal(autoBackup.BEHOLD['foer-gendannelse'], autoBackup.BEHOLD.auto);
    assert.equal(autoBackup.listBackups(klub.db_name).length, 2, 'den forrige "før" står der stadig');
    // … men kun de nyeste BEHOLD: ældre ryddes som de ugentlige
    for (let d = 2; d <= 6; d++) {
        fs.writeFileSync(path.join(dir, `foer-gendannelse-2026010${d}-120000.json.gz`), 'x');
    }
    autoBackup.ryd(klub.db_name, 'foer-gendannelse');
    assert.equal(autoBackup.listBackups(klub.db_name).length, autoBackup.BEHOLD.auto);
});

test('to backups i samme sekund overskriver ikke hinanden', async () => {
    const klub = { ...KLUB, db_name: 'vedbaek' };
    const a = await autoBackup.tagBackup(falskForbindelse(), klub, 'foer-gendannelse');
    const b = await autoBackup.tagBackup(falskForbindelse(), klub, 'foer-gendannelse');
    assert.notEqual(a, b);
    assert.equal(autoBackup.listBackups(klub.db_name).length, 2);
});

test('laesBackup: ukendt eller ugyldigt filnavn giver null', async () => {
    assert.equal(await autoBackup.laesBackup(KLUB.db_name, 'auto-20200101-000000.json.gz'), null);
    assert.equal(await autoBackup.laesBackup(KLUB.db_name, '../../../etc/passwd'), null);
});

// ── Næste kørsel: mandag kl. 02.00 dansk tid ──────────────────────────────

test('næste kørsel: mandag kl. 02.00 dansk tid, sommer og vinter', () => {
    // Lørdag 17. okt. 2026 (sommertid, UTC+2) → mandag 19. okt. 00:00 UTC
    assert.equal(autoBackup.naesteKoersel(new Date('2026-10-17T12:00:00Z')).toISOString(), '2026-10-19T00:00:00.000Z');
    // Lørdag 31. okt. 2026, efter skiftet til vintertid (UTC+1) → mandag 2. nov. 01:00 UTC
    assert.equal(autoBackup.naesteKoersel(new Date('2026-10-31T12:00:00Z')).toISOString(), '2026-11-02T01:00:00.000Z');
    // Mandag 19. okt. kl. 02.30 dansk tid → næste mandag (26. okt., nu vintertid)
    assert.equal(autoBackup.naesteKoersel(new Date('2026-10-19T00:30:00Z')).toISOString(), '2026-10-26T01:00:00.000Z');
    // Natten til mandag kl. 01.30 dansk tid → samme nat
    assert.equal(autoBackup.naesteKoersel(new Date('2026-10-18T23:30:00Z')).toISOString(), '2026-10-19T00:00:00.000Z');
});

// ── Demoen: kun filer, databasen bruger (config/demo.js) ───────────────────

// Falsk forbindelse, der også svarer på "hvilke filer bruger databasen nu?"
function forbindelseMedBilleder(filnavne) {
    const conn = falskForbindelse();
    const almindelig = conn.query;
    conn.query = async (sql, vals) => {
        if (sql.startsWith('SELECT filename FROM `sponsor_images`')) return [filnavne.map(filename => ({ filename }))];
        if (sql.startsWith('SELECT setting_key, setting_value FROM `settings`')) return [[]];
        return almindelig(sql, vals);
    };
    return conn;
}

test('gendanBackup på demoen: kun brugte filer skrives, og ubrugte gamle filer ryddes', async () => {
    const dir = path.join(process.env.UPLOAD_DIR, 'local');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'gammel.png'), 'fra en tidligere gendannelse');
    const foer = new Date(Date.now() - 5 * 60 * 1000);
    fs.utimesSync(path.join(dir, 'gammel.png'), foer, foer);
    fs.writeFileSync(path.join(dir, 'paa-vej.png'), 'et billede, der er ved at blive uploadet');
    const b64 = (s) => Buffer.from(s).toString('base64');

    const r = await gendanBackup(forbindelseMedBilleder(['local/a.png']), {
        version: '1.0',
        tables: { sponsor_images: [{ id: 1, filename: 'local/a.png' }] },
        files: { 'a.png': b64('billede a'), 'ekstra.png': b64('ingen række bruger den'), 'local/b.jpg': b64('heller ikke den') },
    }, 'local', { kunBrugte: true });

    assert.equal(r.files, 1);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['a.png', 'paa-vej.png']);
    assert.equal(fs.readFileSync(path.join(dir, 'a.png'), 'utf8'), 'billede a');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('gendanBackup i en klub: alle backuppens filer skrives, og intet ryddes', async () => {
    const dir = path.join(process.env.UPLOAD_DIR, 'lyngby');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'gammel.png'), 'x');
    const foer = new Date(Date.now() - 5 * 60 * 1000);
    fs.utimesSync(path.join(dir, 'gammel.png'), foer, foer);
    const b64 = (s) => Buffer.from(s).toString('base64');

    const r = await gendanBackup(falskForbindelse(), {
        version: '1.0',
        tables: { sponsor_images: [{ id: 1, filename: 'lyngby/a.png' }] },
        files: { 'a.png': b64('a'), 'ekstra.png': b64('e') },
    }, 'lyngby');

    assert.equal(r.files, 2);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['a.png', 'ekstra.png', 'gammel.png']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('demoen kendes på direkte adgang på en server med klubber', () => {
    const { erDemo, DEMO_GENDAN_MAKS, DEMO_LAGER_MAKS } = require('../../config/demo');
    const { mappeStoerrelse } = require('../../config/sponsorFiler');
    const foer = process.env.APP_DOMAIN;
    try {
        process.env.APP_DOMAIN = 'badmintonapp.dk';
        assert.equal(erDemo({ accessMode: 'direct' }), true);
        assert.equal(erDemo({ accessMode: 'club', clubDbName: 'lyngby' }), false);
        // Nr. 64: på admin. og mail./smtp./ftp./roden er databasen og mappen
        // stadig demoens — lofterne må ikke kunne omgås derfra
        assert.equal(erDemo({ accessMode: 'admin' }), true);
        assert.equal(erDemo({ accessMode: 'marketing' }), true);
        assert.equal(erDemo({}), true, 'ukendt adgang = ikke en klub = demoens lofter');
        delete process.env.APP_DOMAIN;
        assert.equal(erDemo({ accessMode: 'direct' }), false, 'en lokal installation uden klubber har ingen loft');
        assert.equal(erDemo({ accessMode: 'admin' }), false);
    } finally {
        if (foer === undefined) delete process.env.APP_DOMAIN; else process.env.APP_DOMAIN = foer;
    }
    assert.ok(DEMO_GENDAN_MAKS < 50 * 1024 * 1024 && DEMO_LAGER_MAKS >= DEMO_GENDAN_MAKS);

    const dir = path.join(process.env.UPLOAD_DIR, 'maal');
    assert.equal(mappeStoerrelse('maal'), 0);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.png'), Buffer.alloc(1000));
    fs.writeFileSync(path.join(dir, 'b.png'), Buffer.alloc(234));
    assert.equal(mappeStoerrelse('maal'), 1234);
    fs.rmSync(dir, { recursive: true, force: true });
});
