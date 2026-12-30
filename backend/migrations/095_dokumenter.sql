-- Migration 095: Dokumenter (klubstyring): fælles filer for bestyrelse og udvalg.
--
-- udvalg: bestyrelsen og klubbens udvalg.
-- udvalg_medlemmer: hvem er med. Kun de medlemmer kan åbne udvalgets filer, og kun så længe
--   de har opgaven 'bestyrelse' og ikke er meldt ud (config/dokumenter.js).
-- udvalg_filer: en fil eller et link. mappe er mappens navn ('' = ingen); en mappe findes,
--   så længe der er noget i den. slettet = i papirkurven, væk efter 30 dage.
-- udvalg_udgaver: filens udgaver. lager er navnet på filen i
--   <UPLOAD_DIR>/<klubmappe>/.dokumenter/, som ikke kan hentes uden om serveren.
--   af_medlem er den, der lagde udgaven op.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS udvalg (
    id INT PRIMARY KEY AUTO_INCREMENT,
    navn VARCHAR(60) NOT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY ux_udvalg_navn (navn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS udvalg_medlemmer (
    udvalg_id INT NOT NULL,
    medlem_id INT NOT NULL,
    PRIMARY KEY (udvalg_id, medlem_id),
    KEY ix_udvalg_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS udvalg_filer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    udvalg_id INT NOT NULL,
    navn VARCHAR(150) NOT NULL,
    mappe VARCHAR(60) NOT NULL DEFAULT '',
    link VARCHAR(1000) NULL DEFAULT NULL,
    af_medlem INT NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    slettet DATETIME NULL DEFAULT NULL,
    KEY ix_udvalgfil_udvalg (udvalg_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS udvalg_udgaver (
    id INT PRIMARY KEY AUTO_INCREMENT,
    fil_id INT NOT NULL,
    lager VARCHAR(80) NOT NULL,
    endelse VARCHAR(8) NOT NULL,
    bytes INT NOT NULL,
    af_medlem INT NULL DEFAULT NULL,
    tid TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_udgave_fil (fil_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
