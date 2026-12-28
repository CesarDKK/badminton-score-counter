// Afmeld (eller fortryd) klubbens nyhedsbreve fra linket i mailen. Der afmeldes først
// ved et tryk: mailprogrammer åbner selv links for at tjekke dem.
(function () {
    'use strict';
    const kode = new URLSearchParams(location.search).get('n') || '';
    const sti = '/api/medlem-mail/afmeld/' + encodeURIComponent(kode);
    const tekst = document.getElementById('anTekst'), knap = document.getElementById('anKnap');
    let d = null;

    async function kald(method) {
        const r = await fetch(sti, { method, headers: { Accept: 'application/json' }, cache: 'no-store' });
        const svar = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(svar.error || 'Det virkede ikke. Prøv igen om lidt.');
        return svar;
    }

    function vis() {
        document.getElementById('anKlub').textContent = d.klub;
        tekst.textContent = d.afmeldt
            ? `${d.mail} får ikke længere nyhedsbreve fra ${d.klub}. Praktiske beskeder, fx om aflyst træning, kommer stadig.`
            : `${d.mail} får nyhedsbreve fra ${d.klub}. Afmelder du dem, får du stadig praktiske beskeder, fx om aflyst træning.`;
        knap.textContent = d.afmeldt ? 'Fortryd, og få nyhedsbreve igen' : 'Afmeld nyhedsbreve';
        knap.className = `${d.afmeldt ? 'btn-secondary' : 'btn-primary'} ms-bred`;
        knap.hidden = false;
    }

    knap.addEventListener('click', async () => {
        knap.disabled = true;
        try {
            await kald(d.afmeldt ? 'DELETE' : 'POST');
            d.afmeldt = !d.afmeldt;
            vis();
        } catch (e) { tekst.textContent = e.message; }
        knap.disabled = false;
    });

    kald('GET').then(svar => { d = svar; vis(); }).catch(e => { tekst.textContent = e.message; });
})();
