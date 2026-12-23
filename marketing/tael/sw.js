/* Tæl en kamp uden net: hele siden gemmes i browseren, første gang den åbnes.
 *
 * Alle filer hentes samlet, så en gammel og en ny udgave aldrig blandes.
 * __VERSION__ udfyldes af Dockerfile.frontend ud fra filernes indhold — en ny
 * udgave hentes derfor af sig selv og bruges, næste gang siden åbnes.
 * Kun /tael/ styres herfra; resten af badmintonapp.dk er urørt.
 */
const VERSION = '__VERSION__';
const LAGER = `tael-${VERSION}`;
const SIDEN = '/tael/';
const FILER = [
    '/fonts.css', '/fundament.css',
    ...['styles.css', 'court-v3-styles.css', 'tael.css', 'taeller-regler.js', 'tael.js', 'manifest.json', 'ikon.png'].map(f => SIDEN + f)
].map(f => `${f}?v=${VERSION}`);
const SKRIFTER = ['bebas-neue-latin', 'bebas-neue-latin-ext', 'dm-sans-latin', 'dm-sans-latin-ext'].map(f => `/fonts/${f}.woff2`);

self.addEventListener('install', (e) => {
    e.waitUntil((async () => {
        const lager = await caches.open(LAGER);
        await lager.addAll([SIDEN, ...FILER, ...SKRIFTER].map(f => new Request(f, { cache: 'reload' })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (e) => {
    e.waitUntil((async () => {
        const navne = await caches.keys();
        await Promise.all(navne.filter(n => n.startsWith('tael-') && n !== LAGER).map(n => caches.delete(n)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (e) => {
    if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
    e.respondWith((async () => {
        const lager = await caches.open(LAGER);
        const url = new URL(e.request.url);
        const fundet = e.request.mode === 'navigate'
            ? (url.pathname === SIDEN ? await lager.match(SIDEN) : null)
            : await lager.match(e.request);
        return fundet || fetch(e.request);
    })());
});
