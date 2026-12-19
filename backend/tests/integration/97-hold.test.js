/**
 * Holdleder: holdopstilling inde i klubbens admin (routes/hold.js, docs/hold-site.md).
 *  - alt kræver klubbens login
 *  - siden kræver side-rettigheden 'holdleder' (NULL = alle sider har den)
 *  - klubben hos badmintonplayer.dk vælges under Indstillinger ('settings')
 *    og gemmes i klubbens egne indstillinger
 *  - kampdata hentes gennem /data/ — kun de kald, siden bruger, slipper igennem
 *    (stats-backenden kører ikke i testen, så et tilladt kald giver 502)
 *  - en session fra én klub virker ikke i en anden
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub } = require('./faelles');

let K, anden, kunHold, kunIndst, kunBaner;

const mig = (token, host = K.host) => kald('/api/hold/mig', { host, token });
const valgt = (token, host = K.host) => kald('/api/hold/bp-klub', { host, token });
const saetKlub = (body, token, host = K.host) => kald('/api/hold/bp-klub', { method: 'PUT', host, token, body });
const data = (sti, token, method = 'GET') => kald('/api/hold/data' + sti, { host: K.host, token, method, body: method === 'POST' ? { ids: [] } : undefined });

// Ny bruger med de givne sider → logget ind med egen kode → token
async function nyBruger(navn, pagePermissions) {
    const o = await kald('/api/club-admin/users', { method: 'POST', host: K.host, token: K.adminToken, body: { username: navn, pagePermissions } });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const l = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: o.body.midlertidigKode } });
    assert.equal(l.status, 200);
    const s = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: 'egen-kode-' + navn }
    });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return s.body.token;
}

before(async () => {
    K = await opretKlub('holdklub', 'Holdklubben');
    anden = await opretKlub('andenholdklub', 'Anden holdklub');
    kunHold = await nyBruger('holdleder1', ['holdleder']);
    kunIndst = await nyBruger('indstiller', ['settings']);
    kunBaner = await nyBruger('kunbaner', ['dashboard']);
});

test('uden login: 401 overalt', async () => {
    assert.equal((await mig(null)).status, 401);
    assert.equal((await valgt(null)).status, 401);
    assert.equal((await saetKlub({ id: '1095', navn: 'Lyngby' }, null)).status, 401);
    assert.equal((await data('/opstilling/klub?clubId=1', null)).status, 401);
    assert.equal((await kald('/api/hold/klubsoegning?q=lyngby', { host: K.host })).status, 401);
});

test("'Holdleder' står blandt siderne på klubbens Brugere-side", async () => {
    const r = await kald('/api/club-admin/users', { host: K.host, token: K.adminToken });
    assert.equal(r.status, 200);
    assert.ok(r.body.sider.some(s => s.key === 'holdleder' && s.navn === 'Holdleder'));
});

test('fuld adgang er holdleder og må vælge klubben', async () => {
    const r = await mig(K.adminToken);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { brugernavn: K.bruger, bpKlub: null, haller: [], visOpstilling: 15, kanIndstille: true });
});

test('holdleder alene: ser siden, men vælger ikke klubben', async () => {
    const m = await mig(kunHold);
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.deepEqual(m.body, { brugernavn: 'holdleder1', bpKlub: null, haller: [], visOpstilling: 15, kanIndstille: false });
    assert.equal((await valgt(kunHold)).status, 200);
    assert.equal((await saetKlub({ id: '1095', navn: 'Lyngby' }, kunHold)).status, 403);
    assert.equal((await mig(K.adminToken)).body.bpKlub, null);
});

test('Indstillinger alene: vælger klubben, men ser ikke holdleder-siden', async () => {
    assert.equal((await mig(kunIndst)).status, 403);
    assert.equal((await data('/opstilling/klub?clubId=1', kunIndst)).status, 403);
    const s = await saetKlub({ id: 1095, navn: '  Lyngby  ' }, kunIndst);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual(s.body.bpKlub, { id: '1095', navn: 'Lyngby' });
    assert.deepEqual((await valgt(kunIndst)).body.bpKlub, { id: '1095', navn: 'Lyngby' });
    // gælder for alle klubbens holdledere
    assert.deepEqual((await mig(kunHold)).body.bpKlub, { id: '1095', navn: 'Lyngby' });
});

test('hverken holdleder eller Indstillinger: ingen adgang', async () => {
    assert.equal((await mig(kunBaner)).status, 403);
    assert.equal((await valgt(kunBaner)).status, 403);
    assert.equal((await saetKlub({ id: '1', navn: 'Fremmed' }, kunBaner)).status, 403);
    assert.equal((await kald('/api/hold/klubsoegning?q=lyngby', { host: K.host, token: kunBaner })).status, 403);
    assert.equal((await data('/seasons', kunBaner)).status, 403);
});

test('ugyldig klub afvises, og valget kan fjernes', async () => {
    for (const body of [{}, { id: 'abc', navn: 'Lyngby' }, { id: '1095' }, { id: '1095', navn: 'x' }, { id: '1; DROP', navn: 'Lyngby' }]) {
        assert.equal((await saetKlub(body, K.adminToken)).status, 400, JSON.stringify(body));
    }
    assert.deepEqual((await valgt(K.adminToken)).body.bpKlub, { id: '1095', navn: 'Lyngby' });
    assert.equal((await saetKlub({ id: null }, K.adminToken)).status, 200);
    assert.equal((await valgt(K.adminToken)).body.bpKlub, null);
    assert.equal((await saetKlub({ id: '39', navn: 'Solrød Strand' }, K.adminToken)).status, 200);
});

test('data: kun sidens egne kald slipper igennem', async () => {
    // tilladt → sendes videre (stats-backenden kører ikke her: 502)
    assert.equal((await data('/opstilling/klub?clubId=39&clubName=x&season=2026', kunHold)).status, 502);
    assert.equal((await data('/opstilling/point', kunHold, 'POST')).status, 502);
    assert.equal((await data('/seasons', kunHold)).status, 502);
    // alt andet → 404, uden at stats-backenden spørges
    for (const sti of ['/stats?clubId=39', '/export', '/matches', '/opstilling/andet', '/jobs/a/b', '/']) {
        assert.equal((await data(sti, kunHold)).status, 404, sti);
    }
    assert.equal((await data('/opstilling/klub', kunHold, 'POST')).status, 404);
    assert.equal((await data('/opstilling/point', kunHold)).status, 404);
});

test('en session fra én klub virker ikke i en anden', async () => {
    assert.ok([401, 403].includes((await mig(K.adminToken, anden.host)).status));
    assert.ok([401, 403].includes((await saetKlub({ id: '1', navn: 'Fremmed' }, K.adminToken, anden.host)).status));
    assert.equal((await mig(anden.adminToken, anden.host)).body.bpKlub, null);
});

test('hjemmehal: kræver Indstillinger, gemmes, og tom tekst nulstiller', async () => {
    const uden = await kald('/api/hold/hjemmehal', { method: 'PUT', host: K.host, body: { haller: 'Testhallen' } });
    assert.equal(uden.status, 401);
    const gem = await kald('/api/hold/hjemmehal', { method: 'PUT', host: K.host, token: K.adminToken, body: { haller: 'Testhallen, Byhal 3' } });
    assert.equal(gem.status, 200);
    assert.deepEqual(gem.body.haller, ['Testhallen', 'Byhal 3']);
    assert.deepEqual((await valgt(K.adminToken)).body.haller, ['Testhallen', 'Byhal 3']);
    const forMange = await kald('/api/hold/hjemmehal', { method: 'PUT', host: K.host, token: K.adminToken, body: { haller: 'a1,b1,c1,d1,e1' } });
    assert.equal(forMange.status, 400);
    const nulstil = await kald('/api/hold/hjemmehal', { method: 'PUT', host: K.host, token: K.adminToken, body: { haller: '' } });
    assert.deepEqual(nulstil.body.haller, []);
    assert.deepEqual((await valgt(K.adminToken)).body.haller, []);
});

test('hjemmehal: den fundne vises, men erstatter aldrig klubbens eget valg', async () => {
    const http = require('node:http');
    const hal = (token) => kald('/api/hold/hjemmehal', { host: K.host, token });
    const gem = (haller) => kald('/api/hold/hjemmehal', { method: 'PUT', host: K.host, token: K.adminToken, body: { haller } });
    assert.equal((await hal(null)).status, 401);
    assert.equal((await hal(kunHold)).status, 403);
    assert.equal((await saetKlub({ id: '990097', navn: 'Halklubben' }, K.adminToken)).status, 200);
    assert.equal((await gem('')).status, 200);

    // stats-backenden svarer ikke: det er ikke det samme som "ingen hal"
    assert.deepEqual((await hal(K.adminToken)).body, { haller: [], fundet: null });

    let hold = null;
    const set = [];
    const stats = http.createServer((req, res) => {
        set.push(new URL(req.url, 'http://x').searchParams);
        res.writeHead(hold ? 200 : 404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(hold ? { data: { hold } } : { fejl: 'ikke hentet endnu' }));
    });
    await new Promise((ok) => stats.listen(Number(process.env.TEST_PORT || 3999) - 1, '127.0.0.1', ok));
    try {
        assert.deepEqual((await hal(K.adminToken)).body, { haller: [], fundet: [] });
        // Så snart kampene er hentet, er hallen der — det tomme svar må ikke blive hængende
        hold = [{ hold: 'Halklub 1', kampe: [{ hjemme: 'Halklub 1', sted: 'Fundethallen 1-2' }, { hjemme: 'Halklub 1', sted: 'Fundethallen 3-4' }] }];
        assert.deepEqual((await hal(K.adminToken)).body, { haller: [], fundet: ['Fundethallen'] });
        assert.ok(set.length && set.every((q) => q.get('passiv') === '1'), 'må aldrig sætte en hentning i gang');

        await gem('Egen Hal');
        assert.deepEqual((await hal(K.adminToken)).body, { haller: ['Egen Hal'], fundet: ['Fundethallen'] });
        assert.deepEqual((await mig(K.adminToken)).body.haller, ['Egen Hal']);
        await gem('');
        assert.deepEqual((await hal(K.adminToken)).body, { haller: [], fundet: ['Fundethallen'] });
        // Det fundne er aldrig gemt som klubbens valg
        assert.deepEqual((await mig(K.adminToken)).body.haller, []);
    } finally {
        stats.closeAllConnections();
        await new Promise((ok) => stats.close(ok));
    }
});
