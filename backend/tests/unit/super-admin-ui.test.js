/**
 * Super-admins opbygning: én side ad gangen med en menu, og overblikket, der
 * samler det, som kræver handling (frontend/super-admin*.{html,js}).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const laes = (f) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'frontend', f), 'utf8').replace(/\r/g, '');
const html = laes('super-admin.html');
const js = laes('super-admin-script.js');

// Scriptet køres uden browser; kun opslagstabeller og rene funktioner bruges
function script() {
    const sandbox = {
        window: { BadmintonAPI: {}, addEventListener() {}, location: { hash: '', host: 'admin.badmintonapp.dk' } },
        document: { addEventListener() {}, createElement: () => ({ addEventListener() {}, style: {}, setAttribute() {} }), body: { appendChild() {} } },
        setInterval() {}, setTimeout() {}, clearTimeout() {}, Ikon: () => ''
    };
    vm.createContext(sandbox);
    vm.runInContext(`${js}\n;globalThis.t = { SIDER, KLUB_FILTRE, overblik, overblikPunkter, helbredTilOverblik, sideFraAdressen, firewallVisning };`, sandbox);
    return Object.assign(sandbox.t, { window: sandbox.window });
}

test('hver side findes ét sted i HTML og i menuen — og omvendt', () => {
    const navne = Object.keys(script().SIDER).sort();
    const sektioner = [...html.matchAll(/<section class="sa-side" data-side="([a-z]+)"/g)].map(m => m[1]).sort();
    const menu = [...html.matchAll(/<a href="#([a-z]+)" data-ikon="[a-z]+"/g)].map(m => m[1]).sort();
    assert.deepEqual(sektioner, navne);
    assert.deepEqual(menu, navne);
});

test('alle elementer, scriptet slår op, findes på siden eller laves af scriptet', () => {
    const brugt = new Set([...js.matchAll(/getElementById\('([A-Za-z0-9-]+)'\)/g)].map(m => m[1]));
    const findes = new Set([...(html + js).matchAll(/\bid="([A-Za-z0-9-]+)"/g), ...js.matchAll(/\.id = '([A-Za-z0-9-]+)'/g)].map(m => m[1]));
    assert.deepEqual([...brugt].filter(id => !findes.has(id)), []);
    const ider = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ider).size, ider.length, 'et id må kun bruges én gang');
});

test('adressen vælger siden; ukendt eller tom giver overblikket, footballapp.dk giver football', () => {
    const s = script();
    const fra = (hash, host = 'admin.badmintonapp.dk') => { s.window.location = { hash, host }; return s.sideFraAdressen(); };
    assert.equal(fra('#klubber'), 'klubber');
    assert.equal(fra('#football'), 'football');
    assert.equal(fra(''), 'overblik');
    assert.equal(fra('#constructor'), 'overblik');
    assert.equal(fra('', 'admin.footballapp.dk'), 'football');
});

const KLUB = { name: 'A', db_name: 'a', is_active: 1, last_login_at: new Date().toISOString(), migrationsfejl: [], last_auto_backup_error: null, skaerm_haendelser_doegn: 0 };

test('overblikket: fejl fra klubber, server og YouTube, de kritiske først', () => {
    const s = script();
    assert.equal(s.overblikPunkter().length, 0);
    s.overblik.klubber = [KLUB, { ...KLUB, name: 'B', last_auto_backup_error: 'fuld disk' }, { ...KLUB, name: 'C', migrationsfejl: [{ fil: '063.sql', besked: 'x' }] }];
    s.overblik.youtube = { kilde: 'admin', kvote: { enheder: 8000, graense: 10000 } };
    const p = Array.from(s.overblikPunkter());
    assert.deepEqual(p.map(x => x.titel), ['C: databasen er ikke opdateret', 'B: automatisk backup fejlede', 'YouTube: over 80 % af dagens kvote er brugt']);
    s.overblik.fejl.server = 'timeout';
    assert.ok(s.overblikPunkter().some(x => x.titel === 'Serverens helbred: kunne ikke hentes'));
});

test('overblikket: en klubs migrationsfejl nævnes ikke to gange, men andre databasers gør', () => {
    const s = script();
    s.overblik.klubber = [KLUB];
    const fliser = [{ titel: 'Backend', niveau: 'kritisk', niveauTekst: '1 database med migrationsfejl', info: '' }, { titel: 'Hukommelse', niveau: '', info: '' }];
    const d = (db, klar = true) => ({ lokal: { backend: { klar, migrationer: { databaser: [{ db }] } } } });
    assert.equal(s.helbredTilOverblik(d('a'), fliser).length, 0);
    assert.equal(s.helbredTilOverblik(d('badminton_master'), fliser).length, 1);
    assert.equal(s.helbredTilOverblik(d('a', false), fliser).length, 1, 'opstarten er ikke færdig');
});

test('firewallen: kun det, der skal handles på, kommer med på overblikket', () => {
    const s = script();
    const d = (firewall) => ({ lokal: {}, firewall });
    const ok = { tjekket: '2026-12-19T10:00:00.000Z', tilstand: 'ok', cfAntal: 22, manglerAntal: 0, mangler: [], aabne: [], andre: [] };
    assert.equal(s.helbredTilOverblik(d(undefined), []).length, 0, 'ingen Hetzner-nøgle');
    assert.equal(s.helbredTilOverblik(d(ok), []).length, 0);
    assert.equal(s.helbredTilOverblik(d({ tjekket: null, fejl: 'Cloudflare svarede 500' }), []).length, 0, 'et tjek, der fejlede, er ikke en advarsel');
    assert.match(s.firewallVisning({ ...ok, andre: [{ port: 443, antal: 1, net: ['203.0.113.7/32'] }] }).tekst, /203\.0\.113\.7\/32/);
    assert.equal(s.firewallVisning({ ...ok, andre: [{ port: 443, antal: 1, net: ['203.0.113.7/32'] }] }).niveau, '', 'egne adresser er ikke en advarsel');

    const mangler = s.helbredTilOverblik(d({ ...ok, tilstand: 'afvigelse', manglerAntal: 14, mangler: ['198.51.100.0/24', '2001:db8::/32'] }), []);
    assert.equal(mangler.length, 1);
    assert.equal(mangler[0].niveau, 'advarsel');
    assert.equal(mangler[0].titel, 'Firewall: Cloudflares net er ændret');
    assert.match(mangler[0].tekst, /mangler 14 af Cloudflares 22 net: 198\.51\.100\.0\/24, 2001:db8::\/32 og 12 til\. .*fejl 522/);

    const aaben = s.helbredTilOverblik(d({ ...ok, tilstand: 'afvigelse', aabne: [80, 8080] }), []);
    assert.equal(aaben[0].titel, 'Firewall: serveren kan nås uden om Cloudflare');
    assert.match(aaben[0].tekst, /Port 80 og 8080 er åben for alle/);
    assert.equal(s.helbredTilOverblik(d({ tjekket: 'x', tilstand: 'ingen' }), [])[0].niveau, 'advarsel');
    assert.equal(s.helbredTilOverblik(d({ tjekket: 'x', tilstand: 'lukket', firewalls: ['web'] }), [])[0].titel, 'Firewall: port 443 er ikke åben');
});

test('klubfiltrene: "Ingen login" gælder kun aktive klubber', () => {
    const f = (navn) => script().KLUB_FILTRE.find(x => x.navn === navn).passer;
    assert.equal(f('login')({ ...KLUB, last_login_at: null }), true);
    assert.equal(f('login')({ ...KLUB, last_login_at: null, is_active: 0 }), false);
    assert.equal(f('problem')({ ...KLUB, last_auto_backup_error: 'x' }), true);
    assert.equal(f('problem')(KLUB), false);
});

test('deaktivering spørger først', () => {
    for (const fn of ['handleToggleClub', 'handleToggleFootballClub']) {
        assert.match(js, new RegExp(`async function ${fn}\\(id\\) \\{\\n    if \\(!await bekraeftDeaktiver\\(`));
    }
});
