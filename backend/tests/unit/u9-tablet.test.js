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
stub('../../config/database', {
    query: async () => [],
    queryOne: async (sql) => (/show_reset_button/.test(sql) ? { setting_value: turneringstilstand ? 'false' : 'true' } : null)
});
stub('../../config/halvbaner', {
    delBane: async (n) => { kald.push(`del:${n}`); return { status: { bane: n, delt: true } }; },
    gorHel: async (n, req, o) => { kald.push(`hel:${n}:${!!o.naarFaerdig}`); return { status: { bane: n, delt: false } }; },
    fortrydHel: async (n) => { kald.push(`fortryd:${n}`); return { status: { bane: n } }; },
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

test('turneringstilstand: tabletten kan ikke dele banen — det gør admin', async () => {
    const server = app('club').listen(0);
    turneringstilstand = true;
    try {
        const tablet3 = { role: 'device', tokenType: 'permanent', destination: 'court/3' };
        const svar = await put(server, '/api/courts/3/u9/tablet', { delt: true }, tablet3);
        assert.equal(svar.status, 403);
        assert.match(svar.body.error, /turneringstilstand/);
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
