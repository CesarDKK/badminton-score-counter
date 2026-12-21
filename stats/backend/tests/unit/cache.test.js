/**
 * Unit-tests af diskcachen — især anti-forgiftningen: et tomt resultat må aldrig
 * fortrænge gode data, og tomme resultater holder kun kort.
 * Bruger en midlertidig mappe; CACHE_DIR sættes FØR modulet indlæses.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-cache-'));
process.env.CACHE_DIR = DIR;
process.env.CACHE_TTL_HOURS = '24';
process.env.CACHE_EMPTY_TTL_HOURS = '1';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../../cache');

after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const GODT = { klub: 'Lyngby', clubId: '1', season: '2025', hold: [{ navn: 'Lyngby 1' }], kampe: [], deltagelser: [] };
const TOMT = { klub: 'Lyngby', clubId: '1', season: '2025', hold: [], kampe: [], deltagelser: [] };

// Skriver en cachefil direkte med et bagdateret tidsstempel
function skrivMedAlder(clubId, season, raw, timerGammel, version = cache.DATA_VERSION) {
    const hentet = new Date(Date.now() - timerGammel * 3600 * 1000).toISOString();
    const p = path.join(DIR, `klub-${clubId}-${season}.json`);
    fs.writeFileSync(p, JSON.stringify({ ...raw, version, hentet }), 'utf8');
}

test('ingen cache → laes giver null', () => {
    assert.equal(cache.laes('42', '2025'), null);
});

test('skriv + laes: friske data returneres med frisk=true', () => {
    cache.skriv('1', '2025', GODT);
    const r = cache.laes('1', '2025');
    assert.ok(r);
    assert.equal(r.frisk, true);
    assert.equal(r.data.hold.length, 1);
    assert.equal(r.data.version, cache.DATA_VERSION);
});

test('anti-forgiftning: et tomt resultat overskriver IKKE gode data', () => {
    cache.skriv('2', '2025', GODT);
    const r = cache.skriv('2', '2025', TOMT);
    assert.equal(r.hold.length, 1, 'de gode data beholdes');
    assert.equal(cache.laes('2', '2025').data.hold.length, 1);
});

test('tomt resultat gemmes, når der ikke er gode data i forvejen (undgår hente-løkke)', () => {
    const r = cache.skriv('3', '2025', TOMT);
    assert.equal(r.hold.length, 0);
    assert.ok(cache.laes('3', '2025'));
});

test('tomt resultat er forældet efter 1 time, gode data holder 24', () => {
    skrivMedAlder('4', '2025', TOMT, 2);
    assert.equal(cache.laes('4', '2025').frisk, false, 'tomt, 2 timer gammelt → forældet');
    skrivMedAlder('5', '2025', GODT, 2);
    assert.equal(cache.laes('5', '2025').frisk, true, 'godt, 2 timer gammelt → stadig frisk');
    skrivMedAlder('6', '2025', GODT, 30);
    assert.equal(cache.laes('6', '2025').frisk, false, 'godt, 30 timer gammelt → forældet');
});

test('en fil med gammel DATA_VERSION regnes som forældet, men serveres stadig', () => {
    skrivMedAlder('7', '2025', GODT, 0, cache.DATA_VERSION - 1);
    const r = cache.laes('7', '2025');
    assert.ok(r, 'data serveres');
    assert.equal(r.frisk, false);
});

test('ugyldige tegn i id/sæson skrælles af filnavnet', () => {
    cache.skriv('9../x', '2025;', GODT);
    assert.ok(fs.existsSync(path.join(DIR, 'klub-9-2025.json')));
});

test('en hentning, der er skrumpet voldsomt, fortrænger ikke de gode data', () => {
    const delt = (n) => Array.from({ length: n }, (_, i) => ({ kampnr: String(i) }));
    cache.skriv('77', '2025', { ...GODT, clubId: '77', deltagelser: delt(100) });
    assert.equal(cache.skriv('77', '2025', { ...GODT, clubId: '77', deltagelser: delt(3) }).deltagelser.length, 100);
    const c = cache.laes('77', '2025');
    assert.equal(c.data.deltagelser.length, 100);
    assert.equal(c.frisk, true, 'der prøves ikke igen ved hvert besøg');
    // Under et andet klubnavn er det ikke de samme data — og en lille ændring er i orden
    assert.equal(cache.skriv('77', '2025', { ...GODT, clubId: '77', deltagelser: delt(90) }).deltagelser.length, 90);
    assert.equal(cache.laes('77', '2025').data.kasseret, undefined);
});

test('ryd: gamle filer med spillernavne slettes, resten bliver', () => {
    const gl = (p, dage) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, '{}'); const t = Date.now() / 1000 - dage * 86400; fs.utimesSync(p, t, t); return p; };
    const vaek = [gl(path.join(DIR, 'klub-901-2024.json'), 200), gl(path.join(DIR, 'profiler', '5-2025.json'), 40), gl(path.join(DIR, 'placeringer', 't-9.json'), 500)];
    const bliver = [gl(path.join(DIR, 'klub-902-2025.json'), 100), gl(path.join(DIR, 'profiler', '6-2025.json'), 10), gl(path.join(DIR, 'placeringer', 'res-1.json'), 900)];
    assert.equal(cache.ryd(), 3);
    assert.ok(vaek.every((p) => !fs.existsSync(p)));
    assert.ok(bliver.every((p) => fs.existsSync(p)));
});
