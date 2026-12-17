// Sponsorer (sponsor.html): to gallerier — slideshow og bane-banner. Et billede
// åbnes i skuffen til højre (js/admin-ui.js), hvor det slås til og fra, får en
// slutdato, vælges til baner og slettes. Alt i skuffen gemmes med det samme.

const api = window.BadmintonAPI;
const { escapeHtml, formatDate, showMessage } = window.BadmintonUtils;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB pr. billede
const el = (id) => document.getElementById(id);

const TYPER = {
    slideshow: { galleri: 'slideshowGallery', upload: 'slideshowUploadPreview', sletAlle: 'clearAllSlideshowBtn', vis: 'Vis i slideshowet', navn: 'slideshowet', tom: 'Ingen billeder i slideshowet endnu.' },
    court: { galleri: 'courtGallery', upload: 'courtUploadPreview', sletAlle: 'clearAllCourtBtn', vis: 'Vis på banerne', navn: 'bane-banner', tom: 'Ingen bannere endnu.' }
};

let courtCount = 5;                          // fra indstillingerne
const billeder = { slideshow: [], court: [] };
let aabent = null;                           // { id, type } for billedet i skuffen
let gemmer = false;                          // én ændring ad gangen

document.addEventListener('DOMContentLoaded', () => {
    el('loginBtn').addEventListener('click', handleLogin);
    // keydown (ikke det forældede keypress), så Enter altid udløser login,
    // også når felterne er udfyldt af en password manager.
    el('adminPassword').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); handleLogin(); }
    });
    el('logoutBtn').addEventListener('click', handleLogout);

    for (const [type, knap, felt] of [['slideshow', 'slideshowUploadBtn', 'slideshowImageUpload'], ['court', 'courtUploadBtn', 'courtImageUpload']]) {
        el(knap).addEventListener('click', () => el(felt).click());
        el(felt).addEventListener('change', (e) => handleImageUpload(e, type));
        el(TYPER[type].sletAlle).addEventListener('click', () => sletAlle(type));
        el(TYPER[type].galleri).addEventListener('click', (e) => {
            const kort = e.target.closest('[data-id]');
            if (kort) aabnBillede(Number(kort.dataset.id), type);
        });
    }

    el('visTiderBtn').insertAdjacentHTML('afterbegin', Ikon('ur'));
    el('visTiderBtn').addEventListener('click', aabnTider);
    el('tidForm').addEventListener('submit', gemTider);

    el('billedAktiv').addEventListener('change', (e) => gemBillede((id) => api.toggleSponsorImageActive(id, e.target.checked)));
    el('billedUdloeb').addEventListener('change', (e) => {
        // datetime-local er lokal tid — serveren får den som UTC
        const dato = e.target.value ? new Date(e.target.value).toISOString() : null;
        gemBillede((id) => api.setSponsorImageExpiration(id, dato));
    });
    el('billedRydUdloeb').addEventListener('click', () => gemBillede((id) => api.setSponsorImageExpiration(id, null)));
    el('billedBaner').addEventListener('change', gemBaner);
    el('billedSlet').addEventListener('click', sletBillede);

    if (api.token && AdminMenu.adgang) showDashboard();
});

async function handleLogin() {
    const password = el('adminPassword').value;
    if (!password) return showMessage('Adgangskode mangler', 'Indtast adgangskoden.');
    try {
        await api.login(password);
        showDashboard();
    } catch {
        showMessage('Login fejlede', 'Forkert adgangskode');
        el('adminPassword').value = '';
    }
}

async function handleLogout() {
    // Klub-subdomæne: til klub-login (brugernavn + kode) i stedet for sidens eget kodeord-login
    if (await api.logoutTilLogin()) return;
    api.logout();
    el('loginScreen').style.display = 'block';
    el('sponsorDashboard').style.display = 'none';
    el('adminPassword').value = '';
}

async function showDashboard() {
    el('loginScreen').style.display = 'none';
    el('sponsorDashboard').style.display = 'block';
    try { courtCount = (await api.getSettings()).courtCount || 5; } catch { /* behold 5 */ }
    await Promise.all([loadGallery('slideshow'), loadGallery('court')]);
}

// ── Gallerierne ──

const erUdloebet = (img) => !!img.expiration_date && new Date(img.expiration_date) <= new Date();
const kortDato = (v) => new Date(v).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });

// Linjen under billedet: hvorfor det ikke vises — eller hvor og hvor længe
function billedTekst(img, type) {
    if (erUdloebet(img)) return { fra: true, tekst: `Udløb ${kortDato(img.expiration_date)}` };
    if (!img.is_active) return { fra: true, tekst: 'Slået fra' };
    const dele = [];
    if (type === 'court') {
        const tekst = beskrivVisning(img.court_scope || 'valgte', img.assignedCourts || []);
        if (tekst === 'Vises ikke på nogen baner') return { fra: true, tekst };
        dele.push(tekst.replace(/^Vises på /, '').replace(/^Vises /, '').replace(/^./, c => c.toUpperCase()));
    }
    if (img.expiration_date) dele.push(`${dele.length ? 'indtil' : 'Vises indtil'} ${kortDato(img.expiration_date)}`);
    return { fra: false, tekst: dele.join(' · ') || 'Vises' };
}

async function loadGallery(type) {
    const t = TYPER[type];
    try {
        // Også dem, der er slået fra. Nyeste først.
        billeder[type] = (await api.getSponsorImages(type, true))
            .sort((a, b) => new Date(b.upload_date) - new Date(a.upload_date));
    } catch (error) {
        el(t.galleri).innerHTML = `<p class="tekst-fare">Billederne kunne ikke hentes: ${escapeHtml(error.message)}</p>`;
        return;
    }
    el(t.sletAlle).hidden = !billeder[type].length;
    el(t.galleri).innerHTML = billeder[type].map(img => {
        const { fra, tekst } = billedTekst(img, type);
        return `
            <button type="button" class="sp-billede${fra ? ' sp-billede--fra' : ''}" data-id="${img.id}">
                <img src="/uploads/${escapeHtml(img.filename)}" alt="" loading="lazy">
                <span class="sp-billede__tekst"><strong>${escapeHtml(img.original_name)}</strong><span${fra ? ' class="sp-fra"' : ''}>${escapeHtml(tekst)}</span></span>
            </button>`;
    }).join('') || `<p class="am-lille">${t.tom}</p>`;
    const antal = billeder.slideshow.length + billeder.court.length;
    el('sponsorAntal').textContent = antal ? `${antal} ${antal === 1 ? 'billede' : 'billeder'}` : '';
    if (aabent && aabent.type === type) tegnBillede();
}

// ── Upload ──

async function handleImageUpload(event, type) {
    const filer = [...event.target.files];
    event.target.value = '';       // den samme fil skal kunne vælges igen
    if (!filer.length) return;
    const boks = el(TYPER[type].upload);

    const fejl = [], gyldige = [];
    for (const f of filer) {
        if (!f.type.startsWith('image/')) fejl.push(`"${f.name}" er ikke et billede`);
        else if (f.size > MAX_FILE_SIZE) fejl.push(`"${f.name}" er for stor (højst 10 MB)`);
        else gyldige.push(f);
    }
    if (fejl.length) showMessage('Nogle filer kan ikke bruges', fejl.join('\n'));
    if (!gyldige.length) return;

    const formData = new FormData();
    gyldige.forEach(f => formData.append('images', f));
    formData.append('type', type);

    // Procent fra XHR upload.onprogress. Ved 100 % behandler serveren billederne.
    const antal = (n) => `${n} ${n === 1 ? 'billede' : 'billeder'}`;
    boks.innerHTML = `<span></span><div class="am-bar"><i></i></div>`;
    const vis = (pct) => {
        boks.firstChild.textContent = pct >= 100 ? `Behandler ${antal(gyldige.length)} …` : `Uploader ${antal(gyldige.length)} … ${pct} %`;
        boks.querySelector('i').style.width = `${pct}%`;
    };
    vis(0);
    try {
        const svar = await api.uploadSponsorImages(formData, vis);
        await loadGallery(type);
        const n = svar.images ? svar.images.length : 0;
        if (n) AdminUI.kvittering(`${antal(n)} uploadet`);
        else showMessage('Upload mislykkedes', 'Ingen billeder blev uploadet.');
    } catch (error) {
        showMessage('Upload mislykkedes', error.message);
    } finally {
        boks.replaceChildren();
    }
}

// ── Skuffen: ét billede ──

const detAabne = () => aabent && billeder[aabent.type].find(i => i.id === aabent.id);

function aabnBillede(id, type) {
    aabent = { id, type };
    tegnBillede();
    AdminUI.aabnSkuffe(el('billedSkuffe'), { vedLuk: () => { aabent = null; markerAabent(); } });
}

function markerAabent() {
    document.querySelectorAll('.sp-billede').forEach(k => {
        if (aabent && Number(k.dataset.id) === aabent.id) k.setAttribute('aria-current', 'true');
        else k.removeAttribute('aria-current');
    });
}

function tegnBillede() {
    const img = detAabne();
    if (!img) return AdminUI.lukSkuffe(el('billedSkuffe'));
    markerAabent();
    const udloebet = erUdloebet(img);
    const src = `/uploads/${img.filename}`;
    el('billedNavn').textContent = img.original_name;
    el('billedStort').href = src;
    if (el('billedStort').firstChild.getAttribute('src') !== src) el('billedStort').firstChild.src = src;
    el('billedInfo').textContent = `${img.width} × ${img.height} · uploadet ${formatDate(img.upload_date)}`;

    el('billedVisTekst').textContent = TYPER[aabent.type].vis;
    el('billedAktiv').checked = !!img.is_active && !udloebet;
    el('billedAktiv').disabled = udloebet;
    el('billedUdloebet').hidden = !udloebet;

    // Serverens UTC som lokal tid i feltet (ÅÅÅÅ-MM-DDTTT:MM)
    const d = img.expiration_date ? new Date(img.expiration_date) : null;
    const to = (n) => String(n).padStart(2, '0');
    el('billedUdloeb').value = d ? `${d.getFullYear()}-${to(d.getMonth() + 1)}-${to(d.getDate())}T${to(d.getHours())}:${to(d.getMinutes())}` : '';
    el('billedRydUdloeb').hidden = !d;

    el('billedBaner').hidden = aabent.type !== 'court';
    if (aabent.type === 'court') {
        // 'alle' er standard for nye bannere. Ældre bannere uden feltet behandles
        // som 'valgte', så de bliver, hvor de er.
        const scope = img.court_scope || 'valgte';
        const baner = img.assignedCourts || [];
        document.querySelectorAll('#billedBaner [name="scope"]').forEach(r => { r.checked = r.value === scope; });
        el('billedBaneValg').innerHTML = scope === 'alle' ? '' : Array.from({ length: courtCount }, (_, i) => i + 1).map(n =>
            `<label><input type="checkbox" value="${n}"${baner.includes(n) ? ' checked' : ''}> Bane ${n}</label>`).join('');
        el('billedBaneTekst').textContent = scope === 'alle' ? 'Også baner, der kommer til senere.' : beskrivVisning(scope, baner);
    }
}

// Gemmer én ændring på det åbne billede og henter galleriet igen. Felterne er låst
// imens, så to hurtige klik ikke skriver oven i hinanden.
async function gemBillede(kald) {
    const img = detAabne();
    if (!img || gemmer) return;
    const { type } = aabent;
    gemmer = true;
    const felter = [...el('billedSkuffe').querySelectorAll('input')].filter(f => !f.disabled);
    felter.forEach(f => { f.disabled = true; });
    try {
        await kald(img.id);
        AdminUI.kvittering('Gemt');
    } catch (error) {
        showMessage('Det blev ikke gemt', error.message);
    } finally {
        felter.forEach(f => { f.disabled = false; });
        gemmer = false;
        await loadGallery(type);       // også efter en fejl, så felterne viser det, der gælder
    }
}

function gemBaner() {
    const img = detAabne();
    if (!img) return;
    const scope = document.querySelector('#billedBaner [name="scope"]:checked').value;
    let baner = img.assignedCourts || [];
    if (scope === 'valgte') {
        baner = img.court_scope === 'alle' ? baner
            : [...document.querySelectorAll('#billedBaneValg input:checked')].map(c => Number(c.value));
        // Skifter man til "udvalgte" uden at have valgt noget, starter vi med alle
        // baner markeret — så fravælger man derfra, i stedet for at banneret
        // forsvinder fra skærmene i det øjeblik, man klikker.
        if (img.court_scope === 'alle' && !baner.length) baner = Array.from({ length: courtCount }, (_, i) => i + 1);
    }
    gemBillede((id) => api.updateSponsorImageCourts(id, baner, scope));
}

/** Kort forklaring, så man kan se resultatet uden at regne efter. */
function beskrivVisning(scope, baner) {
    if (scope === 'alle') return 'Vises på alle baner';
    if (!baner.length) return 'Vises ikke på nogen baner';

    const fravalgte = [];
    for (let i = 1; i <= courtCount; i++) if (!baner.includes(i)) fravalgte.push(i);

    const liste = (n) => n.length === 1 ? `bane ${n[0]}` : `bane ${n.slice(0, -1).join(', ')} og ${n[n.length - 1]}`;
    if (!fravalgte.length) return 'Vises på alle baner';
    if (fravalgte.length <= baner.length) return `Vises på alle baner undtagen ${liste(fravalgte)}`;
    return `Vises kun på ${liste([...baner].sort((a, b) => a - b))}`;
}

async function sletBillede() {
    const img = detAabne();
    if (!img) return;
    const { type } = aabent;
    if (!await BadmintonUtils.confirmDialog('Slet billedet?',
        `"${img.original_name}" slettes og kan ikke gendannes. Skal det bare ikke vises for tiden, så slå det fra i stedet.`,
        { danger: true, okText: 'Slet' })) return;
    try {
        await api.deleteSponsorImage(img.id);
        AdminUI.lukSkuffe(el('billedSkuffe'));
        await loadGallery(type);
        AdminUI.kvittering('Billedet er slettet');
    } catch (error) {
        showMessage('Billedet blev ikke slettet', error.message);
    }
}

async function sletAlle(type) {
    const { navn } = TYPER[type];
    const liste = billeder[type];
    if (!liste.length) return;
    const antal = liste.length === 1 ? 'Det ene billede' : `Alle ${liste.length} billeder`;
    if (!await BadmintonUtils.confirmDialog('Slet alle billeder?',
        `${antal} i ${navn} slettes — også dem, der er slået fra. Det kan ikke fortrydes.`,
        { danger: true, okText: 'Ja, slet alle' })) return;
    // Parallelt, og med øje for fejl: der meldes ikke "slettet", hvis nogle fejlede
    const svar = await Promise.allSettled(liste.map(img => api.deleteSponsorImage(img.id)));
    const fejlede = svar.filter(r => r.status === 'rejected').length;
    AdminUI.lukSkuffe(el('billedSkuffe'));
    await loadGallery(type);
    if (fejlede) showMessage('Ikke alle blev slettet', `${svar.length - fejlede} af ${svar.length} billeder blev slettet. Prøv igen med resten.`);
    else AdminUI.kvittering(`Alle billeder i ${navn} er slettet`);
}

// ── Visningstider ──

async function aabnTider() {
    AdminUI.aabnSkuffe(el('tidSkuffe'));
    try {
        const s = await api.getSponsorSettings();
        el('slideDuration').value = s.slideDuration || 10;
        el('bannerDuration').value = s.bannerDuration || 20;
    } catch (error) {
        showMessage('Visningstiderne kunne ikke hentes', error.message);
    }
}

async function gemTider(e) {
    e.preventDefault();
    const tal = (id) => parseInt(el(id).value, 10);
    const slideDuration = tal('slideDuration'), bannerDuration = tal('bannerDuration');
    if ([slideDuration, bannerDuration].some(n => !(n >= 3 && n <= 120))) {
        return showMessage('Ugyldig tid', 'Tiden skal være mellem 3 og 120 sekunder.');
    }
    try {
        await api.updateSponsorSettings({ slideDuration, bannerDuration });
        AdminUI.lukSkuffe(el('tidSkuffe'));
        AdminUI.kvittering('Visningstiderne er gemt');
    } catch (error) {
        showMessage('Det blev ikke gemt', error.message);
    }
}
