// Ét login (klubstyring): medlemmet logger ind på Min side og åbner klubbens sider derfra.
// Ruterne: routes/minside.js (knappen) og routes/klubBrugere.js (giv adgang fra medlemmet).
//
//   - Adgangen ligger stadig på en bruger (club_admins). Min side åbner den kun, når den,
//     der har siden Brugere, har koblet brugeren til et medlem, OG loginnets bekræftede mail
//     er brugerens egen. Medlemmets eller familiens mail tæller ikke: den kan flere rette.
//   - Mail og adgangskode er nok til alle de sider, klubben har givet (Jesper 2026-12-29:
//     ingen to-faktor). Den, der har mailen, kan altså også nulstille sig ind.
//   - Sessionen slutter, når Min side-loginnet gør det (log ud alle steder, ny kode), når
//     koblingen eller mailen ændres, eller når brugerens kode nulstilles.
//   - Login på club-login.html er uændret.
const { tolkRettigheder } = require('../middleware/klubAdminSession');

const ens = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Brugeren, som Min side-loginnet { mail } må åbne, eller null
async function brugerFor(q, login) {
    const rk = await q('SELECT a.* FROM club_admins a JOIN medlem_brugere b ON b.bruger_id = a.id WHERE a.email = ?', [login.mail]);
    return rk.find(r => ens(r.email, login.mail)) || null;   // databasen ser "å" og "a" som ens
}

// → { bruger } eller null, når der ikke er nogen side at åbne
async function adgang(q, login, dele) {
    const bruger = await brugerFor(q, login);
    if (!bruger) return null;
    const udpeget = (await q('SELECT 1 FROM boerneattest_adgang WHERE bruger_id = ?', [bruger.id])).length > 0;
    const rettigheder = tolkRettigheder(bruger.page_permissions);
    const sider = require('./klubBrugere').siderFor(dele).some(s => !rettigheder || rettigheder.includes(s.key));
    return sider || (udpeget && dele.includes('boerneattester')) ? { bruger } : null;
}

function token(a, login, klub) {
    // Hentes her: clubAdminAuth.js bruger selv klubAdminSession.js, som bruger denne fil
    const { generateClubAdminToken } = require('../middleware/clubAdminAuth');
    return generateClubAdminToken(a.bruger.id, a.bruger.username, klub, tolkRettigheder(a.bruger.page_permissions), a.bruger.password_hash,
        { viaMinside: login.id, mv: login.version });
}

// Kaldes ved hvert kald med en session fra Min side (klubAdminSession.js)
let hentLogin = async (session) => {
    const { queryOne } = require('./database');
    return queryOne(`SELECT l.mail, l.version FROM medlem_logins l JOIN medlem_brugere b ON b.bruger_id = ? WHERE l.id = ?`, [session.id, session.viaMinside]);
};
const _saetLoginOpslag = (fn) => { hentLogin = fn; };

async function sessionAfvist(session, bruger) {
    const l = await hentLogin(session);
    return l && l.version === session.mv && ens(l.mail, bruger.email) ? null : 'Åbn klubbens sider fra Min side igen';
}

// Hvem ellers bruger mailen? → { barn } når personen er under 18, eller { andre: [navn] }.
// Mailen åbner klubbens sider, så den skal være personens egen.
const fornavn = (n) => String(n || '').trim().split(/\s+/)[0].toLowerCase();
function delesMail(person, { medlemmer = [], kontakter = [], logins = [] }) {
    const navne = [...medlemmer.filter(m => m.id !== person.id && !m.under18).map(m => `${m.fornavn} ${m.efternavn}`.trim()),
        ...[...kontakter, ...logins].map(k => k.navn).filter(n => n && fornavn(n) !== fornavn(person.fornavn))];
    const andre = [...new Set(navne)];
    return { andre, stop: !!person.under18 && andre.length > 0 };
}

// "Lærke Holm Ågård" → laerke.aagaard; optaget får et tal
function brugernavn(person, optagne) {
    const ren = (s) => String(s || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
        .normalize('NFD').replace(/[^a-z0-9 -]/g, '').trim();
    const foerste = ren(person.fornavn).split(/\s+/)[0], sidste = ren(person.efternavn).split(/\s+/).pop();
    const navn = [foerste, sidste].filter(Boolean).join('.').slice(0, 90);
    const grund = navn.length < 2 ? 'medlem' : navn;
    const har = new Set(optagne.map(o => String(o).toLowerCase()));
    let ud = grund;
    for (let i = 2; har.has(ud); i++) ud = grund + i;
    return ud;
}

module.exports = { brugerFor, adgang, token, sessionAfvist, delesMail, brugernavn, _saetLoginOpslag };
