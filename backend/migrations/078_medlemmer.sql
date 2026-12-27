-- Migration 078: medlemmer og familier (klubstyring, etape 2).
--
-- Klubstyring er et tilvalg pr. klub (super-admin, config/klubstyring.js).
-- Tabellerne oprettes hos alle klubber, men er tomme hos dem, der ikke har det.
--
-- medlem_familier: forældre og børn samlet. Et medlem kan stå uden familie.
-- medlem_kontakter: familiens forældre/værger, som ikke selv er medlemmer.
-- medlemmer: klubbens medlemmer. Ingen CPR-numre. bp_spiller_id er koblingen
--   til badmintonplayer.dk for dem, der spiller turneringer eller holdkampe;
--   de fleste har ingen.
--
-- Tabellerne er bevidst IKKE med i klubbens backup-fil (config/klubBackup.js):
-- filen downloades og mailes, og her står oplysninger om børn. De er med i
-- serverens fulde backup.

CREATE TABLE IF NOT EXISTS medlem_familier (
    id INT PRIMARY KEY AUTO_INCREMENT,
    navn VARCHAR(120) NOT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_kontakter (
    id INT PRIMARY KEY AUTO_INCREMENT,
    familie_id INT NOT NULL,
    navn VARCHAR(120) NOT NULL,
    mail VARCHAR(150) NOT NULL DEFAULT '',
    telefon VARCHAR(25) NOT NULL DEFAULT '',
    KEY ix_kontakt_familie (familie_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlemmer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    familie_id INT NULL DEFAULT NULL,
    fornavn VARCHAR(80) NOT NULL,
    efternavn VARCHAR(80) NOT NULL DEFAULT '',
    foedselsdato DATE NULL DEFAULT NULL,
    koen VARCHAR(1) NOT NULL DEFAULT '' COMMENT 'k, m eller tom',
    type VARCHAR(12) NOT NULL DEFAULT 'senior' COMMENT 'ungdom, senior, motionist eller passiv',
    mail VARCHAR(150) NOT NULL DEFAULT '',
    telefon VARCHAR(25) NOT NULL DEFAULT '',
    adresse VARCHAR(150) NOT NULL DEFAULT '',
    postnr VARCHAR(10) NOT NULL DEFAULT '',
    bynavn VARCHAR(80) NOT NULL DEFAULT '',
    indmeldt DATE NULL DEFAULT NULL,
    udmeldt DATE NULL DEFAULT NULL,
    bp_spiller_id VARCHAR(9) NULL DEFAULT NULL,
    note VARCHAR(500) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    aendret_af VARCHAR(100) NOT NULL DEFAULT '',
    KEY ix_medlem_familie (familie_id),
    KEY ix_medlem_navn (efternavn, fornavn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
