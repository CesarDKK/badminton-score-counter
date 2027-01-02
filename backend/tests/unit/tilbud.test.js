// Tilmelding efter aftale og tilbud om plads (config/tilbud.js): reglerne uden database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'opdigtet-til-testen';
const t = require('../../config/tilbud');
const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');
const IDAG = '2027-05-10';

test('tre slags tilmelding, og det gamle flueben læses stadig', () => {
    assert.equal(t.normaliserForm({ tilmelding_form: 'aftale' }), 'aftale');
    assert.equal(t.normaliserForm({ tilmelding_form: 'noget andet', tilmelding: true }), 'aaben');
    assert.equal(t.normaliserForm({ tilmelding: false }), 'lukket');
    assert.equal(t.normaliserForm({}), 'lukket');
});

test('holdets aldersgruppe: én gruppe eller et spænd', () => {
    assert.deepEqual(t.normaliserAlder({ alder_fra: '11', alder_til: '' }).value, { fra: 11, til: 11 });
    assert.deepEqual(t.normaliserAlder({ alder_fra: 'U13', alder_til: 'u17' }).value, { fra: 13, til: 17 });
    assert.deepEqual(t.normaliserAlder({}).value, { fra: null, til: null });
    assert.ok(t.normaliserAlder({ alder_fra: 12 }).error);
    assert.ok(t.normaliserAlder({ alder_fra: 15, alder_til: 11 }).error);
    assert.equal(t.alderTekst({ alder_fra: 11, alder_til: 11 }), 'U11');
    assert.equal(t.alderTekst({ alder_fra: 13, alder_til: 17 }), 'U13 til U17');
    assert.equal(t.alderTekst({ alder_fra: null }), '');
});

test('alderen regnes i holdets sæson: ingen foreslås til et hold, de er blevet for gamle til', () => {
    const u11 = { alder_fra: 11, alder_til: 11 };
    // Født i 2016: U11 i sæsonen 2026/27 og U13 i 2027/28 (årgangen skifter 1. juli)
    const nu = t.gruppeISaeson('2016-03-04', { saeson_start: '2026-08-15' });
    const naeste = t.gruppeISaeson('2016-03-04', { saeson_start: '2027-08-15' });
    assert.notEqual(nu, naeste, 'spilleren rykker op til næste sæson');
    const hold = (start, fra, til) => ({ saeson_start: start, alder_fra: fra, alder_til: til });
    const iAar = Number(nu.slice(1)), tilAar = Number(naeste.slice(1));
    assert.equal(t.alderPasser(hold('2026-08-15', iAar, iAar), '2016-03-04').passer, true);
    assert.deepEqual(t.alderPasser(hold('2027-08-15', iAar, iAar), '2016-03-04'), { passer: false, grund: 'gammel', gruppe: naeste });
    assert.equal(t.alderPasser(hold('2027-08-15', tilAar, tilAar), '2016-03-04').passer, true);
    assert.equal(t.alderPasser(hold('2026-08-15', 17, 19), '2016-03-04').grund, 'ung');
    assert.equal(t.alderPasser(hold('2026-08-15', 17, 19), '1980-01-01').grund, 'gammel', 'en senior er for gammel til et ungdomshold');
    // Kan ikke afgøres: holdet har ingen aldersgruppe, eller fødselsdatoen mangler
    assert.equal(t.alderPasser({ saeson_start: '2026-08-15', alder_fra: null }, '2016-03-04').passer, null);
    assert.equal(t.alderPasser({ saeson_start: '2026-08-15', ...u11 }, null).passer, null);
});

test('under 18: kun en voksen kan sige ja', () => {
    assert.equal(t.under18('2009-05-11', IDAG), true, 'fylder 18 i morgen');
    assert.equal(t.under18('2009-05-10', IDAG), false, 'fylder 18 i dag');
    assert.equal(t.under18(null, IDAG), false);
});

test('fristen: fra i dag og højst 120 dage frem; tom giver en uge', () => {
    assert.equal(t.normaliserFrist('', IDAG).value, '2027-05-17');
    assert.equal(t.normaliserFrist('2027-05-10', IDAG).value, '2027-05-10');
    assert.ok(t.normaliserFrist('2027-05-09', IDAG).error);
    assert.ok(t.normaliserFrist('2028-01-01', IDAG).error);
    assert.ok(t.normaliserFrist('snart', IDAG).error);
});

test('en forespørgsel: navn, fødselsdato og mail kræves, og en voksen skal stå bag et barn', () => {
    const f = (ekstra = {}) => t.normaliserForespoergsel({ fornavn: ' Noah ', efternavn: 'Holm', foedselsdato: '2017-02-03', kontakt_navn: 'Mette Holm', mail: ' Mette@Example.DK ', telefon: '20 11 22 33', spillet_foer: true, besked: 'Har spillet et år', ...ekstra }, IDAG);
    const v = f().value;
    assert.deepEqual([v.fornavn, v.mail, v.spillet_foer, v.foedselsdato], ['Noah', 'mette@example.dk', true, '2017-02-03']);
    for (const d of [{ foedselsdato: '' }, { efternavn: '' }, { mail: 'ikke en mail' }, { telefon: 'ring bare' }, { kontakt_navn: '' }, { besked: 'x'.repeat(501) }]) assert.ok(f(d).error, JSON.stringify(d));
    assert.ok(f({ foedselsdato: '1990-01-01', kontakt_navn: '' }).value, 'en voksen spørger for sig selv');
    assert.equal(f({ spillet_foer: 'ja' }).value.spillet_foer, false, 'kun et rigtigt flueben tæller');
});

test('koden i linket: kun et aftryk gemmes, og det gælder kun i den klub', () => {
    const kode = t.nyKode();
    assert.match(kode, /^[A-Za-z0-9_-]{32}$/);
    assert.deepEqual(t.laesNoegle(`12.${kode}`), { id: 12, kode });
    for (const d of ['', '12', `12.${kode}<script>`, `x.${kode}`, '12.kort']) assert.equal(t.laesNoegle(d), null, d);
    const a = t.kodeAftryk('lyngby', kode);
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.ok(!a.includes(kode));
    assert.ok(t.sammeAftryk(a, t.kodeAftryk('lyngby', kode)));
    assert.ok(!t.sammeAftryk(a, t.kodeAftryk('naboklub', kode)));
    assert.ok(!t.sammeAftryk(a, 'kort'));
});

test('svar: et medlem kan stoppe, en ny kan sige nej; efter fristen kan der ikke svares', () => {
    assert.deepEqual(t.muligeSvar({ medlem_id: 5 }), ['ja', 'andet', 'stop']);
    assert.deepEqual(t.muligeSvar({ medlem_id: null, forespoergsel_id: 3 }), ['ja', 'andet', 'nej']);
    assert.equal(t.kanSvares({ status: 'aabent', frist: IDAG }, IDAG), true);
    assert.equal(t.kanSvares({ status: 'andet', frist: IDAG }, IDAG), true, 'et svar kan ændres til ja inden fristen');
    assert.equal(t.kanSvares({ status: 'aabent', frist: '2027-05-09' }, IDAG), false);
    for (const status of ['ja', 'trukket', 'udloebet']) assert.equal(t.kanSvares({ status, frist: IDAG }, IDAG), false, status);
});

test('mailen med tilbuddet: hold, pris, frist og et link, og at kontingentet først opstår ved ja', () => {
    const m = t.tilbudMail({ klub: 'Testklubben', spiller: 'Noah Holm', link: 'https://x.test/plads.html?t=1.abc',
        t: { hold_navn: 'U11', tid_tekst: 'Tirsdag 16.00–17.30', pris: 1200, frist: '2027-06-01' } });
    assert.equal(m.emne, 'Testklubben: Tilbud om plads til Noah Holm');
    for (const del of ['Hold: U11', 'Træning: Tirsdag 16.00–17.30', 'Pris: 1.200 kr. for sæsonen', 'Svar senest: 1. juni 2027', 'https://x.test/plads.html?t=1.abc', 'først, når I siger ja']) assert.ok(m.tekst.includes(del), del);
    const gratis = t.tilbudMail({ klub: 'K', spiller: 'A', link: 'l', paamindelse: true, t: { hold_navn: 'H', tid_tekst: '', pris: 0, frist: '2027-06-01' } });
    assert.match(gratis.emne, /Husk at svare/);
    assert.ok(!gratis.tekst.includes('Pris'));
    assert.ok(!t.klubMail({ klub: 'K', f: { fornavn: 'Noah', efternavn: 'Holm', hold_navn: 'U11', besked: '' }, alder: 'U11', link: 'l' }).tekst.includes('undefined'));
});

test('et tilbud er ikke en plads: det giver intet kontingent, men tæller som optaget', () => {
    const regler = laes('backend/config/tilbud.js');
    assert.match(regler, /status = 'aabent' AND frist >= \?/);
    // Kontingentet opstår af pladser (routes/betaling.js): tilbud må aldrig skrives som en plads, før der er sagt ja
    const ruter = laes('backend/routes/tilbud.js');
    assert.doesNotMatch(ruter, /INSERT INTO traeningshold_medlemmer/);
    assert.match(regler, /if \(s === 'ja'\) \{[\s\S]*INSERT INTO traeningshold_medlemmer/);
    // Linket i mailen svarer ikke af sig selv: svaret er en POST
    const plads = laes('backend/routes/plads.js');
    assert.match(plads, /router\.post\('\/tilbud\/svar'/);
    assert.doesNotMatch(plads, /router\.get\([^)]*svar/);
});

test('siderne: svarsiden findes, og holdets side kan spørge om plads', () => {
    assert.match(laes('frontend/plads.html'), /plads\.js\?v=\d+/);
    assert.match(laes('frontend/plads.html'), /name="referrer" content="no-referrer"/, 'koden i linket sendes ikke videre');
    assert.match(laes('frontend/hold.js'), /\/api\/plads\/spoerg/);
    assert.match(laes('frontend/minside.js'), /\/tilbud\/svar/);
    assert.match(laes('frontend/traeningshold.html'), /name="tilmelding_form"/);
});

test('erBarn: et barn er logget ind, når loginnets navn er et af familiens medlemmer under 18', () => {
    const barn = { fornavn: 'Alma', efternavn: 'Holm', mail: 'mor@example.dk', foedselsdato: '2015-01-01' };
    const mor = { fornavn: 'Mette', efternavn: 'Holm', mail: 'mor@example.dk', foedselsdato: '1985-01-01' };
    assert.equal(t.erBarn({ mail: 'mor@example.dk', navn: 'Mette Holm' }, [barn, mor], IDAG), false, 'mor med sin mail på barnet');
    assert.equal(t.erBarn({ mail: 'mor@example.dk', navn: '' }, [barn, mor], IDAG), false, 'intet navn på loginnet');
    assert.equal(t.erBarn({ mail: 'mor@example.dk', navn: 'Alma Holm' }, [barn, mor], IDAG), true, 'barnet selv');
    assert.equal(t.erBarn({ mail: 'alma@example.dk', navn: 'Alma Holm' }, [barn, mor], IDAG), true, 'barnet med en anden mail: navnet er nok');
    assert.equal(t.erBarn({ mail: 'mor@example.dk', navn: 'Alma Holm' }, [{ ...barn, foedselsdato: '1990-01-01' }], IDAG), false, 'voksen');
});
