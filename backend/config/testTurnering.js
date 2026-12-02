'use strict';
// Testturnering — en "falsk Tournament Software" inde i serveren (Jesper
// 2026-12-02: der er ikke altid en rigtig turnering at importere, og en gemt
// turnering bliver for gammel). Admin laver den under Turnering → "Lav en
// testturnering"; den går gennem den normale import (preview, spillesteder,
// import) og den automatiske opdatering hvert 2. minut, men kampene kommer
// herfra i stedet for fra tournamentsoftware.com — i præcis den form, TS-
// parseren afleverer (se importTournament.fetchAndParseTournamentMatches).
//
// Kilde-id'et ("test-<start>-<s|l>-<baner>") bærer alt, hvad programmet bygges
// af: starttid (minutter siden 1970, base 36), størrelse og antal baner. Så er
// der ingen tabel, programmet er det samme ved hver opdatering, og tiderne er
// altid friske — en ny test er bare en ny testturnering.
//
// Hvad "TS" ved, afhænger af tiden og af admins flueben:
//  - Hal 1 ("Testhallen") er klubbens: et resultat kendes først på "TS", når
//    kampen er færdig i appen OG har flueben i "Tastet" på listen "Til TS" —
//    som når stævnekontoret har tastet det i Tournament Planner. Først da får
//    næste runde navne, og en Swiss-række sin næste runde.
//  - Hal 2 ("Anden hal") spiller sig selv: en kamp får et resultat 25 min
//    efter sin planlagte tid.
//  - Én kvartfinale er walkover fra start, og én puljekamp er aflyst.
// Spillerne er opdigtede; klubberne er rigtige (så klublogoerne kan testes) —
// på nær én opdigtet klub uden logo.

const PREFIX = 'test-';
const ID_RE = /^test-([0-9a-z]{1,9})-([sl])-(\d{1,2})$/;
const SLOT_MIN = 20;                   // en kamp pr. bane pr. 20 min
const HAL1 = 'Testhallen';
const HAL2 = 'Anden hal';
const HAL2_BANER = 4;
const RESULTAT_EFTER_MIN = 25;         // hal 2: resultatet kommer 25 min efter planlagt tid
const LEVETID_MS = 24 * 60 * 60 * 1000; // slettes et døgn efter start

const KLUBBER = [
    'Lyngby Badminton Klub', 'Hillerød Badminton Klub', 'Gentofte Badminton Klub',
    'Holte Badminton Klub', 'Hørsholm Badminton Klub', 'Farum Badminton Klub',
    'Charlottenlund Badminton Klub', 'Lillerød Badminton Klub', 'Værløse Badminton Klub',
    'Birkerød BK13', 'Greve Badminton Klub', 'Køge Badminton Klub', 'Taastrup TIK',
    'KBK Kbh.',
    'Fjordby Badmintonklub'            // opdigtet — ingen logo (reserven skal også ses)
];
const DRENGE = ['Anton', 'Magnus', 'Oliver', 'Noah', 'Victor', 'Emil', 'Lucas', 'William', 'Oscar', 'Carl',
    'Frederik', 'Malthe', 'Alfred', 'Elias', 'August', 'Valdemar', 'Johan', 'Felix', 'Mikkel', 'Sebastian',
    'Rasmus', 'Mads', 'Jonas', 'Kasper', 'Theo', 'Aksel', 'Storm', 'Bertram', 'Asger', 'Viggo'];
const PIGER = ['Ida', 'Emma', 'Freja', 'Clara', 'Alma', 'Ella', 'Sofia', 'Agnes', 'Laura', 'Karla',
    'Josefine', 'Olivia', 'Nora', 'Asta', 'Liva', 'Marie', 'Maja', 'Signe', 'Cecilie', 'Mathilde',
    'Anna', 'Lea', 'Frida', 'Silje', 'Vigga', 'Esther', 'Luna', 'Ronja', 'Saga', 'Tilde'];
const EFTERNAVNE = ['Testesen', 'Prøvesen', 'Fjerbold', 'Netløkke', 'Smashgaard', 'Ketcherup', 'Banemark',
    'Servholm', 'Dropskov', 'Clearsen', 'Lobdal', 'Fjerkjær', 'Halberg', 'Stregbæk', 'Pointvig',
    'Sætlund', 'Kantholm', 'Midtgaard', 'Langsig', 'Kortslev'];

// Rækkerne: type ko (udslag), swiss eller pulje; hal 1 eller 2
const RAEKKER = {
    s: [
        { kat: 'U11 HS', type: 'swiss', n: 6, runder: 3, hal: 1 },
        { kat: 'U13 HS A', type: 'ko', n: 8, hal: 1, wo: true },
        { kat: 'U15 DD A', type: 'ko', n: 8, hal: 1 },
        { kat: 'U17 MD Pulje A', type: 'pulje', n: 4, hal: 1, aflyst: true },
        { kat: 'Senior HS M', type: 'ko', n: 8, hal: 2 }
    ],
    l: [
        { kat: 'U11 HS', type: 'swiss', n: 8, runder: 4, hal: 1 },
        { kat: 'U11 DS', type: 'swiss', n: 6, runder: 3, hal: 1 },
        { kat: 'U13 HS A', type: 'ko', n: 16, hal: 1, wo: true },
        { kat: 'U13 DS A', type: 'ko', n: 8, hal: 1 },
        { kat: 'U15 HD A', type: 'ko', n: 8, hal: 1 },
        { kat: 'U15 DD A', type: 'ko', n: 8, hal: 1 },
        { kat: 'U17 MD Pulje A', type: 'pulje', n: 5, hal: 1, aflyst: true },
        { kat: 'U17 HS A', type: 'ko', n: 16, hal: 1 },
        { kat: 'Senior HS M', type: 'ko', n: 16, hal: 2 },
        { kat: 'Senior MD M', type: 'ko', n: 8, hal: 2 }
    ]
};

const erTest = (id) => ID_RE.test(String(id || ''));

function laesId(id) {
    const m = ID_RE.exec(String(id || ''));
    if (!m) return null;
    const startMin = parseInt(m[1], 36);
    const baner = Math.min(20, Math.max(1, parseInt(m[3], 10)));
    return { startMs: startMin * 60000, stor: m[2] === 'l', baner };
}

// Nyt kilde-id: start om startOmMin minutter (negativ = allerede i gang),
// rundet til 5 minutter
function nytId({ startOmMin = 30, stor = false, baner = 8, nu = Date.now() } = {}) {
    const om = Math.max(-180, Math.min(24 * 60, Math.round(Number(startOmMin) || 0)));
    const startMin = Math.round((nu + om * 60000) / 300000) * 5;
    const b = Math.min(20, Math.max(1, Math.round(Number(baner) || 8)));
    return `${PREFIX}${startMin.toString(36)}-${stor ? 'l' : 's'}-${b}`;
}

const udloebet = (id, nu = Date.now()) => {
    const p = laesId(id);
    return !!p && nu - p.startMs > LEVETID_MS;
};

function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const hashTal = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

// Hallens lokale tid: { dato: 'YYYY-MM-DD', kl: 'HH:MM' }
const _lokal = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function lokal(ms) {
    const s = _lokal.format(new Date(ms)); // "2026-12-02 14:05"
    return { dato: s.slice(0, 10), kl: s.slice(11, 16) };
}
const _dagNavn = new Intl.DateTimeFormat('da-DK', { timeZone: 'Europe/Copenhagen', weekday: 'short', day: 'numeric', month: 'short' });

const erDouble = (kat) => /\b(HD|DD|MD)\b/.test(kat);
const pointISaet = (kat) => (/^U11\b/.test(kat) ? 15 : 21);   // U11 spiller til 15 (fra aug. 2026)

// ---- Rækkernes faste del: deltagere og kampskabeloner med planlagt tid ----
function bygProgram(p) {
    const r = rng(Math.floor(p.startMs / 60000));
    const brugt = new Set();
    let spillerNr = 1000;
    const spiller = (pige, klubIdx) => {
        let navn;
        for (let i = 0; i < 50; i++) {
            const fornavn = (pige ? PIGER : DRENGE)[Math.floor(r() * 30)];
            navn = `${fornavn} ${EFTERNAVNE[Math.floor(r() * EFTERNAVNE.length)]}`;
            if (!brugt.has(navn)) break;
        }
        brugt.add(navn);
        return { name: navn, playerId: String(++spillerNr), clubId: String(klubIdx + 1) };
    };
    const klub = () => Math.floor(r() * KLUBBER.length);

    const raekker = RAEKKER[p.stor ? 'l' : 's'].map((def, i) => {
        const double = erDouble(def.kat);
        const pige = /\b(DS|DD)\b/.test(def.kat);
        const deltagere = [];
        for (let d = 0; d < def.n; d++) {
            const k = klub();
            if (!double) deltagere.push([spiller(pige, k)]);
            // Par fra samme klub — hvert tredje fra to klubber
            else if (/\bMD\b/.test(def.kat)) deltagere.push([spiller(false, k), spiller(true, d % 3 === 2 ? klub() : k)]);
            else deltagere.push([spiller(pige, k), spiller(pige, d % 3 === 2 ? klub() : k)]);
        }
        return { ...def, drawId: String(101 + i), double, deltagere, kampe: [] };
    });

    // Kampskabeloner pr. række og runde
    for (const rk of raekker) {
        if (rk.type === 'ko') {
            const runder = Math.log2(rk.n);
            for (let rr = 0; rr < runder; rr++) {
                const antal = rk.n / 2 ** (rr + 1);
                const navn = koRunde(antal);
                for (let i = 0; i < antal; i++) rk.kampe.push({ runde: rr, rundeNavn: navn, i });
            }
        } else if (rk.type === 'swiss') {
            for (let rr = 0; rr < rk.runder; rr++) {
                for (let i = 0; i < rk.n / 2; i++) rk.kampe.push({ runde: rr, rundeNavn: '', i });
            }
        } else {
            // Pulje: alle mod alle (cirkel-metoden), runde for runde
            const ids = [...Array(rk.n).keys()];
            if (ids.length % 2) ids.push(-1);
            const m = ids.length;
            for (let rr = 0; rr < m - 1; rr++) {
                let i = 0;
                for (let k = 0; k < m / 2; k++) {
                    const a = ids[k], b = ids[m - 1 - k];
                    if (a >= 0 && b >= 0) rk.kampe.push({ runde: rr, rundeNavn: `Runde ${rr + 1}`, i: i++, a, b });
                }
                ids.splice(1, 0, ids.pop());
            }
        }
    }

    // Tider: runde for runde på tværs af rækkerne; en runde tidligst to
    // tidsrum efter rækkens forrige (spillerne skal have en pause)
    const fyldt = { 1: [], 2: [] };
    const baner = { 1: p.baner, 2: HAL2_BANER };
    const maxRunde = Math.max(...raekker.map(rk => Math.max(...rk.kampe.map(k => k.runde))));
    const klar = new Map(raekker.map(rk => [rk, 0]));
    for (let rr = 0; rr <= maxRunde; rr++) {
        for (const rk of raekker) {
            const kampe = rk.kampe.filter(k => k.runde === rr);
            if (!kampe.length) continue;
            let senest = 0;
            for (const k of kampe) {
                let s = klar.get(rk);
                while ((fyldt[rk.hal][s] || 0) >= baner[rk.hal]) s++;
                fyldt[rk.hal][s] = (fyldt[rk.hal][s] || 0) + 1;
                k.slot = s;
                k.planMs = p.startMs + s * SLOT_MIN * 60000;
                senest = Math.max(senest, s);
            }
            klar.set(rk, senest + 2);
        }
    }
    return raekker;
}

function koRunde(antal) {
    return { 1: 'Finale', 2: 'Semifinale', 4: 'Kvartfinale', 8: '1/8-finale', 16: '1/16-finale' }[antal] || `Runde ${antal}`;
}

// Sæt til et simuleret resultat (hal 2): vinder 1/2 og sættene set fra side 1
function simuleret(noegle, kat) {
    const r = rng(hashTal(noegle));
    const vinder = r() < 0.5 ? 1 : 2;
    const til = pointISaet(kat);
    const saet = [];
    const tre = r() < 0.3;
    const vindere = tre ? [vinder, 3 - vinder, vinder] : [vinder, vinder];
    for (const v of vindere) {
        const taber = Math.floor(til * 0.35 + r() * til * 0.55);
        const lukket = taber >= til - 1 ? taber + 2 : til;
        saet.push(v === 1 ? [lukket, taber] : [taber, lukket]);
    }
    return { vinder, saet };
}

// Resultat fra appen, hvis kampen er færdig og "tastet" (Til TS)
function appResultat(row) {
    if (!row || row.status !== 'finished' || !row.ts_tastet) return null;
    const v = Number(row.winner_team);
    if (v !== 1 && v !== 2) return null;
    return { vinder: v, wo: row.set_scores === 'W.O.' };
}

/**
 * Turneringen, som "TS" viser den nu: { tournamentName, days, locations, matches }
 * i samme form som fetchAndParseTournamentMatches. rows: turneringens kampe i
 * databasen (til fluebenet "Tastet"); tom ved preview/import.
 */
function generer(id, { nu = Date.now(), rows = [] } = {}) {
    const p = laesId(id);
    if (!p) throw new Error('Ukendt testturnering');
    const raekker = bygProgram(p);
    const rowById = new Map((rows || []).filter(x => x && x.source_match_id).map(x => [x.source_match_id, x]));
    const matches = [];

    for (const rk of raekker) {
        const ordinal = new Map();
        const vinder = new Map();          // "runde#i" -> deltager (array af spillere)
        const point = new Map();           // swiss: deltager-indeks -> sejre
        const moedt = new Set();           // swiss: "a-b" der har mødt hinanden
        let swissPar = null;               // swiss: parringer for den aktuelle runde
        let swissKlar = true;

        for (const k of rk.kampe) {
            let s1 = null, s2 = null, a = null, b = null;
            if (rk.type === 'ko') {
                if (k.runde === 0) { a = k.i * 2; b = k.i * 2 + 1; s1 = rk.deltagere[a]; s2 = rk.deltagere[b]; }
                else { s1 = vinder.get(`${k.runde - 1}#${k.i * 2}`) || null; s2 = vinder.get(`${k.runde - 1}#${k.i * 2 + 1}`) || null; }
            } else if (rk.type === 'pulje') {
                a = k.a; b = k.b; s1 = rk.deltagere[a]; s2 = rk.deltagere[b];
            } else {
                // Swiss: en runde findes først på "TS", når den forrige er færdig
                if (k.i === 0) {
                    if (!swissKlar) break;
                    swissPar = swissParring(rk, k.runde, point, moedt);
                }
                [a, b] = swissPar[k.i];
                s1 = rk.deltagere[a]; s2 = rk.deltagere[b];
            }

            const scope = `${rk.drawId}#${k.rundeNavn || '?'}`;
            const ord = ordinal.get(scope) || 0;
            ordinal.set(scope, ord + 1);
            const sourceMatchId = `${scope}#${ord}`;

            // Hvad "TS" ved om resultatet
            let tsStatus = '', tsWinner = null, tsSets = [];
            const kendt = s1 && s2;
            if (rk.wo && k.runde === 0 && k.i === 1) {
                tsStatus = 'walkover'; tsWinner = 1;
            } else if (rk.aflyst && rk.type === 'pulje' && k === rk.kampe[rk.kampe.length - 1]) {
                tsStatus = 'aflyst';
            } else if (kendt && rk.hal === 2 && nu >= k.planMs + RESULTAT_EFTER_MIN * 60000) {
                const sim = simuleret(`${id}#${sourceMatchId}`, rk.kat);
                tsStatus = 'spillet'; tsWinner = sim.vinder; tsSets = sim.saet;
            } else if (kendt) {
                const res = appResultat(rowById.get(sourceMatchId));
                if (res) { tsStatus = res.wo ? 'walkover' : 'spillet'; tsWinner = res.vinder; }
            }
            if (tsWinner) {
                vinder.set(`${k.runde}#${k.i}`, tsWinner === 1 ? s1 : s2);
                if (rk.type === 'swiss') {
                    const w = tsWinner === 1 ? a : b;
                    point.set(w, (point.get(w) || 0) + 1);
                }
            }
            if (rk.type === 'swiss') {
                moedt.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
                if (!tsWinner) swissKlar = false;
            }

            const { dato, kl } = lokal(k.planMs);
            const side1 = s1 || [], side2 = s2 || [];
            matches.push({
                category: rk.kat,
                round: k.rundeNavn,
                drawId: rk.drawId,
                doubles: rk.double,
                plannedTime: kl,
                day: dato,
                plannedAt: `${dato} ${kl}`,
                location: rk.hal === 1 ? HAL1 : HAL2,
                tsStatus, tsWinner, tsSets,
                side1Player1: side1[0]?.name || '', side1Player2: side1[1]?.name || '',
                side2Player1: side2[0]?.name || '', side2Player2: side2[1]?.name || '',
                side1: side1.map(x => ({ ...x })), side2: side2.map(x => ({ ...x })),
                sourceMatchId,
                _ms: k.planMs, _hal: rk.hal
            });
        }
    }

    // Som TS: i tidsrækkefølge
    matches.sort((x, y) => x._ms - y._ms || x._hal - y._hal);
    const dage = [];
    for (const m of matches) {
        if (!dage.some(d => d.date === m.day)) {
            dage.push({ date: m.day, value: m.day.replace(/-/g, ''), label: _dagNavn.format(new Date(m._ms)).replace(/\.$/, '') });
        }
        m.dayLabel = dage.find(d => d.date === m.day).label;
        delete m._ms; delete m._hal;
    }
    return {
        tournamentName: `TEST – ${p.stor ? 'stor' : 'lille'} testturnering kl. ${lokal(p.startMs).kl}`,
        days: dage,
        locations: [{ id: 1, name: HAL1 }, { id: 2, name: HAL2 }],
        matches
    };
}

// Swiss: flest sejre mod hinanden, uden at to mødes igen (grådig, som en
// stævneleder ville gøre det). Runde 1: øverste halvdel mod nederste.
function swissParring(rk, runde, point, moedt) {
    const n = rk.deltagere.length;
    if (runde === 0) return [...Array(n / 2).keys()].map(i => [i, i + n / 2]);
    const raek = [...Array(n).keys()].sort((x, y) => (point.get(y) || 0) - (point.get(x) || 0) || x - y);
    const par = [];
    const fri = new Set(raek);
    for (const x of raek) {
        if (!fri.has(x)) continue;
        fri.delete(x);
        let y = [...fri].find(c => !moedt.has(`${Math.min(x, c)}-${Math.max(x, c)}`));
        if (y === undefined) y = [...fri][0];
        fri.delete(y);
        par.push([x, y]);
    }
    return par;
}

// Klubberne pr. klub-id (som TS' klubsider giver dem)
function klubNavne() {
    return new Map(KLUBBER.map((k, i) => [String(i + 1), k]));
}

module.exports = { erTest, nytId, laesId, udloebet, generer, klubNavne, HAL1, HAL2, KLUBBER, LEVETID_MS };
