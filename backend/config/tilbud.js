// Tilmelding efter aftale og tilbud om plads (klubstyring): regler og det, der
// deles mellem klubbens side (routes/tilbud.js), svarsiden uden login
// (routes/plads.js) og Min side (routes/minside.js).
//
// Et tilbud er en plads, der holdes til én spiller, indtil familien har svaret
// eller fristen er gået. Det er IKKE en plads på holdet: pladsen og kontingentet
// opstår først ved et ja (Jesper 2027-01-01: klubben kan ikke pålægge en udgift,
// uden at familien har gjort noget aktivt). Et åbent tilbud tæller som optaget,
// så pladsen ikke bliver taget af en anden imens.
const crypto = require('crypto');
const { tolkDato, saesonStart, aldersgruppe, normaliserMedlem } = require('./medlemmer');
const traening = require('./traening');
const betaling = require('./betaling');

const FORMER = ['aaben', 'aftale', 'lukket'];
const FORM_TEKST = { aaben: 'Åben', aftale: 'Efter aftale', lukket: 'Lukket' };
const U = [9, 11, 13, 15, 17, 19];
const FRIST_DAGE = 7;            // forslaget til frist på et nyt tilbud
const PAAMIND_DAGE = 2;          // påmindelse så mange dage før fristen
const MAKS_FRIST_DAGE = 120;
const FORESPOERGSEL_MAANEDER = 6;   // slettes så længe efter, den er afsluttet
const UBEKRAEFTET_DAGE = 7;
const TILBUD_AAR = 1;            // tilbud slettes et år efter fristen (et ja: efter sæsonen)
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const tekst = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);
const fejl = (status, besked) => Object.assign(new Error(besked), { status });
const navn = (m) => `${m.fornavn} ${m.efternavn || ''}`.trim();

// 'aaben' | 'aftale' | 'lukket'. Et ældre kald sender kun fluebenet tilmelding.
function normaliserForm(b) {
    if (FORMER.includes(b && b.tilmelding_form)) return b.tilmelding_form;
    return b && b.tilmelding === true ? 'aaben' : 'lukket';
}

// Holdets aldersgruppe fra et kald → { value: { fra, til } } eller { error }
function normaliserAlder(b) {
    const tal = (v) => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(/^u/i, '')));
    let fra = tal(b && b.alder_fra), til = tal(b && b.alder_til);
    if ((fra !== null && !U.includes(fra)) || (til !== null && !U.includes(til))) return { error: 'Aldersgruppen skal være U9, U11, U13, U15, U17 eller U19' };
    if (fra !== null && til === null) til = fra;
    if (til !== null && fra === null) fra = til;
    if (fra !== null && til < fra) return { error: 'Aldersgruppen slutter, før den begynder' };
    return { value: { fra, til } };
}

// "U11", "U13 til U17" eller ''
const alderTekst = (h) => (h.alder_fra == null ? '' : h.alder_fra === h.alder_til ? `U${h.alder_fra}` : `U${h.alder_fra} til U${h.alder_til}`);

// Spillerens aldersgruppe i holdets sæson — ikke i dag: i maj er en spiller, der
// bliver U13 til august, stadig U11 i den sæson, der kører.
const gruppeISaeson = (foedselsdato, hold) => aldersgruppe(foedselsdato, hold.saeson_start);

// Passer spilleren i alder til holdet? true, false eller null (kan ikke afgøres:
// holdet har ingen aldersgruppe, eller fødselsdatoen mangler).
// Grunden, når det er false: 'gammel' eller 'ung'. Klubben må gerne placere en
// spiller uden for aldersgruppen; reglen bruges kun til forslag og advarsler.
function alderPasser(hold, foedselsdato) {
    if (hold.alder_fra == null || !foedselsdato) return { passer: null };
    const g = gruppeISaeson(foedselsdato, hold);
    const n = g === 'Senior' ? 99 : Number(g.slice(1));
    if (n > hold.alder_til) return { passer: false, grund: 'gammel', gruppe: g };
    if (n < hold.alder_fra) return { passer: false, grund: 'ung', gruppe: g };
    return { passer: true, gruppe: g };
}

// Er spilleren under 18 på dagen? Så kan kun en voksen sige ja
function under18(foedselsdato, idag) {
    if (!foedselsdato) return false;
    const [a, m, d] = idag.split('-').map(Number);
    return foedselsdato > `${a - 18}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const plusDage = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Fristen på et tilbud: en dato fra i dag og højst 120 dage frem. Tom = om 7 dage
function normaliserFrist(v, idag) {
    if (v === null || v === undefined || v === '') return { value: plusDage(idag, FRIST_DAGE) };
    const d = tolkDato(v);
    if (!d) return { error: 'Fristen kan ikke læses' };
    if (d < idag) return { error: 'Fristen er allerede gået' };
    if (d > plusDage(idag, MAKS_FRIST_DAGE)) return { error: `Fristen kan højst ligge ${MAKS_FRIST_DAGE} dage frem` };
    return { value: d };
}

// "Spørg om plads" fra et kald → { value } eller { error }
function normaliserForespoergsel(b, idag) {
    const ind = b || {};
    if (!ind.foedselsdato) return { error: 'Fødselsdatoen mangler' };
    const m = normaliserMedlem({ fornavn: ind.fornavn, efternavn: ind.efternavn, foedselsdato: ind.foedselsdato }, idag);
    if (m.error) return { error: m.error };
    if (!m.value.efternavn) return { error: 'Efternavn mangler' };
    const mail = tekst(ind.mail, 150).toLowerCase();
    if (!MAIL.test(mail)) return { error: 'Skriv en gyldig mailadresse' };
    const telefon = tekst(ind.telefon, 25);
    if (telefon && !/^[+\d][\d ]{5,}$/.test(telefon)) return { error: 'Telefonnummeret kan ikke læses' };
    const kontaktNavn = tekst(ind.kontakt_navn, 120);
    if (under18(m.value.foedselsdato, idag) && kontaktNavn.length < 2) return { error: 'Skriv dit eget navn, når du spørger for et barn' };
    const besked = String(ind.besked == null ? '' : ind.besked).replace(/\r\n/g, '\n').trim();
    if (besked.length > 500) return { error: 'Beskeden er for lang (højst 500 tegn)' };
    return { value: { fornavn: m.value.fornavn, efternavn: m.value.efternavn, foedselsdato: m.value.foedselsdato, type: m.value.type,
        kontakt_navn: kontaktNavn, mail, telefon, spillet_foer: ind.spillet_foer === true, besked } };
}

// Koden i mailens link. Kun et aftryk gemmes, bundet til klubben.
const nyKode = () => crypto.randomBytes(24).toString('base64url');
const kodeAftryk = (klub, kode) => crypto.createHmac('sha256', String(process.env.JWT_SECRET || '')).update(`plads:${klub}:${String(kode || '')}`).digest('hex');
function sammeAftryk(a, b) {
    const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// "12.aBcD…" → { id, kode } | null
function laesNoegle(v) {
    const m = /^(\d{1,9})\.([A-Za-z0-9_-]{20,64})$/.exec(String(v || ''));
    return m ? { id: Number(m[1]), kode: m[2] } : null;
}

// ── Pladser ──
// Åbne tilbud, der ikke er udløbet, tæller som optaget sammen med pladserne.
const AABNE_TILBUD = "SELECT hold_id, COUNT(*) AS n FROM hold_tilbud WHERE status = 'aabent' AND frist >= ? GROUP BY hold_id";

/** Hvor mange pladser er optaget på holdet: rigtige pladser og holdte pladser */
async function optaget(qOne, holdId, idag) {
    const { n } = await qOne("SELECT COUNT(*) AS n FROM traeningshold_medlemmer WHERE hold_id = ? AND status = 'plads'", [holdId]);
    const { t } = await qOne("SELECT COUNT(*) AS t FROM hold_tilbud WHERE hold_id = ? AND status = 'aabent' AND frist >= ?", [holdId, idag]);
    return Number(n) + Number(t);
}

/** Holdte pladser pr. hold → Map(hold_id → antal) */
async function holdtePladser(q, idag) {
    return new Map((await q(AABNE_TILBUD, [idag])).map(r => [r.hold_id, Number(r.n)]));
}

// ── Svar ──
const SVAR = ['ja', 'nej', 'andet', 'stop'];
// Hvad kan et tilbud svares med? En forespørgsel (ikke medlem endnu) kan ikke "stoppe i klubben"
const muligeSvar = (t) => (t.medlem_id ? ['ja', 'andet', 'stop'] : ['ja', 'andet', 'nej']);
// Kan svaret stadig gives eller ændres? Et ja ændres ved at melde fra holdet.
const kanSvares = (t, idag) => ['aabent', 'andet', 'stop', 'nej'].includes(t.status) && t.frist >= idag;

// Er det et barn, der er logget ind? Loginnet hører til et af familiens medlemmer
// under 18 (config/billeder.js erSelv: navnet, ikke mailen alene, for en forælders
// mail står ofte på barnet). Et barn kan ikke sige ja til en udgift: hverken til et
// tilbud, et hold med en pris eller et arrangement, der koster.
const erBarn = (login, medlemmer, idag) => (medlemmer || []).some(m => under18(m.foedselsdato, idag) && require('./billeder').erSelv(login, m));

const D = (felt) => `DATE_FORMAT(${felt}, '%Y-%m-%d')`;
const TILBUD = `t.id, t.hold_id, t.medlem_id, t.forespoergsel_id, t.status, ${D('t.frist')} AS frist, t.pris, t.hold_navn, t.tid_tekst, t.besked, t.kode_aftryk, t.af,
    t.svaret_af, t.svar_maade, t.behandlet, DATE_FORMAT(t.svaret, '%Y-%m-%d') AS svaret, DATE_FORMAT(t.oprettet, '%Y-%m-%d') AS oprettet`;

/**
 * Familien (eller klubben på familiens vegne) svarer på et tilbud. Kører i en
 * transaktion (q, qOne). Ved et ja får spilleren pladsen; er tilbuddet givet til en
 * forespørgsel, oprettes medlemmet og familien først her.
 *   af: hvem der svarede (mail eller klubbens bruger), maade: 'minside' | 'link' | 'klub'
 *   synk: kaldes efter et ja, så kontingentet opstår (routes/betaling.js synkHvisBetaling)
 * → { status, medlem_id }
 */
async function svar(q, qOne, { id, svar: s, besked = '', af, maade, idag, synk }) {
    if (!SVAR.includes(s)) throw fejl(400, 'Svaret kan ikke læses');
    const t = await qOne(`SELECT ${TILBUD} FROM hold_tilbud t WHERE t.id = ? FOR UPDATE`, [id]);
    if (!t) throw fejl(404, 'Tilbuddet findes ikke længere');
    if (t.status === 'ja') throw fejl(400, 'Der er allerede sagt ja til pladsen');
    if (t.status === 'trukket') throw fejl(400, 'Klubben har trukket tilbuddet tilbage. Skriv til klubben.');
    // Klubben kan skrive et svar ind, også efter fristen: det er klubbens plads at give
    if (maade !== 'klub' && !kanSvares(t, idag)) throw fejl(400, 'Fristen er gået. Skriv til klubben, hvis I stadig vil have pladsen.');
    // Klubben kan skrive et hvilket som helst svar ind, også et nej for et medlem
    if (maade !== 'klub' && !muligeSvar(t).includes(s)) throw fejl(400, 'Det svar kan ikke gives her');
    const tekstBesked = String(besked || '').replace(/\r\n/g, '\n').trim().slice(0, 500);
    let medlemId = t.medlem_id;
    if (s === 'ja') {
        const h = await qOne(`SELECT id, pladser, ${D('saeson_slut')} AS saeson_slut FROM traeningshold WHERE id = ? FOR UPDATE`, [t.hold_id]);
        if (!h || h.saeson_slut < idag) throw fejl(400, 'Holdet findes ikke længere. Skriv til klubben.');
        // Efter et andet svar er pladsen ikke længere holdt: et ja gælder kun, hvis der stadig er plads
        if (t.status !== 'aabent' && maade !== 'klub' && traening.nyStatus(h.pladser, await optaget(qOne, h.id, idag)) !== 'plads') {
            throw fejl(400, 'Pladsen er givet videre, efter at I svarede. Skriv til klubben.');
        }
        if (!medlemId) medlemId = await opretFraForespoergsel(q, qOne, t.forespoergsel_id, idag);
        const m = await qOne('SELECT id FROM medlemmer WHERE id = ? AND udmeldt IS NULL', [medlemId]);
        if (!m) throw fejl(400, 'Medlemmet er meldt ud. Skriv til klubben.');
        // Pladsen var holdt, så den gives også, når holdet ellers er fuldt
        await q(`INSERT INTO traeningshold_medlemmer (hold_id, medlem_id, status) VALUES (?, ?, 'plads')
                 ON DUPLICATE KEY UPDATE status = 'plads'`, [t.hold_id, medlemId]);
        if (synk) {
            await synk(q);
            // Familien betaler højst den pris, der stod i tilbuddet, også når holdet er blevet dyrere
            if (t.pris > 0) {
                await q(`UPDATE betalingskrav k JOIN traeningshold h ON h.id = k.hold_id AND h.saeson_start = k.saeson_start
                         SET k.fuld_pris = ?, k.pris_fast = TRUE
                         WHERE k.medlem_id = ? AND k.hold_id = ? AND k.arrangement_id = 0 AND k.betalt = 0 AND h.pris > ?`, [t.pris, medlemId, t.hold_id, t.pris]);
            }
        }
    }
    await q(`UPDATE hold_tilbud SET status = ?, medlem_id = ?, besked = ?, svaret = UTC_TIMESTAMP(), svaret_af = ?, svar_maade = ?, behandlet = ? WHERE id = ?`,
        [s, medlemId, s === 'ja' ? '' : tekstBesked, tekst(af, 150), maade, s === 'ja' || s === 'nej', t.id]);
    if (t.forespoergsel_id && (s === 'ja' || s === 'nej')) {
        await q("UPDATE hold_forespoergsler SET status = 'lukket', lukket = UTC_TIMESTAMP(), lukket_af = ?, medlem_id = ? WHERE id = ?", [s === 'ja' ? 'Ja til tilbud' : 'Nej til tilbud', medlemId, t.forespoergsel_id]);
    }
    // "Stopper i klubben": spilleren bliver sæsonen ud og meldes ud dagen efter holdets sidste dag.
    // Et andet svar bagefter (familien har fortrudt) fjerner planen igen; et ja gør det altid.
    if (medlemId) {
        const udmeldelse = require('./udmeldelse');
        if (s === 'stop') await udmeldelse.planlaeg(q, medlemId, 'stop', idag);
        else await udmeldelse.fortryd(q, medlemId, s === 'ja' ? null : 'stop');
    }
    return { status: s, medlem_id: medlemId, hold_id: t.hold_id };
}

// Et ja til et tilbud, der blev givet til en forespørgsel: nu bliver spilleren medlem.
// Mærkes som selvoprettet, så klubben ser det, hvis den har spilleren i forvejen.
async function opretFraForespoergsel(q, qOne, forespoergselId, idag) {
    const f = await qOne(`SELECT id, fornavn, efternavn, ${D('foedselsdato')} AS foedselsdato, kontakt_navn, mail, telefon, medlem_id FROM hold_forespoergsler WHERE id = ? FOR UPDATE`, [forespoergselId]);
    if (!f) throw fejl(400, 'Forespørgslen findes ikke længere. Skriv til klubben.');
    if (f.medlem_id) return f.medlem_id;
    const m = normaliserMedlem({ fornavn: f.fornavn, efternavn: f.efternavn, foedselsdato: f.foedselsdato }, idag).value;
    const barn = under18(f.foedselsdato, idag);
    // Familien findes måske allerede: en forælder med samme mail, der spørger for barn nummer to
    const kendt = await qOne('SELECT familie_id FROM medlem_kontakter WHERE mail = ? ORDER BY id LIMIT 1', [f.mail]);
    const fid = kendt ? kendt.familie_id : (await q('INSERT INTO medlem_familier (navn) VALUES (?)', [`Familien ${f.efternavn}`.slice(0, 120)])).insertId;
    if (!kendt) await q('INSERT INTO medlem_kontakter (familie_id, navn, mail, telefon) VALUES (?, ?, ?, ?)', [fid, f.kontakt_navn || navn(f), f.mail, f.telefon]);
    const r = await q(`INSERT INTO medlemmer (fornavn, efternavn, foedselsdato, type, mail, telefon, indmeldt, familie_id, selvoprettet, aendret_af)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, 'Spørg om plads')`,
        [m.fornavn, m.efternavn, m.foedselsdato, m.type, barn ? '' : f.mail, barn ? '' : f.telefon, idag, fid]);
    return r.insertId;
}

// ── Mails ──
const dansk = (iso) => { const [a, m, d] = iso.split('-').map(Number); return `${d}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]} ${a}`; };
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;

// Mailen med et tilbud. Linket åbner en side, hvor svaret gives: selve linket svarer
// ikke, så et mailfilter, der åbner links, ikke kan komme til at sige ja.
function tilbudMail({ klub, spiller, t, link, paamindelse = false }) {
    const linjer = [
        'Hej', '',
        paamindelse ? `Vi mangler stadig jeres svar: ${spiller} har fået tilbudt en plads hos ${klub}.` : `${spiller} har fået tilbudt en plads hos ${klub}.`, '',
        `Hold: ${t.hold_navn}`,
        ...(t.tid_tekst ? [`Træning: ${t.tid_tekst}`] : []),
        ...(t.pris > 0 ? [`Pris: ${kr(t.pris)} for sæsonen`] : []),
        `Svar senest: ${dansk(t.frist)}`, '',
        'Pladsen er holdt til jer indtil da. Se tilbuddet og svar her:', link, '',
        ...(t.pris > 0 ? [`Kontingentet opstår først, når I siger ja. Melder I fra igen inden ${betaling.PROEVE_MAANEDER || 2} måneder efter første træning, og er der ikke betalt, bortfalder det.`, ''] : []),
        'Passer holdet ikke, kan I på siden skrive, at I gerne vil have et andet hold.'
    ];
    return { emne: `${klub}: ${paamindelse ? 'Husk at svare på' : 'Tilbud om'} plads til ${spiller}`, tekst: linjer.join('\n') };
}

function bekraeftMail({ klub, f, link }) {
    return { emne: `${klub}: Bekræft, at du spørger om plads til ${f.fornavn}`,
        tekst: ['Hej', '', `Du har spurgt om en plads til ${navn(f)} hos ${klub}${f.hold_navn ? ` på holdet ${f.hold_navn}` : ''}.`, '',
            'Tryk her for at bekræfte din mail, så går din forespørgsel videre til klubben:', link, '',
            'Har du ikke selv spurgt, skal du ikke gøre noget. Så slettes oplysningerne af sig selv efter en uge.'].join('\n') };
}

function klubMail({ klub, f, alder, link }) {
    return { emne: `${klub}: ${navn(f)} spørger om plads`,
        tekst: ['Hej', '', `${navn(f)}${alder ? ` (${alder})` : ''} spørger om plads${f.hold_navn ? ` på ${f.hold_navn}` : ''}.`,
            ...(f.besked ? ['', f.besked] : []), '',
            'Se forespørgslen, og giv et tilbud om plads på det hold, der passer:', link].join('\n') };
}

module.exports = { erBarn,
    FORMER, FORM_TEKST, U, FRIST_DAGE, PAAMIND_DAGE, FORESPOERGSEL_MAANEDER, UBEKRAEFTET_DAGE, TILBUD_AAR, SVAR, TILBUD,
    normaliserForm, normaliserAlder, alderTekst, gruppeISaeson, alderPasser, under18, plusDage, normaliserFrist, normaliserForespoergsel,
    nyKode, kodeAftryk, sammeAftryk, laesNoegle, optaget, holdtePladser, muligeSvar, kanSvares, svar,
    tilbudMail, bekraeftMail, klubMail, dansk, kr, navn, tiderTekst: traening.tiderTekst, saesonStart
};
