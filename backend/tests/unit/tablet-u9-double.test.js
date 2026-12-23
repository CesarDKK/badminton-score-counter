/**
 * Står tabletten på double, når banen deles til U9, skal den selv skifte til
 * single — ellers ligger navnene oven i hinanden på den halve bane, til siden
 * genindlæses. Funktionerne hentes ud af court-script-v3.js og køres i en
 * vm-sandkasse med de rigtige regler.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const KILDE = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'frontend/court-script-v3.js'), 'utf8');
const regler = require('../../taeller/regler');

function udsnit(fra, til) {
    const a = KILDE.indexOf(fra);
    assert.ok(a >= 0, `markøren findes: ${fra}`);
    const b = KILDE.indexOf(til, a + fra.length);
    assert.ok(b > a, `slutmarkøren findes: ${til}`);
    return KILDE.slice(a, b);
}
const KODE = [
    udsnit('function slaaDoubleFraPaaHalvbane() {', '// Initialize app'),
    udsnit('function nulstilKamp(', '// Overtag banens tilstand fra serveren')
].join('\n');

// En tablet på double; `delt` er serverens svar på, om banen er delt
function tablet({ delt = true, tilstand = {}, delkamp = null, turneringskamp = null } = {}) {
    const sb = {
        TaellerRegler: regler, svar: { delt }, delkamp, turneringskamp, vist: 0,
        gameState: { ...regler.nyKamp({ isDoubles: true }), timerInterval: null, planner: null, ...tilstand }
    };
    vm.createContext(sb);
    vm.runInContext(`
        var halv = false, INDSTILLINGER_NOEGLE = 'x';
        var assignedHoldkampGameId = delkamp, assignedTournamentMatchId = turneringskamp;
        var api = { getSettings: async () => svar };
        function erHalvbane() { return halv; }
        function anvendIndstillinger(s) { halv = s.delt; return true; }
        function updateDisplay() { vist++; }
        ${KODE}`, sb);
    return sb;
}

test('banen deles, mens tabletten står på double: den skifter til single', async () => {
    const t = tablet({ tilstand: { servingTeam: 1, servingPlayerOnTeam: 1, servingPlayer: 1, initialServer: 1 } });
    await t.genlaesIndstillinger();
    assert.equal(t.gameState.isDoubles, false);
    for (const felt of ['servingTeam', 'servingPlayerOnTeam', 'servingPlayer', 'initialServer']) {
        assert.equal(t.gameState[felt], null, `${felt} vælges igen`);
    }
    assert.equal(t.vist, 1, 'skærmen tegnes om');
});

test('en hel bane beholder double', async () => {
    const t = tablet({ delt: false });
    await t.genlaesIndstillinger();
    assert.equal(t.gameState.isDoubles, true);
    t.nulstilKamp();
    assert.equal(t.gameState.isDoubles, true);
});

test('en kamp i gang og en tildelt kamp røres ikke', async () => {
    for (const valg of [{ tilstand: { matchStartTime: 1 } }, { delkamp: 7 }, { turneringskamp: 8 }, { tilstand: { planner: {} } }]) {
        const t = tablet(valg);
        await t.genlaesIndstillinger();
        assert.equal(t.gameState.isDoubles, true, JSON.stringify(valg));
    }
});

test('når double-kampen på halvbanen ryddes, bliver den næste single', async () => {
    const t = tablet({ tilstand: { matchStartTime: 1, matchEndTime: 2 } });
    await t.genlaesIndstillinger();
    assert.equal(t.gameState.isDoubles, true);
    t.nulstilKamp();
    assert.equal(t.gameState.isDoubles, false);
});
