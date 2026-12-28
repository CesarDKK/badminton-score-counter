// Mail fra appen (docs/mail-brevo-opsaetning.md). Sendes med SMTP fra SMTP_* i
// .env. Uden SMTP_HOST sendes intet: mailen noteres i loggen uden indhold, så en
// installation uden mail ikke går ned af det.
//
// Kun til test: MAIL_FIL=<sti> skriver mailen som en linje JSON i filen i stedet
// for at sende (integrationstestene), og MAIL_LOG=1 skriver også indholdet i
// loggen (testinstallationen i cloud, som ikke må sende hos Brevo).
const fs = require('fs');

let transport = null;
function smtp() {
    if (!transport) {
        const port = Number(process.env.SMTP_PORT || 587);
        transport = require('nodemailer').createTransport({
            host: process.env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
            auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
            connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
        });
    }
    return transport;
}

// Kan appen få en mail frem? Uden det holdes alt, der kræver en bekræftet mail, lukket
// (fx oprettelse af login på Min side) i stedet for at fejle halvvejs.
const kanSende = () => !!(process.env.MAIL_FIL || process.env.SMTP_HOST || process.env.MAIL_LOG === '1');

// Ingen linjeskift i emne og modtager: de står i mailens hoved
const enLinje = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();

// send({ til, emne, tekst }) → true, når mailen er afleveret til SMTP-serveren.
// Kaster ikke: en mail, der ikke kan sendes, må ikke vælte det, den hører til.
async function send({ til, emne, tekst, svarTil }) {
    const mail = { from: process.env.MAIL_FROM || 'Badmintonapp <noreply@badmintonapp.dk>', to: enLinje(til), subject: enLinje(emne).slice(0, 150), text: String(tekst || '') };
    if (svarTil) mail.replyTo = enLinje(svarTil);
    try {
        if (process.env.MAIL_FIL) {
            fs.appendFileSync(process.env.MAIL_FIL, JSON.stringify({ til: mail.to, emne: mail.subject, tekst: mail.text, ...(mail.replyTo ? { svarTil: mail.replyTo } : {}) }) + '\n');
            return true;
        }
        if (!process.env.SMTP_HOST) {
            console.warn(`[mail] ikke sendt (SMTP_HOST mangler): "${mail.subject}"`);
            if (process.env.MAIL_LOG !== '1') return false;
            console.warn(`[mail] til ${mail.to}:\n${mail.text}`);
            return true;
        }
        await smtp().sendMail(mail);
        return true;
    } catch (e) {
        console.error(`[mail] kunne ikke sendes ("${mail.subject}"): ${e.message}`);
        return false;
    }
}

module.exports = { send, kanSende };
