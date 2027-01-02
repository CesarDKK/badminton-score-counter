// Næste sæson som kladde (traeningshold.html, visningen "Næste sæson"): klubben
// kopierer denne sæsons hold uden spillere og lægger dem på plads på en tavle med
// ugens dage og klubbens haller. Medlemmer og trænere ser først holdene, når
// klubben viser sæsonen. Tavlen advarer om to ting: to hold i samme hal på samme
// tid, og en træner der står to steder (js/ugeplan.js).
// Serveren: backend/routes/traening.js (naeste-saeson). Startes af traeningshold.js.
(function () {
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const U = window.Ugeplan;
    const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
    const dato = (iso) => iso.split('-').reverse().map(Number).join('.').replace(/\.(\d{4})$/, '.$1');
    const saeson = (iso) => { const [aar, md] = iso.split('-').map(Number); const s = md >= 7 ? aar : aar - 1; return `${s}/${String(s + 1).slice(2)}`; };
    // Sæsonens navn regnes fra slutdatoen, som serveren gør det (kontingent og betalingsdato), så navnet er det samme alle steder
    const saesonAfSlut = (iso) => { const [aar, md] = iso.split('-').map(Number); const s = md < 7 ? aar - 1 : aar; return `${s}/${String(s + 1).slice(2)}`; };
    const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

    let valg = null;     // { data(), hent(), aabnHold(id), nytHold() }
    let rod = null, fdRod = null, trinRod = null;
    let trin = 1;   // 1 Planlæg hold (tavlen), 2 Fordel spillerne (js/fordeling.js), 3 Klar til sæsonstart
    let igang = false;
    let kopierer = false;   // formularen "Kopiér flere hold" er slået ud

    const kladder = () => valg.data().kladder || [];
    // Hold i næste sæson, som klubben allerede har vist for medlemmerne: de står med på tavlen
    const viste = () => (valg.data().hold || []).filter(h => !h.slut && h.saeson_start > valg.data().idag);
    // Denne sæsons hold, der ikke har en kopi i næste sæson endnu
    const kanKopieres = () => {
        const kopieret = new Set([...kladder(), ...viste()].map(h => h.kopi_af).filter(Boolean));
        return (valg.data().hold || []).filter(h => !h.slut && h.saeson_start <= valg.data().idag && !kopieret.has(h.id));
    };
    // Næste sæsons datoer: dem, holdene har, ellers serverens forslag
    const datoer = () => {
        const k = kladder()[0] || viste()[0];
        return k ? { start: k.saeson_start, slut: k.saeson_slut } : (valg.data().naeste || { start: '', slut: '' });
    };
    // ── Klar til sæsonstart? (tallene kommer fra fordelingen) ──
    const ADVAR_DAGE = 30;
    const dageTil = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${valg.data().idag}T00:00:00Z`)) / 86400000);
    const langDato = (iso) => { const [aar, m, dag] = iso.split('-').map(Number); return `${dag}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]} ${aar}`; };
    const naarTekst = (dage) => (dage > 1 ? `om ${dage} dage` : dage === 1 ? 'i morgen' : dage === 0 ? 'i dag' : dage === -1 ? 'i går' : `for ${-dage} dage siden`);
    // Til advarslen øverst på Træningshold: kladden er skjult, og sæsonen er tæt på eller i gang
    function skjultKladde() {
        const kl = kladder();
        if (!kl.length) return '';
        const start = kl.map(h => h.saeson_start).sort()[0], dage = dageTil(start);
        if (dage > ADVAR_DAGE) return '';
        return `Næste sæson ${dage >= 0 ? 'begynder' : 'begyndte'} ${naarTekst(dage)}, og ${kl.length} hold er stadig en kladde, som medlemmerne ikke kan se.`;
    }
    let klar = null, klarKilde = null, klarNr = 0;
    async function hentKlar() {
        const nr = ++klarNr;
        klarKilde = valg.data();
        try {
            const svar = await api.getFordeling();
            if (nr !== klarNr) return;
            klar = svar.klar || null;
        } catch { if (nr === klarNr) klar = null; }
        const felt = rod && rod.querySelector('#nsKlar');
        if (felt) felt.innerHTML = klarHtml();
        if (trinRod && trinRod.innerHTML) trinRod.innerHTML = trinHtml();
    }
    // De tre trin øverst: hvor er vi, og hvad mangler i det sidste
    function trinHtml() {
        const mangler = klar ? klar.punkter.length : 0;
        const knap = (n, tekst, ekstra = '') => `<button type="button" class="am-chip ns-trin__knap" data-trin="${n}"${n === 2 ? ' data-ns="fordel"' : ''}${trin === n ? ' aria-current="step"' : ''}><span class="ns-trin__nr">${n}</span> ${tekst}${ekstra}</button>`;
        return `<nav class="ns-trin" aria-label="Trin i planen for næste sæson">${knap(1, 'Planlæg hold')}${knap(2, 'Fordel spillerne')}${knap(3, 'Klar til sæsonstart', klar ? (mangler ? ` <span class="maerke maerke--${klar.punkter.some(p => p.haster) ? 'fare' : 'afventer'}">${mangler}</span>` : ' <span class="maerke maerke--vundet">✓</span>') : '')}</nav>`;
    }
    function klarHtml() {
        if (!klar) return '';
        const betaling = window.AdminMenu && window.AdminMenu.maaSe('betaling');
        const hvor = (p) => (p.hvor === 'fordeling' ? ' <button type="button" class="fd-brug" data-ns="fordel">Fordel spillerne</button>'
            : p.hvor === 'betaling' ? (betaling ? ' <a class="fd-brug" href="betaling.html">Betaling</a>' : ' Kassereren sætter datoen under Betaling.') : '');
        return `
        <div class="am-kort ns-klar">
            <h3 class="ns-titel">Klar til sæsonstart? ${klar.punkter.length ? `<span class="maerke maerke--${klar.punkter.some(p => p.haster) ? 'fare' : 'afventer'}">${klar.punkter.length} ${klar.punkter.length === 1 ? 'ting' : 'ting'} mangler</span>` : '<span class="maerke maerke--vundet">Alt er klar</span>'}</h3>
            <p class="am-lille">Sæsonen ${klar.dage >= 0 ? 'begynder' : 'begyndte'} ${langDato(klar.start)}, ${naarTekst(klar.dage)}. Den dag skifter ugeplanen og Min side selv til de nye hold, og de gamle hold flytter til "Tidligere sæsoner" med deres fremmøde.</p>
            ${klar.punkter.length ? `<ul class="ns-klar__liste">${klar.punkter.map(p => `<li${p.haster ? ' class="ns-klar__haster"' : ''}>${escapeHtml(p.tekst)}${hvor(p)}</li>`).join('')}</ul>`
                : '<p class="am-lille">Alle er placeret og har svaret, holdene er vist, og datoerne er sat.</p>'}
        </div>`;
    }

    const tiderTekst = (h) => (h.tider.length ? h.tider.map(t => `${U.UGEDAGE[t.ugedag - 1]} ${U.kl(t.fra)}–${U.kl(t.til)}`).join(', ') : 'Ingen træningstid');

    function navne() {
        const m = new Map();
        for (const p of valg.data().personer || []) m.set(p.bruger_id ? `b${p.bruger_id}` : `m${p.medlem_id}`, p.navn);
        return m;
    }

    // Formularen: vælg datoer og hvilke hold der kopieres
    function kopiForm(foerste) {
        const hold = kanKopieres();
        const d = datoer();
        return `
        <form id="nsForm" autocomplete="off" data-vogt>
            ${foerste ? `<div class="am-felter">
                <label class="am-felt">Sæsonen begynder<input type="date" name="start" value="${escapeHtml(d.start)}" required></label>
                <label class="am-felt">Sæsonen slutter<input type="date" name="slut" value="${escapeHtml(d.slut)}" required></label>
            </div>` : ''}
            ${hold.length ? `<h3 class="skuffe__afsnit">Hold, der kopieres fra denne sæson</h3>
            <div class="ns-vaelg">${hold.map(h => `
                <label class="ns-vaelg__hold"><input type="checkbox" name="hold" value="${h.id}" checked> <span><strong>${escapeHtml(h.navn)}</strong><small>${escapeHtml(tiderTekst(h))}</small></span></label>`).join('')}</div>
            <p class="am-lille">Tider, hal, pladser, pris, træner og beskrivelse følger med. Spillerne følger ikke med.</p>` : (foerste ? '<p class="am-lille">Der er ingen hold i denne sæson at kopiere. Opret holdene til næste sæson et ad gangen.</p>' : '')}
            <div class="am-knaprad">
                ${hold.length ? `<button type="submit" class="btn-primary">${foerste ? 'Opret kladden' : 'Kopiér holdene'}</button>` : ''}
                ${foerste ? `<button type="button" class="btn-secondary" data-ns="nyt">${hold.length ? 'Start uden at kopiere' : 'Nyt hold til næste sæson'}</button>` : '<button type="button" class="btn-secondary" data-ns="fortryd">Fortryd</button>'}
            </div>
        </form>`;
    }

    // En blok på tavlen: kan trækkes til en anden dag eller hal, og åbner holdet ved tryk
    function blok(x, h, ramt) {
        return `
        <button type="button"${h && h.kladde ? ' draggable="true"' : ''} data-hold="${x.id}" data-ugedag="${x.ugedag}" data-fra="${x.fra}" class="up-blok up-blok--${escapeHtml(x.gruppe)}${ramt.has(`${x.id}|${x.ugedag}|${x.fra}`) ? ' up-blok--ramt' : ''}">
            <span class="up-tid">${U.kl(x.fra)}–${U.kl(x.til)}</span>
            <strong>${escapeHtml(x.hold)}</strong>
            ${x.baner ? `<span class="up-bane">${escapeHtml(U.baneTekst(x.baner).replace(/^b/, 'B'))}</span>` : ''}
            ${h && h.traener ? `<span class="up-bane">${escapeHtml(h.traener)}</span>` : ''}
        </button>`;
    }

    // Tavlen: én række pr. hal med ugens syv dage
    function tavle(hold, ramt) {
        const haller = (valg.data().haller || []).map(h => h.navn);
        const blokke = U.blokke(hold);
        const medHold = new Map(hold.map(h => [h.id, h]));
        // Tider uden hal (eller i en hal, der er slettet) får deres egen række
        const raekker = [...haller.map(n => ({ hal: n, titel: n })), ...(blokke.some(b => !haller.includes(b.hal)) || !haller.length ? [{ hal: '', titel: haller.length ? 'Uden hal' : '' }] : [])];
        return raekker.map(r => {
            const mine = blokke.filter(b => (r.hal ? b.hal === r.hal : !haller.includes(b.hal)));
            const hal = (valg.data().haller || []).find(h => h.navn === r.hal);
            return `
            <section class="ns-hal">
                ${r.titel ? `<h3>${escapeHtml(r.titel)}${hal ? ` <small>${hal.baner} ${hal.baner === 1 ? 'bane' : 'baner'}</small>` : ''}</h3>` : ''}
                <div class="ns-uge">${U.UGEDAGE.map((dag, i) => {
                    const idag = mine.filter(b => b.ugedag === i + 1);
                    return `<div class="ns-dag${idag.length ? '' : ' ns-dag--tom'}" data-dag="${i + 1}" data-hal="${escapeHtml(r.hal)}"><h4>${dag}</h4>${idag.map(b => blok(b, medHold.get(b.id), ramt)).join('')}</div>`;
                }).join('')}</div>
            </section>`;
        }).join('');
    }

    function kort(h) {
        return `
        <section class="am-kort th-hold" data-hold="${h.id}">
            <h3>${escapeHtml(h.navn)}</h3>
            <ul class="am-lille th-tider">${h.tider.length ? h.tider.map(t => `<li>${escapeHtml([`${U.UGEDAGE[t.ugedag - 1]} ${U.kl(t.fra)}–${U.kl(t.til)}`, t.hal, t.baner && U.baneTekst(t.baner)].filter(Boolean).join(' · '))}</li>`).join('') : '<li>Ingen træningstid endnu</li>'}</ul>
            <p class="am-lille">${[h.traener && `Træner: ${escapeHtml(h.traener)}`, h.alder && escapeHtml(h.alder), h.pladser ? `${h.pladser} pladser` : 'Ingen grænse for pladser',
                valg.data().medBetaling && (h.pris ? `${kr(h.pris)} for sæsonen` : 'Ingen pris sat')].filter(Boolean).join('<br>')}</p>
            ${h.aendret_af && h.aendret_tid ? `<p class="am-lille ns-af">Sidst ændret af ${escapeHtml(h.aendret_af)} ${window.AdminUI.naar(h.aendret_tid)}</p>` : ''}
            <div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-ns="ret">Ret holdet</button></div>
        </section>`;
    }

    // Det skrevne i "Kopiér hold" bliver stående, når tavlen tegnes igen
    const tegn = () => window.AdminUI.tegnMed(tegnNu);
    function tegnNu() {
        if (!rod) return;
        // Fordelingen af spillere (js/fordeling.js) har sin egen side under Næste sæson
        const kl = kladder(), vist = viste();
        const hold = [...kl, ...vist];
        if (!hold.length) trin = 1;
        trinRod.innerHTML = hold.length ? trinHtml() : '';
        rod.hidden = trin === 2;
        fdRod.hidden = trin !== 2;
        if (trin === 2) return;
        if (!hold.length) {
            kopierer = false;
            rod.innerHTML = `
            <div class="am-kort">
                <h2 class="ns-titel">Planlæg næste sæson</h2>
                <p>Her laver I planen for næste sæson, mens denne sæson kører videre. Holdene er en kladde: medlemmer og trænere kan ikke se dem, før I selv viser sæsonen.</p>
                ${kopiForm(true)}
            </div>`;
            return;
        }
        const d = datoer();
        // Overblikket hentes igen, når holdene er hentet på ny
        if (klarKilde !== valg.data()) hentKlar();
        const hal = U.halSammenfald(hold), traener = U.traenerSammenfald(hold, navne());
        const ramt = new Set([...hal, ...traener].flatMap(s => [s.a, s.b]).map(x => `${x.id}|${x.ugedag}|${x.fra}`));
        const uden = hold.filter(h => !h.tider.length);
        const flere = kanKopieres();
        // Flere kan arbejde på planen: vis, hvem der sidst har rettet et hold eller flyttet det
        const sidst = hold.filter(h => h.aendret_af && h.aendret_tid).sort((a, b) => (a.aendret_tid < b.aendret_tid ? 1 : -1))[0];
        // Trin 3: hvad mangler, før sæsonen begynder, og knappen, der viser sæsonen
        if (trin === 3) {
            rod.innerHTML = `
            <div id="nsKlar">${klarHtml()}</div>
            <div class="am-kort">
                <h3 class="ns-titel">${kl.length ? 'Vis sæsonen for medlemmerne' : 'Sæsonen er vist for medlemmerne'}</h3>
                <p class="am-lille">${kl.length ? `${kl.length} hold er stadig en kladde, som medlemmer og trænere ikke kan se. Når I viser sæsonen, står holdene i ugeplanen og på Min side.` : 'Holdene står i ugeplanen og på Min side. Nye hold herfra begynder som kladde.'}</p>
                ${kl.length ? '<div class="am-knaprad"><button type="button" class="btn-primary" data-ns="vis">Vis sæsonen for medlemmerne …</button></div>' : ''}
            </div>`;
            return;
        }
        rod.innerHTML = `
        <div class="am-kort">
            <h2 class="ns-titel">Næste sæson ${d.slut ? saesonAfSlut(d.slut) : saeson(d.start)} ${kl.length ? '<span class="maerke maerke--afventer">Kladde</span>' : '<span class="maerke maerke--neutral">Vist for medlemmerne</span>'}</h2>
            <p class="am-lille">${kl.length ? `${kl.length} hold i kladden · ${dato(d.start)} til ${dato(d.slut)} · Medlemmer og trænere kan ikke se kladden.${vist.length ? ` ${vist.length} hold er allerede vist og står med på tavlen.` : ''}`
                : `${vist.length} hold · ${dato(d.start)} til ${dato(d.slut)} · Holdene står også under Hold. Nye hold herfra begynder som kladde.`}</p>
            ${sidst ? `<p class="am-lille ns-sidst">Sidst ændret af <strong>${escapeHtml(sidst.aendret_af)}</strong> ${window.AdminUI.naar(sidst.aendret_tid)}.</p>` : ''}
            ${kopierer ? kopiForm(false) : `<div class="am-knaprad">
                <button type="button" class="btn-primary" data-ns="nyt">Nyt hold</button>
                ${flere.length || kl.length ? `<details class="am-mere"><summary class="btn-secondary">Mere</summary><div class="am-mere__liste">
                    ${flere.length ? `<button type="button" data-ns="kopier">Kopiér flere hold (${flere.length})<small>Fra denne sæson, uden spillere</small></button>` : ''}
                    ${kl.length ? '<button type="button" data-ns="slet">Slet kladden …<small>Fjerner alle hold i kladden</small></button>' : ''}
                </div></details>` : ''}
            </div>`}
        </div>
        ${hal.length || traener.length ? `<div class="up-advarsel" role="status">
            ${hal.length ? `<strong>${hal.length === 1 ? 'To hold ligger i samme hal på samme tid' : 'Hold i samme hal på samme tid'}</strong><ul>${hal.map(s => `<li>${escapeHtml(U.halSammenfaldTekst(s))}</li>`).join('')}</ul>
            <p class="am-lille">Deler de hallen? Skriv banerne på begge hold, så forsvinder advarslen.</p>` : ''}
            ${traener.length ? `<strong>En træner står to steder</strong><ul>${traener.map(s => `<li>${escapeHtml(U.traenerSammenfaldTekst(s))}</li>`).join('')}</ul>` : ''}
        </div>` : '<p class="ns-ok">Ingen hold ligger oven i hinanden, og ingen træner står to steder.</p>'}
        <div class="am-kort ns-tavle">
            ${tavle(hold, ramt)}
            <p class="am-lille ns-hjaelp">Tryk på et hold for at rette tid, hal og baner.${kl.length ? ` På en computer kan et hold i kladden også trækkes til en anden dag${(valg.data().haller || []).length > 1 ? ' eller hal' : ''}.` : ''}</p>
            ${uden.length ? `<p class="am-lille">Uden træningstid: ${uden.map(h => `<button type="button" class="am-chip" data-hold="${h.id}">${escapeHtml(h.navn)}</button>`).join(' ')}</p>` : ''}
        </div>
        <div class="th-liste">${kl.map(kort).join('')}</div>`;
    }

    async function opret(form) {
        if (igang) return;
        igang = true;
        try {
            const body = { hold: [...form.querySelectorAll('input[name="hold"]:checked')].map(i => Number(i.value)) };
            if (!body.hold.length) { showMessage('Vælg mindst ét hold', 'Sæt flueben ved de hold, der skal kopieres.'); return; }
            const d = datoer();
            body.start = form.elements.start ? form.elements.start.value : d.start;
            body.slut = form.elements.slut ? form.elements.slut.value : d.slut;
            const svar = await api.opretNaesteSaeson(body);
            kopierer = false;
            window.AdminUI.kvittering(svar.oprettet === 1 ? '1 hold er kopieret' : `${svar.oprettet} hold er kopieret`);
            await valg.hent();
        } catch (e) {
            fejl('Kladden blev ikke oprettet', e);
        } finally {
            igang = false;
        }
    }

    async function vis() {
        const hold = kladder();
        const udenTid = hold.filter(h => !h.tider.length).length;
        const problemer = U.halSammenfald(hold).length + U.traenerSammenfald(hold, navne()).length;
        const bem = [problemer && `${problemer === 1 ? 'Der er stadig én advarsel' : `Der er stadig ${problemer} advarsler`} på tavlen.`, udenTid && `${udenTid} hold har ingen træningstid.`].filter(Boolean).join(' ');
        if (!await confirmDialog('Vis næste sæson for medlemmerne?',
            `De ${hold.length} hold bliver til almindelige hold, som medlemmer og trænere kan se i ugeplanen. Tilmeldingen er lukket, til I selv ændrer den på hvert hold. ${bem} Det kan ikke gøres om til en kladde igen.`.replace(/\s+/g, ' '),
            { okText: 'Vis sæsonen' })) return;
        if (igang) return;
        igang = true;
        try {
            await api.visNaesteSaeson();
            window.AdminUI.kvittering('Næste sæson kan nu ses af medlemmerne');
            trin = 1;
            await valg.hent({ visning: 'hold' });
        } catch (e) {
            fejl('Sæsonen blev ikke vist', e);
        } finally {
            igang = false;
        }
    }

    async function slet() {
        const n = kladder().length;
        if (!await confirmDialog('Slet kladden til næste sæson?', `De ${n} hold i kladden fjernes og kan ikke hentes tilbage. Denne sæsons hold bliver ikke rørt.`, { okText: 'Slet kladden', danger: true })) return;
        if (igang) return;
        igang = true;
        try {
            await api.sletNaesteSaeson();
            window.AdminUI.kvittering('Kladden er slettet');
            await valg.hent();
        } catch (e) {
            fejl('Kladden blev ikke slettet', e);
        } finally {
            igang = false;
        }
    }

    async function flyt(fra, dag, hal) {
        const h = kladder().find(x => x.id === fra.id);
        const t = h && h.tider.find(x => x.ugedag === fra.ugedag && x.fra === fra.fra);
        if (!t || (t.ugedag === dag && (t.hal || '') === hal) || igang) return;
        igang = true;
        try {
            await api.flytTraeningstid(h.id, { ugedag: t.ugedag, fra: t.fra, ny_ugedag: dag, ny_hal: hal });
            await valg.hent();
        } catch (e) {
            fejl('Holdet blev ikke flyttet', e);
            // En anden kan have rettet holdet imens: hent tavlen igen, så den viser det, der er gemt
            await valg.hent().catch(() => {});
        } finally {
            igang = false;
        }
    }

    function start(v) {
        valg = v;
        const ydre = document.getElementById('naesteSaeson');
        if (!ydre) return;
        // To dele i samme felt: tavlen og fordelingen af spillere
        ydre.innerHTML = '<div id="nsTrin"></div><div id="nsTavle"></div><div id="nsFordeling" hidden></div>';
        trinRod = ydre.querySelector('#nsTrin'); rod = ydre.querySelector('#nsTavle'); fdRod = ydre.querySelector('#nsFordeling');
        const gaaTil = async (n) => {
            if (n === trin || !await window.AdminUI.maaSkifte()) return;
            trin = n;
            klarKilde = null;
            tegn();
            if (n === 2) window.Fordeling.aabn();
            window.scrollTo(0, 0);
        };
        trinRod.addEventListener('click', (e) => { const k = e.target.closest('[data-trin]'); if (k) gaaTil(Number(k.dataset.trin)); });
        window.Fordeling.start(fdRod, { tilbage: () => { trin = 1; klarKilde = null; tegn(); window.scrollTo(0, 0); }, efter: async () => { await valg.hent(); if (window.TilbudAdmin) await window.TilbudAdmin.hent(); } });
        rod.addEventListener('submit', (e) => { if (e.target.id === 'nsForm') { e.preventDefault(); opret(e.target); } });
        rod.addEventListener('click', async (e) => {
            const k = e.target.closest('[data-ns]');
            if (k) {
                const g = k.dataset.ns;
                // Væk fra en formular med rettelser, der ikke er gemt: spørg først
                if (g === 'fortryd' && !await window.AdminUI.maaSkifte()) return;
                if (g === 'nyt') valg.nytHold(rod.querySelector('#nsForm'));
                else if (g === 'kopier') { kopierer = true; tegn(); }
                else if (g === 'fortryd') { kopierer = false; tegn(); }
                else if (g === 'vis') vis();
                else if (g === 'fordel') gaaTil(2);
                else if (g === 'slet') slet();
                else if (g === 'ret') valg.aabnHold(Number(k.closest('[data-hold]').dataset.hold));
                return;
            }
            const b = e.target.closest('[data-hold]');
            if (b && b.tagName === 'BUTTON') valg.aabnHold(Number(b.dataset.hold));
        });
        // Træk et hold til en anden dag eller hal (computer; på telefon rettes holdet ved tryk)
        let trukket = null;
        rod.addEventListener('dragstart', (e) => {
            const b = e.target.closest && e.target.closest('.up-blok[draggable]');
            if (!b) return;
            trukket = { id: Number(b.dataset.hold), ugedag: Number(b.dataset.ugedag), fra: b.dataset.fra };
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', b.dataset.hold);
        });
        rod.addEventListener('dragover', (e) => {
            const d = trukket && e.target.closest('.ns-dag');
            if (!d) return;
            e.preventDefault();
            for (const x of rod.querySelectorAll('.ns-dag--over')) if (x !== d) x.classList.remove('ns-dag--over');
            d.classList.add('ns-dag--over');
        });
        rod.addEventListener('dragend', () => { trukket = null; for (const x of rod.querySelectorAll('.ns-dag--over')) x.classList.remove('ns-dag--over'); });
        rod.addEventListener('drop', (e) => {
            const d = trukket && e.target.closest('.ns-dag');
            if (!d) return;
            e.preventDefault();
            const fra = trukket;
            trukket = null;
            flyt(fra, Number(d.dataset.dag), d.dataset.hal || '');
        });
    }

    window.NaesteSaeson = { start, tegn, datoer, skjultKladde };
})();
