/**
 * Holdkampens delkamp på tabletten: byttes delkampen i admin (fx W.O. for HS1 og
 * HS2 på samme bane), skal tabletten følge med — før blev den ved HS1 og meldte
 * HS2's resultat ind dér. Samme sag som turneringernes tablet-ombinding.test.js.
 * Holdkampens del af serverSyncTick køres i en vm-sandkasse med en falsk api.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROD = path.join(__dirname, '..', '..', '..');
const KILDE = fs.readFileSync(path.join(ROD, 'frontend/court-script-v3.js'), 'utf8');
const regler = require('../../taeller/regler');
const HoldkampFormater = require('../../config/holdkampFormater');
const { forkertDelkamp } = require('../../config/delkampRegler');

function udsnit(fra, til) {
    const a = KILDE.indexOf(fra);
    assert.ok(a >= 0, `markøren findes: ${fra}`);
    const b = KILDE.indexOf(til, a + fra.length);
    assert.ok(b > a, `slutmarkøren findes: ${til}`);
    return KILDE.slice(a, b);
}
const KODE = [
    udsnit('function nulstilKamp(', '// Overtag banens tilstand fra serveren'),
    udsnit('function applyHoldkampGameToState(game) {', '// Delkampen banen er bundet til'),
    udsnit('function bindOmTilDelkamp(', '// Er banen bundet til en delkamp, der er i gang?'),
    udsnit('function banebindingKanSkiftes()', '// Ny kamp på banen: som en første tildeling'),
    'async function holdkampSync(checkAssignments) {\n' + udsnit('// Holdkamp sync: opdag', '// Tournament sync: detect') + '\n}'
].join('\n');

const HS1 = { id: 21, category: 'HS1', team1_player1: 'Gustav', team2_player1: 'Holger' };
const HS2 = { id: 22, category: 'HS2', team1_player1: 'Ida', team2_player1: 'Jens' };
const HD1 = { id: 23, category: 'HD', team1_player1: 'Karl', team1_player2: 'Lars', team2_player1: 'Mads', team2_player2: 'Niels' };
const paaBane = (game) => (game ? { id: 7, team1_name: 'Hjem', team2_name: 'Ude', game } : null);
const tomBane = () => ({ matchStartTime: null, version: 9, isDoubles: false,
    player1: { name: 'Spiller 1', name2: 'Makker 1', score: 0, games: 0 },
    player2: { name: 'Spiller 2', name2: 'Makker 2', score: 0, games: 0 } });

function tablet({ bundet, nu, server = tomBane() }) {
    const sb = {
        TaellerRegler: regler, HoldkampFormater, courtId: 5, console,
        document: { getElementById: () => ({ style: {}, value: '' }) },
        gameState: { ...regler.nyKamp({ gameMode: '15' }), version: 4, timerInterval: null, sidesManuallySwitched: false },
        nu: paaBane(nu), server, qr: false, gemt: 0, kald: [],
        api: {
            getTeamMatchByCourt: async () => sb.nu,
            getActiveTeamMatches: async () => [],
            getGameState: async () => JSON.parse(JSON.stringify(sb.server))
        }
    };
    vm.createContext(sb);
    vm.runInContext(`
        var serMed = false, _kampSlutVist = false, _fortsaetSpoerges = false, holdkampSelectFocused = false;
        var isSaving = false, pendingSave = false, saveTimeout = null, resultForm = { open: false };
        var assignedHoldkampGameId = null, activeTeamMatch = null, assignedTournamentMatchId = null;
        function isMatchSessionToken() { return qr; }
        function updateDisplay() {}
        function saveGameState() { gemt++; }
        function showHoldkampAssigned(g) { kald.push('vist:' + g.id); }
        function runServerSync(grund) { kald.push('sync:' + grund); }
        async function adoptServerReset(l) {
            kald.push('reset');
            nulstilKamp({ navne: { p1: l.player1.name, p1b: l.player1.name2, p2: l.player2.name, p2b: l.player2.name2 }, isDoubles: l.isDoubles });
            assignedHoldkampGameId = null; activeTeamMatch = null;
        }
    ` + KODE, sb);
    sb.activeTeamMatch = paaBane(bundet);
    sb.assignedHoldkampGameId = bundet.id;
    sb.applyHoldkampGameToState(bundet);
    sb.gemt = 0; sb.kald.length = 0;
    return sb;
}
const navne = (t) => [t.gameState.player1.name, t.gameState.player2.name];

test('HS1 byttes til HS2, før der er talt: tabletten binder om med navnene', async () => {
    const t = tablet({ bundet: HS1, nu: HS2 });
    await t.holdkampSync(false);
    assert.equal(t.assignedHoldkampGameId, 22);
    assert.equal(t.activeTeamMatch.game.id, 22);
    assert.deepEqual(navne(t), ['Ida', 'Jens']);
    assert.deepEqual(t.kald, ['vist:22']);
    assert.equal(t.gemt, 1);
});

test('single byttes til double og tilbage: spilletypen følger med, og ingen makker hænger ved', async () => {
    const t = tablet({ bundet: HS1, nu: HD1 });
    await t.holdkampSync(true);
    assert.equal(t.gameState.isDoubles, true);
    assert.equal(t.gameState.player2.name2, 'Niels');
    const u = tablet({ bundet: HD1, nu: HS1 });
    await u.holdkampSync(true);
    assert.equal(u.gameState.isDoubles, false);
    assert.notEqual(u.gameState.player2.name2, 'Niels');
});

test('W.O. i admin: banen har ingen delkamp mere — koblingen slippes, og banen står tom', async () => {
    const t = tablet({ bundet: HS1, nu: null });
    await t.holdkampSync(true);
    assert.deepEqual(t.kald, ['reset']);
    assert.equal(t.assignedHoldkampGameId, null);
    assert.equal(t.activeTeamMatch, null);
    assert.deepEqual(navne(t), ['Spiller 1', 'Spiller 2']);
});

test('taget af, men serveren har point på banen: koblingen slippes, og synken overtager', async () => {
    const server = tomBane(); server.player1.score = 3;
    const t = tablet({ bundet: HS1, nu: null, server });
    await t.holdkampSync(true);
    assert.deepEqual(t.kald, ['sync:poll']);
    assert.equal(t.assignedHoldkampGameId, null);
});

test('tælles der allerede, røres hverken kobling, navne eller point', async () => {
    for (const nu of [HS2, null]) {
        for (const saet of [
            (t) => { t.gameState.matchStartTime = Date.now(); },
            (t) => { t.gameState.player1.score = 4; },
            (t) => { t.gameState.matchCompleted = true; },
            (t) => { t.serMed = true; },
            (t) => { t.saveTimeout = 1; }
        ]) {
            const t = tablet({ bundet: HS1, nu });
            saet(t);
            await t.holdkampSync(true);
            assert.equal(t.assignedHoldkampGameId, 21);
            assert.equal(t.activeTeamMatch.game.id, 21, 'holdkampen er stadig den, navnene hører til');
            assert.deepEqual(navne(t), ['Gustav', 'Holger']);
            assert.deepEqual(t.kald, []);
        }
    }
});

test('samme delkamp: et rettet navn følges som før', async () => {
    const t = tablet({ bundet: HS1, nu: { ...HS1, team2_player1: 'Holger B' } });
    await t.holdkampSync(true);
    assert.deepEqual(navne(t), ['Gustav', 'Holger B']);
    assert.deepEqual(t.kald, []);
});

test('kendes delkampen ikke, meldes der intet ind (før: altid hold 2 som vinder)', () => {
    const del = udsnit('if (capturedGameId && capturedTeamMatch) {', '// Report tournament result');
    assert.doesNotMatch(del, /let winnerTeam = 2/);
    assert.match(del, /if \(game\) \{[\s\S]+await reportHoldkampResult\([\s\S]+\} else \{\s+console\.error/);
});

// ---------- Serveren: forkertDelkamp ----------

test('serveren: et resultat gælder kun en delkamp i gang på tablettens egen bane', () => {
    const iGang = { status: 'active', court_number: 3 };
    const res = { status: 'finished' };
    assert.equal(forkertDelkamp({ delkamp: iGang, bane: 3, ...res }), null);
    // W.O. er tastet, eller delkampen er sat tilbage til "afventer"
    assert.match(forkertDelkamp({ delkamp: { status: 'finished', court_number: 3 }, bane: 3, ...res }), /ikke i gang/);
    assert.match(forkertDelkamp({ delkamp: { status: 'pending', court_number: null }, bane: 3, ...res }), /ikke i gang/);
    assert.match(forkertDelkamp({ delkamp: iGang, bane: 5, ...res }), /bane 3/);
    // Navne og frigivelse følger samme regel
    assert.match(forkertDelkamp({ delkamp: iGang, bane: 5, courtNumber: null, status: 'pending' }), /bane 3/);
    assert.equal(forkertDelkamp({ delkamp: iGang, bane: 3, courtNumber: null, status: 'pending' }), null);
    // En tildeling har sine egne regler
    assert.equal(forkertDelkamp({ delkamp: { status: 'pending', court_number: null }, bane: 3, courtNumber: 3, status: 'active' }), null);
});

test('serveren: kendes tablettens bane ikke, skal banens kamp være slut', () => {
    const iGang = { status: 'active', court_number: 3 };
    assert.equal(forkertDelkamp({ delkamp: iGang, bane: null, status: 'finished', baneAfgjort: true }), null);
    assert.match(forkertDelkamp({ delkamp: iGang, bane: null, status: 'finished', baneAfgjort: false }), /ikke slut/);
    assert.equal(forkertDelkamp({ delkamp: iGang, bane: null }), null, 'navne');
});
