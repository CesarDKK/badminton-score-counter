/**
 * Pointreglerne for en kamp — uden database, net og skærm.
 *
 * Én kilde til reglerne: tabletten (court-script-v3.js) tæller med dem i
 * browseren, og serveren (backend/taeller/regler.js) med de samme, så en enhed,
 * der ikke selv kan reglerne (uret), ender i præcis samme tilstand. UMD: virker
 * både som <script> (window.TaellerRegler) og som require() på serveren.
 *
 * Reglerne er flyttet uændret ud af tabletten: serv, double-pladser, pause ved
 * 11 (8 i 15/21), sæt, sideskift i afgørende sæt, golden set, pladsbyt og
 * fortryd (20 tryk). backend/tests/unit/taeller-regler.test.js afspiller kampe,
 * der blev spillet på tabletten FØR flytningen (scripts/taeller-sammenlign.js),
 * og kræver samme tilstand efter hvert tryk. De optagne kampe er facit for
 * reglerne — tabletten regner nu selv med denne fil, så en ny optagelse
 * sammenligner ikke længere med noget uafhængigt.
 *
 * Tilstanden har tablettens feltnavne (player1/player2, servingTeam, ...), så
 * den gemmes i game_states og vises af TV, Oversigt og tablet uden ændringer.
 * Funktionerne ændrer tilstanden på stedet og returnerer, hvad der skete
 * ({ ok, haendelser }) — skærmen viser selv "Sæt vundet", pausens nedtælling
 * og lignende ud fra hændelserne.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.TaellerRegler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const HISTORIK_MAKS = 20;

    // Spilletypen: 15/21 er standard i hele systemet (settings, courts, tablet,
    // TV, resultat-indtastning) — kun '21' giver 21/30, så en gemt tilstand
    // uden gameMode regnes til 15
    const kort = (st) => st.gameMode !== '21';
    // Point i et sæt og loftet: 21/30 eller 15/21
    const saetGraense = (st) => (kort(st) ? { vind: 15, maks: 21 } : { vind: 21, maks: 30 });
    // Pause og sideskift i afgørende sæt ved 11 (21/30) eller 8 (15/21)
    const midtpunkt = (st) => (kort(st) ? 8 : 11);
    // Sæt der skal vindes: 2 — 1 i golden set (holdkamp, § 7 stk. 1 e)
    const saetForSejr = (st) => st.setsToWin || 2;

    // taget: pausen ved 11 tages én gang pr. sæt (restBreakTaken)
    const PAUSE_11 = { sek: 60, titel: 'Pause 1 minut', taget: true };
    const PAUSE_SAET = { sek: 120, titel: 'Pause mellem Sæt - 2 Minutter', taget: false };

    function nyKamp({ navne = {}, isDoubles = false, gameMode = '15', setsToWin = 2 } = {}) {
        return {
            player1: { name: navne.p1 || 'Spiller 1', name2: navne.p1b || 'Makker 1', score: 0, games: 0 },
            player2: { name: navne.p2 || 'Spiller 2', name2: navne.p2b || 'Makker 2', score: 0, games: 0 },
            isDoubles: !!isDoubles,
            gameMode: gameMode === '21' ? '21' : '15',
            setsToWin: setsToWin === 1 ? 1 : 2,
            isActive: false,
            matchStartTime: null,
            matchEndTime: null,
            matchCompleted: false,
            decidingGameSwitched: false,
            sidesManuallySwitched: false,
            // Står den side, der begyndte som player2, nu i player1? Skiftes ved
            // hvert sideskift. Navnene kan ikke afgøre det, når de er ens på
            // begge sider ("Emil" mod "Emil") — så bruger uret og TV'et dette (nr. 28)
            sidesSwapped: false,
            setScoresHistory: [],
            restBreakTaken: false,
            restBreakActive: false,
            restBreakSecondsLeft: 0,
            restBreakTitle: '',
            restBreakDuration: 60,
            restBreakStartedAt: null,
            servingPlayer: null,
            initialServer: null,
            servingTeam: null,
            servingPlayerOnTeam: null,
            team1RightCourt: 1,
            team2RightCourt: 1,
            betweenSets: false,
            timerSeconds: 0,
            history: [],
            pointLog: { fra: 0, p: [] }
        };
    }

    // ---- Pointloggen (dommersedlen) ----
    //
    // Hver duel, som den blev talt, uanset hvor siderne står: side 0 = den side, der
    // var player1 ved kampens start (sidesSwapped falsk), 1 = den anden.
    //   [tid (sek.), vindende side, server i næste duel (1/2 på holdet)]
    // og i sættets første duel desuden [.., servende side, første server, første modtager].
    // fra: antal dueller før dem i p. En enhed, der overtager kampen eller genindlæser,
    // kender kun sine egne; serveren sætter dem sammen (config/dommerseddel.js).
    const sideNr = (st, n) => ((n === 2) !== !!st.sidesSwapped ? 1 : 0);
    const saetTal = (s) => {
        const m = /(\d+)\s*-\s*(\d+)/.exec(typeof s === 'string' ? s : (s && s.score) || '');
        return m ? [Number(m[1]), Number(m[2])] : [0, 0];
    };
    // Pointene i det sæt, der er i gang ([0, 0], når det netop er vundet: så står det i setScoresHistory)
    const iGang = (st) => (erSaetAfgjort(st) ? [0, 0] : [st.player1.score || 0, st.player2.score || 0]);
    const antalDueller = (st) => [...(st.setScoresHistory || []).map(saetTal), iGang(st)]
        .reduce((n, [a, b]) => n + a + b, 0);

    // Loggen for en kamp, der hentes undervejs
    const nyPointLog = (st) => ({ fra: antalDueller(st), p: [] });

    // Efter Fortryd: loggen passer til stillingen igen
    function afkortLog(st) {
        if (!st.pointLog) return;
        const n = antalDueller(st);
        const fra = Math.min(st.pointLog.fra, n);
        st.pointLog = { fra, p: st.pointLog.p.slice(0, n - fra) };
    }

    // ---- Dommertilstand (kort, bolde og skade) ----
    //
    // st.dommer findes kun, når tilstanden har været slået til i kampen:
    //   { til, srv, bolde, h, skade }
    // srv: det, admin har valgt for holdkampen/turneringskampen (null = intet).
    // bolde: brugte bolde, den første talt med. skade: seneste skade er i gang.
    // h: det, dommeren har noteret, i rækkefølge:
    //   [tid (sek.), 'G' gult | 'R' rødt | 'V' rødt, hvor pointet venter |
    //    'F' rødt før kampen, uden point | 'S' skade | 'T' trækker sig,
    //    side (som i pointloggen), spiller 1/2 på holdet,
    //    antal dueller i kampen før det, skadens længde i sek. (ellers 0)]
    // Et rødt kort giver modstanderen næste point, så duellen lige efter hører til det.
    //
    // Reglerne: Spilleregler for badminton § 16.7 og dommerinstruksen (ITTO) 5.17.
    // - Siden (i double parret) får højst én advarsel i kampen; derefter dømmes fejl.
    //   Et groft brud giver fejl med det samme.
    // - Kort i en pause gælder som i et sæt, men pointet gives først, når pausen er slut
    //   (5.17.6-8). Det samme gør vi, mens kampen står stille for en skade.
    // - Kort på banen, før kampen er begyndt, giver ikke point, men tæller med (5.17.10).
    const MAKS_BOLDE = 199, MAKS_NOTER = 60;
    const nyDommer = (til = true, srv = null) => ({ til, srv, bolde: 1, h: [], skade: false });

    function dommerNoter(st, type, n, spiller, nu = Date.now()) {
        const d = st.dommer;
        if (!d || !d.til || st.matchCompleted || d.h.length >= MAKS_NOTER) return false;
        if (!st.matchStartTime && type !== 'G' && type !== 'R') return false;
        if (type === 'S' && (d.skade || st.restBreakActive)) return false;
        if (type === 'G' && harAdvarsel(st, n)) return false;
        if (type === 'R') type = !st.matchStartTime ? 'F' : spilletStaarStille(st) ? 'V' : 'R';
        d.h.push([Math.floor(nu / 1000), type, sideNr(st, n), spiller === 2 ? 2 : 1, antalDueller(st), 0]);
        if (type === 'S') d.skade = true;
        return true;
    }

    const erRoedt = (type) => type === 'R' || type === 'V' || type === 'F';
    const harAdvarsel = (st, n) => !!st.dommer && st.dommer.h.some(x => x[1] === 'G' && x[2] === sideNr(st, n));
    const spilletStaarStille = (st) => !!(st.restBreakActive || erSaetAfgjort(st) || (st.dommer && st.dommer.skade));

    // Spillet går i gang igen: det næste røde kort, der venter på sit point, bliver til et
    // almindeligt. Svaret er den side (1/2), der skal have pointet, eller null
    function naesteVentendeRoede(st) {
        const x = st.dommer && !st.matchCompleted && st.matchStartTime && st.servingPlayer
            && !spilletStaarStille(st) && st.dommer.h.find(y => y[1] === 'V');
        if (!x) return null;
        x[1] = 'R';
        x[4] = antalDueller(st);
        return sideNr(st, 1) === x[2] ? 2 : 1;
    }

    const igangSkade = (d) => (d && d.skade ? [...d.h].reverse().find(x => x[1] === 'S') || null : null);

    function dommerSkadeSlut(st, nu = Date.now()) {
        const x = igangSkade(st.dommer);
        if (st.dommer) st.dommer.skade = false;
        if (x) x[5] = Math.max(1, Math.floor(nu / 1000) - x[0]);
        return !!x;
    }

    // Efter Fortryd: er et rødt korts point fortrudt, er kortet det også
    function afkortDommer(st) {
        const d = st.dommer;
        if (!d) return;
        const n = antalDueller(st);
        d.h = d.h.filter(x => x[1] !== 'R' || x[4] < n)
            .map(x => (x[4] > n ? [...x.slice(0, 4), n, x[5]] : x));
    }

    /**
     * Sedlen for kampen, som st står: { v, double, type, navne: [[navn, makker], [..]],
     * saet: [{ s: servende side, server, modtager, p: [[tid, side, server], ...] }] }.
     * Med dommer desuden bolde og noter (som st.dommer.h).
     * null, når loggen ikke er hel eller ikke passer til stillingen.
     */
    function bygSeddel(st) {
        const log = st.pointLog;
        if (!log || log.fra !== 0 || !log.p.length) return null;
        const saet = [];
        for (const [tid, side, server, s, server1, modtager] of log.p) {
            if (s !== undefined) saet.push({ s, server: server1, modtager, p: [] });
            if (!saet.length) return null;
            saet[saet.length - 1].p.push([tid, side, server]);
        }
        const facit = (st.setScoresHistory || []).map(saetTal);
        const nu = iGang(st);
        if (nu[0] + nu[1] > 0) facit.push(nu);
        const ens = (x, [a, b]) => {
            const n1 = x.p.filter(d => d[1] === 1).length, n0 = x.p.length - n1;
            return Math.max(n0, n1) === Math.max(a, b) && Math.min(n0, n1) === Math.min(a, b);
        };
        if (saet.length !== facit.length || !saet.every((x, i) => ens(x, facit[i]))) return null;
        const navne = [st.player1, st.player2].map(p => [p.name || '?',
            st.isDoubles && p.name2 && !/^Makker [12]$/.test(p.name2) ? p.name2 : null]);
        if (st.sidesSwapped) navne.reverse();
        const seddel = { v: 1, double: !!st.isDoubles, type: st.gameMode === '21' ? '21' : '15', navne, saet };
        const d = st.dommer;
        if (d && (d.til || d.h.length)) {
            seddel.bolde = d.bolde;
            seddel.noter = d.h.filter(x => x[1] !== 'R' || x[4] < log.p.length)
                .map(x => [...x.slice(0, 4), Math.min(x[4], log.p.length), x[5]]);
        }
        return seddel;
    }

    const vend = (n) => (n === 1 ? 2 : 1);

    function erSaetAfgjort(st) {
        const a = (st.player1 && st.player1.score) || 0, b = (st.player2 && st.player2.score) || 0;
        return vinderMed(st, a, b) || vinderMed(st, b, a);
    }

    function gemHistorik(st) {
        st.history.push({
            player1: { ...st.player1 },
            player2: { ...st.player2 },
            sidesManuallySwitched: st.sidesManuallySwitched,
            sidesSwapped: !!st.sidesSwapped,
            restBreakTaken: st.restBreakTaken,
            servingPlayer: st.servingPlayer,
            servingTeam: st.servingTeam,
            servingPlayerOnTeam: st.servingPlayerOnTeam,
            team1RightCourt: st.team1RightCourt,
            team2RightCourt: st.team2RightCourt,
            betweenSets: st.betweenSets,
            decidingGameSwitched: st.decidingGameSwitched,
            timerSeconds: st.timerSeconds,
            isActive: st.isActive,
            matchCompleted: st.matchCompleted,
            matchEndTime: st.matchEndTime,
            setScoresHistory: st.setScoresHistory.map(s => (s && typeof s === 'object' ? { ...s } : s))
        });
        if (st.history.length > HISTORIK_MAKS) st.history.shift();
    }

    function startPause(st, { sek, titel, taget }, nu) {
        st.restBreakActive = true;
        st.restBreakStartedAt = nu;
        st.restBreakDuration = sek;
        st.restBreakSecondsLeft = sek;
        st.restBreakTitle = titel;
        if (taget) st.restBreakTaken = true;
    }

    // Vandt side a sættet med ét point mere? (a/b er pointene som de står)
    const vinderMed = (st, a, b) => {
        const { vind, maks } = saetGraense(st);
        return (a >= vind && a - b >= 2) || a === maks;
    };

    // Sætbold/matchbold: 'set' | 'match' | null pr. side. Kun i en duel — ikke
    // før serveren er valgt, mellem sæt eller når kampen er slut
    function boldpoint(st) {
        const serverValgt = st.isDoubles ? st.servingTeam : st.servingPlayer;
        if (!serverValgt || !st.matchStartTime || st.matchEndTime || st.matchCompleted || st.betweenSets) {
            return { player1: null, player2: null };
        }
        const bold = (p, o) => (vinderMed(st, p.score + 1, o.score)
            ? (p.games === saetForSejr(st) - 1 ? 'match' : 'set') : null);
        return { player1: bold(st.player1, st.player2), player2: bold(st.player2, st.player1) };
    }

    // Begge hold skifter banehalvdel: navne, point, sæt, serv og (double) pladser.
    // teamNRightCourt er spilleren i HØJRE servefelt set fra spillerne selv.
    // midtISaet: sideskiftet ved 11 (8) i det afgørende sæt. Der bliver alle
    // stående i deres servefelt — Spilleregler for badminton (BWF 4.1) § 11.1.5:
    // "Spillerne skal først skifte servefelt, når de har servet og vundet et
    // point", § 11.1.3 (modtagerparten bliver stående) og § 8.2 (stillingen
    // bibeholdes). Før blev modtagerparret spejlet (nr. 29). Mellem sæt vælger
    // parrene selv (§ 11.6), så dér er pladserne uændret fra før.
    function skiftSider(st, { midtISaet = false } = {}) {
        [st.player1, st.player2] = [
            { ...st.player1, name: st.player2.name, name2: st.player2.name2, score: st.player2.score, games: st.player2.games },
            { ...st.player2, name: st.player1.name, name2: st.player1.name2, score: st.player1.score, games: st.player1.games }
        ];
        if (st.servingPlayer === 1 || st.servingPlayer === 2) st.servingPlayer = vend(st.servingPlayer);
        if (st.servingTeam === 1 || st.servingTeam === 2) st.servingTeam = vend(st.servingTeam);
        if (st.isDoubles) {
            const t1 = st.team1RightCourt;
            if (midtISaet) {
                st.team1RightCourt = st.team2RightCourt;
                st.team2RightCourt = t1;
            } else {
                st.team1RightCourt = vend(st.team2RightCourt);
                st.team2RightCourt = vend(t1);
            }
        }
        st.sidesManuallySwitched = true;
        st.sidesSwapped = !st.sidesSwapped;
    }

    // "Skift side"-knappen: kun før kampen er i gang (eller efter den er slut)
    function skiftSide(st) {
        if (st.matchStartTime && !st.matchEndTime) return { ok: false, haendelser: [] };
        skiftSider(st);
        return { ok: true, haendelser: [] };
    }

    // Double: serveren står i højre side ved lige point, venstre ved ulige
    function retDoubleServeposition(st) {
        if (!st.isDoubles || !st.servingTeam || !st.servingPlayerOnTeam) return;
        const point = st.servingTeam === 1 ? st.player1.score : st.player2.score;
        const server = st.servingPlayerOnTeam;
        const hoejre = point % 2 === 0 ? server : vend(server);
        if (st.servingTeam === 1) st.team1RightCourt = hoejre; else st.team2RightCourt = hoejre;
    }

    function opdaterServ(st, vinder) {
        if (!st.isDoubles) {
            if (vinder !== st.servingPlayer) st.servingPlayer = vinder;
            return;
        }
        if (vinder === st.servingTeam) {
            // Det serverende hold vandt: samme spiller server, men bytter side
            if (st.servingTeam === 1) st.team1RightCourt = vend(st.team1RightCourt);
            else st.team2RightCourt = vend(st.team2RightCourt);
        } else {
            st.servingTeam = vinder;
        }
        const point = vinder === 1 ? st.player1.score : st.player2.score;
        const hoejre = vinder === 1 ? st.team1RightCourt : st.team2RightCourt;
        st.servingPlayerOnTeam = point % 2 === 0 ? hoejre : vend(hoejre);
        st.servingPlayer = st.servingTeam;
    }

    // Sætpausen er slut: nyt sæt, siderne byttes (tablettens mellemSaet)
    function nytSaet(st) {
        st.player1.score = 0;
        st.player2.score = 0;
        st.restBreakTaken = false;
        // Vinderen af sættet server — samme spiller fortsætter i double
        if (st.player1.games > st.player2.games) {
            st.servingPlayer = 1;
            if (st.isDoubles) { st.servingTeam = 1; st.betweenSets = true; }
        } else if (st.player2.games > st.player1.games) {
            st.servingPlayer = 2;
            if (st.isDoubles) { st.servingTeam = 2; st.betweenSets = true; }
        } else if (st.isDoubles) {
            st.betweenSets = true;   // 1-1: samme server
        }
        st.decidingGameSwitched = false;
        skiftSider(st);
        // Double: serveren starter i højre side
        if (st.isDoubles && st.betweenSets && st.servingTeam && st.servingPlayerOnTeam) {
            if (st.servingTeam === 1) st.team1RightCourt = st.servingPlayerOnTeam;
            else st.team2RightCourt = st.servingPlayerOnTeam;
        }
    }

    function vaelgServer(st, side) {
        if (st.matchStartTime || (side !== 1 && side !== 2)) return { ok: false, haendelser: [] };
        st.servingTeam = side;
        st.servingPlayer = side;
        st.initialServer = side;
        if (st.isDoubles) st.servingPlayerOnTeam = side === 1 ? st.team1RightCourt : st.team2RightCourt;
        st.isActive = true;
        return { ok: true, haendelser: [] };
    }

    function startKamp(st, nu = Date.now()) {
        if (!st.servingPlayer || st.matchStartTime) return { ok: false, haendelser: [] };
        st.matchStartTime = nu;
        st.isActive = true;
        return { ok: true, haendelser: ['start'] };
    }

    // Point til side 1 eller 2 (player1/player2, som de står nu). vinder: den
    // side, der netop vandt sættet eller kampen (hændelsen 'saet'/'kamp'), ellers null
    function point(st, side, nu = Date.now()) {
        const nej = { ok: false, haendelser: [], vinder: null };
        if (st.matchCompleted || (side !== 1 && side !== 2)) return nej;
        if (st.restBreakActive && erSaetAfgjort(st)) return nej;   // sætpausen: sættet er vundet
        if (!st.servingPlayer) return nej;

        const haendelser = [];
        gemHistorik(st);

        if (st.betweenSets && st.isDoubles) {
            st.betweenSets = false;
            if (st.servingPlayerOnTeam === null) {
                st.servingPlayerOnTeam = st.servingTeam === 1 ? st.team1RightCourt : st.team2RightCourt;
            }
        }

        const foerste = st.player1.score === 0 && st.player2.score === 0 &&
            st.player1.games === 0 && st.player2.games === 0 && !st.matchStartTime;

        // Sættets første duel: hvem server, og hvem modtager (i højre servefelt)
        const saetStart = st.player1.score === 0 && st.player2.score === 0 ? [
            sideNr(st, st.servingPlayer),
            (st.isDoubles && st.servingPlayerOnTeam) || 1,
            st.isDoubles ? (st.servingTeam === 1 ? st.team2RightCourt : st.team1RightCourt) : 1
        ] : [];

        if (side === 1) st.player1.score++; else st.player2.score++;
        opdaterServ(st, side);
        if (st.pointLog) {
            st.pointLog.p.push([Math.floor(nu / 1000), sideNr(st, side), st.isDoubles ? st.servingPlayerOnTeam : 1, ...saetStart]);
        }

        if (foerste) {
            st.matchStartTime = nu;
            st.isActive = true;
            haendelser.push('start');
        }

        // Pausen ved 11 (8) — én gang pr. sæt
        if (!st.restBreakTaken && !st.restBreakActive &&
            (st.player1.score === midtpunkt(st) || st.player2.score === midtpunkt(st))) {
            startPause(st, PAUSE_11, nu);
            haendelser.push('pause');
        }

        // Sideskift ved 11 (8) i det afgørende sæt
        const afgoerende = saetForSejr(st) - 1;
        if (st.player1.games === afgoerende && st.player2.games === afgoerende &&
            (st.player1.score === midtpunkt(st) || st.player2.score === midtpunkt(st)) && !st.decidingGameSwitched) {
            st.decidingGameSwitched = true;
            skiftSider(st, { midtISaet: true });
            retDoubleServeposition(st);
            haendelser.push('sideskift');
        }

        const a = st.player1.score, b = st.player2.score;
        const vinder = vinderMed(st, a, b) ? 1 : vinderMed(st, b, a) ? 2 : null;
        if (vinder) {
            st.setScoresHistory.push({
                player1Name: st.player1.name,
                player1Name2: st.player1.name2 || null,
                player2Name: st.player2.name,
                player2Name2: st.player2.name2 || null,
                score: `${a}-${b}`,
                // Siderne, som de stod i sættet (se sidesSwapped)
                byttet: !!st.sidesSwapped
            });
            const v = vinder === 1 ? st.player1 : st.player2;
            v.games++;
            if (v.games >= saetForSejr(st)) {
                st.matchEndTime = nu;
                st.matchCompleted = true;
                haendelser.push('kamp');
            } else {
                startPause(st, PAUSE_SAET, nu);
                haendelser.push('saet');
            }
        }
        return { ok: true, haendelser, vinder };
    }

    // Pausen slutter (tiden er gået, eller den springes over). Var det sætpausen,
    // begynder næste sæt
    function afslutPause(st) {
        if (!st.restBreakActive) return { ok: false, haendelser: [] };
        const saetVundet = erSaetAfgjort(st);
        st.restBreakActive = false;
        st.restBreakSecondsLeft = 0;
        st.restBreakTitle = '';
        if (saetVundet) {
            nytSaet(st);
            return { ok: true, haendelser: ['nyt-saet'] };
        }
        return { ok: true, haendelser: [] };
    }

    // Double, før kampen eller mellem sæt: holdets to spillere bytter plads
    function bytPladser(st, hold) {
        if (!st.isDoubles || (st.matchStartTime && !st.betweenSets) || (hold !== 1 && hold !== 2)) {
            return { ok: false, haendelser: [] };
        }
        if (hold === 1) st.team1RightCourt = vend(st.team1RightCourt);
        else st.team2RightCourt = vend(st.team2RightCourt);
        if (st.servingTeam) st.servingPlayerOnTeam = st.servingTeam === 1 ? st.team1RightCourt : st.team2RightCourt;
        return { ok: true, haendelser: [] };
    }

    // Kun serveren er valgt (ingen point endnu) — så fortryder Fortryd valget
    function kunServerValgt(st) {
        const serverValgt = st.isDoubles ? st.servingTeam : st.servingPlayer;
        const ingenPoint = !st.player1.score && !st.player2.score && !st.player1.games && !st.player2.games;
        return !!(serverValgt && ingenPoint);
    }

    // Har Fortryd noget at gøre? Tabletten skjuler knappen, når svaret er nej
    function kanFortryde(st) {
        return kunServerValgt(st) || !!(st.history && st.history.length > 0);
    }

    function fortryd(st) {
        if (kunServerValgt(st)) {
            // Kun serveren er valgt: valget fortrydes
            st.servingPlayer = null;
            st.initialServer = null;
            st.servingTeam = null;
            st.servingPlayerOnTeam = null;
            st.isActive = false;
            st.matchStartTime = null;
            st.timerSeconds = 0;
            return { ok: true, haendelser: ['server-fortrudt'] };
        }
        const f = st.history.pop();
        if (!f) return { ok: false, haendelser: [] };
        // En kørende pause annulleres — uden at næste sæt begynder
        if (st.restBreakActive) {
            st.restBreakActive = false;
            st.restBreakSecondsLeft = 0;
            st.restBreakTitle = '';
        }
        st.player1 = { ...st.player1, ...f.player1 };
        st.player2 = { ...st.player2, ...f.player2 };
        st.sidesManuallySwitched = f.sidesManuallySwitched || false;
        st.sidesSwapped = !!f.sidesSwapped;
        st.restBreakTaken = f.restBreakTaken || false;
        st.servingPlayer = f.servingPlayer;
        st.servingTeam = f.servingTeam;
        st.servingPlayerOnTeam = f.servingPlayerOnTeam;
        st.team1RightCourt = f.team1RightCourt;
        st.team2RightCourt = f.team2RightCourt;
        st.betweenSets = f.betweenSets;
        st.decidingGameSwitched = f.decidingGameSwitched;
        st.timerSeconds = f.timerSeconds;
        st.isActive = f.isActive;
        st.matchCompleted = f.matchCompleted || false;
        st.matchEndTime = f.matchEndTime || null;
        if (Array.isArray(f.setScoresHistory)) st.setScoresHistory = f.setScoresHistory;
        afkortLog(st);
        afkortDommer(st);
        return { ok: true, haendelser: ['fortrudt'] };
    }

    // Tilstanden kort, til sammenligning med tabletten og til logs:
    // "point|sæt|serv|pladser|mellem sæt, sideskift|pause|slut|navne|sæthistorik"
    function signatur(st) {
        const b = (v) => (v ? 1 : 0);
        return [
            `${st.player1.score}-${st.player2.score}`,
            `${st.player1.games}-${st.player2.games}`,
            `s${st.servingPlayer || 0}t${st.servingTeam || 0}p${st.servingPlayerOnTeam || 0}`,
            `r${st.team1RightCourt}${st.team2RightCourt}`,
            `b${b(st.betweenSets)}d${b(st.decidingGameSwitched)}`,
            `P${b(st.restBreakActive)}${st.restBreakActive ? st.restBreakDuration : ''}T${b(st.restBreakTaken)}`,
            `c${b(st.matchCompleted)}a${b(st.isActive)}`,
            `${st.player1.name}/${st.player1.name2};${st.player2.name}/${st.player2.name2}`,
            st.setScoresHistory.map(s => `${s.player1Name}${s.player1Name2 ? '&' + s.player1Name2 : ''} ${s.score} ${s.player2Name}${s.player2Name2 ? '&' + s.player2Name2 : ''}`).join(',')
        ].join('|');
    }

    // ---- Et indtastet resultat (admins "Indtast resultat") ----
    //
    // Er sættet [a, b] et færdigspillet sæt efter grænserne (vind/maks)? Vinderen
    // har nået vind med 2 foran — over vind kun med præcis 2 (ellers var sættet
    // slut før) — eller loftet maks (fx 30-29 og 30-28 i 21/30).
    function saetSlut([a, b], { vind, maks }) {
        const w = Math.max(a, b), l = Math.min(a, b);
        if (w === vind) return l <= vind - 2;
        if (w > vind && w < maks) return w - l === 2;
        return w === maks && l >= maks - 2;
    }
    // Et sæt, der blev stoppet undervejs: ingen har vundet det endnu, og det
    // kunne være nået (18-10 i 15/21 kan ikke: sættet sluttede ved 15)
    function saetUafsluttet([a, b], { vind, maks }) {
        const w = Math.max(a, b), l = Math.min(a, b);
        return w < vind || (l >= vind - 1 && w - l <= 1 && w < maks);
    }

    /**
     * Tjek et indtastet resultat. saet: [[a, b], ...] (side 1 først, kun de
     * udfyldte sæt, i rækkefølge). gameMode '15' (15/21) eller '21' (21/30);
     * null = ukendt (turneringer: rækken kan spille begge) — så skal alle sæt
     * passe til den samme. setsToWin 1 (golden set) eller 2. foerTid: kampen
     * blev stoppet (skade) — sidste sæt må være uafsluttet, og ingen har vundet.
     * → { ok: true, vinder: 1|2|null, gameMode } eller { ok: false, fejl }
     */
    function tjekResultat(saet, { gameMode = null, setsToWin = 2, foerTid = false } = {}) {
        const s = (saet || []).map(([a, b]) => [Number(a), Number(b)]);
        if (s.some(([a, b]) => !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0)) {
            return { ok: false, fejl: 'Sætscoren skal være hele tal.' };
        }
        if (!s.length) return { ok: false, fejl: 'Udfyld sætscoren.' };
        const maksSaet = 2 * setsToWin - 1;
        if (s.length > maksSaet) {
            return { ok: false, fejl: setsToWin === 1 ? 'Golden set er ét sæt.' : `En kamp har højst ${maksSaet} sæt.` };
        }
        const typer = gameMode ? [gameMode === '21' ? '21' : '15'] : ['15', '21'];
        const graense = (type) => saetGraense({ gameMode: type });
        const lovlig = typer.map(t => `${graense(t).vind} point (højst ${graense(t).maks})`).join(' eller ');
        const fejlListe = [];
        for (const type of typer) {
            const g = graense(type);
            const vundne = [0, 0];
            let fejl = null, ulovlig = false;
            for (let i = 0; i < s.length && !fejl; i++) {
                const [a, b] = s[i];
                const sidste = i === s.length - 1;
                if (vundne[0] >= setsToWin || vundne[1] >= setsToWin) {
                    fejl = `Kampen var afgjort efter ${i} sæt — sæt ${i + 1} skal være tomt.`;
                } else if (saetSlut([a, b], g)) {
                    vundne[a > b ? 0 : 1]++;
                    if (foerTid && sidste && Math.max(...vundne) >= setsToWin) {
                        fejl = 'Kampen blev spillet færdig — slå "Før tid" fra.';
                    }
                } else if (!(foerTid && sidste && saetUafsluttet([a, b], g))) {
                    ulovlig = true;
                    fejl = `Sæt ${i + 1} (${a}-${b}) er ikke en lovlig score — et sæt spilles til ${lovlig} og vindes med 2 point.`;
                }
            }
            if (!fejl && !foerTid && Math.max(...vundne) < setsToWin) {
                fejl = setsToWin === 1 ? 'Golden set skal spilles færdigt.'
                    : vundne[0] === 1 && vundne[1] === 1 ? 'Det står 1-1 i sæt — udfyld sæt 3.'
                    : 'Ingen har vundet 2 sæt endnu.';
            }
            if (!fejl) {
                const vinder = vundne[0] >= setsToWin ? 1 : vundne[1] >= setsToWin ? 2 : null;
                return { ok: true, vinder: foerTid ? null : vinder, gameMode: type };
            }
            fejlListe.push({ fejl, ulovlig });
        }
        // Ukendt spilletype: den fejl, hvor sættene ellers passede, siger mest
        return { ok: false, fejl: (fejlListe.find(f => !f.ulovlig) || fejlListe[0]).fejl };
    }

    return {
        tjekResultat,
        HISTORIK_MAKS, PAUSE_11, PAUSE_SAET,
        saetGraense, midtpunkt, erSaetAfgjort, boldpoint,
        nyKamp, vaelgServer, startKamp, point, afslutPause, nytSaet, skiftSide, skiftSider,
        bytPladser, fortryd, kanFortryde, signatur, nyPointLog, bygSeddel,
        MAKS_BOLDE, MAKS_NOTER, nyDommer, dommerNoter, dommerSkadeSlut, igangSkade, afkortDommer, antalDueller, sideNr,
        erRoedt, harAdvarsel, spilletStaarStille, naesteVentendeRoede
    };
});
