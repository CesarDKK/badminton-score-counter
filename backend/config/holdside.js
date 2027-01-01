// Holdets side (klubstyring): beskrivelse, billeder fra træningen og trænerne.
// Ruterne: routes/holdside.js (klubben) og routes/klubHold.js (den åbne side, hold.html).
//
// Siden er åben for alle. Derfor:
//   - En træner vises kun med en profil, og den kan kun gemmes, når klubben har
//     skrevet, at træneren har sagt ja (et portræt kræver, at man har spurgt først).
//   - Billederne laves altid om af sharp: mål, retning og uden de skjulte oplysninger,
//     telefonen lægger i filen (bl.a. stedet, billedet er taget).
//   - Filerne har tilfældige navne og ligger i klubbens egen mappe, undermappen hold/.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { UPLOAD_DIR, rydUbrugteFiler } = require('./sponsorFiler');

const MAKS_BILLEDER = 12;
const MAKS_BESKRIVELSE = 3000;
const MAKS_TEKST = 600;
const FILNAVN = /^[a-f0-9]{32}\.jpg$/;

const mappe = (klub) => path.join(UPLOAD_DIR, klub, 'hold');
const url = (klub, fil) => (fil && FILNAVN.test(fil) ? `/uploads/${klub}/hold/${fil}` : null);
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });

// Fritekst fra klubben: samme linjeskift overalt, højst én tom linje i træk
const rensTekst = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

/** Billedet fra klubben → en jpg i klubbens mappe. slags: 'hold' eller 'traener' (kvadrat) */
async function gemBillede(buffer, klub, slags) {
    const fil = crypto.randomBytes(16).toString('hex') + '.jpg';
    fs.mkdirSync(mappe(klub), { recursive: true });
    const sti = path.join(mappe(klub), fil);
    try {
        const b = sharp(buffer).rotate().flatten({ background: '#ffffff' });
        const info = await (slags === 'traener'
            ? b.resize(600, 600, { fit: 'cover', position: 'attention' })
            : b.resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })).jpeg({ quality: 82, mozjpeg: true }).toFile(sti);
        return { fil, bredde: info.width, hoejde: info.height };
    } catch {
        fs.rmSync(sti, { force: true });
        throw fejl(400, 'Billedet kunne ikke læses. Prøv et andet');
    }
}

function sletFil(klub, fil) {
    if (!FILNAVN.test(fil || '')) return;
    try { fs.unlinkSync(path.join(mappe(klub), fil)); } catch { /* væk i forvejen */ }
}

/** Filer, ingen række peger på (holdet, medlemmet eller klubstyringen er slettet) */
async function rydFiler(q, klub) {
    if (!fs.existsSync(mappe(klub))) return 0;
    const r = await q('SELECT fil FROM traeningshold_billeder UNION SELECT fil FROM traener_profiler WHERE fil IS NOT NULL');
    return rydUbrugteFiler(path.join(klub, 'hold'), new Set(r.map(x => x.fil)), { minAlderMs: 60 * 60 * 1000 });
}

const billederFor = (q, holdId) => q('SELECT id, fil, bredde, hoejde FROM traeningshold_billeder WHERE hold_id = ? ORDER BY id', [holdId]);

/**
 * Trænerne på nuværende og kommende hold, dem med opgaven Træner og dem med en profil:
 * [{ noegle: 'm12' | 'b3', navn, hold: [{ id, navn }], profil: { navn, tekst, fil } | null }]
 * En bruger, der er koblet til et medlem, er medlemmet.
 */
async function traenere(q, idag) {
    const paaHold = await q(
        `SELECT b.medlem_id, IF(b.medlem_id IS NULL, t.bruger_id, NULL) AS bruger_id, h.id, h.navn FROM traeningshold_traenere t
           JOIN club_admins c ON c.id = t.bruger_id LEFT JOIN medlem_brugere b ON b.bruger_id = t.bruger_id
           JOIN traeningshold h ON h.id = t.hold_id AND h.kladde = FALSE AND h.saeson_slut >= ?
         UNION SELECT t.medlem_id, NULL, h.id, h.navn FROM traeningshold_medlemstraenere t JOIN traeningshold h ON h.id = t.hold_id AND h.kladde = FALSE AND h.saeson_slut >= ?`, [idag, idag]);
    const profiler = await q('SELECT medlem_id, bruger_id, navn, tekst, fil FROM traener_profiler');
    const roller = await q("SELECT medlem_id FROM medlem_roller WHERE rolle = 'traener'");
    const medlemmer = new Map((await q(`SELECT id, TRIM(CONCAT(fornavn, ' ', efternavn)) AS navn FROM medlemmer WHERE udmeldt IS NULL`)).map(m => [m.id, m.navn]));
    const brugere = new Map((await q('SELECT id, username FROM club_admins')).map(b => [b.id, b.username]));
    const ud = new Map();
    for (const r of [...paaHold, ...roller, ...profiler]) {
        const navn = r.medlem_id ? medlemmer.get(r.medlem_id) : brugere.get(r.bruger_id);
        if (navn === undefined) continue;   // meldt ud eller slettet
        const noegle = r.medlem_id ? `m${r.medlem_id}` : `b${r.bruger_id}`;
        if (!ud.has(noegle)) ud.set(noegle, { noegle, navn, hold: [], profil: null });
        const t = ud.get(noegle);
        if (r.id && !t.hold.some(h => h.id === r.id)) t.hold.push({ id: r.id, navn: r.navn });
        if (r.tekst !== undefined) t.profil = { navn: r.navn, tekst: r.tekst, fil: r.fil };
    }
    return [...ud.values()].sort((a, b) => a.navn.localeCompare(b.navn, 'da'));
}

// 'm12' → { felt: 'medlem_id', id: 12 }
function tolkNoegle(n) {
    const m = /^([mb])(\d{1,9})$/.exec(n || '');
    return m ? { felt: m[1] === 'm' ? 'medlem_id' : 'bruger_id', id: Number(m[2]) } : null;
}

// Brugeren er blevet koblet til medlemmet: profilen er nu medlemmets, hvis det ikke har en selv
async function profilTilMedlem(q, brugerId, medlemId) {
    await q('UPDATE IGNORE traener_profiler SET medlem_id = ?, bruger_id = NULL WHERE bruger_id = ?', [medlemId, brugerId]);
    await q('DELETE FROM traener_profiler WHERE bruger_id = ?', [brugerId]);
}

module.exports = { MAKS_BILLEDER, MAKS_BESKRIVELSE, MAKS_TEKST, url, fejl, rensTekst, gemBillede, sletFil, rydFiler, billederFor, traenere, tolkNoegle, profilTilMedlem };
