-- Migration 060: netværkskamera (AXIS eller et andet RTSP-kamera) ved en TV-PC
--
-- I stedet for USB-kameraet kan TV-PC'en hente billedet fra et netværkskamera i
-- hallen. Admin taster kameraets adresse, brugernavn og adgangskode under
-- Livestream; serveren giver dem til PC'en (POST /api/livestream/pc).
--   camera_net_host: IP-adresse/værtsnavn (AXIS: PC'en bruger VAPIX-adressen
--                    /axis-media/media.amp) eller en fuld rtsp://-adresse. NULL = USB.
--   camera_net_user: brugeren på kameraet (helst en med rollen "Viewer")
--   camera_net_pass: adgangskoden, krypteret (config/hemmelig.js) — vises aldrig igen

ALTER TABLE device_tokens ADD COLUMN camera_net_host VARCHAR(300) NULL DEFAULT NULL;
ALTER TABLE device_tokens ADD COLUMN camera_net_user VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE device_tokens ADD COLUMN camera_net_pass TEXT NULL DEFAULT NULL;
