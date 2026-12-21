/* statistik.badmintonapp.dk — klientlogik og grafer.
   Ingen eksterne biblioteker: graferne tegnes som SVG direkte.

   Alt hænger sammen: man kan klikke sig fra en søjle til en spiller, fra en
   spiller til et hold, fra et hold til en kamp og fra kampen tilbage til en
   spiller. Navigationen går gennem aabnSpiller() og aabnHold(), så det er de to
   steder tilstanden styres. */

(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const el = {
        form: $('soegForm'), klub: $('klub'), saeson: $('saeson'), soegKnap: $('soegKnap'),
        besked: $('besked'), klubValg: $('klubValg'), klubliste: $('klubliste'),
        fremdrift: $('fremdrift'), fremdriftTitel: $('fremdriftTitel'), fremdriftTekst: $('fremdriftTekst'),
        barFill: $('barFill'), fremdriftMeta: $('fremdriftMeta'),
        resultat: $('resultat'), klubNavn: $('klubNavn'), klubMeta: $('klubMeta'),
        noegletal: $('noegletal'), holdTabel: $('holdTabel'), spillerTabel: $('spillerTabel'),
        filter: $('filter'), tabelTom: $('tabelTom'), kilde: $('kilde'),
        filterbjaelke: $('filterbjaelke'), filterTekst: $('filterTekst'), filterRyd: $('filterRyd'),
        aargangFilter: $('aargangFilter'),
        opdatering: $('opdatering'), opdateringTekst: $('opdateringTekst'), opdateringFill: $('opdateringFill'),
        csvSpillere: $('csvSpillere'), csvSpillerHold: $('csvSpillerHold'),
        csvMakkere: $('csvMakkere'), csvHold: $('csvHold')
    };

    let data = null;
    let aktuel = null;          // { klub, season }
    let holdKort = new Map();   // holdnøgle → spillerne på holdet
    let navneKort = new Map();  // spiller-id → navn
    let kampeKort = null;       // holdnøgle → kampene
    let kampeHenter = null;     // igangværende hentning af kampe
    let sorter = { felt: 'kampe', ned: true };
    let groft = null;           // aktivt filter sat ved klik i en graf
    let udenFaelles = false;    // true = kun klubbens egne hold; holdfællesskaber tages ud på serveren
    let opdTimer = null;        // følger en genhentning i baggrunden
    let aargangFilter = null;   // valgt årgang — styrer hele siden; serveren filtrerer før aggregering
    let startAargang = null;    // årgang fra URL'en ved opstart, bruges én gang ved første klubvalg
    let pollTimer = null;
    let hentGen = 0;            // øges ved hver ny hentning; svar fra en ældre
                               // hentning kasseres, så to hurtige klik ikke
                               // ender med at vise den forkerte klubs data

    const nf = new Intl.NumberFormat('da-DK');
    const nf1 = new Intl.NumberFormat('da-DK', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    function besked(tekst, erFejl) {
        el.besked.textContent = tekst || '';
        el.besked.classList.toggle('fejl', !!erFejl);
    }

    function vis(node, synlig) { node.hidden = !synlig; }

    /** Spillerens profil hos badmintonplayer. Åbnes altid i en ny fane. */
    const profilUrl = (id) => `https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#${encodeURIComponent(id)}`;

    /** Et spillernavn er altid et link til profilen — resten af feltet folder ud. */
    function spillerLink(id, navn, ekstraKlasse = '') {
        return `<a class="spiller-link ${ekstraKlasse}" href="${esc(profilUrl(id))}" target="_blank" rel="noopener"
            title="Åbn ${esc(navn)} på badmintonplayer.dk">${esc(navn)}<span class="ud" aria-hidden="true">↗</span></a>`;
    }

    async function hentJson(url) {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        let json = null;
        try { json = await res.json(); } catch { /* tom krop */ }
        return { ok: res.ok, status: res.status, json: json || {} };
    }

    // ── Opstart ─────────────────────────────────────────────────────────────
    async function init() {
        const { json } = await hentJson('/api/seasons');
        const seasons = json.seasons || [];
        el.saeson.innerHTML = seasons.map((s) => `<option value="${esc(s.id)}">${esc(s.navn)}</option>`).join('');

        // Den nyeste sæson har ingen kampe endnu i sommerpausen (juli til midt i september)
        // — vælg den forrige der, ellers den, vi er i.
        const nu = new Date();
        const pause = nu.getMonth() === 6 || nu.getMonth() === 7 || (nu.getMonth() === 8 && nu.getDate() < 15);
        if (pause && seasons.length > 1) el.saeson.value = seasons[1].id;

        const p = new URLSearchParams(location.search);
        if (p.get('saeson') && seasons.some((s) => s.id === p.get('saeson'))) el.saeson.value = p.get('saeson');
        startAargang = p.get('aargang') || null;
        udenFaelles = p.get('faelles') === '0';
        if (p.get('klub')) { el.klub.value = p.get('klub'); el.form.requestSubmit(); }
    }

    el.form.addEventListener('submit', (e) => {
        e.preventDefault();
        soeg(el.klub.value.trim(), el.saeson.value);
    });

    async function soeg(navn, season) {
        if (navn.length < 2) return besked('Skriv mindst to bogstaver af klubnavnet.', true);
        stopPoll();
        vis(el.klubValg, false);
        vis(el.fremdrift, false);
        vis(el.resultat, false);
        besked('Søger …');
        el.soegKnap.disabled = true;

        const { ok, json } = await hentJson('/api/clubs?q=' + encodeURIComponent(navn));
        el.soegKnap.disabled = false;
        if (!ok) return besked(json.fejl || 'Kunne ikke søge lige nu.', true);

        const klubber = json.klubber || [];
        if (!klubber.length) return besked(`Ingen klub hos badmintonplayer.dk hedder noget med "${navn}".`, true);
        if (klubber.length === 1) return vaelgKlub(klubber[0], season);

        besked(`${klubber.length} klubber matcher "${navn}".`);
        el.klubliste.innerHTML = klubber
            .map((k) => `<button type="button" class="klubvalg" data-id="${esc(k.id)}" data-navn="${esc(k.navn)}">${esc(k.navn)}</button>`)
            .join('');
        vis(el.klubValg, true);
    }

    el.klubliste.addEventListener('click', (e) => {
        const knap = e.target.closest('.klubvalg');
        if (!knap) return;
        vaelgKlub({ id: knap.dataset.id, navn: knap.dataset.navn }, el.saeson.value);
    });

    async function vaelgKlub(klub, season) {
        vis(el.klubValg, false);
        besked(`${klub.navn} — sæson ${sæsonNavn(season)}`);
        // En ny klub starter ufiltreret — medmindre URL'en ved opstart bad om en årgang.
        aargangFilter = startAargang;
        startAargang = null;
        opdaterUrl(klub, season);
        hentStatistik(klub, season);
    }

    /** Holder URL'en i sync, så et link til klub, sæson og årgang kan deles. */
    function opdaterUrl(klub, season) {
        const url = new URL(location.href);
        url.searchParams.set('klub', klub.navn);
        url.searchParams.set('saeson', season);
        if (aargangFilter) url.searchParams.set('aargang', aargangFilter);
        else url.searchParams.delete('aargang');
        if (udenFaelles) url.searchParams.set('faelles', '0');
        else url.searchParams.delete('faelles');
        history.replaceState(null, '', url);
    }

    function sæsonNavn(id) {
        const o = [...el.saeson.options].find((x) => x.value === id);
        return o ? o.textContent : id;
    }

    // ── Hentning + fremdrift ────────────────────────────────────────────────
    async function hentStatistik(klub, season, gen = ++hentGen) {
        let q = `clubId=${encodeURIComponent(klub.id)}&clubName=${encodeURIComponent(klub.navn)}&season=${encodeURIComponent(season)}`;
        if (aargangFilter) q += `&aargang=${encodeURIComponent(aargangFilter)}`;
        if (udenFaelles) q += '&faelles=0';
        const { ok, status, json } = await hentJson('/api/stats?' + q);
        if (gen !== hentGen) return; // en nyere hentning er startet — kassér dette svar

        if (status === 429) { vis(el.fremdrift, false); return besked(json.fejl, true); }
        if (status === 202 && json.job) { visFremdrift(json.job); return følgJob(json.job.id, klub, season, gen); }
        if (!ok) { vis(el.fremdrift, false); return besked(json.fejl || 'Noget gik galt.', true); }

        vis(el.fremdrift, false);
        // Skifter man kun årgang, er kampene (der er klubdækkende) stadig gyldige —
        // de hentes kun forfra når klub eller sæson skifter.
        const sammeKlub = !!aktuel && aktuel.klub.id === klub.id && aktuel.season === season;
        if (!sammeKlub) { kampeKort = null; kampeHenter = null; }
        data = json.data;
        // Serveren ignorerer ukendte årgange stille — følg dens svar, så knapper og URL ikke lyver.
        aargangFilter = data.aargangFilter || null;
        if (!(data.faelles && data.faelles.hold.length)) udenFaelles = false;
        aktuel = { klub, season };
        opdaterUrl(klub, season);
        render(json, sammeKlub);
        foelgOpdatering(json.job, klub, season, gen);
    }

    /**
     * Gamle tal vises med det samme, mens friske hentes i baggrunden. Her vises,
     * hvor langt den hentning er — og tallene skiftes ud, når den er færdig.
     */
    function foelgOpdatering(job, klub, season, gen) {
        clearTimeout(opdTimer);
        if (!job) { vis(el.opdatering, false); return; }
        const tegn = (j) => {
            const f = FASER[j.fase] || { tekst: j.fase, vaegt: 0, andel: 0 };
            const pct = Math.min(99, Math.round((f.vaegt + f.andel * (j.total ? j.faerdig / j.total : 0)) * 100));
            el.opdateringFill.style.width = pct + '%';
            el.opdateringTekst.textContent = j.status === 'venter'
                ? 'Friske tal hentes hos badmintonplayer.dk — venter i kø …'
                : `Friske tal hentes hos badmintonplayer.dk — ${f.tekst.replace(/ …$/, '').toLowerCase()}${j.total ? `, ${nf.format(j.faerdig)} af ${nf.format(j.total)}` : ''} · ${pct} %`;
        };
        vis(el.opdatering, true);
        tegn(job);
        const tik = async () => {
            const { ok, json } = await hentJson('/api/jobs/' + encodeURIComponent(job.id));
            if (gen !== hentGen) return;
            if (!ok || json.job.status === 'fejlet') { vis(el.opdatering, false); return; }
            if (json.job.status === 'færdig') { vis(el.opdatering, false); return hentStatistik(klub, season); }
            tegn(json.job);
            opdTimer = setTimeout(tik, 2500);
        };
        opdTimer = setTimeout(tik, 2500);
    }

    const FASER = {
        'i kø': { tekst: 'Venter på at komme til …', vaegt: 0, andel: 0 },
        'starter': { tekst: 'Starter …', vaegt: 0, andel: 0.01 },
        'raekker': { tekst: 'Finder klubbens rækker', vaegt: 0, andel: 0.02 },
        'hold': { tekst: 'Finder holdene i hver pulje', vaegt: 0.02, andel: 0.15 },
        'kampprogram': { tekst: 'Henter kampprogrammer', vaegt: 0.17, andel: 0.15 },
        'holdsedler': { tekst: 'Læser holdsedler kamp for kamp', vaegt: 0.32, andel: 0.68 }
    };

    function visFremdrift(job) {
        vis(el.resultat, false);
        vis(el.fremdrift, true);
        besked('');
        opdaterFremdrift(job);
    }

    function opdaterFremdrift(job) {
        const f = FASER[job.fase] || { tekst: job.fase, vaegt: 0, andel: 0 };
        const delvis = job.total ? job.faerdig / job.total : 0;
        const pct = Math.min(99, Math.round((f.vaegt + f.andel * delvis) * 100));
        el.barFill.style.width = pct + '%';
        el.fremdriftTitel.textContent = `Henter ${job.clubName} ${sæsonNavn(job.season)}`;
        el.fremdriftTekst.textContent = f.tekst;

        if (job.status === 'venter') {
            el.fremdriftMeta.textContent = job.koePlads > 0
                ? `Nummer ${job.koePlads + 1} i køen — en anden klub hentes lige nu.`
                : 'Klar til at gå i gang …';
        } else if (job.total) {
            el.fremdriftMeta.textContent = `${nf.format(job.faerdig)} af ${nf.format(job.total)} · ${pct} %`;
        } else {
            el.fremdriftMeta.textContent = pct + ' %';
        }
    }

    function stopPoll() { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } }

    function følgJob(jobId, klub, season, gen = hentGen) {
        stopPoll();
        const tik = async () => {
            const { ok, json } = await hentJson('/api/jobs/' + encodeURIComponent(jobId));
            if (gen !== hentGen) return; // en nyere hentning har overhalet denne
            if (!ok) { vis(el.fremdrift, false); return besked(json.fejl || 'Mistede forbindelsen til jobbet.', true); }
            const job = json.job;
            opdaterFremdrift(job);
            if (job.status === 'færdig') {
                el.barFill.style.width = '100%';
                return hentStatistik(klub, season, gen);
            }
            if (job.status === 'fejlet') {
                vis(el.fremdrift, false);
                return besked('Indsamlingen fejlede: ' + job.fejl, true);
            }
            pollTimer = setTimeout(tik, 2000);
        };
        pollTimer = setTimeout(tik, 1200);
    }

    // ── Visning ─────────────────────────────────────────────────────────────
    function render(svar, behold) {
        const { klub, season } = aktuel;
        groft = null;
        el.filter.value = '';

        el.klubNavn.textContent = data.klub;
        const alder = svar.forældet
            ? ` · hentet for ${svar.alderTimer} timer siden`
            : (svar.alderTimer ? ` · opdateret for ${svar.alderTimer} timer siden` : ' · lige hentet');
        const kun = aargangFilter ? ` · kun ${aargangFilter}` : '';
        const fh = (data.faelles && data.faelles.hold) || [];
        const faelles = !fh.length ? '' : (udenFaelles
            ? ` · uden ${fh.length} ${fh.length === 1 ? 'holdfællesskab' : 'holdfællesskaber'}`
            : ` · ${fh.length} ${fh.length === 1 ? 'holdfællesskab tæller' : 'holdfællesskaber tæller'} med, også spillere fra de andre klubber`);
        el.klubMeta.textContent = `Sæson ${sæsonNavn(season)}${kun}${alder}${faelles}`;

        navneKort = new Map(data.spillere.map((s) => [s.id, s.navn]));

        const n = data.noegletal;
        const snit = n.spillere ? nf1.format(sumKampe() / n.spillere) : '0';
        el.noegletal.innerHTML = [
            ['Spillere', nf.format(n.spillere)],
            ['Hold', nf.format(n.hold)],
            ['Holdkampe', nf.format(n.kampeMedHoldseddel)],
            ['Discipliner', nf.format(n.discipliner || 0)],
            ['Sejrsprocent', n.sejrspct == null ? '—' : n.sejrspct + ' %'],
            ['Kampe pr. spiller', snit]
        ].map(([etiket, v]) => `<div class="tal-kort"><span class="vaerdi">${esc(v)}</span><span class="etiket">${esc(etiket)}</span></div>`).join('');

        tegnAargangFilter();
        tegnTop();
        tegnAargang();
        tegnFordeling();
        tegnSejr();
        tegnDdiscipliner();
        tegnMaaned();
        tegnHoldTabel();
        tegnSpillere();
        opdaterFilterbjaelke();

        let q = `clubId=${encodeURIComponent(klub.id)}&season=${encodeURIComponent(season)}`;
        if (aargangFilter) q += `&aargang=${encodeURIComponent(aargangFilter)}`;
        if (udenFaelles) q += '&faelles=0';
        el.csvSpillere.href = `/api/export?${q}&type=spillere`;
        el.csvSpillerHold.href = `/api/export?${q}&type=spiller-hold`;
        el.csvMakkere.href = `/api/export?${q}&type=makkere`;
        el.csvHold.href = `/api/export?${q}&type=hold`;

        el.kilde.textContent = `Kilde: badmintonplayer.dk, holdturneringen. ${nf.format(n.kampeFundet)} kampe fundet, `
            + `heraf ${nf.format(n.kampeMedHoldseddel)} med holdseddel. En spiller tælles én gang pr. holdkamp, `
            + 'også hvis vedkommende spillede flere discipliner i den — sejre tælles derimod pr. disciplin, '
            + 'udregnet af sætcifrene, og walkover tæller med. Discipliner uden resultat indgår ikke i sejrsprocenten. '
            + 'Tal opdateres højst én gang i døgnet.';

        vis(el.resultat, true);
        besked('');
        // Ved et årgangsskift bliver man stående — kun en ny klub ruller op til resultatet.
        if (!behold) el.resultat.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function sumKampe() { return data.spillere.reduce((s, p) => s + p.kampe, 0); }

    // ── Årgangsfilter — styrer hele siden ───────────────────────────────────
    /** Knapperne bygges af klubbens faktiske årgange — altid den fulde liste, også når der er filtreret. */
    function tegnAargangFilter() {
        const node = el.aargangFilter;
        const aargange = data.aargange || [];
        const fh = (data.faelles && data.faelles.hold) || [];
        // Holdfællesskaber med andre klubber kan tages ud af alle tal med ét tryk
        const faellesKnap = fh.length
            ? `<button type="button" class="aargang-knap faelles-knap${udenFaelles ? ' aktiv' : ''}" data-faelles aria-pressed="${udenFaelles}"
                title="${esc(fh.join(', '))} — fællesholdene har også spillere fra de andre klubber">Uden holdfællesskaber</button>`
            : '';
        if (aargange.length < 2) { node.innerHTML = faellesKnap; vis(node, !!faellesKnap); return; }

        const knap = (vaerdi, tekst, titel) => {
            const aktiv = (vaerdi || null) === aargangFilter;
            return `<button type="button" class="aargang-knap${aktiv ? ' aktiv' : ''}" data-aargang="${esc(vaerdi)}"
                aria-pressed="${aktiv}" title="${esc(titel)}">${esc(tekst)}</button>`;
        };

        node.innerHTML = '<span class="etiket">Vis</span>'
            + knap('', 'Alle', 'Hele klubben')
            + aargange.map((a) => knap(a.aargang, a.aargang, `${a.aargang} — ${a.kampe} kampe, ${a.spillere} spillere`)).join('')
            + faellesKnap;
        vis(node, true);
    }

    el.aargangFilter.addEventListener('click', (e) => {
        if (e.target.closest('[data-faelles]') && aktuel) {
            udenFaelles = !udenFaelles;
            opdaterUrl(aktuel.klub, aktuel.season);
            return hentStatistik(aktuel.klub, aktuel.season);
        }
        const knap = e.target.closest('[data-aargang]');
        if (knap) vaelgAargang(knap.dataset.aargang || null);
    });

    /** Vælger en årgang (null = alle). Klik på den valgte igen slår filteret fra. */
    function vaelgAargang(aargang) {
        if (!aktuel) return;
        const ny = aargang && aargang !== aargangFilter ? aargang : null;
        if (ny === aargangFilter) return;
        aargangFilter = ny;
        opdaterUrl(aktuel.klub, aktuel.season);
        hentStatistik(aktuel.klub, aktuel.season);
    }

    // ── Grafer ──────────────────────────────────────────────────────────────
    const FORLOEB = `<defs><linearGradient id="stat-forloeb" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#4a5c6a"/><stop offset="100%" stop-color="#e94560"/></linearGradient>
        <linearGradient id="stat-lodret" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stop-color="#4a5c6a"/><stop offset="100%" stop-color="#e94560"/></linearGradient></defs>`;

    function tom(node, tekst) { node.innerHTML = `<p class="graf-tom">${esc(tekst)}</p>`; }

    /** Vandrette søjler — klik åbner spilleren i tabellen. */
    function tegnTop() {
        const node = $('grafTop');
        const raekker = data.spillere.slice(0, 20);
        if (!raekker.length) return tom(node, 'Ingen spillere fundet.');

        const H = 26, pad = 8, navnBredde = 210, talBredde = 44;
        const bredde = 760;
        const hoejde = raekker.length * H + pad * 2;
        const maks = raekker[0].kampe || 1;
        const sporBredde = bredde - navnBredde - talBredde;

        // Navnet og søjlen er adskilt: navnet linker til profilen, søjlen åbner
        // spilleren i tabellen nedenfor.
        const dele = raekker.map((s, i) => {
            const y = pad + i * H;
            const w = Math.max(2, (s.kampe / maks) * sporBredde);
            return `<a class="navn-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">
                    <rect class="ramme" x="0" y="${y}" width="${navnBredde - 8}" height="${H - 2}" rx="4"></rect>
                    <text class="etiket" x="0" y="${y + 15}">${esc(kort(s.navn, 28))}</text>
                    <title>Åbn ${esc(s.navn)} på badmintonplayer.dk</title></a>
                <g class="klikbar" data-spiller="${esc(s.id)}">
                    <rect class="ramme" x="${navnBredde - 6}" y="${y}" width="${bredde - navnBredde + 6}" height="${H - 2}" rx="4"></rect>
                    <rect class="soejle" x="${navnBredde}" y="${y + 4}" width="${w}" height="15" rx="4"></rect>
                    <text class="vaerdi" x="${navnBredde + w + 8}" y="${y + 16}">${s.kampe}</text>
                    <title>${esc(s.navn)} — ${s.kampe} kampe på ${s.antalHold} hold</title></g>`;
        }).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img"
            aria-label="De 20 spillere med flest kampe">${FORLOEB}${dele}</svg>`;
    }

    /** Grupperede søjler — klik filtrerer til én årgang. */
    function tegnAargang() {
        const node = $('grafAargang');
        const raekker = data.aargange;
        if (!raekker.length) return tom(node, 'Ingen årgange fundet.');

        const bredde = 520, hoejde = 260, bund = 42, top = 14, venstre = 34;
        const maks = Math.max(...raekker.map((r) => Math.max(r.kampe, r.spillere)), 1);
        const spor = (bredde - venstre - 8) / raekker.length;
        const bw = Math.min(16, spor / 2.6);
        const y = (v) => hoejde - bund - (v / maks) * (hoejde - bund - top);

        let gitter = '';
        for (let i = 0; i <= 4; i++) {
            const v = Math.round(maks * i / 4);
            gitter += `<line class="gitter" x1="${venstre}" y1="${y(v)}" x2="${bredde - 4}" y2="${y(v)}"></line>`
                + `<text class="akse" x="0" y="${y(v) + 4}">${v}</text>`;
        }

        const dele = raekker.map((r, i) => {
            const x = venstre + i * spor + spor / 2;
            const aktiv = r.aargang === aargangFilter ? ' aktiv' : '';
            return `<g class="klikbar${aktiv}" data-aargang="${esc(r.aargang)}">
                <rect class="ramme" x="${x - spor / 2}" y="${top - 8}" width="${spor}" height="${hoejde - bund - top + 8}" rx="4"></rect>
                <rect class="soejle" x="${x - bw - 2}" y="${y(r.kampe)}" width="${bw}" height="${hoejde - bund - y(r.kampe)}" rx="3"></rect>
                <rect class="soejle--alt" x="${x + 2}" y="${y(r.spillere)}" width="${bw}" height="${hoejde - bund - y(r.spillere)}" rx="3"></rect>
                <text class="akse" x="${x}" y="${hoejde - bund + 16}" text-anchor="middle"
                    transform="rotate(-40 ${x} ${hoejde - bund + 16})">${esc(r.aargang)}</text>
                <title>${esc(r.aargang)} — ${r.kampe} kampe, ${r.spillere} spillere</title></g>`;
        }).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img"
            aria-label="Kampe og spillere pr. årgang">${FORLOEB}${gitter}${dele}</svg>`
            + `<div class="forklaring"><span><i style="background:linear-gradient(90deg,#4a5c6a,#e94560)"></i>Kampe</span>`
            + `<span><i style="background:rgba(74,92,106,0.75)"></i>Spillere</span></div>`;
    }

    /** Klik viser netop de spillere der er brugt på så mange hold. */
    function tegnFordeling() {
        const node = $('grafFordeling');
        const poster = Object.entries(data.holdFordeling)
            .map(([k, v]) => ({ antal: Number(k), spillere: v }))
            .sort((a, b) => a.antal - b.antal);
        if (!poster.length) return tom(node, 'Ingen data.');

        const bredde = 520, hoejde = 260, bund = 46, top = 18, venstre = 34;
        const maks = Math.max(...poster.map((p) => p.spillere), 1);
        const spor = (bredde - venstre - 8) / poster.length;
        const bw = Math.min(56, spor * 0.55);
        const y = (v) => hoejde - bund - (v / maks) * (hoejde - bund - top);

        let gitter = '';
        for (let i = 0; i <= 4; i++) {
            const v = Math.round(maks * i / 4);
            gitter += `<line class="gitter" x1="${venstre}" y1="${y(v)}" x2="${bredde - 4}" y2="${y(v)}"></line>`
                + `<text class="akse" x="0" y="${y(v) + 4}">${v}</text>`;
        }

        const dele = poster.map((p, i) => {
            const x = venstre + i * spor + spor / 2;
            return `<g class="klikbar" data-antalhold="${p.antal}">
                <rect class="ramme" x="${x - spor / 2}" y="${top - 12}" width="${spor}" height="${hoejde - bund - top + 12}" rx="4"></rect>
                <rect fill="url(#stat-lodret)" x="${x - bw / 2}" y="${y(p.spillere)}" width="${bw}" height="${hoejde - bund - y(p.spillere)}" rx="4"></rect>
                <text class="vaerdi" x="${x}" y="${y(p.spillere) - 6}" text-anchor="middle">${p.spillere}</text>
                <text class="akse" x="${x}" y="${hoejde - bund + 18}" text-anchor="middle">${p.antal} hold</text>
                <title>${p.spillere} spillere har spillet for ${p.antal} hold</title></g>`;
        }).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img"
            aria-label="Antal spillere fordelt på hvor mange hold de har spillet for">${FORLOEB}${gitter}${dele}</svg>`;
    }

    /** Bedste sejrsprocent blandt dem der har spillet nok til at tallet siger noget. */
    const MIN_AFGJORTE = 10;
    function tegnSejr() {
        const node = $('grafSejr');
        const raekker = data.spillere
            .filter((s) => s.sejrspct != null && (s.vundet + s.tabt) >= MIN_AFGJORTE)
            .sort((a, b) => b.sejrspct - a.sejrspct || (b.vundet + b.tabt) - (a.vundet + a.tabt))
            .slice(0, 20);
        if (!raekker.length) {
            return tom(node, `Ingen spillere har ${MIN_AFGJORTE} afgjorte discipliner endnu.`);
        }

        const H = 26, pad = 8, navnBredde = 210, talBredde = 60;
        const bredde = 760;
        const hoejde = raekker.length * H + pad * 2;
        const sporBredde = bredde - navnBredde - talBredde;

        const dele = raekker.map((s, i) => {
            const y = pad + i * H;
            const w = Math.max(2, (s.sejrspct / 100) * sporBredde);
            return `<a class="navn-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">
                    <rect class="ramme" x="0" y="${y}" width="${navnBredde - 8}" height="${H - 2}" rx="4"></rect>
                    <text class="etiket" x="0" y="${y + 15}">${esc(kort(s.navn, 28))}</text>
                    <title>Åbn ${esc(s.navn)} på badmintonplayer.dk</title></a>
                <g class="klikbar" data-spiller="${esc(s.id)}">
                    <rect class="ramme" x="${navnBredde - 6}" y="${y}" width="${bredde - navnBredde + 6}" height="${H - 2}" rx="4"></rect>
                    <rect class="soejle" x="${navnBredde}" y="${y + 4}" width="${w}" height="15" rx="4"></rect>
                    <text class="vaerdi" x="${navnBredde + w + 8}" y="${y + 16}">${s.sejrspct} %</text>
                    <title>${esc(s.navn)} — ${s.vundet} vundet, ${s.tabt} tabt</title></g>`;
        }).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img"
            aria-label="Spillere med højest sejrsprocent">${FORLOEB}${dele}</svg>`;
    }

    /** Single, double og mix — antal spillede og hvor mange der blev vundet. */
    function tegnDdiscipliner() {
        const node = $('grafDiscipliner');
        const typer = [['Single', 'single'], ['Double', 'double'], ['Mix', 'mix']];
        const poster = typer.map(([navn, noegle]) => {
            let spillet = 0, vundet = 0, tabt = 0;
            for (const d of data.disciplinFordeling || []) {
                if (d.type !== noegle) continue;
                spillet += d.spillet; vundet += d.vundet; tabt += d.tabt;
            }
            return { navn, spillet, vundet, tabt, pct: (vundet + tabt) ? Math.round(vundet / (vundet + tabt) * 100) : null };
        }).filter((p) => p.spillet > 0);

        if (!poster.length) return tom(node, 'Ingen discipliner fundet.');

        const bredde = 520, hoejde = 260, bund = 52, top = 20, venstre = 34;
        const maks = Math.max(...poster.map((p) => p.spillet), 1);
        const spor = (bredde - venstre - 8) / poster.length;
        const bw = Math.min(46, spor * 0.42);
        const y = (v) => hoejde - bund - (v / maks) * (hoejde - bund - top);

        let gitter = '';
        for (let i = 0; i <= 4; i++) {
            const v = Math.round(maks * i / 4);
            gitter += `<line class="gitter" x1="${venstre}" y1="${y(v)}" x2="${bredde - 4}" y2="${y(v)}"></line>`
                + `<text class="akse" x="0" y="${y(v) + 4}">${v}</text>`;
        }

        const dele = poster.map((p, i) => {
            const x = venstre + i * spor + spor / 2;
            return `<g>
                <rect class="soejle" x="${x - bw - 3}" y="${y(p.spillet)}" width="${bw}" height="${hoejde - bund - y(p.spillet)}" rx="4"></rect>
                <rect class="soejle--alt" x="${x + 3}" y="${y(p.vundet)}" width="${bw}" height="${hoejde - bund - y(p.vundet)}" rx="4"></rect>
                <text class="vaerdi" x="${x - bw / 2 - 3}" y="${y(p.spillet) - 6}" text-anchor="middle">${p.spillet}</text>
                <text class="vaerdi" x="${x + bw / 2 + 3}" y="${y(p.vundet) - 6}" text-anchor="middle">${p.vundet}</text>
                <text class="akse" x="${x}" y="${hoejde - bund + 18}" text-anchor="middle">${esc(p.navn)}</text>
                <text class="akse" x="${x}" y="${hoejde - bund + 34}" text-anchor="middle">${p.pct == null ? '' : p.pct + ' %'}</text>
                <title>${esc(p.navn)}: ${p.spillet} spillet, ${p.vundet} vundet, ${p.tabt} tabt</title></g>`;
        }).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img"
            aria-label="Antal discipliner spillet og vundet">${FORLOEB}${gitter}${dele}</svg>`
            + `<div class="forklaring"><span><i style="background:linear-gradient(90deg,#4a5c6a,#e94560)"></i>Spillet</span>`
            + `<span><i style="background:rgba(74,92,106,0.75)"></i>Vundet</span></div>`;
    }

    /** Kampe måned for måned. */
    function tegnMaaned() {
        const node = $('grafMaaned');
        const raekker = data.perMaaned;
        if (raekker.length < 2) return tom(node, 'For få kampe med dato til at tegne en kurve.');

        const bredde = 760, hoejde = 240, bund = 38, top = 18, venstre = 36;
        const maks = Math.max(...raekker.map((r) => r.kampe), 1);
        const x = (i) => venstre + (i / (raekker.length - 1)) * (bredde - venstre - 12);
        const y = (v) => hoejde - bund - (v / maks) * (hoejde - bund - top);

        let gitter = '';
        for (let i = 0; i <= 4; i++) {
            const v = Math.round(maks * i / 4);
            gitter += `<line class="gitter" x1="${venstre}" y1="${y(v)}" x2="${bredde - 6}" y2="${y(v)}"></line>`
                + `<text class="akse" x="0" y="${y(v) + 4}">${v}</text>`;
        }

        const punkter = raekker.map((r, i) => `${x(i)},${y(r.kampe)}`).join(' ');
        const flade = `${venstre},${hoejde - bund} ${punkter} ${x(raekker.length - 1)},${hoejde - bund}`;
        const prikker = raekker.map((r, i) => `<circle class="prik" cx="${x(i)}" cy="${y(r.kampe)}" r="3.5"><title>${esc(maanedNavn(r.maaned))}: ${r.kampe} kampe</title></circle>`).join('');
        const akse = raekker.map((r, i) => (raekker.length > 9 && i % 2) ? '' :
            `<text class="akse" x="${x(i)}" y="${hoejde - bund + 18}" text-anchor="middle">${esc(maanedKort(r.maaned))}</text>`).join('');

        node.innerHTML = `<svg viewBox="0 0 ${bredde} ${hoejde}" role="img" aria-label="Antal holdkampe måned for måned">
            ${gitter}<polygon class="flade" points="${flade}"></polygon>
            <polyline class="linje" points="${punkter}"></polyline>${prikker}${akse}</svg>`;
    }

    const MAANEDER = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
    const MAANEDER_KORT = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
    function maanedNavn(m) { const [a, b] = m.split('-'); return `${MAANEDER[Number(b) - 1]} ${a}`; }
    function maanedKort(m) { const [a, b] = m.split('-'); return `${MAANEDER_KORT[Number(b) - 1]} ${a.slice(2)}`; }
    function kort(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

    // Klik i graferne
    $('grafTop').addEventListener('click', (e) => {
        const g = e.target.closest('[data-spiller]');
        if (g) aabnSpiller(g.dataset.spiller);
    });
    $('grafAargang').addEventListener('click', (e) => {
        const g = e.target.closest('[data-aargang]');
        if (g) vaelgAargang(g.dataset.aargang);
    });
    $('grafFordeling').addEventListener('click', (e) => {
        const g = e.target.closest('[data-antalhold]');
        if (g) saetFilter({ type: 'antalHold', vaerdi: Number(g.dataset.antalhold) });
    });
    $('grafSejr').addEventListener('click', (e) => {
        const g = e.target.closest('[data-spiller]');
        if (g) aabnSpiller(g.dataset.spiller);
    });

    // ── Filter sat fra en graf ──────────────────────────────────────────────
    function saetFilter(nyt) {
        const samme = groft && groft.type === nyt.type && groft.vaerdi === nyt.vaerdi;
        groft = samme ? null : nyt;
        opdaterFilterbjaelke();
        tegnHoldTabel();
        tegnSpillere();
        if (groft) el.filterbjaelke.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function rydFilter() {
        if (!groft) return;
        groft = null;
        opdaterFilterbjaelke();
        tegnHoldTabel();
        tegnSpillere();
    }

    el.filterRyd.addEventListener('click', rydFilter);

    function opdaterFilterbjaelke() {
        vis(el.filterbjaelke, !!groft);
        if (!groft) { el.filterTekst.textContent = ''; return; }
        el.filterTekst.textContent = `Viser kun spillere der har spillet for ${groft.vaerdi === 1 ? 'ét hold' : groft.vaerdi + ' hold'}`;
    }

    /** Årgang filtreres på serveren — her er det kun "antal hold"-filteret fra grafen. */
    function spillerePassererFilter(s) {
        if (!groft) return true;
        return s.antalHold === groft.vaerdi;
    }

    // ── Kampe (hentes først når nogen folder et hold ud) ────────────────────
    function sikrKampe() {
        if (kampeKort) return Promise.resolve(kampeKort);
        if (kampeHenter) return kampeHenter;
        const q = `clubId=${encodeURIComponent(aktuel.klub.id)}&season=${encodeURIComponent(aktuel.season)}`;
        kampeHenter = hentJson('/api/matches?' + q).then(({ ok, json }) => {
            kampeKort = new Map();
            if (ok) {
                for (const k of json.kampe || []) {
                    if (!kampeKort.has(k.hold)) kampeKort.set(k.hold, []);
                    kampeKort.get(k.hold).push(k);
                }
                for (const liste of kampeKort.values()) liste.sort((a, b) => datoTal(a.tid) - datoTal(b.tid));
            }
            kampeHenter = null;
            return kampeKort;
        });
        return kampeHenter;
    }

    /** "lø 11-04-2026 10:30" → sorterbart tal. */
    function datoTal(tid) {
        const m = /(\d{2})[-.](\d{2})[-.](\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(String(tid || ''));
        if (!m) return 0;
        return Number(`${m[3]}${m[2]}${m[1]}${m[4] || '00'}${m[5] || '00'}`);
    }

    function kortDato(tid) {
        const m = /(\w{2})\s+(\d{2})[-.](\d{2})[-.](\d{4})\s*(\d{2}:\d{2})?/.exec(String(tid || ''));
        return m ? `${m[1]} ${m[2]}-${m[3]} ${m[5] || ''}`.trim() : (tid || '—');
    }

    // ── Holdtabellen ────────────────────────────────────────────────────────
    /** Holdnøgle → spillerne på holdet, flest kampe først. Udledt af spillerlisten. */
    function spillerePrHold() {
        const kort = new Map();
        for (const s of data.spillere) {
            for (const h of s.hold) {
                if (!kort.has(h.navn)) kort.set(h.navn, []);
                kort.get(h.navn).push({ id: s.id, navn: s.navn, kampe: h.kampe });
            }
        }
        for (const liste of kort.values()) {
            liste.sort((a, b) => b.kampe - a.kampe || a.navn.localeCompare(b.navn, 'da'));
        }
        return kort;
    }

    /** "nr. 1 af 4" pr. række — et hold kan stå i både pulje og slutspil. */
    function placeringTekst(placeringer) {
        if (!placeringer || !placeringer.length) return '<span class="ingen">—</span>';
        return placeringer.map((p) => {
            const guld = p.plads === 1 ? ' plads--guld' : '';
            const titel = `${p.raekke}${p.point == null ? '' : ` · ${p.point} point`}`;
            return `<span class="plads${guld}" title="${esc(titel)}">nr. ${p.plads}${p.antalHold ? ' af ' + p.antalHold : ''}</span>`;
        }).join(' ');
    }

    function tegnHoldTabel() {
        holdKort = spillerePrHold();
        const raekker = data.hold; // årgang er allerede filtreret fra serverens side

        el.holdTabel.tBodies[0].innerHTML = raekker.map((h) => `<tr class="hold" data-noegle="${esc(h.noegle)}">
            <td>${esc(h.aargang)}</td>
            <td>${esc(h.hold)}${h.faellesskab ? ' <span class="maerke" title="Holdet spilles sammen med andre klubber og har også deres spillere">holdfællesskab</span>' : ''}</td>
            <td class="navn">${esc(h.raekker.join(' · '))}</td>
            <td class="navn">${placeringTekst(h.placeringer)}</td>
            <td class="tal">${h.spillere}</td>
            <td class="tal">${h.kampe}</td></tr>`).join('');
    }

    function lukAlle(tbody) {
        [...tbody.querySelectorAll('tr.detaljer')].forEach((r) => r.remove());
        [...tbody.querySelectorAll('tr.aaben')].forEach((r) => r.classList.remove('aaben'));
    }

    async function aabnHold(noegle, scroll) {
        const tbody = el.holdTabel.tBodies[0];
        const tr = [...tbody.querySelectorAll('tr.hold')].find((t) => t.dataset.noegle === noegle);
        if (!tr) return;
        lukAlle(tbody);
        tr.classList.add('aaben');

        const spillere = holdKort.get(noegle) || [];
        const chips = spillere.length
            ? spillere.map((s) => `<a class="hold-chip" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener"
                title="Åbn ${esc(s.navn)} på badmintonplayer.dk">${esc(s.navn)} <b>${s.kampe}</b><span class="ud" aria-hidden="true">↗</span></a>`).join('')
            : '<span class="ingen">Ingen holdsedler indtastet for dette hold.</span>';

        const rad = document.createElement('tr');
        rad.className = 'detaljer';
        rad.innerHTML = `<td colspan="6">
            <span class="detalje-hoved">${esc(noegle)} — ${spillere.length} spillere</span>
            <div class="chips">${chips}</div>
            <div class="kamp-blok" data-hold="${esc(noegle)}"><span class="ingen">Henter kampene …</span></div></td>`;
        tr.after(rad);
        if (scroll) tr.scrollIntoView({ behavior: 'smooth', block: 'center' });

        const kort = await sikrKampe();
        const blok = rad.querySelector('.kamp-blok');
        if (!blok || !document.body.contains(blok)) return;
        const kampe = kort.get(noegle) || [];
        blok.innerHTML = kampe.length
            ? `<span class="detalje-hoved">${kampe.length} kampe — klik for opstillingen</span>
               <table class="minitabel"><tbody>${kampe.map((k) => `<tr class="kamp" data-nr="${esc(k.nr)}">
                    <td class="dato">${esc(kortDato(k.tid))}</td>
                    <td class="modstander">${esc(k.hjemme)} <span class="mod">–</span> ${esc(k.ude)}</td>
                    <td class="tal res">${esc(k.resultat || '')}</td>
                    <td class="tal antal">${k.spillere.length} spillere</td></tr>`).join('')}</tbody></table>`
            : '<span class="ingen">Ingen kampe med holdseddel.</span>';
    }

    el.holdTabel.tBodies[0].addEventListener('click', (e) => {
        // Spillernavne er links til badmintonplayer — lad browseren om dem.
        if (e.target.closest('a')) return;

        // Klik på en kamp → vis opstillingen
        const kamp = e.target.closest('tr.kamp');
        if (kamp) { visOpstilling(kamp); return; }

        const tr = e.target.closest('tr.hold');
        if (!tr) return;
        if (tr.classList.contains('aaben')) { lukAlle(el.holdTabel.tBodies[0]); return; }
        aabnHold(tr.dataset.noegle, false);
    });

    function visOpstilling(tr) {
        const tbody = tr.parentElement;
        const naeste = tr.nextElementSibling;
        const aaben = naeste && naeste.classList.contains('opstilling');
        [...tbody.querySelectorAll('tr.opstilling')].forEach((r) => r.remove());
        [...tbody.querySelectorAll('tr.kamp')].forEach((r) => r.classList.remove('aaben'));
        if (aaben) return;

        const holdNoegle = tr.closest('.kamp-blok').dataset.hold;
        const kamp = (kampeKort.get(holdNoegle) || []).find((k) => k.nr === tr.dataset.nr);
        if (!kamp) return;

        const chips = kamp.spillere.length
            ? kamp.spillere.map(([id, disc, res]) => {
                const navn = navneKort.get(id) || id;
                const klasse = res === 1 ? ' chip--vundet' : (res === 0 ? ' chip--tabt' : '');
                const facit = res === 1 ? 'vundet' : (res === 0 ? 'tabt' : 'uden resultat');
                return `<a class="hold-chip hold-chip--lille${klasse}" href="${esc(profilUrl(id))}" target="_blank" rel="noopener"
                    title="${esc(navn)} — ${esc(disc)} ${facit}. Åbner profilen på badmintonplayer.dk">
                    <span class="disc">${esc(disc)}</span> ${esc(navn)}<span class="ud" aria-hidden="true">↗</span></a>`;
            }).join('')
            : '<span class="ingen">Ingen opstilling indtastet.</span>';

        const rad = document.createElement('tr');
        rad.className = 'opstilling';
        rad.innerHTML = `<td colspan="4">
            <span class="detalje-hoved">Kamp ${esc(kamp.nr)} · ${esc(kamp.hjemme)} – ${esc(kamp.ude)} ${esc(kamp.resultat || '')}</span>
            <div class="chips">${chips}</div></td>`;
        tr.classList.add('aaben');
        tr.after(rad);
    }

    // ── Spillertabellen ─────────────────────────────────────────────────────
    function tegnSpillere() {
        const filter = el.filter.value.trim().toLowerCase();
        let raekker = data.spillere.filter(spillerePassererFilter);
        if (filter) {
            raekker = raekker.filter((s) => s.navn.toLowerCase().includes(filter)
                || s.hold.some((h) => h.navn.toLowerCase().includes(filter)));
        }
        const f = sorter.felt, ned = sorter.ned;
        const afgjorte = (s) => s.vundet + s.tabt;
        raekker = [...raekker].sort((a, b) => {
            if (f === 'navn') return (ned ? -1 : 1) * a.navn.localeCompare(b.navn, 'da');
            const av = a[f] == null ? -1 : a[f];
            const bv = b[f] == null ? -1 : b[f];
            // Ved sejrsprocent er 100 % af to kampe mindre interessant end 90 % af
            // tredive — derfor afgøres lige procenter af hvem der har spillet mest.
            return (ned ? -1 : 1) * (av - bv)
                || (f === 'sejrspct' ? afgjorte(b) - afgjorte(a) : 0)
                || a.navn.localeCompare(b.navn, 'da');
        });

        el.spillerTabel.tBodies[0].innerHTML = raekker.map((s) => `<tr class="spiller" data-id="${esc(s.id)}">
            <td class="navn">${spillerLink(s.id, s.navn)}${s.kunFaelles ? ' <span class="maerke" title="Har kun spillet på et holdfællesskab — kan være fra en af de andre klubber">kun holdfællesskab</span>' : ''}</td>
            <td class="tal">${s.kampe}</td>
            <td class="tal">${s.antalHold}</td>
            <td class="tal">${s.single}</td>
            <td class="tal">${s.double}</td>
            <td class="tal">${s.mix}</td>
            <td class="tal vt"><b>${s.vundet}</b>–${s.tabt}</td>
            <td class="tal">${s.sejrspct == null ? '—' : s.sejrspct + '&nbsp;%'}</td></tr>`).join('');

        vis(el.tabelTom, raekker.length === 0);
        [...el.spillerTabel.tHead.rows[0].cells].forEach((th) => th.classList.toggle('aktiv', th.dataset.sort === f));
    }

    function aabnSpiller(id, scroll = true) {
        // Er spilleren filtreret væk, ryddes filteret så man ikke klikker i blinde.
        const s = data.spillere.find((x) => x.id === id);
        if (!s) return;
        if (!spillerePassererFilter(s) || el.filter.value.trim()) {
            el.filter.value = '';
            groft = null;
            opdaterFilterbjaelke();
            tegnHoldTabel();
            tegnSpillere();
        }
        const tbody = el.spillerTabel.tBodies[0];
        const tr = [...tbody.querySelectorAll('tr.spiller')].find((t) => t.dataset.id === id);
        if (!tr) return;
        lukAlle(tbody);
        tr.classList.add('aaben');

        const chips = s.hold.map((h) =>
            `<button type="button" class="hold-chip" data-hold="${esc(h.navn)}">${esc(h.navn)} <b>${h.kampe}</b></button>`).join('');

        const disc = [
            s.single ? `${s.single} single` : '',
            s.double ? `${s.double} double` : '',
            s.mix ? `${s.mix} mix` : ''
        ].filter(Boolean).join(', ');
        const facit = s.sejrspct == null
            ? 'ingen afgjorte discipliner'
            : `${s.vundet} vundet og ${s.tabt} tabt — ${s.sejrspct} %`
              + (s.uafgjort ? ` (${s.uafgjort} uden resultat)` : '');

        const makkere = s.makkere && s.makkere.length
            ? `<span class="detalje-hoved">Faste makkere</span><div class="chips">${
                s.makkere.map((m) => `<a class="hold-chip hold-chip--lille" href="${esc(profilUrl(m.id))}"
                    target="_blank" rel="noopener" title="${esc(m.navn)} — ${m.kampe} sammen, ${m.vundet} vundet">${esc(m.navn)}
                    <b>${m.kampe}</b><span class="ud" aria-hidden="true">↗</span></a>`).join('')}</div>`
            : '';

        const rad = document.createElement('tr');
        rad.className = 'detaljer';
        rad.innerHTML = `<td colspan="8">
            <span class="detalje-hoved">${spillerLink(s.id, s.navn, 'hoved-link')} — ${s.kampe} kampe${disc ? ': ' + esc(disc) : ''}</span>
            <p class="facit">${esc(facit)}</p>
            <div class="chips">${chips}</div>
            ${makkere}</td>`;
        tr.after(rad);
        if (scroll) tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    el.spillerTabel.tHead.addEventListener('click', (e) => {
        const th = e.target.closest('th[data-sort]');
        if (!th) return;
        const felt = th.dataset.sort;
        if (sorter.felt === felt) sorter.ned = !sorter.ned;
        else sorter = { felt, ned: felt !== 'navn' };
        tegnSpillere();
    });

    el.spillerTabel.tBodies[0].addEventListener('click', (e) => {
        // Spillernavnet er et link til badmintonplayer — lad browseren om det.
        if (e.target.closest('a')) return;

        // Klik på en holdchip → hop til holdet i holdtabellen
        const chip = e.target.closest('.hold-chip[data-hold]');
        if (chip) { aabnHold(chip.dataset.hold, true); return; }

        const tr = e.target.closest('tr.spiller');
        if (!tr) return;
        if (tr.classList.contains('aaben')) { lukAlle(el.spillerTabel.tBodies[0]); return; }
        aabnSpiller(tr.dataset.id, false);
    });

    let filterTimer = null;
    el.filter.addEventListener('input', () => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(tegnSpillere, 150);
    });

    init();
})();
