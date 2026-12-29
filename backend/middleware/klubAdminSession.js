const crypto = require('crypto');

// Klub-admin-sessioner følger brugeren i databasen, ikke kun JWT'en.
//
// JWT'en gælder 24 timer, og før blev kun signaturen tjekket: en slettet admin,
// en admin hvis adgangskode var skiftet (fx fordi den var lækket), og en admin
// hvis side-rettigheder var indskrænket, beholdt sin adgang, til JWT'en udløb.
//
// Nu bærer tokenet et fingeraftryk af adgangskode-hashen (pv), og ved hver
// forespørgsel slås admin'en op: findes rækken ikke, eller er adgangskoden
// skiftet, afvises tokenet; side-rettighederne tages fra databasen.

// Kort, envejs fingeraftryk af bcrypt-hashen — afslører intet om adgangskoden
const kodeAftryk = (hash) => crypto.createHash('sha256').update(String(hash)).digest('base64url').slice(0, 16);

// Opslaget i klubbens database; kan udskiftes i tests
let hentKlubAdmin = async (id) => {
    const { queryOne } = require('../config/database');
    // SELECT *: virker også i det øjeblik, før migration 063 har tilføjet must_change_password
    return queryOne('SELECT * FROM club_admins WHERE id = ?', [id]);
};
function _saetKlubAdminOpslag(fn) { hentKlubAdmin = fn; }

// null = alle sider; ellers listen af side-nøgler (samme tolkning som ved login)
function tolkRettigheder(raa) {
    if (!raa) return null;
    try {
        const liste = typeof raa === 'string' ? JSON.parse(raa) : raa;
        return Array.isArray(liste) ? liste : null;
    } catch {
        return null;
    }
}

// Gælder klub-admin-tokenet stadig? Returnerer en fejltekst, ellers null — og
// sætter decoded.permissions til de aktuelle rettigheder fra databasen.
//
// En bruger med en midlertidig kode (oprettet eller nulstillet på siden Brugere)
// må kun vælge sin egen kode: alt andet afvises, til det er sket. Kun
// PUT /api/club-admin/password kalder med { tilladKodeskift: true }.
async function klubAdminAfvist(decoded, { tilladKodeskift = false } = {}) {
    // Super-admin inde i klubben ("Åbn klubbens admin", config/superAdgang.js):
    // ingen række i club_admins — sessionen følger super-admin-brugeren, med fuld adgang
    if (decoded.superAdgang) {
        // Hentes her: superAdminAuth.js bruger selv kodeAftryk herfra
        const { superAdminAfvist } = require('./superAdminAuth');
        const fejl = await superAdminAfvist({ id: decoded.superId, pv: decoded.pv });
        if (fejl) return fejl;
        decoded.permissions = null;
        return null;
    }
    const row = decoded.id ? await hentKlubAdmin(decoded.id) : null;
    if (!row) return 'Brugeren findes ikke længere — log ind igen';
    if (!decoded.pv || decoded.pv !== kodeAftryk(row.password_hash)) return 'Adgangskoden er ændret — log ind igen';
    // Åbnet fra Min side (config/etLogin.js): følger også loginnet dér, og siderne med
    // personoplysninger er lukkede, til den ekstra kode er skrevet. En startkode, der ikke
    // er brugt, stopper kun login på club-login.html.
    if (decoded.viaMinside) {
        const et = require('../config/etLogin');
        const fejl = await et.sessionAfvist(decoded, row);
        if (fejl) return fejl;
        const alle = tolkRettigheder(row.page_permissions);
        decoded.permissions = decoded.ekstra ? alle : et.udenLaaste(alle);
        return null;
    }
    if (row.must_change_password && !tilladKodeskift) return 'Du skal vælge din egen adgangskode — log ind igen';
    decoded.permissions = tolkRettigheder(row.page_permissions);
    return null;
}

module.exports = { kodeAftryk, tolkRettigheder, klubAdminAfvist, _saetKlubAdminOpslag };
