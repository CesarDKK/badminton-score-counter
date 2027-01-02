// Fordeling af spillere til næste sæson (config/fordeling.js): reglerne uden database.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'opdigtet-til-testen';
const f = require('../../config/fordeling');

// Næste sæson begynder 1. august 2027: født 2016 er U13, født 2018 er U11
const N = { saeson_start: '2027-08-01' };
const u11 = { id: 1, gruppe: 'ungdom' }, u13 = { id: 2, gruppe: 'ungdom' }, motion = { id: 3, gruppe: 'motionist' }, slut = { id: 4, gruppe: 'ungdom' };
const naeste = [
    { id: 11, kopi_af: 1, gruppe: 'ungdom', alder_fra: 11, alder_til: 11, pladser: 2, ...N },
    { id: 12, kopi_af: 2, gruppe: 'ungdom', alder_fra: 13, alder_til: 13, pladser: null, ...N },
    { id: 13, kopi_af: 3, gruppe: 'motionist', alder_fra: null, alder_til: null, pladser: 20, ...N }
];

test('samme hold foreslås, når spilleren ikke er blevet for gammel', () => {
    assert.deepEqual(f.forslag({ foedselsdato: '2018-03-01' }, u11, naeste), { hold_id: 11, grund: 'samme' });
    // Holdet har ingen aldersgruppe, eller fødselsdatoen mangler: samme hold
    assert.deepEqual(f.forslag({ foedselsdato: '1980-01-01' }, motion, naeste), { hold_id: 13, grund: 'samme' });
    assert.deepEqual(f.forslag({ foedselsdato: null }, u11, naeste), { hold_id: 11, grund: 'samme' });
    // For ung til holdet er klubbens eget valg og ændres ikke af forslaget
    assert.deepEqual(f.forslag({ foedselsdato: '2018-03-01' }, u13, naeste), { hold_id: 12, grund: 'samme' });
});

test('ingen foreslås til et hold, de er for gamle til i den nye sæson', () => {
    // U11 i dag, U13 efter sommerferien: rykker til det ene hold, alderen passer til
    assert.deepEqual(f.forslag({ foedselsdato: '2016-03-01' }, u11, naeste), { hold_id: 12, grund: 'rykker' });
    // For gammel til U13, og intet hold passer: klubben placerer i hånden
    assert.deepEqual(f.forslag({ foedselsdato: '2014-03-01' }, u13, naeste), { hold_id: null, grund: 'ingen' });
    // To U13-hold passer: klubben vælger
    const to = [...naeste, { id: 14, kopi_af: null, gruppe: 'ungdom', alder_fra: 13, alder_til: 15, ...N }];
    assert.deepEqual(f.forslag({ foedselsdato: '2016-03-01' }, u11, to), { hold_id: null, grund: 'flere' });
    // Et motionisthold foreslås aldrig til en ungdomsspiller
    assert.deepEqual(f.forslag({ foedselsdato: '2014-03-01' }, u13, [...naeste, { id: 15, kopi_af: null, gruppe: 'senior', alder_fra: 15, alder_til: 15, ...N }]).hold_id, null);
});

test('et hold, der ikke fortsætter: alderen afgør, ellers i hånden', () => {
    assert.deepEqual(f.forslag({ foedselsdato: '2018-03-01' }, slut, naeste), { hold_id: 11, grund: 'rykker' });
    assert.deepEqual(f.forslag({ foedselsdato: null }, slut, naeste), { hold_id: null, grund: 'nyt' });
    assert.deepEqual(f.forslag({ foedselsdato: '1980-01-01' }, { id: 9, gruppe: 'senior' }, naeste), { hold_id: null, grund: 'nyt' });
    for (const g of ['samme', 'rykker', 'flere', 'ingen', 'nyt']) assert.ok(f.GRUND_TEKST[g]);
});

test('tallene pr. hold: hvem bliver, hvem kommer til, og er der plads', () => {
    const t = f.tal([{ fra_hold_id: 1, hold_id: 11 }, { fra_hold_id: 1, hold_id: 11 }, { fra_hold_id: 4, hold_id: 11 }, { fra_hold_id: 1, hold_id: 12 }, { fra_hold_id: 1, hold_id: 99 }], naeste);
    assert.deepEqual(t.get(11), { bliver: 2, nye: 1, planlagt: 3, over: true });
    assert.deepEqual(t.get(12), { bliver: 0, nye: 1, planlagt: 1, over: false }, 'ingen grænse er aldrig for mange');
    assert.deepEqual(t.get(13), { bliver: 0, nye: 0, planlagt: 0, over: false });
    assert.equal(t.has(99), false);
});

test('familien får én mail med alle sine spillere', () => {
    const t = (hold_navn, pris) => ({ hold_navn, tid_tekst: 'Mandag 17.00–18.00', pris, frist: '2027-05-31' });
    const m = f.familieMail({ klub: 'Testklubben', frist: '2027-05-31', minside: 'https://x.badmintonapp.dk/minside.html',
        tilbudListe: [{ spiller: 'Alma Holm', t: t('U11', 900), link: 'https://x/plads.html?t=1.a' }, { spiller: 'Bo Holm', t: t('U13', 0), link: 'https://x/plads.html?t=2.b' }, { spiller: 'Mette Holm', t: t('Motion', 500), link: 'https://x/plads.html?t=3.c' }] });
    assert.equal(m.emne, 'Testklubben: Plads til næste sæson til Alma, Bo og Mette');
    for (const s of ['Alma Holm: U11', 'Bo Holm: U13', 'Mette Holm: Motion', 'plads.html?t=1.a', 'plads.html?t=2.b', 'plads.html?t=3.c', 'Pris: 900 kr', 'Svar senest: 31. maj 2027', 'minside.html', 'I skal selv sige ja']) assert.ok(m.tekst.includes(s), s);
    assert.equal(m.tekst.match(/Pris:/g).length, 2, 'et hold uden pris får ingen prislinje');
    const en = f.familieMail({ klub: 'Testklubben', frist: '2027-05-31', minside: '', tilbudListe: [{ spiller: 'Dan Dam', t: t('Motion', 0), link: 'l' }] });
    assert.equal(en.emne, 'Testklubben: Plads til næste sæson til Dan');
    assert.ok(!en.tekst.includes('Min side') && en.tekst.includes('Her er pladsen'));
});

test('dato for åbning: tidligst i morgen, og tilmeldingen pr. hold', () => {
    const IDAG = '2027-05-10';
    assert.deepEqual(f.normaliserAabning({ dato: '' }, IDAG).value.dato, null);
    assert.deepEqual(f.normaliserAabning({}, IDAG).value.dato, null);
    for (const dato of [IDAG, '2027-05-09', '2027-02-30x', 'i morgen', 20270601, '2029-01-01']) assert.ok(f.normaliserAabning({ dato }, IDAG).error, String(dato));
    const a = f.normaliserAabning({ dato: '2027-06-01', hold: [{ id: 11, form: 'aaben' }, { id: '12', form: 'aftale' }, { id: 13, form: 'hvad' }, null, { id: 'x', form: 'aaben' }] }, IDAG).value;
    assert.equal(a.dato, '2027-06-01');
    assert.deepEqual([...a.form], [[11, 'aaben'], [12, 'aftale']]);
    assert.deepEqual(f.UAFKLARET, ['udloebet', 'nej', 'andet', 'trukket']);
});

test('udmeldelse ved sæsonens slut: sidste dag på de hold, der kører', () => {
    const u = require('../../config/udmeldelse');
    const IDAG = '2027-05-10';
    assert.equal(u.sidsteDag([{ start: '2026-08-01', slut: '2027-06-30' }], IDAG), '2027-06-30');
    assert.equal(u.sidsteDag([{ start: '2026-08-01', slut: '2027-06-30' }, { start: '2026-08-01', slut: '2027-05-31' }], IDAG), '2027-06-30', 'det sidste af holdene');
    assert.equal(u.sidsteDag([], IDAG), null, 'står ikke på et hold: klubben melder selv ud');
    assert.equal(u.sidsteDag([{ start: '2026-08-01', slut: '2027-06-30' }, { start: '2027-08-01', slut: '2028-06-30' }], IDAG), null, 'har en plads i næste sæson: meldes ikke ud');
    assert.equal(u.sidsteDag([{ start: '2027-08-01', slut: '2028-06-30' }], IDAG), null);
    assert.deepEqual(u.GRUNDE, ['stop', 'uafklaret']);
});

test('hvem ændrede sidst: den seneste med navn og tid, og tidspunktet vises i dansk tid', () => {
    assert.deepEqual(f.sidst([{ af: 'anna', tid: '2027-01-02T10:00:00Z' }, { af: 'bo', tid: '2027-01-02T12:30:00Z' }, { af: '', tid: '2027-01-03T08:00:00Z' }, { af: 'natjob', tid: null }]),
        { af: 'bo', tid: '2027-01-02T12:30:00Z' });
    assert.equal(f.sidst([]), null);
    assert.equal(f.sidst([{ af: '', tid: null }]), null, 'hold, ingen har rettet siden migrationen');
    // Siden viser tidspunktet med AdminUI.naar
    const vindue = { addEventListener() {}, removeEventListener() {} };
    const kode = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../frontend/js/admin-ui.js'), 'utf8');
    new Function('window', 'document', kode)(vindue, { addEventListener() {}, querySelectorAll: () => [] });
    const { naar } = vindue.AdminUI;
    assert.equal(naar('2026-07-02T22:30:00Z'), '3. jul. 2026 kl. 00.30', 'sommertid, og dagen er skiftet i Danmark');
    assert.equal(naar('2026-12-24T17:05:00Z', { kort: true }), '24. dec. 2026');
    assert.equal(naar(`${new Date().getUTCFullYear()}-06-15T10:00:00Z`), '15. jun. kl. 12.00', 'året udelades i år');
    assert.equal(naar(null), '');
});

test('klar til sæsonstart: kun det, der mangler, og det haster, når sæsonen er tæt på', () => {
    const s = require('../../config/saesonstart');
    assert.equal(s.klar({ idag: '2027-05-10', start: '', hold: [], spillere: [] }), null, 'ingen hold i næste sæson');
    const hold = [{ navn: 'U11', kladde: true, tider: 0 }, { navn: 'U13', kladde: false, tider: 2, aabnet: false, aabner: null }, { navn: 'Motion', kladde: false, tider: 1, aabnet: true }];
    const spillere = [
        { medlem_id: 1, placeret: false, status: '' },
        { medlem_id: 2, placeret: true, hold_id: 5, status: '' },
        { medlem_id: 3, placeret: true, hold_id: 5, status: 'aabent' },
        { medlem_id: 4, placeret: true, hold_id: 5, status: 'andet', uafklaret: true },
        { medlem_id: 5, placeret: true, hold_id: 5, status: 'udloebet', uafklaret: true },
        { medlem_id: 6, placeret: true, hold_id: 5, status: 'nej', uafklaret: true, udmeldes: '2027-06-30' },
        { medlem_id: 7, placeret: true, hold_id: 5, status: 'ja' },
        { medlem_id: 8, placeret: true, hold_id: null, status: '' }
    ];
    const k = s.klar({ idag: '2027-05-10', start: '2027-08-01', hold, spillere, betales: { saeson: '2027/28', dato: null } });
    assert.deepEqual([k.start, k.dage], ['2027-08-01', 83]);
    assert.deepEqual(k.punkter.map(p => [p.id, p.antal, p.haster, p.hvor]), [
        ['kladde', 1, false, 'tavle'], ['udentid', 1, false, 'tavle'], ['ikkeplaceret', 1, false, 'fordeling'], ['udentilbud', 2, false, 'fordeling'],
        ['udensvar', 1, false, 'fordeling'], ['andet', 1, false, 'fordeling'], ['uafklaret', 1, false, 'fordeling'], ['aabning', 1, false, 'fordeling'], ['betaling', 1, false, 'betaling']]);
    assert.match(k.punkter[1].tekst, /U11/);
    // Tæt på sæsonstart haster kladden, de uafklarede og åbningen
    const taet = s.klar({ idag: '2027-07-10', start: '2027-08-01', hold, spillere, betales: null });
    assert.deepEqual(taet.punkter.filter(p => p.haster).map(p => p.id), ['kladde', 'andet', 'uafklaret', 'aabning']);
    assert.ok(!taet.punkter.some(p => p.id === 'betaling'), 'klubben bruger ikke Betaling');
    // Alt er ordnet
    const fin = s.klar({ idag: '2027-07-10', start: '2027-08-01', hold: [{ navn: 'U13', kladde: false, tider: 2, aabnet: false, aabner: '2027-07-20' }],
        spillere: [{ medlem_id: 7, placeret: true, hold_id: 5, status: 'plads' }, { medlem_id: 8, placeret: true, hold_id: null, status: '' }], betales: { saeson: '2027/28', dato: '2027-09-01' } });
    assert.deepEqual(fin.punkter, []);
    assert.equal(s.klar({ idag: '2027-08-03', start: '2027-08-01', hold, spillere }).dage, -2, 'sæsonen er begyndt');
});

test('træninger om ugen: holdenes tider lagt sammen, og to hold samtidig findes', () => {
    const tider = new Map([
        [1, [{ ugedag: 1, fra: '17:00', til: '18:00' }, { ugedag: 3, fra: '17:00', til: '18:00' }]],
        [2, [{ ugedag: 1, fra: '18:00', til: '19:30' }]],
        [3, [{ ugedag: 3, fra: '17:30', til: '19:00' }]],
        [4, []]
    ]);
    assert.equal(f.traeninger([1], tider), 2);
    assert.equal(f.traeninger([1, 2, 2], tider), 3, 'et hold tælles én gang');
    assert.equal(f.traeninger([4, 9], tider), 0, 'et hold uden tider giver ingen træning');
    assert.equal(f.samtidig(tider.get(1), tider.get(2)), false, 'lige efter hinanden er ikke samtidig');
    assert.equal(f.samtidig(tider.get(1), tider.get(3)), true);
    assert.equal(f.samtidig(tider.get(2), tider.get(3)), false, 'ikke samme dag');
    assert.equal(f.samtidig(tider.get(4), tider.get(1)), false);
});
