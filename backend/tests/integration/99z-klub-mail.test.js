/**
 * Klubbens egen mail (Indstillinger → Mail): opsætning, afsendelse, og hvad der sker,
 * når den fejler. Mails gennem den fælles afsender står i MAIL_FIL (koer.js).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const falsk = require('./falskSmtp');

const API = '/api/klub-mail', ADR = 'kontakt@example.dk', KODE = 'klubbens-opdigtede-kode';
let K, L, sa, smtp, hold;
after(async () => { if (smtp) await smtp.stop(); await require('../../config/tenantPools').closeAll(); });
const som = (k, token = k.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: k.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const faelles = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const opsat = (mere = {}) => ({ udbyder: 'anden', adresse: ADR, host: 'localhost', port: String(smtp.port), kode: KODE, ...mere });
const holdmail = (emne) => som(K)(`/api/traening/hold/${hold}/mail`, 'POST', { emne, tekst: 'Hej alle' });
// Mailen til klubben og fejlen gemmes i master: begynd forfra
const dele = (k, d) => kald(`/api/super-admin/clubs/${k.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: d } });

before(async () => {
    K = await opretKlub('klubmail', 'Mailhuset');
    L = await opretKlub('klubmail2', 'Naboerne');
    sa = await superToken();
    smtp = await falsk.start({ bruger: ADR, kode: KODE });
});

test('kun klubber med klubstyring, og kun med adgang til Indstillinger', async () => {
    assert.equal((await som(K)(API)).status, 404);
    ok(await dele(K, ['minside', 'aflysning'])); ok(await dele(L, ['minside']));
    assert.equal((await som(K, null)(API)).status, 401);
    assert.equal((await som(L, K.adminToken)(API)).status, 403);
    ok(await kald(`/api/super-admin/clubs/${K.id}/admins`, { method: 'POST', host: ADMIN_HOST, token: sa, body: { username: 'traener', password: 'opdigtet-kode-1', pagePermissions: ['fremmoede'] } }));
    const t = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: 'opdigtet-kode-1' } })).token;
    assert.equal((await som(K, t)(API)).status, 403);
    assert.equal(ok(await som(K)(API)).opsat, null);
});

test('en forkert kode gemmes ikke; den rigtige giver en testmail fra klubbens adresse', async () => {
    const nej = await som(K)(API, 'PUT', opsat({ kode: 'forkert' }));
    assert.equal(nej.status, 400);
    assert.match(nej.body.error, /afviste login/);
    assert.equal(ok(await som(K)(API)).opsat, null);

    const d = ok(await som(K)(API, 'PUT', opsat()));
    assert.deepEqual([d.opsat.adresse, d.opsat.navn, d.opsat.loft], [ADR, 'Mailhuset', 500]);
    assert.ok(!JSON.stringify(d).includes(KODE), 'koden sendes ikke tilbage');
    assert.deepEqual([smtp.mails.length, smtp.mails[0].til, smtp.mails[0].fra], [1, ADR, ADR]);
    assert.match(smtp.mails[0].raa, /From: Mailhuset <kontakt@example\.dk>/);
    assert.equal(smtp.ukrypteret, 0);
    const [r] = await rodQuery('badminton_master', "SELECT vaerdi FROM indstillinger WHERE noegle LIKE 'klubmail\\_%'");
    assert.ok(!r.vaerdi.includes(KODE) && !r.vaerdi.includes(ADR), 'krypteret');
    assert.ok(!JSON.stringify(ok(await som(K)('/api/backup'))).includes('klubmail_'), 'ikke med i klubbens backup');
    assert.equal(ok(await som(L)(API)).opsat, null, 'naboklubben har ikke fået den');
});

test('den gemte kode følger ikke med til en anden server', async () => {
    assert.equal((await som(K)(API, 'PUT', opsat({ kode: '', host: 'smtp.example.org', port: '587' }))).status, 400);
    assert.equal((await som(K)(API, 'PUT', opsat({ kode: '', bruger: 'anden@example.dk' }))).status, 400);
    assert.equal(ok(await som(K)(API, 'PUT', opsat({ kode: '', navn: 'Mailhuset Badminton' }))).opsat.navn, 'Mailhuset Badminton');
});

test('holdmails går gennem klubbens mail og tæller ikke i det fælles loft; koder gør ikke', async () => {
    const m = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', mail: 'alma@example.dk' })).id;
    const b = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Holm', mail: 'bo@example.dk' })).id;
    hold = ok(await som(K)('/api/traening/hold', 'POST', { navn: 'U11', gruppe: 'ungdom', tider: [1, 2, 3, 4, 5, 6, 7].map(ugedag => ({ ugedag, fra: '16.00', til: '17.00' })) })).id;
    for (const id of [m, b]) ok(await som(K)(`/api/traening/hold/${hold}/spillere`, 'POST', { medlem_id: id }));
    assert.equal(ok(await som(K)(`/api/traening/hold/${hold}/mail`)).afsender, ADR);
    const antal = async (som) => (await rodQuery('badminton_master', `SELECT COALESCE(SUM(vaerdi), 0) AS n FROM indstillinger WHERE noegle LIKE '${som}'`))[0].n;
    const foer = { f: faelles().length, s: smtp.mails.length, loft: await antal('mail\\_antal\\_%') };
    assert.equal(ok(await holdmail('Husk ketsjer')).sendt, 2);
    assert.equal(smtp.mails.length, foer.s + 2);
    assert.equal(faelles().length, foer.f);
    assert.equal(await antal('mail\\_antal\\_%'), foer.loft);
    assert.equal(Number(await antal('mail\\_klub\\_%')), 2);
    assert.doesNotMatch(smtp.mails.at(-1).raa, /kan ikke besvares/, 'svar går til klubbens adresse');

    // En kode i klubbens Sendt post kunne læses af andre
    ok(await kald('/api/minside/kode', { method: 'POST', host: K.host, body: { mail: 'alma@example.dk' } }));
    assert.equal(smtp.mails.length, foer.s + 2);
    assert.match(faelles().at(-1).emne, /Din kode/);
    // Naboklubben sender som før
    ok(await kald('/api/minside/kode', { method: 'POST', host: L.host, body: { mail: 'x@example.dk' } }));
});

test('en ukendt modtager er ikke en fejl i klubbens opsætning', async () => {
    smtp.nej = { til: /^bo@/ };
    const r = ok(await holdmail('Ny tid'));
    assert.deepEqual([r.sendt, r.fejlet], [1, 1]);
    assert.equal(ok(await som(K)(API)).fejl, null);
    smtp.nej = {};
});

test('fejler klubbens mail: klubben får besked én gang, aflysninger sendes alligevel, og resten venter', async () => {
    smtp.nej = { kode: true };
    ok(await som(K)(API));
    // Ny forbindelse, som når udbyderen har skiftet koden
    await smtp.stop();
    const port = smtp.port, mails = smtp.mails;
    smtp = await falsk.start({ port, bruger: ADR, kode: 'skiftet' });
    const foer = faelles().length;
    const r = ok(await holdmail('Tredje mail'));
    assert.deepEqual([r.sendt, r.fejlet], [0, 2]);
    assert.ok(smtp.logins <= 2, `${smtp.logins} forsøg: kontoen må ikke spærres af mange forkerte login`);
    const besked = faelles().slice(foer);
    assert.deepEqual(besked.map(x => [x.til, x.emne]), [[ADR, 'Klubbens mail virker ikke i BadmintonApp']]);
    assert.match(ok(await som(K)(API)).fejl.tekst, /afviste login/);

    const dag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date(Date.now() + 86400000));
    const a = ok(await som(K)(`/api/aflysning/hold/${hold}`, 'POST', { dato: dag, giv_besked: true, besked: '' }));
    assert.equal(a.sendt, 2, JSON.stringify(a));
    const sidste = faelles().slice(foer + 1);
    assert.deepEqual(sidste.map(x => x.til).sort(), ['alma@example.dk', 'bo@example.dk']);
    assert.ok(sidste.every(x => x.svarTil === ADR), 'svar når stadig klubben');

    // Rettet: fejlen er væk, og klubbens mail bruges igen
    assert.equal(ok(await som(K)(API, 'PUT', opsat({ kode: 'skiftet' }))).fejl, null);
    assert.equal(smtp.mails.length, 1);
    assert.ok(mails.length);
});

test('fjernet: mails kommer fra BadmintonApp igen, og koden er væk', async () => {
    assert.equal(ok(await som(K)(API, 'DELETE')).opsat, null);
    assert.equal((await rodQuery('badminton_master', "SELECT 1 FROM indstillinger WHERE noegle LIKE 'klubmail%'")).length, 0);
    assert.equal((await som(K)(API + '/test', 'POST')).status, 404);
});
