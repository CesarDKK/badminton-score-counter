/**
 * Gennemgangen december 2026, pakke 2, gennem databasen: tabletten sender et
 * resultat igen, til den får svar — kamphistorikken får kun én række, og en
 * forsinket kamp får sin rigtige tid og kobles ikke til banens næste kamp.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { kald, rodQuery, opretKlub, enhedsToken } = require('./faelles');

let K, tablet;
const send = (ekstra = {}) => kald('/api/match-history', { method: 'POST', host: K.host, token: tablet, body: {
    courtId: 3, winnerName: 'Anna', loserName: 'Berit', gamesWon: '2-0', duration: '21:30', setScores: 'Anna 15-3 Berit, Anna 15-9 Berit', ...ekstra } });
const bane = (body) => kald('/api/game-states/3', { method: 'PUT', host: K.host, token: tablet, body });
const raekker = () => rodQuery(K.db, 'SELECT *, TIMESTAMPDIFF(SECOND, match_date, NOW()) AS alder FROM match_history ORDER BY id');
const koblet = async () => (await rodQuery(K.db, 'SELECT gs.result_history_id AS id FROM game_states gs JOIN courts c ON c.id = gs.court_id WHERE c.court_number = 3'))[0].id;

before(async () => {
    K = await opretKlub('pakketo', 'Pakke 2-klubben');
    tablet = await enhedsToken(K, 'court/3');
});

test('samme kamp-id giver én række; uden id som før', async () => {
    const a = await send({ klientId: 'kabcdefgh1' });
    const b = await send({ klientId: 'kabcdefgh1', alderSek: 40 });
    assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify(b.body));
    assert.equal(b.body.id, a.body.id);
    assert.equal(b.body.uaendret, true);
    assert.equal((await raekker()).length, 1);
    await send(); await send();
    assert.equal((await raekker()).length, 3);
});

test('en forsinket kamp får sin tid og kobles ikke til den kamp, der spilles nu', async () => {
    const p = (name, score, games) => ({ name, score, games });
    assert.equal((await bane({ player1: p('Carl', 4, 0), player2: p('Dorte', 2, 0), matchStartTime: 'now' })).status, 200);
    const r = await send({ klientId: 'kabcdefgh2', alderSek: 600 });
    assert.equal(r.status, 200);
    const ny = (await raekker()).find(x => x.id === r.body.id);
    assert.ok(Math.abs(ny.alder - 600) < 10, String(ny.alder));
    assert.equal(await koblet(), null);

    // Er det kampen, der står afgjort på banen, kobles den ("Fortryd" sletter den igen)
    assert.equal((await bane({ player1: p('Berit', 0, 0), player2: p('Anna', 0, 2), matchCompleted: true })).status, 200);
    const s = await send({ klientId: 'kabcdefgh3', alderSek: 90 });
    assert.equal(await koblet(), s.body.id);
});
