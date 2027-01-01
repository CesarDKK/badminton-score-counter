// Klubbens åbne træningshold og ugeplan (hold-oversigt.html): til medlemmer og til
// klubbens egen hjemmeside. Åben for alle, uden login. Viser kun hold, tider, pris
// og om der er plads — ingen personer. Er man logget ind på Min side, spørger "Meld til"
// her på siden, hvem i familien det er (js/tilmeld-hold.js). Ellers, og i en ramme (et login
// hører ikke hjemme dér), åbner den Min side i et nyt vindue og husker holdet.
// #ugeplan i adressen åbner ugeplanen direkte. Serveren: backend/routes/klubHold.js.

const { escapeHtml } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
const kl = (t) => String(t).slice(0, 5).replace(':', '.');
const GRUPPER = [['ungdom', 'Ungdom'], ['senior', 'Senior'], ['motionist', 'Motionister']];
const UGEDAGE = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];

let data = null;
let gruppe = '';   // '' = alle

const iso = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const valgt = (liste) => liste.filter(h => !gruppe || h.gruppe === gruppe);
// Holdets egen side (hold.html)
const side = (navn, fra) => `hold.html?hold=${encodeURIComponent(navn)}${fra ? `&fra=${fra}` : ''}`;
const fane = () => (location.hash === '#ugeplan' ? 'ugeplan' : 'hold');

document.addEventListener('DOMContentLoaded', async () => {
    if (window.self !== window.top) document.body.classList.add('ho-side--ramme');
    try {
        const svar = await fetch('/api/klub-hold', { cache: 'no-store' });
        if (!svar.ok) throw new Error();
        data = await svar.json();
    } catch {
        el('hoBesked').textContent = 'Træningstiderne kan ikke vises lige nu. Prøv igen om lidt.';
        return;
    }
    el('hoKlub').textContent = data.klub || '';
    if (data.klub) document.title = `Træning · ${data.klub}`;
    el('hoMinside').hidden = !data.minside;
    el('hoBesked').hidden = true;
    el('hoFaner').hidden = false;

    const grupper = GRUPPER.filter(([g]) => [...data.hold, ...data.plan].some(h => h.gruppe === g));
    if (grupper.length > 1) {
        el('hoFilter').hidden = false;
        el('hoFilter').innerHTML = [['', 'Alle'], ...grupper].map(([g, navn]) => `<button type="button" class="am-chip" data-gruppe="${g}" aria-pressed="${!g}">${navn}</button>`).join('');
    }
    el('hoFilter').addEventListener('click', (e) => {
        const k = e.target.closest('[data-gruppe]');
        if (!k) return;
        gruppe = k.dataset.gruppe;
        for (const b of el('hoFilter').children) b.setAttribute('aria-pressed', String(b === k));
        tegn();
    });
    el('hoFaner').addEventListener('click', (e) => {
        const k = e.target.closest('[data-fane]');
        if (!k) return;
        history.replaceState(null, '', k.dataset.fane === 'ugeplan' ? '#ugeplan' : location.pathname + location.search);
        tegn();
    });
    window.addEventListener('hashchange', tegn);
    el('hoListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-meldtil]');
        // Uden login, og når linket åbnes i en ny fane med vilje, virker det som et almindeligt link
        if (!k || !window.TilmeldHold.loggetInd() || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        meldTil(k);
    });
    tegn();
});

function status(tekst, fejl) {
    const s = el('hoStatus');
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
        const ny = await fetch('/api/klub-hold', { cache: 'no-store' }).catch(() => null);
        if (ny && ny.ok) { data = await ny.json(); tegn(); }
    } catch (e) { status(e.message, true); }
}

function tegn() {
    const f = fane();
    for (const b of el('hoFaner').children) b.setAttribute('aria-pressed', String(b.dataset.fane === f));
    el('hoListe').hidden = f !== 'hold';
    el('hoPlan').hidden = f !== 'ugeplan';
    if (f === 'hold') el('hoListe').innerHTML = holdListe();
    else el('hoPlan').innerHTML = ugeplan();
}

function holdListe() {
    const aftale = valgt(data.aftale || []);
    const efterAftale = aftale.length ? `<h2 class="ms-h2">Hold, hvor man spørger om plads</h2>
        <p class="ms-tekst">Klubben hjælper med at finde det hold, der passer bedst. Vælg et hold, og tryk "Spørg om plads".</p>
        <div class="ho-gitter">${aftale.map(h => `
        <section class="am-kort ho-hold">
            <div class="ms-hold__top"><h3 class="ms-h3"><a class="ho-navn" href="${side(h.navn)}">${escapeHtml(h.navn)}</a></h3>${h.alder ? `<span class="maerke maerke--neutral">${escapeHtml(h.alder)}</span>` : ''}</div>
            <ul class="ms-tider">${h.tidLinjer.length ? h.tidLinjer.map(t => `<li>${escapeHtml(t.dage)} <b>${escapeHtml(t.kl)}</b>${t.hal ? `, ${escapeHtml(t.hal)}` : ''}</li>`).join('') : '<li>Tiden er ikke lagt endnu</li>'}</ul>
            <p class="ms-pris"></p>
            <a class="btn-secondary" href="${side(h.navn)}">Spørg om plads</a>
        </section>`).join('')}</div>` : '';
    if (efterAftale && !valgt(data.hold).length) return efterAftale;
    if (!data.hold.length) return '<p class="ms-tekst">Der er ingen hold åbne for tilmelding lige nu. Se træningstiderne under Ugeplan.</p>';
    const hold = valgt(data.hold);
    if (!hold.length) return '<p class="ms-tekst">Der er ingen af disse hold åbne for tilmelding lige nu.</p>';
    return GRUPPER.map(([g, titel]) => {
        const mine = hold.filter(h => h.gruppe === g);
        return mine.length ? `${gruppe ? '' : `<h2 class="ms-h2">${titel}</h2>`}<div class="ho-gitter">${mine.map(holdKort).join('')}</div>` : '';
    }).join('') + efterAftale + (data.minside && !window.TilmeldHold.loggetInd() ? '<p class="ho-fod">Når du trykker "Meld til", kommer du til Min side. Er du ny, opretter du dig dér med din mail.</p>' : '');
}

function holdKort(h) {
    const plads = h.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>'
        : h.faa ? '<span class="maerke maerke--afventer">Få pladser</span>' : '<span class="maerke maerke--vundet">Ledige pladser</span>';
    return `
        <section class="am-kort ho-hold">
            <div class="ms-hold__top"><h3 class="ms-h3"><a class="ho-navn" href="${side(h.navn)}">${escapeHtml(h.navn)}</a></h3>${plads}</div>
            <ul class="ms-tider">${h.tidLinjer.length ? h.tidLinjer.map(t => `<li>${escapeHtml(t.dage)} <b>${escapeHtml(t.kl)}</b>${t.hal ? `, ${escapeHtml(t.hal)}` : ''}</li>`).join('') : '<li>Tiden er ikke lagt endnu</li>'}</ul>
            <p class="ms-pris">${h.pris ? `<strong>${kr(h.pris)}</strong> for hele sæsonen ${escapeHtml(h.saeson || '')}` : ''}</p>
            <p class="ho-mere"><a class="ms-link" href="${side(h.navn)}" aria-label="Læs mere om ${escapeHtml(h.navn)}">Læs mere om holdet</a></p>
            ${data.minside ? `<a class="${h.fuldt ? 'btn-secondary' : 'btn-primary'}" href="minside.html?hold=${encodeURIComponent(h.navn)}" data-meldtil="${escapeHtml(h.navn)}" target="_blank" rel="noopener">${h.fuldt ? 'Skriv på venteliste' : 'Meld til'}</a>` : ''}
        </section>`;
}

function ugeplan() {
    const idag = iso(new Date());
    const nu = (new Date(idag + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1;
    const fri = (data.fridage || []).some(x => x.fra <= idag && idag <= x.til);
    const b = window.Ugeplan.blokke(valgt(data.plan));
    if (!b.length) return `${window.Ugeplan.ferier(data.fridage, idag)}<p class="ms-tekst">Der er ingen træningstider ${gruppe ? 'for disse hold ' : ''}endnu.</p>`;
    return `${window.Ugeplan.ferier(data.fridage, idag)}<div class="ho-dage">${UGEDAGE.map((navn, i) => {
        const dag = b.filter(x => x.ugedag === i + 1);
        return dag.length ? `<section class="ho-dag"><h3>${navn}${i + 1 === nu && !fri ? ' <span class="maerke maerke--neutral">I dag</span>' : ''}</h3><ul>${dag.map(x => `
            <li><a class="er-${escapeHtml(x.gruppe)}" href="${side(x.hold, 'ugeplan')}"><span class="ho-kl">${kl(x.fra)}–${kl(x.til)}</span><strong>${escapeHtml(x.hold)}</strong>
                ${x.hal || x.baner ? `<span class="ms-lille">${escapeHtml([x.hal, x.baner && window.Ugeplan.baneTekst(x.baner)].filter(Boolean).join(', '))}</span>` : ''}
                ${x.aflyst.length ? `<span class="ho-aflyst">${window.Ugeplan.aflystTekst(x.aflyst, idag)}</span>` : ''}</a></li>`).join('')}</ul></section>` : '';
    }).join('')}</div>`;
}
