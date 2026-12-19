/**
 * Unit-tests af firewall-tjekket (Hetzner-firewallen mod Cloudflares net) —
 * ingen netværk: fetch er stubbet. Adresserne er opdigtede (dokumentationsnet).
 *
 * Kør: npm run test:unit
 */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fw = require('../../config/cloudflareFirewall');

const CF = ['198.51.100.0/24', '203.0.113.0/25', '192.0.2.0/24', '100.64.0.0/20', '100.80.0.0/16', '2001:db8:1000::/36', '2001:db8:2000::/36', '2001:db8:3000::/36'];
const regel = (port, source_ips, mere = {}) => ({ direction: 'in', protocol: 'tcp', port, source_ips, ...mere });
const firewall = (rules, id = 4711, navn = 'web') => ({ id: 1, name: navn, rules, applied_to: [{ type: 'server', server: { id } }] });

const ægteFetch = global.fetch;
let cfSvar;
beforeEach(() => {
    fw.nulstil();
    cfSvar = { status: 200, body: { success: true, result: { ipv4_cidrs: CF.slice(0, 5), ipv6_cidrs: CF.slice(5) } } };
    global.fetch = async () => ({ ok: cfSvar.status === 200, status: cfSvar.status, json: async () => cfSvar.body });
});
afterEach(() => { global.fetch = ægteFetch; });

test('cidr: IPv4 og IPv6 læses, og skrivemåden er ligegyldig', () => {
    assert.equal(fw.cidr('198.51.100.0/24').tekst, '198.51.100.0/24');
    assert.equal(fw.cidr('203.0.113.7').p, 32, 'uden længde: én adresse');
    assert.equal(fw.cidr('2001:DB8::/32').start, fw.cidr('2001:0db8:0000:0000:0000:0000:0000:0000/32').start);
    assert.equal(fw.cidr('::/0').p, 0);
    for (const x of ['', 'cloudflare', '300.1.1.1/8', '198.51.100.0/33', '2001:db8::/129', '1:2:3/64', null]) assert.equal(fw.cidr(x), null, String(x));
});

test('indeholder: et større net dækker et mindre, ikke omvendt og ikke på tværs af IPv4/IPv6', () => {
    const i = (a, b) => fw.indeholder(fw.cidr(a), fw.cidr(b));
    assert.equal(i('198.51.100.0/24', '198.51.100.128/25'), true);
    assert.equal(i('198.51.100.128/25', '198.51.100.0/24'), false);
    assert.equal(i('0.0.0.0/0', '203.0.113.0/25'), true);
    assert.equal(i('2001:db8::/32', '2001:db8:2000::/36'), true);
    assert.equal(i('2001:db8:1000::/36', '2001:db8:2000::/36'), false);
    assert.equal(i('::/0', '198.51.100.0/24'), false);
});

test('porte: enkelt port og interval', () => {
    assert.equal(fw.daekkerPort('443', 443), true);
    assert.equal(fw.daekkerPort('80-443', 443), true);
    assert.equal(fw.daekkerPort('80', 443), false);
    assert.equal(fw.daekkerPort(null, 443), false);
    assert.equal(fw.daekkerPort('any', 443), false);
});

test('ok: port 443 er åben for netop Cloudflares net', () => {
    const r = fw.sammenlign([firewall([regel('443', CF), regel('22', ['203.0.113.200/32'])])], 4711, CF);
    assert.deepEqual(r, { tilstand: 'ok', firewalls: ['web'], cfAntal: 8, manglerAntal: 0, mangler: [], aabne: [], andre: [] });
});

test('Cloudflare har fået et nyt net: det mangler i firewallen', () => {
    const r = fw.sammenlign([firewall([regel('443', CF)])], 4711, [...CF, '198.18.0.0/15', '2001:db8:4000::/36']);
    assert.equal(r.tilstand, 'afvigelse');
    assert.equal(r.manglerAntal, 2);
    assert.deepEqual(r.mangler, ['198.18.0.0/15', '2001:db8:4000::/36']);
});

test('et større net i firewallen dækker Cloudflares mindre', () => {
    const r = fw.sammenlign([firewall([regel('443', ['198.51.0.0/16', ...CF.slice(1)])])], 4711, CF);
    assert.equal(r.manglerAntal, 0);
    assert.equal(r.tilstand, 'ok');
    assert.deepEqual(r.andre, [{ port: 443, antal: 1, net: ['198.51.0.0/16'] }], 'men det er åbent for mere end Cloudflare');
});

test('en webport åben for alle: serveren kan nås uden om Cloudflare', () => {
    const r = fw.sammenlign([firewall([regel('443', CF), regel('80', ['0.0.0.0/0', '::/0']), regel('8000-9000', ['0.0.0.0/0'])])], 4711, CF);
    assert.equal(r.tilstand, 'afvigelse');
    assert.deepEqual(r.aabne, [80, 8080]);
    assert.equal(fw.sammenlign([firewall([regel('443', ['0.0.0.0/0', '::/0'])])], 4711, CF).manglerAntal, 0);
    assert.deepEqual(fw.sammenlign([firewall([regel('443', ['0.0.0.0/0', '::/0'])])], 4711, CF).aabne, [443]);
});

test('egne adresser på en webport er ikke en afvigelse, men nævnes', () => {
    const r = fw.sammenlign([firewall([regel('443', [...CF, '203.0.113.200/32'])])], 4711, CF);
    assert.equal(r.tilstand, 'ok');
    assert.deepEqual(r.andre, [{ port: 443, antal: 1, net: ['203.0.113.200/32'] }]);
});

test('kun regler, der gælder: indgående tcp på den firewall, serveren har', () => {
    const andre = [regel('443', ['0.0.0.0/0'], { direction: 'out' }), regel('443', ['0.0.0.0/0'], { protocol: 'udp' }), regel('443', CF)];
    assert.equal(fw.sammenlign([firewall(andre)], 4711, CF).tilstand, 'ok');
    assert.deepEqual(fw.sammenlign([firewall([regel('443', CF)], 9999)], 4711, CF), { tilstand: 'ingen' }, 'firewallen sidder på en anden server');
    const label = { id: 2, name: 'via-label', rules: [regel('443', CF)], applied_to: [{ type: 'label_selector', applied_to_resources: [{ type: 'server', server: { id: 4711 } }] }] };
    assert.equal(fw.sammenlign([label], 4711, CF).tilstand, 'ok');
    assert.deepEqual(fw.sammenlign([firewall([regel('22', ['0.0.0.0/0'])])], 4711, CF), { tilstand: 'lukket', firewalls: ['web'] });
    // To firewalls på samme server lægges sammen
    const to = fw.sammenlign([firewall([regel('443', CF.slice(0, 5))]), firewall([regel('443', CF.slice(5))], 4711, 'v6')], 4711, CF);
    assert.equal(to.tilstand, 'ok');
    assert.deepEqual(to.firewalls, ['web', 'v6']);
});

test('status: svaret gemmes i ti minutter, og en mærkelig liste fra Cloudflare giver ikke falsk alarm', async () => {
    let kald = 0;
    const hetzner = async (sti) => { kald++; assert.equal(sti, '/firewalls?per_page=50'); return { firewalls: [firewall([regel('443', CF)])] }; };
    const nu = Date.UTC(2026, 11, 19, 10, 0, 0);
    const a = await fw.status(hetzner, 4711, nu);
    assert.equal(a.tilstand, 'ok');
    assert.equal(a.tjekket, '2026-12-19T10:00:00.000Z');
    await fw.status(hetzner, 4711, nu + 9 * 60 * 1000);
    assert.equal(kald, 1, 'fra cachen');
    await fw.status(hetzner, 4711, nu + 11 * 60 * 1000);
    assert.equal(kald, 2);

    fw.nulstil();
    cfSvar.body = { success: true, result: { ipv4_cidrs: [], ipv6_cidrs: [] } };
    assert.deepEqual(await fw.status(hetzner, 4711, nu), { tjekket: null, fejl: 'Cloudflares liste så forkert ud' });
    fw.nulstil();
    cfSvar.status = 503;
    assert.deepEqual(await fw.status(hetzner, 4711, nu), { tjekket: null, fejl: 'Cloudflare svarede 503' });
});

test('status: Hetzner-fejl bliver til "kunne ikke tjekkes", huskes et minut og kaster ikke', async () => {
    let kald = 0;
    const hetzner = async () => { kald++; throw new Error('Hetzner svarede 403'); };
    const nu = Date.UTC(2026, 11, 19, 10, 0, 0);
    assert.deepEqual(await fw.status(hetzner, 4711, nu), { tjekket: null, fejl: 'Hetzner svarede 403' });
    await fw.status(hetzner, 4711, nu + 30 * 1000);
    assert.equal(kald, 1);
    await fw.status(hetzner, 4711, nu + 61 * 1000);
    assert.equal(kald, 2);
});
