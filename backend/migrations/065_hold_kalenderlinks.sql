-- Migration 065: holdets kalender til spillere og forældre (docs/hold-site.md, trin 3)
--
-- Ét link pr. hold pr. sæson. Koden er adgangen: siden viser holdets kampe med
-- tid og sted, hvem der spillede, og — for kommende kampe — den opstilling,
-- holdlederen har gemt. Ingen point og intet om klubbens andre hold.
--
-- Linket virker til sæsonen er slut (udloeber) og kan stoppes eller fornyes af
-- klubbens holdledere. Udløbne links fjernes af den natlige oprydning.

CREATE TABLE IF NOT EXISTS hold_kalenderlinks (
    id INT PRIMARY KEY AUTO_INCREMENT,
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    bp_navn VARCHAR(120) NOT NULL DEFAULT '',
    hold_noegle VARCHAR(190) NOT NULL,
    kode VARCHAR(64) NOT NULL,
    udloeber DATETIME NOT NULL,
    oprettet_af VARCHAR(100) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_hold_kalender (saeson, bp_klub, hold_noegle),
    UNIQUE KEY uq_hold_kalender_kode (kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
