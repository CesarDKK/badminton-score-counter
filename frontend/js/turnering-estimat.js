/**
 * Hvornår er kampen på banen færdig? (turneringens kontrolcenter i admin)
 *
 * Et skøn ud fra kampens eget tempo: sekunder pr. point indtil nu (uden
 * pauserne), de point der mangler i sættet, og de sæt der kan komme endnu —
 * med to udfald (2 eller 3 sæt). Tidligt i kampen vejer dagens tempo mest — dagens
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
     * Skøn over resten af kampen — to udfald i stedet for et gennemsnit: kampen
     * slutter i færrest mulige sæt (kort), eller den går til det afgørende sæt
     * (lang). Et gennemsnit af de to rammer aldrig den enkelte kamp.
     *  k: { score: [a, b], games: [x, y], saet: ['21-17', ...] (afsluttede sæt),
     *       elapsedSec, gameMode, setsToWin, pauseSekTilbage (kørende pause, ellers 0),
     *       mellemSaet (pausen mellem sæt: pointene er stadig det afsluttede sæts),
     *       midtPauseTaget (pausen ved 11/8 er taget i sættet) }
     *  tempo: sekunder pr. point fra dagens kampe (tempoFraKampe) eller null
     * Returnerer { kort, lang, sek (= kort), sikker } i sekunder til kampen er
     * slut; lang === kort, når der ikke kan komme flere sæt end de nødvendige
     * (1-1, det afgørende sæt, golden set). sikker = nok point til, at kampens
     * eget tempo vejer mest.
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
        const point = k.mellemSaet ? 0 : mangler * (1 + andel);
        let pauseSek = k.pauseSekTilbage || 0;
        if (!k.mellemSaet && !k.midtPauseTaget && foer < midt) pauseSek += PAUSE_MIDT_SEK;
        const nu = point * sekPrPoint + pauseSek;

        // Hele sæt efter det, der spilles nu (mellem sæt: games tæller allerede
        // det afsluttede sæt med)
        const x = (k.games && k.games[0]) || 0, y = (k.games && k.games[1]) || 0;
        const igang = k.mellemSaet ? 0 : 1;
        const faerrest = Math.max(0, tilSejr - Math.max(x, y) - igang);
        const flest = Math.max(0, 2 * tilSejr - 1 - x - y - igang);
        // Hvert nyt sæt: en sætpause før (undtagen den, der kører nu) og pausen ved midten
        const saetSek = (n) => n * pointISaet(vind) * sekPrPoint + n * PAUSE_MIDT_SEK
            + Math.max(0, n - (k.mellemSaet ? 1 : 0)) * PAUSE_SAET_SEK;

        const kort = Math.round(nu + saetSek(faerrest));
        const lang = Math.round(nu + saetSek(flest));
        return { kort, lang, sek: kort, sikker: spillet >= VAEGT_POINT };
    }

    /** En hel kamp, der ikke er begyndt (venter på start): færrest mulige sæt */
    function helKamp(gameMode, tempo = null, setsToWin = 2) {
        return restTid({ score: [0, 0], games: [0, 0], saet: [], elapsedSec: 0, gameMode, setsToWin }, tempo).sek;
    }

    return { restTid, helKamp, tempoFraKampe, saetTal, STANDARD_SEK_PR_POINT };
});
