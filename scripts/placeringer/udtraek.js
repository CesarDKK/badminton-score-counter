#!/usr/bin/env node
/**
 * Udtræk fra kommandolinjen: en klubs 1., 2. og 3. pladser i en periode —
 * individuelle turneringer og holdturneringen — skrevet til et Excel-ark.
 * Det samme udtræk findes i super-admin under "Placeringer"; begge bruger
 * stats/backend/placeringer.js. Se docs/placeringer-udtraek.md.
 *
 *   (cd stats/backend && npm install)
 *   node scripts/placeringer/udtraek.js --klub 1095 --navn Lyngby --fra 2026-08-01 [--til 2026-12-16]
 *
 * Valgfrit: --ud <fil.xlsx>, --kun individuelt|hold
 *
 * Det hentede lægges i scripts/placeringer/data/ (ikke i git — det er navne på
 * spillere), så en ny kørsel kun henter det, der mangler.
 */
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, 'data');
process.env.PLACERINGER_DIR = process.env.PLACERINGER_DIR || path.join(DATA, 'turneringer');
process.env.CACHE_DIR = process.env.CACHE_DIR || path.join(DATA, 'hold');
const placeringer = require(path.join(__dirname, '..', '..', 'stats', 'backend', 'placeringer'));

const arg = (navn, std) => { const i = process.argv.indexOf('--' + navn); return i > 0 ? process.argv[i + 1] : std; };
const klubId = arg('klub'), klubNavn = arg('navn'), fra = arg('fra'), til = arg('til', new Date().toISOString().slice(0, 10));
if (!/^\d+$/.test(klubId || '') || !klubNavn || placeringer.periodeFejl(fra, til)) {
    console.error('Brug: node udtraek.js --klub <id> --navn <klubnavn> --fra ÅÅÅÅ-MM-DD [--til ÅÅÅÅ-MM-DD] [--ud fil.xlsx] [--kun individuelt|hold]');
    if (fra) console.error(placeringer.periodeFejl(fra, til));
    process.exit(1);
}

(async () => {
    let sidst = '';
    const r = await placeringer.koer({
        klubId, klubNavn, fra, til, kun: arg('kun', ''),
        onProgress: ({ fase, faerdig, total }) => {
            const linje = `${fase}${total ? ` ${faerdig}/${total}` : ''}`;
            if (linje !== sidst && (!total || faerdig === total || faerdig % 10 === 0)) console.log(sidst = linje);
        }
    });
    const ud = arg('ud', path.join(DATA, placeringer.filnavn(r)));
    fs.mkdirSync(path.dirname(ud), { recursive: true });
    fs.writeFileSync(ud, await placeringer.excel(r));
    console.log(`\nIndividuelle placeringer: ${r.pladser.length} (ikke afgjort: ${r.uafgjort.length})${r.hold ? ` · hold i top 3 i afsluttede puljer: ${r.hold.length}` : ''}`);
    if (r.antal && r.antal.fejlede) console.log(`${r.antal.fejlede} turneringer kunne ikke hentes — kør igen for at prøve dem.`);
    console.log('Skrevet til ' + ud);
})().catch((e) => { console.error('Udtrækket stoppede: ' + (e && e.message ? e.message : e)); process.exit(1); });
