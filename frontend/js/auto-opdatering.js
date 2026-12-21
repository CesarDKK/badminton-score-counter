/* ── Automatisk opdatering af oversigt og tablet ──
   Som TV'et (tv-script-v3.js): hvert 5. minut, med tilfældigt forskud, hentes
   siden selv, og dens ?v=-numre sammenlignes med dem, der kører. Er de nye,
   genindlæses siden — men først når ledig() siger, at ingen bliver forstyrret. */
(function (root) {
    'use strict';
    const HVERT_MS = 5 * 60 * 1000;

    const signatur = (urls) => urls.filter((u) => /[?&]v=/.test(u)).map((u) => u.replace(/^\.?\//, '')).sort().join(' ');
    const fraHtml = (html) => signatur([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]));

    // side: '/oversigt.html'. ledig: () => boolean.
    function start({ side, ledig, hvertMs = HVERT_MS }) {
        const egen = signatur([...document.querySelectorAll('script[src], link[href]')]
            .map((e) => e.getAttribute('src') || e.getAttribute('href')));
        const noegle = 'genindlaestFor:' + side;
        let sidstRoert = Date.now();
        for (const h of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
            window.addEventListener(h, () => { sidstRoert = Date.now(); }, { passive: true, capture: true });
        }

        async function tjek() {
            try {
                // Efter hentningen: er der net nu, kan siden også genindlæses
                const res = await fetch(side, { cache: 'no-store' });
                if (!res.ok) return;
                const ny = fraHtml(await res.text());
                if (!ny || ny === egen) return;
                if (Date.now() - sidstRoert < 60000 || !ledig()) return;   // næste gang
                // Ét forsøg pr. version: serverer en cache stadig den gamle side, må den ikke køre i ring
                if (sessionStorage.getItem(noegle) === ny) return;
                sessionStorage.setItem(noegle, ny);
                location.reload();
            } catch (e) { /* intet net eller intet lager — prøv igen næste gang */ }
        }
        setTimeout(() => { tjek(); setInterval(tjek, hvertMs); }, Math.floor(Math.random() * hvertMs));
        return { tjek };
    }

    const M = { start, fraHtml, signatur };
    if (typeof module === 'object' && module.exports) module.exports = M;
    else root.AutoOpdatering = M;
})(typeof self !== 'undefined' ? self : this);
