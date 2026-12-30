// Visning af filer i Dokumenter (frontend/js/fil-visning.js): programmerne under /vendor/ lægges
// ind af Dockerfile.frontend, så en omdøbt fil dér ville først ses, når nogen åbner en PDF
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const laes = (f) => fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8');

test('alt, siden henter fra /vendor/, lægges ind i imaget', () => {
    const docker = laes('Dockerfile.frontend');
    const kode = laes('frontend/js/fil-visning.js') + laes('frontend/js/heic-arbejder.js');
    const stier = [...new Set([...kode.matchAll(/'(\/vendor\/[^']+)'/g)].map(m => m[1].replace(/\/$/, '')))];
    assert.deepEqual(stier.sort(), ['/vendor/libheif/libheif.js', '/vendor/pdfjs/pdf.js', '/vendor/pdfjs/pdf.worker.js', '/vendor/pdfjs/standard_fonts', '/vendor/pdfjs/wasm']);
    for (const s of stier) assert.ok(docker.includes(path.posix.dirname(s)) && docker.includes(path.posix.basename(s)), s);
    assert.match(docker, /COPY --from=pakker \/vendor\/ \/usr\/share\/nginx\/html\/vendor\//);
});

test('alle filtyper, Dokumenter tager imod, kan vises, og kun dem', () => {
    const vindue = { addEventListener() {} };
    new Function('window', laes('frontend/js/fil-visning.js'))(vindue);
    const d = require('../../config/dokumenter');
    for (const e of ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'txt', 'csv']) { assert.ok(vindue.FilVisning.kan(e), e); assert.notEqual(d.typeNavn(e), 'Fil', e); }
    const office = ['doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'];
    for (const e of office) assert.ok(vindue.FilVisning.kan(e) && d.somPdf(e), e);
    for (const e of ['pdf', 'jpg', 'txt', 'html', undefined]) assert.ok(!d.somPdf(e), String(e));
    // De samme i tjenesten, der laver dem om
    assert.deepEqual([...laes('office/server.py').split('FILTER = {')[1].split('}')[0].matchAll(/"(\w+)": "/g)].map(m => m[1]).sort(), office.sort());
    for (const e of ['docm', 'html', 'svg', '', undefined]) assert.ok(!vindue.FilVisning.kan(e), String(e));
});

test('PDF-filers egne scripts bliver aldrig kørt', () => {
    const kode = laes('frontend/js/fil-visning.js');
    assert.match(kode, /isEvalSupported: false/);
    assert.doesNotMatch(kode, /sandbox|innerHTML|iframe/);
});
