/**
 * Billeder på holdets side må ikke gemmes hos Cloudflare: dér blev et slettet billede vist i op til et døgn.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const nginx = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'nginx.conf'), 'utf8');

/** Slår op i nginx' map som nginx selv gør. */
function slaaOp(variabel, uri) {
    const blok = nginx.match(new RegExp(`map \\$uri \\$${variabel} \\{([\\s\\S]*?)\\n\\}`))[1];
    for (const [, regex, vaerdi] of blok.matchAll(/^\s*"~([^"]+)"\s+"?([^";]*)"?;/gm)) {
        if (new RegExp(regex).test(uri)) return vaerdi;
    }
    return blok.match(/default\s+"?([^";]*)"?;/)[1];
}

test('holdbilleder er private, sponsorbilleder gemmes som før', () => {
    assert.equal(slaaOp('upload_cache', '/uploads/klub_x/hold/a.jpg'), 'private');
    assert.equal(slaaOp('upload_udloeb', '/uploads/klub_x/hold/a.jpg'), '1h');
    for (const uri of ['/uploads/klub_x/hold.jpg', '/uploads/klub_x/a.jpg']) {
        assert.equal(slaaOp('upload_cache', uri), 'public, immutable', uri);
        assert.equal(slaaOp('upload_udloeb', uri), '1d', uri);
    }
});

test('klubbernes /uploads/ bruger opslaget', () => {
    assert.match(nginx, /location \^~ \/uploads\/ \{[^}]*expires \$upload_udloeb;[^}]*add_header Cache-Control \$upload_cache;/);
});
