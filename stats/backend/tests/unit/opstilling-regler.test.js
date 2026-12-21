/**
 * Regler og Auto for holdopstilling (opstilling/frontend/opstilling-regler.js).
 * Tallene i skema 1 er fra Fælles reglement for ungdomsholdturneringen 2026/27.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../../../opstilling/frontend/opstilling-regler');

const sp = (id, navn, niveau, single, double, ekstra = {}) =>
    ({ id: String(id), navn, niveau, single, double, alder: 'U13', bogstav: 'A', koen: 'M', kampe: 0, ...ekstra });

function ctx(format, spillere, ekstra = {}) {
    return {
        format, alder: 'U13', bogstav: 'A', pigehold: false, holdMax: 6400, bedsteMax: 1900,
        spillere: Object.fromEntries(spillere.map((s) => [s.id, s])), ...ekstra
    };
}

const FIRE = [sp(1, 'Anna', 1800, 1850, 1700), sp(2, 'Bo', 1600, 1650, 1600), sp(3, 'Carl', 1500, 1500, 1550), sp(4, 'Dan', 1400, 1400, 1450)];
const fejl = (r) => r.fund.filter((f) => f.niveau === 'fejl').map((f) => f.tekst);
const advarsler = (r) => r.fund.filter((f) => f.niveau === 'advarsel').map((f) => f.tekst);

// ── Rækkenavne ───────────────────────────────────────────────────────────────

test('laesRaekke: rækkenavne fra badmintonplayer.dk', () => {
    assert.deepEqual(
        (({ alder, type, bogstav, holdMax, bedsteMax, understoettet }) => ({ alder, type, bogstav, holdMax, bedsteMax, understoettet }))(
            R.laesRaekke('U13 A, 6400 (4 spillere) BD Pulje 1', 'U13')),
        { alder: 'U13', type: '4spillere', bogstav: 'A', holdMax: 6400, bedsteMax: 1900, understoettet: true });

    const u9 = R.laesRaekke('U09 D 3300 (3 spillere) BD Pulje 1', 'U09');
    assert.equal(u9.alder, 'U9'); assert.equal(u9.type, '3spillere'); assert.equal(u9.bedsteMax, 1100);

    const dx = R.laesRaekke('U9 Dx, 3000 (3 spillere) BD Pulje 1', 'U09');
    assert.equal(dx.bogstav, 'Dx'); assert.equal(dx.bedsteMax, 1000);

    const piger = R.laesRaekke('U13 D, 4400 (4 piger) BD Pulje 1', 'U13');
    assert.equal(piger.type, '4piger'); assert.equal(piger.pigehold, true); assert.equal(piger.bedsteMax, 1150);

    const u15 = R.laesRaekke('U15 A, 7200 (4 spillere) Pulje 1', 'U15');
    assert.equal(u15.holdMax, 7200); assert.equal(u15.bedsteMax, 2100);

    const toPlusTo = R.laesRaekke('U15 UGE 38 - U15 M, 7800 (2+2) Pulje 1', 'U15');
    assert.equal(toPlusTo.type, '2+2'); assert.equal(toPlusTo.understoettet, true);
    assert.equal(toPlusTo.holdMax, 7800); assert.equal(toPlusTo.drengMax, 2200); assert.equal(toPlusTo.pigeMax, 1800);

    // 4+3 og U11 4+2: tallet i navnet gælder kun holdfællesskaber (§ 9 stk. 3 d-e)
    const firePlusTre = R.laesRaekke('U15 (4+3) - maks. 14000 p. holdfællesskab Pulje 1', 'U15');
    assert.equal(firePlusTre.type, '4+3'); assert.equal(firePlusTre.holdMax, null);
    assert.equal(R.laesRaekke('U11 (4+2) Pulje 1', 'U11').holdMax, null);
    const m = R.laesRaekke('U17/U19 M, 14000 (4+2) Pulje 1', 'U17/U19');
    assert.equal(m.holdMax, 14000); assert.equal(m.drengMax, 2900); assert.equal(m.pigeMax, 2400);

    assert.equal(R.laesRaekke('U17/U19 C-D, 5500 (4 spillere)', 'U17/U19').bedsteMax, 1550);
});

test('formatFor og seddelOrden', () => {
    assert.equal(R.formatFor('4spillere', 4), '4spillere8');
    assert.equal(R.formatFor('4piger', 2), '4spillere');
    assert.equal(R.formatFor('3spillere', 1), 'u9_3spillere');
    assert.equal(R.formatFor('2+2', 3), '2plus2');
    assert.equal(R.formatFor('4+3', 3, 'U15'), '4plus3');
    assert.equal(R.formatFor('4+2', 3, 'U17/U19'), '4plus2');
    assert.equal(R.formatFor('4+2', 3, 'U11'), '4plus2_u11');
    assert.equal(R.formatFor('ukendt', 3), null);
    assert.deepEqual(R.pladsListe('2plus2').map((x) => x.kat + x.nr), ['MD1', 'MD2', 'DS1', 'DS2', 'HS1', 'HS2', 'DD1', 'HD1']);
    assert.equal(R.pladsListe('4plus2').length, 8);
    assert.equal(R.pladsListe('4plus2_u11').length, 11);
    assert.equal(R.pladsListe('4plus3').length, 9);
    assert.deepEqual(R.pladsListe('4spillere').map((x) => x.navn), ['1. single', '2. single', '3. single', '4. single', '1. double', '2. double']);
    assert.deepEqual(R.seddelOrden('4spillere8').map((x) => x.type + x.nr), ['D1', 'D4', 'D2', 'D3', 'S1', 'S2', 'S3', 'S4']);
    assert.deepEqual(R.seddelOrden('4spillere').map((x) => x.type + x.nr), ['S1', 'S2', 'S3', 'S4', 'D1', 'D2']);
    assert.deepEqual(R.seddelOrden('u9_3spillere').map((x) => x.type + x.nr), ['S1', 'S2', 'S3', 'S4', 'D1']);
});

// ── § 9: pointlofter ─────────────────────────────────────────────────────────

test('§ 9: lovligt hold lige på loftet', () => {
    const c = ctx('4spillere', FIRE, { holdMax: 6300 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c);
    assert.equal(r.sum, 6300);
    assert.deepEqual(fejl(r), []);
    assert.equal(r.lovlig, true);
});

test('§ 9: holdets sum over loftet er en fejl', () => {
    const c = ctx('4spillere', FIRE, { holdMax: 6200 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c);
    assert.equal(fejl(r).length, 1);
    assert.match(fejl(r)[0], /6300.*loftet er 6200.*§ 9/);
});

test('§ 9: bedste spiller over loftet er en fejl', () => {
    const c = ctx('4spillere', FIRE, { bedsteMax: 1750 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c);
    assert.match(fejl(r).join(' '), /Anna \(1800\).*1750/);
});

test('§ 9 stk. 2 a: kun de 4 bedste tæller, når der er flere spillere', () => {
    const seks = FIRE.concat([sp(5, 'Eva', 900, 900, 900), sp(6, 'Finn', 800, 800, 800)]);
    const c = ctx('4spillere', seks, { holdMax: 6300 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '5'], ['2', '6']] }, c);
    assert.equal(r.sum, 6300);
    assert.equal(r.antal, 6);
    assert.deepEqual(fejl(r), []);
});

test('§ 22 stk. 1 e: en manglende spiller tæller 20 % af holdets loft', () => {
    const c = ctx('4spillere', FIRE);   // loft 6400 → 1280 pr. manglende
    const r = R.tjek({ singler: ['1', '2', '3', null], doubler: [['1', '2'], [null, null]] }, c);
    assert.equal(r.sum, 1800 + 1600 + 1500 + 1280);
    assert.deepEqual(fejl(r), []);
    assert.match(r.fund.find((f) => f.niveau === 'info').tekst, /3 spillere: 2 kampe tabes/);
});

test('§ 9 stk. 1 a: C-række over pointloftet kan stilles efter bogstav (advarsel)', () => {
    const c = ctx('4spillere', FIRE.map((s) => ({ ...s, bogstav: 'C' })), { bogstav: 'C', holdMax: 5100, bedsteMax: 1450 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c);
    assert.deepEqual(fejl(r), []);
    assert.match(advarsler(r).join(' '), /bogstav/);
});

test('§ 9: U9 3 spillere tæller de 3 bedste', () => {
    const u9 = [sp(1, 'A', 1000, 1000, 1000, { alder: 'U9' }), sp(2, 'B', 1000, 900, 900, { alder: 'U9' }),
        sp(3, 'C', 1000, 800, 800, { alder: 'U9' }), sp(4, 'D', 900, 700, 700, { alder: 'U9' })];
    const c = ctx('u9_3spillere', u9, { alder: 'U9', bogstav: 'D', holdMax: 3300, bedsteMax: 1100 });
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2']] }, c);
    assert.equal(r.sum, 3000);
    assert.deepEqual(fejl(r), []);
});

// ── § 8: aldersgrupper ───────────────────────────────────────────────────────

test('§ 8: én ældre spiller er lovligt, to er en fejl', () => {
    const en = FIRE.map((s, i) => (i === 0 ? { ...s, alder: 'U15' } : s));
    assert.deepEqual(fejl(R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', en))), []);
    const to = FIRE.map((s, i) => (i < 2 ? { ...s, alder: 'U15' } : s));
    assert.match(fejl(R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', to))).join(' '), /højst deltage 1 \(§ 8 stk. 2\)/);
});

test('§ 8: to aldersgrupper over er for gammel; U9 tillader ingen ældre', () => {
    const gammel = FIRE.map((s, i) => (i === 0 ? { ...s, alder: 'U17' } : s));
    assert.match(fejl(R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', gammel))).join(' '), /for gammel/);

    const u9 = [sp(1, 'A', 900, 900, 900, { alder: 'U11' }), sp(2, 'B', 900, 800, 800, { alder: 'U9' }), sp(3, 'C', 900, 700, 700, { alder: 'U9' })];
    const c = ctx('u9_3spillere', u9, { alder: 'U9', bogstav: 'D', holdMax: 3300, bedsteMax: 1100 });
    assert.match(fejl(R.tjek({ singler: ['1', '2', '3', '3'], doubler: [['1', '2']] }, c)).join(' '), /§ 8 stk. 3 c/);
});

test('§ 8: U17 og U19 er begge egen aldersgruppe på et U17/U19-hold', () => {
    const blandet = FIRE.map((s, i) => ({ ...s, alder: i < 2 ? 'U19' : 'U17' }));
    const c = ctx('4spillere', blandet, { alder: 'U17/U19', holdMax: 8200, bedsteMax: 2400 });
    assert.deepEqual(fejl(R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c)), []);
});

// ── § 15: styrkeorden ────────────────────────────────────────────────────────

test('§ 15 stk. 2: singler i forkert pointorden er en fejl i A-rækken', () => {
    const r = R.tjek({ singler: ['2', '1', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', FIRE));
    assert.equal(fejl(r).length, 1);
    assert.match(fejl(r)[0], /2\. single \(Anna, 1850\).*1\. single \(Bo, 1650\).*§ 15 stk. 2/);
});

test('§ 15 stk. 4: i C-rækken er forkert orden kun en advarsel', () => {
    const c = ctx('4spillere', FIRE, { bogstav: 'C', holdMax: 9999, bedsteMax: 9999 });
    const r = R.tjek({ singler: ['2', '1', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, c);
    assert.deepEqual(fejl(r), []);
    assert.match(advarsler(r).join(' '), /§ 15 stk. 4/);
});

test('§ 15 stk. 3 a: en pige må placeres efter vurderet styrke — to piger indbyrdes ikke', () => {
    const medPige = FIRE.map((s, i) => (i === 0 ? { ...s, koen: 'K' } : s));
    const r = R.tjek({ singler: ['2', '1', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', medPige));
    assert.deepEqual(fejl(r), []);
    assert.match(advarsler(r).join(' '), /§ 15 stk. 3 a/);

    const toPiger = FIRE.map((s, i) => (i < 2 ? { ...s, koen: 'K' } : s));
    assert.equal(fejl(R.tjek({ singler: ['2', '1', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', toPiger))).length, 1);
});

test('§ 15 stk. 2 b: doubler efter parrets sum', () => {
    // 1+2 = 3300, 3+4 = 3000 → omvendt rækkefølge er en fejl
    const r = R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['3', '4'], ['1', '2']] }, ctx('4spillere', FIRE));
    assert.match(fejl(r).join(' '), /2\. double \(3300 point\) er stærkere end 1\. double \(3000 point\)/);
});

test('§ 15 stk. 9: 8 kampe — lovlig opstilling og de typiske fejl', () => {
    const c = ctx('4spillere8', FIRE);
    // Runde 1: 1+2 (3300) og 3+4 (3000). Runde 2: 1+3 (3250) og 2+4 (3050).
    const ok = { singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['1', '3'], ['2', '4'], ['3', '4']] };
    assert.deepEqual(fejl(R.tjek(ok, c)), []);

    // 4. double med en spiller fra 1. double
    const fire = { singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['1', '3'], ['2', '4'], ['2', '3']] };
    assert.match(fejl(R.tjek(fire, c)).join(' '), /4\. double skal bestå af to spillere, som ikke spiller 1\. double/);

    // 2. double er samme par som 1. double
    const samme = { singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['1', '2'], ['3', '4'], ['3', '4']] };
    assert.ok(fejl(R.tjek(samme, c)).length > 0);

    // 2. double stærkere end 1. double
    const svag = { singler: ['1', '2', '3', '4'], doubler: [['1', '4'], ['1', '2'], ['3', '4'], ['2', '3']] };
    assert.match(fejl(R.tjek(svag, c)).join(' '), /2\. double \(3300 point\) er stærkere end 1\. double/);
});

test('§ 7: for mange kampe til samme spiller (fra holdkamp-formater)', () => {
    const r = R.tjek({ singler: ['1', '1', '3', '4'], doubler: [['1', '2'], ['3', '4']] }, ctx('4spillere', FIRE));
    assert.match(fejl(r).join(' '), /Anna spiller 2 singler — højst 1/);
});

test('§ 22: tom plads over en udfyldt er en fejl; halv double er en fejl', () => {
    const c = ctx('4spillere', FIRE);
    assert.match(fejl(R.tjek({ singler: ['1', null, '3', null], doubler: [['1', '3'], [null, null]] }, c)).join(' '), /tom plads i singlerne/);
    assert.match(fejl(R.tjek({ singler: ['1', '2', '3', '4'], doubler: [['1', null], ['3', '4']] }, c)).join(' '), /1\. double mangler en makker/);
});

test('§ 15 stk. 8: U9 — to singler kræver 4. single, og 4. single er fritaget for orden', () => {
    const u9 = [sp(1, 'A', 1000, 1000, 1000, { alder: 'U9' }), sp(2, 'B', 900, 900, 900, { alder: 'U9' }), sp(3, 'C', 800, 800, 800, { alder: 'U9' })];
    const c = ctx('u9_3spillere', u9, { alder: 'U9', bogstav: 'C-D', holdMax: 3400, bedsteMax: 1200 });
    // A spiller 1. og 4. single, B+C double: lovligt selvom A har flest point i 4. single
    assert.deepEqual(fejl(R.tjek({ singler: ['1', '2', '3', '1'], doubler: [['2', '3']] }, c)), []);
    // A spiller 1. og 2. single: fejl
    assert.match(fejl(R.tjek({ singler: ['1', '1', '2', '3'], doubler: [['2', '3']] }, c)).join(' '), /skal derfor spille 4\. single/);
});

test('tom opstilling giver ingen bemærkninger om rækkefølge', () => {
    const r = R.tjek(R.tomOpstilling('4spillere8'), ctx('4spillere8', FIRE));
    assert.deepEqual(r.fund, []);
    assert.equal(R.tomOpstilling('4spillere8').doubler.length, 4);
});

// ── Auto ─────────────────────────────────────────────────────────────────────

function alleLovlige(res, c) {
    assert.ok(res.forslag.length > 0, res.grund || 'ingen forslag');
    for (const f of res.forslag) {
        const t = R.tjek(f.ops, c);
        assert.deepEqual(fejl(t), [], `${f.titel}: ${JSON.stringify(f.ops)}`);
    }
}

test('Auto 6 kampe: 4 spillere giver singler i pointorden og stærkeste double først', () => {
    const c = ctx('4spillere', FIRE);
    const res = R.auto(c, { tilraadighed: ['4', '3', '2', '1'], antal: 4 });
    alleLovlige(res, c);
    const f = res.forslag[0];
    assert.deepEqual(f.ops.singler, ['1', '2', '3', '4']);
    assert.deepEqual(f.ops.doubler.map((p) => p.slice().sort()), [['1', '2'], ['3', '4']]);
});

test('Auto 8 kampe: lovligt forslag med 4 spillere', () => {
    const c = ctx('4spillere8', FIRE);
    const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4'], antal: 4 });
    alleLovlige(res, c);
    for (const f of res.forslag) {
        assert.equal(f.ops.doubler.length, 4);
        assert.ok(f.ops.doubler.every((p) => p[0] && p[1]));
    }
});

test('Auto: "Mest ligelig" vælger dem med færrest kampe, "Stærkest" de bedste', () => {
    const seks = [
        sp(1, 'Anna', 1500, 1600, 1600, { kampe: 6 }), sp(2, 'Bo', 1450, 1550, 1550, { kampe: 6 }),
        sp(3, 'Carl', 1400, 1500, 1500, { kampe: 5 }), sp(4, 'Dan', 1350, 1450, 1450, { kampe: 5 }),
        sp(5, 'Eva', 1300, 1400, 1400, { kampe: 1 }), sp(6, 'Finn', 1250, 1350, 1350, { kampe: 0 })
    ];
    const c = ctx('4spillere', seks);
    const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4', '5', '6'], antal: 4 });
    alleLovlige(res, c);
    const find = (type) => res.forslag.find((f) => f.typer.includes(type));
    assert.deepEqual(find('staerkest').spillere.slice().sort(), ['1', '2', '3', '4']);
    assert.deepEqual(find('ligelig').spillere.slice().sort(), ['3', '4', '5', '6']);
    assert.ok(find('balanceret'));
});

test('Auto: vælger et hold under loftet, selv om de bedste tilsammen er over', () => {
    const fem = FIRE.concat([sp(5, 'Eva', 1000, 1000, 1000)]);
    const c = ctx('4spillere', fem, { holdMax: 6000 });   // 1+2+3+4 = 6300 er for meget
    const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4', '5'], antal: 4 });
    alleLovlige(res, c);
    for (const f of res.forslag) assert.ok(f.spillere.includes('5'));
});

test('Auto: forklarer hvorfor, når intet hold er lovligt', () => {
    const c = ctx('4spillere', FIRE, { holdMax: 5000 });
    const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4'], antal: 4 });
    assert.equal(res.forslag.length, 0);
    assert.match(res.grund, /loftet er 5000/);
});

test('Auto med flere end 4: alle valgte spiller mindst én kamp', () => {
    const seks = FIRE.concat([sp(5, 'Eva', 1300, 1300, 1300), sp(6, 'Finn', 1200, 1200, 1200)]);
    for (const format of ['4spillere', '4spillere8']) {
        const c = ctx(format, seks, { holdMax: 9999 });
        const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4', '5', '6'], antal: 6 });
        alleLovlige(res, c);
        for (const f of res.forslag) assert.equal(R.brugte(f.ops).length, 6, `${format} ${f.titel}`);
    }
});

test('Auto ved afbud: 3 spillere taber de laveste kampe (§ 22)', () => {
    const tre = FIRE.slice(0, 3);
    const c6 = ctx('4spillere', tre);
    const r6 = R.auto(c6, { tilraadighed: ['1', '2', '3'] });
    alleLovlige(r6, c6);
    assert.equal(r6.forslag[0].ops.singler[3], null);
    assert.deepEqual(r6.forslag[0].ops.doubler[1], [null, null]);

    const c8 = ctx('4spillere8', tre);
    const r8 = R.auto(c8, { tilraadighed: ['1', '2', '3'] });
    alleLovlige(r8, c8);
    assert.deepEqual(r8.forslag[0].ops.doubler.slice(2), [[null, null], [null, null]]);

    const to = FIRE.slice(0, 2);
    const c2 = ctx('4spillere8', to);
    const r2 = R.auto(c2, { tilraadighed: ['1', '2'] });
    alleLovlige(r2, c2);   // samme par i 1. og 2. double er tilladt (§ 22 stk. 1 i)
});

test('Auto U9: 3 spillere — én spiller to singler og står i 4. single', () => {
    const u9 = [sp(1, 'A', 1000, 1000, 1000, { alder: 'U9' }), sp(2, 'B', 900, 900, 900, { alder: 'U9' }), sp(3, 'C', 800, 800, 800, { alder: 'U9' })];
    const c = ctx('u9_3spillere', u9, { alder: 'U9', bogstav: 'C-D', holdMax: 3400, bedsteMax: 1200 });
    const res = R.auto(c, { tilraadighed: ['1', '2', '3'] });
    alleLovlige(res, c);
    const o = res.forslag[0].ops;
    assert.ok(o.singler.slice(0, 3).includes(o.singler[3]));
    assert.ok(!o.doubler[0].includes(o.singler[3]));
});

test('Auto 8 kampe med 8 spillere bliver færdig og er lovlig', () => {
    const otte = Array.from({ length: 8 }, (_, i) => sp(i + 1, `S${i + 1}`, 1500 - i * 50, 1600 - i * 40, 1550 - i * 45));
    const c = ctx('4spillere8', otte, { holdMax: 9999 });
    const start = Date.now();
    const res = R.auto(c, { tilraadighed: otte.map((s) => s.id), antal: 8 });
    alleLovlige(res, c);
    assert.ok(Date.now() - start < 15000, `tog ${Date.now() - start} ms`);
});

test('Auto: et hold under pointloftet går forud for et, der kun er lovligt efter bogstav', () => {
    const fem = FIRE.concat([sp(5, 'Eva', 900, 900, 900)]).map((s) => ({ ...s, bogstav: 'C' }));
    const c = ctx('4spillere', fem, { bogstav: 'C', holdMax: 6000, bedsteMax: 1900 });   // 1+2+3+4 = 6300
    const res = R.auto(c, { tilraadighed: ['1', '2', '3', '4', '5'], antal: 4 });
    alleLovlige(res, c);
    for (const f of res.forslag) assert.ok(f.spillere.includes('5'), f.titel);
});

// ── Blandede formater: 2+2, 4+2 og 4+3 ───────────────────────────────────────

const bl = (id, navn, koen, niveau, single, double, mix, ekstra = {}) =>
    ({ id: String(id), navn, koen, niveau, single, double, mix, alder: 'U15', bogstav: 'A', kampe: 0, ...ekstra });
// Drenge 1-…, piger 11-…; faldende styrke
const drenge = (n, ekstra) => Array.from({ length: n }, (_, i) => bl(i + 1, `Dreng${i + 1}`, 'M', 1700 - i * 60, 1750 - i * 70, 1700 - i * 50, 1650 - i * 40, ekstra));
const piger = (n, ekstra) => Array.from({ length: n }, (_, i) => bl(i + 11, `Pige${i + 1}`, 'K', 1500 - i * 60, 1550 - i * 70, 1500 - i * 50, 1450 - i * 40, ekstra));
const bctx = (format, spillere, ekstra = {}) => ({
    format, alder: 'U15', bogstav: 'A', holdMax: 6800, drengMax: 2000, pigeMax: 1700,
    spillere: Object.fromEntries(spillere.map((s) => [s.id, s])), ...ekstra
});
// 2+2 med 2 drenge og 2 piger: MD, MD, DS, DS, HS, HS, DD, HD
const TOTO = { pladser: [['1', '11'], ['2', '12'], ['11'], ['12'], ['1'], ['2'], ['11', '12'], ['1', '2']] };

test('2+2: fuldt hold på 2 drenge og 2 piger er lovligt', () => {
    const c = bctx('2plus2', drenge(2).concat(piger(2)));
    const r = R.tjek(TOTO, c);
    assert.deepEqual(fejl(r), []);
    assert.equal(r.sum, 1700 + 1640 + 1500 + 1440);
    assert.equal(r.bedsteDreng, 1700); assert.equal(r.bedstePige, 1500);
    assert.equal(r.tomme, 0);
});

test('2+2: dreng på pigeplads og omvendt er en fejl', () => {
    const c = bctx('2plus2', drenge(2).concat(piger(2)));
    const o = JSON.parse(JSON.stringify(TOTO));
    o.pladser[2] = ['1'];   // dreng i damesingle
    assert.ok(fejl(R.tjek(o, c)).some((t) => /pladsen er til en pige/.test(t)));
    o.pladser[2] = ['11']; o.pladser[0] = ['11', '1'];   // byttet om i mix
    assert.ok(fejl(R.tjek(o, c)).some((t) => /pladsen er til en dreng/.test(t)));
});

test('2+2: højst 1 kamp i hver kategori og rigtig styrkeorden', () => {
    const c = bctx('2plus2', drenge(2).concat(piger(2)));
    const o = JSON.parse(JSON.stringify(TOTO));
    o.pladser[1] = ['1', '12'];   // Dreng1 i to mixdoubler
    assert.ok(fejl(R.tjek(o, c)).some((t) => /Dreng1.*kun 1 i hver kategori/.test(t)));
    const o2 = JSON.parse(JSON.stringify(TOTO));
    o2.pladser[4] = ['2']; o2.pladser[5] = ['1'];   // svageste dreng i 1. HS
    assert.ok(fejl(R.tjek(o2, c)).some((t) => /2\. HS.*stærkere end 1\. HS/.test(t)));
    assert.ok(advarsler(R.tjek(o2, { ...c, bogstav: 'C' })).some((t) => /§ 15 stk\. 4/.test(t)));
});

test('2+2: pointlofter fra skema 1A — holdet og bedste dreng/pige', () => {
    const sp2 = drenge(2).concat(piger(2));
    assert.ok(fejl(R.tjek(TOTO, bctx('2plus2', sp2, { holdMax: 6000 }))).some((t) => /loftet er 6000/.test(t)));
    assert.ok(fejl(R.tjek(TOTO, bctx('2plus2', sp2, { drengMax: 1650 }))).some((t) => /Dreng1 \(1700\).*bedste dreng/.test(t)));
    assert.ok(fejl(R.tjek(TOTO, bctx('2plus2', sp2, { pigeMax: 1450 }))).some((t) => /Pige1 \(1500\).*bedste pige/.test(t)));
    // Kun de 2 bedste drenge og 2 bedste piger tæller (§ 9 stk. 2 c)
    const fem = drenge(3).concat(piger(2));
    const o = JSON.parse(JSON.stringify(TOTO)); o.pladser[5] = ['3'];
    assert.equal(R.tjek(o, bctx('2plus2', fem)).sum, 1700 + 1640 + 1500 + 1440);
});

test('2+2: mangler en pige — de laveste kampe tabes, og 20 % lægges til', () => {
    const c = bctx('2plus2', drenge(2).concat(piger(1)));
    const o = { pladser: [['1', '11'], [null, null], ['11'], [null], ['1'], ['2'], [null, null], ['1', '2']] };
    const r = R.tjek(o, c);
    assert.deepEqual(fejl(r), []);
    assert.equal(r.tomme, 3);
    assert.equal(r.sum, 1700 + 1640 + 1500 + 0.2 * 6800);
    o.pladser[2] = [null]; o.pladser[3] = ['11'];   // tom 1. DS over udfyldt 2. DS
    assert.ok(fejl(R.tjek(o, c)).some((t) => /§ 22/.test(t)));
});

test('4+2 U17/U19: to kampe kræver en ren double', () => {
    const sp4 = drenge(4, { alder: 'U17' }).concat(piger(2, { alder: 'U17' }));
    const c = bctx('4plus2', sp4, { alder: 'U17/U19', bogstav: 'M', holdMax: 14000, drengMax: 2900, pigeMax: 2400 });
    // MD, DS, HS, HS, HS, DD, HD, HD
    const ok = { pladser: [['4', '12'], ['11'], ['1'], ['2'], ['3'], ['11', '12'], ['1', '2'], ['3', '4']] };
    assert.deepEqual(fejl(R.tjek(ok, c)), []);
    const galt = { pladser: [['1', '12'], ['11'], ['1'], ['2'], ['3'], ['11', '12'], ['2', '3'], [null, null]] };
    assert.ok(fejl(R.tjek(galt, c)).some((t) => /Dreng1.*ren double/.test(t)));
    const tre = { pladser: [['4', '12'], ['11'], ['1'], ['2'], ['3'], ['11', '12'], ['1', '2'], ['3', '4']] };
    tre.pladser[1] = ['12'];   // Pige2: MD + DS + DD = 3 kampe
    assert.ok(fejl(R.tjek(tre, c)).some((t) => /Pige2.*højst 2 kampe/.test(t)));
});

test('4+3 og U11 4+2: ingen ældre spillere og intet pointloft', () => {
    const sp7 = drenge(4).concat(piger(3));
    sp7[0].alder = 'U17';
    const c = bctx('4plus3', sp7, { holdMax: null, drengMax: null, pigeMax: null });
    const o = { pladser: [['1', '11'], [null, null], [null], [null], [null], [null], [null, null], [null, null], [null, null]] };
    // Én aldersgruppe over på ranglisten kan være en aldersoprykket spiller (§ 8 stk. 3 e) → skal tjekkes
    assert.deepEqual(fejl(R.tjek(o, c)), []);
    assert.ok(advarsler(R.tjek(o, c)).some((t) => /§ 8 stk\. 3 a.*aldersoprykket/.test(t)));
    sp7[0].alder = 'U19';   // to grupper over kan ikke forklares med oprykning
    assert.ok(fejl(R.tjek(o, c)).some((t) => /§ 8 stk\. 3 a/.test(t)));
    sp7[0].alder = 'U15';
    assert.deepEqual(fejl(R.tjek(o, c)), []);
    // 4+3: højst 5 drenge
    const seks = bctx('4plus3', drenge(6).concat(piger(3)), { holdMax: null });
    assert.ok(fejl(R.tjekHold(['1', '2', '3', '4', '5', '6', '11'], seks)).some((t) => /højst have 5 drenge/.test(t)));
});

test('U11 4+2: åbne singler og doubler må spilles af begge køn; én DS/single og én DD/double', () => {
    const sp6 = drenge(4, { alder: 'U11' }).concat(piger(2, { alder: 'U11' }));
    const c = bctx('4plus2_u11', sp6, { alder: 'U11', holdMax: null, drengMax: null, pigeMax: null });
    // MD, MD, DS, DS, S×4, DD, D, D
    const o = { pladser: [['1', '11'], ['2', '12'], ['11'], ['12'], ['1'], ['2'], ['3'], ['4'], ['11', '12'], ['1', '2'], ['3', '4']] };
    assert.deepEqual(fejl(R.tjek(o, c)), []);
    o.pladser[7] = ['11'];   // Pige1 i både DS og åben single
    assert.ok(fejl(R.tjek(o, c)).some((t) => /Pige1.*DS\/single/.test(t)));
});

test('Auto blandet: alle formater giver lovlige forslag med fuldt hold', () => {
    const sager = [
        ['2plus2', 2, 2, 'U15', {}], ['2plus2', 4, 4, 'U15', { holdMax: 9999 }],
        ['4plus3', 4, 3, 'U15', { holdMax: null }], ['4plus3', 5, 4, 'U15', { holdMax: null }],
        ['4plus2', 4, 2, 'U17', { alder: 'U17/U19', holdMax: 14000, drengMax: 2900, pigeMax: 2400 }],
        ['4plus2', 8, 4, 'U17', { alder: 'U17/U19', holdMax: 14000, drengMax: 2900, pigeMax: 2400 }],
        ['4plus2_u11', 4, 2, 'U11', { alder: 'U11', holdMax: null }], ['4plus2_u11', 6, 4, 'U11', { alder: 'U11', holdMax: null }]
    ];
    for (const [format, m, k, alder, ekstra] of sager) {
        const spl = drenge(m, { alder }).concat(piger(k, { alder }));
        const c = bctx(format, spl, ekstra);
        const start = Date.now();
        const res = R.auto(c, { tilraadighed: spl.map((s) => s.id) });
        assert.ok(Date.now() - start < 10000, `${format} tog ${Date.now() - start} ms`);
        assert.ok(res.forslag.length >= 1, `${format} ${m}+${k}: ${res.grund}`);
        for (const f of res.forslag) {
            const t = R.tjek(f.ops, c);
            assert.deepEqual(fejl(t), [], `${format} ${m}+${k} ${f.titel}`);
            assert.equal(t.tomme, 0, `${format} ${m}+${k} ${f.titel}`);
        }
        // "Alle spiller" bruger hele truppen
        const alleMed = res.forslag.find((f) => f.typer.includes('ligelig'));
        assert.equal(alleMed.spillere.length, m + k, `${format} ${m}+${k}`);
    }
});

test('Auto blandet: ukendt køn, for mange drenge og manglende spillere', () => {
    const spl = drenge(2).concat(piger(2));
    spl[0].koen = null;
    assert.match(R.auto(bctx('2plus2', spl), { tilraadighed: spl.map((s) => s.id) }).grund, /Vælg Pige eller Dreng for Dreng1/);
    const mange = drenge(5).concat(piger(2));
    assert.match(R.auto(bctx('2plus2', mange), { tilraadighed: mange.map((s) => s.id) }).grund, /højst have 4/);
    // 2 drenge + 1 pige: de laveste pigekampe står tomme
    const tre = drenge(2).concat(piger(1));
    const c = bctx('2plus2', tre);
    const res = R.auto(c, { tilraadighed: tre.map((s) => s.id) });
    assert.equal(res.forslag.length, 1);
    assert.deepEqual(res.forslag[0].ops.pladser, [['1', '11'], [null, null], ['11'], [null], ['1'], ['2'], [null, null], ['1', '2']]);
});

test('Auto blandet: holder holdet under pointloftet ved at lade en spiller sidde over', () => {
    // De 2 bedste drenge + 2 bedste piger = 6280 > 6200, men uden Dreng1 går det
    const spl = drenge(3).concat(piger(2));
    const c = bctx('2plus2', spl, { holdMax: 6200 });
    const res = R.auto(c, { tilraadighed: spl.map((s) => s.id) });
    assert.ok(res.forslag.length >= 1, res.grund);
    for (const f of res.forslag) { assert.deepEqual(fejl(R.tjek(f.ops, c)), []); assert.ok(!f.spillere.includes('1')); }
});

// ── § 8: yngre og ældre spillere på holdet ───────────────────────────────────

test('§ 8: yngre spillere — aldersgruppen under er lovlig, to under er en fejl', () => {
    const o = { singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] };
    const medU11 = FIRE.map((s, i) => (i === 3 ? { ...s, alder: 'U11' } : s));
    const r = R.tjek(o, ctx('4spillere', medU11));
    assert.deepEqual(fejl(r), []);
    assert.deepEqual(advarsler(r), []);
    const medU9 = FIRE.map((s, i) => (i === 3 ? { ...s, alder: 'U9' } : s));
    assert.match(fejl(R.tjek(o, ctx('4spillere', medU9))).join(' '), /Dan er U9-spiller og kan ikke spille på et U13-hold.*§ 8 stk\. 1/);
    // U13 på U17/U19-hold: to grupper under; U15 er lovlig
    const u17 = FIRE.map((s) => ({ ...s, alder: 'U17' }));
    u17[3].alder = 'U15';
    assert.deepEqual(fejl(R.tjek(o, ctx('4spillere', u17, { alder: 'U17/U19', holdMax: 9600, bedsteMax: 2900 }))), []);
    u17[3].alder = 'U13';
    assert.match(fejl(R.tjek(o, ctx('4spillere', u17, { alder: 'U17/U19', holdMax: 9600, bedsteMax: 2900 }))).join(' '), /§ 8 stk\. 1/);
});

test('§ 8: en U15-spiller på et U13-hold er lovlig, når pointene holder — og tæller med i loftet', () => {
    const o = { singler: ['1', '2', '3', '4'], doubler: [['1', '2'], ['3', '4']] };
    const medU15 = FIRE.map((s, i) => (i === 0 ? { ...s, alder: 'U15' } : s));   // 1800 + 1600 + 1500 + 1400 = 6300
    const r = R.tjek(o, ctx('4spillere', medU15));
    assert.deepEqual(fejl(r), []);
    assert.ok(r.fund.some((f) => f.niveau === 'info' && /Anna \(U15\).*§ 8 stk\. 2/.test(f.tekst)));
    assert.equal(r.sum, 6300);
    // Samme hold over loftet eller med for stærk bedste spiller er ulovligt, også med kun én ældre
    assert.match(fejl(R.tjek(o, ctx('4spillere', medU15, { holdMax: 6200 }))).join(' '), /loftet er 6200/);
    assert.match(fejl(R.tjek(o, ctx('4spillere', medU15, { bedsteMax: 1700 }))).join(' '), /Anna \(1800\)/);
    // U19 på U15-hold er aldrig lovligt (§ 8 stk. 3 f)
    const medU19 = FIRE.map((s, i) => ({ ...s, alder: i === 0 ? 'U19' : 'U15' }));
    assert.match(fejl(R.tjek(o, ctx('4spillere', medU19, { alder: 'U15', holdMax: 7200, bedsteMax: 2100 }))).join(' '), /for gammel til et U15-hold/);
});

test('§ 8: 2+2 tillader én ældre spiller; Auto bruger højst én', () => {
    const spl = drenge(3, { alder: 'U13' }).concat(piger(2, { alder: 'U13' }));
    spl[0].alder = 'U15'; spl[1].alder = 'U15';
    const c = bctx('2plus2', spl, { alder: 'U13', holdMax: 9999, drengMax: 9999, pigeMax: 9999 });
    const res = R.auto(c, { tilraadighed: spl.map((s) => s.id) });
    assert.ok(res.forslag.length >= 1, res.grund);
    for (const f of res.forslag) {
        assert.deepEqual(fejl(R.tjek(f.ops, c)), []);
        assert.ok(f.spillere.filter((id) => id === '1' || id === '2').length <= 1, f.titel);
    }
});

// ── Klubbens mulige spillere til et hold ─────────────────────────────────────

test('spillerStatus: alder, pointloft og køn for én spiller', () => {
    const c = ctx('4spillere', []);   // U13 A, bedste spiller 1900
    const st = (ekstra) => R.spillerStatus({ ...sp(1, 'X', 1500, 1500, 1500), ...ekstra }, c);
    assert.equal(st({}).status, 'ok');
    assert.equal(st({ alder: 'U11' }).status, 'ok');
    assert.equal(st({ alder: 'U9' }).status, 'nej');
    assert.equal(st({ alder: 'U15' }).status, 'ok');
    assert.match(st({ alder: 'U15' }).note, /højst 1/);
    assert.equal(st({ alder: 'U17' }).status, 'nej');
    assert.equal(st({ niveau: 1901 }).status, 'nej');
    assert.equal(st({ niveau: null }).status, 'tjek');
    assert.equal(st({ alder: null }).status, 'tjek');
    // C-række: over loftet, men C-spiller i aldersgruppen kan være med efter bogstav
    const cRaekke = ctx('4spillere', [], { bogstav: 'C', holdMax: 5100, bedsteMax: 1450 });
    assert.equal(R.spillerStatus({ ...sp(1, 'X', 1500, 1500, 1500), bogstav: 'C' }, cRaekke).status, 'tjek');
    assert.equal(R.spillerStatus({ ...sp(1, 'X', 1500, 1500, 1500), bogstav: 'B' }, cRaekke).status, 'nej');
    // 4 piger
    const pigehold = ctx('4spillere', [], { pigehold: true });
    assert.equal(R.spillerStatus(sp(1, 'X', 1000, 1000, 1000), pigehold).status, 'nej');
    assert.equal(R.spillerStatus(sp(1, 'X', 1000, 1000, 1000, { koen: 'K' }), pigehold).status, 'ok');
    // 2+2: kønsopdelte lofter; 4+3: ingen ældre, men én gruppe over kan være oprykket
    const toTo = bctx('2plus2', []);   // dreng 2000, pige 1700
    assert.equal(R.spillerStatus(bl(1, 'D', 'M', 1900, 1, 1, 1), toTo).status, 'ok');
    assert.equal(R.spillerStatus(bl(1, 'P', 'K', 1900, 1, 1, 1), toTo).status, 'nej');
    assert.equal(R.spillerStatus(bl(1, 'U', null, 1500, 1, 1, 1), toTo).status, 'tjek');
    const fireTre = bctx('4plus3', [], { holdMax: null, drengMax: null, pigeMax: null });
    assert.equal(R.spillerStatus(bl(1, 'D', 'M', 2500, 1, 1, 1, { alder: 'U17' }), fireTre).status, 'tjek');
    assert.equal(R.spillerStatus(bl(1, 'D', 'M', 2500, 1, 1, 1, { alder: 'U19' }), fireTre).status, 'nej');
    assert.equal(R.spillerStatus(sp(1, 'X', 900, 900, 900, { alder: 'U11' }), ctx('u9_3spillere', [], { alder: 'U9', holdMax: 3300, bedsteMax: 1100 })).status, 'nej');
});

// ── Indsat liste af spillere ─────────────────────────────────────────────────

test('laesIndsat: links, numre, navne og tabeller', () => {
    const kendte = [{ id: '11', navn: 'Anna Berg' }, { id: '12', navn: 'Bo Østergaard-Holm' }, { id: '13', navn: 'Carl Dam' }, { id: '14', navn: 'Carl Dam' }];
    // HTML fra udklipsholderen: numrene står i linkene
    const html = '<tr><td>1</td><td><a href="/DBF/Spiller/VisSpiller/#340971">Et Navn</a></td><td>1454</td></tr><a href="https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#55">X</a>';
    assert.deepEqual(R.laesIndsat('1\tEt Navn\t1454', html, []).ids, ['340971', '55']);
    // Linjer, hvis nummer kom fra et link, meldes ikke som ukendte — kun dem, der er flere end links
    const medLinks = R.laesIndsat('1\tEt Navn\t1454\n2\tTo Navn\t1300\n3\tTre Navn\t900', html, []);
    assert.deepEqual(medLinks.ukendte, []);
    assert.equal(medLinks.udenLink, 1);
    // Ren liste af numre og links
    assert.deepEqual(R.laesIndsat('340971\n55\n', '', []).ids, ['340971', '55']);
    assert.deepEqual(R.laesIndsat('https://www.badmintonplayer.dk/DBF/Spiller/VisSpiller/#77\nDan (88)', '', []).ids, ['77', '88']);
    // Tabel uden links: placering og point må ikke blive til spillernumre; navne genkendes
    const r = R.laesIndsat('1\t010203-04\tAnna Berg\tTestby\t1454\n2\t020304-05\tØstergaard-Holm, Bo\tTestby\t1300\n3\tUkendt Person\tTestby\t900', '', kendte);
    assert.deepEqual(r.ids, ['11', '12']);
    assert.deepEqual(r.ukendte, ['3 Ukendt Person Testby 900']);
    // Fødselsdatonummeret følger aldrig med ud
    assert.ok(!JSON.stringify(R.laesIndsat('5\t010203-04\tHelt Ukendt\tBy', '', kendte)).includes('010203'));
    // To spillere med samme navn kan ikke afgøres
    const dobbelt = R.laesIndsat('Carl Dam', '', kendte);
    assert.deepEqual(dobbelt.ids, []);
    assert.equal(dobbelt.ukendte.length, 1);
    assert.deepEqual(R.laesIndsat('', '', kendte), { ids: [], ukendte: [], udenLink: 0 });
});

// ── Reserver (§ 17), holdfællesskabers loft (§ 11) og 4+3-udtagelse (§ 15 stk. 7) ──
{
    const sp = (id, o) => ({ id, navn: `Spiller ${id}`, niveau: 1000, single: 1000, double: 1000, mix: 1000, alder: 'U13', bogstav: 'B', koen: 'M', kampe: 0, ...o });
    const ctx4 = (spillere) => ({ format: '4spillere', alder: 'U13', bogstav: 'B', holdMax: 5600, bedsteMax: 1650, spillere: Object.fromEntries(spillere.map((s) => [s.id, s])) });
    const tekster = (r, niveau) => r.fund.filter((f) => f.niveau === niveau).map((f) => f.tekst).join(' | ');

    test('reserve på et 4-spillerhold: højst 4 spillere, og det skal fremgå af holdsedlen', () => {
        const fem = ['1', '2', '3', '4', '5'].map((id) => sp(id, id === '5' ? { reserve: true } : {}));
        const r5 = R.tjekHold(['1', '2', '3', '4', '5'], ctx4(fem));
        assert.match(tekster(r5, 'fejl'), /højst bruge 4 spillere.*§ 17 stk\. 3/);
        const r4 = R.tjekHold(['1', '2', '3', '5'], ctx4(fem));
        assert.strictEqual(tekster(r4, 'fejl'), '');
        assert.match(tekster(r4, 'info'), /Spiller 5 er reserve\..*§ 17 stk\. 2/);
        // Uden reserve er fem spillere stadig i orden
        assert.strictEqual(tekster(R.tjekHold(['1', '2', '3', '4', '5'], ctx4(fem.map((s) => ({ ...s, reserve: false })))), 'fejl'), '');
    });

    test('Auto bruger højst grundtallet, når der er en reserve blandt de valgte', () => {
        const fem = ['1', '2', '3', '4', '5'].map((id) => sp(id, { single: 1000 - Number(id), double: 1000 - Number(id), ...(id === '5' ? { reserve: true } : {}) }));
        const res = R.auto(ctx4(fem), { tilraadighed: ['1', '2', '3', '4', '5'], antal: 5 });
        assert.ok(res.forslag.length);
        for (const f of res.forslag) assert.strictEqual(f.spillere.length, 4);
    });

    test('4+3: reserven skal have lavere tilmeldingsniveau end den, der erstattes', () => {
        const liste = [sp('1', { reserve: true, reserveFor: '9', niveau: 1500 }), sp('2', { koen: 'K' }), sp('9', { niveau: 1400 })];
        const ctx = { format: '4plus3', alder: 'U13', spillere: Object.fromEntries(liste.map((s) => [s.id, s])) };
        assert.match(tekster(R.tjekHold(['1', '2'], ctx), 'fejl'), /lavere tilmeldingsniveau \(§ 17 stk\. 6\)/);
        ctx.spillere['1'].niveau = 1300;
        assert.strictEqual(tekster(R.tjekHold(['1', '2'], ctx), 'fejl'), '');
        ctx.spillere['1'].reserveFor = null;
        assert.match(tekster(R.tjekHold(['1', '2'], ctx), 'advarsel'), /Vælg, hvem Spiller 1 er reserve for/);
    });

    test('2+2: reserve på en drengeplads giver højst 2 drenge', () => {
        const liste = [sp('1'), sp('2'), sp('3', { reserve: true }), sp('4', { koen: 'K' }), sp('5', { koen: 'K' }), sp('6', { koen: 'K' })];
        const ctx = { format: '2plus2', alder: 'U13', bogstav: 'A', holdMax: 5800, drengMax: 1800, pigeMax: 1600, spillere: Object.fromEntries(liste.map((s) => [s.id, s])) };
        assert.match(tekster(R.tjekHold(['1', '2', '3', '4', '5', '6'], ctx), 'fejl'), /højst bruge 2 drenge, men der er 3 \(§ 17\)/);
        // Tre piger er stadig i orden: reserven står på en drengeplads
        assert.doesNotMatch(tekster(R.tjekHold(['1', '3', '4', '5', '6'], ctx), 'fejl'), /§ 17/);
    });

    test('holdfællesskab i 4+3: loftet fra rækkens navn tjekkes — som advarsel', () => {
        const r = R.laesRaekke('U13 (4+3) - maks. 11500 p. holdfællesskab Pulje 1', 'U13');
        assert.strictEqual(r.holdMax, null);
        assert.strictEqual(r.faellesMax, 11500);
        const liste = [1, 2, 3, 4, 5].map((n) => sp(String(n), { niveau: 2000 })).concat([6, 7, 8].map((n) => sp(String(n), { koen: 'K', niveau: 1500 })));
        const ids = liste.map((s) => s.id);
        const ctx = { format: '4plus3', alder: 'U13', spillere: Object.fromEntries(liste.map((s) => [s.id, s])) };
        // Klubhold: intet loft
        assert.doesNotMatch(tekster(R.tjekHold(ids, ctx), 'advarsel'), /Holdfællesskabets/);
        const f = R.tjekHold(ids, { ...ctx, faellesMax: 11500 });
        assert.strictEqual(f.sum, 4 * 2000 + 3 * 1500);
        assert.match(tekster(f, 'advarsel'), /Holdfællesskabets niveaupoint er 12\.?500 — loftet er 11500/);
        assert.strictEqual(tekster(f, 'fejl'), '');
    });

    test('4+3 med et højere hold i klubben: mere end 50 point over i alle kategorier giver en advarsel', () => {
        const oppe = [sp('a', { single: 1500, double: 1500, mix: 1500 }), sp('b', { single: 1600, double: 1400, mix: 1500 })];
        const liste = [sp('1', { single: 1700, double: 1700, mix: 1700 }), sp('2', { single: 1700, double: 1440, mix: 1700 })];
        const ctx = { format: '4plus3', alder: 'U13', onsdag: '13-01-2027', hoejereHold: { navn: 'Testby 1', spillere: oppe }, spillere: Object.fromEntries(liste.map((s) => [s.id, s])) };
        const r = R.tjekHold(['1', '2'], ctx);
        const adv = tekster(r, 'advarsel');
        assert.match(adv, /^Spiller 1 ligger mere end 50 point over sine kønsfæller på Testby 1/);
        assert.match(adv, /onsdag 13-01-2027/);
        assert.doesNotMatch(adv, /Spiller 2/);   // 1440 er højst 50 over 1400 i double
        assert.match(tekster(r, 'info'), /fyldes op fra oven/);
    });
}

test('kalender: holdkampe som iCalendar med dansk tid, sted og foldede linjer', () => {
    const ics = R.kalender([
        { id: 'k1', iso: '2027-01-16T10:00', titel: 'U13 Lyngby 2: Lyngby 2 – Greve 1', sted: 'Lyngby Hallen; bane 1, 2', beskrivelse: 'Række A' },
        { id: 'k2', iso: '2027-01-16T23:30', titel: 'Sen kamp', minutter: 60 },
        { id: 'k3', iso: '2027-03-07', titel: 'Uden tid' },
        { id: 'k4', iso: '', titel: 'Uden dato' }
    ], 'U13 Lyngby 2', new Date('2026-12-13T12:00:00Z'));
    const l = ics.split('\r\n');
    assert.equal(l[0], 'BEGIN:VCALENDAR');
    assert.equal(l[l.length - 2], 'END:VCALENDAR');
    assert.equal(l.filter((x) => x === 'BEGIN:VEVENT').length, 3);
    assert.ok(l.includes('DTSTART;TZID=Europe/Copenhagen:20270116T100000'));
    assert.ok(l.includes('DTEND;TZID=Europe/Copenhagen:20270116T120000'));
    // Over midnat ruller datoen
    assert.ok(l.includes('DTEND;TZID=Europe/Copenhagen:20270117T003000'));
    assert.ok(l.includes('DTSTART;VALUE=DATE:20270307') && l.includes('DTEND;VALUE=DATE:20270308'));
    assert.ok(l.includes('LOCATION:Lyngby Hallen\\; bane 1\\, 2'));
    assert.ok(l.includes('DTSTAMP:20261213T120000Z'));
    assert.ok(l.includes('UID:k1@opstilling.badmintonapp.dk'));
    assert.ok(l.every((x) => Buffer.byteLength(x) <= 75), 'ingen linje over 75 oktetter');
    const lang = R.kalender([{ id: 'x', iso: '2027-01-16T10:00', titel: 'æ'.repeat(100) }], 'n', new Date(0));
    assert.ok(lang.split('\r\n').every((x) => Buffer.byteLength(x) <= 75));
    assert.ok(lang.includes('\r\n æ'));
});

test('fund får numrene på de pladser, teksten nævner', () => {
    const navne = R.pladsListe('4spillere8').map((p) => p.navn);
    // 1. og 2. single byttet om, og 3. double mangler en makker
    const r = R.tjek({ singler: [2, 1, 3, 4], doubler: [[1, 2], [3, 4], [3, null], [2, 4]] }, ctx('4spillere8', FIRE));
    const orden = r.fund.find((f) => /2\. single .* har flere singlepoint end 1\. single/.test(f.tekst));
    assert.ok(orden, 'ordensfejlen findes');
    assert.deepEqual(orden.pladser.map((i) => navne[i]), ['2. single', '1. single']);
    const makker = r.fund.find((f) => /mangler en makker/.test(f.tekst));
    assert.deepEqual(makker.pladser.map((i) => navne[i]), ['3. double']);
    // Fund uden en bestemt plads har en tom liste
    assert.ok(r.fund.every((f) => Array.isArray(f.pladser)));
    assert.ok(r.fund.some((f) => f.pladser.length === 0));
    // "1. double" må ikke ramme "11. double" eller "1. herredouble"
    const b = R.tjek(R.tomOpstilling('4plus3'), { format: '4plus3', alder: 'U13', spillere: {} });
    assert.ok(b.fund.every((f) => Array.isArray(f.pladser)));
});

// ── "Flest i kamp" og "skal spille" ──────────────────────────────────────
{
    const sp = (id, o) => ({ id, navn: `Spiller ${id}`, niveau: 1000, single: 1000 - Number(id) * 10, double: 1000 - Number(id) * 10, mix: 1000 - Number(id) * 10, alder: 'U13', bogstav: 'B', koen: 'M', kampe: 0, ...o });
    const ctx4 = (spillere, ekstra = {}) => ({ format: '4spillere', alder: 'U13', bogstav: 'B', holdMax: 5600, bedsteMax: 1650, spillere: Object.fromEntries(spillere.map((s) => [s.id, s])), ...ekstra });
    const ids = ['1', '2', '3', '4', '5', '6'];
    const fejl = (r) => r.fund.filter((f) => f.niveau === 'fejl');

    test('Flest i kamp: dem, der har siddet over, kommer med — og forslaget er lovligt', () => {
        // 5 og 6 er svagest og har siddet over; 1 og 2 har spillet alt
        const liste = ids.map((id) => sp(id, { over: id === '5' ? 2 : id === '6' ? 1 : 0, overSidst: id === '6', rate: id > '4' ? 50 : 200, kampe: id > '4' ? 1 : 3 }));
        const c = ctx4(liste, { fordeling: true });
        const res = R.auto(c, { tilraadighed: ids, antal: 4 });
        const f = res.forslag.find((x) => x.typer.includes('fordeling'));
        assert.ok(f, 'forslaget mangler');
        assert.ok(f.spillere.includes('5') && f.spillere.includes('6'));
        assert.deepEqual(fejl(R.tjek(f.ops, c)), []);
        const st = res.forslag.find((x) => x.typer.includes('staerkest'));
        assert.deepEqual(st.spillere.slice().sort(), ['1', '2', '3', '4']);
        assert.ok(st.styrke > f.styrke);
    });

    test('Flest i kamp vises ikke, før holdet har spillet (ctx.fordeling mangler)', () => {
        const res = R.auto(ctx4(ids.map((id) => sp(id))), { tilraadighed: ids, antal: 4 });
        assert.ok(!res.forslag.some((x) => x.typer.includes('fordeling')));
    });

    test('Skal spille: en låst spiller er med i alle forslag', () => {
        const liste = ids.map((id) => sp(id, { skal: id === '6' }));
        const res = R.auto(ctx4(liste), { tilraadighed: ids, antal: 4 });
        assert.ok(res.forslag.length);
        for (const f of res.forslag) assert.ok(f.spillere.includes('6'), f.titel);
    });

    test('Skal spille: flere låste end pladser giver en forklaring', () => {
        const liste = ids.map((id) => sp(id, { skal: true }));
        const res = R.auto(ctx4(liste), { tilraadighed: ids, antal: 4 });
        assert.strictEqual(res.forslag.length, 0);
        assert.match(res.grund, /skal spille/);
    });

    test('2+2: en låst spiller er med, og Flest i kamp er lovligt', () => {
        const liste = [sp('1', {}), sp('2', {}), sp('3', { skal: true, rate: 0 }), sp('4', { koen: 'K' }), sp('5', { koen: 'K' }), sp('6', { koen: 'K', rate: 300 })]
            .map((s) => ({ rate: 150, ...s }));
        const c = { format: '2plus2', alder: 'U13', bogstav: 'B', holdMax: 5600, bedsteMax: 1650, fordeling: true, spillere: Object.fromEntries(liste.map((s) => [s.id, s])) };
        const res = R.auto(c, { tilraadighed: ids });
        assert.ok(res.forslag.length, res.grund || '');
        for (const f of res.forslag) {
            assert.ok(f.spillere.includes('3'), f.titel);
            assert.deepEqual(fejl(R.tjek(f.ops, c)), [], f.titel);
        }
    });
}

// ── Pigehold og bogstavreglen for U17/U19 ──
{
    const pige = (id, koen) => ({ id, navn: `Navn ${id}`, niveau: 1000, single: 1000, double: 1000, alder: 'U13', bogstav: 'C', koen, kampe: 0 });
    const c = (liste) => ({ format: '4spillere', alder: 'U13', bogstav: 'C', pigehold: true, holdMax: 5000, bedsteMax: 1400, spillere: Object.fromEntries(liste.map((s) => [s.id, s])) });
    test('pigehold: en dreng er en fejl, ukendt køn et forbehold, og Auto tager ingen drenge', () => {
        const liste = [pige('1', 'K'), pige('2', 'K'), pige('3', 'K'), pige('4', 'K'), pige('5', 'M')];
        const ops = { singler: ['1', '2', '3', '5'], doubler: [['1', '2'], ['3', '5']] };
        assert.ok(R.tjek(ops, c(liste)).fund.some((f) => f.niveau === 'fejl' && /kun for piger/.test(f.tekst)));
        const uk = [...liste.slice(0, 4), pige('5', null)];
        assert.ok(R.tjek(ops, c(uk)).fund.some((f) => f.niveau === 'advarsel' && /kun for piger/.test(f.tekst)));
        const res = R.auto(c(liste), { tilraadighed: ['1', '2', '3', '4', '5'], antal: 5 });
        assert.ok(res.forslag.length);
        for (const f of res.forslag) assert.ok(!f.spillere.includes('5'));
    });
    test('bogstavreglen: U17- og U19-spillere er begge i aldersgruppen på et U17/U19-hold', () => {
        const s = (alder, bogstav) => ({ alder, bogstav });
        const hold = (b) => ({ alder: 'U17/U19', bogstav: b });
        assert.ok(R.lovligEfterBogstav([s('U17', 'C'), s('U19', 'D')], hold('C')));
        assert.ok(R.lovligEfterBogstav([s('U17', 'D'), s('U19', 'D')], hold('D')));
        assert.ok(!R.lovligEfterBogstav([s('U17', 'B'), s('U19', 'D')], hold('C')));
        assert.ok(!R.lovligEfterBogstav([s('U15', 'C'), s('U19', 'D')], hold('C')));
    });
}
