/**
 * Alle containere skal stoppe hurtigt, når Docker beder dem om det.
 *
 * Programmet i en container er proces 1, og proces 1 dør IKKE af SIGTERM af sig
 * selv. Uden sin egen håndtering venter Docker 10 s og slår så containeren ihjel
 * (exit 137), hver gang den skiftes ud ved et deploy — og i den tid svarer den
 * ikke. Testen her fanger en ny eller ændret container, der har glemt det.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8').replace(/\r/g, '');
const compose = laes('docker-compose.yml');

// Den kørende proces i hver container, der bliver ved med at køre
const PROCESSER = [
    { service: 'backend', fil: 'backend/server.js', moenster: /process\.on\('SIGTERM'/ },
    { service: 'football-backend', fil: 'football-app/backend/server.js', moenster: /process\.on\('SIGTERM'/ },
    { service: 'stats-backend', fil: 'stats/backend/server.js', moenster: /process\.on\('SIGTERM'/ },
    { service: 'planner-solver', fil: 'planner/solver/solver.py', moenster: /signal\.signal\(signal\.SIGTERM/ },
    { service: 'office-visning', fil: 'office/server.py', moenster: /signal\.signal\(signal\.SIGTERM/ },
    { service: 'video-visning', fil: 'video/server.py', moenster: /signal\.signal\(signal\.SIGTERM/ },
    { service: 'backup', fil: 'scripts/backup-loop.sh', moenster: /^trap \S+ TERM/m },
];

for (const { service, fil, moenster } of PROCESSER) {
    test(`${service} lukker selv ned på SIGTERM (${fil})`, () => {
        assert.match(laes(fil), moenster);
    });
}

test('alle tjenester i docker-compose.yml er gennemgået her', () => {
    const services = [...compose.split(/^services:/m)[1].split(/^networks:/m)[0].matchAll(/^ {2}([a-z][a-z0-9-]*):\s*$/gm)].map(m => m[1]);
    // Ikke node/python/bash: mysql har sin egen nedlukning (med stop_grace_period),
    // nginx stopper selv, og football-db-init og klargoer kører kun én gang og afslutter.
    const andre = ['mysql', 'frontend', 'football-frontend', 'football-db-init', 'klargoer'];
    const kendte = new Set([...PROCESSER.map(p => p.service), ...andre]);
    const nye = services.filter(s => !kendte.has(s));
    assert.deepStrictEqual(nye, [], `ny tjeneste — sørg for, at den stopper på SIGTERM, og tilføj den her: ${nye.join(', ')}`);
});

test('Dockerfilerne starter processen direkte (exec-form), ikke via sh eller npm', () => {
    // "CMD node server.js" (uden []) eller "npm start" lægger en skal/npm som
    // proces 1 foran, og så når SIGTERM aldrig frem til programmet.
    for (const f of ['Dockerfile.backend', 'Dockerfile.stats', 'Dockerfile.solver', 'Dockerfile.office', 'football-app/Dockerfile.backend']) {
        const cmd = laes(f).split('\n').filter(l => /^(CMD|ENTRYPOINT)\b/.test(l));
        assert.ok(cmd.length > 0, `${f}: ingen CMD`);
        for (const l of cmd) {
            assert.match(l, /^(CMD|ENTRYPOINT) \[/, `${f}: brug exec-form: ${l}`);
            assert.doesNotMatch(l, /"npm"|"sh"|"bash"/, `${f}: start programmet direkte: ${l}`);
        }
    }
    assert.match(compose, /entrypoint: \["bash", "\/backup-loop\.sh"\]/, 'backup: bash skal køre scriptet direkte');
});

test('frontend lukker med SIGTERM, og MySQL får tid til at lukke rent', () => {
    const blok = (navn) => compose.split(/\n(?= {2}[a-z][a-z0-9-]*:\s*\n)/).find(b => b.startsWith(`  ${navn}:`)) || '';
    assert.match(blok('frontend'), /stop_signal: SIGTERM/);
    assert.match(blok('mysql'), /stop_grace_period: \d+s/);
});
