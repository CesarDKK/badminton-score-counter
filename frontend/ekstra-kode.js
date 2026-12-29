// Ekstra kode (ekstra-kode.html?til=<side>): åbner Medlemmer, Betaling, Børneattester og
// Brugere for den, der kommer fra Min side. Reglerne: backend/config/etLogin.js.
(async function () {
    'use strict';
    const api = window.BadmintonAPI;
    const el = (id) => document.getElementById(id);
    if (!api.token) return;
    await window.AdminMenu.klar;

    const oensket = new URLSearchParams(location.search).get('til');
    const side = window.AdminMenu.MENU.find(p => p.id && p.id === oensket);
    const videre = () => location.replace(side ? side.href : window.AdminMenu.adresse(window.AdminMenu.foerste()));
    if (!side || !api.getLaasteSider().includes(side.id)) return videre();

    const DELE = ['ekKlar', 'ekStart', 'ekApp'];
    const vis = (id) => {
        for (const d of DELE) el(d).hidden = d !== id;
        const felt = el(id).querySelector('input');
        if (felt && id !== 'ekApp') felt.focus();
    };
    const fejl = (tekst) => { el('ekFejl').textContent = tekst || ''; el('ekFejl').hidden = !tekst; };
    const form = (id, fn) => el(id).addEventListener('submit', async (e) => {
        e.preventDefault();
        const knap = e.target.querySelector('button[type="submit"]');
        if (knap.disabled) return;
        knap.disabled = true;
        fejl('');
        try { await fn(e.target.elements); } catch (err) { fejl(err.message); }
        knap.disabled = false;
    });

    el('ekSide').textContent = el('ekSideNy').textContent = side.navn;
    const send = async (f) => {
        try { await api.sendEkstraKode(f.kode.value); } catch (e) { f.kode.value = ''; f.kode.focus(); throw e; }
        videre();
    };
    form('ekKodeForm', send);
    form('ekFoersteForm', send);
    form('ekStartForm', async (f) => {
        const s = await api.startEkstraKode(f.adgangskode.value);
        f.adgangskode.value = '';
        el('ekLink').href = s.adresse;
        el('ekNoegle').textContent = s.hemmelig.replace(/(.{4})(?=.)/g, '$1 ');
        el('ekQr').replaceChildren(Object.assign(new Image(), { alt: 'QR-kode til kode-appen', src: 'data:image/svg+xml;utf8,' + encodeURIComponent(s.qr) }));
        vis('ekApp');
    });

    try {
        const { status } = await api.getEkstraKode();
        vis(status === 'klar' ? 'ekKlar' : 'ekStart');
    } catch (e) { fejl(e.message); }
})();
