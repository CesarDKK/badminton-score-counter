/**
 * Holdleder: holddannelse — klubbens plan for sæsonens hold
 * (routes/hold.js, migration 068, docs/hold-site.md).
 *  - kun en holdleder kan se og gemme
 *  - planen hører til klubben og sæsonen
 *  - to holdledere overskriver ikke hinanden (version → 409)
 *  - en spiller kan kun stå på ét hold
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub } = require('./faelles');

let K, anden, leder, kunBaner;

const hent = (token, host = K.host, saeson = '2026') => kald(`/api/hold/holddannelse?saeson=${saeson}`, { host, token });
const gem = (token, body, host = K.host) => kald('/api/hold/holddannelse', { method: 'PUT', host, token, body: { saeson: '2026', ...body } });
const hold = (id, ekstra = {}) => ({ id, alder: 'U13', type: '4spillere', bogstav: 'B', spillere: [], ...ekstra });

async function nyBruger(navn, pagePermissions) {
    const o = await kald('/api/club-admin/users', { method: 'POST', host: K.host, token: K.adminToken, body: { username: navn, pagePermissions } });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const l = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: o.body.midlertidigKode } });
    const s = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: 'egen-kode-' + navn }
    });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return s.body.token;
}

before(async () => {
    K = await opretKlub('dannelseklub', 'Dannelse-klubben');
    anden = await opretKlub('andendannelse', 'Anden dannelse-klub');
    leder = await nyBruger('danneleder', ['holdleder']);
    kunBaner = await nyBruger('dannebaner', ['dashboard']);
    for (const [k, id] of [[K, '4001'], [anden, '4002']]) {
        const r = await kald('/api/hold/bp-klub', { method: 'PUT', host: k.host, token: k.adminToken, body: { id, navn: 'Testklub ' + id } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    }
});

test('holddannelse: kun holdledere', async () => {
    assert.equal((await hent(null)).status, 401);
    assert.equal((await hent(kunBaner)).status, 403);
    assert.equal((await gem(kunBaner, { data: { hold: [] }, version: 0 })).status, 403);
    assert.equal((await kald('/api/hold/holddannelse', { host: K.host, token: leder })).status, 400);
});

test('holddannelse: gem, hent og ryd op i det, der sendes', async () => {
    const tom = await hent(leder);
    assert.equal(tom.status, 200, JSON.stringify(tom.body));
    assert.deepEqual({ data: tom.body.data, version: tom.body.version }, { data: null, version: 0 });

    assert.equal((await gem(leder, { data: null, version: 0 })).status, 400);
    assert.equal((await gem(leder, { data: { hold: [hold('h1', { alder: 'U99' })] }, version: 0 })).status, 400);
    assert.equal((await gem(leder, { data: { hold: [hold('h1'), hold('h1')] }, version: 0 })).status, 400);
    assert.equal((await gem(leder, { data: { hold: [hold('x<script>')] }, version: 0 })).status, 400);

    const g = await gem(leder, {
        version: 0,
        data: {
            hold: [
                hold('h1', { spillere: ['101', '102', 'ikke-et-nummer', '102'], pladser: 5, ukendt: 'væk' }),
                hold('h2', { type: '2+2', faelles: true, pladserM: 1, pladserK: 2, andre: 2600, spillere: ['102', '103'] })
            ],
            laas: ['101', '999'], ude: ['103', '104'],
            manuel: { 101: { niveau: 1500, alder: 'U13', koen: 'K', andet: 1 }, 102: { niveau: -5 }, x: { niveau: 1 } },
            ekstra: [{ id: '105', navn: '  Test  Spiller ' }, { id: '105', navn: 'igen' }, { id: 'nej', navn: 'x' }],
            sammen: [{ id: 'g1', spillere: ['101', '102', 'x'], ned: true, andet: 1 }, { id: 'g2', spillere: ['102', '104'] }, { id: 'nej', spillere: ['106', '107'] }]
        }
    });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.equal(g.body.version, 1);
    assert.equal(g.body.aendretAf, 'danneleder');

    const h = await hent(K.adminToken);
    assert.equal(h.status, 200);
    assert.deepEqual(h.body.data, {
        hold: [
            { id: 'h1', alder: 'U13', type: '4spillere', bogstav: 'B', faelles: false, spillere: ['101', '102'], pladser: 5 },
            // 102 står allerede på h1 — en spiller kan kun stå på ét hold
            { id: 'h2', alder: 'U13', type: '2+2', bogstav: 'B', faelles: true, spillere: ['103'], pladserM: 1, pladserK: 2, andre: 2600 }
        ],
        laas: ['101'], ude: ['104'],
        manuel: { 101: { niveau: 1500, alder: 'U13', koen: 'K' } },
        ekstra: [{ id: '105', navn: 'Test  Spiller' }],
        // 102 er allerede i g1 — en spiller kan kun være i én gruppe, og en gruppe på én er ingen gruppe
        sammen: [{ id: 'g1', spillere: ['101', '102'], ned: true }]
    });
});

test('holddannelse: to holdledere overskriver ikke hinanden', async () => {
    const gammel = await gem(K.adminToken, { data: { hold: [hold('h9')] }, version: 0 });
    assert.equal(gammel.status, 409, JSON.stringify(gammel.body));
    assert.equal(gammel.body.nu.version, 1);
    assert.equal(gammel.body.nu.data.hold.length, 2);

    const ny = await gem(K.adminToken, { data: { hold: [hold('h9')] }, version: 1 });
    assert.equal(ny.status, 200, JSON.stringify(ny.body));
    assert.equal(ny.body.version, 2);
    assert.equal((await gem(leder, { data: { hold: [] }, version: 1 })).status, 409);
    assert.equal((await gem(leder, { data: { hold: [] }, version: 1, tving: true })).status, 200);
    assert.deepEqual((await hent(leder)).body.data.hold, []);
});

test('holddannelse: planen hører til klubben og sæsonen', async () => {
    assert.equal((await gem(leder, { data: { hold: [hold('h1', { spillere: ['101'] })] }, version: 3 })).status, 200);
    assert.equal((await hent(anden.adminToken, anden.host)).body.data, null);
    assert.equal((await hent(leder, K.host, '2027')).body.data, null);
    assert.equal((await gem(anden.adminToken, { data: { hold: [] }, version: 0 }, anden.host)).status, 200);
    assert.equal((await hent(leder)).body.data.hold[0].spillere[0], '101');
});

test('holddannelse: to udgaver af samme sæson gemmes hver for sig', async () => {
    const sti = (udgave) => `/api/hold/holddannelse?saeson=2031${udgave ? `&udgave=${udgave}` : ''}`;
    const put = (body) => kald('/api/hold/holddannelse', { method: 'PUT', host: K.host, token: leder, body: { saeson: '2031', ...body } });
    assert.equal((await kald(sti(3), { host: K.host, token: leder })).status, 400);
    assert.equal((await put({ udgave: 3, data: { hold: [] }, version: 0 })).status, 400);

    const a = await put({ data: { hold: [hold('h1', { spillere: ['201'] })], navn: '  Fem   U13-hold ' }, version: 0 });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const b = await put({ udgave: 2, data: { hold: [hold('h1', { bogstav: 'C' }), hold('h2')], navn: 'x'.repeat(60) }, version: 0 });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.equal(b.body.version, 1);

    // Uden udgave er det udgave 1 — og de to rører ikke hinanden
    const a1 = await kald(sti(), { host: K.host, token: leder });
    const a2 = await kald(sti(1), { host: K.host, token: leder });
    const b1 = await kald(sti(2), { host: K.host, token: leder });
    assert.deepEqual(a1.body.data, a2.body.data);
    assert.equal(a1.body.data.navn, 'Fem   U13-hold');
    assert.equal(a1.body.data.hold.length, 1);
    assert.equal(b1.body.data.hold.length, 2);
    assert.equal(b1.body.data.navn.length, 40);

    const a3 = await put({ udgave: 1, data: { hold: [] }, version: 1 });
    assert.equal(a3.body.version, 2);
    assert.equal((await kald(sti(2), { host: K.host, token: leder })).body.version, 1);
});
