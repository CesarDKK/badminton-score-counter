/**
 * Nyheder til klubberne (frontend/js/nyheder-data.js + nyheder.js) og
 * "Kræver handling" for TV-skærme, der ikke har opdateret sig selv
 * (backend/screens/tvForaeldet.js).
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..', '..');
const nyheder = require(path.join(REPO, 'frontend/js/nyheder-data.js'));
const visning = require(path.join(REPO, 'frontend/js/nyheder.js'));
const tv = require('../../screens/tvForaeldet');

const DAG = 24 * 3600 * 1000;

// ── Datafilen ──

test('nyheder: hver nyhed har gyldigt id, dato, titel og tekst', () => {
    assert.ok(Array.isArray(nyheder) && nyheder.length > 0);
    const ids = new Set();
    for (const n of nyheder) {
        assert.match(n.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `id: ${n.id}`);
        assert.ok(!ids.has(n.id), `id brugt to gange: ${n.id}`);
        ids.add(n.id);
        assert.match(n.dato, /^\d{4}-\d{2}-\d{2}$/, `${n.id}: dato`);
        const [a, m, d] = n.dato.split('-').map(Number);
        const dato = new Date(Date.UTC(a, m - 1, d));
        assert.equal(dato.toISOString().slice(0, 10), n.dato, `${n.id}: ugyldig dato`);
        assert.ok(n.titel && n.titel.length <= 80, `${n.id}: titel 1–80 tegn`);
        assert.ok(n.tekst && n.tekst.length <= 320, `${n.id}: tekst 1–320 tegn`);
        assert.ok(!/[\r\n]/.test(n.titel), `${n.id}: titel på én linje`);
        if (n.handling !== undefined) assert.equal(typeof n.handling, 'boolean', `${n.id}: handling`);
        if (n.hvor !== undefined) {
            assert.ok(n.hvor.tekst, `${n.id}: hvor.tekst`);
            // Kun links inden for appen — aldrig javascript: eller en anden side
            if (n.hvor.href !== undefined) {
                assert.match(n.hvor.href, /^[a-z0-9-]+\.html(#[a-z0-9-]+)?$/, `${n.id}: hvor.href`);
            }
        }
        const kendte = new Set(['id', 'dato', 'titel', 'tekst', 'hvor', 'handling']);
        for (const k of Object.keys(n)) assert.ok(kendte.has(k), `${n.id}: ukendt felt ${k}`);
    }
});

test('nyheder: nyeste øverst', () => {
    for (let i = 1; i < nyheder.length; i++) {
        assert.ok(nyheder[i - 1].dato >= nyheder[i].dato,
            `${nyheder[i - 1].id} (${nyheder[i - 1].dato}) står før ${nyheder[i].id} (${nyheder[i].dato})`);
    }
});

test('nyheder: ingen dato ude i fremtiden (dansk tid)', () => {
    const iDag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
    for (const n of nyheder) {
        assert.ok(n.dato <= iDag, `${n.id}: ${n.dato} er efter i dag (${iDag}) — brug dagens danske dato`);
    }
});

test('nyheder: deploy.sh kan læse den nyeste (scripts/seneste-nyhed.sh)', () => {
    const ud = execFileSync('sh', [path.join(REPO, 'scripts/seneste-nyhed.sh'), path.join(REPO, 'frontend/js/nyheder-data.js')],
        { encoding: 'utf8' }).trim();
    assert.equal(ud, `${nyheder[0].dato} – ${nyheder[0].titel}`);
});

test('nyheder: datoTekst og skærmens navn', () => {
    assert.match(visning.datoTekst('2026-12-10'), /10\.? dec/);
    assert.equal(visning.skaermNavn({ bane: 2, navn: 'tv2' }), 'Bane 2 – tv2');
    assert.equal(visning.skaermNavn({ side: 'oversigt', navn: 'hal' }), 'Oversigt – hal');
    assert.equal(visning.skaermNavn({}), 'Skærm uden navn');
});

// ── TV-skærme, der ikke har opdateret sig selv ──

const NU = Date.UTC(2026, 11, 20, 12);
const udg = [
    { version: '2026.12.2', udgivet: NU - 2 * DAG },    // for ny til at kræve noget
    { version: '2026.12.1', udgivet: NU - 9 * DAG },    // kravet
    { version: '2026.11.11', udgivet: NU - 20 * DAG }
];

test('tv: sammenlign versioner tal for tal', () => {
    assert.ok(tv.sammenlign('2026.11.10', '2026.11.9') > 0);
    assert.ok(tv.sammenlign('2026.10.29.1', '2026.10.29') > 0);
    assert.equal(tv.sammenlign('2026.12.1', '2026.12.1'), 0);
    assert.ok(tv.sammenlign('2026.9.30', '2026.10.1') < 0);
});

test('tv: kun færdige tv-usb-udgivelser fra GitHub', () => {
    const r = tv.rensUdgivelser([
        { tag_name: 'tv-usb-v2026.12.1', published_at: '2026-12-03T10:00:00Z' },
        { tag_name: 'tv-usb-v2026.12.2', published_at: '2026-12-07T10:00:00Z', draft: true },
        { tag_name: 'tv-usb-v2026.12.3', published_at: '2026-12-08T10:00:00Z', prerelease: true },
        { tag_name: 'app-v1.8.0', published_at: '2026-12-08T10:00:00Z' },
        { tag_name: 'tv-usb-vnoget', published_at: '2026-12-08T10:00:00Z' },
        { tag_name: 'tv-usb-v2026.12.4', published_at: null },
        null
    ]);
    assert.deepEqual(r, [{ version: '2026.12.1', udgivet: Date.parse('2026-12-03T10:00:00Z') }]);
    assert.deepEqual(tv.rensUdgivelser({ message: 'API rate limit exceeded' }), []);
});

test('tv: kravet er den nyeste udgivelse, der er mindst en uge gammel', () => {
    assert.equal(tv.kravVersion(udg, NU).version, '2026.12.1');
    assert.equal(tv.kravVersion([{ version: '2026.12.2', udgivet: NU - 6 * DAG }], NU), null);
    // Præcis en uge tæller med
    assert.equal(tv.kravVersion([{ version: '2026.12.2', udgivet: NU - 7 * DAG }], NU).version, '2026.12.2');
});

test('tv: kun skærme med en ældre version end kravet', () => {
    const skaerme = [
        { navn: 'tv3', bane: 3, kioskVersion: '2026.11.11' },          // gammel
        { navn: 'tv1', bane: 1, kioskVersion: '2026.12.1' },           // har kravet
        { navn: 'tv2', bane: 2, kioskVersion: '2026.12.2' },           // nyeste
        { navn: 'laptop', bane: 4, kioskVersion: '' },                 // browser — opdaterer ikke selv
        { navn: 'hal', side: 'oversigt', kioskVersion: '2026.10.33' }  // gammel, uden bane
    ];
    const r = tv.foraeldede(skaerme, udg, NU);
    assert.equal(r.krav.version, '2026.12.1');
    assert.deepEqual(r.skaerme.map(s => s.navn), ['tv3', 'hal']);
    assert.deepEqual(r.skaerme[0], { navn: 'tv3', bane: 3, side: 'tv', kioskVersion: '2026.11.11' });
    // Ingen udgivelse er en uge gammel endnu: ingen advarsel
    assert.deepEqual(tv.foraeldede(skaerme, [udg[0]], NU), { krav: null, skaerme: [] });
    assert.deepEqual(tv.foraeldede([], udg, NU).skaerme, []);
});

test('tv: GitHub spørges højst én gang i timen, og en fejl beholder de forrige', async () => {
    tv._nulstil();
    let kald = 0;
    const svar = [{ version: '2026.12.1', udgivet: NU - 9 * DAG }];
    const hent = async () => { kald++; return svar; };
    assert.deepEqual(await tv.udgivelser(NU, hent), svar);
    assert.deepEqual(await tv.udgivelser(NU + 59 * 60 * 1000, hent), svar);
    assert.equal(kald, 1);

    // Efter en time: GitHub fejler — de forrige beholdes, og der prøves igen efter 10 min
    const fejl = async () => { kald++; throw new Error('HTTP 403'); };
    const t1 = NU + 61 * 60 * 1000;
    const advar = console.warn;
    console.warn = () => {};
    try {
        assert.deepEqual(await tv.udgivelser(t1, fejl), svar);
        assert.deepEqual(await tv.udgivelser(t1 + 5 * 60 * 1000, fejl), svar);
        assert.equal(kald, 2);
        await tv.udgivelser(t1 + 11 * 60 * 1000, fejl);
        assert.equal(kald, 3);
    } finally {
        console.warn = advar;
        tv._nulstil();
    }
});

test('tv: samtidige opslag deler ét kald', async () => {
    tv._nulstil();
    let kald = 0;
    const hent = () => new Promise(r => setTimeout(() => { kald++; r([]); }, 10));
    await Promise.all([tv.udgivelser(NU, hent), tv.udgivelser(NU, hent), tv.udgivelser(NU, hent)]);
    assert.equal(kald, 1);
    tv._nulstil();
});
