-- Migration 072: kamphistorikken tåler, at tabletten sender samme kamp igen.
--
-- Tabletten sendte en afgjort kamp til historikken én gang. Faldt nettet ud
-- netop dér, manglede kampen; blev der prøvet igen, efter at svaret var gået
-- tabt, stod den der to gange. Nu har hver kamp et id fra tabletten
-- (js/tablet-lager.js), og samme id giver kun én række.
--
-- NULL (ældre sider, indtastede resultater og uret) er ikke omfattet af UNIQUE.

ALTER TABLE match_history ADD COLUMN klient_id VARCHAR(40) NULL DEFAULT NULL;
ALTER TABLE match_history ADD UNIQUE KEY uniq_klient_id (klient_id);
