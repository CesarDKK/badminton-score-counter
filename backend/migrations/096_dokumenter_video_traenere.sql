-- Migration 096: Dokumenter (klubstyring): trænernes egen mappe, og videoer.
--
-- udvalg.slags: 'traener' er trænernes mappe (højst én). Alle med opgaven Træner er med, uden at
--   stå i udvalg_medlemmer. Den oprettes, når der er brug for den (config/dokumenter.js).
-- udvalg_udgaver.video: NULL = ikke en video, 'venter' = serveren er ved at gøre den mindre,
--   'klar' = ligger i lageret som <lager>.mp4, 'lang' og 'laes' = kunne ikke bruges (config/video.js).

ALTER TABLE udvalg ADD COLUMN slags VARCHAR(10) NULL DEFAULT NULL, ADD UNIQUE KEY ux_udvalg_slags (slags);

ALTER TABLE udvalg_udgaver ADD COLUMN video VARCHAR(10) NULL DEFAULT NULL;

-- Opgaven Træner åbner nu også Dokumenter: dem, der allerede er trænere og kan åbne Fremmøde, får siden med
UPDATE club_admins c JOIN medlem_brugere b ON b.bruger_id = c.id JOIN medlem_roller r ON r.medlem_id = b.medlem_id AND r.rolle = 'traener'
   SET c.page_permissions = JSON_ARRAY_APPEND(c.page_permissions, '$', 'dokumenter')
 WHERE JSON_VALID(c.page_permissions) AND JSON_CONTAINS(c.page_permissions, '"fremmoede"') AND NOT JSON_CONTAINS(c.page_permissions, '"dokumenter"');
