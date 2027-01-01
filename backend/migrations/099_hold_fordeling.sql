-- Migration 099: fordeling af spillere til næste sæson (klubstyring, sæsonskifte).
--
-- hold_fordeling: klubbens plan for, hvilket hold i næste sæson en spiller skal
--   have tilbudt. Én række pr. spiller pr. hold, spilleren står på i denne sæson
--   (fra_hold_id). hold_id er holdet i næste sæson; NULL betyder, at klubben har
--   valgt, at spilleren ikke får et tilbud herfra. Ingen række = ikke placeret endnu.
--   Planen er ikke en plads og ikke et tilbud: tilbuddet (hold_tilbud) opstår
--   først, når klubben sender det, og pladsen først ved familiens ja.
--
-- Som medlemstabellerne (078) er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS hold_fordeling (
    medlem_id INT NOT NULL,
    fra_hold_id INT NOT NULL,
    hold_id INT NULL DEFAULT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (medlem_id, fra_hold_id),
    INDEX idx_fordeling_hold (hold_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
