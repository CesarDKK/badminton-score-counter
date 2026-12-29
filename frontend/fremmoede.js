// Fremmøde (fremmoede.html): trænerens side, lavet til telefonen. Vælg et hold,
// og tryk Mødt eller Ikke ud for hver spiller. Hvert tryk gemmes med det samme.
// Holdet står i adressen (#12), så træneren kan gemme siden på hjemmeskærmen.
// Serveren: backend/routes/traening.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);

let liste = null;     // svaret for det åbne hold og den valgte dag
let alleHold = null;  // holdene, brugeren må se (til "i dag" øverst)
const kl = (t) => t.replace(':', '.');
// Dagens hold efter klokkeslæt: en træner kan have flere hold samme dag
const iDag = () => (alleHold || []).filter(h => !h.slut && h.iDag && h.iDag.length).sort((a, b) => a.iDag[0].fra.localeCompare(b.iDag[0].fra) || a.navn.localeCompare(b.navn, 'da'));
const UGEDAGE = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
const DAGE = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
const MDR = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const dagTekst = (iso) => { const d = new Date(iso + 'T12:00:00'); return `${DAGE[d.getDay()]} ${d.getDate()}. ${MDR[d.getMonth()]}`; };

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('fremmoede')) return;
    el('fmTilbage').addEventListener('click', () => { location.hash = ''; });
    el('fmDage').addEventListener('click', (e) => {
        const k = e.target.closest('[data-dato]');
        if (k) aabn(liste.hold.id, k.dataset.dato);
    });
    el('fmSpillere').addEventListener('click', (e) => {
        const k = e.target.closest('[data-moedt]');
        if (k) saet(Number(k.closest('[data-medlem]').dataset.medlem), k.dataset.moedt === '1', k);
    });
    el('fmResten').addEventListener('click', restenErMoedt);
    el('fmAflys').addEventListener('click', () => window.Aflys.aabn(liste.hold.id, {
        dato: liste.dato >= liste.idag ? liste.dato : null,
        efter: () => { alleHold = null; aabn(liste.hold.id, liste.dato); }
    }));
    el('fmBillederBtn').addEventListener('click', () => window.HoldBilleder.aabn(liste.hold.id));
    window.addEventListener('hashchange', vis);
    vis();
});

function vis() {
    const id = Number(location.hash.slice(1));
    el('fmHold').hidden = !!id;
    el('fmListe').hidden = !id;
    if (id) aabn(id); else hentHold();
}

async function hentHold() {
    const ud = el('fmHoldListe');
    try {
        const data = await api.getTraening();
        alleHold = data.hold;
        const GRUPPER = ['ungdom', 'senior', 'motionist'];
        const hold = data.hold.filter(h => !h.slut)
            .sort((a, b) => GRUPPER.indexOf(a.gruppe) - GRUPPER.indexOf(b.gruppe) || a.navn.localeCompare(b.navn, 'da', { numeric: true }));
        // Sted og bane: klubben kan have flere haller, så hallen skal med
        const sted = (t) => [t.hal, t.baner && window.Ugeplan.baneTekst(t.baner)].filter(Boolean).join(' · ');
        const tider = (h, idag) => (idag ? [...new Set(h.iDag.map(sted))].filter(Boolean)
            : h.tider.length ? h.tider.map(t => [`${UGEDAGE[t.ugedag - 1]} ${kl(t.fra)}–${kl(t.til)}`, sted(t)].filter(Boolean).join(' · ')) : ['Ingen træningstid endnu'])
            .map(l => `${escapeHtml(l)}<br>`).join('');
        const kort = (h, idag) => `
            <a class="am-kort fm-hold" href="#${h.id}">
                <strong>${idag ? `<span class="fm-kl">${h.iDag.map(t => `${kl(t.fra)}–${kl(t.til)}`).join(' og ')}</span> ` : ''}${escapeHtml(h.navn)}${(h.aflyste || []).length ? ` <span class="maerke maerke--fare">${h.aflyste[0].dato === data.idag ? 'Aflyst i dag' : `Aflyst ${dagTekst(h.aflyste[0].dato)}`}</span>` : ''}</strong>
                <span class="am-lille">${tider(h, idag)}${h.spillere.length} ${h.spillere.length === 1 ? 'spiller' : 'spillere'}${h.traener ? ` · ${escapeHtml(h.traener)}` : ''}</span>
            </a>`;
        const nu = iDag();
        const andre = hold.filter(h => !nu.includes(h));
        ud.innerHTML = hold.length
            ? (nu.length ? `<h2 class="fm-afsnit">I dag</h2>${nu.map(h => kort(h, true)).join('')}` : '')
                + (andre.length ? `${nu.length ? '<h2 class="fm-afsnit">Andre dage</h2>' : ''}${andre.map(h => kort(h, false)).join('')}` : '')
            : `<p class="am-lille">${data.maaStyre ? 'Der er ingen hold endnu. De oprettes under Træningshold.' : 'Du er ikke sat på nogen hold endnu. Klubben sætter dig på under Træningshold.'}</p>`;
    } catch (e) {
        ud.innerHTML = `<p class="tekst-fare">Holdene kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

// Øverst på et holds liste: dagens hold, så træneren skifter til det næste med ét tryk
function tegnIdag(id) {
    const nu = iDag();
    const ud = el('fmIdag');
    ud.hidden = !(nu.length > 1 && nu.some(h => h.id === id));
    if (ud.hidden) return;
    ud.innerHTML = nu.map(h => `<a class="am-chip" href="#${h.id}"${h.id === id ? ' aria-current="true"' : ''}>${kl(h.iDag[0].fra)} ${escapeHtml(h.navn)}</a>`).join('');
}

async function aabn(id, dato) {
    try {
        liste = await api.getFremmoede(id, dato);
        tegn();
        if (!alleHold) alleHold = (await api.getTraening()).hold;
        tegnIdag(id);
    } catch (e) {
        el('fmBillederBtn').hidden = el('fmIdag').hidden = el('fmResten').hidden = el('fmAflys').hidden = el('fmAflyst').hidden = true;
        el('fmNavn').textContent = 'Fremmøde';
        el('fmTid').textContent = '';
        el('fmDage').innerHTML = '';
        el('fmTal').textContent = '';
        el('fmBilleder').hidden = true;
        el('fmSpillere').innerHTML = `<p class="tekst-fare">${escapeHtml(e.message)}</p>`;
    }
}

function tegn() {
    const { hold, dage, dato, idag, spillere, aflyst, aflyste } = liste;
    el('fmNavn').textContent = hold.navn;
    el('fmTid').textContent = hold.tidTekst;
    el('fmDage').innerHTML = dage.map(d =>
        `<button type="button" class="am-chip" data-dato="${d}" aria-pressed="${d === dato}"${d > idag ? ' disabled title="Dagen er ikke kommet endnu"' : ''}>${d === idag ? 'I dag' : dagTekst(d)}${aflyste.includes(d) ? ' <span class="maerke maerke--fare">Aflyst</span>' : ''}</button>`).join('');
    el('fmAflys').hidden = !liste.medAflysning;
    el('fmBillederBtn').hidden = false;
    el('fmAflyst').hidden = !aflyst;
    el('fmAflyst').innerHTML = aflyst ? `<strong>Træningen er aflyst${aflyst.af ? ` af ${escapeHtml(aflyst.af)}` : ''}</strong>${aflyst.besked ? `<br>${escapeHtml(aflyst.besked)}` : ''}` : '';
    // Hvem har familien sagt nej til at vise på billeder?
    const nej = liste.nejTilBilleder || [];
    el('fmBilleder').hidden = !nej.length;
    el('fmBilleder').textContent = nej.length ? `Må ikke vises på billeder: ${nej.join(', ')}.` : '';
    const ud = el('fmSpillere');
    el('fmResten').hidden = true;
    if (!dato) {
        el('fmTal').textContent = '';
        ud.innerHTML = '<p class="am-lille">Holdet har ingen træningsdage endnu. Træningstid og sæson sættes under Træningshold.</p>';
        return;
    }
    if (!spillere.length) {
        el('fmTal').textContent = '';
        ud.innerHTML = '<p class="am-lille">Der er ingen spillere på holdet endnu.</p>';
        return;
    }
    const laast = dato > idag || !!aflyst;
    ud.innerHTML = spillere.map(s => `
        <div class="fm-spiller" data-medlem="${s.medlem_id}">
            <div><strong>${escapeHtml(s.navn)}</strong>
                ${s.kontakt ? `<div class="am-lille">${escapeHtml(s.kontakt.navn)} <a href="tel:${escapeHtml(s.kontakt.telefon.replace(/[^\d+]/g, ''))}">${escapeHtml(s.kontakt.telefon)}</a></div>` : ''}</div>
            <div class="fm-knapper" role="group" aria-label="${escapeHtml(s.navn)}">
                <button type="button" class="fm-knap fm-knap--ja" data-moedt="1" aria-pressed="${s.moedt === true}"${laast ? ' disabled' : ''}>Mødt</button>
                <button type="button" class="fm-knap fm-knap--nej" data-moedt="0" aria-pressed="${s.moedt === false}"${laast ? ' disabled' : ''}>Ikke</button>
            </div>
        </div>`).join('');
    if (aflyst) el('fmTal').textContent = ''; else tael();
}

function tael() {
    const moedt = liste.spillere.filter(s => s.moedt === true).length;
    const mangler = liste.spillere.filter(s => s.moedt === null).length;
    el('fmTal').textContent = `${moedt} af ${liste.spillere.length} mødt${mangler ? ` · ${mangler} mangler et kryds` : ''}`;
    el('fmResten').hidden = !mangler || liste.dato > liste.idag;
}

// Tryk på den valgte knap igen fjerner krydset
async function saet(medlemId, moedt, knap) {
    const s = liste.spillere.find(x => x.medlem_id === medlemId);
    if (!s) return;
    const foer = s.moedt;
    const ny = foer === moedt ? null : moedt;
    const vis = (v) => {
        s.moedt = v;
        const r = knap.closest('.fm-spiller');
        r.querySelector('[data-moedt="1"]').setAttribute('aria-pressed', String(v === true));
        r.querySelector('[data-moedt="0"]').setAttribute('aria-pressed', String(v === false));
        tael();
    };
    vis(ny);   // med det samme — og tilbage igen, hvis det ikke blev gemt
    try {
        await api.saetFremmoede(liste.hold.id, liste.dato, medlemId, ny);
    } catch (e) {
        vis(foer);
        showMessage('Krydset blev ikke gemt', e.message);
    }
}

// De fleste er som regel mødt: kryds dem, der mangler, og lad resten blive mødt med ét tryk
async function restenErMoedt() {
    const { hold, dato } = liste;
    const knap = el('fmResten');
    knap.disabled = true;
    try {
        for (const s of liste.spillere.filter(x => x.moedt === null)) {
            if (s.moedt !== null) continue;   // krydset i hånden imens
            await api.saetFremmoede(hold.id, dato, s.medlem_id, true);
            s.moedt = true;
        }
    } catch (e) {
        showMessage('Ikke alle kryds blev gemt', e.message);
    }
    knap.disabled = false;
    if (liste.hold.id === hold.id && liste.dato === dato) tegn();
}
