// Klubstyring, etape 1 og 2: kontakten pr. klub (config/klubstyring.js) og
// medlemmer med familier og import fra fil (config/medlemmer.js, js/medlem-fil.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const klubstyring = require('../../config/klubstyring');
const kb = require('../../config/klubBrugere');
const m = require('../../config/medlemmer');
const fil = require('../../../frontend/js/medlem-fil.js');
const { BACKUP_TABLES } = require('../../config/klubBackup');

const IDAG = '2026-12-27';   // sæsonen 2026/27
const laes = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

test('kontakten: slået fra har klubben ingen dele, og delene huskes', () => {
    assert.deepEqual(klubstyring.aktiveDele({ klubstyring: 0, klubstyring_dele: 'medlemmer' }), []);
    assert.deepEqual(klubstyring.aktiveDele({ klubstyring: 1, klubstyring_dele: 'medlemmer' }), ['medlemmer']);
    assert.deepEqual(klubstyring.aktiveDele({ klubstyring: 1, klubstyring_dele: 'medlemmer,findes-ikke' }), ['medlemmer']);
    assert.deepEqual(klubstyring.aktiveDele(null), []);
    assert.deepEqual(klubstyring.normaliser({ aktiv: false, dele: ['medlemmer', 'x'] }), { aktiv: false, dele: ['medlemmer'] });
    assert.ok(klubstyring.normaliser({ aktiv: 'ja' }).error);
    assert.ok(klubstyring.normaliser({ aktiv: true, dele: 'medlemmer' }).error);
});

test('kontakten: ruten findes ikke for en klub uden delen — og aldrig uden for en klub', () => {
    const kald = (req) => {
        let svar = 'videre';
        klubstyring.kraevDel('medlemmer')(req, { status: (s) => ({ json: () => { svar = s; } }) }, () => {});
        return svar;
    };
    assert.equal(kald({ accessMode: 'club', klubstyring: ['medlemmer'] }), 'videre');
    assert.equal(kald({ accessMode: 'club', klubstyring: [] }), 404);
    assert.equal(kald({ accessMode: 'club' }), 404);
    assert.equal(kald({ accessMode: 'direct', klubstyring: ['medlemmer'] }), 404);
});

test('rettigheder: Medlemmer kan kun gives i en klub, der har delen', () => {
    assert.ok(!kb.siderFor([]).some(s => s.key === 'medlemmer'));
    assert.ok(kb.siderFor(['medlemmer']).some(s => s.key === 'medlemmer'));
    const uden = kb.siderFor([]).map(s => s.key);
    // Alle klubbens sider = fuld adgang (null), også når Medlemmer ikke er en af dem
    assert.equal(kb.normalizePagePermissions(uden, []).value, null);
    assert.deepEqual(JSON.parse(kb.normalizePagePermissions(uden, ['medlemmer']).value).sort(), [...uden].sort());
    assert.equal(kb.normalizePagePermissions([...uden, 'medlemmer'], ['medlemmer']).value, null);
});

test('datoer læses, som de står i danske lister', () => {
    for (const s of ['03-05-2015', '3/5/2015', '03.05.2015', '2015-05-03', '03-05-15']) assert.equal(m.tolkDato(s), '2015-05-03', s);
    assert.equal(m.tolkDato('01-02-85'), '1985-02-01');
    assert.equal(m.tolkDato(''), null);
    for (const s of ['31-02-2015', 'maj 2015', '2015', '05-13-2015']) assert.equal(m.tolkDato(s), undefined, s);
});

test('aldersgruppen følger sæsonen (1. juli) og fødselsåret', () => {
    assert.equal(m.saesonStart('2026-12-27'), 2026);
    assert.equal(m.saesonStart('2027-06-30'), 2026);
    assert.equal(m.saesonStart('2027-07-01'), 2027);
    // Sæsonen 2026/27: U11 er født 2016 eller senere, U9 2018 eller senere
    assert.equal(m.aldersgruppe('2016-01-01', IDAG), 'U11');
    assert.equal(m.aldersgruppe('2015-12-31', IDAG), 'U13');
    assert.equal(m.aldersgruppe('2018-06-01', IDAG), 'U9');
    assert.equal(m.aldersgruppe('2020-06-01', IDAG), 'U9');
    assert.equal(m.aldersgruppe('2008-01-01', IDAG), 'U19');
    assert.equal(m.aldersgruppe('2007-12-31', IDAG), 'Senior');
    assert.equal(m.aldersgruppe(null, IDAG), '');
    // Samme barn rykker op ved sæsonskiftet, ikke ved nytår
    assert.equal(m.aldersgruppe('2016-01-01', '2027-06-30'), 'U11');
    assert.equal(m.aldersgruppe('2016-01-01', '2027-07-01'), 'U13');
});

test('et medlem: kun fornavn kræves, og typen gættes fra alderen', () => {
    const barn = m.normaliserMedlem({ fornavn: ' Alma ', efternavn: 'Holm', foedselsdato: '03-05-2016', koen: 'Pige', mail: 'ALMA@Example.dk' }, IDAG).value;
    assert.deepEqual([barn.fornavn, barn.foedselsdato, barn.koen, barn.type, barn.mail, barn.indmeldt],
        ['Alma', '2016-05-03', 'k', 'ungdom', 'alma@example.dk', null]);
    assert.equal(m.normaliserMedlem({ fornavn: 'Henrik', type: 'Motionist' }, IDAG).value.type, 'motionist');
    assert.equal(m.normaliserMedlem({ fornavn: 'Sofie', foedselsdato: '1990-01-01' }, IDAG).value.type, 'senior');
    // Ét navnefelt: sidste ord er efternavnet
    const n = m.normaliserMedlem({ navn: 'Karl Emil Østergaard' }, IDAG).value;
    assert.deepEqual([n.fornavn, n.efternavn], ['Karl Emil', 'Østergaard']);
    for (const d of [{}, { fornavn: 'A', foedselsdato: 'i går' }, { fornavn: 'A', foedselsdato: '2030-01-01' },
        { fornavn: 'A', mail: 'ikke-en-mail' }, { fornavn: 'A', bp_spiller_id: '010203-04' }]) {
        assert.ok(m.normaliserMedlem(d, IDAG).error, JSON.stringify(d));
    }
});

test('spillernummeret (med fødselsdato) kan ikke gemmes som spiller-id', () => {
    // Jesper 2026-12-27: nummeret sammenlignes kun i øjeblikket og gemmes ikke
    assert.ok(m.normaliserMedlem({ fornavn: 'A', bp_spiller_id: '160503-01' }, IDAG).error);
    assert.equal(m.normaliserMedlem({ fornavn: 'A', bp_spiller_id: '123456' }, IDAG).value.bp_spiller_id, '123456');
});

test('import: kolonner genkendes, dubletter og fejl springes over, søskende samles', () => {
    const data = fil.laesTabel([
        'Fornavn;Efternavn;Fødselsdato;E-mail;Mobil;Forælder;Forælder mail;Skostørrelse',
        'Alma;Holm;03-05-2016;;;Mette Holm;mette@example.dk;34',
        'Viggo;Holm;11-09-2018;;;Mette Holm;mette@example.dk;30',
        'Sofie;Brandt;01-01-1990;sofie@example.dk;12 34 56 78;;;',
        'Sofie;Brandt;01-01-1990;sofie@example.dk;;;;',
        'Findes;Allerede;02-02-2012;;;;;',
        ';Uden Navn;;;;;;',
        '',
        'Karl;Dato;32-13-2010;;;;;',
        ''
    ].join('\r\n'));
    const t = m.tolkImport(data, IDAG, new Set(['findes allerede|2012-02-02']));
    assert.deepEqual(t.ukendte, ['Skostørrelse']);
    assert.deepEqual(t.klar.map(r => r.medlem.fornavn), ['Alma', 'Viggo', 'Sofie']);
    assert.equal(t.dubletter, 2);
    // Linjen i filen, som klubben ser den: den tomme linje 8 tæller med
    assert.deepEqual(t.fejl.map(f => f.linje), [7, 9]);
    assert.equal(t.klar[0].familie.noegle, t.klar[1].familie.noegle);
    assert.equal(t.klar[0].familie.navn, 'Familien Holm');
    assert.deepEqual(t.klar[0].kontakter, [{ navn: 'Mette Holm', mail: 'mette@example.dk', telefon: '' }]);
    assert.equal(t.klar[2].familie, null);
    assert.equal(t.klar[2].medlem.telefon, '12 34 56 78');
});

test('import: to familier med samme navn slås ikke sammen (fundet i prod 2026-12-27)', () => {
    const t = m.tolkImport(fil.laesTabel([
        'Fornavn;Efternavn;Familie;Forælder',
        'Hans;Jensen;Familien Jensen;Ole Jensen',
        'Inga;Jensen;Familien Jensen;Pia Jensen',
        'Ida;Jensen;Familien Jensen;Ole Jensen',
        'Alma;Holm;Familien Holm;Mette Holm',
        'Viggo;Holm;Familien Holm;',          // forælderen står kun ved det første barn
        'Otto;Jensen;Familien Jensen;'        // to familier Jensen i filen: kan ikke placeres, får sin egen
    ].join('\n')), IDAG);
    const n = t.klar.map(r => r.familie.noegle);
    assert.notEqual(n[0], n[1]);
    assert.equal(n[0], n[2]);
    assert.equal(n[3], n[4]);
    assert.ok(![n[0], n[1]].includes(n[5]));
});

test('import: en familie, der findes, genbruges kun, når en forælder passer', () => {
    const findes = [
        { id: 1, navn: 'Familien Jensen', kontakter: [{ navn: 'Ole Jensen', mail: 'ole@example.dk' }] },
        { id: 2, navn: 'Familien Jensen', kontakter: [{ navn: 'Pia Jensen', mail: '' }] },
        { id: 3, navn: 'Familien Holm', kontakter: [] }
    ];
    const f = (familie, foraelder, mail) => m.familieAf(familie, foraelder || mail ? [{ navn: foraelder || 'X', mail: mail || '' }] : [], 'Jensen');
    assert.equal(m.findFamilie(f('', 'Ole', 'ole@example.dk'), findes), 1, 'søskende i en senere fil: samme forældremail');
    assert.equal(m.findFamilie(f('Et andet navn', 'Ole J.', 'ole@example.dk'), findes), 1);
    assert.equal(m.findFamilie(f('Familien Jensen', 'Pia Jensen'), findes), 2, 'navn og forælder');
    assert.equal(m.findFamilie(f('Familien Jensen', 'Kaj Jensen'), findes), null);
    assert.equal(m.findFamilie(f('Familien Jensen'), findes), null, 'navnet alene er ikke nok');
    assert.equal(m.findFamilie(f('Familien Holm'), findes), null);
});

test('Gem som fil og ind igen: telefon med +45, udmeldte og spiller-id kommer rigtigt tilbage', () => {
    const ud = fil.skrivTabel([['Fornavn', 'Telefon', 'Udmeldt', 'Spiller-id', 'Note'], ['Anna', '+45 12 34 56 78', '01-10-2026', '123456', '=1+1']]);
    assert.match(ud, /;\+45 12 34 56 78;/, 'ingen apostrof foran et telefonnummer');
    assert.match(ud, /;'=1\+1\r\n$/, 'men stadig foran en formel');
    const t = m.tolkImport(fil.laesTabel(ud), IDAG);
    assert.deepEqual(t.ukendte, []);
    const a = t.klar[0].medlem;
    assert.deepEqual([a.telefon, a.udmeldt, a.bp_spiller_id, a.note], ['+45 12 34 56 78', '2026-10-01', '123456', '=1+1']);
    // En fil gemt før rettelsen har apostroffen foran nummeret
    assert.equal(m.tolkImport({ kolonner: ['Fornavn', 'Telefon'], raekker: [['Bo', "'+45 87 65 43 21"]] }, IDAG).klar[0].medlem.telefon, '+45 87 65 43 21');
    assert.ok(m.tolkImport({ kolonner: ['Fornavn', 'Udmeldt'], raekker: [['Bo', 'i fjor']] }, IDAG).fejl.length);
});

test('indmeldelsen læses, som systemer og regneark skriver den', () => {
    const l = (v) => { const d = m.tolkIndmeldt(v, IDAG); return d ? [d.dato, d.slags] : d; };
    for (const v of ['03-08-2015', '3/8/2015', '2015-08-03', '2015-08-03 00:00:00', '2015-08-03T10:30:00Z', '03-08-2015 10.30', '3. august 2015', '3. aug. 2015', '42219']) {
        assert.deepEqual(l(v), ['2015-08-03', 'dato'], v);
    }
    assert.deepEqual(l('2015'), ['2015-01-01', 'aar']);
    assert.deepEqual(l('08-2015'), ['2015-08-01', 'maaned']);
    assert.deepEqual(l('August 2015'), ['2015-08-01', 'maaned']);
    assert.deepEqual(l('12'), ['2014-12-27', 'antal']);
    assert.deepEqual(l('12 år'), ['2014-12-27', 'antal']);
    for (const v of ['', null, '0', '00-00-0000', '0000-00-00 00:00:00', '-']) assert.equal(l(v), null, String(v));
    for (const v of ['i fjor', '32-01-2015', '1900', '01-01-2040', '3. hest 2015']) assert.equal(l(v), undefined, v);
    assert.equal(m.tolkDato('2015-08-03 00:00:00'), '2015-08-03');
});

test('import: kolonnen med indmeldelsen findes, gættes eller vælges, og ingen får dagen i dag', () => {
    for (const k of ['Indmeldt', 'Indmeldelsesdato', 'Indmeldt dato', 'Dato for indmeldelse', 'Indmeldingsdato', 'Medlem siden', 'Medlem fra', 'Indmeldelsesår', 'Antal år som medlem', 'Anciennitet']) {
        assert.deepEqual([m.genkendKolonner(['Navn', k]).felter[1], m.genkendKolonner(['Navn', k]).gaet], ['indmeldt', false], k);
    }
    assert.equal(m.genkendKolonner(['Udmeldelsesdato']).felter[0], 'udmeldt');
    // "Oprettet" bruges kun, når der ikke er noget bedre
    assert.deepEqual(m.genkendKolonner(['Navn', 'Oprettet', 'Indmeldelsesdato']), { felter: ['navn', null, 'indmeldt'], ukendte: ['Oprettet'], gaet: false });
    assert.deepEqual(m.genkendKolonner(['Navn', 'Oprettet']), { felter: ['navn', 'indmeldt'], ukendte: [], gaet: true });

    const data = { kolonner: ['Navn', 'Født', 'Kom til', 'Sko'], raekker: [
        ['Anna Berg', '01-01-1980', '01-08-2015', '38'], ['Bo Dahl', '01-01-2016', '2014', '30'], ['Eva Friis', '', '', ''], ['Ib Gram', '', 'husker ikke', '43'], ['Kaj Lund', '', '2019', '']] };
    let t = m.tolkImport(data, IDAG);
    assert.deepEqual([t.indmeldt.nr, t.indmeldt.med, t.indmeldt.uden.length, t.indmeldt.valg], [-1, 0, 5, [{ nr: 2, navn: 'Kom til' }]]);
    assert.ok(t.klar.every(r => r.medlem.indmeldt === null));
    t = m.tolkImport({ ...data, indmeldtNr: 2 }, IDAG);
    assert.equal(t.fejl.length, 0, 'en dato, der ikke kan læses, koster ikke medlemmet');
    assert.deepEqual(t.klar.map(r => r.medlem.indmeldt), ['2015-08-01', null, null, null, '2019-01-01']);
    assert.deepEqual([t.indmeldt.med, t.indmeldt.fra, t.indmeldt.til, t.indmeldt.aar], [2, '2015-08-01', '2019-01-01', 1]);
    assert.deepEqual(t.indmeldt.uden.map(u => [u.linje, u.tekst]), [[3, '"2014" passer ikke som dato'], [4, ''], [5, '"husker ikke" passer ikke som dato']]);
    assert.deepEqual(t.ukendte, ['Sko']);
    // Klubben kan også vælge ingen; en kolonne, der bruges til andet, kan ikke vælges
    assert.equal(m.genkendKolonner(['Navn', 'Oprettet'], -1).felter[1], null);
    assert.deepEqual(m.genkendKolonner(['Navn', 'Oprettet'], 0).felter, ['navn', null]);
    // Dem, der er medlemmer i forvejen, giver kun en dato videre
    t = m.tolkImport({ ...data, indmeldtNr: 2 }, IDAG, new Set(['anna berg|1980-01-01', 'eva friis|']));
    assert.deepEqual([t.dubletter, t.datoer], [2, [{ noegle: 'anna berg|1980-01-01', indmeldt: '2015-08-01' }]]);
});

test('import: uden navnekolonne eller med for mange rækker afvises hele filen', () => {
    assert.ok(m.tolkImport({ kolonner: ['Mail'], raekker: [['a@b.dk']] }, IDAG).error);
    assert.ok(m.tolkImport({ kolonner: ['Navn'], raekker: Array(m.MAKS_IMPORT + 1).fill(['A B']) }, IDAG).error);
    assert.equal(m.tolkImport({ kolonner: ['Navn'], raekker: [['Anna Berg']] }, IDAG).klar[0].medlem.efternavn, 'Berg');
});

test('filen: tab fra Excel, komma, anførselstegn — og ud igen som en fil, Excel åbner', () => {
    assert.deepEqual(fil.laesTabel('Navn\tMail\nAnna Berg\ta@b.dk\n'), { kolonner: ['Navn', 'Mail'], raekker: [['Anna Berg', 'a@b.dk']] });
    assert.deepEqual(fil.laesTabel('Navn,Adresse\n"Berg, Anna","Vej 1\n2. tv"').raekker, [['Berg, Anna', 'Vej 1\n2. tv']]);
    assert.deepEqual(fil.laesTabel('\uFEFFNavn;Note\nA;"sagde ""hej"""').raekker, [['A', 'sagde "hej"']]);
    assert.equal(fil.laesBytes(new Uint8Array([0x53, 0xF8, 0x72, 0x65, 0x6E]).buffer), 'Søren');   // Windows-1252
    assert.equal(fil.laesBytes(new TextEncoder().encode('Søren').buffer), 'Søren');
    const ud = fil.skrivTabel([['Navn', 'Note'], ['Anna; Berg', '=SUM(A1)']]);
    assert.equal(ud, '\uFEFFNavn;Note\r\n"Anna; Berg";\'=SUM(A1)\r\n');
    assert.deepEqual(fil.laesTabel(ud).raekker, [['Anna; Berg', "'=SUM(A1)"]]);
});

test('medlemstabellerne er ikke med i klubbens backup-fil, og ruten er låst', () => {
    // Filen downloades og mailes — her står oplysninger om børn (migration 078)
    for (const t of ['medlemmer', 'medlem_familier', 'medlem_kontakter']) {
        assert.ok(!BACKUP_TABLES.includes(t), t);
        assert.match(laes('migrations/078_medlemmer.sql'), new RegExp(`CREATE TABLE IF NOT EXISTS ${t} `));
    }
    assert.doesNotMatch(laes('migrations/078_medlemmer.sql'), /\bcpr[a-z_]* (VARCHAR|CHAR|INT)/i, 'ingen CPR-numre');
    assert.match(laes('routes/medlemmer.js'), /router\.use\(medlemLimiter, clubAdminAuth, kraevDel\('medlemmer'\), requirePage\('medlemmer'\)\)/);
});
