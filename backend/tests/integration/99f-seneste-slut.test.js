/**
 * Oversigt i admin: GET /api/match-history/seneste-slut giver ét tidspunkt pr.
 * bane — den seneste af enkelte kampe, turneringskampe og holdkampe — og kun for
 * klubbens egne admins.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken } = require('./faelles');

test('seneste slut pr. bane på tværs af kilderne, kun den seneste uge', async () => {
    const K = await opretKlub('sidstslut', 'Seneste slut-test');
    const admin = (sti, method = 'GET', body) => kald(sti, { method, host: K.host, token: K.adminToken, body });
    assert.deepEqual((await admin('/api/match-history/seneste-slut')).body, {});

    const t = (await admin('/api/tournaments', 'POST', { name: 'T' })).body.id;
    const kamp = async (bane, timer) => {
        const { body } = await admin(`/api/tournaments/${t}/matches`, 'POST', { doubles: false, side1Player1: 'A', side2Player1: 'B' });
        await rodQuery(K.db, `UPDATE tournament_matches SET status = 'finished', court_number = ?, finished_at = UTC_TIMESTAMP() - INTERVAL ? HOUR WHERE id = ?`, [bane, timer, body.id]);
    };
    await kamp(2, 5);
    await kamp(2, 2);
    await kamp(3, 24 * 9);   // for længe siden
    const [bane1] = await rodQuery(K.db, 'SELECT id FROM courts WHERE court_number = 1');
    await rodQuery(K.db, `INSERT INTO match_history (court_id, winner_name, loser_name, games_won, duration, match_date) VALUES (?, 'A', 'B', '2-0', '10:00', UTC_TIMESTAMP() - INTERVAL 1 HOUR)`, [bane1.id]);

    const r = await admin('/api/match-history/seneste-slut');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ['1', '2']);
    const timer = (n) => Math.round((Date.now() - new Date(r.body[n])) / 3600000);
    assert.equal(timer(1), 1);
    assert.equal(timer(2), 2);

    assert.equal((await kald('/api/match-history/seneste-slut', { host: K.host })).status, 401);
    const tablet = await enhedsToken(K, 'court/1');
    assert.ok([401, 403].includes((await kald('/api/match-history/seneste-slut', { host: K.host, token: tablet })).status));
});
