// Min side (minside.html): medlemmer og forældre logger selv ind på klubbens
// adresse, ser deres egen familie, opretter børn eller sig selv, melder til hold
// og inviterer den anden forælder. Serveren: backend/routes/minside.js.
//
// Eget login (ikke klub-admin): tokenet ligger for sig i localStorage, og siden
// bruger ikke js/api.js, som hører til admin, tablets og TV.

const { escapeHtml } = window.BadmintonUtils;
const { MAANED, kortDato, tid: arrTid, top: arrTop } = window.ArrTekst;
const el = (id) => document.getElementById(id);
const NOEGLE = 'minsideToken';

let data = null;        // svaret fra GET /api/minside
let venter = false;
let kodeMail = '';      // mailen, koden er sendt til
let kodeFormaal = 'opret';
let aabentMedlem = null;   // { id, hvad: 'hold' | 'ret' }
let nyOprettet = false;    // lige kommet ind med en kode: navnet er sidste trin
let aabentArr = null;      // { arr, medlem }: skemaet med valg og spørgsmål, der er åbent
let medTraening = false;

const laesToken = () => { try { return localStorage.getItem(NOEGLE); } catch { return null; } };
const gemToken = (t) => { try { t ? localStorage.setItem(NOEGLE, t) : localStorage.removeItem(NOEGLE); } catch { /* privat fane: gælder til siden lukkes */ } tokenNu = t; };
let tokenNu = laesToken();
// Loginnet til klubbens sider (js/api.js). Kun det, der kom herfra, glemmes ved "Log ud"
const KLUB_TOKEN = 'authToken';
function glemKlubsider() {
    try {
        const t = sessionStorage.getItem(KLUB_TOKEN);
        if (t && JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).viaMinside) sessionStorage.removeItem(KLUB_TOKEN);
    } catch { /* intet at glemme */ }
}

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

// Holdet, man trykkede "Meld til" ved på holdoversigten (minside.html?hold=<navn>). Huskes
// i fanen, så det overlever oprettelse og turen om Google. Navnet vises kun, når det
// passer med et af klubbens åbne hold — teksten i adressen kan enhver have skrevet.
const OENSKE = 'minsideHold';
let oensketHold = '';
function huske(noegle, v) {
    try { v ? sessionStorage.setItem(noegle, v) : sessionStorage.removeItem(noegle); } catch { /* huskes, til siden lukkes */ }
}
function saetOenske(navn) {
    oensketHold = navn || '';
    huske(OENSKE, oensketHold);
}
// Det samme for "Tilmeld" på et arrangements egen side (minside.html?arrangement=<nr.>).
// Navnet hentes hos serveren, så login-siden kan skrive, hvad man er i gang med.
const OENSKE_ARR = 'minsideArrangement';
let oensketArr = 0;
let arrInfo = null;   // det åbne svar fra /api/klub-arrangement/:id
function saetArr(id) {
    oensketArr = id || 0;
    if (!oensketArr) arrInfo = null;
    huske(OENSKE_ARR, oensketArr);
}
async function hentArrInfo() {
    if (!oensketArr) return;
    try {
        const svar = await fetch(`/api/klub-arrangement/${oensketArr}`, { cache: 'no-store' });
        if (svar.ok) arrInfo = await svar.json();
        else if (svar.status === 404) saetArr(0);
    } catch { /* siden virker uden */ }
}
(() => {
    try {
        oensketHold = sessionStorage.getItem(OENSKE) || '';
        oensketArr = Number(sessionStorage.getItem(OENSKE_ARR)) || 0;
    } catch { /* privat fane */ }
    const p = new URLSearchParams(location.search);
    const q = p.get('hold'), a = /^\d{1,9}$/.test(p.get('arrangement') || '') ? Number(p.get('arrangement')) : 0;
    if (q || a) {
        // Kun det sidste, man trykkede på
        saetOenske(a ? '' : q.slice(0, 200));
        saetArr(a);
        history.replaceState(null, '', location.pathname + location.hash);
    }
})();

// Et spørgsmål i et kort for sig. linjer: tekster (ikke HTML). → true ved ja
function spoerg(titel, linjer, ja) {
    const d = el('msDialog');
    el('msDialogTitel').textContent = titel;
    el('msDialogTekst').replaceChildren(...linjer.filter(Boolean).map(t => Object.assign(document.createElement('p'), { textContent: t })));
    el('msDialogJa').textContent = ja;
    return new Promise(resolve => {
        d.returnValue = '';
        el('msDialogJa').onclick = () => d.close('ja');
        el('msDialogNej').onclick = () => d.close('');
        d.onclose = () => resolve(d.returnValue === 'ja');
        d.showModal();
    });
}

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
    el('msLoginHold').hidden = !arrInfo && (!oensketHold || !medTraening);
    el('msLoginHold').textContent = `Log ind, eller opret dig, så kan du ${arrInfo ? `melde til ${arrInfo.navn}` : 'melde til holdet'} bagefter.`;
    status(besked || '');
}

// "Trin 2 af 3" med streger
const trin = (nr, af) => Array.from({ length: af }, (_, i) => `<i${i < nr ? ' class="er-naaet"' : ''}></i>`).join('') + `<span>Trin ${nr} af ${af}</span>`;

function visKode(formaal) {
    kodeFormaal = formaal;
    const glemt = formaal === 'glemt';
    el('msKodeTrin').innerHTML = trin(1, glemt ? 2 : 3);
    el('msKodeTitel').textContent = glemt ? 'Vælg en ny adgangskode' : 'Opret dig';
    el('msKodeTekst').textContent = 'Vi sender en kode på 6 tal til din mail, så vi ved, at den er din.';
    el('msKodeTip').hidden = glemt;
    el('msKodeForm1').hidden = false;
    el('msKodeForm2').hidden = true;
    const mail = el('msKodeForm1').elements.mail;
    mail.value = mail.value || el('msLoginForm').elements.mail.value;
    visDel('msKode');
    status('');
    mail.focus();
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
        const [st] = await Promise.all([fetch('/api/minside/status', { cache: 'no-store' }).then(r => r.json()), hentArrInfo()]);
        el('msGlemt').hidden = el('msOpret').hidden = !st.mail;
        medTraening = (mode.klubstyring || []).includes('traening');
        el('msLoginPlan').hidden = !medTraening;
        // Google og Microsoft bekræfter selv mailen, så dem kan man oprette sig med uden mail på serveren
        const ekstern = (mode.eksternLogin || []).filter(u => window.EksternLogin.NAVNE[u]);
        window.EksternLogin.knapper(el('msEkstern'), ekstern, 'minside', (t) => status(t, true));
        if (!st.mail) {
            el('msNyHerTekst').textContent = ekstern.length
                ? `Tryk på "Fortsæt med ${window.EksternLogin.NAVNE[ekstern[0]]}" ovenfor. Brug den mail, klubben kender dig på.`
                : 'Man kan ikke oprette sig endnu. Klubben åbner for det snart.';
        }
    } catch {
        status('Der er ingen forbindelse lige nu. Prøv igen.', true);
        return;
    }

    document.addEventListener('click', (e) => {
        const k = e.target.closest('[data-viskode]');
        if (k) {
            const felt = k.previousElementSibling, vis = felt.type === 'password';
            felt.type = vis ? 'text' : 'password';
            k.textContent = vis ? 'Skjul' : 'Vis';
            k.setAttribute('aria-label', vis ? 'Skjul adgangskoden' : 'Vis adgangskoden');
            return;
        }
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
            const glemt = kodeFormaal === 'glemt';
            el('msKodeTrin').innerHTML = trin(2, glemt ? 2 : 3);
            el('msKodeTitel').textContent = 'Se i din mail';
            el('msKodeTekst').textContent = `Vi har sendt en kode til ${kodeMail}. Den gælder i ${svar.minutter} minutter.`;
            el('msKodeGem').textContent = glemt ? 'Gem og log ind' : 'Fortsæt';
            el('msKodeForm1').hidden = true;
            el('msKodeForm2').hidden = false;
            el('msKodeForm2').reset();
            el('msKodeForm2').elements.kode.focus();
            status('');
            window.scrollTo(0, 0);
        });
    });
    el('msKodeIgen').addEventListener('click', () => visKode(kodeFormaal));
    el('msKodeForm2').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            gemToken((await kald('/adgangskode', 'POST', { mail: kodeMail, kode: f.kode.value.trim(), adgangskode: f.adgangskode.value })).token);
            e.target.reset();
            nyOprettet = kodeFormaal === 'opret';
            await hent();
        });
    });
    el('msProfilForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            await kald('/profil', 'PUT', { navn: f.navn.value, telefon: f.telefon.value });
            const ny = nyOprettet || !data.mig.navn;
            nyOprettet = false;
            await hent(ny ? '' : 'Dine oplysninger er gemt.');
        });
    });
    el('msProfilFortryd').addEventListener('click', () => tegn());
    // Klubbens sider: et login til admin for den, klubben har givet adgang. Det gælder kun i denne fane
    el('msKlubsider').addEventListener('click', () => {
        goer(async () => {
            const svar = await kald('/klubbens-sider', 'POST');
            sessionStorage.setItem(KLUB_TOKEN, svar.token);
            location.href = 'admin.html';
        });
    });
    el('msLogud').addEventListener('click', () => { glemKlubsider(); gemToken(null); data = null; aabentMedlem = null; saetOenske(''); saetArr(0); visLogin('Du er logget ud.'); });
    el('msLogudAlle').addEventListener('click', async () => {
        if (!await spoerg('Log ud alle steder?', ['Du bliver logget ud på alle telefoner og computere, også her.'], 'Log ud')) return;
        goer(async () => {
            await kald('/logud-alle', 'POST');
            glemKlubsider();
            gemToken(null); data = null; aabentMedlem = null;
            visLogin('Du er logget ud alle steder.');
        });
    });

    el('msNyKnapper').addEventListener('click', (e) => {
        const k = e.target.closest('[data-ny]');
        if (k) aabnNy(k.dataset.ny === 'mig');
    });
    el('msNyFortryd').addEventListener('click', () => { el('msNy').hidden = true; el('msNyKnapper').hidden = false; });
    el('msNyForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target.elements;
        goer(async () => {
            const svar = await kald('/medlemmer', 'POST', { fornavn: f.fornavn.value, efternavn: f.efternavn.value, foedselsdato: f.foedselsdato.value,
                koen: f.koen.value, erMig: e.target.dataset.mig === '1', familie_id: data.familier.length ? f.familie_id.value : undefined, nejTilBilleder: f.nejTilBilleder.checked });
            el('msNy').hidden = true;
            el('msNyKnapper').hidden = false;
            // Næste skridt er næsten altid et hold — så listen står åben med det samme
            const valgtHold = !!arrInfo || (data.medHold && !!oensket());
            aabentMedlem = data.medHold && !valgtHold && data.hold.length ? { id: svar.id, hvad: 'hold' } : null;
            await hent(`${f.fornavn.value.trim()} er tilføjet.${aabentMedlem ? ' Vælg et hold herunder.' : ''}`);
            if (aabentMedlem) visKort(svar.id);
        });
    });
    // Medlemmer og voksne tegnes samme sted, når der er flere familier, så begge lytter på hele siden
    el('msInde').addEventListener('click', (e) => { pladsKlik(e); medlemKlik(e); voksenKlik(e); oenskeKlik(e); arrKlik(e); billederKlik(e); });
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
        if (e.target.classList.contains('ms-arr-valg')) return arrGem(e);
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
    spoergOenske();
}

function aabnNy(erMig) {
    const form = el('msNyForm');
    form.reset();
    form.dataset.mig = erMig ? '1' : '';
    el('msNyTitel').textContent = erMig ? 'Jeg spiller selv' : 'Tilføj et barn';
    el('msNyGem').textContent = erMig ? 'Tilføj mig' : 'Tilføj barnet';
    if (erMig) {
        const dele = data.mig.navn.split(' ');
        form.elements.efternavn.value = dele.length > 1 ? dele.pop() : '';
        form.elements.fornavn.value = dele.join(' ');
    } else {
        const dele = data.mig.navn.split(' ');
        form.elements.efternavn.value = dele.length > 1 ? dele[dele.length - 1] : '';
    }
    // Oplys om klubbens billeder, og lad familien sige nej med det samme
    el('msNyBilleder').hidden = !data.billeder;
    if (data.billeder) el('msNyBillederTekst').textContent = `${data.billeder.tekst} Du kan sige nej her eller når som helst senere.`;
    el('msNyBillederHvem').textContent = erMig ? 'mig' : 'barnet';
    // Familie vælges kun, når der er en i forvejen: så kan medlemmet også få sin egen
    el('msNyFamilieFelt').hidden = !data.familier.length;
    el('msNyFamilie').innerHTML = data.familier.map(f => `<option value="${f.id}">${escapeHtml(familieNavn(f))}</option>`).join('')
        + '<option value="ny">En ny familie</option>';
    el('msNy').hidden = false;
    el('msNyKnapper').hidden = true;
    el('msNy').scrollIntoView({ block: 'nearest' });
    (erMig ? form.elements.foedselsdato : form.elements.fornavn).focus();
}

function tegn() {
    if (!data) return;
    // Første gang: navnet skal på, før der kan tilføjes medlemmer
    if (!data.mig.navn) {
        el('msProfilTrin').hidden = !nyOprettet;
        el('msProfilTrin').innerHTML = trin(3, 3);
        el('msProfilTitel').textContent = 'Hvem er du?';
        el('msProfilTekst').hidden = false;
        el('msProfilFortryd').hidden = true;
        el('msProfilForm').reset();
        visDel('msProfil');
        return;
    }
    visDel('msInde');
    el('msKlubsider').hidden = !data.klubsider;
    const ingen = !data.medlemmer.length;
    const erSelvMedlem = data.medlemmer.some(m => m.mail && m.mail.toLowerCase() === data.mig.mail);
    el('msNyMig').hidden = erSelvMedlem;
    el('msNyBarn').textContent = ingen ? 'Mit barn spiller' : 'Tilføj et barn';
    el('msNyBarn').className = ingen ? 'btn-primary' : 'btn-secondary';
    el('msNyMig').textContent = ingen ? 'Jeg spiller selv' : 'Jeg spiller også selv';

    el('msInvitationer').innerHTML = data.invitationer.map(i => `
        <section class="am-kort ms-invitation">
            <p><strong>${escapeHtml(i.fra || 'En forælder')}</strong> har inviteret dig til <strong>${escapeHtml(i.familie)}</strong>.</p>
            <p class="ms-tekst">Siger du ja, kan du se og rette familiens medlemmer og hold. De voksne i familien kan se dit navn og din mail, men ikke dine andre familier.</p>
            <div class="am-knaprad"><button type="button" class="btn-primary" data-svar="ja" data-id="${i.id}">Ja, vær med</button>
                <button type="button" class="btn-secondary" data-svar="nej" data-id="${i.id}">Nej tak</button></div>
        </section>`).join('');

    el('msOensket').innerHTML = arrOenske() || oenskeKort();
    el('msPladser').innerHTML = pladserKort();
    el('msBetaling').innerHTML = betalingKort();
    el('msNaeste').innerHTML = naesteKort();
    // Klubbens billeder: øverst, til man har set det, derefter nederst
    const vist = billederSet();
    el('msBillederTop').innerHTML = vist ? '' : billederKort(true);
    el('msBilleder').innerHTML = vist ? billederKort(false) : '';
    el('msArrangementer').innerHTML = arrangementerKort();

    const flere = data.familier.length > 1;
    const kort = (liste) => liste.map(medlemKort).join('');
    el('msMedlemmer').innerHTML = flere
        // Flere familier: hver for sig, med sine egne voksne under
        ? data.familier.map(f => `
            <h2 class="ms-h2">${escapeHtml(f.navn)}</h2>
            ${kort(data.medlemmer.filter(m => m.familie_id === f.id))}
            ${voksneKort(f)}`).join('')
        : ingen ? `<section class="am-kort"><h2 class="ms-h2">Velkommen, ${escapeHtml(data.mig.navn.split(' ')[0])}</h2>
            <p class="ms-tekst">Hvem spiller badminton? Tilføj dit barn eller dig selv${data.medHold ? ', så kan du bagefter vælge et hold' : ''}.</p>
            <details class="ms-hjaelp"><summary>Er I allerede medlem af klubben?</summary>
            <p>Så har klubben nok en anden mail på jer. Tilføj jer alligevel her, så samler klubben det.</p></details></section>`
        : `<h2 class="ms-h2">${data.medlemmer.length === 1 && erSelvMedlem ? 'Dine hold' : escapeHtml(data.familier[0].navn)}</h2>${kort(data.medlemmer)}`;
    el('msVoksneDel').hidden = flere || ingen;
    el('msVoksne').innerHTML = flere || ingen ? '' : voksneKort(data.familier[0] || null);

    el('msKontakt').hidden = !data.kontakt;
    if (data.kontakt) {
        el('msKontakt').href = `mailto:${data.kontakt}`;
        el('msKontakt').textContent = `Spørgsmål? Skriv til ${data.klub}`;
    }
    hentQr();
}

const visKort = (id) => { const k = document.querySelector(`[data-medlem="${id}"]`); if (k) k.scrollIntoView({ block: 'start' }); };

// ── Holdet fra holdoversigten: "Hvem skal på U9 begyndere?" ──

// Kun når navnet passer med præcis ét åbent hold
function oensket() {
    const hit = oensketHold ? data.hold.filter(h => h.navn === oensketHold) : [];
    return hit.length === 1 ? hit[0] : null;
}

// Kommer man fra "Meld til" på holdoversigten, spørges der med det samme, hvem det er
function spoergOenske() {
    const h = oensket();
    if (h && !el('msInde').hidden && !el('msDialog').open && window.TilmeldHold.kan(data.medlemmer, h).length) tilmeld(data.medlemmer, h);
}

// Er der ingen at vælge, står holdet øverst, til der er tilføjet en
function oenskeKort() {
    const h = oensket();
    if (!h || window.TilmeldHold.kan(data.medlemmer, h).length) return '';
    return `
        <section class="am-kort">
            <h2 class="ms-h2">Hvem skal på ${escapeHtml(h.navn)}?</h2>
            ${tiderListe(h)}
            <p class="ms-tekst">${data.medlemmer.length ? 'Alle i familien står på holdet. Skal en anden med, så tilføj personen længere nede.' : 'Tilføj først den, der skal spille, herunder.'}</p>
            <div class="am-knaprad"><button type="button" class="btn-secondary" data-oenske="nej">Ikke nu</button></div>
        </section>`;
}

function oenskeKlik(e) {
    if (!e.target.closest('[data-oenske]')) return;
    saetOenske('');
    tegn();
}

// ── Skal betales: alt, familien mangler, samlet øverst ──

function betalingKort() {
    const tilbage = data.medlemmer.flatMap(m => (m.betaling ? m.betaling.krav : []).filter(k => k.tilbage > 0).map(k => ({ m, k })))
        .map(({ m, k }) => `<p class="ms-tekst ms-tilbage">Klubben betaler ${kr(k.tilbage)} tilbage for ${escapeHtml(m.fornavn)}, ${escapeHtml(k.hold)}.</p>`).join('');
    const mangler = data.medlemmer.flatMap(m => (m.betaling ? m.betaling.krav : []).filter(k => k.rest > 0).map(k => ({ m, k })));
    if (!mangler.length) return tilbage;
    const sum = mangler.reduce((n, x) => n + x.k.rest, 0);
    return `
        <section class="am-kort ms-betaling">
            <div class="ms-hold__top"><h2 class="ms-h2">Skal betales</h2>${mangler.length > 1 ? `<span class="ms-tekst">I alt ${kr(sum)}</span>` : ''}</div>
            ${mangler.map(({ m, k }) => `
            <div class="ms-krav${k.link ? ' ms-krav--qr' : ''}">
                <div><div class="ms-krav__linje"><span><strong>${escapeHtml(m.fornavn)}</strong>, ${escapeHtml(k.hold)}
                    <br><span class="ms-lille">${k.arrangementId ? 'Arrangement' : `Kontingent for sæsonen ${escapeHtml(k.saeson)}`}${k.rabat ? `. ${kr(k.rabat)} i rabat for flere hold er trukket fra` : ''}${k.rest < k.pris ? `. ${kr(k.pris - k.rest)} er betalt` : ''}${k.senest ? `. Betales senest ${langDato(k.senest)}` : ''}</span></span>
                    <span class="ms-beloeb">${kr(k.rest)}</span></div>
                ${k.link ? `<a class="btn-primary ms-bred" href="${escapeHtml(k.link)}" target="_blank" rel="noopener">Betal ${kr(k.rest)} med MobilePay</a>` : ''}
                <p class="ms-lille">${data.mobilepay
        ? `Taster du selv: betal til ${escapeHtml(data.mobilepay)}, og skriv <span class="ms-kode">${escapeHtml(k.tekst)}</span>`
        : `Betal til klubben, og skriv <span class="ms-kode">${escapeHtml(k.tekst)}</span> ved betalingen`}</p></div>
                ${k.link ? `<div class="ms-krav__qr"><img class="ms-qr" data-qr="${k.id}" alt="QR-kode til MobilePay: ${kr(k.rest)}, tekst ${escapeHtml(k.tekst)}" width="150" height="150" hidden><span class="ms-lille" hidden>Scan med telefonen</span></div>` : ''}
            </div>`).join('')}
            <p class="ms-lille">Har du betalt? Klubben registrerer betalingen, så der kan gå lidt tid, før den forsvinder herfra.</p>
        </section>${tilbage}`;
}

// ── Billeder fra klubben: oplysning og retten til at sige nej (backend/config/billeder.js) ──

const BILLEDER_SET = 'minsideBillederSet';
let billederLukket = false;
const billederSet = () => { try { return billederLukket || localStorage.getItem(BILLEDER_SET) === String(data.mig.mail); } catch { return billederLukket; } };

function billederKort(ny) {
    if (!data.billeder || !data.medlemmer.length) return '';
    const t = data.billeder;
    return `
        <section class="am-kort ms-billeder">
            <h2 class="ms-h2">Billeder fra klubben</h2>
            <p>${escapeHtml(t.tekst)}</p>
            <ul class="ms-lille">${t.punkter.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
            ${data.medlemmer.map(billederRaekke).join('')}
            ${ny ? '<div class="am-knaprad"><button type="button" class="btn-secondary btn-sm" data-billeder="set">Jeg har læst det</button></div>' : ''}
        </section>`;
}

function billederRaekke(m) {
    const b = m.billeder;
    const under = !b.nej ? 'Klubben må vise almindelige billeder'
        : b.fra === 'mig' ? 'Du har sagt nej. Klubben må ikke vise billeder'
            : b.fra === 'klub' ? 'Klubben har skrevet jeres nej. Skriv til klubben, hvis det skal ændres'
                : b.kanOk ? 'Der er sagt nej i familien. Du kan selv ændre det' : 'En anden i familien har sagt nej, og kun den person kan ændre det';
    return `<div class="ms-raekke"><span><strong>${escapeHtml(navn(m))}</strong><br><span class="ms-lille">${under}</span></span>
        ${b.kanNej ? `<button type="button" class="btn-secondary btn-sm" data-billeder="nej" data-for="${m.id}" aria-label="Sig nej til billeder af ${escapeHtml(m.fornavn)}">${b.nej ? 'Sig også nej' : 'Sig nej'}</button>` : ''}
        ${b.kanOk ? `<button type="button" class="btn-secondary btn-sm" data-billeder="ok" data-for="${m.id}" aria-label="Tag nej til billeder af ${escapeHtml(m.fornavn)} tilbage">Fortryd nej</button>` : ''}</div>`;
}

function billederKlik(e) {
    const k = e.target.closest('[data-billeder]');
    if (!k) return;
    if (k.dataset.billeder === 'set') {
        billederLukket = true;
        try { localStorage.setItem(BILLEDER_SET, data.mig.mail); } catch { /* huskes, til siden lukkes */ }
        tegn();
        return status('Du kan altid sige nej til billeder nederst på siden.');
    }
    const m = data.medlemmer.find(x => x.id === Number(k.dataset.for));
    if (!m) return;
    goer(async () => {
        await kald(`/medlemmer/${m.id}/billeder`, 'PUT', { valg: k.dataset.billeder });
        await hent();
        const nu = data.medlemmer.find(x => x.id === m.id);
        status(nu && nu.billeder.nej ? k.dataset.billeder === 'nej' ? `Klubben må ikke vise billeder af ${m.fornavn}.` : `Dit nej er taget tilbage, men en anden i familien siger stadig nej for ${m.fornavn}.`
            : `Klubben må igen vise almindelige billeder af ${m.fornavn}.`);
    });
}

// ── Næste træning for hver i familien ──

const UGEDAG = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];

function naesteKort() {
    if (!data.medHold) return '';
    const mine = data.medlemmer.flatMap(m => m.hold.filter(h => h.status === 'plads').map(h => ({ m, h })));
    const tid = (x) => x.n.dato + x.n.fra;
    // De aflyste de næste to uger står altid med; ellers den næste træning på hvert hold
    const omTo = new Date(Date.parse(data.idag + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
    const liste = [...mine.filter(x => x.h.naeste).map(x => ({ ...x, n: x.h.naeste })).sort((a, b) => tid(a).localeCompare(tid(b))).slice(0, 6),
        ...mine.flatMap(x => x.h.aflyste.filter(a => a.dato <= omTo).map(a => ({ ...x, n: a, aflyst: true })))]
        .sort((a, b) => tid(a).localeCompare(tid(b)));
    const link = '<a class="ms-link" href="hold-oversigt.html#ugeplan">Se ugeplanen for alle hold</a>';
    if (!liste.length) return data.medlemmer.length ? `<p>${link}</p>` : '';
    const idag = new Date(data.idag + 'T00:00:00Z');
    return `
        <h2 class="ms-h2">Næste træning</h2>
        <section class="am-kort"><ul class="ms-naeste">${liste.map(({ m, h, n, aflyst }) => {
        const d = new Date(n.dato + 'T00:00:00Z');
        const om = Math.round((d - idag) / 86400000);
        const dag = om === 0 ? 'I dag' : om === 1 ? 'I morgen' : `${d.getUTCDate()}. ${MAANED[d.getUTCMonth()]}`;
        const hvornaar = `${dag} kl. ${n.fra.replace(':', '.')}–${n.til.replace(':', '.')}${n.hal ? `, ${escapeHtml(n.hal)}` : ''}`;
        return `<li${aflyst ? ' class="er-aflyst"' : ''}><span class="ms-blad" aria-hidden="true"><small>${UGEDAG[d.getUTCDay()]}</small><b>${d.getUTCDate()}</b></span>
                <span><strong>${escapeHtml(m.fornavn)}</strong>, ${escapeHtml(h.navn)}<br>${aflyst
        ? `<span class="maerke maerke--fare">Aflyst</span> <s>${hvornaar}</s>${n.besked ? `<span class="ms-tekst ms-besked">${escapeHtml(n.besked)}</span>` : ''}`
        : `<span class="ms-tekst">${hvornaar}</span>`}</span></li>`;
    }).join('')}</ul></section>${link}`;
}

// ── Arrangementer: sommerlejr, klubmesterskab … Reglerne står i backend/config/arrangementer.js ──

// De tre første i tid; resten bag en knap. Et, familien er tilmeldt eller mangler at
// betale, gemmes aldrig væk, og heller ikke et, hvor skemaet er åbent
const ARR_VIST = 3;
let arrAlle = false;

function arrangementerKort() {
    const liste = (data.arrangementer || []).filter(a => !arrInfo || a.id !== oensketArr);   // det valgte står øverst
    if (!liste.length) return '';
    const skylder = new Set(data.medlemmer.flatMap(m => (m.betaling ? m.betaling.krav : []).filter(k => k.rest > 0).map(k => k.arrangementId)));
    const vist = liste.filter((a, i) => i < ARR_VIST || a.mine.length || skylder.has(a.id) || (aabentArr && aabentArr.arr === a.id));
    const flere = liste.length - vist.length;
    return `<h2 class="ms-h2">Arrangementer</h2>${(arrAlle ? liste : vist).map(arrKort).join('')}
        ${flere ? `<button type="button" class="btn-secondary ms-bred" data-arrflere aria-expanded="${arrAlle}">${arrAlle ? 'Vis færre arrangementer' : `Flere arrangementer (${flere})`}</button>` : ''}`;
}

// Arrangementet fra linket, øverst på siden, til man er færdig med det
function arrOenske() {
    if (!arrInfo) return '';
    const a = (data.arrangementer || []).find(x => x.id === oensketArr);
    const luk = (tekst) => `<div class="am-knaprad"><button type="button" class="btn-secondary" data-arrluk>${tekst}</button></div>`;
    if (a) return `<h2 class="ms-h2">Tilmelding</h2>${arrKort(a)}${luk(a.mine.length ? 'Færdig' : 'Ikke nu')}`;
    // Ingen i familien kan tilmeldes: ingen medlemmer endnu, forkert alder, eller tilmeldingen er lukket
    return `<h2 class="ms-h2">Tilmelding</h2><section class="am-kort ms-arr">${arrTop(arrInfo)}
        <p class="ms-tekst">${!arrInfo.kan ? (arrInfo.aflyst ? 'Arrangementet er aflyst.' : 'Tilmeldingen er lukket.')
        : !data.medlemmer.length ? 'Tilføj først den, der skal med, herunder. Så kan du tilmelde bagefter.'
        : `${arrInfo.alderTekst ? `Aldersgrænse: ${escapeHtml(arrInfo.alderTekst.toLowerCase())}. ` : ''}Ingen i familien kan tilmeldes. Skal en anden med, så tilføj personen længere nede.`}</p></section>${luk('Ikke nu')}`;
}

const harValg = (a) => a.raekker.length > 0 || !!a.spoergsmaal;
const erAabent = (a, m) => aabentArr && aabentArr.arr === a.id && aabentArr.medlem === m.id;

function arrKort(a) {
    const plads = !a.kan ? '' : a.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>'
        : a.ledige != null && a.ledige <= 5 ? `<span class="maerke maerke--afventer">${a.ledige} ${a.ledige === 1 ? 'plads' : 'pladser'} tilbage</span>` : '';
    const medlem = (id) => data.medlemmer.find(m => m.id === id);
    const kan = a.kan ? a.passer.map(medlem) : [];
    const uden = a.kan ? a.udenFoedselsdato.map(medlem) : [];
    return `
        <section class="am-kort ms-arr" data-arr="${a.id}">
            ${arrTop(a)}
            ${a.aflyst ? '<p><span class="maerke maerke--afventer">Aflyst</span></p>' : `
            ${a.tekst ? `<p class="ms-arr__tekst">${escapeHtml(a.tekst)}</p>` : ''}
            <p class="ms-tekst">${[a.pris ? `<strong>${kr(a.pris)}</strong>${a.mine.length + kan.length > 1 ? ' pr. deltager' : ''}` : '', a.alderTekst, a.kan ? `Tilmeld senest ${kortDato(a.frist)}` : 'Tilmeldingen er lukket'].filter(Boolean).join('. ').replace('kr.</strong>. ', 'kr.</strong> ')} ${plads}</p>`}
            ${a.mine.map(t => arrMin(a, t, medlem(t.medlem_id))).join('')}
            ${uden.map(m => `<p class="ms-lille">${escapeHtml(m.fornavn)} kan ikke tilmeldes, før klubben har fødselsdatoen. Skriv til klubben.</p>`).join('')}
            ${arrTil(a, kan.filter(m => !erAabent(a, m)))}
            ${kan.filter(m => erAabent(a, m)).map(m => arrValg(a, m, null)).join('')}
        </section>`;
}

// Alene i familien? Så er der ingen tvivl om, hvem knappen gælder
const tilTekst = (m, fuldt) => {
    const hvem = data.medlemmer.length > 1 ? ` ${escapeHtml(m.fornavn)}` : '';
    return fuldt ? `Skriv${hvem} på venteliste` : `Tilmeld${hvem}`;
};

// Én knap til tilmelding. Er der flere, der kan tilmeldes, vælges personen i en liste ved siden af
function arrTil(a, kan) {
    if (!kan.length) return '';
    const flere = kan.length > 1;
    return `<div class="am-knaprad ms-arr__til">${flere ? `<label class="am-felt"><select aria-label="Hvem skal med til ${escapeHtml(a.navn)}?" data-arrhvem><option value="">Vælg hvem</option>${kan.map(m => `<option value="${m.id}">${escapeHtml(data.familier.length > 1 ? navn(m) : m.fornavn)}</option>`).join('')}</select></label>` : ''}
                <button type="button" class="${a.fuldt ? 'btn-secondary' : 'btn-primary'}" data-arrgoer="til"${flere ? '' : ` data-medlem-id="${kan[0].id}"`}>${flere ? (a.fuldt ? 'Skriv på venteliste' : 'Tilmeld') : tilTekst(kan[0], a.fuldt)}</button></div>`;
}

// En fra familien, der er tilmeldt
function arrMin(a, t, m) {
    const valg = [t.raekker.join(', '), t.svar].filter(Boolean).map(escapeHtml).join('<br>');
    const venter = t.status !== 'plads';
    const knapper = a.aflyst ? '' : [a.kan && harValg(a) ? ['ret', 'Ret'] : null, a.kan || venter ? ['fra', 'Meld fra'] : null].filter(Boolean)
        .map(([g, tekst]) => `<button type="button" class="ms-link ms-lille" data-arrgoer="${g}" data-medlem-id="${m.id}">${tekst}</button>`).join(' ');
    return `<div class="ms-hold"><div class="ms-hold__top"><strong>${escapeHtml(m.fornavn)}</strong>${a.aflyst ? '' : venter ? '<span class="maerke maerke--afventer">På venteliste</span>' : '<span class="maerke maerke--vundet">Tilmeldt</span>'}</div>
        ${valg ? `<p class="ms-tekst">${valg}</p>` : ''}
        ${erAabent(a, m) ? arrValg(a, m, t) : knapper ? `<div class="ms-arr__valg">${knapper}</div>`
        : a.aflyst ? '' : '<p class="ms-lille">Tilmeldingen er bindende nu. Skriv til klubben, hvis der er sket noget.</p>'}</div>`;
}

// Skemaet, når der er noget at vælge eller svare på. t: den tilmelding, der rettes
function arrValg(a, m, t) {
    return `<form class="ms-arr-valg ms-tilbud" data-medlem-id="${m.id}" data-ret="${t ? '1' : ''}">
        ${t ? '' : `<strong>${a.fuldt ? `Skriv ${escapeHtml(m.fornavn)} på venteliste` : `Tilmeld ${escapeHtml(m.fornavn)}`}</strong>`}
        ${a.raekker.length ? `<fieldset class="ms-valg"><legend>${a.flere_raekker ? 'Vælg en eller flere' : 'Vælg én'}</legend>${a.raekker.map(r => `<label><input type="${a.flere_raekker ? 'checkbox' : 'radio'}" name="raekke" value="${escapeHtml(r)}"${t && t.raekker.includes(r) ? ' checked' : ''}> ${escapeHtml(r)}</label>`).join('')}</fieldset>` : ''}
        ${a.spoergsmaal ? `<label class="am-felt">${escapeHtml(a.spoergsmaal)}<input type="text" name="svar" maxlength="200" value="${escapeHtml(t ? t.svar : '')}"></label>` : ''}
        ${t ? '' : arrVilkaar(a, m).filter(Boolean).map(l => `<p class="ms-lille">${escapeHtml(l)}</p>`).join('')}
        <div class="am-knaprad"><button type="submit" class="btn-primary">${t ? 'Gem' : a.fuldt ? 'Skriv på venteliste' : `Tilmeld ${escapeHtml(m.fornavn)}`}</button><button type="button" class="btn-secondary" data-arrgoer="fortryd" data-medlem-id="${m.id}">Fortryd</button></div></form>`;
}

// Det, man siger ja til: prisen, og hvor længe man kan melde fra
const arrVilkaar = (a, m) => (a.fuldt
    ? ['Der er fuldt lige nu. Klubben giver besked, når der er en plads.', a.pris ? `Det koster først noget, når ${m.fornavn} får pladsen: ${kr(a.pris)}` : '']
    : [a.pris ? `Det koster ${kr(a.pris)} Du kan betale bagefter her på siden.` : '', `Du kan melde fra til og med ${kortDato(a.frist)}. Derefter er tilmeldingen bindende.`]);

const visArr = (id) => { const k = document.querySelector(`[data-arr="${id}"]`); if (k) k.scrollIntoView({ block: 'start' }); };

function arrSend(a, m, valg, ret) {
    goer(async () => {
        const svar = ret ? await kald(`/arrangementer/${a.id}/tilmeld/${m.id}`, 'PUT', valg)
            : await kald(`/arrangementer/${a.id}/tilmeld`, 'POST', { medlem_id: m.id, ...valg });
        aabentArr = null;
        await hent(ret ? 'Rettelsen er gemt.' : svar.status === 'plads' ? `${m.fornavn} er tilmeldt ${a.navn}.${a.pris ? ' Betalingen står under "Skal betales".' : ''}`
            : `${m.fornavn} står på ventelisten til ${a.navn}. Klubben giver besked, når der er en plads.`);
    });
}

async function arrKlik(e) {
    if (e.target.closest('[data-arrluk]')) { saetArr(0); aabentArr = null; status(''); return tegn(); }
    if (e.target.closest('[data-arrflere]')) {
        arrAlle = !arrAlle;
        tegn();
        // Ved "Vis færre" bliver siden kortere: bliv ved knappen
        if (!arrAlle) document.querySelector('[data-arrflere]').scrollIntoView({ block: 'center' });
        return;
    }
    const k = e.target.closest('[data-arrgoer]');
    if (!k) return;
    const a = data.arrangementer.find(x => x.id === Number(k.closest('[data-arr]').dataset.arr));
    const liste = k.dataset.medlemId ? null : k.parentElement.querySelector('[data-arrhvem]');
    if (liste && !liste.value) {
        status('Vælg først, hvem der skal med.', true);
        return liste.focus();
    }
    const m = data.medlemmer.find(x => x.id === Number(liste ? liste.value : k.dataset.medlemId));
    if (!a || !m) return;
    const hvad = k.dataset.arrgoer;
    if (hvad === 'fortryd' || hvad === 'ret' || (hvad === 'til' && harValg(a))) {
        aabentArr = hvad === 'fortryd' ? null : { arr: a.id, medlem: m.id };
        status('');
        tegn();
        return visArr(a.id);
    }
    if (hvad === 'til') {
        if (await spoerg(a.fuldt ? `Skriv ${m.fornavn} på venteliste til ${a.navn}?` : `Tilmeld ${m.fornavn} til ${a.navn}?`, [arrTid(a), ...arrVilkaar(a, m)],
            a.fuldt ? 'Skriv på venteliste' : `Tilmeld ${m.fornavn}`)) arrSend(a, m, {}, false);
        return;
    }
    // Meld fra: hvad sker der med betalingen?
    const krav = m.betaling && m.betaling.krav.find(x => x.arrangementId === a.id);
    const betalt = krav ? krav.pris - krav.rest : 0;
    const paa = a.mine.find(t => t.medlem_id === m.id).status === 'plads';
    if (!await spoerg(`Meld ${m.fornavn} fra ${a.navn}?`, [paa ? 'Pladsen bliver ledig for andre.' : `${m.fornavn} tages af ventelisten.`,
        betalt > 0 ? `Klubben betaler ${kr(betalt)} tilbage.` : krav && krav.rest > 0 ? 'Så skal der ikke betales noget.' : ''], 'Meld fra')) return;
    goer(async () => {
        await kald(`/arrangementer/${a.id}/tilmeld/${m.id}`, 'DELETE');
        await hent(`${m.fornavn} er meldt fra ${a.navn}.`);
    });
}

function arrGem(e) {
    e.preventDefault();
    const f = e.target;
    const a = data.arrangementer.find(x => x.id === Number(f.closest('[data-arr]').dataset.arr));
    const m = data.medlemmer.find(x => x.id === Number(f.dataset.medlemId));
    const raekker = [...f.querySelectorAll('[name="raekke"]:checked')].map(i => i.value);
    if (a.raekker.length && !raekker.length) return status(a.flere_raekker ? 'Vælg mindst én.' : 'Vælg én.', true);
    arrSend(a, m, { raekker, svar: f.elements.svar ? f.elements.svar.value : '' }, f.dataset.ret === '1');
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
        ${data.familier.length > 1 ? '<h3 class="ms-h3">Voksne i familien</h3>' : ''}
        ${(f ? f.voksne : [{ navn: data.mig.navn, mail: data.mig.mail, mig: true }]).map(v => `
        <div class="ms-raekke"><span><strong>${escapeHtml(v.navn || v.mail)}</strong>${v.mig ? ' (dig)' : ''}${v.navn ? `<br><span class="ms-lille">${escapeHtml(v.mail)}${v.mig && data.mig.telefon ? `<br>${escapeHtml(data.mig.telefon)}` : ''}</span>` : ''}</span>
            ${v.mig ? '<button type="button" class="btn-secondary btn-sm" data-goer="profil">Ret</button>' : ''}</div>`).join('')}
        ${f ? f.inviteret.map(i => `
        <div class="ms-raekke"><span>${escapeHtml(i.mail)}<br><span class="ms-lille">Er inviteret, men har ikke svaret endnu</span></span>
            <button type="button" class="btn-secondary btn-sm" data-goer="fortryd" data-id="${i.id}">Træk tilbage</button></div>`).join('') : ''}
        ${f ? `
        <details class="ms-hjaelp"><summary>Giv den anden forælder adgang</summary>
        <form class="ms-inviter" data-familie="${f.id}">
            <label class="am-felt">Den anden forælders mail<input type="email" name="mail" maxlength="150" required>
                <small>Vi sender en mail med et link. Den anden forælder får sit eget login og kan se og rette det samme som dig i denne familie.</small></label>
            <button type="submit" class="btn-secondary">Send invitation</button>
        </form></details>` : ''}
        </section>`;
}

// Hvad koster holdet netop dette medlem? Med rabatten, når medlemmet går på flere hold
function prisTekst(m, h) {
    const t = m.betaling && m.betaling.tilbud[h.id];
    if (!t) return '';
    if (t.betal === 0) return `<p class="ms-pris"><strong>Gratis</strong><br><span class="ms-lille">${escapeHtml(m.fornavn)} er fritaget for kontingent.</span></p>`;
    return `<p class="ms-pris"><strong>${kr(t.betal)}</strong> for hele sæsonen${t.betal < t.fuld ? `<br><span class="ms-lille">Normalt ${kr(t.fuld)} Du får ${kr(t.fuld - t.betal)} i rabat for flere hold.</span>` : ''}</p>`;
}

const tiderListe = (h) => `<ul class="ms-tider">${(h.tidLinjer || []).length
    ? h.tidLinjer.map(t => `<li>${escapeHtml(t.dage)} <b>${escapeHtml(t.kl)}</b>${t.hal ? `, ${escapeHtml(t.hal)}` : ''}</li>`).join('')
    : '<li>Tiden er ikke lagt endnu</li>'}</ul>`;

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
            img.nextElementSibling.hidden = false;
        } catch { /* knappen og teksten står der stadig */ }
    }
}

// Holdene, der passer til medlemmet, først: et hold med aldersgruppen i navnet ("U9
// begyndere" til en U9), ellers ungdomshold til børn og de andre til voksne. Resten
// kan stadig vælges — det er kun rækkefølgen, der gættes på.
function delHold(m, ledige) {
    const barn = /^U/.test(m.aldersgruppe || '');
    if (!m.aldersgruppe) return { titel: 'Vælg et hold', passer: ledige, andre: [] };
    const iNavn = (h) => barn && new RegExp(`\\b${m.aldersgruppe}(?!\\d)`, 'i').test(h.navn.replace(/U\s+(?=\d)/gi, 'U'));
    const alder = ledige.filter(iNavn);
    const passer = alder.length ? alder : ledige.filter(h => (h.gruppe === 'ungdom') === barn);
    return passer.length ? { titel: alder.length ? `Hold til ${m.aldersgruppe}` : barn ? 'Ungdomshold' : 'Vælg et hold', passer, andre: ledige.filter(h => !passer.includes(h)) }
        : { titel: 'Vælg et hold', passer: ledige, andre: [] };
}

// Holdets navn åbner holdets side (hold.html): beskrivelse, billeder og træner
const holdLink = (navn) => `<a class="ho-navn" href="hold.html?hold=${encodeURIComponent(navn)}&fra=minside">${escapeHtml(navn)}</a>`;

// ── Tilbud om plads (backend/config/tilbud.js) ──
// Ét kort øverst med en kort række pr. spiller og "Ja tak til alle". Detaljer og de
// andre svar vises først, når man trykker på en spiller: en familie med fire spillere
// skal kunne klare det på en telefon.
let aabentPlads = null;   // id på det tilbud, der er foldet ud
const TAL = ['', '', 'begge', 'alle tre', 'alle fire', 'alle fem', 'alle seks'];
const SVAR_MAERKE = { ja: ['vundet', 'Ja tak'], andet: ['neutral', 'Andet hold ønsket'], stop: ['neutral', 'Stopper'], nej: ['neutral', 'Nej tak'], udloebet: ['neutral', 'Fristen er gået'] };
const langDato = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}. ${['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'][m - 1]}`; };
const pladsHvem = (t) => { const m = data.medlemmer.find(x => x.id === t.medlem_id); return m ? { ...m, erMig: !!m.mail && m.mail.toLowerCase() === data.mig.mail } : { fornavn: 'Spilleren' }; };
const kortTid = (t) => (t.tidLinjer || []).map(l => `${escapeHtml(l.dage)} <b>${escapeHtml(l.kl)}</b>`).join(' og ');

function pladserKort() {
    const alle = data.tilbud || [];
    if (!alle.length) return '';
    const aabne = alle.filter(t => t.status === 'aabent' && t.kan);
    const svarede = alle.filter(t => !aabne.includes(t));
    const kommende = alle.some(t => t.kommende);
    const saeson = [...new Set(alle.map(t => t.saeson))];
    const sum = (liste) => liste.reduce((n, t) => n + (t.pris || 0), 0);
    const svaret = (t) => {
        const m = pladsHvem(t), [farve, tekst] = SVAR_MAERKE[t.status] || SVAR_MAERKE.udloebet;
        const under = t.status === 'ja' ? `${escapeHtml(t.hold)}${t.pris ? ` · ${kr(t.pris)}` : ''}${kortTid(t) ? ` · ${kortTid(t)}` : ''}`
            : t.status === 'andet' ? `Klubben vender tilbage om et andet hold end ${escapeHtml(t.hold)}.${t.besked ? ` I skrev: "${escapeHtml(t.besked)}"` : ''}`
                : t.status === 'stop' ? `Klubben har fået besked om, at ${escapeHtml(m.fornavn)} stopper efter sæsonen.` : `${escapeHtml(t.hold)}. Skriv til klubben, hvis I stadig vil have pladsen.`;
        return `<div class="ms-hold"><div class="ms-hold__top"><strong>${escapeHtml(m.fornavn)}${m.erMig ? ' (dig)' : ''}</strong><span class="maerke maerke--${farve}">${tekst}</span></div><p class="ms-lille">${under}</p></div>`;
    };
    // Alle har svaret: en kort kvittering
    if (!aabne.length) {
        const ja = svarede.filter(t => t.status === 'ja');
        return `<section class="am-kort ms-pladser">
            <h2 class="ms-h2">${kommende ? `Næste sæson ${escapeHtml(saeson.join(' og '))}` : 'Tilbud om plads'}</h2>
            ${svarede.map(svaret).join('')}
            ${sum(ja) ? `<div class="ms-pladser__sum"><p class="ms-lille">I alt ${kr(sum(ja))} for sæsonen. Betalingen står under Betaling her på siden.</p></div>` : ''}
        </section>`;
    }
    const frist = aabne.map(t => t.frist).sort()[0];
    const kanAlle = aabne.length > 1 && aabne.every(t => t.maaSvare);
    const aaben = (t) => {
        const m = pladsHvem(t), ud = aabentPlads === t.id;
        return `<div class="ms-hold" data-plads="${t.id}"><div class="ms-hold__top"><strong>${escapeHtml(m.fornavn)}${m.erMig ? ' (dig)' : ''}</strong><span class="maerke maerke--afventer">Mangler svar</span></div>
            ${ud ? `<ul class="ms-tider"><li>${holdLink(t.hold)}</li>${(t.tidLinjer || []).map(l => `<li>${escapeHtml(l.dage)} <b>${escapeHtml(l.kl)}</b>${l.hal ? `, ${escapeHtml(l.hal)}` : ''}</li>`).join('')}</ul>
            <p class="ms-lille">${t.rykker ? `${escapeHtml(m.fornavn)} rykker op fra ${escapeHtml(t.rykker.fra)} til ${escapeHtml(t.rykker.til)}. ` : ''}${t.traener ? `Træner: ${escapeHtml(t.traener)}.` : ''}
                ${t.pris ? `<br>${kr(t.pris)} for hele sæsonen${t.fuld > t.pris ? ` (normalt ${kr(t.fuld)})` : ''}${t.senest ? `, betales senest ${langDato(t.senest)}` : ''}. Et ja kan fortrydes indtil ${data.proeveMaaneder || 2} måneder efter første træning.` : ''}
                <br>Svar senest ${langDato(t.frist)}.</p>
            ${t.maaSvare ? `<label class="am-felt ms-pladser__besked">Besked til klubben (valgfrit)<textarea rows="2" maxlength="500" data-besked placeholder="Fx hvilke dage der passer bedre"></textarea></label>
            <div class="ms-pladser__svar"><button type="button" class="btn-primary" data-svar-plads="ja">Ja tak, ${escapeHtml(m.fornavn)} tager pladsen</button>
                <button type="button" class="btn-secondary" data-svar-plads="andet">Vi vil gerne et andet hold</button>
                ${t.svar.includes('stop') ? `<button type="button" class="btn-secondary" data-svar-plads="stop">${escapeHtml(m.fornavn)} stopper i klubben</button>` : ''}</div>`
        : `<p class="ms-tekst">En voksen i familien skal svare for ${escapeHtml(m.fornavn)}.</p>`}
            <button type="button" class="ms-link ms-lille" data-svar-plads="luk">Luk</button>`
        : `<ul class="ms-tider"><li>${escapeHtml(t.hold)}</li>${kortTid(t) ? `<li>${kortTid(t)}</li>` : ''}</ul>
            <div class="ms-hold__bund"><span class="ms-lille">${t.pris ? kr(t.pris) : ''}</span><button type="button" class="ms-link ms-lille" data-svar-plads="aabn">Se mere, eller svar noget andet</button></div>
            ${!kanAlle && t.maaSvare ? `<div class="ms-pladser__svar"><button type="button" class="btn-primary" data-svar-plads="ja">Ja tak til ${escapeHtml(m.fornavn)}</button></div>` : ''}
            ${t.maaSvare ? '' : `<p class="ms-tekst">En voksen i familien skal svare for ${escapeHtml(m.fornavn)}.</p>`}`}</div>`;
    };
    const jaSum = sum(svarede.filter(t => t.status === 'ja'));
    return `<section class="am-kort ms-betaling ms-pladser">
        <h2 class="ms-h2">${kommende ? 'Pladser til næste sæson' : aabne.length > 1 ? 'Tilbud om pladser' : 'Tilbud om plads'}</h2>
        <p class="ms-tekst">${kommende ? `Sæson ${escapeHtml(saeson.join(' og '))}. ` : ''}Svar senest <strong>${langDato(frist)}</strong>, så ${aabne.length > 1 ? 'er pladserne jeres' : 'er pladsen jeres'}. Indtil da holder klubben ${aabne.length > 1 ? 'dem' : 'den'} til jer.</p>
        ${aabne.map(aaben).join('')}
        ${svarede.map(svaret).join('')}
        <div class="ms-pladser__sum">${kanAlle ? `<button type="button" class="${aabentPlads ? 'btn-secondary' : 'btn-primary'} ms-bred" data-svar-plads="alle">Ja tak til ${TAL[aabne.length] || `alle ${aabne.length}`}</button>` : ''}
            ${sum(aabne) || jaSum ? `<p class="ms-lille">${sum(aabne) ? `${kanAlle ? 'I alt' : 'Pris'} ${kr(sum(aabne))} for sæsonen.` : ''}${jaSum ? ` I har sagt ja til ${kr(jaSum)}.` : ''} Der skal først betales, når I har sagt ja.</p>` : ''}</div>
    </section>`;
}

async function pladsKlik(e) {
    const k = e.target.closest('[data-svar-plads]');
    if (!k) return;
    const hvad = k.dataset.svarPlads;
    const raekke = k.closest('[data-plads]');
    const t = raekke && data.tilbud.find(x => x.id === Number(raekke.dataset.plads));
    if (hvad === 'aabn' || hvad === 'luk') { aabentPlads = hvad === 'aabn' ? t.id : null; tegn(); return; }
    const aabne = data.tilbud.filter(x => x.status === 'aabent' && x.kan);
    const valgte = hvad === 'alle' ? aabne : [t];
    const svar = hvad === 'alle' ? 'ja' : hvad;
    const navne = valgte.map(x => pladsHvem(x).fornavn);
    const pris = valgte.reduce((n, x) => n + (x.pris || 0), 0);
    const besked = raekke && raekke.querySelector('[data-besked]') ? raekke.querySelector('[data-besked]').value : '';
    const fornavn = navne[0];
    const ok = svar === 'ja' ? await spoerg(valgte.length > 1 ? `Sig ja til ${TAL[valgte.length] || 'alle'} pladser?` : `Sig ja til pladsen på ${t.hold}?`,
        [...valgte.map(x => `${pladsHvem(x).fornavn}: ${x.hold}${x.pris ? `, ${kr(x.pris)}` : ''}`),
            pris ? `I alt ${kr(pris)} for sæsonen. Et ja kan fortrydes indtil ${data.proeveMaaneder || 2} måneder efter første træning.` : ''], 'Ja tak')
        : svar === 'andet' ? await spoerg(`Bed om et andet hold til ${fornavn}?`, ['Klubben får besked og vender tilbage med et andet hold.', besked ? '' : 'Skriv gerne i beskedfeltet, hvad der passer bedre.'], 'Send til klubben')
            : await spoerg(`Stopper ${fornavn} i klubben?`, [`Klubben får besked om, at ${fornavn} ikke fortsætter. Pladsen gives til en anden. ${fornavn} kan træne med resten af sæsonen og meldes derefter ud af klubben.`], `Ja, ${fornavn} stopper`);
    if (!ok) return;
    goer(async () => {
        try {
            await kald('/tilbud/svar', 'POST', { ider: valgte.map(x => x.id), svar, besked });
        } catch (e) {
            // Siden viser det, der gælder nu, så næste tryk ikke rammer det samme forældede tilbud
            aabentPlads = null;
            await hent().catch(() => {});
            throw e;
        }
        aabentPlads = null;
        await hent(svar === 'ja' ? (valgte.length > 1 ? 'Tak. Pladserne er jeres.' : `Tak. ${fornavn} har pladsen på ${t ? t.hold : valgte[0].hold}.`)
            : svar === 'andet' ? 'Klubben har fået besked og vender tilbage.' : `Klubben har fået besked om, at ${fornavn} stopper.`);
    });
}

function tilbudKort(m, h) {
    const plads = h.fuldt ? '<span class="maerke maerke--afventer">Fuldt</span>'
        : h.ledige != null && h.ledige <= 3 ? `<span class="maerke maerke--afventer">${h.ledige} ${h.ledige === 1 ? 'plads' : 'pladser'} tilbage</span>`
            : '<span class="maerke maerke--vundet">Ledige pladser</span>';
    return `<div class="ms-tilbud"><div class="ms-hold__top"><strong>${holdLink(h.navn)}</strong>${plads}</div>
        ${tiderListe(h)}
        ${h.traener ? `<p class="ms-lille">Træner: ${escapeHtml(h.traener)}</p>` : ''}
        ${prisTekst(m, h)}
        <button type="button" class="${h.fuldt ? 'btn-secondary' : 'btn-primary'}" data-goer="til" data-hold="${h.id}">${tilTekst(m, h.fuldt)}</button></div>`;
}

function vaelgHold(m, ledige) {
    const { titel, passer, andre } = delHold(m, ledige);
    return `<div class="ms-vaelg"><h4>${escapeHtml(titel)}</h4>
        ${passer.map(h => tilbudKort(m, h)).join('')}
        ${andre.length ? `<details class="ms-andre"><summary>Vis andre hold (${andre.length})</summary>${andre.map(h => tilbudKort(m, h)).join('')}</details>` : ''}</div>`;
}

// Er holdet betalt? Selve betalingen står samlet øverst på siden
function kravMaerke(k) {
    if (!k) return '';
    if (k.fritaget) return '<span class="maerke maerke--neutral">Fritaget for kontingent</span>';
    if (k.rest > 0 && k.senest) return `<span class="maerke maerke--neutral">${kr(k.rest)} senest ${langDato(k.senest)}</span>`;
    return k.rest > 0 ? `<span class="maerke maerke--afventer">Mangler ${kr(k.rest)}</span>` : '<span class="maerke maerke--vundet">Betalt</span>';
}

function medlemKort(m) {
    const aaben = aabentMedlem && aabentMedlem.id === m.id ? aabentMedlem.hvad : null;
    const paa = new Set(m.hold.map(h => h.id));
    const ledige = data.hold.filter(h => !paa.has(h.id));
    const krav = m.betaling ? m.betaling.krav : [];
    return `
        <section class="am-kort ms-medlem" data-medlem="${m.id}">
            <div class="ms-medlem__top"><h3 class="ms-h3">${escapeHtml(navn(m))}</h3>${m.aldersgruppe ? `<span class="maerke maerke--neutral">${escapeHtml(m.aldersgruppe)}</span>` : ''}</div>
            ${m.hold.map(h => `
            <div class="ms-hold"><div class="ms-hold__top"><strong>${holdLink(h.navn)}</strong>${h.status === 'venteliste' ? '<span class="maerke maerke--afventer">På venteliste</span>' : kravMaerke(krav.find(k => k.holdId === h.id))}</div>
                ${tiderListe(h)}
                <div class="ms-hold__bund"><span class="ms-lille">${h.traener ? `Træner: ${escapeHtml(h.traener)}` : ''}</span>
                <button type="button" class="ms-link ms-lille" data-goer="fra" data-hold="${h.id}">Meld fra</button></div></div>`).join('')}
            ${krav.filter(k => !k.arrangementId && !k.fritaget && !paa.has(k.holdId)).map(k => `
            <div class="ms-hold"><div class="ms-hold__top"><strong>${escapeHtml(k.hold)}</strong>${kravMaerke(k)}</div><p class="ms-lille">Ikke på holdet længere. Kontingentet gælder hele sæsonen ${escapeHtml(k.saeson)}.</p></div>`).join('')}
            ${data.medHold && !m.hold.length ? '<p class="ms-tekst">Er ikke på et hold lige nu.</p>' : ''}
            <div class="am-knaprad">
                ${data.medHold && ledige.length ? `<button type="button" class="${m.hold.length || aaben === 'hold' ? 'btn-secondary' : 'btn-primary'} btn-sm" data-goer="hold" aria-expanded="${aaben === 'hold'}">${aaben === 'hold' ? 'Luk holdlisten' : m.hold.length ? 'Vælg et hold mere' : 'Vælg et hold'}</button>` : ''}
                <button type="button" class="btn-secondary btn-sm" data-goer="ret" aria-expanded="${aaben === 'ret'}">${aaben === 'ret' ? 'Luk' : 'Ret oplysninger'}</button>
            </div>
            ${aaben === 'hold' ? vaelgHold(m, ledige) : ''}
            ${data.medHold && (data.aftale || []).length && (aaben === 'hold' || !ledige.length) ? `<p class="ms-lille ms-aftale">På nogle hold spørger man klubben om plads: ${data.aftale.filter(h => !paa.has(h.id)).map(h => holdLink(h.navn)).join(', ')}.</p>` : ''}
            ${aaben === 'ret' ? `
            <form class="ms-ret">
                ${m.selvoprettet ? `
                <div class="am-felter">
                    <label class="am-felt">Fornavn<input type="text" name="fornavn" maxlength="80" value="${escapeHtml(m.fornavn)}" required></label>
                    <label class="am-felt">Efternavn<input type="text" name="efternavn" maxlength="80" value="${escapeHtml(m.efternavn)}" required></label>
                </div>
                <div class="am-felter">
                    <label class="am-felt">Fødselsdato<input type="date" name="foedselsdato" value="${escapeHtml(m.foedselsdato || '')}" required></label>
                    <label class="am-felt">Køn (valgfrit)<select name="koen"><option value="">Ikke valgt</option><option value="k"${m.koen === 'k' ? ' selected' : ''}>Pige / kvinde</option><option value="m"${m.koen === 'm' ? ' selected' : ''}>Dreng / mand</option></select></label>
                </div>` : `<p class="ms-tekst">${m.foedselsdato ? `Født ${dato(m.foedselsdato)}. ` : ''}Er navn eller fødselsdato forkert, så skriv til klubben.</p>`}
                <div class="am-felter">
                    <label class="am-felt">${escapeHtml(m.fornavn)}s mail (valgfrit)<input type="email" name="mail" maxlength="150" value="${escapeHtml(m.mail || '')}"></label>
                    <label class="am-felt">${escapeHtml(m.fornavn)}s telefon (valgfrit)<input type="tel" name="telefon" maxlength="25" value="${escapeHtml(m.telefon || '')}"></label>
                </div>
                <label class="am-felt">Adresse<input type="text" name="adresse" maxlength="150" autocomplete="street-address" value="${escapeHtml(m.adresse || '')}"></label>
                <div class="am-felter">
                    <label class="am-felt">Postnr.<input type="text" name="postnr" maxlength="10" inputmode="numeric" autocomplete="postal-code" value="${escapeHtml(m.postnr || '')}"></label>
                    <label class="am-felt">By<input type="text" name="bynavn" maxlength="80" autocomplete="address-level2" value="${escapeHtml(m.bynavn || '')}"></label>
                </div>
                <div class="am-knaprad"><button type="submit" class="btn-primary">Gem</button></div>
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
        tegn();
        return visKort(m.id);
    }
    const holdId = Number(k.dataset.hold);
    if (hvad === 'til') {
        const h = data.hold.find(x => x.id === holdId);
        if (h) tilmeld([m], h);
    }
    if (hvad === 'fra') {
        const h = m.hold.find(x => x.id === holdId);
        if (h) meldFra(m, h);
    }
}

// Vælg hvem (når der er flere at vælge imellem), se prisen, og sig ja: js/tilmeld-hold.js.
// En tilmelding giver pladsen med det samme og kontingent for hele sæsonen
async function tilmeld(medlemmer, h) {
    const svar = await window.TilmeldHold.spoerg(h, medlemmer, (m) => kald(`/hold/${h.id}/tilmeld`, 'POST', { medlem_id: m.id }));
    if (h.navn === oensketHold && tokenNu) saetOenske('');   // også ved Fortryd: der spørges kun én gang. Logget ud imens: holdet huskes
    if (!svar) return;
    aabentMedlem = null;
    goer(() => hent(window.TilmeldHold.kvittering(svar.medlem, h, svar.status)));
}

async function meldFra(m, h) {
    // Teksten om kontingent skal passe til, hvad der faktisk mangler: intet krav
    // (hold uden pris, venteliste) = ingen tekst; intet betalt og under
    // 2 måneder på holdet = kravet forsvinder; derefter bliver det stående
    const krav = m.betaling && m.betaling.krav.find(k => k.holdId === h.id && k.saeson === h.saeson);
    const omKontingent = !krav || krav.fritaget ? ''
        : krav.bortfalder ? `Så skal der ikke betales for ${h.navn}.${krav.mere ? ` Rabatten for flere hold falder væk, så ${m.fornavn}s andre hold koster ${kr(krav.mere)} mere.` : ''}`
        : krav.rest <= 0 ? 'Kontingentet for sæsonen er betalt.'
        : krav.rest < krav.pris ? `Kontingentet gælder hele sæsonen, og de sidste ${kr(krav.rest)} skal stadig betales.`
        : `${m.fornavn} har været på holdet i mere end 2 måneder, så kontingentet på ${kr(krav.rest)} skal stadig betales, også efter framelding.`;
    const klubben = `klubben${data.kontakt ? ` på ${data.kontakt}` : ''}`;
    if (!await spoerg(`Meld ${m.fornavn} fra ${h.navn}?`, [h.status === 'plads' ? 'Pladsen bliver ledig for andre.' : `${m.fornavn} tages af ventelisten.`,
        omKontingent, krav && !krav.fritaget && !krav.bortfalder ? `Er der noget galt, så kontakt ${klubben}.` : ''], 'Meld fra')) return;
    goer(async () => {
        await kald(`/hold/${h.id}/tilmeld/${m.id}`, 'DELETE');
        aabentMedlem = null;
        await hent(`${m.fornavn} er meldt fra ${h.navn}.`);
    });
}

function medlemGem(e) {
    e.preventDefault();
    const kort = e.target.closest('[data-medlem]');
    if (!kort || !e.target.classList.contains('ms-ret')) return;
    const body = Object.fromEntries([...e.target.elements].filter(x => x.name).map(x => [x.name, x.value]));
    goer(async () => {
        await kald(`/medlemmer/${kort.dataset.medlem}`, 'PUT', body);
        aabentMedlem = null;
        await hent('Oplysningerne er gemt.');
    });
}

function voksenKlik(e) {
    const k = e.target.closest('.ms-voksne [data-goer]');
    if (!k) return;
    if (k.dataset.goer === 'profil') {
        el('msProfilTitel').textContent = 'Dine oplysninger';
        el('msProfilTekst').hidden = el('msProfilTrin').hidden = true;
        el('msProfilFortryd').hidden = false;
        el('msProfilForm').elements.navn.value = data.mig.navn;
        el('msProfilForm').elements.telefon.value = data.mig.telefon;
        visDel('msProfil');
    }
    if (k.dataset.goer === 'fortryd') {
        goer(async () => { await kald(`/invitationer/${k.dataset.id}`, 'DELETE'); await hent('Invitationen er trukket tilbage.'); });
    }
}
