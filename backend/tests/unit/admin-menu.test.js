// Klubbens admin: den fælles menu (frontend/js/admin-menu.js) på alle siderne.
// Man ser kun det, man har adgang til (Jesper 2026-12-17).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { MENU, synligMenu, forside } = require('../../../frontend/js/admin-menu.js');
const { SIDER } = require('../../config/klubBrugere');

const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');
const SIDEFILER = {
    'frontend/admin.html': '',
    'frontend/sponsor.html': '',
    'frontend/settings.html': '',
    'frontend/nyheder.html': '',
    'frontend/medlemmer.html': '',
    'frontend/traeningshold.html': '',
    'frontend/fremmoede.html': '',
    'frontend/betaling.html': '',
    'frontend/boerneattester.html': '',
    'frontend/arrangementer.html': '',
    'frontend/dokumenter.html': '',
    'opstilling/frontend/index.html': '../'
};
const punkter = (ret, klub = true, dele = []) => synligMenu(ret, klub, dele).map(p => p.id || `[${p.gruppe}]`);

test('menuen har præcis de sider, man kan give adgang til, plus Oversigt og Nyheder', () => {
    // Næste sæson er et ekstra punkt med samme adgang som Træningshold (ret), ikke en side-rettighed for sig
    assert.deepEqual(MENU.filter(p => p.ret).map(p => [p.id, p.ret]), [['naestesaeson', 'traeningshold']]);
    assert.ok(punkter(['traeningshold'], true, ['medlemmer', 'traening']).includes('naestesaeson') && !punkter(['fremmoede'], true, ['medlemmer', 'traening']).includes('naestesaeson'));
    const ider = MENU.filter(p => p.id && !p.alle && !p.udpeget && !p.ret).map(p => p.id).sort();
    assert.deepEqual(ider, SIDER.map(s => s.key).sort());
    // Børneattester er ikke en almindelig side-rettighed: ellers fulgte den med "Alle sider"
    assert.deepEqual(MENU.filter(p => p.udpeget).map(p => p.id), ['boerneattester']);
    assert.deepEqual(MENU.filter(p => p.alle).map(p => p.id), ['oversigt', 'nyheder']);
    // Samme navne i menuen som under Brugere
    for (const s of SIDER) assert.equal(MENU.find(p => p.id === s.key).navn, s.navn);
});

test('en bruger med få sider ser kun dem — og ingen tomme grupper', () => {
    assert.deepEqual(punkter(['holdkamp']), ['oversigt', '[Kampe]', 'holdkamp', '[Opsætning]', 'nyheder']);
    assert.deepEqual(punkter(['devicetokens']), ['oversigt', '[I hallen]', 'devicetokens', '[Opsætning]', 'nyheder']);
    assert.deepEqual(punkter([]), ['oversigt', '[Opsætning]', 'nyheder']);
    assert.equal(punkter(null).filter(x => x[0] !== '[').length, MENU.filter(p => p.id && !p.klubstyring).length);
    assert.equal(punkter(null, true, ['medlemmer', 'traening', 'betaling', 'boerneattester', 'arrangementer', 'dokumenter']).filter(x => x[0] !== '[').length, MENU.filter(p => p.id && !p.udpeget).length);
});

test('kun holdleder: ingen baneoversigt', () => {
    assert.deepEqual(punkter(['holdleder']), ['[Klub]', 'holdleder', '[Opsætning]', 'nyheder']);
    assert.ok(punkter(['holdleder', 'holdkamp']).includes('oversigt'));
});

test('siden efter login: træneren lander på Fremmøde, også med Dokumenter', () => {
    const dele = ['medlemmer', 'traening', 'dokumenter'], start = (r) => forside(synligMenu(r, true, dele));
    assert.ok(!punkter(['fremmoede', 'dokumenter'], true, dele).includes('oversigt'));
    assert.deepEqual([['fremmoede', 'dokumenter'], ['dokumenter'], ['holdleder'], ['holdkamp', 'dokumenter'], [], null].map(start),
        ['fremmoede', 'dokumenter', 'holdleder', 'oversigt', 'oversigt', 'oversigt']);
});

test('klubstyring: siderne findes kun for klubber, der har delen slået til', () => {
    // Uden: hverken punkt eller gruppe — heller ikke med fuld adgang
    for (const p of [punkter(null), punkter(['medlemmer']), punkter(null, true, ['andet'])]) {
        assert.ok(!p.includes('medlemmer') && !p.includes('[Medlemmer]'), p.join());
    }
    // Med: for dem, der har adgang til siden
    assert.deepEqual(punkter(['medlemmer'], true, ['medlemmer']), ['oversigt', '[Medlemmer]', 'medlemmer', '[Opsætning]', 'nyheder']);
    assert.ok(!punkter(['holdkamp'], true, ['medlemmer']).includes('medlemmer'));
    // Træneren: kun Fremmøde. Og kun Medlemmer slået til: ingen træningssider
    assert.deepEqual(punkter(['fremmoede'], true, ['medlemmer', 'traening']), ['[Medlemmer]', 'fremmoede', '[Opsætning]', 'nyheder']);
    assert.ok(!punkter(null, true, ['medlemmer']).some(x => ['traeningshold', 'fremmoede'].includes(x)));
    // Kassereren: kun Betaling, og kun når delen er slået til
    assert.deepEqual(punkter(['betaling'], true, ['medlemmer', 'traening', 'betaling']), ['[Medlemmer]', 'betaling', '[Opsætning]', 'nyheder']);
    assert.ok(!punkter(null, true, ['medlemmer', 'traening']).includes('betaling'));
    assert.ok(!punkter(null, false, ['medlemmer']).includes('medlemmer'), 'ikke på en lokal installation');
    // Hver del i menuen er en del, super-admin kan slå til — og kendes af serveren
    const { DELE } = require('../../config/klubstyring');
    for (const p of MENU.filter(x => x.klubstyring)) {
        assert.ok(DELE.some(d => d.key === p.klubstyring), p.id);
        if (!p.udpeget) assert.equal(SIDER.find(s => s.key === (p.ret || p.id)).klubstyring, p.klubstyring, p.id);
    }
});

test('børneattester: kun for den udpegede, heller ikke med Alle sider', () => {
    const ser = (ret, udpeget, klub = true, dele = ['boerneattester']) => synligMenu(ret, klub, dele, udpeget).some(p => p.id === 'boerneattester');
    assert.equal(ser(null), false);
    assert.equal(ser(null, []), false);
    assert.equal(ser(['holdkamp'], ['boerneattester']), true);
    assert.equal(ser(null, ['boerneattester'], true, []), false, 'delen er slået fra');
    assert.equal(ser(null, ['boerneattester'], false), false);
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
    for (const f of ['admin-script', 'sponsor-script', 'settings-script']) {
        assert.match(laes(`frontend/${f}.js`), /AdminMenu\.adgang/, f);
    }
});
