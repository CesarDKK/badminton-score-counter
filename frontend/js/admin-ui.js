/* Små fælles dele til klubbens admin (admin.html, player-info.html, sponsor.html,
 * settings.html): skuffen, der glider ind fra højre, kvitteringen "Gemt" og
 * fanerne. Udseendet ligger i admin-menu.css.
 *
 *   AdminUI.aabnSkuffe(el, { vedLuk })   el = <aside class="skuffe" aria-hidden="true">
 *   AdminUI.lukSkuffe(el)                også Escape og en knap med data-luk
 *   AdminUI.kvittering('Gemt')           forsvinder selv; fejl vises som dialog af siden
 *   AdminUI.vaelgFane(nav, 'noegle')     <div class="am-faner"><button data-fane="noegle">
 *
 * Banens skuffe på Oversigt (admin-oversigt.js) har sin egen åbn/luk, fordi den
 * spørger om ugemte ændringer.
 */
(function () {
    'use strict';

    let aaben = null;      // { el, fokus, vedLuk }

    function aabnSkuffe(el, { vedLuk = null } = {}) {
        const fokus = aaben && aaben.el === el ? aaben.fokus : document.activeElement;
        if (aaben && aaben.el !== el) lukSkuffe(aaben.el);
        const ny = !aaben;
        aaben = { el, fokus, vedLuk };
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
        if (aaben && e.target.closest && e.target.closest('[data-luk]') && aaben.el.contains(e.target)) lukSkuffe(aaben.el);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !aaben) return;
        // En dialog oven på skuffen: den hører tasten til
        if (['messageOverlay', 'confirmOverlay', 'logoModal'].some(id => {
            const o = document.getElementById(id);
            return o && getComputedStyle(o).display !== 'none';
        })) return;
        lukSkuffe(aaben.el);
    });

    let kvitTimer = null;
    function kvittering(tekst) {
        let el = document.getElementById('amKvittering');
        if (!el) {
            el = document.createElement('div');
            el.id = 'amKvittering';
            el.className = 'am-kvittering';
            el.setAttribute('role', 'status');
            document.body.append(el);
        }
        el.textContent = tekst;
        el.classList.add('am-kvittering--vis');
        clearTimeout(kvitTimer);
        kvitTimer = setTimeout(() => el.classList.remove('am-kvittering--vis'), 3500);
    }

    function vaelgFane(nav, noegle) {
        nav.querySelectorAll('[data-fane]').forEach(k => {
            k.setAttribute('aria-pressed', String(k.dataset.fane === noegle));
        });
    }

    window.AdminUI = { aabnSkuffe, lukSkuffe, kvittering, vaelgFane, aabenSkuffe: () => (aaben ? aaben.el : null) };
})();
