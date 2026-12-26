// Pointloggen og dommersedlen (taeller-regler.js, config/dommerseddel.js, js/dommerseddel.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../taeller/regler');
const D = require('../../config/dommerseddel');
const V = require('../../../frontend/js/dommerseddel');

const T0 = 1800000000000;
const kamp = (o = {}) => R.nyKamp({ navne: { p1: 'Asta', p1b: 'Alma', p2: 'Bo', p2b: 'Bent' }, ...o });
const start = (st, side = 1) => { R.vaelgServer(st, side); R.startKamp(st, T0); return st; };
// Point til den oprindelige side (0/1), uanset hvor den står nu
let ur = T0;
const til = (st, side) => {
    if (st.restBreakActive) R.afslutPause(st);
    return R.point(st, (side === 1) !== !!st.sidesSwapped ? 2 : 1, ur += 20000);
};
const spil = (st, tekst) => { for (const c of tekst) til(st, Number(c)); return st; };
const raekke = (st, over = {}) => ({
    player1_name: st.player1.name, player1_name2: st.player1.name2, player1_score: st.player1.score,
    player2_name: st.player2.name, player2_name2: st.player2.name2, player2_score: st.player2.score,
    sides_swapped: st.sidesSwapped ? 1 : 0, set_scores_history: JSON.stringify(st.setScoresHistory),
    point_log: D.fletLog(null, st.pointLog), ...over
});

test('double: tallet står ud for næste server, S og R på de rigtige rækker', () => {
    // Asta server mod Bo (de står begge i højre servefelt)
    const st = spil(start(kamp({ isDoubles: true })), '00110');
    const s = R.bygSeddel(st);
    assert.deepEqual(s.navne, [['Asta', 'Alma'], ['Bo', 'Bent']]);
    const [x] = V.opstil(s);
    assert.equal(x.server, 0); assert.equal(x.modtager, 2);
    // 1-0, 2-0: Asta bliver ved. 2-1: Bent (ulige = venstre). 2-2: Bent igen. 3-2: Alma (ulige)
    assert.deepEqual(x.felter.map(f => [f.raekke, f.tekst]), [[0, '1'], [0, '2'], [3, '1'], [3, '2'], [1, '3']]);
    assert.equal(x.vinder, null);
});

test('hel kamp med sideskift: siderne følger spillerne, også i afgørende sæt', () => {
    const st = start(kamp());
    spil(st, '0'.repeat(15) + '1'.repeat(15) + '0'.repeat(7) + '1'.repeat(7) + '0'.repeat(8));
    assert.ok(st.matchCompleted);
    const s = R.bygSeddel(st);
    assert.deepEqual(s.navne.map(n => n[0]), ['Asta', 'Bo']);
    assert.deepEqual(V.opstil(s).map(x => x.point), [[15, 0], [0, 15], [15, 7]]);
    assert.deepEqual(V.opstil(s).map(x => x.server), [0, 0, 1]);   // sætvinderen server næste sæt
    const tekst = st.setScoresHistory.map(x => `${x.player1Name} ${x.score} ${x.player2Name}`).join(', ');
    assert.equal(V.rettet(s, tekst), false);
    assert.equal(V.rettet(s, 'Asta 15-2 Bo, Asta 15-7 Bo'), true);
});

test('fortryd tager duellen af loggen, også matchbolden og over et sætskift', () => {
    const st = spil(start(kamp()), '0'.repeat(15));
    R.fortryd(st);
    assert.equal(st.pointLog.p.length, 14);
    spil(st, '10');
    assert.deepEqual(V.opstil(R.bygSeddel(st)).map(x => x.point), [[15, 1]]);
    spil(st, '0'); R.fortryd(st); R.fortryd(st);
    assert.deepEqual(V.opstil(R.bygSeddel(st)).map(x => x.point), [[14, 1]]);
});

test('forlænget sæt: stregen står efter 14-14, og 21-20 slutter', () => {
    const st = start(kamp());
    spil(st, '01'.repeat(20) + '0');
    const [x] = V.opstil(R.bygSeddel(st));
    assert.equal(x.forlaenget, 28);
    assert.deepEqual([x.point, x.vinder, x.felter.length], [[21, 20], 0, 41]);
    assert.equal((V.html(R.bygSeddel(st)).match(/<table/g) || []).length, 2);   // fortsætter på nye rækker
});

test('en anden enhed overtager: serveren sætter loggen sammen', () => {
    const a = spil(start(kamp()), '0101');
    const gemt = D.fletLog(null, a.pointLog);
    const b = { ...a, player1: { ...a.player1 }, player2: { ...a.player2 }, history: [], pointLog: R.nyPointLog(a) };
    assert.deepEqual(b.pointLog, { fra: 4, p: [] });
    spil(b, '00');
    assert.equal(R.bygSeddel(b), null, 'enheden selv har ikke hele kampen');
    const samlet = D.fletLog(gemt, b.pointLog);
    assert.equal(D.fletLog(samlet, b.pointLog), samlet, 'samme gemning igen giver det samme');
    const s = D.seddelFraBane(raekke(b, { point_log: samlet }), { erDouble: false, gameMode: '15' });
    assert.deepEqual(V.opstil(s)[0].point, [4, 2]);
    // Uret henter tilstanden før hvert tryk og fortryder et point fra før
    assert.equal(JSON.parse(D.fletLog(samlet, { fra: 5, p: [] })).length, 5);
});

test('huller, forkerte tal og fremmed indhold giver ingen seddel', () => {
    const st = spil(start(kamp()), '010');
    assert.equal(D.fletLog(null, { fra: 2, p: [] }), null);
    assert.equal(D.fletLog('ikke json', { fra: 1, p: [] }), null);
    for (const p of [[['<b>', 0, 1]], [[1, 5, 1]], [[1, 0]], 'x', Array(500).fill([1, 0, 1])]) assert.equal(D.fletLog(null, { fra: 0, p }), null);
    assert.equal(D.seddelFraBane(raekke(st, { player1_score: 9 }), { erDouble: false, gameMode: '15' }), null);
    assert.equal(D.seddelFraBane(raekke(st, { result_outcome: 'walkover' }), { erDouble: false, gameMode: '15' }), null);
    assert.equal(D.rensSeddel({ navne: [['A'], ['B']], saet: [{ s: 0, server: 1, modtager: 1, p: [[1, 0, '<i>']] }] }), null);
    const s = R.bygSeddel(st);
    assert.deepEqual(D.rensSeddel({ ...s, ekstra: 1 }), s);
});

test('navne escapes i html', () => {
    const st = spil(start(R.nyKamp({ navne: { p1: '<img src=x>', p2: 'Bo' } })), '0');
    assert.ok(!V.html(R.bygSeddel(st)).includes('<img'));
});

test('loggen kommer ikke med i banens offentlige tilstand eller urets', () => {
    const { formatStateRow } = require('../../routes/gameStates');
    const st = spil(start(kamp()), '01');
    const ud = JSON.stringify(formatStateRow(raekke(st), { is_doubles: 0, game_mode: '15' }));
    assert.ok(!/pointLog|point_log/.test(ud));
});

// ---- Dommertilstand: kort, bolde og skade ----

const medDommer = (o) => Object.assign(start(kamp(o)), { dommer: R.nyDommer() });
const noter = (st) => st.dommer.h.map(x => `${x[1]}${x[2]}${x[3]}@${x[4]}`);
// Rødt kort til siden, der står på plads n nu: noteres, og modstanderen får pointet
const roedt = (st, n) => R.dommerNoter(st, 'R', n, 1, ur) && R.point(st, n === 1 ? 2 : 1, ur += 1000).ok;

test('dommer: kort og skade får deres egen kolonne på sedlen, og bolde tælles med', () => {
    const st = spil(medDommer(), '001');
    assert.ok(R.dommerNoter(st, 'G', 2, 1, ur));          // Bo
    assert.ok(roedt(st, 2));                              // Bo igen: point til Asta
    assert.ok(R.dommerNoter(st, 'S', 1, 1, ur));          // Asta
    assert.ok(!R.dommerNoter(st, 'S', 2, 1, ur), 'kun én skade ad gangen');
    R.dommerSkadeSlut(st, ur + 100000);
    st.dommer.bolde = 4;
    spil(st, '1');
    const s = R.bygSeddel(st);
    assert.equal(s.bolde, 4);
    assert.deepEqual(V.opstil(s)[0].felter.map(f => [f.raekke, f.tekst]),
        [[0, '1'], [0, '2'], [1, '1'], [1, 'W'], [1, 'F'], [0, '3'], [0, 'I'], [1, '2']]);
    assert.deepEqual(V.noteListe(s).map(n => n.tekst), ['Gult kort til Bo', 'Rødt kort til Bo. Point til Asta',
        'Skade, Asta. Kampen stod stille i 1 min. 40 sek.']);
    assert.deepEqual(D.rensSeddel(s), s, 'fra tabletten til databasen uden tab');
    const fraBane = D.seddelFraBane(raekke(st, { dommer_log: JSON.stringify(st.dommer) }), { erDouble: false, gameMode: '15' });
    assert.deepEqual(fraBane, s);
});

test('dommer: Fortryd tager det røde kort med pointet, men lader det gule stå', () => {
    const st = spil(medDommer(), '0');
    R.dommerNoter(st, 'G', 2, 1, ur);
    roedt(st, 2);
    assert.deepEqual(noter(st), ['G11@1', 'R11@1']);
    R.fortryd(st);
    assert.deepEqual(noter(st), ['G11@1']);
    assert.equal(st.player1.score, 1);
    spil(st, '0');
    R.dommerNoter(st, 'G', 1, 1, ur);
    R.fortryd(st);
    assert.deepEqual(noter(st), ['G11@1', 'G01@1'], 'kortet flytter med tilbage til stillingen');
});

test('dommer: siderne følger spillerne efter sideskift, og sættene deles rigtigt', () => {
    const st = spil(medDommer(), '0'.repeat(15));
    assert.ok(R.dommerNoter(st, 'G', 1, 1, ur), 'gult i sætpausen');
    R.afslutPause(st);
    assert.equal(st.player1.name, 'Bo');
    assert.ok(roedt(st, 1));                              // Bo står nu på plads 1
    const s = R.bygSeddel(st);
    assert.deepEqual(V.noteListe(s), [{ saet: 1, tekst: 'Gult kort til Asta' }, { saet: 2, tekst: 'Rødt kort til Bo. Point til Asta' }]);
    const [et, to] = V.opstil(s);
    assert.deepEqual([et.felter.at(-1).tekst, et.felter.at(-1).raekke], ['W', 0]);
    assert.deepEqual(to.felter.map(f => [f.raekke, f.tekst]), [[1, 'F'], [0, '1']]);
});

test('dommer: stregen ved forlænget sæt følger med kolonnerne', () => {
    const st = spil(medDommer(), '0');
    R.dommerNoter(st, 'G', 1, 1, ur);
    spil(st, '1' + '01'.repeat(13) + '0');
    const [x] = V.opstil(R.bygSeddel(st));
    assert.equal(x.forlaenget, 29);                       // 28 dueller og ét kort
    assert.equal(x.felter[29].tekst, '15');
});

test('dommer: kun det kendte format gemmes, og intet kommer med i den offentlige tilstand', () => {
    const d = { ...R.nyDommer(), h: [[1, 'G', 0, 1, 3, 0]] };
    assert.deepEqual(D.rensDommer(JSON.stringify(d)), d);
    assert.equal(D.rensDommer(null), null);
    assert.equal(D.rensDommer('ikke json'), null);
    for (const h of [[[1, '<b>', 0, 1, 3, 0]], [[1, 'G', 5, 1, 3, 0]], [[1, 'G', 0, 1]], 'x', Array(500).fill(d.h[0])]) assert.equal(D.rensDommer({ ...d, h }), null);
    assert.equal(D.rensDommer({ ...d, bolde: 0 }), null);
    const { formatStateRow } = require('../../routes/gameStates');
    const ud = JSON.stringify(formatStateRow(raekke(spil(start(kamp()), '01'), { dommer_log: JSON.stringify(d) }), { is_doubles: 0, game_mode: '15' }));
    assert.ok(!/dommer/i.test(ud));
});

// Spilleregler for badminton § 16.7.1 og dommerinstruksen 5.17
test('dommer: en side får højst ét gult kort i kampen, derefter kun rødt', () => {
    const st = spil(medDommer(), '01');
    assert.ok(R.dommerNoter(st, 'G', 1, 1, ur));
    assert.ok(R.harAdvarsel(st, 1) && !R.harAdvarsel(st, 2));
    assert.ok(!R.dommerNoter(st, 'G', 1, 1, ur), 'intet andet gult');
    assert.ok(R.dommerNoter(st, 'G', 2, 1, ur), 'modstanderen har sin egen advarsel');
    spil(st, '0'.repeat(14));
    R.afslutPause(st);                                    // 2. sæt: siderne er byttet
    assert.ok(!R.dommerNoter(st, 'G', 2, 1, ur) && !R.dommerNoter(st, 'G', 1, 1, ur), 'gælder hele kampen');
    assert.ok(roedt(st, 2) && roedt(st, 2), 'flere røde kan gives');
    assert.equal(st.player1.score, 2);
});

test('dommer: i double gælder advarslen parret', () => {
    const st = spil(medDommer({ isDoubles: true }), '01');
    assert.ok(R.dommerNoter(st, 'G', 2, 1, ur));
    assert.ok(!R.dommerNoter(st, 'G', 2, 2, ur), 'makkeren kan ikke få gult');
    assert.ok(R.dommerNoter(st, 'G', 1, 2, ur));
});

test('dommer: rødt i en pause eller under en skade giver først point, når spillet går i gang', () => {
    const st = spil(medDommer(), '0'.repeat(8));          // pausen ved 8
    assert.ok(st.restBreakActive);
    assert.ok(R.dommerNoter(st, 'R', 1, 1, ur) && R.dommerNoter(st, 'R', 2, 1, ur));
    assert.deepEqual(noter(st), ['V01@8', 'V11@8']);
    assert.deepEqual(D.rensDommer(JSON.stringify(st.dommer)), st.dommer);
    assert.equal(R.naesteVentendeRoede(st), null, 'ikke i pausen');
    R.afslutPause(st);
    for (const n of [2, 1]) { assert.equal(R.naesteVentendeRoede(st), n); R.point(st, n, ur += 1000); }
    assert.equal(R.naesteVentendeRoede(st), null);
    assert.deepEqual([st.player1.score, st.player2.score, ...noter(st)], [9, 1, 'R01@8', 'R11@9']);
    R.dommerNoter(st, 'S', 1, 1, ur);
    R.dommerNoter(st, 'R', 1, 1, ur);
    assert.equal(R.naesteVentendeRoede(st), null, 'ikke under en skade');
    R.dommerSkadeSlut(st, ur);
    assert.equal(R.naesteVentendeRoede(st), 2);
    R.point(st, 2, ur += 1000);
    // I sætpausen hører pointet til næste sæt, og siderne er byttet
    spil(st, '0'.repeat(6));
    assert.ok(R.erSaetAfgjort(st) && R.dommerNoter(st, 'R', 1, 1, ur));   // Asta
    R.afslutPause(st);
    assert.equal(R.naesteVentendeRoede(st), 1);           // Bo står nu på plads 1
    R.point(st, 1, ur += 1000);
    assert.equal(`${st.player1.name} ${st.player1.score}-${st.player2.score} ${st.servingPlayer}`, 'Bo 1-0 1');
    assert.deepEqual(V.noteListe(R.bygSeddel(st)).at(-1), { saet: 2, tekst: 'Rødt kort til Asta. Point til Bo' });
});

test('dommer: kort før kampen giver ikke point, men tæller med', () => {
    const st = Object.assign(kamp(), { dommer: R.nyDommer() });
    assert.ok(R.dommerNoter(st, 'G', 1, 1, ur) && R.dommerNoter(st, 'R', 2, 1, ur));
    assert.ok(!R.dommerNoter(st, 'S', 1, 1, ur) && !R.dommerNoter(st, 'T', 1, 1, ur));
    start(st);
    assert.equal(R.naesteVentendeRoede(st), null);
    assert.ok(!R.dommerNoter(st, 'G', 1, 1, ur), 'advarslen er brugt');
    spil(st, '0');
    R.fortryd(st);
    assert.deepEqual(noter(st), ['G01@0', 'F11@0'], 'Fortryd rører dem ikke');
    spil(st, '0');
    const s = R.bygSeddel(st);
    assert.deepEqual(V.noteListe(s).map(n => n.tekst), ['Gult kort til Asta', 'Rødt kort til Bo før kampen. Giver ikke point']);
    assert.deepEqual(D.rensSeddel(s), s);
});

test('uden dommer er sedlen som før', () => {
    const s = R.bygSeddel(spil(start(kamp()), '01'));
    assert.ok(!('bolde' in s) && !('noter' in s));
});
