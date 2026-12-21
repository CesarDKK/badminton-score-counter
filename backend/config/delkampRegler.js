/**
 * Regler for hvad en tablet (adgangslink, rolle 'device') må gøre ved en
 * holdkamps delkamp via PUT /api/team-matches/:id/games/:gameId.
 *
 * Ruten tjekkede kun, om MÅL-banen var optaget — aldrig delkampens egen status.
 * En tablet med en forældet liste kunne derfor genåbne en færdigspillet delkamp
 * (status tilbage til 'active'/'pending') eller trække en delkamp, der var i
 * gang på en anden bane, over på sin egen. Admin (club_admin, super_admin og
 * demoens admin) må stadig rette alt — det er dér, en fejl rettes.
 *
 * Ren funktion (ingen database), så reglen kan unit-testes.
 */

// Er banen i gang? Samme definition som admin-dropdownen og ruten bruger for
// den delkamp, der optager mål-banen: der er talt point, vundet sæt eller uret
// er startet.
function banenErIGang(gs) {
    return !!gs && (
        gs.player1_score > 0 || gs.player2_score > 0 ||
        gs.player1_games > 0 || gs.player2_games > 0 ||
        gs.timer_seconds > 0
    );
}

function sammeBane(a, b) {
    if (a === null || a === undefined || a === '') return b === null || b === undefined || b === '';
    if (b === null || b === undefined || b === '') return false;
    return Number(a) === Number(b);
}

/**
 * @param {object} p
 * @param {boolean} p.erEnhed        kaldet kommer fra et adgangslink (role 'device')
 * @param {object}  p.delkamp        { status, court_number } som den står i databasen
 * @param {*}       p.status         ny status fra kaldet (undefined = uændret)
 * @param {*}       p.courtNumber    ny bane fra kaldet (undefined = uændret, null = frigiv)
 * @param {boolean} p.egenBaneIGang  delkampens NUVÆRENDE bane er i gang (se banenErIGang)
 * @returns {string|null} dansk fejltekst til et 409-svar, eller null hvis det er tilladt
 */
function delkampAendringAfvist({ erEnhed, delkamp, status, courtNumber, egenBaneIGang }) {
    if (!erEnhed || !delkamp) return null;

    const flytter = courtNumber !== undefined && !sammeBane(courtNumber, delkamp.court_number);

    if (delkamp.status === 'finished') {
        if (status === 'active' || status === 'pending') {
            return 'Delkampen er allerede færdigspillet og kan ikke genåbnes fra tabletten. Det kan admin gøre under Holdkamp.';
        }
        if (flytter) {
            return 'Delkampen er allerede færdigspillet og kan ikke flyttes til en bane. Vælg en anden delkamp.';
        }
        return null;
    }

    // Spilles allerede på en anden bane, og dér er der talt point: en anden
    // tablet må ikke trække den over til sig (frigivelse = null er tabletten på
    // banens egen "Ryd banen", som skal kunne slippe delkampen igen).
    if (delkamp.status === 'active' && delkamp.court_number !== null && delkamp.court_number !== undefined
        && courtNumber !== undefined && courtNumber !== null && flytter && egenBaneIGang) {
        return `Delkampen spilles allerede på bane ${delkamp.court_number}. Vælg en anden delkamp, eller lad admin flytte den.`;
    }

    return null;
}

/**
 * En QR-telefon (session fra TV'ets QR-kode) må tælle en holdkamps delkamp,
 * men kun på sin egen bane: tildele en ventende delkamp til banen, rette navne,
 * melde resultatet og frigive den igen. Ikke røre en delkamp på en anden bane
 * eller flytte en til en anden bane. Reglerne for tablets (delkampAendringAfvist)
 * gælder oveni.
 *
 * @param {object} p
 * @param {number|null} p.egenBane   banen QR-sessionen hører til (null = ukendt)
 * @param {object}  p.delkamp        { status, court_number } som den står i databasen
 * @param {*}       p.courtNumber    ny bane fra kaldet (undefined = uændret, null = frigiv)
 * @returns {string|null} dansk fejltekst til et 403-svar, eller null hvis det er tilladt
 */
function qrDelkampAfvist({ egenBane, delkamp, courtNumber }) {
    if (!egenBane) return 'QR-koden er ikke knyttet til en bane';
    const paaBane = delkamp && delkamp.court_number !== null && delkamp.court_number !== undefined;
    if (paaBane && !sammeBane(delkamp.court_number, egenBane)) {
        return `Delkampen er tildelt bane ${delkamp.court_number} — QR-koden gælder bane ${egenBane}`;
    }
    if (courtNumber !== undefined && courtNumber !== null && !sammeBane(courtNumber, egenBane)) {
        return 'QR-koden gælder en anden bane';
    }
    // Frigivelse (null) giver kun mening for en delkamp på banen
    if (courtNumber === null && !paaBane) return 'Delkampen er ikke tildelt denne bane';
    return null;
}

/**
 * Er en tablet bundet til en forkert delkamp? Samme sag som turneringernes nr. 105
 * (config/turneringEnhed.js): admin taster W.O. for HS1 og sætter HS2 på banen.
 * En tablet, der stadig var bundet til HS1, tæller HS2 og meldte så HS2's sæt ind
 * på HS1. Resultat, navne og frigivelse fra en tablet gælder derfor kun en
 * delkamp, der er i gang på en bane — og tablettens egen, når den kendes.
 * En tildeling (courtNumber er en bane) har sine egne regler ovenfor.
 *
 * @param {object}  p.delkamp      { status, court_number } fra databasen
 * @param {*}       p.courtNumber  ny bane fra kaldet (undefined = uændret, null = frigiv)
 * @param {*}       p.status       ny status fra kaldet
 * @param {number|null} p.bane     tablettens egen bane (null = ukendt, fri navigation)
 * @param {boolean} p.baneAfgjort  står delkampens bane med en afgjort kamp?
 * @returns {string|null} grunden til, at intet ændres — eller null (tilladt)
 */
function forkertDelkamp({ delkamp, courtNumber, status, bane, baneAfgjort }) {
    if (courtNumber !== undefined && courtNumber !== null) return null;
    if (delkamp.status !== 'active' || delkamp.court_number === null || delkamp.court_number === undefined) {
        return 'delkampen er ikke i gang på en bane';
    }
    if (bane && !sammeBane(delkamp.court_number, bane)) return `delkampen står på bane ${delkamp.court_number}`;
    if (!bane && status === 'finished' && !baneAfgjort) return `kampen på bane ${delkamp.court_number} er ikke slut`;
    return null;
}

module.exports = { banenErIGang, delkampAendringAfvist, forkertDelkamp, qrDelkampAfvist, sammeBane };
