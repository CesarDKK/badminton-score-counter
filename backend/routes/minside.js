// Min side (klubstyring, etape 4): medlemmer og forældre logger selv ind på
// klubbens adresse, ser deres egen familie, opretter børn eller sig selv,
// inviterer den anden forælder og melder til hold.
//
// Alt herinde er afgrænset til loginnets egne familier (req.medlemLogin.familier).
// Hvordan et login får en familie, står i config/minside.js: kun med en bevist
// mail — aldrig på navn eller fødselsdato.
const express = require('express');
const bcrypt = require('bcrypt');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { medlemAuth, medlemToken } = require('../middleware/medlemAuth');
const { minsideLoginLimiter, minsideLimiter, invitationLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const ms = require('../config/minside');
const mail = require('../config/mail');
const medlemmer = require('../config/medlemmer');
const traening = require('../config/traening');
const tilbud = require('../config/tilbud');
const aflysning = require('../config/aflysning');
const betaling = require('../config/betaling');
const billeder = require('../config/billeder');
const betalingRuter = require('./betaling');
const fritagelse = require('../config/fritagelse');
const arr = require('../config/arrangementer');
const arrangementer = require('./arrangementer');
const etLogin = require('../config/etLogin');
const { koebenhavnNu } = require('./tournaments');

router.use(kraevDel('minside'));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));
const harTraening = (req) => (req.klubstyring || []).includes('traening');
const harBetaling = (req) => harTraening(req) && (req.klubstyring || []).includes('betaling');
const harBilleder = (req) => (req.klubstyring || []).includes('billeder');
const harArrangementer = (req) => (req.klubstyring || []).includes('arrangementer');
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
            koder: true, til: adr, emne: `Din kode til ${klubNavn(req)}: ${kode}`,
            tekst: `Hej\n\nHer er din kode til Min side hos ${klubNavn(req)}:\n\n    ${kode}\n\nSkriv den på siden, hvor du bad om den. Den gælder i ${ms.KODE_MINUTTER} minutter.\n\nHar du ikke selv bedt om en kode, skal du ikke gøre noget.\n\nTryk ikke på "Afmeld" i dit mailprogram. Så kan vi ikke sende dig koder, næste gang du skal bruge en.\n\nVenlig hilsen\n${klubNavn(req)}`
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
                await q('UPDATE medlem_login_koder SET forsoeg = forsoeg + 1 WHERE id = ?', [k.id]);
                return { forkert: k.id };
            }
            await q('DELETE FROM medlem_login_koder WHERE mail = ?', [adr]);
            const findes = await qOne('SELECT id FROM medlem_logins WHERE mail = ? FOR UPDATE', [adr]);
            if (findes) {
                await q('UPDATE medlem_logins SET kode_hash = ?, version = version + 1, fejl = 0, spaerret_til = NULL, sidst_ind = UTC_TIMESTAMP() WHERE id = ?', [hash, findes.id]);
            } else {
                await q('INSERT INTO medlem_logins (mail, kode_hash, sidst_ind) VALUES (?, ?, UTC_TIMESTAMP())', [adr, hash]);
            }
            const l = await qOne('SELECT id, mail, navn, telefon, version FROM medlem_logins WHERE mail = ?', [adr]);
            await kobl(q, qOne, l);
            return l;
        });
        if (login.forkert) {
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
        const l = await queryOne('SELECT id, mail, navn, telefon, version, kode_hash, (spaerret_til > UTC_TIMESTAMP()) AS spaerret FROM medlem_logins WHERE mail = ?', [adr]);
        const passer = await bcrypt.compare(kode, l ? l.kode_hash : TOM_HASH);
        // Et spærret login svarer som et forkert gæt: ellers røbede svaret, at mailen har et login (og med
        // den rigtige kode, at koden passer). "Glemt adgangskode" åbner det igen med det samme.
        if (l && l.spaerret) return res.status(401).json({ error: FORKERT });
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
        await transaktion(({ query: q, queryOne: qOne }) => kobl(q, qOne, l));
        res.json({ success: true, token: medlemToken(l, req.clubSubdomain) });
    } catch (error) {
        next(error);
    }
});

// Kobler et login til de familier, dets (beviste) mail hører til. Kører ved
// hvert login, så det, der er kommet til siden sidst, kommer med.
//   - Familier, hvor klubben har mailen stående, kommer altid med.
//   - Har loginnet derefter ingen familie, kommer det ind i den, det senest er
//     inviteret til (den inviterede forælder, der opretter sit login).
//   - Har loginnet en familie i forvejen, bliver en invitation stående, til
//     personen selv tager imod den på Min side. Ellers kunne en fremmed skrive
//     sig ind på en andens side — og på svaret se, at mailen har et login.
async function kobl(q, qOne, login) {
    const har = (await q('SELECT familie_id FROM medlem_login_familier WHERE login_id = ?', [login.id])).map(r => r.familie_id);
    const nye = [];
    const hit = ms.familierForMail(login.mail,
        await q('SELECT familie_id, mail FROM medlem_kontakter WHERE mail = ?', [login.mail]),
        await q('SELECT id, familie_id, mail FROM medlemmer WHERE mail = ? AND udmeldt IS NULL', [login.mail]));
    for (const fid of hit.familieIder) if (!har.includes(fid)) nye.push(fid);
    for (const mid of hit.medlemIder) {
        // Et medlem uden familie (typisk en voksen): får en familie for sig selv
        const m = await qOne('SELECT id, fornavn, efternavn, familie_id FROM medlemmer WHERE id = ? FOR UPDATE', [mid]);
        if (!m || m.familie_id) continue;
        const fid = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [`${m.fornavn} ${m.efternavn}`.trim().slice(0, 120)])).insertId;
        await q('UPDATE medlemmer SET familie_id = ? WHERE id = ?', [fid, m.id]);
        nye.push(fid);
    }
    if (!har.length && !nye.length) {
        const inv = await qOne(`SELECT i.familie_id FROM medlem_invitationer i JOIN medlem_familier f ON f.id = i.familie_id
                                WHERE i.mail = ? AND i.udloeber > UTC_TIMESTAMP() ORDER BY i.id DESC LIMIT 1`, [login.mail]);
        if (inv) nye.push(inv.familie_id);
    }
    // Invitationer, der er brugt, udløbet eller til en familie, loginnet nu står i, er færdige
    const inde = [...har, ...nye];
    await q(`DELETE FROM medlem_invitationer WHERE mail = ? AND (udloeber <= UTC_TIMESTAMP()${inde.length ? ` OR familie_id IN (${inde.map(() => '?').join(',')})` : ''})`, [login.mail, ...inde]);
    for (const fid of nye) await q('INSERT IGNORE INTO medlem_login_familier (login_id, familie_id) VALUES (?, ?)', [login.id, fid]);
    login.familier = [...har, ...nye];
    if (!nye.length || login.navn) return;
    // Klubbens oplysninger om forælderen bruges, indtil personen selv retter dem
    const k = await qOne(`SELECT navn, telefon FROM medlem_kontakter WHERE mail = ? AND navn <> '' AND familie_id IN (${nye.map(() => '?').join(',')}) ORDER BY id LIMIT 1`, [login.mail, ...nye]);
    if (k) {
        await q('UPDATE medlem_logins SET navn = ?, telefon = ? WHERE id = ?', [k.navn, k.telefon, login.id]);
        login.navn = k.navn; login.telefon = k.telefon;
    }
}

// ---------------------------------------------------------------------------
// Med login
// ---------------------------------------------------------------------------
router.use(minsideLimiter, medlemAuth);

const mig = (req) => req.medlemLogin;

// Klubbens ferier og lukkedage, der ikke er forbi
const kommendeFridage = (idag) => query(`SELECT ${D('fra')} AS fra, ${D('til')} AS til, navn FROM traening_fridage WHERE til >= ? ORDER BY fra, id`, [idag]);

// Holdene til mine familier: dem medlemmerne står på, og dem der er åbne for tilmelding
async function holdFor(req, medlemIder, idag) {
    if (!harTraening(req)) return { paa: [], aabne: [], aftale: [], plan: [], fridage: [] };
    const [hold, tider, optaget, paa, fridage, aflysninger, holdt] = await Promise.all([
        query(`SELECT id, navn, gruppe, pladser, traener, tilmelding, tilmelding_form, alder_fra, alder_til, pris, rabat, ${D('saeson_start')} AS saeson_start, ${D('saeson_slut')} AS saeson_slut
               FROM traeningshold WHERE saeson_slut >= ? AND kladde = FALSE ORDER BY FIELD(gruppe, 'ungdom', 'senior', 'motionist'), navn, id`, [idag]),
        query(`SELECT hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal FROM traeningshold_tider ORDER BY ugedag, fra, id`),
        query("SELECT hold_id, COUNT(*) AS n FROM traeningshold_medlemmer WHERE status = 'plads' GROUP BY hold_id"),
        medlemIder.length ? query(`SELECT hold_id, medlem_id, status FROM traeningshold_medlemmer WHERE medlem_id IN (${medlemIder.map(() => '?').join(',')})`, medlemIder) : [],
        kommendeFridage(idag),
        aflysning.hent(query, idag),
        // Pladser, der holdes til et tilbud, er optaget
        tilbud.holdtePladser(query, idag)
    ]);
    const kl = aflysning.klokkenNu();
    const aflystFor = (h) => aflysninger.filter(a => a.hold_id === h.id);
    const aflyste = (h) => aflysning.aflyste(h, tiderFor(h), fridage, aflystFor(h), idag, kl);
    const tiderFor = (h) => tider.filter(t => t.hold_id === h.id);
    const vis = (h) => {
        const n = Number((optaget.find(o => o.hold_id === h.id) || {}).n || 0) + (holdt.get(h.id) || 0);
        return { id: h.id, navn: h.navn, gruppe: h.gruppe, traener: h.traener, pladser: h.pladser, alder: tilbud.alderTekst(h),
            ...(harBetaling(req) ? { pris: h.pris, kanRabat: !!h.rabat, saeson: betaling.saeson(h.saeson_slut) } : {}),
            fuldt: h.pladser != null && n >= h.pladser, ledige: h.pladser == null ? null : Math.max(0, h.pladser - n),
            tidTekst: traening.tiderTekst(tiderFor(h)), tidLinjer: traening.tiderLinjer(tiderFor(h)) };
    };
    return {
        paa: paa.map(p => ({ medlem_id: p.medlem_id, status: p.status, hold: hold.find(h => h.id === p.hold_id) }))
            .filter(p => p.hold).map(p => ({ medlem_id: p.medlem_id, status: p.status, aaben: !!p.hold.tilmelding, ...vis(p.hold),
                naeste: traening.naesteTraening(p.hold, tiderFor(p.hold), [...fridage, ...aflysning.somFridage(aflystFor(p.hold))], idag, kl),
                aflyste: aflyste(p.hold) })),
        aabne: hold.filter(h => h.tilmelding).map(vis),
        // Hold, hvor man spørger om plads i stedet for at melde til
        aftale: hold.filter(h => h.tilmelding_form === 'aftale').map(h => ({ ...vis(h), efterAftale: true })),
        // Ugeplanen: alle sæsonens hold med tider og baner — ingen personer. Af en aflysning
        // kun datoen: beskeden er skrevet til holdet
        plan: hold.map(h => ({ navn: h.navn, gruppe: h.gruppe, saeson_start: h.saeson_start, saeson_slut: h.saeson_slut,
            tider: tiderFor(h).map(({ ugedag, fra, til, baner, hal }) => ({ ugedag, fra, til, baner, hal })), aflyst: aflyste(h).map(a => a.dato) })).filter(h => h.tider.length),
        fridage
    };
}

router.holdFor = holdFor;

// Tilbud om plads til mine familier (config/tilbud.js): de åbne, dem vi har svaret
// "andet hold" eller "stopper" på, og de nylige ja og nej, så svaret kan ses.
//   kan: kan svaret gives eller ændres nu?  maaSvare: må JEG svare? (en spiller under
//   18 kan ikke selv sige ja: det kan kun en voksen)
async function tilbudFor(req, liste, idag, krav, fri) {
    if (!liste.length) return [];
    const l = mig(req);
    const ts = await query(`SELECT ${tilbud.TILBUD}, ${D('h.saeson_start')} AS saeson_start, ${D('h.saeson_slut')} AS saeson_slut, h.traener, h.rabat, h.alder_fra, h.alder_til, h.pris AS hold_pris
                            FROM hold_tilbud t JOIN traeningshold h ON h.id = t.hold_id
                            WHERE t.medlem_id IN (${liste.map(() => '?').join(',')}) AND t.status <> 'trukket'
                              AND (t.status IN ('aabent', 'andet', 'stop') OR t.svaret > UTC_TIMESTAMP() - INTERVAL 14 DAY OR (t.status = 'ja' AND h.saeson_start > ?))
                            ORDER BY t.frist, t.id`, [...liste.map(m => m.id), idag]);
    if (!ts.length) return [];
    const tider = await query(`SELECT hold_id, ugedag, ${T('fra')} AS fra, ${T('til')} AS til, baner, hal FROM traeningshold_tider WHERE hold_id IN (${ts.map(() => '?').join(',')}) ORDER BY ugedag, fra, id`, ts.map(t => t.hold_id));
    // Sæsonens betalingsdato, når den ikke er nået: så ved familien, hvornår et ja skal betales
    const datoer = harBetaling(req) ? new Map((await query(`SELECT saeson, ${D('forfalder')} AS dato FROM saeson_betaling WHERE forfalder >= ?`, [idag])).map(r => [r.saeson, r.dato])) : new Map();
    const barn = tilbud.erBarn(l, liste, idag);
    return ts.filter(t => !(t.status === 'aabent' && t.frist < idag)).map(t => {
        const m = liste.find(x => x.id === t.medlem_id);
        const saeson = betaling.saeson(t.saeson_slut);
        const mine = krav.filter(k => k.medlem_id === m.id && k.saeson === saeson && !k.arrangement_id)
            .map(k => ({ id: k.id, fuld_pris: k.fuld_pris, rabat: k.kanRabat, betalt: k.betalt, tilbagebetalt: k.tilbagebetalt, fritaget: !!k.fritaget }));
        const pris = harBetaling(req) && t.pris > 0 && t.status !== 'ja'
            ? betaling.tilbud(mine, { pris: t.pris, rabat: !!t.rabat, fritaget: !!fritagelse.gaelder(fri, { medlem_id: m.id, hold_id: t.hold_id, saeson }) }) : { fuld: t.pris, betal: t.pris };
        const nu = medlemmer.aldersgruppe(m.foedselsdato, idag), saa = tilbud.gruppeISaeson(m.foedselsdato, t);
        return { id: t.id, medlem_id: m.id, hold_id: t.hold_id, hold: t.hold_navn, status: t.status, frist: t.frist, besked: t.besked,
            tidLinjer: traening.tiderLinjer(tider.filter(x => x.hold_id === t.hold_id)), traener: t.traener,
            ...(harBetaling(req) ? { pris: pris.betal, fuld: pris.fuld, senest: pris.betal > 0 ? datoer.get(saeson) || null : null } : {}),
            kommende: t.saeson_start > idag, saeson, rykker: nu && saa && nu !== saa && nu !== 'Senior' ? { fra: nu, til: saa } : null,
            kan: tilbud.kanSvares(t, idag), svar: tilbud.muligeSvar(t),
            maaSvare: !barn };
    });
}

const IND = (ider) => ider.map(() => '?').join(',');

// GET /api/minside → alt, hvad Min side viser: mig, mine familier og holdene.
// Hver familie for sig: de voksne i én familie ser ikke mine andre familier.
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const l = mig(req);
        const f = l.familier;
        const [familier, voksne, inviteret, liste] = f.length ? await Promise.all([
            query(`SELECT id, navn FROM medlem_familier WHERE id IN (${IND(f)}) ORDER BY id`, f),
            query(`SELECT lf.familie_id, g.id, g.navn, g.mail FROM medlem_login_familier lf JOIN medlem_logins g ON g.id = lf.login_id
                   WHERE lf.familie_id IN (${IND(f)}) ORDER BY g.id`, f),
            query(`SELECT id, familie_id, mail FROM medlem_invitationer WHERE familie_id IN (${IND(f)}) AND udloeber > UTC_TIMESTAMP() ORDER BY id`, f),
            query(`SELECT id, familie_id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, mail, telefon, adresse, postnr, bynavn, selvoprettet, type
                   FROM medlemmer WHERE familie_id IN (${IND(f)}) AND udmeldt IS NULL ORDER BY foedselsdato IS NULL, foedselsdato DESC, id`, f)
        ]) : [[], [], [], []];
        // Invitationer til mig, som jeg ikke har svaret på: kun familiens navn og hvem der inviterer
        const tilMig = await query(`SELECT i.id, f.navn AS familie, g.navn AS fra, g.mail AS fra_mail FROM medlem_invitationer i
                                    JOIN medlem_familier f ON f.id = i.familie_id LEFT JOIN medlem_logins g ON g.id = i.af_login_id
                                    WHERE i.mail = ? AND i.udloeber > UTC_TIMESTAMP() ORDER BY i.id`, [l.mail]);
        const hold = await holdFor(req, liste.map(m => m.id), idag);
        // Kontingent: hvad hvert medlem skal betale, og hvad et nyt hold vil koste netop det medlem
        const medBetaling = harBetaling(req);
        const krav = medBetaling ? await betalingRuter.kravForMedlemmer(query, liste.map(m => m.id)) : [];
        const fri = medBetaling ? await fritagelse.hent(query, liste.map(m => m.id)) : [];
        const bortfalder = medBetaling ? await betalingRuter.kanBortfalde(query, liste.map(m => m.id), idag) : new Set();
        // Klubbens adresse til svar på mails ("Skriv til holdet"), så familien kan spørge klubben
        const kontakt = (await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'klub_svarmail'") || {}).setting_value || '';
        const nummer = medBetaling ? await betalingRuter.mobilepayNummer() : '';
        // Billeder: gælder der et nej, og hvad kan jeg vælge?
        const medBilleder = harBilleder(req);
        const valg = medBilleder ? await billeder.hent(query, liste.map(m => m.id)) : new Map();
        const billederFor = (m) => {
            const raekker = valg.get(m.id) || [];
            const n = billeder.nej(m, raekker, idag);
            const k = billeder.kan(l, m, raekker, idag);
            return { nej: !!n, fra: !n ? null : n.som === 'klub' ? 'klub' : n.login_id === l.id ? 'mig' : 'anden', kanNej: k.nej, kanOk: k.ok };
        };
        const betalingFor = (m) => {
            const mine = krav.filter(k => k.medlem_id === m.id);
            const paa = new Set(hold.paa.filter(p => p.medlem_id === m.id).map(p => p.id));
            const iSaeson = (s) => mine.filter(k => k.saeson === s && !k.arrangement_id)
                .map(k => ({ id: k.id, fuld_pris: k.fuld_pris, rabat: k.kanRabat, betalt: k.betalt, tilbagebetalt: k.tilbagebetalt, fritaget: !!k.fritaget }));
            return {
                krav: mine.filter(k => k.rest > 0 || k.betalt > 0 || k.fritaget).map(k => ({ id: k.id, fritaget: k.fritagetKr > 0, holdId: k.hold_id, arrangementId: k.arrangement_id, tilbage: k.tilbage, hold: k.hold_navn, saeson: k.saeson, fuld: k.fuld_pris, rabat: k.rabat, pris: k.pris, rest: k.rest, senest: k.senere ? k.forfalder : null,
                    // Melder man fra: forsvinder kravet, og hvad kommer de andre hold så til at koste mere?
                    bortfalder: bortfalder.has(k.id), mere: bortfalder.has(k.id) ? betaling.merePaaAndre(iSaeson(k.saeson), k.id) : 0,
                    tekst: k.tekst, link: betaling.mobilepayLink(nummer, k.rest, k.tekst) })),
                tilbud: Object.fromEntries(hold.aabne.filter(h => h.pris > 0 && !paa.has(h.id)).map(h => [h.id,
                    betaling.tilbud(iSaeson(h.saeson),
                        { pris: h.pris, rabat: h.kanRabat, fritaget: !!fritagelse.gaelder(fri, { medlem_id: m.id, hold_id: h.id, saeson: h.saeson }) })]))
            };
        };
        res.json({
            klub: klubNavn(req), idag, medHold: harTraening(req), medBetaling, mobilepay: nummer, kontakt,
            tilbud: harTraening(req) ? await tilbudFor(req, liste, idag, krav, fri) : [],
            aftale: hold.aftale,
            ...(medBilleder ? { billeder: billeder.tekstFor(klubNavn(req)) } : {}),
            mig: { mail: l.mail, navn: l.navn, telefon: l.telefon },
            klubsider: !!await etLogin.adgang(query, l, req.klubstyring || []),
            invitationer: tilMig.map(i => ({ id: i.id, familie: i.familie, fra: i.fra || i.fra_mail || '' })),
            familier: familier.map(x => ({
                id: x.id, navn: x.navn,
                voksne: voksne.filter(v => v.familie_id === x.id).map(v => ({ navn: v.navn, mail: v.mail, mig: v.id === l.id })),
                inviteret: inviteret.filter(i => i.familie_id === x.id).map(i => ({ id: i.id, mail: i.mail }))
            })),
            medlemmer: liste.map(({ type, ...m }) => ({
                ...m, selvoprettet: !!m.selvoprettet, aldersgruppe: medlemmer.aldersgruppe(m.foedselsdato, idag),
                hold: hold.paa.filter(p => p.medlem_id === m.id).map(({ medlem_id, ...p }) => p),
                ...(medBetaling ? { betaling: betalingFor(m) } : {}),
                ...(medBilleder ? { billeder: billederFor({ ...m, type }) } : {})
            })),
            hold: hold.aabne,
            arrangementer: harArrangementer(req) ? await arrangementer.forFamilie(req, liste, idag) : []
        });
    } catch (error) {
        next(error);
    }
});

// POST /api/minside/klubbens-sider → { token } til klubbens sider, for den, klubben har
// givet adgang. Hvad tokenet kan, står i config/etLogin.js.
router.post('/klubbens-sider', async (req, res, next) => {
    try {
        const a = await etLogin.adgang(query, mig(req), req.klubstyring || []);
        if (!a) return res.status(403).json({ error: 'Du har ikke længere adgang til klubbens sider' });
        await require('./clubAdmin').registrerLogin(a.bruger, req.clubSubdomain);
        res.set('Cache-Control', 'no-store');
        res.json({ token: etLogin.token(a, mig(req), req.clubSubdomain) });
    } catch (error) {
        next(error);
    }
});

// PUT /api/minside/profil  { navn, telefon } — mit eget navn og telefonnummer.
// Jeg står som forælder i mine familier (samme mail), så det rettes også dér.
router.put('/profil', async (req, res, next) => {
    try {
        const v = ms.normaliserProfil(req.body);
        if (v.error) return res.status(400).json({ error: v.error });
        const l = mig(req);
        await transaktion(async ({ query: q }) => {
            // Navnet afgør, om loginnet er medlemmet selv (config/billeder.js erSelv). Derfor kan et barns
            // eget login ikke omdøbes til en voksen, og en forælder kan ikke tage en 15-17-årigs navn
            if (l.familier.length && v.value.navn !== l.navn) {
                const idag = koebenhavnNu().dato;
                const fam = await q(`SELECT fornavn, efternavn, mail, type, DATE_FORMAT(foedselsdato, '%Y-%m-%d') AS foedselsdato FROM medlemmer
                                     WHERE familie_id IN (${l.familier.map(() => '?').join(',')})`, l.familier);
                const ny = { ...l, navn: v.value.navn };
                if (tilbud.erBarn(l, fam, idag) && !tilbud.erBarn(ny, fam, idag)) throw fejl(403, 'Navnet står på et medlem under 18 år. Bed klubben om at rette det.');
                const ung = (m) => !billeder.under15(m, idag) && tilbud.erBarn({ navn: `${m.fornavn} ${m.efternavn}`, mail: m.mail }, [m], idag);
                if (l.navn && fam.some(m => ung(m) && billeder.erSelv(ny, m) && !billeder.erSelv(l, m))) throw fejl(403, 'Navnet er et andet familiemedlems. Skriv dit eget navn.');
            }
            await q('UPDATE medlem_logins SET navn = ?, telefon = ? WHERE id = ?', [v.value.navn, v.value.telefon, l.id]);
            for (const fid of l.familier) await gemSomForaelder(q, fid, { ...l, ...v.value });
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

// Medlemmet skal være i en af mine familier — ellers findes det ikke for mig
async function mitMedlem(qOne, req, id) {
    const f = mig(req).familier;
    const m = f.length
        ? await qOne(`SELECT id, familie_id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, type, selvoprettet FROM medlemmer
                      WHERE id = ? AND familie_id IN (${IND(f)}) AND udmeldt IS NULL`, [Number(id) || 0, ...f])
        : null;
    if (!m) throw fejl(404, 'Medlemmet findes ikke');
    return m;
}

// Er det et barn, der er logget ind, skal en voksen i familien gøre det, der koster penge
async function kunVoksen(qOne, req, idag, hvad) {
    const l = mig(req);
    if (!l.familier.length) return;
    const egne = await query(`SELECT fornavn, efternavn, mail, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE familie_id IN (${IND(l.familier)}) AND udmeldt IS NULL`, l.familier);
    if (tilbud.erBarn(l, egne, idag)) throw fejl(403, `En voksen i familien skal ${hvad}`);
}

// Hvilken af mine familier gælder kaldet? Har jeg kun én, er det den.
function minFamilie(req, id) {
    const f = mig(req).familier;
    if (id == null || id === '') return f.length === 1 ? f[0] : null;
    return f.includes(Number(id)) ? Number(id) : null;
}

const KONTAKT = ['mail', 'telefon', 'adresse', 'postnr', 'bynavn'];

// POST /api/minside/medlemmer  { fornavn, efternavn, foedselsdato, koen, erMig, familie_id, nejTilBilleder }
// Et nyt medlem i en af mine familier: et barn, eller mig selv (erMig).
// familie_id er en af mine familier eller 'ny' (en ny familie, fx et barn med
// andre forældre end resten). Har jeg ingen familie endnu, oprettes den her.
// Medlemmet mærkes som selvoprettet, og ligner det et, klubben har i forvejen,
// er det klubben, der slår dem sammen.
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
            let fid = b.familie_id === 'ny' || !l.familier.length ? null : minFamilie(req, b.familie_id);
            if (!fid && l.familier.length && b.familie_id !== 'ny') throw fejl(400, 'Vælg, hvilken familie medlemmet hører til');
            if (fid) {
                const i = await q(`SELECT fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE familie_id = ? FOR UPDATE`, [fid]);
                if (i.length >= ms.MAKS_MEDLEMMER) throw fejl(400, 'Der kan ikke være flere medlemmer i familien. Kontakt klubben.');
                if (i.some(x => medlemmer.noegle(x) === medlemmer.noegle(m))) throw fejl(400, `${m.fornavn} står allerede i familien`);
            } else {
                if (l.familier.length >= ms.MAKS_FAMILIER) throw fejl(400, 'Du kan ikke oprette flere familier. Kontakt klubben.');
                // En ny familie hedder efter medlemmet, når jeg har en i forvejen — så kan de kendes fra hinanden
                const efternavn = l.familier.length ? m.efternavn : (ms.efternavnAf(l.navn) || m.efternavn);
                fid = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [`Familien ${efternavn}`.slice(0, 120)])).insertId;
                await q('INSERT INTO medlem_login_familier (login_id, familie_id) VALUES (?, ?)', [l.id, fid]);
            }
            await gemSomForaelder(q, fid, l);
            const r = await q(`INSERT INTO medlemmer (fornavn, efternavn, foedselsdato, koen, type, mail, telefon, adresse, postnr, bynavn, indmeldt, familie_id, selvoprettet, aendret_af)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, 'Min side')`,
                [m.fornavn, m.efternavn, m.foedselsdato, m.koen, m.type, m.mail, m.telefon, m.adresse, m.postnr, m.bynavn, idag, fid]);
            if (b.nejTilBilleder === true && harBilleder(req)) {
                const som = b.erMig && !billeder.under15(m, idag) ? 'selv' : 'familie';
                await billeder.gem(q, { medlem_id: r.insertId, valg: 'nej', som, login_id: l.id, navn: l.navn, mail: l.mail });
            }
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
            [n.fornavn, n.efternavn, n.foedselsdato, n.koen, n.mail, n.telefon, n.adresse, n.postnr, n.bynavn, m.id, m.familie_id]);
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/minside/medlemmer/:id/billeder  { valg: 'nej'|'ok' } — sig nej til, at klubben
// viser billeder, eller tag nejet tilbage. Hvem der kan hvad, står i config/billeder.js.
router.put('/medlemmer/:id(\\d+)/billeder', kraevDel('billeder'), async (req, res, next) => {
    try {
        const { valg } = req.body || {};
        if (!['nej', 'ok'].includes(valg)) return res.status(400).json({ error: 'Ukendt valg' });
        const idag = koebenhavnNu().dato;
        const l = mig(req);
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const { id } = await mitMedlem(qOne, req, req.params.id);
            // Låst, så to tryk på samme tid ikke giver to rækker
            const m = await qOne(`SELECT id, fornavn, efternavn, mail, type, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE id = ? FOR UPDATE`, [id]);
            const raekker = (await billeder.hent(q, [id])).get(id) || [];
            const k = billeder.kan(l, m, raekker, idag);
            if (!k[valg] && !!billeder.nej(m, raekker, idag) === (valg === 'nej')) return;   // det gælder allerede (dobbelttryk)
            if (!k[valg]) throw fejl(403, valg === 'ok' ? 'Kun den, der sagde nej, kan ændre det' : `${m.fornavn} har selv valgt`);
            await billeder.gem(q, { medlem_id: id, valg, som: k.som, login_id: l.id, navn: l.navn, mail: l.mail });
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/minside/invitationer  { mail, familie_id } — inviter den anden forælder
// til én af mine familier. Den inviterede får kun den familie at se, ikke mine andre.
// Svaret er det samme, uanset om mailen findes i klubben i forvejen.
router.post('/invitationer', invitationLimiter, async (req, res, next) => {
    try {
        const l = mig(req);
        const adr = ms.normaliserMail(req.body && req.body.mail);
        if (!adr) return res.status(400).json({ error: 'Skriv en gyldig mailadresse' });
        if (!l.familier.length) return res.status(400).json({ error: 'Opret først et medlem i familien' });
        const fid = minFamilie(req, req.body.familie_id);
        if (!fid) return res.status(400).json({ error: 'Vælg, hvilken familie invitationen gælder' });
        if (adr === l.mail) return res.status(400).json({ error: 'Det er din egen mail' });
        await kunVoksen(queryOne, req, koebenhavnNu().dato, 'invitere andre ind i familien');
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            if (!await mail.kanKlubSende()) throw Object.assign(fejl(503, 'Der kan ikke sendes invitationer endnu. Klubben åbner for det snart.'), { mailMangler: true });
            if (await qOne('SELECT g.id FROM medlem_logins g JOIN medlem_login_familier lf ON lf.login_id = g.id WHERE g.mail = ? AND lf.familie_id = ?', [adr, fid])) {
                throw fejl(400, 'Den mail har allerede adgang til familien');
            }
            const { n } = await qOne('SELECT COUNT(*) AS n FROM medlem_invitationer WHERE familie_id = ? AND mail <> ?', [fid, adr]);
            if (Number(n) >= ms.MAKS_INVITATIONER) throw fejl(400, 'Der er for mange invitationer i gang. Fjern en af dem først.');
            await q(`INSERT INTO medlem_invitationer (familie_id, mail, af_login_id, udloeber) VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${ms.INVITATION_DAGE} DAY)
                     ON DUPLICATE KEY UPDATE af_login_id = VALUES(af_login_id), udloeber = VALUES(udloeber)`, [fid, adr, l.id]);
            // Har mailen allerede et login uden familie, kommer det ind med det samme: mailen
            // er bevist. Har det en familie, ser personen invitationen på sin Min side.
            const andet = await qOne('SELECT id, mail, navn, telefon, version FROM medlem_logins WHERE mail = ? FOR UPDATE', [adr]);
            if (andet) {
                await kobl(q, qOne, andet);
                if (andet.familier.includes(fid)) await gemSomForaelder(q, fid, andet);
            }
        });
        await mail.send({
            vigtig: true, til: adr, emne: `${l.navn || 'En forælder'} har inviteret dig til Min side hos ${klubNavn(req)}`,
            tekst: `Hej\n\n${l.navn || 'En forælder'} har inviteret dig til familiens side hos ${klubNavn(req)}. Her kan I begge se træningstider, melde til hold og betale kontingent.\n\nSådan kommer du ind:\n1. Åbn ${adresse(req)}\n2. Tryk "Opret dig", og brug denne mailadresse: ${adr}\n\nHar du allerede et login til Min side, skal du bare logge ind.\n\nInvitationen gælder i ${ms.INVITATION_DAGE} dage. Kender du ikke afsenderen, kan du se bort fra denne mail.\n\nVenlig hilsen\n${klubNavn(req)}`
        });
        res.status(201).json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/minside/invitationer/:id/svar  { ja } — tag imod eller afvis en
// invitation til mig (min mail). Først når jeg tager imod, ser jeg familien,
// og først da ser familien mit navn.
router.post('/invitationer/:id(\\d+)/svar', async (req, res, next) => {
    try {
        const l = mig(req);
        const ja = !!(req.body && req.body.ja);
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const i = await qOne(`SELECT i.id, i.familie_id FROM medlem_invitationer i JOIN medlem_familier f ON f.id = i.familie_id
                                  WHERE i.id = ? AND i.mail = ? AND i.udloeber > UTC_TIMESTAMP() FOR UPDATE`, [req.params.id, l.mail]);
            if (!i) throw fejl(404, 'Invitationen findes ikke længere');
            if (ja) {
                if (l.familier.length >= ms.MAKS_FAMILIER) throw fejl(400, 'Du kan ikke være med i flere familier. Kontakt klubben.');
                await q('INSERT IGNORE INTO medlem_login_familier (login_id, familie_id) VALUES (?, ?)', [l.id, i.familie_id]);
                await gemSomForaelder(q, i.familie_id, l);
            }
            await q('DELETE FROM medlem_invitationer WHERE id = ?', [i.id]);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/minside/invitationer/:id — fortryd en invitation fra en af mine familier
router.delete('/invitationer/:id(\\d+)', async (req, res, next) => {
    try {
        const f = mig(req).familier;
        const r = f.length ? await query(`DELETE FROM medlem_invitationer WHERE id = ? AND familie_id IN (${IND(f)})`, [req.params.id, ...f]) : { affectedRows: 0 };
        if (!r.affectedRows) return res.status(404).json({ error: 'Invitationen findes ikke længere' });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// POST /api/minside/hold/:id/tilmeld  { medlem_id } → { status: 'plads' | 'venteliste' }
// Kun hold, klubben har åbnet for tilmelding, og kun medlemmer i mine familier.
// Man får pladsen ved tilmelding; er holdet fuldt, kommer man på venteliste.
router.post('/hold/:id(\\d+)/tilmeld', kraevDel('traening'), async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const status = await transaktion(async ({ query: q, queryOne: qOne }) => {
            // Låsen først: ellers tæller den, der ventede, pladserne fra før den anden fik sin
            const h = await qOne('SELECT id, pladser, pris FROM traeningshold WHERE id = ? AND tilmelding = TRUE AND kladde = FALSE AND saeson_slut >= ? FOR UPDATE', [req.params.id, idag]);
            if (!h) throw fejl(404, 'Holdet er ikke åbent for tilmelding');
            const m = await mitMedlem(qOne, req, req.body && req.body.medlem_id);
            if (h.pris > 0) await kunVoksen(qOne, req, idag, `melde ${m.fornavn} til et hold, der koster penge`);
            // Har spilleren selv en holdt plads på holdet, er det den, der bruges
            await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE hold_id = ? AND medlem_id = ? AND status IN ('aabent', 'andet')", [h.id, m.id]);
            if (await qOne('SELECT id FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [h.id, m.id])) throw fejl(400, `${m.fornavn} står allerede på holdet`);
            const s = traening.nyStatus(h.pladser, await tilbud.optaget(qOne, h.id, idag));
            await q('INSERT INTO traeningshold_medlemmer (hold_id, medlem_id, status) VALUES (?, ?, ?)', [h.id, m.id, s]);
            // En plads på et hold med en pris giver et krav for sæsonen
            await betalingRuter.synkHvisBetaling(req, q);
            return s;
        });
        res.status(201).json({ success: true, status });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// Arrangementer: tilmelding af et medlem i mine familier. Til og med fristen kan man
// melde til, rette valget og melde fra; derefter er det klubben, der gør det.
const arrDel = kraevDel('arrangementer');
const LUKKET = 'Tilmeldingen er lukket. Skriv til klubben.';

// POST /api/minside/arrangementer/:id/tilmeld  { medlem_id, raekker, svar } → { status }
router.post('/arrangementer/:id(\\d+)/tilmeld', arrDel, async (req, res, next) => {
    try {
        const status = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const m = await mitMedlem(qOne, req, req.body && req.body.medlem_id);
            const a = await arrangementer.find(qOne, req.params.id, true);
            if (!arr.aabenForTilmelding(a, koebenhavnNu().dato)) throw fejl(400, LUKKET);
            if (a.pris > 0) await kunVoksen(qOne, req, koebenhavnNu().dato, `melde ${m.fornavn} til et arrangement, der koster penge`);
            const passer = arr.passerAlder(a, m.foedselsdato);
            if (passer === 'ukendt') throw fejl(400, `Klubben mangler ${m.fornavn}s fødselsdato. Skriv til klubben.`);
            if (passer === 'nej') throw fejl(400, `${a.navn} er for ${arr.alderTekst(a).toLowerCase()}`);
            const v = arr.normaliserValg(a, req.body, true);
            if (v.error) throw fejl(400, v.error);
            const s = await arrangementer.saetPaa(q, qOne, a, m, v.value);
            await betalingRuter.synkHvisBetaling(req, q);
            return s;
        });
        res.status(201).json({ success: true, status });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/minside/arrangementer/:id/tilmeld/:medlemId  { raekker, svar }
router.put('/arrangementer/:id(\\d+)/tilmeld/:medlemId(\\d+)', arrDel, async (req, res, next) => {
    try {
        const m = await mitMedlem(queryOne, req, req.params.medlemId);
        const a = await arrangementer.find(queryOne, req.params.id);
        if (!arr.aabenForTilmelding(a, koebenhavnNu().dato)) throw fejl(400, LUKKET);
        const v = arr.normaliserValg(a, req.body, true);
        if (v.error) throw fejl(400, v.error);
        if (!await queryOne('SELECT id FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ?', [a.id, m.id])) throw fejl(404, `${m.fornavn} er ikke tilmeldt`);
        await query('UPDATE arrangement_tilmeldinger SET raekker = ?, svar = ? WHERE arrangement_id = ? AND medlem_id = ?', [JSON.stringify(v.value.raekker), v.value.svar, a.id, m.id]);
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/minside/arrangementer/:id/tilmeld/:medlemId — en plads kan kun opgives til og
// med fristen; ventelisten kan man altid forlade
router.delete('/arrangementer/:id(\\d+)/tilmeld/:medlemId(\\d+)', arrDel, async (req, res, next) => {
    try {
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const m = await mitMedlem(qOne, req, req.params.medlemId);
            const a = await arrangementer.find(qOne, req.params.id, true);
            const t = await qOne('SELECT id, status FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ?', [a.id, m.id]);
            if (!t) throw fejl(404, `${m.fornavn} er ikke tilmeldt`);
            if (t.status === 'plads' && !a.aflyst && koebenhavnNu().dato > a.frist) throw fejl(400, 'Fristen er gået, så tilmeldingen er bindende. Skriv til klubben.');
            await q('DELETE FROM arrangement_tilmeldinger WHERE id = ?', [t.id]);
            await betalingRuter.synkHvisBetaling(req, q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// GET /api/minside/krav/:id/qr → QR-koden til MobilePay for et af mine medlemmers krav (SVG).
// Til computeren: på telefonen bruges knappen, for man kan ikke scanne sin egen skærm.
router.get('/krav/:id(\\d+)/qr', kraevDel('betaling'), async (req, res, next) => {
    try {
        const f = mig(req).familier;
        const k = f.length ? await queryOne(`SELECT k.id, k.medlem_id FROM betalingskrav k JOIN medlemmer m ON m.id = k.medlem_id
                                             WHERE k.id = ? AND m.familie_id IN (${IND(f)})`, [req.params.id, ...f]) : null;
        if (!k) return res.status(404).json({ error: 'Kravet findes ikke' });
        const mit = (await betalingRuter.kravForMedlemmer(query, [k.medlem_id])).find(x => x.id === k.id);
        const link = betaling.mobilepayLink(await betalingRuter.mobilepayNummer(), mit.rest, mit.tekst);
        if (!link) return res.status(404).json({ error: 'Der er ikke noget at betale med MobilePay' });
        res.type('image/svg+xml').send(await require('qrcode').toString(link, { type: 'svg', margin: 2, width: 220 }));
    } catch (error) {
        next(error);
    }
});

// DELETE /api/minside/hold/:id/tilmeld/:medlemId — meld fra igen (plads eller venteliste).
// Er der ikke betalt noget på kontingentet, forsvinder det inden for de første 2 måneder; ellers gælder det hele sæsonen.
router.delete('/hold/:id(\\d+)/tilmeld/:medlemId(\\d+)', kraevDel('traening'), async (req, res, next) => {
    try {
        const m = await mitMedlem(queryOne, req, req.params.medlemId);
        await transaktion(async ({ query: q }) => {
            const r = await q('DELETE FROM traeningshold_medlemmer WHERE hold_id = ? AND medlem_id = ?', [req.params.id, m.id]);
            if (!r.affectedRows) throw fejl(404, `${m.fornavn} står ikke på holdet`);
            // Et ja til et tilbud gælder ikke længere: ellers stod spilleren låst som "ja" i klubbens fordeling
            await q("UPDATE hold_tilbud SET status = 'trukket', behandlet = TRUE WHERE hold_id = ? AND medlem_id = ? AND status = 'ja'", [req.params.id, m.id]);
            await betalingRuter.fjernVedFramelding(q, req.params.id, m.id, koebenhavnNu().dato);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/minside/tilbud/svar  { ider: [tilbud-id, …], svar: 'ja' | 'andet' | 'stop', besked }
// Svar på et eller flere tilbud om plads til mine familier ("Ja tak til alle"). Ved et
// ja får spilleren pladsen, og kontingentet opstår. En spiller under 18 kan ikke selv
// sige ja: det skal en voksen i familien gøre.
router.post('/tilbud/svar', kraevDel('traening'), async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const b = req.body || {};
        const ider = [...new Set((Array.isArray(b.ider) ? b.ider : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 20);
        if (!ider.length) return res.status(400).json({ error: 'Vælg, hvad du svarer på' });
        const l = mig(req);
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            for (const id of ider) {
                const t = await qOne('SELECT id, medlem_id FROM hold_tilbud WHERE id = ?', [id]);
                if (!t || !t.medlem_id) throw fejl(404, 'Tilbuddet findes ikke længere');
                const m = await mitMedlem(qOne, req, t.medlem_id);
                await kunVoksen(qOne, req, idag, `svare for ${m.fornavn}`);
                await tilbud.svar(q, qOne, { id, svar: b.svar, besked: b.besked, af: l.mail, maade: 'minside', idag, synk: (q2) => betalingRuter.synkHvisBetaling(req, q2) });
            }
        });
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

// Login med Google m.fl. (routes/eksternLogin.js) kobler familier på samme måde
router.kobl = kobl;
module.exports = router;
