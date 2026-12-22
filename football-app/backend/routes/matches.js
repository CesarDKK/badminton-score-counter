const express = require('express');
const { pool, withTransaction } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { requireClub } = require('../middleware/tenant');
const { hentPuljer, genberegn, glemGamleValg, gruppeNoegle, fejl } = require('../utils/advancement');
const { findLige } = require('../utils/forloeb');

const router = express.Router();

// Turneringen findes før transaktionen og låses som dens allerførste læsning. To resultater på
// samme tid (de to sidste puljekampe) tages så efter hinanden, og den sidste ser den førstes.
// En almindelig læsning før låsen ville fastfryse MySQL's billede af kampene, som de var
// inden ventetiden — så startede cuppen aldrig.
const TURNERING_FOR = {
  pool_match: 'SELECT p.tournament_id AS id FROM pool_matches m JOIN pools p ON p.id = m.pool_id WHERE m.id = ? AND m.club_id = ?',
  cup_match: 'SELECT c.tournament_id AS id FROM cup_matches m JOIN cups c ON c.id = m.cup_id WHERE m.id = ? AND m.club_id = ?',
  pool: 'SELECT tournament_id AS id FROM pools WHERE id = ? AND club_id = ?',
};

// Rammen om alle ændringer: find og lås turneringen, gem i én transaktion, og svar
function aendring(hvad, fn) {
  return async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
      const [[fundet]] = await pool.query(TURNERING_FOR[hvad], [id, req.clubId]);
      if (!fundet) throw fejl(404, 'Not found');
      await withTransaction(async (conn) => {
        const [[tournament]] = await conn.query('SELECT * FROM tournaments WHERE id = ? AND club_id = ? FOR UPDATE', [fundet.id, req.clubId]);
        if (!tournament) throw fejl(404, 'Not found');
        await fn(conn, { id, tournament, clubId: req.clubId, body: req.body || {} });
      });
      res.json({ ok: true });
    } catch (err) {
      if (!err.status) console.error(`update ${hvad}`, err);
      res.status(err.status || 500).json({ error: err.status ? err.message : 'Internal error', ...err.ekstra });
    }
  };
}

function tjekScore({ home_score, away_score }) {
  if (!Number.isInteger(home_score) || !Number.isInteger(away_score) || home_score < 0 || away_score < 0) {
    throw fejl(400, 'Scores must be non-negative integers');
  }
}

async function gemScore(conn, tabel, id, clubId, { clear, home_score, away_score }) {
  if (clear) {
    await conn.query(
      `UPDATE ${tabel} SET home_score = NULL, away_score = NULL, played = FALSE, played_at = NULL WHERE id = ? AND club_id = ?`,
      [id, clubId]
    );
  } else {
    await conn.query(
      `UPDATE ${tabel} SET home_score = ?, away_score = ?, played = TRUE, played_at = NOW() WHERE id = ? AND club_id = ?`,
      [home_score, away_score, id, clubId]
    );
  }
}

router.put('/pool-matches/:id', requireClub, requireAdmin, aendring('pool_match', async (conn, { id, tournament, clubId, body }) => {
  if (!body.clear) tjekScore(body);
  const foer = await hentPuljer(conn, tournament, clubId);
  await gemScore(conn, 'pool_matches', id, clubId, body);
  await glemGamleValg(conn, foer, await hentPuljer(conn, tournament, clubId), clubId);
  await genberegn(conn, tournament, clubId, { fraPuljer: true, bekraeft: body.confirm === true });
}));

router.put('/cup-matches/:id', requireClub, requireAdmin, aendring('cup_match', async (conn, { id, tournament, clubId, body }) => {
  if (!body.clear) {
    tjekScore(body);
    if (body.home_score === body.away_score) throw fejl(400, 'Cup matches cannot end in a draw', { code: 'cup_draw' });
    const [[m]] = await conn.query('SELECT home_team_id, away_team_id FROM cup_matches WHERE id = ? AND club_id = ?', [id, clubId]);
    if (!m.home_team_id || !m.away_team_id) throw fejl(400, 'The teams are not known yet');
  }
  await gemScore(conn, 'cup_matches', id, clubId, body);
  await genberegn(conn, tournament, clubId, { fraPuljer: false, bekraeft: body.confirm === true });
}));

// Rækkefølgen for hold, der står helt lige i en pulje. Body: { team_ids: [bedst … dårligst] }
router.put('/pools/:id/tie-order', requireClub, requireAdmin, aendring('pool', async (conn, { id, tournament, clubId, body }) => {
  const valg = Array.isArray(body.team_ids) ? body.team_ids : [];
  const pulje = (await hentPuljer(conn, tournament, clubId)).find((p) => p.pool.id === id);
  const lige = pulje && pulje.all_played ? findLige(pulje.standings) : [];
  if (!lige.some((g) => gruppeNoegle(g.team_ids) === gruppeNoegle(valg))) {
    throw fejl(409, 'These teams are no longer tied', { code: 'tie_changed' });
  }
  for (let i = 0; i < valg.length; i += 1) {
    await conn.query('UPDATE teams SET tie_order = ? WHERE id = ? AND pool_id = ? AND club_id = ?', [i + 1, valg[i], id, clubId]);
  }
  await genberegn(conn, tournament, clubId, { fraPuljer: true, bekraeft: body.confirm === true });
}));

module.exports = router;
