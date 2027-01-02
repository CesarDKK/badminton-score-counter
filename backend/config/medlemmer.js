// Medlemmer (klubstyring): regler og tolkning uden database, så de kan testes
// for sig. Ruterne står i routes/medlemmer.js.

// udefra: personen er ikke medlem, men gør noget i klubben (fx en træner udefra)
const TYPER = ['ungdom', 'senior', 'motionist', 'passiv', 'udefra'];
const TYPE_NAVN = { ungdom: 'Ungdom', senior: 'Senior', motionist: 'Motionist', passiv: 'Passiv', udefra: 'Ikke medlem' };
const MAKS_IMPORT = 2000;

const tekst = (v, maks) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks);
const erDato = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
    && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

// "03-05-2015", "3/5/2015", "03.05.15", "2015-05-03" → "2015-05-03". Tom → null.
// Ukendt form → undefined (så den kan meldes som fejl). To-cifrede år: 00-idag er
// 2000-tallet, resten 1900-tallet.
// Et klokkeslæt efter datoen ("2015-05-03 00:00:00") ses bort fra.
function tolkDato(v, iAar = new Date().getFullYear()) {
    const s = tekst(v, 40).replace(/[T ,]+\d{1,2}[:.]\d{2}([:.]\d{2}(\.\d+)?)?( ?Z|[+-]\d{2}:?\d{2})?$/i, '');
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    let aar, md, dag;
    if (m) { [aar, md, dag] = [m[1], m[2], m[3]]; } else {
        m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
        if (!m) return undefined;
        [dag, md, aar] = [m[1], m[2], m[3]];
        if (aar.length === 2) aar = String((Number(aar) <= iAar % 100 ? 2000 : 1900) + Number(aar));
    }
    const iso = `${aar}-${String(md).padStart(2, '0')}-${String(dag).padStart(2, '0')}`;
    return erDato(iso) ? iso : undefined;
}

const MAANEDER = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

// Indmeldelsen i en fil: en dato, eller det mindre, systemer og regneark kan have.
//   "2015" → 1. januar 2015      "08-2015", "august 2015" → 1. august 2015
//   "12", "12 år" → så mange år før i dag      "42217" → Excels dagtal
// → { dato, slags: 'dato'|'maaned'|'aar'|'antal' }, null (tom) eller undefined (kan ikke læses)
function tolkIndmeldt(v, idag) {
    const s = tekst(v, 40).toLowerCase();
    if (!s || /^0+([-/.]0+)*( .*)?$/.test(s) || s === '-') return null;   // tom, 0 og 00-00-0000
    const iAar = Number(idag.slice(0, 4));
    const ud = (dato, slags) => (erDato(dato) && dato >= '1901-01-01' && dato <= `${iAar + 1}${idag.slice(4).replace('02-29', '02-28')}` ? { dato, slags } : undefined);
    const to = (n) => String(n).padStart(2, '0');
    let m;
    if (/^\d{4}$/.test(s)) return ud(`${s}-01-01`, 'aar');
    if ((m = s.match(/^(\d{1,2})([.,]\d+)?( ?år)?$/))) {
        return Number(m[1]) ? ud(`${iAar - Number(m[1])}${idag.slice(4).replace('02-29', '02-28')}`, 'antal') : null;
    }
    if (/^\d{5}$/.test(s)) return ud(new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10), 'dato');
    if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return ud(`${m[2]}-${to(m[1])}-01`, 'maaned');
    if ((m = s.match(/^(?:(\d{1,2})\.? )?([a-zæøå]{3,9})\.? (\d{4})$/))) {
        const md = MAANEDER.indexOf(m[2].slice(0, 3)) + 1;
        return md ? ud(`${m[3]}-${to(md)}-${to(m[1] || 1)}`, m[1] ? 'dato' : 'maaned') : undefined;
    }
    const d = tolkDato(s, iAar);
    return d ? ud(d, 'dato') : undefined;
}

// Sæsonen går fra 1. juli til 30. juni. "2026-12-27" → 2026 (sæsonen 2026/27).
function saesonStart(idag) {
    const [aar, md] = idag.split('-').map(Number);
    return md >= 7 ? aar : aar - 1;
}

// Aldersgruppen i ungdomsbadminton: U9, U11 … U19, ellers Senior. En spiller er
// U11 i den sæson, hvor spilleren ikke er fyldt 11 år før 1. januar i sæsonen —
// altså afgør fødselsåret alene: sæsonen 2026/27 → født 2016 eller senere er U11.
// Uden fødselsdato kendes gruppen ikke ('').
function aldersgruppe(foedselsdato, idag) {
    if (!foedselsdato) return '';
    const alderVedNytaar = saesonStart(idag) + 1 - Number(foedselsdato.slice(0, 4));
    for (const u of [9, 11, 13, 15, 17, 19]) if (alderVedNytaar <= u) return `U${u}`;
    return 'Senior';
}

const erUngdom = (foedselsdato, idag) => /^U/.test(aldersgruppe(foedselsdato, idag));

function tolkType(v) {
    const s = tekst(v, 30).toLowerCase();
    if (!s) return '';
    if (TYPER.includes(s)) return s;
    if (/^ung|^junior|^barn|^børn/.test(s)) return 'ungdom';
    if (/^motion/.test(s)) return 'motionist';
    if (/^passiv|^støtte/.test(s)) return 'passiv';
    if (/^senior|^voksen/.test(s)) return 'senior';
    if (/^ikke[- ]?medlem|^ekstern/.test(s)) return 'udefra';
    return '';
}

// "Træner, Holdleder" i en fil → ['traener', 'holdleder']. Andet ses bort fra
const rollerFraTekst = (v) => [['traener', /træner|traener|coach/i], ['holdleder', /holdleder/i], ['holdadmin', /holdadmin|fordeler spillere/i], ['bestyrelse', /bestyrelse|udvalg|formand|kasserer/i], ['frivillig', /frivillig/i],
    ['hjaelper', /hjælper|hjaelper/i], ['loennet', /får løn|(^|[^u])lønnet/i]]
    .filter(([, re]) => re.test(tekst(v, 200))).map(([r]) => r);

function tolkKoen(v) {
    const s = tekst(v, 20).toLowerCase();
    if (/^(k|kvinde|pige|f|female|dame)$/.test(s)) return 'k';
    if (/^(m|mand|dreng|male|herre)$/.test(s)) return 'm';
    return '';
}

const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Felterne fra et kald eller en importeret række → { value } klar til databasen,
// eller { error }. idag: "ÅÅÅÅ-MM-DD" (dansk dato), bruges til typen. Uden indmeldelsesdato
// er indmeldt null: den må ikke gættes, for medlemstallene regner med den (config/medlemstal.js).
function normaliserMedlem(ind, idag) {
    const b = ind || {};
    let fornavn = tekst(b.fornavn, 80);
    let efternavn = tekst(b.efternavn, 80);
    // Kun ét navnefelt (som i mange eksporter): sidste ord er efternavnet
    if (!fornavn && b.navn) {
        const dele = tekst(b.navn, 160).split(' ');
        efternavn = dele.length > 1 ? dele.pop() : '';
        fornavn = dele.join(' ').slice(0, 80);
    }
    if (!fornavn) return { error: 'Fornavn mangler' };

    const foedt = tolkDato(b.foedselsdato);
    if (foedt === undefined) return { error: `Fødselsdatoen "${tekst(b.foedselsdato, 30)}" kan ikke læses (brug dd-mm-åååå)` };
    if (foedt && (foedt > idag || foedt < '1900-01-01')) return { error: 'Fødselsdatoen er ikke en rigtig dato' };
    const indmeldt = tolkDato(b.indmeldt);
    if (indmeldt === undefined) return { error: 'Indmeldelsesdatoen kan ikke læses (brug dd-mm-åååå)' };
    // Kun fra en fil (fx vores egen "Gem som fil"): siden melder ud med sin egen knap
    const udmeldt = tolkDato(b.udmeldt);
    if (udmeldt === undefined) return { error: 'Udmeldelsesdatoen kan ikke læses (brug dd-mm-åååå)' };

    const mail = tekst(b.mail, 150).toLowerCase();
    if (mail && !MAIL.test(mail)) return { error: `Mailadressen "${mail}" er ikke gyldig` };

    const type = tolkType(b.type) || (foedt && erUngdom(foedt, idag) ? 'ungdom' : 'senior');
    const bp = tekst(b.bp_spiller_id, 9);
    if (bp && !/^\d{1,9}$/.test(bp)) return { error: 'Spiller-id fra badmintonplayer.dk er kun tal' };

    return { value: {
        fornavn, efternavn, foedselsdato: foedt, koen: tolkKoen(b.koen), type, mail,
        telefon: tekst(b.telefon, 25), adresse: tekst(b.adresse, 150), postnr: tekst(b.postnr, 10),
        bynavn: tekst(b.bynavn != null ? b.bynavn : b.by, 80), indmeldt: indmeldt || null,
        udmeldt: udmeldt || null, bp_spiller_id: bp || null, note: tekst(b.note, 500)
    } };
}

// Forældre/værger: [{ navn, mail, telefon }] → gyldige (tomme rækker væk), højst 4
function normaliserKontakter(liste) {
    const ud = [];
    for (const k of Array.isArray(liste) ? liste : []) {
        const navn = tekst(k && k.navn, 120);
        const mail = tekst(k && k.mail, 150).toLowerCase();
        const telefon = tekst(k && k.telefon, 25);
        if (!navn && !mail && !telefon) continue;
        if (!navn) return { error: 'En forælder mangler et navn' };
        if (mail && !MAIL.test(mail)) return { error: `Mailadressen "${mail}" er ikke gyldig` };
        ud.push({ navn, mail, telefon });
    }
    if (ud.length > 4) return { error: 'En familie kan højst have fire forældre eller værger' };
    return { value: ud };
}

// ── Import fra fil ──────────────────────────────────────────────────────────

// Kolonnenavne, som de står i eksporter fra medlemssystemer og regneark
const KOLONNER = [
    ['fornavn', /^(fornavn|first ?name)$/],
    ['efternavn', /^(efternavn|last ?name|surname)$/],
    ['navn', /^(navn|name|fulde navn|medlem|medlemsnavn)$/],
    ['foedselsdato', /^(f(ø|oe?)dselsdato|f(ø|oe?)dselsdag|f(ø|oe?)dt|birthday|birth ?date|date of birth)$/],
    ['koen', /^(k(ø|oe?)n|gender|sex)$/],
    ['type', /^(type|medlemstype|kategori|medlemskab)$/],
    ['mail', /^(e-?mail|mail|e-?mailadresse|mailadresse)$/],
    ['telefon', /^(telefon|tlf\.?|mobil|mobilnummer|mobiltelefon|telefonnummer|phone|mobile)$/],
    ['adresse', /^(adresse|vej|gade|address)$/],
    ['postnr', /^(postnr\.?|postnummer|zip|zip ?code)$/],
    ['bynavn', /^(by|bynavn|city|postdistrikt)$/],
    ['indmeldt', /^((dato for )?(indmeldt|indmeldelse|indmelding)( ?(den|d\.|dato|pr\.?|år))?|indmeld(else|ing)s-?(dato|dag|år)|indmeldtdato|medlem (siden|fra)( (dato|år))?|medlemskab (siden|fra|start(et)?)|(antal )?år som medlem|(antal )?medlems-?år|medlem i( antal)? år|anciennitet|join(ed|ing)?( ?date)?|member since)$/],
    ['udmeldt', /^((dato for )?(udmeldt|udmeldelse|udmelding)( ?(den|d\.|dato|pr\.?))?|udmeld(else|ing)s-?(dato|dag)|udmeldtdato)$/],
    ['bp_spiller_id', /^(spiller-? ?id|badmintonplayer( id)?|badmintonplayer-id|bp-? ?id)$/],
    ['note', /^(note|noter|bem(æ|ae)rkning|kommentar)$/],
    ['roller', /^(roller?|funktion(er)?|opgaver?)$/],
    ['familie', /^(familie|familienavn|husstand)$/],
    ['f1navn', /^(for(æ|ae)lder( ?1)?( navn)?|v(æ|ae)rge( ?1)?( navn)?|mor|far|kontaktperson( navn)?)$/],
    ['f1mail', /^(for(æ|ae)lder( ?1)? (e-?mail|mail)|v(æ|ae)rge( ?1)? (e-?mail|mail)|kontaktperson (e-?mail|mail))$/],
    ['f1telefon', /^(for(æ|ae)lder( ?1)? (telefon|tlf\.?|mobil)|v(æ|ae)rge( ?1)? (telefon|tlf\.?|mobil)|kontaktperson (telefon|tlf\.?|mobil))$/],
    ['f2navn', /^(for(æ|ae)lder ?2( navn)?|v(æ|ae)rge ?2( navn)?)$/],
    ['f2mail', /^(for(æ|ae)lder ?2 (e-?mail|mail)|v(æ|ae)rge ?2 (e-?mail|mail))$/],
    ['f2telefon', /^(for(æ|ae)lder ?2 (telefon|tlf\.?|mobil)|v(æ|ae)rge ?2 (telefon|tlf\.?|mobil))$/],
];
// Kan være indmeldelsen, men også noget andet (fx da medlemmet blev oprettet i det gamle
// system). Bruges kun, når ingen kolonne passer bedre, og klubben kan vælge en anden.
const MAASKE_INDMELDT = /^(oprettet( ?(den|dato|d\.))?|oprettelsesdato|dato oprettet|start( ?dato)?|tilmeldt( ?(den|dato))?|tilmeldingsdato|registreret|registreringsdato|created( ?(at|date))?|start ?date)$/;
const FELT_NAVN = {
    fornavn: 'Fornavn', efternavn: 'Efternavn', navn: 'Navn', foedselsdato: 'Fødselsdato', koen: 'Køn', type: 'Type',
    mail: 'Mail', telefon: 'Telefon', adresse: 'Adresse', postnr: 'Postnr.', bynavn: 'By', indmeldt: 'Indmeldt', udmeldt: 'Udmeldt',
    bp_spiller_id: 'Spiller-id', note: 'Note', roller: 'Rolle',
    familie: 'Familie', f1navn: 'Forælder 1', f1mail: 'Forælder 1 mail', f1telefon: 'Forælder 1 telefon',
    f2navn: 'Forælder 2', f2mail: 'Forælder 2 mail', f2telefon: 'Forælder 2 telefon'
};

// ['Fornavn', 'E-mail', 'Skostørrelse'] → { felter: ['fornavn', 'mail', null], ukendte: ['Skostørrelse'], gaet }
// Hver felt bruges højst én gang (den første kolonne vinder). indmeldtNr: kolonnen, klubben
// selv har valgt som indmeldelsesdato (-1 = ingen). gaet: indmeldelsen er fundet på et
// navn, der kan betyde noget andet.
function genkendKolonner(kolonner, indmeldtNr) {
    const brugt = new Set();
    const navne = (kolonner || []).map(k => tekst(k, 60).toLowerCase().replace(/[_:]/g, ' ').replace(/\s+/g, ' ').trim());
    const felter = navne.map((n) => {
        const fundet = KOLONNER.find(([felt, re]) => !brugt.has(felt) && re.test(n));
        if (!fundet) return null;
        brugt.add(fundet[0]);
        return fundet[0];
    });
    let gaet = false;
    if (Number.isInteger(indmeldtNr)) {
        const foer = felter.indexOf('indmeldt');
        if (foer >= 0) felter[foer] = null;
        if (indmeldtNr >= 0 && indmeldtNr < felter.length && !felter[indmeldtNr]) felter[indmeldtNr] = 'indmeldt';
    } else if (!brugt.has('indmeldt')) {
        const nr = navne.findIndex((n, i) => !felter[i] && MAASKE_INDMELDT.test(n));
        if (nr >= 0) { felter[nr] = 'indmeldt'; gaet = true; }
    }
    return { felter, ukendte: (kolonner || []).filter((k, i) => !felter[i] && navne[i]).map(k => tekst(k, 60)), gaet };
}

const noegle = (m) => `${m.fornavn} ${m.efternavn}`.toLowerCase() + '|' + (m.foedselsdato || '');

// Hvilken familie en række hører til. To familier kan hedde det samme (Familien
// Jensen), så navnet alene samler ikke: det gør navnet sammen med den første
// forælder (mail, ellers navn). Uden kolonnen Familie samler forælderens mail.
// → { noegle, navn, mail, foraelder } eller null. noegle er kun til at samle rækker i filen.
function familieAf(familienavn, kontakter, efternavn) {
    const k = kontakter[0];
    const mail = k ? k.mail : '';
    const foraelder = k ? k.navn.toLowerCase() : '';
    const hvem = mail ? `mail:${mail}` : (foraelder ? `navn:${foraelder}` : '');
    if (familienavn) return { noegle: `f:${familienavn.toLowerCase()}|${hvem}`, navn: familienavn, mail, foraelder };
    if (mail) return { noegle: `mail:${mail}`, navn: `Familien ${efternavn || ''}`.trim().slice(0, 120), mail, foraelder };
    return null;
}

// Findes familien i forvejen? eksisterende: [{ id, navn, kontakter: [{ navn, mail }] }].
// En forælders mail er nok (en søskende i en senere fil). Ellers samme familienavn
// OG en forælder med samme navn. Passer flere, eller kun navnet: ingen — så
// oprettes en ny, hellere end at et barn får en anden families forældre.
function findFamilie(f, eksisterende) {
    let fundne = [];
    if (f.mail) fundne = eksisterende.filter(e => e.kontakter.some(k => k.mail && k.mail.toLowerCase() === f.mail));
    else if (f.foraelder) {
        fundne = eksisterende.filter(e => e.navn.toLowerCase() === f.navn.toLowerCase()
            && e.kontakter.some(k => k.navn.toLowerCase() === f.foraelder));
    }
    return fundne.length === 1 ? fundne[0].id : null;
}

// Vores egen "Gem som fil" sætter ' foran et felt, Excel ellers ville regne på
const udenApostrof = (v) => (typeof v === 'string' && /^'[=+\-@]/.test(v) ? v.slice(1) : v);

// Tolker en hel fil. findes: nøgler (se noegle) for dem, der allerede er medlemmer.
// → { felter, ukendte, klar: [{ medlem, familie, kontakter }], dubletter, fejl: [{ linje, tekst }],
//     indmeldt (se herunder), datoer: [{ noegle, indmeldt }] for dem, der allerede er medlemmer }
// indmeldtNr: se genkendKolonner. Kan indmeldelsen ikke læses, kommer medlemmet med uden dato.
// familie: se familieAf. linje: linjen i filen (tomme linjer tæller med, så
// nummeret passer med det, klubben ser i sit regneark).
function tolkImport({ kolonner, raekker, indmeldtNr }, idag, findes = new Set()) {
    const { felter, ukendte, gaet } = genkendKolonner(kolonner, indmeldtNr);
    if (!felter.includes('fornavn') && !felter.includes('navn')) {
        return { error: 'Filen mangler en kolonne med navn (Fornavn eller Navn) i første linje' };
    }
    if (!Array.isArray(raekker)) return { error: 'Filen har ingen rækker' };
    if (raekker.length > MAKS_IMPORT) return { error: `Højst ${MAKS_IMPORT} rækker ad gangen` };

    const klar = [];
    const fejl = [];
    const set = new Set(findes);
    let dubletter = 0;
    const datoer = [];
    const nr = felter.indexOf('indmeldt');
    // Kolonner, der kan være indmeldelsen: dem, vi ikke bruger, og som har mindst én dato eller et årstal
    const valg = felter.map((f, i) => ({ nr: i, navn: tekst((kolonner || [])[i], 60) })).filter(k => k.navn && (k.nr === nr || (!felter[k.nr]
        && raekker.some(r => { const d = Array.isArray(r) && tolkIndmeldt(r[k.nr], idag); return d && d.slags !== 'antal'; }))));
    const indmeldt = { nr, navn: nr >= 0 ? tekst(kolonner[nr], 60) : '', gaet, valg, med: 0, fra: null, til: null, aar: 0, antalAar: 0, uden: [] };
    raekker.forEach((r, i) => {
        if (!Array.isArray(r) || r.every(c => !tekst(c, 5))) return;   // tom linje
        const ind = {};
        felter.forEach((f, k) => { if (f) ind[f] = udenApostrof(r[k]); });
        const raa = tekst(ind.indmeldt, 40);
        let ind2 = tolkIndmeldt(raa, idag);
        const m = normaliserMedlem({ ...ind, indmeldt: '' }, idag);
        if (m.error) return fejl.push({ linje: i + 2, tekst: m.error });   // linje 1 er overskrifterne
        // Før fødslen eller efter udmeldelsen: en tastefejl, ikke en indmeldelse. Kun et årstal må gerne være fødselsåret
        const { foedselsdato: foedt, udmeldt } = m.value;
        if (ind2 && ((foedt && ind2.dato < (ind2.slags === 'dato' ? foedt : foedt.slice(0, 4))) || (udmeldt && ind2.dato > udmeldt))) ind2 = undefined;
        m.value.indmeldt = ind2 ? ind2.dato : null;
        const k = normaliserKontakter([
            { navn: ind.f1navn, mail: ind.f1mail, telefon: ind.f1telefon },
            { navn: ind.f2navn, mail: ind.f2mail, telefon: ind.f2telefon }
        ]);
        if (k.error) return fejl.push({ linje: i + 2, tekst: k.error });
        if (set.has(noegle(m.value))) {
            dubletter++;
            if (ind2 && findes.has(noegle(m.value))) datoer.push({ noegle: noegle(m.value), indmeldt: ind2.dato });
            return;
        }
        set.add(noegle(m.value));
        if (ind2) {
            indmeldt.med++;
            if (!indmeldt.fra || ind2.dato < indmeldt.fra) indmeldt.fra = ind2.dato;
            if (!indmeldt.til || ind2.dato > indmeldt.til) indmeldt.til = ind2.dato;
            if (ind2.slags === 'aar') indmeldt.aar++;
            if (ind2.slags === 'antal') indmeldt.antalAar++;
        } else {
            indmeldt.uden.push({ linje: i + 2, navn: `${m.value.fornavn} ${m.value.efternavn}`.trim(), tekst: ind2 === undefined ? `"${raa}" passer ikke som dato` : '' });
        }
        klar.push({ medlem: m.value, familie: familieAf(tekst(ind.familie, 120), k.value, m.value.efternavn), kontakter: k.value, roller: rollerFraTekst(ind.roller) });
    });
    // En række med familienavn, men uden forældre (fx kun skrevet ved det første
    // barn): hører til familien med det navn, hvis filen kun har én
    for (const r of klar) {
        if (!r.familie || !r.familie.noegle.endsWith('|')) continue;
        const samme = new Set(klar.filter(x => x.familie && x.familie.noegle.startsWith(r.familie.noegle) && x.familie.noegle !== r.familie.noegle)
            .map(x => x.familie.noegle));
        if (samme.size === 1) {
            const den = klar.find(x => x.familie && x.familie.noegle === [...samme][0]);
            r.familie = den.familie;
        }
    }
    // Står der stadig ingen forælder, er familienavnet alene ikke nok: to "Jensen" er
    // sjældent i familie, og en familie ser hinandens oplysninger på Min side. De
    // samles kun, når adressen eller telefonen også er den samme.
    klar.forEach((r, i) => {
        if (!r.familie || !r.familie.noegle.endsWith('|')) return;
        const adresse = String(r.medlem.adresse || '').toLowerCase().replace(/[^a-z0-9æøå]/g, '');
        const telefon = String(r.medlem.telefon || '').replace(/\D/g, '');
        r.familie = { ...r.familie, noegle: r.familie.noegle + (adresse ? `adr:${adresse}` : telefon ? `tlf:${telefon}` : `r:${i}`) };
    });
    return { felter, ukendte, klar, dubletter, fejl, indmeldt, datoer };
}

module.exports = {
    TYPER, TYPE_NAVN, FELT_NAVN, MAKS_IMPORT, tolkDato, tolkIndmeldt, saesonStart, aldersgruppe, tolkType, tolkKoen,
    normaliserMedlem, normaliserKontakter, genkendKolonner, tolkImport, noegle, familieAf, findFamilie
};
