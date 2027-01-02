-- 104: prisen fra et tilbud om plads gælder
-- Dato: 2027-01-02
-- Formål: siger familien ja til et tilbud, betaler de højst den pris, der stod i
--   tilbuddet, også når klubben siden har sat holdets pris op. Kravet mærkes, så
--   det ikke længere følger holdets pris opad (routes/betaling.js synkKrav).

ALTER TABLE betalingskrav ADD COLUMN pris_fast BOOLEAN NOT NULL DEFAULT FALSE;
