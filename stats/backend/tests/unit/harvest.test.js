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
