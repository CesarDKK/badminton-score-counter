const api = window.BadmintonAPI;

// Open redirect-værn: accepter kun interne stier ("/..."), aldrig "//evil.dk"
// eller absolutte URL'er — ellers kan et phishing-link sende brugeren til et
// fremmed site EFTER korrekt login.
// Uden en bestemt side lander man i admin. Klubbens adresse åbner banevalget, som
// sender hertil med redirect=/landing.html — det tæller derfor også som "ingen
// bestemt side". Banevalget nås fra menuen i admin ("Til banevalg").
const FORSIDER = ['/', '/index.html', '/landing.html'];
function safeRedirectTarget() {
    const redirect = new URLSearchParams(window.location.search).get('redirect');
    // Browseren fjerner tabulator og linjeskift fra en adresse ("/<tab>/evil.dk" bliver
    // til "//evil.dk") og læser "\\" som "/": ingen styretegn og ingen omvendt skråstreg
    if (redirect && redirect.startsWith('/') && !redirect.startsWith('//') && !/[\u0000-\u001f\u007f\\]/.test(redirect)
        && !FORSIDER.includes(redirect.split(/[?#]/)[0])) {
        return redirect;
    }
    return '/admin.html';
}

// "Åbn klubbens admin" fra super-admin: club-login.html#super=<engangskode>.
// Koden fjernes fra adresselinjen med det samme (historik, bogmærker) og
// byttes til fuld adgang i 4 timer — se config/superAdgang.js.
const superKode = (window.location.hash.match(/^#super=([A-Za-z0-9_-]+)$/) || [])[1] || null;
// Tilbage fra Google eller Microsoft: club-login.html#google=<token> eller #loginfejl=<kode>
// (hentes js/ekstern-login.js ikke, virker det almindelige login stadig)
const eksternSvar = superKode || !window.EksternLogin ? null : window.EksternLogin.svar();
if (superKode) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
} else if (eksternSvar && eksternSvar.token) {
    sessionStorage.setItem('authToken', eksternSvar.token);
    window.location.href = safeRedirectTarget();
} else if (api.isClubAdminSession()) {
    // Allerede logget ind som klub admin — gå til redirect eller admin
    window.location.href = safeRedirectTarget();
}

document.addEventListener('DOMContentLoaded', function () {
    const loginForm = document.getElementById('loginForm');
    const loginBtn = document.getElementById('loginBtn');
    const usernameInput = document.getElementById('username');
    const passwordInput = document.getElementById('password');
    const errorMsg = document.getElementById('errorMsg');

    async function handleLogin() {
        const username = usernameInput.value.trim();
        const password = passwordInput.value;

        if (!username || !password) {
            showError('Udfyld venligst brugernavn eller mail og adgangskode');
            return;
        }

        loginBtn.disabled = true;
        loginBtn.textContent = 'Logger ind...';
        errorMsg.style.display = 'none';

        try {
            const svar = await api.loginAsClubAdmin(username, password);
            if (svar && svar.mustChangePassword) {
                visNyKode(username, password);
                return;
            }
            window.location.href = safeRedirectTarget();
        } catch (err) {
            showError(friendlyLoginError(err));
            loginBtn.disabled = false;
            loginBtn.textContent = 'Log ind';
            passwordInput.value = '';
            passwordInput.focus();
        }
    }

    // ── Midlertidig kode (oprettet eller nulstillet under Brugere) ──
    // Serveren afviser alt andet end kodeskiftet, til brugeren har valgt sin egen.
    // Tokenet bliver kun i hukommelsen: lukkes fanen, er man ikke logget ind.
    const nyKodeForm = document.getElementById('nyKodeForm');
    const nyKode = document.getElementById('nyKode');
    const nyKodeIgen = document.getElementById('nyKodeIgen');
    const nyKodeBtn = document.getElementById('nyKodeBtn');
    let midlertidigKode = null;

    function visNyKode(username, password) {
        midlertidigKode = password;
        sessionStorage.removeItem('authToken');
        loginForm.hidden = true;
        nyKodeForm.hidden = false;
        document.getElementById('nyKodeBruger').value = username;
        document.querySelector('.login-card .subtitle').textContent = 'Vælg din egen adgangskode';
        errorMsg.style.display = 'none';
        nyKode.focus();
    }

    async function gemNyKode() {
        const kode = nyKode.value;
        if (kode.length < 8) return showError('Adgangskoden skal være mindst 8 tegn');
        if (kode !== nyKodeIgen.value) return showError('De to adgangskoder er ikke ens');
        if (kode === midlertidigKode) return showError('Vælg en anden kode end den midlertidige');

        nyKodeBtn.disabled = true;
        nyKodeBtn.textContent = 'Gemmer...';
        errorMsg.style.display = 'none';
        try {
            await api.changeClubAdminPassword(midlertidigKode, kode);
            window.location.href = safeRedirectTarget();
        } catch (err) {
            showError((err && err.message && !/^HTTP /.test(err.message)) ? err.message : 'Koden kunne ikke gemmes. Prøv igen.');
            nyKodeBtn.disabled = false;
            nyKodeBtn.textContent = 'Gem og fortsæt';
        }
    }

    nyKodeForm.addEventListener('submit', e => { e.preventDefault(); gemNyKode(); });

    // Oversæt rå fejl til en brugervenlig besked: forkerte logins skal ikke
    // afsløre server-interne detaljer, og netværksfejl skal kunne skelnes.
    function friendlyLoginError(err) {
        const status = err && err.status;
        // 401/429: serverens egen besked siger også, hvor mange forsøg der er
        // tilbage, og hvornår man kan prøve igen
        if (status === 401) {
            return (err.message && !/^HTTP /.test(err.message)) ? err.message : 'Forkert brugernavn eller adgangskode';
        }
        if (status === 403) {
            return 'Forkert brugernavn eller adgangskode';
        }
        if (status === 429) {
            return (err.message && !/^HTTP /.test(err.message)) ? err.message : 'For mange forsøg. Vent et øjeblik, og prøv igen.';
        }
        if (status >= 500) {
            return 'Serverfejl. Prøv igen om lidt.';
        }
        if (err && (err.name === 'TypeError' || /fetch|network/i.test(err.message || ''))) {
            return 'Kunne ikke få forbindelse. Tjek din internetforbindelse.';
        }
        return 'Login mislykkedes. Prøv igen.';
    }

    function showError(msg) {
        errorMsg.textContent = msg;
        errorMsg.style.display = 'block';
    }

    // Et rigtigt <form> giver password managers og Enter-tasten native submit.
    loginForm.addEventListener('submit', e => { e.preventDefault(); handleLogin(); });

    // Browserens implicitte submit (Enter i et felt) svigter i praksis i nogle
    // kombinationer af browser og password manager. Derfor lytter vi ogsaa
    // direkte efter Enter: fra brugernavn springer vi til adgangskoden, fra
    // adgangskoden logger vi ind.
    usernameInput.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (passwordInput.value) handleLogin(); else passwordInput.focus();
    });

    passwordInput.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        handleLogin();
    });

    // Login med Google eller Microsoft: kun for en konto, brugeren selv har koblet på
    if (eksternSvar && eksternSvar.fejl) showError(eksternSvar.fejl);
    if (window.EksternLogin) {
        window.EksternLogin.udbydere().then(liste =>
            window.EksternLogin.knapper(document.getElementById('eksternLogin'), liste, 'admin', showError));
    }

    // Et medlem med adgang bruger sit login til Min side (backend/config/etLogin.js)
    api.getMode().then(m => { document.getElementById('tilMinside').hidden = !(m.klubstyring || []).includes('minside'); }).catch(() => {});

    // Super-admin åbner klubben: byt engangskoden, og gå direkte til admin
    if (superKode) {
        loginBtn.disabled = true;
        loginBtn.textContent = 'Åbner klubben...';
        sessionStorage.removeItem('authToken');
        api.superAdgangTilKlub(superKode)
            .then(() => { window.location.href = '/admin.html'; })
            .catch(err => {
                showError((err && err.status === 401 && err.message && !/^HTTP /.test(err.message))
                    ? err.message
                    : 'Klubben kunne ikke åbnes — prøv igen fra super-admin.');
                loginBtn.disabled = false;
                loginBtn.textContent = 'Log ind';
            });
    }
});
