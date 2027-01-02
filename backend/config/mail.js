// Mail fra appen (docs/mail-brevo-opsaetning.md). Sendes med SMTP. Opsætningen
// (SMTP_*) står i super-admin under "Login og mail" eller i .env, som går forud
// (config/serverNoegler.js). Uden SMTP_HOST sendes intet: mailen noteres i loggen uden indhold, så en
// installation uden mail ikke går ned af det.
//
// Kun til test: MAIL_FIL=<sti> skriver mailen som en linje JSON i filen i stedet
// for at sende (integrationstestene), og MAIL_LOG=1 skriver også indholdet i
// loggen (testinstallationen i cloud, som ikke må sende hos Brevo).
//
// Har klubben sat sin egen mail op (config/klubMail.js), går klubbens mails derfra i
// stedet. Fejler den, sendes de vigtige (invitationer, aflyst træning) herfra. Koder til
// login sendes altid herfra: i klubbens Sendt post kunne andre læse dem.
const fs = require('fs');

const noegle = require('./serverNoegler').hent;
const klubMail = require('./klubMail');
const { currentTenant } = require('./tenantPools');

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

// Kan den fælles opsætning få en mail frem? (Klubbens andre mails: kanKlubSende.)
// Uden det holdes alt, der kræver en bekræftet mail, lukket
// (fx oprettelse af login på Min side) i stedet for at fejle halvvejs.
const kanSende = () => !!(process.env.MAIL_FIL || noegle('SMTP_HOST') || process.env.MAIL_LOG === '1');

// Ingen linjeskift i emne og modtager: de står i mailens hoved
const enLinje = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();

// Afsenderen. Mails med koder (login, glemt adgangskode) kan have deres egen: Brevo
// sætter selv "Afmeld" på alle mails, og en afmelding spærrer for den afsender, mailen
// kom fra. Med hver sin afsender mister den, der afmelder en rykker, ikke sine koder.
// Det samme gælder nyhedsbreve: den, der afmelder ét, skal stadig have beskeder om aflyst træning.
const afsender = (koder, nyhedsbrev) => (koder && noegle('MAIL_FROM_KODER')) || (nyhedsbrev && noegle('MAIL_FROM_NYHEDER')) || noegle('MAIL_FROM') || 'Badmintonapp <noreply@badmintonapp.dk>';

// Mailen, som nodemailer vil have den, uden afsender
function hoved({ til, emne, tekst, svarTil, afmeld }) {
    const mail = { to: enLinje(til), subject: enLinje(emne).slice(0, 150), text: String(tekst || '') };
    const svar = enLinje(svarTil);
    if (svar) mail.replyTo = svar;
    if (afmeld) mail.headers = { 'List-Unsubscribe': `<${enLinje(afmeld)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
    return mail;
}

// Afleverer mailen. true = afleveret, false = ingen mail sat op. Kaster, hvis SMTP-serveren afviser.
// afmeld: adressen, der afmelder nyhedsbreve med ét kald (RFC 8058).
async function aflever({ koder, nyhedsbrev, afmeld, ...resten }) {
    // Uden egen svaradresse bruges den fælles fra super-admin
    const mail = { from: afsender(koder, nyhedsbrev), ...hoved({ ...resten, afmeld, svarTil: enLinje(resten.svarTil) || noegle('MAIL_SVAR_TIL') }) };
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

// Gennem klubbens egen mail, når den er sat op.
// → true/false, når mailen er klaret dér, og null, når den skal sendes fra den fælles.
async function viaKlub(mail) {
    if (mail.koder) return { ok: null };
    const db = currentTenant();
    const { opsat, fejl } = await klubMail.hent(db);
    if (!opsat || (mail.nyhedsbrev && !klubMail.maaNyhedsbrev(opsat))) return { ok: null, opsat };
    try {
        await klubMail.aflever(db, opsat, hoved(mail));
        await require('./mailLoft').tael(klubMail.konto(db, opsat));
        if (fejl) await klubMail.fjernFejl(db);
        return { ok: true, opsat };
    } catch (e) {
        console.error(`[mail] klubbens egen mail (${db}): "${enLinje(mail.emne).replace(/\d{4,}/g, '••••')}": ${e.message}`);
        if (e.kunModtager) return { ok: false, opsat };
        await meldFejl(db, opsat, fejl, e.forklaring || String(e.message)).catch(x => console.warn('[mail] fejlen blev ikke gemt:', x.message));
        return { ok: mail.vigtig ? null : false, opsat };
    }
}

// Fejlen vises under Indstillinger → Mail, og klubben får den på mail højst én gang i døgnet
const sagt = new Map();
async function meldFejl(db, opsat, foer, tekst) {
    const nu = Date.now(), sidst = Math.max((foer && foer.besked) || 0, sagt.get(db) || 0);
    const giv = nu - sidst > 24 * 60 * 60 * 1000;
    if (giv) sagt.set(db, nu);
    await klubMail.gemFejl(db, { tid: nu, tekst, besked: giv ? nu : sidst });
    if (!giv) return;
    await sendFaelles({ til: opsat.adresse, emne: 'Klubbens mail virker ikke i BadmintonApp',
        tekst: `Hej\n\nBadmintonApp kunne ikke sende fra ${opsat.adresse}.\n\n${tekst}\n\nRet det under Indstillinger → Mail i klubbens admin.\n\nIndtil da sendes invitationer og besked om aflyst træning fra BadmintonApps egen adresse. Andre mails til medlemmerne bliver ikke sendt.\n\nVenlig hilsen\nBadmintonApp` });
}

// send({ til, emne, tekst }) → true, når mailen er afleveret til SMTP-serveren.
// koder: true = en mail med en kode (egen afsender, se ovenfor).
// vigtig: true = sendes fra den fælles afsender, hvis klubbens egen mail fejler.
// Kaster ikke: en mail, der ikke kan sendes, må ikke vælte det, den hører til.
async function send(mail) {
    let k = { ok: null };
    try { k = await viaKlub(mail); } catch (e) { console.error('[mail] klubbens opsætning kunne ikke læses:', e.message); }
    if (k.ok !== null) return k.ok;
    // Svar skal stadig nå klubben
    return sendFaelles(k.opsat ? { ...mail, svarTil: mail.svarTil || k.opsat.adresse } : mail);
}

async function sendFaelles(mail) {
    try {
        const ok = await aflever(mail);
        // Tælles med i udbyderens loft pr. dag (også koder)
        if (ok) await require('./mailLoft').tael();
        return ok;
    } catch (e) {
        console.error(`[mail] kunne ikke sendes ("${enLinje(mail.emne).replace(/\d{4,}/g, '••••')}"): ${e.message}`);
        return false;
    }
}

// Klubbens egen mailadresse, når dens mails sendes derfra; ellers ''
const klubAdresse = async () => ((await klubMail.hent(currentTenant())).opsat || {}).adresse || '';
// Kan der sendes mail for klubben: gennem dens egen eller den fælles?
const kanKlubSende = async () => kanSende() || !!await klubAdresse();
// Kontoen, en udsendelse tæller med på (config/mailLoft.js). null = den fælles
async function konto({ nyhedsbrev = false } = {}) {
    const db = currentTenant(), { opsat } = await klubMail.hent(db);
    return opsat && (!nyhedsbrev || klubMail.maaNyhedsbrev(opsat)) ? klubMail.konto(db, opsat) : null;
}
// Sidste linje i en mail fra klubben: hvor havner et svar?
async function svarLinje(svarTil) {
    if (svarTil) return ` Svar til ${svarTil}.`;
    return await klubAdresse() ? '' : ' Mailen kan ikke besvares.';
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

module.exports = { send, proev, kanSende, kanKlubSende, klubAdresse, konto, svarLinje, egenKodeAfsender: () => !!noegle('MAIL_FROM_KODER'), egenNyhedsAfsender: () => !!noegle('MAIL_FROM_NYHEDER') };
