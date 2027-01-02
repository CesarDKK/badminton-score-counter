/**
 * Sider givet i hånden bliver, når en opgave fjernes (migration 106): en opgave tager kun
 * de sider med sig, som den selv gav. Navne er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, id = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const bruger = async (bid) => ok(await som('/api/club-admin/users')).brugere.find(b => b.id === bid);
const sider = async (bid) => [...((await bruger(bid)).page_permissions || [])].sort();
const opgave = (medlem, rolle, til) => som(`/api/club-admin/users/medlem/${medlem}/adgang`, 'PUT', { rolle, til });

before(async () => {
    K = await opretKlub('egnesider', 'Sideklubben');
    const sa = await superToken();
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['medlemmer', 'traening', 'betaling', 'dokumenter'] } }));
    id.ane = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Ane', efternavn: 'Friis', foedselsdato: '1990-03-03', mail: 'ane.friis@example.dk' })).id;
    id.bo = ok(await som('/api/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Friis', foedselsdato: '1988-03-03', mail: 'bo.friis@example.dk' })).id;
    id.aneB = ok(await som('/api/club-admin/users', 'POST', { username: 'ane', pagePermissions: ['fremmoede'], medlemId: id.ane })).bruger.id;
    id.boB = ok(await som('/api/club-admin/users', 'POST', { username: 'bo', pagePermissions: [], medlemId: id.bo })).bruger.id;
});

test('en side valgt i hånden bliver, når opgaven, der også giver den, fjernes', async () => {
    assert.deepEqual((await bruger(id.aneB)).egne_sider, ['fremmoede']);
    ok(await opgave(id.ane, 'traener', true));
    assert.deepEqual(await sider(id.aneB), ['dokumenter', 'fremmoede']);
    ok(await opgave(id.ane, 'traener', false));
    assert.deepEqual(await sider(id.aneB), ['fremmoede'], 'Fremmøde var givet i hånden, Dokumenter fulgte med opgaven');
});

test('uden sider i hånden tager opgaven alle sine sider med sig igen', async () => {
    ok(await opgave(id.bo, 'traener', true));
    assert.deepEqual(await sider(id.boB), ['dokumenter', 'fremmoede']);
    ok(await opgave(id.bo, 'traener', false));
    assert.deepEqual(await sider(id.boB), []);
});

test('en side givet på medlemmets fane Adgang eller på siden Brugere huskes som givet i hånden', async () => {
    ok(await som(`/api/club-admin/users/medlem/${id.bo}/adgang`, 'PUT', { side: 'traeningshold', til: true }));
    ok(await opgave(id.bo, 'holdadmin', true));
    ok(await opgave(id.bo, 'holdadmin', false));
    assert.deepEqual(await sider(id.boB), ['traeningshold'], 'Træningshold var givet i hånden før opgaven');
    // Fjernes siden i hånden, er den heller ikke "egen" mere
    ok(await som(`/api/club-admin/users/medlem/${id.bo}/adgang`, 'PUT', { side: 'traeningshold', til: false }));
    assert.deepEqual((await bruger(id.boB)).egne_sider, []);
    // På Brugere: Betaling krydses af, mens Træner giver Fremmøde og Dokumenter
    ok(await opgave(id.bo, 'traener', true));
    ok(await som(`/api/club-admin/users/${id.boB}`, 'PUT', { pagePermissions: ['fremmoede', 'dokumenter', 'betaling'] }));
    assert.deepEqual((await bruger(id.boB)).egne_sider, ['betaling'], 'kun den nye side er givet i hånden');
    ok(await opgave(id.bo, 'traener', false));
    assert.deepEqual(await sider(id.boB), ['betaling']);
});

test('en bruger med Medlemmer kan ikke give sig selv en opgave', async () => {
    ok(await som(`/api/club-admin/users/${id.aneB}`, 'PUT', { pagePermissions: ['medlemmer'] }));
    const b = ok(await som(`/api/club-admin/users/${id.aneB}/nulstil-kode`, 'POST'));
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'ane', password: b.midlertidigKode } }));
    const t = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token, body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-ane-1' } })).token;
    const ane = (sti, method, body) => kald(sti, { method, host: K.host, token: t, body });
    const r = await ane(`/api/medlemmer/${id.ane}/roller`, 'PUT', { roller: ['traener'] });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /egne opgaver/);
    // Andre medlemmers opgaver kan hun stadig rette
    ok(await ane(`/api/medlemmer/${id.bo}/roller`, 'PUT', { roller: ['frivillig'] }));
});
