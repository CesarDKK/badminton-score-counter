const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const masterDb = require('../config/masterDatabase');
const { superAdminAuth, generateSuperAdminToken } = require('../middleware/superAdminAuth');
const { forkertLogin, graenseIp, klubstyringLimiter } = require('../middleware/rateLimiter');
const { normaliserMail } = require('../config/adminMail');
const skaermHaendelser = require('../screens/haendelseslog');
const youtube = require('../config/youtube');
const youtubeKlient = require('../config/youtubeKlient');
const serverNoegler = require('../config/serverNoegler');
const fjernDeploy = require('../config/fjernDeploy');
const eksternLogin = require('../config/eksternLogin');
const mail = require('../config/mail');
const sms = require('../config/sms');
const youtubeKvote = require('../config/youtubeKvote');
const hetzner = require('../config/hetzner');
const fs = require('fs');
const sharp = require('sharp');
const AdmZip = require('adm-zip');
const logoUpload = require('../config/logoUpload');
const { bevarKlub } = require('../config/tenantPools');
const migrationRunner = require('../config/migrationRunner');
const klubNavn = require('../config/klubNavn');
const { cspRapport } = require('../config/cspRapport');
const sletKlub = require('../config/sletKlub');
const drift = require('../config/drift');
const slettedeKlubber = require('../config/slettedeKlubber');
const klubOpslag = require('../config/klubOpslag');
const { validateImageMagic } = require('../config/imageUpload');

// Side-rettigheder, mail-regler og loggen over klubbens brugere (delt med siden Brugere)
const klubBrugere = require('../config/klubBrugere');
const klubstyring = require('../config/klubstyring');
const SLAAET_FRA_DAGE = require('../config/medlemSletning').FRISTER.slaaetFraDage;
const superAdgang = require('../config/superAdgang');
const { tolkRettigheder } = require('../middleware/klubAdminSession');
const { lavLoginVagt, spaerretTekst } = require('../middleware/loginVagt');
const loginVagt = lavLoginVagt({ maks: 10 });

// POST /api/super-admin/login
router.post('/login', async (req, res, next) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Brugernavn og adgangskode er påkrævet' });
        }

        const vent = loginVagt.proev(username, graenseIp(req));
        if (vent) return res.status(429).json({ error: spaerretTekst(vent) });

        const admin = await masterDb.queryOne(
            'SELECT id, username, password_hash, must_change_password FROM super_admins WHERE username = ?',
            [username]
        );

        if (!admin) {
            return res.status(401).json({ error: forkertLogin(req, 'Forkert brugernavn eller adgangskode') });
        }

        const isValid = await bcrypt.compare(password, admin.password_hash);
        if (!isValid) {
            return res.status(401).json({ error: forkertLogin(req, 'Forkert brugernavn eller adgangskode') });
        }

        loginVagt.lykkedes(username, graenseIp(req));
        const mustChange = !!admin.must_change_password;
        const token = generateSuperAdminToken(admin.id, admin.username, mustChange, admin.password_hash);
        res.json({ success: true, token, mustChangePassword: mustChange });
    } catch (error) {
        next(error);
    }
});

// PUT /api/super-admin/change-password — skift super admin's egen adgangskode
router.put('/change-password', superAdminAuth, async (req, res, next) => {
    try {
        const { currentPassword, newPassword } = req.body;
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Nuværende og ny adgangskode er påkrævet' });
        }
        if (newPassword.length < 8) {
            return res.status(400).json({ error: 'Ny adgangskode skal være mindst 8 tegn' });
        }

        const admin = await masterDb.queryOne(
            'SELECT id, password_hash FROM super_admins WHERE id = ?',
            [req.superAdmin.id]
        );
        if (!admin) return res.status(404).json({ error: 'Admin ikke fundet' });

        const isValid = await bcrypt.compare(currentPassword, admin.password_hash);
        if (!isValid) {
            return res.status(401).json({ error: 'Nuværende adgangskode er forkert' });
        }

        const hash = await bcrypt.hash(newPassword, 10);
        await masterDb.query(
            'UPDATE super_admins SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
            [hash, admin.id]
        );

        // Nyt token uden must-change, saa brugeren kan fortsaette uden at logge ind igen.
        // Det nye aftryk (pv) gør alle andre sessioner ugyldige (nr. 18)
        const token = generateSuperAdminToken(admin.id, req.superAdmin.username, false, hash);
        res.json({ success: true, token });
    } catch (error) { next(error); }
});

// GET /api/super-admin/clubs
router.get('/clubs', superAdminAuth, async (req, res, next) => {
    try {
        const clubs = await masterDb.query(
            `SELECT id, name, subdomain, db_name, is_active, created_at, last_login_at, last_login_user,
                    last_auto_backup_at, last_auto_backup_error, slettes_at, klubstyring, klubstyring_dele,
                    IF(klubstyring = 0, DATE_ADD(klubstyring_fra, INTERVAL ${SLAAET_FRA_DAGE} DAY), NULL) AS klubstyring_slettes
             FROM clubs ORDER BY created_at DESC`
        );
        // Antal gemte automatiske backups (fra serverens backup-mappe) — kun
        // klubbens egne, ikke en tidligere klubs med samme navn (nr. 57)
        for (const c of clubs) {
            try {
                c.auto_backups = autoBackup.listBackups(c.db_name, { siden: c.created_at }).filter(b => b.type === 'auto').length;
            } catch { c.auto_backups = 0; }
        }
        // Skærm-hændelser det seneste døgn (stod stille, startet forfra …)
        let haendelser = {};
        try { haendelser = await skaermHaendelser.antalSenesteDoegn(); } catch { /* vises bare ikke */ }
        for (const c of clubs) c.skaerm_haendelser_doegn = haendelser[c.db_name] || 0;
        // Migrationer, der fejlede ved seneste opstart (eller da klubben blev oprettet)
        // Klubstyring: hovedkontakten og de slåede dele (config/klubstyring.js)
        for (const c of clubs) {
            c.klubstyring = !!c.klubstyring;
            c.klubstyring_dele = klubstyring.tolkDele(c.klubstyring_dele);
        }
        for (const c of clubs) c.migrationsfejl = (migrationRunner.statusFor(c.db_name) || { fejl: [] }).fejl;
        res.json(clubs);
    } catch (error) {
        next(error);
    }
});

// GET /api/super-admin/skaerm-haendelser?dage=7 — alle klubbers skærm-hændelser
router.get('/skaerm-haendelser', superAdminAuth, async (req, res, next) => {
    try {
        res.json(await skaermHaendelser.alle(req.query.dage || 7));
    } catch (error) {
        next(error);
    }
});

// GET /api/super-admin/skaerm-haendelser/:id/log — loguddraget fra en TV-PC's rapport
router.get('/skaerm-haendelser/:id/log', superAdminAuth, async (req, res, next) => {
    try {
        const log = await skaermHaendelser.hentLog(Number(req.params.id) || 0, null);
        if (log == null) return res.status(404).json({ error: 'Ingen log til denne hændelse' });
        res.json({ log });
    } catch (error) {
        next(error);
    }
});

// POST /api/super-admin/clubs — opret ny klub
router.post('/clubs', superAdminAuth, async (req, res, next) => {
    try {
        const { name, subdomain } = req.body;

        if (!name || !subdomain) {
            return res.status(400).json({ error: 'Navn og subdomain er påkrævet' });
        }

        // Valider subdomain: et DNS-navn, og ikke et af de reserverede (app, admin,
        // … og alt, der ville give en systemdatabase som klubbens — se config/klubNavn)
        const ugyldigt = klubNavn.validerSubdomain(subdomain);
        if (ugyldigt) return res.status(400).json({ error: ugyldigt });

        // Generer database navn ud fra subdomain (fx aarhus-badminton → klub_aarhus_badminton)
        const dbName = klubNavn.dbNavn(subdomain);

        // Tjek om subdomain (eller dets database) allerede er i brug
        const existing = await masterDb.queryOne(
            'SELECT id, name, slettes_at FROM clubs WHERE subdomain = ? OR db_name = ?',
            [subdomain, dbName]
        );
        if (existing) {
            return res.status(409).json({ error: existing.slettes_at
                ? `Subdomain bruges af ${existing.name}, som er ved at blive slettet — fortryd sletningen, eller slet klubben endeligt først`
                : 'Subdomain er allerede i brug' });
        }

        // Ligger der backups eller en upload-mappe med klubbens databasenavn
        // (en klub med samme subdomæne, slettet før nr. 57), flyttes de til side,
        // så den nye klub aldrig ser den gamles data. Fejler det, oprettes klubben
        // alligevel: listningen og gendannelsen afviser de gamle backups (created_at).
        try {
            const flyttet = slettedeKlubber.flytTilSide({ name: null, subdomain, db_name: dbName },
                { grund: 'rester fundet, da en ny klub med samme subdomæne blev oprettet' });
            if (flyttet) console.warn(`⚠ Ny klub ${subdomain}: gamle filer med databasenavnet ${dbName} flyttet til ${flyttet}`);
        } catch (e) {
            console.error(`✗ Ny klub ${subdomain}: gamle filer kunne ikke flyttes til side:`, e.message);
        }

        // Opret klub-database (init.sql + migrationerne). Findes der allerede en
        // database med det navn, er den ikke klubbens: der oprettes intet oven i den.
        let migreret;
        try {
            migreret = await masterDb.createClubDatabase(dbName);
        } catch (error) {
            if (error.kode === 'DATABASE_FINDES') {
                return res.status(409).json({ error: `Der findes allerede en database med navnet ${dbName} — vælg et andet subdomain` });
            }
            throw error;
        }

        // Gem klub i master databasen
        const result = await masterDb.query(
            'INSERT INTO clubs (name, subdomain, db_name) VALUES (?, ?, ?)',
            [name, subdomain, dbName]
        );
        // Et "findes ikke" for subdomænet må ikke huskes længere (nr. 55)
        klubOpslag.glemKlubber();

        const club = await masterDb.queryOne(
            'SELECT id, name, subdomain, db_name, is_active, created_at FROM clubs WHERE id = ?',
            [result.insertId]
        );
        // Klubben er oprettet, men en migration fejlede: sig det, i stedet for
        // at svare, som om alt er godt (før stod det kun i loggen)
        club.migrationsfejl = (migreret && migreret.fejl) || [];

        res.status(201).json(club);
    } catch (error) {
        next(error);
    }
});

// DELETE /api/super-admin/clubs/:id — slet klub. Første gang markeres den kun (kan fortrydes i
// 30 dage); med ?endeligt=1 slettes en markeret klub og dens database nu (config/sletKlub.js)
router.delete('/clubs/:id', superAdminAuth, async (req, res, next) => {
    try {
        const club = await masterDb.queryOne(
            'SELECT id, name, subdomain, db_name, is_active, created_at, slettes_at FROM clubs WHERE id = ?',
            [req.params.id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
        if (club.is_active) {
            return res.status(400).json({ error: 'Klub skal deaktiveres før den kan slettes' });
        }
        if (req.query.endeligt === '1') {
            if (!club.slettes_at) return res.status(409).json({ error: 'Klubben er ikke markeret til sletning længere — genindlæs siden' });
            return res.json({ success: true, slettet: true, ...await sletKlub.endeligt(club) });
        }
        res.json({ success: true, slettet: false, slettes_at: await sletKlub.marker(club.id) });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/clubs/:id/fortryd-sletning — klubben er igen blot deaktiveret
router.put('/clubs/:id/fortryd-sletning', superAdminAuth, async (req, res, next) => {
    try {
        if (!await sletKlub.fortryd(req.params.id)) return res.status(404).json({ error: 'Klubben er ikke markeret til sletning' });
        res.json({ success: true });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/clubs/:id/toggle — aktiver/deaktiver klub
router.put('/clubs/:id/toggle', superAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;

        const club = await masterDb.queryOne('SELECT id, is_active, slettes_at FROM clubs WHERE id = ?', [id]);
        if (!club) {
            return res.status(404).json({ error: 'Klub ikke fundet' });
        }
        if (club.slettes_at) return res.status(409).json({ error: 'Klubben er ved at blive slettet — fortryd sletningen først' });

        await masterDb.query(
            'UPDATE clubs SET is_active = ?, updated_at = NOW() WHERE id = ?',
            [!club.is_active, id]
        );
        // En deaktiveret klub lukkes med det samme — ikke først, når klub-opslaget
        // udløber af sig selv (30 s, nr. 55)
        klubOpslag.glemKlubber();

        res.json({ success: true, is_active: !club.is_active });
    } catch (error) {
        next(error);
    }
});

// PUT /api/super-admin/clubs/:id/klubstyring — { aktiv, dele } slår klubstyring
// (og dens dele) til eller fra for klubben. Slås den fra, er siderne væk, og
// medlemsoplysningerne slettes 90 dage efter (config/medlemSletning.js) — slås den
// til igen inden da, er alt der stadig.
router.put('/clubs/:id/klubstyring', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const club = await masterDb.queryOne('SELECT id FROM clubs WHERE id = ?', [req.params.id]);
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
        const v = klubstyring.normaliser(req.body);
        if (v.error) return res.status(400).json({ error: v.error });
        await masterDb.query(
            `UPDATE clubs SET klubstyring_fra = IF(?, NULL, IF(klubstyring, NOW(), klubstyring_fra)), klubstyring = ?, klubstyring_dele = ?, updated_at = NOW() WHERE id = ?`,
            [v.aktiv, v.aktiv, v.dele.join(','), club.id]
        );
        const { slettes } = await masterDb.queryOne(`SELECT IF(klubstyring = 0, DATE_ADD(klubstyring_fra, INTERVAL ${SLAAET_FRA_DAGE} DAY), NULL) AS slettes FROM clubs WHERE id = ?`, [club.id]);
        klubOpslag.glemKlubber();   // virker med det samme, ikke først om 30 s
        res.json({ success: true, klubstyring: v.aktiv, klubstyring_dele: v.dele, klubstyring_slettes: slettes });
    } catch (error) { next(error); }
});

// Hjælper: opret direkte forbindelse til en klubs database
// I UTC som puljerne (se utcSession i config/tenantPools) — ellers flytter
// backup/gendannelse alle tidsstempler 1–2 timer på en server der kører CET.
async function clubConn(dbName) {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || 'badminton_user',
        password: process.env.DB_PASSWORD || '',
        database: dbName,
        timezone: '+00:00'
    });
    await conn.query("SET time_zone = '+00:00'");
    return conn;
}

// Klubbens brugere (club_admins). Reglerne og loggen deles med klubbens egen
// side Brugere (config/klubBrugere.js, routes/klubBrugere.js). Super-admin er
// ikke bundet af "mindst én med Brugere" — det er super-admin, der rydder op.
async function medKlub(req, res, fn) {
    const club = await masterDb.queryOne('SELECT db_name FROM clubs WHERE id = ?', [req.params.id]);
    if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
    const conn = await clubConn(club.db_name);
    const q = async (sql, params) => (await conn.execute(sql, params))[0];
    try {
        return await fn(q);
    } finally {
        await conn.end();
    }
}

const superLog = (q, req, handling, bruger, detaljer) =>
    klubBrugere.log(q, { af: req.superAdmin.username, rolle: 'super', handling, bruger, detaljer });

async function brugerNavn(q, adminId) {
    const rows = await q('SELECT username FROM club_admins WHERE id = ?', [adminId]);
    return rows.length ? rows[0].username : null;
}

// POST /api/super-admin/clubs/:id/aabn — "Åbn klubbens admin": en engangskode
// (60 s, kun denne klub), som klubbens login-side bytter til fuld adgang i
// 4 timer (config/superAdgang.js). Ingen bruger i klubben, ingen log.
router.post('/clubs/:id/aabn', superAdminAuth, async (req, res, next) => {
    try {
        const club = await masterDb.queryOne('SELECT subdomain, is_active FROM clubs WHERE id = ?', [req.params.id]);
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
        if (!club.is_active) return res.status(409).json({ error: 'Klubben er deaktiveret — aktivér den først' });
        res.json({ subdomain: club.subdomain, kode: superAdgang.lavKode(req.superAdmin, club.subdomain) });
    } catch (error) {
        next(error);
    }
});

// GET /api/super-admin/clubs/:id/admins — hent klub admins
router.get('/clubs/:id/admins', superAdminAuth, async (req, res, next) => {
    try {
        await medKlub(req, res, async (q) => res.json(await klubBrugere.hentBrugere(q)));
    } catch (error) { next(error); }
});

// GET /api/super-admin/clubs/:id/admins/log — ændringer af klubbens brugere
router.get('/clubs/:id/admins/log', superAdminAuth, async (req, res, next) => {
    try {
        await medKlub(req, res, async (q) => res.json(await klubBrugere.hentLog(q, req.query.antal)));
    } catch (error) { next(error); }
});

// POST /api/super-admin/clubs/:id/admins — opret klub admin
router.post('/clubs/:id/admins', superAdminAuth, async (req, res, next) => {
    try {
        const { username, password, email, pagePermissions } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Brugernavn og adgangskode er påkrævet' });
        }

        if (password.length < 8) {
            return res.status(400).json({ error: 'Adgangskode skal være mindst 8 tegn' });
        }

        const perms = klubBrugere.normalizePagePermissions(pagePermissions, await klubstyring.deleForKlub(req.params.id));
        if (perms.error) return res.status(400).json({ error: perms.error });

        const mail = normaliserMail(email);
        if (mail.error) return res.status(400).json({ error: mail.error });

        await medKlub(req, res, async (q) => {
            if (await klubBrugere.mailOptaget(q, mail.value, null)) {
                return res.status(409).json({ error: klubBrugere.MAIL_OPTAGET });
            }
            if (await klubBrugere.navnErAndensMail(q, username)) {
                return res.status(409).json({ error: 'Brugernavnet er en anden brugers mailadresse i klubben' });
            }
            const hash = await bcrypt.hash(password, 10);
            const result = await q(
                'INSERT INTO club_admins (username, password_hash, email, page_permissions) VALUES (?, ?, ?, ?)',
                [username, hash, mail.value, perms.value]
            );
            const rettigheder = perms.value ? JSON.parse(perms.value) : null;
            await superLog(q, req, 'oprettet', username, `Adgang: ${klubBrugere.rettighederTekst(rettigheder)}`);
            res.status(201).json({
                id: result.insertId,
                username,
                email: mail.value,
                page_permissions: rettigheder
            });
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Brugernavn er allerede i brug i denne klub' });
        }
        next(error);
    }
});

// DELETE /api/super-admin/clubs/:id/admins/:adminId — slet klub admin
router.delete('/clubs/:id/admins/:adminId', superAdminAuth, async (req, res, next) => {
    try {
        await medKlub(req, res, async (q) => {
            const navn = await brugerNavn(q, req.params.adminId);
            const result = await q('DELETE FROM club_admins WHERE id = ?', [req.params.adminId]);
            if (result.affectedRows === 0) return res.status(404).json({ error: 'Admin ikke fundet' });
            await q("DELETE FROM eksterne_logins WHERE slags = 'bruger' AND ejer_id = ?", [req.params.adminId]);
            // Telefon og mail (Holdleder) slettes sammen med brugeren
            await q('DELETE FROM hold_kontakter WHERE brugernavn = ?', [navn]);
            await require('../config/boerneattester').sletForBruger(q, req.params.adminId);
            await require('../config/roller').brugerSlettet(q, req.params.adminId);
            await superLog(q, req, 'slettet', navn);
            res.json({ success: true });
        });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/clubs/:id/admins/:adminId/password — skift adgangskode
// Super-admin vælger selv koden og giver den videre, så den skal ikke skiftes
// ved næste login (en midlertidig kode fra siden Brugere er hermed erstattet).
router.put('/clubs/:id/admins/:adminId/password', superAdminAuth, async (req, res, next) => {
    try {
        const { password } = req.body;
        if (!password || password.length < 8) {
            return res.status(400).json({ error: 'Adgangskode skal være mindst 8 tegn' });
        }

        await medKlub(req, res, async (q) => {
            const hash = await bcrypt.hash(password, 10);
            const result = await q(
                'UPDATE club_admins SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hash, req.params.adminId]
            );
            if (result.affectedRows === 0) return res.status(404).json({ error: 'Admin ikke fundet' });
            await require('../config/etLogin').nulstil(q, req.params.adminId);
            await superLog(q, req, 'kode_sat', await brugerNavn(q, req.params.adminId));
            res.json({ success: true });
        });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/clubs/:id/admins/:adminId/email — sæt eller fjern mail
// (tom = ingen mail). Mailen kan bruges i stedet for brugernavnet ved login.
router.put('/clubs/:id/admins/:adminId/email', superAdminAuth, async (req, res, next) => {
    try {
        const mail = normaliserMail(req.body.email);
        if (mail.error) return res.status(400).json({ error: mail.error });

        await medKlub(req, res, async (q) => {
            if (await klubBrugere.mailOptaget(q, mail.value, req.params.adminId)) {
                return res.status(409).json({ error: klubBrugere.MAIL_OPTAGET });
            }
            const result = await q('UPDATE club_admins SET email = ? WHERE id = ?', [mail.value, req.params.adminId]);
            if (result.affectedRows === 0) return res.status(404).json({ error: 'Admin ikke fundet' });
            if (result.changedRows) {
                await superLog(q, req, 'mail', await brugerNavn(q, req.params.adminId), mail.value ? `→ ${mail.value}` : 'fjernet');
            }
            res.json({ success: true, email: mail.value });
        });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/clubs/:id/admins/:adminId/permissions — opdater side-adgang
router.put('/clubs/:id/admins/:adminId/permissions', superAdminAuth, async (req, res, next) => {
    try {
        const perms = klubBrugere.normalizePagePermissions(req.body.pagePermissions, await klubstyring.deleForKlub(req.params.id));
        if (perms.error) return res.status(400).json({ error: perms.error });

        await medKlub(req, res, async (q) => {
            const foer = await q('SELECT username, page_permissions FROM club_admins WHERE id = ?', [req.params.adminId]);
            if (!foer.length) return res.status(404).json({ error: 'Admin ikke fundet' });
            await q('UPDATE club_admins SET page_permissions = ? WHERE id = ?', [perms.value, req.params.adminId]);
            const efter = perms.value ? JSON.parse(perms.value) : null;
            const foerTekst = klubBrugere.rettighederTekst(tolkRettigheder(foer[0].page_permissions));
            const efterTekst = klubBrugere.rettighederTekst(efter);
            if (foerTekst !== efterTekst) await superLog(q, req, 'rettigheder', foer[0].username, `${foerTekst} → ${efterTekst}`);
            res.json({ success: true, page_permissions: efter });
        });
    } catch (error) { next(error); }
});

// ==================== BACKUP / RESTORE (super admin — per klub) ====================
// Formatet og gendannelsen ligger i config/klubBackup.js (fælles med
// Indstillinger → Backup og den automatiske ugentlige backup).

const backupFs = require('fs');
const backupPath = require('path');
const crypto = require('crypto');
const SUPER_UPLOAD_MAKS_MB = 100;
const backupMulter = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: SUPER_UPLOAD_MAKS_MB * 1024 * 1024 } });
// Modtag backup/bundle med en forståelig fejl, hvis filen er for stor — den
// fælles fejlhåndtering ville skrive "Maksimum 10MB" (billedernes loft) (nr. 83)
const modtagStorFil = (felt) => {
    const mw = bevarKlub(backupMulter.single(felt));
    return (req, res, next) => mw(req, res, (err) => {
        if (err && err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: `Filen er for stor (højst ${SUPER_UPLOAD_MAKS_MB} MB)` });
        }
        next(err);
    });
};
const { lavBackup, validerBackup, gendanBackup, BackupFejl, backupFraAndenKlub } = require('../config/klubBackup');
const autoBackup = require('../config/autoBackup');

// GET /api/super-admin/clubs/:id/backup — download backup for one club
router.get('/clubs/:id/backup', superAdminAuth, async (req, res, next) => {
    try {
        const club = await masterDb.queryOne(
            'SELECT name, subdomain, db_name, created_at FROM clubs WHERE id = ?',
            [req.params.id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });

        const conn = await clubConn(club.db_name);
        let backup;
        try {
            backup = await lavBackup(conn, {
                mappe: club.db_name, clubSubdomain: club.subdomain, clubName: club.name, clubDbName: club.db_name,
                clubCreatedAt: club.created_at
            });
        } finally {
            await conn.end();
        }

        const filename = `backup_${club.subdomain}_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(JSON.stringify(backup, null, 2));
    } catch (error) { next(error); }
});

// POST /api/super-admin/clubs/:id/restore — restore backup for one club.
// Først tages en "før gendannelse"-backup (som på klubbens egen side), så
// gendannelsen kan fortrydes; fejler den, gendannes der ikke.
//
// Er backuppen fra en anden klub, svares 409 (code 'anden_klub') — super-admin
// kan flytte data mellem klubber, men kun med ?andenKlub=1 efter at have
// bekræftet det (nr. 47).
router.post('/clubs/:id/restore', superAdminAuth, modtagStorFil('backup'), async (req, res, next) => {
    let backup;
    try {
        backup = JSON.parse(req.file.buffer.toString('utf8'));
    } catch {
        return res.status(400).json({ error: 'Ugyldig backup-fil — kunne ikke parse JSON' });
    }
    // Afvis en ugyldig fil, før "før gendannelse"-backuppen erstattes
    const fejl = validerBackup(backup);
    if (fejl) return res.status(400).json({ error: fejl });

    try {
        const club = await masterDb.queryOne(
            'SELECT id, name, db_name, subdomain, created_at FROM clubs WHERE id = ?',
            [req.params.id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });

        const fra = backupFraAndenKlub(backup, club);
        if (fra && req.query.andenKlub !== '1') {
            return res.status(409).json({
                code: 'anden_klub', fra,
                error: `Backuppen er fra en anden klub (${fra}), ikke ${club.name}.`
            });
        }

        const conn = await clubConn(club.db_name);
        let resultat;
        try {
            const foer = await autoBackup.tagBackup(conn, club, 'foer-gendannelse');
            resultat = { ...(await gendanBackup(conn, backup, club.db_name)), foerGendannelse: foer };
        } finally {
            await conn.end();
        }
        res.json({ success: true, ...resultat });
    } catch (error) {
        if (error instanceof BackupFejl) return res.status(400).json({ error: error.message });
        next(error);
    }
});

// ─────────────────────────────────────────────────────────────────────────
// FOOTBALL CLUB MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────
// Super admin styrer football-klubber + per-klub admins. Football bruger
// shared DB med club_id-kolonne (anderledes end badminton's per-klub DB),
// så her queryer vi direkte mod football_tournament-DB via footballDb.
const footballDb = require('../config/footballDatabase');

const FOOTBALL_SUBDOMAIN_REGEX = /^[a-z0-9-]+$/;
const FOOTBALL_RESERVED_SUBDOMAINS = ['www', 'admin', 'api'];

// GET /api/super-admin/football/clubs — list alle football-klubber
router.get('/football/clubs', superAdminAuth, async (req, res, next) => {
    try {
        // Inkluderer antal admins som JOIN så UI kan vise count uden ekstra round-trip
        const clubs = await footballDb.query(`
            SELECT c.id, c.name, c.subdomain, c.is_active, c.created_at,
                   (SELECT COUNT(*) FROM football_club_admins WHERE club_id = c.id) AS admin_count
            FROM football_clubs c
            ORDER BY c.created_at DESC
        `);
        res.json(clubs);
    } catch (error) {
        next(error);
    }
});

// POST /api/super-admin/football/clubs — opret klub
router.post('/football/clubs', superAdminAuth, async (req, res, next) => {
    try {
        const { name, subdomain } = req.body;
        if (!name || !subdomain) {
            return res.status(400).json({ error: 'Navn og subdomain er påkrævet' });
        }
        const sub = subdomain.trim().toLowerCase();
        if (!FOOTBALL_SUBDOMAIN_REGEX.test(sub)) {
            return res.status(400).json({
                error: 'Subdomain må kun indeholde små bogstaver, tal og bindestreger'
            });
        }
        if (FOOTBALL_RESERVED_SUBDOMAINS.includes(sub)) {
            return res.status(400).json({ error: `Subdomain '${sub}' er reserveret` });
        }

        const existing = await footballDb.queryOne(
            'SELECT id FROM football_clubs WHERE subdomain = ?',
            [sub]
        );
        if (existing) {
            return res.status(409).json({ error: `Subdomain '${sub}' er allerede i brug` });
        }

        const result = await footballDb.query(
            'INSERT INTO football_clubs (name, subdomain) VALUES (?, ?)',
            [name.trim(), sub]
        );
        const club = await footballDb.queryOne(
            'SELECT id, name, subdomain, is_active, created_at FROM football_clubs WHERE id = ?',
            [result.insertId]
        );
        res.json({ ...club, admin_count: 0 });
    } catch (error) {
        next(error);
    }
});

// PUT /api/super-admin/football/clubs/:id/toggle — aktiver/deaktiver
router.put('/football/clubs/:id/toggle', superAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;
        const club = await footballDb.queryOne(
            'SELECT is_active FROM football_clubs WHERE id = ?',
            [id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
        const newState = !club.is_active;
        await footballDb.query(
            'UPDATE football_clubs SET is_active = ? WHERE id = ?',
            [newState, id]
        );
        res.json({ success: true, is_active: newState });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/super-admin/football/clubs/:id — slet klub
// Kræver at klub er deaktiveret først, så vi ikke ved et uheld sletter en aktiv klub
router.delete('/football/clubs/:id', superAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;
        const club = await footballDb.queryOne(
            'SELECT id, name, is_active FROM football_clubs WHERE id = ?',
            [id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });
        if (club.is_active) {
            return res.status(400).json({
                error: 'Klub skal være deaktiveret før den kan slettes'
            });
        }
        // CASCADE rydder admins, turneringer, kampe osv.
        await footballDb.query('DELETE FROM football_clubs WHERE id = ?', [id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// GET /api/super-admin/football/clubs/:id/admins — list admins for klub
router.get('/football/clubs/:id/admins', superAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;
        const admins = await footballDb.query(
            'SELECT id, username, email, created_at FROM football_club_admins WHERE club_id = ? ORDER BY created_at',
            [id]
        );
        res.json(admins);
    } catch (error) {
        next(error);
    }
});

// POST /api/super-admin/football/clubs/:id/admins — opret admin
router.post('/football/clubs/:id/admins', superAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;
        const { username, password, email } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Brugernavn og adgangskode er påkrævet' });
        }
        if (password.length < 8) {
            return res.status(400).json({ error: 'Adgangskode skal være mindst 8 tegn' });
        }

        const club = await footballDb.queryOne(
            'SELECT id FROM football_clubs WHERE id = ?',
            [id]
        );
        if (!club) return res.status(404).json({ error: 'Klub ikke fundet' });

        const existing = await footballDb.queryOne(
            'SELECT id FROM football_club_admins WHERE club_id = ? AND username = ?',
            [id, username]
        );
        if (existing) {
            return res.status(409).json({ error: `Brugernavnet '${username}' eksisterer allerede i denne klub` });
        }

        const hash = await footballDb.hashPassword(password);
        const result = await footballDb.query(
            'INSERT INTO football_club_admins (club_id, username, password_hash, email) VALUES (?, ?, ?, ?)',
            [id, username, hash, email || null]
        );
        const admin = await footballDb.queryOne(
            'SELECT id, username, email, created_at FROM football_club_admins WHERE id = ?',
            [result.insertId]
        );
        res.json(admin);
    } catch (error) {
        next(error);
    }
});

// DELETE /api/super-admin/football/clubs/:id/admins/:adminId
router.delete('/football/clubs/:id/admins/:adminId', superAdminAuth, async (req, res, next) => {
    try {
        const { id, adminId } = req.params;
        await footballDb.query(
            'DELETE FROM football_club_admins WHERE id = ? AND club_id = ?',
            [adminId, id]
        );
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/super-admin/football/clubs/:id/admins/:adminId/password — reset password
router.put('/football/clubs/:id/admins/:adminId/password', superAdminAuth, async (req, res, next) => {
    try {
        const { id, adminId } = req.params;
        const { password } = req.body;
        if (!password || password.length < 8) {
            return res.status(400).json({ error: 'Adgangskode skal være mindst 8 tegn' });
        }
        const hash = await footballDb.hashPassword(password);
        const result = await footballDb.query(
            'UPDATE football_club_admins SET password_hash = ? WHERE id = ? AND club_id = ?',
            [hash, adminId, id]
        );
        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Admin ikke fundet' });
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// ==================== KLUB-LOGO-BIBLIOTEK (centralt, master-DB) ====================

// POST /api/super-admin/logos — upload nyt logo
router.post('/logos', superAdminAuth, bevarKlub(logoUpload.single('image')), validateImageMagic, async (req, res, next) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Billede er påkrævet' });

        const clubName = (req.body.clubName || '').trim();
        const aliases = (req.body.aliases || '').trim();
        if (!clubName) {
            try { fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
            return res.status(400).json({ error: 'Klubnavn er påkrævet' });
        }

        let width = null, height = null;
        try {
            const meta = await sharp(req.file.path).metadata();
            width = meta.width || null;
            height = meta.height || null;
        } catch (e) { /* metadata valgfri */ }

        const storedFilename = `central_logos/${req.file.filename}`;
        const result = await masterDb.query(
            `INSERT INTO club_logos
             (club_name, aliases, filename, original_name, file_path, file_size, width, height, mime_type)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [clubName, aliases || null, storedFilename, req.file.originalname,
             req.file.path, req.file.size, width, height, req.file.mimetype]
        );

        res.status(201).json({
            id: result.insertId,
            club_name: clubName,
            aliases: aliases || null,
            original_name: req.file.originalname,
            url: `/uploads/${storedFilename}`
        });
    } catch (error) { next(error); }
});

// GET /api/super-admin/logos — list alle logoer
router.get('/logos', superAdminAuth, async (req, res, next) => {
    try {
        const rows = await masterDb.query(
            `SELECT id, club_name, aliases, filename, original_name, upload_date
             FROM club_logos ORDER BY club_name ASC`
        );
        res.json(rows.map(r => ({ ...r, url: `/uploads/${r.filename}` })));
    } catch (error) { next(error); }
});

// GET /api/super-admin/known-club-names — distinkte klubnavne fra alle tenants
// (turnering + holdkamp + spillere) til "mangler logo"-listen. Frontend filtrerer
// dem der ikke auto-matcher et logo. skjult: super-admin har slettet navnet fra listen.
router.get('/known-club-names', superAdminAuth, async (req, res, next) => {
    try {
        // Testklubben (testklub.<domæne>, hvor ændringer prøves i prod) er ikke med:
        // dens opdigtede holdnavne skal ingen lave logo til
        const clubs = await masterDb.query("SELECT db_name FROM clubs WHERE is_active = 1 AND subdomain <> 'testklub'");
        // Inkludér default/single-instance DB'en (direkte tilstand uden tenant) + alle
        // registrerede aktive klubber. Dedup så samme DB ikke scannes to gange.
        const defaultDb = process.env.DB_NAME || 'badminton_counter';
        const dbNames = [...new Set([defaultDb, ...clubs.map(c => c.db_name)])];
        const agg = new Map(); // navn -> { name, sources:Set, count }
        const add = (name, source) => {
            const n = (name || '').trim();
            if (!n || n === '?') return;
            let e = agg.get(n);
            if (!e) { e = { name: n, sources: new Set(), count: 0 }; agg.set(n, e); }
            e.sources.add(source); e.count++;
        };

        const laesKlub = async (dbName) => {
            let conn;
            try {
                conn = await clubConn(dbName);
                const q = async (sql) => {
                    try { const [rows] = await conn.execute(sql); return rows; }
                    catch (e) { return []; } // tabel findes evt. ikke i ældre klub-DB
                };
                (await q('SELECT DISTINCT club FROM tournament_player_clubs')).forEach(r => add(r.club, 'turnering'));
                (await q('SELECT DISTINCT team1_name FROM team_matches')).forEach(r => add(r.team1_name, 'holdkamp'));
                (await q('SELECT DISTINCT team2_name FROM team_matches')).forEach(r => add(r.team2_name, 'holdkamp'));
            } catch (e) {
                console.error(`known-club-names: tenant ${dbName} sprunget over:`, e.message);
            } finally {
                if (conn) { try { await conn.end(); } catch (e) { /* ignore */ } }
            }
        };
        // Højst 5 klubber ad gangen: én forbindelse pr. klub på samme tid kan ramme
        // MySQL's loft, og så manglede klubbernes navne på listen
        const koe = [...dbNames];
        await Promise.all(Array.from({ length: 5 }, async () => {
            while (koe.length) await laesKlub(koe.shift());
        }));

        const skjulte = new Set((await masterDb.query('SELECT navn FROM logo_skjulte_navne')).map(r => r.navn));
        const out = [...agg.values()]
            .map(e => ({ name: e.name, sources: [...e.sources], count: e.count, skjult: skjulte.has(e.name) }))
            .sort((a, b) => b.count - a.count);
        res.json(out);
    } catch (error) { next(error); }
});

// PUT /api/super-admin/known-club-names/skjult — slet et navn fra "Klubber uden logo"
// (skjult: true) eller hent det tilbage (false). Kampene og holdene røres ikke.
router.put('/known-club-names/skjult', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const { navn, skjult } = req.body || {};
        const n = typeof navn === 'string' ? navn.trim() : '';
        if (!n || n.length > 200) return res.status(400).json({ error: 'Klubnavn er påkrævet (højst 200 tegn)' });
        if (typeof skjult !== 'boolean') return res.status(400).json({ error: 'skjult skal være true eller false' });
        await masterDb.query(skjult
            ? 'INSERT IGNORE INTO logo_skjulte_navne (navn) VALUES (?)'
            : 'DELETE FROM logo_skjulte_navne WHERE navn = ?', [n]);
        res.json({ success: true });
    } catch (error) { next(error); }
});

// GET /api/super-admin/logos/seed-bundle — download hele biblioteket som seed-zip
// (billeder navngivet efter klub + aliases.json). Udpakkes i backend/assets/seed_logos.
router.get('/logos/seed-bundle', superAdminAuth, async (req, res, next) => {
    try {
        const logos = await masterDb.query(
            'SELECT club_name, aliases, filename, file_path FROM club_logos ORDER BY club_name ASC'
        );
        const zip = new AdmZip();
        const used = new Set();
        const aliasesManifest = {};
        for (const l of logos) {
            if (!l.file_path || !backupFs.existsSync(l.file_path)) {
                console.error('seed-bundle: fil mangler paa disk:', l.file_path);
                continue;
            }
            const ext = backupPath.extname(l.filename) || '.png';
            // Saniter filnavnet: fjern sti-separatorer (klubnavne som "Skovsgaard/Brovst"
            // maa ikke blive til undermapper i zip'en). Det rigtige club_name baeres i
            // manifesten, saa navnet ikke gaar tabt selv om filnavnet saniteres.
            const base = ((String(l.club_name || '').trim()) || 'logo').replace(/[\/\\]/g, '_');
            let name = `${base}${ext}`;
            let i = 2;
            while (used.has(name.toLowerCase())) { name = `${base}_${i}${ext}`; i++; }
            used.add(name.toLowerCase());
            zip.addLocalFile(l.file_path, '', name);
            // Manifest pr. fil: baer det ægte club_name + aliasser (objekt-format).
            aliasesManifest[name] = { club_name: l.club_name, aliases: l.aliases || null };
        }
        zip.addFile('aliases.json', Buffer.from(JSON.stringify(aliasesManifest, null, 2), 'utf8'));
        const buf = zip.toBuffer();
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="seed_logos_bundle.zip"');
        res.send(buf);
    } catch (error) { next(error); }
});

// POST /api/super-admin/logos/import-bundle — indlæs en seed-bundle-zip live i biblioteket.
// Upsert pr. club_name: overskriv billede+aliasser for eksisterende, INSERT (seed_key=NULL)
// for nye. Format: <club_name>.<ext>-filer + valgfri aliases.json ({filnavn: aliasser}).
router.post('/logos/import-bundle', superAdminAuth, modtagStorFil('bundle'), async (req, res, next) => {
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'Zip-fil er påkrævet (felt: bundle)' });
        }

        let zip;
        try { zip = new AdmZip(req.file.buffer); }
        catch (e) { return res.status(400).json({ error: 'Ugyldig eller beskadiget zip-fil' }); }

        const entries = zip.getEntries();

        // aliases.json (valgfri) -> { filnavn: aliasser }
        let aliasesByFile = {};
        const manifestEntry = entries.find(e => backupPath.basename(e.entryName) === 'aliases.json');
        if (manifestEntry) {
            try { aliasesByFile = JSON.parse(manifestEntry.getData().toString('utf8')) || {}; }
            catch (e) { console.error('import-bundle: ugyldig aliases.json:', e.message); aliasesByFile = {}; }
        }

        const uploadDir = process.env.UPLOAD_DIR || backupPath.join(__dirname, '..', 'uploads');
        const logoDir = backupPath.join(uploadDir, 'central_logos');
        if (!backupFs.existsSync(logoDir)) backupFs.mkdirSync(logoDir, { recursive: true });

        let imported = 0, updated = 0, skipped = 0, errors = 0;

        for (const entry of entries) {
            if (entry.isDirectory) continue;
            const fileName = backupPath.basename(entry.entryName); // path-traversal-sikring
            if (!/\.(png|jpe?g|webp)$/i.test(fileName)) continue;   // springer aliases.json m.m. over

            let destPath = null;
            try {
                const ext = backupPath.extname(fileName).toLowerCase();
                // Manifesten kan baere {club_name, aliases} (nyt format, bevarer navne med /)
                // eller bare en alias-streng (gammelt format). Klubnavn falder tilbage til
                // filnavnet hvis manifesten ikke har det.
                const manifestVal = aliasesByFile[fileName];
                let manClub = null, rawAlias = null;
                if (manifestVal && typeof manifestVal === 'object' && !Array.isArray(manifestVal)) {
                    manClub = manifestVal.club_name;
                    rawAlias = manifestVal.aliases;
                } else {
                    rawAlias = manifestVal;
                }
                const clubName = ((manClub !== undefined && manClub !== null && String(manClub).trim())
                    ? String(manClub)
                    : backupPath.basename(fileName, backupPath.extname(fileName)))
                    .replace(/\s+/g, ' ').trim();
                if (!clubName) { skipped++; continue; }
                const aliases = (rawAlias === undefined || rawAlias === null || rawAlias === '')
                    ? null
                    : (Array.isArray(rawAlias) ? rawAlias.join(', ') : String(rawAlias));
                const mime = ext === '.webp' ? 'image/webp' : (ext === '.png' ? 'image/png' : 'image/jpeg');

                const slug = clubName.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 50);
                const storedName = `import_${slug}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
                destPath = backupPath.join(logoDir, storedName);
                backupFs.writeFileSync(destPath, entry.getData());

                let width = null, height = null;
                try { const meta = await sharp(destPath).metadata(); width = meta.width || null; height = meta.height || null; }
                catch (e) { /* metadata valgfri */ }
                const fileSize = backupFs.statSync(destPath).size;
                const filename = `central_logos/${storedName}`;

                const existing = await masterDb.queryOne(
                    'SELECT id, file_path FROM club_logos WHERE club_name = ?', [clubName]
                );
                if (existing) {
                    await masterDb.query(
                        `UPDATE club_logos
                         SET aliases = ?, filename = ?, original_name = ?, file_path = ?,
                             file_size = ?, width = ?, height = ?, mime_type = ?
                         WHERE id = ?`,
                        [aliases, filename, fileName, destPath, fileSize, width, height, mime, existing.id]
                    );
                    if (existing.file_path && existing.file_path !== destPath) {
                        try { backupFs.unlinkSync(existing.file_path); } catch (e) { /* gammel fil evt. væk */ }
                    }
                    updated++;
                } else {
                    await masterDb.query(
                        `INSERT INTO club_logos
                         (club_name, aliases, filename, original_name, file_path, file_size,
                          width, height, mime_type, seed_key)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
                        [clubName, aliases, filename, fileName, destPath, fileSize, width, height, mime]
                    );
                    imported++;
                }
            } catch (e) {
                console.error('import-bundle: fejl ved', fileName, e.message);
                if (destPath) { try { backupFs.unlinkSync(destPath); } catch (er) { /* ignore */ } }
                errors++;
            }
        }

        res.json({ imported, updated, skipped, errors });
    } catch (error) { next(error); }
});

// PUT /api/super-admin/logos/:id — ret klubnavn/aliasser
router.put('/logos/:id', superAdminAuth, async (req, res, next) => {
    try {
        const clubName = (req.body.clubName || '').trim();
        const aliases = (req.body.aliases || '').trim();
        if (!clubName) return res.status(400).json({ error: 'Klubnavn er påkrævet' });

        const result = await masterDb.query(
            'UPDATE club_logos SET club_name = ?, aliases = ? WHERE id = ?',
            [clubName, aliases || null, req.params.id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Logo ikke fundet' });
        res.json({ success: true });
    } catch (error) { next(error); }
});

// DELETE /api/super-admin/logos/:id — slet række + fil
router.delete('/logos/:id', superAdminAuth, async (req, res, next) => {
    try {
        const logo = await masterDb.queryOne('SELECT file_path FROM club_logos WHERE id = ?', [req.params.id]);
        if (!logo) return res.status(404).json({ error: 'Logo ikke fundet' });

        await masterDb.query('DELETE FROM club_logos WHERE id = ?', [req.params.id]);
        try { fs.unlinkSync(logo.file_path); } catch (e) { console.error('Kunne ikke slette logo-fil:', e.message); }

        res.json({ success: true });
    } catch (error) { next(error); }
});

// ==================== YOUTUBE (login-klienten hos Google) ====================
// Fælles for hele serveren — klubberne forbinder hver deres kanal gennem den.
// Secret'en sendes aldrig tilbage.

async function youtubeStatus() {
    const k = youtube.klient();
    const gemt = await youtubeKlient.indlaes();
    return {
        kilde: k && k.kilde === 'env' ? 'env' : (gemt.gemt ? 'admin' : null),
        clientId: k ? k.id : '',
        ulaeselig: gemt.ulaeselig,
        opdateret: gemt.opdateret,
        tilbageAdresse: youtube.tilbageAdresse(),
        kvote: youtubeKvote.status()
    };
}

// PUT /api/super-admin/youtube/kvote — { graense }: Googles dagskvote, når der
// er givet mere end standarden på 10.000 enheder
router.put('/youtube/kvote', superAdminAuth, async (req, res, next) => {
    try {
        const graense = Number(req.body.graense);
        if (!Number.isInteger(graense) || graense < 1000 || graense > 100000000) {
            return res.status(400).json({ error: 'Kvoten skal være et helt antal enheder (mindst 1.000)' });
        }
        youtubeKvote.saetGraense(graense);
        await youtubeKvote.gem();
        res.json(await youtubeStatus());
    } catch (error) { next(error); }
});

// GET /api/super-admin/youtube
router.get('/youtube', superAdminAuth, async (req, res, next) => {
    try {
        res.json(await youtubeStatus());
    } catch (error) { next(error); }
});

// PUT /api/super-admin/youtube — { clientId, clientSecret }
router.put('/youtube', superAdminAuth, async (req, res, next) => {
    try {
        if (process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET) {
            return res.status(409).json({ error: 'YouTube er sat op i serverens .env og kan ikke ændres her' });
        }
        const id = String(req.body.clientId || '').trim();
        const secret = String(req.body.clientSecret || '').trim();
        if (!/^[A-Za-z0-9._-]{1,200}\.apps\.googleusercontent\.com$/.test(id)) {
            return res.status(400).json({ error: 'Client ID ser forkert ud — det ender på .apps.googleusercontent.com' });
        }
        if (!/^\S{10,200}$/.test(secret)) {
            return res.status(400).json({ error: 'Client secret ser forkert ud — kopiér hele værdien (den starter typisk med GOCSPX-)' });
        }
        let svar;
        try {
            svar = await youtube.tjekKlient(id, secret);
        } catch (e) {
            return res.status(502).json({ error: `Kunne ikke tjekke nøglerne hos Google: ${e.message}` });
        }
        if (svar === 'ukendt-id') {
            return res.status(400).json({ error: 'Google kan ikke finde en klient med det Client ID. Er klienten lige oprettet, så vent 5–10 minutter og prøv igen — Google er lidt om at slå nye klienter til. Ellers tjek, at hele Client ID er kopieret.' });
        }
        if (svar === 'forkert-secret') {
            return res.status(400).json({ error: 'Google kender Client ID, men Client secret passer ikke til det — kopiér secret fra samme klient (eller lav en ny med Add secret)' });
        }
        await youtubeKlient.gem(id, secret);
        res.json(await youtubeStatus());
    } catch (error) { next(error); }
});

// DELETE /api/super-admin/youtube — klubbernes forbindelser holder op med at virke
router.delete('/youtube', superAdminAuth, async (req, res, next) => {
    try {
        await youtubeKlient.fjern();
        res.json(await youtubeStatus());
    } catch (error) { next(error); }
});

// ==================== LOGIN OG MAIL (serverens nøgler) ====================
// Nøglerne til login med Google og Microsoft og opsætningen af mail (SMTP) og SMS (Brevo),
// fælles for hele serveren (config/serverNoegler.js). Hemmelige værdier sendes
// aldrig tilbage — kun om de er gemt.

function noeglerStatus() {
    return {
        ...serverNoegler.status(),
        retur: { google: eksternLogin.returAdresse('google'), microsoft: eksternLogin.returAdresse('microsoft') },
        mailVirker: mail.kanSende(),
        smsVirker: sms.kanSende(),
        fjernDeploy: fjernDeploy.status(serverNoegler.hent('DEPLOY_NOEGLE_UDLOEBER'))
    };
}

// GET /api/super-admin/noegler
router.get('/noegler', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        await serverNoegler.indlaes();
        res.json(noeglerStatus());
    } catch (error) { next(error); }
});

// PUT /api/super-admin/noegler/:gruppe — { <FELT>: værdi, ... }. Et tomt hemmeligt felt beholder det gemte.
router.put('/noegler/:gruppe', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const gruppe = req.params.gruppe;
        if (!Object.prototype.hasOwnProperty.call(serverNoegler.GRUPPER, gruppe)) return res.status(404).json({ error: 'Ukendt gruppe' });
        if (serverNoegler.iEnv(gruppe)) return res.status(409).json({ error: 'Det er sat op i serverens .env og kan ikke ændres her' });
        await serverNoegler.indlaes();
        const f = serverNoegler.forbered(gruppe, req.body || {});
        if (f.error) return res.status(400).json({ error: f.error });
        if (gruppe === 'server') {
            // Prøves hos GitHub, før den gemmes: en forkert nøgle må ikke erstatte en, der virker
            const p = await fjernDeploy.proev(f.vaerdier.DEPLOY_NOEGLE);
            if (!p.ok) return res.status(400).json({ error: p.fejl });
            f.vaerdier.DEPLOY_NOEGLE_UDLOEBER = p.udloeber;
            try { fjernDeploy.synk(f.vaerdier.DEPLOY_NOEGLE); } catch (e) {
                console.error('✗ Nøglen til deploy kunne ikke lægges klar:', e.message);
                return res.status(500).json({ error: 'Nøglen virker, men kunne ikke lægges klar til serveren. Den er ikke gemt.' });
            }
        }
        await serverNoegler.gem(gruppe, f.vaerdier);
        res.json(noeglerStatus());
    } catch (error) { next(error); }
});

// DELETE /api/super-admin/noegler/:gruppe — login med udbyderen (eller mail og SMS) holder op med at virke
router.delete('/noegler/:gruppe', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const gruppe = req.params.gruppe;
        if (!Object.prototype.hasOwnProperty.call(serverNoegler.GRUPPER, gruppe)) return res.status(404).json({ error: 'Ukendt gruppe' });
        if (serverNoegler.iEnv(gruppe)) return res.status(409).json({ error: 'Det er sat op i serverens .env og kan ikke ændres her' });
        await serverNoegler.fjern(gruppe);
        if (gruppe === 'server') fjernDeploy.synk(null);
        res.json(noeglerStatus());
    } catch (error) { next(error); }
});

// POST /api/super-admin/noegler/mail/test — { til }: sender en testmail med den gemte opsætning
router.post('/noegler/mail/test', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const til = String((req.body && req.body.til) || '').trim();
        if (til.length > 150 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(til)) return res.status(400).json({ error: 'Skriv en gyldig mailadresse' });
        const svar = await mail.proev({ til, emne: 'Testmail fra Badmintonapp',
            tekst: 'Denne mail er sendt fra super-admin for at prøve opsætningen af mail.\n\nNår du kan læse den, virker det.' });
        if (!svar.ok) return res.status(502).json({ error: `Mailen blev ikke sendt: ${svar.fejl}` });
        // Har koder deres egen afsender, prøves den også
        if (mail.egenKodeAfsender()) {
            const k = await mail.proev({ koder: true, til, emne: 'Testmail fra Badmintonapp (afsender til koder)',
                tekst: 'Denne mail er sendt fra den adresse, der bruges til koder.\n\nNår du kan læse den, virker det.' });
            if (!k.ok) return res.status(502).json({ error: `Den almindelige testmail er sendt, men ikke den fra afsenderen til koder: ${k.fejl}` });
        }
        res.json({ success: true, antal: mail.egenKodeAfsender() ? 2 : 1 });
    } catch (error) { next(error); }
});

// POST /api/super-admin/noegler/sms/test — { til }: sender én test-SMS (den koster som en rigtig)
router.post('/noegler/sms/test', klubstyringLimiter, superAdminAuth, async (req, res, next) => {
    try {
        const til = sms.danskNummer(req.body && req.body.til);
        if (!til) return res.status(400).json({ error: 'Skriv et dansk telefonnummer (8 cifre)' });
        const svar = await sms.send({ til, tag: 'test', tekst: 'Test fra Badmintonapp. Når du kan læse den her, virker SMS.' });
        if (!svar.ok) return res.status(502).json({ error: `SMS'en blev ikke sendt: ${svar.fejl}` });
        res.json({ success: true });
    } catch (error) { next(error); }
});

// ==================== SERVERENS HELBRED (Hetzner) ====================
// Kun læsning hos Hetzner. API-nøglen sendes aldrig tilbage.

// GET /api/super-admin/server-helbred?periode=1t|24t|7d|30d
router.get('/server-helbred', superAdminAuth, async (req, res, next) => {
    try {
        const [svar, tjenester] = await Promise.all([
            hetzner.helbred(String(req.query.periode || '24t')), drift.status().catch(() => null)]);
        res.json({ ...svar, drift: tjenester });
    } catch (error) { next(error); }
});

// GET/DELETE /api/super-admin/csp — hvad browserne ville have stoppet (prøvetilstand)
router.get('/csp', superAdminAuth, async (req, res, next) => {
    try { res.json(await cspRapport().liste()); } catch (error) { next(error); }
});
router.delete('/csp', superAdminAuth, async (req, res, next) => {
    try { await cspRapport().ryd(); res.json({ success: true }); } catch (error) { next(error); }
});

// PUT /api/super-admin/hetzner — { token } eller { serverId } (valg, når
// projektet har flere servere)
router.put('/hetzner', superAdminAuth, async (req, res, next) => {
    try {
        if (req.body.serverId !== undefined) {
            const id = Number(req.body.serverId);
            if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Ugyldig server' });
            await hetzner.vaelgServer(id);
            return res.json(await hetzner.helbred('24t'));
        }
        if (process.env.HETZNER_API_TOKEN) {
            return res.status(409).json({ error: 'Hetzner-nøglen er sat i serverens .env og kan ikke ændres her' });
        }
        const token = String(req.body.token || '').trim();
        if (!/^[A-Za-z0-9]{20,200}$/.test(token)) {
            return res.status(400).json({ error: 'API-nøglen ser forkert ud — kopiér hele nøglen (64 tegn, kun bogstaver og tal)' });
        }
        let t;
        try {
            t = await hetzner.tjek(token);
        } catch (e) {
            return res.status(e.status === 401 ? 400 : 502).json({ error: e.message });
        }
        if (!t.servere.length) {
            return res.status(400).json({ error: 'Nøglen virker, men projektet har ingen servere — er nøglen lavet i det projekt, prod-serveren ligger i?' });
        }
        await hetzner.gem(token, t.serverId);
        res.json(await hetzner.helbred('24t'));
    } catch (error) { next(error); }
});

// DELETE /api/super-admin/hetzner
router.delete('/hetzner', superAdminAuth, async (req, res, next) => {
    try {
        await hetzner.fjern();
        res.json(await hetzner.helbred('24t'));
    } catch (error) { next(error); }
});

module.exports = router;
