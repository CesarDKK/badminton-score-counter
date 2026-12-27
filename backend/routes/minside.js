// Min side (klubstyring, etape 4): medlemmer og forældre logger selv ind på
// klubbens adresse, ser deres egen familie, opretter børn eller sig selv,
// inviterer den anden forælder og melder til hold.
//
// Alt herinde er afgrænset til loginnets egen familie (req.medlemLogin.familie_id).
// Hvordan et login får en familie, står i config/minside.js: kun med en bevist
// mail — aldrig på navn eller fødselsdato.
const express = require('express');
const bcrypt = require('bcrypt');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { medlemAuth, medlemToken } = require('../middleware/medlemAuth');
const { minsideLoginLimiter, minsideLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const ms = require('../config/minside');
const mail = require('../config/mail');
const medlemmer = require('../config/medlemmer');
const traening = require('../config/traening');
const { koebenhavnNu } = require('./tournaments');

router.use(kraevDel('minside'));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const harTraening = (req) => (req.klubstyring || []).includes('traening');
const adresse = (req) => `https://${req.clubSubdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}/minside.html`;
const klubNavn = (req) => req.klubNavn || 'klubben';

// ---------------------------------------------------------------------------
// Uden login: kode på mail, adgangskode og login
// ---------------------------------------------------------------------------

const MAIL_MANGLER = { error: 'Der kan ikke oprettes login endnu. Klubben åbner for det snart.', mailMangler: true };

// GET /api/minside/status → { mail } — kan der sendes koder på mail? Uden mail er
// oprettelse og glemt adgangskode lukket: mailen skal bekræftes, det springes ikke over.
router.get('/status', minsideLimiter, (req, res) => res.json({ mail: mail.kanSende() }));

// POST /api/minside/kode  { mail }
// Sender en kode til mailen — både til "opret login" og "glemt adgangskode".
// Svaret er det samme, uanset om mailen har et login.
router.post('/kode', minsideLoginLimiter, async (req, res, next) => {
    try {
        const adr = ms.normaliserMail(req.body && req.body.mail);
        if (!adr) return res.status(400).json({ error: 'Skriv en gyldig mailadresse' });
        if (!mail.kanSende()) return res.status(503).json(MAIL_MANGLER);
        await query('DELETE FROM medlem_login_koder WHERE udloeber < UTC_TIMESTAMP() - INTERVAL 1 DAY');
        const { n } = await queryOne('SELECT COUNT(*) AS n FROM medlem_login_koder WHERE mail = ? AND oprettet > UTC_TIMESTAMP() - INTERVAL 15 MINUTE', [adr]);
        if (Number(n) >= ms.KODER_PR_KVARTER) {
            return res.status(429).json({ error: 'Der er lige sendt koder til den mail. Se i indbakken og under spam, eller prøv igen om et kvarter.' });
        }
        const kode = ms.nyKode();
        await query(`INSERT INTO medlem_login_koder (mail, kode_aftryk, udloeber, oprettet)
                     VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL ${ms.KODE_MINUTTER} MINUTE, UTC_TIMESTAMP())`,
            [adr, ms.kodeAftryk(req.clubSubdomain, adr, kode)]);
        const sendt = await mail.send({
            til: adr, emne: `Din kode til ${klubNavn(req)}: ${kode}`,
            tekst: `Hej\n\nDin kode til Min side hos ${klubNavn(req)} er:\n\n    ${kode}\n\nKoden gælder i ${ms.KODE_MINUTTER} minutter. Har du ikke selv bedt om den, kan du se bort fra denne mail.\n\nVenlig hilsen\n${klubNavn(req)}`
        });
        if (!sendt) return res.status(503).json({ error: 'Mailen kunne ikke sendes lige nu. Prøv igen om lidt.' });
        res.json({ success: true, minutter: ms.KODE_MINUTTER });
    } catch (error) {
        next(error);
    }
});

// POST /api/minside/adgangskode  { mail, kode, adgangskode } → { token }
// Koden fra mailen beviser mailen. Findes loginnet ikke, oprettes det; findes
// det, får det den nye adgangskode (og alle gamle sessioner ender).
router.post('/adgangskode', minsideLoginLimiter, async (req, res, next) => {
    try {
        const b = req.body || {};
        const adr = ms.normaliserMail(b.mail);
        const kodeFejl = ms.tjekKodeord(b.adgangskode);
        if (!adr) return res.status(400).json({ error: 'Skriv en gyldig mailadresse' });
        if (kodeFejl) return res.status(400).json({ error: kodeFejl });
        const hash = await bcrypt.hash(b.adgangskode, 10);

        const login = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const k = await qOne('SELECT id, kode_aftryk, forsoeg FROM medlem_login_koder WHERE mail = ? AND udloeber > UTC_TIMESTAMP() ORDER BY id DESC LIMIT 1 FOR UPDATE', [adr]);
            if (!k || k.forsoeg >= ms.KODE_FORSOEG) throw fejl(400, 'Koden er udløbet. Bed om en ny kode.');
            if (!ms.sammeAftryk(k.kode_aftryk, ms.kodeAftryk(req.clubSubdomain, adr, b.kode))) {
                return { forkert: k.id };
            }
            await q('DELETE FROM medlem_login_koder WHERE mail = ?', [adr]);
            const findes = await qOne('SELECT id FROM medlem_logins WHERE mail = ? FOR UPDATE', [adr]);
            if (findes) {
                await q('UPDATE medlem_logins SET kode_hash = ?, version = version + 1, fejl = 0, spaerret_til = NULL, sidst_ind = UTC_TIMESTAMP() WHERE id = ?', [hash, findes.id]);
            } else {
                await q('INSERT INTO medlem_logins (mail, kode_hash, sidst_ind) VALUES (?, ?, UTC_TIMESTAMP())', [adr, hash]);
            }
            const l = await qOne('SELECT id, mail, navn, telefon, familie_id, version FROM medlem_logins WHERE mail = ?', [adr]);
            await kobl(q, qOne, l);
            return l;
        });
        if (login.forkert) {
            // Uden for transaktionen, så forsøget tælles, selv om kaldet svarer med en fejl
            await query('UPDATE medlem_login_koder SET forsoeg = forsoeg + 1 WHERE id = ?', [login.forkert]);
            return res.status(400).json({ error: 'Koden passer ikke. Se efter i mailen, og prøv igen.' });
        }
        res.json({ success: true, token: medlemToken(login, req.clubSubdomain) });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

const FORKERT = 'Mail eller adgangskode passer ikke';
// En hash at sammenligne med, når mailen ikke har et login: så tager et forkert
// gæt lige så lang tid, og svaret røber ikke, om mailen findes
const TOM_HASH = bcrypt.hashSync('ingen-bruger-' + Math.random(), 10);

// POST /api/minside/login  { mail, adgangskode } → { token }
router.post('/login', minsideLoginLimiter, async (req, res, next) => {
    try {
        const b = req.body || {};
        const adr = ms.normaliserMail(b.mail);
        const kode = typeof b.adgangskode === 'string' ? b.adgangskode.slice(0, 300) : '';
        if (!adr || !kode) return res.status(400).json({ error: 'Skriv mail og adgangskode' });
        const l = await queryOne('SELECT id, mail, navn, telefon, familie_id, version, kode_hash, (spaerret_til > UTC_TIMESTAMP()) AS spaerret FROM medlem_logins WHERE mail = ?', [adr]);
        const passer = await bcrypt.compare(kode, l ? l.kode_hash : TOM_HASH);
        if (l && l.spaerret) {
            return res.status(429).json({ error: `For mange forkerte forsøg. Vent ${ms.SPAERRET_MINUTTER} minutter, eller vælg "Glemt adgangskode".` });
        }
        if (!l || !passer) {
            if (l) {
                // MySQL regner venstre mod højre: i IF er fejl allerede talt op
                await query(`UPDATE medlem_logins SET fejl = fejl + 1,
                             spaerret_til = IF(fejl >= ?, UTC_TIMESTAMP() + INTERVAL ${ms.SPAERRET_MINUTTER} MINUTE, spaerret_til) WHERE id = ?`, [ms.FEJL_FOER_SPAERRING, l.id]);
            }
            return res.status(401).json({ error: FORKERT });
        }
        await query('UPDATE medlem_logins SET fejl = 0, spaerret_til = NULL, sidst_ind = UTC_TIMESTAMP() WHERE id = ?', [l.id]);
        // En invitation eller en mail, klubben har lagt ind siden sidst
        if (!l.familie_id) await transaktion(({ query: q, queryOne: qOne }) => kobl(q, qOne, l));
        res.json({ success: true, token: medlemToken(l, req.clubSubdomain) });
    } catch (error) {
        next(error);
    }
});

// Kobler et login uden familie til den familie, dets (beviste) mail hører til.
// Den mail, klubben har stående, går forud for en invitation: ellers kunne en
// fremmed invitere en forælders mail og dermed holde forælderen væk fra sine børn.
async function kobl(q, qOne, login) {
    if (login.familie_id) return;
    let familieId = null;
    const hit = ms.familieForMail(login.mail,
        await q('SELECT familie_id, mail FROM medlem_kontakter WHERE mail = ?', [login.mail]),
        await q('SELECT id, familie_id, mail FROM medlemmer WHERE mail = ? AND udmeldt IS NULL', [login.mail]));
    if (hit && hit.familieId) familieId = hit.familieId;
    if (hit && hit.medlemId) {
        // Et medlem uden familie (typisk en voksen): får en familie for sig selv
        const m = await qOne('SELECT id, fornavn, efternavn FROM medlemmer WHERE id = ? FOR UPDATE', [hit.medlemId]);
        familieId = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [`${m.fornavn} ${m.efternavn}`.trim().slice(0, 120)])).insertId;
        await q('UPDATE medlemmer SET familie_id = ? WHERE id = ?', [familieId, m.id]);
    }
    if (!familieId) {
        const inv = await qOne(`SELECT i.familie_id FROM medlem_invitationer i JOIN medlem_familier f ON f.id = i.familie_id
                                WHERE i.mail = ? AND i.udloeber > UTC_TIMESTAMP() ORDER BY i.id DESC LIMIT 1`, [login.mail]);
        if (inv) familieId = inv.familie_id;
    }
    await q('DELETE FROM medlem_invitationer WHERE mail = ?', [login.mail]);
    if (!familieId) return;
    await q('UPDATE medlem_logins SET familie_id = ? WHERE id = ?', [familieId, login.id]);
    login.familie_id = familieId;
    // Klubbens oplysninger om forælderen bruges, indtil personen selv retter dem
    const k = await qOne("SELECT navn, telefon FROM medlem_kontakter WHERE familie_id = ? AND mail = ? ORDER BY id LIMIT 1", [familieId, login.mail]);
    if (k && !login.navn) {
        await q('UPDATE medlem_logins SET navn = ?, telefon = ? WHERE id = ?', [k.navn, k.telefon, login.id]);
        login.navn = k.navn; login.telefon = k.telefon;
    }
}

// ---------------------------------------------------------------------------
// Med login
// ---------------------------------------------------------------------------
router.use(minsideLimiter, medlemAuth);

const mig = (req) => req.medlemLogin;

// Holdene til en familie: dem medlemmerne står på, og dem der er åbne for tilmelding
async function holdFor(req, medlemIder, idag) {
    if (!harTraening(req)) return { paa: [], aabne: [] };
    const [hold, tider, optaget, paa] = await Promise.all([
        query(`SELECT id, navn, gruppe, pladser, traener, tilmelding, ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut
               FROM traeningshold WHERE saeson_slut >= ? ORDER BY FIELD(gruppe, 'ungdom', 'senior', 'motionist'), navn, id`, [idag]),
        query(`SELECT hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner FROM traeningshold_tider ORDER BY ugedag, fra, id`),
        query("SELECT hold_id, COUNT(*) AS n FROM traeningshold_medlemmer WHERE status = 'plads' GROUP BY hold_id"),
        medlemIder.length ? query(`SELECT hold_id, medlem_id, status FROM traeningshold_medlemmer WHERE medlem_id IN (${medlemIder.map(() => '?').join(',')})`, medlemIder) : []
    ]);
    const vis = (h) => {
        const n = Number((optaget.find(o => o.hold_id === h.id) || {}).n || 0);
        return { id: h.id, navn: h.navn, gruppe: h.gruppe, traener: h.traener, pladser: h.pladser,
            fuldt: h.pladser != null && n >= h.pladser, ledige: h.pladser == null ? null : Math.max(0, h.pladser - n),
            tidTekst: traening.tiderTekst(tider.filter(t => t.hold_id === h.id)) };
    };
    return {
        paa: paa.map(p => ({ medlem_id: p.medlem_id, status: p.status, hold: hold.find(h => h.id === p.hold_id) }))
            .filter(p => p.hold).map(p => ({ medlem_id: p.medlem_id, status: p.status, aaben: !!p.hold.tilmelding, ...vis(p.hold) })),
        aabne: hold.filter(h => h.tilmelding).map(vis)
    };
}

// GET /api/minside → alt, hvad Min side viser: mig, min familie og holdene
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const l = mig(req);
        const fid = l.familie_id;
        const [familie, voksne, inviteret, liste] = fid ? await Promise.all([
            queryOne('SELECT id, navn FROM medlem_familier WHERE id = ?', [fid]),
            query('SELECT id, navn, mail FROM medlem_logins WHERE familie_id = ? ORDER BY id', [fid]),
            query('SELECT id, mail FROM medlem_invitationer WHERE familie_id = ? AND udloeber > UTC_TIMESTAMP() ORDER BY id', [fid]),
            query(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, mail, telefon, adresse, postnr, bynavn, selvoprettet
                   FROM medlemmer WHERE familie_id = ? AND udmeldt IS NULL ORDER BY foedselsdato IS NULL, foedselsdato DESC, id`, [fid])
        ]) : [null, [], [], []];
        const hold = await holdFor(req, liste.map(m => m.id), idag);
        res.json({
            klub: klubNavn(req), idag, medHold: harTraening(req),
            mig: { mail: l.mail, navn: l.navn, telefon: l.telefon },
            familie: familie ? {
                navn: familie.navn,
                voksne: voksne.map(v => ({ navn: v.navn, mail: v.mail, mig: v.id === l.id })),
                inviteret
            } : null,
            medlemmer: liste.map(m => ({
                ...m, selvoprettet: !!m.selvoprettet, aldersgruppe: medlemmer.aldersgruppe(m.foedselsdato, idag),
                hold: hold.paa.filter(p => p.medlem_id === m.id).map(({ medlem_id, ...p }) => p)
            })),
            hold: hold.aabne
        });
    } catch (error) {
        next(error);
    }
});

// PUT /api/minside/profil  { navn, telefon } — mit eget navn og telefonnummer.
// Står jeg som forælder i familien (samme mail), rettes det også dér.
router.put('/profil', async (req, res, next) => {
    try {
        const v = ms.normaliserProfil(req.body);
        if (v.error) return res.status(400).json({ error: v.error });
        const l = mig(req);
        await transaktion(async ({ query: q }) => {
            await q('UPDATE medlem_logins SET navn = ?, telefon = ? WHERE id = ?', [v.value.navn, v.value.telefon, l.id]);
            if (l.familie_id) await gemSomForaelder(q, l.familie_id, { ...l, ...v.value });
        });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// Loginnet står som forælder på familien, så træneren og klubben kan se navn og telefon
async function gemSomForaelder(q, familieId, l) {
    if (!l.navn) return;
    const r = await q('UPDATE medlem_kontakter SET navn = ?, telefon = ? WHERE familie_id = ? AND mail = ?', [l.navn, l.telefon, familieId, l.mail]);
    if (!r.affectedRows && !(await q('SELECT id FROM medlem_kontakter WHERE familie_id = ? AND mail = ?', [familieId, l.mail])).length) {
        await q('INSERT INTO medlem_kontakter (familie_id, navn, mail, telefon) VALUES (?, ?, ?, ?)', [familieId, l.navn, l.mail, l.telefon]);
    }
}

// Medlemmet skal være i min familie — ellers findes det ikke for mig
async function mitMedlem(qOne, req, id) {
    const m = mig(req).familie_id
        ? await qOne(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, type, selvoprettet FROM medlemmer WHERE id = ? AND familie_id = ? AND udmeldt IS NULL`,
            [Number(id) || 0, mig(req).familie_id])
        : null;
    if (!m) throw fejl(404, 'Medlemmet findes ikke');
    return m;
}

const KONTAKT = ['mail', 'telefon', 'adresse', 'postnr', 'bynavn'];

// POST /api/minside/medlemmer  { fornavn, efternavn, foedselsdato, koen, erMig }
// Et nyt medlem i min familie: et barn, eller mig selv (erMig). Har jeg ingen
// familie endnu, oprettes den her. Medlemmet mærkes som selvoprettet, og ligner
// det et, klubben har i forvejen, er det klubben, der slår dem sammen.
router.post('/medlemmer', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const l = mig(req);
        const b = req.body || {};
        if (!l.navn) return res.status(400).json({ error: 'Skriv først dit eget navn' });
        if (!b.foedselsdato) return res.status(400).json({ error: 'Fødselsdatoen mangler' });
        const v = medlemmer.normaliserMedlem({
            fornavn: b.fornavn, efternavn: b.efternavn, foedselsdato: b.foedselsdato, koen: b.koen,
            mail: b.erMig ? l.mail : '', telefon: b.erMig ? l.telefon : '', adresse: b.adresse, postnr: b.postnr, bynavn: b.bynavn
        }, idag);
        if (v.error) return res.status(400).json({ error: v.error });
        const m = v.value;
        if (!m.efternavn) return res.status(400).json({ error: 'Efternavn mangler' });

        const id = await transaktion(async ({ query: q, queryOne: qOne }) => {
            let fid = l.familie_id;
            if (fid) {
                const i = await q(`SELECT fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE familie_id = ? FOR UPDATE`, [fid]);
                if (i.length >= ms.MAKS_MEDLEMMER) throw fejl(400, 'Der kan ikke være flere medlemmer i familien. Kontakt klubben.');
                if (i.some(x => medlemmer.noegle(x) === medlemmer.noegle(m))) throw fejl(400, `${m.fornavn} står allerede i familien`);
            } else {
                fid = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [`Familien ${ms.efternavnAf(l.navn) || m.efternavn}`.slice(0, 120)])).insertId;
                await q('UPDATE medlem_logins SET familie_id = ? WHERE id = ?', [fid, l.id]);
            }
            await gemSomForaelder(q, fid, l);
            const r = await q(`INSERT INTO medlemmer (fornavn, efternavn, foedselsdato, koen, type, mail, telefon, adresse, postnr, bynavn, indmeldt, familie_id, selvoprettet, aendret_af)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, 'Min side')`,
                [m.fornavn, m.efternavn, m.foedselsdato, m.koen, m.type, m.mail, m.telefon, m.adresse, m.postnr, m.bynavn, idag, fid]);
            return r.insertId;
        });
        res.status(201).json({ success: true, id });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/minside/medlemmer/:id — mail, telefon og adresse. Navn, fødselsdato og
// køn kan kun rettes på et medlem, familien selv har oprettet; resten er klubbens.
router.put('/medlemmer/:id(\\d+)', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const m = await mitMedlem(queryOne, req, req.params.id);
        const egne = m.selvoprettet ? { fornavn: b.fornavn, efternavn: b.efternavn, foedselsdato: b.foedselsdato, koen: b.koen }
            : { fornavn: m.fornavn, efternavn: m.efternavn, foedselsdato: m.foedselsdato, koen: m.koen };
        const v = medlemmer.normaliserMedlem({ ...egne, type: m.type, ...Object.fromEntries(KONTAKT.map(k => [k, b[k]])) }, idag);
        if (v.error) return res.status(400).json({ error: v.error });
        if (m.selvoprettet && (!v.value.foedselsdato || !v.value.efternavn)) return res.status(400).json({ error: 'Navn og fødselsdato skal udfyldes' });
        const n = v.value;
        await query(`UPDATE medlemmer SET fornavn = ?, efternavn = ?, foedselsdato = ?, koen = ?, mail = ?, telefon = ?, adresse = ?, postnr = ?, bynavn = ?, aendret_af = 'Min side'
                     WHERE id = ? AND familie_id = ?`,
            [n.fornavn, n.efternavn, n.foedselsdato, n.koen, n.mail, n.telefon, n.adresse, n.postnr, n.bynavn, m.id, mig(req).familie_id]);
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/minside/invitationer  { mail } — inviter den anden forælder.
// Svaret er det samme, uanset om mailen findes i klubben i forvejen.
router.post('/invitationer', async (req, res, next) => {
    try {
        const l = mig(req);
        const adr = ms.normaliserMail(req.body && req.body.mail);
        if (!adr) return res.status(400).json({ error: 'Skriv en gyldig mailadresse' });
        if (!l.familie_id) return res.status(400).json({ error: 'Opret først et medlem i familien' });
        if (adr === l.mail) return res.status(400).json({ error: 'Det er din egen mail' });
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            if (!mail.kanSende()) throw Object.assign(fejl(503, 'Der kan ikke sendes invitationer endnu. Klubben åbner for det snart.'), { mailMangler: true });
            if (await qOne('SELECT id FROM medlem_logins WHERE mail = ? AND familie_id = ?', [adr, l.familie_id])) throw fejl(400, 'Den mail har allerede adgang til familien');
            const { n } = await qOne('SELECT COUNT(*) AS n FROM medlem_invitationer WHERE familie_id = ? AND mail <> ?', [l.familie_id, adr]);
            if (Number(n) >= ms.MAKS_INVITATIONER) throw fejl(400, 'Der er for mange invitationer i gang. Fjern en af dem først.');
            await q(`INSERT INTO medlem_invitationer (familie_id, mail, af_login_id, udloeber) VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${ms.INVITATION_DAGE} DAY)
                     ON DUPLICATE KEY UPDATE af_login_id = VALUES(af_login_id), udloeber = VALUES(udloeber)`, [l.familie_id, adr, l.id]);
            // Har mailen allerede et login uden familie, kommer det ind med det samme: mailen er bevist
            const andet = await qOne('SELECT id, mail, navn, telefon, familie_id, version FROM medlem_logins WHERE mail = ? AND familie_id IS NULL FOR UPDATE', [adr]);
            if (andet) { await kobl(q, qOne, andet); await gemSomForaelder(q, l.familie_id, andet); }
        });
        await mail.send({
            til: adr, emne: `${l.navn || 'En forælder'} har inviteret dig til Min side hos ${klubNavn(req)}`,
            tekst: `Hej\n\n${l.navn || 'En forælder'} har inviteret dig til familiens side hos ${klubNavn(req)}. Her kan du se familiens medlemmer og hold.\n\nSådan kommer du ind:\n1. Åbn ${adresse(req)}\n2. Vælg "Opret login", og brug denne mailadresse (${adr}).\n\nInvitationen gælder i ${ms.INVITATION_DAGE} dage. Kender du ikke afsenderen, kan du se bort fra denne mail.\n\nVenlig hilsen\n${klubNavn(req)}`
        });
        res.status(201).json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/minside/invitationer/:id — fortryd en invitation fra min familie
router.delete('/invitationer/:id(\\d+)', async (req, res, next) => {
    try {
        const r = await query('DELETE FROM medlem_invitationer WHERE id = ? AND familie_id = ?', [req.params.id, mig(req).familie_id || 0]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Invitationen findes ikke længere' });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// POST /api/minside/hold/:id/tilmeld  { medlem_id } → { status: 'plads' | 'venteliste' }
// Kun hold, klubben har åbnet for tilmelding, og kun medlemmer i min familie.
// Man får pladsen ved tilmelding; er holdet fuldt, kommer man på venteliste.
router.post('/hold/:id(\\d+)/tilmeld', kraevDel('traening'), async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const status = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const m = await mitMedlem(qOne, req, req.body && req.body.medlem_id);
            const h = await qOne('SELECT id, pladser FROM traeningshold WHERE id = ? AND tilmelding = TRUE AND saeson_slut >= ? FOR UPDATE', [req.params.id, idag]);
            if (!h) throw fejl(404, 'Holdet er ikke åbent for tilmelding');
            if (await qOne('SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [h.id, m.id])) throw fejl(400, `${m.fornavn} står allerede på holdet`);
            const { n } = await qOne("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND status = 'plads'", [h.id]);
            const s = traening.nyStatus(h.pladser, Number(n));
            await q('INSERT INTO traeningshold_medlemmer (hold_id, medlem_id, status) VALUES (?, ?, ?)', [h.id, m.id, s]);
            return s;
        });
        res.status(201).json({ success: true, status });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/minside/hold/:id/tilmeld/:medlemId — meld fra igen (plads eller venteliste)
router.delete('/hold/:id(\\d+)/tilmeld/:medlemId(\\d+)', kraevDel('traening'), async (req, res, next) => {
    try {
        const m = await mitMedlem(queryOne, req, req.params.medlemId);
        const r = await query('DELETE FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [req.params.id, m.id]);
        if (!r.affectedRows) return res.status(404).json({ error: `${m.fornavn} står ikke på holdet` });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/minside/logud-alle — alle mine sessioner ender (også denne)
router.post('/logud-alle', async (req, res, next) => {
    try {
        await query('UPDATE medlem_logins SET version = version + 1 WHERE id = ?', [mig(req).id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
