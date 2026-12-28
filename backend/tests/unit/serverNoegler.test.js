// Serverens nøgler fra super-admin (config/serverNoegler.js): hvad der gemmes, hvad der vises, og hvad der gælder
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'unit-opdigtet-hemmelighed-0123456789abcdef';
const sn = require('../../config/serverNoegler');
const ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'MAIL_FROM_KODER', 'MAIL_FROM_NYHEDER', 'MAIL_SVAR_TIL', 'MAIL_DAGLOFT', 'SMS_API_KEY', 'SMS_AFSENDER'];
beforeEach(() => { for (const n of ENV) delete process.env[n]; sn._saet({}); });

const GID = '1234-abc.apps.googleusercontent.com';
const MID = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';

test('forbered: felterne tjekkes, og alle krævede skal med', () => {
    assert.deepEqual(sn.forbered('google', { GOOGLE_CLIENT_ID: ` ${GID} `, GOOGLE_CLIENT_SECRET: 'GOCSPX-hemmelig-123' }).vaerdier,
        { GOOGLE_CLIENT_ID: GID, GOOGLE_CLIENT_SECRET: 'GOCSPX-hemmelig-123' });
    assert.match(sn.forbered('google', { GOOGLE_CLIENT_ID: GID }).error, /Udfyld/);
    assert.match(sn.forbered('google', { GOOGLE_CLIENT_ID: 'forkert', GOOGLE_CLIENT_SECRET: 'GOCSPX-hemmelig-123' }).error, /googleusercontent/);
    assert.match(sn.forbered('microsoft', { MICROSOFT_CLIENT_ID: 'ikke-et-id', MICROSOFT_CLIENT_SECRET: 'abcdefghijkl' }).error, /36 tegn/);
    assert.ok(sn.forbered('microsoft', { MICROSOFT_CLIENT_ID: MID, MICROSOFT_CLIENT_SECRET: 'abc~DEF.123456' }).vaerdier);
    assert.equal(sn.forbered('andet', {}).error, 'Ukendt gruppe');
    assert.equal(sn.forbered('constructor', {}).error, 'Ukendt gruppe');
});

test('forbered: mail — port, afsender og adgangskode til brugernavnet', () => {
    const ok = sn.forbered('mail', { SMTP_HOST: 'smtp-relay.brevo.com', SMTP_PORT: '587', SMTP_USER: 'bruger@smtp-brevo.com', SMTP_PASS: ' med mellemrum ', MAIL_FROM: 'Badmintonapp <noreply@badmintonapp.dk>' });
    assert.equal(ok.vaerdier.SMTP_PASS, ' med mellemrum ', 'adgangskoden gemmes, som den er skrevet');
    assert.ok(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk' }).vaerdier, 'kun serveren er krævet');
    assert.match(sn.forbered('mail', { SMTP_HOST: 'http://mail.example.dk' }).error, /navn/);
    assert.match(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', SMTP_PORT: '99999' }).error, /Porten/);
    assert.match(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', SMTP_USER: 'x' }).error, /adgangskoden/);
    // Ingen linjeskift i afsenderen: den står i mailens hoved
    assert.match(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', MAIL_FROM: 'a@b.dk\r\nBcc: alle@example.dk' }).error, /Afsenderen/);
    assert.ok(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', MAIL_FROM: 'noreply@badmintonapp.dk' }).vaerdier);
    assert.match(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', MAIL_FROM_KODER: 'a@b.dk\nBcc: c@d.dk' }).error, /Afsenderen/);
    assert.equal(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', MAIL_FROM_KODER: 'kode@badmintonapp.dk' }).vaerdier.MAIL_FROM_KODER, 'kode@badmintonapp.dk');
    for (const v of ['a@b.dk, c@d.dk', 'Navn <a@b.dk>', 'a@b.dk\nBcc: c@d.dk']) assert.match(sn.forbered('mail', { SMTP_HOST: 'mail.example.dk', MAIL_SVAR_TIL: v }).error, /Svaradressen/, v);
});

test('forbered: sms — API-nøglen er ikke SMTP-nøglen, og afsenderen er højst 11 tegn', () => {
    const N = 'xkeysib-opdigtet-1234567890';
    assert.ok(sn.forbered('sms', { SMS_API_KEY: N, SMS_AFSENDER: 'Badminton' }).vaerdier);
    assert.match(sn.forbered('sms', { SMS_API_KEY: 'xsmtpsib-opdigtet-1234567890', SMS_AFSENDER: 'Badminton' }).error, /xkeysib/);
    assert.match(sn.forbered('sms', { SMS_API_KEY: N }).error, /Udfyld/);
    for (const a of ['Badmintonapp', 'Min klub', 'Rødovre', '12345678', 'ab']) assert.match(sn.forbered('sms', { SMS_API_KEY: N, SMS_AFSENDER: a }).error, /3-11 tegn/, a);
});

test('et tomt hemmeligt felt beholder det gemte — de andre felter kan rettes uden at skrive det igen', () => {
    const gemt = { SMTP_HOST: { vaerdi: 'gammel.example.dk' }, SMTP_USER: { vaerdi: 'u' }, SMTP_PASS: { vaerdi: 'hemmelig-kode' } };
    const f = sn.forbered('mail', { SMTP_HOST: 'ny.example.dk', SMTP_USER: 'u', SMTP_PASS: '' }, gemt);
    assert.deepEqual(f.vaerdier, { SMTP_HOST: 'ny.example.dk', SMTP_USER: 'u', SMTP_PASS: 'hemmelig-kode' });
    // Et ikke-hemmeligt felt, der tømmes, bliver tømt
    assert.equal(sn.forbered('mail', { SMTP_HOST: 'ny.example.dk' }, { ...gemt, MAIL_FROM: { vaerdi: 'a@b.dk' } }).vaerdier.MAIL_FROM, undefined);
});

test('status viser aldrig en hemmelig værdi', () => {
    sn._saet({ GOOGLE_CLIENT_ID: { vaerdi: GID, opdateret: new Date('2026-12-28T12:00:00Z') }, GOOGLE_CLIENT_SECRET: { vaerdi: 'GOCSPX-meget-hemmelig' },
        SMTP_HOST: { vaerdi: 'mail.example.dk' }, SMTP_PASS: { vaerdi: 'smtp-hemmelig' } });
    const s = sn.status();
    assert.ok(!JSON.stringify(s).includes('hemmelig'));
    assert.equal(s.google.kilde, 'admin');
    assert.deepEqual(s.google.felter, { GOOGLE_CLIENT_ID: { vaerdi: GID }, GOOGLE_CLIENT_SECRET: { gemt: true } });
    assert.equal(s.microsoft.kilde, null);
    assert.deepEqual(s.mail.felter.SMTP_PASS, { gemt: true });
    assert.equal(sn.hent('GOOGLE_CLIENT_SECRET'), 'GOCSPX-meget-hemmelig');
    assert.equal(sn.hent('SMTP_PORT'), '587', 'standardporten');
    assert.equal(sn.hent('JWT_SECRET'), '', 'kun de kendte felter');
});

test('.env går forud for hele gruppen; en secret, der ikke kan læses, meldes', () => {
    sn._saet({ GOOGLE_CLIENT_ID: { vaerdi: GID }, GOOGLE_CLIENT_SECRET: { vaerdi: 'fra-super-admin' }, MICROSOFT_CLIENT_ID: { vaerdi: MID }, MICROSOFT_CLIENT_SECRET: { vaerdi: '', ulaeselig: true } });
    process.env.GOOGLE_CLIENT_ID = 'env.apps.googleusercontent.com';
    assert.equal(sn.hent('GOOGLE_CLIENT_ID'), 'env.apps.googleusercontent.com');
    assert.equal(sn.hent('GOOGLE_CLIENT_SECRET'), '', 'secret fra super-admin blandes ikke med et id fra .env');
    assert.equal(sn.status().google.kilde, 'env');
    assert.equal(sn.iEnv('google'), true);
    assert.equal(sn.iEnv('mail'), false);
    const m = sn.status().microsoft;
    assert.equal(m.kilde, null);
    assert.equal(m.ulaeselig, true);
});

test('login med Google følger nøglerne fra super-admin uden genstart', () => {
    const el = require('../../config/eksternLogin');
    assert.equal(el.opsat('google'), false);
    sn._saet({ GOOGLE_CLIENT_ID: { vaerdi: GID }, GOOGLE_CLIENT_SECRET: { vaerdi: 'GOCSPX-hemmelig-123' } });
    assert.equal(el.opsat('google'), true);
    assert.equal(new URL(el.loginUrl('google', 'S', 't')).searchParams.get('client_id'), GID);
    assert.equal(el.opsat('microsoft'), false);
    sn._saet({});
    assert.equal(el.opsat('google'), false);
});
