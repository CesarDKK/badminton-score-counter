/**
 * Tablettens kampslut-skærm (hele skærmen som TV-tavlen): holdkamp, turnering
 * og — fra 2026-12-01 — også en almindelig kamp. Planner-banen beholder
 * dialogen (resultatet står til næste runde og kan rettes).
 *
 * Almindelig kamp: "Ny kamp" er et tryk (intet holdes inde), ingen nedtælling
 * til automatisk rydning (serveren rydder ikke en almindelig kamp), ingen kø,
 * og "Fortryd sidste point" har ingen tidsgrænse som før.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kilde = fs.readFileSync(path.join(__dirname, '../../../frontend/court-script-v3.js'), 'utf8').replace(/\r/g, '');
const udsnit = (fra, til) => {
    const a = kilde.indexOf(fra);
    assert.ok(a >= 0, fra);
    return kilde.slice(a, kilde.indexOf(til, a + fra.length));
};

test('kampslut-skærmen bruges også ved en almindelig kamp, ikke på planner-banen', () => {
    const fn = udsnit('function showMatchWonMessage(', '\n}\n');
    assert.match(fn, /if \(\(isReportedMatch \|\| !gameState\.planner\) && visKampSlutSkaerm\(\{/);
    assert.match(fn, /fri: !isReportedMatch,/);
    assert.match(fn, /_kampSlutRapporteret = isReportedMatch;/);
});

test('almindelig kamp: "Ny kamp" som tryk, ingen kø og ingen automatisk rydning', () => {
    const handling = udsnit('function kampSlutHandlingHtml(', '\n}\n');
    assert.match(handling, /const n = fri \? null : _kampSlutNaeste;/);
    const fri = handling.slice(handling.indexOf('if (fri) {'), handling.indexOf('if (n) {'));
    assert.match(fri, /data-ks="ny">Ny kamp<\/button>/);
    assert.doesNotMatch(fri, /data-ks-auto|holdKnapHtml/);

    const bind = udsnit('function bindKampSlutHandling(', '\n}\n');
    assert.match(bind, /querySelector\('\.ks-holdknap:not\(\[data-ks\]\)'\)/, 'hold-knappen er kun "Ryd banen"/"Start næste kamp"');
    // QR-telefonen spørger først (nr. 69); den faste tablet rydder direkte
    assert.match(bind, /if \(isMatchSessionToken\(\)\) bekraeftNyKampQr\(false\); else performClearCourtNow\(\);/);

    const vis = udsnit('function visKampSlutSkaerm(', '\nfunction bindKampSlutHandling(');
    assert.match(vis, /if \(!d\.fri && Date\.now\(\) - _kampSlutNaesteHentet > 5000\) hentKampSlutNaeste\(el\);/);
    // Linjen skrives efter, hvad der er sket (tablet-lager.test.js), ikke på forhånd
    assert.doesNotMatch(vis, /Resultatet er gemt/);
    assert.match(udsnit('function opdaterKampSlutGemt(', '\n}\n'), /Resultatet er gemt i kamphistorikken/);
});

test('fortryd: 7 sek. efter en indmeldt kamp, uden tidsgrænse ved en almindelig kamp', () => {
    const fn = udsnit('function kampSlutKanFortryde(', '\n}\n');
    assert.match(fn, /&& \(fri \|\| \(!!slut && Date\.now\(\) - slut < FORTRYD_KAMPSLUT_MS\)\)/);
    assert.match(udsnit('function visKampSlutSkaerm(', '\nfunction bindKampSlutHandling('), /if \(f && !d\.fri\) \{/);
});
