/* holdleder-siden — klientlogik.

   Forløb: klub → hold → trup (hvem kan) → opstilling (Auto eller i hånden).
   Reglerne ligger i opstilling-regler.js; her er kun visning og tilstand.
   Der gemmes intet på serveren: opstillingen ligger i adressen, så et link
   kan deles. */

(() => {
    'use strict';

    const R = window.OpstillingRegler;
    const $ = (id) => document.getElementById(id);
    const el = {
        form: $('soegForm'), klub: $('klub'), soegKnap: $('soegKnap'), besked: $('besked'),
        klubValg: $('klubValg'), klubliste: $('klubliste'),
        fremdrift: $('fremdrift'), fremdriftTekst: $('fremdriftTekst'), barFill: $('barFill'), fremdriftMeta: $('fremdriftMeta'),
        holdValg: $('holdValg'), klubNavn: $('klubNavn'), klubMeta: $('klubMeta'), holdliste: $('holdliste'),
        holdVisning: $('holdVisning'), tilbage: $('tilbage'), holdNavn: $('holdNavn'), holdMeta: $('holdMeta'),
        modelFelt: $('modelFelt'), model: $('model'), kamp: $('kamp'),
        trup: $('trup'), pointStatus: $('pointStatus'),
        tilfoejForm: $('tilfoejForm'), tilfoej: $('tilfoej'), klubSpillere: $('klubSpillere'), tilfoejNote: $('tilfoejNote'),
        antal: $('antal'), antalFelt: $('antalFelt'), mixKol: $('mixKol'), autoKnap: $('autoKnap'), autoNote: $('autoNote'), forslag: $('forslag'),
        rydKnap: $('rydKnap'), holdtal: $('holdtal'), pladser: $('pladser'), fund: $('fund'),
        indsaet: $('indsaet'), indsaetKnap: $('indsaetKnap'),
        kandidatKnap: $('kandidatKnap'), kandidatNote: $('kandidatNote'), kandidatHylster: $('kandidatHylster'), kandidater: $('kandidater'),
        kandidatFod: $('kandidatFod'), kandidatTilfoej: $('kandidatTilfoej'), kandidatAfvist: $('kandidatAfvist'),
        fordeling: $('fordeling'), fordelingNote: $('fordelingNote'),
        kampLinje: $('kampLinje'),
        kalKnap: $('kalKnap'), kalender: $('kalender'), kalTilbage: $('kalTilbage'), kalNavn: $('kalNavn'), kalMeta: $('kalMeta'),
        kalVis: $('kalVis'), kalHold: $('kalHold'), kalSpiller: $('kalSpiller'), kalFil: $('kalFil'), kalUdskriv: $('kalUdskriv'),
        kalIndhold: $('kalIndhold'), kalPanel: $('kalPanel'), kalBoks: $('kalBoks'),
        overblikKnap: $('overblikKnap'), overblik: $('overblik'), overblikTilbage: $('overblikTilbage'), overblikNavn: $('overblikNavn'),
        overblikMeta: $('overblikMeta'), periode: $('periode'), prioritet: $('prioritet'), overblikCsv: $('overblikCsv'),
        overblikUdskriv: $('overblikUdskriv'), overblikStatus: $('overblikStatus'), overblikIndhold: $('overblikIndhold'),
        seddel: $('seddel'), kopierTekst: $('kopierTekst'), udskriv: $('udskriv'), spilletBanner: $('spilletBanner'),
        kontakter: $('kontakter'), bruttoKnap: $('bruttoKnap'), brutto: $('brutto'), bruttoTilbage: $('bruttoTilbage'), bruttoNavn: $('bruttoNavn'),
        bruttoMeta: $('bruttoMeta'), bruttoAlder: $('bruttoAlder'), bruttoRunde: $('bruttoRunde'), bruttoLedige: $('bruttoLedige'), bruttoSoeg: $('bruttoSoeg'),
        bruttoStatus: $('bruttoStatus'), bruttoBar: $('bruttoBar'), bruttoIndhold: $('bruttoIndhold'), bruttoAfbud: $('bruttoAfbud'), bruttoForrige: $('bruttoForrige'),
        afbudDialog: $('afbudDialog'), afbudTitel: $('afbudTitel'), afbudListe: $('afbudListe'), afbudForm: $('afbudForm'), afbudFra: $('afbudFra'),
        afbudTil: $('afbudTil'), afbudNote: $('afbudNote'), afbudFejl: $('afbudFejl'), afbudLuk: $('afbudLuk'),
        delHold: $('delHold'),
        afbud: $('afbud'), holdstatus: $('holdstatus'), flereSpillere: $('flereSpillere'), spoergDialog: $('spoergDialog'), spoergTitel: $('spoergTitel'), spoergTekst: $('spoergTekst'), spoergJa: $('spoergJa'), spoergNej: $('spoergNej'), afbudBar: $('afbudBar'), fortrydKnap: $('fortrydKnap'), delNote: $('delNote'), husket: $('husket'), glem: $('glem'),
        opdatering: $('opdatering'), opdateringTekst: $('opdateringTekst'), opdateringFill: $('opdateringFill'),
        pointBar: $('pointBar'), overblikBar: $('overblikBar'), kandidatBar: $('kandidatBar'), overblikKalender: $('overblikKalender'),
        planKnap: $('planKnap'), kalenderKnap: $('kalenderKnap'), planHylster: $('planHylster'), plan: $('plan'), planNote: $('planNote'),
        modstanderPanel: $('modstanderPanel'), modstander: $('modstander'), modstanderSub: $('modstanderSub'),
        trupper: $('trupper'), obForbehold: $('obForbehold'),
        ledere: $('ledere'), lederValg: $('lederValg'), lederListe: $('lederListe'), lederFortryd: $('lederFortryd'), lederNote: $('lederNote'),
        gemlinje: $('gemlinje'), gemTekst: $('gemTekst'), konflikt: $('konflikt'),
        delPanel: $('delPanel'), delBoks: $('delBoks'),
        naeste: $('naeste'), historik: $('historik'), historikIndhold: $('historikIndhold'),
        reserveDialog: $('reserveDialog'), reserveTitel: $('reserveTitel'), reserveTekst: $('reserveTekst'), reserveListe: $('reserveListe'), reservePoint: $('reservePoint'), reserveLuk: $('reserveLuk'),
        hdKnap: $('hdKnap'), dannelse: $('dannelse'), hdTilbage: $('hdTilbage'), hdNavn: $('hdNavn'), hdMeta: $('hdMeta'), hdSaeson: $('hdSaeson'),
        hdAuto: $('hdAuto'), hdFortryd: $('hdFortryd'), hdStatus: $('hdStatus'), hdBar: $('hdBar'), hdNoter: $('hdNoter'), hdNytForm: $('hdNytForm'),
        hdRaekke: $('hdRaekke'), hdForeslaa: $('hdForeslaa'), hdNytFaelles: $('hdNytFaelles'), hdFraSaeson: $('hdFraSaeson'), hdHold: $('hdHold'), hdLedigeTitel: $('hdLedigeTitel'),
        hdAlder: $('hdAlder'), hdSoeg: $('hdSoeg'), hdVisUde: $('hdVisUde'), hdLedige: $('hdLedige'), hdEkstraForm: $('hdEkstraForm'), hdEkstra: $('hdEkstra'),
        hdUdgave: $('hdUdgave'), hdUdgaveNavn: $('hdUdgaveNavn'), hdUdgaveEtiket: $('hdUdgaveEtiket'), hdKopier: $('hdKopier'), hdSammenlign: $('hdSammenlign'),
        hdTyper: $('hdTyper'), hdUdskriv: $('hdUdskriv'), hdPrint: $('hdPrint'),
        hdMangler: $('hdMangler'), hdSammen: $('hdSammen'), hdValgBar: $('hdValgBar'), hdValgTekst: $('hdValgTekst'), hdSaml: $('hdSaml'), hdRydValg: $('hdRydValg')
    };

    // ── Tilstand ────────────────────────────────────────────────────────────
    let saeson = null;          // fx "2026"
    let klub = null;            // { id, navn }
    let data = null;            // svaret fra /api/opstilling/klub
    let hold = null;            // det valgte hold
    let raekke = null;          // R.laesRaekke(...) for holdet
    let format = null;          // '4spillere' | '4spillere8' | 'u9_3spillere' | '2plus2' | '4plus2' | '4plus2_u11' | '4plus3'
    let trup = [];              // [{ id, navn, kampe, sidst, koen, kan, profil, manuel, status }]
    let ops = null;             // { singler, doubler } — eller { pladser } i de blandede formater
    let forslag = [];
    let fane = 'trup';          // trup | hold | del | saeson
    const aabne = new Set();    // spillere, hvis detaljer ("Ret") er slået ud
    let hentGen = 0;            // svar fra en ældre hentning kasseres
    let pollTimer = null;
    let pointTimer = null;
    let fraUrl = null;          // tilstand fra adressen, bruges én gang når holdet er klar
    const profilCache = new Map();   // spillerId → profil, deles mellem holdvisning og overblik
    const forrigeSaeson = new Map();   // klubId → sidste sæsons klubdata (eller null)
    let kandidatGen = 0;
    let kandidatListe = [];
    const kandidatMap = new Map();     // alle fundne og indsatte spillere til det valgte hold
    let indsatHtml = '';               // HTML fra udklipsholderen — her står spillernes links
    let overblikAktiv = false;
    let kalenderAktiv = false;
    let standFra = new Set();   // krydset af, når ingen holdkamp er valgt
    let fraLokal = {};          // afkrydsningen pr. kamp i dette besøg, også før den er gemt
    let fraVedValg = '[]';      // afkrydsningen, som den var, da kampen blev valgt
    let standOps = {};          // opstillingen uden en holdkamp valgt: { s, d, o }, som den står i holdets stand
    let fortryd = null;         // { ops, format, efter, tekst } — det, "Ryd" lige har fjernet
    let antalValgt = false;     // har holdlederen selv valgt, hvor mange der skal spille?
    let overblikGen = 0;
    let overblikData = [];      // det viste overblik — bruges til CSV
    let beroert = false;        // holdlederen har ændret noget — først da gemmes holdet i browseren
    let aendring = null;        // { ind, ud, foer, foerOps, efter, grund } — de seneste ændringer af truppen
    let modGen = 0;
    let saedvanlig = null;      // spillerId → { noegle, kampe } for klubbens ungdomshold
    const tildelt = new Map();  // overblikket: spillerId → holdnøgle ('' = ikke på noget hold)
    let trupperAaben = false;

    // ── Husk i browseren ────────────────────────────────────────────────────
    // Kun på denne enhed: sidste klub, sidste stand pr. hold og den opstilling,
    // holdlederen har sat til en bestemt kamp. Intet af det sendes til serveren.
    const LAGER = 'opstilling.v1';
    const lager = {
        laes() { try { return JSON.parse(localStorage.getItem(LAGER)) || {}; } catch { return {}; } },
        skriv(f) { try { const d = this.laes(); f(d); localStorage.setItem(LAGER, JSON.stringify(d)); } catch { /* privat tilstand eller fuldt lager */ } },
        ryd() { try { localStorage.removeItem(LAGER); } catch { /* intet at rydde */ } }
    };
    const klubNoegle = () => `${klub.id}|${saeson}`;
    const lagerHold = (noegle) => (lager.laes().hold || {})[`${klubNoegle()}|${noegle}`] || null;

    // ── Gemt i klubben ──────────────────────────────────────────────────────
    // For klubbens egen klub hos badmintonplayer.dk gemmes holdets stand og
    // opstillingen til hver holdkamp i klubbens database (routes/hold.js), så
    // alle holdledere ser det samme. Andre klubber (fx en modstander, der er
    // slået op) huskes kun i browseren som før.
    let migInfo = null;         // svaret fra /api/hold/mig
    let server = null;          // { hold: { noegle: { stand, kampe, ledere } }, brugere, mig }
    let gemTimer = null;
    let aktivKamp = '';         // holdkampen, opstillingen på skærmen hører til
    let kampVedValg = '';       // kampen, som den så ud, da den blev valgt — uændret = intet at gemme
    let tvingKamp = false;
    let fletNote = '';          // en anden holdleders ændringer er lagt sammen med dine
    let sidsteQ = '';

    // ── Klubbens hjemmehal ──────────────────────────────────────────────────
    // "Hjemme" = kampen spilles i klubbens egen hal, ikke at holdet står først i kampprogrammet.
    // Samme regler som backend/config/holdOpstilling.js (halNoegle, findHaller, spillesHjemme).
    const halNoegle = (sted) => String(sted || '').toLowerCase().replace(/\s+\d+\s*-\s*\d+\s*$/, '').replace(/\s+/g, ' ').trim();
    let hallerFor = null, hallerFundet = [];
    function klubHaller() {
        const valgte = egen() && migInfo && Array.isArray(migInfo.haller) ? migInfo.haller : [];
        if (valgte.length) return valgte;
        if (hallerFor !== data) {
            const antal = new Map();
            for (const h of (data && data.hold) || []) for (const k of h.kampe) {
                const n = halNoegle(k.sted);
                if (!n || k.hjemme !== h.hold) continue;
                const x = antal.get(n) || { n: 0, navn: k.sted.replace(/\s+\d+\s*-\s*\d+\s*$/, '').trim() };
                x.n++; antal.set(n, x);
            }
            const bedst = [...antal.values()].sort((a, b) => b.n - a.n)[0];
            hallerFundet = bedst && bedst.n >= 2 ? [bedst.navn] : [];
            hallerFor = data;
        }
        return hallerFundet;
    }
    /** → { hjemme: spilles i egen hal, vaert: står som hjemmehold, maerke } */
    function kampSted(k, h) {
        const vaert = k.hjemme === h.hold;
        const n = halNoegle(k.sted);
        const egne = klubHaller().map(halNoegle);
        const hjemme = n && egne.length ? egne.includes(n) : vaert;
        return {
            hjemme, vaert, maerke: hjemme ? 'hjemme' : 'ude'
        };
    }

    const egen = () => !!(server && migInfo && migInfo.bpKlub && klub && String(klub.id) === String(migInfo.bpKlub.id));
    const sHold = (noegle) => (server.hold[noegle] = server.hold[noegle] || { stand: null, kampe: {}, ledere: [] });
    const sKamp = () => (egen() && hold && aktivKamp ? (server.hold[hold.noegle] || { kampe: {} }).kampe[aktivKamp] || null : null);

    async function hentGemte() {
        if (!migInfo || !migInfo.bpKlub || !klub || String(klub.id) !== String(migInfo.bpKlub.id)) { server = null; return; }
        try {
            const r = await api(`/api/hold/opstillinger?saeson=${encodeURIComponent(saeson)}`);
            if (r.status === 200 && r.json.hold) { server = r.json; laegKoeOver(); }
        } catch { /* behold det, vi har */ }
    }

    // ── Køen af det, der mangler at blive gemt (hold-hjaelp.js) ─────────────
    // Hver ændring lægges i kø med det samme, sammen med den udgave, den bygger på. Skift af
    // kamp eller hold, et langsomt net eller en lukket fane taber derfor ikke noget.
    // server.hold viser altid det nyeste, vi ved — også det, der er på vej.
    const HH = window.HoldHjaelp;
    const KOE_LAGER = 'opstilling.koe.v1';
    let igenTimer = null;
    const koe = HH.opretKoe({
        lager: {
            laes() { try { return JSON.parse(localStorage.getItem(KOE_LAGER)) || []; } catch { return []; } },
            skriv(p) { try { if (p.length) localStorage.setItem(KOE_LAGER, JSON.stringify(p)); else localStorage.removeItem(KOE_LAGER); } catch { /* privat tilstand */ } }
        },
        async send(p) {
            const body = JSON.stringify({ saeson: p.saeson, hold: p.hold, kampNr: p.kampNr, data: p.data, version: p.base.version, kampDag: p.kampDag, del: p.del });
            try {
                // keepalive: når også frem, hvis fanen lukkes lige efter (browseren tillader højst 64 kB)
                return await api('/api/hold/opstillinger', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 50000 });
            } catch { return null; }
        },
        gemt(p, m) {
            if (!server || p.klub !== klub.id || p.saeson !== saeson) return;
            const h = sHold(p.hold);
            const x = p.kampNr === '' ? h.stand : h.kampe[p.kampNr];
            if (x) Object.assign(x, { version: m.version, aendretAf: m.aendretAf, aendret: m.aendret }, m.kampDag !== undefined ? { kampDag: m.kampDag } : {}, m.delt !== undefined ? { delt: m.delt } : {});
            if (hold && hold.noegle === p.hold) tegnDel();
        },
        flettet(p) {
            if (!server || p.klub !== klub.id || p.saeson !== saeson) return;
            sHold(p.hold).stand = { ...(sHold(p.hold).stand || {}), q: p.data.q };
            if (hold && hold.noegle === p.hold) { fletNote = 'En anden holdleder har ændret truppen imens — begges ændringer er med.'; indlaesStand(p.data.q); }
        },
        aendret() { if (hold) tegnGem(); },
        igen(ms) { clearTimeout(igenTimer); igenTimer = setTimeout(() => koe.toem(), ms); }
    });
    const koeRaekke = (p) => {
        const h = server.hold[p.hold];
        if (!h) return null;
        if (p.kampNr === '') return h.stand ? { ...h.stand, data: { q: h.stand.q } } : null;
        return h.kampe[p.kampNr] || null;
    };
    /** Det hentede er klubbens udgave: læg det, der endnu ikke er gemt, ovenpå. */
    function laegKoeOver() {
        const mine = (p) => p.klub === klub.id && p.saeson === saeson && p.af === server.mig;
        koe.genoptag(koeRaekke, mine);
        for (const p of koe.alle().filter(mine)) {
            const h = sHold(p.hold);
            if (p.kampNr === '') h.stand = { version: 0, ...(h.stand || {}), q: p.data.q };
            else h.kampe[p.kampNr] = { version: 0, ...(h.kampe[p.kampNr] || {}), data: p.data };
        }
        if (koe.alle().length) koe.toem();
    }
    const konflikter = () => (hold && egen() ? koe.alle().filter((p) => p.konflikt && p.hold === hold.noegle && p.saeson === saeson) : []);

    /** Det gemte for et hold: { q, kampe: { nr: { fmt, ops, navne, …, status, af } } } — fra klubben eller fra browseren. */
    function gemtHold(noegle) {
        if (!egen()) return lagerHold(noegle);
        const h = server.hold[noegle];
        if (!h) return null;
        const kampe = {};
        for (const [nr, r] of Object.entries(h.kampe)) {
            if (r.data && r.data.ops && R.brugte(r.data.ops).length) kampe[nr] = { ...r.data, gemt: r.aendret, af: r.aendretAf };
        }
        return { q: h.stand ? h.stand.q : null, kampe };
    }

    /** "i dag kl. 10:42" eller "14-01 kl. 10:42" */
    function naar(iso) {
        const d = iso ? new Date(iso) : null;
        if (!d || Number.isNaN(d.getTime())) return '';
        const to = (n) => String(n).padStart(2, '0');
        const kl = `kl. ${to(d.getHours())}:${to(d.getMinutes())}`;
        return d.toDateString() === new Date().toDateString() ? `i dag ${kl}` : `${to(d.getDate())}-${to(d.getMonth() + 1)} ${kl}`;
    }

    const nf = new Intl.NumberFormat('da-DK');
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const vis = (node, synlig) => { node.hidden = !synlig; };
    /** Lille fremdriftsbjælke: vises mens noget hentes, og skjules når alt er hentet. */
    function bar(node, faerdig, total) {
        const i_gang = total > 0 && faerdig < total;
        node.hidden = !i_gang;
        node.firstElementChild.style.width = `${i_gang ? Math.max(3, Math.round((faerdig / total) * 100)) : 0}%`;
    }
    function hentFil(navn, indhold, type) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([indhold], { type }));
        a.download = navn;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    const filNavn = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9æøå]+/g, '-').replace(/^-|-$/g, '');
    const profilUrl = (id) => `https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#${encodeURIComponent(id)}`;

    function besked(tekst, erFejl) {
        el.besked.textContent = tekst || '';
        el.besked.classList.toggle('fejl', !!erFejl);
    }

    // Alle kald går gennem klubbens backend med klubbens login (routes/hold.js):
    // '/api/opstilling/klub' → '/api/hold/data/opstilling/klub'. Uden gyldigt
    // login sendes man til klubbens login-side.
    const TOKEN = (() => { try { return sessionStorage.getItem('authToken'); } catch { return null; } })();
    const tilLogin = () => { location.replace('../admin.html'); };
    async function api(sti, valg = {}) {
        const res = await fetch(sti.replace(/^\/api\/(?!hold\/)/, '/api/hold/data/'), {
            ...valg, headers: { ...(valg.headers || {}), ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) }
        });
        if (res.status === 401) { tilLogin(); return new Promise(() => {}); }
        let json = null;
        try { json = await res.json(); } catch { /* tomt svar */ }
        return { status: res.status, json: json || {} };
    }

    // ── Spillerens tal: det hentede, medmindre holdlederen har rettet det ────
    const tal = (s, felt) => {
        const m = s.manuel && s.manuel[felt];
        if (typeof m === 'number') return m;
        const v = s.profil ? s.profil[KILDE[felt]] : null;
        return typeof v === 'number' ? v : null;
    };
    const koen = (s) => (s.manuel && s.manuel.koen) || s.koen || null;
    const KILDE = { niveau: 'niveauStart', single: 'single', double: 'double', mix: 'mix' };
    const blandet = () => R.erBlandet(format);
    const talFelter = () => (blandet() ? ['niveau', 'single', 'double', 'mix'] : ['niveau', 'single', 'double']);

    function kontekst() {
        const spillere = {};
        const ft = fordelingTal();
        for (const s of trup) {
            const t = ft.tal.get(s.id) || {};
            spillere[s.id] = {
                over: t.over || 0, overSidst: !!t.overSidst, rate: t.rate || 0, skal: !!s.skal && s.kan,
                id: s.id, navn: s.navn,
                niveau: tal(s, 'niveau'), single: tal(s, 'single'), double: tal(s, 'double'), mix: tal(s, 'mix'),
                alder: s.profil ? s.profil.alder : null,
                bogstav: s.profil ? s.profil.bogstav : null,
                koen: koen(s), kampe: s.kampe || 0,
                reserve: !!s.reserve, reserveFor: s.reserve && s.reserve !== 'ja' ? s.reserve : null
            };
        }
        const ctx = {
            format, alder: raekke.alder, bogstav: raekke.bogstav, pigehold: raekke.pigehold,
            holdMax: raekke.holdMax, bedsteMax: raekke.bedsteMax, drengMax: raekke.drengMax, pigeMax: raekke.pigeMax, spillere,
            faellesMax: hold.faellesskab ? raekke.faellesMax : null,
            // Forslaget "Flest i kamp" giver først mening, når holdet har spillet
            fordeling: ft.kampe > 0
        };
        if (format === '4plus3') {
            const k = valgtKamp();
            if (k && k.iso) ctx.onsdag = onsdagFoer(k.iso);
            const h = hoejereHold();
            if (h) {
                ctx.hoejereHold = {
                    navn: h.hold,
                    spillere: h.spillere.map((x) => ({ ...(profilCache.get(x.id) || {}), navn: x.navn, koen: x.koen })).filter((x) => x.koen)
                };
            }
        }
        return ctx;
    }

    /** Onsdagen før kampen ("17-01-2027" for en søndag d. 21.) — § 15 stk. 7 a. */
    function onsdagFoer(iso) {
        const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
        do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() !== 3);
        const t = d.toISOString();
        return `${t.slice(8, 10)}-${t.slice(5, 7)}-${t.slice(0, 4)}`;
    }

    const holdNr = (h) => Number((/(\d+)\s*$/.exec(h.hold) || [])[1]) || 0;

    /** Klubbens nærmeste højere 4+3-hold i samme aldersgruppe (eller null). */
    function hoejereHold() {
        if (!hold || format !== '4plus3') return null;
        const mit = holdNr(hold);
        return data.hold.filter((h) => h.noegle !== hold.noegle && h.aargang === hold.aargang && holdRaekke(h).type === '4+3' && holdNr(h) < mit)
            .sort((a, b) => holdNr(b) - holdNr(a))[0] || null;
    }

    /** Holdets pointloft — for et holdfællesskab er det loftet i rækkens navn. */
    const loftFor = (h, r) => r.holdMax || (h.faellesskab ? r.faellesMax : null);

    // ── Adressen ────────────────────────────────────────────────────────────
    function laesUrl() { return laesQuery(location.search); }

    function laesQuery(soegning) {
        const q = new URLSearchParams(soegning);
        const liste = (n) => (q.get(n) || '').split('.').filter(Boolean);
        return {
            klubId: q.get('klub'), klubNavn: q.get('navn'), hold: q.get('hold'), model: q.get('m'), kamp: q.get('kamp'),
            ekstra: liste('t'), fra: liste('fra'),
            singler: q.has('s') ? q.get('s').split('.').map((x) => (x === '0' || !x ? null : x)) : null,
            doubler: q.has('d') ? q.get('d').split('.').map((p) => p.split('-').map((x) => (x === '0' || !x ? null : x))) : null,
            pladser: q.has('o') ? q.get('o').split('.').map((p) => p.split('-').map((x) => (x === '0' || !x ? null : x))) : null,
            manuel: liste('p').map((x) => x.split(':')), koen: liste('g').map((x) => x.split(':')),
            reserver: liste('r').map((x) => x.split(':')),
            vis: q.get('vis'), periode: q.get('periode'), prioritet: q.get('pri'),
            tildelt: q.get('tr'), uden: liste('ud'), soeg: q.get('soeg'),
            kalVis: q.get('kv'), kalHold: q.get('kh'), kalSpiller: q.get('ks'),
            ba: q.get('ba'), br: q.get('br'), bl: q.get('bl'), fane: q.get('f'), hs: q.get('hs'), hu: q.get('hu')
        };
    }

    function opsTilQuery(q, o) {
        if (o.pladser) q.set('o', o.pladser.map((p) => p.map((x) => x || '0').join('-')).join('.'));
        else {
            q.set('s', o.singler.map((x) => x || '0').join('.'));
            q.set('d', o.doubler.map((p) => `${p[0] || '0'}-${p[1] || '0'}`).join('.'));
        }
    }

    function skrivUrl() {
        const q = new URLSearchParams();
        if (klub) { q.set('klub', klub.id); q.set('navn', klub.navn); }
        if (hdAktiv) {
            q.set('vis', 'dannelse');
            if (hdSaeson && hdSaeson !== saeson) q.set('hs', hdSaeson);
            if (hdUdgave === 2) q.set('hu', '2');
        } else if (bruttoAktiv) {
            q.set('vis', 'brutto');
            if (el.bruttoAlder.value) q.set('ba', el.bruttoAlder.value);
            if (el.bruttoRunde.value) q.set('br', el.bruttoRunde.value);
            if (el.bruttoLedige.checked) q.set('bl', '1');
        } else if (kalenderAktiv) {
            q.set('vis', 'kalender');
            if (el.kalVis.value !== 'kommende') q.set('kv', el.kalVis.value);
            if (el.kalHold.value) q.set('kh', el.kalHold.value);
            if (el.kalSpiller.value.trim()) q.set('ks', el.kalSpiller.value.trim());
        } else if (overblikAktiv) {
            q.set('vis', 'overblik'); q.set('periode', el.periode.value); q.set('pri', el.prioritet.value);
            const pr = new Map(), uden = [];
            for (const [id, n] of tildelt) { if (!n) uden.push(id); else { if (!pr.has(n)) pr.set(n, []); pr.get(n).push(id); } }
            if (pr.size) q.set('tr', [...pr.entries()].map(([n, ids]) => `${n}:${ids.join('.')}`).join('~'));
            if (uden.length) q.set('ud', uden.join('.'));
        } else if (hold) {
            q.set('hold', hold.noegle);
            if (format === '4spillere' || format === '4spillere8') q.set('m', format === '4spillere' ? '2' : '4');
            if (el.kamp.value) q.set('kamp', el.kamp.value);
            const faste = new Set(hold.spillere.map((s) => s.id));
            const ekstra = trup.filter((s) => !faste.has(s.id)).map((s) => s.id);
            if (ekstra.length) q.set('t', ekstra.join('.'));
            // Afkrydsningen gælder den valgte holdkamp og gemmes sammen med den. Holdets
            // stand husker kun den afkrydsning, der blev lavet uden en kamp valgt.
            const perKamp = egen() && !!el.kamp.value;
            if (!perKamp) standFra = new Set(trup.filter((s) => !s.kan).map((s) => s.id));
            const fra = perKamp ? [...standFra].filter((id) => trup.some((s) => s.id === id)) : [...standFra];
            if (fra.length) q.set('fra', fra.join('.'));
            // Opstillingen til en holdkamp gemmes med kampen, ikke i holdets stand — ellers ville to
            // holdledere på hver sin kamp rette i det samme
            if (perKamp) for (const n of ['s', 'd', 'o']) { if (standOps[n]) q.set(n, standOps[n]); }
            else {
                if (ops && R.brugte(ops).length && !laastKamp()) opsTilQuery(q, ops);
                standOps = Object.fromEntries(['s', 'd', 'o'].map((n) => [n, q.get(n) || '']));
            }
            const FELTER = ['niveau', 'single', 'double', 'mix'];
            const man = trup.filter((s) => s.manuel && FELTER.some((f) => typeof s.manuel[f] === 'number'))
                .map((s) => [s.id, ...FELTER.map((f) => (typeof s.manuel[f] === 'number' ? s.manuel[f] : ''))].join(':').replace(/:+$/, ''));
            if (man.length) q.set('p', man.join('.'));
            const kn = trup.filter((s) => s.manuel && s.manuel.koen).map((s) => `${s.id}:${s.manuel.koen}`);
            if (kn.length) q.set('g', kn.join('.'));
            const rs = trup.filter((s) => s.reserve).map((s) => `${s.id}:${s.reserve === 'ja' ? '' : s.reserve}`);
            if (rs.length) q.set('r', rs.join('.'));
        }
        const ny = q.toString();
        // For klubbens egne hold ligger trup og opstilling i klubbens database. Adressen peger kun
        // på holdet og kampen, så en genindlæsning viser det gemte — ikke en gammel udgave herfra.
        let adresse = ny;
        if (hold && !overblikAktiv && egen()) {
            const kort = new URLSearchParams();
            for (const n of ['klub', 'navn', 'hold', 'kamp']) if (q.has(n)) kort.set(n, q.get(n));
            adresse = kort.toString();
        }
        navDel = {
            vis: hdAktiv ? 'dannelse' : bruttoAktiv ? 'brutto' : (kalenderAktiv ? 'kalender' : (overblikAktiv ? 'overblik' : '')),
            hold: hold ? hold.noegle : '', kamp: hold ? el.kamp.value : ''
        };
        navBasis = adresse;
        navSynk();
        if (hold && beroert) gemHold(ny);
    }

    // ── Browserens historik ─────────────────────────────────────────────────
    // Et nyt trin, når visningen, holdet, holdkampen eller fanen skifter — så "tilbage" i
    // browseren fører til det, man sidst arbejdede på. Krydser, pladser og filtre retter kun
    // det nuværende trin.
    let navDel = null;          // { vis, hold, kamp } ved sidste skrivUrl
    let navBasis = '';          // adressen uden fane
    let navNoegle = null;       // det trin, historikken står på
    let navPop = false;         // et trin genskabes: ret adressen, læg ikke et nyt trin til
    let navSkubbet = false;     // der er lagt et trin til i denne omgang — flere skift samles i det

    function navSynk() {
        if (!navDel) return;
        const q = new URLSearchParams(navBasis);
        if (navDel.hold) q.set('f', fane);
        const noegle = [navDel.vis, navDel.hold, navDel.kamp, navDel.hold ? fane : ''].join('|');
        const adresse = q.toString();
        const url = adresse ? `?${adresse}` : location.pathname;
        if (navNoegle !== null && noegle !== navNoegle && !navPop && !navSkubbet) {
            history.pushState(null, '', url);
            navSkubbet = true;
            Promise.resolve().then(() => { navSkubbet = false; });
        } else history.replaceState(null, '', url);
        navNoegle = noegle;
    }

    const FANER = ['trup', 'hold', 'del', 'saeson'];

    /** "Tilbage" eller "frem" i browseren: vis det, adressen nu peger på. */
    async function navTilbage() {
        const u = laesUrl();
        if (!data || !klub || (u.klubId && String(u.klubId) !== String(klub.id))) return location.reload();
        navPop = true;
        try {
            gemStraks();            // det, der ventede på at blive gemt i den visning, vi forlader
            const lukHold = () => { hold = null; ops = null; trup = []; aktivKamp = ''; clearTimeout(pointTimer); };
            if (u.vis === 'dannelse' && egen()) { lukHold(); if (!hdAktiv || (u.hs || saeson) !== hdSaeson || (u.hu === '2' ? 2 : 1) !== hdUdgave) visDannelse(u); }
            else if (u.vis === 'brutto' && egen() && !el.bruttoKnap.disabled) { lukHold(); visBrutto(u); }
            else if (u.vis === 'kalender' && !el.kalKnap.disabled) { lukHold(); visKalender(u); }
            else if (u.vis === 'overblik' && !el.overblikKnap.disabled) {
                lukHold();
                if ([...el.periode.options].some((o) => o.value === u.periode)) el.periode.value = u.periode;
                if (u.prioritet === 'staerkest' || u.prioritet === 'ligelig') el.prioritet.value = u.prioritet;
                visOverblik(u);
            } else if (u.hold && data.hold.some((h) => h.noegle === u.hold && holdRaekke(h).understoettet)) {
                const kamp = u.kamp || '';
                if (hold && hold.noegle === u.hold) {
                    if (kamp !== el.kamp.value && [...el.kamp.options].some((o) => o.value === kamp)) {
                        el.kamp.value = kamp;
                        el.kamp.dispatchEvent(new Event('change'));
                    }
                } else {
                    bruttoAktiv = false; bruttoGen++; kalenderAktiv = false; overblikAktiv = false; overblikGen++;
                    vis(el.brutto, false); vis(el.kalender, false); vis(el.overblik, false); lukDannelse();
                    fraUrl = u;
                    vaelgHold(u.hold);
                }
                if (hold && FANER.includes(u.fane)) gaaTil(u.fane);
            } else { lukHold(); visHoldliste(); }
            skrivUrl();             // adressen følger det, der faktisk vises
        } finally { navPop = false; }
    }
    window.addEventListener('popstate', navTilbage);

    /** Gemmer holdets stand på enheden — og opstillingen til den valgte kamp, så overblikket kan bruge den. */
    function gemHold(q) {
        if (egen()) { sidsteQ = q; planGem(); return; }
        const n = `${klubNoegle()}|${hold.noegle}`;
        const brugt = R.brugte(ops);
        lager.skriv((d) => {
            d.hold = d.hold || {};
            const h = d.hold[n] || { kampe: {} };
            h.q = q;
            const nr = el.kamp.value;
            if (nr) {
                if (brugt.length) {
                    const med = trup.filter((s) => brugt.includes(s.id));
                    h.kampe[nr] = {
                        fmt: format, ops: JSON.parse(JSON.stringify(ops)), gemt: new Date().toISOString(),
                        navne: Object.fromEntries(med.map((s) => [s.id, s.navn])),
                        koen: Object.fromEntries(med.filter((s) => koen(s)).map((s) => [s.id, koen(s)])),
                        reserver: Object.fromEntries(med.filter((s) => s.reserve).map((s) => [s.id, s.reserve]))
                    };
                } else delete h.kampe[nr];
            }
            d.hold[n] = h;
        });
    }

    /** Det, der er ændret for holdet siden sidst: holdets stand og/eller den valgte kamps opstilling. */
    const kampTilstand = () => (ops ? JSON.stringify([format, ops, fraNu(), trup.filter((s) => s.reserve && R.brugte(ops).includes(s.id)).map((s) => [s.id, s.reserve]).sort()]) : '');
    function gemOpgaver() {
        const h = sHold(hold.noegle);
        const opgaver = [];
        if (!HH.ensStand(h.stand && h.stand.q, sidsteQ)) opgaver.push({ kampNr: '', data: { q: sidsteQ }, basis: h.stand ? { version: h.stand.version, data: { q: h.stand.q } } : null });
        const kb = kampBody();
        if (kb) {
            const r = h.kampe[kb.kampNr];
            const j = (x) => JSON.stringify(x || {});
            const ens = r && j(r.data.ops) === j(kb.data.ops) && j(r.data.reserver) === j(kb.data.reserver) && r.data.fmt === kb.data.fmt
                && Array.isArray(r.data.fra) && j([...r.data.fra].sort()) === j(kb.data.fra);
            // Kun når holdlederen har ændret noget efter at have valgt kampen — at åbne den gemmer aldrig
            const roert = tvingKamp || kampTilstand() !== kampVedValg;
            const nyt = tvingKamp || R.brugte(ops).length > 0 || j(kb.data.fra) !== fraVedValg;
            if (roert && !ens && (r || nyt)) opgaver.push({ ...kb, basis: r ? { version: r.version, data: r.data } : null });
        }
        return opgaver;
    }

    function planGem() {
        for (const { basis, ...o } of gemOpgaver()) {
            koe.saet({ saeson, hold: hold.noegle, klub: klub.id, af: server.mig, ...o }, basis);
            const h = sHold(hold.noegle);
            if (o.kampNr === '') h.stand = { version: 0, ...(h.stand || {}), q: o.data.q };
            else { h.kampe[o.kampNr] = { version: 0, ...(h.kampe[o.kampNr] || {}), data: o.data, kampDag: o.kampDag }; kampVedValg = ''; }
            fletNote = '';
            clearTimeout(gemTimer);
            gemTimer = setTimeout(gemStraks, 900);
        }
        tvingKamp = false;
        tegnGem();
    }
    /** Send det, der venter, med det samme. */
    function gemStraks() { clearTimeout(gemTimer); gemTimer = null; return koe.toem(); }

    /** Det, forældrene ser på holdkampens link: tid, sted, hvem der er med, og hvem der spiller hvad. */
    function delData() {
        const k = hold.kampe.find((x) => x.nr === aktivKamp);
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        const med = R.brugte(ops).map((id) => S[id]).filter(Boolean);
        const m = k ? (/^(\S+)\s+(\d{2}-\d{2}-\d{4})/.exec(k.tid) || []) : [];
        return {
            hold: `${hold.aargang} ${hold.hold}`,
            raekke: hold.raekker[hold.raekker.length - 1] || '',
            dag: k ? `${UGEDAG[m[1]] || m[1] || ''} ${m[2] || k.tid}`.trim() : '',
            kampe: k ? hold.kampe.filter((x) => x.iso.slice(0, 10) === k.iso.slice(0, 10)).map((x) => ({
                kl: (/\d{1,2}:\d{2}$/.exec(x.tid) || [''])[0], mod: x.hjemme === hold.hold ? x.ude : x.hjemme, hjemme: kampSted(x, hold).hjemme, vaert: x.hjemme === hold.hold, sted: x.sted || ''
            })) : [],
            spillere: med.map((s) => s.navn),
            over: trup.filter((s) => s.kan && !med.includes(s)).map((s) => s.navn),
            linjer: linjer(ops)
        };
    }

    /** Det, der gemmes for den valgte holdkamp — eller null, når ingen kamp er valgt. */
    const fraNu = () => trup.filter((s) => !s.kan).map((s) => s.id).sort();

    function kampBody() {
        if (!aktivKamp || !ops || laastKamp()) return null;
        const brugt = R.brugte(ops);
        const k = hold.kampe.find((x) => x.nr === aktivKamp);
        const med = trup.filter((s) => brugt.includes(s.id));
        return {
            kampNr: aktivKamp,
            data: {
                fmt: format, ops: JSON.parse(JSON.stringify(ops)),
                navne: Object.fromEntries(med.map((s) => [s.id, s.navn])),
                koen: Object.fromEntries(med.filter((s) => koen(s)).map((s) => [s.id, koen(s)])),
                reserver: Object.fromEntries(med.filter((s) => s.reserve).map((s) => [s.id, s.reserve])),
                fra: fraNu()
            },
            kampDag: k ? k.iso.slice(0, 10) : undefined,
            del: brugt.length ? delData() : undefined   // det, forældrenes link viser
        };
    }

    /** Holdets stand er ændret af en anden: ret truppen på skærmen uden at røre det, der er sat. */
    function indlaesStand(q) {
        const g = laesQuery(q);
        const faste = new Set(hold.spillere.map((s) => String(s.id)));
        const paa = new Set(ops ? R.brugte(ops) : []);
        trup = trup.filter((s) => faste.has(s.id) || g.ekstra.includes(s.id) || paa.has(s.id));
        const nye = laegRettelser(g, g.ekstra);
        standFra = new Set(g.fra);
        const u = new URLSearchParams(q);
        standOps = Object.fromEntries(['s', 'd', 'o'].map((n) => [n, u.get(n) || '']));
        if (!aktivKamp) {
            ops = opsFraQuery(g);
            for (const s of trup) s.kan = !standFra.has(s.id);
        }
        forslag = [];
        const foer = beroert;
        beroert = false;            // intet nyt at gemme — det er lige lagt i kø
        tegnAlt();
        beroert = foer;
        if (nye) hentPoint();
    }

    /** Læg holdledernes rettelser (point, køn, reserve) og tilføjede spillere ind i truppen. → antal nye */
    function laegRettelser(g, ekstra) {
        let nye = 0;
        for (const id of ekstra) {
            if (!/^\d{1,9}$/.test(id) || trup.some((s) => s.id === id)) continue;
            const kendt = data.spillere.find((s) => String(s.id) === id);
            const profil = profilCache.get(id) || null;
            trup.push({ id, navn: kendt ? kendt.navn : (profil && profil.navn) || `Spiller ${id}`, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil, manuel: {}, status: profil ? 'klar' : 'henter', reserve: '' });
            nye++;
        }
        const man = new Map(g.manuel.map(([id, ...v]) => [id, v])), kn = new Map(g.koen), rs = new Map(g.reserver);
        for (const s of trup) {
            s.manuel = manuelle(man.get(s.id), kn.get(s.id));
            s.reserve = rs.has(s.id) ? (rs.get(s.id) && trup.some((x) => x.id === rs.get(s.id)) ? rs.get(s.id) : 'ja') : '';
        }
        return nye;
    }
    /** Rettede point og køn, som de står i holdets stand → { niveau, single, double, mix, koen } */
    function manuelle(v, k) {
        const m = {};
        ['niveau', 'single', 'double', 'mix'].forEach((f, i) => { const x = (v || [])[i]; if (x !== '' && x != null && Number.isFinite(Number(x))) m[f] = Number(x); });
        if (k === 'K' || k === 'M') m.koen = k;
        return m;
    }
    const iTrup = (id) => (id && trup.some((s) => s.id === String(id)) ? String(id) : null);
    /** En gemt opstilling i det nuværende format, kun med spillere fra truppen */
    function opsFraQuery(o) {
        const ny = R.tomOpstilling(format);
        if (!o) return ny;
        if (o.pladser && ny.pladser) ny.pladser = ny.pladser.map((p, i) => p.map((_, j) => iTrup((o.pladser[i] || [])[j])));
        else if (o.singler && o.doubler && ny.singler) {
            ny.singler = ny.singler.map((_, i) => iTrup(o.singler[i]));
            ny.doubler = ny.doubler.map((_, i) => [iTrup((o.doubler[i] || [])[0]), iTrup((o.doubler[i] || [])[1])]);
        }
        return ny;
    }
    /** 6 og 8 kampe er samme holdtype: brug den model, kampen er gemt eller spillet med. */
    const toModeller = (f) => f === '4spillere' || f === '4spillere8';
    function saetFormat(f) {
        if (f === format || !toModeller(f) || !toModeller(format)) return;
        format = f;
        el.model.value = f === '4spillere' ? '2' : '4';
    }

    // ── Spillede holdkampe og fordelingen over sæsonen ───────────────────────
    const spilletKamp = () => { const k = hold && hold.kampe.find((x) => x.nr === aktivKamp); return k && k.spillet ? k : null; };
    const harSeddel = (k) => !!k && Object.keys(k.spillere || {}).length > 0;
    /** Den valgte kamp er spillet og har en holdseddel: opstillingen vises, som den blev spillet, og kan ikke rettes. */
    const laastKamp = () => harSeddel(spilletKamp());

    /** Holdsedlen fra badmintonplayer.dk som en opstilling i holdets format. */
    function opsFraSeddel(k) {
        const o = R.tomOpstilling(format);
        R.pladsListe(format).forEach((p, i) => {
            // Holdsedlen skriver kategorien (1.DS, 2.HD); hold uden drenge- og pigepladser har bare 1. single, 2. double
            const kode = kortPlads(p.navn);
            const rx = p.kat === 'S' || p.kat === 'D' ? new RegExp(`^${p.nr}\\.[A-Z]*${p.kat}$`) : null;
            let med = trup.filter((s) => (k.spillere[s.id] || []).some((c) => c === kode || (rx && rx.test(c))));
            // Drenge- og pigepladser: den rigtige på den rigtige plads
            if (p.saeder && p.saeder.length === 2 && p.saeder[0] !== p.saeder[1]) med = med.slice().sort((a, b) => (koen(a) === p.saeder[0] ? 0 : 1) - (koen(b) === p.saeder[0] ? 0 : 1));
            med.slice(0, 2).forEach((s, j) => R.saetPlads(o, format, i, j, s.id));
        });
        return o;
    }

    /**
     * Hvor meget har hver i truppen spillet — målt mod de holdkampe, vedkommende kunne have spillet.
     * En kamp tæller ikke som en mulighed, hvis spilleren havde afbud eller ikke var krydset af til den.
     * → { kampe, tal: id → { muligheder, holdkampe, enkelt, over, overSidst, rate } }
     */
    function fordelingTal(liste) {
        const spillet = hold.kampe.filter((k) => k.spillet && harSeddel(k));
        const gemte = egen() ? (server.hold[hold.noegle] || { kampe: {} }).kampe : {};
        const tal = new Map();
        for (const s of liste || trup) {
            let muligheder = 0, holdkampe = 0, enkelt = 0, overSidst = false, foerste = -1;
            spillet.forEach((k, i) => {
                const koder = k.spillere[s.id];
                if (koder) { holdkampe++; enkelt += koder.length; muligheder++; overSidst = false; if (foerste < 0) foerste = i; return; }
                const r = gemte[k.nr];
                const kunneIkke = afbudDag(s.id, k.iso.slice(0, 10)).length > 0 || !!(r && r.data && Array.isArray(r.data.fra) && r.data.fra.includes(s.id));
                // Før spillerens første kamp på holdet var vedkommende ikke en del af det
                if (kunneIkke || foerste < 0) return;
                muligheder++; overSidst = true;
            });
            // En, der aldrig har spillet på holdet, har én kamp til gode
            const over = holdkampe ? muligheder - holdkampe : (spillet.length ? 1 : 0);
            tal.set(s.id, { muligheder, holdkampe, enkelt, over, overSidst: overSidst || (!holdkampe && spillet.length > 0), rate: muligheder ? Math.round(100 * enkelt / muligheder) : 0 });
        }
        return { kampe: spillet.length, tal };
    }

    function tegnSpillet() {
        const k = spilletKamp();
        const laas = harSeddel(k);
        vis(el.spilletBanner, !!k);
        if (k) {
            const n = naesteKamp(hold);
            el.spilletBanner.innerHTML = laas
                ? `<span><strong>Spillet holdkamp${k.resultat ? ` · ${esc(k.resultat)}` : ''}.</strong> Opstillingen er holdsedlen fra badmintonplayer.dk og kan ikke rettes her.</span>
                   ${n ? `<button type="button" class="knap knap--sekundaer knap--lille" id="brugSeddel" title="Kopierer denne opstilling til ${esc(n.tid)} — den kan rettes dér">Brug som udgangspunkt for næste kamp</button>` : ''}`
                : `<span><strong>Spillet holdkamp${k.resultat ? ` · ${esc(k.resultat)}` : ''}.</strong> Der er ingen holdseddel på badmintonplayer.dk til kampen (fx walkover).</span>`;
        }
        el.pladser.querySelectorAll('select').forEach((n) => { n.disabled = laas; });
        el.trup.querySelectorAll('input.kan, select.reserve, input.skal').forEach((n) => { n.disabled = laas; });
        if (laas) el.autoKnap.disabled = true;
        el.rydKnap.disabled = laas; el.antal.disabled = laas;
        el.forslag.hidden = laas;
    }

    /** Et ja/nej-spørgsmål i sidens egen dialog. */
    function spoerg(titel, tekst, ja, nej) {
        const d = el.spoergDialog;
        el.spoergTitel.textContent = titel; el.spoergTekst.textContent = tekst;
        el.spoergJa.textContent = ja; el.spoergNej.textContent = nej;
        return new Promise((ok) => {
            const slut = (svar) => { d.removeEventListener('close', luk); el.spoergJa.onclick = el.spoergNej.onclick = null; if (d.open) d.close(); ok(svar); };
            const luk = () => slut(false);
            d.addEventListener('close', luk);
            el.spoergJa.onclick = () => slut(true);
            el.spoergNej.onclick = () => slut(false);
            d.showModal();
        });
    }

    async function brugSeddel() {
        const n = naesteKamp(hold);
        if (!n || !ops) return;
        const holdVed = hold, kampVed = aktivKamp;
        const kopi = JSON.parse(JSON.stringify(ops)), fmt = format;
        const r = (server && server.hold[hold.noegle] ? server.hold[hold.noegle].kampe : {})[n.nr];
        if (r && r.data && R.brugte(r.data.ops).length) {
            const ja = await spoerg('Næste kamp har allerede en opstilling',
                `Holdet til ${n.tid} er sat${r.aendretAf ? ` af ${lederNavn(r.aendretAf)}` : ''}. Skal det erstattes med opstillingen herfra?`, 'Ja, erstat den', 'Nej, behold den');
            if (!ja || hold !== holdVed || aktivKamp !== kampVed) return;
        }
        el.kamp.value = n.nr;
        el.kamp.dispatchEvent(new Event('change'));
        saetFormat(fmt);
        ops = kopi;
        // Den, der har afbud eller er krydset fra til kampen, kommer ikke med over
        const snap = foerSkift();
        const ude = trup.filter((s) => !s.kan && snap.brugte.includes(s.id));
        for (const s of ude) fjernFraOps(s.id);
        beroert = true; forslag = []; aendring = null;
        gaaTil('hold');
        tegnAlt();
        trupSkift(snap, [], ude, `${opremsning(ude.map((x) => x.navn))} kan ikke spille den kamp og er ikke sat på.`);
    }

    function indlaesKamp(behold) {
        const sp = spilletKamp();
        if (harSeddel(sp) && !behold) {
            if (sp.doubler) saetFormat(sp.doubler >= 4 ? '4spillere8' : '4spillere');
            ops = opsFraSeddel(sp);
            for (const s of trup) { s.kan = !!sp.spillere[s.id]; s.skal = false; }
            kampVedValg = kampTilstand();
            fraVedValg = JSON.stringify(fraNu());
            return;
        }
        if (!behold) for (const s of trup) s.skal = false;
        const r = sKamp();
        const har = r && r.data && r.data.ops ? r.data : null;
        // behold: opstillingen på skærmen kom med udefra (et link, sæsonplanen) og skal ikke byttes ud
        if (har && !behold) {
            saetFormat(har.fmt);
            // Er holdtypen en anden end dengang, kan det gemte ikke vises — start forfra, og lad det gemte ligge
            ops = har.fmt === format ? opsFraQuery(har.ops) : R.tomOpstilling(format);
        }
        // Hvem kan spille netop denne kamp
        if (egen()) {
            const fra = kampFra();
            const paa = new Set(ops ? R.brugte(ops) : []);
            const dag = kampDagNu();
            if (!behold) for (const s of trup) s.kan = paa.has(s.id) || !(fra.has(s.id) || afbudDag(s.id, dag).length > 0);
        }
        kampVedValg = behold ? '' : kampTilstand();
        fraVedValg = JSON.stringify(fraNu());
    }

    /** Afkrydsningen til den valgte kamp: den gemte — ellers den fra en anden kamp samme dag — ellers kan alle. */
    function kampFra() {
        if (!aktivKamp) return standFra;
        const kampe = (server.hold[hold.noegle] || { kampe: {} }).kampe;
        const r = kampe[aktivKamp];
        if (r && r.data) return Array.isArray(r.data.fra) ? new Set(r.data.fra) : standFra;   // gemt før afkrydsning pr. kamp
        const k = hold.kampe.find((x) => x.nr === aktivKamp);
        if (fraLokal[aktivKamp]) return new Set(fraLokal[aktivKamp]);
        // To holdkampe samme dag: start med samme afkrydsning som den anden
        const samme = k ? hold.kampe.filter((x) => x.nr !== k.nr && x.iso.slice(0, 10) === k.iso.slice(0, 10))
            .map((x) => fraLokal[x.nr] || (kampe[x.nr] && kampe[x.nr].data && Array.isArray(kampe[x.nr].data.fra) ? kampe[x.nr].data.fra : null)).find(Boolean) : null;
        return new Set(samme || []);
    }

    /** Linjen over truppen: hvilken holdkamp gælder afkrydsningen, og knapper til forrige/næste. */
    function tegnKampLinje() {
        const i = hold.kampe.findIndex((k) => k.nr === el.kamp.value);
        const k = hold.kampe[i];
        const knap = (j, tekst) => `<button type="button" class="knap knap--sekundaer knap--lille" data-kampskift="${j}" ${j < 0 || j >= hold.kampe.length ? 'disabled' : ''}>${tekst}</button>`;
        el.kampLinje.innerHTML = k
            ? `<span class="kamplinje-tekst">Afkrydsningen gælder holdkampen <strong>${esc(k.tid)}</strong> mod <strong>${esc(k.hjemme === hold.hold ? k.ude : k.hjemme)}</strong>${k.spillet ? ' (spillet)' : ''}. Hver holdkamp har sin egen.</span>
               <span class="kamplinje-knapper">${knap(i - 1, '← Forrige kamp')}${knap(i + 1, 'Næste kamp →')}</span>`
            : `<span class="kamplinje-tekst">Ingen holdkamp valgt. Vælg en holdkamp øverst, så afkrydsning og opstilling gemmes til netop den kamp.</span>
               ${hold.kampe.length ? `<span class="kamplinje-knapper">${knap(Math.max(0, hold.kampe.findIndex((x) => !x.spillet)), 'Gå til næste kamp')}</span>` : ''}`;
    }

    function tegnGem() {
        const med = !!hold && egen();
        const kf = konflikter();
        vis(el.gemlinje, med); vis(el.konflikt, med && kf.length > 0);
        if (!med) return;
        const h = server.hold[hold.noegle] || { stand: null, kampe: {} };
        const r = sKamp();
        const sidst = [r, h.stand].filter((x) => x && x.aendret).sort((a, b) => (a.aendret < b.aendret ? 1 : -1))[0];
        const harSpillere = !!ops && R.brugte(ops).length > 0;
        const venter = koe.alle().some((p) => !p.konflikt);
        const fejl = venter ? koe.fejl : '';
        let t;
        if (kf.length) t = 'Ikke gemt';
        else if (fejl) t = fejl;
        else if (venter) t = 'Gemmer …';
        else if (laastKamp()) t = 'En spillet holdkamp gemmes ikke her — den vises, som den står på badmintonplayer.dk.';
        else if (aktivKamp && !(r && r.data) && harSpillere) t = 'Opstillingen her er ikke gemt til denne holdkamp endnu — det bliver den, når du ændrer den.';
        else if (sidst) t = `Gemt i klubben · sidst ændret af ${sidst.aendretAf ? lederNavn(sidst.aendretAf) : 'en holdleder'} ${naar(sidst.aendret)}`;
        else t = 'Gemmes i klubben, når du ændrer noget. Alle klubbens holdledere kan se og rette holdet.';
        el.gemTekst.textContent = fletNote && !kf.length && !fejl ? `${t} · ${fletNote}` : t;
        el.gemTekst.classList.toggle('fejl', !!fejl || kf.length > 0);

        el.konflikt.innerHTML = kf.map((p) => {
            const n = p.konflikt, k = hold.kampe.find((x) => x.nr === p.kampNr);
            return `<p><strong>${esc(n.aendretAf ? lederNavn(n.aendretAf) : 'En anden holdleder')}</strong> har også ændret opstillingen til ${k ? `holdkampen ${esc(k.tid)}` : 'holdkampen'} ${esc(naar(n.aendret))}. Dine ændringer til den kamp er ikke gemt endnu.</p>
                <div class="konflikt-knapper"><button type="button" class="knap" data-konflikt="deres" data-nr="${esc(p.kampNr)}">Brug deres</button>
                <button type="button" class="knap knap--sekundaer" data-konflikt="mine" data-nr="${esc(p.kampNr)}">Behold mine og gem</button></div>`;
        }).join('');
    }

    /** Gem opstillingen til den valgte kamp nu — også selv om den ikke er ændret siden kampen blev valgt. */
    async function gemKampNu() {
        if (!aktivKamp || !ops || !R.brugte(ops).length) return;
        beroert = true;
        tvingKamp = true;
        skrivUrl();                 // lægger holdets stand og kampen i kø
        await gemStraks();
    }

    const delUrl = (kode) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}kamp.html?k=${encodeURIComponent(kode)}`;

    function tegnDel(note) {
        // Holdets kalenderlink viser også opstillingen til hver kamp, så der laves ikke nye links pr. holdkamp.
        // Et link, der allerede er lavet, vises stadig, så det kan kopieres eller stoppes.
        const r = sKamp();
        const med = !!hold && egen() && !!(r && r.delt);
        vis(el.delPanel, med);
        if (!med) return;
        const fod = note ? `<p class="del-note fejl">${esc(note)}</p>` : '';
        if (!aktivKamp) { el.delBoks.innerHTML = '<p class="ingen">Vælg en holdkamp øverst for at lave et link til den.</p>'; return; }
        if (r && r.delt) {
            const til = new Date(r.delt.udloeber);
            const dag = Number.isNaN(til.getTime()) ? '' : `${String(til.getDate()).padStart(2, '0')}-${String(til.getMonth() + 1).padStart(2, '0')}-${til.getFullYear()}`;
            el.delBoks.innerHTML = `<div class="dellink">
                    <input type="text" readonly id="delUrl" aria-label="Link til spillere og forældre" value="${esc(delUrl(r.delt.kode))}">
                    <button type="button" class="knap" data-del="kopier">Kopiér link</button>
                    <button type="button" class="knap knap--sekundaer" data-del="stop">Stop deling</button>
                </div>
                <p class="del-note">Virker uden login${dag ? ` til og med ${dag}` : ''}. Linket viser altid opstillingen, som den står her — ændrer du den, ser forældrene den nye.</p>${fod}`;
            return;
        }
        const klar = !!ops && R.brugte(ops).length > 0;
        el.delBoks.innerHTML = `<p class="del-note">Et link, der kun viser denne holdkamp: tid, sted, hvem der er med, og hvem der spiller hvad — uden point og uden login. Det holder op med at virke 7 dage efter kampen.</p>
            <button type="button" class="knap" data-del="lav" ${klar ? '' : 'disabled'}>Lav link</button>
            ${klar ? '' : '<p class="del-note">Sæt spillere på holdet først.</p>'}${fod}`;
    }

    async function delHandling(hvad, knap) {
        const noegle = hold.noegle, nr = aktivKamp;
        const krop = JSON.stringify({ saeson, hold: noegle, kampNr: nr });
        const json = { 'Content-Type': 'application/json' };
        if (hvad === 'kopier') return kopier(delUrl(sKamp().delt.kode), knap);
        knap.disabled = true;
        if (hvad === 'lav') {
            await gemKampNu();
            if (koe.hent(saeson, noegle, nr) || !sKamp()) return tegnDel(koe.fejl || 'Opstillingen blev ikke gemt, så linket kunne ikke laves.');
        }
        let svar;
        try { svar = await api('/api/hold/opstillinger/del', { method: hvad === 'lav' ? 'POST' : 'DELETE', headers: json, body: krop }); } catch { svar = null; }
        if (!hold || hold.noegle !== noegle || aktivKamp !== nr) return;
        if (!svar || svar.status !== 200) return tegnDel((svar && svar.json.error) || 'Det lykkedes ikke — prøv igen.');
        const r = sKamp();
        if (r) r.delt = svar.json.delt || null;
        tegnDel();
    }

    // ── Holdledere pr. hold ─────────────────────────────────────────────────
    function tegnLedere() {
        const med = !!hold && egen();
        vis(el.ledere, med);
        if (!med) { vis(el.lederValg, false); return; }
        const l = (server.hold[hold.noegle] || { ledere: [] }).ledere;
        el.ledere.innerHTML = `Holdleder: ${l.length ? esc(l.map(lederTekst).join(', ')) : 'ingen valgt'} · <button type="button" class="tekstknap" id="ledereRet">Ret</button>`;
    }

    function aabnLedere() {
        const l = new Set((server.hold[hold.noegle] || { ledere: [] }).ledere);
        el.lederListe.innerHTML = (server.brugere || []).map((b) =>
            `<label class="ledervalg-en"><input type="checkbox" value="${esc(b)}" ${l.has(b) ? 'checked' : ''}> ${esc(lederNavn(b))}${b === server.mig ? ' (dig)' : ''}</label>`).join('')
            || '<p class="ingen">Klubben har ingen brugere med rettigheden Holdleder.</p>';
        el.lederNote.textContent = '';
        vis(el.lederValg, true);
    }

    async function gemLedere(e) {
        e.preventDefault();
        const noegle = hold.noegle;
        const brugere = [...el.lederListe.querySelectorAll('input:checked')].map((i) => i.value);
        let svar;
        try { svar = await api('/api/hold/holdledere', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ saeson, hold: noegle, brugere }) }); } catch { svar = null; }
        if (!svar || svar.status !== 200) { el.lederNote.textContent = (svar && svar.json.error) || 'Kunne ikke gemme — prøv igen.'; return; }
        sHold(noegle).ledere = svar.json.ledere || [];
        vis(el.lederValg, false);
        if (hold && hold.noegle === noegle) tegnLedere();
    }


    // ── Trin 4: kontaktoplysninger, afbud og bruttogruppe ───────────────────
    const kontakt = (b) => (server && server.kontakter && server.kontakter[b]) || null;
    const lederNavn = (b) => { const k = kontakt(b); return (k && k.navn) || b; };
    const lederTekst = (b) => { const k = kontakt(b); return k && k.telefon ? `${lederNavn(b)} (tlf. ${k.telefon})` : lederNavn(b); };
    const alleAfbud = () => (egen() && server.afbud) || [];
    const afbudDag = (id, dag) => (dag ? alleAfbud().filter((a) => a.spiller === String(id) && a.fra <= dag && dag <= a.til) : []);
    const afbudPeriode = (id, fra, til) => alleAfbud().filter((a) => a.spiller === String(id) && a.fra <= til && fra <= a.til);
    const afbudTekst = (a) => `${a.fra === a.til ? dato(a.fra) : `${dato(a.fra)}–${dato(a.til)}`}${a.note ? ` (${a.note})` : ''}`;
    const kampDagNu = () => { const k = hold && hold.kampe.find((x) => x.nr === aktivKamp); return k && k.iso ? k.iso.slice(0, 10) : ''; };
    const json = (metode, body) => ({ method: metode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    let kontaktRet = '';   // brugernavnet, hvis oplysninger er ved at blive rettet
    function tegnKontakter(note) {
        const med = egen() && (server.brugere || []).length > 0;
        vis(el.kontakter, med);
        if (!med) return;
        const holdFor = (b) => Object.entries(server.hold).filter(([, h]) => h.ledere.includes(b)).map(([n]) => n).sort((a, c) => a.localeCompare(c, 'da', { numeric: true }));
        el.kontakter.innerHTML = `<div class="titel"><h2>Holdledere</h2></div>
            <p class="panel-sub">Navn, telefon og mail, så I kan få fat i hinanden — fx for at låne en spiller. Ses kun af klubbens holdledere.</p>
            <ul class="kontaktliste">${server.brugere.map((b) => {
                const k = kontakt(b) || { navn: '', telefon: '', mail: '' };
                const h = holdFor(b);
                if (kontaktRet === b) {
                    return `<li><form class="kontaktform" data-bruger="${esc(b)}">
                        <div class="felt"><label for="kNavn">Navn</label><input type="text" id="kNavn" maxlength="100" value="${esc(k.navn)}" autocomplete="off"></div>
                        <div class="felt"><label for="kTlf">Telefon</label><input type="tel" id="kTlf" maxlength="25" value="${esc(k.telefon)}" autocomplete="off"></div>
                        <div class="felt"><label for="kMail">Mail</label><input type="email" id="kMail" maxlength="150" value="${esc(k.mail)}" autocomplete="off"></div>
                        <div class="kontakt-knapper"><button type="submit" class="knap knap--lille">Gem</button>
                            <button type="button" class="knap knap--sekundaer knap--lille" data-kontakt-fortryd>Fortryd</button>
                            <span class="tilfoej-note" role="status">${esc(note || '')}</span></div>
                    </form></li>`;
                }
                return `<li><span class="kontakt-navn">${esc(k.navn || b)}${k.navn && k.navn !== b ? ` <small>(${esc(b)})</small>` : ''}${b === server.mig ? ' <span class="maerke">dig</span>' : ''}</span>
                    <span class="kontakt-info">${k.telefon ? `<a href="tel:${esc(k.telefon.replace(/[^0-9+]/g, ''))}">${esc(k.telefon)}</a>` : ''}${k.telefon && k.mail ? ' · ' : ''}${k.mail
                        ? `<a href="mailto:${esc(k.mail)}">${esc(k.mail)}</a>` : ''}${!k.telefon && !k.mail ? '<span class="kal-tom">Ingen kontaktoplysninger endnu</span>' : ''}</span>
                    <span class="kontakt-hold">${h.length ? esc(h.join(', ')) : ''}</span>
                    <button type="button" class="tekstknap" data-kontakt-ret="${esc(b)}">${b === server.mig && !k.telefon && !k.mail ? 'Skriv dine' : 'Ret'}</button></li>`;
            }).join('')}</ul>`;
    }

    async function gemKontakt(form) {
        const b = form.dataset.bruger;
        const body = { brugernavn: b, navn: form.querySelector('#kNavn').value, telefon: form.querySelector('#kTlf').value, mail: form.querySelector('#kMail').value };
        let svar;
        try { svar = await api('/api/hold/kontakt', json('PUT', body)); } catch { svar = null; }
        if (!svar || svar.status !== 200) return tegnKontakter((svar && svar.json.error) || 'Kunne ikke gemme — prøv igen.');
        server.kontakter = server.kontakter || {};
        const k = svar.json.kontakt;
        if (k.navn || k.telefon || k.mail) server.kontakter[b] = k; else delete server.kontakter[b];
        kontaktRet = '';
        tegnKontakter();
    }

    // Afbud: en spiller kan ikke spille i en periode — gælder på alle klubbens hold
    let afbudSpiller = null;
    function aabnAfbud(id, navn, dag) {
        afbudSpiller = { id: String(id), navn };
        el.afbudTitel.textContent = `Afbud for ${navn}`;
        const d = dag && dag >= idagIso() ? dag : idagIso();
        el.afbudFra.value = d; el.afbudTil.value = d; el.afbudNote.value = ''; el.afbudFejl.textContent = '';
        tegnAfbudListe();
        if (!el.afbudDialog.open) el.afbudDialog.showModal();
    }

    function tegnAfbudListe() {
        const l = alleAfbud().filter((a) => a.spiller === afbudSpiller.id && a.til >= idagIso());
        el.afbudListe.innerHTML = l.map((a) => `<li>${esc(afbudTekst(a))}${a.af ? ` <small>· noteret af ${esc(lederNavn(a.af))}</small>` : ''}
            <button type="button" class="tekstknap" data-afbud-fjern="${a.id}">Fjern</button></li>`).join('');
        vis(el.afbudListe, l.length > 0);
    }

    async function gemAfbud(e) {
        e.preventDefault();
        const body = { saeson, spiller: afbudSpiller.id, navn: afbudSpiller.navn, fra: el.afbudFra.value, til: el.afbudTil.value || el.afbudFra.value, note: el.afbudNote.value };
        let svar;
        try { svar = await api('/api/hold/afbud', json('POST', body)); } catch { svar = null; }
        if (!svar || svar.status !== 200) { el.afbudFejl.textContent = (svar && svar.json.error) || 'Kunne ikke gemme — prøv igen.'; return; }
        server.afbud = [...(server.afbud || []), svar.json.afbud].sort((a, b) => a.fra.localeCompare(b.fra) || a.navn.localeCompare(b.navn, 'da'));
        el.afbudDialog.close();
        efterAfbud(afbudSpiller.id, false);
    }

    async function fjernAfbud(id) {
        let svar;
        try { svar = await api('/api/hold/afbud', json('DELETE', { id })); } catch { svar = null; }
        if (!svar || svar.status !== 200) return false;
        const a = (server.afbud || []).find((x) => x.id === id);
        server.afbud = (server.afbud || []).filter((x) => x.id !== id);
        if (el.afbudDialog.open) tegnAfbudListe();
        efterAfbud(a ? a.spiller : '', true);
        return true;
    }

    /** Afbuddene er ændret: ret afkrydsningen til den åbne kamp, og tegn det viste igen. */
    function efterAfbud(id, fjernet) {
        if (hold) {
            const dag = kampDagNu();
            const s = trup.find((x) => x.id === id);
            const snap = foerSkift();
            let taget = false;
            if (s && dag && !laastKamp()) {
                const har = afbudDag(id, dag).length > 0;
                if (har && s.kan) { s.kan = false; fjernFraOps(id); taget = true; }
                if (!har && fjernet) s.kan = true;
            }
            beroert = true; forslag = [];
            tegnAlt();
            if (taget) trupSkift(snap, [], [s]);
        } else if (bruttoAktiv) tegnBrutto();
        else if (kalenderAktiv) tegnKalender();
    }

    // Bruttogruppen: klubbens ungdomsspillere, bygget af holdkampene og holdledernes trupper
    let bruttoAktiv = false, bruttoGen = 0, bruttoHenter = false, bruttoNote = '';
    const bruttoForsoegt = new Set();
    const BRUTTO_MAKS = 80;   // opslag pr. gang — af hensyn til badmintonplayer.dk
    const erU = (a) => /^U\d/.test(a);

    function bruttoSpillere() {
        const m = new Map();
        for (const s of data.spillere) if (s.aargange.some(erU)) m.set(String(s.id), { id: String(s.id), navn: s.navn, koen: s.koen || null, aargange: s.aargange.filter(erU), kampe: s.kampe || 0, kilde: '' });
        const f = forrigeSaeson.get(klub.id);
        for (const s of (f && f.spillere) || []) {
            if (!m.has(String(s.id)) && s.aargange.some(erU)) m.set(String(s.id), { id: String(s.id), navn: s.navn, koen: s.koen || null, aargange: s.aargange.filter(erU), kampe: 0, kilde: 'sidste sæson' });
        }
        // Spillere, en holdleder selv har lagt i en trup
        if (egen()) for (const [n, g] of Object.entries(server.hold)) {
            const h = data.hold.find((x) => x.noegle === n);
            if (!h || !erUngdom(h) || !g.stand) continue;
            for (const id of laesQuery(g.stand.q).ekstra) {
                if (m.has(id)) continue;
                const gemt = Object.values(g.kampe).map((r) => r.data && r.data.navne && r.data.navne[id]).find(Boolean);
                m.set(id, { id, navn: gemt || (profilCache.get(id) || {}).navn || `Spiller ${id}`, koen: null, aargange: [h.aargang], kampe: 0, kilde: `lagt i truppen på ${h.hold}` });
            }
        }
        const sidst = new Map();
        for (const h of data.hold) for (const s of h.spillere) if ((s.sidst || '') > (sidst.get(String(s.id)) || '')) sidst.set(String(s.id), s.sidst);
        const vant = saedvanligeHold().bedst;
        return [...m.values()].map((s) => {
            const p = profilCache.get(s.id) || null;
            if (p && /^Spiller \d+$/.test(s.navn) && p.navn) s.navn = p.navn;
            return { ...s, profil: p, sidst: sidst.get(s.id) || '', vant: (vant.get(s.id) || {}).noegle || '', gruppe: (p && p.alder) || s.aargange.join(' / ') };
        });
    }

    /** Kommende runder (uger med holdkampe), ældste først. */
    function bruttoRunder(poster) {
        const idag = idagIso();
        return [...new Set(poster.filter((p) => !p.k.spillet && p.dag >= idag).map((p) => p.uge))].sort();
    }

    function visBrutto(f) {
        lukDannelse();
        bruttoAktiv = true; kalenderAktiv = false; overblikAktiv = false; overblikGen++;
        hold = null; ops = null; trup = []; clearTimeout(pointTimer);
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, false); vis(el.kalender, false); vis(el.brutto, true);
        el.bruttoNavn.textContent = `${data.klub} — bruttogruppe`;
        const grupper = [...new Set(data.hold.filter(erUngdom).map((h) => h.aargang))].sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));
        el.bruttoAlder.innerHTML = '<option value="">Alle</option>' + grupper.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
        const runder = bruttoRunder(kalPoster());
        el.bruttoRunde.innerHTML = runder.map((u) => `<option value="${u}">Uge ${ugeNr(u)} (${dato(u)} – ${dato(plusDage(u, 6))})</option>`).join('') || '<option value="">Ingen kommende kampe</option>';
        if (f && f.ba && grupper.includes(f.ba)) el.bruttoAlder.value = f.ba;
        if (f && f.br && runder.includes(f.br)) el.bruttoRunde.value = f.br;
        el.bruttoLedige.checked = !!(f && f.bl);
        el.bruttoSoeg.value = '';
        bruttoNote = '';
        vis(el.bruttoForrige, !forrigeSaeson.get(klub.id));
        tegnBrutto();
    }

    function tegnBrutto() {
        if (!bruttoAktiv) return;
        skrivUrl();
        const poster = kalPoster();
        const uge = el.bruttoRunde.value;
        const slut = uge ? plusDage(uge, 6) : '';
        const iRunden = poster.filter((p) => uge && p.uge === uge && !p.k.spillet);
        const alder = el.bruttoAlder.value, soeg = el.bruttoSoeg.value.trim().toLocaleLowerCase('da');
        const rang = (g) => R.ALDER_RANG[(R.normAlder(g) || '').replace('U17/U19', 'U17')] || 9;
        const alle = bruttoSpillere().map((s) => {
            const sat = [...new Set(iRunden.filter((p) => p.ids.includes(s.id)).map((p) => `${p.h.aargang} ${p.h.hold}`))];
            const ab = uge ? afbudPeriode(s.id, uge, slut) : [];
            return { ...s, sat, ab, ledig: !sat.length && !ab.length };
        });
        const viste = alle.filter((s) => (!alder || s.aargange.includes(alder) || (s.profil && R.normAlder(s.profil.alder) === R.normAlder(alder)))
            && (!el.bruttoLedige.checked || s.ledig)
            && (!soeg || s.navn.toLocaleLowerCase('da').includes(soeg)))
            .sort((a, b) => rang(a.gruppe) - rang(b.gruppe) || ((b.profil && b.profil.niveauStart) || 0) - ((a.profil && a.profil.niveauStart) || 0) || a.navn.localeCompare(b.navn, 'da'));
        el.bruttoMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1} · ${alle.length} spillere${uge ? ` · ${alle.filter((s) => s.ledig).length} ledige i uge ${ugeNr(uge)}` : ''}`;

        const holdValg = data.hold.filter((h) => erUngdom(h) && holdRaekke(h).understoettet).sort((a, b) => a.noegle.localeCompare(b.noegle, 'da', { numeric: true }));
        const p = (s, f) => (s.profil && s.profil[f] != null ? nf.format(s.profil[f]) : (bruttoHenter && !bruttoForsoegt.has(s.id) ? '…' : '–'));
        el.bruttoIndhold.innerHTML = viste.length ? `<div class="tabel-hylster"><table class="tabel tabel--trup tabel--brutto">
            <thead><tr><th>Spiller</th><th>Gruppe</th><th class="tal" title="Tilmeldingsniveau ved sæsonstart">Niveau 1/7</th><th class="tal sd">Single / double</th>
                <th>Normalt hold</th><th class="tal" title="Holdkampe for klubben i sæsonen">Holdkampe</th><th>Sidst</th><th>${uge ? `Uge ${ugeNr(uge)}` : 'Runden'}</th><th></th></tr></thead>
            <tbody>${viste.map((s) => `<tr data-id="${esc(s.id)}">
                <td class="navn" data-etiket="Spiller"><a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a>${s.kilde ? ` <span class="maerke">${esc(s.kilde)}</span>` : ''}</td>
                <td data-etiket="Gruppe">${esc(s.gruppe)}${s.profil && s.profil.bogstav ? ` ${esc(s.profil.bogstav)}` : ''}</td>
                <td class="tal" data-etiket="Niveau 1/7">${p(s, 'niveauStart')}</td>
                <td class="tal sd" data-etiket="Single / double">${p(s, 'single')} / ${p(s, 'double')}</td>
                <td data-etiket="Normalt hold">${esc(s.vant || '–')}</td>
                <td class="tal" data-etiket="Holdkampe">${s.kampe}</td>
                <td data-etiket="Sidst">${dato(s.sidst)}</td>
                <td data-etiket="Runden">${s.ab.length ? `<span class="maerke maerke--advarsel">Afbud ${esc(s.ab.map(afbudTekst).join(', '))}</span>` : ''}${s.sat.length
                    ? ` <span class="maerke maerke--sat">Sat på ${esc(s.sat.join(' og '))}</span>` : ''}${s.ledig ? (uge ? 'Ledig' : '–') : ''}</td>
                <td class="c-brutto"><button type="button" class="tekstknap" data-brutto-afbud>Afbud …</button>
                    <select class="brutto-trup" aria-label="Læg ${esc(s.navn)} i en trup"><option value="">Læg i trup …</option>${holdValg.map((h) => `<option value="${esc(h.noegle)}">${esc(h.noegle)}</option>`).join('')}</select></td>
            </tr>`).join('')}</tbody></table></div>`
            : '<p class="ingen">Ingen spillere i det valgte udsnit.</p>';

        const kommende = alleAfbud().filter((a) => a.til >= idagIso());
        el.bruttoAfbud.innerHTML = `<div class="titel"><h2>Afbud</h2></div>${kommende.length
            ? `<ul class="afbudliste">${kommende.map((a) => `<li><strong>${esc(a.navn)}</strong> ${esc(afbudTekst(a))}${a.af ? ` <small>· noteret af ${esc(lederNavn(a.af))}</small>` : ''}
                <button type="button" class="tekstknap" data-afbud-fjern="${a.id}">Fjern</button></li>`).join('')}</ul>`
            : '<p class="panel-sub">Ingen afbud noteret. Brug "Afbud …" ud for en spiller, når vedkommende ikke kan en dag eller en weekend.</p>'}`;

        // Point for de viste — i bidder, så badmintonplayer.dk ikke belastes
        const mangler = viste.filter((s) => !s.profil && !bruttoForsoegt.has(s.id)).map((s) => s.id);
        el.bruttoStatus.innerHTML = bruttoNote || (!bruttoHenter && mangler.length > 0 && bruttoForsoegt.size
            ? `Point mangler for ${mangler.length} af de viste. <button type="button" class="tekstknap" id="bruttoFlere">Hent point for de næste ${Math.min(mangler.length, BRUTTO_MAKS)}</button>` : '');
        if (!bruttoHenter && mangler.length && !bruttoForsoegt.size) hentBruttoPoint(mangler);
    }

    async function hentBruttoPoint(ids) {
        const gen = ++bruttoGen;
        const aktuel = () => gen === bruttoGen && bruttoAktiv;
        const del = ids.slice(0, BRUTTO_MAKS);
        del.forEach((id) => bruttoForsoegt.add(id));
        bruttoHenter = true; bruttoNote = '';
        const r = await hentProfiler(del, (n, total) => {
            if (!aktuel()) return;
            bar(el.bruttoBar, n, total);
            if (n < total) el.bruttoStatus.textContent = `Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`;
        }, aktuel);
        if (gen !== bruttoGen) return;
        bruttoHenter = false;
        bar(el.bruttoBar, 1, 1);
        if (r.afvist) bruttoNote = 'Der er hentet mange spillere fra denne forbindelse. Prøv igen om lidt.';
        tegnBrutto();
    }

    async function bruttoForrigeSaeson() {
        const gen = ++bruttoGen;
        const aktuel = () => gen === bruttoGen && bruttoAktiv;
        el.bruttoForrige.disabled = true;
        const f = await hentForrigeSaeson((t) => { if (aktuel()) el.bruttoStatus.textContent = t; }, aktuel);
        el.bruttoForrige.disabled = false;
        if (!aktuel()) return;
        bruttoHenter = false;
        bruttoNote = f ? '' : 'Sidste sæson kunne ikke hentes.';
        vis(el.bruttoForrige, !f);
        bruttoForsoegt.clear();
        tegnBrutto();
    }

    /** Åbn holdet, og læg spilleren i dets trup. */
    async function laegITrup(noegle, s) {
        await hentGemte();
        bruttoAktiv = false; bruttoGen++;
        vis(el.brutto, false);
        vaelgHold(noegle);
        if (!hold) return;
        if (trup.some((t) => t.id === s.id)) { el.tilfoejNote.textContent = `${s.navn} står allerede i truppen.`; return; }
        if (trup.length >= 30) { el.tilfoejNote.textContent = 'Truppen er fuld.'; return; }
        const snap = foerSkift();
        const p = profilCache.get(s.id) || null;
        const ny = { id: s.id, navn: s.navn, kampe: 0, sidst: '', koen: s.koen || null, kan: !afbudDag(s.id, kampDagNu()).length, profil: p, manuel: {}, status: p ? 'klar' : 'henter', reserve: '' };
        trup.push(ny);
        beroert = true; forslag = [];
        tegnAlt();
        el.tilfoejNote.textContent = `${s.navn} er lagt i truppen.`;
        if (ny.kan) trupSkift(snap, [ny], []);
        hentPoint();
    }

    // ── Klub ────────────────────────────────────────────────────────────────
    async function soeg(e) {
        if (e) e.preventDefault();
        const q = el.klub.value.trim();
        if (q.length < 2) return;
        el.soegKnap.disabled = true;
        besked('Søger …');
        vis(el.klubValg, false);
        try {
            const { status, json } = await api(`/api/clubs?q=${encodeURIComponent(q)}`);
            if (status !== 200) return besked(json.fejl || 'Søgningen fejlede.', true);
            const klubber = json.klubber || [];
            if (!klubber.length) return besked('Ingen klubber matcher. Prøv en anden stavemåde.', true);
            if (klubber.length === 1) return vaelgKlub(klubber[0]);
            besked('');
            el.klubliste.innerHTML = klubber.map((k, i) => `<button type="button" class="klubvalg" data-i="${i}">${esc(k.navn)}</button>`).join('');
            el.klubliste.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => vaelgKlub(klubber[Number(b.dataset.i)])));
            vis(el.klubValg, true);
        } catch {
            besked('Kunne ikke få forbindelse. Prøv igen.', true);
        } finally {
            el.soegKnap.disabled = false;
        }
    }

    function vaelgKlub(k) {
        klub = { id: String(k.id), navn: k.navn };
        hold = null; ops = null; trup = [];
        el.klub.value = k.navn;
        vis(el.klubValg, false);
        hentKlub();
    }

    async function hentKlub() {
        const gen = ++hentGen;
        clearTimeout(pollTimer);
        if (!ligeOpdateret) foelgOpdatering(null);
        besked('');
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, false);
        const sti = `/api/opstilling/klub?clubId=${encodeURIComponent(klub.id)}&clubName=${encodeURIComponent(klub.navn)}&season=${saeson}`;
        let svar;
        try { svar = await api(sti); } catch { return besked('Kunne ikke få forbindelse. Prøv igen.', true); }
        if (gen !== hentGen) return;

        if (svar.status === 200) {
            vis(el.fremdrift, false);
            data = svar.json.data;
            klub.navn = data.klub || klub.navn;
            saedvanlig = null;
            lager.skriv((d) => { d.klub = { id: klub.id, navn: klub.navn }; });
            vis(el.husket, false);
            await hentGemte();
            if (gen !== hentGen) return;
            skrivUrl();
            visHoldliste(svar.json);
            return foelgOpdatering(svar.json.job, gen, svar.json.alderTimer);
        }
        if (svar.status === 202) return foelgJob(svar.json.job, gen);
        vis(el.fremdrift, false);
        besked(svar.json.fejl || 'Kunne ikke hente klubben.', true);
    }

    const FASER = { 'i kø': 'Venter i kø', starter: 'Starter', raekker: 'Finder klubbens rækker', hold: 'Finder holdene', kampprogram: 'Henter kampprogrammer', holdsedler: 'Læser holdsedler' };

    /** Hvor langt en indsamling er, 0–100: faserne vægtes efter, hvor længe de plejer at tage. */
    function jobProcent(j) {
        const andel = j.total ? j.faerdig / j.total : 0;
        const vaegt = { raekker: [0, 0.02], hold: [0.02, 0.15], kampprogram: [0.15, 0.3], holdsedler: [0.3, 1] }[j.fase] || [0, 0];
        return Math.round((vaegt[0] + (vaegt[1] - vaegt[0]) * andel) * 100);
    }

    /**
     * Gamle kampdata vises med det samme, mens friske hentes i baggrunden. En fast bjælke
     * nederst siger det tydeligt hele vejen: hvor gamle de viste data er, hvor langt
     * hentningen er, og hvad der sker, når den er færdig. Intet skifter under en, der er
     * ved at sætte et hold: kun holdlisten opdateres af sig selv — ellers vælger man selv.
     */
    let opdTimer = null, opdSkjul = null, ligeOpdateret = false;
    const paaHoldlisten = () => !el.holdValg.hidden;
    function opdStand(stand, html) {
        el.opdatering.dataset.stand = stand;
        el.opdateringTekst.innerHTML = html;
        vis(el.opdateringFill.parentNode, stand === 'henter');
        vis(el.opdatering, true);
    }
    function foelgOpdatering(job, gen, alderTimer) {
        clearTimeout(opdTimer); clearTimeout(opdSkjul);
        if (!job) {
            // Lige skiftet til friske data på holdlisten: sig det, så ændringen ikke kommer bag på nogen
            if (ligeOpdateret) {
                ligeOpdateret = false;
                opdStand('klar', '<strong>Kampdata er opdateret.</strong> Holdlisten viser nu de nyeste kampe og resultater.');
                opdSkjul = setTimeout(() => vis(el.opdatering, false), 8000);
            } else vis(el.opdatering, false);
            return;
        }
        const alder = alderTimer == null ? '' : alderTimer < 1 ? ' fra for under en time siden' : alderTimer < 48 ? ` fra for ${alderTimer} timer siden` : ` fra for ${Math.round(alderTimer / 24)} dage siden`;
        const tegn = (j) => {
            const pct = Math.min(99, jobProcent(j));
            el.opdateringFill.style.width = `${Math.max(3, pct)}%`;
            const hvor = j.status === 'venter' ? 'venter i kø' : `${(FASER[j.fase] || j.fase).toLowerCase()}${j.total ? `, ${j.faerdig} af ${j.total}` : ''} · ${pct} %`;
            opdStand('henter', `<strong>Du ser kampdata${alder}.</strong> Nye hentes nu hos badmintonplayer.dk — ${esc(hvor)}.
                <span class="opdatering-note">${paaHoldlisten() ? 'Holdlisten opdateres af sig selv, når de er hentet.' : 'Intet ændrer sig, mens du arbejder. Du vælger selv, hvornår de nye data indlæses.'}</span>`);
        };
        tegn(job);
        const spoerg = async () => {
            let svar;
            try { svar = await api(`/api/jobs/${encodeURIComponent(job.id)}`); } catch { opdTimer = setTimeout(spoerg, 5000); return; }
            if (gen !== hentGen) return;
            const j = svar.status === 200 ? svar.json.job : null;
            if (!j || j.status === 'fejlet') {
                opdStand('fejl', '<strong>De nye kampdata kunne ikke hentes.</strong> Du ser stadig de gamle. Prøv at genindlæse siden om lidt.');
                return;
            }
            if (j.status === 'færdig') {
                // På holdlisten forstyrrer det ingen at skifte data ud; midt i et hold spørges der først
                if (paaHoldlisten()) { ligeOpdateret = true; return hentKlub(); }
                opdStand('klar', `<strong>Nye kampdata er hentet.</strong> Du arbejder stadig på de gamle.
                    <button type="button" class="knap knap--sekundaer" id="indlaes">Indlæs de nye</button>
                    <span class="opdatering-note">Din opstilling og dine valg bevares.</span>`);
                $('indlaes').addEventListener('click', async () => { await Promise.race([gemStraks(), pause(4000)]); forladOk = true; location.reload(); });
                return;
            }
            tegn(j);
            opdTimer = setTimeout(spoerg, 2500);
        };
        opdTimer = setTimeout(spoerg, 2500);
    }

    function foelgJob(job, gen) {
        vis(el.fremdrift, true);
        const tegn = (j) => {
            el.fremdriftTekst.textContent = j.status === 'venter' && j.koePlads
                ? `Venter i kø — ${j.koePlads} foran.`
                : `${FASER[j.fase] || j.fase} …`;
            const pct = jobProcent(j);
            el.barFill.style.width = `${pct}%`;
            el.fremdriftMeta.textContent = j.total ? `${j.faerdig} af ${j.total} · ${pct} %` : '';
        };
        tegn(job);
        const spoerg = async () => {
            if (gen !== hentGen) return;
            let svar;
            try { svar = await api(`/api/jobs/${encodeURIComponent(job.id)}`); } catch { pollTimer = setTimeout(spoerg, 4000); return; }
            if (gen !== hentGen) return;
            if (svar.status !== 200) return hentKlub();
            const j = svar.json.job;
            if (j.status === 'færdig') return hentKlub();
            if (j.status === 'fejlet') { vis(el.fremdrift, false); return besked(`Indsamlingen fejlede: ${j.fejl || 'ukendt fejl'}`, true); }
            tegn(j);
            pollTimer = setTimeout(spoerg, 2500);
        };
        pollTimer = setTimeout(spoerg, 2500);
    }

    // ── Holddannelse: sæsonens ønskede hold, og hvem der skal på dem ─────────
    // Reglerne og Auto ligger i holddannelse.js. Planen gemmes i klubbens database
    // (routes/hold.js) og deles af klubbens holdledere.
    const HD = window.Holddannelse;
    let hdAktiv = false, hdGen = 0, hdPointGen = 0, hdSaeson = null, hdPlan = null, hdVersion = 0;
    let hdFoer = null, hdNoter = [], hdGrunde = new Map(), hdNote = '', hdRet = '', hdHenter = false;
    let hdGemTimer = null, hdUgemt = false, hdGemTekst = '', hdGemLoefte = Promise.resolve();
    const hdForsoegt = new Set(), hdAabne = new Set();   // hold, hvor "Pladser og holdfællesskab" er slået ud
    let hdUdgave = 1, hdAnden = null;                     // planen findes i to udgaver: den viste og den anden
    const hdBogstav = (u) => 'AB'[u - 1];
    const hdValgt = new Set();                            // flueben: spillere, der skal sættes sammen
    const hdTom = () => ({ hold: [], laas: [], ude: [], manuel: {}, ekstra: [], sammen: [] });
    const hdLaes = (d) => ({ ...hdTom(), ...(d && typeof d === 'object' ? d : {}) });

    /** Alle spillere, planen kan bruge: bruttogruppen og dem, holdlederne selv har tilføjet. */
    function hdSpillere() {
        const m = new Map(bruttoSpillere().map((s) => [s.id, s]));
        for (const e of hdPlan.ekstra) {
            if (m.has(e.id)) continue;
            const p = profilCache.get(e.id) || null;
            m.set(e.id, { id: e.id, navn: (p && p.navn) || e.navn || `Spiller ${e.id}`, koen: null, profil: p, kilde: 'tilføjet her' });
        }
        const ud = {};
        for (const s of m.values()) {
            const man = hdPlan.manuel[s.id] || {}, p = s.profil;
            const hentet = p && typeof p.niveauStart === 'number' ? p.niveauStart : null;
            ud[s.id] = {
                id: s.id, navn: s.navn, kilde: s.kilde || '',
                alder: man.alder || (p && R.ALDER_RANG[p.alder] ? p.alder : null),
                koen: man.koen || s.koen || null,
                niveau: typeof man.niveau === 'number' ? man.niveau : hentet,
                bogstav: p ? p.bogstav : null,
                hentet, harProfil: !!p, rettet: Object.keys(man).length > 0
            };
        }
        return ud;
    }
    const hdPaa = () => { const m = new Map(); for (const h of hdPlan.hold) for (const id of h.spillere) m.set(id, h.id); return m; };
    const hdGruppeAf = (id) => hdPlan.sammen.find((g) => g.spillere.includes(id)) || null;
    const hdMedlemmer = (id) => { const g = hdGruppeAf(id); return g ? g.spillere.slice() : [id]; };
    const hdHoldNavn = (h, nr) => `${HD.raekkeTekst(h)} — hold ${nr[h.id]}`;
    const hdInfo = (s) => [s.alder || 'gruppe?', s.koen === 'K' ? 'pige' : (s.koen === 'M' ? 'dreng' : 'køn?')].join(' · ');
    const hdPoint = (s) => (typeof s.niveau === 'number' ? nf.format(s.niveau) : (hdHenter && !hdForsoegt.has(s.id) ? '…' : '–'));

    function lukDannelse() {
        if (hdAktiv) { hdAktiv = false; hdGen++; hdPointGen++; hdGemNu(); }
        vis(el.dannelse, false);
    }

    async function visDannelse(f) {
        bruttoAktiv = false; bruttoGen++; kalenderAktiv = false; overblikAktiv = false; overblikGen++;
        hold = null; ops = null; trup = []; clearTimeout(pointTimer);
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, false); vis(el.kalender, false); vis(el.brutto, false);
        hdAktiv = true;
        vis(el.dannelse, true);
        el.hdNavn.textContent = `${data.klub} — holddannelse`;
        const naeste = String(Number(saeson) + 1);
        el.hdSaeson.innerHTML = [saeson, naeste].map((s) => `<option value="${s}">${s}/${Number(s) + 1}</option>`).join('');
        hdSaeson = f && f.hs === naeste ? naeste : saeson;
        hdUdgave = f && f.hu === '2' ? 2 : 1;
        el.hdSaeson.value = hdSaeson;
        el.hdRaekke.innerHTML = HD.ALDRE.map((a) => `<optgroup label="${a}">${HD.raekker().filter((r) => r.alder === a)
            .map((r) => `<option value="${esc(r.noegle)}">${esc(r.tekst)}</option>`).join('')}</optgroup>`).join('');
        el.hdSoeg.value = '';
        hdNote = ''; hdRet = ''; hdGemTekst = '';
        skrivUrl();
        await hdHent();
    }

    async function hdHent() {
        const gen = ++hdGen;
        hdPlan = null; hdFoer = null; hdNoter = []; hdGrunde = new Map(); hdValgt.clear();
        el.hdStatus.classList.remove('fejl');
        el.hdStatus.textContent = 'Henter planen …';
        el.hdHold.innerHTML = ''; el.hdLedige.innerHTML = '';
        hdAnden = null;
        const sti = (u) => `/api/hold/holddannelse?saeson=${encodeURIComponent(hdSaeson)}&udgave=${u}`;
        const [r, r2] = await Promise.all([api(sti(hdUdgave)).catch(() => null), api(sti(3 - hdUdgave)).catch(() => null)]);
        if (gen !== hdGen || !hdAktiv) return;
        if (!r || r.status !== 200) {
            el.hdStatus.classList.add('fejl');
            el.hdStatus.textContent = (r && r.json.error) || 'Planen kunne ikke hentes — prøv igen.';
            return;
        }
        hdPlan = hdLaes(r.json.data);
        hdAnden = r2 && r2.status === 200 && r2.json.data ? hdLaes(r2.json.data) : null;
        hdFlet();
        hdVersion = r.json.version || 0;
        hdGemTekst = r.json.aendretAf ? `Sidst gemt af ${lederNavn(r.json.aendretAf)}` : '';
        tegnDannelse();
        hdSidsteSaeson();
    }

    /** I starten af en sæson er der næsten ingen holdkampe endnu: så bygges truppen af sidste sæsons. */
    let hdHenterForrige = false;
    const faaSpillere = () => data.spillere.filter((s) => s.aargange.some(erU)).length < 20;
    async function hdSidsteSaeson() {
        if (forrigeSaeson.has(klub.id) || !faaSpillere() || hdHenterForrige) return;
        hdHenterForrige = true;
        const klubVed = klub;
        const f = await hentForrigeSaeson((t) => { if (hdAktiv) el.hdStatus.textContent = t; }, () => klub === klubVed);
        hdHenterForrige = false;
        if (!hdAktiv || klub !== klubVed) return;
        hdForsoegt.clear();
        hdNote = f ? 'Truppen er bygget af sidste sæsons holdkampe, fordi der kun er spillet få i den nye sæson.' : 'Sidste sæsons spillere kunne ikke hentes — prøv igen om lidt.';
        tegnDannelse();
    }

    /**
     * Det, holdlederne har rettet om spillerne (point, alder, køn) og dem, de selv har tilføjet,
     * gælder i begge udgaver: det, den anden udgave ved og denne mangler, tages med.
     */
    function hdFlet() {
        if (!hdAnden || !hdPlan) return;
        for (const id of Object.keys(hdAnden.manuel)) if (!hdPlan.manuel[id]) hdPlan.manuel[id] = { ...hdAnden.manuel[id] };
        for (const e of hdAnden.ekstra) if (hdPlan.ekstra.length < 100 && !hdPlan.ekstra.some((x) => x.id === e.id)) hdPlan.ekstra.push({ ...e });
    }

    function hdGemSnart() {
        hdUgemt = true; hdGemTekst = 'Gemmer …';
        clearTimeout(hdGemTimer);
        hdGemTimer = setTimeout(hdGemNu, 800);
    }
    function hdGemNu() {
        clearTimeout(hdGemTimer);
        hdGemLoefte = hdGemLoefte.then(hdSend, hdSend);
        return hdGemLoefte;
    }
    async function hdSend() {
        if (!hdUgemt || !hdPlan) return;
        hdUgemt = false;
        const plan = hdPlan;
        const body = JSON.stringify({ saeson: hdSaeson, udgave: hdUdgave, data: plan, version: hdVersion });
        let r;
        try {
            r = await api('/api/hold/holddannelse', {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 50000
            });
        } catch { r = null; }
        if (plan !== hdPlan) return;                 // en anden sæson eller plan er åbnet imens
        if (r && r.status === 200) {
            hdVersion = r.json.version;
            hdGemTekst = hdUgemt ? 'Gemmer …' : 'Gemt';
        } else if (r && r.status === 409 && r.json.nu) {
            hdPlan = hdLaes(r.json.nu.data); hdVersion = r.json.nu.version || 0;
            hdFlet();
            hdUgemt = false; hdFoer = null; hdNoter = []; hdGrunde = new Map(); hdRet = ''; hdValgt.clear();
            hdGemTekst = '';
            hdNote = `${r.json.nu.aendretAf ? lederNavn(r.json.nu.aendretAf) : 'En anden holdleder'} har ændret planen imens — den nyeste er hentet, og din seneste ændring er ikke med.`;
        } else {
            hdUgemt = true;
            hdGemTekst = (r && r.json.error) || 'Ikke gemt endnu — prøver igen af sig selv';
            if (!r || r.status >= 500 || r.status === 429) { clearTimeout(hdGemTimer); hdGemTimer = setTimeout(hdGemNu, 5000); }
        }
        if (hdAktiv) tegnDannelse();
    }

    /** Efter en ændring af planen: gem og tegn. */
    function hdAendret(note) {
        if (note !== undefined) hdNote = note;
        hdGemSnart();
        tegnDannelse();
    }

    function hdFlyt(id, holdId, laas) {
        for (const h of hdPlan.hold) h.spillere = h.spillere.filter((x) => x !== id);
        hdPlan.laas = hdPlan.laas.filter((x) => x !== id);
        const h = hdPlan.hold.find((x) => x.id === holdId);
        if (h) {
            h.spillere.push(id);
            hdPlan.ude = hdPlan.ude.filter((x) => x !== id);
            if (laas) hdPlan.laas.push(id);      // sat på med hånden: Auto lader spilleren stå
        }
        hdGrunde.delete(id);
    }

    /** Flyt en spiller — og hele gruppen, hvis spilleren er sat sammen med andre. */
    function hdFlytSamlet(id, holdId) {
        const g = hdGruppeAf(id), h = hdPlan.hold.find((x) => x.id === holdId) || null;
        if (!g) { hdFlyt(id, holdId, true); return hdAendret(''); }
        const navn = HD.gruppeNavn(g.id);
        if (h) {
            const fejl = HD.kanSammen(h, hdPlan, hdSpillere(), g);
            if (fejl) return hdAendret(`Gruppe ${navn} kan ikke stå samlet på ${hdHoldNavn(h, HD.numre(hdPlan.hold))} — ${fejl}. Ingen er flyttet.`);
        }
        for (const x of g.spillere) hdFlyt(x, holdId, true);
        hdAendret(h ? `Gruppe ${navn} er flyttet samlet til ${hdHoldNavn(h, HD.numre(hdPlan.hold))} og låst dér.` : `Gruppe ${navn} er taget af holdet samlet.`);
    }

    /** Tag en spiller ud af sin gruppe. En gruppe på én er ingen gruppe. → besked */
    function hdForlad(id) {
        const g = hdGruppeAf(id);
        if (!g) return '';
        const navn = HD.gruppeNavn(g.id);
        g.spillere = g.spillere.filter((x) => x !== id);
        if (g.spillere.length >= 2) return `Spilleren er taget ud af gruppe ${navn}.`;
        hdPlan.sammen = hdPlan.sammen.filter((x) => x !== g);
        return `Gruppe ${navn} er opløst.`;
    }

    /** En gruppe står samlet på ét hold eller slet ikke: er den delt, tages alle af holdene. → antal grupper */
    function hdSamlGrupper() {
        const paa = hdPaa();
        let n = 0;
        for (const g of hdPlan.sammen) {
            const steder = new Set(g.spillere.map((id) => paa.get(id) || ''));
            if (steder.size <= 1) continue;
            g.spillere.forEach((id) => hdFlyt(id, '', false));
            n++;
        }
        return n;
    }

    /** Sæt de afkrydsede spillere sammen, så de kommer på samme hold. */
    function hdSaetSammen() {
        const S = hdSpillere();
        const ids = [...hdValgt].filter((id) => S[id] && !hdGruppeAf(id));
        if (ids.length < 2) return hdAendret('Sæt flueben ved mindst to spillere, der skal på samme hold.');
        if (ids.length > HD.MAKS_I_GRUPPE) return hdAendret(`Der kan højst være ${HD.MAKS_I_GRUPPE} spillere i en gruppe.`);
        if (hdPlan.sammen.length >= HD.MAKS_GRUPPER) return hdAendret(`Der kan højst være ${HD.MAKS_GRUPPER} grupper i planen.`);
        let n = 1;
        while (hdPlan.sammen.some((g) => g.id === `g${n}`)) n++;
        const g = { id: `g${n}`, spillere: ids }, navn = HD.gruppeNavn(g.id);
        const m = HD.gruppeMaal(g, S);
        if (m.fejl) return hdAendret(`Spillerne kan ikke sættes sammen: ${m.fejl}.`);
        hdPlan.sammen.push(g);
        hdPlan.ude = hdPlan.ude.filter((x) => !ids.includes(x));
        hdValgt.clear();
        const delt = hdSamlGrupper();
        hdAendret(`Gruppe ${navn} er sat sammen: ${ids.map((id) => S[id].navn).join(', ')}.`
            + (m.blandet ? ` ${m.op.map((s) => `${s.navn} (${s.alder})`).join(' og ')} rykkes op på et ${m.alder}-hold — det kan ændres under "Sat sammen".` : '')
            + (delt ? ' Spillerne stod ikke på samme hold og er taget af holdene — tryk "Fordel med Auto", eller sæt gruppen på et hold.' : ''));
    }

    function tegnValg() {
        const n = [...hdValgt].length;
        vis(el.hdValgBar, n > 0);
        el.hdValgTekst.textContent = n === 1 ? '1 spiller valgt — vælg mindst én til' : `${n} spillere valgt`;
        el.hdSaml.disabled = n < 2;
    }

    /** Gør den viste udgave til en kopi af den anden — navnet beholdes. */
    async function hdKopierUdgave() {
        if (!hdPlan || !hdAnden) return;
        const her = hdBogstav(hdUdgave), der = hdBogstav(3 - hdUdgave);
        if (hdPlan.hold.length && !confirm(`Erstat udgave ${her} med en kopi af udgave ${der}? Holdene i udgave ${her} forsvinder (det kan fortrydes med "Fortryd").`)) return;
        await hdGemNu();
        if (!hdPlan || !hdAnden) return;
        const foer = JSON.stringify(hdPlan), navn = hdPlan.navn;
        hdPlan = hdLaes(JSON.parse(JSON.stringify(hdAnden)));
        if (navn) hdPlan.navn = navn; else delete hdPlan.navn;
        hdFoer = foer; hdNoter = []; hdGrunde = new Map(); hdValgt.clear(); hdRet = '';
        hdAendret(`Udgave ${her} er nu en kopi af udgave ${der}. Ret til her — udgave ${der} ændres ikke.`);
    }

    /** Tilmeldingslisten og holdene på papir: bygges til udskrift og vises kun dér. */
    function hdUdskriv() {
        if (!hdPlan) return;
        const S = hdSpillere(), nr = HD.numre(hdPlan.hold), holdene = HD.sorter(hdPlan.hold);
        const paa = hdPaa(), ude = new Set(hdPlan.ude), gruppe = new Map();
        for (const g of hdPlan.sammen) for (const id of g.spillere) gruppe.set(id, HD.gruppeNavn(g.id));
        const efterStyrke = (a, b) => (b.niveau || 0) - (a.niveau || 0) || a.navn.localeCompare(b.navn, 'da');
        const tal = (s) => (typeof s.niveau === 'number' ? nf.format(s.niveau) : '–');
        const koen = (s) => (s.koen === 'K' ? 'Pige' : (s.koen === 'M' ? 'Dreng' : '–'));
        const tjek = new Map(holdene.map((h) => [h.id, HD.tjek(h, S, hdPlan.sammen)]));
        const status = (h, t) => [h.faelles ? 'Holdfællesskab' : '', t.status === 'fejl' ? 'Tjek holdet' : '', t.mangler ? `Mangler ${t.mangler}` : '', t.loft != null && t.sum > t.loft ? 'Over loftet' : ''].filter(Boolean).join(' · ');
        const ledige = Object.values(S).filter((s) => !paa.has(s.id) && !ude.has(s.id)).sort((a, b) => (R.ALDER_RANG[a.alder] || 9) - (R.ALDER_RANG[b.alder] || 9) || efterStyrke(a, b));
        const prAlder = HD.ALDRE.map((a) => [a, holdene.filter((h) => h.alder === a).length]).filter((x) => x[1]);
        el.hdPrint.innerHTML = `
            <h1>${esc(data.klub)} — holdtilmelding ${esc(hdSaeson)}/${Number(hdSaeson) + 1}</h1>
            <p class="hdp-sub">Udgave ${hdBogstav(hdUdgave)}${hdPlan.navn ? ` — ${esc(hdPlan.navn)}` : ''} · udskrevet ${new Date().toLocaleDateString('da-DK')} · ${holdene.length} hold · ${paa.size} spillere på hold</p>
            <h2>Hold, der skal tilmeldes</h2>
            <p class="hdp-sub">${prAlder.map(([a, n]) => `${a}: ${n} hold`).join(' · ')}</p>
            <table><thead><tr><th>Række</th><th>Hold i aldersgruppen</th><th>Spillere</th><th>Niveaupoint</th><th>Bemærkning</th></tr></thead>
            <tbody>${holdene.map((h) => { const t = tjek.get(h.id); return `<tr><td>${esc(HD.raekkeTekst(h))}</td><td>Hold ${nr[h.id]}</td><td>${t.antal} af ${HD.pladserIAlt(h)}</td>
                <td>${nf.format(t.sum)}${t.loft != null ? ` af ${nf.format(t.loft)}` : ' (intet loft)'}</td><td>${esc(status(h, t))}</td></tr>`; }).join('')}</tbody></table>
            <div class="hdp-ny"><h2>Holdene</h2>
            ${holdene.map((h) => {
        const t = tjek.get(h.id), taeller = new Set(t.taeller);
        const sp = h.spillere.map((id) => S[id] || { id, navn: `Spiller ${id}` }).sort(efterStyrke);
        return `<section class="hdp-hold"><h3>${esc(hdHoldNavn(h, nr))}${status(h, t) ? ` <small>${esc(status(h, t))}</small>` : ''}</h3>
                <p class="hdp-sub">${nf.format(t.sum)}${t.loft != null ? ` af ${nf.format(t.loft)}` : ''} niveaupoint${t.loft == null ? ' · intet loft' : ''}</p>
                ${sp.length ? `<table><thead><tr><th>Spiller</th><th>Gruppe</th><th>Køn</th><th>Niveau 1/7</th><th></th></tr></thead><tbody>${sp.map((s) => `<tr><td>${esc(s.navn)}</td><td>${esc(s.alder || '–')}</td><td>${koen(s)}</td><td>${tal(s)}</td>
                    <td>${[taeller.has(s.id) ? '' : 'reserve', gruppe.has(s.id) ? `sat sammen (${gruppe.get(s.id)})` : ''].filter(Boolean).join(' · ')}</td></tr>`).join('')}</tbody></table>` : '<p>Ingen spillere endnu.</p>'}
                ${t.fund.filter((f) => f.niveau !== 'info').length ? `<ul>${t.fund.filter((f) => f.niveau !== 'info').map((f) => `<li>${esc(f.tekst)}</li>`).join('')}</ul>` : ''}
            </section>`;
    }).join('')}</div>
            ${ledige.length ? `<section class="hdp-hold"><h2>Ikke placeret (${ledige.length})</h2>
                <table><thead><tr><th>Spiller</th><th>Gruppe</th><th>Køn</th><th>Niveau 1/7</th><th>Bemærkning</th></tr></thead><tbody>${ledige.map((s) => `<tr><td>${esc(s.navn)}</td><td>${esc(s.alder || '–')}</td><td>${koen(s)}</td><td>${tal(s)}</td><td>${esc(hdGrunde.get(s.id) || '')}</td></tr>`).join('')}</tbody></table></section>` : ''}
            <p class="hdp-sub">Niveaupoint er tilmeldingsniveauet ved sæsonstart (1. juli), som det stod på badmintonplayer.dk, da listen blev lavet. Kun holdene tilmeldes på badmintonplayer.dk — spillerne er klubbens egen plan.</p>`;
        document.body.classList.add('hd-udskriver');
        window.print();
    }
    window.addEventListener('afterprint', () => document.body.classList.remove('hd-udskriver'));

    function hdKoerAuto() {
        const S = hdSpillere();
        hdFoer = JSON.stringify(hdPlan);
        const r = HD.auto(hdPlan, S);
        for (const h of hdPlan.hold) h.spillere = r.hold[h.id] || [];
        hdNoter = r.noter;
        hdGrunde = new Map(r.tilovers.map((t) => [t.id, t.grund]));
        const antal = hdPlan.hold.reduce((a, h) => a + h.spillere.length, 0);
        hdAendret(`Auto har fordelt ${antal} ${antal === 1 ? 'spiller' : 'spillere'} på ${hdPlan.hold.length} hold. Låste spillere er blevet stående.`);
    }

    /** Lad siden finde ud af, hvilke hold de ikke-placerede spillere rækker til. */
    function hdForeslaa() {
        const S = hdSpillere();
        const typer = [...el.hdTyper.querySelectorAll('input:checked')].map((i) => i.value);
        const r = HD.foreslaa(hdPlan, S, typer);
        if (!r.hold.length) return hdAendret('Der er ikke spillere nok med niveaupoint til at foreslå flere hold.');
        hdFoer = JSON.stringify(hdPlan);
        hdPlan.hold.push(...r.hold);
        hdNoter = r.hold.flatMap((h) => HD.tjek(h, S, hdPlan.sammen).fund.filter((f) => /^Gruppe /.test(f.tekst)).map((f) => f.tekst));
        hdGrunde = new Map(r.tilovers.map((t) => [t.id, t.grund]));
        const antal = r.hold.reduce((a, h) => a + h.spillere.length, 0);
        const mangler = r.hold.filter((h) => HD.tjek(h, S).mangler).length;
        const pr = new Map();
        for (const h of r.hold) pr.set(h.type, (pr.get(h.type) || 0) + 1);
        const fordelt = pr.size > 1 ? ` (${[...pr].map(([t, n]) => `${n} × ${(R.TYPE_NAVN[t] || t).replace('U9 ', '')}`).join(', ')})` : '';
        hdAendret(`Forslag: ${r.hold.length} hold${fordelt} med ${antal} spillere${mangler ? `, heraf ${mangler} hold der mangler en spiller` : ''}. Ret til, lås dem, der skal ligge fast, og brug "Fordel med Auto", hvis I ændrer i holdene.`);
    }

    /** Sæsonens tilmeldte hold som udgangspunkt: holdene og dem, der oftest har spillet på dem. */
    function hdFraSaeson() {
        const vant = saedvanligeHold().bedst;
        let n = 0;
        for (const h of data.hold.filter((x) => erUngdom(x) && holdRaekke(x).understoettet).sort((a, b) => holdNr(a) - holdNr(b))) {
            const r = holdRaekke(h);
            const nyt = { id: `h${++n}`, alder: r.alder, type: r.type, bogstav: r.bogstav || '', faelles: !!h.faellesskab, spillere: [] };
            if (!HD.info(nyt).kendt || hdPlan.hold.length >= HD.MAKS_HOLD) continue;
            nyt.spillere = h.spillere.map((s) => String(s.id)).filter((id) => (vant.get(id) || vant.get(Number(id)) || {}).noegle === h.noegle).slice(0, HD.MAKS_PAA_HOLD);
            hdPlan.hold.push(nyt);
        }
        // Pladserne følger det, holdet har nu — dog mindst holdtypens grundtal (ikke for holdfællesskaber)
        const S = hdSpillere();
        for (const h of hdPlan.hold) {
            const i = HD.info(h), sp = h.spillere.map((id) => S[id]).filter(Boolean);
            const mindst = (v, g) => (h.faelles ? v : Math.max(v, g));
            if (i.koen) { h.pladserM = mindst(sp.filter((s) => s.koen === 'M').length, i.koen.M); h.pladserK = mindst(sp.filter((s) => s.koen === 'K').length, i.koen.K); }
            else h.pladser = mindst(sp.length, i.grund);
        }
        hdSamlGrupper();
        hdAendret(hdPlan.hold.length ? `${hdPlan.hold.length} hold er hentet fra sæson ${saeson}/${Number(saeson) + 1} med de spillere, der oftest har spillet på dem.` : 'Der var ingen ungdomshold at hente.');
    }

    function hdRetHtml(s) {
        const man = hdPlan.manuel[s.id] || {};
        return `<form class="hd-ret" data-id="${esc(s.id)}">
            <div class="felt felt--smal"><label>Niveaupoint ved sæsonstart</label>
                <input type="number" name="niveau" min="0" max="30000" step="1" inputmode="numeric" value="${typeof man.niveau === 'number' ? man.niveau : ''}" placeholder="${s.hentet != null ? `hentet: ${s.hentet}` : 'ukendt'}"></div>
            <div class="felt felt--smal"><label>Aldersgruppe</label>
                <select name="alder"><option value="">Som hentet</option>${HD.SPILLER_ALDRE.map((a) => `<option${man.alder === a ? ' selected' : ''}>${a}</option>`).join('')}</select></div>
            <div class="felt felt--smal"><label>Køn</label>
                <select name="koen"><option value="">Som hentet</option><option value="K"${man.koen === 'K' ? ' selected' : ''}>Pige</option><option value="M"${man.koen === 'M' ? ' selected' : ''}>Dreng</option></select></div>
            <button type="submit" class="knap knap--lille">Gem</button>
            <button type="button" class="knap knap--sekundaer knap--lille" data-hd="retluk">Annuller</button>
        </form>`;
    }

    function tegnDannelse() {
        if (!hdAktiv || !hdPlan) return;
        const S = hdSpillere(), paa = hdPaa(), nr = HD.numre(hdPlan.hold), laast = new Set(hdPlan.laas), ude = new Set(hdPlan.ude);
        const alle = Object.values(S);
        const holdene = HD.sorter(hdPlan.hold);
        const ledige = alle.filter((s) => !paa.has(s.id) && !ude.has(s.id));
        const navn = (s) => `<a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a>`;
        const efterStyrke = (a, b) => (b.niveau || 0) - (a.niveau || 0) || a.navn.localeCompare(b.navn, 'da');
        const gruppeAf = new Map();
        for (const g of hdPlan.sammen) for (const id of g.spillere) gruppeAf.set(id, g);
        const grFarve = (g) => (Number(g.id.slice(1)) - 1) % 6;
        const grMaerke = (id) => {
            const g = gruppeAf.get(id);
            if (!g) return '';
            const andre = g.spillere.filter((x) => x !== id).map((x) => (S[x] ? S[x].navn : `Spiller ${x}`));
            return ` <span class="hd-gr hd-gr--${grFarve(g)}" title="Sat sammen med ${esc(andre.join(', '))}">Gruppe ${HD.gruppeNavn(g.id)}</span>`;
        };
        const kryds = (s) => (s.mangler || gruppeAf.has(s.id) ? '' : `<input type="checkbox" class="hd-vaelg" aria-label="Vælg ${esc(s.navn)} til at blive sat sammen med andre" title="Vælg spillere, der skal på samme hold"${hdValgt.has(s.id) ? ' checked' : ''}> `);
        for (const id of [...hdValgt]) if (!S[id] || gruppeAf.has(id)) hdValgt.delete(id);

        el.hdMeta.textContent = [`${alle.length} spillere`, `${paa.size} på hold`, `${ledige.length} ikke placeret`, hdGemTekst].filter(Boolean).join(' · ');
        vis(el.hdFortryd, !!hdFoer);
        el.hdAuto.disabled = !hdPlan.hold.length;
        vis(el.hdFraSaeson, !hdPlan.hold.length && data.hold.some((h) => erUngdom(h) && holdRaekke(h).understoettet));
        el.hdNoter.innerHTML = hdNoter.length ? `<ul class="hd-noter">${hdNoter.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

        // ── Mangler oplysninger: uden aldersgruppe eller niveaupoint kommer spilleren ikke med i Auto ──
        const slaaetOp = (s) => s.harProfil || hdForsoegt.has(s.id);
        const ufuld = alle.filter((s) => !ude.has(s.id) && slaaetOp(s) && (!s.alder || !s.koen || typeof s.niveau !== 'number'))
            .sort((a, b) => a.navn.localeCompare(b.navn, 'da'));
        const tael = (f) => ufuld.filter(f).length;
        const uAlder = tael((s) => !s.alder), uKoen = tael((s) => !s.koen), uPoint = tael((s) => typeof s.niveau !== 'number');
        const udenfor = tael((s) => !s.alder || typeof s.niveau !== 'number');
        el.hdMangler.innerHTML = ufuld.length ? `<section class="hd-mangler" aria-label="Spillere, der mangler oplysninger">
            <h3>${ufuld.length} ${ufuld.length === 1 ? 'spiller mangler' : 'spillere mangler'} oplysninger</h3>
            <p>${[uAlder ? `${uAlder} mangler aldersgruppe` : '', uPoint ? `${uPoint} mangler niveaupoint` : '', uKoen ? `${uKoen} mangler køn` : ''].filter(Boolean).join(' · ')}.
                ${udenfor ? `<strong>${udenfor === 1 ? '1 spiller kommer' : `${udenfor} spillere kommer`} slet ikke med</strong>, når holdene fordeles eller foreslås — det kræver både aldersgruppe og niveaupoint. ` : ''}${uKoen ? 'Uden køn kan en spiller ikke komme på pigehold eller hold med drenge- og pigepladser (2+2, 4+2 og 4+3). ' : ''}Udfyld her, og tryk så "Fordel med Auto" igen — I skal ikke starte forfra.</p>
            <ul>${ufuld.map((s) => `<li data-id="${esc(s.id)}">
                <span class="hd-navn">${navn(s)}${paa.has(s.id) ? ' <small>står på et hold</small>' : ''}</span>
                ${!s.alder ? `<label>Aldersgruppe <select data-hd-mangel="alder"><option value="">Vælg …</option>${HD.SPILLER_ALDRE.map((a) => `<option>${a}</option>`).join('')}</select></label>` : ''}
                ${!s.koen ? '<label>Køn <select data-hd-mangel="koen"><option value="">Vælg …</option><option value="K">Pige</option><option value="M">Dreng</option></select></label>' : ''}
                ${typeof s.niveau !== 'number' ? '<label>Niveaupoint <input type="number" data-hd-mangel="niveau" min="0" max="30000" step="1" inputmode="numeric" placeholder="ved sæsonstart"></label>' : ''}
                <button type="button" class="tekstknap" data-hd="ude">Ikke med i år</button>
            </li>`).join('')}</ul>
        </section>` : '';

        // ── Holdene ──
        el.hdHold.innerHTML = holdene.length ? holdene.map((h) => {
            const i = HD.info(h), t = HD.tjek(h, S, hdPlan.sammen), p = HD.pladser(h), taeller = new Set(t.taeller);
            const sp = h.spillere.map((id) => S[id] || { id, navn: `Spiller ${id}`, mangler: true }).sort(efterStyrke);
            const andre = holdene.filter((x) => x.id !== h.id);
            const kanSaettes = ledige.filter((s) => HD.kanMed(s, h).ok).sort(efterStyrke);
            const maerke = t.status === 'fejl' ? '<span class="maerke maerke--fejl">Tjek holdet</span>'
                : t.status === 'mangler' ? `<span class="maerke maerke--advarsel">Mangler ${t.mangler}${h.faelles ? ' af klubbens' : ''}</span>`
                    : t.status === 'faelles' ? '<span class="maerke">Klubbens pladser er fyldt</span>' : '<span class="maerke maerke--sat">Holdet er sat</span>';
            const loft = t.loft != null ? `<strong class="${t.sum > t.loft ? 'hd-over' : ''}">${nf.format(t.sum)}</strong> af ${nf.format(t.loft)} niveaupoint` : `${nf.format(t.sum)} niveaupoint · intet loft`;
            const bedste = i.koen ? (i.drengMax != null ? ` · bedste dreng højst ${nf.format(i.drengMax)}, bedste pige højst ${nf.format(i.pigeMax)}` : '')
                : (i.bedsteMax != null ? ` · bedste spiller højst ${nf.format(i.bedsteMax)}` : '');
            const plads = (felt, etiket, v) => `<label class="hd-felt">${etiket}<input type="number" min="0" max="${HD.MAKS_PAA_HOLD}" step="1" inputmode="numeric" data-hd-felt="${felt}" value="${v}"></label>`;
            return `<article class="hd-hold hd-hold--${t.status}" data-hold="${esc(h.id)}">
                <header class="hd-hoved">
                    <h3>${esc(HD.raekkeTekst(h))} <span class="hd-nr">hold ${nr[h.id]}</span></h3>
                    <span>${h.faelles ? '<span class="maerke">Holdfællesskab — ikke færdigt</span>' : ''}${maerke}</span>
                </header>
                <p class="hd-tal">${loft}${bedste}</p>
                ${sp.length ? `<ul class="hd-spillere">${sp.map((s) => `<li data-id="${esc(s.id)}"${taeller.has(s.id) ? ' class="hd-taeller"' : ''}>
                    <span class="hd-navn">${kryds(s)}${s.mangler ? esc(s.navn) : navn(s)}${grMaerke(s.id)}${taeller.has(s.id) ? '' : ' <small>reserve</small>'}</span>
                    <span class="hd-point${s.rettet ? ' hd-rettet' : ''}"${s.rettet ? ' title="Rettet af en holdleder"' : ''}>${s.mangler ? '' : hdPoint(s)}</span>
                    <span class="hd-info">${s.mangler ? '' : esc(hdInfo(s))}</span>
                    <span class="hd-knapper">
                        <button type="button" class="hd-laas" data-hd="laas" aria-pressed="${laast.has(s.id)}" title="${laast.has(s.id) ? 'Låst: Auto lader spilleren blive på holdet' : 'Lås spilleren til holdet, så Auto ikke flytter vedkommende'}">${laast.has(s.id) ? 'Låst' : 'Lås'}</button>
                        ${s.mangler ? '' : '<button type="button" class="tekstknap" data-hd="ret">Ret</button>'}
                        <select class="hd-flyt" aria-label="Flyt ${esc(s.navn)}"><option value="">Flyt …</option>${andre.map((x) => `<option value="${esc(x.id)}">${esc(hdHoldNavn(x, nr))}</option>`).join('')}<option value="-">Tag af holdet</option></select>
                    </span>
                    ${hdRet === s.id && !s.mangler ? hdRetHtml(s) : ''}
                </li>`).join('')}</ul>` : '<p class="hd-tomt">Ingen spillere endnu.</p>'}
                <select class="hd-saet" aria-label="Sæt en spiller på ${esc(hdHoldNavn(h, nr))}"><option value="">Sæt en spiller på holdet …</option>${kanSaettes.map((s) => `<option value="${esc(s.id)}">${esc(s.navn)} — ${esc(hdInfo(s))} · ${hdPoint(s)}</option>`).join('')}</select>
                ${t.fund.length ? `<ul class="fundliste">${t.fund.map((f) => `<li class="fund--${f.niveau}"><span class="fund-type">${f.niveau === 'fejl' ? 'Fejl' : (f.niveau === 'advarsel' ? 'Tjek' : 'Info')}</span><span>${esc(f.tekst)}</span></li>`).join('')}</ul>` : ''}
                <details class="hd-indstil"${hdAabne.has(h.id) ? ' open' : ''}>
                    <summary>Pladser og holdfællesskab</summary>
                    <div class="hd-felter">
                        ${p.alle != null ? plads('pladser', `${h.faelles ? 'Klubbens pladser' : 'Pladser'}`, p.alle) : plads('pladserM', `${h.faelles ? 'Klubbens drenge' : 'Drenge'}`, p.M) + plads('pladserK', `${h.faelles ? 'Klubbens piger' : 'Piger'}`, p.K)}
                        <label class="hd-kryds"><input type="checkbox" data-hd-felt="faelles"${h.faelles ? ' checked' : ''}> Holdfællesskab med andre klubber</label>
                        ${h.faelles && (i.holdMax != null) ? `<label class="hd-felt">De andre klubbers niveaupoint<input type="number" min="0" max="30000" step="1" inputmode="numeric" data-hd-felt="andre" value="${h.andre || ''}" placeholder="0"></label>` : ''}
                        <button type="button" class="tekstknap hd-fjern" data-hd="fjernhold">Fjern holdet</button>
                    </div>
                    <p class="panel-sub">${h.faelles ? 'Skriv, hvor mange af pladserne klubben selv skal fylde. Resten kommer fra de andre klubber.' : `Holdtypen bruger ${i.koen ? `${i.koen.M} drenge og ${i.koen.K} piger` : `${i.grund} spillere`} pr. holdkamp. Sæt flere pladser, hvis holdet skal have reserver.`}</p>
                </details>
            </article>`;
        }).join('') : '<p class="ingen">Der er ingen hold i planen endnu. Vælg en række herover og tryk "Tilføj hold" — ét hold ad gangen, så mange I ønsker.</p>';

        // ── Udgaver ──
        const andenU = 3 - hdUdgave, uNavn = (u, p) => `Udgave ${hdBogstav(u)}${p && p.navn ? ` — ${p.navn}` : ''}`;
        el.hdUdgave.innerHTML = [1, 2].map((u) => `<option value="${u}"${u === hdUdgave ? ' selected' : ''}>${esc(uNavn(u, u === hdUdgave ? hdPlan : hdAnden))}${u !== hdUdgave && !hdAnden ? ' (tom)' : ''}</option>`).join('');
        if (document.activeElement !== el.hdUdgaveNavn) el.hdUdgaveNavn.value = hdPlan.navn || '';
        el.hdUdgaveEtiket.textContent = `Navn på udgave ${hdBogstav(hdUdgave)}`;
        vis(el.hdKopier, !!hdAnden && hdAnden.hold.length > 0);
        el.hdKopier.textContent = `Kopiér udgave ${hdBogstav(andenU)} hertil`;
        if (hdAnden && hdAnden.hold.length && hdPlan.hold.length) {
            const tal = (plan) => {
                const sat = new Set(plan.hold.flatMap((h) => h.spillere)), fra = new Set(plan.ude);
                const t = plan.hold.map((h) => HD.tjek(h, S, plan.sammen));
                const luft = t.filter((x) => x.loft != null && x.antal).map((x) => x.loft - x.sum);
                const numre = HD.numre(plan.hold), sted = new Map();
                // raekke: til sammenligningen — holdets nummer flytter sig, når et andet hold kommer til eller fjernes
                for (const h of plan.hold) for (const id of h.spillere) sted.set(id, { navn: hdHoldNavn(h, numre), raekke: HD.raekkeTekst(h) });
                return {
                    hold: plan.hold.length, paa: sat.size, ledige: alle.filter((s) => !sat.has(s.id) && !fra.has(s.id)).length,
                    mangler: t.filter((x) => x.mangler).length, over: t.filter((x) => x.loft != null && x.sum > x.loft).length,
                    luft: luft.length ? Math.min(...luft) : null, sted,
                    alder: (a) => HD.sorter(plan.hold).filter((h) => h.alder === a).map((h) => HD.raekkeTekst(h).replace(`${a} `, '').replace(/^\((.*)\)$/, '$1') + (h.faelles ? ' — fællesskab' : ''))
                };
            };
            const A = hdUdgave === 1 ? tal(hdPlan) : tal(hdAnden), B = hdUdgave === 1 ? tal(hdAnden) : tal(hdPlan);
            const rk = (etiket, a, b, tip) => `<tr${String(a) !== String(b) ? ' class="hd-forskel"' : ''}><th scope="row"${tip ? ` title="${esc(tip)}"` : ''}>${esc(etiket)}</th><td>${a}</td><td>${b}</td></tr>`;
            const luft = (v) => (v == null ? '–' : (v < 0 ? `${nf.format(-v)} over` : nf.format(v)));
            const ingen = { navn: 'ikke på hold', raekke: '' };
            const forskel = alle.map((s) => ({ s, a: A.sted.get(s.id) || ingen, b: B.sted.get(s.id) || ingen })).filter((x) => x.a.raekke !== x.b.raekke)
                .sort((x, y) => x.s.navn.localeCompare(y.s.navn, 'da'));
            el.hdSammenlign.innerHTML = `<div class="tabel-hylster"><table class="tabel hd-sml">
                <thead><tr><th></th>${[1, 2].map((u) => `<th scope="col">${esc(uNavn(u, u === hdUdgave ? hdPlan : hdAnden))}${u === hdUdgave ? ' <small>vises nu</small>' : ''}</th>`).join('')}</tr></thead>
                <tbody>
                    ${rk('Hold i alt', A.hold, B.hold)}
                    ${HD.ALDRE.filter((a) => A.alder(a).length || B.alder(a).length).map((a) => rk(`${a}-hold`, `${A.alder(a).length}<small>${esc(A.alder(a).join(' · '))}</small>`, `${B.alder(a).length}<small>${esc(B.alder(a).join(' · '))}</small>`)).join('')}
                    ${rk('Spillere på hold', A.paa, B.paa)}
                    ${rk('Ikke placeret', A.ledige, B.ledige)}
                    ${rk('Hold, der mangler spillere', A.mangler, B.mangler)}
                    ${rk('Hold over loftet', A.over, B.over)}
                    ${rk('Mindste luft til loftet', luft(A.luft), luft(B.luft), 'Det hold, der ligger tættest på sit pointloft: så mange niveaupoint er der at give af')}
                </tbody></table></div>
                ${forskel.length ? `<details class="hd-forskelle"><summary>${forskel.length} ${forskel.length === 1 ? 'spiller står' : 'spillere står'} forskelligt i de to udgaver</summary>
                    <ul>${forskel.slice(0, 150).map((x) => `<li><span>${esc(x.s.navn)}</span><span>A: ${esc(x.a.navn)}</span><span>B: ${esc(x.b.navn)}</span></li>`).join('')}</ul></details>`
                : '<p class="panel-sub">Alle spillere står ens i de to udgaver.</p>'}
                <p class="panel-sub">Udgave ${hdBogstav(andenU)} er vist, som den så ud, da siden blev åbnet.</p>`;
        } else {
            el.hdSammenlign.innerHTML = `<p class="ingen">${hdAnden && hdAnden.hold.length
                ? `Der er ingen hold i udgave ${hdBogstav(hdUdgave)} endnu. Tryk "Kopiér udgave ${hdBogstav(andenU)} hertil" for at prøve en anden løsning med samme udgangspunkt.`
                : `Udgave ${hdBogstav(andenU)} er tom. Vælg den under "Udgave" øverst, og kopiér denne udgave dertil — så kan I prøve en anden løsning og sammenligne de to her.`}</p>`;
        }

        // ── Sat sammen ──
        el.hdSammen.innerHTML = hdPlan.sammen.length ? `<ul class="hd-grupper">${hdPlan.sammen.map((g) => {
            const m = HD.gruppeMaal(g, S), gn = HD.gruppeNavn(g.id);
            const steder = [...new Set(g.spillere.map((id) => paa.get(id) || ''))];
            const h = steder.length === 1 && steder[0] ? hdPlan.hold.find((x) => x.id === steder[0]) : null;
            const hvorfor = (hdGrunde.get(g.spillere[0]) || '').replace(/^Gruppe \S+: /, '');
            const sted = h ? `Står på ${esc(hdHoldNavn(h, nr))}` : `Ikke placeret${m.fejl ? ` — ${esc(m.fejl)}` : (hvorfor ? ` — ${esc(hvorfor)}` : '')}`;
            const med = (l) => l.map((s) => `${s.navn} (${s.alder})`).join(' og ');
            const retning = !m.blandet ? '' : (g.ned
                ? `<p class="hd-gr-info"><span class="fund-type">Info</span> Gruppen sættes på et ${esc(m.ung)}-hold${m.aeldre && m.aeldre.length ? ` med ${esc(med(m.aeldre))} som holdets ene ældre spiller (§ 8 stk. 2)` : ''}.</p>`
                : `<p class="hd-gr-info"><span class="fund-type">Info</span> ${esc(med(m.op))} rykkes op på et ${esc(m.alder)}-hold for at spille med resten af gruppen.</p>`);
            const skift = !m.blandet ? '' : (g.ned
                ? `<button type="button" class="tekstknap" data-hd="retning">Ryk op på et ${esc(m.gammel)}-hold i stedet</button>`
                : (m.kanNed ? `<button type="button" class="tekstknap" data-hd="retning" title="En spiller fra aldersgruppen over må gerne spille på holdet — men kun én pr. hold (§ 8 stk. 2)">Ryk ned på et ${esc(m.ung)}-hold i stedet</button>` : ''));
            return `<li data-gruppe="${esc(g.id)}">
                <span class="hd-gr hd-gr--${grFarve(g)}">Gruppe ${gn}</span>
                <span class="hd-gr-navne">${g.spillere.map((id) => (S[id] ? `${esc(S[id].navn)} <small>${esc(S[id].alder || 'gruppe?')} · ${hdPoint(S[id])}</small>` : `Spiller ${esc(id)}`)).join(' + ')}</span>
                <span class="hd-gr-sted${h ? '' : ' hd-gr-sted--ude'}">${sted}</span>
                ${retning}
                <span class="hd-knapper">${skift}<button type="button" class="tekstknap" data-hd="oploes">Opløs gruppen</button></span>
            </li>`;
        }).join('')}</ul>` : '<p class="ingen">Ingen spillere er sat sammen endnu.</p>';
        tegnValg();

        // ── Ikke placeret ──
        const rang = (a) => R.ALDER_RANG[a] || 9;
        const grupper = [...new Set(alle.map((s) => s.alder || 'Ukendt'))].sort((a, b) => rang(a) - rang(b));
        const valgtAlder = el.hdAlder.value;
        el.hdAlder.innerHTML = '<option value="">Alle</option>' + grupper.map((g) => `<option${g === valgtAlder ? ' selected' : ''}>${esc(g)}</option>`).join('');
        const soeg = el.hdSoeg.value.trim().toLocaleLowerCase('da');
        const visUde = el.hdVisUde.checked;
        const viste = alle.filter((s) => !paa.has(s.id) && (visUde || !ude.has(s.id))
            && (!el.hdAlder.value || (s.alder || 'Ukendt') === el.hdAlder.value)
            && (!soeg || s.navn.toLocaleLowerCase('da').includes(soeg)))
            .sort((a, b) => rang(a.alder) - rang(b.alder) || efterStyrke(a, b));
        const grund = (s) => (ude.has(s.id) ? 'Ikke med i år' : (hdGrunde.get(s.id) || (typeof s.niveau !== 'number' ? 'Niveaupoint mangler' : (!s.alder ? 'Aldersgruppen er ukendt' : ''))));
        el.hdLedigeTitel.textContent = `Ikke placeret (${ledige.length})`;
        el.hdLedige.innerHTML = viste.length ? `<div class="tabel-hylster"><table class="tabel tabel--trup tabel--brutto tabel--hd">
            <thead><tr><th>Spiller</th><th>Gruppe</th><th class="tal" title="Tilmeldingsniveau ved sæsonstart">Niveau 1/7</th><th>Bemærkning</th><th></th></tr></thead>
            <tbody>${viste.map((s) => `<tr data-id="${esc(s.id)}"${ude.has(s.id) ? ' class="hd-ude"' : ''}>
                <td class="navn" data-etiket="Spiller">${kryds(s)}${navn(s)}${grMaerke(s.id)}${s.kilde ? ` <span class="maerke">${esc(s.kilde)}</span>` : ''}</td>
                <td data-etiket="Gruppe">${esc(hdInfo(s))}${s.bogstav ? ` · ${esc(s.bogstav)}` : ''}</td>
                <td class="tal${s.rettet ? ' hd-rettet' : ''}" data-etiket="Niveau 1/7"${s.rettet ? ' title="Rettet af en holdleder"' : ''}>${hdPoint(s)}</td>
                <td data-etiket="Bemærkning" class="hd-grund">${esc(grund(s))}</td>
                <td class="c-brutto">
                    <button type="button" class="tekstknap" data-hd="ret">Ret</button>
                    <button type="button" class="tekstknap" data-hd="${ude.has(s.id) ? 'ind' : 'ude'}">${ude.has(s.id) ? 'Tag med igen' : 'Ikke med i år'}</button>
                    <select class="brutto-trup hd-til" aria-label="Sæt ${esc(s.navn)} på et hold"><option value="">Sæt på hold …</option>${holdene.map((h) => `<option value="${esc(h.id)}">${esc(hdHoldNavn(h, nr))}${HD.kanMed(s, h).ok ? '' : ' (ikke lovligt)'}</option>`).join('')}</select>
                </td>
            </tr>${hdRet === s.id ? `<tr class="hd-retrk"><td colspan="5">${hdRetHtml(s)}</td></tr>` : ''}`).join('')}</tbody></table></div>`
            : `<p class="ingen">${ledige.length ? 'Ingen spillere i det valgte udsnit.' : 'Alle spillere er placeret på et hold.'}</p>`;

        // Point for dem, der mangler — i bidder, så badmintonplayer.dk ikke belastes
        const mangler = alle.filter((s) => !s.harProfil && !hdForsoegt.has(s.id)).map((s) => s.id);
        const utal = alle.filter((s) => typeof s.niveau !== 'number').length;
        if (!hdHenter && !hdHenterForrige) {
            el.hdStatus.classList.remove('fejl');
            el.hdStatus.innerHTML = (hdNote ? `${esc(hdNote)} ` : '') + (mangler.length && hdForsoegt.size
                ? `Point mangler for ${mangler.length} spillere. <button type="button" class="tekstknap" id="hdFlere">Hent point for de næste ${Math.min(mangler.length, BRUTTO_MAKS)}</button>`
                : (!hdNote && utal && !mangler.length ? `${utal} ${utal === 1 ? 'spiller har' : 'spillere har'} ingen niveaupoint og bliver ikke fordelt af Auto — tast tallet med "Ret".` : ''));
        }
        if (!hdHenter && mangler.length && !hdForsoegt.size) hdHentPoint(mangler);
    }

    async function hdHentPoint(ids) {
        const gen = ++hdPointGen;
        const aktuel = () => gen === hdPointGen && hdAktiv;
        const del = ids.slice(0, BRUTTO_MAKS);
        del.forEach((id) => hdForsoegt.add(id));
        hdHenter = true;
        const r = await hentProfiler(del, (n, total) => {
            if (!aktuel()) return;
            bar(el.hdBar, n, total);
            if (n < total) el.hdStatus.textContent = `Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`;
        }, aktuel);
        if (gen !== hdPointGen) { if (!hdAktiv) hdHenter = false; return; }
        hdHenter = false;
        bar(el.hdBar, 1, 1);
        if (r.afvist) hdNote = 'Der er hentet mange spillere fra denne forbindelse. Prøv igen om lidt.';
        tegnDannelse();
    }

    /** Tilføj spillere med nummer eller profil-link fra badmintonplayer.dk. */
    async function hdTilfoejEkstra(tekst) {
        const S = hdSpillere();
        const ids = R.laesIndsat(tekst, '', Object.values(S)).ids || [];
        const nye = ids.filter((id) => !S[id]).slice(0, 20);
        if (!ids.length) { hdNote = 'Skriv spillerens nummer hos badmintonplayer.dk, eller indsæt linket til profilen.'; return tegnDannelse(); }
        if (!nye.length) { hdNote = 'Spilleren er allerede med.'; return tegnDannelse(); }
        if (hdPlan.ekstra.length + nye.length > 100) { hdNote = 'Der kan højst tilføjes 100 spillere med hånden.'; return tegnDannelse(); }
        const plan = hdPlan;
        el.hdStatus.textContent = 'Slår spilleren op hos badmintonplayer.dk …';
        await hentProfiler(nye, () => {}, () => hdAktiv && plan === hdPlan);
        if (!hdAktiv || plan !== hdPlan) return;
        const fundet = nye.filter((id) => profilCache.has(id));
        for (const id of fundet) hdPlan.ekstra.push({ id, navn: profilCache.get(id).navn || '' });
        el.hdEkstra.value = '';
        hdAendret(fundet.length ? `${fundet.map((id) => profilCache.get(id).navn).join(', ')} er tilføjet.` : 'Spilleren blev ikke fundet hos badmintonplayer.dk.');
    }

    // ── Holdliste ───────────────────────────────────────────────────────────
    const erUngdom = (h) => /^U\d/.test(h.aargang);
    const holdRaekke = (h) => R.laesRaekke(h.raekker[h.raekker.length - 1] || '', h.aargang);
    /** "U13 A 6400" — årgang, række og tallet i rækkens navn, som klubberne kender rækken på */
    const holdRaekkeKort = (h) => { const r = holdRaekke(h); return [r.alder || h.aargang, r.bogstav, r.holdMax || r.faellesMax].filter(Boolean).join(' '); };
    /** "U13 A 6400 Lyngby 2" — en klub kan have mange hold i samme årgang */
    const holdFuldt = (h) => `${holdRaekkeKort(h)} ${h.hold}`;
    const holdFuldtNoegle = (noegle) => { const h = data.hold.find((x) => x.noegle === noegle); return h ? holdFuldt(h) : noegle; };

    function naesteKamp(h) {
        const nu = new Date().toISOString().slice(0, 16);
        return h.kampe.find((k) => !k.spillet && k.iso >= nu) || h.kampe.find((k) => !k.spillet) || null;
    }

    // Serveren viser gamle data med det samme og henter nye i baggrunden
    let opdateres = false;
    const OPDATERES = 'kampene hentes forfra fra badmintonplayer.dk lige nu — se bjælken nederst';

    function visHoldliste(svar) {
        vis(el.holdVisning, false); vis(el.overblik, false); vis(el.kalender, false); vis(el.brutto, false); lukDannelse();
        overblikAktiv = false; overblikGen++; kalenderAktiv = false; bruttoAktiv = false; bruttoGen++;
        el.bruttoKnap.disabled = !data.hold.some(erUngdom);
        vis(el.bruttoKnap, egen());
        vis(el.hdKnap, egen());
        kontaktRet = ''; tegnKontakter();
        el.kalKnap.disabled = !data.hold.some(erUngdom);
        el.overblikKnap.disabled = !data.hold.some((h) => erUngdom(h) && holdRaekke(h).understoettet);
        el.klubNavn.textContent = data.klub;
        const alder = svar && svar.alderTimer != null ? ` · kampdata hentet for ${svar.alderTimer < 1 ? 'under en time' : svar.alderTimer + ' timer'} siden` : '';
        if (svar) opdateres = !!svar['forældet'];
        el.klubMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1}${alder}${opdateres ? ' · ' + OPDATERES : ''}`;

        const ungdom = data.hold.filter(erUngdom);
        const grupper = new Map();
        for (const h of ungdom) {
            if (!grupper.has(h.aargang)) grupper.set(h.aargang, []);
            grupper.get(h.aargang).push(h);
        }
        const nr = holdNr;
        if (!ungdom.length) {
            el.holdliste.innerHTML = `<p class="ingen">Klubben har ingen ungdomshold på badmintonplayer.dk i sæsonen ${saeson}/${Number(saeson) + 1} endnu.${egen() ? ' Holddannelse kan bruges allerede nu — truppen bygges af sidste sæsons holdkampe.' : ''}</p>`;
        } else el.holdliste.innerHTML = [...grupper.entries()].sort((a, b) => a[0].localeCompare(b[0], 'da', { numeric: true })).map(([aargang, liste]) => `
            <h3 class="aargang">${esc(aargang)}</h3>
            <div class="holdgitter">${liste.sort((a, b) => nr(a) - nr(b)).map((h) => {
                const r = holdRaekke(h);
                const k = naesteKamp(h);
                const loft = loftFor(h, r) ? ` · loft ${nf.format(loftFor(h, r))}` : '';
                // Gemt i klubben: hvem har holdet, og er næste spilledag sat?
                const g = egen() ? server.hold[h.noegle] : null;
                const gk = g && k ? h.kampe.filter((x) => x.iso.slice(0, 10) === k.iso.slice(0, 10)).map((x) => g.kampe[x.nr]).find((x) => x && x.data && R.brugte(x.data.ops).length) : null;
                const mit = !!g && g.ledere.includes(server.mig);
                const gemtLinje = g && (g.ledere.length || gk)
                    ? `<span class="holdkort-gemt">${g.ledere.length ? `Holdleder: ${esc(g.ledere.map(lederNavn).join(', '))}` : ''}${gk
                        ? ` <span class="maerke maerke--sat">Næste kamp: hold sat${gk.aendretAf ? ` af ${esc(gk.aendretAf)}` : ''}</span>` : ''}</span>` : '';
                return `<button type="button" class="holdkort${r.understoettet ? '' : ' holdkort--senere'}${mit ? ' holdkort--mit' : ''}" data-noegle="${esc(h.noegle)}" ${r.understoettet ? '' : 'disabled'}>
                    <span class="holdkort-navn">${esc(h.hold)}${h.faellesskab ? ' <span class="maerke">holdfællesskab</span>' : ''}</span>
                    <span class="holdkort-raekke">${esc([r.alder, r.bogstav].filter(Boolean).join(' ') || h.aargang)} · ${esc(r.typeNavn || 'ukendt holdtype')}${loft}</span>
                    <span class="holdkort-kamp">${r.understoettet
                        ? (k ? `Næste: ${esc(k.tid)} mod ${esc(k.hjemme === h.hold ? k.ude : k.hjemme)}` : `${h.kampe.filter((x) => x.spillet).length} spillede kampe`)
                        : 'Holdtypen kan ikke læses af rækkens navn'}</span>
                    ${gemtLinje}
                </button>`;
            }).join('')}</div>`).join('');
        // Hent det, de andre holdledere har gemt siden sidst, før holdet åbnes
        el.holdliste.querySelectorAll('.holdkort:not([disabled])').forEach((b) => b.addEventListener('click', async () => {
            b.disabled = true;
            await hentGemte();
            b.disabled = false;
            vaelgHold(b.dataset.noegle);
        }));
        tegnNaeste();
        vis(el.holdValg, true);

        const udefra = !!fraUrl, foerPop = navPop;
        const fraFane = fraUrl && fraUrl.fane;
        if (udefra) navPop = true;
        try {
        if (fraUrl && fraUrl.vis === 'dannelse' && egen()) {
            const f = fraUrl;
            fraUrl = null;
            visDannelse(f);
        } else if (fraUrl && fraUrl.vis === 'brutto' && egen() && !el.bruttoKnap.disabled) {
            const f = fraUrl;
            fraUrl = null;
            visBrutto(f);
        } else if (fraUrl && fraUrl.vis === 'kalender' && !el.kalKnap.disabled) {
            const f = fraUrl;
            fraUrl = null;
            visKalender(f);
        } else if (fraUrl && fraUrl.vis === 'overblik' && !el.overblikKnap.disabled) {
            if ([...el.periode.options].some((o) => o.value === fraUrl.periode)) el.periode.value = fraUrl.periode;
            if (fraUrl.prioritet === 'staerkest' || fraUrl.prioritet === 'ligelig') el.prioritet.value = fraUrl.prioritet;
            const f = fraUrl;
            fraUrl = null;
            visOverblik(f);
        } else if (fraUrl && fraUrl.hold && data.hold.some((h) => h.noegle === fraUrl.hold && holdRaekke(h).understoettet)) {
            vaelgHold(fraUrl.hold);
            if (hold && FANER.includes(fraFane)) gaaTil(fraFane);
        } else fraUrl = null;
        } finally { navPop = foerPop; }
    }

    // ── Hold ────────────────────────────────────────────────────────────────
    function gaetModel(h) {
        const sidste = h.kampe.filter((k) => k.spillet && k.doubler).pop();
        if (sidste) return sidste.doubler >= 4 ? 4 : 2;
        // Ingen spillede kampe på holdet endnu: brug det, klubbens andre 4-spillerhold spiller
        const andre = data.hold.filter((x) => ['4spillere', '4piger'].includes(holdRaekke(x).type))
            .flatMap((x) => x.kampe.filter((k) => k.spillet && k.doubler));
        if (!andre.length) return 4;
        return andre.filter((k) => k.doubler >= 4).length * 2 >= andre.length ? 4 : 2;
    }

    function vaelgHold(noegle) {
        hold = data.hold.find((h) => h.noegle === noegle);
        if (!hold) return;
        lukDannelse();
        let u = fraUrl && fraUrl.hold === noegle ? fraUrl : null;
        fraUrl = null;
        raekke = holdRaekke(hold);
        // En opstilling i adressen (et link fra en anden holdleder, sæsonplanen eller overblikket) går forud
        const fraLink = !!(u && (u.singler || u.pladser));
        // Holdets gemte stand gælder altid: tilføjede spillere, rettede point, køn og reserver.
        // Et link lægger sin opstilling ovenpå (og sine egne rettelser, hvis det har nogen).
        const gemt = gemtHold(noegle);
        const g = laesQuery((gemt && gemt.q) || '');
        const fraGemt = !!(gemt && gemt.q) && !(u && u.kamp);
        if (u) {
            const begge = (a, b) => [...new Map([...a, ...b].map((x) => [x[0], x])).values()];
            u = {
                ...g, kamp: u.kamp || g.kamp, model: u.model || g.model, ekstra: [...new Set([...g.ekstra, ...u.ekstra])],
                manuel: begge(g.manuel, u.manuel), koen: begge(g.koen, u.koen), reserver: begge(g.reserver, u.reserver),
                fra: fraLink || u.fra.length ? u.fra : g.fra,
                ...(fraLink ? { singler: u.singler, doubler: u.doubler, pladser: u.pladser } : {})
            };
        } else u = g;
        beroert = false; antalValgt = false;
        tvingKamp = false; fletNote = ''; fortryd = null;
        sidsteQ = gemt && gemt.q ? gemt.q : '';
        vis(el.lederValg, false);
        aendring = null;
        plan = null; vis(el.planHylster, false); el.planNote.textContent = '';

        const harModel = raekke.type === '4spillere' || raekke.type === '4piger';
        vis(el.modelFelt, harModel);
        const model = !harModel ? 1 : (u && (u.model === '2' || u.model === '4') ? Number(u.model) : gaetModel(hold));
        el.model.value = String(model);
        format = R.formatFor(raekke.type, model, raekke.alder);
        vis(el.antalFelt, !blandet());
        el.mixKol.textContent = blandet() ? 'Single / double / mix' : 'Single / double';
        aabne.clear();
        const fra = new Set(u.fra);
        standFra = new Set(g.fra);
        const gq = new URLSearchParams((gemt && gemt.q) || '');
        standOps = Object.fromEntries(['s', 'd', 'o'].map((n) => [n, gq.get(n) || '']));
        fraLokal = {};
        trup = hold.spillere.map((s) => {
            const profil = profilCache.get(String(s.id)) || null;
            return { id: String(s.id), navn: s.navn, kampe: s.kampe || 0, sidst: s.sidst || '', koen: s.koen || null, kan: true, profil, manuel: {}, status: profil ? 'klar' : 'henter', reserve: '' };
        });
        laegRettelser(u, u.ekstra);
        for (const s of trup) s.kan = !fra.has(s.id);

        ops = opsFraQuery(u);
        forslag = [];
        el.autoNote.textContent = '';
        rydKandidater();

        el.holdNavn.textContent = `${hold.hold}`;
        const bedst = raekke.bedsteMax ? `, bedste spiller ${nf.format(raekke.bedsteMax)}`
            : (raekke.drengMax ? `, bedste dreng ${nf.format(raekke.drengMax)}, bedste pige ${nf.format(raekke.pigeMax)}` : '');
        const loft = raekke.holdMax ? ` · holdets loft ${nf.format(raekke.holdMax)}${bedst}`
            : (hold.faellesskab && raekke.faellesMax ? ` · holdfællesskab, loft ${nf.format(raekke.faellesMax)}`
                : (blandet() ? ' · intet pointloft for klubhold' : ''));
        el.holdMeta.textContent = `${hold.raekker[hold.raekker.length - 1] || hold.aargang}${loft}`;

        const naeste = naesteKamp(hold);
        el.kamp.innerHTML = '<option value="">Ingen bestemt kamp</option>' + hold.kampe.map((k) =>
            `<option value="${esc(k.nr)}">${esc(k.tid)} — ${esc(k.hjemme)} – ${esc(k.ude)}${k.resultat ? ` (${esc(k.resultat)})` : ''}</option>`).join('');
        el.kamp.value = u && u.kamp && hold.kampe.some((k) => k.nr === u.kamp) ? u.kamp : (naeste ? naeste.nr : '');
        // Sidst åbnet på en kamp, der nu er spillet: gå til den næste i stedet
        if (fraGemt && naeste && egen() && (hold.kampe.find((k) => k.nr === el.kamp.value) || {}).spillet) el.kamp.value = naeste.nr;
        aktivKamp = el.kamp.value;
        // En kamp uden noget gemt starter tom — ikke med det, der sidst blev sat uden en kamp valgt
        if (egen() && aktivKamp && !fraLink) ops = R.tomOpstilling(format);
        indlaesKamp(fraLink);

        el.klubSpillere.innerHTML = data.spillere.map((s) => `<option value="${esc(s.navn)} (${esc(s.id)})">${esc(s.aargange.join(', '))}</option>`).join('');

        vis(el.holdValg, false);
        vis(el.holdVisning, true);
        // Køn, der mangler på et hold med drenge- og pigepladser, skal vælges: slå de spillere ud
        if (blandet()) trup.forEach((x) => { if (!koen(x)) aabne.add(x.id); });
        el.flereSpillere.open = trup.length === 0;
        gaaTil(R.brugte(ops).length ? 'hold' : 'trup');
        tegnLedere();
        tegnAlt();
        hentPoint();
        hentModstander();
        // 4+3: det højere holds point skal bruges til § 15 stk. 7 a
        const oppe = hoejereHold();
        if (oppe) {
            const h = hold;
            hentProfiler(oppe.spillere.map((x) => x.id), () => {}, () => hold === h).then(() => { if (hold === h) tegnAlt(); });
        }
        rulTil(el.holdVisning);
    }

    // ── Point fra badmintonplayer.dk ────────────────────────────────────────
    async function hentPoint() {
        clearTimeout(pointTimer);
        const gen = hentGen;
        const mangler = trup.filter((s) => s.status === 'henter').map((s) => s.id);
        if (!mangler.length) return tegnPointStatus();
        tegnPointStatus();

        const venter = new Set();
        let afvist = false;
        for (let i = 0; i < mangler.length; i += 30) {
            let svar;
            try {
                svar = await api('/api/opstilling/point', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ season: saeson, ids: mangler.slice(i, i + 30) })
                });
            } catch { svar = null; }
            if (gen !== hentGen) return;
            if (!svar || svar.status !== 200) { mangler.slice(i, i + 30).forEach((id) => venter.add(id)); continue; }
            const j = svar.json;
            for (const s of trup) {
                if (j.profiler && j.profiler[s.id]) {
                    s.profil = j.profiler[s.id];
                    profilCache.set(s.id, s.profil);
                    s.status = 'klar';
                    if (/^Spiller \d+$/.test(s.navn)) s.navn = s.profil.navn;
                } else if ((j.ukendte || []).includes(s.id)) s.status = 'ukendt';
                else if (j.fejl && j.fejl[s.id]) s.status = 'fejl';
                else if ((j.afviste || []).includes(s.id)) { s.status = 'afvist'; afvist = true; }
            }
            (j.venter || []).forEach((id) => venter.add(id));
        }
        tegnAlt();
        if (afvist) el.pointStatus.textContent = 'Der er hentet mange spillere fra denne forbindelse. Prøv igen om lidt — eller tast point i hånden.';
        if (venter.size) pointTimer = setTimeout(hentPoint, 1500);
    }

    function tegnPointStatus() {
        const henter = trup.filter((s) => s.status === 'henter').length;
        const fejl = trup.filter((s) => s.status === 'fejl' || s.status === 'afvist').length;
        bar(el.pointBar, trup.length - henter, trup.length);
        el.pointStatus.innerHTML = henter
            ? `Henter point — ${trup.length - henter} af ${trup.length} spillere …`
            : (fejl ? `Point kunne ikke hentes for ${fejl}. <button type="button" class="tekstknap" id="igen">Prøv igen</button>` : '');
        const igen = $('igen');
        if (igen) igen.addEventListener('click', () => {
            trup.forEach((s) => { if (s.status === 'fejl' || s.status === 'afvist') s.status = 'henter'; });
            tegnAlt(); hentPoint();
        });
    }

    // ── Trup ────────────────────────────────────────────────────────────────
    const dato = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}` : '–');

    function tegnTrup() {
        const faste = new Set(hold.spillere.map((s) => s.id));
        const felt = (s, f, navn) => {
            const v = tal(s, f);
            const rettet = s.manuel && typeof s.manuel[f] === 'number';
            const pladsholder = s.status === 'henter' ? '…' : '–';
            return `<input type="number" inputmode="numeric" min="0" max="9999" class="pointfelt${rettet ? ' rettet' : ''}"
                data-id="${esc(s.id)}" data-felt="${f}" value="${v == null ? '' : v}" placeholder="${pladsholder}"
                aria-label="${navn} for ${esc(s.navn)}"${rettet ? ' title="Rettet i hånden — slet tallet for at bruge det hentede"' : ''}>`;
        };
        const vant = saedvanligt();
        const fravaerende = trup.filter((x) => !x.kan);
        el.trup.innerHTML = trup.map((s) => {
            const k = koen(s);
            const v = vant.get(s.id);
            const andetHold = v && v.noegle !== hold.noegle ? ` <span class="maerke" title="Har spillet flest holdkampe for ${esc(v.noegle)}. Spiller spilleren på begge hold i samme runde, er det som reserve (§ 17).">normalt ${esc(v.noegle)}</span>` : '';
            const res = `<select class="reserve" data-id="${esc(s.id)}" aria-label="Reserve: ${esc(s.navn)}">
                <option value="">Nej</option><option value="ja"${s.reserve === 'ja' ? ' selected' : ''}>Ja</option>
                ${fravaerende.filter((x) => x.id !== s.id).map((x) => `<option value="${esc(x.id)}"${s.reserve === x.id ? ' selected' : ''}>for ${esc(x.navn)}</option>`).join('')}</select>`;
            const rk = s.profil && s.profil.raekke ? esc(s.profil.raekke) : (s.status === 'henter' ? '…' : '–');
            const note = s.status === 'ukendt' ? ' <span class="maerke maerke--fejl">ukendt hos badmintonplayer</span>'
                : (s.status === 'fejl' || s.status === 'afvist') ? ' <span class="maerke maerke--advarsel">point ikke hentet</span>' : '';
            const klubNote = s.profil && s.profil.klub && klub && s.profil.klub !== klub.navn ? ` <span class="maerke">${esc(s.profil.klub)}</span>` : '';
            const p = (f) => { const v = tal(s, f); return v == null ? (s.status === 'henter' ? '…' : '–') : nf.format(v); };
            const aaben = aabne.has(s.id);
            const rettet = s.manuel && ['niveau', 'single', 'double', 'mix'].some((f) => typeof s.manuel[f] === 'number');
            const maerker = (blandet() && !k ? ' <span class="maerke maerke--advarsel">vælg køn</span>' : '')
                + (s.reserve ? ' <span class="maerke">reserve</span>' : '')
                + (s.skal && s.kan ? ' <span class="maerke maerke--sat">skal spille</span>' : '')
                + afbudDag(s.id, kampDagNu()).map((a) => ` <span class="maerke maerke--advarsel" title="Noteret af ${esc(lederNavn(a.af))}">afbud ${esc(afbudTekst(a))}${s.kan ? ' — men krydset på' : ''}</span>`).join('')
                + (rettet ? ' <span class="maerke" title="Point er rettet i hånden">rettet</span>' : '');
            return `<tr class="spiller${s.kan ? '' : ' fra'}${aaben ? ' aaben' : ''}" data-id="${esc(s.id)}">
                <td class="c-kan"><input type="checkbox" class="kan" data-id="${esc(s.id)}" ${s.kan ? 'checked' : ''} aria-label="${esc(s.navn)} kan spille"></td>
                <td class="navn"><span class="spiller-navn">${esc(s.navn)}</span>${klubNote}${andetHold}${note}${maerker}</td>
                <td class="tal">${p('niveau')}</td>
                <td class="tal sd">${p('single')} / ${p('double')}${blandet() ? ` / ${p('mix')}` : ''}</td>
                <td class="tal">${s.kampe}</td>
                <td class="c-ret"><button type="button" class="tekstknap ret" data-id="${esc(s.id)}" aria-expanded="${aaben}" aria-label="Ret ${esc(s.navn)}">${aaben ? 'Luk' : 'Ret'}</button></td>
            </tr>${aaben ? `<tr class="detalje${s.kan ? '' : ' fra'}"><td></td><td colspan="5"><div class="detalje-felter">
                <label>Køn<select class="koen" data-id="${esc(s.id)}" aria-label="Køn for ${esc(s.navn)}">
                    <option value=""${!k ? ' selected' : ''}>?</option><option value="K"${k === 'K' ? ' selected' : ''}>Pige</option><option value="M"${k === 'M' ? ' selected' : ''}>Dreng</option></select></label>
                <label>Niveau 1/7${felt(s, 'niveau', 'Niveau')}</label>
                <label>Single${felt(s, 'single', 'Singlepoint')}</label>
                <label>Double${felt(s, 'double', 'Doublepoint')}</label>
                ${blandet() ? `<label>Mix${felt(s, 'mix', 'Mixpoint')}</label>` : ''}
                <label title="En reserve spiller også på sit eget hold i samme spillerunde (§ 17). Vælg, hvem spilleren er reserve for, hvis den erstattede står i truppen uden kryds.">Reserve${res}</label>
                <label class="skal-valg" title="Auto sætter altid spilleren på holdet til denne kamp — fx når der skal en stærk 1. single med."><input type="checkbox" class="skal" data-id="${esc(s.id)}" ${s.skal ? 'checked' : ''}> Skal spille</label>
                <span class="detalje-info">Række ${rk} · sidst på holdet ${dato(s.sidst)} · <a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">Se på badmintonplayer.dk<span class="ud" aria-hidden="true">↗</span></a></span>
                ${egen() ? `<button type="button" class="tekstknap afbud-knap" data-id="${esc(s.id)}" title="Spilleren kan ikke en dag eller en periode — gælder på alle klubbens hold">Afbud …</button>` : ''}
                ${faste.has(s.id) ? '' : `<button type="button" class="tekstknap fjern" data-id="${esc(s.id)}" aria-label="Fjern ${esc(s.navn)}">Fjern fra truppen</button>`}
            </div></td></tr>` : ''}`;
        }).join('') || '<tr class="tom"><td colspan="6" class="ingen">Ingen har spillet på holdet endnu i sæsonen. Brug "Tilføj flere spillere" herunder, eller tilføj dem én ad gangen.</td></tr>';
    }

    function fjernFraOps(id) { R.fjernSpiller(ops, id); }

    /** spillerId → det ungdomshold, spilleren har spillet flest holdkampe for. */
    function saedvanligt() {
        if (!saedvanlig) saedvanlig = saedvanligeHold().bedst;
        return saedvanlig;
    }

    function trupAendret(e) {
        const t = e.target;
        const s = trup.find((x) => x.id === t.dataset.id);
        if (!s) return;
        if (t.classList.contains('kan')) {
            const snap = foerSkift();
            s.kan = t.checked;
            if (!s.kan) fjernFraOps(s.id);
            else for (const x of trup) if (x.reserve === s.id) x.reserve = 'ja';
            forslag = [];
            tegnAlt();
            return trupSkift(snap, s.kan ? [s] : [], s.kan ? [] : [s]);
        }
        if (t.classList.contains('skal')) {
            s.skal = t.checked;
            forslag = [];
            return tegnAlt({ behold: t });
        }
        if (t.classList.contains('reserve')) {
            s.reserve = t.value;
            forslag = [];
            return tegnAlt({ behold: t });
        }
        if (t.classList.contains('koen')) {
            if (t.value && t.value !== s.koen) s.manuel.koen = t.value; else delete s.manuel.koen;
            if (!t.value) s.koen = null;
            forslag = [];
            return tegnAlt({ behold: t });
        }
        if (t.classList.contains('pointfelt')) {
            const f = t.dataset.felt;
            const v = t.value.trim() === '' ? null : Math.max(0, Math.min(9999, Math.round(Number(t.value))));
            const hentet = s.profil ? s.profil[KILDE[f]] : null;
            if (v == null || !Number.isFinite(v) || v === hentet) delete s.manuel[f]; else s.manuel[f] = v;
            forslag = [];
            tegnAlt();
        }
    }

    function tilfoejSpiller(e) {
        e.preventDefault();
        const tekst = el.tilfoej.value.trim();
        if (!tekst) return;
        el.tilfoejNote.textContent = '';
        // "Navn (123)" fra listen, et rent nummer eller et profil-link (…/VisSpiller/#123)
        let id = (/\((\d{1,9})\)\s*$/.exec(tekst) || /#(\d{1,9})\s*$/.exec(tekst) || /^(\d{1,9})$/.exec(tekst) || [])[1];
        if (!id) {
            const traef = data.spillere.filter((s) => s.navn.toLowerCase().includes(tekst.toLowerCase()));
            if (traef.length === 1) id = traef[0].id;
            else {
                el.tilfoejNote.textContent = traef.length
                    ? `${traef.length} spillere matcher — vælg én på listen.`
                    : 'Ingen i klubbens holdkampe matcher. Har spilleren ikke spillet holdkamp i år, så indsæt linket til profilen på badmintonplayer.dk.';
                return;
            }
        }
        if (trup.some((s) => s.id === id)) { el.tilfoejNote.textContent = 'Spilleren er allerede i truppen.'; el.tilfoej.value = ''; return; }
        if (trup.length >= 30) { el.tilfoejNote.textContent = 'Truppen kan højst have 30 spillere.'; return; }
        const kendt = data.spillere.find((s) => s.id === id);
        const snap = foerSkift();
        const ny = { id, navn: kendt ? kendt.navn : `Spiller ${id}`, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil: null, manuel: {}, status: 'henter', reserve: '' };
        trup.push(ny);
        el.tilfoej.value = '';
        forslag = [];
        tegnAlt();
        trupSkift(snap, [ny], []);
        hentPoint();
    }

    // ── Opstilling ──────────────────────────────────────────────────────────
    const SAEDE_NAVN = { M: 'dreng', K: 'pige' };

    function tegnPladser(r) {
        const kan = trup.filter((s) => s.kan);
        // Fejl og forbehold, der nævner en plads, vises ved pladsen (teksten under den første, kanten på alle)
        const vedPlads = new Map(), kant = new Map();
        for (const f of (r ? r.fund : [])) {
            if (f.niveau === 'info' || !f.pladser || !f.pladser.length) continue;
            if (!vedPlads.has(f.pladser[0])) vedPlads.set(f.pladser[0], []);
            vedPlads.get(f.pladser[0]).push(f);
            for (const i of f.pladser) if (kant.get(i) !== 'fejl') kant.set(i, f.niveau);
        }
        // Kun spillere, der må stå på pladsen (ukendt køn vises, så det kan rettes i truppen)
        const valg = (valgt, felt, saede) => {
            const liste = kan.filter((s) => !saede || !koen(s) || koen(s) === saede || s.id === valgt)
                .sort((a, b) => (tal(b, felt) || 0) - (tal(a, felt) || 0));
            return '<option value="">— Ikke sat —</option>' + liste.map((s) => {
                const p = tal(s, felt);
                return `<option value="${esc(s.id)}"${s.id === valgt ? ' selected' : ''}>${esc(s.navn)}${p == null ? '' : ` (${p})`}</option>`;
            }).join('');
        };
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        // På en helt tom opstilling er det Auto, man skal bruge — ikke en reserve til hver plads
        const medReserve = !laastKamp() && R.brugte(ops).length > 0;
        el.pladser.innerHTML = R.pladsListe(format).map((p, i) => {
            const ids = R.hentPlads(ops, format, i);
            const fuld = ids.every((id) => id && S[id]);
            const sum = fuld && ids.some((id) => tal(S[id], p.felt) != null) ? ids.reduce((n, id) => n + (tal(S[id], p.felt) || 0), 0) : null;
            const fundHer = (vedPlads.get(i) || []).map((f) => `<p class="plads-fund plads-fund--${f.niveau}">${esc(f.tekst)}</p>`).join('');
            return `<div class="plads-raekke${kant.has(i) ? ` plads--${kant.get(i)}` : ''}"><span class="plads-navn">${esc(p.navn)}</span>
                <div class="plads-valg${ids.length === 2 ? ' plads-valg--to' : ''}">${ids.map((id, j) => {
                    const hvem = ids.length === 2 ? (p.saeder[j] ? `, ${SAEDE_NAVN[p.saeder[j]]}` : `, ${j ? 'anden' : 'første'} spiller`) : '';
                    return `<select data-p="${i}" data-j="${j}" aria-label="${esc(p.navn)}${hvem}">${valg(id, p.felt, p.saeder[j])}</select>`;
                }).join('')}</div>
                <span class="plads-point">${sum == null ? '' : sum}</span>${fundHer}${medReserve && ids.some((id) => !id)
                    ? `<button type="button" class="tekstknap plads-reserve" data-reserve="${i}">Find reserve</button>` : ''}</div>`;
        }).join('');
    }

    // ── Find reserve: hvem er ledig og må spille på en tom plads ────────────
    let reservePlads = null;   // { i, j }
    const RESERVE_POINT = 30;  // opslag pr. gang — af hensyn til badmintonplayer.dk

    /** Klubbens spillere til pladsen → { mulige: [...], ikke: [{ navn, grund }] } */
    function reserveKandidater(i, j) {
        const plads = R.pladsListe(format)[i], saede = plads.saeder[j];
        const dag = kampDagNu(), uge = dag ? mandag(dag) : '';
        const iRunden = uge ? kalPoster().filter((p) => p.uge === uge && p.h.noegle !== hold.noegle) : [];
        const vant = saedvanligt(), brugte = new Set(R.brugte(ops)), ctx = kontekst();
        const fejlFoer = new Set(R.tjek(ops, ctx).fund.filter((f) => f.niveau === 'fejl').map((f) => f.tekst));
        const alle = trup.filter((s) => !brugte.has(s.id)).map((s) => ({ id: s.id, navn: s.navn, koen: koen(s), profil: s.profil, trup: s }));
        for (const s of bruttoSpillere()) if (!trup.some((t) => t.id === s.id)) alle.push({ id: s.id, navn: s.navn, koen: s.koen, profil: s.profil, aargange: s.aargange, trup: null });
        const mulige = [], ikke = [];
        for (const s of alle) {
            const nej = (grund) => { ikke.push({ navn: s.navn, grund }); };
            if (saede && s.koen && s.koen !== saede) continue;          // pladsen er til det andet køn — ikke værd at nævne
            const p = s.profil || {}, t = (v) => (typeof v === 'number' ? v : null);
            const c = s.trup ? ctx.spillere[s.id] : {
                id: s.id, navn: s.navn, koen: s.koen, alder: p.alder || null, bogstav: p.bogstav || null, kampe: 0,
                niveau: t(p.niveauStart), single: t(p.single), double: t(p.double), mix: t(p.mix), over: 0, reserve: false, reserveFor: null
            };
            // Uden profil kendes alderen kun fra de hold, spilleren har spillet på
            if (!c.alder && !s.trup) {
                const ha = R.ALDER_RANG[(R.normAlder(raekke.alder) || '').replace('U17/U19', 'U17')] || 0;
                if (!s.aargange.some((a) => Math.abs((R.ALDER_RANG[(R.normAlder(a) || '').replace('U17/U19', 'U17')] || 0) - ha) <= 1)) continue;
            }
            const st = R.spillerStatus(c, ctx);
            if (st.status === 'nej') { if (s.trup) nej(st.note); continue; }
            const ab = afbudDag(s.id, dag);
            if (ab.length) { nej(`afbud ${afbudTekst(ab[0])}`); continue; }
            const andet = iRunden.find((x) => x.ids.includes(s.id));
            if (andet) { nej(`${andet.k.spillet ? 'har spillet' : 'står'} på ${andet.h.aargang} ${andet.h.hold} i samme runde`); continue; }
            const proev = JSON.parse(JSON.stringify(ops));
            R.saetPlads(proev, format, i, j, s.id);
            const fejl = R.tjek(proev, { ...ctx, spillere: { ...ctx.spillere, [s.id]: c } }).fund.find((f) => f.niveau === 'fejl' && !fejlFoer.has(f.tekst));
            if (fejl) { nej(fejl.tekst); continue; }
            const v = (vant.get(s.id) || {}).noegle;
            const noter = [];
            if (s.trup && !s.trup.kan) noter.push('krydset fra under Spillere');
            if (v && v !== hold.noegle) noter.push(`spiller normalt på ${v}`);
            if (!s.profil) noter.push('alder og point tjekkes, når de er hentet'); else if (st.note) noter.push(st.note);
            mulige.push({ ...s, point: c[plads.felt], iTrup: !!s.trup, kan: !!(s.trup && s.trup.kan), sikker: st.status === 'ok', noter });
        }
        // Først dem i truppen, der kan — så de sikre, så dem med noget at tjekke. Flest point først
        const orden = (s) => (s.kan ? 0 : s.sikker ? 1 : 2);
        mulige.sort((a, b) => orden(a) - orden(b) || (b.point || 0) - (a.point || 0) || a.navn.localeCompare(b.navn, 'da'));
        return { mulige, ikke };
    }

    function tegnReserver(note) {
        const { i, j } = reservePlads, plads = R.pladsListe(format)[i];
        const { mulige, ikke } = reserveKandidater(i, j);
        el.reserveTitel.textContent = `Reserve til ${plads.navn}${plads.saeder[j] && R.hentPlads(ops, format, i).length === 2 ? ` (${SAEDE_NAVN[plads.saeder[j]]})` : ''}`;
        el.reserveTekst.textContent = note || (mulige.length
            ? `${mulige.length} ${mulige.length === 1 ? 'spiller er ledig' : 'spillere er ledige'}. ${mulige.some((s) => !s.profil) ? 'Hent point for at se, hvem der også må stå på pladsen.' : 'De må alle stå på pladsen — se eventuelle noter.'}`
            : 'Ingen af klubbens kendte spillere er ledige og må stå på pladsen.');
        el.reserveListe.innerHTML = (mulige.length ? `<ul class="reserveliste">${mulige.map((s) => `<li>
                <button type="button" class="reserve" data-id="${esc(s.id)}">
                    <span class="reserve-navn">${esc(s.navn)}${s.iTrup ? ' <span class="maerke maerke--sat">i truppen</span>' : ''}</span>
                    <span class="reserve-point">${s.point == null ? 'point ikke hentet' : `${nf.format(s.point)} point`}</span>
                    ${s.noter.length ? `<span class="reserve-note">${esc(s.noter.join(' · '))}</span>` : ''}
                </button></li>`).join('')}</ul>` : '')
            + (ikke.length ? `<details class="ob-flere"><summary>${ikke.length} kan ikke</summary><ul>${ikke.map((x) => `<li>${esc(x.navn)}: ${esc(x.grund)}</li>`).join('')}</ul></details>` : '');
        const uden = mulige.filter((s) => !s.profil).slice(0, RESERVE_POINT);
        vis(el.reservePoint, uden.length > 0);
        el.reservePoint.disabled = false;
        el.reservePoint.dataset.ids = uden.map((s) => s.id).join('.');
        el.reservePoint.textContent = `Hent point for ${uden.length}`;
    }

    function aabnReserve(i) {
        const j = R.hentPlads(ops, format, i).findIndex((id) => !id);
        if (j < 0) return;
        reservePlads = { i, j };
        tegnReserver();
        if (!el.reserveDialog.open) el.reserveDialog.showModal();
    }

    function vaelgReserve(id) {
        const { i, j } = reservePlads;
        let s = trup.find((x) => x.id === id);
        if (!s) {
            if (trup.length >= 30) { el.reserveTekst.textContent = 'Truppen kan højst have 30 spillere. Fjern en under Spillere først.'; return; }
            const b = bruttoSpillere().find((x) => x.id === id);
            if (!b) return;
            const kendt = data.spillere.find((x) => String(x.id) === id);
            // Køn, der kun kendes fra sidste sæson, skal gemmes med
            const manuel = b.koen && !(kendt && kendt.koen) ? { koen: b.koen } : {};
            s = { id, navn: b.navn, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil: b.profil, manuel, status: b.profil ? 'klar' : 'henter', reserve: '' };
            trup.push(s);
        }
        const gammel = JSON.parse(JSON.stringify(ops));
        s.kan = true;
        R.saetPlads(ops, format, i, j, id);
        huskFortryd(gammel, format, 'Fortryd reserve');
        beroert = true; forslag = [];
        aendring = null;
        el.reserveDialog.close();
        tegnAlt();
        hentPoint();
    }

    // ── Tidligere udgaver af opstillingen ───────────────────────────────────
    let historikFor = '', historikUdgaver = [];
    function tegnHistorik() {
        const med = egen() && !!aktivKamp && !laastKamp() && !!sKamp();
        vis(el.historik, med);
        const n = `${hold.noegle}|${aktivKamp}`;
        if (historikFor !== n) { historikFor = n; historikUdgaver = []; el.historik.open = false; el.historikIndhold.innerHTML = ''; }
    }
    async function hentHistorik() {
        const n = historikFor;
        el.historikIndhold.innerHTML = '<p class="panel-sub">Henter …</p>';
        let svar;
        try {
            await gemStraks();
            svar = await api(`/api/hold/opstillinger/historik?${new URLSearchParams({ saeson, hold: hold.noegle, kampNr: aktivKamp })}`);
        } catch { svar = null; }
        if (historikFor !== n || !hold) return;
        if (!svar || svar.status !== 200) { el.historikIndhold.innerHTML = '<p class="panel-sub">Kunne ikke hentes — prøv igen.</p>'; return; }
        historikUdgaver = svar.json.udgaver.filter((u) => u.data && u.data.ops && (u.data.fmt === format || (toModeller(u.data.fmt) && toModeller(format))));
        el.historikIndhold.innerHTML = historikUdgaver.length ? `<p class="panel-sub">De seneste udgaver, der er skrevet over. Bruger du en af dem, gemmes den, der står nu, i stedet her.</p>
            <ol class="historikliste">${historikUdgaver.map((u, i) => `<li>
                <p><strong>${esc(naar(u.tid))}</strong> ${esc(u.af ? lederNavn(u.af) : 'en holdleder')} <button type="button" class="knap knap--sekundaer knap--lille" data-udgave="${i}">Brug denne</button></p>
                <ul>${linjerFor(u.data.fmt, u.data.ops, new Map(Object.entries(u.data.navne || {}))).map((l) => `<li><span>${esc(l.plads)}</span> ${esc(l.navne)}</li>`).join('')}</ul></li>`).join('')}</ol>`
            : '<p class="panel-sub">Ingen endnu. En udgave gemmes her, når en anden holdleder retter opstillingen, eller når den ændres efter en pause.</p>';
    }
    function brugUdgave(i) {
        const u = historikUdgaver[i];
        if (!u || laastKamp()) return;
        const gammel = JSON.parse(JSON.stringify(ops)), foerFormat = format;
        saetFormat(u.data.fmt);
        ops = opsFraQuery(u.data.ops);
        const dag = kampDagNu(), ude = [];
        for (const id of R.brugte(u.data.ops)) {
            const s = trup.find((x) => x.id === id);
            const navn = s ? s.navn : (u.data.navne || {})[id] || `Spiller ${id}`;
            if (!s) ude.push(`${navn} er ikke i truppen mere`);
            else if (afbudDag(id, dag).length) { fjernFraOps(id); ude.push(`${navn} har afbud`); }
            else s.kan = true;
        }
        huskFortryd(gammel, foerFormat, 'Fortryd skift');
        beroert = true; forslag = []; aendring = null;
        el.historik.open = false;
        tegnAlt();
        el.autoNote.textContent = `Udgaven fra ${naar(u.tid)} er sat ind.${ude.length ? ` ${opremsning(ude)}, så pladsen er tom.` : ''}`;
        el.autoNote.classList.toggle('fejl', ude.length > 0);
    }

    // ── Næste runde: det, holdlederen skal have styr på ─────────────────────
    /** Dine hold (ellers klubbens) i den næste runde: er holdet sat, hvem har afbud, og hvem står på to hold. */
    function tegnNaeste() {
        const idag = idagIso(), slut = plusDage(idag, 42);
        const alle = egen() ? kalPoster().filter((p) => holdRaekke(p.h).understoettet) : [];
        const kommende = alle.filter((p) => !p.k.spillet && p.dag >= idag && p.dag <= slut);
        const mine = kommende.filter((p) => server.hold[p.h.noegle] && server.hold[p.h.noegle].ledere.includes(server.mig));
        const grund = mine.length ? mine : kommende;
        vis(el.naeste, grund.length > 0);
        if (!grund.length) return;
        // Den næste runde pr. hold; uden egne hold kun klubbens allernæste runde
        const foerste = new Map();
        for (const p of grund) if (!foerste.has(p.h.noegle)) foerste.set(p.h.noegle, p.uge);
        const viste = grund.filter((p) => (mine.length ? p.uge === foerste.get(p.h.noegle) : p.uge === grund[0].uge));
        const dobbelt = kalDobbelt(alle), vant = saedvanligeHold().bedst;
        let klar = 0;
        const raekker = viste.map((p) => {
            const g = p.ids.length ? gemtHold(p.h.noegle).kampe[p.k.nr] : null;
            const tomme = g ? R.pladsListe(g.fmt).reduce((n, _, i) => n + R.hentPlads(g.ops, g.fmt, i).filter((id) => !id).length, 0) : 0;
            const adv = [];
            p.ids.forEach((id, i) => { if (afbudDag(id, p.dag).length) adv.push(`${p.navne[i]} har afbud, men står på holdet`); });
            for (const d of dobbelt.get(p.uge) || []) if (!d.reserve && p.navne.includes(d.navn)) adv.push(d.tekst);
            const afbud = p.h.spillere.filter((s) => !p.ids.includes(String(s.id)) && (vant.get(s.id) || {}).noegle === p.h.noegle && afbudDag(s.id, p.dag).length).map((s) => s.navn);
            if (g && !tomme && !adv.length) klar++;
            const maerke = !g ? '<span class="maerke maerke--advarsel">Ikke sat</span>'
                : tomme ? `<span class="maerke maerke--advarsel">${tomme} ${tomme === 1 ? 'plads mangler' : 'pladser mangler'}</span>` : '<span class="maerke maerke--sat">Hold sat</span>';
            const q = new URLSearchParams({ klub: klub.id, navn: klub.navn, hold: p.h.noegle, kamp: p.k.nr, f: g ? 'hold' : 'trup' });
            return `<li><a class="naeste-kamp" href="?${esc(q.toString())}">
                <span class="naeste-tid">${esc(langDag(p.dag))}${klokken(p.k) ? ` kl. ${esc(klokken(p.k))}` : ''}</span>
                <span class="naeste-hold"><strong>${esc(p.h.aargang)} ${esc(p.h.hold)}</strong> mod ${esc(p.k.hjemme === p.h.hold ? p.k.ude : p.k.hjemme)} <span class="maerke">${kampSted(p.k, p.h).maerke}</span></span>
                ${maerke}
                ${adv.length ? `<span class="naeste-note naeste-note--adv">${[...new Set(adv)].map(esc).join('<br>')}</span>` : ''}
                ${afbud.length ? `<span class="naeste-note">Afbud: ${esc(afbud.join(', '))}</span>` : ''}
            </a></li>`;
        });
        el.naeste.innerHTML = `<div class="titel"><h2 id="naesteTitel">${mine.length ? 'Dine næste kampe' : 'Klubbens næste runde'}</h2></div>
            <p class="panel-sub">${klar === viste.length ? 'Alt er klar.' : `${klar} af ${viste.length} er klar.`}</p>
            <ul class="naesteliste">${raekker.join('')}</ul>`;
    }

    function pladsAendret(e) {
        const t = e.target;
        if (t.tagName !== 'SELECT') return;
        R.saetPlads(ops, format, Number(t.dataset.p), Number(t.dataset.j), t.value || null);
        tegnAlt({ behold: t });
    }

    function tegnFund(r) {
        const brugt = R.brugte(ops).length;
        const tomme = R.pladsListe(format).filter((_, i) => R.hentPlads(ops, format, i).some((id) => !id)).length;

        const andel = (v, max) => (max ? `<span class="af">/ ${nf.format(max)}</span>` : '');
        const over = (v, max) => (max && v > max ? ' over' : '');
        el.holdtal.innerHTML = brugt ? `
            <div class="tal-kort${over(r.sum, loftFor(hold, raekke))}"><span class="vaerdi">${nf.format(Math.round(r.sum))}${andel(r.sum, loftFor(hold, raekke))}</span><span class="etiket">Holdets niveaupoint</span></div>
            ${blandet()
                ? `<div class="tal-kort${over(r.bedsteDreng, raekke.drengMax)}"><span class="vaerdi">${nf.format(r.bedsteDreng || 0)}${andel(r.bedsteDreng, raekke.drengMax)}</span><span class="etiket">Bedste dreng</span></div>
            <div class="tal-kort${over(r.bedstePige, raekke.pigeMax)}"><span class="vaerdi">${nf.format(r.bedstePige || 0)}${andel(r.bedstePige, raekke.pigeMax)}</span><span class="etiket">Bedste pige</span></div>`
                : `<div class="tal-kort${over(r.bedste, raekke.bedsteMax)}"><span class="vaerdi">${nf.format(r.bedste)}${andel(r.bedste, raekke.bedsteMax)}</span><span class="etiket">Bedste spiller</span></div>`}
            <div class="tal-kort"><span class="vaerdi">${r.antal}</span><span class="etiket">Spillere i kampen</span></div>` : '';

        const fejl = r.fund.filter((f) => f.niveau === 'fejl');
        const alle = R.pladsListe(format).length;
        let status = '', kort = '', tone = 'tom';
        if (!brugt) { status = '<p class="status status--tom">Sæt spillere på pladserne — eller brug Auto.</p>'; kort = 'Holdet er ikke sat'; }
        else if (fejl.length) { status = `<p class="status status--fejl">Ikke lovlig: ${fejl.length} fejl</p>`; kort = `Ikke lovlig: ${fejl.length} fejl`; tone = 'fejl'; }
        else if (tomme && (blandet() || r.antal >= R.GRUNDTAL[format])) {
            status = `<p class="status status--tom">Ingen fejl indtil videre — ${tomme} ${tomme === 1 ? 'plads' : 'pladser'} er tomme.</p>`;
            kort = 'Ingen fejl indtil videre';
        } else {
            const tjek = r.fund.filter((f) => f.niveau === 'advarsel').length;
            status = `<p class="status status--ok">Lovlig opstilling${tjek ? ` — med ${tjek} forbehold, du selv skal tjekke` : ''}</p>`;
            kort = tjek ? `Lovlig — ${tjek} forbehold` : 'Lovlig opstilling';
            tone = tjek ? 'advarsel' : 'ok';
        }

        // Fast statuslinje: kan ses fra alle faner
        const loft = loftFor(hold, raekke);
        el.holdstatus.className = `holdstatus holdstatus--${tone}`;
        el.holdstatus.innerHTML = `<span class="hs-prik" aria-hidden="true"></span><strong>${esc(kort)}</strong>`
            + (brugt ? `<span class="hs-tal${loft && r.sum > loft ? ' over' : ''}">${nf.format(Math.round(r.sum))}${loft ? ` / ${nf.format(loft)}` : ''} point</span>` : '')
            + `<span class="hs-tal">${alle - tomme} af ${alle} pladser</span>`;

        // Det, der står ved en plads, gentages ikke i listen
        const ikon = { fejl: 'Fejl', advarsel: 'Tjek', info: 'Note' };
        const rest = r.fund.filter((f) => f.niveau === 'info' || !f.pladser || !f.pladser.length);
        const vedPladser = r.fund.length - rest.length;
        el.fund.innerHTML = status
            + (vedPladser ? `<p class="fund-henvis">${vedPladser} ${vedPladser === 1 ? 'bemærkning står' : 'bemærkninger står'} ved pladserne.</p>` : '')
            + (rest.length ? `<ul class="fundliste">${rest.map((f) => `<li class="fund--${f.niveau}"><span class="fund-type">${ikon[f.niveau]}</span><span>${esc(f.tekst)}</span></li>`).join('')}</ul>` : '');
        return r;
    }

    /** Ruller, så elementet står øverst. offsetTop dur ikke her: <main> er positioneret. */
    function rulTil(node) {
        window.scrollTo({ top: Math.max(0, node.getBoundingClientRect().top + window.scrollY - 10), behavior: 'smooth' });
    }

    // ── Faner ───────────────────────────────────────────────────────────────
    function gaaTil(navn, rul) {
        fane = navn;
        for (const b of document.querySelectorAll('#trinbar .fane')) {
            const valgt = b.dataset.fane === navn;
            b.classList.toggle('valgt', valgt);
            b.setAttribute('aria-selected', String(valgt));
            b.tabIndex = valgt ? 0 : -1;
            $('f-' + b.dataset.fane).hidden = !valgt;
        }
        if (rul) rulTil($('trinbar'));
        if (navDel && hold && navDel.hold === hold.noegle) navSynk();
    }

    // ── Ændring af truppen: spørg, om opstillingen skal opdateres ──────────
    const opremsning = (navne) => (navne.length < 2 ? navne.join('') : `${navne.slice(0, -1).join(', ')} og ${navne[navne.length - 1]}`);

    /** Kaldes FØR truppen ændres: holder på opstillingen, som den så ud. */
    function foerSkift() {
        return { foer: linjer(ops), brugte: R.brugte(ops), ops: JSON.stringify(ops), format };
    }

    /**
     * Kaldes EFTER truppen er ændret. Rører ændringen opstillingen (en på holdet er taget ud, eller
     * en ny er kommet til, mens der står et hold), samles den i én linje, der tilbyder Auto —
     * uden at afbryde, så flere afbud kan krydses af lige efter hinanden.
     */
    function trupSkift(snap, ind, ud, tekst) {
        const aaben = aendring && !aendring.efter && !aendring.grund ? aendring : null;
        const a = aaben || { ind: [], ud: [], foer: snap.foer, foerOps: snap.ops, format: snap.format, efter: null, grund: null };
        // Krydset på igen lige efter: sæt spilleren tilbage på sine pladser, hvis de stadig er tomme
        const igen = ind.filter((x) => a.ud.some((y) => y.id === x.id));
        if (igen.length) {
            const foer = JSON.parse(a.foerOps);
            if (a.format === format) R.pladsListe(format).forEach((_, i) => {
                R.hentPlads(foer, format, i).forEach((id, j) => { if (igen.some((x) => x.id === id) && !R.hentPlads(ops, format, i)[j]) R.saetPlads(ops, format, i, j, id); });
            });
            a.ud = a.ud.filter((x) => !igen.some((y) => y.id === x.id));
        }
        a.ud.push(...ud.filter((x) => snap.brugte.includes(x.id) && !a.ud.some((y) => y.id === x.id)));
        const nye = ind.filter((x) => !igen.includes(x));
        a.ind = a.ind.filter((x) => !ud.some((y) => y.id === x.id));
        if (snap.brugte.length || aaben) a.ind.push(...nye);
        if (tekst && a.ud.length) a.tekst = tekst;
        aendring = a.ud.length || a.ind.length ? a : null;
        if (igen.length) tegnAlt(); else tegnAendring();
    }

    function aendringTekst() {
        if (aendring.tekst) return aendring.tekst;
        const dele = [];
        if (aendring.ud.length) dele.push(`${opremsning(aendring.ud.map((x) => x.navn))} er taget ud`);
        if (aendring.ind.length) dele.push(`${opremsning(aendring.ind.map((x) => x.navn))} er kommet med i truppen`);
        return dele.join(', og ') + '.';
    }

    /** Linjen står på fanen Opstilling og — mens man krydser af — fast nederst på fanen Spillere. */
    function tegnAendring() {
        if (!aendring) {
            el.afbud.hidden = el.afbudBar.hidden = true;
            el.afbud.innerHTML = el.afbudBar.innerHTML = '';
            return;
        }
        // Nye spilleres point skal være hentet, før Auto kan regne rigtigt
        const henter = trup.some((s) => s.status === 'henter' && aendring.ind.some((x) => x.id === s.id));
        const auto = `<button type="button" class="knap knap--lille" data-aendring="auto"${henter ? ' disabled' : ''}>${henter ? 'Henter point …' : 'Opdatér med Auto'}</button>`;
        const luk = (t) => `<button type="button" class="knap knap--sekundaer knap--lille" data-aendring="luk">${t}</button>`;
        const aendret = aendring.efter ? aendring.efter.map((l, i) => ({ plads: l.plads, foer: aendring.foer[i] ? aendring.foer[i].navne : '', efter: l.navne })).filter((x) => x.foer !== x.efter) : [];
        const status = aendring.efter
            ? (aendret.length ? 'Opstillingen er sat om med Auto:' : 'Auto gav samme opstilling som før.')
            : (aendring.grund || (aendring.ud.length ? 'Pladserne står tomme, til du sætter en anden på.' : 'Opstillingen er ikke ændret.'));
        el.afbud.hidden = false;
        el.afbud.innerHTML = `<div class="afbud-boks">
            <p><strong>${esc(aendringTekst())}</strong> ${esc(status)}</p>
            ${aendret.length ? `<ul class="afbud-liste">${aendret.map((x) => `<li><span>${esc(x.plads)}</span>${esc(x.foer)} → <strong>${esc(x.efter)}</strong></li>`).join('')}</ul>
                <p class="afbud-note">Andre forslag står under Auto.</p>` : ''}
            <div class="eksport">${aendring.efter ? '' : auto}${luk('Luk')}</div></div>`;
        el.afbudBar.hidden = !!(aendring.efter || aendring.grund);
        el.afbudBar.innerHTML = el.afbudBar.hidden ? '' : `<p><strong>${esc(aendringTekst())}</strong> ${aendring.ud.length ? 'Pladserne på holdet er tomme.' : ''}</p><div class="eksport">${auto}${luk('Lad stå')}</div>`;
    }

    function saetOm() {
        if (!aendring) return;
        const holdVed = hold, kampVed = aktivKamp, a = aendring;
        gaaTil('hold');
        autoMedLinje().then((res) => {
        if (hold !== holdVed || aktivKamp !== kampVed || aendring !== a) return;
        el.autoNote.textContent = '';
        el.autoKnap.disabled = false;
        if (!res.forslag.length) {
            aendring.grund = res.grund || 'Auto kunne ikke finde en lovlig opstilling med dem, der er i truppen.';
            tegnAendring();
        } else {
            forslag = res.forslag;
            ops = JSON.parse(JSON.stringify(forslag[0].ops));
            aendring.efter = linjer(ops);
            aendring.grund = null;
            tegnAlt();
        }
        el.afbud.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    }

    /** Husk opstillingen, til den næste ændring af pladserne. Kaldes, når den nye er sat ind i ops. */
    function huskFortryd(gammel, gammeltFormat, tekst) {
        fortryd = { ops: JSON.stringify(gammel), format: gammeltFormat, efter: JSON.stringify(ops), kamp: aktivKamp, tekst };
    }
    function tegnFortryd() {
        if (fortryd && (fortryd.kamp !== aktivKamp || fortryd.efter !== JSON.stringify(ops))) fortryd = null;
        vis(el.fortrydKnap, !!fortryd);
        if (fortryd) el.fortrydKnap.textContent = fortryd.tekst;
    }

    // ── Auto ────────────────────────────────────────────────────────────────
    function tegnAntal() {
        const kan = trup.filter((s) => s.kan).length;
        if (blandet()) { el.autoKnap.disabled = kan < 2; return; }
        const grund = R.GRUNDTAL[format];
        const maks = Math.min(kan, R.MAKS_SPILLERE[format]);
        const foer = Number(el.antal.value) || 0;
        const valg = [];
        for (let n = Math.min(2, maks); n <= maks; n++) valg.push(n);
        el.antal.innerHTML = valg.map((n) => `<option value="${n}">${n}${n < grund ? ' (afbud)' : ''}</option>`).join('') || '<option value="">–</option>';
        // Alle, der er krydset af, er med — indtil holdlederen selv vælger et andet antal
        const oensket = antalValgt && foer >= 2 && foer <= maks ? foer : maks;
        if (valg.includes(oensket)) el.antal.value = String(oensket);
        el.antal.title = kan > maks ? `${kan} er krydset af, men holdtypen har højst ${maks} spillere i en holdkamp. Auto vælger blandt dem.` : '';
        el.autoKnap.disabled = kan < 2;
    }

    // Auto regner i baggrunden (auto-worker.js), så siden ikke fryser. Højst 10 sekunder.
    const AUTO_MAX_MS = 10000;
    let autoWorker = null, autoNr = 0;
    function regnAuto(ctx, valg, fremdrift) {
        return new Promise((ok, fejl) => {
            if (autoWorker) autoWorker.terminate();
            const id = ++autoNr;
            const w = autoWorker = new Worker('auto-worker.js?v=2');
            const slut = () => { w.terminate(); if (autoWorker === w) autoWorker = null; };
            w.onmessage = (e) => {
                if (e.data.id !== id) return;
                if (e.data.res) { slut(); ok(e.data.res); } else fremdrift(e.data.fremdrift);
            };
            w.onerror = (e) => { e.preventDefault(); slut(); fejl(new Error('worker')); };
            w.postMessage({ id, ctx, valg: { ...valg, fristMs: AUTO_MAX_MS } });
        });
    }

    /** Regner Auto for det valgte hold og viser "Regner …" med en linje imens. → Promise<res> */
    function autoMedLinje() {
        el.autoNote.textContent = 'Regner …';
        el.autoNote.classList.remove('fejl');
        el.autoKnap.disabled = true;
        const ctx = kontekst();
        const valg = { tilraadighed: trup.filter((s) => s.kan).map((s) => s.id), antal: Number(el.antal.value) };
        const start = Date.now();
        const vis1 = (del) => {
            // Linjen kommer først frem, når det tager mere end et øjeblik
            if (Date.now() - start < 400) return;
            el.autoNote.innerHTML = `Regner mulighederne igennem … <progress class="auto-bar" max="100" value="${Math.round(del * 100)}"></progress>`;
        };
        return regnAuto(ctx, valg, vis1)
            // Uden baggrundstråd (meget gamle browsere): regn i selve siden med den korte frist
            .catch(() => new Promise((ok) => setTimeout(() => ok(R.auto(ctx, valg)), 30)));
    }

    function koerAuto() {
        el.forslag.innerHTML = '';
        const holdVed = hold, kampVed = aktivKamp;
        autoMedLinje().then((res) => {
            // Har holdlederen skiftet hold eller kamp imens, gælder svaret ikke længere
            if (hold !== holdVed || aktivKamp !== kampVed) { el.autoNote.textContent = ''; return; }
            forslag = res.forslag;
            el.autoKnap.disabled = false;
            const mangler = trup.filter((s) => s.kan && talFelter().some((f) => tal(s, f) == null)).length;
            el.autoNote.textContent = res.grund
                || (mangler ? `${mangler} ${mangler === 1 ? 'spiller mangler' : 'spillere mangler'} point og er regnet som 0 — tast tallene i truppen for et sikkert resultat.` : '')
                || (res.afbrudt ? 'Der er rigtig mange muligheder — Auto stoppede efter 10 sekunder, og forslagene er de bedste af dem, der blev regnet igennem. Kryds dem af, der ikke skal med, for et sikkert svar.' : '');
            el.autoNote.classList.toggle('fejl', !!res.grund);
            if (forslag.length) brug(0); else tegnForslag();
            });
    }

    function linjer(o, medReserve) {
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        const mrk = (s) => (!medReserve || !s.reserve ? '' : (s.reserve !== 'ja' && S[s.reserve] ? ` (reserve for ${S[s.reserve].navn})` : ' (reserve)'));
        // Kun afskriften til badmintonplayer.dk skriver "Ikke fremmødt" — ellers er pladsen bare ikke sat
        const tom = medReserve ? 'Ikke fremmødt' : 'Ikke sat';
        const n = (id) => (id && S[id] ? S[id].navn + mrk(S[id]) : tom);
        return R.pladsListe(format).map((p, i) => {
            const ids = R.hentPlads(o, format, i);
            return { plads: p.navn, navne: ids.some(Boolean) ? ids.map(n).join(' / ') : tom };
        });
    }

    function tegnForslag() {
        if (!forslag.length) { el.forslag.innerHTML = ''; return; }
        const aktiv = JSON.stringify(ops);
        const valgt = forslag.findIndex((f) => JSON.stringify(f.ops) === aktiv);
        const f = forslag[valgt];
        el.forslag.innerHTML = `<div class="valg" role="group" aria-label="Autos forslag">${forslag.map((x, i) =>
            `<button type="button" class="valg-knap${i === valgt ? ' valgt' : ''}" data-i="${i}" aria-pressed="${i === valgt}">${esc(x.titel)}</button>`).join('')}</div>
            <p class="forslag-meta">${f ? `Samlet styrke ${nf.format(f.styrke)} · ${f.kampeSum} holdkampe i alt blandt de valgte${forslagPris(f)}`
                : 'Opstillingen er rettet i hånden — vælg et forslag for at gå tilbage til det.'}</p>
            ${f && f.typer.includes('fordeling') ? `<p class="forslag-meta forslag-grund">${esc(fordelingGrund(f))}</p>` : ''}`;
        el.forslag.querySelectorAll('button').forEach((k) => k.addEventListener('click', () => brug(Number(k.dataset.i))));
    }

    /** Hvad koster forslaget i styrke i forhold til det stærkeste? */
    function forslagPris(f) {
        const st = forslag.find((x) => x.typer.includes('staerkest'));
        return st && st !== f && st.styrke > f.styrke ? ` · ${nf.format(st.styrke - f.styrke)} point lavere end Stærkest` : '';
    }

    /** Hvorfor "Flest i kamp" har valgt, som det har. */
    function fordelingGrund(f) {
        const t = fordelingTal().tal;
        const med = new Set(f.spillere);
        const navn = (s) => s.navn.split(' ')[0];
        const ind = trup.filter((s) => med.has(s.id) && t.get(s.id) && t.get(s.id).over > 0)
            .map((s) => { const x = t.get(s.id); return `${navn(s)} (${x.holdkampe ? `siddet over ${x.over} ${x.over === 1 ? 'gang' : 'gange'}${x.overSidst ? ', senest sidst' : ''}` : 'har ikke spillet endnu'})`; });
        const ude = trup.filter((s) => s.kan && !med.has(s.id)).map(navn);
        return 'Fordeler kampene over sæsonen: dem, der har siddet over flest gange, kommer med, og de ekstra kampe går til dem, der har spillet mindst.'
            + (ind.length ? ` Med denne gang: ${ind.join(', ')}.` : '')
            + (ude.length ? ` Sidder over: ${ude.join(', ')}.` : '');
    }

    function brug(i) {
        ops = JSON.parse(JSON.stringify(forslag[i].ops));
        tegnAlt();
    }

    // ── Klubbens mulige spillere til holdet ─────────────────────────────────
    function rydKandidater() {
        kandidatGen++;
        kandidatListe = [];
        kandidatMap.clear();
        indsatHtml = '';
        el.indsaet.value = '';
        el.indsaetKnap.disabled = false;
        el.kandidatNote.textContent = '';
        el.kandidatNote.classList.remove('fejl');
        el.kandidatKnap.disabled = false;
        vis(el.kandidatHylster, false); vis(el.kandidatFod, false);
    }

    /** Sidste sæsons holdkampe for klubben (samme indsamling som statistikken). → data eller null */
    async function hentForrigeSaeson(status, erAktuel) {
        if (forrigeSaeson.has(klub.id)) return forrigeSaeson.get(klub.id);
        const aar = String(Number(saeson) - 1);
        const sti = `/api/opstilling/klub?clubId=${encodeURIComponent(klub.id)}&clubName=${encodeURIComponent(klub.navn)}&season=${aar}`;
        for (let n = 0; n < 400; n++) {
            let svar;
            try { svar = await api(sti); } catch { return null; }
            if (!erAktuel()) return null;
            if (svar.status === 200) { bar(el.kandidatBar, 1, 1); forrigeSaeson.set(klub.id, svar.json.data); return svar.json.data; }
            if (svar.status !== 202) { bar(el.kandidatBar, 1, 1); status(svar.json.fejl || 'Sidste sæson kunne ikke hentes.'); return null; }
            // Indsamlingen kører: følg den, og spørg igen når den er færdig
            let j = svar.json.job;
            while (j && j.status !== 'færdig') {
                if (j.status === 'fejlet') return null;
                status(`Henter sidste sæsons holdkampe hos badmintonplayer.dk${j.total ? ` — ${j.faerdig} af ${j.total}` : ''} … Det tager nogle minutter første gang.`);
                bar(el.kandidatBar, Math.max(1, jobProcent(j)), 100);
                await pause(2500);
                if (!erAktuel()) return null;
                try { const s2 = await api(`/api/jobs/${encodeURIComponent(j.id)}`); j = s2.status === 200 ? s2.json.job : null; } catch { /* prøv igen */ }
            }
        }
        return null;
    }

    const kandStatus = (t, fejl) => { el.kandidatNote.textContent = t || ''; el.kandidatNote.classList.toggle('fejl', !!fejl); };
    const KAND_MAKS = 80;   // opslag pr. gang — af hensyn til badmintonplayer.dk

    /** Klubbens spillere fra denne og sidste sæsons holdkampe. */
    async function findKandidater() {
        const gen = ++kandidatGen;
        const mitHold = hold;
        const aktuel = () => gen === kandidatGen && hold === mitHold;
        el.kandidatKnap.disabled = true;
        kandStatus('Finder klubbens spillere …');

        const forrige = await hentForrigeSaeson(kandStatus, aktuel);
        if (!aktuel()) return;

        // Hvilke årgange kan komme på tale? Egen gruppe, gruppen under og gruppen over —
        // og for sidste sæson én gruppe længere ned, fordi spillerne kan være rykket op.
        const rang = (a) => R.ALDER_RANG[R.normAlder(a) === 'U17/U19' ? 'U17' : R.normAlder(a)] || 0;
        const min = raekke.alder === 'U17/U19' ? 5 : rang(raekke.alder);
        const max = raekke.alder === 'U17/U19' ? 6 : min;
        let nye = 0, afkortet = false;
        const tag = (liste, lav, hoej, kilde) => {
            for (const s of liste || []) {
                if (trup.some((t) => t.id === s.id)) continue;
                const k = kandidatMap.get(s.id);
                if (k) { if (!k.kilder.includes(kilde)) k.kilder.push(kilde); if (!k.koen) k.koen = s.koen || null; continue; }
                if (!s.aargange.some((a) => rang(a) >= lav && rang(a) <= hoej)) continue;
                if (nye >= KAND_MAKS) { afkortet = true; continue; }
                kandidatMap.set(s.id, { id: s.id, navn: s.navn, koen: s.koen || null, kilder: [kilde] });
                nye++;
            }
        };
        tag(data.spillere, min - 1, max + 1, 'i år');
        tag(forrige && forrige.spillere, min - 2, max, 'sidste sæson');
        // Køn fra sidste sæson, når dette års kampe ikke viser det
        for (const s of (forrige && forrige.spillere) || []) { const k = kandidatMap.get(s.id); if (k && !k.koen) k.koen = s.koen || null; }

        const ekstra = (afkortet ? ` Listen er afkortet til ${KAND_MAKS} spillere.` : '')
            + (forrige ? '' : ' Sidste sæson kunne ikke hentes, så listen bygger kun på dette års holdkampe.');
        if (!kandidatMap.size) {
            el.kandidatKnap.disabled = false;
            return kandStatus(`Ingen andre i klubbens holdkampe passer til holdets aldersgruppe.${ekstra} Indsæt en liste herunder, eller tilføj spillere med nummer eller link.`);
        }
        await visKandidater(aktuel, ekstra);
        el.kandidatKnap.disabled = false;
    }

    /** En indsat liste (rangliste, regneark, numre eller links) lægges i samme liste. */
    async function tjekIndsat() {
        const gen = ++kandidatGen;
        const mitHold = hold;
        const aktuel = () => gen === kandidatGen && hold === mitHold;
        const forrige = forrigeSaeson.get(klub.id);
        const kendte = data.spillere.concat((forrige && forrige.spillere) || []);
        const laest = R.laesIndsat(el.indsaet.value, indsatHtml, kendte);
        const iTrup = laest.ids.filter((id) => trup.some((t) => t.id === id)).length;
        const nyeIds = laest.ids.filter((id) => !trup.some((t) => t.id === id));
        if (!nyeIds.length) {
            return kandStatus(laest.ids.length ? 'Alle spillerne på listen er allerede i truppen.'
                : 'Ingen spillere genkendt. Kopiér listen direkte fra badmintonplayer.dk (så følger spillernes links med), eller indsæt numre eller links — ét pr. linje.', !laest.ids.length);
        }
        const navnAf = new Map(kendte.map((s) => [s.id, s]));
        let nye = 0, afkortet = false;
        for (const id of nyeIds) {
            const k = kandidatMap.get(id);
            if (k) { if (!k.kilder.includes('indsat liste')) k.kilder.push('indsat liste'); continue; }
            if (nye >= KAND_MAKS) { afkortet = true; continue; }
            const kendt = navnAf.get(id);
            const kilder = ['indsat liste'];
            if (data.spillere.some((x) => x.id === id)) kilder.push('i år');
            if (forrige && forrige.spillere.some((x) => x.id === id)) kilder.push('sidste sæson');
            kandidatMap.set(id, { id, navn: kendt ? kendt.navn : `Spiller ${id}`, koen: kendt ? kendt.koen || null : null, kilder });
            nye++;
        }
        el.indsaetKnap.disabled = true;
        kandStatus('Slår spillerne op …');
        const ekstra = (iTrup ? ` ${iTrup} var allerede i truppen.` : '')
            + (laest.ukendte.length ? ` ${laest.ukendte.length} ${laest.ukendte.length === 1 ? 'linje' : 'linjer'} kunne ikke genkendes (fx ${laest.ukendte.slice(0, 2).join(' / ')}) — brug spillerens link i stedet.` : '')
            + (laest.udenLink ? ` ${laest.udenLink} ${laest.udenLink === 1 ? 'linje havde' : 'linjer havde'} ikke et spillerlink og er sprunget over.` : '')
            + (afkortet ? ` Kun de første ${KAND_MAKS} nye spillere er slået op — indsæt resten bagefter.` : '');
        await visKandidater(aktuel, ekstra);
        el.indsaetKnap.disabled = false;
        if (aktuel()) { el.indsaet.value = ''; indsatHtml = ''; }
    }

    /** Henter point for alle på listen, vurderer dem mod holdet og tegner tabellen. */
    async function visKandidater(aktuel, ekstra) {
        const liste = [...kandidatMap.values()];
        const hentet = await hentProfiler(liste.map((s) => s.id), (n, total) => { bar(el.kandidatBar, n, total); if (n < total) kandStatus(`Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`); }, aktuel);
        bar(el.kandidatBar, 1, 1);
        if (!aktuel()) return;

        const ctx = kontekst();
        for (const s of liste) {
            const p = profilCache.get(s.id) || null;
            s.profil = p;
            if (p && p.navn && /^Spiller \d+$/.test(s.navn)) s.navn = p.navn;
            const t = (v) => (typeof v === 'number' ? v : null);
            s.tjek = p ? R.spillerStatus({ navn: s.navn, koen: s.koen, alder: p.alder, bogstav: p.bogstav, niveau: t(p.niveauStart) }, ctx)
                : { status: 'tjek', note: 'point kunne ikke hentes' };
            // Står spilleren i en anden klub, skal holdlederen selv tage stilling
            if (p && p.klubId && String(p.klubId) !== String(klub.id) && s.tjek.status !== 'nej') {
                s.tjek = { status: 'tjek', note: [`står nu i ${p.klub || 'en anden klub'}`, s.tjek.note].filter(Boolean).join('; ') };
            }
        }
        const orden = { ok: 0, tjek: 1 };
        kandidatListe = liste.filter((s) => s.tjek.status !== 'nej')
            .sort((a, b) => orden[a.tjek.status] - orden[b.tjek.status] || ((b.profil && b.profil.niveauStart) || 0) - ((a.profil && a.profil.niveauStart) || 0));
        const afvist = liste.filter((s) => s.tjek.status === 'nej');

        const v = (x) => (typeof x === 'number' ? x : '–');
        const ja = (s, kilde) => (s.kilder.includes(kilde) ? 'ja' : '');
        el.kandidater.innerHTML = `<thead><tr><th>Vælg</th><th>Spiller</th><th>Række</th><th>Køn</th>
            <th class="tal">Niveau 1/7</th><th class="tal">Single</th><th class="tal">Double</th>${blandet() ? '<th class="tal">Mix</th>' : ''}
            <th title="Har spillet holdkamp for klubben i denne sæson">Spillet i år</th>
            <th title="Spillede holdkamp for klubben i sidste sæson">Sidste sæson</th>
            <th title="Stod på den liste, du indsatte">Indsat liste</th>
            <th>Bemærkning</th></tr></thead><tbody>${kandidatListe.map((s) => {
            const p = s.profil || {};
            return `<tr class="${s.tjek.status}">
                <td><input type="checkbox" class="kan" data-id="${esc(s.id)}" aria-label="Vælg ${esc(s.navn)}"></td>
                <td class="navn"><a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a></td>
                <td>${esc(p.raekke || '–')}</td>
                <td>${s.koen === 'K' ? 'Pige' : s.koen === 'M' ? 'Dreng' : '?'}</td>
                <td class="tal">${v(p.niveauStart)}</td><td class="tal">${v(p.single)}</td><td class="tal">${v(p.double)}</td>${blandet() ? `<td class="tal">${v(p.mix)}</td>` : ''}
                <td>${ja(s, 'i år')}</td><td>${ja(s, 'sidste sæson')}</td><td>${ja(s, 'indsat liste')}</td>
                <td class="note">${esc(s.tjek.note)}</td>
            </tr>`;
        }).join('')}</tbody>`;
        el.kandidatAfvist.innerHTML = afvist.length
            ? `<summary>${afvist.length} ${afvist.length === 1 ? 'spiller må' : 'spillere må'} ikke spille på holdet</summary><ul>${afvist.map((s) => `<li>${esc(s.navn)}: ${esc(s.tjek.note)}</li>`).join('')}</ul>` : '';
        vis(el.kandidatAfvist, afvist.length > 0);
        vis(el.kandidatHylster, kandidatListe.length > 0);
        vis(el.kandidatFod, kandidatListe.length > 0 || afvist.length > 0);
        vis(el.kandidatTilfoej, kandidatListe.length > 0);
        kandStatus(hentet.afvist ? `Der er hentet mange spillere fra denne forbindelse — nogle point mangler. Prøv igen om lidt.${ekstra || ''}`
            : `${kandidatListe.length} ${kandidatListe.length === 1 ? 'spiller' : 'spillere'} kan komme på tale. Holdets samlede point tjekkes, når holdet er sat.${ekstra || ''}`, hentet.afvist);
    }

    function tilfoejKandidater() {
        const valgte = [...el.kandidater.querySelectorAll('input.kan:checked')].map((c) => c.dataset.id);
        if (!valgte.length) { el.kandidatNote.textContent = 'Kryds de spillere af, der skal med i truppen.'; return; }
        const iAar = new Map(data.spillere.map((s) => [s.id, s]));
        const snap = foerSkift();
        const nye = [];
        for (const id of valgte) {
            const k = kandidatListe.find((s) => s.id === id);
            if (!k || trup.some((s) => s.id === id) || trup.length >= 30) continue;
            const kendt = iAar.get(id);
            const manuel = {};
            // Køn, der kun kendes fra sidste sæson, skal med i linket
            if (k.koen && !(kendt && kendt.koen)) manuel.koen = k.koen;
            nye.push({ id, navn: k.navn, kampe: 0, sidst: '', koen: kendt ? kendt.koen : null, kan: true, profil: k.profil, manuel, status: k.profil ? 'klar' : 'henter', reserve: '' });
            trup.push(nye[nye.length - 1]);
        }
        kandidatListe = kandidatListe.filter((s) => !valgte.includes(s.id));
        valgte.forEach((id) => kandidatMap.delete(id));
        el.kandidater.querySelectorAll('input.kan:checked').forEach((c) => c.closest('tr').remove());
        if (!kandidatListe.length) { vis(el.kandidatHylster, false); vis(el.kandidatTilfoej, false); }
        el.kandidatNote.textContent = `${valgte.length} ${valgte.length === 1 ? 'spiller' : 'spillere'} er lagt i truppen.`;
        forslag = [];
        tegnAlt();
        trupSkift(snap, nye, []);
        hentPoint();
    }

    // ── Sæsonfordeling ──────────────────────────────────────────────────────
    const kortPlads = (navn) => navn.replace('. single', '.S').replace('. double', '.D').replace('. ', '.');
    const erSingle = (k) => /^\d+\.(S|HS|DS)$/.test(k);
    const erDouble = (k) => /^\d+\.(D|HD|DD)$/.test(k);
    const erMix = (k) => /^\d+\.MD$/.test(k);

    function tegnFordeling() {
        const spillet = hold.kampe.filter((k) => k.spillet);
        const plan = new Map();
        R.pladsListe(format).forEach((p, i) => R.hentPlads(ops, format, i).forEach((id) => {
            if (!id) return;
            if (!plan.has(id)) plan.set(id, []);
            if (!plan.get(id).includes(kortPlads(p.navn))) plan.get(id).push(kortPlads(p.navn));
        }));
        const klubKampe = new Map(data.spillere.map((s) => [s.id, s.kampe]));
        const medMix = spillet.some((k) => Object.values(k.spillere || {}).some((koder) => koder.some(erMix)));
        const modstander = (k) => (k.hjemme === hold.hold ? k.ude : k.hjemme);

        const raekker = trup.map((s) => {
            const pr = spillet.map((k) => (k.spillere && k.spillere[s.id]) || null);
            const alle = pr.flatMap((x) => x || []);
            return {
                s, pr,
                holdkampe: pr.filter(Boolean).length,
                kampe: alle.length,
                single: alle.filter(erSingle).length,
                double: alle.filter(erDouble).length,
                mix: alle.filter(erMix).length,
                andre: Math.max(0, (klubKampe.get(s.id) || 0) - pr.filter(Boolean).length)
            };
        });

        el.fordeling.innerHTML = `<thead><tr>
            <th>Spiller</th>
            <th class="tal" title="Holdkampe på dette hold">Holdkampe</th>
            <th class="tal" title="Enkeltkampe i alt på holdet">Kampe</th>
            <th class="tal">Single</th><th class="tal">Double</th>${medMix ? '<th class="tal">Mix</th>' : ''}
            <th class="tal" title="Holdkampe på klubbens andre hold i sæsonen">Andre hold</th>
            ${spillet.map((k, i) => `<th class="kamp${i ? '' : ' skille'}" title="${esc(k.tid)} — ${esc(k.hjemme)} – ${esc(k.ude)} ${esc(k.resultat)}"><b>${esc(dato(k.iso))}</b>${esc(modstander(k))}</th>`).join('')}
            <th class="kamp plan"><b>Nu</b>opstillingen</th>
        </tr></thead><tbody>${raekker.map((r) => `<tr class="${r.s.kan ? '' : 'fra'}">
            <td class="navn">${esc(r.s.navn)}</td>
            <td class="tal">${r.holdkampe}</td><td class="tal">${r.kampe}</td>
            <td class="tal">${r.single}</td><td class="tal">${r.double}</td>${medMix ? `<td class="tal">${r.mix}</td>` : ''}
            <td class="tal">${r.andre || ''}</td>
            ${r.pr.map((x, i) => `<td class="kamp${x ? '' : ' ikke'}${i ? '' : ' skille'}">${x ? esc(x.join(' ')) : '–'}</td>`).join('')}
            <td class="kamp plan">${plan.has(r.s.id) ? esc(plan.get(r.s.id).join(' ')) : ''}</td>
        </tr>`).join('')}</tbody>`;

        // Hvem bør spille næste gang: dem, der kan, og som har færrest holdkampe / sad over sidst
        const kan = raekker.filter((r) => r.s.kan);
        const noter = [];
        if (spillet.length && kan.length > 1) {
            const min = Math.min(...kan.map((r) => r.holdkampe)), max = Math.max(...kan.map((r) => r.holdkampe));
            if (max > min) noter.push(`Færrest holdkampe (${min}): ${kan.filter((r) => r.holdkampe === min).map((r) => r.s.navn).join(', ')}.`);
            const over = kan.filter((r) => !r.pr[r.pr.length - 1]);
            if (over.length && over.length < kan.length) noter.push(`Sad over i seneste holdkamp: ${over.map((r) => r.s.navn).join(', ')}.`);
            const ude = kan.filter((r) => !plan.has(r.s.id));
            if (plan.size && ude.length) noter.push(`Ikke med i den aktuelle opstilling: ${ude.map((r) => r.s.navn).join(', ')}.`);
        } else if (!spillet.length) noter.push('Holdet har ikke spillet nogen holdkampe endnu i sæsonen.');
        el.fordelingNote.textContent = noter.join(' ');
    }

    // ── Klubbens overblik ───────────────────────────────────────────────────
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const skrivUrlEfter = (f) => { f(); skrivUrl(); };

    /** Henter profiler for en liste spillere (gemt i profilCache). → { afvist, mangler } */
    async function hentProfiler(ids, fremdrift, erAktuel) {
        const opgivet = new Set();
        let afvist = false;
        for (;;) {
            const mangler = ids.filter((id) => !profilCache.has(id) && !opgivet.has(id));
            fremdrift(ids.length - mangler.length, ids.length);
            if (!mangler.length || afvist) break;
            let venter = false;
            for (let i = 0; i < mangler.length; i += 30) {
                const del = mangler.slice(i, i + 30);
                let svar;
                try {
                    svar = await api('/api/opstilling/point', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ season: saeson, ids: del })
                    });
                } catch { svar = null; }
                if (!erAktuel()) return { afvist, mangler: [] };
                if (!svar || svar.status !== 200) { del.forEach((id) => opgivet.add(id)); continue; }
                const j = svar.json;
                for (const [id, p] of Object.entries(j.profiler || {})) profilCache.set(id, p);
                (j.ukendte || []).forEach((id) => opgivet.add(id));
                Object.keys(j.fejl || {}).forEach((id) => opgivet.add(id));
                if ((j.afviste || []).length) { afvist = true; j.afviste.forEach((id) => opgivet.add(id)); }
                if ((j.venter || []).length) venter = true;
            }
            if (venter && !afvist) await pause(1500);
            if (!erAktuel()) return { afvist, mangler: [] };
        }
        return { afvist, mangler: ids.filter((id) => !profilCache.has(id)) };
    }

    const mandag = (isoDato) => {
        const d = new Date(`${isoDato}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
        return d.toISOString().slice(0, 10);
    };
    const plusDage = (isoDato, n) => {
        const d = new Date(`${isoDato}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    };

    /** Kommende kampe for klubbens understøttede ungdomshold i den valgte periode, pr. dato. */
    function kommendeKampe() {
        const idag = new Date().toISOString().slice(0, 10);
        const alle = [];
        for (const h of data.hold) {
            if (!erUngdom(h) || !holdRaekke(h).understoettet) continue;
            for (const k of h.kampe) if (!k.spillet && k.iso && k.iso.slice(0, 10) >= idag) alle.push({ h, k, dag: k.iso.slice(0, 10) });
        }
        alle.sort((a, b) => a.k.iso.localeCompare(b.k.iso) || a.h.noegle.localeCompare(b.h.noegle, 'da', { numeric: true }));
        if (!alle.length) return [];
        const p = el.periode.value;
        const slut = p === 'runde' ? plusDage(mandag(alle[0].dag), 6) : p === 'saeson' ? '9999' : plusDage(idag, Number(p));
        return alle.filter((x) => x.dag <= slut);
    }

    /** Hver spillers sædvanlige hold: det, vedkommende har spillet flest holdkampe for. */
    function saedvanligeHold() {
        const bedst = new Map(), alle = new Map();
        for (const h of data.hold) {
            if (!erUngdom(h) || !holdRaekke(h).understoettet) continue;
            for (const s of h.spillere) {
                if (!alle.has(s.id)) alle.set(s.id, []);
                alle.get(s.id).push({ noegle: h.noegle, kampe: s.kampe, navn: s.navn });
                const nu = bedst.get(s.id);
                if (!nu || s.kampe > nu.kampe || (s.kampe === nu.kampe && s.sidst > nu.sidst)) bedst.set(s.id, { noegle: h.noegle, kampe: s.kampe, sidst: s.sidst });
            }
        }
        return { bedst, alle };
    }

    function kontekstFor(r, fmt, liste, h) {
        const spillere = {};
        for (const s of liste) {
            const p = s.profil || {};
            const t = (v) => (typeof v === 'number' ? v : null);
            spillere[s.id] = {
                id: s.id, navn: s.navn, niveau: t(p.niveauStart), single: t(p.single), double: t(p.double), mix: t(p.mix),
                alder: p.alder || null, bogstav: p.bogstav || null, koen: s.koen || null, kampe: s.kampe || 0,
                over: s.over || 0, overSidst: !!s.overSidst, rate: s.rate || 0,
                reserve: !!s.reserve, reserveFor: s.reserve && s.reserve !== 'ja' ? s.reserve : null
            };
        }
        return {
            format: fmt, alder: r.alder, bogstav: r.bogstav, pigehold: r.pigehold, holdMax: r.holdMax, bedsteMax: r.bedsteMax, drengMax: r.drengMax, pigeMax: r.pigeMax, spillere,
            faellesMax: h && h.faellesskab ? r.faellesMax : null,
            fordeling: liste.some((s) => s.over != null)
        };
    }

    /** Forslag til ét hold på én dag ud fra holdets sædvanlige spillere. */
    function saetHold(h, spillere, prioritet, fmtValg) {
        const r = holdRaekke(h);
        const harModel = r.type === '4spillere' || r.type === '4piger';
        const model = harModel ? gaetModel(h) : 1;
        const fmt = fmtValg || R.formatFor(r.type, model, r.alder);
        const ud = { h, r, fmt, model, ukendtKoen: [], forslag: null, tjek: null, grund: null, over: [], udenPoint: spillere.filter((s) => !s.profil).map((s) => s.navn) };
        if (spillere.length < 2) { ud.grund = spillere.length ? 'Kun én spiller hører til holdet — flyt flere hertil under "Trupper" øverst.' : 'Ingen har spillet på holdet endnu — flyt spillere hertil under "Trupper" øverst.'; ud.over = spillere; return ud; }

        // Hold antallet nede på det, Auto og holdtypen kan rumme
        const efter = (a, b) => (prioritet === 'ligelig' ? a.kampe - b.kampe : 0) || ((b.profil && b.profil.niveauStart) || 0) - ((a.profil && a.profil.niveauStart) || 0);
        let med = spillere.slice().sort(efter);
        if (R.erBlandet(fmt)) {
            // Uden kendt køn kan en spiller ikke sættes på en drenge- eller pigeplads
            ud.ukendtKoen = med.filter((s) => s.koen !== 'M' && s.koen !== 'K').map((s) => s.navn);
            med = med.filter((s) => s.koen === 'M' || s.koen === 'K');
            if (med.length < 2) { ud.grund = 'Køn er ukendt for holdets spillere — sæt holdet i opstillingsbyggeren.'; ud.over = spillere; return ud; }
            const maks = R.BLANDET[fmt].maks;
            const taget = { M: 0, K: 0 };
            med = med.filter((s) => !(s.koen === 'M' || s.koen === 'K') || ++taget[s.koen] <= maks[s.koen]);
        } else med = med.slice(0, 12);

        const ctx = kontekstFor(r, fmt, med, h);
        const res = R.auto(ctx, { tilraadighed: med.map((s) => s.id), antal: R.GRUNDTAL[fmt] });
        if (!res.forslag.length) { ud.grund = res.grund || 'Der kunne ikke findes en lovlig opstilling.'; ud.over = spillere; return ud; }
        ud.forslag = res.forslag.find((f) => f.typer.includes(prioritet)) || (prioritet === 'fordeling' && res.forslag.find((f) => f.typer.includes('ligelig'))) || res.forslag[0];
        ud.tjek = R.tjek(ud.forslag.ops, ctx);
        const brugt = new Set(ud.forslag.spillere);
        ud.over = spillere.filter((s) => !brugt.has(s.id));
        return ud;
    }

    function linjerFor(fmt, o, navne) {
        const n = (id) => navne.get(id) || 'Ikke sat';
        return R.pladsListe(fmt).map((p, i) => {
            const ids = R.hentPlads(o, fmt, i);
            return { plads: p.navn, navne: ids.some(Boolean) ? ids.map((id) => (id ? n(id) : 'Ikke sat')).join(' / ') : 'Ikke sat' };
        });
    }

    function byggerLink(x) {
        const q = new URLSearchParams();
        q.set('klub', klub.id); q.set('navn', klub.navn); q.set('hold', x.h.noegle);
        if (x.fmt === '4spillere' || x.fmt === '4spillere8') q.set('m', x.fmt === '4spillere' ? '2' : '4');
        q.set('kamp', x.kampe[0].nr);
        // En gemt opstilling ligger på enheden: byggeren finder den selv frem
        if (x.gemt) return `?${q.toString()}`;
        const har = new Set(x.h.spillere.map((s) => s.id));
        const ekstra = (x.fastIds || []).filter((id) => !har.has(id));
        if (ekstra.length) q.set('t', ekstra.join('.'));
        const fra = x.h.spillere.filter((s) => !(x.fastIds || []).includes(s.id)).map((s) => s.id);
        if (fra.length) q.set('fra', fra.join('.'));
        if (x.forslag) opsTilQuery(q, x.forslag.ops);
        return `?${q.toString()}`;
    }

    const gemTildelt = () => lager.skriv((d) => { d.tildelt = d.tildelt || {}; d.tildelt[klubNoegle()] = Object.fromEntries(tildelt); });

    /** Et gemt hold til en kamp → samme form som et Auto-forslag, tjekket mod reglerne. */
    function fraGemt(h, g, fastListe, info, taeller) {
        const r = holdRaekke(h);
        const ids = R.brugte(g.ops);
        const kendt = new Map(fastListe.map((s) => [s.id, s]));
        const liste = ids.map((id) => {
            const k = kendt.get(id) || info.get(id) || {};
            return {
                id, navn: (g.navne || {})[id] || k.navn || `Spiller ${id}`, koen: (g.koen || {})[id] || k.koen || null,
                kampe: taeller.get(id) || 0, profil: profilCache.get(id) || null, reserve: (g.reserver || {})[id] || ''
            };
        });
        return {
            h, r, fmt: g.fmt, gemt: g, ukendtKoen: [], grund: null,
            forslag: { ops: g.ops, spillere: ids },
            tjek: R.tjek(g.ops, kontekstFor(r, g.fmt, liste, h)),
            over: fastListe.filter((s) => !ids.includes(s.id)),
            udenPoint: liste.filter((s) => !s.profil).map((s) => s.navn),
            navne: new Map(liste.map((s) => [s.id, s.navn]))
        };
    }

    /** Samme spiller på to hold i samme runde: kun lovligt som reserve (§ 17). */
    function tjekPaaTvaers(resultat) {
        const brug = new Map();
        for (const d of resultat) for (const x of d.hold) {
            x.tvaers = [];
            if (!x.forslag) continue;
            for (const id of x.forslag.spillere) {
                const n = `${mandag(d.dag)}|${id}`;
                if (!brug.has(n)) brug.set(n, []);
                brug.get(n).push({ x, d, id });
            }
        }
        const kl = (x) => x.kampe.map((k) => (/\d{1,2}:\d{2}$/.exec(k.tid) || [''])[0]).join(' og ');
        for (const liste of brug.values()) {
            if (new Set(liste.map((e) => e.x.h.noegle)).size < 2) continue;
            for (const e of liste) {
                const andre = liste.filter((o) => o.x.h.noegle !== e.x.h.noegle);
                const sammeDag = andre.filter((o) => o.d.dag === e.d.dag);
                const erReserve = !!(e.x.gemt && (e.x.gemt.reserver || {})[e.id]);
                const hvor = [...new Set(andre.map((o) => holdFuldt(o.x.h)))].join(' og ');
                e.x.tvaers.push({
                    niveau: erReserve && !sammeDag.length ? 'info' : 'advarsel',
                    tekst: `${e.x.navne.get(e.id) || e.id} er også sat på ${hvor} i samme runde`
                        + (sammeDag.length ? ` — samme dag: kl. ${kl(e.x)} her og kl. ${sammeDag.map((o) => kl(o.x)).join(', ')} dér. Tjek, at tiderne kan nås` : '')
                        + (erReserve ? ' og står som reserve her.' : '. Det er kun lovligt, hvis spilleren står som reserve på det ene hold (§ 17).')
                });
            }
        }
    }

    function tegnTrupper(holdMed, fast, holdFor) {
        const unge = data.spillere.filter((sp) => sp.aargange.some((a) => /^U\d/.test(a)));
        el.trupper.hidden = false;
        el.trupper.innerHTML = `<summary>Trupper — hvem hører til hvilket hold${tildelt.size ? ` · ${tildelt.size} flyttet` : ''}</summary>
            <p class="panel-sub">Hver spiller regnes med på ét hold: det, vedkommende har spillet flest holdkampe for. Flyt en spiller, hvis det ikke passer — fx til et hold, hvor ingen har spillet endnu. Det, du flytter, huskes i linket og på denne enhed. Spillere, der aldrig har spillet holdkamp for klubben, tilføjes under "Åbn og ret".</p>
            ${holdMed.map((h) => `<div class="trup-raekke">
                <h4>${esc(holdFuldt(h))}</h4>
                <div class="chips">${fast(h).map((x) => `<span class="chip${tildelt.has(x.id) ? ' chip--flyttet' : ''}">${esc(x.navn)}<button type="button" data-ud="${esc(x.id)}" aria-label="Tag ${esc(x.navn)} af ${esc(h.hold)}">✕</button></span>`).join('') || '<span class="ingen">Ingen spillere</span>'}</div>
                <select data-til="${esc(h.noegle)}" aria-label="Flyt en spiller til ${esc(h.hold)}">
                    <option value="">Flyt spiller hertil …</option>
                    ${unge.filter((x) => holdFor(x.id) !== h.noegle).map((x) => `<option value="${esc(x.id)}">${esc(x.navn)} (${esc(holdFor(x.id) ? holdFuldtNoegle(holdFor(x.id)) : 'intet hold')})</option>`).join('')}
                </select></div>`).join('')}
            ${tildelt.size ? '<button type="button" class="knap knap--sekundaer" id="trupNulstil">Nulstil det, jeg har flyttet</button>' : ''}`;
    }

    function visOverblik(f) {
        tildelt.clear();
        if (f && (f.tildelt || (f.uden && f.uden.length))) {
            for (const del of String(f.tildelt || '').split('~').filter(Boolean)) {
                const i = del.lastIndexOf(':');
                if (i < 1) continue;
                for (const id of del.slice(i + 1).split('.')) if (/^\d{1,9}$/.test(id)) tildelt.set(id, del.slice(0, i));
            }
            for (const id of f.uden || []) if (/^\d{1,9}$/.test(id)) tildelt.set(id, '');
        } else {
            for (const [id, n] of Object.entries((lager.laes().tildelt || {})[klubNoegle()] || {})) tildelt.set(id, n);
        }
        overblikAktiv = true; kalenderAktiv = false;
        lukDannelse();
        hold = null; ops = null; trup = []; clearTimeout(pointTimer);
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.kalender, false); vis(el.overblik, true);
        el.overblikNavn.textContent = `${data.klub} — overblik`;
        beregnOverblik();
    }

    async function beregnOverblik() {
        const gen = ++overblikGen;
        const aktuel = () => gen === overblikGen && overblikAktiv;
        const status = (t, fejl) => { el.overblikStatus.textContent = t || ''; el.overblikStatus.classList.toggle('fejl', !!fejl); };
        skrivUrl();
        el.overblikCsv.disabled = true;
        el.overblikKalender.disabled = true;
        bar(el.overblikBar, 1, 1);
        overblikData = [];
        el.overblikIndhold.innerHTML = '';

        const kampe = kommendeKampe();
        if (!kampe.length) {
            el.trupper.hidden = true;
            el.overblikMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1}`;
            return status('Klubbens ungdomshold har ingen kommende holdkampe på badmintonplayer.dk i perioden.'
                + (opdateres ? ' Bemærk: ' + OPDATERES + '.' : ''));
        }
        const dage = [...new Set(kampe.map((x) => x.dag))];
        const holdMed = [...new Map(kampe.map((x) => [x.h.noegle, x.h])).values()];
        el.overblikMeta.textContent = `${kampe.length} ${kampe.length === 1 ? 'holdkamp' : 'holdkampe'} · ${holdMed.length} hold · ${dage.length} ${dage.length === 1 ? 'spilledag' : 'spilledage'}`;

        const { bedst, alle } = saedvanligeHold();
        const info = new Map(data.spillere.map((sp) => [sp.id, sp]));
        const kendteHold = new Set(data.hold.map((h) => h.noegle));
        for (const [id, n] of [...tildelt]) if (n && !kendteHold.has(n)) tildelt.delete(id);
        const holdFor = (id) => (tildelt.has(id) ? tildelt.get(id) : ((bedst.get(id) || {}).noegle || ''));
        // Holdets spillere: dem, der hører til her — plus dem, klublederen har flyttet hertil
        const opsaetning = new Map(holdMed.map((h) => {
            const g = laesQuery((gemtHold(h.noegle) || {}).q || '');
            return [h.noegle, { ekstra: g.ekstra, man: new Map(g.manuel.map(([id, ...v]) => [id, v])), kn: new Map(g.koen) }];
        }));
        const fast = (h) => {
            const har = new Set(h.spillere.map((x) => x.id));
            const navne = (gemtHold(h.noegle) || { kampe: {} }).kampe;
            const lagt = opsaetning.get(h.noegle).ekstra.filter((id) => !har.has(id) && !tildelt.has(id) && !(bedst.get(id) || {}).noegle);
            return h.spillere.filter((x) => holdFor(x.id) === h.noegle).concat(
                [...tildelt].filter(([id, n]) => n === h.noegle && !har.has(id)).map(([id]) => {
                    const k = info.get(id);
                    return { id, navn: k ? k.navn : `Spiller ${id}`, koen: k ? k.koen : null, kampe: 0, sidst: '' };
                })).concat(lagt.map((id) => ({ id, navn: Object.values(navne).map((x) => (x.navne || {})[id]).find(Boolean) || (profilCache.get(id) || {}).navn || `Spiller ${id}`, koen: null, kampe: 0, sidst: '' })));
        };
        /** Spillerens point og køn, som holdlederen har rettet dem på holdet */
        const rettet = (h, s) => {
            const o = opsaetning.get(h.noegle), m = manuelle(o.man.get(s.id), o.kn.get(s.id)), p = { ...(profilCache.get(s.id) || {}) };
            let har = profilCache.has(s.id);
            for (const f of Object.keys(KILDE)) if (typeof m[f] === 'number') { p[KILDE[f]] = m[f]; har = true; }
            return { koen: m.koen || s.koen, profil: har ? p : null };
        };
        tegnTrupper(holdMed, fast, holdFor);
        // Opstillinger, holdlederne har gemt i byggeren, går forud for Auto
        const gemtKampe = new Map(holdMed.map((h) => [h.noegle, (gemtHold(h.noegle) || {}).kampe || {}]));
        const gemtFor = (h, liste) => liste.map((k) => (gemtKampe.get(h.noegle) || {})[k.nr]).find(Boolean) || null;
        const ids = [...new Set(holdMed.flatMap((h) => fast(h).map((x) => x.id))
            .concat(kampe.flatMap((x) => { const g = gemtFor(x.h, [x.k]); return g ? R.brugte(g.ops) : []; })))];

        const hentet = await hentProfiler(ids, (n, total) => { if (aktuel()) bar(el.overblikBar, n, total); if (n < total) status(`Henter point fra badmintonplayer.dk — ${n} af ${total} spillere …`); }, aktuel);
        if (!aktuel()) return;
        bar(el.overblikBar, 1, 1);

        // Regn dag for dag. De, der sættes på, tæller en holdkamp mere til næste dag, så der skiftes.
        const taeller = new Map();
        for (const h of holdMed) for (const s of fast(h)) taeller.set(s.id, s.kampe);
        const prioritet = el.prioritet.value;
        const resultat = [];
        let lavet = 0;
        const iAlt = dage.reduce((n, dag) => n + new Set(kampe.filter((x) => x.dag === dag).map((x) => x.h.noegle)).size, 0);
        for (const dag of dage) {
            const idag = kampe.filter((x) => x.dag === dag);
            const holdIdag = [...new Map(idag.map((x) => [x.h.noegle, x.h])).values()];
            const dagRes = { dag, tid: idag[0].k.tid.replace(/\s+\d{1,2}:\d{2}$/, ''), hold: [] };
            // De, der står på en gemt opstilling denne dag, er optaget og sættes ikke også på deres eget hold
            const kampeFor = (h) => idag.filter((y) => y.h.noegle === h.noegle).map((y) => y.k);
            const optaget = new Map();
            for (const h of holdIdag) { const g = gemtFor(h, kampeFor(h)); if (g) for (const id of R.brugte(g.ops)) optaget.set(id, h.noegle); }
            for (const h of holdIdag) {
                status(`Sætter hold ${++lavet} af ${iAlt} …`);
                await pause(0);
                if (!aktuel()) return;
                const alleFast = fast(h);
                const spillere = alleFast.filter((s) => (!optaget.has(s.id) || optaget.get(s.id) === h.noegle) && !afbudDag(s.id, dag).length)
                    .map((s) => ({ id: s.id, navn: s.navn, kampe: taeller.get(s.id) || 0, ...rettet(h, s) }));
                const g = gemtFor(h, kampeFor(h));
                const x = g ? fraGemt(h, g, spillere, info, taeller) : saetHold(h, spillere, prioritet);
                x.kampe = kampeFor(h);
                x.fastIds = alleFast.map((s) => s.id);
                x.optaget = alleFast.filter((s) => optaget.has(s.id) && optaget.get(s.id) !== h.noegle).map((s) => `${s.navn} (${optaget.get(s.id)})`);
                x.afbud = alleFast.filter((s) => afbudDag(s.id, dag).length).map((s) => s.navn);
                if (!x.navne) x.navne = new Map(spillere.map((s) => [s.id, s.navn]));
                if (x.forslag) for (const id of x.forslag.spillere) taeller.set(id, (taeller.get(id) || 0) + x.kampe.length);
                dagRes.hold.push(x);
            }
            resultat.push(dagRes);
        }
        if (!aktuel()) return;
        tjekPaaTvaers(resultat);
        overblikData = resultat;
        el.overblikKalender.disabled = false;

        const flere = [...alle.entries()].filter(([, l]) => l.length > 1)
            .map(([id, l]) => `${esc(l[0].navn)}: ${l.sort((a, b) => b.kampe - a.kampe).map((x) => `${esc(holdFuldtNoegle(x.noegle))} (${x.kampe})`).join(', ')} — regnes med på ${esc(holdFuldtNoegle(bedst.get(id).noegle))}`);

        const uge = (dag) => mandag(dag);
        let sidsteUge = null;
        el.overblikIndhold.innerHTML = (flere.length ? `<details class="ob-flere"><summary>${flere.length} ${flere.length === 1 ? 'spiller har' : 'spillere har'} spillet på flere hold i sæsonen</summary><ul>${flere.map((t) => `<li>${t}</li>`).join('')}</ul></details>` : '')
            + resultat.map((d) => {
                const over = d.hold.flatMap((x) => x.over.map((s) => s.navn));
                const nyUge = uge(d.dag) !== sidsteUge; sidsteUge = uge(d.dag);
                return `<section class="ob-dag${nyUge ? ' ob-dag--ny' : ''}">
                <h3 class="aargang">${esc(d.tid)}</h3>
                <p class="ob-dag-note">${d.hold.length} hold spiller${over.length ? ` · ${over.length} ${over.length === 1 ? 'spiller' : 'spillere'} er ikke sat på et hold denne dag` : ''}</p>
                <div class="ob-gitter">${d.hold.map((x) => {
                    const fejl = x.tjek ? x.tjek.fund.filter((f) => f.niveau === 'fejl') : [];
                    const adv = x.tjek ? x.tjek.fund.filter((f) => f.niveau === 'advarsel') : [];
                    const statusLinje = x.grund ? `<p class="ob-linje ob-linje--fejl">${esc(x.grund)}</p>`
                        : fejl.length ? `<p class="ob-linje ob-linje--fejl">${esc(fejl[0].tekst)}</p>`
                        : adv.length ? `<p class="ob-linje ob-linje--advarsel">Lovlig med ${adv.length} forbehold: ${esc(adv[0].tekst)}</p>`
                        : `<p class="ob-linje ob-linje--ok">Lovlig opstilling${x.tjek && x.tjek.tomme ? ` — ${x.tjek.tomme} ${x.tjek.tomme === 1 ? 'kamp' : 'kampe'} uden spillere` : ''}</p>`;
                    return `<div class="forslagskort ob-kort">
                        <h3>${esc(holdFuldt(x.h))} <small>${esc(x.r.typeNavn || '')}</small></h3>
                        <ul class="ob-kampe">${x.kampe.map((k) => `<li><span>${esc((/\d{1,2}:\d{2}$/.exec(k.tid) || [''])[0])}</span> ${esc(k.hjemme)} – ${esc(k.ude)} <span>· ${k.hjemme === x.h.hold ? 'hjemme' : 'ude'}${k.sted ? ' · ' + esc(k.sted) : ''}</span></li>`).join('')}</ul>
                        ${x.forslag ? `<ol class="forslag-liste">${linjerFor(x.fmt, x.forslag.ops, x.navne).map((l) => `<li><span>${esc(l.plads)}</span>${esc(l.navne)}</li>`).join('')}</ol>` : ''}
                        ${x.gemt ? (egen()
                            ? `<p class="ob-linje ob-linje--gemt">Holdlederens opstilling${x.gemt.af ? ` — sidst ændret af ${esc(x.gemt.af)}` : ''}</p>`
                            : `<p class="ob-linje ob-linje--gemt">Din gemte opstilling fra denne enhed · <button type="button" class="tekstknap" data-glem="${esc(x.h.noegle)}" data-kampe="${esc(x.kampe.map((k) => k.nr).join(','))}">Brug Auto i stedet</button></p>`) : ''}
                        ${statusLinje}
                        ${(x.tvaers || []).map((t) => `<p class="ob-linje ob-linje--${t.niveau === 'info' ? 'ok' : 'advarsel'}">${esc(t.tekst)}</p>`).join('')}
                        ${x.optaget && x.optaget.length ? `<p class="ob-linje">Spiller på et andet hold denne dag: ${esc(x.optaget.join(', '))}</p>` : ''}
                        ${x.afbud && x.afbud.length ? `<p class="ob-linje">Afbud: ${esc(x.afbud.join(', '))}</p>` : ''}
                        ${x.forslag && x.over.length ? `<p class="ob-linje">Sidder over: ${esc(x.over.map((s) => s.navn).join(', '))}</p>` : ''}
                        ${x.ukendtKoen.length ? `<p class="ob-linje ob-linje--advarsel">Køn er ukendt for ${esc(x.ukendtKoen.join(', '))} — ikke sat på. Vælg Pige eller Dreng under "Åbn og ret".</p>` : ''}
                        ${x.udenPoint.length ? `<p class="ob-linje ob-linje--advarsel">Point mangler for ${esc(x.udenPoint.join(', '))} — regnet som 0.</p>` : ''}
                        <a class="knap knap--sekundaer" href="${esc(byggerLink(x))}">Åbn og ret</a>
                    </div>`;
                }).join('')}</div></section>`;
            }).join('');

        el.overblikCsv.disabled = false;
        const kanIkke = resultat.reduce((n, d) => n + d.hold.filter((x) => !x.forslag).length, 0);
        status(hentet.afvist ? 'Der er hentet mange spillere fra denne forbindelse — nogle point mangler. Prøv igen om lidt.'
            : kanIkke ? `${kanIkke} hold kunne ikke sættes automatisk — se årsagen på kortet.` : '', hentet.afvist);
    }

    function hentCsv() {
        const felt = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const linjer = [['Dato', 'Tid', 'Årgang', 'Hold', 'Hjemme', 'Ude', 'Række', 'Plads', 'Spillere'].map(felt).join(';')];
        for (const d of overblikData) for (const x of d.hold) for (const k of x.kampe) {
            const fast = [d.tid, (/\d{1,2}:\d{2}$/.exec(k.tid) || [''])[0], x.h.aargang, x.h.hold, k.hjemme, k.ude, k.raekke];
            const pladser = x.forslag ? linjerFor(x.fmt, x.forslag.ops, x.navne) : [{ plads: '', navne: x.grund || '' }];
            for (const l of pladser) linjer.push(fast.concat([l.plads, l.navne]).map(felt).join(';'));
            if (x.forslag && x.over.length) linjer.push(fast.concat(['Sidder over', x.over.map((s) => s.navn).join(', ')]).map(felt).join(';'));
        }
        const blob = new Blob(['﻿' + linjer.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `opstillinger-${(klub.navn || 'klub').toLowerCase().replace(/[^a-z0-9æøå]+/g, '-')}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    // ── Kalenderfil ─────────────────────────────────────────────────────────
    const kalenderPost = (h, k) => ({
        id: `${saeson}-${k.nr}`,
        iso: k.iso,
        titel: `${h.aargang} ${h.hold}: ${k.hjemme} – ${k.ude}`,
        sted: k.sted || '',
        beskrivelse: `${k.raekke || h.raekker[h.raekker.length - 1] || ''}\nHoldkamp ${k.nr} på badmintonplayer.dk. Tid og sted kan blive ændret — tjek dér.`
    });
    const idagIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const kommendeFor = (h) => h.kampe.filter((k) => !k.spillet && k.iso && k.iso.slice(0, 10) >= idagIso());

    function holdKalender() {
        const kampe = kommendeFor(hold);
        if (!kampe.length) { el.planNote.textContent = 'Holdet har ingen kommende holdkampe på badmintonplayer.dk, så der er ikke noget at lægge i kalenderen.'; return; }
        hentFil(`holdkampe-${filNavn(`${hold.aargang} ${hold.hold}`)}.ics`, R.kalender(kampe.map((k) => kalenderPost(hold, k)), `${hold.aargang} ${hold.hold}`), 'text/calendar;charset=utf-8');
    }

    function overblikKalender() {
        const poster = overblikData.flatMap((d) => d.hold.flatMap((x) => x.kampe.map((k) => kalenderPost(x.h, k))));
        if (poster.length) hentFil(`holdkampe-${filNavn(klub.navn)}.ics`, R.kalender(poster, `${klub.navn} — holdkampe`), 'text/calendar;charset=utf-8');
    }

    // ── Kalender: alle klubbens holdkampe — hvem spiller hvornår ────────────
    const BP_HOLD = 'https://www.badmintonplayer.dk/DBF/HoldTurnering/Stilling/';
    // Adressen følger sidens egne parametre: side, sæson, pulje, årgang, region, hold, kamp, klub, spiller
    const kampUrl = (nr) => `${BP_HOLD}#5,${encodeURIComponent(saeson)},,,,,${encodeURIComponent(nr)},,`;
    const stillingUrl = (h, k) => {
        const p = (h.puljer || []).find((x) => x.raekke === k.raekke) || (h.puljer || [])[0];
        return p ? `${BP_HOLD}#2,${encodeURIComponent(saeson)},${p.gruppe},${p.aargang},${p.region},,,,` : '';
    };
    const DAGNAVN = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
    const MAANED = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
    const langDag = (iso) => { const d = new Date(`${iso}T12:00:00Z`); return `${DAGNAVN[d.getUTCDay()]} ${d.getUTCDate()}. ${MAANED[d.getUTCMonth()]}`; };
    const ugeNr = (iso) => {
        const d = new Date(`${iso}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));           // torsdag i ugen
        const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 4, 12));
        return 1 + Math.round(((d - start) / 86400000 - 3 + ((start.getUTCDay() + 6) % 7)) / 7);
    };
    const klokken = (k) => (/T(?!00:00)\d{2}:\d{2}/.test(k.iso) ? k.iso.slice(11, 16) : '');
    /** "U13 A · 4 spillere" — så man kan se forskel på klubbens hold i samme årgang */
    const holdType = (h) => { const r = holdRaekke(h); return [[r.alder, r.bogstav].filter(Boolean).join(' ') || h.aargang, r.typeNavn].filter(Boolean).join(' · '); };

    /** Hvem spiller kampen: holdsedlen for en spillet kamp, ellers den opstilling, en holdleder har gemt. */
    function kalSpillere(h, k) {
        if (k.spillet) {
            const navn = new Map(h.spillere.map((s) => [String(s.id), s.navn]));
            const ids = Object.keys(k.spillere || {}).filter((id) => navn.has(id))
                .sort((a, b) => navn.get(a).localeCompare(navn.get(b), 'da'));
            return { ids, navne: ids.map((id) => navn.get(id)), reserver: {}, kilde: ids.length ? 'holdseddel' : '' };
        }
        const g = (gemtHold(h.noegle) || { kampe: {} }).kampe[k.nr];
        if (!g) return { ids: [], navne: [], reserver: {}, kilde: '' };
        const ids = R.brugte(g.ops);
        const kendt = (id) => (g.navne || {})[id] || (data.spillere.find((s) => String(s.id) === id) || {}).navn || `Spiller ${id}`;
        return { ids, navne: ids.map(kendt), reserver: g.reserver || {}, kilde: 'gemt', af: g.af || '' };
    }

    function kalPoster() {
        const ud = [];
        for (const h of data.hold) {
            if (!erUngdom(h)) continue;
            for (const k of h.kampe) if (k.iso) ud.push({ h, k, dag: k.iso.slice(0, 10), uge: mandag(k.iso.slice(0, 10)), ...kalSpillere(h, k) });
        }
        return ud.sort((a, b) => a.k.iso.localeCompare(b.k.iso) || a.h.noegle.localeCompare(b.h.noegle, 'da', { numeric: true }));
    }

    /** En spiller må kun spille på ét hold pr. spillerunde (weekend): find dem, der står på flere. */
    function kalDobbelt(poster) {
        const pr = new Map();
        for (const p of poster) for (const id of p.ids) {
            const n = `${p.uge}|${id}`;
            if (!pr.has(n)) pr.set(n, []);
            pr.get(n).push(p);
        }
        const ud = new Map();   // uge → [{ navn, tekst, reserve }]
        for (const [n, liste] of pr) {
            // Kun runder, der ikke er spillet færdig — det spillede kan ikke laves om
            if (new Set(liste.map((p) => p.h.noegle)).size < 2 || liste.every((p) => p.k.spillet)) continue;
            const [uge, id] = n.split('|');
            const navn = liste[0].navne[liste[0].ids.indexOf(id)];
            const hvor = [...new Map(liste.map((p) => [p.h.noegle, `${p.h.aargang} ${p.h.hold} (${dato(p.dag)}${klokken(p.k) ? ` kl. ${klokken(p.k)}` : ''})`])).values()];
            const reserve = liste.some((p) => (p.reserver || {})[id]);
            if (!ud.has(uge)) ud.set(uge, []);
            ud.get(uge).push({ navn, reserve, tekst: `${navn} står på ${hvor.join(' og ')}` });
        }
        return ud;
    }

    function visKalender(f) {
        lukDannelse();
        kalenderAktiv = true; overblikAktiv = false; overblikGen++;
        hold = null; ops = null; trup = []; clearTimeout(pointTimer);
        vis(el.holdValg, false); vis(el.holdVisning, false); vis(el.overblik, false); vis(el.kalender, true);
        el.kalNavn.textContent = `${data.klub} — kalender`;
        const ungdom = data.hold.filter(erUngdom).sort((a, b) => a.noegle.localeCompare(b.noegle, 'da', { numeric: true }));
        el.kalHold.innerHTML = '<option value="">Alle hold</option>' + ungdom.map((h) => `<option value="${esc(h.noegle)}">${esc(h.aargang)} ${esc(h.hold)} — ${esc(holdType(h))}</option>`).join('');
        el.kalVis.value = f && ['kommende', 'alle', 'spillede'].includes(f.kalVis) ? f.kalVis : 'kommende';
        el.kalHold.value = f && f.kalHold && ungdom.some((h) => h.noegle === f.kalHold) ? f.kalHold : '';
        el.kalSpiller.value = (f && f.kalSpiller) || '';
        tegnKalender();
    }

    let kalViste = [];
    function tegnKalender() {
        skrivUrl();
        const alle = kalPoster();
        const dobbelt = kalDobbelt(alle);
        const idag = idagIso();
        const visning = el.kalVis.value, holdValg = el.kalHold.value, soeg = el.kalSpiller.value.trim().toLocaleLowerCase('da');
        const kommer = (p) => !p.k.spillet && p.dag >= idag;
        kalViste = alle.filter((p) => (visning === 'alle' || (visning === 'spillede' ? p.k.spillet : kommer(p)))
            && (!holdValg || p.h.noegle === holdValg)
            && (!soeg || p.navne.some((n) => n.toLocaleLowerCase('da').includes(soeg))));
        el.kalMeta.textContent = `Sæson ${saeson}/${Number(saeson) + 1} · ${alle.filter(kommer).length} kommende holdkampe, heraf ${alle.filter((p) => kommer(p) && p.ids.length).length} med en opstilling gemt her`;
        el.kalFil.disabled = !kalViste.some(kommer);
        if (!kalViste.length) {
            el.kalIndhold.innerHTML = `<p class="ingen">${soeg
                ? `Ingen kampe med "${esc(el.kalSpiller.value.trim())}" i det valgte udsnit. En spiller kan kun findes i spillede kampe og i kampe, hvor opstillingen er gemt her.`
                : 'Ingen holdkampe i det valgte udsnit.'}</p>`;
            return;
        }
        const ledere = (h) => (egen() && server.hold[h.noegle] ? server.hold[h.noegle].ledere : []);
        const uger = new Map();
        for (const p of kalViste) {
            if (!uger.has(p.uge)) uger.set(p.uge, new Map());
            const u = uger.get(p.uge);
            if (!u.has(p.dag)) u.set(p.dag, []);
            u.get(p.dag).push(p);
        }
        const raekkefoelge = [...uger.keys()].sort();
        if (visning === 'spillede') raekkefoelge.reverse();
        el.kalIndhold.innerHTML = raekkefoelge.map((uge) => {
            const dage = uger.get(uge);
            const d = (dobbelt.get(uge) || []).filter((x) => !soeg || x.navn.toLocaleLowerCase('da').includes(soeg));
            // Spillere med afbud, der alligevel står på et hold
            const ab = [];
            for (const p of kalViste) {
                if (p.uge !== uge || p.k.spillet) continue;
                p.ids.forEach((id, i) => afbudDag(id, p.dag).forEach((a) => ab.push(`${p.navne[i]} har afbud ${afbudTekst(a)}, men står på ${p.h.aargang} ${p.h.hold} (${dato(p.dag)})`)));
            }
            const abDag = (dag) => alleAfbud().filter((a) => a.fra <= dag && dag <= a.til).map((a) => `${a.navn}${a.note ? ` (${a.note})` : ''}`);
            return `<section class="kal-uge">
                <h3 class="kal-ugehoved">Uge ${ugeNr(uge)} <small>${dato(uge)} – ${dato(plusDage(uge, 6))}</small></h3>
                ${d.length ? `<div class="kal-advarsel" role="note"><strong>Samme spiller på flere hold i runden</strong>
                    <ul>${d.map((x) => `<li>${esc(x.tekst)}${x.reserve ? ' — står som reserve.' : '.'}</li>`).join('')}</ul>
                    <p>En spiller må kun spille på ét hold pr. spillerunde, medmindre vedkommende er reserve (§ 17).</p></div>` : ''}
                ${ab.length ? `<div class="kal-advarsel" role="note"><strong>Afbud, men sat på holdet</strong>
                    <ul>${[...new Set(ab)].map((t) => `<li>${esc(t)}.</li>`).join('')}</ul></div>` : ''}
                ${[...dage.keys()].sort().map((dag) => `<h4 class="kal-dag">${esc(langDag(dag))}</h4>
                    ${dag >= idag && abDag(dag).length ? `<p class="kal-afbud">Afbud: ${esc([...new Set(abDag(dag))].join(', '))}</p>` : ''}
                    <ul class="kal-liste">${dage.get(dag).map((p) => {
                        const { h, k } = p;
                        const l = ledere(h);
                        const st = stillingUrl(h, k);
                        const egetHjemme = k.hjemme === h.hold;
                        const ks = kampSted(k, h);
                        const fed = (navn, eget) => (eget ? `<strong>${esc(navn)}</strong>` : esc(navn));
                        const navne = p.navne.map((n, i) => `${esc(n)}${(p.reserver || {})[p.ids[i]] ? ' (reserve)' : ''}`).join(', ');
                        const q = new URLSearchParams({ klub: klub.id, navn: klub.navn, hold: h.noegle, kamp: k.nr });
                        return `<li class="kal-kamp${k.spillet ? ' kal-kamp--spillet' : ''}">
                            <span class="kal-tid">${esc(klokken(k) || '–')}</span>
                            <div class="kal-krop">
                                <p class="kal-titel">${fed(k.hjemme, egetHjemme)} – ${fed(k.ude, !egetHjemme)} <span class="maerke">${ks.maerke}</span>${k.spillet && k.resultat ? ` <span class="kal-res">${esc(k.resultat)}</span>` : ''}</p>
                                <p class="kal-hold">${esc(holdType(h))}</p>
                                <p class="kal-sted">${esc([k.sted, l.length ? `Holdleder: ${l.map(lederTekst).join(', ')}` : ''].filter(Boolean).join(' · ') || 'Sted ikke oplyst')}</p>
                                <p class="kal-navne">${p.ids.length ? navne : (k.spillet ? 'Ingen holdseddel (fx walkover)' : '<span class="kal-tom">Ingen opstilling gemt her</span>')}</p>
                                <p class="kal-links"><a href="${esc(kampUrl(k.nr))}" target="_blank" rel="noopener noreferrer">${k.spillet ? 'Resultat' : 'Kampen'} på badmintonplayer.dk ↗</a>${st
                                    ? ` · <a href="${esc(st)}" target="_blank" rel="noopener noreferrer">Stilling ↗</a>` : ''}${holdRaekke(h).understoettet && !k.spillet
                                    ? ` · <a href="?${esc(q.toString())}">${p.ids.length ? 'Ret opstillingen' : 'Sæt holdet'}</a>` : ''}</p>
                            </div>
                        </li>`;
                    }).join('')}</ul>`).join('')}
            </section>`;
        }).join('');
    }

    function kalenderFil() {
        const idag = idagIso();
        const poster = kalViste.filter((p) => !p.k.spillet && p.dag >= idag).map((p) => kalenderPost(p.h, p.k));
        if (poster.length) hentFil(`holdkampe-${filNavn(klub.navn)}.ics`, R.kalender(poster, `${klub.navn} — holdkampe`), 'text/calendar;charset=utf-8');
    }

    // ── Holdets kalender til forældre: ét link pr. hold ─────────────────────
    const kalUrl = (kode) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}kalender.html?k=${encodeURIComponent(kode)}`;

    function tegnKalLink(note) {
        const med = !!hold && egen();
        vis(el.kalPanel, med);
        if (!med) return;
        const l = (server.hold[hold.noegle] || {}).kalender;
        // Klubbens valg under Indstillinger: hvornår forældrene ser, hvem der spiller hvad
        const visFra = migInfo ? migInfo.visOpstilling : 'altid';
        const hvornaar = visFra === 'altid' || visFra == null ? ''
            : ` Før kampen ser forældrene kun, hvem der er udtaget. Opstillingen vises ${visFra === 0 ? 'ved kampstart' : visFra === 1440 ? 'et døgn før kampstart' : visFra >= 60 ? `${visFra / 60} ${visFra === 60 ? 'time' : 'timer'} før kampstart` : `${visFra} minutter før kampstart`}${migInfo.kanIndstille ? ' (ændres under Indstillinger)' : ''}.`;
        const fod = note ? `<p class="del-note fejl">${esc(note)}</p>` : '';
        if (l) {
            // Tegn ikke om, mens linket står der — så mister feltet ikke sin markering
            if (!note && el.kalBoks.dataset.kode === l.kode) return;
            const til = new Date(l.udloeber);
            const dag = Number.isNaN(til.getTime()) ? '' : `${String(til.getDate()).padStart(2, '0')}-${String(til.getMonth() + 1).padStart(2, '0')}-${til.getFullYear()}`;
            el.kalBoks.dataset.kode = l.kode;
            el.kalBoks.innerHTML = `<div class="dellink">
                    <input type="text" readonly id="kalUrl" aria-label="Link til holdets kalender" value="${esc(kalUrl(l.kode))}">
                    <button type="button" class="knap" data-kal="kopier">Kopiér link</button>
                    <button type="button" class="knap knap--sekundaer" data-kal="forny" title="Laver et nyt link. Det gamle holder op med at virke.">Nyt link</button>
                    <button type="button" class="knap knap--sekundaer" data-kal="stop">Stop deling</button>
                </div>
                <p class="del-note">Virker uden login${dag ? ` til og med ${dag}` : ''} og viser kun ${esc(hold.aargang)} ${esc(hold.hold)}: kampe, tid og sted, og opstillingen til hver kamp — uden point.${esc(hvornaar)}</p>${fod}`;
            return;
        }
        el.kalBoks.dataset.kode = '';
        el.kalBoks.innerHTML = `<p class="del-note">Ét link for hele sæsonen med holdets kampe, tid og sted, resultater og opstillingen til hver kamp. Sendes én gang til holdets forældre — de behøver ikke et login, og de ser den nye opstilling, når du ændrer den.${esc(hvornaar)}</p>
            <button type="button" class="knap" data-kal="lav">Lav link</button>${fod}`;
    }

    async function kalHandling(hvad, knap) {
        const noegle = hold.noegle;
        if (hvad === 'kopier') return kopier(kalUrl(server.hold[noegle].kalender.kode), knap);
        knap.disabled = true;
        let svar;
        try {
            svar = await api('/api/hold/kalenderlink', {
                method: hvad === 'stop' ? 'DELETE' : 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ saeson, hold: noegle, forny: hvad === 'forny' })
            });
        } catch { svar = null; }
        if (!hold || hold.noegle !== noegle) return;
        if (!svar || svar.status !== 200) { el.kalBoks.dataset.kode = ''; return tegnKalLink((svar && svar.json.error) || 'Det lykkedes ikke — prøv igen.'); }
        const h = sHold(noegle);
        if (svar.json.kalender) h.kalender = svar.json.kalender; else delete h.kalender;
        tegnKalLink();
    }

    // ── Sæsonplan for ét hold ───────────────────────────────────────────────
    let plan = null;

    /**
     * Går holdets resterende spilledage igennem i rækkefølge. Hver dag sættes holdet med Auto,
     * så dem med færrest holdkampe spiller først — og de, der sættes på, tæller med til næste dag.
     * En opstilling, der allerede er sat til en kamp på denne enhed, bruges som den er.
     */
    function lavPlan() {
        const kampe = kommendeFor(hold);
        const med = trup.filter((s) => s.kan);
        if (!kampe.length) { plan = null; vis(el.planHylster, false); el.planNote.textContent = 'Holdet har ingen kommende holdkampe på badmintonplayer.dk.'; return; }
        if (med.length < 2) { plan = null; vis(el.planHylster, false); el.planNote.textContent = 'Kryds mindst to spillere af i truppen først.'; return; }
        const spillede = hold.kampe.filter((k) => k.spillet);
        const foer = new Map(trup.map((s) => [s.id, spillede.filter((k) => k.spillere && k.spillere[s.id]).length]));
        const taeller = new Map(foer);
        const gemte = (gemtHold(hold.noegle) || {}).kampe || {};
        const dage = [...new Set(kampe.map((k) => k.iso.slice(0, 10)))].sort();
        const planTal = new Map([...fordelingTal(med).tal].map(([id, t]) => [id, { ...t }]));
        const dageUd = dage.map((dag) => {
            const idag = kampe.filter((k) => k.iso.slice(0, 10) === dag);
            const g = idag.map((k) => gemte[k.nr]).find((x) => x && x.fmt === format && x.ops);
            let x;
            if (g) x = { fmt: g.fmt, gemt: true, forslag: { ops: g.ops, spillere: R.brugte(g.ops) }, grund: null, tjek: null };
            else {
                x = saetHold(hold, med.filter((s) => !afbudDag(s.id, dag).length).map((s) => ({
                    over: planTal.get(s.id).over, overSidst: planTal.get(s.id).overSidst, rate: planTal.get(s.id).muligheder ? Math.round(100 * planTal.get(s.id).enkelt / planTal.get(s.id).muligheder) : 0,
                    id: s.id, navn: s.navn, koen: koen(s), kampe: taeller.get(s.id) || 0, reserve: s.reserve,
                    profil: s.profil || s.manuel ? { ...(s.profil || {}), niveauStart: tal(s, 'niveau'), single: tal(s, 'single'), double: tal(s, 'double'), mix: tal(s, 'mix') } : null
                })), 'fordeling', format);
            }
            if (x.forslag) for (const id of x.forslag.spillere) taeller.set(id, (taeller.get(id) || 0) + idag.length);
            // Planens egne dage tæller med videre: hvem spillede, og hvem sad over
            if (x.forslag) {
                const paa = new Set(x.forslag.spillere);
                const antal = new Map();
                R.pladsListe(x.fmt).forEach((_, i) => R.hentPlads(x.forslag.ops, x.fmt, i).forEach((id) => { if (id) antal.set(id, (antal.get(id) || 0) + 1); }));
                for (const s of med) {
                    if (afbudDag(s.id, dag).length) continue;
                    const t = planTal.get(s.id);
                    t.muligheder += idag.length;
                    if (paa.has(s.id)) { t.enkelt += (antal.get(s.id) || 0) * idag.length; t.overSidst = false; if (!t.holdkampe) t.over = 0; t.holdkampe += idag.length; }
                    else { t.over += idag.length; t.overSidst = true; }
                }
            }
            return { dag, kampe: idag, x };
        });
        plan = { dage: dageUd, foer, efter: taeller };
        tegnPlan();
    }

    function tegnPlan() {
        if (!plan) { vis(el.planHylster, false); return; }
        const modstander = (k) => (k.hjemme === hold.hold ? k.ude : k.hjemme);
        const pladserFor = (x, id) => (x.forslag
            ? R.pladsListe(x.fmt).map((p, i) => (R.hentPlads(x.forslag.ops, x.fmt, i).includes(id) ? kortPlads(p.navn) : null)).filter(Boolean)
            : []);
        const raekker = trup.filter((s) => s.kan || plan.dage.some((d) => d.x.forslag && d.x.forslag.spillere.includes(s.id)));
        el.plan.innerHTML = `<thead><tr>
            <th>Spiller</th>
            <th class="tal" title="Holdkampe på holdet indtil nu">Før</th>
            ${plan.dage.map((d, i) => `<th class="kamp${i ? '' : ' skille'}${d.x.forslag ? '' : ' plan-fejl'}" title="${esc(d.kampe.map((k) => `${k.tid} — ${k.hjemme} – ${k.ude}`).join(' · '))}">
                <b>${esc(dato(d.dag))}</b>${esc(d.kampe.map(modstander).join(', '))}
                ${d.x.forslag ? `<button type="button" class="tekstknap" data-plan="${i}" title="Sæt denne opstilling ind i opstillingsbyggeren">${d.x.gemt ? 'Gemt · åbn' : 'Åbn'}</button>` : ''}</th>`).join('')}
            <th class="tal" title="Holdkampe, planen lægger til">Plan</th>
            <th class="tal" title="Holdkampe i alt efter planen">I alt</th>
        </tr></thead><tbody>${raekker.map((s) => {
            const f = plan.foer.get(s.id) || 0, e = plan.efter.get(s.id) || 0;
            return `<tr><td class="navn">${esc(s.navn)}</td><td class="tal">${f}</td>
                ${plan.dage.map((d, i) => { const p = pladserFor(d.x, s.id); return `<td class="kamp${p.length ? '' : ' ikke'}${i ? '' : ' skille'}">${p.length ? esc(p.join(' ')) : '–'}</td>`; }).join('')}
                <td class="tal">${e - f ? '+' + (e - f) : ''}</td><td class="tal"><b>${e}</b></td></tr>`;
        }).join('')}</tbody>`;
        vis(el.planHylster, true);

        const noter = [];
        for (const d of plan.dage) {
            if (!d.x.forslag) noter.push(`${dato(d.dag)}: ${d.x.grund}`);
            else if (d.x.tjek && d.x.tjek.fund.some((f) => f.niveau === 'advarsel')) noter.push(`${dato(d.dag)}: lovlig med forbehold — ${d.x.tjek.fund.find((f) => f.niveau === 'advarsel').tekst}`);
        }
        const tal2 = raekker.map((s) => plan.efter.get(s.id) || 0);
        if (tal2.length) noter.unshift(`Efter planen har spillerne mellem ${Math.min(...tal2)} og ${Math.max(...tal2)} holdkampe på holdet.`);
        noter.push('Planen bygger på dagens point og på dem, der er krydset af nu. Tryk "Lav sæsonplan" igen, når noget ændrer sig.');
        el.planNote.textContent = noter.join(' ');
    }

    function aabnPlan(i) {
        const d = plan && plan.dage[i];
        if (!d || !d.x.forslag) return;
        gemStraks();
        el.kamp.value = d.kampe[0].nr;
        aktivKamp = el.kamp.value;
        saetFormat(d.x.fmt || format);
        ops = JSON.parse(JSON.stringify(d.x.forslag.ops));
        indlaesKamp(true);
        beroert = true;
        tegnAlt();
        hentModstander();
        gaaTil('hold', true);
    }

    // ── Afskrift til badmintonplayer.dk ─────────────────────────────────────
    function valgtKamp() { return hold.kampe.find((k) => k.nr === el.kamp.value) || null; }

    function tegnSeddel() {
        const k = valgtKamp();
        const hoved = k ? `${esc(k.hjemme)} – ${esc(k.ude)} · ${esc(k.tid)} · kamp ${esc(k.nr)}` : esc(hold.hold);
        el.seddel.innerHTML = `<p class="seddel-hoved">${hoved}</p>
            <ol class="seddel-liste">${linjer(ops, true).map((l) => `<li><span>${esc(l.plads)}</span>${esc(l.navne)}</li>`).join('')}</ol>`;
    }

    function seddelTekst() {
        const k = valgtKamp();
        const top = k ? `${k.hjemme} – ${k.ude}, ${k.tid} (kamp ${k.nr})` : hold.hold;
        return [`Opstilling ${hold.hold}`, top, '', ...linjer(ops, true).map((l) => `${l.plads}: ${l.navne}`)].join('\n');
    }

    // ── Besked til holdet ───────────────────────────────────────────────────
    const UGEDAG = { ma: 'mandag', ti: 'tirsdag', on: 'onsdag', to: 'torsdag', fr: 'fredag', 'lø': 'lørdag', 'sø': 'søndag' };

    /** Tekst til spillere og forældre: hvornår, hvor, hvem og hvilke kampe — uden point. */
    /** Må opstillingen vises for forældrene nu? Dagens første holdkamp tæller, som på forældrenes link. */
    const visesNu = () => {
        const dag = ((valgtKamp() || {}).iso || '').slice(0, 10);
        const foerste = dag ? hold.kampe.map((x) => x.iso).filter((x) => x.slice(0, 10) === dag).sort()[0] : '';
        return HH.opstillingVises(foerste, migInfo ? migInfo.visOpstilling : 'altid');
    };
    function holdTekst() {
        const k = valgtKamp();
        const S = Object.fromEntries(trup.map((s) => [s.id, s]));
        const med = R.brugte(ops).map((id) => S[id]).filter(Boolean);
        const ud = [];
        if (k) {
            const m = /^(\S+)\s+(\d{2}-\d{2}-\d{4})/.exec(k.tid) || [];
            ud.push(`${hold.aargang} ${hold.hold} — ${UGEDAG[m[1]] || m[1] || ''} ${m[2] || k.tid}`.replace(/\s+/g, ' ').trim());
            for (const x of hold.kampe.filter((y) => y.iso.slice(0, 10) === k.iso.slice(0, 10))) {
                const kl = (/\d{1,2}:\d{2}$/.exec(x.tid) || [''])[0];
                const ks = kampSted(x, hold);
                ud.push(`Kl. ${kl} mod ${ks.vaert ? x.ude : x.hjemme} (${ks.maerke})${x.sted ? ` — ${x.sted}` : ''}`);
            }
        } else ud.push(`${hold.aargang} ${hold.hold}`);
        ud.push('', `Holdet: ${med.map((s) => s.navn).join(', ') || 'ikke sat endnu'}`);
        const over = trup.filter((s) => s.kan && !med.includes(s));
        if (over.length) ud.push(`Sidder over: ${over.map((s) => s.navn).join(', ')}`);
        // Samme regel som forældrenes kalender: før klubbens tidspunkt kun, hvem der er udtaget
        const v = visesNu();
        if (med.length && v.synlig) ud.push('', 'Opstilling', ...linjer(ops).map((l) => `${l.plads}: ${l.navne}`));
        else if (med.length && v.fra) ud.push('', `Hvem der spiller hvad, kan ses fra ${langDag(v.fra.slice(0, 10))} kl. ${v.fra.slice(11)}.`);
        return ud.join('\n');
    }

    async function delMedHoldet() {
        const tekst = holdTekst();
        if (navigator.share) {
            try { await navigator.share({ title: `${hold.aargang} ${hold.hold}`, text: tekst }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
        }
        kopier(tekst, el.delHold);
    }

    function tegnDelNote() {
        const v = visesNu();
        vis(el.delNote, !v.synlig);
        el.delNote.textContent = v.synlig ? '' : `"Del med holdet" sender kun, hvem der er med. Klubben har valgt, at opstillingen først vises ${v.fra ? `${langDag(v.fra.slice(0, 10))} kl. ${v.fra.slice(11)}` : 'kort før kampstart'}.`;
    }

    // ── Modstanderen ────────────────────────────────────────────────────────
    async function hentModstander() {
        const gen = ++modGen;
        const k = hold ? valgtKamp() : null;
        if (!k) { vis(el.modstanderPanel, false); return; }
        const navn = k.hjemme === hold.hold ? k.ude : k.hjemme;
        vis(el.modstanderPanel, true);
        el.modstanderSub.textContent = `${navn} — ud fra holdets egne holdsedler i sæsonen.`;
        el.modstander.innerHTML = '<p class="ingen">Henter …</p>';
        let svar;
        try { svar = await api(`/api/opstilling/modstander?${new URLSearchParams({ season: saeson, hold: navn, raekke: k.raekke })}`); } catch { svar = null; }
        if (gen !== modGen) return;
        const j = svar && svar.status === 200 ? svar.json : null;
        if (!j || !j.fundet) {
            const klubNavn = navn.replace(/\s*\d+\s*$/, '');
            const link = navn.includes('/') ? '' : ` <a href="?soeg=${encodeURIComponent(klubNavn)}" target="_blank" rel="noopener">Slå ${esc(klubNavn)} op</a> — det tager et par minutter første gang, og bagefter vises holdet her.`;
            el.modstander.innerHTML = `<p class="ingen">${esc(navn)} er ikke slået op her endnu, så deres holdsedler er ikke hentet.${link}</p>`;
            return;
        }
        if (!j.holdkampe) { el.modstander.innerHTML = `<p class="ingen">${esc(navn)} har ikke spillet nogen holdkampe med holdseddel endnu.</p>`; return; }
        const orden = (a, b) => a.localeCompare(b, 'da', { numeric: true });
        el.modstander.innerHTML = `<div class="tabel-hylster"><table class="tabel">
            <thead><tr><th>Spiller</th><th class="tal">Holdkampe</th><th>Har stået</th><th>Sidst</th></tr></thead>
            <tbody>${j.spillere.map((s) => `<tr><td class="navn"><a class="spiller-link" href="${esc(profilUrl(s.id))}" target="_blank" rel="noopener">${esc(s.navn)}<span class="ud" aria-hidden="true">↗</span></a></td>
                <td class="tal">${s.kampe} af ${j.holdkampe}</td>
                <td>${Object.keys(s.pladser).sort(orden).map((kode) => `${esc(kode)}${s.pladser[kode] > 1 ? ` ×${s.pladser[kode]}` : ''}`).join(', ')}</td>
                <td>${dato(s.sidst)}</td></tr>`).join('')}</tbody></table></div>
            <details class="ob-flere"><summary>Holdets seneste ${j.seneste.length === 1 ? 'holdkamp' : `${j.seneste.length} holdkampe`}</summary>
            ${j.seneste.map((x) => `<p class="mod-kamp"><strong>${esc(x.tid)}</strong> · ${esc(x.hjemme)} – ${esc(x.ude)} ${esc(x.resultat)}</p>
                <ol class="forslag-liste">${[...new Set(x.pladser.map((p) => p.kode))].map((kode) => `<li><span>${esc(kode)}</span>${esc(x.pladser.filter((p) => p.kode === kode).map((p) => p.navn).join(' / '))}</li>`).join('')}</ol>`).join('')}
            </details>`;
    }

    async function kopier(tekst, knap) {
        const foer = knap.textContent;
        try { await navigator.clipboard.writeText(tekst); knap.textContent = 'Kopieret'; }
        catch { knap.textContent = 'Kunne ikke kopiere'; }
        setTimeout(() => { knap.textContent = foer; }, 1600);
    }

    // ── Tegn det hele ───────────────────────────────────────────────────────
    function tegnAlt(valg = {}) {
        if (!hold) return;
        // Et felt, brugeren står i, må ikke miste fokus ved gentegning
        const fokus = valg.behold ? { p: valg.behold.dataset.p, j: valg.behold.dataset.j, id: valg.behold.dataset.id, klasse: valg.behold.className } : null;
        tegnKampLinje();
        tegnTrup();
        tegnPointStatus();
        tegnAntal();
        const r = R.tjek(ops, kontekst());
        tegnPladser(r);
        tegnAendring();
        tegnFordeling();
        tegnFund(r);
        tegnForslag();
        tegnKalLink();
        tegnSeddel();
        tegnDelNote();
        tegnFortryd();
        tegnHistorik();
        skrivUrl();
        tegnGem();
        tegnDel();
        tegnSpillet();
        if (fokus) {
            const s = fokus.p != null
                ? el.pladser.querySelector(`select[data-p="${fokus.p}"][data-j="${fokus.j}"]`)
                : el.trup.querySelector(`.${fokus.klasse.split(' ')[0]}[data-id="${fokus.id}"]`);
            if (s) s.focus();
        }
    }

    // ── Hændelser ───────────────────────────────────────────────────────────
    el.form.addEventListener('submit', soeg);
    el.tilbage.addEventListener('click', () => { gemStraks(); hold = null; ops = null; trup = []; aktivKamp = ''; clearTimeout(pointTimer); skrivUrl(); visHoldliste(); window.scrollTo({ top: 0 }); });
    el.trup.addEventListener('change', trupAendret);
    el.trup.addEventListener('click', (e) => {
        const ret = e.target.closest('.ret');
        if (ret) {
            if (aabne.has(ret.dataset.id)) aabne.delete(ret.dataset.id); else aabne.add(ret.dataset.id);
            tegnTrup();
            const igen = el.trup.querySelector(`.ret[data-id="${ret.dataset.id}"]`);
            if (igen) igen.focus();
            return;
        }
        // Hele rækken krydser af og på — ikke kun det lille felt
        const raek = e.target.closest('tr.spiller');
        if (raek && !e.target.closest('button, input, select, a, label')) {
            const c = raek.querySelector('input.kan');
            if (c && !c.disabled) { c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); }
            return;
        }
        const b = e.target.closest('.fjern');
        if (!b) return;
        const ude = trup.find((s) => s.id === b.dataset.id);
        const snap = foerSkift();
        trup = trup.filter((s) => s.id !== b.dataset.id);
        fjernFraOps(b.dataset.id);
        forslag = [];
        tegnAlt();
        if (ude) trupSkift(snap, [], [ude]);
    });
    document.querySelectorAll('#trinbar .fane').forEach((b) => b.addEventListener('click', () => gaaTil(b.dataset.fane)));
    $('trinbar').addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const faner = [...document.querySelectorAll('#trinbar .fane')];
        const i = faner.findIndex((b) => b.dataset.fane === fane);
        if (i < 0 || !e.target.classList.contains('fane')) return;
        const naeste = faner[(i + (e.key === 'ArrowRight' ? 1 : faner.length - 1)) % faner.length];
        gaaTil(naeste.dataset.fane); naeste.focus();
    });
    el.holdVisning.addEventListener('click', (e) => {
        const g = e.target.closest('[data-gaa]');
        if (g) return gaaTil(g.dataset.gaa, true);
        const h = e.target.closest('.hjaelp-knap');
        if (h) {
            const tekst = $(h.getAttribute('aria-controls'));
            tekst.hidden = !tekst.hidden;
            h.setAttribute('aria-expanded', String(!tekst.hidden));
        }
    });
    el.holdstatus.addEventListener('click', () => gaaTil('hold', true));
    [el.afbud, el.afbudBar].forEach((n) => n.addEventListener('click', (e) => {
        const b = e.target.closest('[data-aendring]');
        if (!b) return;
        if (b.dataset.aendring === 'auto') return saetOm();
        aendring = null; tegnAendring();
    }));
    el.tilfoejForm.addEventListener('submit', tilfoejSpiller);
    el.pladser.addEventListener('change', pladsAendret);
    el.pladser.addEventListener('click', (e) => { const b = e.target.closest('[data-reserve]'); if (b) aabnReserve(Number(b.dataset.reserve)); });
    el.reserveListe.addEventListener('click', (e) => { const b = e.target.closest('.reserve'); if (b) vaelgReserve(b.dataset.id); });
    el.reserveLuk.addEventListener('click', () => el.reserveDialog.close());
    el.reservePoint.addEventListener('click', async () => {
        const gen = hentGen, kamp = aktivKamp, holdVed = hold;
        el.reservePoint.disabled = true;
        el.reserveTekst.textContent = 'Henter point …';
        const aktuel = () => gen === hentGen && hold === holdVed && aktivKamp === kamp && el.reserveDialog.open;
        const r = await hentProfiler(el.reservePoint.dataset.ids.split('.'), () => {}, aktuel);
        if (aktuel()) tegnReserver(r.mangler.length ? `Point kunne ikke hentes for ${r.mangler.length}. Prøv igen om lidt.` : '');
    });
    el.historik.addEventListener('toggle', () => { if (el.historik.open && hold) hentHistorik(); });
    el.historikIndhold.addEventListener('click', (e) => { const b = e.target.closest('[data-udgave]'); if (b) brugUdgave(Number(b.dataset.udgave)); });
    el.model.addEventListener('change', () => {
        const gammel = ops, foerFormat = format;
        format = R.formatFor(raekke.type, Number(el.model.value), raekke.alder);
        ops = R.tomOpstilling(format);
        ops.singler = gammel.singler.slice();
        ops.doubler = ops.doubler.map((p, i) => (gammel.doubler[i] ? gammel.doubler[i].slice() : p));
        if (R.brugte(gammel).length) huskFortryd(gammel, foerFormat, 'Fortryd skift');
        forslag = [];
        el.autoNote.textContent = '';
        tegnAlt();
    });
    el.kampLinje.addEventListener('click', (e) => {
        const b = e.target.closest('[data-kampskift]');
        const k = b && hold ? hold.kampe[Number(b.dataset.kampskift)] : null;
        if (!k) return;
        el.kamp.value = k.nr;
        el.kamp.dispatchEvent(new Event('change'));
    });
    el.kamp.addEventListener('change', () => {
        gemStraks();                // det, der hører til den kamp, vi forlader, er allerede i kø — send det nu
        if (laastKamp()) ops = R.tomOpstilling(format);
        else if (aktivKamp) fraLokal[aktivKamp] = fraNu();
        aktivKamp = el.kamp.value;
        indlaesKamp();              // klubbens gemte opstilling til den nye kamp, hvis der er en
        forslag = []; aendring = null;
        tegnAlt(); hentModstander();
    });
    el.konflikt.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-konflikt]');
        if (!b || !hold) return;
        const p = koe.hent(saeson, hold.noegle, b.dataset.nr);
        if (!p) return tegnGem();
        el.konflikt.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        if (b.dataset.konflikt === 'mine') { koe.behold(p); koe.toem(); return; }
        // Deres: kun den ene kamp. Truppen kan også være ny, så den hentes med
        const noegle = hold.noegle;
        koe.fjern(p);
        await hentGemte();
        if (!hold || hold.noegle !== noegle) return;
        const st = sHold(noegle).stand;
        if (st && !HH.ensStand(st.q, sidsteQ)) indlaesStand(st.q);
        if (aktivKamp === p.kampNr) { beroert = false; forslag = []; aendring = null; indlaesKamp(); tegnAlt(); }
        tegnGem();
    });
    el.delBoks.addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (b && hold) delHandling(b.dataset.del, b); });
    el.delBoks.addEventListener('focusin', (e) => { if (e.target.id === 'delUrl') e.target.select(); });
    el.ledere.addEventListener('click', (e) => { if (e.target.closest('#ledereRet')) aabnLedere(); });
    el.lederValg.addEventListener('submit', gemLedere);
    el.lederFortryd.addEventListener('click', () => vis(el.lederValg, false));
    // Fanen lukkes eller skjules: gem det, der venter
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') gemStraks(); });
    let forladOk = false;
    window.addEventListener('pagehide', () => { koe.luk(); if (hdUgemt) hdGemNu(); });
    window.addEventListener('online', () => { koe.toem(); if (hdUgemt) hdGemNu(); });
    // Er noget stadig ikke gemt, spørger browseren, før siden forlades
    window.addEventListener('beforeunload', (e) => { if (!forladOk && (koe.alle().length || hdUgemt)) { koe.toem(); e.preventDefault(); e.returnValue = ''; } });
    el.delHold.addEventListener('click', delMedHoldet);
    el.planKnap.addEventListener('click', lavPlan);
    el.kalenderKnap.addEventListener('click', holdKalender);
    el.overblikKalender.addEventListener('click', overblikKalender);
    el.plan.addEventListener('click', (e) => { const b = e.target.closest('[data-plan]'); if (b) aabnPlan(Number(b.dataset.plan)); });
    // Alt, holdlederen selv ændrer i holdvisningen, gør holdet "berørt" — først da gemmes det på enheden
    const roer = (e) => { if (!e.target.closest('#tilbage, #kopierTekst, #udskriv, .afbud-knap, #spilletBanner, #delHold, #delPanel, #kalPanel, #historik, #kampLinje, #ledere, #lederValg, #konflikt, a')) beroert = true; };
    el.holdVisning.addEventListener('change', roer, true);
    el.holdVisning.addEventListener('click', (e) => { if (e.target.closest('button')) roer(e); }, true);
    el.glem.addEventListener('click', (e) => {
        e.preventDefault();
        lager.ryd(); tildelt.clear(); beroert = false;
        el.glem.textContent = 'Glemt på denne enhed';
        vis(el.husket, false);
    });
    el.antal.addEventListener('change', () => { antalValgt = true; forslag = []; tegnForslag(); });
    el.autoKnap.addEventListener('click', koerAuto);
    el.rydKnap.addEventListener('click', () => {
        const gammel = ops;
        ops = R.tomOpstilling(format);
        if (R.brugte(gammel).length) huskFortryd(gammel, format, 'Fortryd ryd');
        aendring = null;
        tegnAlt();
        if (!el.fortrydKnap.hidden) el.fortrydKnap.focus();
    });
    el.fortrydKnap.addEventListener('click', () => {
        if (!fortryd) return;
        const f = fortryd;
        fortryd = null;
        saetFormat(f.format);
        ops = JSON.parse(f.ops);
        // En, der er krydset fra imens, kommer ikke med tilbage
        for (const s of trup) if (!s.kan) fjernFraOps(s.id);
        tegnAlt();
        el.rydKnap.focus();
    });
    el.kandidatKnap.addEventListener('click', findKandidater);
    el.kandidatTilfoej.addEventListener('click', tilfoejKandidater);
    el.indsaetKnap.addEventListener('click', tjekIndsat);
    // Kopieret fra en hjemmeside ligger spillernes links kun i udklipsholderens HTML
    el.indsaet.addEventListener('paste', (e) => {
        const h = e.clipboardData ? e.clipboardData.getData('text/html') : '';
        indsatHtml = (indsatHtml + (h || '')).slice(-400000);
    });
    el.indsaet.addEventListener('input', () => { if (!el.indsaet.value.trim()) indsatHtml = ''; });
    el.overblikKnap.addEventListener('click', async () => { await hentGemte(); visOverblik(); });
    el.kalKnap.addEventListener('click', async () => { el.kalKnap.disabled = true; await hentGemte(); el.kalKnap.disabled = false; visKalender(); window.scrollTo({ top: 0 }); });
    el.kalTilbage.addEventListener('click', () => { skrivUrlEfter(() => visHoldliste()); window.scrollTo({ top: 0 }); });
    el.kalVis.addEventListener('change', tegnKalender);
    el.kalHold.addEventListener('change', tegnKalender);
    let kalSoegTimer = null;
    el.kalSpiller.addEventListener('input', () => { clearTimeout(kalSoegTimer); kalSoegTimer = setTimeout(tegnKalender, 200); });
    el.kalFil.addEventListener('click', kalenderFil);
    el.kalUdskriv.addEventListener('click', () => window.print());
    el.kalBoks.addEventListener('click', (e) => { const b = e.target.closest('[data-kal]'); if (b && hold) kalHandling(b.dataset.kal, b); });
    el.kalBoks.addEventListener('focusin', (e) => { if (e.target.id === 'kalUrl') e.target.select(); });
    el.trupper.addEventListener('change', (e) => {
        const t = e.target.closest('select[data-til]');
        if (!t || !t.value) return;
        const vant = saedvanligt().get(t.value);
        if (vant && vant.noegle === t.dataset.til) tildelt.delete(t.value); else tildelt.set(t.value, t.dataset.til);
        gemTildelt(); beregnOverblik();
    });
    el.trupper.addEventListener('click', (e) => {
        const ud = e.target.closest('[data-ud]');
        if (ud) tildelt.set(ud.dataset.ud, '');
        else if (e.target.closest('#trupNulstil')) tildelt.clear();
        else return;
        gemTildelt(); beregnOverblik();
    });
    el.overblikIndhold.addEventListener('click', (e) => {
        const b = e.target.closest('[data-glem]');
        if (!b) return;
        lager.skriv((d) => {
            const h = (d.hold || {})[`${klubNoegle()}|${b.dataset.glem}`];
            if (h && h.kampe) for (const nr of b.dataset.kampe.split(',')) delete h.kampe[nr];
        });
        beregnOverblik();
    });
    el.overblikTilbage.addEventListener('click', () => { skrivUrlEfter(() => visHoldliste()); window.scrollTo({ top: 0 }); });
    el.periode.addEventListener('change', beregnOverblik);
    el.prioritet.addEventListener('change', beregnOverblik);
    el.overblikCsv.addEventListener('click', hentCsv);
    el.overblikUdskriv.addEventListener('click', () => window.print());
    el.kopierTekst.addEventListener('click', () => kopier(seddelTekst(), el.kopierTekst));
    el.spilletBanner.addEventListener('click', (e) => { if (e.target.closest('#brugSeddel')) brugSeddel(); });
    el.bruttoKnap.addEventListener('click', async () => { el.bruttoKnap.disabled = true; await hentGemte(); el.bruttoKnap.disabled = false; visBrutto(); window.scrollTo({ top: 0 }); });
    // Holddannelse
    el.hdKnap.addEventListener('click', () => { visDannelse(); window.scrollTo({ top: 0 }); });
    el.hdTilbage.addEventListener('click', () => { skrivUrlEfter(() => visHoldliste()); window.scrollTo({ top: 0 }); });
    el.hdSaeson.addEventListener('change', async () => {
        await hdGemNu();
        hdSaeson = el.hdSaeson.value; hdNote = ''; hdRet = '';
        skrivUrl();
        hdHent();
    });
    el.hdUdgave.addEventListener('change', async () => {
        await hdGemNu();
        hdUdgave = el.hdUdgave.value === '2' ? 2 : 1; hdNote = ''; hdRet = '';
        skrivUrl();
        hdHent();
    });
    el.hdUdgaveNavn.addEventListener('change', () => {
        if (!hdPlan) return;
        const navn = el.hdUdgaveNavn.value.replace(/\s+/g, ' ').trim().slice(0, 40);
        if (navn) hdPlan.navn = navn; else delete hdPlan.navn;
        hdAendret('');
    });
    el.hdKopier.addEventListener('click', hdKopierUdgave);
    el.hdUdskriv.addEventListener('click', hdUdskriv);
    el.hdAuto.addEventListener('click', () => { if (hdPlan) hdKoerAuto(); });
    el.hdFortryd.addEventListener('click', () => {
        if (!hdFoer || !hdPlan) return;
        hdPlan = hdLaes(JSON.parse(hdFoer)); hdFoer = null; hdNoter = []; hdGrunde = new Map();
        hdAendret('Den forrige fordeling er lagt tilbage.');
    });
    el.hdForeslaa.addEventListener('click', () => { if (hdPlan) hdForeslaa(); });
    el.hdFraSaeson.addEventListener('click', () => { if (hdPlan && !hdPlan.hold.length) hdFraSaeson(); });
    el.hdNytForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!hdPlan) return;
        if (hdPlan.hold.length >= HD.MAKS_HOLD) return hdAendret(`Der kan højst være ${HD.MAKS_HOLD} hold i planen.`);
        const [alder, type, bogstav] = el.hdRaekke.value.split('|');
        const n = hdPlan.hold.reduce((m, h) => Math.max(m, Number(h.id.slice(1)) || 0), 0) + 1;
        const nyt = { id: `h${n}`, alder, type, bogstav: bogstav || '', faelles: el.hdNytFaelles.checked, spillere: [] };
        if (!HD.info(nyt).kendt) return;
        hdPlan.hold.push(nyt);
        el.hdNytFaelles.checked = false;
        hdAendret(`${HD.raekkeTekst(nyt)} er tilføjet som hold ${HD.numre(hdPlan.hold)[nyt.id]} i ${alder}.`);
    });
    const hdHoldAf = (node) => { const a = node.closest('[data-hold]'); return a && hdPlan ? hdPlan.hold.find((h) => h.id === a.dataset.hold) : null; };
    const hdIdAf = (node) => { const r = node.closest('[data-id]'); return r ? r.dataset.id : ''; };
    function hdKlik(e) {
        if (e.target.id === 'hdFlere' && hdPlan) return void hdHentPoint(Object.values(hdSpillere()).filter((s) => !s.harProfil && !hdForsoegt.has(s.id)).map((s) => s.id));
        const k = e.target.closest('[data-hd]');
        if (!k || !hdPlan) return;
        const id = hdIdAf(k), h = hdHoldAf(k);
        switch (k.dataset.hd) {
        case 'laas': {
            // En gruppe låses og låses op samlet
            const med = hdMedlemmer(id), laas = !hdPlan.laas.includes(id);
            hdPlan.laas = hdPlan.laas.filter((x) => !med.includes(x)).concat(laas ? med : []);
            return hdAendret('');
        }
        case 'oploes': case 'retning': {
            const li = k.closest('[data-gruppe]'), g = li && hdPlan.sammen.find((x) => x.id === li.dataset.gruppe);
            if (!g) return;
            const gn = HD.gruppeNavn(g.id);
            if (k.dataset.hd === 'oploes') {
                hdPlan.sammen = hdPlan.sammen.filter((x) => x !== g);
                return hdAendret(`Gruppe ${gn} er opløst. Spillerne står, hvor de stod.`);
            }
            if (g.ned) delete g.ned; else g.ned = true;
            const stod = g.spillere.some((x) => hdPaa().has(x));
            g.spillere.forEach((x) => hdFlyt(x, '', false));
            return hdAendret(`Gruppe ${gn} skal nu på et ${HD.gruppeMaal(g, hdSpillere()).alder || 'andet'}-hold.${stod ? ' Den er taget af sit hold.' : ''} Tryk "Fordel med Auto", eller sæt gruppen på et hold.`);
        }
        case 'ret': hdRet = hdRet === id ? '' : id; return tegnDannelse();
        case 'retluk': hdRet = ''; return tegnDannelse();
        case 'ude': { const note = hdForlad(id); hdPlan.ude = hdPlan.ude.filter((x) => x !== id).concat(id); return hdAendret(note); }
        case 'ind': hdPlan.ude = hdPlan.ude.filter((x) => x !== id); return hdAendret('');
        case 'fjernhold':
            if (!h || (h.spillere.length && !confirm(`Fjern ${HD.raekkeTekst(h)} fra planen? Holdets ${h.spillere.length} spillere bliver "ikke placeret".`))) return;
            hdPlan.laas = hdPlan.laas.filter((x) => !h.spillere.includes(x));
            hdPlan.hold = hdPlan.hold.filter((x) => x !== h);
            return hdAendret('');
        }
    }
    function hdSkift(e) {
        const t = e.target;
        if (!hdPlan) return;
        if (t.dataset.hdMangel) {
            // Udfyldt i boksen "mangler oplysninger": gem, og sæt markøren på det næste felt
            const id = hdIdAf(t), felt = t.dataset.hdMangel, m = { ...(hdPlan.manuel[id] || {}) };
            const raekker = [...el.hdMangler.querySelectorAll('li[data-id]')], plads = raekker.findIndex((r) => r.dataset.id === id);
            if (felt === 'niveau') {
                const v = Number(t.value);
                if (t.value.trim() === '' || !Number.isFinite(v) || v < 0) return;
                m.niveau = Math.min(30000, Math.round(v));
            } else if (t.value) m[felt] = t.value; else return;
            hdPlan.manuel[id] = m;
            hdGrunde.delete(id);
            hdAendret('');
            const nu = [...el.hdMangler.querySelectorAll('li[data-id]')];
            const maal = nu.find((r) => r.dataset.id === id) || nu[Math.min(plads, nu.length - 1)];
            const naeste = maal && maal.querySelector('[data-hd-mangel]');
            if (naeste) naeste.focus();
            return;
        }
        if (t.classList.contains('hd-vaelg')) {
            const id = hdIdAf(t);
            if (t.checked) hdValgt.add(id); else hdValgt.delete(id);
            return tegnValg();
        }
        if (t.classList.contains('hd-flyt') || t.classList.contains('hd-til')) {
            if (!t.value) return;
            return hdFlytSamlet(hdIdAf(t), t.value === '-' ? '' : t.value);
        }
        if (t.classList.contains('hd-saet')) {
            const h = hdHoldAf(t);
            if (!t.value || !h) return;
            return hdFlytSamlet(t.value, h.id);
        }
        const felt = t.dataset.hdFelt, h = hdHoldAf(t);
        if (!felt || !h) return;
        if (felt === 'faelles') { h.faelles = t.checked; if (!h.faelles) delete h.andre; }
        else {
            const v = Math.round(Number(t.value));
            const max = felt === 'andre' ? 30000 : HD.MAKS_PAA_HOLD;
            if (t.value === '' || !Number.isFinite(v) || v < 0) delete h[felt];
            else h[felt] = Math.min(v, max);
        }
        hdAendret('');
    }
    function hdRetGem(e) {
        const f = e.target.closest('form.hd-ret');
        if (!f || !hdPlan) return;
        e.preventDefault();
        const id = f.dataset.id, m = {};
        const niveau = f.elements.niveau.value.trim();
        if (niveau !== '' && Number.isFinite(Number(niveau)) && Number(niveau) >= 0) m.niveau = Math.min(30000, Math.round(Number(niveau)));
        if (f.elements.alder.value) m.alder = f.elements.alder.value;
        if (f.elements.koen.value) m.koen = f.elements.koen.value;
        if (Object.keys(m).length) hdPlan.manuel[id] = m; else delete hdPlan.manuel[id];
        hdRet = ''; hdGrunde.delete(id);
        hdAendret('');
    }
    [el.hdHold, el.hdLedige, el.hdStatus, el.hdSammen, el.hdMangler].forEach((n) => n.addEventListener('click', hdKlik));
    el.hdMangler.addEventListener('change', hdSkift);
    el.hdSaml.addEventListener('click', () => { if (hdPlan) hdSaetSammen(); });
    el.hdRydValg.addEventListener('click', () => { hdValgt.clear(); if (hdPlan) tegnDannelse(); });
    [el.hdHold, el.hdLedige].forEach((n) => { n.addEventListener('change', hdSkift); n.addEventListener('submit', hdRetGem); });
    el.hdHold.addEventListener('toggle', (e) => {
        const h = e.target.classList && e.target.classList.contains('hd-indstil') ? e.target.closest('[data-hold]') : null;
        if (h) { if (e.target.open) hdAabne.add(h.dataset.hold); else hdAabne.delete(h.dataset.hold); }
    }, true);
    [el.hdAlder, el.hdVisUde].forEach((n) => n.addEventListener('change', tegnDannelse));
    let hdSoegTimer = null;
    el.hdSoeg.addEventListener('input', () => { clearTimeout(hdSoegTimer); hdSoegTimer = setTimeout(tegnDannelse, 200); });
    el.hdEkstraForm.addEventListener('submit', (e) => { e.preventDefault(); if (hdPlan) hdTilfoejEkstra(el.hdEkstra.value); });
    window.addEventListener('pagehide', () => { if (hdAktiv) hdGemNu(); });

    el.bruttoTilbage.addEventListener('click', () => { skrivUrlEfter(() => visHoldliste()); window.scrollTo({ top: 0 }); });
    [el.bruttoAlder, el.bruttoRunde, el.bruttoLedige].forEach((n) => n.addEventListener('change', () => { bruttoNote = ''; bruttoForsoegt.clear(); tegnBrutto(); }));
    let bruttoSoegTimer = null;
    el.bruttoSoeg.addEventListener('input', () => { clearTimeout(bruttoSoegTimer); bruttoSoegTimer = setTimeout(tegnBrutto, 200); });
    el.bruttoForrige.addEventListener('click', bruttoForrigeSaeson);
    el.bruttoStatus.addEventListener('click', (e) => {
        if (!e.target.closest('#bruttoFlere')) return;
        const mangler = [...el.bruttoIndhold.querySelectorAll('tr[data-id]')].map((r) => r.dataset.id).filter((id) => !profilCache.has(id) && !bruttoForsoegt.has(id));
        if (mangler.length) hentBruttoPoint(mangler);
    });
    const bruttoRaekke = (node) => { const r = node.closest('tr[data-id]'); return r ? bruttoSpillere().find((s) => s.id === r.dataset.id) : null; };
    el.bruttoIndhold.addEventListener('click', (e) => {
        if (!e.target.closest('[data-brutto-afbud]')) return;
        const s = bruttoRaekke(e.target);
        if (s) aabnAfbud(s.id, s.navn, el.bruttoRunde.value ? plusDage(el.bruttoRunde.value, 5) : '');
    });
    el.bruttoIndhold.addEventListener('change', (e) => {
        if (!e.target.classList.contains('brutto-trup') || !e.target.value) return;
        const s = bruttoRaekke(e.target);
        if (s) laegITrup(e.target.value, s);
    });
    el.bruttoAfbud.addEventListener('click', (e) => { const b = e.target.closest('[data-afbud-fjern]'); if (b) { b.disabled = true; fjernAfbud(Number(b.dataset.afbudFjern)); } });
    el.afbudListe.addEventListener('click', (e) => { const b = e.target.closest('[data-afbud-fjern]'); if (b) { b.disabled = true; fjernAfbud(Number(b.dataset.afbudFjern)); } });
    el.afbudForm.addEventListener('submit', gemAfbud);
    el.afbudFra.addEventListener('change', () => { if (!el.afbudTil.value || el.afbudTil.value < el.afbudFra.value) el.afbudTil.value = el.afbudFra.value; });
    el.afbudLuk.addEventListener('click', () => el.afbudDialog.close());
    el.trup.addEventListener('click', (e) => {
        const b = e.target.closest('.afbud-knap');
        const s = b ? trup.find((x) => x.id === b.dataset.id) : null;
        if (s) aabnAfbud(s.id, s.navn, kampDagNu());
    });
    el.kontakter.addEventListener('click', (e) => {
        const ret = e.target.closest('[data-kontakt-ret]');
        if (ret) { kontaktRet = ret.dataset.kontaktRet; tegnKontakter(); const f = el.kontakter.querySelector('#kNavn'); if (f) f.focus(); }
        else if (e.target.closest('[data-kontakt-fortryd]')) { kontaktRet = ''; tegnKontakter(); }
    });
    el.kontakter.addEventListener('submit', (e) => { e.preventDefault(); gemKontakt(e.target); });
    el.udskriv.addEventListener('click', () => window.print());

    // ── Start ───────────────────────────────────────────────────────────────
    (async () => {
        if (!TOKEN) return tilLogin();
        let mig;
        try {
            const m = await api('/api/hold/mig');
            if (m.status === 403) return besked('Din bruger er ikke holdleder. En af klubbens administratorer kan give dig adgangen på siden Brugere.', true);
            if (m.status !== 200) return besked(m.json.error || 'Siden kunne ikke åbnes — prøv igen.', true);
            mig = m.json;
        } catch {
            return besked('Serveren kunne ikke nås — prøv igen.', true);
        }
        migInfo = mig;
        try {
            const { json } = await api('/api/seasons');
            saeson = json.seasons && json.seasons[0] ? json.seasons[0].id : null;
        } catch { /* falder tilbage herunder */ }
        if (!saeson) {
            const nu = new Date();
            saeson = String(nu.getMonth() >= 6 ? nu.getFullYear() : nu.getFullYear() - 1);
        }
        const u = laesUrl();
        if (u.klubId && /^\d+$/.test(u.klubId) && u.klubNavn) {
            // Et delt link — eller modstanderens klub, slået op fra en holdkamp
            fraUrl = u;
            klub = { id: u.klubId, navn: u.klubNavn };
            el.klub.value = u.klubNavn;
            hentKlub();
        } else if (mig.bpKlub) {
            vaelgKlub(mig.bpKlub);
        } else {
            el.besked.innerHTML = mig.kanIndstille
                ? '<span class="vaelg-klub"><strong>Vælg jeres klub hos badmintonplayer.dk</strong><span>Så henter siden selv hold, kampe og spillere. Det gøres kun én gang.</span><a class="knap" href="../settings.html#holdleder">Vælg klub</a></span>'
                : 'Klubben hos badmintonplayer.dk er ikke valgt endnu. En bruger med adgang til Indstillinger skal vælge den én gang.';
        }
    })();
})();
