-- Migration 084: login med en ekstern konto (Google og Microsoft).
--
-- eksterne_logins: kobler en konto hos en udbyder til et login her.
--   udbyder: 'google' eller 'microsoft'.
--   slags:   'medlem' = medlem_logins.id (Min side), 'bruger' = club_admins.id (klubbens brugere).
--   sub:     udbyderens faste id for kontoen. Det er nøglen — mailen kan skifte.
--   mail:    mailen, da kontoen blev koblet. Kun til visning.
-- Et medlems-login kobles, når udbyderen bekræfter mailen. En klubbruger kobler
-- selv sin konto, mens vedkommende er logget ind — aldrig på mailen alene.
--
-- Som medlemstabellerne (078) er den bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS eksterne_logins (
    id INT PRIMARY KEY AUTO_INCREMENT,
    udbyder VARCHAR(20) NOT NULL,
    slags VARCHAR(10) NOT NULL,
    sub VARCHAR(255) NOT NULL,
    ejer_id INT NOT NULL,
    mail VARCHAR(150) NOT NULL DEFAULT '',
    oprettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY ux_ekstern_konto (udbyder, slags, sub),
    KEY ix_ekstern_ejer (slags, ejer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
