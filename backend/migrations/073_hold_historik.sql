-- Migration 073: tidligere udgaver af en holdkamps opstilling (Holdleder).
--
-- Opstillingen gemmes af sig selv, og alle klubbens holdledere kan rette alle
-- hold. Blev en opstilling skrevet over, var den gamle væk. Nu gemmes de fem
-- seneste udgaver pr. holdkamp (routes/hold.js, gemHistorik) — ikke hver lille
-- rettelse, men den udgave, der stod, da en anden gik i gang eller efter en pause.
--
-- Slettes sammen med opstillingerne (config/holdOpstilling.js, rydHold).

CREATE TABLE IF NOT EXISTS hold_historik (
    id INT PRIMARY KEY AUTO_INCREMENT,
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    hold_noegle VARCHAR(190) NOT NULL,
    kamp_nr VARCHAR(20) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    tid TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_hold_kamp (saeson, bp_klub, hold_noegle, kamp_nr, id),
    INDEX idx_tid (tid)
) ENGINE=InnoDB;
