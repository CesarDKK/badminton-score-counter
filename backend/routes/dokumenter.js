// Dokumenter: fælles filer for bestyrelse, udvalg og trænere (klubstyring). Hvem der må hvad, og hvor
// filerne ligger, står i config/dokumenter.js.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const multer = require('multer');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage, maaSide } = require('../middleware/pagePermission');
const { dokumentLimiter, dokumentMailLimiter } = require('../middleware/rateLimiter');
const { tolkRettigheder } = require('../middleware/klubAdminSession');
const { kraevDel } = require('../config/klubstyring');
const { bevarKlub } = require('../config/tenantPools');
const { klubMappe } = require('../config/sponsorFiler');
const mail = require('../config/mail');
const kb = require('../config/klubBrugere');
const d = require('../config/dokumenter');
const { zip } = require('../config/zip');
const { pdfAf } = require('../config/officeVisning');
const video = require('../config/video');
const videoAdgang = require('../config/videoAdgang');

router.use(dokumentLimiter, (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const svar = (fn) => async (req, res, next) => {
    try { await fn(req, res, next); } catch (e) { if (e.status) res.status(e.status).json({ error: e.message, ...e.mere }); else next(e); }
};
const maaStyre = (req) => maaSide(req.user, kb.BRUGER_SIDE) && maaSide(req.user, 'medlemmer');
const mine = async (req) => (req.clubAdmin.superAdgang ? [] : d.mine(query, req.clubAdmin.id));

// GET /api/dokumenter/video/:token: til afspilleren, som henter videoen lidt ad gangen (Range)
router.get('/video/:token', videoAdgang.auth, kraevDel('dokumenter'), requirePage('dokumenter'), (req, res, next) => {
    [req.params.id, req.params.udgave] = req.clubAdmin.video;
    next();
}, (req, res, next) => iFil(req, res, next), (req, res, next) => ikkeSlettet(req, res, next), svar(async (req, res, next) => {
    const u = await findUdgave(req);
    if (u.video !== 'klar') throw d.fejl(409, IKKE_KLAR);
    res.sendFile(d.iLager(u), { root: d.mappe(klubMappe(req)), cacheControl: false, headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no' } },
        (e) => { if (e && !res.headersSent) { if (e.status === 404) res.status(404).json({ error: 'Filen mangler på serveren' }); else next(e); } });
}));

router.use(clubAdminAuth, kraevDel('dokumenter'));

// ── Udvalgene og hvem der er med: for den, der styrer brugerne. Viser aldrig filernes navne ──

const styr = (req, res, next) => (maaStyre(req) ? next() : res.status(403).json({ error: 'Det kræver adgang til Brugere og Medlemmer' }));

router.get('/udvalg', styr, svar(async (req, res) => {
    await d.sikrTraenere(query);
    const med = await d.medlemmer(query);
    const antal = await d.antalFiler(query);
    res.json((await query('SELECT id, navn, slags FROM udvalg ORDER BY id')).map(u => ({
        ...u, filer: antal.get(u.id) || 0, medlemmer: med.filter(m => m.udvalg_id === u.id).map(m => ({ id: m.id, navn: m.navn }))
    })));
}));

async function gemUdvalg(req, res, sql, vaerdier = []) {
    const navn = d.tolkNavn(req.body && req.body.navn, 60, 'udvalgets navn');
    try {
        const r = await query(sql, [navn, ...vaerdier]);
        return { r, navn };
    } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') throw d.fejl(409, `Der er allerede et udvalg, der hedder ${navn}`);
        throw e;
    }
}
router.post('/udvalg', styr, svar(async (req, res) => {
    if (Number((await queryOne('SELECT COUNT(*) AS n FROM udvalg')).n) >= d.MAKS_UDVALG) throw d.fejl(400, `Der kan højst være ${d.MAKS_UDVALG} udvalg`);
    const { r, navn } = await gemUdvalg(req, res, 'INSERT INTO udvalg (navn) VALUES (?)');
    res.status(201).json({ id: r.insertId, navn });
}));
router.put('/udvalg/:id(\\d+)', styr, svar(async (req, res) => {
    if (!await queryOne('SELECT id FROM udvalg WHERE id = ?', [req.params.id])) throw d.fejl(404, 'Udvalget findes ikke længere');
    await gemUdvalg(req, res, 'UPDATE udvalg SET navn = ? WHERE id = ?', [req.params.id]);
    res.json({ success: true });
}));

// Den, der styrer brugerne, må ikke kunne fjerne filer, personen ikke selv kan se
router.delete('/udvalg/:id(\\d+)', styr, svar(async (req, res) => {
    const lagre = await transaktion(async ({ query: q }) => {
        const [u] = await q('SELECT id, slags FROM udvalg WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!u) throw d.fejl(404, 'Udvalget findes ikke længere');
        if (u.slags) throw d.fejl(409, 'Trænernes mappe kan ikke slettes');
        if ((await d.antalFiler(q)).get(u.id)) throw d.fejl(409, 'Udvalget har stadig filer. En fra udvalget skal slette dem først');
        await q('DELETE FROM udvalg WHERE id = ?', [u.id]);
        for (const t of ['udvalg_medlemmer', 'udvalg_mapper']) await q(`DELETE FROM ${t} WHERE udvalg_id = ?`, [u.id]);
        const filer = await q('SELECT id FROM udvalg_filer WHERE udvalg_id = ?', [u.id]);
        return d.sletFiler(q, filer.map(f => f.id));
    });
    d.sletLager(klubMappe(req), lagre);
    res.json({ success: true });
}));

// PUT /api/dokumenter/udvalg/:id/medlem/:medlemId  { til }
router.put('/udvalg/:id(\\d+)/medlem/:medlemId(\\d+)', styr, svar(async (req, res) => {
    const { til } = req.body || {};
    if (typeof til !== 'boolean') throw d.fejl(400, 'til skal være true eller false');
    const { udvalg, navn, aendret } = await transaktion(async ({ query: q }) => {
        const [u] = await q('SELECT id, navn, slags FROM udvalg WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!u) throw d.fejl(404, 'Udvalget findes ikke længere');
        if (u.slags) throw d.fejl(409, 'Alle med opgaven Træner er med. Den vælges på medlemmet');
        const [m] = await q(`SELECT m.id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)) AS navn, m.udmeldt IS NOT NULL AS udmeldt, c.username,
                EXISTS (SELECT 1 FROM medlem_roller r WHERE r.medlem_id = m.id AND r.rolle = 'bestyrelse') AS opgave
            FROM medlemmer m LEFT JOIN medlem_brugere b ON b.medlem_id = m.id LEFT JOIN club_admins c ON c.id = b.bruger_id WHERE m.id = ? FOR UPDATE`, [req.params.medlemId]);
        if (!m) throw d.fejl(404, 'Medlemmet findes ikke længere');
        if (til && Number(m.udmeldt)) throw d.fejl(409, 'Medlemmet er udmeldt');
        if (til && !Number(m.opgave)) throw d.fejl(409, 'Vælg først opgaven "Bestyrelse eller udvalg"');
        const r = await q(til ? 'INSERT IGNORE INTO udvalg_medlemmer (udvalg_id, medlem_id) VALUES (?, ?)' : 'DELETE FROM udvalg_medlemmer WHERE udvalg_id = ? AND medlem_id = ?', [u.id, m.id]);
        return { udvalg: u.navn, navn: m.username || m.navn, aendret: r.affectedRows > 0 };
    });
    if (aendret) await kb.log(query, { af: req.clubAdmin.username, rolle: req.clubAdmin.superAdgang ? 'super' : 'klub', handling: til ? 'udvalg_til' : 'udvalg_fra', bruger: navn.slice(0, 100), detaljer: udvalg });
    res.json({ success: true });
}));

// ── Filerne: kun for udvalgets egne medlemmer, og trænernes kun for trænerne ──

router.use(requirePage('dokumenter'));

// GET /api/dokumenter → mine udvalg, og hvem der ellers er med
router.get('/', svar(async (req, res) => {
    await d.sikrTraenere(query);
    const [liste, med] = [await mine(req), await d.medlemmer(query)];
    res.json({
        styrer: maaStyre(req), mail: await mail.kanKlubSende(), maksMb: d.MAKS_FIL / 1048576,
        video: { endelser: video.ENDELSER, maksMb: video.MAKS_MB, maksMinutter: video.MAKS_MINUTTER },
        udvalg: liste.map(u => ({ id: u.id, navn: u.navn, slags: u.slags, medlemmer: med.filter(m => m.udvalg_id === u.id).map(m => {
            const sider = m.bruger_id ? tolkRettigheder(m.page_permissions) : [];
            return { navn: m.navn, mig: m.id === u.medlem, login: !sider || sider.includes('dokumenter') };
        }) }))
    });
}));

// Et udvalg eller en fil, man ikke er med til, svarer som en, der ikke findes
const iUdvalg = svar(async (req, res, next) => {
    req.udvalg = (await mine(req)).find(u => u.id === Number(req.params.id));
    if (!req.udvalg) throw d.fejl(404, 'Udvalget findes ikke, eller du er ikke med i det længere');
    next();
});
const iFil = svar(async (req, res, next) => {
    req.fil = await queryOne('SELECT id, udvalg_id, navn, mappe, link, slettet FROM udvalg_filer WHERE id = ?', [req.params.id]);
    req.udvalg = req.fil && (await mine(req)).find(u => u.id === req.fil.udvalg_id);
    if (!req.udvalg) throw d.fejl(404, 'Filen findes ikke længere');
    req.mappeFindes = d.trae(await d.mapper(query, req.udvalg.id)).findes(req.fil.mappe);
    next();
});
const iMappe = svar(async (req, res, next) => {
    req.mappe = await queryOne('SELECT id, udvalg_id, slettet FROM udvalg_mapper WHERE id = ?', [req.params.id]);
    req.udvalg = req.mappe && (await mine(req)).find(u => u.id === req.mappe.udvalg_id);
    if (!req.udvalg) throw d.fejl(404, 'Mappen findes ikke længere');
    next();
});
// En fil i en slettet mappe er også slettet
const ikkeSlettet = (req, res, next) => (req.fil.slettet || !req.mappeFindes ? res.status(409).json({ error: 'Filen ligger i papirkurven' }) : next());

router.get('/i/:id(\\d+)', iUdvalg, svar(async (req, res) => {
    res.json(await d.indhold(query, req.udvalg.id));
}));

// Adgangen er tjekket, før filen modtages. Den skrives direkte til disken under et tilfældigt navn,
// som serveren selv laver her: stien bygges aldrig af noget, der kommer med filen
const nytLager = (req, res, next) => { req.lager = crypto.randomBytes(16).toString('hex'); next(); };
const modtagetSti = (req) => path.join(d.mappe(klubMappe(req)), req.lager);
const modtag = bevarKlub(multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => fs.mkdir(d.mappe(klubMappe(req)), { recursive: true }, (e) => cb(e, d.mappe(klubMappe(req)))),
        filename: (req, file, cb) => cb(null, req.lager)
    }),
    limits: { fileSize: d.MAKS_FIL, files: 1 }
}).single('fil'));
const plads = svar(async (req, res, next) => {
    if (await d.brugt(query) >= d.MAKS_KLUB) throw d.fejl(400, 'Klubbens plads er brugt op. Slet noget, og tøm papirkurven');
    next();
});

// Filen fra kaldet → { navn, endelse, lager, bytes }. Navnet kommer i sit eget felt, så æøå holder
async function laesFil(req) {
    if (!req.file) throw d.fejl(400, 'Vælg en fil');
    const { navn, endelse } = d.delNavn(req.body.filnavn);
    if (d.erVideo(endelse)) throw d.fejl(400, 'Genindlæs siden, og læg videoen op igen');   // en side fra før videoerne
    const f = await fsp.open(modtagetSti(req));
    let hoved;
    try { const { buffer, bytesRead } = await f.read(Buffer.alloc(1024), 0, 1024, 0); hoved = buffer.subarray(0, bytesRead); } finally { await f.close(); }
    if (!hoved.length) throw d.fejl(400, 'Filen er tom');
    if (!d.passer(endelse, hoved)) throw d.fejl(400, `Filen kan ikke læses som ${d.typeNavn(endelse)}`);
    return { navn, endelse, lager: req.lager, bytes: req.file.size };
}
// Afvises filen, må den ikke blive liggende
const medFil = (fn) => svar(async (req, res) => {
    try { await fn(req, res, await laesFil(req)); } catch (e) {
        if (req.file) await fsp.rm(modtagetSti(req), { force: true }).catch(() => {});
        throw e;
    }
});
const nyUdgave = async (q, filId, fil, medlem) => {
    if (await d.brugt(q) + fil.bytes > d.MAKS_KLUB) throw d.fejl(400, 'Der er ikke plads til filen. Slet noget, og tøm papirkurven');
    await q('INSERT INTO udvalg_udgaver (fil_id, lager, endelse, bytes, af_medlem) VALUES (?, ?, ?, ?, ?)', [filId, fil.lager, fil.endelse, fil.bytes, medlem]);
};

// POST /api/dokumenter/i/:id/filer  (multipart: filnavn, mappe og derefter "fil")
router.post('/i/:id(\\d+)/filer', iUdvalg, plads, nytLager, modtag, medFil(async (req, res, fil) => {
    const id = await transaktion(async ({ query: q }) => {
        const mappe = await d.kraevMappe(q, req.udvalg.id, req.body.mappe);
        const r = await q('INSERT INTO udvalg_filer (udvalg_id, navn, mappe, af_medlem) VALUES (?, ?, ?, ?)', [req.udvalg.id, fil.navn, mappe, req.udvalg.medlem]);
        await nyUdgave(q, r.insertId, fil, req.udvalg.medlem);
        return r.insertId;
    });
    res.status(201).json({ id });
}));

// ── Videoer (config/video.js): begynd, send bidderne, og slut af ──

// POST /api/dokumenter/i/:id/video  { filnavn, bytes, mappe } → { id, bid }
router.post('/i/:id(\\d+)/video', iUdvalg, svar(async (req, res) => {
    const { filnavn, bytes, mappe } = req.body || {};
    const { navn, endelse } = d.delNavn(filnavn);
    if (!d.erVideo(endelse)) throw d.fejl(400, 'Det er ikke en video');
    if (await d.brugt(query, true) >= video.MAKS_KLUB) throw d.fejl(400, 'Klubbens plads til videoer er brugt op. Slet nogle, og tøm papirkurven');
    const id = await video.begynd({ klub: klubMappe(req), bruger: req.clubAdmin.id, udvalg: req.udvalg.id, mappe: await d.kraevMappe(query, req.udvalg.id, mappe), navn, endelse, bytes });
    res.status(201).json({ id, bid: video.BID });
}));
const iVideo = svar(async (req, res, next) => {
    req.video = await video.mitJob(req.params.video, klubMappe(req), req.clubAdmin.id);
    req.udvalg = (await mine(req)).find(u => u.id === req.video.udvalg);
    if (!req.udvalg) throw d.fejl(404, 'Udvalget findes ikke, eller du er ikke med i det længere');
    next();
});
// PUT /api/dokumenter/video/:video/:fra → { modtaget }. Kroppen er de næste byte i videoen
router.put('/video/:video/:fra(\\d+)', iVideo, svar(async (req, res) => {
    res.json({ modtaget: await video.modtag(req.params.video, req.video, Number(req.params.fra), req) });
}));
router.post('/video/:video/slut', iVideo, svar(async (req, res) => {
    const { video: job, udvalg, params: { video: lager } } = req;
    if (!d.passer(job.endelse, await video.hel(lager, job))) { video.fjern(lager); throw d.fejl(400, 'Filen kan ikke læses som video'); }
    const id = await transaktion(async ({ query: q }) => {
        // Er mappen slettet imens, lægges videoen øverst: den skal ikke sendes igen
        const mappe = await d.kraevMappe(q, udvalg.id, job.mappe).catch(e => { if (e.status === 409) return 0; throw e; });
        const r = await q('INSERT INTO udvalg_filer (udvalg_id, navn, mappe, af_medlem) VALUES (?, ?, ?, ?)', [udvalg.id, job.navn, mappe, udvalg.medlem]);
        await q("INSERT INTO udvalg_udgaver (fil_id, lager, endelse, bytes, af_medlem, video) VALUES (?, ?, ?, 0, ?, 'venter')", [r.insertId, lager, job.endelse, udvalg.medlem]);
        return r.insertId;
    });
    await video.iKoe(lager, job);
    res.status(201).json({ id });
}));

// POST /api/dokumenter/i/:id/links  { navn, link, mappe }
router.post('/i/:id(\\d+)/links', iUdvalg, svar(async (req, res) => {
    const b = req.body || {};
    const v = [d.tolkNavn(b.navn, 150, 'et navn til linket'), await d.kraevMappe(query, req.udvalg.id, b.mappe), d.tolkLink(b.link)];
    const r = await query('INSERT INTO udvalg_filer (udvalg_id, navn, mappe, link, af_medlem) VALUES (?, ?, ?, ?, ?)', [req.udvalg.id, ...v, req.udvalg.medlem]);
    res.status(201).json({ id: r.insertId });
}));

// Mapper: { navn, over }. over er mappen, den skal ligge i (0 = øverst)
const laesMappe = (b) => ({ navn: d.tolkMappe(b && b.navn), over: d.tolkMappeId(b && b.over) });
router.post('/i/:id(\\d+)/mapper', iUdvalg, svar(async (req, res) => {
    const m = laesMappe(req.body);
    res.status(201).json({ id: await transaktion(({ query: q }) => d.opretMappe(q, req.udvalg.id, m)) });
}));
router.put('/mapper/:id(\\d+)', iMappe, svar(async (req, res) => {
    const m = laesMappe(req.body);
    await transaktion(({ query: q }) => d.gemMappe(q, req.udvalg.id, req.mappe.id, m));
    res.json({ success: true });
}));
// Mappen og alt i den kommer i papirkurven som én ting
router.delete('/mapper/:id(\\d+)', iMappe, svar(async (req, res) => {
    await query('UPDATE udvalg_mapper SET slettet = UTC_TIMESTAMP() WHERE id = ? AND slettet IS NULL', [req.mappe.id]);
    res.json({ success: true });
}));
router.post('/mapper/:id(\\d+)/hent-tilbage', iMappe, svar(async (req, res) => {
    await transaktion(({ query: q }) => d.hentMappeTilbage(q, req.udvalg.id, req.mappe.id));
    res.json({ success: true });
}));

// Flere på én gang: { filer: [id], mapper: [id] }. Alt eller intet
router.post('/i/:id(\\d+)/slet', iUdvalg, svar(async (req, res) => {
    // Svaret er det, der kan fortrydes med hent-tilbage
    res.json(await transaktion(({ query: q }) => d.sletValgte(q, req.udvalg.id, req.body)));
}));
router.post('/i/:id(\\d+)/flyt', iUdvalg, svar(async (req, res) => {
    await transaktion(({ query: q }) => d.flytValgte(q, req.udvalg.id, req.body || {}));
    res.json({ success: true });
}));
router.post('/i/:id(\\d+)/hent', iUdvalg, svar(async (req, res, next) => {
    const poster = (await d.tilZip(query, req.udvalg.id, req.body)).map(p => {
        if (p.data) return p;
        if (!d.LAGERFIL.test(p.lager || '')) throw d.fejl(404, `${p.sti} mangler på serveren`);
        return { ...p, fil: path.join(d.mappe(klubMappe(req)), p.lager) };
    });
    for (const p of poster) {
        const s = p.fil && await fsp.stat(p.fil).catch(() => null);
        if (p.fil && (!s || s.size !== p.bytes)) throw d.fejl(404, `${p.sti} mangler på serveren`);
    }
    const z = zip(poster);
    res.set({ 'Content-Type': 'application/zip', 'Content-Length': String(z.bytes) });
    // Afbrydes det undervejs, er forbindelsen lukket, og browseren ved, at filen ikke er hel
    try { await pipeline(Readable.from(z.dele(), { objectMode: false }), res); } catch (e) { if (!res.headersSent) next(e); }
}));

// POST /api/dokumenter/i/:id/besked  { antal } — mail til de andre. Filernes navne står ikke i mailen
router.post('/i/:id(\\d+)/besked', dokumentMailLimiter, iUdvalg, svar(async (req, res) => {
    const antal = Math.min(99, Math.max(1, Number(req.body && req.body.antal) || 1));
    const alle = (await d.medlemmer(query)).filter(m => m.udvalg_id === req.udvalg.id);
    const jeg = alle.find(m => m.id === req.udvalg.medlem);
    const til = [...new Set(alle.filter(m => m.id !== req.udvalg.medlem && m.mail).map(m => m.mail))];
    let sendt = 0;
    for (const adresse of til) {
        if (await mail.send({
            til: adresse, emne: `Nyt i ${req.udvalg.navn}`,
            tekst: `Hej\n\n${jeg.navn} har lagt ${antal === 1 ? 'noget nyt' : `${antal} filer`} op til ${req.udvalg.navn}.\n\nLog ind, og åbn Dokumenter: https://${req.get('host')}/dokumenter.html\n\nDu får mailen, fordi du er ${req.udvalg.slags === d.TRAENERE ? 'træner' : `med i ${req.udvalg.navn}`}.`
        })) sendt++;
    }
    res.json({ sendt, uden: alle.length - 1 - sendt });
}));

router.get('/filer/:id(\\d+)', iFil, svar(async (req, res) => {
    const { id, navn, mappe, link } = req.fil;
    res.json({ id, navn, mappe, link, udgaver: await d.udgaver(query, id) });
}));

// PUT /api/dokumenter/filer/:id  { navn, mappe, link? }
router.put('/filer/:id(\\d+)', iFil, ikkeSlettet, svar(async (req, res) => {
    const b = req.body || {};
    await query('UPDATE udvalg_filer SET navn = ?, mappe = ?, link = ? WHERE id = ?',
        [d.tolkNavn(b.navn, 150, 'et navn'), await d.kraevMappe(query, req.udvalg.id, b.mappe), req.fil.link ? d.tolkLink(b.link) : null, req.fil.id]);
    res.json({ success: true });
}));

router.post('/filer/:id(\\d+)/udgaver', iFil, ikkeSlettet, plads, nytLager, modtag, medFil(async (req, res, fil) => {
    if (req.fil.link) throw d.fejl(400, 'Et link har ingen udgaver');
    if ((await d.udgaver(query, req.fil.id)).some(u => u.video)) throw d.fejl(400, 'Læg den nye video op for sig selv');
    await transaktion(async ({ query: q }) => {
        const [f] = await q('SELECT slettet FROM udvalg_filer WHERE id = ? FOR UPDATE', [req.fil.id]);
        if (!f || f.slettet) throw d.fejl(409, 'Filen er slettet imens');
        await nyUdgave(q, req.fil.id, fil, req.udvalg.medlem);
    });
    res.status(201).json({ success: true });
}));

const IKKE_KLAR = 'Videoen er ikke klar endnu';
async function findUdgave(req) {
    const u = await queryOne('SELECT lager, endelse, video FROM udvalg_udgaver WHERE id = ? AND fil_id = ?', [req.params.udgave, req.fil.id]);
    if (!u || !d.LAGER.test(u.lager)) throw d.fejl(404, 'Udgaven findes ikke længere');
    return u;
}
// Altid en hentning, aldrig en side i browseren. attachment() sætter også Content-Type
function sendLager(req, res, next, lager, endelse) {
    res.attachment(`${req.fil.navn}.${endelse}`);
    res.sendFile(lager, { root: d.mappe(klubMappe(req)), cacheControl: false, lastModified: false, etag: false, headers: { 'Cache-Control': 'private, no-store' } }, (e) => {
        if (!e || res.headersSent) return;
        res.removeHeader('Content-Disposition');
        if (e.status === 404) res.status(404).json({ error: 'Filen mangler på serveren' }); else next(e);
    });
}
router.get('/filer/:id(\\d+)/udgaver/:udgave(\\d+)', iFil, ikkeSlettet, svar(async (req, res, next) => {
    const u = await findUdgave(req);
    if (u.video && u.video !== 'klar') throw d.fejl(409, IKKE_KLAR);
    sendLager(req, res, next, d.iLager(u), u.endelse);
}));
// Adressen til afspilleren → { adresse }, regnet fra /api
router.get('/filer/:id(\\d+)/udgaver/:udgave(\\d+)/afspil', iFil, ikkeSlettet, svar(async (req, res) => {
    const u = await findUdgave(req);
    if (u.video !== 'klar') throw d.fejl(409, IKKE_KLAR);
    res.json({ adresse: `/dokumenter/video/${videoAdgang.token(req.clubAdmin, req.fil.id, Number(req.params.udgave))}` });
}));
// Word, Excel og PowerPoint som PDF, til visning på siden
router.get('/filer/:id(\\d+)/udgaver/:udgave(\\d+)/pdf', iFil, ikkeSlettet, svar(async (req, res, next) => {
    const u = await findUdgave(req);
    if (!d.somPdf(u.endelse)) throw d.fejl(400, 'Filen kan ikke laves om til PDF');
    sendLager(req, res, next, await pdfAf(d.mappe(klubMappe(req)), u.lager, u.endelse), 'pdf');
}));

router.delete('/filer/:id(\\d+)', iFil, svar(async (req, res) => {
    await query('UPDATE udvalg_filer SET slettet = UTC_TIMESTAMP() WHERE id = ? AND slettet IS NULL', [req.fil.id]);
    res.json({ success: true });
}));
router.post('/filer/:id(\\d+)/hent-tilbage', iFil, svar(async (req, res) => {
    await query('UPDATE udvalg_filer SET slettet = NULL, mappe = ? WHERE id = ?', [req.mappeFindes ? req.fil.mappe : 0, req.fil.id]);
    res.json({ success: true });
}));
// DELETE /api/dokumenter/i/:id/papirkurv — slet det slettede for altid
router.delete('/i/:id(\\d+)/papirkurv', iUdvalg, svar(async (req, res) => {
    const lagre = await transaktion(async ({ query: q }) => {
        await q('SELECT id FROM udvalg WHERE id = ? FOR UPDATE', [req.udvalg.id]);
        const alle = await d.mapper(q, req.udvalg.id);
        const { lagre: iMapper } = await d.sletMapper(q, alle, alle.filter(m => m.slettet).map(m => m.id));
        return [...iMapper, ...await d.sletFiler(q, (await q('SELECT id FROM udvalg_filer WHERE udvalg_id = ? AND slettet IS NOT NULL FOR UPDATE', [req.udvalg.id])).map(f => f.id))];
    });
    d.sletLager(klubMappe(req), lagre);
    res.json({ success: true });
}));

// Den fælles fejlhåndtering siger 10 MB
router.use((e, req, res, next) => (e.code === 'LIMIT_FILE_SIZE' ? res.status(400).json({ error: `Filen er for stor. Den må højst fylde ${d.MAKS_FIL / 1048576} MB` }) : next(e)));

module.exports = router;
