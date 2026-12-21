/**
 * Holdleder: det, der kan prøves uden en browser.
 *
 *   fletStand     to holdlederes ændringer af samme hold lagt sammen
 *   opretKoe      køen af det, der mangler at blive gemt i klubben
 *   opstillingVises  hvornår forældre må se opstillingen (som backend/config/holdOpstilling.js)
 *
 * Afprøves i stats/backend/tests/unit/hold-hjaelp.test.js.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.HoldHjaelp = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // ── Holdets stand: truppen og det, holdlederne har rettet om spillerne ──────
    const LISTER = ['t', 'fra'];          // lagt i truppen · krydset af uden en kamp valgt
    const KORT = ['p', 'g', 'r'];         // spiller → rettede point, køn, reserve
    const OPS = ['s', 'd', 'o'];          // opstillingen uden en kamp valgt — hører sammen

    function laesStand(q) {
        const u = new URLSearchParams(q || '');
        const x = { m: u.get('m') || '', ops: OPS.map((n) => u.get(n) || '').join('|') };
        for (const n of LISTER) x[n] = new Map((u.get(n) || '').split('.').filter(Boolean).map((id) => [id, '1']));
        for (const n of KORT) {
            x[n] = new Map((u.get(n) || '').split('.').filter(Boolean).map((e) => {
                const i = e.indexOf(':');
                return i < 0 ? [e, ''] : [e.slice(0, i), e.slice(i + 1)];
            }));
        }
        return x;
    }

    /** Samme indhold giver samme tekst, uanset rækkefølge og hvilken kamp der sidst var åben. */
    function kanon(q) {
        const x = laesStand(q);
        return JSON.stringify([x.m, x.ops, ...LISTER.concat(KORT).map((n) => [...x[n]].sort((a, b) => (a[0] < b[0] ? -1 : 1)))]);
    }
    const ensStand = (a, b) => kanon(a) === kanon(b);

    /**
     * base: standen, som begge gik ud fra. Det, jeg har ændret, gælder; alt andet tages fra `deres`.
     */
    function fletStand(base, mine, deres) {
        const b = laesStand(base), a = laesStand(mine), d = laesStand(deres);
        const vaelg = (x, y, z) => (y !== x ? y : z);
        const ud = new URLSearchParams(mine || '');
        for (const n of ['m', ...LISTER, ...KORT, ...OPS]) ud.delete(n);
        const m = vaelg(b.m, a.m, d.m);
        if (m) ud.set('m', m);
        for (const n of LISTER.concat(KORT)) {
            const res = [];
            for (const id of new Set([...d[n].keys(), ...a[n].keys()])) {
                const v = vaelg(b[n].get(id), a[n].get(id), d[n].get(id));
                if (v !== undefined) res.push(LISTER.includes(n) ? id : `${id}:${v}`);
            }
            if (res.length) ud.set(n, res.join('.'));
        }
        vaelg(b.ops, a.ops, d.ops).split('|').forEach((v, i) => { if (v) ud.set(OPS[i], v); });
        return ud.toString();
    }

    // ── Køen af det, der mangler at blive gemt ─────────────────────────────────
    const tekst = (x) => {
        const sorter = (v) => (Array.isArray(v) ? v.map(sorter)
            : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorter(v[k])])) : v);
        return JSON.stringify(sorter(x === undefined ? null : x));
    };
    const ensData = (kampNr, a, b) => (kampNr === '' ? ensStand(a && a.q, b && b.q) : tekst(a) === tekst(b));
    const koeNoegle = (p) => [p.saeson, p.hold, p.kampNr].join('|');
    const GEM_LOKALT_MS = 24 * 3600 * 1000;

    /**
     * En post: { saeson, hold, kampNr, data, kampDag, del, base: { version, data }, konflikt? }.
     * Den nyeste udgave af hver række vinder, og hver post ved selv, hvad den bygger på — så et
     * skift af kamp eller hold, mens noget er på vej, hverken taber eller overskriver noget.
     *
     *   send(post)          → { status, json } eller null uden net
     *   gemt(post, meta)    rækken er gemt: { version, aendretAf, aendret, kampDag, delt }
     *   flettet(post)       en andens ændringer af holdet er lagt sammen med post.data
     *   aendret()           køens tilstand er ny (til "Gemmer …")
     *   lager               { laes() → [post], skriv([post]) } — så en lukket fane ikke taber noget
     *   igen(ms)            kald toem() igen om ms
     */
    function opretKoe({ send, gemt, flettet = () => {}, aendret = () => {}, lager, igen = () => {}, nu = () => Date.now() }) {
        const poster = new Map();
        let undervejs = null, loefte = null, fejl = '';

        const husk = () => {
            lager.skriv([...poster.values()].map((p) => (undervejs && undervejs !== p && koeNoegle(undervejs) === koeNoegle(p) ? { ...p, undervejs: undervejs.data } : p)));
        };
        const klar = () => [...poster.values()].find((p) => !p.konflikt && !p.afvist);

        /** Læg den nyeste udgave i kø. basis: det, klubben har nu — bruges kun, når rækken ikke venter i forvejen. */
        function saet(post, basis) {
            const n = koeNoegle(post), foer = poster.get(n);
            const ny = { ...post, tid: nu(), base: foer ? foer.base : (basis || { version: 0, data: null }) };
            if (foer && foer.konflikt) ny.konflikt = foer.konflikt;
            poster.set(n, ny);
            husk(); aendret();
            return ny;
        }

        async function koer() {
            let p;
            while ((p = klar())) {
                const n = koeNoegle(p);
                undervejs = p; husk();
                const svar = await send(p);
                undervejs = null;
                const nyere = poster.get(n) !== p ? poster.get(n) : null;
                const faerdig = (meta) => {
                    gemt(p, meta);
                    if (nyere) nyere.base = { version: meta.version, data: p.data };
                    else poster.delete(n);
                    fejl = '';
                };
                if (svar && svar.status === 200) faerdig(svar.json);
                else if (svar && svar.status === 409 && svar.json && svar.json.nu) {
                    const der = svar.json.nu;
                    if (ensData(p.kampNr, der.data, p.data)) faerdig(der);
                    else if (p.kampNr === '') {
                        // En anden har rettet holdet imens: læg ændringerne sammen, og gem igen
                        const min = nyere || p;
                        const ny = { ...min, data: { q: fletStand((p.base.data || {}).q, min.data.q, (der.data || {}).q) }, base: { version: der.version, data: der.data } };
                        poster.set(n, ny);
                        flettet(ny);
                    } else (nyere || p).konflikt = der;
                } else if (!svar || svar.status >= 500 || svar.status === 429) {
                    fejl = (svar && svar.json && svar.json.error) || 'Ingen forbindelse — ændringen er ikke gemt i klubben endnu. Siden prøver igen af sig selv.';
                    igen(5000);
                    break;
                } else {
                    fejl = (svar.json && svar.json.error) || 'Ændringen kunne ikke gemmes i klubben.';
                    if (!nyere) p.afvist = true;
                }
                husk(); aendret();
            }
            husk();
        }
        function toem() {
            if (!loefte) loefte = koer().finally(() => { loefte = null; aendret(); });
            return loefte;
        }

        /** Fanen lukkes: send det, der ikke er på vej. Svaret når ikke frem — det ryddes op næste gang (genoptag). */
        function luk() {
            husk();
            for (const p of poster.values()) {
                if (p === undervejs || p.konflikt || p.afvist) continue;
                const samme = undervejs && koeNoegle(undervejs) === koeNoegle(p);
                send(samme ? { ...p, base: { ...p.base, version: p.base.version + 1 } } : p);
            }
        }

        /** Det, der ikke nåede frem sidst. raekke(post) → rækken, som klubben har den nu, eller null. */
        function genoptag(raekke, passer) {
            for (const p of lager.laes()) {
                if (!p || !p.data || !p.base || nu() - p.tid > GEM_LOKALT_MS || !passer(p) || poster.has(koeNoegle(p))) continue;
                const der = raekke(p);
                const { undervejs: sendt, ...post } = p;
                delete post.konflikt; delete post.afvist;
                if (der && ensData(p.kampNr, der.data, p.data)) continue;          // det nåede frem
                if (der && der.version !== p.base.version) {
                    if (sendt && ensData(p.kampNr, der.data, sendt)) post.base = { version: der.version, data: der.data };
                    else if (p.kampNr !== '') post.konflikt = der;
                    // holdets stand sendes med det gamle grundlag og flettes af sig selv
                }
                poster.set(koeNoegle(post), post);
            }
            husk(); aendret();
        }

        return {
            saet, toem, luk, genoptag,
            hent: (saeson, hold, kampNr) => poster.get(koeNoegle({ saeson, hold, kampNr })) || null,
            alle: () => [...poster.values()],
            fjern: (p) => { poster.delete(koeNoegle(p)); husk(); aendret(); },
            /** "Behold mine": byg oven på den andens udgave. */
            behold: (p) => { const x = poster.get(koeNoegle(p)); if (x && x.konflikt) { x.base = { version: x.konflikt.version, data: x.konflikt.data }; delete x.konflikt; husk(); } },
            proevIgen: () => { for (const p of poster.values()) delete p.afvist; },
            get fejl() { return fejl; },
            get optaget() { return !!loefte; }
        };
    }

    // ── Hvornår forældre må se opstillingen ────────────────────────────────────
    /** Klokken i Danmark nu: 'YYYY-MM-DDTHH:MM' */
    function danskNu(d = new Date()) {
        const x = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Copenhagen', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        }).formatToParts(d).map((p) => [p.type, p.value]));
        return `${x.year}-${x.month}-${x.day}T${x.hour}:${x.minute}`;
    }

    /** iso: kampens tid 'YYYY-MM-DDTHH:MM' · valg: 'altid' eller minutter før kampstart. → { synlig, fra } */
    function opstillingVises(iso, valg, nuTekst = danskNu()) {
        if (valg === 'altid' || valg == null) return { synlig: true, fra: '' };
        const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso || ''));
        if (!m) return { synlig: false, fra: '' };
        const start = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
        const fra = new Date(start - Number(valg) * 60000).toISOString().slice(0, 16);
        return { synlig: nuTekst >= fra, fra };
    }

    return { fletStand, ensStand, opretKoe, koeNoegle, danskNu, opstillingVises };
});
