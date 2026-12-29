// Den ekstra kode til Medlemmer, Betaling, Børneattester og Brugere, når de åbnes fra
// Min side (config/etLogin.js). Siden: frontend/ekstra-kode.html.
// Alle svar gælder kun den, der er logget ind — og kun en session fra Min side.
const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { minsideLimiter } = require('../middleware/rateLimiter');
const { krypter, dekrypter } = require('../config/hemmelig');
const { log } = require('../config/klubBrugere');
const totp = require('../config/totp');
const et = require('../config/etLogin');

const FEJL_FOER_SPAERRING = 5;
const SPAERRET_MINUTTER = 15;

router.use(minsideLimiter, clubAdminAuth, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.clubAdmin.viaMinside) return res.status(400).json({ error: 'Den ekstra kode bruges kun, når du kommer fra Min side' });
    next();
});

const id = (req) => req.clubAdmin.id;
const loginAf = (req) => queryOne('SELECT id, mail, version FROM medlem_logins WHERE id = ?', [req.clubAdmin.viaMinside]);

// GET → { status: 'ny' | 'klar' | 'aaben' }
router.get('/', async (req, res, next) => {
    try {
        if (req.clubAdmin.ekstra) return res.json({ status: 'aaben' });
        const r = await queryOne('SELECT bekraeftet FROM bruger_ekstrakode WHERE bruger_id = ?', [id(req)]);
        res.json({ status: r && r.bekraeftet ? 'klar' : 'ny' });
    } catch (e) { next(e); }
});

// Ét forsøg, låst til rækken, så to samtidige forsøg ikke tæller som ét. proev(række, q)
// → fejltekst eller null. Fejl gemmes, og for mange lukker i et kvarter.
async function forsoeg(req, proev) {
    await query('INSERT IGNORE INTO bruger_ekstrakode (bruger_id) VALUES (?)', [id(req)]);
    return transaktion(async ({ query: q }) => {
        const [r] = await q('SELECT *, (spaerret_til > UTC_TIMESTAMP()) AS spaerret FROM bruger_ekstrakode WHERE bruger_id = ? FOR UPDATE', [id(req)]);
        if (!r) return { status: 409, error: 'Prøv igen' };
        if (Number(r.spaerret)) return { status: 429, error: `For mange forkerte forsøg. Prøv igen om ${SPAERRET_MINUTTER} minutter` };
        const svar = await proev(r, q);
        if (svar && svar.status) return svar;
        if (svar) {
            await q(`UPDATE bruger_ekstrakode SET spaerret_til = IF(fejl + 1 >= ?, UTC_TIMESTAMP() + INTERVAL ${SPAERRET_MINUTTER} MINUTE, NULL),
                     fejl = IF(fejl + 1 >= ?, 0, fejl + 1) WHERE bruger_id = ?`, [FEJL_FOER_SPAERRING, FEJL_FOER_SPAERRING, id(req)]);
            return { status: 400, error: svar };
        }
        await q('UPDATE bruger_ekstrakode SET fejl = 0, spaerret_til = NULL WHERE bruger_id = ?', [id(req)]);
        return null;
    });
}

// Den nye session med de låste sider åbne
async function aabnet(req, res) {
    const login = await loginAf(req);
    const a = login && await et.adgang(query, login, req.klubstyring || []);
    if (!a) return res.status(401).json({ error: 'Åbn klubbens sider fra Min side igen', sessionEnded: true });
    res.json({ success: true, token: et.token(a, login, req.clubSubdomain, true) });
}

// POST /start { adgangskode } → { hemmelig, adresse, qr }: brugerens adgangskode eller startkode
router.post('/start', async (req, res, next) => {
    try {
        const kode = req.body && req.body.adgangskode;
        if (typeof kode !== 'string' || !kode || kode.length > 200) return res.status(400).json({ error: 'Skriv startkoden' });
        const hemmelig = totp.nyHemmelighed();
        const fejl = await forsoeg(req, async (r, q) => {
            if (r.bekraeftet) return { status: 409, error: 'Kode-appen er allerede sat op' };
            const [b] = await q('SELECT password_hash FROM club_admins WHERE id = ?', [id(req)]);
            if (!b || !await bcrypt.compare(kode.trim(), b.password_hash) && !await bcrypt.compare(kode, b.password_hash)) return 'Koden er forkert';
            await q('UPDATE bruger_ekstrakode SET hemmelig = ?, sidste_trin = 0 WHERE bruger_id = ?', [krypter(hemmelig), id(req)]);
            return null;
        });
        if (fejl) return res.status(fejl.status).json({ error: fejl.error });
        const adresse = totp.adresse(hemmelig, req.klubNavn || 'BadmintonApp', req.clubAdmin.username);
        res.json({ hemmelig, adresse, qr: await require('qrcode').toString(adresse, { type: 'svg', margin: 2, width: 220 }) });
    } catch (e) { next(e); }
});

// POST / { kode } → { token }. Første gang bekræfter den også, at appen er sat op
router.post('/', async (req, res, next) => {
    try {
        let foerste = false;
        const fejl = await forsoeg(req, async (r, q) => {
            if (!r.hemmelig) return { status: 409, error: 'Sæt din kode-app op først' };
            const hemmelig = dekrypter(r.hemmelig);
            if (!hemmelig) return { status: 409, error: 'Kode-appen skal sættes op igen. Bed den, der styrer Brugere, om en ny startkode' };
            const trin = totp.tjek(hemmelig, req.body && req.body.kode, Number(r.sidste_trin));
            if (!trin) return 'Koden passer ikke. Vent på den næste i appen, og prøv igen';
            foerste = !r.bekraeftet;
            await q('UPDATE bruger_ekstrakode SET sidste_trin = ?, bekraeftet = COALESCE(bekraeftet, UTC_TIMESTAMP()) WHERE bruger_id = ?', [trin, id(req)]);
            // Startkoden er brugt: den kan ikke bruges igen, heller ikke på club-login
            if (foerste) {
                await q('UPDATE club_admins SET password_hash = ?, must_change_password = 0 WHERE id = ? AND must_change_password = 1',
                    [await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10), id(req)]);
            }
            return null;
        });
        if (fejl) return res.status(fejl.status).json({ error: fejl.error });
        if (foerste) await log(query, { af: req.clubAdmin.username, rolle: 'klub', handling: 'ekstrakode_til', bruger: req.clubAdmin.username });
        await aabnet(req, res);
    } catch (e) { next(e); }
});

module.exports = router;
