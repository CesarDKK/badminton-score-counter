// Min side (minside.html): medlemmer og forældre logger selv ind på klubbens
// adresse, ser deres egen familie, opretter børn eller sig selv, melder til hold
// og inviterer den anden forælder. Serveren: backend/routes/minside.js.
//
// Eget login (ikke klub-admin): tokenet ligger for sig i localStorage, og siden
// bruger ikke js/api.js, som hører til admin, tablets og TV.

const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
const el = (id) => document.getElementById(id);
const NOEGLE = 'minsideToken';

let data = null;        // svaret fra GET /api/minside
let venter = false;
let kodeMail = '';      // mailen, koden er sendt til
let kodeFormaal = 'opret';
let aabentMedlem = null;   // { id, hvad: 'hold' | 'ret' }

const laesToken = () => { try { return localStorage.getItem(NOEGLE); } catch { return null; } };
const gemToken = (t) => { try { t ? localStorage.setItem(NOEGLE, t) : localStorage.removeItem(NOEGLE); } catch { /* privat fane: gælder til siden lukkes */ } tokenNu = t; };
let tokenNu = laesToken();

async function kald(sti, method = 'GET', body) {
    let svar;
    try {
        svar = await fetch('/api/minside' + sti, {
            method, cache: 'no-store',
            headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(tokenNu ? { Authorization: 'Bearer ' + tokenNu } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
    } catch {
        throw new Error('Der er ingen forbindelse lige nu. Prøv igen.');
    }
    const json = await svar.json().catch(() => ({}));
    if (svar.status === 401 && json.loginKraeves) {
        gemToken(null);
        visLogin('Du er logget ud. Log ind igen.');
        throw Object.assign(new Error('Log ind igen'), { stille: true });
    }
    if (!svar.ok) throw new Error(json.error || 'Noget gik galt. Prøv igen.');
    return json;
}

const navn = (m) => `${m.fornavn} ${m.efternavn}`.trim();
const dato = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const kr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr.`;
function status(tekst, fejl = false) {
    const s = el('msStatus');
    s.hidden = !tekst;
    s.textContent = tekst || '';
    s.classList.toggle('ms-status--fejl', !!fejl);
}
const visFejl = (e) => { if (!e.stille) status(e.message, true); };

// Ét tryk ad gangen: knapperne svarer ikke, mens et kald er undervejs
async function goer(fn) {
    if (venter) return;
    venter = true;
    document.body.classList.add('ms-venter');
    try { await fn(); } catch (e) { visFejl(e); } finally { venter = false; document.body.classList.remove('ms-venter'); }
}

const DELE = ['msLogin', 'msKode', 'msProfil', 'msInde'];
function visDel(id) {
    for (const d of DELE) el(d).hidden = d !== id;
    el('msLogud').hidden = !tokenNu;
    window.scrollTo(0, 0);
}

function visLogin(besked) {
    visDel('msLogin');
    status(besked || '');
}

function visKode(formaal) {
    kodeFormaal = formaal;
    el('msKodeTitel').textContent = formaal === 'glemt' ? 'Glemt adgangskode' : 'Opret login';
    el('msKodeTekst').textContent = formaal === 'glemt'
        ? 'Skriv din mail, så sender vi en kode. Med den vælger du en ny adgangskode.'
        : 'Skriv din mail, så sender vi en kode, der viser, at mailen er din. Har klubben din mail i forvejen, så brug den: så kommer du direkte ind til din familie.';
    el('msKodeForm1').hidden = false;
    el('msKodeForm2').hidden = true;
    el('msKodeForm1').elements.mail.value = el('msLoginForm').elements.mail.value;
    visDel('msKode');
    status('');
}

document.addEventListener('DOMContentLoaded', async () => {
    try {
        const mode = await (await fetch('/api/mode', { cache: 'no-store' })).json();
        el('msKlub').textContent = mode.klub || '';
        if (mode.klub) document.title = `Min side · ${mode.klub}`;
        if (!(mode.klubstyring || []).includes('minside')) {
            status('Klubben bruger ikke Min side.', true);
            return;
        }
        // Uden mail på serveren kan en mail ikke bekræftes: så er oprettelse og glemt adgangskode lukket
        const st = await (await fetch('/api/minside/status', { cache: 'no-store' })).json();
        el('msLoginLinks').hidden = !st.mail;
        // Google og Microsoft bekræfter selv mailen, så dem kan man oprette sig med uden mail på serveren
        const ekstern = (mode.eksternLogin || []).filter(u => window.EksternLogin.NAVNE[u]);
        window.EksternLogin.knapper(el('msEkstern'), ekstern, 'minside', (t) => status(t, true));
        el('msUdenMail').hidden = !!st.mail;
        el('msUdenMail').textContent = ekstern.length
            ? 'Har du ikke et login endnu, kan du oprette dig med knappen ovenfor. Brug den mail, klubben kender dig på.'
            : 'Der kan ikke oprettes login endnu. Klubben åbner for det snart.';
    } catch {
        status('Der er ingen forbindelse lige nu. Prøv igen.', true);
        return;
    }

    document.addEventListener('click', (e) => {
        const v = e.target.closest('[data-vis]');
        if (v) return v.dataset.vis === 'login' ? visLogin() : visKode(v.dataset.vis);
    });
    el('msLoginForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            gemToken((await kald('/login', 'POST', { mail: f.mail.value, adgangskode: f.adgangskode.value })).token);
            f.adgangskode.value = '';
            await hent();
        });
    });
    el('msKodeForm1').addEventListener('submit', (e) => {
        e.preventDefault();
        goer(async () => {
            kodeMail = e.target.elements.mail.value.trim();
            const svar = await kald('/kode', 'POST', { mail: kodeMail });
            el('msKodeSendt').textContent = `Vi har sendt en kode til ${kodeMail}. Den gælder i ${svar.minutter} minutter. Se også under spam.`;
            el('msKodeForm1').hidden = true;
            el('msKodeForm2').hidden = false;
            el('msKodeForm2').reset();
            el('msKodeForm2').elements.kode.focus();
            status('');
        });
    });
    el('msKodeForm2').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            gemToken((await kald('/adgangskode', 'POST', { mail: kodeMail, kode: f.kode.value.trim(), adgangskode: f.adgangskode.value })).token);
            e.target.reset();
            await hent();
        });
    });
    el('msProfilForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            await kald('/profil', 'PUT', { navn: f.navn.value, telefon: f.telefon.value });
            await hent();
        });
    });
    el('msProfilFortryd').addEventListener('click', () => tegn());
    el('msLogud').addEventListener('click', () => { gemToken(null); data = null; visLogin('Du er logget ud.'); });
    el('msLogudAlle').addEventListener('click', () => goer(async () => {
        if (!await confirmDialog('Log ud alle steder?', 'Du bliver logget ud på alle telefoner og computere, også her.', { okText: 'Log ud' })) return;
        await kald('/logud-alle', 'POST');
        gemToken(null); data = null;
        visLogin('Du er logget ud alle steder.');
    }));

    el('msNyKnapper').addEventListener('click', (e) => {
        const k = e.target.closest('[data-ny]');
        if (k) aabnNy(k.dataset.ny === 'mig');
    });
    el('msNyFortryd').addEventListener('click', () => { el('msNy').hidden = true; el('msNyKnapper').hidden = false; });
    el('msNyForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            await kald('/medlemmer', 'POST', { fornavn: f.fornavn.value, efternavn: f.efternavn.value, foedselsdato: f.foedselsdato.value,
                koen: f.koen.value, erMig: e.target.dataset.mig === '1', familie_id: data.familier.length ? f.familie_id.value : undefined });
            el('msNy').hidden = true;
            el('msNyKnapper').hidden = false;
            await hent(`${f.fornavn.value.trim()} er oprettet.`);
        });
    });
    // Medlemmer og voksne tegnes samme sted, når der er flere familier, så begge lytter på hele siden
    el('msInde').addEventListener('click', (e) => { medlemKlik(e); voksenKlik(e); });
    el('msInvitationer').addEventListener('click', (e) => {
        const k = e.target.closest('[data-svar]');
        if (!k) return;
        const ja = k.dataset.svar === 'ja';
        goer(async () => {
            await kald(`/invitationer/${k.dataset.id}/svar`, 'POST', { ja });
            await hent(ja ? 'Du er nu med i familien.' : 'Invitationen er afvist.');
        });
    });
    el('msInde').addEventListener('submit', (e) => {
        if (e.target.classList.contains('ms-ret')) return medlemGem(e);
        if (!e.target.classList.contains('ms-inviter')) return;
        e.preventDefault();
        const adr = e.target.elements.mail.value.trim();
        goer(async () => {
            await kald('/invitationer', 'POST', { mail: adr, familie_id: Number(e.target.dataset.familie) });
            await hent(`Vi har sendt en invitation til ${adr}.`);
        });
    });

    // Tilbage fra Google eller Microsoft: minside.html#google=<token> eller #loginfejl=<kode>
    const ekstern = window.EksternLogin.svar();
    if (ekstern && ekstern.token) gemToken(ekstern.token);
    if (tokenNu) goer(() => hent());
    else if (ekstern && ekstern.fejl) { visLogin(); status(ekstern.fejl, true); }
    else visLogin();
});

async function hent(besked) {
    data = await kald('/');
    tegn();
    status(besked || '');
}

function aabnNy(erMig) {
    const form = el('msNyForm');
    form.reset();
    form.dataset.mig = erMig ? '1' : '';
    el('msNyTitel').textContent = erMig ? 'Jeg spiller selv' : 'Tilføj et barn';
    if (erMig) {
        const dele = data.mig.navn.split(' ');
        form.elements.efternavn.value = dele.length > 1 ? dele.pop() : '';
        form.elements.fornavn.value = dele.join(' ');
    } else {
        const dele = data.mig.navn.split(' ');
        form.elements.efternavn.value = dele.length > 1 ? dele[dele.length - 1] : '';
    }
    // Familie vælges kun, når der er en i forvejen: så kan medlemmet også få sin egen
    el('msNyFamilieFelt').hidden = !data.familier.length;
    el('msNyFamilie').innerHTML = data.familier.map(f => `<option value="${f.id}">${escapeHtml(familieNavn(f))}</option>`).join('')
        + '<option value="ny">En ny familie</option>';
    el('msNy').hidden = false;
    el('msNyKnapper').hidden = true;
    (erMig ? form.elements.foedselsdato : form.elements.fornavn).focus();
}

function tegn() {
    if (!data) return;
    el('msUgeplan').hidden = !data.medHold;
    // Første gang: navnet skal på, før der kan oprettes medlemmer
    if (!data.mig.navn) {
        el('msProfilTitel').textContent = 'Hvem er du?';
        el('msProfilFortryd').hidden = true;
        el('msProfilForm').reset();
        visDel('msProfil');
        return;
    }
    visDel('msInde');
    const erSelvMedlem = data.medlemmer.some(m => m.mail && m.mail.toLowerCase() === data.mig.mail);
    el('msNyMig').hidden = erSelvMedlem;

    el('msInvitationer').innerHTML = data.invitationer.map(i => `
        <section class="am-kort ms-invitation">
            <p><strong>${escapeHtml(i.fra || 'En forælder')}</strong> har inviteret dig til <strong>${escapeHtml(i.familie)}</strong>.</p>
            <p class="am-lille">Tager du imod, kan du se og rette familiens medlemmer og hold, og de voksne i familien kan se dit navn og din mail. Dine andre familier kan de ikke se.</p>
            <div class="am-knaprad"><button type="button" class="btn-primary btn-sm" data-svar="ja" data-id="${i.id}">Tag imod</button>
                <button type="button" class="btn-secondary btn-sm" data-svar="nej" data-id="${i.id}">Afvis</button></div>
        </section>`).join('');

    const flere = data.familier.length > 1;
    const kort = (liste) => liste.map(medlemKort).join('');
    el('msMedlemmer').innerHTML = flere
        // Flere familier: hver for sig, med sine egne voksne under
        ? data.familier.map(f => `
            <h3 class="ms-familie">${escapeHtml(f.navn)}</h3>
            ${kort(data.medlemmer.filter(m => m.familie_id === f.id))}
            ${voksneKort(f)}`).join('')
        : data.medlemmer.length ? kort(data.medlemmer)
        : `<div class="am-kort"><p>Velkommen, ${escapeHtml(data.mig.navn.split(' ')[0])}.</p>
            <p class="am-lille">Der står ingen medlemmer på din side endnu. Tilføj dit barn, eller dig selv, hvis det er dig, der spiller. Er I medlem i forvejen, og kan du ikke se jer her, så har klubben en anden mail stående. Opret jer alligevel, så samler klubben det.</p></div>`;
    el('msVoksneDel').hidden = flere;
    el('msVoksne').innerHTML = flere ? '' : voksneKort(data.familier[0] || null);
    hentQr();
}

// "Familien Holm (Alma og Emil)" — to familier kan hedde det samme
function familieNavn(f) {
    const fornavne = data.medlemmer.filter(m => m.familie_id === f.id).map(m => m.fornavn);
    return fornavne.length ? `${f.navn} (${fornavne.join(', ')})` : f.navn;
}

// De voksne i én familie, og invitation af den anden forælder til netop den
function voksneKort(f) {
    return `
        <section class="am-kort ms-voksne">
        ${data.familier.length > 1 ? '<p class="am-lille">Voksne i familien</p>' : ''}
        ${(f ? f.voksne : [{ navn: data.mig.navn, mail: data.mig.mail, mig: true }]).map(v => `
        <div class="ms-raekke"><span><strong>${escapeHtml(v.navn || v.mail)}</strong>${v.mig ? ' (dig)' : ''}<br><span class="am-lille">${escapeHtml(v.mail)}${v.mig && data.mig.telefon ? ' · ' + escapeHtml(data.mig.telefon) : ''}</span></span>
            ${v.mig ? '<button type="button" class="btn-secondary btn-sm" data-goer="profil">Ret</button>' : ''}</div>`).join('')}
        ${f ? f.inviteret.map(i => `
        <div class="ms-raekke"><span>${escapeHtml(i.mail)}<br><span class="am-lille">Inviteret, har ikke taget imod endnu</span></span>
            <button type="button" class="btn-secondary btn-sm" data-goer="fortryd" data-id="${i.id}">Fortryd</button></div>`).join('') : ''}
        ${f ? `
        <form class="ms-inviter" data-familie="${f.id}">
            <label class="am-felt">Inviter den anden forælder<input type="email" name="mail" maxlength="150" placeholder="Mail" required>
                <small>Den, du inviterer, kan se og rette det samme som dig i denne familie. Vedkommende opretter selv sit login med den mail.</small></label>
            <div class="am-knaprad"><button type="submit" class="btn-secondary">Send invitation</button></div>
        </form>` : ''}
        </section>`;
}

// Hvad koster holdet netop dette medlem? Halv pris, når medlemmet går på flere hold
function prisTekst(m, h) {
    const t = m.betaling && m.betaling.tilbud[h.id];
    if (!t) return '';
    const pris = t.betal < t.fuld ? `${kr(t.betal)} for sæsonen <span class="ms-rabat">(${kr(t.fuld)} − ${kr(t.fuld - t.betal)} rabat for flere hold)</span>` : `${kr(t.fuld)} for sæsonen`;
    return `<br>${pris}${h.fuldt ? '. Betales først, når der er en plads' : ''}`;
}

// Kontingent for et medlem: hvad der er betalt, og hvad der mangler — med knap
// til MobilePay (telefonen) og QR-kode (computeren), når klubben har et nummer
function kontingent(m) {
    const krav = m.betaling ? m.betaling.krav : [];
    if (!krav.length) return '';
    return `<div class="ms-kontingent"><p class="am-lille">Kontingent</p>${krav.map(k => `
        <div class="ms-raekke ms-krav"><span><strong>${escapeHtml(k.hold)}</strong> <span class="am-lille">${escapeHtml(k.saeson)}</span>
            <br><span class="am-lille">${kr(k.pris)}${k.rabat ? ` (${kr(k.fuld)} − ${kr(k.rabat)} rabat for flere hold)` : ''}</span>
            ${k.rest > 0 ? `<br><span class="am-lille">${data.mobilepay ? `MobilePay ${escapeHtml(data.mobilepay)} · skriv <strong>${escapeHtml(k.tekst)}</strong>` : `Betal til klubben, og skriv <strong>${escapeHtml(k.tekst)}</strong>`}</span>` : ''}</span>
            ${k.rest > 0
                ? `<span class="ms-betal"><span class="maerke maerke--afventer">Mangler ${kr(k.rest)}</span>
                    ${k.link ? `<a class="btn-primary btn-sm" href="${escapeHtml(k.link)}" target="_blank" rel="noopener">Betal med MobilePay</a>
                    <img class="ms-qr" data-qr="${k.id}" alt="QR-kode til MobilePay: ${kr(k.rest)}, tekst ${escapeHtml(k.tekst)}" width="150" height="150" hidden>` : ''}</span>`
                : '<span class="maerke maerke--vundet">Betalt</span>'}
        </div>`).join('')}</div>`;
}

// QR-koderne hentes kun på en bred skærm: på telefonen kan man ikke scanne sin egen skærm
const qrGemt = new Map();
async function hentQr() {
    if (!window.matchMedia('(min-width: 700px)').matches) return;
    for (const img of document.querySelectorAll('.ms-qr[data-qr]')) {
        const n = `${img.dataset.qr}|${img.alt}`;
        try {
            if (!qrGemt.has(n)) {
                const svar = await fetch(`/api/minside/krav/${img.dataset.qr}/qr`, { cache: 'no-store', headers: { Authorization: 'Bearer ' + tokenNu } });
                if (!svar.ok) continue;
                qrGemt.set(n, URL.createObjectURL(await svar.blob()));
            }
            img.src = qrGemt.get(n);
            img.hidden = false;
        } catch { /* knappen og teksten står der stadig */ }
    }
}

function medlemKort(m) {
    const aaben = aabentMedlem && aabentMedlem.id === m.id ? aabentMedlem.hvad : null;
    const paa = new Set(m.hold.map(h => h.id));
    const ledige = data.hold.filter(h => !paa.has(h.id));
    return `
        <section class="am-kort ms-medlem" data-medlem="${m.id}">
            <h3 class="ms-h3">${escapeHtml(navn(m))} ${m.aldersgruppe ? `<span class="maerke maerke--kategori">${escapeHtml(m.aldersgruppe)}</span>` : ''}</h3>
            <p class="am-lille">${m.foedselsdato ? `Født ${dato(m.foedselsdato)}` : ''}</p>
            ${m.hold.map(h => `
            <div class="ms-raekke"><span><strong>${escapeHtml(h.navn)}</strong>${h.status === 'venteliste' ? ' <span class="maerke maerke--afventer">Venteliste</span>' : ''}
                <br><span class="am-lille">${escapeHtml(h.tidTekst || '')}${h.traener ? ` · Træner: ${escapeHtml(h.traener)}` : ''}</span></span>
                <button type="button" class="btn-secondary btn-sm" data-goer="fra" data-hold="${h.id}">Meld fra</button></div>`).join('')}
            ${data.medHold && !m.hold.length ? '<p class="am-lille">Står ikke på noget hold endnu.</p>' : ''}
            ${kontingent(m)}
            <div class="am-knaprad">
                ${data.medHold && ledige.length ? `<button type="button" class="btn-primary btn-sm" data-goer="hold">${aaben === 'hold' ? 'Luk' : 'Meld til hold'}</button>` : ''}
                <button type="button" class="btn-secondary btn-sm" data-goer="ret">${aaben === 'ret' ? 'Luk' : 'Ret oplysninger'}</button>
            </div>
            ${aaben === 'hold' ? `<div class="ms-hold">${ledige.map(h => `
                <div class="ms-raekke"><span><strong>${escapeHtml(h.navn)}</strong>
                    <br><span class="am-lille">${escapeHtml(h.tidTekst || 'Tiden er ikke lagt endnu')}${h.traener ? ` · Træner: ${escapeHtml(h.traener)}` : ''}
                    <br>${h.fuldt ? 'Holdet er fuldt' : (h.ledige == null ? 'Ledige pladser' : `${h.ledige} ${h.ledige === 1 ? 'ledig plads' : 'ledige pladser'}`)}${prisTekst(m, h)}</span></span>
                    <button type="button" class="${h.fuldt ? 'btn-secondary' : 'btn-primary'} btn-sm" data-goer="til" data-hold="${h.id}">${h.fuldt ? 'Skriv på venteliste' : 'Tilmeld'}</button></div>`).join('')}</div>` : ''}
            ${aaben === 'ret' ? `
            <form class="ms-ret">
                ${m.selvoprettet ? `
                <div class="am-felter">
                    <label class="am-felt">Fornavn<input type="text" name="fornavn" maxlength="80" value="${escapeHtml(m.fornavn)}" required></label>
                    <label class="am-felt">Efternavn<input type="text" name="efternavn" maxlength="80" value="${escapeHtml(m.efternavn)}" required></label>
                </div>
                <div class="am-felter">
                    <label class="am-felt">Fødselsdato<input type="date" name="foedselsdato" value="${escapeHtml(m.foedselsdato || '')}" required></label>
                    <label class="am-felt">Køn<select name="koen"><option value="">Vælg ikke</option><option value="k"${m.koen === 'k' ? ' selected' : ''}>Pige / kvinde</option><option value="m"${m.koen === 'm' ? ' selected' : ''}>Dreng / mand</option></select></label>
                </div>` : '<p class="am-lille">Navn og fødselsdato retter klubben.</p>'}
                <div class="am-felter">
                    <label class="am-felt">Medlemmets egen mail<input type="email" name="mail" maxlength="150" value="${escapeHtml(m.mail || '')}"></label>
                    <label class="am-felt">Medlemmets egen telefon<input type="tel" name="telefon" maxlength="25" value="${escapeHtml(m.telefon || '')}"></label>
                </div>
                <label class="am-felt">Adresse<input type="text" name="adresse" maxlength="150" autocomplete="street-address" value="${escapeHtml(m.adresse || '')}"></label>
                <div class="am-felter">
                    <label class="am-felt">Postnr.<input type="text" name="postnr" maxlength="10" inputmode="numeric" autocomplete="postal-code" value="${escapeHtml(m.postnr || '')}"></label>
                    <label class="am-felt">By<input type="text" name="bynavn" maxlength="80" autocomplete="address-level2" value="${escapeHtml(m.bynavn || '')}"></label>
                </div>
                <div class="am-knaprad"><button type="submit" class="btn-primary btn-sm">Gem</button></div>
            </form>` : ''}
        </section>`;
}

function medlemKlik(e) {
    const k = e.target.closest('[data-goer]');
    const kort = e.target.closest('[data-medlem]');
    if (!k || !kort) return;
    const m = data.medlemmer.find(x => x.id === Number(kort.dataset.medlem));
    if (!m) return;
    const hvad = k.dataset.goer;
    if (hvad === 'hold' || hvad === 'ret') {
        aabentMedlem = aabentMedlem && aabentMedlem.id === m.id && aabentMedlem.hvad === hvad ? null : { id: m.id, hvad };
        status('');
        return tegn();
    }
    const holdId = Number(k.dataset.hold);
    if (hvad === 'til') {
        goer(async () => {
            const svar = await kald(`/hold/${holdId}/tilmeld`, 'POST', { medlem_id: m.id });
            const h = data.hold.find(x => x.id === holdId);
            aabentMedlem = null;
            const t = m.betaling && m.betaling.tilbud[holdId];
            await hent(svar.status === 'plads' ? `${m.fornavn} er tilmeldt ${h ? h.navn : 'holdet'}.${t ? ` Kontingentet er ${kr(t.betal)}. Se, hvordan du betaler, under ${m.fornavn}.` : ''}`
                : `Holdet er fuldt. ${m.fornavn} står på ventelisten, og klubben giver besked, når der er en plads.`);
        });
    }
    if (hvad === 'fra') {
        const h = m.hold.find(x => x.id === holdId);
        goer(async () => {
            // Teksten om kontingent skal passe til, hvad der faktisk mangler: intet krav
            // (hold uden pris, venteliste) = ingen tekst; betalt = ingen "skal stadig betales"
            const krav = m.betaling && m.betaling.krav.find(k => k.holdId === holdId);
            const omKontingent = !krav ? ''
                : krav.rest <= 0 ? ' Kontingentet for sæsonen er betalt.'
                : krav.rest < krav.pris ? ` Kontingentet gælder hele sæsonen, og de sidste ${kr(krav.rest)} skal stadig betales.`
                : ' Kontingentet gælder hele sæsonen og skal stadig betales.';
            if (!await confirmDialog(`Meld ${m.fornavn} fra ${h.navn}?`, (h.status === 'plads' ? 'Pladsen bliver ledig for andre.' : `${m.fornavn} tages af ventelisten.`)
                + (krav ? `${omKontingent} Er tilmeldingen en fejl, så skriv til klubben.` : ''), { okText: 'Meld fra' })) return;
            await kald(`/hold/${holdId}/tilmeld/${m.id}`, 'DELETE');
            await hent(`${m.fornavn} er meldt fra ${h.navn}.`);
        });
    }
}

function medlemGem(e) {
    e.preventDefault();
    const kort = e.target.closest('[data-medlem]');
    if (!kort || !e.target.classList.contains('ms-ret')) return;
    const body = Object.fromEntries([...e.target.elements].filter(x => x.name).map(x => [x.name, x.value]));
    goer(async () => {
        await kald(`/medlemmer/${kort.dataset.medlem}`, 'PUT', body);
        aabentMedlem = null;
        await hent('Gemt.');
    });
}

function voksenKlik(e) {
    const k = e.target.closest('.ms-voksne [data-goer]');
    if (!k) return;
    if (k.dataset.goer === 'profil') {
        el('msProfilTitel').textContent = 'Dine oplysninger';
        el('msProfilFortryd').hidden = false;
        el('msProfilForm').elements.navn.value = data.mig.navn;
        el('msProfilForm').elements.telefon.value = data.mig.telefon;
        visDel('msProfil');
    }
    if (k.dataset.goer === 'fortryd') {
        goer(async () => { await kald(`/invitationer/${k.dataset.id}`, 'DELETE'); await hent('Invitationen er trukket tilbage.'); });
    }
}
