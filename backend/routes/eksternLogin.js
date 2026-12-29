// Login med en ekstern konto (Google; se config/eksternLogin.js for turen).
// Monteres pr. udbyder: app.use('/api/google', require('./routes/eksternLogin')('google')).
//
//   Min side:        udbyderen bekræfter mailen, og så gælder de samme regler som
//                    for en kode på mail: man får de familier, mailen hører til.
//   Klubbens bruger: kun en konto, brugeren selv har koblet på, mens vedkommende
//                    var logget ind. Mailen alene giver aldrig adgang til admin.
const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { query, queryOne, transaktion } = require('../config/database');
const el = require('../config/eksternLogin');
const { clubAdminAuth, generateClubAdminToken } = require('../middleware/clubAdminAuth');
const { medlemToken } = require('../middleware/medlemAuth');
const { tolkRettigheder } = require('../middleware/klubAdminSession');
const { eksternLoginLimiter } = require('../middleware/rateLimiter');

const SIDE = { minside: '/minside.html', admin: '/club-login.html', kobl: '/settings.html' };

module.exports = function eksternLoginRuter(u) {
    const router = express.Router();
    const COOKIE = `el_${u}`;
    const cookieSti = `/api/${u}`;

    router.use(eksternLoginLimiter);
    // Uden nøgler i .env findes login med udbyderen ikke
    router.use((req, res, next) => (el.opsat(u) ? next() : res.status(404).json({ error: 'Ikke sat op', aktiv: false })));

    const kunKlub = (req, res, next) => (req.accessMode === 'club' ? next() : res.status(404).json({ error: 'Kun på en klubs adresse' }));
    const harMinside = (req) => (req.klubstyring || []).includes('minside');

    function saetCookie(res, vaerdi, sekunder) {
        res.append('Set-Cookie', `${COOKIE}=${vaerdi}; Max-Age=${sekunder}; Path=${cookieSti}; HttpOnly; SameSite=Lax${el.sikkerCookie(u) ? '; Secure' : ''}`);
    }
    function laesCookie(req) {
        for (const del of String(req.headers.cookie || '').split(';')) {
            const i = del.indexOf('=');
            if (i > 0 && del.slice(0, i).trim() === COOKIE) return del.slice(i + 1).trim();
        }
        return '';
    }
    // Tilbage til siden med et svar i adressens #-del (sendes ikke til nogen server)
    function tilSide(res, til, hash) {
        res.set('Cache-Control', 'no-store');
        res.set('Referrer-Policy', 'no-referrer');
        res.redirect(302, `${SIDE[til] || SIDE.minside}#${hash}`);
    }

    // GET /api/<u>/status → { aktiv } — skal knappen vises?
    router.get('/status', kunKlub, (req, res) => res.json({ aktiv: true, navn: el.UDBYDERE[u].navn }));

    // POST /api/<u>/start { til: 'minside' | 'admin' | 'kobl' } → { url }
    router.post('/start', kunKlub, async (req, res, next) => {
        const til = req.body && req.body.til;
        if (!SIDE[til]) return res.status(400).json({ error: 'Ukendt mål' });
        if (til === 'minside' && !harMinside(req)) return res.status(404).json({ error: 'Klubben bruger ikke Min side' });
        const svar = () => {
            const tal = el.nytTal();
            const state = el.lavState(u, { klub: req.clubSubdomain, til, tal, brugerId: req.clubAdmin && req.clubAdmin.id });
            saetCookie(res, tal, el.STATE_MINUTTER * 60);
            res.json({ url: el.loginUrl(u, state, tal) });
        };
        if (til !== 'kobl') return svar();
        // At koble en konto på kræver, at brugeren er logget ind lige nu
        clubAdminAuth(req, res, (fejl) => {
            if (fejl) return next(fejl);
            if (req.clubAdmin.superAdgang) return res.status(400).json({ error: 'Log ind som klubbens egen bruger for at koble en konto på' });
            // Ellers beholdt kontoen adgangen, når loginnet til Min side lukkes (config/etLogin.js)
            if (req.clubAdmin.viaMinside) return res.status(400).json({ error: 'Du er logget ind med Min side. Kontoen kobles på dér' });
            svar();
        });
    });

    // GET /api/<u>/retur — den ene adresse, udbyderen kender. Sender videre til
    // klubben fra den underskrevne state; alt andet afvises.
    router.get('/retur', (req, res) => {
        const s = el.laesState(u, req.query.state);
        if (!s) return res.status(400).type('text/plain').send('Linket er udløbet. Gå tilbage til klubbens side, og prøv igen.');
        const p = new URLSearchParams({ state: String(req.query.state) });
        if (typeof req.query.code === 'string') p.set('code', req.query.code);
        if (typeof req.query.error === 'string') p.set('error', req.query.error.slice(0, 60));
        res.set('Cache-Control', 'no-store');
        res.redirect(302, el.klubAdresse(u, s.k, `/api/${u}/tilbage?${p}`));
    });

    // GET /api/<u>/tilbage — på klubbens adresse: tjek, byt koden, log ind
    router.get('/tilbage', kunKlub, async (req, res) => {
        const s = el.laesState(u, req.query.state);
        const tal = laesCookie(req);
        saetCookie(res, '', 0);
        const til = s ? s.til : 'minside';
        try {
            if (!s || s.k !== req.clubSubdomain || !el.sammeTal(s, tal)) return tilSide(res, til, 'loginfejl=udloebet');
            if (req.query.error || typeof req.query.code !== 'string') return tilSide(res, til, 'loginfejl=afbrudt');
            const konto = el.tjekIdToken(u, await el.hentIdToken(u, req.query.code), tal);

            if (til === 'minside') {
                if (!harMinside(req)) return tilSide(res, til, 'loginfejl=fejl');
                return tilSide(res, til, `${u}=${medlemToken(await medlemLogin(konto), req.clubSubdomain)}`);
            }
            if (til === 'admin') {
                const admin = await queryOne(`SELECT a.* FROM eksterne_logins e JOIN club_admins a ON a.id = e.ejer_id
                                              WHERE e.udbyder = ? AND e.slags = 'bruger' AND e.sub = ?`, [u, konto.sub]);
                if (!admin) return tilSide(res, til, 'loginfejl=ikke-koblet');
                // En midlertidig kode skal skiftes med koden selv, før noget andet virker
                if (admin.must_change_password) return tilSide(res, til, 'loginfejl=skift-kode');
                const token = generateClubAdminToken(admin.id, admin.username, req.clubSubdomain, tolkRettigheder(admin.page_permissions), admin.password_hash);
                await require('./clubAdmin').registrerLogin(admin, req.clubSubdomain);
                return tilSide(res, til, `${u}=${token}`);
            }
            // kobl: kontoen sættes på den bruger, der bad om det
            const ud = await transaktion(async ({ query: q, queryOne: qOne }) => {
                const bruger = await qOne('SELECT id FROM club_admins WHERE id = ? FOR UPDATE', [s.b]);
                if (!bruger) return 'fejl';
                const anden = await qOne(`SELECT e.id FROM eksterne_logins e JOIN club_admins a ON a.id = e.ejer_id
                                          WHERE e.udbyder = ? AND e.slags = 'bruger' AND e.sub = ? AND e.ejer_id <> ?`, [u, konto.sub, bruger.id]);
                if (anden) return 'optaget';
                await q("DELETE FROM eksterne_logins WHERE udbyder = ? AND slags = 'bruger' AND (ejer_id = ? OR sub = ?)", [u, bruger.id, konto.sub]);
                await q("INSERT INTO eksterne_logins (udbyder, slags, sub, ejer_id, mail) VALUES (?, 'bruger', ?, ?, ?)", [u, konto.sub, bruger.id, konto.mail]);
                return null;
            });
            res.set('Cache-Control', 'no-store');
            return res.redirect(302, `${SIDE.kobl}?konto=${ud ? 'fejl-' + ud : 'koblet'}#adgangskode`);
        } catch (e) {
            if (!e.kode) console.error(`Login med ${u} fejlede:`, e.message);
            if (til === 'kobl') return res.redirect(302, `${SIDE.kobl}?konto=fejl-${e.kode || 'fejl'}#adgangskode`);
            return tilSide(res, til, `loginfejl=${e.kode || 'fejl'}`);
        }
    });

    // Min side: kontoen er nøglen. Første gang findes loginnet på den bekræftede
    // mail — eller oprettes. Derefter kobles familierne som ved ethvert login.
    async function medlemLogin(konto) {
        const kobl = require('./minside').kobl;
        return transaktion(async ({ query: q, queryOne: qOne }) => {
            const FELTER = 'l.id, l.mail, l.navn, l.telefon, l.version';
            let l = await qOne(`SELECT ${FELTER} FROM eksterne_logins e JOIN medlem_logins l ON l.id = e.ejer_id
                                WHERE e.udbyder = ? AND e.slags = 'medlem' AND e.sub = ? FOR UPDATE`, [u, konto.sub]);
            if (!l) {
                l = await qOne(`SELECT ${FELTER} FROM medlem_logins l WHERE l.mail = ? FOR UPDATE`, [konto.mail]);
                if (!l) {
                    // Ingen adgangskode endnu: en tilfældig, ingen kender. "Glemt adgangskode" giver en rigtig.
                    const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
                    await q('INSERT INTO medlem_logins (mail, kode_hash) VALUES (?, ?)', [konto.mail, hash]);
                    l = await qOne(`SELECT ${FELTER} FROM medlem_logins l WHERE l.mail = ?`, [konto.mail]);
                }
                await q("DELETE FROM eksterne_logins WHERE udbyder = ? AND slags = 'medlem' AND sub = ?", [u, konto.sub]);
                await q("INSERT INTO eksterne_logins (udbyder, slags, sub, ejer_id, mail) VALUES (?, 'medlem', ?, ?, ?)", [u, konto.sub, l.id, konto.mail]);
            }
            await q('UPDATE medlem_logins SET fejl = 0, spaerret_til = NULL, sidst_ind = UTC_TIMESTAMP() WHERE id = ?', [l.id]);
            await kobl(q, qOne, l);
            return l;
        });
    }

    // GET /api/<u>/kobling → { koblet: mail | null } — den indloggede brugers egen konto
    router.get('/kobling', kunKlub, clubAdminAuth, async (req, res, next) => {
        try {
            const r = req.clubAdmin.superAdgang ? null
                : await queryOne("SELECT mail FROM eksterne_logins WHERE udbyder = ? AND slags = 'bruger' AND ejer_id = ?", [u, req.clubAdmin.id]);
            res.json({ aktiv: true, navn: el.UDBYDERE[u].navn, kanKobles: !req.clubAdmin.superAdgang && !req.clubAdmin.viaMinside, koblet: r ? (r.mail || 'en konto') : null });
        } catch (error) {
            next(error);
        }
    });

    // DELETE /api/<u>/kobling — fjern den indloggede brugers konto igen
    router.delete('/kobling', kunKlub, clubAdminAuth, async (req, res, next) => {
        try {
            if (!req.clubAdmin.superAdgang) {
                await query("DELETE FROM eksterne_logins WHERE udbyder = ? AND slags = 'bruger' AND ejer_id = ?", [u, req.clubAdmin.id]);
            }
            res.json({ success: true });
        } catch (error) {
            next(error);
        }
    });

    return router;
};
