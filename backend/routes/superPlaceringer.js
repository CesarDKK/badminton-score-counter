/**
 * Super-admin: udtræk af en klubs 1., 2. og 3. pladser (individuelle turneringer
 * og holdturneringen) som Excel-ark.
 *
 * Selve hentningen hos badmintonplayer.dk og de gemte data ligger hos stats-
 * backenden (stats/backend/placeringer.js). Her er kun låsen: super-admin-login,
 * og en nøgle afledt af JWT_SECRET, som stats-backenden kræver på /api/intern/.
 * Se docs/placeringer-udtraek.md.
 */
const express = require('express');
const crypto = require('crypto');
const { superAdminAuth } = require('../middleware/superAdminAuth');

const router = express.Router();
const STATS_URL = (process.env.STATS_URL || 'http://stats-backend:3002').replace(/\/+$/, '');
const noegle = () => crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('stats-intern').digest('hex');

async function stats(sti, valg = {}) {
    try {
        return await fetch(STATS_URL + sti, {
            ...valg,
            headers: { Accept: 'application/json', 'X-Intern-Noegle': noegle(), ...(valg.body ? { 'Content-Type': 'application/json' } : {}) },
            signal: AbortSignal.timeout(valg.timeout || 30000)
        });
    } catch (e) {
        return null;
    }
}

// Svaret fra stats-backenden videre til browseren (fejl hedder "error" her, "fejl" dér)
async function videre(res, svar) {
    if (!svar) return res.status(502).json({ error: 'Statistik-tjenesten svarer ikke lige nu. Prøv igen om lidt.' });
    const data = await svar.json().catch(() => ({}));
    if (!svar.ok) return res.status(svar.status === 404 ? 404 : svar.status >= 500 ? 502 : 400).json({ error: data.fejl || 'Udtrækket kunne ikke laves.' });
    res.json(data);
}

router.use(superAdminAuth);

// Klubsøgning hos badmintonplayer.dk (samme som statistiksiden)
router.get('/klubber', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q.length < 2) return res.status(400).json({ error: 'Skriv mindst to bogstaver af klubnavnet.' });
    videre(res, await stats('/api/clubs?q=' + encodeURIComponent(q)));
});

router.post('/start', async (req, res) => {
    const b = req.body || {};
    videre(res, await stats('/api/intern/placeringer/start', {
        method: 'POST',
        body: JSON.stringify({ clubId: String(b.clubId || ''), clubName: String(b.clubName || ''), fra: String(b.fra || ''), til: String(b.til || '') })
    }));
});

router.get('/job/:id', async (req, res) => {
    if (!/^j\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Ukendt kørsel.' });
    videre(res, await stats('/api/intern/placeringer/jobs/' + req.params.id));
});

router.get('/liste', async (req, res) => videre(res, await stats('/api/intern/placeringer/liste')));

const UDTRAEK_ID = /^\d{1,7}-\d{8}-\d{8}$/;

// Udtrækket som data til statistiksiden (frontend/super-placeringer.html)
router.get('/data/:id', async (req, res) => {
    if (!UDTRAEK_ID.test(req.params.id)) return res.status(404).json({ error: 'Udtrækket findes ikke.' });
    videre(res, await stats('/api/intern/placeringer/data/' + req.params.id));
});

router.get('/fil/:id', async (req, res) => {
    if (!UDTRAEK_ID.test(req.params.id)) return res.status(404).json({ error: 'Udtrækket findes ikke.' });
    const svar = await stats('/api/intern/placeringer/fil/' + req.params.id, { timeout: 60000 });
    if (!svar || !svar.ok) return videre(res, svar);
    res.set({
        'Content-Type': svar.headers.get('content-type') || 'application/octet-stream',
        'Content-Disposition': svar.headers.get('content-disposition') || 'attachment; filename="placeringer.xlsx"',
        'Cache-Control': 'no-store'
    });
    res.send(Buffer.from(await svar.arrayBuffer()));
});

router.delete('/fil/:id', async (req, res) => {
    if (!UDTRAEK_ID.test(req.params.id)) return res.status(404).json({ error: 'Udtrækket findes ikke.' });
    videre(res, await stats('/api/intern/placeringer/fil/' + req.params.id, { method: 'DELETE' }));
});

module.exports = router;
