/**
 * Tæl en kamp (badmintonapp.dk/tael) — én kamp på én telefon.
 *
 * Reglerne er klubbernes (taeller-regler.js, kopieres ind af Dockerfile.frontend),
 * og banen ligner klubbernes (court-v3-styles.css). Her er ingen server: intet
 * sendes nogen steder. Kampen ligger kun i telefonens eget lager, så en
 * genindlæsning ikke koster stillingen, og slettes ved "Ny kamp", eller når den
 * ikke er rørt i 6 timer.
 */
(function () {
    'use strict';

    const R = window.TaellerRegler;
    const LAGER = 'taelEnKamp';
    const GEM_MS = 6 * 60 * 60 * 1000;
    const DOBBELTTRYK_MS = 250;
    const ADRESSE = 'https://badmintonapp.dk/tael';
    const STANDARD = { p1: 'Spiller 1', p1b: 'Makker 1', p2: 'Spiller 2', p2b: 'Makker 2' };

    const $ = (id) => document.getElementById(id);
    const vis = (el, ja) => { el.hidden = !ja; };
    const felter = ['p1', 'p1b', 'p2', 'p2b'];

    let kamp = null;            // tilstanden fra TaellerRegler
    let uret = null;            // sekunduret (kamptid og pause)
    let sidstePoint = { side: 0, tid: 0 };

    // ── Telefonens lager ──
    function gem() {
        try { localStorage.setItem(LAGER, JSON.stringify({ at: Date.now(), kamp })); } catch (e) { /* privat tilstand */ }
    }
    function glem() {
        try { localStorage.removeItem(LAGER); } catch (e) { /* privat tilstand */ }
    }
    function hent() {
        try {
            const g = JSON.parse(localStorage.getItem(LAGER) || 'null');
            if (g && g.kamp && g.kamp.player1 && g.kamp.player2 && Date.now() - g.at < GEM_MS) return g.kamp;
        } catch (e) { /* ulæseligt: begynd forfra */ }
        glem();
        return null;
    }

    // ── Skærmen holdes tændt, mens kampen er i gang ──
    let vaagen = null;
    async function holdVaagen() {
        if (vaagen || !('wakeLock' in navigator) || !iGang()) return;
        try {
            vaagen = await navigator.wakeLock.request('screen');
            vaagen.addEventListener('release', () => { vaagen = null; });
        } catch (e) { /* fx strømsparetilstand */ }
    }
    function slipVaagen() {
        if (vaagen) vaagen.release().catch(() => {});
        vaagen = null;
    }

    const iGang = () => !!(kamp && kamp.matchStartTime && !kamp.matchCompleted);
    const rigtigtNavn = (n) => (n && !Object.values(STANDARD).includes(n) ? n : '');
    const holdnavne = (p) => (kamp.isDoubles && rigtigtNavn(p.name2) ? [p.name, p.name2] : [p.name]);
    const toCifre = (n) => String(n).padStart(2, '0');

    // ── Skift mellem startsiden og tælleren ──
    function visSide(taeller) {
        document.documentElement.classList.toggle('paa-start', !taeller);
        document.querySelectorAll('[data-taeller-stil]').forEach(l => { l.media = taeller ? 'all' : 'not all'; });
        // Som klubbernes tæller: hurtige tryk må ikke zoome banen
        document.querySelector('meta[name="viewport"]').content = taeller
            ? 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no'
            : 'width=device-width, initial-scale=1.0';
        vis($('start'), !taeller);
        vis($('taeller'), taeller);
        if (!taeller) for (const id of ['pause', 'resultat', 'besked', 'menu']) vis($(id), false);
        window.scrollTo(0, 0);
    }

    // ── Startsiden ──
    const valgt = (navn) => document.querySelector(`input[name="${navn}"]:checked`).value;
    const vaelg = (navn, v) => { document.querySelector(`input[name="${navn}"][value="${v}"]`).checked = true; };

    function visMakkere() {
        const dbl = valgt('antal') === 'double';
        vis($('p1b'), dbl);
        vis($('p2b'), dbl);
        $('p1').enterKeyHint = 'next';
        $('p2').enterKeyHint = dbl ? 'next' : 'done';
    }

    // Uden kamp: en ny. Med kamp: ret navnene (og før første serv også resten)
    function visStart() {
        const begyndt = !!(kamp && kamp.matchStartTime);
        $('startTitel').textContent = kamp ? 'Ret navne' : 'Tæl en kamp';
        vis($('startTekst'), !kamp);
        vis($('valgAntal'), !begyndt);
        vis($('valgPoint'), !begyndt);
        $('startKnap').textContent = begyndt ? 'Fortsæt kampen' : 'Klar til kamp';
        const n = kamp ? { p1: kamp.player1.name, p1b: kamp.player1.name2, p2: kamp.player2.name, p2b: kamp.player2.name2 } : {};
        for (const f of felter) $(f).value = rigtigtNavn(n[f]);
        if (kamp) {
            vaelg('antal', kamp.isDoubles ? 'double' : 'single');
            vaelg('point', kamp.gameMode);
        }
        visMakkere();
        visSide(false);
    }

    function fraStart(e) {
        e.preventDefault();
        if (document.activeElement) document.activeElement.blur();   // luk tastaturet
        const navne = {};
        for (const f of felter) navne[f] = $(f).value.trim().replace(/\s+/g, ' ') || STANDARD[f];
        if (kamp && kamp.matchStartTime) {
            Object.assign(kamp.player1, { name: navne.p1, name2: navne.p1b });
            Object.assign(kamp.player2, { name: navne.p2, name2: navne.p2b });
            // Fortryd må ikke hente de gamle navne frem igen
            for (const h of kamp.history) {
                const ens = !!h.sidesSwapped === !!kamp.sidesSwapped;
                const [a, b] = ens ? [kamp.player1, kamp.player2] : [kamp.player2, kamp.player1];
                Object.assign(h.player1, { name: a.name, name2: a.name2 });
                Object.assign(h.player2, { name: b.name, name2: b.name2 });
            }
        } else {
            kamp = R.nyKamp({ navne, isDoubles: valgt('antal') === 'double', gameMode: valgt('point') });
        }
        gem();
        visTaeller();
    }

    // ── Tælleren ──
    function visTaeller() {
        visSide(true);
        tegn();
        if (kamp.restBreakActive) visPause();
        if (kamp.matchCompleted) visResultat();
        startUr();
        holdVaagen();
    }

    // Hvor på banen står navnene? Set oppefra: venstre hold har højre servefelt
    // nederst, højre hold har det øverst (som i court-script-v3.js)
    function placering() {
        const a = kamp.player1, b = kamp.player2;
        if (kamp.isDoubles) {
            const [vb, vt] = kamp.team1RightCourt === 1 ? [a.name, a.name2] : [a.name2, a.name];
            const [ht, hb] = kamp.team2RightCourt === 1 ? [b.name, b.name2] : [b.name2, b.name];
            return { vt, vb, ht, hb };
        }
        const hoejre = !kamp.servingPlayer || serverFraHoejre();
        return hoejre ? { vt: '', vb: a.name, ht: b.name, hb: '' } : { vt: a.name, vb: '', ht: '', hb: b.name };
    }
    const server = () => (kamp.isDoubles ? kamp.servingTeam : kamp.servingPlayer);
    const serverFraHoejre = () => (server() === 1 ? kamp.player1 : kamp.player2).score % 2 === 0;

    function tegn() {
        const s = server(), begyndt = !!kamp.matchStartTime;
        for (const nr of [1, 2]) {
            const p = nr === 1 ? kamp.player1 : kamp.player2;
            $('point' + nr).textContent = p.score;
            $('saet' + nr).textContent = p.games;
            $('serv' + nr).classList.toggle('hidden', !!s || begyndt);
            $('plus' + nr).disabled = !s || kamp.matchCompleted;
            $('byt' + nr).style.display = kamp.isDoubles && (!begyndt || kamp.betweenSets) ? 'flex' : 'none';
            const bold = R.boldpoint(kamp)[nr === 1 ? 'player1' : 'player2'];
            $('point' + nr).classList.toggle('is-setpoint', bold === 'set');
            $('point' + nr).classList.toggle('is-matchpoint', bold === 'match');
            $('bold' + nr).innerHTML = bold === 'match' ? '<span class="boldpoint-pill boldpoint-match">Matchbold</span>'
                : bold === 'set' ? '<span class="boldpoint-pill boldpoint-set">Sætbold</span>' : '';
        }

        const n = placering();
        $('navnVT').textContent = n.vt;
        $('navnVB').textContent = n.vb;
        $('navnHT').textContent = n.ht;
        $('navnHB').textContent = n.hb;

        const gammel = document.querySelector('.serve-indicator');
        if (gammel) gammel.remove();
        if (s) {
            const bold = document.createElement('div');
            const oppe = (s === 2) === serverFraHoejre();
            bold.className = `serve-indicator serve-${s === 1 ? 'left' : 'right'}-${oppe ? 'top' : 'bottom'}`;
            $('flade').appendChild(bold);
        }

        const kanFortryde = R.kanFortryde(kamp);
        $('fortryd').style.display = kanFortryde ? '' : 'none';
        $('pauseFortryd').style.display = kanFortryde ? '' : 'none';
        $('skiftSide').style.display = iGang() ? 'none' : 'flex';
        $('startKamp').style.display = begyndt ? 'none' : 'block';
        $('startKamp').disabled = !s;
        $('startKamp').textContent = s ? 'Start kamp' : 'Hvem server?';
        $('ur').style.display = begyndt ? 'block' : 'none';
        tegnUr();
        tilpasTal();
    }

    function tegnUr() {
        if (!kamp || !kamp.matchStartTime) return;
        const sek = Math.max(0, Math.floor(((kamp.matchEndTime || Date.now()) - kamp.matchStartTime) / 1000));
        $('ur').textContent = `${toCifre(Math.floor(sek / 60))}:${toCifre(sek % 60)}`;
    }

    function startUr() {
        clearInterval(uret);
        uret = setInterval(() => {
            if (!kamp) return;
            tegnUr();
            if (kamp.restBreakActive) tegnPause();
        }, 1000);
    }

    // Pointtallene fylder den plads, der er tilovers (fitPointScore i court-script-v3.js)
    function tilpasTal() {
        const rod = document.documentElement, point = $('point1');
        rod.style.removeProperty('--cv-point-fs');
        rod.style.removeProperty('--cv-setscore-fs');
        rod.classList.remove('cv-store-point');
        if (!point.offsetHeight) return;
        const krop = getComputedStyle(document.body);
        const hoejde = matchMedia('(orientation: portrait)').matches ? window.innerWidth : window.innerHeight;
        let brugt = parseFloat(krop.paddingTop) + parseFloat(krop.paddingBottom);
        for (const e of $('taeller').children) {
            const s = getComputedStyle(e);
            if (s.position === 'fixed' || s.position === 'absolute' || !e.offsetHeight) continue;
            brugt += e.offsetHeight + parseFloat(s.marginTop) + parseFloat(s.marginBottom);
        }
        const basis = parseFloat(getComputedStyle(point).fontSize);
        const plads = basis + (hoejde - brugt - 8) / (point.offsetHeight / basis);
        const px = Math.floor(Math.min(plads, basis * 3, point.parentElement.offsetWidth * 0.62));
        if (!(px > basis * 1.1)) return;
        const saet = parseFloat(getComputedStyle($('saet1')).fontSize);
        rod.style.setProperty('--cv-point-fs', px + 'px');
        rod.style.setProperty('--cv-setscore-fs', Math.round(Math.max(saet, px * 0.42)) + 'px');
        rod.classList.add('cv-store-point');
    }

    // Tegn og gem, når reglerne har sagt ja til trykket
    function udfoert(svar) {
        if (!svar.ok) return false;
        gem();
        tegn();
        return true;
    }

    function point(side) {
        const nu = Date.now();
        // To point til samme side så hurtigt er et dobbelttryk
        if (side === sidstePoint.side && nu - sidstePoint.tid < DOBBELTTRYK_MS) return;
        const svar = R.point(kamp, side, nu);
        if (!udfoert(svar)) return;
        sidstePoint = { side, tid: nu };
        if (navigator.vibrate) navigator.vibrate(35);
        blink(side);
        holdVaagen();
        const h = svar.haendelser;
        if (h.includes('sideskift')) {
            visBesked('Skift Sider!', `Point har nået ${R.midtpunkt(kamp)} i afgørende sæt. Spillerne skifter side, og det har skærmen også gjort.`);
        }
        if (h.includes('kamp')) visResultat();
        else if (kamp.restBreakActive) visPause();
    }

    function blink(side) {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const tal = $('point' + side);
        tal.classList.remove('score-pulse');
        void tal.offsetWidth;   // så animationen begynder forfra
        tal.classList.add('score-pulse');
        const lys = document.createElement('div');
        lys.className = 'court-half-flash ' + (side === 1 ? 'flash-left' : 'flash-right');
        $('flade').appendChild(lys);
        setTimeout(() => lys.remove(), 500);
    }

    function fortryd() {
        if (!R.fortryd(kamp).ok) return;
        for (const id of ['pause', 'resultat', 'besked']) vis($(id), false);
        gem();
        tegn();
        holdVaagen();
    }

    // ── Pausen ──
    // Regnes fra starttidspunktet, så den passer efter slukket skærm og genindlæsning
    const pauseTilbage = () => Math.max(0, Math.ceil(kamp.restBreakDuration - (Date.now() - kamp.restBreakStartedAt) / 1000));

    function visPause() {
        const a = kamp.player1, b = kamp.player2;
        $('pauseTitel').textContent = kamp.restBreakTitle;
        const saetSlut = R.erSaetAfgjort(kamp);
        if (saetSlut) {
            const [v, t] = a.score > b.score ? [a, b] : [b, a];
            $('pauseInfo').textContent = `${holdnavne(v).join(' / ')} vinder ${a.games + b.games}. sæt ${v.score}-${t.score}`;
        }
        vis($('pauseInfo'), !!saetSlut);
        vis($('pause'), true);
        tegnPause();
    }

    function tegnPause() {
        const sek = pauseTilbage();
        $('pauseTal').textContent = sek;
        $('pauseTal').style.color = sek <= 10 ? '#e94560' : sek <= 30 ? '#FFA500' : '';
        if (sek === 0) slutPause();
    }

    function slutPause() {
        vis($('pause'), false);
        const svar = R.afslutPause(kamp);
        udfoert(svar);
        if (svar.haendelser.includes('nyt-saet') && kamp.isDoubles) {
            visBesked('Tjek positioner', 'Spillerne har skiftet side. Tjek, at de står på skærmen som på banen. Brug ⇅ til at bytte om.');
        }
    }

    // ── Beskeder ──
    function visBesked(titel, tekst, knapper = [{ tekst: 'OK' }]) {
        $('beskedTitel').textContent = titel;
        $('beskedTekst').textContent = tekst;
        $('beskedKnapper').replaceChildren(...knapper.map(k => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = k.stil || 'btn-primary';
            b.textContent = k.tekst;
            b.addEventListener('click', () => { vis($('besked'), false); if (k.naar) k.naar(); });
            return b;
        }));
        vis($('besked'), true);
    }

    // ── Resultatet ──
    // Holdene, som de stod ved kampens start; siderne byttes undervejs
    function resultat() {
        const hold = kamp.sidesSwapped ? [kamp.player2, kamp.player1] : [kamp.player1, kamp.player2];
        const saet = kamp.setScoresHistory.map(s => {
            const tal = s.score.split('-').map(Number);
            return s.byttet ? tal.reverse() : tal;
        });
        return { hold: hold.map(holdnavne), saet, vinder: hold[0].games > hold[1].games ? 0 : 1 };
    }

    function visResultat() {
        slipVaagen();
        vis($('pause'), false);
        const { hold, saet, vinder } = resultat();
        const ny = (tag, klasse, tekst) => {
            const e = document.createElement(tag);
            if (klasse) e.className = klasse;
            if (tekst !== undefined) e.textContent = tekst;
            return e;
        };
        const knap = (klasse, tekst, naar) => {
            const k = ny('button', klasse, tekst);
            k.type = 'button';
            k.addEventListener('click', () => naar(k));
            return k;
        };

        const top = ny('header', 'ks-top');
        const maerke = ny('div', 'ks-bane', 'Badminton');
        maerke.append(ny('span', '', 'App'));
        top.append(maerke, ny('div', 'ks-titel', 'KAMP VUNDET'), ny('div', 'ks-kamp', $('ur').textContent));

        const tavle = ny('div', 'ks-tavle');
        hold.forEach((navne, i) => {
            const r = ny('div', `ks-hold${navne.length > 1 ? ' ks-hold--double' : ''} ${i === vinder ? 'ks-hold--vinder' : 'ks-hold--taber'}`);
            const n = ny('div', 'ks-hold__navne');
            n.append(...navne.map(x => ny('div', 'ks-navn', x)));
            const s = ny('div', 'ks-saet');
            s.append(...saet.map(t => ny('span', `ks-boks ${t[i] > t[1 - i] ? 'won' : 'lost'}`, t[i])));
            r.append(n, ...(i === vinder ? [ny('span', 'ks-vinder', 'Vinder')] : []), s);
            tavle.append(r);
        });

        const reklame = ny('div', 'ks-gemt');
        const link = ny('a', '', 'I din klub kan alle følge kampen live på TV. Se hvordan på badmintonapp.dk');
        link.href = '/';
        reklame.append(link);

        const bund = ny('footer', 'ks-handling');
        bund.append(
            knap('ks-holdknap ks-holdknap--start ks-holdknap--ny', 'Ny kamp', nyKamp),
            ...(R.kanFortryde(kamp) ? [knap('ks-fortryd', 'Fortryd sidste point', fortryd)] : []),
            knap('ks-fortryd ks-seddel', 'Del resultatet', del));
        $('resultat').replaceChildren(top, tavle, reklame, bund);
        vis($('resultat'), true);
    }

    async function del(knap) {
        const { hold, saet, vinder } = resultat();
        const tal = saet.map(t => `${t[vinder]}-${t[1 - vinder]}`).join(', ');
        const tekst = `${hold[vinder].join(' / ')} vandt ${tal} over ${hold[1 - vinder].join(' / ')}. Talt på ${ADRESSE}`;
        if (navigator.share) {
            try { await navigator.share({ text: tekst }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
        }
        try {
            await navigator.clipboard.writeText(tekst);
            knap.textContent = 'Kopieret';
            setTimeout(() => { knap.textContent = 'Del resultatet'; }, 2000);
        } catch (e) {
            visBesked('Del resultatet', tekst);
        }
    }

    function nyKamp() {
        slipVaagen();
        clearInterval(uret);
        kamp = null;
        glem();
        visStart();
    }

    // ── Knapperne ──
    for (const nr of [1, 2]) {
        $('plus' + nr).addEventListener('click', () => point(nr));
        $('serv' + nr).addEventListener('click', () => udfoert(R.vaelgServer(kamp, nr)));
        $('byt' + nr).addEventListener('click', () => udfoert(R.bytPladser(kamp, nr)));
    }
    $('skiftSide').addEventListener('click', () => udfoert(R.skiftSide(kamp)));
    $('startKamp').addEventListener('click', () => { if (udfoert(R.startKamp(kamp, Date.now()))) holdVaagen(); });
    $('fortryd').addEventListener('click', fortryd);
    $('pauseFortryd').addEventListener('click', fortryd);
    $('pauseSlut').addEventListener('click', slutPause);
    $('menuKnap').addEventListener('click', () => vis($('menu'), true));
    $('menu').addEventListener('click', (e) => { if (e.target === $('menu')) vis($('menu'), false); });
    $('lukMenu').addEventListener('click', () => vis($('menu'), false));
    $('retNavne').addEventListener('click', visStart);
    $('stopKamp').addEventListener('click', () => {
        vis($('menu'), false);
        visBesked('Stop kampen?', 'Stillingen og navnene slettes fra telefonen.', [
            { tekst: 'Tæl videre' },
            { tekst: 'Stop kampen', stil: 'btn-danger', naar: nyKamp }
        ]);
    });
    $('navneForm').addEventListener('submit', fraStart);
    document.querySelectorAll('input[name="antal"]').forEach(r => r.addEventListener('change', visMakkere));
    // Næste/Enter går til næste navn; efter det sidste begynder kampen
    felter.forEach(f => $(f).addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        const synlige = felter.filter(x => !$(x).hidden);
        const naeste = synlige[synlige.indexOf(f) + 1];
        if (naeste) { e.preventDefault(); $(naeste).focus(); }
    }));

    window.addEventListener('resize', () => { if (kamp && !$('taeller').hidden) tilpasTal(); });
    document.querySelectorAll('[data-taeller-stil]').forEach(l => l.addEventListener('load', () => { if (kamp && !$('taeller').hidden) tilpasTal(); }));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (kamp && !$('taeller').hidden) tilpasTal(); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || !kamp || $('taeller').hidden) return;
        holdVaagen();
        tegnUr();
        if (kamp.restBreakActive) tegnPause();
    });

    // ── Start ──
    kamp = hent();
    if (kamp) visTaeller(); else visStart();

    // Siden gemmes i browseren, så den virker uden net (sw.js)
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
