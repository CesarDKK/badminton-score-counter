-- Migration 075: hvert point gemmes, så klubben kan se kampens dommerseddel.
--
-- game_states.point_log er loggen for den kamp, der står på banen (JSON, se
-- pointLog i frontend/js/taeller-regler.js). Er kampen afgjort, gemmes sedlen i
-- dommersedler ved den række, resultatet står i. Sedlen ligger i sin egen tabel,
-- så den aldrig følger med i de lister, spillere og skærme kan hente, og den
-- slettes sammen med kampen (ON DELETE CASCADE).
ALTER TABLE game_states ADD COLUMN point_log TEXT NULL DEFAULT NULL;
CREATE TABLE IF NOT EXISTS dommersedler (
  id INT PRIMARY KEY AUTO_INCREMENT,
  history_id INT NULL,
  holdkamp_id INT NULL,
  turnering_id INT NULL,
  data TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_seddel_history (history_id),
  UNIQUE KEY uniq_seddel_holdkamp (holdkamp_id),
  UNIQUE KEY uniq_seddel_turnering (turnering_id),
  FOREIGN KEY (history_id) REFERENCES match_history(id) ON DELETE CASCADE,
  FOREIGN KEY (holdkamp_id) REFERENCES team_match_games(id) ON DELETE CASCADE,
  FOREIGN KEY (turnering_id) REFERENCES tournament_matches(id) ON DELETE CASCADE
) ENGINE=InnoDB;
