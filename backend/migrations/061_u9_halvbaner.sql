-- Migration 061: U9-halvbaner (docs/u9-halvbaner.md)
--
-- En fysisk bane kan deles i to halvbaner, så U9 kan spille to singler på én
-- bane. Halvdel A er banens egen række (bane 3 = 3A, så tablets og links til
-- bane 3 virker uændret). Halvdel B er en ekstra række i courts med
-- court_number = 100 + banens nummer (bane 103 = 3B). Den er kun synlig, mens
-- bane 3 er delt (config/baner.js), og ligger ellers skjult med sin historik
-- — ligesom baner over "Antal baner".
--   courts.u9_delt              banen er delt i 3A/3B lige nu (kun på den fysiske bane)
--   courts.u9_delt_siden        hvornår den blev delt (til 2-timers nulstillingen)
--   courts.u9_hel_naar_faerdig  admin har bedt om at gøre banen hel, når begge halvdele er ledige
--   device_tokens.spejlvendt    TV'et står i modsatte ende af banen: 3B vises til venstre

ALTER TABLE courts ADD COLUMN u9_delt BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE courts ADD COLUMN u9_delt_siden DATETIME NULL DEFAULT NULL;
ALTER TABLE courts ADD COLUMN u9_hel_naar_faerdig BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE device_tokens ADD COLUMN spejlvendt BOOLEAN NOT NULL DEFAULT FALSE;
