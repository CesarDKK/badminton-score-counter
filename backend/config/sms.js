// SMS fra appen (docs/sms-brevo-opsaetning.md). Sendes gennem Brevos API.
// Opsætningen (SMS_*) står i super-admin under "Login og mail" eller i .env, som
// går forud (config/serverNoegler.js). Uden API-nøgle sendes intet.
//
// Ingen funktion hos klubberne sender SMS endnu — kun test-SMS'en i super-admin.
// Hver SMS koster penge, så en ny brug skal have et loft og et ja fra klubben.
//
// Kun til test: SMS_API_URL peger på en efterligning af Brevo.
const noegle = require('./serverNoegler').hent;

const API_URL = 'https://api.brevo.com/v3/transactionalSMS/send';
const TIMEOUT_MS = 15000;

const kanSende = () => !!(noegle('SMS_API_KEY') && noegle('SMS_AFSENDER'));

// "20 11 22 33", "+45 20112233" og "004520112233" → "4520112233". Kun danske numre:
// prisen for andre lande er en anden. Ikke et dansk nummer → null.
function danskNummer(v) {
    const m = /^(?:\+45|0045|45(?=\d{8}$))?([2-9]\d{7})$/.exec(String(v == null ? '' : v).replace(/[\s().-]/g, ''));
    return m ? '45' + m[1] : null;
}

// Tegnene i en almindelig SMS (GSM 03.38), hvor æ, ø og å er med. Tegn uden for
// sættet (fx “ ” og emoji) gør hele beskeden til unicode med færre tegn pr. SMS.
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
const GSM_DOBBELT = new Set('\f^{}\\[~]|€');   // fylder to tegn

// Hvor mange SMS'er beskeden bliver til hos udbyderen (dem betales der for)
function maal(tekst) {
    const t = String(tekst || '');
    let laengde = 0, unicode = false;
    for (const c of t) {
        if (GSM.has(c)) laengde += 1;
        else if (GSM_DOBBELT.has(c)) laengde += 2;
        else { unicode = true; break; }
    }
    if (unicode) laengde = t.length;
    const [en, flere] = unicode ? [70, 67] : [160, 153];
    return { unicode, laengde, antal: laengde === 0 ? 0 : laengde <= en ? 1 : Math.ceil(laengde / flere) };
}

// Sender én SMS. → { ok: true, antal } eller { ok: false, fejl }. Kaster ikke.
// Nummeret og teksten skrives aldrig i loggen.
async function send({ til, tekst, tag }) {
    if (!kanSende()) return { ok: false, fejl: 'SMS er ikke sat op endnu' };
    const recipient = danskNummer(til);
    if (!recipient) return { ok: false, fejl: 'Ikke et dansk telefonnummer' };
    const content = String(tekst || '').trim();
    const m = maal(content);
    if (!m.antal) return { ok: false, fejl: 'Beskeden er tom' };
    try {
        const r = await fetch(process.env.SMS_API_URL || API_URL, {
            method: 'POST',
            headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': noegle('SMS_API_KEY') },
            body: JSON.stringify({ sender: noegle('SMS_AFSENDER'), recipient, content, type: 'transactional', unicodeEnabled: m.unicode, ...(tag ? { tag } : {}) }),
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
        if (r.ok) return { ok: true, antal: m.antal };
        const svar = await r.json().catch(() => ({}));
        const fejl = String((svar && svar.message) || `Brevo svarede ${r.status}`).slice(0, 300);
        console.error(`[sms] afvist af Brevo (${r.status})`);
        return { ok: false, fejl };
    } catch (e) {
        const fejl = e.name === 'TimeoutError' ? 'Brevo svarede ikke i tide' : 'Brevo kunne ikke nås';
        console.error(`[sms] ${fejl}`);
        return { ok: false, fejl };
    }
}

module.exports = { send, kanSende, danskNummer, maal };
