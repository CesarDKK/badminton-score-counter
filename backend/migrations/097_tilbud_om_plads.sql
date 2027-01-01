-- Migration 097: tilmelding efter aftale og tilbud om plads (klubstyring).
--
-- traeningshold.tilmelding_form: 'aaben' (man melder selv til), 'aftale' (man
--   spørger om plads, og klubben svarer med et tilbud) eller 'lukket'.
--   tilmelding (080) følger med og er sand, når formen er 'aaben'.
-- traeningshold.alder_fra / alder_til: holdets aldersgruppe som tallet i U-gruppen
--   (9 = U9 … 19 = U19). NULL = ingen grænse.
-- hold_forespoergsler: "Spørg om plads" fra en, der ikke er medlem endnu. Gælder
--   først, når mailen er bekræftet (status 'ny'). kode_aftryk er et aftryk af
--   koden i mailens link, aldrig koden selv.
-- hold_tilbud: en plads, der holdes til én spiller, til familien har svaret eller
--   fristen er gået. medlem_id er tom, når tilbuddet er givet til en forespørgsel:
--   medlemmet oprettes først ved et ja. pris, hold_navn og tid_tekst er det,
--   familien fik vist og sagde ja til.
--   status: aabent, ja, nej, andet (vil gerne et andet hold), stop (stopper i
--   klubben), trukket, udloebet.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

ALTER TABLE traeningshold ADD COLUMN tilmelding_form VARCHAR(8) NOT NULL DEFAULT 'lukket';

UPDATE traeningshold SET tilmelding_form = 'aaben' WHERE tilmelding = TRUE;

ALTER TABLE traeningshold ADD COLUMN alder_fra TINYINT NULL DEFAULT NULL;

ALTER TABLE traeningshold ADD COLUMN alder_til TINYINT NULL DEFAULT NULL;

CREATE TABLE IF NOT EXISTS hold_forespoergsler (
    id INT PRIMARY KEY AUTO_INCREMENT,
    hold_id INT NULL DEFAULT NULL,
    hold_navn VARCHAR(80) NOT NULL DEFAULT '',
    fornavn VARCHAR(80) NOT NULL,
    efternavn VARCHAR(80) NOT NULL DEFAULT '',
    foedselsdato DATE NOT NULL,
    kontakt_navn VARCHAR(120) NOT NULL DEFAULT '',
    mail VARCHAR(150) NOT NULL,
    telefon VARCHAR(25) NOT NULL DEFAULT '',
    spillet_foer BOOLEAN NOT NULL DEFAULT FALSE,
    besked VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(12) NOT NULL DEFAULT 'ubekraeftet' COMMENT 'ubekraeftet, ny, tilbud eller lukket',
    kode_aftryk CHAR(64) NOT NULL,
    medlem_id INT NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lukket DATETIME NULL DEFAULT NULL,
    lukket_af VARCHAR(100) NOT NULL DEFAULT '',
    KEY ix_forespoergsel_status (status),
    KEY ix_forespoergsel_mail (mail)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hold_tilbud (
    id INT PRIMARY KEY AUTO_INCREMENT,
    hold_id INT NOT NULL,
    medlem_id INT NULL DEFAULT NULL,
    forespoergsel_id INT NULL DEFAULT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'aabent',
    frist DATE NOT NULL,
    pris INT NOT NULL DEFAULT 0,
    hold_navn VARCHAR(80) NOT NULL DEFAULT '',
    tid_tekst VARCHAR(400) NOT NULL DEFAULT '',
    besked VARCHAR(500) NOT NULL DEFAULT '',
    kode_aftryk CHAR(64) NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    svaret DATETIME NULL DEFAULT NULL,
    svaret_af VARCHAR(150) NOT NULL DEFAULT '',
    svar_maade VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'minside, link eller klub',
    paamindet DATE NULL DEFAULT NULL,
    behandlet BOOLEAN NOT NULL DEFAULT FALSE,
    KEY ix_tilbud_hold (hold_id, status),
    KEY ix_tilbud_medlem (medlem_id),
    KEY ix_tilbud_forespoergsel (forespoergsel_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
