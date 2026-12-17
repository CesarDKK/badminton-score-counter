/* "Kræver handling" på Oversigt i admin — ren logik uden DOM, så den kan testes
 * (backend/tests/unit/admin-oversigt.test.js). Tegnes af admin-oversigt.js.
 *
 * Man ser kun det, man selv kan gøre noget ved (Jesper 2026-12-17): maaSe(side)
 * afgør, hvilke punkter der findes. Data, brugeren ikke har adgang til, hentes
 * slet ikke — så er listerne tomme her.
 */
(function (rod, lav) {
    if (typeof module === 'object' && module.exports) module.exports = lav();
    else rod.AdminHandling = lav();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // Et TV er først "væk" efter 3 minutter (det sender livstegn hvert 20. sekund,
    // og en genstart tager et par minutter) — og kun, mens der spilles på banen:
    // slukkede skærme i en tom hal er ikke en fejl. Efter 6 timer er det glemt.
    const TV_TAVS_SEK = 180;
    const TV_GLEM_SEK = 6 * 3600;
    const BATTERI_LAV = 20;
    const BATTERI_FRISK_SEK = 120;       // ældre tal = skærmen er slukket
    // Tabletten melder selv resultatet ind, når kampen slutter. Først når det ikke
    // er sket efter 45 sekunder, er der noget at gøre.
    const RESULTAT_FRIST_MS = 45 * 1000;

    const tid = (v) => { const t = v ? new Date(v).getTime() : NaN; return Number.isFinite(t) ? t : null; };

    function fristGaaet(state, nu) {
        const slut = tid(state && state.matchEndTime);
        return slut == null || nu - slut >= RESULTAT_FRIST_MS;
    }

    // Er der en kamp i gang (begyndt og ikke færdig)?
    function spilles(s) {
        if (!s || !s.isActive || s.matchCompleted) return false;
        return !!s.matchStartTime || [s.player1, s.player2].some(p => p && (p.score > 0 || p.games > 0));
    }

    function varighed(sek) {
        if (sek < 5400) return `${Math.max(1, Math.round(sek / 60))} min`;
        return `${Math.round(sek / 3600)} t`;
    }

    // ---- Sættene ----
    // [[15, 12], [11, 15]] set fra player1/player2, som de står nu. Siderne kan
    // være byttet mellem sættene, så hvert sæt vendes efter navnene.
    function saetTal(state) {
        const ren = (n) => String(n || '').trim();
        const p1 = [state.player1.name, state.player1.name2].map(ren).filter(Boolean);
        return (state.setScoresHistory || []).map(s => {
            let a, b, navn1;
            if (typeof s === 'string') {
                const m = /^(.*?)\s*(\d+)-(\d+)/.exec(s);
                if (!m) return null;
                [a, b, navn1] = [Number(m[2]), Number(m[3]), ren(m[1])];
            } else {
                const m = /^(\d+)-(\d+)$/.exec(ren(s && s.score));
                if (!m) return null;
                [a, b, navn1] = [Number(m[1]), Number(m[2]), ren(s.player1Name)];
            }
            const venstre = !navn1 || p1.some(n => n === navn1 || navn1.split(/\s*[&/]\s*/).includes(n));
            return venstre ? [a, b] : [b, a];
        }).filter(Boolean);
    }

    // Det, banekortet viser: de afsluttede sæt småt og det aktuelle sæt stort. Når
    // et sæt er vundet, står pointene stadig på banen, til næste sæt begynder —
    // så er det sæt det store tal og skal ikke stå to gange.
    function stilling(state) {
        const point = [state.player1.score || 0, state.player2.score || 0];
        const saet = saetTal(state);
        const sidste = saet[saet.length - 1];
        if (sidste && sidste[0] === point[0] && sidste[1] === point[1]) saet.pop();
        // Hvem er foran: vundne sæt, derefter point i det aktuelle sæt
        const s1 = state.player1.games || 0, s2 = state.player2.games || 0;
        let foran = 0;
        if (state.matchCompleted && (state.resultWinner === 1 || state.resultWinner === 2)) foran = state.resultWinner;
        else if (state.matchCompleted) foran = s1 > s2 ? 1 : s2 > s1 ? 2 : 0;
        else if (point[0] !== point[1]) foran = point[0] > point[1] ? 1 : 2;
        else foran = s1 > s2 ? 1 : s2 > s1 ? 2 : 0;
        return { saet, point, foran };
    }

    // ---- Skærme ----
    // Samme skærm kan stå der to gange (ny browser på samme PC): lever den nyeste,
    // er den gamle ikke væk.
    function tavseSkaerme(skaerme, states, nu) {
        const bane = new Map((states || []).map(s => [s.courtId, s]));
        const iGang = (n) => spilles(bane.get(n)) || spilles(bane.get(Number(n) + 100));   // 103 = halvbane 3B
        const noegle = (s) => `${s.tokenId || ''}|${s.navn || s.klientId}`;
        const lever = new Set((skaerme || []).filter(s => s.sekunderSiden < TV_TAVS_SEK).map(noegle));
        const set = new Set();
        return (skaerme || []).filter(s => {
            if (s.sekunderSiden < TV_TAVS_SEK || s.sekunderSiden > TV_GLEM_SEK) return false;
            if (lever.has(noegle(s)) || set.has(noegle(s))) return false;
            if (!(s.side === 'oversigt' ? (states || []).some(spilles) : iGang(s.bane))) return false;
            set.add(noegle(s));
            return true;
        });
    }

    // ---- Punkterne ----
    // d: { nu, maaSe, baneNavn, states, holdkampe, turneringer (programmet), skaerme,
    //      tablets: [{ ..., alder }], livestream, resultatFraBane, delkampNavn, goldenSet }
    // → [{ id, side, slags: 'kritisk' | 'advarsel', ikon, titel, tekst, knap }]
    function punkter(d) {
        const ud = [];
        const bane = new Map((d.states || []).map(s => [s.courtId, s]));

        if (d.maaSe('holdkamp')) {
            for (const tm of d.holdkampe || []) {
                for (const g of tm.games || []) {
                    const s = g.status === 'active' ? bane.get(g.court_number) : null;
                    if (!s || !fristGaaet(s, d.nu) || !d.resultatFraBane(g, s)) continue;
                    ud.push({
                        id: `hk-${g.id}`, side: 'holdkamp', slags: 'kritisk', ikon: 'advarsel', bane: g.court_number,
                        titel: `Bane ${d.baneNavn(g.court_number)}: resultatet mangler`,
                        tekst: `${d.delkampNavn(tm, g)} er færdig, men kom ikke ind i holdkampen`,
                        knap: { tekst: 'Hent resultat', hent: [tm.id, g.id] }
                    });
                }
                if (d.goldenSet(tm)) {
                    ud.push({
                        id: `gs-${tm.id}`, side: 'holdkamp', slags: 'kritisk', ikon: 'personer',
                        titel: 'Der skal spilles golden set',
                        tekst: `${tm.team1_name} – ${tm.team2_name} står 3–3`,
                        knap: { tekst: 'Vælg spillere', href: '#holdkamp' }
                    });
                }
            }
        }

        if (d.maaSe('tournament')) {
            for (const t of d.turneringer || []) {
                for (const k of t.kampe || []) {
                    const s = k.status === 'active' && k.bane ? bane.get(k.bane) : null;
                    if (!s || !s.isActive || !s.matchCompleted || !fristGaaet(s, d.nu)) continue;
                    if (![...(k.side1 || []), ...(k.side2 || [])].includes(s.player1.name)) continue;   // en anden kamp på banen
                    ud.push({
                        id: `tu-${k.id}`, side: 'tournament', slags: 'kritisk', ikon: 'advarsel', bane: k.bane,
                        titel: `Bane ${d.baneNavn(k.bane)}: resultatet mangler`,
                        tekst: `${k.raekke || 'Kampen'} er færdig, men resultatet er ikke meldt ind`,
                        knap: { tekst: 'Indtast resultat', href: '#tournament' }
                    });
                }
            }
        }

        if (d.maaSe('devicetokens')) {
            for (const s of tavseSkaerme(d.skaerme, d.states, d.nu)) {
                ud.push({
                    id: `tv-${s.klientId}`, side: 'devicetokens', slags: 'advarsel', ikon: 'tv',
                    titel: s.side === 'oversigt' ? 'Oversigtsskærmen svarer ikke' : `TV'et på bane ${s.bane} svarer ikke`,
                    tekst: `${s.navn ? `${s.navn} · ` : ''}intet livstegn i ${varighed(s.sekunderSiden)}`,
                    knap: { tekst: 'Se skærmen', href: '#device-tokens' }
                });
            }
        }

        // Batteriet må alle se (det står også på banekortet), men kun den, der har
        // Tablets og TV, får et link
        for (const b of d.tablets || []) {
            if (b.lader || b.procent > BATTERI_LAV || b.alder > BATTERI_FRISK_SEK) continue;
            ud.push({
                id: `ba-${b.tokenId}-${b.kort}`, side: 'devicetokens', slags: 'advarsel', ikon: 'batteri', bane: b.bane,
                titel: b.bane ? `Tabletten på bane ${d.baneNavn(b.bane)} har ${b.procent}\u00a0% strøm` : `${b.enhed || 'En tablet'} har ${b.procent}\u00a0% strøm`,
                tekst: spilles(bane.get(b.bane)) ? 'Der spilles på banen — sæt den til opladeren' : 'Sæt den til opladeren, før næste kamp',
                knap: d.maaSe('devicetokens') ? { tekst: 'Se tablet', href: '#device-tokens' } : null
            });
        }

        if (d.maaSe('livestream') && d.livestream) {
            const ls = d.livestream;
            for (const b of ls.baner || []) {
                if (!b.enabled) continue;
                const pc = (ls.kameraer || []).find(k => k.bane === b.bane);
                const st = pc && pc.status && pc.status.online ? pc.status : null;
                // YouTube-fejlen bliver stående, til det lykkes igen — den er kun noget
                // at gøre ved, mens banen skal sendes
                const fejl = (st && st.fejl) || (st && (st.skalSende || st.grund === 'youtube-fejl') && b.yt && b.yt.fejl) || null;
                if (!fejl) continue;
                ud.push({
                    id: `ls-${b.bane}`, side: 'livestream', slags: 'advarsel', ikon: 'kamera',
                    titel: `Livestream på bane ${b.bane} har en fejl`, tekst: String(fejl),
                    knap: { tekst: 'Se banen', href: '#livestream' }
                });
            }
            if (ls.youtube && ls.youtube.fejl) {
                ud.push({
                    id: 'ls-youtube', side: 'livestream', slags: 'advarsel', ikon: 'kamera',
                    titel: 'YouTube-kanalen skal forbindes igen', tekst: String(ls.youtube.fejl),
                    knap: { tekst: 'Åbn Livestream', href: '#livestream' }
                });
            }
        }

        return [...ud.filter(p => p.slags === 'kritisk'), ...ud.filter(p => p.slags !== 'kritisk')];
    }

    // Antal pr. menupunkt: { oversigt: 3, holdkamp: 1, ... }
    function antal(liste) {
        const n = { oversigt: liste.length, holdkamp: 0, tournament: 0, devicetokens: 0, livestream: 0 };
        for (const p of liste) n[p.side]++;
        return n;
    }

    // "I dag 18.42" / "I går 21.10" / "12. dec. 20.02"
    function hvornaar(v, nu = Date.now()) {
        const t = tid(v);
        if (t == null) return '';
        const d = new Date(t), i = new Date(nu);
        const kl = `${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;
        const dag = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
        const forskel = Math.round((dag(i) - dag(d)) / 86400000);
        if (forskel === 0) return `I dag ${kl}`;
        if (forskel === 1) return `I går ${kl}`;
        return `${d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })} ${kl}`;
    }

    return {
        punkter, antal, stilling, saetTal, spilles, tavseSkaerme, varighed, hvornaar,
        TV_TAVS_SEK, TV_GLEM_SEK, BATTERI_LAV, BATTERI_FRISK_SEK, RESULTAT_FRIST_MS
    };
});
