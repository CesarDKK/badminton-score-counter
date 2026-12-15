/**
 * Klubbens hold set fra en holdleder — til holdleder-siden.
 *
 * Regner på de samme rådata som statistikken (harvest.js): hold, kampe og
 * deltagelser. Her samles de pr. hold: hvilke kampe holdet har, hvem der har
 * spillet på det, og hvor mange holdkampe hver har haft.
 */

const holdNoegle = (aargang, hold) => `${aargang} ${hold}`;

/** "sø 25-10-2026 09:00" → "2026-10-25T09:00" (til sortering), ellers ''. */
function isoTid(tid) {
    const m = /(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(String(tid || ''));
    return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4] || '00'}:${m[5] || '00'}` : '';
}

/** Disciplinkoden efter nummeret: "1. HS" → HS. */
function disciplinKode(disciplin) {
    const m = /^\d+\.\s*([A-ZÆØÅ]+)/i.exec(String(disciplin || ''));
    return m ? m[1].toUpperCase() : '';
}

/**
 * Køn ud fra de kategorier, spilleren har spillet: DS/DD = pige, HS/HD = dreng.
 * Et "4 piger"-hold giver også piger. Single/Double uden køn og MD siger intet.
 */
function koenFra(koder, pigeHold) {
    const k = koder.has('DS') || koder.has('DD') || pigeHold;
    const m = koder.has('HS') || koder.has('HD');
    if (k && !m) return 'K';
    if (m && !k) return 'M';
    return null;
}

const erPigeRaekke = (raekke) => /\(\s*4\s*piger\s*\)/i.test(String(raekke || ''));

function byg(raw) {
    const hold = new Map();
    const hent = (aargang, navn) => {
        const n = holdNoegle(aargang, navn);
        if (!hold.has(n)) hold.set(n, { noegle: n, hold: navn, aargang, raekker: [], puljer: [], kampe: [], spillere: new Map() });
        return hold.get(n);
    };

    for (const h of raw.hold || []) {
        const x = hent(h.aargang, h.navn);
        if (h.raekke && !x.raekker.includes(h.raekke)) x.raekker.push(h.raekke);
        if (h.faellesskab) x.faellesskab = true;
        // Puljens numre — til et link til stillingen på badmintonplayer.dk
        if (/^\d+$/.test(String(h.leagueGroupID || '')) && !x.puljer.some((p) => p.gruppe === String(h.leagueGroupID))) {
            x.puljer.push({
                raekke: h.raekke || '', gruppe: String(h.leagueGroupID),
                aargang: /^\d+$/.test(String(h.ageGroupID || '')) ? String(h.ageGroupID) : '',
                region: /^\d+$/.test(String(h.regionID || '')) ? String(h.regionID) : ''
            });
        }
    }

    // Deltagelser pr. kamp — til "er kampen spillet" og antal discipliner
    const prKamp = new Map();
    for (const d of raw.deltagelser || []) {
        if (!prKamp.has(d.kampnr)) prKamp.set(d.kampnr, []);
        prKamp.get(d.kampnr).push(d);
    }

    for (const k of raw.kampe || []) {
        if (k.fejl) continue;
        // I en intern klubkamp hører kampen til begge hold
        const navne = k.side === 'begge' ? [k.hjemme, k.ude] : [k.hold];
        for (const navn of navne) {
            if (!navn) continue;
            const x = hent(k.aargang, navn);
            if (k.raekke && !x.raekker.includes(k.raekke)) x.raekker.push(k.raekke);
            const delt = (prKamp.get(k.kampnr) || []).filter((d) => d.hold === navn);
            const koder = delt.map((d) => String(d.disciplin || ''));
            const numre = (re) => new Set(koder.filter((c) => re.test(c)).map((c) => c.split('.')[0])).size;
            // Hvem spillede hvad — til sæsonfordelingen: { spillerId: ['1.S', '2.D'] }
            const deltagere = {};
            for (const d of delt) {
                const kode = String(d.disciplin || '').replace(/\s+/g, '');
                if (!deltagere[d.spillerId]) deltagere[d.spillerId] = [];
                if (kode && !deltagere[d.spillerId].includes(kode)) deltagere[d.spillerId].push(kode);
            }
            x.kampe.push({
                spillere: deltagere,
                nr: k.kampnr,
                tid: k.tid || '',
                iso: isoTid(k.tid),
                hjemme: k.hjemme || '',
                ude: k.ude || '',
                resultat: k.resultat || '',
                raekke: k.raekke || '',
                sted: k.sted || '',
                // Walkover: resultat uden holdseddel er også en spillet kamp
                spillet: delt.length > 0 || /\d/.test(k.resultat || ''),
                singler: numre(/^\d+\.\s*(S|HS|DS)\b/i),
                doubler: numre(/^\d+\.\s*(D|HD|DD)\b/i)
            });
        }
    }

    // Spillere: pr. hold og for hele klubben
    const alle = new Map();
    for (const d of raw.deltagelser || []) {
        const x = hent(d.aargang, d.hold);
        const kode = disciplinKode(d.disciplin);
        const iso = isoTid(d.tid);

        if (!x.spillere.has(d.spillerId)) x.spillere.set(d.spillerId, { id: d.spillerId, navn: d.navn, kampnumre: new Set(), sidst: '' });
        const s = x.spillere.get(d.spillerId);
        s.kampnumre.add(d.kampnr);
        if (iso > s.sidst) s.sidst = iso;

        if (!alle.has(d.spillerId)) alle.set(d.spillerId, { id: d.spillerId, navn: d.navn, aargange: new Set(), koder: new Set(), pigeHold: false, kampnumre: new Set() });
        const a = alle.get(d.spillerId);
        a.aargange.add(d.aargang);
        if (kode) a.koder.add(kode);
        if (erPigeRaekke(d.raekke)) a.pigeHold = true;
        a.kampnumre.add(d.kampnr);
    }

    const koen = new Map();
    for (const a of alle.values()) koen.set(a.id, koenFra(a.koder, a.pigeHold));

    return {
        klub: raw.klub,
        clubId: String(raw.clubId || ''),
        season: String(raw.season || ''),
        hentet: raw.hentet || null,
        hold: [...hold.values()].map((x) => ({
            noegle: x.noegle,
            hold: x.hold,
            aargang: x.aargang,
            faellesskab: !!x.faellesskab,
            raekker: x.raekker,
            puljer: x.puljer,
            kampe: x.kampe.sort((a, b) => a.iso.localeCompare(b.iso)),
            spillere: [...x.spillere.values()]
                .map((s) => ({ id: s.id, navn: s.navn, kampe: s.kampnumre.size, sidst: s.sidst, koen: koen.get(s.id) || null }))
                .sort((a, b) => b.kampe - a.kampe || a.navn.localeCompare(b.navn, 'da'))
        })),
        spillere: [...alle.values()]
            .map((a) => ({ id: a.id, navn: a.navn, aargange: [...a.aargange], koen: koen.get(a.id) || null, kampe: a.kampnumre.size }))
            .sort((a, b) => a.navn.localeCompare(b.navn, 'da'))
    };
}

module.exports = { byg, isoTid, disciplinKode, koenFra, holdNoegle };
