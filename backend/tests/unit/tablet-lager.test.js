/**
 * Pakke 2: intet går tabt, når tabletten er uden net (frontend/js/tablet-lager.js
 * og resultatkøen i court-script-v3.js).
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const L = require('../../../frontend/js/tablet-lager.js');
const { klientId, alderSek, MAKS_ALDER_SEK } = require('../../config/historikFelter');

const KILDE = fs.readFileSync(path.join(__dirname, '../../../frontend/court-script-v3.js'), 'utf8');
function udsnit(fra, til) {
    const a = KILDE.indexOf(fra);
    assert.ok(a >= 0, fra);
    const b = KILDE.indexOf(til, a + fra.length);
    assert.ok(b > a, til);
    return KILDE.slice(a, b);
}
function falskLager() {
    const m = new Map();
    return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
const T = 1_800_000_000_000;
const MIG = 't1234567';
const sp = (name, score = 0, games = 0) => ({ name, name2: 'Makker 1', score, games });
const kopi = (ekstra = {}, state = {}) => ({
    usendt: true, startUsendt: false, at: T, sek: 100,
    state: { player1: sp('Ida', 7), player2: sp('Bo', 4), matchStartTime: T - 100000, version: 5, ...state }, ...ekstra
});
const server = (e = {}) => ({ matchStartTime: 'x', version: 5, taeller: { kort: MIG }, player1: sp('Ida', 6), player2: sp('Bo', 4), ...e });

test('lageret er pr. bane, overlever genindlæsning og glemmer gamle kampe', () => {
    const ls = falskLager();
    L.opret(3, ls).gemKopi(kopi(), T);
    assert.equal(L.opret(3, ls).hentKopi(T + 1000).state.player1.score, 7);
    assert.equal(L.opret(4, ls).hentKopi(T + 1000), null);
    assert.equal(L.opret(3, ls).hentKopi(T + L.KOPI_MAKS_MS + 1), null);
    ls.setItem('btKopi:3', '{ødelagt');
    assert.equal(L.opret(3, ls).hentKopi(T), null);
});

test('uden localStorage: køen virker i hukommelsen, og intet kaster', () => {
    const l = L.opret(3, null);
    assert.equal(l.gemKopi(kopi()), false);
    assert.equal(l.hentKopi(), null);
    l.gemPost({ id: 'a', at: Date.now() });
    assert.equal(l.koe().length, 1);
    l.sletPost('a');
    assert.equal(l.koe().length, 0);
});

test('kopien bruges kun, når serveren blot mangler vores egne point', () => {
    assert.equal(L.kopiGaelder(kopi(), server(), MIG), true);
    assert.equal(L.kopiGaelder(kopi(), server({ version: 6 }), MIG), true, 'gemningen landede, svaret gik tabt');
    assert.equal(L.kopiGaelder(kopi({ usendt: false }), server(), MIG), false, 'serveren har alt');
    assert.equal(L.kopiGaelder(kopi(), server({ taeller: { kort: 'andet' } }), MIG), false, 'en anden tæller');
    assert.equal(L.kopiGaelder(kopi(), server({ resultOutcome: 'completed' }), MIG), false, 'resultatet er tastet');
    assert.equal(L.kopiGaelder(kopi(), server({ matchStartTime: null, taeller: null, version: 0 }), MIG), false, 'banen er ryddet');
});

test('en kamp begyndt uden net: tages i brug på samme bane, men ikke oven i en ny kamp', () => {
    const k = kopi({ startUsendt: true });
    const tom = (e) => server({ matchStartTime: null, taeller: null, ...e });
    assert.equal(L.kopiGaelder(k, tom(), MIG), true);
    assert.equal(L.kopiGaelder(k, tom({ version: 6 }), MIG), true, 'admin har rettet, men spillerne er de samme');
    assert.equal(L.kopiGaelder(k, tom({ version: 6, player1: sp('Per'), player2: sp('Lis') }), MIG), false);
});

test('kopien regnes frem til nu: kamptid og resten af pausen', () => {
    const k = kopi({}, { restBreakActive: true, restBreakStartedAt: T - 20000, restBreakDuration: 60 });
    const s = L.kopiSomTilstand(k, T + 10000);
    assert.equal(s.elapsedSeconds, 110);
    assert.equal(s.restBreakSecondsLeft, 30);
    assert.equal(L.kopiSomTilstand(k, T + 90000).restBreakSecondsLeft, 0);
    assert.equal(L.kopiSomTilstand(kopi({}, { matchEndTime: T }), T + 10000).elapsedSeconds, 100, 'uret står efter kampslut');
});

test('kun manglende forbindelse prøves igen — et afslag gør ikke', () => {
    for (const status of [undefined, 401, 429, 500, 503]) assert.equal(L.skalProevesIgen({ status }), true, String(status));
    for (const status of [400, 403, 404, 409, 422]) assert.equal(L.skalProevesIgen({ status }), false, String(status));
});

test('serveren: kamp-id og alder', () => {
    assert.equal(klientId(L.nyId()) !== null, true);
    assert.equal(klientId("k'; DROP"), null);
    assert.equal(alderSek(600), 600);
    assert.equal(alderSek(1e9), MAKS_ALDER_SEK);
    for (const v of [-5, 1.5, '60', null, undefined, '1 SECOND) --']) assert.equal(alderSek(v), 0);
});

// ---------- Resultatkøen i court-script-v3.js ----------

function tablet({ net = true, bane = {} } = {}) {
    const sb = {
        TabletLager: L, TaellerRegler: require('../../taeller/regler'), courtId: 5, console: { ...console, error() {}, warn() {}, log() {} }, sendt: [], net, advarsler: [],
        lager: L.opret(5, falskLager()), gameState: {
            player1: sp('Ida', 0, 2), player2: sp('Bo'), matchCompleted: true, setsToWin: 2,
            matchStartTime: T, matchEndTime: T + 65000,
            setScoresHistory: [{ player1Name: 'Ida', player2Name: 'Bo', score: '15-3' }, { player1Name: 'Ida', player2Name: 'Bo', score: '15-9' }]
        },
        slutGemning: null
    };
    const kald = (navn, svar) => async (...a) => {
        if (!sb.net) throw new TypeError('fetch failed');
        sb.sendt.push([navn, ...a]);
        if (sb.fejl && sb.fejl[navn]) throw Object.assign(new Error('nej'), { status: sb.fejl[navn] });
        return typeof svar === 'function' ? svar() : svar;
    };
    sb.api = {
        saveMatchResult: kald('historik', {}), updateTeamMatchGame: kald('holdkamp', {}), updateTournamentMatch: kald('turnering', {}),
        getTournamentForCourt: async () => { if (!sb.net) throw new TypeError('fetch failed'); return bane.turnering ? [bane.turnering] : []; },
        getTeamMatchByCourt: async () => { if (!sb.net) throw new TypeError('fetch failed'); return bane.holdkamp || null; }
    };
    vm.createContext(sb);
    vm.runInContext(`
        var serMed = false, _kampSlutPost = null;
        var assignedHoldkampGameId = null, activeTeamMatch = null, assignedTournamentMatchId = null, activeTournament = null;
        function formatPlayerNames(a) { return a; }
        async function refreshHoldkampPanel() {}
        function visAdvarselOgKampSlut(t) { advarsler.push(t); }
        ${udsnit('function bekraeftResultater() {', '// Når nettet er tilbage')}
        ${udsnit('async function saveMatchResult(', '// Advarslen erstatter')}
        ${udsnit('async function reportHoldkampResult(', '// ==================== TOURNAMENT')}
        ${KILDE.slice(KILDE.indexOf('async function reportTournamentResult('))}
        ${udsnit('function formatDuration(', '\n}\n')}\n}
        ${udsnit('function holdkampHoldNavne(', '// Står hold 1 i player1')}
        ${udsnit('function sideOrientering(', '// Delkampen banen er bundet til')}
        ${udsnit('function turneringSideNavne(', '\n}\n')}\n}
    `, sb);
    return sb;
}
const vundet = (t, gemt = Promise.resolve()) => t.saveMatchResult('Ida', 'Bo', 2, 0, 'player1', gemt);
const HK = { id: 7, team1_name: 'Hjem', team2_name: 'Ude', game: { id: 21, team1_player1: 'Bo', team2_player1: 'Ida' } };

test('resultatet sendes først, når serveren har slutstillingen', async () => {
    const t = tablet();
    await vundet(t);
    assert.deepEqual(t.sendt, []);
    assert.equal(t.lager.koe().length, 1);
    t.bekraeftResultater();
    await vm.runInContext('_koeSender', t);
    assert.equal(t.sendt.length, 1);
    const [navn, d] = t.sendt[0];
    assert.equal(navn, 'historik');
    assert.equal(d.gamesWon, '2-0');
    assert.equal(d.duration, '01:05');
    assert.equal(d.setScores, 'Ida 15-3 Bo, Ida 15-9 Bo');
    assert.match(d.klientId, /^k[a-z0-9]+$/);
    assert.equal(t.lager.koe().length, 0);
});

test('uden net bliver resultatet i køen og sendes én gang, når nettet er tilbage', async () => {
    const t = tablet({ net: false });
    await vundet(t);
    t.bekraeftResultater(); await vm.runInContext('_koeSender', t);
    assert.equal(t.lager.koe().length, 1);
    t.net = true;
    await t.sendResultater(); await t.sendResultater();
    assert.equal(t.sendt.filter(x => x[0] === 'historik').length, 1);
    assert.equal(t.lager.koe().length, 0);
});

test('holdkamp: rigtig vinder, og et genforsøg sender kun det, der mangler', async () => {
    const t = tablet();
    vm.runInContext('assignedHoldkampGameId = 21', t); t.activeTeamMatch = HK;
    await vundet(t);
    t.fejl = { holdkamp: 503 };
    t.bekraeftResultater(); await vm.runInContext('_koeSender', t);
    assert.equal(t.lager.koe().length, 1);
    t.fejl = null;
    await t.sendResultater();
    assert.deepEqual(t.sendt.map(x => x[0]), ['historik', 'holdkamp', 'holdkamp']);
    const [, tm, g, krop] = t.sendt[2];
    assert.deepEqual([tm, g, krop.status, krop.winnerTeam], [7, 21, 'finished', 2], 'Ida spiller for hold 2');
});

test('turnering: ingen række i kamphistorikken; ukendt kamp meldes ikke ind med en gættet vinder', async () => {
    const t = tablet();
    t.assignedTournamentMatchId = 9;
    t.activeTournament = { id: 2, matches: [{ id: 9, side1_player1: 'Ida', side2_player1: 'Bo' }] };
    await vundet(t); t.bekraeftResultater(); await vm.runInContext('_koeSender', t);
    assert.deepEqual(t.sendt.map(x => x[0]), ['turnering']);
    assert.equal(t.sendt[0][3].winnerTeam, 1);

    const u = tablet();
    u.assignedTournamentMatchId = 9; u.activeTournament = { id: 2, matches: [] };
    await vundet(u); u.bekraeftResultater(); await vm.runInContext('_koeSender', u);
    assert.deepEqual(u.sendt, []);
    assert.equal(u.lager.koe().length, 0);
});

test('ikke bundet: tildelingen slås op — men ikke banens næste kamp, når resultatet har ventet', async () => {
    const t = tablet({ bane: { holdkamp: HK } });
    await vundet(t); t.bekraeftResultater(); await vm.runInContext('_koeSender', t);
    assert.deepEqual(t.sendt.map(x => x[0]), ['historik', 'holdkamp']);

    const naeste = { ...HK, game: { id: 22, team1_player1: 'Per', team2_player1: 'Lis' } };
    const u = tablet({ net: false, bane: { holdkamp: naeste } });
    await vundet(u);
    u.lager.gemPost({ ...u.lager.koe()[0], at: Date.now() - 60000 });
    u.net = true; u.bekraeftResultater(); await vm.runInContext('_koeSender', u);
    assert.deepEqual(u.sendt.map(x => x[0]), ['historik']);
    assert.equal(u.sendt[0][1].alderSek, 60);
});

test('overtaget tælling og fortrudt matchbold: intet meldes ind', async () => {
    const t = tablet();
    await vundet(t, Promise.resolve().then(() => { t.serMed = true; t.slipUbekraeftede(); }));
    t.bekraeftResultater();
    assert.deepEqual(t.sendt, []);

    // Fortrudt, mens historikken er på vej: holdkampen sendes ikke bagefter
    const u = tablet();
    vm.runInContext('assignedHoldkampGameId = 21', u); u.activeTeamMatch = HK;
    await vundet(u);
    u.bekraeftResultater();
    u.lager.sletPost(u.lager.koe()[0].id);
    await vm.runInContext('_koeSender', u);
    assert.deepEqual(u.sendt.map(x => x[0]), ['historik']);
    assert.equal(u.lager.koe().length, 0);
});

test('et afslag fra serveren fjerner posten og siger det på skærmen', async () => {
    const t = tablet();
    t.fejl = { historik: 400 };
    await vundet(t); t.bekraeftResultater(); await vm.runInContext('_koeSender', t);
    assert.equal(t.lager.koe().length, 0);
    assert.equal(t.advarsler.length, 1);
});
