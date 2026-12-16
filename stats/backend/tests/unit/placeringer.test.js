/**
 * Placeringsudtrækket (placeringer.js): hvad der hentes, hvad der genbruges, og
 * hvordan en klubs rækker findes i de gemte turneringer. badmintonplayer er
 * skiftet ud med faste svar, og alle navne er opdigtede.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.PLACERINGER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'placeringer-'));
const bp = require('../../badmintonplayer');
const placeringer = require('../../placeringer');

const spiller = (id, navn, klub) => `<a href='http://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#${id}' title='Vis spiller'  >${navn}</a>, ${klub}<br />`;
const kamp = (a, b, resultat = '15/7,15/8') => `<tr><td class='matchtime'></td><td class='player winner'>${a}</td><td class='sep'>-</td><td class='player'>${b}</td><td class='result'>${resultat}</td><td class='matchtime'></td></tr>`;
const runde = (navn) => `<tr class='headrow'><td colspan='6'>${navn} - <a href='#'>Se</a></td></tr>`;
const fane = (klasse, id, navn, valgt) => `<div class='smallTab${valgt ? 'Selected' : ''}'><a href='#' onclick="return TournamentResults.SelectEvent('${klasse}','${id}','0','0','0','0','0');">${navn}</a></div>`;
const side = (klasse, valgt, klubber, indhold) => `<select><option value="0">(klub)</option>${klubber.map(([id, n]) => `<option value="${id}">${n}</option>`).join('')}</select>
<div class='tabscontainer'>${fane(klasse, '71', 'Herresingle', valgt === '71')}${fane(klasse, '72', 'Damesingle', valgt === '72')}</div><table class='matchlist'>${indhold}</table>`;
const hoved = (dato) => `<h2>${dato} Testby Åben</h2><table><tr><td class='label'>Turneringsnummer:</td><td>T-1</td></tr><tr><td class='label'>Dato:</td><td>${dato}</td></tr></table>
<select><option value="900" selected="selected">U13 A</option><option value="901">U13 B</option><option value="902">SEN+40 A</option></select>`;
const stilling = (raekker) => `<table class='matchlistpulje'><tr class='headrow'><td>Nr.</td><td>Spiller</td></tr>${raekker.map(([nr, hvem, k]) =>
    `<tr><td>${nr}</td><td class='player winner'>${hvem}</td><td>2</td><td>${k}</td><td>1-1</td><td>2-2</td><td>30-30</td></tr>`).join('')}</table>`;

const A = spiller(1, 'Anna Test', 'Testby'), B = spiller(2, 'Bo Prøve', 'Andenby'), C = spiller(3, 'Cille Eksempel', 'Testby'), D = spiller(4, 'Dan Opdigtet', 'Tredjeby');
const TO = [['1095', 'Testby'], ['2', 'Andenby']];

// Faste svar: U13 A har Testby med (finale i herresingle, to puljer uden finale i damesingle), U13 B har ikke
let kald = [];
const svar = {
    '900|0|0': side('900', '71', TO, runde('Finale') + kamp(A, B) + runde('Semifinaler') + kamp(A, C) + kamp(B, D)),
    '900|72|0': side('900', '72', TO, runde('Pulje 1') + kamp(A, B) + kamp(B, C) + runde('Pulje 2') + kamp(D, B)),
    '900|72|1': stilling([[1, B, 2], [2, A, 2], [3, C, 2]]),
    '900|72|2': stilling([[1, D, 1], [1, B, 1]]),
    '901|0|0': side('901', '71', [['2', 'Andenby'], ['3', 'Tredjeby']], runde('Pulje 1') + kamp(B, D) + runde('Pulje 2') + kamp(D, B)),
    '901|71|1': stilling([[1, B, 1], [2, D, 1]]),
    '901|71|2': stilling([[1, D, 1], [2, B, 1]]),
    '901|72|0': side('901', '72', [['2', 'Andenby'], ['3', 'Tredjeby']], '')
};
svar['901|71|0'] = svar['901|0|0'];
bp.tournamentMatches = async (klasse, event = '0', pulje = 0) => {
    const n = `${klasse}|${event}|${pulje}`;
    kald.push(n);
    if (!(n in svar)) throw new Error('uventet kald ' + n);
    return { html: svar[n], classInfo: hoved('01-09-2026') };
};
const T1 = { turneringId: '100', klasseId: '900', titel: 'Testby Åben' };

test('første klub: rækkernes klublister hentes, kategorier kun i rækker med klubben', async () => {
    const t = await placeringer.hentTurnering(T1, '1095', '2026-12-01');
    // Veteranrækken (902) hentes slet ikke; U13 B kun for klublisten; puljestillinger kun i U13 A
    assert.deepEqual(kald, ['900|0|0', '901|0|0', '900|72|0', '900|72|1', '900|72|2']);
    assert.equal(t.faerdig, true);
    const r = placeringer.individuelleRaekker([t], '1095');
    assert.deepEqual(r.pladser.map((p) => [p.kategori, p.plads, p.grundlag, p.spiller]), [
        ['Damesingle', 2, 'Pulje 1 af 2', 'Anna Test'], ['Damesingle', 3, 'Pulje 1 af 2', 'Cille Eksempel'],
        ['Herresingle', 1, '', 'Anna Test'], ['Herresingle', 3, '', 'Cille Eksempel']
    ]);
    // Pulje 2 har delt førsteplads, men ingen fra Testby spillede i den
    assert.deepEqual(r.uafgjort, []);
    assert.equal(r.medKlub, 1);
    assert.equal(r.pladser[0].turnering, 'Testby Åben');
    assert.equal(r.pladser[0].dato, '2026-09-01');
});

test('samme turnering igen koster ingen opslag; en ny klub henter kun det, der mangler', async () => {
    kald = [];
    await placeringer.hentTurnering(T1, '1095', '2026-12-01');
    const t = await placeringer.hentTurnering(T1, '2', '2026-12-01');
    // Andenby er også i U13 B: dens første kategori manglede puljestillinger, og den anden var aldrig hentet.
    // U13 A, som Testby allerede har hentet, koster ingenting
    assert.deepEqual(kald, ['901|71|0', '901|71|1', '901|71|2', '901|72|0']);
    kald = [];
    await placeringer.hentTurnering(T1, '2', '2026-12-01');
    assert.deepEqual(kald, []);
    const r = placeringer.individuelleRaekker([t], '2');
    assert.deepEqual(r.pladser.filter((p) => p.raekke === 'U13 A').map((p) => [p.kategori, p.plads, p.spiller]), [['Damesingle', 1, 'Bo Prøve'], ['Herresingle', 2, 'Bo Prøve']]);
    assert.deepEqual(r.uafgjort.filter((u) => u.raekke === 'U13 A').map((u) => u.grund), ['Pulje 2 af 2: puljestillingen har delte eller manglende placeringer']);
});

test('en turnering, der ikke er en uge gammel, hentes forfra', async () => {
    kald = [];
    const t = await placeringer.hentTurnering({ ...T1, turneringId: '101' }, '1095', '2026-09-03');
    assert.equal(t.faerdig, false);
    const foer = kald.length;
    await placeringer.hentTurnering({ ...T1, turneringId: '101' }, '1095', '2026-09-03');
    assert.equal(kald.length, foer * 2);
});

test('perioden skal være afviklet, højst godt et år, og i rigtig rækkefølge', () => {
    assert.equal(placeringer.periodeFejl('2026-08-01', '2026-12-01', '2026-12-16'), '');
    assert.match(placeringer.periodeFejl('2026-12-01', '2026-08-01', '2026-12-16'), /før til-datoen/);
    assert.match(placeringer.periodeFejl('2026-08-01', '2026-12-31', '2026-12-16'), /efter i dag/);
    assert.match(placeringer.periodeFejl('2024-08-01', '2026-12-01', '2026-12-16'), /højst/);
    assert.match(placeringer.periodeFejl('1. august', '2026-12-01', '2026-12-16'), /Vælg/);
    assert.equal(placeringer.saesonFor('2026-08-01'), 2026);
    assert.equal(placeringer.saesonFor('2027-03-01'), 2026);
    assert.equal(placeringer.medRaekke('SEN+40 A'), false);
    assert.equal(placeringer.medRaekke('U13 A'), true);
});

test('et udtræk gemmes, kan findes igen, bliver til et Excel-ark og kan slettes', async () => {
    const r = {
        klubId: '1095', klubNavn: 'Testby', fra: '2026-08-01', til: '2026-12-01', lavet: '2026-12-01T10:00:00.000Z',
        pladser: [{ dato: '2026-09-01', turnering: 'Testby Åben', nummer: 'T-1', raekke: 'U13 A', kategori: 'Herresingle', plads: 1, grundlag: '', spiller: 'Anna Test', makker: '', makkerKlub: '' }],
        uafgjort: [], hold: [{ dato: '2026-11-01', hold: 'Testby 1', aargang: 'U13', raekke: 'U13 A pulje 1', plads: 2, antalHold: 4, kampe: 3, vundne: 2, point: 7, spillere: [{ navn: 'Anna Test', kampe: 3 }] }],
        antal: { turneringer: 1, medKlub: 1, fejlede: 0 }
    };
    const gemt = placeringer.gemResultat(r);
    assert.equal(gemt.id, '1095-20260801-20261201');
    assert.deepEqual(placeringer.listeResultater().map((x) => [x.id, x.placeringer, x.hold]), [[gemt.id, 1, 1]]);
    assert.equal(placeringer.laesResultat('../../etc/passwd'), null);
    assert.equal(placeringer.filnavn(r), 'placeringer-testby-2026-08-01-til-2026-12-01.xlsx');

    const ExcelJS = require('exceljs');
    const bog = new ExcelJS.Workbook();
    await bog.xlsx.load(await placeringer.excel(placeringer.laesResultat(gemt.id)));
    assert.deepEqual(bog.worksheets.map((a) => a.name), ['Individuelt', 'Holdturnering', 'Ikke afgjort', 'Om udtrækket']);
    assert.equal(bog.getWorksheet('Individuelt').getRow(2).getCell(8).value, 'Anna Test');
    assert.equal(bog.getWorksheet('Holdturnering').getRow(2).getCell(10).value, 'Anna Test (3)');

    assert.equal(placeringer.sletResultat(gemt.id), true);
    assert.deepEqual(placeringer.listeResultater(), []);
});
