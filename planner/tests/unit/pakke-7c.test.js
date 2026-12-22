// Gennemgangen 2026-12-22, pakke 7C: filer med andre dage, to faner, "U9" uden nul, manipulerede projektfiler, Swiss-runder
// ved spærrede baner, grønne felter, der altid holder i Tjek, og "går op" ved ingen kampe.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { nytProjekt, opdaterDag, opdaterRaekke, saetForm, flytKamp, genindlaes, datoAendring, validerProjekt, anvendForslag, lavLager, GEM_NOEGLE } from '../../src/store.js';
import { tolkEventNavn } from '../../src/tp-reader.js';
import { lavForslag } from '../../src/scheduler.js';
import { tjekPlan } from '../../src/rules.js';
import { lavRegelmodel } from '../../src/regelmodel.js';
import { swissSpaend, slotsForDag } from '../../src/kapacitet.js';
import { vurderSlots } from '../../src/slotvurdering.js';
import { bygProblem } from '../../src/solver-klient.js';
import { kampprogramPanel } from '../../src/ui/plan.js';
import { model } from '../hjaelp/model.js';

const A = '2026-11-21', B = '2026-11-22', C = '2026-11-28', D = '2026-11-29';
const enkelt = (p, n) => Array.from({ length: n }, (_, i) => [`${p}${i + 1}`]);
const raekker = (n = 4) => [{ id: 'U11 D', aargang: 'U11', raekke: 'D', kategorier: [{ kat: 'HS', type: 'single', spillere: enkelt('d', n) }] }];

describe('P5: genindlæs en fil med andre dage', () => {
    const start = (dage) => {
        let p = saetForm(nytProjekt(model(raekker(), dage)), 'U11 D HS', { formValg: 'pulje' });
        p = opdaterDag(p, A, { baner: 7, start: '10:00' });
        p = opdaterRaekke(p, 'U11 D', { dage: [A], senest: '16:00' });
        return flytKamp(p, p.kampe[0].id, A, '11:00');
    };
    test('turneringen er flyttet en uge: dage, opsætning og tider følger med', () => {
        const p = genindlaes(start([A, B]), model(raekker(), [C, D]));
        assert.deepEqual(p.opsaetning.dage.map((d) => [d.dato, d.baner]), [[C, 7], [D, 4]]);
        assert.deepEqual(p.raekker[0].dage, [C]);
        assert.equal(p.raekker[0].senest, '16:00');
        assert.deepEqual(Object.values(p.plan), [{ dag: C, slot: '11:00' }]);
        assert.equal(tjekPlan(p).problemer.filter((x) => ['ukendt-dag', 'uden-for-raekkens-dage'].includes(x.type)).length, 0);
    });
    test('en dag er udgået: dens tider bortfalder, og rækken får filens dage', () => {
        const p = genindlaes(start([A, B]), model(raekker(), [B]));
        assert.deepEqual(p.plan, {});
        assert.deepEqual(p.raekker[0].dage, [B]);
        assert.deepEqual(datoAendring(start([A, B]), [B]).udgaaet, [A]);
    });
    test('samme dage: alt bevares', () => {
        const p = genindlaes(start([A, B]), model(raekker(), [A, B]));
        assert.deepEqual(p.raekker[0].dage, [A]);
        assert.equal(Object.keys(p.plan).length, 1);
    });
});

test('P6: "U9 D HS" er årgang U09', () => {
    assert.deepEqual(tolkEventNavn('U9 D HS'), { aargang: 'U09', raekke: 'D', katNavn: 'HS' });
    assert.equal(tolkEventNavn('u11 B DS').aargang, 'U11');
});

describe('P3: to faner', () => {
    const lagerplads = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
    test('den anden fanes projekt overskrives først efter et valg', () => {
        const s = lagerplads(), p = nytProjekt(model(raekker()));
        const en = lavLager(s, 'en');
        assert.equal(en.gem(p), 'gemt');
        const to = lavLager(s, 'to');
        assert.equal(to.gem({ ...p, turnering: { ...p.turnering, navn: 'Fane to' } }), 'gemt');
        assert.equal(en.gem(p), 'konflikt');
        assert.equal(en.ryd(), false, '"Start forfra" sletter ikke den anden fanes projekt');
        assert.match(s.getItem(GEM_NOEGLE), /Fane to/);
        en.overtag();
        assert.equal(en.gem(p), 'gemt');
        assert.equal(to.konflikt(), true);
        assert.equal(to.hent().projekt.turnering.navn, 'T');
        assert.equal(to.konflikt(), false);
    });
});

describe('P7: en projektfil kan ikke smugle HTML ind i felter til tal', () => {
    const ok = () => JSON.parse(JSON.stringify(saetForm(nytProjekt(model(raekker())), 'U11 D HS', { formValg: 'auto' })));
    const X = '<a href="https://example.com">klik</a>';
    test('et almindeligt projekt godkendes', () => assert.equal(validerProjekt(ok()), null));
    for (const [navn, ret] of Object.entries({
        tilmeldte: (p) => { p.kategorier[0].tilmelde = X; },
        årgang: (p) => { p.raekker[0].aargang = X; },
        pause: (p) => { p.opsaetning.pauseMin.ABCD = X; },
        regler: (p) => { p.opsaetning.regler.minKampe.MA = X; },
        tidsvindue: (p) => { p.opsaetning.regler.tidsvindue[X] = ['09:00', '19:00']; },
        vægte: (p) => { p.opsaetning.vaegte.ventetid = X; },
        ventetid: (p) => { p.opsaetning.maxVentetidMin = X; },
        form: (p) => { p.kategorier[0].formForslag.minKampe = X; },
        gitter: (p) => { p.tpGitter.advarsler = X; },
    })) test(navn, () => { const p = ok(); ret(p); assert.match(validerProjekt(p) || '', /uventet format/); });
});

describe('P8: Swiss-runder, når nogle baner er spærret', () => {
    const swiss = (spaerret) => {
        let p = nytProjekt(model([{ id: 'U11 B', aargang: 'U11', raekke: 'B', kategorier: [{ kat: 'HS', type: 'single', spillere: enkelt('b', 12) }] }], [A]));
        p = opdaterDag(p, A, { baner: 6, start: '09:00', slut: '18:00', foerSkoledag: false, spaerret });
        return saetForm(p, 'U11 B HS', { formValg: 'swiss', swissRunder: 4 });
    };
    test('spændet følger de ledige baner fra rundens start', () => {
        const dag = { dato: A, start: '09:00', slut: '18:00', baner: 6, spaerret: [{ fra: '09:00', til: '12:00', baner: 3 }] };
        assert.equal(swissSpaend(6, false, dag, 9 * 60, 30), 30);
        assert.equal(swissSpaend(6, false, dag, 12 * 60, 30), 0);
        assert.equal(swissSpaend(6, false, { ...dag, spaerret: [] }, 9 * 60, 30), 0);
        const lukket = { ...dag, spaerret: [{ fra: '09:00', til: '10:00', baner: 3 }, { fra: '09:30', til: '12:00', baner: 6 }] };
        assert.equal(swissSpaend(6, false, lukket, 9 * 60, 30), 0, 'ikke hen over en pause uden baner');
    });
    test('halvdelen af banerne spærret hele dagen: programmet går op, og løseren får samme regel', () => {
        const p = swiss([{ fra: '09:00', til: '18:00', baner: 3 }]);
        const f = lavForslag(p);
        assert.equal(f.brud.length + f.ikkePlaceret.length, 0);
        assert.equal(tjekPlan(anvendForslag(p, f)).antal.fejl, 0);
        const g = bygProblem(p).swissSamlet[0];
        assert.equal(g.spaend, 0);
        assert.ok(g.spaendFra.length && g.spaendFra.every(([, s]) => s === 30));
    });
    test('uden spærringer er reglen som før', () => {
        assert.ok(bygProblem(swiss([])).swissSamlet.every((g) => g.spaend === 0 && !g.spaendFra));
    });
});

describe('P9: et grønt felt giver aldrig en ny fejl i Tjek', () => {
    test('rækkens max varighed', () => {
        let p = saetForm(nytProjekt(model(raekker())), 'U11 D HS', { formValg: 'pulje' });
        p = opdaterRaekke(p, 'U11 D', { maxHaltidMin: 120 });
        const [a, b] = p.kampe;
        p = flytKamp(p, a.id, A, '09:00');
        const v = vurderSlots(p, lavRegelmodel(p), [b.id], p.opsaetning.dage[0]);
        assert.equal(v.get('14:00').niveau, 'fejl');
        assert.match(v.get('14:00').grunde.join(), /max varighed/);
    });
    test('alle kampe i et helt program, alle felter', () => {
        let p = nytProjekt(model([
            { id: 'U11 B', aargang: 'U11', raekke: 'B', kategorier: [{ kat: 'HS', type: 'single', spillere: enkelt('b', 8) }] },
            { id: 'U13 C', aargang: 'U13', raekke: 'C', kategorier: [{ kat: 'HS', type: 'single', spillere: enkelt('c', 8) }] },
        ]));
        p = saetForm(saetForm(p, 'U11 B HS', { formValg: 'swiss' }), 'U13 C HS', { formValg: 'pulje-cup' });
        p = anvendForslag(p, lavForslag(p));
        const M = lavRegelmodel(p), dag = p.opsaetning.dage[0];
        let groenne = 0;
        for (const k of p.kampe) {
            const ids = k.fase === 'swiss' ? p.kampe.filter((x) => x.fase === 'swiss' && x.runde === k.runde).map((x) => x.id) : [k.id];
            const uden = { ...p, plan: { ...p.plan } };
            for (const id of ids) delete uden.plan[id];
            const foer = tjekPlan(uden).antal.fejl;
            for (const [slot, { niveau }] of vurderSlots(p, M, ids, dag)) {
                if (niveau !== 'ok') continue;
                groenne += 1;
                assert.ok(tjekPlan(ids.reduce((q, id) => flytKamp(q, id, A, slot), p)).antal.fejl <= foer, `${k.navn} ${slot}`);
            }
        }
        assert.ok(groenne > 10 && slotsForDag(dag, 30).length > 10);
    });
});

describe('P10: "går op" kræver kampe, tider og et rent Tjek', () => {
    const kp = (projekt, ekstra = {}) => ({ projekt, foer: projekt, valg: null, beslutninger: { kort: [], brud: 0 }, udfoert: [], beholdt: [], ...ekstra });
    const titel = (p, valg = {}, ekstra = {}) => kampprogramPanel(kp(p, ekstra), [], p, valg).match(/<h3>(.*?)<\/h3>/s)[1];
    test('ingen kampe, kampe uden tid, fejl i Tjek og en løser, der ikke svarede', () => {
        const tom = nytProjekt(model(raekker()));
        assert.match(titel(tom), /ingen kampe/);
        const p = saetForm(tom, 'U11 D HS', { formValg: 'pulje' });
        assert.match(titel(p), /6 kampe mangler tid/);
        const fuld = anvendForslag(p, lavForslag(p));
        assert.match(titel(fuld), /✓<\/span> Kampprogrammet går op$/);
        assert.match(titel(fuld, { fejl: 2 }), /2 fejl i Tjek/);
        assert.match(titel(fuld, {}, { loeserFejl: true }), /løseren svarede ikke/);
    });
});
