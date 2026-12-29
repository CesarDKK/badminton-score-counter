-- Migration 093: roller, adgang og fritagelse på medlemmet (klubstyring).
--
-- medlem_roller: hvad personen gør i klubben (træner, holdleder, bestyrelse,
--   frivillig). En rolle giver ALDRIG adgang til noget; det gør kun en bruger.
-- medlem_brugere: medlemmet og en af klubbens brugere (club_admins.id) er samme
--   person. Højst én bruger pr. medlem og omvendt. Koblingen giver heller ikke adgang.
-- traeningshold_medlemstraenere: trænere på et hold, som er medlemmer uden bruger.
--   Får de en bruger, flytter de til traeningshold_traenere (config/roller.js).
-- medlem_fritagelser: fritaget for kontingent. hold_id 0 = alle hold. Gælder fra og
--   med fra_saeson til og med til_saeson ('2026/27'); NULL = indtil videre. Reglen
--   står i config/fritagelse.js. Kun en årsag fra en fast liste, ingen fritekst.
--
-- medlemmer.type kan også være 'udefra': personen er ikke medlem (fx en træner udefra).
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS medlem_roller (
    medlem_id INT NOT NULL,
    rolle VARCHAR(12) NOT NULL COMMENT 'traener, holdleder, bestyrelse eller frivillig',
    PRIMARY KEY (medlem_id, rolle)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_brugere (
    medlem_id INT NOT NULL PRIMARY KEY,
    bruger_id INT NOT NULL,
    UNIQUE KEY ux_medlem_bruger (bruger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traeningshold_medlemstraenere (
    hold_id INT NOT NULL,
    medlem_id INT NOT NULL,
    PRIMARY KEY (hold_id, medlem_id),
    KEY ix_medlemstraener (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_fritagelser (
    id INT PRIMARY KEY AUTO_INCREMENT,
    medlem_id INT NOT NULL,
    hold_id INT NOT NULL DEFAULT 0 COMMENT '0 = alle hold',
    aarsag VARCHAR(12) NOT NULL COMMENT 'aeresmedlem, traener, frivillig eller andet',
    fra_saeson VARCHAR(9) NOT NULL,
    til_saeson VARCHAR(9) NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    af VARCHAR(100) NOT NULL DEFAULT '',
    KEY ix_fritagelse_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
