/* Nyheder til klubberne (data i js/nyheder-data.js).
 *
 * - En prik på "Indstillinger" i admin-menuen, når der er nyheder, man ikke har
 *   set i denne browser, eller en TV-skærm, der ikke har opdateret sig selv.
 * - Kortet "Nyheder" nederst på Indstillinger — øverst, når der er noget, man ikke
 *   har set (Jesper 2026-12-11). De 3–5 nyeste (flere ved usete), resten bag
 *   "Vis alle". Åbnes siden, regnes nyhederne for set, og prikken går væk.
 * - "Kræver handling" altid øverst på siden, når en skærm kører en version, der er
 *   ældre end en udgivelse fra for over en uge siden (GET /api/screens/foraeldede).
 *
 * "Set" huskes på brugeren i klubbens database (GET/PUT /api/club-admin/nyheder-set),
 * så en nyhed kun fremhæves én gang — også i en ny browser. Browseren husker en kopi
 * (localStorage, pr. klub), så prikken ikke skal vente på serveren. Super-admin på
 * besøg og en lokal installation har ingen bruger i klubben: der er kopien det eneste.
 */
(function () {
    'use strict';

    const SET_NOEGLE = 'nyhederSet';
    const TV_NOEGLE = 'nyhederTvForaeldet';
    const TV_CACHE_MS = 5 * 60 * 1000;   // admin-siderne skifter tit — spørg højst hvert 5. min
    const VIS_MINDST = 3;                // så mange vises altid, før "Vis alle"
    const VIS_HOEJST = 5;                // … og højst så mange, selv om flere er usete

    const vindue = typeof window !== 'undefined' ? window : {};   // Node (tests) har intet vindue
    const nyheder = Array.isArray(vindue.NYHEDER) ? vindue.NYHEDER : [];
    const api = vindue.BadmintonAPI;

    function setIds() {
        try {
            const v = JSON.parse(localStorage.getItem(SET_NOEGLE) || '[]');
            return new Set(Array.isArray(v) ? v : []);
        } catch { return new Set(); }
    }

    function gemSet(ids) {
        try { localStorage.setItem(SET_NOEGLE, JSON.stringify([...ids])); } catch { /* privat vindue */ }
    }

    // Det, brugeren har set i andre browsere. null: serveren gemmer ikke for denne
    // bruger (super-admin, lokal installation) eller kunne ikke nås.
    async function hentSetServer() {
        if (!api || !api.token) return null;
        try {
            const svar = await api.request('/club-admin/nyheder-set', { timeout: 10000 }, 1);
            return svar && svar.gemmes && Array.isArray(svar.ids) ? new Set(svar.ids) : null;
        } catch {
            return null;
        }
    }

    function gemSetServer(ids) {
        if (!api || !api.token) return;
        api.request('/club-admin/nyheder-set', { method: 'PUT', body: JSON.stringify({ ids }), timeout: 10000 }, 1).catch(() => { /* prøves igen næste gang */ });
    }

    // 'ÅÅÅÅ-MM-DD' (som lokal dato, ikke UTC) eller et tidspunkt i ms → "10. dec. 2026"
    function datoTekst(dato) {
        let d;
        if (typeof dato === 'number') d = new Date(dato);
        else { const [a, m, dag] = String(dato).split('-').map(Number); d = new Date(a, m - 1, dag); }
        return d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function el(tag, klasse, tekst) {
        const e = document.createElement(tag);
        if (klasse) e.className = klasse;
        if (tekst != null) e.textContent = tekst;
        return e;
    }

    // ── TV-skærme, der ikke har opdateret sig selv ──

    // Må brugeren se skærmene (side-rettigheden devicetokens)? Uden login (en
    // lokal installation) svarer serveren selv.
    function maaSeSkaerme() {
        if (!api || !api.token) return false;
        const sider = api.getPagePermissions();
        return !sider || sider.includes('devicetokens');
    }

    async function hentTvForaeldet() {
        if (!maaSeSkaerme()) return null;
        try {
            const gemt = JSON.parse(sessionStorage.getItem(TV_NOEGLE) || 'null');
            if (gemt && Date.now() - gemt.tid < TV_CACHE_MS) return gemt.svar;
        } catch { /* ignoreres */ }
        try {
            const svar = await api.request('/screens/foraeldede', { timeout: 15000 }, 1);
            try { sessionStorage.setItem(TV_NOEGLE, JSON.stringify({ tid: Date.now(), svar })); } catch { /* ignoreres */ }
            return svar;
        } catch {
            return null;   // ingen advarsel hellere end en forkert
        }
    }

    function skaermNavn(s) {
        const dele = [];
        if (s.bane) dele.push(`Bane ${s.bane}`);
        else if (s.side === 'oversigt') dele.push('Oversigt');
        if (s.navn) dele.push(s.navn);
        return dele.join(' – ') || 'Skærm uden navn';
    }

    function tegnHandling(boks, tv) {
        boks.replaceChildren();
        if (!tv || !Array.isArray(tv.skaerme) || !tv.skaerme.length || !tv.krav) {
            boks.hidden = true;
            return;
        }
        const top = el('div', 'nyhed__top');
        top.append(el('span', 'maerke maerke--afventer', 'Kræver handling'));
        top.append(el('strong', 'nyhed__titel',
            tv.skaerme.length === 1 ? 'En TV-skærm opdaterer sig ikke selv' : `${tv.skaerme.length} TV-skærme opdaterer sig ikke selv`));
        boks.append(top);

        boks.append(el('p', 'nyhed__tekst',
            `Version ${tv.krav.version} kom ${datoTekst(tv.krav.udgivet)}, men ${tv.skaerme.length === 1 ? 'denne skærm' : 'disse skærme'} kører stadig en ældre:`));
        const liste = el('ul', 'nyheder-tv');
        for (const s of tv.skaerme) {
            const li = el('li', null, skaermNavn(s) + ' ');
            li.append(el('span', 'tekst-daempet', `(${s.kioskVersion})`));
            liste.append(li);
        }
        boks.append(liste);
        const hvad = el('p', 'nyhed__tekst', 'Genstart skærmen, så henter den normalt selv den nye version. Hjælper det ikke, så tryk "Installér nyeste nu" ved skærmen under ');
        const link = el('a', null, 'Adgangslinks');
        link.href = 'admin.html#device-tokens';
        hvad.append(link, '.');
        boks.append(hvad);
        boks.hidden = false;
    }

    // ── Prikken i menuen ──

    function saetPrik(ulaeste, tvAntal) {
        const link = document.querySelector('.admin-nav a[href="settings.html"]');
        if (!link) return;
        let prik = link.querySelector('.nav-prik');
        if (!ulaeste && !tvAntal) {
            if (prik) prik.remove();
            return;
        }
        if (!prik) {
            prik = el('span', 'nav-prik');
            link.append(prik);
        }
        prik.classList.toggle('nav-prik--handling', !!tvAntal);
        const tekst = tvAntal ? 'Kræver handling: en TV-skærm opdaterer sig ikke selv'
            : (ulaeste === 1 ? '1 ny nyhed' : `${ulaeste} nye nyheder`);
        prik.setAttribute('role', 'img');
        prik.setAttribute('aria-label', tekst);
        link.title = tekst;
    }

    // ── Kortet på Indstillinger ──

    function tegnListe(liste, aeldreKnap, set) {
        liste.replaceChildren();
        // De nyeste — flere, hvis der er usete, men aldrig over VIS_HOEJST (første
        // besøg: alle er usete, og en lang liste øverst på siden er for meget)
        const ulaeste = nyheder.filter(n => !set.has(n.id)).length;
        const synlige = nyheder.slice(0, Math.min(Math.max(VIS_MINDST, ulaeste), VIS_HOEJST));
        const resten = nyheder.length - synlige.length;
        const tegn = (n) => {
            const li = el('li', 'nyhed');
            li.append(el('time', 'nyhed__dato', datoTekst(n.dato)));
            li.lastChild.dateTime = n.dato;
            const krop = el('div', 'nyhed__krop');
            const top = el('div', 'nyhed__top');
            top.append(el('strong', 'nyhed__titel', n.titel));
            if (!set.has(n.id)) top.append(el('span', 'maerke maerke--kategori', 'Nyt'));
            if (n.handling) top.append(el('span', 'maerke maerke--afventer', 'Kræver handling'));
            krop.append(top, el('p', 'nyhed__tekst', n.tekst));
            if (n.hvor && n.hvor.tekst) {
                const hvor = el('p', 'nyhed__hvor');
                if (n.hvor.href) {
                    const a = el('a', null, n.hvor.tekst);
                    a.href = n.hvor.href;
                    hvor.append('Find det: ', a);
                } else {
                    hvor.textContent = 'Find det: ' + n.hvor.tekst;
                }
                krop.append(hvor);
            }
            li.append(krop);
            liste.append(li);
        };
        synlige.forEach(tegn);
        if (!nyheder.length) liste.append(el('li', 'tekst-daempet', 'Ingen nyheder endnu.'));

        aeldreKnap.hidden = resten <= 0;
        aeldreKnap.textContent = `Vis alle nyheder (${resten} mere)`;
        aeldreKnap.onclick = () => {
            liste.replaceChildren();
            nyheder.forEach(tegn);
            aeldreKnap.hidden = true;
        };
    }

    async function start() {
        const set = setIds();
        const liste = document.getElementById('nyhederListe');
        const mangler = () => nyheder.filter(n => !set.has(n.id));
        // Spørg kun serveren, når det kan ændre noget: der er usete her — eller vi står
        // på Indstillinger, hvor det sete skal gemmes på brugeren
        let paaServer = null;
        if (liste || mangler().length) {
            paaServer = await hentSetServer();
            if (paaServer) {
                paaServer.forEach(id => set.add(id));
                gemSet(set);
            }
        }
        const ulaeste = mangler().length;

        if (liste) {
            // Indstillinger: kortet står nederst. Er der noget nyt, flyttes det op
            // over kolonnerne. "Nyt" på de usete, og så regnes de for set.
            const kort = document.getElementById('nyheder');
            const kolonner = document.querySelector('.settings-grid');
            if (ulaeste && kort && kolonner) kolonner.before(kort);
            tegnListe(liste, document.getElementById('nyhederAlle'), set);
            const alle = nyheder.map(n => n.id);
            gemSet(new Set([...set, ...alle]));
            if (paaServer && alle.some(id => !paaServer.has(id))) gemSetServer(alle);
            saetPrik(0, 0);
        } else {
            saetPrik(ulaeste, 0);
        }

        const tv = await hentTvForaeldet();
        const tvAntal = tv && Array.isArray(tv.skaerme) ? tv.skaerme.length : 0;
        const boks = document.getElementById('nyhederHandling');
        if (boks) tegnHandling(boks, tv);
        saetPrik(liste ? 0 : ulaeste, tvAntal);
    }

    // Til tests (Node): ren logik uden DOM
    if (typeof module === 'object' && module.exports) {
        module.exports = { datoTekst, skaermNavn };
        return;
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
