/**
 * Klubbens egen mail: en klub med sin egen mailkonto kan lade klubbens mails gå
 * derfra i stedet for fra BadmintonApps fælles afsender (docs/klub-mail.md).
 * Klubben sætter det selv op under Indstillinger → Mail (routes/klubMail.js),
 * og config/mail.js bruger den, når der sendes noget for klubben.
 *
 * Opsætningen ligger krypteret i master-databasen (indstillinger), ikke i klubbens
 * egen: så er adgangskoden aldrig med i den backup-fil, klubben kan hente, og en
 * gendannelse giver ikke en gammel adgangskode liv igen.
 *
 * Koder til login går aldrig denne vej: de ville ligge i mappen Sendt post, hvor alle
 * med adgang til klubbens mail kunne læse dem og logge ind som et medlem.
 *
 * Serveren skriver klubben selv. Derfor forbindes der kun til offentlige adresser
 * og kun på portene til afsendelse af mail, og altid krypteret.
 */
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { krypter, dekrypter } = require('./hemmelig');

// Udbyderne, klubben kan vælge. loft: mails pr. dag, der holdes under udbyderens egen
// grænse. nyhedsbreve: false = udbyderen tillader dem ikke, og de sendes fra
// BadmintonApp. prMinut: udbyderens grænse i minuttet. mx: sådan kendes den på domænet.
const UDBYDERE = {
    google: { navn: 'Google (Gmail og Workspace)', host: 'smtp.gmail.com', loft: 500, mx: /(^|\.)(google|googlemail)\.com$/ },
    microsoft: { navn: 'Microsoft 365', host: 'smtp.office365.com', loft: 2000, prMinut: 28, mx: /\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/ },
    simply: { navn: 'Simply.com', host: 'smtp.simply.com', loft: 300, nyhedsbreve: false, mx: /(^|\.)(simply|unoeuro)\.com$|^mx\.spamfilter\.io$/ },
    one: { navn: 'one.com', host: 'send.one.com', loft: 500, mx: /(^|\.)one\.com$/ },
    anden: { navn: 'En anden udbyder', host: '', loft: 500 }
};
// Private konti hos Microsoft kan ikke bruges: de tager ikke imod en adgangskode fra et program
const PRIVAT_MICROSOFT = /@(hotmail|outlook|live|msn)\.[a-z.]+$/;
const PRIVAT_TEKST = 'Hotmail, Outlook.com og Live kan ikke bruges: Microsoft tillader ikke, at andre programmer sender fra dem. Brug en anden af klubbens mailadresser.';
const PORTE = [587, 465, 2525];

const MAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
// Kun integrationstestene: en efterligning af mailserveren på localhost
const lokalTest = () => process.env.KLUB_MAIL_TEST === '1';

// Klubben kendes på et aftryk af databasens navn (feltet noegle er højst 60 tegn)
const aftryk = (db) => crypto.createHash('sha256').update(String(db)).digest('hex').slice(0, 24);
const NOEGLE = (db) => 'klubmail_' + aftryk(db);
const FEJL = (db) => 'klubmailfejl_' + aftryk(db);
const master = () => require('./masterDatabase');

// ── Gemt opsætning ──

// → { opsat: {...} | null, fejl: { tid, tekst, besked } | null, ulaeselig }
async function hent(db) {
    if (!db || db === 'direct') return { opsat: null, fejl: null, ulaeselig: false };
    const r = await master().query('SELECT noegle, vaerdi FROM indstillinger WHERE noegle IN (?, ?)', [NOEGLE(db), FEJL(db)]);
    const raa = (r.find(x => x.noegle === NOEGLE(db)) || {}).vaerdi;
    const klar = raa ? dekrypter(raa) : null;
    let fejl = null;
    try { fejl = JSON.parse((r.find(x => x.noegle === FEJL(db)) || {}).vaerdi || 'null'); } catch { /* ingen */ }
    return { opsat: klar ? JSON.parse(klar) : null, fejl, ulaeselig: !!raa && !klar };
}

const saet = (noegle, vaerdi) => master().query('INSERT INTO indstillinger (noegle, vaerdi) VALUES (?, ?) ON DUPLICATE KEY UPDATE vaerdi = VALUES(vaerdi)', [noegle, vaerdi]);

async function gem(db, o) {
    await saet(NOEGLE(db), krypter(JSON.stringify(o)));
    await fjernFejl(db);
    glem(db);
}
// Også når klubben slettes (config/sletKlub.js): en ny klub med samme navn må ikke arve den
async function fjern(db) {
    await master().query('DELETE FROM indstillinger WHERE noegle IN (?, ?)', [NOEGLE(db), FEJL(db)]);
    glem(db);
}
async function fjernFejl(db) {
    await master().query('DELETE FROM indstillinger WHERE noegle = ?', [FEJL(db)]);
    pauser.delete(db);
}
const gemFejl = (db, f) => saet(FEJL(db), JSON.stringify(f));

/**
 * Det, klubben har skrevet → { vaerdi } eller { error }. gemt: den nuværende
 * opsætning. En tom adgangskode beholder den gemte, men kun til samme server og
 * brugernavn: ellers kunne en anden bruger få den sendt til sin egen server.
 */
function tolk(ind, gemt, klubNavn) {
    const b = ind && typeof ind === 'object' ? ind : {};
    const t = (v) => (typeof v === 'string' ? v.trim() : '');
    const udbyder = Object.prototype.hasOwnProperty.call(UDBYDERE, b.udbyder) ? b.udbyder : null;
    if (!udbyder) return { error: 'Vælg, hvor klubben har sin mail' };
    const u = UDBYDERE[udbyder];
    const adresse = t(b.adresse).toLowerCase();
    if (!MAIL_RE.test(adresse) || adresse.length > 150) return { error: 'Skriv klubbens mailadresse' };
    if (PRIVAT_MICROSOFT.test(adresse)) return { error: PRIVAT_TEKST };
    const host = u.host || t(b.host).toLowerCase();
    if (!HOST_RE.test(host) && !(lokalTest() && host === 'localhost')) return { error: 'Skriv navnet på udbyderens server til udgående mail, fx smtp.udbyder.dk' };
    const port = u.host ? 587 : Number(b.port || 587);
    if (!PORTE.includes(port) && !(lokalTest() && Number.isInteger(port))) return { error: 'Porten skal være 587, 465 eller 2525. Brug 587, hvis du er i tvivl' };
    const bruger = t(b.bruger) || adresse;
    if (bruger.length > 200 || /[\r\n\0]/.test(bruger)) return { error: 'Brugernavnet er ikke gyldigt' };
    const navn = (t(b.navn) || klubNavn || adresse).replace(/[\r\n\0<>"]+/g, ' ').slice(0, 80);
    let kode = typeof b.kode === 'string' ? b.kode : '';
    if (kode.length > 300 || /[\r\n\0]/.test(kode)) return { error: 'Adgangskoden er ikke gyldig' };
    // Google viser app-adgangskoden i fire grupper med mellemrum, som ikke er en del af den
    if (udbyder === 'google' && /^(?:[a-z]{4}\s){3}[a-z]{4}$/i.test(kode.trim())) kode = kode.replace(/\s/g, '');
    if (!kode && gemt && gemt.host === host && gemt.port === port && gemt.bruger === bruger) kode = gemt.kode;
    if (!kode) return { error: 'Skriv adgangskoden' };
    const loft = b.loft === undefined || b.loft === null || b.loft === '' ? u.loft : Number(b.loft);
    if (!Number.isInteger(loft) || loft < 0 || loft > 100000) return { error: 'Mails pr. dag skal være et tal (0 = ingen grænse)' };
    return { vaerdi: { udbyder, adresse, navn, host, port, bruger, kode, loft } };
}

// Hvem har domænet sin mail hos? → nøglen til en udbyder, eller null
async function findUdbyder(adresse) {
    const domaene = String(adresse || '').trim().toLowerCase().split('@')[1] || '';
    if (!HOST_RE.test(domaene)) return null;
    try {
        const mx = (await dns.resolveMx(domaene)).sort((a, b) => a.priority - b.priority);
        for (const { exchange } of mx) {
            const m = Object.keys(UDBYDERE).find(k => UDBYDERE[k].mx && UDBYDERE[k].mx.test(String(exchange).toLowerCase().replace(/\.$/, '')));
            if (m) return m;
        }
    } catch { /* intet svar: klubben vælger selv */ }
    return null;
}

// ── Forbindelsen ──

const SPAERRET = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
    ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) SPAERRET.addSubnet(a, p, 'ipv4');
const IPV6 = new net.BlockList();
IPV6.addSubnet('2000::', 3, 'ipv6');   // de offentlige; alt andet (lokale, IPv4 pakket ind) afvises
for (const [a, p] of [['2001:db8::', 32], ['2002::', 16], ['2001::', 32]]) SPAERRET.addSubnet(a, p, 'ipv6');

function offentlig(ip) {
    const v = net.isIP(ip);
    if (v === 4) return !SPAERRET.check(ip, 'ipv4');
    return v === 6 && IPV6.check(ip, 'ipv6') && !SPAERRET.check(ip, 'ipv6');
}

const kodeFejl = (code, tekst) => Object.assign(new Error(tekst), { code });

// Slår navnet op og forbinder til netop den adresse, der blev tjekket: så kan navnet
// ikke skifte til en intern adresse mellem tjekket og forbindelsen.
async function forbind(host, port, ms = 10000) {
    let ip;
    try { ip = (await dns.lookup(host, { all: true })).sort((a, b) => a.family - b.family); } catch { throw kodeFejl('EDNS', 'navnet findes ikke'); }
    if (!lokalTest() && (!ip.length || ip.some(a => !offentlig(a.address)))) throw kodeFejl('EDNS', 'adressen er ikke offentlig');
    return new Promise((ja, nej) => {
        const s = net.connect({ host: ip[0].address, port });
        const slut = (e) => { s.destroy(); nej(e); };
        s.setTimeout(ms, () => slut(kodeFejl('ETIMEDOUT', 'intet svar')));
        s.once('error', slut);
        s.once('connect', () => { s.setTimeout(0); s.removeListener('error', slut); ja(s); });
    });
}

function lavTransport(o) {
    const u = UDBYDERE[o.udbyder] || {};
    return require('nodemailer').createTransport({
        pool: true, maxConnections: 2, maxRequeues: 1, idleTimeout: 30000,
        ...(u.prMinut ? { rateLimit: u.prMinut, rateDelta: 60000 } : {}),
        host: o.host, port: o.port, secure: o.port === 465, requireTLS: o.port !== 465,
        auth: { user: o.bruger, pass: o.kode },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
        getSocket: (_, svar) => forbind(o.host, o.port).then(connection => svar(null, { connection }), svar)
    });
}

const transporter = new Map();   // db → { aftryk, t }
function transport(db, o) {
    const a = JSON.stringify(o), t = transporter.get(db);
    if (t && t.aftryk === a) return t.t;
    if (t) t.t.close();
    const ny = lavTransport(o);
    transporter.set(db, { aftryk: a, t: ny });
    return ny;
}

// Hvad gik galt, så klubben selv kan rette det
function forklar(e, o) {
    const svar = String(e.response || e.message || e).replace(/\s+/g, ' ').slice(0, 200);
    if (e.code === 'EAUTH') {
        const hjaelp = o.udbyder === 'google' ? 'Brug en app-adgangskode fra Google, ikke jeres almindelige adgangskode.'
            : o.udbyder === 'microsoft' ? 'Er adgangskoden rigtig, så skal den, der styrer klubbens Microsoft 365, slå "Authenticated SMTP" til for kontoen.'
                : 'Tjek adgangskoden. Det er den, I bruger til selve mailkontoen.';
        return `Udbyderen afviste login. ${hjaelp}`;
    }
    if (['EDNS', 'ENOTFOUND'].includes(e.code)) return `Serveren ${o.host} findes ikke. Tjek navnet hos jeres mailudbyder.`;
    if (['ETIMEDOUT', 'ECONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(e.code)) return `Der er ingen forbindelse til ${o.host} på port ${o.port}. Prøv igen om lidt, og tjek ellers navn og port.`;
    if (e.code === 'ETLS' || /certificate|self.signed|altname|\bSSL\b|\bTLS\b/i.test(svar)) return `Forbindelsen til ${o.host} kan ikke krypteres. Spørg jeres mailudbyder, hvilket servernavn I skal bruge.`;
    return `Udbyderen sagde nej til mailen: ${svar}`;
}

// Er det kun modtagerens adresse, der er forkert? Så er der ikke noget galt med klubbens mail
const kunModtager = (e) => /\b5\.1\.[123]\b/.test(String(e.response || '')) || (e.command === 'RCPT TO' && [550, 551, 553].includes(e.responseCode) && /user|mailbox|recipient|exist|unknown/i.test(String(e.response || '')));

// Efter en fejl ved login eller forbindelse prøves der ikke igen i et minut: en mail til et
// hold skal ikke vente på hver eneste modtager, og kontoen skal ikke spærres af mange forsøg
const PAUSE = 60 * 1000;
const pauser = new Map();   // db → { til, fejl }
function glem(db) {
    pauser.delete(db);
    const t = transporter.get(db);
    if (t) { t.t.close(); transporter.delete(db); }
}

const brev = (o, m) => ({ ...m, from: { name: o.navn, address: o.adresse } });

// Sender med klubbens opsætning. Kaster { forklaring, kunModtager }, når det ikke lykkes.
async function aflever(db, o, m) {
    const p = pauser.get(db);
    if (p && p.til > Date.now()) throw p.fejl;
    try {
        await transport(db, o).sendMail(brev(o, m));
    } catch (e) {
        const f = Object.assign(new Error(String(e.message || e)), { forklaring: forklar(e, o), kunModtager: kunModtager(e) });
        if (e.code === 'EAUTH' || (!f.kunModtager && !e.responseCode)) pauser.set(db, { til: Date.now() + PAUSE, fejl: f });
        throw f;
    }
}

// Prøver en opsætning, der ikke er gemt endnu, med en rigtig mail. → null eller fejlen
async function proev(o, m) {
    const t = lavTransport(o);
    try { await t.sendMail(brev(o, m)); return null; } catch (e) { return forklar(e, o); } finally { t.close(); }
}

const maaNyhedsbrev = (o) => (UDBYDERE[o.udbyder] || {}).nyhedsbreve !== false;
const konto = (db, o) => ({ id: aftryk(db), loft: o.loft });

module.exports = { UDBYDERE, PRIVAT_MICROSOFT, PRIVAT_TEKST, NOEGLE, hent, gem, fjern, fjernFejl, gemFejl, tolk, findUdbyder, offentlig, forklar, kunModtager, aflever, proev, maaNyhedsbrev, konto };
