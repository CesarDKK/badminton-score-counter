// Oversigt og Holdkamp i admin (trin 2, 2026-12): hvad der "kræver handling", hvad
// banekortet viser, og at siden kun henter det, brugeren har adgang til.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('../../../frontend/js/admin-handling');
const laes = (p) => fs.readFileSync(path.join(__dirname, '../../..', p), 'utf8').replace(/\r\n/g, '\n');

const NU = Date.parse('2026-12-17T19:00:00Z');
const foer = (sek) => new Date(NU - sek * 1000).toISOString();
const bane = (courtId, ekstra = {}) => ({
    courtId, isActive: true, matchCompleted: false, matchStartTime: foer(900), matchEndTime: null, setScoresHistory: [],
    player1: { name: 'Anna', score: 5, games: 0 }, player2: { name: 'Bo', score: 3, games: 0 }, ...ekstra
});
const faerdig = (courtId, sek, ekstra = {}) => bane(courtId, { matchCompleted: true, matchEndTime: foer(sek), ...ekstra });
const grund = (d = {}) => ({
    nu: NU, maaSe: () => true, baneNavn: (n) => (n === 103 ? '3B' : String(n)), states: [], holdkampe: [], turneringer: [],
    skaerme: [], tablets: [], livestream: null, resultatFraBane: (g, s) => s.matchCompleted, delkampNavn: (tm, g) => `${g.category} 1`,
    goldenSet: () => false, ...d
});
const ider = (d) => H.punkter(grund(d)).map(p => p.id);

const holdkamp = { id: 7, team1_name: 'A', team2_name: 'B', games: [{ id: 70, category: 'HS', status: 'active', court_number: 2 }] };
const tavsTv = { klientId: 'k1', tokenId: 5, navn: 'tv3', side: 'tv', bane: 3, sekunderSiden: 600 };

test('intet i gang: ingen punkter', () => {
    assert.deepEqual(H.punkter(grund()), []);
    assert.deepEqual(H.punkter(grund({ states: null, holdkampe: null, turneringer: null, skaerme: null })), []);
});

test('holdkamp: resultat mangler først efter fristen — tabletten melder selv ind', () => {
    assert.deepEqual(ider({ holdkampe: [holdkamp], states: [faerdig(2, 10)] }), []);
    const [p] = H.punkter(grund({ holdkampe: [holdkamp], states: [faerdig(2, 60)] }));
    assert.equal(p.slags, 'kritisk');
    assert.deepEqual(p.knap.hent, [7, 70]);
    assert.match(p.titel, /Bane 2/);
    assert.deepEqual(ider({ holdkampe: [holdkamp], states: [faerdig(2, 60)], resultatFraBane: () => null }), [], 'en anden kamp på banen');
});

test('golden set og turneringskamp uden resultat', () => {
    assert.deepEqual(ider({ holdkampe: [{ ...holdkamp, games: [] }], goldenSet: () => true }), ['gs-7']);
    const t = (navn) => [{ id: 1, navn: 'T', kampe: [{ id: 9, status: 'active', bane: 4, raekke: 'HS A', side1: [navn], side2: ['Bo'] }] }];
    assert.deepEqual(ider({ turneringer: t('Anna'), states: [faerdig(4, 60)] }), ['tu-9']);
    assert.deepEqual(ider({ turneringer: t('Anna'), states: [bane(4)] }), [], 'spilles endnu');
    assert.deepEqual(ider({ turneringer: t('Carl'), states: [faerdig(4, 60)] }), [], 'en anden kamp på banen');
});

test('skærme: kun mens der spilles på banen, og ikke hvis samme skærm lever igen', () => {
    assert.deepEqual(ider({ skaerme: [tavsTv], states: [bane(3)] }), ['tv-k1']);
    assert.deepEqual(ider({ skaerme: [tavsTv], states: [] }), [], 'tom hal');
    assert.deepEqual(ider({ skaerme: [{ ...tavsTv, sekunderSiden: 100 }], states: [bane(3)] }), [], 'genstarter');
    assert.deepEqual(ider({ skaerme: [{ ...tavsTv, sekunderSiden: 90000 }], states: [bane(3)] }), [], 'glemt');
    assert.deepEqual(ider({ skaerme: [tavsTv, { ...tavsTv, klientId: 'k2', sekunderSiden: 5 }], states: [bane(3)] }), []);
    assert.deepEqual(ider({ skaerme: [tavsTv], states: [bane(103)] }), ['tv-k1'], 'den anden halve bane');
});

test('batteri: kun lavt, friskt og uden oplader', () => {
    const b = { tokenId: 1, kort: 'x', bane: 2, procent: 15, lader: false, alder: 20 };
    assert.deepEqual(ider({ tablets: [b] }), ['ba-1-x']);
    for (const andet of [{ procent: 60 }, { lader: true }, { alder: 900 }]) assert.deepEqual(ider({ tablets: [{ ...b, ...andet }] }), []);
});

test('livestream: fejl på banen, YouTube kun mens der skal sendes', () => {
    const ls = (status, yt) => ({ baner: [{ bane: 1, enabled: true, yt }], kameraer: [{ bane: 1, status }] });
    assert.deepEqual(ider({ livestream: ls({ online: true, fejl: 'Kameraet svarer ikke' }) }), ['ls-1']);
    assert.deepEqual(ider({ livestream: ls({ online: true }, { fejl: 'kvote' }) }), []);
    assert.deepEqual(ider({ livestream: ls({ online: true, skalSende: true }, { fejl: 'kvote' }) }), ['ls-1']);
    assert.deepEqual(ider({ livestream: ls({ online: false, fejl: 'gammel' }) }), []);
});

test('man ser kun det, man har adgang til — og det kritiske først', () => {
    const alt = {
        holdkampe: [holdkamp], states: [faerdig(2, 60), bane(3)], skaerme: [tavsTv],
        tablets: [{ tokenId: 1, kort: 'x', bane: 3, procent: 8, lader: false, alder: 5 }]
    };
    assert.deepEqual(ider(alt), ['hk-70', 'tv-k1', 'ba-1-x']);
    const kun = (side) => H.punkter(grund({ ...alt, maaSe: (s) => s === side }));
    assert.deepEqual(kun('holdkamp').map(p => p.id), ['hk-70', 'ba-1-x']);
    assert.equal(kun('holdkamp')[1].knap, null, 'intet link til en side, man ikke må åbne');
    assert.deepEqual(kun('devicetokens').map(p => p.id), ['tv-k1', 'ba-1-x']);
    assert.deepEqual(H.antal(H.punkter(grund(alt))), { oversigt: 3, holdkamp: 1, tournament: 0, devicetokens: 2, livestream: 0 });
});

test('banekortet: sæt vendes efter siderne, og et vundet sæt står ikke to gange', () => {
    const s = bane(1, {
        setScoresHistory: [{ score: '15-12', player1Name: 'Bo' }, { score: '15-9', player1Name: 'Anna' }],
        player1: { name: 'Anna', score: 4, games: 1 }, player2: { name: 'Bo', score: 6, games: 1 }
    });
    assert.deepEqual(H.stilling(s), { saet: [[12, 15], [15, 9]], point: [4, 6], foran: 2 });
    const slut = { ...s, matchCompleted: true, player1: { name: 'Anna', score: 15, games: 2 }, player2: { name: 'Bo', score: 9, games: 0 } };
    assert.deepEqual(H.stilling(slut).saet, [[12, 15]]);
    assert.equal(H.stilling(slut).foran, 1);
});

test('siden henter kun det, brugeren har adgang til', () => {
    const o = laes('frontend/admin-oversigt.js');
    assert.match(o, /AdminMenu\.maaSe\('devicetokens'\) \? ovHent\(api\.getScreens\(\)\) : null/);
    assert.match(o, /AdminMenu\.maaSe\('livestream'\) \? ovHent\(api\.getLivestream\(\)\) : null/);
    assert.match(o, /AdminMenu\.maaSe\('history'\) \? ovHent\(api\.getAllMatchHistory\(6\)\) : null/);
    const html = laes('frontend/admin.html');
    const orden = ['js/admin-handling.js', 'admin-script.js', 'admin-oversigt.js', 'admin-holdkamp.js'].map(f => html.indexOf(`src="${f}`));
    assert.ok(orden[0] > 0 && orden.every((x, i) => !i || x > orden[i - 1]), 'rækkefølgen i admin.html');
});

test('holdkamp: en åben "Ret" tegnes ikke om, og Oversigt starter ikke holdkampens opdatering', () => {
    const h = laes('frontend/admin-holdkamp.js');
    assert.match(h, /getElementById\('holdkampSection'\)\.style\.display === 'none'\) return ovOpdaterNu\(\);/);
    assert.match(h, /saetHtml\(b\.rows\[0\]/, 'kun hovedlinjen tegnes igen');
    for (const id of ['eg_${g.id}_', 'manualResult_${g.id}', 'manualS${s}t${hold}_${g.id}', 'woToggle_${g.id}', 'courtSelect_${g.id}']) {
        assert.ok(h.includes(id), id);
    }
});

test('et resultat indtastet i hånden viser alle sæt (før kun andet sæt af tre)', () => {
    const a = laes('frontend/admin-script.js');
    const fn = a.slice(a.indexOf('function orientHistorySetScoreNumbers('));
    const orient = new Function(`${fn.slice(0, fn.indexOf('\n}\n') + 2)}; return orientHistorySetScoreNumbers;`)();
    assert.deepEqual(orient('15-11 12-15 15-9', 'Anna'), ['15-11', '12-15', '15-9']);
    assert.deepEqual(orient('15-11 15-9', 'Anna'), ['15-11', '15-9']);
    assert.deepEqual(orient('Anna 15-11 Bo, Bo 15-12 Anna', 'Anna'), ['15-11', '12-15']);
});
