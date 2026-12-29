/**
 * Holdets side: beskrivelse, billeder og trænere gennem databasen og disken. Siden er
 * åben for alle, så det vigtigste er, hvad den IKKE viser: spillere, og trænere, der
 * ikke har sagt ja. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');
const { runWithTenant, closeAll } = require('../../config/tenantPools');
const { query } = require('../../config/database');
const holdside = require('../../config/holdside');

const PORT = Number(process.env.TEST_PORT || 3999);
let K, foto;
const M = {}, H = {};
after(async () => { await closeAll(); await require('../../config/masterDatabase').pool.end().catch(() => {}); });
const som = (token = K.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const db = (sql, v) => rodQuery(K.db, sql, v);
const side = (navn) => kald(`/api/klub-hold/side?hold=${encodeURIComponent(navn)}`, { host: K.host });
const mappe = () => path.join(process.env.UPLOAD_DIR, K.db, 'hold');
const filer = () => (fs.existsSync(mappe()) ? fs.readdirSync(mappe()) : []);
const fil = (url) => path.join(mappe(), path.basename(url));

// multipart med rå http: fetch kan ikke sætte Host
function send(sti, method, felter, billede, { type = 'image/jpeg', token = K.adminToken } = {}) {
    const g = '----holdside';
    const dele = Object.entries(felter).map(([n, v]) => Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`));
    if (billede) dele.push(Buffer.from(`--${g}\r\nContent-Disposition: form-data; name="billede"; filename="x.jpg"\r\nContent-Type: ${type}\r\n\r\n`), billede, Buffer.from('\r\n'));
    const krop = Buffer.concat([...dele, Buffer.from(`--${g}--\r\n`)]);
    return new Promise((resolve, reject) => {
        const r = require('node:http').request({ host: '127.0.0.1', port: PORT, path: sti, method,
            headers: { Host: K.host, 'Content-Type': `multipart/form-data; boundary=${g}`, 'Content-Length': krop.length, ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
            let s = '';
            res.on('data', d => { s += d; });
            res.on('end', () => { let body = s; try { body = JSON.parse(s); } catch { /* ikke JSON */ } resolve({ status: res.statusCode, body }); });
        });
        r.on('error', reject);
        r.end(krop);
    });
}

// En ny bruger i klubben, der har valgt sin egen adgangskode → { id, token }
async function nyBruger(username, pagePermissions) {
    const ny = ok(await som()('/api/club-admin/users', 'POST', { username, pagePermissions }));
    const login = async (password) => ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username, password } })).token;
    const kode = `egen-kode-${username}`;
    ok(await som(await login(ny.midlertidigKode))('/api/club-admin/password', 'PUT', { currentPassword: ny.midlertidigKode, newPassword: kode }));
    return { id: ny.bruger.id, token: await login(kode) };
}

const holdet = (navn, mere = {}) => ({ navn, gruppe: 'ungdom', traener: 'Tea Hemmelig', tilmelding: true, tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }], ...mere });

before(async () => {
    K = await opretKlub('holdside', 'Holdsideklubben');
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: await superToken(), body: { aktiv: true, dele: ['medlemmer', 'traening', 'minside', 'billeder'] } }));
    for (const [n, mere] of [['Tea', { roller: ['traener'] }], ['Udo', { roller: ['traener'] }], ['Alma', { foedselsdato: '2016-01-01' }]]) M[n] = ok(await som()('/api/medlemmer', 'POST', { fornavn: n, efternavn: 'Hemmelig', foedselsdato: '1990-05-05', ...mere })).id;
    H.a = ok(await som()('/api/traening/hold', 'POST', holdet('U11 & øvede', { medlemstraenere: [M.Tea, M.Udo] }))).id;
    H.b = ok(await som()('/api/traening/hold', 'POST', holdet('Elite', { tilmelding: false }))).id;
    ok(await som()(`/api/traening/hold/${H.a}/spillere`, 'POST', { medlem_id: M.Alma }));
    foto = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#336699' } }).withExif({ IFD0: { Copyright: 'GEMT-STED' } }).jpeg().toBuffer();
});

test('uden noget fra klubben viser siden kun tider, og aldrig personer', async () => {
    const r = await side('U11 & øvede');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.klub, r.body.navn, r.body.beskrivelse, r.body.billeder, r.body.traenere, r.body.aaben], ['Holdsideklubben', 'U11 & øvede', '', [], [], { fuldt: false, faa: false }]);
    assert.equal(r.body.tidLinjer[0].kl, '16.00–17.00');
    for (const hemmeligt of ['Hemmelig', 'Alma', 'Tea', '"id"', 'pladser', 'ledige']) assert.ok(!JSON.stringify(r.body).includes(hemmeligt), hemmeligt);
    assert.equal((await side('Elite')).body.aaben, null, 'lukket for tilmelding, men har en side');
    assert.equal((await side('Findes ikke')).status, 404);
});

test('beskrivelsen gemmes for sig og overlever, at holdet rettes', async () => {
    ok(await som()(`/api/holdside/hold/${H.a}`, 'PUT', { beskrivelse: '  Vi leger.\r\n\r\n\r\n\r\nTag vand med. <b>  ' }));
    ok(await som()(`/api/traening/hold/${H.a}`, 'PUT', holdet('U11 & øvede', { medlemstraenere: [M.Tea, M.Udo] })));
    assert.equal((await side('U11 & øvede')).body.beskrivelse, 'Vi leger.\n\nTag vand med. <b>');
    assert.equal((await som()(`/api/holdside/hold/${H.a}`, 'PUT', { beskrivelse: 'x'.repeat(3001) })).status, 400);
});

test('billeder laves om, mister skjulte oplysninger og slettes fra disken', async () => {
    const b = ok(await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto));
    assert.deepEqual([b.bredde, b.hoejde], [1600, 800]);
    assert.ok(foto.includes('GEMT-STED') && !fs.readFileSync(fil(b.url)).includes('GEMT-STED'), 'EXIF er væk');
    assert.deepEqual((await side('U11 & øvede')).body.billeder, [{ url: b.url, bredde: 1600, hoejde: 800 }]);
    // Et script forklædt som billede, og en fil, der begynder som et billede
    for (const skidt of ['<script>alert(1)</script>', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)])]) assert.equal((await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, Buffer.from(skidt))).status, 400);
    assert.equal((await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto, { type: 'text/html' })).status, 400);
    assert.equal(filer().length, 1, 'afviste filer ligger ikke tilbage');
    await db(`INSERT INTO traeningshold_billeder (hold_id, fil, bredde, hoejde) VALUES ${Array(11).fill(`(${H.a}, 'x', 1, 1)`).join(',')}`);
    assert.match((await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto)).body.error, /højst være 12/);
    await db("DELETE FROM traeningshold_billeder WHERE fil = 'x'");
    ok(await som()(`/api/holdside/billeder/${b.id}`, 'DELETE'));
    assert.equal(filer().length, 0);
    assert.equal((await som()(`/api/holdside/billeder/${b.id}`, 'DELETE')).status, 404);
});

test('en træner vises først, når klubben har skrevet, at træneren har sagt ja', async () => {
    const n = `m${M.Tea}`;
    assert.deepEqual(ok(await som()(`/api/holdside/hold/${H.a}`)).traenere.map(t => [t.noegle, t.navn, t.profil]), [[n, 'Tea Hemmelig', null], [`m${M.Udo}`, 'Udo Hemmelig', null]]);
    assert.equal((await send(`/api/holdside/traener/${n}`, 'PUT', { navn: 'Tea', tekst: 'Hej', ja: 'false' }, foto)).status, 400);
    assert.deepEqual([(await side('U11 & øvede')).body.traenere, filer().length], [[], 0]);
    ok(await send(`/api/holdside/traener/${n}`, 'PUT', { navn: 'Tea', tekst: 'Har spillet i 20 år', ja: 'true' }, foto));
    let t = (await side('U11 & øvede')).body.traenere;
    assert.deepEqual([t.length, t[0].navn, t[0].tekst], [1, 'Tea', 'Har spillet i 20 år'], 'Udo har ikke sagt ja');
    assert.deepEqual((({ width, height }) => [width, height])(await sharp(fil(t[0].url)).metadata()), [600, 600]);
    assert.deepEqual((await side('Elite')).body.traenere, [], 'kun på egne hold');
    // Ny tekst: billedet bliver. Nyt billede: det gamle er væk
    ok(await send(`/api/holdside/traener/${n}`, 'PUT', { navn: 'Tea', tekst: 'Ny', ja: 'true' }));
    assert.equal((await side('U11 & øvede')).body.traenere[0].url, t[0].url);
    ok(await send(`/api/holdside/traener/${n}`, 'PUT', { navn: 'Tea', tekst: 'Ny', ja: 'true' }, foto));
    assert.ok(!fs.existsSync(fil(t[0].url)) && filer().length === 1);
    for (const x of ['m99999', 'x1', `m${M.Alma}`]) assert.equal((await send(`/api/holdside/traener/${x}`, 'PUT', { ja: 'true' })).status, 404, x);
});

test('profilen følger personen, når træneren får og mister et login', async () => {
    const ny = ok(await som()('/api/club-admin/users', 'POST', { username: 'udo', pagePermissions: ['fremmoede'] })).bruger;
    ok(await som()(`/api/traening/hold/${H.b}`, 'PUT', holdet('Elite', { traenere: [ny.id] })));
    ok(await send(`/api/holdside/traener/b${ny.id}`, 'PUT', { navn: 'Udo', tekst: '', ja: 'true' }));
    ok(await som()(`/api/club-admin/users/medlem/${M.Udo}`, 'PUT', { brugerId: ny.id }));
    for (const navn of ['Elite', 'U11 & øvede']) assert.ok((await side(navn)).body.traenere.some(t => t.navn === 'Udo'), navn);
    ok(await som()(`/api/club-admin/users/${ny.id}`, 'DELETE'));
    assert.ok((await side('Elite')).body.traenere.some(t => t.navn === 'Udo'), 'stadig træner uden login');
});

test('kun den, der styrer holdene, kan rette, og kun i sin egen klub', async () => {
    const mette = await nyBruger('mette', ['holdkamp']);
    for (const [token, svar] of [[mette.token, 403], [null, 401]]) {
        assert.equal((await som(token)(`/api/holdside/hold/${H.a}`)).status, svar);
        assert.equal((await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto, { token })).status, svar);
    }
    const N = await opretKlub('holdside-nabo', 'Naboklubben');
    assert.equal((await kald('/api/klub-hold/side?hold=Elite', { host: N.host })).status, 404);
    assert.ok([401, 403, 404].includes((await kald(`/api/holdside/hold/${H.a}`, { host: N.host, token: K.adminToken })).status));
});

test('en træner med kun Fremmøde lægger billeder på sine egne hold og intet andet', async () => {
    const { id: idaId, token: ida } = await nyBruger('ida', ['fremmoede']);
    const eget = ok(await som()('/api/traening/hold', 'POST', holdet('Idas hold', { traenere: [idaId] }))).id;
    const foer = filer().length;
    const b = ok(await send(`/api/holdside/hold/${eget}/billeder`, 'POST', {}, foto, { token: ida }));
    const h = ok(await som(ida)(`/api/holdside/hold/${eget}`));
    assert.deepEqual([h.billeder.map(x => x.id), h.traenere], [[b.id], []]);
    // Klubbens billede på et hold, der ikke er Idas
    const klubbens = ok(await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto));
    for (const [sti, m, body] of [[`hold/${H.a}`, 'GET'], [`billeder/${klubbens.id}`, 'DELETE']]) assert.equal((await som(ida)(`/api/holdside/${sti}`, m, body)).status, 404, sti);
    assert.equal((await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto, { token: ida })).status, 404);
    // Beskrivelsen og trænerne er stadig klubbens, også på eget hold
    for (const [sti, m, body] of [[`hold/${eget}`, 'PUT', { beskrivelse: 'x' }], ['traenere', 'GET'], [`traener/b${idaId}`, 'DELETE']]) assert.equal((await som(ida)(`/api/holdside/${sti}`, m, body)).status, 403, sti);
    assert.equal((await send(`/api/holdside/traener/b${idaId}`, 'PUT', { ja: 'true' }, foto, { token: ida })).status, 403);
    assert.equal(filer().length, foer + 2, 'afviste billeder ligger ikke på disken');
    ok(await som(ida)(`/api/holdside/billeder/${b.id}`, 'DELETE'));
    // Taget af holdet: adgangen er væk med det samme
    ok(await som()(`/api/traening/hold/${eget}`, 'PUT', holdet('Idas hold')));
    assert.equal((await send(`/api/holdside/hold/${eget}/billeder`, 'POST', {}, foto, { token: ida })).status, 404);
    ok(await som()(`/api/holdside/billeder/${klubbens.id}`, 'DELETE'));
    ok(await som()(`/api/traening/hold/${eget}`, 'DELETE'));
    assert.equal(filer().length, foer);
});

test('hvem på holdet har sagt nej til billeder, ses kun af klubben', async () => {
    await db("INSERT INTO medlem_billedvalg (medlem_id, valg, som, navn, tid) VALUES (?, 'nej', 'klub', 'Mor', UTC_TIMESTAMP())", [M.Alma]);
    assert.deepEqual(ok(await som()(`/api/holdside/hold/${H.a}`)).nejTilBilleder, ['Alma Hemmelig']);
    assert.ok(!JSON.stringify((await side('U11 & øvede')).body).includes('Alma'));
});

test('sletning: holdet tager billederne med, og natjobbet fjerner filer, ingen bruger', async () => {
    const b = ok(await send(`/api/holdside/hold/${H.b}/billeder`, 'POST', {}, foto));
    ok(await som()(`/api/traening/hold/${H.b}`, 'DELETE'));
    assert.ok(!fs.existsSync(fil(b.url)));
    const gl = ok(await send(`/api/holdside/hold/${H.a}/billeder`, 'POST', {}, foto));
    await db('UPDATE traeningshold SET saeson_start = DATE_SUB(CURDATE(), INTERVAL 800 DAY), saeson_slut = DATE_SUB(CURDATE(), INTERVAL 500 DAY) WHERE id = ?', [H.a]);
    await db('UPDATE medlemmer SET udmeldt = DATE_SUB(CURDATE(), INTERVAL 4 YEAR) WHERE id = ?', [M.Tea]);
    const foer = Date.now() / 1000 - 7200;
    for (const f of filer()) fs.utimesSync(path.join(mappe(), f), foer, foer);
    await require('../../config/medlemSletning').koerAlle({ kun: [K.id], log: { log() {}, error: (...x) => assert.fail(x.join(' ')) } });
    assert.ok(!fs.existsSync(fil(gl.url)));
    assert.deepEqual([filer(), (await db('SELECT navn FROM traener_profiler')).map(r => r.navn)], [[], ['Udo']]);
    assert.equal(await runWithTenant(K.db, () => holdside.rydFiler(query, K.db)), 0);
});
