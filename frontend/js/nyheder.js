/* Nyheder til klubberne (data i js/nyheder-data.js).
 *
 * - En prik på "Nyheder" i admin-menuen (js/admin-menu.js), når der er nyheder,
 *   man ikke har set.
 * - Siden nyheder.html viser dem. Åbnes den, regnes de for set, og prikken går væk.
 * - "Kræver handling", når en TV-skærm kører en version, der er ældre end en
 *   udgivelse fra for over en uge siden (GET /api/screens/foraeldede): et gult tal på
 *   "Tablets og TV" i menuen og en boks øverst på den side. Kun for brugere, der
 *   har adgang til siden — ellers hentes det slet ikke.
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
    const VIS = 12;                      // så mange vises, før "Vis alle" (flere, når flere er usete)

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

    // Må brugeren se skærmene (side-rettigheden devicetokens)?
    const maaSeSkaerme = () => !!(api && api.token && vindue.AdminMenu && AdminMenu.maaSe('devicetokens'));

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
        const top = el('div', 'tv-handling__top');
        top.append(el('span', 'maerke maerke--afventer', 'Kræver handling'));
        top.append(el('strong', null,
            tv.skaerme.length === 1 ? 'En TV-skærm opdaterer sig ikke selv' : `${tv.skaerme.length} TV-skærme opdaterer sig ikke selv`));
        boks.append(top);

        boks.append(el('p', null,
            `Version ${tv.krav.version} kom ${datoTekst(tv.krav.udgivet)}, men ${tv.skaerme.length === 1 ? 'denne skærm' : 'disse skærme'} kører stadig en ældre:`));
        const liste = el('ul');
        for (const s of tv.skaerme) {
            const li = el('li', null, skaermNavn(s) + ' ');
            li.append(el('span', 'tekst-daempet', `(${s.kioskVersion})`));
            liste.append(li);
        }
        boks.append(liste);
        boks.append(el('p', null, 'Genstart skærmen, så henter den normalt selv den nye version. Hjælper det ikke, så åbn skærmen i listen, og tryk "Installér nyeste nu".'));
        boks.hidden = false;
    }

    // ── Mærkerne i menuen ──

    function saetPrik(ulaeste) {
        if (!vindue.AdminMenu) return;
        AdminMenu.maerke('nyheder', { antal: ulaeste, slags: 'nyt', tekst: ulaeste === 1 ? '1 ny nyhed' : `${ulaeste} nye nyheder` });
    }

    function saetTv(antal) {
        if (!vindue.AdminMenu) return;
        AdminMenu.maerke('devicetokens', { antal, tekst: antal === 1 ? 'en TV-skærm opdaterer sig ikke selv' : `${antal} TV-skærme opdaterer sig ikke selv` });
    }

    // ── Siden nyheder.html ──

    function tegnListe(liste, aeldreKnap, set) {
        liste.replaceChildren();
        const ulaeste = nyheder.filter(n => !set.has(n.id)).length;
        const synlige = nyheder.slice(0, Math.max(VIS, ulaeste));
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
                if (n.hvor.href && (!vindue.AdminMenu || AdminMenu.maaSeLink(n.hvor.href))) {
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
        // på Nyheder, hvor det sete skal gemmes på brugeren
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
            // "Nyt" på de usete, og så regnes de for set
            tegnListe(liste, document.getElementById('nyhederAlle'), set);
            const alle = nyheder.map(n => n.id);
            gemSet(new Set([...set, ...alle]));
            if (paaServer && alle.some(id => !paaServer.has(id))) gemSetServer(alle);
            saetPrik(0);
        } else {
            saetPrik(ulaeste);
        }

        const tv = await hentTvForaeldet();
        saetTv(tv && Array.isArray(tv.skaerme) ? tv.skaerme.length : 0);
        const boks = document.getElementById('tvHandling');
        if (boks) tegnHandling(boks, tv);
    }

    // Til tests (Node): ren logik uden DOM
    if (typeof module === 'object' && module.exports) {
        module.exports = { datoTekst, skaermNavn };
        return;
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
