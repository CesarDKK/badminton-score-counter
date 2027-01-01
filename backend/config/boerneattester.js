// Overblik over børneattester (klubstyring): hvem skal have en, hvem mangler, og
// hvornår den sidst er indhentet. Ruterne: routes/boerneattester.js.
//
// Reglerne (slået op 2026-12-28):
//   - Bekendtgørelse nr. 1211 af 29/8 2022, § 1-2: idrætsforeninger skal indhente
//     attest på trænere, instruktører, holdledere m.fl. med fast tilknytning, der har
//     direkte kontakt med børn under 15 år eller færdes fast blandt dem — før de
//     begynder. Personen skal samtykke. Ikke igen ved almindelige sæsonpauser.
//   - Loven kræver ikke fornyelse. DIF: det kan være relevant hver 2-3 år.
//   - Attesten indhentes hos politiet. Der er ingen kobling dertil herfra.
//
// Der gemmes KUN datoen for, at attesten er indhentet. Den skrives, uanset hvad der
// står på attesten, så et svar med anmærkning ikke kan aflæses — derfor er der heller
// ikke "afventer svar", noter, historik eller log over datoerne.
const { saesonNu } = require('./holdOpstilling');
const mail = require('./mail');

const ROLLER = ['traener', 'holdleder', 'andet'];
const FORNY = [0, 1, 2, 3];          // år; 0 = ingen påmindelse
const FORNY_STANDARD = 3;
const SNART_DAGE = 30;
const PAAMIND_DAGE = 30;
const SLET_EFTER_AAR = 1;
const S_FORNY = 'boerneattest_forny_aar', S_PAAMINDET = 'boerneattest_paamindet';

const dage = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

function plusAar(iso, aar) {
    const [a, m, d] = iso.split('-');
    return `${Number(a) + aar}-${m}-${m === '02' && d === '29' ? '28' : d}`;
}

// Et hold fra Holdleder har børn under 15 år til og med U17: en U17-spiller kan være
// 14 år i efteråret (fylder 15 inden nytår)
function holdkampHoldUnder15(navn) {
    const m = /(?:^|[^A-ZÆØÅ])U\s?(\d{1,2})(?!\d)/i.exec(String(navn || ''));
    return !!m && Number(m[1]) <= 17;
}

// → 'ikke' | 'mangler' | 'forny' | 'snart' | 'ok'
function status({ skal, indhentet }, fornyAar, idag) {
    if (!skal) return 'ikke';
    if (!indhentet) return 'mangler';
    if (!fornyAar) return 'ok';
    const frist = plusAar(indhentet, fornyAar);
    if (frist <= idag) return 'forny';
    return frist <= dage(idag, SNART_DAGE) ? 'snart' : 'ok';
}
const HANDLING = ['mangler', 'forny', 'snart'];

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const saetning = async (q, noegle) => ((await q('SELECT setting_value FROM settings WHERE setting_key = ?', [noegle]))[0] || {}).setting_value;
const gemSaetning = (q, noegle, vaerdi) => q('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [noegle, String(vaerdi)]);

async function fornyAar(q) {
    const v = await saetning(q, S_FORNY);
    return v !== undefined && FORNY.includes(Number(v)) ? Number(v) : FORNY_STANDARD;
}

// Brugerne på nuværende og kommende hold → Map: bruger-id → { hold: [tekst], under15 }
async function paaHold(q, idag) {
    const ud = new Map();
    const med = (id, rolle, navn, boern) => {
        const p = ud.get(id) || { hold: [], under15: false };
        p.hold.push({ rolle, navn });
        p.under15 = p.under15 || boern;
        ud.set(id, p);
    };
    // Et ungdomshold, eller et andet hold med mindst én spiller under 15 år
    const traenere = await q(
        `SELECT t.bruger_id, h.navn, (h.gruppe = 'ungdom' OR EXISTS (
                SELECT 1 FROM traeningshold_medlemmer hm JOIN medlemmer m ON m.id = hm.medlem_id
                WHERE hm.hold_id = h.id AND hm.status = 'plads' AND m.foedselsdato > DATE_SUB(?, INTERVAL 15 YEAR))) AS boern
           FROM traeningshold_traenere t JOIN traeningshold h ON h.id = t.hold_id
          WHERE h.saeson_slut >= ? AND h.kladde = FALSE ORDER BY h.navn, h.id`, [idag, idag]);
    for (const t of traenere) med(t.bruger_id, 'traener', t.navn, !!Number(t.boern));
    const ledere = await q(
        `SELECT DISTINCT c.id, l.hold_noegle FROM hold_holdledere l JOIN club_admins c ON c.username = l.brugernavn
          WHERE l.saeson >= ? ORDER BY l.hold_noegle`, [String(saesonNu(new Date(idag)))]);
    for (const l of ledere) med(l.id, 'holdleder', l.hold_noegle, holdkampHoldUnder15(l.hold_noegle));
    return ud;
}

/**
 * Listen: brugere på hold, brugere med en dato uden et hold lige nu (sæsonpause) og
 * personer uden bruger. → [{ id, brugerId, navn, brugernavn, rolle, hold, auto, valg, skal, indhentet, frist, status, slettes }]
 */
async function hentPersoner(q, idag) {
    const [aar, aktive, raekker, brugere] = [
        await fornyAar(q), await paaHold(q, idag),
        await q(`SELECT id, bruger_id, navn, rolle, skal, ${D('indhentet')} AS indhentet, ${D('sidst_aktiv')} AS sidst_aktiv FROM boerneattester`),
        await q(`SELECT c.id, c.username, COALESCE(NULLIF(k.navn, ''), TRIM(CONCAT(m.fornavn, ' ', m.efternavn))) AS navn FROM club_admins c
                 LEFT JOIN hold_kontakter k ON k.brugernavn = c.username LEFT JOIN medlem_brugere mb ON mb.bruger_id = c.id LEFT JOIN medlemmer m ON m.id = mb.medlem_id`)
    ];
    const faerdig = (p) => ({
        ...p, status: p.pause ? 'pause' : status(p, aar, idag),
        frist: p.skal && p.indhentet && aar ? plusAar(p.indhentet, aar) : null
    });
    const gemt = new Map(raekker.filter(r => r.bruger_id).map(r => [r.bruger_id, r]));
    const ud = [];
    for (const b of brugere) {
        const a = aktive.get(b.id), r = gemt.get(b.id);
        if (!a && !r) continue;
        const auto = !!(a && a.under15), valg = r && r.skal !== null ? !!r.skal : null;
        ud.push(faerdig({
            id: null, brugerId: b.id, navn: b.navn || b.username, brugernavn: b.username, rolle: '', hold: a ? a.hold : [],
            auto, valg, skal: valg === null ? auto : valg, indhentet: r ? r.indhentet : null,
            pause: !a, slettes: !a && r.sidst_aktiv ? plusAar(r.sidst_aktiv, SLET_EFTER_AAR) : null
        }));
    }
    for (const r of raekker.filter(x => !x.bruger_id)) {
        ud.push(faerdig({ id: r.id, brugerId: null, navn: r.navn, brugernavn: '', rolle: r.rolle, hold: [], auto: true, valg: null, skal: true, indhentet: r.indhentet, pause: false, slettes: null }));
    }
    return ud.sort((a, b) => a.navn.localeCompare(b.navn, 'da'));
}

const antalHandling = (personer) => personer.filter(p => HANDLING.includes(p.status)).length;

// Trænere uden bruger på et ungdomshold (skrevet som tekst, eller valgt blandt medlemmerne):
// de kommer ikke selv på listen
async function hentForslag(q, idag, personer) {
    const kendte = new Set(personer.map(p => p.navn.trim().toLowerCase()));
    const r = await q(
        `SELECT TRIM(h.traener) AS navn, h.navn AS hold FROM traeningshold h
          WHERE h.gruppe = 'ungdom' AND h.kladde = FALSE AND h.saeson_slut >= ? AND TRIM(h.traener) <> ''
            AND NOT EXISTS (SELECT 1 FROM traeningshold_traenere t JOIN club_admins c ON c.id = t.bruger_id WHERE t.hold_id = h.id)
            AND NOT EXISTS (SELECT 1 FROM traeningshold_medlemstraenere mt WHERE mt.hold_id = h.id)
          UNION SELECT TRIM(CONCAT(m.fornavn, ' ', m.efternavn)), h.navn FROM traeningshold_medlemstraenere mt
            JOIN traeningshold h ON h.id = mt.hold_id JOIN medlemmer m ON m.id = mt.medlem_id
          WHERE h.gruppe = 'ungdom' AND h.kladde = FALSE AND h.saeson_slut >= ? AND m.udmeldt IS NULL
          ORDER BY hold, navn`, [idag, idag]);
    const ud = new Map();
    for (const x of r) if (!kendte.has(x.navn.toLowerCase())) ud.set(x.navn, [...(ud.get(x.navn) || []), x.hold]);
    return [...ud].map(([navn, hold]) => ({ navn, hold }));
}

/** Nattens oprydning (config/medlemSletning.js), i en transaktion. → antal slettede */
async function ryd(q, idag) {
    await q('DELETE FROM boerneattest_adgang WHERE bruger_id NOT IN (SELECT id FROM club_admins)');
    const uden = (await q('DELETE FROM boerneattester WHERE bruger_id IS NOT NULL AND bruger_id NOT IN (SELECT id FROM club_admins)')).affectedRows;
    const aktive = [...(await paaHold(q, idag)).keys()];
    if (aktive.length) await q(`UPDATE boerneattester SET sidst_aktiv = ? WHERE bruger_id IN (${aktive.map(() => '?').join(',')})`, [idag, ...aktive]);
    const gamle = (await q(`DELETE FROM boerneattester WHERE bruger_id IS NOT NULL AND sidst_aktiv <= DATE_SUB(?, INTERVAL ${SLET_EFTER_AAR} YEAR)`, [idag])).affectedRows;
    return uden + gamle;
}

/**
 * Påmindelsen til de udpegede: højst hver 30. dag, og kun når nogen mangler eller skal
 * fornyes. Ingen navne i mailen. Første gang sættes kun datoen, så en klub, der lige er
 * begyndt, har en måned til at få skrevet datoerne ind. → antal sendte
 */
async function paamind(q, { idag, adresse, klub }) {
    const sidst = await saetning(q, S_PAAMINDET);
    if (!sidst) { await gemSaetning(q, S_PAAMINDET, idag); return 0; }
    if (dage(sidst, PAAMIND_DAGE) > idag || !await mail.kanKlubSende()) return 0;
    const antal = antalHandling(await hentPersoner(q, idag));
    if (!antal) return 0;
    const til = await q("SELECT c.email FROM boerneattest_adgang a JOIN club_admins c ON c.id = a.bruger_id WHERE c.email IS NOT NULL AND c.email <> ''");
    let sendt = 0;
    for (const t of til) {
        if (await mail.send({
            til: t.email, emne: `Børneattester i ${klub}`,
            tekst: `Hej\n\n${antal === 1 ? '1 person' : `${antal} personer`} på jeres liste mangler en børneattest eller skal snart have den fornyet.\n\nSe listen her: ${adresse}/boerneattester.html\n\nDu får mailen, fordi klubben har udpeget dig til at holde styr på børneattester. Den kommer højst en gang om måneden.\n\nVenlig hilsen\nBadmintonApp`
        })) sendt++;
    }
    if (sendt) await gemSaetning(q, S_PAAMINDET, idag);
    return sendt;
}

// Dagligt job (scheduler.js) for de klubber, der har delen. En fejl i én klub stopper ikke de næste.
async function paamindAlle({ log = console, kun = null } = {}) {
    const masterDb = require('./masterDatabase');
    const { query } = require('./database');
    const { runWithTenant } = require('./tenantPools');
    const { aktiveDele } = require('./klubstyring');
    const { koebenhavnNu } = require('../routes/tournaments');
    const idag = koebenhavnNu().dato;
    const klubber = await masterDb.query('SELECT id, name, subdomain, db_name, klubstyring, klubstyring_dele FROM clubs WHERE is_active = 1 AND klubstyring = 1 AND slettes_at IS NULL');
    for (const k of klubber) {
        if ((kun && !kun.includes(k.id)) || !aktiveDele(k).includes('boerneattester')) continue;
        try {
            const adresse = `https://${k.subdomain}.${process.env.APP_DOMAIN || 'badmintonapp.dk'}`;
            await runWithTenant(k.db_name, () => paamind(query, { idag, adresse, klub: k.name }));
        } catch (e) {
            log.error(`❌ Påmindelse om børneattester fejlede for ${k.db_name}:`, e.message);
        }
    }
}

// De udpegede brugere (siden Brugere)
const hentUdpegede = async (q) => (await q('SELECT a.bruger_id FROM boerneattest_adgang a JOIN club_admins c ON c.id = a.bruger_id')).map(r => r.bruger_id);

// Brugeren er slettet: datoen og adgangen med
async function sletForBruger(q, id) {
    try {
        await q('DELETE FROM boerneattester WHERE bruger_id = ?', [id]);
        await q('DELETE FROM boerneattest_adgang WHERE bruger_id = ?', [id]);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }   // før migration 091
}

module.exports = {
    ROLLER, FORNY, S_FORNY, S_PAAMINDET, plusAar, holdkampHoldUnder15, status, fornyAar, gemSaetning,
    hentPersoner, antalHandling, hentForslag, ryd, paamind, paamindAlle, hentUdpegede, sletForBruger
};
