/* Menuen i klubbens admin — én kilde til alle siderne: admin.html,
 * sponsor.html, settings.html, nyheder.html og hold/index.html.
 *
 *   <body class="am-side">
 *     <div class="am">
 *       <nav class="am-menu" id="adminMenu" data-side="settings" aria-label="Admin"></nav>
 *       <main class="am-indhold">…
 *
 * Man ser kun det, man har adgang til (Jesper 2026-12-17): menuen viser kun de
 * tilladte sider, og åbner man en anden på adressen, sendes man til den første,
 * man må se. Serveren håndhæver det (backend/middleware/pagePermission.js) — her
 * sørger vi for, at ingen får et menupunkt eller et link, der ender i en fejl.
 * Andre scripts spørger AdminMenu.maaSe('livestream'), FØR de henter noget.
 *
 * Skal indlæses efter js/api.js og js/ikoner.js og før sidens eget script
 * (knappen "Log ud", #logoutBtn, laves her).
 */
(function () {
    'use strict';

    // id = side-rettigheden (SIDER i backend/config/klubBrugere.js). Oversigt og
    // Nyheder er for alle. kunKlub: findes kun på et klub-subdomæne.
    // klubstyring: findes kun, når super-admin har slået den del af klubstyringen
    // til for klubben (backend/config/klubstyring.js).
    // udpeget: kun for dem, klubben har udpeget — heller ikke med "Alle sider".
    const MENU = [
        { id: 'oversigt', navn: 'Oversigt', ikon: 'oeje', href: 'admin.html#oversigt', alle: true },
        { gruppe: 'Kampe' },
        { id: 'holdkamp', navn: 'Holdkamp', ikon: 'personer', href: 'admin.html#holdkamp' },
        { id: 'tournament', navn: 'Turnering', ikon: 'pokal', href: 'admin.html#tournament' },
        { id: 'history', navn: 'Kamphistorik', ikon: 'ur', href: 'admin.html#history' },
        { gruppe: 'Klub' },
        { id: 'holdleder', navn: 'Holdleder', ikon: 'kalender', href: 'hold/' },
        { id: 'sponsors', navn: 'Sponsorer', ikon: 'maerke', href: 'sponsor.html' },
        { id: 'dokumenter', navn: 'Dokumenter', ikon: 'dokument', href: 'dokumenter.html', kunKlub: true, klubstyring: 'dokumenter' },
        { gruppe: 'Medlemmer' },
        { id: 'medlemmer', navn: 'Medlemmer', ikon: 'person', href: 'medlemmer.html', kunKlub: true, klubstyring: 'medlemmer' },
        { id: 'traeningshold', navn: 'Træningshold', ikon: 'bold', href: 'traeningshold.html', kunKlub: true, klubstyring: 'traening' },
        // Næste sæson er sin egen side, men samme adgang som Træningshold (ret)
        { id: 'naestesaeson', navn: 'Næste sæson', ikon: 'kalender', href: 'traeningshold.html#naeste', kunKlub: true, klubstyring: 'traening', ret: 'traeningshold' },
        { id: 'fremmoede', navn: 'Fremmøde', ikon: 'flueben', href: 'fremmoede.html', kunKlub: true, klubstyring: 'traening' },
        { id: 'betaling', navn: 'Betaling', ikon: 'kort', href: 'betaling.html', kunKlub: true, klubstyring: 'betaling' },
        { id: 'boerneattester', navn: 'Børneattester', ikon: 'laas', href: 'boerneattester.html', kunKlub: true, klubstyring: 'boerneattester', udpeget: true },
        { id: 'arrangementer', navn: 'Arrangementer', ikon: 'sted', href: 'arrangementer.html', kunKlub: true, klubstyring: 'arrangementer' },
        { gruppe: 'I hallen' },
        { id: 'devicetokens', navn: 'Tablets og TV', ikon: 'tv', href: 'admin.html#device-tokens', kunKlub: true },
        { id: 'livestream', navn: 'Livestream', ikon: 'kamera', href: 'admin.html#livestream', kunKlub: true },
        { gruppe: 'Opsætning' },
        { id: 'users', navn: 'Brugere', ikon: 'noegle', href: 'admin.html#brugere', kunKlub: true },
        { id: 'planner', navn: 'Badmintonplanner', ikon: 'globus', href: 'admin.html#planner' },
        { id: 'settings', navn: 'Indstillinger', ikon: 'tandhjul', href: 'settings.html' },
        { id: 'nyheder', navn: 'Nyheder', ikon: 'raab', href: 'nyheder.html', alle: true }
    ];

    // Må brugeren se siden? rettigheder = null (alle sider) eller listen fra tokenet
    // dele: de dele af klubstyringen, klubben har (fra /api/mode)
    // udpeget: de sider med udpeget-mærket, brugeren må se
    const KAMP_SIDER = ['holdkamp', 'tournament', 'history', 'settings', 'sponsors', 'devicetokens', 'livestream', 'planner', 'holdleder', 'users'];
    function tilladt(punkt, rettigheder, klubAdmin, dele, udpeget) {
        if (!punkt || !punkt.id) return false;
        if (punkt.klubstyring && !(dele || []).includes(punkt.klubstyring)) return false;
        // Kun holdleder eller kun træner (Fremmøde): har intet at bruge baneoversigten til,
        // og lander derfor på deres egen side efter login. Dokumenter kan følge med (trænere)
        if (punkt.id === 'oversigt') {
            const egne = rettigheder && rettigheder.filter(r => r !== 'dokumenter');
            return !(rettigheder && rettigheder.length && egne.length < 2 && egne.every(r => ['holdleder', 'fremmoede', 'betaling'].includes(r)));
        }
        if (punkt.alle) return true;
        if (punkt.kunKlub && !klubAdmin) return false;
        if (punkt.udpeget) return (udpeget || []).includes(punkt.id);
        return !rettigheder || rettigheder.includes(punkt.ret || punkt.id);
    }

    // Menuen for brugeren: grupper uden tilladte punkter er væk
    function synligMenu(rettigheder, klubAdmin, dele, udpeget) {
        return MENU.filter((p, i) => {
            if (!p.gruppe) return tilladt(p, rettigheder, klubAdmin, dele, udpeget);
            for (let j = i + 1; j < MENU.length && !MENU[j].gruppe; j++) {
                if (tilladt(MENU[j], rettigheder, klubAdmin, dele, udpeget)) return true;
            }
            return false;
        });
    }

    // Siden efter login: Dokumenter kun, når der ikke er andet end den og Nyheder
    function forside(menu) {
        const sider = menu.filter(p => p.id);
        const f = sider.find(p => p.id !== 'dokumenter');
        return (f.id === 'nyheder' ? sider[0] : f).id;
    }

    // Til tests (Node): ren logik uden DOM
    if (typeof module === 'object' && module.exports) {
        module.exports = { MENU, tilladt, synligMenu, forside };
        return;
    }

    const api = window.BadmintonAPI;
    // hold/index.html ligger en mappe nede — alle links regnes fra appens rod
    const ROD = new URL('..', document.currentScript.src).href;
    const nav = document.getElementById('adminMenu');
    const ramme = nav && nav.closest('.am');
    const SMAL = 'adminMenuSmal';                     // brugerens valg, huskes i browseren
    const KLUB = 'adminKlub';                         // klubbens navn og logo, så toppen ikke blinker ved sideskift

    const rettigheder = () => (api ? api.getPagePermissions() : null);
    const altAdgang = () => !rettigheder();   // alle sider — kræves til backup
    const erKlubAdmin = () => !!(api && api.isClubAdminSession());
    // Klubbens dele af klubstyringen: husket fra sidst, og hentet igen i hentKlub()
    let dele = [];
    // Børneattester: er brugeren udpeget? Husket pr. bruger, så menuen ikke hopper ved sideskift
    const UDPEGET = 'adminUdpeget';
    const migId = () => String(((api && api.getTokenPayload()) || {}).id || '');
    let udpeget = [];
    const maaSe = (id) => tilladt(MENU.find(p => p.id === id), rettigheder(), erKlubAdmin(), dele, udpeget);
    // Samme for et link: 'settings.html#tv-skaerme', 'admin.html#livestream'
    const maaSeLink = (href) => {
        const p = MENU.find(x => x.href && (x.href === href || (!x.href.includes('#') && x.href === href.split('#')[0])));
        return p ? maaSe(p.id) : true;
    };
    const fraMinside = () => !!(api && api.isMinsideSession());
    const adresse = (id) => ROD + MENU.find(p => p.id === id).href;
    const synlige = () => synligMenu(rettigheder(), erKlubAdmin(), dele, udpeget);
    const foerste = () => forside(synlige());

    const laes = (n) => { try { return localStorage.getItem(n); } catch { return null; } };
    const gem = (n, v) => { try { localStorage.setItem(n, v); } catch { /* privat vindue */ } };

    function el(tag, klasse, tekst) {
        const e = document.createElement(tag);
        if (klasse) e.className = klasse;
        if (tekst != null) e.textContent = tekst;
        return e;
    }

    function knap(ikon, tekst, klasse) {
        const k = el('button', klasse);
        k.type = 'button';
        k.title = tekst;
        k.innerHTML = Ikon(ikon);
        k.append(el('span', 'am-tekst', tekst));
        return k;
    }

    let aktiv = nav ? nav.dataset.side : null;

    function tegn() {
        nav.replaceChildren();
        const top = el('div', 'am-klub');
        top.append(el('span', 'am-klub__logo'), el('div', 'am-klub__navn'));
        const menuKnap = el('button', 'btn-secondary btn-sm am-menuknap', 'Menu');
        menuKnap.type = 'button';
        menuKnap.setAttribute('aria-expanded', 'false');
        menuKnap.setAttribute('aria-controls', 'adminMenuPunkter');
        menuKnap.addEventListener('click', () => aabenMobil(!nav.classList.contains('am-menu--aaben')));
        top.append(menuKnap);

        const punkter = el('div', 'am-punkter');
        punkter.id = 'adminMenuPunkter';
        const bund = el('div', 'am-bund');
        const baner = el('a');
        baner.href = ROD + 'landing.html';
        baner.title = 'Til banevalg';
        baner.innerHTML = Ikon('sted');
        baner.append(el('span', 'am-tekst', 'Til banevalg'));
        const ud = knap('logud', 'Log ud');
        ud.id = 'logoutBtn';
        const fold = knap('fold', 'Fold menuen sammen', 'am-fold');
        fold.addEventListener('click', () => {
            gem(SMAL, ramme.classList.contains('am--smal') ? '0' : '1');
            saetBredde();
        });
        if (fraMinside()) {
            const min = el('a');
            min.href = ROD + 'minside.html';
            min.title = 'Til Min side';
            min.innerHTML = Ikon('person');
            min.append(el('span', 'am-tekst', 'Til Min side'));
            bund.append(min);
        }
        // Skift adgangskode: for alle med deres egen kode, også dem uden siden Indstillinger.
        // Ikke super-admin inde i klubben og ikke dem, der kom fra Min side (koden skiftes dér).
        if (erKlubAdmin() && !api.isSuperAdgangSession() && !fraMinside()) {
            const kode = knap('laas', 'Skift adgangskode');
            kode.id = 'skiftKodeBtn';
            kode.addEventListener('click', () => { aabenMobil(false); skiftKode(); });
            bund.append(kode);
        }
        // Kun sider fra klubstyringen (fx en træner med Fremmøde): brugeren kan ikke ændre baner og kampe
        // (backend/middleware/pagePermission.js KAMP_SIDER), så vejen til banevalget vises ikke
        const r = rettigheder();
        if (Array.isArray(r) && !r.some(x => KAMP_SIDER.includes(x))) baner.hidden = true;
        bund.append(baner, ud, fold);
        punkter.append(bund);

        nav.append(top, punkter);
        tegnPunkter();
        // De fleste sider har eget login (en lokal installation) og binder selv "Log ud"
        if (nav.hasAttribute('data-logud')) ud.addEventListener('click', logUd);
        // Klik på den side, man står på, henter den igen (hashchange kommer ikke)
        punkter.addEventListener('click', (e) => {
            const a = e.target.closest('a[data-side]');
            if (!a) return;
            aabenMobil(false);
            if (a.href === location.href) window.dispatchEvent(new HashChangeEvent('hashchange'));
        });
    }

    // Selve menupunkterne. Kan tegnes om (klubstyring slået til eller fra): de
    // punkter, der står der i forvejen, genbruges, så deres mærker bliver stående.
    function tegnPunkter() {
        const punkter = nav.querySelector('.am-punkter');
        const bund = punkter.querySelector('.am-bund');
        const gamle = new Map([...punkter.querySelectorAll('a[data-side]')].map(a => [a.dataset.side, a]));
        punkter.querySelectorAll('a[data-side], .am-gruppe').forEach(e => e.remove());
        for (const p of synlige()) {
            if (p.gruppe) { bund.before(el('div', 'am-gruppe', p.gruppe)); continue; }
            let a = gamle.get(p.id);
            if (!a) {
                a = el('a');
                a.href = adresse(p.id);
                a.dataset.side = p.id;
                a.title = p.navn;
                a.innerHTML = Ikon(p.ikon);
                a.append(el('span', 'am-tekst', p.navn));
            }
            bund.before(a);
        }
    }

    function aabenMobil(til) {
        nav.classList.toggle('am-menu--aaben', til);
        nav.querySelector('.am-menuknap').setAttribute('aria-expanded', String(til));
    }

    function saetBredde() {
        // Samme bredde på alle sider: menuen flytter sig kun, når man selv folder den
        const smal = laes(SMAL) === '1';
        ramme.classList.toggle('am--smal', smal);
        const fold = nav.querySelector('.am-fold');
        fold.title = smal ? 'Fold menuen ud' : 'Fold menuen sammen';
        fold.querySelector('.am-tekst').textContent = fold.title;
        fold.setAttribute('aria-label', fold.title);
    }

    // Siden skifter uden at blive genindlæst (admin.html)
    function saetAktiv(id) {
        if (!nav) return;
        aktiv = id;
        nav.querySelectorAll('a[data-side]').forEach(a => {
            if (a.dataset.side === id) a.setAttribute('aria-current', 'page');
            else a.removeAttribute('aria-current');
        });
        const p = MENU.find(x => x.id === id);
        if (p) document.title = `${p.navn} - Badminton Admin`;
        saetBredde();
    }

    // Tal eller prik ud for et menupunkt. { antal, tekst, slags: 'nyt' } — antal 0 fjerner det
    function maerke(id, { antal = 0, tekst = '', slags = '' } = {}) {
        const a = nav && nav.querySelector(`a[data-side="${id}"]`);
        if (!a) return;
        a.querySelector('.am-maerke')?.remove();
        const navn = MENU.find(x => x.id === id).navn;
        a.title = antal && tekst ? `${navn}: ${tekst}` : navn;
        if (!antal) return;
        const m = el('span', `am-maerke${slags ? ` am-maerke--${slags}` : ''}`, slags === 'nyt' ? '' : String(antal));
        m.setAttribute('role', 'img');
        m.setAttribute('aria-label', tekst || String(antal));
        a.append(m);
    }

    // Skuffen laves første gang, den åbnes. Serveren kræver den nuværende kode.
    function skiftKode() {
        // Nyheder har ingen skuffer: dér sendes man til Indstillinger
        if (!window.AdminUI) { location.href = ROD + 'settings.html#adgangskode'; return; }
        let sk = document.getElementById('skiftKodeSkuffe');
        if (!sk) {
            sk = el('aside', 'skuffe');
            sk.id = 'skiftKodeSkuffe';
            sk.setAttribute('role', 'dialog');
            sk.setAttribute('aria-labelledby', 'skiftKodeTitel');
            sk.setAttribute('aria-hidden', 'true');
            sk.innerHTML = `<div class="skuffe__top"><h2 id="skiftKodeTitel">Skift adgangskode</h2>
                    <button type="button" class="btn-secondary btn-sm" data-luk aria-label="Luk">&times;</button></div>
                <p class="am-lille">Din egen kode til klubbens sider. De andre brugeres koder ændres ikke.</p>
                <form id="skiftKodeForm" autocomplete="off">
                    <label class="am-felt">Nuværende adgangskode<input type="password" name="nu" autocomplete="current-password" required></label>
                    <label class="am-felt">Ny adgangskode<input type="password" name="ny" autocomplete="new-password" minlength="8" required><small>Mindst 8 tegn.</small></label>
                    <label class="am-felt">Gentag ny adgangskode<input type="password" name="igen" autocomplete="new-password" minlength="8" required></label>
                    <p class="tekst-fare" id="skiftKodeFejl" role="alert" hidden></p>
                    <div class="am-knaprad"><button type="submit" class="btn-primary">Skift adgangskode</button></div>
                </form>`;
            document.body.append(sk);
            const form = sk.querySelector('form'), fejl = sk.querySelector('#skiftKodeFejl');
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const f = form.elements;
                const vis = (t) => { fejl.textContent = t; fejl.hidden = !t; };
                if (f.ny.value !== f.igen.value) return vis('De to nye adgangskoder er ikke ens.');
                const k = form.querySelector('[type=submit]');
                k.disabled = true;
                try {
                    await api.changeClubAdminPassword(f.nu.value, f.ny.value);
                    form.reset();
                    vis('');
                    window.AdminUI.lukSkuffe(sk);
                    window.AdminUI.kvittering('Adgangskoden er skiftet');
                } catch (err) { vis(err.message || 'Adgangskoden blev ikke skiftet.'); } finally { k.disabled = false; }
            });
        }
        sk.querySelector('form').reset();
        sk.querySelector('#skiftKodeFejl').hidden = true;
        window.AdminUI.aabnSkuffe(sk);
    }

    async function logUd() {
        if (await api.logoutTilLogin()) return;
        location.href = ROD + 'admin.html';
    }

    // ── Klubbens navn og logo øverst ──
    function visKlub(k) {
        const navnEl = nav.querySelector('.am-klub__navn');
        const logoEl = nav.querySelector('.am-klub__logo');
        const navn = (k && k.navn) || 'Admin';
        navnEl.replaceChildren(el('strong', null, navn));
        const superKl = superTid();
        if (superKl != null) {
            const m = el('span', 'maerke maerke--afventer am-super', superKl ? `Super-admin til ${superKl}` : 'Super-admin');
            m.id = 'superAdgangMaerke';
            m.title = 'Du er inde i klubben som super-admin med fuld adgang. Åbn klubben igen fra super-admin, når tiden er gået.';
            navnEl.append(m);
        } else if (k && k.navn) {
            navnEl.append(el('small', null, 'Admin'));
        }
        if (k && k.logo) {
            const img = el('img');
            img.alt = '';
            img.src = k.logo;
            img.addEventListener('error', () => visKlub({ navn: k.navn }));   // billedet mangler: forbogstavet
            logoEl.replaceChildren(img);
        } else {
            logoEl.replaceChildren(navn[0]);
        }
        logoEl.classList.toggle('am-klub__logo--billede', !!(k && k.logo));
    }

    // Super-admin inde i klubben ("Åbn klubbens admin"): hvornår de 4 timer slutter
    function superTid() {
        if (!erKlubAdmin() || !api.isSuperAdgangSession()) return null;
        const p = api.getTokenPayload() || {};
        const slut = p.loggetInd ? (p.loggetInd + 4 * 3600) : p.exp;
        return slut ? new Date(slut * 1000).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '';
    }

    function laesKlub() {
        try { return JSON.parse(laes(KLUB) || 'null'); } catch { return null; /* korrupt — hentes igen */ }
    }

    // Står man på en side, man ikke må se: til den første, man må
    function tjekAdgang() {
        if (!(api && api.token && aktiv && !maaSe(aktiv))) return;
        window.AdminMenu.adgang = false;   // sidens script henter intet imens
        location.replace(adresse(foerste()));
    }

    async function hentKlub() {
        const gemt = laesKlub();
        visKlub(gemt);
        if (!api || !api.token) return;
        try {
            const mode = await api.getMode();
            const navn = (mode && mode.klub) || null;
            const nyeDele = (mode && mode.klubstyring) || [];
            if (nyeDele.join() !== dele.join()) {
                // Slået til eller fra i super-admin siden sidst: menuen tegnes om
                dele = nyeDele;
                tegnPunkter();
                saetAktiv(aktiv);
            }
            await hentUdpeget();
            tjekAdgang();
            let logo = null;
            if (navn && window.LogoMatch) {
                const fundet = LogoMatch.matchLogo(navn, await api.getPublicLogos().catch(() => []));
                logo = fundet ? fundet.url || null : null;
            }
            const k = { navn, logo, dele };
            if (JSON.stringify(k) === JSON.stringify(gemt)) return;
            gem(KLUB, JSON.stringify(k));
            visKlub(k);
        } catch { /* navnet er pynt — menuen virker uden */ }
    }

    // Er brugeren udpeget til Børneattester, og er der nogen, der mangler? Kun klubber, der har delen
    async function hentUdpeget() {
        if (!dele.includes('boerneattester') || !erKlubAdmin()) return;
        const svar = await api.getBoerneattestStatus().catch(() => null);
        if (!svar) return;
        const nye = svar.adgang ? ['boerneattester'] : [];
        if (nye.join() !== udpeget.join()) {
            udpeget = nye;
            gem(UDPEGET, svar.adgang ? migId() : '');
            tegnPunkter();
            saetAktiv(aktiv);
        }
        maerke('boerneattester', { antal: svar.antal, tekst: `${svar.antal} mangler eller skal snart fornyes` });
    }

    // ── Adgang ──

    // Links inde på siderne til en side, brugeren ikke må se, bliver til almindelig tekst
    function rydLinks(rod = document) {
        rod.querySelectorAll('a[data-kraever]').forEach(a => {
            if (maaSe(a.dataset.kraever)) return;
            const s = el('span');
            s.append(...a.childNodes);
            a.replaceWith(s);
        });
    }

    // klar: løftet indfries, når klubbens dele af klubstyringen er hentet — siderne
    // i klubstyringen venter på det, før de henter noget (og ser så på .adgang)
    window.AdminMenu = { dele: () => [...dele], adgang: true, altAdgang, maaSe, maaSeLink, foerste, adresse, saetAktiv, maerke, hentUdpeget, rydLinks, klar: Promise.resolve() };

    dele = ((laesKlub() || {}).dele || []).filter(d => typeof d === 'string');
    if (migId() && laes(UDPEGET) === migId()) udpeget = ['boerneattester'];
    if (!nav) return;
    // Kun holdleder på admin.html, eller en side uden adgang: til den første, man må se.
    // En side i klubstyringen venter på svaret fra serveren (hentKlub): den kan lige være slået til.
    // Det samme gælder en bruger, hvis egne sider ligger i klubstyringen (fx en træner med kun
    // Fremmøde): ellers ville den første tilladte side blive valgt, før delene er kendt.
    const iKlubstyring = (id) => !!(MENU.find(p => p.id === id) || {}).klubstyring;
    const venter = !dele.length && (iKlubstyring(aktiv) || (rettigheder() || []).some(iKlubstyring));
    if (!venter) tjekAdgang();
    tegn();
    saetAktiv(aktiv);
    if (nav.dataset.titel) document.title = nav.dataset.titel;
    rydLinks();
    window.AdminMenu.klar = hentKlub();
})();
