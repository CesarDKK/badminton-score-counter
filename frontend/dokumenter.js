// Dokumenter (dokumenter.html): fælles filer for bestyrelsen og klubbens udvalg, en fane pr.
// udvalg og filerne i mapper. Man ser kun de udvalg, man er med i; hvem der er med, vælges på
// medlemmets fane Adgang (js/medlem-adgang.js). Serveren: backend/routes/dokumenter.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));
const HUSK = 'dokumenterUdvalg';
const NY = ' ny';          // valget "Ny mappe …": en mappe kan ikke begynde med mellemrum
const UDEN = 'Uden mappe';
const ENDELSER = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'heic'];

let data = { udvalg: [] };
let udvalg = null;         // det åbne
let filer = [], papirkurv = [];
let mappe = null;          // null = alle
let soeg = '';
let valgte = [];           // filer, der skal lægges op
let optaget = false;

const erImens = (id) => !udvalg || udvalg.id !== id;
const mapper = () => [...new Set(filer.map(f => f.mappe).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'da'));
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
    form.elements.mappe.addEventListener('change', () => { el('dokNyMappe').hidden = form.elements.mappe.value !== NY; });
    form.addEventListener('submit', (e) => { e.preventDefault(); laegOp(); });
    el('dokFaner').addEventListener('click', async (e) => {
        const k = e.target.closest('[data-fane]');
        if (k && await AdminUI.skift()) aabnUdvalg(Number(k.dataset.fane));
    });
    el('dokMereListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (k) ({ papirkurv: visPapirkurv, omdoeb: visOmdoeb, udvalg: visUdvalg })[k.dataset.goer]();
    });
    el('dokIndhold').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-mappe]');
        if (chip) { mappe = chip.dataset.mappe === 'alle' ? null : chip.dataset.mappe.slice(1); return tegnFiler(); }
        if (e.target.closest('[data-hvem]')) return visHvem();
        const r = e.target.closest('tr[data-fil]');
        if (r) visFil(Number(r.dataset.fil));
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
    el('dokNy').hidden = !data.udvalg.length;
    let sidst = 0;
    try { sidst = Number(localStorage.getItem(HUSK)); } catch { /* privat vindue */ }
    const u = data.udvalg.find(x => x.id === (udvalg ? udvalg.id : sidst)) || data.udvalg[0];
    if (u) return aabnUdvalg(u.id);
    udvalg = null;
    tegnMere();
    el('dokIndhold').innerHTML = `<div class="am-kort"><p>${data.styrer ? 'Du er ikke med i et udvalg.' : 'Du er ikke sat på et udvalg endnu.'}</p>
        <p class="am-lille">${data.styrer ? 'Bestyrelsen og udvalgene kan have fælles filer her, og kun dem, der er med, kan åbne dem. Vælg opgaven "Bestyrelse eller udvalg" på medlemmets fane Adgang under <a href="medlemmer.html">Medlemmer</a>.' : 'Bed den, der styrer klubbens brugere, om at sætte dig på.'}</p></div>`;
}

async function aabnUdvalg(id) {
    const nyt = !udvalg || udvalg.id !== id;
    udvalg = data.udvalg.find(u => u.id === id);
    AdminUI.vaelgFane(el('dokFaner'), String(id));
    try { localStorage.setItem(HUSK, String(id)); } catch { /* privat vindue */ }
    if (nyt) { mappe = null; soeg = ''; el('dokIndhold').innerHTML = '<p class="am-lille">Henter …</p>'; }
    let svar;
    try { svar = await api.getDokumentFiler(id); } catch (e) {
        if (!erImens(id)) el('dokIndhold').innerHTML = `<p class="tekst-fare">Filerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    if (erImens(id)) return;   // en anden fane er åbnet imens
    ({ filer, papirkurv } = svar);
    tegn();
}
const igen = () => (udvalg ? aabnUdvalg(udvalg.id) : null);

function tegnMere() {
    const punkter = [
        udvalg && mapper().length && ['omdoeb', 'Omdøb en mappe', 'Filerne følger med'],
        udvalg && ['papirkurv', 'Papirkurv', papirkurv.length ? `${papirkurv.length} ${papirkurv.length === 1 ? 'slettet fil' : 'slettede filer'}` : 'Slettede filer ligger her i 30 dage'],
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
        ${filer.length ? `<div class="am-filtre"><input type="search" class="am-soeg" id="dokSoeg" placeholder="Søg i filernes navne" aria-label="Søg i filernes navne" value="${escapeHtml(soeg)}"><div class="am-filtre" id="dokMapper"></div></div>
        <section class="am-kort"><table class="am-tabel am-tabel--klik" id="dokTabel"><thead><tr><th>Navn</th><th>Mappe</th><th>Senest ændret</th></tr></thead><tbody id="dokRaekker"></tbody></table><p class="am-lille" id="dokIngen" hidden>Ingen filer passer.</p></section>`
        : '<div class="am-kort"><p>Her er ingen filer endnu.</p><p class="am-lille">Tryk på <strong>Læg fil op</strong> for at dele det første referat, en dagsorden eller et arbejdsdokument.</p></div>'}`;
    if (filer.length) tegnFiler();
}

function tegnFiler() {
    const liste = mapper(), uden = filer.filter(f => !f.mappe).length;
    if (mappe !== null && !(mappe ? liste.includes(mappe) : uden)) mappe = null;
    const chip = (v, navn, n, valgt) => `<button type="button" class="am-chip" data-mappe="${escapeHtml(v)}" aria-pressed="${valgt}">${escapeHtml(navn)} <span>${n}</span></button>`;
    // Første tegn skiller "alle" fra en mappe med samme navn
    el('dokMapper').innerHTML = !liste.length ? '' : chip('alle', 'Alle', filer.length, mappe === null)
        + liste.map(m => chip('/' + m, m, filer.filter(f => f.mappe === m).length, mappe === m)).join('')
        + (uden ? chip('/', UDEN, uden, mappe === '') : '');
    const vis = filer.filter(f => (mappe === null || f.mappe === mappe) && f.navn.toLowerCase().includes(soeg));
    el('dokRaekker').innerHTML = vis.map(f => `
        <tr data-fil="${f.id}"><td><div class="dok-navn">${type(f.type)}<div><button type="button" class="am-tabel__navn">${escapeHtml(f.navn)}</button>
            <div class="am-lille dok-under">${f.mappe ? `${escapeHtml(f.mappe)} · ` : ''}${escapeHtml(f.af)}, ${dag(f.tid)}</div></div></div></td>
            <td>${escapeHtml(f.mappe)}</td><td class="am-lille">${escapeHtml(f.af)}, ${dag(f.tid)}</td></tr>`).join('');
    el('dokTabel').hidden = !vis.length;
    el('dokIngen').hidden = !!vis.length;
}

// ── Læg op ──

const mappeValg = (valgt) => `<option value="">${UDEN}</option>${mapper().map(m => `<option value="${escapeHtml(m)}"${m === valgt ? ' selected' : ''}>${escapeHtml(m)}</option>`).join('')}<option value="${NY}">Ny mappe …</option>`;
const valgtMappe = (f) => (f.elements.mappe.value === NY ? f.elements.nyMappe.value.trim() : f.elements.mappe.value);

async function aabnNy() {
    if (optaget || !await AdminUI.skift()) return;
    const f = el('dokNyForm');
    f.reset();
    valgte = [];
    f.elements.mappe.innerHTML = mappeValg(mappe);
    el('dokNyMappe').hidden = true;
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
    const f = el('dokNyForm'), u = udvalg, m = valgtMappe(f), link = f.elements.link.value.trim();
    if (!valgte.length && !link) return showMessage('Vælg en fil', 'Vælg en eller flere filer, eller indsæt et link.');
    if (f.elements.mappe.value === NY && !m) return showMessage('Mappen mangler et navn', 'Skriv, hvad den nye mappe skal hedde.');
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

function gemSom(blob, navn) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = navn;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function visFil(id, foerst = true) {
    if (foerst && !await AdminUI.skift()) return;
    let f;
    try { f = await api.getDokument(id); } catch (e) { fejl('Filen kunne ikke åbnes', e); return igen(); }
    const [nyeste, ...gamle] = f.udgaver;
    const linje = (u) => `${escapeHtml(u.af)}, ${dag(u.tid)} kl. ${klokken(new Date(u.tid))}`;
    const ud = await skuffe(f.navn, `
        ${f.link ? `<div class="am-knaprad"><a class="btn-primary" href="${escapeHtml(f.link)}" target="_blank" rel="noopener noreferrer">Åbn linket</a></div>`
        : `<p class="am-lille">${linje(nyeste)}</p><div class="am-knaprad"><button type="button" class="btn-primary" data-hent="${nyeste.id}">Hent</button>
            <label class="btn-secondary hs-vaelg">Læg ny udgave op<input type="file" id="dokUdgave" accept="${ENDELSER.map(e => `.${e}`).join(',')}"></label></div>`}
        ${gamle.length ? `<h3 class="skuffe__afsnit">Ældre udgaver</h3><div>${gamle.map(u => `<div class="dok-raekke"><span>${linje(u)}</span><button type="button" class="btn-secondary btn-sm" data-hent="${u.id}">Hent</button></div>`).join('')}</div>` : ''}
        <h3 class="skuffe__afsnit">Navn og mappe</h3>
        <form id="dokRet" autocomplete="off">
            <label class="am-felt">Navn<input type="text" name="navn" maxlength="150" required value="${escapeHtml(f.navn)}"></label>
            ${f.link ? `<label class="am-felt">Link<input type="url" name="link" maxlength="1000" required value="${escapeHtml(f.link)}"></label>` : ''}
            <label class="am-felt">Mappe<select name="mappe">${mappeValg(f.mappe)}</select></label>
            <label class="am-felt" data-ny hidden>Den nye mappes navn<input type="text" name="nyMappe" maxlength="60"></label>
            <div class="am-knaprad am-gem"><button type="submit" class="btn-primary">Gem</button><button type="button" class="btn-danger btn-sm" data-slet>Slet …</button></div>
        </form>`, { form: '#dokRet' });
    const form = ud.querySelector('#dokRet');
    ud.onchange = async (e) => {
        if (e.target.name === 'mappe') { ud.querySelector('[data-ny]').hidden = e.target.value !== NY; return; }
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
        if (k.dataset.hent) {
            const u = f.udgaver.find(x => x.id === Number(k.dataset.hent));
            k.disabled = true;
            try { gemSom(await api.hentDokumentUdgave(f.id, u.id), `${f.navn}.${u.endelse}`); } catch (x) { fejl('Filen kunne ikke hentes', x); }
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
        const m = valgtMappe(form);
        if (form.elements.mappe.value === NY && !m) return showMessage('Mappen mangler et navn', 'Skriv, hvad den nye mappe skal hedde.');
        try {
            await api.gemDokument(f.id, { navn: form.elements.navn.value, mappe: m, ...(f.link ? { link: form.elements.link.value } : {}) });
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
    const ud = await skuffe('Papirkurv', papirkurv.length ? `<p class="am-lille">Filerne slettes for altid efter 30 dage.</p>
        <div>${papirkurv.map(f => `<div class="dok-raekke"><span>${escapeHtml(f.navn)}<small>${f.dage < 1 ? 'Slettes i nat' : `${f.dage} ${f.dage === 1 ? 'dag' : 'dage'} tilbage`}</small></span><button type="button" class="btn-secondary btn-sm" data-tilbage="${f.id}">Hent tilbage</button></div>`).join('')}</div>
        <div class="am-knaprad"><button type="button" class="btn-danger btn-sm" data-toem>Tøm papirkurven …</button></div>` : '<p class="am-lille">Papirkurven er tom.</p>');
    ud.onclick = async (e) => {
        const k = e.target.closest('button');
        if (!k) return;
        try {
            if (k.dataset.tilbage) {
                await api.hentDokumentTilbage(Number(k.dataset.tilbage));
                AdminUI.kvittering('Filen er hentet tilbage');
            } else {
                if (!await confirmDialog('Tøm papirkurven?', 'Filerne og deres ældre udgaver slettes for altid.', { okText: 'Slet for altid', danger: true })) return;
                await api.toemDokumentPapirkurv(udvalg.id);
                AdminUI.kvittering('Papirkurven er tømt');
            }
        } catch (x) { fejl('Det gik ikke', x); }
        await igen();
        if (AdminUI.aabenSkuffe() === el('dokSkuffe')) visPapirkurv();
    };
}

async function visOmdoeb() {
    if (!await AdminUI.skift()) return;
    const ud = await skuffe('Omdøb en mappe', `<form id="dokOmdoeb" autocomplete="off">
        <label class="am-felt">Mappe<select name="fra">${mapper().map(m => `<option${m === mappe ? ' selected' : ''}>${escapeHtml(m)}</option>`).join('')}</select></label>
        <label class="am-felt">Nyt navn<input type="text" name="til" maxlength="60" required><small>Findes mappen allerede, bliver de to til én.</small></label>
        <div class="am-knaprad"><button type="submit" class="btn-primary">Gem</button></div></form>`);
    ud.onsubmit = async (e) => {
        e.preventDefault();
        const { fra, til } = e.target.elements;
        try {
            const r = await api.omdoebDokumentMappe(udvalg.id, fra.value, til.value);
            if (mappe === fra.value) mappe = r.mappe;
            AdminUI.lukSkuffe(el('dokSkuffe'));
            AdminUI.kvittering('Gemt');
            await igen();
        } catch (x) { fejl('Mappen blev ikke omdøbt', x); }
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
