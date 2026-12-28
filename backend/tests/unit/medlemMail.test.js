const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'enhedstest-opdigtet-hemmelighed-0123456789';
const mm = require('../../config/medlemMail');

test('modtagere: alle, hold eller udvalgte — og et tomt valg afvises', () => {
    assert.deepEqual(mm.tolkModtagere({ til: 'hold', hold: [3, '3', 0, 'x', 5], venteliste: true, medlemmer: [9] }).value,
        { til: 'hold', hold: [3, 5], venteliste: true, medlemmer: [], nyhedsbrev: false });
    for (const b of [undefined, {}, { til: 'hold', hold: [] }, { til: 'valgte', medlemmer: ['a'] }, { til: 'alt' }]) assert.ok(mm.tolkModtagere(b).error, JSON.stringify(b));
});

test('listen over sendte mails nævner hold, men aldrig medlemmer', () => {
    assert.equal(mm.modtagerNavn({ til: 'valgte', medlemmer: [1] }, []), '1 medlem');
    assert.equal(mm.modtagerNavn({ til: 'hold' }, ['U9', 'U11', 'U13']), 'U9, U11 og U13');
    assert.equal(mm.modtagerNavn({ til: 'hold' }, ['U9']), 'U9');
    assert.equal(mm.modtagerNavn({ til: 'hold' }, Array(9).fill('Et ret langt holdnavn')), '9 hold');
});

test('afmeld-koden kan kun læses for klubben selv, og viser ikke adressen', () => {
    const k = mm.lavAfmeldKode('klub_a', 'mor@example.dk');
    assert.match(k, /^[\w.-]+$/);
    assert.ok(!Buffer.from(k, 'base64').toString().includes('mor@'));
    assert.equal(mm.laesAfmeldKode('klub_a', k), 'mor@example.dk');
    assert.equal(mm.laesAfmeldKode('klub_b', k), null);
    for (const d of ['', 'x', k.slice(0, -4), null, 'a'.repeat(700)]) assert.equal(mm.laesAfmeldKode('klub_a', d), null);
});
