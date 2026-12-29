// Børneattester (boerneattester.html): hvem skal have en, hvem mangler, og hvornår den
// sidst er indhentet. Kun for de brugere, klubben har udpeget under Brugere. Der gemmes
// kun datoen, aldrig svaret. Serveren: backend/routes/boerneattester.js.

const api = window.BadmintonAPI;
const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const dato = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const fejl = (titel, e) => showMessage(titel, e && e.message ? e.message : String(e));

const ROLLER = { traener: 'Træner', holdleder: 'Holdleder', andet: 'Andet' };
const STATUS = {
    mangler: ['fare', 'Mangler'],
    forny: ['afventer', 'Skal fornyes'],
    snart: ['afventer', 'Fornyes snart'],
    ok: ['vundet', 'Indhentet'],
    ikke: ['neutral', 'Skal ikke have'],
    pause: ['neutral', 'Ikke på hold nu']
};
const FILTRE = [
    ['mangler', 'Mangler', ['mangler']],
    ['forny', 'Skal fornyes', ['forny', 'snart']],
    ['ok', 'Indhentet', ['ok']],
    ['andre', 'Andre', ['ikke', 'pause']],
    ['alle', 'Alle', Object.keys(STATUS)]
];

let data = null;
let filter = 'alle';
let aaben = null;      // personen i skuffen; {} = en ny

document.addEventListener('DOMContentLoaded', async () => {
    await AdminMenu.klar;
    if (!AdminMenu.adgang || !AdminMenu.maaSe('boerneattester')) return;
    el('baNy').insertAdjacentHTML('afterbegin', Ikon('plus'));
    el('baNy').addEventListener('click', () => aabn({}));
    el('baChips').addEventListener('click', (e) => {
        const k = e.target.closest('[data-filter]');
        if (k) { filter = k.dataset.filter; tegn(); }
    });
    el('baListe').addEventListener('click', (e) => {
        const r = e.target.closest('[data-nr]');
        if (r) aabn(data.personer[Number(r.dataset.nr)]);
    });
    el('baForslag').addEventListener('click', (e) => {
        const k = e.target.closest('[data-forslag]');
        if (k) aabn({ navn: data.forslag[Number(k.dataset.forslag)].navn });
    });
    el('baForm').addEventListener('submit', (e) => { e.preventDefault(); gem(); });
    el('baSlet').addEventListener('click', slet);
    el('baForny').addEventListener('change', async () => {
        try {
            await api.saetBoerneattestForny(Number(el('baForny').value));
            AdminUI.kvittering('Gemt');
        } catch (e) { fejl('Valget blev ikke gemt', e); }
        hent();
    });
    hent();
});

async function hent() {
    try {
        data = await api.getBoerneattester();
        tegn();
    } catch (e) {
        el('baListe').innerHTML = `<p class="tekst-fare">Listen kunne ikke hentes: ${escapeHtml(e.message)}</p>`;
        return;
    }
    AdminMenu.hentUdpeget();
}

function tegn() {
    const antal = (s) => data.personer.filter(p => s.includes(p.status)).length;
    const mangler = antal(['mangler']), forny = antal(['forny', 'snart']);
    el('baSum').textContent = !data.personer.length ? ''
        : [mangler && `${mangler} mangler`, forny && `${forny} skal fornyes`].filter(Boolean).join(', ') || 'Alle er på plads';
    el('baForny').value = String(data.fornyAar);
    el('baFornyTekst').textContent = data.fornyAar === 0 ? 'Personer, der mangler en attest, står stadig på listen.'
        : `Personen markeres 30 dage før.${data.mail ? ' Du får også en mail, højst en gang om måneden.' : ' Har du en mail på din bruger, og er mail sat op, får du også en mail.'}`;
    el('baForslag').innerHTML = data.forslag.length ? `
        <div class="medlem-ens"><p>Disse trænere står kun som tekst på et ungdomshold og er derfor ikke med på listen:</p>
            ${data.forslag.map((f, i) => `<div class="medlem-login"><span>${escapeHtml(f.navn)} <span class="am-lille">${escapeHtml(f.hold.join(', '))}</span></span>
                <button type="button" class="btn-secondary btn-sm" data-forslag="${i}">Tilføj</button></div>`).join('')}</div>` : '';

    const af = (id) => FILTRE.find(f => f[0] === id)[2];
    if (!antal(af(filter))) filter = 'alle';
    el('baChips').innerHTML = data.personer.length ? FILTRE.filter(([id, , s]) => id === 'alle' || antal(s))
        .map(([id, tekst, s]) => `<button type="button" class="am-chip" data-filter="${id}" aria-pressed="${id === filter}">${tekst} <span>${antal(s)}</span></button>`).join('') : '';
    if (!data.personer.length) {
        el('baListe').innerHTML = `<p>Der er ingen på listen endnu.</p>
            <p class="am-lille">Trænere kommer selv med, når de er valgt på et hold under Træningshold, og holdledere, når de er valgt under Holdleder. Personer uden bruger tilføjer du her.</p>`;
        return;
    }
    el('baListe').innerHTML = `
        <table class="am-tabel am-tabel--kort am-tabel--klik">
            <thead><tr><th>Navn</th><th>Hold</th><th>Status</th><th>Indhentet</th></tr></thead>
            <tbody>${data.personer.map((p, i) => (af(filter).includes(p.status) ? raekke(p, i) : '')).join('')}</tbody>
        </table>`;
}

function holdTekst(p) {
    if (p.id) return ROLLER[p.rolle] || '';
    return ['traener', 'holdleder'].map(r => {
        const h = p.hold.filter(x => x.rolle === r).map(x => x.navn);
        return h.length ? `${ROLLER[r]}: ${h.join(', ')}` : '';
    }).filter(Boolean).join(' · ');
}

function raekke(p, i) {
    const [slags, tekst] = STATUS[p.status];
    const under = p.status === 'pause' && p.slettes ? `Slettes ${dato(p.slettes)}`
        : ['forny', 'snart'].includes(p.status) ? `Senest ${dato(p.frist)}` : '';
    return `<tr data-nr="${i}">
        <td><button type="button" class="am-tabel__navn">${escapeHtml(p.navn)}</button>${p.brugernavn && p.brugernavn !== p.navn ? `<div class="am-lille">${escapeHtml(p.brugernavn)}</div>` : ''}</td>
        <td data-navn="Hold">${escapeHtml(holdTekst(p)) || '–'}</td>
        <td data-navn="Status"><span class="maerke maerke--${slags}">${tekst}</span>${under ? ` <span class="am-lille">${under}</span>` : ''}</td>
        <td data-navn="Indhentet" class="am-tal">${dato(p.indhentet) || '–'}</td></tr>`;
}

async function aabn(p) {
    if (!await AdminUI.skift()) return;
    aaben = p;
    const f = el('baForm').elements;
    const bruger = !!p.brugerId;
    el('baTitel').textContent = p.id || bruger ? p.navn : 'Tilføj person';
    el('baUnder').textContent = bruger ? holdTekst(p) || `Ikke på et hold lige nu.${p.slettes ? ` Datoen slettes ${dato(p.slettes)}, hvis personen ikke kommer på et hold igen.` : ''}`
        : p.id ? 'Fjern personen, når vedkommende stopper i klubben.' : 'Til trænere og hjælpere, der ikke har en bruger i systemet.';
    el('baPersonFelter').hidden = bruger;
    f.navn.value = p.navn || '';
    f.rolle.value = p.rolle || 'traener';
    f.indhentet.value = p.indhentet || '';
    f.indhentet.max = data.idag;
    el('baSkalFelt').hidden = !bruger;
    f.skal.options[0].textContent = `Følger holdene (${p.auto ? 'ja' : 'nej'})`;
    f.skal.value = p.valg === true ? 'ja' : p.valg === false ? 'nej' : 'auto';
    el('baSlet').hidden = !p.id;
    AdminUI.aabnSkuffe(el('baSkuffe'), { form: el('baForm'), vedLuk: () => { aaben = null; } });
    if (!p.id && !bruger) f.navn.focus();
}

async function gem() {
    const f = el('baForm').elements;
    const p = aaben;
    if (!p) return;
    const indhentet = f.indhentet.value || null;
    try {
        if (p.brugerId) await api.gemBoerneattest(p.brugerId, { indhentet, skal: { ja: true, nej: false, auto: null }[f.skal.value] });
        else await api.gemBoerneattestPerson(p.id || null, { navn: f.navn.value, rolle: f.rolle.value, indhentet });
        AdminUI.lukSkuffe(el('baSkuffe'));
        AdminUI.kvittering('Gemt');
        hent();
    } catch (e) { fejl('Blev ikke gemt', e); }
}

async function slet() {
    const p = aaben;
    if (!p || !await confirmDialog(`Fjern ${p.navn} fra listen?`, 'Navnet og datoen slettes.', { okText: 'Fjern', danger: true })) return;
    try {
        await api.sletBoerneattestPerson(p.id);
        AdminUI.lukSkuffe(el('baSkuffe'));
        hent();
    } catch (e) { fejl('Personen blev ikke fjernet', e); }
}
