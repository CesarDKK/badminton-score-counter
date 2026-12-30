// Dokumenter (dokumenter.html): fælles filer for bestyrelsen og klubbens udvalg, en fane pr.
// udvalg og filerne i mapper, som kan ligge inden i hinanden. Adressen (#udvalg/mappe) følger
// med, så browserens tilbageknap går en mappe op. Man ser kun de udvalg, man er med i; hvem der er med, vælges på
// medlemmets fane Adgang (js/medlem-adgang.js). Serveren: backend/routes/dokumenter.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
const HUSK = 'dokumenterUdvalg';
const ENDELSER = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'heic'];

let data = { udvalg: [] };
let udvalg = null;         // det åbne
let filer = [], papirkurv = [], mapper = [];
let mappe = 0;             // den åbne; 0 = øverst
let soeg = '';
let valgte = [];           // filer, der skal lægges op
let optaget = false;

const erImens = (id) => !udvalg || udvalg.id !== id;
const efterNavn = (a, b) => a.navn.localeCompare(b.navn, 'da', { numeric: true });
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
    el('dokFil').accept = ENDELSER.map(e => `.${e}`).join(',');
    el('dokFil').addEventListener('change', (e) => { vaelgFiler([...e.target.files]); e.target.value = ''; });
    const slip = el('dokSlip');
    for (const h of ['dragenter', 'dragover']) slip.addEventListener(h, (e) => { e.preventDefault(); slip.classList.add('dok-slip--over'); });
    for (const h of ['dragleave', 'drop']) slip.addEventListener(h, (e) => { e.preventDefault(); slip.classList.remove('dok-slip--over'); });
    slip.addEventListener('drop', (e) => vaelgFiler([...e.dataTransfer.files]));
    const form = el('dokNyForm');
    form.elements.link.addEventListener('input', tegnNy);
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
        const m = e.target.closest('[data-mappe]');
        if (m) return gaaTil(Number(m.dataset.mappe), true);
        if (e.target.closest('[data-hvem]')) return visHvem();
        const r = e.target.closest('tr[data-fil]');
        if (r) visIndhold(Number(r.dataset.fil));
    });
    el('dokIndhold').addEventListener('input', (e) => { if (e.target.id === 'dokSoeg') { soeg = e.target.value.trim().toLowerCase(); tegnFiler(); } });
    hent();
});

async function hent() {
    try { data = await api.getDokumenter(); } catch (e) {
        el('dokIndhold').innerHTML = `<p class="tekst-fare">Dokumenterne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    el('dokTyper').textContent = `Word, Excel, PowerPoint, PDF, tekst og billeder, højst ${data.maksMb} MB pr. fil.`;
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
        <p class="am-lille">${data.styrer ? 'Bestyrelsen og udvalgene kan have fælles filer her, og kun dem, der er med, kan åbne dem. Vælg opgaven "Bestyrelse eller udvalg" på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.' : 'Bed den, der styrer klubbens brugere, om at sætte dig på.'}</p></div>`;
}

const adresse = () => location.hash.slice(1).split('/').map(x => Number(x) || 0).concat(0, 0).slice(0, 3);

async function aabnUdvalg(id, start = 0) {
    const nyt = !udvalg || udvalg.id !== id;
    udvalg = data.udvalg.find(u => u.id === id);
    AdminUI.vaelgFane(el('dokFaner'), String(id));
    try { localStorage.setItem(HUSK, String(id)); } catch { /* privat vindue */ }
    if (nyt) { mappe = start; soeg = ''; el('dokIndhold').innerHTML = '<p class="am-lille">Henter …</p>'; }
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
}
// Et nyt trin i browserens historik, når man går til en anden mappe eller et andet udvalg
function skrivAdresse(erstat) {
    const ny = `#${udvalg.id}${mappe ? `/${mappe}` : ''}`;
    if (location.hash !== ny) history[erstat ? 'replaceState' : 'pushState'](null, '', ny);
}
function gaaTil(id, fokus = false) {
    mappe = findMappe(id) ? id : 0;
    soeg = '';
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
        <div class="dok-hvem"><span>${n === 1 ? `Kun du er med i ${escapeHtml(udvalg.navn)}.` : `Kun de ${n} i ${escapeHtml(udvalg.navn)} kan åbne filerne.`}</span><button type="button" class="dok-link" data-hvem>Se hvem</button></div>
        ${!filer.length && !mapper.length
        ? '<div class="am-kort"><p>Her er ingen filer endnu.</p><p class="am-lille">Tryk på <strong>Læg fil op</strong> for at dele det første dokument, eller begynd med <strong>Ny mappe</strong>, fx Referater, Dagsordner og Økonomi.</p></div>'
        : `<div class="am-filtre"><input type="search" class="am-soeg" id="dokSoeg" placeholder="Søg i alle mapper" aria-label="Søg i alle mapper" value="${escapeHtml(soeg)}"></div>
        <nav class="dok-sti" id="dokSti" aria-label="Mappe"></nav>
        <section class="am-kort"><table class="am-tabel am-tabel--klik" id="dokTabel"><thead><tr><th>Navn</th><th id="dokKolonne"></th><th>Senest ændret</th></tr></thead><tbody id="dokRaekker"></tbody></table><p class="am-lille" id="dokIngen" hidden></p></section>`}`;
    if (filer.length || mapper.length) tegnFiler();
}

function tegnFiler() {
    const trin = [{ id: 0, navn: udvalg.navn }, ...vej(mappe)];
    el('dokSti').innerHTML = trin.map((m, i) => (i === trin.length - 1 ? `<span aria-current="page" tabindex="-1">${escapeHtml(m.navn)}</span>` : `<button type="button" class="dok-link" data-mappe="${m.id}">${escapeHtml(m.navn)}</button><span aria-hidden="true">/</span>`)).join('');
    el('dokSti').hidden = !!soeg || !mappe;
    // Søgning går på tværs af alle mapper, og så vises det, hvor filen ligger
    const passer = (x) => x.navn.toLowerCase().includes(soeg);
    const visMapper = mapper.filter(m => (soeg ? passer(m) : m.over === mappe)).sort(efterNavn);
    const vis = filer.filter(f => (soeg ? passer(f) : f.mappe === mappe));
    el('dokKolonne').textContent = soeg ? 'Mappe' : '';
    const hvor = (id) => (soeg ? sti(id) || 'Øverst' : '');
    const under = (dele) => `<div class="am-lille dok-under">${dele.filter(Boolean).map(escapeHtml).join(' · ')}</div>`;
    el('dokRaekker').innerHTML = visMapper.map(m => `
        <tr data-mappe="${m.id}"><td><div class="dok-navn"><span class="dok-type dok-type--mappe">${Ikon('mappe')}</span><div><button type="button" class="am-tabel__navn">${escapeHtml(m.navn)}</button>
            ${under([hvor(m.over), iAlt(m.id)])}</div></div></td><td>${escapeHtml(hvor(m.over))}</td><td class="am-lille">${iAlt(m.id)}</td></tr>`).join('')
        + vis.map(f => `
        <tr data-fil="${f.id}"><td><div class="dok-navn">${type(f.type)}<div><button type="button" class="am-tabel__navn">${escapeHtml(f.navn)}</button>
            ${under([hvor(f.mappe), `${f.af}, ${dag(f.tid)}`])}</div></div></td>
            <td>${escapeHtml(hvor(f.mappe))}</td><td class="am-lille">${escapeHtml(f.af)}, ${dag(f.tid)}</td></tr>`).join('');
    const tom = !vis.length && !visMapper.length;
    el('dokTabel').hidden = tom;
    el('dokIngen').hidden = !tom;
    el('dokIngen').textContent = soeg ? 'Ingen filer eller mapper passer.' : 'Mappen er tom. Det, du lægger op nu, kommer herind.';
}

// ── Læg op ──

// Alle mapper med hele vejen; uden: mappen selv og alt i den, når en mappe skal flyttes
const mappeValg = (valgt, uden = null) => `<option value="0">Øverst, uden for mapperne</option>${mapper.filter(m => uden === null || !iGren(m.id, uden)).map(m => ({ id: m.id, navn: sti(m.id) })).sort(efterNavn)
    .map(m => `<option value="${m.id}"${m.id === valgt ? ' selected' : ''}>${escapeHtml(m.navn)}</option>`).join('')}`;

async function aabnNy() {
    if (optaget || !await AdminUI.skift()) return;
    const f = el('dokNyForm');
    f.reset();
    valgte = [];
    f.elements.mappe.innerHTML = mappeValg(mappe);
    const andre = udvalg.medlemmer.filter(m => !m.mig).length;
    el('dokBesked').hidden = !data.mail || !andre;
    el('dokBesked').querySelector('span').textContent = `Send en mail til de andre i ${udvalg.navn}`;
    tegnNy();
    AdminUI.aabnSkuffe(el('dokNySkuffe'), { form: f });
}

function vaelgFiler(nye) {
    if (optaget || !nye.length) return;
    const skidt = nye.filter(f => !ENDELSER.includes((f.name.split('.').pop() || '').toLowerCase()));
    const store = nye.filter(f => f.size > data.maksMb * 1048576);
    valgte = nye.filter(f => !skidt.includes(f) && !store.includes(f));
    tegnNy();
    if (skidt.length) showMessage('Filtypen kan ikke bruges', `${skidt.map(f => f.name).join(', ')}. Brug Word, Excel, PowerPoint, PDF, tekst eller billeder.`);
    else if (store.length) showMessage('Filen er for stor', `${store.map(f => f.name).join(', ')} fylder mere end ${data.maksMb} MB.`);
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

async function laegOp() {
    if (optaget) return;
    const f = el('dokNyForm'), u = udvalg, m = Number(f.elements.mappe.value), link = f.elements.link.value.trim();
    if (!valgte.length && !link) return showMessage('Vælg en fil', 'Vælg en eller flere filer, eller indsæt et link.');
    const besked = !el('dokBesked').hidden && f.elements.besked.checked;
    // Ligger filen der allerede, er det som regel en ny udgave af den
    const plan = [];
    for (const fil of valgte) {
        const navn = fil.name.replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const gammel = filer.find(x => !x.link && x.mappe === m && x.navn.toLowerCase() === navn);
        const ny = gammel && await confirmDialog(`${gammel.navn} ligger her allerede`, 'Er det en ny udgave af den? Den gamle udgave bliver gemt.', { okText: 'Ja, ny udgave', cancelText: 'Nej, en anden fil' });
        plan.push([fil, ny ? gammel.id : null]);
    }
    optaget = true;
    const knap = el('dokSend');
    knap.disabled = true;
    const fejlede = [];
    let antal = 0;
    try {
        if (!plan.length) { await api.tilfoejDokumentLink(u.id, { navn: f.elements.navn.value.trim(), link, mappe: m }); antal = 1; }
        for (const [i, [fil, gammel]] of plan.entries()) {
            knap.textContent = plan.length > 1 ? `Lægger ${i + 1} af ${plan.length} op …` : 'Lægger op …';
            try { await (gammel ? api.sendDokumentUdgave(gammel, fil) : api.sendDokument(u.id, fil, m)); antal++; } catch (e) { fejlede.push([fil, e.message]); }
        }
        if (fejlede.length) {   // dem, der gik godt, må ikke blive sendt igen
            valgte = fejlede.map(x => x[0]);
            tegnNy();
            showMessage(antal ? 'Ikke alle filer blev lagt op' : 'Filen blev ikke lagt op', fejlede.map(([fil, t]) => `${fil.name}: ${t}`).join('. '));
        } else {
            AdminUI.husk();
            AdminUI.lukSkuffe(el('dokNySkuffe'));
            let ekstra = '';
            if (besked) {
                try { const r = await api.sendDokumentBesked(u.id, antal); ekstra = r.sendt ? `, og ${r.sendt} har fået en mail` : ', men ingen fik en mail'; } catch { ekstra = ', men mailen blev ikke sendt'; }
            }
            AdminUI.kvittering(`${antal > 1 ? `${antal} filer er` : link && !plan.length ? 'Linket er' : 'Filen er'} lagt op${ekstra}`);
        }
    } catch (e) { fejl('Linket blev ikke lagt op', e); }
    optaget = false;
    knap.disabled = false;
    knap.textContent = 'Læg op';
    if (udvalg === u && antal) await igen();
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
    if (!u || !FilVisning.kan(u.endelse)) return visFil(id);
    visUdgave(f, u, { adresse: `#${udvalg.id}/${mappe}/${id}`, knap: { tekst: 'Mere', klik: () => visFil(id) } });
}
const visUdgave = (f, u, mere = {}) => FilVisning.aaben({ navn: f.navn, endelse: u.endelse, hent: () => api.hentDokumentUdgave(f.id, u.id), somPdf: () => api.hentDokumentUdgave(f.id, u.id, true), ...mere });

async function visFil(id, foerst = true) {
    if (foerst && !await AdminUI.skift()) return;
    let f;
    try { f = await api.getDokument(id); } catch (e) { fejl('Filen kunne ikke åbnes', e); return igen(); }
    const [nyeste, ...gamle] = f.udgaver;
    const linje = (u) => `${escapeHtml(u.af)}, ${dag(u.tid)} kl. ${klokken(new Date(u.tid))}`;
    const ud = await skuffe(f.navn, `
        ${f.link ? `<div class="am-knaprad"><a class="btn-primary" href="${escapeHtml(f.link)}" target="_blank" rel="noopener noreferrer">Åbn linket</a></div>`
        : `<p class="am-lille">${linje(nyeste)}</p><div class="am-knaprad">${FilVisning.kan(nyeste.endelse) ? `<button type="button" class="btn-primary" data-vis="${nyeste.id}">Vis</button>` : ''}<button type="button" class="${FilVisning.kan(nyeste.endelse) ? 'btn-secondary' : 'btn-primary'}" data-hent="${nyeste.id}">Hent</button>
            <label class="btn-secondary hs-vaelg">Læg ny udgave op<input type="file" id="dokUdgave" accept="${ENDELSER.map(e => `.${e}`).join(',')}"></label></div>`}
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
            if (!await confirmDialog(`Slet ${f.navn}?`, 'Den forsvinder for alle i udvalget. Den kan hentes tilbage fra papirkurven i 30 dage.', { okText: 'Slet', danger: true })) return;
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
        <p class="am-lille">${data.styrer ? 'Hvem der er med, vælges på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.' : 'Den, der styrer klubbens brugere, vælger, hvem der er med.'}</p>`);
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
    const ud = await skuffe('Ny mappe', `<form id="dokMappe" autocomplete="off">
        <label class="am-felt">Navn<input type="text" name="navn" maxlength="60" required placeholder="${mappe ? 'fx 2027' : 'fx Referater'}"></label>
        <label class="am-felt">Ligger i<select name="over">${mappeValg(mappe)}</select></label>
        <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Opret</button></div></form>`, { form: '#dokMappe' });
    ud.onsubmit = async (e) => {
        e.preventDefault();
        const { navn, over } = e.target.elements;
        const knap = e.target.querySelector('[type=submit]');
        knap.disabled = true;
        try {
            const { id } = await api.opretDokumentMappe(udvalg.id, { navn: navn.value, over: Number(over.value) });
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
        <label class="am-felt">Ligger i<select name="over">${mappeValg(m.over, m.id)}</select><small>Alt i mappen følger med.</small></label>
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
        if (!await confirmDialog(`Slet mappen ${m.navn}?`, `${n ? `Den og ${n === 1 ? 'filen' : `de ${n} filer`} i den` : 'Den'} forsvinder for alle i udvalget. Den kan hentes tilbage fra papirkurven i 30 dage.`, { okText: 'Slet mappe', danger: true })) return;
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
            <small>${u.medlemmer.length ? escapeHtml(u.medlemmer.map(m => m.navn).join(', ')) : 'Ingen er med endnu'} · ${u.filer} ${u.filer === 1 ? 'fil' : 'filer'}</small></label>
            <span class="am-knapper"><button type="submit" class="btn-secondary btn-sm">Gem</button><button type="button" class="btn-danger btn-sm" data-slet>Slet</button></span></form>`).join('') || '<p>Der er ingen udvalg endnu.</p>'}</div>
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
