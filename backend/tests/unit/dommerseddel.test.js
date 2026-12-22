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
