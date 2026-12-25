-- Migration 077: dommertilstand — kort, bolde og skade på tabletten.
--
-- game_states.dommer_log er det, dommeren har noteret i kampen på banen (JSON, se
-- st.dommer i frontend/js/taeller-regler.js). Den svares aldrig ud i banens
-- offentlige tilstand; når kampen er slut, følger den med på dommersedlen.
--
-- dommer: skal tabletten have dommerknapperne? Vælges for hele holdkampen eller
-- turneringen; på den enkelte kamp betyder NULL "som resten".
ALTER TABLE game_states ADD COLUMN dommer_log TEXT NULL DEFAULT NULL;
ALTER TABLE team_matches ADD COLUMN dommer BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE team_match_games ADD COLUMN dommer BOOLEAN NULL DEFAULT NULL;
ALTER TABLE tournaments ADD COLUMN dommer BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tournament_matches ADD COLUMN dommer BOOLEAN NULL DEFAULT NULL;
