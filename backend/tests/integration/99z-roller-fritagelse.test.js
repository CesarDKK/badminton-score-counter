/**
 * Roller, adgang og fritagelse på medlemmet gennem databasen: rollen giver ikke
 * adgang, login gives og kobles fra medlemmet, trænere uden login på et hold, og
 * fritaget for kontingent hos kassereren. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant, closeAll } = require('../../config/tenantPools');
const { transaktion } = require('../../config/database');

let K, sa;
const M = {}, H = {};
after(async () => { await closeAll(); await require('../../config/masterDatabase').pool.end().catch(() => {}); });
const som = (token = K.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const db = (sql, v) => rodQuery(K.db, sql, v);
const medlem = async (navn) => ok(await som()('/api/medlemmer')).medlemmer.find(m => m.fornavn === navn);
const krav = async (navn, hold) => ok(await som()('/api/betaling')).krav.find(k => k.navn.startsWith(navn) && k.hold_navn === hold);
const fritag = (navn, body) => som()(`/api/betaling/fritagelse/${M[navn]}`, body ? 'PUT' : 'DELETE', body);
const nytHold = async (navn, pris) => ok(await som()('/api/traening/hold', 'POST', { navn, gruppe: 'ungdom', pris, rabat: true, tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }] })).id;

// Ny bruger, der har valgt sin egen kode → token
async function login(navn, kode) {
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: kode } }));
    ok(await som(l.token)('/api/club-admin/password', 'PUT', { currentPassword: kode, newPassword: 'egen-kode-' + navn }));
    return ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: 'egen-kode-' + navn } })).token;
}

before(async () => {
    K = await opretKlub('roller', 'Rolleklubben');
    sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['medlemmer', 'traening', 'betaling', 'boerneattester'] } }));
    for (const [fornavn, mere] of [['Tea', { roller: ['traener', 'x'] }], ['Udo', { type: 'udefra', roller: ['traener'] }], ['Sif', {}]]) {
        M[fornavn] = ok(await som()('/api/medlemmer', 'POST', { fornavn, efternavn: 'Prøve', foedselsdato: '1990-05-05', ...mere })).id;
    }
    H.a = await nytHold('A', 1000);
    H.b = await nytHold('B', 800);
});

test('roller gemmes, og en rettelse uden roller rører dem ikke', async () => {
    assert.deepEqual([(await medlem('Tea')).roller, (await medlem('Udo')).type, (await medlem('Sif')).roller], [['traener'], 'udefra', []]);
    ok(await som()(`/api/medlemmer/${M.Tea}`, 'PUT', { fornavn: 'Tea', efternavn: 'Prøve', foedselsdato: '1990-05-05' }));
    assert.deepEqual((await medlem('Tea')).roller, ['traener']);
    ok(await som()(`/api/medlemmer/${M.Sif}`, 'PUT', { fornavn: 'Sif', efternavn: 'Prøve', foedselsdato: '1990-05-05', roller: ['holdleder', 'frivillig'] }));
    assert.deepEqual((await medlem('Sif')).roller, ['holdleder', 'frivillig']);
    // Frivillige i medlemstallene: Tea og Udo (udefra) er trænere, Sif er holdleder og frivillig
    const fr = async () => ok(await som()('/api/medlemmer/medlemstal')).frivillige;
    let f = await fr();
    assert.deepEqual([f.antal, ...f.grupper.map(g => g.ialt)], [3, 0, 3, 1, 0]);
    ok(await som()(`/api/medlemmer/${M.Sif}`, 'PUT', { fornavn: 'Sif', efternavn: 'Prøve', foedselsdato: '1990-05-05', roller: ['holdleder', 'frivillig', 'loennet'] }));
    f = await fr();
    assert.deepEqual([f.antal, f.loen.map(m => m.id)], [2, [M.Sif]]);
    ok(await som()(`/api/medlemmer/${M.Sif}`, 'PUT', { fornavn: 'Sif', efternavn: 'Prøve', foedselsdato: '1990-05-05', roller: ['holdleder', 'frivillig'] }));
});

test('trænere uden login: på holdet, og flytter med, når de får et login', async () => {
    const t = ok(await som()('/api/traening'));
    assert.deepEqual(t.personer.filter(p => p.medlem_id).map(p => [p.navn, p.bruger_id, p.rolle]).sort(), [['Tea Prøve', null, true], ['Udo Prøve', null, true]]);
    assert.ok(!ok(await som()('/api/traening/medlemmer')).some(m => m.id === M.Udo), 'ikke medlem: kan ikke være spiller');
    ok(await som()(`/api/traening/hold/${H.a}`, 'PUT', { navn: 'A', gruppe: 'ungdom', pris: 1000, rabat: true, tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }], traenere: [], medlemstraenere: [M.Tea, 99999] }));
    assert.deepEqual(ok(await som()('/api/traening')).hold.find(h => h.id === H.a).medlemstraenere, [M.Tea]);

    const ny = ok(await som()('/api/club-admin/users', 'POST', { username: 'tea.p', pagePermissions: ['fremmoede'], medlemId: M.Tea }));
    assert.deepEqual((await medlem('Tea')).bruger, { id: ny.bruger.id, navn: 'tea.p', adgang: true });
    const h = ok(await som()('/api/traening')).hold.find(x => x.id === H.a);
    assert.deepEqual([h.traenere, h.medlemstraenere], [[ny.bruger.id], []]);
    assert.deepEqual(ok(await som()('/api/club-admin/users')).brugere.find(b => b.username === 'tea.p').medlem, { id: M.Tea, navn: 'Tea Prøve', udmeldt: false });

    // Kun de sider, der blev valgt: rollen giver ikke mere
    const token = await login('tea.p', ny.midlertidigKode);
    assert.deepEqual(ok(await som(token)('/api/traening')).hold.map(x => x.navn), ['A'], 'kun sit eget hold');
    for (const sti of ['/api/medlemmer', '/api/betaling', '/api/club-admin/users', `/api/betaling/fritagelse/${M.Tea}`]) assert.equal((await som(token)(sti)).status, 403, sti);
    assert.equal((await som(token)(`/api/club-admin/users/medlem/${M.Tea}`, 'PUT', { brugerId: null })).status, 403);

    // Loginnet slettes: Tea er stadig træner på holdet
    ok(await som()(`/api/club-admin/users/${ny.bruger.id}`, 'DELETE'));
    assert.equal((await medlem('Tea')).bruger, null);
    assert.deepEqual(ok(await som()('/api/traening')).hold.find(x => x.id === H.a).medlemstraenere, [M.Tea]);
});

test('kobling: højst ét medlem pr. bruger, og siden Medlemmer skal til', async () => {
    const b = ok(await som()('/api/club-admin/users', 'POST', { username: 'sif', pagePermissions: ['holdkamp', 'users'] }));
    ok(await som()(`/api/club-admin/users/medlem/${M.Sif}`, 'PUT', { brugerId: b.bruger.id }));
    assert.equal((await som()(`/api/club-admin/users/medlem/${M.Tea}`, 'PUT', { brugerId: b.bruger.id })).status, 409);
    assert.equal((await som()('/api/club-admin/users', 'POST', { username: 'sif2', pagePermissions: ['holdkamp'], medlemId: M.Sif })).status, 409);
    assert.ok(!ok(await som()('/api/club-admin/users')).brugere.some(x => x.username === 'sif2'), 'brugeren oprettes ikke halvt');
    assert.equal((await som()(`/api/club-admin/users/medlem/${M.Sif}`, 'PUT', { brugerId: 99999 })).status, 404);
    const token = await login('sif', b.midlertidigKode);
    assert.equal((await som(token)(`/api/club-admin/users/medlem/${M.Sif}`, 'PUT', { brugerId: null })).status, 403, 'har Brugere, men ikke Medlemmer');
    ok(await som()(`/api/club-admin/users/medlem/${M.Sif}`, 'PUT', { brugerId: null }));
    assert.equal((await medlem('Sif')).bruger, null);
    ok(await som(token)('/api/club-admin/users'));   // adgangen er den samme
});

test('fritaget for ét hold: intet at betale dér, og det andet hold bliver ikke dyrere', async () => {
    for (const h of [H.a, H.b]) ok(await som()(`/api/traening/hold/${h}/spillere`, 'POST', { medlem_id: M.Sif }));
    assert.deepEqual([(await krav('Sif', 'A')).rest, (await krav('Sif', 'B')).rest], [1000, 400]);
    const f = ok(await som()(`/api/betaling/fritagelse/${M.Sif}`));
    assert.deepEqual([f.navn, f.fritagelse, f.hold.map(h => [h.navn, h.pris])], ['Sif Prøve', null, [['A', 1000], ['B', 800]]]);
    ok(await fritag('Sif', { aarsag: 'frivillig', hold: [H.a] }));
    const [a, b] = [await krav('Sif', 'A'), await krav('Sif', 'B')];
    assert.deepEqual([a.rest, a.fritaget, a.fritagetKr, b.rest, b.fritaget], [0, 'frivillig', 1000, 400, null]);
    assert.deepEqual([(await medlem('Sif')).fritaget, (await medlem('Sif')).mangler], ['hold', 400]);
    assert.equal((await fritag('Sif', { aarsag: 'frivillig', hold: [99999] })).status, 400);
    assert.equal((await fritag('Sif', { aarsag: 'syg', hold: 'alle' })).status, 400);
});

test('fritaget for alt: betalingen står, til kassereren betaler tilbage, og det kan fjernes igen', async () => {
    const b = await krav('Sif', 'B');
    ok(await som()(`/api/betaling/krav/${b.id}/betalt`, 'POST', {}));
    ok(await fritag('Sif', { aarsag: 'aeresmedlem', hold: 'alle', til: null }));
    assert.deepEqual(ok(await som()(`/api/betaling/fritagelse/${M.Sif}`)).fritagelse, { aarsag: 'aeresmedlem', hold: 'alle', til: null });
    let k = await krav('Sif', 'B');
    assert.deepEqual([k.betalt, k.rest, k.fritaget], [400, 0, 'aeresmedlem']);
    const a = await krav('Sif', 'A');
    assert.equal((await som()(`/api/betaling/krav/${a.id}/tilbage`, 'POST', {})).status, 400, 'intet betalt');
    ok(await som()(`/api/betaling/krav/${b.id}/tilbage`, 'POST', {}));
    k = await krav('Sif', 'B');
    assert.deepEqual([k.tilbagebetalt, k.pris, k.rest], [400, 0, 0]);
    assert.equal((await db('SELECT SUM(beloeb) AS n FROM betalingskrav_poster WHERE krav_id = ?', [b.id]))[0].n * 1, 0, 'regnskabet går op');

    ok(await fritag('Sif'));
    assert.deepEqual([(await krav('Sif', 'A')).rest, (await krav('Sif', 'B')).rest, (await medlem('Sif')).fritaget], [1000, 400, null]);
});

test('børneattest: en træner uden login foreslås', async () => {
    const [admin] = await db('SELECT id FROM club_admins ORDER BY id LIMIT 1');
    ok(await som()('/api/club-admin/users/boerneattester', 'PUT', { brugere: [admin.id] }));
    assert.match(JSON.stringify(ok(await som()('/api/boerneattester')).forslag), /Tea Prøve/);
});

test('udmeldt og sletning: fritagelsen løber ud, og roller og kobling følger fristerne', async () => {
    ok(await fritag('Tea', { aarsag: 'traener', hold: 'alle', til: null }));
    ok(await som()(`/api/medlemmer/${M.Tea}/udmeld`, 'POST', { udmeldt: true }));
    const [r] = await db('SELECT til_saeson FROM medlem_fritagelser WHERE medlem_id = ?', [M.Tea]);
    assert.match(r.til_saeson, /^\d{4}\/\d{2}$/);
    const antal = async (t, id) => (await db(`SELECT COUNT(*) AS n FROM ${t} WHERE medlem_id = ?`, [id]))[0].n;
    const ryd = (dag) => runWithTenant(K.db, () => transaktion(({ query: q }) => require('../../config/medlemSletning').ryd(q, dag)));
    await db("UPDATE medlemmer SET udmeldt = '2026-06-01' WHERE id = ?", [M.Tea]);
    await db("UPDATE medlem_fritagelser SET til_saeson = '2025/26' WHERE medlem_id = ?", [M.Tea]);
    await ryd('2029-05-31');
    assert.deepEqual([await antal('medlem_roller', M.Tea), await antal('medlem_fritagelser', M.Tea)], [1, 1]);
    await ryd('2029-07-01');
    assert.deepEqual([await antal('medlem_roller', M.Tea), await antal('medlem_fritagelser', M.Tea), await antal('medlem_roller', M.Udo)], [0, 0, 1]);
    ok(await som()(`/api/medlemmer/${M.Udo}`, 'DELETE'));
    assert.equal(await antal('medlem_roller', M.Udo), 0);
});
