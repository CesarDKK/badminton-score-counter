-- Migration 062: spejlvendt pr. skærm (docs/u9-halvbaner.md)
--
-- To TV'er i hver sin ende af en delt U9-bane kan bruge det samme adgangslink.
-- Skærmen i den modsatte ende skal vise halvbanerne byttet om (B til venstre,
-- A til højre). Det sættes pr. skærm under Adgangslinks: en række her = den
-- skærm er spejlvendt. Skærmen kendes på linket + sit navn (kiosk-PC'ens
-- ?skaerm=), eller sit klient-id, hvis den ikke har et navn.
CREATE TABLE IF NOT EXISTS skaerm_spejl (
    token_id INT NOT NULL,
    skaerm VARCHAR(60) NOT NULL,
    oprettet DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (token_id, skaerm),
    CONSTRAINT fk_skaerm_spejl_token FOREIGN KEY (token_id) REFERENCES device_tokens(id) ON DELETE CASCADE
);
