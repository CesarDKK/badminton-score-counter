// Holder kampdata friske for de hold, hvis forældre har et kalenderlink
// (scheduler.js, docs/hold-site.md).
//
// Forældrenes side må aldrig selv sætte opslag hos badmintonplayer.dk i gang, og
// før blev data kun hentet, når en holdleder åbnede siden. Her hentes de i stedet
// på faste tider — højst to gange i døgnet pr. klub, og kun mens holdene har kampe:
//   morgen: alle klubber med et aktivt link og kampe tilbage i sæsonen
//   aften:  kun klubber, hvor et af de delte hold har spillet i dag
// Stats-backenden kører én indsamling ad gangen og genbruger gamle holdsedler.

const STATS_URL = (process.env.STATS_URL || 'http://stats-backend:3002').replace(/\/+$/, '');

/** Skal klubbens kampe hentes? hold: stats-backendens hold · noegler: de hold, der har et link. */
function skalHentes(hold, noegler, idag, aften) {
    const dage = (hold || []).filter((h) => noegler.has(h.noegle))
        .flatMap((h) => (h.kampe || []).filter((k) => k && k.iso && !k.spillet).map((k) => String(k.iso).slice(0, 10)));
    if (aften) return dage.includes(idag);
    // Kampe uden resultat fra den sidste uge tæller med — resultatet kan være på vej
    const graense = new Date(new Date(idag + 'T12:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
    return dage.some((d) => d >= graense);
}

/** Rækkerne fra hold_kalenderlinks samlet pr. klub og sæson. */
function klubber(raekker) {
    const ud = new Map();
    for (const r of raekker) {
        const n = `${r.bp_klub}|${r.saeson}`;
        if (!ud.has(n)) ud.set(n, { id: String(r.bp_klub), navn: r.bp_navn || 'klub', saeson: String(r.saeson), noegler: new Set() });
        ud.get(n).noegler.add(r.hold_noegle);
    }
    return [...ud.values()];
}

async function kald(k, ekstra) {
    const qs = new URLSearchParams({ clubId: k.id, clubName: k.navn, season: k.saeson, ...ekstra });
    const svar = await fetch(`${STATS_URL}/api/opstilling/klub?${qs}`, {
        // egen "besøgende" pr. klub, så bremsen på nye indsamlinger tæller klubberne hver for sig
        headers: { Accept: 'application/json', 'CF-Connecting-IP': `fast-opdatering-${k.id}` },
        signal: AbortSignal.timeout(20000)
    });
    return { status: svar.status, json: await svar.json().catch(() => ({})) };
}

/** Sætter hentningerne i gang. → antal klubber, der blev bedt om */
async function opdater(raekker, idag, aften, spoerg = kald) {
    let antal = 0;
    for (const k of klubber(raekker)) {
        try {
            const nu = await spoerg(k, { passiv: '1' });
            if (nu.status !== 200 || !nu.json.data || !skalHentes(nu.json.data.hold, k.noegler, idag, aften)) continue;
            await spoerg(k, { aeldre: aften ? '3' : '8' });
            antal++;
        } catch (e) { console.error(`Kampdata for klub ${k.id} kunne ikke opdateres:`, e.message); }
    }
    return antal;
}

const FIND_LINKS = 'SELECT DISTINCT saeson, bp_klub, bp_navn, hold_noegle FROM hold_kalenderlinks WHERE udloeber >= NOW()';

module.exports = { skalHentes, klubber, opdater, FIND_LINKS };
