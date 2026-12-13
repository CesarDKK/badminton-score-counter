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
            manuel: liste('p').map((x) => x.split(':')), koen: liste('g').map((x) => x.split(':'))
        };
    }

    function skrivUrl() {
        const q = new URLSearchParams();
        if (klub) { q.set('klub', klub.id); q.set('navn', klub.navn); }
        if (hold) {
            q.set('hold', hold.noegle);
            if (format === '4spillere' || format === '4spillere8') q.set('m', format === '4spillere' ? '2' : '4');
            if (el.kamp.value) q.set('kamp', el.kamp.value);
            const faste = new Set(hold.spillere.map((s) => s.id));
            const ekstra = trup.filter((s) => !faste.has(s.id)).map((s) => s.id);
            if (ekstra.length) q.set('t', ekstra.join('.'));
            const fra = trup.filter((s) => !s.kan).map((s) => s.id);
            if (fra.length) q.set('fra', fra.join('.'));
            if (ops && R.brugte(ops).length) {
                if (ops.pladser) q.set('o', ops.pladser.map((p) => p.map((x) => x || '0').join('-')).join('.'));
                else {
                    q.set('s', ops.singler.map((x) => x || '0').join('.'));
                    q.set('d', ops.doubler.map((p) => `${p[0] || '0'}-${p[1] || '0'}`).join('.'));
                }
            }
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
        vis(el.holdValg, false); vis(el.holdVisning, false);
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

    function visHoldliste(svar) {
        vis(el.holdVisning, false);
        el.klubNavn.textContent = data.klub;
        const alder = svar && svar.alderTimer != null ? ` · kampdata hentet for ${svar.alderTimer < 1 ? 'under en time' : svar.alderTimer + ' timer'} siden` : '';
        el.klubMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1}${alder}`;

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

        if (fraUrl && fraUrl.hold && data.hold.some((h) => h.noegle === fraUrl.hold && holdRaekke(h).understoettet)) vaelgHold(fraUrl.hold);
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
            return { id: String(s.id), navn: s.navn, kampe: s.kampe || 0, sidst: s.sidst || '', koen: s.koen || null, kan: !fra.has(String(s.id)), profil: null, manuel: m, status: 'henter' };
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
        }).join('') || '<tr><td colspan="11" class="ingen">Ingen har spillet på holdet endnu i sæsonen. Tilføj spillere herunder.</td></tr>';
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
