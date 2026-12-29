// Medlemstal til medlemstal.dk (config/medlemstal.js). Eksemplerne er dem, der står
// i vejledningen fra Centralt ForeningsRegister, så reglerne kan holdes op mod den.
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../../config/medlemstal');

let id = 0;
const medlem = (o = {}) => ({ id: ++id, fornavn: `M${id}`, efternavn: 'Test', foedselsdato: '1990-05-05', koen: 'k', type: 'senior',
    indmeldt: '2020-01-01', udmeldt: null, oprettet: '2025-12-01', selvoprettet: false, uroert: false, paaHold: false, holdstarter: [], ...o });
const tid = (indmeldt, udmeldt, aar, holdstarter) => t.tidIAaret({ indmeldt, udmeldt, holdstarter }, aar);

test('tre måneder i kalenderåret: vejledningens eksempler', () => {
    assert.equal(tid('2024-10-01', null, 2024), 'nok', 'Andreas: start 1/10');
    assert.equal(tid('2024-10-15', null, 2024, ['2024-10-01']), 'nok', 'Inger: 14 dage efter holdets start');
    assert.equal(tid('2024-10-16', null, 2024, ['2024-10-01']), 'kort', '15 dage efter');
    assert.equal(tid('2024-11-01', '2025-03-01', 2024), 'kort', 'Hugo');
    assert.equal(tid('2024-11-01', '2025-03-01', 2025), 'kort', 'Hugo');
    assert.equal(tid('2024-10-15', '2025-10-15', 2024, ['2024-10-15']), 'kort', 'Jesper');
    assert.equal(tid('2024-10-15', '2025-10-15', 2025), 'nok', 'Jesper');
    assert.equal(tid('2023-01-01', '2024-03-31', 2024), 'nok', 'svømmerne januar til marts');
    assert.equal(tid('2023-01-01', '2024-03-30', 2024), 'kort');
    assert.equal(tid('2023-01-01', '2023-12-31', 2024), 'nej');
    assert.equal(tid('2025-01-01', null, 2024), 'nej');
    assert.equal(tid(null, null, 2024), 'nok', 'ukendt dato: medlem fra før');
    assert.equal(t.plusMaaneder('2026-01-31', 3), '2026-04-30');
    assert.equal(t.plusMaaneder('2025-11-30', 3), '2026-02-28');
});

test('året: i januar og februar er det sidste år, der skal bruges', () => {
    assert.deepEqual(t.aarValg('2026-12-28'), { valg: [2026, 2025, 2024], standard: 2026 });
    assert.equal(t.aarValg('2027-01-15').standard, 2026);
    assert.equal(t.aarValg('2027-03-01').standard, 2027);
});

test('alder 31. december og køn; mangler noget, tælles medlemmet med og nævnes', () => {
    const r = t.beregn([
        medlem({ foedselsdato: '2020-12-31', koen: 'm' }), medlem({ foedselsdato: '2019-12-31' }),   // 6 og 7
        medlem({ foedselsdato: '2008-01-01' }), medlem({ foedselsdato: '2007-12-31' }),               // 18 og 19
        medlem({ foedselsdato: '1956-06-06', koen: 'm' }), medlem({ koen: '' }), medlem({ foedselsdato: null })
    ], 2026);
    const antal = Object.fromEntries(r.grupper.map(g => [g.navn, [g.m, g.k, g.ukendt, g.ialt]]));
    assert.deepEqual(antal['0-6 år'], [1, 0, 0, 1]);
    assert.deepEqual(antal['7-12 år'], [0, 1, 0, 1]);
    assert.deepEqual(antal['13-18 år'], [0, 1, 0, 1]);
    assert.deepEqual(antal['19-24 år'], [0, 1, 0, 1]);
    assert.deepEqual(antal['25-39 år'], [0, 0, 1, 1]);
    assert.deepEqual(antal['70 år og derover'], [1, 0, 0, 1]);
    assert.deepEqual(antal['Fødselsdato mangler'], [0, 1, 0, 1]);
    assert.deepEqual(r.ialt, { m: 2, k: 4, ukendt: 1, ialt: 7 });
    assert.deepEqual(r.mangler.map(m => [m.koen, m.foedselsdato]), [[true, false], [false, true]]);
    assert.equal(t.beregn([medlem()], 2026).grupper.length, 8, 'ingen ekstra række, når alle har fødselsdato');
});

test('ikke med: passive, for kort tid, aldrig i gang og den samme to gange', () => {
    const r = t.beregn([
        medlem({ type: 'passiv' }), medlem({ indmeldt: '2026-11-01' }), medlem({ udmeldt: '2025-06-01' }),
        medlem({ selvoprettet: true, uroert: true }), medlem({ selvoprettet: true, uroert: true, paaHold: true }), medlem({ selvoprettet: true }),
        medlem({ fornavn: 'Alma', selvoprettet: true, paaHold: true }), medlem({ fornavn: 'Alma' }),
        medlem({ fornavn: 'Bo', foedselsdato: null }), medlem({ fornavn: 'Bo', foedselsdato: null })   // kan være to personer
    ], 2026);
    assert.equal(r.ialt.ialt, 5);
    assert.deepEqual(Object.fromEntries(Object.entries(r.ikkeMed).map(([k, v]) => [k, v.length])), { kort: 1, passiv: 1, selv: 1, dublet: 1 });
});

test('hentet fra en fil uden indmeldelsesdato: nævnes, og tælles kun med, når klubben siger det', () => {
    const fil = Array.from({ length: 10 }, () => medlem({ indmeldt: '2026-12-01', oprettet: '2026-12-01' }));
    const alle = [...fil, medlem(), medlem({ indmeldt: '2026-12-05', oprettet: '2026-12-05' })];   // den sidste er bare ny
    const uden = t.beregn(alle, 2026), med = t.beregn(alle, 2026, { medtagUdenDato: true });
    assert.deepEqual([uden.ialt.ialt, uden.udenDato.antal, uden.udenDato.medlemmer.length, uden.udenDato.medtaget], [1, 10, 10, false]);
    assert.deepEqual([med.ialt.ialt, med.udenDato.antal, med.ikkeMed.kort.length], [11, 10, 1]);
    assert.equal(t.beregn(fil.slice(1), 2026).udenDato.antal, 0, 'under ti er bare nye medlemmer');
});

test('indmeldelsesdato mangler: tælles, når de har stået her længe nok, ellers spørges klubben', () => {
    const uden = (o) => medlem({ indmeldt: null, ...o });
    const alle = [uden({ oprettet: '2026-05-01' }), uden({ oprettet: '2026-12-01' }), uden({ oprettet: '2027-01-05' }),
        uden({ oprettet: '2026-12-01', type: 'passiv' }), uden({ oprettet: '2026-12-01', udmeldt: '2025-03-01' }), uden({ oprettet: '2026-12-01', udmeldt: '2026-02-01' })];
    const r = t.beregn(alle, 2026);
    assert.deepEqual([r.ialt.ialt, r.udenDato.antal, r.ikkeMed.passiv.length, r.ikkeMed.kort.length], [1, 2, 1, 1]);
    assert.equal(t.beregn(alle, 2026, { medtagUdenDato: true }).ialt.ialt, 3);
    assert.equal(t.beregn(alle.slice(0, 2), 2027).ialt.ialt, 2, 'året efter tælles de af sig selv');
});

test('frivillige: fire grupper, flere opgaver tæller i hver, og løn tæller ikke', () => {
    const f = (roller, o = {}) => medlem({ roller, ...o });
    const r = t.beregnFrivillige([
        f(['bestyrelse', 'traener', 'holdleder']),                       // begge grupper, men kun én gang som træner
        f(['traener'], { foedselsdato: '2002-12-31' }), f(['traener'], { foedselsdato: '2001-01-01' }),   // 24 og 25 år
        f(['frivillig'], { type: 'passiv' }), f(['hjaelper'], { type: 'udefra', indmeldt: '2027-01-10' }),
        f(['traener', 'loennet']), f(['loennet']), f([]),
        f(['hjaelper'], { foedselsdato: null }),
        f(['frivillig'], { udmeldt: '2025-12-31' }), f(['frivillig'], { udmeldt: '2026-01-01' }), f(['frivillig'], { indmeldt: '2027-01-01' })
    ], 2026);
    assert.deepEqual(r.grupper.map(g => [g.ung, g.voksen, g.ukendt, g.ialt]), [[0, 1, 0, 1], [1, 2, 0, 3], [0, 2, 0, 2], [0, 1, 1, 2]]);
    assert.deepEqual([r.antal, r.loen.length, r.mangler.length], [7, 1, 1]);
});

test('frivillige: den samme to gange på listen tælles én gang i hver gruppe', () => {
    const to = (roller) => medlem({ fornavn: 'Alma', roller });
    const r = t.beregnFrivillige([to(['traener']), to(['traener', 'bestyrelse'])], 2026);
    assert.deepEqual([r.antal, ...r.grupper.map(g => g.ialt)], [1, 1, 1, 0, 0]);
});
