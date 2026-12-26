/**
 * Dommertilstand på tabletten: kort, brugte bolde, skade og "Trækker sig", når en
 * dommer i hallen tæller og dømmer kampen. Slået fra ser tælleren ud som altid.
 *
 * Slås til af admin (holdkamp, turnering eller én kamp) eller under tandhjulet og
 * gælder kun den ene kamp. Reglerne og det, der gemmes (gameState.dommer), ligger i
 * taeller-regler.js; det ender på dommersedlen (js/dommerseddel.js). TV'et viser intet.
 *
 * gameState.dommer: undefined = ikke hentet fra serveren endnu (sendes så heller ikke),
 * null = har ikke været slået til i kampen.
 *
 * Bruger tællerens egne funktioner (court-script-v3.js), der indlæses efter denne fil.
 */

// QR-telefonen er spillernes egen: den dømmer ikke
const kanDoemme = () => !isMatchSessionToken();
const dommerTil = () => kanDoemme() && !serMed && !!(gameState.dommer && gameState.dommer.til);
// Et rødt kort givet i en pause eller under en skade: pointet gives, når spillet går i gang
const roedtVenter = () => !!(gameState.dommer && gameState.dommer.h.some(x => x[1] === 'V'));
const skadeIGang = () => !!(gameState.dommer && gameState.dommer.skade);

// ===== Til og fra =====

// Admins valg for den kamp, der står på banen. Slår dommeren selv til eller fra under
// tandhjulet, gælder det, til admin ændrer sit valg. Svaret siger, om noget blev ændret
function brugDommerValg(valg) {
    if (valg === undefined || valg === null || !kanDoemme() || gameState.matchCompleted) return false;
    const til = !!valg;
    gameState._dommerValg = til;
    const d = gameState.dommer;
    if (d === undefined) return false;   // hentDommer bruger valget, når svaret er her
    if (!d) {
        if (!til) return false;
        gameState.dommer = TaellerRegler.nyDommer(true, true);
        return true;
    }
    if (d.srv === til) return false;
    d.srv = til;
    saetDommerTil(til);
    return true;
}

function saetDommerTil(til) {
    if (!gameState.dommer) gameState.dommer = TaellerRegler.nyDommer(true, gameState._dommerValg ?? null);
    gameState.dommer.til = til;
    if (!til && gameState.dommer.skade) {
        TaellerRegler.dommerSkadeSlut(gameState);
        givVentendePoint();
    }
}

function skiftDommertilstand() {
    closeSettingsMenu();
    saetDommerTil(!dommerTil());
    updateDisplay();
    saveGameState();
}

function opdaterDommerMenu() {
    const btn = document.getElementById('dommerMenuBtn');
    btn.style.display = kanDoemme() && gameState.dommer !== undefined && !gameState.matchCompleted ? 'block' : 'none';
    btn.textContent = dommerTil() ? 'Slå dommertilstand fra' : 'Slå dommertilstand til';
}

// Efter en genindlæsning, eller når tællingen er overtaget: det, der er noteret
let _henterDommer = false;
async function hentDommer() {
    if (_henterDommer || gameState.dommer !== undefined || !kanDoemme() || serMed) return;
    _henterDommer = true;
    try {
        let dommer = null;
        try {
            dommer = (await api.request(`/game-states/${encodeURIComponent(courtId)}/dommer`, {}, 1)).dommer;
        } catch (e) {
            if (e.status !== 403 && e.status !== 404) return;   // intet net: synken prøver igen
        }
        // Kampen er ryddet eller overtaget imens
        if (gameState.dommer !== undefined || serMed) return;
        gameState.dommer = dommer || null;
        TaellerRegler.afkortDommer(gameState);
        if (brugDommerValg(gameState._dommerValg)) saveGameState();
        givVentendePoint();   // pausen sluttede, før noterne var hentet
        updateDisplay();
    } finally {
        _henterDommer = false;
    }
}

// ===== Knapperne, kortene ved navnene og skadens ur =====

let _skadeUr = null;

// Kaldes af updateDisplay, før navnene tilpasses
function opdaterDommer() {
    const til = dommerTil();
    const d = gameState.dommer;
    document.getElementById('boldBtn').style.display = til ? '' : 'none';
    document.getElementById('dommerBtn').style.display = til ? '' : 'none';
    if (til) document.getElementById('boldAntal').textContent = d.bolde;
    document.getElementById('boldBtn').disabled = gameState.matchCompleted;
    document.getElementById('dommerBtn').disabled = gameState.matchCompleted;
    // I pausen ligger knapperne under nedtællingen, så dér er der en til
    document.getElementById('dommerIPause').style.display = til ? '' : 'none';
    document.getElementById('undoInRestBreak').disabled = roedtVenter();
    visKortVedNavne(til ? d.h : []);

    const skade = til && skadeIGang();
    if (skade) {
        document.getElementById('addPointPlayer1').disabled = true;
        document.getElementById('addPointPlayer2').disabled = true;
    }
    document.getElementById('undoBtn').disabled = skade;
    document.getElementById('skadeBoks').hidden = !skade;
    if (skade) {
        opdaterSkadeUr();
        if (!_skadeUr) _skadeUr = setInterval(opdaterSkadeUr, 1000);
    } else if (_skadeUr) {
        clearInterval(_skadeUr);
        _skadeUr = null;
    }
}

function opdaterSkadeUr() {
    const x = TaellerRegler.igangSkade(gameState.dommer);
    if (!x) return;
    const sek = Math.max(0, Math.floor(Date.now() / 1000) - x[0]);
    document.getElementById('skadeNavn').textContent = `Skade: ${spillerNavn(...dommerPlads(x))}`;
    document.getElementById('skadeTid').textContent = `${Math.floor(sek / 60)}:${String(sek % 60).padStart(2, '0')}`;
}

// Notens spiller, som siderne står nu: [side 1/2, spiller 1/2]
const dommerPlads = (x) => [TaellerRegler.sideNr(gameState, 1) === x[2] ? 1 : 2, x[3]];
const spillerNavn = (side, spiller) => {
    const p = side === 1 ? gameState.player1 : gameState.player2;
    return (spiller === 2 ? p.name2 : p.name) || '?';
};

// Navnefelterne skifter plads med serven; i double står spilleren i højre servefelt
// nederst til venstre og øverst til højre (updatePlayerNamePositions)
function visKortVedNavne(noter) {
    const dbl = gameState.isDoubles;
    const felter = [
        ['player1Name1Display', 1, dbl && gameState.team1RightCourt === 1 ? 2 : 1],
        ['player1Name2Display', 1, dbl && gameState.team1RightCourt !== 1 ? 2 : 1],
        ['player2Name1Display', 2, dbl && gameState.team2RightCourt !== 1 ? 2 : 1],
        ['player2Name2Display', 2, dbl && gameState.team2RightCourt === 1 ? 2 : 1]
    ];
    for (const [id, side, spiller] of felter) {
        const el = document.getElementById(id);
        const har = (type) => noter.some(x => (type === 'R' ? TaellerRegler.erRoedt(x[1]) : x[1] === type) && String(dommerPlads(x)) === String([side, spiller]));
        const kort = el.textContent.trim() ? (har('G') ? 'g' : '') + (har('R') ? 'r' : '') : '';
        if (kort) el.dataset.kort = kort;
        else delete el.dataset.kort;
    }
}

// ===== Handlingerne =====

function nyBold(antal = 1) {
    const d = gameState.dommer;
    if (!dommerTil() || gameState.matchCompleted) return;
    d.bolde = Math.min(TaellerRegler.MAKS_BOLDE, Math.max(1, d.bolde + antal));
    updateDisplay();
    saveGameState();
}

function dommerNoter(type, side, spiller) {
    if (!dommerTil() || !TaellerRegler.dommerNoter(gameState, type, side, spiller)) return false;
    updateDisplay();
    saveGameState();
    return true;
}

function givRoedtKort(side, spiller) {
    const modstander = side === 1 ? 2 : 1;
    const hold = modstander === 1 ? gameState.player1 : gameState.player2;
    const navne = formatPlayerNames(hold.name, hold.name2);
    const foelge = !gameState.matchStartTime ? 'Kampen er ikke begyndt, så kortet giver ikke point. Det tæller med resten af kampen.'
        : skadeIGang() ? `${navne} får 1 point og server, når spillet går i gang igen.`
        : TaellerRegler.spilletStaarStille(gameState) ? `${navne} får 1 point og server, når pausen er slut.`
        : `${navne} får 1 point og server næste gang.`;
    const grov = TaellerRegler.harAdvarsel(gameState, side) ? ''
        : `\n${gameState.isDoubles ? 'Parret' : 'Spilleren'} har ikke fået gult kort. Giv kun rødt med det samme, hvis det er groft.`;
    showMessage(`Rødt kort til ${spillerNavn(side, spiller)}?`,
        `${foelge}${grov}\nTilkald referee med det samme.`,
        [
            { text: 'Giv rødt kort', style: 'danger', callback: () => {
                if (!dommerTil() || !TaellerRegler.dommerNoter(gameState, 'R', side, spiller)) return;
                if (gameState.dommer.h[gameState.dommer.h.length - 1][1] !== 'R') {
                    updateDisplay();
                    saveGameState();
                    return;
                }
                _lastPointTime = 0;   // et rigtigt point, ikke et dobbelttryk
                addPoint(modstander);
                // Blev pointet ikke givet, er kortet heller ikke
                TaellerRegler.afkortDommer(gameState);
                updateDisplay();
            } },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]);
}

// Spillet går i gang igen efter en pause eller en skade: giv de point, der venter
function givVentendePoint() {
    if (serMed || !kanDoemme()) return;
    let side;
    while ((side = TaellerRegler.naesteVentendeRoede(gameState))) {
        _lastPointTime = 0;
        addPoint(side);
    }
}

function spilVidereEfterSkade() {
    if (!TaellerRegler.dommerSkadeSlut(gameState)) return;
    givVentendePoint();
    updateDisplay();
    saveGameState();
}

function spillerTraekkerSig(side, spiller) {
    const vinder = side === 1 ? 2 : 1;
    const hold = vinder === 1 ? gameState.player1 : gameState.player2;
    showMessage(`Trækker ${spillerNavn(side, spiller)} sig?`,
        `Kampen slutter nu, og ${formatPlayerNames(hold.name, hold.name2)} vinder. Det kan ikke fortrydes her på tabletten.`,
        [
            { text: 'Ja, afslut kampen', style: 'danger', callback: () => afslutVedTraekker(side, spiller, vinder) },
            { text: 'Annuller', style: 'secondary', callback: null }
        ]);
}

// Resultatet gemmes af serveren som ved "Skade eller W.O." (POST /result), så det
// kommer rigtigt ind i holdkampen, turneringen eller kamphistorikken
async function afslutVedTraekker(side, spiller, vinder) {
    const d = gameState.dommer;
    if (!dommerTil() || !TaellerRegler.dommerNoter(gameState, 'T', side, spiller)) return;
    const note = d.h[d.h.length - 1];
    if (d.skade) TaellerRegler.dommerSkadeSlut(gameState);
    updateDisplay();
    showMessage('Afslutter kampen …', '', []);
    try {
        if (!await altErGemt()) throw new Error('Der er ingen forbindelse lige nu. Prøv igen om lidt.');
        const sets = taltSaet();
        const svar = await api.saveEnteredResult(courtId, {
            sets, winner: vinder, walkover: !sets.length, expectedVersion: gameState.version
        });
        hideMessage();
        await adoptEnteredResult(svar.state);
    } catch (e) {
        d.h = d.h.filter(x => x !== note);
        updateDisplay();
        saveGameState();
        if (e.status === 401) { hideMessage(); handleAuthExpired(e.body); return; }
        showMessage('Kampen er ikke afsluttet', e.message || 'Prøv igen om lidt.');
    }
}

// Vent på, at serveren har det hele (sedlen laves dér), højst 8 sekunder
async function altErGemt() {
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    const slut = Date.now() + 8000;
    let gemt = false;
    while (!gemt && Date.now() < slut && !serMed) {
        await performSave();
        gemt = !isSaving && !pendingSave && !_usendt;
        if (!gemt) await new Promise(r => setTimeout(r, 250));
    }
    return gemt;
}

// ===== Vinduet "Dommer" =====

const KORT_IKON = { G: '<i class="dm-kort dm-kort--g"></i>', R: '<i class="dm-kort dm-kort--r"></i>' };
KORT_IKON.V = KORT_IKON.F = KORT_IKON.R;

function aabnDommer() {
    if (!dommerTil() || gameState.matchCompleted) return;
    const foer = !gameState.matchStartTime, dbl = gameState.isDoubles;
    const v = document.createElement('dialog');
    v.className = 'dm-vindue';
    v.setAttribute('aria-labelledby', 'dmTitel');
    const valg = gameState.isDoubles ? [[1, 1], [2, 1], [1, 2], [2, 2]] : [[1, 1], [2, 1]];
    v.innerHTML = `
        <div class="dm-top"><h3 id="dmTitel">Dommer</h3><button type="button" class="dm-luk" data-dm="luk">Luk</button></div>
        <div class="dm-gitter${gameState.isDoubles ? '' : ' dm-gitter--single'}">${valg.map(([side, spiller]) => `
            <section data-side="${side}" data-spiller="${spiller}"><h4></h4><div class="dm-knapper">
                ${TaellerRegler.harAdvarsel(gameState, side)
                    ? `<button type="button" class="dm-brugt" disabled>${KORT_IKON.G}<span>${dbl ? 'Parret har' : 'Har'} fået gult<small>Næste kort er rødt</small></span></button>`
                    : `<button type="button" data-dm="G">${KORT_IKON.G}Gult kort</button>`}
                <button type="button" data-dm="R">${KORT_IKON.R}Rødt kort</button>
                <button type="button" data-dm="S"${foer || gameState.restBreakActive || skadeIGang() ? ' disabled' : ''}>Skade</button>
                <button type="button" data-dm="T"${foer ? ' disabled' : ''}>Trækker sig</button>
            </div></section>`).join('')}</div>
        <div class="dm-bund">
            <div class="dm-bolde"><span>Brugte bolde</span>
                <button type="button" data-dm="faerre" aria-label="Én bold mindre">−</button><b></b><button type="button" data-dm="flere" aria-label="Én bold mere">+</button></div>
            <ul class="dm-noter"></ul>
        </div>`;
    v.querySelectorAll('section').forEach(s => {
        s.querySelector('h4').textContent = spillerNavn(Number(s.dataset.side), Number(s.dataset.spiller));
    });
    const tegn = () => {
        v.querySelector('.dm-bolde b').textContent = gameState.dommer.bolde;
        tegnNoter(v.querySelector('.dm-noter'), tegn);
    };
    tegn();
    v.addEventListener('click', (e) => {
        const knap = e.target.closest('[data-dm]');
        if (e.target === v || (knap && knap.dataset.dm === 'luk')) { v.close(); return; }
        if (!knap) return;
        const h = knap.dataset.dm;
        if (h === 'flere' || h === 'faerre') { nyBold(h === 'flere' ? 1 : -1); tegn(); return; }
        const s = knap.closest('section');
        const side = Number(s.dataset.side), spiller = Number(s.dataset.spiller);
        v.close();
        if (h === 'R') givRoedtKort(side, spiller);
        else if (h === 'T') spillerTraekkerSig(side, spiller);
        else dommerNoter(h, side, spiller);
    });
    v.addEventListener('close', () => v.remove());
    document.body.append(v);
    v.showModal();
}

// Det, der er noteret, nyeste øverst. Et gult kort eller en skade kan fjernes igen; et
// rødt kort fortrydes med sit point, så kun når det er kampens seneste
function tegnNoter(liste, tegn) {
    liste.innerHTML = '';
    const d = gameState.dommer;
    const tekst = { G: 'Gult kort', R: 'Rødt kort', V: 'Rødt kort, point venter', F: 'Rødt kort før kampen', S: 'Skade' };
    [...d.h].reverse().forEach((x) => {
        const seneste = x[1] === 'R' && x[4] === TaellerRegler.antalDueller(gameState) - 1 && TaellerRegler.kanFortryde(gameState);
        const li = document.createElement('li');
        const navn = document.createElement('span');
        navn.innerHTML = KORT_IKON[x[1]] || '';
        navn.append(`${tekst[x[1]]}: ${spillerNavn(...dommerPlads(x))}`);
        li.append(navn);
        if (x[1] !== 'R' || seneste) {
            const knap = document.createElement('button');
            knap.type = 'button';
            knap.textContent = x[1] === 'R' ? 'Fortryd kort og point' : 'Fjern';
            knap.addEventListener('click', () => {
                if (x[1] === 'R') {
                    liste.closest('dialog').close();
                    undoLastAction();
                    return;
                }
                if (x === TaellerRegler.igangSkade(d)) d.skade = false;
                d.h = d.h.filter(y => y !== x);
                givVentendePoint();
                updateDisplay();
                saveGameState();
                // Knapperne i vinduet følger kortene (højst ét gult pr. side)
                liste.closest('dialog').close();
                aabnDommer();
            });
            li.append(knap);
        }
        liste.append(li);
    });
}

function byggDommer() {
    const boks = document.createElement('div');
    boks.id = 'skadeBoks';
    boks.className = 'skade-boks';
    boks.hidden = true;
    boks.innerHTML = `<p id="skadeNavn"></p><strong id="skadeTid"></strong>
        <button type="button" class="btn-primary" id="skadeVidere">Spil videre</button>`;
    document.querySelector('.court-surface').append(boks);
    document.getElementById('skadeVidere').addEventListener('click', spilVidereEfterSkade);
    document.getElementById('boldBtn').addEventListener('click', () => nyBold());
    document.getElementById('dommerBtn').addEventListener('click', aabnDommer);
    document.getElementById('dommerIPause').addEventListener('click', aabnDommer);
    document.getElementById('dommerMenuBtn').addEventListener('click', skiftDommertilstand);
}
document.addEventListener('DOMContentLoaded', byggDommer);
