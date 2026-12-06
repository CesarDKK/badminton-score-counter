// U9-halvbaner (docs/u9-halvbaner.md): navne, gyldige baner, banevælgere,
// synlighed og reglerne for at dele / gøre banen hel.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const Halvbaner = require(path.join(__dirname, '../../../frontend/js/halvbaner.js'));

const delt3 = { courtCount: 6, u9Halvbaner: [3] };

test('frontend: banenavn — 3A/3B, når bane 3 er delt, ellers bare 3', () => {
    assert.equal(Halvbaner.banenavn(3, delt3), '3A');
    assert.equal(Halvbaner.banenavn(103, delt3), '3B');
    assert.equal(Halvbaner.banenavn(4, delt3), '4');
    assert.equal(Halvbaner.banenavn(3, { courtCount: 6 }), '3');
    assert.equal(Halvbaner.banenavn(3, null), '3', 'historik: ingen indstillinger — ingen "A"');
    assert.equal(Halvbaner.fysiskNr(103), 3);
    assert.equal(Halvbaner.halvBNr(3), 103);
    assert.equal(Halvbaner.halvBNr(103), 103);
});

test('frontend: erGyldigBane — 103 findes kun, mens bane 3 er delt', () => {
    assert.ok(Halvbaner.erGyldigBane(3, delt3));
    assert.ok(Halvbaner.erGyldigBane(103, delt3));
    assert.ok(!Halvbaner.erGyldigBane(104, delt3));
    assert.ok(!Halvbaner.erGyldigBane(103, { courtCount: 6 }));
    assert.ok(!Halvbaner.erGyldigBane(7, delt3));
    assert.ok(!Halvbaner.erGyldigBane(103, { courtCount: 2, u9Halvbaner: [3] }), 'banen er fjernet med antal baner');
    assert.ok(!Halvbaner.erGyldigBane(0, delt3));
});

test('frontend: baneValg — en delt bane giver to valg', () => {
    assert.deepEqual(Halvbaner.baneValg(delt3, 4).map(v => v.navn), ['1', '2', '3A', '3B', '4']);
    assert.deepEqual(Halvbaner.baneValg(delt3, 4).map(v => v.nr), [1, 2, 3, 103, 4]);
    assert.equal(Halvbaner.baneValg({ courtCount: 2 }).length, 2);
});

test('backend: banenavn og synligBane kender halvbanerne', () => {
    const baner = require('../../config/baner');
    assert.equal(baner.banenavn(103), '3B');
    assert.equal(baner.banenavn(3, true), '3A');
    assert.equal(baner.banenavn(3, [3, 5]), '3A');
    assert.equal(baner.banenavn(4, [3, 5]), '4');
    assert.match(baner.synligBane('c'), /c\.court_number > 100/);
    assert.match(baner.synligBane(), /hb\.court_number = courts\.court_number - 100 AND hb\.u9_delt = TRUE/);
    assert.doesNotMatch(baner.fysiskSynligBane('c'), /> 100/);
});

// halvbaner.js med en falsk database: svarene styres pr. SQL
function halvbanerMed(svar) {
    const stub = (rel, exports) => {
        const sti = require.resolve(rel);
        require.cache[sti] = { id: sti, filename: sti, loaded: true, exports };
    };
    const kald = [];
    const haendelser = [];
    const find = (sql, params) => {
        for (const [re, v] of svar) if (re.test(sql)) return typeof v === 'function' ? v(params) : v;
        return undefined;
    };
    stub('../../config/database', {
        query: async (sql, params) => { kald.push({ sql, params }); return find(sql, params) ?? []; },
        queryOne: async (sql, params) => { kald.push({ sql, params }); return find(sql, params) ?? null; }
    });
    stub('../../events/gameStateEvents', {
        publishGameStateChange: (req, nr, type) => haendelser.push(`${type}:${nr}`),
        publishConfigChange: (req, type) => haendelser.push(`config:${type}`)
    });
    stub('../../routes/matchSessionTokens', { invalidateCourtTokens: async (nr) => haendelser.push(`tokens:${nr}`) });
    delete require.cache[require.resolve('../../config/halvbaner')];
    return { h: require('../../config/halvbaner'), kald, haendelser };
}

test('double på en halvbane afvises — medmindre admin har bekræftet', async () => {
    const { h } = halvbanerMed([[/u9_delt = TRUE AND/, [{ court_number: 3 }]]]);
    const afvist = await h.doubleHalvbaneAfvist(103, true, undefined);
    assert.equal(afvist.code, 'halvbane_double');
    assert.match(afvist.error, /Bane 3B er en U9-halvbane/);
    assert.equal(await h.doubleHalvbaneAfvist(3, true, true), null, 'bekræftet');
    assert.equal(await h.doubleHalvbaneAfvist(3, false), null, 'single');
    assert.equal(await h.doubleHalvbaneAfvist(4, true), null, 'ikke delt');
});

test('gør hel: afvises (409), mens der spilles på 3B — "når færdig" huskes i stedet', async () => {
    const { h, kald, haendelser } = halvbanerMed([
        [/SELECT id, u9_delt FROM courts/, { id: 7, u9_delt: 1 }],
        [/FROM courts c JOIN game_states gs/, (p) => (p[0] === 103 ? { player1_name: 'Anna', player2_name: 'Bo' } : null)]
    ]);
    const svar = await h.gorHel(3, {});
    assert.equal(svar.http, 409);
    assert.equal(svar.code, 'halvbane_i_brug');
    assert.match(svar.fejl, /3B \(kamp i gang: Anna – Bo\)/);
    assert.ok(!kald.some(k => /SET u9_delt = FALSE/.test(k.sql)), 'banen er stadig delt');

    const senere = await h.gorHel(3, {}, { naarFaerdig: true });
    assert.ok(!senere.fejl);
    assert.ok(kald.some(k => /SET u9_hel_naar_faerdig = TRUE WHERE id = \?/.test(k.sql)));
    assert.deepEqual(haendelser, ['config:settings']);
});

test('gør hel: ledige halvdele — 3B ryddes, og skærmene får besked', async () => {
    const { h, kald, haendelser } = halvbanerMed([
        [/SELECT id, u9_delt FROM courts/, { id: 7, u9_delt: 1 }],
        [/SELECT id FROM courts WHERE court_number = \?/, { id: 70 }]
    ]);
    const svar = await h.gorHel(3, {});
    assert.ok(!svar.fejl);
    assert.ok(kald.some(k => /DELETE FROM game_states WHERE court_id = \?/.test(k.sql) && k.params[0] === 70));
    assert.ok(kald.some(k => /SET u9_delt = FALSE/.test(k.sql)));
    assert.deepEqual(haendelser, ['tokens:103', 'config:settings', 'assignment:3', 'reset:103']);
});

test('del bane: 3B oprettes med banens spilform, og halvbaner kan ikke deles', async () => {
    const { h, kald } = halvbanerMed([
        [/SELECT id, u9_delt, game_mode FROM courts/, { id: 7, u9_delt: 0, game_mode: '21' }]
    ]);
    await h.delBane(3, {});
    const ny = kald.find(k => /INSERT INTO courts/.test(k.sql));
    assert.deepEqual(ny.params, [103, '21']);
    assert.ok(kald.some(k => /SET u9_delt = TRUE, u9_delt_siden = NOW\(\)/.test(k.sql)));
    assert.equal((await h.delBane(103, {})).http, 400);
});

test('auto-nulstilling: efter 2 timer uden kampe, eller når admin bad om det', async () => {
    const { h, kald } = halvbanerMed([
        [/AS gammel/, [{ court_number: 3, u9_hel_naar_faerdig: 0, gammel: 1 },
            { court_number: 5, u9_hel_naar_faerdig: 0, gammel: 0 },
            { court_number: 6, u9_hel_naar_faerdig: 1, gammel: 0 }]],
        [/SELECT id, u9_delt FROM courts/, (p) => ({ id: p[0] * 10, u9_delt: 1 })]
    ]);
    const log = console.log; console.log = () => {};
    try { assert.deepEqual(await h.tjekHalvbaner({}), [3, 6]); } finally { console.log = log; }
    assert.match(h.sidstBrugtSql(), /INTERVAL 120 MINUTE/);
    assert.ok(!kald.some(k => /SET u9_delt = FALSE/.test(k.sql) && k.params[0] === 50));
});
