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
-- tournament_matches.kaldt_op     hvornår spillerne blev kaldt op til
--                                 sidelinjen (NULL = ikke kaldt op).
-- tournament_matches.skjult       kampen afvikles ikke af appen (fx i en anden
--                                 hal kun i Tournament Software): den står ikke
--                                 i listerne og tæller ikke med. Bevares, når
--                                 turneringen opdateres fra Tournament Software.
-- tournament_matches.stream       kampen sendes på livestream, når den spilles
--                                 på en bane med kamera — begge spillere (og
--                                 forældre til spillere under 18) har sagt ja.
--
-- Kan køres igen: 1060 (kolonnen findes) springes over.

ALTER TABLE tournament_matches ADD COLUMN naeste_bane INT NULL DEFAULT NULL;
ALTER TABLE tournament_matches ADD COLUMN ts_tastet BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tournament_matches ADD COLUMN kaldt_op TIMESTAMP NULL DEFAULT NULL;
ALTER TABLE tournament_matches ADD COLUMN skjult BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tournament_matches ADD COLUMN stream BOOLEAN NOT NULL DEFAULT FALSE;
