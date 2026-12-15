/**
 * Hvilke nyheder en bruger har set (routes/clubAdmin.js, migration 067).
 *  - gemmes på brugeren, ikke i browseren: en ny browser ser de samme som set
 *  - hver bruger har sin egen liste, og listen kun vokser
 *  - uden login afvises kaldet, og en ugyldig liste gemmes ikke
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, superToken } = require('./faelles');

let K, anden;
const hent = (token, host = K.host) => kald('/api/club-admin/nyheder-set', { host, token });
const gem = (token, ids, host = K.host) => kald('/api/club-admin/nyheder-set', { method: 'PUT', host, token, body: { ids } });

before(async () => {
    K = await opretKlub('nyhedsklub', 'Nyhedsklubben');
    anden = await opretKlub('andennyhedsklub', 'Anden nyhedsklub');
});

test('nyheder set: tom fra start, gemmes på brugeren og lægges sammen', async () => {
    const foer = await hent(K.adminToken);
    assert.equal(foer.status, 200);
    assert.deepEqual(foer.body, { gemmes: true, ids: [] });

    assert.deepEqual((await gem(K.adminToken, ['brugere', 'tv-vejledning-pc-pi'])).body, { gemmes: true, ids: ['brugere', 'tv-vejledning-pc-pi'] });
    assert.deepEqual((await gem(K.adminToken, ['brugere', 'ny-ting'])).body.ids, ['brugere', 'tv-vejledning-pc-pi', 'ny-ting']);

    // "En ny browser": et nyt login med samme bruger ser det samme
    const l = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: K.bruger, password: K.kode } });
    assert.equal(l.status, 200);
    assert.deepEqual((await hent(l.body.token)).body.ids, ['brugere', 'tv-vejledning-pc-pi', 'ny-ting']);
});

test('nyheder set: hver bruger og hver klub har sin egen liste', async () => {
    const o = await kald('/api/club-admin/users', { method: 'POST', host: K.host, token: K.adminToken, body: { username: 'kollega', pagePermissions: ['courts'] } });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const l = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'kollega', password: o.body.midlertidigKode } });
    const s = await kald('/api/club-admin/password', {
        method: 'PUT', host: K.host, token: l.body.token, body: { currentPassword: o.body.midlertidigKode, newPassword: 'egen-kode-kollega' }
    });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual((await hent(s.body.token)).body, { gemmes: true, ids: [] });
    assert.deepEqual((await hent(anden.adminToken, anden.host)).body, { gemmes: true, ids: [] });
});

test('nyheder set: uden login, med en anden klubs token og med ugyldig liste', async () => {
    assert.equal((await hent(null)).status, 401);
    assert.equal((await gem(null, ['brugere'])).status, 401);
    assert.equal((await hent(anden.adminToken)).status, 403);
    for (const ids of [null, 'brugere', ['Ikke Gyldig'], [42], ['a'.repeat(81)]]) {
        assert.equal((await gem(K.adminToken, ids)).status, 400, JSON.stringify(ids));
    }
    assert.equal((await hent(K.adminToken)).body.ids.length, 3);
});

test('nyheder set: super-admin har ingen bruger i klubben — intet gemmes', async () => {
    const token = await superToken();
    const r = await gem(token, ['brugere']);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { gemmes: false, ids: [] });
    assert.deepEqual((await hent(token)).body, { gemmes: false, ids: [] });
});
