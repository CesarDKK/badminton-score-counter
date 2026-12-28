// Ét arrangement på sit eget link (arrangement.html?id=12, kort: /arrangement/12).
// Åben for alle, uden login og uden deltagere. "Tilmeld" åbner Min side, som husker
// arrangementet gennem login og oprettelse. Serveren: backend/routes/klubArrangement.js.

const { escapeHtml } = window.BadmintonUtils;
const { kortDato, top: arrTop } = window.ArrTekst;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;

document.addEventListener('DOMContentLoaded', async () => {
    const id = new URLSearchParams(location.search).get('id') || '';
    let a;
    try {
        const svar = await fetch(`/api/klub-arrangement/${encodeURIComponent(id)}`, { cache: 'no-store' });
        if (svar.status === 404) {
            el('arBesked').textContent = 'Arrangementet findes ikke længere, eller klubben har ikke åbnet det.';
            return;
        }
        if (!svar.ok) throw new Error();
        a = await svar.json();
    } catch {
        el('arBesked').textContent = 'Arrangementet kan ikke vises lige nu. Prøv igen om lidt.';
        return;
    }
    el('arBesked').hidden = true;
    el('arKlub').textContent = a.klub;
    document.title = a.klub ? `${a.navn} · ${a.klub}` : a.navn;
    el('arIndhold').innerHTML = kort(a, id);
});

function kort(a, id) {
    const plads = !a.kan ? '' : a.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>'
        : a.faa ? '<span class="maerke maerke--afventer">Få pladser</span>' : '';
    const fakta = [a.pris ? `<strong>${kr(a.pris)}</strong> pr. deltager` : '', a.alderTekst,
        a.kan ? `Tilmeld senest ${kortDato(a.frist)}` : a.forbi ? 'Arrangementet er forbi' : 'Tilmeldingen er lukket'].filter(Boolean).join('. ');
    return `
        <section class="am-kort ms-arr">
            ${arrTop(a, 'h2')}
            ${a.aflyst ? '<p><span class="maerke maerke--afventer">Aflyst</span></p>' : `
            ${a.tekst ? `<p class="ms-arr__tekst">${escapeHtml(a.tekst)}</p>` : ''}
            ${a.raekker.length ? `<p class="ms-tekst">${a.flere_raekker ? 'Vælg en eller flere' : 'Vælg én'}: ${a.raekker.map(escapeHtml).join(', ')}</p>` : ''}
            <p class="ms-tekst">${fakta} ${plads}</p>
            ${a.kan ? `<a class="btn-primary ms-bred" href="minside.html?arrangement=${encodeURIComponent(id)}">${a.fuldt ? 'Skriv på venteliste' : 'Tilmeld'}</a>
            <p class="ms-lille">Du logger ind på Min side og vælger, hvem der skal med. Er du ny, opretter du dig dér med din mail.</p>` : ''}`}
        </section>`;
}
