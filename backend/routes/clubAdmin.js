const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { query, queryOne } = require('../config/database');
const { clubAdminAuthTilKodeskift, generateClubAdminToken } = require('../middleware/clubAdminAuth');
const klubBrugere = require('../config/klubBrugere');
const { forkertLogin, graenseIp } = require('../middleware/rateLimiter');
const { lavLoginVagt, spaerretTekst } = require('../middleware/loginVagt');

const loginVagt = lavLoginVagt();
const masterDb = require('../config/masterDatabase');
const { lignerMail } = require('../config/adminMail');
const superAdgang = require('../config/superAdgang');
const { authMiddleware } = require('../middleware/auth');

// Hvornår klubben og admin'en sidst loggede ind — vises på super-admin-siden.
// Klubbens seneste login står i master-databasen, så klublisten ikke skal åbne
// hver klubs database. updated_at = updated_at: et login er ikke en ændring af
// klubben eller admin'en. Fejler det, logges der stadig ind.
async function registrerLogin(admin, subdomain) {
    try {
        await query('UPDATE club_admins SET last_login_at = NOW(), updated_at = updated_at WHERE id = ?', [admin.id]);
        if (subdomain) {
            await masterDb.query(
                'UPDATE clubs SET last_login_at = NOW(), last_login_user = ?, updated_at = updated_at WHERE subdomain = ?',
                [admin.username, subdomain]
            );
        }
    } catch (e) {
        console.error('Sidste login kunne ikke gemmes:', e.message);
    }
}

// POST /api/club-admin/login
router.post('/login', async (req, res, next) => {
    try {
        const { password } = req.body;
        const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';

        if (!username || !password) {
            return res.status(400).json({ error: 'Brugernavn og adgangskode er påkrævet' });
        }

        // Gætning på samme bruger fra mange adresser (loginVagt.js). Tælles på det,
        // der er tastet, så svaret ikke røber, om brugeren findes
        const vagtNavn = `${req.clubSubdomain || req.clubDbName || 'direkte'}|${username}`;
        const vent = loginVagt.proev(vagtNavn, graenseIp(req));
        if (vent) return res.status(429).json({ error: spaerretTekst(vent) });

        // Man kan logge ind med sit brugernavn ELLER sin mailadresse (hvis den er
        // sat på brugeren). Brugernavnet prøves først. Super-admin sikrer, at en
        // mail kun står på én bruger i klubben; skulle to alligevel dele den,
        // afgør adgangskoden, hvem det er.
        // query() bruger automatisk den rigtige klub-database via tenant middleware
        const kandidater = await query(
            `SELECT * FROM club_admins
             WHERE username = ? OR (? = 1 AND email = ?)
             ORDER BY (username = ?) DESC, id ASC
             LIMIT 5`,
            [username, lignerMail(username) ? 1 : 0, username, username]
        );

        let admin = null;
        for (const k of kandidater) {
            if (await bcrypt.compare(password, k.password_hash)) { admin = k; break; }
        }
        if (!admin) {
            return res.status(401).json({ error: forkertLogin(req, 'Forkert brugernavn eller adgangskode') });
        }

        loginVagt.lykkedes(vagtNavn, graenseIp(req));

        // page_permissions: NULL = fuld adgang. Ellers JSON-array af side-noegler.
        let permissions = null;
        if (admin.page_permissions) {
            try { permissions = JSON.parse(admin.page_permissions); } catch { permissions = null; }
        }

        const token = generateClubAdminToken(admin.id, admin.username, req.clubSubdomain, permissions, admin.password_hash);
        await registrerLogin(admin, req.clubSubdomain);
        // Midlertidig kode (siden Brugere): login-siden beder om en ny, før man går videre
        res.json({ success: true, token, mustChangePassword: !!admin.must_change_password });
    } catch (error) {
        next(error);
    }
});

// POST /api/club-admin/super-adgang — "Åbn klubbens admin" fra super-admin:
// engangskoden (60 s, kun denne klub) byttes til et klub-token med fuld adgang
// i 4 timer (config/superAdgang.js). Ingen log, intet "sidst logget ind".
router.post('/super-adgang', (req, res) => {
    if (req.accessMode !== 'club') return res.status(404).json({ error: 'Kun på en klubs adresse' });
    const e = superAdgang.indloes(req.body && req.body.kode, req.clubSubdomain);
    if (!e) {
        return res.status(401).json({
            error: forkertLogin(req, 'Linket er udløbet eller allerede brugt — åbn klubben igen fra super-admin')
        });
    }
    res.json({ success: true, token: superAdgang.lavToken(e) });
});

// ── Hvilke nyheder brugeren har set (siden Nyheder i admin) ──
// Gemmes på brugeren, så en nyhed kun fremhæves én gang — også i en ny browser.
// Super-admin på besøg i klubben og en lokal installation har ingen bruger i
// klubben: de får gemmes: false, og browseren husker det selv.
const NYHED_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const egenBruger = (u) => (u && u.role === 'club_admin' && !u.superAdgang && Number.isInteger(u.id) ? u.id : null);

function tolkNyhederSet(tekst) {
    try {
        const l = JSON.parse(tekst || '[]');
        return Array.isArray(l) ? l.filter((x) => typeof x === 'string' && NYHED_ID.test(x)) : [];
    } catch {
        return [];
    }
}

// GET /api/club-admin/nyheder-set
router.get('/nyheder-set', authMiddleware, async (req, res, next) => {
    try {
        const id = egenBruger(req.user);
        if (!id) return res.json({ gemmes: false, ids: [] });
        const r = await queryOne('SELECT nyheder_set FROM club_admins WHERE id = ?', [id]);
        res.json({ gemmes: true, ids: tolkNyhederSet(r && r.nyheder_set) });
    } catch (error) {
        next(error);
    }
});

// PUT /api/club-admin/nyheder-set — { ids: [...] } lægges til dem, der er set
router.put('/nyheder-set', authMiddleware, async (req, res, next) => {
    try {
        const ids = req.body && req.body.ids;
        if (!Array.isArray(ids) || ids.length > 500 || ids.some((x) => typeof x !== 'string' || x.length > 80 || !NYHED_ID.test(x))) {
            return res.status(400).json({ error: 'Ugyldig liste af nyheder' });
        }
        const id = egenBruger(req.user);
        if (!id) return res.json({ gemmes: false, ids: [] });
        const r = await queryOne('SELECT nyheder_set FROM club_admins WHERE id = ?', [id]);
        // De nyeste 500 er rigeligt: ældre nyheder vises alligevel ikke som nye
        const alle = [...new Set([...tolkNyhederSet(r && r.nyheder_set), ...ids])].slice(-500);
        await query('UPDATE club_admins SET nyheder_set = ? WHERE id = ?', [JSON.stringify(alle), id]);
        res.json({ gemmes: true, ids: alle });
    } catch (error) {
        next(error);
    }
});

// PUT /api/club-admin/password — skift adgangskode
router.put('/password', clubAdminAuthTilKodeskift, async (req, res, next) => {
    try {
        if (req.clubAdmin.superAdgang) {
            return res.status(403).json({ error: 'Super-admin har ingen adgangskode i klubben — skift den i super-admin' });
        }
        // Fra Min side skiftes koden dér (og sessionen må ikke blive en almindelig: den har lukkede sider)
        if (req.clubAdmin.viaMinside) return res.status(403).json({ error: 'Du er logget ind med Min side — skift adgangskoden dér' });
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Nuværende og ny adgangskode er påkrævet' });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({ error: 'Ny adgangskode skal være mindst 8 tegn' });
        }

        const admin = await queryOne(
            'SELECT id, password_hash FROM club_admins WHERE id = ?',
            [req.clubAdmin.id]
        );

        const isValid = await bcrypt.compare(currentPassword, admin.password_hash);
        if (!isValid) {
            return res.status(401).json({ error: 'Nuværende adgangskode er forkert' });
        }

        if (await bcrypt.compare(newPassword, admin.password_hash)) {
            return res.status(400).json({ error: 'Den nye adgangskode skal være en anden end den nuværende' });
        }

        const newHash = await bcrypt.hash(newPassword, 10);
        // Ens egen kode: en midlertidig kode fra siden Brugere er hermed skiftet
        await query('UPDATE club_admins SET password_hash = ?, must_change_password = 0 WHERE id = ?', [newHash, admin.id]);
        await klubBrugere.log(query, { af: req.clubAdmin.username, rolle: 'klub', handling: 'kode_skiftet', bruger: req.clubAdmin.username });

        // Den nye adgangskode gør alle admin'ens gamle sessioner ugyldige (også
        // denne) — send et nyt token med, så man ikke bliver logget ud selv
        const token = generateClubAdminToken(admin.id, req.clubAdmin.username, req.clubSubdomain, req.clubAdmin.permissions, newHash);
        res.json({ success: true, token });
    } catch (error) {
        next(error);
    }
});

// Bruges også af login med Google m.fl. (routes/eksternLogin.js)
router.registrerLogin = registrerLogin;
module.exports = router;
