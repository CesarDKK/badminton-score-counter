/** Pause ved afvisning: efter et 403/429 sendes der ikke flere kald. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.BP_MIN_DELAY_MS = '1';
process.env.BP_JITTER_MS = '1';
const bp = require('../../badmintonplayer');

const aegteFetch = global.fetch;
after(() => { global.fetch = aegteFetch; bp.nulstilPause(); });

test('403 starter pausen, og næste kald sendes slet ikke', async () => {
    let kald = 0;
    global.fetch = async () => { kald++; return { status: 403, ok: false, text: async () => 'Forbidden' }; };
    await assert.rejects(() => bp.standing({ subPage: 6, seasonID: 2026, clubID: 1 }), (e) => e.afvist === true && /afviser/.test(e.message));
    assert.equal(kald, 1);
    assert.ok(bp.pause() > Date.now());
    await assert.rejects(() => bp.standing({ subPage: 6, seasonID: 2026, clubID: 1 }), (e) => e.afvist === true);
    await assert.rejects(() => bp.playerProfile('1', '2026'), (e) => e.afvist === true);
    assert.equal(kald, 1);
});

test('en bot-side i stedet for data tæller også som afvisning; almindelige fejl gør ikke', async () => {
    bp.nulstilPause();
    global.fetch = async () => ({ status: 502, ok: false, text: async () => 'Bad gateway' });
    await assert.rejects(() => bp.standing({ subPage: 6, seasonID: 2026, clubID: 1 }), (e) => !e.afvist);
    assert.equal(bp.pause(), 0);
    global.fetch = async () => ({ status: 200, ok: true, text: async () => '<html><div id="protection-wrapper">captcha</div></html>' });
    await assert.rejects(() => bp.standing({ subPage: 6, seasonID: 2026, clubID: 1 }), (e) => e.afvist === true);
    assert.ok(bp.pause() > Date.now());
});

test('et almindeligt svar læses som før', async () => {
    bp.nulstilPause();
    global.fetch = async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ d: { html: '<table></table>' } }) });
    assert.equal(await bp.standing({ subPage: 6, seasonID: 2026, clubID: 1 }), '<table></table>');
});

test('kald, der allerede står i kø, sendes ikke, når et kald foran bliver afvist', async () => {
    bp.nulstilPause();
    let kald = 0;
    global.fetch = async () => { kald++; return { status: 429, ok: false, text: async () => '' }; };
    const svar = await Promise.allSettled([1, 2, 3, 4].map((id) => bp.standing({ subPage: 6, seasonID: 2026, clubID: id })));
    assert.ok(svar.every((r) => r.status === 'rejected' && r.reason.afvist));
    assert.ok(kald < 4, `${kald} kald blev sendt`);
});
