-- Migration 095: Dokumenter (klubstyring): fælles filer for bestyrelse og udvalg.
--
-- udvalg: bestyrelsen og klubbens udvalg.
-- udvalg_medlemmer: hvem er med. Kun de medlemmer kan åbne udvalgets filer, og kun så længe
--   de har opgaven 'bestyrelse' og ikke er meldt ud (config/dokumenter.js).
-- udvalg_mapper: mapper i mapper. ligger_i er mappen, den ligger i (0 = øverst).
-- udvalg_filer: en fil eller et link. mappe er mappens id (0 = øverst).
--   slettet = i papirkurven, væk efter 30 dage. En slettet mappe tager sit indhold med; det
--   mærkes ikke selv, så mappen kan hentes tilbage, som den var.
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

CREATE TABLE IF NOT EXISTS udvalg_mapper (
    id INT PRIMARY KEY AUTO_INCREMENT,
    udvalg_id INT NOT NULL,
    ligger_i INT NOT NULL DEFAULT 0,
    navn VARCHAR(60) NOT NULL,
    slettet DATETIME NULL DEFAULT NULL,
    KEY ix_udvalgmappe_udvalg (udvalg_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS udvalg_filer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    udvalg_id INT NOT NULL,
    navn VARCHAR(150) NOT NULL,
    mappe INT NOT NULL DEFAULT 0,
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
