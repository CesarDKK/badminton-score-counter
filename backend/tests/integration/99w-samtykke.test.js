/**
 * Samtykke til billeder gennem databasen: slået fra findes det ikke, hver familie
 * svarer kun for sine egne, og klubben kan vise hvem, hvornår og hvilken tekst.
 * Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, sa, alma, ida, hans, mette, ole, fremmed;
after(() => require('../../config/tenantPools').closeAll());
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const klub = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ms = (token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: K.host, token, body });
const kontakt = (dele) => kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const svar = (token, id, s, version = 1) => ms(token)(`/medlemmer/${id}/samtykke`, 'POST', { svar: s, version });
const paaListen = async (id) => ok(await klub('/api/medlemmer')).medlemmer.find(m => m.id === id).samtykke;
const paaMinSide = async (token, id) => ok(await ms(token)('/')).medlemmer.find(m => m.id === id).samtykke;

async function login(mail, navn) {
    ok(await ms()('/kode', 'POST', { mail }));
    const m = fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.til === mail).pop();
    const token = ok(await ms()('/adgangskode', 'POST', { mail, kode: m.tekst.match(/\b(\d{6})\b/)[1], adgangskode: 'en-god-kode-123' })).token;
    ok(await ms(token)('/profil', 'PUT', { navn, telefon: '' }));
    return token;
}

before(async () => {
    K = await opretKlub('samtykke', 'Billedklubben');
    sa = await superToken();
    ok(await kontakt(['minside', 'traening']));
    const aar = new Date().getFullYear();
    alma = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: `${aar - 9}-01-01`,
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette.s@example.dk' }, { navn: 'Ole Holm', mail: 'ole.s@example.dk' }] } })).id;
    const familie = ok(await klub('/api/medlemmer')).familier[0];
    ida = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Ida', efternavn: 'Holm', foedselsdato: `${aar - 17}-01-01`, familie })).id;
    hans = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Hans', efternavn: 'Lind', foedselsdato: `${aar - 9}-01-01`,
        familie: { navn: 'Familien Lind', kontakter: [{ navn: 'Eva Lind', mail: 'eva.s@example.dk' }] } })).id;
    mette = await login('mette.s@example.dk', 'Mette Holm');
    ole = await login('ole.s@example.dk', 'Ole Holm');
    fremmed = await login('eva.s@example.dk', 'Eva Lind');
});

test('slået fra mærkes intet: ingen felter, og ruterne findes ikke', async () => {
    const side = ok(await ms(mette)('/'));
    assert.equal(side.samtykke, undefined);
    assert.equal(side.medlemmer[0].samtykke, undefined);
    assert.equal((await svar(mette, alma, 'ja')).status, 404);
    assert.equal((await klub(`/api/medlemmer/${alma}/samtykke`)).status, 404);
    assert.equal((await klub(`/api/medlemmer/${alma}/samtykke`, 'POST', { svar: 'ja', navn: 'Mette' })).status, 404);
    const liste = ok(await klub('/api/medlemmer'));
    assert.deepEqual([liste.medSamtykke, liste.medlemmer[0].samtykke], [false, undefined]);
    assert.deepEqual(ok(await kontakt(['samtykke', 'traening'])).klubstyring_dele, ['medlemmer', 'traening', 'minside', 'samtykke']);
});

test('forælderen svarer for sit barn; andres børn og en 17-årig kan man ikke svare for', async () => {
    assert.deepEqual(await paaMinSide(mette, alma), { svar: null, mit: null, fra: null, ja: true, nej: true, grund: null });
    assert.deepEqual(await paaListen(alma), { svar: null, trukket: null });
    assert.equal((await svar(fremmed, alma, 'ja')).status, 404);
    assert.equal((await svar(mette, ida, 'ja')).status, 403);
    assert.equal((await svar(mette, alma, 'måske')).status, 400);
    assert.equal((await svar(mette, alma, 'ja', 0)).status, 409, 'en anden tekst end den, der gælder');
    ok(await svar(mette, alma, 'ja'));
    ok(await svar(mette, alma, 'ja'));
    const r = await rodQuery(K.db, 'SELECT * FROM medlem_samtykker WHERE medlem_id = ?', [alma]);
    assert.equal(r.length, 1, 'et dobbelttryk er ét svar');
    assert.deepEqual([r[0].navn, r[0].mail, r[0].som, r[0].version], ['Mette Holm', 'mette.s@example.dk', 'foraelder', 1]);
    assert.match(r[0].tekst, /Må Billedklubben vise billeder/);
    assert.equal((await paaListen(alma)).svar, 'ja');
});

test('uenighed: nej gælder, klubben ser at et ja er trukket, og den anden forælder får ikke navnet', async () => {
    ok(await svar(ole, alma, 'nej'));
    const l = await paaListen(alma);
    assert.equal(l.svar, 'nej');
    assert.ok(Math.abs(Date.now() - Date.parse(l.trukket)) < 60000);
    assert.deepEqual(await paaMinSide(mette, alma), { svar: 'nej', mit: 'ja', fra: 'anden', ja: true, nej: true, grund: null });
    const h = ok(await klub(`/api/medlemmer/${alma}/samtykke`)).historik;
    assert.deepEqual(h.map(x => [x.svar, x.navn]), [['nej', 'Ole Holm'], ['ja', 'Mette Holm']]);
});

test('den unge med eget login svarer selv, men ikke for sin søster', async () => {
    const m = ok(await ms(mette)('/')).medlemmer.find(x => x.id === ida);
    ok(await ms(mette)(`/medlemmer/${ida}`, 'PUT', { ...m, mail: 'ida.s@example.dk' }));
    const t = await login('ida.s@example.dk', 'Ida Holm');
    ok(await svar(t, ida, 'ja'));
    assert.equal((await paaListen(ida)).svar, 'ja');
    assert.equal((await svar(t, alma, 'ja')).status, 403);
});

test('klubben skriver et svar ind; træneren ser kun navnene på dem, der ikke må vises', async () => {
    assert.equal((await klub(`/api/medlemmer/${hans}/samtykke`, 'POST', { svar: 'ja', navn: '' })).status, 400);
    ok(await klub(`/api/medlemmer/${hans}/samtykke`, 'POST', { svar: 'ja', navn: 'Eva Lind' }));
    assert.equal(ok(await klub(`/api/medlemmer/${hans}/samtykke`)).historik[0].som, 'klub');
    const aar = new Date().getFullYear();
    const hold = ok(await klub('/api/traening/hold', 'POST', { navn: 'U11', gruppe: 'ungdom', saeson_start: `${aar - 1}-08-01`, saeson_slut: `${aar + 1}-06-30`, tider: [] })).id;
    for (const id of [alma, ida, hans]) ok(await klub(`/api/traening/hold/${hold}/spillere`, 'POST', { medlem_id: id }));
    assert.deepEqual(ok(await klub(`/api/traening/hold/${hold}/fremmoede`)).udenBilleder, ['Alma Holm']);
});

test('svarene slettes med medlemmet, følger med ved sammenlægning, og går 3 år efter udmeldelse', async () => {
    const antal = async (id) => Number((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_samtykker WHERE medlem_id = ?', [id]))[0].n);
    const selv = ok(await ms(fremmed)('/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2017-02-02' })).id;
    ok(await svar(fremmed, selv, 'nej'));
    ok(await klub(`/api/medlemmer/${selv}/slaa-sammen`, 'POST', { med: hans }));
    assert.deepEqual([await antal(selv), await antal(hans), (await paaListen(hans)).svar], [0, 2, 'nej']);
    ok(await klub(`/api/medlemmer/${hans}`, 'DELETE'));
    assert.equal(await antal(hans), 0);

    const { runWithTenant } = require('../../config/tenantPools');
    const { transaktion } = require('../../config/database');
    const { ryd } = require('../../config/medlemSletning');
    const koer = (idag) => runWithTenant(K.db, () => transaktion(({ query: q }) => ryd(q, idag)));
    await rodQuery(K.db, "UPDATE medlemmer SET udmeldt = '2026-01-10' WHERE id = ?", [ida]);
    await koer('2029-01-09');
    assert.equal(await antal(ida), 1);
    await koer('2029-01-10');
    assert.deepEqual([await antal(ida), await antal(alma)], [0, 2]);
});
