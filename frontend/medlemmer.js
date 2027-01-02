// Medlemmer (medlemmer.html): klubbens kartotek — klubstyring, slået til pr. klub
// i super-admin. Alle i én tabel; et medlem åbnes i skuffen til højre, hvor også
// familien (søskende og forældre) rettes. "Hent fra fil" læser en liste fra
// klubbens gamle system (js/medlem-fil.js) og viser, hvad den giver, før noget gemmes.
// Serveren: backend/routes/medlemmer.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);

const TYPER = { ungdom: 'Ungdom', senior: 'Senior', motionist: 'Motionist', passiv: 'Passiv', udefra: 'Ikke medlem' };
const ROLLER = { traener: 'Træner', holdleder: 'Holdleder', holdadmin: 'Holdadministration', bestyrelse: 'Bestyrelse', frivillig: 'Frivillig', hjaelper: 'Hjælper' };
// I filen: med de ord, importen skiller dem ad på (backend/config/medlemmer.js)
const ROLLER_FIL = { ...ROLLER, loennet: 'Får løn' };
// Filtrene på typen står som knapper; resten ligger i rullelisten "Flere filtre"
const TYPE_FILTRE = ['alle', 'ungdom', 'senior', 'motionist', 'passiv'];
const FILTRE = [
    ['alle', 'Alle', (m) => !m.udmeldt],
    ['ungdom', 'Ungdom', (m) => !m.udmeldt && m.type === 'ungdom'],
    ['senior', 'Senior', (m) => !m.udmeldt && m.type === 'senior'],
    ['motionist', 'Motionist', (m) => !m.udmeldt && m.type === 'motionist'],
    ['passiv', 'Passiv', (m) => !m.udmeldt && m.type === 'passiv'],
    ['traener', 'Trænere', (m) => !m.udmeldt && m.roller.includes('traener')],
    ['holdleder', 'Holdledere', (m) => !m.udmeldt && m.roller.includes('holdleder')],
    ['bestyrelse', 'Bestyrelse', (m) => !m.udmeldt && m.roller.includes('bestyrelse')],
    ['frivillig', 'Frivillige', (m) => !m.udmeldt && ['frivillig', 'hjaelper', 'holdadmin'].some(r => m.roller.includes(r))],
    ['login', 'Har adgang', (m) => !!m.bruger && m.bruger.adgang],
    ['fritaget', 'Fritaget', (m) => !m.udmeldt && !!m.fritaget],
    // Klubber med Træningshold: spillere, der ikke har en plads på et hold (heller ikke i næste sæson)
    ['udenhold', 'Uden hold', (m) => medHold && !m.udmeldt && ['ungdom', 'senior', 'motionist'].includes(m.type) && !(m.hold || []).some(h => !h.venteliste)],
    ['udefra', 'Ikke medlem', (m) => !m.udmeldt && m.type === 'udefra'],
    ['nejbilleder', 'Nej til billeder', (m) => !m.udmeldt && !!m.nejTilBilleder],
    ['udendato', 'Uden indmeldelsesdato', (m) => !m.udmeldt && !m.indmeldt && m.type !== 'udefra'],
    ['udmeldt', 'Udmeldte', (m) => !!m.udmeldt]
];
const MAKS_FORAELDRE = 2;   // felter i skuffen (serveren tager op til fire fra en fil)

let medlemmer = [];
let familier = [];
let medHold = false;   // klubben har Træningshold: listen viser holdene
let medMinside = false;   // klubben har Min side: medlemmer og forældre logger selv ind
let medBilleder = false;   // klubben har Nej til billeder
let medBetaling = false;   // klubben har Betaling
let holdValg = '';         // holdet under "Nej til billeder"
let filter = 'alle';
let aaben = null;      // id på medlemmet i skuffen, 'ny' eller null
let gemmer = false;
let tal = null;        // medlemstallene, mens kortet er åbent: { aar, medtag, svar }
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
    el('medlemChips').addEventListener('change', (e) => {
        if (e.target.id !== 'medlemAndet') return;
        filter = e.target.value || 'alle';
        tegn();
    });
    el('medlemListe').addEventListener('click', (e) => {
        const r = e.target.closest('[data-medlem]');
        if (e.target.closest('[data-import]')) return aabnImport();
        if (r && !e.target.closest('a')) aabn(Number(r.dataset.medlem));   // et telefonnummer ringer op
    });
    el('medlemHoldValg').addEventListener('change', (e) => { holdValg = e.target.value; tegn(); });
    el('medlemBillederIndhold').addEventListener('click', (e) => {
        const k = e.target.closest('[data-billeder]');
        if (k) gemBilleder(k.dataset.billeder);
    });
    el('medlemFaner').addEventListener('click', (e) => { const k = e.target.closest('[data-fane]'); if (k) visFane(k.dataset.fane); });
    el('medlemForm').addEventListener('submit', (e) => { e.preventDefault(); gem(); });
    el('medlemFamilie').addEventListener('change', () => visFamilie(null));
    el('medlemUdmeld').addEventListener('click', udmeld);
    el('medlemMail').addEventListener('click', () => MedlemMail.aabn());
    el('medlemSkrivKnap').addEventListener('click', () => {
        const m = medlemmer.find(x => x.id === aaben);
        if (m) MedlemMail.aabn({ medlemmer: [{ id: m.id, navn: navn(m) }] });
    });
    el('medlemSlet').addEventListener('click', slet);
    el('medlemEksport').addEventListener('click', eksporter);
    el('medlemBp').addEventListener('click', findBp);
    el('medlemBpKort').addEventListener('click', async (e) => {
        if (e.target.closest('[data-bp-luk]')) { el('medlemBpKort').hidden = true; return; }
        const k = e.target.closest('[data-bp-vaelg]');
        if (!k) return;
        try {
            await api.saetBpSpiller(Number(k.dataset.medlem), k.dataset.bpVaelg);
            k.closest('.bp-tvivl').remove();
            AdminUI.kvittering('Koblet');
            hent();
        } catch (fejl) { showMessage('Kunne ikke kobles', fejl.message); }
    });
    el('medlemTal').addEventListener('click', () => { tal = { aar: null, medtag: false, svar: null }; hentTal(); });
    el('medlemTalKort').addEventListener('click', (e) => {
        if (e.target.closest('[data-tal-luk]')) { tal = null; el('medlemTalKort').hidden = true; return; }
        if (!tal) return;
        const aar = e.target.closest('[data-tal-aar]');
        const m = e.target.closest('[data-tal-medlem]');
        if (aar) { tal.aar = Number(aar.dataset.talAar); tal.medtag = false; hentTal(); }
        else if (e.target.closest('[data-tal-medtag]')) { tal.medtag = !tal.medtag; hentTal(); }
        else if (e.target.closest('[data-tal-fil]')) gemTal();
        else if (m) aabn(Number(m.dataset.talMedlem));
    });
    for (const id of ['medlemEns', 'medlemAdgangListe']) el(id).addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (k && k.dataset.goer === 'sammen') slaaSammen(Number(k.dataset.med));
        if (k && k.dataset.goer === 'fjern') fjernAdgang(Number(k.dataset.login));
    });
    el('medlemMinside').addEventListener('click', async (e) => {
        if (!e.target.closest('#medlemMinsideKopier')) return;
        try { await navigator.clipboard.writeText(minsideAdresse()); AdminUI.kvittering('Linket er kopieret'); } catch { /* vises som tekst */ }
    });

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
    // En anden kolonne som indmeldelsesdato: overblikket regnes ud igen
    el('importOverblik').addEventListener('change', (e) => {
        if (e.target.id === 'importIndmeldt' && importData) visOverblik({ ...importData, indmeldtNr: Number(e.target.value) });
    });

    el('komIGang').addEventListener('click', async (e) => {
        const k = e.target.closest('[data-kig]');
        if (!k) return;
        if (k.dataset.kig === 'import') aabnImport();
        else if (k.dataset.kig === 'skjul') KomIGang.skjul(el('komIGang'));
        else {
            const klub = ((await api.getMode().catch(() => null)) || {}).klub || 'Klubben';
            MedlemMail.aabn({ emne: `Opret jeres login til ${klub}`,
                tekst: `Hej\n\n${klub} har fået en side til medlemmer og forældre. Her kan I se jeres hold og træningstider og rette jeres oplysninger.\n\nOpret jeres login her, og brug den mailadresse, I får denne mail på:\n${minsideAdresse()}\n\nVenlig hilsen\n${klub}` });
        }
    });

    hent();
});

async function hent() {
    try {
        const svar = await api.getMedlemmer();
        medlemmer = svar.medlemmer || [];
        familier = svar.familier || [];
        medHold = !!svar.medHold;
        medMinside = !!svar.medMinside;
        medBilleder = !!svar.medBilleder;
        medBetaling = !!svar.medBetaling;
        tegn();
        KomIGang.vis(el('komIGang'), { medlemmer, familier, medMinside });
        if (tal) hentTal();   // et medlem kan være rettet fra listen over dem, der mangler noget
    } catch (e) {
        el('medlemListe').innerHTML = `<p class="tekst-fare">Medlemmerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

const minsideAdresse = () => `${location.origin}/minside.html`;

const familieAf = (m) => (m.familie_id ? familier.find(f => f.id === m.familie_id) : null);

function tegn() {
    const paaListen = medlemmer.filter(m => !m.udmeldt);
    const aktive = paaListen.filter(m => m.type !== 'udefra');
    const iBrug = new Set(aktive.map(m => m.familie_id).filter(Boolean)).size;
    el('medlemAntal').textContent = medlemmer.length
        ? `${aktive.length} ${aktive.length === 1 ? 'aktiv' : 'aktive'}${iBrug ? ` · ${iBrug} ${iBrug === 1 ? 'familie' : 'familier'}` : ''}` : '';
    el('medlemEksport').hidden = !medlemmer.length;
    el('medlemMail').hidden = !paaListen.length;
    el('medlemTal').hidden = el('medlemBp').hidden = !medlemmer.length;
    el('medlemFiltre').hidden = !medlemmer.length;
    el('medlemMinside').hidden = !medMinside || !medlemmer.length;
    if (medMinside) {
        const nye = medlemmer.filter(m => m.selvoprettet && (m.ligner || []).length && !m.udmeldt).length;
        el('medlemMinside').innerHTML = `Medlemmer og forældre logger ind på <a href="${escapeHtml(minsideAdresse())}" target="_blank" rel="noopener">${escapeHtml(minsideAdresse().replace(/^https?:\/\//, ''))}</a>
            <button type="button" class="btn-secondary btn-sm" id="medlemMinsideKopier">Kopiér link</button>
            ${nye ? `<br><strong>${nye} ${nye === 1 ? 'nyt medlem ligner' : 'nye medlemmer ligner'} et, I har i forvejen.</strong> Åbn ${nye === 1 ? 'det' : 'dem'} for at slå dem sammen.` : ''}`;
    }

    // Filteret har ikke flere (fx den sidste udmeldte er meldt ind igen): vis alle
    if (!medlemmer.some(FILTRE.find(f => f[0] === filter)[2])) filter = 'alle';
    // To grupper: typen som knapper, resten i en rulleliste, så filtrene fylder én linje
    const talt = FILTRE.map(([id, tekst, hvem]) => [id, tekst, medlemmer.filter(hvem).length]).filter(([id, , antal]) => id === 'alle' || antal);
    const andre = talt.filter(([id]) => !TYPE_FILTRE.includes(id));
    el('medlemChips').innerHTML = talt.filter(([id]) => TYPE_FILTRE.includes(id))
        .map(([id, tekst, antal]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${tekst} <span>${antal}</span></button>`)
        .join('')
        + (andre.length ? `<select id="medlemAndet" class="am-chip-valg" aria-label="Flere filtre"${andre.some(([id]) => id === filter) ? ' data-valgt' : ''}>
            <option value="">Flere filtre …</option>${andre.map(([id, tekst, antal]) => `<option value="${id}"${id === filter ? ' selected' : ''}>${tekst} (${antal})</option>`).join('')}</select>` : '');

    tegnHoldValg();
    const liste = el('medlemListe');
    if (!medlemmer.length) {
        liste.innerHTML = `<p>Der er ingen medlemmer endnu.</p>
            <p class="am-lille">Hent dem fra en fil fra jeres nuværende system, eller opret dem et ad gangen med <strong>Nyt medlem</strong>.</p>
            <div class="am-knaprad"><button type="button" class="btn-secondary" data-import>Hent medlemmer fra en fil</button></div>`;
        return;
    }
    const soeg = el('medlemSoeg').value.trim().toLowerCase();
    // Et telefonnummer findes, uanset hvordan mellemrummene står
    const cifre = /^[\d\s+()-]{3,}$/.test(soeg) ? soeg.replace(/\D/g, '') : '';
    const hvem = FILTRE.find(f => f[0] === filter)[2];
    const viste = medlemmer.filter(hvem).filter(paaHoldValg).filter(m => {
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
        const gruppe = m.type === 'udefra' ? TYPER.udefra : m.type === 'ungdom' || /^U/.test(m.aldersgruppe) ? (m.aldersgruppe || 'Ungdom') : TYPER[m.type];
        const under = f ? `${f.navn}${f.kontakter.length ? ' · ' + f.kontakter.map(k => k.navn).join(' og ') : ''}` : m.mail;
        const kontakt = f && f.kontakter.length && !m.telefon && !m.mail ? f.kontakter[0] : m;
        return `
            <tr data-medlem="${m.id}">
                <td><button type="button" class="am-tabel__navn">${escapeHtml(navn(m))}</button>
                    <span class="maerke maerke--kategori">${escapeHtml(gruppe)}</span>
                    ${m.udmeldt ? '' : m.roller.filter(r => ROLLER[r]).map(r => `<span class="maerke maerke--neutral">${ROLLER[r]}</span>`).join(' ')}
                    ${m.udmeldt ? `<span class="maerke maerke--neutral">Udmeldt ${dato(m.udmeldt)}</span>` : ''}
                    ${!m.udmeldt && m.udmeldes ? `<span class="maerke maerke--afventer">Meldes ud efter ${dato(m.udmeldes)}</span>` : ''}
                    ${m.udmeldt && m.bruger && m.bruger.adgang ? '<span class="maerke maerke--afventer">Kan stadig logge ind</span>' : ''}
                    ${m.fritaget && !m.udmeldt ? `<span class="maerke maerke--neutral">${m.fritaget === 'alt' ? 'Fritaget' : 'Fritaget for et hold'}</span>` : ''}
                    ${m.selvoprettet ? `<span class="maerke ${(m.ligner || []).length ? 'maerke--afventer' : 'maerke--neutral'}">${(m.ligner || []).length ? 'Ligner et medlem' : 'Oprettet selv'}</span>` : ''}
                    ${m.nejTilBilleder ? '<span class="maerke maerke--neutral">Nej til billeder</span>' : ''}
                    ${m.mangler ? `<span class="maerke maerke--afventer">Mangler ${String(m.mangler).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.</span>` : ''}
                    ${under ? `<div class="am-lille">${escapeHtml(under)}</div>` : ''}</td>
                ${medHold ? `<td class="am-uden-navn">${(m.hold || []).map(h => escapeHtml(h.navn) + (h.venteliste ? ' <span class="am-lille">· venteliste</span>' : '')).join('<br>')}</td>` : ''}
                <td class="am-uden-navn">${kontakt.telefon ? `<a href="tel:${escapeHtml(kontakt.telefon.replace(/[^\d+]/g, ''))}">${escapeHtml(kontakt.telefon)}</a>` : ''}</td>
                <td class="am-ikke-telefon">${escapeHtml(kontakt.mail || '')}</td>
                <td class="am-ikke-telefon">${dato(m.foedselsdato)}</td>
            </tr>`;
    }).join('');
    liste.innerHTML = `
        <table class="am-tabel am-tabel--kort am-tabel--klik">
            <thead><tr><th>Navn</th>${medHold ? '<th>Hold</th>' : ''}<th>Telefon</th><th>Mail</th><th>Født</th></tr></thead>
            <tbody>${raekker}</tbody>
        </table>`;
}

// ── Skuffen: et medlem — eller et nyt ──

async function aabn(id) {
    if (!await AdminUI.skift()) return;
    const m = id === 'ny' ? null : medlemmer.find(x => x.id === id);
    if (!m && id !== 'ny') return;
    aaben = id;
    const form = el('medlemForm');
    form.reset();
    el('medlemTitel').textContent = m ? navn(m) : 'Nyt medlem';
    el('medlemUnder').textContent = !m ? 'Kun fornavn skal udfyldes. Resten kan komme til senere.'
        : [m.aldersgruppe && `Aldersgruppe i denne sæson: ${m.aldersgruppe}`, m.type === 'udefra' ? 'Ikke medlem' : m.indmeldt ? `Indmeldt ${dato(m.indmeldt)}` : 'Indmeldelsesdato mangler', m.udmeldt && `Udmeldt ${dato(m.udmeldt)}`].filter(Boolean).join(' · ');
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
    // Mail til medlemmet selv og de voksne i familien: kun når der er en adresse
    const fam = m && familieAf(m);
    const tlf = m && (m.telefon || (fam && (fam.kontakter.find(k => k.telefon) || {}).telefon));
    el('medlemSkrivKnap').hidden = !m || !(m.mail || (fam && [...fam.kontakter, ...(fam.logins || [])].some(k => k.mail)));
    el('medlemRing').hidden = !tlf;
    if (tlf) el('medlemRing').href = `tel:${tlf.replace(/[^\d+]/g, '')}`;
    el('medlemSkriv').hidden = el('medlemSkrivKnap').hidden && !tlf;
    // Forældrene skal ses med det samme ved et barn; ellers står familien i overskriften
    el('medlemFamilieNavn').textContent = fam ? fam.navn : '';
    el('medlemFamilieFold').open = !m || m.type === 'ungdom' || /^U/.test(m.aldersgruppe || '');
    visAdgang(m);
    visSlettes(m);
    visBilleder(m);
    visLogin(m);
    visFritaget(m);
    if (m) el('medlemUdmeld').textContent = m.udmeldt ? 'Meld ind igen' : 'Meld ud';
    const udenDato = !!m && !m.indmeldt && m.type !== 'udefra';
    el('medlemFlere').open = udenDato;   // dér står feltet, der mangler
    el('medlemIndmeldtMangler').hidden = !udenDato;
    visFane('oplysninger');
    AdminUI.aabnSkuffe(el('medlemSkuffe'), { form, vedLuk: () => { aaben = null; } });
    if (!m) form.elements.fornavn.focus();
}

// ── Fanerne. Oplysninger gemmes med "Gem"; på de andre gemmes hvert valg for sig ──

function visFane(fane) {
    AdminUI.vaelgFane(el('medlemFaner'), fane);
    for (const d of el('medlemSkuffe').querySelectorAll('[data-del]')) d.hidden = d.dataset.del !== fane;
    el('medlemSkuffe').scrollTop = 0;
}

// Opgaver og adgang til klubbens sider (js/medlem-adgang.js)
function visLogin(m, besked = '') {
    el('medlemFaner').hidden = !m;   // et nyt medlem har kun Oplysninger, til det er gemt
    if (!m) return null;
    const felt = el('medlemForm').elements.mail;
    return MedlemAdgang.vis(el('medlemLogin'), m, { besked, mail: felt.value.trim(), efter: async (b) => {
        await hent();
        const ny = medlemmer.find(x => x.id === aaben);
        if (!ny || ny.id !== m.id) return;
        // Mailen kan være skrevet på fanen Adgang: vis den også under Oplysninger
        if (ny.mail && ny.mail !== m.mail) {
            const ren = !AdminUI.ugemt();
            felt.value = ny.mail;
            if (ren) AdminUI.husk();
        }
        await visLogin(ny, b);
    } });
}

// Fritaget for kontingent (js/fritagelse.js)
function visFritaget(m) {
    const kan = AdminMenu.maaSe('betaling');
    const vises = !!m && medBetaling && (kan || !!m.fritaget);
    el('medlemFaner').querySelector('[data-fane="kontingent"]').hidden = !vises;
    if (!vises) return;
    if (kan) Fritagelse.vis(el('medlemFritag'), m.id, { efter: hent, fold: true });
    else el('medlemFritag').innerHTML = `<p class="am-lille">${m.fritaget === 'alt' ? 'Fritaget for kontingent.' : 'Fritaget for kontingent på et eller flere hold.'} Kassereren kan ændre det.</p>`;
}

// ── Nej til billeder (backend/config/billeder.js): klubben ser kun dem, der har sagt nej ──

// Under "Nej til billeder" kan der vælges et hold (kun de hold, nogen har sagt nej på)
function tegnHoldValg() {
    const valg = el('medlemHoldValg');
    const nej = medlemmer.filter(m => !m.udmeldt && m.nejTilBilleder);
    const holdene = [...new Set(nej.flatMap(m => (m.hold || []).map(h => h.navn)))].sort((a, b) => a.localeCompare(b, 'da'));
    if (!holdene.includes(holdValg)) holdValg = '';
    valg.hidden = filter !== 'nejbilleder' || !holdene.length;
    valg.innerHTML = '<option value="">Alle hold</option>' + holdene.map(h => `<option value="${escapeHtml(h)}">${escapeHtml(h)}</option>`).join('');
    valg.value = holdValg;
}
const paaHoldValg = (m) => filter !== 'nejbilleder' || !holdValg || (m.hold || []).some(h => h.navn === holdValg);

const tidAf = (utc) => { const d = new Date(utc), o = { timeZone: 'Europe/Copenhagen' };
    return `${d.toLocaleDateString('da-DK', { ...o, day: '2-digit', month: '2-digit', year: 'numeric' })} kl. ${d.toLocaleTimeString('da-DK', { ...o, hour: '2-digit', minute: '2-digit' })}`; };

async function visBilleder(m) {
    el('medlemBilleder').hidden = !m || !medBilleder;
    const ud = el('medlemBillederIndhold');
    ud.innerHTML = '';
    if (!m || !medBilleder) return;
    let s;
    try { s = await api.getBilledvalg(m.id); } catch (e) {
        if (aaben === m.id) ud.innerHTML = `<p class="tekst-fare">Kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    if (aaben !== m.id) return;   // en anden er åbnet imens
    const fra = (r) => r.som === 'klub' ? `${r.navn}, skrevet ind af ${r.af || 'klubben'}` : `${r.navn || r.mail}${r.navn ? ` (${r.mail})` : ''}`;
    ud.innerHTML = `
        ${s.nej ? `<p><strong>Har sagt nej til billeder</strong></p><p>Vis ikke ${escapeHtml(m.fornavn)} på klubbens hjemmeside eller sociale medier, og tag de billeder ned, der ligger der.</p>`
        : '<p class="am-lille">Ingen har sagt nej. Klubben må vise almindelige billeder fra træning, kampe og stævner. Spørg altid først ved portrætter og reklame for sponsorer.</p>'}
        ${s.historik.map(r => `<p class="am-lille"><strong>${r.valg === 'nej' ? 'Nej' : 'Nej taget tilbage'}</strong> ${tidAf(r.tid)}, ${escapeHtml(fra(r))}</p>`).join('')}
        <details class="medlem-svar"><summary>${s.nej ? 'Tag nejet tilbage for familien' : 'Skriv et nej ind for familien'}</summary>
            <p class="am-lille">${s.nej ? 'Gør det kun, når den, der sagde nej, selv har bedt om det. Er forældre uenige, gælder nej.' : 'Til familier, der ikke selv kan gøre det på Min side.'}</p>
            <label class="am-felt">Hvem har sagt det?<input type="text" id="medlemBillederNavn" maxlength="120" autocomplete="off"></label>
            <div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-billeder="${s.nej ? 'ok' : 'nej'}">${s.nej ? 'Tag nejet tilbage' : 'Gem nej'}</button></div>
        </details>`;
}

async function gemBilleder(valg) {
    const m = medlemmer.find(x => x.id === aaben);
    if (!m || gemmer) return;
    const fra = el('medlemBillederNavn').value.trim();
    if (!fra) return showMessage('Hvem har sagt det?', 'Skriv navnet på den, der har bedt om det.');
    gemmer = true;
    try {
        await api.gemBilledvalg(m.id, valg, fra);
        AdminUI.kvittering('Gemt');
        await hent();
        visBilleder(medlemmer.find(x => x.id === aaben));
    } catch (e) {
        fejl('Det blev ikke gemt', e);
    } finally {
        gemmer = false;
    }
}

// Hvornår et udmeldt medlem slettes af sig selv (backend/config/medlemSletning.js)
function visSlettes(m) {
    const s = m && m.slettes;
    el('medlemSlettes').hidden = !s;
    if (!s) return;
    el('medlemSlettes').textContent = s.kontakt > new Date().toLocaleDateString('sv-SE')
        ? `${navn(m)}: kontaktoplysninger slettes ${dato(s.kontakt)}, resten ${dato(s.helt)}.`
        : `${navn(m)}: kontaktoplysninger er slettet. Resten slettes ${dato(s.helt)}.`;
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

// Min side: hvem har login til medlemmets familie, og ligner et selvoprettet
// medlem et, klubben har i forvejen?
function visAdgang(m) {
    const f = m && familieAf(m);
    const logins = f ? f.logins || [] : [];
    const ens = m ? (m.ligner || []).map(id => medlemmer.find(x => x.id === id)).filter(Boolean) : [];
    el('medlemEns').innerHTML = '';
    el('medlemAdgang').hidden = !m || !medMinside;
    if (!m || !medMinside) return;
    el('medlemEns').innerHTML = ens.map(x => `
        <div class="medlem-ens">
            <p><strong>${escapeHtml(navn(m))} er oprettet fra Min side og ligner ${escapeHtml(navn(x))}${x.foedselsdato ? `, født ${dato(x.foedselsdato)}` : ''}</strong>, som I selv har oprettet.</p>
            <p class="am-lille">Er det samme person, så slå dem sammen. Så får ${escapeHtml(logins.map(l => l.navn || l.mail).join(' og ') || 'familien')} adgang til ${escapeHtml(navn(x))}. Er I i tvivl, så ring til familien først.</p>
            <button type="button" class="btn-secondary btn-sm" data-goer="sammen" data-med="${x.id}">Slå sammen med ${escapeHtml(navn(x))}</button>
        </div>`).join('');
    el('medlemAdgangListe').innerHTML = `
        ${logins.length ? `<p class="am-lille">Kan se familien på Min side:</p>` + logins.map(l => `
        <div class="medlem-login"><span>${escapeHtml(l.navn || l.mail)}${l.navn ? ` <span class="am-lille">${escapeHtml(l.mail)}</span>` : ''}</span>
            <button type="button" class="btn-secondary btn-sm" data-goer="fjern" data-login="${l.id}">Fjern adgang</button></div>`).join('')
        : `<p class="am-lille">Ingen har login til ${f ? 'familien' : 'medlemmet'} endnu. ${f && f.kontakter.some(k => k.mail) || m.mail ? 'Den, der opretter login med en mail, der står her, kommer selv ind.' : 'Skriv en forælders eller medlemmets mail her, så kommer vedkommende selv ind ved at oprette login med den.'}</p>`}`;
}

async function slaaSammen(medId) {
    const m = medlemmer.find(x => x.id === aaben);
    const x = medlemmer.find(y => y.id === medId);
    if (!m || !x || gemmer) return;
    const f = familieAf(m);
    const hvem = f ? (f.logins || []).map(l => l.navn ? `${l.navn} (${l.mail})` : l.mail).join(' og ') : '';
    if (!await confirmDialog(`Slå ${navn(m)} sammen med ${navn(x)}?`,
        `${hvem || 'Familien fra Min side'} får adgang til ${navn(x)} og resten af familien, og de to familier bliver til én. Hold og fremmøde samles på ${navn(x)}. Det kan ikke fortrydes.`, { okText: 'Slå sammen' })) return;
    gemmer = true;
    try {
        await api.slaaMedlemSammen(m.id, x.id);
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering('Slået sammen');
        await hent();
    } catch (e) {
        fejl('De blev ikke slået sammen', e);
    } finally {
        gemmer = false;
    }
}

async function fjernAdgang(loginId) {
    const m = medlemmer.find(x => x.id === aaben);
    const f = m && familieAf(m);
    const l = f && (f.logins || []).find(x => x.id === loginId);
    if (!l || gemmer) return;
    if (!await confirmDialog(`Fjern adgangen for ${l.navn || l.mail}?`,
        `${l.mail} kan ikke længere se familien på Min side.`, { okText: 'Fjern adgang' })) return;
    gemmer = true;
    try {
        const svar = await api.fjernMedlemLogin(l.id, f.id);
        if (svar && svar.mailStaar) showMessage('Mailen står stadig på familien', `Adgangen er fjernet, men ${l.mail} står stadig på et medlem eller en forælder i familien. Personen kommer ind igen ved næste login, indtil mailen også er fjernet dér.`);
        else AdminUI.kvittering('Adgangen er fjernet');
        await hent();
        visAdgang(medlemmer.find(x => x.id === aaben));
    } catch (e) {
        fejl('Adgangen blev ikke fjernet', e);
    } finally {
        gemmer = false;
    }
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
    // Forældrene, som de stod, da siden blev hentet: serveren siger til, hvis en anden har rettet dem siden
    const kendt = ud.familie && ud.familie.id && familier.find(x => x.id === ud.familie.id);
    if (kendt) ud.familie.foer = kendt.kontakter.map(k => [k.navn, k.mail, k.telefon]);
    return ud;
}

async function gem() {
    if (gemmer) return;
    gemmer = true;
    try {
        const ny = aaben === 'ny';
        const svar = await api.gemMedlem(ny ? null : aaben, laesForm());
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering('Gemt');
        await hent();
        if (ny) await aabn(svar.id);   // så opgaver, adgang og fritagelse kan vælges med det samme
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
        `Medlemmet bliver stående på listen under Udmeldte og kan meldes ind igen. Kontaktoplysninger slettes efter 3 år og resten efter 5 år.${(m.hold || []).length ? ' Medlemmet tages af sine træningshold.' : ''}`, { okText: 'Meld ud' })) return;
    gemmer = true;
    try {
        await api.udmeldMedlem(m.id, !m.udmeldt);
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering(m.udmeldt ? 'Meldt ind igen' : 'Meldt ud');
        if (!m.udmeldt) await MedlemAdgang.efterUdmeldt(m);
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
        'Alle oplysninger om medlemmet fjernes og kan ikke hentes tilbage. Er medlemmet bare stoppet, så brug "Meld ud".'
            + (m.bruger && m.bruger.adgang ? `\n\n${m.fornavn} har også et login til klubbens sider (brugeren ${m.bruger.navn}). Det slettes ikke af sig selv: du bliver spurgt om det bagefter.` : ''),
        { okText: 'Slet helt', danger: true })) return;
    gemmer = true;
    try {
        await api.sletMedlem(m.id);
        AdminUI.lukSkuffe(el('medlemSkuffe'));
        AdminUI.kvittering('Slettet');
        await MedlemAdgang.efterUdmeldt(m);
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
        'Familie', 'Forælder 1', 'Forælder 1 mail', 'Forælder 1 telefon', 'Forælder 2', 'Forælder 2 mail', 'Forælder 2 telefon', 'Note', 'Rolle'];
    const raekker = medlemmer.map(m => {
        const f = familieAf(m);
        const k = (i, felt) => (f && f.kontakter[i] ? f.kontakter[i][felt] : '');
        return [m.fornavn, m.efternavn, dato(m.foedselsdato).replace(/\./g, '-'), { k: 'Kvinde', m: 'Mand' }[m.koen] || '', TYPER[m.type], m.mail, m.telefon,
            m.adresse, m.postnr, m.bynavn, dato(m.indmeldt).replace(/\./g, '-'), dato(m.udmeldt).replace(/\./g, '-'), m.bp_spiller_id || '', f ? f.navn : '',
            k(0, 'navn'), k(0, 'mail'), k(0, 'telefon'), k(1, 'navn'), k(1, 'mail'), k(1, 'telefon'), m.note, m.roller.map(r => ROLLER_FIL[r]).join(', ')];
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel([hoved, ...raekker])], { type: 'text/csv;charset=utf-8' }));
    a.download = `medlemmer-${new Date().toLocaleDateString('sv-SE')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Medlemstal til den årlige indberetning på medlemstal.dk ──
// Serveren tæller efter reglerne dér (backend/config/medlemstal.js). Intet sendes:
// klubben taster selv tallene ind.

const antalMedlemmer = (n) => `${n} ${n === 1 ? 'medlem' : 'medlemmer'}`;

async function hentTal() {
    const kort = el('medlemTalKort');
    const mit = tal;
    kort.hidden = false;
    if (!tal.svar) kort.innerHTML = '<p class="am-lille">Tæller …</p>';
    try {
        const svar = await api.getMedlemstal(tal.aar, tal.medtag);
        if (tal !== mit) return;   // lukket eller åbnet igen imens
        tal.svar = svar;
        tal.aar = svar.aar;
        tegnTal();
    } catch (e) {
        if (tal !== mit) return;
        tal.svar = null;
        kort.innerHTML = `<div class="bp-top"><h3>Medlemstal til DIF og DGI</h3><button type="button" class="btn-secondary btn-sm" data-tal-luk>Luk</button></div><p class="tekst-fare">${escapeHtml(e.message)}</p>`;
    }
}

// Kolonnerne som på medlemstal.dk: [felt, navn i filen, kort navn til telefonen]. Uden køn vises kun, når nogen mangler det
const talKolonner = (s) => [['m', 'Mænd/drenge', 'Mænd'], ['k', 'Kvinder/piger', 'Kvinder'], ...(s.ialt.ukendt ? [['ukendt', 'Uden køn', 'Uden køn']] : []), ['ialt', 'I alt', 'I alt']];

function tegnTal() {
    const s = tal.svar;
    const kol = talKolonner(s);
    const raekke = (navn, g, fed) => `<tr><td>${fed ? `<strong>${navn}</strong>` : navn}</td>${kol.map(([f]) => `<td class="am-tal">${fed || f === 'ialt' ? `<strong>${g[f]}</strong>` : g[f]}</td>`).join('')}</tr>`;
    const navne = (liste, tekst) => liste.map(m => `
        <p class="bp-kandidat"><span>${escapeHtml(m.navn)} <span class="am-lille">${escapeHtml(tekst(m))}</span></span>
            <button type="button" class="btn-secondary btn-sm" data-tal-medlem="${m.id}" aria-label="Åbn ${escapeHtml(m.navn)}">Åbn</button></p>`).join('');
    const gruppe = (titel, liste, tekst) => (liste.length
        ? `<details class="bp-tvivl"><summary>${titel}: ${liste.length}</summary>${navne(liste, tekst)}</details>` : '');
    const tid = (m) => [m.indmeldt && `indmeldt ${dato(m.indmeldt)}`, m.udmeldt && `udmeldt ${dato(m.udmeldt)}`].filter(Boolean).join(', ');
    const i = s.ikkeMed;
    const ude = i.kort.length + i.passiv.length + i.selv.length + i.dublet.length;

    el('medlemTalKort').innerHTML = `
        <div class="bp-top"><h3>Medlemstal til DIF og DGI</h3><button type="button" class="btn-secondary btn-sm" data-tal-luk>Luk</button></div>
        <p class="am-filtre">${s.valg.map(a => `<button type="button" class="am-chip" data-tal-aar="${a}" aria-pressed="${a === s.aar}">${a}</button>`).join('')}</p>
        <p>Tast tallene ind under badminton på <a href="https://medlemstal.dk" target="_blank" rel="noopener">medlemstal.dk</a> mellem 1. december ${s.aar} og 31. januar ${s.aar + 1}. Det gælder for både DIF og DGI.${s.foreloebig ? ' <strong>Tallene er foreløbige, til året er slut.</strong>' : ''}</p>
        ${s.udenDato.antal ? `<div class="bp-tvivl"><p><strong>${antalMedlemmer(s.udenDato.antal)} mangler en indmeldelsesdato${s.udenDato.medtaget ? ' og er talt med' : ' og er ikke talt med'}.</strong>
            Har I datoerne i en fil, så hent filen igen under "Hent fra fil". Så bliver de sat ind. Ellers kan I tælle dem med, hvis de var medlemmer i mindst 3 måneder i ${s.aar}.</p>
            <p><button type="button" class="btn-secondary btn-sm" data-tal-medtag>${s.udenDato.medtaget ? 'Tæl dem ikke med' : 'Tæl dem med'}</button></p>
            <details><summary>Se hvem</summary>${navne(s.udenDato.medlemmer, m => (m.indmeldt ? `står som indmeldt ${dato(m.indmeldt)}, da listen blev hentet` : ''))}</details></div>` : ''}
        <table class="am-tabel am-tabel--taet">
            <thead><tr><th>Alder 31.12.${s.aar}</th>${kol.map(([, , t]) => `<th>${t}</th>`).join('')}</tr></thead>
            <tbody>${s.grupper.map(g => raekke(g.navn, g)).join('')}${raekke('I alt', s.ialt, true)}</tbody>
        </table>
        <div class="am-knaprad"><button type="button" class="btn-primary" data-tal-fil>Gem tallene som fil</button></div>
        ${s.mangler.length ? `<h3 class="skuffe__afsnit">${antalMedlemmer(s.mangler.length)} mangler køn eller fødselsdato</h3>
            <p class="am-lille">Udfyld det, så de kommer på den rigtige plads. medlemstal.dk har også "anden kønsidentitet"; de medlemmer står her uden køn.</p>
            ${navne(s.mangler, m => `mangler ${[m.koen && 'køn', m.foedselsdato && 'fødselsdato'].filter(Boolean).join(' og ')}`)}` : ''}
        ${ude ? `<h3 class="skuffe__afsnit">Ikke talt med</h3>
            ${gruppe(`Medlem i under 3 måneder i ${s.aar}`, i.kort, tid)}
            ${gruppe('Passive medlemmer', i.passiv, () => '')}
            ${gruppe('Oprettet på Min side, men aldrig på et hold', i.selv, tid)}
            ${gruppe('Står på listen to gange (samme navn og fødselsdato)', i.dublet, tid)}` : ''}
        <p class="am-lille">Alle, der har været aktive medlemmer i mindst 3 måneder i ${s.aar}, er talt med, også dem, der siden er meldt ud.</p>
        ${tegnFrivillige(s, navne)}`;
}

const FRIVILLIG_KOL = [['ung', '0-24 år'], ['voksen', '25 år og derover', '25 år +'], ['ukendt', 'Uden alder']];
const frivilligKolonner = (f) => FRIVILLIG_KOL.filter(([k]) => k !== 'ukendt' || f.mangler.length);

// Frivillige indberettes for sig, i fire grupper. Opgaverne sættes på medlemmet
function tegnFrivillige(s, navne) {
    const f = s.frivillige, kol = frivilligKolonner(f);
    const uden = f.kunBruger ? `<p class="am-lille">${f.kunBruger === 1 ? '1 træner på jeres hold er' : `${f.kunBruger} trænere på jeres hold er`} kun oprettet som bruger og tælles ikke med. Kobl brugeren til et medlem under Medlemmer.</p>` : '';
    const loen = f.loen.length ? `<details class="bp-tvivl"><summary>Får løn og er ikke talt med: ${f.loen.length}</summary>${navne(f.loen, () => '')}</details>` : '';
    return `<h3 class="skuffe__afsnit">Frivillige</h3>
        ${f.antal ? `<p>${f.antal === 1 ? '1 person' : `${f.antal} personer`}. Har man flere opgaver, tælles man med i hver gruppe.</p>
        <table class="am-tabel am-tabel--taet" id="medlemTalFrivillige">
            <thead><tr><th>Alder 31.12.${s.aar}</th>${kol.map(([, t, k]) => `<th>${k || t}</th>`).join('')}</tr></thead>
            <tbody>${f.grupper.map(g => `<tr><td>${g.navn}</td>${kol.map(([k]) => `<td class="am-tal">${g[k]}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>` : '<p>Ingen er markeret som frivillige endnu. Åbn et medlem, og sæt flueben på fanen Adgang. Er personen ikke medlem, så opret den med typen "Ikke medlem".</p>'}
        ${f.mangler.length ? `<details class="bp-tvivl"><summary>Frivillige uden fødselsdato: ${f.mangler.length}</summary>${navne(f.mangler, () => '')}</details>` : ''}
        ${loen}${uden}
        <p class="am-lille">Der tælles ud fra de opgaver, der står på medlemmerne nu${s.aar < Number(s.idag.slice(0, 4)) ? `, også for ${s.aar}` : ''}. medlemstal.dk spørger også, om I har ansatte.</p>`;
}

// Kun antal, ingen navne: filen kan sendes til formand eller kasserer
function gemTal() {
    const s = tal.svar;
    if (!s) return;
    const kol = talKolonner(s);
    const raekker = [
        [`Medlemstal ${s.aar}`, `opgjort ${dato(s.idag)}${s.foreloebig ? ' (foreløbig)' : ''}`], [],
        [`Alder 31.12.${s.aar}`, ...kol.map(k => k[1])],
        ...[...s.grupper, { navn: 'I alt', ...s.ialt }].map(g => [g.navn, ...kol.map(([f]) => g[f])]),
        ...(s.frivillige.antal ? [[], ['Frivillige', ...frivilligKolonner(s.frivillige).map(k => k[1])],
            ...s.frivillige.grupper.map(g => [g.navn, ...frivilligKolonner(s.frivillige).map(([f]) => g[f])])] : [])
    ];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel(raekker)], { type: 'text/csv;charset=utf-8' }));
    a.download = `medlemstal-${s.aar}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Hent fra fil ──

async function aabnImport() {
    if (!await AdminUI.skift()) return;
    importData = null;
    el('importTekst').value = '';
    el('importOverblik').innerHTML = '';
    AdminUI.aabnSkuffe(el('importSkuffe'));
}

const antalDatoer = (n) => `${n} ${n === 1 ? 'indmeldelsesdato' : 'indmeldelsesdatoer'}`;

// Hvor længe de har været medlemmer: hvilken kolonne det læses fra, og hvem der mangler en dato
function indmeldtIFilen(o) {
    const i = o.indmeldt;
    if (!o.nye && !o.nyeDatoer && !i.valg.length) return '';
    const vaelg = i.valg.length ? `<label class="am-felt">Kolonnen med datoen<select id="importIndmeldt">
        ${i.valg.map(k => `<option value="${k.nr}"${k.nr === i.nr ? ' selected' : ''}>${escapeHtml(k.navn)}</option>`).join('')}
        <option value="-1"${i.nr < 0 ? ' selected' : ''}>Ingen af dem</option></select></label>` : '';
    return `
        <h3 class="skuffe__afsnit">Indmeldelsesdato</h3>
        <p class="am-lille">Bruges til medlemstallene til DIF og DGI. ${i.nr < 0 ? `<span class="tekst-fare">Vi fandt ingen indmeldelsesdato i filen.</span> ${i.valg.length ? 'Vælg kolonnen, hvis den er der.' : 'Kan jeres system tage den med, så lav filen igen.'}` : ''}
            ${i.gaet ? `Kolonnen "${escapeHtml(i.navn)}" kan også betyde noget andet. Tjek, at det er den dag, de blev medlem.` : ''}</p>
        ${vaelg}
        <ul class="medlem-overblik">
            ${i.med ? `<li><strong>${i.med}</strong> har en dato${i.med > 1 ? `, fra ${dato(i.fra)} til ${dato(i.til)}` : ` (${dato(i.fra)})`}</li>` : ''}
            ${i.aar ? `<li>${i.aar} har kun et årstal og får 1. januar det år</li>` : ''}
            ${i.antalAar ? `<li>${i.antalAar} har et antal år som medlem, og datoen er regnet ud fra i dag</li>` : ''}
            ${i.udenIalt ? `<li>${i.udenIalt} mangler en dato. De bliver oprettet uden</li>` : ''}
        </ul>
        ${i.udenIalt && i.nr >= 0 ? `<details class="am-lille"><summary>Se, hvem der mangler</summary>${i.uden.map(u =>
            escapeHtml(`Linje ${u.linje}: ${u.navn}${u.tekst ? `, ${u.tekst}` : ''}`)).join('<br>')}${i.udenIalt > i.uden.length ? '<br>…' : ''}</details>` : ''}`;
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
        const o = await api.importerMedlemmer(data.kolonner, data.raekker, false, data.indmeldtNr);
        importData = data;
        const linje = (tekst) => `<li>${tekst}</li>`;
        ud.innerHTML = `
            <h3 class="skuffe__afsnit">Det giver filen</h3>
            <ul class="medlem-overblik">
                ${linje(`<strong>${o.nye}</strong> ${o.nye === 1 ? 'nyt medlem' : 'nye medlemmer'}${o.familier ? ` i ${o.familier} ${o.familier === 1 ? 'familie' : 'familier'}` : ''}`)}
                ${o.dubletter ? linje(`${o.dubletter} findes allerede (samme navn og fødselsdato) og springes over${o.nyeDatoer ? `. <strong>${o.nyeDatoer}</strong> af dem får indmeldelsesdatoen fra filen` : ''}`) : ''}
                ${o.fejlIalt ? linje(`<span class="tekst-fare">${o.fejlIalt} ${o.fejlIalt === 1 ? 'række' : 'rækker'} kan ikke læses og springes over</span>`) : ''}
            </ul>
            ${indmeldtIFilen(o)}
            <p class="am-lille">Genkendte kolonner: ${escapeHtml(o.kolonner.join(', '))}.
                ${o.ukendte.length ? `Bruges ikke: ${escapeHtml(o.ukendte.join(', '))}.` : ''}</p>
            ${o.eksempler.length ? `<p class="am-lille">De første: ${o.eksempler.map(x =>
                escapeHtml(`${x.navn}${x.aldersgruppe && x.aldersgruppe !== 'Senior' ? ` (${x.aldersgruppe})` : ''}`)).join(', ')}${o.nye > o.eksempler.length ? ' …' : ''}</p>` : ''}
            ${o.fejl.length ? `<p class="am-lille">${o.fejl.slice(0, 8).map(f => escapeHtml(`Linje ${f.linje}: ${f.tekst}`)).join('<br>')}${o.fejlIalt > 8 ? '<br>…' : ''}</p>` : ''}
            <div class="am-knaprad"><button type="button" class="btn-primary" id="importGem" ${o.nye || o.nyeDatoer ? '' : 'disabled'}>${o.nye || !o.nyeDatoer ? `Opret ${antalMedlemmer(o.nye)}` : `Sæt ${antalDatoer(o.nyeDatoer)} ind`}</button></div>`;
    } catch (e) {
        ud.innerHTML = `<p class="tekst-fare">${escapeHtml(e.message)}</p>`;
    }
}

async function gemImport() {
    if (!importData || gemmer) return;
    gemmer = true;
    el('importGem').disabled = true;
    try {
        const o = await api.importerMedlemmer(importData.kolonner, importData.raekker, true, importData.indmeldtNr);
        AdminUI.lukSkuffe(el('importSkuffe'));
        AdminUI.kvittering([o.nye && `${antalMedlemmer(o.nye)} oprettet`, o.nyeDatoer && `${antalDatoer(o.nyeDatoer)} sat ind`].filter(Boolean).join(', '));
        await hent();
    } catch (e) {
        el('importGem').disabled = false;
        fejl('Medlemmerne blev ikke oprettet', e);
    } finally {
        gemmer = false;
    }
}

// ── Kobling til spillerne på badmintonplayer.dk ──
// Serveren kobler selv dem, hvor navn og fødselsdato passer på præcis én af klubbens
// spillere. Resten vises her, og klubben vælger. (backend/config/bpKobling.js)
async function findBp() {
    const kort = el('medlemBpKort');
    const knap = el('medlemBp');
    knap.disabled = true;
    kort.hidden = false;
    kort.innerHTML = '<p class="am-lille">Sammenligner medlemmerne med klubbens spillere på badmintonplayer.dk. Det kan tage et halvt minut …</p>';
    try {
        const r = await api.findBpSpillere();
        const dato = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
        kort.innerHTML = `
            <div class="bp-top"><h3>BadmintonPlayer</h3><button type="button" class="btn-secondary btn-sm" data-bp-luk>Luk</button></div>
            <p>${r.koblet.length ? `<strong>${r.koblet.length} ${r.koblet.length === 1 ? 'medlem' : 'medlemmer'} blev koblet</strong>, fordi navn og fødselsdato passede på præcis én spiller: ${r.koblet.map(k => escapeHtml(k.medlem)).join(', ')}.`
                : 'Ingen nye medlemmer kunne kobles automatisk.'} ${r.alleredeKoblet ? `${r.alleredeKoblet} var koblet i forvejen.` : ''}</p>
            ${r.tvivl.length ? `<h3 class="skuffe__afsnit">I tvivl: vælg selv</h3>` + r.tvivl.map(t => `
                <div class="bp-tvivl"><p><strong>${escapeHtml(t.navn)}</strong> <span class="am-lille">${t.foedt ? 'født ' + dato(t.foedt) : 'fødselsdato mangler'}</span></p>
                    ${t.kandidater.map(c => `<p class="bp-kandidat"><span>${escapeHtml(c.navn)} <span class="am-lille">${escapeHtml((c.aargange || []).join(', '))}${c.passer === true ? ' · fødselsdatoen passer' : (t.foedt ? ' · fødselsdatoen er ikke tjekket endnu' : '')}</span></span>
                        <button type="button" class="btn-secondary btn-sm" data-medlem="${t.id}" data-bp-vaelg="${escapeHtml(c.id)}">Det er samme person</button></p>`).join('')}</div>`).join('') : ''}
            ${r.flere ? '<p class="am-lille">Der er flere at tjekke. Tryk på "Find på BadmintonPlayer" igen for at fortsætte.</p>' : ''}
            <p class="am-lille">Kun spillere, der har spillet holdkamp for klubben i denne sæson, kan findes. De fleste medlemmer står ikke på badmintonplayer.dk, og det gør ikke noget.</p>`;
        if (r.koblet.length) hent();
    } catch (fejl) {
        kort.innerHTML = `<div class="bp-top"><h3>BadmintonPlayer</h3><button type="button" class="btn-secondary btn-sm" data-bp-luk>Luk</button></div><p>${escapeHtml(fejl.message)}</p>`;
    }
    knap.disabled = false;
}
