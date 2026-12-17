// Turneringstilstand og QR-kode, der følger turneringen (migration 071).
//
// Den, der opretter en turnering, får at vide, at turneringstilstanden slås til
// på tabletterne, og kan sige nej. Når den sidste turnering, der har slået den
// til, afsluttes eller slettes, slås den fra igen. Holdkampe rører den ikke.
//
// Indstillingerne er klubbens (alle baner), ikke den enkelte turnerings. Derfor
// gælder et valg i kontrolcenteret for alle aktive turneringer på én gang.
//
// Importeres stævnet dagene før, venter tilstanden til dagen for den første
// kamp ('venter') — ellers manglede "Ryd banen" og "Skift til double" til
// træningen inden. Scheduleren (runTournamentAutoSync) slår den til.

const { query, queryOne } = require('./database');
const { publishConfigChange } = require('../events/gameStateEvents');

const KNAPPER = 'show_reset_button';      // 'false' = turneringstilstand
const SKJUL_QR = 'hide_tv_qr';
// Klubbens egen QR-indstilling fra før turneringen — findes kun, mens
// turneringen har ændret den (routes/settings.js sletter den, når klubben selv vælger)
const QR_FOER = 'turnering_qr_foer';

const hent = async (noegle) => {
    const r = await queryOne('SELECT setting_value FROM settings WHERE setting_key = ?', [noegle]);
    return r ? r.setting_value : null;
};
const gem = (noegle, vaerdi) => query(
    'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?',
    [noegle, vaerdi, vaerdi]);
const slet = (noegle) => query('DELETE FROM settings WHERE setting_key = ?', [noegle]);

/** Det, der gælder lige nu: { tilstand, qr } */
async function laes() {
    return { tilstand: await hent(KNAPPER) === 'false', qr: await hent(SKJUL_QR) !== 'true' };
}

/** Skriv kun det, der er ændret, og giv skærmene besked. → det, der gælder bagefter */
async function anvend(req, { tilstand, visQr }) {
    const foer = await laes();
    if (foer.tilstand !== tilstand) await gem(KNAPPER, tilstand ? 'false' : 'true');

    const gemt = await hent(QR_FOER);
    // Uden turneringstilstand gælder klubbens egen QR-indstilling igen
    const egen = gemt === null ? foer.qr : gemt === 'true';
    const qr = tilstand ? !!visQr : egen;
    if (qr !== foer.qr) await gem(SKJUL_QR, qr ? 'false' : 'true');
    if (qr === egen) { if (gemt !== null) await slet(QR_FOER); }
    else if (gemt === null) await gem(QR_FOER, String(egen));

    if (foer.tilstand !== tilstand || foer.qr !== qr) publishConfigChange(req, 'settings');
    return { tilstand, qr };
}

/** Dagen for turneringens første kamp: 'ÅÅÅÅ-MM-DD', eller null uden tider */
async function foersteDag(id) {
    const r = await queryOne(
        'SELECT LEFT(MIN(planned_time), 10) AS dag FROM tournament_matches WHERE tournament_id = ? AND planned_time IS NOT NULL', [id]);
    return (r && r.dag) || null;
}

/**
 * Gem valget for de givne aktive turneringer og slå til/fra.
 * valg: { tilstand, visQr, nu } — nu = vent ikke til første kampdag.
 * → { tilstand, qr, venter: dag | null }
 */
async function vaelg(req, turneringer, valg, idag) {
    if (!valg.tilstand) {
        for (const t of turneringer) await query("UPDATE tournaments SET skaerm_tilstand = 'ingen', skaerm_qr = TRUE WHERE id = ?", [t.id]);
        // En anden turnering (ikke med her) kan stadig have brug for den
        if (await andreSat(turneringer.map((t) => t.id))) return { ...await laes(), venter: null };
        return { ...await anvend(req, { tilstand: false }), venter: null };
    }
    let nu = false, venter = null;
    for (const t of turneringer) {
        const dag = await foersteDag(t.id);
        const klar = valg.nu || t.skaerm_tilstand === 'sat' || !dag || dag <= idag;
        await query('UPDATE tournaments SET skaerm_tilstand = ?, skaerm_qr = ? WHERE id = ?', [klar ? 'sat' : 'venter', valg.visQr ? 1 : 0, t.id]);
        if (klar) nu = true;
        else if (!venter || dag < venter) venter = dag;
    }
    if (nu) return { ...await anvend(req, { tilstand: true, visQr: valg.visQr }), venter: null };
    return { ...await laes(), venter };
}

async function andreSat(ids) {
    const r = await query("SELECT id FROM tournaments WHERE status = 'active' AND skaerm_tilstand = 'sat'");
    return (Array.isArray(r) ? r : []).some((x) => !ids.includes(x.id));
}

/** Ved oprettelse. Uden valg (ældre admin-side i en åben fane) røres intet. */
async function start(req, id, valg, idag) {
    if (!valg || typeof valg !== 'object' || valg.tilstand !== true) return null;
    try {
        // Uden QR-valg bliver QR-koden, som klubben har den
        const visQr = typeof valg.visQr === 'boolean' ? valg.visQr : (await laes()).qr;
        return await vaelg(req, [{ id }], { tilstand: true, visQr, nu: false }, idag);
    } catch (e) {
        // Turneringen er oprettet — den må ikke se mislykket ud på grund af en indstilling
        console.error('Turneringstilstand ved oprettelse fejlede:', e.message);
        return null;
    }
}

/**
 * Turneringen er afsluttet eller slettet. tilstandFoer = dens skaerm_tilstand.
 * Slår fra, når ingen anden aktiv turnering har den slået til. → true, hvis den blev slået fra
 */
async function slut(req, tilstandFoer) {
    if (tilstandFoer !== 'sat') return false;
    try {
        if (await andreSat([])) return false;
        const foer = await laes();
        await anvend(req, { tilstand: false });
        return foer.tilstand;
    } catch (e) {
        console.error('Turneringstilstand ved afslutning fejlede:', e.message);
        return false;
    }
}

/** Scheduleren: er dagen kommet for en turnering, der venter? */
async function tjekVentende(req, idag) {
    const r = await query("SELECT id, skaerm_tilstand, skaerm_qr FROM tournaments WHERE status = 'active' AND skaerm_tilstand = 'venter'");
    let slaaetTil = 0;
    for (const t of (Array.isArray(r) ? r : [])) {
        const dag = await foersteDag(t.id);
        if (dag && dag > idag) continue;
        await vaelg(req, [t], { tilstand: true, visQr: !!t.skaerm_qr, nu: true }, idag);
        slaaetTil++;
    }
    return slaaetTil;
}

module.exports = { laes, vaelg, start, slut, tjekVentende, foersteDag, QR_FOER };
