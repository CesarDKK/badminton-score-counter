// Dokumenter (klubstyring): fælles filer for bestyrelsen og klubbens udvalg.
// Ruterne: routes/dokumenter.js. Siden: frontend/dokumenter.html.
//
// Hvem må hvad:
//   - Kun udvalgets egne medlemmer kan se og åbne filerne. "Alle sider" giver ikke adgang,
//     og super-admin inde i klubben kan ikke åbne dem.
//   - Den, der har siderne Brugere og Medlemmer, vælger, hvem der er med, på medlemmets fane
//     "Adgang". Den person kan derfor også melde sig selv ind; det står i loggen på Brugere,
//     og de andre i udvalget kan se, hvem der er med.
//   - Adgangen slås op ved hvert kald: opgaven fjernet, udmeldt eller loginnet koblet fra
//     virker med det samme.
//
// Filerne ligger i klubbens mappe i undermappen .dokumenter. /uploads er åben for alle, men
// express.static udleverer aldrig noget under et navn, der begynder med punktum; de kan kun
// hentes gennem ruten herover. Testen i 99z-dokumenter.test.js holder øje med det.
const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR, rydUbrugteFiler } = require('./sponsorFiler');

const MAKS_FIL = 25 * 1024 * 1024;
const MAKS_KLUB = 500 * 1024 * 1024;
const MAKS_UDVALG = 30;
const PAPIRKURV_DAGE = 30;
const LAGER = /^[a-f0-9]{32}$/;
const UNDERMAPPE = '.dokumenter';

const mappe = (klub) => path.join(UPLOAD_DIR, klub, UNDERMAPPE);
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });

// Endelse → [det, filen viser sig som, og hvordan den begynder]. Filer med makroer (docm, xlsm)
// er bevidst ikke med. Filerne sendes altid som hentning, aldrig som en side.
const ZIP = 'zip', OLE = 'ole', TEKST = 'tekst';
const TYPER = {
    pdf: ['PDF', 'pdf'], doc: ['Word', OLE], docx: ['Word', ZIP], xls: ['Excel', OLE], xlsx: ['Excel', ZIP],
    ppt: ['PowerPoint', OLE], pptx: ['PowerPoint', ZIP], odt: ['Tekst', ZIP], ods: ['Regneark', ZIP], odp: ['Slides', ZIP],
    txt: ['Tekst', TEKST], csv: ['Regneark', TEKST],
    jpg: ['Billede', 'jpg'], jpeg: ['Billede', 'jpg'], png: ['Billede', 'png'], webp: ['Billede', 'webp'], heic: ['Billede', 'heic']
};
const typeNavn = (endelse) => (TYPER[endelse] || ['Fil'])[0];

const begynder = (b, hex) => b.subarray(0, hex.length / 2).toString('hex') === hex;
const SER_UD = {
    pdf: (b) => b.subarray(0, 1024).includes('%PDF-'),
    zip: (b) => begynder(b, '504b0304'),
    ole: (b) => begynder(b, 'd0cf11e0a1b11ae1'),
    jpg: (b) => begynder(b, 'ffd8ff'),
    png: (b) => begynder(b, '89504e47'),
    webp: (b) => begynder(b, '52494646') && b.subarray(8, 12).toString('latin1') === 'WEBP',
    heic: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
    tekst: (b) => !b.includes(0)
};
/** Passer filens begyndelse med endelsen? En omdøbt fil afvises */
const passer = (endelse, hoved) => hoved.length > 0 && !!TYPER[endelse] && SER_UD[TYPER[endelse][1]](hoved);

// Tegn, der ikke kan stå i et filnavn på alle computere, og usynlige tegn, bliver til mellemrum
const rens = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\\/:*?"<>|\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim();

/** "Budget 2027.XLSX" → { navn: 'Budget 2027', endelse: 'xlsx' } */
function delNavn(filnavn) {
    const m = /^(.*)\.([a-z0-9]{1,8})$/i.exec(rens(filnavn));
    const endelse = m ? m[2].toLowerCase() : '';
    if (!TYPER[endelse]) throw fejl(400, 'Filtypen kan ikke bruges. Brug Word, Excel, PowerPoint, PDF, tekst eller billeder');
    return { navn: m[1].trim().slice(0, 150).trim() || 'Uden navn', endelse };
}
function tolkNavn(v, maks, hvad) {
    const navn = rens(v);
    if (!navn) throw fejl(400, `Skriv ${hvad}`);
    if (navn.length > maks) throw fejl(400, `Navnet er for langt (højst ${maks} tegn)`);
    return navn;
}
const tolkMappe = (v) => (rens(v) ? tolkNavn(v, 60, 'mappens navn') : '');
function tolkLink(v) {
    let u;
    try { u = new URL(String(v || '').trim()); } catch { u = null; }
    if (!u || !['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw fejl(400, 'Linket skal begynde med https://');
    if (u.href.length > 1000) throw fejl(400, 'Linket er for langt');
    return u.href;
}

const MED = `FROM udvalg_medlemmer um JOIN medlemmer m ON m.id = um.medlem_id AND m.udmeldt IS NULL
    JOIN medlem_roller r ON r.medlem_id = m.id AND r.rolle = 'bestyrelse'`;

/** Udvalgene, brugeren er med i lige nu: [{ id, navn, medlem }] */
const mine = (q, brugerId) => q(`SELECT u.id, u.navn, m.id AS medlem ${MED} JOIN udvalg u ON u.id = um.udvalg_id
    JOIN medlem_brugere b ON b.medlem_id = m.id WHERE b.bruger_id = ? ORDER BY u.id`, [Number(brugerId) || 0]);

/** Alle, der er med: [{ udvalg_id, id, navn, bruger_id, mail }] */
const medlemmer = (q) => q(`SELECT um.udvalg_id, m.id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)) AS navn, b.bruger_id, c.email AS mail, c.page_permissions ${MED}
    LEFT JOIN medlem_brugere b ON b.medlem_id = m.id LEFT JOIN club_admins c ON c.id = b.bruger_id ORDER BY m.fornavn, m.efternavn, m.id`);

const NAVN = (felt) => `(SELECT TRIM(CONCAT(x.fornavn, ' ', x.efternavn)) FROM medlemmer x WHERE x.id = ${felt})`;
const TID = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%dT%H:%i:%sZ')`;

/** Filerne i et udvalg, nyeste ændring først. papirkurv: de slettede */
async function filer(q, udvalgId, { papirkurv = false } = {}) {
    const r = await q(`SELECT f.id, f.navn, f.mappe, f.link, u.endelse, ${TID('COALESCE(u.tid, f.oprettet)')} AS tid, ${NAVN('COALESCE(u.af_medlem, f.af_medlem)')} AS af,
            DATEDIFF(DATE_ADD(f.slettet, INTERVAL ${PAPIRKURV_DAGE} DAY), UTC_TIMESTAMP()) AS dage
        FROM udvalg_filer f LEFT JOIN udvalg_udgaver u ON u.id = (SELECT MAX(id) FROM udvalg_udgaver WHERE fil_id = f.id)
        WHERE f.udvalg_id = ? AND f.slettet IS ${papirkurv ? 'NOT NULL' : 'NULL'} ORDER BY COALESCE(u.tid, f.oprettet) DESC, f.id DESC`, [udvalgId]);
    return r.map(f => ({ id: f.id, navn: f.navn, mappe: f.mappe, link: f.link, type: f.link ? 'Link' : typeNavn(f.endelse), endelse: f.endelse, tid: f.tid, af: f.af || 'Tidligere medlem',
        ...(papirkurv ? { dage: Math.max(0, Number(f.dage)) } : {}) }));
}
const udgaver = async (q, filId) => (await q(`SELECT id, endelse, bytes, ${TID('tid')} AS tid, ${NAVN('udvalg_udgaver.af_medlem')} AS af FROM udvalg_udgaver WHERE fil_id = ? ORDER BY id DESC`, [filId]))
    .map(u => ({ ...u, af: u.af || 'Tidligere medlem' }));

const brugt = async (q) => Number((await q('SELECT COALESCE(SUM(bytes), 0) AS n FROM udvalg_udgaver'))[0].n);

function sletLager(klub, lagre) {
    for (const l of lagre) {
        if (!LAGER.test(l || '')) continue;
        try { fs.unlinkSync(path.join(mappe(klub), l)); } catch { /* væk i forvejen */ }
    }
}

/** Sletter filerne for altid. → navnene i lageret, som slettes, når transaktionen er gemt */
async function sletFiler(q, ider) {
    if (!ider.length) return [];
    const spm = ider.map(() => '?').join(',');
    const lagre = (await q(`SELECT lager FROM udvalg_udgaver WHERE fil_id IN (${spm})`, ider)).map(u => u.lager);
    await q(`DELETE FROM udvalg_udgaver WHERE fil_id IN (${spm})`, ider);
    await q(`DELETE FROM udvalg_filer WHERE id IN (${spm})`, ider);
    return lagre;
}

/** Nattens oprydning i databasen (config/medlemSletning.js). Filerne på disken: rydFiler. → antal */
async function ryd(q) {
    const antal = (await q(`DELETE FROM udvalg_filer WHERE slettet < UTC_TIMESTAMP() - INTERVAL ${PAPIRKURV_DAGE} DAY`)).affectedRows;
    await q('DELETE FROM udvalg_udgaver WHERE fil_id NOT IN (SELECT id FROM udvalg_filer)');
    await q('DELETE FROM udvalg_medlemmer WHERE medlem_id NOT IN (SELECT id FROM medlemmer) OR udvalg_id NOT IN (SELECT id FROM udvalg)');
    return antal;
}

/** Filer i lageret, ingen udgave peger på */
async function rydFiler(q, klub) {
    if (!fs.existsSync(mappe(klub))) return 0;
    const r = await q('SELECT lager FROM udvalg_udgaver');
    return rydUbrugteFiler(path.join(klub, UNDERMAPPE), new Set(r.map(x => x.lager)), { minAlderMs: 60 * 60 * 1000 });
}

module.exports = {
    MAKS_FIL, MAKS_KLUB, MAKS_UDVALG, LAGER, mappe, fejl, passer, delNavn, tolkNavn, tolkMappe, tolkLink, typeNavn,
    mine, medlemmer, filer, udgaver, brugt, sletLager, sletFiler, ryd, rydFiler
};
