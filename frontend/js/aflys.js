// Aflys én træning: skuffen, som både træneren (fremmoede.html) og klubben
// (traeningshold.html) bruger. Vælg dagen, skriv evt. en besked, og holdet får
// mail med det samme. Serveren: backend/routes/aflysning.js.
//
//   Aflys.aabn(holdId, { dato, efter })   dato: forvalgt dag. efter(): kaldes, når noget er ændret
(function () {
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const DAGE = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
    const MDR = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
    const kort = (iso) => { const d = new Date(iso + 'T12:00:00'); return `${DAGE[d.getDay()]} ${d.getDate()}. ${MDR[d.getMonth()]}`; };
    const antalMails = (n) => `${n} ${n === 1 ? 'mailadresse' : 'mailadresser'}`;

    let data = null, valgt = null, efter = null, venter = false, skuffe = null;

    function hentSkuffe() {
        if (skuffe) return skuffe;
        skuffe = document.createElement('aside');
        skuffe.className = 'skuffe';
        skuffe.id = 'aflysSkuffe';
        skuffe.setAttribute('role', 'dialog');
        skuffe.setAttribute('aria-labelledby', 'aflysTitel');
        skuffe.setAttribute('aria-hidden', 'true');
        skuffe.innerHTML = `
            <div class="skuffe__top">
                <h2 id="aflysTitel">Aflys en træning</h2>
                <button type="button" class="btn-secondary btn-sm" data-luk aria-label="Luk">&times;</button>
            </div>
            <div id="aflysIndhold"></div>`;
        document.querySelector('.am').append(skuffe);
        skuffe.addEventListener('click', (e) => {
            const dag = e.target.closest('[data-dag]');
            if (dag) { valgt = dag.dataset.dag; return tegn(); }
            if (e.target.closest('[data-aflys]')) aflys();
            if (e.target.closest('[data-alligevel]')) alligevel();
        });
        return skuffe;
    }

    async function aabn(holdId, { dato = null, efter: naar = null } = {}) {
        if (!await window.AdminUI.skift()) return;
        const s = hentSkuffe();
        data = null; efter = naar; valgt = dato;
        s.querySelector('#aflysIndhold').innerHTML = '<p class="am-lille">Henter …</p>';
        window.AdminUI.aabnSkuffe(s);
        try {
            data = await api.getAflysning(holdId);
            if (!data.dage.some(d => d.dato === valgt)) valgt = (data.dage.find(d => !d.aflyst) || data.dage[0] || {}).dato || null;
            tegn();
        } catch (e) {
            s.querySelector('#aflysIndhold').innerHTML = `<p class="tekst-fare">${escapeHtml(e.message)}</p>`;
        }
    }

    // Hvem får besked, og hvem må man selv ringe til?
    function hvem() {
        if (!data.mail) return '<p class="up-advarsel">Der kan ikke sendes mail endnu. Aflysningen vises på siderne, men holdet får ikke besked, så giv den selv.</p>';
        return `<p class="am-lille">${data.modtagere ? `Mailen går til ${antalMails(data.modtagere)}: spillerne på holdet og de voksne i deres familier.` : 'Ingen på holdet har en mailadresse, så ingen får besked.'}</p>
            ${data.uden.length && data.modtagere ? `<p class="am-lille">Uden mailadresse, så giv selv besked: <strong>${data.uden.map(escapeHtml).join(', ')}</strong></p>` : ''}`;
    }

    function tegn() {
        const d = data.dage.find(x => x.dato === valgt);
        const skrevet = skuffe.querySelector('#aflysBesked');
        const besked = skrevet ? skrevet.value : '';
        skuffe.querySelector('#aflysIndhold').innerHTML = `
            <p class="aflys-hold"><strong>${escapeHtml(data.hold.navn)}</strong></p>
            ${data.dage.length ? `<div class="am-filtre">${data.dage.map(x =>
        `<button type="button" class="am-chip" data-dag="${x.dato}" aria-pressed="${x.dato === valgt}">${x.dato === data.idag ? 'I dag' : kort(x.dato)}${x.aflyst ? ' <span class="maerke maerke--fare">Aflyst</span>' : ''}</button>`).join('')}</div>`
        : '<p class="am-lille">Holdet har ingen kommende træninger. Træningstid og sæson sættes under Træningshold.</p>'}
            ${!d ? '' : d.aflyst ? `
            <p>Træningen ${escapeHtml(d.dag)} ${escapeHtml(d.kl)} er aflyst${d.aflyst.af ? ` af ${escapeHtml(d.aflyst.af)}` : ''}.</p>
            ${d.aflyst.besked ? `<p class="aflys-besked">${escapeHtml(d.aflyst.besked)}</p>` : ''}
            ${d.aflyst.mails === null ? '' : `<p class="am-lille">${d.aflyst.mails ? `Sendt til ${antalMails(d.aflyst.mails)}.` : 'Der blev ikke sendt mail.'}</p>`}
            <div class="am-knaprad"><button type="button" class="btn-secondary" data-alligevel>Træningen bliver til noget alligevel</button></div>` : `
            <label class="am-felt">Besked til holdet (valgfri)<textarea id="aflysBesked" rows="3" maxlength="${data.maksBesked}" placeholder="fx Hallen er lukket på grund af vandskade"></textarea>
                <small>Kommer med i mailen og på Min side. Skriv ikke om sygdom eller andet privat.</small></label>
            ${hvem()}
            <div class="am-knaprad"><button type="button" class="btn-danger" data-aflys>Aflys ${escapeHtml(d.dag)}</button></div>`}`;
        const felt = skuffe.querySelector('#aflysBesked');
        if (felt) felt.value = besked;
    }

    // Hvad skete der med mailen? Kun en dialog, når træneren selv skal gøre noget
    function kvittering(svar, tekst) {
        const mangler = [
            svar.fejlet ? `${antalMails(svar.fejlet)} fik ikke mailen, fordi den ikke kunne sendes.` : '',
            svar.uden && svar.uden.length ? `Giv selv besked til ${svar.uden.join(', ')}, som ikke har en mailadresse.` : ''
        ].filter(Boolean);
        if (svar.mail && mangler.length) showMessage(tekst, `${svar.sendt ? `Mailen er sendt til ${antalMails(svar.sendt)}. ` : ''}${mangler.join(' ')}`);
        else window.AdminUI.kvittering(svar.sendt ? `${tekst}. Sendt til ${antalMails(svar.sendt)}` : tekst);
    }

    async function udfoer(kald, tekst, fejlTitel) {
        if (venter) return;
        venter = true;
        const knapper = [...skuffe.querySelectorAll('[data-aflys], [data-alligevel]')];
        for (const k of knapper) { k.disabled = true; k.textContent = 'Sender …'; }
        try {
            const svar = await kald();
            window.AdminUI.lukSkuffe(skuffe);
            kvittering(svar, tekst);
        } catch (e) {
            showMessage(fejlTitel, e.message);
            // Kom svaret ikke frem, kan det være gået igennem alligevel: vis, hvad der gælder nu
            await aabn(data.hold.id, { dato: valgt, efter });
        } finally {
            venter = false;
            if (efter) efter();
        }
    }

    async function aflys() {
        const d = data.dage.find(x => x.dato === valgt);
        const besked = skuffe.querySelector('#aflysBesked').value;
        if (!d || venter) return;
        if (!await confirmDialog(`Aflys ${d.dag}?`, data.mail && data.modtagere
            ? `${data.hold.navn} ${d.kl}. ${antalMails(data.modtagere)} får straks besked.`
            : `${data.hold.navn} ${d.kl}. Der sendes ingen mail.`, { okText: 'Aflys træningen', cancelText: 'Fortryd', danger: true })) return;
        udfoer(() => api.aflysTraening(data.hold.id, d.dato, besked), 'Træningen er aflyst', 'Træningen blev ikke aflyst');
    }

    async function alligevel() {
        const d = data.dage.find(x => x.dato === valgt);
        if (!d || venter) return;
        if (!await confirmDialog('Bliver træningen til noget?', `${data.hold.navn} ${d.dag} ${d.kl}.${d.aflyst.mails !== 0 ? ' Holdet får straks en mail om, at der er træning alligevel.' : ''}`,
            { okText: 'Ja, der er træning', cancelText: 'Fortryd' })) return;
        udfoer(() => api.fortrydAflysning(data.hold.id, d.dato), 'Der er træning alligevel', 'Det lykkedes ikke');
    }

    window.Aflys = { aabn, kort };
})();
