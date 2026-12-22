const { computeStandings } = require('./standings');
const { beregnCup, cupFaerdig, venterPaaValg, findLige } = require('./forloeb');

// Multi-tenant: alle queries scoped via clubId.

function safeParse(v) {
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (_) { return null; }
  }
  return v;
}

function fejl(status, message, ekstra) {
  return Object.assign(new Error(message), { status, ekstra });
}

/** Turneringens puljer med hold, kampe og tabel */
async function hentPuljer(conn, tournament, clubId) {
  const [pools] = await conn.query(
    'SELECT id, name, pool_index FROM pools WHERE tournament_id = ? AND club_id = ? ORDER BY pool_index',
    [tournament.id, clubId]
  );
  const poolIds = pools.map((p) => p.id);
  if (poolIds.length === 0) return [];
  const [teams] = await conn.query(
    'SELECT id, pool_id, name, logo_path, team_index, tie_order FROM teams WHERE pool_id IN (?) AND club_id = ?',
    [poolIds, clubId]
  );
  const [matches] = await conn.query(
    'SELECT * FROM pool_matches WHERE pool_id IN (?) AND club_id = ?',
    [poolIds, clubId]
  );
  return pools.map((pool) => {
    const egne = matches.filter((m) => m.pool_id === pool.id);
    const hold = teams.filter((t) => t.pool_id === pool.id);
    return {
      pool,
      teams: hold,
      matches: egne,
      standings: computeStandings(hold, egne, tournament),
      all_played: egne.length > 0 && egne.every((m) => m.played),
    };
  });
}

/**
 * Regner cuppen og turneringens status ud igen efter en ændring.
 * fraPuljer: puljerne er ændret, så første runde sættes på ny. Ellers bliver den stående.
 * bekraeft: brugeren har sagt ja til, at cupresultater slettes. Uden det giver en ændring,
 * der koster resultater, en 409 med kampene — og intet er gemt (transaktionen rulles tilbage).
 */
async function genberegn(conn, tournament, clubId, { fraPuljer, bekraeft }) {
  const puljer = await hentPuljer(conn, tournament, clubId);
  const spillet = puljer.length > 0 && puljer.every((p) => p.all_played);
  const [cups] = await conn.query(
    'SELECT id, name, source_placements FROM cups WHERE tournament_id = ? AND club_id = ? ORDER BY cup_index',
    [tournament.id, clubId]
  );
  const [cupMatches] = cups.length
    ? await conn.query('SELECT * FROM cup_matches WHERE cup_id IN (?) AND club_id = ?', [cups.map((c) => c.id), clubId])
    : [[]];

  // Er cuppen først i gang, venter den ikke: så gælder den alfabetiske rækkefølge, til klubben vælger
  const iGang = ['cup_stage', 'finished'].includes(tournament.status);
  const placeringer = new Set(cups.flatMap((c) => safeParse(c.source_placements) || []));
  const startet = fraPuljer
    ? spillet && (iGang || !venterPaaValg(puljer, placeringer))
    : iGang;

  const pladser = new Map(puljer.map((p) => [p.pool.pool_index, new Map(p.standings.map((r) => [r.position, r.team_id]))]));
  const holdFor = (seed) => {
    const s = safeParse(seed);
    return (s && pladser.get(s.pool_index) && pladser.get(s.pool_index).get(s.placement)) || null;
  };

  const tabte = [];
  let faerdig = true;
  for (const cup of cups) {
    const egne = cupMatches.filter((m) => m.cup_id === cup.id);
    const foerste = fraPuljer
      ? new Map(egne.filter((m) => m.round === 1).map((m) => [m.id, { home: holdFor(m.home_seed), away: holdFor(m.away_seed) }]))
      : null;
    const nu = beregnCup(egne, foerste, startet);
    tabte.push(...nu.tabte.map((m) => ({ ...m, cup: cup.name })));
    if (!cupFaerdig(nu.matches, startet)) faerdig = false;
    for (const id of nu.aendret) {
      const m = nu.matches.find((x) => x.id === id);
      await conn.query(
        `UPDATE cup_matches SET home_team_id = ?, away_team_id = ?, home_score = ?, away_score = ?,
                played = ?, played_at = IF(?, played_at, NULL)
          WHERE id = ? AND club_id = ?`,
        [m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.played, m.played, id, clubId]
      );
    }
  }

  if (tabte.length > 0 && !bekraeft) {
    const navne = new Map(puljer.flatMap((p) => p.teams.map((t) => [t.id, t.name])));
    throw fejl(409, 'Cup results will be deleted', {
      code: 'cup_results_lost',
      matches: tabte.map((m) => ({
        cup: m.cup, home: navne.get(m.home_team_id) || '', away: navne.get(m.away_team_id) || '',
        home_score: m.home_score, away_score: m.away_score,
      })),
    });
  }

  let status;
  if (startet && cups.length > 0) status = faerdig ? 'finished' : 'cup_stage';
  else if (spillet && cups.length === 0) status = 'finished';
  else status = puljer.some((p) => p.matches.some((m) => m.played)) ? 'pool_stage' : 'setup';
  if (status !== tournament.status) {
    await conn.query('UPDATE tournaments SET status = ? WHERE id = ? AND club_id = ?', [status, tournament.id, clubId]);
  }
}

const gruppeNoegle = (ids) => ids.slice().sort((a, b) => a - b).join(',');

/**
 * Et valg af rækkefølge gælder kun de hold, det blev truffet for. Er det nu andre hold, der
 * står lige, glemmes valget, og klubben spørges igen.
 */
async function glemGamleValg(conn, foer, efter, clubId) {
  const kendte = new Set(foer.flatMap((p) => findLige(p.standings).map((g) => gruppeNoegle(g.team_ids))));
  const beholdes = new Set(efter.flatMap((p) => findLige(p.standings))
    .filter((g) => kendte.has(gruppeNoegle(g.team_ids))).flatMap((g) => g.team_ids));
  const glem = efter.flatMap((p) => p.teams).filter((t) => t.tie_order !== null && !beholdes.has(t.id)).map((t) => t.id);
  if (glem.length) await conn.query('UPDATE teams SET tie_order = NULL WHERE id IN (?) AND club_id = ?', [glem, clubId]);
}

module.exports = { hentPuljer, genberegn, glemGamleValg, gruppeNoegle, fejl };
