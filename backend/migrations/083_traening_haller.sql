-- Migration 083: hal på hver træningstid (klubstyring, ugeplanen)
--
-- En klub kan have flere haller med hver sit antal baner. Hallerne selv ligger i
-- settings ('traening_haller': [{ navn, baner }]); her står kun, hvilken hal en
-- træningstid ligger i. Tom = klubben har kun én hal, eller hallen er ikke valgt.

ALTER TABLE traeningshold_tider ADD COLUMN hal VARCHAR(60) NOT NULL DEFAULT '';
