// Fordeling af spillere til næste sæson (traeningshold.html, Næste sæson → Fordel
// spillerne): alle med en plads på denne sæsons hold, et forslag til hold ud fra
// alderen i den nye sæson, tallene pr. hold, og udsendelse af tilbud med én mail
// pr. familie. Ud for hver spiller står antal træninger om ugen i næste sæson, og en
// spiller kan få et hold mere (Jesper 2027-01-02: helst mere end én træning).
// Serveren: backend/routes/fordeling.js. Startes af js/naeste-saeson.js.
(function () {
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
    const saeson = (iso) => { const [aar, md] = iso.split('-').map(Number); const s = md >= 7 ? aar : aar - 1; return `${s}/${String(s + 1).slice(2)}`; };
    const STATUS = {
        aabent: ['afventer', 'Tilbud sendt'], ja: ['vundet', 'Ja tak'], plads: ['vundet', 'Har pladsen'], andet: ['fare', 'Vil gerne et andet hold'],
        stop: ['fare', 'Stopper i klubben'], nej: ['neutral', 'Nej tak'], udloebet: ['neutral', 'Fristen er gået'], trukket: ['neutral', 'Trukket tilbage']
    };
    const laast = (s) => ['plads', 'aabent', 'ja'].includes(s.status);

    let rod = null, valg = null;
    let d = null;            // svaret fra serveren
    let filter = 'alle';     // 'alle', 'haand', 'ikke' eller et hold-id i næste sæson
    let sender = false;      // formularen "Send tilbud" er slået ud
    let aabner = false;      // formularen "Åbn for alle" er slået ud
    const dansk = (iso) => { const [aar, m, dag] = iso.split('-').map(Number); return `${dag}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]} ${aar}`; };
    const dagFoer = (iso) => { const x = new Date(iso + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
    const FORM = { aaben: 'Åben for tilmelding', aftale: 'Efter aftale (Spørg om plads)', lukket: 'Fortsat lukket' };
    let igang = false;

    const haand = (s) => !s.placeret && !s.forslag;
    const holdNavn = (id) => (d.hold.find(h => h.id === id) || {}).navn || '';

    async function hent() {
        d = await api.getFordeling();
    }

    function sendForm() {
        const kan = d.hold.filter(h => h.mangler > 0);
        return `
        <form id="fdSend" class="fd-send" autocomplete="off" data-vogt>
            <h3 class="skuffe__afsnit">Send tilbud</h3>
            ${d.mail ? '' : '<p class="tekst-fare">Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.</p>'}
            <div class="am-felter"><label class="am-felt">Svar senest<input type="date" name="frist" value="${escapeHtml(d.aabner && d.fristForslag >= d.aabner ? dagFoer(d.aabner) : d.fristForslag)}" min="${escapeHtml(d.idag)}"${d.aabner ? ` max="${escapeHtml(dagFoer(d.aabner))}"` : ''} required>${d.aabner ? `<small>Holdene åbner for alle ${dansk(d.aabner)}, så fristen skal ligge før.</small>` : ''}</label></div>
            <div class="ns-vaelg">${kan.map(h => `
                <label class="ns-vaelg__hold"><input type="checkbox" name="hold" value="${h.id}"${h.kladde ? ' disabled' : ' checked'}> <span><strong>${escapeHtml(h.navn)}</strong><small>${h.mangler} ${h.mangler === 1 ? 'tilbud' : 'tilbud'}${h.kladde ? ' · holdet er stadig en kladde' : ''}</small></span></label>`).join('')}</div>
            ${kan.some(h => h.kladde) ? '<p class="am-lille">Hold i kladden kan ikke få tilbud endnu. Tryk "Vis sæsonen for medlemmerne" på tavlen først, så familierne kan se det hold, de siger ja til.</p>' : ''}
            <p class="am-lille">Hver familie får én mail med alle sine spillere: hold, tider, pris og svarfrist. Pladserne er holdt til fristen, og kontingentet opstår først, når familien siger ja.</p>
            <div class="am-knaprad">
                <button type="submit" class="btn-primary"${d.mail && kan.some(h => !h.kladde) ? '' : ' disabled'}>Send tilbud</button>
                <button type="button" class="btn-secondary" data-fd="fortryd">Fortryd</button>
            </div>
        </form>`;
    }

    // Dagen, hvor holdene åbner for alle: pladser uden et ja bliver ledige
    function aabnForm() {
        const lukkede = d.hold.filter(h => !h.aabnet);
        return `
        <form id="fdAabn" class="fd-send" autocomplete="off" data-vogt>
            <h3 class="skuffe__afsnit">Åbn holdene for alle</h3>
            <p class="am-lille">Indtil den dag er pladserne holdt til dem, der har fået et tilbud. Om morgenen den dag bliver pladser uden et ja ledige, og holdene får den tilmelding, I vælger her. Først til mølle, også for dem, der stod på venteliste.</p>
            <div class="am-felter"><label class="am-felt">Holdene åbner<input type="date" name="dato" value="${escapeHtml(d.aabner || '')}" min="${escapeHtml(d.idag)}"><small>Tom dato = holdene åbner ikke af sig selv.</small></label></div>
            <div class="fd-aabn">${lukkede.map(h => `
                <label class="am-felt">${escapeHtml(h.navn)}<select name="form" data-hold="${h.id}">${Object.entries(FORM).map(([v, t]) => `<option value="${v}"${h.aabner_form === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`).join('')}</div>
            <div class="am-knaprad">
                <button type="submit" class="btn-primary">Gem</button>
                <button type="button" class="btn-secondary" data-fd="fortryd">Fortryd</button>
            </div>
        </form>`;
    }

    function holdTabel() {
        return `
        <div class="am-kort am-kort--tabel fd-rul"><table class="am-tabel fd-hold">
            <thead><tr><th>Hold i næste sæson</th><th>Pladser</th><th>Bliver</th><th>Nye</th><th>I alt</th><th>Tilbud ude</th><th>Ja</th><th>Andet svar</th></tr></thead>
            <tbody>${d.hold.map(h => `
                <tr>
                    <td><strong>${escapeHtml(h.navn)}</strong>${h.alder ? ` <span class="maerke maerke--kategori">${escapeHtml(h.alder)}</span>` : ''}${h.kladde ? ' <span class="maerke maerke--afventer">Kladde</span>' : ''}</td>
                    <td>${h.pladser == null ? 'Ingen grænse' : h.pladser}</td><td>${h.bliver}</td><td>${h.nye}</td>
                    <td><strong>${h.planlagt}</strong>${h.over ? ` <span class="maerke maerke--fare">${h.planlagt - h.pladser} for mange</span>` : ''}</td>
                    <td>${h.tilbudUde}</td><td>${h.ja}</td><td>${h.andet}</td>
                </tr>`).join('')}</tbody>
        </table></div>`;
    }

    // Træninger om ugen i næste sæson: vises på spillerens første linje
    const traenTekst = (n) => (n === 0 ? 'Ingen træning' : n === 1 ? '1 træning om ugen' : `${n} træninger om ugen`);
    const foerste = (s) => d.spillere.find(x => x.medlem_id === s.medlem_id) === s;
    const samtidigHtml = (s) => (s.samtidig ? `<div class="am-lille fd-hint"><span class="maerke maerke--fare">Samtidig</span> Ligger oven i ${escapeHtml(s.samtidig)}</div>` : '');
    function ekstraRaekke(s) {
        const st = STATUS[s.status];
        return `
        <tr class="fd-ekstra" data-medlem="${s.medlem_id}" data-hold="${s.hold_id}">
            <td><strong>${escapeHtml(s.navn)}</strong><div class="am-lille">Et hold mere</div></td>
            <td><strong>${escapeHtml(holdNavn(s.hold_id))}</strong>${laast(s) ? '' : ' <button type="button" class="fd-brug" data-fd="fjernekstra">Fjern</button>'}
                ${samtidigHtml(s)}
                ${s.af ? `<div class="am-lille fd-hint fd-af">Tilføjet af ${escapeHtml(s.af)} ${window.AdminUI.naar(s.aendret, { kort: true })}</div>` : ''}</td>
            <td>${st ? `<span class="maerke maerke--${st[0]}">${st[1]}</span>` : ''}</td>
        </tr>`;
    }

    function spillerRaekke(s) {
        if (s.ekstra) return ekstraRaekke(s);
        const st = STATUS[s.status];
        const mine = new Set(d.spillere.filter(x => x.medlem_id === s.medlem_id).map(x => x.hold_id));
        const flere = foerste(s) ? d.hold.filter(h => !mine.has(h.id)) : [];
        const valgt = s.placeret ? (s.hold_id == null ? '0' : String(s.hold_id)) : '';
        const hint = s.placeret ? '' : (s.forslag ? `Forslag: ${escapeHtml(holdNavn(s.forslag))} (${escapeHtml(s.grundTekst.toLowerCase())})` : `<span class="maerke maerke--fare">Placeres i hånden</span> ${escapeHtml(s.grundTekst)}`);
        return `
        <tr data-medlem="${s.medlem_id}" data-fra="${s.fra_hold_id}">
            <td><strong>${escapeHtml(s.navn)}</strong>${s.gruppe && s.gruppe !== 'Senior' ? ` <span class="maerke maerke--kategori">${escapeHtml(s.gruppe)}</span>` : ''}
                <div class="am-lille">Nu: ${escapeHtml(s.fra_hold)}</div>
                ${foerste(s) ? `<div class="fd-traen"><span class="maerke maerke--${s.traeninger > 1 ? 'neutral' : s.traeninger === 1 ? 'afventer' : 'fare'}">${traenTekst(s.traeninger)}</span></div>` : ''}</td>
            <td>${laast(s) ? `<strong>${escapeHtml(holdNavn(s.hold_id))}</strong>` : `
                <select class="fd-valg" aria-label="Hold i næste sæson til ${escapeHtml(s.navn)}">
                    <option value=""${valgt === '' ? ' selected' : ''}>Ikke placeret</option>
                    ${d.hold.map(h => `<option value="${h.id}"${valgt === String(h.id) ? ' selected' : ''}>${escapeHtml(h.navn)}${h.alder ? ` (${escapeHtml(h.alder)})` : ''}</option>`).join('')}
                    <option value="0"${valgt === '0' ? ' selected' : ''}>Intet tilbud</option>
                </select>`}
                ${hint ? `<div class="am-lille fd-hint">${hint}${s.forslag ? ' <button type="button" class="fd-brug" data-fd="brug">Brug</button>' : ''}</div>` : ''}
                ${samtidigHtml(s)}
                ${flere.length && s.hold_id ? `<select class="fd-mere" aria-label="Giv ${escapeHtml(s.navn)} et hold mere"><option value="">Giv et hold mere …</option>${flere.map(h => `<option value="${h.id}">${escapeHtml(h.navn)}${h.alder ? ` (${escapeHtml(h.alder)})` : ''}</option>`).join('')}</select>` : ''}
                ${s.placeret && s.af ? `<div class="am-lille fd-hint fd-af">Placeret af ${escapeHtml(s.af)} ${window.AdminUI.naar(s.aendret, { kort: true })}</div>` : ''}</td>
            <td>${st ? `<span class="maerke maerke--${st[0]}">${st[1]}</span>` : ''}
                ${s.udmeldes ? `<div class="am-lille fd-hint">Meldes ud efter ${dansk(s.udmeldes)} <button type="button" class="fd-brug" data-fd="behold">Fortryd</button></div>` : ''}</td>
        </tr>`;
    }

    // Det skrevne i "Send tilbud" og "Sæt dato for åbning" bliver stående, når listen tegnes igen
    const tegn = () => window.AdminUI.tegnMed(tegnNu);
    function tegnNu() {
        if (!rod || !d) return;
        const forslag = d.spillere.filter(s => !s.placeret && s.forslag).length;
        const iHaand = d.spillere.filter(haand).length, ikke = d.spillere.filter(s => !s.placeret).length;
        const mangler = d.hold.reduce((n, h) => n + h.mangler, 0);
        const uaf = new Set(d.spillere.filter(s => s.uafklaret).map(s => s.medlem_id)).size;
        const lukkede = d.hold.filter(h => !h.aabnet).length;
        // De uafklarede, der ikke allerede meldes ud, og som ikke har en plads eller et tilbud på et andet hold
        const udKan = new Set(d.spillere.filter(s => s.uafklaret && !s.udmeldes && !d.spillere.some(x => x.medlem_id === s.medlem_id && ['plads', 'ja', 'aabent'].includes(x.status))).map(s => s.medlem_id)).size;
        const chips = [['alle', 'Alle', d.spillere.length], ['ikke', 'Ikke placeret', ikke], ['haand', 'Placeres i hånden', iHaand], ['uaf', 'Uafklaret', d.spillere.filter(s => s.uafklaret).length],
            ['en', 'Højst én træning', new Set(d.spillere.filter(s => s.traeninger <= 1).map(s => s.medlem_id)).size],
            ...d.hold.map(h => [String(h.id), h.navn, d.spillere.filter(s => s.hold_id === h.id).length])];
        if (!chips.some(c => c[0] === filter && (c[2] || c[0] === 'alle'))) filter = 'alle';
        const viste = d.spillere.filter(s => (filter === 'alle' ? true : filter === 'ikke' ? !s.placeret : filter === 'haand' ? haand(s) : filter === 'uaf' ? s.uafklaret : filter === 'en' ? s.traeninger <= 1 : s.hold_id === Number(filter)));
        rod.innerHTML = `
        <div class="am-kort">
            <h2 class="ns-titel">Fordel spillerne ${d.start ? `<span class="maerke maerke--neutral">Næste sæson ${escapeHtml(d.saeson || saeson(d.start))}</span>` : ''}</h2>
            <div class="am-lille fd-intro">${d.spillere.length ? `${d.spillere.length} ${d.spillere.length === 1 ? 'plads' : 'pladser'} på denne sæsons hold. Vælg et hold til hver spiller, eller brug forslagene.` : 'Ingen har en plads på denne sæsons hold, så der er ingen at fordele.'}
                <details class="am-laes"><summary>Læs mere</summary>
                    <p>Forslaget følger alderen i den nye sæson, så ingen foreslås til et hold, de er blevet for gamle til. I bestemmer selv: vælg et andet hold i listen.</p>
                    ${d.hold.length ? `<p class="fd-status">${d.aabner ? `Holdene åbner for alle <strong>${dansk(d.aabner)}</strong>. Pladser uden et ja bliver ledige den dag.` : (!lukkede ? 'Holdene er åbnet for alle.' : lukkede === d.hold.length ? 'Der er ikke sat en dato for, hvornår holdene åbner for alle.' : `${d.hold.length - lukkede} hold er åbnet for alle, og ${lukkede} er stadig lukket.`)}</p>` : ''}
                    ${d.betales ? `<p class="fd-status">${d.betales.dato ? `Kontingent for ${escapeHtml(d.betales.saeson)} betales senest <strong>${dansk(d.betales.dato)}</strong>.` : `Der er ikke sat en betalingsdato for ${escapeHtml(d.betales.saeson)}: kontingentet skal betales, så snart familien har sagt ja.`} ${window.AdminMenu.maaSe('betaling') ? 'Datoen sættes under <a href="betaling.html">Betaling</a>, Mere.' : 'Kassereren sætter datoen under Betaling.'}</p>` : ''}
                </details></div>
            ${d.aabner || (d.betales && d.betales.dato) ? `<p class="am-lille fd-status fd-datoer">${[d.aabner ? `Holdene åbner for alle <strong>${dansk(d.aabner)}</strong>.` : '', d.betales && d.betales.dato ? `Kontingent betales senest <strong>${dansk(d.betales.dato)}</strong>.` : ''].filter(Boolean).join(' ')}</p>` : ''}
            ${uaf ? `<p class="am-lille fd-status"><strong>${uaf} ${uaf === 1 ? 'spiller er' : 'spillere er'} uafklaret</strong>: tilbuddet gælder ikke længere, og de har ingen plads i næste sæson.</p>` : ''}
${d.sidst ? `<p class="am-lille fd-status fd-sidst">Sidst ændret af <strong>${escapeHtml(d.sidst.af)}</strong> ${window.AdminUI.naar(d.sidst.tid)}.</p>` : ''}
            ${aabner ? aabnForm() : sender ? sendForm() : `<div class="am-knaprad">
                ${forslag ? `<button type="button" class="btn-primary" data-fd="forslag">Brug forslagene (${forslag})</button>` : ''}
                ${mangler ? `<button type="button" class="${forslag ? 'btn-secondary' : 'btn-primary'}" data-fd="send">Send tilbud (${mangler}) …</button>` : ''}
                ${udKan || lukkede ? `<details class="am-mere"><summary class="btn-secondary">Mere</summary><div class="am-mere__liste">
                    ${lukkede ? `<button type="button" data-fd="aabn">${d.aabner ? 'Ret dato for åbning' : 'Sæt dato for åbning'} …<small>Dagen, hvor pladser uden et ja bliver ledige</small></button>` : ''}
                    ${udKan ? `<button type="button" data-fd="udmeld">Meld de uafklarede ud ved sæsonens slut (${udKan}) …<small>Dem uden plads eller tilbud i næste sæson</small></button>` : ''}
                </div></details>` : ''}
            </div>`}
        </div>
        ${d.hold.length ? holdTabel() : ''}
        ${d.spillere.length ? `<div class="am-filtre">${chips.filter(c => c[2] || c[0] === 'alle').map(([id, t, n]) => `<button type="button" class="am-chip" data-fd-filter="${escapeHtml(id)}" aria-pressed="${id === filter}">${escapeHtml(t)} <span>${n}</span></button>`).join('')}</div>
        <div class="am-kort am-kort--tabel"><table class="am-tabel fd-spillere">
            <thead><tr><th>Spiller</th><th>Hold i næste sæson</th><th>Svar</th></tr></thead>
            <tbody>${viste.map(spillerRaekke).join('')}</tbody>
        </table></div>` : ''}`;
    }

    // Gem og tegn igen uden at miste, hvor klubben er på listen
    // Placeringer gemmes efter tur: vælges den næste, mens den første gemmes, venter den, i stedet for at gå tabt
    let koe = Promise.resolve();
    function gem(body, kvittering) {
        koe = koe.then(() => gemNu(body, kvittering));
        return koe;
    }
    async function gemNu(body, kvittering) {
        igang = true;
        const y = window.scrollY;
        try {
            await api.gemFordeling(body);
            await hent();
            tegn();
            window.scrollTo(0, y);
            if (kvittering) window.AdminUI.kvittering(kvittering);
        } catch (e) {
            fejl('Fordelingen blev ikke gemt', e);
            await hent().catch(() => {});
            tegn();
        } finally {
            igang = false;
        }
    }

    // Et hold mere til en spiller, eller væk igen: efter tur som placeringerne
    function gemEkstra(body, kvittering) {
        koe = koe.then(async () => {
            igang = true;
            const y = window.scrollY;
            try {
                await api.gemEkstraHold(body);
                await hent();
                tegn();
                window.scrollTo(0, y);
                window.AdminUI.kvittering(kvittering);
            } catch (e) {
                fejl('Holdet blev ikke gemt', e);
                await hent().catch(() => {});
                tegn();
            } finally {
                igang = false;
            }
        });
        return koe;
    }

    async function send(form) {
        const hold = [...form.querySelectorAll('input[name="hold"]:checked')].map(i => Number(i.value));
        if (!hold.length) return showMessage('Vælg mindst ét hold', 'Sæt flueben ved de hold, der skal have tilbud.');
        const antal = d.hold.filter(h => hold.includes(h.id)).reduce((n, h) => n + h.mangler, 0);
        const frist = form.elements.frist.value;
        if (!await confirmDialog('Send tilbud nu?', `${antal} ${antal === 1 ? 'spiller' : 'spillere'} får tilbudt en plads, og familierne får en mail med svarfrist ${frist.split('-').reverse().map(Number).join('.')}. Mailene kan ikke trækkes tilbage, men et tilbud kan.`, { okText: 'Send tilbud' })) return;
        if (igang) return;
        igang = true;
        try {
            const svar = await api.sendFordeling(hold, frist);
            sender = false;
            await hent();
            tegn();
            if (valg.efter) await valg.efter();
            showMessage('Tilbuddene er sendt', `${svar.oprettet} tilbud er sendt i ${svar.mails} ${svar.mails === 1 ? 'mail' : 'mails'}.${svar.udenMail.length
                ? ` ${svar.udenMail.length === 1 ? 'Én spiller' : `${svar.udenMail.length} spillere`} kan ikke nås på mail: ${svar.udenMail.join(', ')}. Ring til familien, og skriv svaret ind under tilbuddene øverst på siden.` : ''} Svarene kan følges her og øverst på siden.`);
        } catch (e) {
            fejl('Tilbuddene blev ikke sendt', e);
            // Nogle kan være sendt alligevel: vis det, der gælder nu
            await hent().catch(() => {});
            tegn();
        } finally {
            igang = false;
        }
    }

    // Udmeldelse ved sæsonens slut: klubbens tryk for de uafklarede, eller fortryd for én
    async function udmeld(body, kvittering) {
        if (igang) return;
        igang = true;
        const y = window.scrollY;
        try {
            const svar = await api.udmeldFordeling(body);
            await hent();
            tegn();
            window.scrollTo(0, y);
            window.AdminUI.kvittering(typeof kvittering === 'function' ? kvittering(svar) : kvittering);
        } catch (e) {
            fejl('Det blev ikke gemt', e);
        } finally {
            igang = false;
        }
    }
    async function udmeldUafklarede() {
        if (!await confirmDialog('Meld de uafklarede ud ved sæsonens slut?', 'De bliver på deres hold sæsonen ud og meldes ud dagen efter holdets sidste dag. Får en af dem en plads i næste sæson inden da, bliver vedkommende i klubben. I kan fortryde for hver enkelt på listen.', { okText: 'Meld ud ved sæsonens slut' })) return;
        udmeld({ uafklarede: true }, (svar) => `${svar.planlagt} ${svar.planlagt === 1 ? 'spiller meldes' : 'spillere meldes'} ud ved sæsonens slut`);
    }

    async function gemAabning(form) {
        if (igang) return;
        igang = true;
        try {
            const dato = form.elements.dato.value;
            await api.gemAabning(dato || null, [...form.querySelectorAll('select[name="form"]')].map(s => ({ id: Number(s.dataset.hold), form: s.value })));
            aabner = false;
            await hent();
            tegn();
            // Tavlen viser også, hvem der sidst har ændret holdene
            if (valg.efter) await valg.efter();
            window.AdminUI.kvittering(dato ? `Holdene åbner ${dansk(dato)}` : 'Holdene åbner ikke af sig selv');
        } catch (e) {
            fejl('Datoen blev ikke gemt', e);
        } finally {
            igang = false;
        }
    }

    function start(r, v) {
        rod = r; valg = v;
        rod.addEventListener('click', async (e) => {
            const f = e.target.closest('[data-fd-filter]');
            if (f) { filter = f.dataset.fdFilter; tegn(); return; }
            const k = e.target.closest('[data-fd]');
            if (!k) return;
            const g = k.dataset.fd;
            // Væk fra en formular med rettelser, der ikke er gemt: spørg først
            if (['tilbage', 'fortryd'].includes(g) && !await window.AdminUI.maaSkifte()) return;
            if (g === 'tilbage') valg.tilbage();
            else if (g === 'forslag') gem({ forslag: true }, 'Forslagene er brugt');
            else if (g === 'send') { sender = true; tegn(); }
            else if (g === 'aabn') { aabner = true; tegn(); }
            else if (g === 'udmeld') udmeldUafklarede();
            else if (g === 'behold') {
                const tr = k.closest('tr');
                udmeld({ medlem_id: Number(tr.dataset.medlem), fortryd: true }, 'Udmeldelsen er fortrudt');
            }
            else if (g === 'fortryd') { sender = false; aabner = false; tegn(); }
            else if (g === 'fjernekstra') {
                const tr = k.closest('tr');
                gemEkstra({ medlem_id: Number(tr.dataset.medlem), hold_id: Number(tr.dataset.hold), fjern: true }, 'Holdet er fjernet');
            }
            else if (g === 'brug') {
                const tr = k.closest('tr');
                const s = d.spillere.find(x => x.medlem_id === Number(tr.dataset.medlem) && x.fra_hold_id === Number(tr.dataset.fra));
                if (s) gem({ placeringer: [{ medlem_id: s.medlem_id, fra_hold_id: s.fra_hold_id, hold_id: s.forslag }] });
            }
        });
        rod.addEventListener('change', (e) => {
            const mere = e.target.closest('.fd-mere');
            if (mere && mere.value) { gemEkstra({ medlem_id: Number(mere.closest('tr').dataset.medlem), hold_id: Number(mere.value) }, 'Holdet er tilføjet'); return; }
            const v = e.target.closest('.fd-valg');
            if (!v) return;
            const tr = v.closest('tr');
            const p = { medlem_id: Number(tr.dataset.medlem), fra_hold_id: Number(tr.dataset.fra) };
            gem({ placeringer: [v.value === '' ? { ...p, fjern: true } : { ...p, hold_id: v.value === '0' ? null : Number(v.value) }] });
        });
        rod.addEventListener('submit', (e) => {
            if (e.target.id === 'fdSend') { e.preventDefault(); send(e.target); }
            if (e.target.id === 'fdAabn') { e.preventDefault(); gemAabning(e.target); }
        });
    }

    // Åbn fordelingen: hent og tegn
    async function aabn() {
        sender = false; aabner = false;
        rod.innerHTML = '<p class="am-lille">Henter …</p>';
        try { await hent(); tegn(); } catch (e) { rod.innerHTML = `<p class="tekst-fare">Fordelingen kunne ikke hentes: ${escapeHtml(e.message)}</p>`; }
    }

    window.Fordeling = { start, aabn, tegn, hentIgen: async () => { if (rod && !rod.hidden && d) { await hent().catch(() => {}); tegn(); } } };
})();
