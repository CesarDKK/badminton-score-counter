const form = document.getElementById('loginForm');
const errorBox = document.getElementById('errorBox');
const apexNotice = document.getElementById('apexNotice');
const clubLabel = document.getElementById('clubLabel');
const usernameField = document.getElementById('usernameField');
const passwordField = document.getElementById('passwordField');
const loginBtn = document.getElementById('loginBtn');

let clubName = null;
function applyLabels() {
  document.title = clubName ? `Admin — ${clubName}` : FI18N.t('login.title');
  // Uden klub (eller før club-info er hentet) står der "Admin"; på apex "Ingen klub valgt"
  if (!clubName) clubLabel.textContent = apexNotice.classList.contains('hidden') ? 'Admin' : FI18N.t('login.noClub');
}
FI18N.onChange(applyLabels);
applyLabels();

// Hent klub-kontekst først — hvis vi er på apex (ingen klub) blokeres login
async function init() {
  try {
    const res = await fetch('/api/auth/club-info');
    const data = await res.json();
    if (!data.club) {
      // Apex — vis blokker, skjul login-felter
      apexNotice.classList.remove('hidden');
      usernameField.classList.add('hidden');
      passwordField.classList.add('hidden');
      loginBtn.classList.add('hidden');
      applyLabels();
      return;
    }
    clubName = data.club.name;
    clubLabel.textContent = clubName;
    applyLabels();
  } catch (err) {
    // Fail silently — bruger kan stadig forsøge login
    console.warn('Could not fetch club-info', err);
  }
}
init();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.add('hidden');
  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || FI18N.t('login.failed'));
    }
    const data = await res.json();
    localStorage.setItem('football_admin_token', data.token);
    if (data.club) {
      localStorage.setItem('football_club_name', data.club.name);
      localStorage.setItem('football_club_subdomain', data.club.subdomain);
    }
    window.location.href = '/admin.html';
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  }
});
