function emptyRow(team) {
  return {
    team_id: team.id,
    team_name: team.name,
    logo_path: team.logo_path,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goals_for: 0,
    goals_against: 0,
    goal_diff: 0,
    points: 0,
    tie: null,
    tie_resolved: false,
  };
}

function computeStandings(teams, matches, scoring) {
  const { points_win, points_draw, points_loss } = scoring;
  const rows = new Map();
  teams.forEach((t) => rows.set(t.id, emptyRow(t)));

  for (const m of matches) {
    if (!m.played) continue;
    const home = rows.get(m.home_team_id);
    const away = rows.get(m.away_team_id);
    if (!home || !away) continue;

    home.played += 1;
    away.played += 1;
    home.goals_for += m.home_score;
    home.goals_against += m.away_score;
    away.goals_for += m.away_score;
    away.goals_against += m.home_score;

    if (m.home_score > m.away_score) {
      home.wins += 1;
      away.losses += 1;
      home.points += points_win;
      away.points += points_loss;
    } else if (m.home_score < m.away_score) {
      away.wins += 1;
      home.losses += 1;
      away.points += points_win;
      home.points += points_loss;
    } else {
      home.draws += 1;
      away.draws += 1;
      home.points += points_draw;
      away.points += points_draw;
    }
  }

  rows.forEach((r) => { r.goal_diff = r.goals_for - r.goals_against; });

  const valg = new Map(teams.map((t) => [t.id, t.tie_order]));
  const list = [];
  let gruppe = 0;
  for (const lige of opdel([...rows.values()], (r) => [r.points, r.goal_diff, r.goals_for])) {
    for (const helt of indbyrdes(lige, matches, scoring)) {
      helt.sort((x, y) => x.team_name.localeCompare(y.team_name));
      if (helt.length > 1) {
        // Intet på banen skiller holdene. Klubben vælger rækkefølgen (teams.tie_order);
        // indtil da står de alfabetisk, og tie_resolved er false.
        gruppe += 1;
        const numre = helt.map((r) => valg.get(r.team_id));
        const valgt = numre.every((n) => n != null) && new Set(numre).size === numre.length;
        if (valgt) helt.sort((x, y) => valg.get(x.team_id) - valg.get(y.team_id));
        helt.forEach((r) => { r.tie = gruppe; r.tie_resolved = valgt; });
      }
      list.push(...helt);
    }
  }
  list.forEach((r, idx) => { r.position = idx + 1; });
  return list;
}

// Sorterer faldende efter tallene og deler op i grupper, der er ens på dem alle
function opdel(rows, tal) {
  const sorteret = rows.map((r) => ({ r, t: tal(r) })).sort((a, b) => {
    const i = a.t.findIndex((v, n) => v !== b.t[n]);
    return i === -1 ? 0 : b.t[i] - a.t[i];
  });
  const ud = [];
  sorteret.forEach((x, i) => {
    if (i > 0 && x.t.every((v, n) => v === sorteret[i - 1].t[n])) ud[ud.length - 1].push(x.r);
    else ud.push([x.r]);
  });
  return ud;
}

// Hold, der står lige, skilles af deres indbyrdes kampe: point, målforskel og mål i en lille
// tabel med kun dem. (To og to dur ikke: A slår B, B slår C, og C slår A.) Skilles nogle af
// dem ud, gøres det om for de hold, der stadig er lige.
function indbyrdes(rows, matches, scoring) {
  if (rows.length < 2) return [rows];
  const mini = new Map(rows.map((r) => [r.team_id, [0, 0, 0]]));
  for (const m of matches) {
    const h = mini.get(m.home_team_id);
    const a = mini.get(m.away_team_id);
    if (!m.played || !h || !a) continue;
    const forskel = m.home_score - m.away_score;
    h[0] += forskel > 0 ? scoring.points_win : forskel < 0 ? scoring.points_loss : scoring.points_draw;
    a[0] += forskel < 0 ? scoring.points_win : forskel > 0 ? scoring.points_loss : scoring.points_draw;
    h[1] += forskel; a[1] -= forskel;
    h[2] += m.home_score; a[2] += m.away_score;
  }
  const grupper = opdel(rows, (r) => mini.get(r.team_id));
  return grupper.length === 1 ? grupper : grupper.flatMap((g) => indbyrdes(g, matches, scoring));
}

function generateRoundRobin(teams) {
  const n = teams.length;
  if (n < 2) return [];
  const list = teams.slice();
  if (n % 2 === 1) list.push(null);
  const rounds = list.length - 1;
  const half = list.length / 2;
  const matches = [];
  let order = 0;
  let rotation = list.slice();
  for (let r = 0; r < rounds; r += 1) {
    for (let i = 0; i < half; i += 1) {
      const home = rotation[i];
      const away = rotation[rotation.length - 1 - i];
      if (home && away) {
        order += 1;
        matches.push({
          match_order: order,
          home_team_id: r % 2 === 0 ? home.id : away.id,
          away_team_id: r % 2 === 0 ? away.id : home.id,
        });
      }
    }
    rotation = [rotation[0], rotation[rotation.length - 1], ...rotation.slice(1, rotation.length - 1)];
  }
  return matches;
}

module.exports = { computeStandings, generateRoundRobin };
