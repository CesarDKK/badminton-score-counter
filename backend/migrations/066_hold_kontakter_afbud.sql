-- Migration 066: holdledernes kontaktoplysninger og spillernes afbud (docs/hold-site.md, trin 4)
--
-- hold_kontakter: navn, telefon og mail på klubbens holdledere, så de kan få
-- fat i hinanden (fx for at låne en spiller). Ses kun af klubbens holdledere.
--
-- hold_afbud: en spiller kan ikke spille i en periode (fra og med, til og med).
-- Gælder på tværs af klubbens hold og noteres af holdlederne. Afbud fjernes af
-- den natlige oprydning, når de er over et år gamle.

CREATE TABLE IF NOT EXISTS hold_kontakter (
    brugernavn VARCHAR(100) NOT NULL PRIMARY KEY,
    navn VARCHAR(100) NOT NULL DEFAULT '',
    telefon VARCHAR(25) NOT NULL DEFAULT '',
    mail VARCHAR(150) NOT NULL DEFAULT '',
    aendret_af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hold_afbud (
    id INT PRIMARY KEY AUTO_INCREMENT,
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    spiller_id VARCHAR(9) NOT NULL,
    navn VARCHAR(100) NOT NULL DEFAULT '',
    fra_dag DATE NOT NULL,
    til_dag DATE NOT NULL,
    note VARCHAR(200) NOT NULL DEFAULT '',
    oprettet_af VARCHAR(100) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_hold_afbud (saeson, bp_klub, fra_dag)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
