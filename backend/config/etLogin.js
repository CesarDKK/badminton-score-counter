// Ét login (klubstyring): medlemmet logger ind på Min side og åbner klubbens sider derfra.
// Ruterne: routes/minside.js (knappen) og routes/klubBrugere.js (giv adgang fra medlemmet).
//
//   - Adgangen ligger stadig på en bruger (club_admins). Min side åbner den kun, når den,
//     der har siden Brugere, har koblet brugeren til et medlem, OG loginnets bekræftede mail
//     er brugerens egen. Medlemmets eller familiens mail tæller ikke: den kan flere rette.
//   - Loginnet til Min side kan nulstilles med en mail. Derfor er siderne i LAASTE og
//     Børneattester lukkede derfra.
//   - Sessionen slutter, når Min side-loginnet gør det (log ud alle steder, ny kode), når
//     koblingen eller mailen ændres, eller når brugerens kode nulstilles.
//   - Login på club-login.html er uændret.
const { tolkRettigheder } = require('../middleware/klubAdminSession');

// Personoplysninger, penge og adgang for andre
const LAASTE = ['medlemmer', 'betaling', 'users'];

const ens = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const maaAabnes = (session) => !session.viaMinside;

// Brugeren, som Min side-loginnet { mail } må åbne, eller null
async function brugerFor(q, login) {
    const rk = await q('SELECT a.* FROM club_admins a JOIN medlem_brugere b ON b.bruger_id = a.id WHERE a.email = ?', [login.mail]);
    return rk.find(r => ens(r.email, login.mail)) || null;   // databasen ser "å" og "a" som ens
}

// Siderne delt i dem, der kan åbnes fra Min side, og dem, der ikke kan
function del(rettigheder, dele, udpeget) {
    const alle = require('./klubBrugere').siderFor(dele).map(s => s.key).filter(k => !rettigheder || rettigheder.includes(k));
    return {
        aabne: alle.filter(k => !LAASTE.includes(k)),
        laast: [...alle.filter(k => LAASTE.includes(k)), ...(udpeget && dele.includes('boerneattester') ? ['boerneattester'] : [])]
    };
}

async function adgang(q, login, dele) {
    const bruger = await brugerFor(q, login);
    if (!bruger) return null;
    const udpeget = (await q('SELECT 1 FROM boerneattest_adgang WHERE bruger_id = ?', [bruger.id])).length > 0;
    const sider = del(tolkRettigheder(bruger.page_permissions), dele, udpeget);
    return sider.aabne.length || sider.laast.length ? { bruger, ...sider } : null;
}

function token(a, login, klub) {
    // Hentes her: clubAdminAuth.js bruger selv klubAdminSession.js, som bruger denne fil
    const { generateClubAdminToken } = require('../middleware/clubAdminAuth');
    return generateClubAdminToken(a.bruger.id, a.bruger.username, klub, a.aabne, a.bruger.password_hash,
        { viaMinside: login.id, mv: login.version, laast: a.laast });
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

// Rettighederne fra Min side: "alle sider" bliver til en liste uden de låste,
// så backup og gendannelse også er lukket
function udenLaaste(rettigheder) {
    return (rettigheder || require('./klubBrugere').VALID_PAGE_KEYS).filter(k => !LAASTE.includes(k));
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

module.exports = { LAASTE, maaAabnes, brugerFor, del, adgang, token, sessionAfvist, udenLaaste, delesMail, brugernavn, _saetLoginOpslag };
