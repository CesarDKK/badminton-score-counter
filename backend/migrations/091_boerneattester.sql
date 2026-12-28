-- Migration 091: overblik over børneattester (klubstyring).
--
-- boerneattester: KUN at attesten er indhentet, og datoen. Aldrig svaret, attesten,
--   CPR-nummer, en note eller hvem der skrev det — så ingen kan læse et svar med
--   anmærkning ud af tabellen (config/boerneattester.js).
--   bruger_id: en af klubbens brugere (træner eller holdleder), eller NULL for en
--   person uden bruger, som så står med navn og rolle.
--   skal: NULL = afgøres af personens hold, ellers klubbens eget valg (1/0).
--   sidst_aktiv: sidst brugeren var på et hold. Et år uden hold: rækken slettes.
-- boerneattest_adgang: de brugere, klubben har udpeget til at se siden. "Alle sider"
--   giver den ikke.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS boerneattester (
    id INT PRIMARY KEY AUTO_INCREMENT,
    bruger_id INT NULL DEFAULT NULL,
    navn VARCHAR(100) NOT NULL DEFAULT '',
    rolle VARCHAR(12) NOT NULL DEFAULT '' COMMENT 'traener, holdleder eller andet',
    skal BOOLEAN NULL DEFAULT NULL,
    indhentet DATE NULL DEFAULT NULL,
    sidst_aktiv DATE NULL DEFAULT NULL,
    UNIQUE KEY uq_boerneattest_bruger (bruger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS boerneattest_adgang (
    bruger_id INT PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
