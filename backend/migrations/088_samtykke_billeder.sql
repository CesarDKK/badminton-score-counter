-- Migration 088: samtykke til billeder (klubstyring, delen "Samtykke til billeder").
--
-- Hvert svar er sin egen række og rettes aldrig, så klubben kan vise, hvem der
-- svarede, hvornår, og hvilken tekst der stod. Hvad der gælder lige nu, regnes ud
-- af rækkerne (config/samtykke.js). Ingen række = ikke svaret = nej.
--   som       'foraelder', 'selv' (fra 15 år) eller 'klub' (klubben har skrevet svaret ind)
--   login_id  loginnet på Min side, der svarede (navn og mail gemmes, som de var)
--   navn      den, der svarede — ved 'klub' den person, klubben har talt med
--   af        klubbens bruger, når klubben skrev svaret ind
--   tid       UTC
--
-- Som de andre medlemstabeller er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS medlem_samtykker (
    id INT PRIMARY KEY AUTO_INCREMENT,
    medlem_id INT NOT NULL,
    svar ENUM('ja','nej') NOT NULL,
    som ENUM('foraelder','selv','klub') NOT NULL,
    login_id INT NULL DEFAULT NULL,
    navn VARCHAR(120) NOT NULL DEFAULT '',
    mail VARCHAR(150) NOT NULL DEFAULT '',
    af VARCHAR(100) NOT NULL DEFAULT '',
    version INT NOT NULL,
    tekst VARCHAR(1500) NOT NULL,
    tid DATETIME NOT NULL,
    KEY ix_samtykke_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
