-- Migration 086: aflysning af én træning (klubstyring).
--
-- Én række pr. hold pr. dag: alle holdets tider den dag er aflyst. Holdets faste
-- tider røres ikke. Ferier for hele klubben står stadig i traening_fridage.
-- besked: det, træneren eller klubben har skrevet til holdet (valgfrit).
-- mails: hvor mange mailadresser beskeden nåede frem til. NULL = afsendelsen er
--   ikke færdig (eller blev afbrudt).
--
-- Som medlemstabellerne (078) er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS traening_aflysninger (
    hold_id INT NOT NULL,
    dato DATE NOT NULL,
    besked VARCHAR(300) NOT NULL DEFAULT '',
    af VARCHAR(100) NOT NULL DEFAULT '',
    mails INT NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (hold_id, dato),
    KEY ix_aflysning_dato (dato)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
