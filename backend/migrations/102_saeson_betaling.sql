-- Migration 102: én betalingsdato pr. sæson (klubstyring, sæsonskifte).
--
-- saeson_betaling: dagen, kontingentet for en sæson senest skal betales. Klubben
--   sætter den under Betaling. Indtil da står kravene som "Betales senest …" hos
--   kassereren og på Min side, og der kan ikke sendes rykker for dem. En sæson uden
--   en række forfalder som hidtil: med det samme. Gælder kun kontingent, ikke
--   arrangementer. Ingen persondata.

CREATE TABLE IF NOT EXISTS saeson_betaling (
    saeson VARCHAR(7) NOT NULL PRIMARY KEY,
    forfalder DATE NOT NULL,
    af VARCHAR(100) NOT NULL DEFAULT '',
    aendret TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
