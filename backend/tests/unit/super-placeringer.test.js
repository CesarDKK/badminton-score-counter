/**
 * Statistiksiden over et placeringsudtræk (frontend/super-placeringer.js):
 * regnestykkerne bag nøgletal og diagrammer. Alle navne er opdigtede.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { opgoer, aargangAf, alleAargange } = require('../../../frontend/super-placeringer.js');

const r = (dato, turnering, raekke, kategori, plads, spiller) => ({ dato, turnering, nummer: turnering, raekke, kategori, plads, spiller, makker: '', makkerKlub: '', grundlag: '' });
const data = {
    pladser: [
        r('2026-09-06', 'Testby Åben', 'U13 C', 'Herresingle', 1, 'Anna Test'),
        r('2026-09-06', 'Testby Åben', 'U13 C', 'Herredouble', 2, 'Anna Test / Bo Prøve'),
        r('2026-11-22', 'Andenby Cup', 'U15 A', 'Herresingle', 3, 'Bo Prøve'),
        r('2026-11-22', 'Andenby Cup', 'SEN A', 'Damesingle', 1, 'Cille Eksempel')
    ],
    hold: [{ hold: 'Testby 1', aargang: 'U13', plads: 2 }],
    uafgjort: [{ raekke: 'U15 A', kategori: 'Mixdouble', grund: 'delt' }]
};

test('nøgletal: en double er én placering, men en medalje til hver spiller', () => {
    const o = opgoer(data, '');
    assert.deepEqual([o.antalRaekker, o.total[1], o.total[2], o.total[3]], [4, 2, 1, 1]);
    assert.deepEqual(o.spillere.map((s) => [s.navn, s.t[1], s.t[2], s.t[3]]), [['Anna Test', 1, 1, 0], ['Cille Eksempel', 1, 0, 0], ['Bo Prøve', 0, 1, 1]]);
    assert.deepEqual(o.turneringer.map((t) => [t.navn, t.t.ialt]), [['Andenby Cup', 2], ['Testby Åben', 2]]);
    assert.deepEqual(o.kategorier[0], { navn: 'Herresingle', t: { 1: 1, 2: 0, 3: 1, ialt: 2 } });
});

test('måneder uden medaljer står med nul, så tidsaksen ikke springer', () => {
    assert.deepEqual(opgoer(data, '').maaneder.map((m) => [m.navn, m.t.ialt]), [['2026-09', 2], ['2026-10', 0], ['2026-11', 2]]);
});

test('årgangsfilteret gælder også hold og uafgjorte', () => {
    assert.deepEqual(alleAargange(data), ['Senior', 'U13', 'U15']);
    assert.equal(aargangAf('SEN A'), 'Senior');
    const u13 = opgoer(data, 'U13');
    assert.deepEqual([u13.antalRaekker, u13.hold.length, u13.uafgjort.length, u13.spillere.length], [2, 1, 0, 2]);
    const u15 = opgoer(data, 'U15');
    assert.deepEqual([u15.antalRaekker, u15.hold.length, u15.uafgjort.length], [1, 0, 1]);
});
