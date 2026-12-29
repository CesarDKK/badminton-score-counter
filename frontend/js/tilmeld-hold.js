// "Hvem skal på holdet?": ét kort, hvor man vælger, hvem i familien der skal tilmeldes
// (eller på venteliste), ser prisen og siger ja. Bruges af Min side (minside.js) og af
// holdoversigten (hold-oversigt.js), så man bliver på den side, man står på.
// Siden skal have <dialog id="msDialog">. Er der kun én at vælge i familien, vises ingen liste.
(() => {
    const { escapeHtml } = window.BadmintonUtils;
    const el = (id) => document.getElementById(id);
    const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
    const paaHoldet = (m, h) => m.hold.find(x => x.id === h.id);
    const kan = (medlemmer, h) => medlemmer.filter(m => !paaHoldet(m, h));
    const pris = (m, h) => m.betaling && m.betaling.tilbud[h.id];

    // Det, man siger ja til. m er tom, til der er valgt en
    function vilkaar(m, h) {
        const t = m && pris(m, h);
        const gratis = t && t.betal === 0 ? `${m.fornavn} er fritaget for kontingent, så det er gratis.` : '';
        const rabat = t && t.betal && t.betal < t.fuld ? ` ${kr(t.fuld - t.betal)} i rabat for flere hold er trukket fra.` : '';
        return h.fuldt
            ? ['Holdet er fuldt lige nu. Klubben giver besked, når der er en plads.',
                gratis || (t ? `Det koster først noget, når ${m.fornavn} får pladsen: ${kr(t.betal)} for hele sæsonen.${rabat}` : '')]
            : [gratis || (t ? `Det koster ${kr(t.betal)} for hele sæsonen.${rabat} Du kan betale bagefter på Min side.` : '')];
    }

    // Teksten bagefter
    const kvittering = (m, h, status) => (status === 'plads'
        ? `${m.fornavn} er tilmeldt ${h.navn}.${pris(m, h) && pris(m, h).betal ? ' Kontingentet står under "Skal betales" på Min side.' : ''}`
        : `${m.fornavn} står på ventelisten til ${h.navn}. Klubben giver besked, når der er en plads.`);

    // send(medlem) tilmelder og svarer { status }. En fejl vises i kortet, så man kan prøve igen;
    // en "stille" fejl (logget ud) lukker det. → { medlem, status }, eller null ved Fortryd
    function spoerg(h, medlemmer, send) {
        const d = el('msDialog'), ja = el('msDialogJa'), nej = el('msDialogNej');
        const mulige = kan(medlemmer, h);
        let valgt = mulige.length === 1 ? mulige[0] : null;
        let svar = null, venter = false;
        const tid = (h.tidLinjer || []).map(l => `${l.dage} ${l.kl}`).join(', ');
        const liste = medlemmer.length > 1;
        el('msDialogTitel').textContent = liste ? `Hvem skal på ${h.fuldt ? 'venteliste til ' : ''}${h.navn}?`
            : h.fuldt ? `Skriv ${valgt.fornavn} på venteliste til ${h.navn}?` : `Tilmeld ${valgt.fornavn} til ${h.navn}?`;
        el('msDialogTekst').innerHTML = `${tid ? `<p>${escapeHtml(tid)}</p>` : ''}
            ${liste ? `<div class="ms-hvem" role="radiogroup" aria-labelledby="msDialogTitel">${medlemmer.map(m => {
        const paa = paaHoldet(m, h);
        const under = paa ? (paa.status === 'venteliste' ? 'Står på ventelisten' : 'Går på holdet') : m.aldersgruppe || '';
        return `<label><input type="radio" name="hvem" value="${m.id}"${paa ? ' disabled' : ''}${m === valgt ? ' checked' : ''}>
                <span>${escapeHtml(`${m.fornavn} ${m.efternavn}`.trim())}${under ? `<small>${escapeHtml(under)}</small>` : ''}</span></label>`;
    }).join('')}</div>` : ''}<div class="ms-hvem__vilkaar" aria-live="polite"></div><p class="ms-hvem__fejl" role="alert" hidden></p>`;
        const fejl = d.querySelector('.ms-hvem__fejl');
        const tegn = () => {
            d.querySelector('.ms-hvem__vilkaar').innerHTML = vilkaar(valgt, h).filter(Boolean).map(t => `<p>${escapeHtml(t)}</p>`).join('');
            ja.textContent = !valgt ? 'Vælg en på listen' : h.fuldt ? `Skriv ${valgt.fornavn} på venteliste` : `Tilmeld ${valgt.fornavn}`;
            ja.disabled = !valgt || venter;
            nej.disabled = venter;
            for (const i of d.querySelectorAll('[name="hvem"]')) if (!paaHoldet(medlemmer.find(m => m.id === Number(i.value)), h)) i.disabled = venter;
        };
        tegn();
        return new Promise(resolve => {
            el('msDialogTekst').onchange = (e) => {
                if (e.target.name !== 'hvem') return;
                valgt = medlemmer.find(m => m.id === Number(e.target.value));
                fejl.hidden = true;
                tegn();
            };
            ja.onclick = async () => {
                if (venter || !valgt) return;
                venter = true;
                fejl.hidden = true;
                tegn();
                try {
                    svar = { medlem: valgt, status: (await send(valgt)).status };
                    d.close();
                } catch (e) {
                    if (e.stille) return d.close();
                    fejl.textContent = e.message;
                    fejl.hidden = false;
                } finally {
                    venter = false;
                    tegn();
                }
            };
            nej.onclick = () => d.close();
            d.oncancel = (e) => { if (venter) e.preventDefault(); };
            d.onclose = () => {
                ja.disabled = nej.disabled = false;
                d.oncancel = el('msDialogTekst').onchange = null;
                resolve(svar);
            };
            d.showModal();
        });
    }

    // ── Fra en åben side (holdoversigten): tilmeld uden at forlade den ──
    // I en ramme på klubbens egen hjemmeside bruges loginnet aldrig
    const NOEGLE = 'minsideToken';   // Min sides login (minside.js)
    const token = () => { try { return window.self === window.top ? localStorage.getItem(NOEGLE) : null; } catch { return null; } };
    const loggetInd = () => !!token();

    async function kald(sti, body) {
        let svar;
        try {
            svar = await fetch('/api/minside' + sti, {
                method: body ? 'POST' : 'GET', cache: 'no-store',
                headers: { Authorization: 'Bearer ' + token(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
                body: body ? JSON.stringify(body) : undefined
            });
        } catch {
            throw new Error('Der er ingen forbindelse lige nu. Prøv igen.');
        }
        const json = await svar.json().catch(() => ({}));
        if (svar.status === 401 && json.loginKraeves) {
            try { localStorage.removeItem(NOEGLE); } catch { /* Min side spørger selv om login */ }
            throw Object.assign(new Error('Log ind igen'), { stille: true });
        }
        if (!svar.ok) throw new Error(json.error || 'Noget gik galt. Prøv igen.');
        return json;
    }

    // Kald den kun, når loggetInd(). minsideLink: minside.html?hold=<navn>, som tager over, når
    // loginnet er udløbet, eller der ingen er at vælge (dér kan de tilføjes).
    // → teksten bagefter, eller null ved Fortryd. Kaster en fejl, der kan vises
    let iGang = false;
    async function herfra(holdNavn, minsideLink) {
        if (iGang) return null;
        iGang = true;
        let loggetUd = false;
        try {
            const mig = await kald('/');
            const hit = mig.hold.filter(h => h.navn === holdNavn);
            if (!mig.mig.navn || hit.length !== 1 || !kan(mig.medlemmer, hit[0]).length) { location.href = minsideLink; return null; }
            const svar = await spoerg(hit[0], mig.medlemmer, (m) => kald(`/hold/${hit[0].id}/tilmeld`, { medlem_id: m.id })
                .catch(e => { loggetUd = !!e.stille; throw e; }));
            if (loggetUd) location.href = minsideLink;
            return svar && kvittering(svar.medlem, hit[0], svar.status);
        } catch (e) {
            if (!e.stille) throw e;
            location.href = minsideLink;
            return null;
        } finally {
            iGang = false;
        }
    }

    window.TilmeldHold = { spoerg, kan, kvittering, loggetInd, herfra };
})();
