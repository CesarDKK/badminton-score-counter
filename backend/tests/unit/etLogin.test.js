// Ét login: reglerne for, hvad en session fra Min side må.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'opdigtet-hemmelighed-til-test-0123456789';
const test = require('node:test');
const assert = require('node:assert/strict');
const et = require('../../config/etLogin');
const { klubAdminAfvist, kodeAftryk, _saetKlubAdminOpslag } = require('../../middleware/klubAdminSession');

test('siderne deles i åbne og låste', () => {
    const dele = ['medlemmer', 'traening', 'betaling', 'boerneattester'];
    assert.deepEqual(et.del(['holdkamp', 'fremmoede', 'betaling'], dele, false), { aabne: ['holdkamp', 'fremmoede'], laast: ['betaling'] });
    assert.deepEqual(et.del(null, dele, true).laast, ['medlemmer', 'betaling', 'users', 'boerneattester']);
    assert.deepEqual(et.del(['betaling'], ['medlemmer'], true), { aabne: [], laast: [] }, 'klubben har ikke delene');
});

test('sessionen fra Min side: lukkede sider, og slut når loginnet, mailen eller koden ændres', async () => {
    let bruger = { id: 7, email: 'lars@example.dk', password_hash: 'h', page_permissions: null, must_change_password: 1 };
    let login = { mail: 'Lars@example.dk', version: 3 };
    _saetKlubAdminOpslag(async () => bruger);
    et._saetLoginOpslag(async () => login);
    const s = () => ({ role: 'club_admin', id: 7, pv: kodeAftryk('h'), viaMinside: 1, mv: 3 });
    const a = s();
    assert.equal(await klubAdminAfvist(a), null);
    assert.ok(Array.isArray(a.permissions) && a.permissions.includes('holdkamp'), '"alle sider" bliver en liste, så backup også er lukket');
    for (const k of et.LAASTE) assert.ok(!a.permissions.includes(k), k);
    login = { mail: 'lars@example.dk', version: 4 };
    assert.ok(await klubAdminAfvist(s()), 'logget ud alle steder');
    login = { mail: 'lårs@example.dk', version: 3 };
    assert.ok(await klubAdminAfvist(s()), 'en anden mail, som databasen ser som den samme');
    login = null;
    assert.ok(await klubAdminAfvist(s()), 'koblingen er væk');
    login = { mail: 'lars@example.dk', version: 3 };
    bruger = { ...bruger, password_hash: 'ny' };
    assert.ok(await klubAdminAfvist(s()), 'koden er nulstillet');
});

test('mailen skal være personens egen', () => {
    const lars = { id: 1, fornavn: 'Lars', efternavn: 'Holm' };
    const mor = { navn: 'Mona Holm' };
    assert.deepEqual(et.delesMail({ ...lars, under18: true }, { kontakter: [mor], logins: [mor] }), { andre: ['Mona Holm'], stop: true });
    assert.deepEqual(et.delesMail(lars, { kontakter: [mor] }), { andre: ['Mona Holm'], stop: false });
    // Lars er selv forælder, og børnene står med hans mail
    assert.deepEqual(et.delesMail(lars, { medlemmer: [lars, { id: 2, fornavn: 'Alma', efternavn: 'Holm', under18: true }], kontakter: [{ navn: 'Lars H. Holm' }], logins: [{ navn: '' }] }), { andre: [], stop: false });
    assert.deepEqual(et.delesMail(lars, { medlemmer: [{ id: 3, fornavn: 'Kaj', efternavn: 'Holm' }] }).andre, ['Kaj Holm']);
});

test('brugernavnet laves af navnet', () => {
    assert.equal(et.brugernavn({ fornavn: 'Lærke Sofie', efternavn: 'Holm Ågård' }, []), 'laerke.aagaard');
    assert.equal(et.brugernavn({ fornavn: 'Lars', efternavn: 'Holm' }, ['Lars.Holm', 'lars.holm2']), 'lars.holm3');
    assert.equal(et.brugernavn({ fornavn: '李', efternavn: '' }, []), 'medlem');
});
