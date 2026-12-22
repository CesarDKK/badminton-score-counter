const express = require('express');
const fs = require('fs');
const router = express.Router();
const { requireWriteAuthInClubMode, authMiddleware } = require('../middleware/auth');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { klientIp } = require('../middleware/rateLimiter');
const { registrer, liste, fjern } = require('../screens/skaermStatus');
const haendelseslog = require('../screens/haendelseslog');
const pcRapport = require('../screens/pcRapport');
const pcOpdatering = require('../screens/pcOpdatering');
const pcFejllog = require('../screens/pcFejllog');
const batteri = require('../taeller/batteri');
const skaermSpejl = require('../screens/skaermSpejl');
const tvForaeldet = require('../screens/tvForaeldet');
const { bevarKlub } = require('../config/tenantPools');

const tenantKey = (req) => req.clubDbName || 'direct';
const kl = (ms) => new Date(ms).toLocaleTimeString('da-DK', { timeZone: 'Europe/Copenhagen' });

// Gemmes skærmens hændelser i 30 dage? Hændelsesloggen ligger i master-databasen,
// som alle klubber deler. Demoen (direct-mode på en server med klubber, dvs.
// APP_DOMAIN er sat) er åben for alle uden login, så dens hændelser gemmes ikke —
// ellers kunne hvem som helst fylde den fælles tabel. Demoens skærme vises
// stadig "lige nu" under Adgangslinks. En lokal installation uden klubber
// (ingen APP_DOMAIN) gemmer som før.
const gemmerHaendelser = (req) => req.accessMode === 'club' || !process.env.APP_DOMAIN;

// POST /api/screens/heartbeat — TV'ets livstegn (hvert 20. sekund).
// Samme adgang som TV'ets øvrige kald: adgangslinkets token i club-mode, åbent
// i direct-mode. tokenId kommer fra tokenet, så skærmen kan vises under sit link.
router.post('/heartbeat', requireWriteAuthInClubMode, async (req, res) => {
    // Kun skærme sender livstegn — ikke en telefon, der tæller via QR-koden
    // (den kunne ellers fylde klubbens skærmliste og hændelseslog)
    if (req.user && req.user.role === 'device' && req.user.tokenType === 'match_session') {
        return res.status(403).json({ error: 'QR-tælleren sender ikke livstegn' });
    }
    const tokenId = req.user && req.user.role === 'device' ? req.user.tokenId : null;
    const r = registrer(tenantKey(req), req.body || {}, { tokenId, ip: klientIp(req) });
    if (!r) return res.status(400).json({ error: 'Ugyldigt livstegn' });

    // Til backend-loggen, så hændelserne kan findes bagefter (docker logs)
    const hvem = `${tenantKey(req)} bane ${r.skaerm.bane || '?'} "${r.skaerm.navn || r.skaerm.klientId}" (${r.skaerm.ip})`;
    if (r.ny) console.log(`[skærm] ${hvem}: tændt / første livstegn`);
    if (r.tilbageEfterSek) console.log(`[skærm] ${hvem}: tilbage efter ${r.tilbageEfterSek} s uden livstegn`);
    for (const h of r.nye) {
        const hvad = {
            frys: 'browseren stod stille',
            net: 'ingen forbindelse til serveren',
            genstart: 'startet forfra efter et hul uden livstegn',
            vaek: 'ingen livstegn, kom tilbage af sig selv'
        }[h.type];
        console.log(`[skærm] ${hvem}: ${hvad} i ${h.sek} s fra kl. ${kl(h.fra)}`);
    }
    // Gemmes i 30 dage til admin (venter ikke — livstegnet svares med det samme).
    // Loftet pr. skærm og pr. klub ligger i haendelseslog.gem.
    if (gemmerHaendelser(req)) haendelseslog.gem(tenantKey(req), r.skaerm, r.nye);
    // Spejlvendt (admin, pr. skærm) — skærmen skifter selv, når det ændres
    let spejlvendt = false;
    try { spejlvendt = await skaermSpejl.erSpejlvendt(tokenId, r.skaerm.navn, r.skaerm.klientId); }
    catch (e) { console.error('[skærm] spejlvendt kunne ikke læses:', e.message); }
    res.json({ ok: true, spejlvendt });
});

// GET /api/screens/mit-spejl?navn=&klientId= — skal netop denne skærm vises
// spejlvendt? TV'et spørger ved opstart, før det tegner den delte U9-visning.
router.get('/mit-spejl', requireWriteAuthInClubMode, async (req, res, next) => {
    try {
        const tokenId = req.user && req.user.role === 'device' && req.user.tokenType !== 'match_session' ? req.user.tokenId : null;
        const navn = String(req.query.navn || '');   // renses i skaermSpejl.noegle
        const klientId = /^[a-z0-9-]{6,40}$/i.test(String(req.query.klientId || '')) ? String(req.query.klientId) : '';
        res.json({ spejlvendt: await skaermSpejl.erSpejlvendt(tokenId, navn, klientId) });
    } catch (error) {
        next(error);
    }
});

// GET /api/screens — klubbens skærme til admin (Adgangslinks). I club-mode samme
// adgang som adgangslinkene selv; i direct-mode det lokale admin-login.
const skaermAdmin = (req, res, next) => {
    if (req.accessMode !== 'club') return authMiddleware(req, res, next);
    clubAdminAuth(req, res, (err) => {
        if (err) return next(err);
        requirePage('devicetokens')(req, res, next);
    });
};

router.get('/', skaermAdmin, async (req, res, next) => {
    const tenant = tenantKey(req);
    let spejl;
    try { spejl = await skaermSpejl.alle(); } catch (e) { return next(e); }
    res.json(liste(tenant).map(s => ({
        ...s,
        spejlvendt: !!s.tokenId && spejl.has(`${s.tokenId}|${skaermSpejl.noegle(s.navn, s.klientId)}`),
        opdatering: pcOpdatering.forSkaerm(tenant, s.tokenId, s.navn),
        fejllog: pcFejllog.forSkaerm(tenant, s.tokenId, s.navn)
    })));
});

// GET /api/screens/foraeldede — skærme, der ikke har opdateret sig selv i over en
// uge (Nyheder: "Kræver handling"). Samme adgang som skærmlisten.
router.get('/foraeldede', skaermAdmin, async (req, res) => {
    const udg = await tvForaeldet.udgivelser();
    res.json(tvForaeldet.foraeldede(liste(tenantKey(req)), udg));
});

// GET /api/screens/batterier — klubbens tablets' batteri (taeller/batteri.js).
// Til baneoversigten og Adgangslinks, så enhver af klubbens admins må se det
// (baneoversigten kræver ingen side-rettighed). Kun faste bane-adgangslinks —
// private telefoner (QR-koden) er der aldrig.
router.get('/batterier', authMiddleware, (req, res) => {
    res.json(batteri.liste(tenantKey(req)).map(e => ({
        tokenId: e.tokenId, kort: e.kort, bane: e.bane, enhed: e.enhed,
        procent: e.procent, lader: e.lader, sekunderSiden: e.sekunderSiden
    })));
});

// POST /api/screens/:klientId/opdater — admin beder TV-PC'en om at installere
// nyeste version nu (i stedet for et døgn efter udgivelsen). DELETE fortryder,
// så længe PC'en ikke er gået i gang.
router.post('/:klientId/opdater', skaermAdmin, (req, res) => {
    const tenant = tenantKey(req);
    const s = liste(tenant).find(x => x.klientId === req.params.klientId);
    if (!s) return res.status(404).json({ error: 'Skærmen findes ikke (længere)' });
    if (pcOpdatering.bestil(tenant, s.tokenId, s.navn) !== 'ok') {
        return res.status(409).json({ error: 'PC\'en har ikke spurgt efter opdateringer de seneste minutter — den er slukket, uden net eller har en ældre version, der ikke kan dette.' });
    }
    console.log(`[skærm] ${tenant} "${s.navn}": admin bad om nyeste version nu (kører ${s.kioskVersion || '?'})`);
    res.json({ success: true, opdatering: pcOpdatering.forSkaerm(tenant, s.tokenId, s.navn) });
});

router.delete('/:klientId/opdater', skaermAdmin, (req, res) => {
    const tenant = tenantKey(req);
    const s = liste(tenant).find(x => x.klientId === req.params.klientId);
    if (!s || !pcOpdatering.fortryd(tenant, s.tokenId, s.navn)) {
        return res.status(409).json({ error: 'PC\'en er allerede gået i gang — det kan ikke fortrydes' });
    }
    res.json({ success: true });
});

// PUT /api/screens/:klientId/spejl — { spejlvendt } for netop denne skærm.
// Kun skærme på et adgangslink (club-mode); skærmen skifter ved næste livstegn.
router.put('/:klientId/spejl', skaermAdmin, async (req, res, next) => {
    try {
        const s = liste(tenantKey(req)).find(x => x.klientId === req.params.klientId);
        if (!s) return res.status(404).json({ error: 'Skærmen findes ikke (længere)' });
        if (!s.tokenId) return res.status(400).json({ error: 'Skærmen bruger ikke et adgangslink' });
        if (typeof req.body?.spejlvendt !== 'boolean') return res.status(400).json({ error: 'spejlvendt skal være true eller false' });
        await skaermSpejl.saet(s.tokenId, s.navn, s.klientId, req.body.spejlvendt);
        console.log(`[skærm] ${tenantKey(req)} "${s.navn || s.klientId}": spejlvendt ${req.body.spejlvendt ? 'til' : 'fra'}`);
        res.json({ success: true, spejlvendt: req.body.spejlvendt });
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/:klientId/fejllog — admin beder TV-PC'en sende sin fejllog
// (kiosk: fejllog). PC'en spørger hvert 2. minut og sender den som zip.
router.post('/:klientId/fejllog', skaermAdmin, (req, res) => {
    const tenant = tenantKey(req);
    const s = liste(tenant).find(x => x.klientId === req.params.klientId);
    if (!s) return res.status(404).json({ error: 'Skærmen findes ikke (længere)' });
    if (pcFejllog.bestil(tenant, s.tokenId, s.navn) !== 'ok') {
        return res.status(409).json({ error: 'PC\'en har ikke spurgt efter fejlloggen de seneste minutter — den er slukket, uden net eller har en ældre version, der ikke kan dette.' });
    }
    console.log(`[skærm] ${tenant} "${s.navn}": admin bad om fejlloggen`);
    res.json({ success: true, fejllog: pcFejllog.forSkaerm(tenant, s.tokenId, s.navn) });
});

// GET /api/screens/:klientId/fejllog — hent PC'ens seneste fejllog (zip)
router.get('/:klientId/fejllog', skaermAdmin, (req, res) => {
    const tenant = tenantKey(req);
    const s = liste(tenant).find(x => x.klientId === req.params.klientId);
    const fil = s && pcFejllog.hentFil(tenant, s.tokenId, s.navn);
    if (!fil) return res.status(404).json({ error: 'Der er ingen fejllog fra denne PC' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${pcFejllog.downloadNavn(s.navn, fil.meta.tid)}"`);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(fil.sti).on('error', () => res.destroy()).pipe(res);
});

// GET /api/screens/haendelser?dage=30 — klubbens hændelseslog (højst 30 dage)
router.get('/haendelser', skaermAdmin, async (req, res, next) => {
    try {
        res.json(await haendelseslog.forKlub(tenantKey(req), req.query.dage));
    } catch (error) {
        next(error);
    }
});

// GET /api/screens/haendelser/:id/log — loguddraget fra en TV-PC's rapport
router.get('/haendelser/:id/log', skaermAdmin, async (req, res, next) => {
    try {
        const log = await haendelseslog.hentLog(Number(req.params.id) || 0, tenantKey(req));
        if (log == null) return res.status(404).json({ error: 'Ingen log til denne hændelse' });
        res.json({ log });
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/pc-rapport — TV-PC'ens egen rapport (kiosk: rapport): hvordan
// forrige kørsel sluttede, og browser-vagtens genstarter. Ingen login: PC'en
// sender sit adgangslinks token i X-Adgangslink (fra TV_URL i kiosk.conf), og
// linket skal være aktivt i klubben.
// TV-PC'ens adgangslink fra X-Adgangslink (aktivt i klubben). Sender selv
// fejlsvaret og returnerer null, hvis det mangler eller er ugyldigt.
async function pcLink(req, res) {
    if (req.accessMode !== 'club' && req.accessMode !== 'direct') {
        res.status(404).json({ error: 'Endpoint ikke fundet' });
        return null;
    }
    const token = req.get('X-Adgangslink');
    if (!pcRapport.gyldigtToken(token)) {
        res.status(401).json({ error: 'Mangler adgangslink' });
        return null;
    }
    const { queryOne } = require('../config/database');
    // Ikke QR-kodens link (match_session, nr. 21d): dets token står i QR-koden, så
    // enhver, der har scannet den, kunne ellers melde sig som PC og skrive skærm-hændelser
    const deviceToken = await queryOne(
        `SELECT id, destination FROM device_tokens WHERE token = ? AND is_active = 1
            AND COALESCE(token_type, 'permanent') <> 'match_session'`, [token]);
    if (!deviceToken) res.status(403).json({ error: 'Ugyldigt eller tilbagekaldt adgangslink' });
    return deviceToken || null;
}

router.post('/pc-rapport', async (req, res, next) => {
    try {
        const deviceToken = await pcLink(req, res);
        if (!deviceToken) return;

        const rapport = pcRapport.rensRapport(req.body);
        if (!rapport) return res.status(400).json({ error: 'Ugyldig rapport' });
        if (!pcRapport.indenforLoft(`${tenantKey(req)}:${deviceToken.id}`, rapport.haendelser.length)) {
            return res.status(429).json({ error: 'For mange hændelser — prøv igen senere' });
        }

        const skaerm = pcRapport.skaermFor(rapport.navn, deviceToken);
        for (const h of rapport.haendelser) {
            console.log(`[skærm] ${tenantKey(req)} "${skaerm.navn}" (${klientIp(req)}, Badminton TV ${rapport.kioskVersion || '?'}): ${h.type} — ${h.tekst || ''}`);
        }
        if (gemmerHaendelser(req)) await haendelseslog.gem(tenantKey(req), skaerm, rapport.haendelser);
        res.json({ ok: true, modtaget: rapport.haendelser.length });
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/pc-opdatering — TV-PC'en spørger hvert 2. minut, om admin har
// bedt den installere nyeste version nu (kiosk: opdatering spoerg), og melder,
// hvordan det gik. Samme adgang som pc-rapport (X-Adgangslink).
router.post('/pc-opdatering', async (req, res, next) => {
    try {
        const deviceToken = await pcLink(req, res);
        if (!deviceToken) return;
        const m = pcOpdatering.rensMelding(req.body);
        if (!m) return res.status(400).json({ error: 'Ugyldig forespørgsel' });
        if (m.status) {
            console.log(`[skærm] ${tenantKey(req)} "${m.navn}" (Badminton TV ${m.kioskVersion || '?'}): opdatering ${m.status}${m.tekst ? ' — ' + m.tekst : ''}`);
        }
        res.json(pcOpdatering.spoerg(tenantKey(req), deviceToken.id, m));
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/pc-spilles — TV-PC'en spørger ved den automatiske slukning,
// om der spilles i hallen, så TV'et ikke slukker midt i en kamp (kiosk: sluk).
// Kun kampe, der er rørt inden for 20 minutter: en glemt kamp på en bane må ikke
// holde skærmene tændt. Samme adgang som pc-rapport (X-Adgangslink).
router.post('/pc-spilles', async (req, res, next) => {
    try {
        const deviceToken = await pcLink(req, res);
        if (!deviceToken) return;
        const { queryOne } = require('../config/database');
        const igang = await queryOne(
            `SELECT id FROM game_states
              WHERE match_start_time IS NOT NULL AND COALESCE(match_completed, 0) = 0
                AND updated_at >= NOW() - INTERVAL 20 MINUTE LIMIT 1`);
        res.json({ spilles: !!igang });
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/pc-fejllog/spoerg — TV-PC'en spørger hvert 2. minut, om admin
// har bedt om fejlloggen (kiosk: fejllog spoerg), og melder evt. status
// ('samler', 'fejl'). Samme adgang som pc-rapport (X-Adgangslink).
router.post('/pc-fejllog/spoerg', async (req, res, next) => {
    try {
        const deviceToken = await pcLink(req, res);
        if (!deviceToken) return;
        const m = pcFejllog.rensMelding(req.body);
        if (!m) return res.status(400).json({ error: 'Ugyldig forespørgsel' });
        if (m.status) console.log(`[skærm] ${tenantKey(req)} "${m.navn}": fejllog ${m.status}${m.tekst ? ' — ' + m.tekst : ''}`);
        res.json(pcFejllog.spoerg(tenantKey(req), deviceToken.id, m));
    } catch (error) {
        next(error);
    }
});

// POST /api/screens/pc-fejllog?navn=… — PC'ens fejllog som zip (højst 10 MB).
// Adgangslinket tjekkes, FØR kroppen læses, og loggen tages kun imod, når
// admin har bedt om den. bevarKlub: kroppen læses fra request-streamen, hvis
// hændelser kører uden for klubbens kontekst (se config/tenantPools.js).
async function fejllogAdgang(req, res, next) {
    try {
        const deviceToken = await pcLink(req, res);
        if (!deviceToken) return;
        const navn = String(req.query.navn || '');
        if (!pcFejllog.venterPaaLog(tenantKey(req), deviceToken.id, navn)) {
            return res.status(409).json({ error: 'Admin har ikke bedt om fejlloggen' });
        }
        req.pcLink = deviceToken;
        next();
    } catch (error) {
        next(error);
    }
}
const laesZip = bevarKlub(express.raw({ type: 'application/zip', limit: pcFejllog.MAX_BYTES }));

router.post('/pc-fejllog', fejllogAdgang, laesZip, (req, res) => {
    const tenant = tenantKey(req);
    const navn = String(req.query.navn);
    try {
        const meta = pcFejllog.gem(tenant, req.pcLink.id, navn, req.body,
            { opstarter: req.query.opstarter, kioskVersion: req.query.kioskVersion });
        console.log(`[skærm] ${tenant} "${navn}" (${klientIp(req)}): fejllog modtaget (${Math.round(meta.stoerrelse / 1024)} KB)`);
        res.json({ ok: true });
    } catch (error) {
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Loggen kunne ikke gemmes' });
        if (!error.status) console.error('[skærm] fejllog kunne ikke gemmes:', error.message);
    }
});

// DELETE /api/screens/:klientId — fjern en skærm, der ikke er i brug mere
router.delete('/:klientId', skaermAdmin, async (req, res) => {
    const s = liste(tenantKey(req)).find(x => x.klientId === req.params.klientId);
    if (!fjern(tenantKey(req), req.params.klientId)) {
        return res.status(404).json({ error: 'Skærmen findes ikke (længere)' });
    }
    // En fjernet skærm er heller ikke spejlvendt, hvis den kommer igen
    if (s && s.tokenId) {
        try { await skaermSpejl.saet(s.tokenId, s.navn, s.klientId, false); }
        catch (e) { console.error('[skærm] spejlvendt kunne ikke ryddes:', e.message); }
    }
    res.json({ success: true });
});

module.exports = router;
