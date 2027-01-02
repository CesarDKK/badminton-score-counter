// Medlemmets opgaver og adgang til klubbens sider: fanen "Adgang" i skuffen på Medlemmer.
// Hvert flueben gemmes med det samme. En opgave tager sine sider med (backend/config/roller.js),
// og enkelte sider kan vælges til og fra nedenunder. Medlemmet kommer ind med sit login til
// Min side (backend/config/etLogin.js). Serveren: backend/routes/klubBrugere.js.
//
//   MedlemAdgang.vis(element, medlem, { efter, mail })   efter: kaldes, når noget er gemt, og
//                                                        tegner igen; mail: skrevet, men ikke gemt
//   MedlemAdgang.efterUdmeldt(medlem)                    spørger, om loginnet skal slettes
(function () {
    'use strict';
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const api = window.BadmintonAPI;
    const styrer = () => window.AdminMenu.maaSe('users');
    const navnAf = (m) => `${m.fornavn} ${m.efternavn}`.trim();
    // Holdadministration: opretter hold, fordeler spillerne til næste sæson og sender tilbud om plads (åbner Træningshold)
    const OPGAVER = [['traener', 'Træner'], ['holdleder', 'Holdleder'], ['holdadmin', 'Holdadministration'], ['bestyrelse', 'Bestyrelse eller udvalg'], ['frivillig', 'Frivillig med fast opgave'], ['hjaelper', 'Hjælper en gang imellem']];
    // Ingen opgave, men afgør, om personen tælles som frivillig (backend/config/medlemstal.js)
    const LOEN = ['loennet', 'Får løn, der betales skat af'];
    const opremsning = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} og ${l[l.length - 1]}` : l[0] || '');
    let nr = 0;

    // efter(k): det, der står lige under opgaven, når den er valgt (udvalgene)
    const opgaveListe = (m, under, laast = false, efter = () => '') => `<div class="ma-liste">${[...OPGAVER, LOEN].filter(([k]) => k !== 'holdadmin' || m.roller.includes(k) || window.AdminMenu.dele().includes('traening')).map(([k, t]) => {
        const paa = m.roller.includes(k);
        return `<label class="ma-valg"><input type="checkbox" data-rolle="${k}"${paa ? ' checked' : ''}${laast || (m.udmeldt && !paa) ? ' disabled' : ''}>
            <span>${t}${under ? `<small>${k === LOEN[0] ? 'Tælles ikke med som frivillig til DIF og DGI' : under(k)}</small>` : ''}</span></label>${paa ? efter(k) : ''}`;
    }).join('')}</div>`;

    async function vis(ud, m, { efter = null, mail = '', besked = '' } = {}) {
        const min = String(++nr);
        const samme = ud.dataset.medlem === String(m.id);
        ud.dataset.nr = min;
        ud.dataset.medlem = m.id;
        const igen = async (b = '') => { if (efter) await efter(b); };

        // Gem ét valg; alt er låst imens, så to tryk ikke løber om kap
        let gemmer = false;
        const goer = async (hvad, fokus) => {
            if (gemmer) return;
            gemmer = true;
            ud.querySelectorAll('input, button, select').forEach(i => { i.disabled = true; });
            let b = '';
            try { b = await hvad() || ''; } catch (e) { showMessage('Det blev ikke gemt', e.message); }
            await igen(b);
            const f = fokus && ud.querySelector(fokus);
            if (f) f.focus({ preventScroll: true });
        };

        // Uden siden Brugere: opgaverne kan rettes, men ikke adgangen
        if (!styrer()) {
            ud.innerHTML = `${opgaveListe(m)}
                <p class="am-lille">${m.bruger && m.bruger.adgang ? `Har adgang til klubbens sider som <strong>${escapeHtml(m.bruger.navn)}</strong>.` : 'Har ikke adgang til klubbens sider.'} Kun den, der har siden Brugere, kan ændre adgangen.</p>`;
            ud.onchange = (e) => {
                if (!e.target.dataset.rolle) return;
                const roller = [...ud.querySelectorAll('[data-rolle]:checked')].map(i => i.dataset.rolle);
                goer(async () => { await api.gemMedlemRoller(m.id, roller); window.AdminUI.kvittering('Gemt'); }, `[data-rolle="${e.target.dataset.rolle}"]`);
            };
            ud.onclick = null;
            return;
        }

        if (!samme) ud.innerHTML = '<p class="am-lille">Henter …</p>';
        let svar, udvalg = null;
        try {
            [svar, udvalg] = await Promise.all([api.getKlubBrugere(),
                m.roller.includes('bestyrelse') && window.AdminMenu.dele().includes('dokumenter') ? api.getUdvalg().then(l => l.filter(x => !x.slags)) : null]);
        } catch (e) {
            if (ud.dataset.nr === min) ud.innerHTML = `<p class="tekst-fare">Kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
            return;
        }
        if (ud.dataset.nr !== min) return;   // en anden er åbnet imens

        const alle = svar.sider;
        const sider = alle.filter(s => s.key !== 'users');   // Brugere styrer de andre: vælges kun på Brugere
        const navne = (k) => k.map(x => (alle.find(s => s.key === x) || {}).navn).filter(Boolean);
        const foelger = (rolle) => ((svar.rolleSider || {})[rolle] || []).filter(k => alle.some(s => s.key === k));
        const minside = window.AdminMenu.dele().includes('minside');
        const b = m.bruger && svar.brugere.find(x => x.id === m.bruger.id);
        const stor = !!b && (b.page_permissions === null || b.page_permissions.includes('users'));
        const laast = stor || (!!b && b.er_mig);
        const har = !b ? [] : b.page_permissions === null ? alle.map(s => s.key) : b.page_permissions;
        const F = escapeHtml(m.fornavn);
        const ledige = svar.brugere.filter(x => !x.medlem);
        const ens = !b && m.mail && ledige.find(x => (x.email || '').toLowerCase() === m.mail.toLowerCase());
        const manglerMail = !b && minside && !m.mail;
        const kanGive = !!b || (minside && !!m.mail && !ens);
        const uden = m.udmeldt ? [] : m.roller.filter(r => foelger(r).some(k => !har.includes(k)));
        const udenTekst = uden.length ? `${opremsning(uden.map(r => OPGAVER.find(o => o[0] === r)[1]))} er valgt, men ${F} kan ikke åbne ${escapeHtml(opremsning([...new Set(uden.flatMap(r => navne(foelger(r).filter(k => !har.includes(k)))))]))} endnu.` : '';

        // Øverst: hvordan personen kommer ind, eller hvad der mangler
        let top;
        if (ens) top = `<div class="ma-besked"><p><strong>${escapeHtml(ens.username)}</strong> på siden Brugere har samme mail. Er det ${F}?</p>
            <button type="button" class="btn-primary btn-sm" data-kobl="${ens.id}">Ja, det er ${F}</button></div>`;
        else if (manglerMail) top = m.udmeldt ? '' : `<form class="ma-besked" data-mail autocomplete="off"><p>${udenTekst ? `${udenTekst} ` : ''}${F} skal have sin egen mail for at få adgang.</p>
            <label class="am-felt">Mail<input type="email" name="egen" maxlength="150" required value="${escapeHtml(mail)}"></label>
            <button type="submit" class="btn-primary btn-sm">${uden.length ? 'Gem mailen, og giv adgang' : 'Gem mailen'}</button></form>`;
        else if (besked) top = `<div class="ma-besked"><p>${escapeHtml(besked)}.</p></div>`;
        else if (uden.length && !laast && kanGive) top = `<div class="ma-besked"><p>${udenTekst}</p><button type="button" class="btn-primary btn-sm" data-giv>Giv adgang</button></div>`;
        else if (!kanGive) top = '<p class="am-lille">Adgang gives ved at oprette en bruger på siden <a href="admin.html#brugere">Brugere</a>.</p>';
        else if (!har.length) top = `<p class="am-lille">${F} har ikke adgang til klubbens sider. ${m.udmeldt ? '' : 'Et flueben gemmes med det samme.'}</p>`;
        else if (!minside) top = `<p class="am-lille">Logger ind som <strong>${escapeHtml(b.username)}</strong>.</p>`;
        else if (!b.email) top = `<p class="am-lille">Logger ind som <strong>${escapeHtml(b.username)}</strong>. Skriv brugerens mail under <a href="admin.html#brugere">Brugere</a>, så kan ${F} også komme ind fra Min side.</p>`;
        else top = `<p class="am-lille">${b.minside === 'mangler' ? `${F} skal først oprette sig på Min side med <strong>${escapeHtml(b.email)}</strong>. Derefter åbner knappen "Klubbens sider" det, der er valgt her.` : `${F} logger ind på Min side med <strong>${escapeHtml(b.email)}</strong> og trykker "Klubbens sider".`}</p>`;

        // Under "Bestyrelse eller udvalg": hvilke. Det styrer, hvis filer personen kan åbne på Dokumenter
        const udvalgListe = (k) => (k !== 'bestyrelse' || !udvalg ? '' : `<div class="ma-udvalg">
            <p class="am-lille">${udvalg.length ? `Hvilke? ${F} kan se deres filer.` : 'Klubben har ingen udvalg endnu. Opret det første her.'}</p>
            ${udvalg.map(x => `<label class="ma-valg"><input type="checkbox" data-udvalg="${x.id}"${x.medlemmer.some(y => y.id === m.id) ? ' checked' : ''}${m.udmeldt ? ' disabled' : ''}><span>${escapeHtml(x.navn)}</span></label>`).join('')}
            ${m.udmeldt ? '' : `<details class="medlem-svar"${udvalg.length ? '' : ' open'}><summary>Nyt udvalg</summary><form data-nytudvalg autocomplete="off">
                <label class="am-felt">Navn<input type="text" name="navn" maxlength="60" required${udvalg.length ? ' placeholder="fx Ungdomsudvalget"' : ' value="Bestyrelsen"'}></label>
                <button type="submit" class="btn-secondary btn-sm">Opret, og sæt ${F} på</button></form></details>`}</div>`);

        ud.innerHTML = `
            ${top}
            <h3 class="skuffe__afsnit">Opgaver</h3>
            ${opgaveListe(m, (r) => (r === 'holdadmin' ? 'Opretter hold, fordeler spillerne til næste sæson og sender tilbud om plads. ' : '') + (foelger(r).length ? `Åbner ${escapeHtml(opremsning(navne(foelger(r))))}` : 'Åbner ingen sider af sig selv'), false, udvalgListe)}
            ${!kanGive && !manglerMail ? '' : `<h3 class="skuffe__afsnit">${F} kan åbne</h3>
            ${laast ? `<p>${b.page_permissions === null ? 'Alle sider' : escapeHtml(opremsning(navne(har)))}</p><p class="am-lille">${b.er_mig ? 'Det er dig selv. En anden med siden Brugere kan ændre din adgang.' : `${F} kan give andre adgang, så det ændres på siden <a href="admin.html#brugere">Brugere</a>.`}</p>`
        : `<div class="ma-liste ma-liste--sider">${sider.map(s => `<label class="ma-valg"><input type="checkbox" data-side="${escapeHtml(s.key)}"${har.includes(s.key) ? ' checked' : ''}${manglerMail || (m.udmeldt && !har.includes(s.key)) ? ' disabled' : ''}><span>${escapeHtml(s.navn)}</span></label>`).join('')}</div>`}`}
            ${b ? `<details class="medlem-svar"><summary>Mere om loginnet</summary>
                <p class="am-lille">Står som <strong>${escapeHtml(b.username)}</strong> på siden <a href="admin.html#brugere">Brugere</a>, hvor det også kan slettes.</p>
                <button type="button" class="btn-secondary btn-sm" data-fjern>Det er en anden end ${F}</button></details>`
        : ledige.length && !ens && !m.udmeldt ? `<details class="medlem-svar"><summary>${F} har allerede et login til klubben</summary>
                <label class="am-felt">Hvilket?<select data-bruger>${ledige.map(x => `<option value="${x.id}">${escapeHtml(x.username)}</option>`).join('')}</select><small>Adgangen ændres ikke, men kan derefter rettes her.</small></label>
                <button type="button" class="btn-secondary btn-sm" data-kobl>Det er ${F}</button></details>` : ''}`;

        // Et valg på serveren. Deler medlemmet mail med en anden voksen, spørges der først
        const saet = async (valg) => {
            let r;
            try { r = await api.saetMedlemAdgang(m.id, valg); } catch (e) {
                const deles = e.body && e.body.delesMed;
                if (!deles) throw e;
                if (await confirmDialog(`Er ${e.body.mail} kun ${m.fornavn}s mail?`, `Den står også ved ${opremsning(deles)}. Alle, der kan logge ind på Min side med mailen, får adgangen.`, { okText: `Ja, det er ${m.fornavn}s` })) return saet({ ...valg, egenMail: true });
                if (!valg.rolle) return '';
                await api.gemMedlemRoller(m.id, [...m.roller.filter(x => x !== valg.rolle), valg.rolle]);   // opgaven uden adgang
                window.AdminUI.kvittering('Opgaven er gemt uden adgang');
                return '';
            }
            const kan = navne(valg.rolle ? foelger(valg.rolle) : valg.side ? [valg.side] : uden.flatMap(foelger));
            const adgang = !laast && kan.length && !r.mangler;
            window.AdminUI.kvittering(!adgang ? 'Gemt' : valg.til === false ? 'Gemt. Adgangen er fjernet' : `Gemt. ${m.fornavn} kan nu åbne ${opremsning([...new Set(kan)])}`);
            return r.mangler && !['mail', 'bruger'].includes(r.mangler.slags) ? r.mangler.tekst : '';
        };
        ud.onchange = (e) => {
            const { rolle, side, udvalg: valgt } = e.target.dataset;
            if (valgt) goer(async () => { await api.saetUdvalgMedlem(Number(valgt), m.id, e.target.checked); window.AdminUI.kvittering('Gemt'); }, `[data-udvalg="${valgt}"]`);
            else if (rolle) goer(() => saet({ rolle, til: e.target.checked }), `[data-rolle="${rolle}"]`);
            else if (side) goer(() => saet({ side, til: e.target.checked }), `[data-side="${side}"]`);
        };
        ud.onclick = async (e) => {
            const k = e.target.closest('button');
            if (!k) return;
            if ('giv' in k.dataset) goer(() => saet({ opgaver: true }));
            else if ('kobl' in k.dataset) {
                const id = Number(k.dataset.kobl || ud.querySelector('[data-bruger]').value);
                goer(async () => { await api.koblMedlemBruger(m.id, id); window.AdminUI.kvittering('Gemt'); });
            } else if ('fjern' in k.dataset) {
                if (!await confirmDialog(`Er ${b.username} en anden end ${navnAf(m)}?`, `${b.username} beholder sin adgang, men hører ikke længere til medlemmet.`, { okText: 'Ja, en anden' })) return;
                goer(async () => { await api.koblMedlemBruger(m.id, null); window.AdminUI.kvittering('Gemt'); });
            }
        };
        const nytUdvalg = ud.querySelector('[data-nytudvalg]');
        if (nytUdvalg) nytUdvalg.addEventListener('submit', (e) => {
            e.preventDefault();
            const navn = nytUdvalg.elements.navn.value.trim();
            goer(async () => {
                const { id } = await api.gemUdvalg(null, navn);
                await api.saetUdvalgMedlem(id, m.id, true);
                window.AdminUI.kvittering(`${navn} er oprettet`);
            });
        });
        const mailForm = ud.querySelector('[data-mail]');
        if (mailForm) mailForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const egen = mailForm.elements.egen.value.trim();
            goer(() => saet({ opgaver: true, mail: egen }));
        });
    }

    // Et udmeldt eller slettet medlem kan stadig være fx formand: klubben vælger selv
    async function efterUdmeldt(m) {
        if (!m.bruger) return;
        if (!m.bruger.adgang) {   // uden sider er loginnet til ingen nytte
            if (styrer()) await api.sletKlubBruger(m.bruger.id).catch(() => {});
            return;
        }
        if (!styrer()) return showMessage(`${m.fornavn} kan stadig logge ind`, `Brugeren ${m.bruger.navn} har stadig adgang til klubbens sider. Bed den, der har siden Brugere, om at slette den, hvis den ikke skal bruges mere.`);
        if (!await confirmDialog(`Skal ${m.fornavn} stadig kunne logge ind på klubbens sider?`, `Brugeren ${m.bruger.navn} har stadig sin adgang.`, { okText: 'Slet login', cancelText: 'Behold login', danger: true })) return;
        try {
            await api.sletKlubBruger(m.bruger.id);
            window.AdminUI.kvittering('Loginnet er slettet');
        } catch (e) { showMessage('Loginnet blev ikke slettet', e.message); }
    }

    window.MedlemAdgang = { vis, efterUdmeldt };
})();
