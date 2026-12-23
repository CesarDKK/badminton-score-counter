// Holdkamp på telefon (admin-holdkamp.js + admin-oversigt.css, 2026-12)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const AdminHandling = require('../../../frontend/js/admin-handling');
const laes = (p) => fs.readFileSync(path.join(__dirname, '../../..', p), 'utf8').replace(/\r\n/g, '\n');
const h = laes('frontend/admin-holdkamp.js');
const hent = (kilde, navn) => {
    const fra = kilde.indexOf(`function ${navn}(`);
    assert.ok(fra >= 0, navn);
    return kilde.slice(fra, kilde.indexOf('\n}\n', fra) + 2);
};

test('point ud for hvert hold: vendes, når siderne er byttet på banen', () => {
    const saet = new Function('AdminHandling', `${hent(laes('frontend/admin-script.js'), 'orientHistorySetScoreNumbers')};${hent(h, 'hkSaetTal')};return hkSaetTal;`)(AdminHandling);
    const g = { status: 'active', team1_player1: 'Anna', team2_player1: 'Bo' };
    const state = { isActive: true, matchCompleted: false, matchStartTime: '2026-12-23T10:00:00Z', setScoresHistory: [{ score: '15-11', player1Name: 'Anna' }],
        player1: { name: 'Bo', score: 6, games: 0 }, player2: { name: 'Anna', score: 4, games: 1 } };
    assert.deepEqual(saet(g, state), [[15, 11], [4, 6]]);
    assert.deepEqual(saet({ ...g, status: 'finished', set_scores: '15-11 12-15 15-9' }), [['15', '11'], ['12', '15'], ['15', '9']]);
    assert.deepEqual(saet({ ...g, status: 'finished', set_scores: 'W.O.' }), []);
    assert.deepEqual(saet({ ...g, status: 'pending' }), []);
});

test('spillere, der allerede er på en anden bane, nævnes', () => {
    const f = new Function(`${hent(h, 'hkSpillerNu')};return hkSpillerNu;`)();
    const md = { id: 1, status: 'active', court_number: 2, team1_player1: 'Anna', team1_player2: 'Bo', team2_player1: 'Carl', team2_player2: 'Dorte' };
    const hs = { id: 2, status: 'pending', team1_player1: 'bo ', team2_player1: 'Erik' };
    assert.deepEqual(f({ games: [md, hs] }, hs), [{ bane: 2, navne: ['bo '] }]);
    assert.deepEqual(f({ games: [{ ...md, status: 'finished' }, hs] }, hs), []);
    assert.deepEqual(f({ games: [md, hs] }, md), []);
});

test('banen ryddes kun, når serveren siger, at kampen ikke er begyndt', () => {
    for (const navn of ['saetPaaBane', 'tagAfBane']) {
        const f = hent(h, navn);
        assert.ok(f.indexOf('await hkErBegyndt(') > 0 && f.indexOf('await hkErBegyndt(') < f.indexOf('api.resetGameState('), navn);
    }
    // Flyt: den nye bane først, så kampen ikke står uden bane, hvis den nye er taget
    const f = hent(h, 'saetPaaBane');
    assert.ok(f.indexOf('assignCourtToGame(') < f.indexOf('api.resetGameState('));
    assert.match(hent(laes('frontend/admin-script.js'), 'assignCourtToGame'), /kunLedig: true/);
});
