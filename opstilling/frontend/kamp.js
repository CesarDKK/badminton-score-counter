/* Den åbne side med én holdkamps opstilling (kamp.html?k=<kode>).
 * Viser kun det, serveren giver for koden: holdet, dagens kampe, hvem der er med,
 * og hvem der spiller hvad. Alt sættes ind som tekst. */
(() => {
    'use strict';
    const side = document.getElementById('kampside');
    const kode = new URLSearchParams(location.search).get('k') || '';

    const el = (tag, klasse, tekst) => {
        const n = document.createElement(tag);
        if (klasse) n.className = klasse;
        if (tekst != null) n.textContent = tekst;
        return n;
    };
    const besked = (tekst) => { side.replaceChildren(el('p', 'kamp-besked', tekst)); };
    const to = (n) => String(n).padStart(2, '0');
    const naar = (iso, medKl) => {
        const d = iso ? new Date(iso) : null;
        if (!d || Number.isNaN(d.getTime())) return '';
        return `${to(d.getDate())}-${to(d.getMonth() + 1)}-${d.getFullYear()}${medKl ? ` kl. ${to(d.getHours())}:${to(d.getMinutes())}` : ''}`;
    };
    const panel = (overskrift, ...born) => {
        const p = el('section', 'panel');
        p.append(el('h2', null, overskrift), ...born);
        return p;
    };

    function tegn(d) {
        document.title = `${d.hold} — opstilling`;
        const dele = [el('h1', null, d.hold)];
        if (d.raekke) dele.push(el('p', 'raekke', d.raekke));

        if (d.dag || (d.kampe && d.kampe.length)) {
            const liste = el('ul', 'kamp-liste');
            for (const k of d.kampe || []) {
                const li = el('li');
                if (k.kl) li.append(el('span', 'kl', `Kl. ${k.kl}`));
                li.append(document.createTextNode(`mod ${k.mod} (${k.hjemme ? 'hjemme' : 'ude'})`));
                if (k.sted) li.append(el('span', 'sted', k.sted));
                liste.append(li);
            }
            dele.push(panel('Hvornår og hvor', el('p', 'kamp-dag', d.dag || ''), liste));
        }

        const skjult = typeof d.opstillingFra === 'string';
        const hold = [el('p', 'kamp-navne', (d.spillere || []).join(', '))];
        if (d.over && d.over.length) hold.push(el('p', 'kamp-fod', `Sidder over: ${d.over.join(', ')}`));
        dele.push(panel(skjult ? 'Udtaget til kampen' : 'Holdet', ...hold));

        const linjer = el('ul', 'kamp-linjer');
        for (const l of d.linjer || []) {
            const li = el('li');
            li.append(el('span', 'plads', l.plads), el('span', null, l.navne));
            linjer.append(li);
        }
        if (skjult) {
            const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(d.opstillingFra);
            dele.push(panel('Opstilling', el('p', 'kamp-fod', m ? `Opstillingen vises her fra ${Number(m[3])}/${Number(m[2])} kl. ${m[4]}.` : 'Opstillingen vises her tæt på kampstart.')));
        } else dele.push(panel('Opstilling', linjer));

        const fod = ['Opstillingen kan blive ændret af holdlederen — siden viser altid den seneste.'];
        if (d.opdateret) fod.push(`Sidst opdateret ${naar(d.opdateret, true)}.`);
        if (d.udloeber) fod.push(`Linket virker til og med ${naar(d.udloeber)}.`);
        dele.push(el('p', 'kamp-fod', fod.join(' ')));
        side.replaceChildren(...dele);
    }

    (async () => {
        if (!/^[A-Za-z0-9_-]{43}$/.test(kode)) return besked('Linket er ikke gyldigt. Bed holdlederen om et nyt.');
        let svar;
        try { svar = await fetch(`/api/hold/delt/${encodeURIComponent(kode)}`, { cache: 'no-store' }); } catch { svar = null; }
        if (!svar) return besked('Siden kunne ikke hentes — prøv igen om lidt.');
        if (svar.status === 404) return besked('Linket virker ikke længere. Bed holdlederen om et nyt.');
        if (svar.status === 429) return besked('For mange forsøg lige nu — prøv igen om et øjeblik.');
        let d = null;
        try { d = await svar.json(); } catch { /* tomt svar */ }
        if (svar.status !== 200 || !d || !d.hold) return besked('Siden kunne ikke hentes — prøv igen om lidt.');
        tegn(d);
    })();
})();
