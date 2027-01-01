// Dokumenter (klubstyring): fælles filer for bestyrelsen, klubbens udvalg og trænerne.
// Ruterne: routes/dokumenter.js. Siden: frontend/dokumenter.html.
//
// Hvem må hvad:
//   - Kun udvalgets egne medlemmer kan se og åbne filerne. "Alle sider" giver ikke adgang,
//     og super-admin inde i klubben kan ikke åbne dem.
//   - Den, der har siderne Brugere og Medlemmer, vælger, hvem der er med, på medlemmets fane
//     "Adgang". Den person kan derfor også melde sig selv ind; det står i loggen på Brugere,
//     og de andre i udvalget kan se, hvem der er med.
//   - Trænernes mappe (udvalg.slags = 'traener') er for alle med opgaven Træner. Der vælges ingen til.
//   - Adgangen slås op ved hvert kald: opgaven fjernet, udmeldt eller loginnet koblet fra
//     virker med det samme.
//
// Filerne ligger i klubbens mappe i undermappen .dokumenter. /uploads er åben for alle, men
// express.static udleverer aldrig noget under et navn, der begynder med punktum; de kan kun
// hentes gennem ruten herover. Testen i 99z-dokumenter.test.js holder øje med det.
const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR, rydUbrugteFiler } = require('./sponsorFiler');
const { KOPI_DAGE } = require('./officeVisning');
const video = require('./video');

const MAKS_FIL = 25 * 1024 * 1024;
const MAKS_KLUB = 500 * 1024 * 1024;
const MAKS_ZIP = 250 * 1024 * 1024;   // hentet på én gang: browseren samler den i hukommelsen
const MAKS_UDVALG = 30;
const MAKS_MAPPER = 500;   // pr. udvalg
const MAKS_DYBDE = 6;      // mapper inden i hinanden
const PAPIRKURV_DAGE = 30;
const LAGER = /^[a-f0-9]{32}$/;
const LAGERFIL = /^[a-f0-9]{32}(\.mp4)?$/;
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
    ...Object.fromEntries(video.ENDELSER.map(e => [e, ['Video', 'video']])),
    jpg: ['Billede', 'jpg'], jpeg: ['Billede', 'jpg'], png: ['Billede', 'png'], webp: ['Billede', 'webp'], heic: ['Billede', 'heic']
};
/** Kan browseren ikke selv vise filen, men office-visning lave den om til PDF? */
const somPdf = (endelse) => [ZIP, OLE].includes((TYPER[endelse] || [])[1]);
const erVideo = (endelse) => video.ENDELSER.includes(endelse);
/** Filens navn i lageret */
const iLager = (u) => (u.video ? `${u.lager}.mp4` : u.lager);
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
    video: (b) => begynder(b, '1a45dfa3') || ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(b.subarray(4, 8).toString('latin1')),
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
    if (!TYPER[endelse]) throw fejl(400, 'Filtypen kan ikke bruges. Brug Word, Excel, PowerPoint, PDF, tekst, billeder eller video');
    return { navn: m[1].trim().slice(0, 150).trim() || 'Uden navn', endelse };
}
function tolkNavn(v, maks, hvad) {
    const navn = rens(v);
    if (!navn) throw fejl(400, `Skriv ${hvad}`);
    if (navn.length > maks) throw fejl(400, `Navnet er for langt (højst ${maks} tegn)`);
    return navn;
}
const tolkMappe = (v) => tolkNavn(v, 60, 'mappens navn');
function tolkLink(v) {
    let u;
    try { u = new URL(String(v || '').trim()); } catch { u = null; }
    if (!u || !['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw fejl(400, 'Linket skal begynde med https://');
    if (u.href.length > 1000) throw fejl(400, 'Linket er for langt');
    return u.href;
}

const TRAENERE = 'traener';
const MED = `FROM (SELECT x.udvalg_id, x.medlem_id FROM udvalg_medlemmer x JOIN medlem_roller r ON r.medlem_id = x.medlem_id AND r.rolle = 'bestyrelse'
        UNION SELECT y.id, r.medlem_id FROM udvalg y JOIN medlem_roller r ON r.rolle = '${TRAENERE}' WHERE y.slags = '${TRAENERE}') um
    JOIN medlemmer m ON m.id = um.medlem_id AND m.udmeldt IS NULL`;

/** Trænernes mappe findes altid. Er navnet taget af et udvalg, får den et andet */
async function sikrTraenere(q) {
    if ((await q('SELECT id FROM udvalg WHERE slags = ?', [TRAENERE])).length) return;
    for (const navn of ['Træningsøvelser', 'Trænernes øvelser']) {
        if ((await q('INSERT IGNORE INTO udvalg (navn, slags) VALUES (?, ?)', [navn, TRAENERE])).affectedRows) return;
    }
}

/** Udvalgene, brugeren er med i lige nu: [{ id, navn, slags, medlem }] */
const mine = (q, brugerId) => q(`SELECT u.id, u.navn, u.slags, m.id AS medlem ${MED} JOIN udvalg u ON u.id = um.udvalg_id
    JOIN medlem_brugere b ON b.medlem_id = m.id WHERE b.bruger_id = ? ORDER BY u.id`, [Number(brugerId) || 0]);

/** Alle, der er med: [{ udvalg_id, id, navn, bruger_id, mail }] */
const medlemmer = (q) => q(`SELECT um.udvalg_id, m.id, TRIM(CONCAT(m.fornavn, ' ', m.efternavn)) AS navn, b.bruger_id, c.email AS mail, c.page_permissions ${MED}
    LEFT JOIN medlem_brugere b ON b.medlem_id = m.id LEFT JOIN club_admins c ON c.id = b.bruger_id ORDER BY m.fornavn, m.efternavn, m.id`);

const NAVN = (felt) => `(SELECT TRIM(CONCAT(x.fornavn, ' ', x.efternavn)) FROM medlemmer x WHERE x.id = ${felt})`;
const TID = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%dT%H:%i:%sZ')`;

// ── Mapperne: et træ pr. udvalg, 0 er øverst ──

const DAGE = (felt) => `DATEDIFF(DATE_ADD(${felt}, INTERVAL ${PAPIRKURV_DAGE} DAY), UTC_TIMESTAMP())`;
const mapper = (q, udvalgId) => q(`SELECT id, ligger_i AS \`over\`, navn, slettet, ${DAGE('slettet')} AS dage FROM udvalg_mapper WHERE udvalg_id = ? ORDER BY id`, [udvalgId]);

/** Vejen gennem mapperne. En ring (som ikke bør findes) stopper alle opslag */
function trae(alle) {
    const paaId = new Map(alle.map(m => [m.id, m]));
    const vej = (id) => {
        const ud = [];
        for (let m = paaId.get(id); m && !ud.includes(m); m = paaId.get(m.over)) ud.unshift(m);
        return ud;
    };
    /** Findes mappen, og er hverken den eller en mappe over den slettet? */
    const findes = (id) => id === 0 || (paaId.has(id) && vej(id).every(m => !m.slettet) && vej(id)[0].over === 0);
    /** Mappen selv og alt under den */
    const gren = (id) => alle.filter(m => vej(m.id).some(x => x.id === id)).map(m => m.id);
    return { paaId, vej, findes, gren, dybde: (id) => vej(id).length };
}

/** Udvalgets indhold: { mapper, filer, papirkurv }. Filerne har den nyeste ændring først */
async function indhold(q, udvalgId) {
    const alle = await mapper(q, udvalgId);
    const t = trae(alle);
    const r = (await q(`SELECT f.id, f.navn, f.mappe, f.link, f.slettet, u.endelse, u.video, ${TID('COALESCE(u.tid, f.oprettet)')} AS tid, ${NAVN('COALESCE(u.af_medlem, f.af_medlem)')} AS af, ${DAGE('f.slettet')} AS dage
        FROM udvalg_filer f LEFT JOIN udvalg_udgaver u ON u.id = (SELECT MAX(id) FROM udvalg_udgaver WHERE fil_id = f.id)
        WHERE f.udvalg_id = ? ORDER BY COALESCE(u.tid, f.oprettet) DESC, f.id DESC`, [udvalgId]));
    const dage = (x) => Math.max(0, Number(x.dage));
    return {
        mapper: alle.filter(m => t.findes(m.id)).map(({ id, over, navn }) => ({ id, over, navn })),
        filer: r.filter(f => !f.slettet && t.findes(f.mappe)).map(f => ({ id: f.id, navn: f.navn, mappe: f.mappe, link: f.link, type: f.link ? 'Link' : typeNavn(f.endelse), endelse: f.endelse, video: f.video, tid: f.tid, af: f.af || 'Tidligere medlem' })),
        papirkurv: [
            ...alle.filter(m => m.slettet).map(m => {
                const g = t.gren(m.id);
                return { slags: 'mappe', id: m.id, navn: m.navn, filer: r.filter(f => !f.slettet && g.includes(f.mappe)).length, dage: dage(m) };
            }),
            ...r.filter(f => f.slettet).map(f => ({ slags: 'fil', id: f.id, navn: f.navn, dage: dage(f) }))
        ].sort((a, b) => b.dage - a.dage)
    };
}

/** Antal filer uden for papirkurven: Map(udvalg → antal) */
async function antalFiler(q) {
    const t = trae(await q('SELECT id, ligger_i AS `over`, slettet FROM udvalg_mapper'));
    const antal = new Map();
    for (const f of await q('SELECT udvalg_id, mappe FROM udvalg_filer WHERE slettet IS NULL')) if (t.findes(f.mappe)) antal.set(f.udvalg_id, (antal.get(f.udvalg_id) || 0) + 1);
    return antal;
}

const tolkMappeId = (v) => {
    const id = Number(v || 0);
    if (!Number.isSafeInteger(id) || id < 0) throw fejl(400, 'Vælg en mappe');
    return id;
};
/** Mappen, noget skal ligge i, skal findes i udvalget → id */
async function kraevMappe(q, udvalgId, v) {
    const id = tolkMappeId(v);
    if (id && !trae(await mapper(q, udvalgId)).findes(id)) throw fejl(409, 'Mappen findes ikke længere');
    return id;
}
const ens = (a, b) => a.localeCompare(b, 'da', { sensitivity: 'accent' }) === 0;

// De næste skal kaldes i en transaktion. Udvalget låses, så to ikke laver om på mapperne samtidig
const laas = (q, udvalgId) => q('SELECT id FROM udvalg WHERE id = ? FOR UPDATE', [udvalgId]);

async function opretMappe(q, udvalgId, { navn, over }) {
    await laas(q, udvalgId);
    const alle = await mapper(q, udvalgId), t = trae(alle);
    if (alle.length >= MAKS_MAPPER) throw fejl(400, `Der kan højst være ${MAKS_MAPPER} mapper. Tøm papirkurven, eller slet nogle`);
    if (!t.findes(over)) throw fejl(409, 'Mappen findes ikke længere');
    if (t.dybde(over) >= MAKS_DYBDE) throw fejl(400, `Der kan højst være ${MAKS_DYBDE} mapper inden i hinanden`);
    if (alle.some(m => m.over === over && !m.slettet && ens(m.navn, navn))) throw fejl(409, `Der er allerede en mappe her, der hedder ${navn}`);
    return (await q('INSERT INTO udvalg_mapper (udvalg_id, ligger_i, navn) VALUES (?, ?, ?)', [udvalgId, over, navn])).insertId;
}

/** Omdøb og flyt */
async function gemMappe(q, udvalgId, id, { navn, over }) {
    await laas(q, udvalgId);
    const alle = await mapper(q, udvalgId), t = trae(alle);
    if (!t.findes(id) || !t.findes(over)) throw fejl(409, 'Mappen findes ikke længere');
    const gren = t.gren(id);
    if (gren.includes(over)) throw fejl(400, 'En mappe kan ikke ligge inde i sig selv');
    const hoejde = Math.max(...gren.map(t.dybde)) - t.dybde(id) + 1;
    if (t.dybde(over) + hoejde > MAKS_DYBDE) throw fejl(400, `Der kan højst være ${MAKS_DYBDE} mapper inden i hinanden`);
    if (alle.some(m => m.id !== id && m.over === over && !m.slettet && ens(m.navn, navn))) throw fejl(409, `Der er allerede en mappe der, der hedder ${navn}`);
    await q('UPDATE udvalg_mapper SET navn = ?, ligger_i = ? WHERE id = ?', [navn, over, id]);
}

/** Tilbage, hvor den lå; er mappen over væk, så øverst. Er navnet taget, får den et tal på */
async function hentMappeTilbage(q, udvalgId, id) {
    await laas(q, udvalgId);
    const alle = await mapper(q, udvalgId), t = trae(alle), m = t.paaId.get(id);
    if (!m) throw fejl(404, 'Mappen findes ikke længere');
    if (!m.slettet) return;
    const over = t.findes(m.over) ? m.over : 0;
    const taget = (n) => alle.some(x => x.id !== id && x.over === over && !x.slettet && ens(x.navn, n));
    let navn = m.navn;
    for (let i = 2; taget(navn); i++) navn = `${m.navn.slice(0, 55)} ${i}`;
    await q('UPDATE udvalg_mapper SET slettet = NULL, ligger_i = ?, navn = ? WHERE id = ?', [over, navn, id]);
}

/** Sletter mapperne og alt i dem for altid. → { filer, lagre } */
async function sletMapper(q, alle, ider) {
    const t = trae(alle);
    const gren = [...new Set(ider.flatMap(t.gren))];
    if (!gren.length) return { filer: 0, lagre: [] };
    const spm = gren.map(() => '?').join(',');
    const filer = (await q(`SELECT id FROM udvalg_filer WHERE mappe IN (${spm})`, gren)).map(f => f.id);
    const lagre = await sletFiler(q, filer);
    await q(`DELETE FROM udvalg_mapper WHERE id IN (${spm})`, gren);
    return { filer: filer.length, lagre };
}

// ── Flere på én gang: { filer: [id], mapper: [id] } ──

/** Det valgte, når det hele findes og ikke er slettet. Ligger noget inde i en mappe, der også er valgt, følger det mappen */
async function valgte(q, udvalgId, b) {
    const ider = (v) => {
        if (v === undefined) return [];
        if (!Array.isArray(v) || v.length > 1000 || !v.every(x => Number.isSafeInteger(x) && x > 0)) throw fejl(400, 'Vælg nogle filer eller mapper');
        return [...new Set(v)];
    };
    const f = ider(b && b.filer), m = ider(b && b.mapper);
    if (!f.length && !m.length) throw fejl(400, 'Vælg nogle filer eller mapper');
    const alle = await mapper(q, udvalgId), t = trae(alle);
    const filer = f.length ? await q(`SELECT id, navn, mappe FROM udvalg_filer WHERE udvalg_id = ? AND slettet IS NULL AND id IN (${f.map(() => '?').join(',')})`, [udvalgId, ...f]) : [];
    if (filer.length !== f.length || !filer.every(x => t.findes(x.mappe)) || !m.every(t.findes)) throw fejl(409, 'Noget af det valgte er flyttet eller slettet imens. Prøv igen');
    const inde = (id) => t.vej(id).some(x => m.includes(x.id));
    return { t, filer: filer.filter(x => !inde(x.mappe)), mapper: m.filter(id => !inde(t.paaId.get(id).over)).map(id => t.paaId.get(id)) };
}

const iListe = (ider) => ider.map(() => '?').join(',');
async function sletValgte(q, udvalgId, b) {
    await laas(q, udvalgId);
    const v = await valgte(q, udvalgId, b);
    for (const [tabel, r] of [['udvalg_filer', v.filer], ['udvalg_mapper', v.mapper]]) {
        if (r.length) await q(`UPDATE ${tabel} SET slettet = UTC_TIMESTAMP() WHERE id IN (${iListe(r)})`, r.map(x => x.id));
    }
    return { filer: v.filer.map(x => x.id), mapper: v.mapper.map(x => x.id) };
}
async function flytValgte(q, udvalgId, b) {
    await laas(q, udvalgId);
    const v = await valgte(q, udvalgId, b);
    const til = await kraevMappe(q, udvalgId, b.til);
    if (v.filer.length) await q(`UPDATE udvalg_filer SET mappe = ? WHERE id IN (${iListe(v.filer)})`, [til, ...v.filer.map(x => x.id)]);
    for (const m of v.mapper) await gemMappe(q, udvalgId, m.id, { navn: m.navn, over: til });
}

/** Det valgte til en zip-fil: [{ sti, lager, bytes, tid } | { sti, data, tid }]. Mapperne følger med, links bliver til .url */
async function tilZip(q, udvalgId, b) {
    const v = await valgte(q, udvalgId, b);
    const rod = new Map();   // mappe → dens sti i zip-filen
    const brugte = new Set();
    // Hverken ".." eller noget, der slutter på punktum, må blive en sti på den computer, der pakker ud
    const rent = (navn) => navn.replace(/[. ]+$/, '') || '_';
    const ledig = (foran, navn, bagved) => {
        for (let i = 1; ; i++) {
            const s = `${foran}${rent(navn)}${i > 1 ? ` (${i})` : ''}${bagved}`;
            if (!brugte.has(s.toLowerCase())) { brugte.add(s.toLowerCase()); return s; }
        }
    };
    for (const top of v.mapper) {
        for (const id of v.t.gren(top.id).filter(v.t.findes).sort((x, y) => v.t.dybde(x) - v.t.dybde(y))) {
            const m = v.t.paaId.get(id);
            rod.set(id, `${ledig(id === top.id ? '' : `${rod.get(m.over)}/`, m.navn, '')}`);
        }
    }
    const hvor = [v.filer.length && [`f.id IN (${iListe(v.filer)})`, v.filer.map(x => x.id)], rod.size && [`f.mappe IN (${iListe([...rod])})`, [...rod.keys()]]].filter(Boolean);
    const r = await q(`SELECT f.id, f.navn, f.mappe, f.link, u.lager, u.video, u.endelse, u.bytes, ${TID('COALESCE(u.tid, f.oprettet)')} AS tid
        FROM udvalg_filer f LEFT JOIN udvalg_udgaver u ON u.id = (SELECT MAX(id) FROM udvalg_udgaver WHERE fil_id = f.id)
        WHERE f.udvalg_id = ? AND f.slettet IS NULL AND (${hvor.map(h => h[0]).join(' OR ')}) ORDER BY f.id`, [udvalgId, ...hvor.flatMap(h => h[1])]);
    const sum = r.reduce((n, f) => n + Number(f.bytes || 0), 0);
    const ikkeKlar = r.find(f => f.video && f.video !== 'klar');
    if (ikkeKlar) throw fejl(409, `${ikkeKlar.navn} kan ikke hentes ${ikkeKlar.video === 'venter' ? 'endnu. Videoen gøres klar' : 'og skal fravælges'}`);
    if (sum > MAKS_ZIP) throw fejl(400, `Det valgte fylder ${Math.ceil(sum / 1048576)} MB. Hent højst ${MAKS_ZIP / 1048576} MB ad gangen`);
    if (!r.length) throw fejl(400, 'Der er ingen filer i det valgte');
    return r.map(f => {
        const foran = rod.has(f.mappe) ? `${rod.get(f.mappe)}/` : '';
        return f.link ? { sti: ledig(foran, f.navn, '.url'), data: Buffer.from(`[InternetShortcut]\r\nURL=${f.link}\r\n`), tid: f.tid }
            : { sti: ledig(foran, f.navn, `.${f.endelse}`), lager: iLager(f), bytes: Number(f.bytes), tid: f.tid };
    });
}

const udgaver = async (q, filId) => (await q(`SELECT id, endelse, video, bytes, ${TID('tid')} AS tid, ${NAVN('udvalg_udgaver.af_medlem')} AS af FROM udvalg_udgaver WHERE fil_id = ? ORDER BY id DESC`, [filId]))
    .map(u => ({ ...u, af: u.af || 'Tidligere medlem' }));

/** Klubbens plads, brugt af filer eller af videoer: de har hver sin grænse */
const brugt = async (q, videoer = false) => Number((await q(`SELECT COALESCE(SUM(bytes), 0) AS n FROM udvalg_udgaver WHERE video IS ${videoer ? 'NOT ' : ''}NULL`))[0].n);

function sletLager(klub, lagre) {
    for (const l of lagre) {
        if (!LAGER.test(l || '')) continue;
        // .pdf: kopien til visning (config/officeVisning.js)
        video.fjern(l);   // venter den stadig på at blive gjort klar
        for (const navn of [l, `${l}.pdf`, `${l}.mp4`]) try { fs.unlinkSync(path.join(mappe(klub), navn)); } catch { /* væk i forvejen */ }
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
    const gamle = (await q(`SELECT id FROM udvalg_mapper WHERE slettet < UTC_TIMESTAMP() - INTERVAL ${PAPIRKURV_DAGE} DAY`)).map(m => m.id);
    const iMapper = gamle.length ? (await sletMapper(q, await q('SELECT id, ligger_i AS `over`, slettet FROM udvalg_mapper'), gamle)).filer : 0;
    const antal = iMapper + (await q(`DELETE FROM udvalg_filer WHERE slettet < UTC_TIMESTAMP() - INTERVAL ${PAPIRKURV_DAGE} DAY`)).affectedRows;
    await q('DELETE FROM udvalg_udgaver WHERE fil_id NOT IN (SELECT id FROM udvalg_filer)');
    await q('DELETE FROM udvalg_medlemmer WHERE medlem_id NOT IN (SELECT id FROM medlemmer) OR udvalg_id NOT IN (SELECT id FROM udvalg)');
    return antal;
}

/** Filer i lageret, ingen udgave peger på, og kopier til visning, der ikke er set længe */
async function rydFiler(q, klub) {
    if (!fs.existsSync(mappe(klub))) return 0;
    const r = await q('SELECT lager FROM udvalg_udgaver');
    const graense = Date.now() - KOPI_DAGE * 86400000;
    const setFor = (navn) => { try { return fs.statSync(path.join(mappe(klub), navn)).mtimeMs; } catch { return 0; } };
    const videoer = r.map(x => `${x.lager}.mp4`);
    const kopier = r.map(x => `${x.lager}.pdf`).filter(n => setFor(n) > graense);
    return rydUbrugteFiler(path.join(klub, UNDERMAPPE), new Set([...r.map(x => x.lager), ...videoer, ...kopier]), { minAlderMs: 60 * 60 * 1000 });
}

module.exports = {
    MAKS_FIL, MAKS_KLUB, MAKS_UDVALG, LAGER, LAGERFIL, TRAENERE, erVideo, iLager, sikrTraenere, mappe, fejl, passer, delNavn, tolkNavn, tolkMappe, tolkLink, typeNavn, somPdf,
    mine, medlemmer, mapper, trae, indhold, antalFiler, tolkMappeId, kraevMappe, opretMappe, gemMappe, hentMappeTilbage, sletMapper, sletValgte, flytValgte, tilZip, udgaver, brugt, sletLager, sletFiler, ryd, rydFiler
};
