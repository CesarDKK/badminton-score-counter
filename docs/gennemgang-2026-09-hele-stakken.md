# Gennemgang af hele stakken — september 2026

**Dato:** 23. september 2026
**Omfang:** badmintonapp.dk (tæller, TV, oversigt, admin, super-admin, backend), statistik, planner (brugerværdi),
footballapp.dk, provebillede.dk, salgssider og drift. Seks gennemgange, en pr. område, kun læsning.
Kodehenvisninger er fra `main` @ `9ee905d`. De alvorligste sikkerhedsfund er efterprøvet i koden en ekstra gang.

**Tilføjet 14. oktober 2026:** Pakke E (design og UX) efter en gennemgang af alle skærme i football, badminton og
provebillede, tegnet op på et fælles design-lærred.

Tidligere gennemgange, som ikke gentages her: `frontend-gennemgang-status.md` (juli) og `planner-gennemgang-2026-09.md`.

Status: ☐ = åben · ◐ = delvist lavet · ☑ = lavet · ✗ = fravalgt

**Ajourført 22. december 2026** mod `main` @ `de978cc`: hvert punkt er slået op i koden og historikken, men
ikke prøvet igen i drift. Beskrivelserne og linjenumrene er fra september; det er kun status, der er ny.

---

## Det, der reelt mangler (22. december 2026)

**Skal afsluttes**
- Besked, når serveren er nede (C1): kontoen hos UptimeRobot efter `overvaagning.md`.
- CSP slås til (A12), når listen i super-admin er ren efter en dag med rigtige kampe.
- Databehandleraftale til klubberne (Pakke D, salgssider). Holdleder gemmer navne, afbud og kontaktoplysninger.
- Pris på den centrale løsning på forsiden (Pakke D, salgssider).

**Nye funktioner, der giver mest for mindst**
- Football: QR-kode og plakat, omdøb hold og direkte links.
- Planner: tidsprogram pr. dag til opslag, og kontrol af de tider, der er tastet ind i TP.
- Nye klubber: ark med QR-koder til tablets og TV.
- Papirkurv for slettede turneringer og holdkampe.

**Små rester uden betydning i hallen:** B22, C9, C11 og punkterne uden flueben under "Mindre ting".

**Fravalgt:** afbud fra forældre og spillere via holdets kalenderlink (Jesper, 22/12).
**Bør udgå:** at skrive tiderne direkte ind i .TP-filen, fordi Tournament Planner skiftes ud i 2027/28.

---

## Kort fortalt (september 2026)

1. **Der er sikkerhedshuller, der bør lukkes før alt andet.** Det værste: alle på internettet kan få 12 timers
   skriveadgang til en klubs baner, turneringer og holdkampe ved at hente `/api/qr-code/1`. Der kræves ingen login.
2. **Tælleren kan give et forkert resultat i tre situationer,** som sagtens sker i en hal: genindlæsning i
   sætpausen, fortryd efter matchbold og nulstilling fra admin midt i en kamp.
3. **Backuppen giver falsk tryghed.** Den kan melde succes på en tom dump. Den ligger på samme disk. Sponsorbilleder
   og turneringstabeller kommer ikke med i klubbernes egne backups. Ingen får besked, hvis noget er nede.
4. **Football har en fejl, der kan stoppe et stævne:** cup med fx 6 hold (walkover) kan ikke spilles færdig.
5. **Mest brugerværdi for pengene:** eksport og print (holdkamp, turnering, planner-program), kontrol af
   TP-indtastning i planneren, "ret resultat" og opgivet/W.O. på tælleren, QR-plakat og TV-visning på football,
   prisside og referencer på badmintonapp.dk.

---

## Pakke A — sikkerhed (bør laves nu)

| # | Fund | Hvor | Status |
|---|---|---|---|
| A1 | **QR-endpointet er offentligt og udsteder skriveadgang.** `GET /api/qr-code/:bane` kræver intet login og opretter et match-session-token. `/t/<token>` giver en device-JWT i 12 timer, og `requireWriteAuthInClubMode` tjekker kun klub, ikke bane eller tokentype. Man kan omdøbe spillere, sætte vindere og flytte kampe i alle turneringer og holdkampe. | `routes/matchSessionTokens.js:56`, `server.js:63-95`, `middleware/auth.js:82-113`, `tournaments.js:585`, `teamMatches.js:206` | ☑ branch `sikkerhed-qr-session` (79fd49a) |
| A2 | **Device-tokens kan ikke trækkes tilbage.** Deaktivering i admin slår først igennem, når JWT'en udløber (14 dage for faste links). `is_active` tjekkes kun ved `/t/`. | `server.js:87`, `auth.js:95` | ☑ branch `sikkerhed-tilbagekald` |
| A3 | **Klub-admin fra klub A kan styre klub B's adgangslinks.** `clubAdminAuth` tjekker ikke `clubSubdomain`. | `middleware/clubAdminAuth.js:13`, `routes/deviceTokens.js` | ☑ branch `sikkerhed-klub-admin` |
| A4 | **Login-grænsen kan omgås.** `trust proxy: true` sammen med nginx' `$proxy_add_x_forwarded_for` betyder, at klienten selv styrer `req.ip`. `X-Forwarded-For: 10.0.0.1` rammer `skipPrivateNetwork`. Super-admin-login og football-login har slet ingen grænse. Samme `trust proxy` gør, at `X-Forwarded-Host` fra klienten styrer `req.hostname` og dermed klubben (tokens er stadig klub-bundne, så lav risiko, men bør låses til `Host`). | `server.js:14`, `rateLimiter.js:4-23`, `nginx.conf:107` | ☑ branch `sikkerhed-login-graense` |
| A5 | **Backup-gendannelse kan slette vilkårlige filer.** `file_path` fra backup-JSON indsættes råt, og `DELETE /api/sponsors/:id` unlinker stien. Containeren kører som root. | `routes/backup.js:142-157`, `sponsors.js:343-356` | ☑ branch `sikkerhed-backup-sti` |
| A6 | **`POST /api/match-history` er uden login,** også i klub-mode. Hvem som helst kan skrive falske resultater. | `routes/matchHistory.js:226` | ☑ branch `sikkerhed-kamphistorik` |
| A7 | **Side-rettigheder håndhæves kun i UI'et.** `requirePage` bruges kun i planner-fanen. `backup` er ikke en side-nøgle, så alle admins kan gendanne og overskrive klubben. | `middleware/pagePermission.js`, `superAdmin.js:14` | ☑ branch `sikkerhed-side-rettigheder` |
| A8 | **Slettede admins og nyt kodeord slår først igennem efter 24 timer** (badminton) og 7 dage (football). Løsning: token-version pr. bruger. | `auth.js:29`, `football-app/backend/middleware/auth.js:25` | ☑ branch `sikkerhed-admin-sessioner` |
| A9 | **Football-upload åbner for XSS på tværs af klubber.** Endelse og MIME-type kommer fra klienten, SVG er tilladt, og `/api/uploads` serveres på alle subdomæner. Tokenet ligger i localStorage. | `football-app/backend/routes/tournaments.js:29-35`, `teams.js:23-33`, `logos.js:44,58` | ☑ branch `sikkerhed-football-upload` |
| A10 | **Hosts uden for klub-subdomæner (`app.`, `admin.`, IP) kører i åben direct-mode** mod `badminton_counter`. Tjek i prod, om `admin123` fra `init.sql` er skiftet på demoen. | `middleware/tenant.js`, `init.sql:23` | ✗ bevidst: app.badmintonapp.dk er en åben demo, som alle må lege med (Jesper, 23/9) |
| A11 | **Port 80 og 8080 er bundet til 0.0.0.0,** og Docker går uden om ufw. Kan serveren nås uden om Cloudflare, kan `CF-Connecting-IP` forfalskes (statistik, planner). Tjek firewall/tunnel hos udbyderen, og fjern 8080 i prod. | `docker-compose.yml:92-93` | ☑ tjekket: port 80/8080 kan ikke nås uden om Cloudflare (Jesper, 23/9) |
| A12 | **Kun planneren har CSP.** App, admin, statistik, football og marketing har ingen. Football har heller ingen sikkerhedsheadere. | `nginx-security-headers.conf` | ◐ Alle sider sender en CSP. Planner, provebillede og cogj håndhæver den; app, admin, statistik, football og forsiderne melder kun (super-admin → Serverens helbred). Slås til, når listen er ren efter en dag med rigtige kampe |
| A13 | **Containere kører som root, og backenden har MySQL-root-kodeordet.** | `Dockerfile.backend`, `docker-compose.yml:57` | ☑ Backenderne, statistikken og løseren kører som almindelig bruger, og backenden kender ikke længere rod-koden (403891c) |
| A14 | `GET /api/player-info` er offentlig og viser navn, klub, køn og årgang på alle spillere, også U9–U19. Det er et GDPR-spørgsmål. | `routes/playerInfo.js:31` | ☑ Lukket (nr. 13, pakke O): listen og én spiller kræver admin med siden Spillere, navnesøgningen enhver admin |

**Forslag:** A1–A7 i én branch, med tests af cross-club og tokentype. De ville have fanget A1 og A3. Derefter A8–A9.

---

## Pakke B — forkerte resultater og datatab

### Tælleren
| # | Fund | Hvor | Status |
|---|---|---|---|
| B1 | **Genindlæsning i sætpausen.** Scoren nulstilles først, når pausens callback kører. Efter en genindlæsning genoptages pausen ikke, og scoren står på 21-15. Næste tryk giver et nyt "vundet sæt", og kampen ender 2-0. Løsning: nulstil straks ved sætsejr, og gem pausens sluttid som data. | `court-script-v3.js:644-650, 960-974` | ☑ Pausen gemmes og genoptages efter en genindlæsning; reglerne ligger i `taeller-regler.js` |
| B2 | **Fortryd efter matchbold.** Ved holdkamp/turnering meldes resultatet straks, og vinduet kan kun "Ryd banen". Ved almindelige kampe kan Fortryd gemme kampen to gange i historikken. | `court-script-v3.js:1410-1417, 2159, 2236` | ☑ Fortryd genåbner kampen, og samme kamp giver kun én række i historikken |
| B3 | **Nulstilling fra admin rydder tabletten halvt.** Server, positioner, sæt-historik og Fortryd bliver liggende. Sker det i en pause, genskabes en "zombie-kamp". | `court-script-v3.js:1703-1747`, `gameStates.js:356-368` | ☑ Tabletten overtager serverens nulstillede bane |
| B4 | **To enheder på samme bane: sidste gemning vinder stille.** Ved 409 overtages kun versionen, ikke scoren. | `court-script-v3.js:1665-1699, 2380-2406` | ☑ Kun én enhed tæller ad gangen, med "Overtag tællingen" |
| B5 | **Fejl ved indrapportering til holdkamp/turnering logges kun i konsollen.** "Ryd bane" sætter derefter kampen tilbage til pending, og resultatet er væk. | `court-script-v3.js:2884, 2923`, `gameStates.js:678-693` | ☑ Resultater ligger i en kø, til serveren har svaret, og banen kan ikke ryddes før (dea1759) |
| B6 | **TV'et kan vise sætscorer ud for den forkerte spiller** og vinderholdet findes ved tekstsøgning i navne. Løsning: gem sidebytte som et felt. | `tv-script-v3.js:359-397, 911-924`, `court-script-v3.js:2248` | ☑ Sidebyttet gemmes som felt (`sidesSwapped`) |
| B7 | **Sideskift ved 11 i 3. sæt i double** spejler også det modtagende pars positioner. Slå op i reglementet, før det rettes. | `court-script-v3.js:665-680, 766-771` | ☑ Slået op og rettet: modtagerparret bliver stående (§ 11.1.3 og § 11.1.5) |
| B8 | Ingen idempotens-nøgle/kø på `saveMatchResult` (kendt afvejning fra juli, stadig åben). | ☑ Løst med køen og et id pr. kamp (migration 072) |

### Admin og backup
| # | Fund | Hvor | Status |
|---|---|---|---|
| B9 | **Backup-loopet kan melde succes på en tom dump.** Mangler `pipefail`, sletter gamle filer uanset udfald, ligger på samme disk, og restore er aldrig testet. | `scripts/backup-loop.sh:40-64` | ☑ `pipefail` og `gzip -t`, og den nyeste backup prøves gendannet hver uge. Hele serveren har desuden backup hos Hetzner |
| B10 | **Klubbernes egen backup mangler sponsorbilleder** (stien bygges forkert) og tabellerne `tournaments*`, `player_logos`, `holdkamp_watchers`, `planner_*` og `club_admins`. Restore tjekker ikke, at backuppen er fra samme klub. | `routes/backup.js:66-68`, `superAdmin.js:413` | ☑ `config/klubBackup.js`; en backup fra en anden klub opdages |
| B11 | **Holdkamp kan oprettes to gange,** hvis linket indsættes igen, mens overvågningen venter. | `importHoldkamp.js:321, 451` | ☑ Højst én aktiv holdkamp pr. kilde (migration 045) |
| B12 | **"Slet al holdkamphistorik" sletter også igangværende holdkampe** (turneringer bevarer de aktive). | `teamMatches.js:381-388` | ☑ Kun afsluttede holdkampe slettes |
| B13 | Sletning af en klub er en øjeblikkelig `DROP DATABASE`, og backuppen er én samlet dump. Forslag: blød sletning i 30 dage og en dump pr. database. | `superAdmin.js:168` | ☑ Slettede klubber kan fortrydes i 30 dage (f69ca5a), og hver klub har sin egen ugentlige backup |
| B14 | Hvis databasen ikke er klar ved opstart, starter cron-jobs aldrig, men `/health` bliver grøn. Fejlede migrationer stopper ikke opstarten. | `server.js:168-187`, `migrationRunner.js:139-176` | ☑ Opstarten prøver igen; `/health` er først grøn, når alt er klar |
| B15 | MySQL kan løbe tør for forbindelser: 15 pr. klub mod standarden 151. Ca. 9 travle klubber giver fejl for alle. | `tenantPools.js:53` | ☑ Loftet er 300, ledige forbindelser lukkes, og forbruget vises i super-admin |

### Football
| # | Fund | Hvor | Status |
|---|---|---|---|
| B16 | **Hold med walkover sidder fast, og cuppen kan ikke gøres færdig,** når antal hold ikke er 2/4/8/16 (fx 3 puljer × top 2). | `football-app/backend/utils/bracket.js:21`, `frontend/admin.js:568` | ☑ Alle antal hold kan spilles færdig |
| B17 | To hold fra samme pulje kan mødes i første cup-runde. Guiden kan gemme placeringer, der ikke findes. | `bracket.js:50`, `admin.js:227` | ☑ Hold fra samme pulje mødes ikke først. Guiden kan stadig gemme en placering, der ikke findes, men pladsen bliver en frigang, så cuppen kan spilles færdig |
| B18 | **At rette eller rydde en kamp efter videre-avancement giver forkerte brackets** uden advarsel. | `routes/matches.js:92-98`, `utils/advancement.js:52-101` | ☑ Rettelser ruller videre, og der spørges, før resultater slettes (698a9dc) |
| B19 | Tiebreak svarer ikke til forsidens løfte, og den sidste tiebreak er alfabetisk uden besked. | `utils/standings.js:64-71`, `marketing/index.html:938` | ☑ Indbyrdes opgør afgør, og klubben vælger selv ved helt lige hold |
| B20 | Turneringer uden cup ender aldrig. To samtidige sidste puljekampe starter ikke cuppen. | `advancement.js:59-64, 109`, `matches.js:64` | ☑ 698a9dc |

### Planner og statistik
| # | Fund | Hvor | Status |
|---|---|---|---|
| B21 | Planner: en TP-fil uden dage i planlægningsgitteret får Plan-fanen til at gå ned. | `planner/src/ui/plan.js:72,152`, `tp-reader.js:490` | ☑ Dage uden gitter får standardtider |
| B22 | Planner: "Fortryd" på alternativer virker ikke efter genindlæsning, fordi planen allerede er gemt. | `planner/src/app.js:441-449` | ☐ Fortryd huskes stadig kun, til siden genindlæses. Lille |
| B23 | Statistik: ændrer badmintonplayer formatet, kan gode data blive overskrevet af tomme ("37 hold, 0 kampe"). | `stats/backend/cache.js:300-302`, `harvest.js:235-258` | ☑ Svundne data erstatter ikke gode data |
| B24 | Statistik: et forkert klubnavn låser klubben fast i tomme data og koster ca. 40 kald i timen. | `stats/backend/server.js:206`, `cache.js:341` | ☑ Navnet slås op hos badmintonplayer, før der hentes |
| B25 | Statistik: standardsæsonen er forkert fra oktober til juni (`seasons[1]`). | `stats/frontend/app.js:77` | ☑ Den forrige sæson vælges kun i sommerpausen |
| B26 | Statistik: interne klubkampe mangler, når man folder et hold ud. | `harvest.js:239`, `server.js:269` | ☑ Interne klubkampe tæller med for begge hold |

---

## Pakke C — drift (én person, fem sites)

| # | Forslag | Værdi | Indsats | Status |
|---|---|---|---|---|
| C1 | Oppetidsovervågning uden for serveren på alle fem sites og `/health`, med sms/mail og evt. statusside. | Høj | S | ◐ Serveren er klar (`/api/health/drift`, vejledning i `overvaagning.md`). Kontoen hos UptimeRobot skal Jesper selv oprette; det kan ikke ses i koden, om det er gjort |
| C2 | Heartbeat fra backuppen (fx healthchecks.io efter en gyldig dump) plus `pipefail` og `gzip -t`. | Høj | S | ☑ Dækket af drift-adressen, som svarer 503, når backuppen er fejlet eller for gammel |
| C3 | Krypteret backup uden for serveren (restic/rclone til Storage Box eller B2). | Høj | S–M | ✗ Serveren har backup hos Hetzner (Jesper, 22/12) |
| C4 | Ugentlig automatisk restore-test i en midlertidig `mysql:8.4`. | Høj | M | ☑ Hver uge i `backup-loop.sh` |
| C5 | Integrationstestene (30 stk.) i CI med en `mysql:8.4`-service; `docker compose build` og `nginx -t` på football-nginx i CI. | Middel | S–M | ☑ Integrationstest mod MySQL 8.4, bygning af alle containere og `nginx -t` på hovedkonfigurationen kører i CI. Footballs egen lille nginx-fil prøves ikke med `nginx -t` |
| C6 | Tests af `tenant.js` og auth-middleware (tokentype × klub × host) og af football-standings/bracket. | Høj | S | ☑ Unit- og integrationstest af adgang, klub-adskillelse og football-cup |
| C7 | Deploy-scriptet: dump før deploy, advarsel hvis kampe er i gang, `/health` bagefter, `docker image prune -f`. | Middel | S | ☑ `deploy.sh`, `tilbage.sh` og `scripts/aktive-kampe.sh` |
| C8 | Tjek binlog-størrelsen (MySQL 8.4 gemmer 30 dage som standard, og tælleren skriver ved hvert point). | Middel | S | ☑ Størrelsen måles ved hvert deploy og vises i super-admin under disken |
| C9 | `set_real_ip_from` (Cloudflares net) og `real_ip_header CF-Connecting-IP` i nginx, så logs viser rigtige IP'er. | Middel | S | ☐ Nginx-loggen viser stadig Cloudflares adresser. Grænserne bruger den rigtige adresse, så det gælder kun loggen |
| C10 | Football-build henter flag fra GitHub `main` ved hvert build; lås dem til en commit, eller læg dem i repoet. | Middel | S | ☑ Flagene ligger i repoet |
| C11 | Oprydning: `script.js` i roden (ubrugt, indeholder `admin123`), `import-data`-script uden fil, ubrugte limiters, `express.static('../frontend')`. | Lav | S | ◐ `script.js` er væk, og `uploadLimiter` er i brug. Tilbage: kommandoen `import-data` i `backend/package.json` uden fil, og en unødig `express.static` i `server.js` |
| C12 | Forældet dokumentation: backup-afsnit i README, `docker-compose` v1 og ufw i INSTALL, "Node 18" i planner-README. Driftsvejledning til prod mangler. | Middel | S | ☑ README og INSTALL er skrevet om |
| C13 | Fejlbeskeder lækker `err.message` (SQL) i `errorHandler.js` og `/health`. | Lav | S | ☑ Uventede fejl giver en almindelig besked; teksten står kun i loggen |

---

## Pakke D — nye funktioner med brugerværdi

Sorteret efter værdi i forhold til indsats. **Fed** = anbefalet først.

### badmintonapp.dk — tæller, TV og oversigt
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **Ret et resultat efter kampslut** (Fortryd i 30 s, også på rapporterede kampe, og admin-redigering) | Høj | S–M | Frivillige, turneringsleder | ☑ |
| **Opgivet/skade og W.O. direkte fra tælleren** ("21-15 5-2 opg.") | Høj | S | Turneringer | ☑ |
| **Robust lagring:** localStorage-spejl, offline-kø, idempotent resultat-id (løser også B1, B8) | Høj | M | Alle | ☑ |
| "Næste kamp" på TV og tablet ved kampslut ("mød op på bane 3") | Høj | M | Turneringsleder, spillere | ◐ Tabletten viser banens næste kamp; TV'et gør ikke |
| Mobil live-side for tilskuere/forældre med "følg spiller" | Høj | M | Forældre | ☑ Afsluttet / Nu / Program med søgning og "mig" |
| Lyd/markering i admin, når en bane bliver ledig | Middel | S | Turneringsleder | ◐ Kontrolcenteret viser ledige baner; ingen lyd |
| Dommerhjælp: vis kaldet ("11-9, pause") og hvem der server/modtager med navn | Middel | S | Uerfarne frivillige | ☐ |
| Bane-kø til træningsaftener | Middel–høj | M–L | Klubber | ☐ |
| Flere kampformater (ét sæt, tidsbegrænset, ungdom) | Middel | S–M | Træning | ☐ |
| Point-for-point-log og momentum-graf | Middel | M | Spillere | ◐ Dommersedlen gemmer hvert point; ingen graf |

### badmintonapp.dk — admin og klubber
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **Resultat-eksport** af holdkamp og turnering (CSV/PDF, plus resultatseddel i badmintonplayer.dk's rækkefølge) | Høj | S–M | Holdledere, turneringsledere | ☑ Excel-fil, kopiér, kladde til badmintonplayer.dk og "Til Tournament Software". Ingen PDF |
| **Klub-admins opretter selv brugere og roller** (fx "dommerbord") | Høj | M | Klubber, færre henvendelser til Jesper | ☑ |
| **Onboarding af nye klubber:** tjekliste og printbart ark med QR-koder til alle tablets og TV'er | Høj | M | Nye klubber | ☐ |
| Import af hele sæsonens holdkampe fra holdets side, med automatisk overvågning | Høj | M | Klubber med mange hold | ☐ |
| Papirkurv: blød sletning af turneringer, holdkampe og historik i 30 dage | Høj | M | Alle admins | ◐ Kun for slettede klubber. En slettet turnering eller holdkamp kan kun hentes fra ugens backup |
| Status på enheder: hvilke TV'er og tablets er online nu (`last_used_at` findes) | Middel | S–M | Turneringsleder | ☑ |
| Offentligt link til live-stilling for en holdkamp eller turnering | Middel | S | Medlemmer, forældre | ☑ Oversigten og `/live` er åbne |
| Audit-log over sletning, gendannelse og rettigheder | Middel | S–M | Klubber med flere admins | ◐ Kun ændringer af brugere |
| Nulstilling af kodeord via mail (`email`-feltet findes) | Middel | M | Klub-admins | ◐ En klub-admin eller super-admin giver en midlertidig kode; ikke via mail |
| Super-admin: overblik pr. klub (aktivitet, migrationsstatus) og "åbn som klub-admin" | Middel | M | Jesper | ☑ |

### Planner (før Lyngby 21.–22. november: program senest 14. november)
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **Kontrol af TP-indtastning:** genindlæs TP og få en liste over kampe, hvor TP's tid ≠ planens (`tpTid` findes allerede) | Høj | S | Turneringsleder | ☐ |
| **Fortryd (Ctrl+Z)** på træk, forslag, nedskæring og formskift | Høj | S | Turneringsleder | ☑ |
| **Advarsel på Liste-fanen** om kategorier, hvor TP's lodtrækning ikke er lavet om, og besked om tabte tider ved genindlæsning | Høj | S | Turneringsleder | ☑ |
| **Tidsprogram pr. dag til udskrift** (slot → kampe med navne) til opslag og dommerbord | Høj | S | Dommerbord, spillere | ☐ Listen udskrives kun pr. kategori |
| Tjek mod TP's gitter (tider, slotlængde, baner) | Middel | S | Turneringsleder | ☑ |
| Flyt kamp direkte til en anden dag, og spillersøgning der finder mulige cupkampe | Middel | S | Turneringsleder | ◐ Vælg kampen, skift dag og tryk på pladsen. Søgningen finder ikke mulige cupkampe |
| Tiderne skrevet direkte ind i .TP (lokalt script på en kopi, efterprøvet ved genindlæsning) | Høj | M–L | Alle, fordi deling går via TP | ☐ Bør udgå: Badminton Danmark skifter Tournament Planner ud i 2027/28 |
| Program pr. klub og pr. spiller (PDF/CSV) | Middel | S–M | Klubber, forældre | ☐ |
| Omlægning på dagen: "forskyd efter kl. X" og "læg resten om fra nu" | Middel | M | Turneringsleder | ☐ |
| Kort vejledning og "Prøv med eksempelfil" | Middel | S | Nye brugere | ☐ |

### footballapp.dk
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **QR-kode og printbar plakat** til den offentlige side | Høj | S | Tilskuere | ☐ |
| **Dommerindtastning fra mobil** via link med begrænset rettighed pr. bane (som badmintons device-tokens) | Høj | M | Arrangør | ☐ |
| Kampprogram med tid og bane, flettet så intet hold spiller to i træk | Høj | L | Alle | ☐ |
| TV/storskærm i klubhuset med rotation, "næste kampe" og "seneste resultater" | Høj | M | Tilskuere | ☐ |
| "Mit hold": følg et hold med næste kamp og resultater | Høj | M | Forældre | ☐ |
| Omdøb hold og rediger turnering efter oprettelse; puljer med forskelligt antal hold | Høj | S | Arrangør | ☐ Serveren kan omdøbe et hold, men der er ingen knap |
| Direkte links (turnering og faneblad i URL'en) | Middel | S | Tilskuere | ☐ |
| Bronzekamp og placeringskampe; lodtrækning ved helt lige stilling | Middel | S–M | Arrangør | ◐ Klubben vælger selv ved helt lige stilling; ingen bronzekamp |
| Kladde/offentliggjort og arkivering | Middel | S | Arrangør | ☐ |
| Live-opdatering med ETag eller SSE i stedet for 3 kald hvert 5. sekund | Middel | S–M | Drift | ☐ |

### Statistik
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **Afsluttede sæsoner caches længe** (i dag hentes de igen hver dag, op til ca. 300 kald) | Høj (høflighed) | S | badmintonplayer.dk, alle | ◐ Hentes stadig igen efter et døgn, men holdsedler for spillede kampe genbruges |
| Regeltjek ud fra DH-reglementet: tæller til slutspil (§32), frist 20. oktober, papirhold (§38 stk. 7), reservekarantæne (§44). **Slå reglerne op igen, før de kodes.** Kredsens regler om fastlåsning er ikke gennemgået. | Høj for holdledere | M | Holdledere | ☐ Holdleder tjekker opstillinger, men ikke disse regler |
| Spillerprofil på tværs af sæsoner (data ligger i cachen) | Høj | M | Trænere, spillere | ☐ |
| Sammenligning af sæsoner for klubben | Middel | M | Bestyrelse | ☐ |
| Excel/PDF-eksport til generalforsamlingen | Middel | S | Bestyrelse | ◐ CSV findes |
| Genopfriskning om natten for de mest sete klubber | Middel | S | Alle | ☐ |

### Salgssider og provebillede.dk
| Funktion | Værdi | Indsats | Hvem | Status |
|---|---|---|---|---|
| **Prisafsnit** (meta siger "gratis", og teksten siger noget andet) | Høj | S | Klubbestyrelser | ☐ Siden siger "gratis på egen server", men ikke hvad den centrale løsning koster |
| **Referencer:** Lyngby som case, antal kampe og baner | Høj | S | Nye klubber | ☐ |
| **Krydshenvisninger** mellem badmintonapp.dk, statistik, planner og footballapp.dk | Middel | S | Alle | ☑ |
| Kom-i-gang-guide med hardware-tjekliste og FAQ | Høj | M | Frivillige | ◐ Tre trin på forsiden; ingen hardware-liste eller FAQ |
| Privatlivspolitik og databehandleraftale-skabelon (ingen findes i dag) | Høj | S–M | Klubber (GDPR) | ◐ Privatlivspolitikken er lavet; databehandleraftalen mangler |
| Rigtige `robots.txt` og `sitemap.xml` og 404 i stedet for forsiden (i dag "soft 404") | Middel | S | SEO | ☑ 404 på begge salgssider. Statistik og planner svarer stadig med forsiden på ukendte adresser |
| Provebillede: billedet forsvinder på telefon på langs; korn ligger over PLUGE/døde-pixel-mønstre; pixel-vækkeren blinker 10 Hz | Middel | S | Brugere | ☑ Nyt design. Pixel-vækkeren blinker stadig, men advarer først |
| Provebillede: test af lyd/billede-sync og skarphed (1-px skakbræt), og en PWA der virker offline | Middel | S | AV-folk | ☐ |

---

## Pakke E — design og UX (tilføjet 14. oktober 2026)

Målet er, at et redesign af produkterne kan laves ét sted. E1–E4 er fundamentet, og resten bliver lettere bagefter.
Kontrasttallene er skønnet ud fra farveværdierne i koden, ikke målt i en browser.

### Fælles fundament
| # | Forslag | Værdi | Indsats | Status |
|---|---|---|---|---|
| E1 | **Fælles designværdier med et tema pr. produkt.** Football og badminton deler allerede Bebas Neue, mørk baggrund, 56 px gitter, radial glød og pilleknapper. Afstande, hjørner, skrifttyper og komponenter kan ligge ét sted, så hvert produkt kun overskriver sine farver. | Høj | M | ☑ design/fundament.css: skrift, afstande (--sp-*), hjørner (--r-*), skygger, gitter, betydningsfarver, tekstniveauer og knapper (aliaser .btn-primary/.btn/.knap). Hentes af badminton, football, statistik og planner; hvert produkt sætter kun sine farver og knapstørrelser. Football bygges nu fra repoets rod |
| E2 | **Én farve pr. betydning.** Der er tre røde (`#e94560`, `#d92c3f`, `#e74c3c`), to grønne (`#45d17e`, `#4CAF50`) og tre gule (`#ffb02e`, `#f0a500`, `#f1c40f`). De hårdkodede følger ikke klubtemaet. Hænger sammen med de ca. 190 hårdkodede farver i `admin-script.js` (Mindre ting). | Høj | M | ☑ tokens i theme-loader (win, danger + danger-text, warning, info + info-text, tekstniveauer); alle hårdkodede røde/grønne/gule i badminton-frontend erstattet; tabte sæt i oversigten neutrale. Football/statistik/planner følger med E1 |
| E3 | **Badminton har to paletter, der næsten er ens:** appen bruger navy `#1a1a2e` med blå `#0f3460` til felter, websiderne `#0d0d1a` med lilla kort. Den blå passer dårligt til den lilla. Saml til én. | Middel | S–M | ☑ Ny standard-feltfarve #252347 (lilla-navy) i stedet for #0f3460; migration 032 flytter klubber, der stadig har den gamle standard. Websidernes baggrund er uændret. |
| E4 | **Én brødtekst-skrift.** Football-appen bruger Outfit, football-siden og hele badminton bruger DM Sans. | Lav | S | ☑ |

### Læsbarhed og kontrast
| # | Forslag | Værdi | Indsats | Status |
|---|---|---|---|---|
| E5 | **For svag tekst.** Etiketter i hvid 30–45 % ("Bane" på banefliserne, "Store skærme til tilskuere", "LIVE" på TV, "Tilbage"-links) ligger omkring 2,5–3:1; kravet er 4,5:1. Admin-sidefoden (`#555` på navy) ca. 2,3:1. Football `--text-dim #5f6a7d` ca. 3,5:1. | Høj | S | ☑ --text-muted (62 % hvid, min. 4,5:1 også på Monokrom-kort) erstatter tekst under 62 % og #555–#aaa; admin-sidefod, banefliser, "Tilbage"-links; football --text-dim #8a95a8. Kun pynt/deaktiveret er svagere |
| E6 | **TV: rød betyder både "tabt sæt" og "serverer",** og vundet/tabt skelnes kun på grøn mod rød, som farveblinde har svært ved. Giv tabt sæt en neutral, mørk tone, og behold rød til serv og aktivitet. | Høj | S | ☑ løst af TV-layout A: tabte sæt neutrale, rød kun til serv |
| E7 | **Oversigt:** inaktive baner står med 40 % gennemsigtighed og er næsten ulæselige på afstand. Brug en tydelig "Ledig"-markering i stedet. | Middel | S | ☑ Den nedtonede "inaktiv"-stil var død CSS (oversigten viser kun aktive baner). Lavet i stedet: aktive baner uden startet kamp viser "Venter på kamp" i stedet for 00:00 og 0–0. |

### Ensartede komponenter i badminton
| # | Forslag | Værdi | Indsats | Status |
|---|---|---|---|---|
| E8 | **Fem knapstilarter → tre** (primær, sekundær, fare). I dag: rød pille (tæller, markedsføring), lilla 8 px (admin), Bebas-gradient (login, super-admin), rød 12 px (statistik, planner), gennemsigtig rød (fare). | Middel | S–M | ☑ styles.css: primær = accent-pille, sekundær = pille med kant, fare = rødtonet pille, + .btn-sm/.btn-lg/.btn-block; sidernes egne knapstile og inline-knapper i admin fjernet. Statistik og planner følger med E1 |
| E9 | **Én login-skabelon** i stedet for tre forskellige (admin, klub-login, super-admin). | Middel | S | ☑ styles.css: .login-wrap/.login-card med ikon, titel, undertitel, .login-felt, pilleknap og .login-tilbage på alle syv login-sider (admin, indstillinger, sponsorer, spillere, tema, klub-login, super-admin); gamle .login-box og club-login-styles.css fjernet |
| E10 | **Ikoner:** admin bruger emoji (⏱️ 📅 👤 🗑 ⚙️), tælleren og football stregikoner. Emoji ser forskellige ud på Windows, Android og TV-boksene og kan ikke farves med temaet. Designsystemet beskriver emoji som et bevidst valg, så det er en beslutning. Forslag: ét sæt stregikoner overalt. | Lav | M | ☑ Stregikoner i tællerens stil (js/ikoner.js) erstatter alle emoji i admin, super-admin, sponsorer, spillere og banevalg. |
| E11 | **Holdkamp-formularerne** er skrevet med indlejret CSS (5 px hjørner, anden feltbaggrund) og ligner ikke resten af admin. | Lav | S | ☑ |

### UX produkt for produkt
| # | Forslag | Værdi | Indsats | Status |
|---|---|---|---|---|
| E12 | **Admin-menuen:** 9 knapper på række, og Indstillinger/Sponsorer viser andre menupunkter end hovedsiden. Del i to grupper med samme menu på alle sider: *Kampe* (Holdkamp, Turnering, Kamphistorik) og *Klub* (Spillere, Sponsorer, Adgangslinks, Planner, Indstillinger). | Middel | S–M | ☑ |
| E13 | **"Ryd Alle Banedata"** står som stor rød boks under baneoversigten, den mest brugte side. Flyt til Indstillinger. | Middel | S | ☑ |
| E14 | **Dansk tekst:** stort begyndelsesbogstav i hvert ord ("Log Ind", "Gem Ændringer", "Ryd Alle Banedata", "Spiller 1 Navn:") føles oversat; brug almindelig dansk skrivemåde. "Turnerings tilstand" skrives i ét ord. | Lav | S | ☑ |
| E15 | **Tælleren:** "Ryd Banen" står blandt de almindelige punkter i indstillingsmenuen. Flyt den nederst med luft over. | Middel | S | ☑ |
| E16 | **Tælleren, første kamp:** før serv er valgt, er +1 grå og der står kun en lille hjælpetekst. Fremhæv "Start serv"-knapperne tydeligere. | Middel | S | ☑ |
| E17 | **TV:** QR-boksen sidder fast nederst til højre og kan dække sidste sætboks ved 3 sæt og lange navne. Giv den fast plads i sidefoden. | Middel | S | ☑ |
| E18 | **Football:** kornfilteret ligger over hele siden og koster ydelse på svage TV-maskiner og projektor-PC'er. Brug det kun på markedsføringssiden. Football har ellers den mest konsekvente komponentbase og er en god model for badminton. | Lav | S | ☑ |
| E19 | **Provebillede:** Barlow Condensed indlæses, men bruges ikke. På mobil forsvinder menuen helt, så der ikke er vej til Anatomi og Historien. (Billedet på telefon på langs står allerede under Salgssider i Pakke D.) | Lav | S | ☑ Menuen står nu på egen linje på mobil. Barlow Condensed bliver: cogj bruger den via provebillede's fonts.css, og en ubrugt skrift hentes ikke af browseren. |

---

## Pakke F — ekstra designgennemgang efter Pakke E (tilføjet 17. oktober 2026)

Lavet efter at Pakke E var i prod. Fundet ved at måle på koden og kigge på app.badmintonapp.dk på mobil og desktop.

### Fejl
| # | Fund | Værdi | Indsats | Status |
|---|---|---|---|---|
| F1 | **Knapperne i admin er skæve på mobil.** `styles.css` havde stadig CSS fra den gamle tæller (`.btn-score`, `.btn-timer`, `.action-buttons`, `.history-*`, `.btn-mode` m.fl.). Dens media queries gjorde sekundærknapper fuld bredde og gav `.btn-sm` stor polstring — "Afslut turnering" fyldte hele rækken, "Slet" ved siden af var lille. | Høj | S | ☑ 72 døde regler fjernet (1225 → 778 linjer); knapregler i media queries fjernet. Tællerens overlays bruger stadig højdereglerne og er uændrede |
| F2 | **Hvid tekst på badmintons røde knapper giver 3,8:1** (krav 4,5:1). Planner og statistik var løst med `#d02c4a`, men badmintons accent er klubbens tema. | Høj | S | ☑ theme-loader beregner `--color-knap`: mørkner accenten, til hvid tekst når 4,5:1 (Standard #d23e57 4,6:1, Ocean 4,7:1, Solnedgang 4,9:1, Kongeligt 4,6:1); lyse accenter med mørk tekst (Skov, Monokrom) bruges som de er |
| F3 | **Rester efter E2/E10:** gammel grøn `#2e8b57` på "Pågår", "I gang" og "… vandt" i holdkamp/turnering; emoji ⚠ (admin, TV, super-admin), ⏸ (oversigt), 🔒 (planner), 🚫 (football-admin), ⬆ (super-admin). | Middel | S | ☑ mærkerne er tonet `--color-win`; emoji erstattet af stregikoner; "Slet Klub" → "Slet klub" |
| F4 | **Tastaturfokus kan næsten ikke ses.** Kun fundamentets knapper havde en fokusramme; menupiller, banefliser og links ingen, og felternes lilla kant er svag på marineblå. | Middel | S | ☑ fundament.css: 2 px hvid ramme på alt klikbart ved tastaturfokus og en accentring på felter (`:where()`, så produkternes egne fokusstile vinder) |

### Huller
| # | Fund | Værdi | Indsats | Status |
|---|---|---|---|---|
| G1 | **TV-pausen og "ingen aktiv kamp"** har stadig det gamle udtryk og blev ikke tegnet om sammen med layout A. | Høj | M | ☑ Pausen står på tavlen (layout A): navne og sæt bliver, én stor nedtælling erstatter pointfeltet, headeren siger "PAUSE · 3. SÆT NÆSTE" med en fremdriftsstreg; i pausen ved 11 står stillingen i sættets boks. Ledig bane: ét kort med banenummer, LEDIG og QR glider rundt (ca. 15 px/s). Planner før der tælles: står stille, QR-koden større i bundbjælken |
| G2 | **Kampstatus-oversigten på storskærm** har små navne og tal set fra hallen — samme problem som TV'et havde før layout A. | Høj | M | ☑ Hvert banekort er et lille TV (layout A): status i toppen, navne i Bebas, stort pointtal, serv-streg, sætbokse; pause som nedtælling i højre side, afgjort grønt, venter stiplet. Højst 4 baner: 2 × 2 og ca. 40 % større. Holdkamp: holdstilling med logoer øverst, "spilles nu" som små TV-kort (1–2, 2 × 2, 3 × 2, ellers 5 kolonner — 13 i gang = 5 × 3), alle delkampe nederst med hvert sæt set fra hjemmeholdet (skjult, mens alle er i gang). batch/all sender nu serv med |
| G3 | **Markedsføringssiderne** (badmintonapp.dk, footballapp.dk) bruger ikke fundament.css; knapper og farver ligger for sig selv og glider over tid. | Middel | S–M | ☑ Begge salgssider henter fundament.css og bruger .btn-primary/.btn-secondary (.btn-lg i hero og bund): badminton med knapfladen #d23e57 (hvid tekst 4,6:1), football grøn med mørk tekst som appen. Egne knapregler fjernet; F4-fokusrammen kommer med |
| G4 | **Holdkamp- og turneringsdelen af admin** er bygget med ca. 420 inline-stilarter i `admin-script.js` — derfor dukker rester som F3 op. Flyt dem til klasser. | Middel | M–L | ☑ Bid 1 (18. okt.): komponenterne .maerke, .kamp-raekke, .formular-boks, .advarsel-boks, .felt-etiket og .tekst-daempet i admin-styles.css. Holdkampens delkamp-kort, manuelt resultat, blokeringerne, alle mærker og felterne bruger dem; 406 → 293 inline-stilarter. Bid 2: kamphistorik (.historik-gruppe/-raekke), holdkamp-panel og opsætning, turneringskort, tilføj/rediger kamp, auto-opdateringens statuslinje, import-lister og fremdrift + små hjælpeklasser (.raekke, .gitter-2, .luft-under-*, .tekst-*); 293 → 188. Bid 3: kamphistorikkens nøgletal (.statistik-kort), tomme lister (.tom-besked), knapstørrelser (.btn-sm/-lg i stedet for inline), felter og afstande; sæt-mærkerne i kamphistorikken tonede (F3); 188 → 130. Resten er beregnede værdier (planner-kalenderens positioner, vinderfarver, skjult/vist) og enkeltstående tabeller — de bliver inline med vilje |
| G5 | Småting: banevalget siger "Admin Panel", resten af appen "Admin". Football-login følger ikke E9-skabelonens opbygning. | Lav | S | ☑ "Admin Panel" → "Admin" (banevalget, sidetitel, tom-tekst). Football-login følger E9: titel = klubbens navn, undertitel "Log ind for at styre turneringer", label over felterne, grøn pilleknap i fuld bredde (.btn-lg) og tilbage-link (.login-tilbage); apex-advarslen i den fælles advarselsfarve i stedet for inline-gul |

---

## Mindre ting (samlet)

Lavet siden september: navnet i "Slet turneringen", kontrol af baneantallet, "Slet alle" sponsorer, besked til skærmene
ved sletning, import i én transaktion, oversigtens hyppige opslag, ødelagte rækker i `batch/all`, sluttiden efter
kampslut, Android-appens fejldialog og skærmslukning, grænse og kø i statistikken, pause når badmintonplayer afviser,
zoom på landingssiden og links mellem siderne.

- ☐ `admin-script.js` er på 5.328 linjer, selv om historik, holdkamp, turnering, planner og udstyr har fået egne filer.
  Opdeling er udskudt og tages kun op, hvis filen bliver et konkret problem.
- ☐ Browser-tablets: adgangen ligger i fanen (sessionStorage), og PWA'en starter på landingssiden. Åbnes tælleren fra et
  ikon på startskærmen i stedet for adgangslinket, mangler adgangen. Tablet-appen husker selv server og bane.
- ☐ Statistik: æ, ø og å bliver til "_" i navnet på CSV-filen.
- ☐ Football: den offentlige side tegnes forfra hvert 5. sekund. I admin venter opdateringen, mens et resultatfelt er
  valgt, men et tal, der er tastet og forladt uden at gemme, kan stadig forsvinde.
- ☐ Salgssidernes billeder gemmes et år i browseren. Et nyt billede skal have nyt navn eller `?v=`.
- ☐ Planneren er skjult for Google (`noindex`). Det er et valg, ikke en fejl.

---

## Forslag til rækkefølge (september 2026 — punkt 1–5 og 7 er lavet, se status ovenfor)

1. **Pakke A1–A7** (sikkerhed), med tests. Tjek A10, A11 og C8 på serveren.
2. **C1–C3** (overvågning og backup uden for serveren): lille indsats, stor tryghed.
3. **B1–B5** (tællerens forkerte resultater) og **B9–B12** (backup og holdkamp).
4. **Planner-småting før 14. november:** TP-kontrol, Fortryd, Liste-advarsel, dagsprogram til print, B21.
5. **B16–B20** (football-bracket) før næste stævne.
6. Derefter Pakke D efter hvad klubberne efterspørger. Resultat-eksport, "ret resultat", opgivet/W.O. og
   onboarding-arket giver mest for mindst.
7. **Design (Pakke E):** E1–E2 (fælles designværdier, én farve pr. betydning) før et redesign, derefter E5–E6
   (kontrast og TV-farver), så E8–E9 (knapper og login). Resten tages, når siderne alligevel røres.
