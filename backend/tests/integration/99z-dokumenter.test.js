/**
 * Dokumenter til bestyrelse og udvalg gennem databasen og disken. Det vigtigste er, hvem der
 * IKKE kan åbne filerne: andre brugere, "Alle sider", super-admin, naboklubben og alle uden
 * login, også på filens egen adresse. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { closeAll } = require('../../config/tenantPools');

const PORT = Number(process.env.TEST_PORT || 3999);
const PDF = Buffer.from('%PDF-1.7\nHemmeligt referat');
let K, anne, bo, anneId;
const M = {}, U = {};
after(async () => { await closeAll(); await require('../../config/masterDatabase').pool.end().catch(() => {}); });
const som = (token = K.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const db = (sql, v) => rodQuery(K.db, sql, v);
const mappe = () => path.join(process.env.UPLOAD_DIR, K.db, '.dokumenter');
const paaDisk = () => (fs.existsSync(mappe()) ? fs.readdirSync(mappe()) : []);

function send(sti, filnavn, indhold, { token = anne, mappe: m = 0 } = {}) {
    const g = '----dok';
    const krop = Buffer.concat([...Object.entries({ filnavn, mappe: m }).map(([n, v]) => Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`)),
        Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="fil"; filename="fil"\r\nContent-Type: application/octet-stream\r\n\r\n`), indhold, Buffer.from(`\r\n--${g}--\r\n`)]);
    return new Promise((resolve, reject) => {
        const r = require('node:http').request({ host: '127.0.0.1', port: PORT, path: sti, method: 'POST',
            headers: { Host: K.host, 'Content-Type': `multipart/form-data; boundary=${g}`, 'Content-Length': krop.length, Authorization: `Bearer ${token}` } }, (res) => {
            let s = '';
            res.on('data', x => { s += x; });
            res.on('end', () => { let body = s; try { body = JSON.parse(s); } catch { /* ikke JSON */ } resolve({ status: res.statusCode, body }); });
        });
        r.on('error', reject);
        r.end(krop);
    });
}
async function nyBruger(username, pagePermissions, medlemId) {
    const ny = ok(await som()('/api/club-admin/users', 'POST', { username, pagePermissions, email: `${username}@example.dk`, medlemId }));
    const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username, password } })).token;
    const kode = `egen-kode-${username}`;
    ok(await som(await login(ny.midlertidigKode))('/api/club-admin/password', 'PUT', { currentPassword: ny.midlertidigKode, newPassword: kode }));
    return { id: ny.bruger.id, token: await login(kode) };
}
const iListen = async (token = anne, u = U.best) => ok(await som(token)(`/api/dokumenter/i/${u}`));

const nyMappe = async (navn, over = 0, token = anne) => ok(await som(token)(`/api/dokumenter/i/${U.best}/mapper`, 'POST', { navn, over })).id;
const P = {};   // mapperne

before(async () => {
    K = await opretKlub('dokumenter', 'Dokumentklubben');
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: await superToken(), body: { aktiv: true, dele: ['dokumenter'] } }));
    for (const n of ['Anne', 'Bo', 'Carl']) M[n] = ok(await som()('/api/medlemmer', 'POST', { fornavn: n, efternavn: 'Prøve', foedselsdato: '1980-05-05', roller: n === 'Carl' ? [] : ['bestyrelse'] })).id;
    ({ token: anne, id: anneId } = await nyBruger('anne', ['dokumenter'], M.Anne));
    ({ token: bo } = await nyBruger('bo', ['dokumenter'], M.Bo));
    U.best = ok(await som()('/api/dokumenter/udvalg', 'POST', { navn: 'Bestyrelsen' })).id;
    U.ung = ok(await som()('/api/dokumenter/udvalg', 'POST', { navn: 'Ungdomsudvalget' })).id;
    ok(await som()(`/api/dokumenter/udvalg/${U.best}/medlem/${M.Anne}`, 'PUT', { til: true }));
    ok(await som()(`/api/dokumenter/udvalg/${U.ung}/medlem/${M.Bo}`, 'PUT', { til: true }));
});

test('udvalg: ét af hvert navn, og kun den med opgaven kan komme med', async () => {
    assert.equal((await som()('/api/dokumenter/udvalg', 'POST', { navn: ' bestyrelsen ' })).status, 409);
    assert.equal((await som()('/api/dokumenter/udvalg', 'POST', { navn: ' ' })).status, 400);
    assert.equal((await som()(`/api/dokumenter/udvalg/${U.best}/medlem/${M.Carl}`, 'PUT', { til: true })).status, 409);
    assert.equal((await som(anne)('/api/dokumenter/udvalg')).status, 403, 'kun den, der styrer brugerne');
    assert.equal((await som(anne)(`/api/dokumenter/udvalg/${U.ung}/medlem/${M.Anne}`, 'PUT', { til: true })).status, 403);
    assert.deepEqual((await db("SELECT bruger, detaljer FROM club_admin_log WHERE handling = 'udvalg_til' ORDER BY id")).map(r => [r.bruger, r.detaljer]), [['anne', 'Bestyrelsen'], ['bo', 'Ungdomsudvalget']]);
    assert.deepEqual(ok(await som(anne)('/api/dokumenter')).udvalg, [{ id: U.best, navn: 'Bestyrelsen', slags: null, medlemmer: [{ navn: 'Anne Prøve', mig: true, login: true }] }]);
});

test('en fil lægges op, hentes igen og får en ny udgave', async () => {
    P.ref = await nyMappe('Referater');
    const { id } = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'Referat påske.pdf', PDF, { mappe: P.ref }));
    const [f] = (await iListen()).filer;
    assert.deepEqual([f.id, f.navn, f.mappe, f.type, f.af], [id, 'Referat påske', P.ref, 'PDF', 'Anne Prøve']);
    ok(await send(`/api/dokumenter/filer/${id}/udgaver`, 'nyt.docx', Buffer.from('PK\x03\x04nyt', 'latin1')));
    const { udgaver } = ok(await som(anne)(`/api/dokumenter/filer/${id}`));
    assert.deepEqual(udgaver.map(u => u.endelse), ['docx', 'pdf']);
    const r = await som(anne)(`/api/dokumenter/filer/${id}/udgaver/${udgaver[1].id}`);
    assert.equal(r.body, PDF.toString());
    assert.match(r.headers['content-disposition'], /^attachment; filename="Referat påske\.pdf"/);
    assert.match(r.headers['cache-control'], /no-store/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
});

test('ingen andre kan se eller hente filen', async () => {
    const f = (await iListen()).filer[0];
    const { udgaver: [u] } = ok(await som(anne)(`/api/dokumenter/filer/${f.id}`));
    const stier = [[`i/${U.best}`, 'GET'], [`filer/${f.id}`, 'GET'], [`filer/${f.id}/udgaver/${u.id}`, 'GET'], [`filer/${f.id}/udgaver/${u.id}/pdf`, 'GET'], [`filer/${f.id}`, 'PUT', { navn: 'x' }], [`filer/${f.id}`, 'DELETE'],
        [`filer/${f.id}/hent-tilbage`, 'POST'], [`i/${U.best}/papirkurv`, 'DELETE'], [`i/${U.best}/mapper`, 'POST', { navn: 'x' }], [`mapper/${P.ref}`, 'PUT', { navn: 'x' }], [`mapper/${P.ref}`, 'DELETE'], [`mapper/${P.ref}/hent-tilbage`, 'POST'], [`i/${U.best}/besked`, 'POST', {}], [`i/${U.best}/links`, 'POST', { navn: 'x', link: 'https://x.dk' }],
        ...['slet', 'flyt', 'hent'].map(x => [`i/${U.best}/${x}`, 'POST', { filer: [f.id], til: 0 }])];
    const uden = await nyBruger('dan', ['holdkamp']);
    const { kode } = ok(await kald(`/api/super-admin/clubs/${K.id}/aabn`, { method: 'POST', host: ADMIN_HOST, token: await superToken() }));
    const superKlub = ok(await kald('/api/club-admin/super-adgang', { method: 'POST', host: K.host, body: { kode } })).token;
    for (const [sti, method, body] of stier) {
        assert.equal((await som(bo)(`/api/dokumenter/${sti}`, method, body)).status, 404, `andet udvalg: ${method} ${sti}`);
        assert.equal((await som()(`/api/dokumenter/${sti}`, method, body)).status, 404, `alle sider: ${method} ${sti}`);
        assert.equal((await som(superKlub)(`/api/dokumenter/${sti}`, method, body)).status, 404, `super-admin: ${method} ${sti}`);
        assert.equal((await som(uden.token)(`/api/dokumenter/${sti}`, method, body)).status, 403, `uden siden: ${method} ${sti}`);
        assert.equal((await kald(`/api/dokumenter/${sti}`, { method, host: K.host, body })).status, 401, `uden login: ${method} ${sti}`);
    }
    const foer = paaDisk().length;
    for (const token of [bo, K.adminToken]) assert.equal((await send(`/api/dokumenter/i/${U.best}/filer`, 'a.pdf', PDF, { token })).status, 404);
    assert.equal((await send(`/api/dokumenter/filer/${f.id}/udgaver`, 'a.pdf', PDF, { token: bo })).status, 404);
    assert.equal(paaDisk().length, foer, 'afviste filer ligger ikke på disken');
    // Filens egen adresse under /uploads, som ellers er åben for alle
    assert.ok(paaDisk().length > 0);
    for (const p of ['.dokumenter', '%2edokumenter', 'hold/../.dokumenter', './.dokumenter', '%2E%64okumenter']) assert.equal((await kald(`/uploads/${K.db}/${p}/${paaDisk()[0]}`, { host: K.host })).status, 404, p);
    // Listen til den, der styrer brugerne, viser antal, men aldrig navne på filer
    assert.ok(!JSON.stringify(ok(await som()('/api/dokumenter/udvalg'))).includes('Referat'));
    const N = await opretKlub('dokumenter-nabo', 'Naboklubben');
    assert.ok([401, 403, 404].includes((await kald(`/api/dokumenter/filer/${f.id}`, { host: N.host, token: anne })).status));
});

test('Office-filer vises som PDF: laves én gang, gemmes ved filen og forsvinder med den', async () => {
    const DOCX = (s) => Buffer.from(`PK\x03\x04${s}`, 'latin1');
    const kaldt = [];
    let status = 200;
    const office = require('node:http').createServer((req, res) => {
        const b = [];
        req.on('data', x => b.push(x)).on('end', () => { kaldt.push([req.headers['x-endelse'], Buffer.concat(b).toString('latin1'), JSON.stringify(req.headers)]); setTimeout(() => { res.statusCode = status; res.end(status === 200 ? '%PDF-lavet' : ''); }, 100); });
    }).listen(PORT - 5, '127.0.0.1');
    const antalFoer = paaDisk().length;
    const vis = async (id) => { const { udgaver: [u] } = ok(await som(anne)(`/api/dokumenter/filer/${id}`)); return som(anne)(`/api/dokumenter/filer/${id}/udgaver/${u.id}/pdf`); };
    const op = async (n, s) => ok(await send(`/api/dokumenter/i/${U.best}/filer`, n, DOCX(s))).id;
    try {
        const id = await op('Hemmelig dagsorden.docx', 'a');
        const svar = await Promise.all([vis(id), vis(id)]);
        for (const r of [...svar, await vis(id)]) assert.deepEqual([r.status, r.body, r.headers['content-type'], /^attachment/.test(r.headers['content-disposition']), /no-store/.test(r.headers['cache-control'])], [200, '%PDF-lavet', 'application/pdf', true, true]);
        assert.equal(kaldt.length, 1, 'kun lavet én gang');
        assert.deepEqual(kaldt[0].slice(0, 2), ['docx', DOCX('a').toString('latin1')]);
        assert.ok(!/Hemmelig|Bearer/i.test(kaldt[0][2]), 'hverken navn eller login sendes med');
        assert.equal(paaDisk().length, antalFoer + 2);

        // Optaget: prøv igen. Kan ikke laves om: tjenesten spørges ikke igen
        const nr2 = await op('b.docx', 'b');
        status = 503;
        assert.equal((await vis(nr2)).status, 503);
        status = 422;
        assert.equal((await vis(nr2)).status, 422);
        assert.match((await vis(nr2)).body.error, /Hent den/);
        assert.equal(kaldt.length, 3);
        const pdf = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'c.pdf', PDF)).id;
        assert.equal((await vis(pdf)).status, 400);

        // Natjobbet: en kopi, ingen har set i 30 dage, ryddes, og filen bliver
        const { rydFiler } = require('../../config/dokumenter');
        const q = (sql) => db(sql), kopi = paaDisk().find(n => n.endsWith('.pdf'));
        const alder = (dage) => { const t = Date.now() / 1000 - dage * 86400; fs.utimesSync(path.join(mappe(), kopi), t, t); };
        alder(29); await rydFiler(q, K.db);
        assert.ok(paaDisk().includes(kopi));
        alder(31); await rydFiler(q, K.db);
        assert.ok(!paaDisk().includes(kopi) && paaDisk().includes(kopi.slice(0, -4)));

        // Slettet for altid: kopien også
        status = 200;
        ok(await vis(id));
        for (const x of [id, nr2, pdf]) ok(await som(anne)(`/api/dokumenter/filer/${x}`, 'DELETE'));
        assert.equal((await vis(id)).status, 409, 'i papirkurven');
        ok(await som(anne)(`/api/dokumenter/i/${U.best}/papirkurv`, 'DELETE'));
        assert.equal(paaDisk().length, antalFoer);
    } finally { office.closeAllConnections(); await new Promise(r => office.close(r)); }
    const uden = await op('d.docx', 'd');
    assert.equal((await vis(uden)).status, 503, 'tjenesten er nede');
    ok(await som(anne)(`/api/dokumenter/filer/${uden}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/i/${U.best}/papirkurv`, 'DELETE'));
});

test('flere på én gang: hent som zip, flyt, slet og fortryd', async () => {
    const paa = (hvad, body, token = anne, u = U.best) => som(token)(`/api/dokumenter/i/${u}/${hvad}`, 'POST', body);
    const op = async (n, m, s = n) => ok(await send(`/api/dokumenter/i/${U.best}/filer`, n, Buffer.from(`%PDF-1.7 ${s}`), { mappe: m })).id;
    const A = await nyMappe('Sæson'), B = await nyMappe('..', A), C = await nyMappe('Andet');
    const [a, b, c, d1, d2] = [await op('Æble.pdf', A), await op('dyb.pdf', B), await op('løs.pdf', 0), await op('ens.pdf', 0, 'et'), await op('ens.pdf', C, 'to')];
    const l = ok(await som(anne)(`/api/dokumenter/i/${U.best}/links`, 'POST', { navn: 'Årshjul', link: 'https://docs.example.dk/1', mappe: A })).id;
    const hent = (body) => new Promise((resolve, reject) => {
        const r = require('node:http').request({ host: '127.0.0.1', port: PORT, path: `/api/dokumenter/i/${U.best}/hent`, method: 'POST', headers: { Host: K.host, 'Content-Type': 'application/json', Authorization: `Bearer ${anne}` } }, (res) => {
            const x = [];
            res.on('data', y => x.push(y)).on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], laengde: Number(res.headers['content-length']), body: Buffer.concat(x) }));
        });
        r.on('error', reject);
        r.end(JSON.stringify(body));
    });
    // Mappen med alt i sig; filen, der også er valgt for sig selv, kommer kun med én gang; to med samme navn
    const z = await hent({ filer: [a, c, d1, d2], mapper: [A] });
    assert.deepEqual([z.status, z.type, z.laengde], [200, 'application/zip', z.body.length]);
    const ud = new (require('adm-zip'))(z.body);
    assert.deepEqual(ud.getEntries().map(e => e.entryName).sort(), ['Sæson/_/dyb.pdf', 'Sæson/Æble.pdf', 'Sæson/Årshjul.url', 'ens (2).pdf', 'ens.pdf', 'løs.pdf'].sort());
    assert.equal(ud.readAsText('ens (2).pdf'), '%PDF-1.7 to');
    assert.match(ud.readAsText('Sæson/Årshjul.url'), /URL=https:\/\/docs\.example\.dk\/1/);
    for (const [body, status] of [[{}, 400], [{ filer: [] }, 400], [{ filer: ['1'] }, 400], [{ filer: 'x' }, 400], [{ filer: [999999] }, 409], [{ mapper: [999999] }, 409], [{ mapper: [0] }, 400]]) assert.equal((await hent(body)).status, status, JSON.stringify(body));
    const { lager } = (await db('SELECT lager FROM udvalg_udgaver WHERE fil_id = ?', [c]))[0];
    fs.renameSync(path.join(mappe(), lager), path.join(mappe(), 'gemt'));
    assert.equal((await hent({ filer: [c] })).status, 404, 'mangler på disken');
    fs.renameSync(path.join(mappe(), 'gemt'), path.join(mappe(), lager));

    // Flyt: alt eller intet
    const hvor = async () => { const x = await iListen(); return [x.filer.find(f => f.id === c)?.mappe, x.mapper.find(m => m.id === C)?.over]; };
    assert.equal((await paa('flyt', { filer: [c], mapper: [A], til: B })).status, 400, 'ikke ind i sig selv');
    assert.deepEqual(await hvor(), [0, 0]);
    assert.equal((await paa('flyt', { filer: [c], til: 999999 })).status, 409);
    ok(await paa('flyt', { filer: [c], mapper: [C], til: A }));
    assert.deepEqual(await hvor(), [A, A]);
    // Et andet udvalgs filer kan ikke tages med
    const fremmed = ok(await send(`/api/dokumenter/i/${U.ung}/filer`, 'ung.pdf', PDF, { token: bo })).id;
    for (const x of ['slet', 'flyt', 'hent']) assert.equal((await paa(x, { filer: [fremmed], til: 0 })).status, 409, x);

    // Slet: det, der ligger i en valgt mappe, følger mappen, og det hele kan fortrydes
    const foer = await iListen();
    const slettet = ok(await paa('slet', { filer: [a, d1], mapper: [A, B] }));
    assert.deepEqual(slettet, { filer: [d1], mapper: [A] });
    let nu = await iListen();
    assert.ok(![a, b, c, d1, d2, l].some(x => nu.filer.some(f => f.id === x)));
    assert.equal((await paa('slet', { filer: [d1] })).status, 409, 'allerede slettet');
    assert.equal((await hent({ filer: [a] })).status, 409, 'ligger i en slettet mappe');
    ok(await som(anne)(`/api/dokumenter/mapper/${A}/hent-tilbage`, 'POST'));
    ok(await som(anne)(`/api/dokumenter/filer/${d1}/hent-tilbage`, 'POST'));
    nu = await iListen();
    assert.deepEqual([nu.filer, nu.mapper], [foer.filer, foer.mapper]);
    ok(await paa('slet', { filer: [d1], mapper: [A] }));
    ok(await som(anne)(`/api/dokumenter/i/${U.best}/papirkurv`, 'DELETE'));
    ok(await som(bo)(`/api/dokumenter/filer/${fremmed}`, 'DELETE'));
    ok(await som(bo)(`/api/dokumenter/i/${U.ung}/papirkurv`, 'DELETE'));
});

test('forkerte filer afvises og ligger ikke tilbage', async () => {
    const foer = paaDisk().length;
    for (const [navn, indhold, m] of [['a.html', PDF], ['a.pdf', Buffer.from('<script>')], ['a.docm', Buffer.from('PK\x03\x04')], ['a.pdf', Buffer.alloc(0)], ['a.pdf', PDF, 'x']]) {
        assert.equal((await send(`/api/dokumenter/i/${U.best}/filer`, navn, indhold, { mappe: m })).status, 400, navn);
    }
    assert.equal((await send(`/api/dokumenter/i/${U.best}/filer`, 'a.pdf', PDF, { mappe: 99999 })).status, 409, 'mappen findes ikke');
    const stor = await send(`/api/dokumenter/i/${U.best}/filer`, 'a.pdf', Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024)]));
    assert.deepEqual([stor.status, /25 MB/.test(stor.body.error)], [400, true]);
    assert.equal(paaDisk().length, foer);
    // Klubbens plads
    const [{ id }] = await db('SELECT MAX(id) AS id FROM udvalg_udgaver');
    await db('UPDATE udvalg_udgaver SET bytes = ? WHERE id = ?', [500 * 1024 * 1024, id]);
    assert.match((await send(`/api/dokumenter/i/${U.best}/filer`, 'a.pdf', PDF)).body.error, /plads/);
    await db('UPDATE udvalg_udgaver SET bytes = 10 WHERE id = ?', [id]);
    assert.equal(paaDisk().length, foer);
});

test('links, og mapper i mapper', async () => {
    const m = (id, body, method = 'PUT') => som(anne)(`/api/dokumenter/mapper/${id}`, method, body);
    P.aar = await nyMappe('2026', P.ref);
    P.plan = await nyMappe('Planer');
    const { id } = ok(await som(anne)(`/api/dokumenter/i/${U.best}/links`, 'POST', { navn: 'Årshjul', link: 'https://docs.example.dk/1', mappe: P.plan }));
    assert.equal((await som(anne)(`/api/dokumenter/i/${U.best}/links`, 'POST', { navn: 'x', link: 'javascript:alert(1)' })).status, 400);
    ok(await som(anne)(`/api/dokumenter/filer/${id}`, 'PUT', { navn: 'Årshjul 2027', mappe: P.aar, link: 'https://docs.example.dk/2' }));
    const l = (await iListen()).filer.find(f => f.id === id);
    assert.deepEqual([l.navn, l.mappe, l.link, l.type], ['Årshjul 2027', P.aar, 'https://docs.example.dk/2', 'Link']);

    // Samme navn to steder er i orden, men ikke det samme sted
    P.plan26 = await nyMappe('2026', P.plan);
    assert.equal((await som(anne)(`/api/dokumenter/i/${U.best}/mapper`, 'POST', { navn: 'referater' })).status, 409);
    assert.equal((await m(P.plan26, { navn: '2026', over: P.ref })).status, 409);
    ok(await m(P.plan26, { navn: '2027', over: P.ref }));
    assert.equal((await m(P.ref, { navn: 'Referater', over: P.plan26 })).status, 400, 'ikke ind i sig selv');
    assert.equal((await m(P.ref, { navn: 'Referater', over: P.ref })).status, 400);
    // Højst 6 inden i hinanden, også når en gren flyttes
    let over = P.plan;
    for (let i = 2; i <= 6; i++) over = await nyMappe(`n${i}`, over);
    assert.equal((await som(anne)(`/api/dokumenter/i/${U.best}/mapper`, 'POST', { navn: 'n7', over })).status, 400);
    assert.equal((await m(P.plan, { navn: 'Planer', over: P.ref })).status, 400);
    // En mappe i et andet udvalg kan hverken bruges eller ses
    const fremmed = ok(await som(bo)(`/api/dokumenter/i/${U.ung}/mapper`, 'POST', { navn: 'Lejr' })).id;
    assert.equal((await m(P.plan, { navn: 'Planer', over: fremmed })).status, 409);
    assert.equal((await send(`/api/dokumenter/i/${U.best}/filer`, 'a.pdf', PDF, { mappe: fremmed })).status, 409);
    assert.equal((await som(anne)(`/api/dokumenter/filer/${id}`, 'PUT', { navn: 'x', mappe: fremmed, link: 'https://x.dk' })).status, 409);
    assert.equal((await m(fremmed, undefined, 'DELETE')).status, 404);
});

test('en slettet mappe tager alt med og kan hentes tilbage, som den var', async () => {
    const foer = await iListen();
    const [fil] = foer.filer.filter(f => f.mappe === P.ref);
    ok(await som(anne)(`/api/dokumenter/mapper/${P.ref}`, 'DELETE'));
    let l = await iListen();
    assert.equal(l.filer.length, 0);
    assert.ok(![P.ref, P.aar, P.plan26].some(x => l.mapper.some(m => m.id === x)));
    assert.deepEqual(l.papirkurv, [{ slags: 'mappe', id: P.ref, navn: 'Referater', filer: 2, dage: 30 }]);
    // Filen i den er også slettet, og kan ikke hentes
    const { udgaver: [u] } = ok(await som(anne)(`/api/dokumenter/filer/${fil.id}`));
    assert.equal((await som(anne)(`/api/dokumenter/filer/${fil.id}/udgaver/${u.id}`)).status, 409);
    assert.equal(ok(await som()('/api/dokumenter/udvalg')).find(x => x.id === U.best).filer, 0);
    // Navnet er taget imens
    const ny = await nyMappe('Referater');
    ok(await som(anne)(`/api/dokumenter/mapper/${P.ref}/hent-tilbage`, 'POST'));
    l = await iListen();
    assert.equal(l.mapper.find(m => m.id === P.ref).navn, 'Referater 2');
    assert.deepEqual([l.filer, l.papirkurv], [foer.filer, []]);
    // En fil fra en mappe, der er væk, kommer øverst
    const x = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'x.pdf', PDF, { mappe: ny })).id;
    ok(await som(anne)(`/api/dokumenter/filer/${x}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/mapper/${ny}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/filer/${x}/hent-tilbage`, 'POST'));
    assert.equal((await iListen()).filer.find(f => f.id === x).mappe, 0);
    // Tøm: mappen og filerne i den er væk, også fra disken
    ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'y.pdf', PDF, { mappe: P.plan }));
    const antal = paaDisk().length;
    ok(await som(anne)(`/api/dokumenter/filer/${x}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/mapper/${P.plan}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/i/${U.best}/papirkurv`, 'DELETE'));
    assert.equal(paaDisk().length, antal - 2);
    assert.deepEqual((await db('SELECT id FROM udvalg_mapper WHERE udvalg_id = ? ORDER BY id', [U.best])).map(r => r.id), [P.ref, P.aar, P.plan26]);
});

test('papirkurven: hent tilbage, tøm, og natjobbet efter 30 dage', async () => {
    const f = (await iListen()).filer.find(x => !x.link);
    ok(await som(anne)(`/api/dokumenter/filer/${f.id}`, 'DELETE'));
    let l = await iListen();
    assert.deepEqual([l.filer.some(x => x.id === f.id), l.papirkurv.map(x => [x.id, x.dage])], [false, [[f.id, 30]]]);
    assert.equal((await send(`/api/dokumenter/filer/${f.id}/udgaver`, 'a.pdf', PDF)).status, 409);
    ok(await som(anne)(`/api/dokumenter/filer/${f.id}/hent-tilbage`, 'POST'));
    assert.ok((await iListen()).filer.some(x => x.id === f.id));

    const ny = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'væk.pdf', PDF)).id;
    const foer = paaDisk().length;
    ok(await som(anne)(`/api/dokumenter/filer/${ny}`, 'DELETE'));
    ok(await som(anne)(`/api/dokumenter/i/${U.best}/papirkurv`, 'DELETE'));
    assert.equal(paaDisk().length, foer - 1);

    const gl = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'gammel.pdf', PDF)).id;
    await db('UPDATE udvalg_filer SET slettet = UTC_TIMESTAMP() - INTERVAL 31 DAY WHERE id = ?', [gl]);
    const glMappe = await nyMappe('Gammel');
    const iGl = ok(await send(`/api/dokumenter/i/${U.best}/filer`, 'i gammel.pdf', PDF, { mappe: await nyMappe('Under', glMappe) })).id;
    await db('UPDATE udvalg_mapper SET slettet = UTC_TIMESTAMP() - INTERVAL 31 DAY WHERE id = ?', [glMappe]);
    const tid = Date.now() / 1000 - 7200;
    for (const x of paaDisk()) fs.utimesSync(path.join(mappe(), x), tid, tid);
    await require('../../config/medlemSletning').koerAlle({ kun: [K.id], log: { log() {}, error: (...x) => assert.fail(x.join(' ')) } });
    assert.equal(paaDisk().length, foer - 1, 'den gamle er væk, resten står');
    assert.equal((await db('SELECT id FROM udvalg_filer WHERE id IN (?, ?)', [gl, iGl])).length, 0);
    assert.equal((await db("SELECT id FROM udvalg_mapper WHERE navn IN ('Gammel', 'Under')")).length, 0);
});

test('et udvalg med filer kan ikke slettes af den, der styrer brugerne', async () => {
    assert.equal((await som()(`/api/dokumenter/udvalg/${U.best}`, 'DELETE')).status, 409);
    const tomt = ok(await som()('/api/dokumenter/udvalg', 'POST', { navn: 'Festudvalget' })).id;
    ok(await som()(`/api/dokumenter/udvalg/${tomt}`, 'DELETE'));
});

test('mailen går til de andre i udvalget og nævner ingen filer', async () => {
    assert.equal(ok(await som(anne)(`/api/dokumenter/i/${U.best}/besked`, 'POST', { antal: 1 })).sendt, 0, 'aldrig til en selv');
    ok(await som()(`/api/medlemmer/${M.Bo}`, 'PUT', { fornavn: 'Bo', efternavn: 'Prøve', foedselsdato: '1980-05-05', mail: 'bo@example.dk' }));
    ok(await som()(`/api/dokumenter/udvalg/${U.best}/medlem/${M.Bo}`, 'PUT', { til: true }));
    assert.equal(ok(await som(anne)(`/api/dokumenter/i/${U.best}/besked`, 'POST', { antal: 2 })).sendt, 1);
    const m = fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').map(l => JSON.parse(l)).pop();
    assert.deepEqual([m.til, m.emne, /Anne Prøve har lagt 2 filer op/.test(m.tekst), /Referat|Årshjul/.test(m.tekst)], ['bo@example.dk', 'Nyt i Bestyrelsen', true, false]);
    ok(await som()(`/api/dokumenter/udvalg/${U.best}/medlem/${M.Bo}`, 'PUT', { til: false }));
});

test('adgangen er væk med det samme: opgaven fjernet, udmeldt eller loginnet koblet fra', async () => {
    const ser = async () => (await som(anne)(`/api/dokumenter/i/${U.best}`)).status;
    assert.equal(await ser(), 200);
    await db('UPDATE medlemmer SET udmeldt = CURDATE() WHERE id = ?', [M.Anne]);
    assert.equal(await ser(), 404, 'udmeldt');
    await db('UPDATE medlemmer SET udmeldt = NULL WHERE id = ?', [M.Anne]);
    ok(await som()(`/api/club-admin/users/medlem/${M.Anne}`, 'PUT', { brugerId: null }));
    assert.equal(await ser(), 404, 'koblet fra');
    ok(await som()(`/api/club-admin/users/medlem/${M.Anne}`, 'PUT', { brugerId: anneId }));
    assert.equal(await ser(), 200);
    ok(await som()(`/api/medlemmer/${M.Anne}/roller`, 'PUT', { roller: [] }));
    assert.equal(await ser(), 404, 'opgaven fjernet');
    ok(await som()(`/api/medlemmer/${M.Anne}/roller`, 'PUT', { roller: ['bestyrelse'] }));
    assert.equal(await ser(), 404, 'udvalget skal vælges igen');
});

test('opgaven giver siden Dokumenter, og medlemmets navn bliver ikke stående efter sletning', async () => {
    ok(await som()(`/api/dokumenter/udvalg/${U.best}/medlem/${M.Bo}`, 'PUT', { til: true }));
    ok(await som()(`/api/medlemmer/${M.Carl}`, 'PUT', { fornavn: 'Carl', efternavn: 'Prøve', foedselsdato: '1980-05-05', mail: 'carl@example.dk' }));
    assert.equal(ok(await som()(`/api/club-admin/users/medlem/${M.Carl}/adgang`, 'PUT', { rolle: 'bestyrelse', til: true })).mangler, null);
    assert.deepEqual(JSON.parse((await db("SELECT page_permissions FROM club_admins WHERE email = 'carl@example.dk'"))[0].page_permissions), ['dokumenter']);
    ok(await som()(`/api/medlemmer/${M.Anne}`, 'DELETE'));
    assert.ok((await iListen(bo)).filer.every(f => f.af === 'Tidligere medlem'));
    assert.equal((await db('SELECT * FROM udvalg_medlemmer WHERE medlem_id = ?', [M.Anne])).length, 0);
});
