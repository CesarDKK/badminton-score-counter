/**
 * Passer Hetzner-firewallen foran serveren til Cloudflares net?
 *
 * Serveren må kun kunne nås gennem Cloudflare: firewallen åbner port 443 for
 * Cloudflares net og ikke andre. Tager Cloudflare et nyt net i brug, som
 * firewallen ikke kender, får besøgende via det fejl 522 — og står en webport
 * åben for alle, kan man gå uden om Cloudflare. Begge dele vises i super-admin
 * under Serverens helbred.
 *
 * Kun læsning: Cloudflares offentlige liste og firewallens regler (med den
 * læse-nøgle, config/hetzner.js allerede har). Firewallen rettes i hånden i
 * Hetzner Console — koden skriver aldrig til Hetzner.
 */
const net = require('net');

const CF_URL = 'https://api.cloudflare.com/client/v4/ips';
const TIMEOUT_MS = 8000;
const CACHE_MS = 10 * 60 * 1000;
// Porte, nginx svarer på (docker-compose.yml). 443 er den, Cloudflare bruger.
const WEBPORTE = [80, 443, 8080];
const VIS_MAKS = 12;

let cache = null;   // { tid, serverId, data }

// "173.245.48.0/20" / "2400:cb00::/32" → { v, p, bits, start (BigInt), tekst } eller null
function cidr(tekst) {
    const m = /^([0-9a-f.:]+)(?:\/(\d{1,3}))?$/i.exec(String(tekst == null ? '' : tekst).trim());
    if (!m) return null;
    const v = net.isIP(m[1]);
    if (!v) return null;
    const bits = v === 4 ? 32 : 128;
    const p = m[2] === undefined ? bits : Number(m[2]);
    if (p > bits) return null;
    let tal = 0n;
    if (v === 4) {
        for (const d of m[1].split('.')) tal = (tal << 8n) | BigInt(d);
    } else {
        if (m[1].includes('.')) return null;   // IPv4 pakket ind i IPv6 bruges ikke i firewall-regler
        const [foer, efter] = m[1].split('::');
        const a = foer ? foer.split(':') : [];
        const b = efter ? efter.split(':') : [];
        const grupper = m[1].includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
        if (grupper.length !== 8) return null;
        for (const g of grupper) tal = (tal << 16n) | BigInt(parseInt(g, 16));
    }
    const vaert = BigInt(bits - p);
    return { v, p, bits, start: (tal >> vaert) << vaert, tekst: `${m[1].toLowerCase()}/${p}` };
}

// Ligger b helt inde i a?
function indeholder(a, b) {
    if (a.v !== b.v || a.p > b.p) return false;
    const vaert = BigInt(a.bits - a.p);
    return (a.start >> vaert) === (b.start >> vaert);
}

// Gælder reglens port-felt ("443", "80-443") for porten?
function daekkerPort(port, nr) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(String(port == null ? '' : port).trim());
    if (!m) return false;
    const fra = Number(m[1]);
    const til = m[2] === undefined ? fra : Number(m[2]);
    return fra <= nr && nr <= til;
}

// Firewalls, der gælder for serveren — sat direkte på den eller via en label
function forServer(firewalls, serverId) {
    const rammer = (x) => x && x.type === 'server' && x.server && Number(x.server.id) === Number(serverId);
    return (firewalls || []).filter(f => (f.applied_to || []).some(a =>
        rammer(a) || (a.applied_to_resources || []).some(rammer)));
}

/**
 * Ren sammenligning (testes i tests/unit/cloudflare-firewall.test.js).
 * cf: Cloudflares net som tekst. Svar:
 *   { tilstand: 'ingen' }                       ingen firewall på serveren
 *   { tilstand: 'lukket', firewalls }           port 443 er slet ikke åben
 *   { tilstand: 'ok' | 'afvigelse', firewalls, cfAntal,
 *     mangler: [net],                           Cloudflare-net, port 443 ikke er åben for
 *     aabne: [port],                            webporte, der er åbne for alle
 *     andre: [{ port, net: [..] }] }            webporte åbne for net uden for Cloudflare
 */
function sammenlign(firewalls, serverId, cf) {
    const mine = forServer(firewalls, serverId);
    if (!mine.length) return { tilstand: 'ingen' };
    const navne = mine.map(f => String(f.name || f.id));
    const cfNet = cf.map(cidr).filter(Boolean);

    const kilder = (port) => {
        const set = new Map();
        for (const f of mine) {
            for (const r of f.rules || []) {
                if (r.direction !== 'in' || r.protocol !== 'tcp' || !daekkerPort(r.port, port)) continue;
                for (const s of r.source_ips || []) {
                    const c = cidr(s);
                    if (c) set.set(c.tekst, c);
                }
            }
        }
        return [...set.values()];
    };

    const paa443 = kilder(443);
    if (!paa443.length) return { tilstand: 'lukket', firewalls: navne };

    const mangler = cfNet.filter(c => !paa443.some(k => indeholder(k, c))).map(c => c.tekst);
    const aabne = [];
    const andre = [];
    for (const port of WEBPORTE) {
        const k = port === 443 ? paa443 : kilder(port);
        if (k.some(x => x.p === 0)) { aabne.push(port); continue; }
        const uden = k.filter(x => !cfNet.some(c => indeholder(c, x))).map(x => x.tekst);
        if (uden.length) andre.push({ port, antal: uden.length, net: uden.slice(0, VIS_MAKS) });
    }
    return {
        tilstand: mangler.length || aabne.length ? 'afvigelse' : 'ok',
        firewalls: navne,
        cfAntal: cfNet.length,
        manglerAntal: mangler.length,
        mangler: mangler.slice(0, VIS_MAKS),
        aabne,
        andre
    };
}

// Cloudflares liste. En tom eller mærkelig liste må ikke blive til en falsk
// advarsel om, at alle net mangler — så den afvises.
async function hentCloudflare() {
    let r;
    try {
        r = await fetch(CF_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
        throw new Error(e.name === 'TimeoutError' ? 'Cloudflare svarede ikke inden for 8 sekunder' : `Kunne ikke nå Cloudflare: ${e.message}`);
    }
    if (!r.ok) throw new Error(`Cloudflare svarede ${r.status}`);
    let j;
    try { j = await r.json(); } catch { throw new Error('Cloudflares liste kunne ikke læses'); }
    const res = (j && j.result) || {};
    const v4 = (Array.isArray(res.ipv4_cidrs) ? res.ipv4_cidrs : []).filter(x => { const c = cidr(x); return c && c.v === 4 && c.p >= 8; });
    const v6 = (Array.isArray(res.ipv6_cidrs) ? res.ipv6_cidrs : []).filter(x => { const c = cidr(x); return c && c.v === 6 && c.p >= 16; });
    if (v4.length < 5 || v6.length < 3 || v4.length + v6.length > 500) throw new Error('Cloudflares liste så forkert ud');
    return [...v4, ...v6];
}

/**
 * Til config/hetzner.js. hentHetzner(sti) er et GET-kald med læse-nøglen.
 * Kaster aldrig: { tjekket: ISO, ...sammenlign() } eller { tjekket: null, fejl }.
 */
async function status(hentHetzner, serverId, nu = Date.now()) {
    if (cache && cache.serverId === serverId && nu - cache.tid < CACHE_MS) return cache.data;
    let data;
    try {
        const [cf, { firewalls = [] }] = await Promise.all([hentCloudflare(), hentHetzner('/firewalls?per_page=50')]);
        data = { tjekket: new Date(nu).toISOString(), ...sammenlign(firewalls, serverId, cf) };
    } catch (e) {
        // En fejl huskes kun et minut — siden spørger hvert minut, og hvert forsøg kan vare 8 sekunder
        data = { tjekket: null, fejl: e.message || 'ukendt fejl' };
        cache = { tid: nu - CACHE_MS + 60 * 1000, serverId, data };
        return data;
    }
    cache = { tid: nu, serverId, data };
    return data;
}

function nulstil() { cache = null; }

module.exports = { status, sammenlign, cidr, indeholder, daekkerPort, forServer, hentCloudflare, nulstil, WEBPORTE };
