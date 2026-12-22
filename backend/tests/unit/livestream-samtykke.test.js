/**
 * Unit-tests: kun den kamp, nogen har sagt ja til, sendes — en fremmed kamp på
 * holdkampens bane, tablettens start under en turneringskamp og to kampe i træk.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ls = require('../../screens/livestream');

const NU = 1_800_000_000_000;
const MIN = 60 * 1000;
const om = (min) => new Date(NU + min * MIN);
const OPS = { enabled: 1, stream_key: 'abcd-efgh-ijkl-mnop', stream_url: ls.STANDARD_URL };
const gs = { player1_name: 'Hansen', player2_name: 'Jensen', player1_score: 3, player2_score: 1, player1_games: 0, player2_games: 0,
    match_start_time: om(-5), match_end_time: null, match_completed: 0, updated_at: om(-1) };
const HK = { mangler: 3, igang: 2, start: om(-20), slut: om(-10), roert: om(-1), ungdom: 0, delkamp: 5, delkampFaerdig: false };
const FAERDIG = { ...HK, delkampFaerdig: true };
const b = (x) => ls.beslutning({ opsaetning: OPS, gs, nu: NU, ...x });

test('en kamp på banen, efter dens delkamp er færdig, sendes ikke som holdkampen', () => {
    assert.equal(b({ holdkamp: HK }).grund, 'holdkamp');
    assert.deepEqual(b({ holdkamp: FAERDIG }), { send: false, grund: 'ikke-startet' });
    // … men kan startes med vilje, og en turneringskamp med ja sendes
    assert.equal(b({ holdkamp: FAERDIG, opsaetning: { ...OPS, armed_until: om(4) } }).grund, 'valgt');
    assert.equal(b({ holdkamp: FAERDIG, turneringskamp: { id: 12 } }).delkamp, -12);
    const t = (x) => ls.tabletStatus({ opsaetning: OPS, kamera: true, kampIGang: true, nu: NU, ...x });
    assert.equal(t({ holdkamp: HK }).holdkamp, true);
    assert.equal(t({ holdkamp: FAERDIG }).holdkamp, false);
    // Delkampen er lige afgjort, ingen ny kamp: holdkampen vises stadig
    assert.equal(t({ holdkamp: FAERDIG, kampIGang: false }).holdkamp, true);
});

test('tablettens start gælder aldrig kampen efter den, der allerede sendes', () => {
    const klar = { ...OPS, armed_until: om(4) };
    assert.equal(b({ opsaetning: klar, turneringskamp: { id: 12 } }).glemKlar, true);
    assert.equal(b({ opsaetning: klar, holdkamp: HK }).glemKlar, true);
    assert.equal(b({ opsaetning: { ...OPS, manual_since: om(-2) }, turneringskamp: { id: 12 } }).glem, true);
    assert.equal('glemKlar' in b({ turneringskamp: { id: 12 } }), false);
});

test('turneringskampen: tabletten ser, at den sendes, og kan stoppe den', () => {
    const t = (o) => ls.tabletStatus({ opsaetning: o, kamera: true, turneringskamp: { id: 12 }, kampIGang: true, nu: NU });
    assert.deepEqual([t(OPS).turnering, t(OPS).sprunget], [true, false]);
    const over = { ...OPS, holdkamp_spring_over: -12 };
    assert.deepEqual([t(over).turnering, t(over).sprunget], [false, true]);
    assert.deepEqual(b({ opsaetning: over, turneringskamp: { id: 12 } }), { send: false, grund: 'turneringskamp-sprunget-over' });
    assert.equal(b({ opsaetning: over, turneringskamp: { id: 13 } }).send, true);
});

test('to kampe startet på tabletten: hver sin video, og stop rører ikke den første', () => {
    const o = { ...OPS, yt_broadcast_id: 'b1', yt_delkamp: null, yt_broadcast_start: om(-20), manual_since: om(-21) };
    const valgt = { send: true, grund: 'valgt' };
    assert.equal(ls.ytSkiftDelkamp(o, valgt), false);
    assert.equal(ls.ytSkiftDelkamp(o, { ...valgt, vaelg: true }), true);
    const naeste = { ...o, manual_since: om(-1) };
    assert.equal(ls.ytSkiftDelkamp(naeste, valgt), true);
    assert.equal(ls.ytSkiftDelkamp({ ...naeste, yt_delkamp: 5 }, valgt), true);
    assert.equal(ls.sletVedStop(o, { faerdig: false }), true);
    assert.equal(ls.sletVedStop(naeste, { faerdig: false }), false);
    // Minutterne efter kampen og hele dagen skifter ikke
    assert.equal(ls.ytSkiftDelkamp(naeste, { send: true, grund: 'afgjort' }), false);
    assert.equal(ls.ytSkiftDelkamp(naeste, { send: true, grund: 'hele-dagen' }), false);
});

test('for mange kald til YouTube: en halv times pause', () => {
    assert.equal(ls.ytFejlPauseMs('userRequestsExceedRateLimit'), 30 * MIN);
});
