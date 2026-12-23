/**
 * Værnet mod fremmed kode (CSP): siderne må ikke have kode i selve HTML'en,
 * knappernes data-klik må kun være kald til sidens egne funktioner, og browsernes
 * meldinger må ikke gemme nøgler eller støj.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');
const filer = (dir, slut) => fs.readdirSync(path.join(ROD, dir)).filter(f => slut.test(f)).map(f => `${dir}/${f}`);
const SIDER = ['frontend', 'opstilling/frontend', 'stats/frontend', 'football-app/frontend', 'football-app/marketing', 'marketing', 'marketing/tael']
    .flatMap(d => filer(d, /\.html$/));
const KODE = ['frontend', 'frontend/js', 'opstilling/frontend', 'stats/frontend', 'football-app/frontend', 'football-app/marketing', 'marketing/tael']
    .flatMap(d => filer(d, /\.js$/));
const klik = require(path.join(ROD, 'frontend/js/klik.js'));

test('ingen side har kode i selve HTML\'en', () => {
    for (const f of [...SIDER, ...KODE.filter(k => k !== 'frontend/js/klik.js')]) {
        const s = laes(f);
        assert.doesNotMatch(s, /<[a-z][^<>]*\son[a-z]+\s*=\s*\\?["']/i, `${f}: brug data-klik/data-skift/data-tast (js/klik.js)`);
        assert.doesNotMatch(s, /\son(click|change|input|error|load|submit|focus|blur)="/, f);
        assert.doesNotMatch(s, /(href|src)=\\?["']javascript:/i, f);
    }
    for (const f of SIDER) {
        for (const m of laes(f).matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)) assert.match(m[1], /application\/(ld\+)?json/, `${f}: læg scriptet i en fil`);
        for (const m of laes(f).matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) assert.doesNotMatch(m[1], /^(https?:)?\/\//, `${f}: ${m[1]}`);
    }
});

test('ingen side henter skrifter eller stil udefra', () => {
    for (const d of ['frontend', 'opstilling/frontend', 'stats/frontend', 'football-app/frontend', 'football-app/marketing', 'marketing', 'marketing/tael']) {
        for (const f of filer(d, /\.(css|html)$/)) assert.doesNotMatch(laes(f), /@import[^;]*https?:|url\(['"]?https?:|<link[^>]*rel="stylesheet"[^>]*href="(https?:)?\/\//, f);
    }
});

const UDTRYK = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;
function klikSteder() {
    const ud = [];
    for (const f of [...KODE, ...SIDER].filter(x => x.startsWith('frontend/') && !x.endsWith('/klik.js'))) {
        for (const m of laes(f).matchAll(/data-(?:klik|skift|tast|fold)="((?:\$\{(?:[^{}]|\{[^{}]*\})*\}|[^"])*)"/g)) ud.push({ f, tekst: m[1] });
    }
    return ud;
}

test('hver data-klik kan læses og peger på en funktion, der findes', () => {
    const alt = KODE.map(laes).join('\n');
    const steder = klikSteder();
    assert.ok(steder.length > 150, `kun ${steder.length} steder fundet`);
    const el = { dataset: {}, value: '', checked: false, previousElementSibling: null };
    for (const { f, tekst } of steder) {
        const t = tekst.replace(UDTRYK, '1');
        if (t === '1') continue;                    // hele teksten sættes ind (kaldet står i samme fil)
        for (const k of klik.laes(t)) {
            if (k.stop) continue;
            assert.ok(klik.FAELLES[k.navn] || new RegExp(`(^|\\n)(async )?function ${k.navn}\\(`).test(alt), `${f}: ${k.navn} findes ikke`);
            for (const v of k.vaerdier) klik.vaerdi(v, el);
        }
    }
});

test('en side, der bruger data-klik eller data-billedfejl, indlæser klik.js', () => {
    for (const f of SIDER.filter(x => x.startsWith('frontend/'))) {
        const scripts = [...laes(f).matchAll(/<script[^>]*\bsrc="([^"?]+)/g)].map(m => 'frontend/' + m[1]);
        const bruger = [f, ...scripts].filter(x => !x.endsWith('/klik.js') && fs.existsSync(path.join(ROD, x))
            && /data-(klik|skift|tast|fold|billedfejl)="/.test(laes(x)));
        if (bruger.length) assert.ok(scripts.includes('frontend/js/klik.js'), `${f} mangler js/klik.js (bruges i ${bruger.join(', ')})`);
    }
});

test('data-klik: simple værdier — og intet andet', () => {
    const el = { value: 'x', dataset: { id: '7' } };
    const v = (t) => klik.laes(t)[0].vaerdier.map(x => klik.vaerdi(x, el));
    assert.deepEqual(v("f(3, -1.5, 'a, b; (c)', true, null, [1, 2], this.value, this.dataset.id, Infinity)"),
        [3, -1.5, 'a, b; (c)', true, null, [1, 2], 'x', '7', Infinity]);
    assert.equal(klik.vaerdi('this', el), el);
    assert.deepEqual(klik.laes('a(1);return false;').map(k => k.navn || k.stop), ['a', true]);
    for (const t of ['alert`1`', 'a.b()', 'x=1', '(()=>1)()', 'a()()', "window['a']()"]) assert.throws(() => klik.laes(t).forEach(k => k.vaerdier.forEach(x => klik.vaerdi(x, el))), undefined, t);
    for (const t of ['f(document.cookie)', 'f(g())', 'f(1+1)', 'f({a:1})', "f('a'+'b')"]) assert.throws(() => v(t), undefined, t);
});

// ── browsernes meldinger ──
const csp = require('../../config/cspRapport');
const meld = (r) => ({ 'csp-report': { 'document-uri': 'https://lyngby.badmintonapp.dk/admin.html', 'effective-directive': 'script-src-elem', 'blocked-uri': 'inline', ...r } });

test('en melding renses for nøgler, klub og spørgsmålsdel', () => {
    assert.deepEqual(csp.tolk(meld({ 'script-sample': 'alert(1)' })), { side: 'app /admin.html', direktiv: 'script-src-elem', kilde: 'inline', proeve: 'alert(1)' });
    assert.equal(csp.tolk(meld({ 'document-uri': 'https://lyngby.badmintonapp.dk/hold/kalender.html?k=hemmelig' })).side, 'app /hold/kalender.html');
    assert.equal(csp.tolk(meld({ 'document-uri': 'https://x.badmintonapp.dk/t/abcDEF123456789xyz' })).side, 'app /t/…');
    assert.equal(csp.tolk(meld({ 'blocked-uri': 'https://ond.dk/a.js?token=1' })).kilde, 'https://ond.dk/a.js');
    assert.equal(csp.tolk(meld({ 'document-uri': 'https://admin.badmintonapp.dk/super-admin.html' })).side, 'admin /super-admin.html');
});

test('støj og ugyldige meldinger gemmes ikke', () => {
    for (const k of [null, {}, [], 'x', { 'csp-report': 3 }, meld({ 'document-uri': 'about' }), meld({ 'effective-directive': '<b>' }),
        meld({ 'blocked-uri': 'chrome-extension://abc/x.js' }), meld({ 'source-file': 'moz-extension' + '://x' }),
        meld({ 'script-sample': '(function(){function c(){var b=a.content' }),
        // Som set i prod 2026-12-22
        meld({ 'script-sample': "window.__CF$cv$params={r:'a6df41533afdba" })]) assert.equal(csp.tolk(k), null, JSON.stringify(k));
});

test('ens meldinger tælles sammen, og der er et loft', async () => {
    const kald = [];
    const db = { query: async (sql, p) => { kald.push([sql.trim().split(/\s+/)[0], p]); return /^SELECT/.test(sql) ? [{ n: csp.MAKS - 1 }] : { affectedRows: 0 }; } };
    const c = csp.lav(db);
    for (let i = 0; i < 3; i++) assert.equal(c.modtag(meld({})), true);
    c.modtag(meld({ 'blocked-uri': 'https://a.dk/' }));
    await c.gem();
    const ind = kald.filter(k => k[0] === 'INSERT');
    assert.equal(ind.length, 1, 'der var kun plads til én mere');
    assert.equal(ind[0][1].at(-1), 3);
});

test('politikken: ingen kode i HTML\'en, og alle sites sender den og kan modtage meldinger', () => {
    const p = laes('nginx-app-csp.conf').match(/"~\^1:text\/html"\s+"([^"]+)"/)[1];
    assert.match(p, /script-src 'self' https:\/\/static\.cloudflareinsights\.com 'report-sample';/);
    // Besøgsstatistikken (Cloudflare Web Analytics) skal kunne hente sit script; den sender til vores egen adresse (/cdn-cgi/rum)
    assert.match(p, /connect-src 'self'/);
    assert.match(p, /object-src 'none'; base-uri 'self'/);
    assert.match(laes('nginx-security-headers.conf'), /^add_header Content-Security-Policy-Report-Only \$csp_app always;$/m);
    const n = laes('nginx.conf');
    for (const navn of ['badmintonapp.dk', 'statistik.badmintonapp.dk statistik.localhost', 'admin.badmintonapp.dk admin.footballapp.dk', 'footballapp.dk', '_']) {
        const blok = n.split(/^server \{/m).find(b => b.includes(`server_name ${navn};`));
        assert.match(blok, /include \/etc\/nginx\/snippets\/csp-rapport\.conf;/, navn);
    }
});

test('planneren: besøgsstatistikken må hentes, men intet kan sendes ud af huset', () => {
    const p = laes('nginx-planner-csp.conf').match(/^add_header Content-Security-Policy "([^"]+)" always;$/m)[1];
    assert.match(p, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
    assert.match(p, /connect-src 'self';/);
});
