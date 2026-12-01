/**
 * Hvornår er kampen på banen færdig? (turneringens kontrolcenter i admin)
 *
 * Et skøn ud fra kampens eget tempo: sekunder pr. point indtil nu (uden
 * pauserne), de point der mangler i sættet, og hvor mange sæt der sandsynligvis
 * kommer endnu. Tidligt i kampen vejer turneringens gennemsnit mest — dagens
 * færdige kampe (medianen af deres længde) eller et standardtempo.
 *
 * Kun til at gøre de næste spillere klar på sidelinjen — derfor "ca.". UMD:
 * virker både som <script> (window.TurneringEstimat) og som require() i
 * unit-testene.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.TurneringEstimat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const PAUSE_SAET_SEK = 120;
    const PAUSE_MIDT_SEK = 60;
    // Standardtempo (sekunder pr. point inkl. tid mellem duellerne), når dagens
    // kampe ikke siger andet. 15 s giver ca. 21 min for en kamp til 15 og 28 min
    // til 21 — sæsonens medianer (single U13 20, U15 22 min; 21-point 27-36 min)
    const STANDARD_SEK_PR_POINT = 15;
    // Så mange point vejer standardtempoet, før kampens eget tempo tager over
    const VAEGT_POINT = 12;
    // Sandsynligheden for, at den, der fører i sæt (1-0), også vinder næste sæt
    const FOERER_VINDER = 0.65;

    function graenser(gameMode) {
        return gameMode === '21' ? { vind: 21, midt: 11 } : { vind: 15, midt: 8 };
    }

    // "21-17" eller { score: '21-17' } → [21, 17]
    function saetTal(s) {
        const p = String((s && typeof s === 'object' ? s.score : s) || '').split('-');
        return [parseInt(p[0], 10) || 0, parseInt(p[1], 10) || 0];
    }

    // Point i et sæt i alt, når det spilles færdigt (fx 21 + ca. 16)
    function pointISaet(vind) {
        return Math.round(vind * 1.8);
    }

    /** Færdige kampes længde i sekunder → et tempo (sek. pr. point), eller null */
    function tempoFraKampe(varigheder, gameMode) {
        const v = (varigheder || []).filter(x => Number.isFinite(x) && x > 120).sort((a, b) => a - b);
        if (v.length < 3) return null;
        const median = v[Math.floor(v.length / 2)];
        const { vind } = graenser(gameMode);
        // En typisk kamp: 2,4 sæt, en pause ved midten i hvert og to sætpauser
        const saet = 2.4;
        const pauser = (saet - 1) * PAUSE_SAET_SEK + saet * PAUSE_MIDT_SEK;
        return Math.max(8, (median - pauser) / (saet * pointISaet(vind)));
    }

    /**
     * Skøn over resten af kampen.
     *  k: { score: [a, b], games: [x, y], saet: ['21-17', ...] (afsluttede sæt),
     *       elapsedSec, gameMode, setsToWin, pauseSekTilbage (kørende pause, ellers 0),
     *       mellemSaet (pausen mellem sæt: pointene er stadig det afsluttede sæts),
     *       midtPauseTaget (pausen ved 11/8 er taget i sættet) }
     *  tempo: sekunder pr. point fra dagens kampe (tempoFraKampe) eller null
     * Returnerer { sek, sikker } — sek til kampen er slut; sikker = nok point
     * til, at kampens eget tempo vejer mest.
     */
    function restTid(k, tempo = null) {
        const { vind, midt } = graenser(k.gameMode);
        const tilSejr = k.setsToWin === 1 ? 1 : 2;
        const afsluttede = (k.saet || []).map(saetTal);
        const [a, b] = k.mellemSaet ? [0, 0] : (k.score || [0, 0]).map(n => n || 0);

        // Kampens eget tempo: spillet tid uden pauserne / spillede point
        const spillet = afsluttede.reduce((s, [x, y]) => s + x + y, 0) + a + b;
        // Pausen, der kører nu, er kun delvist gået (mellem sæt: 2 min, ellers 1 min)
        const koerende = k.pauseSekTilbage > 0
            ? (k.mellemSaet ? PAUSE_SAET_SEK : PAUSE_MIDT_SEK) - k.pauseSekTilbage : 0;
        const pauser = afsluttede.length * PAUSE_MIDT_SEK
            + Math.max(0, afsluttede.length - (k.mellemSaet ? 1 : 0)) * PAUSE_SAET_SEK
            + (!k.mellemSaet && (k.midtPauseTaget || Math.max(a, b) > midt) && !(k.pauseSekTilbage > 0) ? PAUSE_MIDT_SEK : 0)
            + Math.max(0, koerende);
        const spilletSek = Math.max(0, (k.elapsedSec || 0) - pauser);
        const standard = tempo || STANDARD_SEK_PR_POINT;
        const sekPrPoint = (spilletSek + VAEGT_POINT * standard) / (spillet + VAEGT_POINT);

        // Resten af dette sæt: den førende mangler (vind - førende) point, og den
        // anden får omtrent sin andel af dem
        const foer = Math.max(a, b), bag = Math.min(a, b);
        const mangler = Math.max(1, vind - foer);
        const andel = Math.min(1, Math.max(0.5, (bag + 2) / (foer + 2)));
        let point = k.mellemSaet ? 0 : mangler * (1 + andel);
        let pauseSek = k.pauseSekTilbage || 0;
        if (!k.mellemSaet && !k.midtPauseTaget && foer < midt) pauseSek += PAUSE_MIDT_SEK;

        // Sæt efter dette. Hvem vinder sættet? Jo større føring og jo færre point
        // tilbage, jo mere sikkert (20-12: 90 %, 5-5: 50 %)
        const x = (k.games && k.games[0]) || 0, y = (k.games && k.games[1]) || 0;
        const efter = (gx, gy) => {
            if (Math.max(gx, gy) >= tilSejr) return 0;
            // Lige (1-1): ét sæt mere. 1-0: ét, og et tredje, hvis den bagerste vinder det
            return gx === gy ? 1 : 1 + (1 - FOERER_VINDER);
        };
        let flereSaet;
        if (k.mellemSaet) {
            flereSaet = efter(x, y);
        } else {
            const p1 = 0.5 + 0.45 * (a - b) / (Math.abs(a - b) + mangler);
            flereSaet = p1 * efter(x + 1, y) + (1 - p1) * efter(x, y + 1);
        }
        point += flereSaet * pointISaet(vind);
        // Hvert nyt sæt: en sætpause før (undtagen den, der kører nu) og pausen ved midten
        pauseSek += flereSaet * PAUSE_MIDT_SEK
            + Math.max(0, flereSaet - (k.mellemSaet ? 1 : 0)) * PAUSE_SAET_SEK;

        return { sek: Math.round(point * sekPrPoint + pauseSek), sikker: spillet >= VAEGT_POINT };
    }

    /** En hel kamp, der ikke er begyndt (venter på start) */
    function helKamp(gameMode, tempo = null, setsToWin = 2) {
        return restTid({ score: [0, 0], games: [0, 0], saet: [], elapsedSec: 0, gameMode, setsToWin }, tempo).sek;
    }

    return { restTid, helKamp, tempoFraKampe, saetTal, STANDARD_SEK_PR_POINT };
});
