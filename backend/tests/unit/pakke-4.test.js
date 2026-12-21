/** Pakke 4: skade og W.O. på tabletten, kopiér resultat, opsamling og baneforbrug */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resultatFraBane } = require('../../taeller/resultatMelding');
const { beregnBaneforbrug, tolkPeriode, varighedMin } = require('../../config/baneforbrug');
const O = require('../../../frontend/js/historik-opsamling');

const gs = (ekstra) => ({ match_completed: 1, player1_name: 'Berit', player2_name: 'Anna', player1_games: 0, player2_games: 1, set_scores_history: '[]', ...ekstra });
const navne = { erDouble: false, hold1: ['Anna'], hold2: ['Berit'] };

test('et tastet resultat meldes kun ind, når det er tastet til netop kampen', () => {
    const wo = gs({ result_outcome: 'walkover', result_winner: 1 });
    assert.equal(resultatFraBane(wo, navne), null);
    // Berit står på plads 1, men er hold 2
    assert.deepEqual(resultatFraBane(wo, { ...navne, indtastet: true }), { winnerTeam: 2, setScores: 'W.O.' });
    assert.equal(resultatFraBane(gs({ result_outcome: 'walkover', result_winner: null }), { ...navne, indtastet: true }), null);
    assert.equal(resultatFraBane({ ...wo, player1_name: 'Clara' }, { ...navne, indtastet: true }), null);
});

test('skade: den valgte vinder gælder, også når den anden fører', () => {
    const r = resultatFraBane(gs({ result_outcome: 'ended_early', result_winner: 1,
        set_scores_history: JSON.stringify([{ player1Name: 'Berit', player2Name: 'Anna', score: '7-15' }, { player1Name: 'Berit', player2Name: 'Anna', score: '4-9' }]) }), { ...navne, indtastet: true });
    assert.deepEqual(r, { winnerTeam: 2, setScores: 'Berit 7-15 Anna, Berit 4-9 Anna (afsluttet før tid)' });
});

test('kopiér resultat: vinderen er markeret, og en holdkamp i gang siger, hvad der mangler', () => {
    const v = { kategori: (k, n) => `${n}. ${k}`, erDouble: (k) => k === 'HD', saet: (s) => (s ? s.split(' ') : []) };
    const g = (category, winner_team, set_scores, status = 'finished') => ({ category, winner_team, set_scores, status, team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D' });
    const t = O.holdkampTekst({ team1_name: 'Hjem', team2_name: 'Ude', games: [g('HS', 1, '15-9 15-7'), g('HD', 2, 'W.O.'), g('HS', null, null, 'pending')] }, v);
    assert.equal(t, 'Hjem – Ude: 1–1 (1 kamp mangler)\n\n1. HS: ✓ A – C  15–9 15–7\n1. HD: A / B – ✓ C / D  W.O.\n2. HS: A – C (ikke spillet)');
});

const kamp = (nr, fra, min, ekstra = {}) => ({ status: 'finished', court_number: nr, label: 'HS A', set_scores: '15-1 15-1',
    started_at: new Date(2026, 10, 28, 9, fra).toISOString(), finished_at: new Date(2026, 10, 28, 9, fra + min).toISOString(), planned_time: '2026-11-28 09:00', side1_player1: 'A', side2_player1: 'B', ...ekstra });

test('opsamling: kamptid pr. række, forsinkelse og længste ventetid', () => {
    const o = O.turneringOpsamling([
        kamp(1, 0, 20), kamp(1, 80, 30, { planned_time: '2026-11-28 10:00' }),
        kamp(2, 0, 40, { label: 'DS B', side1_player1: 'X', side2_player1: 'Y' }),
        kamp(3, 0, 1, { set_scores: 'W.O.' }),                 // W.O. har ingen kamptid
        kamp(4, 0, 600, { side1_player1: 'P', side2_player1: 'Q' }),   // glemt bane
        kamp(null, 0, 20), { status: 'pending' }
    ]);
    assert.equal(o.kampe, 6);
    assert.equal(o.wo, 1);
    assert.equal(o.snit, 30);
    assert.deepEqual(o.raekker, [{ navn: 'DS B', kampe: 1, snit: 40, laengste: 40 }, { navn: 'HS A', kampe: 2, snit: 25, laengste: 30 }]);
    assert.equal(o.forsinkelse.stoerst, 20);
    assert.equal(o.ventetid.laengste[0].min, 60);
    assert.match(O.opsamlingTekst('T', o), /Længste ventetid mellem to kampe: 1 t/);
    assert.equal(O.turneringOpsamling([]).snit, null);
});

test('baneforbrug: dansk tid, overlap på samme bane tælles én gang, og tomme dage trækker ned', () => {
    const k = (bane, fra, til) => ({ bane, fra: Date.parse(fra), til: Date.parse(til) });
    // Mandag 7/12-2026: vintertid (UTC+1). 18.30-19.30 på bane 1 (to gange) og bane 3B = bane 3
    const r = beregnBaneforbrug([
        k(1, '2026-12-07T17:30:00Z', '2026-12-07T18:30:00Z'), k(1, '2026-12-07T17:30:00Z', '2026-12-07T18:30:00Z'),
        k(3, '2026-12-07T17:30:00Z', '2026-12-07T18:30:00Z'), k(103, '2026-12-07T17:30:00Z', '2026-12-07T18:30:00Z'),
        k(2, '2026-12-01T17:00:00Z', '2026-12-01T17:30:00Z')   // uden for perioden
    ], '2026-12-07', '2026-12-20');
    assert.equal(r.kampe, 4);
    assert.equal(r.banetimer, 2);
    const man = r.ugedage[0];
    assert.equal(man.dage, 2);
    assert.equal(man.timer[18], 0.5);       // to baner i en halv time, fordelt på to mandage
    assert.equal(man.timer[19], 0.5);
    assert.deepEqual(r.dage, [{ dato: '2026-12-07', kampe: 4, baner: 2, banetimer: 2, fra: 1110, til: 1170 }]);
    // sommertid
    assert.equal(beregnBaneforbrug([k(1, '2026-06-01T16:00:00Z', '2026-06-01T17:00:00Z')], '2026-06-01', '2026-06-01').ugedage[0].timer[18], 1);
    // en glemt bane fylder højst 2½ time
    assert.equal(beregnBaneforbrug([k(1, '2026-12-07T08:00:00Z', '2026-12-07T20:00:00Z')], '2026-12-07', '2026-12-07').banetimer, 2.5);
});

test('perioden: standard 90 dage, og ugyldige datoer afvises', () => {
    assert.deepEqual(tolkPeriode({}, Date.parse('2026-12-21T12:00:00Z')), { fra: '2026-09-23', til: '2026-12-21' });
    assert.ok(tolkPeriode({ fra: '2026-13-01' }).error);
    assert.ok(tolkPeriode({ fra: '2026-12-02', til: '2026-12-01' }).error);
    assert.ok(tolkPeriode({ fra: '2020-01-01', til: '2026-12-01' }).error);
    assert.equal(varighedMin('21:30'), 21.5);
    assert.equal(varighedMin('x'), 0);
});
