// Tablets og TV (admin.html#device-tokens): hallens adgangslinks som én tabel — et
// link pr. linje med de skærme og tablets, der bruger det. Et link åbnes i skuffen
// til højre (js/admin-ui.js): status, opdatering, fejllog, kiosk.conf og indstillinger.
// Hændelserne fra de sidste 30 dage står til højre.

let sidsteAdgangslinks = [];        // linkene, som serveren sendte dem
let _skaerme = [];                  // TV og oversigter, der har givet livstegn
let _tablets = [];                  // tablets med batteri
let _udstyrStates = [];             // banerne — er et TV væk, mens der spilles?
let _nyesteVersion = null;          // nyeste udgivne Badminton TV
let _dtFilter = 'alle';
let _dtAaben = null;                // id på linket i skuffen, 'ny' eller null
let _dtBaner = 4;

function adgangslinkNavn(id) {
    const t = sidsteAdgangslinks.find(x => x.id === id);
    return t ? `"${t.name}"` : 'dette link';
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('nytLinkBtn').insertAdjacentHTML('afterbegin', Ikon('plus'));
    document.getElementById('nytLinkBtn').addEventListener('click', () => aabnLink('ny'));
    document.getElementById('dtFiltre').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-filter]');
        if (!chip) return;
        _dtFilter = chip.dataset.filter;
        tegnLinks();
    });
    document.getElementById('deviceTokensList').addEventListener('click', (e) => {
        const raekke = e.target.closest('[data-link]');
        if (raekke) aabnLink(Number(raekke.dataset.link));
    });
    const form = document.getElementById('dtForm');
    form.addEventListener('submit', gemLink);
    form.addEventListener('change', (e) => { if (e.target.name === 'type') visLinkFelter(); });
});

async function showDeviceTokens() {
    hideAllSections();
    document.getElementById('deviceTokensSection').style.display = 'block';
    AdminMenu.saetAktiv('devicetokens');
    history.replaceState(null, '', '#device-tokens');
    try { _dtBaner = (await api.getSettings()).courtCount || 4; } catch { /* behold det sidste */ }
    await loadDeviceTokens();
}

async function loadDeviceTokens() {
    try {
        sidsteAdgangslinks = await api.getDeviceTokens() || [];
    } catch (err) {
        document.getElementById('deviceTokensList').innerHTML = `<div class="am-kort"><p class="tekst-fare">Adgangslinkene kunne ikke hentes: ${escapeHtml(err.message)}</p></div>`;
        return;
    }
    tegnLinks();
    await loadSkaermLog();
    await refreshSkaermStatus();
    startSkaermStatusRefresh();
}

// ── Status: livstegn fra TV og oversigt (hvert 20. sek.) og tablets med batteri ──
let skaermStatusInterval = null;
let skaermStatusTik = 0;

function startSkaermStatusRefresh() {
    stopInterval(skaermStatusInterval);
    skaermStatusInterval = synligInterval(async () => {
        // Stop af sig selv, når siden er skiftet væk fra Tablets og TV
        if (document.getElementById('deviceTokensSection').style.display === 'none') {
            stopInterval(skaermStatusInterval);
            skaermStatusInterval = null;
            return;
        }
        // Hændelsesloggen hvert minut, statussen hvert 15. sekund
        if (++skaermStatusTik % 4 === 0) await loadSkaermLog();
        refreshSkaermStatus();
    }, 15000);
}

async function refreshSkaermStatus() {
    const [skaerme, tablets, nyeste, states] = await Promise.all([
        api.getScreens().catch(() => null), hentTabletBatterier(), hentNyesteTvVersion(),
        api.getAllGameStates().catch(() => null)
    ]);
    if (!skaerme) return;                 // status er en bonus — lad det, der står, blive
    _skaerme = skaerme;
    _tablets = tablets || [];
    _nyesteVersion = nyeste;
    if (states) _udstyrStates = states;
    tegnLinks();
    tegnLinkStatus();
}

// ── Listen ──

const erTablet = (t) => t.destination.startsWith('court/');

const linkVises = (t) => t.destination === 'oversigt' ? 'Oversigt'
    : `${erTablet(t) ? 'Tæller' : 'TV'}, bane ${t.destination.split('/')[1]}`;

// Aktive før tilbagekaldte, oversigten først, derefter efter banenummer og navn
function dtSorteringsNoegle(t) {
    const bane = Number(t.destination.split('/')[1]) || 0;
    return [t.is_active ? 0 : 1, t.destination === 'oversigt' ? 0 : 1, bane, erTablet(t) ? 1 : 0, (t.name || '').toLowerCase()];
}

function sammenlignDt(a, b) {
    const ka = dtSorteringsNoegle(a), kb = dtSorteringsNoegle(b);
    for (let i = 0; i < ka.length; i++) {
        if (ka[i] < kb[i]) return -1;
        if (ka[i] > kb[i]) return 1;
    }
    return 0;
}

const skaermPaaNyeste = (s) => !!(_nyesteVersion && s.kioskVersion && !tvVersionNyere(_nyesteVersion, s.kioskVersion));

// Kort beskrivelse af, hvordan det går med linkets skærme og tablets.
// prik: 'win' | 'adv' | 'fare' | 'graa'. problem = noget, man bør se på — et slukket
// TV i en tom hal er ikke et problem (samme regel som "Kræver handling" på Oversigt).
function linkTilstand(t) {
    if (!t.is_active) return { prik: 'graa', tekst: 'Tilbagekaldt', problem: false };
    const skaerme = _skaerme.filter(s => s.tokenId === t.id);
    const tablets = _tablets.filter(b => b.tokenId === t.id);
    const vaek = AdminHandling.tavseSkaerme(skaerme, _udstyrStates, Date.now())[0];
    if (vaek) return { prik: 'fare', tekst: `Væk i ${skaermVarighed(vaek.sekunderSiden)} — der spilles på banen`, problem: true };
    for (const s of skaerme) {
        const o = s.opdatering && s.opdatering.status;
        if ((o === 'fejl' || o === 'mislykket') || skaermOpdateringFejlHtml(s.navn || s.klientId, skaermPaaNyeste(s))) {
            return { prik: 'fare', tekst: 'Opdateringen gik galt', problem: true };
        }
    }
    const lav = tablets.find(b => !b.lader && b.procent <= AdminHandling.BATTERI_LAV && batteriAlder(b) <= AdminHandling.BATTERI_FRISK_SEK);
    if (lav) return { prik: lav.procent <= 10 ? 'fare' : 'adv', tekst: 'Skal til opladeren', problem: true };

    const alder = [...skaerme.map(s => s.sekunderSiden), ...tablets.map(batteriAlder)].sort((a, b) => a - b);
    if (!alder.length) return t.last_used_at ? { prik: 'graa', tekst: 'Slukket', problem: false } : { prik: 'graa', tekst: 'Ikke taget i brug', problem: false };
    if (alder[0] >= 300) return { prik: 'graa', tekst: 'Slukket', problem: false };
    const gamle = skaerme.find(s => s.sekunderSiden < 60 && s.dataAlderSek > 30);
    if (gamle) return { prik: 'adv', tekst: `Viser tal, der er ${skaermVarighed(gamle.dataAlderSek)} gamle`, problem: true };
    const igang = skaerme.find(s => s.opdatering && SKAERM_OPDATERING_IGANG.has(s.opdatering.status));
    if (igang) return { prik: 'adv', tekst: 'Opdaterer …', problem: false };
    if (alder[0] >= 60) return { prik: 'adv', tekst: `Intet livstegn i ${skaermVarighed(alder[0])}`, problem: false };
    // Flere på samme link (fx et TV i hver ende af banen): sig til, når ikke alle kører
    const koerer = alder.filter(a => a < 60).length;
    return { prik: 'win', tekst: alder.length > 1 ? (koerer === alder.length ? (koerer === 2 ? 'Begge kører' : `Alle ${koerer} kører`) : `${koerer} af ${alder.length} kører`) : 'Kører', problem: false };
}

const prikHtml = (prik) => `<i class="am-prik${prik === 'win' ? '' : ` am-prik--${prik}`}"></i>`;

// Navnene under linkets navn, når flere skærme bruger det samme link
function linkEnheder(t) {
    const navne = _skaerme.filter(s => s.tokenId === t.id).map(s => s.navn || 'uden navn')
        .sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));
    return navne.length > 1 ? `<small class="dt-navne">${escapeHtml(navne.join(' · '))}</small>` : '';
}

// Version for TV, batteri for tablets
function linkDetalje(t) {
    const tablets = _tablets.filter(b => b.tokenId === t.id);
    if (tablets.length) return tablets.map(batteriMaerke).join(' ');
    const versioner = [...new Set(_skaerme.filter(s => s.tokenId === t.id && s.kioskVersion).map(s => s.kioskVersion))];
    return versioner.map(v => `${escapeHtml(v)}${_nyesteVersion && tvVersionNyere(_nyesteVersion, v) ? ' <span class="tekst-advarsel">ikke nyeste</span>' : ''}`).join(', ');
}

function linkSidstSet(t) {
    const alder = [..._skaerme.filter(s => s.tokenId === t.id).map(s => s.sekunderSiden),
        ..._tablets.filter(b => b.tokenId === t.id).map(batteriAlder)];
    if (alder.length) {
        const a = Math.min(...alder);
        return a < 60 ? 'Nu' : `${skaermVarighed(a)} siden`;
    }
    if (!t.last_used_at) return 'Aldrig';
    return AdminHandling.hvornaar(t.last_used_at);
}

const DT_FILTRE = [
    { id: 'alle', navn: 'Alle', med: (t) => t.is_active },
    { id: 'problemer', navn: 'Problemer', med: (t) => linkTilstand(t).problem },
    { id: 'skaerme', navn: 'TV og oversigt', med: (t) => t.is_active && !erTablet(t) },
    { id: 'tablets', navn: 'Tablets', med: (t) => t.is_active && erTablet(t) },
    { id: 'tilbagekaldt', navn: 'Tilbagekaldte', med: (t) => !t.is_active }
];

function tegnLinks() {
    const links = sidsteAdgangslinks;
    const aktive = links.filter(t => t.is_active);
    const antal = (n, en, flere) => `${n} ${n === 1 ? en : flere}`;
    const tablets = aktive.filter(erTablet).length;
    document.getElementById('dtAntal').textContent = aktive.length
        ? `${antal(aktive.length - tablets, 'skærm', 'skærme')} · ${antal(tablets, 'tablet', 'tablets')}` : '';

    const filtre = DT_FILTRE.map(f => ({ ...f, liste: links.filter(f.med) }))
        .filter(f => f.liste.length || f.id === 'alle' || f.id === _dtFilter);
    document.getElementById('dtFiltre').innerHTML = filtre.length > 1 ? filtre.map(f =>
        `<button type="button" class="am-chip" data-filter="${f.id}" aria-pressed="${f.id === _dtFilter}">${f.navn}<span>${f.liste.length}</span></button>`).join('') : '';

    const liste = document.getElementById('deviceTokensList');
    if (!links.length) {
        liste.innerHTML = '<div class="am-kort"><p class="am-lille">Ingen tablets eller skærme endnu. Tryk "Nyt adgangslink" for at lave det første.</p></div>';
        return;
    }
    // Altid i baneorden, så en linje står samme sted hver gang. Problemerne har prikken og deres eget filter.
    const vises = (filtre.find(f => f.id === _dtFilter) || filtre[0]).liste
        .map(t => ({ t, tilstand: linkTilstand(t) }))
        .sort((a, b) => sammenlignDt(a.t, b.t));
    if (!vises.length) {
        liste.innerHTML = `<div class="am-kort"><p class="am-lille">${_dtFilter === 'problemer' ? 'Ingen problemer lige nu.' : 'Her er ikke noget.'}</p></div>`;
        return;
    }
    // TV'er og tablets hver for sig: de ses efter på forskellige tidspunkter og af forskellige grunde
    const grupper = [
        { navn: 'TV og oversigt', detalje: 'Version', liste: vises.filter(x => !erTablet(x.t)) },
        { navn: 'Tablets', detalje: 'Batteri', liste: vises.filter(x => erTablet(x.t)) }
    ].filter(g => g.liste.length);
    liste.innerHTML = grupper.map(g => `
        <section class="am-kort am-kort--tabel dt-gruppe">
        <h2 class="am-kort__titel dt-gruppe__titel">${g.navn} <small>${g.liste.length}</small></h2>
        <table class="am-tabel am-tabel--kort am-tabel--klik dt-tabel">
            <thead><tr><th>Navn</th><th>Viser</th><th>Tilstand</th><th>${g.detalje}</th><th>Sidst set</th></tr></thead>
            <tbody>${g.liste.map(({ t, tilstand }) => `
                <tr data-link="${t.id}"${_dtAaben === t.id ? ' aria-current="true"' : ''}>
                    <td><button type="button" class="am-tabel__navn">${escapeHtml(t.name)}</button>${linkEnheder(t)}</td>
                    <td data-navn="Viser">${escapeHtml(linkVises(t))}</td>
                    <td data-navn="Tilstand">${prikHtml(tilstand.prik)}${escapeHtml(tilstand.tekst)}</td>
                    <td data-navn="${g.detalje}">${linkDetalje(t)}</td>
                    <td data-navn="Sidst set">${escapeHtml(linkSidstSet(t))}</td>
                </tr>`).join('')}</tbody>
        </table>
        </section>`).join('');
}

// ── Skuffen: et link — eller et nyt ──

const dtEl = (id) => document.getElementById(id);
const dtLinkAdresse = (t) => `${window.location.origin}/t/${t.token}`;

function aabnLink(id) {
    const t = id === 'ny' ? null : sidsteAdgangslinks.find(x => x.id === id);
    if (!t && id !== 'ny') return;
    _dtAaben = id;
    dtEl('dtTitel').textContent = t ? t.name : 'Nyt adgangslink';
    dtEl('dtUnder').textContent = t ? (t.is_active ? linkVises(t) : 'Tilbagekaldt — linket virker ikke')
        : 'En skærm eller tablet åbner linket én gang og viser derefter det, du vælger her.';

    // Adressen og kiosk.conf (kun TV og oversigt)
    dtEl('dtLinkAfsnit').hidden = !t || !t.is_active;
    const skjult = !!t && !t.token;     // kamera på linket og en bruger uden Livestream
    dtEl('dtSkjult').hidden = !skjult;
    dtEl('dtLinkLinje').hidden = skjult;
    dtEl('dtKiosk').hidden = !t || erTablet(t) || skjult;
    dtEl('dtKiosk').open = false;
    dtEl('dtTabletHjaelp').hidden = !t || !erTablet(t);
    if (t) {
        dtEl('dtLink').value = skjult ? '' : dtLinkAdresse(t);
        dtEl('kc-navn').value = kioskNavn(t.name);
        dtEl('kc-navnvis').textContent = kioskNavn(t.name);
    }
    toemKioskFelter();

    // Navn, bane og indstillinger
    const f = dtEl('dtForm').elements;
    dtEl('dtForm').hidden = !!t && !t.is_active;
    dtEl('dtFormTitel').hidden = !t;
    const [type, bane] = t ? t.destination.split('/') : ['tv', '1'];
    f.bane.replaceChildren(...Array.from({ length: _dtBaner }, (_, i) => new Option(`Bane ${i + 1}`, i + 1)));
    // Banen kan være sat ned under Indstillinger — vis den alligevel
    if (bane && ![...f.bane.options].some(o => o.value === bane)) f.bane.append(new Option(`Bane ${bane}`, bane));
    f.navn.value = t ? t.name : '';
    f.type.value = type;
    f.bane.value = bane || '1';
    f.laast.checked = t ? !!t.locked : true;
    f.qr.checked = t ? !!t.show_qr_on_tv : true;
    dtEl('dtGem').textContent = t ? 'Gem' : 'Opret link';
    dtEl('dtGemHjaelp').hidden = !t;
    visLinkFelter();

    dtEl('dtTilbagekald').hidden = !t || !t.is_active;
    dtEl('dtGenaktiver').hidden = !t || !!t.is_active;
    dtEl('dtSlet').hidden = !t || !!t.is_active;

    tegnLinkStatus();
    tegnLinks();
    AdminUI.aabnSkuffe(dtEl('dtSkuffe'), { vedLuk: () => { _dtAaben = null; toemKioskFelter(); tegnLinks(); } });
    if (!t) f.navn.focus();
}

function visLinkFelter() {
    const f = dtEl('dtForm').elements;
    dtEl('dtBaneFelt').hidden = f.type.value === 'oversigt';
    dtEl('dtQrFelt').hidden = f.type.value !== 'tv';      // QR-koden findes kun på et bane-TV
}

// Kun statussen tegnes om hvert 15. sekund — felterne, man er ved at udfylde, røres ikke
function tegnLinkStatus() {
    if (typeof _dtAaben !== 'number') { dtEl('dtStatus').innerHTML = ''; dtEl('dtFaelles').hidden = true; return; }
    const id = _dtAaben;
    const skaerme = _skaerme.filter(s => s.tokenId === id);
    const antal = skaerme.length;
    // Hver skærm i sin egen boks; det fælles (forklaringen, hvor mange de er) uden for boksene
    dtEl('dtStatus').innerHTML = (antal > 1 ? `<h3 class="dt-antal">${antal} skærme bruger linket</h3>` : '')
        + renderSkaerme(skaerme)
        + renderTabletBatterier(_tablets.filter(b => b.tokenId === id));
    dtEl('dtFaelles').hidden = antal < 2;
    dtEl('dtFaelles').textContent = antal === 2 ? 'Linket og indstillingerne herunder gælder begge skærme.' : `Linket og indstillingerne herunder gælder alle ${antal} skærme.`;
}

async function gemLink(e) {
    e.preventDefault();
    const f = dtEl('dtForm').elements;
    const id = _dtAaben;
    const navn = f.navn.value.trim();
    if (!navn) return showMessage('Mangler navn', 'Giv linket et navn, fx "TV bane 2".');
    const type = f.type.value;
    const destination = type === 'oversigt' ? 'oversigt' : `${type}/${f.bane.value}`;
    const qr = type === 'tv' ? f.qr.checked : true;
    dtEl('dtGem').disabled = true;
    try {
        if (id === 'ny') {
            const nyt = await api.createDeviceToken(navn, destination, f.laast.checked, qr);
            await loadDeviceTokens();
            AdminUI.kvittering('Linket er oprettet');
            if (nyt && nyt.id) aabnLink(nyt.id);        // vis adressen med det samme
        } else {
            // Enheder, der bruger linket, opdager ændringen selv inden for et minut og
            // skifter side (js/adgangslink-vagt.js) — linket skal ikke sættes ind igen
            await api.updateDeviceToken(id, { name: navn, destination, locked: f.laast.checked, showQrOnTv: qr });
            await loadDeviceTokens();
            AdminUI.kvittering('Gemt — skærmen skifter selv inden for et minut');
            if (_dtAaben === id) aabnLink(id);
        }
    } catch (err) {
        showMessage('Fejl', err.message || 'Linket kunne ikke gemmes.');
    } finally {
        dtEl('dtGem').disabled = false;
    }
}

// Efter tilbagekald/genaktivér/slet: hent listen, og vis linket, som det er nu
async function efterLinkHandling(id, besked) {
    await loadDeviceTokens();
    AdminUI.kvittering(besked);
    if (sidsteAdgangslinks.some(t => t.id === id)) aabnLink(id);
    else AdminUI.lukSkuffe(dtEl('dtSkuffe'));
}

async function handleDeleteDeviceToken(id = _dtAaben) {
    if (!await BadmintonUtils.confirmDialog('Tilbagekald adgangslink',
        `Enheder, der bruger linket ${adgangslinkNavn(id)}, mister adgang med det samme.

Linket kan genaktiveres bagefter, men får så en ny adresse — enhederne skal have det nye link.`,
        { danger: true, okText: 'Tilbagekald' })) return;
    try {
        await api.deleteDeviceToken(id);
        await efterLinkHandling(id, 'Linket er tilbagekaldt');
    } catch (err) {
        showMessage('Fejl', err.message);
    }
}

// Et tilbagekaldt link tages i brug igen (nr. 44). Serveren giver det en ny
// adresse, og de gamle sessioner virker ikke igen — enhederne skal have det nye link.
async function handleGenaktiverDeviceToken(id = _dtAaben) {
    if (!await BadmintonUtils.confirmDialog('Genaktivér adgangslink',
        `Genaktivér linket ${adgangslinkNavn(id)}?

Det får en ny adresse: den gamle virker ikke igen, og enheder, der brugte linket før, skal have det nye link (eller en ny kiosk.conf). Navn, bane og indstillinger bevares.`,
        { okText: 'Genaktivér' })) return;
    try {
        await api.request(`/device-tokens/${id}/genaktiver`, { method: 'PUT' });
        if (_dtFilter === 'tilbagekaldt') _dtFilter = 'alle';
        await efterLinkHandling(id, 'Linket virker igen — med en ny adresse');
    } catch (err) {
        showMessage('Fejl', err.message);
    }
}

async function handlePermanentDeleteDeviceToken(id = _dtAaben) {
    if (!await BadmintonUtils.confirmDialog('Slet permanent',
        `Adgangslinket ${adgangslinkNavn(id)} slettes permanent og kan ikke gendannes.`,
        { danger: true, okText: 'Slet' })) return;
    try {
        await api.permanentlyDeleteDeviceToken(id);
        await efterLinkHandling(id, 'Linket er slettet');
    } catch (err) {
        showMessage('Fejl', err.message);
    }
}

function kopierDtLink(knap) { return copyLink(document.getElementById('dtLink').value, knap); }
async function copyLink(link, knap) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(link);
        } else {
            // Uden https (lokal installation): den gamle måde
            const ta = document.createElement('textarea');
            ta.value = link;
            ta.style.cssText = 'position:fixed;opacity:0;';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
    } catch {
        return showMessage('Kunne ikke kopiere', 'Markér teksten, og kopiér den selv.');
    }
    const foer = knap.textContent;
    knap.textContent = '✓ Kopieret';
    setTimeout(() => { knap.textContent = foer; }, 2000);
}

// ── Skærmenes hændelseslog (30 dage, gemt på serveren) ──
let _skaermLog = [];
let _skaermLogFilter = '';
let _skaermLogAlle = false;      // false = kun det seneste døgn

const skaermNoegle = (h) => h.navn || h.klient_id || h.klientId;

function skaermHaendelseTekst(h) {
    const v = skaermVarighed(h.sek || 0);
    switch (h.type) {
        case 'frys': return `Browseren stod stille i ${v}`;
        case 'net': return `Ingen forbindelse til serveren i ${v}`;
        case 'genstart': return `Væk i ${v} og startet forfra — genstartet, eller den frøs`;
        case 'vaek': return `Ingen livstegn i ${v} — kom tilbage af sig selv`;
        // TV-PC'ens egen rapport — teksten kommer fra PC'en (kiosk: rapport)
        case 'pc-brat': return h.tekst || "PC'en stoppede brat — frøs, eller mistede strømmen";
        case 'pc-panik': return h.tekst || "Kernenedbrud — PC'en genstartede af sig selv";
        case 'pc-knap': return h.tekst || 'Slukket på tænd/sluk-knappen';
        case 'pc-genstart': return h.tekst || "PC'en blev genstartet";
        case 'net-wifi': return h.tekst || 'WiFi-forbindelsen var væk og kom igen';
        case 'net-server': return h.tekst || 'Ingen forbindelse til serveren, men hallens netværk virkede';
        case 'net-ipv6': return h.tekst || 'Serveren kunne kun nås over IPv4 — hallens IPv6 driller';
        case 'net-genstart': return h.tekst || "Ingen WiFi-forbindelse — PC'en blev genstartet";
        case 'net-kort': return h.tekst || "WiFi-kortet svarer ikke — træk strømstikket ud i 1 minut";
        // Den automatiske opdatering (nr. 99)
        case 'opd-fejl': return h.tekst || 'Den automatiske opdatering fejlede';
        case 'opd-tilbage': return h.tekst || "En ny version startede ikke rigtigt — PC'en kører den forrige igen";
        case 'browser-genstart': return 'Browseren frøs og blev genstartet af browser-vagten'
            + (h.tekst ? ` (${h.tekst})` : '');
        default: return h.tekst || h.type;
    }
}

// Loguddrag fra TV-PC'ens rapporter: hentet én gang, og åbne forbliver åbne,
// når loggen tegnes igen (hvert minut)
const _haendelseLogs = new Map();
const _aabneLogs = new Set();

async function visHaendelseLog(id) {
    if (_aabneLogs.has(id)) {
        _aabneLogs.delete(id);
    } else {
        if (!_haendelseLogs.has(id)) {
            try { _haendelseLogs.set(id, await api.getScreenEventLog(id)); }
            catch (e) { _haendelseLogs.set(id, `Loggen kunne ikke hentes: ${e.message}`); }
        }
        _aabneLogs.add(id);
    }
    renderSkaermLog();
}

function haendelseLogHtml(h) {
    if (!h.har_log) return '';
    const aaben = _aabneLogs.has(h.id);
    return ` <a href="#" data-klik="visHaendelseLog(${Number(h.id)});return false;" class="haendelse-log-link">${aaben ? 'Skjul log' : 'Vis log'}</a>`
        + (aaben ? `<pre class="haendelse-log">${escapeHtml(_haendelseLogs.get(h.id) || '')}</pre>` : '');
}

async function loadSkaermLog() {
    try { _skaermLog = await api.getScreenEvents(30); } catch { return; } // bonus — lad loggen stå
    renderSkaermLog();
}

// Én skærms hændelser (fra skuffen). På en lille skærm ligger loggen bag skuffen
function visSkaermLog(noegle) {
    _skaermLogFilter = noegle || '';
    _skaermLogAlle = true;
    renderSkaermLog();
    if (window.matchMedia('(max-width: 1500px)').matches) AdminUI.lukSkuffe(dtEl('dtSkuffe'));
    document.getElementById('skaermLogBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function saetSkaermLogAlle(alle) {
    _skaermLogAlle = alle;
    if (!alle) _skaermLogFilter = '';
    renderSkaermLog();
}

function renderSkaermLog() {
    const boks = document.getElementById('skaermLogBox');
    if (!boks) return;
    const skaerme = [...new Set(_skaermLog.map(skaermNoegle))].sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));
    if (_skaermLogFilter && !skaerme.includes(_skaermLogFilter)) _skaermLogFilter = '';
    const doegn = Date.now() - 24 * 3600 * 1000;
    const viste = _skaermLog.filter(h => (_skaermLogAlle || new Date(h.fra).getTime() >= doegn)
        && (!_skaermLogFilter || skaermNoegle(h) === _skaermLogFilter));

    const dagNavn = (d) => {
        const i = new Date(); i.setHours(0, 0, 0, 0);
        const dag = new Date(d); dag.setHours(0, 0, 0, 0);
        const forskel = Math.round((i - dag) / 86400000);
        if (forskel === 0) return 'I dag';
        if (forskel === 1) return 'I går';
        return dag.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
    };
    let sidsteDag = '';
    const raekker = viste.map(h => {
        const d = new Date(h.fra);
        const dag = dagNavn(d);
        const overskrift = dag !== sidsteDag ? `<h3 class="dt-dag">${escapeHtml(dag)}</h3>` : '';
        sidsteDag = dag;
        const hvor = h.side === 'oversigt' ? 'oversigt' : `bane ${h.bane || '?'}`;
        return `${overskrift}
            <div class="dt-haendelse">
                <span class="am-tal">${d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}</span>
                <span><strong>${escapeHtml(skaermNoegle(h))}</strong> <small>${hvor}</small><br>${escapeHtml(skaermHaendelseTekst(h))}${haendelseLogHtml(h)}</span>
            </div>`;
    }).join('');

    boks.innerHTML = `
        <h2 class="am-kort__titel">Hændelser <small>${_skaermLogAlle ? `${viste.length} på 30 dage` : 'det seneste døgn'}</small></h2>
        ${_skaermLogAlle && skaerme.length > 1 ? `<label class="am-felt"><span class="am-kun-laeser">Skærm</span>
            <select data-skift="visSkaermLog(this.value)">
                <option value="">Alle skærme</option>
                ${skaerme.map(n => `<option value="${escapeHtml(n)}"${n === _skaermLogFilter ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}
            </select></label>` : ''}
        ${raekker || `<p class="am-lille">${_skaermLogAlle ? 'Ingen hændelser de seneste 30 dage.' : 'Ingen skærm har stået stille, mistet forbindelsen eller startet forfra.'}</p>`}
        ${_skaermLogAlle ? '<div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-klik="saetSkaermLogAlle(false)">Vis kun det seneste døgn</button></div>'
            : _skaermLog.length ? `<div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-klik="saetSkaermLogAlle(true)">Vis 30 dage (${_skaermLog.length})</button></div>` : ''}`;
}

async function fjernSkaerm(klientId) {
    try {
        await api.deleteScreen(klientId);
    } catch (e) {
        if (e.status !== 404) { BadmintonUtils.showMessage('Skærmen kunne ikke fjernes', e.message); return; }
    }
    refreshSkaermStatus();
}

// "Installér nyeste nu": TV-PC'en henter ellers selv en ny version et døgn efter
// udgivelsen (oversigten med det samme). Den spørger hvert 2. minut, om den skal
// tage den nu (backend/screens/pcOpdatering.js).
async function opdaterSkaerm(klientId, navn) {
    if (!await BadmintonUtils.confirmDialog('Installér nyeste version',
        `Installér nyeste version på ${navn} nu?\n\n` +
        'PC\'en henter den inden for et par minutter og genstarter, så snart den er klar — ' +
        'skærmen er sort i 1–2 minutter. Kører den allerede den nyeste version, sker der intet.',
        { okText: 'Installér nu' })) return;
    try {
        await api.requestScreenUpdate(klientId);
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke bede PC\'en om at opdatere', e.message);
    }
    refreshSkaermStatus();
}

async function fortrydSkaermOpdatering(klientId) {
    try {
        await api.cancelScreenUpdate(klientId);
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke fortryde opdateringen', e.message);
    }
    refreshSkaermStatus();
}

// "Hent fejllog": TV-PC'en samler sin log (det samme som "Hent fejllog" fra
// USB-nøglen) og sender den til serveren. Den spørger hvert 2. minut
// (backend/screens/pcFejllog.js, kiosk: /usr/lib/badminton-tv/fejllog).
async function bestilSkaermFejllog(klientId) {
    try {
        await api.request(`/screens/${encodeURIComponent(klientId)}/fejllog`, { method: 'POST' });
    } catch (e) {
        BadmintonUtils.showMessage('Kunne ikke bede PC\'en om fejlloggen', e.message);
    }
    refreshSkaermStatus();
}

// Zip'en hentes med admins login (Authorization), så den kan ikke være et
// almindeligt link — den hentes som blob og gemmes med serverens filnavn
async function downloadSkaermFejllog(klientId) {
    try {
        const svar = await fetch(`/api/screens/${encodeURIComponent(klientId)}/fejllog`, {
            headers: api.token ? { Authorization: `Bearer ${api.token}` } : {},
            cache: 'no-store'
        });
        if (!svar.ok) {
            const fejl = await svar.json().catch(() => ({}));
            throw new Error(fejl.error || `HTTP ${svar.status}`);
        }
        const navn = /filename="([^"]+)"/.exec(svar.headers.get('Content-Disposition') || '')?.[1] || 'fejllog.zip';
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await svar.blob());
        a.download = navn;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
        BadmintonUtils.showMessage('Fejlloggen kunne ikke hentes', e.message);
    }
}

// Mens en PC er ved at opdatere eller samle sin fejllog, følges den uden at siden skal genindlæses
const SKAERM_OPDATERING_IGANG = new Set(['bestilt', 'i-gang', 'venter', 'genstarter']);
const SKAERM_FEJLLOG_IGANG = new Set(['bestilt', 'samler']);
let _skaermOpdateringTimer = null;

// Nyeste udgivne Badminton TV-version (samme opslag som Indstillinger → TV-skærme;
// pre-releases tæller ikke, ligesom for PC'ernes automatiske opdatering). En PC,
// der kører den, får ingen "Installér nyeste nu"-knap. Slås op én gang pr.
// sideindlæsning — GitHub tillader 60 opslag i timen pr. IP uden login. Kan det
// ikke, er den null, og knappen vises som før.
const TV_REPO = 'CesarDKK/badminton-score-counter';
let _nyesteTvVersion = null;
function hentNyesteTvVersion() {
    _nyesteTvVersion = _nyesteTvVersion || fetch(`https://api.github.com/repos/${TV_REPO}/releases?per_page=20`, {
        headers: { Accept: 'application/vnd.github+json' }
    })
        .then(r => r.ok ? r.json() : [])
        .then(liste => {
            const u = liste.find(x => !x.draft && !x.prerelease && /^tv-usb-v/.test(x.tag_name));
            return u ? u.tag_name.replace(/^tv-usb-v/, '') : null;
        })
        .catch(() => null);
    return _nyesteTvVersion;
}

// Er version a nyere end b? Som PC'ens sort -V: tal for tal
function tvVersionNyere(a, b) {
    const da = a.split(/[.-]/), db = b.split(/[.-]/);
    for (let i = 0; i < Math.max(da.length, db.length); i++) {
        const x = da[i] ?? '', y = db[i] ?? '';
        if (x === y) continue;
        return /^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) > Number(y) : x > y;
    }
    return false;
}

// ── kiosk.conf til TV-PC'er / Raspberry Pi (kiosk-USB'en, se Indstillinger → TV-skærme) ──
// Filen bygges i browseren: WiFi-koden sendes aldrig til serveren.

// Samme regler som kiosk-PC'ens conf.sh (_bt_valider): æøå skrives om, kun a-z,
// 0-9 og bindestreg — så viser formularen det navn, skærmen faktisk får.
function visKioskNavn(tekst) { document.getElementById('kc-navnvis').textContent = kioskNavn(tekst); }
function kioskNavn(tekst) {
    const n = String(tekst || '').toLowerCase()
        .replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
        .replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
        .slice(0, 63).replace(/-$/, '');
    return n || 'badminton-tv';
}

// WiFi-koden må ikke blive stående, når man åbner et andet link eller lukker skuffen
function toemKioskFelter() {
    for (const id of ['kc-wifi', 'kc-kode', 'kc-wifi2', 'kc-kode2']) dtEl(id).value = '';
    dtEl('kc-sluk').value = '23:59';
}

function hentKioskConf() {
    const t = sidsteAdgangslinks.find(x => x.id === _dtAaben);
    if (!t) return;
    const v = (id) => dtEl(`kc-${id}`).value;
    const navn = kioskNavn(v('navn'));
    const wifi = v('wifi').trim();
    const kode = v('kode');
    const wifi2 = v('wifi2').trim();
    const kode2 = v('kode2');
    const sluk = v('sluk').trim() || '23:59';
    // Altid i anførselstegn: conf.sh fjerner ét ydre par, så mellemrum i
    // starten/slutningen og anførselstegn inde i koden overlever
    const citer = (s) => s ? `"${s}"` : '';

    // Samme opbygning som kiosk/usb/kiosk.conf — ret begge steder
    const linjer = [
        '# ============================================================',
        '#  BADMINTON TV — INDSTILLINGER',
        `#  Lavet på admin-siden ${new Date().toLocaleString('da-DK')} til skærmen "${navn}"`,
        '# ============================================================',
        '#',
        '#  Læg filen på USB-nøglen (PC) eller SD-kortet (Raspberry Pi) i',
        '#  stedet for den kiosk.conf, der ligger der. Én fil pr. skærm.',
        '#  Linjer der starter med # er kommentarer og bliver ignoreret.',
        '#',
        '# ------------------------------------------------------------',
        '',
        '# Siden TV\'et skal vise (adgangslink fra admin-siden).',
        `TV_URL=${dtLinkAdresse(t)}`,
        '',
        '# WiFi. Begge tomme, hvis PC\'en bruger netværkskabel.',
        `WIFI_NAVN=${citer(wifi)}`,
        `WIFI_KODE=${citer(kode)}`,
        // Kun når det er udfyldt: et ældre TV-billede advarer om ukendte linjer
        ...(wifi2 ? [
            '',
            '# Det andet WiFi. Skærmen går selv over på det, når det første ikke virker.',
            `WIFI_NAVN_2=${citer(wifi2)}`,
            `WIFI_KODE_2=${citer(kode2)}`
        ] : []),
        '',
        '# Skærmens navn — vises under Tablets og TV og i fejlloggen.',
        `NAVN=${navn}`,
        '',
        '# Klokkeslæt hvor PC\'en slukker af sig selv. "aldrig" slår det fra.',
        `SLUK_KL=${sluk}`,
        '',
        '# ------------------------------------------------------------',
        '#  Avanceret — behøver normalt ikke at blive ændret',
        '# ------------------------------------------------------------',
        '',
        '# Tænd/sluk TV\'et via HDMI-CEC: auto eller fra.',
        'CEC=auto',
        '',
        '# Størrelse på skærmen: auto eller et tal, fx 1.5',
        'SKALERING=auto',
        '',
        '# Kun PC: Har PC\'en mere end én disk, så skriv hvilken, fx DISK=/dev/nvme0n1',
        'DISK=',
        ''
    ];
    // CRLF, så filen ser rigtig ud i Windows' Notesblok (conf.sh tåler begge)
    const blob = new Blob([linjer.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kiosk.conf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function skaermVarighed(sek) {
    if (sek < 90) return `${sek} s`;
    if (sek < 5400) return `${Math.round(sek / 60)} min`;
    return `${Math.round(sek / 3600)} t`;
}

// "Installér nyeste nu" for en TV-PC: knappen (kun når PC'en har spurgt de
// seneste minutter, dvs. kører og har en version, der kan det, og ikke allerede
// kører den nyeste) og hvordan det går
function skaermOpdateringHtml(s, kl, paaNyeste) {
    const o = s.opdatering;
    if (!o) return { linje: '', knap: '' };
    const tid = o.tid ? ` (kl. ${kl(o.tid)})` : '';
    const tekst = o.tekst ? ` — ${escapeHtml(o.tekst.replace(/^FEJL:\s*/, ''))}` : '';
    const maal = escapeHtml(o.maal || '');
    const [farve, beskrivelse] = {
        bestilt: ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Bedt om nyeste version${tid} — PC'en spørger hvert 2. minut`],
        'i-gang': ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Henter nyeste version${tid} — det kan tage 5–15 minutter`],
        venter: ['var(--color-warning, #ffb02e)', `Venter med at opdatere${tid}${tekst} — prøver igen om 2 minutter`],
        genstarter: ['var(--text-muted, rgba(255, 255, 255, 0.62))', `Genstarter med version ${maal}${tid}`],
        opdateret: ['var(--color-win)', `Opdateret til version ${maal}${tid}`],
        nyeste: ['var(--color-win)', `Kører allerede den nyeste version${tid}`],
        fra: ['var(--color-warning, #ffb02e)', `Automatisk opdatering er slået fra i PC'ens kiosk.conf (OPDATERING=fra)${tid}`],
        'kan-ikke': ['var(--color-warning, #ffb02e)', `Kan ikke opdatere${tid}${tekst}`],
        fejl: ['var(--color-danger-text)', `Opdateringen mislykkedes${tid}${tekst}`],
        mislykket: ['var(--color-danger-text)', `Version ${maal} startede ikke rigtigt — PC'en er gået tilbage til ${escapeHtml(s.kioskVersion || 'den forrige')}${tid}`]
    }[o.status] || [];
    const linje = beskrivelse
        ? `<div class="dt-linje" style="color:${farve}">${beskrivelse}</div>` : '';
    let knap = '';
    if (o.status === 'bestilt') {
        knap = `<button type="button" class="btn-secondary btn-sm" data-klik="fortrydSkaermOpdatering('${escapeHtml(s.klientId)}')"
            title="PC'en er ikke gået i gang endnu">Fortryd</button>`;
    } else if (o.kan && !paaNyeste && !SKAERM_OPDATERING_IGANG.has(o.status)) {
        knap = `<button type="button" class="btn-secondary btn-sm"
            data-klik="opdaterSkaerm(this.dataset.klient, this.dataset.navn)" data-klient="${escapeHtml(s.klientId)}" data-navn="${escapeHtml(s.navn)}"
            title="Hent nyeste version af Badminton TV nu i stedet for et døgn efter udgivelsen. PC'en genstarter, når den er klar.">Installér nyeste nu</button>`;
    }
    return { linje, knap };
}

// "Hent fejllog" for en TV-PC: knappen (kun når PC'en har spurgt de seneste
// minutter — den kører og har en version, der kan det), hvordan det går, og
// den seneste log (højst 7 dage), der kan hentes
function skaermFejllogHtml(s, kl) {
    const f = s.fejllog;
    if (!f) return { linje: '', knap: '' };
    const tid = f.tid ? ` (kl. ${kl(f.tid)})` : '';
    const tekst = f.tekst ? ` — ${escapeHtml(f.tekst)}` : '';
    const linjer = [];
    if (f.status === 'bestilt') {
        linjer.push(`<div class="dt-linje tekst-daempet">Bedt om fejlloggen${tid} — PC'en spørger hvert 2. minut</div>`);
    } else if (f.status === 'samler') {
        linjer.push(`<div class="dt-linje tekst-daempet">Samler og sender fejlloggen${tid} — det tager et par minutter</div>`);
    } else if (f.status === 'fejl') {
        linjer.push(`<div class="dt-linje" style="color:var(--color-danger-text)">Fejlloggen kom ikke${tid}${tekst}</div>`);
    }
    if (f.fil) {
        const dato = new Date(f.fil.tid).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const kb = Math.max(1, Math.round(f.fil.stoerrelse / 1024));
        const opstarter = f.fil.opstarter ? `, ${f.fil.opstarter} opstarter` : '';
        linjer.push(`<div class="dt-linje tekst-daempet">Fejllog fra ${escapeHtml(dato)} (${kb} KB${opstarter}) —
            <a href="#" data-klik="downloadSkaermFejllog(this.dataset.klient);return false;" data-klient="${escapeHtml(s.klientId)}"
                style="color:inherit;">Download</a></div>`);
    }
    const knap = f.kan && !SKAERM_FEJLLOG_IGANG.has(f.status)
        ? `<button type="button" class="btn-secondary btn-sm"
            data-klik="bestilSkaermFejllog(this.dataset.klient)" data-klient="${escapeHtml(s.klientId)}"
            title="PC'en samler sin log (som &quot;Hent fejllog&quot; fra USB-nøglen) og sender den hertil inden for et par minutter. Skærmen mærker det ikke.">Hent fejllog</button>`
        : '';
    return { linje: linjer.join(''), knap };
}

// Den automatiske opdatering gik galt (nr. 99): PC'en melder det i sin rapport
// (opd-fejl: hentningen fejlede, opd-tilbage: en ny version startede ikke
// rigtigt, så den forrige kører igen). Den seneste fra de sidste 7 dage vises
// med rødt ved PC'en — indtil den kører den nyeste version.
const OPD_HAENDELSER = ['opd-fejl', 'opd-tilbage'];
function skaermOpdateringFejlHtml(noegle, paaNyeste) {
    if (paaNyeste) return '';
    const uge = Date.now() - 7 * 24 * 3600 * 1000;
    const h = _skaermLog
        .filter(x => skaermNoegle(x) === noegle && OPD_HAENDELSER.includes(x.type) && new Date(x.fra).getTime() >= uge)
        .sort((a, b) => new Date(b.fra) - new Date(a.fra))[0];
    if (!h) return '';
    const tid = new Date(h.fra).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<div class="dt-linje" style="color:var(--color-danger-text)">
        ${Ikon('advarsel')} ${escapeHtml(skaermHaendelseTekst(h))} (${escapeHtml(tid)})
        <a href="#" data-klik="visSkaermLog(this.dataset.skaerm);return false;" data-skaerm="${escapeHtml(noegle)}"
            style="color:inherit;">Vis log</a></div>`;
}

// "Spejlvendt" pr. skærm (U9-halvbaner, docs/u9-halvbaner.md): TV'et i den
// modsatte ende af en delt bane viser B til venstre og A til højre. To TV'er kan
// derfor bruge det samme adgangslink — kun den ene slås til her. Skærmen skifter
// selv inden for 20 sekunder (svaret på dens livstegn).
function skaermSpejlHtml(s) {
    if (!s.tokenId || s.side === 'oversigt') return '';
    return `<label class="dt-enhed__valg am-kontakt" title="Slås til på det ene af to TV'er, der hænger i hver sin ende af banen. Betyder kun noget, når banen er delt til U9. TV'et skifter selv inden for 20 sekunder.">
        <span>Spejlvendt<small>Til TV'et i den modsatte ende, når banen er delt til U9: halvbane A og B bytter side.</small></span>
        <input type="checkbox" ${s.spejlvendt ? 'checked' : ''} data-skift="saetSkaermSpejl(this.dataset.klient, this)" data-klient="${escapeHtml(s.klientId)}"></label>`;
}

async function saetSkaermSpejl(klientId, boks) {
    boks.disabled = true;
    try {
        await api.request(`/screens/${encodeURIComponent(klientId)}/spejl`, {
            method: 'PUT', body: JSON.stringify({ spejlvendt: boks.checked })
        });
    } catch (e) {
        boks.checked = !boks.checked;
        BadmintonUtils.showMessage('Spejlvendt kunne ikke gemmes', e.message);
    }
    boks.disabled = false;
    refreshSkaermStatus();
}

// Skærmene på linket i skuffen: hvordan det går med hver, og hvad man kan gøre
function renderSkaerme(skaerme) {
    const kl = (ms) => new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    // Fast rækkefølge efter navn (tv2 før tv10) — serverens rækkefølge følger
    // livstegnene, så skærmene byttede plads hen ad vejen. Uden navn: klient-id.
    return [...skaerme].sort((a, b) =>
        (a.navn || a.klientId || '').localeCompare(b.navn || b.klientId || '', 'da', { numeric: true })
    ).map(s => {
        const [prik, status] = s.sekunderSiden < 60 ? ['win', 'Kører']
            : s.sekunderSiden < 300 ? ['adv', `Intet livstegn i ${skaermVarighed(s.sekunderSiden)}`]
                : ['graa', `Slukket — sidst set for ${skaermVarighed(s.sekunderSiden)} siden`];
        const haendelser = (s.haendelser || []).slice(0, 3).map(h => {
            const hvad = { frys: 'Stod stille', net: 'Uden forbindelse', genstart: 'Startet forfra efter', vaek: 'Væk i' }[h.type] || h.type;
            return `${hvad} ${skaermVarighed(h.sek)} kl. ${kl(h.fra)}`;
        }).join(' · ');
        // Antal i hændelsesloggen det seneste døgn — klik viser skærmens log
        const doegn = Date.now() - 24 * 3600 * 1000;
        const noegle = s.navn || s.klientId;
        const iLog = _skaermLog.filter(h => skaermNoegle(h) === noegle && new Date(h.fra).getTime() >= doegn).length;
        // Kører den nyeste udgivne version (eller en nyere testudgave)?
        const paaNyeste = skaermPaaNyeste(s);
        const version = !s.kioskVersion ? ''
            : `${escapeHtml(s.kioskVersion)}` + (!_nyesteVersion ? ''
                : paaNyeste ? ' (nyeste)' : ` <span class="tekst-advarsel">(${escapeHtml(_nyesteVersion)} er udgivet)</span>`);
        const opd = skaermOpdateringHtml(s, kl, paaNyeste);
        const fejllog = skaermFejllogHtml(s, kl);
        const knapper = opd.knap + fejllog.knap + (s.sekunderSiden >= 60 ? `<button type="button" class="btn-secondary btn-sm" data-klik="fjernSkaerm('${escapeHtml(s.klientId)}')"
                title="Fjern skærmen fra listen. Tænder den igen, kommer den tilbage af sig selv.">Fjern</button>` : '');
        // Banen kun, når skærmen viser en anden end linkets (et ulåst link)
        const link = sidsteAdgangslinks.find(t => t.id === s.tokenId);
        const viser = s.side === 'oversigt' ? 'oversigt' : `tv/${s.bane || '?'}`;
        const navn = s.navn ? escapeHtml(s.navn) : 'Skærm uden navn';
        const data = [
            !link || link.destination !== viser ? ['Viser', s.side === 'oversigt' ? 'Oversigt' : `Bane ${s.bane || '?'}`] : null,
            version ? ['Version', version] : null,
            ['IP', escapeHtml(s.ip || '?')],
            s.navn ? null : ['Id', escapeHtml(s.klientId)]
        ].filter(Boolean);
        return `<section class="dt-enhed" aria-label="${navn}">
            <div class="dt-enhed__top"><strong>${navn}</strong><span>${prikHtml(prik)}${status}</span></div>
            <dl class="dt-data">${data.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
            ${s.dataAlderSek != null && s.dataAlderSek > 30 ? `<div class="dt-linje tekst-advarsel">Viser tal, der er ${skaermVarighed(s.dataAlderSek)} gamle</div>` : ''}
            ${haendelser ? `<div class="dt-linje tekst-advarsel">${haendelser}</div>` : ''}
            ${iLog ? `<div class="dt-linje"><a href="#" data-klik="visSkaermLog(this.dataset.skaerm);return false;" data-skaerm="${escapeHtml(noegle)}">${iLog} ${iLog === 1 ? 'hændelse' : 'hændelser'} det seneste døgn</a></div>` : ''}
            ${opd.linje}
            ${skaermOpdateringFejlHtml(noegle, paaNyeste)}
            ${fejllog.linje}
            ${skaermSpejlHtml(s)}
            ${knapper ? `<div class="am-knaprad">${knapper}</div>` : ''}
        </section>`;
    }).join('');
}
