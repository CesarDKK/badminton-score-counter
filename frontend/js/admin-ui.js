/* Små fælles dele til klubbens admin (admin.html, sponsor.html,
 * settings.html): skuffen, der glider ind fra højre, kvitteringen "Gemt" og
 * fanerne. Udseendet ligger i admin-menu.css.
 *
 *   AdminUI.aabnSkuffe(el, { vedLuk })   el = <aside class="skuffe" aria-hidden="true">
 *     { form }                           spørg, før det skrevne i formularen går tabt
 *     { form, felter: ['emne'] }         … men kun for de felter
 *   AdminUI.lukSkuffe(el)                også Escape og en knap med data-luk
 *   AdminUI.maaForlade()                 → false, når brugeren vil blive ved det ugemte
 *   AdminUI.skift()                      som maaForlade, og lukker skuffen: før en ny fyldes
 *   AdminUI.husk()                       det, der står i formularen nu, regnes for gemt
 *   AdminUI.ugemt()                      står der noget i formularen, som ikke er gemt?
 *   AdminUI.kvittering('Gemt')           forsvinder selv; fejl vises som dialog af siden
 *   AdminUI.kvittering('Betalt', { fortryd: fn })   med en knap, der fortryder
 *   <details class="am-mere">            menuen "Mere": lukker selv, når der vælges
 *   AdminUI.vaelgFane(nav, 'noegle')     <div class="am-faner"><button data-fane="noegle">
 *
 * Banens skuffe på Oversigt (admin-oversigt.js) har sin egen åbn/luk, fordi den
 * spørger om ugemte ændringer.
 */
(function () {
    'use strict';

    let aaben = null;      // { el, fokus, vedLuk, form, felter, foer }

    // Det, der står i skuffens formular: sammenlignes, før skuffen lukkes
    const stand = (a) => (a && a.form ? JSON.stringify([...a.form.querySelectorAll('input, select, textarea')]
        .filter(f => !a.felter || a.felter.includes(f.name)).map(f => (f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.value))) : '');
    const husk = () => { if (aaben) aaben.foer = stand(aaben); };
    const ugemt = () => !!(aaben && aaben.form && stand(aaben) !== aaben.foer);

    async function maaForlade() {
        if (!ugemt()) return true;
        const denne = aaben;
        if (!await window.BadmintonUtils.confirmDialog('Luk uden at gemme?', 'Det, du har skrevet, er ikke gemt endnu.', { okText: 'Luk uden at gemme', cancelText: 'Bliv her' })) return false;
        if (aaben === denne) husk();
        return true;
    }
    // Før en skuffe fyldes: den gamle lukkes helt først, så dens vedLuk ikke rydder op i den nye
    async function skift() {
        if (!await maaForlade()) return false;
        lukSkuffe();
        return true;
    }
    async function brugerLuk() {
        const el = aaben && aaben.el;
        if (await maaForlade()) lukSkuffe(el);
    }

    function aabnSkuffe(el, { vedLuk = null, form = null, felter = null } = {}) {
        const fokus = aaben && aaben.el === el ? aaben.fokus : document.activeElement;
        if (aaben && aaben.el !== el) lukSkuffe(aaben.el);
        const ny = !aaben;
        aaben = { el, fokus, vedLuk, form, felter };
        husk();
        el.classList.add('skuffe--aaben');
        el.setAttribute('aria-hidden', 'false');
        if (!ny) return;
        el.scrollTop = 0;
        const luk = el.querySelector('[data-luk]');
        if (luk) luk.focus({ preventScroll: true });
    }

    function lukSkuffe(el) {
        if (!aaben || (el && aaben.el !== el)) return;
        const { el: e, fokus, vedLuk } = aaben;
        aaben = null;
        e.classList.remove('skuffe--aaben');
        e.setAttribute('aria-hidden', 'true');
        if (e.contains(document.activeElement) && fokus && fokus.isConnected) fokus.focus({ preventScroll: true });
        if (vedLuk) vedLuk();
    }

    document.addEventListener('click', (e) => {
        if (aaben && e.target.closest && e.target.closest('[data-luk]') && aaben.el.contains(e.target)) brugerLuk();
    });
    // Et link væk fra siden (fx i menuen), mens noget ikke er gemt
    document.addEventListener('click', async (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a || a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || /^(tel|mailto):/.test(a.getAttribute('href')) || !ugemt()) return;
        e.preventDefault();
        e.stopPropagation();
        if (await maaForlade()) location.href = a.href;
    }, true);

    // Et felt, der skal rettes, kan ligge i et foldet afsnit: fold det ud, så det kan ses
    document.addEventListener('invalid', (e) => {
        for (let d = e.target.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    }, true);

    // ── Menuen "Mere" ──
    const lukMere = (undtagen) => document.querySelectorAll('details.am-mere[open]').forEach(d => { if (d !== undtagen) d.open = false; });
    document.addEventListener('click', (e) => {
        const d = e.target.closest && e.target.closest('details.am-mere');
        lukMere(d && !e.target.closest('.am-mere__liste') ? d : null);
    });
    document.addEventListener('toggle', (e) => {
        const d = e.target;
        if (!d.matches || !d.matches('details.am-mere') || !d.open) return;
        // Er der ikke plads til højre, åbner den mod venstre
        d.classList.remove('am-mere--venstre');
        const r = d.querySelector('.am-mere__liste').getBoundingClientRect();
        if (r.right > document.documentElement.clientWidth - 8) d.classList.add('am-mere--venstre');
    }, true);
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const mere = document.querySelector('details.am-mere[open]');
        if (mere) { mere.open = false; mere.querySelector('summary').focus(); return; }
        if (!aaben) return;
        // En dialog oven på skuffen: den hører tasten til
        if (['messageOverlay', 'confirmOverlay', 'logoModal'].some(id => {
            const o = document.getElementById(id);
            return o && getComputedStyle(o).display !== 'none';
        })) return;
        brugerLuk();
    });

    let kvitTimer = null;
    function kvittering(tekst, { fortryd = null } = {}) {
        let el = document.getElementById('amKvittering');
        if (!el) {
            el = document.createElement('div');
            el.id = 'amKvittering';
            el.className = 'am-kvittering';
            el.setAttribute('role', 'status');
            document.body.append(el);
        }
        el.textContent = tekst;
        if (fortryd) {
            const k = document.createElement('button');
            k.type = 'button';
            k.className = 'btn-secondary btn-sm';
            k.textContent = 'Fortryd';
            k.addEventListener('click', () => { el.classList.remove('am-kvittering--vis'); fortryd(); }, { once: true });
            el.append(k);
        }
        el.classList.add('am-kvittering--vis');
        clearTimeout(kvitTimer);
        kvitTimer = setTimeout(() => el.classList.remove('am-kvittering--vis'), fortryd ? 9000 : 3500);
    }

    function vaelgFane(nav, noegle) {
        nav.querySelectorAll('[data-fane]').forEach(k => {
            k.setAttribute('aria-pressed', String(k.dataset.fane === noegle));
        });
    }

    window.AdminUI = { aabnSkuffe, lukSkuffe, maaForlade, ugemt, skift, husk, kvittering, vaelgFane, aabenSkuffe: () => (aaben ? aaben.el : null) };
})();
