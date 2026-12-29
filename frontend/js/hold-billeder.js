// Billeder på holdets side: afsnittet, som både klubben (js/holdside-admin.js på
// Træningshold) og træneren (Fremmøde, kun egne hold) bruger. Viser, hvem der har sagt
// nej til billeder, og lægger billeder op og sletter dem. Serveren: backend/routes/holdside.js.
//
//   HoldBilleder.vis(rod, hold)   tegner afsnittet i rod; hold er svaret fra getHoldside
//   HoldBilleder.aabn(holdId)     skuffen med kun billederne (Fremmøde)
//   HoldBilleder.mindre(fil)      gør et billede fra telefonen mindre, før det sendes
(function () {
    'use strict';
    const api = window.BadmintonAPI;
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;

    let rod = null, hold = null, optaget = false, skuffe = null;
    const el = (id) => rod.querySelector('#' + id);

    // Billeder fra telefonen fylder meget: gør dem mindre, før de sendes, så det går
    // hurtigt i hallen. Kan browseren ikke læse filen, sendes den, som den er.
    async function mindre(fil) {
        try {
            const b = await createImageBitmap(fil, { imageOrientation: 'from-image' });
            const f = Math.min(1, 2000 / Math.max(b.width, b.height));
            if (f === 1 && fil.size < 2e6) return fil;
            const c = document.createElement('canvas');
            c.width = Math.round(b.width * f);
            c.height = Math.round(b.height * f);
            const x = c.getContext('2d');
            x.fillStyle = '#fff';
            x.fillRect(0, 0, c.width, c.height);
            x.drawImage(b, 0, 0, c.width, c.height);
            return await new Promise((ok) => c.toBlob((r) => ok(r || fil), 'image/jpeg', 0.88));
        } catch { return fil; }
    }

    function vis(nyRod, nytHold) {
        rod = nyRod;
        hold = nytHold;
        rod.classList.add('hs-afsnit');
        rod.innerHTML = `
            ${hold.nejTilBilleder.length ? `<p class="hs-nej" id="hsNej"><strong>Har sagt nej til billeder:</strong> ${escapeHtml(hold.nejTilBilleder.join(', '))}. De må ikke være med på billederne.</p>` : ''}
            <div class="hs-billeder" id="hsBilleder"></div>
            <p class="am-lille" id="hsAntal" role="status"></p>
            <label class="btn-secondary hs-vaelg" id="hsVaelg">Tilføj billeder<input type="file" id="hsFil" accept="image/jpeg,image/png,image/webp" multiple></label>
            <p class="am-lille">Vælg billeder af selve træningen. Skal et billede vise ét barn tæt på, så spørg familien først.</p>`;
        el('hsFil').addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; hentOp(f); });
        el('hsBilleder').addEventListener('click', (e) => { const k = e.target.closest('[data-slet]'); if (k) slet(Number(k.dataset.slet)); });
        tegn();
    }

    function tegn() {
        const n = hold.billeder.length;
        el('hsBilleder').innerHTML = hold.billeder.map((b, i) => `
            <div class="hs-billede"><img src="${escapeHtml(b.url)}" alt="Billede ${i + 1}" loading="lazy">
                <button type="button" class="btn-secondary btn-sm" data-slet="${b.id}" aria-label="Slet billede ${i + 1}">Slet</button></div>`).join('');
        el('hsVaelg').hidden = n >= hold.maks;
        el('hsAntal').textContent = n ? `${n} af højst ${hold.maks} billeder. Det første står øverst på siden.` : 'Der er ingen billeder endnu.';
    }

    async function hentOp(filer) {
        if (optaget || !filer.length) return;
        optaget = true;
        const h = hold;
        const plads = h.maks - h.billeder.length;
        const valgte = filer.slice(0, plads);
        const fejlede = [];
        for (let i = 0; i < valgte.length; i++) {
            if (hold === h) el('hsAntal').textContent = valgte.length > 1 ? `Henter billede ${i + 1} af ${valgte.length} op …` : 'Henter billedet op …';
            try { h.billeder.push(await api.sendHoldbillede(h.id, await mindre(valgte[i]))); } catch (e) { fejlede.push(e.message); }
        }
        optaget = false;
        if (hold === h) tegn();
        if (fejlede.length) showMessage(fejlede.length === valgte.length ? 'Billedet blev ikke gemt' : 'Ikke alle billeder blev gemt', [...new Set(fejlede)].join('. '));
        else if (filer.length > plads) showMessage('Der var ikke plads til alle', `Der kan højst være ${h.maks} billeder på et hold.`);
        else window.AdminUI.kvittering(valgte.length > 1 ? `${valgte.length} billeder er lagt på holdets side` : 'Billedet er lagt på holdets side');
    }

    async function slet(id) {
        if (optaget || !await confirmDialog('Slet billedet?', 'Det forsvinder fra holdets side med det samme og kan ikke hentes tilbage.', { okText: 'Slet billede', danger: true })) return;
        optaget = true;
        const h = hold;
        try {
            await api.sletHoldbillede(id);
            h.billeder = h.billeder.filter(b => b.id !== id);
            if (hold === h) tegn();
            window.AdminUI.kvittering('Slettet');
        } catch (e) { showMessage('Billedet blev ikke slettet', e.message); }
        optaget = false;
    }

    // ── Trænerens skuffe ──

    function hentSkuffe() {
        if (skuffe) return skuffe;
        skuffe = document.createElement('aside');
        skuffe.className = 'skuffe';
        skuffe.id = 'hbSkuffe';
        skuffe.setAttribute('role', 'dialog');
        skuffe.setAttribute('aria-labelledby', 'hbTitel');
        skuffe.setAttribute('aria-hidden', 'true');
        skuffe.innerHTML = `
            <div class="skuffe__top">
                <h2 id="hbTitel">Billeder fra træningen</h2>
                <button type="button" class="btn-secondary btn-sm" data-luk aria-label="Luk">&times;</button>
            </div>
            <p class="am-lille"><strong id="hbNavn"></strong> · Billederne vises på holdets side, som alle kan se. <a id="hbSe" target="_blank" rel="noopener">Se siden</a></p>
            <div id="hbIndhold"></div>`;
        document.querySelector('.am').append(skuffe);
        return skuffe;
    }

    async function aabn(holdId) {
        if (!await window.AdminUI.skift()) return;
        let h;
        try { h = await api.getHoldside(holdId); } catch (e) { return showMessage('Billederne kunne ikke hentes', e.message); }
        const s = hentSkuffe();
        s.querySelector('#hbNavn').textContent = h.navn;
        s.querySelector('#hbSe').href = `hold.html?hold=${encodeURIComponent(h.navn)}`;
        vis(s.querySelector('#hbIndhold'), h);
        window.AdminUI.aabnSkuffe(s);
    }

    window.HoldBilleder = { vis, aabn, mindre };
})();
