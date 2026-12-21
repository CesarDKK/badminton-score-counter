# Backendens API

Overblik over adresserne under `/api` og hvem der må kalde dem. Det er appens
egne sider, der bruger dem; kun integrationen til badmintonplanner.dk er tænkt
til andre systemer og har sit eget dokument
([badmintonplanner-api.md](badmintonplanner-api.md)).

Koden er facit: hver rute har en kommentar i `backend/routes/`.

## Adgang

Backenden kender forskel på, hvor kaldet kommer fra (`backend/middleware/tenant.js`):

| Adgang | Hvornår | Database |
|---|---|---|
| `direct` | IP-adresse, `localhost` og `app.<APP_DOMAIN>` | `badminton_counter` (lokal/demo) |
| `club` | `<klub>.<APP_DOMAIN>` | klubbens egen database |
| `admin` | `admin.<APP_DOMAIN>` | `badminton_master` (super-admin) |

`GET /api/mode` svarer med adgangen: `{ "mode": "club", "qrCounter": true }`.

I tabellerne herunder betyder:

- **Åben** — ingen login.
- **Adgangslink** — på en klub kræves et gyldigt adgangslink, en QR-session eller
  et admin-login (`Authorization: Bearer <token>`). I `direct` er kaldet åbent.
  En tablet eller telefon må kun røre sin egen bane.
- **Admin: side** — admin-login, og brugeren skal have rettigheden til siden
  (`backend/config/klubBrugere.js`).

## Login

| Kald | Adgang | Hvad |
|---|---|---|
| `POST /api/auth/login` | Åben | Login på den lokale/demo-databasen. Body `{ "password" }`, svar `{ "token" }` |
| `POST /api/club-admin/login` | Åben | Klubbens brugere logger ind med brugernavn eller mail og adgangskode |
| `POST /api/super-admin/login` | Åben | Super-admin (kun på `admin.<APP_DOMAIN>`) |
| `POST /api/session/forny` | Login | Forlænger sessionen, mens admin er i brug |
| `GET /api/device-tokens/validate/:token` | Åben | Bytter et adgangslink (`/t/<kode>`) til en enheds-session |

Login har loft over antal forsøg, se [README → Sikkerhed](../README.md#sikkerhed).

## Baner og stilling

| Kald | Adgang | Hvad |
|---|---|---|
| `GET /api/courts`, `GET /api/courts/:id` | Åben | Banerne og deres opsætning |
| `PUT /api/courts/:id` | Adgangslink | Body `{ "isActive": bool, "isDoubles": bool, "gameMode": "15" \| "21" }` — alle felter er valgfri |
| `PUT /api/courts/:id/u9` | Admin | Del banen i A og B til U9, eller gør den hel |
| `GET /api/game-states/batch/all` | Åben | Alle baners stilling i ét kald (TV, oversigt og admin) |
| `GET /api/game-states/:courtId` | Åben | Én banes stilling |
| `GET /api/game-states/events/stream` | Åben | Live-strøm (Server-Sent Events). Sender `{ courtId, type }` ved hver ændring; klienten henter selv den nye stilling. `?court=3` eller `?court=3,103` filtrerer |
| `PUT /api/game-states/:courtId` | Adgangslink | Gemmer stillingen. `expectedVersion` (fra `version` i GET-svaret) beskytter mod, at to enheder skriver oven i hinanden (409). `?skipAutoActive=true` gør ikke banen aktiv |
| `POST /api/game-states/:courtId/taeller` | Adgangslink | Tællerens livstegn, eller `"handling": "overtag"` |
| `POST /api/game-states/:courtId/result` | Adgangslink | Indtast resultatet i stedet for at tælle: `{ "sets": [[15,7],[15,12]], "winner": 1, "walkover": false }` |
| `DELETE /api/game-states/:courtId` | Adgangslink | Ryd banen |

`:id` og `:courtId` er banens nummer, ikke databasens id.

## Kamphistorik

| Kald | Adgang | Hvad |
|---|---|---|
| `GET /api/match-history/:courtId` | Admin: Kamphistorik | Banens seneste kampe. `limit` (standard 10, højst 1000) |
| `GET /api/match-history/all` | Admin: Kamphistorik | Side for side: `limit` (standard 30), `offset` |
| `GET /api/match-history/export.csv` | Admin: Kamphistorik | Hele historikken til Excel. Findes også under `team-matches` og `tournaments` |
| `POST /api/match-history` | Adgangslink | `{ "courtId", "winnerName", "loserName", "gamesWon", "duration", "setScores" }`. Valgfrit: `klientId` (samme id giver kun én række, så kaldet kan gentages) og `alderSek` (hvor længe siden kampen sluttede, når den har ventet på nettet) |
| `PUT` / `DELETE /api/match-history/:id` | Admin: Kamphistorik | Ret eller slet én kamp |

## Sponsorer

| Kald | Adgang | Hvad |
|---|---|---|
| `GET /api/sponsors/images` | Åben | Aktive billeder. `type=slideshow\|court`, `includeInactive=true` viser alle |
| `GET /api/sponsors/settings` | Åben | Varighederne |
| `PUT /api/sponsors/settings` | Admin: Sponsorer | `{ "slideDuration", "bannerDuration" }`, 3–120 sekunder |
| `POST /api/sponsors/upload` | Admin: Sponsorer | `multipart/form-data`: `images` (højst 10 filer à 10 MB) og `type`. JPG, PNG, GIF eller WebP, kontrolleret på filens indhold |
| `PUT /api/sponsors/:id/active` | Admin: Sponsorer | `{ "isActive": bool }`. Et udløbet billede kan ikke slås til |
| `PUT /api/sponsors/:id/expiration` | Admin: Sponsorer | `{ "expirationDate": "ISO-8601" \| null }`, højst 5 år frem |
| `PUT /api/sponsors/:id/courts` | Admin: Sponsorer | `{ "courts": [1,2], "scope": "alle" \| "valgte" }`, kun bane-bannere |
| `DELETE /api/sponsors/:id` | Admin: Sponsorer | Slet billedet |

Slideshow-billeder skaleres ned til højst 1920×1080. Bane-bannere beskæres til
1920×216. Billedets rotation (EXIF) rettes automatisk.

## Resten af API'et

| Adresse | Fil i `backend/routes/` | Hvad |
|---|---|---|
| `/api/settings` | `settings.js` | Antal baner, turneringstilstand, standard-spilform, tema og adgangskode |
| `/api/device-tokens` | `deviceTokens.js` | Adgangslinks til tablets og TV'er |
| `/api/qr-code` | `matchSessionTokens.js` | QR-koden på TV'et (tæl med telefonen) |
| `/api/ur` | `urTaeller.js` | Tæl fra uret (Apple Watch) |
| `/api/screens` | `screens.js` | Skærmenes livstegn, hændelser, fejllog og opdatering |
| `/api/livestream` | `livestream.js` | Livestream til YouTube og klubbens live-side |
| `/api/team-matches` | `teamMatches.js` | Holdkampe og delkampe |
| `/api/tournaments` | `tournaments.js` | Turneringer, kø pr. bane og program. `PUT /api/tournaments/skaerme` slår turneringstilstand og QR-kode til og fra |
| `/api/import` | `importHoldkamp.js`, `importTournament.js` | Hent holdkampe fra badmintonplayer.dk og turneringer fra Tournament Software |
| `/api/bp-livescore` | `bpLivescore.js` | Send livescore og resultater til badmintonplayer.dk |
| `/api/hold` | `hold.js` | Holdleder: opstillinger, kalender, afbud og holddannelse |
| `/api/player-clubs`, `/api/player-logos` | `playerClubs.js`, `playerLogos.js` | Turneringsspillernes klubber og logoer (klubber uden login: kun dem, der spiller nu) |
| `/api/logos` | `logos.js` | Det fælles klub-logo-bibliotek |
| `/api/club-admin/users` | `klubBrugere.js` | Klubbens egne brugere |
| `/api/backup` | `backup.js` | Hent og gendan klubbens data (kræver adgang til alle sider) |
| `/api/planner` | `plannerAdmin.js` | API-nøgler og tidsrum til badmintonplanner.dk |
| `/api/integrations` | `plannerIntegration.js` | Kald fra badmintonplanner.dk, se [badmintonplanner-api.md](badmintonplanner-api.md) |
| `/api/super-admin` | `superAdmin.js`, `superPlaceringer.js` | Klubber, logoer, YouTube, serverens helbred og placeringsudtræk |

## Helbred

| Kald | Hvor | Svar |
|---|---|---|
| `GET /health` | Kun på serveren (`127.0.0.1:3000`) | 200, når databasen svarer, migrationerne er kørt, og baggrundsjobbene er startet; ellers 503 |
| `GET /api/health` | Offentligt gennem nginx | 200 eller 503, til overvågning udefra |
