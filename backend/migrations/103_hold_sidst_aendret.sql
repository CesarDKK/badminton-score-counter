-- Migration 103: hvem der sidst har ændret et hold, og hvornår (klubstyring, sæsonskifte).
--
-- Flere i klubben kan arbejde på næste sæson over dage og uger. Siderne "Næste
-- sæson" og "Fordel spillerne" viser derfor, hvem der sidst har ændret noget.
-- traeningshold.aendret_af: brugernavnet på den, der sidst rettede holdet, flyttede
--   det på tavlen eller satte datoen for åbning. Tom = ikke rettet siden migrationen.
-- traeningshold.aendret_tid: tidspunktet for det.
-- (Fordelingen af spillere har allerede af og aendret i hold_fordeling, migration 099.)

ALTER TABLE traeningshold ADD COLUMN aendret_af VARCHAR(100) NOT NULL DEFAULT '';

ALTER TABLE traeningshold ADD COLUMN aendret_tid DATETIME NULL DEFAULT NULL;
