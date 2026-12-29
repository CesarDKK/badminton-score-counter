// Koder fra en kode-app (TOTP, RFC 6238): SHA-1, 6 tal, 30 sekunder — det, alle
// kode-apps kan (Google og Microsoft Authenticator, iPhones Adgangskoder m.fl.).
const crypto = require('crypto');

const ALFABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TRIN_SEK = 30;

const nyHemmelighed = () => Array.from(crypto.randomBytes(32), b => ALFABET[b & 31]).join('');   // 160 bit

function fraBase32(s) {
    let bits = 0, n = 0;
    const ud = [];
    for (const c of s) {
        const v = ALFABET.indexOf(c);
        if (v < 0) throw new Error('Ugyldig hemmelighed');
        bits = (bits << 5) | v;
        n += 5;
        if (n >= 8) { n -= 8; ud.push((bits >>> n) & 255); bits &= (1 << n) - 1; }
    }
    return Buffer.from(ud);
}

const trinNu = (ms = Date.now()) => Math.floor(ms / 1000 / TRIN_SEK);

function kodeFor(hemmelig, trin) {
    const t = Buffer.alloc(8);
    t.writeBigUInt64BE(BigInt(trin));
    const h = crypto.createHmac('sha1', fraBase32(hemmelig)).update(t).digest();
    const o = h[19] & 15;
    return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}

// → trinnet, koden passer til, eller null. Ét trin til hver side: telefonens ur går sjældent
// helt rigtigt. Et trin, der er brugt (eller ældre), passer ikke igen.
function tjek(hemmelig, kode, sidsteTrin = 0, ms = Date.now()) {
    const k = String(kode == null ? '' : kode).replace(/\s/g, '');
    if (!/^\d{6}$/.test(k)) return null;
    for (const trin of [0, -1, 1].map(d => trinNu(ms) + d)) {
        if (trin > sidsteTrin && crypto.timingSafeEqual(Buffer.from(kodeFor(hemmelig, trin)), Buffer.from(k))) return trin;
    }
    return null;
}

const adresse = (hemmelig, klub, bruger) =>
    `otpauth://totp/${encodeURIComponent(`${klub}:${bruger}`)}?secret=${hemmelig}&issuer=${encodeURIComponent(klub)}`;

module.exports = { nyHemmelighed, kodeFor, trinNu, tjek, adresse };
