'use strict';
/**
 * Holdkampe som en kalenderfil (iCalendar), så holdets kalender kan abonneres på i
 * telefonen. Filen dannes af det, der allerede er hentet — et abonnement kan aldrig
 * sætte opslag hos badmintonplayer.dk i gang (routes/hold.js, klubbensHold).
 *
 * kalender() er ordret den samme som i opstilling/frontend/opstilling-regler.js, der
 * laver den fil, holdlederen selv henter. En test holder de to ens.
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

/**
 * bygKalender()s svar → begivenheder. Kun hold, modstander, tid, sted og resultat:
 * spillernes navne skal ikke ud i Google, Apple og Microsofts kalendere.
 * UID er den samme som i holdlederens egen fil, så en kamp, der flyttes, flytter med.
 */
function begivenheder(d, url) {
    return d.kampe.filter((k) => k.nr).map((k) => ({
        id: `${d.saeson}-${k.nr}`,
        iso: k.kl ? `${k.dag}T${k.kl}` : k.dag,
        titel: `${d.hold}: ${k.hjemme} – ${k.ude}${k.resultat ? ` (${k.resultat})` : ''}`,
        sted: k.sted,
        beskrivelse: `${k.raekke || d.raekke}\nHold og opstilling: ${url}\nTid og sted kan blive ændret — tjek på badmintonplayer.dk.`
    }));
}

/** Hvor tit kalenderen skal spørge igen (Apple og Outlook følger det, Google vælger selv). */
function abonnement(fil) {
    return fil.replace('METHOD:PUBLISH\r\n', 'METHOD:PUBLISH\r\nREFRESH-INTERVAL;VALUE=DURATION:PT6H\r\nX-PUBLISHED-TTL:PT6H\r\n');
}

module.exports = { kalender, begivenheder, abonnement };
