/**
 * Nej til billeder: hvem kan sige nej, og hvad gælder? (config/billeder.js)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../../config/billeder');
const { normaliser } = require('../../config/klubstyring');
const { BACKUP_TABLES } = require('../../config/klubBackup');

const IDAG = '2026-12-28';
const alma = { id: 1, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', mail: 'mette@example.dk', type: 'ungdom' };
const ida = { id: 2, fornavn: 'Ida', efternavn: 'Holm', foedselsdato: '2011-12-28', mail: '', type: 'ungdom' };
const mette = { id: 10, navn: 'Mette Holm', mail: 'mette@example.dk' };
const ole = { id: 11, navn: 'Ole Holm', mail: 'ole@example.dk' };
const idaLogin = { id: 12, navn: 'Ida Holm', mail: 'ida@example.dk' };
const r = (valg, login, som = 'familie') => ({ valg, som, login_id: login ? login.id : null });
const nej = (m, ...rk) => !!b.nej(m, rk, IDAG);
const kan = (l, m, ...rk) => { const k = b.kan(l, m, rk, IDAG); return [k.som, k.nej, k.ok]; };

test('uden et valg må klubben vise billeder; ét nej i familien er nok', () => {
    assert.equal(nej(alma), false);
    assert.equal(nej(alma, r('nej', mette)), true);
    assert.equal(nej(alma, r('nej', mette), r('ok', mette)), false);
});

test('er forældre uenige, gælder nej: kun den, der sagde nej, kan tage det tilbage', () => {
    assert.deepEqual(kan(ole, alma, r('nej', mette)), ['familie', true, false]);
    assert.deepEqual(kan(mette, alma, r('nej', mette)), ['familie', false, true]);
    assert.equal(nej(alma, r('nej', mette), r('nej', ole), r('ok', mette)), true);
    assert.equal(nej(alma, r('nej', mette), r('ok', ole)), true);
});

test('fra 15 år på dagen går ens eget valg forud for familiens', () => {
    assert.equal(b.under15(ida, '2026-12-27'), true);
    assert.equal(b.under15(ida, IDAG), false);
    assert.equal(b.under15({ foedselsdato: null, type: 'ungdom' }, IDAG), true);
    assert.equal(b.under15({ foedselsdato: null, type: 'senior' }, IDAG), false);
    assert.equal(nej(ida, r('nej', mette)), true, 'familiens nej gælder, til den unge selv vælger');
    assert.deepEqual(kan(idaLogin, ida, r('nej', mette)), ['selv', false, true]);
    assert.equal(nej(ida, r('nej', mette), r('ok', idaLogin, 'selv')), false);
    assert.equal(nej(ida, r('nej', idaLogin, 'selv'), r('ok', mette)), true);
    assert.deepEqual(kan(mette, ida, r('nej', idaLogin, 'selv')), ['familie', false, false]);
    assert.deepEqual(kan(idaLogin, alma), ['familie', true, false]);
});

test('en forælders mail på barnet gør ikke forælderen til barnet', () => {
    const viggo = { fornavn: 'Viggo', efternavn: 'Holm', mail: 'mette@example.dk' };
    assert.equal(b.erSelv(mette, viggo), false);
    assert.equal(b.erSelv(idaLogin, ida), true);
    assert.equal(b.erSelv({ navn: 'Sofie B.', mail: 'sofie@example.dk' }, { fornavn: 'Sofie', efternavn: 'Brandt', mail: 'Sofie@example.dk' }), true);
});

test('klubbens valg erstatter de tidligere, og et senere nej gælder', () => {
    assert.equal(nej(alma, r('nej', ole), r('ok', null, 'klub')), false);
    assert.equal(nej(alma, r('ok', null, 'klub'), r('nej', ole)), true);
    assert.equal(nej(alma, r('nej', null, 'klub'), r('ok', mette)), true);
});

test('delen kræver Min side; valgene er ikke i klubbens backup-fil; teksten kalder det ikke samtykke', () => {
    assert.deepEqual(normaliser({ aktiv: true, dele: ['billeder'] }).dele, ['medlemmer', 'minside', 'billeder']);
    assert.ok(!BACKUP_TABLES.includes('medlem_billedvalg'));
    const t = JSON.stringify(b.tekstFor('Klubben'));
    assert.doesNotMatch(t, /samtykke/i);
    for (const ord of [/portræt/, /sponsorer/, /når som helst/]) assert.match(t, ord);
});
