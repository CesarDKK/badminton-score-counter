-- Migration 080: Min side — login for medlemmer og forældre (klubstyring, etape 4).
--
-- medlem_logins: et login er en voksen (forælder eller voksent medlem), kendt på
--   sin mail. familie_id peger på den familie, loginnet må se — NULL, indtil
--   personen har oprettet sit første medlem eller er koblet til en familie.
--   kode_hash er bcrypt af adgangskoden. version tæller op, når adgangen skal
--   ophøre alle steder (ny adgangskode, "log ud alle steder").
-- medlem_login_koder: engangskoder på mail til at bekræfte mailen (oprettelse og
--   glemt adgangskode). Kun et aftryk af koden gemmes.
-- medlem_invitationer: en forælder inviterer den anden. Den inviterede kommer
--   ind i familien ved at oprette login med netop den mail.
-- medlemmer.selvoprettet: oprettet fra Min side, ikke af klubben.
-- traeningshold.tilmelding: medlemmer kan selv melde sig til holdet på Min side.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS medlem_logins (
    id INT PRIMARY KEY AUTO_INCREMENT,
    mail VARCHAR(150) NOT NULL,
    kode_hash VARCHAR(100) NOT NULL,
    navn VARCHAR(120) NOT NULL DEFAULT '',
    telefon VARCHAR(25) NOT NULL DEFAULT '',
    familie_id INT NULL DEFAULT NULL,
    version INT NOT NULL DEFAULT 1,
    fejl INT NOT NULL DEFAULT 0 COMMENT 'forkerte adgangskoder i træk',
    spaerret_til DATETIME NULL DEFAULT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sidst_ind DATETIME NULL DEFAULT NULL,
    UNIQUE KEY ux_login_mail (mail),
    KEY ix_login_familie (familie_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_login_koder (
    id INT PRIMARY KEY AUTO_INCREMENT,
    mail VARCHAR(150) NOT NULL,
    kode_aftryk CHAR(64) NOT NULL,
    udloeber DATETIME NOT NULL,
    forsoeg INT NOT NULL DEFAULT 0,
    oprettet DATETIME NOT NULL,
    KEY ix_kode_mail (mail)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS medlem_invitationer (
    id INT PRIMARY KEY AUTO_INCREMENT,
    familie_id INT NOT NULL,
    mail VARCHAR(150) NOT NULL,
    af_login_id INT NOT NULL,
    udloeber DATETIME NOT NULL,
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY ux_invitation (familie_id, mail),
    KEY ix_invitation_mail (mail)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE medlemmer ADD COLUMN selvoprettet BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE traeningshold ADD COLUMN tilmelding BOOLEAN NOT NULL DEFAULT FALSE;
