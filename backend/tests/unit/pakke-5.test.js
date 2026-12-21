/** Pakke 5: login-vagt, sessioner fra en slettet klub, fejltekster og nye versioner */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lavLoginVagt } = require('../../middleware/loginVagt');
const { fraFoerKlubben } = require('../../middleware/klubAlder');
const { brugerTekst } = require('../../config/brugerTekst');
const { errorHandler } = require('../../middleware/errorHandler');
const { autoKameraBane } = require('../../screens/livestream');
const A = require('../../../frontend/js/auto-opdatering');
const rod = path.join(__dirname, '../../..');
const laes = (f) => fs.readFileSync(path.join(rod, f), 'utf8');

test('login-vagt: spærrer brugeren på tværs af adresser, men ikke dér, hvor brugeren plejer at logge ind', () => {
    const v = lavLoginVagt({ maks: 3, vindueMs: 600000 });
    v.lykkedes('lyngby|Anna', 'hjemme', 0);
    for (let i = 0; i < 3; i++) assert.equal(v.proev('lyngby|anna', `ip${i}`, 1000), 0);
    assert.equal(v.proev('lyngby|ANNA ', 'ip9', 1000), 10);
    assert.equal(v.proev('lyngby|anna', 'hjemme', 1000), 0);
    assert.equal(v.proev('holte|anna', 'ip9', 1000), 0);          // en anden klub
    assert.equal(v.proev('lyngby|anna', 'ip9', 602000), 0);       // vinduet er slut
    v.proev('lyngby|anna', 'ip9', 602000); v.proev('lyngby|anna', 'ip9', 602000);
    assert.ok(v.proev('lyngby|anna', 'ip9', 602000) > 0);
    v.lykkedes('lyngby|anna', 'hjemme', 602001);                  // et rigtigt login nulstiller
    assert.equal(v.proev('lyngby|anna', 'ip9', 602002), 0);
});

test('login-vagt er ens i de to backends', () => {
    assert.equal(laes('backend/middleware/loginVagt.js'), laes('football-app/backend/utils/loginVagt.js'));
});

test('sessioner fra før klubben blev oprettet gælder ikke', () => {
    const req = { klubOprettet: 1000 };
    assert.equal(fraFoerKlubben(req, { clubSubdomain: 'x', iat: 999 }), true);
    assert.equal(fraFoerKlubben(req, { clubSubdomain: 'x' }), true);
    assert.equal(fraFoerKlubben(req, { clubSubdomain: 'x', iat: 1000 }), false);
    assert.equal(fraFoerKlubben(req, { role: 'super_admin', iat: 1 }), false);
    assert.equal(fraFoerKlubben({}, { clubSubdomain: 'x', iat: 1 }), false);   // lokal installation
});

function svar(err) {
    const res = { status(s) { this.s = s; return this; }, json(b) { this.b = b; return this; } };
    const log = console.error; console.error = () => {};
    try { errorHandler(err, {}, res, () => {}); } finally { console.error = log; }
    return [res.s, res.b.error];
}
test('serverfejl sender ikke den tekniske tekst ud, men vores egne beskeder gør', () => {
    const db = Object.assign(new Error("Unknown column 'hemmelig' in 'field list'"), { code: 'ER_BAD_FIELD_ERROR' });
    assert.equal(svar(db)[0], 500);
    assert.doesNotMatch(svar(db)[1], /hemmelig/);
    assert.deepEqual(svar(Object.assign(new Error('Ugyldigt kamp-id'), { status: 400 })), [400, 'Ugyldigt kamp-id']);
    assert.doesNotMatch(svar(Object.assign(new SyntaxError('Unexpected token } in JSON'), { status: 400, type: 'entity.parse.failed' }))[1], /token/);
    assert.equal(brugerTekst(new Error('Linket mangler kamp-id'), 'x'), 'Linket mangler kamp-id');
    assert.equal(brugerTekst(db, 'x'), 'x');
    assert.equal(brugerTekst(new TypeError('fetch failed'), 'x'), 'x');
    assert.equal(brugerTekst(undefined, 'x'), 'x');
});

test('et link, en bruger uden Livestream har set, får ikke et kamera af sig selv', () => {
    const link = { token_type: 'permanent', destination: 'tv/3' };
    assert.equal(autoKameraBane(link, true), 3);
    assert.equal(autoKameraBane({ ...link, kamera_spaerret: 1 }, true), null);
});

test('ny version: siden kender sine egne numre, og kun ?v= tæller', () => {
    for (const f of ['oversigt', 'court-v3']) {
        const html = laes(`frontend/${f}.html`);
        assert.match(html, /auto-opdatering\.js\?v=\d+/);
        assert.equal(A.fraHtml(html), A.fraHtml(html.replace('<title>', '<title>Ny ')));
        assert.notEqual(A.fraHtml(html), A.fraHtml(html.replace(/api\.js\?v=\d+/, 'api.js?v=9999')));
    }
});
