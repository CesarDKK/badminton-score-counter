/**
 * Klubstyring gennem databasen: kontakten pr. klub i super-admin, og medlemmer
 * med familier og import fra fil. En klub uden kontakten ser intet, og én klubs
 * medlemmer kan ikke nås fra en anden. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, superToken, ADMIN_HOST } = require('./faelles');

let K, L, sa;
after(() => require('../../config/tenantPools').closeAll());
const som = (klub, token = klub.adminToken) => (sti, method = 'GET', body) => kald(sti, { method, host: klub.host, token, body });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const kontakt = (klub, aktiv, dele) => kald(`/api/super-admin/clubs/${klub.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, token: sa, body: { aktiv, dele } });
const liste = async (klub = K) => ok(await som(klub)('/api/medlemmer'));

before(async () => {
    K = await opretKlub('klubstyring', 'Medlemsklubben');
    L = await opretKlub('klubstyring2', 'Naboklubben');
    sa = await superToken();
});

test('slået fra (som alle klubber er): siden findes ikke, og /api/mode siger ingenting', async () => {
    assert.equal((await som(K)('/api/medlemmer')).status, 404);
    assert.equal((await som(K)('/api/medlemmer', 'POST', { fornavn: 'Alma' })).status, 404);
    assert.deepEqual(ok(await kald('/api/mode', { host: K.host })).klubstyring, []);
    assert.ok(!ok(await som(K)('/api/club-admin/users')).sider.some(s => s.key === 'medlemmer'));
});

test('super-admin slår til: virker med det samme — kun for den klub, og kun med login', async () => {
    assert.equal((await kald(`/api/super-admin/clubs/${K.id}/klubstyring`, { method: 'PUT', host: ADMIN_HOST, body: { aktiv: true } })).status, 401);
    assert.equal((await kontakt(K, 'ja')).status, 400);
    // Hovedkontakten alene giver ingen dele
    assert.deepEqual(ok(await kontakt(K, true, [])).klubstyring_dele, []);
    assert.equal((await som(K)('/api/medlemmer')).status, 404);

    assert.deepEqual(ok(await kontakt(K, true, ['medlemmer', 'findes-ikke'])).klubstyring_dele, ['medlemmer']);
    assert.deepEqual((await liste()).medlemmer, []);
    assert.deepEqual(ok(await kald('/api/mode', { host: K.host })).klubstyring, ['medlemmer']);
    assert.ok(ok(await som(K)('/api/club-admin/users')).sider.some(s => s.key === 'medlemmer'));
    const klub = ok(await kald('/api/super-admin/clubs', { host: ADMIN_HOST, token: sa })).find(c => c.id === K.id);
    assert.deepEqual([klub.klubstyring, klub.klubstyring_dele], [true, ['medlemmer']]);

    assert.equal((await som(L)('/api/medlemmer')).status, 404, 'naboklubben har det ikke');
    assert.equal((await kald('/api/medlemmer', { host: K.host })).status, 401);
    assert.equal((await kald('/api/medlemmer', { host: K.host, token: L.adminToken })).status, 403, 'naboens login');
});

test('en bruger uden siden Medlemmer kommer ikke ind', async () => {
    const b = ok(await som(K)('/api/club-admin/users', 'POST', { username: 'traener', pagePermissions: ['holdkamp'] }));
    const login = ok(await kald('/api/club-admin/login', { method: 'POST', host: K.host, body: { username: 'traener', password: b.midlertidigKode } }));
    // Brugeren vælger sin egen kode først (ellers afvises alt på den midlertidige)
    const skift = ok(await kald('/api/club-admin/password', { method: 'PUT', host: K.host, token: login.token,
        body: { currentPassword: b.midlertidigKode, newPassword: 'egen-kode-traener' } }));
    assert.equal((await som(K, skift.token)('/api/medlemmer')).status, 403);
});

test('medlem med ny familie, søskende i samme familie, og rettelser', async () => {
    const a = ok(await som(K)('/api/medlemmer', 'POST', {
        fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', koen: 'k',
        familie: { navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'Mette@Example.dk', telefon: '12345678' }, { navn: '', mail: '', telefon: '' }] }
    }));
    let alt = await liste();
    const fam = alt.familier[0];
    assert.deepEqual([fam.navn, fam.kontakter.length, fam.kontakter[0].mail], ['Familien Holm', 1, 'mette@example.dk']);
    const alma = alt.medlemmer[0];
    assert.deepEqual([alma.id, alma.foedselsdato, alma.type, alma.familie_id, alma.indmeldt, alma.udmeldt],
        [a.id, '2016-05-03', 'ungdom', fam.id, alt.idag, null]);
    assert.match(alma.aldersgruppe, /^U\d+$/);

    ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Viggo', efternavn: 'Holm', foedselsdato: '11-09-2018',
        familie: { id: fam.id, navn: 'Familien Holm', kontakter: [{ navn: 'Mette Holm', mail: 'mette@example.dk' }, { navn: 'Jonas Holm', telefon: '87654321' }] } }));
    alt = await liste();
    assert.equal(alt.familier.length, 1);
    assert.deepEqual(alt.familier[0].kontakter.map(k => k.navn), ['Mette Holm', 'Jonas Holm']);
    assert.deepEqual(alt.medlemmer.map(m => m.familie_id), [fam.id, fam.id]);

    // Fejl gemmer intet — heller ikke en halv familie
    assert.equal((await som(K)('/api/medlemmer', 'POST', { fornavn: 'X', familie: { navn: 'Ny', kontakter: [{ navn: 'A', mail: 'ikke-mail' }] } })).status, 400);
    assert.equal((await som(K)('/api/medlemmer', 'POST', { fornavn: 'X', familie: { id: 99999, navn: 'Væk', kontakter: [] } })).status, 400);
    assert.equal((await som(K)('/api/medlemmer', 'POST', { efternavn: 'Uden fornavn' })).status, 400);
    assert.equal((await liste()).medlemmer.length, 2);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_familier'))[0].n, 1);

    // Alma flyttes ud af familien; Viggo meldes ud og ind; hvem der rettede, står i databasen
    ok(await som(K)(`/api/medlemmer/${a.id}`, 'PUT', { fornavn: 'Alma', efternavn: 'Holm-Berg', foedselsdato: '2016-05-03', familie: null }));
    alt = await liste();
    assert.deepEqual([alt.medlemmer[0].efternavn, alt.medlemmer[0].familie_id], ['Holm-Berg', null]);
    assert.equal((await rodQuery(K.db, 'SELECT aendret_af FROM medlemmer WHERE id = ?', [a.id]))[0].aendret_af, 'admin');
    const viggo = alt.medlemmer.find(m => m.fornavn === 'Viggo');
    ok(await som(K)(`/api/medlemmer/${viggo.id}/udmeld`, 'POST', {}));
    assert.equal((await liste()).medlemmer.find(m => m.id === viggo.id).udmeldt, alt.idag);
    ok(await som(K)(`/api/medlemmer/${viggo.id}/udmeld`, 'POST', { udmeldt: false }));
    assert.equal((await liste()).medlemmer.find(m => m.id === viggo.id).udmeldt, null);

    // Slettes det sidste barn, forsvinder familien og forældrene med
    ok(await som(K)(`/api/medlemmer/${viggo.id}`, 'DELETE'));
    assert.equal((await som(K)(`/api/medlemmer/${viggo.id}`, 'DELETE')).status, 404);
    assert.deepEqual((await liste()).familier, []);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlem_kontakter'))[0].n, 0);
    ok(await som(K)(`/api/medlemmer/${a.id}`, 'DELETE'));
});

test('import fra fil: først et overblik, så gemmes de nye — og en gang til giver ingen dubletter', async () => {
    const kolonner = ['Fornavn', 'Efternavn', 'Fødselsdato', 'Mail', 'Forælder', 'Forælder mail', 'Skostørrelse'];
    const raekker = [
        ['Karl', 'Østergaard', '14-02-2012', '', 'Line Østergaard', 'line@example.dk', '38'],
        ['Ida', 'Østergaard', '02-08-2014', '', 'Line Østergaard', 'line@example.dk', '35'],
        ['Sofie', 'Brandt', '01-01-1990', 'sofie@example.dk', '', '', ''],
        ['', 'Uden fornavn', '', '', '', '', ''],
        ['Noah', 'Lind', '40-01-2013', '', '', '', '']
    ];
    const se = ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker, gem: false }));
    assert.deepEqual([se.gemt, se.nye, se.familier, se.dubletter, se.fejlIalt], [false, 3, 1, 0, 2]);
    assert.deepEqual(se.ukendte, ['Skostørrelse']);
    assert.deepEqual(se.fejl.map(f => f.linje), [5, 6]);
    assert.deepEqual((await liste()).medlemmer, [], 'overblikket gemmer intet');

    assert.equal(ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker, gem: true })).gemt, true);
    const alt = await liste();
    assert.deepEqual(alt.medlemmer.map(m => m.fornavn), ['Ida', 'Karl', 'Sofie']);
    assert.deepEqual(alt.familier.map(f => [f.navn, f.kontakter[0].navn]), [['Familien Østergaard', 'Line Østergaard']]);
    assert.deepEqual(alt.medlemmer.map(m => m.familie_id), [alt.familier[0].id, alt.familier[0].id, null]);
    assert.deepEqual(alt.medlemmer.map(m => m.type), ['ungdom', 'ungdom', 'senior']);

    const igen = ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker, gem: true }));
    assert.deepEqual([igen.nye, igen.dubletter], [0, 3]);
    assert.equal((await liste()).medlemmer.length, 3);

    // En søskende i en senere fil med samme forældremail kommer i den familie, der findes
    ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker: [['Emma', 'Østergaard', '03-03-2017', '', 'Line Ø.', 'LINE@example.dk', '']], gem: true }));
    let nu = await liste();
    assert.equal(nu.familier.length, 1);
    assert.equal(nu.medlemmer.find(x => x.fornavn === 'Emma').familie_id, nu.familier[0].id);

    // To familier med samme navn slås ikke sammen — heller ikke med én, der findes i forvejen
    ok(await som(K)('/api/medlemmer/import', 'POST', { gem: true, kolonner: ['Fornavn', 'Efternavn', 'Familie', 'Forælder', 'Telefon', 'Udmeldt', 'Spiller-id'], raekker: [
        ['Hans', 'Jensen', 'Familien Jensen', 'Ole Jensen', '+45 12 34 56 78', '', '123456'],
        ['Inga', 'Jensen', 'Familien Jensen', 'Pia Jensen', '', '01-10-2026', ''],
        ['Rosa', 'Østergaard', 'Familien Østergaard', 'En Anden', '', '', '']
    ] }));
    nu = await liste();
    const fam = (fornavn) => nu.familier.find(f => f.id === nu.medlemmer.find(x => x.fornavn === fornavn).familie_id);
    assert.deepEqual([fam('Hans').kontakter[0].navn, fam('Inga').kontakter[0].navn], ['Ole Jensen', 'Pia Jensen']);
    assert.notEqual(fam('Rosa').id, fam('Emma').id);
    const hans = nu.medlemmer.find(x => x.fornavn === 'Hans'), inga = nu.medlemmer.find(x => x.fornavn === 'Inga');
    assert.deepEqual([hans.telefon, hans.bp_spiller_id, hans.udmeldt, inga.udmeldt], ['+45 12 34 56 78', '123456', null, '2026-10-01']);
    for (const m of ['Emma', 'Hans', 'Inga', 'Rosa']) ok(await som(K)(`/api/medlemmer/${nu.medlemmer.find(x => x.fornavn === m).id}`, 'DELETE'));

    // En stor fil (over de 100 kB, alle andre ruter må få) går igennem
    const mange = Array.from({ length: 1500 }, (_, i) => [`Spiller${i}`, 'Stor Fil', '', `spiller${i}@example.dk`, '', '', 'x'.repeat(60)]);
    assert.equal(ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker: mange, gem: false })).nye, 1500);
    assert.equal((await som(K)('/api/medlemmer/import', 'POST', { kolonner: ['Mail'], raekker: [['a@b.dk']] })).status, 400);
});

test('medlemstal: tæller efter reglerne på medlemstal.dk, også for dem, der er meldt ud', async () => {
    const { idag } = await liste();
    const aar = Number(idag.slice(0, 4)) - 1;   // et helt afsluttet år, uanset hvornår testen kører
    const hent = async (q = '') => ok(await som(K)(`/api/medlemmer/medlemstal?aar=${aar}${q}`));
    const fil = async (raekker, kolonner = ['Fornavn', 'Efternavn', 'Fødselsdato', 'Køn', 'Type', 'Indmeldt', 'Udmeldt']) =>
        ok(await som(K)('/api/medlemmer/import', 'POST', { kolonner, raekker, gem: true }));
    const foer = (await liste()).medlemmer.map(m => m.id);
    assert.equal((await hent()).ialt.ialt, 0, 'de tre fra før har ingen indmeldelsesdato');
    await fil([
        ['Tal', 'Et', `01-01-${aar - 10}`, 'Dreng', '', '01-01-2020', ''],
        ['Tal', 'To', `01-01-${aar - 40}`, 'Kvinde', '', '01-01-2020', `01-04-${aar}`],
        ['Tal', 'Tre', `01-01-${aar - 40}`, 'Kvinde', '', '01-01-2020', `01-02-${aar}`],
        ['Tal', 'Fire', `01-01-${aar - 40}`, 'Mand', 'Passiv', '01-01-2020', ''],
        ['Tal', 'Fem', '', '', '', '01-01-2020', '']
    ]);
    let r = await hent();
    assert.deepEqual([r.aar, r.foreloebig, r.ialt], [aar, false, { m: 1, k: 1, ukendt: 1, ialt: 3 }]);
    assert.deepEqual([r.grupper[1].m, r.grupper[5].k], [1, 1]);
    assert.deepEqual(r.mangler.map(m => m.navn), ['Tal Fem']);
    assert.deepEqual([r.ikkeMed.kort.map(m => m.navn), r.ikkeMed.passiv.map(m => m.navn)], [['Tal Tre'], ['Tal Fire']]);
    // Ti uden indmeldelsesdato i filen (og de tre fra før, som også er oprettet i dag)
    await fil(Array.from({ length: 10 }, (_, i) => [`Fil${i}`, 'Uden Dato', '01-01-1980', 'Mand']), ['Fornavn', 'Efternavn', 'Fødselsdato', 'Køn']);
    r = await hent();
    assert.deepEqual([r.ialt.ialt, r.udenDato.antal, r.udenDato.medlemmer[0].indmeldt], [3, 13, null]);
    assert.equal((await hent('&medtag=1')).ialt.ialt, 16);

    // Filen hentes igen med datoer: dem uden får dem, og ingen oprettes to gange. En dato, klubben selv har sat, røres ikke
    const mdDato = { kolonner: ['Fornavn', 'Efternavn', 'Fødselsdato', 'Køn', 'Startede'], raekker: [
        ...Array.from({ length: 9 }, (_, i) => [`Fil${i}`, 'Uden Dato', '01-01-1980', 'Mand', '2015']), ['Tal', 'Et', `01-01-${aar - 10}`, 'Dreng', '01-01-2017']] };
    const se = ok(await som(K)('/api/medlemmer/import', 'POST', { ...mdDato, gem: false }));
    assert.deepEqual([se.nye, se.nyeDatoer, se.indmeldt.nr, se.indmeldt.valg], [0, 0, -1, [{ nr: 4, navn: 'Startede' }]]);
    assert.equal(ok(await som(K)('/api/medlemmer/import', 'POST', { ...mdDato, indmeldtNr: 4, gem: true })).nyeDatoer, 9);
    r = await hent();
    assert.deepEqual([r.ialt.ialt, r.udenDato.antal], [12, 4]);
    let alle = (await liste()).medlemmer;
    const find = (f, e) => alle.find(m => m.fornavn === f && m.efternavn === e);
    assert.deepEqual([find('Fil0', 'Uden Dato').indmeldt, find('Fil9', 'Uden Dato').indmeldt, find('Tal', 'Et').indmeldt], ['2015-01-01', null, '2020-01-01']);
    // At rette noget andet på et medlem uden dato må ikke give det dagen i dag; et nyt medlem får den
    const f9 = find('Fil9', 'Uden Dato');
    ok(await som(K)(`/api/medlemmer/${f9.id}`, 'PUT', { fornavn: 'Fil9', efternavn: 'Uden Dato', foedselsdato: '1980-01-01', indmeldt: '', telefon: '12345678' }));
    const ny = ok(await som(K)('/api/medlemmer', 'POST', { fornavn: 'Helt', efternavn: 'Ny' }));
    alle = (await liste()).medlemmer;
    assert.deepEqual([find('Fil9', 'Uden Dato').indmeldt, alle.find(m => m.id === ny.id).indmeldt], [null, idag]);

    assert.equal((await som(K)('/api/medlemmer/medlemstal?aar=1999')).status, 400);
    assert.equal((await som(K)('/api/medlemmer/medlemstal')).status, 200);
    assert.equal((await som(L)('/api/medlemmer/medlemstal')).status, 404, 'naboklubben har ikke klubstyring');
    assert.equal((await kald('/api/medlemmer/medlemstal', { host: K.host })).status, 401);
    for (const m of (await liste()).medlemmer) if (!foer.includes(m.id)) ok(await som(K)(`/api/medlemmer/${m.id}`, 'DELETE'));
});

test('klubberne er adskilt, medlemmer er ikke med i backup-filen, og slået fra bliver alt liggende', async () => {
    ok(await kontakt(L, true, ['medlemmer']));
    assert.deepEqual((await liste(L)).medlemmer, []);
    const fil = ok(await kald(`/api/super-admin/clubs/${K.id}/backup`, { host: ADMIN_HOST, token: sa }));
    assert.doesNotMatch(JSON.stringify(fil), /Østergaard|line@example\.dk/);

    ok(await kontakt(K, false, ['medlemmer']));
    assert.equal((await som(K)('/api/medlemmer')).status, 404);
    assert.deepEqual(ok(await kald('/api/mode', { host: K.host })).klubstyring, []);
    assert.equal((await rodQuery(K.db, 'SELECT COUNT(*) AS n FROM medlemmer'))[0].n, 3);
    ok(await kontakt(K, true, ['medlemmer']));
    assert.equal((await liste()).medlemmer.length, 3);
});
