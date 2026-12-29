// Medlemmets adgang til klubbens sider: afsnittet i skuffen på Medlemmer.
// Medlemmet får adgang med sit eget login til Min side (backend/config/etLogin.js), eller en
// bruger fra siden Brugere kobles til medlemmet.
// En rolle giver ikke adgang af sig selv.
// Serveren: backend/routes/klubBrugere.js og backend/config/roller.js.
//
//   MedlemAdgang.vis(element, medlem, { efter })   efter: kaldes, når noget er gemt
//   MedlemAdgang.efterUdmeldt(medlem)              spørger, om loginnet skal slettes
(function () {
    'use strict';
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const api = window.BadmintonAPI;
    const styrer = () => window.AdminMenu.maaSe('users');
    const navnAf = (m) => `${m.fornavn} ${m.efternavn}`.trim();
    let nr = 0;

    // Siden Brugere giver ret til at styre de andre, så den vælges kun på Brugere
    const bokse = (sider, valgte) => `<div class="bruger-sider">${sider.filter(s => s.key !== 'users').map(s => `
        <label class="bruger-side"><input type="checkbox" data-side="${escapeHtml(s.key)}"${valgte.includes(s.key) ? ' checked' : ''}> ${escapeHtml(s.navn)}</label>`).join('')}</div>`;
    const valgteSider = (ud) => [...ud.querySelectorAll('[data-side]:checked')].map(c => c.dataset.side);

    // Forslag ud fra rollen. Klubben vælger selv, og intet gives uden et tryk
    const FORSLAG = [['traener', ['fremmoede']], ['holdleder', ['holdkamp', 'holdleder']]];

    // Kan personen bruge ét login, og mangler der noget?
    function loginTekst(m, b) {
        if (!b.email) return `<p class="am-lille">Brugeren har ingen mail. Skriv den under <a href="admin.html#brugere">Brugere</a>, så kan ${escapeHtml(m.fornavn)} også komme ind fra Min side.</p>`;
        return `<p class="am-lille">Kommer ind fra Min side med <strong>${escapeHtml(b.email)}</strong>${b.minside === 'mangler' ? `, når ${escapeHtml(m.fornavn)} har oprettet sig dér` : ''}.</p>
            ${!b.kraeverKode ? '' : `<p class="am-lille">${b.ekstrakode ? 'Den ekstra kode er sat op.' : 'Den ekstra kode er ikke sat op endnu.'}
                ${b.er_mig ? '' : `<button type="button" class="btn-secondary btn-sm" data-start>${b.ekstrakode ? 'Ny telefon? Lav startkode' : 'Lav ny startkode'}</button>`}</p>`}`;
    }

    // Koden vises én gang. Den må ikke sendes på mail: mailen kan i forvejen åbne Min side
    function visStartkode(m, kode, foerst = '') {
        showMessage('Startkode', '', [{ text: 'Jeg har givet koden videre', style: 'primary' }], {
            bodyHtml: `${foerst}
                <p>Giv startkoden til <strong>${escapeHtml(navnAf(m))}</strong>, helst mundtligt eller på sms, ikke på mail. Den vises kun nu.</p>
                <div class="bruger-kode"><code>${escapeHtml(kode)}</code></div>
                <p class="tekst-daempet tekst-mindre">${escapeHtml(m.fornavn)} skal bruge den én gang, første gang en side med medlemmer eller betaling åbnes. Derefter bruges en kode-app på telefonen.</p>`
        });
    }

    async function givAdgang(m, sider, egenMail = false) {
        if (!sider.length) throw new Error('Vælg mindst én side.');
        let svar;
        try { svar = await api.givMedlemAdgang(m.id, sider, egenMail); } catch (e) {
            const deles = e.body && e.body.delesMed;
            if (!deles) throw e;
            if (!await confirmDialog(`Er ${m.mail} kun ${m.fornavn}s mail?`, `Den står også ved ${deles.join(' og ')}. Alle, der kan logge ind på Min side med mailen, får adgangen.`, { okText: `Ja, det er ${m.fornavn}s` })) return null;
            return givAdgang(m, sider, true);
        }
        const hvordan = svar.harLogin ? `${m.fornavn} logger ind på Min side og trykker "Klubbens sider".`
            : `${m.fornavn} skal først oprette sig på Min side med ${svar.mail}. Derefter er knappen "Klubbens sider" der.`;
        if (svar.startkode) visStartkode(m, svar.startkode, `<p>${escapeHtml(hvordan)}</p>`);
        else showMessage(`${m.fornavn} har fået adgang`, hvordan);
        return null;
    }

    async function vis(ud, m, { efter = null } = {}) {
        const min = String(++nr);
        ud.dataset.nr = min;
        if (!styrer()) {
            ud.innerHTML = `<p class="am-lille">${m.bruger ? `Logger ind på klubbens sider som <strong>${escapeHtml(m.bruger.navn)}</strong>.` : 'Har ikke login til klubbens sider.'} Kun den, der har siden Brugere, kan ændre det.</p>`;
            return;
        }
        ud.innerHTML = '<p class="am-lille">Henter …</p>';
        let svar;
        try { svar = await api.getKlubBrugere(); } catch (e) {
            if (ud.dataset.nr === min) ud.innerHTML = `<p class="tekst-fare">Kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
            return;
        }
        if (ud.dataset.nr !== min) return;   // en anden er åbnet imens
        const sider = svar.sider;
        const minside = window.AdminMenu.dele().includes('minside');
        const b = m.bruger && svar.brugere.find(x => x.id === m.bruger.id);
        const tekst = (p) => (p === null ? 'Alle sider' : p.length ? p.map(k => (sider.find(s => s.key === k) || {}).navn || k).join(', ') : 'Ingen sider endnu');

        let gemmer = false;
        const goer = async (hvad) => {
            if (gemmer) return;
            gemmer = true;
            try {
                const kvit = await hvad();
                if (kvit) window.AdminUI.kvittering(kvit);
                if (efter) await efter();
            } catch (e) { showMessage('Det blev ikke gemt', e.message); }
            gemmer = false;
        };

        if (b) {
            const stor = b.page_permissions === null || b.page_permissions.includes('users');
            ud.innerHTML = `
                <p>Logger ind som <strong>${escapeHtml(b.username)}</strong>${b.er_mig ? ' <span class="maerke maerke--neutral">Dig</span>' : ''}${b.must_change_password && !b.minside ? ' <span class="maerke maerke--afventer">Skal vælge sin kode</span>' : ''}<br>
                    <span class="am-lille">Adgang: ${escapeHtml(tekst(b.page_permissions))}</span></p>
                ${minside ? loginTekst(m, b) : ''}
                ${!stor && !b.er_mig ? `<details class="medlem-svar"><summary>Ret adgangen</summary>${bokse(sider, b.page_permissions)}
                    <div class="am-knaprad"><button type="button" class="btn-primary btn-sm" data-gem>Gem adgangen</button></div></details>` : ''}
                <p class="am-lille">Ny kode og sletning ligger under <a href="admin.html#brugere">Brugere</a>.
                    <button type="button" class="btn-secondary btn-sm" data-fjern>Det er ikke samme person</button></p>`;
            const gem = ud.querySelector('[data-gem]');
            if (gem) gem.addEventListener('click', () => goer(async () => { await api.retKlubBruger(b.id, { pagePermissions: valgteSider(ud) }); return 'Adgangen er gemt'; }));
            const start = ud.querySelector('[data-start]');
            if (start) start.addEventListener('click', async () => {
                if (!b.must_change_password && !await confirmDialog(`Lav en ny startkode til ${m.fornavn}?`, `${b.ekstrakode ? `${m.fornavn} skal sætte sin kode-app op igen. ` : ''}Har ${b.username} en adgangskode til klubbens sider, bliver den erstattet af startkoden.`, { okText: 'Lav startkode' })) return;
                goer(async () => { visStartkode(m, (await api.nulstilKlubBrugerKode(b.id)).midlertidigKode); });
            });
            ud.querySelector('[data-fjern]').addEventListener('click', async () => {
                if (!await confirmDialog(`Er ${b.username} en anden end ${navnAf(m)}?`, `${b.username} bliver ikke slettet og beholder sin adgang, men hører ikke længere til medlemmet.`, { okText: 'Fjern koblingen' })) return;
                goer(async () => { await api.koblMedlemBruger(m.id, null); return 'Koblingen er fjernet'; });
            });
            return;
        }

        const ledige = svar.brugere.filter(x => !x.medlem);
        const samme = m.mail && ledige.find(x => (x.email || '').toLowerCase() === m.mail.toLowerCase());
        ud.innerHTML = `
            <p class="am-lille">Har ikke adgang til klubbens sider.</p>
            ${m.udmeldt ? '' : `${!minside ? '' : samme ? '' : !m.mail ? `<p class="am-lille">Skriv ${escapeHtml(m.fornavn)}s egen mail ovenfor, og gem. Så kan du give adgang her.</p>` : `
            <details class="medlem-svar"><summary>Giv adgang</summary>
                <p class="am-lille">${escapeHtml(m.fornavn)} bruger sit login til Min side med <strong>${escapeHtml(m.mail)}</strong> og får knappen "Klubbens sider". Vælg, hvad ${escapeHtml(m.fornavn)} skal kunne åbne:</p>
                ${bokse(sider, FORSLAG.filter(([rolle]) => (m.roller || []).includes(rolle)).flatMap(([, s]) => s))}
                <div class="am-knaprad"><button type="button" class="btn-primary btn-sm" data-giv>Giv adgang</button></div>
            </details>`}${ledige.length ? `
            <details class="medlem-svar"${samme ? ' open' : ''}><summary>Kobl til en af klubbens brugere</summary>
                ${samme ? `<p class="am-lille"><strong>${escapeHtml(samme.username)}</strong> har samme mail.</p>` : ''}
                <label class="am-felt">Bruger<select data-bruger>${ledige.map(x => `<option value="${x.id}"${x === samme ? ' selected' : ''}>${escapeHtml(x.username)}</option>`).join('')}</select><small>Brugeren beholder den adgang, den har.</small></label>
                <div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-kobl>Det er samme person</button></div>
            </details>` : ''}`}`;
        const giv = ud.querySelector('[data-giv]');
        if (giv) giv.addEventListener('click', () => goer(() => givAdgang(m, valgteSider(ud))));
        const kobl = ud.querySelector('[data-kobl]');
        if (kobl) kobl.addEventListener('click', () => goer(async () => { await api.koblMedlemBruger(m.id, Number(ud.querySelector('[data-bruger]').value)); return 'Koblet'; }));
    }

    // Et udmeldt eller slettet medlem kan stadig være fx formand: klubben vælger selv
    async function efterUdmeldt(m) {
        if (!m.bruger) return;
        if (!styrer()) return showMessage(`${m.fornavn} kan stadig logge ind`, `Brugeren ${m.bruger.navn} har stadig adgang til klubbens sider. Bed den, der har siden Brugere, om at slette den, hvis den ikke skal bruges mere.`);
        if (!await confirmDialog(`Skal ${m.fornavn} stadig kunne logge ind på klubbens sider?`, `Brugeren ${m.bruger.navn} har stadig sin adgang.`, { okText: 'Slet login', cancelText: 'Behold login', danger: true })) return;
        try {
            await api.sletKlubBruger(m.bruger.id);
            window.AdminUI.kvittering('Loginnet er slettet');
        } catch (e) { showMessage('Loginnet blev ikke slettet', e.message); }
    }

    window.MedlemAdgang = { vis, efterUdmeldt };
})();
