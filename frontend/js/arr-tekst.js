/* Tid og toppen af et arrangement, fælles for Min side (minside.js) og arrangementets
 * egen side (arrangement.js), så de to altid skriver det samme. */
(function () {
    const { escapeHtml } = window.BadmintonUtils;
    const MAANED = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
    const kortDato = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCDate()}. ${MAANED[d.getUTCMonth()]}`; };
    const kl = (t) => t.replace(':', '.');

    // "14. maj kl. 10.00–16.00" eller "3. juli kl. 09.00 til 7. juli kl. 15.00"
    function tid(a) {
        if (a.slut === a.start) return `${kortDato(a.start)}${a.start_kl ? ` kl. ${kl(a.start_kl)}${a.slut_kl ? `–${kl(a.slut_kl)}` : ''}` : ''}`;
        return `${kortDato(a.start)}${a.start_kl ? ` kl. ${kl(a.start_kl)}` : ''} til ${kortDato(a.slut)}${a.slut_kl ? ` kl. ${kl(a.slut_kl)}` : ''}`;
    }

    // Kalenderbladet med navn, tid og sted
    function top(a, h = 'h3') {
        const d = new Date(a.start + 'T00:00:00Z');
        return `<div class="ms-arr__top"><span class="ms-blad" aria-hidden="true"><small>${MAANED[d.getUTCMonth()].slice(0, 3)}</small><b>${d.getUTCDate()}</b></span>
                <div><${h} class="ms-h3">${escapeHtml(a.navn)}</${h}><p class="ms-tekst">${tid(a)}${a.sted ? `<br>${escapeHtml(a.sted)}` : ''}</p></div></div>`;
    }

    window.ArrTekst = { MAANED, kortDato, tid, top };
})();
