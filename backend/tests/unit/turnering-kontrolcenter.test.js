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

test('estimat: ved 1-0 kan der komme et tredje sæt — i det afgørende sæt ikke', () => {
    const k = { score: [5, 5], gameMode: '21' };
    const eet = Estimat.restTid({ ...k, games: [1, 0], saet: ['21-18'], elapsedSec: 15 * 60 });
    const afgoerende = Estimat.restTid({ ...k, games: [1, 1], saet: ['21-18', '18-21'], elapsedSec: 30 * 60 });
    assert.ok(afgoerende.sek < eet.sek);
    // Første sæt 5-5: mindst ét sæt mere efter dette
    const foerste = Estimat.restTid({ ...k, games: [0, 0], saet: [], elapsedSec: 4 * 60 });
    assert.ok(foerste.sek > eet.sek);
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
