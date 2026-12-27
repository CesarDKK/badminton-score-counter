/* Medlemmer: læs en fil (CSV) eller rækker kopieret fra et regneark til
 * { kolonner: [...], raekker: [[...]] }, og skriv listen ud som en fil igen.
 * Ren logik uden DOM, så den kan testes i Node (backend/tests/unit/medlemmer.test.js).
 */
(function (rod) {
    'use strict';

    // Skilletegnet er det, første linje har flest af: tab (kopieret fra Excel),
    // semikolon (dansk Excel) eller komma
    function skilletegn(linje) {
        const antal = (t) => linje.split(t).length - 1;
        return ['\t', ';', ','].reduce((bedst, t) => (antal(t) > antal(bedst) ? t : bedst), '\t');
    }

    // Felter i "…" må indeholde skilletegn, linjeskift og "" for et anførselstegn
    function laesTabel(tekst) {
        const t = String(tekst || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const skil = skilletegn(t.split('\n')[0] || '');
        const linjer = [];
        let felt = '', linje = [], iCitat = false;
        for (let i = 0; i < t.length; i++) {
            const c = t[i];
            if (iCitat) {
                if (c === '"' && t[i + 1] === '"') { felt += '"'; i++; }
                else if (c === '"') iCitat = false;
                else felt += c;
            } else if (c === '"' && felt === '') iCitat = true;
            else if (c === skil) { linje.push(felt); felt = ''; }
            else if (c === '\n') { linje.push(felt); linjer.push(linje); linje = []; felt = ''; }
            else felt += c;
        }
        if (felt !== '' || linje.length) { linje.push(felt); linjer.push(linje); }
        // Tomme linjer før overskrifterne og til sidst er væk; de tomme imellem bliver
        // stående, så linjenumrene i en fejl passer med regnearket
        const rene = linjer.map(l => l.map(f => f.trim()));
        const tom = (l) => !l.some(f => f);
        while (rene.length && tom(rene[0])) rene.shift();
        while (rene.length && tom(rene[rene.length - 1])) rene.pop();
        return { kolonner: rene[0] || [], raekker: rene.slice(1).map(l => (tom(l) ? [] : l)) };
    }

    // Filer fra dansk Excel er ofte ikke UTF-8: prøv UTF-8 først, ellers Windows-1252
    function laesBytes(buffer) {
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        } catch {
            return new TextDecoder('windows-1252').decode(buffer);
        }
    }

    // Et felt, der begynder med = + - @, ville Excel læse som en formel. Et
    // telefonnummer (+45 12 34 56 78) er ikke en formel og skal stå, som det er.
    function celle(v) {
        let s = String(v == null ? '' : v);
        if (/^[=+\-@\t]/.test(s) && !/^\+[\d ]+$/.test(s)) s = "'" + s;
        return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }

    // [['Fornavn', …], ['Alma', …]] → tekst til en fil, som Excel åbner rigtigt (semikolon og BOM)
    const skrivTabel = (raekker) => '\uFEFF' + raekker.map(r => r.map(celle).join(';')).join('\r\n') + '\r\n';

    const ud = { laesTabel, laesBytes, skrivTabel };
    if (typeof module === 'object' && module.exports) module.exports = ud;
    else rod.MedlemFil = ud;
})(typeof window !== 'undefined' ? window : globalThis);
