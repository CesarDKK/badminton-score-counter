/* Login med Google eller Microsoft (serveren: backend/routes/eksternLogin.js).
 * Bruges af klubbens login (club-login.html), Min side og Indstillinger.
 *
 *   EksternLogin.udbydere()                → ['google', 'microsoft'] — dem, serveren har nøgler til
 *   EksternLogin.knapper(holder, til, ...) → tegner "Fortsæt med ..."-knapper
 *   EksternLogin.svar()                    → { token } | { fejl } | null, læst fra adressens #-del
 *
 * Svaret står efter # i adressen, så det ikke sendes til nogen server, og
 * fjernes fra adresselinjen med det samme. */
(function () {
    const NAVNE = { google: 'Google', microsoft: 'Microsoft' };
    const FEJL = {
        udloebet: 'Det tog for lang tid. Prøv igen.',
        afbrudt: 'Du blev ikke logget ind. Prøv igen.',
        'ikke-bekraeftet': 'Kontoens mail er ikke bekræftet, så den kan ikke bruges her. Log ind med mail og adgangskode i stedet.',
        'ikke-koblet': 'Den konto er ikke koblet til en bruger her. Log ind med brugernavn og adgangskode, og kobl kontoen på under Indstillinger og Adgangskode.',
        'skift-kode': 'Du har en midlertidig adgangskode. Log ind med den først, og vælg din egen.',
        optaget: 'Den konto er allerede koblet til en anden bruger i klubben.',
        fejl: 'Det lykkedes ikke. Prøv igen om lidt.'
    };
    const tekst = (kode) => FEJL[kode] || FEJL.fejl;

    async function udbydere() {
        try {
            const mode = await (await fetch('/api/mode', { cache: 'no-store' })).json();
            return (mode.eksternLogin || []).filter(u => NAVNE[u]);
        } catch {
            return [];
        }
    }

    // Beder serveren om adressen hos udbyderen og går derhen
    async function start(u, til, headers) {
        const r = await fetch(`/api/${u}/start`, {
            method: 'POST', cache: 'no-store',
            headers: { 'Content-Type': 'application/json', ...(headers || {}) },
            body: JSON.stringify({ til })
        });
        const json = await r.json().catch(() => ({}));
        if (!r.ok || !json.url) throw new Error(json.error || FEJL.fejl);
        window.location.href = json.url;
    }

    // Tegner én knap pr. udbyder i holder. visFejl(tekst) kaldes, hvis det går galt.
    function knapper(holder, liste, til, visFejl) {
        holder.textContent = '';
        for (const u of liste) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn-secondary btn-block ekstern-knap';
            b.dataset.udbyder = u;
            b.textContent = `Fortsæt med ${NAVNE[u]}`;
            b.addEventListener('click', async () => {
                b.disabled = true;
                try { await start(u, til); } catch (e) { b.disabled = false; visFejl(e.message); }
            });
            holder.appendChild(b);
        }
        holder.hidden = !liste.length;
    }

    function svar() {
        const m = /^#(google|microsoft|loginfejl)=([A-Za-z0-9._-]+)$/.exec(window.location.hash);
        if (!m) return null;
        history.replaceState(null, '', window.location.pathname + window.location.search);
        return m[1] === 'loginfejl' ? { fejl: tekst(m[2]) } : { token: m[2], udbyder: m[1] };
    }

    window.EksternLogin = { NAVNE, tekst, udbydere, start, knapper, svar };
})();
