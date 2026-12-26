/**
 * Kampens dommerseddel: hvert point med server og tid (migration 075).
 *
 * Tælleren sender de dueller, den selv har talt, og hvor mange der gik forud
 * ({ fra, p }, se pointLog i taeller-regler.js). Serveren sætter dem sammen med
 * det, den har i forvejen — så en enhed, der overtager tællingen, aldrig skal
 * have de tidligere point udleveret, og intet af det kommer med i banens
 * offentlige tilstand. Mangler der noget imellem, gemmes ingen seddel: hellere
 * ingen end en forkert.
 */
const { query } = require('./database');
const regler = require('../taeller/regler');

const MAKS_DUELLER = 400;   // 3 sæt til 30-29 er 177
const KILDER = { enkelt: 'history_id', holdkamp: 'holdkamp_id', turnering: 'turnering_id' };

const heltal = (v, min, maks) => Number.isInteger(v) && v >= min && v <= maks;
const rensDuel = (d) => (Array.isArray(d) && (d.length === 3 || d.length === 6)
    && heltal(d[0], 0, 1e11) && heltal(d[1], 0, 1) && heltal(d[2], 1, 2)
    && (d.length === 3 || (heltal(d[3], 0, 1) && heltal(d[4], 1, 2) && heltal(d[5], 1, 2)))) ? d : null;

function rensDueller(p) {
    if (!Array.isArray(p) || p.length > MAKS_DUELLER) return null;
    return p.every(rensDuel) ? p : null;
}

function laes(raw) {
    try { return rensDueller(JSON.parse(raw)); } catch { return null; }
}

/** Den gemte log (tekst) + tællerens → den nye log som tekst, eller null */
function fletLog(gemt, ny) {
    if (!ny || typeof ny !== 'object' || !heltal(ny.fra, 0, MAKS_DUELLER)) return null;
    const p = rensDueller(ny.p);
    if (!p) return null;
    const foer = ny.fra === 0 ? [] : laes(gemt);
    if (!foer || foer.length < ny.fra || ny.fra + p.length > MAKS_DUELLER) return null;
    return JSON.stringify([...foer.slice(0, ny.fra), ...p]);
}

// Det, dommeren har noteret (h i st.dommer, se taeller-regler.js)
const rensNote = (x) => Array.isArray(x) && x.length === 6
    && heltal(x[0], 0, 1e11) && ['G', 'R', 'V', 'F', 'S', 'T'].includes(x[1]) && heltal(x[2], 0, 1) && heltal(x[3], 1, 2)
    && heltal(x[4], 0, MAKS_DUELLER) && heltal(x[5], 0, 86400);
const rensNoter = (h) => (Array.isArray(h) && h.length <= regler.MAKS_NOTER && h.every(rensNote) ? h : null);

/** Kampens dommertilstand (migration 077) fra tabletten eller databasen, eller null */
function rensDommer(d) {
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return null; } }
    if (!d || typeof d !== 'object') return null;
    const h = rensNoter(d.h);
    if (!h || !heltal(d.bolde, 1, regler.MAKS_BOLDE)) return null;
    return { til: !!d.til, srv: typeof d.srv === 'boolean' ? d.srv : null, bolde: d.bolde, h, skade: !!d.skade };
}

/** Sedlen ud fra banens række (game_states), eller null */
function seddelFraBane(gs, { erDouble, gameMode }) {
    const p = gs && gs.point_log ? laes(gs.point_log) : null;
    if (!p || !p.length || gs.result_outcome === 'walkover') return null;
    let saet = [];
    try {
        saet = Array.isArray(gs.set_scores_history) ? gs.set_scores_history : JSON.parse(gs.set_scores_history || '[]');
    } catch { return null; }
    return regler.bygSeddel({
        player1: { name: gs.player1_name, name2: gs.player1_name2, score: gs.player1_score || 0 },
        player2: { name: gs.player2_name, name2: gs.player2_name2, score: gs.player2_score || 0 },
        isDoubles: !!erDouble, gameMode, sidesSwapped: !!gs.sides_swapped,
        setScoresHistory: saet, pointLog: { fra: 0, p }, dommer: rensDommer(gs.dommer_log)
    });
}

/** En seddel fra tabletten (kampen stod ikke på banen mere). Kun det kendte format */
function rensSeddel(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.navne) || s.navne.length !== 2 || !Array.isArray(s.saet) || !s.saet.length || s.saet.length > 3) return null;
    const navn = (n) => (typeof n === 'string' && n.trim() ? n.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) : null);
    const navne = s.navne.map((h) => (Array.isArray(h) ? [navn(h[0]) || '?', navn(h[1])] : null));
    if (navne.includes(null)) return null;
    const saet = s.saet.map((x) => {
        const p = x && rensDueller(x.p);
        if (!p || !p.length || p.some((d) => d.length !== 3)) return null;
        return heltal(x.s, 0, 1) && heltal(x.server, 1, 2) && heltal(x.modtager, 1, 2) ? { s: x.s, server: x.server, modtager: x.modtager, p } : null;
    });
    if (saet.includes(null) || saet.reduce((n, x) => n + x.p.length, 0) > MAKS_DUELLER) return null;
    const noter = rensNoter(s.noter);
    return { v: 1, double: !!s.double, type: s.type === '21' ? '21' : '15', navne, saet,
        ...(noter && heltal(s.bolde, 1, regler.MAKS_BOLDE) ? { bolde: s.bolde, noter } : {}) };
}

/** Gem sedlen ved kampens række. En fejl her må aldrig koste selve resultatet */
async function gemSeddel(kilde, kampId, seddel) {
    if (!seddel || !kampId) return false;
    const kol = KILDER[kilde];
    try {
        await query(`INSERT INTO dommersedler (${kol}, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)`,
            [kampId, JSON.stringify(seddel)]);
        return true;
    } catch (e) {
        console.error('Dommersedlen kunne ikke gemmes:', e.message);
        return false;
    }
}

async function sletSeddel(kilde, kampId) {
    try { await query(`DELETE FROM dommersedler WHERE ${KILDER[kilde]} = ?`, [kampId]); }
    catch (e) { console.error('Dommersedlen kunne ikke slettes:', e.message); }
}

module.exports = { KILDER, MAKS_DUELLER, fletLog, rensDommer, seddelFraBane, rensSeddel, gemSeddel, sletSeddel };
