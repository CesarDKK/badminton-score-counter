/**
 * Tæl en kamp (badmintonapp.dk/tael): siden skal virke uden net, så hver fil,
 * den bruger, skal ligge i service workerens liste — ellers mangler den først,
 * når nogen står i en hal uden dækning.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');
const html = laes('marketing/tael/index.html');
const js = laes('marketing/tael/tael.js');

// Kør sw.js' øverste del, og få listen over filer
const gemte = new Function('self', `${laes('marketing/tael/sw.js')}; return [SIDEN, ...FILER, ...SKRIFTER];`)({ addEventListener() {} });

test('alle filer på siden gemmes til brug uden net', () => {
    const brugt = [...html.matchAll(/<(?:link[^>]*rel="(?:stylesheet|icon|manifest|apple-touch-icon)"[^>]*href|script[^>]*src)="([^"]+)"/g)]
        .map(m => new URL(m[1], 'https://badmintonapp.dk/tael/'));
    assert.ok(brugt.length >= 8);
    for (const u of brugt) assert.ok(gemte.includes(u.pathname + u.search), `${u.pathname}${u.search} mangler i sw.js`);
    for (const m of laes('marketing/fonts.css').matchAll(/url\(([^)]+)\)/g)) assert.ok(gemte.includes(`/${m[1]}`), m[1]);
});

test('filerne findes, og Dockerfilen kopierer dem, der deles med appen', () => {
    const docker = laes('Dockerfile.frontend');
    for (const f of gemte.filter(g => g.startsWith('/tael/') && g !== '/tael/').map(g => g.slice(6).split('?')[0])) {
const navn = f.replace('.', '\\.');
        assert.ok(fs.existsSync(path.join(ROD, 'marketing/tael', f))
            || new RegExp(`COPY .*(${navn}.* /usr/share/nginx/marketing/tael/|/usr/share/nginx/marketing/tael/${navn})`).test(docker), f);
    }
});

test('intet sendes til serveren', () => {
    assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\/api\//);
});

test('hvert element, scriptet bruger, findes på siden', () => {
    for (const m of js.matchAll(/\$\('([A-Za-z0-9]+)'\)/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
    for (const m of js.matchAll(/\$\('([a-z]+)' \+ (?:nr|side)\)/g)) for (const n of [1, 2]) assert.ok(html.includes(`id="${m[1]}${n}"`), m[1] + n);
});
