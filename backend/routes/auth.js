const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { query, queryOne } = require('../config/database');
const { generateToken } = require('../middleware/auth');
const { forkertLogin, graenseIp, erLokaltNet } = require('../middleware/rateLimiter');
const { lavLoginVagt, spaerretTekst } = require('../middleware/loginVagt');

const loginVagt = lavLoginVagt();

// POST /api/auth/login - Verify password and return JWT token
router.post('/login', async (req, res, next) => {
    try {
        // I club-mode logger admins ind via klub-login (club_admin-tokens bundet
        // til klubben). Det simple login udsteder et token UDEN klub-tilknytning
        // og tjekker mod tenant-databasens admin_password_hash — som i nye
        // klubber stadig er standardværdien fra init.sql. Åbent ville det være
        // en bagdør med kendt adgangskode på hvert klub-subdomain.
        if (req.accessMode === 'club') {
            return res.status(403).json({ error: 'Brug klub-login på denne adresse' });
        }

        const { password } = req.body;

        if (!password) {
            return res.status(400).json({ error: 'Adgangskode er påkrævet' });
        }

        // Ét fælles kodeord: grænsen gælder alle adresser under ét, undtagen det lokale net
        const vent = erLokaltNet(req) ? 0 : loginVagt.proev('faelles', graenseIp(req));
        if (vent) return res.status(429).json({ error: spaerretTekst(vent) });

        // Get password hash from database
        const setting = await queryOne(
            'SELECT setting_value FROM settings WHERE setting_key = ?',
            ['admin_password_hash']
        );

        if (!setting) {
            return res.status(500).json({ error: 'Konfigurationsfejl' });
        }

        // Compare password with hash
        const isValid = await bcrypt.compare(password, setting.setting_value);

        if (!isValid) {
            return res.status(401).json({ error: forkertLogin(req, 'Forkert adgangskode') });
        }

        loginVagt.lykkedes('faelles', graenseIp(req));

        // Generate JWT token
        const token = generateToken({ admin: true });

        res.json({
            success: true,
            token: token
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
