/**
 * Holdleder, trin 2: gemte opstillinger, link til forældre og holdledere
 * pr. hold (routes/hold.js, migration 064, docs/hold-site.md).
 *  - alt undtagen forældrenes link kræver login og rettigheden 'holdleder'
 *  - alle klubbens holdledere ser og retter de samme rækker
 *  - to, der retter samtidig, får 409 i stedet for at overskrive hinanden
 *  - linket viser den senest gemte opstilling — uden point og numre
 *  - linket dør, når delingen stoppes, og 7 dage efter kampen
 *  - en anden klub ser intet af det, heller ikke med koden
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, rodQuery } = require('./faelles');

let K, anden, leder1, leder2, kunBaner;

const HOLD = 'U13|Testhold 2';
const iMorgen = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const kampData = (foerste = '101') => ({
    fmt: '4spillere8',
    ops: { singler: [foerste, '102', '103', '104'], doubler: [['101', '102'], ['103', '104'], [null, null], [null, null]] },
    navne: { 101: 'Anna Test', 102: 'Bo Test', 103: 'Carl Test', 104: 'Dan Test' }
});
const del = (foerste = 'Anna Test') => ({
    hold: 'U13 Testhold 2', raekke: 'U13 A', dag: 'lørdag',
    kampe: [{ kl: '10:00', mod: 'Modstander 1', hjemme: true, vaert: false, sted: 'Testhallen' }],
    spillere: ['Anna Test', 'Bo Test', 'Carl Test', 'Dan Test'], over: ['Eva Test'],
    linjer: [{ plads: '1. single', navne: foerste }, { plads: '1. double', navne: 'Anna Test / Bo Test' }],
    point: 6400, hemmeligt: 'må ikke med'
});

const hent = (token, host = K.host) => kald('/api/hold/opstillinger?saeson=2026', { host, token });
const gem = (body, token, host = K.host) => kald('/api/hold/opstillinger', { method: 'PUT', host, token, body: { saeson: '2026', hold: HOLD, ...body } });
const delLink = (method, token, kampNr = '5001', host = K.host) => kald('/api/hold/opstillinger/del', { method, host, token, body: { saeson: '2026', hold: HOLD, kampNr } });
const aaben = (kode, host = K.host) => kald('/api/hold/delt/' + kode, { host });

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
    K = await opretKlub('opsklub', 'Opstillingsklubben');
    anden = await opretKlub('andenopsklub', 'Anden opstillingsklub');
    leder1 = await nyBruger('leder1', ['holdleder']);
    leder2 = await nyBruger('leder2', ['holdleder']);
    kunBaner = await nyBruger('baner', ['dashboard']);
});

test('uden login eller uden rettigheden: ingen adgang', async () => {
    assert.equal((await hent(null)).status, 401);
    assert.equal((await gem({ kampNr: '5001', data: kampData(), version: 0 }, null)).status, 401);
    assert.equal((await delLink('POST', null)).status, 401);
    assert.equal((await kald('/api/hold/holdledere', { method: 'PUT', host: K.host, body: { saeson: '2026', hold: HOLD, brugere: [] } })).status, 401);
    assert.equal((await hent(kunBaner)).status, 403);
    assert.equal((await gem({ kampNr: '5001', data: kampData(), version: 0 }, kunBaner)).status, 403);
    assert.equal((await delLink('POST', kunBaner)).status, 403);
});

test('uden valgt klub kan intet gemmes', async () => {
    const r = await hent(leder1);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.hold, {});
    assert.equal(r.body.bpKlub, null);
    assert.equal((await gem({ kampNr: '5001', data: kampData(), version: 0 }, leder1)).status, 409);
    assert.equal((await kald('/api/hold/bp-klub', { method: 'PUT', host: K.host, token: K.adminToken, body: { id: '1095', navn: 'Testklub' } })).status, 200);
});

test('ugyldige data afvises', async () => {
    assert.equal((await gem({ kampNr: '5001', data: { fmt: 'x' }, version: 0 }, leder1)).status, 400);
    assert.equal((await gem({ kampNr: 'a b', data: kampData(), version: 0 }, leder1)).status, 400);
    assert.equal((await gem({ kampNr: '', data: {}, version: 0 }, leder1)).status, 400);
    assert.equal((await gem({ hold: '', kampNr: '5001', data: kampData(), version: 0 }, leder1)).status, 400);
    assert.equal((await kald('/api/hold/opstillinger?saeson=x', { host: K.host, token: leder1 })).status, 400);
});

test('holdets stand og en opstilling gemmes og ses af den anden holdleder', async () => {
    const s = await gem({ kampNr: '', data: { q: 'hold=x&fra=105' }, version: 0 }, leder1);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.version, 1);
    const k = await gem({ kampNr: '5001', data: kampData(), version: 0, kampDag: iMorgen() }, leder1);
    assert.equal(k.status, 200, JSON.stringify(k.body));
    assert.equal(k.body.status, undefined);     // ingen kladde/sat
    assert.equal(k.body.aendretAf, 'leder1');
    assert.equal(k.body.kampDag, iMorgen());

    const r = await hent(leder2);
    assert.equal(r.body.mig, 'leder2');
    assert.ok(r.body.brugere.includes('leder1') && r.body.brugere.includes('leder2') && r.body.brugere.includes(K.bruger));
    assert.ok(!r.body.brugere.includes('baner'));
    const h = r.body.hold[HOLD];
    assert.deepEqual(h.stand, { q: 'hold=x&fra=105', version: 1, aendretAf: 'leder1', aendret: h.stand.aendret });
    assert.deepEqual(h.kampe['5001'].data.ops.singler, ['101', '102', '103', '104']);
    assert.equal(h.kampe['5001'].delt, null);
});

test('samtidige ændringer: den, der kommer sidst, får 409 og den gemte udgave', async () => {
    const a = await gem({ kampNr: '5001', data: kampData('104'), version: 1 }, leder2);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.version, 2);
    // leder1 kender stadig version 1
    const b = await gem({ kampNr: '5001', data: kampData('103'), version: 1 }, leder1);
    assert.equal(b.status, 409);
    assert.equal(b.body.nu.version, 2);
    assert.equal(b.body.nu.aendretAf, 'leder2');
    assert.equal(b.body.nu.data.ops.singler[0], '104');
    // en ny række, som en anden allerede har oprettet
    assert.equal((await gem({ kampNr: '5001', data: kampData(), version: 0 }, leder1)).status, 409);
    // "behold mine" overskriver med vilje
    const c = await gem({ kampNr: '5001', data: kampData('103'), version: 1, tving: true }, leder1);
    assert.equal(c.status, 200);
    assert.equal(c.body.version, 3);
    assert.equal((await hent(leder2)).body.hold[HOLD].kampe['5001'].data.ops.singler[0], '103');
});

test('linket kræver en opstilling med spillere og viser kun det aftalte', async () => {
    // gemt uden noget at vise forældrene
    assert.equal((await delLink('POST', leder1)).status, 409);
    const s = await gem({ kampNr: '5001', data: kampData(), version: 3, kampDag: iMorgen(), del: del() }, leder1);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.satAf, undefined);

    const d = await delLink('POST', leder1);
    assert.equal(d.status, 200, JSON.stringify(d.body));
    const kode = d.body.delt.kode;
    assert.match(kode, /^[A-Za-z0-9_-]{43}$/);
    // samme link næste gang — også for en anden holdleder
    assert.equal((await delLink('POST', leder2)).body.delt.kode, kode);
    assert.equal((await hent(leder2)).body.hold[HOLD].kampe['5001'].delt.kode, kode);

    // Kampen er i morgen: som standard ses kun, hvem der er udtaget — opstillingen sendes ikke
    const foer = await aaben(kode);
    assert.equal(foer.status, 200, JSON.stringify(foer.body));
    assert.deepEqual(Object.keys(foer.body).sort(), ['dag', 'hold', 'kampe', 'opdateret', 'opstillingFra', 'over', 'raekke', 'spillere', 'udloeber']);
    assert.equal(foer.body.opstillingFra, `${iMorgen()}T09:45`);
    assert.deepEqual(foer.body.spillere, ['Anna Test', 'Bo Test', 'Carl Test', 'Dan Test']);
    assert.ok(!JSON.stringify(foer.body).includes('1. single'));
    // Klubben kan vælge, at den ses med det samme
    const vis = (v, token = K.adminToken) => kald('/api/hold/vis-opstilling', { method: 'PUT', host: K.host, token, body: { vis: v } });
    assert.equal((await vis('altid', leder1)).status, 403, 'kræver Indstillinger');
    assert.equal((await vis(7)).status, 400);
    assert.equal((await vis('altid')).status, 200);
    assert.equal((await kald('/api/hold/mig', { host: K.host, token: leder1 })).body.visOpstilling, 'altid');

    const a = await aaben(kode);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(Object.keys(a.body).sort(), ['dag', 'hold', 'kampe', 'linjer', 'opdateret', 'over', 'raekke', 'spillere', 'udloeber']);
    assert.equal(a.body.linjer[0].navne, 'Anna Test');
    assert.deepEqual(a.body.kampe, [{ kl: '10:00', mod: 'Modstander 1', hjemme: true, vaert: false, sted: 'Testhallen' }]);
    const tekst = JSON.stringify(a.body);
    assert.ok(!tekst.includes('6400') && !tekst.includes('hemmeligt') && !tekst.includes('"101"'));
});

test('linket følger opstillingen: hver gemning ses med det samme', async () => {
    const kode = (await hent(leder1)).body.hold[HOLD].kampe['5001'].delt.kode;
    const k = await gem({ kampNr: '5001', data: kampData('102'), version: 4, del: del('Bo Test') }, leder2);
    assert.equal(k.status, 200, JSON.stringify(k.body));
    assert.equal(k.body.delt.kode, kode);
    assert.equal((await aaben(kode)).body.linjer[0].navne, 'Bo Test');
    // tømmes holdet, er der intet at vise
    const t = await gem({ kampNr: '5001', data: kampData('102'), version: 5 }, leder2);
    assert.equal(t.status, 200, JSON.stringify(t.body));
    assert.equal((await aaben(kode)).status, 404);
    assert.equal((await gem({ kampNr: '5001', data: kampData('102'), version: 6, del: del('Bo Test') }, leder2)).status, 200);
    assert.equal((await aaben(kode)).body.linjer[0].navne, 'Bo Test');
});

test('koden virker kun i klubben selv, og gæt giver 404', async () => {
    const kode = (await hent(leder1)).body.hold[HOLD].kampe['5001'].delt.kode;
    assert.equal((await aaben(kode, anden.host)).status, 404);
    assert.equal((await aaben('x'.repeat(43))).status, 404);
    assert.equal((await aaben('kort')).status, 404);
    // den anden klubs holdledere ser ingen af rækkerne
    assert.equal((await kald('/api/hold/bp-klub', { method: 'PUT', host: anden.host, token: anden.adminToken, body: { id: '1095', navn: 'Testklub' } })).status, 200);
    assert.deepEqual((await hent(anden.adminToken, anden.host)).body.hold, {});
});

test('linket dør 7 dage efter kampen og når delingen stoppes', async () => {
    const kode = (await hent(leder1)).body.hold[HOLD].kampe['5001'].delt.kode;
    await rodQuery(K.db, 'UPDATE hold_opstillinger SET del_udloeber = NOW() - INTERVAL 1 MINUTE WHERE del_kode = ?', [kode]);
    assert.equal((await aaben(kode)).status, 404);
    assert.equal((await hent(leder1)).body.hold[HOLD].kampe['5001'].delt, null);
    // delt igen (kampen er i morgen): samme kode, ny frist
    const d = await delLink('POST', leder1);
    assert.equal(d.status, 200, JSON.stringify(d.body));
    assert.equal(d.body.delt.kode, kode);
    assert.equal((await aaben(kode)).status, 200);
    // stop deling
    assert.equal((await delLink('DELETE', leder2)).status, 200);
    assert.equal((await aaben(kode)).status, 404);
    // et nyt link er et andet link
    const ny = (await delLink('POST', leder1)).body.delt.kode;
    assert.notEqual(ny, kode);
});

test('en kamp, der er spillet for længe siden, kan ikke deles', async () => {
    const s = await gem({ kampNr: '4000', data: kampData(), version: 0, kampDag: '2024-09-07', del: del() }, leder1);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal((await delLink('POST', leder1, '4000')).status, 409);
});

test('holdledere pr. hold: kun klubbens holdledere kan vælges', async () => {
    const saet = (brugere, token = leder1) => kald('/api/hold/holdledere', { method: 'PUT', host: K.host, token, body: { saeson: '2026', hold: HOLD, brugere } });
    assert.equal((await saet(['baner'])).status, 400);
    assert.equal((await saet(['findes-ikke'])).status, 400);
    assert.equal((await saet('leder1')).status, 400);
    const r = await saet(['leder2', 'leder1', 'leder1']);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.ledere, ['leder1', 'leder2']);
    assert.deepEqual((await hent(leder2)).body.hold[HOLD].ledere, ['leder1', 'leder2']);
    assert.equal((await saet([], leder2)).status, 200);
    assert.deepEqual((await hent(leder1)).body.hold[HOLD].ledere, []);
});

test('en gemt opstilling kan fjernes igen — og linket med den', async () => {
    const kode = (await hent(leder1)).body.hold[HOLD].kampe['5001'].delt.kode;
    const r = await kald('/api/hold/opstillinger', { method: 'DELETE', host: K.host, token: leder2, body: { saeson: '2026', hold: HOLD, kampNr: '5001' } });
    assert.equal(r.status, 200);
    assert.equal((await aaben(kode)).status, 404);
    assert.equal((await hent(leder1)).body.hold[HOLD].kampe['5001'], undefined);
    // holdets stand kan ikke slettes ad den vej
    assert.equal((await kald('/api/hold/opstillinger', { method: 'DELETE', host: K.host, token: leder2, body: { saeson: '2026', hold: HOLD } })).status, 400);
});

test('historik: udgaven, en anden skriver over, gemmes — højst fem, og kun for holdledere i klubben', async () => {
    const hist = (token, host = K.host) => kald(`/api/hold/opstillinger/historik?saeson=2026&hold=${encodeURIComponent(HOLD)}&kampNr=5900`, { host, token });
    assert.equal((await hist(null)).status, 401);
    assert.equal((await hist(kunBaner)).status, 403);
    const foerste = await gem({ kampNr: '5900', data: kampData('104'), version: 0, kampDag: iMorgen() }, leder1);
    assert.equal(foerste.status, 200, JSON.stringify(foerste.body));
    assert.deepEqual((await hist(leder1)).body.udgaver, []);
    // samme holdleder lige efter: ingen ny udgave. En anden holdleder: den gamle gemmes
    assert.equal((await gem({ kampNr: '5900', data: kampData('103'), version: 1 }, leder1)).status, 200);
    assert.equal((await hist(leder1)).body.udgaver.length, 0);
    assert.equal((await gem({ kampNr: '5900', data: kampData('104'), version: 2 }, leder2)).status, 200);
    const h = (await hist(leder2)).body.udgaver;
    assert.equal(h.length, 1);
    assert.equal(h[0].af, 'leder1');
    assert.equal(h[0].data.ops.singler[0], '103');
    for (let i = 0; i < 6; i++) {
        const r = await gem({ kampNr: '5900', data: kampData(i % 2 ? '104' : '103'), version: 3 + i }, i % 2 ? leder2 : leder1);
        assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    assert.equal((await hist(leder1)).body.udgaver.length, 5);
});
