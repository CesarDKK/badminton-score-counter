-- Migration 068: holddannelse — sæsonens ønskede hold og hvem der skal på dem
-- (docs/hold-site.md, "Holddannelse").
--
-- Én plan pr. klub og sæson, delt mellem klubbens holdledere. data er JSON:
-- de ønskede hold med spillernumre, låste spillere, spillere der ikke er med,
-- og de tal, holdlederne selv har rettet. version bruges, så to holdledere ikke
-- overskriver hinanden. Planen slettes af den natlige oprydning, når den ikke
-- er rørt i over et år.

CREATE TABLE IF NOT EXISTS hold_holddannelse (
    saeson VARCHAR(4) NOT NULL,
    bp_klub VARCHAR(9) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    version INT NOT NULL DEFAULT 1,
    aendret_af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (saeson, bp_klub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
