/**
 * hold.badmintonapp.dk: klubbens holdledere logger ind med klubbens egne
 * brugere (routes/hold.js, docs/hold-site.md). nginx sender kaldene hertil med
 * klubbens Host-header, så her kaldes de direkte på klubbens adresse.
 *  - klubbens navn er åbent (til login-siden), resten kræver login
 *  - side-rettigheden 'holdleder' (NULL = alle sider har den)
 *  - klubbens klub hos badmintonplayer.dk gemmes i klubbens egne indstillinger
 *  - en session fra én klub virker ikke i en anden
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, ADMIN_HOST } = require('./faelles');

let K, anden;

const mig = (token, host = K.host) => kald('/api/hold/mig', { host, token });
const saetKlub = (body, token = K.adminToken, host = K.host) => kald('/api/hold/bp-klub', { method: 'PUT', host, token, body });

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
});

test('klubbens navn er åbent, men kun på en klubs adresse', async () => {
    const r = await kald('/api/hold/klub', { host: K.host });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { subdomain: 'holdklub', navn: 'Holdklubben' });
    const a = await kald('/api/hold/klub', { host: ADMIN_HOST });
    assert.equal(a.status, 404);
});

test('uden login: 401', async () => {
    // null og ikke undefined: undefined ville give standardværdien (admins token)
    assert.equal((await mig(null)).status, 401);
    assert.equal((await saetKlub({ id: '1095', navn: 'Lyngby' }, null)).status, 401);
});

test('fuld adgang er også holdleder og ser sin klub', async () => {
    const r = await mig(K.adminToken);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.brugernavn, K.bruger);
    assert.deepEqual(r.body.klub, { subdomain: 'holdklub', navn: 'Holdklubben' });
    assert.equal(r.body.bpKlub, null);
});

test("'Holdleder' står blandt siderne på klubbens Brugere-side", async () => {
    const r = await kald('/api/club-admin/users', { host: K.host, token: K.adminToken });
    assert.equal(r.status, 200);
    assert.ok(r.body.sider.some(s => s.key === 'holdleder' && s.navn === 'Holdleder'));
});

test('en bruger uden holdleder afvises, en med kommer ind og kan vælge klub', async () => {
    const uden = await nyBruger('kunbaner', ['dashboard']);
    assert.equal((await mig(uden)).status, 403);
    assert.equal((await saetKlub({ id: '1095', navn: 'Lyngby' }, uden)).status, 403);

    const med = await nyBruger('holdleder1', ['holdleder']);
    const m = await mig(med);
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.equal(m.body.brugernavn, 'holdleder1');

    const s = await saetKlub({ id: 1095, navn: '  Lyngby  ' }, med);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual(s.body.bpKlub, { id: '1095', navn: 'Lyngby' });
    // gemt for hele klubben — den anden holdleder ser den
    assert.deepEqual((await mig(K.adminToken)).body.bpKlub, { id: '1095', navn: 'Lyngby' });
    // og kan skifte den
    assert.equal((await saetKlub({ id: '39', navn: 'Solrød Strand' })).status, 200);
    assert.deepEqual((await mig(med)).body.bpKlub, { id: '39', navn: 'Solrød Strand' });
});

test('ugyldig klub afvises', async () => {
    for (const body of [{}, { id: 'abc', navn: 'Lyngby' }, { id: '1095' }, { id: '1095', navn: 'x' }, { id: '1; DROP', navn: 'Lyngby' }]) {
        assert.equal((await saetKlub(body)).status, 400, JSON.stringify(body));
    }
});

test('en session fra én klub virker ikke i en anden', async () => {
    assert.ok([401, 403].includes((await mig(K.adminToken, anden.host)).status));
    assert.ok([401, 403].includes((await saetKlub({ id: '1', navn: 'Fremmed' }, K.adminToken, anden.host)).status));
    assert.equal((await mig(anden.adminToken, anden.host)).body.bpKlub, null);
});
