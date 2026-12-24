/**
 * Klubbernes sider holdes ude af Google med X-Robots-Tag; kun /live må findes.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const laes = (f) => fs.readFileSync(path.join(__dirname, '..', '..', '..', f), 'utf8');
const nginx = laes('nginx.conf');

/** Slår op i nginx' map som nginx selv gør: første regex, der passer. */
function robots(server, uri) {
    const blok = nginx.match(/map "\$server_name:\$request_uri" \$soegemaskiner \{([\s\S]*?)\n\}/)[1];
    for (const [, regex, vaerdi] of blok.matchAll(/^\s*"~([^"]+)"\s+"([^"]*)";/gm)) {
        if (new RegExp(regex).test(`${server}:${uri}`)) return vaerdi;
    }
    return '';
}

test('klubbernes sider og super-admin er skjult, undtagen /live', () => {
    for (const uri of ['/', '/landing.html', '/club-login.html', '/admin.html', '/hold/', '/livestream', '/live-styles.css', '/x?a=/live']) {
        assert.equal(robots('_', uri), 'noindex', uri);
    }
    assert.equal(robots('admin.badmintonapp.dk', '/super-admin.html'), 'noindex');
    for (const uri of ['/live', '/live?fbclid=1', '/live.html']) assert.equal(robots('_', uri), '', uri);
});

test('salgssiden, statistik og fodbold er ikke skjult', () => {
    for (const s of ['badmintonapp.dk', 'statistik.badmintonapp.dk', 'footballapp.dk']) assert.equal(robots(s, '/'), '', s);
});

test('headeren sendes, og robots.txt lader Google hente siderne', () => {
    assert.match(laes('nginx-security-headers.conf'), /^add_header X-Robots-Tag \$soegemaskiner always;$/m);
    assert.doesNotMatch(laes('frontend/robots.txt'), /^Disallow/m);
});

test('en ukendt adresse hos en klub svarer 404', () => {
    const app = nginx.split(/^server \{/m).find(b => b.includes('server_name _;'));
    assert.doesNotMatch(app, /try_files [^;]*\/index\.html;/);
    // Startsiden vises også på fx /a/b, så linket videre skal være fra roden
    assert.match(laes('frontend/index.html'), /url=\/landing\.html/);
});
