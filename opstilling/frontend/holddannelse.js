/**
 * Holddannelse: hvilke hold skal klubben danne i den nye sæson, og hvem skal på dem?
 *
 * Grundlag: Fælles reglement for ungdomsholdturneringen 2026/27 — § 8 (aldersgrupper),
 * § 9 (niveaupoint ved sæsonstart, skema 1 og 1A), § 10 stk. 3 (en spiller vælges kun
 * til ét hold ved holdtilmeldingen), § 11 (holdfællesskaber) og § 12 (flere hold i
 * samme aldersgruppe). Tallene i skemaerne står kun i opstilling-regler.js.
 *
 * Her tjekkes en TRUP, ikke en holdkamp: de bedste spillere tæller mod holdets loft,
 * og manglende spillere koster ingen strafpoint (§ 22 gælder først i holdkampen).
 *
 * Auto fylder holdene ét ad gangen i styrkeorden: førsteholdet bliver så stærkt, som
 * loftet tillader, derefter andetholdet af dem, der er tilbage — og så videre.
 *
 * "Sat sammen" (plan.sammen): en gruppe spillere, der skal på samme hold. Auto og
 * forslaget placerer gruppen samlet eller slet ikke — også når det koster styrke.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./opstilling-regler'));
    else root.Holddannelse = factory(root.OpstillingRegler);
})(typeof self !== 'undefined' ? self : this, function (R) {
    'use strict';

    const ALDRE = ['U9', 'U11', 'U13', 'U15', 'U17/U19'];
    const TYPE_ORDEN = ['4+3', '4+2', '2+2', '4spillere', '3spillere', '4piger'];   // § 12
    const BOGSTAV_ORDEN = ['M', 'A', 'B', 'C', 'C-D', 'D', 'Dx', ''];
    // Skema 1A: lofter, der kun gælder holdfællesskaber (§ 11)
    const FAELLES_LOFT = { 'U11|4+2': 8500, 'U13|4+3': 11500, 'U15|4+3': 14000, 'U17/U19|4+3': 16500 };
    const SPILLER_ALDRE = ['U9', 'U11', 'U13', 'U15', 'U17', 'U19'];
    const FORSLAG_TYPER = ['4+3', '4+2', '2+2', '4piger'];   // holdtyper, forslaget kan lave ud over 4 spillere
    const MAKS_HOLD = 40, MAKS_PAA_HOLD = 20, MAKS_GRUPPER = 40, MAKS_I_GRUPPE = 8;

    const pt = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const harTal = (v) => typeof v === 'number' && Number.isFinite(v);
    const fmt = (n) => String(Math.round(n));
    const alderRang = (a) => R.ALDER_RANG[a] || 0;
    const holdAlder = (alder) => (alder === 'U17/U19' ? { min: 5, max: 6 } : (alderRang(alder) ? { min: alderRang(alder), max: alderRang(alder) } : null));

    /** Spillerens plads i ALDRE (U17 og U19 deler hold) — -1 for ukendt og senior. */
    const baand = (alder) => { const r = alderRang(alder); return !r || r > 6 ? -1 : Math.min(r, 5) - 1; };
    const ogListe = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} og ${l[l.length - 1]}` : l.join(''));
    const medAlder = (l) => ogListe(l.map((s) => `${s.navn} (${s.alder})`));

    /** Gruppens bogstav: g1 → A, g2 → B … g27 → A2. */
    function gruppeNavn(id) {
        const n = Math.max(1, Number(String(id).slice(1)) || 1) - 1;
        return String.fromCharCode(65 + (n % 26)) + (n >= 26 ? Math.floor(n / 26) + 1 : '');
    }

    /**
     * Hvilken aldersgruppes hold skal gruppen på?
     * Er spillerne fra to aldersgrupper, rykkes de yngste op (§ 8 stk. 1) — eller, med
     * g.ned, står gruppen på de yngstes hold med den ældre som holdets ene (§ 8 stk. 2).
     * → { alder, op: [rykkes op], aeldre: [den ældre på et yngre hold], blandet, kanNed, fejl }
     */
    function gruppeMaal(g, spillere) {
        const sp = (g.spillere || []).map((id) => spillere[id]);
        if (sp.some((s) => !s)) return { fejl: 'en spiller i gruppen kendes ikke længere i bruttogruppen' };
        const b = sp.map((s) => baand(s.alder));
        if (b.some((x) => x < 0)) return { fejl: `aldersgruppen er ukendt for ${ogListe(sp.filter((s, i) => b[i] < 0).map((s) => s.navn))}` };
        const lo = Math.min(...b), hi = Math.max(...b);
        if (hi - lo > 1) return { fejl: 'der er mere end én aldersgruppe mellem spillerne (§ 8 stk. 1)' };
        if (hi === lo) return { alder: ALDRE[lo], op: [], aeldre: [], blandet: false, kanNed: false };
        const unge = sp.filter((s, i) => b[i] === lo), gamle = sp.filter((s, i) => b[i] === hi);
        const fakta = { blandet: true, kanNed: gamle.length === 1, ung: ALDRE[lo], gammel: ALDRE[hi] };
        if (g.ned) {
            if (gamle.length > 1) return { ...fakta, fejl: `gruppen kan ikke stå på et ${ALDRE[lo]}-hold: der må højst være 1 ældre spiller pr. hold (§ 8 stk. 2), og gruppen har ${gamle.length}` };
            return { ...fakta, alder: ALDRE[lo], op: [], aeldre: gamle };
        }
        return { ...fakta, alder: ALDRE[hi], op: unge, aeldre: [] };
    }

    /** Alle rækker, et hold kan tilmeldes i — til listen "Tilføj hold". */
    function raekker() {
        const ud = [];
        for (const r of R.SKEMA_1.concat(R.SKEMA_1A)) ud.push({ alder: r.alder, type: r.type, bogstav: r.bogstav });
        for (const k of Object.keys(FAELLES_LOFT)) { const [alder, type] = k.split('|'); ud.push({ alder, type, bogstav: '' }); }
        return ud.map((r) => ({ ...r, noegle: `${r.alder}|${r.type}|${r.bogstav}`, tekst: raekkeTekst(r) })).sort(holdOrden);
    }

    function raekkeTekst(h) {
        return [h.alder, h.bogstav, `(${R.TYPE_NAVN[h.type] === 'U9 3 spillere' ? '3 spillere' : R.TYPE_NAVN[h.type] || h.type})`].filter(Boolean).join(' ');
    }

    /** § 12: styrkeorden for klubbens hold i samme aldersgruppe. */
    function holdOrden(a, b) {
        return ALDRE.indexOf(a.alder) - ALDRE.indexOf(b.alder)
            || TYPE_ORDEN.indexOf(a.type) - TYPE_ORDEN.indexOf(b.type)
            || BOGSTAV_ORDEN.indexOf(a.bogstav || '') - BOGSTAV_ORDEN.indexOf(b.bogstav || '');
    }

    /** Holdene i den rækkefølge, de fyldes og nummereres i (stabil for ens rækker). */
    function sorter(hold) {
        return hold.map((h, i) => ({ h, i })).sort((x, y) => holdOrden(x.h, y.h) || x.i - y.i).map((x) => x.h);
    }

    /** Holdets nummer i aldersgruppen: 1 for det stærkeste. */
    function numre(hold) {
        const n = {}, ud = {};
        for (const h of sorter(hold)) { n[h.alder] = (n[h.alder] || 0) + 1; ud[h.id] = n[h.alder]; }
        return ud;
    }

    /**
     * Det, reglerne siger om holdets række.
     * → { format, koen: null | {M,K}, grund, holdMax, bedsteMax, drengMax, pigeMax, pigehold, ingenAeldre, kendt }
     *   koen er sat for 2+2, 4+2 og 4+3: så mange drenge og piger tæller/skal bruges.
     */
    function info(h) {
        const format = R.formatFor(h.type, undefined, h.alder);
        const rk = R.SKEMA_1.concat(R.SKEMA_1A).find((r) => r.alder === h.alder && r.type === h.type && r.bogstav === (h.bogstav || r.bogstav)) || null;
        const B = R.BLANDET[format] || null;
        const faellesLoft = FAELLES_LOFT[`${h.alder}|${h.type}`] || null;
        const udenLoft = !!faellesLoft;
        const koen = B ? { ...R.GRUND_KOEN[format] } : null;
        return {
            format, koen,
            grund: koen ? koen.M + koen.K : (R.GRUNDTAL[format] || 4),
            holdMax: udenLoft ? (h.faelles ? faellesLoft : null) : (rk ? rk.holdMax : null),
            bedsteMax: rk && rk.bedsteMax != null ? rk.bedsteMax : null,
            drengMax: rk && rk.drengMax != null ? rk.drengMax : null,
            pigeMax: rk && rk.pigeMax != null ? rk.pigeMax : null,
            pigehold: h.type === '4piger',
            ingenAeldre: (B && B.ingenAeldre) || (format === 'u9_3spillere' ? '§ 8 stk. 3 c' : null),
            udenLoft: udenLoft && !h.faelles,
            kendt: !!format && (!!rk || !!faellesLoft)
        };
    }

    /** Antal pladser på holdet, som klubben selv skal fylde. → { M, K } eller { alle }. */
    function pladser(h) {
        const i = info(h);
        const tal = (v, std) => (Number.isInteger(v) && v >= 0 && v <= MAKS_PAA_HOLD ? v : std);
        if (i.koen) return { M: tal(h.pladserM, i.koen.M), K: tal(h.pladserK, i.koen.K) };
        return { alle: tal(h.pladser, i.grund) };
    }
    const pladserIAlt = (h) => { const p = pladser(h); return p.alle != null ? p.alle : p.M + p.K; };

    /**
     * Må spilleren stå på holdet? Kun det, der gælder spilleren alene (alder, køn, bedste-loft).
     * → { ok, aeldre, grund }  — aeldre: spilleren er fra aldersgruppen over (højst 1 pr. holdkamp).
     */
    function kanMed(s, h) {
        const i = info(h), ha = holdAlder(h.alder), r = alderRang(s.alder);
        if (!ha || !r) return { ok: false, grund: 'Spillerens aldersgruppe er ukendt' };
        let aeldre = false;
        if (r > ha.max) {
            if (i.ingenAeldre) return { ok: false, grund: `På dette hold kan der ikke deltage ældre spillere (${i.ingenAeldre})` };
            if (r !== ha.max + 1 || r > 6) return { ok: false, grund: `${s.alder === 'SEN' ? 'Seniorspiller' : s.alder + '-spiller'} — for gammel til et ${h.alder}-hold (§ 8)` };
            aeldre = true;
        } else if (r < ha.min - 1) {
            return { ok: false, grund: `${s.alder}-spiller — man kan kun spille i egen aldersgruppe og aldersgruppen over (§ 8 stk. 1)` };
        }
        if (i.pigehold && s.koen !== 'K') return { ok: false, grund: s.koen === 'M' ? 'Holdet er et pigehold' : 'Køn mangler — holdet er et pigehold' };
        if (i.koen && s.koen !== 'M' && s.koen !== 'K') return { ok: false, grund: 'Køn mangler — holdet har drenge- og pigepladser' };
        if (!harTal(s.niveau)) return { ok: true, aeldre, udenPoint: true };
        const max = i.koen ? (s.koen === 'K' ? i.pigeMax : i.drengMax) : i.bedsteMax;
        if (max != null && s.niveau > max) {
            return { ok: false, aeldre, grund: `${fmt(s.niveau)} niveaupoint — bedste ${i.koen ? (s.koen === 'K' ? 'pige' : 'dreng') : 'spiller'} må højst have ${max} (§ 9)` };
        }
        return { ok: true, aeldre };
    }

    /** De spillere, der tæller mod holdets loft: de bedste (§ 9) — pr. køn i 2+2, 4+2 og 4+3. */
    function taellende(sp, i) {
        const bedst = (liste, n) => liste.slice().sort((a, b) => pt(b.niveau) - pt(a.niveau)).slice(0, n);
        if (i.koen) return bedst(sp.filter((s) => s.koen === 'M'), i.koen.M).concat(bedst(sp.filter((s) => s.koen === 'K'), i.koen.K));
        return bedst(sp, i.grund);
    }

    /**
     * Tjek en trup.
     *   h         { alder, type, bogstav, faelles, pladser | pladserM/pladserK, andre, spillere: [id] }
     *   spillere  { id: { id, navn, alder, koen, niveau, bogstav } }
     * → { fund: [{niveau: 'fejl'|'advarsel'|'info', tekst}], sum, loft, taeller: [id], antal, mangler, faerdig }
     */
    function tjek(h, spillere, sammen) {
        const i = info(h), fund = [];
        const sp = (h.spillere || []).map((id) => spillere[id]).filter(Boolean);
        const ukendte = (h.spillere || []).filter((id) => !spillere[id]);
        if (ukendte.length) fund.push({ niveau: 'advarsel', tekst: `${ukendte.length} ${ukendte.length === 1 ? 'spiller' : 'spillere'} på holdet kendes ikke længere i klubbens bruttogruppe.` });

        const aeldre = [];
        for (const s of sp) {
            const k = kanMed(s, h);
            if (!k.ok) fund.push({ niveau: 'fejl', tekst: `${s.navn}: ${k.grund}.`, spiller: s.id });
            else if (k.aeldre) aeldre.push(s);
        }
        if (aeldre.length > 1) fund.push({ niveau: 'advarsel', tekst: `${aeldre.map((s) => s.navn).join(' og ')} er fra aldersgruppen over — der må højst deltage 1 pr. holdkamp (§ 8 stk. 2).` });
        else if (aeldre.length === 1) fund.push({ niveau: 'info', tekst: `${aeldre[0].navn} (${aeldre[0].alder}) er fra aldersgruppen over — holdets ene (§ 8 stk. 2).` });

        const ha0 = holdAlder(h.alder);
        for (const g of sammen || []) {
            if (!ha0 || !g.spillere.every((id) => (h.spillere || []).includes(id))) continue;
            const unge = g.spillere.map((id) => spillere[id]).filter((s) => s && alderRang(s.alder) && alderRang(s.alder) < ha0.min);
            if (unge.length) fund.push({ niveau: 'info', tekst: `Gruppe ${gruppeNavn(g.id)}: ${medAlder(unge)} er rykket op på et ${h.alder}-hold for at holde gruppen samlet.` });
        }

        const udenNiveau = sp.filter((s) => !harTal(s.niveau));
        if (udenNiveau.length) fund.push({ niveau: 'advarsel', tekst: `Niveaupoint mangler for ${udenNiveau.map((s) => s.navn).join(', ')} — holdets point kan ikke tjekkes helt.` });

        const t = taellende(sp, i);
        const andre = h.faelles ? pt(h.andre) : 0;
        const sum = t.reduce((a, s) => a + pt(s.niveau), 0) + andre;
        if (i.holdMax != null && sum > i.holdMax) {
            const efterBogstav = !i.koen && !h.faelles && R.lovligEfterBogstav && R.lovligEfterBogstav(sp, { alder: h.alder, bogstav: h.bogstav });
            const hvem = i.koen ? `De ${i.koen.M} bedste drenge og ${i.koen.K} bedste piger` : `De ${i.grund} bedste`;
            fund.push({
                niveau: efterBogstav ? 'info' : 'advarsel',
                tekst: `${hvem} har ${fmt(sum)} niveaupoint${andre ? ` (inkl. ${fmt(andre)} fra de andre klubber)` : ''} — loftet er ${i.holdMax} (§ 9). ${efterBogstav
                    ? 'Holdet kan i stedet stilles efter spillernes bogstav (§ 9 stk. 1 a).'
                    : 'De kan ikke alle spille i samme holdkamp.'}`
            });
        }
        if (i.udenLoft) fund.push({ niveau: 'info', tekst: 'Rene klubhold i denne række har intet pointloft.' });
        if (h.faelles && i.holdMax != null && !andre) fund.push({ niveau: 'info', tekst: 'Holdfællesskab: de andre klubbers spillere tæller også mod loftet. Skriv deres niveaupoint ved holdet, så regnes de med.' });

        const p = pladser(h);
        let mangler, forMange;
        if (p.alle != null) { mangler = Math.max(0, p.alle - sp.length); forMange = Math.max(0, sp.length - p.alle); }
        else {
            const m = sp.filter((s) => s.koen === 'M').length, k = sp.filter((s) => s.koen === 'K').length;
            mangler = Math.max(0, p.M - m) + Math.max(0, p.K - k);
            forMange = Math.max(0, m - p.M) + Math.max(0, k - p.K);
        }
        const harFejl = fund.some((f) => f.niveau === 'fejl');
        return {
            fund, sum, loft: i.holdMax, taeller: t.map((s) => s.id), antal: sp.length, mangler, forMange,
            // Et holdfællesskab er aldrig "færdigt" hos os — resten kommer fra de andre klubber
            status: harFejl ? 'fejl' : (mangler ? 'mangler' : (h.faelles ? 'faelles' : 'ok'))
        };
    }

    // ── Auto ────────────────────────────────────────────────────────────────

    /**
     * Hvilke summer kan nås med j af spillerne fra nr. i og frem? (0/1-rygsæk med antal.)
     * Spillerne er sorteret stærkest først. → { kan(i, j, s) }
     */
    function summer(liste, k, loft) {
        const n = liste.length, B = loft + 1, K = k + 1;
        const t = new Uint8Array((n + 1) * K * B);
        t[n * K * B] = 1;
        for (let i = n - 1; i >= 0; i--) {
            const p = liste[i].point, her = i * K * B, naeste = (i + 1) * K * B;
            for (let j = 0; j <= k; j++) {
                for (let x = 0; x <= loft; x++) {
                    t[her + j * B + x] = t[naeste + j * B + x] || (j > 0 && x >= p && t[naeste + (j - 1) * B + x - p]) ? 1 : 0;
                }
            }
        }
        return { kan: (i, j, x) => x >= 0 && t[i * K * B + j * B + x] === 1 };
    }

    /** Den gruppe på k med præcis summen — med de stærkeste spillere, når flere grupper giver det samme. */
    function findGruppe(liste, k, sum, S) {
        const valgt = [];
        let j = k, x = sum;
        for (let i = 0; i < liste.length && j > 0; i++) {
            if (S.kan(i + 1, j - 1, x - liste[i].point)) { valgt.push(liste[i].s); j--; x -= liste[i].point; }
        }
        return valgt;
    }

    const medPoint = (liste) => liste.map((s) => ({ s, point: Math.max(0, Math.round(s.niveau)) }));

    /**
     * Den stærkeste gruppe på (op til) k af kandidaterne med sum ≤ loft. Er der ikke k, der
     * kan være under loftet sammen, prøves med færre. Kandidaterne er sorteret stærkest først.
     */
    function staerkeste(kandidater, k, loft) {
        k = Math.min(k, kandidater.length);
        if (k <= 0 || (loft != null && loft < 0)) return [];
        if (loft == null) return kandidater.slice(0, k);
        const liste = medPoint(kandidater), L = Math.floor(loft);
        const S = summer(liste, k, L);
        for (let j = k; j > 0; j--) {
            for (let x = L; x >= 0; x--) if (S.kan(0, j, x)) return findGruppe(liste, j, x, S);
        }
        return [];
    }

    /** Som staerkeste(), men for drenge og piger under ét fælles loft. → { m, k } */
    function staerkestePar(drenge, kM, piger, kK, loft) {
        kM = Math.min(kM, drenge.length); kK = Math.min(kK, piger.length);
        if (loft == null) return { m: drenge.slice(0, kM), k: piger.slice(0, kK) };
        if (loft < 0) return { m: [], k: [] };
        const L = Math.floor(loft), lm = medPoint(drenge), lk = medPoint(piger);
        const SM = summer(lm, kM, L), SK = summer(lk, kK, L);
        // Fuldt hold, hvis det kan lade sig gøre — ellers så mange spillere som muligt
        for (let antal = kM + kK; antal > 0; antal--) {
            let bedst = null;
            for (let jm = Math.min(kM, antal); jm >= 0; jm--) {
                const jk = antal - jm;
                if (jk > kK) break;
                // Største pigesum ≤ y, for alle y
                const op = new Int32Array(L + 1);
                let sidst = -1;
                for (let y = 0; y <= L; y++) { if (SK.kan(0, jk, y)) sidst = y; op[y] = sidst; }
                for (let x = L; x >= 0; x--) {
                    if (!SM.kan(0, jm, x) || op[L - x] < 0) continue;
                    const sum = x + op[L - x];
                    if (!bedst || sum > bedst.sum) bedst = { sum, jm, jk, x, y: op[L - x] };
                }
            }
            if (bedst) return { m: findGruppe(lm, bedst.jm, bedst.x, SM), k: findGruppe(lk, bedst.jk, bedst.y, SK) };
        }
        return { m: [], k: [] };
    }

    /**
     * Kan gruppen stå på holdet sammen med dem, der allerede ligger fast der?
     * → '' eller grunden til, at det ikke går.
     */
    function samletFejl(h, andre, gruppe) {
        const i = info(h), p = pladser(h), alle = andre.concat(gruppe);
        for (const s of gruppe) { const k = kanMed(s, h); if (!k.ok) return `${s.navn}: ${k.grund}`; }
        if (alle.filter((s) => kanMed(s, h).aeldre).length > 1) return 'der må højst være 1 spiller fra aldersgruppen over på holdet (§ 8 stk. 2)';
        const antal = (koen) => alle.filter((s) => s.koen === koen).length;
        if (p.alle != null ? alle.length > p.alle : (antal('M') > p.M || antal('K') > p.K)) return 'der er ikke plads til hele gruppen — tag en spiller af, eller giv holdet flere pladser';
        const sum = taellende(alle, i).reduce((a, s) => a + pt(s.niveau), 0) + (h.faelles ? pt(h.andre) : 0);
        if (i.holdMax != null && sum > i.holdMax) return `de bedste på holdet får ${fmt(sum)} niveaupoint med gruppen — loftet er ${i.holdMax} (§ 9)`;
        return '';
    }

    /** Kan gruppen flyttes samlet til holdet? Til siden, når en holdleder flytter med hånden. */
    function kanSammen(h, plan, spillere, g) {
        const m = gruppeMaal(g, spillere);
        if (m.fejl && !m.blandet) return m.fejl;
        const gruppe = g.spillere.map((id) => spillere[id]).filter(Boolean);
        const andre = (h.spillere || []).filter((id) => !g.spillere.includes(id)).map((id) => spillere[id]).filter(Boolean);
        return samletFejl(h, andre, gruppe);
    }

    /**
     * Fyld holdene i styrkeorden.
     *   plan      { hold: [...], laas: [id], ude: [id] }
     *   spillere  { id: { id, navn, alder, koen, niveau } }
     * Låste spillere bliver på deres hold. Alle andre tages af holdene og fordeles forfra.
     * Auto bruger kun holdets egen aldersgruppe — oprykninger laves ved at låse spilleren.
     *
     * Grupper (plan.sammen) placeres samlet: på det hold, gruppens bedst placerede spiller
     * ville være havnet på uden gruppen — eller det første hold derefter, hvor hele gruppen
     * er lovlig. Kan gruppen ikke stå samlet noget sted, bliver alle dens spillere tilovers.
     * → { hold: { id: [spiller-id] }, tilovers: [{ id, grund }], noter: [tekst] }
     */
    function auto(plan, spillere, udenGrupper) {
        const laast = new Set(plan.laas || []), ude = new Set(plan.ude || []);
        const paa = {}, brugt = new Set(), noter = [];
        for (const h of plan.hold) {
            paa[h.id] = (h.spillere || []).filter((id) => laast.has(id) && spillere[id] && !ude.has(id) && !brugt.has(id));
            paa[h.id].forEach((id) => brugt.add(id));
        }
        const nr = numre(plan.hold);
        const navn = (h) => `${raekkeTekst(h)} — hold ${nr[h.id]}`;
        const orden = sorter(plan.hold);
        const grupper = udenGrupper ? [] : (plan.sammen || []).map((g) => ({
            g, navn: gruppeNavn(g.id), sp: g.spillere.map((id) => spillere[id]).filter(Boolean), maal: gruppeMaal(g, spillere), sat: false, grund: '', fra: Infinity
        }));
        const iGruppe = new Map();
        for (const gr of grupper) for (const id of gr.g.spillere) iGruppe.set(id, gr);
        // Er én fra gruppen låst til et hold, følger resten med
        for (const gr of grupper) {
            const h = orden.find((x) => paa[x.id].some((id) => iGruppe.get(id) === gr));
            if (!h) continue;
            for (const s of gr.sp) {
                if (ude.has(s.id)) continue;
                for (const x of orden) if (x !== h) paa[x.id] = paa[x.id].filter((id) => id !== s.id);
                if (!paa[h.id].includes(s.id)) paa[h.id].push(s.id);
                brugt.add(s.id);
            }
            gr.sat = true; gr.laast = true; gr.hold = h;
        }
        for (const gr of grupper) {
            if (gr.sat) continue;
            const uden = gr.sp.filter((s) => !harTal(s.niveau)), fra = gr.sp.filter((s) => ude.has(s.id));
            if (gr.maal.fejl) gr.grund = gr.maal.fejl;
            else if (fra.length) gr.grund = `${ogListe(fra.map((s) => s.navn))} er sat til "ikke med i år"`;
            else if (uden.length) gr.grund = `niveaupoint mangler for ${ogListe(uden.map((s) => s.navn))}`;
            else if (!orden.some((h) => h.alder === gr.maal.alder && info(h).kendt)) gr.grund = `ingen ønskede hold i ${gr.maal.alder}`;
            gr.klar = !gr.grund;
        }
        // Hvor ville spillerne være havnet uden grupperne? Dér hører gruppen til.
        let fri = null;
        if (grupper.some((gr) => gr.klar)) {
            fri = auto(plan, spillere, true);
            const plads = new Map();
            orden.forEach((h, t) => (fri.hold[h.id] || []).forEach((id) => plads.set(id, t)));
            // Kun hold i gruppens egen aldersgruppe tæller: en oprykket spillers gamle hold siger intet
            const egen = (gr, s) => plads.has(s.id) && orden[plads.get(s.id)].alder === gr.maal.alder;
            for (const gr of grupper) if (gr.klar) gr.fra = Math.min(...gr.sp.map((s) => (egen(gr, s) ? plads.get(s.id) : Infinity)));
        }
        const bedst = (gr) => Math.max(...gr.sp.map((s) => pt(s.niveau)));
        const ledige = () => Object.values(spillere).filter((s) => !brugt.has(s.id) && !ude.has(s.id) && harTal(s.niveau) && !iGruppe.has(s.id))
            .sort((a, b) => b.niveau - a.niveau || String(a.navn).localeCompare(String(b.navn), 'da'));
        
        for (let t = 0; t < orden.length; t++) {
            const h = orden[t], i = info(h), ha = holdAlder(h.alder);
            if (!i.kendt || !ha) continue;
            const egne = (s) => { const r = alderRang(s.alder); return r >= ha.min && r <= ha.max; };
            const kand = ledige().filter((s) => egne(s) && kanMed(s, h).ok);
            let fast = paa[h.id].map((id) => spillere[id]);
            const nyeGrupper = [];
            for (const gr of grupper.filter((x) => x.klar && !x.sat && x.maal.alder === h.alder).sort((a, b) => bedst(b) - bedst(a))) {
                const fejl = samletFejl(h, fast, gr.sp);
                if (fejl) {
                    if (!gr.fastGrund) { gr.grund = `kan ikke stå samlet på ${navn(h)} — ${fejl}`; gr.fastGrund = t >= gr.fra; }
                    continue;
                }
                const senere = orden.slice(t + 1).some((x) => x.alder === h.alder && info(x).kendt && !samletFejl(x, paa[x.id].map((id) => spillere[id]), gr.sp));
                if (gr.fra > t && senere) continue;
                fast = fast.concat(gr.sp);
                gr.sp.forEach((s) => brugt.add(s.id));
                gr.sat = true; gr.hold = h;
                nyeGrupper.push(gr);
            }
            const loft = i.holdMax == null ? null : i.holdMax - (h.faelles ? pt(h.andre) : 0);
            const p = pladser(h);
            let valgt = null;

            const sum = (liste) => liste.reduce((x, s) => x + pt(s.niveau), 0);
            const rest = (l, liste) => (l == null ? null : l - sum(liste));
            // Fyld op til n med de stærkeste, der ikke ændrer på, hvem der tæller
            const fyld = (har, taellere, pulje, n) => {
                const bund = taellere.length ? Math.min(...taellere.map((s) => pt(s.niveau))) : Infinity;
                for (const s of pulje) {
                    if (har.length >= n) break;
                    if (!har.includes(s) && s.niveau <= bund) har.push(s);
                }
                return har;
            };
            // De tællende blandt de låste: holdets bedste. Låste uden point fylder bare en plads.
            const top = (liste, n) => liste.filter((s) => harTal(s.niveau)).sort((a, b) => b.niveau - a.niveau).slice(0, n);

            if (!i.koen) {
                const n = Math.max(fast.length, p.alle), taeller = Math.min(i.grund, n);
                const fastTop = top(fast, taeller);
                const nye = staerkeste(kand, taeller - fastTop.length, rest(loft, fastTop));
                valgt = fyld(fast.concat(nye), fastTop.concat(nye), kand, n);
            } else {
                const del = (koen, antal, grund) => {
                    const f = fast.filter((s) => s.koen === koen);
                    const n = Math.max(f.length, antal), taeller = Math.min(grund, n);
                    return { f, n, taeller, fTop: top(f, taeller), k: kand.filter((s) => s.koen === koen) };
                };
                const M = del('M', p.M, i.koen.M), K = del('K', p.K, i.koen.K);
                const par = staerkestePar(M.k, M.taeller - M.fTop.length, K.k, K.taeller - K.fTop.length, rest(loft, M.fTop.concat(K.fTop)));
                valgt = fyld(M.f.concat(par.m), M.fTop.concat(par.m), M.k, M.n)
                    .concat(fyld(K.f.concat(par.k), K.fTop.concat(par.k), K.k, K.n))
                    .concat(fast.filter((s) => s.koen !== 'M' && s.koen !== 'K'));
            }
            if (!valgt.length) valgt = null;

            if (!valgt) {
                if (pladserIAlt(h) > 0) noter.push(`${navn(h)}: ingen ledige spillere passer til holdet.`);
                continue;
            }
            paa[h.id] = valgt.map((s) => s.id);
            valgt.forEach((s) => brugt.add(s.id));
            const r = tjek({ ...h, spillere: paa[h.id] }, spillere);
            if (r.mangler) noter.push(`${navn(h)}: mangler ${r.mangler} ${r.mangler === 1 ? 'spiller' : 'spillere'}${h.faelles ? ' (holdfællesskab — resten kommer fra de andre klubber)' : ''}.`);
            if (r.fund.some((f) => f.niveau === 'advarsel' && /loftet/.test(f.tekst))) noter.push(`${navn(h)}: de låste spillere har for mange point til holdets loft.`);
            if (nyeGrupper.length && fri) {
                const uden = tjek({ ...h, spillere: fri.hold[h.id] || [] }, spillere).sum;
                if (r.sum < uden) noter.push(`${navn(h)} er ${fmt(uden - r.sum)} niveaupoint svagere, fordi gruppe ${ogListe(nyeGrupper.map((x) => x.navn))} holdes samlet.`);
            }
        }
        for (const gr of grupper) {
            if (!gr.sat) { noter.push(`Gruppe ${gr.navn} er ikke placeret: ${gr.grund || 'der er ikke plads til hele gruppen på aldersgruppens hold'}.`); continue; }
            if (gr.maal.fejl || gr.hold.alder !== gr.maal.alder) continue;
            if (gr.maal.op.length) noter.push(`Gruppe ${gr.navn}: ${medAlder(gr.maal.op)} er rykket op på ${navn(gr.hold)} for at holde gruppen samlet.`);
            if (gr.maal.aeldre.length) noter.push(`Gruppe ${gr.navn} står på ${navn(gr.hold)} med ${medAlder(gr.maal.aeldre)} som holdets ene ældre spiller (§ 8 stk. 2).`);
        }

        // Hvorfor blev resten ikke placeret?
        const tilovers = [];
        for (const s of Object.values(spillere)) {
            if (brugt.has(s.id) || ude.has(s.id)) continue;
            let grund = '';
            const gr = iGruppe.get(s.id);
            if (gr) grund = `Gruppe ${gr.navn}: ${gr.grund || 'der er ikke plads til hele gruppen på aldersgruppens hold'}`;
            else if (!harTal(s.niveau)) grund = 'Niveaupoint mangler';
            else if (!alderRang(s.alder)) grund = 'Aldersgruppen er ukendt';
            else {
                const egne = plan.hold.filter((h) => { const ha = holdAlder(h.alder), r = alderRang(s.alder); return ha && r >= ha.min && r <= ha.max; });
                if (!egne.length) grund = `Ingen ønskede hold i ${s.alder}`;
                else {
                    const afvist = egne.map((h) => kanMed(s, h)).filter((k) => !k.ok);
                    grund = afvist.length === egne.length ? afvist[0].grund : 'Ingen ledig plads på aldersgruppens hold';
                }
            }
            tilovers.push({ id: s.id, grund });
        }
        return { hold: paa, tilovers, noter };
    }

    /**
     * Foreslå hold ud fra truppen: hvilke hold giver det mening at tilmelde?
     * Bruger kun de spillere, der ikke allerede står på et hold. Uden videre laves kun hold
     * med 4 spillere (U9: 3 spillere). Med typer (FORSLAG_TYPER) laves først — i § 12's orden
     * og kun som fulde hold — ét 4+3 og ét 4+2 pr. aldersgruppe med de stærkeste, derefter
     * 2+2-hold, så længe der er drenge og piger nok, og pigehold af de piger, der er tilbage.
     *
     * Pr. aldersgruppe, stærkeste spiller først: holdet lægges i den laveste række, hvor
     * spilleren må være med (bedste-loftet), og fyldes med de stærkeste, der holder rækkens
     * loft. Kan rækken ikke give et fuldt hold, prøves rækken over.
     * → { hold: [nye hold med spillere], tilovers: [{ id, grund }] }
     */
    function foreslaa(plan, spillere, typer) {
        const ekstra = new Set((typer || []).filter((t) => FORSLAG_TYPER.includes(t)));
        const ude = new Set(plan.ude || []), paa = new Set();
        for (const h of plan.hold) for (const id of h.spillere || []) paa.add(id);
        let naeste = plan.hold.reduce((m, h) => Math.max(m, Number(String(h.id).slice(1)) || 0), 0);
        const nye = [], tilovers = [];
        // Grupper: spillerne hører til gruppens aldersgruppe og bruges kun samlet
        const iGruppe = new Map(), droppet = new Set();
        const drop = (gr, grund) => { for (const s of gr.sp) { if (!droppet.has(s.id)) { droppet.add(s.id); tilovers.push({ id: s.id, grund: `Gruppe ${gr.navn}: ${grund}` }); } } };
        for (const g of plan.sammen || []) {
            if (g.spillere.some((id) => paa.has(id))) continue;
            const gr = { g, navn: gruppeNavn(g.id), sp: g.spillere.map((id) => spillere[id]).filter(Boolean), maal: gruppeMaal(g, spillere) };
            for (const s of gr.sp) iGruppe.set(s.id, gr);
            const uden = gr.sp.filter((s) => !harTal(s.niveau)), fra = gr.sp.filter((s) => ude.has(s.id));
            if (gr.maal.fejl) drop(gr, gr.maal.fejl);
            else if (fra.length) drop(gr, `${ogListe(fra.map((s) => s.navn))} er sat til "ikke med i år"`);
            else if (uden.length) drop(gr, `niveaupoint mangler for ${ogListe(uden.map((s) => s.navn))}`);
        }
        const hoerTil = (s, ha) => {
            const gr = iGruppe.get(s.id);
            if (gr) return !droppet.has(s.id) && holdAlder(gr.maal.alder).min === ha.min;
            return alderRang(s.alder) >= ha.min && alderRang(s.alder) <= ha.max;
        };
        for (const alder of ALDRE) {
            const ha = holdAlder(alder), type = alder === 'U9' ? '3spillere' : '4spillere';
            const rk = R.SKEMA_1.filter((r) => r.alder === alder && r.type === type).sort((a, b) => a.bedsteMax - b.bedsteMax);
            const grund = type === '3spillere' ? 3 : 4;
            let rest = Object.values(spillere).filter((s) => !paa.has(s.id) && !ude.has(s.id) && harTal(s.niveau) && hoerTil(s, ha))
                .sort((a, b) => b.niveau - a.niveau || String(a.navn).localeCompare(String(b.navn), 'da'));
            // Blandede hold og pigehold først — kun fulde hold, i den laveste række spillerne må stå i
            const byg = (t, raekker, top) => {
                const gr = iGruppe.get(top.id), faste = gr ? gr.sp : [top];
                const frie = rest.filter((s) => !iGruppe.has(s.id) && !faste.includes(s));
                const sum = faste.reduce((a, s) => a + s.niveau, 0), antal = (l, koen) => l.filter((s) => s.koen === koen);
                for (const r of raekker) {
                    const h = { alder, type: t, bogstav: r.bogstav, faelles: false }, i = info(h);
                    const tjekket = faste.map((s) => kanMed(s, h));
                    if (tjekket.some((k) => !k.ok) || tjekket.filter((k) => k.aeldre).length > 1) continue;
                    const loft = i.holdMax == null ? null : i.holdMax - sum;
                    if (loft != null && loft < 0) continue;
                    const kan = frie.filter((s) => kanMed(s, h).ok);
                    let valgt;
                    if (i.koen) {
                        const mM = i.koen.M - antal(faste, 'M').length, mK = i.koen.K - antal(faste, 'K').length;
                        if (mM < 0 || mK < 0 || antal(kan, 'M').length < mM || antal(kan, 'K').length < mK) continue;
                        const par = staerkestePar(antal(kan, 'M'), mM, antal(kan, 'K'), mK, loft);
                        valgt = faste.concat(par.m, par.k);
                    } else {
                        if (faste.length > i.grund || kan.length < i.grund - faste.length) continue;
                        valgt = faste.concat(staerkeste(kan, i.grund - faste.length, loft));
                    }
                    if (valgt.length === i.grund) return { h, valgt };
                }
                return null;
            };
            for (const t of FORSLAG_TYPER) {
                if (!ekstra.has(t)) continue;
                const raekker = FAELLES_LOFT[`${alder}|${t}`] ? [{ bogstav: '' }]
                    : R.SKEMA_1.concat(R.SKEMA_1A).filter((r) => r.alder === alder && r.type === t).sort((a, b) => a.holdMax - b.holdMax);
                if (!raekker.length) continue;
                for (let n = 0; n < rest.length && plan.hold.length + nye.length < MAKS_HOLD;) {
                    const fundet = byg(t, raekker, rest[n]);
                    if (!fundet) { n++; continue; }
                    nye.push({ id: `h${++naeste}`, ...fundet.h, spillere: fundet.valgt.map((s) => s.id) });
                    rest = rest.filter((s) => !fundet.valgt.includes(s));
                    if (t === '4+3' || t === '4+2') break;      // ét pr. aldersgruppe pr. forslag
                    n = 0;
                }
            }
            while (rest.length) {
                const top = rest[0], gr = iGruppe.get(top.id);
                const makkere = gr ? gr.sp.filter((s) => s !== top) : [];
                const makkerSum = makkere.reduce((a, s) => a + s.niveau, 0);
                const frie = rest.filter((s) => !iGruppe.has(s.id) && s !== top);
                if (gr) {
                    // Hele gruppen skal kunne stå på holdet (alder, plads) — ellers er alle tilovers
                    const proeve = { alder, type, bogstav: rk.length ? rk[0].bogstav : '' };
                    const afvist = gr.sp.map((s) => ({ s, k: kanMed({ ...s, niveau: 0 }, proeve) })).find((x) => !x.k.ok);
                    const fejl = afvist ? `${afvist.s.navn}: ${afvist.k.grund}` : (gr.sp.length > grund ? `gruppen er større end et hold med ${grund} spillere` : '');
                    if (fejl) { drop(gr, fejl); rest = rest.filter((s) => !gr.sp.includes(s)); continue; }
                }
                const mulige = rk.filter((r) => r.bedsteMax >= top.niveau);
                let bedst = null;
                for (const r of mulige) {
                    if (r.holdMax - top.niveau - makkerSum < 0) continue;
                    const med = makkere.concat(staerkeste(frie.filter((s) => s.niveau <= r.bedsteMax), grund - 1 - makkere.length, r.holdMax - top.niveau - makkerSum));
                    if (!bedst || med.length > bedst.med.length) bedst = { r, med };
                    if (med.length === grund - 1) break;
                }
                if (gr && (!bedst || bedst.med.length < grund - 2 || plan.hold.length + nye.length >= MAKS_HOLD)) {
                    drop(gr, !mulige.length ? `for mange niveaupoint til ${alder}-rækkerne med ${grund} spillere`
                        : (!bedst ? 'gruppen har for mange niveaupoint til rækkernes loft' : 'for få spillere til endnu et hold'));
                    rest = rest.filter((s) => !gr.sp.includes(s));
                    continue;
                }
                // Et hold oprettes, når der højst mangler én spiller
                if (!bedst || bedst.med.length < grund - 2 || plan.hold.length + nye.length >= MAKS_HOLD) {
                    tilovers.push({
                        id: top.id,
                        grund: !mulige.length ? `For mange niveaupoint til ${alder}-rækkerne med ${grund} spillere — overvej et andet hold eller aldersgruppen over`
                            : (!bedst || bedst.med.length < grund - 2 ? 'For få spillere til endnu et hold — sæt spilleren på som reserve' : `Der kan højst være ${MAKS_HOLD} hold i planen`)
                    });
                    rest = rest.slice(1);
                    continue;
                }
                const valgt = [top].concat(bedst.med);
                nye.push({ id: `h${++naeste}`, alder, type, bogstav: bedst.r.bogstav, faelles: false, spillere: valgt.map((s) => s.id) });
                rest = rest.filter((s) => !valgt.includes(s));
            }
        }
        return { hold: nye, tilovers };
    }

    return { ALDRE, SPILLER_ALDRE, FORSLAG_TYPER, MAKS_HOLD, MAKS_PAA_HOLD, MAKS_GRUPPER, MAKS_I_GRUPPE, FAELLES_LOFT, gruppeNavn, gruppeMaal, kanSammen, raekker, raekkeTekst, sorter, numre, info, pladser, pladserIAlt, kanMed, tjek, auto, foreslaa };
});
