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
const crypto = require('crypto');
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
        // Ét login: kan brugeren komme ind fra Min side?
        const logins = harMinside(req) ? await query('SELECT mail FROM medlem_logins') : [];
        const minsideFor = (b) => ({
            minside: !b.email || !medlemFor(b.id) ? null : logins.some(l => l.mail.toLowerCase() === b.email.toLowerCase()) ? 'klar' : 'mangler'
        });
        // Hvad laver personen? Opgaverne på medlemmet og holdene, brugeren træner (kun hold, der ikke er slut)
        const opgaver = harMedlemmer(req) ? await query('SELECT b.bruger_id, r.rolle FROM medlem_brugere b JOIN medlem_roller r ON r.medlem_id = b.medlem_id') : [];
        let traener = [];
        if ((req.klubstyring || []).includes('traening')) {
            traener = await query('SELECT t.bruger_id, h.navn FROM traeningshold_traenere t JOIN traeningshold h ON h.id = t.hold_id WHERE h.saeson_slut >= CURDATE() ORDER BY h.navn');
        }
        const hvad = (id) => ({ roller: rolle.ROLLER.filter(r => opgaver.some(o => o.bruger_id === id && o.rolle === r)), hold: [...new Set(traener.filter(t => t.bruger_id === id).map(t => t.navn))] });
        const medlemFor = (id) => medlemmer.filter(m => m.bruger_id === id).map(m => ({ id: m.id, navn: m.navn, udmeldt: !!Number(m.udmeldt) }))[0] || null;
        res.json({
            brugere: brugere.map(b => ({ ...b, er_mig: b.id === mig(req).id, medlem: medlemFor(b.id), ...hvad(b.id), ...(harMinside(req) ? minsideFor(b) : {}) })),
            sider: kb.siderFor(req.klubstyring).map(({ key, navn }) => ({ key, navn, tekst: kb.SIDE_TEKST[key] || '' })),
            ...(harMedlemmer(req) ? { rolleSider: rolle.ROLLE_SIDER, rolleNavne: rolle.ROLLE_NAVN } : {}),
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
                // Siderne er valgt i hånden her, så de bliver, selv om en opgave senere fjernes
                await kb.gemEgneSider(q, r.insertId, tolkRettigheder(perms.value) || []);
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

// PUT /api/club-admin/users/medlem/:medlemId/adgang — ét flueben på medlemmets fane "Adgang":
//   { rolle, til }    opgaven, og de sider der følger med (config/roller.js)
//   { side, til }     én side
//   { opgaver: true } siderne til de opgaver, medlemmet allerede har
// + mail (medlemmets egen, når den mangler) og egenMail: klubben har svaret, at mailen er
// personens egen, selv om andre også har den.
// Medlemmet kommer ind med sit login til Min side. Har det ingen bruger, oprettes en med
// medlemmets mail og en adgangskode, ingen kender. Fjernes den sidste side, bliver brugeren
// stående uden adgang, så et forkert tryk ikke sletter noget.
// → { mangler: null | { slags, tekst } }: opgaven er gemt, men adgangen kunne ikke gives.
router.put('/medlem/:medlemId(\\d+)/adgang', async (req, res, next) => {
    try {
        if (!maaKoble(req)) return res.status(403).json({ error: 'Du har ikke adgang til Medlemmer' });
        const b = req.body || {};
        const mulige = kb.siderFor(req.klubstyring).map(s => s.key);
        if ([b.rolle, b.side, b.opgaver].filter(Boolean).length !== 1 || (b.rolle && !rolle.ROLLER.includes(b.rolle))
            || ((b.rolle || b.side) && typeof b.til !== 'boolean')) return res.status(400).json({ error: 'Ukendt valg' });
        if (b.side === kb.BRUGER_SIDE) return res.status(400).json({ error: 'Adgang til Brugere gives på siden Brugere' });
        if (b.side && !mulige.includes(b.side)) return res.status(400).json({ error: 'Klubben har ikke siden' });
        const nyMail = b.mail ? normaliserMail(b.mail) : null;
        if (nyMail && nyMail.error) return res.status(400).json({ error: nyMail.error });

        // Ingen adgangskode: brugeren kommer ind med sit login til Min side. "Nulstil kode" giver en rigtig
        const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
        const idag = koebenhavnNu().dato;
        const under18 = (m) => !!m.foedselsdato && m.foedselsdato > `${Number(idag.slice(0, 4)) - 18}${idag.slice(4)}`;
        const log = [];
        const mangler = await transaktion(async ({ query: q }) => {
            const stop = (status, error, mere) => { throw Object.assign(new Error(error), { status, mere }); };
            const alle = await kb.laasBrugere(q);
            const F = "id, fornavn, efternavn, mail, DATE_FORMAT(foedselsdato, '%Y-%m-%d') AS foedselsdato, udmeldt IS NOT NULL AS udmeldt";
            const [m] = await q(`SELECT ${F} FROM medlemmer WHERE id = ? FOR UPDATE`, [req.params.medlemId]);
            if (!m) stop(404, 'Medlemmet findes ikke længere');
            const giver = b.opgaver || b.til;
            if (giver && Number(m.udmeldt)) stop(409, 'Medlemmet er udmeldt');
            if (nyMail && nyMail.value && !m.mail) {
                m.mail = nyMail.value;
                await q('UPDATE medlemmer SET mail = ?, aendret_af = ? WHERE id = ?', [m.mail, mig(req).username, m.id]);
            }

            const roller = (await q('SELECT rolle FROM medlem_roller WHERE medlem_id = ?', [m.id])).map(x => x.rolle);
            const efter = b.rolle ? rolle.ROLLER.filter(x => (x === b.rolle ? b.til : roller.includes(x))) : roller;
            if (b.rolle) await rolle.gemRoller(q, m.id, efter);
            const beroerte = (b.side ? [b.side] : rolle.siderTil(b.rolle ? [b.rolle] : efter)).filter(k => mulige.includes(k));
            if (!beroerte.length) return null;

            const [kobling] = await q('SELECT bruger_id FROM medlem_brugere WHERE medlem_id = ?', [m.id]);
            const bruger = kobling && alle.find(x => x.id === kobling.bruger_id);
            const foer = bruger ? tolkRettigheder(bruger.page_permissions) : [];
            // Alle sider, siden Brugere og ens egen adgang ændres ikke herfra
            const laast = bruger && (kb.harBrugerRet(foer) || bruger.id === mig(req).id);
            if (laast) return b.side ? stop(409, bruger.id === mig(req).id ? IKKE_SIG_SELV.ret : 'Adgangen ændres på siden Brugere') : null;
            const bevar = b.rolle ? rolle.siderTil(efter) : [];   // en anden opgave giver siden
            // Sider, klubben har givet i hånden, bliver, når en opgave fjernes (migration 106)
            const egne = bruger ? kb.tolkEgneSider(bruger.egne_sider) : [];
            const egneEfter = b.side ? (b.til ? [...egne, b.side] : egne.filter(k => k !== b.side)) : egne;
            const nye = giver ? [...new Set([...foer, ...beroerte])] : foer.filter(k => !beroerte.includes(k) || bevar.includes(k) || (b.rolle && egne.includes(k)));
            const perms = kb.normalizePagePermissions(nye, req.klubstyring);
            const tekst = (p) => kb.rettighederTekst(p);
            if (bruger) {
                if (b.side) await kb.gemEgneSider(q, bruger.id, egneEfter);
                if (tekst(foer) === tekst(nye)) return null;
                await q('UPDATE club_admins SET page_permissions = ? WHERE id = ?', [perms.value, bruger.id]);
                log.push(['rettigheder', bruger.username, `${tekst(foer)} → ${tekst(nye)}`]);
                return null;
            }
            if (!giver) return null;

            if (!harMinside(req)) return { slags: 'minside', tekst: `Opret ${m.fornavn} på siden Brugere for at give adgang` };
            const mail = normaliserMail(m.mail);
            if (mail.error || !mail.value) return { slags: 'mail', tekst: `${m.fornavn} skal have sin egen mail for at få adgang` };
            const samme = alle.find(x => (x.email || '').toLowerCase() === mail.value.toLowerCase());
            if (samme || await kb.mailOptaget(q, mail.value, null)) return { slags: 'bruger', tekst: 'En af klubbens brugere har allerede mailen' };
            const deles = etLogin.delesMail({ ...m, under18: under18(m) }, {
                medlemmer: (await q(`SELECT ${F} FROM medlemmer WHERE mail = ? AND udmeldt IS NULL`, [mail.value])).map(x => ({ ...x, under18: under18(x) })),
                kontakter: await q('SELECT navn FROM medlem_kontakter WHERE mail = ?', [mail.value]),
                logins: await q('SELECT navn FROM medlem_logins WHERE mail = ?', [mail.value])
            });
            if (deles.stop) return { slags: 'barn', tekst: `Mailen bruges også af ${deles.andre.join(' og ')}. ${m.fornavn} skal have sin egen mail for at få adgang` };
            if (deles.andre.length && b.egenMail !== true) stop(409, `Mailen bruges også af ${deles.andre.join(' og ')}`, { delesMed: deles.andre, mail: mail.value });
            const navn = etLogin.brugernavn(m, alle.flatMap(x => [x.username, x.email || '']));
            const r = await q('INSERT INTO club_admins (username, password_hash, email, page_permissions, must_change_password) VALUES (?, ?, ?, ?, 0)',
                [navn, hash, mail.value, perms.value]);
            if (b.side) await kb.gemEgneSider(q, r.insertId, [b.side]);
            await rolle.kobl(q, m.id, r.insertId);
            log.push(['oprettet', navn, `Adgang: ${tekst(nye)} (med login til Min side)`]);
            return null;
        });
        for (const l of log) await logAf(req, ...l);
        res.json({ success: true, mangler });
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
            if (nyePerms) {
                // Valgt her på Brugere = givet i hånden, undtagen de sider, der følger med en opgave og ikke var givet i hånden før
                const medOpgave = rolle.siderTil((await t.query('SELECT r.rolle FROM medlem_brugere b JOIN medlem_roller r ON r.medlem_id = b.medlem_id WHERE b.bruger_id = ?', [brugerId])
                    .catch(e => { if (e.code === 'ER_NO_SUCH_TABLE') return []; throw e; })).map(x => x.rolle));
                const egneFoer = kb.tolkEgneSider(bruger.egne_sider);
                await kb.gemEgneSider(t.query, brugerId, (efter || []).filter(k => !medOpgave.includes(k) || egneFoer.includes(k) || !foer || !foer.includes(k)));
            }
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
