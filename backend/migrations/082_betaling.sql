-- Migration 082: betaling (klubstyring, etape 5) og mail til hold (etape 6).
--
-- traeningshold.pris: kontingent for holdet i hele sæsonen, i hele kroner (0 = gratis).
-- traeningshold.rabat: holdet kan give rabat, når medlemmet går på flere hold.
--   Uden flueben koster holdet altid fuld pris. Reglen står i config/betaling.js.
-- betalingskrav: ét krav pr. medlem pr. hold pr. sæson, oprettet når medlemmet får
--   en plads. Der betales for hele sæsonen, så kravet bliver stående, selv om
--   medlemmet stopper på holdet. fuld_pris og rabat er holdets, da kravet opstod
--   (og følger holdet, indtil der er betalt). betalt er det, kassereren har
--   markeret som betalt. Beløbet at betale regnes ud på tværs af medlemmets krav
--   i sæsonen. Navnene gemmes med, så et betalt krav kan læses, efter at
--   medlemmet eller holdet er slettet.
-- medlem_mails: hvem i klubben har sendt hvilken mail til hvor mange (ikke teksten
--   til hver modtager, og ingen adresser).
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

ALTER TABLE traeningshold ADD COLUMN pris INT NOT NULL DEFAULT 0;

ALTER TABLE traeningshold ADD COLUMN rabat BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS betalingskrav (
    id INT PRIMARY KEY AUTO_INCREMENT,
    medlem_id INT NOT NULL,
    medlem_navn VARCHAR(170) NOT NULL DEFAULT '',
    hold_id INT NOT NULL,
    hold_navn VARCHAR(80) NOT NULL DEFAULT '',
    saeson VARCHAR(9) NOT NULL COMMENT 'fx 2026/27',
    saeson_start DATE NOT NULL,
    fuld_pris INT NOT NULL,
    rabat BOOLEAN NOT NULL DEFAULT FALSE,
    betalt INT NOT NULL DEFAULT 0,
    betalt_dato DATE NULL DEFAULT NULL,
    betalt_maade VARCHAR(20) NOT NULL DEFAULT '',
    betalt_af VARCHAR(100) NOT NULL DEFAULT '',
    rykket DATETIME NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY ux_krav (medlem_id, hold_id, saeson_start),
    KEY ix_krav_hold (hold_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_mails (
    id INT PRIMARY KEY AUTO_INCREMENT,
    sendt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    af VARCHAR(100) NOT NULL DEFAULT '',
    til VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'fx holdets navn',
    emne VARCHAR(150) NOT NULL DEFAULT '',
    antal INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
