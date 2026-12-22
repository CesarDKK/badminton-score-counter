// Browsernes meldinger om indhold, som CSP'en ville stoppe (nginx-app-csp.conf).
//
// Adressen er åben for alle, så meldingerne er kun et fingerpeg: de tælles sammen pr.
// slags i master-databasen, højst MAKS slags, og vises som ren tekst i super-admin.
// Der gemmes ingen IP-adresse, browser eller klub, og adresser renses for alt, der kan
// være en nøgle (adgangslinks, delte kalendere, ?token=…).

const crypto = require('crypto');

const MAKS = 200;               // forskellige slags meldinger, der gemmes
const GEM_MS = 30 * 1000;
const BEHOLD_DAGE = 60;

const kort = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

// Stien uden spørgsmålsdel; led, der kan være en nøgle, erstattes
function renSti(sti) {
    return sti.split('/').map(led => (led.length > 40 || (led.length > 12 && !/\.\w{2,5}$/.test(led) && !/^[a-z-]+$/.test(led)) ? '…' : led)).join('/').slice(0, 120);
}

// Siden, det skete på: admin/statistik/football står for sig, klubberne under ét
function side(adresse) {
    let u;
    try { u = new URL(adresse); } catch { return null; }
    const vaert = u.hostname;
    const foerste = vaert.split('.')[0];
    const football = vaert === 'footballapp.dk' || vaert.endsWith('.footballapp.dk');
    const navn = ['admin', 'statistik'].includes(foerste) ? foerste
        : football ? (vaert === 'footballapp.dk' ? 'football-forside' : 'football')
        : vaert === process.env.APP_DOMAIN ? 'forside' : 'app';
    return `${navn} ${renSti(u.pathname)}`;
}

function kilde(v) {
    const s = kort(v, 500);
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) return s.slice(0, 60);      // inline, eval, data …
    try {
        const u = new URL(s);
        return /^https?:$|^wss?:$/.test(u.protocol) ? (u.origin + renSti(u.pathname)).slice(0, 200) : u.protocol;
    } catch { return s.split(':')[0].slice(0, 20); }
}

// Støj, der ikke kommer fra vores egne sider: udvidelser i den besøgendes browser, og
// de scripts, Cloudflare selv sætter ind nederst i HTML-sider — bot-tjekket (det ene har
// et nyt nummer ved hver visning, så hver visning blev en ny linje) og Web Analytics
const UDVIDELSE = /^(chrome|moz|safari|safari-web|ms-browser)-extension/i;
const CLOUDFLARE = /^\s*(\(function\(\)\{function c\(\)\{var b=a\.con|window\.__CF\$cv\$params=)/;
const CLOUDFLARE_MAALING = /^https:\/\/(static\.)?cloudflareinsights\.com(\/|$)/i;

/** En melding fra en browser → { side, direktiv, kilde, proeve }, eller null */
function tolk(krop) {
    const r = krop && typeof krop === 'object' ? krop['csp-report'] : null;
    if (!r || typeof r !== 'object') return null;
    const sted = side(kort(r['document-uri'], 1000));
    const direktiv = kort(r['effective-directive'] || r['violated-directive'], 200).split(' ')[0];
    if (!sted || !/^[a-z-]{3,40}$/.test(direktiv)) return null;
    const proeve = kort(r['script-sample'], 40);
    if (UDVIDELSE.test(kort(r['blocked-uri'], 60)) || UDVIDELSE.test(kort(r['source-file'], 60)) || CLOUDFLARE.test(proeve)
        || CLOUDFLARE_MAALING.test(kort(r['blocked-uri'], 100))) return null;
    return { side: sted, direktiv, kilde: kilde(r['blocked-uri']) || 'ukendt', proeve };
}

const noegle = (m) => crypto.createHash('sha256').update(JSON.stringify([m.side, m.direktiv, m.kilde, m.proeve])).digest('hex');

function lav(db, { log = console } = {}) {
    const venter = new Map();          // nøgle → { m, antal }
    let ur = null;

    async function gem() {
        ur = null;
        const nu = [...venter];
        venter.clear();
        try {
            const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM csp_meldinger');
            let plads = MAKS - n;
            for (const [k, { m, antal }] of nu) {
                const r = await db.query('UPDATE csp_meldinger SET antal = antal + ?, senest = UTC_TIMESTAMP() WHERE noegle = ?', [antal, k]);
                if (r.affectedRows || plads <= 0) continue;
                plads--;
                await db.query(
                    `INSERT INTO csp_meldinger (noegle, side, direktiv, kilde, proeve, antal, foerst, senest)
                     VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
                    [k, m.side, m.direktiv, m.kilde, m.proeve, antal]);
            }
            await db.query('DELETE FROM csp_meldinger WHERE senest < UTC_TIMESTAMP() - INTERVAL ? DAY', [String(BEHOLD_DAGE)]);
        } catch (e) { log.error('✗ CSP-meldinger kunne ikke gemmes:', e.message); }
    }

    function modtag(krop) {
        const m = tolk(krop);
        if (!m) return false;
        const k = noegle(m);
        const p = venter.get(k);
        if (p) p.antal++;
        else if (venter.size < MAKS) venter.set(k, { m, antal: 1 });
        else return false;
        if (!ur) { ur = setTimeout(gem, GEM_MS); ur.unref(); }
        return true;
    }

    return {
        modtag, gem,
        liste: () => db.query('SELECT side, direktiv, kilde, proeve, antal, foerst, senest FROM csp_meldinger ORDER BY senest DESC'),
        ryd: () => { venter.clear(); return db.query('DELETE FROM csp_meldinger'); }
    };
}

const SKEMA = `CREATE TABLE IF NOT EXISTS csp_meldinger (
    noegle CHAR(64) PRIMARY KEY,
    side VARCHAR(160) NOT NULL,
    direktiv VARCHAR(40) NOT NULL,
    kilde VARCHAR(220) NOT NULL,
    proeve VARCHAR(40) NOT NULL DEFAULT '',
    antal INT UNSIGNED NOT NULL DEFAULT 1,
    foerst DATETIME NOT NULL,
    senest DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let faelles = null;
const cspRapport = () => (faelles = faelles || lav(require('./masterDatabase')));

module.exports = { lav, tolk, side, SKEMA, MAKS, cspRapport };
