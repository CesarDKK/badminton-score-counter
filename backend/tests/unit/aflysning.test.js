// Aflysning af én træning (config/aflysning.js) og mærket på ugeplanen
const { test } = require('node:test');
const assert = require('node:assert/strict');
const a = require('../../config/aflysning');
const traening = require('../../config/traening');
const klubstyring = require('../../config/klubstyring');
const { BACKUP_TABLES } = require('../../config/klubBackup');
const U = require('../../../frontend/js/ugeplan.js');

const HOLD = { navn: 'U11 øvede', saeson_start: '2026-08-01', saeson_slut: '2027-06-30' };
const TIDER = [{ ugedag: 1, fra: '16:00', til: '17:00', hal: 'Hal 1' }, { ugedag: 4, fra: '19:00', til: '20:00' }, { ugedag: 4, fra: '17:00', til: '18:30' }];
const MAN = '2026-12-28';   // en mandag
const jul = [{ fra: '2026-12-29', til: '2027-01-03' }];
const af = (dato, besked = '') => ({ dato, besked, af: 'ida', mails: 3 });

test('delen kræver Træningshold og er ikke med i backup-filen', () => {
    assert.deepEqual(klubstyring.normaliser({ aktiv: true, dele: ['aflysning'] }).dele, ['medlemmer', 'traening', 'aflysning']);
    assert.ok(!BACKUP_TABLES.includes('traening_aflysninger'));
});

test('de næste træninger: uden ferier, uden dagens når den er slut, og med de aflyste', () => {
    const d = a.kommende(HOLD, TIDER, jul, [af('2027-01-04')], MAN, '15:00', 3);
    assert.deepEqual(d.map(x => [x.dato, !!x.aflyst]), [[MAN, false], ['2027-01-04', true], ['2027-01-07', false]]);
    assert.deepEqual(d[2].tider.map(t => t.fra), ['17:00', '19:00'], 'begge dagens tider, efter klokkeslæt');
    assert.equal(a.kommende(HOLD, TIDER, jul, [], MAN, '16:30', 1)[0].dato, MAN, 'i gang');
    assert.equal(a.kommende(HOLD, TIDER, jul, [], MAN, '17:00', 1)[0].dato, '2027-01-04', 'slut');
    assert.deepEqual(a.kommende(HOLD, [], [], [], MAN, '00:00'), []);
});

test('aflyste: kun på dage, hvor holdet stadig har træning', () => {
    const l = [af('2026-12-31'), af('2027-01-05'), af('2027-01-07', 'Hallen er lukket')];   // ferie, en tirsdag, en torsdag
    assert.deepEqual(a.aflyste(HOLD, TIDER, jul, l, MAN, '12:00'), [{ dato: '2027-01-07', fra: '17:00', til: '20:00', hal: '', besked: 'Hallen er lukket' }]);
    assert.equal(traening.naesteTraening(HOLD, TIDER, [...jul, ...a.somFridage([af(MAN), af('2027-01-04')])], MAN, '12:00').dato, '2027-01-07', 'springes over som næste træning');
});

test('teksten: hvad, hvornår, beskeden og næste træning', () => {
    const dag = a.kommende(HOLD, TIDER, [], [], '2026-12-31', '08:00', 1)[0];
    const t = a.tekster({ holdNavn: HOLD.navn, dag, besked: 'Hallen er lukket', klub: 'Testklubben', svarTil: 'hal@example.dk', minside: 'https://x/minside.html',
        naeste: { dato: '2027-01-04', fra: '16:00', til: '17:00' } });
    assert.equal(t.emne, 'Aflyst: U11 øvede, torsdag 31. december kl. 17.00');
    assert.match(t.tekst, /^Hej\n\nTræningen for U11 øvede torsdag 31\. december kl\. 17\.00–18\.30 og 19\.00–20\.00 er aflyst\.\n\nHallen er lukket\n\nNæste træning er mandag 4\. januar kl\. 16\.00–17\.00\./);
    assert.match(t.tekst, /Svar til hal@example\.dk/);
    const igen = a.tekster({ holdNavn: HOLD.navn, dag, klub: 'Testklubben', alligevel: true });
    assert.equal(igen.emne, 'Træning alligevel: U11 øvede, torsdag 31. december kl. 17.00');
    assert.match(igen.tekst, /bliver til noget alligevel/);
    assert.doesNotMatch(igen.tekst, /er aflyst\.\n\nNæste|undefined|null/);
    // Emnet skal kunne sendes som én SMS senere, også med et langt holdnavn
    assert.equal(require('../../config/sms').maal(t.emne).antal, 1);
    assert.equal(a.normaliserBesked('  a\r\n\r\n\r\n\r\nb '), 'a\n\nb');
});

test('flere mails ad gangen: alle prøves, og kun de afleverede tælles', async () => {
    let nu = 0, top = 0;
    const set = [];
    const n = await a.flereAdGangen([1, 2, 3, 4, 5, 6, 7], async (x) => { top = Math.max(top, ++nu); await new Promise(r => setTimeout(r, 2)); nu--; set.push(x); return x % 2 === 1; }, 3);
    assert.deepEqual([n, top, set.sort()], [4, 3, [1, 2, 3, 4, 5, 6, 7]]);
    assert.equal(await a.flereAdGangen([], async () => true), 0);
});

test('ugeplanen: aflyst står på den rigtige ugedag', () => {
    const h = { ...HOLD, id: 1, gruppe: 'ungdom', tider: TIDER };
    assert.equal(U.aflystTekst(['2026-12-28', '2027-01-04', '2027-01-11'], MAN), 'Aflyst i dag, 4. jan. og 11. jan.');
    assert.equal(U.aflystTekst([]), '');
    const af2 = (x) => U.blokke([x]).map(b => b.aflyst.length);
    assert.deepEqual(af2({ ...h, aflyst: ['2027-01-04'] }), [1, 0, 0], 'datoer (offentlig)');
    assert.deepEqual(af2({ ...h, aflyste: [{ dato: '2027-01-07' }] }), [0, 1, 1], 'rækker (admin)');
    assert.match(U.html([{ ...h, aflyst: ['2027-01-04'] }]), /<span class="up-aflyst">Aflyst 4\. jan\.<\/span>/);
    assert.doesNotMatch(U.html([h]), /flyst/);
});
