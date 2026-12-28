/**
 * Samtykke til billeder: hvem må svare, og hvad gælder? (config/samtykke.js)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../config/samtykke');
const { normaliser } = require('../../config/klubstyring');
const { BACKUP_TABLES } = require('../../config/klubBackup');

const IDAG = '2026-12-28';
const alma = { id: 1, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', mail: 'mette@example.dk', type: 'ungdom' };
const ida = { id: 2, fornavn: 'Ida', efternavn: 'Holm', foedselsdato: '2011-12-28', mail: '', type: 'ungdom' };
const mette = { id: 10, navn: 'Mette Holm', mail: 'mette@example.dk' };
const ole = { id: 11, navn: 'Ole Holm', mail: 'ole@example.dk' };
const idaLogin = { id: 12, navn: 'Ida Holm', mail: 'ida@example.dk' };
let t = 0;
const r = (svar, login, som = 'foraelder', version = s.VERSION) => ({ svar, som, login_id: login ? login.id : null, version, tid: `t${++t}` });
const svar = (m, ...rk) => s.status(m, rk, IDAG).svar;

test('intet svar er ikke et ja, og et ja fra én forælder er nok', () => {
    assert.equal(svar(alma), null);
    assert.equal(svar(alma, r('ja', mette)), 'ja');
});

test('er forældrene uenige, vinder nej, uanset rækkefølgen, til den person selv ændrer det', () => {
    assert.equal(svar(alma, r('ja', mette), r('nej', ole)), 'nej');
    assert.equal(svar(alma, r('nej', ole), r('ja', mette)), 'nej');
    assert.equal(svar(alma, r('nej', ole), r('ja', mette), r('ja', ole)), 'ja');
});

test('trukket: tiden, hvor et ja blev til et nej — og væk igen ved et nyt ja', () => {
    const [a, b, c] = [r('ja', mette), r('nej', mette), r('nej', ole)];
    assert.equal(s.status(alma, [a, b, c], IDAG).trukket, b.tid);
    assert.equal(s.status(alma, [b], IDAG).trukket, null);
    assert.equal(s.status(alma, [a, b, r('ja', mette)], IDAG).trukket, null);
});

test('klubbens svar erstatter de tidligere, og et senere nej vinder', () => {
    assert.equal(svar(alma, r('nej', ole), r('ja', null, 'klub')), 'ja');
    assert.equal(svar(alma, r('ja', null, 'klub'), r('nej', ole)), 'nej');
    assert.equal(svar(alma, r('nej', null, 'klub'), r('ja', mette)), 'nej', 'et nej til klubben bliver ikke til ja af den anden forælder');
});

test('15 år på dagen: den unge svarer selv, og forælderens svar gælder indtil da', () => {
    assert.equal(s.under15(ida, '2026-12-27'), true);
    assert.equal(s.under15(ida, IDAG), false);
    assert.equal(s.under15({ foedselsdato: null, type: 'ungdom' }, IDAG), true);
    assert.equal(s.under15({ foedselsdato: null, type: 'senior' }, IDAG), false);
    assert.equal(svar(ida, r('ja', mette)), 'ja');
    assert.equal(svar(ida, r('nej', mette), r('ja', idaLogin, 'selv')), 'ja');
    assert.equal(svar(ida, r('ja', idaLogin, 'selv'), r('nej', mette)), 'ja');
});

test('hvem må svare', () => {
    const f = [alma, ida];
    const ret = (l, m, rk = []) => { const x = s.ret(l, m, f, rk, IDAG); return [x.som, x.ja, x.nej, x.grund]; };
    assert.deepEqual(ret(mette, alma), ['foraelder', true, true, null], 'forælderens mail på barnet gør ikke forælderen til barnet');
    assert.deepEqual(ret(idaLogin, ida), ['selv', true, true, null]);
    assert.deepEqual(ret(idaLogin, alma), [null, false, false, 'barn'], 'en ung svarer ikke for sine søskende');
    assert.deepEqual(ret({ id: 13, navn: 'Alma Holm', mail: 'alma@example.dk' }, alma), [null, false, false, 'barn']);
    assert.deepEqual(ret(mette, ida), [null, false, false, 'selv']);
    // Et ja fra før kan trækkes tilbage af den, der gav det, til den unge selv har svaret
    const ja = r('ja', mette);
    assert.deepEqual(ret(mette, ida, [ja]), ['foraelder', false, true, 'selv']);
    assert.deepEqual(ret(ole, ida, [ja]), [null, false, false, 'selv']);
    assert.deepEqual(ret(mette, ida, [ja, r('ja', idaLogin, 'selv')]), [null, false, false, 'selv']);
    // En voksen svarer kun for sig selv
    const voksen = { id: 3, fornavn: 'Ole', efternavn: 'Holm', foedselsdato: '1980-01-01', mail: '', type: 'senior' };
    assert.equal(s.ret(ole, voksen, [voksen], [], IDAG).som, 'selv');
    assert.equal(s.ret(mette, voksen, [voksen], [], IDAG).ja, false);
});

test('et ja til en ældre tekst tæller ikke, men et nej gør', () => {
    assert.equal(svar(alma, r('ja', mette, 'foraelder', s.VERSION - 1)), null);
    assert.equal(svar(alma, r('nej', mette, 'foraelder', s.VERSION - 1)), 'nej');
});

test('delen kræver Min side og Medlemmer, og svarene er ikke med i klubbens backup-fil', () => {
    assert.deepEqual(normaliser({ aktiv: true, dele: ['samtykke'] }).dele, ['medlemmer', 'minside', 'samtykke']);
    assert.ok(!BACKUP_TABLES.includes('medlem_samtykker'));
    assert.ok(s.helTekst('En klub med et meget langt navn '.repeat(4)).length < 1500);
});
