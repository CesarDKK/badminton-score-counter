// Hvor mange mails serveren har sendt det seneste døgn, på tværs af klubberne.
//
// Mailudbyderen har et loft pr. dag (Brevos gratis niveau: 300), og det deles med
// koderne til login. En mail til en hel klub må derfor ikke bruge det hele: RESERVE
// mails holdes fri. Tallet står pr. time i master-databasen (indstillinger), så det
// overlever en genstart, og der ses på de seneste 24 timer, fordi udbyderens døgn
// ikke nødvendigvis skifter ved midnat.
//
// En klub med sin egen mail (config/klubMail.js) tæller for sig og deler ikke loft
// med de andre: konto = { id, loft }. Uden konto er det den fælles.
const noegle = require('./serverNoegler').hent;
const db = () => require('./masterDatabase');

const RESERVE = 50;
const PRAEFIKS = 'mail_antal_';
const DOEGN = 24 * 60 * 60 * 1000;
const time = (t) => new Date(t).toISOString().slice(0, 13);
const praefiks = (konto) => (konto ? `mail_klub_${konto.id}_` : PRAEFIKS);
const like = (konto) => praefiks(konto).replace(/[\\_%]/g, '\\$&') + '%';

// Mails, en udsendelse er ved at sende, og som ikke er talt med endnu, pr. konto
const paaVej = new Map();
const venter = (konto) => paaVej.get(praefiks(konto)) || 0;

// 0 = intet loft (et betalt niveau hos udbyderen)
const loft = (konto) => (konto ? konto.loft : Number(noegle('MAIL_DAGLOFT') || 300));

// Kaldes for hver mail, der er afleveret. Må aldrig vælte mailen.
async function tael(konto) {
    try {
        await db().query('INSERT INTO indstillinger (noegle, vaerdi) VALUES (?, 1) ON DUPLICATE KEY UPDATE vaerdi = vaerdi + 1', [praefiks(konto) + time(Date.now())]);
    } catch (e) { console.warn('[mail] antallet blev ikke talt:', e.message); }
}

// Hvor mange mails en udsendelse må sende lige nu. null = intet loft
async function plads(konto) {
    if (!loft(konto)) return null;
    const fra = praefiks(konto) + time(Date.now() - DOEGN);
    await db().query('DELETE FROM indstillinger WHERE noegle LIKE ? AND noegle < ?', [like(konto), fra]);
    const r = await db().query('SELECT vaerdi FROM indstillinger WHERE noegle LIKE ?', [like(konto)]);
    return Math.max(0, loft(konto) - RESERVE - venter(konto) - r.reduce((s, x) => s + (Number(x.vaerdi) || 0), 0));
}

const reserver = (n, konto) => { paaVej.set(praefiks(konto), venter(konto) + n); };
const frigiv = (n, konto) => { paaVej.set(praefiks(konto), Math.max(0, venter(konto) - n)); };

module.exports = { RESERVE, loft, tael, plads, reserver, frigiv };
