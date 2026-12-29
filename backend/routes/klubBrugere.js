// Siden "Brugere" i klubbens admin: en klub-admin med side-rettigheden 'users'
// opretter og sletter klubbens brugere og ændrer deres adgang. Super-admin kan
// stadig det samme (routes/superAdmin.js); begge skriver i club_admin_log.
//
// Regler:
//  - kun klub-admins på deres egen klub (clubAdminAuth) — demoen og en lokal
//    installation har ingen klub-brugere, så siden findes ikke dér
//  - man kan ikke slette sig selv, ændre sin egen adgang eller nulstille sin
//    egen kode her (sin egen kode skifter man som altid under "Skift kode")
//  - klubben har altid mindst én bruger, der kan åbne Brugere
//  - en ny bruger og en nulstillet kode får en midlertidig kode, som vises én
//    gang; brugeren skal vælge sin egen ved første login
//  - ændringer virker med det samme: sessioner slås op i databasen ved hvert
//    kald (middleware/klubAdminSession.js), og en ny kode afslutter de gamle
const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { query, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage, maaSide } = require('../middleware/pagePermission');
const { tolkRettigheder } = require('../middleware/klubAdminSession');
const { normaliserMail } = require('../config/adminMail');
const kb = require('../config/klubBrugere');
const boerneattester = require('../config/boerneattester');
const { kraevDel } = require('../config/klubstyring');
const rolle = require('../config/roller');
const etLogin = require('../config/etLogin');
const { koebenhavnNu } = require('./tournaments');

router.use(clubAdminAuth, requirePage(kb.BRUGER_SIDE));

const SIDSTE_BRUGER = 'Klubben skal have mindst én bruger, der kan åbne Brugere';
const IKKE_SIG_SELV = {
    slet: 'Du kan ikke slette dig selv',
    ret: 'Du kan ikke ændre din egen adgang',
    kode: 'Din egen adgangskode skifter du under "Skift kode"'
};

const mig = (req) => req.clubAdmin;
const logAf = (req, handling, bruger, detaljer) =>
    kb.log(query, { af: mig(req).username, rolle: mig(req).superAdgang ? 'super' : 'klub', handling, bruger, detaljer });

const harMedlemmer = (req) => (req.klubstyring || []).includes('medlemmer');
// At koble et medlem kræver også siden Medlemmer: ellers kunne man prøve sig frem til navnene
const maaKoble = (req) => harMedlemmer(req) && maaSide(req.user, 'medlemmer');

const harMinside = (req) => harMedlemmer(req) && (req.klubstyring || []).includes('minside');

function id(req) {
    const n = Number(req.params.id);
    return Number.isInteger(n) && n > 0 ? n : null;
}

// GET /api/club-admin/users — klubbens brugere + siderne, der kan vælges
router.get('/', async (req, res, next) => {
    try {
        const brugere = await kb.hentBrugere(query);
        // Klubber med Medlemmer: hvilket medlem er brugeren?
        const medlemmer = harMedlemmer(req) ? await query("SELECT b.bruger_id, m.id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)) AS navn, m.udmeldt IS NOT NULL AS udmeldt FROM medlem_brugere b JOIN medlemmer m ON m.id = b.medlem_id") : [];
        // Ét login: kan brugeren komme ind fra Min side, og er kode-appen sat op?
        const logins = harMinside(req) ? await query('SELECT mail FROM medlem_logins') : [];
        const koder = harMinside(req) ? await query('SELECT bruger_id FROM bruger_ekstrakode WHERE bekraeftet IS NOT NULL') : [];
        const udpegede = harMinside(req) ? await boerneattester.hentUdpegede(query) : [];
        const minsideFor = (b) => ({
            kraeverKode: etLogin.del(b.page_permissions, req.klubstyring, udpegede.includes(b.id)).laast.length > 0,
            minside: !b.email || !medlemFor(b.id) ? null : logins.some(l => l.mail.toLowerCase() === b.email.toLowerCase()) ? 'klar' : 'mangler',
            ekstrakode: koder.some(k => k.bruger_id === b.id)
        });
        const medlemFor = (id) => medlemmer.filter(m => m.bruger_id === id).map(m => ({ id: m.id, navn: m.navn, udmeldt: !!Number(m.udmeldt) }))[0] || null;
        res.json({
            brugere: brugere.map(b => ({ ...b, er_mig: b.id === mig(req).id, medlem: medlemFor(b.id), ...(harMinside(req) ? minsideFor(b) : {}) })),
            sider: kb.siderFor(req.klubstyring).map(({ key, navn }) => ({ key, navn })),
            // Hvem må se børneattester? Følger ikke med "Alle sider", så det vælges for sig
            ...((req.klubstyring || []).includes('boerneattester') ? { boerneattester: await boerneattester.hentUdpegede(query) } : {})
        });
    } catch (e) { next(e); }
});

// GET /api/club-admin/users/log — de seneste ændringer
router.get('/log', async (req, res, next) => {
    try {
        res.json(await kb.hentLog(query, req.query.antal));
    } catch (e) { next(e); }
});

// POST /api/club-admin/users — { username, email?, pagePermissions, medlemId? } → 201 med
// den midlertidige kode (vises kun her). medlemId: brugeren er dette medlem
router.post('/', async (req, res, next) => {
    try {
        const navn = kb.normaliserBrugernavn(req.body.username);
        if (navn.error) return res.status(400).json({ error: navn.error });
        const mail = normaliserMail(req.body.email);
        if (mail.error) return res.status(400).json({ error: mail.error });
        const perms = kb.normalizePagePermissions(req.body.pagePermissions, req.klubstyring);
        if (perms.error) return res.status(400).json({ error: perms.error });

        if (await kb.mailOptaget(query, mail.value, null)) return res.status(409).json({ error: kb.MAIL_OPTAGET });
        if (await kb.navnErAndensMail(query, navn.value)) {
            return res.status(409).json({ error: 'Brugernavnet er en anden brugers mailadresse i klubben' });
        }

        const medlemId = Number(req.body.medlemId) || null;
        if (medlemId && !maaKoble(req)) return res.status(403).json({ error: 'Du har ikke adgang til Medlemmer' });

        const kode = kb.midlertidigKode();
        const hash = await bcrypt.hash(kode, 10);
        let result;
        try {
            result = await transaktion(async ({ query: q }) => {
                const r = await q(
                    'INSERT INTO club_admins (username, password_hash, email, page_permissions, must_change_password) VALUES (?, ?, ?, ?, 1)',
                    [navn.value, hash, mail.value, perms.value]
                );
                if (medlemId) await rolle.kobl(q, medlemId, r.insertId);
                return r;
            });
        } catch (e) {
            if (e.status) return res.status(e.status).json({ error: e.message });
            if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Brugernavnet findes allerede i klubben' });
            throw e;
        }
        const rettigheder = tolkRettigheder(perms.value);
        await logAf(req, 'oprettet', navn.value, `Adgang: ${kb.rettighederTekst(rettigheder)}`);
        res.status(201).json({
            bruger: { id: result.insertId, username: navn.value, email: mail.value, page_permissions: rettigheder, must_change_password: true },
            midlertidigKode: kode
        });
    } catch (e) { next(e); }
});

// PUT /api/club-admin/users/boerneattester — { brugere: [id] }: hvem må se siden
// Børneattester. Her må man gerne vælge sig selv (klubben har måske kun én bruger),
// og alle ændringer står i loggen.
router.put('/boerneattester', kraevDel('boerneattester'), async (req, res, next) => {
    try {
        const ider = req.body && req.body.brugere;
        if (!Array.isArray(ider)) return res.status(400).json({ error: 'Listen over brugere mangler' });
        const aendret = await transaktion(async (t) => {
            const alle = await kb.laasBrugere(t.query);
            const foer = new Set(await boerneattester.hentUdpegede(t.query));
            const ud = [];
            for (const b of alle) {
                const skal = ider.includes(b.id);
                if (skal === foer.has(b.id)) continue;
                await t.query(skal ? 'INSERT INTO boerneattest_adgang (bruger_id) VALUES (?)' : 'DELETE FROM boerneattest_adgang WHERE bruger_id = ?', [b.id]);
                ud.push([skal ? 'boerneattest_til' : 'boerneattest_fra', b.username]);
            }
            return ud;
        });
        for (const [handling, navn] of aendret) await logAf(req, handling, navn);
        res.json({ success: true });
    } catch (e) { next(e); }
});

// PUT /api/club-admin/users/medlem/:medlemId — { brugerId: id | null }: medlemmet er denne
// bruger, eller ingen. Koblingen ændrer ikke, hvad brugeren har adgang til.
router.put('/medlem/:medlemId(\\d+)', async (req, res, next) => {
    try {
        if (!maaKoble(req)) return res.status(403).json({ error: 'Du har ikke adgang til Medlemmer' });
        const medlemId = Number(req.params.medlemId);
        const brugerId = Number(req.body && req.body.brugerId) || null;
        const navn = await transaktion(async ({ query: q }) => {
            const alle = await kb.laasBrugere(q);
            const [foer] = await q('SELECT bruger_id FROM medlem_brugere WHERE medlem_id = ?', [medlemId]);
            const b = alle.find(x => x.id === (brugerId || (foer && foer.bruger_id)));
            if (brugerId && !b) throw Object.assign(new Error('Brugeren findes ikke'), { status: 404 });
            await rolle.kobl(q, medlemId, brugerId);
            return b ? b.username : null;
        });
        if (navn) await logAf(req, brugerId ? 'medlem_til' : 'medlem_fra', navn);
        res.json({ success: true });
    } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        next(e);
    }
});

// POST /api/club-admin/users/medlem/:medlemId — { pagePermissions, egenMail? }: medlemmet får
// adgang med sit eget login til Min side. Der oprettes en bruger med medlemmets mail og en
// adgangskode, ingen kender. Skal nogle af siderne bruge den ekstra kode, er svarets
// startkode den midlertidige adgangskode, som kode-appen sættes op med (vises kun her).
// egenMail: klubben har svaret, at mailen er personens egen, selv om andre også har den
router.post('/medlem/:medlemId(\\d+)', async (req, res, next) => {
    try {
        if (!harMinside(req)) return res.status(404).json({ error: 'Klubben bruger ikke Min side' });
        if (!maaKoble(req)) return res.status(403).json({ error: 'Du har ikke adgang til Medlemmer' });
        const sider = req.body && req.body.pagePermissions;
        if (!Array.isArray(sider) || !sider.length) return res.status(400).json({ error: 'Vælg mindst én side' });
        if (sider.includes(kb.BRUGER_SIDE)) return res.status(400).json({ error: 'Adgang til Brugere gives på siden Brugere' });
        const perms = kb.normalizePagePermissions(sider, req.klubstyring);
        if (perms.error || perms.value === '[]') return res.status(400).json({ error: perms.error || 'Vælg mindst én side' });

        const kode = kb.midlertidigKode();
        const kraever = tolkRettigheder(perms.value).some(s => etLogin.LAASTE.includes(s));
        const hash = await bcrypt.hash(kode, 10);
        const idag = koebenhavnNu().dato;
        const under18 = (m) => !!m.foedselsdato && m.foedselsdato > `${Number(idag.slice(0, 4)) - 18}${idag.slice(4)}`;
        const ud = await transaktion(async ({ query: q }) => {
            const stop = (status, error, mere) => { throw Object.assign(new Error(error), { status, mere }); };
            const alle = await kb.laasBrugere(q);
            const F = "id, fornavn, efternavn, mail, DATE_FORMAT(foedselsdato, '%Y-%m-%d') AS foedselsdato, udmeldt IS NOT NULL AS udmeldt";
            const [m] = await q(`SELECT ${F} FROM medlemmer WHERE id = ? FOR UPDATE`, [req.params.medlemId]);
            if (!m) stop(404, 'Medlemmet findes ikke længere');
            if (Number(m.udmeldt)) stop(409, 'Medlemmet er udmeldt');
            const mail = normaliserMail(m.mail);
            if (mail.error || !mail.value) stop(400, 'Skriv medlemmets egen mail, og gem, før du giver adgang');
            if (await kb.mailOptaget(q, mail.value, null)) stop(409, 'En af klubbens brugere har allerede mailen. Kobl brugeren til medlemmet i stedet');
            const deles = etLogin.delesMail({ ...m, under18: under18(m) }, {
                medlemmer: (await q(`SELECT ${F} FROM medlemmer WHERE mail = ? AND udmeldt IS NULL`, [mail.value])).map(x => ({ ...x, under18: under18(x) })),
                kontakter: await q('SELECT navn FROM medlem_kontakter WHERE mail = ?', [mail.value]),
                logins: await q('SELECT navn FROM medlem_logins WHERE mail = ?', [mail.value])
            });
            if (deles.stop) stop(409, `Mailen bruges også af ${deles.andre.join(' og ')}. ${m.fornavn} skal have sin egen mail for at få adgang`);
            if (deles.andre.length && !(req.body.egenMail === true)) stop(409, `Mailen bruges også af ${deles.andre.join(' og ')}`, { delesMed: deles.andre });
            const navn = etLogin.brugernavn(m, alle.flatMap(b => [b.username, b.email || '']));
            const r = await q('INSERT INTO club_admins (username, password_hash, email, page_permissions, must_change_password) VALUES (?, ?, ?, ?, ?)',
                [navn, hash, mail.value, perms.value, kraever ? 1 : 0]);
            await rolle.kobl(q, m.id, r.insertId);
            const harLogin = (await q('SELECT mail FROM medlem_logins WHERE mail = ?', [mail.value])).length > 0;
            return { navn, mail: mail.value, harLogin };
        });
        await logAf(req, 'oprettet', ud.navn, `Adgang: ${kb.rettighederTekst(tolkRettigheder(perms.value))} (med login til Min side)`);
        res.set('Cache-Control', 'no-store');
        res.status(201).json({ brugernavn: ud.navn, mail: ud.mail, harLogin: ud.harLogin, startkode: kraever ? kode : null });
    } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message, ...(e.mere || {}) });
        next(e);
    }
});

// PUT /api/club-admin/users/:id — { pagePermissions?, email? }
router.put('/:id', async (req, res, next) => {
    try {
        const brugerId = id(req);
        if (!brugerId) return res.status(400).json({ error: 'Ugyldig bruger' });
        if (brugerId === mig(req).id) return res.status(403).json({ error: IKKE_SIG_SELV.ret });

        const nyePerms = req.body.pagePermissions !== undefined ? kb.normalizePagePermissions(req.body.pagePermissions, req.klubstyring) : null;
        if (nyePerms && nyePerms.error) return res.status(400).json({ error: nyePerms.error });
        const nyMail = req.body.email !== undefined ? normaliserMail(req.body.email) : null;
        if (nyMail && nyMail.error) return res.status(400).json({ error: nyMail.error });
        if (!nyePerms && !nyMail) return res.status(400).json({ error: 'Intet at gemme' });

        const svar = await transaktion(async (t) => {
            const alle = await kb.laasBrugere(t.query);
            const bruger = alle.find(b => b.id === brugerId);
            if (!bruger) return { status: 404, body: { error: 'Brugeren findes ikke' } };
            const foer = tolkRettigheder(bruger.page_permissions);
            const efter = nyePerms ? tolkRettigheder(nyePerms.value) : foer;
            // Mister den sidste med Brugere sin adgang, kan ingen i klubben rette det
            if (kb.harBrugerRet(foer) && !kb.harBrugerRet(efter) && kb.andreMedBrugerRet(alle, brugerId) === 0) {
                return { status: 409, body: { error: SIDSTE_BRUGER } };
            }
            if (nyMail && await kb.mailOptaget(t.query, nyMail.value, brugerId)) {
                return { status: 409, body: { error: kb.MAIL_OPTAGET } };
            }
            if (nyePerms) await t.query('UPDATE club_admins SET page_permissions = ? WHERE id = ?', [nyePerms.value, brugerId]);
            if (nyMail) await t.query('UPDATE club_admins SET email = ? WHERE id = ?', [nyMail.value, brugerId]);

            const log = [];
            const foerTekst = kb.rettighederTekst(foer);
            const efterTekst = kb.rettighederTekst(efter);
            if (nyePerms && foerTekst !== efterTekst) log.push(['rettigheder', `${foerTekst} → ${efterTekst}`]);
            if (nyMail && (bruger.email || null) !== nyMail.value) log.push(['mail', nyMail.value ? `→ ${nyMail.value}` : 'fjernet']);
            return { status: 200, body: { success: true, page_permissions: efter, email: nyMail ? nyMail.value : bruger.email }, log, navn: bruger.username };
        });
        for (const [handling, detaljer] of svar.log || []) await logAf(req, handling, svar.navn, detaljer);
        res.status(svar.status).json(svar.body);
    } catch (e) { next(e); }
});

// POST /api/club-admin/users/:id/nulstil-kode — ny midlertidig kode (vises kun
// her). Brugerens sessioner slutter, og der skal vælges en ny ved næste login.
router.post('/:id/nulstil-kode', async (req, res, next) => {
    try {
        const brugerId = id(req);
        if (!brugerId) return res.status(400).json({ error: 'Ugyldig bruger' });
        if (brugerId === mig(req).id) return res.status(403).json({ error: IKKE_SIG_SELV.kode });

        const kode = kb.midlertidigKode();
        const hash = await bcrypt.hash(kode, 10);
        const rows = await query('SELECT username FROM club_admins WHERE id = ?', [brugerId]);
        if (!rows.length) return res.status(404).json({ error: 'Brugeren findes ikke' });
        const r = await query('UPDATE club_admins SET password_hash = ?, must_change_password = 1 WHERE id = ?', [hash, brugerId]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Brugeren findes ikke' });
        // Har brugeren fået ny telefon, sættes kode-appen op igen med den nye kode
        await etLogin.nulstil(query, brugerId);
        await logAf(req, 'kode_nulstillet', rows[0].username);
        res.json({ success: true, midlertidigKode: kode });
    } catch (e) { next(e); }
});

// DELETE /api/club-admin/users/:id
router.delete('/:id', async (req, res, next) => {
    try {
        const brugerId = id(req);
        if (!brugerId) return res.status(400).json({ error: 'Ugyldig bruger' });
        if (brugerId === mig(req).id) return res.status(403).json({ error: IKKE_SIG_SELV.slet });

        const svar = await transaktion(async (t) => {
            const alle = await kb.laasBrugere(t.query);
            const bruger = alle.find(b => b.id === brugerId);
            if (!bruger) return { status: 404, body: { error: 'Brugeren findes ikke' } };
            if (kb.harBrugerRet(tolkRettigheder(bruger.page_permissions)) && kb.andreMedBrugerRet(alle, brugerId) === 0) {
                return { status: 409, body: { error: SIDSTE_BRUGER } };
            }
            await t.query('DELETE FROM club_admins WHERE id = ?', [brugerId]);
            await t.query("DELETE FROM eksterne_logins WHERE slags = 'bruger' AND ejer_id = ?", [brugerId]);
            // Telefon og mail (Holdleder) slettes sammen med brugeren
            await t.query('DELETE FROM hold_kontakter WHERE brugernavn = ?', [bruger.username]);
            await boerneattester.sletForBruger(t.query, brugerId);
            await rolle.brugerSlettet(t.query, brugerId);
            return { status: 200, body: { success: true }, navn: bruger.username };
        });
        if (svar.navn) await logAf(req, 'slettet', svar.navn);
        res.status(svar.status).json(svar.body);
    } catch (e) { next(e); }
});

module.exports = router;
