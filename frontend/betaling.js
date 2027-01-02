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
// Fritaget for kontingent, og klubben har ikke fået penge for holdet (eller har betalt dem tilbage)
const friUdenBetaling = (k) => !!k.fritaget && k.betalt <= (k.tilbagebetalt || 0);
const kortDato = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}. ${['jan.', 'feb.', 'mar.', 'apr.', 'maj', 'juni', 'juli', 'aug.', 'sep.', 'okt.', 'nov.', 'dec.'][m - 1]}`; };
// senere: sæsonens betalingsdato er ikke nået, så der mangler ikke noget endnu
const FILTRE = [
    ['mangler', 'Mangler', (k) => k.rest > 0 && !k.senere],
    ['senere', 'Betales senere', (k) => !!k.senere],
    ['tilbage', 'Skal betales tilbage', (k) => k.tilbage > 0],
    ['betalt', 'Betalt', (k) => k.rest === 0 && !k.tilbage && !friUdenBetaling(k)],
    ['fritaget', 'Fritaget', (k) => !!k.fritaget],
    ['alle', 'Alle', () => true]
];

let data = null;
let filter = 'mangler';
let gemmer = false;
let retNummer = false;     // MobilePay-nummeret rettes: kortet er fremme, selv om der er et nummer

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
    el('betalingMaade').innerHTML = Object.entries(MAADER).map(([m, t]) => `<option value="${m}">${t}</option>`).join('');
    el('mobilepayRet').addEventListener('click', () => {
        retNummer = true;
        tegn();
        el('mobilepayForm').elements.nummer.focus();
    });
    el('betalingListe').addEventListener('click', klik);
    el('betalingFil').addEventListener('click', gemFil);
    el('regnskabKnap').addEventListener('click', aabnRegnskab);
    el('regnskabForm').addEventListener('change', regnskabAendret);
    el('regnskabForm').addEventListener('submit', (e) => { e.preventDefault(); hentRegnskabFil(); });
    el('betalingRykAlle').addEventListener('click', () => ryk([...new Set(viste().filter(k => k.rest > 0 && !k.senere && k.harMail).map(k => k.medlem_id))]));
    el('betalingsdatoKnap').addEventListener('click', aabnDato);
    el('datoForm').addEventListener('submit', (e) => { e.preventDefault(); gemDato(); });
    hent();
});

async function hent() {
    try {
        data = await api.getBetaling();
        const d = el('betalingDato');
        if (!d.value) d.value = data.idag;
        d.max = data.idag;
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
        ? (s.mangler ? `Mangler ${kr(s.mangler)} fra ${s.medlemmer} ${s.medlemmer === 1 ? 'medlem' : 'medlemmer'}` : s.senere ? `${kr(s.senere)} betales senere` : 'Alt er betalt') : '';
    // Uden nummer får medlemmerne hverken knap eller QR-kode: sig det tydeligt til kassereren
    // Nummeret skrives én gang. Bagefter er kortet væk og ligger under Mere
    el('mobilepayKort').hidden = !!data.mobilepay && !retNummer;
    el('mobilepayRet').hidden = !data.mobilepay;
    el('mobilepayMangler').hidden = !!data.mobilepay;
    el('mobilepayTekst').textContent = data.mobilepay
        ? 'Nummeret, medlemmerne betaler til fra Min side.'
        : 'Skriv klubbens erhvervsnummer til MobilePay (5 eller 6 cifre), så får medlemmerne en knap og en QR-kode med beløb og tekst udfyldt. Uden nummer ser de kun beløbet og kan ikke betale med MobilePay fra Min side.';
    el('betalingMail').hidden = data.mail || !data.krav.some(k => k.rest > 0 && !k.senere);
    el('betalingFil').hidden = !data.krav.length;
    el('regnskabKnap').hidden = !data.krav.length;
    el('betalingMere').hidden = !data.krav.length && !data.mobilepay;
    el('betalingFiltre').hidden = !data.krav.length;

    if (!data.krav.some(FILTRE.find(f => f[0] === filter)[2])) filter = 'alle';
    el('betalingChips').innerHTML = FILTRE
        .map(([id, tekst, hvem]) => [id, tekst, data.krav.filter(hvem).length])
        .filter(([id, , antal]) => id === 'alle' || antal)
        .map(([id, tekst, antal]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${tekst} <span>${antal}</span></button>`).join('');

    const liste = el('betalingListe');
    el('betalingSom').hidden = !viste().some(k => k.rest > 0);
    if (!data.krav.length) {
        el('betalingRykAlle').hidden = true;
        liste.innerHTML = `<p>Der er ingen betalinger endnu.</p>
            <p class="am-lille">Sæt en pris på holdene under <a href="traeningshold.html">Træningshold</a>. Hvert medlem med en plads på et hold med en pris kommer så på listen her.</p>`;
        return;
    }
    const v = viste();
    const kanRykkes = new Set(v.filter(k => k.rest > 0 && !k.senere && k.harMail).map(k => k.medlem_id)).size;
    el('betalingRykAlle').hidden = !data.mail || !kanRykkes;
    el('betalingRykAlle').textContent = `Send rykker til ${kanRykkes === 1 ? '1 medlem' : `${kanRykkes} medlemmer`}`;
    if (!v.length) {
        liste.innerHTML = '<p class="am-lille">Ingen betalinger passer på søgningen.</p>';
        return;
    }
    liste.innerHTML = `
        <table class="am-tabel am-tabel--kort">
            <thead><tr><th>Medlem</th><th>For</th><th>Betalingstekst</th><th class="bt-tal">Pris</th><th>Status</th><th></th></tr></thead>
            <tbody>${v.map(raekke).join('')}</tbody>
        </table>`;
}

function raekke(k) {
    const status = k.tilbage > 0
        ? `<span class="maerke maerke--afventer">Betal ${kr(k.tilbage)} tilbage</span><div class="am-lille">Betalt ${dato(k.betalt_dato)} · ${MAADER[k.betalt_maade] || ''}</div>`
        : friUdenBetaling(k) ? `<span class="maerke maerke--neutral">Fritaget</span><div class="am-lille">${Fritagelse.AARSAGER[k.fritaget] || ''}${k.tilbagebetalt ? `. ${kr(k.tilbagebetalt)} betalt tilbage ${dato(k.tilbage_dato)}` : ''}</div>`
        : k.tilbagebetalt && !k.pris ? `<span class="maerke maerke--neutral">Betalt tilbage</span><div class="am-lille">${kr(k.tilbagebetalt)} · ${dato(k.tilbage_dato)}</div>`
        : k.senere
        ? `<span class="maerke maerke--neutral">Betales senest ${kortDato(k.forfalder)}</span><div class="am-lille">${kr(k.rest)}${k.betalt ? ` · betalt ${kr(k.betalt)}` : ''}</div>`
        : k.rest > 0
        ? `<span class="maerke maerke--afventer">Mangler ${kr(k.rest)}</span>${k.betalt ? ` <span class="am-lille">betalt ${kr(k.betalt)}</span>` : ''}${k.rykket ? `<div class="am-lille">Rykket ${dato(k.rykket)}</div>` : ''}`
        : `<span class="maerke maerke--vundet">Betalt</span>${k.betalt ? `<div class="am-lille">${dato(k.betalt_dato)} · ${MAADER[k.betalt_maade] || ''}</div>` : '<div class="am-lille">Dækket af en anden betaling</div>'}${k.fritaget ? '<div class="am-lille">Fritaget, efter der blev betalt</div>' : ''}`;
    const knapper = k.tilbage > 0
        ? '<button type="button" class="btn-primary btn-sm" data-goer="tilbage">Marker betalt tilbage</button> <button type="button" class="btn-secondary btn-sm" data-goer="fortryd">Var ikke betalt</button>'
        : k.tilbagebetalt && !k.pris ? '<button type="button" class="btn-secondary btn-sm" data-goer="ikketilbage">Fortryd</button>'
        : friUdenBetaling(k) ? '<button type="button" class="btn-secondary btn-sm" data-goer="fritag">Ret</button>'
        : k.fritaget ? '<button type="button" class="btn-secondary btn-sm" data-goer="tilbage">Marker betalt tilbage</button> <button type="button" class="btn-secondary btn-sm" data-goer="fritag">Ret</button>'
        : k.rest > 0
        ? `<button type="button" class="btn-primary btn-sm" data-goer="betalt" aria-label="${escapeHtml(k.navn)} har betalt ${kr(k.rest)}">Betalt</button>
           ${data.mail && k.harMail && !k.senere ? '<button type="button" class="btn-secondary btn-sm" data-goer="ryk">Send rykker</button>' : ''}
           ${k.arrangement_id ? '' : `<button type="button" class="btn-secondary btn-sm" data-goer="fritag" aria-label="Fritag ${escapeHtml(k.navn)} for kontingent">Fritag</button>`}
           ${!k.betalt && !k.paaHold ? '<button type="button" class="btn-secondary btn-sm" data-goer="slet">Fjern</button>' : ''}`
        : (k.betalt ? '<button type="button" class="btn-secondary btn-sm" data-goer="fortryd">Fortryd</button>' : '');
    return `
        <tr data-krav="${k.id}">
            <td><strong>${escapeHtml(k.navn)}</strong>${k.paaHold ? '' : `<div class="am-lille">${k.arrangement_id ? 'Ikke tilmeldt mere' : 'Står ikke på holdet mere'}</div>`}</td>
            <td class="am-uden-navn">${escapeHtml(k.hold_navn)} <span class="am-lille bt-saeson">${k.arrangement_id ? 'Arrangement' : escapeHtml(k.saeson)}</span></td>
            <td data-navn="Tekst" class="am-tal bt-tekst">${escapeHtml(k.tekst)}</td>
            <td data-navn="Pris" class="bt-tal am-tal${k.rabat || k.fritagetKr ? '' : ' am-ikke-telefon'}">${kr(k.pris)}${k.rabat ? `<div class="am-lille">${kr(k.fuld_pris)} − ${kr(k.rabat)} rabat</div>` : ''}${k.fritagetKr ? `<div class="am-lille">${kr(k.fritagetKr)} fritaget</div>` : ''}</td>
            <td class="am-uden-navn">${status}</td>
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
    if (hvad === 'fritag') {
        if (!await AdminUI.skift()) return;
        el('fritagTitel').textContent = k.navn;
        AdminUI.aabnSkuffe(el('fritagSkuffe'));
        await Fritagelse.vis(el('fritagIndhold'), k.medlem_id, { efter: hent });
        const ny = el('fritagIndhold').querySelector('details');
        if (ny) ny.open = true;   // det er det, man trykkede på
        return;
    }
    if (hvad === 'tilbage' && k.fritaget && !await confirmDialog(`Er ${kr(k.betalt - (k.tilbagebetalt || 0))} betalt tilbage til ${k.navn}?`, `Betal først pengene tilbage. Det skrives også i filen til regnskabet.`, { okText: 'Ja, betalt tilbage' })) return;
    if (hvad === 'fortryd' && !await confirmDialog(`Fortryd betalingen fra ${k.navn}?`, `${k.tilbage ? `Der er ikke noget at betale tilbage for ${k.hold_navn}` : `${k.hold_navn} står igen som ikke betalt`}. Er betalingen allerede læst ind i regnskabet, skal den også rettes der.`, { okText: 'Fortryd betalingen' })) return;
    if (hvad === 'slet' && !await confirmDialog(`Fjern kravet til ${k.navn}?`, `${k.hold_navn} (${kr(k.rest)}) fjernes fra listen. Brug det, når medlemmet ikke skal betale, fx efter aftale eller en fejl.`, { okText: 'Fjern' })) return;
    const maade = el('betalingMaade').value;
    const dagen = el('betalingDato').value || data.idag;
    gemmer = true;
    try {
        if (hvad === 'betalt') await api.markerBetalt(k.id, dagen, maade);
        if (hvad === 'fortryd') await api.fortrydBetalt(k.id);
        if (hvad === 'tilbage') await api.markerTilbagebetalt(k.id);
        if (hvad === 'ikketilbage') await api.fortrydTilbagebetalt(k.id);
        if (hvad === 'slet') await api.sletBetalingskrav(k.id);
        // Fortryd fjerner kun den seneste indbetaling, så knappen er der også, når der var betalt noget i forvejen
        if (hvad === 'betalt') AdminUI.kvittering(`${k.navn}: ${kr(k.rest)} betalt med ${MAADER[maade]} den ${dato(dagen)}`, { fortryd: () => fortrydBetaling(k) });
        else AdminUI.kvittering(hvad === 'fortryd' ? 'Betalingen er fortrudt' : hvad === 'tilbage' ? `${kr(k.tilbage || k.betalt - (k.tilbagebetalt || 0))} er markeret som betalt tilbage til ${k.navn}` : hvad === 'ikketilbage' ? 'Tilbagebetalingen er fortrudt' : 'Kravet er fjernet');
        await hent();
    } catch (err) {
        fejl('Det blev ikke gemt', err);
    } finally {
        gemmer = false;
    }
}

// ── Betalingsdato for sæsonen ──
async function aabnDato() {
    if (!await AdminUI.skift()) return;
    el('datoFelter').innerHTML = data.betalingsdatoer.map((b, i) => `
        <label class="am-felt">Sæson ${escapeHtml(b.saeson)}${i ? ' (næste sæson)' : ''}
            <input type="date" name="dato" data-saeson="${escapeHtml(b.saeson)}" value="${b.dato || ''}" min="${b.dato && b.dato < data.idag ? b.dato : data.idag}"></label>`).join('');
    AdminUI.aabnSkuffe(el('datoSkuffe'), { form: el('datoForm') });
}

async function gemDato() {
    if (gemmer) return;
    gemmer = true;
    try {
        for (const felt of el('datoFelter').querySelectorAll('[name=dato]')) {
            const foer = (data.betalingsdatoer.find(b => b.saeson === felt.dataset.saeson) || {}).dato || '';
            if (felt.value !== foer) await api.gemBetalingsdato(felt.dataset.saeson, felt.value);
        }
        AdminUI.lukSkuffe(el('datoSkuffe'));
        AdminUI.kvittering('Betalingsdatoen er gemt');
        await hent();
    } catch (err) {
        fejl('Datoen blev ikke gemt', err);
    } finally {
        gemmer = false;
    }
}

// Fra knappen "Fortryd" lige efter et tryk på Betalt
async function fortrydBetaling(k) {
    try {
        await api.fortrydBetalt(k.id);
        AdminUI.kvittering('Betalingen er fortrudt');
        await hent();
    } catch (err) {
        fejl('Betalingen blev ikke fortrudt', err);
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
        // Mange rykkere sendes i baggrunden: siden venter ikke, og listen hentes igen lidt efter
        if (svar.sendes) {
            AdminUI.kvittering(`${svar.sendes} rykkere bliver sendt nu. Det tager et par minutter${svar.uden ? `. ${svar.uden} har ingen mail` : ''}`);
            setTimeout(() => { if (!gemmer) hent().catch(() => {}); }, 30000);
        } else AdminUI.kvittering(`${svar.sendt} ${svar.sendt === 1 ? 'rykker' : 'rykkere'} sendt${svar.uden ? `, ${svar.uden} uden mail` : ''}`);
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
        retNummer = false;
        AdminUI.kvittering('MobilePay-nummeret er gemt');
        await hent();
    } catch (err) {
        fejl('Nummeret blev ikke gemt', err);
    } finally {
        gemmer = false;
    }
}

// Listen som fil: det viste, én linje pr. krav (åbner i Excel)
function gemFil() {
    const hoved = ['Betalingstekst', 'Medlem', 'Hold', 'Sæson', 'Fuld pris', 'Rabat', 'Pris', 'Betalt', 'Mangler', 'Betalt dato', 'Betalt med', 'Betalt tilbage', 'Fritaget'];
    const raekker = viste().map(k => [k.tekst, k.navn, k.hold_navn, k.saeson, k.fuld_pris, k.rabat, k.pris, k.betalt, k.rest, k.betalt_dato || '', MAADER[k.betalt_maade] || '', k.tilbagebetalt, k.fritaget ? Fritagelse.AARSAGER[k.fritaget] : '']);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel([hoved, ...raekker])], { type: 'text/csv;charset=utf-8' }));
    a.download = `kontingent-${data.idag}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Fil til regnskabet: pengene ind i en periode, som regnskabsprogrammet kan læse ──

const HJAELP = {
    dinero: 'I Dinero: Bogføring → Kassekladde → Importer fil → Importer CSV fil. Det kræver Dinero Pro eller Total.',
    economic: 'I e-conomic: læs filen ind i kassekladden, og vælg typen "Finansbilag" for alle linjer.',
    billy: 'I Billy: Bogføring → Kassekladde → Mere → Importér.',
    excel: 'En liste med navn, hold og dato, som åbner i Excel.'
};
let regnskab = null;       // { fra, til, poster }
let regnskabNr = 0;        // kun det seneste svar vises

async function aabnRegnskab() {
    if (!await AdminUI.skift()) return;
    AdminUI.aabnSkuffe(el('regnskabSkuffe'));
    const f = el('regnskabForm').elements;
    try { f.program.value = localStorage.getItem('regnskabProgram') || 'dinero'; } catch { /* uden lager: Dinero */ }
    if (!f.program.value) f.program.value = 'dinero';
    await regnskabAendret({ target: f.periode }, true);
}

async function regnskabAendret(e, foerste) {
    const f = el('regnskabForm').elements;
    if (e.target === f.fra || e.target === f.til) f.periode.value = 'egen';
    else if (e.target === f.periode && f.periode.value !== 'egen') {
        const p = RegnskabFil.periode(f.periode.value, data.idag);
        f.fra.value = p.fra;
        f.til.value = p.til;
    }
    el('regnskabHjaelp').textContent = HJAELP[f.program.value];
    el('regnskabKonti').hidden = f.program.value === 'excel';
    if (![f.periode, f.fra, f.til].includes(e.target)) return;

    const nr = ++regnskabNr;
    const { value: fra } = f.fra, { value: til } = f.til;
    regnskab = null;
    el('regnskabHent').disabled = true;
    if (!fra || !til || fra > til) { el('regnskabSum').textContent = 'Første dag skal ligge før sidste dag.'; return; }
    el('regnskabSum').textContent = 'Henter …';
    try {
        const svar = await api.getRegnskab(fra, til);
        if (nr !== regnskabNr) return;
        regnskab = { fra, til, poster: svar.poster };
        if (foerste) for (const k of ['indtaegt', 'mobilepay', 'bank', 'kontant']) f[k].value = svar.konti[k] || '';
        const n = svar.poster.length;
        el('regnskabSum').textContent = n ? `${n} ${n === 1 ? 'betaling' : 'betalinger'}, i alt ${kr(svar.poster.reduce((s, p) => s + p.beloeb, 0))}` : 'Der er ingen betalinger i perioden.';
        el('regnskabHent').disabled = !n;
    } catch (err) {
        if (nr === regnskabNr) el('regnskabSum').textContent = `Betalingerne kunne ikke hentes: ${err.message}`;
    }
}

async function hentRegnskabFil() {
    if (!regnskab || !regnskab.poster.length || gemmer) return;
    const f = el('regnskabForm').elements;
    const program = f.program.value;
    const { fra, til, poster } = regnskab;
    let konti = {};
    gemmer = true;
    try {
        if (program !== 'excel') {
            if (!/^[1-9]\d*$/.test(f.bilag.value.trim())) throw new Error('Første bilagsnummer skal være et helt tal');
            konti = (await api.gemRegnskabKonti({ indtaegt: f.indtaegt.value, mobilepay: f.mobilepay.value, bank: f.bank.value, kontant: f.kontant.value })).konti;
        }
        try { localStorage.setItem('regnskabProgram', program); } catch { /* huskes ikke */ }
        const fil = RegnskabFil.lav(program, poster, konti, f.bilag.value.trim());
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([fil.indhold], { type: fil.type }));
        a.download = `betalinger-${program}-${fra}-til-${til}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        AdminUI.kvittering('Filen er hentet');
    } catch (err) {
        fejl('Filen blev ikke lavet', err);
    } finally {
        gemmer = false;
    }
}
