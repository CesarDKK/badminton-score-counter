/**
 * Spillerprofil: parsning af GetPlayerProfile og diskcachen.
 * Markup'en er syntetisk, men følger badmintonplayers struktur — bl.a. at
 * rækkerne i ranglistetabellen ikke lukkes (<tr>…<tr>…), og at siden også
 * indeholder tilknyttede brugerkonti, som IKKE må komme med ud.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'profil-test-'));
const SP = require('../../spillerprofil');

const HTML = `
<h2>Tilknyttede brugerkonti</h2>
<table class='playerprofileuserlist'>
<tr><td>Forælder Et</td><td><a href='/DBF/Bruger/VisProfil/?userid=1'>Profil</a></td><td><a href='/DBF/Bruger/SendBesked/?touserid=1'>Send besked</a></td></tr>
</table>
<h2>Klub</h2>Testby<br />
<h2>Ranglister</h2>
<table>
<tr><td><h3>Tilmeldingsniveau ved s&#230;sonstart:
&nbsp;</h3></td><td><h3>1639</h3></td></tr>
</table><br />
<table>
<tr><td><h3>Tilmeldingsniveau ved LMU:
&nbsp;</h3></td><td><h3>U14 M</h3></td></tr>
</table><br />
<table class='GridView' >
<tr><th>Rangliste</th><th></th><th>R&#230;kke</th><th style='text-align:right;'>Point</th><th style='text-align:right;'>Kampe</th><th style='text-align:right;'>Placering</th><tr><td><a href='/DBF/Ranglister/#287'>Tilmeldingsniveau</a></td><td></td><td>U15 M</td><tr><td><a href='/DBF/Ranglister/#288'>Rangliste Single</a></td><td></td><td>U15 M</td><td style='text-align:right;'><a href='#' onclick='return ShowRankingListPoints(2026, 42, 288, 1);'>1744</a></td><td style='text-align:right;'><a href='#'>77</a></td><td style='text-align:right;'>3790</td></tr><tr><td><a href='/DBF/Ranglister/#289'>Rangliste Double</a></td><td></td><td>U15 M</td><td style='text-align:right;'><a href='#'>1605</a></td><td style='text-align:right;'><a href='#'>70</a></td><td style='text-align:right;'>9240</td></tr><tr><td><a href='/DBF/Ranglister/#292'>Rangliste Mix</a></td><td></td><td>U15 M</td><td style='text-align:right;'><a href='#'>1365</a></td><td style='text-align:right;'><a href='#'>59</a></td><td style='text-align:right;'>5739</td></tr></table>
<h2>Holdkampe</h2>
<table class='GridView' >
<tr><th>Kampdato</th><th>R&#230;kke</th><th>Hold</th><th>Modstander</th></tr>
</table>`;

const SVAR = { playerid: 42, playernumber: '100101-01', playername: 'Test Spiller', clubid: 7, clubname: 'Testby', Html: HTML };

test('parseProfil: point, række og aldersgruppe', () => {
    assert.deepEqual(SP.parseProfil(SVAR), {
        id: '42', navn: 'Test Spiller', klub: 'Testby', klubId: '7',
        niveauStart: 1639, raekke: 'U15 M', alder: 'U15', bogstav: 'M',
        single: 1744, double: 1605, mix: 1365
    });
});

test('parseProfil: tilknyttede brugerkonti kommer ikke med', () => {
    assert.ok(!JSON.stringify(SP.parseProfil(SVAR)).includes('Forælder'));
});

test('parseProfil: spiller uden point og tomt svar', () => {
    const uden = SP.parseProfil({ ...SVAR, Html: '<h2>Ranglister</h2><h2>Spillerlicens</h2>Ingen' });
    assert.equal(uden.niveauStart, null);
    assert.equal(uden.single, null);
    assert.equal(uden.alder, null);
    assert.equal(SP.parseProfil({ playerid: 0, playername: '', Html: '' }), null);
    assert.equal(SP.parseProfil(null), null);
});

test('laesRaekke: lige årgange rundes op, senior genkendes', () => {
    assert.deepEqual(SP.laesRaekke('U14 M'), { alder: 'U15', bogstav: 'M' });
    assert.deepEqual(SP.laesRaekke('U9 D'), { alder: 'U9', bogstav: 'D' });
    assert.deepEqual(SP.laesRaekke('U17 A'), { alder: 'U17', bogstav: 'A' });
    assert.equal(SP.laesRaekke('SEN B').alder, 'SEN');
    assert.deepEqual(SP.laesRaekke(''), { alder: null, bogstav: null });
});

test('cache: skriv og læs — og kun gyldige id\'er', () => {
    SP.skriv('42', '2026', SP.parseProfil(SVAR));
    const c = SP.laes('42', '2026');
    assert.equal(c.frisk, true);
    assert.equal(c.profil.niveauStart, 1639);
    assert.equal(SP.laes('43', '2026'), null);
    assert.equal(SP.laes('../42', '2026'), null);
    assert.equal(SP.erId('12a'), false);
    assert.equal(SP.erSaeson('26'), false);
});

test('cache: en ukendt spiller gemmes som tom og er frisk kort tid', () => {
    SP.skriv('99', '2026', null);
    const c = SP.laes('99', '2026');
    assert.equal(c.profil, null);
    assert.equal(c.frisk, true);
});

test('medMix: U13 og yngre uden mixrække får doublepoint som mixpoint', () => {
    const { medMix } = require('../../spillerprofil');
    assert.deepEqual(medMix({ alder: 'U13', double: 1702, mix: null }), { alder: 'U13', double: 1702, mix: 1702, mixFraDouble: true });
    assert.equal(medMix({ alder: 'U11', double: 900 }).mix, 900);
    // U15 og ældre har deres egen mixrangliste, og en rigtig mixværdi røres ikke
    assert.equal(medMix({ alder: 'U15', double: 1500, mix: null }).mix, null);
    assert.equal(medMix({ alder: 'U13', double: 1500, mix: 1400 }).mix, 1400);
    assert.equal(medMix({ alder: 'U13', double: null, mix: null }).mix, null);
    assert.equal(medMix(null), null);
});

test('fødselsdatoen tjekkes mod spillernummeret uden at nummeret kommer med ud', async () => {
    assert.equal(SP.passerFoedt({ playernumber: '030515-02' }, '030515'), true);
    assert.equal(SP.passerFoedt({ playernumber: '030515-02' }, '040515'), false);
    assert.equal(SP.passerFoedt({ playernumber: '' }, '030515'), null);
    assert.equal(SP.passerFoedt({ playernumber: '030515-02' }, '3. maj'), null);
    assert.equal(await SP.foedtPasser('42', '2026', '030515', async () => ({ playernumber: '030515-02' })), true);
    assert.equal(await SP.foedtPasser('42', '2026', '030515', async () => { throw new Error('nede'); }), null);
    assert.equal(await SP.foedtPasser('abc', '2026', '030515', async () => ({ playernumber: '030515-02' })), null);
});
