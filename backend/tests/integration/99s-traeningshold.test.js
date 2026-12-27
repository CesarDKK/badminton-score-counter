/**
 * Træningshold gennem databasen: hold med tider og pladser, venteliste, ferier
 * og trænerens fremmøde. Træneren (kun siden Fremmøde) kan ikke rette hold, og en
 * klub uden delen ser intet. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const traening = require('../../config/traening');

let K, L, sa, traener, traenerId, idag;
const M = {};   // fornavn → medlem-id
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const alt = async (token) => ok(await som(K, token)('/api/traening'));
const etHold = async (id) => (await alt()).hold.find(h => h.id === id);
const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

before(async () => {
    K = await opretKlub('traening', 'Træningsklubben');
    L = await opretKlub('traening2', 'Naboklubben');
    sa = await superToken();
});

test('slået fra: ingen sider. Slået til: Medlemmer følger med', async () => {
    assert.equal((await som(K)('/api/traening')).status, 404);
    ok(await kontakt(L, ['medlemmer']));
    assert.equal((await som(L)('/api/traening')).status, 404, 'kun Medlemmer');
    assert.deepEqual(ok(await kontakt(K, ['traening'])).klubstyring_dele, ['medlemmer', 'traening']);
    const start = await alt();
    idag = start.idag;
    assert.deepEqual([start.hold, start.fridage, start.maaStyre], [[], [], true]);
    assert.deepEqual(ok(await som(K)('/api/club-admin/users')).sider.filter(s => ['traeningshold', 'fremmoede'].includes(s.key)).length, 2);

    for (const [fornavn, foedt] of [['Alma', '2016-05-03'], ['Viggo', '2018-09-11'], ['Karl', '2012-02-14'], ['Noah', '2014-01-22']]) {
        M[fornavn] = ok(await som(K)('/api/medlemmer', 'POST', { fornavn, efternavn: 'Holm', foedselsdato: foedt,
            familie: fornavn === 'Alma' ? { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', telefon: '20 11 22 33' }] } : null })).id;
    }
    // Træneren: en bruger med kun siden Fremmøde
    const b = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'traener', pagePermissions: ['fremmoede'] }));
    traenerId = ok(await som(K)('/api/club-admin/users')).brugere.find(u => u.username === 'traener').id;
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: b.midlertidigKode } }));
    traener = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token,
        body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-traener' } })).token;
});

let holdId;
test('hold: opret, ret tider, og fejl gemmer intet', async () => {
    // Træner hver dag i ugen, så der altid er en træningsdag i dag (testen kører alle ugedage)
    const tider = [1, 2, 3, 4, 5, 6, 7].map(ugedag => ({ ugedag, fra: '17', til: '18.30', baner: '1–2' }));
    holdId = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U11 øvede', pladser: 2, traener: 'Ida Friis', saeson_start: plusDage(idag, -30), saeson_slut: plusDage(idag, 60), tider })).id;
    let h = await etHold(holdId);
    assert.deepEqual([h.navn, h.pladser, h.traener, h.tider.length, h.slut, h.tider[0].fra], ['U11 øvede', 2, 'Ida Friis', 7, false, '17:00']);
    assert.match(h.tidTekst, /17\.00–18\.30 · bane 1–2/);

    assert.equal((await som(K)('/api/traening/hold', 'POST', { navn: '' })).status, 400);
    assert.equal((await som(K)(`/api/traening/hold/${holdId}`, 'PUT', { navn: 'U11', tider: [{ ugedag: 1, fra: '18', til: '17' }] })).status, 400);
    assert.equal((await som(K)('/api/traening/hold/99999', 'PUT', { navn: 'Væk' })).status, 404);
    h = await etHold(holdId);
    assert.deepEqual([h.navn, h.tider.length], ['U11 øvede', 7], 'fejlen ændrede intet');

    // Et hold fra en afsluttet sæson står som slut
    const gammelt = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Sidste år', saeson_start: plusDage(idag, -400), saeson_slut: plusDage(idag, -40) })).id;
    assert.equal((await etHold(gammelt)).slut, true);
});

test('spillere: plads til holdet er fuldt, så venteliste — og et medlem kan stå på flere hold', async () => {
    const paa = (m, hold = holdId) => som(K)(`/api/traening/hold/${hold}/spillere`, 'POST', { medlem_id: M[m] });
    assert.equal(ok(await paa('Alma')).status, 'plads');
    assert.equal(ok(await paa('Viggo')).status, 'plads');
    assert.equal(ok(await paa('Karl')).status, 'venteliste');
    assert.equal(ok(await paa('Noah')).status, 'venteliste');
    assert.equal((await paa('Alma')).status, 400, 'står der allerede');
    assert.equal((await som(K)(`/api/traening/hold/${holdId}/spillere`, 'POST', { medlem_id: 99999 })).status, 400);
    let h = await etHold(holdId);
    assert.deepEqual([h.spillere.map(s => s.navn), h.venteliste.map(s => s.navn)], [['Alma Holm', 'Viggo Holm'], ['Karl Holm', 'Noah Holm']]);
    assert.match(h.spillere[0].aldersgruppe, /^U\d+$/);

    const andet = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Fredagsleg' })).id;
    assert.equal(ok(await paa('Alma', andet)).status, 'plads', 'ingen grænse, og Alma går på to hold');
    const liste = ok(await som(K)('/api/medlemmer'));
    assert.equal(liste.medHold, true);
    assert.deepEqual(liste.medlemmer.find(m => m.id === M.Alma).hold.map(x => x.navn), ['Fredagsleg', 'U11 øvede']);
    assert.deepEqual(liste.medlemmer.find(m => m.id === M.Karl).hold, [{ navn: 'U11 øvede', venteliste: true }]);

    // En ledig plads gives ikke automatisk: klubben giver den
    ok(await som(K)(`/api/traening/hold/${holdId}/spillere/${M.Viggo}`, 'DELETE'));
    h = await etHold(holdId);
    assert.deepEqual([h.spillere.length, h.venteliste.length], [1, 2]);
    ok(await som(K)(`/api/traening/hold/${holdId}/spillere/${M.Karl}`, 'PUT', { status: 'plads' }));
    h = await etHold(holdId);
    assert.deepEqual([h.spillere.map(s => s.navn), h.venteliste.map(s => s.navn)], [['Alma Holm', 'Karl Holm'], ['Noah Holm']]);
    assert.equal((await som(K)(`/api/traening/hold/${holdId}/spillere/${M.Viggo}`, 'DELETE')).status, 404);
    assert.equal((await som(K)(`/api/traening/hold/${holdId}/spillere/${M.Karl}`, 'PUT', { status: 'måske' })).status, 400);
    assert.deepEqual(ok(await som(K)('/api/traening/medlemmer')).map(m => m.navn).sort(), ['Alma Holm', 'Karl Holm', 'Noah Holm', 'Viggo Holm']);
});

test('træneren: ser kun sine egne hold — også når adressen gættes', async () => {
    const t = som(K, traener);
    let mit = await alt(traener);
    assert.deepEqual([mit.hold, mit.maaStyre, mit.brugere], [[], false, undefined], 'ikke sat på noget hold endnu');
    assert.equal((await t(`/api/traening/hold/${holdId}/fremmoede`)).status, 404);
    assert.equal((await t(`/api/traening/hold/${holdId}/fremmoede`, 'PUT', { dato: idag, medlem_id: M.Alma, moedt: true })).status, 404);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM traening_fremmoede'))[0].n, 0, 'intet kryds blev sat');

    // Klubben sætter træneren på holdet (en bruger, der ikke findes, tages ikke med)
    const h = await etHold(holdId);
    assert.deepEqual(h.traenere, []);
    assert.ok((await alt()).brugere.some(b => b.id === traenerId && b.navn === 'traener'));
    ok(await som(K)(`/api/traening/hold/${holdId}`, 'PUT', { ...h, traenere: [traenerId, 99999, traenerId] }));
    assert.deepEqual((await etHold(holdId)).traenere, [traenerId]);
    mit = await alt(traener);
    assert.deepEqual(mit.hold.map(x => x.navn), ['U11 øvede'], 'kun eget hold, ikke Fredagsleg og Sidste år');
    assert.equal(mit.hold[0].traenere, undefined);
    const andet = (await alt()).hold.find(x => x.navn === 'Fredagsleg').id;
    assert.equal((await t(`/api/traening/hold/${andet}/fremmoede`)).status, 404, 'et andet hold');
});

test('træneren: fører fremmøde på sit hold, men kan ikke rette noget', async () => {
    const t = som(K, traener);
    for (const [sti, method, body] of [['/api/traening/hold', 'POST', { navn: 'Mit eget' }], [`/api/traening/hold/${holdId}`, 'PUT', { navn: 'Omdøbt' }],
        [`/api/traening/hold/${holdId}`, 'DELETE'], [`/api/traening/hold/${holdId}/spillere`, 'POST', { medlem_id: M.Viggo }],
        [`/api/traening/hold/${holdId}/spillere/${M.Alma}`, 'DELETE'], ['/api/traening/fridage', 'PUT', { fridage: [] }], ['/api/traening/medlemmer', 'GET'], ['/api/medlemmer', 'GET']]) {
        assert.equal((await t(sti, method, body)).status, 403, `${method} ${sti}`);
    }

    let f = ok(await t(`/api/traening/hold/${holdId}/fremmoede`));
    assert.equal(f.dato, idag, 'der er træning i dag');
    assert.deepEqual(f.spillere.map(s => [s.navn, s.moedt]), [['Alma Holm', null], ['Karl Holm', null]], 'kun dem med plads');
    assert.deepEqual(f.spillere[0].kontakt, { navn: 'Mette', telefon: '20 11 22 33' }, 'en forælders fornavn og telefon');
    assert.equal(f.spillere[1].kontakt, null);
    assert.equal(f.dage[f.dage.length - 1], plusDage(idag, 1), 'den næste træningsdag vises');

    const kryds = (medlem, moedt, dato = idag) => t(`/api/traening/hold/${holdId}/fremmoede`, 'PUT', { dato, medlem_id: medlem, moedt });
    ok(await kryds(M.Alma, true));
    ok(await kryds(M.Karl, false));
    ok(await kryds(M.Alma, true, plusDage(idag, -1)));
    ok(await kryds(M.Karl, true, plusDage(idag, -1)));
    ok(await kryds(M.Karl, null, plusDage(idag, -1)));   // fortrudt
    f = ok(await t(`/api/traening/hold/${holdId}/fremmoede?dato=${idag}`));
    assert.deepEqual(f.spillere.map(s => s.moedt), [true, false]);
    assert.equal((await rodQuery(K.db, 'SELECT af FROM traening_fremmoede WHERE medlem_id = ? AND dato = ?', [M.Alma, idag]))[0].af, 'traener');

    assert.equal((await kryds(M.Alma, true, plusDage(idag, 1))).status, 400, 'ikke en dag, der ikke er kommet');
    assert.equal((await kryds(M.Alma, true, plusDage(idag, -200))).status, 400, 'ikke uden for holdets dage');
    assert.equal((await kryds(M.Noah, true)).status, 400, 'ventelisten er ikke på holdet');
    assert.equal((await kryds(M.Alma, 'ja')).status, 400);

    const h = await etHold(holdId);
    assert.deepEqual(h.spillere.map(s => [s.moedt, s.gange]), [[2, 2], [0, 1]], 'Mødt 2 af 2, og 0 af 1');
});

test('ferier: de dage er der ingen træning', async () => {
    const i_gaar = plusDage(idag, -1);
    assert.equal((await som(K)('/api/traening/fridage', 'PUT', { fridage: [{ fra: idag, til: i_gaar }] })).status, 400);
    ok(await som(K)('/api/traening/fridage', 'PUT', { fridage: [{ fra: plusDage(idag, -3), til: plusDage(idag, -2), navn: 'Lukket' }, { fra: plusDage(idag, 1), til: '', navn: 'Stævne i hallen' }] }));
    const f = ok(await som(K)(`/api/traening/hold/${holdId}/fremmoede`));
    for (const d of [plusDage(idag, -3), plusDage(idag, -2), plusDage(idag, 1)]) assert.ok(!f.dage.includes(d), d);
    assert.ok(f.dage.includes(i_gaar) && f.dage.includes(plusDage(idag, 2)));
    assert.deepEqual((await alt()).fridage.map(x => x.navn), ['Lukket', 'Stævne i hallen']);
    assert.deepEqual(f.dage, traening.fremmoedeDage({ saeson_start: plusDage(idag, -30), saeson_slut: plusDage(idag, 60) },
        [1, 2, 3, 4, 5, 6, 7].map(ugedag => ({ ugedag })), (await alt()).fridage, idag).dage);
});

test('udmeldt eller slettet medlem er af sine hold; slettet hold tager alt sit med', async () => {
    ok(await som(K)(`/api/medlemmer/${M.Karl}/udmeld`, 'POST', {}));
    let h = await etHold(holdId);
    assert.deepEqual(h.spillere.map(s => s.navn), ['Alma Holm']);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM traening_fremmoede WHERE medlem_id = ?', [M.Karl]))[0].n, 1, 'fremmødet bliver stående');
    assert.equal((await som(K)(`/api/traening/hold/${holdId}/spillere`, 'POST', { medlem_id: M.Karl })).status, 400, 'en udmeldt kan ikke sættes på');

    ok(await som(K)(`/api/medlemmer/${M.Alma}`, 'DELETE'));
    h = await etHold(holdId);
    assert.deepEqual([h.spillere.length, h.venteliste.map(s => s.navn)], [0, ['Noah Holm']]);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM traening_fremmoede WHERE medlem_id = ?', [M.Alma]))[0].n, 0);

    ok(await som(K)(`/api/traening/hold/${holdId}`, 'DELETE'));
    for (const t of ['traeningshold_tider', 'traeningshold_medlemmer', 'traeningshold_traenere', 'traening_fremmoede']) {
        assert.equal((await rodQuery(K.db, `SELECT COUNT(*) AS n FROM ${t} WHERE hold_id = ?`, [holdId]))[0].n, 0, t);
    }
    assert.equal((await som(K)(`/api/traening/hold/${holdId}/fremmoede`)).status, 404);
    assert.equal((await kald('/api/traening', { host: K.host, token: L.adminToken })).status, 403, 'naboens login');
});
