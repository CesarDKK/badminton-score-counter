-- Migration 090: én linje pr. betaling, til filen til klubbens regnskab.
--
-- betalingskrav gemmer kun den samlede betaling og den seneste dato. Betales der
-- to gange på samme krav, kan de to betalinger ikke skilles ad, og så ville de
-- samme penge komme med i to perioders filer.
--
-- beloeb er i hele kroner; minus er penge, klubben har betalt tilbage.
-- Posterne følger kravet: de slettes sammen med det (config/medlemSletning.js),
-- og er som betalingskrav IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS betalingskrav_poster (
    id INT PRIMARY KEY AUTO_INCREMENT,
    krav_id INT NOT NULL,
    dato DATE NOT NULL,
    beloeb INT NOT NULL,
    maade VARCHAR(20) NOT NULL DEFAULT '',
    af VARCHAR(100) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_post_krav (krav_id),
    KEY ix_post_dato (dato)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO betalingskrav_poster (krav_id, dato, beloeb, maade, af)
SELECT k.id, COALESCE(k.betalt_dato, k.saeson_start), k.betalt, k.betalt_maade, k.betalt_af
FROM betalingskrav k
WHERE k.betalt > 0 AND NOT EXISTS (SELECT 1 FROM betalingskrav_poster p WHERE p.krav_id = k.id);
