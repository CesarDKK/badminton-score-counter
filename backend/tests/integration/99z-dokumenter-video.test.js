/**
 * Trænernes mappe og videoer i Dokumenter: alle trænere er med og ingen andre, videoen sendes i
 * bidder og gøres klar af en efterligning af video-visning, og kun trænerne kan afspille den.
 * Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

const PORT = Number(process.env.TEST_PORT || 3999);
const ARBEJDE = process.env.VIDEO_ARBEJDE;
const VIDEO = Buffer.concat([Buffer.from('\0\0\0\x14ftypqt  ', 'latin1'), Buffer.alloc(6 * 1024 * 1024, 'x')]);
const MINDRE = Buffer.from('den lille mp4');
let K, tine, bo, mappeId, tjeneste;
const M = {}, kaldt = [];
let svarer = 200;
const som = (token = K.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const db = (sql, v) => rodQuery(K.db, sql, v);
const paaDisk = () => { const m = path.join(process.env.UPLOAD_DIR, K.db, '.dokumenter'); return fs.existsSync(m) ? fs.readdirSync(m) : []; };
const iArbejde = () => (fs.existsSync(ARBEJDE) ? fs.readdirSync(ARBEJDE) : []);
const vent = async (fn, hvad) => { for (let i = 0; i < 100; i++) { const r = await fn(); if (r) return r; await new Promise(x => setTimeout(x, 100)); } assert.fail(hvad); };

/** Rå byte frem og tilbage */
const raa = (sti, { method = 'GET', token, krop, headers = {}, afbrydEfter = 0, host = K.host } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: sti, method, headers: { Host: host, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(krop ? { 'Content-Type': 'application/octet-stream', 'Content-Length': krop.length } : {}), ...headers } }, (res) => {
        const b = [];
        res.on('data', x => b.push(x)).on('end', () => { const k = Buffer.concat(b); let json = null; try { json = JSON.parse(k); } catch { /* ikke JSON */ } resolve({ status: res.statusCode, headers: res.headers, krop: k, body: json }); });
    });
    r.on('error', afbrydEfter ? () => resolve(null) : reject);
    if (afbrydEfter) return void r.write(krop.subarray(0, afbrydEfter), () => setTimeout(() => r.destroy(), 200));
    r.end(krop);
});
const begynd = (filnavn, bytes, token = tine, mappe = 0) => som(token)(`/api/dokumenter/i/${mappeId}/video`, 'POST', { filnavn, bytes, mappe });
const bid = (id, fra, krop, token = tine) => raa(`/api/dokumenter/video/${id}/${fra}`, { method: 'PUT', token, krop });
async function laegOp(navn, token = tine, data = VIDEO, mappe = 0) {
    const { id, bid: stoerrelse } = ok(await begynd(navn, data.length, token, mappe));
    for (let n = 0; n < data.length; n += stoerrelse) ok(await bid(id, n, data.subarray(n, n + stoerrelse), token));
    return { lager: id, fil: ok(await som(token)(`/api/dokumenter/video/${id}/slut`, 'POST')).id };
}
const iListen = async (id, token = tine) => ok(await som(token)(`/api/dokumenter/i/${mappeId}`)).filer.find(f => f.id === id);
const faerdig = (id, video = 'klar') => vent(async () => { const f = await iListen(id); return f.video === video && f; }, `videoen blev ikke ${video}`);

async function nyTraener(fornavn) {
    const mail = `${fornavn.toLowerCase()}@example.dk`;
    ok(await som()('/api/medlemmer', 'POST', { fornavn, efternavn: 'Prøve', foedselsdato: '1980-05-05', mail }));
    M[fornavn] = (await db('SELECT id FROM medlemmer WHERE mail = ?', [mail]))[0].id;
    assert.equal(ok(await som()(`/api/club-admin/users/medlem/${M[fornavn]}/adgang`, 'PUT', { rolle: 'traener', til: true })).mangler, null);
    const [{ id, username, page_permissions: sider }] = await db('SELECT id, username, page_permissions FROM club_admins WHERE email = ?', [mail]);
    assert.deepEqual(JSON.parse(sider).sort(), ['dokumenter', 'fremmoede']);
    const { midlertidigKode } = ok(await som()(`/api/club-admin/users/${id}/nulstil-kode`, 'POST'));
    const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username, password } })).token;
    ok(await som(await login(midlertidigKode))('/api/club-admin/password', 'PUT', { currentPassword: midlertidigKode, newPassword: `egen-kode-${fornavn}` }));
    return login(`egen-kode-${fornavn}`);
}

before(async () => {
    K = await opretKlub('dok-video', 'Videoklubben');
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: await superToken(), body: { aktiv: true, dele: ['traening', 'minside', 'dokumenter'] } }));
    tjeneste = http.createServer((req, res) => {
        const id = fs.readdirSync(ARBEJDE).find(n => n === req.url.split('/').pop());
        kaldt.push([id, req.headers['x-endelse'], fs.readFileSync(path.join(ARBEJDE, id)).equals(VIDEO)]);
        if (svarer === 200) fs.writeFileSync(path.join(ARBEJDE, `${id}.mp4`), MINDRE);
        res.writeHead(svarer, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(svarer === 422 ? { hvorfor: 'lang' } : { sekunder: 9 }));
    });
    await new Promise(r => tjeneste.listen(PORT - 6, '127.0.0.1', r));
    tine = await nyTraener('Tine');
    bo = await nyTraener('Bo');
});
after(async () => { tjeneste.closeAllConnections(); tjeneste.close(); await require('../../config/tenantPools').closeAll(); await require('../../config/masterDatabase').pool.end().catch(() => {}); });

test('trænernes mappe: alle trænere er med, ingen vælges til, og den kan ikke slettes', async () => {
    const [u, ...flere] = ok(await som(tine)('/api/dokumenter')).udvalg;
    mappeId = u.id;
    assert.deepEqual([flere.length, u.navn, u.slags, u.medlemmer.map(m => [m.navn, m.mig])], [0, 'Træningsøvelser', 'traener', [['Bo Prøve', false], ['Tine Prøve', true]]]);
    assert.deepEqual(ok(await som()('/api/dokumenter')).udvalg, [], 'alle sider er ikke nok');
    assert.equal((await som()(`/api/dokumenter/i/${mappeId}`)).status, 404);
    assert.equal((await som()(`/api/dokumenter/udvalg/${mappeId}`, 'DELETE')).status, 409);
    assert.equal((await som()(`/api/dokumenter/udvalg/${mappeId}/medlem/${M.Bo}`, 'PUT', { til: false })).status, 409);
    assert.equal(ok(await som()('/api/dokumenter/udvalg')).filter(x => x.slags === 'traener').length, 1);
});

test('videoen sendes i bidder, fortsætter efter et brud og gøres klar', async () => {
    const mappe = ok(await som(tine)(`/api/dokumenter/i/${mappeId}/mapper`, 'POST', { navn: 'Opvarmning' })).id;
    const { id, bid: n } = ok(await begynd('Smash øvelse.MOV', VIDEO.length, tine, mappe));
    assert.ok(n < 50 * 1024 * 1024, 'nginx');
    assert.equal((await som(tine)(`/api/dokumenter/video/${id}/slut`, 'POST')).status, 409, 'ikke lagt helt op');
    assert.equal((await bid(id, 0, VIDEO.subarray(0, 10), bo)).status, 404, 'en andens video');
    await raa(`/api/dokumenter/video/${id}/0`, { method: 'PUT', token: tine, krop: VIDEO.subarray(0, n), afbrydEfter: 100000 });
    await vent(() => fs.statSync(path.join(ARBEJDE, id)).size === 0, 'den halve bid blev liggende');
    assert.deepEqual(ok(await bid(id, 0, VIDEO.subarray(0, n))), { modtaget: n });
    const igen = await bid(id, 0, VIDEO.subarray(0, n));   // svaret gik tabt, og bidden sendes igen
    assert.deepEqual([igen.status, igen.body.modtaget], [409, n]);
    assert.equal((await bid(id, n, Buffer.alloc(VIDEO.length - n + 1))).status, 400, 'mere end lovet');
    ok(await bid(id, n, VIDEO.subarray(n)));
    const { id: fil } = ok(await som(tine)(`/api/dokumenter/video/${id}/slut`, 'POST'));
    assert.equal((await som(tine)(`/api/dokumenter/video/${id}/slut`, 'POST')).status, 404, 'kun én gang');
    const f = await faerdig(fil);
    assert.deepEqual([f.navn, f.mappe, f.type, f.endelse, f.af], ['Smash øvelse', mappe, 'Video', 'mp4', 'Tine Prøve']);
    assert.deepEqual(kaldt, [[id, 'mov', true]]);
    assert.deepEqual([paaDisk(), iArbejde()], [[`${id}.mp4`], []], 'originalen er væk');
});

test('kun trænerne kan afspille, og adressen dur ikke til andet', async () => {
    const [{ id, udgave }] = await db("SELECT f.id, u.id AS udgave FROM udvalg_filer f JOIN udvalg_udgaver u ON u.fil_id = f.id WHERE u.video = 'klar'");
    const sti = `/api/dokumenter/filer/${id}/udgaver/${udgave}`;
    assert.equal((await som()(`${sti}/afspil`)).status, 404);
    const { adresse } = ok(await som(bo)(`${sti}/afspil`));
    const hele = await raa(`/api${adresse}`);
    assert.deepEqual([hele.status, hele.krop.equals(MINDRE), hele.headers['content-type'], hele.headers['accept-ranges'], /no-store/.test(hele.headers['cache-control'])], [200, true, 'video/mp4', 'bytes', true]);
    const del = await raa(`/api${adresse}`, { headers: { Range: 'bytes=4-8' } });   // iPhone afspiller kun med Range
    assert.deepEqual([del.status, del.krop.toString(), del.headers['content-range']], [206, 'lille', `bytes 4-8/${MINDRE.length}`]);
    const token = adresse.split('/').pop();
    assert.equal((await som(token)('/api/dokumenter')).status, 401, 'ikke et login');
    assert.equal((await raa(`/api/dokumenter/video/${bo}`)).status, 401, 'et login er ikke en adresse');
    assert.ok(!/Bo|example/.test(Buffer.from(token.split('.')[1], 'base64url')), 'intet navn i adressen');
    const hent = await raa(sti, { token: bo });
    assert.deepEqual([hent.krop.equals(MINDRE), /^attachment; .*\.mp4"/.test(hent.headers['content-disposition'])], [true, true]);
    assert.equal((await kald(`/uploads/${K.db}/.dokumenter/${paaDisk()[0]}`, { host: K.host })).status, 404);
    const zip = await raa(`/api/dokumenter/i/${mappeId}/hent`, { method: 'POST', token: bo, krop: Buffer.from(JSON.stringify({ filer: [id] })), headers: { 'Content-Type': 'application/json' } });
    assert.ok(zip.status === 200 && zip.krop.includes(MINDRE));
    // Ikke træner mere: adressen holder op med at virke med det samme
    ok(await som()(`/api/club-admin/users/medlem/${M.Bo}/adgang`, 'PUT', { rolle: 'traener', til: false }));
    assert.ok([403, 404].includes((await raa(`/api${adresse}`)).status));
    assert.equal((await som(bo)(`/api/dokumenter/i/${mappeId}`)).status, 403);
    ok(await som()(`/api/club-admin/users/medlem/${M.Bo}/adgang`, 'PUT', { rolle: 'traener', til: true }));
    assert.equal((await raa(`/api${adresse}`)).status, 200);
});

test('tjenesten er optaget eller kan ikke bruge videoen', async () => {
    svarer = 503;
    const a = await laegOp('optaget.mp4');
    assert.equal((await iListen(a.fil)).video, 'venter');
    const { udgaver: [u] } = ok(await som(tine)(`/api/dokumenter/filer/${a.fil}`));
    for (const x of ['', '/afspil']) assert.equal((await som(tine)(`/api/dokumenter/filer/${a.fil}/udgaver/${u.id}${x}`)).status, 409);
    assert.match((await som(tine)(`/api/dokumenter/i/${mappeId}/hent`, 'POST', { filer: [a.fil] })).body.error, /gøres klar/);
    svarer = 200;
    await faerdig(a.fil);
    svarer = 422;
    const b = await laegOp('lang.mp4');
    await faerdig(b.fil, 'lang');
    svarer = 500;   // falder den om hver gang, opgives videoen
    const foer = kaldt.length, c = await laegOp('ødelagt.mp4');
    await faerdig(c.fil, 'laes');
    assert.equal(kaldt.length - foer, 3);
    // Slettet for altid, mens den venter
    svarer = 503;
    const d = await laegOp('slettet.mp4');
    ok(await som(tine)(`/api/dokumenter/i/${mappeId}/slet`, 'POST', { filer: [a.fil, b.fil, c.fil, d.fil] }));
    ok(await som(tine)(`/api/dokumenter/i/${mappeId}/papirkurv`, 'DELETE'));
    await vent(() => iArbejde().length === 0, `rester: ${iArbejde()}`);
    svarer = 200;
    assert.equal(paaDisk().length, 1);
    // Natjobbet rører ikke videoerne
    const t = Date.now() / 1000 - 90 * 86400;
    fs.utimesSync(path.join(process.env.UPLOAD_DIR, K.db, '.dokumenter', paaDisk()[0]), t, t);
    await require('../../config/dokumenter').rydFiler((sql) => db(sql), K.db);
    assert.equal(paaDisk().length, 1);
});

test('det, der ikke er en video, er for stort eller ikke kan være der, afvises', async () => {
    for (const [navn, bytes] of [['a.mkv', 10], ['a.pdf', 10], ['a.mp4', 0], ['a.mp4', '10'], ['a.mp4', 1025 * 1048576]]) assert.equal((await begynd(navn, bytes)).status, 400, `${navn} ${bytes}`);
    assert.equal((await begynd('a.mp4', 10, tine, 99999)).status, 409);
    assert.equal((await begynd('a.mp4', 10, K.adminToken)).status, 404, 'ikke træner');
    const skidt = Buffer.from('#EXTM3U http://x');
    const { id } = ok(await begynd('a.mp4', skidt.length));
    ok(await bid(id, 0, skidt));
    assert.equal((await som(tine)(`/api/dokumenter/video/${id}/slut`, 'POST')).status, 400);
    for (const x of ['..%2F..%2Fserver', 'x'.repeat(32)]) assert.equal((await bid(x, 0, skidt)).status, 404, x);
    assert.deepEqual(iArbejde(), []);
    const [{ id: udgave, bytes }] = await db("SELECT id, bytes FROM udvalg_udgaver WHERE video = 'klar'");
    assert.equal(bytes, MINDRE.length);
    await db('UPDATE udvalg_udgaver SET bytes = 2147483647 WHERE id = ?', [udgave]);
    await db("INSERT INTO udvalg_udgaver (fil_id, lager, endelse, bytes, video) SELECT fil_id, lager, 'mp4', 2147483647, 'klar' FROM udvalg_udgaver WHERE id = ?", [udgave]);
    assert.match((await begynd('a.mp4', 10)).body.error, /plads til videoer/);
});
