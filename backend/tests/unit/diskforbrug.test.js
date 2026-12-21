/**
 * Hvad fylder serverens disk? deploy.sh kører scripts/diskforbrug.sh efter hvert
 * deploy; det skriver deploy-info/diskforbrug.json (kun tal), som backenden
 * læser og super-admin viser under Serverens helbred — så Jesper ikke skal
 * taste kommandoer på serveren.
 *
 * Scriptet køres her for alvor med falske `docker` og `journalctl` på PATH.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');
const { diskforbrug } = require('../../config/hetzner');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'diskforbrug-'));

// ---------- Backenden læser og renser filen ----------

test('diskforbrug: tallene læses; alt andet end heltal ≥ 0 bliver null', () => {
    const d = tmp(), f = path.join(d, 'diskforbrug.json');
    fs.writeFileSync(f, JSON.stringify({
        tid: '2026-11-30T19:40:56Z',
        disk: { total: 40e9, brugt: 20e9, ledig: 18e9 },
        docker: { images: 3e9, imagesFri: 1e9, cache: 6e9, cacheFri: 5e9, containere: -1, volumes: '2e9' },
        mysql: { total: 2e9, binlogs: 1.5e9, binlogDage: 30 },
        backup: { db: 1e8, billeder: 4.5, antal: 14 },
        uploads: 3e8, klubBackups: null, statistik: 2e6,
        system: { journal: 1e9 },
        ekstra: '<script>'
    }));
    const v = diskforbrug(f);
    assert.equal(v.tid, '2026-11-30T19:40:56.000Z');
    assert.deepEqual(v.disk, { total: 40e9, brugt: 20e9, ledig: 18e9 });
    assert.deepEqual(v.docker, { images: 3e9, imagesFri: 1e9, cache: 6e9, cacheFri: 5e9, containere: null, volumes: null });
    assert.deepEqual(v.mysql, { total: 2e9, binlogs: 1.5e9, binlogDage: 30 });
    assert.deepEqual(v.backup, { db: 1e8, billeder: null, antal: 14 });
    assert.equal(v.uploads, 3e8);
    assert.equal(v.klubBackups, null);
    assert.deepEqual(v.system, { journal: 1e9, apt: null }, 'manglende felt → null');
    assert.equal(v.ekstra, undefined, 'ukendte felter følger ikke med');
});

test('diskforbrug: filen mangler eller er ødelagt → null, aldrig en fejl', () => {
    const d = tmp(), f = path.join(d, 'diskforbrug.json');
    assert.equal(diskforbrug(f), null, 'mangler (deployet før målingen fandtes)');
    assert.equal(diskforbrug(d), null, 'en mappe');
    for (const indhold of ['', '{', 'null', '[1]', '"tekst"']) {
        fs.writeFileSync(f, indhold);
        assert.equal(diskforbrug(f), null, `indhold ${JSON.stringify(indhold)}`);
    }
    fs.writeFileSync(f, '{"tid": 5}');
    assert.equal(diskforbrug(f).tid, null);
    assert.match(laes('backend/config/hetzner.js'), /'\/app\/deploy-info\/diskforbrug\.json'/);
    assert.match(laes('backend/config/hetzner.js'), /diskforbrug: diskforbrug\(\)/, 'med i helbredets lokale tal');
});

// ---------- scripts/diskforbrug.sh for alvor ----------

// Falsk docker: "system df" og "exec" i de kendte containere svarer med tal
const FALSK_DOCKER = `#!/bin/sh
case "$*" in
  "system df"*)
    printf 'Images|3.2GB|1.1GB (34%%)\\nContainers|512.4kB|0B (0%%)\\nLocal Volumes|2.5GB|0B (0%%)\\nBuild Cache|6.4GB|6.4GB\\n' ;;
  *"badminton-mysql du -sk /var/lib/mysql"*) printf '2000000\\t/var/lib/mysql\\n' ;;
  *"badminton-mysql"*"mysql -uroot"*) echo 2592000 ;;
  *"badminton-mysql"*"binlog"*) printf '600000\\t/var/lib/mysql/binlog.000001\\n400000\\t/var/lib/mysql/binlog.000002\\n' ;;
  *"badminton-backup"*"db-*"*"wc -l"*) echo 14 ;;
  *"badminton-backup"*"db-*"*) printf '1000\\ta\\n2000\\tb\\n' ;;
  *"badminton-backup"*"uploads-*"*) printf '300000\\ta\\n300000\\tb\\n' ;;
  *"badminton-backup du -sk /data/uploads /data/football_uploads"*) printf '250000\\t/data/uploads\\n50000\\t/data/football_uploads\\n' ;;
  *"badminton-backend du -sk /app/club-backups"*) printf '4096\\t/app/club-backups\\n' ;;
  *"badminton-stats"*) exit 1 ;;
  *) exit 0 ;;
esac
`;

function koerScript({ docker = FALSK_DOCKER } = {}) {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'scripts'));
    fs.copyFileSync(path.join(ROD, 'scripts', 'diskforbrug.sh'), path.join(d, 'scripts', 'diskforbrug.sh'));
    const bin = path.join(d, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'docker'), docker, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'journalctl'),
        '#!/bin/sh\necho "Archived and active journals take up 1.5G in the file system."\n', { mode: 0o755 });
    const r = spawnSync('sh', [path.join(d, 'scripts', 'diskforbrug.sh')], {
        cwd: d, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }
    });
    return { d, status: r.status, ud: r.stdout + r.stderr, fil: path.join(d, 'deploy-info', 'diskforbrug.json') };
}

test('diskforbrug.sh: måler hver post og skriver gyldig JSON, som backenden kan læse', () => {
    const r = koerScript();
    assert.equal(r.status, 0, r.ud);
    assert.match(r.ud, /Diskforbruget er målt/);
    JSON.parse(fs.readFileSync(r.fil, 'utf8'));
    const v = diskforbrug(r.fil);
    assert.ok(Date.now() - Date.parse(v.tid) < 10 * 60 * 1000);
    assert.ok(v.disk.total > 0 && v.disk.brugt > 0, 'df af roden');
    assert.deepEqual(v.docker, { images: 3.2e9, imagesFri: 1.1e9, cache: 6.4e9, cacheFri: 6.4e9, containere: 512400, volumes: 2.5e9 });
    assert.deepEqual(v.mysql, { total: 2000000 * 1024, binlogs: 1000000 * 1024, binlogDage: 30 });
    assert.deepEqual(v.backup, { db: 3000 * 1024, billeder: 600000 * 1024, antal: 14 });
    assert.equal(v.uploads, 300000 * 1024, 'begge uploadmapper lagt sammen');
    assert.equal(v.klubBackups, 4096 * 1024);
    assert.equal(v.statistik, null, 'en måling, der fejler, bliver null');
    assert.equal(v.system.journal, 1.5 * 1024 ** 3);
    assert.ok(!fs.existsSync(r.fil + '.ny'), 'ingen halv fil tilbage');
});

test('diskforbrug.sh: uden docker (eller uden containere) skrives filen stadig — og scriptet fejler aldrig', () => {
    const r = koerScript({ docker: '#!/bin/sh\nexit 1\n' });
    assert.equal(r.status, 0, r.ud);
    const v = diskforbrug(r.fil);
    assert.deepEqual(v.docker, { images: null, imagesFri: null, cache: null, cacheFri: null, containere: null, volumes: null });
    assert.equal(v.mysql.total, null);
    assert.equal(v.mysql.binlogDage, null);
});

test('diskforbrug.sh: kan filen ikke skrives, advares der — exit 0', () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'scripts'));
    fs.copyFileSync(path.join(ROD, 'scripts', 'diskforbrug.sh'), path.join(d, 'scripts', 'diskforbrug.sh'));
    fs.writeFileSync(path.join(d, 'deploy-info'), 'ikke en mappe');
    const r = spawnSync('sh', [path.join(d, 'scripts', 'diskforbrug.sh')], { cwd: d, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Advarsel: diskforbruget kunne ikke skrives/);
});

test('deploy.sh måler diskforbruget efter oprydningen — og et udfald stopper ikke deployet', () => {
    const deploy = laes('deploy.sh');
    const prune = deploy.indexOf('docker image prune');
    const maal = deploy.indexOf('sh scripts/diskforbrug.sh || echo');
    assert.ok(prune > 0 && maal > prune, 'efter "docker image prune"');
    assert.ok(maal < deploy.indexOf('Deploy færdig'));
    assert.match(laes('.gitignore'), /^deploy-info\/$/m, 'filen kommer aldrig i git');
});

test('deploy.sh holder byggecachen under 2 GB (6 GB på prod 2026-11-30) — før målingen, uden at kunne stoppe deployet', () => {
    const deploy = laes('deploy.sh');
    const ryd = deploy.indexOf('docker builder prune -f --max-used-space 2GB 2>/dev/null \\\n    || docker builder prune -f --keep-storage 2GB \\\n    || echo "Advarsel');
    assert.ok(ryd > deploy.indexOf('docker image prune'), 'efter image-oprydningen');
    assert.ok(ryd < deploy.indexOf('sh scripts/diskforbrug.sh'), 'før målingen, så super-admin viser tallet efter oprydningen');
});

test('deploy.sh kører helt igennem med oprydning og måling (falsk docker)', () => {
    const d = tmp();
    fs.copyFileSync(path.join(ROD, 'deploy.sh'), path.join(d, 'deploy.sh'));
    fs.mkdirSync(path.join(d, 'scripts'));
    for (const f of ['backup-loop.sh', 'tjek-tjenester.sh']) fs.copyFileSync(path.join(ROD, 'scripts', f), path.join(d, 'scripts', f));
    fs.writeFileSync(path.join(d, 'scripts', 'ensure-env.sh'), 'exit 0\n');
    fs.copyFileSync(path.join(ROD, 'scripts', 'diskforbrug.sh'), path.join(d, 'scripts', 'diskforbrug.sh'));
    const bin = path.join(d, 'bin');
    fs.mkdirSync(bin);
    // Docker uden --max-used-space (før 28): det første forsøg fejler, reserven bruges
    fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh
echo "docker $*" >> "${d}/kald"
case "$*" in
  inspect*) echo "id1 2026-11-30T10:00:00Z" ;;
  *max-used-space*) echo "unknown flag: --max-used-space" >&2; exit 1 ;;
esac
exit 0
`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ncase "$*" in *rev-parse*) echo 0123456789ab ;; esac\n', { mode: 0o755 });
    const r = spawnSync('sh', [path.join(d, 'deploy.sh')], {
        cwd: d, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const kald = fs.readFileSync(path.join(d, 'kald'), 'utf8');
    assert.match(kald, /docker builder prune -f --max-used-space 2GB\n/);
    assert.match(kald, /docker builder prune -f --keep-storage 2GB\n/, 'reserven for ældre Docker');
    assert.doesNotMatch(r.stdout, /byggecachen kunne ikke ryddes/);
    assert.match(r.stdout, /Diskforbruget er målt/);
    assert.match(r.stdout, /Deploy færdig: version 0123456789ab\./);
    assert.ok(diskforbrug(path.join(d, 'deploy-info', 'diskforbrug.json')));
});

// ---------- super-admin: posterne og teksten ----------

function superAdmin() {
    const kode = laes('frontend/super-admin-script.js');
    const fra = kode.indexOf('// Hvad fylder disken? deploy.sh måler');
    const til = kode.indexOf('async function kopierDiskforbrug');
    assert.ok(fra > 0 && til > fra);
    const sandbox = {
        shBytes: (b) => (b == null ? '–' : `${b}B`),
        shTal: String,
        formatDate: () => '30/11 20:40',
        escapeHtml: (s) => String(s).replace(/</g, '&lt;')
    };
    vm.createContext(sandbox);
    vm.runInContext(kode.slice(fra, til), sandbox);
    return sandbox;
}

const MAALT = {
    tid: '2026-11-30T19:40:56.000Z',
    disk: { total: 40000, brugt: 20000, ledig: 18000 },
    docker: { images: 3000, imagesFri: 1000, cache: 6000, cacheFri: 6000, containere: 10, volumes: 2500 },
    mysql: { total: 2000, binlogs: 1500, binlogDage: 30 },
    backup: { db: 100, billeder: 600, antal: 14 },
    uploads: 300, klubBackups: 5, statistik: null,
    system: { journal: 1000, apt: 200 }
};

test('super-admin: posterne størst først, resten beregnet, data fordelt under volumes', () => {
    const { diskPoster } = superAdmin();
    const p = diskPoster(MAALT);
    assert.deepEqual(Array.from(p, x => x.navn), ['Resten: Linux og programmer', 'Dockers byggecache', 'Docker-images',
        'Appens data (volumes)', 'Systemets log (journald)', 'Pakkecache (apt)', 'Containernes egne filer']);
    assert.equal(p[0].bytes, 20000 - (3000 + 6000 + 10 + 2500 + 1000 + 200));
    const data = p.find(x => x.under).under;
    assert.equal(data[0].navn, 'Binlogs');
    assert.match(data[0].note, /slettes efter 30 dage/);
    assert.equal(data.find(x => x.navn === 'Databasen (MySQL)').bytes, 500, 'databasen uden binlogs');
    assert.equal(data[data.length - 1].bytes, null, 'en manglende måling sidst');
});

test('super-admin: "Kopiér som tekst" har alle poster med indrykning og frigørbart', () => {
    const { diskforbrugTekst } = superAdmin();
    const t = diskforbrugTekst(MAALT);
    assert.match(t, /^Diskforbrug målt 30\/11 20:40: 20000B brugt af 40000B \(18000B fri\)/);
    assert.match(t, /\n- Dockers byggecache: 6000B \(kan frigøres: 6000B\) — rester fra byggerierne ved deploy/);
    assert.match(t, /\n {4}- Binlogs: 1500B — MySQL's ændringslog — slettes efter 30 dage/);
    assert.match(t, /\n {4}- Statistikkens cache: – — kunne ikke måles/);
});

test('super-admin: afsnittet findes, knappen er bundet, og versionerne er bumpet', () => {
    const html = laes('frontend/super-admin.html');
    assert.match(html, /id="helbredDisk"[^>]*style="display:none;"/);
    assert.match(html, /id="helbredDiskKopierBtn"/);
    assert.ok(Number(html.match(/super-admin-script\.js\?v=(\d+)/)[1]) >= 56);
    const js = laes('frontend/super-admin-script.js');
    assert.match(js, /getElementById\('helbredDiskKopierBtn'\)\.addEventListener\('click', kopierDiskforbrug\)/);
    assert.match(js, /renderHelbredDisk\(d\.lokal && d\.lokal\.diskforbrug\)/);
});
