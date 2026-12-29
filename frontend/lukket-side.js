// lukket-side.html?til=<side>: en side, der ikke kan åbnes med loginnet til Min side.
// Reglerne: backend/config/etLogin.js.
(async function () {
    'use strict';
    const api = window.BadmintonAPI;
    if (!api.token) return;
    await window.AdminMenu.klar;
    const side = window.AdminMenu.MENU.find(p => p.id && p.id === new URLSearchParams(location.search).get('til'));
    if (!side || !api.getLaasteSider().includes(side.id)) return location.replace(window.AdminMenu.adresse(window.AdminMenu.foerste()));
    document.getElementById('lsTitel').textContent = side.navn;
})();
