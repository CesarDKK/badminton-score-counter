/** Klubbens egen mail: hvad der må skrives, og hvor serveren må forbinde til. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const km = require('../../config/klubMail');

const ind = (m = {}) => ({ udbyder: 'simply', adresse: 'kontakt@klub.dk', kode: 'opdigtet', ...m });

test('udbyderen giver server og port; adressen er brugernavn, og klubben afsendernavn', () => {
    const { vaerdi: v } = km.tolk(ind({ host: 'ond.example.org', port: 25 }), null, 'Klubben');
    assert.deepEqual([v.host, v.port, v.bruger, v.navn, v.loft], ['smtp.simply.com', 587, 'kontakt@klub.dk', 'Klubben', 300]);
    assert.equal(km.tolk(ind({ udbyder: 'google', kode: 'abcd efgh ijkl mnop' }), null, '').vaerdi.kode, 'abcdefghijklmnop');
    assert.equal(km.maaNyhedsbrev(v), false);
});

test('det, der ikke kan bruges, afvises med en forklaring', () => {
    for (const [m, re] of [[{ udbyder: 'x' }, /hvor klubben/], [{ udbyder: 'constructor' }, /hvor klubben/], [{ adresse: 'klub' }, /mailadresse/], [{ adresse: 'a@hotmail.com' }, /Hotmail/],
        [{ kode: '' }, /adgangskoden/], [{ kode: 'a\r\nb' }, /ikke gyldig/], [{ loft: '-1' }, /tal/],
        [{ udbyder: 'anden', host: '127.0.0.1' }, /server/], [{ udbyder: 'anden', host: 'localhost' }, /server/], [{ udbyder: 'anden', host: 'mysql' }, /server/],
        [{ udbyder: 'anden', host: 'smtp.klub.dk', port: '25' }, /Porten/], [{ udbyder: 'anden', host: 'smtp.klub.dk', port: '3306' }, /Porten/]]) {
        assert.match(km.tolk(ind(m), null, 'K').error || '', re, JSON.stringify(m));
    }
});

test('den gemte kode bruges kun til samme server, port og brugernavn', () => {
    const a = { udbyder: 'anden', host: 'smtp.klub.dk', port: '587' };
    const gemt = km.tolk(ind(a), null, 'K').vaerdi;
    assert.equal(km.tolk(ind({ ...a, kode: '' }), gemt, 'K').vaerdi.kode, 'opdigtet');
    for (const m of [{ host: 'smtp.ond.dk' }, { port: '465' }, { bruger: 'x' }]) assert.ok(km.tolk(ind({ ...a, kode: '', ...m }), gemt, 'K').error);
});

test('kun offentlige adresser', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.18.0.2', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.5', '64:ff9b::a00:5', '2002:a00:5::', 'x']) assert.equal(km.offentlig(ip), false, ip);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2a00:1450:4001::1']) assert.equal(km.offentlig(ip), true, ip);
});

test('fejl forklares, så klubben kan rette dem', () => {
    const o = { udbyder: 'google', host: 'smtp.gmail.com', port: 587 };
    assert.match(km.forklar({ code: 'EAUTH' }, o), /app-adgangskode/);
    assert.match(km.forklar({ code: 'EDNS' }, o), /findes ikke/);
    assert.match(km.forklar({ code: 'ETIMEDOUT' }, o), /ingen forbindelse/);
    assert.match(km.forklar({ code: 'ESOCKET', message: "Hostname/IP does not match certificate's altnames" }, o), /krypteres/);
    assert.equal(km.kunModtager({ response: '550 5.1.1 User unknown' }), true);
    assert.equal(km.kunModtager({ command: 'RCPT TO', responseCode: 550, response: '550 5.7.1 Relaying denied' }), false);
});

test('KLUB_MAIL_TEST står ikke i driftens opsætning', () => {
    for (const f of ['docker-compose.yml', '.env.example', 'scripts/ensure-env.sh']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../../..', f), 'utf8'), /KLUB_MAIL_TEST/);
});
