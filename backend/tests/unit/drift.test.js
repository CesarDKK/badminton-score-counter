/** /api/health/drift: hvad der giver alarm, og at svaret intet røber. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { lavDrift, CACHE_MS } = require('../../config/drift');

const lav = (o = {}) => lavDrift({ tjek: async () => true, badminton: async () => true, backup: () => ({ opsat: true, niveau: null }), disk: () => 0.5, igenMs: 0, ...o });
const kald = async (d) => {
    const r = { hoved: {}, set(k, v) { this.hoved[k] = v; }, status(k) { this.kode = k; return this; }, json(b) { this.krop = b; } };
    await d.rute({}, r);
    return r;
};

test('alt svarer: 200', async () => {
    const r = await kald(lav());
    assert.deepEqual([r.kode, r.krop, r.hoved['Cache-Control']], [200, { status: 'ok' }, 'no-store']);
});

test('en tjeneste nede, en dårlig backup og en fuld disk giver 503 uden forklaring; super-admin får den', async () => {
    const d = lav({ tjek: async (u) => !u.includes('football'), backup: () => ({ opsat: true, niveau: 'kritisk', besked: 'Der findes ingen god backup' }), disk: () => 0.04 });
    const r = await kald(d);
    assert.deepEqual([r.kode, r.krop], [503, { status: 'fejl' }]);
    const s = await d.status();
    assert.deepEqual(s.fejl, ['Football svarer ikke', 'Fuld backup: Der findes ingen god backup', 'Under 10 % ledig disk']);
    assert.deepEqual(s.tjenester.filter(t => !t.ok).map(t => t.navn), ['Football']);
});

test('ét mistet svar er ikke en alarm, og en ny server uden backup-status heller ikke', async () => {
    const set = new Set();
    const d = lav({ tjek: async (u) => { const igen = set.has(u); set.add(u); return igen; }, backup: () => ({ opsat: false }), disk: () => null });
    assert.equal((await kald(d)).kode, 200);
});

test('højst ét tjek i minuttet, og en fejl i tjekket selv er en alarm', async () => {
    let antal = 0, t = 0;
    const d = lav({ badminton: async () => { antal++; return true; }, nu: () => t });
    await Promise.all([d.status(), d.status(), kald(d)]);
    assert.equal(antal, 1);
    t = CACHE_MS;
    await d.status();
    assert.equal(antal, 2);
    assert.equal((await kald(lav({ backup: () => { throw new Error('x'); } }))).kode, 503);
});
