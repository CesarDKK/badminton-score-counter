/**
 * Rene hjælpere til admin → Kamphistorik (ingen DOM, testes med node):
 *   holdkampTekst        en holdkamps resultat som tekst til holdets chat
 *   turneringOpsamling   kamptid pr. række, forsinkelser og længste ventetid
 *   opsamlingTekst       det samme som tekst
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.HistorikOpsamling = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const FOER_TID = ' (afsluttet før tid)';
    const ms = (d) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? t : null; };

    /**
     * kategori(g, nr) → "1. herresingle"; saet(set_scores, side1) → ["21-15", …] set fra hold 1.
     * Kampe, der ikke er spillet, er med, når holdkampen er i gang — så er det en foreløbig stilling.
     */
    function holdkampTekst(tm, { kategori, erDouble, saet }) {
        const games = tm.games || [];
        const sejre = (h) => games.filter((g) => g.status === 'finished' && g.winner_team === h).length;
        const igen = games.filter((g) => g.status !== 'finished').length;
        const nr = {};
        const linjer = games.map((g) => {
            nr[g.category] = (nr[g.category] || 0) + 1;
            const side = (n) => [g[`team${n}_player1`], erDouble(g.category) && g[`team${n}_player2`]].filter(Boolean).join(' / ') || '?';
            const navn = kategori(g.category, nr[g.category]);
            if (g.status !== 'finished') return `${navn}: ${side(1)} – ${side(2)} (${g.status === 'active' ? 'i gang' : 'ikke spillet'})`;
            const foerTid = String(g.set_scores || '').endsWith(FOER_TID);
            const tal = g.set_scores === 'W.O.' ? 'W.O.' : saet(g.set_scores, side(1)).map((s) => s.replace('-', '–')).join(' ');
            const v = g.winner_team;
            return `${navn}: ${v === 1 ? '✓ ' : ''}${side(1)} – ${v === 2 ? '✓ ' : ''}${side(2)}  ${tal}${foerTid ? ' (før tid)' : ''}`.trimEnd();
        });
        return [`${tm.team1_name} – ${tm.team2_name}: ${sejre(1)}–${sejre(2)}${igen ? ` (${igen} ${igen === 1 ? 'kamp' : 'kampe'} mangler)` : ''}`, '', ...linjer].join('\n');
    }

    const median = (l) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    const snit = (l) => l.reduce((a, b) => a + b, 0) / l.length;

    /** planned_time ("2026-11-28 13:40") er hallens væguret; det samme er browserens tid i admin */
    function planMs(t) {
        const p = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(t || '');
        return p ? new Date(+p[1], +p[2] - 1, +p[3], +p[4], +p[5]).getTime() : null;
    }

    /**
     * Kun kampe, der er spillet på en bane her, tæller: W.O. har ingen spilletid, og et
     * resultat uden bane er tastet et andet sted. Urimelige tider (glemt bane, under 3 eller
     * over 150 min) holdes ude af tiderne, men kampen tælles med.
     */
    function turneringOpsamling(kampe) {
        const faerdige = (kampe || []).filter((m) => m.status === 'finished');
        const wo = faerdige.filter((m) => m.set_scores === 'W.O.').length;
        const spillet = faerdige.filter((m) => m.set_scores !== 'W.O.' && m.court_number != null).map((m) => ({ m, fra: ms(m.started_at), til: ms(m.finished_at) }))
            .filter((x) => x.fra !== null && x.til !== null && x.til > x.fra);
        const minutter = (x) => (x.til - x.fra) / 60000;
        const gyldig = (x) => minutter(x) >= 3 && minutter(x) <= 150;

        const raekker = new Map();
        for (const x of spillet) {
            if (!gyldig(x)) continue;
            const r = String(x.m.label || '').trim() || 'Uden række';
            if (!raekker.has(r)) raekker.set(r, []);
            raekker.get(r).push(minutter(x));
        }

        // Forsinkelse: hvor længe efter den planlagte tid gik kampen i gang (før tid = 0)
        const sene = spillet.map((x) => ({ m: x.m, plan: planMs(x.m.planned_time), fra: x.fra })).filter((x) => x.plan !== null)
            .map((x) => ({ m: x.m, min: Math.max(0, (x.fra - x.plan) / 60000) })).filter((x) => x.min <= 12 * 60);

        // Ventetid: fra en spillers kamp slutter, til den næste samme dag begynder
        const pr = new Map();
        for (const x of spillet) for (const n of [x.m.side1_player1, x.m.side1_player2, x.m.side2_player1, x.m.side2_player2]) {
            if (!n) continue;
            if (!pr.has(n)) pr.set(n, []);
            pr.get(n).push(x);
        }
        const ventetider = [];
        for (const [navn, l] of pr) {
            l.sort((a, b) => a.fra - b.fra);
            for (let i = 1; i < l.length; i++) {
                if (new Date(l[i].fra).toDateString() !== new Date(l[i - 1].til).toDateString()) continue;
                const min = (l[i].fra - l[i - 1].til) / 60000;
                if (min >= 0) ventetider.push({ navn, min, fra: l[i - 1].til, til: l[i].fra });
            }
        }
        ventetider.sort((a, b) => b.min - a.min);

        const alleTider = [...raekker.values()].flat();
        return {
            kampe: faerdige.length, wo, foerTid: faerdige.filter((m) => String(m.set_scores || '').endsWith(FOER_TID)).length,
            medTid: alleTider.length,
            snit: alleTider.length ? snit(alleTider) : null, median: alleTider.length ? median(alleTider) : null,
            baner: new Set(spillet.map((x) => x.m.court_number)).size,
            foerste: spillet.length ? Math.min(...spillet.map((x) => x.fra)) : null,
            sidste: spillet.length ? Math.max(...spillet.map((x) => x.til)) : null,
            raekker: [...raekker.entries()].map(([navn, l]) => ({ navn, kampe: l.length, snit: snit(l), laengste: Math.max(...l) }))
                .sort((a, b) => a.navn.localeCompare(b.navn, 'da', { numeric: true })),
            forsinkelse: sene.length ? {
                kampe: sene.length, snit: snit(sene.map((x) => x.min)), over15: sene.filter((x) => x.min > 15).length,
                stoerst: sene.reduce((a, b) => (b.min > a.min ? b : a)).min,
                raekke: sene.reduce((a, b) => (b.min > a.min ? b : a)).m.label || ''
            } : null,
            ventetid: ventetider.length ? { snit: snit(ventetider.map((x) => x.min)), laengste: ventetider.slice(0, 3) } : null
        };
    }

    /** 47 → "47 min", 95 → "1 t 35 min" */
    function minTekst(min) {
        const m = Math.round(min);
        return m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ''}`;
    }

    function opsamlingTekst(navn, o) {
        const l = [`${navn}: ${o.kampe} kampe${o.wo ? `, heraf ${o.wo} W.O.` : ''}${o.foerTid ? `, ${o.foerTid} afsluttet før tid` : ''}`];
        if (o.snit !== null) l.push(`Kamptid i snit: ${minTekst(o.snit)} på ${o.baner} ${o.baner === 1 ? 'bane' : 'baner'}`);
        if (o.forsinkelse) l.push(`Forsinkelse i snit: ${minTekst(o.forsinkelse.snit)} (størst ${minTekst(o.forsinkelse.stoerst)})`);
        if (o.ventetid) l.push(`Længste ventetid mellem to kampe: ${minTekst(o.ventetid.laengste[0].min)}`);
        if (o.raekker.length) l.push('', 'Kamptid pr. række:', ...o.raekker.map((r) => `${r.navn}: ${minTekst(r.snit)} (${r.kampe} ${r.kampe === 1 ? 'kamp' : 'kampe'}, længste ${minTekst(r.laengste)})`));
        return l.join('\n');
    }

    return { holdkampTekst, turneringOpsamling, opsamlingTekst, minTekst };
});
