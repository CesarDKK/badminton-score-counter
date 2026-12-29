// En lille efterligning af en udbyders mailserver: STARTTLS, login og modtagelse.
// Bruges af 99z-klub-mail.test.js. srv.nej: { kode: true } afviser login, { til: /…/ } en modtager.
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const path = require('node:path');

function start({ port = 0, bruger, kode }) {
    const cert = ['key', 'cert'].reduce((o, k) => ({ ...o, [k]: fs.readFileSync(path.join(__dirname, 'mail-tls', k === 'key' ? 'noegle.pem' : 'cert.pem')) }), {});
    const srv = { mails: [], logins: 0, ukrypteret: 0, nej: {} };
    const snak = (s, krypteret) => {
        let rest = '', data = null, til = [], fra = '';
        const svar = (t) => s.write(t + '\r\n');
        s.on('error', () => {});
        s.on('data', (d) => {
            rest += d.toString('utf8');
            for (let i; (i = rest.indexOf('\r\n')) >= 0;) {
                const l = rest.slice(0, i);
                rest = rest.slice(i + 2);
                if (data !== null) {
                    if (l === '.') { srv.mails.push({ fra, til: til[0], raa: data }); data = null; svar('250 2.0.0 modtaget'); } else data += l + '\n';
                    continue;
                }
                const k = l.toUpperCase();
                if (k.startsWith('EHLO')) s.write(`250-test\r\n${krypteret ? '250 AUTH PLAIN' : '250 STARTTLS'}\r\n`);
                else if (k === 'STARTTLS') {
                    svar('220 klar');
                    s.removeAllListeners('data');
                    return snak(new tls.TLSSocket(s, { isServer: true, ...cert }), true);
                } else if (k.startsWith('AUTH PLAIN')) {
                    srv.logins++;
                    if (!krypteret) srv.ukrypteret++;
                    const [, b, p] = Buffer.from(l.slice(11), 'base64').toString().split('\0');
                    svar(!srv.nej.kode && b === bruger && p === kode ? '235 2.7.0 ok' : '535 5.7.8 Username and Password not accepted');
                } else if (k.startsWith('MAIL FROM')) { fra = /<(.*?)>/.exec(l)[1]; til = []; svar('250 ok'); }
                else if (k.startsWith('RCPT TO')) {
                    const m = /<(.*?)>/.exec(l)[1];
                    if (srv.nej.til && srv.nej.til.test(m)) svar('550 5.1.1 User unknown'); else { til.push(m); svar('250 ok'); }
                } else if (k === 'DATA') { data = ''; svar('354 skriv'); }
                else if (k === 'QUIT') { svar('221 farvel'); s.end(); } else svar('250 ok');
            }
        });
    };
    const server = net.createServer((s) => { s.write('220 test ESMTP\r\n'); snak(s, false); });
    const aabne = new Set();
    server.on('connection', (s) => { aabne.add(s); s.on('close', () => aabne.delete(s)); });
    srv.stop = () => new Promise(r => { server.close(r); for (const s of aabne) s.destroy(); });
    return new Promise(r => server.listen(port, '127.0.0.1', () => { srv.port = server.address().port; r(srv); }));
}

module.exports = { start };
