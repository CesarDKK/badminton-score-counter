/* Filen til klubbens regnskabsprogram: betalingerne i en periode som linjer til
 * programmets kassekladde. Ren logik uden DOM, så den kan testes i Node
 * (backend/tests/unit/regnskab-fil.test.js).
 *
 * Formaterne er programmernes egne eksempelfiler (hentet 2026-12-28):
 *   Dinero     "bilagsliste": semikolon, Windows-1252, DD-MM-ÅÅÅÅ, decimalkomma,
 *              indtægter med minus og pengekontoen som modkonto.
 *              https://dinero.dk/support/import-af-filer-dinero/
 *   e-conomic  læser enhver CSV, hvor man selv vælger kolonnerne: dato med
 *              bindestreg, beløb med to decimaler. Får samme fil som Dinero.
 *              https://www.e-conomic.dk/support/artikler/import-af-posteringer-via-csv-i-e-conomic
 *   Billy      komma, UTF-8, ni faste kolonner med debet og kredit.
 *              https://www.billy.dk/support/article/import-til-kassekladden/
 *
 * Navne kommer IKKE med til regnskabsprogrammet: teksten K-1041 er nok til at finde
 * betalingen under Betaling. Filen til Excel har navnene.
 */
(function (rod) {
    'use strict';

    const MAADER = { mobilepay: 'MobilePay', bank: 'Bank', kontant: 'Kontant', andet: 'Andet' };
    const dato = (iso) => iso.split('-').reverse().join('-');
    const beloeb = (n) => Number(n).toFixed(2).replace('.', ',');

    // Et felt med skilletegn i sættes i anførselstegn; = + - @ forrest er en formel i Excel
    const celle = (v, skil) => {
        const s = String(v == null ? '' : v);
        return s.includes(skil) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const tekstfelt = (s) => (/^[=+\-@\t]/.test(s) ? `'${s}` : s);
    const skriv = (raekker, skil) => raekker.map(r => r.map(v => celle(v, skil)).join(skil)).join('\r\n') + '\r\n';

    // Windows-1252, som Dineros eksempelfil: æøå og de almindelige tegn; resten bliver til ?
    const CP1252 = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };
    const tilCp1252 = (s) => Uint8Array.from([...s], c => {
        const k = c.codePointAt(0);
        return CP1252[c] || (k < 0x80 || (k >= 0xA0 && k <= 0xFF) ? k : 0x3F);
    });

    const posttekst = (p) => `${p.beloeb < 0 ? 'Tilbagebetalt' : 'Betaling'} ${p.tekst} ${p.hold_navn} ${p.saeson}`;

    /**
     * poster: [{ dato, beloeb, maade, tekst, navn, hold_navn, saeson }]
     * konti:  { indtaegt, mobilepay, bank, kontant } — tomme felter står tomme i filen
     * bilag:  nummeret på den første linje; de næste følger efter
     * → { indhold (tekst eller bytes), type }
     */
    function lav(program, poster, konti, bilag) {
        const k = konti || {};
        const nr = (i) => Number(bilag || 1) + i;
        if (program === 'excel') {
            const r = poster.map(p => [dato(p.dato), beloeb(p.beloeb), MAADER[p.maade] || '', p.tekst, tekstfelt(p.navn), tekstfelt(p.hold_navn), p.saeson]);
            return { indhold: '\uFEFF' + skriv([['Dato', 'Beløb', 'Betalt med', 'Betalingstekst', 'Medlem', 'Hold', 'Sæson'], ...r], ';'), type: 'text/csv;charset=utf-8' };
        }
        if (program === 'billy') {
            const r = poster.map((p, i) => ['F', nr(i), dato(p.dato), posttekst(p), k.indtaegt, '',
                p.beloeb < 0 ? -p.beloeb : '', p.beloeb < 0 ? '' : p.beloeb, k[p.maade]]);
            return { indhold: skriv([['Type', 'Bilag nr.', 'Dato', 'Tekst', 'Konto nr.', 'Momskode', 'Debet', 'Kredit', 'Modkonto nr.'], ...r], ','), type: 'text/csv;charset=utf-8' };
        }
        // Dinero og e-conomic: en indtægt er minus på indtægtskontoen
        const r = poster.map((p, i) => [nr(i), dato(p.dato), posttekst(p), k.indtaegt, beloeb(-p.beloeb), k[p.maade]]);
        return { indhold: tilCp1252(skriv([['Bilag nr.', 'Dato', 'Tekst', 'Konto', 'Beløb', 'Modkonto'], ...r], ';')), type: 'text/csv;charset=windows-1252' };
    }

    // De perioder, kassereren kan vælge → { fra, til }
    function periode(valg, idag) {
        const [aar, md] = idag.split('-').map(Number);
        const iso = (a, m, d) => new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10);
        if (valg === 'denne') return { fra: iso(aar, md, 1), til: iso(aar, md + 1, 0) };
        if (valg === 'sidste') return { fra: iso(aar, md - 1, 1), til: iso(aar, md, 0) };
        if (valg === 'sidsteaar') return { fra: `${aar - 1}-01-01`, til: `${aar - 1}-12-31` };
        return { fra: `${aar}-01-01`, til: `${aar}-12-31` };
    }

    const ud = { lav, periode };
    if (typeof module === 'object' && module.exports) module.exports = ud;
    else rod.RegnskabFil = ud;
})(typeof window !== 'undefined' ? window : globalThis);
