// SMS via Brevo (config/sms.js): numre, længde, og hvad der sendes. Brevo efterlignes — ingen rigtige SMS'er.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'unit-opdigtet-hemmelighed-0123456789abcdef';
const sn = require('../../config/serverNoegler');
const sms = require('../../config/sms');

const rigtigFetch = global.fetch;
let kald, svar;
beforeEach(() => {
    delete process.env.SMS_API_KEY; delete process.env.SMS_AFSENDER; delete process.env.SMS_API_URL;
    sn._saet({});
    kald = []; svar = { ok: true, status: 201, json: async () => ({ messageId: 1 }) };
    global.fetch = async (url, valg) => { kald.push({ url, ...valg }); if (svar instanceof Error) throw svar; return svar; };
});
afterEach(() => { global.fetch = rigtigFetch; });
const saetOp = () => sn._saet({ SMS_API_KEY: { vaerdi: 'xkeysib-opdigtet-1234567890' }, SMS_AFSENDER: { vaerdi: 'Badminton' } });

test('danskNummer: samme nummer skrevet på flere måder, og udenlandske afvises', () => {
    for (const n of ['20112233', '20 11 22 33', '+45 20 11 22 33', '004520112233', '4520112233', '20-11-22-33']) assert.equal(sms.danskNummer(n), '4520112233', n);
    // 45 er også starten på et almindeligt nummer
    assert.equal(sms.danskNummer('45112233'), '4545112233');
    for (const n of ['', null, undefined, '2011223', '201122334', '+4670112233', '+46701122334', '10112233', 'abc', '20112233,20112234']) assert.equal(sms.danskNummer(n), null, String(n));
});

test("maal: danske bogstaver er almindelige tegn; emoji gør SMS'en kortere", () => {
    assert.deepEqual(sms.maal('Træning aflyst på bane 3. Mød ikke op — '.replace('—', '-')), { unicode: false, laengde: 40, antal: 1 });
    assert.equal(sms.maal('ø'.repeat(160)).antal, 1);
    assert.equal(sms.maal('ø'.repeat(161)).antal, 2);
    assert.equal(sms.maal('a'.repeat(307)).antal, 3);
    assert.equal(sms.maal('€'.repeat(81)).antal, 2, '€ fylder to');
    assert.deepEqual(sms.maal('🏸'), { unicode: true, laengde: 2, antal: 1 });
    assert.equal(sms.maal('🏸' + 'a'.repeat(69)).antal, 2);
    assert.equal(sms.maal('').antal, 0);
});

test('uden opsætning sendes intet', async () => {
    assert.equal(sms.kanSende(), false);
    assert.match((await sms.send({ til: '20112233', tekst: 'Hej' })).fejl, /ikke sat op/);
    assert.equal(kald.length, 0);
});

test('send: det, Brevo får', async () => {
    saetOp();
    assert.deepEqual(await sms.send({ til: '20 11 22 33', tekst: ' Træning aflyst ', tag: 'test' }), { ok: true, antal: 1 });
    assert.equal(kald[0].url, 'https://api.brevo.com/v3/transactionalSMS/send');
    assert.equal(kald[0].headers['api-key'], 'xkeysib-opdigtet-1234567890');
    assert.deepEqual(JSON.parse(kald[0].body), { sender: 'Badminton', recipient: '4520112233', content: 'Træning aflyst', type: 'transactional', unicodeEnabled: false, tag: 'test' });
    // Forkert nummer eller tom besked når aldrig ud
    assert.equal((await sms.send({ til: '+46701122334', tekst: 'Hej' })).ok, false);
    assert.equal((await sms.send({ til: '20112233', tekst: '  ' })).ok, false);
    assert.equal(kald.length, 1);
});

test('send: Brevos fejl gives videre, og en død forbindelse vælter intet', async () => {
    saetOp();
    svar = { ok: false, status: 402, json: async () => ({ code: 'not_enough_credits', message: 'You do not have enough credits' }) };
    assert.deepEqual(await sms.send({ til: '20112233', tekst: 'Hej' }), { ok: false, fejl: 'You do not have enough credits' });
    svar = { ok: false, status: 500, json: async () => { throw new Error('ikke JSON'); } };
    assert.match((await sms.send({ til: '20112233', tekst: 'Hej' })).fejl, /500/);
    svar = new Error('ECONNREFUSED');
    assert.match((await sms.send({ til: '20112233', tekst: 'Hej' })).fejl, /kunne ikke nås/);
});
