// Arrangementer (arrangementer.html): sommerlejr, juleafslutning, klubmesterskab og
// andet med tilmelding. Klubben opretter dem her og ser deltagerne; familierne
// melder sig til på Min side. Klubstyring, slået til pr. klub i super-admin.
// Serveren: backend/routes/arrangementer.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
const dato = (iso) => { const [aar, md, dag] = iso.split('-').map(Number); return `${dag}.${md}.${aar}`; };
const kl = (t) => t.replace(':', '.');
const antalTekst = (n, en, flere) => `${n} ${n === 1 ? en : flere}`;
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

const FELTER = ['navn', 'start', 'start_kl', 'slut', 'slut_kl', 'sted', 'tekst', 'frist', 'pladser', 'alder_min', 'alder_max', 'pris', 'spoergsmaal'];
let data = { arrangementer: [] };
let medlemmer = null;   // hentes første gang deltagerne åbnes
let forbi = false;      // viser de tidligere?
let aaben = null;       // id på arrangementet i en skuffe, eller 'ny'
let retter = null;      // medlem_id på deltageren, hvis valg rettes
let gemmer = false;

const nu = () => data.arrangementer.find(a => a.id === aaben);

function hvornaar(a) {
    const fra = `${dato(a.start)}${a.start_kl ? ` kl. ${kl(a.start_kl)}` : ''}`;
    if (a.slut === a.start) return a.slut_kl ? `${fra}–${kl(a.slut_kl)}` : fra;
    return `${fra} til ${dato(a.slut)}${a.slut_kl ? ` kl. ${kl(a.slut_kl)}` : ''}`;
}

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('arrangementer')) return;
    el('arrNy').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('arrNy').addEventListener('click', () => aabn('ny'));
    el('arrChips').addEventListener('click', (e) => {
        const k = e.target.closest('[data-forbi]');
        if (k) { forbi = k.dataset.forbi === '1'; tegn(); }
    });
    el('arrListe').addEventListener('click', (e) => {
        const k = e.target.closest('[data-goer]');
        if (!k) return;
        const id = Number(k.closest('[data-arr]').dataset.arr);
        ({ ret: aabn, deltagere: aabnDeltagere, mail: aabnMail, link: kopierLink, inviter })[k.dataset.goer](id);
    });
    el('arrForm').addEventListener('submit', (e) => { e.preventDefault(); gem(); });
    el('arrAflys').addEventListener('click', aflys);
    el('arrSlet').addEventListener('click', slet);
    el('deltagerSoeg').addEventListener('input', tegnForslag);
    el('deltagerForslag').addEventListener('click', (e) => {
        const k = e.target.closest('[data-medlem]');
        if (k) deltagerKald(() => api.tilfoejDeltager(aaben, Number(k.dataset.medlem)), (svar) => {
            el('deltagerSoeg').value = '';
            return svar.status === 'plads' ? 'Deltageren er sat på' : 'Der er fuldt: sat på ventelisten';
        });
    });
    el('deltagerListe').addEventListener('click', deltagerKlik);
    el('deltagerListe').addEventListener('submit', gemValg);
    el('deltagerFil').addEventListener('click', gemFil);
    el('arrMailForm').addEventListener('submit', (e) => { e.preventDefault(); sendMail(); });
    hent();
});

async function hent() {
    try {
        data = await api.getArrangementer();
        tegn();
    } catch (e) {
        el('arrListe').innerHTML = `<p class="tekst-fare">Arrangementerne kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
    }
}

function tegn() {
    const kommende = data.arrangementer.filter(a => !a.forbi);
    const gamle = data.arrangementer.filter(a => a.forbi).reverse();
    if (!gamle.length) forbi = false;
    el('arrChips').innerHTML = gamle.length ? [[0, 'Kommende', kommende.length], [1, 'Tidligere', gamle.length]]
        .map(([id, t, n]) => `<button type="button" class="am-chip" data-forbi="${id}" aria-pressed="${!!id === forbi}">${t} <span>${n}</span></button>`).join('') : '';
    if (!data.arrangementer.length) {
        el('arrListe').innerHTML = `<div class="am-kort"><p>Der er ingen arrangementer endnu.</p>
            <p class="am-lille">Tryk på <strong>Nyt arrangement</strong>. Når det er åbent for tilmelding, kan medlemmerne se det og melde sig til på Min side.</p></div>`;
        return;
    }
    el('arrListe').innerHTML = (forbi ? gamle : kommende).map(kort).join('') || '<p class="am-lille">Ingen kommende arrangementer.</p>';
}

function kort(a) {
    const n = a.deltagere.length;
    const maerke = a.aflyst ? '<span class="maerke maerke--afventer">Aflyst</span>'
        : a.forbi ? '' : !a.aaben ? '<span class="maerke maerke--neutral">Ikke vist på Min side</span>'
            : a.kan ? '' : '<span class="maerke maerke--neutral">Fristen er gået</span>';
    const mangler = a.deltagere.filter(t => t.mangler > 0).length;
    const mere = [
        data.mail && a.kan && AdminMenu.maaSe('medlemmer') && ['inviter', 'Inviter på mail', 'Til alle, udvalgte hold eller enkelte medlemmer'],
        a.aaben && !a.aflyst && !a.forbi && ['link', 'Kopiér link', 'Til Facebook eller klubbens hjemmeside'],
        data.mail && n + a.venteliste.length > 0 && ['mail', 'Skriv til de tilmeldte', 'Praktisk besked på mail']
    ].filter(Boolean);
    return `
        <section class="am-kort th-hold" data-arr="${a.id}">
            <h3>${escapeHtml(a.navn)}</h3>
            <p class="am-lille">${hvornaar(a)}${a.sted ? `<br>${escapeHtml(a.sted)}` : ''}${a.forbi || a.aflyst ? '' : `<br>Frist ${dato(a.frist)}`}${a.alderTekst ? `<br>${a.alderTekst}` : ''}${data.medBetaling ? `<br>${a.pris ? kr(a.pris) : 'Gratis'}` : ''}</p>
            ${a.pladser ? `<div class="th-bar"><i style="width:${Math.min(100, Math.round(100 * n / a.pladser))}%"></i></div>` : ''}
            <p class="th-pladser"><strong>${a.pladser ? `${n} af ${a.pladser} pladser` : antalTekst(n, 'deltager', 'deltagere')}</strong>${a.venteliste.length ? ` <span class="maerke maerke--afventer">Venteliste ${a.venteliste.length}</span>` : ''} ${maerke}</p>
            ${mangler ? `<p class="am-lille">${mangler} mangler at betale</p>` : ''}
            <div class="am-knaprad">
                <button type="button" class="btn-secondary btn-sm" data-goer="deltagere">Deltagere</button>
                ${a.aflyst ? '' : '<button type="button" class="btn-secondary btn-sm" data-goer="ret">Ret</button>'}
                ${mere.length ? `<details class="am-mere"><summary class="btn-secondary btn-sm">Mere</summary><div class="am-mere__liste">${mere.map(([goer, t, s]) => `<button type="button" data-goer="${goer}">${t}<small>${s}</small></button>`).join('')}</div></details>` : ''}
            </div>
        </section>`;
}

// Arrangementets egen side: kan læses uden login, og "Tilmeld" fører til Min side
async function kopierLink(id) {
    const adr = `${location.origin}/arrangement/${id}`;
    try { await navigator.clipboard.writeText(adr); AdminUI.kvittering('Linket er kopieret'); } catch { showMessage('Kopiér linket', adr); }
}

// Mail om arrangementet til alle, udvalgte hold eller medlemmer (js/medlem-mail.js).
// Teksten er et forslag, som klubben kan rette, før den sendes.
async function inviter(id) {
    const a = data.arrangementer.find(x => x.id === id);
    if (!a) return;
    const klub = ((await api.getMode().catch(() => null)) || {}).klub || 'Klubben';
    const fakta = [`Hvornår: ${hvornaar(a)}`, a.sted && `Hvor: ${a.sted}`, a.alderTekst && `Alder: ${a.alderTekst}`,
        data.medBetaling && `Pris: ${a.pris ? kr(a.pris) : 'Gratis'}`, `Tilmelding senest: ${dato(a.frist)}`].filter(Boolean).join('\n');
    MedlemMail.aabn({
        titel: 'Inviter på mail', emne: `Tilmelding til ${a.navn}`,
        tekst: `Hej\n\nDer er åbent for tilmelding til ${a.navn}.\n\n${fakta}\n\nLæs mere, og tilmeld jer her:\n${location.origin}/arrangement/${id}\n\nVenlig hilsen\n${klub}`
    });
}

// ── Skuffen: ét arrangement ──

async function aabn(id) {
    if (!await AdminUI.skift()) return;
    aaben = id;
    const a = id === 'ny' ? null : nu();
    if (!a && id !== 'ny') return;
    const f = el('arrForm').elements;
    el('arrForm').reset();
    el('arrTitel').textContent = a ? a.navn : 'Nyt arrangement';
    for (const n of FELTER) f[n].value = a && a[n] != null ? a[n] : '';
    if (a && a.slut === a.start) f.slut.value = '';
    if (a && !a.pris) f.pris.value = '';
    f.raekker.value = a ? a.raekker.join('\n') : '';
    f.flere_raekker.checked = !!(a && a.flere_raekker);
    f.aaben.checked = a ? a.aaben : true;
    el('arrPrisFelt').hidden = !data.medBetaling;
    const tilmeldte = a ? a.deltagere.length + a.venteliste.length : 0;
    el('arrAflys').hidden = !a || !tilmeldte || a.forbi;
    el('arrSlet').hidden = !a || !!tilmeldte;
    // Er der noget i det foldede afsnit, skal man kunne se det
    el('arrFlere').open = !!a && !!(a.alder_min != null || a.alder_max != null || a.raekker.length || a.spoergsmaal);
    AdminUI.aabnSkuffe(el('arrSkuffe'), { form: el('arrForm'), vedLuk: () => { aaben = null; } });
    if (!a) f.navn.focus();
}

// Ét kald ad gangen; skuffen lukkes, når det er gemt
async function goer(titel, fn, kvittering, skuffe) {
    if (gemmer) return;
    gemmer = true;
    try {
        const svar = await fn();
        if (skuffe) AdminUI.lukSkuffe(el(skuffe));
        AdminUI.kvittering(typeof kvittering === 'function' ? kvittering(svar) : kvittering);
        await hent();
    } catch (e) {
        fejl(titel, e);
    } finally {
        gemmer = false;
    }
}

function gem() {
    const f = el('arrForm').elements;
    const a = Object.fromEntries(FELTER.map(n => [n, f[n].value.trim()]));
    a.raekker = f.raekker.value;
    a.flere_raekker = f.flere_raekker.checked;
    a.aaben = f.aaben.checked;
    const id = aaben === 'ny' ? null : aaben;
    goer('Arrangementet blev ikke gemt', () => api.gemArrangement(id, a), 'Gemt', 'arrSkuffe');
}

async function aflys() {
    const a = nu();
    if (!a) return;
    const betalt = a.deltagere.reduce((s, t) => s + t.betalt, 0);
    if (!await confirmDialog(`Aflys ${a.navn}?`,
        `Det kan ikke fortrydes. De tilmeldte ser på Min side, at det er aflyst${data.mail ? ', men får ikke selv en mail: skriv til dem under Mail' : ''}.${betalt ? ` ${kr(betalt)} er betalt og skal betales tilbage. Listen står under Betaling.` : ''}`,
        { okText: 'Aflys', danger: true })) return;
    goer('Arrangementet blev ikke aflyst', () => api.aflysArrangement(a.id), 'Arrangementet er aflyst', 'arrSkuffe');
}

async function slet() {
    const a = nu();
    if (!a || !await confirmDialog(`Slet ${a.navn}?`, 'Det kan ikke hentes tilbage.', { okText: 'Slet', danger: true })) return;
    goer('Arrangementet blev ikke slettet', () => api.sletArrangement(a.id), 'Slettet', 'arrSkuffe');
}

// ── Skuffen: deltagerne ──

async function aabnDeltagere(id) {
    if (!await AdminUI.skift()) return;
    aaben = id;
    retter = null;
    el('deltagerSoeg').value = '';
    tegnDeltagere();
    AdminUI.aabnSkuffe(el('deltagerSkuffe'), { vedLuk: () => { aaben = null; } });
    if (!medlemmer) {
        try { medlemmer = await api.getArrangementMedlemmer(); } catch (e) { fejl('Medlemmerne kunne ikke hentes', e); }
    }
    tegnForslag();
}

function tegnForslag() {
    const a = nu();
    const soeg = el('deltagerSoeg').value.trim().toLowerCase();
    if (!a || !medlemmer || soeg.length < 2) { el('deltagerForslag').innerHTML = ''; return; }
    const paa = new Set([...a.deltagere, ...a.venteliste].map(t => t.medlem_id));
    const hit = medlemmer.filter(m => !paa.has(m.id) && m.navn.toLowerCase().includes(soeg)).slice(0, 8);
    el('deltagerForslag').innerHTML = hit.map(m => `<button type="button" class="am-chip" data-medlem="${m.id}">${escapeHtml(m.navn)}</button>`).join('')
        || '<span class="am-lille">Ingen medlemmer passer på søgningen.</span>';
}

function tegnDeltagere() {
    const a = nu();
    if (!a) return;
    el('deltagerTitel').textContent = a.navn;
    // Hvor mange har valgt hver række?
    const valg = a.raekker.map(r => `${r} ${a.deltagere.filter(t => t.raekker.includes(r)).length}`).join(' · ');
    el('deltagerUnder').textContent = [a.pladser ? `${a.deltagere.length} af ${a.pladser} pladser` : antalTekst(a.deltagere.length, 'deltager', 'deltagere'), valg].filter(Boolean).join(' · ');
    el('deltagerTilfoej').hidden = a.aflyst || a.forbi;
    el('deltagerFil').hidden = !a.deltagere.length && !a.venteliste.length;
    const afsnit = (titel, liste) => (liste.length ? `<h3 class="skuffe__afsnit">${titel}</h3><table class="am-tabel"><tbody>${liste.map(t => deltager(a, t)).join('')}</tbody></table>` : '');
    el('deltagerListe').innerHTML = afsnit('Deltagere', a.deltagere) + afsnit('Venteliste', a.venteliste)
        || '<p class="am-lille">Ingen er tilmeldt endnu.</p>';
}

function deltager(a, t) {
    const venter = t.status !== 'plads';
    const linjer = [t.raekker.join(', '), t.svar, t.kontakt ? `${t.kontakt.navn} ${t.kontakt.telefon.replace(/ /g, '\u00a0')}`.trim() : ''].filter(Boolean).map(escapeHtml);
    const betaling = t.mangler > 0 ? `<span class="maerke maerke--afventer">Mangler ${kr(t.mangler)}</span>` : t.betalt > 0 && !a.aflyst ? '<span class="maerke maerke--vundet">Betalt</span>' : '';
    const kanRettes = (a.raekker.length || a.spoergsmaal) && !a.aflyst;
    return `
        <tr data-medlem="${t.medlem_id}">
            <td><strong>${escapeHtml(t.navn)}</strong>${t.alder != null && t.alder < 18 ? ` <span class="am-lille">${t.alder} år</span>` : ''} ${betaling}${t.udmeldt ? ' <span class="maerke maerke--neutral">Meldt ud</span>' : ''}
                ${linjer.length ? `<div class="am-lille">${linjer.join('<br>')}</div>` : ''}
                ${retter === t.medlem_id ? valgForm(a, t) : ''}</td>
            <td class="th-knapper">${a.aflyst || retter === t.medlem_id ? '' : `${venter ? '<button type="button" class="btn-primary btn-sm" data-goer="plads">Giv plads</button> ' : ''}${kanRettes ? '<button type="button" class="btn-secondary btn-sm" data-goer="ret">Ret</button> ' : ''}<button type="button" class="btn-secondary btn-sm" data-goer="af">Tag af</button>`}</td>
        </tr>`;
}

function valgForm(a, t) {
    return `<form data-valg>
        ${a.raekker.length ? `<div class="th-traenere">${a.raekker.map(r => `<label class="th-traener"><input type="${a.flere_raekker ? 'checkbox' : 'radio'}" name="raekke" value="${escapeHtml(r)}"${t.raekker.includes(r) ? ' checked' : ''}> ${escapeHtml(r)}</label>`).join('')}</div>` : ''}
        ${a.spoergsmaal ? `<label class="am-felt">${escapeHtml(a.spoergsmaal)}<input type="text" name="svar" maxlength="200" value="${escapeHtml(t.svar)}"></label>` : ''}
        <div class="am-knaprad"><button type="submit" class="btn-primary btn-sm">Gem</button> <button type="button" class="btn-secondary btn-sm" data-goer="fortryd">Fortryd</button></div></form>`;
}

async function deltagerKald(fn, kvittering) {
    await goer('Det blev ikke gemt', fn, kvittering);
    tegnDeltagere();
    tegnForslag();
}

async function deltagerKlik(e) {
    const k = e.target.closest('[data-goer]');
    const a = nu();
    if (!k || !a) return;
    const id = Number(k.closest('[data-medlem]').dataset.medlem);
    const t = [...a.deltagere, ...a.venteliste].find(x => x.medlem_id === id);
    const hvad = k.dataset.goer;
    if (hvad === 'ret' || hvad === 'fortryd') { retter = hvad === 'ret' ? id : null; return tegnDeltagere(); }
    if (hvad === 'plads') return deltagerKald(() => api.retDeltager(a.id, id, { status: 'plads' }), `${t.navn} har fået en plads`);
    const penge = t.betalt > 0 ? ` ${kr(t.betalt)} er betalt og skal betales tilbage. Det står under Betaling.` : t.mangler > 0 ? ' Betalingen bortfalder.' : '';
    if (!await confirmDialog(`Tag ${t.navn} af ${a.navn}?`, `${t.status === 'plads' ? 'Pladsen bliver ledig.' : 'Ventelisten rykker op.'}${penge}`, { okText: 'Tag af' })) return;
    deltagerKald(() => api.sletDeltager(a.id, id), `${t.navn} er taget af`);
}

function gemValg(e) {
    if (!e.target.matches('[data-valg]')) return;
    e.preventDefault();
    const id = Number(e.target.closest('[data-medlem]').dataset.medlem);
    const valg = { raekker: [...e.target.querySelectorAll('[name="raekke"]:checked')].map(i => i.value), svar: e.target.elements.svar ? e.target.elements.svar.value : '' };
    deltagerKald(async () => { await api.retDeltager(aaben, id, valg); retter = null; }, 'Gemt');
}

// Deltagerlisten som fil (åbner i Excel)
function gemFil() {
    const a = nu();
    if (!a) return;
    const hoved = ['Navn', 'Alder', 'Status', ...(a.raekker.length ? ['Valgt'] : []), ...(a.spoergsmaal ? [a.spoergsmaal] : []), 'Kontakt', 'Telefon', ...(data.medBetaling && a.pris ? ['Betalt', 'Mangler'] : [])];
    const raekker = [...a.deltagere, ...a.venteliste].map(t => [t.navn, t.alder == null ? '' : t.alder, t.status === 'plads' ? 'Plads' : 'Venteliste',
        ...(a.raekker.length ? [t.raekker.join(', ')] : []), ...(a.spoergsmaal ? [t.svar] : []),
        t.kontakt ? t.kontakt.navn : '', t.kontakt ? t.kontakt.telefon : '', ...(data.medBetaling && a.pris ? [t.betalt, t.mangler] : [])]);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([MedlemFil.skrivTabel([hoved, ...raekker])], { type: 'text/csv;charset=utf-8' }));
    link.download = `deltagere-${a.navn.toLowerCase().replace(/[^a-z0-9æøå]+/g, '-')}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ── Skuffen: mail til deltagerne ──

async function aabnMail(id) {
    if (!await AdminUI.skift()) return;
    aaben = id;
    const a = nu();
    if (!a) return;
    el('arrMailForm').reset();
    el('arrMailTitel').textContent = `Mail til ${a.navn}`;
    el('arrMailTekst').textContent = `Mailen går til deltagernes egen mail og de voksne i familien. ${data.svarTil || data.afsender ? `Svar går til ${data.svarTil || data.afsender}.` : 'Den kan ikke besvares, før klubben har en svaradresse. Den skrives under Mail på et træningshold.'}`;
    el('arrMailVenteliste').hidden = !a.venteliste.length;
    if (a.aflyst) el('arrMailForm').elements.emne.value = `${a.navn} er aflyst`;
    // Er alle på venteliste, er det dem, der skrives til
    el('arrMailForm').elements.venteliste.checked = a.aflyst || !a.deltagere.length;
    AdminUI.aabnSkuffe(el('arrMailSkuffe'), { form: el('arrMailForm'), felter: ['emne', 'tekst'], vedLuk: () => { aaben = null; } });
}

async function sendMail() {
    const a = nu();
    const f = el('arrMailForm').elements;
    if (!a || !await confirmDialog('Send mailen?', `Den går til ${f.venteliste.checked ? 'deltagerne og ventelisten' : 'deltagerne'} i ${a.navn}.`, { okText: 'Send' })) return;
    goer('Mailen blev ikke sendt', () => api.sendArrangementMail(a.id, { emne: f.emne.value, tekst: f.tekst.value, venteliste: f.venteliste.checked }),
        (svar) => `Mailen er sendt til ${antalTekst(svar.sendt, 'adresse', 'adresser')}${svar.fejlet ? `, ${svar.fejlet} fejlede` : ''}${svar.uden ? `. ${svar.uden} har ingen mail` : ''}`, 'arrMailSkuffe');
}
