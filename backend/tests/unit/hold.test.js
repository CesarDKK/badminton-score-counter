/** Holdleder: rettigheden, valget af klub hos badmintonplayer.dk og hvilke data-kald der slipper igennem */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const kb = require('../../config/klubBrugere');
const { tolkBpKlub, dataSti } = require('../../routes/hold');

test("'holdleder' er en side-rettighed", () => {
    assert.ok(kb.VALID_PAGE_KEYS.includes('holdleder'));
    assert.deepEqual(kb.normalizePagePermissions(['holdleder']), { value: '["holdleder"]' });
});

test('tolkBpKlub: nummer og navn', () => {
    assert.deepEqual(tolkBpKlub({ id: 1095, navn: ' Lyngby ' }), { value: { id: '1095', navn: 'Lyngby' } });
    assert.ok(tolkBpKlub({ id: '10a', navn: 'Lyngby' }).error);
    assert.ok(tolkBpKlub({ id: '1095', navn: 'L' }).error);
    assert.ok(tolkBpKlub({ id: '1095', navn: 'x'.repeat(121) }).error);
    assert.ok(tolkBpKlub(null).error);
});

test('dataSti: kun de kald, holdleder-siden bruger, sendes videre til stats-backenden', () => {
    assert.equal(dataSti('/opstilling/klub', 'GET'), '/api/opstilling/klub');
    assert.equal(dataSti('/opstilling/modstander', 'GET'), '/api/opstilling/modstander');
    assert.equal(dataSti('/opstilling/point', 'POST'), '/api/opstilling/point');
    assert.equal(dataSti('/jobs/abc-123_X', 'GET'), '/api/jobs/abc-123_X');
    assert.equal(dataSti('/seasons', 'GET'), '/api/seasons');
    assert.equal(dataSti('/clubs', 'GET'), '/api/clubs');
    for (const [sti, metode] of [
        ['/opstilling/point', 'GET'], ['/opstilling/klub', 'POST'], ['/stats', 'GET'], ['/export', 'GET'],
        ['/jobs/../opstilling/klub', 'GET'], ['/jobs/a/b', 'GET'], ['/opstilling/klub/../../x', 'GET'], ['/', 'GET'], ['/seasons', 'DELETE']
    ]) assert.equal(dataSti(sti, metode), null, `${metode} ${sti}`);
});

// ── Gemte opstillinger (config/holdOpstilling.js) ──────────────────────────
const H = require('../../config/holdOpstilling');

test('tolkNoegle: sæson, hold og kampnummer', () => {
    assert.deepEqual(H.tolkNoegle({ saeson: 2026, hold: ' U13|Lyngby 2 ', kampNr: 123456 }).value, { saeson: '2026', hold: 'U13|Lyngby 2', kampNr: '123456' });
    assert.equal(H.tolkNoegle({ saeson: '2026', hold: 'x' }).value.kampNr, '');
    assert.ok(H.tolkNoegle({ saeson: '26', hold: 'x' }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: '' }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: 'x'.repeat(191) }).error);
    assert.ok(H.tolkNoegle({ saeson: '2026', hold: 'x', kampNr: "1' OR 1=1" }).error);
});

test('tolkKontakt: tomme felter er i orden, men telefon og mail skal ligne noget', () => {
    assert.deepEqual(H.tolkKontakt({ navn: ' Mette  ', telefon: '+45 12 34 56 78', mail: 'mette@eksempel.dk' }).value, { navn: 'Mette', telefon: '+45 12 34 56 78', mail: 'mette@eksempel.dk' });
    assert.deepEqual(H.tolkKontakt({}).value, { navn: '', telefon: '', mail: '' });
    assert.ok(H.tolkKontakt({ telefon: 'ring <b>' }).error);
    assert.ok(H.tolkKontakt({ mail: 'ikke en mail' }).error);
    assert.ok(H.tolkKontakt({ mail: 'a@b.dk"><script>' }).error);
});

test('tolkAfbud: spiller, navn og en periode i den rigtige rækkefølge', () => {
    assert.deepEqual(H.tolkAfbud({ spiller: 12, navn: 'Anna', fra: '2027-01-16', note: ' stævne ' }).value, { spiller: '12', navn: 'Anna', fra: '2027-01-16', til: '2027-01-16', note: 'stævne' });
    assert.equal(H.tolkAfbud({ spiller: '12', navn: 'Anna', fra: '2027-01-16', til: '2027-01-17' }).value.til, '2027-01-17');
    assert.ok(H.tolkAfbud({ spiller: '12', navn: 'Anna', fra: '2027-01-16', til: '2027-01-15' }).error);
    assert.ok(H.tolkAfbud({ spiller: '12', navn: 'Anna', fra: '2027-01-16', til: '2029-01-15' }).error);
    assert.ok(H.tolkAfbud({ spiller: 'x', navn: 'Anna', fra: '2027-01-16' }).error);
    assert.ok(H.tolkAfbud({ spiller: '12', navn: '', fra: '2027-01-16' }).error);
    assert.ok(H.tolkAfbud({ spiller: '12', navn: 'Anna', fra: '16/1' }).error);
});

test('tolkKamp: afkrydsningen pr. holdkamp gemmes som spillernumre uden gengangere', () => {
    const r = H.tolkKamp({ fmt: '4spillere', ops: { pladser: [] }, fra: ['12', 12, 'x<y', '34'] });
    assert.deepEqual(r.value.fra, ['12', '34']);
    assert.deepEqual(H.tolkKamp({ fmt: '4spillere', ops: { pladser: [] } }).value.fra, []);
});

test('tolkKamp: kun spillernumre slipper igennem', () => {
    const r = H.tolkKamp({
        fmt: '4spillere8', ops: { singler: ['1', 'x', null, 7], doubler: [['1', '2'], ['<b>', '3']] },
        navne: { 1: ' Anna  ', '<script>': 'x', 2: 5 }, koen: { 1: 'K', 2: 'X' }, reserver: { 1: 'ja', 2: '3', 3: 'måske' }, andet: 'væk'
    });
    assert.deepEqual(r.value, {
        fmt: '4spillere8', ops: { singler: ['1', null, null, null], doubler: [['1', '2'], [null, '3']] },
        navne: { 1: 'Anna' }, koen: { 1: 'K' }, reserver: { 1: 'ja', 2: '3' }, fra: []
    });
    assert.deepEqual(H.tolkKamp({ fmt: '4plus3', ops: { pladser: [['1', '2'], ['3']] } }).value.ops, { pladser: [['1', '2'], ['3']] });
    assert.ok(H.tolkKamp({ fmt: '4plus3', ops: { pladser: [['1', '2', '3']] } }).error);
    assert.ok(H.tolkKamp({ fmt: 'x y', ops: { pladser: [] } }).error);
    assert.ok(H.tolkKamp({ fmt: 'x' }).error);
    assert.ok(H.tolkKamp(null).error);
});

test('tolkStand: sidens adresse-streng, med loft', () => {
    assert.deepEqual(H.tolkStand({ q: 'hold=a&s=1.2' }).value, { q: 'hold=a&s=1.2' });
    assert.ok(H.tolkStand({ q: 'x'.repeat(6001) }).error);
    assert.ok(H.tolkStand({}).error);
});

test('tolkDel: det, forældrene ser — skåret til, uden andet end tekst', () => {
    const r = H.tolkDel({
        hold: 'U13 Lyngby 2', raekke: 'U13 A', dag: 'lørdag 16-01-2027', point: 6344,
        kampe: [{ kl: '10:00', mod: 'Greve 1', hjemme: 1, sted: 'Lyngby Hallen', nr: '123' }, { kl: '12:00' }],
        spillere: ['Anna A', '', 7, 'Bo B'], over: ['Carl C'],
        linjer: [{ plads: '1. single', navne: 'Anna A', id: '1' }, { navne: 'uden plads' }]
    });
    assert.deepEqual(r.value, {
        hold: 'U13 Lyngby 2', raekke: 'U13 A', dag: 'lørdag 16-01-2027',
        kampe: [{ kl: '10:00', mod: 'Greve 1', hjemme: true, vaert: false, sted: 'Lyngby Hallen' }],
        spillere: ['Anna A', 'Bo B'], over: ['Carl C'],
        linjer: [{ plads: '1. single', navne: 'Anna A' }]
    });
    assert.equal(H.tolkDel({ hold: 'x'.repeat(500), linjer: [{ plads: 'a', navne: 'b' }] }).value.hold.length, 120);
    assert.ok(H.tolkDel({ hold: 'U13', linjer: [] }).error);
    assert.ok(H.tolkDel(null).error);
});

test('linket udløber 7 dage efter kampdagen', () => {
    assert.equal(H.tolkDag('2027-01-16'), '2027-01-16');
    assert.equal(H.tolkDag('2027-02-30'), null);
    assert.equal(H.tolkDag('16-01-2027'), null);
    assert.equal(H.delUdloeber('2027-01-16'), '2027-01-23 23:59:59');
    assert.equal(H.delUdloeber('2026-12-28'), '2027-01-04 23:59:59');
});

test('koden i linket: 43 tegn, ny hver gang', () => {
    const a = H.nyKode(), b = H.nyKode();
    assert.ok(H.erKode(a) && H.erKode(b));
    assert.notEqual(a, b);
    assert.equal(H.erKode('kort'), false);
    assert.equal(H.erKode(a + '/'), false);
});

test('erHoldleder: alle sider (NULL) eller holdleder i listen', () => {
    assert.equal(H.erHoldleder(null), true);
    assert.equal(H.erHoldleder('["holdleder","dashboard"]'), true);
    assert.equal(H.erHoldleder('["dashboard"]'), false);
    assert.equal(H.erHoldleder('ikke json'), false);
});

test('holdets kalenderlink virker sæsonen ud', () => {
    assert.equal(H.kalenderUdloeber('2026'), '2027-07-31 23:59:59');
});

test('bygKalender: navne uden numre og point, gemt opstilling kun til kommende kampe', () => {
    const pulje = { raekke: 'U13 A', gruppe: '123', aargang: '4', region: '1' };
    const h = {
        hold: 'Testhold 2', aargang: 'U13', raekker: ['U13 A'], puljer: [pulje],
        spillere: [{ id: '101', navn: 'Anna Test' }, { id: '102', navn: 'Bo Test' }],
        kampe: [
            { nr: '5000', iso: '2026-10-03T10:00', hjemme: 'Testhold 2', ude: 'Mod 1', sted: 'Hal', raekke: 'U13 A', resultat: '6-2', spillet: true, spillere: { 102: ['2.S'], 101: ['1.S'], 999: ['3.S'] } },
            { nr: '5001', iso: '2027-01-16T00:00', hjemme: 'Mod 2', ude: 'Testhold 2', resultat: '', spillet: false, spillere: {} },
            { nr: '5002', iso: '2027-01-17T13:30', hjemme: 'Mod 3', ude: 'Testhold 2', resultat: '', spillet: false, spillere: {} },
            { nr: '5003', iso: '', hjemme: 'Uden dato', ude: 'Testhold 2' }
        ]
    };
    const delte = {
        5000: { spillere: ['Skal ikke bruges'], linjer: [] },
        5002: { spillere: ['Anna Test'], over: ['Bo Test'], linjer: [{ plads: '1. single', navne: 'Anna Test' }], point: 6400 }
    };
    const ud = H.bygKalender(h, delte, '2026');
    assert.equal(ud.hold, 'U13 Testhold 2');
    assert.deepEqual(ud.kampe.map((k) => k.nr), ['5000', '5001', '5002']);
    // spillet: dem fra holdsedlen, i navneorden — en ukendt spiller udelades
    assert.deepEqual(ud.kampe[0].spillere, ['Anna Test', 'Bo Test']);
    assert.equal(ud.kampe[0].resultat, '6-2');
    assert.deepEqual(ud.kampe.map((k) => k.hjemmebane), [true, false, false]);
    assert.deepEqual(ud.kampe[0].pulje, { gruppe: '123', aargang: '4', region: '1' });
    // kommende uden gemt opstilling: ingen navne, og 00:00 er "tid ukendt"
    assert.equal(ud.kampe[1].spillere, undefined);
    assert.equal(ud.kampe[1].kl, '');
    // kommende med gemt opstilling
    assert.deepEqual(ud.kampe[2].spillere, ['Anna Test']);
    assert.deepEqual(ud.kampe[2].over, ['Bo Test']);
    assert.equal(ud.kampe[2].kl, '13:30');
    const tekst = JSON.stringify(ud);
    assert.ok(!tekst.includes('6400') && !tekst.includes('"101"') && !tekst.includes('Skal ikke bruges'));
});

// ── Klubbens hjemmehal ────────────────────────────────────────────────────
test('halNoegle: banegruppen til sidst hører ikke til hallens navn', () => {
    assert.equal(H.halNoegle('Testhallen 1-2'), 'testhallen');
    assert.equal(H.halNoegle('  Testhallen   4 - 5 '), 'testhallen');
    assert.equal(H.halNoegle('Byhal 3 1-2'), 'byhal 3');
    assert.equal(H.halNoegle('Byhal 3'), 'byhal 3');
    assert.equal(H.halNoegle(null), '');
});

test('findHaller: den hal, flest hjemmehold spiller i — mindst to kampe', () => {
    const k = (hjemme, sted) => ({ hjemme, ude: 'Mod', sted });
    const alle = [
        { hold: 'Test 1', kampe: [k('Test 1', 'Testhallen 1-2'), k('Test 1', 'Testhallen 4-5'), k('Test 1', 'Lånt Hal'), k('Mod', 'Fremmed Hal'), k('Mod', 'Fremmed Hal'), k('Mod', 'Fremmed Hal')] },
        { hold: 'Test 2', kampe: [k('Test 2', 'Testhallen')] }
    ];
    assert.deepEqual(H.findHaller(alle), ['Testhallen']);
    assert.deepEqual(H.findHaller([{ hold: 'Test 1', kampe: [k('Test 1', 'Testhallen')] }]), []);
    assert.deepEqual(H.findHaller(null), []);
});

test('spillesHjemme: hallen afgør det — uden hal eller sted gælder kampprogrammet', () => {
    const haller = ['Testhallen'];
    assert.equal(H.spillesHjemme({ hjemme: 'Test 1', sted: 'Lånt Hal 1-2' }, 'Test 1', haller), false);
    assert.equal(H.spillesHjemme({ hjemme: 'Mod', sted: 'Testhallen 4-5' }, 'Test 1', haller), true);
    assert.equal(H.spillesHjemme({ hjemme: 'Test 1', sted: '' }, 'Test 1', haller), true);
    assert.equal(H.spillesHjemme({ hjemme: 'Mod', sted: 'Testhallen' }, 'Test 1', []), false);
});

test('saesonNu: sæsonen skifter 1. juli', () => {
    assert.equal(H.saesonNu(new Date(2026, 11, 17)), 2026);
    assert.equal(H.saesonNu(new Date(2027, 5, 30)), 2026);
    assert.equal(H.saesonNu(new Date(2027, 6, 1)), 2027);
});

test('tolkHaller: op til fire haller, tom tekst betyder automatisk', () => {
    assert.deepEqual(H.tolkHaller({ haller: ' Testhallen , Byhal 3\n' }), { value: ['Testhallen', 'Byhal 3'] });
    assert.deepEqual(H.tolkHaller({ haller: '' }), { value: [] });
    assert.deepEqual(H.tolkHaller({}), { value: [] });
    assert.ok(H.tolkHaller({ haller: 'a1,b1,c1,d1,e1' }).error);
    assert.ok(H.tolkHaller({ haller: ['x'] }).error);
});

test('forældrenes link: før tidspunktet kun hvem der er udtaget, derefter opstillingen', () => {
    const h = {
        hold: 'Testhold 2', aargang: 'U13', raekker: ['U13 A'], puljer: [],
        spillere: [{ id: '101', navn: 'Anna Test' }, { id: '102', navn: 'Bo Test' }],
        kampe: [
            { nr: '5000', iso: '2026-10-03T10:00', hjemme: 'Testhold 2', ude: 'Mod 1', spillet: true, resultat: '6-2', spillere: { 102: ['2.S'], 101: ['1.S'] } },
            { nr: '5002', iso: '2027-01-17T13:30', hjemme: 'Mod 3', ude: 'Testhold 2', spillet: false, spillere: {} },
            { nr: '5003', iso: '2027-01-18T00:00', hjemme: 'Mod 4', ude: 'Testhold 2', spillet: false, spillere: {} }
        ]
    };
    const ops = { spillere: ['Carl Test', 'Anna Test'], over: ['Eva Test', 'Bo Test'], linjer: [{ plads: '1. single', navne: 'Carl Test' }] };
    const delte = { 5002: ops, 5003: ops };
    const kl = (nu, vis = 15) => H.bygKalender(h, delte, '2026', [], vis, nu).kampe;

    const foer = kl('2027-01-17T13:14');
    assert.equal(foer[1].linjer, undefined, 'opstillingen sendes ikke');
    assert.deepEqual(foer[1].spillere, ['Anna Test', 'Carl Test'], 'alfabetisk — rækkefølgen røber ikke 1. single');
    assert.deepEqual(foer[1].over, ['Bo Test', 'Eva Test']);
    assert.equal(foer[1].opstillingFra, '2027-01-17T13:15');
    assert.ok(!JSON.stringify(foer[1]).includes('1. single'));
    // spillede kampe står altid med holdsedlen
    assert.ok(foer[0].linjer.length > 0);
    assert.equal(foer[0].opstillingFra, undefined);

    const efter = kl('2027-01-17T13:15');
    assert.deepEqual(efter[1].linjer, [{ plads: '1. single', navne: 'Carl Test' }]);
    assert.deepEqual(efter[1].spillere, ['Carl Test', 'Anna Test']);
    assert.equal(efter[1].opstillingFra, undefined);
    // uden klokkeslæt regnes fra midnat
    assert.equal(efter[2].opstillingFra, '2027-01-17T23:45');
    assert.ok(kl('2027-01-17T23:45')[2].linjer);

    // klubbens valg: et døgn før, ved kampstart, eller altid
    assert.equal(kl('2027-01-16T13:29', 1440)[1].opstillingFra, '2027-01-16T13:30');
    assert.ok(kl('2027-01-16T13:30', 1440)[1].linjer);
    assert.equal(kl('2027-01-17T13:29', 0)[1].linjer, undefined);
    assert.ok(kl('2027-01-17T13:30', 0)[1].linjer);
    assert.ok(kl('2026-08-01T00:00', 'altid')[1].linjer);
    assert.ok(H.bygKalender(h, delte, '2026').kampe[1].linjer, 'uden valg: som før');
});

test('forældrenes link: valget, dansk tid og enkeltkampens link', () => {
    assert.deepEqual(H.tolkVis('altid'), { value: 'altid' });
    assert.deepEqual(H.tolkVis('60'), { value: 60 });
    assert.deepEqual(H.tolkVis(0), { value: 0 });
    for (const x of [7, '-15', 'aldrig', null, undefined, '15 ', {}]) assert.ok(H.tolkVis(x).error, String(x));
    // sommer- og vintertid
    assert.equal(H.danskNu(new Date('2027-01-17T12:14:59Z')), '2027-01-17T13:14');
    assert.equal(H.danskNu(new Date('2026-07-01T22:30:00Z')), '2026-07-02T00:30');

    const del = { hold: 'U13 Testhold 2', kampe: [{ kl: '12:00', mod: 'B' }, { kl: '10:00', mod: 'A' }], spillere: ['Bo Test', 'Anna Test'], over: [], linjer: [{ plads: '1. single', navne: 'Bo Test' }] };
    const foer = H.deltVisning(del, '2027-01-17', 15, '2027-01-17T09:44');
    assert.equal(foer.linjer, undefined);
    assert.equal(foer.opstillingFra, '2027-01-17T09:45', 'dagens første kamp tæller');
    assert.deepEqual(foer.spillere, ['Anna Test', 'Bo Test']);
    assert.equal(foer.hold, 'U13 Testhold 2');
    assert.deepEqual(H.deltVisning(del, '2027-01-17', 15, '2027-01-17T09:45'), del);
    assert.deepEqual(H.deltVisning(del, null, 'altid', '2027-01-01T00:00'), del);
    // gamle opstillinger skrev "Ikke fremmødt" på pladser, der bare ikke var sat
    assert.equal(H.deltVisning({ ...del, linjer: [{ plads: '1. double', navne: 'Bo Test / Ikke fremmødt' }] }, null, 'altid', '').linjer[0].navne, 'Bo Test / Ikke sat');
    // en opstilling uden kampdag kan ikke tidsfæstes: den holdes skjult
    assert.equal(H.deltVisning(del, null, 15, '2027-12-31T23:59').linjer, undefined);
    assert.equal(H.deltVisning(del, null, 15, '2027-12-31T23:59').opstillingFra, '');
});

test('bygKalender: hjemmebane følger hallen, vaert følger kampprogrammet', () => {
    const h = { hold: 'Test 1', aargang: 'U13', raekker: [], puljer: [], spillere: [], kampe: [
        { nr: '1', iso: '2027-01-16T10:00', hjemme: 'Test 1', ude: 'Mod', sted: 'Lånt Hal', spillet: false, spillere: {} },
        { nr: '2', iso: '2027-01-17T10:00', hjemme: 'Mod', ude: 'Test 1', sted: 'Testhallen 1-2', spillet: false, spillere: {} }
    ] };
    const ud = H.bygKalender(h, {}, '2026', ['Testhallen']);
    assert.deepEqual(ud.kampe.map((k) => [k.hjemmebane, k.vaert]), [[false, true], [true, false]]);
    assert.deepEqual(H.bygKalender(h, {}, '2026').kampe.map((k) => k.hjemmebane), [true, false]);
});

test('bygKalender: en spillet kamp vises med opstillingen fra holdsedlen', () => {
    const h = { hold: 'Test 1', aargang: 'U13', raekker: [], puljer: [],
        spillere: [{ id: '1', navn: 'Anna Test' }, { id: '2', navn: 'Bo Test' }, { id: '3', navn: 'Carl Test' }],
        kampe: [
            { nr: '1', iso: '2026-10-03T10:00', hjemme: 'Test 1', ude: 'Mod', resultat: '5-3', spillet: true, spillere: { 1: ['1.HD', '1.HS'], 2: ['1.HD', '2.HS'], 3: ['1.MD', 'x'], 99: ['3.HS'] } },
            { nr: '2', iso: '2026-10-04T10:00', hjemme: 'Test 1', ude: 'Mod', resultat: '8-0', spillet: true, spillere: {} },
            { nr: '3', iso: '2026-10-05T10:00', hjemme: 'Test 1', ude: 'Mod', resultat: '4-2', spillet: true, spillere: { 1: ['1.S', '1.D'], 2: ['1.D'] } }
        ] };
    const ud = H.bygKalender(h, { 1: { spillere: ['Bruges ikke'], linjer: [{ plads: 'x', navne: 'y' }] } }, '2026');
    assert.deepEqual(ud.kampe[0].linjer, [
        { plads: '1. MD', navne: 'Carl Test' }, { plads: '1. HS', navne: 'Anna Test' }, { plads: '2. HS', navne: 'Bo Test' }, { plads: '1. HD', navne: 'Anna Test / Bo Test' }
    ]);
    assert.equal(ud.kampe[1].linjer, undefined);
    assert.deepEqual(ud.kampe[2].linjer, [{ plads: '1. single', navne: 'Anna Test' }, { plads: '1. double', navne: 'Anna Test / Bo Test' }]);
    assert.ok(!JSON.stringify(ud).includes('99'));
});
