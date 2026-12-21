-- Migration 074: adgangslinks, som en bruger uden Livestream har set adressen på.
--
-- TV-PC'en henter livestream-nøglen og netværkskameraets kode med skærmens
-- adgangslink. En bruger, der kun må "Tablets og TV", kan kopiere linkene, og
-- et link uden kamera får ellers et kamera af sig selv, når en PC melder et
-- (screens/livestream.js, autoKameraBane). Er kamera_spaerret sat, sker det
-- ikke: så vælger en bruger med Livestream banen.
ALTER TABLE device_tokens ADD COLUMN kamera_spaerret BOOLEAN NOT NULL DEFAULT FALSE;
