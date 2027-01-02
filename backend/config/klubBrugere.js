// Klubbens brugere (club_admins): side-rettigheder, log og regler, der deles af
// super-admin (routes/superAdmin.js) og klubbens egen side "Brugere"
// (routes/klubBrugere.js).
//
// Alle funktioner, der rører databasen, får en q(sql, params) → rækker, så de
// virker både med klubbens pulje (tenant), en transaktion og super-admins
// direkte forbindelse til en klubs database.

const crypto = require('crypto');
const { tolkRettigheder } = require('../middleware/klubAdminSession');
const { sletForBruger } = require('./boerneattester');
const { brugerSlettet } = require('./roller');

// Siderne i klubbens admin, der kan gives adgang til. Nøglerne matcher data-page
// i admin.html og PAGE_OPTIONS i super-admin-script.js / admin-script.js.
const SIDER = [
    { key: 'holdkamp', navn: 'Holdkamp' },
    { key: 'tournament', navn: 'Turnering' },
    { key: 'history', navn: 'Kamphistorik' },
    { key: 'settings', navn: 'Indstillinger' },
    { key: 'sponsors', navn: 'Sponsorer' },
    { key: 'devicetokens', navn: 'Tablets og TV' },
    { key: 'livestream', navn: 'Livestream' },
    { key: 'planner', navn: 'Badmintonplanner' },
    // Holdleder: holdopstilling under /hold/ (routes/hold.js)
    { key: 'holdleder', navn: 'Holdleder' },
    // Medlemmer: kun i klubber med klubstyring slået til (config/klubstyring.js)
    { key: 'medlemmer', navn: 'Medlemmer', klubstyring: 'medlemmer' },
    // Træningshold: opret hold og sæt medlemmer på. Fremmøde: trænerens side
    { key: 'traeningshold', navn: 'Træningshold', klubstyring: 'traening' },
    { key: 'fremmoede', navn: 'Fremmøde', klubstyring: 'traening' },
    // Betaling: kassererens side med kontingent
    { key: 'betaling', navn: 'Betaling', klubstyring: 'betaling' },
    { key: 'arrangementer', navn: 'Arrangementer', klubstyring: 'arrangementer' },
    // Dokumenter: siden alene viser intet; man skal også være med i et udvalg (config/dokumenter.js)
    { key: 'dokumenter', navn: 'Dokumenter', klubstyring: 'dokumenter' },
    // Brugere: opret, slet og ret andres adgang. Den, der har den, kan give
    // andre (også nye brugere) adgang til alle sider.
    { key: 'users', navn: 'Brugere' }
];
// Én linje om, hvad hver side giver adgang til: vises ved afkrydsningen og i "Hvem kan se hvad?" på siden Brugere
const SIDE_TEKST = {
    holdkamp: 'Opretter holdkampe og sætter dem på banerne.',
    tournament: 'Opretter og styrer klubbens turneringer.',
    history: 'Ser resultaterne af spillede kampe.',
    settings: 'Klubbens navn, logo, baner og mail. Kan hente en kopi af alle data.',
    sponsors: 'Lægger sponsorernes logoer på skærmene.',
    devicetokens: 'Sætter tablets og TV-skærme op i hallen.',
    livestream: 'Sender kampe direkte fra kameraet ved banen.',
    planner: 'Forbindelsen til badmintonplanner.dk.',
    holdleder: 'Sætter holdet til holdkampe og skriver til spillerne.',
    medlemmer: 'Ser og retter alle medlemmers navne, adresser, telefonnumre og fødselsdatoer.',
    traeningshold: 'Opretter hold, sætter spillere på, fordeler til næste sæson og sender tilbud om plads.',
    fremmoede: 'Krydser af, hvem der kom til træning. En træner ser kun sine egne hold.',
    betaling: 'Ser, hvem der har betalt og hvem der skylder, og sender rykkere.',
    arrangementer: 'Opretter arrangementer og ser tilmeldingerne.',
    dokumenter: 'Åbner Dokumenter. Man ser kun mapperne for de udvalg, man er med i.',
    users: 'Opretter og sletter brugere og kan give alle adgang til alt.',
};
const VALID_PAGE_KEYS = SIDER.map(s => s.key);
const BRUGER_SIDE = 'users';

// Normaliserer pagePermissions fra et kald til den gemte værdi.
// null/undefined eller "alle valgt" → null (= fuld adgang). Ellers JSON-array
// med kun gyldige, unikke nøgler. Returnerer { value } eller { error }.
//
// dele = klubbens slåede dele af klubstyring. Sider, der hører til en del, klubben
// ikke har, kan ikke vælges og tæller ikke med i "alle valgt" — ellers ville en
// bruger med alle klubbens sider miste fuld adgang (og dermed backup).
function normalizePagePermissions(input, dele = []) {
    if (input === null || input === undefined) return { value: null };
    if (!Array.isArray(input)) return { error: 'pagePermissions skal være en liste' };
    const mulige = siderFor(dele).map(s => s.key);
    const filtered = [...new Set(input)].filter(k => mulige.includes(k));
    if (filtered.length === mulige.length) return { value: null };
    return { value: JSON.stringify(filtered) };
}

// Siderne, klubben kan give adgang til: de faste plus dem fra slåede dele af klubstyring
function siderFor(dele = []) {
    return SIDER.filter(s => !s.klubstyring || dele.includes(s.klubstyring));
}

// Må brugeren åbne siden Brugere? (null = alle sider)
const harBrugerRet = (perms) => perms === null || (Array.isArray(perms) && perms.includes(BRUGER_SIDE));

// "Alle sider" / "Ingen sider" / "Holdkamp, Turnering" — til loggen
function rettighederTekst(perms) {
    if (perms === null || perms === undefined) return 'Alle sider';
    if (!perms.length) return 'Ingen sider';
    return perms.map(k => (SIDER.find(s => s.key === k) || {}).navn || k).join(', ');
}

// Brugernavn: trimmet, 2-100 tegn, ingen mellemrum (det tastes ved login)
function normaliserBrugernavn(raw) {
    const navn = typeof raw === 'string' ? raw.trim() : '';
    if (navn.length < 2 || navn.length > 100) return { error: 'Brugernavnet skal være 2-100 tegn' };
    if (/\s/.test(navn)) return { error: 'Brugernavnet må ikke indeholde mellemrum' };
    return { value: navn };
}

// Midlertidig adgangskode, som vises én gang: 3×4 tegn uden dem, der ligner
// hinanden (0/o, 1/l/i). ~60 bit — brugeren skal vælge sin egen ved første login.
const KODE_TEGN = 'abcdefghjkmnpqrstuvwxyz23456789';
function midlertidigKode() {
    const del = () => Array.from({ length: 4 }, () => KODE_TEGN[crypto.randomInt(KODE_TEGN.length)]).join('');
    return `${del()}-${del()}-${del()}`;
}

// En klub-admin kan logge ind med sin mail i stedet for brugernavnet, så en mail
// må kun stå på én bruger i klubben — og ikke være en anden brugers brugernavn.
const MAIL_OPTAGET = 'Mailadressen bruges allerede af en anden bruger i klubben';
async function mailOptaget(q, mail, undtagId) {
    if (!mail) return false;
    const rows = await q(
        'SELECT id FROM club_admins WHERE (email = ? OR username = ?) AND id <> ? LIMIT 1',
        [mail, mail, undtagId || 0]
    );
    return rows.length > 0;
}

// ... og omvendt: brugernavnet må ikke være en anden brugers mail
async function navnErAndensMail(q, username) {
    const rows = await q('SELECT id FROM club_admins WHERE email = ? LIMIT 1', [username]);
    return rows.length > 0;
}

// En bruger, der ikke har logget ind i 3 år, slettes af sig selv (besluttet af
// Jesper 2026-12-28: nogle er væk længe på efterskole eller uddannelse). Siden
// Brugere viser datoen de sidste 60 dage. Den, der senest var inde af dem, der kan
// styre brugere, slettes aldrig, så klubben altid kan komme ind.
const INAKTIV_AAR = 3;
const VARSEL_DAGE = 60;

const senestAktiv = (r) => new Date(r.last_login_at || r.created_at);

// → Map: bruger-id → ÅÅÅÅ-MM-DD, for alle der kan slettes
function sletteDatoer(rows) {
    const styrer = rows.filter(r => harBrugerRet(tolkRettigheder(r.page_permissions)))
        .sort((a, b) => senestAktiv(b) - senestAktiv(a) || a.id - b.id)[0];
    const datoer = new Map();
    for (const r of rows) {
        const d = senestAktiv(r);
        if (r === styrer || Number.isNaN(d.getTime())) continue;
        d.setUTCFullYear(d.getUTCFullYear() + INAKTIV_AAR);
        datoer.set(r.id, d.toISOString().slice(0, 10));
    }
    return datoer;
}

// Datoen, hvis den er så tæt på, at klubben skal se den
function varsel(dato, idag) {
    if (!dato) return null;
    return new Date(dato) - new Date(idag) <= VARSEL_DAGE * 86400000 ? dato : null;
}

// Telefon og mail (Holdleder) og koblede konti slettes sammen med brugeren
async function sletBruger(q, bruger) {
    await q('DELETE FROM club_admins WHERE id = ?', [bruger.id]);
    await q('DELETE FROM hold_kontakter WHERE brugernavn = ?', [bruger.username]);
    await sletForBruger(q, bruger.id);
    await brugerSlettet(q, bruger.id);
    // Koblingen til Google/Microsoft. Tabellen kommer med migration 084
    try {
        await q("DELETE FROM eksterne_logins WHERE slags = 'bruger' AND ejer_id = ?", [bruger.id]);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
}

// Natjobbet (config/medlemSletning.js), i en transaktion. → antal slettede
async function rydInaktive(q, idag) {
    await q(`DELETE FROM club_admin_log WHERE tidspunkt < NOW() - INTERVAL ${LOG_DAGE} DAY`);
    const alle = await laasBrugere(q);
    const datoer = sletteDatoer(alle);
    const vaek = alle.filter(r => datoer.has(r.id) && datoer.get(r.id) <= idag);
    for (const r of vaek) {
        await sletBruger(q, r);
        await log(q, { af: 'Systemet', rolle: 'klub', handling: 'slettet', bruger: r.username, detaljer: `Ikke logget ind i ${INAKTIV_AAR} år` });
    }
    return vaek.length;
}

// Klubbens brugere til listen (super-admin og siden Brugere)
async function hentBrugere(q) {
    const rows = await q(
        `SELECT id, username, email, page_permissions, egne_sider, must_change_password, created_at, last_login_at
           FROM club_admins ORDER BY created_at ASC, id ASC`
    );
    const datoer = sletteDatoer(rows);
    const idag = new Date().toISOString().slice(0, 10);
    return rows.map(r => ({
        ...r,
        slettes: varsel(datoer.get(r.id), idag),
        page_permissions: tolkRettigheder(r.page_permissions),
        egne_sider: tolkEgneSider(r.egne_sider),
        must_change_password: !!r.must_change_password
    }));
}

// Alle klubbens brugere, låst til transaktionen slutter. Altid hele tabellen i
// samme rækkefølge (id), så to admins, der samtidig fjerner hinandens adgang,
// venter på hinanden i stedet for at låse hinanden fast (deadlock) — og den
// sidste ser den førstes ændring og afvises, hvis klubben ellers stod uden nogen.
// Siderne, klubben selv har givet brugeren (migration 106): en opgave, der fjernes, tager dem ikke med
function tolkEgneSider(v) {
    try { const l = JSON.parse(v || '[]'); return Array.isArray(l) ? l.filter(x => typeof x === 'string') : []; } catch { return []; }
}
const gemEgneSider = (q, brugerId, sider) => q('UPDATE club_admins SET egne_sider = ? WHERE id = ?', [sider.length ? JSON.stringify([...new Set(sider)]) : null, brugerId]);

async function laasBrugere(q) {
    return q('SELECT id, username, email, page_permissions, egne_sider, created_at, last_login_at FROM club_admins ORDER BY id FOR UPDATE');
}

// Hvor mange ANDRE brugere end undtagId må åbne siden Brugere?
function andreMedBrugerRet(rows, undtagId) {
    return rows.filter(r => r.id !== undtagId && harBrugerRet(tolkRettigheder(r.page_permissions))).length;
}

// Loggen over ændringer af brugere. rolle: 'klub' (klubbens egen admin) eller
// 'super' (super-admin). Loggen gemmes i 2 år.
const LOG_DAGE = 730;
async function log(q, { af, rolle, handling, bruger, detaljer = null }) {
    try {
        await q(
            'INSERT INTO club_admin_log (udfoert_af, rolle, handling, bruger, detaljer) VALUES (?, ?, ?, ?, ?)',
            [String(af || '').slice(0, 100), rolle === 'super' ? 'super' : 'klub', handling,
                String(bruger || '').slice(0, 100), detaljer ? String(detaljer).slice(0, 500) : null]
        );
        await q(`DELETE FROM club_admin_log WHERE tidspunkt < NOW() - INTERVAL ${LOG_DAGE} DAY`);
    } catch (e) {
        // Loggen må aldrig stoppe selve ændringen
        console.error('Brugerloggen kunne ikke skrives:', e.message);
    }
}

async function hentLog(q, graense = 200) {
    const n = Math.max(1, Math.min(500, Number(graense) || 200));
    return q(
        `SELECT id, tidspunkt, udfoert_af, rolle, handling, bruger, detaljer
           FROM club_admin_log ORDER BY tidspunkt DESC, id DESC LIMIT ${n}`
    );
}

module.exports = { tolkEgneSider, gemEgneSider,
    SIDER, SIDE_TEKST, siderFor, VALID_PAGE_KEYS, BRUGER_SIDE, normalizePagePermissions, harBrugerRet, rettighederTekst,
    normaliserBrugernavn, midlertidigKode, MAIL_OPTAGET, mailOptaget, navnErAndensMail,
    sletteDatoer, varsel, sletBruger, rydInaktive, hentBrugere, laasBrugere, andreMedBrugerRet, log, hentLog
};
