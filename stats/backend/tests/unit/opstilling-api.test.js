/**
 * /api/opstilling/* — uden netværk: badmintonplayer-kaldet er byttet ud, og
 * klubdata ligger i en midlertidig cache.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'opstilling-api-'));
process.env.PROFIL_MAKS = '5';
process.env.BP_MIN_DELAY_MS = '1';
process.env.BP_JITTER_MS = '1';

const bp = require('../../badmintonplayer');
const cache = require('../../cache');
const { app } = require('../../server');

const kald = [];
bp.playerProfile = async (id) => {
    kald.push(String(id));
    if (id === '500') throw new Error('badmintonplayer svarede 500 på GetPlayerProfile');
    if (id === '404') return { playerid: 0, playername: '', Html: '' };
    return {
        playerid: Number(id), playername: `Spiller ${id}`, clubid: 7, clubname: 'Testby',
        Html: `<table><tr><td><h3>Tilmeldingsniveau ved s&#230;sonstart:&nbsp;</h3></td><td><h3>1${id}00</h3></td></tr></table>`
    };
};

const server = app.listen(0);
const base = () => `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const post = async (body, ip = '10.0.0.1') => {
    const r = await fetch(`${base()}/api/opstilling/point`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
};
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
async function tilKlar(body, ip) {
    for (let i = 0; i < 50; i++) {
        const r = await post(body, ip);
        if (!r.body.venter || !r.body.venter.length) return r;
        await vent(20);
    }
    throw new Error('blev aldrig færdig');
}

test('point: ugyldige kald afvises', async () => {
    assert.equal((await post({ season: '2026', ids: [] })).status, 400);
    assert.equal((await post({ season: '26', ids: ['1'] })).status, 400);
    assert.equal((await post({ season: '2026', ids: ['1; DROP'] })).status, 400);
    assert.equal((await post({ season: '2026', ids: Array.from({ length: 31 }, (_, i) => String(i + 1)) })).status, 400);
});

test('point: første kald sætter i kø, næste giver profilen — og kun ét opslag opstrøms', async () => {
    const foer = kald.length;
    const r1 = await post({ season: '2026', ids: ['1', '2'] });
    assert.equal(r1.status, 200);
    assert.deepEqual(r1.body.venter.sort(), ['1', '2']);

    const r2 = await tilKlar({ season: '2026', ids: ['1', '2'] });
    assert.equal(r2.body.profiler['1'].navn, 'Spiller 1');
    assert.equal(r2.body.profiler['2'].niveauStart, 1200);
    assert.ok(r2.body.profiler['1'].hentet);

    await post({ season: '2026', ids: ['1', '2'] });
    assert.equal(kald.length - foer, 2);   // cachen svarer resten
});

test('point: ukendt spiller og opstrømsfejl', async () => {
    const r = await tilKlar({ season: '2026', ids: ['404', '500'] }, '10.0.0.2');
    assert.deepEqual(r.body.ukendte, ['404']);
    assert.match(r.body.fejl['500'], /500/);
    assert.deepEqual(r.body.profiler, {});
});

test('point: loft pr. IP på nye opslag — cachen tæller ikke', async () => {
    const ip = '10.0.0.3';
    const r = await post({ season: '2026', ids: ['11', '12', '13', '14', '15', '16', '17'] }, ip);
    assert.equal(r.body.venter.length, 5);
    assert.equal(r.body.afviste.length, 2);
    // Profiler der allerede ligger i cachen kan stadig hentes
    const r2 = await post({ season: '2026', ids: ['1', '2'] }, ip);
    assert.deepEqual(Object.keys(r2.body.profiler).sort(), ['1', '2']);
    assert.deepEqual(r2.body.afviste, []);
});

test('klub: 400 uden parametre, og holdene når data ligger i cachen', async () => {
    assert.equal((await fetch(`${base()}/api/opstilling/klub`)).status, 400);

    cache.skriv('7', '2026', {
        klub: 'Testby', clubId: '7', season: '2026',
        hold: [{ teamID: '1', navn: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' }],
        kampe: [{ kampnr: '9', tid: 'sø 25-10-2026 09:00', resultat: '7-1', hjemme: 'Testby 2', ude: 'Gåseby 1', side: 'hjemme', hold: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' }],
        deltagelser: [{ kampnr: '9', tid: 'sø 25-10-2026 09:00', spillerId: '1', navn: 'Anna', disciplin: '1. S', hold: 'Testby 2', raekke: 'U13 A, 6400 (4 spillere) BD Pulje 1', aargang: 'U13' }]
    });
    const r = await fetch(`${base()}/api/opstilling/klub?clubId=7&clubName=Testby&season=2026`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.status, 'klar');
    assert.equal(j.data.hold[0].noegle, 'U13 Testby 2');
    assert.equal(j.data.hold[0].spillere[0].kampe, 1);
});

test('modstander: svarer kun ud fra klubber i cachen — og aldrig med et opslag opstrøms', async () => {
    const R = 'U13 A, 6400 (4 spillere) BD Pulje 1';
    const delt = (nr, id, navn, d) => ({ kampnr: nr, tid: 'sø 04-10-2026 09:00', spillerId: id, navn, disciplin: d, vundet: true, wo: false, side: 'hjemme', hold: 'Andeby 1', raekke: R, aargang: 'U13' });
    cache.skriv('88', '2026', {
        klub: 'Andeby', clubId: '88', season: '2026',
        hold: [{ navn: 'Andeby 1', aargang: 'U13', raekke: R }],
        kampe: [{ kampnr: '1', tid: 'sø 04-10-2026 09:00', resultat: '6-0', hjemme: 'Andeby 1', ude: 'Testby 1', side: 'hjemme', hold: 'Andeby 1', aargang: 'U13', raekke: R }],
        deltagelser: [delt('1', '901', 'Test Et', '1. S'), delt('1', '902', 'Test To', '2. S'), delt('1', '901', 'Test Et', '1. D'), delt('1', '902', 'Test To', '1. D')]
    });
    const foer = kald.length;
    const hent = async (q) => { const r = await fetch(`${base()}/api/opstilling/modstander?${new URLSearchParams(q)}`); return { status: r.status, body: await r.json() }; };
    assert.equal((await hent({ season: '2026', hold: 'Andeby 1' })).status, 400);
    assert.deepEqual((await hent({ season: '2026', hold: 'Ukendt 1', raekke: R })).body, { fundet: false });
    const r = await hent({ season: '2026', hold: 'Andeby 1', raekke: R });
    assert.equal(r.body.fundet, true);
    assert.equal(r.body.holdkampe, 1);
    assert.deepEqual(r.body.spillere.find((s) => s.id === '901').pladser, { '1.S': 1, '1.D': 1 });
    assert.deepEqual(r.body.seneste[0].pladser.map((p) => p.kode), ['1.D', '1.D', '1.S', '2.S']);
    assert.equal(kald.length, foer);
});
