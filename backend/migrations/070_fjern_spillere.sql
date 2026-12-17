-- Migration 070: siden "Spillere" er fjernet
--
-- Ingen klub brugte den: navnene kommer fra badmintonplayer.dk, Tournament
-- Software eller tastes ind. Tabellen havde navn, klub, køn og årgang, ofte på
-- børn, og skal ikke ligge, når ingen kan se eller slette dem.
--
-- player_logos (logo valgt pr. spiller) bruges af Turnering og bliver.
-- De tre gamle migrationer, der byggede player_info (add_player_info_table,
-- add_gender_to_player_info, add_senior_age_groups), er slettet, så en ny
-- database aldrig får tabellen.

DROP TABLE IF EXISTS player_info;

-- Siden kan ikke længere gives adgang til: fjern den fra brugernes liste
UPDATE club_admins
   SET page_permissions = JSON_REMOVE(page_permissions, JSON_UNQUOTE(JSON_SEARCH(page_permissions, 'one', 'playerinfo')))
 WHERE page_permissions LIKE '%"playerinfo"%';
