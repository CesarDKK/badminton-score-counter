/**
 * Placeringsudtrækket i super-admin (routes/superPlaceringer.js). Selve
 * hentningen ligger hos stats-backenden, som ikke kører i denne opstilling —
 * her prøves låsen: kun super-admin kommer igennem, og ugyldige id'er når
 * aldrig videre.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald: raat, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

// Super-admin bor på admin-værten
const kald = (sti, valg = {}) => raat(sti, { host: ADMIN_HOST, ...valg });

const P = '/api/super-admin/placeringer';
let K, token;

before(async () => {
    K = await opretKlub('placeringsklub', 'Placeringsklubben');
    token = await superToken();
});

test('placeringer: kræver super-admin — hverken uden login eller som klub-admin', async () => {
    for (const sti of ['/liste', '/klubber?q=Lyngby', '/job/j1', '/fil/1095-20260801-20261201']) {
        assert.equal((await kald(P + sti)).status, 401, sti);
        assert.ok([401, 403].includes((await kald(P + sti, { token: K.adminToken })).status), sti + ' med klub-token');
    }
    const start = { method: 'POST', body: { clubId: '1095', clubName: 'Lyngby', fra: '2026-08-01', til: '2026-09-01' } };
    assert.equal((await kald(P + '/start', start)).status, 401);
    assert.ok([401, 403].includes((await kald(P + '/start', { ...start, token: K.adminToken })).status));
});

test('placeringer: ugyldige id\'er og for korte søgninger afvises her', async () => {
    assert.equal((await kald(P + '/job/ikke-et-job', { token })).status, 404);
    assert.equal((await kald(P + '/fil/ikke-et-id', { token })).status, 404);
    assert.equal((await kald(P + '/fil/ikke-et-id', { method: 'DELETE', token })).status, 404);
    assert.equal((await kald(P + '/klubber?q=L', { token })).status, 400);
});

test('placeringer: svarer stats-backenden ikke, får super-admin en forståelig fejl', async () => {
    const r = await kald(P + '/liste', { token });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /Statistik-tjenesten svarer ikke/);
});
