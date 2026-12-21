// Holdledernes gemte opstillinger (routes/hold.js, migration 064, docs/hold-site.md).
//
// Her ligger det, der kan prøves uden database: hvad en gemt række må indeholde,
// hvad forældrene får at se på holdkampens link, og hvornår linket udløber.
// Alt, browseren sender, er angriberkontrolleret og skæres til her, før det
// gemmes — også fordi del_data vises på en åben side.

const crypto = require('crypto');

// Linket til forældrene virker til og med 7 dage efter kampdagen
const DEL_DAGE = 7;
// Gemte opstillinger slettes, når kampen er over et år gammel
const GEM_DAGE = 400;

const erId = (x) => typeof x === 'string' && /^\d{1,9}$/.test(x);
const tekst = (x, max) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

// Sæson (startåret), holdets nøgle og kampens nummer — { value } eller { error }
function tolkNoegle(body) {
    const saeson = String(body && body.saeson != null ? body.saeson : '').trim();
    const hold = typeof (body && body.hold) === 'string' ? body.hold.trim() : '';
    const kampNr = body && body.kampNr != null ? String(body.kampNr).trim() : '';
    if (!/^20\d{2}$/.test(saeson)) return { error: 'Sæsonen mangler' };
    if (!hold || hold.length > 190 || /[\u0000-\u001f]/.test(hold)) return { error: 'Holdet mangler' };
    if (kampNr && !/^[A-Za-z0-9_-]{1,20}$/.test(kampNr)) return { error: 'Kampens nummer er ugyldigt' };
    return { value: { saeson, hold, kampNr } };
}

const plads = (x) => (erId(x) ? x : null);

// En opstilling: { singler, doubler } eller { pladser } med spillernumre eller null
function tolkOps(o) {
    if (!o || typeof o !== 'object') return null;
    if (Array.isArray(o.pladser)) {
        if (o.pladser.length > 20 || !o.pladser.every((p) => Array.isArray(p) && p.length <= 2)) return null;
        return { pladser: o.pladser.map((p) => p.map(plads)) };
    }
    if (Array.isArray(o.singler) && Array.isArray(o.doubler)) {
        if (o.singler.length > 12 || o.doubler.length > 12 || !o.doubler.every((p) => Array.isArray(p) && p.length <= 2)) return null;
        return { singler: o.singler.map(plads), doubler: o.doubler.map((p) => [plads(p[0]), plads(p[1])]) };
    }
    return null;
}

// { spillernummer: værdi } med højst 40 spillere
function tolkKort(k, vaerdi) {
    const ud = {};
    if (!k || typeof k !== 'object' || Array.isArray(k)) return ud;
    for (const id of Object.keys(k).slice(0, 40)) {
        if (!erId(id)) continue;
        const v = vaerdi(k[id]);
        if (v) ud[id] = v;
    }
    return ud;
}

// Det, der gemmes for holdet (kampNr = ''): sidens egen adresse-streng
function tolkStand(data) {
    const q = data && typeof data.q === 'string' ? data.q : null;
    if (q == null || q.length > 6000 || /[\u0000-\u001f]/.test(q)) return { error: 'Holdets stand kan ikke gemmes' };
    return { value: { q } };
}

// Det, der gemmes for en holdkamp: format, opstilling og de navne, der skal til for at vise den
function tolkKamp(data) {
    const fmt = data && typeof data.fmt === 'string' && /^[A-Za-z0-9+_-]{1,24}$/.test(data.fmt) ? data.fmt : null;
    const ops = tolkOps(data && data.ops);
    if (!fmt || !ops) return { error: 'Opstillingen kan ikke læses' };
    return {
        value: {
            fmt, ops,
            navne: tolkKort(data.navne, (v) => tekst(v, 120)),
            koen: tolkKort(data.koen, (v) => (v === 'K' || v === 'M' ? v : '')),
            reserver: tolkKort(data.reserver, (v) => (v === 'ja' || erId(v) ? v : '')),
            // Hvem kan ikke spille netop denne holdkamp (afkrydsningen gælder pr. kamp)
            fra: Array.isArray(data.fra) ? [...new Set(data.fra.map(String).filter(erId))].slice(0, 80) : []
        }
    };
}

// Det, forældrene ser: holdet, dagens kampe, hvem der er med, og hvem der spiller hvad.
// Ingen point, ingen spillernumre.
function tolkDel(del) {
    if (!del || typeof del !== 'object') return { error: 'Der mangler en opstilling at dele' };
    const liste = (x, max) => (Array.isArray(x) ? x.slice(0, max) : []);
    const ud = {
        hold: tekst(del.hold, 120),
        raekke: tekst(del.raekke, 160),
        dag: tekst(del.dag, 40),
        kampe: liste(del.kampe, 4).map((k) => ({
            kl: tekst(k && k.kl, 8), mod: tekst(k && k.mod, 120), hjemme: !!(k && k.hjemme), vaert: !!(k && k.vaert), sted: tekst(k && k.sted, 160)
        })).filter((k) => k.mod),
        spillere: liste(del.spillere, 20).map((n) => tekst(n, 120)).filter(Boolean),
        over: liste(del.over, 20).map((n) => tekst(n, 120)).filter(Boolean),
        linjer: liste(del.linjer, 24).map((l) => ({ plads: tekst(l && l.plads, 30), navne: tekst(l && l.navne, 250) })).filter((l) => l.plads)
    };
    if (!ud.hold || !ud.linjer.length) return { error: 'Der mangler en opstilling at dele' };
    return { value: ud };
}

// 'YYYY-MM-DD' eller null
function tolkDag(x) {
    if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return null;
    const d = new Date(x + 'T00:00:00Z');
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== x ? null : x;
}

// Linket virker til og med DEL_DAGE dage efter kampdagen: 'YYYY-MM-DD 23:59:59'
function delUdloeber(dag) {
    const d = new Date(dag + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + DEL_DAGE);
    return d.toISOString().slice(0, 10) + ' 23:59:59';
}

// Koden i linket: 32 tilfældige bytes — kan ikke gættes
const nyKode = () => crypto.randomBytes(32).toString('base64url');
const erKode = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(x);

// Har brugeren (en række fra club_admins) holdleder-rettigheden?
function erHoldleder(pagePermissions) {
    if (pagePermissions == null || pagePermissions === '') return true;
    try {
        const p = typeof pagePermissions === 'string' ? JSON.parse(pagePermissions) : pagePermissions;
        return !Array.isArray(p) || p.includes('holdleder');
    } catch {
        return false;
    }
}

// ── Klubbens hjemmehal ────────────────────────────────────────────────────
// "Hjemme" betyder, at kampen spilles i klubbens egen hal — ikke at holdet står først i
// kampprogrammet. Samme regler står i opstilling/frontend/app.js (halNoegle, findHaller).

/** 'Engelsborg Hallen 1-2' → 'engelsborg hallen': banegruppen til sidst hører ikke til hallens navn. */
function halNoegle(sted) {
    return String(sted || '').toLowerCase().replace(/\s+\d+\s*-\s*\d+\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** Klubbens valg under Indstillinger: op til 4 haller adskilt af komma eller linjeskift. → { value: [navn] } | { error } */
function tolkHaller(body) {
    const raa = body && body.haller;
    if (raa != null && typeof raa !== 'string') return { error: 'Hallerne skal være tekst' };
    const liste = String(raa || '').split(/[,;\n]/).map((x) => tekst(x, 80)).filter((x) => halNoegle(x));
    if (liste.length > 4) return { error: 'Skriv højst 4 haller' };
    return { value: liste };
}

/** Uden et valg: den hal, flest af klubbens hjemmehold spiller i (mindst 2 kampe). → [navn] */
function findHaller(alleHold) {
    const antal = new Map();
    for (const h of alleHold || []) {
        for (const k of h.kampe || []) {
            const n = halNoegle(k && k.sted);
            if (!n || k.hjemme !== h.hold) continue;
            const x = antal.get(n) || { n: 0, navn: String(k.sted).replace(/\s+\d+\s*-\s*\d+\s*$/, '').trim() };
            x.n++;
            antal.set(n, x);
        }
    }
    const bedst = [...antal.values()].sort((a, b) => b.n - a.n)[0];
    return bedst && bedst.n >= 2 ? [bedst.navn] : [];
}

/** Sæsonens startår: fra og med juli hører vi til den nye sæson (som /api/seasons i stats-backenden). */
const saesonNu = (nu) => (nu.getMonth() >= 6 ? nu.getFullYear() : nu.getFullYear() - 1);

/** Spilles kampen i en af klubbens haller? Uden kendt hal eller sted gælder kampprogrammets hjemmehold. */
function spillesHjemme(k, holdNavn, haller) {
    const n = halNoegle(k && k.sted);
    const egne = (haller || []).map(halNoegle).filter(Boolean);
    if (!n || !egne.length) return k.hjemme === holdNavn;
    return egne.includes(n);
}

// Natlig oprydning i den aktuelle klubs database (scheduler.js)
/** Holdets kalenderlink virker sæsonen ud: til og med 31. juli året efter ('2026' → 2027-07-31). */
function kalenderUdloeber(saeson) {
    return `${Number(saeson) + 1}-07-31 23:59:59`;
}

/**
 * Det, forældrenes kalenderlink viser for ét hold.
 *   h     — holdet fra stats-backenden (opstilling.byg): { hold, aargang, raekker, puljer, kampe, spillere }
 *   delte — { kampNr: del_data } for holdets gemte opstillinger
 * Spillernumre og point kommer ikke med — kun navne.
 */
/**
 * Holdsedlen for en spillet kamp som linjer: { '101': ['1.HS', '2.HD'] } → [{ plads: '2. HD', navne: 'A / B' }, …]
 * Rækkefølgen er holdsedlens: mixdoubler, singler, doubler.
 */
const KAT_ORDEN = ['MD', 'DS', 'HS', 'S', 'DD', 'HD', 'D'];
function seddelLinjer(spillere, navn) {
    const pladser = new Map();
    for (const [id, koder] of Object.entries(spillere || {})) {
        const n = navn.get(String(id));
        if (!n || !Array.isArray(koder)) continue;
        for (const kode of koder) {
            const m = /^(\d{1,2})\.([A-Z]{1,2})$/.exec(String(kode));
            if (!m || !KAT_ORDEN.includes(m[2])) continue;
            const noegle = `${m[1]}.${m[2]}`;
            if (!pladser.has(noegle)) pladser.set(noegle, { nr: Number(m[1]), kat: m[2], navne: [] });
            pladser.get(noegle).navne.push(n);
        }
    }
    const langt = { S: 'single', D: 'double' };
    return [...pladser.values()]
        .sort((a, b) => KAT_ORDEN.indexOf(a.kat) - KAT_ORDEN.indexOf(b.kat) || a.nr - b.nr)
        .map((p) => ({ plads: `${p.nr}. ${langt[p.kat] || p.kat}`, navne: p.navne.sort((a, b) => a.localeCompare(b, 'da')).slice(0, 2).join(' / ') }));
}

// ── Hvornår forældre ser opstillingen ──────────────────────────────────────
// Før tidspunktet viser de åbne links kun, HVEM der er udtaget (alfabetisk) —
// ikke hvem der spiller hvad. Klubben vælger selv: 'altid' eller et antal
// minutter før kampstart. Standarden er fristen for indtastning på
// badmintonplayer.dk (ungdomsreglementets § 14, stk. 2: 15 minutter før).
const VIS_VALG = ['altid', 0, 15, 30, 60, 120, 1440];
const VIS_STANDARD = 15;
function tolkVis(v) {
    const x = v === 'altid' ? v : (typeof v === 'number' || /^\d{1,4}$/.test(String(v)) ? Number(v) : null);
    return VIS_VALG.includes(x) ? { value: x } : { error: 'Vælg et af tidspunkterne på listen' };
}

// Klokken i Danmark lige nu som 'YYYY-MM-DDTHH:MM' — samme form som kampprogrammets tider
function danskNu(nu = new Date()) {
    const d = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Copenhagen', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(nu).map((p) => [p.type, p.value]));
    return `${d.year}-${d.month}-${d.day}T${d.hour}:${d.minute}`;
}

// { synlig, fra } — fra: dansk tid 'YYYY-MM-DDTHH:MM', eller null når den altid vises.
// Uden klokkeslæt regnes fra midnat. En dato, der ikke kan læses, skjuler opstillingen.
function opstillingVises(dag, kl, vis, nuTekst) {
    if (vis === 'altid') return { synlig: true, fra: null };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dag || ''));
    if (!m) return { synlig: false, fra: null };
    const t = /^(\d{2}):(\d{2})$/.exec(String(kl || '')) || [0, 0, 0];
    const start = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]);
    const fra = new Date(start - (Number.isInteger(vis) ? vis : VIS_STANDARD) * 60000).toISOString().slice(0, 16);
    return { synlig: nuTekst >= fra, fra };
}

// En tom plads er ikke det samme som et udeblevet barn: opstillinger, der er gemt før
// december 2026, skrev "Ikke fremmødt" på alt, der ikke var sat endnu.
const tomPlads = (navne) => tekst(navne, 250).replace(/Ikke fremmødt/g, 'Ikke sat');

// Det, et åbent link må vise før tidspunktet: hvem der er udtaget, ikke opstillingen
function udenOpstilling(d, fra) {
    const alfabetisk = (l) => (Array.isArray(l) ? l : []).slice().sort((a, b) => String(a).localeCompare(String(b), 'da'));
    const { linjer, ...rest } = d;   // eslint-disable-line no-unused-vars
    return { ...rest, spillere: alfabetisk(d.spillere), over: alfabetisk(d.over), opstillingFra: fra || '' };
}

// Enkeltkampens link (/api/hold/delt): kampdagen fra rækken, første kamps klokkeslæt
function deltVisning(del, kampDag, vis, nuTekst) {
    const kl = ((del.kampe || []).map((k) => k && k.kl).filter((x) => /^\d{2}:\d{2}$/.test(String(x))).sort()[0]) || '';
    const v = opstillingVises(kampDag, kl, vis, nuTekst);
    return v.synlig ? { ...del, linjer: (del.linjer || []).map((l) => ({ ...l, navne: tomPlads(l.navne) })) } : udenOpstilling(del, v.fra);
}

function bygKalender(h, delte, saeson, haller, vis = 'altid', nuTekst = danskNu()) {
    const navn = new Map((h.spillere || []).map((s) => [String(s.id), tekst(s.navn, 80)]));
    const pulje = (raekke) => (h.puljer || []).find((p) => p.raekke === raekke) || (h.puljer || [])[0] || null;
    const kampe = (h.kampe || []).filter((k) => k && k.iso).map((k) => {
        const p = pulje(k.raekke);
        const ud = {
            nr: /^\d{1,12}$/.test(String(k.nr)) ? String(k.nr) : '',
            dag: String(k.iso).slice(0, 10),
            kl: /T(?!00:00)\d{2}:\d{2}/.test(String(k.iso)) ? String(k.iso).slice(11, 16) : '',
            hjemme: tekst(k.hjemme, 80), ude: tekst(k.ude, 80), sted: tekst(k.sted, 120),
            // hjemmebane: spilles i klubbens egen hal · vaert: holdet står som hjemmehold i kampprogrammet
            hjemmebane: spillesHjemme(k, h.hold, haller),
            vaert: tekst(k.hjemme, 80) === tekst(h.hold, 80),
            raekke: tekst(k.raekke, 160),
            resultat: k.spillet ? tekst(k.resultat, 20) : '',
            spillet: !!k.spillet,
            pulje: p ? { gruppe: p.gruppe, aargang: p.aargang, region: p.region } : null
        };
        if (k.spillet) {
            ud.spillere = Object.keys(k.spillere || {}).map((id) => navn.get(String(id))).filter(Boolean).sort((a, b) => a.localeCompare(b, 'da'));
            // Opstillingen, som den blev spillet (holdsedlen fra badmintonplayer.dk)
            const linjer = seddelLinjer(k.spillere, navn);
            if (linjer.length) ud.linjer = linjer;
        } else {
            const d = delte && delte[ud.nr];
            if (d && Array.isArray(d.spillere) && d.spillere.length) {
                ud.spillere = d.spillere.map((x) => tekst(x, 80)).filter(Boolean);
                ud.over = (d.over || []).map((x) => tekst(x, 80)).filter(Boolean);
                const v = opstillingVises(ud.dag, ud.kl, vis, nuTekst);
                if (v.synlig) ud.linjer = (d.linjer || []).map((l) => ({ plads: tekst(l.plads, 40), navne: tomPlads(l.navne) }));
                else Object.assign(ud, udenOpstilling({ spillere: ud.spillere, over: ud.over }, v.fra));
            }
        }
        return ud;
    });
    return {
        hold: tekst(`${h.aargang || ''} ${h.hold || ''}`, 160),
        raekke: tekst((h.raekker || [])[(h.raekker || []).length - 1], 160),
        saeson: String(saeson),
        kampe
    };
}

// Holdlederens kontaktoplysninger — alt må være tomt. { value } eller { error }
function tolkKontakt(b) {
    const navn = tekst(b && b.navn, 100);
    const telefon = tekst(b && b.telefon, 25);
    const mail = tekst(b && b.mail, 150);
    if (telefon && !/^\+?[0-9 ()-]{5,24}$/.test(telefon)) return { error: 'Telefonnummeret må kun have tal, mellemrum og +' };
    if (mail && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(mail)) return { error: 'Mailadressen ser ikke rigtig ud' };
    return { value: { navn, telefon, mail } };
}

// Et afbud: spilleren kan ikke fra og med `fra` til og med `til`. { value } eller { error }
function tolkAfbud(b) {
    const spiller = b && b.spiller != null ? String(b.spiller) : '';
    const navn = tekst(b && b.navn, 100);
    const fra = tolkDag(b && b.fra);
    const til = tolkDag(b && (b.til || b.fra));
    if (!erId(spiller)) return { error: 'Spilleren mangler' };
    if (!navn) return { error: 'Spillerens navn mangler' };
    if (!fra || !til) return { error: 'Datoen mangler' };
    if (til < fra) return { error: 'Slutdatoen ligger før startdatoen' };
    if ((new Date(til) - new Date(fra)) / 86400000 > 366) return { error: 'Et afbud kan højst gælde et år' };
    return { value: { spiller, navn, fra, til, note: tekst(b && b.note, 200) } };
}

// ── Holddannelse: sæsonens ønskede hold og hvem der skal på dem ──────────────
const HD_ALDRE = ['U9', 'U11', 'U13', 'U15', 'U17/U19'];
const HD_TYPER = ['3spillere', '4spillere', '4piger', '2+2', '4+2', '4+3'];
const HD_BOGSTAVER = ['', 'M', 'A', 'B', 'C', 'C-D', 'D', 'Dx'];
const HD_SPILLER_ALDRE = ['U9', 'U11', 'U13', 'U15', 'U17', 'U19'];

/** Planen, som siden sender den — { value } eller { error }. En spiller kan kun stå på ét hold. */
function tolkHolddannelse(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { error: 'Planen mangler' };
    if (!Array.isArray(d.hold) || d.hold.length > 40) return { error: 'Der kan højst være 40 hold i planen' };
    const heltal = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
    const ids = (liste, max) => [...new Set((Array.isArray(liste) ? liste : []).filter(erId))].slice(0, max);
    const brugt = new Set(), holdIds = new Set(), hold = [];
    for (const h of d.hold) {
        if (!h || typeof h !== 'object') return { error: 'Et hold i planen kan ikke læses' };
        if (typeof h.id !== 'string' || !/^h\d{1,4}$/.test(h.id) || holdIds.has(h.id)) return { error: 'Et hold i planen kan ikke læses' };
        if (!HD_ALDRE.includes(h.alder) || !HD_TYPER.includes(h.type) || !HD_BOGSTAVER.includes(h.bogstav || '')) return { error: 'Holdets række kendes ikke' };
        holdIds.add(h.id);
        const ud = { id: h.id, alder: h.alder, type: h.type, bogstav: h.bogstav || '', faelles: h.faelles === true, spillere: [] };
        for (const f of ['pladser', 'pladserM', 'pladserK']) { const v = heltal(h[f], 20); if (v != null) ud[f] = v; }
        const andre = heltal(h.andre, 30000);
        if (andre) ud.andre = andre;
        for (const id of ids(h.spillere, 20)) { if (!brugt.has(id)) { brugt.add(id); ud.spillere.push(id); } }
        hold.push(ud);
    }
    const manuel = {};
    if (d.manuel && typeof d.manuel === 'object' && !Array.isArray(d.manuel)) {
        for (const id of Object.keys(d.manuel).slice(0, 400)) {
            const m = d.manuel[id];
            if (!erId(id) || !m || typeof m !== 'object') continue;
            const ud = {};
            if (heltal(m.niveau, 30000) != null) ud.niveau = m.niveau;
            if (HD_SPILLER_ALDRE.includes(m.alder)) ud.alder = m.alder;
            if (m.koen === 'M' || m.koen === 'K') ud.koen = m.koen;
            if (Object.keys(ud).length) manuel[id] = ud;
        }
    }
    const ekstra = [];
    for (const e of (Array.isArray(d.ekstra) ? d.ekstra : []).slice(0, 100)) {
        if (!e || !erId(e.id) || ekstra.some((x) => x.id === e.id)) continue;
        ekstra.push({ id: e.id, navn: tekst(e.navn, 100) });
    }
    // Sat sammen: grupper af spillere, der skal på samme hold — en spiller kun i én gruppe
    const sammen = [], iGruppe = new Set(), gruppeIds = new Set();
    for (const g of (Array.isArray(d.sammen) ? d.sammen : []).slice(0, 40)) {
        if (!g || typeof g.id !== 'string' || !/^g\d{1,4}$/.test(g.id) || gruppeIds.has(g.id)) continue;
        const med = ids(g.spillere, 8).filter((id) => !iGruppe.has(id));
        if (med.length < 2) continue;
        med.forEach((id) => iGruppe.add(id));
        gruppeIds.add(g.id);
        sammen.push(g.ned === true ? { id: g.id, spillere: med, ned: true } : { id: g.id, spillere: med });
    }
    const value = { hold, laas: ids(d.laas, 400).filter((id) => brugt.has(id)), ude: ids(d.ude, 400).filter((id) => !brugt.has(id) && !iGruppe.has(id)), manuel, ekstra, sammen };
    const navn = tekst(d.navn, 40);          // udgavens navn, fx "fem U13-hold"
    if (navn) value.navn = navn;
    return { value };
}

// En ny udgave i historikken, når en anden retter, eller når der har været en pause.
// Opstillingen gemmes for hver lille rettelse, og fem af dem ville være uden værdi.
const HISTORIK_ANTAL = 5, HISTORIK_PAUSE_MS = 10 * 60 * 1000;
const harOpstilling = (data) => !!(data && data.ops && Object.values(data.ops).some((v) => /\d/.test(JSON.stringify(v) || '')));
/** Skal den gemte række (gammel) lægges i historikken, før den skrives over? */
function skalIHistorik({ data, af, aendret }, nyData, nyAf, nu = Date.now()) {
    if (!harOpstilling(data)) return false;
    if (nyData && JSON.stringify(data.ops) === JSON.stringify(nyData.ops) && data.fmt === nyData.fmt) return false;
    return af !== nyAf || !aendret || nu - new Date(aendret).getTime() > HISTORIK_PAUSE_MS;
}

async function rydHold(query) {
    // Afbud, der er over et år gamle
    await query(`DELETE FROM hold_afbud WHERE til_dag < CURDATE() - INTERVAL ${GEM_DAGE} DAY`);
    // Kalenderlinks, hvis sæson er slut
    await query('DELETE FROM hold_kalenderlinks WHERE udloeber < NOW()');
    // Udløbne links: koden fjernes, så linket er dødt for altid
    await query('UPDATE hold_opstillinger SET del_kode = NULL, del_udloeber = NULL WHERE del_kode IS NOT NULL AND del_udloeber < NOW()');
    // Gamle opstillinger (børns navne) gemmes ikke længere end nødvendigt
    await query(`DELETE FROM hold_opstillinger WHERE kamp_dag IS NOT NULL AND kamp_dag < CURDATE() - INTERVAL ${GEM_DAGE} DAY`);
    await query(`DELETE FROM hold_opstillinger WHERE kamp_nr = '' AND aendret < NOW() - INTERVAL ${GEM_DAGE} DAY`);
    // Tidligere udgaver følger deres holdkamp — og lever aldrig længere end opstillingerne selv
    await query(`DELETE h FROM hold_historik h LEFT JOIN hold_opstillinger o
        ON o.saeson = h.saeson AND o.bp_klub = h.bp_klub AND o.hold_noegle = h.hold_noegle AND o.kamp_nr = h.kamp_nr
        WHERE h.tid < NOW() - INTERVAL ${GEM_DAGE} DAY OR (o.id IS NULL AND h.tid < NOW() - INTERVAL 30 DAY)`);
    // Telefon og mail på holdledere, hvis bruger er slettet (også slettet fra super-admin)
    await query('DELETE FROM hold_kontakter WHERE brugernavn NOT IN (SELECT username FROM club_admins)');
    // Holddannelsen fra sæsoner, der er slut
    await query(`DELETE FROM hold_holddannelse WHERE aendret < NOW() - INTERVAL ${GEM_DAGE} DAY`);
}

module.exports = {
    DEL_DAGE, GEM_DAGE, VIS_VALG, VIS_STANDARD, HISTORIK_ANTAL, skalIHistorik,
    tolkVis, danskNu, opstillingVises, deltVisning,
    tolkNoegle, tolkOps, tolkStand, tolkHolddannelse, tolkKamp, tolkDel, tolkDag, tolkKontakt, tolkAfbud, delUdloeber, kalenderUdloeber, bygKalender, halNoegle, tolkHaller, findHaller, saesonNu, spillesHjemme, nyKode, erKode, erHoldleder, rydHold
};
