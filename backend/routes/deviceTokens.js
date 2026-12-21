const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { query, queryOne } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { requireWriteAuthInClubMode } = require('../middleware/auth');
const { adgangslinkSession } = require('../middleware/adgangslinkSession');
const { matchSessionFrisk } = require('./matchSessionTokens');

// Klub-admin med adgang til siden "Tablets og TV" (side-rettigheden devicetokens)
const adgangslinkAdmin = [clubAdminAuth, requirePage('devicetokens')];

// Med linkets token henter TV-PC'en livestream-nøglen og netværkskameraets kode
// (POST /api/livestream/pc). En bruger uden siden Livestream må derfor ikke få
// adressen på et link med et kamera — ellers gav "Tablets og TV" adgang til begge.
// Links uden kamera kan de stadig kopiere, men et link, de har set, får ikke et
// kamera af sig selv (kamera_spaerret): så vælger en bruger med Livestream banen.
const udenLivestream = (req) => !!req.user && Array.isArray(req.user.permissions) && !req.user.permissions.includes('livestream');
const HAR_KAMERA = '(camera_court IS NOT NULL OR camera_net_host IS NOT NULL)';
const LINK_FELTER = `id, token, name, destination, locked, show_qr_on_tv, is_active, created_at, last_used_at, ${HAR_KAMERA} AS har_kamera`;

async function tilBruger(req, links) {
    if (!udenLivestream(req)) return links.map(({ har_kamera, ...l }) => l);
    const set = links.filter(l => !l.har_kamera).map(l => l.id);
    if (set.length) {
        await query(`UPDATE device_tokens SET kamera_spaerret = 1 WHERE kamera_spaerret = 0 AND id IN (${set.map(() => '?').join(',')})`, set);
    }
    return links.map(({ har_kamera, ...l }) => (har_kamera ? { ...l, token: null, adresseSkjult: true } : l));
}

// Gyldige destinations — frontend sider en device token kan pege på.
// 'tv' og 'tv-v3' er legacy uden bane-nummer; 'tv/N' og 'court/N' bruges af
// det nuværende admin-UI og understøtter baner 1–20.
const VALID_DESTINATIONS = (() => {
    const list = ['oversigt', 'tv', 'tv-v3'];
    for (let i = 1; i <= 20; i++) {
        list.push(`tv/${i}`);
        list.push(`court/${i}`);
    }
    return list;
})();

// GET /t/:token — valider device token og returner JWT
// (dette endpoint bruges af frontend når tabletten åbner sit bogmærke-link)
router.get('/validate/:token', async (req, res, next) => {
    try {
        // En udløbet QR-session (nr. 16) giver ikke en ny session
        const deviceToken = await queryOne(
            `SELECT id, name, destination, locked, token_type FROM device_tokens
              WHERE token = ? AND is_active = 1 AND (token_type <> 'match_session' OR ${matchSessionFrisk()})`,
            [req.params.token]
        );

        if (!deviceToken) {
            return res.status(401).json({ error: 'Ugyldigt eller deaktiveret adgangslink' });
        }

        // Opdater last_used_at
        await query(
            'UPDATE device_tokens SET last_used_at = NOW() WHERE id = ?',
            [deviceToken.id]
        );

        // Udsted et kortlivet JWT til denne session. tokenType SKAL med — uden den
        // er en QR-session (match_session) ikke bundet til sin egen bane og
        // almindelig tælling (middleware/qrSession.js), og QR-koden på TV'et
        // ville give fuld tælleradgang til hele klubben.
        const sessionToken = jwt.sign(
            {
                role: 'device',
                tokenId: deviceToken.id,
                destination: deviceToken.destination,
                locked: deviceToken.locked,
                tokenType: deviceToken.token_type || 'permanent',
                clubSubdomain: req.clubSubdomain
            },
            process.env.JWT_SECRET,
            { expiresIn: '12h' }
        );

        res.json({
            success: true,
            token: sessionToken,
            destination: deviceToken.destination,
            locked: deviceToken.locked
        });
    } catch (error) {
        next(error);
    }
});

// --- Enhedens eget adgangslink (TV, tablet, oversigt) ---
//
// Enheden har sin session i op til 180 dage, med bane og låsning bagt ind. Når
// admin redigerer linket, spørger enheden her (js/adgangslink-vagt.js, hvert
// minut), og er linket ændret, henter den en ny session og skifter side.
// Tilbagekaldte links afvises allerede af requireWriteAuthInClubMode (401).

// Det faste adgangslink bag enhedens session, eller null (admin-login, QR-tæller,
// lokal installation uden adgangslinks)
async function enhedensLink(req) {
    const u = req.user;
    if (!u || u.role !== 'device' || u.tokenType === 'match_session' || !u.tokenId) return null;
    return queryOne(
        'SELECT id, destination, locked, token_type, show_qr_on_tv FROM device_tokens WHERE id = ? AND is_active = 1',
        [u.tokenId]
    );
}

// GET /api/device-tokens/mit — hvad peger enhedens link på nu? ({} = intet link)
router.get('/mit', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        const link = await enhedensLink(req);
        if (!link) return res.json({});
        res.json({ destination: link.destination, locked: !!link.locked, showQrOnTv: !!link.show_qr_on_tv });
    } catch (error) {
        next(error);
    }
});

// POST /api/device-tokens/mit/skift — ny session og adresse efter en ændring
router.post('/mit/skift', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        const link = await enhedensLink(req);
        if (!link) return res.status(404).json({ error: 'Intet adgangslink' });
        res.json({ url: adgangslinkSession(link, req.clubSubdomain).url });
    } catch (error) {
        next(error);
    }
});

// --- Klub admin endpoints (kræver club admin JWT) ---

// GET /api/device-tokens — list klubbens adgangslinks. QR-sessionerne (token_type
// 'match_session') vises ikke: de oprettes automatisk af TV'et, skifter efter hver
// kamp og er ikke noget, admin skal kopiere eller tilbagekalde.
router.get('/', adgangslinkAdmin, async (req, res, next) => {
    try {
        const tokens = await query(
            `SELECT ${LINK_FELTER}
             FROM device_tokens
             WHERE COALESCE(token_type, 'permanent') <> 'match_session'
             ORDER BY created_at DESC`
        );
        res.json(await tilBruger(req, tokens));
    } catch (error) {
        next(error);
    }
});

// POST /api/device-tokens — opret nyt device token
router.post('/', adgangslinkAdmin, async (req, res, next) => {
    try {
        const { name, destination, locked, showQrOnTv } = req.body;

        if (!name || !destination) {
            return res.status(400).json({ error: 'Navn og destination er påkrævet' });
        }

        if (!VALID_DESTINATIONS.includes(destination)) {
            return res.status(400).json({
                error: 'Ugyldig destination',
                validDestinations: VALID_DESTINATIONS
            });
        }

        const token = crypto.randomBytes(32).toString('hex');
        // Default TRUE — matcher DB default så eksisterende flow bevares
        const qrFlag = showQrOnTv === undefined ? 1 : (showQrOnTv ? 1 : 0);

        const result = await query(
            'INSERT INTO device_tokens (token, name, destination, locked, show_qr_on_tv) VALUES (?, ?, ?, ?, ?)',
            [token, name, destination, locked ? 1 : 0, qrFlag]
        );

        const created = await queryOne(
            `SELECT ${LINK_FELTER} FROM device_tokens WHERE id = ?`,
            [result.insertId]
        );

        res.status(201).json((await tilBruger(req, [created]))[0]);
    } catch (error) {
        next(error);
    }
});

// PUT /api/device-tokens/:id — opdater navn, destination, locked eller show_qr_on_tv
router.put('/:id', adgangslinkAdmin, async (req, res, next) => {
    try {
        const { name, destination, locked, showQrOnTv } = req.body;

        const existing = await queryOne('SELECT id FROM device_tokens WHERE id = ?', [req.params.id]);
        if (!existing) {
            return res.status(404).json({ error: 'Token ikke fundet' });
        }

        if (destination && !VALID_DESTINATIONS.includes(destination)) {
            return res.status(400).json({ error: 'Ugyldig destination' });
        }

        await query(
            `UPDATE device_tokens
             SET name = COALESCE(?, name),
                 destination = COALESCE(?, destination),
                 locked = COALESCE(?, locked),
                 show_qr_on_tv = COALESCE(?, show_qr_on_tv)
             WHERE id = ?`,
            [
                name || null,
                destination || null,
                locked !== undefined ? (locked ? 1 : 0) : null,
                showQrOnTv !== undefined ? (showQrOnTv ? 1 : 0) : null,
                req.params.id
            ]
        );

        const updated = await queryOne(
            `SELECT ${LINK_FELTER} FROM device_tokens WHERE id = ?`,
            [req.params.id]
        );

        res.json((await tilBruger(req, [updated]))[0]);
    } catch (error) {
        next(error);
    }
});

// DELETE /api/device-tokens/:id — deaktiver token (soft delete)
router.delete('/:id', adgangslinkAdmin, async (req, res, next) => {
    try {
        const existing = await queryOne('SELECT id FROM device_tokens WHERE id = ?', [req.params.id]);
        if (!existing) {
            return res.status(404).json({ error: 'Token ikke fundet' });
        }

        await query('UPDATE device_tokens SET is_active = 0 WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/device-tokens/:id/genaktiver — et tilbagekaldt link tages i brug igen (nr. 44).
//
// Sikkert, fordi intet gammelt får liv igen: linket får en ny adresse (ny
// token-værdi — den gamle, der måske er delt eller skrevet ned, virker ikke
// mere), og sessionerne, enhederne havde før tilbagekaldelsen, afvises stadig
// (sessioner_fra, se middleware/auth.js). Navn, bane, låsning, QR og kameraet
// bevares. Enhederne skal have den nye adresse (eller kiosk.conf) igen.
router.put('/:id/genaktiver', adgangslinkAdmin, async (req, res, next) => {
    try {
        const existing = await queryOne(
            'SELECT id, is_active, token_type FROM device_tokens WHERE id = ?', [req.params.id]);
        if (!existing || existing.token_type === 'match_session') {
            return res.status(404).json({ error: 'Token ikke fundet' });
        }
        if (existing.is_active) {
            return res.status(400).json({ error: 'Linket er ikke tilbagekaldt' });
        }
        const token = crypto.randomBytes(32).toString('hex');
        await query(
            'UPDATE device_tokens SET token = ?, is_active = 1, sessioner_fra = UTC_TIMESTAMP(), last_used_at = NULL WHERE id = ?',
            [token, req.params.id]
        );
        const updated = await queryOne(
            `SELECT ${LINK_FELTER} FROM device_tokens WHERE id = ?`,
            [req.params.id]
        );
        res.json((await tilBruger(req, [updated]))[0]);
    } catch (error) {
        next(error);
    }
});

// DELETE /api/device-tokens/:id/permanent — slet token permanent (kun tilbagekaldte)
router.delete('/:id/permanent', adgangslinkAdmin, async (req, res, next) => {
    try {
        const existing = await queryOne(
            'SELECT id, is_active FROM device_tokens WHERE id = ?',
            [req.params.id]
        );
        if (!existing) {
            return res.status(404).json({ error: 'Token ikke fundet' });
        }
        if (existing.is_active) {
            return res.status(400).json({ error: 'Tilbagekald linket først inden det slettes permanent' });
        }
        await query('DELETE FROM device_tokens WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
