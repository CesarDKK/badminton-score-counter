const { test } = require('node:test');
const assert = require('node:assert/strict');
const { lav, periode } = require('../../../frontend/js/regnskab-fil');
const { tolkKonti } = require('../../config/betaling');

const POSTER = [
    { dato: '2026-09-03', beloeb: 1200, maade: 'mobilepay', tekst: 'K-1041', navn: 'Søren Åby', hold_navn: 'U11 øvede; hold "A"', saeson: '2026/27' },
    { dato: '2026-09-10', beloeb: -600, maade: 'bank', tekst: 'K-1042', navn: '=1+1', hold_navn: 'Senior, tirsdag', saeson: '2026/27' }
];
const KONTI = { indtaegt: '1000', mobilepay: '55010', bank: '55000', kontant: '' };
const cp = (b) => new TextDecoder('windows-1252').decode(b);

test('Dinero og e-conomic: som Dineros egen eksempelfil, med indtægter i minus', () => {
    const f = lav('dinero', POSTER, KONTI, '17');
    assert.ok(f.indhold instanceof Uint8Array);
    assert.deepEqual(cp(f.indhold).split('\r\n'), [
        'Bilag nr.;Dato;Tekst;Konto;Beløb;Modkonto',
        '17;03-09-2026;"Betaling K-1041 U11 øvede; hold ""A"" 2026/27";1000;-1200,00;55010',
        '18;10-09-2026;Tilbagebetalt K-1042 Senior, tirsdag 2026/27;1000;600,00;55000',
        ''
    ]);
    assert.deepEqual(lav('economic', POSTER, KONTI, 17), f);
    assert.equal(cp(lav('dinero', [{ ...POSTER[0], hold_navn: 'Hold 🏸 – A' }], {}, 1).indhold).split('\r\n')[1], '1;03-09-2026;Betaling K-1041 Hold ? – A 2026/27;;-1200,00;');
});

test('Billy: ni faste kolonner, indtægt i kredit og tilbagebetaling i debet', () => {
    assert.deepEqual(lav('billy', POSTER, KONTI, 1).indhold.split('\r\n'), [
        'Type,Bilag nr.,Dato,Tekst,Konto nr.,Momskode,Debet,Kredit,Modkonto nr.',
        'F,1,03-09-2026,"Betaling K-1041 U11 øvede; hold ""A"" 2026/27",1000,,,1200,55010',
        'F,2,10-09-2026,"Tilbagebetalt K-1042 Senior, tirsdag 2026/27",1000,,600,,55000',
        ''
    ]);
});

test('navne står kun i filen til Excel, og et navn kan ikke være en formel', () => {
    const t = lav('excel', POSTER).indhold;
    assert.ok(t.startsWith('\uFEFFDato;Beløb;'));
    assert.match(t, /03-09-2026;1200,00;MobilePay;K-1041;Søren Åby;/);
    assert.match(t, /-600,00;Bank;K-1042;'=1\+1;/);
    for (const p of ['dinero', 'economic']) assert.ok(!cp(lav(p, POSTER, KONTI, 1).indhold).includes('Søren'));
    assert.ok(!lav('billy', POSTER, KONTI, 1).indhold.includes('Søren'));
});

test('perioderne går hen over et årsskifte og skudår', () => {
    assert.deepEqual(periode('sidste', '2027-01-15'), { fra: '2026-12-01', til: '2026-12-31' });
    assert.deepEqual(periode('sidste', '2028-03-31'), { fra: '2028-02-01', til: '2028-02-29' });
    assert.deepEqual(periode('denne', '2026-12-28'), { fra: '2026-12-01', til: '2026-12-31' });
    assert.deepEqual(periode('iaar', '2026-12-28'), { fra: '2026-01-01', til: '2026-12-31' });
    assert.deepEqual(periode('sidsteaar', '2026-12-28'), { fra: '2025-01-01', til: '2025-12-31' });
});

test('kontonumre er kun tal; tomme må de gerne være', () => {
    assert.deepEqual(tolkKonti({ indtaegt: ' 10 00', bank: 55000 }), { konti: { indtaegt: '1000', mobilepay: '', bank: '55000', kontant: '' } });
    assert.ok(tolkKonti({ indtaegt: '=1' }).error);
    assert.ok(tolkKonti({ bank: '1234567890' }).error);
});
