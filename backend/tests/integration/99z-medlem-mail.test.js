/**
 * Mail fra siden Medlemmer: enkelte medlemmer, flere hold og hele klubben,
 * nyhedsbreve, der kan afmeldes for sig, og loftet over mails pr. dag.
 * Mailene skrives i MAIL_FIL (koer.js). Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa;
const M = {}, H = {};
after(() => require('../../config/tenantPools').closeAll());
const som = (k, token = k.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: k.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const API = '/api/medlem-mail';
const rydLoft = () => rodQuery('badminton_master', "DELETE FROM indstillinger WHERE noegle LIKE 'mail\\_antal\\_%'");

// Sender og venter, til udsendelsen er færdig → mailene
async function send(body) {
    const foer = mails().length;
    const r = await som(K)(API, 'POST', { emne: 'Hej', tekst: 'Hej alle', ...body });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    for (let i = 0; i < 50; i++) {
        const u = ok(await som(K)(API)).igang;
        if (u.id === r.body.id && u.faerdig) return mails().slice(foer);
        await new Promise(x => setTimeout(x, 50));
    }
    assert.fail('udsendelsen blev ikke færdig');
}
const til = (liste) => liste.map(m => m.til).sort();

before(async () => {
    K = await opretKlub('medlemmail', 'Mailklubben');
    L = await opretKlub('medlemmail2', 'Naboklubben');
    sa = await superToken();
    await rydLoft();
});

test('uden Medlemmer findes siden ikke', async () => {
    assert.equal((await som(K)(API)).status, 404);
    ok(await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele: ['traening'] } }));
    assert.equal((await som(K, null)(API)).status, 401);
    for (const [navn, mail, familie] of [['Alma', '', 'mor@example.dk'], ['Bo', 'bo@example.dk'], ['Carl', 'carl@example.dk'], ['Dan', ''], ['Eva', 'eva@example.dk']]) {
        M[navn] = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: navn, efternavn: 'Holm', mail,
            ...(familie ? { familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mor', mail: familie, telefon: '' }] } } : {}) })).id;
    }
    ok(await som(K)(`/api/medlemmer/${M.Eva}/udmeld`, 'POST', { udmeldt: true }));
    for (const [navn, spillere] of [['U11', ['Alma', 'Bo']], ['U13', ['Bo', 'Carl']]]) {
        H[navn] = ok(await som(K)('/api/traening/hold', 'POST', { navn, gruppe: 'ungdom', tider: [{ ugedag: 1, fra: '16.00', til: '17.00' }] })).id;
        for (const s of spillere) ok(await som(K)(`/api/traening/hold/${H[navn]}/spillere`, 'POST', { medlem_id: M[s] }));
    }
    const d = ok(await som(K)(API));
    assert.deepEqual(d.hold.map(h => [h.navn, h.spillere]), [['U11', 2], ['U13', 2]]);
    assert.deepEqual(d.personer.map(p => p.navn), ['Alma Holm', 'Bo Holm', 'Carl Holm', 'Dan Holm']);
});

test('ét medlem, flere hold og alle: én mail pr. adresse, og udmeldte er ikke med', async () => {
    const tael = async (v) => { const { plads, ...r } = ok(await som(K)(API + '/modtagere', 'POST', v)); return r; };
    assert.deepEqual(await tael({ til: 'alle' }), { modtagere: 3, medlemmer: 4, uden: 1, afmeldt: 0 });
    assert.deepEqual(await tael({ til: 'hold', hold: [H.U11, H.U13] }), { modtagere: 3, medlemmer: 3, uden: 0, afmeldt: 0 });

    const en = await send({ til: 'valgte', medlemmer: [M.Alma], emne: 'Om Alma', svarTil: 'Klub@Example.dk' });
    assert.deepEqual(til(en), ['mor@example.dk']);
    assert.equal(en[0].emne, 'Mailklubben: Om Alma');
    assert.equal(en[0].svarTil, 'klub@example.dk');
    assert.ok(!en[0].afmeld && !/Afmeld/.test(en[0].tekst), 'en praktisk besked har intet afmeld-link');

    const hold = await send({ til: 'hold', hold: [H.U11, H.U13], emne: 'Juleferie' });
    assert.deepEqual(til(hold), ['bo@example.dk', 'carl@example.dk', 'mor@example.dk']);
    assert.match(hold[0].tekst, /Sendt til U11 og U13 fra Mailklubben/);
    assert.deepEqual(til(await send({ til: 'alle', emne: 'Til alle' })), ['bo@example.dk', 'carl@example.dk', 'mor@example.dk']);

    const d = ok(await som(K)(API));
    assert.deepEqual(d.sidst.map(s => [s.til, s.antal, s.ialt]), [['Alle medlemmer', 3, 3], ['U11 og U13', 3, 3], ['1 medlem', 1, 1]]);
    assert.equal(d.svarTil, '', 'den seneste svaradresse huskes, også når den er tom');
    // Et dobbelttryk sender ikke igen
    assert.equal((await som(K)(API, 'POST', { til: 'alle', emne: 'Til alle', tekst: 'Hej alle' })).status, 429);
    // Fejl i valget
    for (const b of [{ til: 'hold', hold: [] }, { til: 'valgte', medlemmer: [M.Dan] }, { til: 'alle', emne: '' }, { til: 'alle', svarTil: 'nej' }]) {
        assert.equal((await som(K)(API, 'POST', { emne: 'Hej', tekst: 'Hej alle', ...b })).status, 400, JSON.stringify(b));
    }
    assert.equal((await som(K)(API, 'POST', { til: 'hold', hold: [99999], emne: 'Hej', tekst: 'Hej alle' })).status, 404);
});

test('nyhedsbrev: afmelding med linket gælder kun nyhedsbreve og kan fortrydes', async () => {
    const brev = (await send({ til: 'alle', emne: 'Nyt fra bestyrelsen', nyhedsbrev: true })).find(m => m.til === 'bo@example.dk');
    const kode = brev.tekst.match(/afmeld-nyhedsbrev\.html\?n=([\w.-]+)/)[1];
    assert.ok(brev.afmeld.endsWith('/api/medlem-mail/afmeld/' + kode));
    const a = (method = 'GET', host = K.host, ekstra) => kald(`${API}/afmeld/${kode}`, { method, host, ekstra });
    assert.deepEqual(ok(await a()), { klub: 'Mailklubben', mail: 'bo@example.dk', afmeldt: false });
    assert.equal((await a('GET', K.host, { Accept: 'text/html' })).status, 302, 'i en browser vises siden');
    assert.equal((await a('POST', L.host)).status, 404, 'en anden klubs adresse');
    assert.equal(ok(await a()).afmeldt, false, 'at åbne linket afmelder ikke');
    ok(await a('POST')); ok(await a('POST'));
    assert.equal(ok(await a()).afmeldt, true);

    assert.equal(ok(await som(K)(API + '/modtagere', 'POST', { til: 'alle', nyhedsbrev: true })).afmeldt, 1);
    assert.deepEqual(til(await send({ til: 'alle', emne: 'Brev 2', nyhedsbrev: true })), ['carl@example.dk', 'mor@example.dk']);
    assert.ok(til(await send({ til: 'alle', emne: 'Træning aflyst' })).includes('bo@example.dk'), 'praktiske beskeder kommer stadig');
    assert.equal((await som(K)(API, 'POST', { til: 'valgte', medlemmer: [M.Bo], nyhedsbrev: true, emne: 'Kun Bo', tekst: 'Hej Bo' })).status, 400);

    // Natjobbet beholder valget, så længe adressen er i brug
    const { ryd } = require('../../config/medlemSletning');
    const q = async (sql, v) => rodQuery(K.db, sql, v);
    await ryd(q, '2026-12-28');
    assert.equal(ok(await a()).afmeldt, true);
    ok(await a('DELETE'));
    assert.equal(ok(await a()).afmeldt, false);
    ok(await a('POST'));
    await rodQuery(K.db, "UPDATE medlemmer SET mail = '' WHERE id = ?", [M.Bo]);
    await ryd(q, '2026-12-28');
    assert.equal(ok(await a()).afmeldt, false, 'ryddet med adressen');
});

test('loftet pr. dag: der holdes mails fri til koder', async () => {
    const plads = async () => ok(await som(K)(API + '/modtagere', 'POST', { til: 'alle' })).plads;
    await rydLoft();
    assert.equal(await plads(), 250);
    await send({ til: 'valgte', medlemmer: [M.Carl], emne: 'Tæller med' });
    assert.equal(await plads(), 249);
    const time = new Date().toISOString().slice(0, 13);
    await rodQuery('badminton_master', 'REPLACE INTO indstillinger (noegle, vaerdi) VALUES (?, 249)', ['mail_antal_' + time]);
    const foer = mails().length;
    const r = await som(K)(API, 'POST', { til: 'alle', emne: 'For mange', tekst: 'Hej alle' });
    assert.equal(r.status, 429);
    assert.match(r.body.error, /kun sendes 1 mere/);
    assert.equal(mails().length, foer);
    await send({ til: 'valgte', medlemmer: [M.Carl], emne: 'Den sidste' });
    // Mere end et døgn gammelt tæller ikke
    await rydLoft();
    await rodQuery('badminton_master', "INSERT INTO indstillinger (noegle, vaerdi) VALUES ('mail_antal_2026-01-01T10', 900)");
    assert.equal(await plads(), 250);
});
