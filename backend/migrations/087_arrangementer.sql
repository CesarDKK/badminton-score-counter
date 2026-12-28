-- Migration 087: arrangementer med tilmelding og betaling (klubstyring).
--
-- arrangementer: sommerlejr, juleafslutning, klubmesterskab … frist er den sidste dag,
--   man kan melde sig til og fra. pladser, alder_min og alder_max NULL = ingen grænse.
--   raekker er en JSON-liste med det, man kan vælge imellem (fx rækker til et
--   klubmesterskab), og spoergsmaal er ét spørgsmål til hver deltager. aaben: vises
--   på Min side. aflyst: ingen skal betale, og det betalte skal betales tilbage.
-- arrangement_tilmeldinger: ét medlem på ét arrangement, plads eller venteliste.
-- betalingskrav.arrangement_id: kravet gælder et arrangement (0 = kontingent for et
--   hold). Så er hold_id 0, og hold_navn er arrangementets navn.
-- betalingskrav.tilbagebetalt: det, kassereren har betalt tilbage efter en framelding.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS arrangementer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    navn VARCHAR(80) NOT NULL,
    tekst VARCHAR(2000) NOT NULL DEFAULT '',
    sted VARCHAR(120) NOT NULL DEFAULT '',
    start DATE NOT NULL,
    start_kl TIME NULL DEFAULT NULL,
    slut DATE NOT NULL,
    slut_kl TIME NULL DEFAULT NULL,
    frist DATE NOT NULL,
    pladser INT NULL DEFAULT NULL,
    alder_min INT NULL DEFAULT NULL,
    alder_max INT NULL DEFAULT NULL,
    pris INT NOT NULL DEFAULT 0,
    raekker TEXT NOT NULL,
    flere_raekker BOOLEAN NOT NULL DEFAULT FALSE,
    spoergsmaal VARCHAR(150) NOT NULL DEFAULT '',
    aaben BOOLEAN NOT NULL DEFAULT TRUE,
    aflyst BOOLEAN NOT NULL DEFAULT FALSE,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS arrangement_tilmeldinger (
    id INT PRIMARY KEY AUTO_INCREMENT,
    arrangement_id INT NOT NULL,
    medlem_id INT NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'plads' COMMENT 'plads eller venteliste',
    raekker TEXT NOT NULL,
    svar VARCHAR(200) NOT NULL DEFAULT '',
    tilmeldt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_arrangement_medlem (arrangement_id, medlem_id),
    KEY ix_arrtilm_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE betalingskrav ADD COLUMN arrangement_id INT NOT NULL DEFAULT 0;

ALTER TABLE betalingskrav ADD COLUMN tilbagebetalt INT NOT NULL DEFAULT 0;

ALTER TABLE betalingskrav ADD COLUMN tilbage_dato DATE NULL DEFAULT NULL;

-- To arrangementer i samme sæson er to krav: arrangementet skal med i nøglen
ALTER TABLE betalingskrav ADD UNIQUE KEY ux_krav_arr (medlem_id, hold_id, saeson_start, arrangement_id);

ALTER TABLE betalingskrav DROP INDEX ux_krav;
