-- Migration 064: holdledernes gemte opstillinger (docs/hold-site.md, trin 2)
--
-- hold_opstillinger: én række pr. hold (kamp_nr = '' — holdets stand: trup,
-- afkrydsninger, rettede point) og én pr. holdkamp (opstillingen til kampen).
-- Rækkerne hører til klubbens valgte klub hos badmintonplayer.dk (bp_klub) og
-- en sæson. Alle klubbens holdledere må rette alle hold; version tæller op ved
-- hver gemning, så to, der retter samtidig, ikke overskriver hinanden uset.
--
-- status: 'kladde' eller 'sat'. del_data er den udgave, der sidst blev markeret
-- som sat — det, forældrene ser på holdkampens link (del_kode). Linket udløber
-- 7 dage efter kampen (del_udloeber) og ryddes af den natlige oprydning.
--
-- hold_holdledere: hvem der har hvilket hold (brugernavne fra club_admins).
--
-- Tabellerne indeholder børns navne. De er ikke med i klubbens backup.

CREATE TABLE IF NOT EXISTS hold_opstillinger (
    id INT PRIMARY KEY AUTO_INCREMENT,
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    hold_noegle VARCHAR(190) NOT NULL,
    kamp_nr VARCHAR(20) NOT NULL DEFAULT '',
    data MEDIUMTEXT NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'kladde',
    version INT NOT NULL DEFAULT 1,
    kamp_dag DATE DEFAULT NULL,
    aendret_af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sat_af VARCHAR(100) DEFAULT NULL,
    sat_tid TIMESTAMP NULL DEFAULT NULL,
    del_data TEXT DEFAULT NULL,
    del_kode VARCHAR(64) DEFAULT NULL,
    del_udloeber DATETIME DEFAULT NULL,
    UNIQUE KEY uniq_hold_kamp (saeson, bp_klub, hold_noegle, kamp_nr),
    UNIQUE KEY uniq_del_kode (del_kode),
    INDEX idx_kamp_dag (kamp_dag)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS hold_holdledere (
    id INT PRIMARY KEY AUTO_INCREMENT,
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    hold_noegle VARCHAR(190) NOT NULL,
    brugernavn VARCHAR(100) NOT NULL,
    UNIQUE KEY uniq_hold_bruger (saeson, bp_klub, hold_noegle, brugernavn)
) ENGINE=InnoDB;
