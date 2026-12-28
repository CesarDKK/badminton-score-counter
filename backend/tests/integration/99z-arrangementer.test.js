/**
 * Arrangementer gennem databasen: klubben opretter, familien melder til og fra på
 * Min side, betalingen følger med, og kassereren betaler tilbage. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, sa, idag, mor;
const M = {}, A = {};
after(async () => {
    await require('../../config/tenantPools').closeAll();
    await require('../../config/masterDatabase').pool.end().catch(() => {});   // natjobbet åbner den
});
const adm = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const ms = (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: K.host, token: mor, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const dele = (d) => kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: d } });
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const dag = (n) => { const d = new Date(idag + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nyt = async (b) => ok(await adm('/api/arrangementer', 'POST', { start: dag(40), frist: dag(20), aaben: true, ...b })).id;
const et = async (id) => ok(await adm('/api/arrangementer')).arrangementer.find(a => a.id === id);
const krav = async (id, fornavn) => ok(await adm('/api/betaling')).krav.find(k => k.arrangement_id === id && k.navn.startsWith(fornavn));
const til = (id, medlem, b) => ms(`/arrangementer/${id}/tilmeld`, 'POST', { medlem_id: M[medlem], ...b });
const fra = (id, medlem) => ms(`/arrangementer/${id}/tilmeld/${M[medlem]}`, 'DELETE');

before(async () => {
    K = await opretKlub('arrangement', 'Lejrklubben');
    sa = await superToken();
});

test('slået fra findes siden ikke; slået til følger Min side med', async () => {
    ok(await dele(['betaling', 'minside']));
    assert.equal((await adm('/api/arrangementer')).status, 404);
    assert.deepEqual(ok(await dele(['betaling', 'arrangementer'])).klubstyring_dele, ['medlemmer', 'traening', 'minside', 'betaling', 'arrangementer']);
    const svar = ok(await adm('/api/arrangementer'));
    idag = svar.idag;
    assert.deepEqual([svar.arrangementer, svar.medBetaling], [[], true]);

    for (const [fornavn, foedt, familie] of [['Alma', 10, true], ['Emil', 6, true], ['Bo', 12, false], ['Carl', 12, false]]) {
        M[fornavn] = ok(await adm('/api/medlemmer', 'POST', { fornavn, efternavn: 'Holm', foedselsdato: `${Number(idag.slice(0, 4)) - foedt}-01-01`,
            ...(familie ? { familie: M.familie ? { id: M.familie, navn: 'Familien Holm', kontakter: [{ navn: 'Mor Holm', mail: 'lejrmor@example.dk', telefon: '11223344' }] }
                : { navn: 'Familien Holm', kontakter: [{ navn: 'Mor Holm', mail: 'lejrmor@example.dk', telefon: '11223344' }] } } : {}) })).id;
        if (familie) M.familie = ok(await adm('/api/medlemmer')).familier[0].id;
    }
    ok(await ms('/kode', 'POST', { mail: 'lejrmor@example.dk' }));
    const kode = mails().filter(m => m.til === 'lejrmor@example.dk').pop().tekst.match(/\b(\d{6})\b/)[1];
    mor = ok(await ms('/adgangskode', 'POST', { mail: 'lejrmor@example.dk', kode, adgangskode: 'en-god-kode-123' })).token;
});

test('familien ser kun det, der passer i alder, og ingen andre deltagere', async () => {
    A.lejr = await nyt({ navn: 'Sommerlejr', pris: 500, pladser: 2, alder_min: 8, alder_max: 14, spoergsmaal: 'T-shirt?' });
    A.voksen = await nyt({ navn: 'Vinsmagning', alder_min: 18 });
    A.kladde = await nyt({ navn: 'Hemmelig kladde', aaben: false });
    ok(await adm(`/api/arrangementer/${A.lejr}/deltagere`, 'POST', { medlem_id: M.Bo }));
    const side = ok(await ms('/'));
    assert.deepEqual(side.arrangementer.map(a => a.navn), ['Sommerlejr']);
    const [a] = side.arrangementer;
    assert.deepEqual([a.passer, a.ledige, a.fuldt, a.kan, a.pris, a.alderTekst], [[M.Alma], 1, false, true, 500, '8–14 år']);
    assert.ok(!JSON.stringify(side).includes('Bo Holm') && !JSON.stringify(a).includes(`"medlem_id":${M.Bo}`));
});

test('arrangementets eget link er åbent for alle, uden deltagere, og kun når det er åbnet', async () => {
    const se = (id) => kald(`/api/klub-arrangement/${id}`, { host: K.host });
    const a = ok(await se(A.lejr));
    assert.deepEqual([a.klub, a.navn, a.pris, a.alderTekst, a.kan, a.faa, a.fuldt], ['Lejrklubben', 'Sommerlejr', 500, '8–14 år', true, true, false]);
    assert.ok(!/Bo|medlem|ledige|pladser|spoergsmaal|T-shirt/.test(JSON.stringify(a)), JSON.stringify(a));
    for (const id of [A.kladde, 999999, 'x']) assert.equal((await se(id)).status, 404, String(id));
    ok(await dele(['betaling', 'minside']));
    assert.equal((await se(A.lejr)).status, 404, 'delen er slået fra');
    ok(await dele(['betaling', 'arrangementer']));
});

test('tilmelding giver plads og krav; framelding før fristen fjerner et ubetalt krav', async () => {
    assert.equal((await til(A.lejr, 'Emil', {})).status, 400, 'for ung');
    assert.equal((await til(A.lejr, 'Bo', {})).status, 404, 'ikke min familie');
    assert.equal((await til(A.kladde, 'Alma', {})).status, 400, 'ikke åbent');
    assert.equal(ok(await til(A.lejr, 'Alma', { svar: 'Str. 140' })).status, 'plads');
    assert.equal((await til(A.lejr, 'Alma', {})).status, 400, 'to gange');
    const k = await krav(A.lejr, 'Alma');
    assert.deepEqual([k.pris, k.rest, k.hold_navn, k.hold_id, k.paaHold, k.kanRabat], [500, 500, 'Sommerlejr', 0, true, false]);
    assert.equal((await adm(`/api/betaling/krav/${k.id}`, 'DELETE')).status, 400, 'stadig tilmeldt');
    const d = (await et(A.lejr)).deltagere.find(t => t.navn === 'Alma Holm');
    assert.deepEqual([d.svar, d.mangler, d.kontakt], ['Str. 140', 500, { navn: 'Mor Holm', telefon: '11223344' }]);
    ok(await fra(A.lejr, 'Alma'));
    assert.equal(await krav(A.lejr, 'Alma'), undefined);
});

test('betalt og meldt fra: kassereren betaler tilbage, og man kan melde sig til igen', async () => {
    ok(await til(A.lejr, 'Alma', {}));
    let k = await krav(A.lejr, 'Alma');
    ok(await adm(`/api/betaling/krav/${k.id}/betalt`, 'POST', {}));
    ok(await fra(A.lejr, 'Alma'));
    k = await krav(A.lejr, 'Alma');
    assert.deepEqual([k.pris, k.rest, k.tilbage, k.betalt], [0, 0, 500, 500]);
    assert.equal(ok(await adm('/api/betaling')).sum.tilbage, 500);
    assert.equal(ok(await ms('/')).medlemmer.find(m => m.id === M.Alma).betaling.krav[0].tilbage, 500);
    ok(await adm(`/api/betaling/krav/${k.id}/tilbage`, 'POST'));
    k = await krav(A.lejr, 'Alma');
    assert.deepEqual([k.tilbage, k.tilbagebetalt, k.tilbage_dato], [0, 500, idag]);
    assert.equal((await adm(`/api/betaling/krav/${k.id}/tilbage`, 'POST')).status, 400);
    // Filen til regnskabet: pengene ud er en post med minus, som forsvinder igen, når det fortrydes
    const poster = async () => ok(await adm(`/api/betaling/regnskab?fra=${idag}&til=${idag}`)).poster.filter(p => p.tekst === k.tekst).map(p => [p.beloeb, p.maade]);
    assert.deepEqual(await poster(), [[500, 'mobilepay'], [-500, 'mobilepay']]);
    ok(await adm(`/api/betaling/krav/${k.id}/tilbage`, 'DELETE'));
    assert.deepEqual([(await krav(A.lejr, 'Alma')).tilbage, await poster()], [500, [[500, 'mobilepay']]]);
    ok(await adm(`/api/betaling/krav/${k.id}/tilbage`, 'POST'));
    // Til igen: skal betale på ny, på det samme krav
    ok(await til(A.lejr, 'Alma', {}));
    assert.deepEqual([(await krav(A.lejr, 'Alma')).id, (await krav(A.lejr, 'Alma')).rest], [k.id, 500]);
    ok(await adm(`/api/betaling/krav/${k.id}/betalt`, 'POST', {}));
    assert.deepEqual([(await krav(A.lejr, 'Alma')).betalt, (await krav(A.lejr, 'Alma')).rest, (await krav(A.lejr, 'Alma')).tilbage], [1000, 0, 0]);
});

test('fuldt: venteliste uden krav, og kravet kommer med pladsen', async () => {
    assert.equal(ok(await adm(`/api/arrangementer/${A.lejr}/deltagere`, 'POST', { medlem_id: M.Carl })).status, 'venteliste');
    assert.equal(await krav(A.lejr, 'Carl'), undefined);
    ok(await adm(`/api/arrangementer/${A.lejr}/deltagere/${M.Carl}`, 'PUT', { status: 'plads' }));
    assert.equal((await krav(A.lejr, 'Carl')).rest, 500);
});

test('efter fristen er en plads bindende for familien, men klubben kan tage en af', async () => {
    await rodQuery(K.db, 'UPDATE arrangementer SET frist = ? WHERE id = ?', [dag(-1), A.lejr]);
    assert.equal((await fra(A.lejr, 'Alma')).status, 400);
    assert.equal((await ms(`/arrangementer/${A.lejr}/tilmeld/${M.Alma}`, 'PUT', { svar: 'x' })).status, 400);
    assert.equal(ok(await ms('/')).arrangementer[0].kan, false);
    ok(await adm(`/api/arrangementer/${A.lejr}/deltagere/${M.Carl}`, 'DELETE'));
    assert.equal(await krav(A.lejr, 'Carl'), undefined);
});

test('ny pris og ny dato: ubetalte krav følger med, betalte står fast, og der kommer ikke to', async () => {
    const lejr = await et(A.lejr);
    const om = `${Number(idag.slice(0, 4)) + 2}-08-01`;
    ok(await adm(`/api/arrangementer/${A.lejr}`, 'PUT', { ...lejr, pris: 600, start: om, slut: om, frist: om }));
    assert.deepEqual([(await krav(A.lejr, 'Bo')).rest, (await krav(A.lejr, 'Alma')).rest], [600, 0]);
    const alle = ok(await adm('/api/betaling')).krav.filter(k => k.arrangement_id === A.lejr);
    assert.deepEqual([alle.length, new Set(alle.map(k => k.saeson)).size], [2, 1]);
});

test('to arrangementer i samme sæson er to krav, og de rører ikke kontingentet', async () => {
    const hold = ok(await adm('/api/traening/hold', 'POST', { navn: 'U13', gruppe: 'ungdom', pris: 800, rabat: true, tider: [] })).id;
    ok(await adm(`/api/traening/hold/${hold}/spillere`, 'POST', { medlem_id: M.Alma }));
    A.ks = await nyt({ navn: 'Klubmesterskab', pris: 100, raekker: 'Single\nDouble\nMix', flere_raekker: true });
    assert.equal((await til(A.ks, 'Alma', {})).status, 400, 'skal vælge');
    ok(await til(A.ks, 'Alma', { raekker: ['Mix', 'Single'] }));
    const mine = ok(await adm('/api/betaling')).krav.filter(k => k.medlem_id === M.Alma);
    assert.deepEqual(mine.map(k => [k.hold_navn, k.pris, k.rest]), [['Sommerlejr', 500, 0], ['U13', 800, 800], ['Klubmesterskab', 100, 100]]);
    assert.deepEqual((await et(A.ks)).deltagere[0].raekker, ['Single', 'Mix']);
    // Et valg, nogen har taget, kan ikke fjernes
    assert.equal((await adm(`/api/arrangementer/${A.ks}`, 'PUT', { ...(await et(A.ks)), raekker: 'Single\nDouble' })).status, 400);
    ok(await ms(`/arrangementer/${A.ks}/tilmeld/${M.Alma}`, 'PUT', { raekker: ['Double'] }));
    ok(await adm(`/api/arrangementer/${A.ks}`, 'PUT', { ...(await et(A.ks)), raekker: 'Single\nDouble' }));
    ok(await adm('/api/betaling/rykker', 'POST', { medlemmer: [M.Alma] }));
    const m = mails().pop();
    assert.match(m.emne, /^Betaling for Alma Holm mangler$/);
    assert.match(m.tekst, /Klubmesterskab: 100 kr\./);
});

test('aflyst: ubetalte krav væk, betalte til tilbagebetaling, og familien ser det', async () => {
    assert.equal((await adm(`/api/arrangementer/${A.lejr}`, 'DELETE')).status, 400, 'der er tilmeldte');
    ok(await adm(`/api/arrangementer/${A.lejr}/aflys`, 'POST'));
    assert.equal(await krav(A.lejr, 'Bo'), undefined);
    assert.equal((await krav(A.lejr, 'Alma')).tilbage, 500);
    const a = ok(await ms('/')).arrangementer.find(x => x.id === A.lejr);
    assert.deepEqual([a.aflyst, a.kan, a.mine.length], [true, false, 1]);
    const foer = mails().length;
    const s = ok(await adm(`/api/arrangementer/${A.lejr}/mail`, 'POST', { emne: 'Aflyst', tekst: 'Vi må desværre aflyse.' }));
    assert.deepEqual([s.sendt, s.uden, mails().slice(foer).map(m => m.til)], [1, 1, ['lejrmor@example.dk']]);
    ok(await adm(`/api/arrangementer/${A.voksen}`, 'DELETE'));
});

test('en bruger uden siden kommer ikke ind, og et år efter slettes tilmeldingerne, men ikke betalingen', async () => {
    const b = ok(await adm('/api/club-admin/users', 'POST', { username: 'kasserer', pagePermissions: ['betaling'] }));
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'kasserer', password: b.midlertidigKode } }));
    const t = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token, body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-kasserer' } })).token;
    assert.equal((await kald('/api/arrangementer', { host: K.host, token: t })).status, 403);

    await rodQuery(K.db, 'UPDATE arrangementer SET start = ?, slut = ? WHERE id = ?', [dag(-370), dag(-370), A.ks]);
    await require('../../config/medlemSletning').koerAlle({ log: { log() {}, error: (...x) => assert.fail(x.join(' ')) }, kun: [K.id] });
    const n = async (sql) => Number((await rodQuery(K.db, sql))[0].n);
    assert.equal(await n(`SELECT COUNT(*) AS n FROM arrangementer WHERE id = ${A.ks}`), 0);
    assert.equal(await n(`SELECT COUNT(*) AS n FROM arrangement_tilmeldinger WHERE arrangement_id = ${A.ks}`), 0);
    assert.equal(await n(`SELECT COUNT(*) AS n FROM betalingskrav WHERE arrangement_id = ${A.ks}`), 1);
    assert.equal((await krav(A.ks, 'Alma')).rest, 100, 'kravet står der stadig');
});
