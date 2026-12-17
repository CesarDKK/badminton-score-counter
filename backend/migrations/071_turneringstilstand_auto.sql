-- Migration 071: turneringstilstand følger turneringen (config/turneringSkaerme.js)
--
-- Turneringstilstanden (settings: show_reset_button = 'false') skulle slås til
-- og fra i hånden. Nu vælger den, der opretter turneringen, om den skal følge
-- turneringen, og om QR-koden imens skal blive på TV'et.
--
-- tournaments.skaerm_tilstand  'ingen'  turneringen rører ikke indstillingerne
--                              'venter' slås til på dagen for den første kamp
--                              'sat'    slået til — og slås fra igen, når den
--                                       sidste turnering med 'sat' slutter
-- tournaments.skaerm_qr        FALSE = skjul QR-koden på TV'et imens
--
-- Turneringer fra før får 'ingen': deres indstilling er sat i hånden.
-- Kan køres igen: 1060 (kolonnen findes) springes over.

ALTER TABLE tournaments ADD COLUMN skaerm_tilstand VARCHAR(10) NOT NULL DEFAULT 'ingen';
ALTER TABLE tournaments ADD COLUMN skaerm_qr BOOLEAN NOT NULL DEFAULT TRUE;
