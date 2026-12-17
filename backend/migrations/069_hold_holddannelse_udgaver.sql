-- Migration 069: holddannelse i to udgaver (docs/hold-site.md, "Udgaver").
--
-- Klubben kan have to udgaver af sæsonens plan side om side — fx "fem U13-hold"
-- over for "fire U13-hold og et holdfællesskab" — og sammenligne dem.
-- Den plan, klubben har i forvejen, bliver udgave 1.

ALTER TABLE hold_holddannelse ADD COLUMN udgave TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER bp_klub;
ALTER TABLE hold_holddannelse DROP PRIMARY KEY, ADD PRIMARY KEY (saeson, bp_klub, udgave);
