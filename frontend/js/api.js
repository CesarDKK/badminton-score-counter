/**
 * Badminton Counter API Client
 * Centralized API communication for all frontend pages
 */

const API_BASE_URL = '/api';

// Decode et JWT-payload uden verifikation (client-side brug). JWT-payload er
// base64URL (kan indeholde - og _), som skal normaliseres før atob — ellers
// kaster den på gyldige tokens. Global så auth-guard.js kan bruge samme kopi
// (api.js loades altid før auth-guard). Kaster ved ugyldigt input.
window.decodeJwtPayload = function (token) {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64));
};

// Vises på login-siden, når man er blevet logget ud, fordi tokenet udløb
const SESSION_UDLOEBET = 'Du er blevet logget ud, fordi din session udløb. Log ind igen.';

class BadmintonAPI {
    constructor() {
        this.token = sessionStorage.getItem('authToken');
        // Et udløbet admin-token (fanen stod åben natten over) er ubrugeligt: glem
        // det, så siden viser login i stedet for et dashboard, der ikke kan noget
        if (this.token && this._erUdloebet(this.token)) {
            sessionStorage.removeItem('authToken');
            sessionStorage.removeItem('superAdminToken');
            sessionStorage.setItem('loginBesked', SESSION_UDLOEBET);
            this.token = null;
        }
        this._initDeviceToken();
    }

    _erUdloebet(token) {
        try {
            const exp = window.decodeJwtPayload(token).exp;
            return !!exp && Date.now() / 1000 > exp;
        } catch { return true; }
    }

    // Læser ?dt=<jwt> fra URL, gemmer i sessionStorage og renser URL
    _initDeviceToken() {
        const params = new URLSearchParams(window.location.search);
        const dt = params.get('dt');
        if (dt) {
            sessionStorage.setItem('deviceToken', dt);
            params.delete('dt');
            const clean = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
            window.history.replaceState({}, '', clean);
        }
        // Brug device token som auth hvis ingen klub admin session findes
        if (!this.token) {
            const deviceToken = sessionStorage.getItem('deviceToken');
            if (deviceToken) this.token = deviceToken;
        }
    }

    // Returner decoded payload fra JWT uden verifikation (til client-side brug).
    getTokenPayload() {
        const token = this.token;
        if (!token) return null;
        try {
            return window.decodeJwtPayload(token);
        } catch { return null; }
    }

    isDeviceSession() {
        const p = this.getTokenPayload();
        return p && p.role === 'device';
    }

    isClubAdminSession() {
        const p = this.getTokenPayload();
        return p && p.role === 'club_admin';
    }

    // Returnerer array af side-noegler klub-admin maa tilgaa, eller null = alle sider.
    getPagePermissions() {
        const p = this.getTokenPayload();
        if (!p || p.role !== 'club_admin') return null;
        return Array.isArray(p.permissions) ? p.permissions : null;
    }

    isSuperAdminSession() {
        const p = this.getTokenPayload();
        return p && p.role === 'super_admin';
    }

    /**
     * Make authenticated API request with retry logic
     * @param {string} endpoint - API endpoint (e.g., '/settings')
     * @param {object} options - Fetch options
     * @param {number} retries - Number of retries (default: 3)
     * @returns {Promise} - Response JSON
     */
    async request(endpoint, options = {}, retries = 3) {
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        // Add auth token if available and not explicitly disabled
        if (this.token && options.requiresAuth !== false) {
            headers['Authorization'] = `Bearer ${this.token}`;
        }
        // Bar kaldet et admin-login (ikke et adgangslink)? Så betyder et 401 for
        // udløbet/afsluttet session, at man skal logge ind igen
        const medAdminLogin = !!headers['Authorization'] && this.token === sessionStorage.getItem('authToken');

        // 12s standard. Var 30s, men et kald der hænger i en halv minut hjælper
        // ingen: brugeren ser bare "timeout" længe efter at det reelt var gået galt,
        // og forbindelsen holdes optaget imens. Tunge endpoints (TS-scraping,
        // klub-oprettelse, XML-import) sætter selv en længere timeout.
        const timeout = options.timeout || 12000;
        // Retry KUN idempotente metoder. En POST/DELETE der faktisk nåede
        // serveren, men hvis svar gik tabt, ville ellers blive sendt igen og
        // fx gemme en kamp to gange. GET/PUT/HEAD er sikre at gentage.
        const method = (options.method || 'GET').toUpperCase();
        const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'PUT';
        const maxRetries = isIdempotent ? retries : 1;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            // Tidsgrænsen gælder HELE kaldet, til kroppen er læst — også i
            // fejl-grenen. Før blev timeren ryddet, så snart headerne kom, og et
            // svar, der gik i stå midt i kroppen, hang så for altid: oversigten
            // frøs, og tablettens gemninger stoppede (nr. 65). Abort under
            // response.json() giver en AbortError, der behandles som en timeout.
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            try {
                const response = await fetch(`${API_BASE_URL}${endpoint}`, {
                    ...options,
                    headers,
                    signal: controller.signal
                });

                if (!response.ok) {
                    const error = await response.json().catch(() => ({ error: response.statusText }));
                    const err = new Error(error.error || `HTTP ${response.status}`);
                    err.status = response.status;
                    err.endpoint = endpoint;
                    // Hele svar-body'en følger med — 409-konflikter bærer
                    // serverens aktuelle tilstand som kalderen skal bruge
                    err.body = error;

                    // Sessionen er slut (tokenet udløbet, brugeren slettet eller
                    // adgangskoden skiftet): send til login, med vej tilbage hertil
                    if (response.status === 401 && medAdminLogin && (error.sessionEnded || error.sessionExpired)) {
                        if (error.sessionExpired) this.sessionUdloebet();
                        else this.afslutSession(error.error);
                        throw err;
                    }

                    // Don't retry on 4xx client errors (except 429 Too Many Requests)
                    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                        throw err;
                    }

                    // On 5xx server errors or 429, retry
                    if (attempt < maxRetries) {
                        const delay = Math.pow(2, attempt - 1) * 1000; // Exponential backoff: 1s, 2s, 4s
                        console.warn(`API Error [${endpoint}] (attempt ${attempt}/${maxRetries}): ${err.message}. Retrying in ${delay}ms...`);
                        await new Promise(resolve => setTimeout(resolve, delay));
                        continue;
                    }

                    throw err;
                }

                return await response.json();
            } catch (error) {
                // Handle timeout
                if (error.name === 'AbortError') {
                    error.message = `Request timeout after ${timeout}ms`;
                }

                // Handle network errors - retry (kun idempotente, jf. maxRetries).
                // TypeError dækker fetch-netværksfejl mere robust end message-tekst.
                if (attempt < maxRetries && (error.name === 'AbortError' || error instanceof TypeError || error.message.includes('fetch'))) {
                    const delay = Math.pow(2, attempt - 1) * 1000; // Exponential backoff
                    console.warn(`Network error [${endpoint}] (attempt ${attempt}/${maxRetries}): ${error.message}. Retrying in ${delay}ms...`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }

                console.error(`API Error [${endpoint}] - All retries exhausted:`, error);
                throw error;
            } finally {
                // Kroppen er læst (eller kaldet opgivet): timeren må ikke afbryde noget senere
                clearTimeout(timeoutId);
            }
        }
    }

    // ==================== Authentication ====================

    /**
     * Login with admin password
     * @param {string} password - Admin password
     * @returns {Promise<object>} - { success, token }
     */
    async login(password) {
        const result = await this.request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ password }),
            requiresAuth: false
        });

        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('authToken', result.token);
        }

        return result;
    }

    /**
     * Logout (clear token)
     */
    logout() {
        this.token = null;
        sessionStorage.removeItem('authToken');
    }

    /**
     * "Log ud"-knappen på admin-siderne. På et klub-subdomæne logger man ind med
     * brugernavn og adgangskode på klub-login — siden sender derhen, med vej
     * tilbage til den side, man loggede ud fra. Returnerer true, når den sender
     * videre; ellers (lokal installation med ét fælles kodeord) viser siden selv
     * sit adgangskode-login.
     */
    async logoutTilLogin({ beholdMinside = false } = {}) {
        // Kom man fra Min side, er det dét login, man logger ud af (js/admin-menu.js)
        const fraMinside = this.isMinsideSession();
        this.logout();
        if (fraMinside) {
            try { if (!beholdMinside) localStorage.removeItem('minsideToken'); } catch { /* privat fane */ }
            window.location.href = '/minside.html';
            return true;
        }
        try {
            const mode = await this.getMode();
            if (mode && mode.mode === 'club') {
                const tilbage = encodeURIComponent(window.location.pathname + window.location.search);
                window.location.href = '/club-login.html?redirect=' + tilbage;
                return true;
            }
        } catch { /* kan ikke nå serveren — vis sidens eget login */ }
        return false;
    }

    /**
     * "Jeg er her stadig": bytter admin-tokenet til et nyt med fuld levetid,
     * før det gamle udløber (js/session-vagt.js).
     */
    async fornySession() {
        const result = await this.request('/session/forny', { method: 'POST' });
        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('authToken', result.token);
            if (sessionStorage.getItem('superAdminToken')) {
                sessionStorage.setItem('superAdminToken', result.token);
            }
        }
        return result;
    }

    /**
     * Sessionen er slut: glem tokenet og vis login, med en besked om hvorfor.
     * Klub-subdomæner → klub-login (med vej tilbage hertil); super-admin og
     * lokale installationer → siden selv, som viser sit eget login uden token.
     */
    async afslutSession(besked) {
        if (this._afslutter) return;
        this._afslutter = true;
        const varSuperAdmin = !!sessionStorage.getItem('superAdminToken');
        sessionStorage.removeItem('superAdminToken');
        // Fra Min side: tilbage dertil, hvor man stadig er logget ind og kan åbne siderne igen
        const fraMinside = this.isMinsideSession();
        if (besked && !fraMinside) sessionStorage.setItem('loginBesked', besked);
        if (!varSuperAdmin && await this.logoutTilLogin({ beholdMinside: !!besked })) return;
        this.logout();
        window.location.reload();
    }

    sessionUdloebet() {
        return this.afslutSession(SESSION_UDLOEBET);
    }

    /**
     * Check if user is authenticated
     * @returns {boolean}
     */
    isAuthenticated() {
        return !!this.token;
    }

    // ==================== Settings ====================

    /**
     * Get all settings
     * @returns {Promise<object>} - { courtCount }
     */
    async getSettings() {
        return this.request('/settings', { requiresAuth: false });
    }

    /**
     * Update admin password
     * @param {string} newPassword - New password
     * @returns {Promise<object>} - { success }
     */
    async updatePassword(newPassword) {
        return this.request('/settings/password', {
            method: 'PUT',
            body: JSON.stringify({ newPassword })
        });
    }

    /**
     * Update court count
     * @param {number} courtCount - Number of courts (1-20)
     * @returns {Promise<object>} - { success }
     */
    async updateCourtCount(courtCount) {
        return this.request('/settings/court-count', {
            method: 'PUT',
            body: JSON.stringify({ courtCount })
        });
    }

    /**
     * Toggle reset button visibility
     * @param {boolean} showResetButton - Whether to show reset button
     * @returns {Promise<object>} - { success }
     */
    async updateResetButtonVisibility(showResetButton) {
        return this.request('/settings/reset-button', {
            method: 'PUT',
            body: JSON.stringify({ showResetButton })
        });
    }

    async updateTvQrVisibility(hideTvQr) {
        return this.request('/settings/tv-qr', {
            method: 'PUT',
            body: JSON.stringify({ hideTvQr })
        });
    }

    /** Tæl fra uret til/fra (ur-koden på TV'et) */
    async updateUrTaelling(urTaelling) {
        return this.request('/settings/ur-taelling', {
            method: 'PUT',
            body: JSON.stringify({ urTaelling })
        });
    }

    async updateDefaultGameMode(gameMode) {
        return this.request('/settings/game-mode', {
            method: 'PUT',
            body: JSON.stringify({ gameMode })
        });
    }

    /**
     * Get theme settings
     * @returns {Promise<object>} - Theme object with all colors
     */
    async getTheme() {
        return this.request('/settings/theme', { requiresAuth: false });
    }

    /**
     * Update theme settings
     * @param {object} themeData - { themeName, colorPrimary, colorAccent, colorBgDark, colorBgContainer, colorBgCard }
     * @returns {Promise<object>} - { success }
     */
    async updateTheme(themeData) {
        return this.request('/settings/theme', {
            method: 'PUT',
            body: JSON.stringify(themeData)
        });
    }

    // ==================== Courts ====================

    /**
     * Get all courts
     * @returns {Promise<Array>} - Array of court objects
     */
    async getCourts() {
        return this.request('/courts', { requiresAuth: false });
    }

    /**
     * Get specific court
     * @param {number} courtId - Court ID
     * @returns {Promise<object>} - Court object
     */
    async getCourt(courtId) {
        return this.request(`/courts/${courtId}`, { requiresAuth: false });
    }

    /**
     * Update court settings
     * @param {number} courtId - Court ID
     * @param {object} data - { isActive, isDoubles, gameMode }
     * @returns {Promise<object>} - { success }
     */
    /**
     * U9-halvbane (docs/u9-halvbaner.md): { delt: true } deler banen i A/B,
     * { delt: false } gør den hel, { delt: false, naarFaerdig: true } gør den
     * hel, når begge halvdele er ledige, { fortryd: true } fortryder det.
     */
    async saetU9Halvbane(courtId, data) {
        return this.request(`/courts/${courtId}/u9`, {
            method: 'PUT',
            body: JSON.stringify(data)
        }, 1);
    }

    async updateCourt(courtId, data) {
        return this.request(`/courts/${courtId}`, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    // ==================== Game States ====================

    /**
     * Get current game state for court
     * @param {number} courtId - Court ID
     * @returns {Promise<object>} - Game state object
     */
    /**
     * Kun én tæller ad gangen pr. bane: livstegn ('ping') eller "Overtag tællingen"
     * ('overtag'). Svar: { ejer, ledig, taeller: {navn, sekSidenLyd, aktiv} | null, overtagetFraDig }
     */
    async taeller(courtId, taellerId, taellerNavn, handling = 'ping', batteri = null) {
        const body = { taellerId, taellerNavn, handling };
        if (batteri) body.batteri = batteri;
        return this.request(`/game-states/${courtId}/taeller`, {
            method: 'POST',
            body: JSON.stringify(body),
            timeout: 8000
        }, 1);
    }

    async getGameState(courtId) {
        // Live-poll: kort timeout og INGEN retry — næste poll er selv gentagelsen.
        // Retries her ville lægge ekstra last oveni netop når serveren er presset
        // (og et svar der er 20s gammelt er alligevel værdiløst på en scoreboard).
        return this.request(`/game-states/${courtId}`, { requiresAuth: false, timeout: 8000 }, 1);
    }

    /**
     * Update game state. Felter der udelades i gameState bevares på serveren
     * (merge-semantik), og gameState.expectedVersion giver 409 ved konflikt.
     * @param {number} courtId - Court ID
     * @param {object} gameState - Game state object (helt eller delvist)
     * @param {boolean} skipAutoActive - Undlad at auto-aktivere banen (admin-redigering)
     * @returns {Promise<object>} - { success, version }
     */
    async updateGameState(courtId, gameState, skipAutoActive = false) {
        const qs = skipAutoActive ? '?skipAutoActive=true' : '';
        // Token vedhæftes når enheden har et (club-mode). I direct-mode er der
        // ingen token, og serveren kræver den heller ikke — så begge virker.
        return this.request(`/game-states/${courtId}${qs}`, {
            method: 'PUT',
            body: JSON.stringify(gameState)
        });
    }

    /**
     * Reset court (delete game state)
     * @param {number} courtId - Court ID
     * @returns {Promise<object>} - { success }
     */
    async resetGameState(courtId) {
        return this.request(`/game-states/${courtId}`, {
            method: 'DELETE'
        });
    }

    /**
     * Indtast resultatet for banens kamp i stedet for at tælle den (kun kampe
     * fra badmintonplanner.dk). Kan kaldes igen for at rette resultatet.
     * @param {number} courtId - Court ID
     * @param {object} result - { sets: [[p1, p2], ...], winner: 1|2, walkover, expectedVersion }
     * @returns {Promise<object>} - { success, outcome, version, state }
     */
    async saveEnteredResult(courtId, result) {
        return this.request(`/game-states/${courtId}/result`, {
            method: 'POST',
            body: JSON.stringify(result)
        });
    }

    /**
     * Get all game states in a single batch request (for overview page)
     * @returns {Promise<Array>} - Array of game state objects with courtId
     */
    async getAllGameStates() {
        // Live-poll (oversigt, hvert 2. sek) — fail fast uden retry, jf. getGameState
        return this.request('/game-states/batch/all', { requiresAuth: false, timeout: 8000 }, 1);
    }

    // ==================== Match History ====================

    /**
     * Get the newest match on a court across match_history, tournament_matches
     * and team_match_games (since turneringskampe ikke duplikeres i match_history).
     * @param {number} courtId - Court number
     * @returns {Promise<object|null>} - Normalized match object or null
     */
    async getLatestMatchForCourt(courtId) {
        return this.request(`/match-history/${courtId}/latest`);
    }

    /**
     * Get all match history
     * @param {number} limit - Max results (default 30)
     * @param {number} offset - Offset for pagination (default 0)
     * @returns {Promise<Array>} - Array of match objects
     */
    async getAllMatchHistory(limit = 30, offset = 0) {
        return this.request(`/match-history/all?limit=${limit}&offset=${offset}`);
    }

    /**
     * Save match result
     * @param {object} matchData - { courtId, winnerName, loserName, gamesWon, duration }
     * @returns {Promise<object>} - { success, id }
     */
    async saveMatchResult(matchData) {
        // Adgangslinket sendes med: i klub-mode kræver serveren det (før kunne alle
        // skrive falske resultater ind i kamphistorikken)
        return this.request('/match-history', {
            method: 'POST',
            body: JSON.stringify(matchData)
        });
    }

    /**
     * Delete all match history
     * @returns {Promise<object>} - { success, message }
     */
    async deleteAllMatchHistory() {
        return this.request('/match-history/all', {
            method: 'DELETE',
            requiresAuth: true
        });
    }

    // ==================== Sponsors ====================

    /**
     * Get all sponsor images
     * @param {string} type - Optional filter: 'slideshow' or 'court'
     * @param {boolean} includeInactive - Include inactive images (for admin view)
     * @returns {Promise<Array>} - Array of image objects
     */
    async getSponsorImages(type = null, includeInactive = false) {
        let queryParam = '';
        if (type) {
            queryParam = `?type=${type}`;
            if (includeInactive) {
                queryParam += '&includeInactive=true';
            }
        } else if (includeInactive) {
            queryParam = '?includeInactive=true';
        }
        return this.request(`/sponsors/images${queryParam}`, { requiresAuth: false });
    }

    /**
     * Get sponsor settings
     * @returns {Promise<object>} - { slideDuration, bannerDuration }
     */
    async getSponsorSettings() {
        return this.request('/sponsors/settings', { requiresAuth: false });
    }

    /**
     * Update sponsor settings. Begge varigheder kan sættes hver for sig —
     * slideDuration gælder fuldskærms-slideshowet, bannerDuration bane-bannerne.
     * @param {object} settings - { slideDuration?, bannerDuration? } i sekunder
     * @returns {Promise<object>} - { success }
     */
    async updateSponsorSettings(settings) {
        const body = typeof settings === 'number' ? { slideDuration: settings } : settings;
        return this.request('/sponsors/settings', {
            method: 'PUT',
            body: JSON.stringify(body)
        });
    }

    /**
     * Upload sponsor images
     * @param {FormData} formData - FormData with 'images' field
     * @returns {Promise<object>} - { success, images: [{ id, filename, url }] }
     */
    uploadSponsorImages(formData, onProgress) {
        // XHR (ikke fetch): kun XHR eksponerer upload-fremskridt via upload.onprogress.
        // Returformatet er uændret ({ success, images: [...] }).
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', `${API_BASE_URL}/sponsors/upload`);
            if (this.token) {
                xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
            }
            // Content-Type sættes IKKE manuelt — browseren tilføjer multipart-boundary selv.

            if (typeof onProgress === 'function' && xhr.upload) {
                xhr.upload.onprogress = (e) => {
                    if (e.lengthComputable) {
                        onProgress(Math.round((e.loaded / e.total) * 100));
                    }
                };
            }

            xhr.onload = () => {
                let body = null;
                try { body = JSON.parse(xhr.responseText); } catch (_) { /* ignoreret */ }
                if (xhr.status >= 200 && xhr.status < 300) {
                    resolve(body);
                } else {
                    reject(new Error((body && body.error) || `Upload Error: HTTP ${xhr.status}`));
                }
            };
            xhr.onerror = () => reject(new Error('Netværksfejl under upload'));
            xhr.send(formData);
        });
    }

    // ==================== Klub-logoer (Superadmin) ====================

    async getLogos() {
        return this.request('/super-admin/logos');
    }

    async getKnownClubNames() {
        return this.request('/super-admin/known-club-names');
    }

    /** Slet et navn fra listen over klubber uden logo (true), eller hent det tilbage (false) */
    async skjulKlubUdenLogo(navn, skjult) {
        return this.request('/super-admin/known-club-names/skjult', {
            method: 'PUT',
            body: JSON.stringify({ navn, skjult })
        });
    }

    /** Offentlig liste over centrale klub-logoer (til matching/visning) */
    async getPublicLogos() {
        return this.request('/logos', { requiresAuth: false });
    }

    async getPlayerLogos() {
        return this.request('/player-logos', { requiresAuth: false });
    }

    // Med login eller adgangslink: alle. Uden: kun dem, der spiller nu
    async getPlayerClubs() {
        return this.request('/player-clubs');
    }

    async setPlayerLogo(playerName, logoId) {
        return this.request('/player-logos', {
            method: 'PUT',
            body: JSON.stringify({ playerName, logoId })
        });
    }

    async clearPlayerLogo(playerName) {
        return this.request(`/player-logos?name=${encodeURIComponent(playerName)}`, {
            method: 'DELETE'
        });
    }

    async uploadLogo(file, clubName, aliases) {
        const fd = new FormData();
        fd.append('image', file);
        fd.append('clubName', clubName);
        fd.append('aliases', aliases || '');
        const headers = {};
        if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
        const response = await fetch(`${API_BASE_URL}/super-admin/logos`, {
            method: 'POST', headers, body: fd
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({ error: response.statusText }));
            throw new Error(error.error || `Upload Error: HTTP ${response.status}`);
        }
        return await response.json();
    }

    async updateLogo(id, clubName, aliases) {
        return this.request(`/super-admin/logos/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ clubName, aliases })
        });
    }

    async deleteLogo(id) {
        return this.request(`/super-admin/logos/${id}`, { method: 'DELETE' });
    }

    /**
     * Delete sponsor image
     * @param {number} imageId - Image ID
     * @returns {Promise<object>} - { success }
     */
    async deleteSponsorImage(imageId) {
        return this.request(`/sponsors/${imageId}`, {
            method: 'DELETE'
        });
    }

    /**
     * Delete all sponsor images
     * @returns {Promise<object>} - { success, deletedCount }
     */
    async deleteAllSponsorImages() {
        return this.request('/sponsors/all', {
            method: 'DELETE'
        });
    }

    /**
     * Hvilke baner et bane-banner vises på.
     * @param {number} imageId - Image ID
     * @param {Array<number>} courts - Banenumre (bruges kun ved scope 'valgte')
     * @param {string} [scope] - 'alle' eller 'valgte'
     * @returns {Promise<object>} - { success }
     */
    async updateSponsorImageCourts(imageId, courts, scope) {
        return this.request(`/sponsors/${imageId}/courts`, {
            method: 'PUT',
            body: JSON.stringify(scope ? { courts, scope } : { courts })
        });
    }

    /**
     * Toggle active status for sponsor image
     * @param {number} imageId - Image ID
     * @param {boolean} isActive - Active status
     * @returns {Promise<object>} - { success }
     */
    async toggleSponsorImageActive(imageId, isActive) {
        return this.request(`/sponsors/${imageId}/active`, {
            method: 'PUT',
            body: JSON.stringify({ isActive })
        });
    }

    /**
     * Set expiration date for sponsor image
     * @param {number} imageId - Image ID
     * @param {string|null} expirationDate - ISO date string or null to clear
     * @returns {Promise<object>} - { success }
     */
    async setSponsorImageExpiration(imageId, expirationDate) {
        return this.request(`/sponsors/${imageId}/expiration`, {
            method: 'PUT',
            body: JSON.stringify({ expirationDate })
        });
    }

    // ==================== Holdkamp-import fra badmintonplayer.dk ============

    /** Kampe der venter på at holdsammensætningen bliver frigivet. */
    async getHoldkampWatchers() {
        return this.request('/import/holdkamp-watchers');
    }

    async getHoldkampVagtLog(watcherId) {
        return this.request('/import/holdkamp-vagt-log' + (watcherId ? `?watcher=${encodeURIComponent(watcherId)}` : ''));
    }

    /** Stop overvågningen af en kamp. */
    async deleteHoldkampWatcher(id) {
        return this.request(`/import/holdkamp-watchers/${id}`, { method: 'DELETE' });
    }

    /** Tjek én ventende kamp hos badmintonplayer nu (samme tjek som det automatiske). */
    async checkHoldkampWatcher(id) {
        return this.request(`/import/holdkamp-watchers/${id}/check`, { method: 'POST', timeout: 40000 });
    }

    // ==================== Team Matches (Holdkamp) ====================

    /** Get active team match with all games */
    async getActiveTeamMatch() {
        return this.request('/team-matches/active');
    }

    /** Livescore til badmintonplayer.dk for en holdkamp (admin) */
    async getBpLivescore(teamMatchId) {
        return this.request(`/bp-livescore/${teamMatchId}`);
    }

    /** Slå livescore til ({ til: true, kode }) eller fra ({ til: false }) — henter holdkampen hos badmintonplayer */
    async setBpLivescore(teamMatchId, body) {
        return this.request(`/bp-livescore/${teamMatchId}`, {
            method: 'PUT',
            body: JSON.stringify(body),
            timeout: 25000
        }, 1);
    }

    /** Hvad "Overfør resultater" vil skrive som kladde på badmintonplayer.dk */
    async getBpKladde(teamMatchId) {
        return this.request(`/bp-livescore/${teamMatchId}/kladde`, { timeout: 25000 }, 1);
    }

    /** Gem de valgte delkampes resultater som kladde på badmintonplayer.dk (forsøges kun én gang) */
    async gemBpKladde(teamMatchId, gameIds) {
        return this.request(`/bp-livescore/${teamMatchId}/kladde`, {
            method: 'POST',
            body: JSON.stringify({ gameIds }),
            timeout: 60000
        }, 1);
    }

    /** Get ALL active team matches with games */
    async getActiveTeamMatches() {
        return this.request('/team-matches/active-all');
    }

    /** Get the active game on a given court (+ its team match), or null */
    async getTeamMatchByCourt(courtId) {
        return this.request(`/team-matches/by-court/${courtId}`, { requiresAuth: false });
    }

    async updateTeamMatchLogos(id, team1LogoId, team2LogoId) {
        return this.request(`/team-matches/${id}/logos`, {
            method: 'PUT',
            body: JSON.stringify({ team1LogoId, team2LogoId })
        });
    }

    async setTeamMatchYouth(id, ungdom) {
        return this.request(`/team-matches/${id}/ungdom`, { method: 'PUT', body: JSON.stringify({ ungdom }) });
    }

    /** Dommerknapper på tabletten: hele holdkampen, eller én delkamp med gameId */
    async setHoldkampDommer(id, dommer, gameId) {
        return this.request(`/team-matches/${id}/dommer`, { method: 'PUT', body: JSON.stringify({ dommer, gameId }) });
    }

    /** Dommerknapper på tabletten: hele turneringen, eller én kamp med matchId */
    async setTurneringDommer(id, dommer, matchId) {
        return this.request(`/tournaments/${id}/dommer`, { method: 'PUT', body: JSON.stringify({ dommer, matchId }) });
    }

    /** Get all finished team matches with games */
    async getTeamMatchHistory() {
        return this.request('/team-matches/history?limit=200');
    }

    /** Create a new team match */
    async createTeamMatch(data) {
        return this.request('/team-matches', {
            method: 'POST',
            body: JSON.stringify(data)
        });
    }

    /** Update a specific game within a team match */
    async updateTeamMatchGame(teamMatchId, gameId, data) {
        return this.request(`/team-matches/${teamMatchId}/games/${gameId}`, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    /** Opret golden set (4 spillere / 4 piger, 6 kampe, ved 3–3) */
    async createGoldenSet(teamMatchId, data) {
        return this.request(`/team-matches/${teamMatchId}/golden-set`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
    }

    /** Mark team match as finished */
    async finishTeamMatch(teamMatchId) {
        return this.request(`/team-matches/${teamMatchId}/finish`, {
            method: 'PUT'
        });
    }

    /** Delete a team match */
    async deleteTeamMatch(teamMatchId) {
        return this.request(`/team-matches/${teamMatchId}`, {
            method: 'DELETE'
        });
    }

    /** Delete ALL team matches */
    async deleteAllTeamMatches() {
        return this.request('/team-matches', {
            method: 'DELETE'
        });
    }

    // ==================== Tournaments (Planlagte kampe) ====================

    /** Get all active tournaments with their matches */
    async getActiveTournaments() {
        return this.request('/tournaments/active');
    }

    /** Programmet til telefonerne: aktive turneringers kampe + spillernes klub (oversigtens faner) */
    async getTurneringsprogram() {
        return this.request('/tournaments/program', { timeout: 15000 }, 2);
    }

    /**
     * Turneringskampen, der spilles på banen, i samme form som
     * getActiveTournaments() (en liste med højst én turnering med én kamp).
     * Tabletten bruger den i stedet for at hente alle turneringens kampe.
     */
    async getTournamentForCourt(courtNumber) {
        const svar = await this.request(`/tournaments/court/${encodeURIComponent(courtNumber)}`);
        return svar && svar.tournament ? [svar.tournament] : [];
    }

    /** Get tournament history (finished) */
    async getTournamentHistory() {
        return this.request('/tournaments/history?limit=200');
    }

    /** Importér en turnering med alle kampe i ét kald — alt eller intet (nr. 75/81). */
    async importTournament(name, sourceTournamentId, matches, sourceLocations = null, skaerme = null) {
        return this.request('/tournaments/import', {
            method: 'POST',
            body: JSON.stringify({ name, sourceTournamentId, matches, sourceLocations, skaerme }),
            timeout: 60000 // mange kampe i én transaktion
        });
    }

    /** Create a new tournament. sourceTournamentId (valgfri) = TS-UUID, gør senere "Opdater" muligt. */
    async createTournament(name, sourceTournamentId = null, skaerme = null) {
        return this.request('/tournaments', {
            method: 'POST',
            body: JSON.stringify({ name, sourceTournamentId, skaerme })
        });
    }

    /** Genhent TS-data og opdatér en importeret turnering (pending-kampe).
     *  skipClubs: spring klub-opsamlingen over (bruges af auto-opdatering). */
    async syncTournamentImport(tournamentId, { skipClubs = false } = {}) {
        const qs = skipClubs ? '?skipClubs=true' : '';
        return this.request(`/tournaments/${tournamentId}/sync-import${qs}`, {
            method: 'POST',
            timeout: 60000 // genhenter alle kampsider fra tournamentsoftware.com
        });
    }

    /** Slå serverbaseret auto-opdatering fra Tournament Software til/fra.
     *  Kører i backendens scheduler hvert 4. minut — uafhængigt af browseren. */
    async setTournamentAutoSync(tournamentId, enabled) {
        return this.request(`/tournaments/${tournamentId}/auto-sync`, {
            method: 'PUT',
            body: JSON.stringify({ enabled: !!enabled })
        });
    }

    /** Add a match to a tournament */
    async addTournamentMatch(tournamentId, match) {
        return this.request(`/tournaments/${tournamentId}/matches`, {
            method: 'POST',
            body: JSON.stringify(match)
        });
    }

    /** Update a match within a tournament */
    async updateTournamentMatch(tournamentId, matchId, updates) {
        return this.request(`/tournaments/${tournamentId}/matches/${matchId}`, {
            method: 'PUT',
            body: JSON.stringify(updates)
        });
    }

    /** Skjul (eller vis igen) kampe, der ikke afvikles af appen (fx i en anden hal) */
    async skjulTurneringskampe(tournamentId, ids, skjult) {
        return this.request(`/tournaments/${tournamentId}/skjul`, {
            method: 'PUT',
            body: JSON.stringify({ ids, skjult: !!skjult })
        });
    }

    /** Turneringstilstand og QR-kode på skærmene under turneringen.
     *  valg: { tilstand, visQr, nu } — nu: vent ikke til første kampdag. */
    async setTurneringSkaerme(valg) {
        return this.request('/tournaments/skaerme', {
            method: 'PUT',
            body: JSON.stringify(valg)
        });
    }

    /** Mark a tournament as finished */
    async finishTournament(tournamentId) {
        return this.request(`/tournaments/${tournamentId}/finish`, {
            method: 'PUT'
        });
    }

    /** Delete a tournament (cascade removes matches) */
    async deleteTournament(tournamentId) {
        return this.request(`/tournaments/${tournamentId}`, {
            method: 'DELETE'
        });
    }

    /** Delete ALL tournaments (used by Kamphistorik nuke button) */
    async deleteAllTournaments() {
        return this.request('/tournaments', {
            method: 'DELETE'
        });
    }

    /** Delete a single match from a tournament */
    async deleteTournamentMatch(tournamentId, matchId) {
        return this.request(`/tournaments/${tournamentId}/matches/${matchId}`, {
            method: 'DELETE'
        });
    }

    /** Bulk-add multiple matches to a tournament (used by import) */
    async addTournamentMatchesBulk(tournamentId, matches) {
        return this.request(`/tournaments/${tournamentId}/matches/bulk`, {
            method: 'POST',
            body: JSON.stringify({ matches }),
            timeout: 30000 // indsætter mange kampe i én omgang
        });
    }

    /** Status for baggrunds-klub-opsamling under import (til progressbar) */
    async getTournamentImportProgress(tournamentId) {
        return this.request(`/tournaments/${tournamentId}/import-progress`);
    }

    /** Preview a tournament import from tournamentsoftware.com URL */
    async previewTournamentImport(url) {
        return this.request('/import/tournament/preview', {
            method: 'POST',
            body: JSON.stringify({ url }),
            timeout: 45000 // scraping kan tage tid
        });
    }

    /** Preview af en testturnering (laves af serveren, se backend/config/testTurnering.js) */
    async previewTestTournament(startOmMin, stor) {
        return this.request('/import/tournament/preview', {
            method: 'POST',
            body: JSON.stringify({ test: { startOmMin, stor: !!stor } })
        });
    }

    // ==================== Club Admin Auth ====================

    async loginAsClubAdmin(username, password) {
        const result = await this.request('/club-admin/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
            requiresAuth: false
        });
        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('authToken', result.token);
        }
        return result;
    }

    // Super-admin åbner klubbens admin: engangskoden fra super-admin byttes til
    // et klub-token med fuld adgang i 4 timer
    async superAdgangTilKlub(kode) {
        const result = await this.request('/club-admin/super-adgang', {
            method: 'POST',
            body: JSON.stringify({ kode }),
            requiresAuth: false
        });
        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('authToken', result.token);
        }
        return result;
    }

    // Er det super-admin, der er inde i klubben ("Åbn klubbens admin")?
    // Åbnet fra Min side med "Klubbens sider" (backend/config/etLogin.js)
    isMinsideSession() {
        const p = this.getTokenPayload();
        return !!(p && p.role === 'club_admin' && p.viaMinside);
    }

    // Ét flueben på medlemmets fane "Adgang": { rolle, til }, { side, til } eller { opgaver: true }
    async saetMedlemAdgang(medlemId, valg) {
        return this.request(`/club-admin/users/medlem/${medlemId}/adgang`, { method: 'PUT', body: JSON.stringify(valg) });
    }

    async gemMedlemRoller(medlemId, roller) {
        return this.request(`/medlemmer/${medlemId}/roller`, { method: 'PUT', body: JSON.stringify({ roller }) });
    }

    isSuperAdgangSession() {
        const p = this.getTokenPayload();
        return !!(p && p.role === 'club_admin' && p.superAdgang);
    }

    async changeClubAdminPassword(currentPassword, newPassword) {
        const result = await this.request('/club-admin/password', {
            method: 'PUT',
            body: JSON.stringify({ currentPassword, newPassword })
        });
        // Ny adgangskode gør de gamle sessioner ugyldige — serveren sender et nyt token
        if (result && result.token) {
            this.token = result.token;
            sessionStorage.setItem('authToken', result.token);
        }
        return result;
    }

    // ==================== Brugere (klubbens egne admins, side-rettigheden users) ====================
    async getKlubBrugere() {
        return this.request('/club-admin/users');
    }

    async getKlubBrugerLog() {
        return this.request('/club-admin/users/log');
    }

    // → { bruger, midlertidigKode }
    async opretKlubBruger(username, email, pagePermissions) {
        return this.request('/club-admin/users', {
            method: 'POST',
            body: JSON.stringify({ username, email, pagePermissions })
        });
    }

    // Medlemmet er denne bruger (null = fjern koblingen)
    async koblMedlemBruger(medlemId, brugerId) {
        return this.request(`/club-admin/users/medlem/${medlemId}`, { method: 'PUT', body: JSON.stringify({ brugerId }) });
    }

    async retKlubBruger(id, { pagePermissions, email }) {
        return this.request(`/club-admin/users/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ pagePermissions, email })
        });
    }

    // → { midlertidigKode }
    async nulstilKlubBrugerKode(id) {
        return this.request(`/club-admin/users/${id}/nulstil-kode`, { method: 'POST' });
    }

    async sletKlubBruger(id) {
        return this.request(`/club-admin/users/${id}`, { method: 'DELETE' });
    }

    // ==================== Device Tokens ====================

    async getDeviceTokens() {
        return this.request('/device-tokens');
    }

    // Skærm-status: TV'ets livstegn og admins liste (Adgangslinks)
    async sendScreenHeartbeat(data) {
        return this.request('/screens/heartbeat', {
            method: 'POST',
            body: JSON.stringify(data),
            timeout: 8000
        });
    }

    async getScreens() {
        return this.request('/screens');
    }

    // Klubbens tablets' batteri (kun faste bane-adgangslinks) — baneoversigten og Adgangslinks
    async getTabletBatterier() {
        return this.request('/screens/batterier', { timeout: 8000 }, 1);
    }

    async getScreenEvents(dage = 30) {
        return this.request(`/screens/haendelser?dage=${encodeURIComponent(dage)}`);
    }

    async getAllScreenEvents(dage = 7) {
        return this.request(`/super-admin/skaerm-haendelser?dage=${encodeURIComponent(dage)}`);
    }

    // Loguddraget fra en TV-PC's rapport — klubbens eget (alle = super-admin)
    async getScreenEventLog(id, alle = false) {
        const sti = alle ? `/super-admin/skaerm-haendelser/${encodeURIComponent(id)}/log`
                         : `/screens/haendelser/${encodeURIComponent(id)}/log`;
        return (await this.request(sti)).log;
    }

    async deleteScreen(klientId) {
        return this.request(`/screens/${encodeURIComponent(klientId)}`, { method: 'DELETE' });
    }

    // "Installér nyeste nu": TV-PC'en henter nyeste version med det samme (DELETE fortryder)
    async requestScreenUpdate(klientId) {
        return this.request(`/screens/${encodeURIComponent(klientId)}/opdater`, { method: 'POST' });
    }

    async cancelScreenUpdate(klientId) {
        return this.request(`/screens/${encodeURIComponent(klientId)}/opdater`, { method: 'DELETE' });
    }

    // Livestream: banernes stream-nøgler og hvilken TV-PC, der har kameraet
    async getLivestream() {
        return this.request('/livestream');
    }

    async saveLivestream(bane, data) {
        return this.request(`/livestream/baner/${encodeURIComponent(bane)}`, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    // Fælles for alle baner: opløsning, billeder, kvalitet, overlay, minutter efter kampen
    async saveLivestreamSettings(data) {
        return this.request('/livestream/indstillinger', {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    // Klubbens logo i streamen (felt "logo")
    async uploadLivestreamLogo(file) {
        const fd = new FormData();
        fd.append('logo', file);
        const headers = {};
        if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
        const response = await fetch(`${API_BASE_URL}/livestream/logo`, {
            method: 'POST', headers, body: fd
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({ error: response.statusText }));
            throw new Error(error.error || `Upload Error: HTTP ${response.status}`);
        }
        return await response.json();
    }

    async deleteLivestreamLogo() {
        return this.request('/livestream/logo', { method: 'DELETE' });
    }

    // YouTube-kanalen: adressen til Googles login ({ url }), og fjern forbindelsen
    async connectLivestreamYoutube() {
        return this.request('/livestream/youtube/forbind', { method: 'POST' });
    }

    async disconnectLivestreamYoutube() {
        return this.request('/livestream/youtube', { method: 'DELETE' });
    }

    async setLivestreamCamera(tokenId, bane) {
        return this.request(`/livestream/kamera/${encodeURIComponent(tokenId)}`, {
            method: 'PUT',
            body: JSON.stringify({ bane })
        });
    }

    // Hvilket af TV-PC'ens kameraer der sender (by-id-link) — null: PC'en vælger selv
    async setLivestreamPcKamera(tokenId, enhed) {
        return this.request(`/livestream/kamera/${encodeURIComponent(tokenId)}`, {
            method: 'PUT',
            body: JSON.stringify({ enhed })
        });
    }

    // Netværkskameraet ved TV-PC'en: { vaert, bruger, kode? } — null: USB-kameraet igen
    async setLivestreamNetKamera(tokenId, net) {
        return this.request(`/livestream/kamera/${encodeURIComponent(tokenId)}`, {
            method: 'PUT',
            body: JSON.stringify({ net })
        });
    }

    async createDeviceToken(name, destination, locked, showQrOnTv) {
        const body = { name, destination, locked };
        if (showQrOnTv !== undefined) body.showQrOnTv = showQrOnTv;
        return this.request('/device-tokens', {
            method: 'POST',
            body: JSON.stringify(body)
        });
    }

    async updateDeviceToken(id, data) {
        return this.request(`/device-tokens/${id}`, {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    async deleteDeviceToken(id) {
        return this.request(`/device-tokens/${id}`, {
            method: 'DELETE'
        });
    }

    async permanentlyDeleteDeviceToken(id) {
        return this.request(`/device-tokens/${id}/permanent`, {
            method: 'DELETE'
        });
    }

    // ==================== Badmintonplanner (integration) ====================

    async getPlannerConfig() {
        return this.request('/planner/config');
    }

    async savePlannerConfig(config) {
        return this.request('/planner/config', {
            method: 'PUT',
            body: JSON.stringify(config)
        });
    }

    async getPlannerTokens() {
        return this.request('/planner/tokens');
    }

    async createPlannerToken(name) {
        return this.request('/planner/tokens', {
            method: 'POST',
            body: JSON.stringify({ name })
        });
    }

    async revokePlannerToken(id) {
        return this.request(`/planner/tokens/${id}`, { method: 'DELETE' });
    }

    async permanentlyDeletePlannerToken(id) {
        return this.request(`/planner/tokens/${id}/permanent`, { method: 'DELETE' });
    }

    async getPlannerLog(limit = 50) {
        return this.request(`/planner/log?limit=${limit}`);
    }

    // ==================== Super Admin ====================

    async loginAsSuperAdmin(username, password) {
        const result = await this.request('/super-admin/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
            requiresAuth: false
        });
        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('superAdminToken', result.token);
            sessionStorage.setItem('authToken', result.token);
        }
        return result;
    }

    async getSuperAdminClubs() {
        return this.request('/super-admin/clubs');
    }

    // YouTube-login-klienten (fælles for serveren) — secret'en kommer aldrig tilbage
    async getSuperAdminYoutube() {
        return this.request('/super-admin/youtube');
    }

    async saveSuperAdminYoutube(clientId, clientSecret) {
        return this.request('/super-admin/youtube', {
            method: 'PUT',
            body: JSON.stringify({ clientId, clientSecret })
        });
    }

    async removeSuperAdminYoutube() {
        return this.request('/super-admin/youtube', { method: 'DELETE' });
    }

    // Login og mail (super-admin): nøgler til Google og Microsoft, SMTP og SMS
    async getSuperAdminNoegler() {
        return this.request('/super-admin/noegler');
    }

    async saveSuperAdminNoegler(gruppe, felter) {
        return this.request(`/super-admin/noegler/${gruppe}`, { method: 'PUT', body: JSON.stringify(felter) });
    }

    async removeSuperAdminNoegler(gruppe) {
        return this.request(`/super-admin/noegler/${gruppe}`, { method: 'DELETE' });
    }

    async sendSuperAdminTestmail(til) {
        // SMTP-serveren kan være længe om at svare (eller om ikke at svare)
        return this.request('/super-admin/noegler/mail/test', { method: 'POST', body: JSON.stringify({ til }), timeout: 45000 });
    }

    async sendSuperAdminTestSms(til) {
        return this.request('/super-admin/noegler/sms/test', { method: 'POST', body: JSON.stringify({ til }), timeout: 30000 });
    }

    async saveSuperAdminYoutubeKvote(graense) {
        return this.request('/super-admin/youtube/kvote', {
            method: 'PUT',
            body: JSON.stringify({ graense })
        });
    }

    // Placeringsudtræk (super-admin) — se docs/placeringer-udtraek.md
    async soegPlaceringKlub(q) {
        return this.request('/super-admin/placeringer/klubber?q=' + encodeURIComponent(q));
    }

    async startPlaceringer(data) {
        return this.request('/super-admin/placeringer/start', { method: 'POST', body: JSON.stringify(data) });
    }

    async getPlaceringJob(id) {
        return this.request('/super-admin/placeringer/job/' + encodeURIComponent(id));
    }

    async getPlaceringListe() {
        return this.request('/super-admin/placeringer/liste');
    }

    async getPlaceringData(id) {
        return this.request('/super-admin/placeringer/data/' + encodeURIComponent(id));
    }

    async sletPlacering(id) {
        return this.request('/super-admin/placeringer/fil/' + encodeURIComponent(id), { method: 'DELETE' });
    }

    async getServerHelbred(periode) {
        return this.request(`/super-admin/server-helbred?periode=${encodeURIComponent(periode)}`);
    }

    async getCspMeldinger() {
        return this.request('/super-admin/csp');
    }

    async rydCspMeldinger() {
        return this.request('/super-admin/csp', { method: 'DELETE' });
    }

    async saveSuperAdminHetzner(data) {
        return this.request('/super-admin/hetzner', {
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    async removeSuperAdminHetzner() {
        return this.request('/super-admin/hetzner', { method: 'DELETE' });
    }

    async createClub(name, subdomain) {
        return this.request('/super-admin/clubs', {
            method: 'POST',
            body: JSON.stringify({ name, subdomain }),
            timeout: 45000 // opretter og seeder en hel klub-database
        });
    }

    async toggleClub(id) {
        return this.request(`/super-admin/clubs/${id}/toggle`, {
            method: 'PUT'
        });
    }

    async getClubAdmins(clubId) {
        return this.request(`/super-admin/clubs/${clubId}/admins`);
    }

    // "Åbn klubbens admin": engangskode (60 s) til klubbens login-side
    async aabnKlubAdmin(clubId) {
        return this.request(`/super-admin/clubs/${clubId}/aabn`, { method: 'POST' });
    }

    // Ændringer af klubbens brugere (super-admin og siden Brugere)
    async getClubAdminLog(clubId) {
        return this.request(`/super-admin/clubs/${clubId}/admins/log`);
    }

    async createClubAdmin(clubId, username, password, email, pagePermissions = null) {
        return this.request(`/super-admin/clubs/${clubId}/admins`, {
            method: 'POST',
            body: JSON.stringify({ username, password, email, pagePermissions })
        });
    }

    async setClubAdminEmail(clubId, adminId, email) {
        return this.request(`/super-admin/clubs/${clubId}/admins/${adminId}/email`, {
            method: 'PUT',
            body: JSON.stringify({ email })
        });
    }

    async updateClubAdminPermissions(clubId, adminId, pagePermissions) {
        return this.request(`/super-admin/clubs/${clubId}/admins/${adminId}/permissions`, {
            method: 'PUT',
            body: JSON.stringify({ pagePermissions })
        });
    }

    async deleteClub(clubId, endeligt = false) {
        return this.request(`/super-admin/clubs/${clubId}${endeligt ? '?endeligt=1' : ''}`, { method: 'DELETE' });
    }

    async fortrydSletKlub(clubId) {
        return this.request(`/super-admin/clubs/${clubId}/fortryd-sletning`, { method: 'PUT' });
    }

    async deleteClubAdmin(clubId, adminId) {
        return this.request(`/super-admin/clubs/${clubId}/admins/${adminId}`, {
            method: 'DELETE'
        });
    }

    async setClubAdminPassword(clubId, adminId, password) {
        return this.request(`/super-admin/clubs/${clubId}/admins/${adminId}/password`, {
            method: 'PUT',
            body: JSON.stringify({ password })
        });
    }

    async changeSuperAdminPassword(currentPassword, newPassword) {
        const result = await this.request('/super-admin/change-password', {
            method: 'PUT',
            body: JSON.stringify({ currentPassword, newPassword })
        });
        // Backend udsteder et nyt token uden must-change — gem det, saa et evt.
        // tvunget skift ikke laaser resten af sessionen ude.
        if (result.token) {
            this.token = result.token;
            sessionStorage.setItem('superAdminToken', result.token);
            sessionStorage.setItem('authToken', result.token);
        }
        return result;
    }

    // ==================== Super Admin — Football Clubs ====================

    async getFootballClubs() {
        return this.request('/super-admin/football/clubs');
    }

    async createFootballClub(name, subdomain) {
        return this.request('/super-admin/football/clubs', {
            method: 'POST',
            body: JSON.stringify({ name, subdomain }),
            timeout: 45000 // opretter og seeder en hel klub-database
        });
    }

    async toggleFootballClub(id) {
        return this.request(`/super-admin/football/clubs/${id}/toggle`, {
            method: 'PUT'
        });
    }

    async deleteFootballClub(clubId) {
        return this.request(`/super-admin/football/clubs/${clubId}`, { method: 'DELETE' });
    }

    async getFootballClubAdmins(clubId) {
        return this.request(`/super-admin/football/clubs/${clubId}/admins`);
    }

    async createFootballClubAdmin(clubId, username, password, email) {
        return this.request(`/super-admin/football/clubs/${clubId}/admins`, {
            method: 'POST',
            body: JSON.stringify({ username, password, email })
        });
    }

    async deleteFootballClubAdmin(clubId, adminId) {
        return this.request(`/super-admin/football/clubs/${clubId}/admins/${adminId}`, {
            method: 'DELETE'
        });
    }

    async changeFootballClubAdminPassword(clubId, adminId, password) {
        return this.request(`/super-admin/football/clubs/${clubId}/admins/${adminId}/password`, {
            method: 'PUT',
            body: JSON.stringify({ password })
        });
    }

    // Super-admin: klubstyring til/fra for en klub, og hvilke dele
    async setClubKlubstyring(clubId, aktiv, dele) {
        return this.request(`/super-admin/clubs/${clubId}/klubstyring`, { method: 'PUT', body: JSON.stringify({ aktiv, dele }) });
    }

    // ==================== Medlemmer (klubstyring) ====================

    // → { idag, medlemmer, familier }
    async getMedlemmer() {
        return this.request('/medlemmer');
    }

    // Tallene til indberetningen på medlemstal.dk. aar: tomt = det år, der skal bruges nu
    async getMedlemstal(aar, medtag) {
        const p = new URLSearchParams({ ...(aar ? { aar } : {}), ...(medtag ? { medtag: '1' } : {}) });
        return this.request(`/medlemmer/medlemstal?${p}`);
    }

    async gemMedlem(id, medlem) {
        return this.request(id ? `/medlemmer/${id}` : '/medlemmer', { method: id ? 'PUT' : 'POST', body: JSON.stringify(medlem) });
    }

    async udmeldMedlem(id, udmeldt) {
        return this.request(`/medlemmer/${id}/udmeld`, { method: 'POST', body: JSON.stringify({ udmeldt }) });
    }

    async sletMedlem(id) {
        return this.request(`/medlemmer/${id}`, { method: 'DELETE' });
    }

    // Nej til billeder: hvem har valgt hvad, og et valg klubben skriver ind
    async getBilledvalg(id) {
        return this.request(`/medlemmer/${id}/billeder`);
    }

    async gemBilledvalg(id, valg, navn) {
        return this.request(`/medlemmer/${id}/billeder`, { method: 'POST', body: JSON.stringify({ valg, navn }) });
    }

    // Min side: slå et selvoprettet medlem sammen med klubbens eget, og fjern en persons adgang
    async slaaMedlemSammen(id, med) {
        return this.request(`/medlemmer/${id}/slaa-sammen`, { method: 'POST', body: JSON.stringify({ med }) });
    }

    async fjernMedlemLogin(id, familieId) {
        return this.request(`/medlemmer/logins/${id}/familier/${familieId}`, { method: 'DELETE' });
    }

    // ==================== Træningshold og fremmøde (klubstyring) ====================

    // → { idag, standard, fridage, maaStyre, hold }
    // kladder: også holdene i kladden til næste sæson (kun siden Træningshold)
    async getTraening(kladder = false) {
        return this.request(`/traening${kladder ? '?kladder=1' : ''}`);
    }

    // Næste sæson som kladde: kopiér hold, vis sæsonen for medlemmerne, slet kladden, flyt en tid på tavlen
    async opretNaesteSaeson(valg) {
        return this.request('/traening/naeste-saeson', { method: 'POST', body: JSON.stringify(valg) });
    }

    async visNaesteSaeson() {
        return this.request('/traening/naeste-saeson/vis', { method: 'POST' });
    }

    async sletNaesteSaeson() {
        return this.request('/traening/naeste-saeson', { method: 'DELETE' });
    }

    async flytTraeningstid(holdId, flyt) {
        return this.request(`/traening/hold/${holdId}/flyt`, { method: 'PUT', body: JSON.stringify(flyt) });
    }

    // Holdets side (js/holdside-admin.js): beskrivelse, billeder og trænerne
    async getHoldside(holdId) { return this.request(`/holdside/hold/${holdId}`); }
    async gemHoldside(holdId, beskrivelse) { return this.request(`/holdside/hold/${holdId}`, { method: 'PUT', body: JSON.stringify({ beskrivelse }) }); }
    async sletHoldbillede(id) { return this.request(`/holdside/billeder/${id}`, { method: 'DELETE' }); }
    async getTraenere() { return this.request('/holdside/traenere'); }
    async sletTraener(noegle) { return this.request(`/holdside/traener/${noegle}`, { method: 'DELETE' }); }
    async sendHoldbillede(holdId, fil) {
        const fd = new FormData();
        fd.append('billede', fil, 'billede.jpg');
        return this.sendFormular('POST', `/holdside/hold/${holdId}/billeder`, fd);
    }
    async gemTraener(noegle, fd) { return this.sendFormular('PUT', `/holdside/traener/${noegle}`, fd); }
    async sendFormular(method, sti, fd) {
        const svar = await fetch(API_BASE_URL + sti, { method, body: fd, headers: this.token ? { Authorization: `Bearer ${this.token}` } : {} });
        const data = await svar.json().catch(() => ({}));
        if (!svar.ok) throw new Error(data.error || (svar.status === 413 ? 'Filen fylder for meget' : `Fejl ${svar.status}`));
        return data;
    }

    async getTraeningMedlemmer() {
        return this.request('/traening/medlemmer');
    }

    async gemTraeningshold(id, hold) {
        return this.request(id ? `/traening/hold/${id}` : '/traening/hold', { method: id ? 'PUT' : 'POST', body: JSON.stringify(hold) });
    }

    async sletTraeningshold(id) {
        return this.request(`/traening/hold/${id}`, { method: 'DELETE' });
    }

    // → { status: 'plads' | 'venteliste' }
    async saetPaaHold(holdId, medlemId) {
        return this.request(`/traening/hold/${holdId}/spillere`, { method: 'POST', body: JSON.stringify({ medlem_id: medlemId }) });
    }

    async saetHoldStatus(holdId, medlemId, status) {
        return this.request(`/traening/hold/${holdId}/spillere/${medlemId}`, { method: 'PUT', body: JSON.stringify({ status }) });
    }

    async tagAfHold(holdId, medlemId) {
        return this.request(`/traening/hold/${holdId}/spillere/${medlemId}`, { method: 'DELETE' });
    }

    async gemHaller(haller, omdoebt) {
        return this.request('/traening/haller', { method: 'PUT', body: JSON.stringify({ haller, omdoebt }) });
    }

    async gemFridage(fridage) {
        return this.request('/traening/fridage', { method: 'PUT', body: JSON.stringify({ fridage }) });
    }

    async getFremmoede(holdId, dato) {
        return this.request(`/traening/hold/${holdId}/fremmoede${dato ? `?dato=${dato}` : ''}`);
    }

    async saetFremmoede(holdId, dato, medlemId, moedt) {
        return this.request(`/traening/hold/${holdId}/fremmoede`, { method: 'PUT', body: JSON.stringify({ dato, medlem_id: medlemId, moedt }) });
    }

    // ==================== Betaling (klubstyring) ====================

    // → { mobilepay, mail, krav, sum }
    async getBetaling() {
        return this.request('/betaling');
    }

    // Dagen, sæsonens kontingent senest skal betales ('' fjerner den)
    async gemBetalingsdato(saeson, dato) {
        return this.request('/betaling/dato', { method: 'PUT', body: JSON.stringify({ saeson, dato }) });
    }

    async gemMobilepayNummer(nummer) {
        return this.request('/betaling/mobilepay', { method: 'PUT', body: JSON.stringify({ nummer }) });
    }

    async markerBetalt(kravId, dato, maade) {
        return this.request(`/betaling/krav/${kravId}/betalt`, { method: 'POST', body: JSON.stringify({ dato, maade }) });
    }

    // Pengene ind i perioden → { konti, poster }
    async getRegnskab(fra, til) {
        return this.request(`/betaling/regnskab?fra=${fra}&til=${til}`);
    }

    async gemRegnskabKonti(konti) {
        return this.request('/betaling/konti', { method: 'PUT', body: JSON.stringify(konti) });
    }

    async fortrydBetalt(kravId) {
        return this.request(`/betaling/krav/${kravId}/betalt`, { method: 'DELETE' });
    }

    async sletBetalingskrav(kravId) {
        return this.request(`/betaling/krav/${kravId}`, { method: 'DELETE' });
    }

    // Aflys én træning: de næste træninger, og hvem der får besked
    async getAflysning(holdId) {
        return this.request(`/aflysning/hold/${holdId}`);
    }

    // → { mail, sendt, fejlet, uden }. Mailene sendes, før serveren svarer: længere tid end normalt
    async aflysTraening(holdId, dato, besked) {
        return this.request(`/aflysning/hold/${holdId}`, { method: 'POST', body: JSON.stringify({ dato, besked }), timeout: 60000 });
    }

    async fortrydAflysning(holdId, dato) {
        return this.request(`/aflysning/hold/${holdId}/${dato}`, { method: 'DELETE', timeout: 60000 });
    }

    // ==================== Børneattester (klubstyring) ====================

    // → { adgang, antal } — til menuen
    async getBoerneattestStatus() {
        return this.request('/boerneattester/status', { timeout: 10000 }, 1);
    }

    async getBoerneattester() {
        return this.request('/boerneattester');
    }

    async saetBoerneattestForny(aar) {
        return this.request('/boerneattester/forny', { method: 'PUT', body: JSON.stringify({ aar }) });
    }

    async gemBoerneattest(brugerId, { indhentet, skal }) {
        return this.request(`/boerneattester/bruger/${brugerId}`, { method: 'PUT', body: JSON.stringify({ indhentet, skal }) });
    }

    // Personer uden bruger. id = null: en ny
    async gemBoerneattestPerson(id, person) {
        return this.request(`/boerneattester/personer${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(person) });
    }

    async sletBoerneattestPerson(id) {
        return this.request(`/boerneattester/personer/${id}`, { method: 'DELETE' });
    }

    // Hvem må se børneattester (siden Brugere)
    async saetBoerneattestUdpegede(brugere) {
        return this.request('/club-admin/users/boerneattester', { method: 'PUT', body: JSON.stringify({ brugere }) });
    }

    // ==================== Dokumenter (klubstyring) ====================

    async getDokumenter() { return this.request('/dokumenter'); }
    async getDokumentFiler(udvalg) { return this.request(`/dokumenter/i/${udvalg}`); }
    async getDokument(id) { return this.request(`/dokumenter/filer/${id}`); }
    async gemDokument(id, fil) { return this.request(`/dokumenter/filer/${id}`, { method: 'PUT', body: JSON.stringify(fil) }); }
    async sletDokument(id) { return this.request(`/dokumenter/filer/${id}`, { method: 'DELETE' }); }
    async hentDokumentTilbage(id) { return this.request(`/dokumenter/filer/${id}/hent-tilbage`, { method: 'POST' }); }
    async toemDokumentPapirkurv(udvalg) { return this.request(`/dokumenter/i/${udvalg}/papirkurv`, { method: 'DELETE' }); }
    async opretDokumentMappe(udvalg, mappe) { return this.request(`/dokumenter/i/${udvalg}/mapper`, { method: 'POST', body: JSON.stringify(mappe) }); }
    async gemDokumentMappe(id, mappe) { return this.request(`/dokumenter/mapper/${id}`, { method: 'PUT', body: JSON.stringify(mappe) }); }
    async sletDokumentMappe(id) { return this.request(`/dokumenter/mapper/${id}`, { method: 'DELETE' }); }
    async hentDokumentMappeTilbage(id) { return this.request(`/dokumenter/mapper/${id}/hent-tilbage`, { method: 'POST' }); }
    // Flere på én gang. valgte: { filer: [id], mapper: [id] }
    async sletDokumenter(udvalg, valgte) { return this.request(`/dokumenter/i/${udvalg}/slet`, { method: 'POST', body: JSON.stringify(valgte) }); }
    async flytDokumenter(udvalg, valgte, til) { return this.request(`/dokumenter/i/${udvalg}/flyt`, { method: 'POST', body: JSON.stringify({ ...valgte, til }) }); }
    async hentDokumenter(udvalg, valgte) { return this.hentBlob(`/dokumenter/i/${udvalg}/hent`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(valgte) }); }
    async tilfoejDokumentLink(udvalg, link) { return this.request(`/dokumenter/i/${udvalg}/links`, { method: 'POST', body: JSON.stringify(link) }); }
    async sendDokumentBesked(udvalg, antal) { return this.request(`/dokumenter/i/${udvalg}/besked`, { method: 'POST', body: JSON.stringify({ antal }), timeout: 60000 }); }
    // Navnet i sit eget felt, før filen: i filens eget navn går æ, ø og å tabt
    async sendDokument(udvalg, fil, mappe) {
        const fd = new FormData();
        fd.append('filnavn', fil.name);
        fd.append('mappe', mappe);
        fd.append('fil', fil, 'fil');
        return this.sendFormular('POST', `/dokumenter/i/${udvalg}/filer`, fd);
    }
    async sendDokumentUdgave(id, fil) {
        const fd = new FormData();
        fd.append('filnavn', fil.name);
        fd.append('fil', fil, 'fil');
        return this.sendFormular('POST', `/dokumenter/filer/${id}/udgaver`, fd);
    }
    // En video sendes i bidder. Ryger forbindelsen, fortsætter den, hvor den slap. fremgang(0-1)
    async sendDokumentVideo(udvalg, fil, mappe, fremgang = () => {}) {
        const { id, bid } = await this.request(`/dokumenter/i/${udvalg}/video`, { method: 'POST', body: JSON.stringify({ filnavn: fil.name, bytes: fil.size, mappe }) });
        let sendt = 0, fejlet = 0;
        while (sendt < fil.size) {
            let svar = null, r = {};
            try {
                svar = await fetch(`${API_BASE_URL}/dokumenter/video/${id}/${sendt}`, { method: 'PUT', body: fil.slice(sendt, sendt + bid), headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${this.token}` } });
                r = await svar.json().catch(() => ({}));
            } catch { /* ingen forbindelse */ }
            if (svar && Number.isInteger(r.modtaget) && r.modtaget !== sendt) { sendt = r.modtaget; fejlet = 0; fremgang(sendt / fil.size); continue; }
            if (svar && svar.status < 500 && ![400, 408, 409, 429].includes(svar.status)) throw new Error(r.error || `Fejl ${svar.status}`);
            if (++fejlet > 10) throw new Error(r.error || 'Der er ingen forbindelse. Prøv igen, når nettet er bedre');
            await new Promise(ok => setTimeout(ok, Math.min(1000 * 2 ** (fejlet - 1), 15000)));
        }
        return this.request(`/dokumenter/video/${id}/slut`, { method: 'POST' });
    }
    // Adressen til afspilleren: gælder kun den ene video, og kun nogle timer
    async getDokumentVideo(id, udgave) { return `${API_BASE_URL}${(await this.request(`/dokumenter/filer/${id}/udgaver/${udgave}/afspil`)).adresse}`; }
    // somPdf: Word, Excel og PowerPoint lavet om til PDF
    async hentDokumentUdgave(id, udgave, somPdf = false) {
        return this.hentBlob(`/dokumenter/filer/${id}/udgaver/${udgave}${somPdf ? '/pdf' : ''}`);
    }
    async hentBlob(sti, { headers, ...valg } = {}) {
        const svar = await fetch(`${API_BASE_URL}${sti}`, { ...valg, headers: { ...headers, Authorization: `Bearer ${this.token}` } });
        if (!svar.ok) throw new Error((await svar.json().catch(() => ({}))).error || `Fejl ${svar.status}`);
        return svar.blob();
    }

    // Udvalgene, og hvem der er med: for den, der styrer brugerne
    async getUdvalg() { return this.request('/dokumenter/udvalg'); }
    async gemUdvalg(id, navn) { return this.request(`/dokumenter/udvalg${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify({ navn }) }); }
    async sletUdvalg(id) { return this.request(`/dokumenter/udvalg/${id}`, { method: 'DELETE' }); }
    async saetUdvalgMedlem(id, medlemId, til) { return this.request(`/dokumenter/udvalg/${id}/medlem/${medlemId}`, { method: 'PUT', body: JSON.stringify({ til }) }); }

    async markerTilbagebetalt(kravId) {
        return this.request(`/betaling/krav/${kravId}/tilbage`, { method: 'POST' });
    }

    async fortrydTilbagebetalt(kravId) {
        return this.request(`/betaling/krav/${kravId}/tilbage`, { method: 'DELETE' });
    }

    // ==================== Arrangementer (klubstyring) ====================

    // → { idag, medBetaling, mail, svarTil, arrangementer }
    async getArrangementer() {
        return this.request('/arrangementer');
    }

    async getArrangementMedlemmer() {
        return this.request('/arrangementer/medlemmer');
    }

    async gemArrangement(id, arrangement) {
        return this.request(id ? `/arrangementer/${id}` : '/arrangementer', { method: id ? 'PUT' : 'POST', body: JSON.stringify(arrangement) });
    }

    async aflysArrangement(id) {
        return this.request(`/arrangementer/${id}/aflys`, { method: 'POST' });
    }

    async sletArrangement(id) {
        return this.request(`/arrangementer/${id}`, { method: 'DELETE' });
    }

    // → { status: 'plads' | 'venteliste' }
    async tilfoejDeltager(id, medlemId) {
        return this.request(`/arrangementer/${id}/deltagere`, { method: 'POST', body: JSON.stringify({ medlem_id: medlemId }) });
    }

    // aendring: { status: 'plads' } eller { raekker, svar }
    async retDeltager(id, medlemId, aendring) {
        return this.request(`/arrangementer/${id}/deltagere/${medlemId}`, { method: 'PUT', body: JSON.stringify(aendring) });
    }

    async sletDeltager(id, medlemId) {
        return this.request(`/arrangementer/${id}/deltagere/${medlemId}`, { method: 'DELETE' });
    }

    // → { sendt, fejlet, uden }
    async sendArrangementMail(id, mail) {
        return this.request(`/arrangementer/${id}/mail`, { method: 'POST', timeout: 55000, body: JSON.stringify(mail) }, 0);
    }

    // Fordeling af spillere til næste sæson (backend/routes/fordeling.js)
    async getFordeling() {
        return this.request('/fordeling');
    }

    // valg: { placeringer: [{ medlem_id, fra_hold_id, hold_id | null, fjern }] } eller { forslag: true }
    // Et hold mere i næste sæson til en spiller: { medlem_id, hold_id } eller med fjern: true
    async gemEkstraHold(valg) {
        return this.request('/fordeling/ekstra', { method: 'PUT', body: JSON.stringify(valg) });
    }

    async gemFordeling(valg) {
        return this.request('/fordeling', { method: 'PUT', body: JSON.stringify(valg) });
    }

    // Dagen, hvor næste sæsons hold åbner for alle. dato tom = ingen åbning. hold: [{ id, form }]
    async gemAabning(dato, hold) {
        return this.request('/fordeling/aabning', { method: 'PUT', body: JSON.stringify({ dato, hold }) });
    }

    // Udmeldelse ved sæsonens slut: { uafklarede: true } eller { medlem_id, fortryd: true }
    async udmeldFordeling(valg) {
        return this.request('/fordeling/udmeld', { method: 'PUT', body: JSON.stringify(valg) });
    }

    async sendFordeling(hold, frist) {
        return this.request('/fordeling/send', { method: 'POST', timeout: 55000, body: JSON.stringify({ hold, frist }) }, 0);
    }

    // Tilbud om plads og forespørgsler (backend/routes/tilbud.js)
    async getTilbud() {
        return this.request('/tilbud');
    }

    async getTilbudHold(hvem) {
        return this.request(`/tilbud/hold?${hvem.medlem_id ? `medlem_id=${hvem.medlem_id}` : `forespoergsel_id=${hvem.forespoergsel_id}`}`);
    }

    async givTilbud(tilbud) {
        return this.request('/tilbud', { method: 'POST', body: JSON.stringify(tilbud) });
    }

    async tilbudHandling(id, hvad, body = {}) {
        return this.request(`/tilbud/${id}/${hvad}`, { method: 'POST', body: JSON.stringify(body) });
    }

    async lukForespoergsel(id) {
        return this.request(`/tilbud/forespoergsler/${id}/luk`, { method: 'POST' });
    }

    async getHoldMail(holdId, venteliste) {
        return this.request(`/traening/hold/${holdId}/mail${venteliste ? '?venteliste=1' : ''}`);
    }

    // → { sendt, fejlet, uden }
    async sendHoldMail(holdId, mail) {
        return this.request(`/traening/hold/${holdId}/mail`, { method: 'POST', timeout: 55000, body: JSON.stringify(mail) }, 0);
    }

    // Kobling til spillerne på badmintonplayer.dk → { koblet, tvivl, flere }
    async findBpSpillere() {
        return this.request('/medlemmer/bp/find', { method: 'POST' }, 0);
    }

    async saetBpSpiller(medlemId, spillerId) {
        return this.request(`/medlemmer/${medlemId}/bp`, { method: 'PUT', body: JSON.stringify({ spiller_id: spillerId }) });
    }

    // → { sendt, uden }
    async sendRykker(medlemmer) {
        return this.request('/betaling/rykker', { method: 'POST', timeout: 55000, body: JSON.stringify({ medlemmer }) });
    }

    // gem: false → kun et overblik over, hvad filen giver
    async importerMedlemmer(kolonner, raekker, gem, indmeldtNr) {
        return this.request('/medlemmer/import', { method: 'POST', body: JSON.stringify({ kolonner, raekker, gem, indmeldtNr }) }, 0);
    }

    // ==================== Mode ====================

    async getMode() {
        return this.request('/mode', { requiresAuth: false });
    }
}

// Create and export singleton instance
window.BadmintonAPI = new BadmintonAPI();
