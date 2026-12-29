// "Kom i gang" på Medlemmer (frontend/js/kom-i-gang.js): trinnene følger klubbens
// dele og krydses af ud fra det, der faktisk er gjort.
const test = require('node:test');
const assert = require('node:assert/strict');
const { trin } = require('../../../frontend/js/kom-i-gang.js');

const ider = (d) => trin(d).map(t => t.id);
const gjort = (d) => trin(d).filter(t => t.gjort).map(t => t.id);

test('kun de trin, klubben har delen til (og brugeren må se)', () => {
    assert.deepEqual(ider({}), ['medlemmer']);
    assert.deepEqual(ider({ hold: [] }), ['medlemmer', 'hold', 'spillere']);
    assert.deepEqual(ider({ hold: [], mobilepay: '', medMinside: true }), ['medlemmer', 'hold', 'mobilepay', 'minside', 'spillere']);
});

test('trin krydses af efter klubbens data', () => {
    assert.deepEqual(gjort({ hold: [], mobilepay: '', medMinside: true }), []);
    const klub = { medlemmer: [{}], familier: [{ logins: [] }], medMinside: true, hold: [{ spillere: [] }], mobilepay: '123456' };
    assert.deepEqual(gjort(klub), ['medlemmer', 'hold', 'mobilepay']);
    const faerdig = { ...klub, familier: [{ logins: [{ id: 1 }] }], hold: [{ spillere: [{}] }] };
    assert.equal(trin(faerdig).every(t => t.gjort), true);
});

test('et trin, der forudsætter et andet, har ingen knap endnu', () => {
    const t = (id, d) => trin(d).find(x => x.id === id);
    const tom = { hold: [], medMinside: true };
    assert.equal(t('minside', tom).kraever, false);
    assert.equal(t('spillere', tom).kraever, false);
    assert.equal(t('spillere', { ...tom, medlemmer: [{}], hold: [{ spillere: [] }] }).kraever, true);
});
