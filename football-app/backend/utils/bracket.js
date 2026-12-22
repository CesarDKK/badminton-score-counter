function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function seedingOrder(size) {
  if (size === 1) return [1];
  const prev = seedingOrder(size / 2);
  const out = [];
  for (const s of prev) {
    out.push(s);
    out.push(size + 1 - s);
  }
  return out;
}

function buildBracketStructure(seeds) {
  const size = nextPowerOfTwo(seeds.length);
  const order = seedingOrder(size);
  const slots = order.map((seedNum) => (seedNum <= seeds.length ? seeds[seedNum - 1] : null));

  const rounds = [];
  let currentRound = [];
  for (let i = 0; i < slots.length; i += 2) {
    currentRound.push({
      bracket_position: i / 2 + 1,
      home_seed: slots[i],
      away_seed: slots[i + 1],
    });
  }
  rounds.push(currentRound);

  let matchesInRound = currentRound.length / 2;
  let round = 2;
  while (matchesInRound >= 1) {
    const r = [];
    for (let i = 0; i < matchesInRound; i += 1) {
      r.push({ bracket_position: i + 1, home_seed: null, away_seed: null });
    }
    rounds.push(r);
    if (matchesInRound === 1) break;
    matchesInRound = matchesInRound / 2;
    round += 1;
  }

  return rounds;
}

function buildSeedsFromConfig(cupConfig, numPools) {
  const placements = cupConfig.source_placements.slice().sort((a, b) => a - b);
  const seeds = [];
  for (const placement of placements) {
    for (let poolIdx = 0; poolIdx < numPools; poolIdx += 1) {
      seeds.push({ pool_index: poolIdx, placement });
    }
  }
  return spredPuljer(seeds);
}

/**
 * Hold fra samme pulje skal mødes så sent som muligt, og aldrig i første cupkamp, når det kan
 * undgås. Kun hold med samme placering bytter plads, så puljevinderne stadig er seedet øverst.
 */
function spredPuljer(seeds) {
  const ud = seeds.slice();
  const pos = new Map(seedingOrder(nextPowerOfTwo(ud.length)).map((nr, i) => [nr - 1, i]));
  // Runden, hvor to pladser i skemaet kan mødes (1 = første runde)
  const runde = (a, b) => 32 - Math.clz32(pos.get(a) ^ pos.get(b));
  const pris = () => {
    let sum = 0;
    for (let i = 0; i < ud.length; i += 1) {
      for (let j = i + 1; j < ud.length; j += 1) {
        if (ud[i].pool_index === ud[j].pool_index) sum += 1000 ** (4 - Math.min(4, runde(i, j)));
      }
    }
    return sum;
  };
  let nu = pris();
  for (let bedre = true; bedre;) {
    bedre = false;
    for (let i = ud.length - 1; i > 0; i -= 1) {
      for (let j = i - 1; j >= 0 && ud[j].placement === ud[i].placement; j -= 1) {
        [ud[i], ud[j]] = [ud[j], ud[i]];
        const ny = pris();
        if (ny < nu) { nu = ny; bedre = true; } else [ud[i], ud[j]] = [ud[j], ud[i]];
      }
    }
  }
  return ud;
}

/**
 * Frigange: er der ikke 2, 4, 8 eller 16 hold i en cup, mangler nogle kampe en modstander.
 * Holdet går da direkte videre — kampen skal aldrig spilles.
 *
 * matches: cuppens rækker fra cup_matches. startet: puljerne er spillet, så en tom plads i
 * første runde også er tom for altid (en pulje havde færre hold end ventet).
 * Returnerer { tomme: Map(id → { home, away }), flyt: [{ match_id, slot, team_id }] }, hvor
 * tomme er kampe med mindst én plads, der aldrig fyldes.
 */
function findByes(matches, startet) {
  const kampe = matches.map((m) => ({ ...m })).sort((a, b) => a.round - b.round);
  const efterId = new Map(kampe.map((m) => [m.id, m]));
  const doed = new Map();   // "id:slot" → pladsen fyldes aldrig
  const tomme = new Map();
  const flyt = [];
  for (const m of kampe) {
    const tom = {};
    for (const slot of ['home', 'away']) {
      tom[slot] = m.round === 1
        ? !m[`${slot}_seed`] || (!!startet && !m[`${slot}_team_id`])
        : doed.get(`${m.id}:${slot}`) === true;
    }
    if (!tom.home && !tom.away) continue;
    tomme.set(m.id, tom);
    const naeste = m.next_match_id && efterId.get(m.next_match_id);
    if (!naeste) continue;
    if (tom.home && tom.away) { doed.set(`${naeste.id}:${m.next_match_slot}`, true); continue; }
    const hold = tom.home ? m.away_team_id : m.home_team_id;
    if (startet && hold) {
      naeste[`${m.next_match_slot}_team_id`] = hold;
      flyt.push({ match_id: naeste.id, slot: m.next_match_slot, team_id: hold });
    }
  }
  return { tomme, flyt };
}

module.exports = { findByes, buildBracketStructure, buildSeedsFromConfig, nextPowerOfTwo, seedingOrder };
