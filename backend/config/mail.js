// Mail fra appen (docs/mail-brevo-opsaetning.md). Sendes med SMTP. Opsætningen
// (SMTP_*) står i super-admin under "Login og mail" eller i .env, som går forud
// (config/serverNoegler.js). Uden SMTP_HOST sendes intet: mailen noteres i loggen uden indhold, så en
// installation uden mail ikke går ned af det.
//
// Kun til test: MAIL_FIL=<sti> skriver mailen som en linje JSON i filen i stedet
// for at sende (integrationstestene), og MAIL_LOG=1 skriver også indholdet i
// loggen (testinstallationen i cloud, som ikke må sende hos Brevo).
const fs = require('fs');

const noegle = require('./serverNoegler').hent;

// Forbindelsen genbruges, til opsætningen ændres i super-admin
let transport = null, transportFor = '';
function smtp() {
    const s = { host: noegle('SMTP_HOST'), port: Number(noegle('SMTP_PORT') || 587), user: noegle('SMTP_USER'), pass: noegle('SMTP_PASS') };
    const aftryk = JSON.stringify(s);
    if (!transport || transportFor !== aftryk) {
        if (transport) transport.close();
        transport = require('nodemailer').createTransport({
            host: s.host, port: s.port, secure: s.port === 465, requireTLS: s.port !== 465,
            auth: s.user ? { user: s.user, pass: s.pass } : undefined,
            connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
        });
        transportFor = aftryk;
    }
    return transport;
}

// Kan appen få en mail frem? Uden det holdes alt, der kræver en bekræftet mail, lukket
// (fx oprettelse af login på Min side) i stedet for at fejle halvvejs.
const kanSende = () => !!(process.env.MAIL_FIL || noegle('SMTP_HOST') || process.env.MAIL_LOG === '1');

// Ingen linjeskift i emne og modtager: de står i mailens hoved
const enLinje = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();

// Afsenderen. Mails med koder (login, glemt adgangskode) kan have deres egen: Brevo
// sætter selv "Afmeld" på alle mails, og en afmelding spærrer for den afsender, mailen
// kom fra. Med hver sin afsender mister den, der afmelder en rykker, ikke sine koder.
// Det samme gælder nyhedsbreve: den, der afmelder ét, skal stadig have beskeder om aflyst træning.
const afsender = (koder, nyhedsbrev) => (koder && noegle('MAIL_FROM_KODER')) || (nyhedsbrev && noegle('MAIL_FROM_NYHEDER')) || noegle('MAIL_FROM') || 'Badmintonapp <noreply@badmintonapp.dk>';

// Afleverer mailen. true = afleveret, false = ingen mail sat op. Kaster, hvis SMTP-serveren afviser.
// afmeld: adressen, der afmelder nyhedsbreve med ét kald (RFC 8058).
async function aflever({ til, emne, tekst, svarTil, koder, nyhedsbrev, afmeld }) {
    const mail = { from: afsender(koder, nyhedsbrev), to: enLinje(til), subject: enLinje(emne).slice(0, 150), text: String(tekst || '') };
    // Uden egen svaradresse bruges den fælles fra super-admin
    const svar = enLinje(svarTil) || noegle('MAIL_SVAR_TIL');
    if (svar) mail.replyTo = svar;
    if (afmeld) mail.headers = { 'List-Unsubscribe': `<${enLinje(afmeld)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
    if (process.env.MAIL_FIL) {
        fs.appendFileSync(process.env.MAIL_FIL, JSON.stringify({ fra: mail.from, til: mail.to, emne: mail.subject, tekst: mail.text, ...(mail.replyTo ? { svarTil: mail.replyTo } : {}), ...(afmeld ? { afmeld } : {}) }) + '\n');
        return true;
    }
    if (!noegle('SMTP_HOST')) {
        console.warn(`[mail] ikke sendt (SMTP_HOST mangler): "${mail.subject}"`);
        if (process.env.MAIL_LOG !== '1') return false;
        console.warn(`[mail] til ${mail.to}:\n${mail.text}`);
        return true;
    }
    await smtp().sendMail(mail);
    return true;
}

// send({ til, emne, tekst }) → true, når mailen er afleveret til SMTP-serveren.
// koder: true = en mail med en kode (egen afsender, se ovenfor).
// Kaster ikke: en mail, der ikke kan sendes, må ikke vælte det, den hører til.
async function send(mail) {
    try {
        const ok = await aflever(mail);
        // Tælles med i udbyderens loft pr. dag (også koder)
        if (ok) await require('./mailLoft').tael();
        return ok;
    } catch (e) {
        console.error(`[mail] kunne ikke sendes ("${enLinje(mail.emne)}"): ${e.message}`);
        return false;
    }
}

// Testmail fra super-admin: som send(), men svarer med SMTP-serverens egen fejl,
// så opsætningen kan rettes. → { ok } eller { ok: false, fejl }
async function proev(mail) {
    try {
        return (await aflever(mail)) ? { ok: true } : { ok: false, fejl: 'Mail er ikke sat op endnu' };
    } catch (e) {
        return { ok: false, fejl: String(e.message || e).slice(0, 300) };
    }
}

module.exports = { send, proev, kanSende, egenKodeAfsender: () => !!noegle('MAIL_FROM_KODER'), egenNyhedsAfsender: () => !!noegle('MAIL_FROM_NYHEDER') };
