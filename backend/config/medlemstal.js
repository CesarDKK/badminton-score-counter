// Medlemstal til den årlige indberetning på medlemstal.dk (Centralt
// ForeningsRegister, fælles for DIF, DGI og Dansk Firmaidræt). Uden database, så
// reglerne kan testes for sig. Ruten står i routes/medlemmer.js.
//
// Reglerne er fra "Vejledning til medlemsregistrering i CFR", opdateret 11.09.2025
// (https://medlemstal.dk/IndberetMedlemstal/Vejledning), læst 2026-12-28:
//   - Der tælles ikke på én dag, men over kalenderåret: alle aktive medlemmer, der
//     har været indmeldt i mindst 3 måneder i året — også dem, der siden er meldt ud.
//   - 1. oktober er sidste start, der når 3 måneder. Begynder man højst 14 dage
//     efter, at ens hold startede, regnes man fra holdets start.
//   - Passive medlemmer indberettes ikke.
//   - Samme person tæller én gang pr. aktivitet pr. forening.
//   - Alderen er den, medlemmet har 31. december i året, i otte grupper.
//   - Køn: mænd/drenge, kvinder/piger eller anden kønsidentitet. Systemet gemmer
//     ikke den sidste; de medlemmer står som "ikke angivet".
// Indberetningen er åben fra 1. december til 31. januar.
//
// Frivillige indberettes for sig (samme vejledning, læst igen 2026-12-29): fire grupper, hver
// delt i 0-24 år og 25 år og derover, uden køn. Holdledere og hjælpetrænere hører til
// trænerne. Har man flere opgaver, tælles man med i hver gruppe. Får man løn, der betales
// skat af, tælles man ikke med. Vejledningen siger intet om medlemskab eller 3 måneder for
// frivillige, så passive og folk udefra er med. Systemet husker ikke gamle opgaver: et
// tidligere år tælles med dem, der står nu.

const { noegle } = require('./medlemmer');

const GRUPPER = [['0-6 år', 0, 6], ['7-12 år', 7, 12], ['13-18 år', 13, 18], ['19-24 år', 19, 24],
    ['25-39 år', 25, 39], ['40-59 år', 40, 59], ['60-69 år', 60, 69], ['70 år og derover', 70, 999]];
const FRIVILLIGE = [['Bestyrelse og udvalg', ['bestyrelse']], ['Trænere og holdledere', ['traener', 'holdleder']],
    ['Andre med en fast opgave', ['frivillig', 'holdadmin']], ['Andre, der hjælper en gang imellem', ['hjaelper']]];
const MAANEDER = 3;
const HOLDSTART_DAGE = 14;
// Uden indmeldelsesdato er medlemmet mindst medlem fra den dag, det blev oprettet her.
// Er det ikke nok, siger klubben selv, om de skal tælles med. Indtil 2026-12-29 fik de,
// der blev hentet fra en fil uden dato, dagen for hentningen som indmeldelse: så mange
// medlemmer med samme indmeldelses- og oprettelsesdato behandles, som om datoen mangler
const FRA_FIL = 10;

const dag = (iso) => Date.parse(iso + 'T00:00:00Z') / 86400000;
const naesteDag = (iso) => new Date((dag(iso) + 1) * 86400000).toISOString().slice(0, 10);

// 2026-01-31 + 3 måneder → 2026-04-30 (sidste dag, når måneden er kortere)
function plusMaaneder(iso, antal) {
    const [aar, md, d] = iso.split('-').map(Number);
    const sidste = new Date(Date.UTC(aar, md - 1 + antal + 1, 0));
    sidste.setUTCDate(Math.min(d, sidste.getUTCDate()));
    return sidste.toISOString().slice(0, 10);
}

// Årene, der kan vælges. Ældre end to år tilbage er kønnet på udmeldte ved at være
// slettet (config/medlemSletning.js: 3 år), så de tal ville ikke passe.
// I januar og februar er det sidste års tal, klubben skal bruge.
function aarValg(idag) {
    const aar = Number(idag.slice(0, 4));
    return { valg: [aar, aar - 1, aar - 2], standard: Number(idag.slice(5, 7)) <= 2 ? aar - 1 : aar };
}

// Medlemmets tid i året → 'nok', 'kort' (under 3 måneder) eller 'nej' (slet ikke)
function tidIAaret({ indmeldt, udmeldt, holdstarter }, aar) {
    let fra = indmeldt || '0000-01-01';
    for (const h of holdstarter || []) if (h < fra && dag(fra) - dag(h) <= HOLDSTART_DAGE) fra = h;
    if (fra < `${aar}-01-01`) fra = `${aar}-01-01`;
    const til = udmeldt && udmeldt < `${aar}-12-31` ? udmeldt : `${aar}-12-31`;
    if (fra > til) return 'nej';
    return plusMaaneder(fra, MAANEDER) <= naesteDag(til) ? 'nok' : 'kort';
}

/**
 * medlemmer: [{ id, fornavn, efternavn, foedselsdato, koen, type, indmeldt, udmeldt,
 *   oprettet (dato), selvoprettet, uroert (kun rettet fra Min side), paaHold (har haft
 *   plads, fremmøde eller kontingent), holdstarter: [dato] }]
 * medtagUdenDato: tæl dem med, hvis indmeldelsesdato mangler.
 */
function beregn(medlemmer, aar, { medtagUdenDato = false } = {}) {
    const grupper = GRUPPER.map(([navn]) => ({ navn, m: 0, k: 0, ukendt: 0, ialt: 0 }));
    const udenAlder = { navn: 'Fødselsdato mangler', m: 0, k: 0, ukendt: 0, ialt: 0 };
    const mangler = [];
    const ikkeMed = { kort: [], passiv: [], selv: [], dublet: [] };
    const kort = (m) => ({ id: m.id, navn: `${m.fornavn} ${m.efternavn}`.trim(), indmeldt: m.indmeldt, udmeldt: m.udmeldt });

    const sammeDag = new Map();
    const somOprettet = (m) => !m.selvoprettet && m.indmeldt && m.oprettet && Math.abs(dag(m.indmeldt) - dag(m.oprettet)) <= 1;
    for (const m of medlemmer) if (m.type !== 'udefra' && somOprettet(m)) sammeDag.set(m.indmeldt, (sammeDag.get(m.indmeldt) || 0) + 1);
    const udenDato = { antal: 0, medtaget: medtagUdenDato, medlemmer: [] };

    // Klubbens egen oprettelse før den fra Min side, så det er den, der tælles af to ens
    const set = new Set();
    // 'udefra' er ikke medlem (fx en træner udefra) og tælles slet ikke
    for (const m of medlemmer.filter(x => x.type !== 'udefra').sort((a, b) => Number(a.selvoprettet) - Number(b.selvoprettet))) {
        const gaettet = !m.indmeldt || (somOprettet(m) && sammeDag.get(m.indmeldt) >= FRA_FIL);
        let tid = tidIAaret({ ...m, indmeldt: m.indmeldt || m.oprettet }, aar);
        if (tid !== 'nok' && gaettet) {
            const uden = tidIAaret({ ...m, indmeldt: null }, aar);
            if (uden === 'nok' && m.type !== 'passiv' && !(m.selvoprettet && m.uroert && !m.paaHold)) {
                udenDato.antal++;
                udenDato.medlemmer.push(kort(m));
                if (!medtagUdenDato) continue;
            }
            tid = uden;
        }
        if (tid === 'nej') continue;
        if (m.type === 'passiv') { ikkeMed.passiv.push(kort(m)); continue; }
        if (m.selvoprettet && m.uroert && !m.paaHold) { ikkeMed.selv.push(kort(m)); continue; }
        if (tid === 'kort') { ikkeMed.kort.push(kort(m)); continue; }
        if (m.foedselsdato) {
            if (set.has(noegle(m))) { ikkeMed.dublet.push(kort(m)); continue; }
            set.add(noegle(m));
        }

        const alder = m.foedselsdato ? aar - Number(m.foedselsdato.slice(0, 4)) : -1;
        const i = GRUPPER.findIndex(([, fra, til]) => alder >= fra && alder <= til);
        const g = i < 0 ? udenAlder : grupper[i];
        g[m.koen === 'k' || m.koen === 'm' ? m.koen : 'ukendt']++;
        g.ialt++;
        if (i < 0 || !m.koen) mangler.push({ ...kort(m), foedselsdato: i < 0, koen: !m.koen });
    }
    if (udenAlder.ialt) grupper.push(udenAlder);
    const sum = (felt) => grupper.reduce((s, g) => s + g[felt], 0);
    return {
        grupper, ialt: { m: sum('m'), k: sum('k'), ukendt: sum('ukendt'), ialt: sum('ialt') },
        mangler, ikkeMed, udenDato
    };
}

/**
 * medlemmer som i beregn, men med roller: ['traener', …] (config/roller.js).
 * antal er personer; summen af grupperne er større, når nogen har flere opgaver.
 */
function beregnFrivillige(medlemmer, aar) {
    const grupper = FRIVILLIGE.map(([navn]) => ({ navn, ung: 0, voksen: 0, ukendt: 0, ialt: 0 }));
    const loen = [], mangler = [], set = new Set(), personer = new Set();
    let antal = 0;
    for (const m of medlemmer) {
        const i = FRIVILLIGE.map(([, r], n) => (r.some(x => (m.roller || []).includes(x)) ? n : -1)).filter(n => n >= 0);
        if (!i.length || (m.udmeldt && m.udmeldt < `${aar}-01-01`)) continue;
        // En udefra har ingen rigtig indmeldelse: datoen er bare den dag, klubben skrev personen ind
        if (m.type !== 'udefra' && m.indmeldt && m.indmeldt > `${aar}-12-31`) continue;
        const hvem = { id: m.id, navn: `${m.fornavn} ${m.efternavn}`.trim() };
        if (m.roller.includes('loennet')) { loen.push(hvem); continue; }
        // Den samme to gange på listen: hver gruppe én gang
        const nye = m.foedselsdato ? i.filter(n => !set.has(`${n}|${noegle(m)}`)) : i;
        if (!nye.length) continue;
        if (!m.foedselsdato) mangler.push(hvem);
        if (!m.foedselsdato || !personer.has(noegle(m))) antal++;
        personer.add(noegle(m));
        const felt = !m.foedselsdato ? 'ukendt' : aar - Number(m.foedselsdato.slice(0, 4)) <= 24 ? 'ung' : 'voksen';
        for (const n of nye) {
            if (m.foedselsdato) set.add(`${n}|${noegle(m)}`);
            grupper[n][felt]++;
            grupper[n].ialt++;
        }
    }
    return { grupper, antal, loen, mangler };
}

module.exports = { beregnFrivillige, GRUPPER, FRA_FIL, aarValg, tidIAaret, plusMaaneder, beregn };
