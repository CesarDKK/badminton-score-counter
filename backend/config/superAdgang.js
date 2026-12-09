const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// "Åbn klubbens admin" fra super-admin: super-admin kan altid komme ind i en
// klub — også når klubben ikke har nogen brugere tilbage, eller ingen kan huske
// deres kode. Der er INGEN bruger i klubben: klubben kan hverken se, slette
// eller ændre adgangen (Jesper 2026-12-09). Adgangen logges ikke.
//
// Flowet: super-admin (admin.-adressen) beder om en engangskode, der gælder 60 s
// og kun til den ene klub. Den åbnes i en ny fane på klubbens adresse
// (club-login.html#super=<kode> — i #-delen, så den aldrig når en serverlog), og
// klubbens login-side bytter den til et klub-token med fuld adgang i 4 timer.
//
// Tokenet er et club_admin-token (så alt i klubben virker som for en klubbens
// admin med fuld adgang) med superAdgang: true. Det følger super-admin-brugeren
// i master-databasen (superId + aftryk af super-admin'ens adgangskode): skifter
// super-admin kode eller slettes, slutter sessionen med det samme
// (klubAdminSession.js). Det kan ikke fornyes ud over de 4 timer
// (middleware/sessionForny.js) og kan ikke skifte adgangskode i klubben.

const KODE_GYLDIG_MS = 60 * 1000;
const SESSION_SEK = 4 * 3600;
const MAKS_KODER = 200;

// Kun et hash af koden gemmes — i hukommelsen (én backend-proces). En genstart
// inden for de 60 s kræver bare, at man trykker igen.
const koder = new Map();
const hash = (kode) => crypto.createHash('sha256').update(kode).digest('base64url');

function ryd(nu) {
    for (const [h, e] of koder) if (e.udloeber <= nu) koder.delete(h);
}

// superAdmin: req.superAdmin (det afkodede super-admin-token: id, username, pv)
function lavKode(superAdmin, subdomain, nu = Date.now()) {
    ryd(nu);
    if (koder.size >= MAKS_KODER) koder.delete(koder.keys().next().value);
    const kode = crypto.randomBytes(24).toString('base64url');
    koder.set(hash(kode), {
        superId: superAdmin.id,
        username: superAdmin.username,
        pv: superAdmin.pv,
        subdomain,
        udloeber: nu + KODE_GYLDIG_MS
    });
    return kode;
}

// Koden kan bruges én gang — også et forsøg på en forkert klub bruger den op
function indloes(kode, subdomain, nu = Date.now()) {
    if (typeof kode !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(kode)) return null;
    const h = hash(kode);
    const e = koder.get(h);
    koder.delete(h);
    if (!e || e.udloeber <= nu || !subdomain || e.subdomain !== subdomain) return null;
    return e;
}

function lavToken(e) {
    return jwt.sign(
        {
            role: 'club_admin', superAdgang: true, superId: e.superId, username: e.username,
            clubSubdomain: e.subdomain, permissions: null, pv: e.pv
        },
        process.env.JWT_SECRET,
        { expiresIn: SESSION_SEK }
    );
}

module.exports = { lavKode, indloes, lavToken, KODE_GYLDIG_MS, SESSION_SEK, _koder: koder };
