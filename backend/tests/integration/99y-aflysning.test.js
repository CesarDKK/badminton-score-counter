/**
 * Aflysning af én træning gennem databasen: klubben og træneren aflyser, holdet og
 * de voksne får mail (MAIL_FIL), og aflysningen ses på Fremmøde, Min side og
 * ugeplanen. En træner kan ikke røre andres hold. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa, traener, idag, holdId, andetHold, mor;
const M = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const mails = () => (fs.existsSync(process.env.MAIL_FIL) ? fs.readFileSync(process.env.MAIL_FIL, 'utf8') : '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const plusDage = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const D = (n) => plusDage(idag, n);
// Mailene, som ét kald gav
async function medMails(fn) {
    const foer = mails().length;
    const svar = await fn();
    return { svar, sendt: mails().slice(foer) };
}
const aflys = (dato, besked, token, hold = holdId) => som(K, token)(`/api/aflysning/hold/${hold}`, 'POST', { dato, besked });
const alligevel = (dato, token, hold = holdId) => som(K, token)(`/api/aflysning/hold/${hold}/${dato}`, 'DELETE');

before(async () => {
    K = await opretKlub('aflys', 'Aflysklubben');
    L = await opretKlub('aflys2', 'Naboklubben');
    sa = await superToken();
    ok(await kontakt(K, ['traening', 'minside']));
    idag = ok(await som(K)('/api/traening')).idag;
    const tider = [1, 2, 3, 4, 5, 6, 7].map(ugedag => ({ ugedag, fra: '17', til: '18.30' }));
    const saeson = { saeson_start: plusDage(idag, -30), saeson_slut: plusDage(idag, 60) };
    holdId = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U11 øvede', pladser: 3, tider, ...saeson })).id;
    andetHold = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'Senior', gruppe: 'senior', tider, ...saeson })).id;
    const familie = { navn: 'Familien Holm', kontakter: [{ navn: 'Mor Holm', mail: 'mor-aflys@example.dk', telefon: '' }, { navn: 'Far Holm', mail: 'far-aflys@example.dk', telefon: '' }] };
    for (const [fornavn, mail, f] of [['Alma', '', familie], ['Bo', 'bo-aflys@example.dk', null], ['Carl', '', null], ['Dan', 'venteliste-aflys@example.dk', null]]) {
        M[fornavn] = ok(await som(K)('/api/medlemmer', 'POST', { fornavn, efternavn: 'Holm', foedselsdato: '2016-05-05', mail, familie: f })).id;
        ok(await som(K)(`/api/traening/hold/${holdId}/spillere`, 'POST', { medlem_id: M[fornavn] }));
    }
    const b = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'traener', pagePermissions: ['fremmoede'] }));
    const traenerId = ok(await som(K)('/api/club-admin/users')).brugere.find(u => u.username === 'traener').id;
    const l = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: b.midlertidigKode } }));
    traener = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: l.token, body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-traener' } })).token;
    const h = ok(await som(K)('/api/traening')).hold.find(x => x.id === holdId);
    ok(await som(K)(`/api/traening/hold/${holdId}`, 'PUT', { ...h, traenere: [traenerId] }));
    // Mor har et login til Min side
    const adr = 'mor-aflys@example.dk';
    ok(await kald('/api/minside/kode', { method: 'POST', host: K.host, body: { mail: adr } }));
    const kode = mails().filter(m => m.til === adr).pop().tekst.match(/\b(\d{6})\b/)[1];
    mor = ok(await kald('/api/minside/adgangskode', { method: 'POST', host: K.host, body: { mail: adr, kode, adgangskode: 'mor-holms-kode-1' } })).token;
});

test('slået fra: ingen aflysning og ingen knap — også for en klub uden klubstyring', async () => {
    assert.equal((await aflys(D(2))).status, 404);
    assert.equal((await som(K)(`/api/aflysning/hold/${holdId}`)).status, 404);
    assert.equal((await som(L)(`/api/aflysning/hold/${holdId}`)).status, 404);
    assert.equal(ok(await som(K)('/api/traening')).medAflysning, false);
    ok(await kontakt(K, ['traening', 'minside', 'aflysning']));
    assert.equal(ok(await som(K)('/api/traening')).medAflysning, true);
    assert.equal((await kald(`/api/aflysning/hold/${holdId}`, { host: K.host })).status, 401, 'uden login');
    assert.equal((await kald(`/api/aflysning/hold/${holdId}`, { host: K.host, token: L.adminToken })).status, 403, 'naboens login');
});

test('træneren aflyser på sit eget hold: holdet og begge forældre får hver sin mail', async () => {
    const v = ok(await som(K, traener)(`/api/aflysning/hold/${holdId}`));
    assert.deepEqual([v.hold.navn, v.mail, v.modtagere, v.uden], ['U11 øvede', true, 3, ['Carl Holm']]);
    assert.ok(v.dage.length === 8 && v.dage.every(d => d.aflyst === null));
    const { svar, sendt } = await medMails(() => aflys(D(2), 'Hallen er lukket', traener));
    assert.equal(svar.status, 201);
    assert.deepEqual([svar.body.sendt, svar.body.fejlet, svar.body.uden], [3, 0, ['Carl Holm']]);
    assert.deepEqual(sendt.map(m => m.til).sort(), ['bo-aflys@example.dk', 'far-aflys@example.dk', 'mor-aflys@example.dk'], 'ikke ventelisten');
    assert.match(sendt[0].emne, /^Aflyst: U11 øvede, .+ kl\. 17\.00$/);
    assert.match(sendt[0].tekst, /er aflyst\.\n\nHallen er lukket\n\nNæste træning er /);
    assert.deepEqual((await rodQuery(K.db, 'SELECT af, mails, besked FROM traening_aflysninger')).map(r => ({ ...r })), [{ af: 'traener', mails: 3, besked: 'Hallen er lukket' }]);
    const igen = await medMails(() => aflys(D(2), '', traener));
    assert.deepEqual([igen.svar.status, igen.sendt.length], [409, 0], 'en gang til giver ikke en mail mere');
});

test('træneren kan ikke aflyse, se eller fortryde på et andet hold', async () => {
    ok(await aflys(D(3), '', undefined, andetHold));
    const { sendt } = await medMails(async () => {
        assert.equal((await aflys(D(2), 'x', traener, andetHold)).status, 404);
        assert.equal((await som(K, traener)(`/api/aflysning/hold/${andetHold}`)).status, 404);
        assert.equal((await alligevel(D(3), traener, andetHold)).status, 404);
    });
    assert.equal(sendt.length, 0);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM traening_aflysninger WHERE hold_id = ?', [andetHold]))[0].n, 1);
});

test('dage, der ikke kan aflyses: forbi, i en ferie, efter sæsonen eller med fremmøde', async () => {
    ok(await som(K)('/api/traening/fridage', 'PUT', { fridage: [{ fra: D(4), til: '', navn: 'Lukket' }] }));
    for (const dato of [D(-1), D(4), D(100), 'i morgen', undefined]) assert.equal((await aflys(dato)).status, 400, String(dato));
    assert.equal((await aflys(D(5), 'x'.repeat(301))).status, 400);
    await rodQuery(K.db, 'INSERT INTO traening_fremmoede (hold_id, dato, medlem_id, moedt) VALUES (?, ?, ?, 1)', [holdId, D(1), M.Bo]);
    assert.equal((await aflys(D(1))).status, 409);
    await rodQuery(K.db, 'DELETE FROM traening_fremmoede WHERE dato = ?', [D(1)]);
});

test('aflysningen ses på Træningshold, Fremmøde, Min side og ugeplanen', async () => {
    ok(await aflys(D(1), 'Træneren er til stævne'));
    const h = ok(await som(K)('/api/traening')).hold.find(x => x.id === holdId);
    assert.deepEqual(h.aflyste.map(a => a.dato), [D(1), D(2)]);
    const f = ok(await som(K, traener)(`/api/traening/hold/${holdId}/fremmoede?dato=${D(1)}`));
    assert.deepEqual([f.aflyste, f.aflyst.besked, f.medAflysning], [[D(1)], 'Træneren er til stævne', true]);

    const alma = ok(await kald('/api/minside', { host: K.host, token: mor })).medlemmer.find(m => m.id === M.Alma);
    assert.deepEqual(alma.hold[0].aflyste.map(a => [a.dato, a.besked]), [[D(1), 'Træneren er til stævne'], [D(2), 'Hallen er lukket']]);
    assert.ok(![D(1), D(2)].includes(alma.hold[0].naeste.dato), 'den næste træning er en, der bliver til noget');

    const aabent = ok(await kald('/api/klub-hold', { host: K.host }));
    assert.deepEqual(aabent.plan.find(p => p.navn === 'U11 øvede').aflyst, [D(1), D(2)]);
    assert.doesNotMatch(JSON.stringify(aabent), /stævne|lukket på|Hallen er|traener/, 'beskeden er kun til holdet');
});

test('på en aflyst dag føres der ikke fremmøde', async () => {
    await rodQuery(K.db, 'INSERT INTO traening_aflysninger (hold_id, dato) VALUES (?, ?)', [holdId, D(-1)]);
    const r = await som(K, traener)(`/api/traening/hold/${holdId}/fremmoede`, 'PUT', { dato: D(-1), medlem_id: M.Bo, moedt: true });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /aflyst/);
});

test('fortryd: holdet får mail om, at der er træning alligevel', async () => {
    const { svar, sendt } = await medMails(() => alligevel(D(2), traener));
    assert.deepEqual([ok(svar).sendt, sendt.length], [3, 3]);
    assert.match(sendt[0].emne, /^Træning alligevel: U11 øvede/);
    assert.equal((await alligevel(D(2), traener)).status, 404);
    // Fik ingen besked om aflysningen, får ingen besked om, at den er fortrudt
    await rodQuery(K.db, 'UPDATE traening_aflysninger SET mails = 0 WHERE hold_id = ? AND dato = ?', [holdId, D(1)]);
    const stille = await medMails(() => alligevel(D(1)));
    assert.deepEqual([ok(stille.svar).sendt, stille.sendt.length], [0, 0]);
});

test('to tryk på samme tid giver én mail hver, og der er et loft pr. time', async () => {
    const { svar, sendt } = await medMails(() => Promise.all([aflys(D(6)), aflys(D(6)), aflys(D(6))]));
    assert.deepEqual([svar.map(r => r.status).sort(), sendt.length], [[201, 409, 409], 3]);
    for (let i = 0; i < 10; i++) await rodQuery(K.db, "INSERT INTO medlem_mails (til, emne) VALUES ('Hold: U11 øvede', 'x')");
    assert.equal((await aflys(D(7))).status, 429);
    assert.equal((await alligevel(D(6))).status, 429);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM traening_aflysninger WHERE hold_id = ? AND dato IN (?, ?)', [holdId, D(6), D(7)]))[0].n, 1, 'loftet ændrede intet');
});

test('slettes holdet, går dets aflysninger med', async () => {
    ok(await som(K)(`/api/traening/hold/${holdId}`, 'DELETE'));
    assert.deepEqual((await rodQuery(K.db, 'SELECT hold_id FROM traening_aflysninger')).map(r => r.hold_id), [andetHold]);
});
