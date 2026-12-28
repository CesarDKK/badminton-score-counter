/** Arrangementer: tolkning, alder, frist og betaling uden database (config/arrangementer.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../../config/arrangementer');
const b = require('../../config/betaling');
const { normaliser } = require('../../config/klubstyring');

const lejr = { navn: ' Sommerlejr ', start: '2027-08-02', slut: '2027-08-06', start_kl: '9.00', frist: '2027-06-15', pladser: '30', alder_min: 8, alder_max: '14', aaben: true };

test('et arrangement tolkes, og tomme felter får en rimelig værdi', () => {
    const v = a.normaliser(lejr).value;
    assert.deepEqual([v.navn, v.start_kl, v.slut_kl, v.pladser, v.alder_min, v.alder_max, v.raekker, v.aaben], ['Sommerlejr', '09:00', null, 30, 8, 14, [], true]);
    const kort = a.normaliser({ navn: 'Juleafslutning', start: '2026-12-18' }).value;
    assert.deepEqual([kort.slut, kort.frist, kort.pladser, kort.aaben], ['2026-12-18', '2026-12-18', null, false]);
});

test('fejl, klubben kan rette', () => {
    const f = (x) => a.normaliser({ ...lejr, ...x }).error;
    assert.match(f({ navn: '' }), /navn/);
    assert.match(f({ start: '' }), /begynder/);
    assert.match(f({ slut: '2027-08-01' }), /slutter/);
    assert.match(f({ slut: '', start_kl: '18', slut_kl: '17' }), /slutter/);
    assert.match(f({ frist: '2027-08-03' }), /Fristen/);
    assert.match(f({ pladser: '0' }), /Pladser/);
    assert.match(f({ alder_max: 5 }), /alder/);
    assert.match(f({ raekker: 'Single' }), /mindst to/);
});

test('rækker: én pr. linje, ens kun én gang', () => {
    const v = a.normaliser({ ...lejr, raekker: 'Herresingle\n\n herresingle \nDamesingle', flere_raekker: true }).value;
    assert.deepEqual([v.raekker, v.flere_raekker], [['Herresingle', 'Damesingle'], true]);
    assert.equal(a.normaliser({ ...lejr, flere_raekker: true }).value.flere_raekker, false);
    const en = { raekker: ['A', 'B'], flere_raekker: false, spoergsmaal: '' };
    assert.deepEqual(a.normaliserValg(en, { raekker: ['B'], svar: 'x' }, true).value, { raekker: ['B'], svar: '' });
    assert.ok(a.normaliserValg(en, { raekker: ['A', 'B'] }, true).error && a.normaliserValg(en, {}, true).error && a.normaliserValg(en, { raekker: ['C'] }, false).error);
    assert.ok(a.normaliserValg(en, {}, false).value, 'klubben må lade valget stå åbent');
});

test('alderen er den dag, arrangementet begynder', () => {
    const v = a.normaliser(lejr).value;
    assert.equal(a.passerAlder(v, '2019-08-02'), 'ja', 'fylder 8 på dagen');
    assert.equal(a.passerAlder(v, '2019-08-03'), 'nej');
    assert.equal(a.passerAlder(v, '2012-08-03'), 'ja', 'stadig 14');
    assert.equal(a.passerAlder(v, '2012-08-02'), 'nej');
    assert.equal(a.passerAlder(v, null), 'ukendt');
    assert.equal(a.passerAlder({ alder_min: null, alder_max: null }, null), 'ja');
    assert.deepEqual([a.alderTekst(v), a.alderTekst({ alder_min: 18, alder_max: null }), a.alderTekst({ alder_min: null, alder_max: null })], ['8–14 år', 'Fra 18 år', '']);
});

test('tilmelding til og med fristen, og aldrig til et aflyst eller skjult arrangement', () => {
    const v = { aaben: true, aflyst: false, frist: '2027-06-15' };
    assert.deepEqual([a.aabenForTilmelding(v, '2027-06-15'), a.aabenForTilmelding(v, '2027-06-16'), a.aabenForTilmelding({ ...v, aflyst: true }, '2027-01-01'), a.aabenForTilmelding({ ...v, aaben: false }, '2027-01-01')],
        [true, false, false, false]);
});

test('et arrangement giver ikke rabat på holdene, og for meget betalt går ikke på tværs', () => {
    const k = (id, fuld_pris, rabat, betalt, arrangement_id = 0) => ({ id, fuld_pris, rabat, betalt, tilbagebetalt: 0, arrangement_id, medlem_id: 1, saeson: '2026/27' });
    const r = b.beregnAlle([k(1, 800, true, 0), k(2, 500, false, 0, 7), k(3, 0, false, 300, 8)]);
    assert.deepEqual([1, 2, 3].map(id => [r.get(id).pris, r.get(id).rest]), [[800, 800], [500, 500], [0, 0]]);
    assert.equal(b.tilbage(k(3, 0, false, 300, 8), 0), 300);
    assert.equal(b.tilbage({ ...k(3, 0, false, 300, 8), tilbagebetalt: 300 }, 0), 0);
    assert.equal(b.tilbage(k(1, 0, false, 300), 0), 0, 'aldrig på kontingent');
});

test('delen slår Min side og Medlemmer til med sig', () => {
    assert.deepEqual(normaliser({ aktiv: true, dele: ['arrangementer'] }).dele, ['medlemmer', 'minside', 'arrangementer']);
});

test('arrangementets eget link ligger på klubbens adresse', () => {
    assert.match(require('../../config/arrangementer').link({ clubSubdomain: 'testklub' }, 12), /^https:\/\/testklub\.[a-z.]+\/arrangement\/12$/);
});
