-- Migration 098: næste sæson som kladde (klubstyring, sæsonskifte).
--
-- traeningshold.kladde: holdet hører til klubbens plan for næste sæson og er
--   skjult for medlemmer og trænere, til klubben viser sæsonen. Kun siden
--   Træningshold (Næste sæson) ser kladderne.
-- traeningshold.kopi_af: holdet fra denne sæson, som kladden er kopieret fra.
--   Bruges til ikke at kopiere samme hold to gange, og senere til at give
--   holdets nuværende spillere første ret til pladserne.

ALTER TABLE traeningshold ADD COLUMN kladde BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE traeningshold ADD COLUMN kopi_af INT NULL DEFAULT NULL;
