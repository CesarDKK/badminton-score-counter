/**
 * Baneforbrug pr. ugedag og time (admin → Kamphistorik → Baneforbrug), fx til en
 * ansøgning om haltid. Ren logik uden database.
 *
 * Kilden er de kampe, der er talt eller tastet på banerne: kamphistorikken
 * (enkelte kampe og holdkampe) og turneringskampene. Træning uden en kamp på
 * tabletten er ikke med — det siger siden også.
 */
const MAKS_MIN = 150;   // en bane, der er glemt, må ikke fylde en hel aften
const DAG = 86400000;

const _dele = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Copenhagen', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});
/** Et tidspunkt → dansk dato og minutter siden midnat */
function dansk(ms) {
    const p = {};
    for (const d of _dele.formatToParts(new Date(ms))) p[d.type] = d.value;
    return { dato: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
/** 'YYYY-MM-DD' → 1 (mandag) … 7 (søndag) */
const ugedag = (dato) => ((new Date(`${dato}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** "MM:SS" fra historikken → minutter, ellers 0 */
function varighedMin(t) {
    const m = /^(\d{1,3}):(\d{2})$/.exec(String(t || ''));
    return m ? Number(m[1]) + Number(m[2]) / 60 : 0;
}

/** kampe: [{ bane, fra, til }] (ms). Halvbane 3B (103) er samme gulv som bane 3. */
function beregnBaneforbrug(kampe, fraDato, tilDato) {
    const pr = new Map();   // "dato|bane" → [[fraMin, tilMin]]
    const antal = new Map();
    for (const k of kampe) {
        const min = (k.til - k.fra) / 60000;
        if (!(min >= 1) || !Number.isFinite(min)) continue;
        const slut = dansk(k.til);
        const laengde = Math.min(min, MAKS_MIN);
        if (slut.dato < fraDato || slut.dato > tilDato) continue;
        const bane = Number(k.bane) > 100 ? Number(k.bane) - 100 : Number(k.bane);
        const n = `${slut.dato}|${bane}`;
        if (!pr.has(n)) pr.set(n, []);
        // En kamp over midnat tælles på den dag, den slutter
        pr.get(n).push([Math.max(0, slut.min - laengde), slut.min]);
        antal.set(slut.dato, (antal.get(slut.dato) || 0) + 1);
    }

    const timer = Array.from({ length: 8 }, () => new Array(24).fill(0));   // [ugedag][time] = baneminutter
    const dage = new Map();
    for (const [n, l] of pr) {
        const [dato, bane] = n.split('|');
        // Samme bane kan kun være i brug én gang ad gangen (og en kamp kan stå to steder)
        l.sort((a, b) => a[0] - b[0]);
        const samlet = [];
        for (const [a, b] of l) {
            const s = samlet[samlet.length - 1];
            if (s && a <= s[1]) s[1] = Math.max(s[1], b); else samlet.push([a, b]);
        }
        const d = dage.get(dato) || { dato, minutter: 0, fra: 1440, til: 0, baner: new Set() };
        d.baner.add(bane);
        for (const [a, b] of samlet) {
            d.minutter += b - a; d.fra = Math.min(d.fra, a); d.til = Math.max(d.til, b);
            for (let t = Math.floor(a / 60); t < 24 && t * 60 < b; t++) timer[ugedag(dato)][t] += Math.min(b, (t + 1) * 60) - Math.max(a, t * 60);
        }
        dage.set(dato, d);
    }

    // Hvor mange mandage, tirsdage … er der i perioden (også dem uden kampe)
    const dageAfSlags = new Array(8).fill(0);
    for (let t = Date.parse(`${fraDato}T12:00:00Z`); t <= Date.parse(`${tilDato}T12:00:00Z`); t += DAG) dageAfSlags[ugedag(new Date(t).toISOString().slice(0, 10))]++;

    const r1 = (x) => Math.round(x * 10) / 10;
    return {
        fra: fraDato, til: tilDato,
        kampe: [...antal.values()].reduce((a, b) => a + b, 0),
        banetimer: r1([...dage.values()].reduce((a, d) => a + d.minutter, 0) / 60),
        // Baner i brug i gennemsnit i den time på den ugedag
        ugedage: [1, 2, 3, 4, 5, 6, 7].map((u) => ({
            ugedag: u, dage: dageAfSlags[u], banetimer: r1(timer[u].reduce((a, b) => a + b, 0) / 60),
            timer: timer[u].map((m) => (dageAfSlags[u] ? r1(m / 60 / dageAfSlags[u]) : 0))
        })),
        dage: [...dage.values()].sort((a, b) => (a.dato < b.dato ? 1 : -1)).map((d) => ({
            dato: d.dato, kampe: antal.get(d.dato), baner: d.baner.size, banetimer: r1(d.minutter / 60), fra: Math.round(d.fra), til: Math.round(d.til)
        }))
    };
}

/** ?fra=&til= → { fra, til } eller { error }. Uden datoer: de seneste 90 dage. */
function tolkPeriode(q, nu = Date.now()) {
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`));
    const til = q && q.til ? String(q.til) : dansk(nu).dato;
    const fra = q && q.fra ? String(q.fra) : dansk(nu - 89 * DAG).dato;
    if (!ok(fra) || !ok(til)) return { error: 'Datoen er ikke gyldig' };
    if (fra > til) return { error: 'Fra-datoen skal ligge før til-datoen' };
    if (Date.parse(til) - Date.parse(fra) > 731 * DAG) return { error: 'Vælg højst to år ad gangen' };
    return { fra, til };
}

module.exports = { beregnBaneforbrug, tolkPeriode, varighedMin, MAKS_MIN };
