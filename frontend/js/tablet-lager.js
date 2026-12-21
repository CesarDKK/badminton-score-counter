/**
 * Tablettens eget lager (localStorage), så intet går tabt uden net:
 *
 *  1. KOPI af den kamp, der tælles. Skrives ved hvert point, FØR det sendes.
 *     Genindlæses siden, før serveren har fået det seneste (eller helt uden
 *     net), fortsættes der fra kopien.
 *  2. KØ med resultater, der ikke er nået frem (kamphistorik, holdkamp og
 *     turnering). Sendes igen, til serveren har svaret — også efter genindlæsning.
 *  3. RYDNING: "Ny kamp" uden net. Banen ryddes på serveren, når den svarer.
 *
 * Alt er pr. bane og kun på denne enhed. Virker localStorage ikke (privat
 * tilstand), er køen kun i hukommelsen, og siden opfører sig ellers som før.
 *
 * Bruges af court-script-v3.js. Testes i backend/tests/unit/tablet-lager.test.js.
 */
(function (rod) {
    const KOPI_MAKS_MS = 6 * 60 * 60 * 1000;
    const RYDNING_MAKS_MS = 12 * 60 * 60 * 1000;
    // Serveren tager højst imod en kamp, der er to døgn gammel (matchHistory.js)
    const KOE_MAKS_MS = 48 * 60 * 60 * 1000;

    function opret(bane, lager) {
        const noegle = (navn) => `bt${navn}:${bane}`;
        let koe = null;   // kopien i hukommelsen gælder, også når lageret er fuldt

        const laes = (navn) => {
            try { return JSON.parse(lager.getItem(noegle(navn)) || 'null'); } catch (e) { return null; }
        };
        const skriv = (navn, v) => {
            try {
                if (v === null) lager.removeItem(noegle(navn));
                else lager.setItem(noegle(navn), JSON.stringify(v));
                return true;
            } catch (e) { return false; }
        };
        const frisk = (v, maks, nu) => !!v && typeof v === 'object' && nu - v.at >= -60000 && nu - v.at < maks;

        return {
            gemKopi: (kopi, nu = Date.now()) => skriv('Kopi', { ...kopi, at: nu }),
            hentKopi(nu = Date.now()) {
                const k = laes('Kopi');
                return frisk(k, KOPI_MAKS_MS, nu) && k.state && k.state.player1 && k.state.player2 ? k : null;
            },
            sletKopi: () => skriv('Kopi', null),

            koe(nu = Date.now()) {
                if (!koe) { const k = laes('Koe'); koe = Array.isArray(k) ? k : []; }
                koe = koe.filter(p => frisk(p, KOE_MAKS_MS, nu));
                return koe;
            },
            // Tilføj eller opdatér en post (samme id)
            gemPost(post) {
                const k = this.koe();
                const i = k.findIndex(p => p.id === post.id);
                if (i >= 0) k[i] = post; else k.push(post);
                return skriv('Koe', k);
            },
            sletPost(id) {
                koe = this.koe().filter(p => p.id !== id);
                skriv('Koe', koe.length ? koe : null);
            },

            gemRydning: (r, nu = Date.now()) => skriv('Rydning', { ...r, at: nu }),
            hentRydning(nu = Date.now()) {
                const r = laes('Rydning');
                return frisk(r, RYDNING_MAKS_MS, nu) ? r : null;
            },
            sletRydning: () => skriv('Rydning', null)
        };
    }

    // Er det samme kamp på banen? En tom bane, eller mindst ét fælles navn (admin
    // kan have rettet et af dem)
    const STANDARD = new Set(['Spiller 1', 'Spiller 2', 'Makker 1', 'Makker 2']);
    function sammeSpillere(a, b) {
        const navne = (s) => [s.player1, s.player2].flatMap(p => [p && p.name, p && p.name2]).filter(n => n && !STANDARD.has(n));
        const nb = navne(b);
        return !nb.length || navne(a).some(n => nb.includes(n));
    }

    // Må kopien lægges oven i serverens tilstand? Kun når serveren ikke har
    // fået andet end det, denne enhed selv har sendt: samme regel som under
    // spil — tælleren bestemmer point, men en anden tæller, et indtastet
    // resultat eller en ryddet bane vinder altid over kopien.
    function kopiGaelder(kopi, server, mig) {
        if (!kopi || !kopi.usendt || !server) return false;
        if (server.resultOutcome) return false;
        if (server.matchStartTime) return !!server.taeller && server.taeller.kort === mig;
        // Kampen er begyndt her, men starten nåede aldrig frem
        if (server.taeller && server.taeller.kort !== mig) return false;
        return !!kopi.startUsendt
            && ((server.version || 0) === (kopi.state.version || 0) || sammeSpillere(kopi.state, server));
    }

    // Kopien i samme form som serverens svar, regnet frem til nu
    function kopiSomTilstand(kopi, nu = Date.now()) {
        const s = kopi.state;
        const gaaet = Math.max(0, (nu - kopi.at) / 1000);
        const iGang = s.matchStartTime && !s.matchEndTime;
        const pause = s.restBreakActive && s.restBreakStartedAt
            ? Math.max(0, Math.ceil((s.restBreakDuration || 60) - (nu - s.restBreakStartedAt) / 1000))
            : (s.restBreakSecondsLeft || 0);
        return { ...s, restBreakSecondsLeft: pause, elapsedSeconds: Math.floor((kopi.sek || 0) + (iGang ? gaaet : 0)) };
    }

    // Skal et fejlet kald prøves igen? Et afslag (4xx) ændrer sig ikke ved at
    // vente — undtagen udløbet adgang (fornyes) og for mange kald
    function skalProevesIgen(fejl) {
        const s = fejl && fejl.status;
        return !s || s >= 500 || s === 401 || s === 408 || s === 429;
    }

    const nyId = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

    const ud = { opret, kopiGaelder, kopiSomTilstand, skalProevesIgen, nyId, KOPI_MAKS_MS, KOE_MAKS_MS };
    if (typeof module !== 'undefined' && module.exports) module.exports = ud;
    else rod.TabletLager = ud;
})(typeof window !== 'undefined' ? window : globalThis);
