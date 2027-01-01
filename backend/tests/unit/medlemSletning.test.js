const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { slettesDatoer, TABELLER } = require('../../config/medlemSletning');
const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');

test('et udmeldt medlem slettes i to trin: 3 år efter, og efter 5 hele kalenderår', () => {
    assert.deepEqual(slettesDatoer('2026-12-28'), { kontakt: '2029-12-28', helt: '2032-01-01' });
    assert.deepEqual(slettesDatoer('2028-02-29'), { kontakt: '2031-02-28', helt: '2034-01-01' });
    assert.equal(slettesDatoer(null), null);
});

test('klubbens brugere: 3 år uden login, varsel 60 dage før, og den sidste med adgang til Brugere bliver', () => {
    const { sletteDatoer, varsel } = require('../../config/klubBrugere');
    const b = (id, last_login_at, page_permissions = null, created_at = '2020-01-01T00:00:00Z') => ({ id, last_login_at, page_permissions, created_at });
    const d = sletteDatoer([b(1, '2024-05-01T10:00:00Z'), b(2, '2024-06-01T10:00:00Z'), b(3, '2026-01-01T10:00:00Z', '["fremmoede"]'), b(4, null, '[]', '2025-02-03T00:00:00Z')]);
    assert.deepEqual([...d], [[1, '2027-05-01'], [3, '2029-01-01'], [4, '2028-02-03']]);
    assert.equal(varsel('2027-05-01', '2027-03-01'), null);
    assert.equal(varsel('2027-05-01', '2027-03-02'), '2027-05-01');
    assert.equal(varsel(undefined, '2027-03-02'), null);
});

test('alle klubstyringens tabeller tømmes, når klubstyring har været slået fra', () => {
    const sql = fs.readdirSync(path.join(__dirname, '../../migrations')).map(f => laes('backend/migrations/' + f)).join('\n');
    const fundne = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS ((?:medlem|traening|traener|betalingskrav|boerneattest|arrangement|udvalg|hold_tilbud|hold_forespoergsler|hold_fordeling)\w*)/g)].map(m => m[1]);
    assert.deepEqual([...new Set(fundne)].sort(), [...TABELLER].sort(), 'en ny tabel skal med i config/medlemSletning.js');
});

test('kopier med slettede oplysninger er væk inden 30 dage: ændringslog og kopier før deploy', () => {
    assert.match(laes('docker-compose.yml'), /--binlog-expire-logs-seconds=1209600/);
    const b = laes('scripts/backup-loop.sh');
    assert.match(b, /FOERDEPLOY_DAGE=20/);
    assert.match(b, /ryd 'foerdeploy-\*\.sql\.gz' "\$FOERDEPLOY_DAGE"/);
    assert.match(b, /FLUSH BINARY LOGS/);
});
