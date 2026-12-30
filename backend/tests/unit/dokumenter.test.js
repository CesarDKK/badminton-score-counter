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
});

test('links: kun http og https', () => {
    assert.equal(d.tolkLink(' https://docs.google.com/x '), 'https://docs.google.com/x');
    for (const l of ['javascript:alert(1)', 'data:text/html,x', 'docs.google.com', '', 'https://a:b@c.dk', 'https://a.dk/' + 'x'.repeat(1000)]) assert.throws(() => d.tolkLink(l), { status: 400 }, l);
});

test('mapper og navne renses', () => {
    assert.equal(d.tolkMappe('  Øko/nomi '), 'Øko nomi');
    assert.equal(d.tolkMappe(null), '');
    assert.throws(() => d.tolkMappe('x'.repeat(61)), { status: 400 });
    assert.throws(() => d.tolkNavn('  ', 60, 'et navn'), { status: 400 });
});
