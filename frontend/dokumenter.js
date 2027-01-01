// Dokumenter (dokumenter.html): fælles filer for bestyrelsen, klubbens udvalg og trænerne, en fane pr.
// udvalg og filerne i mapper, som kan ligge inden i hinanden. Adressen (#udvalg/mappe) følger
// med, så browserens tilbageknap går en mappe op. Man ser kun de udvalg, man er med i; hvem der er med, vælges på
// medlemmets fane Adgang (js/medlem-adgang.js). Serveren: backend/routes/dokumenter.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
const HUSK = 'dokumenterUdvalg', HUSK_ORDEN = 'dokumenterOrden';
const ENDELSER = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'heic'];

let data = { udvalg: [] };
let udvalg = null;         // det åbne
let filer = [], papirkurv = [], mapper = [];
let mappe = 0;             // den åbne; 0 = øverst
let soeg = '';
let orden = 'nyeste';      // en af ORDEN
try { orden = localStorage.getItem(HUSK_ORDEN) || orden; } catch { /* privat vindue */ }
let valgte = [];           // filer, der skal lægges op
let maerket = new Set();    // markerede rækker: "f12" (fil) og "m3" (mappe)
let nyMappe = 0;           // … og mappen, man stod i, da skuffen blev åbnet
let optaget = false;
let omLidt = null;          // henter listen igen, mens en video gøres klar

const endelseAf = (fil) => (fil.name.split('.').pop() || '').toLowerCase();
const erVideo = (fil) => !!data.video && data.video.endelser.includes(endelseAf(fil));
const erTraenere = () => udvalg.slags === 'traener';
const hvemMister = () => (erTraenere() ? 'alle trænere' : 'alle i udvalget');
const VIDEO_STATUS = {
    venter: ['Gøres klar …', 'Serveren gør videoen klar. Det tager som regel et par minutter, og du kan godt lukke siden imens.'],
    lang: ['Er for lang', 'Videoen er for lang. Klip den kortere på telefonen, og læg den op igen. Denne kan slettes.'],
    laes: ['Kunne ikke bruges', 'Videoen kunne ikke læses. Prøv at optage den igen, eller læg den op fra telefonen, den er optaget på. Denne kan slettes.']
};
const erImens = (id) => !udvalg || udvalg.id !== id;
const efterNavn = (a, b) => a.navn.localeCompare(b.navn, 'da', { numeric: true });
// Mapperne ligger altid først, efter navn. Serveren giver filerne med den nyeste øverst
const ORDEN = {
    nyeste: ['Nyeste først', () => 0],
    aeldste: ['Ældste først', (a, b) => new Date(a.tid) - new Date(b.tid) || a.id - b.id],
    navn: ['Navn, A til Å', efterNavn],
    navnOmvendt: ['Navn, Å til A', (a, b) => efterNavn(b, a)]
};
if (!ORDEN[orden]) orden = 'nyeste';
const findMappe = (id) => mapper.find(m => m.id === id);
const vej = (id) => { const ud = []; for (let m = findMappe(id); m && !ud.includes(m); m = findMappe(m.over)) ud.unshift(m); return ud; };
const sti = (id) => vej(id).map(m => m.navn).join(' / ');
const iGren = (id, i) => i === 0 || vej(id).some(m => m.id === i);
const antalI = (id) => filer.filter(f => iGren(f.mappe, id)).length;
const iAlt = (id) => (antalI(id) ? filTal(antalI(id)) : 'Tom');
const filTal = (n) => `${n} ${n === 1 ? 'fil' : 'filer'}`;
const klokken = (d) => d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
function dag(iso) {
    const d = new Date(iso), nu = new Date();
    const dage = Math.round((new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
    if (dage === 0) return 'i dag';
    if (dage === 1) return 'i går';
    return d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short', ...(d.getFullYear() === nu.getFullYear() ? {} : { year: 'numeric' }) });
}
const type = (t) => `<span class="dok-type dok-type--${escapeHtml(t)}">${escapeHtml(t)}</span>`;

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('dokumenter')) return;
    el('dokNy').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('dokNy').addEventListener('click', aabnNy);
    el('dokFil').addEventListener('change', (e) => { vaelgFiler([...e.target.files]); e.target.value = ''; });
    const slip = el('dokSlip');
    for (const h of ['dragenter', 'dragover']) slip.addEventListener(h, (e) => { e.preventDefault(); slip.classList.add('dok-slip--over'); });
    for (const h of ['dragleave', 'drop']) slip.addEventListener(h, (e) => { e.preventDefault(); slip.classList.remove('dok-slip--over'); });
    slip.addEventListener('drop', (e) => vaelgFiler([...e.dataTransfer.files]));
    const form = el('dokNyForm');
    form.elements.link.addEventListener('input', tegnNy);
    klarTilTraek();
    el('dokOpretMappe').addEventListener('click', visNyMappe);
    window.addEventListener('hashchange', async () => {
        const [u, m, f] = adresse();
        if (!udvalg || !data.udvalg.some(x => x.id === u)) return;
        if (u !== udvalg.id) return aabnUdvalg(u, m);
        if (f && !FilVisning.erAaben()) return visIndhold(f);   // browserens frem-knap
        if (m === mappe) return;
        if (AdminUI.aabenSkuffe() && !await AdminUI.skift()) return;
        gaaTil(m);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); laegOp(); });
    el('dokFaner').addEventListener('click', async (e) => {
        const k = e.target.closest('[data-fane]');
        if (k && await AdminUI.skift()) aabnUdvalg(Number(k.dataset.fane));
    });
    el('dokMereListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (k) ({ papirkurv: visPapirkurv, mappe: visRetMappe, udvalg: visUdvalg })[k.dataset.goer]();
    });
    el('dokIndhold').addEventListener('click', (e) => {
        if (e.target.closest('.dok-vaelg')) return;
        const goer = e.target.closest('[data-valgte]');
        if (goer) return ({ hent: hentValgte, flyt: flytValgte, slet: sletValgte, intet: () => { maerket.clear(); tegnValgte(); } })[goer.dataset.valgte](goer);
        const m = e.target.closest('[data-mappe]');
        if (m) return gaaTil(Number(m.dataset.mappe), true);
        if (e.target.closest('[data-hvem]')) return visHvem();
        const r = e.target.closest('tr[data-fil]');
        if (r) visIndhold(Number(r.dataset.fil));
    });
    el('dokIndhold').addEventListener('change', (e) => {
        if (e.target.id === 'dokOrden') {
            orden = e.target.value;
            try { localStorage.setItem(HUSK_ORDEN, orden); } catch { /* privat vindue */ }
            return tegnFiler();
        }
        if (!e.target.closest('.dok-vaelg')) return;
        const til = e.target.checked;
        for (const b of e.target.id === 'dokAlle' ? el('dokRaekker').querySelectorAll('[data-maerk]') : [e.target]) maerket[til ? 'add' : 'delete'](b.dataset.maerk);
        tegnValgte();
    });
    el('dokIndhold').addEventListener('input', (e) => { if (e.target.id === 'dokSoeg') { soeg = e.target.value.trim().toLowerCase(); tegnFiler(); } });
    hent();
});

async function hent() {
    try { data = await api.getDokumenter(); } catch (e) {
        el('dokIndhold').innerHTML = `<p class="tekst-fare">Dokumenterne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    el('dokFil').accept = [...ENDELSER, ...data.video.endelser].map(e => `.${e}`).join(',') + ',video/*';
    el('dokTyper').textContent = `Word, Excel, PowerPoint, PDF, tekst og billeder, højst ${data.maksMb} MB pr. fil. Videoer på højst ${data.video.maksMinutter} minutter.`;
    const faner = el('dokFaner');
    faner.innerHTML = data.udvalg.map(u => `<button type="button" data-fane="${u.id}">${escapeHtml(u.navn)}</button>`).join('');
    faner.hidden = !data.udvalg.length;
    el('dokNy').hidden = el('dokOpretMappe').hidden = !data.udvalg.length;
    let sidst = 0;
    try { sidst = Number(localStorage.getItem(HUSK)); } catch { /* privat vindue */ }
    const [fraAdresse, m, fil] = adresse();
    const find = (id) => data.udvalg.find(x => x.id === id);
    const u = udvalg ? find(udvalg.id) : find(fraAdresse) || find(sidst);
    if (u || data.udvalg.length) {
        const herfra = u && u.id === fraAdresse;
        await aabnUdvalg((u || data.udvalg[0]).id, herfra ? m : 0);
        if (herfra && filer.some(f => f.id === fil)) visIndhold(fil);
        return;
    }
    udvalg = null;
    tegnMere();
    el('dokIndhold').innerHTML = `<div class="am-kort"><p>${data.styrer ? 'Du er ikke med i et udvalg.' : 'Du er ikke sat på et udvalg endnu.'}</p>
        <p class="am-lille">${data.styrer ? 'Bestyrelsen, udvalgene og trænerne kan have fælles filer her, og kun dem, der er med, kan åbne dem. Trænerne har deres egen mappe til øvelser. Vælg opgaven "Træner" eller "Bestyrelse eller udvalg" på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.' : 'Bed den, der styrer klubbens brugere, om at sætte dig på.'}</p></div>`;
}

const adresse = () => location.hash.slice(1).split('/').map(x => Number(x) || 0).concat(0, 0).slice(0, 3);

async function aabnUdvalg(id, start = 0) {
    const nyt = !udvalg || udvalg.id !== id;
    udvalg = data.udvalg.find(u => u.id === id);
    AdminUI.vaelgFane(el('dokFaner'), String(id));
    try { localStorage.setItem(HUSK, String(id)); } catch { /* privat vindue */ }
    if (nyt) { mappe = start; soeg = ''; maerket.clear(); el('dokIndhold').innerHTML = '<p class="am-lille">Henter …</p>'; }
    let svar;
    try { svar = await api.getDokumentFiler(id); } catch (e) {
        if (!erImens(id)) el('dokIndhold').innerHTML = `<p class="tekst-fare">Filerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    if (erImens(id)) return;   // en anden fane er åbnet imens
    ({ filer, papirkurv, mapper } = svar);
    if (mappe && !findMappe(mappe)) mappe = 0;   // slettet imens
    skrivAdresse(!nyt || !location.hash);
    tegn();
    ventPaaVideo();
}
// Er en video ved at blive gjort klar, hentes listen igen lidt efter. Kun rækkerne tegnes om
function ventPaaVideo() {
    clearTimeout(omLidt);
    if (!filer.some(f => f.video === 'venter')) return;
    const id = udvalg.id;
    omLidt = setTimeout(async () => {
        const svar = document.hidden || optaget ? null : await api.getDokumentFiler(id).catch(() => null);
        if (erImens(id)) return;
        if (svar && mapper.length === svar.mapper.length && filer.length === svar.filer.length) {
            ({ filer, papirkurv, mapper } = svar);
            tegnFiler();
        } else if (svar) return igen();
        ventPaaVideo();
    }, 8000);
}
// Et nyt trin i browserens historik, når man går til en anden mappe eller et andet udvalg
function skrivAdresse(erstat) {
    const ny = `#${udvalg.id}${mappe ? `/${mappe}` : ''}`;
    if (location.hash !== ny) history[erstat ? 'replaceState' : 'pushState'](null, '', ny);
}
function gaaTil(id, fokus = false) {
    mappe = findMappe(id) ? id : 0;
    soeg = '';
    maerket.clear();
    skrivAdresse(false);
    tegn();
    if (fokus) el('dokSti').querySelector('[aria-current]').focus({ preventScroll: true });
}
const igen = () => (udvalg ? aabnUdvalg(udvalg.id) : null);

function tegnMere() {
    const punkter = [
        udvalg && mappe && ['mappe', 'Ret mappen', `Omdøb, flyt eller slet ${escapeHtml(findMappe(mappe).navn)}`],
        udvalg && ['papirkurv', 'Papirkurv', papirkurv.length ? `${papirkurv.length} ting kan hentes tilbage` : 'Det slettede ligger her i 30 dage'],
        data.styrer && ['udvalg', 'Klubbens udvalg', 'Navne, og hvem der er med']
    ].filter(Boolean);
    el('dokMereListe').innerHTML = punkter.map(([goer, t, s]) => `<button type="button" data-goer="${goer}">${t}<small>${s}</small></button>`).join('');
    el('dokMere').hidden = !punkter.length;
    el('dokKnapper').hidden = !udvalg && !punkter.length;
}

function tegn() {
    tegnMere();
    const n = udvalg.medlemmer.length;
    el('dokIndhold').innerHTML = `
        <div class="dok-hvem"><span>${erTraenere() ? (n === 1 ? 'Kun du kan åbne filerne. Alle med opgaven Træner kommer med her.' : `Kun klubbens ${n} trænere kan åbne filerne.`) : n === 1 ? `Kun du er med i ${escapeHtml(udvalg.navn)}.` : `Kun de ${n} i ${escapeHtml(udvalg.navn)} kan åbne filerne.`}</span><button type="button" class="dok-link" data-hvem>Se hvem</button></div>
        ${!filer.length && !mapper.length
        ? `<div class="am-kort"><p>Her er ingen filer endnu.</p><p class="am-lille">${erTraenere() ? 'Tryk på <strong>Læg fil op</strong> for at dele en øvelse med de andre trænere. Det kan være en beskrivelse, et billede eller en video fra telefonen. Lav gerne mapper, fx Opvarmning, Teknik og Fodarbejde.' : 'Tryk på <strong>Læg fil op</strong> for at dele det første dokument, eller træk den herind. Begynd gerne med <strong>Ny mappe</strong>, fx Referater, Dagsordner og Økonomi.'}</p></div>`
        : `<div class="am-filtre"><input type="search" class="am-soeg" id="dokSoeg" placeholder="Søg i alle mapper" aria-label="Søg i alle mapper" value="${escapeHtml(soeg)}">
            <select id="dokOrden" aria-label="Rækkefølge">${Object.entries(ORDEN).map(([k, [t]]) => `<option value="${k}"${k === orden ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <nav class="dok-sti" id="dokSti" aria-label="Mappe"></nav>
        <section class="am-kort"><table class="am-tabel am-tabel--klik" id="dokTabel"><thead><tr><td class="dok-vaelg"><label><input type="checkbox" id="dokAlle" aria-label="Vælg alle"></label></td><th>Navn</th><th id="dokKolonne"></th><th>Senest ændret</th></tr></thead><tbody id="dokRaekker"></tbody></table><p class="am-lille" id="dokIngen" hidden></p></section>
        <div class="dok-valgte" id="dokValgteLinje" role="region" aria-label="Det valgte" hidden><strong aria-live="polite"></strong>
            <button type="button" class="btn-primary btn-sm" data-valgte="hent">Hent</button><button type="button" class="btn-secondary btn-sm" data-valgte="flyt">Flyt</button><button type="button" class="btn-danger btn-sm" data-valgte="slet">Slet …</button>
            <button type="button" class="btn-secondary btn-sm" data-valgte="intet" aria-label="Vælg intet">&times;</button></div>`}`;
    if (filer.length || mapper.length) tegnFiler();
}

function tegnFiler() {
    const trin = [{ id: 0, navn: udvalg.navn }, ...vej(mappe)];
    el('dokSti').innerHTML = trin.map((m, i) => (i === trin.length - 1 ? `<span aria-current="page" tabindex="-1">${escapeHtml(m.navn)}</span>` : `<button type="button" class="dok-link" data-mappe="${m.id}">${escapeHtml(m.navn)}</button><span aria-hidden="true">/</span>`)).join('');
    el('dokSti').hidden = !!soeg || !mappe;
    // Søgning går på tværs af alle mapper, og så vises det, hvor filen ligger
    const passer = (x) => x.navn.toLowerCase().includes(soeg);
    const visMapper = mapper.filter(m => (soeg ? passer(m) : m.over === mappe)).sort(orden === 'navnOmvendt' ? ORDEN.navnOmvendt[1] : efterNavn);
    const vis = filer.filter(f => (soeg ? passer(f) : f.mappe === mappe)).sort(ORDEN[orden][1]);
    el('dokKolonne').textContent = soeg ? 'Mappe' : '';
    const hvor = (id) => (soeg ? sti(id) || 'Øverst' : '');
    const nyest = (f) => (VIDEO_STATUS[f.video] ? VIDEO_STATUS[f.video][0] : `${f.af}, ${dag(f.tid)}`);
    const boks = (n, navn) => `<td class="dok-vaelg"><label><input type="checkbox" data-maerk="${n}" aria-label="Vælg ${escapeHtml(navn)}"></label></td>`;
    const under = (dele) => `<div class="am-lille dok-under">${dele.filter(Boolean).map(escapeHtml).join(' · ')}</div>`;
    el('dokRaekker').innerHTML = visMapper.map(m => `
        <tr data-mappe="${m.id}">${boks(`m${m.id}`, m.navn)}<td><div class="dok-navn"><span class="dok-type dok-type--mappe">${Ikon('mappe')}</span><div><button type="button" class="am-tabel__navn">${escapeHtml(m.navn)}</button>
            ${under([hvor(m.over), iAlt(m.id)])}</div></div></td><td>${escapeHtml(hvor(m.over))}</td><td class="am-lille">${iAlt(m.id)}</td></tr>`).join('')
        + vis.map(f => `
        <tr data-fil="${f.id}">${boks(`f${f.id}`, f.navn)}<td><div class="dok-navn">${type(f.type)}<div><button type="button" class="am-tabel__navn">${escapeHtml(f.navn)}</button>
            ${under([hvor(f.mappe), nyest(f)])}</div></div></td>
            <td>${escapeHtml(hvor(f.mappe))}</td><td class="am-lille">${escapeHtml(nyest(f))}</td></tr>`).join('');
    const tom = !vis.length && !visMapper.length;
    el('dokTabel').hidden = tom;
    el('dokIngen').hidden = !tom;
    el('dokIngen').textContent = soeg ? 'Ingen filer eller mapper passer.' : 'Mappen er tom. Det, du lægger op nu, kommer herind.';
    tegnValgte();
}

// ── Flere på én gang ──

/** Fluebenene og linjen med knapper. Kun det, man kan se, kan være valgt */
function tegnValgte() {
    const bokse = [...el('dokRaekker').querySelectorAll('[data-maerk]')];
    maerket = new Set(bokse.map(b => b.dataset.maerk).filter(n => maerket.has(n)));
    for (const b of bokse) {
        b.checked = maerket.has(b.dataset.maerk);
        b.closest('tr').classList.toggle('dok-er-valgt', b.checked);
    }
    el('dokAlle').checked = bokse.length > 0 && maerket.size === bokse.length;
    el('dokAlle').indeterminate = maerket.size > 0 && maerket.size < bokse.length;
    el('dokValgteLinje').hidden = !maerket.size;
    el('dokValgteLinje').querySelector('strong').textContent = `${maerket.size} valgt`;
}
const detValgte = () => {
    const ud = (bogstav) => [...maerket].filter(n => n[0] === bogstav).map(n => Number(n.slice(1)));
    return { filer: ud('f'), mapper: ud('m') };
};
const valgtTekst = ({ filer: f, mapper: m }) => [m.length && `${m.length} ${m.length === 1 ? 'mappe' : 'mapper'}`, f.length && filTal(f.length)].filter(Boolean).join(' og ');

async function hentValgte(knap) {
    const v = detValgte();
    const en = v.filer.length === 1 && !v.mapper.length && filer.find(f => f.id === v.filer[0]);
    const ikkeKlar = filer.find(f => VIDEO_STATUS[f.video] && (v.filer.includes(f.id) || v.mapper.some(x => iGren(f.mappe, x))));
    if (ikkeKlar) return void showMessage(`${ikkeKlar.navn} kan ikke hentes`, VIDEO_STATUS[ikkeKlar.video][1]);
    if (en && en.link) return void window.open(en.link, '_blank', 'noopener');
    knap.disabled = true;
    knap.textContent = 'Henter …';
    try {
        if (en) {   // én fil hentes, som den er
            const [u] = (await api.getDokument(en.id)).udgaver;
            FilVisning.gemSom(await api.hentDokumentUdgave(en.id, u.id), `${en.navn}.${u.endelse}`);
        } else {
            const navn = v.mapper.length === 1 && !v.filer.length ? findMappe(v.mapper[0]).navn : mappe ? findMappe(mappe).navn : udvalg.navn;
            FilVisning.gemSom(await api.hentDokumenter(udvalg.id, v), `${navn}.zip`);
        }
        maerket.clear();
        tegnValgte();
    } catch (e) { fejl('Det valgte kunne ikke hentes', e); }
    knap.disabled = false;
    knap.textContent = 'Hent';
}

async function flytValgte() {
    const v = detValgte(), u = udvalg.id;
    if (!await AdminUI.skift()) return;
    const ud = await skuffe(`Flyt ${valgtTekst(v)}`, `<form id="dokFlyt" autocomplete="off">
        <label class="am-felt">Flyt til<select name="til">${mappeValg(mappe, v.mapper)}</select></label>
        <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Flyt</button></div></form>`, { form: '#dokFlyt' });
    ud.onsubmit = async (e) => {
        e.preventDefault();
        try {
            await api.flytDokumenter(u, v, Number(e.target.elements.til.value));
            AdminUI.husk();
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering(`${valgtTekst(v)} er flyttet`);
            maerket.clear();
        } catch (x) { fejl('Det valgte blev ikke flyttet', x); }
        await igen();
    };
}

async function sletValgte() {
    const v = detValgte(), u = udvalg.id;
    const navne = [...v.mapper.map(id => findMappe(id).navn), ...v.filer.map(id => filer.find(f => f.id === id).navn)];
    const iMapper = filer.filter(f => v.mapper.some(m => iGren(f.mappe, m))).length;
    if (!await confirmDialog(`Slet ${valgtTekst(v)}?`, `${navne.slice(0, 5).join(', ')}${navne.length > 5 ? ` og ${navne.length - 5} mere` : ''}${iMapper ? `, med ${filTal(iMapper)} i ${v.mapper.length === 1 ? 'mappen' : 'mapperne'},` : ''} forsvinder for ${hvemMister()}. Det kan hentes tilbage fra papirkurven i 30 dage.`, { okText: 'Slet', danger: true })) return;
    try {
        const slettet = await api.sletDokumenter(u, v);
        AdminUI.kvittering(`${valgtTekst(v)} er slettet`, { fortryd: async () => {
            try {
                for (const id of slettet.mapper) await api.hentDokumentMappeTilbage(id);
                for (const id of slettet.filer) await api.hentDokumentTilbage(id);
            } catch (x) { fejl('Ikke alt kunne hentes tilbage. Se i papirkurven', x); }
            igen();
        } });
        maerket.clear();
    } catch (x) { fejl('Det valgte blev ikke slettet', x); }
    await igen();
}

// ── Læg op ──

// Det nye lægges altid i den åbne mappe. Man vælger ikke en anden her; det flyttes bagefter
const herI = () => `Lægges i <strong>${escapeHtml(sti(mappe) || udvalg.navn)}</strong>`;

// Alle mapper med hele vejen; uden: mapper, der skal flyttes, og alt i dem
const mappeValg = (valgt, uden = []) => `<option value="0">Øverst, uden for mapperne</option>${mapper.filter(m => !uden.some(x => iGren(m.id, x))).map(m => ({ id: m.id, navn: sti(m.id) })).sort(efterNavn)
    .map(m => `<option value="${m.id}"${m.id === valgt ? ' selected' : ''}>${escapeHtml(m.navn)}</option>`).join('')}`;

async function aabnNy() {
    if (optaget || !await AdminUI.skift()) return;
    const f = el('dokNyForm');
    f.reset();
    valgte = [];
    nyMappe = mappe;
    el('dokHvor').innerHTML = herI();
    const andre = udvalg.medlemmer.filter(m => !m.mig).length;
    el('dokBesked').hidden = !data.mail || !andre;
    el('dokBesked').querySelector('span').textContent = `Send en mail til de andre ${erTraenere() ? 'trænere' : `i ${udvalg.navn}`}`;
    tegnNy();
    AdminUI.aabnSkuffe(el('dokNySkuffe'), { form: f });
}

function vaelgFiler(nye) {
    if (optaget || !nye.length) return;
    brugbare(nye).then(f => { valgte = f; tegnNy(); });
}
/** Dem, der kan lægges op. Resten får en besked */
async function brugbare(nye) {
    const skidt = nye.filter(f => !ENDELSER.includes(endelseAf(f)) && !erVideo(f));
    const loft = (f) => (erVideo(f) ? data.video.maksMb : data.maksMb);
    const store = nye.filter(f => f.size > loft(f) * 1048576);
    const lange = [];
    for (const f of nye) if (erVideo(f) && !store.includes(f) && await laengde(f) > data.video.maksMinutter * 60 + 5) lange.push(f);
    if (skidt.length) showMessage('Filtypen kan ikke bruges', `${skidt.map(f => f.name).join(', ')}. Brug Word, Excel, PowerPoint, PDF, tekst, billeder eller video (${data.video.endelser.join(', ')}).`);
    else if (lange.length) showMessage('Videoen er for lang', `${lange.map(f => f.name).join(', ')} varer mere end ${data.video.maksMinutter} minutter. Klip den kortere på telefonen, eller del den i flere.`);
    else if (store.length) showMessage('Filen er for stor', `${store.map(f => f.name).join(', ')} fylder mere end ${loft(store[0])} MB.`);
    return nye.filter(f => ![skidt, store, lange].some(l => l.includes(f)));
}
/** Videoens længde i sekunder, før den sendes. 0, når browseren ikke kan læse den; så siger serveren til */
function laengde(fil) {
    return new Promise((ok) => {
        const v = document.createElement('video'), url = URL.createObjectURL(new Blob([fil], { type: 'video/mp4' }));
        const slut = () => { clearTimeout(t); const s = v.duration; URL.revokeObjectURL(url); ok(Number.isFinite(s) ? s : 0); };
        const t = setTimeout(slut, 5000);
        v.preload = 'metadata';
        v.onloadedmetadata = v.onerror = slut;
        v.src = url;
    });
}

function tegnNy() {
    const f = el('dokNyForm');
    el('dokValgte').textContent = valgte.length ? valgte.map(x => x.name).join(', ') : window.matchMedia('(pointer: coarse)').matches ? 'Vælg de filer, der skal lægges op.' : 'Træk filer herind, eller vælg dem.';
    el('dokLinkFelter').hidden = valgte.length > 0;
    const link = !valgte.length && !!f.elements.link.value.trim();
    el('dokLinkNavn').hidden = !link;
    f.elements.navn.required = link;
    f.elements.link.disabled = valgte.length > 0;
}

/** Lægger filerne i mappen, én ad gangen. trin(tekst) viser, hvor langt den er. → { antal, fejlede: [[fil, hvorfor]] } */
async function sendFiler(u, m, nye, trin) {
    // Ligger filen der allerede, er det som regel en ny udgave af den
    const plan = [];
    for (const fil of nye) {
        const navn = fil.name.replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const gammel = !erVideo(fil) && filer.find(x => !x.link && !x.video && x.mappe === m && x.navn.toLowerCase() === navn);
        const ny = gammel && await confirmDialog(`${gammel.navn} ligger her allerede`, 'Er det en ny udgave af den? Den gamle udgave bliver gemt.', { okText: 'Ja, ny udgave', cancelText: 'Nej, en anden fil' });
        plan.push([fil, ny ? gammel.id : null]);
    }
    const fejlede = [];
    const slip = await holdVaagen(plan.some(([fil]) => erVideo(fil)));
    for (const [i, [fil, gammel]] of plan.entries()) {
        const tekst = plan.length > 1 ? `Lægger ${i + 1} af ${plan.length} op …` : 'Lægger op …';
        trin(tekst);
        try { await (erVideo(fil) ? api.sendDokumentVideo(u.id, fil, m, (del) => trin(`${tekst} ${Math.floor(del * 100)} %`)) : gammel ? api.sendDokumentUdgave(gammel, fil) : api.sendDokument(u.id, fil, m)); } catch (e) { fejlede.push([fil, e.message]); }
    }
    slip();
    return { antal: plan.length - fejlede.length, fejlede };
}
/** Går telefonen i dvale, stopper en lang video halvvejs. → funktionen, der slipper den igen */
async function holdVaagen(til) {
    const advar = (e) => e.preventDefault();
    window.addEventListener('beforeunload', advar);
    const laas = til && navigator.wakeLock ? await navigator.wakeLock.request('screen').catch(() => null) : null;
    return () => { window.removeEventListener('beforeunload', advar); if (laas) laas.release().catch(() => {}); };
}
const visFejlede = (antal, fejlede) => showMessage(antal ? 'Ikke alle filer blev lagt op' : 'Filen blev ikke lagt op', fejlede.map(([fil, t]) => `${fil.name}: ${t}`).join('. '));
const lagtOp = (antal) => `${antal > 1 ? `${antal} filer er` : 'Filen er'} lagt op`;

async function laegOp() {
    if (optaget) return;
    const f = el('dokNyForm'), u = udvalg, m = nyMappe, link = f.elements.link.value.trim();
    if (!valgte.length && !link) return showMessage('Vælg en fil', 'Vælg en eller flere filer, eller indsæt et link.');
    const besked = !el('dokBesked').hidden && f.elements.besked.checked;
    const knap = el('dokSend');
    optaget = true;
    knap.disabled = true;
    let antal = 0;
    try {
        let fejlede = [], tekst = 'Linket er lagt op';
        if (valgte.length) {
            ({ antal, fejlede } = await sendFiler(u, m, valgte, (t) => { knap.textContent = t; }));
            tekst = lagtOp(antal);
        } else { await api.tilfoejDokumentLink(u.id, { navn: f.elements.navn.value.trim(), link, mappe: m }); antal = 1; }
        if (fejlede.length) {   // dem, der gik godt, må ikke blive sendt igen
            valgte = fejlede.map(x => x[0]);
            tegnNy();
            visFejlede(antal, fejlede);
        } else {
            AdminUI.husk();
            AdminUI.lukSkuffe(el('dokNySkuffe'));
            let ekstra = '';
            if (besked) {
                try { const r = await api.sendDokumentBesked(u.id, antal); ekstra = r.sendt ? `, og ${r.sendt} har fået en mail` : ', men ingen fik en mail'; } catch { ekstra = ', men mailen blev ikke sendt'; }
            }
            AdminUI.kvittering(tekst + ekstra);
        }
    } catch (e) { fejl('Linket blev ikke lagt op', e); }
    optaget = false;
    knap.disabled = false;
    knap.textContent = 'Læg op';
    if (udvalg === u && antal) await igen();
}

// ── Træk filer ind på siden: de lægges i den åbne mappe med det samme ──

function klarTilTraek() {
    const felt = el('dokTraek');
    let dybde = 0;   // dragenter og dragleave kommer også fra alt inden i siden
    const medFiler = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const kan = () => udvalg && !optaget && !AdminUI.aabenSkuffe() && !FilVisning.erAaben();
    const skjul = () => { dybde = 0; felt.hidden = true; };
    document.addEventListener('dragenter', (e) => {
        if (!medFiler(e)) return;
        dybde++;
        if (!kan()) return;
        felt.querySelector('p').innerHTML = `Slip for at lægge i <strong>${escapeHtml(sti(mappe) || udvalg.navn)}</strong>`;
        felt.hidden = false;
    });
    document.addEventListener('dragleave', (e) => { if (medFiler(e) && --dybde <= 0) skjul(); });
    // Uden preventDefault åbner browseren filen i stedet for siden, også når den slippes ved siden af
    document.addEventListener('dragover', (e) => { if (medFiler(e)) e.preventDefault(); });
    document.addEventListener('drop', async (e) => {
        if (!medFiler(e)) return;
        e.preventDefault();
        skjul();
        if (!kan() || e.target.closest('#dokSlip')) return;
        if ([...e.dataTransfer.items].some(x => x.webkitGetAsEntry && x.webkitGetAsEntry()?.isDirectory)) return showMessage('Det er en mappe', 'Lav mappen her med Ny mappe, og træk så filerne ind i den.');
        const u = udvalg, m = mappe;
        optaget = true;
        const nye = await brugbare([...e.dataTransfer.files]).catch(() => []);
        if (!nye.length) { optaget = false; return; }
        felt.hidden = false;
        try {
            const { antal, fejlede } = await sendFiler(u, m, nye, (t) => { felt.querySelector('p').textContent = t; });
            if (fejlede.length) visFejlede(antal, fejlede); else AdminUI.kvittering(lagtOp(antal));
        } finally { optaget = false; skjul(); }
        if (udvalg === u) await igen();
    });
}

// ── Skuffen ──

async function skuffe(titel, html, { form = null } = {}) {
    el('dokTitel').textContent = titel;
    const ud = el('dokSkuffeIndhold');
    ud.innerHTML = html;
    ud.onclick = ud.onsubmit = ud.onchange = null;
    AdminUI.aabnSkuffe(el('dokSkuffe'), { form: form && ud.querySelector(form) });
    return ud;
}

// Filen vises på siden. Links åbner skuffen
async function visIndhold(id) {
    if (!await AdminUI.skift()) return;
    let f;
    try { f = await api.getDokument(id); } catch (e) { fejl('Filen kunne ikke åbnes', e); return igen(); }
    const u = f.udgaver[0];
    if (!u || !kanVises(u)) return visFil(id);
    visUdgave(f, u, { adresse: `#${udvalg.id}/${mappe}/${id}`, knap: { tekst: 'Mere', klik: () => visFil(id) } });
}
const kanVises = (u) => FilVisning.kan(u.endelse) && !VIDEO_STATUS[u.video];
const visUdgave = (f, u, mere = {}) => FilVisning.aaben({ navn: f.navn, endelse: u.endelse, hent: () => api.hentDokumentUdgave(f.id, u.id), somPdf: () => api.hentDokumentUdgave(f.id, u.id, true), afspil: () => api.getDokumentVideo(f.id, u.id), ...mere });

async function visFil(id, foerst = true) {
    if (foerst && !await AdminUI.skift()) return;
    let f;
    try { f = await api.getDokument(id); } catch (e) { fejl('Filen kunne ikke åbnes', e); return igen(); }
    const [nyeste, ...gamle] = f.udgaver;
    const linje = (u) => `${escapeHtml(u.af)}, ${dag(u.tid)} kl. ${klokken(new Date(u.tid))}`;
    const ud = await skuffe(f.navn, `
        ${f.link ? `<div class="am-knaprad"><a class="btn-primary" href="${escapeHtml(f.link)}" target="_blank" rel="noopener noreferrer">Åbn linket</a></div>`
        : VIDEO_STATUS[nyeste.video] ? `<p class="am-lille">${linje(nyeste)}</p><p>${VIDEO_STATUS[nyeste.video][1]}</p>`
        : `<p class="am-lille">${linje(nyeste)}</p><div class="am-knaprad">${FilVisning.kan(nyeste.endelse) ? `<button type="button" class="btn-primary" data-vis="${nyeste.id}">Vis</button>` : ''}<button type="button" class="${FilVisning.kan(nyeste.endelse) ? 'btn-secondary' : 'btn-primary'}" data-hent="${nyeste.id}">Hent</button>
            ${nyeste.video ? '' : `<label class="btn-secondary hs-vaelg">Læg ny udgave op<input type="file" id="dokUdgave" accept="${ENDELSER.map(e => `.${e}`).join(',')}"></label>`}</div>`}
        ${gamle.length ? `<h3 class="skuffe__afsnit">Ældre udgaver</h3><div>${gamle.map(u => `<div class="dok-raekke"><span>${linje(u)}</span><span class="am-knapper">${FilVisning.kan(u.endelse) ? `<button type="button" class="btn-secondary btn-sm" data-vis="${u.id}">Vis</button>` : ''}<button type="button" class="btn-secondary btn-sm" data-hent="${u.id}">Hent</button></span></div>`).join('')}</div>` : ''}
        <h3 class="skuffe__afsnit">Navn og mappe</h3>
        <form id="dokRet" autocomplete="off">
            <label class="am-felt">Navn<input type="text" name="navn" maxlength="150" required value="${escapeHtml(f.navn)}"></label>
            ${f.link ? `<label class="am-felt">Link<input type="url" name="link" maxlength="1000" required value="${escapeHtml(f.link)}"></label>` : ''}
            <label class="am-felt">Mappe<select name="mappe">${mappeValg(f.mappe)}</select></label>
            <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Gem</button><button type="button" class="btn-danger btn-sm" data-slet>Slet …</button></div>
        </form>`, { form: '#dokRet' });
    const form = ud.querySelector('#dokRet');
    ud.onchange = async (e) => {
        if (e.target.id !== 'dokUdgave' || !e.target.files[0] || optaget) return;
        const fil = e.target.files[0];
        e.target.value = '';
        if (fil.size > data.maksMb * 1048576) return showMessage('Filen er for stor', `Den må højst fylde ${data.maksMb} MB.`);
        optaget = true;
        AdminUI.kvittering('Lægger op …');
        try {
            await api.sendDokumentUdgave(f.id, fil);
            AdminUI.kvittering('Den nye udgave er lagt op');
            if (AdminUI.aabenSkuffe() === el('dokSkuffe') && form.isConnected) await visFil(f.id, false);
            await igen();
        } catch (x) { fejl('Udgaven blev ikke lagt op', x); }
        optaget = false;
    };
    ud.onclick = async (e) => {
        const k = e.target.closest('button');
        if (!k) return;
        if (k.dataset.vis) {
            visUdgave(f, f.udgaver.find(x => x.id === Number(k.dataset.vis)));
        } else if (k.dataset.hent) {
            const u = f.udgaver.find(x => x.id === Number(k.dataset.hent));
            k.disabled = true;
            try { FilVisning.gemSom(await api.hentDokumentUdgave(f.id, u.id), `${f.navn}.${u.endelse}`); } catch (x) { fejl('Filen kunne ikke hentes', x); }
            k.disabled = false;
        } else if ('slet' in k.dataset) {
            if (!await confirmDialog(`Slet ${f.navn}?`, `Den forsvinder for ${hvemMister()}. Den kan hentes tilbage fra papirkurven i 30 dage.`, { okText: 'Slet', danger: true })) return;
            try {
                await api.sletDokument(f.id);
                AdminUI.lukSkuffe(el('dokSkuffe'));
                AdminUI.kvittering(`${f.navn} er slettet`, { fortryd: async () => { try { await api.hentDokumentTilbage(f.id); } catch (x) { fejl('Filen kunne ikke hentes tilbage', x); } igen(); } });
                await igen();
            } catch (x) { fejl('Filen blev ikke slettet', x); }
        }
    };
    ud.onsubmit = async (e) => {
        e.preventDefault();
        try {
            await api.gemDokument(f.id, { navn: form.elements.navn.value, mappe: Number(form.elements.mappe.value), ...(f.link ? { link: form.elements.link.value } : {}) });
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering('Gemt');
            await igen();
        } catch (x) { fejl('Det blev ikke gemt', x); }
    };
}

async function visHvem() {
    if (!await AdminUI.skift()) return;
    skuffe(udvalg.navn, `<div>${udvalg.medlemmer.map(m => `<div class="dok-raekke"><span>${escapeHtml(m.navn)}${m.mig ? ' (dig)' : ''}${m.login ? '' : '<small>Har ikke adgang til siden endnu</small>'}</span></div>`).join('')}</div>
        <p class="am-lille">${erTraenere() ? 'Alle med opgaven Træner er med.' : data.styrer ? 'Hvem der er med, vælges på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.' : 'Den, der styrer klubbens brugere, vælger, hvem der er med.'}</p>`);
}

async function visPapirkurv() {
    if (!await AdminUI.skift()) return;
    const ud = await skuffe('Papirkurv', papirkurv.length ? `<p class="am-lille">Det slettede forsvinder for altid efter 30 dage.</p>
        <div>${papirkurv.map(f => `<div class="dok-raekke"><span>${escapeHtml(f.navn)}<small>${f.slags === 'mappe' ? `Mappe med ${filTal(f.filer)}. ` : ''}${f.dage < 1 ? 'Slettes i nat' : `${f.dage} ${f.dage === 1 ? 'dag' : 'dage'} tilbage`}</small></span><button type="button" class="btn-secondary btn-sm" data-tilbage="${f.id}" data-slags="${f.slags}">Hent tilbage</button></div>`).join('')}</div>
        <div class="am-knaprad"><button type="button" class="btn-danger btn-sm" data-toem>Tøm papirkurven …</button></div>` : '<p class="am-lille">Papirkurven er tom.</p>');
    ud.onclick = async (e) => {
        const k = e.target.closest('button');
        if (!k) return;
        try {
            if (k.dataset.tilbage) {
                const erMappe = k.dataset.slags === 'mappe';
                await (erMappe ? api.hentDokumentMappeTilbage : api.hentDokumentTilbage).call(api, Number(k.dataset.tilbage));
                AdminUI.kvittering(erMappe ? 'Mappen er hentet tilbage' : 'Filen er hentet tilbage');
            } else {
                if (!await confirmDialog('Tøm papirkurven?', 'Mapper, filer og ældre udgaver i papirkurven slettes for altid.', { okText: 'Slet for altid', danger: true })) return;
                await api.toemDokumentPapirkurv(udvalg.id);
                AdminUI.kvittering('Papirkurven er tømt');
            }
        } catch (x) { fejl('Det gik ikke', x); }
        await igen();
        if (AdminUI.aabenSkuffe() === el('dokSkuffe')) visPapirkurv();
    };
}

// ── Mapper ──

async function visNyMappe() {
    if (!await AdminUI.skift()) return;
    const over = mappe;
    const ud = await skuffe('Ny mappe', `<form id="dokMappe" autocomplete="off">
        <label class="am-felt">Navn<input type="text" name="navn" maxlength="60" required placeholder="${mappe ? 'fx 2027' : 'fx Referater'}"></label>
        <p>${herI()}</p>
        <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Opret</button></div></form>`, { form: '#dokMappe' });
    ud.onsubmit = async (e) => {
        e.preventDefault();
        const { navn } = e.target.elements;
        const knap = e.target.querySelector('[type=submit]');
        knap.disabled = true;
        try {
            const { id } = await api.opretDokumentMappe(udvalg.id, { navn: navn.value, over });
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering('Mappen er oprettet');
            await igen();
            gaaTil(id);
        } catch (x) { knap.disabled = false; fejl('Mappen blev ikke oprettet', x); }
    };
}

async function visRetMappe() {
    const m = findMappe(mappe);
    if (!m || !await AdminUI.skift()) return;
    const n = antalI(m.id);
    const ud = await skuffe(m.navn, `<form id="dokMappe" autocomplete="off">
        <label class="am-felt">Navn<input type="text" name="navn" maxlength="60" required value="${escapeHtml(m.navn)}"></label>
        <label class="am-felt">Ligger i<select name="over">${mappeValg(m.over, [m.id])}</select><small>Alt i mappen følger med.</small></label>
        <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Gem</button><button type="button" class="btn-danger btn-sm" data-slet>Slet …</button></div></form>`, { form: '#dokMappe' });
    ud.onsubmit = async (e) => {
        e.preventDefault();
        const { navn, over } = e.target.elements;
        try {
            await api.gemDokumentMappe(m.id, { navn: navn.value, over: Number(over.value) });
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering('Gemt');
            await igen();
        } catch (x) { fejl('Mappen blev ikke gemt', x); }
    };
    ud.onclick = async (e) => {
        if (!e.target.closest('[data-slet]')) return;
        if (!await confirmDialog(`Slet mappen ${m.navn}?`, `${n ? `Den og ${n === 1 ? 'filen' : `de ${n} filer`} i den` : 'Den'} forsvinder for ${hvemMister()}. Den kan hentes tilbage fra papirkurven i 30 dage.`, { okText: 'Slet mappe', danger: true })) return;
        try {
            await api.sletDokumentMappe(m.id);
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering(`${m.navn} er slettet`, { fortryd: async () => { try { await api.hentDokumentMappeTilbage(m.id); } catch (x) { fejl('Mappen kunne ikke hentes tilbage', x); } igen(); } });
            mappe = m.over;
            await igen();
        } catch (x) { fejl('Mappen blev ikke slettet', x); }
    };
}

// Klubbens udvalg: for den, der styrer brugerne. Viser antallet af filer, aldrig hvilke
async function visUdvalg() {
    if (!await AdminUI.skift()) return;
    let liste;
    try { liste = await api.getUdvalg(); } catch (e) { return fejl('Udvalgene kunne ikke hentes', e); }
    const ud = await skuffe('Klubbens udvalg', `<p class="am-lille">Hvem der er med, vælges på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.</p>
        <div>${liste.map(u => `<form class="dok-raekke" data-udvalg="${u.id}" autocomplete="off"><label class="am-felt" style="flex:1;margin:0"><span class="am-kun-laeser">Navn</span><input type="text" name="navn" maxlength="60" required value="${escapeHtml(u.navn)}">
            <small>${u.slags ? 'Alle med opgaven Træner er med: ' : ''}${u.medlemmer.length ? escapeHtml(u.medlemmer.map(m => m.navn).join(', ')) : 'Ingen er med endnu'} · ${u.filer} ${u.filer === 1 ? 'fil' : 'filer'}</small></label>
            <span class="am-knapper"><button type="submit" class="btn-secondary btn-sm">Gem</button>${u.slags ? '' : '<button type="button" class="btn-danger btn-sm" data-slet>Slet</button>'}</span></form>`).join('') || '<p>Der er ingen udvalg endnu.</p>'}</div>
        <h3 class="skuffe__afsnit">Nyt udvalg</h3>
        <form data-udvalg="" autocomplete="off"><label class="am-felt">Navn<input type="text" name="navn" maxlength="60" required placeholder="fx Ungdomsudvalget"></label><button type="submit" class="btn-primary">Opret</button></form>`);
    const goer = async (fn, tekst) => {
        try { await fn(); AdminUI.kvittering(tekst); } catch (x) { return fejl('Det blev ikke gemt', x); }
        await hent();
        visUdvalg();
    };
    ud.onsubmit = (e) => {
        e.preventDefault();
        goer(() => api.gemUdvalg(Number(e.target.dataset.udvalg) || null, e.target.elements.navn.value), 'Gemt');
    };
    ud.onclick = async (e) => {
        if (!e.target.closest('[data-slet]')) return;
        const u = liste.find(x => x.id === Number(e.target.closest('form').dataset.udvalg));
        if (await confirmDialog(`Slet ${u.navn}?`, 'Udvalget forsvinder, og det, der ligger i dets papirkurv, slettes for altid.', { okText: 'Slet udvalg', danger: true })) goer(() => api.sletUdvalg(u.id), `${u.navn} er slettet`);
    };
}
