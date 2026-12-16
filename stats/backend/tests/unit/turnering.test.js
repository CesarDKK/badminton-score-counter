/**
 * Individuelle turneringer (turnering.js): læsning af sæsonplan og kampe, og
 * udledning af 1., 2. og 3. pladsen. Alle navne er opdigtede.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../turnering');

const spiller = (id, navn, klub) => `<a href='http://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#${id}' title='Vis spiller'  >${navn}</a>, ${klub}<br />`;
const kamp = (nr, a, b, resultat, vinder = 0) => `<tr><td class='matchtime'>${nr}</td><td class='player${vinder === 0 ? ' winner' : ''}'>${a}</td><td class='sep'>-</td><td class='player${vinder === 1 ? ' winner' : ''}'>${b}</td><td class='result'>${resultat}</td><td class='matchtime'></td></tr>`;
const runde = (navn) => `<tr class='headrow'><td colspan='6'>${navn} - <a href='#' onclick="return TournamentResults.SelectEvent('9','77','0','0','116','0','0');">Se spilletr&#230;</a></td></tr>`;
const side = (indhold) => `<select><option value="0" selected="selected">(V&#230;lg klub)</option><option value="1095">Testby</option><option value="2">Andenby</option></select>
<div class='tabscontainer'><div class='smallTabSelected'><a href='#' onclick="return TournamentResults.SelectEvent('9','77','0','0','0','0','0');">Herresingle</a></div><div class='smallTab'><a href='#' onclick="return TournamentResults.SelectEvent('9','78','0','0','0','0','0');">Damedouble</a></div><div class='smallTab'><a href='#' onclick="return TournamentResults.SelectEvent('9','-1','0','0','1','0','0');">N&#230;ste kampe</a></div></div>
<table class='matchlist'>${indhold}</table>`;

const A = spiller(1, 'Anna Test', 'Testby'), B = spiller(2, 'Bo Prøve', 'Andenby'), C = spiller(3, 'Cille Eksempel', 'Testby'), D = spiller(4, 'Dan Opdigtet', 'Andenby');

test('sæsonplan: turneringer og antal sider', () => {
    const html = `<table><tr class='row' onclick='return SelectTournament(100, 900);' ><td class='select'><a>V&#230;lg</a></td><td class='week'>33</td><td class='title'>Testby &#197;ben</td><td class='classlist'><table class='classtable' ><tr><td class='classnames'>U13&nbsp;A</td></tr></table></td></tr>`
        + `<tr class='row alt' onclick='return SelectTournament(101, 905);' ><td class='week'>34</td><td class='title'>Andenby Cup</td><td class='classlist'></td></tr></table><br /><a onclick='SeasonPlan.ShowPage(1);'>2</a><a onclick='SeasonPlan.ShowPage(2);'>3</a>`;
    const p = T.parseSeasonPlan(html);
    assert.deepEqual(p.turneringer.map((t) => [t.turneringId, t.klasseId, t.titel, t.uge]), [['100', '900', 'Testby Åben', '33'], ['101', '905', 'Andenby Cup', '34']]);
    assert.equal(p.sider, 3);
    assert.equal(T.parseSeasonPlan('<table></table>').sider, 1);
});

test('turneringens hoved: titel, nummer, datoer og rækker', () => {
    const html = `<h2>28-11-2026 Testby &#197;ben </h2><table><tr><td class='label'>Turneringsnummer:&nbsp;</td><td>S000123</td></tr><tr><td class='label'>Dato:&nbsp;</td><td>l&#248; 28-11-2026 til s&#248; 29-11-2026</td></tr></table>
<select class="selectbox" ><option value="900" ><h2>U13 A</h2></option><option value="901" selected='selected'><h2>U15 M</h2></option></select>`;
    assert.deepEqual(T.parseClassInfo(html), {
        titel: 'Testby Åben', nummer: 'S000123', fra: '2026-11-28', til: '2026-11-29',
        klasser: [{ id: '900', navn: 'U13 A', valgt: false }, { id: '901', navn: 'U15 M', valgt: true }]
    });
});

test('kampe: klubber, kategorier, runder, seedning og double', () => {
    const e = T.parseEvent(side(runde('Finale') + kamp(10, '(1) ' + A + C, B + D, '15/7,15/9') + runde('Pulje 1') + kamp('', A, B, 'W.O.', 1)));
    assert.deepEqual(e.klubber, [{ id: '1095', navn: 'Testby' }, { id: '2', navn: 'Andenby' }]);
    assert.deepEqual(e.events, [{ id: '77', navn: 'Herresingle' }, { id: '78', navn: 'Damedouble' }]);
    assert.equal(e.valgt, '77');
    assert.deepEqual(e.runder.map((r) => [r.navn, r.kampe.length]), [['Finale', 1], ['Pulje 1', 1]]);
    const f = e.runder[0].kampe[0];
    assert.deepEqual(f.sider[0], { vinder: true, spillere: [{ id: '1', navn: 'Anna Test', klub: 'Testby' }, { id: '3', navn: 'Cille Eksempel', klub: 'Testby' }] });
    assert.equal(f.sider[1].vinder, false);
    assert.equal(e.runder[1].kampe[0].sider[1].vinder, true);
});

test('placering: finale giver 1 og 2, begge semifinaletabere er nr. 3', () => {
    const E = spiller(5, 'Eva Fiktiv', 'Testby'), F = spiller(6, 'Finn Påhit', 'Andenby');
    const e = T.parseEvent(side(runde('Finale') + kamp(1, A, B, '15/1,15/2', 1) + runde('Semifinaler') + kamp(2, A, E, '15/3,15/4') + kamp(3, F, B, '15/5,15/6', 1)
        + runde('Pulje 1') + kamp('', A, F, '15/1,15/1')));
    const r = T.placeringer(e.runder);
    assert.equal(r.grund, '');
    assert.deepEqual(r.pladser.map((p) => [p.plads, p.spillere[0].navn]), [[1, 'Bo Prøve'], [2, 'Anna Test'], [3, 'Eva Fiktiv'], [3, 'Finn Påhit']]);
});

test('seedningen foran navnet hører ikke med til navnet', () => {
    const seedet = spiller(7, '(3/4) Gry Seedet', 'Testby');
    const e = T.parseEvent(side(runde('Finale') + kamp(1, seedet, spiller(8, '(1) Hans Topseedet', 'Andenby'), '15/1,15/2')));
    assert.deepEqual(e.runder[0].kampe[0].sider.map((s) => s.spillere[0].navn), ['Gry Seedet', 'Hans Topseedet']);
    assert.equal(T.udenSeedning('(5/8) Ib Test'), 'Ib Test');
    assert.equal(T.udenSeedning('Ib (junior) Test'), 'Ib (junior) Test');
});

test('placering: finalen er ikke spillet endnu', () => {
    const tom = `<tr><td class='matchtime'>1</td><td class='player'>${A}</td><td class='sep'>-</td><td class='player'>${B}</td><td class='result'></td><td class='matchtime'></td></tr>`;
    assert.equal(T.placeringer(T.parseEvent(side(runde('Finale') + tom)).runder).grund, 'finalen er ikke spillet');
    assert.equal(T.placeringer([]).grund, 'ingen kampe');
});

test('placering: én pulje afgøres på vundne kampe, så sæt', () => {
    const e = T.parseEvent(side(runde('Pulje 1') + kamp('', A, B, '15/7,15/8') + kamp('', A, C, '15/7,12/15,15/9') + kamp('', C, B, '15/7,15/8')));
    assert.deepEqual(T.placeringer(e.runder).pladser.map((p) => [p.plads, p.spillere[0].id]), [[1, '1'], [2, '3'], [3, '2']]);
});

test('puljestilling fra badmintonplayer: nr. 1-3, kun når alle har spillet lige mange', () => {
    const c = (t) => `<td style='text-align: center'>${t}</td>`;
    const r = (nr, hvem, p, k, vt) => `<tr><td>${nr}</td><td class='player winner'>${hvem}</td>${c(p)}${c(k)}${c(vt)}${c('4-0')}${c('62-44')}</tr>`;
    const tabel = (raekker) => `<table class='matchlist'><tr><td>Pulje 2</td></tr></table><table class='matchlistpulje'>
<tr class='headrow'><td>Nr.</td><td>Spiller</td>${c('P')}${c('K')}${c('VT')}${c('S')}${c('B')}</tr>${raekker}</table>`;
    const s = T.parsePuljeStilling(tabel(r(1, C, 4, 2, '2-0') + r(2, A + D, 2, 2, '1-1') + r(3, B, 0, 2, '0-2')));
    assert.deepEqual(s.map((x) => [x.nr, x.spillere.length, x.point, x.kampe, x.vundet, x.tabt]), [[1, 1, 4, 2, 2, 0], [2, 2, 2, 2, 1, 1], [3, 1, 0, 2, 0, 2]]);
    assert.deepEqual(T.pladserFraStilling(s).pladser.map((p) => [p.plads, p.spillere[0].id]), [[1, '3'], [2, '1'], [3, '2']]);

    const ulige = T.parsePuljeStilling(tabel(r(1, C, 4, 2, '2-0') + r(2, A, 2, 1, '1-0') + r(3, B, 0, 1, '0-1')));
    assert.match(T.pladserFraStilling(ulige).grund, /færre kampe/);
    // En, der har trukket sig længere nede, ændrer ikke toppen
    const afbud = T.parsePuljeStilling(tabel(r(1, C, 4, 2, '2-0') + r(2, A, 2, 2, '1-1') + r(3, B, 2, 2, '1-1') + r(4, D, 0, 0, '0-0')));
    assert.deepEqual(T.pladserFraStilling(afbud).pladser.map((p) => p.plads), [1, 2, 3]);
    assert.match(T.pladserFraStilling(T.parsePuljeStilling(tabel(`<tr><td colspan='6'>Der er desværre ingen data</td></tr>`))).grund, /ingen puljestilling/);
    assert.equal(T.puljeNr('Pulje 12'), 12);
    assert.equal(T.puljeNr('Finale'), 0);
});

test('placering: ufærdig pulje og flere puljer uden finale kan ikke afgøres', () => {
    const ufaerdig = T.parseEvent(side(runde('Pulje 1') + kamp('', A, B, '15/7,15/8') + kamp('', A, C, '15/7,15/9')));
    assert.match(T.placeringer(ufaerdig.runder).grund, /ikke færdigspillet/);
    const flere = T.parseEvent(side(runde('Pulje 1') + kamp('', A, B, '15/7,15/8') + runde('Pulje 2') + kamp('', C, D, '15/7,15/9')));
    assert.equal(T.placeringer(flere.runder).grund, 'flere puljer uden finale');
});
