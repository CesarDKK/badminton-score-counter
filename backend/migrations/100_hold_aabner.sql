-- Migration 100: dato for, hvornår næste sæsons hold åbner for alle (klubstyring, sæsonskifte).
--
-- traeningshold.aabner: dagen, hvor holdet åbner for alle. Indtil da er pladserne
--   holdt til dem, der har fået et tilbud. På dagen bliver pladser uden et ja
--   ledige (åbne tilbud udløber), og holdet får tilmeldingen i aabner_form.
--   NULL = ingen dato sat, eller holdet er åbnet.
-- traeningshold.aabner_form: 'aaben', 'aftale' eller 'lukket' (holdet forbliver
--   lukket, men pladserne bliver ledige).

ALTER TABLE traeningshold ADD COLUMN aabner DATE NULL DEFAULT NULL;

ALTER TABLE traeningshold ADD COLUMN aabner_form VARCHAR(10) NULL DEFAULT NULL;
