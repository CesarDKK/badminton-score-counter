-- Migration 106: sider, klubben selv har givet en bruger (ikke gennem en opgave).
--
-- En opgave på medlemmet (Træner, Holdleder …) giver sine sider, og de ryger igen, når
-- opgaven fjernes. Før røg en side også, selv om klubben havde givet den i hånden, fordi
-- ingen vidste forskel. Nu huskes de sider, der er givet i hånden: en JSON-liste med
-- sidernes nøgler. NULL = ingen.

ALTER TABLE club_admins ADD COLUMN egne_sider TEXT DEFAULT NULL;
