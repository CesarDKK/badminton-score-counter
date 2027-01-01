// Zip-filen fra Dokumenter (config/zip.js) skal kunne læses af et rigtigt zip-program
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { zip } = require('../../config/zip');

const saml = async (z) => { const d = []; for await (const s of z.dele()) d.push(s); return Buffer.concat(d); };

test('filer, mapper og æøå kommer hele ud igen, og størrelsen passer', async () => {
    const fil = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'x');
    const stor = Buffer.alloc(700000, 'æøå 123');
    fs.writeFileSync(fil, stor);
    const z = zip([{ sti: 'Årsmøde/Referat påske.pdf', fil, bytes: stor.length, tid: '2026-12-31T10:20:30Z' }, { sti: 'link.url', data: Buffer.from('URL=x') }, { sti: 'tom.txt', data: Buffer.alloc(0) }]);
    const b = await saml(z);
    assert.equal(b.length, z.bytes);
    const ud = new AdmZip(b);
    assert.ok(ud.test());
    assert.deepEqual(ud.getEntries().map(e => e.entryName), ['Årsmøde/Referat påske.pdf', 'link.url', 'tom.txt']);
    assert.ok(ud.readFile('Årsmøde/Referat påske.pdf').equals(stor));
    assert.equal(ud.readAsText('link.url'), 'URL=x');
    assert.equal(ud.getEntries()[0].header.time.getFullYear(), 2026);
});

test('en fil, der har ændret størrelse, og for meget på én gang, giver fejl', async () => {
    const fil = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'x');
    fs.writeFileSync(fil, 'abc');
    await assert.rejects(saml(zip([{ sti: 'a', fil, bytes: 2 }])), /størrelse/);
    assert.throws(() => zip([{ sti: 'a', fil, bytes: 5e9 }]), /For stor/);
});
