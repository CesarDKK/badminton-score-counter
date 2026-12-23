// Papirkurv for slettede turneringer og holdkampe (migration 076).
//
// Alt, der hører til, flyttes som JSON til én række i papirkurv og slettes så
// fra de rigtige tabeller — i samme transaktion, så intet kan gå tabt imellem.
// Hentes den tilbage, får rækkerne deres gamle id'er igen, så alt, der peger på
// dem, stadig passer. MySQL genbruger ikke id'er, så de er ledige.
//
// Klubbens backup har ikke papirkurven med: den er kun til fortrydelse.

const { query, transaktion } = require('./database');
const { normalizeValue } = require('./klubBackup');
const testTurnering = require('./testTurnering');

const BEHOLD_DAGE = 30;
// Demoen er åben for alle og må ikke kunne fylde databasen
const DEMO_MAKS = 20;
// Rækker pr. INSERT (en stor turnering har tusinder af kampe)
const PR_INSERT = 200;

// Tabellerne i den rækkefølge, de skal sættes ind igen. kampe: den med kampene
const TYPER = {
    turnering: {
        hoved: 'tournaments', kampe: 'tournament_matches',
        dele: [
            ['tournament_matches', 'SELECT * FROM tournament_matches WHERE tournament_id = ? FOR UPDATE'],
            ['tournament_player_clubs', 'SELECT * FROM tournament_player_clubs WHERE tournament_id = ?'],
            ['dommersedler', `SELECT d.* FROM dommersedler d JOIN tournament_matches m ON m.id = d.turnering_id
                               WHERE m.tournament_id = ?`],
        ],
        navn: (r) => r.name,
    },
    holdkamp: {
        hoved: 'team_matches', kampe: 'team_match_games',
        dele: [
            ['team_match_games', 'SELECT * FROM team_match_games WHERE team_match_id = ? FOR UPDATE'],
            ['dommersedler', `SELECT d.* FROM dommersedler d JOIN team_match_games g ON g.id = d.holdkamp_id
                               WHERE g.team_match_id = ?`],
        ],
        navn: (r) => `${r.team1_name} – ${r.team2_name}`,
    },
};

/** Slet turneringen/holdkampen, og læg den i papirkurven. → false, hvis den ikke findes */
async function slet(type, id, { demo = false } = {}) {
    const t = TYPER[type];
    const fundet = await transaktion(async (tx) => {
        const hoved = await tx.queryOne(`SELECT * FROM ${t.hoved} WHERE id = ? FOR UPDATE`, [id]);
        if (!hoved) return false;
        // En testturnering forsvinder alligevel selv efter et døgn
        if (type !== 'turnering' || !testTurnering.erTest(hoved.source_tournament_id)) {
            const tabeller = {};
            for (const [tabel, sql] of t.dele) tabeller[tabel] = await tx.query(sql, [id]);
            const kampe = tabeller[t.kampe];
            await tx.query(
                'INSERT INTO papirkurv (type, navn, status, kampe, spillet, data) VALUES (?, ?, ?, ?, ?, ?)',
                [type, t.navn(hoved), hoved.status, kampe.length, kampe.filter((k) => k.status === 'finished').length,
                    JSON.stringify({ hoved, tabeller })]);
        }
        await tx.query(`DELETE FROM ${t.hoved} WHERE id = ?`, [id]);
        return true;
    });
    if (fundet && demo) {
        const forMange = await query(`SELECT id FROM papirkurv ORDER BY id DESC LIMIT 100 OFFSET ${DEMO_MAKS}`);
        for (const r of forMange) await query('DELETE FROM papirkurv WHERE id = ?', [r.id]);
    }
    return fundet;
}

/** Kamphistorik → "Slet historik": alle afsluttede. → antal */
async function sletAfsluttede(type, valg) {
    const raekker = await query(`SELECT id FROM ${TYPER[type].hoved} WHERE status = 'finished' ORDER BY id`);
    let antal = 0;
    for (const r of raekker) if (await slet(type, r.id, valg)) antal++;
    return antal;
}

const I_TIDE = `slettet > NOW() - INTERVAL ${BEHOLD_DAGE} DAY`;

/** Det, der ligger der, nyeste først (uden selve kampene) */
function liste() {
    return query(`SELECT id, type, navn, status, kampe, spillet, slettet,
                         slettet + INTERVAL ${BEHOLD_DAGE} DAY AS forsvinder
                    FROM papirkurv WHERE ${I_TIDE} ORDER BY slettet DESC, id DESC`);
}

function fejl(status, tekst) {
    const e = new Error(tekst);
    e.status = status;
    return e;
}

// En kamp, der stod på en bane, venter nu: banen blev ryddet ved sletningen
function udenBane(kamp) {
    const k = { ...kamp };
    if (k.status === 'active') Object.assign(k, { status: 'pending', court_number: null, started_at: null });
    if ('naeste_bane' in k) k.naeste_bane = null;
    if ('kaldt_op' in k) k.kaldt_op = null;
    return k;
}

// Kun kolonner, tabellen har nu: en opdatering kan have fjernet en siden sletningen
async function indsaet(tx, tabel, raekker) {
    if (!raekker || !raekker.length) return;
    const findes = new Set((await tx.query(
        'SELECT column_name AS navn FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?', [tabel]))
        .map((r) => r.navn));
    const kol = Object.keys(raekker[0]).filter((k) => findes.has(k));
    for (let i = 0; i < raekker.length; i += PR_INSERT) {
        const del = raekker.slice(i, i + PR_INSERT);
        await tx.query(
            `INSERT INTO ${tabel} (${kol.map((k) => `\`${k}\``).join(', ')})
             VALUES ${del.map(() => `(${kol.map(() => '?').join(', ')})`).join(', ')}`,
            del.flatMap((r) => kol.map((k) => normalizeValue(r[k] === undefined ? null : r[k]))));
    }
}

// Samme regler som ved oprettelse: én slags ad gangen, og en holdkamp fra
// badmintonplayer.dk kun én gang
async function tjekPlads(tx, type, hoved) {
    if (hoved.status !== 'active') return;
    if (type === 'turnering') {
        const h = await tx.queryOne("SELECT team1_name, team2_name FROM team_matches WHERE status = 'active' LIMIT 1");
        if (h) throw fejl(409, `Holdkampen ${h.team1_name} – ${h.team2_name} er i gang. Afslut den, før turneringen hentes tilbage.`);
        return;
    }
    const t = await tx.queryOne("SELECT name FROM tournaments WHERE status = 'active' LIMIT 1");
    if (t) throw fejl(409, `Turneringen "${t.name}" er i gang. Afslut den, før holdkampen hentes tilbage.`);
    if (hoved.aktiv_kilde_id && await tx.queryOne('SELECT id FROM team_matches WHERE aktiv_kilde_id = ?', [hoved.aktiv_kilde_id])) {
        throw fejl(409, 'Holdkampen er oprettet igen fra badmintonplayer.dk. Slet den nye, hvis den gamle skal hentes tilbage.');
    }
}

/**
 * Hent tilbage. maa(række) afgør adgangen. → { type, id, navn, status, skaerm }
 * skaerm: turneringens valg af turneringstilstand, som kalderen slår til igen.
 */
async function gendan(papirkurvId, maa) {
    try {
        return await transaktion(async (tx) => {
            const r = await tx.queryOne(`SELECT * FROM papirkurv WHERE id = ? AND ${I_TIDE} FOR UPDATE`, [papirkurvId]);
            if (!r) throw fejl(404, 'Den ligger ikke i papirkurven mere.');
            if (!maa(r)) throw fejl(403, 'Din adgang omfatter ikke denne side');
            const t = TYPER[r.type];
            const { hoved, tabeller } = JSON.parse(r.data);
            await tjekPlads(tx, r.type, hoved);

            const skaerm = r.type === 'turnering' && hoved.status === 'active' && ['sat', 'venter'].includes(hoved.skaerm_tilstand)
                ? { tilstand: true, visQr: !!hoved.skaerm_qr } : null;
            if (skaerm) hoved.skaerm_tilstand = 'ingen';   // kalderen slår den til igen
            await indsaet(tx, t.hoved, [hoved]);
            for (const [tabel] of t.dele) {
                const raekker = tabeller[tabel] || [];
                await indsaet(tx, tabel, tabel === t.kampe ? raekker.map(udenBane) : raekker);
            }
            await tx.query('DELETE FROM papirkurv WHERE id = ?', [r.id]);
            return { type: r.type, id: hoved.id, navn: r.navn, status: hoved.status, skaerm };
        });
    } catch (e) {
        // Findes id'et allerede, er den kommet tilbage med en gendannet backup
        if (e.errno === 1062) throw fejl(409, 'Den findes allerede. Den er nok kommet tilbage med en gendannet backup.');
        throw e;
    }
}

/** Slet for altid */
async function sletForAltid(papirkurvId, maa) {
    const [r] = await query('SELECT id, type, status FROM papirkurv WHERE id = ?', [papirkurvId]);
    if (!r) throw fejl(404, 'Den ligger ikke i papirkurven mere.');
    if (!maa(r)) throw fejl(403, 'Din adgang omfatter ikke denne side');
    await query('DELETE FROM papirkurv WHERE id = ?', [r.id]);
}

/** Natjobbet (scheduler.js) */
const ryd = (q = query) => q(`DELETE FROM papirkurv WHERE NOT (${I_TIDE})`);

module.exports = { slet, sletAfsluttede, liste, gendan, sletForAltid, ryd, udenBane, BEHOLD_DAGE, DEMO_MAKS };
