/**
 * Serveropdatering: ./opdater-server.sh opdaterer Linux, Docker og base-images
 * og skriver til sidst en opsummering — på skærmen, i
 * /var/log/badminton-opdatering-seneste.txt og i deploy-info/
 * (serveropdatering.json + .txt), som backenden læser og super-admin viser
 * under Serverens helbred.
 *
 * Scriptet køres her for alvor med falske apt-get, dpkg-query, docker,
 * systemctl og id på PATH (kræver bash — springes over uden).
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
const { serveropdatering } = require('../../config/hetzner');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'serveropdatering-'));

// ---------- Backenden læser og renser filerne ----------

test('serveropdatering: filerne mangler → null (scriptet er aldrig kørt)', () => {
    assert.equal(serveropdatering(path.join(tmp(), 'serveropdatering.json')), null);
});

test('serveropdatering: tal, tidspunkter og tilstand renses; teksten uden styretegn', () => {
    const d = tmp(), f = path.join(d, 'serveropdatering.json');
    fs.writeFileSync(f, JSON.stringify({
        start: '2026-12-04T14:19:00Z', slut: 'i går', ok: 'true', fase: 'Starter appen (./deploy.sh)<script>"',
        fejlkode: 1, opdateret: 3, nye: -1, fjernet: 1.5, genstart: 'måske'
    }));
    fs.writeFileSync(path.join(d, 'serveropdatering.txt'), 'OPSUMMERING\r\nResultat: \u001b[1mOK\u0007\n  a  1 → 2\n');
    const v = serveropdatering(f);
    assert.equal(v.start, '2026-12-04T14:19:00.000Z');
    assert.equal(v.slut, null);
    assert.equal(v.ok, false, 'kun true (boolean) er ok');
    assert.equal(v.fase, 'Starter appen (./deploy.sh)script', 'kun en fast tegnmængde');
    assert.equal(v.fejlkode, 1);
    assert.equal(v.opdateret, 3);
    assert.equal(v.nye, null);
    assert.equal(v.fjernet, null);
    assert.equal(v.genstart, null, 'kun nej/noedvendig/udfoert/udskudt');
    assert.equal(v.tekst, 'OPSUMMERING\nResultat: [1mOK\n  a  1 → 2\n');
});

test('serveropdatering: ok → ingen fase; uden .txt kun tallene; ødelagt JSON → null', () => {
    const d = tmp(), f = path.join(d, 'serveropdatering.json');
    fs.writeFileSync(f, JSON.stringify({ start: '2026-12-04T14:19:00Z', ok: true, fase: 'start', opdateret: 0, genstart: 'udskudt' }));
    const v = serveropdatering(f);
    assert.equal(v.ok, true);
    assert.equal(v.fase, null);
    assert.equal(v.genstart, 'udskudt');
    assert.equal(v.tekst, null);
    fs.writeFileSync(f, '{"start":');
    assert.equal(serveropdatering(f), null);
    fs.writeFileSync(f, '[1,2]');
    assert.equal(serveropdatering(f), null);
});

test('serveropdatering: med i Serverens helbred (lokal), og deploy-info er monteret i backenden', () => {
    const h = laes('backend/config/hetzner.js');
    assert.match(h, /serveropdatering: serveropdatering\(\)/);
    assert.match(laes('docker-compose.yml'), /- \.\/deploy-info:\/app\/deploy-info:ro/);
});

// ---------- Scriptet ----------

const harBash = spawnSync('bash', ['-c', 'true']).status === 0;

function falske(bin, d) {
    const skriv = (navn, indhold) => fs.writeFileSync(path.join(bin, navn), '#!/bin/sh\n' + indhold, { mode: 0o755 });
    skriv('id', '[ "$1" = "-u" ] && echo 0 || /usr/bin/id "$@"\n');
    skriv('dpkg-query', `cat "${d}/dpkg-state"\n`);
    skriv('apt-get', `echo "[apt-get] $*"\n[ "$1" = full-upgrade ] && cp "${d}/dpkg-ny" "${d}/dpkg-state"\nexit 0\n`);
    skriv('systemctl', 'echo "[systemctl] $*"\n');
    skriv('docker', [
        'case "$1 $2" in',
        '  "version --format") echo 27.4.0 ;;',
        `  "image inspect") f="${d}/img-$(echo "$5" | tr ':/' '__')"; [ -f "$f" ] && cat "$f" || exit 1 ;;`,
        `  "compose build") echo 'sha256:bbbbbbbbbbbb0000|PATH=/x NODE_VERSION=26.13.0' > "${d}/img-node_26-alpine" ;;`,
        '  *) exit 0 ;;',
        'esac', ''
    ].join('\n'));
}

function koer(deployFejler) {
    const d = tmp(), bin = path.join(d, 'bin'), app = path.join(d, 'app');
    fs.mkdirSync(bin); fs.mkdirSync(app);
    falske(bin, d);
    fs.copyFileSync(path.join(ROD, 'opdater-server.sh'), path.join(app, 'opdater-server.sh'));
    fs.chmodSync(path.join(app, 'opdater-server.sh'), 0o755);
    fs.writeFileSync(path.join(app, 'deploy.sh'), deployFejler ? 'echo "[deploy] fejl"; exit 1\n' : 'echo "[deploy] ok"\n');
    fs.writeFileSync(path.join(d, 'dpkg-state'), 'docker-ce 5:27.3.1\nopenssl 3.0.13-3.4\nvim 2:9.1\nzz-gammel 1.0\n');
    fs.writeFileSync(path.join(d, 'dpkg-ny'), 'docker-ce 5:27.4.0\nlinux-image-90 6.8.0-90\nopenssl 3.0.13-3.5\nvim 2:9.1\n');
    fs.writeFileSync(path.join(d, 'img-node_26-alpine'), 'sha256:aaaaaaaaaaaa1111|PATH=/x NODE_VERSION=26.12.0\n');
    fs.writeFileSync(path.join(d, 'img-nginx_alpine'), 'sha256:cccccccccccc2222|NGINX_VERSION=1.27.3\n');
    const r = spawnSync('bash', [path.join(app, 'opdater-server.sh'), '-j'], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`,
            OPDATER_LOG: path.join(d, 'log'), OPDATER_SENESTE: path.join(d, 'seneste.txt') }
    });
    return { d, app, r, ud: r.stdout + r.stderr };
}

test('opdater-server.sh: opsummering på skærmen, i den gemte fil og i deploy-info til super-admin', { skip: !harBash && 'kræver bash' }, () => {
    const { d, app, r, ud } = koer(false);
    assert.equal(r.status, 0, ud);
    assert.match(ud, /OPSUMMERING — opdatering af serveren/);
    assert.match(ud, /Resultat: {4}OK — alt gik godt/);
    assert.match(ud, /node:26-alpine {5}26\.12\.0 → 26\.13\.0/);
    assert.match(ud, /nginx:alpine {7}1\.27\.3 \(uændret\)/);
    assert.match(ud, /python:3\.12-slim {3}findes ikke på serveren/);
    assert.match(ud, /Linux-pakker: 2 opdateret, 1 nye, 1 fjernet/);
    assert.match(ud, /docker-ce +5:27\.3\.1 → 5:27\.4\.0/);
    assert.match(ud, /\+ linux-image-90 +6\.8\.0-90/);
    assert.match(ud, /- zz-gammel +1\.0/);
    assert.doesNotMatch(ud, /vim/, 'uændrede pakker står ikke med');

    const seneste = fs.readFileSync(path.join(d, 'seneste.txt'), 'utf8');
    assert.match(seneste, /Alle ændrede pakker/);
    assert.equal(fs.readFileSync(path.join(app, 'deploy-info', 'serveropdatering.txt'), 'utf8'), seneste);
    const v = serveropdatering(path.join(app, 'deploy-info', 'serveropdatering.json'));
    assert.equal(v.ok, true);
    assert.equal(v.opdateret, 2);
    assert.equal(v.nye, 1);
    assert.equal(v.fjernet, 1);
    assert.ok(['nej', 'noedvendig'].includes(v.genstart));
    assert.ok(v.start && v.slut);
    assert.equal(fs.readdirSync(path.join(app, 'deploy-info')).filter(f => f.endsWith('.ny')).length, 0);

    // -s viser den gemte opsummering igen
    const s = spawnSync('bash', [path.join(app, 'opdater-server.sh'), '-s'], {
        encoding: 'utf8', env: { ...process.env, OPDATER_SENESTE: path.join(d, 'seneste.txt') }
    });
    assert.equal(s.stdout, seneste);
});

test('opdater-server.sh: et trin fejler → opsummeringen kommer alligevel, med trinnet og fejlkoden', { skip: !harBash && 'kræver bash' }, () => {
    const { app, r, ud } = koer(true);
    assert.equal(r.status, 1, ud);
    assert.match(ud, /Resultat: {4}!!! STOPPET under "Starter appen \(\.\/deploy\.sh\)" \(fejlkode 1\)/);
    assert.match(ud, /Linux-pakker: 2 opdateret/, 'det, der nåede at blive opdateret, står med');
    const v = serveropdatering(path.join(app, 'deploy-info', 'serveropdatering.json'));
    assert.equal(v.ok, false);
    assert.equal(v.fase, 'Starter appen (./deploy.sh)');
    assert.equal(v.fejlkode, 1);
});

// ---------- super-admin ----------

function superAdmin() {
    const kode = laes('frontend/super-admin-script.js');
    const fra = kode.indexOf('// Seneste serveropdatering: ./opdater-server.sh');
    const til = kode.indexOf('async function kopierDiskforbrug');
    assert.ok(fra > 0 && til > fra);
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(kode.slice(fra, til), sandbox);
    return sandbox;
}

test('super-admin: mærker for fejl, manglende genstart og over 60 dage — ellers ingen', () => {
    const { serveropdateringMaerker } = superAdmin();
    const nu = Date.parse('2026-12-04T15:00:00Z');
    const tekster = (o) => Array.from(serveropdateringMaerker(o, nu), m => m.tekst);
    assert.deepEqual(tekster({ ok: true, genstart: 'udfoert', start: '2026-12-04T14:00:00Z' }), []);
    assert.deepEqual(tekster({ ok: true, genstart: 'nej', start: '2026-10-01T14:00:00Z' }), ['Over 60 dage siden']);
    assert.deepEqual(tekster({ ok: false, genstart: 'udskudt', start: '2026-12-04T14:00:00Z' }), ['Stoppede med en fejl', 'Genstart mangler']);
    assert.deepEqual(tekster({ ok: true, genstart: 'noedvendig', start: null }), ['Genstart mangler']);
});

test('super-admin: afsnittet findes, teksten vises som ren tekst, og versionerne er bumpet', () => {
    const html = laes('frontend/super-admin.html');
    assert.match(html, /id="helbredOpdatering"/);
    assert.match(html, /id="helbredOpdateringResume"/);
    assert.ok(Number(html.match(/super-admin-script\.js\?v=(\d+)/)[1]) >= 56);
    assert.ok(Number(html.match(/super-admin-styles\.css\?v=(\d+)/)[1]) >= 24);
    const js = laes('frontend/super-admin-script.js');
    assert.match(js, /renderHelbredOpdatering\(d\.lokal && d\.lokal\.serveropdatering\)/);
    assert.match(js, /querySelector\('\.sh-opdatering-tekst'\)\.textContent = o\.tekst/);
});
