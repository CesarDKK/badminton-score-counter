/**
 * Min side gennem databasen: login for medlemmer og forældre. Det vigtigste her
 * er grænserne: ingen når et andet barns oplysninger — heller ikke ved at oprette
 * sig med et navn og en fødselsdato, der ligner et medlem, klubben har i forvejen.
 * Mailene skrives i en fil (MAIL_FIL, se koer.js), og koderne læses dér.
 * Navne og adresser er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa, almaId, viggoId, idag;
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv: true, dele } });
const ms = (klub, token) => (sti, method = 'GET', body) => kald('/api/minside' + sti, { method, host: klub.host, token, body });

const mails = () => fs.readFileSync(process.env.MAIL_FIL, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const sidsteMail = (til) => mails().filter(m => m.til === til).pop();
const kodeFra = (til) => (sidsteMail(til).tekst.match(/\b(\d{6})\b/) || [])[1];

// Hele vejen: kode på mail → adgangskode → token
async function opretLogin(klub, mail, adgangskode = 'en-god-kode-123') {
    ok(await ms(klub)('/kode', 'POST', { mail }));
    return ok(await ms(klub)('/adgangskode', 'POST', { mail, kode: kodeFra(mail), adgangskode })).token;
}

before(async () => {
    K = await opretKlub('minside', 'Minsideklubben');
    L = await opretKlub('minside2', 'Naboklubben');
    sa = await superToken();
});

test('slået fra findes Min side ikke; slået til følger Medlemmer med', async () => {
    assert.equal((await ms(K)('/kode', 'POST', { mail: 'mette@example.dk' })).status, 404);
    assert.equal((await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'x' })).status, 404);
    assert.deepEqual(ok(await kontakt(K, ['minside', 'traening'])).klubstyring_dele, ['medlemmer', 'traening', 'minside']);
    ok(await kontakt(L, ['minside']));
    assert.ok(ok(await kald('/api/mode', { host: K.host })).klubstyring.includes('minside'));
    assert.deepEqual(ok(await ms(K)('/status')), { mail: true });

    // Klubbens egne medlemmer: familien Holm (Mette står med mail) og familien Jensen (Ole)
    almaId = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', telefon: '11 11 11 11', adresse: 'Hemmelig Vej 1',
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'Mette@Example.dk', telefon: '20 11 22 33' }] } })).id;
    const holm = ok(await som(K)('/api/medlemmer')).familier.find(f => f.navn === 'Familien Holm');
    viggoId = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Viggo', efternavn: 'Holm', foedselsdato: '2018-09-11', familie: holm })).id;
    ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Hans', efternavn: 'Jensen', foedselsdato: '2014-02-01',
        familie: { navn: 'Familien Jensen', kontakter: [{ navn: 'Ole Jensen', mail: 'ole@example.dk', telefon: '' }] } }));
    ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Sofie', efternavn: 'Brandt', foedselsdato: '1994-06-01', mail: 'sofie@example.dk' }));
    idag = ok(await som(K)('/api/medlemmer')).idag;
});

let fremmed, fremmedAlma;
test('koden på mail: forkert kode, brugt kode og for mange koder', async () => {
    assert.equal((await ms(K)('/kode', 'POST', { mail: 'ikke en mail' })).status, 400);
    ok(await ms(K)('/kode', 'POST', { mail: 'Fremmed@Example.dk' }));
    const m = sidsteMail('fremmed@example.dk');
    assert.match(m.emne, /Din kode til Minsideklubben: \d{6}/);
    const kode = kodeFra('fremmed@example.dk');
    const forkert = kode === '000000' ? '111111' : '000000';

    assert.equal((await ms(K)('/adgangskode', 'POST', { mail: 'fremmed@example.dk', kode: forkert, adgangskode: 'en-god-kode-123' })).status, 400);
    assert.equal((await ms(K)('/adgangskode', 'POST', { mail: 'fremmed@example.dk', kode, adgangskode: 'kort' })).status, 400, 'for kort adgangskode');
    assert.equal((await ms(L)('/adgangskode', 'POST', { mail: 'fremmed@example.dk', kode, adgangskode: 'en-god-kode-123' })).status, 400, 'koden gælder ikke i en anden klub');
    assert.equal((await ms(K)('/adgangskode', 'POST', { mail: 'andre@example.dk', kode, adgangskode: 'en-god-kode-123' })).status, 400, 'eller til en anden mail');
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_logins'))[0].n, 0);

    fremmed = ok(await ms(K)('/adgangskode', 'POST', { mail: 'fremmed@example.dk', kode, adgangskode: 'en-god-kode-123' })).token;
    assert.equal((await ms(K)('/adgangskode', 'POST', { mail: 'fremmed@example.dk', kode, adgangskode: 'en-anden-kode-1' })).status, 400, 'koden er brugt');
    const r = (await rodQuery(K.db, 'SELECT mail, kode_hash FROM medlem_logins'))[0];
    assert.equal(r.mail, 'fremmed@example.dk');
    assert.match(r.kode_hash, /^\$2[aby]\$/, 'adgangskoden er gemt som bcrypt');
    assert.ok(!JSON.stringify(await rodQuery(K.db, 'SELECT * FROM medlem_login_koder')).includes(kode), 'koden står ikke i klartekst');

    // Fem forkerte gæt på samme kode, så er den død — også med den rigtige
    ok(await ms(K)('/kode', 'POST', { mail: 'gaet@example.dk' }));
    const rigtig = kodeFra('gaet@example.dk');
    for (let i = 0; i < 5; i++) await ms(K)('/adgangskode', 'POST', { mail: 'gaet@example.dk', kode: rigtig === '123456' ? '654321' : '123456', adgangskode: 'en-god-kode-123' });
    assert.equal((await ms(K)('/adgangskode', 'POST', { mail: 'gaet@example.dk', kode: rigtig, adgangskode: 'en-god-kode-123' })).status, 400);
    // Højst tre koder i kvarteret til samme mail
    ok(await ms(K)('/kode', 'POST', { mail: 'gaet@example.dk' }));
    ok(await ms(K)('/kode', 'POST', { mail: 'gaet@example.dk' }));
    assert.equal((await ms(K)('/kode', 'POST', { mail: 'gaet@example.dk' })).status, 429);
});

test('en fremmed ser intet — heller ikke ved at oprette et barn, der ligner klubbens', async () => {
    const f = ms(K, fremmed);
    let side = ok(await f('/'));
    assert.deepEqual([side.familier, side.medlemmer, side.mig.navn], [[], [], '']);
    assert.equal((await f('/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03' })).status, 400, 'navnet skal på først');
    ok(await f('/profil', 'PUT', { navn: 'Fremmed Person', telefon: '99 99 99 99' }));

    fremmedAlma = ok(await f('/medlemmer', 'POST', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03' })).id;
    assert.notEqual(fremmedAlma, almaId, 'et nyt medlem, ikke klubbens');
    side = ok(await f('/'));
    assert.deepEqual(side.medlemmer.map(m => [m.id, m.telefon, m.adresse, m.selvoprettet]), [[fremmedAlma, '', '', true]]);
    assert.deepEqual(side.familier.map(f => f.voksne.map(v => v.mail)), [['fremmed@example.dk']]);
    const alt = JSON.stringify(side);
    for (const hemmeligt of ['Mette', '20 11 22 33', 'Hemmelig Vej', 'Viggo', '11 11 11 11', 'mette@example.dk']) assert.ok(!alt.includes(hemmeligt), hemmeligt);

    // Klubbens Alma og Viggo findes ikke for den fremmede
    assert.equal((await f(`/medlemmer/${almaId}`, 'PUT', { telefon: '12 34 56 78', adresse: 'Min Vej 2' })).status, 404);
    assert.equal((await f(`/medlemmer/${viggoId}`, 'PUT', { mail: 'fremmed@example.dk' })).status, 404);
    assert.deepEqual((await rodQuery(K.db, 'SELECT telefon, adresse FROM medlemmer WHERE id = ?', [almaId]))[0], { telefon: '11 11 11 11', adresse: 'Hemmelig Vej 1' });
    // At skrive klubbens mail på sit eget barn giver ingen adgang
    ok(await f(`/medlemmer/${fremmedAlma}`, 'PUT', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', mail: 'mette@example.dk' }));
    assert.deepEqual(ok(await f('/')).medlemmer.map(m => m.id), [fremmedAlma]);
    ok(await f(`/medlemmer/${fremmedAlma}`, 'PUT', { fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', mail: '' }));
});

test('et medlems-token gælder kun Min side i sin egen klub', async () => {
    assert.equal((await ms(L, fremmed)('/')).status, 401, 'ikke i naboklubben');
    assert.equal((await ms(K, K.adminToken)('/')).status, 401, 'et admin-token er ikke et medlemslogin');
    assert.equal((await ms(K)('/')).status, 401);
    for (const sti of ['/api/medlemmer', '/api/traening', '/api/club-admin/users']) {
        assert.ok([401, 403].includes((await som(K, fremmed)(sti)).status), sti);
    }
});

let mette;
test('forælderen med den mail, klubben har stående, kommer direkte ind til sin familie', async () => {
    mette = await opretLogin(K, 'mette@example.dk', 'mettes-kode-2026');
    const side = ok(await ms(K, mette)('/'));
    assert.deepEqual([side.mig.navn, side.mig.telefon, side.familier[0].navn], ['Mette Holm', '20 11 22 33', 'Familien Holm']);
    assert.deepEqual(side.medlemmer.map(m => m.fornavn).sort(), ['Alma', 'Viggo']);
    assert.equal(side.medlemmer.find(m => m.id === almaId).selvoprettet, false);

    // Klubbens medlem: adresse og telefon kan rettes, navn og fødselsdato kan ikke
    ok(await ms(K, mette)(`/medlemmer/${almaId}`, 'PUT', { fornavn: 'Andet', efternavn: 'Navn', foedselsdato: '2001-01-01', adresse: 'Ny Vej 3', postnr: '2800', bynavn: 'Lyngby' }));
    const a = (await rodQuery(K.db, "SELECT fornavn, efternavn, DATE_FORMAT(foedselsdato, '%Y-%m-%d') AS f, adresse, bynavn, type, aendret_af FROM medlemmer WHERE id = ?", [almaId]))[0];
    assert.deepEqual(a, { fornavn: 'Alma', efternavn: 'Holm', f: '2016-05-03', adresse: 'Ny Vej 3', bynavn: 'Lyngby', type: 'ungdom', aendret_af: 'Min side' });

    // Et voksent medlem uden familie, med sin egen mail hos klubben
    const sofie = await opretLogin(K, 'sofie@example.dk');
    assert.deepEqual(ok(await ms(K, sofie)('/')).medlemmer.map(m => m.fornavn), ['Sofie']);

    // Log ind med adgangskoden — og samme svar for forkert kode og ukendt mail
    assert.ok(ok(await ms(K)('/login', 'POST', { mail: 'METTE@example.dk', adgangskode: 'mettes-kode-2026' })).token);
    const forkert = await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'forkert-kode-1' });
    const ukendt = await ms(K)('/login', 'POST', { mail: 'findes-ikke@example.dk', adgangskode: 'forkert-kode-1' });
    assert.deepEqual([forkert.status, forkert.body, ukendt.status], [401, ukendt.body, 401]);
});

test('invitation: den anden forælder kommer ind — men en fremmed kan ikke skrive sig ind på en andens side', async () => {
    assert.equal((await ms(K, mette)('/invitationer', 'POST', { mail: 'mette@example.dk' })).status, 400);
    ok(await ms(K, mette)('/invitationer', 'POST', { mail: 'Jonas@Example.dk' }));
    assert.match(sidsteMail('jonas@example.dk').tekst, /Mette Holm har inviteret dig[\s\S]*minside\.test\.local\/minside\.html/);
    assert.deepEqual(ok(await ms(K, mette)('/')).familier[0].inviteret.map(i => i.mail), ['jonas@example.dk']);

    const jonas = await opretLogin(K, 'jonas@example.dk');
    let side = ok(await ms(K, jonas)('/'));
    assert.deepEqual(side.medlemmer.map(m => m.fornavn).sort(), ['Alma', 'Viggo']);
    assert.deepEqual(side.familier[0].voksne.map(v => v.mail).sort(), ['jonas@example.dk', 'mette@example.dk']);
    assert.deepEqual([side.familier.length, side.familier[0].inviteret, side.invitationer], [1, [], []]);
    ok(await ms(K, jonas)('/profil', 'PUT', { navn: 'Jonas Holm', telefon: '30 30 30 30' }));
    const kontakter = ok(await som(K)('/api/medlemmer')).familier.find(f => f.navn === 'Familien Holm').kontakter;
    assert.deepEqual(kontakter.map(k => k.navn).sort(), ['Jonas Holm', 'Mette Holm'], 'står nu som forælder hos klubben');

    // Den fremmede inviterer Oles mail (Ole er forælder i familien Jensen hos klubben):
    // Ole lander hos sine egne børn. Invitationen står hos ham, til han selv svarer,
    // og imens ser den fremmede hverken hans navn eller at mailen har et login.
    assert.equal((await ms(K, fremmed)('/invitationer', 'POST', { mail: 'ole@example.dk' })).status, 201);
    const ole = await opretLogin(K, 'ole@example.dk');
    side = ok(await ms(K, ole)('/'));
    assert.deepEqual([side.familier.map(f => f.navn), side.medlemmer.map(m => m.fornavn)], [['Familien Jensen'], ['Hans']]);
    assert.deepEqual(side.invitationer.map(i => [i.familie, i.fra]), [['Familien Person', 'Fremmed Person']]);
    let hos = ok(await ms(K, fremmed)('/')).familier[0];
    assert.deepEqual([hos.voksne.map(v => v.mail), hos.inviteret.map(i => i.mail)], [['fremmed@example.dk'], ['ole@example.dk']]);
    assert.ok(!JSON.stringify(hos).includes('Ole'));
    // Kun Ole kan svare på den — og han afviser
    assert.equal((await ms(K, mette)(`/invitationer/${side.invitationer[0].id}/svar`, 'POST', { ja: true })).status, 404);
    ok(await ms(K, ole)(`/invitationer/${side.invitationer[0].id}/svar`, 'POST', { ja: false }));
    side = ok(await ms(K, ole)('/'));
    assert.deepEqual([side.familier.length, side.invitationer], [1, []]);
    hos = ok(await ms(K, fremmed)('/')).familier[0];
    assert.deepEqual([hos.voksne.length, hos.inviteret], [1, []]);

    // En invitation kan kun trækkes tilbage af familien selv
    ok(await ms(K, mette)('/invitationer', 'POST', { mail: 'mormor@example.dk' }));
    const inv = ok(await ms(K, mette)('/')).familier[0].inviteret[0];
    assert.equal((await ms(K, fremmed)(`/invitationer/${inv.id}`, 'DELETE')).status, 404);
    ok(await ms(K, mette)(`/invitationer/${inv.id}`, 'DELETE'));
});

test('tilmelding til hold: kun åbne hold, kun egne børn, plads eller venteliste', async () => {
    const hold = (navn, ekstra) => som(K)('/api/traening/hold', 'POST', { navn, saeson_start: idag, saeson_slut: idag, ...ekstra });
    const aabent = ok(await hold('U11 øvede', { pladser: 1, tilmelding: true, tider: [{ ugedag: 1, fra: '17:00', til: '18:30', baner: '1–4' }] })).id;
    const lukket = ok(await hold('Udtaget trup', { tilmelding: false })).id;
    const m = ms(K, mette);

    let side = ok(await m('/'));
    assert.deepEqual(side.hold.map(h => [h.navn, h.ledige, h.fuldt]), [['U11 øvede', 1, false]], 'kun det åbne hold vises');
    assert.equal((await m(`/hold/${lukket}/tilmeld`, 'POST', { medlem_id: almaId })).status, 404);
    assert.equal((await ms(K, fremmed)(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: almaId })).status, 404, 'ikke en andens barn');
    assert.equal(ok(await m(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: almaId })).status, 'plads');
    assert.equal((await m(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: almaId })).status, 400);
    assert.equal(ok(await m(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: viggoId })).status, 'venteliste');
    assert.equal(ok(await ms(K, fremmed)(`/hold/${aabent}/tilmeld`, 'POST', { medlem_id: fremmedAlma })).status, 'venteliste');

    side = ok(await m('/'));
    assert.deepEqual(side.medlemmer.map(x => [x.fornavn, x.hold.map(h => `${h.navn}:${h.status}`)]).sort(),
        [['Alma', ['U11 øvede:plads']], ['Viggo', ['U11 øvede:venteliste']]]);
    assert.ok(!JSON.stringify(side).includes('Fremmed'), 'ingen navne på andre på holdet');

    assert.equal((await ms(K, fremmed)(`/hold/${aabent}/tilmeld/${almaId}`, 'DELETE')).status, 404, 'kan ikke melde en andens barn fra');
    ok(await m(`/hold/${aabent}/tilmeld/${viggoId}`, 'DELETE'));
    assert.equal((await m(`/hold/${aabent}/tilmeld/${viggoId}`, 'DELETE')).status, 404);
    // Klubben ser, hvem der har meldt sig til
    const h = ok(await som(K)('/api/traening')).hold.find(x => x.id === aabent);
    assert.deepEqual([h.tilmelding, h.spillere.map(s => s.navn), h.venteliste.map(s => s.navn)], [true, ['Alma Holm'], ['Alma Holm']]);
});

test('klubben: ser hvem der har login, slår sammen og fjerner adgang', async () => {
    let liste = ok(await som(K)('/api/medlemmer'));
    assert.equal(liste.medMinside, true);
    const ny = liste.medlemmer.find(m => m.id === fremmedAlma);
    assert.deepEqual([ny.selvoprettet, ny.ligner], [true, [almaId]], 'klubben får et vink om, at de ligner hinanden');
    assert.deepEqual(liste.medlemmer.find(m => m.id === almaId).ligner, []);
    assert.deepEqual(liste.familier.find(f => f.navn === 'Familien Holm').logins.map(l => l.mail).sort(), ['jonas@example.dk', 'mette@example.dk']);

    // Kun et selvoprettet medlem kan slås sammen med klubbens — ikke omvendt, og ikke to af klubbens
    assert.equal((await som(K)(`/api/medlemmer/${almaId}/slaa-sammen`, 'POST', { med: fremmedAlma })).status, 400);
    assert.equal((await som(K)(`/api/medlemmer/${almaId}/slaa-sammen`, 'POST', { med: viggoId })).status, 400);
    assert.equal((await ms(K, fremmed)(`/../medlemmer/${fremmedAlma}/slaa-sammen`, 'POST', { med: almaId })).status >= 400, true, 'ikke noget, et medlem selv kan');

    // Klubben siger ja: nu (og først nu) kommer den fremmede ind til familien Holm
    ok(await som(K)(`/api/medlemmer/${fremmedAlma}/slaa-sammen`, 'POST', { med: almaId }));
    liste = ok(await som(K)('/api/medlemmer'));
    assert.ok(!liste.medlemmer.some(m => m.id === fremmedAlma));
    assert.deepEqual(liste.medlemmer.filter(m => m.fornavn === 'Alma').map(m => m.hold.map(h => h.navn)), [['U11 øvede']], 'pladsen er beholdt, ventelisten væk');
    const holm = liste.familier.find(f => f.navn === 'Familien Holm');
    assert.deepEqual(holm.logins.map(l => l.mail).sort(), ['fremmed@example.dk', 'jonas@example.dk', 'mette@example.dk']);
    assert.ok(!liste.familier.some(f => f.navn === 'Familien Person'), 'den tomme familie er væk');
    assert.deepEqual(ok(await ms(K, fremmed)('/')).medlemmer.map(m => m.fornavn).sort(), ['Alma', 'Viggo']);

    // Fjern adgangen igen: tokenet dør med det samme
    const fl = holm.logins.find(l => l.mail === 'fremmed@example.dk').id;
    assert.equal((await som(K)(`/api/medlemmer/logins/${fl}/familier/99999`, 'DELETE')).status, 404, 'ikke en familie, loginnet står i');
    ok(await som(K)(`/api/medlemmer/logins/${fl}/familier/${holm.id}`, 'DELETE'));
    assert.equal((await ms(K, fremmed)('/')).status, 401, 'det var den eneste familie: loginnet er væk');
    assert.equal((await som(K)(`/api/medlemmer/logins/99999/familier/${holm.id}`, 'DELETE')).status, 404);
});

test('ny adgangskode og "log ud alle steder" ender de gamle sessioner; for mange forkerte spærrer', async () => {
    const gammel = mette;
    mette = await opretLogin(K, 'mette@example.dk', 'en-helt-ny-kode-9');
    assert.equal((await ms(K, gammel)('/')).status, 401, 'glemt adgangskode: det gamle token dør');
    assert.equal((await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'mettes-kode-2026' })).status, 401);
    assert.deepEqual(ok(await ms(K, mette)('/')).familier.map(f => f.navn), ['Familien Holm'], 'stadig i sin familie');
    ok(await ms(K, mette)('/logud-alle', 'POST'));
    assert.equal((await ms(K, mette)('/')).status, 401);

    // Ét forkert forsøg er talt ovenfor: efter otte i træk er der spærret
    for (let i = 0; i < 7; i++) assert.equal((await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'gaet-nummer-' + i })).status, 401);
    assert.equal((await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'en-helt-ny-kode-9' })).status, 401, 'spærret, også med den rigtige, og svaret røber ikke, at mailen har et login');
    await rodQuery(K.db, 'UPDATE medlem_logins SET spaerret_til = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE mail = ?', ['mette@example.dk']);
    assert.ok(ok(await ms(K)('/login', 'POST', { mail: 'mette@example.dk', adgangskode: 'en-helt-ny-kode-9' })).token);
});

test('slettes det sidste medlem i en familie, står loginnet uden familie', async () => {
    const ny = await opretLogin(K, 'ny@example.dk');
    ok(await ms(K, ny)('/profil', 'PUT', { navn: 'Nina Ny', telefon: '' }));
    const id = ok(await ms(K, ny)('/medlemmer', 'POST', { fornavn: 'Nor', efternavn: 'Ny', foedselsdato: '2015-03-03' })).id;
    assert.equal((await ms(K, ny)('/medlemmer', 'POST', { fornavn: 'nor', efternavn: 'ny', foedselsdato: '2015-03-03' })).status, 400, 'samme barn to gange');
    assert.deepEqual(ok(await ms(K, ny)('/')).familier.map(f => f.navn), ['Familien Ny']);
    ok(await som(K)(`/api/medlemmer/${id}`, 'DELETE'));
    const side = ok(await ms(K, ny)('/'));
    assert.deepEqual([side.familier, side.medlemmer], [[], []]);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_invitationer WHERE familie_id NOT IN (SELECT id FROM medlem_familier)'))[0].n, 0);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_login_familier WHERE familie_id NOT IN (SELECT id FROM medlem_familier)'))[0].n, 0);
});

// En forælder med børn i to familier (fx med hver sin anden forælder). Det vigtige:
// at dele én familie med nogen giver dem ingen adgang til ens anden familie.
test('to familier: forælderen ser begge, den nye partner ser kun sin egen', async () => {
    const m = som(K);
    // Klubben har Kims mail på begge familier: Lind (med Rikke) og Dam (med Tine)
    const noaId = ok(await m('/api/medlemmer', 'POST', { fornavn: 'Noa', efternavn: 'Lind', foedselsdato: '2015-04-04', telefon: '55 55 55 55', adresse: 'Lindevej 5',
        familie: { navn: 'Familien Lind', kontakter: [{ navn: 'Kim Lind', mail: 'kim@example.dk', telefon: '40 40 40 40' }, { navn: 'Rikke Lind', mail: 'rikke@example.dk', telefon: '' }] } })).id;
    const ellaId = ok(await m('/api/medlemmer', 'POST', { fornavn: 'Ella', efternavn: 'Dam', foedselsdato: '2019-08-08', adresse: 'Damvej 9',
        familie: { navn: 'Familien Dam', kontakter: [{ navn: 'Kim Lind', mail: 'kim@example.dk', telefon: '40 40 40 40' }] } })).id;

    const kim = await opretLogin(K, 'kim@example.dk');
    let side = ok(await ms(K, kim)('/'));
    assert.deepEqual(side.familier.map(f => f.navn).sort(), ['Familien Dam', 'Familien Lind'], 'klubbens mail giver begge familier');
    assert.deepEqual(side.medlemmer.map(x => x.fornavn).sort(), ['Ella', 'Noa']);
    const lind = side.familier.find(f => f.navn === 'Familien Lind').id;
    const dam = side.familier.find(f => f.navn === 'Familien Dam').id;
    assert.deepEqual(side.medlemmer.map(x => [x.fornavn, x.familie_id]).sort(), [['Ella', dam], ['Noa', lind]]);

    // Med to familier skal det siges, hvilken en invitation eller et nyt barn gælder
    assert.equal((await ms(K, kim)('/invitationer', 'POST', { mail: 'tine@example.dk' })).status, 400);
    assert.equal((await ms(K, kim)('/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Dam', foedselsdato: '2021-01-01' })).status, 400);
    assert.equal((await ms(K, kim)('/invitationer', 'POST', { mail: 'tine@example.dk', familie_id: 99999 })).status, 400, 'ikke en af mine familier');
    ok(await ms(K, kim)('/invitationer', 'POST', { mail: 'tine@example.dk', familie_id: dam }));

    // Tine (ny partner) kommer ind i Dam — og kun dér
    const tine = await opretLogin(K, 'tine@example.dk');
    ok(await ms(K, tine)('/profil', 'PUT', { navn: 'Tine Dam', telefon: '' }));
    side = ok(await ms(K, tine)('/'));
    assert.deepEqual([side.familier.map(f => f.navn), side.medlemmer.map(x => x.fornavn)], [['Familien Dam'], ['Ella']]);
    assert.deepEqual(side.familier[0].voksne.map(v => v.mail).sort(), ['kim@example.dk', 'tine@example.dk']);
    const alt = JSON.stringify(side);
    for (const hemmeligt of ['Noa', 'Familien Lind', 'Lindevej', '55 55 55 55', 'rikke@example.dk', 'Rikke']) assert.ok(!alt.includes(hemmeligt), hemmeligt);
    // Hun kan ikke røre Noa, ikke invitere til Lind, ikke oprette et barn i Lind og ikke melde Noa til hold
    assert.equal((await ms(K, tine)(`/medlemmer/${noaId}`, 'PUT', { adresse: 'Tines Vej 1' })).status, 404);
    assert.equal((await ms(K, tine)('/invitationer', 'POST', { mail: 'veninde@example.dk', familie_id: lind })).status, 400);
    assert.equal((await ms(K, tine)('/medlemmer', 'POST', { fornavn: 'Snyd', efternavn: 'Lind', foedselsdato: '2016-01-01', familie_id: lind })).status, 400);
    const hold = ok(await m('/api/traening')).hold.find(h => h.tilmelding);
    assert.equal((await ms(K, tine)(`/hold/${hold.id}/tilmeld`, 'POST', { medlem_id: noaId })).status, 404);
    assert.equal((await rodQuery(K.db, 'SELECT adresse FROM medlemmer WHERE id = ?', [noaId]))[0].adresse, 'Lindevej 5');
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlemmer WHERE familie_id = ?', [lind]))[0].n, 1);

    // Rikke (den anden forælder i Lind) ser kun Lind — heller ikke Tine
    const rikke = await opretLogin(K, 'rikke@example.dk');
    side = ok(await ms(K, rikke)('/'));
    assert.deepEqual([side.familier.map(f => f.navn), side.medlemmer.map(x => x.fornavn)], [['Familien Lind'], ['Noa']]);
    for (const hemmeligt of ['Ella', 'Damvej', 'tine@example.dk', 'Tine', 'Familien Dam']) assert.ok(!JSON.stringify(side).includes(hemmeligt), hemmeligt);
    assert.equal((await ms(K, rikke)(`/medlemmer/${ellaId}`, 'PUT', { adresse: 'x' })).status, 404);

    // Kim retter Noa og opretter et barn i Dam; et barn i "en ny familie" får sin egen
    ok(await ms(K, kim)(`/medlemmer/${noaId}`, 'PUT', { adresse: 'Lindevej 7' }));
    const boId = ok(await ms(K, kim)('/medlemmer', 'POST', { fornavn: 'Bo', efternavn: 'Dam', foedselsdato: '2021-01-01', familie_id: dam })).id;
    assert.deepEqual(ok(await ms(K, tine)('/')).medlemmer.map(x => x.fornavn).sort(), ['Bo', 'Ella'], 'Tine ser det nye barn i Dam');
    ok(await ms(K, kim)('/medlemmer', 'POST', { fornavn: 'Vera', efternavn: 'Skov', foedselsdato: '2017-07-07', familie_id: 'ny' }));
    side = ok(await ms(K, kim)('/'));
    assert.deepEqual(side.familier.map(f => f.navn).sort(), ['Familien Dam', 'Familien Lind', 'Familien Skov']);
    assert.ok(!JSON.stringify(ok(await ms(K, tine)('/'))).includes('Vera'));
    assert.ok(!JSON.stringify(ok(await ms(K, rikke)('/'))).includes('Vera'));

    // Tine har en familie i forvejen: Rikkes invitation til Lind venter, til Tine selv tager imod
    ok(await ms(K, rikke)('/invitationer', 'POST', { mail: 'tine@example.dk' }));
    side = ok(await ms(K, tine)('/'));
    assert.deepEqual([side.familier.length, side.invitationer.map(i => i.familie)], [1, ['Familien Lind']]);
    assert.ok(!JSON.stringify(side).includes('Noa'), 'intet om familien før et ja');
    assert.ok(ok(await ms(K)('/login', 'POST', { mail: 'tine@example.dk', adgangskode: 'en-god-kode-123' })).token);
    assert.equal(ok(await ms(K, tine)('/')).familier.length, 1, 'heller ikke ved næste login');
    ok(await ms(K, tine)(`/invitationer/${side.invitationer[0].id}/svar`, 'POST', { ja: true }));
    side = ok(await ms(K, tine)('/'));
    assert.deepEqual([side.familier.map(f => f.navn).sort(), side.invitationer], [['Familien Dam', 'Familien Lind'], []]);

    // Klubben fjerner Tines adgang til Lind: hun beholder Dam, og loginnet består
    const liste = ok(await m('/api/medlemmer'));
    const tl = liste.familier.find(f => f.id === lind).logins.find(l => l.mail === 'tine@example.dk');
    assert.deepEqual(liste.familier.find(f => f.id === dam).logins.map(l => l.mail).sort(), ['kim@example.dk', 'tine@example.dk']);
    ok(await m(`/api/medlemmer/logins/${tl.id}/familier/${lind}`, 'DELETE'));
    side = ok(await ms(K, tine)('/'));
    assert.deepEqual([side.familier.map(f => f.navn), side.medlemmer.map(x => x.fornavn).sort()], [['Familien Dam'], ['Bo', 'Ella']]);
    assert.ok(boId > 0);
});
