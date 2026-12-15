/**
 * Holdleder, trin 4: holdledernes kontaktoplysninger og spillernes afbud
 * (routes/hold.js, migration 066, docs/hold-site.md).
 *  - kun en holdleder kan se og rette
 *  - holdlederne må rette hinandens kontaktoplysninger, men kun for klubbens holdledere
 *  - afbud hører til klubben og kan ikke slettes fra en anden klub
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub } = require('./faelles');

let K, anden, leder, leder2, kunBaner;

const hent = (token, host = K.host) => kald('/api/hold/opstillinger?saeson=2026', { host, token });
const kontakt = (token, body, host = K.host) => kald('/api/hold/kontakt', { method: 'PUT', host, token, body });
const afbud = (method, token, body, host = K.host) => kald('/api/hold/afbud', { method, host, token, body });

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
    K = await opretKlub('trinfireklub', 'Trin fire-klubben');
    anden = await opretKlub('andentrinfire', 'Anden trin fire-klub');
    leder = await nyBruger('fireleder', ['holdleder']);
    leder2 = await nyBruger('fireleder2', ['holdleder']);
    kunBaner = await nyBruger('firebaner', ['dashboard']);
});

test('kontakt: kun holdledere, og kun om klubbens holdledere', async () => {
    assert.equal((await kontakt(null, { navn: 'x' })).status, 401);
    assert.equal((await kontakt(kunBaner, { navn: 'x' })).status, 403);
    assert.equal((await kontakt(leder, { telefon: 'ring til mig' })).status, 400);
    assert.equal((await kontakt(leder, { mail: 'ikke-en-mail' })).status, 400);
    assert.equal((await kontakt(leder, { brugernavn: 'firebaner', navn: 'x' })).status, 400);

    const egen = await kontakt(leder, { navn: 'Test Leder', telefon: '12 34 56 78', mail: 'leder@eksempel.dk' });
    assert.equal(egen.status, 200, JSON.stringify(egen.body));
    assert.equal(egen.body.brugernavn, 'fireleder');
    // en anden holdleder må rette
    assert.equal((await kontakt(leder2, { brugernavn: 'fireleder', navn: 'Test Leder', telefon: '87 65 43 21', mail: '' })).status, 200);

    const alt = await hent(leder2);
    assert.equal(alt.status, 200);
    assert.deepEqual(alt.body.kontakter.fireleder, { navn: 'Test Leder', telefon: '87 65 43 21', mail: '' });
    assert.equal(alt.body.kontakter.firebaner, undefined);
    // tomme felter sletter rækken
    assert.equal((await kontakt(leder, { navn: '', telefon: '', mail: '' })).status, 200);
    assert.equal((await hent(leder)).body.kontakter.fireleder, undefined);
    // den anden klub ser intet
    assert.deepEqual((await hent(anden.adminToken, anden.host)).body.kontakter, {});
});

test('afbud: kræver valgt klub, gyldig periode og hører til klubben', async () => {
    const a = { saeson: '2026', spiller: '12345', navn: 'Opdigtet Spiller', fra: '2027-01-16', til: '2027-01-17', note: 'stævne' };
    assert.equal((await afbud('POST', null, a)).status, 401);
    assert.equal((await afbud('POST', kunBaner, a)).status, 403);
    assert.equal((await afbud('POST', leder, a)).status, 409);   // klubben er ikke valgt
    for (const k of [K, anden]) {
        assert.equal((await kald('/api/hold/bp-klub', { method: 'PUT', host: k.host, token: k.adminToken, body: { id: '1095', navn: 'Testklub' } })).status, 200);
    }
    assert.equal((await afbud('POST', leder, { ...a, til: '2027-01-10' })).status, 400);
    assert.equal((await afbud('POST', leder, { ...a, spiller: 'abc' })).status, 400);
    assert.equal((await afbud('POST', leder, { ...a, saeson: '' })).status, 400);

    const ny = await afbud('POST', leder, a);
    assert.equal(ny.status, 200, JSON.stringify(ny.body));
    assert.deepEqual({ ...ny.body.afbud, id: 0 }, { id: 0, spiller: '12345', navn: 'Opdigtet Spiller', fra: '2027-01-16', til: '2027-01-17', note: 'stævne', af: 'fireleder' });
    const enDag = await afbud('POST', leder2, { saeson: '2026', spiller: '777', navn: 'En Anden', fra: '2027-01-10' });
    assert.equal(enDag.body.afbud.til, '2027-01-10');

    const liste = (await hent(leder2)).body.afbud;
    assert.deepEqual(liste.map((x) => x.spiller), ['777', '12345']);   // ældste først
    // en anden klub — også med samme klub hos badmintonplayer.dk — ser dem ikke og kan ikke slette dem
    assert.deepEqual((await hent(anden.adminToken, anden.host)).body.afbud, []);
    assert.equal((await afbud('DELETE', anden.adminToken, { id: ny.body.afbud.id }, anden.host)).status, 200);
    assert.equal((await hent(leder)).body.afbud.length, 2);

    assert.equal((await afbud('DELETE', kunBaner, { id: ny.body.afbud.id })).status, 403);
    assert.equal((await afbud('DELETE', leder, { id: 'x' })).status, 400);
    assert.equal((await afbud('DELETE', leder2, { id: ny.body.afbud.id })).status, 200);
    assert.deepEqual((await hent(leder)).body.afbud.map((x) => x.spiller), ['777']);
});
