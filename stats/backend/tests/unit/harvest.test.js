/**
 * Indsamlingen mod opdigtede sider: kommende kampe tages fra kampprogrammet,
 * og spillede kampes holdsedler genbruges fra forrige hentning.
 */
const { test } = require('node:test');
const assert = require('node:assert');

const bpSti = require.resolve('../../badmintonplayer');
const aegte = require(bpSti);
let kald = {};
let resultat = '5-4';
let fejlPaa = null;

const S = (sub, team, kamp) => `return ShowStanding('${sub}', '2026', '100', '4', '8', '${team}', '${kamp}', '1', '');`;
const gammel = (() => { const d = new Date(Date.now() - 30 * 86400000); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}&#8209;${p(d.getUTCMonth() + 1)}&#8209;${d.getUTCFullYear()}`; })();
const programRaekke = (tid, nr, hj, ud, res) => `<tr><td>${tid}</td><td><a href="#" onclick="${S(5, '', nr)}">${nr}</a></td><td><a href="#" onclick="${S(3, 11, '')}">${hj}</a></td><td><a href="#" onclick="${S(3, 12, '')}">${ud}</a></td><td>Testby</td><td>Testhallen</td><td>${res}</td><td>-</td><td></td><td></td></tr>`;
const sider = {
    6: `<table><tr><td>Testby 1</td><td><a href="#" onclick="${S(2, '', '')}">U13 A, 6400 (4 spillere)</a></td></tr></table>`,
    2: `<table><tr><td><a href="#" onclick="${S(3, 11, '')}">Testby 1</a></td></tr></table>`,
    3: () => `<table>${programRaekke(`s&#248; ${gammel} 09:00`, '9001', 'Testby 1', 'Andeby 1', resultat)}${programRaekke('s&#248; 17&#8209;01&#8209;2099 11:00', '9002', 'Andeby 1', 'Testby 1', '-')}</table>`,
    5: () => `<table class='matchinfo'><tr><td>Tid</td><td>sø 01-01-2026 09:00</td></tr><tr><td>Resultat</td><td>${resultat}</td></tr></table>
<table class='matchresultschema'><tr><td></td><td>Testby 1</td><td>Andeby 1</td><td></td><td></td></tr>
<tr><td>1. S</td><td><a href='/DBF/Spiller/VisSpiller/#111'>Test Et</a></td><td><a href='/DBF/Spiller/VisSpiller/#222'>Test To</a></td><td>21 - 9</td><td></td></tr></table>`
};
require.cache[bpSti] = { id: bpSti, filename: bpSti, loaded: true, exports: { ...aegte,
    standing: async ({ subPage }) => {
        kald[subPage] = (kald[subPage] || 0) + 1;
        if (fejlPaa === subPage) throw new Error('timeout');
        const s = sider[subPage];
        return typeof s === 'function' ? s() : s;
    } } };
const { harvestClub } = require('../../harvest');
const hent = (forrige) => { kald = {}; return harvestClub({ clubId: '1', clubName: 'Testby', season: '2026', forrige }); };

test('kommende kamp tages fra programmet uden at hente en holdseddel', async () => {
    const r = await hent(null);
    assert.strictEqual(kald[5], 1);
    assert.deepStrictEqual(r.kampe.map((k) => [k.kampnr, !!k.kommende, k.side]), [['9001', false, 'hjemme'], ['9002', true, 'ude']]);
    assert.strictEqual(r.kampe[1].sted, 'Testhallen');
    assert.strictEqual(r.deltagelser.length, 1);
});

test('en gammel spillet kamp med uændret resultat hentes ikke igen', async () => {
    const foerste = await hent(null);
    const anden = await hent(foerste);
    assert.strictEqual(kald[5] || 0, 0);
    assert.strictEqual(anden.genbrugt, 1);
    assert.deepStrictEqual(anden.kampe, foerste.kampe);
    assert.deepStrictEqual(anden.deltagelser, foerste.deltagelser);
});

test('ændret resultat eller andet klubnavn giver ny hentning', async () => {
    const foerste = await hent(null);
    resultat = '4-5';
    const rettet = await hent(foerste);
    assert.strictEqual(kald[5], 1);
    assert.strictEqual(rettet.kampe[0].resultat, '4-5');
    await hent({ ...rettet, klub: 'En anden klub' });
    assert.strictEqual(kald[5], 1);
});

test('findFaellesskab: tager kun holdet, når der er præcis ét at vælge', () => {
    const { findFaellesskab } = require('../../harvest');
    const h = (navn) => ({ navn, teamID: navn });
    assert.strictEqual(findFaellesskab([h('Solrød 1'), h('GSB/LBK 1'), h('Hvidovre 1')], 'Lyngby 1', 'Lyngby').navn, 'GSB/LBK 1');
    // To fællesskaber: holdnummeret afgør det
    assert.strictEqual(findFaellesskab([h('ABC/DEF 1'), h('GSB/LBK 2')], 'Lyngby 2', 'Lyngby').navn, 'GSB/LBK 2');
    // Samme nummer: forbogstavet afgør det
    assert.strictEqual(findFaellesskab([h('ABC/DEF 1'), h('GSB/LBK 1')], 'Lyngby 1', 'Lyngby').navn, 'GSB/LBK 1');
    assert.strictEqual(findFaellesskab([h('Team Slagelse/Skælskør 1'), h('ABC/DEF 1')], 'Skælskør 1', 'Skælskør').navn, 'Team Slagelse/Skælskør 1');
    // Stadig tvetydigt, eller slet intet fællesskab: intet hold
    assert.strictEqual(findFaellesskab([h('LAB/CDE 1'), h('GSB/LBK 1')], 'Lyngby 1', 'Lyngby'), null);
    assert.strictEqual(findFaellesskab([h('Solrød 1'), h('Hvidovre 1')], 'Lyngby 1', 'Lyngby'), null);
});

test('holdfællesskab findes som klubbens hold, og dets spillere tælles med', async () => {
    const gem = { 2: sider[2], 3: sider[3], 5: sider[5] };
    resultat = '5-4';
    sider[2] = `<table><tr><td><a href="#" onclick="${S(3, 12, '')}">Andeby 1</a></td><td><a href="#" onclick="${S(3, 11, '')}">ABC/TBK 1</a></td></tr></table>`;
    sider[3] = () => `<table>${programRaekke(`s&#248; ${gammel} 09:00`, '9001', 'ABC/TBK 1', 'Andeby 1', resultat)}</table>`;
    sider[5] = () => gem[5]().replace('<td>Testby 1</td>', '<td>ABC/TBK 1</td>');
    try {
        const r = await hent(null);
        assert.deepStrictEqual(r.hold.map((h) => [h.navn, h.faellesskab]), [['ABC/TBK 1', true]]);
        assert.strictEqual(r.kampe[0].side, 'hjemme');
        assert.deepStrictEqual(r.deltagelser.map((d) => [d.spillerId, d.hold]), [['111', 'ABC/TBK 1']]);
    } finally { Object.assign(sider, gem); }
});

test('afvisning opstrøms stopper indsamlingen i stedet for at prøve næste kamp', async () => {
    const gem = require.cache[bpSti].exports.standing;
    let femmere = 0;
    require.cache[bpSti].exports.standing = async (a) => {
        if (a.subPage === 5) { femmere++; const e = new Error('afvist'); e.afvist = true; throw e; }
        return gem(a);
    };
    try {
        await assert.rejects(() => hent(null), /afvist/);
        assert.strictEqual(femmere, 1);
    } finally { require.cache[bpSti].exports.standing = gem; }
});

test('et fejlet opslag får ikke kampen til at forsvinde', async () => {
    resultat = '5-4';
    const foerste = await hent(null);
    // Ny hentning, hvor holdsedlen fejler (resultatet er rettet, så den gamle ikke bare genbruges)
    resultat = '6-3'; fejlPaa = 5;
    const medGammel = await hent(foerste);
    const uden = await hent(null);
    fejlPaa = null;
    assert.strictEqual(medGammel.kampe.length, 2);
    assert.strictEqual(medGammel.kampe[0].resultat, '6-3');
    assert.strictEqual(medGammel.deltagelser.length, 1);
    assert.strictEqual(medGammel.fejlede, 1);
    assert.deepStrictEqual([uden.kampe[0].kampnr, uden.kampe[0].fejl, uden.kampe[0].hjemme, uden.kampe[0].resultat], ['9001', undefined, 'Testby 1', '6-3']);
    // … og næste gang hentes den rigtigt
    const igen = await hent(medGammel);
    assert.strictEqual(kald[5], 1);
    assert.strictEqual(igen.fejlede, 0);
    resultat = '4-5';
});
