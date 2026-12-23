/**
 * Hvor man lander efter klub-login (frontend/club-login-script.js): i admin,
 * medmindre man blev sendt til login fra en bestemt side.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const KODE = fs.readFileSync(path.join(__dirname, '../../../frontend/club-login-script.js'), 'utf8');

// Åbner login-siden som allerede logget ind og returnerer, hvor man sendes hen
function landerPaa(search) {
    const location = { search, hash: '', pathname: '/club-login.html', href: '' };
    const window = { location, BadmintonAPI: { isClubAdminSession: () => true } };
    vm.runInNewContext(KODE, { window, URLSearchParams, document: { addEventListener() {} } });
    return location.href;
}
const fra = (sti) => landerPaa('?redirect=' + encodeURIComponent(sti));

test('login uden bestemt side lander i admin', () => {
    assert.equal(landerPaa(''), '/admin.html');
});

test('login via klubbens adresse eller banevalget lander i admin', () => {
    for (const sti of ['/', '/index.html', '/landing.html', '/landing.html?x=1']) {
        assert.equal(fra(sti), '/admin.html', sti);
    }
});

test('login fra en bestemt side fører tilbage til siden', () => {
    for (const sti of ['/court-v3.html?court=2', '/tv-v3.html?court=1', '/settings.html', '/hold/']) {
        assert.equal(fra(sti), sti);
    }
});

test('login sender aldrig til et fremmed site', () => {
    for (const sti of ['//evil.dk', 'https://evil.dk', '/\\evil.dk', 'javascript:alert(1)']) {
        assert.equal(fra(sti), '/admin.html', sti);
    }
});
