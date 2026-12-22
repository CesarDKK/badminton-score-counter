/** Tabel, cup og status, når resultater rettes, og når hold står helt lige. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeStandings } = require('../../utils/standings');
const { buildBracketStructure, buildSeedsFromConfig } = require('../../utils/bracket');
const { beregnCup, cupFaerdig, venterPaaValg, findLige } = require('../../utils/forloeb');

const point = { points_win: 3, points_draw: 1, points_loss: 0 };
const hold = (...navne) => navne.map((name, i) => ({ id: i + 1, name, tie_order: null }));
const kamp = (h, u, hs, us) => ({ home_team_id: h, away_team_id: u, home_score: hs, away_score: us, played: 1 });
const raekke = (r) => r.map((x) => x.team_name).join('');

// 1-2 og 3-4 i semifinalen, vinderne i kamp 3
const cup4 = () => [
  { id: 1, round: 1, home_seed: {}, away_seed: {}, home_team_id: 1, away_team_id: 2, next_match_id: 3, next_match_slot: 'home' },
  { id: 2, round: 1, home_seed: {}, away_seed: {}, home_team_id: 3, away_team_id: 4, next_match_id: 3, next_match_slot: 'away' },
  { id: 3, round: 2, home_team_id: null, away_team_id: null, next_match_id: null },
].map((m) => ({ home_score: null, away_score: null, played: 0, ...m }));
const saet = (ms, id, h, u) => ms.map((m) => (m.id === id ? { ...m, home_score: h, away_score: u, played: 1 } : m));
const faerdigCup = () => {
  let ms = beregnCup(saet(saet(cup4(), 1, 2, 0), 2, 1, 0), null, true).matches;
  ms = saet(ms, 3, 3, 1);
  assert.deepEqual([ms[2].home_team_id, ms[2].away_team_id], [1, 3]);
  assert.ok(cupFaerdig(ms, true));
  return ms;
};

test('samme vinder efter en rettelse: intet andet ændres', () => {
  const r = beregnCup(saet(faerdigCup(), 1, 5, 0), null, true);
  assert.deepEqual([r.aendret, r.tabte], [[], []]);
});

test('ny vinder: finalen får det rigtige hold, og dens resultat gælder ikke mere', () => {
  const r = beregnCup(saet(faerdigCup(), 1, 0, 1), null, true);
  const f = r.matches.find((m) => m.id === 3);
  assert.deepEqual([f.home_team_id, f.away_team_id, f.played, f.home_score], [2, 3, 0, null]);
  assert.deepEqual(r.tabte.map((m) => [m.id, m.home_team_id, m.home_score]), [[3, 1, 3]]);
  assert.equal(cupFaerdig(r.matches, true), false);
});

test('en ryddet cupkamp tager vinderen ud af næste runde', () => {
  const ryddet = faerdigCup().map((m) => (m.id === 2 ? { ...m, played: 0, home_score: null, away_score: null } : m));
  assert.equal(beregnCup(ryddet, null, true).matches.find((m) => m.id === 3).away_team_id, null);
});

test('nye hold fra puljerne: kun de berørte kampe mister resultatet', () => {
  const r = beregnCup(faerdigCup(), new Map([[1, { home: 1, away: 2 }], [2, { home: 3, away: 5 }]]), true);
  assert.deepEqual(r.tabte.map((m) => m.id), [2, 3]);
  assert.equal(r.matches.find((m) => m.id === 1).played, 1);
});

test('er puljerne ikke længere spillet færdig, tømmes cuppen', () => {
  const r = beregnCup(faerdigCup(), new Map(), false);
  assert.ok(r.matches.every((m) => !m.home_team_id && !m.away_team_id && !m.played));
  assert.equal(r.tabte.length, 3);
});

test('tre hold, der slår hinanden på skift, skilles af målene i deres egne kampe', () => {
  // Alle: 6 point, 5-3 i alt. Indbyrdes: A 3-2, B 2-2, C 2-3
  const ms = [kamp(1, 2, 2, 0), kamp(2, 3, 2, 0), kamp(3, 1, 2, 1), kamp(1, 4, 2, 1), kamp(2, 4, 3, 1), kamp(3, 4, 3, 0)];
  for (const navne of [['A', 'B', 'C', 'D'], ['C', 'B', 'A', 'D'], ['B', 'C', 'A', 'D']]) {
    const t = computeStandings(hold(...navne), ms, point);
    assert.deepEqual(t.map((r) => r.team_id), [1, 2, 3, 4]);
    assert.ok(t.every((r) => r.tie === null));
  }
});

test('helt lige hold: alfabetisk og uafklaret, til klubben vælger', () => {
  const h = hold('B', 'A', 'C');
  const ms = [kamp(1, 2, 1, 1), kamp(1, 3, 2, 0), kamp(2, 3, 2, 0)];
  let t = computeStandings(h, ms, point);
  assert.equal(raekke(t), 'ABC');
  assert.deepEqual(findLige(t), [{ team_ids: [2, 1], positions: [1, 2], resolved: false }]);
  assert.equal(venterPaaValg([{ standings: t }], new Set([1])), true);
  assert.equal(venterPaaValg([{ standings: t }], new Set([3])), false);
  h[0].tie_order = 1;
  assert.equal(findLige(computeStandings(h, ms, point))[0].resolved, false, 'et halvt valg gælder ikke');
  h[1].tie_order = 2;
  t = computeStandings(h, ms, point);
  assert.equal(raekke(t), 'BAC');
  assert.equal(venterPaaValg([{ standings: t }], new Set([1])), false);
});

test('hold fra samme pulje mødes ikke i første cupkamp, og puljevinderne har stadig frigangen', () => {
  for (let puljer = 2; puljer <= 16; puljer += 1) {
    for (const pl of [[1], [1, 2], [3, 4], [1, 2, 3], [1, 2, 3, 4]]) {
      const seeds = buildSeedsFromConfig({ source_placements: pl }, puljer);
      assert.equal(new Set(seeds.map((s) => `${s.pool_index}-${s.placement}`)).size, puljer * pl.length);
      assert.deepEqual(seeds.map((s) => s.placement), seeds.map((s) => s.placement).sort((a, b) => a - b));
      for (const m of buildBracketStructure(seeds)[0]) {
        if (m.home_seed && m.away_seed) assert.notEqual(m.home_seed.pool_index, m.away_seed.pool_index, `${puljer} puljer, nr. ${pl}`);
      }
    }
  }
});
