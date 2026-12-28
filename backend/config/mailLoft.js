// Hvor mange mails serveren har sendt det seneste døgn, på tværs af klubberne.
//
// Mailudbyderen har et loft pr. dag (Brevos gratis niveau: 300), og det deles med
// koderne til login. En mail til en hel klub må derfor ikke bruge det hele: RESERVE
// mails holdes fri. Tallet står pr. time i master-databasen (indstillinger), så det
// overlever en genstart, og der ses på de seneste 24 timer, fordi udbyderens døgn
// ikke nødvendigvis skifter ved midnat.
const noegle = require('./serverNoegler').hent;
const db = () => require('./masterDatabase');

const RESERVE = 50;
const PRAEFIKS = 'mail_antal_';
const time = (t) => PRAEFIKS + new Date(t).toISOString().slice(0, 13);
const DOEGN = 24 * 60 * 60 * 1000;

let paaVej = 0;   // mails, en udsendelse er ved at sende, og som ikke er talt med endnu

// 0 = intet loft (et betalt niveau hos udbyderen)
const loft = () => Number(noegle('MAIL_DAGLOFT') || 300);

// Kaldes for hver mail, der er afleveret. Må aldrig vælte mailen.
async function tael() {
    try {
        await db().query('INSERT INTO indstillinger (noegle, vaerdi) VALUES (?, 1) ON DUPLICATE KEY UPDATE vaerdi = vaerdi + 1', [time(Date.now())]);
    } catch (e) { console.warn('[mail] antallet blev ikke talt:', e.message); }
}

// Hvor mange mails en udsendelse må sende lige nu. null = intet loft
async function plads() {
    if (!loft()) return null;
    const fra = time(Date.now() - DOEGN);
    await db().query(`DELETE FROM indstillinger WHERE noegle LIKE 'mail\\_antal\\_%' AND noegle < ?`, [fra]);
    const r = await db().query(`SELECT vaerdi FROM indstillinger WHERE noegle LIKE 'mail\\_antal\\_%'`);
    return Math.max(0, loft() - RESERVE - paaVej - r.reduce((s, x) => s + (Number(x.vaerdi) || 0), 0));
}

const reserver = (n) => { paaVej += n; };
const frigiv = (n) => { paaVej = Math.max(0, paaVej - n); };

module.exports = { RESERVE, loft, tael, plads, reserver, frigiv };
