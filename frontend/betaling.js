// Betaling (betaling.html): kassererens side — klubstyring, slået til pr. klub i
// super-admin. Ét krav pr. medlem pr. hold pr. sæson, og ét pr. deltager i et arrangement. Medlemmet betaler til
// klubbens MobilePay-nummer med kravets tekst (K-1041), og kassereren markerer
// betalingen her: der er ingen kobling til MobilePay. Serveren: backend/routes/betaling.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
const dato = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

const MAADER = { mobilepay: 'MobilePay', bank: 'Bank', kontant: 'Kontant', andet: 'Andet' };
const FILTRE = [
    ['mangler', 'Mangler', (k) => k.rest > 0],
    ['tilbage', 'Skal betales tilbage', (k) => k.tilbage > 0],
    ['betalt', 'Betalt', (k) => k.rest === 0 && !k.tilbage],
    ['alle', 'Alle', () => true]
];

let data = null;
let filter = 'mangler';
let gemmer = false;

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('betaling')) return;
    el('betalingSoeg').addEventListener('input', tegn);
    el('betalingChips').addEventListener('click', (e) => {
        const k = e.target.closest('[data-filter]');
        if (!k) return;
        filter = k.dataset.filter;
        tegn();
    });
    el('mobilepayForm').addEventListener('submit', (e) => { e.preventDefault(); gemNummer(); });
    el('betalingListe').addEventListener('click', klik);
    el('betalingFil').addEventListener('click', gemFil);
    el('betalingRykAlle').addEventListener('click', () => ryk([...new Set(viste().filter(k => k.rest > 0 && k.harMail).map(k => k.medlem_id))]));
    hent();
});

async function hent() {
    try {
        data = await api.getBetaling();
        el('mobilepayForm').elements.nummer.value = data.mobilepay || '';
        tegn();
    } catch (e) {
        el('betalingListe').innerHTML = `<p class="tekst-fare">Betalingerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

function viste() {
    const soeg = el('betalingSoeg').value.trim().toLowerCase();
    const hvem = FILTRE.find(f => f[0] === filter)[2];
    return data.krav.filter(hvem).filter(k => !soeg || [k.navn, k.hold_navn, k.tekst, k.saeson].some(t => t && t.toLowerCase().includes(soeg)));
}

function tegn() {
    if (!data) return;
    const s = data.sum;
    el('betalingSum').textContent = data.krav.length
        ? (s.mangler ? `Mangler ${kr(s.mangler)} fra ${s.medlemmer} ${s.medlemmer === 1 ? 'medlem' : 'medlemmer'}` : 'Alt er betalt') : '';
    // Uden nummer får medlemmerne hverken knap eller QR-kode: sig det tydeligt til kassereren
    el('mobilepayMangler').hidden = !!data.mobilepay;
    el('mobilepayTekst').textContent = data.mobilepay
        ? 'Medlemmerne får en knap og en QR-kode til MobilePay med beløb og tekst udfyldt. I får ikke besked fra MobilePay: find betalingen på teksten, og marker den her.'
        : 'Skriv klubbens erhvervsnummer til MobilePay (5 eller 6 cifre), så får medlemmerne en knap og en QR-kode med beløb og tekst udfyldt. Uden nummer ser de kun beløbet og kan ikke betale med MobilePay fra Min side.';
    el('betalingMail').hidden = data.mail || !data.krav.some(k => k.rest > 0);
    el('betalingFil').hidden = !data.krav.length;

    if (!data.krav.some(FILTRE.find(f => f[0] === filter)[2])) filter = 'alle';
    el('betalingChips').innerHTML = FILTRE
        .map(([id, tekst, hvem]) => [id, tekst, data.krav.filter(hvem).length])
        .filter(([id, , antal]) => id === 'alle' || antal)
        .map(([id, tekst, antal]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${tekst} <span>${antal}</span></button>`).join('');

    const liste = el('betalingListe');
    if (!data.krav.length) {
        el('betalingRykAlle').hidden = true;
        liste.innerHTML = `<p>Der er ingen betalinger endnu.</p>
            <p class="am-lille">Sæt en pris på holdene under <a href="traeningshold.html">Træningshold</a>. Hvert medlem med en plads på et hold med en pris kommer så på listen her.</p>`;
        return;
    }
    const v = viste();
    const kanRykkes = new Set(v.filter(k => k.rest > 0 && k.harMail).map(k => k.medlem_id)).size;
    el('betalingRykAlle').hidden = !data.mail || !kanRykkes;
    el('betalingRykAlle').textContent = `Send rykker til ${kanRykkes === 1 ? '1 medlem' : `${kanRykkes} medlemmer`}`;
    if (!v.length) {
        liste.innerHTML = '<p class="am-lille">Ingen betalinger passer på søgningen.</p>';
        return;
    }
    liste.innerHTML = `
        <table class="am-tabel am-tabel--kort">
            <thead><tr><th>Medlem</th><th>For</th><th>Tekst</th><th class="bt-tal">Pris</th><th>Status</th><th></th></tr></thead>
            <tbody>${v.map(raekke).join('')}</tbody>
        </table>`;
}

function raekke(k) {
    const status = k.tilbage > 0
        ? `<span class="maerke maerke--afventer">Betal ${kr(k.tilbage)} tilbage</span><div class="am-lille">Betalt ${dato(k.betalt_dato)} · ${MAADER[k.betalt_maade] || ''}</div>`
        : k.tilbagebetalt && !k.pris ? `<span class="maerke maerke--neutral">Betalt tilbage</span><div class="am-lille">${kr(k.tilbagebetalt)} · ${dato(k.tilbage_dato)}</div>`
        : k.rest > 0
        ? `<span class="maerke maerke--afventer">Mangler ${kr(k.rest)}</span>${k.betalt ? ` <span class="am-lille">betalt ${kr(k.betalt)}</span>` : ''}${k.rykket ? `<div class="am-lille">Rykket ${dato(k.rykket)}</div>` : ''}`
        : `<span class="maerke maerke--vundet">Betalt</span>${k.betalt ? `<div class="am-lille">${dato(k.betalt_dato)} · ${MAADER[k.betalt_maade] || ''}</div>` : '<div class="am-lille">Dækket af en anden betaling</div>'}`;
    const knapper = k.tilbage > 0
        ? '<button type="button" class="btn-primary btn-sm" data-goer="tilbage">Marker betalt tilbage</button> <button type="button" class="btn-secondary btn-sm" data-goer="fortryd">Var ikke betalt</button>'
        : k.tilbagebetalt && !k.pris ? '<button type="button" class="btn-secondary btn-sm" data-goer="ikketilbage">Fortryd</button>'
        : k.rest > 0
        ? `<select class="bt-maade" aria-label="Betalt med">${data.maader.map(m => `<option value="${m}">${MAADER[m]}</option>`).join('')}</select>
           <button type="button" class="btn-primary btn-sm" data-goer="betalt">Marker betalt</button>
           ${data.mail && k.harMail ? '<button type="button" class="btn-secondary btn-sm" data-goer="ryk">Send rykker</button>' : ''}
           ${!k.betalt && !k.paaHold ? '<button type="button" class="btn-secondary btn-sm" data-goer="slet">Fjern</button>' : ''}`
        : (k.betalt ? '<button type="button" class="btn-secondary btn-sm" data-goer="fortryd">Fortryd</button>' : '');
    return `
        <tr data-krav="${k.id}">
            <td><strong>${escapeHtml(k.navn)}</strong>${k.paaHold ? '' : `<div class="am-lille">${k.arrangement_id ? 'Ikke tilmeldt mere' : 'Står ikke på holdet mere'}</div>`}</td>
            <td data-navn="For">${escapeHtml(k.hold_navn)}<div class="am-lille">${k.arrangement_id ? 'Arrangement' : escapeHtml(k.saeson)}</div></td>
            <td data-navn="Tekst" class="am-tal">${escapeHtml(k.tekst)}</td>
            <td data-navn="Pris" class="bt-tal am-tal">${kr(k.pris)}${k.rabat ? `<div class="am-lille">${kr(k.fuld_pris)} − ${kr(k.rabat)} rabat</div>` : ''}</td>
            <td data-navn="Status">${status}</td>
            <td class="bt-knapper">${knapper}</td>
        </tr>`;
}

async function klik(e) {
    const knap = e.target.closest('[data-goer]');
    const r = e.target.closest('[data-krav]');
    if (!knap || !r || gemmer) return;
    const k = data.krav.find(x => x.id === Number(r.dataset.krav));
    if (!k) return;
    const hvad = knap.dataset.goer;
    if (hvad === 'ryk') return ryk([k.medlem_id]);
    if (hvad === 'fortryd' && !await confirmDialog(`Fortryd betalingen fra ${k.navn}?`, k.tilbage ? `Der er ikke noget at betale tilbage for ${k.hold_navn}.` : `${k.hold_navn} står igen som ikke betalt.`, { okText: 'Fortryd betalingen' })) return;
    if (hvad === 'slet' && !await confirmDialog(`Fjern kravet til ${k.navn}?`, `${k.hold_navn} (${kr(k.rest)}) fjernes fra listen. Brug det, når medlemmet blev sat på holdet ved en fejl.`, { okText: 'Fjern' })) return;
    gemmer = true;
    try {
        if (hvad === 'betalt') await api.markerBetalt(k.id, data.idag, r.querySelector('.bt-maade').value);
        if (hvad === 'fortryd') await api.fortrydBetalt(k.id);
        if (hvad === 'tilbage') await api.markerTilbagebetalt(k.id);
        if (hvad === 'ikketilbage') await api.fortrydTilbagebetalt(k.id);
        if (hvad === 'slet') await api.sletBetalingskrav(k.id);
        AdminUI.kvittering(hvad === 'betalt' ? `${k.navn} er markeret som betalt` : hvad === 'fortryd' ? 'Betalingen er fortrudt' : hvad === 'tilbage' ? `${kr(k.tilbage)} er markeret som betalt tilbage til ${k.navn}` : hvad === 'ikketilbage' ? 'Tilbagebetalingen er fortrudt' : 'Kravet er fjernet');
        await hent();
    } catch (err) {
        fejl('Det blev ikke gemt', err);
    } finally {
        gemmer = false;
    }
}

async function ryk(medlemmer) {
    if (!medlemmer.length || gemmer) return;
    const en = medlemmer.length === 1 ? data.krav.find(k => k.medlem_id === medlemmer[0]) : null;
    if (!await confirmDialog(en ? `Send en rykker om ${en.navn}?` : `Send rykker om ${medlemmer.length} medlemmer?`,
        'Mailen går til medlemmets egen mail og til de voksne i familien, med beløb, betalingstekst og link til MobilePay.', { okText: 'Send' })) return;
    gemmer = true;
    try {
        const svar = await api.sendRykker(medlemmer);
        AdminUI.kvittering(`${svar.sendt} ${svar.sendt === 1 ? 'rykker' : 'rykkere'} sendt${svar.uden ? `, ${svar.uden} uden mail` : ''}`);
        await hent();
    } catch (err) {
        fejl('Rykkeren blev ikke sendt', err);
    } finally {
        gemmer = false;
    }
}

async function gemNummer() {
    if (gemmer) return;
    gemmer = true;
    try {
        await api.gemMobilepayNummer(el('mobilepayForm').elements.nummer.value);
        AdminUI.kvittering('MobilePay-nummeret er gemt');
        await hent();
    } catch (err) {
        fejl('Nummeret blev ikke gemt', err);
    } finally {
        gemmer = false;
    }
}

// Filen til regnskabet: det viste, én linje pr. krav (åbner i Excel)
function gemFil() {
    const hoved = ['Betalingstekst', 'Medlem', 'Hold', 'Sæson', 'Fuld pris', 'Rabat', 'Pris', 'Betalt', 'Mangler', 'Betalt dato', 'Betalt med', 'Betalt tilbage'];
    const raekker = viste().map(k => [k.tekst, k.navn, k.hold_navn, k.saeson, k.fuld_pris, k.rabat, k.pris, k.betalt, k.rest, k.betalt_dato || '', MAADER[k.betalt_maade] || '', k.tilbagebetalt]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel([hoved, ...raekker])], { type: 'text/csv;charset=utf-8' }));
    a.download = `kontingent-${data.idag}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
