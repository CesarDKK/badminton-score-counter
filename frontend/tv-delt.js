// U9-halvbaner på TV'et (docs/u9-halvbaner.md)
//
// Er TV'ets bane delt i 3A/3B, viser TV'et begge kampe: 3A til venstre og 3B
// til højre. Et spejlvendt TV (admin markerer skærmen under Adgangslinks →
// Skærme; to TV'er kan dele samme link) står i modsatte ende af banen og
// viser 3B til venstre og 3A til højre.
// Spillerne inde i hver kamp bytter IKKE plads (op/ned) — tilskuerne og den,
// der tæller ved nettet, ser samme rækkefølge på begge skærme. Der står ingen
// spejlvendt-markering på skærmen.
//
// 3A tælles på banens tablet; 3B med telefon via QR-koden: stor QR, når 3B er
// ledig, og en lille i 3B's header under kampen (genoptag tællingen). Der tælles
// ikke med ur på en halvbane, så der vises ingen ur-kode.
//
// tv-script-v3.js starter modulet (TvDelt.start) i stedet for den almindelige
// visning. Bliver banen hel igen, genindlæses siden.
(function () {
    const api = window.BadmintonAPI;
    const H = window.Halvbaner;

    const POLL_MS = 5000;           // sikkerhedsnet ved siden af SSE
    const POLL_UDEN_SSE_MS = 2000;
    const QR_GENHENT_MS = 5 * 60 * 1000;

    let ctx = null;

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function standardNavn(n, i) {
        return !n || n === `Spiller ${i}`;
    }

    // ---------- Sidernes rækkefølge (som laesOprindeligeSider i tv-script-v3.js) ----------
    // "Skift side" på tabletten bytter player1/player2 i dataene. På TV'et står
    // spillerne fast: den, der begyndte øverst, bliver øverst.
    function orienter(halv, gs) {
        const p1 = gs.player1.name, p2 = gs.player2.name;
        const o = halv.orig;
        if (o && p1 === o[1] && p2 === o[0] && p1 !== p2) return true;    // byttet
        if (o && (p1 === o[0] || p2 === o[1])) { halv.orig = [p1, p2]; return false; }
        if (o && (p1 === o[1] || p2 === o[0])) { halv.orig = [p2, p1]; return true; }
        // Nye spillere: sæt 1's sider, hvis et sæt er spillet
        const h = gs.setScoresHistory;
        const f = Array.isArray(h) && h[0] && typeof h[0] === 'object' && h[0].player1Name ? h[0] : null;
        if (f && ((f.player1Name === p2 && f.player2Name === p1)) && p1 !== p2) {
            halv.orig = [p2, p1];
            return true;
        }
        halv.orig = [p1, p2];
        return false;
    }

    // Et sæts score som [øverste, nederste] i TV'ets rækkefølge
    function saetScore(s, halv) {
        let tekst;
        if (typeof s === 'string') tekst = s;
        else if (s && s.score) {
            const byt = s.player1Name === s.player2Name
                ? s.byttet === true
                : !(s.player1Name === halv.orig[0] || s.player2Name === halv.orig[1]);
            const d = s.score.split('-').map(x => x.trim());
            tekst = byt ? `${d[1]}-${d[0]}` : s.score;
        } else return null;
        const t = tekst.split('-').map(x => parseInt(x.trim(), 10));
        return Number.isFinite(t[0]) && Number.isFinite(t[1]) ? t : null;
    }

    // Er sættet spillet færdigt? (15/21 eller 21/30: vind med 2, dog højst loftet)
    function saetAfgjort(a, b, gameMode) {
        if (gameMode !== '15' && gameMode !== '21') return false;
        const vind = gameMode === '21' ? 21 : 15, maks = gameMode === '21' ? 30 : 21;
        const hoj = Math.max(a, b), lav = Math.min(a, b);
        return (hoj >= vind && hoj - lav >= 2) || hoj === maks;
    }

    function tid(sek) {
        const s = Math.max(0, Math.floor(sek || 0));
        const m = Math.floor(s / 60), r = s % 60;
        return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
    }

    // ---------- Opbygning ----------
    function byggHalv(nr) {
        const sektion = document.createElement('section');
        sektion.className = 'halv';
        sektion.dataset.bane = String(nr);
        sektion.innerHTML = `
            <div class="tv-header">
                <h1>BANE <span class="halv-maerke">${esc(H.banenavn(nr, ctx.settings))}</span></h1>
                <div class="halv-qr" hidden><img alt="QR-kode til at tælle ${esc(H.banenavn(nr, ctx.settings))}"></div>
                <div class="halv-status"></div>
            </div>
            <div class="halv-indhold"></div>`;
        return {
            nr,
            erB: H.erHalvB(nr),
            el: sektion,
            statusEl: sektion.querySelector('.halv-status'),
            indholdEl: sektion.querySelector('.halv-indhold'),
            qrLille: sektion.querySelector('.halv-qr'),
            gs: null,
            hentet: 0,
            orig: null,
            qr: { url: null, tilstand: null, hentet: 0, nr: 0 },
            signatur: ''
        };
    }

    function opbyg() {
        const a = byggHalv(ctx.court);
        const b = byggHalv(H.halvBNr(ctx.court));
        ctx.halve = [a, b];
        const rod = document.createElement('div');
        rod.className = 'tv-delt' + (ctx.spejl ? ' spejlvendt' : '');
        rod.id = 'tvDelt';
        const skille = document.createElement('div');
        skille.className = 'skillelinje';
        const [v, h] = ctx.spejl ? [b, a] : [a, b];
        rod.append(v.el, skille, h.el);
        // Den almindelige visning skjules (den kører ikke i delt tilstand)
        const tv = document.querySelector('.tv-container');
        if (tv) tv.style.display = 'none';
        document.body.classList.add('tv-u9-delt');
        document.body.appendChild(rod);
        document.title = `Bane ${ctx.court}A / ${ctx.court}B`;
    }

    // ---------- Rendering ----------
    function raekke(navn, saetBokse, point, server) {
        return `
            <div class="team-row${server ? ' serving' : ''}">
                <div class="team-names"><div class="player-name">${esc(navn)}</div></div>
                <div class="venstre-bund"><div class="set-boxes">${saetBokse}</div><span class="serv-maerke">SERV</span></div>
                <div class="team-score">${esc(point)}</div>
            </div>`;
    }

    function visKamp(halv, gs) {
        const byttet = orienter(halv, gs);
        const [top, bund] = byttet ? [gs.player2, gs.player1] : [gs.player1, gs.player2];
        const visning = window.NameDisplay
            ? window.NameDisplay.visningsnavne([top.name, bund.name])
            : [top.name, bund.name];

        const saet = (Array.isArray(gs.setScoresHistory) ? gs.setScoresHistory : []).map(s => saetScore(s, halv)).filter(Boolean);
        const boks = (i) => saet.map(s => `<div class="set-box ${s[i] > s[1 - i] ? 'won' : 'lost'}">${s[i]}</div>`).join('');

        const faerdig = gs.matchCompleted || top.games >= 2 || bund.games >= 2;
        // Serven: player1/player2 som i dataene, oversat til TV'ets rækkefølge
        const serverData = gs.servingPlayer || null;
        const serverTop = !faerdig && serverData && (byttet ? serverData === 2 : serverData === 1);
        const serverBund = !faerdig && serverData && (byttet ? serverData === 1 : serverData === 2);

        // Pausen mellem sæt: pointene er stadig det afsluttede sæts — vis 0
        let pTop = top.score ?? 0, pBund = bund.score ?? 0;
        if (!faerdig && (pTop + pBund) > 0 && saetAfgjort(pTop, pBund, gs.gameMode)) {
            pTop = 0; pBund = 0;
        }

        // Pausen (efter 11 eller mellem sæt): en stor nedtælling i stedet for
        // pointene i begge rækker, som på det hele TV (layout A)
        const iPause = !faerdig && !!gs.restBreakActive;
        // Pausen midt i sættet (efter 11/8): stillingen står i sættets egen boks
        const midtISaet = iPause && (pTop + pBund) > 0;
        const igang = (p) => midtISaet ? `<div class="set-box igang">${p}</div>` : '';
        const pause = iPause ? '<div class="halv-pause"><div class="halv-pause-titel">PAUSE</div><div class="halv-pause-tal"></div></div>' : '';
        const html = `<div class="scoreboard">${raekke(visning[0], boks(0) + igang(pTop), pTop, serverTop)}${raekke(visning[1], boks(1) + igang(pBund), pBund, serverBund)}${pause}</div>`;
        // Klasserne først: pausepanelet gør rækkerne smallere, så navnene skal
        // tilpasses efter den bredde, de rent faktisk får
        halv.statusEl.className = 'halv-status timer-display';
        halv.el.classList.toggle('er-faerdig', !!faerdig);
        halv.el.classList.toggle('i-pause', iPause);
        if (html !== halv.signatur) {
            halv.indholdEl.innerHTML = html;
            halv.signatur = html;
            tilpasNavne(halv.el);
        }
        opdaterStatus(halv);
    }

    // "2. SÆT · 14:32", "2. SÆT" (i pausen) eller "KAMP SLUT"
    function opdaterStatus(halv) {
        const gs = halv.gs;
        if (!gs || !halv.aktiv) return;
        const faerdig = gs.matchCompleted || gs.player1.games >= 2 || gs.player2.games >= 2;
        let tekst;
        if (faerdig) {
            tekst = gs.resultOutcome === 'walkover' ? 'WALKOVER' : gs.resultOutcome === 'ended_early' ? 'AFSLUTTET' : 'KAMP SLUT';
        } else if (gs.restBreakActive) {
            const tilbage = Math.max(0, (gs.restBreakSecondsLeft || 0) - (Date.now() - halv.hentet) / 1000);
            const saetNr = Math.min(gs.player1.games + gs.player2.games + 1, 3);
            tekst = `${saetNr}. SÆT`;   // "PAUSE" står i det store panel
            const tal = halv.indholdEl.querySelector('.halv-pause-tal');
            if (tal) {
                const t = tid(tilbage);
                if (tal.textContent !== t) tal.textContent = t;
                tal.classList.toggle('is-final', tilbage <= 20);   // de sidste 20 sekunder pulserer
            }
        } else {
            const saetNr = Math.min(gs.player1.games + gs.player2.games + 1, 3);
            let forloebet = null;
            if (typeof gs.elapsedSeconds === 'number' && gs.matchStartTime) {
                forloebet = gs.elapsedSeconds + (gs.matchEndTime ? 0 : (Date.now() - halv.hentet) / 1000);
            }
            tekst = `${saetNr}. SÆT${forloebet != null ? ' · ' + tid(forloebet) : ''}`;
        }
        if (halv.statusEl.textContent !== tekst) halv.statusEl.textContent = tekst;
    }

    function visLedig(halv, gs) {
        halv.statusEl.className = 'halv-status ledig-status';
        halv.statusEl.textContent = 'LEDIG';
        halv.el.classList.remove('er-faerdig', 'i-pause');
        const navn = H.banenavn(halv.nr, ctx.settings);
        const snap = gs.lastFinishedMatch;
        let sidste = '';
        if (snap) {
            const s = (snap.setScoresHistory || []).map(x => {
                if (typeof x === 'string') return x.split('-').map(v => parseInt(v, 10));
                if (x && x.score) {
                    const d = x.score.split('-').map(v => parseInt(v, 10));
                    const byt = x.player1Name !== snap.player1.name && x.player2Name !== snap.player2.name;
                    return byt ? [d[1], d[0]] : d;
                }
                return null;
            }).filter(x => x && Number.isFinite(x[0]) && Number.isFinite(x[1]));
            const vinder = snap.player1.games > snap.player2.games ? 0 : snap.player2.games > snap.player1.games ? 1 : -1;
            const navne = window.NameDisplay ? window.NameDisplay.visningsnavne([snap.player1.name, snap.player2.name]) : [snap.player1.name, snap.player2.name];
            const r = (i) => `<div class="sidste-raekke ${vinder === i ? 'vinder' : vinder === -1 ? '' : 'taber'}">
                    <div class="player-name">${esc(navne[i])}</div>
                    <div class="set-boxes">${s.map(x => `<div class="set-box ${x[i] > x[1 - i] ? 'won' : 'lost'}">${x[i]}</div>`).join('')}</div></div>`;
            sidste = `<div class="sidste"><div class="sidste-hoved"><span>SIDSTE KAMP</span></div>${r(0)}${r(1)}</div>`;
        }
        const visQr = halv.erB && ctx.qrTilladt;
        let html;
        if (visQr) {
            html = `<div class="halv-qr-stor"${halv.qr.url && halv.qr.tilstand === 'idle' ? '' : ' hidden'}>
                        <img alt="QR-kode til at tælle ${esc(navn)}" src="${halv.qr.url && halv.qr.tilstand === 'idle' ? halv.qr.url : ''}">
                        <div class="halv-kald">TÆL <b>${esc(navn)}</b> MED DIN TELEFON</div>
                    </div>
                    <div class="halv-qr-fald"${halv.qr.url && halv.qr.tilstand === 'idle' ? ' hidden' : ''}>${sidste}<div class="ledig-pille">LEDIG</div></div>`;
        } else {
            html = `${sidste}<div class="halv-hint">${halv.erB ? `NY KAMP PÅ ${esc(navn)}? TÆL MED TELEFON` : 'NY KAMP? TÆL PÅ TABLETTEN VED BANEN'}</div>`;
            if (!sidste) html = `<div class="ledig-pille">LEDIG</div>` + html;
        }
        html = `<div class="halv-ledig">${html}</div>`;
        if (html !== halv.signatur) {
            halv.indholdEl.innerHTML = html;
            halv.signatur = html;
            tilpasNavne(halv.el);
        }
    }

    // Auto-fit (som fitTeamNames i tv-script-v3.js): mål navnet ved fuld
    // størrelse og skalér ned med --fit-scale, til det passer i halvdelens bredde
    function tilpasNavne(rod) {
        rod.querySelectorAll('.player-name').forEach(el => {
            el.style.setProperty('--fit-scale', '1');
            const s = el.clientWidth / el.scrollWidth;
            if (s < 1) el.style.setProperty('--fit-scale', Math.max(0.4, s * 0.985).toFixed(3));
        });
    }

    // ---------- QR-koden til 3B ----------
    // 'idle': 3B er ledig — stor QR (serveren laver en QR-session).
    // 'resume': kamp i gang — lille QR i headeren, kun hvis kampen allerede
    // tælles via QR (serveren laver ikke en ny session til en holdkamp e.l.).
    function onsketQr(halv) {
        if (!halv.erB || !ctx.qrTilladt || !halv.gs) return null;
        if (!halv.aktiv) return 'idle';
        const faerdig = halv.gs.matchCompleted || halv.gs.player1.games >= 2 || halv.gs.player2.games >= 2;
        return faerdig ? null : 'resume';
    }

    function opdaterQr(halv) {
        const tilstand = onsketQr(halv);
        const q = halv.qr;
        const frisk = q.tilstand === tilstand && Date.now() - q.hentet < QR_GENHENT_MS && !q.genhent;
        if (tilstand === null) {
            q.tilstand = null;
            visQrBilleder(halv);
            return;
        }
        if (frisk) { visQrBilleder(halv); return; }
        q.genhent = false;
        const hentNr = ++q.nr;
        const forrige = q.tilstand;
        q.tilstand = tilstand;
        q.hentet = Date.now();
        if (forrige !== tilstand) { if (q.url) URL.revokeObjectURL(q.url); q.url = null; visQrBilleder(halv); }
        const headers = api.token ? { Authorization: `Bearer ${api.token}` } : {};
        fetch(`/api/qr-code/${halv.nr}${tilstand === 'resume' ? '?resume=1' : ''}`, { headers, cache: 'no-store' })
            .then(res => (res.ok ? res.blob() : Promise.reject(res.status)))
            .then(blob => {
                if (hentNr !== q.nr) return;
                if (q.url) URL.revokeObjectURL(q.url);
                q.url = URL.createObjectURL(blob);
                visQrBilleder(halv);
            })
            .catch(status => {
                if (hentNr !== q.nr) return;
                if (status !== 404) q.hentet = 0;   // intet net: prøv igen ved næste opdatering
                if (q.url) URL.revokeObjectURL(q.url);
                q.url = null;
                visQrBilleder(halv);
            });
    }

    function visQrBilleder(halv) {
        const q = halv.qr;
        const lille = q.tilstand === 'resume' && q.url;
        halv.qrLille.hidden = !lille;
        const img = halv.qrLille.querySelector('img');
        if (lille && img.getAttribute('src') !== q.url) img.src = q.url;
        // Ledig-visningen tegnes om med (eller uden) den store QR
        if (!halv.aktiv && halv.gs) visLedig(halv, halv.gs);
    }

    // ---------- Data ----------
    async function hent(halv) {
        // Kun det nyeste svar må tegnes (poll og SSE kan overlappe)
        const nr = halv.hentNr = (halv.hentNr || 0) + 1;
        try {
            const gs = await api.getGameState(halv.nr);
            if (nr !== halv.hentNr) return;
            halv.gs = gs;
            halv.hentet = Date.now();
            ctx.sidsteOk = Date.now();
            const navne = gs.player1 && gs.player2 && (!standardNavn(gs.player1.name, 1) || !standardNavn(gs.player2.name, 2));
            halv.aktiv = gs.isActive === true || !!navne;
            if (halv.aktiv) visKamp(halv, gs);
            else { halv.orig = null; visLedig(halv, gs); }
            opdaterQr(halv);
        } catch (e) {
            if (e && e.status === 404) {
                // Halvbanen findes ikke længere: banen er gjort hel
                tjekStadigDelt();
            }
        }
    }

    function hentAlle() {
        ctx.halve.forEach(hent);
    }

    let _tjekker = false;
    async function tjekStadigDelt() {
        if (_tjekker) return;
        _tjekker = true;
        try {
            const settings = await api.getSettings();
            ctx.settings = settings;
            if (!H.erDelt(ctx.court, settings)) { location.reload(); return; }
            const qrFoer = ctx.qrTilladt;
            ctx.qrTilladt = ctx.qrTilladtAfToken && !settings.hideTvQr && ctx.qrIMode;
            if (qrFoer !== ctx.qrTilladt) hentAlle();
        } catch (e) { /* næste event */ } finally {
            _tjekker = false;
        }
    }

    function start({ court, settings, spejl, qrTilladtAfToken, qrIMode }) {
        ctx = {
            court, settings, spejl: !!spejl,
            qrTilladtAfToken: !!qrTilladtAfToken, qrIMode: !!qrIMode,
            qrTilladt: !!qrTilladtAfToken && !!qrIMode && !settings.hideTvQr,
            halve: [], sidsteOk: null
        };
        opbyg();
        hentAlle();

        let pollTimer = null;
        const poll = (ms) => {
            if (pollTimer && pollTimer.ms === ms) return;
            if (pollTimer) clearInterval(pollTimer.id);
            pollTimer = { ms, id: setInterval(hentAlle, ms) };
        };
        poll(POLL_UDEN_SSE_MS);
        if (window.LiveUpdates) {
            window.LiveUpdates.connect({
                court: `${court},${H.halvBNr(court)}`,
                onEvent: (event) => {
                    if (!event) return;
                    if (event.type === 'config') {
                        if (event.scope === 'settings') tjekStadigDelt();
                        else if (event.scope === 'theme' && window.loadTheme) window.loadTheme();
                        return;
                    }
                    const halv = ctx.halve.find(x => x.nr === event.courtId);
                    if (event.type === 'reset' && halv) halv.qr.genhent = true;
                    if (halv) hent(halv); else hentAlle();
                },
                onStateChange: (forbundet) => {
                    poll(forbundet ? POLL_MS : POLL_UDEN_SSE_MS);
                    if (forbundet) tjekStadigDelt();   // et settings-event kan være gået tabt
                }
            });
        }
        // Sikkerhedsnet uden SSE: er banen stadig delt?
        setInterval(tjekStadigDelt, 60000);
        // Uret og pausens nedtælling tikker lokalt mellem hentningerne
        setInterval(() => ctx.halve.forEach(opdaterStatus), 1000);
        window.addEventListener('resize', () => ctx.halve.forEach(h => tilpasNavne(h.el)));
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ctx.halve.forEach(h => tilpasNavne(h.el)));
    }

    // Er en kamp i gang på en af halvdelene? (tv-script-v3.js genindlæser ikke midt i en kamp)
    function kampIGang() {
        return !!ctx && ctx.halve.some(h => h.aktiv && h.gs && !h.gs.matchCompleted);
    }

    function sidsteDataOk() {
        return ctx ? ctx.sidsteOk : null;
    }

    window.TvDelt = { start, kampIGang, sidsteDataOk };
})();
