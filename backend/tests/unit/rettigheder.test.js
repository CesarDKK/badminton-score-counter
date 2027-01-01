/**
 * Backendens rettigheder: den må ikke kende MySQL's rod-kode, ikke se selve
 * backupperne og ikke køre som rodbruger (docker-compose.yml, scripts/klargoer.sh).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');
const compose = laes('docker-compose.yml');
const tjeneste = (navn) => compose.split(/\n(?= {2}[a-z][a-z0-9-]*:\s*\n)/).find(b => b.startsWith(`  ${navn}:`)) || '';
const { dbNavn } = require('../../config/klubNavn');

test('kun MySQL, klargøringen og backup-tjenesten får MySQL\'s rod-kode', () => {
    for (const navn of ['backend', 'football-backend', 'stats-backend', 'planner-solver', 'office-visning', 'video-visning', 'frontend', 'football-frontend']) {
        assert.ok(tjeneste(navn), navn);
        assert.doesNotMatch(tjeneste(navn), /MYSQL_ROOT_PASSWORD/, navn);
    }
    const kode = (dir) => fs.readdirSync(path.join(ROD, dir)).filter(f => f.endsWith('.js')).map(f => laes(`${dir}/${f}`)).join('\n');
    assert.doesNotMatch(kode('backend/config') + kode('backend/routes') + laes('backend/server.js'), /MYSQL_ROOT_PASSWORD|user: 'root'/);
});

test('backenden ser status for den fulde backup, ikke backupperne', () => {
    assert.doesNotMatch(tjeneste('backend'), /^\s*- backups:/m);
    assert.match(tjeneste('backend'), /- backup_status:\/app\/fuld-backup:ro/);
    assert.match(tjeneste('backup'), /BACKUP_STATUS_DIR: \/status/);
});

test('programmerne kører som almindelig bruger uden særrettigheder', () => {
    assert.match(compose, /x-begraenset: &begraenset\n\s+cap_drop: \[ALL\]\n\s+security_opt: \["no-new-privileges:true"\]/);
    for (const navn of ['backend', 'football-backend', 'stats-backend', 'planner-solver', 'office-visning', 'video-visning']) {
        assert.match(tjeneste(navn), /<<: \*begraenset/, navn);
    }
    for (const f of ['Dockerfile.backend', 'Dockerfile.stats', 'football-app/Dockerfile.backend']) assert.match(laes(f), /^USER node$/m, f);
    assert.match(laes('Dockerfile.solver'), /^USER solver$/m);
    assert.match(laes('Dockerfile.office'), /^USER office$/m);
    assert.match(laes('Dockerfile.video'), /^USER 1000:1000$/m);   // som node: de deler arbejdsmappen
});

test('office-visning åbner fremmede filer: intet internet, ingen database, loft over hukommelsen', () => {
    const t = tjeneste('office-visning');
    assert.match(t, /networks:\n\s+- office-net\n(?!\s+- )/);
    assert.match(compose, /\n {2}office-net:\n\s+driver: bridge\n\s+internal: true/);
    for (const m of [/read_only: true/, /mem_limit: 512m/, /memswap_limit: 512m/, /oom_score_adj: 800/]) assert.match(t, m);
    assert.doesNotMatch(t, /volumes:|ports:|environment:|env_file:/);
});

test('video-visning åbner fremmede videoer: intet internet, og den ser kun dem, der venter', () => {
    const t = tjeneste('video-visning');
    assert.match(t, /networks:\n\s+- video-net\n(?!\s+- )/);
    assert.match(compose, /\n {2}video-net:\n\s+driver: bridge\n\s+internal: true/);
    for (const m of [/read_only: true/, /mem_limit: 640m/, /memswap_limit: 640m/, /oom_score_adj: 900/, /volumes:\n\s+- video_arbejde:\/arbejde\n(?!\s+- )/]) assert.match(t, m);
    assert.doesNotMatch(t, /ports:|environment:|env_file:/);
});

test('hver mappe, en container skriver i, får rette ejer af klargoer.sh', () => {
    for (const navn of ['backend', 'football-backend', 'stats-backend', 'video-visning']) {
        for (const m of tjeneste(navn).matchAll(/^\s*- ([a-z_]+):\/\S+?(:ro)?$/gm)) {
            if (!m[2]) assert.match(tjeneste('klargoer'), new RegExp(`- ${m[1]}:/mapper/`), `${navn}: ${m[1]}`);
        }
        assert.match(tjeneste(navn), /klargoer:\s+condition: service_completed_successfully/, navn);
    }
});

test('klargoer.sh giver ret til præcis de navne, nye klubber får', () => {
    const m = /GRANT ALL PRIVILEGES ON `(.+?)\\_%`\.\* TO 'badminton_user'/.exec(laes('scripts/klargoer.sh'));
    assert.ok(m);
    assert.ok(dbNavn('lyngby').startsWith(m[1] + '_'));
});
