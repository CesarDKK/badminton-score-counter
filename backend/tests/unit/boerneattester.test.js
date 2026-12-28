// Overblik over børneattester (config/boerneattester.js): status, frister og hvem der er omfattet
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { status, holdkampHoldUnder15, plusAar } = require('../../config/boerneattester');

test('status: mangler, skal fornyes, fornyes snart (30 dage før) og indhentet', () => {
    const s = (indhentet, idag, aar = 3, skal = true) => status({ skal, indhentet }, aar, idag);
    assert.equal(s(null, '2026-12-28'), 'mangler');
    assert.equal(s('2024-03-10', '2027-02-07'), 'ok');
    assert.equal(s('2024-03-10', '2027-02-08'), 'snart');
    assert.equal(s('2024-03-10', '2027-03-09'), 'snart');
    assert.equal(s('2024-03-10', '2027-03-10'), 'forny');
    assert.equal(s('2006-01-01', '2026-12-28', 0), 'ok', 'uden påmindelse om fornyelse');
    assert.equal(s(null, '2026-12-28', 0), 'mangler');
    assert.equal(s(null, '2026-12-28', 3, false), 'ikke');
    assert.equal(plusAar('2024-02-29', 3), '2027-02-28');
});

test('holdkamphold til og med U17 har børn under 15 år', () => {
    for (const h of ['U9 Testby 1', 'Testby U13 2', 'U15', 'u 11 B', 'U17 A']) assert.equal(holdkampHoldUnder15(h), true, h);
    for (const h of ['U19 1', 'Testby 1', 'Senior U-hold', 'Serie 1', '', null, 'DU13']) assert.equal(holdkampHoldUnder15(h), false, String(h));
});

test('der gemmes kun datoen: ingen felter til svar, note, fil, CPR eller hvem der skrev det', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../../migrations/091_boerneattester.sql'), 'utf8').replace(/--.*/g, '');
    const kolonner = [...sql.split('CREATE TABLE')[1].matchAll(/^ {4}([a-z_]+) (?:INT|VARCHAR|BOOLEAN|DATE)/gm)].map(m => m[1]);
    assert.deepEqual(kolonner, ['id', 'bruger_id', 'navn', 'rolle', 'skal', 'indhentet', 'sidst_aktiv']);
});
