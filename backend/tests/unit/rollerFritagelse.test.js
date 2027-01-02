/**
 * Fritaget for kontingent og roller: reglerne uden database
 * (config/fritagelse.js, config/betaling.js, config/roller.js, config/medlemmer.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('../../config/fritagelse');
const b = require('../../config/betaling');
const r = require('../../config/roller');
const m = require('../../config/medlemmer');

const k = (id, fuld_pris, rabat, mere = {}) => ({ id, fuld_pris, rabat, betalt: 0, ...mere });
const regn = (krav) => Object.fromEntries([...b.beregn(krav)].map(([id, v]) => [id, [v.pris, v.rabat, v.fritaget, v.rest]]));
const IDAG = '2026-12-29';

test('fritaget: intet at betale, og de andre hold bliver ikke dyrere', () => {
    assert.deepEqual(regn([k(1, 800, true, { fritaget: 'traener' })]), { 1: [0, 0, 800, 0] });
    assert.deepEqual(regn([k(1, 800, true), k(2, 1000, true, { fritaget: 'traener' })]), { 1: [400, 400, 0, 400], 2: [0, 0, 1000, 0] });
    assert.deepEqual(regn([k(1, 800, true, { fritaget: 'andet' }), k(2, 1000, true)]), { 1: [0, 400, 400, 0], 2: [1000, 0, 0, 1000] });
});

test('er der betalt, bliver betalingen stående, til den er betalt tilbage', () => {
    assert.deepEqual(regn([k(1, 800, false, { betalt: 800, fritaget: 'andet' })]), { 1: [800, 0, 0, 0] });
    assert.deepEqual(regn([k(1, 800, false, { betalt: 300, fritaget: 'andet' })]), { 1: [300, 0, 500, 0] });
    assert.deepEqual(regn([k(1, 800, false, { betalt: 800, tilbagebetalt: 800, fritaget: 'andet' })]), { 1: [0, 0, 800, 0] });
});

test('et nyt hold er gratis for en fritaget', () => {
    assert.deepEqual(b.tilbud([k(1, 800, true)], { pris: 1000, rabat: true, fritaget: true }).betal <= 0, true);
    assert.deepEqual(b.tilbud([], { pris: 1000, rabat: true, fritaget: true }), { fuld: 1000, betal: 0 });
});

test('hvilke krav gælder fritagelsen? Hold, sæson og aldrig arrangementer', () => {
    const alle = [{ medlem_id: 1, hold_id: 0, fra_saeson: '2026/27', til_saeson: null, aarsag: 'aeresmedlem' }];
    const krav = (mere) => ({ medlem_id: 1, hold_id: 5, arrangement_id: 0, saeson: '2026/27', ...mere });
    assert.equal(f.gaelder(alle, krav()).aarsag, 'aeresmedlem');
    assert.ok(f.gaelder(alle, krav({ saeson: '2031/32' })));
    assert.equal(f.gaelder(alle, krav({ saeson: '2025/26' })), null, 'ikke bagud');
    assert.equal(f.gaelder(alle, krav({ medlem_id: 2 })), null);
    assert.equal(f.gaelder(alle, krav({ hold_id: 0, arrangement_id: 3 })), null);
    const et = [{ medlem_id: 1, hold_id: 5, fra_saeson: '2026/27', til_saeson: '2026/27', aarsag: 'traener' }];
    assert.ok(f.gaelder(et, krav()));
    assert.equal(f.gaelder(et, krav({ hold_id: 6 })), null);
    assert.equal(f.gaelder(et, krav({ saeson: '2027/28' })), null);
    assert.deepEqual([f.omfang(alle, 1, '2026/27'), f.omfang(et, 1, '2026/27'), f.omfang(et, 1, '2027/28'), f.omfang(et, 2, '2026/27')], ['alt', 'hold', null, null]);
    assert.deepEqual([f.plusSaeson('2026/27'), f.plusSaeson('2098/99'), f.plusSaeson('2026/27', -1)], ['2027/28', '2099/00', '2025/26']);
});

test('en fritagelse skal have en årsag fra listen, et omfang og en gyldig periode', () => {
    assert.deepEqual(f.normaliser({ aarsag: 'frivillig', hold: 'alle', til: '' }, IDAG).value, { aarsag: 'frivillig', hold: null, til: null });
    assert.deepEqual(f.normaliser({ aarsag: 'traener', hold: ['3', 3, 4], til: '2026/27' }, IDAG).value, { aarsag: 'traener', hold: [3, 4], til: null });
    for (const fejl of [null, { aarsag: 'syg', hold: 'alle' }, { aarsag: 'andet', hold: [] }, { aarsag: 'andet' }, { aarsag: 'andet', hold: 'alle', til: '2024/25' }]) assert.ok(f.normaliser(fejl, IDAG).error);
});

test('roller: kun kendte, og undefined rører dem ikke', () => {
    assert.deepEqual(r.tolkRoller(['frivillig', 'x', 'traener', 'traener']), ['traener', 'frivillig']);
    assert.deepEqual(r.tolkRoller([]), []);
    assert.equal(r.tolkRoller(undefined), null);
});

test('"Ikke medlem" og roller læses fra en fil', () => {
    const { klar } = m.tolkImport({ kolonner: ['Fornavn', 'Efternavn', 'Type', 'Rolle'], raekker: [
        ['Ida', 'Prøve', 'Ikke medlem', 'Træner, Holdleder'], ['Ole', 'Prøve', 'Senior', 'Kasserer og frivillig'], ['Pia', 'Prøve', 'Senior', '']] }, IDAG);
    assert.deepEqual(klar.map(k => [k.medlem.type, k.roller]), [['udefra', ['traener', 'holdleder']], ['senior', ['bestyrelse', 'frivillig']], ['senior', []]]);
});

test('frivillige i en fil: fast opgave, en gang imellem og løn, også fra vores egen "Gem som fil"', () => {
    const roller = (t) => m.tolkImport({ kolonner: ['Fornavn', 'Efternavn', 'Rolle'], raekker: [['Ida', 'Prøve', t]] }, IDAG).klar[0].roller;
    assert.deepEqual(roller('Frivillig, Hjælper, Får løn'), ['frivillig', 'hjaelper', 'loennet']);
    assert.deepEqual(roller('Festudvalg'), ['bestyrelse']);
    assert.deepEqual([roller('Lønnet træner'), roller('Ulønnet hjælpetræner')], [['traener', 'loennet'], ['traener']]);
});

test('"Ikke medlem" tælles ikke med i medlemstallene', () => {
    const t = require('../../config/medlemstal');
    const en = (id, type) => ({ id, fornavn: `M${id}`, efternavn: 'Test', foedselsdato: '1990-05-05', koen: 'k', type, indmeldt: '2020-01-01', udmeldt: null,
        oprettet: '2025-12-01', selvoprettet: false, uroert: false, paaHold: false, holdstarter: [] });
    assert.equal(JSON.stringify(t.beregn([en(1, 'senior'), en(2, 'udefra')], 2026)), JSON.stringify(t.beregn([en(1, 'senior')], 2026)));
});

test('holdadministration: åbner Træningshold, tælles som frivillig med fast opgave og kan læses fra en fil', () => {
    const roller = require('../../config/roller');
    assert.ok(roller.ROLLER.includes('holdadmin') && roller.ROLLER.every(r => r.length <= 12), 'kolonnen er VARCHAR(12)');
    assert.deepEqual(roller.siderTil(['holdadmin']), ['traeningshold']);
    assert.ok(!roller.siderTil(['traener']).includes('traeningshold'), 'fordelingen er ikke trænerens opgave');
    assert.deepEqual(roller.tolkRoller(['holdadmin', 'ukendt']), ['holdadmin']);
    const f = require('../../config/medlemstal').beregnFrivillige([{ id: 1, fornavn: 'Tom', efternavn: 'Opgave', foedselsdato: '1980-05-05', roller: ['holdadmin'], type: 'senior' }], 2027);
    assert.deepEqual([f.antal, f.grupper.find(g => g.navn === 'Andre med en fast opgave').ialt], [1, 1]);
});
