/**
 * Turneringstilstand og QR-kode, der følger turneringen (migration 071,
 * config/turneringSkaerme.js), gennem API og database.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub } = require('./faelles');

let K, lederToken, tvToken;
const admin = (sti, method = 'GET', body, token = K.adminToken) => kald(sti, { method, host: K.host, token, body });
const skaerme = async () => {
    const r = await admin('/api/settings');
    assert.equal(r.status, 200);
    return { tilstand: r.body.showResetButton === false, qr: r.body.hideTvQr !== true };
};
const TIL = { tilstand: true, visQr: true };
const dag = (om) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date(Date.now() + om * 86400000));
async function opret(navn, valg) {
    const r = await admin('/api/tournaments', 'POST', { name: navn, skaerme: valg });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function importer(navn, plannedAt, valg) {
    const r = await admin('/api/tournaments/import', 'POST', {
        name: navn, skaerme: valg, matches: [{ label: 'U13 HS', side1Player1: 'Anna', side2Player1: 'Berit', plannedAt }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
const afslut = (id) => admin(`/api/tournaments/${id}/finish`, 'PUT', {});
const slet = (id) => admin(`/api/tournaments/${id}`, 'DELETE');

async function bruger(navn, pagePermissions) {
    const o = await admin('/api/club-admin/users', 'POST', { username: navn, pagePermissions });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const l = await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: o.body.midlertidigKode } });
    const s = await admin('/api/club-admin/password', 'PUT', { currentPassword: o.body.midlertidigKode, newPassword: 'egen-kode-' + navn }, l.body.token);
    return s.body.token;
}

before(async () => {
    K = await opretKlub('tilstand', 'Tilstandsklub');
    lederToken = await bruger('turnleder', ['tournament']);
    tvToken = await bruger('tvansvarlig', ['sponsor']);
});

test('oprettes en turnering, slås den til; QR-koden bliver; afsluttes den, slås den fra', async () => {
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
    const t = await opret('Stævne', TIL);
    assert.deepEqual(t.skaerme, { tilstand: true, qr: true, venter: null });
    assert.deepEqual(await skaerme(), { tilstand: true, qr: true });
    const [a] = (await admin('/api/tournaments/active')).body;
    assert.deepEqual(a.skaerme, { tilstand: true, qr: true, venter: null, venterQr: true, foelger: true });
    assert.equal((await afslut(t.id)).body.tilstandSlaaetFra, true);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
    // En gang til: den er ikke aktiv mere, så intet røres
    await admin('/api/settings/reset-button', 'PUT', { showResetButton: false });
    assert.equal((await afslut(t.id)).body.tilstandSlaaetFra, false);
    assert.equal((await slet(t.id)).body.tilstandSlaaetFra, false);
    assert.equal((await skaerme()).tilstand, true);
    await admin('/api/settings/reset-button', 'PUT', { showResetButton: true });
});

test('QR skjult under turneringen kommer igen, når den slettes', async () => {
    const t = await opret('Uden QR', { tilstand: true, visQr: false });
    assert.deepEqual(await skaerme(), { tilstand: true, qr: false });
    assert.equal((await slet(t.id)).body.tilstandSlaaetFra, true);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
});

test('klubben har selv skjult QR-koden: den bliver skjult bagefter — og uden valg også imens', async () => {
    await admin('/api/settings/tv-qr', 'PUT', { hideTvQr: true });
    const a = await opret('QR vises kun nu', TIL);
    assert.deepEqual(await skaerme(), { tilstand: true, qr: true });
    await afslut(a.id);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: false });
    const b = await opret('Intet QR-valg', { tilstand: true });
    assert.deepEqual(await skaerme(), { tilstand: true, qr: false });
    await slet(b.id);
    await admin('/api/settings/tv-qr', 'PUT', { hideTvQr: false });
});

test('ændrer klubben QR-koden i Indstillinger undervejs, gælder det også bagefter', async () => {
    const t = await opret('Skiftet undervejs', { tilstand: true, visQr: false });
    await admin('/api/settings/tv-qr', 'PUT', { hideTvQr: false });
    await admin('/api/settings/tv-qr', 'PUT', { hideTvQr: true });
    await afslut(t.id);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: false });
    await admin('/api/settings/tv-qr', 'PUT', { hideTvQr: false });
});

test('sagt nej (eller en gammel admin-side uden valget): intet røres', async () => {
    const a = await opret('Nej tak', { tilstand: false, visQr: false });
    const b = await opret('Uden valg', undefined);
    assert.equal(a.skaerme, null);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
    await slet(a.id); await slet(b.id);
});

test('to turneringer: først når den sidste slutter, slås den fra', async () => {
    const a = await opret('A', TIL), b = await opret('B', TIL);
    assert.equal((await afslut(a.id)).body.tilstandSlaaetFra, false);
    assert.equal((await skaerme()).tilstand, true);
    assert.equal((await slet(b.id)).body.tilstandSlaaetFra, true);
    assert.equal((await skaerme()).tilstand, false);
});

test('kontrolcenteret: slå fra og til — også uden adgang til Indstillinger, men ikke uden Turnering', async () => {
    const t = await opret('Kontrolcenter', TIL);
    const saet = (body, token) => admin('/api/tournaments/skaerme', 'PUT', body, token);
    assert.equal((await saet({ tilstand: false, visQr: true }, tvToken)).status, 403);
    assert.equal((await kald('/api/tournaments/skaerme', { method: 'PUT', host: K.host, body: TIL })).status, 401);
    assert.equal((await saet({ tilstand: 'ja' }, lederToken)).status, 400);
    let r = await saet({ tilstand: true, visQr: false }, lederToken);
    assert.deepEqual(r.body.skaerme, { tilstand: true, qr: false, venter: null });
    r = await saet({ tilstand: false, visQr: false }, lederToken);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
    r = await saet({ tilstand: true, visQr: true, nu: true }, lederToken);
    assert.deepEqual(await skaerme(), { tilstand: true, qr: true });
    await afslut(t.id);
    assert.equal((await skaerme()).tilstand, false);
    assert.equal((await saet(TIL, lederToken)).status, 409);
});

test('importeret i forvejen: venter til dagen for første kamp, men kan slås til med det samme', async () => {
    const om3 = dag(3);
    const t = await importer('På lørdag', `${om3} 09:00`, { tilstand: true, visQr: false });
    assert.deepEqual(t.skaerme, { tilstand: false, qr: true, venter: om3 });
    const [a] = (await admin('/api/tournaments/active')).body;
    assert.deepEqual(a.skaerme, { tilstand: false, qr: true, venter: om3, venterQr: false, foelger: false });
    // QR-valget kan ændres, mens den venter, uden at noget slås til
    const v = await admin('/api/tournaments/skaerme', 'PUT', { tilstand: true, visQr: true }, lederToken);
    assert.equal(v.body.skaerme.venter, om3);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
    const nu = await admin('/api/tournaments/skaerme', 'PUT', { tilstand: true, visQr: true, nu: true }, lederToken);
    assert.deepEqual(nu.body.skaerme, { tilstand: true, qr: true, venter: null });
    await slet(t.id);
    assert.equal((await skaerme()).tilstand, false);

    const idag = await importer('I dag', `${dag(0)} 09:00`, TIL);
    assert.equal(idag.skaerme.tilstand, true);
    await slet(idag.id);
});

test('scheduleren slår den til på første kampdag — og fra, når en testturnering slettes', async () => {
    const t = await importer('Om to dage', `${dag(2)} 09:00`, { tilstand: true, visQr: false });
    const { runWithTenant } = require('../../config/tenantPools');
    const { runTournamentAutoSync } = require('../../routes/tournaments');
    const koer = (om) => runWithTenant(K.db, () => runTournamentAutoSync(K.db, new Date(Date.now() + om * 86400000)));
    await koer(1);
    assert.equal((await skaerme()).tilstand, false);
    await koer(2);
    assert.deepEqual(await skaerme(), { tilstand: true, qr: false });

    // Gør den til en testturnering fra i går: slettes og rydder op efter sig
    const tt = require('../../config/testTurnering');
    const id = tt.nytId({ startOmMin: 0, nu: Date.now() - 25 * 3600000 });
    await rodQuery(K.db, 'UPDATE tournaments SET source_tournament_id = ? WHERE id = ?', [id, t.id]);
    await koer(0);
    assert.equal((await rodQuery(K.db, 'SELECT id FROM tournaments WHERE id = ?', [t.id])).length, 0);
    assert.deepEqual(await skaerme(), { tilstand: false, qr: true });
});

// Kaldet til scheduleren går uden om HTTP og åbner sin egen pulje — ellers slutter kørslen aldrig
after(async () => {
    await require('../../config/tenantPools').closeAll().catch(() => {});
    await require('../../config/database').closeAll().catch(() => {});
});

test('en holdkamp rører ikke turneringstilstanden', () => {
    const fs = require('fs'), path = require('path');
    const kilde = fs.readFileSync(path.join(__dirname, '../../routes/teamMatches.js'), 'utf8');
    assert.doesNotMatch(kilde, /turneringSkaerme|show_reset_button/);
});

test('TV\'et tager en vist QR-kode ned, når den slås fra', () => {
    const fs = require('fs'), path = require('path');
    const tv = fs.readFileSync(path.join(__dirname, '../../../frontend/tv-script-v3.js'), 'utf8');
    assert.match(tv, /if \(!qrCounterEnabled\) \{ hideQrCounter\(\); return; \}/);
});
