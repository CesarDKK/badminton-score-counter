/**
 * Regler og auto-forslag til holdopstilling (opstilling.badmintonapp.dk).
 *
 * Grundlag: Fælles reglement for ungdomsholdturneringen 2026/27 — § 7 (holdtyper),
 * § 8 (aldersgrupper), § 9 (pointlofter, skema 1), § 15 (styrkeorden) og § 22
 * (manglende spillere). Reglerne for antal kampe pr. spiller og makkere i
 * 8-kampsmodellen ligger i holdkamp-formater.js og genbruges herfra, så de kun
 * står ét sted.
 *
 * Trin 1 dækker 4 spillere / 4 piger (6 og 8 kampe) og U9 3 spillere.
 *
 * UMD: <script> i browseren (window.OpstillingRegler, kræver HoldkampFormater)
 * og require() i unit-testene.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('../../frontend/js/holdkamp-formater'));
    } else {
        root.OpstillingRegler = factory(root.HoldkampFormater);
    }
})(typeof self !== 'undefined' ? self : this, function (HF) {
    'use strict';

    // ---------- § 9, skema 1: pointlofter (niveaupoint pr. 1. juli 2026) ----------
    // [aldersgruppe, holdtype, række, holdets max, bedste spiller max]
    const SKEMA_1 = [
        ['U9', '3spillere', 'C-D', 3400, 1200], ['U9', '3spillere', 'D', 3300, 1100], ['U9', '3spillere', 'Dx', 3000, 1000],
        ['U11', '4spillere', 'B', 5600, 1650], ['U11', '4spillere', 'C', 5000, 1400], ['U11', '4spillere', 'C-D', 4700, 1250],
        ['U11', '4spillere', 'D', 4400, 1100], ['U11', '4spillere', 'Dx', 4200, 1050],
        ['U11', '4piger', 'C', 4800, 1300], ['U11', '4piger', 'D', 4200, 1100],
        ['U13', '4spillere', 'A', 6400, 1900], ['U13', '4spillere', 'B', 5600, 1650], ['U13', '4spillere', 'C', 5100, 1450],
        ['U13', '4spillere', 'C-D', 4800, 1300], ['U13', '4spillere', 'D', 4600, 1150], ['U13', '4spillere', 'Dx', 4400, 1100],
        ['U13', '4piger', 'C', 4800, 1300], ['U13', '4piger', 'D', 4400, 1150],
        ['U15', '4spillere', 'A', 7200, 2100], ['U15', '4spillere', 'B', 6200, 1800], ['U15', '4spillere', 'C', 5500, 1550],
        ['U15', '4spillere', 'C-D', 5100, 1400], ['U15', '4spillere', 'D', 4800, 1200], ['U15', '4spillere', 'Dx', 4600, 1150],
        ['U15', '4piger', 'B', 5400, 1450], ['U15', '4piger', 'C', 4900, 1300], ['U15', '4piger', 'D', 4500, 1175],
        ['U17/U19', '4spillere', 'M', 9600, 2900], ['U17/U19', '4spillere', 'A', 8200, 2400], ['U17/U19', '4spillere', 'B', 7200, 2100],
        ['U17/U19', '4spillere', 'C', 6200, 1800], ['U17/U19', '4spillere', 'C-D', 5500, 1550], ['U17/U19', '4spillere', 'D', 5100, 1275],
        ['U17/U19', '4piger', 'C', 5300, 1400], ['U17/U19', '4piger', 'D', 4800, 1200]
    ].map(([alder, type, bogstav, holdMax, bedsteMax]) => ({ alder, type, bogstav, holdMax, bedsteMax }));

    const TYPER = [
        [/\(\s*3\s*spillere\s*\)/i, '3spillere'], [/\(\s*4\s*spillere\s*\)/i, '4spillere'], [/\(\s*4\s*piger\s*\)/i, '4piger'],
        [/\(\s*2\s*\+\s*2\s*\)/, '2+2'], [/\(\s*4\s*\+\s*2\s*\)/, '4+2'], [/\(\s*4\s*\+\s*3\s*\)/, '4+3']
    ];
    const TYPE_NAVN = { '3spillere': 'U9 3 spillere', '4spillere': '4 spillere', '4piger': '4 piger', '2+2': '2+2', '4+2': '4+2', '4+3': '4+3' };

    /** "U09" / "U9" / "U17/U19" → 'U9' / 'U17/U19'. */
    function normAlder(a) {
        const s = String(a || '').toUpperCase().replace(/\s+/g, '');
        if (/U17\/U19|U17\/19/.test(s)) return 'U17/U19';
        const m = /U0?(\d{1,2})/.exec(s);
        return m ? `U${Number(m[1])}` : null;
    }

    /**
     * Rækkens navn på badmintonplayer.dk → holdtype og lofter.
     * Fx "U13 A, 6400 (4 spillere) BD Pulje 1" eller "U09 D 3300 (3 spillere) BD Pulje 1".
     */
    function laesRaekke(raekkeNavn, aargang) {
        const navn = String(raekkeNavn || '');
        const type = (TYPER.find(([re]) => re.test(navn)) || [])[1] || null;
        const alder = normAlder(aargang) || normAlder(navn);
        const b = /\bU\s?\d{1,2}(?:\s*\/\s*U?\d{2})?\s+(Dx|C-D|M|A|B|C|D)\b/i.exec(navn);
        let bogstav = b ? b[1] : null;
        if (bogstav) bogstav = /^dx$/i.test(bogstav) ? 'Dx' : bogstav.toUpperCase();
        const t = /(?:^|[\s,])(\d{4,5})(?=\s*\()/.exec(navn) || /(?:^|[\s,])(\d{4,5})\b/.exec(navn);
        const iNavn = t ? Number(t[1]) : null;

        const iSkema = SKEMA_1.filter((r) => r.alder === alder && r.type === type);
        const raekke = iSkema.find((r) => r.bogstav === bogstav && (iNavn == null || r.holdMax === iNavn))
            || iSkema.find((r) => iNavn != null && r.holdMax === iNavn)
            || iSkema.find((r) => r.bogstav === bogstav) || null;

        return {
            alder,
            type,
            typeNavn: type ? TYPE_NAVN[type] : null,
            bogstav: bogstav || (raekke && raekke.bogstav) || null,
            holdMax: iNavn != null ? iNavn : (raekke ? raekke.holdMax : null),
            bedsteMax: raekke ? raekke.bedsteMax : null,
            pigehold: type === '4piger',
            understoettet: type === '3spillere' || type === '4spillere' || type === '4piger'
        };
    }

    /** Holdtype + antal doubler på holdsedlen → formatnøglen i holdkamp-formater.js. */
    function formatFor(type, doubler) {
        if (type === '3spillere') return 'u9_3spillere';
        if (type === '4spillere' || type === '4piger') return doubler === 2 ? '4spillere' : '4spillere8';
        return null;
    }

    const ANTAL_DOUBLER = { '4spillere': 2, '4spillere8': 4, u9_3spillere: 1 };
    const GRUNDTAL = { '4spillere': 4, '4spillere8': 4, u9_3spillere: 3 };
    const MAKS_SPILLERE = { '4spillere': 8, '4spillere8': 8, u9_3spillere: 6 };

    function tomOpstilling(format) {
        return {
            singler: [null, null, null, null],
            doubler: Array.from({ length: ANTAL_DOUBLER[format] || 0 }, () => [null, null])
        };
    }

    /**
     * Rækkefølgen på badmintonplayer.dk's holdseddel.
     * 8 kampe: 1. og 4. double, så 2. og 3. double, til sidst singlerne (§ 15 stk. 9).
     * 6 kampe og U9: singlerne først.
     * → [{ type: 'S'|'D', nr }]
     */
    function seddelOrden(format) {
        const s = [1, 2, 3, 4].map((nr) => ({ type: 'S', nr }));
        if (format === '4spillere8') return [1, 4, 2, 3].map((nr) => ({ type: 'D', nr })).concat(s);
        return s.concat(Array.from({ length: ANTAL_DOUBLER[format] || 0 }, (_, i) => ({ type: 'D', nr: i + 1 })));
    }

    // ---------- Hjælpere ----------

    const ALDER_RANG = { U9: 1, U11: 2, U13: 3, U15: 4, U17: 5, U19: 6, SEN: 7 };
    const BOGSTAV_RANG = { D: 1, C: 2, B: 3, A: 4, M: 5, E: 6 };
    const BLOEDE_RAEKKER = ['C', 'C-D', 'D', 'Dx'];   // § 15 stk. 4: vurderet styrkeorden er tilladt

    const pt = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const fmt = (n) => String(Math.round(n));

    function holdAlder(alder) {
        if (alder === 'U17/U19') return { min: 5, max: 6 };
        const r = ALDER_RANG[alder];
        return r ? { min: r, max: r } : null;
    }

    function brugte(ops) {
        const ids = [];
        const tag = (id) => { if (id != null && id !== '' && !ids.includes(String(id))) ids.push(String(id)); };
        (ops.singler || []).forEach(tag);
        (ops.doubler || []).forEach((p) => (p || []).forEach(tag));
        return ids;
    }

    /** Unikt visningsnavn pr. spiller (to spillere kan hedde det samme). */
    function visNavne(ctx) {
        const set = new Map();
        const taeller = {};
        for (const s of Object.values(ctx.spillere || {})) taeller[s.navn] = (taeller[s.navn] || 0) + 1;
        for (const s of Object.values(ctx.spillere || {})) {
            set.set(String(s.id), taeller[s.navn] > 1 ? `${s.navn} (${s.id})` : s.navn);
        }
        return set;
    }

    // ---------- Holdets lovlighed (§ 8 og § 9) — afhænger kun af HVEM der spiller ----------

    /**
     * → { fund, sum, bedste, antal } for de spillere, der er sat på.
     * fund = [{ niveau: 'fejl'|'advarsel'|'info', tekst }]
     */
    function tjekHold(ids, ctx) {
        const fund = [];
        const sp = ids.map((id) => ctx.spillere[id]).filter(Boolean);
        const grund = GRUNDTAL[ctx.format] || 4;
        const antal = sp.length;
        if (!antal) return { fund, sum: 0, bedste: 0, antal: 0 };

        // § 8 — aldersgrupper
        const ha = holdAlder(ctx.alder);
        if (ha) {
            const aeldre = [];
            for (const s of sp) {
                const r = ALDER_RANG[s.alder];
                if (!r) continue;
                if (r > ha.max) {
                    if (ctx.format === 'u9_3spillere') {
                        fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder}-spiller — i U9 kan der ikke deltage ældre spillere (§ 8 stk. 3 c).` });
                    } else if (r === ha.max + 1 && r <= 6) {
                        aeldre.push(s);
                    } else {
                        fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder === 'SEN' ? 'seniorspiller' : s.alder + '-spiller'} og for gammel til et ${ctx.alder}-hold (§ 8).` });
                    }
                } else if (r < ha.min - 1) {
                    fund.push({ niveau: 'advarsel', tekst: `${s.navn} er ${s.alder}-spiller — man kan kun spille i egen aldersgruppe og aldersgruppen over (§ 8 stk. 1).` });
                }
            }
            if (aeldre.length > 1) {
                fund.push({ niveau: 'fejl', tekst: `${aeldre.map((s) => s.navn).join(' og ')} er fra aldersgruppen over — der må højst deltage 1 (§ 8 stk. 2).` });
            } else if (aeldre.length === 1) {
                fund.push({ niveau: 'info', tekst: `${aeldre[0].navn} er holdets ene spiller fra aldersgruppen over (§ 8 stk. 2).` });
            }
        }

        // § 9 — niveaupoint ved sæsonstart. De bedste tæller (4, i U9 3 spillere 3).
        const udenNiveau = sp.filter((s) => typeof s.niveau !== 'number');
        const niveauer = sp.map((s) => pt(s.niveau)).sort((a, b) => b - a);
        const bedste = niveauer[0] || 0;
        let sum = niveauer.slice(0, grund).reduce((a, b) => a + b, 0);
        const mangler = Math.max(0, grund - antal);
        if (mangler && ctx.holdMax) sum += mangler * 0.2 * ctx.holdMax;   // § 22 stk. 1 e

        if (udenNiveau.length) {
            fund.push({ niveau: 'advarsel', tekst: `Tilmeldingsniveau mangler for ${udenNiveau.map((s) => s.navn).join(', ')} — holdets point kan ikke tjekkes helt. Tast tallet i truppen.` });
        }

        const overSum = ctx.holdMax != null && sum > ctx.holdMax;
        const overBedste = ctx.bedsteMax != null && bedste > ctx.bedsteMax;
        if (overSum || overBedste) {
            const efterBogstav = lovligEfterBogstav(sp, ctx);
            const niveau = efterBogstav ? 'advarsel' : 'fejl';
            const hale = efterBogstav
                ? ' Holdet kan i stedet stilles efter spillernes bogstav (§ 9 stk. 1 a) — tjek, at det også gjaldt ved sæsonstart.'
                : '';
            if (overSum) {
                const afbud = mangler ? ` (inkl. ${mangler} manglende á ${fmt(0.2 * ctx.holdMax)}, § 22 stk. 1 e)` : '';
                fund.push({ niveau, tekst: `Holdets niveaupoint er ${fmt(sum)}${afbud} — loftet er ${ctx.holdMax} (§ 9).${hale}` });
            }
            if (overBedste) {
                const hvem = sp.filter((s) => pt(s.niveau) > ctx.bedsteMax).map((s) => `${s.navn} (${s.niveau})`).join(', ');
                fund.push({ niveau, tekst: `${hvem} har flere niveaupoint end bedste spiller må have: ${ctx.bedsteMax} (§ 9).${hale}` });
            }
        }
        if (ctx.holdMax == null) fund.push({ niveau: 'info', tekst: 'Pointloftet for rækken er ukendt — vælg rækken, så holdets point kan tjekkes.' });

        return { fund, sum, bedste, antal };
    }

    /**
     * § 9 stk. 1 a: breddehold i C-, C-D- og D-rækken kan stilles ud fra bogstav.
     * Kun når alle spillere er fra holdets egen aldersgruppe og har et kendt bogstav.
     */
    function lovligEfterBogstav(sp, ctx) {
        if (!['C', 'C-D', 'D'].includes(ctx.bogstav)) return false;
        if (!sp.every((s) => s.alder === ctx.alder && BOGSTAV_RANG[s.bogstav])) return false;
        const r = sp.map((s) => BOGSTAV_RANG[s.bogstav]);
        if (ctx.bogstav === 'C') return r.every((x) => x <= 2);
        if (ctx.bogstav === 'C-D') return r.every((x) => x <= 2) && r.filter((x) => x === 2).length <= 1;
        return r.every((x) => x === 1);
    }

    // ---------- Hele opstillingen ----------

    /**
     * Tjekker en opstilling.
     *   ops  { singler: [id|null × 4], doubler: [[id|null, id|null] × n] }
     *   ctx  { format, alder, bogstav, pigehold, holdMax, bedsteMax,
     *          spillere: { id: { id, navn, niveau, single, double, alder, bogstav, koen, kampe } } }
     * → { fund, sum, bedste, antal, lovlig }
     */
    function tjek(ops, ctx) {
        const ids = brugte(ops);
        const hold = tjekHold(ids, ctx);
        const fund = hold.fund.slice();
        if (!ids.length) return { ...hold, fund, lovlig: true };

        const S = (id) => ctx.spillere[id];
        const navne = visNavne(ctx);
        const navn = (id) => navne.get(String(id)) || `Spiller ${id}`;
        const grund = GRUNDTAL[ctx.format] || 4;
        const singler = (ops.singler || []).map((id) => (id == null || id === '' ? null : String(id)));
        const doubler = (ops.doubler || []).map((p) => [0, 1].map((i) => (p && p[i] != null && p[i] !== '' ? String(p[i]) : null)));

        // Antal kampe pr. spiller, makkere, 1./4. og 2./3. double — fra holdkamp-formater.js
        const games = [];
        const dbl = doubler.map(([a, b]) => ({ category: 'Double', team1Player1: a ? navn(a) : '', team1Player2: b ? navn(b) : '' }));
        const sgl = singler.map((id) => ({ category: 'Single', team1Player1: id ? navn(id) : '' }));
        (ctx.format === '4spillere8' ? dbl.concat(sgl) : sgl.concat(dbl)).forEach((g) => games.push(g));
        for (const f of HF.tjekOpstilling(ctx.format, games, { 1: '\u0000' })) {
            if (f.hold !== 1) continue;
            // § 22 stk. 1 i: mangler holdet 2 spillere, må samme par spille 1. og 2. double
            if (ctx.format === '4spillere8' && ids.length <= 2 && /samme (par|makker)/.test(f.tekst)) continue;
            fund.push({ niveau: 'fejl', tekst: f.tekst.replace(/^\u0000:\s*/, '') });
        }

        // Halve doubler
        doubler.forEach(([a, b], i) => {
            if ((a && !b) || (!a && b)) fund.push({ niveau: 'fejl', tekst: `${i + 1}. double mangler en makker.` });
            if (a && b && a === b) fund.push({ niveau: 'fejl', tekst: `${i + 1}. double: samme spiller står to gange.` });
        });

        // § 22: de tomme pladser skal være de laveste
        const hulISingler = singler.some((id, i) => !id && singler.slice(i + 1).some(Boolean));
        const fuld = (p) => !!(p[0] && p[1]);
        const hulIDoubler = doubler.some((p, i) => !fuld(p) && doubler.slice(i + 1).some(fuld));
        if (hulISingler) fund.push({ niveau: 'fejl', tekst: 'En tom plads i singlerne står over en udfyldt — ved afbud er det de laveste singler, der tabes (§ 22).' });
        if (hulIDoubler) fund.push({ niveau: 'fejl', tekst: 'En tom plads i doublerne står over en udfyldt — ved afbud er det de laveste doubler, der tabes (§ 22).' });

        // § 15 stk. 2 — styrkeorden efter de aktuelle kategoripoint
        const bloed = BLOEDE_RAEKKER.includes(ctx.bogstav);
        const blandet = ctx.format !== 'u9_3spillere' && !ctx.pigehold;
        const erPige = (id) => S(id) && S(id).koen === 'K';
        const u9PaaU11 = (id) => ctx.alder === 'U11' && S(id) && S(id).alder === 'U9';
        const ordenFund = (tekst, involverede) => {
            if (bloed) return fund.push({ niveau: 'advarsel', tekst: `${tekst} I ${ctx.bogstav}-rækken må der stilles op efter vurderet styrke (§ 15 stk. 4).` });
            const piger = involverede.filter(erPige).length;
            if (blandet && piger > 0 && piger < involverede.length) {
                return fund.push({ niveau: 'advarsel', tekst: `${tekst} En pige må placeres efter vurderet styrke (§ 15 stk. 3 a).` });
            }
            if (involverede.some(u9PaaU11)) {
                return fund.push({ niveau: 'advarsel', tekst: `${tekst} En U9-spiller på et U11-hold må placeres efter vurderet styrke (§ 15 stk. 3 c).` });
            }
            fund.push({ niveau: 'fejl', tekst: `${tekst} Singler og doubler stilles op efter de aktuelle point (§ 15 stk. 2).` });
        };

        // Singler. I U9 er 4. single fritaget, når spilleren også spiller en anden single (§ 15 stk. 8 a).
        const medIOrden = singler.map((id, i) => ({ id, nr: i + 1 })).filter((x) => x.id);
        const toSingler = ctx.format === 'u9_3spillere' && singler[3] && singler.indexOf(singler[3]) < 3;
        const liste = toSingler ? medIOrden.filter((x) => x.nr !== 4) : medIOrden;
        for (let i = 1; i < liste.length; i++) {
            const over = liste[i - 1], under = liste[i];
            if (pt(S(over.id) && S(over.id).single) < pt(S(under.id) && S(under.id).single)) {
                ordenFund(`${under.nr}. single (${navn(under.id)}, ${pt(S(under.id).single)}) har flere singlepoint end ${over.nr}. single (${navn(over.id)}, ${pt(S(over.id) && S(over.id).single)}).`, [over.id, under.id]);
            }
        }

        // Doubler: parrets sum af doublepoint
        const sumD = (p) => pt(S(p[0]) && S(p[0]).double) + pt(S(p[1]) && S(p[1]).double);
        const sammenlign = (a, b) => {   // a skal være mindst lige så stærk som b (0-baseret)
            if (!doubler[a] || !doubler[b] || !fuld(doubler[a]) || !fuld(doubler[b])) return;
            if (sumD(doubler[a]) < sumD(doubler[b])) {
                ordenFund(`${b + 1}. double (${sumD(doubler[b])} point) er stærkere end ${a + 1}. double (${sumD(doubler[a])} point).`, [...doubler[a], ...doubler[b]]);
            }
        };
        if (ctx.format === '4spillere') sammenlign(0, 1);
        if (ctx.format === '4spillere8') { sammenlign(0, 1); sammenlign(0, 2); sammenlign(0, 3); sammenlign(1, 2); }

        // Manglende kategoripoint
        const udenS = [...new Set(singler.filter((id) => id && S(id) && typeof S(id).single !== 'number'))];
        const udenD = [...new Set(doubler.flat().filter((id) => id && S(id) && typeof S(id).double !== 'number'))];
        if (udenS.length) fund.push({ niveau: 'advarsel', tekst: `Singlepoint mangler for ${udenS.map(navn).join(', ')} — rækkefølgen kan ikke tjekkes helt.` });
        if (udenD.length) fund.push({ niveau: 'advarsel', tekst: `Doublepoint mangler for ${udenD.map(navn).join(', ')} — rækkefølgen kan ikke tjekkes helt.` });

        // Afbud
        if (ids.length < grund) {
            const tabte = singler.filter((x) => !x).length + doubler.filter((p) => !fuld(p)).length;
            fund.push({ niveau: 'info', tekst: `Holdet stiller med ${ids.length} ${ids.length === 1 ? 'spiller' : 'spillere'}: ${tabte} ${tabte === 1 ? 'kamp' : 'kampe'} tabes uden kamp og noteres "Ikke fremmødt" (§ 22).` });
        }

        return { ...hold, fund, lovlig: !fund.some((f) => f.niveau === 'fejl') };
    }

    // ---------- Auto ----------

    const efterSingle = (a, b) => pt(b.single) - pt(a.single) || pt(b.niveau) - pt(a.niveau) || String(a.navn).localeCompare(String(b.navn), 'da');

    function kombinationer(arr, k) {
        const ud = [];
        const rek = (start, valgt) => {
            if (valgt.length === k) { ud.push(valgt.slice()); return; }
            for (let i = start; i <= arr.length - (k - valgt.length); i++) { valgt.push(arr[i]); rek(i + 1, valgt); valgt.pop(); }
        };
        if (k >= 0 && k <= arr.length) rek(0, []);
        return ud;
    }

    const dSum = (a, b) => pt(a.double) + pt(b.double);
    const parNoegle = (a, b) => (String(a.id) < String(b.id) ? `${a.id}+${b.id}` : `${b.id}+${a.id}`);

    /** Alle måder at dele 4 spillere i to par: → [[parA, parB]], stærkeste par først. */
    function runder(T) {
        const ud = [];
        for (const fire of kombinationer(T, 4)) {
            const [a, b, c, d] = fire;
            for (const [p, q] of [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]]) {
                ud.push(dSum(p[0], p[1]) >= dSum(q[0], q[1]) ? [p, q] : [q, p]);
            }
        }
        return ud;
    }

    /**
     * Alle opstillinger for holdet T (alle i T skal spille mindst én kamp), i
     * pointorden. Kalder besoeg({ singler, doubler }) med spiller-objekter.
     * Returnerer false, hvis loftet på antal forsøg blev nået.
     */
    function gennemloeb(format, T, besoeg, loft) {
        let taeller = 0;
        const daekker = (singler, doubler) => {
            for (const s of T) {
                if (!singler.includes(s) && !doubler.some((p) => p[0] === s || p[1] === s)) return false;
            }
            return true;
        };
        const send = (singler, doubler) => {
            taeller++;
            if (daekker(singler, doubler)) besoeg({ singler, doubler });
            return taeller < loft;
        };
        const fyld = (liste) => liste.concat([null, null, null, null]).slice(0, 4);
        const TOM = [null, null];

        if (format === 'u9_3spillere') {
            const par = T.length >= 2 ? kombinationer(T, 2) : [TOM];
            for (const p of par) {
                // 4 forskellige i single
                for (const fire of kombinationer(T, 4)) {
                    if (!send(fire.slice().sort(efterSingle), [p])) return false;
                }
                // én spiller har to singler: skal spille 4. single og må ikke spille double
                for (const tre of kombinationer(T, Math.min(3, T.length))) {
                    const sorteret = tre.slice().sort(efterSingle);
                    if (tre.length < 3) { if (!send(fyld(sorteret), [p])) return false; continue; }
                    for (const x of tre) {
                        if (p[0] === x || p[1] === x) continue;
                        if (!send(sorteret.concat([x]), [p])) return false;
                    }
                }
            }
            return true;
        }

        const singleSaet = kombinationer(T, Math.min(4, T.length)).map((s) => fyld(s.slice().sort(efterSingle)));

        if (T.length < 4) {
            // § 22: ved afbud tabes de laveste kampe
            const par = kombinationer(T, 2);
            for (const s of singleSaet) {
                if (format === '4spillere') {
                    for (const p of par) if (!send(s, [p, TOM])) return false;
                } else if (T.length === 2) {
                    if (!send(s, [par[0], par[0], TOM, TOM])) return false;   // § 22 stk. 1 i
                } else {
                    for (const p of par) for (const q of par) {
                        if (p === q || dSum(p[0], p[1]) < dSum(q[0], q[1])) continue;
                        if (dSum(p[0], p[1]) === dSum(q[0], q[1]) && par.indexOf(p) > par.indexOf(q)) continue;
                        if (!send(s, [p, q, TOM, TOM])) return false;
                    }
                }
            }
            return true;
        }

        const R = runder(T);
        if (format === '4spillere') {
            for (const s of singleSaet) for (const r of R) if (!send(s, [r[0], r[1]])) return false;
            return true;
        }

        // 8 kampe: 1. + 4. double først, så 2. + 3. double i nye konstellationer.
        // 1. double er den stærkeste af de fire (§ 15 stk. 9).
        const noegler = R.map((r) => [parNoegle(r[0][0], r[0][1]), parNoegle(r[1][0], r[1][1])]);
        for (let i = 0; i < R.length; i++) {
            for (let j = 0; j < R.length; j++) {
                if (i === j) continue;
                if (noegler[j].includes(noegler[i][0]) || noegler[j].includes(noegler[i][1])) continue;
                if (dSum(R[i][0][0], R[i][0][1]) < dSum(R[j][0][0], R[j][0][1])) continue;
                const doubler = [R[i][0], R[j][0], R[j][1], R[i][1]];
                for (const s of singleSaet) if (!send(s, doubler)) return false;
            }
        }
        return true;
    }

    const tilOps = (a) => ({
        singler: a.singler.map((s) => (s ? String(s.id) : null)),
        doubler: a.doubler.map((p) => [p[0] ? String(p[0].id) : null, p[1] ? String(p[1].id) : null])
    });

    function maal(a, T) {
        let styrke = 0;
        const antal = new Map(T.map((s) => [s, 0]));
        for (const s of a.singler) if (s) { styrke += pt(s.single); antal.set(s, antal.get(s) + 1); }
        for (const p of a.doubler) for (const s of p) if (s) { styrke += pt(s.double); antal.set(s, antal.get(s) + 1); }
        const v = [...antal.values()];
        return { styrke, spredning: Math.max(...v) - Math.min(...v) };
    }

    /**
     * Forslag til opstilling.
     *   valg { tilraadighed: [id], antal }  — antal = hvor mange der skal spille
     * → { forslag: [{ typer, titel, ops, styrke, kampeSum, spillere }], grund, afbrudt }
     * Der foreslås kun lovlige opstillinger. Er der ingen, forklarer `grund` hvorfor.
     */
    function auto(ctx, valg) {
        const format = ctx.format;
        const grundtal = GRUNDTAL[format];
        if (!grundtal) return { forslag: [], grund: 'Holdtypen er ikke understøttet endnu.', afbrudt: false };

        const alle = [...new Set((valg.tilraadighed || []).map(String))].map((id) => ctx.spillere[id]).filter(Boolean);
        if (alle.length < 2) return { forslag: [], grund: 'Kryds mindst to spillere af, der kan spille.', afbrudt: false };
        if (alle.length > 12) return { forslag: [], grund: 'Auto kan højst regne på 12 spillere ad gangen — fjern krydset ved dem, der ikke skal med.', afbrudt: false };

        let k = Number(valg.antal) || grundtal;
        k = Math.max(2, Math.min(k, alle.length, MAKS_SPILLERE[format]));

        const LOFT = 4000000;
        let afbrudt = false;
        const kandidater = [];   // pr. lovligt hold: bedste på styrke og bedste på jævn fordeling
        let foersteAfvisning = null;

        for (const T of kombinationer(alle, k)) {
            const hold = tjekHold(T.map((s) => String(s.id)), ctx);
            const fejl = hold.fund.filter((f) => f.niveau === 'fejl');
            if (fejl.length) { if (!foersteAfvisning) foersteAfvisning = { T, fejl }; continue; }

            let a = null, b = null;
            const ok = gennemloeb(format, T, (x) => {
                const m = maal(x, T);
                if (!a || m.styrke > a.m.styrke) a = { x: { singler: x.singler.slice(), doubler: x.doubler.slice() }, m };
                if (!b || m.spredning < b.m.spredning || (m.spredning === b.m.spredning && m.styrke > b.m.styrke)) {
                    b = { x: { singler: x.singler.slice(), doubler: x.doubler.slice() }, m };
                }
            }, LOFT);
            if (!ok) afbrudt = true;
            if (!a) continue;
            const kampeSum = T.reduce((n, s) => n + pt(s.kampe), 0);
            kandidater.push({ T, kampeSum, a, b, advarsler: hold.fund.filter((f) => f.niveau === 'advarsel').length });
        }

        // Hold uden forbehold går forud — fx et hold under pointloftet frem for et,
        // der kun er lovligt efter bogstav (§ 9 stk. 1 a)
        const faerrest = Math.min(...kandidater.map((c) => c.advarsler));
        for (let i = kandidater.length - 1; i >= 0; i--) if (kandidater[i].advarsler > faerrest) kandidater.splice(i, 1);

        if (!kandidater.length) {
            let grund = `Der kan ikke stilles et lovligt hold med ${k} af de valgte spillere.`;
            if (foersteAfvisning) {
                // Vis årsagen for det hold, der ligger lavest i point — det er det, der er tættest på at gå
                const lavest = kombinationer(alle, k)
                    .map((T) => ({ T, sum: T.reduce((n, s) => n + pt(s.niveau), 0) }))
                    .sort((x, y) => x.sum - y.sum)[0].T;
                const f = tjekHold(lavest.map((s) => String(s.id)), ctx).fund.filter((x) => x.niveau === 'fejl');
                if (f.length) grund += ` Selv med ${lavest.map((s) => s.navn).join(', ')}: ${f[0].tekst}`;
            }
            return { forslag: [], grund, afbrudt };
        }

        const sMin = Math.min(...kandidater.map((c) => c.a.m.styrke)), sMax = Math.max(...kandidater.map((c) => c.a.m.styrke));
        const kMin = Math.min(...kandidater.map((c) => c.kampeSum)), kMax = Math.max(...kandidater.map((c) => c.kampeSum));
        const norm = (v, lo, hi) => (hi > lo ? (v - lo) / (hi - lo) : 1);

        const valgte = [];
        const tilfoej = (type, titel, c, variant) => {
            const ops = tilOps(variant.x);
            const noegle = JSON.stringify(ops);
            const findes = valgte.find((v) => v.noegle === noegle);
            if (findes) { findes.typer.push(type); findes.titel += ` · ${titel}`; return; }
            if (!tjek(ops, ctx).lovlig) return;   // sikkerhedsnet: foreslå aldrig noget ulovligt
            valgte.push({ noegle, typer: [type], titel, ops, styrke: variant.m.styrke, kampeSum: c.kampeSum, spillere: c.T.map((s) => String(s.id)) });
        };

        const staerkest = kandidater.slice().sort((x, y) => y.a.m.styrke - x.a.m.styrke || x.kampeSum - y.kampeSum)[0];
        tilfoej('staerkest', 'Stærkest', staerkest, staerkest.a);

        const ligelig = kandidater.slice().sort((x, y) => x.kampeSum - y.kampeSum || x.b.m.spredning - y.b.m.spredning || y.b.m.styrke - x.b.m.styrke)[0];
        tilfoej('ligelig', 'Mest ligelig', ligelig, ligelig.b);

        const score = (c) => norm(c.a.m.styrke, sMin, sMax) + norm(kMax - c.kampeSum, 0, kMax - kMin);
        const balanceret = kandidater.slice().sort((x, y) => score(y) - score(x) || y.a.m.styrke - x.a.m.styrke)[0];
        tilfoej('balanceret', 'Balanceret', balanceret, balanceret.a);

        return { forslag: valgte.map(({ noegle, ...rest }) => rest), grund: null, afbrudt };
    }

    return {
        SKEMA_1, GRUNDTAL, MAKS_SPILLERE, ANTAL_DOUBLER, TYPE_NAVN,
        laesRaekke, formatFor, normAlder, tomOpstilling, seddelOrden,
        brugte, tjekHold, tjek, auto
    };
});
