/**
 * Turneringens forløb regnet ud forfra: hvem står hvor i cuppen, hvilke cupresultater gælder
 * ikke længere, og hvilken status har turneringen. Ingen database her (utils/advancement.js
 * henter og gemmer), så reglerne kan prøves alene.
 */
const { findByes } = require('./bracket');

const vinder = (m) => (m.home_score > m.away_score ? m.home_team_id : m.away_team_id);

/**
 * matches: én cups rækker. foerste: Map(kamp-id → { home, away }) med holdene i første runde,
 * eller null, når de skal blive stående. startet: puljerne er spillet.
 * Returnerer { matches (som de skal være), aendret (ids), tabte (rækkerne, som de var, hvis
 * resultat ikke gælder mere, fordi et af holdene er et andet) }.
 */
function beregnCup(matches, foerste, startet) {
  const foer = new Map(matches.map((m) => [m.id, m]));
  const kampe = matches.map((m) => ({ ...m })).sort((a, b) => a.round - b.round);
  for (const m of kampe) {
    if (m.round !== 1) continue;
    if (!startet) { m.home_team_id = null; m.away_team_id = null; }
    else if (foerste) {
      const h = foerste.get(m.id) || {};
      m.home_team_id = h.home || null;
      m.away_team_id = h.away || null;
    }
  }
  const { tomme } = findByes(kampe, startet);
  const videre = new Map();   // "kamp-id:slot" → holdet, der er gået videre dertil
  const aendret = [];
  const tabte = [];
  for (const m of kampe) {
    if (m.round !== 1) {
      m.home_team_id = videre.get(`${m.id}:home`) || null;
      m.away_team_id = videre.get(`${m.id}:away`) || null;
    }
    const gl = foer.get(m.id);
    const nytHold = gl.home_team_id !== m.home_team_id || gl.away_team_id !== m.away_team_id;
    if (nytHold) {
      aendret.push(m.id);
      if (gl.played) {
        tabte.push(gl);
        Object.assign(m, { played: 0, home_score: null, away_score: null, played_at: null });
      }
    }
    if (!m.next_match_id) continue;
    const tom = tomme.get(m.id);
    let hold = null;
    if (tom) hold = startet ? (tom.home ? m.away_team_id : m.home_team_id) : null;
    else if (m.played) hold = vinder(m);
    if (hold) videre.set(`${m.next_match_id}:${m.next_match_slot}`, hold);
  }
  return { matches: kampe, aendret, tabte };
}

/** Er alle cuppens kampe spillet (en kamp uden modstander spilles aldrig)? */
function cupFaerdig(matches, startet) {
  const { tomme } = findByes(matches, startet);
  return matches.every((m) => m.played || tomme.has(m.id));
}

/**
 * Skal cuppen vente på, at klubben vælger rækkefølgen for helt lige hold?
 * puljer: [{ standings, all_played }], placeringer: Set med de placeringer, der går i en cup.
 */
function venterPaaValg(puljer, placeringer) {
  return puljer.some((p) => p.standings.some((r) => r.tie && !r.tie_resolved && placeringer.has(r.position)));
}

/** Holdene, der står helt lige i en pulje: [{ team_ids, positions, resolved }] */
function findLige(standings) {
  const grupper = new Map();
  for (const r of standings) {
    if (!r.tie) continue;
    if (!grupper.has(r.tie)) grupper.set(r.tie, { team_ids: [], positions: [], resolved: r.tie_resolved });
    grupper.get(r.tie).team_ids.push(r.team_id);
    grupper.get(r.tie).positions.push(r.position);
  }
  return [...grupper.values()];
}

module.exports = { beregnCup, cupFaerdig, venterPaaValg, findLige };
