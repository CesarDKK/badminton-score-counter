/**
 * deploy.sh advarer, når der spilles kampe i klubberne (scripts/aktive-kampe.sh),
 * og spørger, om man vil fortsætte — FØR noget er bygget eller genstartet.
 * Standard er nej (Enter, eller ingen terminal). -j fortsætter uden at spørge.
 *
 * deploy.sh køres for alvor i en tom mappe med falske `docker` og `git` på PATH.
 * Den falske docker svarer på "exec" (MySQL-forespørgslen) med indholdet af
 * kampe-svar og den exit-kode, der står i kampe-kode.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');

function koerDeploy({ kampe = '', kode = 0, args = [], input = '' } = {}) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-kampe-'));
    fs.copyFileSync(path.join(ROD, 'deploy.sh'), path.join(d, 'deploy.sh'));
    fs.mkdirSync(path.join(d, 'scripts'));
    fs.copyFileSync(path.join(ROD, 'scripts', 'aktive-kampe.sh'), path.join(d, 'scripts', 'aktive-kampe.sh'));
    fs.writeFileSync(path.join(d, 'scripts', 'ensure-env.sh'), `echo ensure-env >> "${d}/kald"\n`);
    fs.writeFileSync(path.join(d, 'scripts', 'diskforbrug.sh'), 'exit 0\n');
    fs.writeFileSync(path.join(d, 'kampe-svar'), kampe);
    const bin = path.join(d, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh
case "$1" in
  exec)
    if [ "$2" = "-i" ]; then cat >/dev/null; cat "${d}/kampe-svar"; exit ${kode}; fi
    exit 0 ;;
  inspect) echo "id1 2026-12-09T10:00:00Z" ;;
  compose) echo "docker compose $*" >> "${d}/kald" ;;
  *) exit 0 ;;
esac
`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ncase "$*" in *rev-parse*) echo 0123456789ab ;; esac\n', { mode: 0o755 });
    const r = spawnSync('sh', [path.join(d, 'deploy.sh'), ...args], {
        cwd: d, encoding: 'utf8', input, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }
    });
    const kald = fs.existsSync(path.join(d, 'kald')) ? fs.readFileSync(path.join(d, 'kald'), 'utf8') : '';
    return { status: r.status, ud: r.stdout + r.stderr, kald };
}

const KAMPE = 'Lyngby Badminton (lyngby): bane 1, 3\nGentofte BK (gentofte): bane 2\n';

test('ingen kampe i gang: deployet kører uden at spørge', () => {
    const r = koerDeploy();
    assert.equal(r.status, 0, r.ud);
    assert.match(r.ud, /Ingen kampe i gang\./);
    assert.doesNotMatch(r.ud, /fortsætte alligevel/);
    assert.match(r.kald, /compose up -d --build/);
});

test('kampe i gang: klubber og baner vises, og "n" stopper, før noget er ændret', () => {
    const r = koerDeploy({ kampe: KAMPE, input: 'n\n' });
    assert.equal(r.status, 1, r.ud);
    assert.match(r.ud, /ADVARSEL: der spilles kampe lige nu/);
    assert.match(r.ud, /!!! {3}Lyngby Badminton \(lyngby\): bane 1, 3/);
    assert.match(r.ud, /!!! {3}Gentofte BK \(gentofte\): bane 2/);
    assert.match(r.ud, /Vil du fortsætte alligevel\? \[j\/N\]/);
    assert.match(r.ud, /Deploy stoppet — intet er ændret/);
    assert.equal(r.kald, '', 'hverken .env, build eller up er rørt');
    assert.ok(!r.ud.includes('Deploy færdig'));
});

test('kampe i gang: Enter eller ingen terminal (intet svar) er et nej', () => {
    for (const input of ['\n', '']) {
        const r = koerDeploy({ kampe: KAMPE, input });
        assert.equal(r.status, 1, JSON.stringify(input));
        assert.equal(r.kald, '');
    }
});

test('kampe i gang: "j" fortsætter', () => {
    for (const input of ['j\n', 'ja\n', 'J\n']) {
        const r = koerDeploy({ kampe: KAMPE, input });
        assert.equal(r.status, 0, r.ud);
        assert.match(r.ud, /Fortsætter\./);
        assert.match(r.kald, /compose up -d --build/);
        assert.match(r.ud, /Deploy færdig/);
    }
});

test('kampe i gang med -j: advarslen vises, men der spørges ikke', () => {
    const r = koerDeploy({ kampe: KAMPE, args: ['-j'] });
    assert.equal(r.status, 0, r.ud);
    assert.match(r.ud, /ADVARSEL/);
    assert.match(r.ud, /Fortsætter alligevel \(-j\)/);
    assert.doesNotMatch(r.ud, /\[j\/N\]/);
    assert.match(r.kald, /compose up -d --build/);
});

test('kan ikke tjekke (MySQL kører ikke): fortsætter med en besked', () => {
    const r = koerDeploy({ kode: 1 });
    assert.equal(r.status, 0, r.ud);
    assert.match(r.ud, /Kunne ikke tjekke for kampe i gang/);
    assert.match(r.kald, /compose up -d --build/);
});

test('ukendt valg stopper med det samme', () => {
    const r = koerDeploy({ args: ['--hurtigt'] });
    assert.equal(r.status, 1);
    assert.match(r.ud, /Ukendt valg: --hurtigt/);
    assert.equal(r.kald, '');
});

test('aktive-kampe.sh: koden bliver i MySQL-containeren, kun gyldige db-navne, demoen tælles ikke', () => {
    const s = laes('scripts/aktive-kampe.sh');
    assert.match(s, /docker exec -i "\$MYSQL_CONTAINER" sh -s/);
    assert.match(s, /export MYSQL_PWD="\$MYSQL_ROOT_PASSWORD"/);
    assert.match(s, /<<'INDE'/, 'heredoc i citationstegn: intet udfoldes på værten');
    assert.doesNotMatch(s, /-p\$|--password/);
    assert.match(s, /case "\$db" in ''\|\*\[!A-Za-z0-9_\]\*\) continue/);
    assert.match(s, /FROM badminton_master\.clubs WHERE is_active = 1/);
    assert.match(s, /g\.updated_at > NOW\(\) - INTERVAL 60 MINUTE/);
    assert.match(s, /g\.match_completed = 0/);
});

test('opdater-server.sh spørger om kampe, før noget ændres, og kalder deploy.sh med -j', () => {
    const s = laes('opdater-server.sh');
    const kampe = s.indexOf('scripts/aktive-kampe.sh');
    assert.ok(kampe > s.indexOf('Har du taget et snapshot'));
    assert.ok(kampe < s.indexOf('trin "Opdaterer Linux og pakkerne"'));
    assert.match(s, /^sh \.\/deploy\.sh -j/m);
});
