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
        if (e.target.closest('[data-spoerg]')) {
            spoerger = !spoerger; tegn();
            if (spoerger) { el('hsSpoerg').scrollIntoView({ block: 'start', behavior: 'smooth' }); el('hsSpoergForm').elements.fornavn.focus({ preventScroll: true }); }
            return;
        }
        const k = e.target.closest('[data-meldtil]');
        // Uden login, og når linket åbnes i en ny fane med vilje, virker det som et almindeligt link
        if (!k || !window.TilmeldHold.loggetInd() || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        meldTil(k);
    });
    el('hsIndhold').addEventListener('submit', (e) => { if (e.target.id === 'hsSpoergForm') { e.preventDefault(); sendSpoerg(e.target); } });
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
        ${a ? '' : h.form === 'aftale' ? `<p class="ms-tekst">På dette hold spørger man klubben om plads${h.alder ? ` (${escapeHtml(h.alder)})` : ''}. Så hjælper klubben med at finde det hold, der passer bedst.</p>
        ${h.kanSpoerge ? `<button type="button" class="btn-primary" data-spoerg aria-expanded="${spoerger}">${sendt ? 'Spørg for en spiller mere' : 'Spørg om plads'}</button>` : '<p class="ms-tekst">Skriv til klubben, hvis du vil med.</p>'}`
            : '<p class="ms-tekst">Holdet er ikke åbent for tilmelding. Spørg klubben, hvis du vil med.</p>'}
    </section>${spoerger ? spoergForm() : ''}${window.Ugeplan.ferier(h.fridage, idag)}`;
}

// "Spørg om plads" på et hold efter aftale (backend/routes/plads.js). Uden login:
// forespørgslen gælder først, når mailen er bekræftet med linket i den mail, man får.
let spoerger = false;
let sendt = false;

function spoergForm() {
    return `<section class="am-kort hs-spoerg" id="hsSpoerg">
        <h2 class="ms-h2">Spørg om plads</h2>
        <form id="hsSpoergForm" autocomplete="on">
            <div class="am-felter">
                <label class="am-felt">Spillerens fornavn<input type="text" name="fornavn" maxlength="80" required></label>
                <label class="am-felt">Efternavn<input type="text" name="efternavn" maxlength="80" required></label>
            </div>
            <label class="am-felt">Spillerens fødselsdato<input type="date" name="foedselsdato" required><small>Så kan klubben finde det hold, der passer i alder.</small></label>
            <label class="am-felt">Dit navn<input type="text" name="kontakt_navn" maxlength="120" autocomplete="name"><small>Skal udfyldes, når du spørger for et barn.</small></label>
            <div class="am-felter">
                <label class="am-felt">Din mail<input type="email" name="mail" maxlength="150" autocomplete="email" required></label>
                <label class="am-felt">Telefon (valgfrit)<input type="tel" name="telefon" maxlength="25" autocomplete="tel"></label>
            </div>
            <label class="hs-spoerg__flueben"><input type="checkbox" name="spillet_foer"> Har spillet badminton før</label>
            <label class="am-felt">Besked til klubben (valgfrit)<textarea name="besked" rows="3" maxlength="500" placeholder="Fx hvor længe spilleren har spillet, eller hvilke dage der passer"></textarea><small>Skriv ikke om helbred eller andre private forhold her.</small></label>
            <p class="ms-lille">Klubben bruger oplysningerne til at svare dig og finde et hold. Siger I ikke ja til en plads, slettes de efter 6 måneder.</p>
            <div class="am-knaprad"><button type="submit" class="btn-primary">Send til klubben</button><button type="button" class="btn-secondary" data-spoerg>Fortryd</button></div>
        </form>
    </section>`;
}

async function sendSpoerg(form) {
    const f = form.elements;
    const knap = form.querySelector('[type="submit"]');
    knap.disabled = true;
    status('');
    try {
        const svar = await fetch('/api/plads/spoerg', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
            hold: h.navn, fornavn: f.fornavn.value, efternavn: f.efternavn.value, foedselsdato: f.foedselsdato.value, kontakt_navn: f.kontakt_navn.value,
            mail: f.mail.value, telefon: f.telefon.value, spillet_foer: f.spillet_foer.checked, besked: f.besked.value }) });
        const json = await svar.json().catch(() => ({}));
        if (!svar.ok) throw new Error(json.error || 'Det lykkedes ikke. Prøv igen.');
        const mail = f.mail.value.trim();
        spoerger = false; sendt = true;
        tegn();
        const s = el('hsStatus');
        s.hidden = false; s.classList.remove('ms-status--fejl');
        s.textContent = `Næsten færdig: vi har sendt en mail til ${mail}. Tryk på linket i den, så går din forespørgsel til klubben.`;
        s.scrollIntoView({ block: 'nearest' });
    } catch (e) {
        knap.disabled = false;
        status(e.message, true);
    }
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
