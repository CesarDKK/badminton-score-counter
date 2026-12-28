// Koblingen mellem medlemmer og spillere på badmintonplayer.dk (config/bpKobling.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const b = require('../../config/bpKobling');

const SPILLERE = [{ id: 11, navn: 'Anna Holm', aargange: ['U13'] }, { id: 12, navn: 'Anna Marie Holm' }, { id: 13, navn: 'Bo Holm' },
    { id: 14, navn: 'Søren Bøgh-Nielsen' }, { id: 15, navn: 'Søren Bøgh-Nielsen' }, { id: 'x', navn: 'Anna Holm' }];

test('navne sammenlignes uden store bogstaver, tegn og danske bogstaver', () => {
    assert.equal(b.navneNoegle(' Søren  BØGH-Nielsen '), 'soeren boegh nielsen');
    assert.equal(b.navneNoegle('André Åkesson'), 'andre aakesson');
    assert.equal(b.navneNoegle(null), '');
    assert.ok(b.ligner('Anna Holm', 'Anna Marie Holm'));
    assert.ok(!b.ligner('Anna Holm', 'Anne Holm') && !b.ligner('Anna', 'Anna'));
});

test('fødselsdatoen skrives som i spillernummeret', () => {
    assert.equal(b.ddmmyy('2015-05-03'), '030515');
    assert.equal(b.ddmmyy(''), null);
    assert.equal(b.ddmmyy('03-05-2015'), null);
});

test('kandidater: præcist navn først, mellemnavne som tvivl, og aldrig en spiller, der er optaget', () => {
    assert.deepEqual(b.kandidater('anna holm', SPILLERE, new Set()).map(k => [k.id, k.praecis]), [['11', true], ['12', false]]);
    assert.deepEqual(b.kandidater('Anna Holm', SPILLERE, new Set(['11'])).map(k => k.id), ['12']);
    assert.deepEqual(b.kandidater('Carl Holm', SPILLERE, new Set()), []);
    assert.deepEqual(b.kandidater('', SPILLERE, new Set()), []);
});

test('afgørelsen: kun præcis én med rigtigt navn og rigtig fødselsdato kobles af sig selv', () => {
    const k = (id, praecis, passer) => ({ id, praecis, passer });
    assert.deepEqual(b.afgoer([k('11', true, true), k('12', false, false)]), { auto: '11' });
    // To med samme navn og samme fødselsdato, eller en lignende, der også passer: tvivl
    assert.equal(b.afgoer([k('14', true, true), k('15', true, true)]).tvivl.length, 2);
    assert.equal(b.afgoer([k('11', true, true), k('12', false, true)]).tvivl.length, 2);
    // Uden fødselsdato, eller når datoen ikke kunne tjekkes: tvivl
    assert.ok(b.afgoer([k('11', true, undefined)]).tvivl);
    assert.ok(b.afgoer([k('11', true, null)]).tvivl);
    // Et lignende navn kobles aldrig af sig selv
    assert.ok(b.afgoer([k('12', false, true)]).tvivl);
    // En anden fødselsdato er en anden person
    assert.equal(b.afgoer([k('11', true, false)]), null);
    assert.equal(b.afgoer([]), null);
});
