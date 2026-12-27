// Medlemmer (klubstyring): kartotek, familier og import fra fil.
// Kun for klubber, hvor super-admin har slået delen til (config/klubstyring.js),
// og kun for brugere med adgang til siden Medlemmer.
const express = require('express');
const router = express.Router();
const { query, queryOne, transaktion } = require('../config/database');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');
const { requirePage } = require('../middleware/pagePermission');
const { medlemLimiter } = require('../middleware/rateLimiter');
const { kraevDel } = require('../config/klubstyring');
const medlemmer = require('../config/medlemmer');
const { koebenhavnNu } = require('./tournaments');

router.use(medlemLimiter, clubAdminAuth, kraevDel('medlemmer'), requirePage('medlemmer'));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const FELTER = `id, familie_id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, koen, type, mail, telefon,
    adresse, postnr, bynavn, ${D('indmeldt')} AS indmeldt, ${D('udmeldt')} AS udmeldt, bp_spiller_id, note`;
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
    return { value: { id: Number(f.id) || null, navn, kontakter: k.value } };
}

async function gemFamilie(q, qOne, f) {
    if (!f) return null;
    let id = f.id;
    if (id) {
        if (!await qOne('SELECT id FROM medlem_familier WHERE id = ?', [id])) {
            throw Object.assign(new Error('Familien findes ikke længere'), { status: 400 });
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

// En familie uden medlemmer har intet formål: den og dens forældre fjernes
async function rydTommeFamilier(q) {
    await q('DELETE FROM medlem_familier WHERE id NOT IN (SELECT familie_id FROM medlemmer WHERE familie_id IS NOT NULL)');
    await q('DELETE FROM medlem_kontakter WHERE familie_id NOT IN (SELECT id FROM medlem_familier)');
}

// Importen sender hele filen på én gang: kroppen læses her, efter login (se server.js)
const storJson = express.json({ limit: '2mb' });

const svarFejl = (res, next) => (e) => (e.status ? res.status(e.status).json({ error: e.message }) : next(e));

// GET /api/medlemmer → { idag, medlemmer: [...], familier: [{ id, navn, kontakter }] }
router.get('/', async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const medHold = (req.klubstyring || []).includes('traening');
        const [liste, familier, kontakter, paaHold] = await Promise.all([
            query(`SELECT ${FELTER} FROM medlemmer ORDER BY fornavn, efternavn, id`),
            query('SELECT id, navn FROM medlem_familier ORDER BY navn, id'),
            query('SELECT id, familie_id, navn, mail, telefon FROM medlem_kontakter ORDER BY id'),
            // Klubber med Træningshold: holdene ud for hvert medlem (ikke afsluttede sæsoner)
            medHold ? query(`SELECT hm.medlem_id, h.navn, hm.status FROM traeningshold_medlemmer hm
                             JOIN traeningshold h ON h.id = hm.hold_id WHERE h.saeson_slut >= ? ORDER BY h.navn`, [idag]) : []
        ]);
        res.json({
            idag, medHold,
            medlemmer: liste.map(m => ({
                ...m, aldersgruppe: medlemmer.aldersgruppe(m.foedselsdato, idag),
                hold: paaHold.filter(p => p.medlem_id === m.id).map(p => ({ navn: p.navn, venteliste: p.status === 'venteliste' }))
            })),
            familier: familier.map(f => ({
                ...f, kontakter: kontakter.filter(k => k.familie_id === f.id).map(({ familie_id, ...k }) => k)
            }))
        });
    } catch (error) {
        next(error);
    }
});

// POST /api/medlemmer  { …felterne, familie }
router.post('/', async (req, res, next) => {
    try {
        const m = medlemmer.normaliserMedlem(req.body, koebenhavnNu().dato);
        const f = tolkFamilie(req.body);
        if (m.error || f.error) return res.status(400).json({ error: m.error || f.error });
        const id = await transaktion(async ({ query: q, queryOne: qOne }) =>
            indsaet(q, m.value, await gemFamilie(q, qOne, f.value), hvem(req)));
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
        const r = await query('UPDATE medlemmer SET udmeldt = ?, aendret_af = ? WHERE id = ?',
            [ud ? koebenhavnNu().dato : null, hvem(req), req.params.id]);
        if (!r.affectedRows) return res.status(404).json({ error: 'Medlemmet findes ikke længere' });
        // Et udmeldt medlem optager ikke en plads på sine træningshold (fremmødet bliver stående)
        if (ud) await query('DELETE FROM traeningshold_medlemmer WHERE medlem_id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

// DELETE /api/medlemmer/:id — sletter helt (fx en fejloprettelse, eller når oplysningerne skal væk)
router.delete('/:id(\\d+)', async (req, res, next) => {
    try {
        await transaktion(async ({ query: q }) => {
            const r = await q('DELETE FROM medlemmer WHERE id = ?', [req.params.id]);
            if (!r.affectedRows) throw Object.assign(new Error('Medlemmet findes ikke længere'), { status: 404 });
            await q('DELETE FROM traeningshold_medlemmer WHERE medlem_id = ?', [req.params.id]);
            await q('DELETE FROM traening_fremmoede WHERE medlem_id = ?', [req.params.id]);
            await rydTommeFamilier(q);
        });
        res.json({ success: true });
    } catch (error) {
        svarFejl(res, next)(error);
    }
});

// POST /api/medlemmer/import  { kolonner: [...], raekker: [[...]], gem: false|true }
// gem: false → kun et overblik (hvad genkendes, hvor mange er nye, hvad fejler).
// gem: true → de nye oprettes; dem, der allerede findes (samme navn og fødselsdato), springes over.
router.post('/import', storJson, async (req, res, next) => {
    try {
        const idag = koebenhavnNu().dato;
        const findes = new Set((await query(`SELECT fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato FROM medlemmer`))
            .map(medlemmer.noegle));
        const t = medlemmer.tolkImport(req.body || {}, idag, findes);
        if (t.error) return res.status(400).json({ error: t.error });

        const overblik = {
            kolonner: t.felter.filter(Boolean).map(f => medlemmer.FELT_NAVN[f]),
            ukendte: t.ukendte, nye: t.klar.length, dubletter: t.dubletter, fejl: t.fejl.slice(0, 50), fejlIalt: t.fejl.length,
            familier: new Set(t.klar.map(r => r.familie && r.familie.noegle).filter(Boolean)).size,
            eksempler: t.klar.slice(0, 5).map(r => ({
                navn: `${r.medlem.fornavn} ${r.medlem.efternavn}`.trim(), foedselsdato: r.medlem.foedselsdato,
                type: r.medlem.type, aldersgruppe: medlemmer.aldersgruppe(r.medlem.foedselsdato, idag)
            }))
        };
        if (!(req.body && req.body.gem === true)) return res.json({ success: true, gemt: false, ...overblik });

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
                await indsaet(q, r.medlem, familieId, hvem(req), r.medlem.udmeldt);
            }
        });
        res.json({ success: true, gemt: true, ...overblik });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
