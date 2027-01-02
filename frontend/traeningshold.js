// Træningshold (traeningshold.html): klubbens hold som kort — tider, baner, træner,
// pladser og venteliste. Et hold rettes i skuffen, spillerne sættes på i en anden,
// og ferierne gælder alle hold. Klubstyring, slået til pr. klub i super-admin.
// Serveren: backend/routes/traening.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;

const GRUPPER = [['ungdom', 'Ungdom'], ['senior', 'Senior'], ['motionist', 'Motionister']];
const DAGE = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
let data = { hold: [], kladder: [], fridage: [], haller: [], standard: {}, idag: '' };
let medlemmer = null;      // de aktive medlemmer, hentes første gang spillerne åbnes
let filter = 'alle';
let aaben = null;          // id på holdet i en skuffe, 'ny' eller null
let gemmer = false;
let visning = 'hold';      // 'hold' (kortene), 'plan' (ugeplanen) eller 'naeste' (kladden til næste sæson, js/naeste-saeson.js)
let nyKladde = null;       // datoerne til et nyt hold i kladden, mens skuffen er åben
const findHold = (id) => [...data.hold, ...data.kladder].find(x => x.id === id);

const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
const pladsTekst = (h) => (h.pladser ? `${h.spillere.length} af ${h.pladser} pladser` : `${h.spillere.length} ${h.spillere.length === 1 ? 'spiller' : 'spillere'}`);
// U9 før U11 (ikke bogstav for bogstav), og ungdom først
const iRaekkefoelge = (a, b) => GRUPPER.findIndex(g => g[0] === a.gruppe) - GRUPPER.findIndex(g => g[0] === b.gruppe) || a.navn.localeCompare(b.navn, 'da', { numeric: true });
const saeson = (iso) => { const [aar, md] = iso.split('-').map(Number); const s = md >= 7 ? aar : aar - 1; return `${s}/${String(s + 1).slice(2)}`; };

// Næste sæson er sin egen side i menuen (traeningshold.html#naeste): samme data, men kun planen for næste sæson
const naesteSide = () => location.hash === '#naeste';

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('traeningshold')) return;
    if (naesteSide()) visning = 'naeste';
    window.addEventListener('hashchange', async () => {
        const til = naesteSide() ? 'naeste' : 'hold';
        if ((til === 'naeste') === (visning === 'naeste')) return;
        // Væk fra en formular med rettelser, der ikke er gemt: spørg først, og bliv, hvis svaret er nej
        if (!await AdminUI.maaSkifte()) { history.replaceState(null, '', visning === 'naeste' ? '#naeste' : location.pathname); AdminMenu.saetAktiv(visning === 'naeste' ? 'naestesaeson' : 'traeningshold'); return; }
        visning = til;
        tegn();
        window.scrollTo(0, 0);
    });
    el('holdNy').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('holdNy').addEventListener('click', () => (visning === 'naeste' ? nytKladdeHold() : aabnHold('ny')));
    el('ferierBtn').addEventListener('click', aabnFerier);
    el('hallerBtn').addEventListener('click', aabnHaller);
    el('halNy').addEventListener('click', () => tilfoejHal());
    el('hallerForm').addEventListener('submit', (e) => { e.preventDefault(); gemHaller(); });
    document.querySelector('.am-indhold').addEventListener('click', async (e) => {
        const k = e.target.closest('[data-vis]');
        // Væk fra Næste sæson med rettelser, der ikke er gemt: spørg først
        if (k && k.dataset.vis !== visning && await AdminUI.maaSkifte()) { visning = k.dataset.vis; tegn(); }
    });
    el('holdChips').addEventListener('click', (e) => {
        const k = e.target.closest('[data-filter]');
        if (k) { filter = k.dataset.filter; tegn(); }
    });
    el('holdListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (!k) return;
        const id = Number(k.closest('[data-hold]').dataset.hold);
        if (k.dataset.goer === 'ret') aabnHold(id); else if (k.dataset.goer === 'side') window.HoldsideAdmin.aabn(id); else if (k.dataset.goer === 'mail') aabnMail(id); else if (k.dataset.goer === 'aflys') window.Aflys.aabn(id, { efter: hent }); else aabnSpillere(id);
    });
    el('holdPlan').addEventListener('click', (e) => {
        const k = e.target.closest('[data-hold]');
        if (k) aabnHold(Number(k.dataset.hold));
    });
    el('holdTraenere').addEventListener('change', traenerNavne);
    el('holdForm').elements.tilmelding_form.addEventListener('change', tilmeldingHjaelp);
    el('holdForm').elements.gruppe.addEventListener('change', tilmeldingHjaelp);
    el('spillerSomTilbud').addEventListener('change', tegnForslag);
    window.TilbudAdmin.start({ hold: () => data.hold, aaben: () => aaben, efter: async () => { await hent(); await window.Fordeling.hentIgen(); if (aaben && aaben !== 'ny' && el('spillerSkuffe').getAttribute('aria-hidden') === 'false') { tegnSpillere(); tegnForslag(); } } });
    window.NaesteSaeson.start({ data: () => data, hent: async (v = {}) => { if (v.visning) { visning = v.visning; if (v.visning !== 'naeste' && naesteSide()) history.replaceState(null, '', location.pathname); } await hent(); }, aabnHold, nytHold: nytKladdeHold });
    el('holdForm').addEventListener('submit', (e) => { e.preventDefault(); gemHold(); });
    el('tidNy').addEventListener('click', () => tilfoejTid());
    el('holdSlet').addEventListener('click', sletHold);
    el('spillerSoeg').addEventListener('input', tegnForslag);
    el('spillerForslag').addEventListener('click', (e) => {
        const k = e.target.closest('[data-medlem]');
        if (k) saetPaa(Number(k.dataset.medlem));
    });
    el('spillerListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (k) spillerHandling(k.dataset.goer, Number(k.closest('[data-medlem]').dataset.medlem));
    });
    el('mailForm').addEventListener('submit', (e) => { e.preventDefault(); sendMail(); });
    el('mailForm').elements.venteliste.addEventListener('change', () => hentMail());
    el('hjemmesideBtn').addEventListener('click', aabnHjemmeside);
    el('hjemmesideKopier').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(el('hjemmesideKode').value); } catch { el('hjemmesideKode').select(); document.execCommand('copy'); }
        AdminUI.kvittering('Koden er kopieret');
    });
    el('ferieNy').addEventListener('click', () => tilfoejFerie());
    el('ferieForm').addEventListener('submit', (e) => { e.preventDefault(); gemFerier(); });
    hent();
});

async function hent() {
    try {
        data = await api.getTraening(true);
        data.hold.sort(iRaekkefoelge);
        // Kladden til næste sæson står for sig: den er ikke med i holdene, ugeplanen eller tallene
        data.kladder = data.hold.filter(h => h.kladde);
        data.hold = data.hold.filter(h => !h.kladde);
        tegn();
    } catch (e) {
        el('holdListe').innerHTML = `<p class="tekst-fare">Holdene kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

function tegn() {
    const nu = data.hold.filter(h => !h.slut);
    const gamle = data.hold.filter(h => h.slut);
    el('holdAntal').textContent = nu.length ? `Sæson ${saeson(data.idag)} · ${nu.length} hold` : '';
    const chips = [['alle', 'Alle', nu.length], ...GRUPPER.map(([g, t]) => [g, t, nu.filter(h => h.gruppe === g).length]), ['slut', 'Tidligere sæsoner', gamle.length]];
    el('holdChips').innerHTML = data.hold.length < 2 ? '' : chips.filter(([id, , n]) => id === 'alle' || n)
        .map(([id, t, n]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${t} <span>${n}</span></button>`).join('');

    // Ugeplanen og de hold, der ligger oven i hinanden (kun denne sæsons hold)
    const sammen = window.Ugeplan.sammenfald(nu);
    const udenfor = window.Ugeplan.udenforHallen(nu, data.haller);
    el('holdSammenfald').hidden = !sammen.length && !udenfor.length;
    el('holdSammenfald').innerHTML = (sammen.length ? `<strong>${sammen.length === 1 ? 'To hold ligger oven i hinanden' : 'Der er hold, der ligger oven i hinanden'}</strong><ul>${sammen.map(s => `<li>${escapeHtml(window.Ugeplan.sammenfaldTekst(s))}</li>`).join('')}</ul>` : '')
        + (udenfor.length ? `<strong>Baner, hallen ikke har</strong><ul>${udenfor.map(u => `<li>${escapeHtml(window.Ugeplan.udenforTekst(u))}</li>`).join('')}</ul>` : '');
    for (const k of document.querySelectorAll('.am-indhold [data-vis]')) k.setAttribute('aria-pressed', String(k.dataset.vis === visning));
    el('holdPlan').hidden = visning !== 'plan';
    el('holdChips').hidden = el('holdListe').hidden = visning !== 'hold';
    el('naesteSaeson').hidden = visning !== 'naeste';
    // Næste sæson har sin egen titel og ingen af knapperne til denne sæson
    const ns = visning === 'naeste';
    el('holdTitel').textContent = ns ? 'Næste sæson' : 'Træningshold';
    el('holdAntal').hidden = el('holdTopKnapper').hidden = el('holdVisning').hidden = el('tilbudOverblik').hidden = ns;
    AdminMenu.saetAktiv(ns ? 'naestesaeson' : 'traeningshold');
    // Sæsonen nærmer sig, og kladden er stadig skjult for medlemmerne
    const skjult = window.NaesteSaeson.skjultKladde();
    el('holdKladdeAdvarsel').hidden = !skjult || visning === 'naeste';
    el('holdKladdeAdvarsel').innerHTML = skjult ? `<strong>${escapeHtml(skjult)}</strong> <a class="fd-brug" href="#naeste">Gå til Næste sæson</a>` : '';
    if (visning === 'naeste') { el('holdSammenfald').hidden = true; window.NaesteSaeson.tegn(); }
    if (visning === 'plan') el('holdPlan').innerHTML = window.Ugeplan.html(nu, { idag: data.idag, knap: true });

    const liste = el('holdListe');
    if (!data.hold.length) {
        liste.innerHTML = `<div class="am-kort"><p>Der er ingen hold endnu.</p>
            <p class="am-lille">Tryk på <strong>Nyt hold</strong>, og giv holdet et navn og en træningstid. Bagefter sætter I medlemmer på under Spillere${data.medMinside ? ', eller de melder sig selv til på Min side' : ''}.</p></div>`;
        return;
    }
    const viste = filter === 'slut' ? gamle : nu.filter(h => filter === 'alle' || h.gruppe === filter);
    liste.innerHTML = viste.map(h => {
        const fuldt = h.pladser && h.spillere.length >= h.pladser;
        const pct = h.pladser ? Math.min(100, Math.round(100 * h.spillere.length / h.pladser)) : 0;
        return `
        <section class="am-kort th-hold" data-hold="${h.id}">
            <h3>${escapeHtml(h.navn)}${!h.slut && h.saeson_start > data.idag ? ` <span class="maerke maerke--neutral">Fra ${h.saeson_start.split('-').reverse().map(Number).join('.')}</span>` : ''}</h3>
            <ul class="am-lille th-tider">${h.tider.length ? h.tider.map(t => `<li>${escapeHtml([`${DAGE[t.ugedag - 1]} ${t.fra.replace(':', '.')}–${t.til.replace(':', '.')}`, t.hal, t.baner && window.Ugeplan.baneTekst(t.baner)].filter(Boolean).join(' · '))}</li>`).join('') : '<li>Ingen træningstid endnu</li>'}</ul>
            <p class="am-lille">${h.traener ? `Træner: ${escapeHtml(h.traener)}<br>` : ''}${data.medBetaling ? `${h.pris ? `${kr(h.pris)} for sæsonen${h.rabat ? ' · kan give rabat' : ''}` : 'Ingen pris sat'}<br>` : ''}${h.slut ? '' : ({ aaben: 'Åben for tilmelding', aftale: 'Tilmelding efter aftale' }[h.tilmelding_form] || 'Lukket for tilmelding')}${h.alder ? ` · ${escapeHtml(h.alder)}` : ''}</p>
            ${(h.aflyste || []).length ? `<p class="up-aflyst">${window.Ugeplan.aflystTekst(h.aflyste.map(a => a.dato), data.idag)}</p>` : ''}
            ${h.pladser ? `<div class="th-bar"><i style="width:${pct}%"></i></div>` : ''}
            <p class="th-pladser"><strong>${pladsTekst(h)}</strong>${h.venteliste.length ? ` <span class="maerke maerke--afventer">Venteliste ${h.venteliste.length}</span>` : ''}${
                window.TilbudAdmin.holdt(h.id) ? ` <span class="maerke maerke--afventer">${window.TilbudAdmin.holdt(h.id)} tilbud ude</span>` : ''}${
                fuldt && !h.venteliste.length ? ' <span class="maerke maerke--neutral">Fuldt</span>' : ''}</p>
            <div class="am-knaprad">
                <button type="button" class="btn-secondary btn-sm" data-goer="spillere">Spillere</button>
                <a class="btn-secondary btn-sm" href="fremmoede.html#${h.id}">Fremmøde</a>
                <details class="am-mere"><summary class="btn-secondary btn-sm">Mere</summary><div class="am-mere__liste">
                    <button type="button" data-goer="ret">Ret holdet<small>Navn, tider, pladser${data.medBetaling ? ', pris' : ''} og træner</small></button>
                    ${h.slut ? '' : '<button type="button" data-goer="side">Holdets side<small>Beskrivelse og billeder, som alle kan se</small></button>'}
                    <button type="button" data-goer="mail">Send mail til holdet<small>Til spillerne og deres forældre</small></button>
                    ${data.medAflysning ? '<button type="button" data-goer="aflys">Aflys en træning<small>Holdet får besked på mail</small></button>' : ''}
                </div></details>
            </div>
        </section>`;
    }).join('') || '<p class="am-lille">Ingen hold i den gruppe.</p>';
}

// ── Skuffen: et hold ──

// Hvad de tre slags tilmelding betyder, og aldersgruppen kun på ungdomshold
function tilmeldingHjaelp() {
    const form = el('holdForm');
    el('holdTilmeldingHjaelp').textContent = {
        aaben: data.medMinside ? 'Medlemmer melder sig selv til på Min side, så længe der er plads.' : 'Holdet vises som åbent. Selv-tilmelding kræver, at Min side er slået til.',
        aftale: 'Holdet vises med knappen "Spørg om plads". I får en forespørgsel og giver et tilbud om plads på det hold, der passer.',
        lukket: 'Holdet vises ikke til tilmelding. Kun klubben sætter spillere på eller giver tilbud.'
    }[form.elements.tilmelding_form.value] || '';
    el('holdAlderFelt').hidden = form.elements.gruppe.value !== 'ungdom';
}

function tilfoejTid(t = {}) {
    const r = el('tidSkabelon').content.firstElementChild.cloneNode(true);
    // Hallen vælges kun, når klubben har skrevet sine haller (knappen Haller)
    const haller = data.haller || [];
    r.querySelector('[data-hal-felt]').hidden = !haller.length;
    r.querySelector('[data-t="hal"]').innerHTML = '<option value="">Ikke valgt</option>' + haller.map(h => `<option value="${escapeHtml(h.navn)}">${escapeHtml(h.navn)} (${h.baner} ${h.baner === 1 ? 'bane' : 'baner'})</option>`).join('');
    for (const f of ['ugedag', 'fra', 'til', 'baner', 'hal']) if (t[f] != null) r.querySelector(`[data-t="${f}"]`).value = t[f];
    el('holdTider').append(r);
}

// Et nyt hold i kladden til næste sæson. form: formularen "Planlæg næste sæson", når kladden er tom
function nytKladdeHold(form) {
    const d = window.NaesteSaeson.datoer();
    return aabnHold('ny', { start: (form && form.elements.start && form.elements.start.value) || d.start, slut: (form && form.elements.slut && form.elements.slut.value) || d.slut });
}

async function aabnHold(id, kladde = null) {
    if (!await AdminUI.skift()) return;
    const h = id === 'ny' ? null : findHold(id);
    if (!h && id !== 'ny') return;
    aaben = id;
    nyKladde = h ? null : kladde;
    const form = el('holdForm');
    form.reset();
    el('holdTitel').textContent = h ? `${h.navn}${h.kladde ? ' · kladde' : ''}` : (kladde ? 'Nyt hold til næste sæson' : 'Nyt hold');
    for (const f of ['navn', 'gruppe', 'traener', 'pladser', 'note']) form.elements[f].value = h ? (h[f] == null ? '' : h[f]) : (f === 'gruppe' ? 'ungdom' : '');
    form.elements.saeson_start.value = h ? h.saeson_start : (kladde || data.standard).start;
    form.elements.saeson_slut.value = h ? h.saeson_slut : (kladde || data.standard).slut;
    form.elements.tilmelding_form.value = h ? h.tilmelding_form || 'lukket' : 'lukket';
    const ALDRE = [9, 11, 13, 15, 17, 19];
    for (const f of ['alder_fra', 'alder_til']) {
        form.elements[f].innerHTML = '<option value="">Ikke valgt</option>' + ALDRE.map(a => `<option value="${a}">U${a}</option>`).join('');
        form.elements[f].value = h && h[f] ? h[f] : '';
    }
    tilmeldingHjaelp();
    el('holdPrisFelt').hidden = !data.medBetaling;
    form.elements.pris.value = h && h.pris ? h.pris : '';
    form.elements.rabat.checked = !!(h && h.rabat);
    tegnTraenere(h);
    el('holdTider').replaceChildren();
    (h && h.tider.length ? h.tider : [{}]).forEach(tilfoejTid);
    el('holdSlet').hidden = !h;
    el('holdFlere').open = false;
    el('holdFlere').querySelector('summary').textContent = `Sæson (${form.elements.saeson_start.value.split('-').reverse().join('.')} til ${form.elements.saeson_slut.value.split('-').reverse().join('.')}) og note`;
    AdminUI.aabnSkuffe(el('holdSkuffe'), { form, vedLuk: () => { aaben = null; nyKladde = null; } });
    if (!h) form.elements.navn.focus();
}

// Trænerne: dem med rollen (Medlemmer) og dem, der er på holdet nu. Klubbens øvrige brugere er foldet sammen
function tegnTraenere(h) {
    const paa = (p) => !!h && (p.bruger_id ? (h.traenere || []).includes(p.bruger_id) : (h.medlemstraenere || []).includes(p.medlem_id));
    const boks = (p) => `
        <label class="th-traener"><input type="checkbox" data-${p.bruger_id ? 'bruger' : 'medlem'}="${p.bruger_id || p.medlem_id}" data-navn="${escapeHtml(p.navn)}"${paa(p) ? ' checked' : ''}> ${escapeHtml(p.navn)}${p.bruger_id ? '' : ' <span class="am-lille">uden login</span>'}</label>`;
    const alle = [...(data.personer || [])].sort((a, b) => a.navn.localeCompare(b.navn, 'da'));
    const foerst = alle.filter(p => p.rolle || paa(p));
    const andre = alle.filter(p => !foerst.includes(p));
    el('holdTraenere').innerHTML = !foerst.length ? andre.map(boks).join('') || '<p class="am-lille">Der er ingen at vælge endnu.</p>'
        : foerst.map(boks).join('') + (andre.length ? `<details class="medlem-svar th-andre"><summary>Andre med login</summary><div class="th-traenere">${andre.map(boks).join('')}</div></details>` : '');
}

// Navnet, medlemmerne ser, følger de valgte trænere, så længe det ikke er skrevet i hånden
function traenerNavne(e) {
    if (!e.target.dataset.navn) return;
    const felt = el('holdForm').elements.traener;
    const navne = (undtagen) => [...document.querySelectorAll('#holdTraenere input')].filter(i => (i === undtagen ? !i.checked : i.checked)).map(i => i.dataset.navn).join(', ');
    if (!felt.value.trim() || felt.value.trim() === navne(e.target)) felt.value = navne(null).slice(0, 120);
}

async function gemHold() {
    if (gemmer) return;
    const form = el('holdForm');
    const hold = { tider: [...document.querySelectorAll('#holdTider .th-tid')].map(r =>
        Object.fromEntries(['ugedag', 'fra', 'til', 'baner', 'hal'].map(f => [f, r.querySelector(`[data-t="${f}"]`).value]))) };
    for (const f of ['navn', 'gruppe', 'traener', 'pladser', 'note', 'saeson_start', 'saeson_slut']) hold[f] = form.elements[f].value.trim();
    for (const f of ['tilmelding_form', 'alder_fra', 'alder_til']) hold[f] = form.elements[f].value;
    hold.pris = form.elements.pris.value.trim();
    hold.rabat = form.elements.rabat.checked;
    hold.traenere = [...document.querySelectorAll('#holdTraenere input[data-bruger]:checked')].map(i => Number(i.dataset.bruger));
    hold.medlemstraenere = [...document.querySelectorAll('#holdTraenere input[data-medlem]:checked')].map(i => Number(i.dataset.medlem));
    if (aaben === 'ny' && nyKladde) hold.kladde = true;
    gemmer = true;
    try {
        const gemt = await api.gemTraeningshold(aaben === 'ny' ? null : aaben, hold);
        const gemtId = aaben === 'ny' ? gemt.id : aaben;
        AdminUI.lukSkuffe(el('holdSkuffe'));
        AdminUI.kvittering('Gemt');
        await hent();
        // Holdet er gemt — men sig til, hvis det nu ligger oven i et andet
        const ramt = window.Ugeplan.sammenfald(data.hold.filter(h => !h.slut)).filter(s => s.a.id === gemtId || s.b.id === gemtId);
        const gl = gemt.tilbud_gammel_pris;
        if (gl) showMessage('Tilbud er sendt med den gamle pris', `${gl.antal} ${gl.antal === 1 ? 'familie har' : 'familier har'} fået et tilbud på holdet til en lavere pris (${Number(gl.pris).toLocaleString("da-DK")} kr.). Siger de ja, betaler de den pris, der stod i tilbuddet.`);
        else if (ramt.length) showMessage('Holdet ligger oven i et andet', `Holdet er gemt, men ${ramt.map(s => window.Ugeplan.sammenfaldTekst(s)).join(', og ')}. Ret tiden eller banerne, hvis det er en fejl.`);
    } catch (e) {
        fejl('Holdet blev ikke gemt', e);
    } finally {
        gemmer = false;
    }
}

async function sletHold() {
    const h = findHold(aaben);
    if (!h || gemmer) return;
    const paa = h.spillere.length + h.venteliste.length;
    if (!await confirmDialog(`Slet ${h.navn}?`,
        `Holdet${paa ? `, dets ${paa} ${paa === 1 ? 'tilmelding' : 'tilmeldinger'}` : ''} og dets fremmøde fjernes og kan ikke hentes tilbage. Medlemmerne selv bliver ikke slettet.`,
        { okText: 'Slet hold', danger: true })) return;
    gemmer = true;
    try {
        await api.sletTraeningshold(h.id);
        AdminUI.lukSkuffe(el('holdSkuffe'));
        AdminUI.kvittering('Slettet');
        await hent();
    } catch (e) {
        fejl('Holdet blev ikke slettet', e);
    } finally {
        gemmer = false;
    }
}

// ── Skuffen: spillere og venteliste ──

async function aabnSpillere(id) {
    if (!await AdminUI.skift()) return;
    aaben = id;
    el('spillerSoeg').value = '';
    tegnSpillere();
    AdminUI.aabnSkuffe(el('spillerSkuffe'), { vedLuk: () => { aaben = null; } });
    if (!medlemmer) {
        try { medlemmer = await api.getTraeningMedlemmer(); } catch (e) { fejl('Medlemmerne kunne ikke hentes', e); }
    }
    tegnForslag();
}

function tegnSpillere() {
    const h = data.hold.find(x => x.id === aaben);
    if (!h) return;
    el('spillerTitel').textContent = h.navn;
    const ledige = h.pladser ? h.pladser - h.spillere.length : null;
    window.TilbudAdmin.tegnHold(h.id);
    el('spillerUnder').textContent = `${pladsTekst(h)}${ledige > 0 ? ` · ${ledige} ${ledige === 1 ? 'ledig' : 'ledige'}` : ''}${h.venteliste.length ? ` · venteliste ${h.venteliste.length}` : ''}`;
    const raekke = (s, nr) => `
        <tr data-medlem="${s.medlem_id}">
            <td>${nr ? `<span class="am-lille">${nr}.</span> ` : ''}${escapeHtml(s.navn)}${s.aldersgruppe && s.aldersgruppe !== 'Senior' ? ` <span class="maerke maerke--kategori">${s.aldersgruppe}</span>` : ''}
                ${s.gange ? `<div class="am-lille">Mødt ${s.moedt} af ${s.gange} gange</div>` : ''}</td>
            <td class="th-knapper">${nr ? '<button type="button" class="btn-secondary btn-sm" data-goer="plads">Giv plads</button>' : ''}
                <button type="button" class="btn-secondary btn-sm" data-goer="af" aria-label="Tag ${escapeHtml(s.navn)} af holdet">Tag af</button></td>
        </tr>`;
    el('spillerListe').innerHTML = `
        <h3 class="skuffe__afsnit">På holdet</h3>
        ${h.spillere.length ? `<table class="am-tabel"><tbody>${h.spillere.map(s => raekke(s)).join('')}</tbody></table>` : '<p class="am-lille">Ingen endnu.</p>'}
        ${h.venteliste.length ? `<h3 class="skuffe__afsnit">Venteliste</h3>
        <table class="am-tabel"><tbody>${h.venteliste.map((s, i) => raekke(s, i + 1)).join('')}</tbody></table>
        <p class="am-lille">Ventelisten står i den rækkefølge, de kom. En ledig plads gives ikke automatisk: tryk Giv plads.</p>` : ''}`;
}

function tegnForslag() {
    const h = data.hold.find(x => x.id === aaben);
    const soeg = el('spillerSoeg').value.trim().toLowerCase();
    if (!h || !medlemmer || !soeg) { el('spillerForslag').innerHTML = ''; return; }
    const paa = new Set([...h.spillere, ...h.venteliste].map(s => s.medlem_id));
    const fundne = medlemmer.filter(m => !paa.has(m.id) && !window.TilbudAdmin.harTilbud(h.id, m.id) && m.navn.toLowerCase().includes(soeg)).slice(0, 8);
    el('spillerForslag').innerHTML = fundne.length
        ? fundne.map(m => `<button type="button" class="am-chip" data-medlem="${m.id}">${escapeHtml(m.navn)}${m.aldersgruppe && m.aldersgruppe !== 'Senior' ? ` <span>${m.aldersgruppe}</span>` : ''}</button>`).join('')
        : '<p class="am-lille">Ingen medlemmer passer. Nye medlemmer oprettes under Medlemmer.</p>';
}

async function saetPaa(medlemId) {
    if (gemmer) return;
    if (el('spillerSomTilbud').checked) {
        const m = (medlemmer || []).find(x => x.id === medlemId);
        el('spillerSoeg').value = '';
        return window.TilbudAdmin.giv({ medlem_id: medlemId, navn: m ? m.navn : '' }, aaben);
    }
    gemmer = true;
    try {
        const svar = await api.saetPaaHold(aaben, medlemId);
        AdminUI.kvittering(svar.status === 'venteliste' ? 'Holdet er fuldt: sat på venteliste' : 'Sat på holdet');
        el('spillerSoeg').value = '';
        await hent();
        tegnSpillere();
        tegnForslag();
        el('spillerSoeg').focus();
    } catch (e) {
        fejl('Det lykkedes ikke', e);
    } finally {
        gemmer = false;
    }
}

async function spillerHandling(hvad, medlemId) {
    if (gemmer) return;
    gemmer = true;
    try {
        if (hvad === 'plads') await api.saetHoldStatus(aaben, medlemId, 'plads');
        else await api.tagAfHold(aaben, medlemId);
        AdminUI.kvittering(hvad === 'plads' ? 'Har fået plads' : 'Taget af holdet');
        await hent();
        tegnSpillere();
        tegnForslag();
    } catch (e) {
        fejl('Det lykkedes ikke', e);
    } finally {
        gemmer = false;
    }
}

// ── Skuffen: ferier og lukkedage ──

function tilfoejFerie(f = {}) {
    const r = el('ferieSkabelon').content.firstElementChild.cloneNode(true);
    for (const k of ['navn', 'fra', 'til']) if (f[k]) r.querySelector(`[data-f="${k}"]`).value = f[k];
    el('ferieListe').append(r);
}

async function aabnFerier() {
    if (!await AdminUI.skift()) return;
    el('ferieListe').replaceChildren();
    (data.fridage.length ? data.fridage : [{}]).forEach(tilfoejFerie);
    AdminUI.aabnSkuffe(el('ferieSkuffe'), { form: el('ferieForm') });
}

async function gemFerier() {
    if (gemmer) return;
    const fridage = [...document.querySelectorAll('#ferieListe .th-ferie')]
        .map(r => Object.fromEntries(['navn', 'fra', 'til'].map(k => [k, r.querySelector(`[data-f="${k}"]`).value])))
        .filter(f => f.fra || f.til);
    gemmer = true;
    try {
        await api.gemFridage(fridage);
        AdminUI.lukSkuffe(el('ferieSkuffe'));
        AdminUI.kvittering('Gemt');
        await hent();
    } catch (e) {
        fejl('Ferierne blev ikke gemt', e);
    } finally {
        gemmer = false;
    }
}

// ── Skuffen: mail til et hold ──

let mailHold = null;

async function hentMail() {
    const f = el('mailForm');
    try {
        const m = await api.getHoldMail(mailHold, f.elements.venteliste.checked);
        el('mailLukket').hidden = m.mail;
        el('mailSend').disabled = !m.mail || !m.modtagere;
        el('mailHvem').textContent = m.modtagere
            ? `Går til ${m.modtagere} ${m.modtagere === 1 ? 'mailadresse' : 'mailadresser'}: medlemmerne selv og de voksne i deres familier. Hver får sin egen mail og kan ikke se de andre.${m.uden ? ` ${m.uden} på holdet har ingen mailadresse.` : ''}`
            : 'Ingen på holdet har en mailadresse endnu.';
        if (!f.elements.svarTil.value) f.elements.svarTil.value = m.svarTil || '';
        if (m.afsender) el('mailSvar').textContent = `Mailen sendes fra ${m.afsender}. Tomt = svar går dertil.`;
        el('mailSidst').innerHTML = m.sidst.length ? `<h3 class="skuffe__afsnit">Sendt før</h3>` + m.sidst.map(x =>
            `<p class="am-lille"><strong>${escapeHtml(x.emne)}</strong><br>${escapeHtml(new Date(x.sendt).toLocaleString('da-DK', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))} · ${x.antal} mails · ${escapeHtml(x.af)}</p>`).join('') : '';
    } catch (e) { fejl('Modtagerne kunne ikke hentes', e); }
}

async function aabnMail(id) {
    if (!await AdminUI.skift()) return;
    const h = data.hold.find(x => x.id === id);
    if (!h) return;
    mailHold = id;
    const f = el('mailForm');
    f.reset();
    el('mailTitel').textContent = `Mail til ${h.navn}`;
    el('mailVentelisteFelt').hidden = !h.venteliste.length;
    el('mailHvem').textContent = '';
    AdminUI.aabnSkuffe(el('mailSkuffe'), { form: f, felter: ['emne', 'tekst'] });
    hentMail();
}

async function sendMail() {
    if (gemmer) return;
    const f = el('mailForm');
    gemmer = true;
    el('mailSend').disabled = true;
    try {
        const svar = await api.sendHoldMail(mailHold, { emne: f.elements.emne.value, tekst: f.elements.tekst.value, svarTil: f.elements.svarTil.value, venteliste: f.elements.venteliste.checked });
        AdminUI.lukSkuffe(el('mailSkuffe'));
        if (svar.fejlet) showMessage('Ikke alle fik mailen', `${svar.sendt} mails blev sendt, og ${svar.fejlet} kunne ikke sendes.`);
        else AdminUI.kvittering(`Sendt til ${svar.sendt} ${svar.sendt === 1 ? 'mailadresse' : 'mailadresser'}`);
    } catch (e) { fejl('Mailen blev ikke sendt', e); }
    gemmer = false;
    el('mailSend').disabled = false;
}

// ── Skuffen: holdene på klubbens egen hjemmeside ──

async function aabnHjemmeside() {
    if (!await AdminUI.skift()) return;
    const adr = `${location.origin}/hold-oversigt.html`;
    el('hjemmesideLink').href = adr;
    el('hjemmesideLink').textContent = `Se siden: ${adr.replace(/^https?:\/\//, '')}`;
    el('hjemmesideKode').value = `<iframe src="${adr}" title="Træningshold" loading="lazy" style="width:100%;height:900px;border:0"></iframe>`;
    el('hjemmesideIngen').hidden = data.hold.some(h => !h.slut && ['aaben', 'aftale'].includes(h.tilmelding_form));
    AdminUI.aabnSkuffe(el('hjemmesideSkuffe'));
}

// ── Skuffen: klubbens haller ──

function tilfoejHal(h = {}) {
    const r = el('halSkabelon').content.firstElementChild.cloneNode(true);
    r.querySelector('[data-h="navn"]').value = h.navn || '';
    r.querySelector('[data-h="baner"]').value = h.baner || '';
    r.dataset.foer = h.navn || '';   // så træningstiderne kan følge med, hvis hallen får nyt navn
    el('hallerListe').append(r);
}

async function aabnHaller() {
    if (!await AdminUI.skift()) return;
    el('hallerListe').replaceChildren();
    (data.haller.length ? data.haller : [{}, {}]).forEach(tilfoejHal);
    AdminUI.aabnSkuffe(el('hallerSkuffe'), { form: el('hallerForm') });
}

async function gemHaller() {
    if (gemmer) return;
    const raekker = [...document.querySelectorAll('#hallerListe .th-hal')].map(r => ({ foer: r.dataset.foer, navn: r.querySelector('[data-h="navn"]').value.trim(), baner: r.querySelector('[data-h="baner"]').value.trim() }));
    gemmer = true;
    try {
        await api.gemHaller(raekker.map(({ navn, baner }) => ({ navn, baner })), raekker.filter(r => r.foer && r.navn && r.foer !== r.navn).map(r => ({ fra: r.foer, til: r.navn })));
        AdminUI.lukSkuffe(el('hallerSkuffe'));
        AdminUI.kvittering('Gemt');
        await hent();
    } catch (e) {
        fejl('Hallerne blev ikke gemt', e);
    } finally {
        gemmer = false;
    }
}
