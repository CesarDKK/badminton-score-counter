/* opstilling.badmintonapp.dk — klientlogik.

   Forløb: klub → hold → trup (hvem kan) → opstilling (Auto eller i hånden).
   Reglerne ligger i opstilling-regler.js; her er kun visning og tilstand.
   Der gemmes intet på serveren: opstillingen ligger i adressen, så et link
   kan deles. */

(() => {
    'use strict';

    const R = window.OpstillingRegler;
    const $ = (id) => document.getElementById(id);
    const el = {
        form: $('soegForm'), klub: $('klub'), soegKnap: $('soegKnap'), besked: $('besked'),
        klubValg: $('klubValg'), klubliste: $('klubliste'),
        fremdrift: $('fremdrift'), fremdriftTekst: $('fremdriftTekst'), barFill: $('barFill'), fremdriftMeta: $('fremdriftMeta'),
        holdValg: $('holdValg'), klubNavn: $('klubNavn'), klubMeta: $('klubMeta'), holdliste: $('holdliste'),
        holdVisning: $('holdVisning'), tilbage: $('tilbage'), holdNavn: $('holdNavn'), holdMeta: $('holdMeta'),
        modelFelt: $('modelFelt'), model: $('model'), kamp: $('kamp'),
        trup: $('trup'), pointStatus: $('pointStatus'),
        tilfoejForm: $('tilfoejForm'), tilfoej: $('tilfoej'), klubSpillere: $('klubSpillere'), tilfoejNote: $('tilfoejNote'),
        antal: $('antal'), antalFelt: $('antalFelt'), mixKol: $('mixKol'), autoKnap: $('autoKnap'), autoNote: $('autoNote'), forslag: $('forslag'),
        rydKnap: $('rydKnap'), holdtal: $('holdtal'), pladser: $('pladser'), fund: $('fund'),
        indsaet: $('indsaet'), indsaetKnap: $('indsaetKnap'),
        kandidatKnap: $('kandidatKnap'), kandidatNote: $('kandidatNote'), kandidatHylster: $('kandidatHylster'), kandidater: $('kandidater'),
        kandidatFod: $('kandidatFod'), kandidatTilfoej: $('kandidatTilfoej'), kandidatAfvist: $('kandidatAfvist'),
        fordeling: $('fordeling'), fordelingNote: $('fordelingNote'),
        overblikKnap: $('overblikKnap'), overblik: $('overblik'), overblikTilbage: $('overblikTilbage'), overblikNavn: $('overblikNavn'),
        overblikMeta: $('overblikMeta'), periode: $('periode'), prioritet: $('prioritet'), overblikCsv: $('overblikCsv'),
        overblikUdskriv: $('overblikUdskriv'), overblikStatus: $('overblikStatus'), overblikIndhold: $('overblikIndhold'),
        seddel: $('seddel'), kopierTekst: $('kopierTekst'), kopierLink: $('kopierLink'), udskriv: $('udskriv')
    };

    // ── Tilstand ────────────────────────────────────────────────────────────
    let saeson = null;          // fx "2026"
    let klub = null;            // { id, navn }
    let data = null;            // svaret fra /api/opstilling/klub
    let hold = null;            // det valgte hold
    let raekke = null;          // R.laesRaekke(...) for holdet
    let format = null;          // '4spillere' | '4spillere8' | 'u9_3spillere' | '2plus2' | '4plus2' | '4plus2_u11' | '4plus3'
    let trup = [];              // [{ id, navn, kampe, sidst, koen, kan, profil, manuel, status }]
    let ops = null;             // { singler, doubler } — eller { pladser } i de blandede formater
    let forslag = [];
    let hentGen = 0;            // svar fra en ældre hentning kasseres
    let pollTimer = null;
    let pointTimer = null;
    let fraUrl = null;          // tilstand fra adressen, bruges én gang når holdet er klar
    const profilCache = new Map();   // spillerId → profil, deles mellem holdvisning og overblik
    const forrigeSaeson = new Map();   // klubId → sidste sæsons klubdata (eller null)
    let kandidatGen = 0;
    let kandidatListe = [];
    const kandidatMap = new Map();     // alle fundne og indsatte spillere til det valgte hold
    let indsatHtml = '';               // HTML fra udklipsholderen — her står spillernes links
    let overblikAktiv = false;
    let overblikGen = 0;
    let overblikData = [];      // det viste overblik — bruges til CSV

    const nf = new Intl.NumberFormat('da-DK');
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const vis = (node, synlig) => { node.hidden = !synlig; };
    const profilUrl = (id) => `https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#${encodeURIComponent(id)}`;

    function besked(tekst, erFejl) {
        el.besked.textContent = tekst || '';
        el.besked.classList.toggle('fejl', !!erFejl);
    }

    async function api(sti, valg) {
        const res = await fetch(sti, valg);
        let json = null;
        try { json = await res.json(); } catch { /* tomt svar */ }
        return { status: res.status, json: json || {} };
    }

    // ── Spillerens tal: det hentede, medmindre holdlederen har rettet det ────
    const tal = (s, felt) => {
        const m = s.manuel && s.manuel[felt];
        if (typeof m === 'number') return m;
        const v = s.profil ? s.profil[KILDE[felt]] : null;
        return typeof v === 'number' ? v : null;
    };
    const koen = (s) => (s.manuel && s.manuel.koen) || s.koen || null;
    const KILDE = { niveau: 'niveauStart', single: 'single', double: 'double', mix: 'mix' };
    const blandet = () => R.erBlandet(format);
    const talFelter = () => (blandet() ? ['niveau', 'single', 'double', 'mix'] : ['niveau', 'single', 'double']);

    function kontekst() {
        const spillere = {};
        for (const s of trup) {
            spillere[s.id] = {
                id: s.id, navn: s.navn,
                niveau: tal(s, 'niveau'), single: tal(s, 'single'), double: tal(s, 'double'), mix: tal(s, 'mix'),
                alder: s.profil ? s.profil.alder : null,
                bogstav: s.profil ? s.profil.bogstav : null,
                koen: koen(s), kampe: s.kampe || 0
            };
        }
        return {
            format, alder: raekke.alder, bogstav: raekke.bogstav, pigehold: raekke.pigehold,
            holdMax: raekke.holdMax, bedsteMax: raekke.bedsteMax, drengMax: raekke.drengMax, pigeMax: raekke.pigeMax, spillere
        };
    }

    // ── Adressen ────────────────────────────────────────────────────────────
    function laesUrl() {
        const q = new URLSearchParams(location.search);
        const liste = (n) => (q.get(n) || '').split('.').filter(Boolean);
        return {
            klubId: q.get('klub'), klubNavn: q.get('navn'), hold: q.get('hold'), model: q.get('m'), kamp: q.get('kamp'),
            ekstra: liste('t'), fra: liste('fra'),
            singler: q.has('s') ? q.get('s').split('.').map((x) => (x === '0' || !x ? null : x)) : null,
            doubler: q.has('d') ? q.get('d').split('.').map((p) => p.split('-').map((x) => (x === '0' || !x ? null : x))) : null,
            pladser: q.has('o') ? q.get('o').split('.').map((p) => p.split('-').map((x) => (x === '0' || !x ? null : x))) : null,
            manuel: liste('p').map((x) => x.split(':')), koen: liste('g').map((x) => x.split(':')),
            vis: q.get('vis'), periode: q.get('periode'), prioritet: q.get('pri')
        };
    }

    function opsTilQuery(q, o) {
        if (o.pladser) q.set('o', o.pladser.map((p) => p.map((x) => x || '0').join('-')).join('.'));
        else {
            q.set('s', o.singler.map((x) => x || '0').join('.'));
            q.set('d', o.doubler.map((p) => `${p[0] || '0'}-${p[1] || '0'}`).join('.'));
        }
    }

    function skrivUrl() {
        const q = new URLSearchParams();
        if (klub) { q.set('klub', klub.id); q.set('navn', klub.navn); }
        if (overblikAktiv) { q.set('vis', 'overblik'); q.set('periode', el.periode.value); q.set('pri', el.prioritet.value); }
        else if (hold) {
            q.set('hold', hold.noegle);
            if (format === '4spillere' || format === '4spillere8') q.set('m', format === '4spillere' ? '2' : '4');
            if (el.kamp.value) q.set('kamp', el.kamp.value);
            const faste = new Set(hold.spillere.map((s) => s.id));
            const ekstra = trup.filter((s) => !faste.has(s.id)).map((s) => s.id);
            if (ekstra.length) q.set('t', ekstra.join('.'));
            const fra = trup.filter((s) => !s.kan).map((s) => s.id);
            if (fra.length) q.set('fra', fra.join('.'));
            if (ops && R.brugte(ops).length) opsTilQuery(q, ops);
            const FELTER = ['niveau', 'single', 'double', 'mix'];
            const man = trup.filter((s) => s.manuel && FELTER.some((f) => typeof s.manuel[f] === 'number'))
                .map((s) => [s.id, ...FELTER.map((f) => (typeof s.manuel[f] === 'number' ? s.manuel[f] : ''))].join(':').replace(/:+$/, ''));
            if (man.length) q.set('p', man.join('.'));
            const kn = trup.filter((s) => s.manuel && s.manuel.koen).map((s) => `${s.id}:${s.manuel.koen}`);
            if (kn.length) q.set('g', kn.join('.'));
        }
        const ny = q.toString();
        history.replaceState(null, '', ny ? `?${ny}` : location.pathname);
    }

    // ── Klub ────────────────────────────────────────────────────────────────
    async function soeg(e) {
        e.preventDefault();
        const q = el.klub.value.trim();
        if (q.length < 2) return;
        el.soegKnap.disabled = true;
        besked('Søger …');
        vis(el.klubValg, false);
        try {
            const { status, json } = await api(`/api/clubs?q=${encodeURIComponent(q)}`);
            if (status !== 200) return besked(json.fejl || 'Søgningen fejlede.', true);
            const klubber = json.klubber || [];
            if (!klubber.length) return besked('Ingen klubber matcher. Prøv en anden stavemåde.', true);
            if (klubber.length === 1) return vaelgKlub(klubber[0]);
            besked('');
            el.klubliste.innerHTML = klubber.map((k, i) => `<button type="button" class="klubvalg" data-i="${i}">${esc(k.navn)}</button>`).join('');
            el.klubliste.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => vaelgKlub(klubber[Number(b.dataset.i)])));
            vis(el.klubValg, true);
        } catch {
            besked('Kunne ikke få forbindelse. Prøv igen.', true);
        } finally {
            el.soegKnap.disabled = false;
        }
    }

    function vaelgKlub(k) {
        klub = { id: String(k.id), navn: k.navn };
        hold = null; ops = null; trup = [];
        el.klub.value = k.navn;
        vis(el.klubValg, false);
        hentKlub();
    }

    async function hentKlub() {
        const gen = ++hentGen;
        clearTimeout(pollTimer);
        besked('');
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, false);
        const sti = `/api/opstilling/klub?clubId=${encodeURIComponent(klub.id)}&clubName=${encodeURIComponent(klub.navn)}&season=${saeson}`;
        let svar;
        try { svar = await api(sti); } catch { return besked('Kunne ikke få forbindelse. Prøv igen.', true); }
        if (gen !== hentGen) return;

        if (svar.status === 200) {
            vis(el.fremdrift, false);
            data = svar.json.data;
            klub.navn = data.klub || klub.navn;
            skrivUrl();
            return visHoldliste(svar.json);
        }
        if (svar.status === 202) return foelgJob(svar.json.job, gen);
        vis(el.fremdrift, false);
        besked(svar.json.fejl || 'Kunne ikke hente klubben.', true);
    }

    const FASER = { 'i kø': 'Venter i kø', starter: 'Starter', raekker: 'Finder klubbens rækker', hold: 'Finder holdene', kampprogram: 'Henter kampprogrammer', holdsedler: 'Læser holdsedler' };

    function foelgJob(job, gen) {
        vis(el.fremdrift, true);
        const tegn = (j) => {
            el.fremdriftTekst.textContent = j.status === 'venter' && j.koePlads
                ? `Venter i kø — ${j.koePlads} foran.`
                : `${FASER[j.fase] || j.fase} …`;
            const andel = j.total ? j.faerdig / j.total : 0;
            const vaegt = { raekker: [0, 0.02], hold: [0.02, 0.15], kampprogram: [0.15, 0.3], holdsedler: [0.3, 1] }[j.fase] || [0, 0];
            el.barFill.style.width = `${Math.round((vaegt[0] + (vaegt[1] - vaegt[0]) * andel) * 100)}%`;
            el.fremdriftMeta.textContent = j.total ? `${j.faerdig} af ${j.total}` : '';
        };
        tegn(job);
        const spoerg = async () => {
            if (gen !== hentGen) return;
            let svar;
            try { svar = await api(`/api/jobs/${encodeURIComponent(job.id)}`); } catch { pollTimer = setTimeout(spoerg, 4000); return; }
            if (gen !== hentGen) return;
            if (svar.status !== 200) return hentKlub();
            const j = svar.json.job;
            if (j.status === 'færdig') return hentKlub();
            if (j.status === 'fejlet') { vis(el.fremdrift, false); return besked(`Indsamlingen fejlede: ${j.fejl || 'ukendt fejl'}`, true); }
            tegn(j);
            pollTimer = setTimeout(spoerg, 2500);
        };
        pollTimer = setTimeout(spoerg, 2500);
    }

    // ── Holdliste ───────────────────────────────────────────────────────────
    const erUngdom = (h) => /^U\d/.test(h.aargang);
    const holdRaekke = (h) => R.laesRaekke(h.raekker[h.raekker.length - 1] || '', h.aargang);

    function naesteKamp(h) {
        const nu = new Date().toISOString().slice(0, 16);
        return h.kampe.find((k) => !k.spillet && k.iso >= nu) || h.kampe.find((k) => !k.spillet) || null;
    }

    // Serveren viser gamle data med det samme og henter nye i baggrunden
    let opdateres = false;
    const OPDATERES = 'kampene hentes forfra fra badmintonplayer.dk lige nu — genindlæs siden om 5–10 minutter';

    function visHoldliste(svar) {
        vis(el.holdVisning, false); vis(el.overblik, false);
        overblikAktiv = false; overblikGen++;
        el.overblikKnap.disabled = !data.hold.some((h) => erUngdom(h) && holdRaekke(h).understoettet);
        el.klubNavn.textContent = data.klub;
        const alder = svar && svar.alderTimer != null ? ` · kampdata hentet for ${svar.alderTimer < 1 ? 'under en time' : svar.alderTimer + ' timer'} siden` : '';
        if (svar) opdateres = !!svar['forældet'];
        el.klubMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1}${alder}${opdateres ? ' · ' + OPDATERES : ''}`;

        const ungdom = data.hold.filter(erUngdom);
        if (!ungdom.length) {
            el.holdliste.innerHTML = '<p class="ingen">Klubben har ingen ungdomshold i denne sæson på badmintonplayer.dk.</p>';
            vis(el.holdValg, true);
            return;
        }
        const grupper = new Map();
        for (const h of ungdom) {
            if (!grupper.has(h.aargang)) grupper.set(h.aargang, []);
            grupper.get(h.aargang).push(h);
        }
        const nr = (h) => Number((/(\d+)\s*$/.exec(h.hold) || [])[1]) || 0;
        el.holdliste.innerHTML = [...grupper.entries()].sort((a, b) => a[0].localeCompare(b[0], 'da', { numeric: true })).map(([aargang, liste]) => `
            <h3 class="aargang">${esc(aargang)}</h3>
            <div class="holdgitter">${liste.sort((a, b) => nr(a) - nr(b)).map((h) => {
                const r = holdRaekke(h);
                const k = naesteKamp(h);
                const loft = r.holdMax ? ` · loft ${nf.format(r.holdMax)}` : '';
                return `<button type="button" class="holdkort${r.understoettet ? '' : ' holdkort--senere'}" data-noegle="${esc(h.noegle)}" ${r.understoettet ? '' : 'disabled'}>
                    <span class="holdkort-navn">${esc(h.hold)}</span>
                    <span class="holdkort-raekke">${esc([r.alder, r.bogstav].filter(Boolean).join(' ') || h.aargang)} · ${esc(r.typeNavn || 'ukendt holdtype')}${loft}</span>
                    <span class="holdkort-kamp">${r.understoettet
                        ? (k ? `Næste: ${esc(k.tid)} mod ${esc(k.hjemme === h.hold ? k.ude : k.hjemme)}` : `${h.kampe.filter((x) => x.spillet).length} spillede kampe`)
                        : 'Holdtypen kan ikke læses af rækkens navn'}</span>
                </button>`;
            }).join('')}</div>`).join('');
        el.holdliste.querySelectorAll('.holdkort:not([disabled])').forEach((b) => b.addEventListener('click', () => vaelgHold(b.dataset.noegle)));
        vis(el.holdValg, true);

        if (fraUrl && fraUrl.vis === 'overblik' && !el.overblikKnap.disabled) {
            if ([...el.periode.options].some((o) => o.value === fraUrl.periode)) el.periode.value = fraUrl.periode;
            if (fraUrl.prioritet === 'staerkest' || fraUrl.prioritet === 'ligelig') el.prioritet.value = fraUrl.prioritet;
            fraUrl = null;
            visOverblik();
        } else if (fraUrl && fraUrl.hold && data.hold.some((h) => h.noegle === fraUrl.hold && holdRaekke(h).understoettet)) vaelgHold(fraUrl.hold);
        else fraUrl = null;
    }

    // ── Hold ────────────────────────────────────────────────────────────────
    function gaetModel(h) {
        const sidste = h.kampe.filter((k) => k.spillet && k.doubler).pop();
        if (sidste) return sidste.doubler >= 4 ? 4 : 2;
        // Ingen spillede kampe på holdet endnu: brug det, klubbens andre 4-spillerhold spiller
        const andre = data.hold.filter((x) => ['4spillere', '4piger'].includes(holdRaekke(x).type))
            .flatMap((x) => x.kampe.filter((k) => k.spillet && k.doubler));
        if (!andre.length) return 4;
        return andre.filter((k) => k.doubler >= 4).length * 2 >= andre.length ? 4 : 2;
    }

    function vaelgHold(noegle) {
        hold = data.hold.find((h) => h.noegle === noegle);
        if (!hold) return;
        const u = fraUrl && fraUrl.hold === noegle ? fraUrl : null;
        fraUrl = null;
        raekke = holdRaekke(hold);

        const harModel = raekke.type === '4spillere' || raekke.type === '4piger';
        vis(el.modelFelt, harModel);
        const model = !harModel ? 1 : (u && (u.model === '2' || u.model === '4') ? Number(u.model) : gaetModel(hold));
        el.model.value = String(model);
        format = R.formatFor(raekke.type, model, raekke.alder);
        vis(el.antalFelt, !blandet());
        vis(el.mixKol, blandet());

        const man = new Map((u ? u.manuel : []).map(([id, n, s, d, x]) => [id, { niveau: n, single: s, double: d, mix: x }]));
        const kn = new Map(u ? u.koen : []);
        const fra = new Set(u ? u.fra : []);
        const lav = (s) => {
            const m = {};
            const x = man.get(s.id);
            if (x) for (const f of ['niveau', 'single', 'double', 'mix']) if (x[f] !== '' && x[f] != null && Number.isFinite(Number(x[f]))) m[f] = Number(x[f]);
            if (['K', 'M'].includes(kn.get(s.id))) m.koen = kn.get(s.id);
            const profil = profilCache.get(String(s.id)) || null;
            return { id: String(s.id), navn: s.navn, kampe: s.kampe || 0, sidst: s.sidst || '', koen: s.koen || null, kan: !fra.has(String(s.id)), profil, manuel: m, status: profil ? 'klar' : 'henter' };
        };
        trup = hold.spillere.map(lav);
        for (const id of (u ? u.ekstra : [])) {
            if (!/^\d{1,9}$/.test(id) || trup.some((s) => s.id === id)) continue;
            const kendt = data.spillere.find((s) => s.id === id);
            trup.push(lav({ id, navn: kendt ? kendt.navn : `Spiller ${id}`, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null }));
        }

        ops = R.tomOpstilling(format);
        const iTrup = (id) => (id && trup.some((s) => s.id === id) ? id : null);
        if (u && u.pladser && ops.pladser) {
            ops.pladser = ops.pladser.map((p, i) => p.map((_, j) => iTrup((u.pladser[i] || [])[j])));
        } else if (u && u.singler && u.doubler && ops.singler) {
            ops.singler = ops.singler.map((_, i) => iTrup(u.singler[i]));
            ops.doubler = ops.doubler.map((_, i) => [iTrup((u.doubler[i] || [])[0]), iTrup((u.doubler[i] || [])[1])]);
        }
        forslag = [];
        el.autoNote.textContent = '';
        rydKandidater();

        el.holdNavn.textContent = `${hold.hold}`;
        const bedst = raekke.bedsteMax ? `, bedste spiller ${nf.format(raekke.bedsteMax)}`
            : (raekke.drengMax ? `, bedste dreng ${nf.format(raekke.drengMax)}, bedste pige ${nf.format(raekke.pigeMax)}` : '');
        const loft = raekke.holdMax ? ` · holdets loft ${nf.format(raekke.holdMax)}${bedst}`
            : (blandet() ? ' · intet pointloft for klubhold' : '');
        el.holdMeta.textContent = `${hold.raekker[hold.raekker.length - 1] || hold.aargang}${loft}`;

        const naeste = naesteKamp(hold);
        el.kamp.innerHTML = '<option value="">Ingen bestemt kamp</option>' + hold.kampe.map((k) =>
            `<option value="${esc(k.nr)}">${esc(k.tid)} — ${esc(k.hjemme)} – ${esc(k.ude)}${k.resultat ? ` (${esc(k.resultat)})` : ''}</option>`).join('');
        el.kamp.value = u && u.kamp && hold.kampe.some((k) => k.nr === u.kamp) ? u.kamp : (naeste ? naeste.nr : '');

        el.klubSpillere.innerHTML = data.spillere.map((s) => `<option value="${esc(s.navn)} (${esc(s.id)})">${esc(s.aargange.join(', '))}</option>`).join('');

        vis(el.holdValg, false);
        vis(el.holdVisning, true);
        tegnAlt();
        hentPoint();
        window.scrollTo({ top: el.holdVisning.offsetTop - 10, behavior: 'smooth' });
    }

    // ── Point fra badmintonplayer.dk ────────────────────────────────────────
    async function hentPoint() {
        clearTimeout(pointTimer);
        const gen = hentGen;
        const mangler = trup.filter((s) => s.status === 'henter').map((s) => s.id);
        if (!mangler.length) return tegnPointStatus();
        tegnPointStatus();

        const venter = new Set();
        let afvist = false;
        for (let i = 0; i < mangler.length; i += 30) {
            let svar;
            try {
                svar = await api('/api/opstilling/point', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ season: saeson, ids: mangler.slice(i, i + 30) })
                });
            } catch { svar = null; }
            if (gen !== hentGen) return;
            if (!svar || svar.status !== 200) { mangler.slice(i, i + 30).forEach((id) => venter.add(id)); continue; }
            const j = svar.json;
            for (const s of trup) {
                if (j.profiler && j.profiler[s.id]) {
                    s.profil = j.profiler[s.id];
                    profilCache.set(s.id, s.profil);
                    s.status = 'klar';
                    if (/^Spiller \d+$/.test(s.navn)) s.navn = s.profil.navn;
                } else if ((j.ukendte || []).includes(s.id)) s.status = 'ukendt';
                else if (j.fejl && j.fejl[s.id]) s.status = 'fejl';
                else if ((j.afviste || []).includes(s.id)) { s.status = 'afvist'; afvist = true; }
            }
            (j.venter || []).forEach((id) => venter.add(id));
        }
        tegnAlt();
        if (afvist) el.pointStatus.textContent = 'Der er hentet mange spillere fra denne forbindelse. Prøv igen om lidt — eller tast point i hånden.';
        if (venter.size) pointTimer = setTimeout(hentPoint, 1500);
    }

    function tegnPointStatus() {
        const henter = trup.filter((s) => s.status === 'henter').length;
        const fejl = trup.filter((s) => s.status === 'fejl' || s.status === 'afvist').length;
        el.pointStatus.innerHTML = henter
            ? `Henter point for ${henter} ${henter === 1 ? 'spiller' : 'spillere'} …`
            : (fejl ? `Point kunne ikke hentes for ${fejl}. <button type="button" class="tekstknap" id="igen">Prøv igen</button>` : '');
        const igen = $('igen');
        if (igen) igen.addEventListener('click', () => {
            trup.forEach((s) => { if (s.status === 'fejl' || s.status === 'afvist') s.status = 'henter'; });
            tegnAlt(); hentPoint();
        });
    }

    // ── Trup ────────────────────────────────────────────────────────────────
    const dato = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}` : '–');

    function tegnTrup() {
        const faste = new Set(hold.spillere.map((s) => s.id));
        const felt = (s, f, navn) => {
            const v = tal(s, f);
            const rettet = s.manuel && typeof s.manuel[f] === 'number';
            const pladsholder = s.status === 'henter' ? '…' : '–';
            return `<input type="number" inputmode="numeric" min="0" max="9999" class="pointfelt${rettet ? ' rettet' : ''}"
                data-id="${esc(s.id)}" data-felt="${f}" value="${v == null ? '' : v}" placeholder="${pladsholder}"
                aria-label="${navn} for ${esc(s.navn)}"${rettet ? ' title="Rettet i hånden — slet tallet for at bruge det hentede"' : ''}>`;
        };
        el.trup.innerHTML = trup.map((s) => {
            const k = koen(s);
            const rk = s.profil && s.profil.raekke ? esc(s.profil.raekke) : (s.status === 'henter' ? '…' : '–');
            const note = s.status === 'ukendt' ? ' <span class="maerke maerke--fejl">ukendt hos badmintonplayer</span>'
                : (s.status === 'fejl' || s.status === 'afvist') ? ' <span class="maerke maerke--advarsel">point ikke hentet</span>' : '';
            const klubNote = s.profil && s.profil.klub && klub && s.profil.klub !== klub.navn ? ` <span class="maerke">${esc(s.profil.klub)}</span>` : '';
            return `<tr class="${s.kan ? '' : 'fra'}">
                <td><input type="checkbox" class="kan" data-id="${esc(s.id)}" ${s.kan ? 'checked' : ''} aria-label="${esc(s.navn)} kan spille"></td>
                <td class="navn"><a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a>${klubNote}${note}</td>
                <td>${rk}</td>
                <td><select class="koen" data-id="${esc(s.id)}" aria-label="Køn for ${esc(s.navn)}">
                    <option value=""${!k ? ' selected' : ''}>?</option><option value="K"${k === 'K' ? ' selected' : ''}>Pige</option><option value="M"${k === 'M' ? ' selected' : ''}>Dreng</option></select></td>
                <td class="tal">${felt(s, 'niveau', 'Niveau')}</td>
                <td class="tal">${felt(s, 'single', 'Singlepoint')}</td>
                <td class="tal">${felt(s, 'double', 'Doublepoint')}</td>
                ${blandet() ? `<td class="tal">${felt(s, 'mix', 'Mixpoint')}</td>` : ''}
                <td class="tal">${s.kampe}</td>
                <td>${dato(s.sidst)}</td>
                <td>${faste.has(s.id) ? '' : `<button type="button" class="tekstknap fjern" data-id="${esc(s.id)}" aria-label="Fjern ${esc(s.navn)}">Fjern</button>`}</td>
            </tr>`;
        }).join('') || '<tr><td colspan="11" class="ingen">Ingen har spillet på holdet endnu i sæsonen. Brug "Find lovlige spillere" herunder, eller tilføj dem én ad gangen.</td></tr>';
    }

    function fjernFraOps(id) { R.fjernSpiller(ops, id); }

    function trupAendret(e) {
        const t = e.target;
        const s = trup.find((x) => x.id === t.dataset.id);
        if (!s) return;
        if (t.classList.contains('kan')) {
            s.kan = t.checked;
            if (!s.kan) fjernFraOps(s.id);
            forslag = [];
            return tegnAlt();
        }
        if (t.classList.contains('koen')) {
            if (t.value && t.value !== s.koen) s.manuel.koen = t.value; else delete s.manuel.koen;
            if (!t.value) s.koen = null;
            forslag = [];
            return tegnAlt({ behold: t });
        }
        if (t.classList.contains('pointfelt')) {
            const f = t.dataset.felt;
            const v = t.value.trim() === '' ? null : Math.max(0, Math.min(9999, Math.round(Number(t.value))));
            const hentet = s.profil ? s.profil[KILDE[f]] : null;
            if (v == null || !Number.isFinite(v) || v === hentet) delete s.manuel[f]; else s.manuel[f] = v;
            forslag = [];
            tegnAlt();
        }
    }

    function tilfoejSpiller(e) {
        e.preventDefault();
        const tekst = el.tilfoej.value.trim();
        if (!tekst) return;
        el.tilfoejNote.textContent = '';
        // "Navn (123)" fra listen, et rent nummer eller et profil-link (…/VisSpiller/#123)
        let id = (/\((\d{1,9})\)\s*$/.exec(tekst) || /#(\d{1,9})\s*$/.exec(tekst) || /^(\d{1,9})$/.exec(tekst) || [])[1];
        if (!id) {
            const traef = data.spillere.filter((s) => s.navn.toLowerCase().includes(tekst.toLowerCase()));
            if (traef.length === 1) id = traef[0].id;
            else {
                el.tilfoejNote.textContent = traef.length
                    ? `${traef.length} spillere matcher — vælg én på listen.`
                    : 'Ingen i klubbens holdkampe matcher. Har spilleren ikke spillet holdkamp i år, så indsæt linket til profilen på badmintonplayer.dk.';
                return;
            }
        }
        if (trup.some((s) => s.id === id)) { el.tilfoejNote.textContent = 'Spilleren er allerede i truppen.'; el.tilfoej.value = ''; return; }
        if (trup.length >= 30) { el.tilfoejNote.textContent = 'Truppen kan højst have 30 spillere.'; return; }
        const kendt = data.spillere.find((s) => s.id === id);
        trup.push({ id, navn: kendt ? kendt.navn : `Spiller ${id}`, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil: null, manuel: {}, status: 'henter' });
        el.tilfoej.value = '';
        forslag = [];
        tegnAlt();
        hentPoint();
    }

    // ── Opstilling ──────────────────────────────────────────────────────────
    const SAEDE_NAVN = { M: 'dreng', K: 'pige' };

    function tegnPladser() {
        const kan = trup.filter((s) => s.kan);
        // Kun spillere, der må stå på pladsen (ukendt køn vises, så det kan rettes i truppen)
        const valg = (valgt, felt, saede) => {
            const liste = kan.filter((s) => !saede || !koen(s) || koen(s) === saede || s.id === valgt)
                .sort((a, b) => (tal(b, felt) || 0) - (tal(a, felt) || 0));
            return '<option value="">— Ikke fremmødt —</option>' + liste.map((s) => {
                const p = tal(s, felt);
                return `<option value="${esc(s.id)}"${s.id === valgt ? ' selected' : ''}>${esc(s.navn)}${p == null ? '' : ` (${p})`}</option>`;
            }).join('');
        };
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        el.pladser.innerHTML = R.pladsListe(format).map((p, i) => {
            const ids = R.hentPlads(ops, format, i);
            const fuld = ids.every((id) => id && S[id]);
            const sum = fuld && ids.some((id) => tal(S[id], p.felt) != null) ? ids.reduce((n, id) => n + (tal(S[id], p.felt) || 0), 0) : null;
            return `<div class="plads-raekke"><span class="plads-navn">${esc(p.navn)}</span>
                <div class="plads-valg${ids.length === 2 ? ' plads-valg--to' : ''}">${ids.map((id, j) => {
                    const hvem = ids.length === 2 ? (p.saeder[j] ? `, ${SAEDE_NAVN[p.saeder[j]]}` : `, ${j ? 'anden' : 'første'} spiller`) : '';
                    return `<select data-p="${i}" data-j="${j}" aria-label="${esc(p.navn)}${hvem}">${valg(id, p.felt, p.saeder[j])}</select>`;
                }).join('')}</div>
                <span class="plads-point">${sum == null ? '' : sum}</span></div>`;
        }).join('');
    }

    function pladsAendret(e) {
        const t = e.target;
        if (t.tagName !== 'SELECT') return;
        R.saetPlads(ops, format, Number(t.dataset.p), Number(t.dataset.j), t.value || null);
        tegnAlt({ behold: t });
    }

    function tegnFund() {
        const r = R.tjek(ops, kontekst());
        const brugt = R.brugte(ops).length;
        const tomme = R.pladsListe(format).filter((_, i) => R.hentPlads(ops, format, i).some((id) => !id)).length;

        const andel = (v, max) => (max ? `<span class="af">/ ${nf.format(max)}</span>` : '');
        const over = (v, max) => (max && v > max ? ' over' : '');
        el.holdtal.innerHTML = brugt ? `
            <div class="tal-kort${over(r.sum, raekke.holdMax)}"><span class="vaerdi">${nf.format(Math.round(r.sum))}${andel(r.sum, raekke.holdMax)}</span><span class="etiket">Holdets niveaupoint</span></div>
            ${blandet()
                ? `<div class="tal-kort${over(r.bedsteDreng, raekke.drengMax)}"><span class="vaerdi">${nf.format(r.bedsteDreng || 0)}${andel(r.bedsteDreng, raekke.drengMax)}</span><span class="etiket">Bedste dreng</span></div>
            <div class="tal-kort${over(r.bedstePige, raekke.pigeMax)}"><span class="vaerdi">${nf.format(r.bedstePige || 0)}${andel(r.bedstePige, raekke.pigeMax)}</span><span class="etiket">Bedste pige</span></div>`
                : `<div class="tal-kort${over(r.bedste, raekke.bedsteMax)}"><span class="vaerdi">${nf.format(r.bedste)}${andel(r.bedste, raekke.bedsteMax)}</span><span class="etiket">Bedste spiller</span></div>`}
            <div class="tal-kort"><span class="vaerdi">${r.antal}</span><span class="etiket">Spillere i kampen</span></div>` : '';

        const fejl = r.fund.filter((f) => f.niveau === 'fejl');
        let status = '';
        if (!brugt) status = '<p class="status status--tom">Sæt spillere på pladserne — eller brug Auto.</p>';
        else if (fejl.length) status = `<p class="status status--fejl">Ikke lovlig: ${fejl.length} fejl</p>`;
        else if (tomme && (blandet() || r.antal >= R.GRUNDTAL[format])) status = `<p class="status status--tom">Ingen fejl indtil videre — ${tomme} ${tomme === 1 ? 'plads' : 'pladser'} er tomme.</p>`;
        else {
            const tjek = r.fund.filter((f) => f.niveau === 'advarsel').length;
            status = `<p class="status status--ok">Lovlig opstilling${tjek ? ` — med ${tjek} forbehold, du selv skal tjekke` : ''}</p>`;
        }

        const ikon = { fejl: 'Fejl', advarsel: 'Tjek', info: 'Note' };
        el.fund.innerHTML = status + (r.fund.length
            ? `<ul class="fundliste">${r.fund.map((f) => `<li class="fund--${f.niveau}"><span class="fund-type">${ikon[f.niveau]}</span><span>${esc(f.tekst)}</span></li>`).join('')}</ul>` : '');
        return r;
    }

    // ── Auto ────────────────────────────────────────────────────────────────
    function tegnAntal() {
        const kan = trup.filter((s) => s.kan).length;
        if (blandet()) { el.autoKnap.disabled = kan < 2; return; }
        const grund = R.GRUNDTAL[format];
        const maks = Math.min(kan, R.MAKS_SPILLERE[format]);
        const foer = Number(el.antal.value) || 0;
        const valg = [];
        for (let n = Math.min(2, maks); n <= maks; n++) valg.push(n);
        el.antal.innerHTML = valg.map((n) => `<option value="${n}">${n}${n < grund ? ' (afbud)' : ''}</option>`).join('') || '<option value="">–</option>';
        const oensket = foer >= 2 && foer <= maks ? foer : Math.min(grund, maks);
        if (valg.includes(oensket)) el.antal.value = String(oensket);
        el.autoKnap.disabled = kan < 2;
    }

    function koerAuto() {
        el.autoNote.textContent = 'Regner …';
        el.forslag.innerHTML = '';
        el.autoKnap.disabled = true;
        // Lad "Regner …" nå at blive tegnet, før den tunge del går i gang
        setTimeout(() => {
            const res = R.auto(kontekst(), { tilraadighed: trup.filter((s) => s.kan).map((s) => s.id), antal: Number(el.antal.value) });
            forslag = res.forslag;
            el.autoKnap.disabled = false;
            const mangler = trup.filter((s) => s.kan && talFelter().some((f) => tal(s, f) == null)).length;
            el.autoNote.textContent = res.grund
                || (mangler ? `${mangler} ${mangler === 1 ? 'spiller mangler' : 'spillere mangler'} point og er regnet som 0 — tast tallene i truppen for et sikkert resultat.` : '')
                || (res.afbrudt ? 'Der er rigtig mange muligheder — forslagene er de bedste af dem, der blev regnet igennem.' : '');
            el.autoNote.classList.toggle('fejl', !!res.grund);
            tegnForslag();
            if (forslag.length === 1) brug(0);
        }, 30);
    }

    function linjer(o) {
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        const n = (id) => (id && S[id] ? S[id].navn : 'Ikke fremmødt');
        return R.pladsListe(format).map((p, i) => {
            const ids = R.hentPlads(o, format, i);
            return { plads: p.navn, navne: ids.some(Boolean) ? ids.map(n).join(' / ') : 'Ikke fremmødt' };
        });
    }

    function tegnForslag() {
        const aktiv = JSON.stringify(ops);
        el.forslag.innerHTML = forslag.map((f, i) => `
            <div class="forslagskort${JSON.stringify(f.ops) === aktiv ? ' valgt' : ''}">
                <h3>${esc(f.titel)}</h3>
                <p class="forslag-meta">Samlet styrke ${nf.format(f.styrke)} · ${f.kampeSum} holdkampe i alt blandt de valgte</p>
                <ol class="forslag-liste">${linjer(f.ops).map((l) => `<li><span>${esc(l.plads)}</span>${esc(l.navne)}</li>`).join('')}</ol>
                <button type="button" class="knap knap--sekundaer" data-i="${i}">${JSON.stringify(f.ops) === aktiv ? 'Valgt' : 'Brug denne'}</button>
            </div>`).join('');
        el.forslag.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => brug(Number(b.dataset.i))));
    }

    function brug(i) {
        ops = JSON.parse(JSON.stringify(forslag[i].ops));
        tegnAlt();
    }

    // ── Klubbens mulige spillere til holdet ─────────────────────────────────
    function rydKandidater() {
        kandidatGen++;
        kandidatListe = [];
        kandidatMap.clear();
        indsatHtml = '';
        el.indsaet.value = '';
        el.indsaetKnap.disabled = false;
        el.kandidatNote.textContent = '';
        el.kandidatNote.classList.remove('fejl');
        el.kandidatKnap.disabled = false;
        vis(el.kandidatHylster, false); vis(el.kandidatFod, false);
    }

    /** Sidste sæsons holdkampe for klubben (samme indsamling som statistikken). → data eller null */
    async function hentForrigeSaeson(status, erAktuel) {
        if (forrigeSaeson.has(klub.id)) return forrigeSaeson.get(klub.id);
        const aar = String(Number(saeson) - 1);
        const sti = `/api/opstilling/klub?clubId=${encodeURIComponent(klub.id)}&clubName=${encodeURIComponent(klub.navn)}&season=${aar}`;
        for (let n = 0; n < 400; n++) {
            let svar;
            try { svar = await api(sti); } catch { return null; }
            if (!erAktuel()) return null;
            if (svar.status === 200) { forrigeSaeson.set(klub.id, svar.json.data); return svar.json.data; }
            if (svar.status !== 202) { status(svar.json.fejl || 'Sidste sæson kunne ikke hentes.'); return null; }
            // Indsamlingen kører: følg den, og spørg igen når den er færdig
            let j = svar.json.job;
            while (j && j.status !== 'færdig') {
                if (j.status === 'fejlet') return null;
                status(`Henter sidste sæsons holdkampe hos badmintonplayer.dk${j.total ? ` — ${j.faerdig} af ${j.total}` : ''} … Det tager nogle minutter første gang.`);
                await pause(2500);
                if (!erAktuel()) return null;
                try { const s2 = await api(`/api/jobs/${encodeURIComponent(j.id)}`); j = s2.status === 200 ? s2.json.job : null; } catch { /* prøv igen */ }
            }
        }
        return null;
    }

    const kandStatus = (t, fejl) => { el.kandidatNote.textContent = t || ''; el.kandidatNote.classList.toggle('fejl', !!fejl); };
    const KAND_MAKS = 80;   // opslag pr. gang — af hensyn til badmintonplayer.dk

    /** Klubbens spillere fra denne og sidste sæsons holdkampe. */
    async function findKandidater() {
        const gen = ++kandidatGen;
        const mitHold = hold;
        const aktuel = () => gen === kandidatGen && hold === mitHold;
        el.kandidatKnap.disabled = true;
        kandStatus('Finder klubbens spillere …');

        const forrige = await hentForrigeSaeson(kandStatus, aktuel);
        if (!aktuel()) return;

        // Hvilke årgange kan komme på tale? Egen gruppe, gruppen under og gruppen over —
        // og for sidste sæson én gruppe længere ned, fordi spillerne kan være rykket op.
        const rang = (a) => R.ALDER_RANG[R.normAlder(a) === 'U17/U19' ? 'U17' : R.normAlder(a)] || 0;
        const min = raekke.alder === 'U17/U19' ? 5 : rang(raekke.alder);
        const max = raekke.alder === 'U17/U19' ? 6 : min;
        let nye = 0, afkortet = false;
        const tag = (liste, lav, hoej, kilde) => {
            for (const s of liste || []) {
                if (trup.some((t) => t.id === s.id)) continue;
                const k = kandidatMap.get(s.id);
                if (k) { if (!k.kilder.includes(kilde)) k.kilder.push(kilde); if (!k.koen) k.koen = s.koen || null; continue; }
                if (!s.aargange.some((a) => rang(a) >= lav && rang(a) <= hoej)) continue;
                if (nye >= KAND_MAKS) { afkortet = true; continue; }
                kandidatMap.set(s.id, { id: s.id, navn: s.navn, koen: s.koen || null, kilder: [kilde] });
                nye++;
            }
        };
        tag(data.spillere, min - 1, max + 1, 'i år');
        tag(forrige && forrige.spillere, min - 2, max, 'sidste sæson');
        // Køn fra sidste sæson, når dette års kampe ikke viser det
        for (const s of (forrige && forrige.spillere) || []) { const k = kandidatMap.get(s.id); if (k && !k.koen) k.koen = s.koen || null; }

        const ekstra = (afkortet ? ` Listen er afkortet til ${KAND_MAKS} spillere.` : '')
            + (forrige ? '' : ' Sidste sæson kunne ikke hentes, så listen bygger kun på dette års holdkampe.');
        if (!kandidatMap.size) {
            el.kandidatKnap.disabled = false;
            return kandStatus(`Ingen andre i klubbens holdkampe passer til holdets aldersgruppe.${ekstra} Indsæt en liste herunder, eller tilføj spillere med nummer eller link.`);
        }
        await visKandidater(aktuel, ekstra);
        el.kandidatKnap.disabled = false;
    }

    /** En indsat liste (rangliste, regneark, numre eller links) lægges i samme liste. */
    async function tjekIndsat() {
        const gen = ++kandidatGen;
        const mitHold = hold;
        const aktuel = () => gen === kandidatGen && hold === mitHold;
        const forrige = forrigeSaeson.get(klub.id);
        const kendte = data.spillere.concat((forrige && forrige.spillere) || []);
        const laest = R.laesIndsat(el.indsaet.value, indsatHtml, kendte);
        const iTrup = laest.ids.filter((id) => trup.some((t) => t.id === id)).length;
        const nyeIds = laest.ids.filter((id) => !trup.some((t) => t.id === id));
        if (!nyeIds.length) {
            return kandStatus(laest.ids.length ? 'Alle spillerne på listen er allerede i truppen.'
                : 'Ingen spillere genkendt. Kopiér listen direkte fra badmintonplayer.dk (så følger spillernes links med), eller indsæt numre eller links — ét pr. linje.', !laest.ids.length);
        }
        const navnAf = new Map(kendte.map((s) => [s.id, s]));
        let nye = 0, afkortet = false;
        for (const id of nyeIds) {
            const k = kandidatMap.get(id);
            if (k) { if (!k.kilder.includes('indsat liste')) k.kilder.push('indsat liste'); continue; }
            if (nye >= KAND_MAKS) { afkortet = true; continue; }
            const kendt = navnAf.get(id);
            const kilder = ['indsat liste'];
            if (data.spillere.some((x) => x.id === id)) kilder.push('i år');
            if (forrige && forrige.spillere.some((x) => x.id === id)) kilder.push('sidste sæson');
            kandidatMap.set(id, { id, navn: kendt ? kendt.navn : `Spiller ${id}`, koen: kendt ? kendt.koen || null : null, kilder });
            nye++;
        }
        el.indsaetKnap.disabled = true;
        kandStatus('Slår spillerne op …');
        const ekstra = (iTrup ? ` ${iTrup} var allerede i truppen.` : '')
            + (laest.ukendte.length ? ` ${laest.ukendte.length} ${laest.ukendte.length === 1 ? 'linje' : 'linjer'} kunne ikke genkendes (fx ${laest.ukendte.slice(0, 2).join(' / ')}) — brug spillerens link i stedet.` : '')
            + (laest.udenLink ? ` ${laest.udenLink} ${laest.udenLink === 1 ? 'linje havde' : 'linjer havde'} ikke et spillerlink og er sprunget over.` : '')
            + (afkortet ? ` Kun de første ${KAND_MAKS} nye spillere er slået op — indsæt resten bagefter.` : '');
        await visKandidater(aktuel, ekstra);
        el.indsaetKnap.disabled = false;
        if (aktuel()) { el.indsaet.value = ''; indsatHtml = ''; }
    }

    /** Henter point for alle på listen, vurderer dem mod holdet og tegner tabellen. */
    async function visKandidater(aktuel, ekstra) {
        const liste = [...kandidatMap.values()];
        const hentet = await hentProfiler(liste.map((s) => s.id), (n, total) => { if (n < total) kandStatus(`Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`); }, aktuel);
        if (!aktuel()) return;

        const ctx = kontekst();
        for (const s of liste) {
            const p = profilCache.get(s.id) || null;
            s.profil = p;
            if (p && p.navn && /^Spiller \d+$/.test(s.navn)) s.navn = p.navn;
            const t = (v) => (typeof v === 'number' ? v : null);
            s.tjek = p ? R.spillerStatus({ navn: s.navn, koen: s.koen, alder: p.alder, bogstav: p.bogstav, niveau: t(p.niveauStart) }, ctx)
                : { status: 'tjek', note: 'point kunne ikke hentes' };
            // Står spilleren i en anden klub, skal holdlederen selv tage stilling
            if (p && p.klubId && String(p.klubId) !== String(klub.id) && s.tjek.status !== 'nej') {
                s.tjek = { status: 'tjek', note: [`står nu i ${p.klub || 'en anden klub'}`, s.tjek.note].filter(Boolean).join('; ') };
            }
        }
        const orden = { ok: 0, tjek: 1 };
        kandidatListe = liste.filter((s) => s.tjek.status !== 'nej')
            .sort((a, b) => orden[a.tjek.status] - orden[b.tjek.status] || ((b.profil && b.profil.niveauStart) || 0) - ((a.profil && a.profil.niveauStart) || 0));
        const afvist = liste.filter((s) => s.tjek.status === 'nej');

        const v = (x) => (typeof x === 'number' ? x : '–');
        const ja = (s, kilde) => (s.kilder.includes(kilde) ? 'ja' : '');
        el.kandidater.innerHTML = `<thead><tr><th>Vælg</th><th>Spiller</th><th>Række</th><th>Køn</th>
            <th class="tal">Niveau 1/7</th><th class="tal">Single</th><th class="tal">Double</th>${blandet() ? '<th class="tal">Mix</th>' : ''}
            <th title="Har spillet holdkamp for klubben i denne sæson">Spillet i år</th>
            <th title="Spillede holdkamp for klubben i sidste sæson">Sidste sæson</th>
            <th title="Stod på den liste, du indsatte">Indsat liste</th>
            <th>Bemærkning</th></tr></thead><tbody>${kandidatListe.map((s) => {
            const p = s.profil || {};
            return `<tr class="${s.tjek.status}">
                <td><input type="checkbox" class="kan" data-id="${esc(s.id)}" aria-label="Vælg ${esc(s.navn)}"></td>
                <td class="navn"><a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a></td>
                <td>${esc(p.raekke || '–')}</td>
                <td>${s.koen === 'K' ? 'Pige' : s.koen === 'M' ? 'Dreng' : '?'}</td>
                <td class="tal">${v(p.niveauStart)}</td><td class="tal">${v(p.single)}</td><td class="tal">${v(p.double)}</td>${blandet() ? `<td class="tal">${v(p.mix)}</td>` : ''}
                <td>${ja(s, 'i år')}</td><td>${ja(s, 'sidste sæson')}</td><td>${ja(s, 'indsat liste')}</td>
                <td class="note">${esc(s.tjek.note)}</td>
            </tr>`;
        }).join('')}</tbody>`;
        el.kandidatAfvist.innerHTML = afvist.length
            ? `<summary>${afvist.length} ${afvist.length === 1 ? 'spiller må' : 'spillere må'} ikke spille på holdet</summary><ul>${afvist.map((s) => `<li>${esc(s.navn)}: ${esc(s.tjek.note)}</li>`).join('')}</ul>` : '';
        vis(el.kandidatAfvist, afvist.length > 0);
        vis(el.kandidatHylster, kandidatListe.length > 0);
        vis(el.kandidatFod, kandidatListe.length > 0 || afvist.length > 0);
        vis(el.kandidatTilfoej, kandidatListe.length > 0);
        kandStatus(hentet.afvist ? `Der er hentet mange spillere fra denne forbindelse — nogle point mangler. Prøv igen om lidt.${ekstra || ''}`
            : `${kandidatListe.length} ${kandidatListe.length === 1 ? 'spiller' : 'spillere'} kan komme på tale. Holdets samlede point tjekkes, når holdet er sat.${ekstra || ''}`, hentet.afvist);
    }

    function tilfoejKandidater() {
        const valgte = [...el.kandidater.querySelectorAll('input.kan:checked')].map((c) => c.dataset.id);
        if (!valgte.length) { el.kandidatNote.textContent = 'Kryds de spillere af, der skal med i truppen.'; return; }
        const iAar = new Map(data.spillere.map((s) => [s.id, s]));
        for (const id of valgte) {
            const k = kandidatListe.find((s) => s.id === id);
            if (!k || trup.some((s) => s.id === id) || trup.length >= 30) continue;
            const kendt = iAar.get(id);
            const manuel = {};
            // Køn, der kun kendes fra sidste sæson, skal med i linket
            if (k.koen && !(kendt && kendt.koen)) manuel.koen = k.koen;
            trup.push({ id, navn: k.navn, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil: k.profil, manuel, status: k.profil ? 'klar' : 'henter' });
        }
        kandidatListe = kandidatListe.filter((s) => !valgte.includes(s.id));
        valgte.forEach((id) => kandidatMap.delete(id));
        el.kandidater.querySelectorAll('input.kan:checked').forEach((c) => c.closest('tr').remove());
        if (!kandidatListe.length) { vis(el.kandidatHylster, false); vis(el.kandidatTilfoej, false); }
        el.kandidatNote.textContent = `${valgte.length} ${valgte.length === 1 ? 'spiller' : 'spillere'} er lagt i truppen.`;
        forslag = [];
        tegnAlt();
        hentPoint();
    }

    // ── Sæsonfordeling ──────────────────────────────────────────────────────
    const kortPlads = (navn) => navn.replace('. single', '.S').replace('. double', '.D').replace('. ', '.');
    const erSingle = (k) => /^\d+\.(S|HS|DS)$/.test(k);
    const erDouble = (k) => /^\d+\.(D|HD|DD)$/.test(k);
    const erMix = (k) => /^\d+\.MD$/.test(k);

    function tegnFordeling() {
        const spillet = hold.kampe.filter((k) => k.spillet);
        const plan = new Map();
        R.pladsListe(format).forEach((p, i) => R.hentPlads(ops, format, i).forEach((id) => {
            if (!id) return;
            if (!plan.has(id)) plan.set(id, []);
            if (!plan.get(id).includes(kortPlads(p.navn))) plan.get(id).push(kortPlads(p.navn));
        }));
        const klubKampe = new Map(data.spillere.map((s) => [s.id, s.kampe]));
        const medMix = spillet.some((k) => Object.values(k.spillere || {}).some((koder) => koder.some(erMix)));
        const modstander = (k) => (k.hjemme === hold.hold ? k.ude : k.hjemme);

        const raekker = trup.map((s) => {
            const pr = spillet.map((k) => (k.spillere && k.spillere[s.id]) || null);
            const alle = pr.flatMap((x) => x || []);
            return {
                s, pr,
                holdkampe: pr.filter(Boolean).length,
                kampe: alle.length,
                single: alle.filter(erSingle).length,
                double: alle.filter(erDouble).length,
                mix: alle.filter(erMix).length,
                andre: Math.max(0, (klubKampe.get(s.id) || 0) - pr.filter(Boolean).length)
            };
        });

        el.fordeling.innerHTML = `<thead><tr>
            <th>Spiller</th>
            <th class="tal" title="Holdkampe på dette hold">Holdkampe</th>
            <th class="tal" title="Enkeltkampe i alt på holdet">Kampe</th>
            <th class="tal">Single</th><th class="tal">Double</th>${medMix ? '<th class="tal">Mix</th>' : ''}
            <th class="tal" title="Holdkampe på klubbens andre hold i sæsonen">Andre hold</th>
            ${spillet.map((k, i) => `<th class="kamp${i ? '' : ' skille'}" title="${esc(k.tid)} — ${esc(k.hjemme)} – ${esc(k.ude)} ${esc(k.resultat)}"><b>${esc(dato(k.iso))}</b>${esc(modstander(k))}</th>`).join('')}
            <th class="kamp plan"><b>Nu</b>opstillingen</th>
        </tr></thead><tbody>${raekker.map((r) => `<tr class="${r.s.kan ? '' : 'fra'}">
            <td class="navn">${esc(r.s.navn)}</td>
            <td class="tal">${r.holdkampe}</td><td class="tal">${r.kampe}</td>
            <td class="tal">${r.single}</td><td class="tal">${r.double}</td>${medMix ? `<td class="tal">${r.mix}</td>` : ''}
            <td class="tal">${r.andre || ''}</td>
            ${r.pr.map((x, i) => `<td class="kamp${x ? '' : ' ikke'}${i ? '' : ' skille'}">${x ? esc(x.join(' ')) : '–'}</td>`).join('')}
            <td class="kamp plan">${plan.has(r.s.id) ? esc(plan.get(r.s.id).join(' ')) : ''}</td>
        </tr>`).join('')}</tbody>`;

        // Hvem bør spille næste gang: dem, der kan, og som har færrest holdkampe / sad over sidst
        const kan = raekker.filter((r) => r.s.kan);
        const noter = [];
        if (spillet.length && kan.length > 1) {
            const min = Math.min(...kan.map((r) => r.holdkampe)), max = Math.max(...kan.map((r) => r.holdkampe));
            if (max > min) noter.push(`Færrest holdkampe (${min}): ${kan.filter((r) => r.holdkampe === min).map((r) => r.s.navn).join(', ')}.`);
            const over = kan.filter((r) => !r.pr[r.pr.length - 1]);
            if (over.length && over.length < kan.length) noter.push(`Sad over i seneste holdkamp: ${over.map((r) => r.s.navn).join(', ')}.`);
            const ude = kan.filter((r) => !plan.has(r.s.id));
            if (plan.size && ude.length) noter.push(`Ikke med i den aktuelle opstilling: ${ude.map((r) => r.s.navn).join(', ')}.`);
        } else if (!spillet.length) noter.push('Holdet har ikke spillet nogen holdkampe endnu i sæsonen.');
        el.fordelingNote.textContent = noter.join(' ');
    }

    // ── Klubbens overblik ───────────────────────────────────────────────────
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const skrivUrlEfter = (f) => { f(); skrivUrl(); };

    /** Henter profiler for en liste spillere (gemt i profilCache). → { afvist, mangler } */
    async function hentProfiler(ids, fremdrift, erAktuel) {
        const opgivet = new Set();
        let afvist = false;
        for (;;) {
            const mangler = ids.filter((id) => !profilCache.has(id) && !opgivet.has(id));
            fremdrift(ids.length - mangler.length, ids.length);
            if (!mangler.length || afvist) break;
            let venter = false;
            for (let i = 0; i < mangler.length; i += 30) {
                const del = mangler.slice(i, i + 30);
                let svar;
                try {
                    svar = await api('/api/opstilling/point', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ season: saeson, ids: del })
                    });
                } catch { svar = null; }
                if (!erAktuel()) return { afvist, mangler: [] };
                if (!svar || svar.status !== 200) { del.forEach((id) => opgivet.add(id)); continue; }
                const j = svar.json;
                for (const [id, p] of Object.entries(j.profiler || {})) profilCache.set(id, p);
                (j.ukendte || []).forEach((id) => opgivet.add(id));
                Object.keys(j.fejl || {}).forEach((id) => opgivet.add(id));
                if ((j.afviste || []).length) { afvist = true; j.afviste.forEach((id) => opgivet.add(id)); }
                if ((j.venter || []).length) venter = true;
            }
            if (venter && !afvist) await pause(1500);
            if (!erAktuel()) return { afvist, mangler: [] };
        }
        return { afvist, mangler: ids.filter((id) => !profilCache.has(id)) };
    }

    const mandag = (isoDato) => {
        const d = new Date(`${isoDato}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
        return d.toISOString().slice(0, 10);
    };
    const plusDage = (isoDato, n) => {
        const d = new Date(`${isoDato}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    };

    /** Kommende kampe for klubbens understøttede ungdomshold i den valgte periode, pr. dato. */
    function kommendeKampe() {
        const idag = new Date().toISOString().slice(0, 10);
        const alle = [];
        for (const h of data.hold) {
            if (!erUngdom(h) || !holdRaekke(h).understoettet) continue;
            for (const k of h.kampe) if (!k.spillet && k.iso && k.iso.slice(0, 10) >= idag) alle.push({ h, k, dag: k.iso.slice(0, 10) });
        }
        alle.sort((a, b) => a.k.iso.localeCompare(b.k.iso) || a.h.noegle.localeCompare(b.h.noegle, 'da', { numeric: true }));
        if (!alle.length) return [];
        const p = el.periode.value;
        const slut = p === 'runde' ? plusDage(mandag(alle[0].dag), 6) : p === 'saeson' ? '9999' : plusDage(idag, Number(p));
        return alle.filter((x) => x.dag <= slut);
    }

    /** Hver spillers sædvanlige hold: det, vedkommende har spillet flest holdkampe for. */
    function saedvanligeHold() {
        const bedst = new Map(), alle = new Map();
        for (const h of data.hold) {
            if (!erUngdom(h) || !holdRaekke(h).understoettet) continue;
            for (const s of h.spillere) {
                if (!alle.has(s.id)) alle.set(s.id, []);
                alle.get(s.id).push({ noegle: h.noegle, kampe: s.kampe, navn: s.navn });
                const nu = bedst.get(s.id);
                if (!nu || s.kampe > nu.kampe || (s.kampe === nu.kampe && s.sidst > nu.sidst)) bedst.set(s.id, { noegle: h.noegle, kampe: s.kampe, sidst: s.sidst });
            }
        }
        return { bedst, alle };
    }

    function kontekstFor(r, fmt, liste) {
        const spillere = {};
        for (const s of liste) {
            const p = s.profil || {};
            const t = (v) => (typeof v === 'number' ? v : null);
            spillere[s.id] = {
                id: s.id, navn: s.navn, niveau: t(p.niveauStart), single: t(p.single), double: t(p.double), mix: t(p.mix),
                alder: p.alder || null, bogstav: p.bogstav || null, koen: s.koen || null, kampe: s.kampe || 0
            };
        }
        return { format: fmt, alder: r.alder, bogstav: r.bogstav, pigehold: r.pigehold, holdMax: r.holdMax, bedsteMax: r.bedsteMax, drengMax: r.drengMax, pigeMax: r.pigeMax, spillere };
    }

    /** Forslag til ét hold på én dag ud fra holdets sædvanlige spillere. */
    function saetHold(h, spillere, prioritet) {
        const r = holdRaekke(h);
        const harModel = r.type === '4spillere' || r.type === '4piger';
        const model = harModel ? gaetModel(h) : 1;
        const fmt = R.formatFor(r.type, model, r.alder);
        const ud = { h, r, fmt, model, ukendtKoen: [], forslag: null, tjek: null, grund: null, over: [], udenPoint: spillere.filter((s) => !s.profil).map((s) => s.navn) };
        if (spillere.length < 2) { ud.grund = spillere.length ? 'Kun én spiller har spillet på holdet — sæt holdet i opstillingsbyggeren.' : 'Ingen har spillet på holdet endnu — sæt holdet i opstillingsbyggeren.'; ud.over = spillere; return ud; }

        // Hold antallet nede på det, Auto og holdtypen kan rumme
        const efter = (a, b) => (prioritet === 'ligelig' ? a.kampe - b.kampe : 0) || ((b.profil && b.profil.niveauStart) || 0) - ((a.profil && a.profil.niveauStart) || 0);
        let med = spillere.slice().sort(efter);
        if (R.erBlandet(fmt)) {
            // Uden kendt køn kan en spiller ikke sættes på en drenge- eller pigeplads
            ud.ukendtKoen = med.filter((s) => s.koen !== 'M' && s.koen !== 'K').map((s) => s.navn);
            med = med.filter((s) => s.koen === 'M' || s.koen === 'K');
            if (med.length < 2) { ud.grund = 'Køn er ukendt for holdets spillere — sæt holdet i opstillingsbyggeren.'; ud.over = spillere; return ud; }
            const maks = R.BLANDET[fmt].maks;
            const taget = { M: 0, K: 0 };
            med = med.filter((s) => !(s.koen === 'M' || s.koen === 'K') || ++taget[s.koen] <= maks[s.koen]);
        } else med = med.slice(0, 12);

        const ctx = kontekstFor(r, fmt, med);
        const res = R.auto(ctx, { tilraadighed: med.map((s) => s.id), antal: R.GRUNDTAL[fmt] });
        if (!res.forslag.length) { ud.grund = res.grund || 'Der kunne ikke findes en lovlig opstilling.'; ud.over = spillere; return ud; }
        ud.forslag = res.forslag.find((f) => f.typer.includes(prioritet)) || res.forslag[0];
        ud.tjek = R.tjek(ud.forslag.ops, ctx);
        const brugt = new Set(ud.forslag.spillere);
        ud.over = spillere.filter((s) => !brugt.has(s.id));
        return ud;
    }

    function linjerFor(fmt, o, navne) {
        const n = (id) => navne.get(id) || 'Ikke fremmødt';
        return R.pladsListe(fmt).map((p, i) => {
            const ids = R.hentPlads(o, fmt, i);
            return { plads: p.navn, navne: ids.some(Boolean) ? ids.map((id) => (id ? n(id) : 'Ikke fremmødt')).join(' / ') : 'Ikke fremmødt' };
        });
    }

    function byggerLink(x) {
        const q = new URLSearchParams();
        q.set('klub', klub.id); q.set('navn', klub.navn); q.set('hold', x.h.noegle);
        if (x.fmt === '4spillere' || x.fmt === '4spillere8') q.set('m', x.fmt === '4spillere' ? '2' : '4');
        q.set('kamp', x.kampe[0].nr);
        if (x.forslag) opsTilQuery(q, x.forslag.ops);
        return `?${q.toString()}`;
    }

    function visOverblik() {
        overblikAktiv = true;
        hold = null; ops = null; trup = []; clearTimeout(pointTimer);
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, true);
        el.overblikNavn.textContent = `${data.klub} — overblik`;
        beregnOverblik();
    }

    async function beregnOverblik() {
        const gen = ++overblikGen;
        const aktuel = () => gen === overblikGen && overblikAktiv;
        const status = (t, fejl) => { el.overblikStatus.textContent = t || ''; el.overblikStatus.classList.toggle('fejl', !!fejl); };
        skrivUrl();
        el.overblikCsv.disabled = true;
        overblikData = [];
        el.overblikIndhold.innerHTML = '';

        const kampe = kommendeKampe();
        if (!kampe.length) {
            el.overblikMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1}`;
            return status('Klubbens ungdomshold har ingen kommende holdkampe på badmintonplayer.dk i perioden.'
                + (opdateres ? ' Bemærk: ' + OPDATERES + '.' : ''));
        }
        const dage = [...new Set(kampe.map((x) => x.dag))];
        const holdMed = [...new Map(kampe.map((x) => [x.h.noegle, x.h])).values()];
        el.overblikMeta.textContent = `${kampe.length} ${kampe.length === 1 ? 'holdkamp' : 'holdkampe'} · ${holdMed.length} hold · ${dage.length} ${dage.length === 1 ? 'spilledag' : 'spilledage'}`;

        const { bedst, alle } = saedvanligeHold();
        const fast = (h) => h.spillere.filter((s) => bedst.get(s.id).noegle === h.noegle);
        const ids = [...new Set(holdMed.flatMap((h) => fast(h).map((s) => s.id)))];

        const hentet = await hentProfiler(ids, (n, total) => { if (n < total) status(`Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`); }, aktuel);
        if (!aktuel()) return;

        // Regn dag for dag. De, der sættes på, tæller en holdkamp mere til næste dag, så der skiftes.
        const taeller = new Map();
        for (const h of holdMed) for (const s of fast(h)) taeller.set(s.id, s.kampe);
        const prioritet = el.prioritet.value;
        const resultat = [];
        let lavet = 0;
        const iAlt = dage.reduce((n, dag) => n + new Set(kampe.filter((x) => x.dag === dag).map((x) => x.h.noegle)).size, 0);
        for (const dag of dage) {
            const idag = kampe.filter((x) => x.dag === dag);
            const holdIdag = [...new Map(idag.map((x) => [x.h.noegle, x.h])).values()];
            const dagRes = { dag, tid: idag[0].k.tid.replace(/\s+\d{1,2}:\d{2}$/, ''), hold: [] };
            for (const h of holdIdag) {
                status(`Sætter hold ${++lavet} af ${iAlt} …`);
                await pause(0);
                if (!aktuel()) return;
                const spillere = fast(h).map((s) => ({ id: s.id, navn: s.navn, koen: s.koen, kampe: taeller.get(s.id) || 0, profil: profilCache.get(s.id) || null }));
                const x = saetHold(h, spillere, prioritet);
                x.kampe = idag.filter((y) => y.h.noegle === h.noegle).map((y) => y.k);
                x.navne = new Map(spillere.map((s) => [s.id, s.navn]));
                if (x.forslag) for (const id of x.forslag.spillere) taeller.set(id, (taeller.get(id) || 0) + x.kampe.length);
                dagRes.hold.push(x);
            }
            resultat.push(dagRes);
        }
        if (!aktuel()) return;
        overblikData = resultat;

        const flere = [...alle.entries()].filter(([, l]) => l.length > 1)
            .map(([id, l]) => `${esc(l[0].navn)}: ${l.sort((a, b) => b.kampe - a.kampe).map((x) => `${esc(x.noegle)} (${x.kampe})`).join(', ')} — regnes med på ${esc(bedst.get(id).noegle)}`);

        const uge = (dag) => mandag(dag);
        let sidsteUge = null;
        el.overblikIndhold.innerHTML = (flere.length ? `<details class="ob-flere"><summary>${flere.length} ${flere.length === 1 ? 'spiller har' : 'spillere har'} spillet på flere hold i sæsonen</summary><ul>${flere.map((t) => `<li>${t}</li>`).join('')}</ul></details>` : '')
            + resultat.map((d) => {
                const over = d.hold.flatMap((x) => x.over.map((s) => s.navn));
                const nyUge = uge(d.dag) !== sidsteUge; sidsteUge = uge(d.dag);
                return `<section class="ob-dag${nyUge ? ' ob-dag--ny' : ''}">
                <h3 class="aargang">${esc(d.tid)}</h3>
                <p class="ob-dag-note">${d.hold.length} hold spiller${over.length ? ` · ${over.length} ${over.length === 1 ? 'spiller' : 'spillere'} er ikke sat på et hold denne dag` : ''}</p>
                <div class="ob-gitter">${d.hold.map((x) => {
                    const fejl = x.tjek ? x.tjek.fund.filter((f) => f.niveau === 'fejl') : [];
                    const adv = x.tjek ? x.tjek.fund.filter((f) => f.niveau === 'advarsel') : [];
                    const statusLinje = x.grund ? `<p class="ob-linje ob-linje--fejl">${esc(x.grund)}</p>`
                        : fejl.length ? `<p class="ob-linje ob-linje--fejl">${esc(fejl[0].tekst)}</p>`
                        : adv.length ? `<p class="ob-linje ob-linje--advarsel">Lovlig med ${adv.length} forbehold: ${esc(adv[0].tekst)}</p>`
                        : `<p class="ob-linje ob-linje--ok">Lovlig opstilling${x.tjek && x.tjek.tomme ? ` — ${x.tjek.tomme} ${x.tjek.tomme === 1 ? 'kamp' : 'kampe'} uden spillere` : ''}</p>`;
                    return `<div class="forslagskort ob-kort">
                        <h3>${esc(x.h.aargang)} ${esc(x.h.hold)} <small>${esc([x.r.bogstav, x.r.typeNavn].filter(Boolean).join(' · '))}</small></h3>
                        <ul class="ob-kampe">${x.kampe.map((k) => `<li><span>${esc((/\d{1,2}:\d{2}$/.exec(k.tid) || [''])[0])}</span> ${esc(k.hjemme)} – ${esc(k.ude)} <span>· ${k.hjemme === x.h.hold ? 'hjemme' : 'ude'}${k.sted ? ' · ' + esc(k.sted) : ''}</span></li>`).join('')}</ul>
                        ${x.forslag ? `<ol class="forslag-liste">${linjerFor(x.fmt, x.forslag.ops, x.navne).map((l) => `<li><span>${esc(l.plads)}</span>${esc(l.navne)}</li>`).join('')}</ol>` : ''}
                        ${statusLinje}
                        ${x.forslag && x.over.length ? `<p class="ob-linje">Sidder over: ${esc(x.over.map((s) => s.navn).join(', '))}</p>` : ''}
                        ${x.ukendtKoen.length ? `<p class="ob-linje ob-linje--advarsel">Køn er ukendt for ${esc(x.ukendtKoen.join(', '))} — ikke sat på. Vælg Pige eller Dreng under "Åbn og ret".</p>` : ''}
                        ${x.udenPoint.length ? `<p class="ob-linje ob-linje--advarsel">Point mangler for ${esc(x.udenPoint.join(', '))} — regnet som 0.</p>` : ''}
                        <a class="knap knap--sekundaer" href="${esc(byggerLink(x))}">Åbn og ret</a>
                    </div>`;
                }).join('')}</div></section>`;
            }).join('');

        el.overblikCsv.disabled = false;
        const kanIkke = resultat.reduce((n, d) => n + d.hold.filter((x) => !x.forslag).length, 0);
        status(hentet.afvist ? 'Der er hentet mange spillere fra denne forbindelse — nogle point mangler. Prøv igen om lidt.'
            : kanIkke ? `${kanIkke} hold kunne ikke sættes automatisk — se årsagen på kortet.` : '', hentet.afvist);
    }

    function hentCsv() {
        const felt = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const linjer = [['Dato', 'Tid', 'Årgang', 'Hold', 'Hjemme', 'Ude', 'Række', 'Plads', 'Spillere'].map(felt).join(';')];
        for (const d of overblikData) for (const x of d.hold) for (const k of x.kampe) {
            const fast = [d.tid, (/\d{1,2}:\d{2}$/.exec(k.tid) || [''])[0], x.h.aargang, x.h.hold, k.hjemme, k.ude, k.raekke];
            const pladser = x.forslag ? linjerFor(x.fmt, x.forslag.ops, x.navne) : [{ plads: '', navne: x.grund || '' }];
            for (const l of pladser) linjer.push(fast.concat([l.plads, l.navne]).map(felt).join(';'));
            if (x.forslag && x.over.length) linjer.push(fast.concat(['Sidder over', x.over.map((s) => s.navn).join(', ')]).map(felt).join(';'));
        }
        const blob = new Blob(['﻿' + linjer.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `opstillinger-${(klub.navn || 'klub').toLowerCase().replace(/[^a-z0-9æøå]+/g, '-')}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    // ── Afskrift til badmintonplayer.dk ─────────────────────────────────────
    function valgtKamp() { return hold.kampe.find((k) => k.nr === el.kamp.value) || null; }

    function tegnSeddel() {
        const k = valgtKamp();
        const hoved = k ? `${esc(k.hjemme)} – ${esc(k.ude)} · ${esc(k.tid)} · kamp ${esc(k.nr)}` : esc(hold.hold);
        el.seddel.innerHTML = `<p class="seddel-hoved">${hoved}</p>
            <ol class="seddel-liste">${linjer(ops).map((l) => `<li><span>${esc(l.plads)}</span>${esc(l.navne)}</li>`).join('')}</ol>`;
    }

    function seddelTekst() {
        const k = valgtKamp();
        const top = k ? `${k.hjemme} – ${k.ude}, ${k.tid} (kamp ${k.nr})` : hold.hold;
        return [`Opstilling ${hold.hold}`, top, '', ...linjer(ops).map((l) => `${l.plads}: ${l.navne}`)].join('\n');
    }

    async function kopier(tekst, knap) {
        const foer = knap.textContent;
        try { await navigator.clipboard.writeText(tekst); knap.textContent = 'Kopieret'; }
        catch { knap.textContent = 'Kunne ikke kopiere'; }
        setTimeout(() => { knap.textContent = foer; }, 1600);
    }

    // ── Tegn det hele ───────────────────────────────────────────────────────
    function tegnAlt(valg = {}) {
        if (!hold) return;
        // Et felt, brugeren står i, må ikke miste fokus ved gentegning
        const fokus = valg.behold ? { p: valg.behold.dataset.p, j: valg.behold.dataset.j, id: valg.behold.dataset.id, klasse: valg.behold.className } : null;
        tegnTrup();
        tegnPointStatus();
        tegnAntal();
        tegnPladser();
        tegnFordeling();
        tegnFund();
        tegnForslag();
        tegnSeddel();
        skrivUrl();
        if (fokus) {
            const s = fokus.p != null
                ? el.pladser.querySelector(`select[data-p="${fokus.p}"][data-j="${fokus.j}"]`)
                : el.trup.querySelector(`.${fokus.klasse.split(' ')[0]}[data-id="${fokus.id}"]`);
            if (s) s.focus();
        }
    }

    // ── Hændelser ───────────────────────────────────────────────────────────
    el.form.addEventListener('submit', soeg);
    el.tilbage.addEventListener('click', () => { hold = null; ops = null; trup = []; clearTimeout(pointTimer); skrivUrl(); visHoldliste(); window.scrollTo({ top: 0 }); });
    el.trup.addEventListener('change', trupAendret);
    el.trup.addEventListener('click', (e) => {
        const b = e.target.closest('.fjern');
        if (!b) return;
        trup = trup.filter((s) => s.id !== b.dataset.id);
        fjernFraOps(b.dataset.id);
        forslag = [];
        tegnAlt();
    });
    el.tilfoejForm.addEventListener('submit', tilfoejSpiller);
    el.pladser.addEventListener('change', pladsAendret);
    el.model.addEventListener('change', () => {
        format = R.formatFor(raekke.type, Number(el.model.value), raekke.alder);
        const gammel = ops;
        ops = R.tomOpstilling(format);
        ops.singler = gammel.singler.slice();
        forslag = [];
        el.autoNote.textContent = '';
        tegnAlt();
    });
    el.kamp.addEventListener('change', () => { tegnSeddel(); skrivUrl(); });
    el.antal.addEventListener('change', () => { forslag = []; tegnForslag(); });
    el.autoKnap.addEventListener('click', koerAuto);
    el.rydKnap.addEventListener('click', () => { ops = R.tomOpstilling(format); tegnAlt(); });
    el.kandidatKnap.addEventListener('click', findKandidater);
    el.kandidatTilfoej.addEventListener('click', tilfoejKandidater);
    el.indsaetKnap.addEventListener('click', tjekIndsat);
    // Kopieret fra en hjemmeside ligger spillernes links kun i udklipsholderens HTML
    el.indsaet.addEventListener('paste', (e) => {
        const h = e.clipboardData ? e.clipboardData.getData('text/html') : '';
        indsatHtml = (indsatHtml + (h || '')).slice(-400000);
    });
    el.indsaet.addEventListener('input', () => { if (!el.indsaet.value.trim()) indsatHtml = ''; });
    el.overblikKnap.addEventListener('click', visOverblik);
    el.overblikTilbage.addEventListener('click', () => { skrivUrlEfter(() => visHoldliste()); window.scrollTo({ top: 0 }); });
    el.periode.addEventListener('change', beregnOverblik);
    el.prioritet.addEventListener('change', beregnOverblik);
    el.overblikCsv.addEventListener('click', hentCsv);
    el.overblikUdskriv.addEventListener('click', () => window.print());
    el.kopierTekst.addEventListener('click', () => kopier(seddelTekst(), el.kopierTekst));
    el.kopierLink.addEventListener('click', () => kopier(location.href, el.kopierLink));
    el.udskriv.addEventListener('click', () => window.print());

    // ── Start ───────────────────────────────────────────────────────────────
    (async () => {
        try {
            const { json } = await api('/api/seasons');
            saeson = json.seasons && json.seasons[0] ? json.seasons[0].id : null;
        } catch { /* falder tilbage herunder */ }
        if (!saeson) {
            const nu = new Date();
            saeson = String(nu.getMonth() >= 6 ? nu.getFullYear() : nu.getFullYear() - 1);
        }
        const u = laesUrl();
        if (u.klubId && /^\d+$/.test(u.klubId) && u.klubNavn) {
            fraUrl = u;
            klub = { id: u.klubId, navn: u.klubNavn };
            el.klub.value = u.klubNavn;
            hentKlub();
        }
    })();
})();
