// Holdets side, set fra Træningshold (traeningshold.html): to skuffer. Den ene retter
// beskrivelse og billeder (js/hold-billeder.js) på et hold, den anden det, der vises om en træner.
// Selve siden er hold.html. Serveren: backend/routes/holdside.js.
(function () {
    'use strict';
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const el = (id) => document.getElementById(id);
    const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

    let hold = null;       // holdet i skuffen
    let traener = null;    // træneren i skuffen
    let tilbageTil = null; // holdets id, når træneren blev åbnet derfra
    let nytBillede = null; // det valgte, ikke gemte billede af træneren
    let fjern = false;
    let optaget = false;

    const traenerRaekke = (t, holdNavn) => `
        <button type="button" class="hs-traener" data-traener="${escapeHtml(t.noegle)}">
            ${t.profil && t.profil.url ? `<img src="${escapeHtml(t.profil.url)}" alt="">` : `<span class="hs-tom" aria-hidden="true">${escapeHtml(t.navn.charAt(0))}</span>`}
            <span><strong>${escapeHtml(t.navn)}</strong><small>${t.profil ? (t.profil.url ? 'Vises på holdets side' : 'Vises uden billede') : 'Vises ikke endnu'}${holdNavn && t.hold.length ? ` · ${escapeHtml(t.hold.join(', '))}` : ''}</small></span></button>`;

    // ── Skuffen: holdets side ──

    async function aabn(id) {
        if (!await AdminUI.skift()) return;
        try { hold = await api.getHoldside(id); } catch (e) { return fejl('Holdets side kunne ikke hentes', e); }
        const f = el('hsForm');
        f.elements.beskrivelse.value = hold.beskrivelse;
        el('hsTitel').textContent = hold.navn;
        el('hsSe').href = `hold.html?hold=${encodeURIComponent(hold.navn)}`;
        el('hsTraenere').innerHTML = hold.traenere.map(t => traenerRaekke(t)).join('')
            || '<p class="am-lille">Der er ikke valgt en træner på holdet. Det gør I under Ret holdet.</p>';
        window.HoldBilleder.vis(el('hsBilledafsnit'), hold);
        AdminUI.aabnSkuffe(el('hsSkuffe'), { form: f });
    }

    async function gemTekst() {
        if (optaget) return;
        optaget = true;
        try {
            hold.beskrivelse = (await api.gemHoldside(hold.id, el('hsForm').elements.beskrivelse.value)).beskrivelse;
            AdminUI.husk();
            AdminUI.kvittering('Gemt');
        } catch (e) { fejl('Beskrivelsen blev ikke gemt', e); }
        optaget = false;
    }

    // ── Skuffen: alle trænere ──

    async function aabnTraenere() {
        if (!await AdminUI.skift()) return;
        let liste;
        try { liste = await api.getTraenere(); } catch (e) { return fejl('Trænerne kunne ikke hentes', e); }
        tilbageTil = null;
        el('hsAlle').innerHTML = liste.map(t => traenerRaekke(t, true)).join('')
            || '<p class="am-lille">Der er ingen trænere endnu. Vælg dem på holdet under Ret holdet.</p>';
        AdminUI.aabnSkuffe(el('hsAlleSkuffe'));
    }

    // ── Skuffen: én træner ──

    function visFoto(adr) {
        el('hsFoto').innerHTML = adr ? `<img src="${escapeHtml(adr)}" alt="Billede af træneren">` : `<span class="hs-tom" aria-hidden="true">${escapeHtml(traener.navn.charAt(0))}</span>`;
        el('hsFotoFjern').hidden = !adr;
        el('hsFotoTekst').textContent = adr ? 'Vælg et andet' : 'Vælg billede';
    }

    async function aabnTraener(noegle, fraHold) {
        if (!await AdminUI.skift()) return;
        let t;
        try { t = (await api.getTraenere()).find(x => x.noegle === noegle); } catch (e) { return fejl('Træneren kunne ikke hentes', e); }
        if (!t) return;
        traener = t;
        tilbageTil = fraHold;
        nytBillede = null;
        fjern = false;
        const f = el('hsTraenerForm');
        f.reset();
        el('hsTraenerTitel').textContent = t.navn;
        f.elements.navn.value = t.profil ? t.profil.navn : t.navn;
        f.elements.tekst.value = t.profil ? t.profil.tekst : '';
        f.elements.ja.checked = !!t.profil;
        el('hsTraenerSlet').hidden = !t.profil;
        visFoto(t.profil && t.profil.url);
        AdminUI.aabnSkuffe(el('hsTraenerSkuffe'), { form: f });
    }

    // Tilbage, hvor man kom fra: holdets side eller listen over trænere
    async function faerdig(tekst) {
        const til = tilbageTil;
        AdminUI.husk();
        await (til ? aabn(til) : aabnTraenere());
        AdminUI.kvittering(tekst);
    }

    async function gemTraener() {
        if (optaget) return;
        const f = el('hsTraenerForm');
        optaget = true;
        try {
            const fd = new FormData();
            for (const n of ['navn', 'tekst']) fd.append(n, f.elements[n].value);
            fd.append('ja', String(f.elements.ja.checked));
            fd.append('fjernBillede', String(fjern));
            if (nytBillede) fd.append('billede', nytBillede, 'billede.jpg');
            await api.gemTraener(traener.noegle, fd);
            await faerdig('Gemt');
        } catch (e) { fejl('Træneren blev ikke gemt', e); }
        optaget = false;
    }

    async function sletTraener() {
        if (optaget || !await confirmDialog(`Vis ikke ${traener.navn} mere?`, 'Billedet og teksten slettes og forsvinder fra holdets side. Træneren er stadig træner på sine hold.', { okText: 'Fjern fra siden', danger: true })) return;
        optaget = true;
        try { await api.sletTraener(traener.noegle); await faerdig('Fjernet fra siden'); } catch (e) { fejl('Det lykkedes ikke', e); }
        optaget = false;
    }

    document.addEventListener('DOMContentLoaded', () => {
        el('hsForm').addEventListener('submit', (e) => { e.preventDefault(); gemTekst(); });
        el('hsTraenere').addEventListener('click', (e) => { const k = e.target.closest('[data-traener]'); if (k) aabnTraener(k.dataset.traener, hold.id); });
        el('hsAlle').addEventListener('click', (e) => { const k = e.target.closest('[data-traener]'); if (k) aabnTraener(k.dataset.traener, null); });
        el('traenereBtn').addEventListener('click', aabnTraenere);
        el('hsTraenerForm').addEventListener('submit', (e) => { e.preventDefault(); gemTraener(); });
        el('hsTraenerSlet').addEventListener('click', sletTraener);
        el('hsFoto').addEventListener('click', () => el('hsFotoFil').click());
        el('hsFotoFil').addEventListener('change', async (e) => {
            const fil = e.target.files[0];
            if (!fil) return;
            nytBillede = await window.HoldBilleder.mindre(fil);
            fjern = false;
            visFoto(URL.createObjectURL(nytBillede));
        });
        el('hsFotoFjern').addEventListener('click', () => { nytBillede = null; fjern = true; el('hsFotoFil').value = ''; visFoto(null); });
    });

    window.HoldsideAdmin = { aabn };
})();
