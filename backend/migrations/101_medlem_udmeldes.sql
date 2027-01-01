-- Migration 101: planlagt udmeldelse ved sæsonens slut (klubstyring, sæsonskifte).
--
-- medlemmer.udmeldes: sidste dag på medlemmets hold i denne sæson. Morgenen efter
--   meldes medlemmet ud, medmindre det i mellemtiden har fået en plads på et hold,
--   der fortsætter. NULL = ingen planlagt udmeldelse.
-- medlemmer.udmeldes_grund: 'stop' (familien har svaret "stopper i klubben" på et
--   tilbud) eller 'uafklaret' (klubben har meldt de uafklarede ud).

ALTER TABLE medlemmer ADD COLUMN udmeldes DATE NULL DEFAULT NULL;

ALTER TABLE medlemmer ADD COLUMN udmeldes_grund VARCHAR(20) NULL DEFAULT NULL;
