-- Migration 085: hvornår et login til Min side mistede sin sidste familie.
--
-- Et login uden familie giver ikke adgang til noget og slettes 30 dage efter
-- (config/medlemSletning.js). Natjobbet sætter og nulstiller datoen.

ALTER TABLE medlem_logins ADD COLUMN uden_familie DATE NULL DEFAULT NULL;
