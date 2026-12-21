/**
 * Regler og auto-forslag til holdopstilling (holdleder-siden).
 *
 * Grundlag: Fælles reglement for ungdomsholdturneringen 2026/27 — § 7 (holdtyper),
 * § 8 (aldersgrupper), § 9 (pointlofter, skema 1), § 15 (styrkeorden) og § 22
 * (manglende spillere). Reglerne for antal kampe pr. spiller og makkere i
 * 8-kampsmodellen ligger i holdkamp-formater.js og genbruges herfra, så de kun
 * står ét sted.
 *
 * Dækker 4 spillere / 4 piger (6 og 8 kampe), U9 3 spillere og de blandede
 * formater 2+2, 4+2 (U17/U19 og U11) og 4+3.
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

    // § 9, skema 1A: 2+2 og 4+2. [aldersgruppe, holdtype, række, holdets max, bedste dreng, bedste pige]
    // 4+3 og U11 4+2 har intet loft for rene klubhold (kun for holdfællesskaber).
    const SKEMA_1A = [
        ['U13', '2+2', 'A', 5800, 1800, 1600], ['U13', '2+2', 'B', 5200, 1600, 1400], ['U13', '2+2', 'C', 4800, 1400, 1300], ['U13', '2+2', 'D', 4600, 1300, 1200],
        ['U15', '2+2', 'M', 7800, 2200, 1800], ['U15', '2+2', 'A', 6800, 2000, 1700], ['U15', '2+2', 'B', 5800, 1700, 1500],
        ['U15', '2+2', 'C', 5200, 1400, 1300], ['U15', '2+2', 'D', 4800, 1300, 1200],
        ['U17/U19', '4+2', 'M', 14000, 2900, 2400],
        ['U17/U19', '2+2', 'A', 7800, 2200, 1800], ['U17/U19', '2+2', 'B', 6800, 2000, 1700],
        ['U17/U19', '2+2', 'C', 5800, 1700, 1500], ['U17/U19', '2+2', 'D', 5000, 1400, 1300]
    ].map(([alder, type, bogstav, holdMax, drengMax, pigeMax]) => ({ alder, type, bogstav, holdMax, drengMax, pigeMax }));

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

        const iSkema = SKEMA_1.concat(SKEMA_1A).filter((r) => r.alder === alder && r.type === type);
        const raekke = iSkema.find((r) => r.bogstav === bogstav && (iNavn == null || r.holdMax === iNavn))
            || iSkema.find((r) => iNavn != null && r.holdMax === iNavn)
            || iSkema.find((r) => r.bogstav === bogstav) || null;

        return {
            alder,
            type,
            typeNavn: type ? TYPE_NAVN[type] : null,
            bogstav: bogstav || (raekke && raekke.bogstav) || null,
            // 4+3 og U11 4+2: tallet i rækkenavnet er loftet for holdfællesskaber, ikke for klubhold
            holdMax: udenLoft(type, alder) ? null : (iNavn != null ? iNavn : (raekke ? raekke.holdMax : null)),
            // … og det gælder kun, når holdet ER et holdfællesskab (sættes af kalderen)
            faellesMax: udenLoft(type, alder) ? (iNavn != null ? iNavn : (raekke ? raekke.holdMax : null)) : null,
            bedsteMax: raekke && raekke.bedsteMax != null ? raekke.bedsteMax : null,
            drengMax: raekke && raekke.drengMax != null ? raekke.drengMax : null,
            pigeMax: raekke && raekke.pigeMax != null ? raekke.pigeMax : null,
            pigehold: type === '4piger',
            understoettet: !!type
        };
    }

    const udenLoft = (type, alder) => type === '4+3' || (type === '4+2' && alder === 'U11');

    /** Holdtype (+ antal doubler og aldersgruppe) → formatnøglen. */
    function formatFor(type, doubler, alder) {
        if (type === '3spillere') return 'u9_3spillere';
        if (type === '4spillere' || type === '4piger') return doubler === 2 ? '4spillere' : '4spillere8';
        if (type === '2+2') return '2plus2';
        if (type === '4+3') return '4plus3';
        if (type === '4+2') return normAlder(alder) === 'U11' ? '4plus2_u11' : '4plus2';
        return null;
    }

    const ANTAL_DOUBLER = { '4spillere': 2, '4spillere8': 4, u9_3spillere: 1 };
    const GRUNDTAL = { '4spillere': 4, '4spillere8': 4, u9_3spillere: 3 };
    const MAKS_SPILLERE = { '4spillere': 8, '4spillere8': 8, u9_3spillere: 6 };

    // ---------- Blandede formater (§ 7 stk. 2–5) ----------
    // kampe: kategorierne i holdsedlens rækkefølge. S og D er "åbne" kampe i U11 4+2,
    // som både drenge og piger må spille.
    //   maksKampe   højst så mange kampe pr. spiller
    //   klasser     højst 1 kamp i hver gruppe af kategorier
    //   taeller     hvor mange drenge/piger der tæller i holdets niveaupoint (§ 9 stk. 2)
    //   maks        højst så mange drenge/piger pr. holdkamp
    const BLANDET = {
        '2plus2': {
            kampe: ['MD', 'MD', 'DS', 'DS', 'HS', 'HS', 'DD', 'HD'], maksKampe: 3,
            klasser: [['MD'], ['DS'], ['HS'], ['DD'], ['HD']], taeller: { M: 2, K: 2 }, maks: { M: 4, K: 4 },
            regel: 'højst 3 kampe og kun 1 i hver kategori (§ 7 stk. 2 d)'
        },
        '4plus2': {
            kampe: ['MD', 'DS', 'HS', 'HS', 'HS', 'DD', 'HD', 'HD'], maksKampe: 2,
            klasser: [['MD'], ['DS'], ['HS'], ['DD'], ['HD']], taeller: { M: 4, K: 2 }, maks: { M: 8, K: 4 },
            renDouble: true,
            regel: 'højst 2 kampe, og den ene skal være en ren double (§ 7 stk. 3 d)'
        },
        '4plus2_u11': {
            kampe: ['MD', 'MD', 'DS', 'DS', 'S', 'S', 'S', 'S', 'DD', 'D', 'D'], maksKampe: 3,
            klasser: [['MD'], ['DS', 'S'], ['DD', 'D']], taeller: null, maks: { M: 6, K: 4 }, ingenAeldre: '§ 8 stk. 3 b',
            regel: 'højst 3 kampe: én MD, én DS/single og én DD/double (§ 7 stk. 4 d)'
        },
        '4plus3': {
            kampe: ['MD', 'MD', 'DS', 'DS', 'HS', 'HS', 'DD', 'HD', 'HD'], maksKampe: 2,
            klasser: [['MD'], ['DS'], ['HS'], ['DD'], ['HD']], taeller: null, maks: { M: 5, K: 4 }, ingenAeldre: '§ 8 stk. 3 a',
            regel: 'højst 2 kampe i to forskellige kategorier (§ 7 stk. 5 d)'
        }
    };
    // Holdtypens grundtal af drenge og piger — det antal, der højst må bruges, når
    // der er sat en reserve på (§ 17 stk. 4, 5 og 7)
    const GRUND_KOEN = { '2plus2': { M: 2, K: 2 }, '4plus2': { M: 4, K: 2 }, '4plus2_u11': { M: 4, K: 2 }, '4plus3': { M: 4, K: 3 } };

    // Pr. kategori: hvem der må stå på hver plads, og hvilke point der afgør rækkefølgen
    const KAT = {
        MD: { saeder: ['M', 'K'], felt: 'mix', navn: 'MD' },
        DS: { saeder: ['K'], felt: 'single', navn: 'DS' },
        HS: { saeder: ['M'], felt: 'single', navn: 'HS' },
        DD: { saeder: ['K', 'K'], felt: 'double', navn: 'DD' },
        HD: { saeder: ['M', 'M'], felt: 'double', navn: 'HD' },
        S: { saeder: [null], felt: 'single', navn: 'single' },
        D: { saeder: [null, null], felt: 'double', navn: 'double' }
    };
    const erBlandet = (format) => !!BLANDET[format];

    /**
     * Pladserne i holdsedlens rækkefølge — ens for alle formater:
     * → [{ kat, nr, navn, saeder: ['M'|'K'|null], felt: 'single'|'double'|'mix' }]
     */
    function pladsListe(format) {
        if (BLANDET[format]) {
            const t = {};
            return BLANDET[format].kampe.map((kat) => {
                t[kat] = (t[kat] || 0) + 1;
                return { kat, nr: t[kat], navn: `${t[kat]}. ${KAT[kat].navn}`, saeder: KAT[kat].saeder, felt: KAT[kat].felt };
            });
        }
        return seddelOrden(format).map(({ type, nr }) => (type === 'S'
            ? { kat: 'S', nr, navn: `${nr}. single`, saeder: [null], felt: 'single' }
            : { kat: 'D', nr, navn: `${nr}. double`, saeder: [null, null], felt: 'double' }));
    }

    /** Spillerne på plads nr. i (i pladsListe-rækkefølge) → [id|null, …]. */
    function hentPlads(ops, format, i) {
        if (BLANDET[format]) return (ops.pladser[i] || []).slice();
        const p = pladsListe(format)[i];
        return p.kat === 'S' ? [ops.singler[p.nr - 1] || null] : (ops.doubler[p.nr - 1] || [null, null]).slice();
    }

    function saetPlads(ops, format, i, saede, id) {
        const v = id == null || id === '' ? null : String(id);
        if (BLANDET[format]) { ops.pladser[i][saede] = v; return; }
        const p = pladsListe(format)[i];
        if (p.kat === 'S') ops.singler[p.nr - 1] = v; else ops.doubler[p.nr - 1][saede] = v;
    }

    function fjernSpiller(ops, id) {
        const ren = (x) => (x === String(id) ? null : x);
        if (ops.pladser) ops.pladser = ops.pladser.map((p) => p.map(ren));
        if (ops.singler) ops.singler = ops.singler.map(ren);
        if (ops.doubler) ops.doubler = ops.doubler.map((p) => p.map(ren));
    }

    function tomOpstilling(format) {
        if (BLANDET[format]) return { pladser: BLANDET[format].kampe.map((kat) => KAT[kat].saeder.map(() => null)) };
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
        (ops.pladser || []).forEach((p) => (p || []).forEach(tag));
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

        // § 7 — et hold med 4 piger er kun for piger
        if (ctx.pigehold) {
            const drenge = sp.filter((s) => s.koen === 'M'), ukendt = sp.filter((s) => s.koen !== 'M' && s.koen !== 'K');
            if (drenge.length) fund.push({ niveau: 'fejl', tekst: `${drenge.map((s) => s.navn).join(' og ')} er ${drenge.length === 1 ? 'dreng' : 'drenge'} — holdet er kun for piger.` });
            if (ukendt.length) fund.push({ niveau: 'advarsel', tekst: `Køn mangler for ${ukendt.map((s) => s.navn).join(', ')} — holdet er kun for piger. Vælg Pige eller Dreng i truppen.` });
        }

        // § 8 — aldersgrupper
        const ha = holdAlder(ctx.alder);
        if (ha) {
            const aeldre = [];
            for (const s of sp) {
                const r = ALDER_RANG[s.alder];
                if (!r) continue;
                if (r > ha.max) {
                    if (BLANDET[ctx.format] && BLANDET[ctx.format].ingenAeldre) {
                        // Ranglisten viser den klassifikation, spilleren er rykket op til — ikke fødselsåret.
                        // En aldersoprykket spiller må stadig spille på højeste niveau i sin egen årgang (§ 8 stk. 3 e).
                        if (r === ha.max + 1 && r <= 6) {
                            fund.push({ niveau: 'advarsel', tekst: `${s.navn} står som ${s.alder}-spiller på ranglisten. På dette hold kan der ikke deltage ældre spillere (${BLANDET[ctx.format].ingenAeldre}) — det er kun lovligt, hvis spilleren er aldersoprykket og efter fødselsår er ${ctx.alder}-spiller (§ 8 stk. 3 e).` });
                        } else {
                            fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder === 'SEN' ? 'seniorspiller' : s.alder + '-spiller'} — på dette hold kan der ikke deltage ældre spillere (${BLANDET[ctx.format].ingenAeldre}).` });
                        }
                    } else if (ctx.format === 'u9_3spillere') {
                        fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder}-spiller — i U9 kan der ikke deltage ældre spillere (§ 8 stk. 3 c).` });
                    } else if (r === ha.max + 1 && r <= 6) {
                        aeldre.push(s);
                    } else {
                        fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder === 'SEN' ? 'seniorspiller' : s.alder + '-spiller'} og for gammel til et ${ctx.alder}-hold (§ 8).` });
                    }
                } else if (r < ha.min - 1) {
                    fund.push({ niveau: 'fejl', tekst: `${s.navn} er ${s.alder}-spiller og kan ikke spille på et ${ctx.alder}-hold — man kan kun spille i egen aldersgruppe og aldersgruppen over (§ 8 stk. 1).` });
                }
            }
            if (aeldre.length > 1) {
                fund.push({ niveau: 'fejl', tekst: `${aeldre.map((s) => s.navn).join(' og ')} er fra aldersgruppen over — der må højst deltage 1 (§ 8 stk. 2).` });
            } else if (aeldre.length === 1) {
                fund.push({ niveau: 'info', tekst: `${aeldre[0].navn} (${aeldre[0].alder}) er holdets ene spiller fra aldersgruppen over (§ 8 stk. 2). Spillerens point tæller med i holdets niveaupoint.` });
            }
        }

        tjekReserver(sp, ctx, fund);
        if (ctx.format === '4plus3') tjekUdtagelse(sp, ctx, fund);
        if (BLANDET[ctx.format]) return tjekHoldBlandet(sp, ctx, fund);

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
     * § 17 — reserver. En reserve er en spiller, der i samme spillerunde også
     * spiller på sit eget hold. `reserve` og `reserveFor` sættes af holdlederen.
     */
    function tjekReserver(sp, ctx, fund) {
        const res = sp.filter((s) => s.reserve);
        if (!res.length) return;
        const navne = (l) => l.map((s) => s.navn).join(', ');
        const G = GRUND_KOEN[ctx.format];
        if (G) {
            for (const k of ['M', 'K']) {
                if (!res.some((s) => s.koen === k)) continue;
                const n = sp.filter((s) => s.koen === k).length;
                if (n > G[k]) {
                    fund.push({ niveau: 'fejl', tekst: `Der er sat en reserve på en ${k === 'M' ? 'drenge' : 'pige'}plads (${navne(res.filter((s) => s.koen === k))}) — så må holdet højst bruge ${G[k]} ${k === 'M' ? 'drenge' : 'piger'}, men der er ${n} (§ 17).` });
                }
            }
            const uden = res.filter((s) => s.koen !== 'M' && s.koen !== 'K');
            if (uden.length) fund.push({ niveau: 'advarsel', tekst: `Køn mangler for reserven ${navne(uden)} — antallet af spillere kan ikke tjekkes (§ 17).` });
        } else {
            const grund = GRUNDTAL[ctx.format] || 4;
            if (sp.length > grund) {
                fund.push({ niveau: 'fejl', tekst: `Der er sat reserve på (${navne(res)}) — så må holdet højst bruge ${grund} spillere, men der er ${sp.length} (§ 17 stk. 3).` });
            }
        }
        for (const r of res) {
            const for_ = r.reserveFor ? ctx.spillere[r.reserveFor] : null;
            if (ctx.format === '4plus3') {
                if (!for_) {
                    fund.push({ niveau: 'advarsel', tekst: `Vælg, hvem ${r.navn} er reserve for — i 4+3 skal reserven have lavere tilmeldingsniveau end den, der erstattes (§ 17 stk. 6).` });
                } else if (typeof r.niveau === 'number' && typeof for_.niveau === 'number' && r.niveau >= for_.niveau) {
                    fund.push({ niveau: 'fejl', tekst: `${r.navn} (${r.niveau}) er reserve for ${for_.navn} (${for_.niveau}) — i 4+3 skal reserven have lavere tilmeldingsniveau (§ 17 stk. 6).` });
                } else if (typeof r.niveau !== 'number' || typeof for_.niveau !== 'number') {
                    fund.push({ niveau: 'advarsel', tekst: `Tilmeldingsniveau mangler for ${r.navn} eller ${for_.navn} — reservens niveau kan ikke tjekkes (§ 17 stk. 6).` });
                }
            }
            fund.push({ niveau: 'info', tekst: `${r.navn} er reserve${for_ ? ` for ${for_.navn}` : ''}. Det skal fremgå af holdsedlen og resultatindberetningen, at spilleren er reserve, og for hvem (§ 17 stk. 2). Reserver må kun bruges, hvis holdet ellers ikke kan stille op.` });
        }
    }

    /**
     * § 15 stk. 7 a — klubber med flere 4+3-hold i samme aldersgruppe. Holdene
     * fyldes op fra oven, og en spiller på det lavere hold skal i mindst én
     * kategori ligge lavere end — eller højst 50 point over — spillerne af samme
     * køn på det højere hold. `ctx.hoejereHold` = { navn, spillere: [...] } sættes
     * af kalderen. Reglen bruger ranglisten onsdag før runden; her er det de
     * hentede point, så det er altid kun en advarsel.
     */
    function tjekUdtagelse(sp, ctx, fund) {
        const H = ctx.hoejereHold;
        if (!H || !H.spillere || !H.spillere.length) return;
        const felter = ['single', 'double', 'mix'];
        const hvornaar = ctx.onsdag ? ` Reglen bruger ranglisten onsdag ${ctx.onsdag}; her er brugt de point, der er hentet nu.` : ' Reglen bruger ranglisten onsdag før spillerunden; her er brugt de point, der er hentet nu.';
        const forHoeje = [];
        for (const s of sp) {
            if (s.koen !== 'M' && s.koen !== 'K') continue;
            const oppe = H.spillere.filter((x) => x.koen === s.koen);
            if (!oppe.length) continue;
            const kendte = felter.filter((f) => typeof s[f] === 'number' && oppe.some((x) => typeof x[f] === 'number'));
            if (!kendte.length) continue;
            const lovlig = kendte.some((f) => s[f] <= Math.min(...oppe.filter((x) => typeof x[f] === 'number').map((x) => x[f])) + 50);
            if (!lovlig) forHoeje.push(s.navn);
        }
        if (forHoeje.length) {
            fund.push({ niveau: 'advarsel', tekst: `${forHoeje.join(', ')} ligger mere end 50 point over ${forHoeje.length === 1 ? 'sine' : 'deres'} kønsfæller på ${H.navn} i alle kategorier og hører efter § 15 stk. 7 a til på det højere hold.${hvornaar}` });
        }
        fund.push({ niveau: 'info', tekst: `Klubben har også ${H.navn} i samme aldersgruppe: 4+3-holdene skal fyldes op fra oven, så ${H.navn} skal kunne stille fuldtalligt først (§ 15 stk. 7 a).` });
    }

    /**
     * Må denne ene spiller overhovedet være på holdet? Bruges til listen over
     * klubbens mulige spillere. → { status: 'ok' | 'tjek' | 'nej', note }
     * Holdets samlede point kan først tjekkes, når holdet er sat.
     */
    function spillerStatus(s, ctx) {
        const B = BLANDET[ctx.format];
        const noter = [];
        let status = 'ok';
        const tjek = (t) => { if (status === 'ok') status = 'tjek'; noter.push(t); };
        const nej = (t) => ({ status: 'nej', note: t });

        if (ctx.pigehold && s.koen === 'M') return nej('holdet er kun for piger');
        if (ctx.pigehold && s.koen !== 'K') tjek('køn ukendt — holdet er kun for piger');
        if (B && s.koen !== 'M' && s.koen !== 'K') tjek('køn ukendt');

        const ha = holdAlder(ctx.alder);
        const r = ALDER_RANG[s.alder];
        if (ha && r) {
            if (r > ha.max) {
                const enOver = r === ha.max + 1 && r <= 6;
                if (ctx.format === 'u9_3spillere' || !enOver) return nej(`${s.alder === 'SEN' ? 'senior' : s.alder} — for gammel til holdet (§ 8)`);
                if (B && B.ingenAeldre) tjek(`${s.alder} på ranglisten — kun lovligt for en aldersoprykket spiller (§ 8 stk. 3 e)`);
                else noter.push(`${s.alder} — højst 1 fra aldersgruppen over pr. holdkamp (§ 8 stk. 2)`);
            } else if (r < ha.min - 1) return nej(`${s.alder} — for ung til holdet (§ 8 stk. 1)`);
        } else if (!r) tjek('aldersgruppe ukendt');

        const loft = B ? (s.koen === 'M' ? ctx.drengMax : s.koen === 'K' ? ctx.pigeMax : null) : ctx.bedsteMax;
        if (typeof s.niveau !== 'number') tjek('niveaupoint mangler');
        else if (loft != null && s.niveau > loft) {
            const tekst = `${s.niveau} niveaupoint — loftet for bedste ${B ? (s.koen === 'M' ? 'dreng' : 'pige') : 'spiller'} er ${loft} (§ 9)`;
            // Breddehold må i stedet stilles efter bogstav (§ 9 stk. 1 a)
            if (!B && lovligEfterBogstav([s], ctx)) tjek(`${tekst}, men spilleren kan være med efter bogstav`);
            else return nej(tekst);
        }
        return { status, note: noter.join('; ') };
    }

    const normNavn = (t) => String(t || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();

    /**
     * Læser en indsat liste (fx kopieret fra en rangliste eller et regneark).
     * html: udklipsholderens HTML, hvis den findes — her står spillerlinks med numre.
     * kendte: [{ id, navn }] — klubbens spillere, så navne uden link kan genkendes.
     * → { ids: [...], ukendte: [navnelignende linjer, der ikke kunne genkendes], udenLink: antal }
     * Fandtes der links i HTML'en, kan linjerne ikke parres med dem; så tælles kun,
     * hvor mange navnelinjer der er flere end links (udenLink), og ukendte er tom.
     * Spillernumre med fødselsdato (010203-04) bruges og gemmes aldrig.
     */
    function laesIndsat(tekst, html, kendte) {
        const ids = [];
        const tag = (id) => { if (/^\d{1,9}$/.test(id) && !ids.includes(id)) ids.push(id); };
        const LINK = /VisSpiller\/?(?:\?[^"'#\s]*)?#(\d{1,9})\b|[?&]playerid=(\d{1,9})\b/gi;
        for (const kilde of [String(html || ''), String(tekst || '')]) {
            let m;
            LINK.lastIndex = 0;
            while ((m = LINK.exec(kilde))) tag(m[1] || m[2]);
        }
        const fraHtml = ids.length;
        const linjer = String(tekst || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        // "Navn (123)" — formatet fra sidens egen forslagsliste
        for (const l of linjer) { const m = /\((\d{1,9})\)\s*$/.exec(l); if (m) tag(m[1]); }
        // En ren liste af numre, ét pr. linje. Tal i en tabel (placering, point) er ikke numre.
        if (linjer.length && linjer.every((l) => /^\d{1,9}$/.test(l))) linjer.forEach(tag);

        // Navne uden link: genkend dem blandt klubbens kendte spillere
        const efterNavn = new Map();
        for (const k of kendte || []) {
            const n = normNavn(k.navn);
            if (!n) continue;
            if (!efterNavn.has(n)) efterNavn.set(n, []);
            efterNavn.get(n).push(String(k.id));
        }
        const ukendte = [];
        let navnelinjer = 0;
        for (const l of linjer) {
            if (/VisSpiller|playerid=/i.test(l) || /\(\d{1,9}\)\s*$/.test(l) || /^\d{1,9}$/.test(l)) continue;
            const celler = l.split(/\t|;|\s{2,}/).map(normNavn).filter((c) => /^\p{L}[\p{L}-]*(\s\p{L}[\p{L}-]*)+$/u.test(c));
            if (!celler.length) continue;
            navnelinjer++;
            // "Efternavn, Fornavn" er blevet til "efternavn fornavn" — prøv også omvendt
            const traef = celler.map((c) => efterNavn.get(c) || efterNavn.get(c.split(' ').reverse().join(' '))).find(Boolean);
            if (traef && traef.length === 1) tag(traef[0]);
            else if (!traef || traef.length > 1) {
                // Flere celler kan ligne navne (fx klubnavn i to ord) — meld kun linjen én gang
                const fuld = normNavn(l);
                const iLinje = [...efterNavn.entries()].filter(([n]) => ` ${fuld} `.includes(` ${n} `));
                if (iLinje.length === 1 && iLinje[0][1].length === 1) tag(iLinje[0][1][0]);
                else if (ukendte.length < 200) ukendte.push(l.replace(/\b\d{6}-\d{2,4}\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 80));
            }
        }
        if (fraHtml) return { ids, ukendte: [], udenLink: Math.max(0, navnelinjer - fraHtml) };
        return { ids, ukendte, udenLink: 0 };
    }

    /** § 7 og § 9 for de blandede formater: antal drenge/piger og kønsopdelte lofter. */
    function tjekHoldBlandet(sp, ctx, fund) {
        const B = BLANDET[ctx.format];
        const drenge = sp.filter((s) => s.koen === 'M'), piger = sp.filter((s) => s.koen === 'K');
        const ukendt = sp.filter((s) => s.koen !== 'M' && s.koen !== 'K');
        if (ukendt.length) fund.push({ niveau: 'advarsel', tekst: `Køn mangler for ${ukendt.map((s) => s.navn).join(', ')} — vælg Pige eller Dreng i truppen.` });
        if (drenge.length > B.maks.M) fund.push({ niveau: 'fejl', tekst: `${drenge.length} drenge — holdet må højst have ${B.maks.M} drenge pr. holdkamp (§ 7).` });
        if (piger.length > B.maks.K) fund.push({ niveau: 'fejl', tekst: `${piger.length} piger — holdet må højst have ${B.maks.K} piger pr. holdkamp (§ 7).` });

        const top = (liste) => liste.map((s) => pt(s.niveau)).sort((a, b) => b - a);
        const d = top(drenge), p = top(piger);
        const ud = { fund, antal: sp.length, bedste: Math.max(d[0] || 0, p[0] || 0), bedsteDreng: d[0] || 0, bedstePige: p[0] || 0, sum: 0 };
        const udenNiveau = sp.filter((s) => typeof s.niveau !== 'number');
        const sumAf = (liste, n) => liste.slice(0, n).reduce((a, b) => a + b, 0);
        if (!B.taeller) {
            if (ctx.faellesMax) {
                // Holdfællesskab: skema 1A har et loft, men § 9 siger ikke, hvem der
                // tæller. Vi regner med holdtypens grundtal — derfor kun en advarsel.
                const G = GRUND_KOEN[ctx.format];
                ud.sum = sumAf(d, G.M) + sumAf(p, G.K);
                ud.loft = ctx.faellesMax;
                if (ud.sum > ctx.faellesMax) {
                    fund.push({ niveau: 'advarsel', tekst: `Holdfællesskabets niveaupoint er ${fmt(ud.sum)} — loftet er ${ctx.faellesMax} (§ 11, skema 1A). Her er de ${G.M} bedste drenge og ${G.K} bedste piger talt med; tjek med turneringslederen, hvordan loftet regnes.` });
                }
                if (udenNiveau.length) fund.push({ niveau: 'advarsel', tekst: `Tilmeldingsniveau mangler for ${udenNiveau.map((s) => s.navn).join(', ')} — holdfællesskabets point kan ikke tjekkes helt.` });
                return ud;
            }
            // Intet pointloft for rene klubhold — summen vises kun til orientering
            ud.sum = d.concat(p).reduce((a, b) => a + b, 0);
            return ud;
        }
        const mangler = Math.max(0, B.taeller.M - drenge.length) + Math.max(0, B.taeller.K - piger.length);
        ud.sum = sumAf(d, B.taeller.M) + sumAf(p, B.taeller.K) + (ctx.holdMax ? mangler * 0.2 * ctx.holdMax : 0);

        if (udenNiveau.length) fund.push({ niveau: 'advarsel', tekst: `Tilmeldingsniveau mangler for ${udenNiveau.map((s) => s.navn).join(', ')} — holdets point kan ikke tjekkes helt. Tast tallet i truppen.` });
        if (ctx.holdMax != null && ud.sum > ctx.holdMax) {
            const afbud = mangler ? ` (inkl. ${mangler} manglende á ${fmt(0.2 * ctx.holdMax)}, § 22 stk. 1 e)` : '';
            fund.push({ niveau: 'fejl', tekst: `Holdets niveaupoint er ${fmt(ud.sum)}${afbud} — loftet er ${ctx.holdMax}. De ${B.taeller.M} bedste drenge og ${B.taeller.K} bedste piger tæller (§ 9 stk. 2).` });
        }
        const over = (liste, max, hvem) => {
            if (max == null) return;
            const x = liste.filter((s) => pt(s.niveau) > max).map((s) => `${s.navn} (${s.niveau})`);
            if (x.length) fund.push({ niveau: 'fejl', tekst: `${x.join(', ')} har flere niveaupoint end bedste ${hvem} må have: ${max} (§ 9, skema 1A).` });
        };
        over(drenge, ctx.drengMax, 'dreng');
        over(piger, ctx.pigeMax, 'pige');
        if (ctx.holdMax == null) fund.push({ niveau: 'info', tekst: 'Pointloftet for rækken er ukendt — holdets point kan ikke tjekkes.' });
        return ud;
    }

    /**
     * § 9 stk. 1 a: breddehold i C-, C-D- og D-rækken kan stilles ud fra bogstav.
     * Kun når alle spillere er fra holdets egen aldersgruppe og har et kendt bogstav.
     */
    function lovligEfterBogstav(sp, ctx) {
        if (!['C', 'C-D', 'D'].includes(ctx.bogstav)) return false;
        // U17/U19 er én aldersgruppe på holdet, men spillerne står som U17 eller U19 på ranglisten
        const ha = holdAlder(ctx.alder);
        const egen = (s) => !!ha && ALDER_RANG[s.alder] >= ha.min && ALDER_RANG[s.alder] <= ha.max;
        if (!sp.every((s) => egen(s) && BOGSTAV_RANG[s.bogstav])) return false;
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
    /**
     * Som tjek(), men hvert fund får `pladser`: numrene (i pladsListe-rækkefølge) på de pladser,
     * fundets tekst nævner — så siden kan markere fejlen ved selve pladsen.
     */
    function tjekMedPladser(ops, ctx) {
        const r = tjek(ops, ctx);
        const navne = pladsListe(ctx.format).map((x) => x.navn);
        const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const moenstre = navne.map((n) => new RegExp(`(^|[^0-9a-zæøå])${esc(n)}(?![a-zæøå])`, 'i'));
        r.fund = r.fund.map((f) => {
            const traef = moenstre.map((m, i) => ({ i, pos: f.tekst.search(m) })).filter((x) => x.pos >= 0).sort((x, y) => x.pos - y.pos);
            return { ...f, pladser: traef.map((x) => x.i) };
        });
        return r;
    }

    function tjek(ops, ctx) {
        if (BLANDET[ctx.format]) return tjekBlandet(ops, ctx);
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
        let styrke = 0, vaegt = 0;
        const antal = new Map(T.map((s) => [s, 0]));
        for (const s of a.singler) if (s) { styrke += pt(s.single); vaegt += pt(s.rate); antal.set(s, antal.get(s) + 1); }
        for (const p of a.doubler) for (const s of p) if (s) { styrke += pt(s.double); vaegt += pt(s.rate); antal.set(s, antal.get(s) + 1); }
        const v = [...antal.values()];
        return { styrke, vaegt, spredning: Math.max(...v) - Math.min(...v) };
    }

    /**
     * Forslag til opstilling.
     *   valg { tilraadighed: [id], antal }  — antal = hvor mange der skal spille
     * → { forslag: [{ typer, titel, ops, styrke, kampeSum, spillere }], grund, afbrudt }
     * Der foreslås kun lovlige opstillinger. Er der ingen, forklarer `grund` hvorfor.
     */
    /**
     * Samme gennemløb som gennemloeb() for hold med mindst 4 spillere, men regnet på bitmasker og
     * forudberegnede summer — et hold med 8 i kampen har ca. 3 mio. opstillinger, og der kan være
     * mange hold at vælge imellem. besoeg(styrke, vaegt, spredning, singler, doubler).
     * → false, hvis loftet eller tidsfristen blev nået.
     */
    function gennemloebHurtig(format, T, besoeg, loft, frist) {
        const n = T.length, fuld = (1 << n) - 1;
        const idx = new Map(T.map((s, i) => [s, i]));
        const fyld = (liste) => liste.concat([null, null, null, null]).slice(0, 4);
        const S = kombinationer(T, 4).map((x) => {
            const singler = fyld(x.slice().sort(efterSingle));
            let maske = 0, styrke = 0, vaegt = 0;
            for (const sp of x) { maske |= 1 << idx.get(sp); styrke += pt(sp.single); vaegt += pt(sp.rate); }
            return { singler, maske, styrke, vaegt };
        });
        const Rd = runder(T);
        const par = (p) => ({ p, maske: (1 << idx.get(p[0])) | (1 << idx.get(p[1])), styrke: pt(p[0].double) + pt(p[1].double), vaegt: pt(p[0].rate) + pt(p[1].rate), sum: dSum(p[0], p[1]), noegle: parNoegle(p[0], p[1]) });
        const P = Rd.map((r) => [par(r[0]), par(r[1])]);
        const antal = new Int8Array(n);
        let taeller = 0;
        const proev = (doubler, liste) => {
            let dm = 0, ds = 0, dv = 0;
            for (const d of liste) { dm |= d.maske; ds += d.styrke; dv += d.vaegt; }
            const mangler = fuld & ~dm;
            antal.fill(0);
            for (const d of liste) { antal[idx.get(d.p[0])]++; antal[idx.get(d.p[1])]++; }
            for (let i = 0; i < S.length; i++) {
                const sx = S[i];
                taeller++;
                if ((sx.maske & mangler) !== mangler) continue;
                let mi = 99, ma = 0;
                for (let j = 0; j < n; j++) { const v = antal[j] + ((sx.maske >> j) & 1); if (v < mi) mi = v; if (v > ma) ma = v; }
                besoeg(ds + sx.styrke, dv + sx.vaegt, ma - mi, sx.singler, doubler);
            }
            return taeller < loft && !(frist && (taeller & 0xffff) < S.length && Date.now() > frist);
        };
        if (format === '4spillere') {
            for (const r of P) if (!proev([r[0].p, r[1].p], r)) return false;
            return true;
        }
        for (let i = 0; i < P.length; i++) {
            for (let j = 0; j < P.length; j++) {
                if (i === j) continue;
                const a = P[i], b = P[j];
                if (b[0].noegle === a[0].noegle || b[1].noegle === a[0].noegle || b[0].noegle === a[1].noegle || b[1].noegle === a[1].noegle) continue;
                if (a[0].sum < b[0].sum) continue;
                if (!proev([a[0].p, b[0].p, b[1].p, a[1].p], [a[0], b[0], b[1], a[1]])) return false;
            }
        }
        return true;
    }

    function auto(ctx, valg) {
        if (BLANDET[ctx.format]) return autoBlandet(ctx, valg);
        const format = ctx.format;
        const grundtal = GRUNDTAL[format];
        if (!grundtal) return { forslag: [], grund: 'Holdtypen er ikke understøttet endnu.', afbrudt: false };

        const alle = [...new Set((valg.tilraadighed || []).map(String))].map((id) => ctx.spillere[id]).filter(Boolean)
            .filter((s) => !ctx.pigehold || s.koen !== 'M');     // et hold med 4 piger er kun for piger
        if (alle.length < 2) return { forslag: [], grund: ctx.pigehold ? 'Holdet er kun for piger — kryds mindst to piger af, der kan spille.' : 'Kryds mindst to spillere af, der kan spille.', afbrudt: false };
        if (alle.length > 12) return { forslag: [], grund: 'Auto kan højst regne på 12 spillere ad gangen — fjern krydset ved dem, der ikke skal med.', afbrudt: false };

        let k = Number(valg.antal) || grundtal;
        k = Math.max(2, Math.min(k, alle.length, MAKS_SPILLERE[format]));
        // Med en reserve på holdet må der højst bruges grundtallet (§ 17 stk. 3)
        if (alle.some((s) => s.reserve)) k = Math.min(k, grundtal);
        // "Skal spille": holdlederen har låst spilleren fast på holdet
        const laaste = alle.filter((s) => s.skal);
        if (laaste.length > k) return { forslag: [], grund: `${laaste.length} spillere er sat til "skal spille", men der er kun ${k} på holdet. Fjern en lås, eller lad flere spille.`, afbrudt: false };

        const LOFT = 4000000;
        // Store trupper har mange mulige hold: efter fristen bruges det, der er fundet
        const fristMs = valg.fristMs || 4000;
        const frist = Date.now() + fristMs;
        let afbrudt = false;
        const kandidater = [];   // pr. lovligt hold: bedste på styrke og bedste på jævn fordeling
        let foersteAfvisning = null;

        const holdene = kombinationer(alle, k);
        let nr = 0;
        for (const T of holdene) {
            // Fremdrift: andelen af mulige hold eller af tiden, hvad der nu er længst fremme
            if (valg.fremdrift) valg.fremdrift(Math.min(1, Math.max(nr / holdene.length, 1 - (frist - Date.now()) / fristMs)));
            nr++;
            if (laaste.length && laaste.some((s) => !T.includes(s))) continue;
            const hold = tjekHold(T.map((s) => String(s.id)), ctx);
            const fejl = hold.fund.filter((f) => f.niveau === 'fejl');
            if (fejl.length) { if (!foersteAfvisning) foersteAfvisning = { T, fejl }; continue; }

            let a = null, b = null, c = null;
            const hurtig = T.length >= 4 && (format === '4spillere' || format === '4spillere8');
            const vurder = (x, m) => {
                // Fordeling: jævnt antal kampe, og de ekstra kampe til dem, der har spillet mindst
                if (ctx.fordeling && (!c || m.spredning < c.m.spredning || (m.spredning === c.m.spredning && (m.vaegt < c.m.vaegt || (m.vaegt === c.m.vaegt && m.styrke > c.m.styrke))))) {
                    c = { x: { singler: x.singler.slice(), doubler: x.doubler.slice() }, m };
                }
                if (!a || m.styrke > a.m.styrke) a = { x: { singler: x.singler.slice(), doubler: x.doubler.slice() }, m };
                if (!b || m.spredning < b.m.spredning || (m.spredning === b.m.spredning && m.styrke > b.m.styrke)) {
                    b = { x: { singler: x.singler.slice(), doubler: x.doubler.slice() }, m };
                }
            };
            const ok = hurtig
                ? gennemloebHurtig(format, T, (styrke, vaegt, spredning, singler, doubler) => {
                    // Kun de opstillinger, der slår en af de tre bedste, skal bygges som objekter
                    if (a && styrke <= a.m.styrke && b && (spredning > b.m.spredning || (spredning === b.m.spredning && styrke <= b.m.styrke))
                        && (!ctx.fordeling || (c && (spredning > c.m.spredning || (spredning === c.m.spredning && (vaegt > c.m.vaegt || (vaegt === c.m.vaegt && styrke <= c.m.styrke))))))) return;
                    vurder({ singler, doubler }, { styrke, vaegt, spredning });
                }, LOFT, frist)
                : gennemloeb(format, T, (x) => vurder(x, maal(x, T)), LOFT);
            if (!ok) afbrudt = true;
            if (!a) continue;
            const kampeSum = T.reduce((n, s) => n + pt(s.kampe), 0);
            // Behov: dem, der har siddet over flest gange — og dem, der sad over sidst — skal med
            const behov = T.reduce((n, s) => n + pt(s.over) * 10 + (s.overSidst ? 5 : 0), 0);
            kandidater.push({ T, kampeSum, behov, a, b, c, advarsler: hold.fund.filter((f) => f.niveau === 'advarsel').length });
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

        if (ctx.fordeling) {
            const f = kandidater.filter((x) => x.c).sort((x, y) => y.behov - x.behov || x.kampeSum - y.kampeSum
                || x.c.m.spredning - y.c.m.spredning || x.c.m.vaegt - y.c.m.vaegt || y.c.m.styrke - x.c.m.styrke)[0];
            if (f) tilfoej('fordeling', 'Flest i kamp', f, f.c);
        }

        return { forslag: valgte.map(({ noegle, ...rest }) => rest), grund: null, afbrudt };
    }

    // ---------- Blandede formater: tjek af opstillingen ----------

    const KOEN_NAVN = { M: 'dreng', K: 'pige' };

    function tjekBlandet(ops, ctx) {
        const B = BLANDET[ctx.format];
        const pl = pladsListe(ctx.format);
        const ids = brugte(ops);
        const hold = tjekHold(ids, ctx);
        const fund = hold.fund.slice();
        if (!ids.length) return { ...hold, fund, lovlig: true, tomme: pl.length };

        const S = (id) => ctx.spillere[id];
        const navne = visNavne(ctx);
        const navn = (id) => navne.get(String(id)) || `Spiller ${id}`;
        const pladser = pl.map((p, i) => p.saeder.map((_, j) => {
            const v = ops.pladser && ops.pladser[i] ? ops.pladser[i][j] : null;
            return v == null || v === '' ? null : String(v);
        }));
        const fuld = (i) => pladser[i].every(Boolean);

        // Rigtigt køn på pladsen, halve par og dubletter
        pl.forEach((p, i) => {
            pladser[i].forEach((id, j) => {
                const k = id && S(id) && S(id).koen;
                if (p.saeder[j] && (k === 'M' || k === 'K') && k !== p.saeder[j]) {
                    fund.push({ niveau: 'fejl', tekst: `${p.navn}: ${navn(id)} er ${KOEN_NAVN[k]}, men pladsen er til en ${KOEN_NAVN[p.saeder[j]]}.` });
                }
            });
            if (pladser[i].length === 2) {
                const [a, b] = pladser[i];
                if ((a && !b) || (!a && b)) fund.push({ niveau: 'fejl', tekst: `${p.navn} mangler en makker.` });
                if (a && b && a === b) fund.push({ niveau: 'fejl', tekst: `${p.navn}: samme spiller står to gange.` });
            }
        });

        // § 7: antal kampe pr. spiller
        const kampe = new Map();
        pl.forEach((p, i) => new Set(pladser[i].filter(Boolean)).forEach((id) => {
            if (!kampe.has(id)) kampe.set(id, []);
            kampe.get(id).push(p.kat);
        }));
        for (const [id, kats] of kampe) {
            let brud = kats.length > B.maksKampe;
            for (const gruppe of B.klasser) if (kats.filter((k) => gruppe.includes(k)).length > 1) brud = true;
            if (B.renDouble && kats.length === 2 && !kats.some((k) => k === 'HD' || k === 'DD')) brud = true;
            if (brud) fund.push({ niveau: 'fejl', tekst: `${navn(id)} er sat i ${kats.map((k) => KAT[k].navn).join(' + ')} — en spiller må spille ${B.regel}.` });
        }

        // § 22 og § 15 — pr. kategori: tomme pladser nederst, og stærkeste øverst
        const bloed = BLOEDE_RAEKKER.includes(ctx.bogstav);
        const styrke = (i) => pladser[i].reduce((n, id) => n + pt(S(id) && S(id)[pl[i].felt]), 0);
        const feltNavn = { single: 'singlepoint', double: 'doublepoint', mix: 'mixpoint' };
        for (const kat of [...new Set(pl.map((p) => p.kat))]) {
            const idx = pl.map((p, i) => (p.kat === kat ? i : -1)).filter((i) => i >= 0);
            if (idx.some((i, n) => !fuld(i) && idx.slice(n + 1).some(fuld))) {
                fund.push({ niveau: 'fejl', tekst: `En tom ${KAT[kat].navn} står over en udfyldt — ved afbud er det de laveste kampe i kategorien, der tabes (§ 22).` });
            }
            const fyldte = idx.filter(fuld);
            for (let n = 1; n < fyldte.length; n++) {
                const o = fyldte[n - 1], u = fyldte[n];
                if (styrke(o) >= styrke(u)) continue;
                const tekst = `${pl[u].navn} (${styrke(u)} ${feltNavn[pl[u].felt]}) er stærkere end ${pl[o].navn} (${styrke(o)}).`;
                const med = pladser[o].concat(pladser[u]);
                if (bloed) {
                    fund.push({ niveau: 'advarsel', tekst: `${tekst} I ${ctx.bogstav}-rækken må der stilles op efter vurderet styrke (§ 15 stk. 4).` });
                } else if ((kat === 'S' || kat === 'D') && med.some((id) => S(id) && S(id).koen === 'K')) {
                    fund.push({ niveau: 'advarsel', tekst: `${tekst} En pige må placeres efter vurderet styrke i de åbne kampe (§ 15 stk. 3).` });
                } else if (ctx.alder === 'U11' && med.some((id) => S(id) && S(id).alder === 'U9')) {
                    fund.push({ niveau: 'advarsel', tekst: `${tekst} En U9-spiller på et U11-hold må placeres efter vurderet styrke (§ 15 stk. 3 c).` });
                } else {
                    fund.push({ niveau: 'fejl', tekst: `${tekst} Kampene stilles op efter de aktuelle point (§ 15 stk. 2).` });
                }
            }
        }

        // Manglende kategoripoint
        for (const felt of ['single', 'double', 'mix']) {
            const uden = new Set();
            pl.forEach((p, i) => { if (p.felt === felt) pladser[i].forEach((id) => { if (id && S(id) && typeof S(id)[felt] !== 'number') uden.add(id); }); });
            if (uden.size) fund.push({ niveau: 'advarsel', tekst: `${feltNavn[felt][0].toUpperCase()}${feltNavn[felt].slice(1)} mangler for ${[...uden].map(navn).join(', ')} — rækkefølgen kan ikke tjekkes helt.` });
        }
        if (ctx.format === '4plus3') fund.push({ niveau: 'info', tekst: `I 4+3 afgør ranglisten ${ctx.onsdag ? 'onsdag ' + ctx.onsdag : 'onsdag før spillerunden'}, hvem der må udtages til holdet (§ 15 stk. 7). Rækkefølgen i kampene følger de aktuelle point på kampdagen.` });

        const tomme = pl.filter((_, i) => !fuld(i)).length;
        if (tomme) fund.push({ niveau: 'info', tekst: `${tomme} ${tomme === 1 ? 'kamp er' : 'kampe er'} ikke besat. Kampe uden spillere tabes og noteres "Ikke fremmødt" (§ 22).` });

        return { ...hold, fund, tomme, lovlig: !fund.some((f) => f.niveau === 'fejl') };
    }

    // ---------- Blandede formater: Auto ----------

    /** Alle måder at vælge k indbyrdes forskellige (ingen fælles spiller) emner på. */
    function uafhaengige(emner, k) {
        const ud = [];
        (function gaa(start, valgt, maske) {
            if (valgt.length === k) { ud.push(valgt.slice()); return; }
            for (let i = start; i < emner.length; i++) {
                if (emner[i].maske & maske) continue;
                valgt.push(emner[i]);
                gaa(i + 1, valgt, maske | emner[i].maske);
                valgt.pop();
            }
        })(0, [], 0);
        return ud;
    }

    function autoBlandet(ctx, valg) {
        const B = BLANDET[ctx.format];
        const alle = [...new Set((valg.tilraadighed || []).map(String))].map((id) => ctx.spillere[id]).filter(Boolean);
        const intet = (grund) => ({ forslag: [], grund, afbrudt: false });
        if (alle.length < 2) return intet('Kryds mindst to spillere af, der kan spille.');
        const ukendt = alle.filter((s) => s.koen !== 'M' && s.koen !== 'K');
        if (ukendt.length) return intet(`Vælg Pige eller Dreng for ${ukendt.map((s) => s.navn).join(', ')} — Auto skal kende kønnet for at sætte holdet.`);
        for (const k of ['M', 'K']) {
            const n = alle.filter((s) => s.koen === k).length;
            if (n > B.maks[k]) return intet(`${n} ${k === 'M' ? 'drenge' : 'piger'} er krydset af — holdet må højst have ${B.maks[k]} pr. holdkamp (§ 7). Fjern krydset ved dem, der ikke skal med.`);
            const G = GRUND_KOEN[ctx.format][k];
            if (n > G && alle.some((s) => s.reserve && s.koen === k)) return intet(`Der er en reserve blandt ${k === 'M' ? 'drengene' : 'pigerne'} — så må holdet højst bruge ${G} ${k === 'M' ? 'drenge' : 'piger'} (§ 17), men ${n} er krydset af. Fjern krydset ved dem, der ikke skal med.`);
        }

        const N = alle.length;
        const pl = pladsListe(ctx.format);
        const kats = [...new Set(B.kampe)];
        // Rene doubler først, så kravet om en ren double (4+2) kan afvises tidligt
        if (B.renDouble) kats.sort((a, b) => (/^(HD|DD)$/.test(b) ? 1 : 0) - (/^(HD|DD)$/.test(a) ? 1 : 0));
        const klasseAf = {};
        B.klasser.forEach((g, n) => g.forEach((k) => { klasseAf[k] = 1 << n; }));
        const renBits = (klasseAf.HD || 0) | (klasseAf.DD || 0);

        // Muligheder pr. kategori: hvilke spillere der står på hvilke pladser, stærkeste øverst
        const SLOT = 1e9, MED = 1e7, JAEVN = 1e5;
        const muligheder = kats.map((kat) => {
            const K = KAT[kat];
            const passer = (s, g) => !g || s.koen === g;
            const emner = [];
            alle.forEach((a, i) => {
                if (K.saeder.length === 1) {
                    if (passer(a, K.saeder[0])) emner.push({ maske: 1 << i, idx: [i], ids: [String(a.id)], styrke: pt(a[K.felt]) });
                    return;
                }
                alle.forEach((b, j) => {
                    if (i === j || !passer(a, K.saeder[0]) || !passer(b, K.saeder[1])) return;
                    if (K.saeder[0] === K.saeder[1] && j < i) return;   // HD/DD/D: hvert par kun én gang
                    emner.push({ maske: (1 << i) | (1 << j), idx: [i, j], ids: [String(a.id), String(b.id)], styrke: pt(a[K.felt]) + pt(b[K.felt]) });
                });
            });
            const antal = B.kampe.filter((k) => k === kat).length;
            const liste = [];
            for (let k = Math.min(antal, emner.length); k >= 0; k--) {
                for (const saet of uafhaengige(emner, k)) {
                    saet.sort((x, y) => y.styrke - x.styrke);
                    liste.push({ saet, idx: saet.flatMap((e) => e.idx), vaerdi: saet.reduce((n, e) => n + e.styrke, 0) + SLOT * k, styrke: saet.reduce((n, e) => n + e.styrke, 0) });
                }
            }
            liste.sort((x, y) => y.vaerdi - x.vaerdi);
            return { kat, bit: klasseAf[kat], antal, saeder: K.saeder.length * antal, liste };
        });
        // Bedst mulige rest fra kategori n og frem (til afskæring)
        const restVaerdi = new Array(muligheder.length + 1).fill(0), restSaeder = new Array(muligheder.length + 1).fill(0);
        for (let n = muligheder.length - 1; n >= 0; n--) {
            restVaerdi[n] = restVaerdi[n + 1] + (muligheder[n].liste[0] ? muligheder[n].liste[0].vaerdi : 0);
            restSaeder[n] = restSaeder[n + 1] + muligheder[n].saeder;
        }

        const holdOk = new Map();
        const lovligtHold = (maske) => {
            if (!holdOk.has(maske)) {
                const ids = alle.filter((_, i) => maske & (1 << i)).map((s) => String(s.id));
                holdOk.set(maske, !tjekHold(ids, ctx).fund.some((f) => f.niveau === 'fejl'));
            }
            return holdOk.get(maske);
        };

        const LOFT = 1500000;
        let afbrudt = false;
        let laasMaske = 0;
        alle.forEach((s, i) => { if (s.skal) laasMaske |= 1 << i; });
        // Fordeling: de ekstra kampe går til dem, der har spillet mindst i sæsonen (w fra -1 til 1)
        const rater = alle.map((s) => pt(s.rate));
        const rMin = Math.min(...rater), rMax = Math.max(...rater);
        const w = rater.map((r) => (rMax > rMin ? 1 - 2 * (r - rMin) / (rMax - rMin) : 0));
        function soeg(mode) {
            const alleMed = mode > 0;
            const ekstra = mode === 2 ? JAEVN * B.maksKampe * N : 0;
            const antalKampe = new Array(N).fill(0), bits = new Array(N).fill(0);
            const valgt = [];
            let bedst = null, noder = 0;
            (function gaa(n, vaerdi, maske) {
                if (noder > LOFT) { afbrudt = true; return; }
                if (n === muligheder.length) {
                    if (!maske || (maske & laasMaske) !== laasMaske || !lovligtHold(maske)) return;
                    let v = vaerdi;
                    if (mode === 1) for (let i = 0; i < N; i++) v += antalKampe[i] ? MED - JAEVN * antalKampe[i] * antalKampe[i] : 0;
                    if (mode === 2) for (let i = 0; i < N; i++) v += antalKampe[i] ? MED + JAEVN * antalKampe[i] * w[i] : 0;
                    if (!bedst || v > bedst.v) bedst = { v, valgt: valgt.slice(), maske };
                    return;
                }
                let loft = vaerdi + restVaerdi[n];
                if (alleMed) {
                    let brugt = 0;
                    for (let i = 0; i < N; i++) if (antalKampe[i]) brugt++;
                    loft += MED * Math.min(N, brugt + restSaeder[n]) + ekstra;
                }
                if (bedst && loft <= bedst.v) return;
                const M = muligheder[n];
                for (const m of M.liste) {
                    if (bedst && vaerdi + m.vaerdi + restVaerdi[n + 1] + (alleMed ? MED * N + ekstra : 0) <= bedst.v) break;
                    let ok = true;
                    for (const i of m.idx) {
                        if (antalKampe[i] >= B.maksKampe || (bits[i] & M.bit)) { ok = false; break; }
                        if (B.renDouble && antalKampe[i] === 1 && !((bits[i] | M.bit) & renBits)) { ok = false; break; }
                    }
                    if (!ok) continue;
                    noder++;
                    let ny = maske;
                    for (const i of m.idx) { antalKampe[i]++; bits[i] |= M.bit; ny |= 1 << i; }
                    valgt.push(m);
                    gaa(n + 1, vaerdi + m.vaerdi, ny);
                    valgt.pop();
                    for (const i of m.idx) { antalKampe[i]--; bits[i] &= ~M.bit; }
                    if (noder > LOFT) { afbrudt = true; return; }
                }
            })(0, 0, 0);
            return bedst;
        }

        const tilOpsBlandet = (r) => {
            const ops = tomOpstilling(ctx.format);
            r.valgt.forEach((m, n) => {
                const pladsIdx = pl.map((p, i) => (p.kat === muligheder[n].kat ? i : -1)).filter((i) => i >= 0);
                m.saet.forEach((e, k) => { ops.pladser[pladsIdx[k]] = e.ids.slice(); });
            });
            return ops;
        };

        const forslag = [];
        const tilfoej = (type, titel, r) => {
            if (!r) return;
            const ops = tilOpsBlandet(r);
            const noegle = JSON.stringify(ops);
            const findes = forslag.find((f) => f.noegle === noegle);
            if (findes) { findes.typer.push(type); findes.titel += ` · ${titel}`; return; }
            if (!tjek(ops, ctx).lovlig) return;   // sikkerhedsnet: foreslå aldrig noget ulovligt
            const med = alle.filter((_, i) => r.maske & (1 << i));
            forslag.push({
                noegle, typer: [type], titel, ops,
                styrke: r.valgt.reduce((n, m) => n + m.styrke, 0),
                kampeSum: med.reduce((n, s) => n + pt(s.kampe), 0),
                spillere: med.map((s) => String(s.id))
            });
        };
        tilfoej('staerkest', 'Stærkest', soeg(0));
        tilfoej('ligelig', 'Alle spiller', soeg(1));
        if (ctx.fordeling && rMax > rMin) tilfoej('fordeling', 'Flest i kamp', soeg(2));

        if (!forslag.length) {
            const f = tjekHold(alle.map((s) => String(s.id)), ctx).fund.filter((x) => x.niveau === 'fejl');
            return { forslag: [], grund: `Der kan ikke stilles et lovligt hold med de valgte spillere.${f.length ? ' ' + f[0].tekst : ''}`, afbrudt };
        }
        return { forslag: forslag.map(({ noegle, ...rest }) => rest), grund: null, afbrudt };
    }

    /**
     * Kalenderfil (iCalendar) med holdkampe. Tiderne er dansk tid, som de står på badmintonplayer.dk.
     * begivenheder: [{ id, iso: 'YYYY-MM-DDTHH:MM' (eller kun dato), titel, sted, beskrivelse, minutter }]
     */
    function kalender(begivenheder, navn, nu) {
        const t = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
        // Linjer må højst være 75 oktetter — æ, ø og å fylder to, så der tælles i oktetter
        const okt = (c) => { const k = c.codePointAt(0); return k < 0x80 ? 1 : k < 0x800 ? 2 : k < 0x10000 ? 3 : 4; };
        const fold = (l) => {
            const ud = [];
            let linje = '', n = 0;
            for (const c of l) {
                const o = okt(c);
                if (n + o > 73) { ud.push(linje); linje = ' '; n = 1; }
                linje += c; n += o;
            }
            ud.push(linje);
            return ud.join('\r\n');
        };
        const to = (n) => String(n).padStart(2, '0');
        const lokal = (d) => `${d.getUTCFullYear()}${to(d.getUTCMonth() + 1)}${to(d.getUTCDate())}T${to(d.getUTCHours())}${to(d.getUTCMinutes())}00`;
        const stempel = (nu || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
        const linjer = [
            'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BadmintonApp.dk//Holdopstilling//DA', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
            `X-WR-CALNAME:${t(navn || 'Holdkampe')}`, 'X-WR-TIMEZONE:Europe/Copenhagen',
            'BEGIN:VTIMEZONE', 'TZID:Europe/Copenhagen',
            'BEGIN:STANDARD', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'END:STANDARD',
            'BEGIN:DAYLIGHT', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'END:DAYLIGHT',
            'END:VTIMEZONE'
        ];
        for (const b of begivenheder) {
            const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(b.iso || '');
            if (!m) continue;
            linjer.push('BEGIN:VEVENT', `UID:${t(b.id)}@opstilling.badmintonapp.dk`, `DTSTAMP:${stempel}`);
            if (m[4] == null) {
                const dag = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
                const naeste = new Date(dag.getTime() + 86400000);
                linjer.push(`DTSTART;VALUE=DATE:${lokal(dag).slice(0, 8)}`, `DTEND;VALUE=DATE:${lokal(naeste).slice(0, 8)}`);
            } else {
                const start = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
                const slut = new Date(start.getTime() + (b.minutter || 120) * 60000);
                linjer.push(`DTSTART;TZID=Europe/Copenhagen:${lokal(start)}`, `DTEND;TZID=Europe/Copenhagen:${lokal(slut)}`);
            }
            linjer.push(`SUMMARY:${t(b.titel)}`);
            if (b.sted) linjer.push(`LOCATION:${t(b.sted)}`);
            if (b.beskrivelse) linjer.push(`DESCRIPTION:${t(b.beskrivelse)}`);
            linjer.push('END:VEVENT');
        }
        linjer.push('END:VCALENDAR');
        return linjer.map(fold).join('\r\n') + '\r\n';
    }

    return {
        kalender,
        SKEMA_1, SKEMA_1A, GRUNDTAL, MAKS_SPILLERE, ANTAL_DOUBLER, TYPE_NAVN, BLANDET, GRUND_KOEN,
        laesRaekke, formatFor, normAlder, tomOpstilling, seddelOrden,
        erBlandet, pladsListe, hentPlads, saetPlads, fjernSpiller,
        ALDER_RANG, spillerStatus, laesIndsat, lovligEfterBogstav,
        brugte, tjekHold, tjek: tjekMedPladser, auto
    };
});
