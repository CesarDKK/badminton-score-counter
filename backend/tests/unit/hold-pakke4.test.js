/** Holdleder: tidligere udgaver, kalender-abonnement og knapperne på siden */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('../../config/holdOpstilling');
const K = require('../../config/kalenderfil');
const R = require('../../../opstilling/frontend/opstilling-regler');
const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');

const data = (id) => ({ fmt: '4spillere', ops: { singler: [id, null], doubler: [[null, null]] } });
const T = Date.parse('2027-01-10T12:00:00Z');
const for_ = (min) => new Date(T - min * 60000).toISOString();

test('historik: en anden holdleder eller en pause giver en ny udgave — småretteri gør ikke', () => {
    const r = (af, min, d = data('1')) => ({ data: d, af, aendret: for_(min) });
    assert.equal(H.skalIHistorik(r('anna', 1), data('2'), 'anna', T), false);
    assert.equal(H.skalIHistorik(r('anna', 1), data('2'), 'bo', T), true);
    assert.equal(H.skalIHistorik(r('anna', 11), data('2'), 'anna', T), true);
    // samme opstilling (kun afkrydsningen er ændret) og en tom opstilling er intet værd
    assert.equal(H.skalIHistorik(r('anna', 99), data('1'), 'bo', T), false);
    assert.equal(H.skalIHistorik(r('anna', 99, data(null)), data('1'), 'bo', T), false);
    assert.equal(H.skalIHistorik(r('anna', 99, null), data('1'), 'bo', T), false);
    // slettes opstillingen, gemmes den altid
    assert.equal(H.skalIHistorik(r('anna', 1), null, '', T), true);
});

const HOLD = {
    aargang: 'U13', hold: 'Test 1', raekker: ['U13 A'], puljer: [], spillere: [{ id: '1', navn: 'Bo Prøve' }],
    kampe: [
        { nr: '10', iso: '2027-01-16T10:00', hjemme: 'Test 1', ude: 'Æble, 2', sted: 'Hal; bane 1', raekke: 'U13 A', spillet: false },
        { nr: '11', iso: '2027-01-23', hjemme: 'Mod 1', ude: 'Test 1', sted: '', raekke: 'U13 A', spillet: false },
        { nr: '9', iso: '2026-11-14T10:00', hjemme: 'Test 1', ude: 'Mod 3', sted: '', raekke: 'U13 A', spillet: true, resultat: '5-3', spillere: { 1: {} } }
    ]
};
const delte = { 10: { spillere: ['Bo Prøve'], over: [], linjer: [{ plads: '1. single', navne: 'Bo Prøve' }] } };

test('abonnement: kampe med tid, sted og resultat — og aldrig et spillernavn', () => {
    const d = H.bygKalender(HOLD, delte, '2026', [], 'altid');
    assert.match(JSON.stringify(d), /Bo Prøve/);                    // siden viser navnene
    const fil = K.abonnement(K.kalender(K.begivenheder(d, 'https://k/hold/kalender.html?k=x'), d.hold));
    assert.doesNotMatch(fil.replace(/\r\n /g, ''), /Bo Prøve/);     // kalenderen gør ikke
    assert.equal(fil.split('BEGIN:VEVENT').length - 1, 3);
    assert.match(fil, /DTSTART;TZID=Europe\/Copenhagen:20270116T100000/);
    assert.match(fil, /DTSTART;VALUE=DATE:20270123/);
    assert.match(fil, /SUMMARY:U13 Test 1: Test 1 – Mod 3 \(5-3\)/);
    assert.match(fil, /LOCATION:Hal\\; bane 1/);
    assert.match(fil, /REFRESH-INTERVAL;VALUE=DURATION:PT6H\r\n/);
});

test('en flyttet kamp beholder sit id, så den flytter i telefonen i stedet for at stå to gange', () => {
    const uid = (h) => /UID:(2026-10@[^\r]+)/.exec(K.kalender(K.begivenheder(H.bygKalender(h, {}, '2026', []), 'u'), 'x'))[1];
    const flyttet = { ...HOLD, kampe: HOLD.kampe.map((k) => (k.nr === '10' ? { ...k, iso: '2027-02-06T09:00' } : k)) };
    assert.equal(uid(HOLD), uid(flyttet));
});

test('kalenderfilen er ens på serveren og på holdleder-siden', () => {
    const b = K.begivenheder(H.bygKalender(HOLD, {}, '2026', []), 'https://k/x');
    const nu = new Date('2027-01-01T00:00:00Z');
    assert.equal(K.kalender(b, 'Navn æøå', nu), R.kalender(b, 'Navn æøå', nu));
});

test('abonnementet kan aldrig sætte opslag hos badmintonplayer.dk i gang', () => {
    const rute = laes('backend/routes/hold.js');
    const ics = rute.slice(rute.indexOf("router.get('/kalender/:kode.ics'"), rute.indexOf("router.get('/kalender/:kode',"));
    assert.match(ics, /kalenderForKode/);
    assert.match(ics, /!r\.d\.kampe\.length\) return res\.status\(503\)/);   // et tomt svar tømmer ikke telefonen
    assert.match(rute, /season: saeson, passiv: '1'/);
    assert.ok(rute.indexOf("'/kalender/:kode.ics'") < rute.indexOf("'/kalender/:kode',"));
});

test('siden: næste kampe, find reserve og tidligere udgaver er på plads', () => {
    const html = laes('opstilling/frontend/index.html'), js = laes('opstilling/frontend/app.js');
    for (const id of ['naeste', 'historik', 'historikIndhold', 'reserveDialog', 'reserveTitel', 'reserveTekst', 'reserveListe', 'reservePoint', 'reserveLuk']) {
        assert.match(html, new RegExp(`id="${id}"`), id);
    }
    // point hentes kun, når holdlederen beder om det, og højst 30 ad gangen
    assert.match(js, /RESERVE_POINT = 30/);
    assert.match(js, /el\.reservePoint\.addEventListener\('click'/);
});
