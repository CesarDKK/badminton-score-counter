/** Cup med et antal hold, der ikke er 2, 4, 8 eller 16: holdene uden modstander går videre. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBracketStructure, buildSeedsFromConfig, findByes } = require('../../utils/bracket');

// Bygger rækkerne, som routes/tournaments.js gør, med hold-id 1..n efter seedning
function cup(puljer, placeringer, mangler = []) {
  const seeds = buildSeedsFromConfig({ source_placements: placeringer }, puljer);
  const rk = [];
  buildBracketStructure(seeds).forEach((runde, r) => runde.forEach((m, i) => {
    const hold = (s) => { const n = s ? seeds.indexOf(s) + 1 : null; return mangler.includes(n) ? null : n; };
    rk.push({ id: `${r}-${i}`, round: r + 1, home_seed: m.home_seed, away_seed: m.away_seed,
      home_team_id: hold(m.home_seed), away_team_id: hold(m.away_seed), played: 0, next_match_id: null, next_match_slot: null });
  }));
  rk.forEach((m) => {
    const [r, i] = m.id.split('-').map(Number);
    if (rk.some((x) => x.id === `${r + 1}-${Math.floor(i / 2)}`)) { m.next_match_id = `${r + 1}-${Math.floor(i / 2)}`; m.next_match_slot = i % 2 ? 'away' : 'home'; }
  });
  return rk;
}

// Spiller cuppen igennem: hver kamp med to hold afgøres, og vinderen flyttes
function spil(rk) {
  let kampe = 0;
  for (let vagt = 0; vagt < 50; vagt++) {
    for (const f of findByes(rk, true).flyt) rk.find((m) => m.id === f.match_id)[`${f.slot}_team_id`] = f.team_id;
    const m = rk.find((x) => !x.played && x.home_team_id && x.away_team_id);
    if (!m) break;
    m.played = 1; kampe++;
    const n = rk.find((x) => x.id === m.next_match_id);
    if (n) n[`${m.next_match_slot}_team_id`] = Math.min(m.home_team_id, m.away_team_id);
  }
  const { tomme } = findByes(rk, true);
  return { kampe, faerdig: rk.every((m) => m.played || tomme.has(m.id)) };
}

for (const [puljer, pl] of [[1, [1, 2]], [3, [1]], [2, [1, 2]], [5, [1]], [3, [1, 2]], [7, [1]], [4, [1, 2]], [3, [1, 2, 3]], [4, [1, 2, 3]], [8, [1, 2]]]) {
  test(`${puljer * pl.length} hold i cuppen kan spilles færdig`, () => {
    const r = spil(cup(puljer, pl));
    assert.equal(r.kampe, puljer * pl.length - 1);
    assert.ok(r.faerdig);
  });
}

test('en pulje havde færre hold end ventet: pladsen bliver en frigang', () => {
  assert.deepEqual(spil(cup(4, [1, 2], [8])), { kampe: 6, faerdig: true });
  assert.deepEqual(spil(cup(4, [1, 2], [1, 8])), { kampe: 5, faerdig: true });
});

test('før puljerne er spillet, er kun de faste frigange kendt, og intet hold flyttes', () => {
  const rk = cup(3, [1, 2]).map((m) => ({ ...m, home_team_id: null, away_team_id: null }));
  const r = findByes(rk, false);
  assert.equal(r.flyt.length, 0);
  assert.equal(r.tomme.size, 2);
});
