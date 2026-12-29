// Ét holds side (hold.html?hold=<navn>): klubbens beskrivelse, billeder fra træningen,
// trænerne og tilmelding. Åbnes fra holdlisten, ugeplanen og Min side (&fra=ugeplan
// eller minside styrer linket tilbage). Åben for alle; "Meld til" virker som på
// holdoversigten (js/tilmeld-hold.js). Serveren: backend/routes/klubHold.js.

const { escapeHtml } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
const adr = new URLSearchParams(location.search);
const TILBAGE = { ugeplan: ['hold-oversigt.html#ugeplan', 'Se ugeplanen'], minside: ['minside.html', 'Til Min side'] };

let h = null;
let vist = 0;

const hent = () => fetch(`/api/klub-hold/side?hold=${encodeURIComponent(adr.get('hold') || '')}`, { cache: 'no-store' });

document.addEventListener('DOMContentLoaded', async () => {
    if (window.self !== window.top) document.body.classList.add('ho-side--ramme');
    const til = TILBAGE[adr.get('fra')];
    if (til) { el('hsTilbage').href = til[0]; el('hsTilbage').textContent = til[1]; }
    try {
        const svar = await hent();
        if (svar.status === 404) { el('hsBesked').textContent = 'Holdet findes ikke længere. Se klubbens andre hold ovenfor.'; return; }
        if (!svar.ok) throw new Error();
        h = await svar.json();
    } catch {
        el('hsBesked').textContent = 'Holdet kan ikke vises lige nu. Prøv igen om lidt.';
        return;
    }
    document.title = `${h.navn}${h.klub ? ` · ${h.klub}` : ''}`;
    el('hsKlub').textContent = h.klub;
    el('hsNavn').textContent = h.navn;
    el('hsBesked').hidden = true;
    el('hsIndhold').hidden = false;
    tegn();

    el('hsIndhold').addEventListener('click', (e) => {
        const b = e.target.closest('[data-billede]');
        if (b) { vis(Number(b.dataset.billede)); el('hsVis').showModal(); return; }
        const k = e.target.closest('[data-meldtil]');
        // Uden login, og når linket åbnes i en ny fane med vilje, virker det som et almindeligt link
        if (!k || !window.TilmeldHold.loggetInd() || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        meldTil(k);
    });
    el('hsForrige').addEventListener('click', () => vis(vist - 1));
    el('hsNaeste').addEventListener('click', () => vis(vist + 1));
    el('hsLuk').addEventListener('click', () => el('hsVis').close());
    el('hsVisBillede').addEventListener('click', () => el('hsVis').close());
    el('hsVis').addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') vis(vist - 1);
        if (e.key === 'ArrowRight') vis(vist + 1);
    });
});

function vis(i) {
    vist = (i + h.billeder.length) % h.billeder.length;
    el('hsVisBillede').src = h.billeder[vist].url;
    el('hsVisBillede').alt = `Billede ${vist + 1} af ${h.billeder.length} fra ${h.navn}`;
    el('hsForrige').hidden = el('hsNaeste').hidden = h.billeder.length < 2;
}

const foto = (i, stort) => `<button type="button" class="hs-foto${stort ? ' hs-foto--stort' : ''}" data-billede="${i}" aria-label="Vis billede ${i + 1} stort"><img src="${escapeHtml(h.billeder[i].url)}" alt=""${stort ? '' : ' loading="lazy"'}></button>`;

function fakta() {
    const idag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
    const a = h.aaben;
    const plads = !a ? '' : a.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>'
        : a.faa ? '<span class="maerke maerke--afventer">Få pladser</span>' : '<span class="maerke maerke--vundet">Ledige pladser</span>';
    return `<section class="am-kort hs-fakta" aria-label="Tider og tilmelding">${plads}
        <ul class="ms-tider">${h.tidLinjer.length ? h.tidLinjer.map(t => `<li>${escapeHtml(t.dage)} <b>${escapeHtml(t.kl)}</b>${t.hal ? `, ${escapeHtml(t.hal)}` : ''}</li>`).join('') : '<li>Tiden er ikke lagt endnu</li>'}</ul>
        ${h.aflyst.length ? `<p class="ho-aflyst">${window.Ugeplan.aflystTekst(h.aflyst, idag)}</p>` : ''}
        ${a && a.pris ? `<p class="ms-pris"><strong>${kr(a.pris)}</strong> for hele sæsonen ${escapeHtml(a.saeson || '')}</p>` : ''}
        ${a && h.minside ? `<a class="${a.fuldt ? 'btn-secondary' : 'btn-primary'}" href="minside.html?hold=${encodeURIComponent(h.navn)}" data-meldtil="${escapeHtml(h.navn)}" target="_blank" rel="noopener">${a.fuldt ? 'Skriv på venteliste' : 'Meld til'}</a>` : ''}
        ${a ? '' : '<p class="ms-tekst">Holdet er ikke åbent for tilmelding. Spørg klubben, hvis du vil med.</p>'}
    </section>${window.Ugeplan.ferier(h.fridage, idag)}`;
}

function tegn() {
    const [foerste, ...resten] = h.billeder.map((_, i) => i);
    const tomt = !h.beskrivelse && !h.billeder.length && !h.traenere.length;
    el('hsIndhold').innerHTML = `
        ${foerste === undefined ? '' : foto(foerste, true)}
        ${fakta()}
        ${h.beskrivelse ? `<p class="hs-tekst">${escapeHtml(h.beskrivelse)}</p>` : ''}
        ${tomt ? '<p class="ms-tekst">Klubben har ikke skrevet om holdet endnu.</p>' : ''}
        ${h.traenere.length ? `<section><h2 class="ms-h2">${h.traenere.length > 1 ? 'Trænere' : 'Træner'}</h2>${h.traenere.map(t => `
            <div class="hs-person">${t.url ? `<img src="${escapeHtml(t.url)}" alt="${escapeHtml(t.navn)}">` : ''}<div><h3 class="ms-h3">${escapeHtml(t.navn)}</h3>${t.tekst ? `<p>${escapeHtml(t.tekst)}</p>` : ''}</div></div>`).join('')}</section>` : ''}
        ${resten.length ? `<section><h2 class="ms-h2">Fra træningen</h2><div class="hs-galleri">${resten.map(i => foto(i)).join('')}</div></section>` : ''}`;
}

function status(tekst, fejl) {
    const s = el('hsStatus');
    s.hidden = !tekst;
    s.classList.toggle('ms-status--fejl', !!fejl);
    s.textContent = tekst ? tekst + ' ' : '';
    if (tekst && !fejl) s.append(Object.assign(document.createElement('a'), { href: 'minside.html', className: 'ho-tilminside', textContent: 'Gå til Min side' }));
}

async function meldTil(k) {
    status('');
    try {
        const tekst = await window.TilmeldHold.herfra(k.dataset.meldtil, k.href);
        if (!tekst) return;
        status(tekst);
        // Holdet kan være blevet fuldt
        const ny = await hent().catch(() => null);
        if (ny && ny.ok) { h = await ny.json(); tegn(); }
    } catch (e) { status(e.message, true); }
}
