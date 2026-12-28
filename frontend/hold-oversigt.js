// Klubbens åbne træningshold til klubbens egen hjemmeside (hold-oversigt.html).
// Åben for alle. Viser kun hold, tider, pris og om der er plads — ingen personer.
// Knappen åbner Min side i et nyt vindue, for et login hører ikke hjemme i en ramme.
// Serveren: backend/routes/klubHold.js.

const { escapeHtml } = window.BadmintonUtils;
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
const GRUPPER = [['ungdom', 'Ungdom'], ['senior', 'Senior'], ['motionist', 'Motionister']];

document.addEventListener('DOMContentLoaded', async () => {
    const liste = document.getElementById('hoListe');
    // I en ramme på klubbens side: ingen overskrift (den har siden selv) og ingen baggrund
    if (window.self !== window.top) document.body.classList.add('ho-side--ramme');
    let data;
    try {
        const svar = await fetch('/api/klub-hold', { cache: 'no-store' });
        if (!svar.ok) throw new Error();
        data = await svar.json();
    } catch {
        liste.innerHTML = '<p class="am-lille">Holdene kan ikke vises lige nu.</p>';
        return;
    }
    if (data.klub) { document.title = `Træningshold · ${data.klub}`; document.getElementById('hoTitel').textContent = `Træningshold i ${data.klub}`; }
    if ((data.plan || []).length) {
        document.getElementById('hoPlan').hidden = false;
        document.getElementById('hoPlanInd').innerHTML = window.Ugeplan.html(data.plan);
    }
    if (!data.hold.length) {
        liste.innerHTML = '<p class="am-lille">Der er ingen hold åbne for tilmelding lige nu.</p>';
        return;
    }
    const knap = (h) => (data.minside
        ? `<a class="${h.fuldt ? 'btn-secondary' : 'btn-primary'} btn-sm" href="minside.html" target="_blank" rel="noopener">${h.fuldt ? 'Skriv på venteliste' : 'Meld til'}</a>` : '');
    liste.innerHTML = GRUPPER.map(([g, titel]) => {
        const hold = data.hold.filter(h => h.gruppe === g);
        return hold.length ? `<h2 class="ho-gruppe">${titel}</h2>` + hold.map(h => `
            <section class="am-kort ho-hold">
                <div><h3>${escapeHtml(h.navn)}</h3>
                    <p class="am-lille">${escapeHtml(h.tidTekst || 'Træningstiden er ikke fastlagt endnu')}</p>
                    <p class="ho-pris">${h.pris ? `${kr(h.pris)} <span class="am-lille">for sæsonen ${escapeHtml(h.saeson || '')}</span>` : ''}
                        ${h.fuldt ? '<span class="maerke maerke--afventer">Fuldt · venteliste</span>' : (h.faa ? '<span class="maerke maerke--afventer">Få pladser</span>' : '<span class="maerke maerke--vundet">Ledige pladser</span>')}</p></div>
                ${knap(h)}
            </section>`).join('') : '';
    }).join('');
    if (data.minside) {
        const fod = document.getElementById('hoFod');
        fod.hidden = false;
        fod.innerHTML = 'Tilmelding sker på <a href="minside.html" target="_blank" rel="noopener">Min side</a>, hvor du opretter dig med din mail. Er du ny i klubben, melder du dig ind samme sted.';
    }
});
