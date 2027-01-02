// Linket i en mail om plads på et hold (plads.html). To slags:
//   ?f=<nøgle>  bekræfter mailen på en forespørgsel fra "Spørg om plads" (hold.js)
//   ?t=<nøgle>  et tilbud om plads: familien svarer ja, andet hold, nej eller stopper
// Siden svarer aldrig af sig selv: det er knappen, der svarer, så et mailfilter, der
// åbner links, ikke kan sige ja til en udgift. Serveren: backend/routes/plads.js.
(function () {
    const { escapeHtml } = window.BadmintonUtils;
    const el = (id) => document.getElementById(id);
    const adr = new URLSearchParams(location.search);
    const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
    const dag = (iso) => { const [a, m, d] = iso.split('-').map(Number); return `${d}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]} ${a}`; };
    const TEKST = { ja: 'Ja tak', andet: 'Vi vil gerne et andet hold', nej: 'Nej tak', stop: 'stopper i klubben' };
    let t = null;
    let venter = false;

    function status(tekst, fejl) {
        const s = el('plStatus');
        s.hidden = !tekst;
        s.classList.toggle('ms-status--fejl', !!fejl);
        s.textContent = tekst || '';
    }

    async function kald(sti, body) {
        let svar;
        try {
            svar = await fetch('/api/plads' + sti, { method: body ? 'POST' : 'GET', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
        } catch {
            throw new Error('Der er ingen forbindelse lige nu. Prøv igen.');
        }
        const json = await svar.json().catch(() => ({}));
        if (!svar.ok) throw new Error(json.error || 'Noget gik galt. Prøv igen.');
        return json;
    }

    const kort = (html) => { el('plIndhold').innerHTML = `<section class="am-kort">${html}</section>`; };

    // ── En forespørgsel: mailen bekræftes med et tryk ──
    function visBekraeft() {
        el('plTitel').textContent = 'Spørg om plads';
        kort(`<p class="ms-tekst">Tryk på knappen, så sender vi din forespørgsel til klubben.</p>
            <button type="button" class="btn-primary" id="plBekraeft">Send til klubben</button>`);
        el('plBekraeft').addEventListener('click', async () => {
            if (venter) return;
            venter = true;
            try {
                const svar = await kald('/bekraeft', { n: adr.get('f') });
                el('plKlub').textContent = svar.klub || '';
                kort(`<h2 class="ms-h2">Tak. Klubben har fået din forespørgsel</h2>
                    <p class="ms-tekst">Du spørger om plads til ${escapeHtml(svar.navn)} på ${escapeHtml(svar.hold)}. Klubben svarer dig på mail. Du behøver ikke gøre mere nu.</p>
                    <p><a class="ms-link" href="hold-oversigt.html">Se klubbens hold</a></p>`);
            } catch (e) { status(e.message, true); } finally { venter = false; }
        });
    }

    // ── Et tilbud om plads ──
    function visTilbud() {
        el('plKlub').textContent = t.klub || '';
        el('plTitel').textContent = 'Tilbud om plads';
        document.title = `Tilbud om plads · ${t.klub || ''}`;
        const fakta = `<ul class="ms-tider"><li><strong>${escapeHtml(t.hold)}</strong></li>${t.tider ? `<li>${escapeHtml(t.tider)}</li>` : ''}</ul>
            ${t.pris ? `<p class="ms-pris"><strong>${kr(t.pris)}</strong> for hele sæsonen${t.senest ? `<br><span class="ms-lille">Betales senest ${dag(t.senest)}</span>` : ''}</p>` : ''}`;
        if (t.status !== 'aabent') {
            const besked = { ja: `Der er sagt ja. ${escapeHtml(t.fornavn)} har pladsen.`, andet: 'I har bedt om et andet hold. Klubben vender tilbage.', nej: 'I har sagt nej tak til pladsen.',
                stop: `Klubben har fået besked om, at ${escapeHtml(t.fornavn)} stopper. ${escapeHtml(t.fornavn)} kan træne med resten af sæsonen og meldes derefter ud af klubben.`, trukket: 'Klubben har trukket tilbuddet tilbage. Skriv til klubben, hvis det er en fejl.',
                udloebet: `Fristen var ${dag(t.frist)}, og pladsen er givet fri. Skriv til klubben, hvis I stadig vil have den.` }[t.status] || '';
            kort(`<h2 class="ms-h2">${escapeHtml(t.fornavn)}</h2>${fakta}<p class="ms-tekst">${besked}</p>
                ${t.minside ? '<p><a class="ms-link" href="minside.html">Gå til Min side</a></p>' : ''}`);
            return;
        }
        kort(`<h2 class="ms-h2">${escapeHtml(t.fornavn)} har fået tilbudt en plads</h2>${fakta}
            <p class="ms-tekst">Svar senest <strong>${dag(t.frist)}</strong>. Indtil da holder klubben pladsen til jer.${t.pris ? ` Et ja kan fortrydes indtil ${t.maaneder} måneder efter første træning.` : ''}</p>
            <div class="ms-pladser__svar">
                <button type="button" class="btn-primary" data-svar="ja">Ja tak, ${escapeHtml(t.fornavn)} tager pladsen</button>
                <button type="button" class="btn-secondary" data-svar="andet">Vi vil gerne et andet hold</button>
                ${t.svar.includes('stop') ? `<button type="button" class="btn-secondary" data-svar="stop">${escapeHtml(t.fornavn)} stopper i klubben</button>` : ''}
                ${t.svar.includes('nej') ? '<button type="button" class="btn-secondary" data-svar="nej">Nej tak</button>' : ''}
            </div>
            <label class="am-felt ms-pladser__besked">Besked til klubben (valgfrit)<textarea id="plBesked" rows="2" maxlength="500" placeholder="Fx hvilke dage der passer bedre"></textarea></label>`);
    }

    async function svar(e) {
        const k = e.target.closest('[data-svar]');
        if (!k || venter || !t) return;
        const s = k.dataset.svar;
        // Et nej og et stop kan ikke gøres om herfra: spørg én gang til
        if (k.dataset.sikker !== '1' && (s === 'stop' || s === 'nej')) {
            k.dataset.sikker = '1';
            k.textContent = s === 'stop' ? `Tryk igen: ja, ${t.fornavn} stopper` : 'Tryk igen: nej tak til pladsen';
            return;
        }
        venter = true;
        status('');
        try {
            await kald('/tilbud/svar', { n: adr.get('t'), svar: s, besked: el('plBesked') ? el('plBesked').value : '' });
            t = await kald(`/tilbud?n=${encodeURIComponent(adr.get('t'))}`);
            visTilbud();
            status(s === 'ja' ? `Tak. ${t.fornavn} har pladsen.` : 'Tak. Klubben har fået jeres svar.');
        } catch (err) { status(err.message, true); } finally { venter = false; }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        el('plIndhold').addEventListener('click', svar);
        if (adr.get('f')) return visBekraeft();
        if (!adr.get('t')) return kort('<p class="ms-tekst">Linket mangler noget. Åbn det igen fra mailen.</p>');
        try {
            t = await kald(`/tilbud?n=${encodeURIComponent(adr.get('t'))}`);
            visTilbud();
        } catch (e) {
            kort(`<p class="ms-tekst">${escapeHtml(e.message)}</p>`);
        }
    });
})();
