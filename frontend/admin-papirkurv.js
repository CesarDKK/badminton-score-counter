// Papirkurven: slettede turneringer og holdkampe kan hentes tilbage i 30 dage
// (backend/config/papirkurv.js). Knappen står nederst på Turnering, Holdkamp og
// Kamphistorik og vises kun, når der ligger noget, brugeren må hente tilbage.
const Papirkurv = (() => {
    let liste = [];

    const skuffe = () => document.getElementById('papirkurvSkuffe');
    const dato = (d, valg) => new Date(d).toLocaleString('da-DK', valg);
    const antalKampe = (r) => `${r.kampe} ${r.kampe === 1 ? 'kamp' : 'kampe'}${r.spillet ? `, ${r.spillet} spillet` : ''}`;

    function tegn() {
        document.querySelectorAll('[data-papirkurv]').forEach((k) => {
            k.hidden = !liste.length;
            k.textContent = `Papirkurv (${liste.length})`;
        });
        const boks = document.getElementById('papirkurvListe');
        boks.innerHTML = liste.map((r) => `<div class="pk-linje">
            <strong>${escapeHtml(r.navn)}</strong>
            <div class="am-lille">${r.type === 'turnering' ? 'Turnering' : 'Holdkamp'} · ${antalKampe(r)}</div>
            <div class="am-lille">Slettet ${dato(r.slettet, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · forsvinder ${dato(r.forsvinder, { day: 'numeric', month: 'short' })}</div>
            <div class="am-knaprad">
                <button type="button" class="btn-primary btn-sm" data-pk="gendan" data-id="${r.id}">Hent tilbage</button>
                <button type="button" class="btn-secondary btn-sm" data-pk="slet" data-id="${r.id}">Slet for altid …</button>
            </div></div>`).join('') || '<p class="am-lille">Papirkurven er tom.</p>';
    }

    async function hent() {
        try {
            liste = await api.request('/papirkurv') || [];
            tegn();
        } catch (error) {
            console.error('Papirkurven kunne ikke hentes:', error);
        }
    }

    // Den side, der er åben, skal vise det, der er kommet tilbage
    async function opdaterSiden() {
        const vises = (id) => document.getElementById(id).style.display !== 'none';
        if (vises('tournamentSection')) await loadActiveTournaments();
        if (vises('holdkampSection')) await loadActiveHoldkamp();
        if (vises('matchHistorySection')) await Promise.all(['team', 'tournament'].map(hentHistorikFane));
    }

    async function gendan(r) {
        const svar = await api.request(`/papirkurv/${r.id}/gendan`, { method: 'POST' });
        AdminUI.kvittering(`${r.navn} er hentet tilbage${svar.tilstandSlaaetTil ? ', og turneringstilstand er slået til' : ''}`);
        await opdaterSiden();
    }

    async function slet(r) {
        if (!await BadmintonUtils.confirmDialog('Slet for altid?', `${r.navn} slettes helt. Det kan ikke fortrydes.`,
            { danger: true, okText: 'Slet for altid' })) return;
        await api.request(`/papirkurv/${r.id}`, { method: 'DELETE' });
        AdminUI.kvittering('Slettet for altid');
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-papirkurv]').forEach((k) => k.addEventListener('click', () => {
            AdminUI.aabnSkuffe(skuffe());
            hent();
        }));
        document.getElementById('papirkurvListe').addEventListener('click', async (e) => {
            const knap = e.target.closest('[data-pk]');
            const r = knap && liste.find((x) => x.id === Number(knap.dataset.id));
            if (!r) return;
            knap.disabled = true;
            try {
                await (knap.dataset.pk === 'gendan' ? gendan(r) : slet(r));
            } catch (error) {
                console.error('Papirkurven:', error);
                showMessage(knap.dataset.pk === 'gendan' ? 'Kan ikke hentes tilbage' : 'Kan ikke slettes',
                    error.status ? error.message : 'Der er ingen forbindelse. Prøv igen.');
            }
            knap.disabled = false;
            await hent();
            if (!liste.length) AdminUI.lukSkuffe(skuffe());
        });
    });

    return { hent };
})();
