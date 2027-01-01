// Klubstyring, etape 3: træningshold, ferier og fremmøde (config/traening.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const t = require('../../config/traening');
const klubstyring = require('../../config/klubstyring');
const kb = require('../../config/klubBrugere');
const { BACKUP_TABLES } = require('../../config/klubBackup');

const IDAG = '2026-12-27';   // en søndag
const laes = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
const hold = (ekstra = {}) => t.normaliserHold({ navn: 'U11 øvede', saeson_start: '2026-08-17', saeson_slut: '2027-06-30',
    tider: [{ ugedag: 3, fra: '17', til: '18.30', baner: '1–4' }, { ugedag: 1, fra: '17:00', til: '1830', baner: '1–4' }], ...ekstra }, IDAG);

test('Træningshold slås til sammen med Medlemmer, som det bygger på', () => {
    assert.deepEqual(klubstyring.normaliser({ aktiv: true, dele: ['traening'] }).dele, ['medlemmer', 'traening']);
    assert.deepEqual(klubstyring.normaliser({ aktiv: true, dele: ['medlemmer'] }).dele, ['medlemmer']);
    assert.deepEqual(kb.siderFor(['medlemmer', 'traening']).filter(s => s.klubstyring).map(s => s.key), ['medlemmer', 'traeningshold', 'fremmoede']);
    assert.ok(!kb.siderFor(['medlemmer']).some(s => s.key === 'fremmoede'));
});

test('klokkeslæt læses, som de bliver skrevet', () => {
    for (const [ind, ud] of [['16', '16:00'], ['16.30', '16:30'], ['16:30', '16:30'], ['1630', '16:30'], ['7.05', '07:05']]) assert.equal(t.tolkTid(ind), ud, ind);
    for (const ind of ['', '24', '16.60', 'kl. 16', '16-17']) assert.equal(t.tolkTid(ind), null, ind);
});

test('et hold: navn kræves, tider sorteres, og fejl siges på dansk', () => {
    const v = hold({ pladser: '16', traener: ' Ida  Friis ' }).value;
    assert.deepEqual(v.hold, { navn: 'U11 øvede', gruppe: 'ungdom', saeson_start: '2026-08-17', saeson_slut: '2027-06-30', pladser: 16, traener: 'Ida Friis', note: '', tilmelding: false, tilmelding_form: 'lukket', alder_fra: null, alder_til: null });
    // Tre slags tilmelding; det gamle flueben følger med, og aldersgruppen gælder kun ungdom
    assert.deepEqual([hold({ tilmelding_form: 'aftale', alder_fra: '11', alder_til: '13' }).value.hold].map(h => [h.tilmelding, h.tilmelding_form, h.alder_fra, h.alder_til])[0], [false, 'aftale', 11, 13]);
    assert.equal(hold({ tilmelding: true }).value.hold.tilmelding_form, 'aaben');
    assert.equal(hold({ gruppe: 'senior', alder_fra: '11' }).value.hold.alder_fra, null);
    assert.ok(hold({ alder_fra: '13', alder_til: '11' }).error);
    assert.deepEqual(v.tider.map(x => x.ugedag), [1, 3]);
    assert.equal(t.tiderTekst(v.tider), 'Mandag og onsdag 17.00–18.30 · bane 1–4');
    assert.equal(hold({ pladser: '' }).value.hold.pladser, null, 'tomt = ingen grænse');
    // Uden datoer: resten af sæsonen
    assert.deepEqual(t.normaliserHold({ navn: 'A' }, IDAG).value.hold.saeson_slut, '2027-06-30');
    assert.equal(t.normaliserHold({ navn: 'A' }, '2027-08-01').value.hold.saeson_slut, '2028-06-30');
    for (const d of [{ navn: '' }, { pladser: '0' }, { pladser: 'mange' }, { saeson_slut: '2026-01-01' }, { saeson_start: 'snart' },
        { tider: [{ ugedag: 1, fra: '18', til: '17' }] }, { tider: [{ ugedag: 8, fra: '17', til: '18' }] }, { tider: [{ ugedag: 1, fra: 'kl 5', til: '18' }] }]) {
        assert.ok(hold(d).error, JSON.stringify(d));
    }
    // Tomme rækker fra formularen er ikke en fejl
    assert.deepEqual(hold({ tider: [{ ugedag: 1, fra: '', til: '', baner: '' }] }).value.tider, []);
});

test('tider på forskellige klokkeslæt står hver for sig', () => {
    assert.equal(t.tiderTekst([{ ugedag: 2, fra: '16:30', til: '18:00', baner: '' }, { ugedag: 6, fra: '09:00', til: '10:30', baner: 'Hal 2' }]),
        'Tirsdag 16.30–18.00 · Lørdag 09.00–10.30 · Hal 2');
    assert.equal(t.tiderTekst([]), '');
});

test('træningsdage: de faste ugedage i sæsonen, uden ferier', () => {
    const { hold: h, tider } = hold().value;
    const jul = [{ fra: '2026-12-21', til: '2027-01-03', navn: 'Juleferie' }];
    assert.deepEqual(t.traeningsdage(h, tider, jul, '2026-12-14', '2027-01-06'), ['2026-12-14', '2026-12-16', '2027-01-04', '2027-01-06']);
    assert.deepEqual(t.traeningsdage(h, tider, [], '2026-08-01', '2026-08-20'), ['2026-08-17', '2026-08-19'], 'ikke før sæsonen');
    assert.deepEqual(t.traeningsdage(h, tider, [], '2027-06-28', '2027-07-10'), ['2027-06-28', '2027-06-30'], 'ikke efter');
    // Sommertid flytter ikke en dag (28. marts 2027)
    assert.deepEqual(t.traeningsdage(h, tider, [], '2027-03-26', '2027-03-31'), ['2027-03-29', '2027-03-31']);
    assert.equal(t.ugedagAf('2026-12-27'), 7);
    assert.equal(t.ugedagAf('2026-12-28'), 1);
});

test('fremmøde: i dag, hvis der er træning — ellers den seneste træningsdag', () => {
    const { hold: h, tider } = hold().value;
    assert.equal(t.fremmoedeDage(h, tider, [], '2026-12-28').valgt, '2026-12-28');   // mandag
    const s = t.fremmoedeDage(h, tider, [], IDAG);                                  // søndag
    assert.equal(s.valgt, '2026-12-23');
    assert.equal(s.dage.length, 9, 'de otte seneste og den næste');
    assert.equal(s.dage[s.dage.length - 1], '2026-12-28');
    // Før sæsonen: den første træningsdag. Uden tider: ingen
    assert.equal(t.fremmoedeDage(h, tider, [], '2026-08-10').valgt, '2026-08-17');
    assert.deepEqual(t.fremmoedeDage(h, [], [], IDAG), { dage: [], valgt: null });
});

test('ferier: én dag uden slutdato, sorteret, og fejl afvises', () => {
    assert.deepEqual(t.normaliserFridage([{ fra: '15-02-2027', til: '21-02-2027', navn: 'Vinterferie' }, { fra: '2026-12-31', til: '', navn: '' }, { fra: '', til: '', navn: '' }]).value,
        [{ fra: '2026-12-31', til: '2026-12-31', navn: '' }, { fra: '2027-02-15', til: '2027-02-21', navn: 'Vinterferie' }]);
    assert.ok(t.normaliserFridage([{ fra: '2027-02-21', til: '2027-02-15' }]).error);
    assert.ok(t.normaliserFridage([{ navn: 'Uden dato' }]).error);
});

test('fuldt hold: den næste kommer på venteliste', () => {
    assert.equal(t.nyStatus(16, 15), 'plads');
    assert.equal(t.nyStatus(16, 16), 'venteliste');
    assert.equal(t.nyStatus(null, 300), 'plads');
});

test('tabellerne er ikke med i klubbens backup-fil, og ruterne er låst', () => {
    const sql = laes('migrations/079_traeningshold.sql');
    for (const tabel of ['traeningshold', 'traeningshold_tider', 'traeningshold_medlemmer', 'traening_fridage', 'traening_fremmoede']) {
        assert.ok(!BACKUP_TABLES.includes(tabel), tabel);
        assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tabel} `));
    }
    const rute = laes('routes/traening.js');
    assert.match(rute, /router\.use\(traeningLimiter, clubAdminAuth, kraevDel\('traening'\)\)/);
    // Hver rute kræver en af de to sider: styr (Træningshold) eller se (også træneren)
    const ruter = rute.match(/^router\.(get|post|put|delete)\(.*$/gm);
    assert.ok(ruter.length >= 10);
    for (const r of ruter) assert.match(r, /', (styr|se), async/, r);
    // Træneren kan føre fremmøde og se holdene, men ikke rette dem
    for (const r of ruter.filter(x => /, se,/.test(x))) assert.match(r, /router\.get\('\/'|fremmoede/, r);
});

test('trænere på holdet: kun hele, positive id-numre, hver én gang', () => {
    const v = t.normaliserHold({ navn: 'U11', traenere: [3, '4', 3, 0, -1, 'x', 2.5] }, '2026-12-27');
    assert.deepEqual(v.value.traenere, [3, 4]);
    assert.deepEqual(t.normaliserHold({ navn: 'U11' }, '2026-12-27').value.traenere, []);
});

test('næste sæson: forslag til datoer og tjek af dem', () => {
    const t = require('../../config/traening');
    assert.deepEqual(t.naesteSaeson('2027-01-01'), { start: '2027-08-01', slut: '2028-06-30' });
    assert.deepEqual(t.naesteSaeson('2027-07-15'), { start: '2028-08-01', slut: '2029-06-30' });
    assert.deepEqual(t.normaliserNaeste({}, '2027-04-10').value, { start: '2027-08-01', slut: '2028-06-30' });
    assert.deepEqual(t.normaliserNaeste({ start: '2027-08-16', slut: '2028-06-15' }, '2027-04-10').value, { start: '2027-08-16', slut: '2028-06-15' });
    assert.match(t.normaliserNaeste({ start: '2027-08-16', slut: '2027-06-15' }, '2027-04-10').error, /slutter, før/);
    assert.match(t.normaliserNaeste({ start: '2027-04-10', slut: '2028-06-15' }, '2027-04-10').error, /efter i dag/);
    assert.match(t.normaliserNaeste({ start: 'i morgen' }, '2027-04-10').error, /kan ikke læses/);
});
