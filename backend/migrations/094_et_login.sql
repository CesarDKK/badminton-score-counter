-- Migration 094: ét login (klubstyring). Medlemmet åbner klubbens sider fra Min side.
--
-- bruger_ekstrakode: brugerens kode-app (TOTP, RFC 6238). Den kræves, når Medlemmer,
--   Betaling, Børneattester eller Brugere åbnes fra Min side, fordi loginnet dér kan
--   nulstilles med en mail. Reglerne står i config/etLogin.js.
--   hemmelig: krypteret (config/hemmelig.js). bekraeftet NULL = ikke sat op endnu.
--   sidste_trin: en kode kan kun bruges én gang.
--
-- Er bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS bruger_ekstrakode (
    bruger_id INT NOT NULL PRIMARY KEY,
    hemmelig VARCHAR(255) NULL DEFAULT NULL,
    bekraeftet DATETIME NULL DEFAULT NULL,
    sidste_trin BIGINT NOT NULL DEFAULT 0,
    fejl INT NOT NULL DEFAULT 0 COMMENT 'forkerte koder i træk',
    spaerret_til DATETIME NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
