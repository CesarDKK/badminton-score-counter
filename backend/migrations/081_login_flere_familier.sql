-- Migration 081: et login til Min side kan høre til flere familier.
--
-- En forælder kan have børn i to familier (fx med hver sin anden forælder).
-- medlem_login_familier kobler login og familie; et login ser kun de familier,
-- det selv står i — de andre voksne i én familie ser ikke loginnets øvrige familier.
-- medlem_logins.familie_id (fra 080) bruges ikke længere: indholdet flyttes hertil,
-- og kolonnen nulstilles, så der kun er ét sted at se efter.

CREATE TABLE IF NOT EXISTS medlem_login_familier (
    login_id INT NOT NULL,
    familie_id INT NOT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (login_id, familie_id),
    KEY ix_lf_familie (familie_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO medlem_login_familier (login_id, familie_id)
    SELECT id, familie_id FROM medlem_logins WHERE familie_id IS NOT NULL;

UPDATE medlem_logins SET familie_id = NULL WHERE familie_id IS NOT NULL;
