-- Migration 092: mail til valgte medlemmer, flere hold eller hele klubben (klubstyring).
--
-- medlem_nyhedsbrev_fra: mailadresser, der har afmeldt klubbens nyhedsbreve. De får
--   stadig praktiske beskeder (fx aflyst træning). Ryddes af natjobbet, når adressen
--   ikke længere hører til nogen i klubben (config/medlemSletning.js).
-- medlem_mails.ialt: hvor mange mailen skulle til (antal er dem, der er sendt).
--   NULL for mails sendt før denne migration og fra de andre sider.
--
-- Som medlemstabellerne (078) er de bevidst IKKE med i klubbens backup-fil.

CREATE TABLE IF NOT EXISTS medlem_nyhedsbrev_fra (
    mail VARCHAR(150) NOT NULL PRIMARY KEY,
    afmeldt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE medlem_mails ADD COLUMN ialt INT NULL DEFAULT NULL;
