// Spejlvendt pr. skærm (migration 062, docs/u9-halvbaner.md): to TV'er på samme
// adgangslink — kun den ene vises spejlvendt, og den får det at vide i svaret
// på sit livstegn.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

function stub(rel, exports) {
    const sti = require.resolve(rel);
    require.cache[sti] = { id: sti, filename: sti, loaded: true, exports };
}

// Falsk database: skaerm_spejl som et Set af "tokenId|skærm"
const rækker = new Set();
stub('../../config/database', {
    query: async (sql, p) => {
        if (/INSERT IGNORE INTO skaerm_spejl/.test(sql)) { rækker.add(`${p[0]}|${p[1]}`); return { affectedRows: 1 }; }
        if (/DELETE FROM skaerm_spejl/.test(sql)) { rækker.delete(`${p[0]}|${p[1]}`); return { affectedRows: 1 }; }
        if (/SELECT token_id, skaerm FROM skaerm_spejl/.test(sql)) {
            return [...rækker].map(r => { const [t, s] = r.split('|'); return { token_id: Number(t), skaerm: s }; });
        }
        return [];
    },
    queryOne: async (sql, p) => (/FROM skaerm_spejl/.test(sql) && rækker.has(`${p[0]}|${p[1]}`) ? { ja: 1 } : null)
});

// Adgang: x-enhed: <tokenId> = TV med adgangslink; ellers admin
stub('../../middleware/auth', {
    authMiddleware: (req, res, next) => next(),
    requireWriteAuthInClubMode: (req, res, next) => {
        const t = req.headers['x-enhed'];
        if (t) req.user = { role: 'device', tokenId: Number(t), tokenType: req.headers['x-type'] || 'permanent' };
        next();
    }
});
stub('../../middleware/clubAdminAuth', { clubAdminAuth: (req, res, next) => next() });
stub('../../middleware/pagePermission', { requirePage: () => (req, res, next) => next() });
delete require.cache[require.resolve('../../routes/screens')];

const express = require('express');
const app = express();
app.use(express.json());
app.use((req, res, next) => { req.accessMode = 'club'; req.clubDbName = 'klub_spejl'; next(); });
app.use('/api/screens', require('../../routes/screens'));

async function kald(server, metode, sti, body, headers = {}) {
    const { port } = server.address();
    return new Promise((ok, fejl) => {
        const data = body ? JSON.stringify(body) : null;
        const r = http.request({ port, method: metode, path: sti, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
            let t = ''; res.on('data', d => { t += d; }); res.on('end', () => ok({ status: res.statusCode, body: t ? JSON.parse(t) : null }));
        });
        r.on('error', fejl);
        if (data) r.write(data);
        r.end();
    });
}

test('to TV\'er på samme link: kun den markerede skærm er spejlvendt — og den får det at vide', async () => {
    const server = app.listen(0);
    try {
        const livstegn = (klientId, navn) => kald(server, 'POST', '/api/screens/heartbeat',
            { klientId, navn, bane: 1 }, { 'x-enhed': '11' });
        assert.equal((await livstegn('tv-aaaaaaaa', 'badminton-tv1')).body.spejlvendt, false);
        assert.equal((await livstegn('tv-bbbbbbbb', 'badminton-tv11')).body.spejlvendt, false);

        const liste = (await kald(server, 'GET', '/api/screens')).body;
        assert.equal(liste.length, 2);
        assert.ok(liste.every(s => s.spejlvendt === false));

        const saet = await kald(server, 'PUT', '/api/screens/tv-bbbbbbbb/spejl', { spejlvendt: true });
        assert.equal(saet.status, 200);
        assert.equal((await livstegn('tv-bbbbbbbb', 'badminton-tv11')).body.spejlvendt, true);
        assert.equal((await livstegn('tv-aaaaaaaa', 'badminton-tv1')).body.spejlvendt, false, 'den anden skærm på linket');

        // Samme navn efter genstart (nyt klient-id i browseren) er samme skærm
        const mit = await kald(server, 'GET', '/api/screens/mit-spejl?navn=badminton-tv11&klientId=tv-cccccccc', null, { 'x-enhed': '11' });
        assert.equal(mit.body.spejlvendt, true);
        // Et andet link med en skærm af samme navn er ikke spejlvendt
        const andet = await kald(server, 'GET', '/api/screens/mit-spejl?navn=badminton-tv11&klientId=tv-cccccccc', null, { 'x-enhed': '12' });
        assert.equal(andet.body.spejlvendt, false);
        // En QR-telefon spørger ikke på et links vegne
        const qr = await kald(server, 'GET', '/api/screens/mit-spejl?navn=badminton-tv11', null, { 'x-enhed': '11', 'x-type': 'match_session' });
        assert.equal(qr.body.spejlvendt, false);

        assert.equal((await kald(server, 'GET', '/api/screens')).body.find(s => s.navn === 'badminton-tv11').spejlvendt, true);

        // Slå fra igen
        await kald(server, 'PUT', '/api/screens/tv-bbbbbbbb/spejl', { spejlvendt: false });
        assert.equal((await livstegn('tv-bbbbbbbb', 'badminton-tv11')).body.spejlvendt, false);

        assert.equal((await kald(server, 'PUT', '/api/screens/tv-findesikke/spejl', { spejlvendt: true })).status, 404);
        assert.equal((await kald(server, 'PUT', '/api/screens/tv-aaaaaaaa/spejl', { spejlvendt: 'ja' })).status, 400);
    } finally {
        server.close();
    }
});

test('skærmens navn renses ens i livstegn og /mit-spejl (ellers genindlæser TV\'et i ring)', () => {
    const { noegle } = require('../../screens/skaermSpejl');
    assert.equal(noegle(' badminton-tv11\r', 'tv-x'), 'badminton-tv11');
    assert.equal(noegle('', 'tv-aaaaaaaa'), 'tv-aaaaaaaa');
    assert.equal(noegle('  ', 'tv-aaaaaaaa'), 'tv-aaaaaaaa');
});

test('linket styrer ikke længere spejlvendt — TV-adressen får ikke &spejl=1', () => {
    const fs = require('fs');
    const path = require('path');
    const kilde = fs.readFileSync(path.join(__dirname, '../../middleware/adgangslinkSession.js'), 'utf8');
    assert.doesNotMatch(kilde, /&spejl=1/);
});
