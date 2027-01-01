# Versionshistorik

Versionen her er hele appens (står i `backend/package.json`). To dele har deres
egne versioner:

- **Android-appen** — se `android-app/app/build.gradle` (nu 1.8.0).
- **TV-billedet til PC og Raspberry Pi** — versioneret efter dato, fx
  `tv-usb-v2026.12.2`, under
  [Releases](https://github.com/CesarDKK/badminton-score-counter/releases).

Det, klubberne selv kan se og bruge, står også i appen på siden
**Nyheder** i admin.

---

## På vej

- Klubstyring: trænerne har deres egen mappe, Træningsøvelser, i Dokumenter. Alle med opgaven Træner er med. Videoer kan lægges
  op i Dokumenter (højst 5 minutter), gøres mindre af en ny, lukket tjeneste på serveren (`video-visning`) og afspilles på siden.
  Videoerne er ikke med i det daglige arkiv af uploads, kun i serverens egen backup.
- Klubstyring: i Dokumenter kan flere filer og mapper hentes (som zip), flyttes eller slettes på én gang, filer kan trækkes
  direkte ind, og listen kan sorteres. Nye filer lander altid i den åbne mappe.
- Klubstyring: billeder (også iPhones HEIC), PDF, tekst og Word, Excel og PowerPoint i Dokumenter vises direkte på siden.
  Office-filer laves om til PDF af en ny, lukket tjeneste på serveren (`office-visning`).
- Klubstyring: Dokumenter, fælles filer for bestyrelse og udvalg med mapper i mapper, ældre udgaver og papirkurv. Kun udvalgets
  egne medlemmer kan åbne filerne. Slås til pr. klub i super-admin.
- Drift: deploy, tilbagerulning og tjek af serveren fra telefonen (nøglen i super-admin), uden login på
  serveren (`docs/fjern-deploy.md`). To deploys kan ikke længere køre samtidig.
- badmintonapp.dk: kortere forside med Holdleder, holdkamp på telefonen, U9, pris og spørgsmål
  og svar, og et nyt billede af tabletten. Forsiden og Tæl en kamp får billede og tekst, når
  de deles. Privatlivspolitikken passer nu med, hvornår forældre ser opstillingen.
- Papirkurv: en slettet turnering eller holdkamp kan hentes tilbage i 30 dage med kampe,
  resultater og dommersedler — også efter "Slet historik". Enkelte kampe og
  testturneringer slettes stadig med det samme.
- Holdkamp på telefon: stillingen kort øverst, så kampene i gang og de ventende. Banen
  vælges i et ark med store knapper, en kamp, der ikke er begyndt, kan flyttes eller tages
  af banen igen, og flere holdkampe vælges øverst. Sætter to holdledere en kamp på samme
  bane samtidig, får den sidste besked i stedet for at skubbe den første væk (`kunLedig`).
- TV-skærme (PC og Raspberry Pi): to WiFi-net i `kiosk.conf` (`WIFI_NAVN_2`,
  `WIFI_KODE_2`, `WIFI_SKJULT_2`). Skærmen går selv over på det andet, når det første
  ikke er der eller ikke vil forbinde. Med ét net er alt som før. Admin kan skrive
  begge net i den hentede fil. Kræver et nyt TV-billede.
- Rettet på U9-halvbaner: navnet på spiller 2 kan trykkes på overalt (et tomt navnefelt
  lå ovenpå), Kamphistorik og Oversigt viser 3B i stedet for et internt banenummer, og
  pausens nedtælling på det delte TV går ikke længere ud til kanten.
- Sikkerhed: npm-pakker med kendte huller opdateret uden nye hovedversioner —
  body-parser 1.20.9 (DoS via komprimeret body), qs 6.16.3, semver 7.8.6 og sharp 0.35.6
  (librsvg). Statistikkens exceljs-kæde (unzipper m.fl.) er ikke rettet: vi skriver kun
  Excel-filer og læser dem aldrig, og npm's "rettelse" er en nedgradering af exceljs.
- Drift: backend, statistik og football kører på Node 26 (LTS til april 2029) i stedet
  for Node 22 (slutter april 2027). CI og testopsætningerne følger med, og
  `opdater-server.sh` fjerner det gamle Node-image efter skiftet.
- Turneringens kontrolcenter: banerne fylder feltet. Kolonner og rækker vælges ud fra
  antallet af baner og skærmen (5 baner = 3 + 2 i fuld højde), og kortenes indhold
  skaleres med (0,75–1,8). 7+ baner giver en smallere højre kolonne. Kan banerne ikke
  stå uden at blive for små, ruller de som før. Rettet: kampvælgeren på en bane lagde
  lange navne oven i hinanden.
- Tournament Software: en afmeldt spiller (gennemstreget "[WDN]") blev importeret
  som "?". Nu kommer navnet med, og kampen bliver walkover til modstanderen (begge
  sider afmeldt: aflyst, importeres ikke). Allerede importerede kampe rettes ved
  næste opdatering.
- Turneringstilstand slås til af sig selv, når en turnering oprettes (på dagen for
  første kamp), og fra, når den sidste turnering afsluttes eller slettes. Den, der
  opretter, får det at vide og vælger, om QR-koden skal blive på TV'et. Begge dele
  kan ændres i turneringens kontrolcenter (migration 071).
- Rettet: slog man QR-koden fra, blev den stående på TV'et ved en ledig bane.
- Klubbens admin: én fast menu til venstre på alle sider (også Holdleder), fuld
  bredde, "Adgangslinks" hedder nu "Tablets og TV", og Nyheder har sin egen side.
  Menuen viser kun de sider, brugeren har adgang til.
- Oversigt: "Kræver handling" øverst (resultat mangler, golden set, TV uden
  livstegn, lavt batteri, fejl i livestream), kompakte banekort, seneste kampe og
  udstyret i hallen. En bane rettes i en skuffe til højre. Tallene står også ved
  menupunkterne, og man ser kun det, man har adgang til.
- Holdkamp: delkampene som tabel med live stilling og det, der skal gøres, øverst;
  spillere og resultat rettes under "Ret".
- Resten af admin i samme stil: Indstillinger viser ét emne ad gangen med Tema
  indeni (`theme.html` sender videre), Kamphistorik er tabeller, Tablets og TV og
  Brugere er tabeller, hvor en linje åbner en skuffe, Badmintonplanner har faner,
  og sponsorbilleder rettes ved at trykke på dem.
- Siden Spillere er fjernet, fordi den ikke blev brugt: navnene kommer fra
  badmintonplayer.dk, Tournament Software eller tastes ind. Den gemte spillerliste
  slettes (migration 070). Logo valgt pr. spiller under Turnering virker som før.
- Rettet: "Slet alle" under Sponsorer lod billeder, der var slået fra, ligge.
- Rettet: et holdkampresultat på tre sæt, indtastet i hånden, viste kun andet sæt i
  Kamphistorik.

---

## Version 2.6.0 — december 2026

Alt siden april 2026. Punkterne er samlet efter, hvor man møder dem.

### Tælleren
- Nyt design i klubbens temafarver, altid landskab på tabletten og en stående
  visning til telefonen. Den klassiske visning (V1/V2) og `watch.html` er fjernet.
- 15/21 er standard-spilform; 21/30 kan vælges. Pauser, sideskift og golden set
  følger Badminton Danmarks regler, og alle regler ligger ét sted
  (`frontend/js/taeller-regler.js`).
- Kun én enhed tæller ad gangen pr. bane, med "Overtag tællingen". Hvert point
  gemmes med det samme, og et point går ikke tabt ved genindlæsning.
- Et vundet sæt går direkte til pausen, kampslut-skærmen vises ved alle kampe, og
  Fortryd kan åbne en kamp igen efter en fejltrykket matchbold.
- **Tæl med telefonen:** QR-kode på TV'et giver adgang til den ene bane. Koden
  skifter, når kampen er slut, og en ny kamp kan startes med det samme.
- **Tæl fra Apple Watch:** ur-kode på TV'et og en side (`ur.html`) med store
  knapper. Uret logges selv ud efter 15 minutter uden tryk.
- Indtast resultatet i stedet for at tælle, også walkover og kampe, der er
  stoppet før tid. Umulige sæt afvises.
- **U9 på halv bane:** en bane kan deles i A og B med hver sin kamp. A tælles på
  tabletten og B på telefonen, og TV'et viser begge ([docs/u9-halvbaner.md](docs/u9-halvbaner.md)).

### TV og oversigt
- Nyt layout med stillingen først, broadcast-pause med nedtælling, klublogoer og
  kun fornavne, så navnene kan læses på afstand.
- Ændringer vises med det samme (Server-Sent Events) i stedet for ved næste
  opslag. Mister skærmen forbindelsen, vises det i to trin, og den kommer selv
  igen.
- Bane-bannere kører som slideshow i fuld bredde.
- Oversigten viser flere holdkampe på én gang. Under en turnering får telefoner
  fanerne Afsluttet, Nu og Program med søgning på navn.

### TV-skærme i hallen (PC og Raspberry Pi)
- Et færdigt billede til USB-nøgle eller SD-kort gør en almindelig PC eller en
  Raspberry Pi 3, 4 eller 5 til TV-skærm ([kiosk/README.md](kiosk/README.md)).
- Skærmene opdaterer sig selv med signerede versioner og går tilbage til den
  forrige, hvis en ny ikke virker.
- De genstarter selv ved frosset billede, død disk eller mistet WiFi, og admin
  viser hændelser og kan hente fejlloggen.

### Livestream til YouTube
- TV-PC'ens USB-kamera eller et netværkskamera (RTSP, fx AXIS) sender banen til
  klubbens YouTube-kanal med scoreboard, klublogo og sponsor i billedet.
- Holdkampe sendes af sig selv (ikke ungdom), andre kampe startes på tabletten,
  og "Send hele dagen" passer til en turnering. Enkelte kampe kan springes over.
- Klubben forbinder sin kanal én gang, og så oprettes udsendelserne automatisk
  ([docs/youtube-api-opsaetning.md](docs/youtube-api-opsaetning.md)).
- Klubbens egen live-side på `<klub>.badmintonapp.dk/live`, og kameraets billede
  kan vises på TV'et, mens det stilles ind.

### Holdkamp
- Flere holdkampe samtidig, og alle ungdomsformater (U9, 4 spillere med 6 og 8
  kampe, 4 piger) med regeltjek.
- Holdsedlen hentes selv fra badmintonplayer.dk, når den frigives en time før
  start.
- **Livescore til badmintonplayer.dk** undervejs, og resultaterne kan overføres
  som kladde bagefter.
- Banerne ryddes, og holdkampen lukker selv, når den er færdig.

### Turnering
- Import fra tournamentsoftware.com, også Swiss Ladder og kun fra valgte
  spillesteder. Programmet opdateres automatisk hvert andet minut.
- Kontrolcenter i fuld bredde: kø af næste kamp pr. bane, kampe, der kan sættes
  på, og en liste over resultater, der skal tastes i Tournament Software.
- Navnefelterne foreslår turneringens spillere med klub.
- En testturnering med opdigtede spillere til at øve sig på.

### Klubbens admin
- **Brugere:** en klub-admin med rettigheden *Brugere* opretter og sletter
  klubbens brugere, nulstiller koder og vælger, hvilke sider hver bruger må se.
  Nye brugere får en midlertidig kode og vælger deres egen ved første login. Alle
  ændringer står i en log. Login kan ske med brugernavn eller mail.
- **Holdleder:** holdopstilling under `/hold/` med point og regeltjek fra
  badmintonplayer.dk, Auto, afbud, kalender, link til forældre og forslag til
  sæsonens hold ([docs/hold-site.md](docs/hold-site.md)).
- Adgangslinks kan redigeres, genaktiveres og slettes, og admin viser skærmenes
  status og batteriet på klubbens tablets.
- Klublogoer fra et fælles bibliotek findes ud fra klubnavnet og vises på TV,
  oversigt og i streamen.
- Temaet Skifer er den nye standard; det gamle lilla hedder Klassisk. Nyt tema:
  Marine.
- Ugentlig automatisk backup af hver klub og gendannelse fra admin.
- Kamphistorikken viser varighed, kan rettes og hentes som CSV til Excel.
- Nyheder til klubberne under Indstillinger.

### Tablet-appen (Android 1.8.0)
- Hentes direkte fra *Indstillinger → Tablet-app*.
- Viser "Ingen forbindelse" og prøver selv igen, og tælleren kommer tilbage, hvis
  WebView går ned.
- Kiosktilstand som tilvalg: tabletten låses til tælleren
  ([android-app/KIOSK.md](android-app/KIOSK.md)).

### badmintonplanner.dk
- En træningsaftens runder vises på TV og oversigt, kan tælles eller tastes ind,
  og resultaterne kan hentes igen
  ([docs/badmintonplanner-api.md](docs/badmintonplanner-api.md)).

### Super-admin
- Ny forside med menu og overblik over klubber, skærme, YouTube-kvote og serverens
  helbred (Hetzner, disk, backup og seneste serveropdatering).
- **Åbn admin:** åbner klubbens admin i en ny fane med fuld adgang i 4 timer. Det
  er ikke en bruger i klubben, adgangen logges ikke, og den kan ikke forlænges
  (`backend/config/superAdgang.js`).
- Fælles logo-bibliotek og udtræk af en klubs placeringer til Excel
  ([docs/placeringer-udtraek.md](docs/placeringer-udtraek.md)).

### Nye sider på samme server
- **planner.badmintonapp.dk** — tidsplanlægger til individuelle turneringer, der
  læser Tournament Planner-filer i browseren og løser kabalen med OR-Tools
  ([planner/README.md](planner/README.md)).
- **statistik.badmintonapp.dk** — klubstatistik fra holdturneringen
  ([docs/statistik-site.md](docs/statistik-site.md)).
- **footballapp.dk** — fodboldturneringer med puljer og cup, én adresse pr. klub
  og dansk/engelsk.

### Sikkerhed
- På en klub kræver tælling et adgangslink. Et link gælder kun sin egen bane, og
  et tilbagekaldt link virker ikke længere.
- Side-rettighederne håndhæves i backenden og ikke kun i menuen. En session
  slutter, når brugeren slettes eller skifter kode.
- Login-grænser på den rigtige IP bag Cloudflare, kontrol af uploadede filers
  indhold og CSP på de statiske sider.
- Ingen standard-hemmeligheder i koden: `.env` oprettes af `scripts/ensure-env.sh`.

### Drift
- Node 22 og MySQL 8.4 (LTS), låste pakker (`npm ci`) og Dependabot.
- `deploy.sh` venter på, at backenden er sund, genstarter den kun ved ændringer og
  spørger først, hvis der spilles kampe. `opdater-server.sh` opdaterer Linux,
  Docker og base-images.
- Daglig backup af alle databaser og billeder, som kontrolleres efter hver kørsel.
- Unit- og integrationstests i GitHub Actions ved hvert push.
- Avahi (mDNS) og den gamle Raspberry Pi-installation af serveren er fjernet.

### Opdatering fra 2.5.0

`git pull` og `./deploy.sh` — migrationerne kører af sig selv. Men læs dette først:

- **MySQL 8.0 → 8.4 kan ikke rulles tilbage.** Tag en kopi af databasen, før du
  opdaterer: [docs/drift-mysql-84.md](docs/drift-mysql-84.md).
- `deploy.sh` genskaber de nuværende hemmeligheder fra de gamle containere. Kør
  derfor ikke `docker compose down` først (stop er i orden).
- Tablets og TV'er på en klub skal bruge et adgangslink for at kunne tælle.
- Brugte du `watch.html`, så skift til QR-koden eller ur-koden på TV'et.

---

## Version 2.5.0 - Multi-Tenant, Migration Runner & Rate Limit Fix

### 🏢 Multi-Tenant arkitektur
- **Database-per-klub**: Hver klub får sin egen isolerede database (`klub.badmintonapp.dk`)
- **Super admin panel**: Opret, aktiver/deaktiver og slet klubber samt administrer klub-admins
- **Subdomain-routing**: Automatisk tenant-resolution via `APP_DOMAIN` miljøvariabel
- **Club admin login**: Klubber kan logge ind med egne credentials via `club-login.html`

### 🔄 Automatisk migration runner
- Ny `migrationRunner.js` kører migrations mod **alle** databaser (default + alle klub-databaser) ved opstart
- Tracker applied migrations i en `migrations`-tabel per database
- Nye klub-databaser markeres automatisk som up-to-date ved oprettelse
- Håndterer ikke-idempotente migrations og MySQL/MariaDB syntaksforskelle

### 🚦 Rate limiting fjernet fra polling-endpoints
- Fjernet `publicLimiter` og `adminLimiter` fra alle read/poll endpoints (`/api/game-states`, `/api/courts`, `/api/sponsors`, `/api/settings` m.fl.)
- Beholder kun `loginLimiter` (brute-force beskyttelse) og `uploadLimiter` (fil-upload)
- Løser problem med NAT: alle enheder på én klubs netværk deler offentlig IP og ville ramme grænsen ved skala (10 klubber × 20 baner × TV-skærme + tilskuere)

## Version 2.0.0 - Smartwatch Support, Holdkamp Sync & UI Improvements

### ⌚ Smartwatch / Mini Browser View (`watch.html`)
> **Udfaset (juli 2026):** `watch.html` er fjernet — siden manglede live-sync og
> ignorerede kamptilstand (15/21). Beskrivelsen nedenfor er historisk.
- **Dedikeret mini-side** optimeret til meget små skærme — herunder Apple Watch via Safari
- **URL:** `http://[server-ip]/watch.html?court=1` (skift `1` til ønsket banenummer)
- **Fire knapper** fylder hele skærmen:
  - Øverste halvdel styrer spiller 1, nederste halvdel styrer spiller 2
  - Stort grønt felt (80% af bredden): tryk for at give et point
  - Grå felt til venstre (20%): fortryd sidst registrerede point
- **Første tryk** starter kampen og sætter den trykke spiller som server
- **Servering** skifter automatisk efter badminton-reglerne
- **Sæt- og kamplogik:** Første til 21 (skal vinde med 2, maks 30), bedst af 3 sæt
- **Sætvisning:** Fyldte/tomme cirkler (●/○) viser vundne sæt
- **Sæt vundet:** Pausen (2 min) tæller ned med det samme og viser, hvem der vandt sættet — "Fortsæt kamp" springer den over
- **Kamp vundet:** Besked med vinder — tryk "Ny kamp" for nulstilling
- **Synkroniserer** i realtid med TV-view, admin og Court V3

**Brug på Apple Watch:**
1. Åbn Safari på Apple Watch
2. Naviger til `http://[server-ip]/watch.html?court=[banenummer]`
3. Gem siden som bogmærke for hurtig adgang

### 🏸 Holdkamp Forbedringer
- **Automatisk opdagelse:** Court view opdager ny holdkamp inden for 5 sekunder uden sideopdatering
- **Tovejs navne-sync:** Navne redigeret på holdkamp-siden synkroniseres til court view og omvendt (hvert 5 sek)
- **Holdnavn-fallback:** Hvis spillernavne mangler, vises holdnavnet som placeholder (f.eks. "FC Køge spiller")
- **Fix:** Delkamp-dropdown bruger korrekt spilnummer — MD2 vises ikke længere som MD1 efter MD1 er tildelt
- **Fix:** Dropdown refreshes ikke mens bruger har valgt en delkamp
- **Rediger aktive delkampe:** Navne kan nu redigeres fra holdkamp-siden også efter en kamp er startet

### 🖥️ TV View
- "Ingen aktiv kamp" tekst 3× større
- Bane-nummer under teksten 3× større
- Bevægelseshastighed halveret for mere rolig screensaver

### 🔐 Admin
- Password-feltet er nu auto-fokuseret ved siden load — man kan taste passwordet med det samme
- Rettighedsmarkering tilføjet i bunden: © 2026 Jesper Brink Sørensen

---

## Version 1.9.0 - Arena Design, Offline Fonts & Game Rules

### Arena Design (All Pages)
- **Unified Arena Design**: All pages now share a consistent arena aesthetic — Bebas Neue as the display font for scores and headings, DM Sans as the body font, dark background with radial glow (`bg-glow`) and a subtle grid pattern, glass card styling with accent borders
- **Court V3 Arena Design**: Court V3 fully updated to match — Bebas Neue for scores and buttons, glass settings menu, visually consistent with the rest of the app

### Offline Fonts
- **Local Font Serving**: Removed Google Fonts CDN dependency entirely. All fonts are now served locally from `frontend/fonts/` (4 woff2 files: Bebas Neue latin/latin-ext, DM Sans latin/latin-ext)
- **`frontend/fonts.css`**: New stylesheet containing all `@font-face` declarations
- **Fully Offline**: The app now works completely without an internet connection

### Court V3 - Layout & Controls
- **No-Scroll Layout**: Court height is now constrained using the CSS `min()` function so the court and buttons always fit on screen without scrolling
- **"Skift side" on Court Surface**: Moved from the settings menu to an icon button (⇆) placed directly on the court surface at the bottom of the net area, matching the style of the doubles swap buttons. Only visible before the match starts
- **"Bane X" Court Name Label**: Displays the court name (e.g. "Bane 1", "Bane 2") on the top 20% of the court surface before a match starts. The label is double the size of the "Start Kamp" button. Hidden when the match starts and reappears after a reset

### Game Rules & Controls
- **Match-Active Guards** (Court V2 and V3): While a match is active, the "Skift til Double/Single" toggle and the "Skift side" button are both disabled/hidden. Automatic side switching at set boundaries and at 11 points in the 3rd set continues to work as before
- **Doubles Between Sets**: When a new set starts, the winning team's right-court player is automatically set as the server. Players can still use the ⇅ swap button to change positions; the server updates automatically to reflect the new right-court player
- **Reset Court Fix**: "Nulstil bane" (Reset Court) now also resets `is_doubles` — previously doubles mode persisted after a reset

### Admin Navigation
- **Consistent Navigation Bar**: All admin sub-pages (Holdkamp, Kamphistorik, Spiller Info, Indstillinger, Sponsorer) now share the same full navigation bar
- **"← Oversigt" Button**: Appears before "Holdkamp" in the nav on all sub-pages; hidden on the main Baneoversigt (overview) page
- **Hash-Based Navigation**: `admin.html` supports `#holdkamp` and `#history` URL hashes for direct linking from other pages

### Bug Fixes
- **TV V3 Screensaver Fix**: Fixed a blank screen issue when no active match was present — screensaver/sponsor slideshow CSS was missing after the redesign
- **Database Defaults Fix**: `init.sql` defaults for `court_version` and `tv_version` corrected to `'v3'` (were incorrectly set to `'v2'`)

**Opdatering:** `git pull` og `./deploy.sh` — migrationerne kører af sig selv (se [Opdatering](README.md#opdatering)).

---

## Version 1.7.0 - Android App, Court V3, & Optimizations

### 🤖 Android App Enhancements
- **Dynamic Court Version**: App now fetches court version (Klassisk/Bane view) from server settings automatically
- **New App Icon**: Improved shuttlecock icon with emoji-style design
- **Signed Releases**: Secure release builds with keystore configuration
- **Fix**: Reliable court version loading using native HTTP requests

### 🏸 Court V3 - Compact & Feature-Rich
- **Compact Layout**: 30% smaller scores and buttons to fit smaller screens
  - Point scores: 5em → 3.5em
  - Set scores: 3em → 2em
  - Buttons: 60px → 65px (larger touch targets)
  - All margins/padding reduced by 50%
- **Frameless Design**: Edge-to-edge display with no borders or padding
- **Undo Functionality**: Full history tracking (last 20 actions)
  - Restores scores, serving state, and player positions
  - Works correctly for both singles and doubles modes
  - Respects player court positions in doubles
- **Tournament Mode**: Hides non-essential buttons during tournaments
  - Hides: "Ryd Banen", "Skift til Double", "Tilbage", "Admin"
  - Prevents accidental changes during competitive play

### ⚙️ Settings Improvements
- **Court Version Selection**: Choose between "Klassisk" (classic) and "Bane view" (court visualization)
- **Tournament Mode Toggle**: One-click activation to lock down court controls

### 🖼️ Sponsor Management
- **Active/Inactive Status**: Toggle visibility of sponsor images without deleting them
  - Manual control via toggle switch in admin panel
  - Visual indicators (Active/Inactive/Expired badges)
  - Inactive images dimmed with grayscale filter
- **Automatic Expiration**: Set expiration dates for time-limited sponsorships
  - Datetime picker for easy date selection
  - Images automatically deactivated after expiration
  - Hourly background check ensures timely deactivation
  - Expired images show red badge and warning notice
  - Clear button to remove expiration dates
- **Smart Filtering**: TV displays only show active, non-expired images
- **Admin Visibility**: Admin panel shows all images including inactive/expired
- **Backwards Compatible**: Existing images automatically set to active with no expiration

### 🔧 Performance & Security
- **Performance**: Reduced admin panel polling by 60% (1s → 2.5s interval)
- **Performance**: Eliminated N+1 database query problem in sponsor image loading
- **Security**: Added comprehensive rate limiting to prevent brute force and DOS attacks
- **Security**: Login attempts limited to 5 per 15 minutes
- **Dependencies**: Added `express-rate-limit` for rate limiting functionality

**Opdatering:** `git pull` og `./deploy.sh` (se [Opdatering](README.md#opdatering)).

