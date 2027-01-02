// Brugere (admin.html#brugere): klubbens egne admins — side-rettigheden users,
// routes/klubBrugere.js. Alle i én tabel; en bruger åbnes i skuffen til højre.
// Serveren håndhæver reglerne (ikke sig selv, mindst én med Brugere); her vises
// de bare, så knapperne ikke tilbydes, hvor de alligevel afvises.

let _brugere = [];        // klubbens brugere fra serveren
let _brugerSider = [];    // [{ key, navn }] — siderne, der kan gives adgang til
let _brugerAaben = null;  // id på brugeren i skuffen, 'ny' eller null
let _rolleSider = {};     // opgave → siderne, der følger med (kun klubber med Medlemmer)
let _rolleNavne = {};     // opgave → navn

document.addEventListener('DOMContentLoaded', () => {
    const el = (id) => document.getElementById(id);
    el('nyBrugerBtn').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('nyBrugerBtn').addEventListener('click', () => aabnBruger('ny'));
    el('brugereListe').addEventListener('click', (e) => {
        const raekke = e.target.closest('[data-bruger]');
        if (raekke) aabnBruger(Number(raekke.dataset.bruger));
    });
    el('brugerForm').addEventListener('submit', (e) => {
        e.preventDefault();
        if (_brugerAaben === 'ny') opretBruger(); else gemBrugerAdgang(_brugerAaben);
    });
    el('udpegedeForm').addEventListener('submit', (e) => { e.preventDefault(); gemUdpegede(); });
    el('brugerNulstil').addEventListener('click', () => nulstilBrugerKode(_brugerAaben));
    el('brugerSlet').addEventListener('click', () => sletBruger(_brugerAaben));
});

async function showBrugere() {
    hideAllSections();
    document.getElementById('brugereSection').style.display = 'block';
    AdminMenu.saetAktiv('users');
    history.replaceState(null, '', '#brugere');
    await hentBrugere();
}

async function hentBrugere() {
    const liste = document.getElementById('brugereListe');
    try {
        const svar = await api.getKlubBrugere();
        _brugere = svar.brugere || [];
        _brugerSider = svar.sider || [];
        _rolleSider = svar.rolleSider || {};
        _rolleNavne = svar.rolleNavne || {};
        tegnBrugere();
        tegnHvemKan(svar.boerneattester);
        tegnUdpegede(svar.boerneattester);
    } catch (err) {
        liste.innerHTML = `<p class="tekst-fare">Brugerne kunne ikke hentes: ${escapeHtml(err.message)}</p>`;
    }
    hentBrugerLog();
}

// Opgaven, der giver brugeren siden ("Træner"), eller '' når den er valgt i hånden
function sideFraOpgave(b, key) {
    const r = ((b && b.roller) || []).find(x => (_rolleSider[x] || []).includes(key));
    return r ? _rolleNavne[r] || r : '';
}

// Afkrydsning af sider med en linje om, hvad siden giver. valgte = null betyder alle sider.
// b = brugeren i skuffen: ved hver valgt side står, om den følger med en opgave eller er valgt selv.
function brugerSiderHtml(valgte, b = null) {
    const alle = valgte === null;
    const har = new Set(alle ? _brugerSider.map(s => s.key) : valgte);
    const medOpgaver = !!(b && (b.roller || []).some(r => (_rolleSider[r] || []).length));
    const hvorfra = (s) => {
        if (!medOpgaver || !har.has(s.key)) return '';
        // Givet i hånden (også når en opgave giver samme side): den bliver, selv om opgaven fjernes
        const opgave = (b.egne_sider || []).includes(s.key) ? '' : sideFraOpgave(b, s.key);
        return ` <span class="maerke maerke--neutral bruger-side__fra">${opgave ? `følger med ${escapeHtml(opgave)}` : 'valgt selv'}</span>`;
    };
    const bokse = _brugerSider.map(s => `
        <label class="bruger-side${s.key === 'users' ? ' bruger-side--brugere' : ''}">
            <input type="checkbox" data-side="${s.key}" ${har.has(s.key) ? 'checked' : ''} data-skift="synkBrugerAlle()">
            <span>${escapeHtml(s.navn)}${hvorfra(s)}${s.tekst ? `<small>${escapeHtml(s.tekst)}</small>` : ''}</span>
        </label>`).join('');
    return `
        <label class="bruger-side bruger-side--alle">
            <input type="checkbox" id="brugerAlle" ${alle ? 'checked' : ''} data-skift="brugerAlleSider()">
            Alle sider (fuld adgang)
        </label>
        <div class="bruger-sider bruger-sider--forklar">${bokse}</div>`;
}

// Hvem kan se hvad? Én linje pr. side med navnene på dem, der kan åbne den
function tegnHvemKan(udpegede) {
    const navne = (l) => (l.length ? l.map(b => escapeHtml(b.username)).join(', ') : '<span class="am-lille">Ingen</span>');
    const kan = (key) => _brugere.filter(b => b.page_permissions === null || b.page_permissions.includes(key));
    const linje = (navn, tekst, hvem) => `<div class="hvem-kan__raekke"><span><strong>${escapeHtml(navn)}</strong><small>${escapeHtml(tekst || '')}</small></span><span>${hvem}</span></div>`;
    document.getElementById('hvemKanListe').innerHTML = _brugerSider.map(s => linje(s.navn, s.tekst, navne(kan(s.key)))).join('')
        + (udpegede ? linje('Børneattester', 'Ser, hvem der har en gyldig børneattest. Følger ikke med "Alle sider".', navne(_brugere.filter(b => udpegede.includes(b.id)))) : '');
}

const brugerBokse = () => [...document.querySelectorAll('#brugerSider [data-side]')];

function brugerAlleSider() {
    const alle = document.getElementById('brugerAlle').checked;
    brugerBokse().forEach(c => { c.checked = alle; });
}

function synkBrugerAlle() {
    document.getElementById('brugerAlle').checked = brugerBokse().every(c => c.checked);
}

// null = alle sider (fuld adgang), ellers listen af valgte
function laesBrugerSider() {
    const valgte = brugerBokse().filter(c => c.checked).map(c => c.dataset.side);
    return valgte.length === _brugerSider.length ? null : valgte;
}

function brugerAdgangTekst(perms) {
    if (perms === null) return 'Alle sider';
    if (!perms.length) return 'Ingen sider';
    return perms.map(k => (_brugerSider.find(s => s.key === k) || {}).navn || k).join(', ');
}

// Advarslen, når nogen får siden Brugere uden at få fuld adgang (Jesper
// 2026-12-09: ikke ved fuld adgang). Svarer true, hvis man vil fortsætte.
async function bekraeftBrugerRet(navn, foer, efter) {
    const faar = Array.isArray(efter) && efter.includes('users');
    const havde = foer === null || (Array.isArray(foer) && foer.includes('users'));
    if (!faar || havde) return true;
    return BadmintonUtils.confirmDialog(
        `Giv ${navn} adgang til Brugere?`,
        `Med adgang til Brugere kan ${navn}:\n` +
        '• oprette og slette brugere i klubben\n' +
        '• nulstille andres adgangskoder\n' +
        '• give andre adgang til alle sider — også fuld adgang og Brugere\n\n' +
        'Giv kun den adgang til personer, du stoler på.',
        { okText: 'Ja, giv adgang', cancelText: 'Annuller' }
    );
}

function sidstLoginKort(tid) {
    if (!tid) return 'Aldrig';
    // Et login fra et tidligere år skal kunne kendes fra et i år
    const d = new Date(tid);
    return d.getFullYear() === new Date().getFullYear() ? AdminHandling.hvornaar(tid) : d.toLocaleDateString('da-DK');
}

// Kun sat de sidste 60 dage før (backend/config/klubBrugere.js)
const sletteDato = (iso) => iso.split('-').reverse().join('.');

function tegnBrugere() {
    document.getElementById('brugereAntal').textContent = _brugere.length ? `${_brugere.length} kan logge ind` : '';
    const raekker = _brugere.map(b => {
        const maerker = [
            b.er_mig ? '<span class="maerke maerke--neutral">Dig</span>' : '',
            b.must_change_password ? '<span class="maerke maerke--afventer">Skal vælge sin kode</span>' : '',
            b.medlem && b.medlem.udmeldt ? '<span class="maerke maerke--afventer">Udmeldt af klubben</span>' : '',
            b.slettes ? `<span class="maerke maerke--afventer">Slettes ${sletteDato(b.slettes)}</span>` : ''
        ].filter(Boolean).join(' ');
        return `
            <tr data-bruger="${b.id}">
                <td><button type="button" class="am-tabel__navn">${escapeHtml(b.username)}</button> ${maerker}
                    ${b.medlem ? `<div class="am-lille">${escapeHtml([b.medlem.navn, ...(b.roller || []).map(r => _rolleNavne[r] || r)].join(' · '))}</div>` : ''}
                    ${b.email ? `<div class="am-lille">${escapeHtml(b.email)}</div>` : ''}</td>
                <td data-navn="Adgang">${escapeHtml(brugerAdgangTekst(b.page_permissions))}</td>
                <td data-navn="Sidst inde">${escapeHtml(sidstLoginKort(b.last_login_at))}</td>
            </tr>`;
    }).join('');
    document.getElementById('brugereListe').innerHTML = `
        <table class="am-tabel am-tabel--kort am-tabel--klik">
            <thead><tr><th>Navn</th><th>Adgang</th><th>Sidst logget ind</th></tr></thead>
            <tbody>${raekker}</tbody>
        </table>`;
}

// ── Børneattester: hvem må se siden? Kun klubber, der har den del af klubstyringen ──

function tegnUdpegede(ider) {
    const kort = document.getElementById('udpegedeKort');
    kort.hidden = !ider;
    if (!ider) return;
    document.getElementById('udpegedeAntal').textContent = ider.length ? `${ider.length} udpeget` : 'ingen udpeget endnu';
    document.getElementById('udpegedeListe').innerHTML = _brugere.map(b => `
        <label class="bruger-side"><input type="checkbox" value="${b.id}" ${ider.includes(b.id) ? 'checked' : ''}> ${escapeHtml(b.username)}</label>`).join('');
}

async function gemUdpegede() {
    const ider = [...document.querySelectorAll('#udpegedeListe input:checked')].map(c => Number(c.value));
    try {
        await api.saetBoerneattestUdpegede(ider);
        await hentBrugere();
        await AdminMenu.hentUdpeget();
        AdminUI.kvittering('Adgangen er gemt');
    } catch (err) {
        showMessage('Adgangen blev ikke gemt', err.message);
    }
}

// ── Skuffen: en bruger — eller en ny ──

function aabnBruger(id) {
    const b = id === 'ny' ? null : _brugere.find(x => x.id === id);
    if (!b && id !== 'ny') return;
    _brugerAaben = id;
    const el = (x) => document.getElementById(x);
    const mig = !!(b && b.er_mig);
    el('brugerTitel').textContent = b ? b.username : 'Ny bruger';
    el('brugerUnder').textContent = !b ? 'Brugeren får en midlertidig adgangskode, som du giver videre. Ved første login vælger brugeren sin egen.'
        : `Sidst logget ind: ${sidstLoginKort(b.last_login_at)}`
            + (b.slettes ? `. Brugeren slettes ${sletteDato(b.slettes)}, hvis der ikke logges ind inden.` : '');

    // Hvem er det, og hvad laver personen i klubben?
    el('brugerHvem').textContent = !b ? '' : [
        b.medlem ? `Medlem: ${b.medlem.navn}.` : 'Ikke koblet til et medlem.',
        (b.roller || []).length ? `Opgaver: ${b.roller.map(r => _rolleNavne[r] || r).join(', ')}.` : '',
        (b.hold || []).length ? `Træner for: ${b.hold.join(', ')}.` : ''
    ].filter(Boolean).join(' ');
    const f = el('brugerForm').elements;
    el('brugerNavnFelt').hidden = !!b;
    f.navn.value = '';
    f.mail.value = b ? b.email || '' : '';
    // Ens egen adgang kan man ikke ændre — den vises bare
    el('brugerForm').hidden = mig;
    el('brugerMig').hidden = !mig;
    el('brugerMigAdgang').textContent = mig ? `Adgang: ${brugerAdgangTekst(b.page_permissions)}` : '';
    // Ny bruger: ingen sider som udgangspunkt. Klubben vælger dem, personen skal bruge
    el('brugerSider').innerHTML = mig ? '' : brugerSiderHtml(b ? b.page_permissions : [], b);
    el('brugerGem').textContent = b ? 'Gem' : 'Opret bruger';
    el('brugerHandlinger').hidden = !b || mig;

    AdminUI.aabnSkuffe(el('brugerSkuffe'), { vedLuk: () => { _brugerAaben = null; } });
    if (!b) f.navn.focus();
}

const lukBruger = () => AdminUI.lukSkuffe(document.getElementById('brugerSkuffe'));

// Den midlertidige kode vises én gang — med en knap til at kopiere den
function visMidlertidigKode(titel, navn, kode) {
    const adresse = `${location.origin}/club-login.html`;
    showMessage(titel, '', [{ text: 'Jeg har givet koden videre', style: 'primary' }], {
        bodyHtml: `
            <p>Giv koden til <strong>${escapeHtml(navn)}</strong>. Den vises kun nu.</p>
            <div class="bruger-kode">
                <code id="midlertidigKode">${escapeHtml(kode)}</code>
                <button type="button" class="btn-secondary btn-sm" data-klik="kopierMidlertidigKode(this)">Kopiér</button>
            </div>
            <p class="tekst-daempet tekst-mindre">${escapeHtml(navn)} logger ind på <strong>${escapeHtml(adresse)}</strong> og vælger sin egen kode ved første login.</p>`
    });
}

async function kopierMidlertidigKode(knap) {
    try {
        await navigator.clipboard.writeText(document.getElementById('midlertidigKode').textContent);
        knap.textContent = 'Kopieret';
    } catch {
        knap.textContent = 'Markér og kopiér selv';
    }
}

async function opretBruger() {
    const f = document.getElementById('brugerForm').elements;
    const navn = f.navn.value.trim();
    if (!navn) { showMessage('Mangler brugernavn', 'Skriv et brugernavn til den nye bruger.'); return; }
    const sider = laesBrugerSider();
    if (!(await bekraeftBrugerRet(navn, [], sider))) return;

    const knap = document.getElementById('brugerGem');
    knap.disabled = true;
    try {
        const svar = await api.opretKlubBruger(navn, f.mail.value.trim() || undefined, sider);
        lukBruger();
        await hentBrugere();
        visMidlertidigKode('Brugeren er oprettet', svar.bruger.username, svar.midlertidigKode);
    } catch (err) {
        showMessage('Brugeren blev ikke oprettet', err.message);
    } finally {
        knap.disabled = false;
    }
}

async function gemBrugerAdgang(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const sider = laesBrugerSider();
    const mail = document.getElementById('brugerForm').elements.mail.value.trim();
    if (!(await bekraeftBrugerRet(b.username, b.page_permissions, sider))) return;
    try {
        await api.retKlubBruger(id, { pagePermissions: sider, email: mail });
        lukBruger();
        await hentBrugere();
        AdminUI.kvittering(`${b.username} er gemt`);
    } catch (err) {
        showMessage('Ændringen blev ikke gemt', err.message);
    }
}

async function nulstilBrugerKode(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const ok = await BadmintonUtils.confirmDialog(
        `Nulstil koden for ${b.username}?`,
        `${b.username} bliver logget ud med det samme og får en midlertidig kode, som du giver videre. Den gamle kode virker ikke længere.`,
        { okText: 'Nulstil kode', cancelText: 'Annuller' }
    );
    if (!ok) return;
    try {
        const svar = await api.nulstilKlubBrugerKode(id);
        await hentBrugere();
        visMidlertidigKode('Koden er nulstillet', b.username, svar.midlertidigKode);
    } catch (err) {
        showMessage('Koden blev ikke nulstillet', err.message);
    }
}

async function sletBruger(id) {
    const b = _brugere.find(x => x.id === id);
    if (!b) return;
    const ok = await BadmintonUtils.confirmDialog(
        `Slet ${b.username}?`,
        `${b.username} bliver logget ud med det samme og kan ikke logge ind igen. Det kan ikke fortrydes.`,
        { okText: 'Slet bruger', cancelText: 'Annuller', danger: true }
    );
    if (!ok) return;
    try {
        await api.sletKlubBruger(id);
        lukBruger();
        await hentBrugere();
        AdminUI.kvittering(`${b.username} er slettet`);
    } catch (err) {
        showMessage('Brugeren blev ikke slettet', err.message);
    }
}

// ── Loggen: hvem oprettede, slettede eller ændrede hvem og hvornår ──
const BRUGER_LOG_TEKST = {
    oprettet: (r) => `oprettede ${r.bruger}`,
    slettet: (r) => `slettede ${r.bruger}`,
    rettigheder: (r) => `ændrede adgang for ${r.bruger}`,
    mail: (r) => `ændrede mail for ${r.bruger}`,
    kode_nulstillet: (r) => `nulstillede koden for ${r.bruger}`,
    kode_sat: (r) => `satte en ny kode for ${r.bruger}`,
    boerneattest_til: (r) => `gav ${r.bruger} adgang til Børneattester`,
    boerneattest_fra: (r) => `fjernede ${r.bruger}s adgang til Børneattester`,
    udvalg_til: (r) => `satte ${r.bruger} i et udvalg`,
    udvalg_fra: (r) => `tog ${r.bruger} ud af et udvalg`,
    medlem_til: (r) => `koblede ${r.bruger} til et medlem`,
    medlem_fra: (r) => `fjernede koblingen mellem ${r.bruger} og et medlem`,
    kode_skiftet: () => 'skiftede sin adgangskode'
};

function brugerLogLinje(r) {
    const hvem = r.rolle === 'super' ? 'Super-admin' : r.udfoert_af;
    const hvad = (BRUGER_LOG_TEKST[r.handling] || (() => `${r.handling} ${r.bruger}`))(r);
    return `${hvem} ${hvad}`;
}

async function hentBrugerLog() {
    const liste = document.getElementById('brugerLogListe');
    let raekker;
    try {
        raekker = await api.getKlubBrugerLog();
    } catch {
        liste.innerHTML = '<p class="am-lille">Loggen kunne ikke hentes.</p>';
        return;
    }
    document.getElementById('brugerLogAntal').textContent = raekker.length ? `${raekker.length} seneste` : 'ingen endnu';
    liste.innerHTML = raekker.map(r => `
        <div class="bruger-log-raekke">
            <span class="am-tal">${new Date(r.tidspunkt).toLocaleString('da-DK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            <span>${escapeHtml(brugerLogLinje(r))}${r.detaljer ? `<br><small>${escapeHtml(r.detaljer)}</small>` : ''}</span>
        </div>`).join('');
}
