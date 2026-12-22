/* Klik, valg og indtastning på knapper og felter, som siderne tegner som tekst.
 *
 *   <button data-klik="gemBane(3, 'navn', this)">      i stedet for onclick="…"
 *   <select data-skift="…">   onchange       <input data-tast="…">   oninput
 *   <details data-fold="…">  ontoggle
 *   <img data-billedfejl="skjul">            skjul | fjern | usynlig, når billedet mangler
 *
 * Hvorfor ikke onclick? Så skulle siden tillade kode i selve HTML'en, og det er den
 * dør, fremmed kode kommer ind ad (nginx-app-csp.conf). Teksten her køres ikke som
 * kode: den må kun være kald til sidens egne funktioner med simple værdier —
 * tal, 'tekst', true/false/null/undefined, [1, 2], this og this.<felt> — adskilt af ; og evt.
 * "return false" til sidst. Alt andet afvises med en fejl i konsollen.
 */
(function (rod) {
    'use strict';

    const VAERDI = /^(?:(-?\d+(?:\.\d+)?|Infinity)|'([^']*)'|(true|false|null|undefined)|this((?:\.[A-Za-z_][\w]*)*))$/;

    // Små ting, der ikke er værd at have en funktion på hver side til
    const FAELLES = {
        fjernElement: (id) => { const e = document.getElementById(id); if (e) e.remove(); },
        markerTekst: (felt) => felt.select(),
        kunTal: (felt) => { felt.value = felt.value.replace(/[^0-9]/g, ''); },
        slipFokus: (felt) => felt.blur(),
        lukDetails: (el) => { el.closest('details').open = false; },
        fjernRaekke: (el) => el.closest('tr').remove(),
    };

    // Deler ved tegnet uden for '…', (…) og […]
    function del(tekst, tegn) {
        const ud = [];
        let start = 0, dybde = 0, citat = false;
        for (let i = 0; i < tekst.length; i++) {
            const c = tekst[i];
            if (c === "'") citat = !citat;
            else if (citat) continue;
            else if (c === '(' || c === '[') dybde++;
            else if (c === ')' || c === ']') dybde--;
            else if (c === tegn && dybde === 0) { ud.push(tekst.slice(start, i)); start = i + 1; }
        }
        ud.push(tekst.slice(start));
        return ud.map(s => s.trim()).filter(Boolean);
    }

    function vaerdi(tekst, el) {
        if (/^\[.*\]$/s.test(tekst)) return del(tekst.slice(1, -1), ',').map(t => vaerdi(t, el));
        const m = VAERDI.exec(tekst);
        if (!m) throw new Error(`værdien ${tekst} kan ikke bruges`);
        if (m[1] !== undefined) return Number(m[1]);
        if (m[2] !== undefined) return m[2];
        if (m[3] !== undefined) return { true: true, false: false, null: null, undefined: undefined }[m[3]];
        return m[4].split('.').filter(Boolean).reduce((o, felt) => o[felt], el);
    }

    // Kun sidens egne funktioner — aldrig browserens (fetch, open, setTimeout …)
    function funktion(navn) {
        if (Object.prototype.hasOwnProperty.call(FAELLES, navn)) return FAELLES[navn];
        const f = Object.prototype.hasOwnProperty.call(rod, navn) ? rod[navn] : undefined;
        if (typeof f !== 'function' || /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f))) {
            throw new Error(`${navn} er ikke en af sidens funktioner`);
        }
        return f;
    }

    /** Teksten som liste: [{ navn, vaerdier: [tekst] }] eller { stop: true } */
    function laes(tekst) {
        return del(tekst, ';').map(s => {
            if (s === 'return false') return { stop: true };
            const m = /^([A-Za-z_]\w*)\((.*)\)$/s.exec(s);
            if (!m) throw new Error(`kan ikke læse: ${s}`);
            return { navn: m[1], vaerdier: del(m[2], ',') };
        });
    }

    function koer(tekst, el, haendelse) {
        for (const k of laes(tekst)) {
            if (k.stop) { haendelse.preventDefault(); return; }
            funktion(k.navn)(...k.vaerdier.map(v => vaerdi(v, el)));
        }
    }

    function lyt(type, attribut, { kunMaal = false } = {}) {
        document.addEventListener(type, (e) => {
            // Indefra og ud, som browseren selv gør med onclick. "toggle" og "error"
            // bobler ikke: de gælder kun elementet selv og fanges på vejen ned
            const vej = kunMaal ? [e.target] : e.composedPath();
            for (const el of vej) {
                if (!el.getAttribute) continue;
                const tekst = el.getAttribute(attribut);
                if (!tekst) continue;
                try { koer(tekst, el, e); } catch (fejl) { console.error(`${attribut}="${tekst}":`, fejl); }
            }
        }, kunMaal);
    }

    if (typeof document !== 'undefined') {
        lyt('click', 'data-klik');
        lyt('change', 'data-skift');
        lyt('input', 'data-tast');
        lyt('toggle', 'data-fold', { kunMaal: true });
        document.addEventListener('error', (e) => {
            const el = e.target;
            const hvad = el && el.getAttribute && el.getAttribute('data-billedfejl');
            if (hvad === 'skjul') el.style.display = 'none';
            else if (hvad === 'usynlig') el.style.visibility = 'hidden';
            else if (hvad === 'fjern') el.remove();
        }, true);
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { laes, vaerdi, FAELLES };
})(typeof window !== 'undefined' ? window : globalThis);
