// Et glemt projekt med spillernavne ryddes af sig selv (store.ryddetForGammelt).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../../src/store.js';

const DOEGN = 86400000;
const nu = Date.parse('2027-03-01T12:00:00Z');
const lager = (projekt, brugtForDage) => {
    const m = new Map();
    if (projekt !== undefined) m.set(store.GEM_NOEGLE, typeof projekt === 'string' ? projekt : JSON.stringify(projekt));
    if (brugtForDage !== undefined) m.set(store.BRUGT_NOEGLE, String(nu - brugtForDage * DOEGN));
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
const med = (...dage) => ({ turnering: { navn: 'Efterårsstævnet', dage } });

test('brugt for længe siden og turneringen overstået: slettet, og navnet oplyses', () => {
    const s = lager(med('2026-11-14', '2026-11-15'), 61);
    assert.deepEqual(store.ryddetForGammelt(s, nu), { navn: 'Efterårsstævnet' });
    assert.equal(s.m.size, 0);
});

test('en turnering, der ligger forude eller lige er spillet, bliver liggende', () => {
    for (const dag of ['2027-09-04', '2027-01-15']) {
        const s = lager(med(dag), 200);
        assert.equal(store.ryddetForGammelt(s, nu), null);
        assert.ok(s.m.has(store.GEM_NOEGLE));
    }
});

test('et nyligt brugt projekt med en gammel turnering bliver, og uret stilles igen', () => {
    const s = lager(med('2026-01-10'), 59);
    assert.equal(store.ryddetForGammelt(s, nu), null);
    assert.equal(s.m.get(store.BRUGT_NOEGLE), String(nu));
});

test('projekter fra før reglen tæller fra første åbning; tomt lager og ødelagt indhold vælter intet', () => {
    const s = lager(med('2026-01-10'));
    assert.equal(store.ryddetForGammelt(s, nu), null);
    assert.equal(s.m.get(store.BRUGT_NOEGLE), String(nu));
    assert.equal(store.ryddetForGammelt(lager(), nu), null);
    assert.equal(store.ryddetForGammelt(undefined, nu), null);
    assert.deepEqual(store.ryddetForGammelt(lager('{ikke json', 90), nu), { navn: '' });
});

test('at gemme stiller uret, og "Start forfra" fjerner begge dele', () => {
    const s = lager();
    store.gemLokalt(med('2027-01-01'), s);
    assert.ok(Number(s.m.get(store.BRUGT_NOEGLE)) > 0);
    store.rydLokalt(s);
    assert.equal(s.m.size, 0);
});
