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

test('alle klubstyringens tabeller tømmes, når klubstyring har været slået fra', () => {
    const sql = fs.readdirSync(path.join(__dirname, '../../migrations')).map(f => laes('backend/migrations/' + f)).join('\n');
    const fundne = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS ((?:medlem|traening|betalingskrav)\w*)/g)].map(m => m[1]);
    assert.deepEqual([...new Set(fundne)].sort(), [...TABELLER].sort(), 'en ny tabel skal med i config/medlemSletning.js');
});

test('kopier med slettede oplysninger er væk inden 30 dage: ændringslog og kopier før deploy', () => {
    assert.match(laes('docker-compose.yml'), /--binlog-expire-logs-seconds=1209600/);
    const b = laes('scripts/backup-loop.sh');
    assert.match(b, /FOERDEPLOY_DAGE=20/);
    assert.match(b, /ryd 'foerdeploy-\*\.sql\.gz' "\$FOERDEPLOY_DAGE"/);
    assert.match(b, /FLUSH BINARY LOGS/);
});
