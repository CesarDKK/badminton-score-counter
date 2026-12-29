// Fritaget for kontingent: afsnittet i skuffen på Medlemmer og på Betaling.
// Regler: backend/config/fritagelse.js. Serveren: backend/routes/betaling.js.
//
//   Fritagelse.vis(element, medlemId, { efter, fold })   efter: kaldes, når noget er gemt; fold: formularen er foldet ud
//   Fritagelse.AARSAGER                            { noegle: tekst }
(function () {
    'use strict';
    const AARSAGER = { aeresmedlem: 'Æresmedlem', traener: 'Træner', frivillig: 'Frivilligt arbejde', andet: 'Andet' };
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const kald = (id, method, body) => window.BadmintonAPI.request(`/betaling/fritagelse/${id}`, method ? { method, ...(body ? { body: JSON.stringify(body) } : {}) } : {});
    const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
    let nr = 0;

    const tilTekst = (til) => (til ? `til og med sæsonen ${til}` : 'indtil videre');

    async function vis(ud, id, { efter = null, fold = false } = {}) {
        const min = String(++nr);
        ud.dataset.nr = min;
        ud.innerHTML = '<p class="am-lille">Henter …</p>';
        let d;
        try { d = await kald(id); } catch (e) {
            if (ud.dataset.nr === min) ud.innerHTML = `<p class="tekst-fare">Kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
            return;
        }
        if (ud.dataset.nr !== min) return;   // en anden er åbnet imens
        const f = d.fritagelse;
        const alt = !f || f.hold === 'alle';
        const valgte = f && f.hold !== 'alle' ? d.hold.filter(h => f.hold.includes(h.id)) : [];
        ud.innerHTML = `
            ${!f ? '<p class="am-lille">Betaler kontingent som normalt.</p>'
        : `<p><strong>${f.hold === 'alle' ? 'Fritaget for alt kontingent' : `Fritaget for ${escapeHtml(valgte.map(h => h.navn).join(', ') || 'et hold')}`}</strong><br>
                <span class="am-lille">${AARSAGER[f.aarsag] || ''}, ${f.hold === 'alle' ? tilTekst(f.til) : 'til holdets sæson slutter'}</span></p>`}
            <details class="medlem-svar"${fold && !f ? ' open' : ''}><summary>${f ? 'Ret eller fjern fritagelsen' : 'Fritag for kontingent'}</summary>
                <form class="fri-form" autocomplete="off">
                    <label class="am-felt">Hvorfor?<select name="aarsag" required>${f ? '' : '<option value="">Vælg …</option>'}${Object.entries(AARSAGER).map(([k, t]) => `<option value="${k}"${f && f.aarsag === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
                    ${d.hold.length ? `<div class="fri-valg" role="radiogroup" aria-label="Hvad skal være gratis?">
                        <label class="th-traener"><input type="radio" name="omfang" value="alle"${alt ? ' checked' : ''}> Alle hold</label>
                        <label class="th-traener"><input type="radio" name="omfang" value="hold"${alt ? '' : ' checked'}> Kun bestemte hold</label>
                    </div>
                    <div class="fri-hold"${alt ? ' hidden' : ''}>${d.hold.map(h => `<label class="th-traener"><input type="checkbox" name="hold" value="${h.id}"${valgte.includes(h) ? ' checked' : ''}> ${escapeHtml(h.navn)} <span class="am-lille">${kr(h.pris)}</span></label>`).join('')}</div>`
        : '<p class="am-lille">Gælder alle hold, også dem, medlemmet kommer på senere.</p>'}
                    <label class="am-felt fri-til"${alt ? '' : ' hidden'}>Hvor længe?<select name="til">
                        <option value="">Indtil videre</option>${d.saesoner.map((s, i) => `<option value="${s}"${f && f.til === s ? ' selected' : ''}>${i ? 'Til og med' : 'Kun'} sæsonen ${s}</option>`).join('')}</select></label>
                    <p class="am-lille">Gælder kun kontingent, ikke arrangementer. Er der allerede betalt, bliver betalingen stående, og kassereren kan betale den tilbage under Betaling.</p>
                    <div class="am-knaprad"><button type="submit" class="btn-primary btn-sm">Gem fritagelsen</button>
                        ${f ? '<button type="button" class="btn-secondary btn-sm" data-fjern>Fjern fritagelsen</button>' : ''}</div>
                </form>
            </details>`;
        const form = ud.querySelector('form');
        form.addEventListener('change', (e) => {
            if (e.target.name !== 'omfang') return;
            const kun = form.elements.omfang.value === 'hold';
            ud.querySelector('.fri-hold').hidden = !kun;
            ud.querySelector('.fri-til').hidden = kun;
        });
        let gemmer = false;
        const goer = async (hvad, tekst) => {
            if (gemmer) return;
            gemmer = true;
            try {
                await hvad();
                window.AdminUI.kvittering(tekst);
                if (efter) await efter();
                if (ud.dataset.nr === min) await vis(ud, id, { efter, fold });
            } catch (e) { showMessage('Fritagelsen blev ikke gemt', e.message); }
            gemmer = false;
        };
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const kun = d.hold.length && form.elements.omfang.value === 'hold';
            const hold = [...form.querySelectorAll('[name="hold"]:checked')].map(i => Number(i.value));
            if (kun && !hold.length) return showMessage('Vælg et hold', 'Sæt flueben ved de hold, der skal være gratis.');
            goer(() => kald(id, 'PUT', { aarsag: form.elements.aarsag.value, hold: kun ? hold : 'alle', til: kun ? null : form.elements.til.value || null }), `${d.navn} er fritaget`);
        });
        const fjern = ud.querySelector('[data-fjern]');
        if (fjern) fjern.addEventListener('click', async () => {
            if (!await confirmDialog(`Fjern fritagelsen for ${d.navn}?`, `Fra og med sæsonen ${d.saesoner[0]} skal der betales kontingent igen. Tidligere sæsoner ændres ikke.`, { okText: 'Fjern' })) return;
            goer(() => kald(id, 'DELETE'), 'Fritagelsen er fjernet');
        });
    }

    window.Fritagelse = { vis, AARSAGER };
})();
