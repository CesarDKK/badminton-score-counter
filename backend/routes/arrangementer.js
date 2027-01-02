// Arrangementer (klubstyring): klubbens side. Sommerlejr, juleafslutning,
// klubmesterskab og lignende med frist, pladser, alder og pris, og listen over
// deltagere. Familierne melder sig til på Min side (routes/minside.js), som bruger
// de fælles funktioner herunder. Reglerne står i config/arrangementer.js.
//
// Betalingen er et almindeligt betalingskrav (routes/betaling.js, synkKrav): det
// opstår med pladsen, og kassereren markerer det betalt på siden Betaling.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { traeningLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const arr = require('../config/arrangementer');
const betaling = require('../config/betaling');
const { nyStatus } = require('../config/traening');
const { synkHvisBetaling, hentKrav, modtagere } = require('./betaling');
const mail = require('../config/mail');
const { koebenhavnNu } = require('./tournaments');

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const T = (felt) => `TIME_FORMAT(${felt}, '%H:%i')`;
const FELTER = `id, navn, tekst, sted, ${D('start')} AS start, ${T('start_kl')} AS start_kl, ${D('slut')} AS slut, ${T('slut_kl')} AS slut_kl, ${D('frist')} AS frist,
    pladser, alder_min, alder_max, pris, raekker, flere_raekker, spoergsmaal, aaben, aflyst`;
const KOLONNER = ['navn', 'tekst', 'sted', 'start', 'start_kl', 'slut', 'slut_kl', 'frist', 'pladser', 'alder_min', 'alder_max', 'raekker', 'flere_raekker', 'spoergsmaal', 'aaben'];
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });
const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message, ...(e.mailMangler ? { mailMangler: true } : {}) }) : next(e));
const hvem = (req) => String((req.user && req.user.username) || '').slice(0, 100);
const harBetaling = (req) => (req.klubstyring || []).includes('betaling');

const fraRaekke = (a) => ({ ...a, raekker: arr.laesRaekker(a.raekker), flere_raekker: !!a.flere_raekker, aaben: !!a.aaben, aflyst: !!a.aflyst });

// ── Fælles med Min side ──

async function find(qOne, id, laas = false) {
    const a = await qOne(`SELECT ${FELTER} FROM arrangementer WHERE id = ?${laas ? ' FOR UPDATE' : ''}`, [id]);
    if (!a) throw fejl(404, 'Arrangementet findes ikke længere');
    return fraRaekke(a);
}

// Sætter et medlem på; a er låst af kalderen, så to samtidige ikke begge får den sidste plads
async function saetPaa(q, qOne, a, medlem, valg) {
    if (await qOne('SELECT id FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ?', [a.id, medlem.id])) {
        throw fejl(400, `${medlem.fornavn} er allerede tilmeldt`);
    }
    const { n } = await qOne("SELECT COUNT(*) AS n FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND status = 'plads'", [a.id]);
    const status = nyStatus(a.pladser, Number(n));
    await q('INSERT INTO arrangement_tilmeldinger (arrangement_id, medlem_id, status, raekker, svar) VALUES (?, ?, ?, ?, ?)',
        [a.id, medlem.id, status, JSON.stringify(valg.raekker), valg.svar]);
    return status;
}

// Min side: de kommende arrangementer og min families tilmeldinger. Ingen andre
// deltagere, kun hvor mange pladser der er tilbage. Et arrangement, ingen i
// familien er gammel (eller ung) nok til, kommer ikke med.
async function forFamilie(req, medlemmer, idag) {
    const ider = medlemmer.map(m => m.id);
    if (!ider.length) return [];
    const [liste, mine, optaget] = await Promise.all([
        query(`SELECT ${FELTER} FROM arrangementer WHERE slut >= ? ORDER BY start, start_kl, id`, [idag]),
        query(`SELECT arrangement_id, medlem_id, status, raekker, svar FROM arrangement_tilmeldinger WHERE medlem_id IN (${ider.map(() => '?').join(',')})`, ider),
        query("SELECT arrangement_id, COUNT(*) AS n FROM arrangement_tilmeldinger WHERE status = 'plads' GROUP BY arrangement_id")
    ]);
    return liste.map(fraRaekke).map(a => {
        const paa = mine.filter(t => t.arrangement_id === a.id);
        const resten = medlemmer.filter(m => !paa.some(t => t.medlem_id === m.id)).map(m => [m.id, arr.passerAlder(a, m.foedselsdato)]);
        const n = Number((optaget.find(o => o.arrangement_id === a.id) || {}).n || 0);
        const { aaben, pris, alder_min, alder_max, pladser, ...ud } = a;
        return {
            ...ud, ...(harBetaling(req) ? { pris } : {}), alderTekst: arr.alderTekst(a), kan: arr.aabenForTilmelding(a, idag),
            fuldt: pladser != null && n >= pladser, ledige: pladser == null ? null : Math.max(0, pladser - n),
            mine: paa.map(({ arrangement_id, ...t }) => ({ ...t, raekker: arr.laesRaekker(t.raekker) })),
            passer: resten.filter(([, p]) => p === 'ja').map(([id]) => id),
            udenFoedselsdato: resten.filter(([, p]) => p === 'ukendt').map(([id]) => id),
            vis: paa.length > 0 || (aaben && !a.aflyst && resten.some(([, p]) => p !== 'nej'))
        };
    }).filter(a => a.vis).map(({ vis, ...a }) => a);
}

module.exports = router;
Object.assign(module.exports, { find, saetPaa, forFamilie });

// ── Klubbens side ──
router.use(traeningLimiter, clubAdminAuth, kraevDel('arrangementer'), requirePage('arrangementer'));

// GET /api/arrangementer → { idag, medBetaling, mail, arrangementer: [{ …, deltagere, venteliste }] }
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const [liste, tilmeldte, kontakter, krav, svar] = await Promise.all([
            query(`SELECT ${FELTER} FROM arrangementer ORDER BY start, start_kl, id`),
            query(`SELECT t.arrangement_id, t.medlem_id, t.status, t.raekker, t.svar, m.fornavn, m.efternavn, m.telefon, m.familie_id, m.udmeldt IS NOT NULL AS udmeldt,
                   ${D('m.foedselsdato')} AS foedselsdato
                   FROM arrangement_tilmeldinger t JOIN medlemmer m ON m.id = t.medlem_id ORDER BY t.tilmeldt, t.id`),
            query("SELECT familie_id, navn, telefon FROM medlem_kontakter WHERE telefon <> '' ORDER BY id"),
            harBetaling(req) ? transaktion(async ({ query: q }) => { await synkHvisBetaling(req, q); return hentKrav(q, 'WHERE k.arrangement_id > 0'); }) : [],
            queryOne("SELECT setting_value FROM settings WHERE setting_key = 'klub_svarmail'")
        ]);
        const vis = (a) => (t) => {
            const k = kontakter.find(x => x.familie_id === t.familie_id);
            const b = krav.find(x => x.arrangement_id === a.id && x.medlem_id === t.medlem_id);
            return { medlem_id: t.medlem_id, navn: `${t.fornavn} ${t.efternavn}`.trim(), alder: arr.alder(t.foedselsdato, a.start), udmeldt: !!t.udmeldt, status: t.status,
                raekker: arr.laesRaekker(t.raekker), svar: t.svar, mangler: b ? b.rest : 0, betalt: b ? b.betalt - b.tilbagebetalt : 0,
                kontakt: k ? { navn: k.navn, telefon: k.telefon } : t.telefon ? { navn: '', telefon: t.telefon } : null };
        };
        res.json({
            idag, medBetaling: harBetaling(req), mail: await mail.kanKlubSende(), svarTil: (svar && svar.setting_value) || '', afsender: await mail.klubAdresse(),
            arrangementer: liste.map(fraRaekke).map(a => {
                const paa = tilmeldte.filter(t => t.arrangement_id === a.id).map(vis(a));
                return { ...a, alderTekst: arr.alderTekst(a), forbi: a.slut < idag, kan: arr.aabenForTilmelding(a, idag),
                    deltagere: paa.filter(t => t.status === 'plads'), venteliste: paa.filter(t => t.status !== 'plads') };
            })
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/arrangementer/medlemmer → de aktive medlemmer, der kan sættes på
router.get('/medlemmer', async (req, res, next) => {
    try {
        const liste = await query("SELECT id, TRIM(CONCAT(fornavn, ' ', efternavn)) AS navn FROM medlemmer WHERE udmeldt IS NULL ORDER BY fornavn, efternavn, id");
        res.json(liste);
    } catch (error) {
        next(error);
    }
});

// Prisen kan kun sættes, når klubben har betaling slået til (ellers røres den ikke)
function laes(req) {
    const v = arr.normaliser(req.body);
    if (v.error) throw fejl(400, v.error);
    const pris = harBetaling(req) ? betaling.normaliserPris(req.body) : {};
    if (pris.error) throw fejl(400, pris.error);
    return { a: v.value, vaerdier: KOLONNER.map(k => (k === 'raekker' ? JSON.stringify(v.value.raekker) : v.value[k])), pris: pris.pris };
}

// POST /api/arrangementer
router.post('/', async (req, res, next) => {
    try {
        const { vaerdier, pris } = laes(req);
        const r = await query(`INSERT INTO arrangementer (${KOLONNER.join(', ')}, pris) VALUES (${KOLONNER.map(() => '?').join(', ')}, ?)`, [...vaerdier, pris || 0]);
        res.status(201).json({ success: true, id: r.insertId });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/arrangementer/:id
router.put('/:id(\\d+)', async (req, res, next) => {
    try {
        const { a, vaerdier, pris } = laes(req);
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const foer = await find(qOne, req.params.id, true);
            // Et valg, nogen har taget, kan ikke fjernes under dem
            const brugt = (await q('SELECT raekker FROM arrangement_tilmeldinger WHERE arrangement_id = ?', [foer.id])).flatMap(t => arr.laesRaekker(t.raekker));
            const vaek = foer.raekker.find(r => !a.raekker.includes(r) && brugt.includes(r));
            if (vaek) throw fejl(400, `"${vaek}" er valgt af ${brugt.filter(r => r === vaek).length} og kan ikke fjernes eller omdøbes. Ret deltagernes valg først.`);
            await q(`UPDATE arrangementer SET ${KOLONNER.map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...vaerdier, foer.id]);
            if (pris !== undefined) await q('UPDATE arrangementer SET pris = ? WHERE id = ?', [pris, foer.id]);
            await synkHvisBetaling(req, q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/arrangementer/:id/aflys — kan ikke fortrydes: ubetalte krav forsvinder,
// og de betalte står til tilbagebetaling hos kassereren
router.post('/:id(\\d+)/aflys', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const a = await find(qOne, req.params.id, true);
            if (a.slut < koebenhavnNu().dato) throw fejl(400, 'Arrangementet er forbi og kan ikke aflyses');
            await q('UPDATE arrangementer SET aflyst = TRUE WHERE id = ?', [a.id]);
            await synkHvisBetaling(req, q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/arrangementer/:id — kun et, ingen er tilmeldt (ellers aflyses det)
router.delete('/:id(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const a = await find(qOne, req.params.id, true);
            if (await qOne('SELECT id FROM arrangement_tilmeldinger WHERE arrangement_id = ? LIMIT 1', [a.id])) {
                throw fejl(400, 'Der er tilmeldte. Aflys arrangementet i stedet. Et år efter bliver det slettet af sig selv.');
            }
            await q('DELETE FROM arrangementer WHERE id = ?', [a.id]);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/arrangementer/:id/deltagere  { medlem_id } → { status }
// Klubben kan sætte alle medlemmer på, også efter fristen og uden for alderen.
router.post('/:id(\\d+)/deltagere', async (req, res, next) => {
    try {
        const status = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const a = await find(qOne, req.params.id, true);
            if (a.aflyst) throw fejl(400, 'Arrangementet er aflyst');
            const m = await qOne('SELECT id, fornavn FROM medlemmer WHERE id = ? AND udmeldt IS NULL', [Number(req.body && req.body.medlem_id) || 0]);
            if (!m) throw fejl(400, 'Medlemmet findes ikke, eller er meldt ud');
            const s = await saetPaa(q, qOne, a, m, { raekker: [], svar: '' });
            await synkHvisBetaling(req, q);
            return s;
        });
        res.status(201).json({ success: true, status });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/arrangementer/:id/deltagere/:medlemId  { status: 'plads' } — plads fra
// ventelisten (også ud over pladserne: det er klubbens valg) — eller { raekker, svar }
router.put('/:id(\\d+)/deltagere/:medlemId(\\d+)', async (req, res, next) => {
    try {
        const b = req.body || {};
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const a = await find(qOne, req.params.id, true);
            const t = await qOne('SELECT id FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ?', [a.id, req.params.medlemId]);
            if (!t) throw fejl(404, 'Deltageren er ikke tilmeldt længere');
            if (b.status !== undefined) {
                if (b.status !== 'plads') throw fejl(400, 'status skal være plads');
                await q("UPDATE arrangement_tilmeldinger SET status = 'plads' WHERE id = ?", [t.id]);
                await synkHvisBetaling(req, q);
            } else {
                const v = arr.normaliserValg(a, b, false);
                if (v.error) throw fejl(400, v.error);
                await q('UPDATE arrangement_tilmeldinger SET raekker = ?, svar = ? WHERE id = ?', [JSON.stringify(v.value.raekker), v.value.svar, t.id]);
            }
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/arrangementer/:id/deltagere/:medlemId — klubben tager en af, også efter fristen
router.delete('/:id(\\d+)/deltagere/:medlemId(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const r = await q('DELETE FROM arrangement_tilmeldinger WHERE arrangement_id = ? AND medlem_id = ?', [req.params.id, req.params.medlemId]);
            if (!r.affectedRows) throw fejl(404, 'Deltageren er ikke tilmeldt længere');
            await synkHvisBetaling(req, q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/arrangementer/:id/mail  { emne, tekst, venteliste } → { sendt, fejlet, uden }
// Som mail til et hold: én mail pr. adresse til deltagerne og familiens voksne.
const MAKS_MODTAGERE = 250;   // Brevos gratis niveau er ca. 300 mail om dagen
router.post('/:id(\\d+)/mail', async (req, res, next) => {
    try {
        if (!await mail.kanKlubSende()) throw Object.assign(fejl(503, 'Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.'), { mailMangler: true });
        const a = await find(queryOne, req.params.id);
        const b = req.body || {};
        const emne = String(b.emne || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const tekst = String(b.tekst || '').replace(/\r\n/g, '\n').trim();
        if (!emne) throw fejl(400, 'Skriv et emne');
        if (tekst.length < 3) throw fejl(400, 'Skriv en besked');
        if (tekst.length > 5000) throw fejl(400, 'Beskeden er for lang (højst 5.000 tegn)');
        const paa = await query(`SELECT medlem_id FROM arrangement_tilmeldinger WHERE arrangement_id = ?${b.venteliste === true ? '' : " AND status = 'plads'"}`, [a.id]);
        const til = await modtagere(query, paa.map(t => t.medlem_id));
        const adresser = [...new Set([...til.values()].flat())];
        if (!adresser.length) throw fejl(400, 'Ingen af deltagerne har en mailadresse');
        if (adresser.length > MAKS_MODTAGERE) throw fejl(400, `Der er ${adresser.length} modtagere, og der kan højst sendes til ${MAKS_MODTAGERE} ad gangen`);
        // Nummeret med, for to arrangementer kan hedde det samme (fx hvert år)
        const maerke = `Arrangement ${a.id}: ${a.navn}`.slice(0, 120);
        const nylig = await queryOne('SELECT COUNT(*) AS n FROM medlem_mails WHERE til = ? AND sendt > NOW() - INTERVAL 1 HOUR', [maerke]);
        if (Number(nylig.n) >= 3) throw fejl(429, 'Der er lige sendt tre mails til deltagerne. Vent lidt, før du sender en til.');

        const svar = await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'klub_svarmail'");
        const svarTil = (svar && svar.setting_value) || '';
        const klub = req.klubNavn || 'klubben';
        const krop = `${tekst}\n\n—\nSendt til deltagerne i ${a.navn} fra ${klub}.${await mail.svarLinje(svarTil)}`;
        // Skrives op før den første mail, så et nyt tryk ikke sender den samme mail igen (se routes/traening.js)
        if (await queryOne('SELECT id FROM medlem_mails WHERE til = ? AND emne = ? AND sendt > NOW() - INTERVAL 10 MINUTE', [maerke, emne])) {
            throw fejl(409, 'Den mail er allerede sendt eller på vej. Se under "Sendt" om lidt.');
        }
        const log = await query('INSERT INTO medlem_mails (af, til, emne, antal) VALUES (?, ?, ?, 0)', [hvem(req), maerke, emne]);
        let sendt = 0;
        for (const adr of adresser) if (await mail.send({ til: adr, emne: `${klub}: ${emne}`, tekst: krop, svarTil: svarTil || undefined })) sendt++;
        await query('UPDATE medlem_mails SET antal = ? WHERE id = ?', [sendt, log.insertId]);
        res.json({ success: true, sendt, fejlet: adresser.length - sendt, uden: paa.filter(t => !(til.get(t.medlem_id) || []).length).length });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});
