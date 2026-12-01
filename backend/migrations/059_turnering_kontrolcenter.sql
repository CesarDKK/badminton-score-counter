-- Migration 059: turneringens kontrolcenter (admin → Turnering)
--
-- Lyngby-turneringen 2026-11-28/29: dem ved bordet hoppede mellem admin,
-- baneoversigten og oversigt.html, og en færdig bane blev først klar, når
-- nogen trykkede "Nulstil bane". Nu styres det hele fra Turnering-siden.
--
-- tournament_matches.naeste_bane  kampen står i kø til den bane: den kommer på,
--                                 så snart banens kamp er færdig og banen
--                                 ryddes (tabletten "Start næste kamp", admin
--                                 "Frigiv banen" eller automatisk efter 5 min).
--                                 Højst én kamp i kø pr. bane. NULL = ingen kø.
-- tournament_matches.ts_tastet    resultatet er tastet i Tournament Software
--                                 (listen "Til Tournament Software").
-- tournament_matches.kaldt_op     spillerne er kaldt op til sidelinjen.
--
-- Kan køres igen: 1060 (kolonnen findes) springes over.

ALTER TABLE tournament_matches ADD COLUMN naeste_bane INT NULL DEFAULT NULL;
ALTER TABLE tournament_matches ADD COLUMN ts_tastet BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tournament_matches ADD COLUMN kaldt_op BOOLEAN NOT NULL DEFAULT FALSE;
