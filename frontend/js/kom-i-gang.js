// "Kom i gang" på Medlemmer: hvad en ny klub skal gøre, i den rækkefølge det giver
// mening. Trinnene krydses af ud fra det, der faktisk er gjort, og kortet forsvinder,
// når alt er gjort, eller når brugeren skjuler det (huskes i browseren).
//
//   KomIGang.vis(element, { medlemmer, familier, medMinside })   efter hver hentning
(function () {
    'use strict';
    const SKJULT = 'komIGangSkjult';

    // Trinnene ud fra klubbens data. hold = null, betaling = null: klubben har ikke
    // delen, eller brugeren må ikke se siden — så er trinnet ikke med.
    function trin({ medlemmer = [], familier = [], medMinside = false, hold = null, mobilepay = null }) {
        const ud = [{ id: 'medlemmer', navn: 'Hent jeres medlemmer', tekst: 'Fra en fil, eller opret dem et ad gangen med Nyt medlem.', gjort: medlemmer.length > 0, knap: 'Hent fra fil', goer: 'import' }];
        if (hold) ud.push(
            { id: 'hold', navn: 'Opret jeres træningshold', tekst: 'Navn, træningstid, pladser og pris.', gjort: hold.length > 0, knap: 'Opret hold', href: 'traeningshold.html' });
        if (mobilepay !== null) ud.push(
            { id: 'mobilepay', navn: 'Skriv klubbens MobilePay-nummer', tekst: 'Så kan medlemmerne betale fra Min side.', gjort: !!mobilepay, knap: 'Skriv nummer', href: 'betaling.html' });
        if (medMinside) ud.push(
            { id: 'minside', navn: 'Giv medlemmerne besked om Min side', tekst: `Her opretter de selv et login${hold ? ' og melder sig til hold' : ''}.`, gjort: familier.some(f => (f.logins || []).length), knap: 'Skriv til medlemmerne', goer: 'skriv', kraever: medlemmer.length > 0 });
        if (hold) ud.push(
            { id: 'spillere', navn: 'Få spillerne på holdene', tekst: `${medMinside ? 'De melder sig til på Min side, eller I' : 'I'} sætter dem på under Spillere.`, gjort: hold.some(h => h.spillere.length), knap: 'Se holdene', href: 'traeningshold.html', kraever: hold.length > 0 && medlemmer.length > 0 });
        return ud;
    }

    if (typeof module === 'object' && module.exports) { module.exports = { trin }; return; }

    const { escapeHtml } = window.BadmintonUtils;
    const skjult = () => { try { return localStorage.getItem(SKJULT) === '1'; } catch { return false; } };

    async function vis(ud, data) {
        if (skjult()) return;
        const api = window.BadmintonAPI;
        const [traening, betaling] = await Promise.all([
            AdminMenu.maaSe('traeningshold') ? api.getTraening().catch(() => null) : null,
            AdminMenu.maaSe('betaling') ? api.getBetaling().catch(() => null) : null
        ]);
        const liste = trin({ ...data, hold: traening && traening.hold, mobilepay: betaling ? betaling.mobilepay || '' : null });
        const gjort = liste.filter(t => t.gjort).length;
        ud.hidden = gjort === liste.length;
        if (ud.hidden) return;
        const naeste = liste.find(t => !t.gjort && t.kraever !== false);
        ud.innerHTML = `
            <div class="kig__top"><div><h2 class="am-kort__titel">Kom i gang</h2>
                <p class="am-lille">${gjort ? `Gjort: ${liste.filter(t => t.gjort).map(t => `<span class="kig__gjort">✓ ${escapeHtml(t.navn)}</span>`).join(' ')}` : `${liste.length} ting, så er klubben klar. De krydses selv af, når de er gjort.`}</p></div>
                <button type="button" class="btn-secondary btn-sm" data-kig="skjul">Skjul</button></div>
            <ol>${liste.filter(t => !t.gjort).map((t, i) => {
        const klasse = t === naeste ? 'btn-primary' : 'btn-secondary';
        const knap = t.kraever === false ? ''
            : t.href ? `<a class="${klasse} btn-sm" href="${t.href}">${escapeHtml(t.knap)}</a>`
                : `<button type="button" class="${klasse} btn-sm" data-kig="${t.goer}">${escapeHtml(t.knap)}</button>`;
        return `<li><span class="kig__nr" aria-hidden="true">${gjort + i + 1}</span>
                <span class="kig__tekst"><strong>${escapeHtml(t.navn)}</strong><span class="am-lille">${escapeHtml(t.tekst)}</span></span>${knap}</li>`;
    }).join('')}</ol>`;
    }

    function skjul(ud) {
        try { localStorage.setItem(SKJULT, '1'); } catch { /* huskes ikke */ }
        ud.hidden = true;
    }

    window.KomIGang = { vis, skjul };
})();
