-- Migration 094: holdets side (klubstyring): beskrivelse, billeder og trænerne.
--
-- traeningshold.beskrivelse: klubbens tekst om holdet. Offentlig (hold.html).
-- traeningshold_billeder: billeder fra træningen. fil er navnet på filen i
--   <UPLOAD_DIR>/<klubmappe>/hold/ (config/holdside.js).
-- traener_profiler: det, klubben viser om en træner på holdets side. En træner er
--   et medlem (medlem_id) eller en bruger uden medlem (bruger_id), aldrig begge.
--   Rækken findes kun, når træneren har sagt ja til at stå på siden: ja_af og
--   ja_tid er, hvem i klubben der skrev det, og hvornår. Uden række vises intet.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

ALTER TABLE traeningshold ADD COLUMN beskrivelse VARCHAR(3000) NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS traeningshold_billeder (
    id INT PRIMARY KEY AUTO_INCREMENT,
    hold_id INT NOT NULL,
    fil VARCHAR(80) NOT NULL,
    bredde INT NOT NULL,
    hoejde INT NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_holdbillede_hold (hold_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS traener_profiler (
    id INT PRIMARY KEY AUTO_INCREMENT,
    medlem_id INT NULL DEFAULT NULL,
    bruger_id INT NULL DEFAULT NULL,
    navn VARCHAR(120) NOT NULL,
    tekst VARCHAR(600) NOT NULL DEFAULT '',
    fil VARCHAR(80) NULL DEFAULT NULL,
    ja_af VARCHAR(100) NOT NULL DEFAULT '',
    ja_tid DATETIME NOT NULL,
    UNIQUE KEY ux_profil_medlem (medlem_id),
    UNIQUE KEY ux_profil_bruger (bruger_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
