// Ugeplanen: alle træningshold lagt ind efter ugedag og klokkeslæt, og hvilke
// hold der ligger oven i hinanden på samme bane. Bruges af Træningshold
// (traeningshold.js) og af siden til klubbens hjemmeside (hold-oversigt.js).
// Ren regning og HTML uden personer — testes i backend/tests/unit/ugeplan.test.js.
(function () {
    const UGEDAGE = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
    const GRUPPER = { ungdom: 'Ungdom', senior: 'Senior', motionist: 'Motionister' };
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const kl = (t) => String(t || '').slice(0, 5).replace(':', '.');

    /** "1–4", "1-2, 5" eller "bane 3" → [1, 2, 3, 4] · tom eller ulæselig tekst → null (banen kendes ikke) */
    function baner(tekst) {
        const ud = new Set();
        const t = String(tekst || '').replace(/[–—]/g, '-');
        for (const m of t.matchAll(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?/g)) {
            const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
            for (let n = Math.min(a, b); n <= Math.max(a, b) && ud.size < 60; n++) ud.add(n);
        }
        return ud.size ? [...ud].sort((x, y) => x - y) : null;
    }

    /** "1-3" → "bane 1–3", som ikke knækker over to linjer · "midterbanen" → uændret */
    const baneTekst = (tekst) => (/^[\d\s,–-]+$/.test(tekst)
        ? `bane\u00a0${String(tekst).trim().replace(/\s*[–-]\s*/g, '\u2060–\u2060')}` : String(tekst || ''));

    const stort = (t) => t.charAt(0).toUpperCase() + t.slice(1);

    // Holdets aflyste datoer på en ugedag: h.aflyst er datoer (hold-oversigt), h.aflyste er [{ dato }] (admin)
    const aflystPaa = (h, ugedag) => (h.aflyst || (h.aflyste || []).map((a) => a.dato))
        .filter((d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1 === ugedag);
    const MDR = ['jan.', 'feb.', 'marts', 'april', 'maj', 'juni', 'juli', 'aug.', 'sept.', 'okt.', 'nov.', 'dec.'];
    /** "Aflyst 4. jan. og 11. jan." · idag (ISO) giver "Aflyst i dag". Ingen → '' */
    function aflystTekst(datoer, idag) {
        const d = (datoer || []).map((x) => (x === idag ? 'i dag' : `${Number(x.slice(8))}. ${MDR[Number(x.slice(5, 7)) - 1]}`));
        return d.length ? `Aflyst ${d.length > 1 ? `${d.slice(0, -1).join(', ')} og ${d[d.length - 1]}` : d[0]}` : '';
    }

    /** Holdenes tider som én liste: [{ hold, id, gruppe, ugedag, fra, til, baner, start, slut, aflyst }] */
    function blokke(hold) {
        const ud = [];
        for (const h of hold || []) {
            for (const t of h.tider || []) {
                ud.push({ hold: h.navn, id: h.id, gruppe: h.gruppe, ugedag: Number(t.ugedag), fra: String(t.fra).slice(0, 5), til: String(t.til).slice(0, 5),
                    baner: t.baner || '', hal: t.hal || '', aflyst: aflystPaa(h, Number(t.ugedag)), start: h.saeson_start || '', slut: h.saeson_slut || '' });
            }
        }
        return ud.sort((a, b) => a.ugedag - b.ugedag || a.fra.localeCompare(b.fra) || a.hold.localeCompare(b.hold, 'da'));
    }

    /**
     * Hold, der ligger oven i hinanden: samme hal, samme ugedag, tider der overlapper,
     * sæsoner der overlapper, og mindst én fælles bane. To hold i samme hal på hver sine
     * baner er ikke et sammenfald. Kendes banen ikke på et af holdene,
     * er det ikke et sammenfald — de kan stå på hver sin bane.
     * → [{ a, b, ugedag, fra, til, baner: [n] }] (a og b er blokke)
     */
    function sammenfald(hold) {
        const b = blokke(hold);
        const ud = [];
        for (let i = 0; i < b.length; i++) {
            for (let j = i + 1; j < b.length; j++) {
                const x = b[i], y = b[j];
                if (x.ugedag !== y.ugedag || x.hal !== y.hal || (x.id != null && x.id === y.id)) continue;
                const fra = x.fra > y.fra ? x.fra : y.fra, til = x.til < y.til ? x.til : y.til;
                if (fra >= til) continue;
                if (x.start && y.start && (x.start > y.slut || y.start > x.slut)) continue;
                const bx = baner(x.baner), by = baner(y.baner);
                const faelles = bx && by ? bx.filter((n) => by.includes(n)) : [];
                if (faelles.length) ud.push({ a: x, b: y, ugedag: x.ugedag, fra, til, baner: faelles, hal: x.hal });
            }
        }
        return ud;
    }

    const banerTekst = (l) => (l.length === 1 ? `bane ${l[0]}` : `bane ${l.slice(0, -1).join(', ')} og ${l[l.length - 1]}`);
    // ── Tavlen til næste sæson (js/naeste-saeson.js) ──
    const overlap = (x, y) => {
        if (x.ugedag !== y.ugedag || (x.id != null && x.id === y.id)) return null;
        const fra = x.fra > y.fra ? x.fra : y.fra, til = x.til < y.til ? x.til : y.til;
        return fra < til ? { fra, til } : null;
    };

    /**
     * To hold i samme hal på samme tid. Strengere end sammenfald(): står banerne ikke
     * på begge hold, tæller det også, for så kan tavlen ikke se, at de deler hallen.
     * Står de på hver sine baner, er det ikke et sammenfald.
     * → [{ a, b, ugedag, fra, til, hal, baner: [n] }] (baner er tom, når de ikke kendes)
     */
    function halSammenfald(hold) {
        const b = blokke(hold);
        const ud = [];
        for (let i = 0; i < b.length; i++) {
            for (let j = i + 1; j < b.length; j++) {
                const x = b[i], y = b[j], o = overlap(x, y);
                if (!o || x.hal !== y.hal) continue;
                const bx = baner(x.baner), by = baner(y.baner);
                const faelles = bx && by ? bx.filter((n) => by.includes(n)) : [];
                if (bx && by && !faelles.length) continue;
                ud.push({ a: x, b: y, ugedag: x.ugedag, ...o, hal: x.hal, baner: faelles });
            }
        }
        return ud;
    }
    /** "U11 og U13 ligger begge i Hal 1 mandag 17.00–18.00" */
    const halSammenfaldTekst = (s) => `${s.a.hold} og ${s.b.hold} ligger ${s.hal ? `begge i ${s.hal}` : 'på samme tid'}${s.baner.length ? ` på ${banerTekst(s.baner)}` : ''} ${UGEDAGE[s.ugedag - 1].toLowerCase()} ${kl(s.fra)}–${kl(s.til)}`;

    // Holdets trænere som nøgler: brugere og medlemmer, ellers navnene i tekstfeltet
    function traenerNoegler(h) {
        const ider = [...(h.traenere || []).map((id) => `b${id}`), ...(h.medlemstraenere || []).map((id) => `m${id}`)];
        return ider.length ? ider : String(h.traener || '').split(/,|\s+og\s+/).map((n) => n.trim().toLowerCase()).filter(Boolean).map((n) => `n${n}`);
    }

    /**
     * En træner, der står på to hold på samme tid (uanset hal).
     * navne: Map fra nøgle ("b12" bruger, "m7" medlem) til navn.
     * → [{ a, b, ugedag, fra, til, traener }]
     */
    function traenerSammenfald(hold, navne) {
        const af = new Map((hold || []).map((h) => [h.id, traenerNoegler(h)]));
        const holdAf = new Map((hold || []).map((h) => [h.id, h]));
        // Navnet, som klubben har skrevet det på holdet ("Kladde Træner", ikke "kladde træner")
        const skrevet = (h, n) => String((h && h.traener) || '').split(/,|\s+og\s+/).map((t) => t.trim()).find((t) => t.toLowerCase() === n) || stort(n);
        const b = blokke(hold);
        const ud = [];
        for (let i = 0; i < b.length; i++) {
            for (let j = i + 1; j < b.length; j++) {
                const x = b[i], y = b[j], o = overlap(x, y);
                if (!o) continue;
                for (const n of (af.get(x.id) || []).filter((k) => (af.get(y.id) || []).includes(k))) {
                    ud.push({ a: x, b: y, ugedag: x.ugedag, ...o, traener: (navne && navne.get(n)) || (n[0] === 'n' ? skrevet(holdAf.get(x.id), n.slice(1)) : 'En træner') });
                }
            }
        }
        return ud;
    }
    /** "Anna står på både U11 og U13 mandag 17.00–18.00" */
    const traenerSammenfaldTekst = (s) => `${s.traener} står på både ${s.a.hold} og ${s.b.hold} ${UGEDAGE[s.ugedag - 1].toLowerCase()} ${kl(s.fra)}–${kl(s.til)}`;

    /** "U9 begyndere og U11 øvede ligger begge på bane 1 og 2 mandag 16.30–17.00" */
    const sammenfaldTekst = (s) => `${s.a.hold} og ${s.b.hold} ligger begge på ${banerTekst(s.baner)}${s.hal ? ` i ${s.hal}` : ''} ${UGEDAGE[s.ugedag - 1].toLowerCase()} ${kl(s.fra)}–${kl(s.til)}`;

    /**
     * Træningstider på en bane, hallen ikke har ("bane 6" i en hal med 5 baner).
     * haller: [{ navn, baner }]. Har klubben kun én hal, gælder den også tider uden hal.
     * → [{ blok, hal, mangler: [n] }]
     */
    function udenforHallen(hold, haller) {
        const liste = haller || [];
        const ud = [];
        for (const x of blokke(hold)) {
            const hal = liste.find((h) => h.navn === x.hal) || (!x.hal && liste.length === 1 ? liste[0] : null);
            const b = baner(x.baner);
            const mangler = hal && b ? b.filter((n) => n > hal.baner) : [];
            if (mangler.length) ud.push({ blok: x, hal, mangler });
        }
        return ud;
    }
    const udenforTekst = (u) => `${u.blok.hold} står på ${banerTekst(u.mangler)} ${UGEDAGE[u.blok.ugedag - 1].toLowerCase()} ${kl(u.blok.fra)}, men ${u.hal.navn} har kun ${u.hal.baner} ${u.hal.baner === 1 ? 'bane' : 'baner'}`;

    /** Ugeplanen som HTML: én kolonne pr. dag med træning. medBaner: false skjuler banerne, knap: true gør holdene klikbare (data-hold). */
    function html(hold, { medBaner = true, idag = '', knap = false } = {}) {
        const b = blokke(hold);
        if (!b.length) return '<p class="am-lille">Der er ingen træningstider endnu.</p>';
        const ramt = new Set(sammenfald(hold).flatMap((s) => [s.a, s.b]).map((x) => `${x.id}|${x.ugedag}|${x.fra}`));
        const grupper = [...new Set(b.map((x) => x.gruppe))].filter((g) => GRUPPER[g]);
        return `<div class="up">${UGEDAGE.map((navn, i) => {
            const dag = b.filter((x) => x.ugedag === i + 1);
            return dag.length ? `<section class="up-dag"><h3>${navn}</h3>${dag.map((x) => `
                <${knap ? `button type="button" data-hold="${esc(x.id)}"` : 'div'} class="up-blok up-blok--${esc(x.gruppe)}${ramt.has(`${x.id}|${x.ugedag}|${x.fra}`) ? ' up-blok--ramt' : ''}">
                    <span class="up-tid">${kl(x.fra)}–${kl(x.til)}</span>
                    <strong>${esc(x.hold)}</strong>
                    ${(medBaner && x.baner) || x.hal ? `<span class="up-bane">${esc([x.hal, medBaner && x.baner && (x.hal ? baneTekst(x.baner) : stort(baneTekst(x.baner)))].filter(Boolean).join(' · '))}</span>` : ''}
                    ${x.aflyst.length ? `<span class="up-aflyst">${aflystTekst(x.aflyst, idag)}</span>` : ''}
                </${knap ? 'button' : 'div'}>`).join('')}</section>` : '';
        }).join('')}</div>
        ${grupper.length > 1 ? `<p class="up-forklaring">${grupper.map((g) => `<span class="up-prik up-blok--${g}"></span>${GRUPPER[g]}`).join(' ')}</p>` : ''}`;
    }

    const dagMaaned = (s) => new Intl.DateTimeFormat('da-DK', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(s + 'T00:00:00Z'));
    /** Ferier de næste to måneder, som medlemmerne ser dem. fridage: [{ fra, til, navn }], idag: ISO */
    function ferier(fridage, idag) {
        const om60 = new Date(Date.parse(idag + 'T00:00:00Z') + 60 * 86400000).toISOString().slice(0, 10);
        const f = (fridage || []).filter((x) => x.til >= idag && x.fra <= om60);
        return f.length ? `<div class="ho-ferie">${f.map((x) => `<p><strong>Ingen træning ${dagMaaned(x.fra)}${x.til !== x.fra ? ` til ${dagMaaned(x.til)}` : ''}</strong>${x.navn ? ` (${esc(x.navn)})` : ''}</p>`).join('')}</div>` : '';
    }

    const Ugeplan = { baner, baneTekst, blokke, sammenfald, sammenfaldTekst, halSammenfald, halSammenfaldTekst, traenerSammenfald, traenerSammenfaldTekst, UGEDAGE, kl, udenforHallen, udenforTekst, aflystTekst, ferier, html };
    if (typeof module !== 'undefined' && module.exports) module.exports = Ugeplan;
    else window.Ugeplan = Ugeplan;
})();
