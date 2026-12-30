// Word, Excel og PowerPoint i Dokumenter vises som en PDF, som tjenesten office-visning laver
// (office/server.py). PDF'en gemmes ved siden af filen som <lager>.pdf, så den kun laves én gang,
// og følger filen: slettes den, slettes kopien. Kopier, der ikke er set i 30 dage, ryddes om
// natten og laves igen ved behov.
const fs = require('fs/promises');
const path = require('path');

const LOFT_MS = 85 * 1000;   // lidt under nginx' 90 s; tjenesten selv giver op før
const KOPI_DAGE = 30;
const HENT = 'Hent den, og åbn den på din computer eller telefon.';
const fejl = (status, tekst) => Object.assign(new Error(tekst), { status });

const igang = new Map();     // sti → Promise: to, der åbner samme fil, venter på den samme
const umulige = new Set();   // filer, der ikke kan laves om: prøves først igen efter en genstart

async function lav(kilde, kopi, endelse) {
    let r;
    try {
        r = await fetch(`${process.env.OFFICE_URL || 'http://office-visning:8000'}/pdf`, {
            method: 'POST', headers: { 'X-Endelse': endelse }, body: await fs.readFile(kilde), signal: AbortSignal.timeout(LOFT_MS)
        });
        if (r.status === 422) {
            if (umulige.size > 1000) umulige.clear();
            umulige.add(kopi);
        }
        if (r.ok) {
            const pdf = Buffer.from(await r.arrayBuffer());
            await fs.writeFile(`${kopi}.ny`, pdf);
            await fs.rename(`${kopi}.ny`, kopi);
            // Filen kan være slettet for altid imens
            await fs.access(kilde).catch(async (e) => { await fs.rm(kopi, { force: true }); throw e; });
            return;
        }
    } catch (e) {
        await fs.rm(`${kopi}.ny`, { force: true }).catch(() => {});
        if (e.code === 'ENOENT') throw fejl(404, 'Filen findes ikke længere');
        console.error('Office-visning:', e.name, e.code || '');
        throw fejl(503, `Filen kan ikke vises lige nu. ${HENT}`);
    }
    if (r.status === 422) throw fejl(422, `Filen er for stor eller kan ikke læses her. ${HENT}`);
    throw fejl(503, r.status === 503 ? `Der vises mange filer lige nu. Prøv igen om lidt, eller hent filen.` : `Filen kan ikke vises lige nu. ${HENT}`);
}

/** Sørger for, at PDF'en findes i mappen. → dens filnavn */
async function pdfAf(mappe, lager, endelse) {
    const navn = `${lager}.pdf`, kopi = path.join(mappe, navn), nu = new Date();
    if (umulige.has(kopi)) throw fejl(422, `Filen er for stor eller kan ikke læses her. ${HENT}`);
    // Tiden på kopien er, hvornår den sidst er set
    try { await fs.utimes(kopi, nu, nu); return navn; } catch { /* ikke lavet endnu */ }
    if (!igang.has(kopi)) igang.set(kopi, lav(path.join(mappe, lager), kopi, endelse).finally(() => igang.delete(kopi)));
    await igang.get(kopi);
    return navn;
}

module.exports = { pdfAf, KOPI_DAGE };
