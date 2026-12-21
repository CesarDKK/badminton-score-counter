/* Den åbne side med ét holds kalender (kalender.html?k=<kode>).
 * Viser kun det, serveren giver for koden: holdets kampe med tid og sted,
 * resultater, og hvem der spiller. Alt sættes ind som tekst. */
(() => {
    'use strict';
    const side = document.getElementById('kampside');
    const kode = new URLSearchParams(location.search).get('k') || '';
    const BP = 'https://www.badmintonplayer.dk/DBF/HoldTurnering/Stilling/';
    const DAG = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
    const MAANED = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];

    const el = (tag, klasse, tekst) => {
        const n = document.createElement(tag);
        if (klasse) n.className = klasse;
        if (tekst != null) n.textContent = tekst;
        return n;
    };
    const link = (tekst, href) => {
        const a = el('a', null, tekst);
        a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        return a;
    };
    const besked = (tekst) => { side.replaceChildren(el('p', 'kamp-besked', tekst)); };
    const to = (n) => String(n).padStart(2, '0');
    const langDag = (iso) => {
        const d = new Date(`${iso}T12:00:00Z`);
        return Number.isNaN(d.getTime()) ? iso : `${DAG[d.getUTCDay()]} ${d.getUTCDate()}. ${MAANED[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    };
    const idag = () => { const d = new Date(); return `${d.getFullYear()}-${to(d.getMonth() + 1)}-${to(d.getDate())}`; };
    // 'YYYY-MM-DDTHH:MM' (dansk tid) → "kl. 09:45" samme dag som kampen, ellers med dato
    const fraTekst = (fra, dag) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(String(fra || ''));
        if (!m) return '';
        return fra.slice(0, 10) === dag ? `kl. ${m[4]}` : `${Number(m[3])}/${Number(m[2])} kl. ${m[4]}`;
    };
    const tal = (x) => (/^\d+$/.test(String(x || '')) ? String(x) : '');

    function kamp(k, saeson, naeste) {
        const li = el('li', `kal-post${naeste ? ' kal-post--naeste' : ''}${k.spillet ? ' kal-post--spillet' : ''}`);
        const hoved = el('p', 'kal-post-dag', `${langDag(k.dag)}${k.kl ? ` kl. ${k.kl}` : ''}`);
        if (naeste) hoved.append(' ', el('span', 'maerke maerke--sat', 'næste kamp'));
        li.append(hoved);
        const titel = el('p', 'kal-post-titel', `${k.hjemme} – ${k.ude} `);
        titel.append(el('span', 'maerke', k.hjemmebane ? 'hjemme' : 'ude'));
        if (k.spillet && k.resultat) titel.append(' ', el('span', 'kal-res', k.resultat));
        li.append(titel);
        if (k.sted) li.append(el('p', 'kal-sted', k.sted));

        if (k.spillere && k.spillere.length) {
            const skjult = !k.spillet && typeof k.opstillingFra === 'string';
            li.append(el('p', 'kal-navne', `${k.spillet ? 'Spillede' : skjult ? 'Udtaget' : 'Holdet'}: ${k.spillere.join(', ')}`));
            if (k.over && k.over.length) li.append(el('p', 'kal-sted', `Sidder over: ${k.over.join(', ')}`));
            if (k.linjer && k.linjer.length) {
                const d = el('details', 'kal-ops');
                d.append(el('summary', null, k.spillet ? 'Opstilling, som den blev spillet' : 'Opstilling'));
                if (naeste) d.open = true;   // næste kamp: opstillingen står fremme
                const ul = el('ul', 'kamp-linjer');
                for (const l of k.linjer) { const x = el('li'); x.append(el('span', 'plads', l.plads), el('span', null, l.navne)); ul.append(x); }
                d.append(ul);
                li.append(d);
            } else if (skjult) {
                const t = fraTekst(k.opstillingFra, k.dag);
                li.append(el('p', 'kal-sted', t ? `Opstillingen vises her fra ${t}.` : 'Opstillingen vises her tæt på kampstart.'));
            }
        } else if (!k.spillet && k.dag >= idag()) li.append(el('p', 'kal-sted kal-tom', 'Holdet er ikke meldt ud her endnu.'));
        if (!k.spillet && k.dag < idag()) li.append(el('p', 'kal-sted', 'Resultatet står ikke på badmintonplayer.dk endnu.'));

        const links = el('p', 'kal-links');
        if (tal(k.nr)) links.append(link(`${k.spillet ? 'Resultat' : 'Kampen'} på badmintonplayer.dk ↗`, `${BP}#5,${tal(saeson)},,,,,${tal(k.nr)},,`));
        if (k.pulje && tal(k.pulje.gruppe)) {
            if (links.childNodes.length) links.append(' · ');
            links.append(link('Stilling ↗', `${BP}#2,${tal(saeson)},${tal(k.pulje.gruppe)},${tal(k.pulje.aargang)},${tal(k.pulje.region)},,,,`));
        }
        if (links.childNodes.length) li.append(links);
        return li;
    }

    /** Abonnement på kalenderen: flyttes en kamp, flytter den også i telefonen. */
    function abonnement() {
        const sti = `${location.host}/api/hold/kalender/${kode}.ics`;
        const d = el('details', 'panel kal-abon');
        d.append(el('summary', null, 'Få kampene i telefonens kalender'));
        const link2 = (tekst, href) => { const a = el('a', 'knap', tekst); a.href = href; a.rel = 'noopener noreferrer'; return a; };
        const knapper = el('p', 'kal-abon-knapper');
        const google = link2('Google Kalender', `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(`webcal://${sti}`)}`);
        google.target = '_blank';
        const kopi = el('button', 'knap knap--sekundaer', 'Kopiér adressen');
        kopi.type = 'button';
        kopi.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(`https://${sti}`); kopi.textContent = 'Kopieret'; } catch { kopi.textContent = `https://${sti}`; }
        });
        knapper.append(link2('iPhone, iPad og Mac', `webcal://${sti}`), google, kopi);
        d.append(knapper, el('p', 'kal-sted', 'Kalenderen opdaterer sig selv: flyttes en kamp, flytter den også i telefonen — hos nogle kalendere først efter et døgn. Der står hold, tid og sted, men ingen spilleres navne.'));
        return d;
    }

    function tegn(d) {
        document.title = `${d.hold} — kalender`;
        const dele = [el('h1', null, d.hold)];
        if (d.raekke) dele.push(el('p', 'raekke', d.raekke));
        const nu = idag();
        const kommende = (d.kampe || []).filter((k) => !k.spillet && k.dag >= nu);
        const spillede = (d.kampe || []).filter((k) => k.spillet || k.dag < nu).reverse();
        const liste = (kampe, medNaeste) => {
            const ul = el('ul', 'kal-poster');
            kampe.forEach((k, i) => ul.append(kamp(k, d.saeson, medNaeste && k.dag === kampe[0].dag && i < 4)));
            return ul;
        };
        const panel = (overskrift, ...born) => { const p = el('section', 'panel'); p.append(el('h2', null, overskrift), ...born); return p; };
        if (kommende.length) dele.push(abonnement());
        dele.push(panel('Kommende kampe', kommende.length ? liste(kommende, true) : el('p', 'kal-sted', 'Holdet har ingen kommende kampe på badmintonplayer.dk.')));
        if (spillede.length) dele.push(panel('Spillede kampe', liste(spillede, false)));
        const fod = ['Tid og sted kan blive ændret — tjek på badmintonplayer.dk. Holdet kan blive ændret af holdlederen.'];
        if (d.hentet) { const h = new Date(d.hentet); if (!Number.isNaN(h.getTime())) fod.push(`Kampe og resultater er hentet fra badmintonplayer.dk ${h.getDate()}/${h.getMonth() + 1} kl. ${to(h.getHours())}:${to(h.getMinutes())}.`); }
        if (d.udloeber) { const u = new Date(d.udloeber); if (!Number.isNaN(u.getTime())) fod.push(`Linket virker til og med ${to(u.getDate())}-${to(u.getMonth() + 1)}-${u.getFullYear()}.`); }
        dele.push(el('p', 'kamp-fod', fod.join(' ')));
        side.replaceChildren(...dele);
    }

    (async () => {
        if (!/^[A-Za-z0-9_-]{43}$/.test(kode)) return besked('Linket er ikke gyldigt. Bed holdlederen om et nyt.');
        let svar;
        try { svar = await fetch(`/api/hold/kalender/${encodeURIComponent(kode)}`, { cache: 'no-store' }); } catch { svar = null; }
        if (!svar) return besked('Siden kunne ikke hentes — prøv igen om lidt.');
        if (svar.status === 404) return besked('Linket virker ikke længere. Bed holdlederen om et nyt.');
        if (svar.status === 429) return besked('For mange forsøg lige nu — prøv igen om et øjeblik.');
        let d = null;
        try { d = await svar.json(); } catch { /* tomt svar */ }
        if (svar.status !== 200 || !d || !d.hold) return besked('Kalenderen kunne ikke hentes lige nu — prøv igen om lidt.');
        tegn(d);
    })();
})();
