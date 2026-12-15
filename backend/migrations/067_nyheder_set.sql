-- Migration 067: hvilke nyheder en bruger har set (Indstillinger → Nyheder)
--
-- Før blev det husket i browseren, så de samme nyheder blev fremhævet igen i
-- hver ny browser. Nu gemmes det på brugeren: en JSON-liste med nyhedernes id
-- (frontend/js/nyheder-data.js). NULL = intet gemt endnu.

ALTER TABLE club_admins ADD COLUMN nyheder_set TEXT DEFAULT NULL;
