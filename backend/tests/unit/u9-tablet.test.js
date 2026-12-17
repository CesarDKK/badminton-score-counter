// "Del banen til U9" fra tablettens menu (PUT /api/courts/:id/u9/tablet):
// kun banens egen faste tablet — ikke en QR-telefon, et TV-link eller en anden
// banes tablet. Lokal installation (direct-mode) er åben som tablettens øvrige knapper.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

function stub(rel, exports) {
    const sti = require.resolve(rel);
    require.cache[sti] = { id: sti, filename: sti, loaded: true, exports };
}

const kald = [];
let turneringstilstand = false;
let erDoubleNu = false;          // courts.is_doubles for PUT /api/courts/:id
stub('../../config/database', {
    query: async (sql, p) => { if (/UPDATE courts SET/.test(sql)) kald.push(`update:${p.join(',')}`); return []; },
    queryOne: async (sql) => {
        if (/show_reset_button/.test(sql)) return { setting_value: turneringstilstand ? 'false' : 'true' };
        if (/SELECT id FROM courts WHERE court_number/.test(sql)) return { id: 30 };
        if (/SELECT is_doubles FROM courts/.test(sql)) return { is_doubles: erDoubleNu ? 1 : 0 };
        return null;
    }
});
stub('../../events/gameStateEvents', { publishGameStateChange: () => {} });
stub('../../config/halvbaner', {
    delBane: async (n) => { kald.push(`del:${n}`); return { status: { bane: n, delt: true } }; },
    gorHel: async (n, req, o) => { kald.push(`hel:${n}:${!!o.naarFaerdig}`); return { status: { bane: n, delt: false } }; },
    fortrydHel: async (n) => { kald.push(`fortryd:${n}`); return { status: { bane: n } }; },
    // Bane 3 er delt i testene
    doubleHalvbaneAfvist: async (n, erDouble, tilladt) => (erDouble && tilladt !== true && n === 3
        ? { error: 'Bane 3A er en U9-halvbane', code: 'halvbane_double' } : null),
    status: async () => null
});
stub('../../middleware/auth', {
    authMiddleware: (req, res) => res.status(401).json({ error: 'admin' }),
    requireWriteAuthInClubMode: (req, res, next) => {
        const u = req.headers['x-bruger'];
        if (u) req.user = JSON.parse(u);
        next();
    }
});
delete require.cache[require.resolve('../../routes/courts')];

const express = require('express');
function app(accessMode) {
    const a = express();
    a.use(express.json());
    a.use((req, res, next) => { req.accessMode = accessMode; next(); });
    a.use('/api/courts', require('../../routes/courts'));
    return a;
}

async function put(server, sti, body, bruger) {
    const { port } = server.address();
    return new Promise((ok, fejl) => {
        const data = JSON.stringify(body);
        const headers = { 'content-type': 'application/json' };
        if (bruger) headers['x-bruger'] = JSON.stringify(bruger);
        const r = http.request({ port, method: 'PUT', path: sti, headers }, (res) => {
            let t = ''; res.on('data', d => { t += d; }); res.on('end', () => ok({ status: res.statusCode, body: JSON.parse(t) }));
        });
        r.on('error', fejl);
        r.end(data);
    });
}

test('klub: kun bane 3\'s egen tablet kan dele bane 3', async () => {
    const server = app('club').listen(0);
    try {
        const tablet3 = { role: 'device', tokenType: 'permanent', destination: 'court/3' };
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: true }, tablet3)).status, 200);
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: false, naarFaerdig: true }, tablet3)).status, 200);
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { fortryd: true }, tablet3)).status, 200);
        assert.deepEqual(kald.splice(0), ['del:3', 'hel:3:true', 'fortryd:3']);

        const afvist = [
            { role: 'device', tokenType: 'match_session', destination: 'court/3' },   // QR-telefonen
            { role: 'device', tokenType: 'permanent', destination: 'court/4' },       // anden banes tablet
            { role: 'device', tokenType: 'permanent', destination: 'tv/3' },          // TV-linket
            undefined
        ];
        for (const b of afvist) assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: true }, b)).status, 403);
        assert.equal((await put(server, '/api/courts/103/u9/tablet', { delt: true }, tablet3)).status, 400, 'halvbane B kan ikke deles');
        assert.equal((await put(server, '/api/courts/3/u9/tablet', {}, tablet3)).status, 400);
        assert.deepEqual(kald, []);
    } finally {
        server.close();
    }
});

test('klub: en klub-admin med tablet-siden åben må også dele banen', async () => {
    const server = app('club').listen(0);
    try {
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: true }, { role: 'club_admin' })).status, 200);
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: true }, { role: 'super_admin' })).status, 200);
        assert.deepEqual(kald.splice(0), ['del:3', 'del:3']);
    } finally {
        server.close();
    }
});

test('Double kan ikke slås til på en delt bane — medmindre bekræftet, eller den allerede er double', async () => {
    const server = app('direct').listen(0);
    try {
        const afvist = await put(server, '/api/courts/3', { isDoubles: true });
        assert.equal(afvist.status, 409);
        assert.equal(afvist.body.code, 'halvbane_double');
        assert.deepEqual(kald.splice(0), []);

        assert.equal((await put(server, '/api/courts/3', { isDoubles: true, tilladDoubleHalvbane: true })).status, 200, 'bekræftet');
        assert.equal((await put(server, '/api/courts/4', { isDoubles: true })).status, 200, 'bane 4 er ikke delt');
        assert.equal((await put(server, '/api/courts/3', { isDoubles: false, isActive: true })).status, 200, 'single');
        erDoubleNu = true;
        assert.equal((await put(server, '/api/courts/3', { isDoubles: true, isActive: true })).status, 200, 'en double i gang gemmes igen');
        assert.equal(kald.splice(0).length, 4);
    } finally {
        erDoubleNu = false;
        server.close();
    }
});

test('turneringstilstand: tabletten kan ikke dele banen — det gør admin', async () => {
    const server = app('club').listen(0);
    turneringstilstand = true;
    try {
        const tablet3 = { role: 'device', tokenType: 'permanent', destination: 'court/3' };
        const svar = await put(server, '/api/courts/3/u9/tablet', { delt: true }, tablet3);
        assert.equal(svar.status, 403);
        assert.match(svar.body.error, /turneringstilstand/);
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { delt: false }, tablet3)).status, 403);
        assert.equal((await put(server, '/api/courts/3/u9/tablet', { fortryd: true }, tablet3)).status, 403);
        assert.deepEqual(kald, []);
    } finally {
        turneringstilstand = false;
        server.close();
    }
});

test('lokal installation (direct-mode): tabletten kan dele banen uden adgangslink', async () => {
    const server = app('direct').listen(0);
    try {
        assert.equal((await put(server, '/api/courts/5/u9/tablet', { delt: true })).status, 200);
        assert.deepEqual(kald.splice(0), ['del:5']);
    } finally {
        server.close();
    }
});

// Tablettens knap (court-script-v3.js kanDeleBanen) vises kun for dem, serveren tager imod
test('tabletten: "Del banen til U9" vises kun for banens egen tablet, admin og lokal installation', () => {
    const fs = require('fs');
    const path = require('path');
    const vm = require('vm');
    const kilde = fs.readFileSync(path.join(__dirname, '../../../frontend/court-script-v3.js'), 'utf8').replace(/\r\n/g, '\n');   // Windows: git giver CRLF
    const start = kilde.indexOf('function kanDeleBanen()');
    const krop = kilde.slice(start, kilde.indexOf('\n}\n', start) + 3);
    const kan = (courtId, payload, turnering = false) => {
        const ctx = {
            courtId, isTournamentMode: turnering,
            Halvbaner: require('../../../frontend/js/halvbaner.js'),
            getDeviceTokenPayload: () => payload,
            isMatchSessionToken: () => !!payload && payload.tokenType === 'match_session',
            erKlubbensTablet: () => !!payload && payload.role === 'device' && payload.tokenType !== 'match_session' && /^court\/\d+$/.test(payload.destination || '')
        };
        vm.createContext(ctx);
        vm.runInContext(krop + '\nthis.svar = kanDeleBanen();', ctx);
        return ctx.svar;
    };
    const tablet = (d) => ({ role: 'device', tokenType: 'permanent', destination: d });
    assert.equal(kan(3, tablet('court/3')), true);
    assert.equal(kan(3, null), true, 'lokal installation / admin uden adgangslink');
    assert.equal(kan(3, tablet('court/4')), false, 'en anden banes tablet');
    assert.equal(kan(3, { role: 'device', tokenType: 'match_session', destination: 'court/3' }), false, 'QR-telefonen');
    assert.equal(kan(103, tablet('court/3')), false, '3B');
    assert.equal(kan(3, tablet('court/3'), true), false, 'turneringstilstand');
});
