/**
 * Nej til billeder gennem databasen: slået fra findes det ikke, familien kan kun
 * vælge for sine egne, og klubben og træneren ser dem, der har sagt nej.
 * Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, sa, alma, ida, hans, mette, ole, eva;
after(() => require('../../config/tenantPools').closeAll());
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const klub = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ms = (token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: K.host, token, body });
const kontakt = (dele) => kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const vaelg = (token, id, valg) => ms(token)(`/medlemmer/${id}/billeder`, 'PUT', { valg });
const harNej = async (id) => ok(await klub('/api/medlemmer')).medlemmer.find(m => m.id === id).nejTilBilleder;
const paaMinSide = async (token, id) => ok(await ms(token)('/')).medlemmer.find(m => m.id === id).billeder;
const antal = async (id) => Number((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_billedvalg WHERE medlem_id = ?', [id]))[0].n);
const AAR = new Date().getFullYear();

async function login(mail, navn) {
    ok(await ms()('/kode', 'POST', { mail }));
    const m = fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.til === mail).pop();
    const token = ok(await ms()('/adgangskode', 'POST', { mail, kode: m.tekst.match(/\b(\d{6})\b/)[1], adgangskode: 'en-god-kode-123' })).token;
    ok(await ms(token)('/profil', 'PUT', { navn, telefon: '' }));
    return token;
}

before(async () => {
    K = await opretKlub('billeder', 'Billedklubben');
    sa = await superToken();
    ok(await kontakt(['minside', 'traening']));
    alma = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: `${AAR - 9}-01-01`,
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette.s@example.dk' }, { navn: 'Ole Holm', mail: 'ole.s@example.dk' }] } })).id;
    const familie = ok(await klub('/api/medlemmer')).familier[0];
    ida = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Ida', efternavn: 'Holm', foedselsdato: `${AAR - 17}-01-01`, familie })).id;
    hans = ok(await klub('/api/medlemmer', 'POST', { fornavn: 'Hans', efternavn: 'Lind', foedselsdato: `${AAR - 9}-01-01`,
        familie: { navn: 'Familien Lind', kontakter: [{ navn: 'Eva Lind', mail: 'eva.s@example.dk' }] } })).id;
    mette = await login('mette.s@example.dk', 'Mette Holm');
    ole = await login('ole.s@example.dk', 'Ole Holm');
    eva = await login('eva.s@example.dk', 'Eva Lind');
});

test('slået fra mærkes intet: ingen felter, og ruterne findes ikke', async () => {
    const side = ok(await ms(mette)('/'));
    assert.deepEqual([side.billeder, side.medlemmer[0].billeder], [undefined, undefined]);
    assert.equal((await vaelg(mette, alma, 'nej')).status, 404);
    assert.equal((await klub(`/api/medlemmer/${alma}/billeder`)).status, 404);
    assert.equal((await klub(`/api/medlemmer/${alma}/billeder`, 'POST', { valg: 'nej', navn: 'Mette' })).status, 404);
    assert.equal(ok(await klub('/api/medlemmer')).medlemmer[0].nejTilBilleder, undefined);
    assert.deepEqual(ok(await kontakt(['billeder', 'traening'])).klubstyring_dele, ['medlemmer', 'traening', 'minside', 'billeder']);
});

test('familien kan sige nej og tage det tilbage; andres børn kan man ikke vælge for', async () => {
    assert.match(ok(await ms(mette)('/')).billeder.tekst, /^Billedklubben viser almindelige billeder/);
    assert.deepEqual(await paaMinSide(mette, alma), { nej: false, fra: null, kanNej: true, kanOk: false });
    assert.equal(await harNej(alma), false);
    assert.equal((await vaelg(eva, alma, 'nej')).status, 404);
    assert.equal((await vaelg(mette, alma, 'måske')).status, 400);
    ok(await vaelg(mette, alma, 'nej'));
    ok(await vaelg(mette, alma, 'nej'));
    assert.equal(await antal(alma), 1, 'et dobbelttryk er ét valg');
    assert.equal(await harNej(alma), true);
    assert.equal((await vaelg(ole, alma, 'ok')).status, 403, 'den anden forælder kan ikke ophæve et nej');
    assert.deepEqual(await paaMinSide(ole, alma), { nej: true, fra: 'anden', kanNej: true, kanOk: false });
    const h = ok(await klub(`/api/medlemmer/${alma}/billeder`));
    assert.deepEqual([h.nej, h.historik.length, h.historik[0].navn, h.historik[0].mail], [true, 1, 'Mette Holm', 'mette.s@example.dk']);
    assert.ok(Math.abs(Date.now() - Date.parse(h.historik[0].tid)) < 60000);
    ok(await vaelg(mette, alma, 'ok'));
    assert.equal(await harNej(alma), false);
    ok(await vaelg(ole, alma, 'nej'));
});

test('den unge med eget login bestemmer selv fra 15 år', async () => {
    ok(await vaelg(mette, ida, 'nej'));
    const m = ok(await ms(mette)('/')).medlemmer.find(x => x.id === ida);
    ok(await ms(mette)(`/medlemmer/${ida}`, 'PUT', { ...m, mail: 'ida.s@example.dk' }));
    const t = await login('ida.s@example.dk', 'Ida Holm');
    ok(await vaelg(t, ida, 'ok'));
    assert.equal(await harNej(ida), false);
    assert.equal((await vaelg(mette, ida, 'nej')).status, 403);
});

test('nej med det samme ved oprettelse', async () => {
    const id = ok(await ms(eva)('/medlemmer', 'POST', { fornavn: 'Karl', efternavn: 'Lind', foedselsdato: `${AAR - 8}-02-02`, nejTilBilleder: true })).id;
    assert.equal(await harNej(id), true);
    const uden = ok(await ms(eva)('/medlemmer', 'POST', { fornavn: 'Liv', efternavn: 'Lind', foedselsdato: `${AAR - 7}-02-02`, nejTilBilleder: false })).id;
    assert.equal(await antal(uden), 0);
});

test('klubben skriver et nej ind; træneren ser kun navnene', async () => {
    assert.equal((await klub(`/api/medlemmer/${hans}/billeder`, 'POST', { valg: 'nej', navn: '' })).status, 400);
    ok(await klub(`/api/medlemmer/${hans}/billeder`, 'POST', { valg: 'nej', navn: 'Eva Lind' }));
    const hold = ok(await klub('/api/traening/hold', 'POST', { navn: 'U11', gruppe: 'ungdom', saeson_start: `${AAR - 1}-08-01`, saeson_slut: `${AAR + 1}-06-30`, tider: [] })).id;
    for (const id of [alma, ida, hans]) ok(await klub(`/api/traening/hold/${hold}/spillere`, 'POST', { medlem_id: id }));
    assert.deepEqual(ok(await klub(`/api/traening/hold/${hold}/fremmoede`)).nejTilBilleder, ['Alma Holm', 'Hans Lind']);
});

test('valgene følger med ved sammenlægning, slettes med medlemmet og går 3 år efter udmeldelse', async () => {
    const selv = ok(await ms(eva)('/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: `${AAR - 9}-02-02`, nejTilBilleder: true })).id;
    ok(await klub(`/api/medlemmer/${selv}/slaa-sammen`, 'POST', { med: hans }));
    assert.deepEqual([await antal(selv), await antal(hans)], [0, 2]);
    ok(await klub(`/api/medlemmer/${hans}`, 'DELETE'));
    assert.equal(await antal(hans), 0);

    const { runWithTenant } = require('../../config/tenantPools');
    const { transaktion } = require('../../config/database');
    const { ryd } = require('../../config/medlemSletning');
    const koer = (idag) => runWithTenant(K.db, () => transaktion(({ query: q }) => ryd(q, idag)));
    await rodQuery(K.db, "UPDATE medlemmer SET udmeldt = '2026-01-10' WHERE id = ?", [ida]);
    await koer('2029-01-09');
    assert.equal(await antal(ida), 2);
    await koer('2029-01-10');
    assert.deepEqual([await antal(ida), await antal(alma)], [0, 3]);
});
