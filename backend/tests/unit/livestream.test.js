/**
 * Unit-tests af livestream (screens/livestream.js): admins opsætning, hvornår en
 * bane sendes, overlayet og PC'ernes status — ingen server, ingen database.
 *
 * Kør: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ls = require('../../screens/livestream');

const NU = 1_800_000_000_000;
const MIN = 60 * 1000;
const OPS = { enabled: 1, stream_key: 'abcd-efgh-ijkl-mnop', stream_url: ls.STANDARD_URL, overlay: 1 };
const gs = (ekstra = {}) => ({
    player1_name: 'Hansen', player1_name2: 'Makker 1', player1_score: 0, player1_games: 0,
    player2_name: 'Jensen', player2_name2: 'Makker 2', player2_score: 0, player2_games: 0,
    match_start_time: null, match_end_time: null, match_completed: 0,
    set_scores_history: '[]', updated_at: new Date(NU - MIN), ...ekstra
});

test('opsætning: YouTube-adressen er standard, og nøglen valideres', () => {
    assert.deepEqual(ls.rensOpsaetning({ enabled: true, streamKey: ' abcd-efgh-ijkl-mnop ' }),
        { enabled: true, overlay: true, stream_url: ls.STANDARD_URL, stream_key: 'abcd-efgh-ijkl-mnop' });
    // Tom nøgle = uændret, fjernNoegle = fjern
    assert.equal(ls.rensOpsaetning({ enabled: false, streamKey: '' }).stream_key, undefined);
    assert.equal(ls.rensOpsaetning({ fjernNoegle: true }).stream_key, null);
    assert.ok(ls.rensOpsaetning({ streamKey: 'ab' }).fejl);
    assert.ok(ls.rensOpsaetning({ streamKey: 'a/b/c/d' }).fejl);
    assert.ok(ls.rensOpsaetning({ streamKey: 'med mellemrum' }).fejl);
    // Facebooks nøgler har ?s_bl=…&a=… med
    assert.equal(ls.rensOpsaetning({ streamUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/',
        streamKey: 'FB-123456789-0-AbCdEf?s_bl=1&a=xyz' }).stream_key, 'FB-123456789-0-AbCdEf?s_bl=1&a=xyz');
});

test('opsætning: kun rtmp:// og rtmps:// uden brugernavn', () => {
    assert.ok(ls.gyldigUrl('rtmp://a.rtmp.youtube.com/live2'));
    assert.ok(!ls.gyldigUrl('https://youtube.com/live2'));
    assert.ok(!ls.gyldigUrl('rtmps://bruger:kode@host/live'));
    assert.ok(!ls.gyldigUrl('file:///etc/passwd'));
    assert.ok(ls.rensOpsaetning({ streamUrl: 'http://x' }).fejl);
});

test('admin ser kun slutningen af nøglen', () => {
    assert.equal(ls.noegleSlut('abcd-efgh-ijkl-mnop'), '…mnop');
    assert.equal(ls.noegleSlut(null), null);
});

test('sendes ikke: slået fra, uden nøgle, badmintonplanner eller ingen kamp', () => {
    assert.equal(ls.beslutning({ opsaetning: null, gs: gs(), nu: NU }).grund, 'slaaet-fra');
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, enabled: 0 }, gs: gs(), nu: NU }).grund, 'slaaet-fra');
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, stream_key: null }, gs: gs(), nu: NU }).grund, 'mangler-noegle');
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs({ player1_score: 5 }), planner: { court_number: 3 }, nu: NU }).grund, 'badmintonplanner');
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs({ player1_name: 'Spiller 1', player2_name: 'Spiller 2' }), nu: NU }).grund, 'ingen-kamp');
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, sidste: null, nu: NU }).grund, 'ingen-kamp');
});

test('holdkampe sendes af sig selv — én udsendelse pr. delkamp, intet mellem delkampene', () => {
    const iGang = { mangler: 5, igang: 1, slut: null, start: new Date(NU - 10 * MIN), delkamp: 41 };
    assert.deepEqual(ls.beslutning({ opsaetning: OPS, gs: gs(), holdkamp: iGang, nu: NU }), { send: true, grund: 'holdkamp', kilde: 'gs', delkamp: 41 });
    // Mellem delkampene: banen er ryddet, ingen delkamp i gang — der sendes ikke (Jesper 2026-11-21)
    const pause = { mangler: 3, igang: 0, slut: new Date(NU - 8 * MIN), start: new Date(NU - 40 * MIN), delkamp: 41 };
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, sidste: null, holdkamp: pause, nu: NU }).send, false);
    // Den afgjorte delkamp på banen: minutterne efter, hvis PC'en sender — som enhver kamp
    const afgjort = gs({ player1_games: 2, match_completed: 1, match_end_time: new Date(NU - MIN) });
    assert.deepEqual(ls.beslutning({ opsaetning: OPS, gs: afgjort, holdkamp: pause, senderNu: true, nu: NU }),
        { send: true, grund: 'afgjort', kilde: 'gs' });
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: afgjort, holdkamp: pause, senderNu: false, nu: NU }).send, false);
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: { ...afgjort, match_end_time: new Date(NU - 8 * MIN) }, holdkamp: pause, senderNu: true, nu: NU }).send, false);
    // En holdkamp, ingen har rørt i 45 minutter, er forladt
    const forladt = { mangler: 3, igang: 0, slut: new Date(NU - 50 * MIN), start: new Date(NU - 90 * MIN) };
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs(), holdkamp: forladt, nu: NU }).send, false);
    // Alle delkampe færdige, og banens egen er afgjort for længe siden: intet at sende
    const faerdig = { mangler: 0, igang: 0, slut: new Date(NU - MIN), start: new Date(NU - 30 * MIN) };
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, holdkamp: faerdig, senderNu: true, nu: NU }).send, false);
    // Andre kampe kun, når de er startet med en knap
    assert.deepEqual(ls.beslutning({ opsaetning: OPS, gs: gs({ player1_score: 5 }), nu: NU }), { send: false, grund: 'ikke-startet' });
});

test('holdkamp: en delkamp, der bare STÅR som i gang, holder ikke banen i luften', () => {
    // Walkover aldrig tastet: delkampen blev sat på en bane for 2 timer siden,
    // ingen har talt på den, og intet andet er sket i holdkampen
    const glemt = { mangler: 2, igang: 1, slut: new Date(NU - 100 * MIN), start: new Date(NU - 120 * MIN), roert: null };
    assert.deepEqual(ls.holdkampNu(glemt, NU), { koerer: false, slut: null, forladt: 'stille' });
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, holdkamp: glemt, nu: NU }).send, false);
    // ...heller ikke når stillingen sidst blev gemt for 40 minutter siden (skade, tablet stadig tændt)
    assert.equal(ls.holdkampNu({ ...glemt, roert: new Date(NU - 40 * MIN) }, NU).koerer, false);

    // En lang delkamp, der stadig tælles, sendes — også når den blev sat på banen for længe siden
    const lang = { mangler: 1, igang: 1, slut: new Date(NU - 70 * MIN), start: new Date(NU - 65 * MIN), roert: new Date(NU - MIN) };
    assert.deepEqual(ls.holdkampNu(lang, NU), { koerer: true, slut: null });
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs(), holdkamp: lang, nu: NU }).grund, 'holdkamp');
    // Tælling på en bane tæller kun, når en delkamp står i gang
    assert.equal(ls.holdkampNu({ ...lang, igang: 0 }, NU).koerer, false);
    // Lige startet eller afsluttet delkamp: sendes som før, uanset tælling
    assert.equal(ls.holdkampNu({ mangler: 5, igang: 1, slut: null, start: new Date(NU - 44 * MIN), roert: null }, NU).koerer, true);
    assert.equal(ls.holdkampNu({ mangler: 5, igang: 1, slut: null, start: new Date(NU - 46 * MIN), roert: null }, NU).koerer, false);
    // Ingen delkamp har været på en bane endnu
    assert.deepEqual(ls.holdkampNu({ mangler: 6, igang: 0, slut: null, start: null, roert: null }, NU), { koerer: false, slut: null });
});

test('holdkamp fra i går sendes ikke af sig selv — heller ikke når nogen tæller på dens bane', () => {
    // NU er 15. jan. 2027 kl. 09:00 dansk tid; delkampen blev sat på banen i går aftes
    const iGaar = { mangler: 1, igang: 1, slut: new Date(NU - 13 * 60 * MIN), start: new Date(NU - 12 * 60 * MIN), roert: new Date(NU - MIN) };
    assert.deepEqual(ls.holdkampNu(iGaar, NU), { koerer: false, slut: null, forladt: 'ny-dag' });
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs({ player1_score: 4 }), holdkamp: iGaar, nu: NU }).grund, 'ikke-startet');
    // Datoen er den danske: kl. 00:30 dansk tid er 23:30 UTC dagen før — samme danske dag som 00:10
    const midnat = Date.UTC(2027, 0, 14, 23, 30);   // 15. jan. 00:30 dansk tid
    const lidtFoer = { mangler: 1, igang: 1, slut: null, start: new Date(midnat - 20 * MIN), roert: null };   // 00:10 dansk tid
    assert.equal(ls.holdkampNu(lidtFoer, midnat).koerer, true);
    // ...men 23:50 dansk tid aftenen før er en anden dag
    assert.equal(ls.holdkampNu({ ...lidtFoer, start: new Date(midnat - 40 * MIN) }, midnat).forladt, 'ny-dag');
    // "Send hele dagen" og tablettens start gælder stadig
    const heleDagen = { ...OPS, all_day_until: new Date(NU + 60 * MIN) };
    assert.equal(ls.beslutning({ opsaetning: heleDagen, gs: null, holdkamp: iGaar, nu: NU }).grund, 'hele-dagen');
});

test('"Stop for i dag": holdkampen sendes ikke af sig selv, men det, der startes med en knap, gør', () => {
    const iGang = { mangler: 5, igang: 1, slut: null, start: new Date(NU - 10 * MIN), roert: null };
    const stop = { ...OPS, holdkamp_stop_until: new Date(NU + 6 * 60 * MIN) };
    assert.equal(ls.holdkampStoppet(stop, NU), true);
    assert.deepEqual(ls.beslutning({ opsaetning: stop, gs: gs(), holdkamp: iGang, nu: NU }), { send: false, grund: 'holdkamp-stoppet' });
    assert.equal(ls.beslutning({ opsaetning: stop, gs: null, holdkamp: iGang, nu: NU }).grund, 'holdkamp-stoppet');
    // Stoppet gælder til dagens slutning — i morgen sendes holdkampe igen
    const iGaar = { ...OPS, holdkamp_stop_until: new Date(NU - MIN) };
    assert.equal(ls.holdkampStoppet(iGaar, NU), false);
    assert.equal(ls.beslutning({ opsaetning: iGaar, gs: gs(), holdkamp: iGang, nu: NU }).grund, 'holdkamp');
    // "Send hele dagen" og tablettens start virker stadig
    assert.equal(ls.beslutning({ opsaetning: { ...stop, all_day_until: new Date(NU + 60 * MIN) }, gs: gs(), holdkamp: iGang, nu: NU }).grund, 'hele-dagen');
    assert.deepEqual(ls.beslutning({ opsaetning: { ...stop, manual_since: new Date(NU - 5 * MIN) }, gs: gs({ player1_score: 3 }), holdkamp: iGang, nu: NU }),
        { send: true, grund: 'valgt', kilde: 'gs' });
    // Uden en holdkamp betyder stoppet intet
    assert.equal(ls.beslutning({ opsaetning: stop, gs: gs({ player1_score: 5 }), nu: NU }).grund, 'ikke-startet');
    // Tabletten viser ikke "holdkampen sendes", når den er stoppet
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: true, holdkamp: iGang, nu: NU }).holdkamp, true);
    assert.equal(ls.tabletStatus({ opsaetning: stop, kamera: true, holdkamp: iGang, nu: NU }).holdkamp, false);
});

test('admin ser, hvorfor holdkampen sendes — eller ikke gør', () => {
    const info = { hold1: 'Lyngby 2', hold2: 'Gentofte', delkamp: { side1: 'Anna & Clara', side2: 'Berit & Dorte', bane: 3, start: new Date(NU - 80 * MIN) } };
    const taelles = { mangler: 2, igang: 1, slut: new Date(NU - 60 * MIN), start: new Date(NU - 80 * MIN), roert: new Date(NU - MIN) };
    assert.deepEqual(ls.holdkampTilAdmin({ holdkamp: taelles, info, opsaetning: OPS, nu: NU }), {
        hold: 'Lyngby 2 – Gentofte', sendes: true, stoppet: false, ungdom: false, sprunget: false, forladt: null,
        delkamp: { navne: 'Anna & Clara – Berit & Dorte', bane: 3, min: 80 }
    });
    // Stoppet for i dag
    const stoppet = ls.holdkampTilAdmin({ holdkamp: taelles, info, opsaetning: { ...OPS, holdkamp_stop_until: new Date(NU + 60 * MIN) }, nu: NU });
    assert.equal(stoppet.sendes, false);
    assert.equal(stoppet.stoppet, true);
    // Forladt: delkampen står som i gang, men ingen tæller
    const glemt = ls.holdkampTilAdmin({ holdkamp: { ...taelles, roert: null }, info, opsaetning: OPS, nu: NU });
    assert.equal(glemt.sendes, false);
    assert.equal(glemt.forladt, 'stille');
    assert.equal(glemt.delkamp.min, 80);
    // Fra en tidligere dag
    const gammel = { mangler: 1, igang: 1, slut: null, start: new Date(NU - 20 * 60 * MIN), roert: null };
    assert.equal(ls.holdkampTilAdmin({ holdkamp: gammel, info, opsaetning: OPS, nu: NU }).forladt, 'ny-dag');
    // Ingen delkamp i gang lige nu (mellem delkampene)
    const pause = { mangler: 3, igang: 0, slut: new Date(NU - 5 * MIN), start: new Date(NU - 40 * MIN), roert: null };
    assert.deepEqual(ls.holdkampTilAdmin({ holdkamp: pause, info: { hold1: 'A', hold2: null, delkamp: null }, opsaetning: null, nu: NU }),
        { hold: 'A – Hold 2', sendes: true, stoppet: false, ungdom: false, sprunget: false, forladt: null, delkamp: null });
    // Ingen holdkamp, eller alle delkampe er færdige: intet at vise
    assert.equal(ls.holdkampTilAdmin({ holdkamp: null, info, opsaetning: OPS, nu: NU }), null);
    assert.equal(ls.holdkampTilAdmin({ holdkamp: { mangler: 0, igang: 0, slut: new Date(NU - MIN), start: null }, info, opsaetning: OPS, nu: NU }), null);
});

test('tablettens "Start livestream": kampen på banen — og ikke den næste', () => {
    const klar = { ...OPS, armed_until: new Date(NU + 4 * MIN) };
    // Kampen på banen (eller den næste, der sættes på inden 5 minutter) bliver valgt
    assert.deepEqual(ls.beslutning({ opsaetning: klar, gs: gs(), nu: NU }), { send: true, grund: 'valgt', kilde: 'gs', vaelg: true });
    // Ingen kamp endnu: venter — og glemmes efter 5 minutter
    assert.equal(ls.beslutning({ opsaetning: klar, gs: null, nu: NU }).send, false);
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, armed_until: new Date(NU - 1) }, gs: gs(), nu: NU }).grund, 'ikke-startet');
    // Den valgte kamp sendes, til den er afgjort (+ 2 minutter) …
    const valgt = { ...OPS, manual_since: new Date(NU - 30 * MIN) };
    assert.deepEqual(ls.beslutning({ opsaetning: valgt, gs: gs({ player1_score: 9 }), nu: NU }), { send: true, grund: 'valgt', kilde: 'gs' });
    const afgjort = gs({ player1_games: 2, match_completed: 1, match_end_time: new Date(NU - MIN) });
    assert.deepEqual(ls.beslutning({ opsaetning: valgt, gs: afgjort, senderNu: true, nu: NU }),
        { send: true, grund: 'afgjort', kilde: 'gs', glem: true });
    // … og så glemmes den, så den næste kamp ikke sendes
    assert.equal(ls.beslutning({ opsaetning: valgt, gs: null, nu: NU }).glem, true);
    // En valgt kamp, der aldrig blev afgjort, glemmes efter 4 timer
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, manual_since: new Date(NU - 5 * 60 * MIN) }, gs: gs(), nu: NU }).grund, 'ikke-startet');
    // Badmintonplanner-kampe sendes heller ikke med knappen
    assert.equal(ls.beslutning({ opsaetning: klar, gs: gs(), planner: { court_number: 3 }, nu: NU }).grund, 'badmintonplanner');
});

test('hele dagen (admin): alt sendes, også mellem kampene — scoreboardet tomt uden kamp', () => {
    const dag = { ...OPS, all_day_until: new Date(NU + 60 * MIN) };
    assert.deepEqual(ls.beslutning({ opsaetning: dag, gs: gs(), nu: NU }), { send: true, grund: 'hele-dagen', kilde: 'gs' });
    assert.deepEqual(ls.beslutning({ opsaetning: dag, gs: null, sidste: null, nu: NU }), { send: true, grund: 'hele-dagen', kilde: null });
    // Den ryddede kamp står i billedet i 5 minutter, som på TV'et
    const sidste = { match_end_time: new Date(NU - 2 * MIN) };
    assert.equal(ls.beslutning({ opsaetning: dag, gs: null, sidste, nu: NU }).kilde, 'sidste');
    assert.equal(ls.beslutning({ opsaetning: dag, gs: null, sidste: { match_end_time: new Date(NU - 6 * MIN) }, nu: NU }).kilde, null);
    // Udløbet (dagen er gået): så er det de almindelige regler igen
    assert.equal(ls.beslutning({ opsaetning: { ...OPS, all_day_until: new Date(NU - 1) }, gs: gs(), nu: NU }).grund, 'ikke-startet');
});

test('tabletten: knappen kun når banen er sat op med nøgle og kamera', () => {
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: false, nu: NU }).kan, false);
    assert.equal(ls.tabletStatus({ opsaetning: { ...OPS, enabled: 0 }, kamera: true, nu: NU }).kan, false);
    assert.deepEqual(ls.tabletStatus({ opsaetning: { ...OPS, armed_until: new Date(NU + MIN) }, kamera: true,
        pc: { online: true, sender: false, kamera: 'Lenovo 500' }, efterMin: 5, nu: NU }),
        { kan: true, start: 'klar', til: new Date(NU + MIN).toISOString(), holdkamp: false, turnering: false, sprunget: false, planner: false, sender: false,
          kameraKlar: true, efterMin: 5, synlighed: null, youtube: null });
    // PC'en finder intet kamera, er slukket eller har ikke meldt sig: tabletten skjuler knappen
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: true, pc: { online: true, kamera: null }, nu: NU }).kameraKlar, false);
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: true, pc: { online: false, kamera: 'x' }, nu: NU }).kameraKlar, false);
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: true, pc: null, nu: NU }).kameraKlar, false);
    assert.equal(ls.tabletStatus({ opsaetning: OPS, kamera: true, nu: NU }).efterMin, 2);
});

test('hele dagen slutter kl. 23:59 dansk tid — sommer- og vintertid', () => {
    // 29. oktober 2026 kl. 10 dansk vintertid (UTC+1) → 22:59 UTC
    assert.equal(new Date(ls.dagensSlut(Date.UTC(2026, 9, 29, 9))).toISOString(), '2026-10-29T22:59:00.000Z');
    // 15. juni kl. 10 dansk sommertid (UTC+2) → 21:59 UTC
    assert.equal(new Date(ls.dagensSlut(Date.UTC(2026, 5, 15, 8))).toISOString(), '2026-06-15T21:59:00.000Z');
    // Lige efter midnat dansk tid (23:30 UTC den 28.) er det allerede den 29.
    assert.equal(new Date(ls.dagensSlut(Date.UTC(2026, 9, 28, 23, 30))).toISOString(), '2026-10-29T22:59:00.000Z');
});

test('en kamp, ingen har rørt i 30 minutter, sendes ikke', () => {
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gs({ updated_at: new Date(NU - 31 * MIN) }), nu: NU }).grund, 'stille');
});

test('2 minutter efter kampen er afgjort — kun hvis PC\'en allerede sender', () => {
    const afgjort = gs({ player1_games: 2, match_completed: 1, match_end_time: new Date(NU - MIN) });
    assert.ok(ls.beslutning({ opsaetning: OPS, gs: afgjort, senderNu: true, nu: NU }).send);
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: afgjort, senderNu: false, nu: NU }).grund, 'afsluttet');
    const gammel = { ...afgjort, match_end_time: new Date(NU - 3 * MIN) };
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: gammel, senderNu: true, nu: NU }).grund, 'afsluttet');
    // Banen ryddet lige efter kampen: sidste afsluttede kamp holder streamen i 2 minutter
    const sidste = { ...afgjort, cleared_at: new Date(NU) };
    assert.deepEqual(ls.beslutning({ opsaetning: OPS, gs: null, sidste, senderNu: true, nu: NU }),
        { send: true, grund: 'afgjort', kilde: 'sidste' });
    // … men en ryddet badmintonplanner-kamp starter aldrig en stream
    assert.equal(ls.beslutning({ opsaetning: OPS, gs: null, sidste, senderNu: false, nu: NU }).send, false);
});

test('overlay: navn, sættene og stillingen under hinanden', () => {
    const linjer = ls.overlayLinjer(gs({
        player1_score: 11, player2_score: 8, player1_games: 1,
        set_scores_history: JSON.stringify([{ player1Name: 'Hansen', player2Name: 'Jensen', score: '21-15' }])
    }), false);
    assert.deepEqual(linjer, ['Hansen 21 11', 'Jensen 15  8']);
});

test('overlay: double med makker — rækkerne står som i 1. sæt, også efter sidebyttet', () => {
    const linjer = ls.overlayLinjer(gs({
        player1_name2: 'Berg', player2_name2: 'Olsen', player1_score: 3, player2_score: 4,
        set_scores_history: JSON.stringify([{ player1Name: 'Jensen', player2Name: 'Hansen', score: '21-19' }])
    }), true);
    assert.deepEqual(linjer, ['Jensen / Olsen 21  4', 'Hansen / Berg  19  3']);
});

test('scoreboard: double viser fornavne som TV\'et (forbogstav ved sammenfald), single hele navnet', () => {
    const d = ls.overlayTavle(gs({
        player1_name: 'Ella Brink Sørensen', player1_name2: 'Bertram Holm',
        player2_name: 'Konrad Lilholm Beltoft', player2_name2: 'Yudan Li'
    }), true);
    assert.deepEqual(d.navne, ['Ella / Bertram', 'Konrad / Yudan']);
    // To med samme fornavn — også på tværs af siderne
    const ens = ls.overlayTavle(gs({
        player1_name: 'Anna Jensen', player1_name2: 'Mads Berg',
        player2_name: 'Anna Krogh', player2_name2: 'Ole Nielsen'
    }), true);
    assert.deepEqual(ens.navne, ['Anna J. / Mads', 'Anna K. / Ole']);
    // Makker ikke udfyldt: kun fornavnet
    assert.equal(ls.overlayTavle(gs({ player1_name: 'Ella Brink Sørensen' }), true).navne[0], 'Ella');
    // Single: hele navnet, der er plads til det
    assert.equal(ls.overlayTavle(gs({ player1_name: 'Konrad Lilholm Beltoft' }), false).navne[0], 'Konrad Lilholm Beltoft');
});

test('scoreboard: sæt som tal, stillingen, serven og banen — vendt som i 1. sæt', () => {
    const r = gs({
        player1_score: 3, player2_score: 4, serving_player: 1,
        set_scores_history: JSON.stringify([{ player1Name: 'Jensen', player2Name: 'Hansen', score: '21-19' }])
    });
    assert.deepEqual(ls.overlayTavle(r, false, 3),
        { bane: 3, navne: ['Jensen', 'Hansen'], saet: [[21, 19]], nu: [4, 3], serve: 2 });
    // I double er det holdet, der server
    assert.equal(ls.overlayTavle(gs({ serving_team: 2, serving_player: 1 }), true).serve, 2);
    // Afgjort: ingen stilling og ingen serv
    const slut = ls.overlayTavle(gs({ match_completed: 1, player1_score: 21, serving_player: 1,
        set_scores_history: JSON.stringify(['21-15', '21-10']) }), false);
    assert.deepEqual([slut.saet, slut.nu, slut.serve], [[[21, 15], [21, 10]], null, null]);
    assert.equal(ls.overlayTavle(null, false), null);
});

test('overlay: afgjort kamp viser kun sættene, lange navne afkortes', () => {
    const linjer = ls.overlayLinjer(gs({
        player1_name: 'Anne-Sofie Christiansen-Mortensen', player1_games: 2, match_completed: 1,
        match_end_time: new Date(NU), player1_score: 21, player2_score: 10,
        set_scores_history: JSON.stringify(['21-15', '21-10'])
    }), false);
    assert.equal(linjer[0], 'Anne-Sofie Christiansen-M… 21 21');
    assert.equal(linjer[1], 'Jensen'.padEnd(26) + ' 15 10');
});

test('status: PC\'ens oplysninger renses, og "sender siden" huskes', () => {
    const s = ls.rensStatus({ navn: 'tv-bane3', kamera: 'HD Pro Webcam C920', sender: true, koder: 'vaapi', fejl: '' });
    assert.deepEqual(s, { navn: 'tv-bane3', kioskVersion: '', kamera: 'HD Pro Webcam C920', sender: true, koder: 'vaapi',
        format: null, mikrofon: null, fejl: null, fejllog: null, kameraFormater: null, kameraInput: null, kameraNode: null,
        kameraer: null, kameraValg: null, billedhastighed: null, pcId: null,
        kanVise: false, kameraKort: null, kameraUsb: null, netKamera: false, netKameraer: null });
    // Det, kameraet leverer (et infrarødt kamera ses på den lille opløsning) — kun i fast form
    assert.equal(ls.rensStatus({ kameraInput: 'MJPEG 1920x1080' }).kameraInput, 'MJPEG 1920x1080');
    assert.equal(ls.rensStatus({ kameraInput: 'YUYV 640x360' }).kameraInput, 'YUYV 640x360');
    assert.equal(ls.rensStatus({ kameraInput: '<b>MJPEG</b> 1x1' }).kameraInput, null);
    assert.equal(ls.rensStatus({ kameraInput: 'GREY 340x340' }).kameraInput, null);
    assert.equal(ls.rensStatus({ navn: '../x', koder: 'nvenc' }).navn, '');
    // ffmpegs sidste linjer: højst 12, uden styretegn; kameraets formater som tekst
    const f = ls.rensStatus({ fejllog: [...Array(15)].map((_, i) => `linje ${i}\u0007`), kameraFormater: 'YUYV 640x480@30' });
    assert.equal(f.fejllog.length, 12);
    assert.equal(f.fejllog[0], 'linje 3');
    assert.equal(f.kameraFormater, 'YUYV 640x480@30');
    assert.equal(ls.rensStatus({ fejllog: 'ikke en liste' }).fejllog, null);
    assert.equal(ls.rensStatus({ koder: 'nvenc' }).koder, null);

    ls.registrer('t-test', 7, s, '1.2.3.4', NU);
    ls.registrer('t-test', 7, s, '1.2.3.4', NU + 3000);
    assert.equal(ls.statusFor('t-test', NU + 3000)[7].senderSiden, NU);
    assert.equal(ls.statusFor('t-test', NU + 3000)[7].online, true);
    assert.equal(ls.statusFor('t-test', NU + 3 * MIN)[7].online, false);
    ls.registrer('t-test', 7, { ...s, sender: false }, '1.2.3.4', NU + 6000);
    assert.equal(ls.statusFor('t-test', NU + 6000)[7].senderSiden, null);
});

test('én PC pr. adgangslink: den første med kamera sender, de andre vises som advarsel', () => {
    const a = ls.pcNoegle(ls.rensStatus({ navn: 'tv-a', pcId: 'a'.repeat(32) }), '5.6.7.8');
    const b = ls.pcNoegle(ls.rensStatus({ navn: 'tv-b', pcId: 'b'.repeat(32) }), '5.6.7.8');
    assert.notEqual(a, b);                                  // samme hal (IP), forskellige PC'er
    assert.equal(ls.rensStatus({ pcId: 'ikke hex!' }).pcId, null);
    // Ældre versioner uden id: navnet, ellers IP'en
    assert.equal(ls.pcNoegle(ls.rensStatus({ navn: 'tv-c' }), '1.1.1.1'), 'navn:tv-c');
    assert.equal(ls.pcNoegle(ls.rensStatus({}), '1.1.1.1'), 'ip:1.1.1.1');

    // En PC uden kamera tager ikke linket, så den med kamera kan få det
    assert.equal(ls.maaBrugeKamera('t-pc', 4, a, false, NU), true);
    assert.equal(ls.maaBrugeKamera('t-pc', 4, b, true, NU + 1000), true);
    assert.equal(ls.maaBrugeKamera('t-pc', 4, a, true, NU + 2000), false);    // b har kameraet
    assert.equal(ls.maaBrugeKamera('t-pc', 4, b, true, NU + 3000), true);
    assert.equal(ls.maaBrugeKamera('t-pc', 5, a, true, NU + 3000), true);     // et andet link
    // b tager kameraet ud: a kan tage over
    assert.equal(ls.maaBrugeKamera('t-pc', 4, b, false, NU + 4000), true);
    assert.equal(ls.maaBrugeKamera('t-pc', 4, a, true, NU + 5000), true);
    // a holder op med at spørge: efter et minut kan b tage over
    assert.equal(ls.maaBrugeKamera('t-pc', 4, b, true, NU + 5000 + MIN - 1000), false);
    assert.equal(ls.maaBrugeKamera('t-pc', 4, b, true, NU + 5000 + MIN), true);

    // Den anden PC skriver ikke over statussen, men står som advarsel et minut
    ls.registrer('t-pc', 4, ls.rensStatus({ navn: 'tv-b', kamera: 'C920', sender: true }), null, NU);
    ls.registrerAnden('t-pc', 4, ls.rensStatus({ navn: 'tv-a', kamera: 'C270' }), '5.6.7.8', NU);
    const st = ls.statusFor('t-pc', NU + 1000)[4];
    assert.equal(st.navn, 'tv-b');
    assert.deepEqual(st.andenPc, { navn: 'tv-a', ip: '5.6.7.8', kamera: 'C270' });
    assert.equal(ls.statusFor('t-pc', NU + MIN)[4].andenPc, null);

    // Flere TV'er ved samme bane på samme link: kun en PC med kamera er en
    // advarsel værd — de andre får bare "intet kamera"
    assert.deepEqual(ls.svarTilAnden(ls.rensStatus({ navn: 'tv-a', kamera: 'C270' }), 4),
        { advar: true, svar: { kamera: true, bane: 4, send: false, grund: 'anden-pc' } });
    assert.deepEqual(ls.svarTilAnden(ls.rensStatus({ navn: 'tv-c' }), 4),
        { advar: false, svar: { kamera: false, send: false, grund: 'intet-kamera' } });
});

test('nyt kamera i en TV-PC: linkets egen bane, kun når admin ikke har valgt', () => {
    const link = (ekstra) => ({ destination: 'tv/4', token_type: 'permanent', camera_court: null, camera_manual: 0, ...ekstra });
    assert.equal(ls.autoKameraBane(link(), true), 4);
    assert.equal(ls.autoKameraBane(link({ destination: 'tv/12' }), true), 12);
    assert.equal(ls.autoKameraBane(link(), false), null, 'intet kamera');
    assert.equal(ls.autoKameraBane(link({ camera_court: 3 }), true), null, 'har allerede en bane');
    assert.equal(ls.autoKameraBane(link({ camera_manual: 1 }), true), null, 'admin har valgt (også "Intet kamera")');
    assert.equal(ls.autoKameraBane(link({ destination: 'oversigt' }), true), null, 'oversigten har ingen bane');
    assert.equal(ls.autoKameraBane(link({ destination: 'court/4' }), true), null, 'tabletter er ikke TV-PC\'er');
    assert.equal(ls.autoKameraBane(link({ token_type: 'match_session' }), true), null);
    assert.equal(ls.autoKameraBane(null, true), null);
});

test('TV\'ets LIVE-mærke: kun mens banens PC selv melder, at den sender', () => {
    const s = ls.rensStatus({ navn: 'tv-bane2', kamera: 'C920', sender: true });
    ls.registrer('t-live', 9, { ...s, bane: 2 }, null, NU);
    assert.equal(ls.senderBane('t-live', 2, NU + 1000), true);
    assert.equal(ls.senderBane('t-live', 3, NU + 1000), false);      // en anden bane
    assert.equal(ls.senderBane('t-andenklub', 2, NU + 1000), false); // en anden klub
    assert.equal(ls.senderBane('t-live', 2, NU + 2 * MIN), false);   // PC'en er væk
    ls.registrer('t-live', 9, { ...s, sender: false, bane: 2 }, null, NU + 3000);
    assert.equal(ls.senderBane('t-live', 2, NU + 4000), false);
});

test('indstillinger: standard, når intet er gemt eller værdien er ødelagt', () => {
    assert.deepEqual(ls.laesIndstillinger(null), { ...ls.STANDARD_INDSTILLINGER });
    assert.deepEqual(ls.laesIndstillinger('{ikke json'), { ...ls.STANDARD_INDSTILLINGER });
    const gemt = ls.laesIndstillinger(JSON.stringify({ oploesning: 1080, billeder: 60, kvalitet: 'hoej',
        placering: 'bund-hoejre', stoerrelse: 'stor', efterMin: 0, logo: 'livestream-logo-0123456789abcdef.png' }));
    assert.equal(gemt.oploesning, 1080);
    assert.equal(gemt.billeder, 60);
    assert.equal(gemt.efterMin, 0);
    assert.equal(gemt.logo, 'livestream-logo-0123456789abcdef.png');
    // Ukendte værdier og et logo uden for mønstret (sti) bliver standard
    const forkert = ls.laesIndstillinger({ oploesning: 4000, billeder: 24, efterMin: 99, logo: '../server.js' });
    assert.deepEqual(forkert, { ...ls.STANDARD_INDSTILLINGER });
});

test('indstillinger: admin ændrer kun det sendte, og logoet bevares', () => {
    const foer = { ...ls.STANDARD_INDSTILLINGER, logo: 'livestream-logo-0123456789abcdef.png' };
    const ny = ls.rensIndstillinger({ oploesning: '1080', billeder: '50', efterMin: '5' }, foer);
    assert.equal(ny.oploesning, 1080);
    assert.equal(ny.billeder, 50);
    assert.equal(ny.efterMin, 5);
    assert.equal(ny.kvalitet, 'normal');
    assert.equal(ny.logo, foer.logo);
    assert.match(ls.rensIndstillinger({ oploesning: 1440 }).fejl, /opløsning/);
    assert.match(ls.rensIndstillinger({ billeder: 24 }).fejl, /billeder/);
    assert.match(ls.rensIndstillinger({ efterMin: 11 }).fejl, /0–10/);
    assert.match(ls.rensIndstillinger({ efterMin: 1.5 }).fejl, /0–10/);
    assert.match(ls.rensIndstillinger({ placering: 'midt' }).fejl, /placering/);
});

test('opsætning pr. bane: kameraets felter er uændrede, når de ikke er med', () => {
    const o = ls.rensOpsaetning({ enabled: true, vend: true, lyd: 1, logo: 'sponsor' });
    assert.equal(o.flip_180, true);
    assert.equal(o.sound, true);
    assert.equal(o.logo, 'sponsor');
    assert.equal(o.mirror, undefined);
    assert.equal(ls.rensOpsaetning({ enabled: true }).logo, undefined);
    assert.match(ls.rensOpsaetning({ logo: 'hjemmeside' }).fejl, /logo/);
});

test('PC\'en får opløsning, billeder og kameraet i svaret', () => {
    const v = ls.videoTilPc({ ...ls.STANDARD_INDSTILLINGER, oploesning: 1080, billeder: 60 },
        { flip_180: 1, mirror: 0, autofocus: 1, sound: 0 });
    assert.deepEqual(v, { bredde: 1920, hoejde: 1080, billeder: 60, kvalitet: 'normal', placering: 'top-venstre',
        stoerrelse: 'normal', vend: true, spejl: false, autofokus: true, lyd: false });
    assert.equal(ls.videoTilPc(ls.STANDARD_INDSTILLINGER, null).bredde, 1280);
});

test('sponsor-logoet roterer som TV\'ets bannere', () => {
    const b = [{ filename: 'k/a.jpg' }, { filename: 'k/b.jpg' }];
    assert.equal(ls.sponsorNu([], 20, NU), null);
    assert.equal(ls.sponsorNu(b, 20, 0), 'k/a.jpg');
    assert.equal(ls.sponsorNu(b, 20, 20_000), 'k/b.jpg');
    assert.equal(ls.sponsorNu(b, 20, 40_000), 'k/a.jpg');
});

test('minutter efter kampen kan sættes i admin (0 = stop med det samme)', () => {
    const afgjort = gs({ player1_score: 21, match_completed: 1, match_end_time: new Date(NU - 3 * MIN) });
    const valgt = { ...OPS, manual_since: new Date(NU - 30 * MIN) };
    const spoerg = (efterMs) => ls.beslutning({ opsaetning: valgt, gs: afgjort, senderNu: true, efterMs, nu: NU }).send;
    assert.equal(spoerg(undefined), false);     // standard 2 minutter
    assert.equal(spoerg(5 * MIN), true);
    assert.equal(spoerg(0), false);
});

test('PC-status: formatet og mikrofonen valideres', () => {
    const s = ls.rensStatus({ format: '1920x1080@30', mikrofon: 'HD Pro Webcam C920' });
    assert.equal(s.format, '1920x1080@30');
    assert.equal(s.mikrofon, 'HD Pro Webcam C920');
    assert.equal(ls.rensStatus({ format: '<script>' }).format, null);
});

const LOGOER = [
    { id: 1, club_name: 'Lyngby', aliases: null, url: '/uploads/central_logos/lyngby.png' },
    { id: 2, club_name: 'Gladsaxe Søborg', aliases: 'GSB', url: '/uploads/central_logos/gsb.png' },
    { id: 3, club_name: 'Holte', aliases: null, url: '/uploads/central_logos/holte.png' }
];

test('klubbens logo findes i logo-databasen ud fra klubnavnet', () => {
    assert.deepEqual(ls.klubLogoFraDatabase('Gladsaxe Søborg Badminton', LOGOER),
        { url: '/uploads/central_logos/gsb.png', navn: 'Gladsaxe Søborg' });
    assert.equal(ls.klubLogoFraDatabase('Ukendt BK', LOGOER), null);
    assert.equal(ls.klubLogoFraDatabase(null, LOGOER), null);
});

test('logoer ud for navnene: spillernes klubber, override og makkeren i double', () => {
    const rk = gs({ player1_name: 'Hansen', player2_name: 'Jensen', player1_name2: 'Berg', player2_name2: 'Olsen' });
    const clubByName = { hansen: 'Lyngby', olsen: 'Holte' };
    assert.deepEqual(ls.spillerLogoer(rk, false, { logos: LOGOER, clubByName }), ['/uploads/central_logos/lyngby.png', null]);
    // Double: Jensen har ingen klub, makkeren Olsen har
    assert.deepEqual(ls.spillerLogoer(rk, true, { logos: LOGOER, clubByName }),
        ['/uploads/central_logos/lyngby.png', '/uploads/central_logos/holte.png']);
    // player_logos vinder: 0 = intet logo, ellers et bestemt
    const playerLogos = [{ player_name: 'Hansen', logo_id: 0 }, { player_name: 'Jensen', logo_id: 2 }];
    assert.deepEqual(ls.spillerLogoer(rk, false, { logos: LOGOER, clubByName, playerLogos }),
        [null, '/uploads/central_logos/gsb.png']);
    assert.equal(ls.spillerLogoer(rk, false, { logos: LOGOER, clubByName: {} }), null);
    assert.equal(ls.spillerLogoer(rk, false, { logos: [], clubByName }), null);
});

test('logoer ud for navnene: holdenes logoer i en holdkamp, også når siderne er byttet', () => {
    const holdkamp = { team1_name: 'Lyngby 1', team2_name: 'Holte 2', team1_logo_id: null, team2_logo_id: null,
        game: { team1_player1: 'Hansen', team1_player2: null, team2_player1: 'Jensen', team2_player2: null } };
    // Jensen (hold 2) står i player1-siden
    const rk = gs({ player1_name: 'Jensen', player2_name: 'Hansen' });
    assert.deepEqual(ls.spillerLogoer(rk, false, { holdkamp, logos: LOGOER }),
        ['/uploads/central_logos/holte.png', '/uploads/central_logos/lyngby.png']);
    // Logo valgt på holdkampen (2) og "intet logo" (0)
    assert.deepEqual(ls.spillerLogoer(rk, false, { holdkamp: { ...holdkamp, team1_logo_id: 2, team2_logo_id: 0 }, logos: LOGOER }),
        [null, '/uploads/central_logos/gsb.png']);
    // En anden kamp på banen (ingen af spillerne er i holdkampen): spillernes egne klubber
    const anden = gs({ player1_name: 'Berg', player2_name: 'Olsen' });
    assert.deepEqual(ls.spillerLogoer(anden, false, { holdkamp, logos: LOGOER, clubByName: { olsen: 'Holte' } }),
        [null, '/uploads/central_logos/holte.png']);
});

test('logoerne vendes med siderne i scoreboardet', () => {
    const rk = gs({ player1_name: 'Hansen', player2_name: 'Jensen',
        set_scores_history: JSON.stringify([{ score: '21-15', player1Name: 'Jensen', player2Name: 'Hansen' }]) });
    const t = ls.overlayTavle(rk, false, 3, ['/a.png', null]);
    assert.deepEqual(t.navne, ['Jensen', 'Hansen']);
    assert.deepEqual(t.logoer, [null, '/a.png']);
    assert.equal(ls.overlayTavle(rk, false, 3).logoer, undefined);
});

test('live-siden: kun baner, der sender, med scoreboard og udsendelse', () => {
    const tavle = { bane: 2, navne: ['A', 'B'], saet: [], nu: [3, 1], serve: 1 };
    const status = {
        7: { online: true, sender: true, skalSende: true, bane: 2, tavle },
        8: { online: true, sender: true, skalSende: true, bane: 1, tavle: null },   // mellem kampene
        9: { online: true, sender: false, skalSende: true, bane: 3, tavle },        // sender ikke (endnu)
        10: { online: false, sender: true, skalSende: true, bane: 4, tavle },       // PC'en er væk
        11: { online: true, sender: true, skalSende: false, bane: 5, tavle }        // stoppet, PC'en er ved at holde op
    };
    const udsendelser = new Map([[1, null], [2, 'abcDEF12345'], [3, 'xyz12345678']]);
    assert.deepEqual(ls.liveBaner(status, udsendelser, { video: true }), [
        { bane: 1, kamp: null, video: null, live: true },
        { bane: 2, kamp: tavle, video: { id: 'abcDEF12345', url: 'https://www.youtube.com/watch?v=abcDEF12345' }, live: true }
    ]);
    // Kanalen ikke forbundet, eller udsendelserne er private: ingen video
    assert.equal(ls.liveBaner(status, udsendelser).find(b => b.bane === 2).video, null);
    // Et id, der ikke ligner YouTubes, kommer aldrig med i en adresse
    assert.equal(ls.liveBaner(status, new Map([[2, 'a"><script>']]), { video: true })[1].video, null);
    assert.deepEqual(ls.liveBaner({}, new Map()), []);
});

test('scoreboard: i pausen efter et sæt står sættet kun én gang — ingen stilling før næste sæt', () => {
    // Tælleren har gemt 1. sæt (15-5), men stillingen nulstilles først efter pausen
    const pause = gs({ player1_score: 15, player2_score: 5, player1_games: 1, serving_player: 1,
        set_scores_history: JSON.stringify([{ player1Name: 'Hansen', player2Name: 'Jensen', score: '15-5' }]) });
    assert.deepEqual(ls.overlayTavle(pause, false, 3),
        { bane: 3, navne: ['Hansen', 'Jensen'], saet: [[15, 5]], nu: null, serve: null });
    // 2. sæt i gang: stillingen er tilbage
    const andet = gs({ player1_score: 0, player2_score: 0, player1_games: 1, serving_player: 1,
        set_scores_history: JSON.stringify([{ player1Name: 'Hansen', player2Name: 'Jensen', score: '15-5' }]) });
    assert.deepEqual(ls.overlayTavle(andet, false, 3).nu, [0, 0]);
    // Siderne byttet i 2. sæt — pausen efter 2. sæt (1-1) genkendes også
    const pause2 = gs({ player1_name: 'Jensen', player2_name: 'Hansen', player1_score: 15, player2_score: 12,
        player1_games: 1, player2_games: 1, set_scores_history: JSON.stringify([
            { player1Name: 'Hansen', player2Name: 'Jensen', score: '15-5' },
            { player1Name: 'Jensen', player2Name: 'Hansen', score: '15-12' }]) });
    const t = ls.overlayTavle(pause2, false, 3);
    assert.deepEqual([t.navne, t.saet, t.nu], [['Hansen', 'Jensen'], [[15, 5], [12, 15]], null]);
});
