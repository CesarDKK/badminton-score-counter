// Dokumenter til bestyrelse og udvalg (config/dokumenter.js): navne, filtyper og links
const test = require('node:test');
const assert = require('node:assert/strict');
const d = require('../../config/dokumenter');

test('filnavnet deles i navn og endelse, og kun kendte typer kommer ind', () => {
    assert.deepEqual(d.delNavn('Årsmøde  ø.v1.DOCX'), { navn: 'Årsmøde ø.v1', endelse: 'docx' });
    assert.deepEqual(d.delNavn('../../etc/a"b\n.pdf'), { navn: '.. .. etc a b', endelse: 'pdf' });
    assert.equal(d.delNavn('.pdf').navn, 'Uden navn');
    for (const n of ['a.html', 'a.exe', 'a.docm', 'a.svg', 'pdf', '', undefined, 'a.pdf.js']) assert.throws(() => d.delNavn(n), { status: 400 }, String(n));
});

test('indholdet skal passe med endelsen', () => {
    const b = (s) => Buffer.from(s, 'latin1');
    assert.ok(d.passer('pdf', b('%PDF-1.7')));
    assert.ok(d.passer('docx', b('PK\x03\x04....')));
    assert.ok(d.passer('xls', Buffer.from('d0cf11e0a1b11ae1', 'hex')));
    assert.ok(d.passer('txt', b('Dagsorden')));
    assert.ok(!d.passer('txt', b('a\x00b')));
    assert.ok(!d.passer('pdf', b('<script>')));
    assert.ok(!d.passer('docx', b('MZ')));
    assert.ok(!d.passer('txt', b('')));
    for (const [e, s] of [['mov', '\0\0\0\x14ftypqt  '], ['mov', '\0\0\0\x08wide'], ['mp4', '\0\0\0\x18ftypmp42'], ['webm', '\x1aE\xdf\xa3']]) assert.ok(d.passer(e, b(s)), e);
    for (const s of ['#EXTM3U\nhttp://x', 'ffconcat version 1.0', '<script>']) assert.ok(!d.passer('mp4', b(s)), s);
});

test('links: kun http og https', () => {
    assert.equal(d.tolkLink(' https://docs.google.com/x '), 'https://docs.google.com/x');
    for (const l of ['javascript:alert(1)', 'data:text/html,x', 'docs.google.com', '', 'https://a:b@c.dk', 'https://a.dk/' + 'x'.repeat(1000)]) assert.throws(() => d.tolkLink(l), { status: 400 }, l);
});

test('mapper og navne renses', () => {
    assert.equal(d.tolkMappe('  Øko/nomi '), 'Øko nomi');
    assert.throws(() => d.tolkMappe(null), { status: 400 });
    assert.throws(() => d.tolkMappe('x'.repeat(61)), { status: 400 });
    assert.throws(() => d.tolkNavn('  ', 60, 'et navn'), { status: 400 });
});

test('mapper i mapper: vejen, grenen, og hvad der er slettet', () => {
    // Referater(1) > 2026(2) > Bilag(3); Gammelt(4, slettet) > 2019(5); 6 og 7 peger på hinanden
    const t = d.trae([[1, 0], [2, 1], [3, 2], [4, 0, 'x'], [5, 4], [6, 7], [7, 6]].map(([id, over, slettet = null]) => ({ id, over, slettet })));
    assert.deepEqual(t.vej(3).map(m => m.id), [1, 2, 3]);
    assert.deepEqual(t.gren(1), [1, 2, 3]);
    assert.deepEqual([0, 1, 3, 4, 5, 6, 99].map(t.findes), [true, true, true, false, false, false, false]);
    assert.equal(t.dybde(0), 0);
    for (const v of [-1, 1.5, 'x', {}]) assert.throws(() => d.tolkMappeId(v), { status: 400 });
    assert.equal(d.tolkMappeId(''), 0);
});
