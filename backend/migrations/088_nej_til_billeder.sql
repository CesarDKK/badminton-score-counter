-- Migration 088: nej til billeder (klubstyring, delen "Nej til billeder").
--
-- Klubben må som udgangspunkt vise almindelige billeder fra træning, kampe og
-- stævner (interesseafvejning, ikke samtykke). Her står kun, hvem der har sagt fra.
-- Hvert valg er sin egen række; hvad der gælder nu, regnes ud af dem
-- (config/billeder.js). Ingen række = ingen har sagt nej.
--   valg      'nej', eller 'ok' når et nej er taget tilbage
--   som       'familie', 'selv' (fra 15 år) eller 'klub' (klubben har skrevet det ind)
--   login_id  loginnet på Min side (navn og mail gemmes, som de var)
--   navn      hvem der valgte — ved 'klub' den person, klubben har talt med
--   af        klubbens bruger, når klubben skrev det ind
--   tid       UTC
--
-- Som de andre medlemstabeller er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS medlem_billedvalg (
    id INT PRIMARY KEY AUTO_INCREMENT,
    medlem_id INT NOT NULL,
    valg ENUM('nej','ok') NOT NULL,
    som ENUM('familie','selv','klub') NOT NULL,
    login_id INT NULL DEFAULT NULL,
    navn VARCHAR(120) NOT NULL DEFAULT '',
    mail VARCHAR(150) NOT NULL DEFAULT '',
    af VARCHAR(100) NOT NULL DEFAULT '',
    tid DATETIME NOT NULL,
    KEY ix_billedvalg_medlem (medlem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
