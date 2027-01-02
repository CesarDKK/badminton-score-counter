const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../config/database');
const { synligBane, fysiskSynligBane } = require('../config/baner');
const halvbaner = require('../config/halvbaner');
const { authMiddleware, requireWriteAuthInClubMode } = require('../middleware/auth');
const { ikkeQrSession } = require('../middleware/qrSession');
const { maaKampe } = require('../middleware/pagePermission');
const { kunEgenBane } = require('../middleware/qrSession');
const { publishGameStateChange } = require('../events/gameStateEvents');

// GET /api/courts - Get all courts (public)
router.get('/', async (req, res, next) => {
    try {
        const courts = await query(
            `SELECT id, court_number, is_active, is_doubles, game_mode, created_at, updated_at FROM courts WHERE ${fysiskSynligBane()} ORDER BY court_number`
        );

        // Convert MySQL booleans (0/1) to JavaScript booleans (true/false)
        const courtsWithBooleans = courts.map(court => ({
            ...court,
            is_active: !!court.is_active,
            is_doubles: !!court.is_doubles
        }));

        res.json(courtsWithBooleans);
    } catch (error) {
        next(error);
    }
});

// ── U9-halvbaner (config/halvbaner.js, docs/u9-halvbaner.md) ──
// GET /api/courts/u9/status — alle delte baner med halvdelenes status (admin)
router.get('/u9/status', authMiddleware, async (req, res, next) => {
    try {
        const delte = await halvbaner.delteBaner();
        const baner = [];
        for (const nr of delte) baner.push(await halvbaner.status(nr));
        res.json({ baner: baner.filter(Boolean), nulstilEfterMin: halvbaner.U9_NULSTIL_EFTER_MIN });
    } catch (error) {
        next(error);
    }
});

// PUT /api/courts/:id/u9/tablet — banens egen tablet deler banen (eller gør
// den hel) fra sin menu, så de i hallen kan gøre det uden en admin. Kun den
// faste tablet på netop denne bane (adgangslink court/N) — ikke en QR-telefon,
// et TV-link eller en anden banes tablet. En klub-admin, der har tablet-siden
// åben, må også. Lokal installation (direct-mode): samme åbne adgang som
// tablettens øvrige knapper.
router.put('/:id/u9/tablet', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const n = Number(req.params.id);
        if (!Number.isInteger(n) || n < 1 || n > 100) return res.status(400).json({ error: 'Ugyldig bane' });
        if (req.accessMode === 'club') {
            const u = req.user || {};
            const egenTablet = u.role === 'device' && u.tokenType !== 'match_session' && u.destination === `court/${n}`;
            const admin = u.role === 'club_admin' || u.role === 'super_admin';
            if (!egenTablet && !admin) return res.status(403).json({ error: 'Kun banens egen tablet (eller admin) kan dele banen' });
        }
        // Turneringstilstand: det er admin, der bestemmer, om banen er U9
        const turnering = await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'show_reset_button'");
        if (turnering && turnering.setting_value === 'false') {
            return res.status(403).json({ error: 'I turneringstilstand deler admin banen til U9' });
        }
        const { delt, naarFaerdig, fortryd } = req.body || {};
        let svar;
        if (fortryd === true) svar = await halvbaner.fortrydHel(n, req);
        else if (delt === true) svar = await halvbaner.delBane(n, req);
        else if (delt === false) svar = await halvbaner.gorHel(n, req, { naarFaerdig: naarFaerdig === true });
        else return res.status(400).json({ error: 'delt skal være true eller false' });
        if (svar.fejl) return res.status(svar.http).json({ error: svar.fejl, code: svar.code, status: svar.status });
        console.log(`[u9] bane ${n} ${fortryd === true ? 'fortryd hel' : delt === true ? 'delt' : naarFaerdig ? 'hel, når færdig' : 'gjort hel'} fra tabletten`);
        res.json({ success: true, status: svar.status });
    } catch (error) {
        next(error);
    }
});

// PUT /api/courts/:id/u9 — { delt: true } deler banen i A/B; { delt: false } gør den hel.
// { delt: false, naarFaerdig: true } gør den hel, når begge halvdele er ledige;
// { fortryd: true } fortryder det. Kun admin.
router.put('/:id/u9', authMiddleware, ikkeQrSession, async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const { delt, naarFaerdig, fortryd } = req.body || {};
        let svar;
        if (fortryd === true) svar = await halvbaner.fortrydHel(req.params.id, req);
        else if (delt === true) svar = await halvbaner.delBane(req.params.id, req);
        else if (delt === false) svar = await halvbaner.gorHel(req.params.id, req, { naarFaerdig: naarFaerdig === true });
        else return res.status(400).json({ error: 'delt skal være true eller false' });
        if (svar.fejl) return res.status(svar.http).json({ error: svar.fejl, code: svar.code, status: svar.status });
        res.json({ success: true, status: svar.status });
    } catch (error) {
        next(error);
    }
});

// GET /api/courts/:id - Get specific court (public)
router.get('/:id', async (req, res, next) => {
    try {
        const { id } = req.params;

        const court = await queryOne(
            `SELECT id, court_number, is_active, is_doubles, game_mode, created_at, updated_at FROM courts WHERE court_number = ? AND ${synligBane()}`,
            [id]
        );

        if (!court) {
            return res.status(404).json({ error: 'Bane ikke fundet' });
        }

        // Convert MySQL booleans (0/1) to JavaScript booleans (true/false)
        res.json({
            ...court,
            is_active: !!court.is_active,
            is_doubles: !!court.is_doubles
        });
    } catch (error) {
        next(error);
    }
});

// PUT /api/courts/:id - Update court settings
// Kræver et gyldigt adgangslink i club-mode; åben i direct-mode (se middleware)
router.put('/:id', requireWriteAuthInClubMode, kunEgenBane('id'), async (req, res, next) => {
    try {
        if (!maaKampe(req.user)) return res.status(403).json({ error: 'Din adgang omfatter ikke baner og kampe' });
        const { id } = req.params;
        const { isActive, isDoubles, gameMode } = req.body;

        // Validate inputs
        if (typeof isActive !== 'boolean' && isActive !== undefined) {
            return res.status(400).json({ error: 'isActive skal være boolean' });
        }

        if (typeof isDoubles !== 'boolean' && isDoubles !== undefined) {
            return res.status(400).json({ error: 'isDoubles skal være boolean' });
        }

        if (gameMode && !['15', '21'].includes(gameMode)) {
            return res.status(400).json({ error: 'gameMode skal være "15" eller "21"' });
        }

        // Build update query dynamically
        const updates = [];
        const values = [];

        if (isActive !== undefined) {
            updates.push('is_active = ?');
            values.push(isActive);
        }

        if (isDoubles !== undefined) {
            updates.push('is_doubles = ?');
            values.push(isDoubles);
        }

        if (gameMode !== undefined) {
            updates.push('game_mode = ?');
            values.push(gameMode);
        }

        if (updates.length === 0) {
            return res.status(400).json({ error: 'Ingen opdateringer angivet' });
        }

        values.push(id);

        // En skjult bane over "Antal baner" (eller en halvbane B, der ikke er
        // delt) = ikke fundet. Slås op først: synligBane kan ikke stå i en
        // UPDATE courts (den læser selv courts)
        const synlig = await queryOne(`SELECT id FROM courts WHERE court_number = ? AND ${synligBane()}`, [id]);
        if (!synlig) {
            return res.status(404).json({ error: 'Bane ikke fundet' });
        }
        values[values.length - 1] = synlig.id;
        // U9-halvbane: Double kan ikke slås TIL på en delt bane (medmindre det er
        // bekræftet). En double, der allerede står på banen, må gerne gemmes igen.
        if (isDoubles === true) {
            const nu = await queryOne('SELECT is_doubles FROM courts WHERE id = ?', [synlig.id]);
            if (!(nu && nu.is_doubles)) {
                const afvist = await halvbaner.doubleHalvbaneAfvist(Number(id), true, req.body.tilladDoubleHalvbane);
                if (afvist) return res.status(409).json(afvist);
            }
        }
        await query(`UPDATE courts SET ${updates.join(', ')} WHERE id = ?`, values);

        // Bane-indstillinger (aktiv/double/spilform) paavirker TV-visningen —
        // poke lyttere saa aendringen slaar igennem uden at vente paa naeste poll
        publishGameStateChange(req, id, 'update');

        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
