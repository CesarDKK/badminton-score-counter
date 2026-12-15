/** Klubbens hold set fra en holdleder (opstilling.js) — bygget på statistikkens rådata. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../../opstilling');

const d = (kampnr, tid, spillerId, navn, disciplin, hold, raekke = 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang = 'U13') =>
    ({ kampnr, tid, spillerId, navn, disciplin, hold, raekke, aargang, side: 'hjemme', vundet: true });

const RAW = {
    klub: 'Testby', clubId: '7', season: '2026', hentet: '2026-12-01T10:00:00.000Z',
    hold: [
        { teamID: '1', navn: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' },
        { teamID: '2', navn: 'Testby 7', raekke: 'U13 D, 4400 (4 piger) BD Pulje 1', aargang: 'U13' }
    ],
    kampe: [
        { kampnr: '10', tid: 'sø 25-10-2026 13:00', resultat: '3-5', hjemme: 'Testby 2', ude: 'Andeby 1', side: 'hjemme', hold: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' },
        { kampnr: '9', tid: 'sø 25-10-2026 09:00', resultat: '7-1', hjemme: 'Testby 2', ude: 'Gåseby 1', side: 'hjemme', hold: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' },
        { kampnr: '11', tid: 'lø 16-01-2027 10:00', resultat: '', hjemme: 'Andeby 1', ude: 'Testby 2', side: 'ude', hold: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' },
        { kampnr: '12', fejl: 'timeout', hold: 'Testby 2', raekke: 'x', aargang: 'U13' }
    ],
    deltagelser: [
        ...['1. D', '4. D', '2. D', '3. D'].flatMap((x, i) => [d('9', 'sø 25-10-2026 09:00', String(1 + (i % 2)), i % 2 ? 'Bo' : 'Anna', x, 'Testby 2')]),
        ...['1. S', '2. S', '3. S', '4. S'].map((x, i) => d('9', 'sø 25-10-2026 09:00', String(i + 1), ['Anna', 'Bo', 'Carl', 'Dan'][i], x, 'Testby 2')),
        d('10', 'sø 25-10-2026 13:00', '1', 'Anna', '1. S', 'Testby 2'),
        d('20', 'lø 07-11-2026 10:00', '5', 'Eva', '1. DS', 'Testby 7', 'U13 D, 4400 (4 piger) BD Pulje 1'),
        d('21', 'lø 07-11-2026 12:00', '6', 'Finn', '1. HS', 'Testby 9', 'U15 M, 7800 (2+2)', 'U15')
    ]
};

test('byg: hold med kampe i tidsorden og om de er spillet', () => {
    const ud = O.byg(RAW);
    const h = ud.hold.find((x) => x.noegle === 'U13 Testby 2');
    assert.deepEqual(h.kampe.map((k) => k.nr), ['9', '10', '11']);
    assert.deepEqual(h.kampe.map((k) => k.spillet), [true, true, false]);
    assert.equal(h.kampe[0].doubler, 4);
    assert.equal(h.kampe[0].singler, 4);
    assert.deepEqual(h.raekker, ['U13 A, 6400 (4 spillere) BD Pulje 1']);
});

test('byg: puljens numre følger med, når de er hentet', () => {
    const raw = { ...RAW, hold: [{ aargang: 'U13', navn: 'Testby 2', raekke: 'U13 A', leagueGroupID: '321', ageGroupID: '4', regionID: 'x' }, { aargang: 'U13', navn: 'Testby 3', raekke: 'U13 B' }] };
    const ud = O.byg(raw);
    assert.deepEqual(ud.hold.find((x) => x.noegle === 'U13 Testby 2').puljer, [{ raekke: 'U13 A', gruppe: '321', aargang: '4', region: '' }]);
    assert.deepEqual(ud.hold.find((x) => x.noegle === 'U13 Testby 3').puljer, []);
});

test('byg: holdkampe pr. spiller tælles én gang pr. holdkamp', () => {
    const h = O.byg(RAW).hold.find((x) => x.noegle === 'U13 Testby 2');
    const anna = h.spillere.find((s) => s.id === '1');
    assert.equal(anna.kampe, 2);
    assert.equal(anna.sidst, '2026-10-25T13:00');
    assert.equal(h.spillere.find((s) => s.id === '3').kampe, 1);
    assert.equal(h.spillere[0].id, '1');   // flest kampe først
});

test('byg: køn udledes af kategorierne — ellers ukendt', () => {
    const ud = O.byg(RAW);
    const koen = Object.fromEntries(ud.spillere.map((s) => [s.navn, s.koen]));
    assert.equal(koen.Eva, 'K');
    assert.equal(koen.Finn, 'M');
    assert.equal(koen.Anna, null);   // kun Single/Double uden køn
    assert.equal(O.koenFra(new Set(['MD']), false), null);
    assert.equal(O.koenFra(new Set(['D']), true), 'K');
    assert.equal(O.koenFra(new Set(['HS', 'DS']), false), null);
});

test('byg: en intern klubkamp står på begge hold', () => {
    const raw = {
        klub: 'Testby', clubId: '7', season: '2026', hold: [],
        kampe: [{ kampnr: '30', tid: 'lø 07-11-2026 10:00', hjemme: 'Testby 3', ude: 'Testby 5', side: 'begge', hold: 'Testby 3 / Testby 5', raekke: 'r', aargang: 'U13' }],
        deltagelser: [d('30', 'lø 07-11-2026 10:00', '1', 'Anna', '1. S', 'Testby 3', 'r'), d('30', 'lø 07-11-2026 10:00', '2', 'Bo', '1. S', 'Testby 5', 'r')]
    };
    const ud = O.byg(raw);
    assert.deepEqual(ud.hold.map((h) => h.noegle).sort(), ['U13 Testby 3', 'U13 Testby 5']);
    assert.ok(ud.hold.every((h) => h.kampe.length === 1 && h.spillere.length === 1));
});

test('isoTid', () => {
    assert.equal(O.isoTid('sø 25-10-2026 09:00'), '2026-10-25T09:00');
    assert.equal(O.isoTid(''), '');
});

test('byg: hver spillet holdkamp fortæller, hvem der spillede hvad', () => {
    const h = O.byg(RAW).hold.find((x) => x.noegle === 'U13 Testby 2');
    assert.deepEqual(h.kampe[0].spillere['1'], ['1.D', '2.D', '1.S']);
    assert.deepEqual(h.kampe[0].spillere['3'], ['3.S']);
    assert.deepEqual(h.kampe[1].spillere, { 1: ['1.S'] });
    assert.deepEqual(h.kampe[2].spillere, {});
});

test('kommende kampe og walkover: kommende er ikke spillet, resultat uden holdseddel er', () => {
    const { byg } = require('../../opstilling');
    const fn = byg || require('../../opstilling').bygKlub || Object.values(require('../../opstilling')).find((f) => typeof f === 'function');
    const d = fn({
        klub: 'Testby', clubId: '1', season: '2026',
        hold: [{ navn: 'Testby 1', aargang: 'U13', raekke: 'U13 A, 6400 (4 spillere)' }],
        kampe: [
            { kampnr: '1', tid: 'sø 04-10-2026 09:00', resultat: '8-0', hjemme: 'Testby 1', ude: 'Andeby 1', side: 'hjemme', hold: 'Testby 1', aargang: 'U13', raekke: 'U13 A, 6400 (4 spillere)' },
            { kampnr: '2', tid: 'sø 17-01-2027 11:00', resultat: '', hjemme: 'Andeby 1', ude: 'Testby 1', side: 'ude', hold: 'Testby 1', aargang: 'U13', raekke: 'U13 A, 6400 (4 spillere)', sted: 'Andebyhallen', kommende: true }
        ],
        deltagelser: []
    });
    const k = d.hold.find((h) => h.hold === 'Testby 1').kampe;
    assert.strictEqual(k.length, 2);
    assert.strictEqual(k[0].spillet, true);
    assert.strictEqual(k[1].spillet, false);
    assert.strictEqual(k[1].sted, 'Andebyhallen');
    assert.strictEqual(k[1].iso, '2027-01-17T11:00');
});
