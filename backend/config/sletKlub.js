// Sletning af en klub i to trin. Først markeres den: clubs.slettes_at = om 30 dage. Klubben er
// lukket (den skal være deaktiveret), men databasen er urørt, og sletningen kan fortrydes i
// super-admin. Når fristen er gået, sletter natjobbet (scheduler.js slettetOprydning) den
// endeligt — eller super-admin gør det selv før.
//
// Efter den endelige sletning ligger klubbens backups til side i 60 dage (slettedeKlubber.js).
const masterDb = require('./masterDatabase');
const klubNavn = require('./klubNavn');
const klubOpslag = require('./klubOpslag');
const slettedeKlubber = require('./slettedeKlubber');

const FORTRYD_DAGE = 30;

async function marker(id) {
    await masterDb.query(
        `UPDATE clubs SET slettes_at = NOW() + INTERVAL ${FORTRYD_DAGE} DAY WHERE id = ? AND is_active = 0 AND slettes_at IS NULL`, [id]);
    klubOpslag.glemKlubber();
    const r = await masterDb.queryOne('SELECT slettes_at FROM clubs WHERE id = ?', [id]);
    return r ? r.slettes_at : null;
}

async function fortryd(id) {
    const r = await masterDb.query('UPDATE clubs SET slettes_at = NULL WHERE id = ? AND slettes_at IS NOT NULL', [id]);
    return r.affectedRows > 0;
}

/** Sletter databasen og klubben. club: { id, name, subdomain, db_name, created_at } */
async function endeligt(club) {
    // Databasen droppes kun, når den er klubbens egen — aldrig en systemdatabase
    // (master, demoen, football, MySQL's egne). Så fjernes klubben kun fra
    // listen, og svaret siger det. (To klubber kan ikke dele database:
    // clubs.db_name er unik.)
    const bevar = klubNavn.erBeskyttetDatabase(club.db_name);
    if (bevar) {
        console.warn(`⚠ Slet klub ${club.name}: databasen ${club.db_name} er en systemdatabase og slettes ikke`);
    } else {
        // Drop klub-databasen (appens egen bruger ejer klubbernes databaser)
        const adminConn = await masterDb.createAdminConnection();
        try {
            await adminConn.execute(`DROP DATABASE IF EXISTS \`${club.db_name}\``);
        } finally {
            await adminConn.end();
        }
    }

    // Fjern klub fra master
    await masterDb.query('DELETE FROM clubs WHERE id = ?', [club.id]);
    klubOpslag.glemKlubber();
    // Klubbens egen mailopsætning (med adgangskode): en ny klub med samme navn må ikke arve den
    await require('./klubMail').fjern(club.db_name);

    // Klubbens automatiske backups og upload-mappe flyttes til side (nr. 57),
    // så en ny klub med samme subdomæne ikke arver dem. Intet slettes: en
    // klub, der blev slettet ved en fejl, kan reddes fra backupperne.
    // En systemdatabase (bevar) har ikke sine egne mapper — de røres ikke.
    let filerFlyttet = null;
    if (!bevar) {
        try {
            filerFlyttet = slettedeKlubber.flytTilSide(club);
            if (filerFlyttet) console.log(`✓ Slet klub ${club.name}: backups og billeder flyttet til ${filerFlyttet}`);
        } catch (e) {
            console.error(`✗ Slet klub ${club.name}: backups og billeder kunne ikke flyttes til side:`, e.message);
        }
    }
    return { databaseBevaret: bevar ? club.db_name : null, filerFlyttet };
}

/** Natjobbet: klubber, hvis frist er gået. En fejl på én stopper ikke de næste. */
async function sletUdloebne(log = console) {
    const slettet = [];
    const klubber = await masterDb.query(
        `SELECT id, name, subdomain, db_name, created_at, is_active, slettes_at FROM clubs
          WHERE is_active = 0 AND slettes_at IS NOT NULL AND slettes_at <= NOW()`);
    for (const club of klubber) {
        // Værn: rækken selv skal sige, at klubben er lukket og markeret
        if (club.is_active !== 0 || !club.slettes_at) continue;
        try {
            await endeligt(club);
            log.log(`🧹 Klubben ${club.name} er slettet: fristen på ${FORTRYD_DAGE} dage er gået`);
            slettet.push(club.db_name);
        } catch (e) {
            log.error(`❌ Klubben ${club.name} kunne ikke slettes:`, e.message);
        }
    }
    return slettet;
}

module.exports = { marker, fortryd, endeligt, sletUdloebne, FORTRYD_DAGE };
