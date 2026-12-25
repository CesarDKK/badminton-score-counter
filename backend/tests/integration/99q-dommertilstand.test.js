/**
 * Dommertilstand gennem databasen: valget i holdkamp og turnering, noterne på banen,
 * adgang, en spiller, der trækker sig, og sedlen bagefter. Navnene er opdigtede.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { kald, opretKlub, enhedsToken } = require('./faelles');
const R = require('../../taeller/regler');

let K, tablet;
after(() => require('../../config/database').pool?.end());
const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
const dommer = async (bane, token = tablet) => kald(`/api/game-states/${bane}/dommer`, { host: K.host, token });

let ur = 1800000000000;
function nyKamp(p1, p2) {
    const st = R.nyKamp({ navne: { p1, p2 } });
    R.vaelgServer(st, 1); R.startKamp(st);
    st.dommer = R.nyDommer();
    return st;
}
const point = (st, tekst) => { for (const c of tekst) R.point(st, c === '1' ? 2 : 1, ur += 20000); };
let version = 0;
async function gem(bane, st, ekstra = {}) {
    const { history, matchStartTime, ...krop } = st;
    const r = await kald(`/api/game-states/${bane}`, { method: 'PUT', host: K.host, token: K.adminToken, body: {
        ...krop, matchStartTime: 'now', expectedVersion: version, taellerId: 'tablet-0000001', taellerNavn: 'Tablet', ...ekstra } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    version = r.body.version;
}

before(async () => {
    K = await opretKlub('dommerklub', 'Dommerklubben');
    tablet = await enhedsToken(K, 'court/1');
});

test('noterne gemmes, kan kun hentes af klubben og overlever en gemning uden dem', async () => {
    const st = nyKamp('Asta', 'Bo');
    point(st, '001');
    R.dommerNoter(st, 'G', 2, 1, ur);
    st.dommer.bolde = 3;
    version = 0;
    await gem(1, st);
    assert.deepEqual((await dommer(1)).body.dommer, st.dommer);
    const s = await kald('/api/game-states/1', { host: K.host, token: tablet });
    assert.ok(!/dommer|bolde/i.test(JSON.stringify(s.body)), 'ikke i den offentlige tilstand');
    assert.equal((await dommer(1, null)).status, 401);
    assert.equal((await dommer(1, await enhedsToken(K, 'tv/1'))).status, 403);
    // Uret og ældre tablets kender ikke feltet
    await gem(1, st, { dommer: undefined });
    assert.equal((await dommer(1)).body.dommer.bolde, 3);
});

test('almindelig kamp: en spiller trækker sig, og sedlen har kort, bolde og hvem', async () => {
    const st = nyKamp('Asta', 'Bo');
    point(st, '001');
    R.dommerNoter(st, 'G', 2, 1, ur);
    st.dommer.bolde = 3;
    R.dommerNoter(st, 'T', 2, 1, ur);
    await gem(1, st);
    const r = await kald('/api/game-states/1/result', { method: 'POST', host: K.host, token: tablet,
        body: { sets: [[2, 1]], winner: 1, walkover: false, expectedVersion: version } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const h = (await admin('/api/match-history/sedler')).body;
    const id = h.enkelt[0];
    const k = (await admin(`/api/match-history/seddel/enkelt/${id}`)).body;
    assert.equal(k.seddel.bolde, 3);
    assert.deepEqual(k.seddel.noter.map(x => x[1]), ['G', 'T']);
    assert.match(k.set_scores, /afsluttet før tid/);
    // Banen ryddes: næste kamp har ingen dommer
    await admin('/api/game-states/1', 'DELETE');
    assert.equal((await dommer(1)).body.dommer, null);
});

test('uden dommer kan en almindelig kamp stadig ikke få et resultat tastet', async () => {
    const st = nyKamp('Asta', 'Bo');
    st.dommer = null;
    point(st, '01');
    version = 0;
    await gem(1, st);
    const r = await kald('/api/game-states/1/result', { method: 'POST', host: K.host, token: tablet, body: { sets: [[5, 1]], winner: 1 } });
    assert.equal(r.body.code, 'not_planner_court');
    await admin('/api/game-states/1', 'DELETE');
});

test('holdkamp: til for alle, fra for én, og et nyt valg for alle gælder alle igen', async () => {
    const tm = (await admin('/api/team-matches', 'POST', { format: '4plus2', team1Name: 'A', team2Name: 'B', games: [
        { category: 'HS', gameNumber: 1, team1Player1: 'Ida', team2Player1: 'Ea' },
        { category: 'HS', gameNumber: 2, team1Player1: 'Per', team2Player1: 'Jan' }] })).body;
    const vis = async () => { const x = (await admin('/api/team-matches/active-all')).body.find(t => t.id === tm.id); return [!!x.dommer, ...x.games.map(g => !!g.dommer)]; };
    const saet = (body) => admin(`/api/team-matches/${tm.id}/dommer`, 'PUT', body);
    assert.deepEqual(await vis(), [false, false, false]);
    const spil = (await admin('/api/team-matches/active-all')).body.find(t => t.id === tm.id).games;
    await saet({ dommer: true, gameId: spil[1].id });
    assert.deepEqual(await vis(), [false, false, true]);
    await saet({ dommer: true });
    await saet({ dommer: false, gameId: spil[0].id });
    assert.deepEqual(await vis(), [true, false, true]);
    await admin(`/api/team-matches/${tm.id}/games/${spil[1].id}`, 'PUT', { courtNumber: 2, status: 'active' });
    assert.equal(!!(await kald('/api/team-matches/by-court/2', { host: K.host })).body.game.dommer, true);
    await saet({ dommer: false });
    assert.deepEqual(await vis(), [false, false, false]);
    assert.equal((await saet({ dommer: 'ja' })).status, 400);
    assert.equal((await saet({ dommer: true, gameId: 999999 })).status, 404);
    // Kun admin — ikke tabletten
    assert.ok([401, 403].includes((await kald(`/api/team-matches/${tm.id}/dommer`, { method: 'PUT', host: K.host, token: tablet, body: { dommer: true } })).status));
    // Ellers kan der ikke oprettes en turnering
    assert.equal((await admin(`/api/team-matches/${tm.id}`, 'DELETE')).status, 200);
});

test('turnering: samme valg, og banens tablet får det med kampen', async () => {
    const t = (await admin('/api/tournaments', 'POST', { name: 'Klubmesterskab', skaerme: { tilstand: false, visQr: false } })).body;
    const ny = async (a, b) => (await admin(`/api/tournaments/${t.id}/matches`, 'POST', { label: 'HS', doubles: false, side1Player1: a, side2Player1: b })).body.id;
    const [m1, m2] = [await ny('Ida', 'Ea'), await ny('Per', 'Jan')];
    const saet = (body) => admin(`/api/tournaments/${t.id}/dommer`, 'PUT', body);
    const vis = async () => { const x = (await admin('/api/tournaments/active')).body.find(y => y.id === t.id); return [x.dommer, ...[m1, m2].map(id => x.matches.find(m => m.id === id).dommer)]; };
    assert.deepEqual(await vis(), [false, false, false]);
    await saet({ dommer: true });
    await saet({ dommer: false, matchId: m1 });
    assert.deepEqual(await vis(), [true, false, true]);
    await admin(`/api/tournaments/${t.id}/matches/${m2}`, 'PUT', { courtNumber: 3, status: 'active' });
    const c = (await kald('/api/tournaments/court/3', { host: K.host })).body;
    assert.equal(!!c.tournament.matches[0].dommer, true);
    assert.equal((await saet({ dommer: true, matchId: 999999 })).status, 404);
});
