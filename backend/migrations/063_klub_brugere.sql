-- Migration 063: klubbens egen brugeradministration (siden "Brugere")
--
-- En klub-admin med side-rettigheden 'users' kan oprette og slette klubbens
-- brugere og ændre deres adgang. Før kunne kun super-admin det.
--
-- must_change_password: en bruger, der er oprettet eller fået sin kode
-- nulstillet på siden Brugere, får en midlertidig kode og skal vælge sin egen
-- ved første login (serveren kan ikke sende mails).
--
-- club_admin_log: hvem der oprettede, slettede eller ændrede hvem og hvornår —
-- vises på siden Brugere og i super-admin. Gemmes i 2 år (config/klubBrugere.js).
-- Hverken club_admins eller loggen er med i klubbens backup.
--
-- Rettigheden 'users' kræver ingen datamigration: NULL (alle sider) omfatter
-- den af sig selv, og brugere med en begrænset liste får den ikke.

ALTER TABLE club_admins ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS club_admin_log (
    id INT PRIMARY KEY AUTO_INCREMENT,
    tidspunkt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    udfoert_af VARCHAR(100) NOT NULL,
    rolle VARCHAR(10) NOT NULL DEFAULT 'klub',
    handling VARCHAR(30) NOT NULL,
    bruger VARCHAR(100) NOT NULL,
    detaljer VARCHAR(500) DEFAULT NULL,
    INDEX idx_tidspunkt (tidspunkt)
) ENGINE=InnoDB;
