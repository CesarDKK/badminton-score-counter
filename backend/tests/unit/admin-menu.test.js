// Klubbens admin: den fælles menu (frontend/js/admin-menu.js) på alle siderne.
// Man ser kun det, man har adgang til (Jesper 2026-12-17).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { MENU, synligMenu } = require('../../../frontend/js/admin-menu.js');
const { SIDER } = require('../../config/klubBrugere');

const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');
const SIDEFILER = {
    'frontend/admin.html': '',
    'frontend/player-info.html': '',
    'frontend/sponsor.html': '',
    'frontend/settings.html': '',
    'frontend/theme.html': '',
    'frontend/nyheder.html': '',
    'opstilling/frontend/index.html': '../'
};
const punkter = (ret, klub = true) => synligMenu(ret, klub).map(p => p.id || `[${p.gruppe}]`);

test('menuen har præcis de sider, man kan give adgang til, plus Oversigt og Nyheder', () => {
    const ider = MENU.filter(p => p.id && !p.alle).map(p => p.id).sort();
    assert.deepEqual(ider, SIDER.map(s => s.key).sort());
    assert.deepEqual(MENU.filter(p => p.alle).map(p => p.id), ['oversigt', 'nyheder']);
    // Samme navne i menuen som under Brugere
    for (const s of SIDER) assert.equal(MENU.find(p => p.id === s.key).navn, s.navn);
});

test('en bruger med få sider ser kun dem — og ingen tomme grupper', () => {
    assert.deepEqual(punkter(['holdkamp']), ['oversigt', '[Kampe]', 'holdkamp', '[Opsætning]', 'nyheder']);
    assert.deepEqual(punkter(['devicetokens']), ['oversigt', '[I hallen]', 'devicetokens', '[Opsætning]', 'nyheder']);
    assert.deepEqual(punkter([]), ['oversigt', '[Opsætning]', 'nyheder']);
    assert.equal(punkter(null).filter(x => x[0] !== '[').length, MENU.filter(p => p.id).length);
});

test('kun holdleder: ingen baneoversigt', () => {
    assert.deepEqual(punkter(['holdleder']), ['[Klub]', 'holdleder', '[Opsætning]', 'nyheder']);
    assert.ok(punkter(['holdleder', 'holdkamp']).includes('oversigt'));
});

test('lokal installation: ingen klub-sider (Tablets og TV, Livestream, Brugere)', () => {
    const p = punkter(null, false);
    for (const id of ['devicetokens', 'livestream', 'users', '[I hallen]']) assert.ok(!p.includes(id), id);
    assert.ok(p.includes('settings'));
});

test('alle sider har rammen og de samme versioner, i rigtig rækkefølge', () => {
    const version = (html, fil) => (html.match(new RegExp(fil.replace('.', '\\.') + '\\?v=(\\d+)')) || [])[1];
    const forventet = {};
    for (const [fil, rod] of Object.entries(SIDEFILER)) {
        const html = laes(fil);
        assert.match(html, /<body class="am-side/, fil);
        const side = (html.match(/id="adminMenu"[^>]*data-side="([a-z]+)"/) || [])[1];
        assert.ok(MENU.some(p => p.id === side), `${fil}: data-side="${side}"`);
        for (const f of ['admin-menu.css', 'js/admin-menu.js', 'js/ikoner.js', 'js/nyheder.js', 'js/nyheder-data.js', 'js/api.js']) {
            const v = version(html, f);
            assert.ok(v, `${fil} mangler ${f}`);
            forventet[f] = forventet[f] || v;
            assert.equal(v, forventet[f], `${fil}: ${f}`);
            assert.ok(html.includes(`"${rod}${f}?v=`), `${fil}: sti til ${f}`);
        }
        const p = (f) => html.indexOf(f + '?v=');
        assert.ok(p('js/api.js') < p('js/admin-menu.js'), `${fil}: api før menuen`);
        assert.ok(p('js/ikoner.js') < p('js/admin-menu.js'), `${fil}: ikoner før menuen`);
        assert.ok(p('js/admin-menu.js') < p('js/nyheder.js'), `${fil}: menuen før nyheder`);
    }
});

test('links mellem siderne spørger om adgang', () => {
    const s = laes('frontend/settings.html');
    for (const a of s.match(/<a [^>]*admin\.html#(device-tokens|livestream|brugere)[^>]*>/g) || []) {
        assert.match(a, /data-kraever=/, a);
    }
    // Siderne henter intet, mens brugeren sendes videre
    for (const f of ['admin-script', 'player-info-script', 'sponsor-script', 'settings-script', 'theme-script']) {
        assert.match(laes(`frontend/${f}.js`), /AdminMenu\.adgang/, f);
    }
});
