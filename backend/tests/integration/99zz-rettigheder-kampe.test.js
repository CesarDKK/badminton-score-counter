/**
 * Baner og kampe gennem serveren: en klubbruger, der kun har sider fra klubstyringen
 * (fx en træner med Fremmøde), kan ikke ændre en bane eller en kamp. Den, der har en
 * side om kampe, kan som før, og det kan klubbens admin også. Navne er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K;
after(() => require('../../config/tenantPools').closeAll());
const som = (token) => (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };

async function bruger(navn, sider) {
    const b = ok(await som(K.adminToken)('/api/club-admin/users', 'POST', { username: navn, pagePermissions: sider }));
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: navn, password: b.midlertidigKode } }));
    return ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token, body: { currentPassword: b.midlertidigKode, newPassword: `egen-kode-${navn}` } })).token;
}

before(async () => {
    K = await opretKlub('kampret', 'Rettighedsklubben');
    const sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['traening', 'medlemmer'] } }));
});

test('kun sider fra klubstyringen: baner og kampe kan læses, men ikke ændres', async () => {
    const t = som(await bruger('traener', ['fremmoede', 'dokumenter']));
    const nej = async (r) => { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.match(r.body.error, /baner og kampe/); };
    await nej(await t('/api/courts/1', 'PUT', { isActive: true }));
    await nej(await t('/api/courts/1/u9', 'PUT', { delt: true }));
    await nej(await t('/api/game-states/1', 'PUT', {}));
    await nej(await t('/api/game-states/1', 'DELETE'));
    await nej(await t('/api/game-states/1/result', 'POST', {}));
    await nej(await t('/api/match-history', 'POST', { courtId: 1 }));
    await nej(await t('/api/ur/kode'));
    assert.equal((await t('/api/courts')).status, 200, 'banerne kan stadig læses');
    // En ny bruger uden nogen sider kan heller ikke
    await nej(await som(await bruger('tom', []))('/api/courts/1', 'PUT', { isActive: true }));
});

test('med en side om kampe, eller som klubbens admin, virker det som før', async () => {
    for (const token of [await bruger('holdleder', ['holdleder']), await bruger('kamp', ['holdkamp', 'fremmoede']), K.adminToken]) {
        const r = await som(token)('/api/courts/1', 'PUT', { isActive: true });
        assert.notEqual(r.status, 403, JSON.stringify(r.body));
        assert.notEqual((await som(token)('/api/game-states/1', 'DELETE')).status, 403);
    }
});
