-- Migration 079: træningshold, ferier og fremmøde (klubstyring, etape 3).
--
-- traeningshold: et hold i en sæson (saeson_start–saeson_slut). pladser NULL =
--   ingen grænse. traener er navnet, klubben skriver — ikke et login.
-- traeningshold_traenere: de brugere (club_admins.id), der er trænere på holdet.
--   En bruger med kun siden Fremmøde ser og fører kun fremmøde på sine egne hold.
-- traeningshold_tider: holdets faste ugentlige tider (ugedag 1 = mandag … 7 = søndag).
-- traeningshold_medlemmer: hvem der går på holdet. Et medlem kan stå på flere
--   hold. status: plads eller venteliste (ventelisten i den rækkefølge, de kom).
-- traening_fridage: klubbens ferier og lukkedage — de dage er der ingen træning.
-- traening_fremmoede: trænerens kryds pr. spiller pr. træningsdag.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS traeningshold (
    id INT PRIMARY KEY AUTO_INCREMENT,
    navn VARCHAR(80) NOT NULL,
    gruppe VARCHAR(12) NOT NULL DEFAULT 'ungdom' COMMENT 'ungdom, senior eller motionist',
    saeson_start DATE NOT NULL,
    saeson_slut DATE NOT NULL,
    pladser INT NULL DEFAULT NULL,
    traener VARCHAR(120) NOT NULL DEFAULT '',
    note VARCHAR(300) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traeningshold_tider (
    id INT PRIMARY KEY AUTO_INCREMENT,
    hold_id INT NOT NULL,
    ugedag TINYINT NOT NULL,
    fra TIME NOT NULL,
    til TIME NOT NULL,
    baner VARCHAR(40) NOT NULL DEFAULT '',
    KEY ix_tid_hold (hold_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traeningshold_medlemmer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    hold_id INT NOT NULL,
    medlem_id INT NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'plads' COMMENT 'plads eller venteliste',
    tilmeldt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_hold_medlem (hold_id, medlem_id),
    KEY ix_holdmedlem_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traening_fridage (
    id INT PRIMARY KEY AUTO_INCREMENT,
    fra DATE NOT NULL,
    til DATE NOT NULL,
    navn VARCHAR(60) NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traening_fremmoede (
    hold_id INT NOT NULL,
    dato DATE NOT NULL,
    medlem_id INT NOT NULL,
    moedt BOOLEAN NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    PRIMARY KEY (hold_id, dato, medlem_id),
    KEY ix_fremmoede_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traeningshold_traenere (
    hold_id INT NOT NULL,
    bruger_id INT NOT NULL,
    PRIMARY KEY (hold_id, bruger_id),
    KEY ix_traenere_bruger (bruger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
