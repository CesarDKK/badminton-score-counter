/**
 * Holdleder, trin 3: holdets kalenderlink til spillere og forældre
 * (routes/hold.js, migration 065, docs/hold-site.md).
 *  - kun en holdleder kan lave, forny og stoppe linket
 *  - ét link pr. hold; fornyes det, dør det gamle
 *  - koden virker kun i klubben selv, og linket dør, når sæsonen er slut
 * Kampprogrammet kommer fra stats-backenden, som ikke kører i testen: den åbne
 * side svarer derfor 503 for et gyldigt link (og 200, hvis den kører).
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, rodQuery } = require('./faelles');

let K, anden, leder, kunBaner;
const HOLD = 'U13 Kalenderhold 1';

const link = (method, token, ekstra = {}, host = K.host) => kald('/api/hold/kalenderlink', { method, host, token, body: { saeson: '2026', hold: HOLD, ...ekstra } });
const aaben = (kode, host = K.host) => kald('/api/hold/kalender/' + kode, { host });
const gyldig = (s) => s === 200 || s === 503;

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
    K = await opretKlub('kalklub', 'Kalenderklubben');
    anden = await opretKlub('andenkalklub', 'Anden kalenderklub');
    leder = await nyBruger('kalleder', ['holdleder']);
    kunBaner = await nyBruger('kalbaner', ['dashboard']);
});

test('uden login, uden rettigheden eller uden valgt klub: intet link', async () => {
    assert.equal((await link('POST', null)).status, 401);
    assert.equal((await link('DELETE', null)).status, 401);
    assert.equal((await link('POST', kunBaner)).status, 403);
    assert.equal((await link('POST', leder)).status, 409);
    assert.equal((await kald('/api/hold/bp-klub', { method: 'PUT', host: K.host, token: K.adminToken, body: { id: '1095', navn: 'Testklub' } })).status, 200);
    assert.equal((await link('POST', leder, { hold: '' })).status, 400);
    assert.equal((await link('POST', leder, { saeson: 'x' })).status, 400);
    // en sæson, der er slut
    assert.equal((await link('POST', leder, { saeson: '2020' })).status, 409);
});

test('ét link pr. hold, og det står i holdledernes liste', async () => {
    const a = await link('POST', leder);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const kode = a.body.kalender.kode;
    assert.match(kode, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(a.body.kalender.udloeber.slice(0, 10), '2027-07-31');
    assert.equal((await link('POST', K.adminToken)).body.kalender.kode, kode);
    const liste = await kald('/api/hold/opstillinger?saeson=2026', { host: K.host, token: leder });
    assert.equal(liste.body.hold[HOLD].kalender.kode, kode);
    assert.ok(gyldig((await aaben(kode)).status));
});

test('koden virker kun i klubben selv, og gæt giver 404', async () => {
    const kode = (await link('POST', leder)).body.kalender.kode;
    assert.equal((await aaben(kode, anden.host)).status, 404);
    assert.equal((await aaben('x'.repeat(43))).status, 404);
    assert.equal((await aaben('kort')).status, 404);
});

test('forny giver et nyt link, og det gamle dør', async () => {
    const gammel = (await link('POST', leder)).body.kalender.kode;
    const ny = await link('POST', leder, { forny: true });
    assert.equal(ny.status, 200, JSON.stringify(ny.body));
    assert.notEqual(ny.body.kalender.kode, gammel);
    assert.equal((await aaben(gammel)).status, 404);
    assert.ok(gyldig((await aaben(ny.body.kalender.kode)).status));
});

test('linket dør, når sæsonen er slut, og når delingen stoppes', async () => {
    const kode = (await link('POST', leder)).body.kalender.kode;
    await rodQuery(K.db, 'UPDATE hold_kalenderlinks SET udloeber = NOW() - INTERVAL 1 MINUTE WHERE kode = ?', [kode]);
    assert.equal((await aaben(kode)).status, 404);
    const liste = await kald('/api/hold/opstillinger?saeson=2026', { host: K.host, token: leder });
    assert.equal((liste.body.hold[HOLD] || {}).kalender, undefined);
    // delt igen: samme kode, frist sæsonen ud
    const igen = await link('POST', leder);
    assert.equal(igen.body.kalender.kode, kode);
    assert.ok(gyldig((await aaben(kode)).status));
    assert.equal((await link('DELETE', leder)).status, 200);
    assert.equal((await aaben(kode)).status, 404);
});

test('kalender-abonnementet følger linket: ukendt og stoppet kode giver 404, og svaret røber intet', async () => {
    const kode = (await link('POST', leder)).body.kalender.kode;
    // Uden kampdata svares 503, så telefonen beholder det, den har
    const r = await kald(`/api/hold/kalender/${kode}.ics`, { host: K.host });
    assert.ok([200, 503].includes(r.status), String(r.status));
    assert.equal((await kald(`/api/hold/kalender/${kode}.ics`, { host: anden.host })).status, 404);
    assert.equal((await kald(`/api/hold/kalender/${'x'.repeat(43)}.ics`, { host: K.host })).status, 404);
    await link('DELETE', leder);
    assert.equal((await kald(`/api/hold/kalender/${kode}.ics`, { host: K.host })).status, 404);
});
