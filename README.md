# Badmintonapp

[![Tests](https://github.com/CesarDKK/badminton-score-counter/actions/workflows/tests.yml/badge.svg)](https://github.com/CesarDKK/badminton-score-counter/actions/workflows/tests.yml)

**Version 2.6.0** · [Hvad er nyt?](CHANGELOG.md) · [Installation](INSTALL.md)

Pointtælling til badmintonklubber: tæl på en tablet, en telefon eller et Apple
Watch, og vis stillingen på TV'et i hallen, på oversigten og i en livestream —
alt sammen i realtid. Holdkampe og turneringer hentes ind fra
badmintonplayer.dk og Tournament Software.

Appen kan køre på én PC i hallen eller på en server med mange klubber, hvor hver
klub har sin egen adresse og sin egen database.

## Indhold

- [Hvad appen kan](#hvad-appen-kan)
- [Kom i gang](#kom-i-gang)
- [Siderne](#siderne)
- [Android-appen](#android-appen)
- [TV-skærme i hallen](#tv-skærme-i-hallen)
- [Arkitektur](#arkitektur)
- [Miljøvariabler](#miljøvariabler)
- [Data og backup](#data-og-backup)
- [Opdatering](#opdatering)
- [Tests](#tests)
- [Udvikling](#udvikling)
- [Sikkerhed](#sikkerhed)
- [Fejlfinding](#fejlfinding)
- [Mere dokumentation](#mere-dokumentation)

## Hvad appen kan

| Område | Kort fortalt |
|---|---|
| **Tælleren** | 15/21 (standard) eller 21/30, single og double, pauser, sideskift, golden set og Fortryd. Reglerne følger Badminton Danmark |
| **Tæl med det, du har** | Tablet ved banen, egen telefon via QR-koden på TV'et, eller Apple Watch med ur-kode. Kun én enhed tæller ad gangen |
| **TV og oversigt** | Stillingen pr. bane i fuld skærm, kampstatus for hele hallen, klublogoer og sponsorer |
| **Holdkamp** | Holdsedlen hentes fra badmintonplayer.dk, flere holdkampe samtidig, alle ungdomsformater og livescore tilbage til badmintonplayer.dk |
| **Turnering** | Import fra Tournament Software, kontrolcenter med kø pr. bane og program til spillernes telefoner |
| **Livestream** | Bane til YouTube fra et USB- eller netværkskamera med scoreboard i billedet |
| **U9** | En bane delt i to halvbaner med hver sin kamp |
| **Holdleder** | Holdopstilling med point og regeltjek, afbud, kalender og link til forældre |
| **Klubbens admin** | Egne brugere med side-rettigheder, adgangslinks, temaer, sponsorer, kamphistorik, backup og nyheder |
| **Super-admin** | Klubber, logo-bibliotek, skærmenes hændelser, YouTube-kvote og serverens helbred |

Ved siden af ligger tidsplanlæggeren [planner.badmintonapp.dk](planner/README.md),
klubstatistikken [statistik.badmintonapp.dk](docs/statistik-site.md) og
footballapp.dk til fodboldturneringer.

## Kom i gang

Kræver Git og Docker med Compose v2 (`docker compose`). Trin for trin, også til
Windows: **[INSTALL.md](INSTALL.md)**.

```bash
git clone https://github.com/CesarDKK/badminton-score-counter.git
cd badminton-score-counter
./deploy.sh
```

`deploy.sh` opretter selv `.env` med stærke hemmeligheder, bygger og starter alle
tjenester og venter på, at backenden svarer sundt. Åbn derefter
<http://localhost:8080> (eller port 80).

Første gang:

1. Log ind under **Admin** med standardkoden `admin123`.
2. **Skift koden med det samme** under *Indstillinger → Sikkerhed*.
3. Sæt antal baner under *Indstillinger → Banestyring* (op til 20).
4. Vælg en bane på forsiden, og begynd at tælle.

Klubber på egne adresser (`klub.<APP_DOMAIN>`) oprettes i super-admin på
`admin.<APP_DOMAIN>`. Første login er `superadmin` / `superadmin123`, og koden
skal skiftes ved første login.

## Siderne

| Side | Adresse | Hvem |
|---|---|---|
| Forside | `/` | Vælg bane, TV eller oversigt |
| Tælleren | `/court-v3.html?id=1` | Den, der tæller på bane 1 |
| TV | `/tv-v3.html?id=1` | TV-skærmen ved bane 1 |
| Oversigt | `/oversigt.html` | Skærm i caféen, tilskuere og spillere |
| Tæl fra uret | `/ur.html` | Apple Watch |
| Live | `/live` | Klubbens livestreams |
| Admin | `/admin.html` | Klubbens brugere |
| Holdleder | `/hold/` | Klubbens holdledere |
| Super-admin | `admin.<APP_DOMAIN>` | Den, der driver serveren |

På en klubs adresse får tablets og TV'er adgang med et **adgangslink**
(`/t/<kode>`) fra *Admin → Tablets og TV*. Linket kan senere peges om til en anden
bane uden at røre skærmen. Kører appen lokalt uden klubber, kræver tælling ingen
login.

**Turneringstilstand** (*Admin → Indstillinger*) skjuler de knapper på tælleren,
der kan ændre banen ved et uheld, fx "Ryd banen" og "Skift til double". Den slås
til og fra af sig selv sammen med en turnering (valgfrit ved oprettelsen), på dagen
for første kamp, og kan ændres undervejs på *Turnering*. Koden: `backend/config/turneringSkaerme.js`.

## Android-appen

Viser tælleren i fuld skærm på en tablet ved banen. Skærmen holdes tændt, til den
ikke er rørt i 10 minutter, og appen kommer selv igen, når nettet er tilbage.

- **Hent den** på tabletten under *Admin → Indstillinger → Tablet-app*, og indtast
  banens adgangslink. Nye versioner installeres oven i den gamle.
- **Kiosktilstand** låser tabletten til tælleren: [android-app/KIOSK.md](android-app/KIOSK.md).
- **Byg den selv:** [android-app/BUILD.md](android-app/BUILD.md) (scriptet klarer
  det på Windows) eller [ANDROID_BUILD_GUIDE.md](ANDROID_BUILD_GUIDE.md)
  (Android Studio og kommandolinje).

`android-app\build-apk.ps1 -Release` lægger også den signerede APK i
`frontend/downloads/` sammen med `badminton-app.json` (version, dato, størrelse og
sha256). Commit begge filer og deploy, så kan den hentes i appen. Udgiv aldrig et
debug-build: opdateringer virker kun, når alle versioner er signeret med samme
nøgle.

## TV-skærme i hallen

En almindelig PC eller en Raspberry Pi 3, 4 eller 5 bliver til TV-skærm med et
færdigt billede på en USB-nøgle eller et SD-kort. Skærmen starter direkte på banens
side, slukker om natten og opdaterer sig selv. PC'en kan også sende banen til
YouTube fra et kamera.

Klubben henter billedet og vejledningen under *Admin → Indstillinger → TV-skærme*.
Alle detaljer, også til udviklere: **[kiosk/README.md](kiosk/README.md)**.

## Arkitektur

### Tjenester (docker-compose.yml)

| Tjeneste (container) | Hvad | Port |
|---|---|---|
| `mysql` (badminton-mysql) | MySQL 8.4: standarddatabasen `badminton_counter`, `badminton_master`, én database pr. klub og `football_tournament` | `127.0.0.1:3306` |
| `backend` (badminton-backend) | Node 26 + Express: API, uploads, baggrundsjob og migrationer ved opstart | `127.0.0.1:3000` |
| `frontend` (badminton-frontend) | nginx: alle statiske sider og proxy til backenderne | `80`, `8080` |
| `football-db-init` | Engangsjob: opretter football-databasen og -brugeren og stopper | — |
| `football-backend`, `football-frontend` | footballapp.dk, Node 26 + nginx | kun internt |
| `stats-backend` (badminton-stats) | Klubstatistik, kampdata til Holdleder og placeringsudtræk, Node 26 | kun internt |
| `planner-solver` | Planner-løseren, Python 3.12 + OR-Tools CP-SAT | kun internt |
| `office-visning` (badminton-office) | LibreOffice: laver Office-filer i Dokumenter om til PDF til visning. Intet internet, højst 512 MB | kun backenden |
| `video-visning` (badminton-video) | ffmpeg: gør videoer i Dokumenter mindre, én ad gangen. Intet internet, højst 640 MB | kun backenden |
| `backup` (badminton-backup) | Fuld backup af alle databaser og uploads én gang i døgnet | — |

Udefra går alt gennem nginx. Helbred: `GET /health` på backenden (bruges af Docker
og `deploy.sh`) og den offentlige `GET /api/health` (200/503, til overvågning).

### Realtid

Tælleren gemmer hvert point med det samme. Backenden sender et signal til TV,
oversigt og admin (Server-Sent Events), og de henter selv den nye stilling. Falder
forbindelsen ud, slår siderne op i stedet, til den er tilbage.

### Klubber

Adressen bestemmer databasen: `klub.<APP_DOMAIN>` bruger klubbens egen database,
mens IP-adresse, `localhost` og `app.<APP_DOMAIN>` bruger standarddatabasen.
Klubberne står i `badminton_master`.

### Baggrundsjob

Backenden kører sine faste job med `node-cron` (`backend/scheduler.js`):

| Hvornår | Hvad |
|---|---|
| Hvert 10. sekund | Holdsedler, der snart frigives på badmintonplayer.dk |
| Hvert minut | Frigiver forladte baner, gør U9-baner hele igen, lukker badmintonplanner-tidsrum og holder øje med livestreams |
| Hvert 2. minut | Opdaterer turneringer fra Tournament Software |
| Hver time | Slår udløbne sponsorbilleder fra |
| Midnat | Nulstiller banerne (dansk tid) |
| Om natten | Oprydning i gamle data |
| Mandag kl. 02:00 | Backup af hver klub |

### Databasen

Skemaet står i `backend/init.sql` (én database pr. klub) og
`backend/init.master.sql` (fælles). De vigtigste tabeller:

| Tabeller | Indhold |
|---|---|
| `settings`, `courts`, `game_states` | Indstillinger, baner og den aktuelle stilling pr. bane |
| `match_history`, `last_finished_matches` | Spillede kampe |
| `team_matches`, `team_match_games`, `holdkamp_watchers` | Holdkampe, delkampe og overvågede holdsedler |
| `tournaments`, `tournament_matches`, `tournament_player_clubs` | Turneringer |
| `sponsor_images`, `sponsor_image_courts`, `sponsor_settings` | Sponsorer |
| `device_tokens`, `club_admins`, `club_admin_log` | Adgangslinks, klubbens brugere og loggen over ændringer |
| `court_streams`, `livestream_youtube`, `yt_udsendelser` | Livestream |
| `hold_*` | Holdleder: opstillinger, afbud, kalenderlinks og holddannelse |
| `planner_*` | badmintonplanner.dk: nøgler, runder og resultater |
| `clubs`, `super_admins`, `club_logos`, `skaerm_haendelser` (master) | Klubber, super-admins, logo-bibliotek og skærmhændelser |

API'et er beskrevet i **[docs/api.md](docs/api.md)**.

## Miljøvariabler

Hemmelighederne står i `.env`, som ikke er i git. `deploy.sh` opretter og udfylder
den med `scripts/ensure-env.sh`: værdier, der står der, røres aldrig. Mangler de på
en kørende installation, hentes de fra containerne; på en frisk installation
genereres de. Skabelonen er `.env.example`.

**Påkrævet** (compose stopper med en besked, hvis én mangler):

| Variabel | Bruges til |
|---|---|
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` | Databasen |
| `JWT_SECRET` | Login — og nøglen til de krypterede hemmeligheder i databasen. Skift den aldrig i hånden |
| `FOOTBALL_DB_PASSWORD`, `FOOTBALL_JWT_SECRET` | Football-modulet |
| `STATS_INTERN_NOEGLE` | Låsen mellem hoved-appen og statistiktjenesten |

**Valgfri:**

| Variabel | Standard | Bruges til |
|---|---|---|
| `BACKUP_INTERVAL_HOURS`, `BACKUP_RETENTION_DAYS` | 24 og 14 | Den fulde backup |
| `MYSQL_MAX_CONNECTIONS` | 300 | Loftet over forbindelser til databasen |
| `PLANNER_SOLVER_CPUS`, `_ARBEJDERE`, `_SAMTIDIGE`, `_KVOTE_SEKUNDER` | 1.5, 2, 1, 2400 | Planner-løserens forbrug |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | — | Indtastes normalt i super-admin |

`APP_DOMAIN` (domænet, klubberne ligger under) står i `installation.env`.

## Data og backup

| Volume | Indhold |
|---|---|
| `mysql_data` | Alle databaser |
| `uploads_data` | Sponsorbilleder, livestream-logoer og logo-biblioteket |
| `football_uploads` | Football-modulets uploads |
| `club_backups` | Klubbernes automatiske backups |
| `backups` | Den fulde backup (`db-*.sql.gz` og `uploads-*.tar.gz`) |
| `stats_cache` | Statistikkens cache og de gemte placeringsudtræk |

Volumenavnene får mappenavnet foran, fx `badminton-score-counter_backups`. Find dem
med `docker volume ls`.

Backup sker af sig selv:

- **Alt:** alle databaser og uploads én gang i døgnet, beholdes i 14 dage. Status
  står i super-admin under Serverens helbred.
- **Pr. klub:** hver mandag kl. 02:00 og før hver gendannelse (de 4 seneste af
  hver). Hentes og gendannes under *Indstillinger → Backup & Gendannelse* og i
  super-admin.

Backup'erne ligger på samme server. Kopiér dem et andet sted hen, hvis serveren
ikke selv bliver sikkerhedskopieret. Gendannelse af den fulde backup:
[INSTALL.md](INSTALL.md#12-backup-og-gendannelse).

## Opdatering

```bash
git pull
./deploy.sh
```

`deploy.sh`:

1. Spørger først, hvis der spilles kampe lige nu (`-j` fortsætter uden at spørge, `-k` fortsætter
   trods kampe, men stopper, hvis databasen ikke kan kopieres).
2. Sikrer `.env` og bygger og starter tjenesterne. Migrationerne kører ved
   backendens opstart.
3. Venter højst 120 sekunder på, at backenden er sund. Ellers viser den loggen og
   slutter med en fejl.
4. Rydder gamle images og byggecache (aldrig volumes) og måler diskforbruget til
   super-admin.

Backenden genstartes kun, når dens image eller opsætning er ændret. Et rent
frontend-deploy lader den køre videre.

Kommer du fra 2.5.0 eller ældre, så læs først
[Opdatering fra 2.5.0](CHANGELOG.md#opdatering-fra-250): skiftet til MySQL 8.4 kan
ikke rulles tilbage.

### Serveren selv (Linux, Docker og base-images)

```bash
./opdater-server.sh
```

Køres i hånden, fx en gang om måneden, uden kampe i gang: appen er nede et par
minutter. Tag et snapshot af serveren først. Scriptet opdaterer Linux-pakkerne,
henter nye base-images (det gør `deploy.sh` aldrig selv), kører `deploy.sh` og
tilbyder en genstart, hvis en opdatering kræver det.

- `-j` svarer ja til alle spørgsmål, `-s` viser opsummeringen fra sidste kørsel.
- Opsummeringen vises også i super-admin under *Serverens helbred*, og alt skrives
  i `/var/log/badminton-opdatering.log`.

## Tests

| Type | Hvor | Kører |
|---|---|---|
| **Unit-tests** | `backend/tests/unit/`, `stats/backend/tests/unit/`, `football-app/backend/tests/unit/`, `planner/tests/unit/` samt løseren i Python | Uden database og netværk. GitHub Actions ved hvert push og pull request, sammen med `nginx -t` |
| **Integrationstests** | `backend/tests/0*.test.js` og `backend/tests/integration/` | Mod en frisk MySQL 8.4, i GitHub Actions og lokalt i Docker |
| **TV-billedet** | `kiosk/test/` | Egen workflow (`.github/workflows/tv-usb.yml`) |

```bash
# Unit-tests (Node 26 som containerne) — samme kommando i stats/backend,
# football-app/backend og planner
cd backend && npm ci && npm run test:unit

# Integrationstests, fra repoets rod. Egen MySQL i hukommelsen — rører hverken
# den lokale installation eller dens volumes
docker compose -f backend/tests/integration/compose.yml up --force-recreate --renew-anon-volumes --abort-on-container-exit --exit-code-from tests --attach tests
```

Kør aldrig `npm test` mod en rigtig installation: `backend/tests/0*.test.js` ændrer
indstillinger, baner og sponsorbilleder i den database, de rammer.

## Udvikling

Udvikling og afprøvning sker i Docker (`./deploy.sh` lokalt). Frontenden forventer
nginx foran, og backenden forventer miljøvariablerne fra `docker-compose.yml`.

```
├── backend/             # Node/Express: API, baggrundsjob og migrationer
│   ├── config/          #   Regler og hjælpefunktioner (database, backup, YouTube …)
│   ├── middleware/      #   Login, side-rettigheder, klubvalg og grænser
│   ├── routes/          #   API'et (docs/api.md)
│   ├── screens/         #   TV-PC'ernes status, hændelser og opdatering
│   ├── taeller/         #   Hvem tæller, batteri og resultatmelding
│   ├── migrations/      #   Ændringer til eksisterende databaser
│   ├── init.sql         #   Skemaet til en ny klub
│   └── scheduler.js     #   Faste job
├── frontend/            # Appens sider: ren HTML, CSS og JavaScript, intet byggetrin
│   └── js/              #   Delt kode, fx taeller-regler.js og api.js
├── opstilling/          # Holdleder (/hold/)
├── planner/             # planner.badmintonapp.dk og løseren
├── stats/               # statistik.badmintonapp.dk
├── football-app/        # footballapp.dk
├── marketing/           # Forsiden badmintonapp.dk
├── provebillede/, cogj/ # Statiske sider på samme server
├── design/              # Fælles designværdier (fundament.css)
├── android-app/         # Tablet-appen
├── kiosk/               # TV-billedet til PC og Raspberry Pi
├── scripts/, tools/     # Drift, tests i browser og salgssidens skærmbilleder
├── docs/                # Dokumentation
├── docker-compose.yml, Dockerfile.*, nginx*.conf
└── deploy.sh, opdater-server.sh
```

Godt at vide:

- **Ændringer i databasen:** tilføj dem både i `backend/init.sql` (nye databaser) og
  som en ny nummereret fil i `backend/migrations/`. Migrationerne kører af sig selv
  mod standarddatabasen og alle klubber. Retter en migration *data*, skal den også
  stå i `backend/config/dataMigrationer.js`, så den køres igen, når en ældre backup
  gendannes.
- **JS og CSS** hentes med versionsnummer (`?v=12`). Hæv det i HTML-filerne, når
  filen ændres, ellers kan browserne vise den gamle.
- **Nyheder til klubberne:** en ændring, klubberne kan se, får en linje i
  `frontend/js/nyheder-data.js` (se [CLAUDE.md](CLAUDE.md)).

## Sikkerhed

- **Adgang:** admin kræver login, og side-rettighederne kontrolleres i backenden. På
  en klub kræver tælling et adgangslink eller QR-koden, og det gælder kun den ene
  bane. Tilbagekaldte links og slettede brugere mister adgangen.
- **Adgangskoder** gemmes med bcrypt. YouTube-forbindelser og andre nøgler gemmes
  krypteret i databasen.
- **Grænser pr. IP:** klub-admin 10 login-forsøg pr. 5 minutter, super-admin 5 pr.
  15 minutter og upload 20 pr. 5 minutter. Almindelige opslag har ingen grænse, for
  alle skærme i en hal deler én IP-adresse.
- **Uploads** kontrolleres på type, indhold og størrelse.
- **Porte:** databasen og backenden lytter kun på `127.0.0.1`. Kun nginx kan nås
  udefra.
- **HTTPS** skal komme fra det, der står foran, fx Cloudflare eller en omvendt proxy.
  Appen taler selv kun HTTP.

## Fejlfinding

| Problem | Prøv |
|---|---|
| Appen starter ikke | `docker compose logs --tail 200 backend`. Er port 80, 8080 eller 3000 i brug? (`lsof -i :8080`, Windows: `netstat -ano \| findstr :8080`) |
| Backenden kan ikke nå databasen | MySQL er 30–60 sekunder om at starte første gang: `docker compose logs mysql` |
| En ændring ses ikke i browseren | Hård genindlæsning: `Ctrl+Shift+R` (Mac: `Cmd+Shift+R`) |
| TV'et viser ikke stillingen | Står banen som aktiv i admin, og er kampen startet? Er skærmens adgangslink tilbagekaldt? |
| En TV-PC driller | *Admin → Tablets og TV* viser status og hændelser og kan hente fejlloggen. Se også [kiosk/README.md](kiosk/README.md#ting-der-kan-drille) |
| Upload afvises (413) | Billeder må fylde 10 MB (klublogoer 5 MB) og en backup-fil 100 MB |

Flere råd: [INSTALL.md → Fejlfinding](INSTALL.md#13-fejlfinding).

## Mere dokumentation

| Dokument | Om |
|---|---|
| [CHANGELOG.md](CHANGELOG.md) | Versionshistorik |
| [INSTALL.md](INSTALL.md) | Installation, firewall, backup og gendannelse |
| [docs/fjern-deploy.md](docs/fjern-deploy.md) | Deploy og tilbagerulning fra telefonen |
| [docs/api.md](docs/api.md) | Backendens API |
| [docs/badmintonplanner-api.md](docs/badmintonplanner-api.md) | API til badmintonplanner.dk |
| [docs/hold-site.md](docs/hold-site.md), [docs/opstilling-site.md](docs/opstilling-site.md) | Holdleder og reglerne bag opstillingen |
| [docs/u9-halvbaner.md](docs/u9-halvbaner.md) | U9 på halve baner |
| [docs/youtube-api-opsaetning.md](docs/youtube-api-opsaetning.md) | YouTube-opsætning hos Google |
| [docs/placeringer-udtraek.md](docs/placeringer-udtraek.md) | Udtræk af placeringer til Excel |
| [docs/statistik-site.md](docs/statistik-site.md) | Klubstatistikken |
| [docs/mail-brevo-opsaetning.md](docs/mail-brevo-opsaetning.md) | Mail via Brevo |
| [docs/sms-brevo-opsaetning.md](docs/sms-brevo-opsaetning.md) | SMS via Brevo (slukket, ikke i brug endnu) |
| [docs/drift-mysql-84.md](docs/drift-mysql-84.md) | Skiftet til MySQL 8.4 |
| [planner/README.md](planner/README.md), [docs/planner-design.md](docs/planner-design.md) | Tidsplanlæggeren |
| [kiosk/README.md](kiosk/README.md) | TV-billedet til PC og Raspberry Pi |
| [android-app/BUILD.md](android-app/BUILD.md), [android-app/KIOSK.md](android-app/KIOSK.md) | Tablet-appen |

## Licens

MIT (som angivet i `backend/package.json`).
