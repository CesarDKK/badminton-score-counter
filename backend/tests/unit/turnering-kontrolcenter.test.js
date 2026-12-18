/**
 * Turneringens kontrolcenter (migration 059):
 * - skønnet over, hvornår kampen på banen er færdig (frontend/js/turnering-estimat.js)
 * - næste kamp i kø til en bane kommer på, når banen er ryddet efter en færdig
 *   kamp — og kun når banen er ledig (config/turneringKoe.js)
 * - PUT …/matches/:id: naesteBane, tsTastet og kaldtOp — kun admin
 *
 * Databasen efterlignes med en optager. Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const Estimat = require(path.join(__dirname, '../../../frontend/js/turnering-estimat.js'));

// ---------- Falsk database ----------
const db = require('../../config/database');
let svar = async () => [];
let kald = [];
db.query = async (sql, params) => { kald.push({ sql, params }); return svar(sql, params); };
db.queryOne = async (sql, params) => { const r = await db.query(sql, params); return (Array.isArray(r) ? r[0] : r) || null; };
const nulstil = (fn = async () => []) => { svar = fn; kald = []; };

const koe = require('../../config/turneringKoe');

// ---------- Skønnet ----------

test('estimat: en kamp, der ikke er begyndt, tager 20-40 min i 21-point', () => {
    const sek = Estimat.helKamp('21');
    assert.ok(sek > 20 * 60 && sek < 40 * 60, `${sek} sek`);
    assert.ok(Estimat.helKamp('15') < sek, '15-point er kortere');
});

test('estimat: tæt på matchbold er der kort tid tilbage', () => {
    const r = Estimat.restTid({ score: [20, 12], games: [1, 0], saet: ['21-15'], elapsedSec: 22 * 60, gameMode: '21' });
    assert.ok(r.sek < 3 * 60, `${r.sek} sek`);
    assert.equal(r.sikker, true);
});

test('estimat: ved 1-0 kan der komme et tredje sæt — to udfald, ikke et gennemsnit', () => {
    const k = { score: [5, 5], gameMode: '21' };
    const eet = Estimat.restTid({ ...k, games: [1, 0], saet: ['21-18'], elapsedSec: 15 * 60 });
    // Kort: kampen slutter med dette sæt. Lang: et helt sæt (+ pauser) mere
    assert.ok(eet.lang - eet.kort > 8 * 60, `${eet.kort} / ${eet.lang}`);
    assert.equal(eet.sek, eet.kort);
    // I det afgørende sæt er der kun ét udfald
    const afgoerende = Estimat.restTid({ ...k, games: [1, 1], saet: ['21-18', '18-21'], elapsedSec: 30 * 60 });
    assert.equal(afgoerende.lang, afgoerende.kort);
    // Første sæt 5-5: mindst ét sæt mere efter dette, højst to
    const foerste = Estimat.restTid({ ...k, games: [0, 0], saet: [], elapsedSec: 4 * 60 });
    assert.ok(foerste.kort > eet.kort);
    assert.ok(foerste.lang - foerste.kort > 8 * 60);
    // Mellem 1. og 2. sæt: ét eller to hele sæt
    const mellem = Estimat.restTid({ score: [21, 18], games: [1, 0], saet: ['21-18'], elapsedSec: 12 * 60,
        gameMode: '21', mellemSaet: true, pauseSekTilbage: 60 });
    assert.ok(mellem.lang - mellem.kort > 8 * 60);
});

test('estimat: golden set (ét sæt) — kun resten af sættet', () => {
    const r = Estimat.restTid({ score: [10, 10], games: [0, 0], saet: [], elapsedSec: 8 * 60, gameMode: '21', setsToWin: 1 });
    const to = Estimat.restTid({ score: [10, 10], games: [0, 0], saet: [], elapsedSec: 8 * 60, gameMode: '21' });
    assert.ok(r.sek < to.sek);
});

test('estimat: kampens eget tempo vejer — en langsom kamp får mere tid', () => {
    const hurtig = Estimat.restTid({ score: [10, 8], games: [0, 0], saet: [], elapsedSec: 5 * 60, gameMode: '21' });
    const langsom = Estimat.restTid({ score: [10, 8], games: [0, 0], saet: [], elapsedSec: 12 * 60, gameMode: '21' });
    assert.ok(langsom.sek > hurtig.sek);
});

test('estimat: pausen mellem sæt tæller med, og pointene er det afsluttede sæts', () => {
    const r = Estimat.restTid({ score: [21, 15], games: [1, 0], saet: ['21-15'], elapsedSec: 14 * 60,
        gameMode: '21', mellemSaet: true, pauseSekTilbage: 90 });
    assert.ok(r.sek > 90 + 10 * 60, `${r.sek} sek — et helt sæt mere`);
});

test('estimat: dagens kampe giver tempoet, først fra tre kampe', () => {
    assert.equal(Estimat.tempoFraKampe([1500, 1600], '21'), null);
    const tempo = Estimat.tempoFraKampe([1200, 1300, 1400], '21');
    assert.ok(tempo > 8 && tempo < 30, String(tempo));
    assert.ok(Estimat.helKamp('21', tempo) < Estimat.helKamp('21', tempo * 1.5));
});

// ---------- Køen ----------

test('kø: ledig bane = ingen stilling, eller en, der ikke er begyndt', () => {
    assert.equal(koe.stillingLedig(null), true);
    assert.equal(koe.stillingLedig({ player1_score: 0, player2_score: 0, player1_games: 0, player2_games: 0 }), true);
    assert.equal(koe.stillingLedig({ match_completed: 1 }), false);
    assert.equal(koe.stillingLedig({ match_start_time: new Date() }), false);
    assert.equal(koe.stillingLedig({ player1_score: 3 }), false);
});

const KAMP = { id: 7, tournament_id: 1, doubles: 1, label: 'U13 A HD — Semifinale',
    side1_player1: 'Anna', side1_player2: 'Bo', side2_player1: 'Cai', side2_player2: 'Dan' };

function banen({ kø = KAMP, stilling = null, turneringIGang = null, delkamp = null, opdateret = 1 } = {}) {
    return async (sql) => {
        if (/m\.naeste_bane = \?/.test(sql) && /SELECT/.test(sql)) return kø ? [kø] : [];
        if (/SELECT id FROM courts/.test(sql)) return [{ id: 33 }];
        if (/SELECT \* FROM game_states/.test(sql)) return stilling ? [stilling] : [];
        if (/FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id\s+WHERE t.status = 'active' AND m.court_number/.test(sql)) return turneringIGang ? [turneringIGang] : [];
        if (/FROM team_match_games/.test(sql)) return delkamp ? [delkamp] : [];
        if (/^\s*UPDATE tournament_matches/.test(sql)) return { affectedRows: opdateret };
        return [];
    };
}

test('kø: kampen kommer på en ledig bane — navnene skrives, og den står ikke i kø mere', async () => {
    nulstil(banen());
    const id = await koe.saetNaesteKampPaa(3, {});
    assert.equal(id, 7);
    const upd = kald.find(k => /^\s*UPDATE tournament_matches/.test(k.sql));
    assert.match(upd.sql, /status = 'active'/);
    assert.match(upd.sql, /naeste_bane = NULL/);
    assert.match(upd.sql, /AND status = 'pending' AND naeste_bane = \?/);
    assert.deepEqual(upd.params, [3, 7, 3]);
    const ins = kald.find(k => /INSERT INTO game_states/.test(k.sql));
    assert.deepEqual(ins.params, [33, 'Anna', 'Bo', 'Cai', 'Dan']);
    assert.ok(kald.some(k => /UPDATE courts SET is_active = TRUE, is_doubles = \?/.test(k.sql) && k.params[0] === true));
});

test('kø: intet sker, når banen ikke er ledig', async () => {
    for (const forhold of [
        { stilling: { player1_score: 4, player2_score: 2 } },
        { stilling: { match_completed: 1 } },
        { turneringIGang: { id: 5 } },
        { delkamp: { id: 9 } },
        { kø: null },
        { opdateret: 0 }   // en anden rydning tog kampen først
    ]) {
        nulstil(banen(forhold));
        assert.equal(await koe.saetNaesteKampPaa(3, {}), null, JSON.stringify(forhold));
        assert.ok(!kald.some(k => /INSERT INTO game_states/.test(k.sql)), JSON.stringify(forhold));
    }
});

test('kø: en databasefejl vælter ikke rydningen', async () => {
    nulstil(async () => { throw new Error('Unknown column naeste_bane'); });
    const log = console.error; console.error = () => {};
    try { assert.equal(await koe.saetNaesteKampPaa(3, {}), null); }
    finally { console.error = log; }
});

// ---------- Stream den enkelte turneringskamp ----------

const ls = require('../../screens/livestream');
const NU = 1_800_000_000_000;
const OPS = { enabled: 1, stream_key: 'abcd-efgh-ijkl-mnop', stream_url: ls.STANDARD_URL, overlay: 1 };
const gsKamp = (ekstra = {}) => ({
    player1_name: 'Hansen', player1_name2: 'Makker 1', player1_score: 3, player1_games: 0,
    player2_name: 'Jensen', player2_name2: 'Makker 2', player2_score: 1, player2_games: 0,
    match_start_time: new Date(NU - 5 * 60000), match_end_time: null, match_completed: 0,
    set_scores_history: '[]', updated_at: new Date(NU - 60000), ...ekstra
});

test('stream: en turneringskamp med ja sendes, mens den spilles — én video pr. kamp', () => {
    const b = ls.beslutning({ opsaetning: OPS, gs: gsKamp(), turneringskamp: { id: 42 }, nu: NU });
    assert.equal(b.send, true);
    assert.equal(b.grund, 'turneringskamp');
    assert.equal(b.delkamp, -42, 'minus: forveksles aldrig med en delkamps id');
    // Uden ja: som før (sendes ikke af sig selv)
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gsKamp(), nu: NU }).send, false);
    // Ny kamp på banen → ny video
    assert.equal(ls.ytSkiftDelkamp({ yt_broadcast_id: 'x', yt_delkamp: -42 }, { send: true, delkamp: -43 }), true);
});

test('stream: ikke uden kamp på banen, ikke på en badmintonplanner-bane, ikke når slået fra', () => {
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, sidste: null, turneringskamp: { id: 1 }, nu: NU }).send, false);
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gsKamp(), planner: { court_number: 1 }, turneringskamp: { id: 1 }, nu: NU }).send, false);
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, enabled: 0 }, gs: gsKamp(), turneringskamp: { id: 1 }, nu: NU }).send, false);
});

test('stream: titlen har rækken og runden, aldrig spillernes navne', () => {
    const t = ls.ytTitel({ grund: 'turneringskamp', bane: 3, raekke: 'U13 A HS — Semifinale', klubnavn: 'Lyngby', nu: NU });
    assert.match(t, /^U13 A HS — Semifinale – Lyngby \(bane 3, /);
});

// ---------- Fortryd sidste point efter matchbolden ----------

const melding = require('../../taeller/resultatMelding');
const AFGJORT = {
    match_completed: 1, player1_name: 'Anna', player1_name2: 'Makker 1', player2_name: 'Berit', player2_name2: 'Makker 2',
    player1_games: 2, player2_games: 0,
    set_scores_history: JSON.stringify([
        { player1Name: 'Anna', player2Name: 'Berit', score: '15-9' },
        { player1Name: 'Anna', player2Name: 'Berit', score: '15-12' }])
};

test('fortryd: turneringskampen, der lige blev meldt ind fra banen, står i gang igen', async () => {
    nulstil(async (sql) => {
        if (/FROM team_match_games/.test(sql)) return [];
        if (/FROM tournament_matches m/.test(sql)) return [{ id: 9, doubles: 0, side1_player1: 'Anna', side2_player1: 'Berit' }];
        if (/^\s*UPDATE tournament_matches/.test(sql)) return { affectedRows: 1 };
        return [];
    });
    const r = await melding.genaabnAfgjortKamp({}, 4, AFGJORT, { erDouble: false });
    assert.deepEqual(r, { type: 'turnering', id: 9 });
    const opslag = kald.find(k => /FROM tournament_matches m/.test(k.sql));
    assert.match(opslag.sql, /m\.status = 'finished'/);
    assert.match(opslag.sql, new RegExp(`INTERVAL ${melding.GENAABN_SEK} SECOND`));
    const upd = kald.find(k => /^\s*UPDATE tournament_matches/.test(k.sql));
    assert.match(upd.sql, /status = 'active', finished_at = NULL, winner_team = NULL, set_scores = NULL/);
    assert.match(upd.sql, /ts_tastet = FALSE/);
});

test('fortryd: en anden kamps navne eller single/double åbner intet', async () => {
    for (const kamp of [
        { id: 9, doubles: 0, side1_player1: 'Clara', side2_player1: 'Dorthe' },
        { id: 9, doubles: 1, side1_player1: 'Anna', side2_player1: 'Berit' }
    ]) {
        nulstil(async (sql) => (/FROM tournament_matches m/.test(sql) ? [kamp] : /^\s*UPDATE/.test(sql) ? { affectedRows: 1 } : []));
        assert.equal(await melding.genaabnAfgjortKamp({}, 4, AFGJORT, { erDouble: false }), null);
        assert.ok(!kald.some(k => /^\s*UPDATE/.test(k.sql)));
    }
});

test('kontrolcenteret: to sluttider på banen, intet "forventet slut" for turneringen', () => {
    const kc = require('fs').readFileSync(path.join(__dirname, '../../../frontend/admin-turnering.js'), 'utf8');
    assert.match(kc, /b\.rest = r\.kort;\s*b\.lang = r\.lang;/);
    assert.match(kc, /linje\('Ved 3\. sæt', b\.lang/);
    assert.doesNotMatch(kc, /Forventet slut/);
});

test('kontrolcenteret: advarslen om manglende navne først 30 min før kampens start', () => {
    const kc = require('fs').readFileSync(path.join(__dirname, '../../../frontend/admin-turnering.js'), 'utf8').replace(/\r/g, '');
    const a = kc.indexOf('const kcManglerNavn = ');
    const b = kc.indexOf('function kcHold(');
    const ctx = {};
    require('vm').runInNewContext(kc.slice(a, b) + '\nthis.snart = kcManglerNavneSnart;', ctx);
    const nu = new Date(2026, 10, 28, 12, 0).getTime();
    const kamp = (tid, navn = '?') => ({ planned_time: tid, side1_player1: 'Anna Holm', side2_player1: navn });
    assert.equal(ctx.snart(kamp('2026-11-28 14:00'), nu), false, 'om 2 timer: ingen advarsel');
    assert.equal(ctx.snart(kamp('2026-11-28 12:31'), nu), false, 'om 31 min');
    assert.equal(ctx.snart(kamp('2026-11-28 12:30'), nu), true, 'om 30 min');
    assert.equal(ctx.snart(kamp('2026-11-28 11:45'), nu), true, 'forsinket');
    assert.equal(ctx.snart(kamp(null), nu), true, 'uden planlagt tid: med det samme');
    assert.equal(ctx.snart(kamp('2026-11-28 12:10', 'Sofie Lund'), nu), false, 'har navne');
    // Alle tre steder bruger den samme regel; "Ret navne" kan altid bruges
    assert.equal((kc.match(/ventende\.filter\(m => kcManglerNavneSnart\(m\)\)\.length/g) || []).length, 2);
    assert.match(kc, /if \(f\.mangler && !kcManglerNavneSnart\(m\)\) return false;/);
    assert.match(kc, /if \(kcManglerNavne\(m\)\) maerker\.push\(`<button class="kc-link"[^`]*Ret navne/);
});

test('kontrolcenteret: banerne fylder feltet — kolonner og rækker efter antal baner og skærm', () => {
    const kc = require('fs').readFileSync(path.join(__dirname, '../../../frontend/admin-turnering.js'), 'utf8').replace(/\r/g, '');
    const a = kc.indexOf('const KC_KORT = ');
    const b = kc.indexOf('let kcLayoutObs');
    const ctx = {};
    require('vm').runInNewContext(kc.slice(a, b) + '\nthis.vaelg = kcVaelgLayout;', ctx);
    const v = (n, W, H) => { const x = ctx.vaelg(n, W, H, 12); return x && `${x.kol}x${x.raekker}`; };
    // Banefeltet på en skærm på 1920 × 1000 (med de 7+ banernes smallere højre kolonne)
    assert.equal(v(5, 1148, 868), '3x2', '5 baner: 3 + 2 i fuld højde, ikke 4 + 1');
    assert.equal(v(6, 1148, 868), '3x2');
    assert.equal(v(4, 1148, 868), '2x2');
    assert.equal(v(8, 1249, 868), '4x2');
    assert.equal(v(10, 1249, 868), '4x3');
    // Skalaen: større end 1, når der er plads; aldrig over loftet eller under gulvet
    const fem = ctx.vaelg(5, 1148, 868, 12);
    assert.ok(fem.s > 1 && fem.s <= 1.8, String(fem.s));
    assert.ok(ctx.vaelg(1, 3000, 2000, 12).s <= 1.8);
    assert.ok(ctx.vaelg(10, 1249, 868, 12).s >= 0.75);
    // For mange baner eller for lille felt: ingen fyld (feltet ruller som før)
    assert.equal(v(16, 1249, 868), null);
    assert.equal(v(5, 842, 700), null, 'bærbar: 5 baner ruller i to kolonner');
});
