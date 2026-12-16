/**
 * Individuelle turneringer hos badmintonplayer.dk: læser sæsonplanen og en
 * kategoris kampe, og udleder 1., 2. og 3. pladsen.
 *
 * Bruges af udtrækket af placeringer (scripts/placeringer). Rene funktioner —
 * ingen kald opstrøms herfra.
 */
const P = require('./parse');
const { decodeEntities } = require('./badmintonplayer');

const ren = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/[ ‑]/g, (c) => (c === '‑' ? '-' : ' ')).replace(/\s+/g, ' ').trim();

/** Sæsonplanen → turneringer og antallet af sider. */
function parseSeasonPlan(html) {
    const turneringer = [];
    const re = /<tr class='row[^']*' onclick='return SelectTournament\((\d+), (\d+)\);'\s*>([\s\S]*?)(?=<tr class='(?:row|grouphdr|tablehdr)|<\/table>\s*(?:<br|<div|$))/g;
    let m;
    while ((m = re.exec(html))) {
        const celle = (k) => ren((new RegExp(`<td class='${k}'>([\\s\\S]*?)</td>`).exec(m[3]) || [])[1]);
        turneringer.push({ turneringId: m[1], klasseId: m[2], titel: celle('title'), uge: celle('week') });
    }
    const sider = [...html.matchAll(/SeasonPlan\.ShowPage\((\d+)\)/g)].map((x) => Number(x[1]));
    return { turneringer, sider: sider.length ? Math.max(...sider) + 1 : 1 };
}

/** "lø 28-11-2026 til on 02-12-2026" → { fra: '2026-11-28', til: '2026-12-02' } */
function datoer(tekst) {
    const alle = [...String(tekst || '').matchAll(/(\d{2})-(\d{2})-(\d{4})/g)].map((d) => `${d[3]}-${d[2]}-${d[1]}`);
    return { fra: alle[0] || '', til: alle[alle.length - 1] || '' };
}

/** Turneringens hoved og dens rækker (ClassInfo i svaret på en kategoris kampe). */
function parseClassInfo(html) {
    const felt = (navn) => ren((new RegExp(`<td class='label'[^>]*>${navn}:(?:&nbsp;)?</td><td>([\\s\\S]*?)</td>`).exec(html) || [])[1]);
    const titel = ren((/<h2>([\s\S]*?)<\/h2>/.exec(html) || [])[1]).replace(/^\d{2}-\d{2}-\d{4}\s*/, '');
    const klasser = [...html.matchAll(/<option value="(\d+)"([^>]*)>([\s\S]*?)<\/option>/g)]
        .map((o) => ({ id: o[1], navn: ren(o[3]), valgt: /selected/.test(o[2]) }));
    return { titel, nummer: felt('Turneringsnummer'), ...datoer(felt('Dato')), klasser };
}

/** Én side af en kamp: "(3/4) <a …#123>Navn</a>, Klub<br />" pr. spiller. */
const udenSeedning = (navn) => String(navn || '').replace(/^\(\d+(?:\/\d+)?\)\s*/, '');

function parseSide(celle) {
    const spillere = [];
    for (const del of celle.split(/<br\s*\/?>/i)) {
        const a = /<a\b[^>]*VisSpiller\/#(\d+)[^>]*>([\s\S]*?)<\/a>([\s\S]*)/i.exec(del);
        if (a) spillere.push({ id: a[1], navn: udenSeedning(ren(a[2])), klub: ren(a[3]).replace(/^,\s*/, '') });
        else if (ren(del)) spillere.push({ id: '', navn: ren(del).replace(/^\([^)]*\)\s*/, ''), klub: '' });
    }
    return spillere;
}

/**
 * En kategoris kampe → klubberne i rækken, rækkens kategorier og runderne.
 * Runden er overskriften over kampene ("Finale", "Semifinaler", "Pulje 1" …).
 */
function parseEvent(html) {
    const valg = /<select[\s\S]*?<\/select>/.exec(html);
    const klubber = valg ? [...valg[0].matchAll(/<option value="(\d+)"[^>]*>([\s\S]*?)<\/option>/g)]
        .filter((o) => o[1] !== '0').map((o) => ({ id: o[1], navn: ren(o[2]) })) : [];

    const events = [];
    let valgt = '';
    for (const t of html.matchAll(/<div class='(smallTab(?:Selected)?)'><a href='#' onclick="return TournamentResults\.SelectEvent\('\d+','(\d+)','0','0','0','0','0'\);">([\s\S]*?)<\/a>/g)) {
        if (!events.some((e) => e.id === t[2])) events.push({ id: t[2], navn: ren(t[3]) });
        if (t[1] === 'smallTabSelected') valgt = t[2];
    }

    const runder = [];
    const liste = /<table class='matchlist'>([\s\S]*?)<\/table>/.exec(html);
    for (const raekke of liste ? P.extractRows(liste[1]) : []) {
        if (/class='headrow'/.test(raekke.slice(0, 40)) || /^\s*<td colspan='6'/.test(raekke)) {
            const navn = ren(raekke.replace(/<a\b[\s\S]*?<\/a>/g, '')).replace(/\s*-\s*$/, '');
            runder.push({ navn, kampe: [] });
            continue;
        }
        const celler = [...raekke.matchAll(/<td class='([^']*)'>([\s\S]*?)<\/td>/g)].map((c) => ({ klasse: c[1], indhold: c[2] }));
        const sider = celler.filter((c) => /\bplayer\b/.test(c.klasse));
        if (sider.length !== 2 || !runder.length) continue;
        const resultat = ren((celler.find((c) => c.klasse === 'result') || {}).indhold);
        runder[runder.length - 1].kampe.push({
            nr: ren((celler[0] || {}).indhold),
            sider: sider.map((s) => ({ vinder: /\bwinner\b/.test(s.klasse), spillere: parseSide(s.indhold) })),
            resultat
        });
    }
    return { klubber, events, valgt, runder };
}

// extractRows giver rækkens indhold uden <tr>-mærket, så overskriften kendes på sin colspan
/**
 * Badmintonplayers egen stilling i én pulje (fanen "Puljestilling"):
 * [{ nr, spillere, point, kampe, vundet, tabt }] i sidens rækkefølge.
 */
function parsePuljeStilling(html) {
    const tabel = /<table class='matchlistpulje'>([\s\S]*?)<\/table>/.exec(html);
    const ud = [];
    for (const raekke of tabel ? P.extractRows(tabel[1]) : []) {
        const celler = [...raekke.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)];
        if (celler.length < 5 || !/\bplayer\b/.test(celler[1][1])) continue;
        const tal = (i) => { const t = ren(celler[i][2]); return /^-?\d+$/.test(t) ? Number(t) : null; };
        const vt = /^(\d+)\s*-\s*(\d+)$/.exec(ren(celler[4][2])) || [];
        ud.push({ nr: tal(0), spillere: parseSide(celler[1][2]), point: tal(2), kampe: tal(3), vundet: vt[1] ? Number(vt[1]) : null, tabt: vt[2] ? Number(vt[2]) : null });
    }
    return ud;
}

/**
 * Nr. 1–3 efter badmintonplayers puljestilling. Kun når stillingen er til at
 * stole på: de tre øverste har spillet alle puljens runder (en, der har trukket
 * sig længere nede, ændrer ikke toppen), og numrene er 1, 2, 3 …
 */
function pladserFraStilling(stilling) {
    if (stilling.length < 2) return { pladser: [], grund: 'badmintonplayer viser ingen puljestilling' };
    const flest = Math.max(...stilling.map((s) => s.kampe || 0));
    const top = stilling.slice(0, 3);
    if (!flest || top.some((s) => s.kampe !== flest)) return { pladser: [], grund: 'en af de tre øverste i puljen har spillet færre kampe end de andre' };
    if (top.some((s, i) => s.nr !== i + 1)) return { pladser: [], grund: 'puljestillingen har delte eller manglende placeringer' };
    return { pladser: stilling.slice(0, 3).map((s) => ({ plads: s.nr, spillere: s.spillere })), grund: '' };
}

const puljeNr = (navn) => { const m = /^pulje\s+(\d+)/i.exec(navn || ''); return m ? Number(m[1]) : 0; };

const erPulje = (navn) => /^pulje\b/i.test(navn);
const erFinale = (navn) => /^finale\b/i.test(navn);
const erSemi = (navn) => /^semifinale/i.test(navn);
const erBronze = (navn) => /3\.?\s*[-\/og]+\s*4|bronze|3\.?\s*plads/i.test(navn);

/** Sæt og bolde set fra side 0 i "15/7,12/15,15/9". */
function saet(resultat) {
    let s0 = 0, s1 = 0, b0 = 0, b1 = 0;
    for (const m of String(resultat || '').matchAll(/(\d+)\s*\/\s*(\d+)/g)) {
        const a = Number(m[1]), b = Number(m[2]);
        b0 += a; b1 += b;
        if (a > b) s0++; else if (b > a) s1++;
    }
    return { s0, s1, b0, b1 };
}

const sideNoegle = (side) => side.spillere.map((p) => p.id || p.navn).sort().join('+');

/** Stillingen i én pulje (alle mod alle): kampe vundet, så sæt, så bolde. null hvis ikke færdigspillet. */
function puljeStilling(kampe) {
    const hold = new Map();
    const faa = (side) => {
        const n = sideNoegle(side);
        if (!hold.has(n)) hold.set(n, { side, vundet: 0, saet: 0, bolde: 0, kampe: 0 });
        return hold.get(n);
    };
    for (const k of kampe) {
        const [a, b] = k.sider.map(faa);
        if (!k.sider[0].vinder && !k.sider[1].vinder) return null;      // en kamp mangler
        a.kampe++; b.kampe++;
        (k.sider[0].vinder ? a : b).vundet++;
        const r = saet(k.resultat);
        a.saet += r.s0 - r.s1; b.saet += r.s1 - r.s0;
        a.bolde += r.b0 - r.b1; b.bolde += r.b1 - r.b0;
    }
    const n = hold.size;
    if (n < 2 || kampe.length !== (n * (n - 1)) / 2) return null;       // ikke alle har mødt alle
    const liste = [...hold.values()].sort((x, y) => y.vundet - x.vundet || y.saet - x.saet || y.bolde - x.bolde);
    // To med helt ens tal kan ikke skilles herfra
    for (let i = 1; i < liste.length; i++) {
        const x = liste[i - 1], y = liste[i];
        if (x.vundet === y.vundet && x.saet === y.saet && x.bolde === y.bolde) return null;
    }
    return liste;
}

/**
 * Runderne i en kategori → [{ plads: 1|2|3, spillere }].
 *  - med finale: vinderen er nr. 1, taberen nr. 2, og taberne i semifinalerne nr. 3
 *    (begge — med mindre der er spillet en kamp om 3. pladsen, så er det vinderen af den)
 *  - kun én pulje, alle mod alle: nr. 1–3 efter stillingen
 * `grund` siger, hvorfor en kategori ikke kunne afgøres.
 */
function placeringer(runder) {
    const med = runder.filter((r) => r.kampe.length);
    if (!med.length) return { pladser: [], grund: 'ingen kampe' };
    const finale = med.find((r) => erFinale(r.navn));
    if (finale) {
        const k = finale.kampe[0];
        const v = k.sider.findIndex((s) => s.vinder);
        if (v < 0) return { pladser: [], grund: 'finalen er ikke spillet' };
        const pladser = [{ plads: 1, spillere: k.sider[v].spillere }, { plads: 2, spillere: k.sider[1 - v].spillere }];
        const bronze = med.find((r) => !erFinale(r.navn) && !erSemi(r.navn) && !erPulje(r.navn) && erBronze(r.navn));
        if (bronze && bronze.kampe[0].sider.some((s) => s.vinder)) {
            pladser.push({ plads: 3, spillere: bronze.kampe[0].sider.find((s) => s.vinder).spillere });
        } else {
            const semi = med.find((r) => erSemi(r.navn));
            for (const s of semi ? semi.kampe : []) {
                const taber = s.sider.find((x) => !x.vinder);
                if (s.sider.some((x) => x.vinder) && taber) pladser.push({ plads: 3, spillere: taber.spillere });
            }
        }
        return { pladser, grund: '' };
    }
    const puljer = med.filter((r) => erPulje(r.navn));
    if (puljer.length === 1 && med.length === 1) {
        const stilling = puljeStilling(puljer[0].kampe);
        if (!stilling) return { pladser: [], grund: 'puljen er ikke færdigspillet eller står lige' };
        return { pladser: stilling.slice(0, 3).map((h, i) => ({ plads: i + 1, spillere: h.side.spillere })), grund: '' };
    }
    return { pladser: [], grund: puljer.length > 1 ? 'flere puljer uden finale' : `ukendt opbygning (${med.map((r) => r.navn).join(', ')})` };
}

module.exports = { parseSeasonPlan, parseClassInfo, parseEvent, placeringer, puljeStilling, parsePuljeStilling, pladserFraStilling, puljeNr, erPulje, datoer, udenSeedning };
