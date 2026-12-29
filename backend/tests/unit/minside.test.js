/**
 * Min side: reglerne for login til medlemmer og forældre (config/minside.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-opdigtet-hemmelighed-0123456789';
const ms = require('../../config/minside');
const klubstyring = require('../../config/klubstyring');
const kb = require('../../config/klubBrugere');
const { BACKUP_TABLES } = require('../../config/klubBackup');
const t = require('../../config/traening');

test('mailen normaliseres, og en ugyldig afvises', () => {
    assert.equal(ms.normaliserMail('  Mette@Example.DK '), 'mette@example.dk');
    for (const v of ['', 'mette', 'mette@', '@example.dk', 'a b@example.dk', null]) assert.equal(ms.normaliserMail(v), null, String(v));
});

test('koden: seks cifre, og aftrykket passer kun til klubben og mailen', () => {
    for (let i = 0; i < 50; i++) assert.match(ms.nyKode(), /^\d{6}$/);
    const a = ms.kodeAftryk('klub', 'mette@example.dk', '123456');
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.ok(ms.sammeAftryk(a, ms.kodeAftryk('klub', 'mette@example.dk', ' 123456 ')));
    assert.ok(!ms.sammeAftryk(a, ms.kodeAftryk('nabo', 'mette@example.dk', '123456')));
    assert.ok(!ms.sammeAftryk(a, ms.kodeAftryk('klub', 'ole@example.dk', '123456')));
    assert.ok(!ms.sammeAftryk(a, ms.kodeAftryk('klub', 'mette@example.dk', '123457')));
    assert.ok(!ms.sammeAftryk(a, 'kort'));
});

test('adgangskoden skal være mindst 8 tegn', () => {
    assert.match(ms.tjekKodeord('1234567'), /mindst 8/);
    assert.match(ms.tjekKodeord(undefined), /mindst 8/);
    assert.equal(ms.tjekKodeord('12345678'), null);
    assert.match(ms.tjekKodeord('x'.repeat(201)), /for lang/);
});

test('en bevist mail peger på alle de familier, klubben har den stående på', () => {
    const k = [{ familie_id: 1, mail: 'Mette@example.dk' }, { familie_id: 2, mail: 'ole@example.dk' }, { familie_id: 3, mail: 'delt@example.dk' }, { familie_id: 4, mail: 'delt@example.dk' }];
    const m = [{ id: 10, familie_id: null, mail: 'sofie@example.dk' }, { id: 11, familie_id: 1, mail: 'mette@example.dk' },
        { id: 12, familie_id: null, mail: 'to@example.dk' }, { id: 13, familie_id: null, mail: 'to@example.dk' }, { id: 14, familie_id: 2, mail: 'sofie2@example.dk' }];
    const f = (mail, kk = k, mm = m) => ms.familierForMail(mail, kk, mm);
    assert.deepEqual(f('mette@example.dk'), { familieIder: [1], medlemIder: [] }, 'forælder og barn i samme familie');
    assert.deepEqual(f('ole@example.dk'), { familieIder: [2], medlemIder: [] });
    assert.deepEqual(f('sofie@example.dk'), { familieIder: [], medlemIder: [10] }, 'et voksent medlem uden familie');
    assert.deepEqual(f('delt@example.dk'), { familieIder: [3, 4], medlemIder: [] }, 'en forælder med børn i to familier får begge');
    assert.deepEqual(f('to@example.dk'), { familieIder: [], medlemIder: [12, 13] });
    assert.deepEqual(f('ukendt@example.dk'), { familieIder: [], medlemIder: [] });
    assert.deepEqual(f('', [{ familie_id: 1, mail: '' }], [{ id: 1, familie_id: null, mail: '' }]), { familieIder: [], medlemIder: [] }, 'en tom mail er ikke en mail');
});

test('ligner: samme navn og fødselsdato som et af klubbens egne — kun et vink', () => {
    const klub = { id: 1, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', selvoprettet: false };
    const udenDato = { id: 2, fornavn: 'Karl', efternavn: 'Lind', foedselsdato: null, selvoprettet: false };
    const andre = [klub, udenDato, { id: 3, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03', selvoprettet: true }];
    assert.deepEqual(ms.ligner({ id: 9, fornavn: ' alma ', efternavn: 'HOLM', foedselsdato: '2016-05-03' }, andre), [1], 'ikke et andet selvoprettet');
    assert.deepEqual(ms.ligner({ id: 9, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2015-01-01' }, andre), [], 'anden fødselsdato');
    assert.deepEqual(ms.ligner({ id: 9, fornavn: 'Karl', efternavn: 'Lind', foedselsdato: '2012-02-02' }, andre), [2], 'klubben mangler datoen');
    assert.deepEqual(ms.ligner({ id: 1, fornavn: 'Alma', efternavn: 'Holm', foedselsdato: '2016-05-03' }, andre), [], 'ikke sig selv');
});

test('profilen: navn skal med, telefonen skal ligne et nummer', () => {
    assert.match(ms.normaliserProfil({ navn: ' ' }).error, /navn/);
    assert.match(ms.normaliserProfil({ navn: 'Mette Holm', telefon: 'ring til mig' }).error, /Telefon/);
    assert.deepEqual(ms.normaliserProfil({ navn: '  Mette   Holm ', telefon: '+45 20 11 22 33' }).value, { navn: 'Mette Holm', telefon: '+45 20 11 22 33' });
    assert.equal(ms.efternavnAf('Mette Marie Holm'), 'Holm');
    assert.equal(ms.efternavnAf('Mette'), '');
});

test('Min side er en del, der kræver Medlemmer — og har ingen side i admin', () => {
    assert.deepEqual(klubstyring.normaliser({ aktiv: true, dele: ['minside'] }).dele, ['medlemmer', 'minside']);
    assert.ok(!kb.siderFor(['medlemmer', 'minside']).some(s => s.klubstyring === 'minside'));
});

test('login-tabellerne er ikke med i klubbens backup-fil', () => {
    for (const tabel of ['medlem_logins', 'medlem_login_koder', 'medlem_invitationer']) assert.ok(!BACKUP_TABLES.includes(tabel), tabel);
});

test('mail uden SMTP: intet sendes, og mailens hoved kan ikke få ekstra linjer', async () => {
    const mail = require('../../config/mail');
    const fil = path.join(require('node:os').tmpdir(), `mail-test-${process.pid}.jsonl`);
    const foer = { ...process.env };
    try {
        delete process.env.SMTP_HOST; delete process.env.MAIL_FIL; delete process.env.MAIL_LOG;
        const advarsel = console.warn; console.warn = () => {};
        try { assert.equal(await mail.send({ til: 'a@example.dk', emne: 'x', tekst: 'y' }), false); } finally { console.warn = advarsel; }
        assert.equal(mail.kanSende(), false, 'uden mail holdes oprettelse af login lukket');
        process.env.MAIL_FIL = fil;
        assert.equal(await mail.send({ til: 'a@example.dk\nBcc: b@example.dk', emne: 'Hej\r\nX-Ekstra: 1', tekst: 'kode 123456' }), true);
        const m = JSON.parse(fs.readFileSync(fil, 'utf8').trim());
        assert.deepEqual([m.til.includes('\n'), m.emne.includes('\n'), m.tekst], [false, false, 'kode 123456']);
    } finally {
        process.env = foer;
        fs.rmSync(fil, { force: true });
    }
});

test('koder kan have deres egen afsender; uden den bruges den almindelige', async () => {
    const mail = require('../../config/mail');
    const sn = require('../../config/serverNoegler');
    const fil = path.join(require('node:os').tmpdir(), `mail-koder-${process.pid}.jsonl`);
    const foer = { ...process.env };
    const alm = { SMTP_HOST: { vaerdi: 'smtp.example.dk' }, MAIL_FROM: { vaerdi: 'Klub <noreply@example.dk>' } };
    try {
        for (const n of ['SMTP_HOST', 'MAIL_FROM', 'MAIL_FROM_KODER', 'MAIL_SVAR_TIL']) delete process.env[n];
        process.env.MAIL_FIL = fil;
        sn._saet(alm);
        await mail.send({ koder: true, til: 'a@example.dk', emne: 'Kode', tekst: '1' });
        sn._saet({ ...alm, MAIL_FROM_KODER: { vaerdi: 'Klub <kode@example.dk>' } });
        await mail.send({ koder: true, til: 'a@example.dk', emne: 'Kode', tekst: '2' });
        await mail.send({ til: 'a@example.dk', emne: 'Rykker', tekst: '3' });
        assert.deepEqual(fs.readFileSync(fil, 'utf8').trim().split('\n').map(l => JSON.parse(l).fra),
            ['Klub <noreply@example.dk>', 'Klub <kode@example.dk>', 'Klub <noreply@example.dk>']);
        // Svaradressen: mailens egen, ellers den fælles, ellers ingen
        sn._saet({ ...alm, MAIL_SVAR_TIL: { vaerdi: 'svar@example.dk' } });
        await mail.send({ til: 'a@example.dk', emne: 'Kode', tekst: '4' });
        await mail.send({ til: 'a@example.dk', emne: 'Hold', tekst: '5', svarTil: 'klub@example.dk' });
        assert.deepEqual(fs.readFileSync(fil, 'utf8').trim().split('\n').map(l => JSON.parse(l).svarTil),
            [undefined, undefined, undefined, 'svar@example.dk', 'klub@example.dk']);
    } finally {
        process.env = foer;
        sn._saet({});
        fs.rmSync(fil, { force: true });
    }
});

test('dagens hold for træneren: efter klokkeslæt, og ikke på en feriedag', () => {
    const hold = { saeson_start: '2026-08-01', saeson_slut: '2027-06-30' };
    const tider = [{ ugedag: 7, fra: '18:30', til: '20:00', baner: '1' }, { ugedag: 7, fra: '17:00', til: '18:30', baner: '2' }, { ugedag: 1, fra: '16:00', til: '17:00', baner: '' }];
    assert.deepEqual(t.tiderIDag(hold, tider, [], '2026-12-27').map(x => x.fra), ['17:00', '18:30']);   // en søndag
    assert.deepEqual(t.tiderIDag(hold, tider, [{ fra: '2026-12-21', til: '2027-01-03' }], '2026-12-27'), []);
    assert.deepEqual(t.tiderIDag(hold, tider, [], '2026-12-29'), [], 'tirsdag: ingen træning');
    assert.deepEqual(t.tiderIDag({ saeson_start: '2027-01-01', saeson_slut: '2027-06-30' }, tider, [], '2026-12-27'), [], 'før sæsonen');
});

test('siden venter: et spørgsmål stilles, før siden spærrer sine knapper', () => {
    // "Tilmeld?", "Meld fra?" og "Log ud alle steder?": ms-venter slår alle knapper fra, så
    // spoerg() må aldrig stå inde i goer() — så kan der ikke svares
    const js = fs.readFileSync(path.join(__dirname, '../../../frontend/minside.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '../../../frontend/medlem.css'), 'utf8');
    assert.match(css, /\.ms-venter button \{ pointer-events: none/);
    assert.equal((js.match(/await spoerg\(/g) || []).length, 4);
    assert.match(js, /\n    const svar = await window\.TilmeldHold\.spoerg\(/);
    for (const del of js.split(/goer\(async \(\) => \{/).slice(1)) assert.doesNotMatch(del.split(/\n {4,8}\}\);/)[0], /spoerg\(/);
});

test('næste træning: uden ferier, og en træning, der er slut i dag, tæller ikke', () => {
    const hold = { saeson_start: '2026-08-01', saeson_slut: '2027-06-30' };
    const tider = [{ ugedag: 1, fra: '16:00', til: '17:00', baner: '1–3', hal: 'Hal 1' }, { ugedag: 4, fra: '17:00', til: '18:00', baner: '' }];
    const n = (idag, kl, fri = []) => t.naesteTraening(hold, tider, fri, idag, kl);
    assert.deepEqual(n('2026-12-28', '15:00'), { dato: '2026-12-28', fra: '16:00', til: '17:00', baner: '1–3', hal: 'Hal 1' });   // en mandag
    assert.equal(n('2026-12-28', '16:30').dato, '2026-12-28', 'i gang');
    assert.equal(n('2026-12-28', '17:00').dato, '2026-12-31');
    assert.equal(n('2026-12-28', '17:00', [{ fra: '2026-12-24', til: '2027-01-03' }]).dato, '2027-01-04');
    assert.equal(t.naesteTraening({ ...hold, saeson_slut: '2026-12-28' }, tider, [], '2026-12-28', '18:00'), null, 'sæsonen er slut');
    assert.equal(t.naesteTraening(hold, [], [], '2026-12-28'), null);
});

test('tiderne som linjer: samme tid på flere dage samles', () => {
    assert.deepEqual(t.tiderLinjer([{ ugedag: 1, fra: '17:00', til: '18:30', baner: '1–4', hal: 'Hal 1' }, { ugedag: 3, fra: '17:00', til: '18:30', baner: '1–4', hal: 'Hal 1' }, { ugedag: 5, fra: '16:00', til: '17:00', baner: '' }]),
        [{ dage: 'Mandag og onsdag', kl: '17.00–18.30', hal: 'Hal 1', bane: 'bane 1–4' }, { dage: 'Fredag', kl: '16.00–17.00', hal: '', bane: '' }]);
});
