/**
 * De 5 MB store importkald læses først efter login: et pakket kald på 5 kB uden
 * login kunne før optage hele backenden i 0,3 s (for alle klubber).
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const laes = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

test('server.js læser ikke kroppen for de store ruter', () => {
    const s = laes('server.js');
    assert.doesNotMatch(s, /limit: '5mb'/);
    assert.match(s, /STOR_JSON\.test\(req\.path\) \? next\(\) : almJson\(req, res, next\)/);
    // Express skelner ikke mellem store/små bogstaver og en skråstreg til sidst — det gør reglen heller ikke
    const re = eval(s.match(/const STOR_JSON = (\/.+\/i?);/)[1]);   // eslint-disable-line no-eval
    for (const sti of ['/api/tournaments/import', '/API/Tournaments/import/', '/api/tournaments/12/matches/bulk']) assert.ok(re.test(sti), sti);
});

test('rutens rækkefølge: login, side-rettighed, så den store krop', () => {
    const lag = require('../../routes/tournaments').stack
        .filter((l) => l.route && l.route.methods.post && ['/import', '/:id/matches/bulk'].includes(l.route.path));
    assert.equal(lag.length, 2);
    for (const l of lag) {
        const navne = l.route.stack.map((x) => x.name);
        const krop = navne.indexOf('jsonParser');
        assert.equal(navne[0], 'authMiddleware', l.route.path);
        assert.ok(krop >= 2, `${l.route.path}: ${navne.join(' → ')}`);
    }
});

test('kamphistorikken pr. bane kræver login (navnene er også børns)', () => {
    const ruter = require('../../routes/matchHistory').stack.filter((l) => l.route && l.route.methods.get);
    for (const l of ruter) assert.equal(l.route.stack[0].name, 'authMiddleware', l.route.path);
});

test('statistiktjenesten får aldrig JWT_SECRET', () => {
    const rod = (f) => fs.readFileSync(path.join(__dirname, '..', '..', '..', f), 'utf8');
    const compose = rod('docker-compose.yml');
    const stats = compose.slice(compose.indexOf('\n  stats-backend:'), compose.indexOf('\n  planner-solver:'));
    assert.doesNotMatch(stats, /\$\{JWT_SECRET/);
    assert.equal((compose.match(/STATS_INTERN_NOEGLE: \$\{STATS_INTERN_NOEGLE:\?/g) || []).length, 2, 'samme nøgle til begge');
    assert.match(rod('stats/backend/server.js'), /process\.env\.STATS_INTERN_NOEGLE/);
    assert.match(laes('routes/superPlaceringer.js'), /process\.env\.STATS_INTERN_NOEGLE/);
});
