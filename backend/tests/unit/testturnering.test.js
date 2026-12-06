/**
 * Testturneringen (config/testTurnering.js) — en "falsk Tournament Software"
 * i serveren, så turneringsdelen kan prøves i prod uden en rigtig turnering
 * (Jesper 2026-12-02). Den går gennem den normale import og opdatering:
 * - programmet bygges af kilde-id'et (start, størrelse, baner) og er det samme
 *   ved hver opdatering; spillerne er opdigtede, klubberne rigtige
 * - Testhallen: næste runde får navne (og Swiss-rækken en ny runde), når en
 *   kamp er færdig OG har flueben i "Tastet"
 * - Anden hal spiller sig selv: resultat 25 min efter planlagt tid
 * - TS hentes aldrig; ingen natpause; slettes et døgn efter start; ikke i historikken
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const db = require('../../config/database');
let svar = async () => [];
let kald = [];
db.query = async (sql, params) => { kald.push({ sql, params }); return svar(sql, params); };
db.queryOne = async (sql, params) => { const r = await db.query(sql, params); return (Array.isArray(r) ? r[0] : r) || null; };

const tt = require('../../config/testTurnering');
const imp = require('../../routes/importTournament');
const tournaments = require('../../routes/tournaments');

const NU = new Date('2026-12-02T14:00:00+01:00').getTime();
const MIN = 60000;
const id = (o = {}) => tt.nytId({ startOmMin: 0, stor: false, baner: 8, nu: NU, ...o });
const efter = (g, kat, runde) => g.matches.filter(m => m.category === kat && (runde === undefined || m.round === runde));

// Rækker i databasen, som importen ville lave dem (aflyste importeres ikke)
function raekker(g) {
    return g.matches.filter(m => m.tsStatus !== 'aflyst').map((m, i) => ({
        id: i + 1, source_match_id: m.sourceMatchId, doubles: m.doubles ? 1 : 0, planned_time: m.plannedAt,
        side1_player1: m.side1Player1 || null, side1_player2: m.side1Player2 || null,
        side2_player1: m.side2Player1 || null, side2_player2: m.side2Player2 || null,
        status: m.tsStatus ? 'finished' : 'pending', winner_team: m.tsWinner, set_scores: null,
        ts_tastet: m.tsStatus ? 1 : 0
    }));
}
const spil = (rows, sourceId, vinder = 1, tastet = true) => {
    const r = rows.find(x => x.source_match_id === sourceId);
    Object.assign(r, { status: 'finished', winner_team: vinder, set_scores: 'A 21-10 B, A 21-12 B', ts_tastet: tastet ? 1 : 0 });
};

test('kilde-id: starttid (rundet til 5 min), størrelse og baner — og intet andet godtages', () => {
    const a = id({ startOmMin: 32 });
    assert.ok(tt.erTest(a), a);
    const p = tt.laesId(a);
    assert.equal(p.startMs, NU + 30 * MIN);
    assert.equal(p.stor, false);
    assert.equal(p.baner, 8);
    assert.equal(tt.laesId(id({ stor: true, baner: 40 })).baner, 20, 'højst 20 baner');
    assert.ok(a.length <= 64, 'passer i source_tournament_id');
    for (const x of ['4902eaeb-1b2c-491d-8c8b-0e187dec6745', 'test-', 'test-abc-x-8', 'test-abc-s-8; DROP', null]) {
        assert.equal(tt.erTest(x), false, String(x));
    }
});

test('programmet er det samme ved hver opdatering; navne er unikke og har en rigtig klub', () => {
    const a = tt.generer(id(), { nu: NU });
    const b = tt.generer(id(), { nu: NU + 5 * MIN });
    assert.deepEqual(a.matches.map(m => m.sourceMatchId), b.matches.map(m => m.sourceMatchId));
    assert.deepEqual(a.matches.map(m => m.side1Player1), b.matches.map(m => m.side1Player1));
    assert.equal(new Set(a.matches.map(m => m.sourceMatchId)).size, a.matches.length, 'kilde-id er unikke');
    assert.match(a.tournamentName, /^TEST – lille testturnering kl\. 14:00$/);
    assert.equal(a.days.length, 1);
    assert.equal(a.days[0].date, '2026-12-02');
    assert.deepEqual(a.locations.map(l => l.name), [tt.HAL1, tt.HAL2]);

    const klubber = tt.klubNavne();
    const spillere = new Map();
    for (const m of a.matches) {
        for (const s of [...m.side1, ...m.side2]) {
            assert.ok(klubber.has(s.clubId), s.name);
            if (spillere.has(s.playerId)) assert.equal(spillere.get(s.playerId), s.name);
            spillere.set(s.playerId, s.name);
        }
        assert.equal(m.plannedAt, `${m.day} ${m.plannedTime}`);
        assert.equal(m.doubles, /\b(HD|DD|MD)\b/.test(m.category));
    }
    assert.equal(new Set(spillere.values()).size, spillere.size, 'to spillere har aldrig samme navn');
    // Rigtige klubber (logoerne) — og én opdigtet uden logo
    assert.ok(tt.KLUBBER.includes('Lyngby Badminton Klub'));
    assert.ok(tt.KLUBBER.includes('Fjordby Badmintonklub'));
});

test('lille og stor: rækker, walkover, aflyst og begge haller', () => {
    const lille = tt.generer(id(), { nu: NU });
    const stor = tt.generer(id({ stor: true }), { nu: NU });
    assert.ok(lille.matches.length >= 28 && lille.matches.length <= 40, `lille: ${lille.matches.length}`);
    assert.ok(stor.matches.length >= 80, `stor: ${stor.matches.length}`);
    for (const g of [lille, stor]) {
        assert.equal(g.matches.filter(m => m.tsStatus === 'walkover').length, 1);
        assert.equal(g.matches.filter(m => m.tsStatus === 'aflyst').length, 1);
        assert.ok(g.matches.some(m => m.location === tt.HAL2));
        assert.ok(g.matches.some(m => m.round === '' && m.sourceMatchId.includes('#?#')), 'Swiss uden runde, som på TS');
        assert.ok(g.matches.some(m => m.round === 'Semifinale' && !m.side1Player1), 'udslagskampe med "?"');
    }
});

test('tiderne: aldrig flere kampe end baner i et tidsrum, og en runde først efter den forrige', () => {
    const g = tt.generer(id({ stor: true, baner: 6 }), { nu: NU });
    const pr = new Map();
    for (const m of g.matches) {
        const k = `${m.location}|${m.plannedAt}`;
        pr.set(k, (pr.get(k) || 0) + 1);
    }
    for (const [k, n] of pr) assert.ok(n <= (k.startsWith(tt.HAL1) ? 6 : 4), `${k}: ${n}`);
    const kvart = efter(g, 'U15 DD A', 'Kvartfinale').map(m => m.plannedAt).sort().pop();
    const semi = efter(g, 'U15 DD A', 'Semifinale').map(m => m.plannedAt).sort()[0];
    assert.ok(semi > kvart, `${kvart} → ${semi}`);
});

test('Testhallen: næste runde får navne, når kampen er færdig OG tastet', () => {
    const g0 = tt.generer(id(), { nu: NU });
    const rows = raekker(g0);
    const kvart = efter(g0, 'U15 DD A', 'Kvartfinale');
    const semiNavn = () => efter(tt.generer(id(), { nu: NU + 30 * MIN, rows }), 'U15 DD A', 'Semifinale')[0].side1Player1;

    spil(rows, kvart[0].sourceMatchId, 2, false);
    assert.equal(semiNavn(), '', 'færdig, men ikke tastet: TS ved det ikke endnu');
    spil(rows, kvart[0].sourceMatchId, 2, true);
    assert.equal(semiNavn(), kvart[0].side2Player1, 'tastet: vinderen står i semifinalen');
    // Walkover fra start: vinderen er med i semifinalen med det samme
    const wo = g0.matches.find(m => m.tsStatus === 'walkover');
    assert.ok(efter(g0, wo.category, 'Semifinale').some(m => m.side2Player1 === wo.side1Player1));
});

test('Swiss: næste runde kommer først, når hele runden er tastet — uden omkampe', () => {
    const g0 = tt.generer(id(), { nu: NU });
    const rows = raekker(g0);
    const r1 = efter(g0, 'U11 HS');
    assert.equal(r1.length, 3, 'kun første runde');
    spil(rows, r1[0].sourceMatchId, 1);
    spil(rows, r1[1].sourceMatchId, 2);
    assert.equal(efter(tt.generer(id(), { nu: NU, rows }), 'U11 HS').length, 3, 'mangler en kamp');
    spil(rows, r1[2].sourceMatchId, 1);
    const g1 = tt.generer(id(), { nu: NU, rows });
    const alle = efter(g1, 'U11 HS');
    assert.equal(alle.length, 6, 'anden runde er kommet');
    assert.deepEqual(alle.slice(0, 3).map(m => m.sourceMatchId), r1.map(m => m.sourceMatchId), 'første rundes id er de samme');
    const moedt = new Set(r1.map(m => [m.side1Player1, m.side2Player1].sort().join('|')));
    for (const m of alle.slice(3)) {
        assert.ok(!moedt.has([m.side1Player1, m.side2Player1].sort().join('|')), 'ingen omkamp');
        assert.ok(m.side1Player1 && m.side2Player1);
    }
});

test('Anden hal spiller sig selv: resultat 25 min efter planlagt tid', () => {
    const k = (nu) => efter(tt.generer(id(), { nu }), 'Senior HS M', 'Kvartfinale')[0];
    assert.equal(k(NU + 24 * MIN).tsStatus, '');
    const r = k(NU + 25 * MIN);
    assert.equal(r.tsStatus, 'spillet');
    assert.ok(r.tsWinner === 1 || r.tsWinner === 2);
    assert.ok(r.tsSets.length >= 2 && r.tsSets.length <= 3);
    const vundne = r.tsSets.filter(([a, b]) => (r.tsWinner === 1 ? a > b : b > a)).length;
    assert.equal(vundne, 2, 'vinderen har vundet to sæt');
});

test('importen henter aldrig fra Tournament Software for en testturnering', async () => {
    const ægteFetch = global.fetch;
    global.fetch = async () => { throw new Error('TS må ikke kaldes'); };
    try {
        const a = await imp.fetchAndParseTournamentMatches(id(), null);
        assert.ok(a.matches.length > 0);
        const klubber = await imp.resolveClubNames(id(), a.matches);
        assert.ok([...klubber.values()].every(k => tt.KLUBBER.includes(k)));
        assert.ok(klubber.size > 3);
    } finally {
        global.fetch = ægteFetch;
    }
});

test('opdateringen: tastet kvartfinale udfylder semifinalen, og Swiss-runde 2 tilføjes', async () => {
    const g0 = tt.generer(id(), { nu: NU });
    const rows = raekker(g0);
    const kvart = efter(g0, 'U13 HS A', 'Kvartfinale');
    spil(rows, kvart[2].sourceMatchId, 1);
    for (const m of efter(g0, 'U11 HS')) spil(rows, m.sourceMatchId, 1);
    let næsteId = 1000;
    svar = async (sql) => {
        if (/FROM tournament_matches\s+WHERE tournament_id = \?\s+ORDER BY/.test(sql)) return rows;
        if (/SELECT source_locations/.test(sql)) return [{ source_locations: null }];
        if (/^UPDATE|^\s*UPDATE/.test(sql)) return { affectedRows: 1 };
        if (/MAX\(match_order\)/.test(sql)) return [{ max_order: rows.length }];
        if (/INSERT INTO tournament_matches/.test(sql)) return { insertId: næsteId++ };
        return [];
    };
    kald = [];
    const ægteFetch = global.fetch;
    global.fetch = async () => { throw new Error('TS må ikke kaldes'); };
    try {
        const r = await tournaments.syncTournamentCore({ id: 7, source_tournament_id: id() }, { skipClubs: true, idag: '2026-12-02' });
        assert.equal(r.added, 3, 'Swiss-runde 2 (tre kampe) er tilføjet');
        const semi = rows.find(x => x.source_match_id === efter(g0, 'U13 HS A', 'Semifinale')[1].sourceMatchId);
        const upd = kald.find(k => /^\s*UPDATE tournament_matches SET/.test(k.sql) && k.params[k.params.length - 1] === semi.id);
        assert.ok(upd, 'semifinalen er opdateret');
        assert.ok(upd.params.includes(kvart[2].side1Player1), 'med vinderens navn');
        assert.equal(r.newCandidates.length, 0);
    } finally {
        global.fetch = ægteFetch;
        svar = async () => [];
    }
});

test('ingen natpause for en testturnering; den slettes et døgn efter start', async () => {
    const p = (o) => tournaments.autoPlan({ nu: 1000, dato: '2026-12-02', time: 23, dage: ['2026-12-02'], tidligere: null, ...o });
    assert.equal(p({}).pause, 'nat');
    assert.equal(p({ test: true }).koer, true);

    const gammel = tt.nytId({ startOmMin: 0, nu: NU - 25 * 60 * MIN });
    assert.equal(tt.udloebet(gammel, NU), true);
    assert.equal(tt.udloebet(id(), NU + 23 * 60 * MIN), false);
    svar = async (sql) => (/source_tournament_id LIKE 'test-%'/.test(sql) && /^SELECT/.test(sql.trim())
        ? [{ id: 3, source_tournament_id: gammel }, { id: 4, source_tournament_id: id() }] : []);
    kald = [];
    await tournaments.runTournamentAutoSync('test', new Date(NU));
    const slet = kald.filter(k => /DELETE FROM tournaments WHERE id = \?/.test(k.sql));
    assert.deepEqual(slet.map(k => k.params[0]), [3]);
    svar = async () => [];
});

test('testturneringer er ikke med i historikken og eksporten', () => {
    const kilde = fs.readFileSync(path.join(__dirname, '../../routes/tournaments.js'), 'utf8');
    assert.match(kilde, /FROM tournaments t WHERE status = 'finished' AND \$\{IKKE_TEST\}/);
    assert.match(kilde, /WHERE m\.status = 'finished' AND \$\{IKKE_TEST\}/);
    assert.match(kilde, /const IKKE_TEST = "\(t\.source_tournament_id IS NULL OR t\.source_tournament_id NOT LIKE 'test-%'\)"/);
});

test('kontrolcenteret: klub og logo ved spillerne; TEST-mærke', () => {
    const kc = fs.readFileSync(path.join(__dirname, '../../../frontend/admin-turnering.js'), 'utf8').replace(/\r/g, '');
    const a = kc.indexOf('const kcManglerNavn = ');
    const b = kc.indexOf('// "U15 A HD — Kvartfinale"');
    const LogoMatch = require('../../../frontend/js/logo-match.js');
    const ctx = {
        window: { LogoMatch }, LogoMatch,
        escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
        _adminLogoCache: [{ id: 5, club_name: 'Gentofte', aliases: null, url: '/uploads/g.png' }],
        _adminPlayerLogos: [],
        _adminClubByName: { 'anna holm': 'Gentofte Badminton Klub', 'bo lund': 'Gentofte Badminton Klub', 'eva kro': 'Fjordby Badmintonklub' }
    };
    require('vm').runInNewContext('const kcEsc = (s) => escapeHtml(String(s ?? ""));\n' + kc.slice(a, b)
        + '\nthis.hold = kcHold; this.linje = kcNavnLinje; this.kort = kcKortKlub;', ctx);
    const double = { doubles: 1, side1_player1: 'Anna Holm', side1_player2: 'Bo Lund', side2_player1: 'Eva Kro', side2_player2: '?' };
    const s1 = ctx.hold(double, 1, 'klub');
    assert.equal((s1.match(/<img /g) || []).length, 1, 'samme klub: ét logo');
    assert.match(s1, /<span class="kc-klub" title="Gentofte Badminton Klub">Gentofte<\/span>/);
    const s2 = ctx.hold(double, 2, 'klub');
    assert.doesNotMatch(s2, /<img /, 'klub uden logo');
    assert.match(s2, />Fjordby<\/span>/);
    assert.equal(ctx.hold(double, 1), 'Anna Holm / Bo Lund', 'uden klub som før');
    assert.doesNotMatch(ctx.hold(double, 1, 'logo'), /kc-klub/);
    assert.match(ctx.linje('Anna Holm'), /<img class="kc-logo" src="\/uploads\/g.png"[^>]*><span class="kc-navn__tekst">Anna Holm<\/span><span class="kc-klub"/);
    assert.match(ctx.linje('?'), /kc-ukendt/);
    // Har et af kortets navne et logo, får de andre en tom plads (navnene på linje)
    assert.match(ctx.linje('Eva Kro', '', true), /^<div class="kc-navn"><span class="kc-logo kc-logo--tom"><\/span><span class="kc-navn__tekst">Eva Kro/);
    assert.doesNotMatch(ctx.linje('Eva Kro'), /kc-logo--tom/);
    assert.equal(ctx.kort('Taastrup TIK'), 'Taastrup TIK');
    // Brugt på banekortet, i "Klar til bane", ved den ledige bane og i køen
    assert.match(kc, /navne\.map\(x => kcNavnLinje\(x, ` title=/);
    assert.match(kc, /<div class="kc-kamp__navne">\$\{kcNavne\(m, 0, 'klub'\)\}<\/div>/);
    assert.match(kc, /kcHold\(m, 1, 'klub'\)\}<\/b> <i>mod<\/i>/);
    assert.match(kc, /kcHold\(m, 1, 'logo'\)/);
    // … og i vælgeren "Anden kamp" / "Vælg kamp" / "Sæt næste kamp i kø" (Jesper 2026-12-02)
    assert.match(kc, /<span><b>\$\{kcHold\(m, 1, 'klub'\)\} <i>mod<\/i> \$\{kcHold\(m, 2, 'klub'\)\}<\/b><small>/);
    // Klubben kan søges frem
    const soeg = kc.slice(kc.indexOf('function kcSoegetekst('), kc.indexOf('// "lør 13:40"'));
    assert.match(soeg, /map\(kcKlub\)/);
    assert.match(kc, /kcErTest\(t\) \? `<span class="maerke maerke--afventer kc-test"/);
});
