// Medlemmer (klubstyring): kartotek, familier og import fra fil.
// Kun for klubber, hvor super-admin har slået delen til (config/klubstyring.js),
// og kun for brugere med adgang til siden Medlemmer.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage, maaSide } = require('../middleware/pagePermission');
const { medlemLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const medlemmer = require('../config/medlemmer');
const medlemstal = require('../config/medlemstal');
const minside = require('../config/minside');
const { koebenhavnNu } = require('./tournaments');
const { rydTommeFamilier, slettesDatoer } = require('../config/medlemSletning');
const billeder = require('../config/billeder');
const bpKobling = require('../config/bpKobling');
const { saesonNu } = require('../config/holdOpstilling');
const rolle = require('../config/roller');
const fritagelse = require('../config/fritagelse');
const udmeldelse = require('../config/udmeldelse');
const { saeson } = require('../config/betaling');

router.use(medlemLimiter, clubAdminAuth, kraevDel('medlemmer'), requirePage('medlemmer'));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const FELTER = `id, familie_id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, type, mail, telefon,
    adresse, postnr, bynavn, ${D('indmeldt')} AS indmeldt, ${D('udmeldt')} AS udmeldt, ${D('udmeldes')} AS udmeldes, bp_spiller_id, note, selvoprettet`;
const KOLONNER = ['fornavn', 'efternavn', 'foedselsdato', 'koen', 'type', 'mail', 'telefon', 'adresse', 'postnr',
    'bynavn', 'indmeldt', 'bp_spiller_id', 'note'];
const hvem = (req) => String((req.user && (req.user.username || req.user.navn)) || '').slice(0, 100);

// udmeldt: kun fra en fil — et nyt medlem fra siden er altid aktivt
async function indsaet(q, m, familieId, af, udmeldt = null) {
    const r = await q(
        `INSERT INTO medlemmer (${KOLONNER.join(', ')}, udmeldt, familie_id, aendret_af) VALUES (${KOLONNER.map(() => '?').join(', ')}, ?, ?, ?)`,
        [...KOLONNER.map(k => m[k]), udmeldt, familieId, af]
    );
    return r.insertId;
}

const rens = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);

// Familien fra kaldet, tjekket før noget gemmes:
//   familie: null                          → ingen familie
//   familie: { id, navn, kontakter }       → en der findes (navn og forældre rettes)
//   familie: { navn, kontakter }           → en ny
function tolkFamilie(body) {
    const f = body && body.familie;
    if (!f || typeof f !== 'object') return { value: null };
    const navn = rens(f.navn, 120);
    if (!navn) return { error: 'Familien mangler et navn' };
    const k = medlemmer.normaliserKontakter(f.kontakter);
    if (k.error) return k;
    return { value: { id: Number(f.id) || null, navn, kontakter: k.value, foer: Array.isArray(f.foer) ? f.foer : null } };
}

// Er medlemmet den, der er logget ind? En bruger med alle sider (klubbens admin) må gerne rette sig selv
async function erMigSelv(req, medlemId) {
    const u = req.user;
    if (!u || u.role !== 'club_admin' || !Array.isArray(u.permissions) || u.permissions.includes('users')) return false;
    return !!await queryOne('SELECT 1 AS x FROM medlem_brugere WHERE medlem_id = ? AND bruger_id = ?', [medlemId, u.id]);
}

async function gemFamilie(q, qOne, f) {
    if (!f) return null;
    let id = f.id;
    if (id) {
        if (!await qOne('SELECT id FROM medlem_familier WHERE id = ?', [id])) {
            throw Object.assign(new Error('Familien findes ikke længere'), { status: 400 });
        }
        // Siden sender forældrene, som den så dem. Er de rettet siden (en anden i klubben eller familien
        // selv på Min side), må en gammel side ikke skrive dem over
        if (f.foer) {
            const nu = await q('SELECT navn, mail, telefon FROM medlem_kontakter WHERE familie_id = ? ORDER BY id FOR UPDATE', [id]);
            const ens = (a, b) => JSON.stringify(a.map(x => x.map(v => String(v || ''))).sort()) === JSON.stringify(b.map(x => x.map(v => String(v || ''))).sort());
            if (!ens(nu.map(k => [k.navn, k.mail, k.telefon]), f.foer.filter(Array.isArray).map(x => x.slice(0, 3)))) {
                throw Object.assign(new Error('Familiens forældre er rettet af en anden i mellemtiden. Åbn medlemmet igen, så du ser de nye oplysninger.'), { status: 409 });
            }
        }
        await q('UPDATE medlem_familier SET navn = ? WHERE id = ?', [f.navn, id]);
        await q('DELETE FROM medlem_kontakter WHERE familie_id = ?', [id]);
    } else {
        id = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [f.navn])).insertId;
    }
    for (const p of f.kontakter) {
        await q('INSERT INTO medlem_kontakter (familie_id, navn, mail, telefon) VALUES (?, ?, ?, ?)', [id, p.navn, p.mail, p.telefon]);
    }
    return id;
}

// Importen sender hele filen på én gang: kroppen læses her, efter login (se server.js)
const storJson = express.json({ limit: '2mb' });

const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));

// GET /api/medlemmer → { idag, medlemmer: [...], familier: [{ id, navn, kontakter }] }
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const medHold = (req.klubstyring || []).includes('traening');
        const medMinside = (req.klubstyring || []).includes('minside');
        const medBilleder = (req.klubstyring || []).includes('billeder');
        const valg = medBilleder ? await billeder.hent(query) : new Map();
        // Klubber med Betaling: hvad hvert medlem mangler at betale
        const medBetaling = (req.klubstyring || []).includes('betaling');
        const fri = medBetaling ? await fritagelse.hent(query) : [];
        const roller = await query('SELECT medlem_id, rolle FROM medlem_roller');
        const brugere = await query(`SELECT b.medlem_id, c.id, c.username AS navn, (COALESCE(c.page_permissions, '') <> '[]' OR a.bruger_id IS NOT NULL) AS adgang
            FROM medlem_brugere b JOIN club_admins c ON c.id = b.bruger_id LEFT JOIN boerneattest_adgang a ON a.bruger_id = c.id`);
        const mangler = new Map();
        // Hvem der skylder, er kassererens viden: kun den, der også har siden Betaling, ser det her
        const serGaeld = medBetaling && maaSide(req.user, 'betaling');
        if (serGaeld) {
            for (const k of await require('./betaling').hentKrav()) if (k.rest > 0 && !k.senere) mangler.set(k.medlem_id, (mangler.get(k.medlem_id) || 0) + k.rest);
        }
        const [liste, familier, kontakter, paaHold, logins] = await Promise.all([
            query(`SELECT ${FELTER} FROM medlemmer ORDER BY fornavn, efternavn, id`),
            query('SELECT id, navn FROM medlem_familier ORDER BY navn, id'),
            query('SELECT id, familie_id, navn, mail, telefon FROM medlem_kontakter ORDER BY id'),
            // Klubber med Træningshold: holdene ud for hvert medlem (ikke afsluttede sæsoner)
            medHold ? query(`SELECT hm.medlem_id, h.navn, hm.status FROM traeningshold_medlemmer hm
                             JOIN traeningshold h ON h.id = hm.hold_id WHERE h.saeson_slut >= ? ORDER BY h.navn`, [idag]) : [],
            // Klubber med Min side: hvem der har login til familien
            medMinside ? query('SELECT g.id, lf.familie_id, g.mail, g.navn FROM medlem_login_familier lf JOIN medlem_logins g ON g.id = lf.login_id ORDER BY g.id') : []
        ]);
        res.json({
            idag, medHold, medMinside, medBilleder, medBetaling, serGaeld,
            medlemmer: liste.map(m => ({
                ...m, selvoprettet: !!m.selvoprettet, aldersgruppe: medlemmer.aldersgruppe(m.foedselsdato, idag),
                // Et selvoprettet medlem, der ligner et, klubben har i forvejen (kun et vink)
                ligner: m.selvoprettet ? minside.ligner(m, liste) : [],
                mangler: mangler.get(m.id) || 0,
                fritaget: fritagelse.omfang(fri, m.id, saeson(idag)),
                roller: rolle.ROLLER.filter(r => roller.some(x => x.medlem_id === m.id && x.rolle === r)),
                // Brugeren til klubbens sider: kun hvem, ikke hvad den har adgang til (det står på Brugere)
                bruger: brugere.filter(b => b.medlem_id === m.id).map(({ id, navn, adgang }) => ({ id, navn, adgang: !!Number(adgang) }))[0] || null,
                slettes: slettesDatoer(m.udmeldt),
                ...(medBilleder ? { nejTilBilleder: !!billeder.nej(m, valg.get(m.id) || [], idag) } : {}),
                hold: paaHold.filter(p => p.medlem_id === m.id).map(p => ({ navn: p.navn, venteliste: p.status === 'venteliste' }))
            })),
            familier: familier.map(f => ({
                ...f, kontakter: kontakter.filter(k => k.familie_id === f.id).map(({ familie_id, ...k }) => k),
                logins: logins.filter(l => l.familie_id === f.id).map(({ familie_id, ...l }) => l)
            }))
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/medlemmer/medlemstal?aar=2026&medtag=1 — tallene til den årlige indberetning på
// medlemstal.dk (DIF og DGI). Reglerne: config/medlemstal.js. Intet sendes nogen steder.
// medtag=1: tæl også dem, der mangler en indmeldelsesdato.
router.get('/medlemstal', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const { valg, standard } = medlemstal.aarValg(idag);
        const aar = req.query.aar === undefined ? standard : Number(req.query.aar);
        if (!valg.includes(aar)) return res.status(400).json({ error: 'Vælg et af de tre seneste år' });
        const [liste, hold, roller, [kunBruger]] = await Promise.all([
            query(`SELECT m.id, m.fornavn, m.efternavn, ${D('m.foedselsdato')} AS foedselsdato, m.koen, m.type,
                          ${D('m.indmeldt')} AS indmeldt, ${D('m.udmeldt')} AS udmeldt, ${D('m.oprettet')} AS oprettet,
                          m.selvoprettet, m.aendret_af,
                          (EXISTS (SELECT 1 FROM traeningshold_medlemmer hm WHERE hm.medlem_id = m.id AND hm.status = 'plads')
                           OR EXISTS (SELECT 1 FROM traening_fremmoede f WHERE f.medlem_id = m.id)
                           OR EXISTS (SELECT 1 FROM betalingskrav k WHERE k.medlem_id = m.id AND k.arrangement_id = 0)) AS paa_hold
                   FROM medlemmer m ORDER BY m.fornavn, m.efternavn, m.id`),
            query(`SELECT hm.medlem_id, ${D('h.saeson_start')} AS start FROM traeningshold_medlemmer hm
                   JOIN traeningshold h ON h.id = hm.hold_id WHERE hm.status = 'plads'`),
            query('SELECT medlem_id, rolle FROM medlem_roller'),
            // Trænere på et hold, som kun er brugere og ikke koblet til et medlem: dem kender listen ikke
            query('SELECT COUNT(DISTINCT bruger_id) AS antal FROM traeningshold_traenere WHERE bruger_id NOT IN (SELECT bruger_id FROM medlem_brugere)')
        ]);
        const rollerFor = new Map();
        for (const r of roller) rollerFor.set(r.medlem_id, [...(rollerFor.get(r.medlem_id) || []), r.rolle]);
        const starter = new Map();
        for (const h of hold) starter.set(h.medlem_id, [...(starter.get(h.medlem_id) || []), h.start]);
        res.json({
            aar, valg, idag, foreloebig: idag < `${aar}-12-31`,
            ...medlemstal.beregn(liste.map(m => ({
                ...m, selvoprettet: !!m.selvoprettet, uroert: m.aendret_af === 'Min side', paaHold: !!Number(m.paa_hold),
                holdstarter: starter.get(m.id) || []
            })), aar, { medtagUdenDato: req.query.medtag === '1' }),
            frivillige: {
                ...medlemstal.beregnFrivillige(liste.map(m => ({ ...m, roller: rollerFor.get(m.id) || [] })), aar),
                kunBruger: Number(kunBruger.antal)
            }
        });
    } catch (error) {
        next(error);
    }
});

// GET /api/medlemmer/:id/billeder → { nej, historik } — hvem har sagt nej til billeder, og hvornår
router.get('/:id(\\d+)/billeder', kraevDel('billeder'), async (req, res, next) => {
    try {
        const m = await queryOne(`SELECT id, type, ${D('foedselsdato')} AS foedselsdato FROM medlemmer WHERE id = ?`, [req.params.id]);
        if (!m) return res.status(404).json({ error: 'Medlemmet findes ikke længere' });
        const raekker = (await billeder.hent(query, [m.id])).get(m.id) || [];
        res.json({ nej: !!billeder.nej(m, raekker, koebenhavnNu().dato),
            historik: raekker.map(({ valg, som, navn, mail, af, tid }) => ({ valg, som, navn, mail, af, tid })).reverse() });
    } catch (error) {
        next(error);
    }
});

// POST /api/medlemmer/:id/billeder  { valg: 'nej'|'ok', navn } — klubben skriver et nej ind
// (eller tager det tilbage) for en familie, der ikke selv kan på Min side. navn: hvem det kommer fra.
router.post('/:id(\\d+)/billeder', kraevDel('billeder'), async (req, res, next) => {
    try {
        const b = req.body || {};
        const navn = rens(b.navn, 120);
        if (!['ok', 'nej'].includes(b.valg)) return res.status(400).json({ error: 'Ukendt valg' });
        if (navn.length < 2) return res.status(400).json({ error: 'Skriv, hvem det kommer fra' });
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            if (!await qOne('SELECT id FROM medlemmer WHERE id = ? FOR UPDATE', [req.params.id])) {
                throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            }
            await billeder.gem(q, { medlem_id: Number(req.params.id), valg: b.valg, som: 'klub', navn, af: hvem(req) });
        });
        res.status(201).json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/medlemmer  { …felterne, familie }
router.post('/', async (req, res, next) => {
    try {
        const m = medlemmer.normaliserMedlem(req.body, koebenhavnNu().dato);
        const f = tolkFamilie(req.body);
        if (m.error || f.error) return res.status(400).json({ error: m.error || f.error });
        m.value.indmeldt = m.value.indmeldt || koebenhavnNu().dato;   // oprettet i hånden: meldt ind nu
        const id = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const ny = await indsaet(q, m.value, await gemFamilie(q, qOne, f.value), hvem(req));
            await rolle.gemRoller(q, ny, rolle.tolkRoller(req.body.roller));
            return ny;
        });
        res.status(201).json({ success: true, id });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// PUT /api/medlemmer/:id
router.put('/:id(\\d+)', async (req, res, next) => {
    try {
        const m = medlemmer.normaliserMedlem(req.body, koebenhavnNu().dato);
        const f = tolkFamilie(req.body);
        if (m.error || f.error) return res.status(400).json({ error: m.error || f.error });
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            if (!await qOne('SELECT id FROM medlemmer WHERE id = ?', [req.params.id])) {
                throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            }
            const familieId = await gemFamilie(q, qOne, f.value);
            await q(
                `UPDATE medlemmer SET ${KOLONNER.map(k => `${k} = ?`).join(', ')}, familie_id = ?, aendret_af = ? WHERE id = ?`,
                [...KOLONNER.map(k => m.value[k]), familieId, hvem(req), req.params.id]
            );
            // Ens egne opgaver ændres ikke herfra (de kan give adgang, fx til trænernes mappe)
            if (!await erMigSelv(req, req.params.id)) await rolle.gemRoller(q, req.params.id, rolle.tolkRoller(req.body.roller));
            await rydTommeFamilier(q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/medlemmer/:id/udmeld  { udmeldt: true|false } — medlemmet bliver stående som udmeldt
router.post('/:id(\\d+)/udmeld', async (req, res, next) => {
    try {
        const ud = !(req.body && req.body.udmeldt === false);
        // Selve udmeldelsen (pladser, tilbud, planen for næste sæson, fritagelse) står i config/udmeldelse.js.
        // "Meld ind igen" fjerner også en planlagt udmeldelse ved sæsonens slut.
        // I én transaktion: en fejl midtvejs må ikke efterlade et udmeldt medlem med pladser og åbne tilbud
        const fandtes = ud ? await transaktion(({ query: q }) => udmeldelse.udmeld(q, req.params.id, koebenhavnNu().dato, hvem(req)))
            // Indmeldt sættes til i dag (før udmeldt nulstilles): ellers talte pausen med som medlemskab i tallene til DIF og DGI
            : (await query('UPDATE medlemmer SET indmeldt = IF(udmeldt IS NULL, indmeldt, ?), udmeldt = NULL, udmeldes = NULL, udmeldes_grund = NULL, aendret_af = ? WHERE id = ?', [koebenhavnNu().dato, hvem(req), req.params.id])).affectedRows;
        if (!fandtes) return res.status(404).json({ error: 'Medlemmet findes ikke længere' });
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// PUT /api/medlemmer/:id/roller  { roller } — opgaver uden adgang: for den, der ikke har siden Brugere
router.put('/:id(\\d+)/roller', async (req, res, next) => {
    try {
        const roller = rolle.tolkRoller(req.body && req.body.roller);
        if (!roller) return res.status(400).json({ error: 'Opgaverne mangler' });
        if (await erMigSelv(req, req.params.id)) return res.status(403).json({ error: 'Du kan ikke ændre dine egne opgaver. Bed en anden i klubben om det.' });
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            if (!await qOne('SELECT id FROM medlemmer WHERE id = ? FOR UPDATE', [req.params.id])) throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            await rolle.gemRoller(q, req.params.id, roller);
        });
        res.json({ success: true });
    } catch (error) { svarFejl(res, next)(error); }
});

// DELETE /api/medlemmer/:id — sletter helt (fx en fejloprettelse, eller når oplysningerne skal væk)
router.delete('/:id(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const r = await q('DELETE FROM medlemmer WHERE id = ?', [req.params.id]);
            if (!r.affectedRows) throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            await q('DELETE FROM traeningshold_medlemmer WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM hold_tilbud WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM hold_fordeling WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM hold_fordeling_ekstra WHERE medlem_id = ?', [req.params.id]);
            await q('UPDATE hold_forespoergsler SET medlem_id = NULL WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM traening_fremmoede WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM medlem_billedvalg WHERE medlem_id = ?', [req.params.id]);
            await rolle.medlemSlettet(q, req.params.id);
            await q('DELETE FROM arrangement_tilmeldinger WHERE medlem_id = ?', [req.params.id]);
            // Krav, der ikke er betalt på, forsvinder med medlemmet; de betalte står i regnskabet
            await q('DELETE FROM betalingskrav WHERE medlem_id = ? AND betalt = 0', [req.params.id]);
            // Et krav, der kun er betalt delvist, ville ellers stå som "Mangler" for altid: ingen er tilbage til at betale resten,
            // og et krav med en betaling kan ikke fjernes. Kravet sættes til det, der er betalt.
            await q('UPDATE betalingskrav SET fuld_pris = betalt - tilbagebetalt, rabat = FALSE, pris_fast = TRUE WHERE medlem_id = ? AND betalt > 0 AND fuld_pris > betalt - tilbagebetalt', [req.params.id]);
            await rydTommeFamilier(q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/medlemmer/:id/slaa-sammen  { med } — et selvoprettet medlem (:id) er
// det samme som et, klubben har i forvejen (med). Klubbens medlem bliver stående
// og overtager hold og fremmøde; familien fra Min side flytter med, så dens
// logins får adgang til klubbens medlem. Det er her, og kun her, at nogen får
// adgang til et medlem på navnet: fordi klubben har set på det og sagt ja.
router.post('/:id(\\d+)/slaa-sammen', async (req, res, next) => {
    try {
        const til = Number(req.body && req.body.med) || 0;
        await transaktion(async ({ query: q, queryOne: qOne }) => {
            const fra = await qOne('SELECT * FROM medlemmer WHERE id = ? FOR UPDATE', [req.params.id]);
            const behold = await qOne('SELECT * FROM medlemmer WHERE id = ? FOR UPDATE', [til]);
            if (!fra || !behold) throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            if (!fra.selvoprettet || behold.selvoprettet || fra.id === behold.id) {
                throw Object.assign(new Error('Kun et medlem oprettet fra Min side kan slås sammen med et, klubben selv har oprettet'), { status: 400 });
            }
            // Familierne bliver til én: klubbens, hvis medlemmet har en, ellers den fra Min side
            const familieId = behold.familie_id || fra.familie_id;
            if (fra.familie_id && fra.familie_id !== familieId) {
                await q('UPDATE medlemmer SET familie_id = ? WHERE familie_id = ?', [familieId, fra.familie_id]);
                await q('INSERT IGNORE INTO medlem_login_familier (login_id, familie_id) SELECT login_id, ? FROM medlem_login_familier WHERE familie_id = ?', [familieId, fra.familie_id]);
                await q('DELETE FROM medlem_login_familier WHERE familie_id = ?', [fra.familie_id]);
                await q(`DELETE k FROM medlem_kontakter k JOIN medlem_kontakter b ON b.familie_id = ? AND b.mail = k.mail AND b.mail <> ''
                         WHERE k.familie_id = ?`, [familieId, fra.familie_id]);
                await q('UPDATE medlem_kontakter SET familie_id = ? WHERE familie_id = ?', [familieId, fra.familie_id]);
                await q('DELETE FROM medlem_invitationer WHERE familie_id = ?', [fra.familie_id]);
            }
            // Hold og fremmøde: det, klubbens medlem ikke allerede har. Har den ene en plads
            // og den anden kun venteliste på samme hold, er det pladsen, der gælder.
            await q(`UPDATE traeningshold_medlemmer b JOIN traeningshold_medlemmer f ON f.hold_id = b.hold_id AND f.medlem_id = ?
                     SET b.status = 'plads' WHERE b.medlem_id = ? AND f.status = 'plads'`, [fra.id, behold.id]);
            await q(`DELETE f FROM traeningshold_medlemmer f JOIN traeningshold_medlemmer b ON b.hold_id = f.hold_id AND b.medlem_id = ?
                     WHERE f.medlem_id = ?`, [behold.id, fra.id]);
            await q('UPDATE traeningshold_medlemmer SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q('UPDATE hold_tilbud SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q('UPDATE IGNORE hold_fordeling SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q('DELETE FROM hold_fordeling WHERE medlem_id = ?', [fra.id]);
            await q('UPDATE IGNORE hold_fordeling_ekstra SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q('DELETE FROM hold_fordeling_ekstra WHERE medlem_id = ?', [fra.id]);
            await q('UPDATE hold_forespoergsler SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q(`DELETE f FROM traening_fremmoede f JOIN traening_fremmoede b ON b.hold_id = f.hold_id AND b.dato = f.dato AND b.medlem_id = ?
                     WHERE f.medlem_id = ?`, [behold.id, fra.id]);
            await q('UPDATE traening_fremmoede SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await q(`DELETE f FROM arrangement_tilmeldinger f JOIN arrangement_tilmeldinger b ON b.arrangement_id = f.arrangement_id AND b.medlem_id = ?
                     WHERE f.medlem_id = ?`, [behold.id, fra.id]);
            await q('UPDATE arrangement_tilmeldinger SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            // Krav: samme hold og sæson (eller arrangement) hos begge → det med betaling bliver stående
            await q(`DELETE f FROM betalingskrav f JOIN betalingskrav b ON b.hold_id = f.hold_id AND b.saeson_start = f.saeson_start AND b.arrangement_id = f.arrangement_id AND b.medlem_id = ?
                     WHERE f.medlem_id = ? AND f.betalt = 0`, [behold.id, fra.id]);
            await q(`DELETE b FROM betalingskrav b JOIN betalingskrav f ON f.hold_id = b.hold_id AND f.saeson_start = b.saeson_start AND f.arrangement_id = b.arrangement_id AND f.medlem_id = ?
                     WHERE b.medlem_id = ? AND b.betalt = 0`, [fra.id, behold.id]);
            await q('UPDATE IGNORE betalingskrav SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            await rolle.slaaSammen(q, fra.id, behold.id);
            // Valgene om billeder: alle følger med
            await q('UPDATE medlem_billedvalg SET medlem_id = ? WHERE medlem_id = ?', [behold.id, fra.id]);
            // Tomme felter hos klubbens medlem udfyldes fra det selvoprettede
            const felter = ['mail', 'telefon', 'adresse', 'postnr', 'bynavn', 'koen', 'foedselsdato'].filter(f => !behold[f] && fra[f]);
            // Var klubbens medlem meldt ud, er det nu tilbage: det selvoprettede er et aktivt medlem
            const tilbage = behold.udmeldt && !fra.udmeldt ? ', udmeldt = NULL, udmeldes = NULL, udmeldes_grund = NULL' : '';
            await q(`UPDATE medlemmer SET familie_id = ?, aendret_af = ?${tilbage}${felter.map(f => `, ${f} = ?`).join('')} WHERE id = ?`,
                [familieId, hvem(req), ...felter.map(f => fra[f]), behold.id]);
            await q('DELETE FROM medlemmer WHERE id = ?', [fra.id]);
            await rydTommeFamilier(q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// DELETE /api/medlemmer/logins/:id/familier/:familieId — fjern en persons adgang
// til én familie på Min side. Har personen andre familier, beholder den dem; var
// det den eneste, slettes loginnet. Personen kan kun komme ind i familien igen
// efter reglerne i config/minside.js.
router.delete('/logins/:id(\\d+)/familier/:familieId(\\d+)', async (req, res, next) => {
    try {
        const staar = await transaktion(async ({ query: q, queryOne: qOne }) => {
            const l = await qOne('SELECT id, mail FROM medlem_logins WHERE id = ? FOR UPDATE', [req.params.id]);
            const r = l ? await q('DELETE FROM medlem_login_familier WHERE login_id = ? AND familie_id = ?', [l.id, req.params.familieId]) : { affectedRows: 0 };
            if (!r.affectedRows) throw Object.assign(new Error('Adgangen findes ikke længere'), { status: 404 });
            const { n } = await qOne('SELECT COUNT(*) AS n FROM medlem_login_familier WHERE login_id = ?', [l.id]);
            if (!Number(n)) {
                await q('DELETE FROM medlem_logins WHERE id = ?', [l.id]);
                await q("DELETE FROM eksterne_logins WHERE slags = 'medlem' AND ejer_id = ?", [l.id]);
            }
            // Står mailen stadig på familien, kommer personen ind igen ved næste login: sig det til klubben
            const [paa] = await q(`SELECT 1 AS x FROM medlemmer WHERE familie_id = ? AND mail = ?
                                   UNION SELECT 1 FROM medlem_kontakter WHERE familie_id = ? AND mail = ? LIMIT 1`, [req.params.familieId, l.mail, req.params.familieId, l.mail]);
            return !!paa;
        });
        res.json({ success: true, mailStaar: staar });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});


// ── Kobling til spillerne på badmintonplayer.dk ──
// Regler og hensyn: config/bpKobling.js. Klubbens spillere kommer fra det, Holdleder
// allerede har hentet (passivt opslag: her sættes aldrig en hentning i gang).
const STATS_URL = (process.env.STATS_URL || 'http://stats-backend:3002').replace(/\/+$/, '');
const BP_TJEK_PR_KALD = 12;

async function statsKald(sti, valg = {}) {
    try {
        const svar = await fetch(STATS_URL + sti, { ...valg, headers: { Accept: 'application/json', 'X-Intern-Noegle': process.env.STATS_INTERN_NOEGLE || '',
            ...(valg.body ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(45000) });
        return { status: svar.status, json: await svar.json().catch(() => ({})) };
    } catch { return null; }
}

// POST /api/medlemmer/bp/find → { koblet: [{ medlem, spiller }], tvivl: [{ id, navn, foedt, kandidater }], flere, spillere }
// Kobler dem, hvor navn og fødselsdato passer på præcis én af klubbens spillere.
// Resten med en mulig spiller kommer tilbage som tvivl. Højst 12 fødselsdatoer
// tjekkes pr. kald (ét opslag hver hos badmintonplayer.dk): flere = tryk igen.
router.post('/bp/find', async (req, res, next) => {
    try {
        const r = await queryOne("SELECT setting_value FROM settings WHERE setting_key = 'hold_bp_klub'");
        let klub = null;
        try { klub = r && r.setting_value ? JSON.parse(r.setting_value) : null; } catch { /* ugyldig indstilling */ }
        if (!klub || !/^\d{1,9}$/.test(String(klub.id))) return res.status(400).json({ error: 'Vælg først klubben på siden Holdleder, så vi ved, hvilke spillere der er jeres.' });
        const saeson = String(saesonNu(new Date()));
        const k = await statsKald(`/api/opstilling/klub?${new URLSearchParams({ clubId: String(klub.id), clubName: klub.navn || 'klub', season: saeson, passiv: '1' })}`);
        if (!k) return res.status(502).json({ error: 'Statistik-tjenesten svarer ikke lige nu. Prøv igen om lidt.' });
        if (k.status !== 200 || !k.json.data) return res.status(400).json({ error: 'Klubbens kampe er ikke hentet endnu. Åbn siden Holdleder, vent til holdene er hentet, og prøv igen.' });
        const spillere = k.json.data.spillere || [];

        const alle = await query(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedt, bp_spiller_id FROM medlemmer WHERE udmeldt IS NULL ORDER BY efternavn, fornavn, id`);
        const optagne = new Set(alle.filter(m => m.bp_spiller_id).map(m => String(m.bp_spiller_id)));
        const emner = alle.filter(m => !m.bp_spiller_id)
            .map(m => ({ m, navn: `${m.fornavn} ${m.efternavn}`.trim(), kand: bpKobling.kandidater(`${m.fornavn} ${m.efternavn}`, spillere, optagne) }))
            .filter(e => e.kand.length);

        // Fødselsdatoer: kun for dem, der har en, og kun så mange pr. kald
        const par = [];
        let flere = false;
        for (const e of emner) {
            const dato = bpKobling.ddmmyy(e.m.foedt);
            if (!dato) continue;
            for (const c of e.kand) {
                if (par.length >= BP_TJEK_PR_KALD) { flere = true; c.passer = null; continue; }
                par.push({ id: c.id, dato, c });
            }
        }
        if (par.length) {
            const t = await statsKald('/api/intern/foedt', { method: 'POST', body: JSON.stringify({ season: saeson, par: par.map(p => ({ id: p.id, dato: p.dato })) }) });
            if (!t || t.status !== 200) return res.status(502).json({ error: 'Fødselsdatoerne kunne ikke tjekkes hos badmintonplayer.dk lige nu. Prøv igen om lidt.' });
            for (const p of par) p.c.passer = t.json.svar ? t.json.svar[p.id] : null;
        }

        const koblet = [], tvivl = [];
        for (const e of emner) {
            const a = bpKobling.afgoer(e.kand.filter(c => !optagne.has(c.id)));
            if (!a) continue;
            if (a.auto) {
                await query('UPDATE medlemmer SET bp_spiller_id = ? WHERE id = ? AND bp_spiller_id IS NULL', [a.auto, e.m.id]);
                optagne.add(a.auto);
                koblet.push({ medlem: e.navn, spiller: e.kand.find(c => c.id === a.auto).navn });
            } else {
                tvivl.push({ id: e.m.id, navn: e.navn, foedt: e.m.foedt || null,
                    kandidater: a.tvivl.map(c => ({ id: c.id, navn: c.navn, aargange: c.aargange, passer: c.passer === true ? true : (c.passer === null ? null : undefined) })) });
            }
        }
        res.json({ koblet, tvivl, flere, spillere: spillere.length, alleredeKoblet: optagne.size - koblet.length });
    } catch (e) { next(e); }
});

// PUT /api/medlemmer/:id/bp  { spiller_id } — klubbens eget valg i et tvivlstilfælde (tom = fjern koblingen)
router.put('/:id(\\d+)/bp', async (req, res, next) => {
    try {
        const id = String((req.body && req.body.spiller_id) || '').trim();
        if (id && !/^\d{1,9}$/.test(id)) return res.status(400).json({ error: 'Spiller-id er et tal' });
        if (id && await queryOne('SELECT id FROM medlemmer WHERE bp_spiller_id = ? AND id <> ?', [id, req.params.id])) {
            return res.status(400).json({ error: 'Den spiller er allerede koblet til et andet medlem' });
        }
        const svar = await query('UPDATE medlemmer SET bp_spiller_id = ? WHERE id = ?', [id || null, req.params.id]);
        if (!svar.affectedRows) return res.status(404).json({ error: 'Medlemmet findes ikke længere' });
        res.json({ success: true });
    } catch (e) { next(e); }
});

// POST /api/medlemmer/import  { kolonner: [...], raekker: [[...]], indmeldtNr, gem: false|true }
// indmeldtNr: kolonnen med indmeldelsesdatoen, når klubben selv vælger (-1 = ingen).
// gem: false → kun et overblik (hvad genkendes, hvor mange er nye, hvad fejler).
// gem: true → de nye oprettes; dem, der allerede findes (samme navn og fødselsdato), springes over.
const importIgang = new Set();   // klubber, der gemmer en import lige nu
router.post('/import', storJson, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const iForvejen = await query(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, ${D('indmeldt')} AS indmeldt,
            ${D('udmeldt')} AS udmeldt, (indmeldt IS NULL OR ABS(DATEDIFF(indmeldt, oprettet)) <= 1) AS ukendt FROM medlemmer`);
        const t = medlemmer.tolkImport(req.body || {}, idag, new Set(iForvejen.map(medlemmer.noegle)));
        if (t.error) return res.status(400).json({ error: t.error });
        // Dem, der er her i forvejen, får kun indmeldelsesdatoen fra filen: når den mangler, eller når
        // den bare er dagen, de blev oprettet, og filens er ældre. Kun når navn og fødselsdato passer på præcis én.
        const saetDato = [];
        const naaet = new Set();
        for (const d of t.datoer) {
            const ens = iForvejen.filter(m => medlemmer.noegle(m) === d.noegle);
            const m = ens[0];
            if (ens.length !== 1 || naaet.has(m.id) || !Number(m.ukendt) || (m.indmeldt && m.indmeldt <= d.indmeldt) || (m.udmeldt && d.indmeldt > m.udmeldt)) continue;
            naaet.add(m.id);
            saetDato.push({ id: m.id, indmeldt: d.indmeldt });
        }

        const overblik = {
            kolonner: t.felter.filter(Boolean).map(f => medlemmer.FELT_NAVN[f]),
            ukendte: t.ukendte, nye: t.klar.length, dubletter: t.dubletter, fejl: t.fejl.slice(0, 50), fejlIalt: t.fejl.length,
            indmeldt: { ...t.indmeldt, uden: t.indmeldt.uden.slice(0, 100), udenIalt: t.indmeldt.uden.length }, nyeDatoer: saetDato.length,
            familier: new Set(t.klar.map(r => r.familie && r.familie.noegle).filter(Boolean)).size,
            eksempler: t.klar.slice(0, 5).map(r => ({
                navn: `${r.medlem.fornavn} ${r.medlem.efternavn}`.trim(), foedselsdato: r.medlem.foedselsdato,
                type: r.medlem.type, aldersgruppe: medlemmer.aldersgruppe(r.medlem.foedselsdato, idag)
            }))
        };
        if (!(req.body && req.body.gem === true)) return res.json({ success: true, gemt: false, ...overblik });

        // To importer på samme tid (to faner, eller et dobbelttryk) ville begge regne dubletter ud fra det
        // samme udgangspunkt og oprette medlemmerne to gange: kun én ad gangen pr. klub
        if (importIgang.has(req.clubDbName)) return res.status(409).json({ error: 'En import er i gang. Vent, til den er færdig, og hent siden igen.' });
        importIgang.add(req.clubDbName);
        try {
        await transaktion(async ({ query: q }) => {
            // Familier, der findes i forvejen, genbruges kun, når en forælder passer
            // (config/medlemmer.js findFamilie) — aldrig på navnet alene
            const kontakter = await q('SELECT familie_id, navn, mail FROM medlem_kontakter');
            const eksisterende = (await q('SELECT id, navn FROM medlem_familier'))
                .map(f => ({ ...f, kontakter: kontakter.filter(k => k.familie_id === f.id) }));
            const iFilen = new Map();
            for (const r of t.klar) {
                let familieId = null;
                if (r.familie) {
                    familieId = iFilen.get(r.familie.noegle) || medlemmer.findFamilie(r.familie, eksisterende);
                    if (!familieId) {
                        familieId = (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [r.familie.navn])).insertId;
                        for (const p of r.kontakter) {
                            await q('INSERT INTO medlem_kontakter (familie_id, navn, mail, telefon) VALUES (?, ?, ?, ?)',
                                [familieId, p.navn, p.mail, p.telefon]);
                        }
                    }
                    iFilen.set(r.familie.noegle, familieId);
                }
                await rolle.gemRoller(q, await indsaet(q, r.medlem, familieId, hvem(req), r.medlem.udmeldt), r.roller);
            }
            for (const d of saetDato) await q('UPDATE medlemmer SET indmeldt = ?, aendret_af = ? WHERE id = ?', [d.indmeldt, hvem(req), d.id]);
        });
        } finally { importIgang.delete(req.clubDbName); }
        res.json({ success: true, gemt: true, ...overblik });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
