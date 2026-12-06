/**
 * Netværkskamera (AXIS eller et andet RTSP-kamera) ved en TV-PC — migration 060.
 * Admin taster adresse, bruger og kode; koden krypteres og vises/logges aldrig;
 * PC'en får den i svaret på POST /pc. PC'ens side testes i kiosk/test/test-stream.sh.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-hemmelighed-netkamera-mindst-32-tegn';
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || require('os').tmpdir();

const ROD = path.join(__dirname, '..', '..', '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');

const db = require('../../config/database');
let svar = async () => [];
let kald = [];
db.query = async (sql, params) => { kald.push({ sql, params }); return svar(sql, params); };
db.queryOne = async (sql, params) => { const r = await db.query(sql, params); return (Array.isArray(r) ? r[0] : r) || null; };
const nulstil = (fn = async () => []) => { svar = fn; kald = []; };

const ls = require('../../screens/livestream');
const livestream = require('../../routes/livestream');
const { krypter, dekrypter } = require('../../config/hemmelig');

function rute(router, metode, sti) {
    const lag = router.stack.find(l => l.route && l.route.path === sti && l.route.methods[metode]);
    assert.ok(lag, `${metode.toUpperCase()} ${sti} findes`);
    const h = lag.route.stack;
    return h[h.length - 1].handle;
}
async function koer(handler, req) {
    const res = { statusKode: 200, krop: null,
        status(s) { this.statusKode = s; return this; }, json(j) { this.krop = j; return this; } };
    let fejl = null;
    await handler(req, res, (e) => { fejl = e; });
    if (fejl) throw fejl;
    return res;
}
// console.log opsamlet — koden må aldrig stå i backend-loggen
async function medLog(fn) {
    const linjer = [];
    const gammel = console.log;
    console.log = (...a) => linjer.push(a.join(' '));
    try { await fn(); } finally { console.log = gammel; }
    return linjer.join('\n');
}

const KODE = 'hemm@lig:kode/1';

test('adressen: IP, værtsnavn (med port) eller en fuld rtsp://-adresse — aldrig koder i adressen', () => {
    assert.deepEqual(ls.rensNetKamera({ vaert: ' 192.168.1.50 ', bruger: 'tv', kode: KODE }),
        { vaert: '192.168.1.50', bruger: 'tv', kode: KODE });
    assert.equal(ls.rensNetKamera({ vaert: 'axis-hal1.local:8554' }).vaert, 'axis-hal1.local:8554');
    // Indsat fra browserens adresselinje: http:// og / bagerst væk
    assert.equal(ls.rensNetKamera({ vaert: 'http://192.168.1.50/' }).vaert, '192.168.1.50');
    assert.equal(ls.rensNetKamera({ vaert: 'rtsp://10.0.0.7:554/Streaming/Channels/101' }).vaert,
        'rtsp://10.0.0.7:554/Streaming/Channels/101');
    assert.match(ls.rensNetKamera({ vaert: 'rtsp://root:pass@10.0.0.7/x' }).fejl, /i felterne/);
    for (const ugyldig of ['', '   ', '192.168.1.50; rm -rf /', '-x', 'a b', 'ftp://x', `${'a'.repeat(301)}`]) {
        assert.ok(ls.rensNetKamera({ vaert: ugyldig }).fejl, JSON.stringify(ugyldig));
    }
    assert.match(ls.rensNetKamera({ vaert: '1.2.3.4', bruger: 'a b' }).fejl, /brugernavn/);
    assert.match(ls.rensNetKamera({ vaert: '1.2.3.4', bruger: 'a', kode: 'x\ny' }).fejl, /adgangskode/);
    // Ingen kode i bodyen: behold den gemte (undefined), '' = fjern
    assert.equal(ls.rensNetKamera({ vaert: '1.2.3.4', bruger: 'a' }).kode, undefined);
    assert.equal(ls.rensNetKamera({ vaert: '1.2.3.4', bruger: 'a', kode: '' }).kode, '');
    assert.ok(ls.rensNetKamera(null).fejl);
});

test('PC\'ens status: netværkskameraet og de fundne AXIS-kameraer renses', () => {
    const s = ls.rensStatus({
        kamera: 'AXIS M1135 (192.168.1.50)', kameraInput: 'RTSP H.264 1920x1080', netKamera: true,
        netKameraer: [{ navn: 'AXIS M1135 - ACCC8E123456', vaert: '192.168.1.50' },
            { navn: 'falsk', vaert: 'evil.example' }, { navn: '', vaert: '10.0.0.1' }, 'nej']
    });
    assert.equal(s.kameraInput, 'RTSP H.264 1920x1080');
    assert.equal(s.netKamera, true);
    assert.deepEqual(s.netKameraer, [{ navn: 'AXIS M1135 - ACCC8E123456', vaert: '192.168.1.50' }]);
    assert.equal(ls.rensStatus({ netKamera: 'ja', netKameraer: [] }).netKamera, false);
    assert.equal(ls.rensStatus({ netKameraer: [] }).netKameraer, null);
    assert.equal(ls.rensStatus({ netKameraer: Array(15).fill({ navn: 'AXIS', vaert: '1.2.3.4' }) }).netKameraer.length, 10);
    assert.equal(ls.rensStatus({ kameraInput: 'RTSP x; y 1x1' }).kameraInput, null);
});

test('"Vis kamera på TV\'et" er spærret for et netværkskamera — med grunden', () => {
    const s = { online: true, kamera: 'AXIS M1135 (192.168.1.50)', kanVise: false, netKamera: true };
    assert.match(ls.visningSpaerret(s), /netværkskamera kan ikke vises/);
    assert.equal(ls.visningSpaerret({ online: true, kamera: null, netKamera: true }), 'Netværkskameraet svarer ikke');
    assert.match(laes('frontend/admin-script.js'), /if \(s\.netKamera\) return 'Et netværkskamera kan ikke vises/);
});

test('PUT /kamera/:tokenId { net }: koden krypteres, beholdes uden ny, og står aldrig i loggen', async () => {
    const put = rute(livestream, 'put', '/kamera/:tokenId');
    const verden = () => nulstil(async (sql) => (/SELECT id FROM device_tokens/.test(sql) ? [{ id: 5 }] : { affectedRows: 1 }));
    const req = (net) => ({ params: { tokenId: '5' }, body: { net }, clubDbName: 'klub_test' });

    verden();
    let res;
    let log = await medLog(async () => { res = await koer(put, req({ vaert: '192.168.1.50', bruger: 'tv', kode: KODE })); });
    assert.equal(res.statusKode, 200);
    let opd = kald.find(k => /SET camera_net_host/.test(k.sql));
    assert.match(opd.sql, /camera_net_host = \?, camera_net_user = \?, camera_net_pass = \?/);
    assert.equal(opd.params[0], '192.168.1.50');
    assert.equal(opd.params[1], 'tv');
    assert.notEqual(opd.params[2], KODE, 'koden gemmes ikke i klartekst');
    assert.equal(dekrypter(opd.params[2]), KODE);
    assert.match(log, /netværkskamera 192\.168\.1\.50 \(bruger tv\), ny kode/);
    assert.ok(!log.includes(KODE) && !log.includes('hemm'), 'koden står ikke i loggen');

    // Uden kode: den gemte beholdes (kolonnen røres ikke)
    verden();
    await medLog(async () => { res = await koer(put, req({ vaert: '192.168.1.51', bruger: 'tv' })); });
    opd = kald.find(k => /SET camera_net_host/.test(k.sql));
    assert.doesNotMatch(opd.sql, /camera_net_pass/);
    assert.deepEqual(opd.params, ['192.168.1.51', 'tv', 5]);

    // Ugyldig adresse: 400, intet gemt
    verden();
    res = await koer(put, req({ vaert: 'rtsp://root:x@1.2.3.4/' }));
    assert.equal(res.statusKode, 400);
    assert.ok(!kald.some(k => /^UPDATE/.test(k.sql)));

    // null: USB-kameraet igen — alle tre kolonner ryddes
    verden();
    await medLog(async () => { res = await koer(put, req(null)); });
    assert.match(kald.find(k => /^UPDATE/.test(k.sql)).sql,
        /camera_net_host = NULL, camera_net_user = NULL, camera_net_pass = NULL/);
});

test('POST /pc: PC\'en med adgangslinket får netværkskameraet med den dekrypterede kode', async () => {
    ls._nulstilStatus();
    nulstil(async (sql) => {
        if (/FROM device_tokens WHERE token = \?/.test(sql)) {
            return [{ id: 9, camera_court: null, camera_manual: 1, camera_device: null, destination: 'tv/3',
                token_type: 'permanent', camera_net_host: '192.168.1.50', camera_net_user: 'tv',
                camera_net_pass: krypter(KODE) }];
        }
        if (/^\s*(UPDATE|INSERT|DELETE)/.test(sql)) return { affectedRows: 1 };
        return [];
    });
    const req = {
        accessMode: 'direct', headers: {}, socket: { remoteAddress: '10.0.0.3' },
        get: (h) => (h.toLowerCase() === 'x-adgangslink' ? 'pc-token-bane3' : undefined),
        body: { navn: 'tv3', kamera: null, sender: false, netKamera: false }
    };
    const krop = (await koer(rute(livestream, 'post', '/pc'), req)).krop;
    assert.deepEqual(krop.netKamera, { vaert: '192.168.1.50', bruger: 'tv', kode: KODE });
    // PC'en spørger ofte, så admin ser kameraets fejl med det samme
    assert.equal(krop.kamera, true);
    assert.equal(krop.send, false);
    // Uden netværkskamera: intet i svaret (som før)
    nulstil(async (sql) => (/FROM device_tokens WHERE token = \?/.test(sql)
        ? [{ id: 9, camera_court: null, camera_manual: 1, camera_device: null, destination: 'tv/3', token_type: 'permanent' }] : []));
    const uden = (await koer(rute(livestream, 'post', '/pc'), req)).krop;
    assert.equal('netKamera' in uden, false);
});

test('admin: koden vises aldrig igen — kun at der er en', () => {
    const kilde = laes('backend/routes/livestream.js');
    assert.match(kilde, /kode: !!l\.camera_net_pass/);
    assert.match(laes('backend/migrations/060_netkamera.sql'), /ADD COLUMN camera_net_pass TEXT NULL/);
    const admin = laes('frontend/admin-script.js');
    assert.match(admin, /class="admin-input admin-input--sm ls-net-kode" autocomplete="new-password"/);
    assert.match(admin, /\$\{n\.kode \? 'Gemt — skriv for at skifte' : ''\}/);
});
