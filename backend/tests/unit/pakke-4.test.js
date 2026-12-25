/** Pakke 4: skade og W.O. på tabletten, kopiér resultat og opsamling */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resultatFraBane } = require('../../taeller/resultatMelding');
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
