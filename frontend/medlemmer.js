// Medlemmer (medlemmer.html): klubbens kartotek — klubstyring, slået til pr. klub
// i super-admin. Alle i én tabel; et medlem åbnes i skuffen til højre, hvor også
// familien (søskende og forældre) rettes. "Hent fra fil" læser en liste fra
// klubbens gamle system (js/medlem-fil.js) og viser, hvad den giver, før noget gemmes.
// Serveren: backend/routes/medlemmer.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);

const TYPER = { ungdom: 'Ungdom', senior: 'Senior', motionist: 'Motionist', passiv: 'Passiv' };
const FILTRE = [
    ['alle', 'Alle', (m) => !m.udmeldt],
    ['ungdom', 'Ungdom', (m) => !m.udmeldt && m.type === 'ungdom'],
    ['senior', 'Senior', (m) => !m.udmeldt && m.type === 'senior'],
    ['motionist', 'Motionist', (m) => !m.udmeldt && m.type === 'motionist'],
    ['passiv', 'Passiv', (m) => !m.udmeldt && m.type === 'passiv'],
    ['udmeldt', 'Udmeldte', (m) => !!m.udmeldt]
];
const MAKS_FORAELDRE = 2;   // felter i skuffen (serveren tager op til fire fra en fil)

let medlemmer = [];
let familier = [];
let medHold = false;   // klubben har Træningshold: listen viser holdene
let filter = 'alle';
let aaben = null;      // id på medlemmet i skuffen, 'ny' eller null
let gemmer = false;
let importData = null; // { kolonner, raekker } fra filen, mens overblikket vises

const navn = (m) => `${m.fornavn} ${m.efternavn}`.trim();
const dato = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

document.addEventListener('DOMContentLoaded', async () => {
    // Menuen ved, om klubben har Medlemmer, og om brugeren må se siden — ellers sendes man videre
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('medlemmer')) return;
    el('medlemNy').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('medlemNy').addEventListener('click', () => aabn('ny'));
    el('medlemSoeg').addEventListener('input', tegn);
    el('medlemChips').addEventListener('click', (e) => {
        const k = e.target.closest('[data-filter]');
        if (!k) return;
        filter = k.dataset.filter;
        tegn();
    });
    el('medlemListe').addEventListener('click', (e) => {
        const r = e.target.closest('[data-medlem]');
        if (r) aabn(Number(r.dataset.medlem));
    });
    el('medlemForm').addEventListener('submit', (e) => { e.preventDefault(); gem(); });
    el('medlemFamilie').addEventListener('change', () => visFamilie(null));
    el('medlemUdmeld').addEventListener('click', udmeld);
    el('medlemSlet').addEventListener('click', slet);
    el('medlemEksport').addEventListener('click', eksporter);

    el('medlemImport').addEventListener('click', aabnImport);
    el('importVaelg').addEventListener('click', () => el('importFil').click());
    el('importFil').addEventListener('change', async (e) => {
        const fil = e.target.files[0];
        e.target.value = '';
        if (!fil) return;
        if (/\.xlsx?$/i.test(fil.name)) {
            return showMessage('Gem filen som CSV', 'Excel-filer kan ikke læses direkte. Vælg "Gem som" i Excel og typen CSV — eller kopiér rækkerne, og sæt dem ind i feltet.');
        }
        visOverblik(MedlemFil.laesTabel(MedlemFil.laesBytes(await fil.arrayBuffer())));
    });
    el('importLaes').addEventListener('click', () => visOverblik(MedlemFil.laesTabel(el('importTekst').value)));
    el('importOverblik').addEventListener('click', (e) => { if (e.target.closest('#importGem')) gemImport(); });

    hent();
});

async function hent() {
    try {
        const svar = await api.getMedlemmer();
        medlemmer = svar.medlemmer || [];
        familier = svar.familier || [];
        medHold = !!svar.medHold;
        tegn();
    } catch (e) {
        el('medlemListe').innerHTML = `<p class="tekst-fare">Medlemmerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

const familieAf = (m) => (m.familie_id ? familier.find(f => f.id === m.familie_id) : null);

function tegn() {
    const aktive = medlemmer.filter(m => !m.udmeldt);
    const iBrug = new Set(aktive.map(m => m.familie_id).filter(Boolean)).size;
    el('medlemAntal').textContent = medlemmer.length
        ? `${aktive.length} ${aktive.length === 1 ? 'aktiv' : 'aktive'}${iBrug ? ` · ${iBrug} ${iBrug === 1 ? 'familie' : 'familier'}` : ''}` : '';
    el('medlemEksport').hidden = !medlemmer.length;

    // Filteret har ikke flere (fx den sidste udmeldte er meldt ind igen): vis alle
    if (!medlemmer.some(FILTRE.find(f => f[0] === filter)[2])) filter = 'alle';
    el('medlemChips').innerHTML = FILTRE
        .map(([id, tekst, hvem]) => [id, tekst, medlemmer.filter(hvem).length])
        .filter(([id, , antal]) => id === 'alle' || antal)
        .map(([id, tekst, antal]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${tekst} <span>${antal}</span></button>`)
        .join('');

    const liste = el('medlemListe');
    if (!medlemmer.length) {
        liste.innerHTML = `<p>Der er ingen medlemmer endnu.</p>
            <p class="am-lille">Tryk på <strong>Hent fra fil</strong> for at hente listen fra jeres nuværende system, eller opret dem et ad gangen med <strong>Nyt medlem</strong>.</p>`;
        return;
    }
    const soeg = el('medlemSoeg').value.trim().toLowerCase();
    // Et telefonnummer findes, uanset hvordan mellemrummene står
    const cifre = /^[\d\s+()-]{3,}$/.test(soeg) ? soeg.replace(/\D/g, '') : '';
    const hvem = FILTRE.find(f => f[0] === filter)[2];
    const viste = medlemmer.filter(hvem).filter(m => {
        if (!soeg) return true;
        const f = familieAf(m);
        return [navn(m), m.mail, m.telefon, f && f.navn, ...(f ? f.kontakter.flatMap(k => [k.navn, k.mail, k.telefon]) : [])]
            .some(t => t && (t.toLowerCase().includes(soeg) || (cifre && t.replace(/\D/g, '').includes(cifre))));
    });
    if (!viste.length) {
        liste.innerHTML = '<p class="am-lille">Ingen medlemmer passer på søgningen.</p>';
        return;
    }
    const raekker = viste.map(m => {
        const f = familieAf(m);
        const gruppe = m.type === 'ungdom' || /^U/.test(m.aldersgruppe) ? (m.aldersgruppe || 'Ungdom') : TYPER[m.type];
        const under = f ? `${f.navn}${f.kontakter.length ? ' · ' + f.kontakter.map(k => k.navn).join(' og ') : ''}` : m.mail;
        const kontakt = f && f.kontakter.length && !m.telefon && !m.mail ? f.kontakter[0] : m;
        return `
            <tr data-medlem="${m.id}">
                <td><button type="button" class="am-tabel__navn">${escapeHtml(navn(m))}</button>
                    <span class="maerke maerke--kategori">${escapeHtml(gruppe)}</span>
                    ${m.udmeldt ? `<span class="maerke maerke--neutral">Udmeldt ${dato(m.udmeldt)}</span>` : ''}
                    ${under ? `<div class="am-lille">${escapeHtml(under)}</div>` : ''}</td>
                ${medHold ? `<td data-navn="Hold">${(m.hold || []).map(h => escapeHtml(h.navn) + (h.venteliste ? ' <span class="am-lille">· venteliste</span>' : '')).join('<br>')}</td>` : ''}
                <td data-navn="Telefon">${escapeHtml(kontakt.telefon || '')}</td>
                <td data-navn="Mail">${escapeHtml(kontakt.mail || '')}</td>
                <td data-navn="Født">${dato(m.foedselsdato)}</td>
            </tr>`;
    }).join('');
    liste.innerHTML = `
        <table class="am-tabel am-tabel--kort am-tabel--klik">
            <thead><tr><th>Navn</th>${medHold ? '<th>Hold</th>' : ''}<th>Telefon</th><th>Mail</th><th>Født</th></tr></thead>
            <tbody>${raekker}</tbody>
        </table>`;
}

// ── Skuffen: et medlem — eller et nyt ──

function aabn(id) {
    const m = id === 'ny' ? null : medlemmer.find(x => x.id === id);
    if (!m && id !== 'ny') return;
    aaben = id;
    const form = el('medlemForm');
    form.reset();
    el('medlemTitel').textContent = m ? navn(m) : 'Nyt medlem';
    el('medlemUnder').textContent = !m ? 'Kun fornavn skal udfyldes. Resten kan komme til senere.'
        : [m.aldersgruppe && `Aldersgruppe i denne sæson: ${m.aldersgruppe}`, m.udmeldt && `Udmeldt ${dato(m.udmeldt)}`].filter(Boolean).join(' · ');
    for (const f of ['fornavn', 'efternavn', 'foedselsdato', 'koen', 'type', 'mail', 'telefon', 'adresse', 'postnr', 'bynavn', 'indmeldt', 'note', 'bp_spiller_id']) {
        form.elements[f].value = m ? (m[f] || '') : '';
    }
    // Nyt medlem: typen følger alderen (ungdom til og med U19), hvis man ikke vælger selv
    el('medlemTypeAuto').hidden = !!m;
    el('medlemFamilie').innerHTML = '<option value="">Ingen familie</option>'
        + familier.map(f => `<option value="${f.id}">${escapeHtml(f.navn)}</option>`).join('')
        + '<option value="ny">Ny familie …</option>';
    el('medlemFamilie').value = m && m.familie_id ? String(m.familie_id) : '';
    visFamilie(m);
    el('medlemHandlinger').hidden = !m;
    if (m) el('medlemUdmeld').textContent = m.udmeldt ? 'Meld ind igen' : 'Meld ud';
    AdminUI.aabnSkuffe(el('medlemSkuffe'), { vedLuk: () => { aaben = null; } });
    if (!m) form.elements.fornavn.focus();
}

// Felterne til den valgte familie: navn og forældre. m = medlemmet i skuffen (eller null ved skift)
function visFamilie() {
    const valg = el('medlemFamilie').value;
    const form = el('medlemForm');
    el('medlemFamilieFelter').hidden = !valg;
    if (!valg) return;
    const f = valg === 'ny' ? null : familier.find(x => String(x.id) === valg);
    form.elements.familieNavn.value = f ? f.navn
        : (form.elements.efternavn.value.trim() ? `Familien ${form.elements.efternavn.value.trim()}` : '');
    const k = f ? f.kontakter : [];
    el('medlemForaeldre').innerHTML = Array.from({ length: Math.max(MAKS_FORAELDRE, k.length) }, (_, i) => `
        <div class="am-felter medlem-foraelder">
            <label class="am-felt">Forælder ${i + 1}<input type="text" data-k="navn" maxlength="120" value="${escapeHtml((k[i] || {}).navn || '')}"></label>
            <label class="am-felt">Mail<input type="email" data-k="mail" maxlength="150" value="${escapeHtml((k[i] || {}).mail || '')}"></label>
            <label class="am-felt">Telefon<input type="tel" data-k="telefon" maxlength="25" value="${escapeHtml((k[i] || {}).telefon || '')}"></label>
        </div>`).join('');
    const andre = f ? medlemmer.filter(x => x.familie_id === f.id && x.id !== aaben).map(navn) : [];
    el('medlemSoeskende').textContent = andre.length ? `Også i familien: ${andre.join(', ')}. Ændringer her gælder hele familien.` : '';
}

function laesForm() {
    const form = el('medlemForm');
    const ud = {};
    for (const f of ['fornavn', 'efternavn', 'foedselsdato', 'koen', 'type', 'mail', 'telefon', 'adresse', 'postnr', 'bynavn', 'indmeldt', 'note', 'bp_spiller_id']) {
        ud[f] = form.elements[f].value.trim();
    }
    const valg = el('medlemFamilie').value;
    ud.familie = !valg ? null : {
        id: valg === 'ny' ? null : Number(valg),
        navn: form.elements.familieNavn.value.trim(),
        kontakter: [...document.querySelectorAll('.medlem-foraelder')].map(r => ({
            navn: r.querySelector('[data-k="navn"]').value, mail: r.querySelector('[data-k="mail"]').value,
            telefon: r.querySelector('[data-k="telefon"]').value
        }))
    };
    return ud;
}

async function gem() {
    if (gemmer) return;
    gemmer = true;
    try {
        await api.gemMedlem(aaben === 'ny' ? null : aaben, laesForm());
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering('Gemt');
        await hent();
    } catch (e) {
        fejl('Medlemmet blev ikke gemt', e);
    } finally {
        gemmer = false;
    }
}

async function udmeld() {
    const m = medlemmer.find(x => x.id === aaben);
    if (!m || gemmer) return;
    if (!m.udmeldt && !await confirmDialog(`Meld ${navn(m)} ud?`,
        `Medlemmet bliver stående på listen under Udmeldte og kan meldes ind igen.${(m.hold || []).length ? ' Medlemmet tages af sine træningshold.' : ''}`, { okText: 'Meld ud' })) return;
    gemmer = true;
    try {
        await api.udmeldMedlem(m.id, !m.udmeldt);
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering(m.udmeldt ? 'Meldt ind igen' : 'Meldt ud');
        await hent();
    } catch (e) {
        fejl('Det lykkedes ikke', e);
    } finally {
        gemmer = false;
    }
}

async function slet() {
    const m = medlemmer.find(x => x.id === aaben);
    if (!m || gemmer) return;
    if (!await confirmDialog(`Slet ${navn(m)} helt?`,
        'Alle oplysninger om medlemmet fjernes og kan ikke hentes tilbage. Er medlemmet bare stoppet, så brug "Meld ud".',
        { okText: 'Slet helt', danger: true })) return;
    gemmer = true;
    try {
        await api.sletMedlem(m.id);
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering('Slettet');
        await hent();
    } catch (e) {
        fejl('Medlemmet blev ikke slettet', e);
    } finally {
        gemmer = false;
    }
}

// ── Gem som fil: hele listen, som den kan åbnes i Excel — og hentes ind igen ──

function eksporter() {
    const hoved = ['Fornavn', 'Efternavn', 'Fødselsdato', 'Køn', 'Type', 'Mail', 'Telefon', 'Adresse', 'Postnr', 'By', 'Indmeldt', 'Udmeldt', 'Spiller-id',
        'Familie', 'Forælder 1', 'Forælder 1 mail', 'Forælder 1 telefon', 'Forælder 2', 'Forælder 2 mail', 'Forælder 2 telefon', 'Note'];
    const raekker = medlemmer.map(m => {
        const f = familieAf(m);
        const k = (i, felt) => (f && f.kontakter[i] ? f.kontakter[i][felt] : '');
        return [m.fornavn, m.efternavn, dato(m.foedselsdato).replace(/\./g, '-'), { k: 'Kvinde', m: 'Mand' }[m.koen] || '', TYPER[m.type], m.mail, m.telefon,
            m.adresse, m.postnr, m.bynavn, dato(m.indmeldt).replace(/\./g, '-'), dato(m.udmeldt).replace(/\./g, '-'), m.bp_spiller_id || '', f ? f.navn : '',
            k(0, 'navn'), k(0, 'mail'), k(0, 'telefon'), k(1, 'navn'), k(1, 'mail'), k(1, 'telefon'), m.note];
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel([hoved, ...raekker])], { type: 'text/csv;charset=utf-8' }));
    a.download = `medlemmer-${new Date().toLocaleDateString('sv-SE')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Hent fra fil ──

function aabnImport() {
    importData = null;
    el('importTekst').value = '';
    el('importOverblik').innerHTML = '';
    AdminUI.aabnSkuffe(el('importSkuffe'));
}

async function visOverblik(data) {
    const ud = el('importOverblik');
    importData = null;
    if (!data.raekker.some(r => r.length)) {
        ud.innerHTML = '<p class="tekst-fare">Der er ingen rækker under overskrifterne.</p>';
        return;
    }
    ud.innerHTML = '<p class="am-lille">Læser …</p>';
    try {
        const o = await api.importerMedlemmer(data.kolonner, data.raekker, false);
        importData = data;
        const linje = (tekst) => `<li>${tekst}</li>`;
        ud.innerHTML = `
            <h3 class="skuffe__afsnit">Det giver filen</h3>
            <ul class="medlem-overblik">
                ${linje(`<strong>${o.nye}</strong> ${o.nye === 1 ? 'nyt medlem' : 'nye medlemmer'}${o.familier ? ` i ${o.familier} ${o.familier === 1 ? 'familie' : 'familier'}` : ''}`)}
                ${o.dubletter ? linje(`${o.dubletter} findes allerede (samme navn og fødselsdato) og springes over`) : ''}
                ${o.fejlIalt ? linje(`<span class="tekst-fare">${o.fejlIalt} ${o.fejlIalt === 1 ? 'række' : 'rækker'} kan ikke læses og springes over</span>`) : ''}
            </ul>
            <p class="am-lille">Genkendte kolonner: ${escapeHtml(o.kolonner.join(', '))}.
                ${o.ukendte.length ? `Bruges ikke: ${escapeHtml(o.ukendte.join(', '))}.` : ''}</p>
            ${o.eksempler.length ? `<p class="am-lille">De første: ${o.eksempler.map(x =>
                escapeHtml(`${x.navn}${x.aldersgruppe && x.aldersgruppe !== 'Senior' ? ` (${x.aldersgruppe})` : ''}`)).join(', ')}${o.nye > o.eksempler.length ? ' …' : ''}</p>` : ''}
            ${o.fejl.length ? `<p class="am-lille">${o.fejl.slice(0, 8).map(f => escapeHtml(`Linje ${f.linje}: ${f.tekst}`)).join('<br>')}${o.fejlIalt > 8 ? '<br>…' : ''}</p>` : ''}
            <div class="am-knaprad"><button type="button" class="btn-primary" id="importGem" ${o.nye ? '' : 'disabled'}>Opret ${o.nye} ${o.nye === 1 ? 'medlem' : 'medlemmer'}</button></div>`;
    } catch (e) {
        ud.innerHTML = `<p class="tekst-fare">${escapeHtml(e.message)}</p>`;
    }
}

async function gemImport() {
    if (!importData || gemmer) return;
    gemmer = true;
    el('importGem').disabled = true;
    try {
        const o = await api.importerMedlemmer(importData.kolonner, importData.raekker, true);
        AdminUI.lukSkuffe(el('importSkuffe'));
        AdminUI.kvittering(`${o.nye} ${o.nye === 1 ? 'medlem' : 'medlemmer'} oprettet`);
        await hent();
    } catch (e) {
        el('importGem').disabled = false;
        fejl('Medlemmerne blev ikke oprettet', e);
    } finally {
        gemmer = false;
    }
}
