/**
 * En turnering eller holdkamp slettes, mens dens kampe står på baner: banerne
 * nulstilles (Jesper 2026-12-02 — navnene blev stående på baneoversigten).
 * Database og events er falske; banerne lever i et Map.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-hemmelighed-slet-turnering-mindst-32';
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || require('os').tmpdir();

const db = require('../../config/database');
let svar = async () => [];
let kald = [];
db.query = async (sql, params) => { kald.push({ sql, params }); return svar(sql, params); };
db.queryOne = async (sql, params) => { const r = await db.query(sql, params); return (Array.isArray(r) ? r[0] : r) || null; };

db.transaktion = (fn) => fn({ query: db.query, queryOne: db.queryOne });

const events = require('../../events/gameStateEvents');
let haendelser = [];
events.publishGameStateChange = (req, bane, type) => haendelser.push(`${bane}:${type}`);

const banerydning = require('../../config/banerydning');
const tournaments = require('../../routes/tournaments');
const teamMatches = require('../../routes/teamMatches');

// Baner 1–5 (id = 10 + nummer) med game_states i et Map; kampene til SELECT'en før sletningen
function verden(baner, kampe) {
    const gs = new Map(Object.entries(baner).map(([nr, r]) => [10 + Number(nr), r]));
    const v = { gs, sidste: [], slettet: false };
    haendelser = [];
    svar = async (sql, params) => {
        if (/FROM tournament_matches WHERE tournament_id = \? AND court_number IS NOT NULL/.test(sql)
            || /FROM team_match_games WHERE team_match_id = \? AND court_number IS NOT NULL/.test(sql)) return kampe;
        if (/SELECT \* FROM (tournaments|team_matches) WHERE id/.test(sql)) return [{ id: params[0], name: 'Stævne', team1_name: 'A', team2_name: 'B', status: 'active' }];
        if (/^SELECT (\*|d\.\*) FROM/.test(sql) && !/game_states/.test(sql)) return [];
        if (/DELETE FROM (tournaments|team_matches) WHERE id/.test(sql)) { v.slettet = true; return { affectedRows: 1 }; }
        if (/SELECT id FROM courts WHERE court_number/.test(sql)) return [{ id: 10 + Number(params[0]) }];
        if (/SELECT is_doubles FROM courts/.test(sql)) return [{ is_doubles: 0 }];
        if (/SELECT \* FROM game_states WHERE court_id/.test(sql)) { const r = v.gs.get(params[0]); return r ? [r] : []; }
        if (/DELETE FROM game_states WHERE court_id/.test(sql)) { v.gs.delete(params[0]); return { affectedRows: 1 }; }
        if (/INSERT INTO last_finished_matches/.test(sql)) { v.sidste.push(params[1]); return { affectedRows: 1 }; }
        return { affectedRows: 0 };
    };
    return v;
}
const stilling = (p1, p2, faerdig = false) => ({ player1_name: p1, player2_name: p2, player1_games: faerdig ? 2 : 0,
    player2_games: 0, match_completed: faerdig ? 1 : 0, set_scores_history: '[]' });

function rute(router, metode, sti) {
    const lag = router.stack.find(l => l.route && l.route.path === sti && l.route.methods[metode]);
    const h = lag.route.stack;
    return h[h.length - 1].handle;
}
async function koer(handler, req) {
    const res = { krop: null, status() { return this; }, json(j) { this.krop = j; return this; } };
    let fejl = null;
    await handler(req, res, (e) => { fejl = e; });
    if (fejl) throw fejl;
    return res.krop;
}

test('slet turnering: kampe i gang og "Kamp vundet" ryddes — en fremmed kamp på banen røres ikke', async () => {
    const v = verden({
        2: stilling('Johan Ketcherup', 'Alfred Kortslev'),
        3: stilling('Viggo Pointvig', 'Oscar Dropskov'),
        4: stilling('Ida Net', 'Eva Smash', true),
        5: stilling('Fremmed A', 'Fremmed B', true)
    }, [
        { court_number: 2, status: 'active', p1: 'Johan Ketcherup', p3: 'Alfred Kortslev' },
        { court_number: 3, status: 'active', p1: 'Viggo Pointvig', p3: 'Oscar Dropskov' },
        { court_number: 4, status: 'finished', p1: 'Ida Net', p3: 'Eva Smash' },
        { court_number: 5, status: 'finished', p1: 'Lone Lob', p3: 'Mia Drop' }
    ]);
    const krop = await koer(rute(tournaments, 'delete', '/:id'), { params: { id: '36' }, body: {} });
    assert.ok(v.slettet);
    assert.deepEqual(krop, { success: true, ryddet: [2, 3, 4], tilstandSlaaetFra: false });
    assert.deepEqual([...v.gs.keys()], [15], 'kun den fremmede kamp på bane 5 står tilbage');
    assert.deepEqual(v.sidste, ['Ida Net'], 'kun den færdige kamp gemmes til TV\'ets seneste resultat');
    for (const nr of [2, 3, 4]) {
        assert.ok(haendelser.includes(`${nr}:reset`) && haendelser.includes(`${nr}:assignment`), `bane ${nr} får besked`);
    }
});

test('slet turnering uden kampe på baner: ingen bane røres', async () => {
    const v = verden({ 2: stilling('A', 'B') }, []);
    const krop = await koer(rute(tournaments, 'delete', '/:id'), { params: { id: '7' }, body: {} });
    assert.deepEqual(krop, { success: true, ryddet: [], tilstandSlaaetFra: false });
    assert.equal(v.gs.size, 1);
    assert.deepEqual(haendelser, []);
});

test('slet holdkamp: delkampen på banen ryddes', async () => {
    const v = verden({ 1: stilling('Anna', 'Bo') }, [{ court_number: 1, status: 'active', p1: 'Anna', p3: 'Bo' }]);
    const krop = await koer(rute(teamMatches, 'delete', '/:id'), { params: { id: '3' }, body: {} });
    assert.deepEqual(krop, { success: true, ryddet: [1] });
    assert.equal(v.gs.size, 0);
});

test('to kampe fra samme bane (en færdig, en i gang): banen ryddes én gang, intet gemmes', async () => {
    const kampe = [
        { court_number: 2, status: 'finished', p1: 'A', p3: 'B' },
        { court_number: 2, status: 'active', p1: 'C', p3: 'D' }
    ];
    const v = verden({ 2: stilling('C', 'D') }, kampe);
    assert.deepEqual(await banerydning.rydBanerForSlettedeKampe(kampe, {}), [2]);
    assert.equal(v.gs.size, 0);
    assert.deepEqual(v.sidste, []);
});
