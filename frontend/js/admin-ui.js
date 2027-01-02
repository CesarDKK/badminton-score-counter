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
 *   <form id="x" data-vogt>              en formular på selve siden (ikke i en skuffe), som vogtes
 *   AdminUI.tegnMed(() => rod.innerHTML = …)   tegn siden igen uden at miste det skrevne i vogtede formularer
 *   AdminUI.naar(utc, { kort })          "2. jan. kl. 14.05" i dansk tid
 *   AdminUI.maaSkifte()                  → false, når brugeren vil blive ved det ugemte på siden
 * Lukkes fanen, hentes siden igen, eller trykkes der på et link, mens noget ikke er gemt, advares der også.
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
    const husk = () => { if (aaben) aaben.foer = stand(aaben); vagt(); };
    const ugemt = () => !!(aaben && aaben.form && stand(aaben) !== aaben.foer);

    // ── Formularer på selve siden (<form id data-vogt>) ──
    const vogtede = new Map();     // formularens id → det, der stod, da den blev vist
    const sideForme = () => [...document.querySelectorAll('form[data-vogt][id]')];
    const felterI = (f) => [...f.querySelectorAll('input, select, textarea')];
    const vaerdier = (f) => felterI(f).map(x => (x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value));
    const sideUgemt = () => sideForme().some(f => vogtede.has(f.id) && JSON.stringify(vaerdier(f)) !== vogtede.get(f.id));
    // Tegn siden igen: det skrevne i en vogtet formular, der stadig er der bagefter, bliver stående
    function tegnMed(tegn) {
        const hvilke = (f) => JSON.stringify(felterI(f).map(x => [x.name, x.type === 'checkbox' || x.type === 'radio' ? x.value : '']));
        const skrevet = new Map(sideForme().filter(f => vogtede.has(f.id)).map(f => [f.id, Object.assign(vaerdier(f), { hvilke: hvilke(f) })]));
        tegn();
        const nu = sideForme();
        for (const f of nu) {
            const felter = felterI(f), foer = skrevet.get(f.id);
            const ens = foer && foer.hvilke === hvilke(f) && JSON.parse(vogtede.get(f.id)).length === felter.length;
            if (!ens) { vogtede.set(f.id, JSON.stringify(vaerdier(f))); continue; }
            felter.forEach((x, i) => { if (x.type === 'checkbox' || x.type === 'radio') x.checked = foer[i]; else x.value = foer[i]; });
        }
        for (const id of [...vogtede.keys()]) if (!nu.some(f => f.id === id)) vogtede.delete(id);
        vagt();
    }
    async function maaSkifte() {
        if (!sideUgemt()) return true;
        if (!await window.BadmintonUtils.confirmDialog('Forlad uden at gemme?', 'Det, du har rettet, er ikke gemt endnu.', { okText: 'Forlad uden at gemme', cancelText: 'Bliv her' })) return false;
        // Næste gang siden tegnes, står formularerne, som de var, før der blev rettet
        vogtede.clear();
        vagt();
        return true;
    }

    // Fanen lukkes, eller siden hentes igen: browseren spørger selv, når noget ikke er gemt.
    // Lytteren sidder der kun imens, så browserens bfcache bevares resten af tiden.
    let vagtPaa = false;
    const advar = (e) => { e.preventDefault(); e.returnValue = ''; };
    function vagt() {
        const skal = ugemt() || sideUgemt();
        if (skal === vagtPaa) return;
        vagtPaa = skal;
        window[skal ? 'addEventListener' : 'removeEventListener']('beforeunload', advar);
    }
    document.addEventListener('input', vagt, true);
    document.addEventListener('change', vagt, true);

    async function maaForlade() {
        if (!ugemt()) return true;
        const denne = aaben;
        if (!await window.BadmintonUtils.confirmDialog('Luk uden at gemme?', 'Det, du har skrevet, er ikke gemt endnu.', { okText: 'Luk uden at gemme', cancelText: 'Bliv her' })) return false;
        if (aaben === denne) husk();
        return true;
    }
    // Væk fra siden: både skuffen og formularerne på siden
    const maaForladeSiden = async () => await maaForlade() && await maaSkifte();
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
        vagt();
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
        if (!a || a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || /^(tel|mailto):/.test(a.getAttribute('href')) || !(ugemt() || sideUgemt())) return;
        e.preventDefault();
        e.stopPropagation();
        if (await maaForladeSiden()) location.href = a.href;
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

    // "2. jan. kl. 14.05" i dansk tid (med år, når det ikke er i år); kort = kun dagen
    function naar(utc, { kort = false } = {}) {
        const t = new Date(utc);
        if (!utc || Number.isNaN(t.getTime())) return '';
        const del = (o) => new Intl.DateTimeFormat('da-DK', { timeZone: 'Europe/Copenhagen', ...o }).format(t);
        const aar = del({ year: 'numeric' }), iAar = new Intl.DateTimeFormat('da-DK', { timeZone: 'Europe/Copenhagen', year: 'numeric' }).format(new Date());
        const dag = `${del({ day: 'numeric' }).replace('.', '')}. ${del({ month: 'short' }).replace('.', '')}.${aar === iAar ? '' : ` ${aar}`}`;
        return kort ? dag : `${dag} kl. ${del({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', '.')}`;
    }

    window.AdminUI = { naar, aabnSkuffe, lukSkuffe, maaForlade, ugemt, skift, husk, tegnMed, maaSkifte, sideUgemt, kvittering, vaelgFane, aabenSkuffe: () => (aaben ? aaben.el : null) };
})();
