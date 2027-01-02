// Tilbud om plads og forespørgsler på siden Træningshold (traeningshold.html).
// Overblikket øverst: forespørgsler fra "Spørg om plads", svar klubben skal tage
// sig af, og tilbud, der er ude. I skuffen Spillere: holdets åbne tilbud.
// Serveren: backend/routes/tilbud.js, reglerne: backend/config/tilbud.js.
(function () {
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const el = (id) => document.getElementById(id);
    const dag = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]}`; };
    const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
    const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
    const SVAR = { ja: 'Ja tak', nej: 'Nej tak', andet: 'Vil gerne et andet hold', stop: 'Stopper i klubben' };
    const MAERKE = { ja: 'vundet', andet: 'afventer', stop: 'afventer', nej: 'neutral' };

    let d = { forespoergsler: [], tilbud: [], mail: true, fristForslag: '', idag: '' };
    let med = { hold: () => [], aaben: () => null, efter: async () => {} };
    let valg = null;       // den, der er ved at få et tilbud: { medlem_id | forespoergsel_id, navn }
    let svarPaa = null;    // tilbuddet, klubben skriver et svar ind på
    let travl = false;

    const aabne = () => d.tilbud.filter(t => t.status === 'aabent' && !t.udloebet);
    const holdt = (holdId) => aabne().filter(t => t.hold_id === holdId).length;
    const harTilbud = (holdId, medlemId) => aabne().some(t => t.hold_id === holdId && t.medlem_id === medlemId);

    async function hent() {
        try { d = await api.getTilbud(); } catch { /* siden virker uden overblikket */ }
        tegn();
    }

    async function opdater() {
        await hent();
        await med.efter();
    }

    const tilbudRaekke = (t) => `
        <tr data-tilbud="${t.id}">
            <td><strong>${escapeHtml(t.navn)}</strong> <span class="am-lille">${escapeHtml(t.hold_navn)}</span>
                <div class="am-lille">Svar senest ${dag(t.frist)}${t.udenMail ? ' · <span class="tekst-fare">ingen voksen med mail: ring, og skriv svaret ind</span>' : ''}</div></td>
            <td class="th-knapper"><button type="button" class="btn-secondary btn-sm" data-tb="svar">Skriv svar ind</button>
                <button type="button" class="btn-secondary btn-sm" data-tb="traek">Træk tilbage</button></td>
        </tr>`;

    function tegn() {
        const boks = el('tilbudOverblik');
        if (!boks) return;
        const nye = d.forespoergsler;
        const svar = d.tilbud.filter(t => !t.behandlet && ['andet', 'stop'].includes(t.status));
        const ude = aabne();
        const seneste = d.tilbud.filter(t => ['ja', 'nej'].includes(t.status) || (t.behandlet && ['andet', 'stop'].includes(t.status))).slice(0, 8);
        const udloebne = d.tilbud.filter(t => t.status === 'udloebet' && !t.behandlet);
        if (!nye.length && !svar.length && !ude.length && !seneste.length && !udloebne.length) { boks.innerHTML = ''; return; }
        boks.innerHTML = `
        <section class="am-kort tb-kort" id="forespoergsler">
            <h2 class="tb-titel">Forespørgsler og tilbud om plads</h2>
            ${nye.length ? `<h3 class="skuffe__afsnit">Spørger om plads <span class="maerke maerke--afventer">${nye.length}</span></h3>
            <table class="am-tabel"><tbody>${nye.map(f => `
                <tr data-foresp="${f.id}">
                    <td><strong>${escapeHtml(f.navn)}</strong>${f.aldersgruppe && f.aldersgruppe !== 'Senior' ? ` <span class="maerke maerke--kategori">${f.aldersgruppe}</span>` : ''}
                        <span class="am-lille">spørger om ${escapeHtml(f.hold_navn)}</span>${f.status === 'tilbud' ? ' <span class="maerke maerke--neutral">Har fået tilbud</span>' : ''}
                        <div class="am-lille">${escapeHtml(f.kontakt_navn)} · <a href="mailto:${escapeHtml(f.mail)}">${escapeHtml(f.mail)}</a>${f.telefon ? ` · ${escapeHtml(f.telefon)}` : ''} · ${f.spillet_foer ? 'har spillet før' : 'har ikke spillet før'} · ${dag(f.oprettet)}</div>
                        ${f.besked ? `<div class="tb-besked">${escapeHtml(f.besked)}</div>` : ''}</td>
                    <td class="th-knapper"><button type="button" class="btn-primary btn-sm" data-tb="giv">${f.status === 'tilbud' ? 'Nyt tilbud' : 'Giv tilbud'}</button>
                        <button type="button" class="btn-secondary btn-sm" data-tb="luk">Afslut</button></td>
                </tr>`).join('')}</tbody></table>` : ''}
            ${svar.length ? `<h3 class="skuffe__afsnit">Svar, I skal tage jer af <span class="maerke maerke--afventer">${svar.length}</span></h3>
            <table class="am-tabel"><tbody>${svar.map(t => `
                <tr data-tilbud="${t.id}">
                    <td><strong>${escapeHtml(t.navn)}</strong> <span class="maerke maerke--afventer">${SVAR[t.status]}</span>
                        <div class="am-lille">Fik tilbud om ${escapeHtml(t.hold_navn)}${t.svaret_af ? ` · svaret af ${escapeHtml(t.svaret_af)}` : ''}</div>
                        ${t.besked ? `<div class="tb-besked">${escapeHtml(t.besked)}</div>` : ''}
                        ${t.status === 'stop' ? '<div class="am-lille">Spilleren bliver på sit hold sæsonen ud og meldes ud af sig selv dagen efter holdets sidste dag. Står spilleren ikke på et hold nu, melder I selv ud under Medlemmer.</div>' : ''}</td>
                    <td class="th-knapper">${t.status === 'andet' && (t.medlem_id || t.forespoergsel_id) ? '<button type="button" class="btn-primary btn-sm" data-tb="giv">Giv andet hold</button>' : ''}
                        <button type="button" class="btn-secondary btn-sm" data-tb="behandlet">Klaret</button></td>
                </tr>`).join('')}</tbody></table>` : ''}
            ${ude.length ? `<h3 class="skuffe__afsnit">Tilbud, der venter på svar <span class="maerke maerke--neutral">${ude.length}</span></h3>
            <table class="am-tabel"><tbody>${ude.map(tilbudRaekke).join('')}</tbody></table>` : ''}
            ${udloebne.length ? `<h3 class="skuffe__afsnit">Fristen er gået uden svar</h3>
            <table class="am-tabel"><tbody>${udloebne.map(t => `
                <tr data-tilbud="${t.id}">
                    <td><strong>${escapeHtml(t.navn)}</strong> <span class="am-lille">${escapeHtml(t.hold_navn)} · frist ${dag(t.frist)}</span>
                        <div class="am-lille">Pladsen er ledig igen.</div></td>
                    <td class="th-knapper">${t.medlem_id || t.forespoergsel_id ? '<button type="button" class="btn-secondary btn-sm" data-tb="giv">Nyt tilbud</button>' : ''}
                        <button type="button" class="btn-secondary btn-sm" data-tb="svar">Skriv svar ind</button>
                        <button type="button" class="btn-secondary btn-sm" data-tb="behandlet">Klaret</button></td>
                </tr>`).join('')}</tbody></table>` : ''}
            ${seneste.length ? `<details class="am-fold-ud"><summary>Seneste svar (${seneste.length})</summary>
            <table class="am-tabel"><tbody>${seneste.map(t => `
                <tr><td>${escapeHtml(t.navn)} <span class="am-lille">${escapeHtml(t.hold_navn)}</span></td>
                    <td class="th-knapper"><span class="maerke maerke--${MAERKE[t.status]}">${SVAR[t.status]}</span></td></tr>`).join('')}</tbody></table></details>` : ''}
        </section>`;
    }

    // Holdets åbne tilbud i skuffen Spillere
    function tegnHold(holdId) {
        const boks = el('spillerTilbud');
        if (!boks) return;
        const mine = aabne().filter(t => t.hold_id === holdId);
        boks.innerHTML = mine.length ? `<h3 class="skuffe__afsnit">Har fået tilbud om plads</h3>
            <table class="am-tabel"><tbody>${mine.map(tilbudRaekke).join('')}</tbody></table>
            <p class="am-lille">Pladserne holdes til dem, til de har svaret, eller fristen er gået. De tæller med, når holdet er fuldt.</p>` : '';
    }

    // ── Giv et tilbud ──

    async function giv(hvem, holdId) {
        if (!await AdminUI.skift()) return;
        valg = hvem;
        const form = el('tilbudForm');
        form.reset();
        el('tilbudTitel').textContent = hvem.navn ? `Tilbud til ${hvem.navn}` : 'Giv tilbud om plads';
        el('tilbudHvem').textContent = 'Henter holdene …';
        el('tilbudHold').innerHTML = '';
        form.elements.frist.value = d.fristForslag || '';
        form.elements.frist.min = d.idag || '';
        el('tilbudMail').textContent = d.mail ? 'Familien får en mail med et link, hvor de svarer. Har de login, ser de også tilbuddet på Min side.'
            : 'Mail er ikke sat op, så familien får ingen mail. De kan svare på Min side, eller I kan skrive svaret ind.';
        AdminUI.aabnSkuffe(el('tilbudSkuffe'), { form, vedLuk: () => { valg = null; } });
        try {
            const svar = await api.getTilbudHold(hvem);
            if (valg !== hvem) return;
            el('tilbudHvem').textContent = 'Pladsen holdes til spilleren, til familien har svaret. Kontingentet opstår først, når de siger ja.';
            // Hold, der passer i alder, først. Et hold, spilleren er for gammel til, foreslås aldrig, men kan vælges
            const passer = svar.hold.filter(h => h.passer !== false), andre = svar.hold.filter(h => h.passer === false);
            const raekke = (h) => `
                <label class="tb-holdvalg"><input type="radio" name="hold_id" value="${h.id}" required${h.id === holdId ? ' checked' : ''}>
                    <span><strong>${escapeHtml(h.navn)}</strong>${h.alder ? ` <span class="maerke maerke--kategori">${escapeHtml(h.alder)}</span>` : ''}
                    ${h.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>' : h.ledige != null ? `<span class="maerke maerke--vundet">${h.ledige} ${h.ledige === 1 ? 'ledig' : 'ledige'}</span>` : ''}
                    ${h.passer === false ? `<span class="maerke maerke--neutral">${h.grund === 'gammel' ? 'For gammel' : 'For ung'}: er ${escapeHtml(h.spillerGruppe)}</span>` : ''}
                    <small>${escapeHtml(h.tidTekst || 'Ingen træningstid endnu')}${h.pris ? ` · ${kr(h.pris)}` : ''}</small></span></label>`;
            el('tilbudHold').innerHTML = (passer.map(raekke).join('') || '<p class="am-lille">Ingen hold passer i alder.</p>')
                + (andre.length ? `<details class="am-fold-ud"${andre.some(h => h.id === holdId) ? ' open' : ''}><summary>Hold uden for spillerens aldersgruppe (${andre.length})</summary>${andre.map(raekke).join('')}</details>` : '');
            // Holdene er hentet: det er udgangspunktet for "er der rettet noget?"
            AdminUI.husk();
        } catch (e) {
            el('tilbudHvem').textContent = e.message;
        }
    }

    async function send() {
        if (travl || !valg) return;
        const form = el('tilbudForm');
        const holdId = Number((form.querySelector('input[name="hold_id"]:checked') || {}).value);
        if (!holdId) return;
        travl = true;
        try {
            const svar = await api.givTilbud({ hold_id: holdId, frist: form.elements.frist.value, ...(valg.forespoergsel_id ? { forespoergsel_id: valg.forespoergsel_id } : { medlem_id: valg.medlem_id }) });
            AdminUI.lukSkuffe(el('tilbudSkuffe'));
            AdminUI.kvittering(svar.udenMail ? 'Tilbuddet er gemt' : 'Tilbuddet er sendt');
            await opdater();
            if (svar.udenMail) showMessage('Familien fik ingen mail', 'Tilbuddet er gemt, og pladsen holdes, men der er ingen voksen med mail at sende til. Ring til familien, og skriv svaret ind, eller bed dem svare på Min side.');
        } catch (e) {
            fejl('Tilbuddet blev ikke givet', e);
        } finally {
            travl = false;
        }
    }

    // ── Skriv familiens svar ind ──

    async function aabnSvar(t) {
        if (!await AdminUI.skift()) return;
        svarPaa = t;
        const form = el('tilbudSvarForm');
        form.reset();
        el('tilbudSvarHvem').textContent = `${t.navn}, ${t.hold_navn}`;
        const muligt = t.medlem_id ? ['ja', 'andet', 'stop', 'nej'] : ['ja', 'andet', 'nej'];
        form.elements.svar.innerHTML = '<option value="">Vælg</option>' + muligt.map(s => `<option value="${s}">${SVAR[s]}</option>`).join('');
        AdminUI.aabnSkuffe(el('tilbudSvarSkuffe'), { form, vedLuk: () => { svarPaa = null; } });
    }

    async function gemSvar() {
        if (travl || !svarPaa) return;
        const form = el('tilbudSvarForm');
        travl = true;
        try {
            await api.tilbudHandling(svarPaa.id, 'svar', { svar: form.elements.svar.value, hvordan: form.elements.hvordan.value });
            AdminUI.lukSkuffe(el('tilbudSvarSkuffe'));
            AdminUI.kvittering('Svaret er gemt');
            await opdater();
        } catch (e) {
            fejl('Svaret blev ikke gemt', e);
        } finally {
            travl = false;
        }
    }

    async function klik(e) {
        const k = e.target.closest('[data-tb]');
        if (!k || travl) return;
        const tr = k.closest('tr');
        const t = tr.dataset.tilbud && d.tilbud.find(x => x.id === Number(tr.dataset.tilbud));
        const f = tr.dataset.foresp && d.forespoergsler.find(x => x.id === Number(tr.dataset.foresp));
        const hvad = k.dataset.tb;
        if (hvad === 'giv' && f) return giv({ forespoergsel_id: f.id, navn: f.navn }, f.hold_id);
        if (hvad === 'giv' && t) return giv(t.forespoergsel_id ? { forespoergsel_id: t.forespoergsel_id, navn: t.navn } : { medlem_id: t.medlem_id, navn: t.navn });
        if (hvad === 'svar' && t) return aabnSvar(t);
        if (hvad === 'luk' && f && !await confirmDialog(`Afslut forespørgslen fra ${f.navn}?`, 'Brug det, når I har svaret familien på en anden måde, eller de ikke skal have en plads. Et tilbud, de har fået, trækkes tilbage. Familien får ingen mail om det.', { okText: 'Afslut' })) return;
        if (hvad === 'traek' && t && !await confirmDialog(`Træk tilbuddet til ${t.navn} tilbage?`, `Pladsen på ${t.hold_navn} bliver ledig igen. Familien får ingen mail om det.`, { okText: 'Træk tilbage' })) return;
        travl = true;
        try {
            if (hvad === 'luk' && f) await api.lukForespoergsel(f.id);
            else if (t) await api.tilbudHandling(t.id, hvad);
            // Rækken findes ikke mere (en anden har klaret den): hent listen igen uden at kvittere for noget
            else { travl = false; await opdater(); return; }
            AdminUI.kvittering(hvad === 'traek' ? 'Trukket tilbage' : hvad === 'luk' ? 'Afsluttet' : 'Klaret');
            travl = false;
            await opdater();
        } catch (err) {
            fejl('Det lykkedes ikke', err);
        } finally {
            travl = false;
        }
    }

    function start(muligheder) {
        med = { ...med, ...muligheder };
        el('tilbudOverblik').addEventListener('click', klik);
        el('spillerTilbud').addEventListener('click', klik);
        el('tilbudForm').addEventListener('submit', (e) => { e.preventDefault(); send(); });
        el('tilbudSvarForm').addEventListener('submit', (e) => { e.preventDefault(); gemSvar(); });
        hent().then(() => med.efter());
    }

    window.TilbudAdmin = { start, hent, giv, holdt, harTilbud, tegnHold };
})();
