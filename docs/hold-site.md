# Holdleder — holdopstilling i klubbens admin

Holdopstilling begyndte som en åben side (`opstilling.badmintonapp.dk`, kort
`hold.badmintonapp.dk`). Siden december 2026 er den en del af klubbens egen
BadmintonApp: `<klub>.badmintonapp.dk/hold/`, bag klubbens login. Den åbne side
findes ikke længere; de gamle adresser sender til forsiden.

Selve opstillingsbyggeren (regler, Auto, sæsonplan, overblik) er beskrevet i
[opstilling-site.md](opstilling-site.md). Dette dokument beskriver, hvordan den
hænger sammen med klubbens admin.

## Trin

| Trin | Indhold | Status |
|---|---|---|
| 1 | Siden ind i klubbens admin, rettigheden "Holdleder", klubben vælges under Indstillinger | bygget |
| 2 | Opstillinger gemt i klubbens database, holdledere pr. hold, link til forældre pr. holdkamp | bygget |
| 3 | Kalender: hvem spiller hvornår, links til badmintonplayer.dk, holdets kalender til forældre | bygget |
| 4 | Bruttogruppe, holdledernes kontaktoplysninger, afbud pr. dag | bygget |

Aftalt med klubben: alle holdledere må rette alle hold (så de kan hjælpe
hinanden), bruttogruppen bygges automatisk ud fra holdkampene og ikke fra
klubbens side "Spillere", og forældre skal kunne se kalenderen uden login.

## Adgang

- **Rettigheden "Holdleder"** er en side-rettighed som de andre
  (`backend/config/klubBrugere.js`, nøglen `holdleder`). Den sættes med et
  flueben under super-admin → klubbens brugere, eller af klubben selv på siden
  "Brugere". En bruger med alle sider har den automatisk.
- Menupunktet **Holdleder** står i admin-menuen (gruppen "Klub") og fører til
  `/hold/`.
- En bruger, der **kun** er holdleder, sendes direkte til `/hold/` efter login.
- Uden login sender siden til klubbens login (`admin.html`). Sessionen er
  klubbens almindelige (`authToken` i fanens `sessionStorage`).

## Farver

Siden følger klubbens tema: den henter `js/theme-loader.js` som resten af
klubbens sider, og `opstilling/frontend/styles.css` peger grundstilens
variabler (`--primary`, `--red`, `--bg`, `--bg-raise`) over på temaets
(`--color-*`). Lyse accentfarver får mørk knaptekst (`--color-on-accent`).

## Klubben hos badmintonplayer.dk

Hvilken klub der hentes holdkampe og point for, vælges én gang under
**Indstillinger → Holdleder** (søg klubben; ét træf vælges med det samme, ved
flere trykker man på den rigtige). Det kræver adgang til
Indstillinger og gælder for alle klubbens holdledere. Valget ligger i klubbens
`settings` under nøglen `hold_bp_klub` som `{ id, navn }`.

Er klubben ikke valgt, siger holdleder-siden det og linker til Indstillinger,
hvis brugeren har adgang dertil.

## Data

Kampdata og point hentes stadig af stats-backenden (samme kø mod
badmintonplayer.dk som statistikken). Men opstillingsdelen af den er ikke
længere åben udefra:

```
browser → <klub>.badmintonapp.dk/api/hold/data/opstilling/klub
        → backend (login + 'holdleder')  → stats-backend /api/opstilling/klub
```

- `backend/routes/hold.js` slipper kun de kald igennem, siden bruger
  (`seasons`, `clubs`, `jobs/<id>`, `opstilling/klub|modstander|point`).
- `statistik.badmintonapp.dk/api/opstilling/…` giver 404 i nginx.
- Backenden finder stats-backenden via `STATS_URL` (docker-compose).
- Brugerens adresse sendes med, så stats-backendens loft over nye opslag
  stadig gælder pr. bruger.

## Gemte opstillinger (trin 2)

For klubbens egen klub hos badmintonplayer.dk gemmes alt i klubbens database
(migration 064, `hold_opstillinger` og `hold_holdledere`). Åbner en holdleder en
anden klub (fx en modstander), huskes den kun i browseren som før.

- **Én række pr. hold** (`kamp_nr = ''`): holdets stand — trup, afkrydsninger,
  rettede point — som sidens egen adresse-streng (`q`).
- **Én række pr. holdkamp**: format, opstilling og de navne, der skal til for at
  vise den. En kamp får først en række, når holdlederen ændrer opstillingen
  efter at have valgt kampen, eller markerer den som sat.
- **Alle holdledere må rette alle hold.** `version` tæller op ved hver gemning.
  Sender en klient en gammel version, får den 409 med den gemte udgave, og
  siden fletter eller spørger (se Gemmekøen).
- **Ingen kladde/sat.** En opstilling er bare gemt. Et trin med "Markér som
  sat" blev bygget og fjernet igen, fordi det var for omstændeligt.
- **Adressen** peger kun på hold og kamp, så en genindlæsning viser det gemte.
  En adresse med en opstilling i (overblikkets "Åbn og ret") går stadig forud.
- **Holdlisten** viser holdledere pr. hold og, hvis næste spilledag har en gemt
  opstilling, hvem der sidst ændrede den. Hold uden gemt opstilling får
  ingen markering — ikke alle hold sættes i systemet.
- **Overblikket og sæsonplanen** bruger de gemte opstillinger frem for Auto.
- Gemning sker 0,9 sekund efter sidste ændring, og straks når der skiftes kamp
  eller hold, eller fanen skjules.

### Gemmekøen (hold-hjaelp.js)

Hver ændring lægges straks i en kø sammen med den udgave, den bygger på, og sendes efter
et øjeblik. Skift af kamp eller hold, et langsomt net og en lukket fane taber derfor ikke noget:

- Uden net prøves igen hvert 5. sekund, og når nettet er tilbage. Det, der ikke er sendt, ligger i
  `localStorage` (`opstilling.koe.v1`, højst 24 timer) og sendes, næste gang samme bruger åbner siden.
- **Holdets stand** (trup, rettede point, køn, reserver) flettes af sig selv, når to har rettet den.
  Opstillingen til en holdkamp står kun i kampens egen række, så to holdledere på hver sin kamp
  aldrig er i konflikt.
- **Samme holdkamp** rettet af to: banneret "Brug deres" / "Behold mine" gælder kun den kamp.
- At åbne en kamp gemmer aldrig noget. Er den gemt med 6 eller 8 kampe, skifter siden til den model.

### Link til spillere og forældre

`/hold/kamp.html?k=<kode>` er en åben side for én holdkamp
(`GET /api/hold/delt/:kode`). Samme model som adgangslinkene til tablets og TV:
koden er adgangen, og linket kan kun det ene.

- Viser opstillingen, **som den sidst blev gemt** (`del_data`): holdet,
  dagens kampe med tid og sted, hvem der er med, hvem der sidder over, og hvem
  der spiller hvad. Ingen point, ingen spillernumre. Er holdet tomt, viser
  linket ingenting.
- Ét link pr. holdkamp. Det er det samme link, der følger med, når opstillingen
  ændres.
- Koden er 32 tilfældige bytes. Linket virker til og med 7 dage efter
  kampdagen (`del_udloeber`), og "Stop deling" dræber det straks.
- Den natlige oprydning (`scheduler.js`, kl. 03.15) fjerner udløbne koder og
  sletter opstillinger, hvis kamp er over 400 dage gammel
  (`config/holdOpstilling.js`).
- Højst 60 opslag i minuttet pr. adresse.

Tabellerne indeholder børns navne og er ikke med i klubbens backup.

### Afkrydsning pr. holdkamp
"Hvem kan spille?" gælder den valgte holdkamp, ikke hele holdet. Kampens række i
`hold_opstillinger` har `data.fra` (spillernumre, der ikke kan), og den gemmes også,
når der endnu ikke står nogen på holdet. En kamp uden noget gemt starter med alle
krydset på — eller med samme afkrydsning som en anden holdkamp samme dag. Rækker
gemt før dette har ingen `fra` og bruger holdets gamle afkrydsning (`fra` i standen),
som ellers kun gælder "Ingen bestemt kamp". Linjen over truppen viser, hvilken kamp
afkrydsningen hører til, med knapper til forrige og næste kamp.

## Kalender (trin 3)

Knappen "Kalender" på holdlisten (`?vis=kalender`) viser alle klubbens
ungdomsholdkampe pr. uge og dag: tid, hold, modstander, hal, holdleder og
resultat.

- **Hvem spiller:** en spillet kamp viser holdsedlen; en kommende kamp viser
  den opstilling, en holdleder har gemt (trin 2). Hold, der sættes direkte på
  badmintonplayer.dk, står uden navne — det er ikke en fejl.
- **Én spiller, ét hold pr. spillerunde.** En runde er ugen mandag–søndag.
  Står samme spiller på to hold i en uge, der ikke er spillet færdig, vises en
  advarsel øverst i ugen (reserve efter § 17 nævnes). Overblikket bruger samme
  ugeopdeling.
- **Links til badmintonplayer.dk:** kampen (`#5,<sæson>,,,,,<kampnr>,,`) og
  puljens stilling (`#2,<sæson>,<pulje>,<årgang>,<region>,,,,`). Adressen følger
  sidens egne parametre; puljens numre kommer med fra indsamlingen (`puljer`).
- **Filtre:** kommende / hele sæsonen / spillede, hold og spillernavn.
  Kalenderfil med de viste kommende kampe.

### Holdets kalender til forældre

`/hold/kalender.html?k=<kode>` er en åben side for ét hold
(`GET /api/hold/kalender/:kode`, tabellen `hold_kalenderlinks`, migration 065).

- Ét link pr. hold pr. sæson — ikke hele klubben, så der deles færrest mulige
  børns navne pr. link.
- Viser holdets kampe, resultater, hvem der spillede, og den gemte opstilling
  til kommende kampe. Ingen point, ingen spillernumre, ingen andre hold.
- Virker til og med 31. juli efter sæsonen. "Nyt link" gør det gamle ugyldigt;
  "Stop deling" fjerner det. Udløbne links slettes af den natlige oprydning.
- Kampprogrammet læses fra stats-backenden med `passiv=1`: der svares kun ud
  fra det, der allerede er hentet, så et kalenderlink aldrig kan sætte opslag
  hos badmintonplayer.dk i gang. Svaret gemmes 5 minutter i backenden.

## Bruttogruppe, kontakt og afbud (trin 4, migration 066)

**Kontaktoplysninger** (`hold_kontakter`): navn, telefon og mail pr. holdleder (brugernavn).
Holdlederne må rette hinandens. Vises i panelet "Holdledere" på holdlisten, ved holdets
"Holdleder: …" og i kalenderen — aldrig på forældrenes links.

**Afbud** (`hold_afbud`): spiller, fra og med, til og med, valgfri note, hvem der noterede det.
Gælder på tværs af klubbens hold og noteres kun af holdlederne (truppen → "Ret" → "Afbud …",
eller i bruttogruppen). Følger:
- truppen: spilleren krydses af til kampe på de dage og får mærket "afbud" (kan krydses på igen
  i hånden — så står der "men krydset på");
- klubbens overblik og sæsonplanen: Auto springer spilleren over de dage;
- kalenderen: "Afbud: …" under dagen, og en advarsel, hvis spilleren alligevel står på et hold.
Afbud over et år gamle fjernes af den natlige oprydning (`rydHold`).

**Bruttogruppen** (`?vis=brutto`) bygges i browseren — der gemmes ingen spillerliste:
dem, der har spillet ungdomsholdkamp for klubben i sæsonen, dem fra sidste sæson (når den er
hentet: "Tag sidste sæsons spillere med") og dem, en holdleder selv har lagt i en trup (`t` i
holdets stand). Pr. spiller: gruppe, niveau, single/double, sædvanligt hold, holdkampe, sidst
spillet og status i den valgte runde (uge): sat på et hold (gemt opstilling), afbud eller ledig.
Point hentes for de viste, højst 80 nye ad gangen. "Læg i trup …" åbner holdet med spilleren
lagt i truppen.

"Kopiér link til holdledere" på fanen Del er fjernet: alle holdledere ser det samme hold i klubben.

## Næste kampe, reserve, historik og kalenderabonnement (migration 073)

**Næste kampe** øverst på holdlisten: egne holds kampe de næste seks uger, og om holdet er sat,
mangler pladser eller har en spiller med afbud.

**Find reserve** foreslår klubbens spillere til en plads ud fra køn, alder, point, afbud og om
de allerede er på et andet hold i samme runde. Mangler der point, hentes de først, når
holdlederen trykker på knappen (højst 30 spillere).

**Historik** (`hold_historik`): de seneste fem udgaver af en opstilling. Der gemmes en ny udgave,
når en anden person retter, eller der er gået 10 minutter siden sidst — ikke ved hver lille
ændring. "Brug denne" lægger en udgave tilbage. Ryddes sammen med opstillingerne (`rydHold`).

**Abonnement** (`GET /api/hold/kalender/:kode.ics`, `config/kalenderfil.js`): holdets kampe i
telefonens kalender. Uden spillernavne, og med samme `passiv=1` som siden, så en telefon, der
henter igen og igen, aldrig sætter opslag i gang. Er der ingen kampe at vise, svares 503, så
telefonen beholder dem, den har.

### Hvor friske er data?

Holdkampe fornyes, når en holdleder åbner siden, og det
gemte er over 24 timer gammelt; point efter 12 timer. De gamle data vises med
det samme, og en fast bjælke nederst siger, hvor gamle de er, og hvor langt
hentningen af de nye er. På holdlisten skiftes data ud af sig selv (og bjælken
siger det). Inde i et hold eller i overblikket ændres intet, før brugeren
trykker "Indlæs de nye" — opstillingen bevares.

Hold, hvis forældre har et aktivt kalenderlink, får kampdata hentet på faste tider
(`config/holdOpdatering.js`, startes i `scheduler.js`): kl. 05:23, og kl. 20:37 på de dage, et delt
hold spiller. Forældrenes egen side starter aldrig et opslag; den viser, hvornår data er hentet.

Fejler et enkelt opslag, bruges det, vi vidste sidst, eller kampprogrammet, så kampen ikke
forsvinder — og data regnes kun for friske i 3 timer i stedet for 24.

## API (routes/hold.js)

| Kald | Adgang | Svar |
|---|---|---|
| `GET /api/hold/mig` | holdleder | `{ brugernavn, bpKlub, kanIndstille }` |
| `GET /api/hold/bp-klub` | holdleder eller indstillinger | `{ bpKlub }` |
| `GET /api/hold/klubsoegning?q=` | holdleder eller indstillinger | klubber hos badmintonplayer.dk |
| `PUT /api/hold/bp-klub` | indstillinger | gemmer `{ id, navn }`; `{ id: null }` fjerner valget |
| `* /api/hold/data/…` | holdleder | videre til stats-backenden |
| `GET /api/hold/opstillinger?saeson=` | holdleder | alt gemt i sæsonen: `{ hold: { noegle: { stand, kampe, ledere } }, brugere, mig }` |
| `PUT /api/hold/opstillinger` | holdleder | gemmer holdets stand eller en holdkamps opstilling; 409 ved gammel `version` |
| `DELETE /api/hold/opstillinger` | holdleder | fjerner en holdkamps opstilling |
| `POST` / `DELETE /api/hold/opstillinger/del` | holdleder | laver / stopper linket til forældre |
| `GET /api/hold/opstillinger/historik?saeson=&hold=&kampNr=` | holdleder | de seneste fem udgaver af en opstilling |
| `PUT /api/hold/holdledere` | holdleder | hvem har holdet |
| `PUT /api/hold/kontakt` | holdleder | navn, telefon og mail på en holdleder (`brugernavn` udeladt = én selv) |
| `POST` / `DELETE /api/hold/afbud` | holdleder | noter / fjern et afbud (`{ saeson, spiller, navn, fra, til, note }` / `{ id }`) |
| `GET` / `PUT /api/hold/holddannelse` | holdleder | klubbens plan for sæsonens hold (`?saeson=` / `{ saeson, data, version, tving? }`) — 409 med den gemte plan, når en anden har gemt imens |
| `GET /api/hold/delt/:kode` | åben | holdkampens gemte opstilling, uden point |
| `POST|DELETE /api/hold/kalenderlink` | holdleder | lav, forny (`forny: true`) eller stop holdets kalenderlink |
| `GET /api/hold/kalender/:kode.ics` | åben | holdets kampe som kalenderabonnement, uden spillernavne |
| `GET /api/hold/kalender/:kode` | åben | holdets kampe i sæsonen, uden point |

## Filer

- Siden: `opstilling/frontend/` — kopieres ind i klubbens site under `/hold/`
  af `Dockerfile.frontend`.
- Menu og Indstillinger: `frontend/admin.html`, `frontend/settings.html`,
  `frontend/settings-script.js`.

## Test

- Unit: `backend/tests/unit/hold.test.js`.
- Integration: `backend/tests/integration/98-hold-opstillinger.test.js`, `99-hold-kalender.test.js`
  (gemning, 409 ved samtidige ændringer, sat, linket og dets udløb, holdledere,
  isolation mellem klubber).
- Integration: `backend/tests/integration/97-hold.test.js` (401/403 pr.
  rettighed, valg af klub, hvilke data-kald der slipper igennem, isolation
  mellem klubber). Stats-backenden kører ikke i testen, så selve
  viderestillingen af data er ikke dækket.

## Spillede holdkampe og "Flest i kamp"

- **Spillet holdkamp:** vælges en spillet kamp med holdseddel, vises opstillingen, som den står på
  badmintonplayer.dk (`opsFraSeddel`), og pladser, krydser og Auto er låst. Intet gemmes for kampen.
  "Brug som udgangspunkt for næste kamp" kopierer opstillingen til holdets næste kamp. Walkover
  (resultat uden holdseddel) vises tom. Regeltjekket bruger dagens point, ikke dem på kampdagen.
  Resultatet pr. enkeltkamp findes ikke i data — kun holdkampens resultat.
- **Fordelingstal (`fordelingTal`)** pr. spiller ud fra holdets spillede kampe: `muligheder` (kampe,
  spilleren kunne have spillet — ikke dem med afbud eller uden kryds, og ikke før spillerens første
  kamp på holdet), `holdkampe`, `enkelt` (singler + doubler), `over` (siddet over), `overSidst` og
  `rate` (enkeltkampe pr. 100 muligheder). Kun dette hold tæller.
- **Auto-forslaget "Flest i kamp"** (`ctx.fordeling`, type `fordeling`): vælger dem, der har siddet
  over flest gange (ekstra vægt til dem, der sad over sidst), og giver de ekstra kampe til dem med
  lavest `rate`. Vises først, når holdet har spillet, og falder sammen med de andre forslag, når
  truppen ikke er større end holdet. Prisen står ved forslaget ("X point lavere end Stærkest").
- **"Skal spille":** flueben under "Ret" på en spiller. Auto tager altid spilleren med til den valgte
  kamp. Gemmes ikke og nulstilles ved kampskift.
- **Sæsonplanen** bruger "Flest i kamp" og regner sine egne dage med videre.

## Auto i baggrunden

Auto-knappen og "Opdatér med Auto" regner i en Web Worker (`auto-worker.js`), så siden ikke fryser.
Efter 0,4 sekund vises en fremdriftslinje. Beregningen stopper efter højst 10 sekunder
(`AUTO_MAX_MS`, `valg.fristMs`); så er forslagene de bedste af dem, der blev regnet igennem, og det
står under knappen. Uden Worker regnes der i selve siden med fristen på 4 sekunder. Klubbens
overblik og sæsonplanen regner stadig i siden.

## Hjemme og ude: klubbens hjemmehal

"Hjemme" betyder, at kampen spilles i klubbens egen hal — ikke at holdet står først i
kampprogrammet (fællesstævner giver "hjemmekampe" i andre haller, og udehold kan spille i egen hal).

- **Hallen findes automatisk** (`findHaller`): den hal, flest af klubbens hjemmehold spiller i
  (mindst 2 kampe). Banegruppen til sidst i stedet ("Hallen 1-2") regnes ikke med (`halNoegle`).
- **Kan vælges** under Indstillinger → Holdleder (`PUT /api/hold/hjemmehal`, indstillingen
  `hold_hjemmehal`, op til 4 haller adskilt af komma). Er intet valgt, viser feltet den fundne hal
  (`GET /api/hold/hjemmehal` → `{ haller, fundet }`, kun ud fra det, stats-backenden allerede har hentet).
  Det fundne gemmes aldrig: det følger kampprogrammet og kan ikke overskrive klubbens eget valg.
- **Mærket** "hjemme"/"ude" i kalenderen, på forældrenes sider og i "Del med holdet" følger hallen.
  Hallen vises som den står i kampprogrammet (ingen ekstra tekst, når et hjemmehold spiller i en
  anden hal — Jesper 2026-12-18: den forvirrede mere end den hjalp). Uden kendt hal
  eller sted bruges kampprogrammets hjemmehold.
- Logikken står to steder og skal holdes ens: `backend/config/holdOpstilling.js` og
  `opstilling/frontend/app.js` (`klubHaller`, `kampSted`).

## Ét link til forældre

Holdets kalenderlink ("Holdets link til spillere og forældre") er det eneste link, der laves:
spillede kampe vises med opstillingen fra holdsedlen (`seddelLinjer` i `bygKalender`), kommende
kampe med den gemte opstilling (`del_data`, som gemmes ved hver gemning). Linket pr. holdkamp
tilbydes ikke længere; panelet vises kun for en kamp, der allerede har et link, så det kan kopieres
eller stoppes, og den åbne rute `/api/hold/delt/:kode` virker stadig for dem.

## Hvornår forældre ser opstillingen

Klubbens indstilling `hold_vis_opstilling` (Indstillinger → Holdleder; `GET`/`PUT /api/hold/vis-opstilling`):
`altid` eller minutter før kampstart (`H.VIS_VALG`), standard 15 — fristen for indtastning på
badmintonplayer.dk (ungdomsreglementets § 14, stk. 2). Før tidspunktet sender de åbne ruter
(`/api/hold/kalender/:kode` og `/api/hold/delt/:kode`) kun, hvem der er udtaget og sidder over, i
navneorden, og `opstillingFra` (dansk tid) i stedet for `linjer` — opstillingen forlader ikke
serveren. Spillede kampe står altid med holdsedlen. Uden klokkeslæt regnes fra midnat; en enkeltkamps
link uden `kamp_dag` holdes skjult. Logikken: `opstillingVises`, `deltVisning` og `bygKalender` i
`backend/config/holdOpstilling.js`.

## Browserens "tilbage"

Holdleder-siden er én side, hvor visningerne skiftes ud. For at "tilbage" og "frem" i
browseren virker, lægger siden et trin i historikken (`navSynk` i `app.js`), når
**visningen** (holdliste, hold, kalender, bruttogruppe, overblik), **holdet**,
**holdkampen** eller **fanen** skifter. Krydser, pladser, Auto og filtre retter kun det
nuværende trin. Flere skift i samme handling samles i ét trin. `navTilbage` (popstate)
gemmer det, der venter, og genskaber den visning, adressen peger på; fanen står i
adressen som `f`.

## Holddannelse (migration 068)

Knappen **Holddannelse** på holdlisten: hvilke hold skal klubben tilmelde i sæsonen,
og hvem skal på dem. Reglerne og Auto ligger i `opstilling/frontend/holddannelse.js`
(ren logik, testes fra Node); visningen ligger i `app.js` (`visDannelse`, `tegnDannelse`).

- **Spillerne** er bruttogruppen (sæsonens og sidste sæsons holdkampe, og dem
  holdlederne har lagt i en trup) plus spillere tilføjet med nummer eller profil-link.
  Point er tilmeldingsniveauet ved sæsonstart; point, aldersgruppe og køn kan rettes
  pr. spiller ("Ret") og gemmes i planen.
- **Ønskede hold** vælges fra rækkerne i skema 1 og 1A. Holdene står og nummereres i
  styrkeorden (§ 12): 4+3, 4+2, 2+2, 4 spillere, 4 piger — og derefter efter række.
- **En spiller står kun på ét hold** (§ 10 stk. 3). Sættes en spiller på med hånden,
  låses vedkommende; Auto flytter ikke låste spillere.
- **Holdfællesskab**: holdet får klubbens eget antal pladser og de andre klubbers
  niveaupoint. Det vises som "ikke færdigt", og manglende spillere er ikke en fejl.
- **Tjek af en trup** er ikke det samme som tjek af en holdkamp: de bedste (4, eller
  pr. køn i 2+2/4+2/4+3) tæller mod loftet, flere fra aldersgruppen over er kun en
  advarsel ("højst 1 pr. holdkamp"), og der regnes ingen strafpoint for manglende
  spillere (§ 22 gælder holdkampen). Bedste-loft, alder og køn er fejl.
- **Auto** fylder holdene ét ad gangen i styrkeorden: de tællende spillere vælges, så
  summen bliver størst mulig under loftet (præcis beregning, ikke et skøn); ved samme
  sum vælges de stærkeste enkeltspillere. Ekstra pladser fyldes med de stærkeste, der
  ikke ændrer på, hvem der tæller. Auto bruger kun holdets egen aldersgruppe og kun
  spillere med kendte point — oprykninger laves ved at sætte spilleren på holdet.
- **Foreslå hold ud fra truppen** (`HD.foreslaa`): bruger de spillere, der ikke står
  på et hold. Pr. aldersgruppe, stærkeste spiller først: holdet lægges i den laveste
  række, hvor spilleren må være med (bedste-loftet), og fyldes med de stærkeste, der
  holder rækkens loft; giver rækken ikke et fuldt hold, prøves rækken over. Et hold
  oprettes, når der højst mangler én spiller. Kun hold med 4 spillere (U9: 3) —
  4+3, 4+2, 2+2, pigehold og holdfællesskaber opretter klubben selv først.
- **Plan pr. sæson**: den aktuelle eller den næste. Planen gemmes i `hold_holddannelse`
  (én række pr. klub og sæson, JSON, `version` mod overskrivning) og slettes af den
  natlige oprydning, når den ikke er rørt i 400 dage.

Ikke med i første version: faste makkere, søskende og ønsker om kampdage, og
overførsel af planen til holdenes trupper.

Test: `stats/backend/tests/unit/holddannelse.test.js` (regler og Auto, opdigtede
spillere) og `backend/tests/integration/99e-hold-holddannelse.test.js` (API).

### Udgaver (migration 069)

Planen findes i to udgaver pr. klub og sæson (`udgave` 1 = A, 2 = B i tabellens nøgle;
API'et tager `udgave` i query/body, og uden den er det 1). `data.navn` (højst 40 tegn) er
udgavens navn. Siden henter begge, viser den valgte (`hu=2` i adressen for B) og
sammenligner dem nederst: antal hold pr. aldersgruppe, spillere på hold, ikke placeret,
hold der mangler spillere, hold over loftet, mindste luft til loftet og hvem der står
forskelligt. "Kopiér udgave X hertil" gør den viste udgave til en kopi af den anden.
Rettelser om spillerne (`manuel`) og tilføjede spillere (`ekstra`) flettes ind fra den
anden udgave, når siden åbnes, så de kun skal laves ét sted. `ude` er pr. udgave.

### Forslag med flere holdtyper

`HD.foreslaa(plan, spillere, typer)`: uden `typer` kun hold med 4 spillere (U9: 3). Med
`typer` (flueben på siden: `4+3`, `4+2`, `2+2`, `4piger`) laves først — i § 12's orden og
kun som fulde hold — ét 4+3 og ét 4+2 pr. aldersgruppe med de stærkeste drenge og piger,
derefter 2+2-hold, så længe der er spillere af begge køn, og pigehold af de piger, der er
tilbage. Resten går på hold med 4 spillere som før. Grupper ("sat sammen") følges ad.

### Udskrift

"Udskriv" bygger `#hdPrint` (direkte under `<body>`) og kalder `window.print()`: først
listen over de hold, der skal tilmeldes på badmintonplayer.dk, derefter hvert hold med
spillere og til sidst de ikke-placerede. Den læser kun planen.

### Mangler oplysninger

Øverst i Holddannelse står en boks med de spillere (ikke "ikke med i år"), der mangler
aldersgruppe, køn eller niveaupoint, med felter til at udfylde det på stedet (gemmes i
`plan.manuel`). Uden aldersgruppe eller niveaupoint kommer en spiller ikke med i Auto og
forslaget; uden køn ikke på pigehold og hold med drenge- og pigepladser.

### Sat sammen (`plan.sammen`)

Spillere, der skal på samme hold: `sammen: [{ id: 'g1', spillere: [id, …], ned?: true }]`
(højst 40 grupper á 2–8 spillere; en spiller kun i én gruppe). Gruppen hedder efter
id'et: g1 = A, g2 = B.

- **Garanti:** Auto og "Foreslå hold" placerer gruppen samlet eller slet ikke. Kan den
  ikke stå samlet noget sted, bliver alle dens spillere "ikke placeret" med grunden.
- **Hvor:** på det hold, gruppens bedst placerede spiller ville være havnet på uden
  gruppen — eller det første hold derefter, hvor hele gruppen er lovlig (alder, køn,
  bedste-loft, pladser, holdets loft). Gruppen går forud for styrke; Auto skriver, hvor
  mange point holdet bliver svagere.
- **To aldersgrupper:** de yngste rykkes op på den ældstes hold (§ 8 stk. 1), og det
  står som info på gruppen og på holdet. Med `ned: true` står gruppen i stedet på de
  yngstes hold med den ældre som holdets ene ældre spiller (§ 8 stk. 2) — kun muligt
  med én ældre i gruppen og ikke i 4+3, U11 4+2 og U9.
- **Med hånden:** flyttes, tages af eller låses én fra gruppen, følger resten med.
  Er der ikke plads eller point til alle på holdet, flyttes ingen.
- En gruppe står altid samlet på ét hold eller helt uden for holdene; sættes spillere
  fra forskellige hold sammen, tages de af holdene.
