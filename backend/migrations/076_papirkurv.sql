-- Migration 076: papirkurv for slettede turneringer og holdkampe.
--
-- En slettet turnering eller holdkamp var væk med det samme og kunne kun hentes
-- fra ugens backup. Nu lægges den her med alle sine kampe, klubber og
-- dommersedler (config/papirkurv.js) og kan hentes tilbage i 30 dage.
--
-- Rækkerne flyttes hertil som JSON i stedet for at blive mærket "slettet" i de
-- rigtige tabeller: så kan ingen liste, skærm eller statistik komme til at vise
-- en slettet kamp.

CREATE TABLE IF NOT EXISTS papirkurv (
  id INT PRIMARY KEY AUTO_INCREMENT,
  type VARCHAR(10) NOT NULL COMMENT 'turnering eller holdkamp',
  navn VARCHAR(250) NOT NULL,
  status VARCHAR(10) NOT NULL COMMENT 'active eller finished, da den blev slettet',
  kampe INT NOT NULL DEFAULT 0,
  spillet INT NOT NULL DEFAULT 0,
  data LONGTEXT NOT NULL,
  slettet TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_slettet (slettet)
) ENGINE=InnoDB;
