-- Migration 105: flere træninger til samme spiller i næste sæson (klubstyring, sæsonskifte).
--
-- hold_fordeling_ekstra: et hold mere i næste sæson til en spiller, ud over det hold,
--   der følger af spillerens hold i denne sæson (hold_fordeling, migration 099). Klubben
--   vil helst, at spillerne træner mere end én gang om ugen (Jesper 2027-01-02).
--   Som hold_fordeling er det en plan: tilbuddet opstår først, når klubben sender det.
--
-- Som medlemstabellerne (078) er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS hold_fordeling_ekstra (
    medlem_id INT NOT NULL,
    hold_id INT NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (medlem_id, hold_id),
    INDEX idx_fordeling_ekstra_hold (hold_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
