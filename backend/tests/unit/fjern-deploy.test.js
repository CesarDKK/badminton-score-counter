/**
 * scripts/fjern-deploy.py — deploy fra telefonen (docs/fjern-deploy.md).
 *
 * Køres for alvor mod et opdigtet GitHub (en lille http-server) og et rigtigt
 * git-repo med falske deploy.sh, tilbage.sh og tjek-tjenester.sh.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROD = path.join(__dirname, '..', '..', '..');
const git = (d, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: d, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
};

function opsaet({ migration = 'ALTER TABLE x ADD COLUMN a INT DEFAULT NULL;', deploy = 'exit 0', tilbage, tjek = 'exit 0' } = {}) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fjern-'));
    const kilde = path.join(d, 'github'), rod = path.join(d, 'server'), tilstand = path.join(d, 'tilstand');
    for (const m of ['scripts', 'backend/migrations']) fs.mkdirSync(path.join(kilde, m), { recursive: true });
    fs.mkdirSync(tilstand);
    const f = (n, t) => fs.writeFileSync(path.join(kilde, n), t);
    f('.gitignore', 'deploy-info/\nserver-noegle/\n');
    f('deploy.sh', `echo "deploy $*" >> deploy-info/kald\n${deploy}\n`);
    f('tilbage.sh', tilbage || 'echo "tilbage $*" >> deploy-info/kald\nF=$(cat deploy-info/forrige.txt)\nprintf \'{"sha":"%s"}\' "$F" > deploy-info/version.json\n');
    f('scripts/tjek-tjenester.sh', tjek);
    f('scripts/aktive-kampe.sh', 'echo "Hemmelig Klub (hk): bane 1, 2"');
    git(kilde, 'init', '-q', '-b', 'main'); git(kilde, 'add', '.'); git(kilde, 'commit', '-qm', '1');
    const gammel = git(kilde, 'rev-parse', 'HEAD');
    git(d, 'clone', '-q', kilde, rod);
    f('backend/migrations/001_ny.sql', migration);
    git(kilde, 'add', '.'); git(kilde, 'commit', '-qm', '2');
    const ny = git(kilde, 'rev-parse', 'HEAD');
    const info = path.join(rod, 'deploy-info');
    fs.mkdirSync(info);
    fs.mkdirSync(path.join(rod, 'server-noegle'));
    fs.writeFileSync(path.join(rod, 'server-noegle/noegle'), 'hemmelig\n');
    return {
        gammel, ny, rod, tilstand,
        admin: (felt = 'tilstand') => JSON.parse(fs.readFileSync(path.join(info, 'fjern-deploy.json'), 'utf8'))[felt],
        saet: (nu, forrige) => {
            fs.writeFileSync(path.join(info, 'version.json'), JSON.stringify({ sha: nu.slice(0, 12) }));
            fs.writeFileSync(path.join(info, 'forrige.txt'), `${forrige.slice(0, 12)}\n`);
        },
        kald: () => { try { return fs.readFileSync(path.join(info, 'kald'), 'utf8'); } catch { return ''; } },
        // Lægger én ordre og kører tjenesten én gang. Svar: de meldinger, GitHub fik
        ordre: async (o) => {
            const d1 = { id: 1, task: 'server-deploy', sha: ny, payload: {}, creator: { login: 'github-actions[bot]' },
                created_at: new Date().toISOString().replace(/\.\d+Z/, 'Z'), ...o };
            const meldt = [];
            const srv = http.createServer((req, res) => {
                res.setHeader('github-authentication-token-expiration', '2027-12-29 13:20:00 UTC');
                let b = ''; req.on('data', x => { b += x; }); req.on('end', () => {
                    assert.equal(req.headers.authorization, 'Bearer hemmelig');
                    if (o.afvis === req.method) { res.statusCode = o.kode; return res.end('{}'); }
                    if (req.method === 'POST') { meldt.push({ url: req.url, ...JSON.parse(b) }); return res.end('{}'); }
                    res.end(JSON.stringify(req.url.includes('/statuses') ? (o.status || []) : [d1]));
                });
            });
            await new Promise(r => srv.listen(0, '127.0.0.1', r));
            const p = spawn('python3', [path.join(ROD, 'scripts/fjern-deploy.py'), '--en-gang'], { env: {
                ...process.env, no_proxy: '*', FJERN_API: `http://127.0.0.1:${srv.address().port}`,
                FJERN_ROD: rod, FJERN_TILSTAND: tilstand } });
            let ud = ''; p.stdout.on('data', x => { ud += x; }); p.stderr.on('data', x => { ud += x; });
            await new Promise(r => p.on('close', r));
            srv.close();
            for (const m of meldt) {
                assert.ok(m.description.length <= 140);
                assert.doesNotMatch(m.description, /Hemmelig Klub/, 'repoet er offentligt: ingen klubnavne');
            }
            return { meldt, sidst: meldt.at(-1), ud };
        }
    };
}

test('deploy: henter main, kører deploy.sh uden -j og melder færdig', async () => {
    const s = opsaet();
    const r = await s.ordre({});
    assert.equal(r.sidst.state, 'success', r.ud);
    assert.match(r.sidst.description, new RegExp(`${s.ny.slice(0, 12)} kører`));
    assert.equal(s.kald(), 'deploy \n');
    assert.equal(git(s.rod, 'rev-parse', 'HEAD'), s.ny);
    // Den samme ordre køres aldrig to gange
    assert.deepEqual((await s.ordre({})).meldt, []);
    assert.equal(s.kald(), 'deploy \n');
});

test('kampe i gang: stopper, og med "fortsæt" gives -k', async () => {
    const s = opsaet({ deploy: '[ "$1" = "-k" ] && exit 0\necho "!!! ADVARSEL: der spilles kampe lige nu:"\necho "!!!   Hemmelig Klub (hk): bane 1"\necho "Deploy stoppet — intet er ændret."\nexit 1' });
    const r = await s.ordre({});
    assert.equal(r.sidst.state, 'failure');
    assert.match(r.sidst.description, /kampe i 1 klub\. Intet er ændret/);
    assert.equal((await s.ordre({ id: 2, payload: { fortsaet: true } })).sidst.state, 'success');
});

test('falske, gamle, opgivne og ukendte ordrer røres ikke', async () => {
    const s = opsaet();
    for (const o of [{ creator: { login: 'nogen' } }, { created_at: '2026-01-01T00:00:00Z' }, { status: [{ state: 'error' }] }, { task: 'deploy' }]) {
        assert.deepEqual((await s.ordre(o)).meldt, [], JSON.stringify(o));
    }
    assert.equal(s.kald(), '');
});

test('en commit, der ikke er på main, deployes ikke', async () => {
    const s = opsaet();
    assert.equal((await s.ordre({ sha: 'a'.repeat(40) })).sidst.state, 'failure');
    assert.equal(s.kald(), '');
});

test('svarer en tjeneste ikke, står den i svaret', async () => {
    const s = opsaet({ deploy: 'echo "  FEJL  Statistik-tjenesten svarer ikke"; exit 1' });
    assert.match((await s.ordre({})).sidst.description, /svarer ikke: Statistik-tjenesten/);
});

test('tilbage: skifter én gang, og et ekstra tryk skifter ikke frem igen', async () => {
    const s = opsaet();
    git(s.rod, 'pull', '-q'); s.saet(s.ny, s.gammel);
    assert.equal((await s.ordre({ task: 'server-tilbage' })).sidst.state, 'success');
    s.saet(s.gammel, s.ny); // som den rigtige tilbage.sh efterlader det
    const igen = await s.ordre({ id: 2, task: 'server-tilbage' });
    assert.match(igen.sidst.description, /kører allerede den forrige/);
    assert.equal(s.kald(), 'tilbage -j\n');
});

test('tilbage: er noget fjernet i databasen, stoppes der, medmindre "fortsæt" er valgt', async () => {
    for (const migration of ['ALTER TABLE x DROP COLUMN a;', 'ALTER TABLE x ADD COLUMN b INT NOT NULL;']) {
        const s = opsaet({ migration });
        git(s.rod, 'pull', '-q'); s.saet(s.ny, s.gammel);
        assert.match((await s.ordre({ task: 'server-tilbage' })).sidst.description, /Stoppet/, migration);
        assert.equal(s.kald(), '');
        assert.equal((await s.ordre({ id: 2, task: 'server-tilbage', payload: { fortsaet: true } })).sidst.state, 'success');
    }
});

test('tjek: melder version og antal, og en afbrudt ordre får et svar', async () => {
    const s = opsaet(); s.saet(s.ny, s.gammel);
    fs.writeFileSync(path.join(s.tilstand, 'i-gang'), '7');
    const r = await s.ordre({ task: 'server-tjek' });
    assert.match(r.meldt[0].url, /deployments\/7\/statuses/);
    assert.match(r.meldt[0].description, /afbrudt/);
    assert.match(r.sidst.description, /Alt svarer\. Version \w{12}\. Kampe i gang i 1 klub\./);
    assert.equal(s.kald(), '');
});

test('super-admin får at vide, om nøglen mangler, afvises eller virker', async () => {
    const s = opsaet();
    const ingen = { task: 'andet' };
    await s.ordre(ingen); assert.equal(s.admin(), 'ok'); assert.equal(s.admin('udloeber'), '2027-12-29 13:20:00 UTC');
    await s.ordre({ ...ingen, afvis: 'GET', kode: 401 }); assert.equal(s.admin(), 'afvist');
    await s.ordre({ ...ingen, afvis: 'GET', kode: 502 }); assert.equal(s.admin(), 'net');
    // Må nøglen læse, men ikke svare, står den som afvist, til den skiftes
    await s.ordre({ task: 'server-tjek', afvis: 'POST', kode: 403 });
    await s.ordre(ingen); assert.equal(s.admin(), 'afvist');
    fs.writeFileSync(path.join(s.rod, 'server-noegle/noegle'), '');
    await s.ordre(ingen); assert.equal(s.admin(), 'mangler');
});

test('nøglen fra super-admin: prøves, lægges klar og vises aldrig igen', async () => {
    const fd = require('../../config/fjernDeploy'), sn = require('../../config/serverNoegler');
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'noegle-'));
    process.env.SERVER_NOEGLE_DIR = d; process.env.FJERN_DEPLOY_FIL = path.join(d, 'info.json');
    let kode = 404;
    const srv = http.createServer((req, res) => { req.resume(); res.writeHead(kode, { 'github-authentication-token-expiration': '2027-12-29 13:20:00 UTC' }); res.end('{}'); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    process.env.GITHUB_API_URL = `http://127.0.0.1:${srv.address().port}`;
    assert.deepEqual(await fd.proev('x'), { ok: true, udloeber: '2027-12-29T13:20:00.000Z' });
    for (kode of [401, 403, 500]) assert.equal((await fd.proev('x')).ok, false);
    srv.close();
    assert.equal(fd.udloebTid('2027-12-29 13:20:00 +0100'), '2027-12-29T12:20:00.000Z');

    const N = 'github_pat_' + 'a'.repeat(40), fil = path.join(d, 'noegle');
    assert.equal(sn.forbered('server', { DEPLOY_NOEGLE: ` ${N}\n` }, {}).vaerdier.DEPLOY_NOEGLE, N);
    assert.ok(sn.forbered('server', { DEPLOY_NOEGLE: 'ghp_forkert' }, {}).error);
    sn._saet({ DEPLOY_NOEGLE: { vaerdi: N } });
    fd.synkFraGemt();
    assert.equal(fs.readFileSync(fil, 'utf8'), N + '\n');
    assert.equal(fs.statSync(fil).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(sn.status()).includes(N));
    sn._saet({ DEPLOY_NOEGLE: { vaerdi: '', ulaeselig: true } }); fd.synkFraGemt();
    assert.ok(fs.existsSync(fil), 'kan den gemte ikke læses, beholder serveren sin');
    sn._saet({}); fd.synkFraGemt();
    assert.ok(!fs.existsSync(fil));

    const nu = Date.parse('2027-12-01T12:00:00Z');
    const info = (o) => { fs.writeFileSync(path.join(d, 'info.json'), JSON.stringify(o)); return fd.status('2027-12-29T13:20:00Z', nu); };
    assert.equal(fd.status(null, nu).tilstand, 'ikke-sat-op');
    assert.deepEqual([info({ set: '2027-12-01T11:59:00Z', tilstand: 'ok' })].map(x => [x.tilstand, x.dage, x.snart])[0], ['ok', 28, true]);
    assert.equal(info({ set: '2027-12-01T11:50:00Z', tilstand: 'ok' }).tilstand, 'stille');
    assert.equal(info({ set: '2027-12-01T11:50:00Z', tilstand: 'i-gang' }).tilstand, 'ok');
    // Serverens egen dato går forud. Uden dato fra nogen er udløbet ukendt, ikke "aldrig"
    const ok = { set: '2027-12-01T11:59:00Z', tilstand: 'ok' };
    assert.equal(info({ ...ok, udloeber: '2028-03-01 10:00:00 UTC' }).udloeber, '2028-03-01T10:00:00.000Z');
    assert.deepEqual([info({ ...ok, udloeber: '' })].map(x => [x.udloeber, x.ukendt])[0], [null, false]);
    assert.equal(info({ ...ok, udloeber: null }).udloeber, '2027-12-29T13:20:00.000Z');
    assert.equal(fd.status(null, nu).ukendt, true);
    for (const n of ['SERVER_NOEGLE_DIR', 'FJERN_DEPLOY_FIL', 'GITHUB_API_URL']) delete process.env[n];
});

test('deploy.sh og tilbage.sh: to kan ikke køre samtidig', () => {
    for (const f of ['deploy.sh', 'tilbage.sh']) {
        const t = fs.readFileSync(path.join(ROD, f), 'utf8');
        assert.ok(t.indexOf('flock -n 9') > 0 && t.indexOf('flock -n 9') < t.indexOf('docker compose up'), f);
    }
});
