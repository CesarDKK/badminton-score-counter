# Holdopstilling — hjælp til holdledere

> Siden var åben på `opstilling.badmintonapp.dk` indtil december 2026. Nu er den en del af
> klubbens admin (`<klub>.badmintonapp.dk/hold/`) bag klubbens login — se [hold-site.md](hold-site.md).
> Det, der herunder står om adresse, DNS og åben adgang, gælder ikke længere.

Status: **alle ungdomsformater er bygget** (december 2026) — 4 spillere / 4 piger
(6 og 8 kampe), U9 3 spillere, 2+2, 4+2 (U17/U19 og U11) og 4+3, med point,
regeltjek og Auto. Sæsonfordeling pr. hold og klubbens overblik er også bygget. Ikke sat i drift endnu: DNS for
`hold.badmintonapp.dk` mangler, og sitet er kun afprøvet lokalt med
testdata (ét rigtigt profilopslag er kontrolleret mod parseren).

Selvstændigt site, hvor en holdleder kan sætte et lovligt hold til en holdkamp:
vælg klub og hold, kryds af hvem der kan, og få en opstilling — i hånden eller
med "Auto". Ingen login, alle klubber kan bruge det. Samme tilgang som
`statistik.badmintonapp.dk` (se `docs/statistik-site.md`).

Opstillingen tastes stadig i badmintonplayer.dk (§ 14 stk. 2: senest 15 min. før
start). Derfra importeres holdkampen i klubbens Badmintonapp som i dag. Sitet
skriver ikke til badmintonplayer.dk og starter ikke selv holdkampe.

Regelgrundlag: *Fælles reglement for ungdomsholdturneringen 2026/27*
(§ 7, 8, 9, 15, 17, 22). Voksenrækker kommer senere.

---

## Forløb for holdlederen

1. **Find klubben** (fritekst, som på statistik-sitet) → klubbens hold i sæsonen.
2. **Vælg hold** → rækken vises, fx "U13 A, 6400 (4 spillere)". Holdtype,
   aldersgruppe og pointloft aflæses af rækken; loftet for bedste spiller slås
   op i reglementets skema 1/1A.
3. **Vælg kamp** fra holdets kampprogram (valgfrit — bruges til overskrift og dato).
4. **Trup.** Forudfyldt med dem, der har spillet på holdet i sæsonen. Flere
   spillere tilføjes ved søgning på navn i klubben. For hver spiller vises:
   niveaupoint ved sæsonstart, aktuelle single-/double-/mixpoint, aldersgruppe
   og antal holdkampe på holdet i sæsonen.
5. **Kryds af, hvem der kan** → vælg "Auto" eller sæt selv.
6. **Resultat:** opstillingen i samme rækkefølge som badmintonplayer.dk's
   holdseddel, klar til at taste af efter, plus et link der kan deles.

## Regeltjek

Bygger videre på `frontend/js/holdkamp-formater.js` (`tjekOpstilling`), som
allerede kender antal kampe pr. spiller, makkerreglerne i 8-kampsmodellen og
U9-særreglerne. Nyt er alt med point:

| Regel | Kilde | Fejl eller advarsel |
|---|---|---|
| Holdets sum (de 4 bedste) og bedste spiller under loftet | § 9, niveaupoint 1/7 | Fejl |
| Manglende spiller tæller 20 % af holdets loft | § 22 stk. 1 e | Fejl |
| Singler i pointorden, doubler efter parrets pointsum | § 15 stk. 2, aktuelle kategoripoint | Fejl — men se næste linje |
| Piger, C-/C-D-/D-rækker og U9 på U11 må stilles efter vurderet styrke | § 15 stk. 3–4 | Kun advarsel |
| Egen aldersgruppe eller én over; højst 1 ældre spiller pr. kamp | § 8 | Fejl |
| 1. double stærkest; 4. double uden spillere fra 1.; 2.+3. nye makkere | § 15 stk. 9 | Fejl |
| Afbud: hvilke kampe tabes | § 22 | Vises |

Hver bemærkning nævner paragraffen. 6- eller 8-kampsmodel aflæses af puljens
tidligere holdsedler (`detectFormat`); kan ændres i hånden.

## Auto

Søgerummet er lille (højst 8 spillere), så alle lovlige opstillinger regnes
igennem. Der vises op til tre forslag:

- **Stærkest** — højeste samlede point i de kampe, der spilles.
- **Mest ligelig** — dem med færrest holdkampe i sæsonen spiller først.
- **Balanceret** — midt imellem.

Kun lovlige opstillinger foreslås. Kan der ikke stilles lovligt hold, forklares
hvorfor (fx "summen er 5240, loftet er 5100").

## Data fra badmintonplayer.dk

| Hvad | Kald | Antal |
|---|---|---|
| Klubbens hold, kampprogram, spillede holdsedler | `GetLeagueStanding` (findes i `stats/backend`) | genbruger statistik-cachen |
| Point og aldersgruppe pr. spiller | `GetPlayerProfile` | 1 pr. spiller |
| Søg spiller i klubben | `SearchPlayer` | 1 pr. søgning |

Bekræftet 13/12-2026: `GetPlayerProfile` giver uden login "Tilmeldingsniveau ved
sæsonstart", aktuelle point for single/double/mix med række (fx U15 M) og
spillerens holdkampe i sæsonen.

**Hensyn** — samme som statistikken, og samme kø:

- Sitet betjenes af den eksisterende `stats-backend`, ikke en ny container.
  Så deler de to sites én kø og én pause (700–1100 ms) mod badmintonplayer.dk;
  to containere ville fordoble trykket.
- Spillerprofiler caches (forslag: 12 timer; ranglisten opdateres ugentligt).
  En trup på 8 koster altså højst 8 kald, og kun første gang.
- Loft pr. IP på nye opslag, som `START_MAKS` i statistikken.
- Fra profilen gemmes kun: spiller-id, navn, klub, aldersgruppe og point.
  Tilknyttede brugerkonti (forældre), licens og turneringer smides væk.

### Kommende kampe

Kampprogrammet (subPage 3) har tid, hold og spillested for alle holdets kampe.
En kamp uden resultat, der først spilles en senere dag, har ingen holdseddel og
tages direkte fra programmet — uden et kald opstrøms. Den mærkes `kommende` i
rådata, så statistikken holder den ude af sine tal. En kamp med resultat, men
uden holdseddel (walkover), regnes som spillet.

Første prøve i prod (13/12-2026) viste, at kommende kampe manglede helt: de
blev smidt væk, fordi de ikke havde en holdseddel. Klubber, der er hentet før
rettelsen, får først kommende kampe med, når deres data fornyes (efter 24 timer).

### Spillede kampes holdsedler genbruges

En holdseddel pr. kamp er langt de fleste kald i en indsamling. En kamp, der er
spillet for mere end 7 dage siden (`BP_GENBRUG_DAGE`), og som står med samme
resultat i kampprogrammet som ved sidste hentning, hentes ikke igen: kampen og
dens spillere tages fra de gemte data. Nyere kampe hentes altid, fordi en
holdseddel kan blive rettet de første dage. Ændres et resultat senere, hentes
den kamp igen. Hæves dataversionen (`DATA_VERSION`), hentes alt forfra én gang.

## Opbygning

```
hold.badmintonapp.dk
   │  nginx (badminton-frontend)      /usr/share/nginx/opstilling
   └─ /api/*  →  stats-backend:3002   stats/backend (nye ruter under /api/opstilling)
```

- `opstilling/frontend/` — statisk side (HTML/CSS/JS), `robots.txt` med noindex.
- `stats/backend/` — nye moduler: spillerprofil (hent + parse + cache),
  pointregler (skema 1/1A som data), auto-opstilling.
- Regelmodulet `holdkamp-formater.js` deles, så reglerne kun står ét sted.
- **Ingen database og ingen login.** En opstilling gemmes i linket
  (spiller-id'er og pladser), ikke på serveren.
- DNS: `hold.badmintonapp.dk` oprettes i Cloudflare som de andre.

## Rækkefølge

1. Trup, point og regeltjek for **4 spillere / 4 piger (6 og 8 kampe)** og
   **U9 3 spillere**, med Auto.
2. Fordeling over sæsonen (hvem har spillet hvor meget, hvem sad over sidst) — **bygget**.
3. **Klubbens overblik** (se nedenfor): alle klubbens kampe i en periode med
   forslag til opstilling pr. hold — **bygget** (første udgave).
4. 2+2, 4+2 og 4+3 — **bygget** (se "De blandede formater").
5. Voksenrækker.
6. Evt. kobling til klubbens egen side (fx lyngby.badmintonapp.dk).

## Klubbens overblik (til ungdomsformand/klubleder)

Én side for hele klubben: vælg periode — **næste holdrunde**, **de næste
måneder** eller **hele sæsonen** — og få alle klubbens kampe i datoorden med
hold, modstander, sted og tid. Kampprogrammet har statistikken allerede.

For hver runde vises holdene side om side med et forslag til opstilling, og
her kommer de regler, som kun kan ses på tværs af hold:

- samme spiller sat på to hold i samme spillerunde (kun lovligt som reserve, § 17)
- to kampe samme dag, hvor tiderne overlapper
- 4+3-hold skal fyldes op fra oven (§ 15 stk. 7) — først når 4+3 er med
- hvem der ikke er sat på noget hold i runden

Auto fordeler her spillerne mellem holdene: hver spiller starter på det hold,
vedkommende plejer at spille på, og flyttes kun, hvis et hold ellers ikke kan
stilles lovligt. Forslag længere ude end næste runde er vejledende, fordi
kategoripointene ændrer sig fra uge til uge.

Kan skrives ud og hentes som CSV. Hvert hold kan åbnes i den almindelige
opstillingsbygger og rettes.

Belastning: en hel klub er mange spillere (Lyngby: ca. 190). Point hentes derfor
kun for de hold, der har kamp i den valgte periode, i baggrunden gennem samme
kø, og vises efterhånden som de kommer. Første opslag for en stor klub tager
nogle minutter; derefter ligger det i cachen.

### Sådan er overblikket bygget (første udgave)

- Knappen "Klubbens overblik" på holdlisten. Periode: næste holdrunde (ugen
  med den første kommende kamp), 30 dage, 3 måneder eller resten af sæsonen.
  Adressen (`vis=overblik&periode=…&pri=…`) kan deles.
- Hver spiller hører til sit **sædvanlige hold**: det, vedkommende har spillet
  flest holdkampe for. Et hold sættes kun med sine egne spillere, så ingen kan
  stå på to hold samme dag.
- Auto kører pr. hold pr. spilledag. Har holdet to kampe samme dag, bruges samme
  opstilling. Med "Jævn fordeling" tæller de, der sættes på, en holdkamp mere til
  næste spilledag, så der skiftes mellem dem, der sidder over.
- Hvert kort viser kampene, opstillingen, om den er lovlig, hvem der sidder
  over, og et link, der åbner holdet i opstillingsbyggeren med forslaget sat ind.
- CSV (semikolon, til Excel) og udskrift.
- Spillere, der har spillet på flere hold, står i en liste øverst.

**Ikke med endnu** i forhold til designet ovenfor:
- Spillere flyttes ikke mellem hold. Kan et hold ikke stilles med sine egne
  spillere, står årsagen på kortet, og holdet sættes i hånden.
- Tjek af overlappende kamptider og af 4+3 "fyldes op fra oven".
- Spillere med ukendt køn sættes ikke på blandede hold (vælges under "Åbn og ret").
- Rettelser i opstillingsbyggeren føres ikke tilbage til overblikket.

## Sæsonfordeling (pr. hold)

Panelet "Sæsonfordeling" i holdvisningen: én række pr. spiller i truppen med
holdkampe, enkeltkampe, singler, doubler (og mix), holdkampe på klubbens andre
hold, hvad spilleren spillede i hver holdkamp, og hvad den aktuelle opstilling
lægger oveni. Under tabellen nævnes dem med færrest holdkampe, dem der sad over
sidst, og dem der ikke er med i den aktuelle opstilling. Data kommer fra
`kampe[].spillere` i `/api/opstilling/klub` (ingen ekstra kald udadtil).

## De blandede formater (2+2, 4+2 og 4+3)

| Format | Kampe | Pr. spiller | Hold | Pointloft |
|---|---|---|---|---|
| 2+2 | 2 MD, 2 DS, 2 HS, 1 DD, 1 HD | højst 3, kun 1 i hver kategori | 2–4 drenge, 2–4 piger | skema 1A: holdet (2 bedste drenge + 2 bedste piger), bedste dreng, bedste pige |
| 4+2 U17/U19 | 1 MD, 1 DS, 3 HS, 1 DD, 2 HD | højst 2, den ene en ren double | 4–8 drenge, 2–4 piger | skema 1A (4 bedste drenge + 2 bedste piger) |
| 4+2 U11 | 2 MD, 2 DS, 4 singler, 1 DD, 2 doubler | højst 3: én MD, én DS/single, én DD/double | 2–6 drenge, 2–4 piger | intet for klubhold |
| 4+3 | 2 MD, 2 DS, 2 HS, 1 DD, 2 HD | højst 2, i to kategorier | 4–5 drenge, 3–4 piger | intet for klubhold |

- Opstillingen er en liste af pladser i holdsedlens rækkefølge (`pladsListe`,
  `ops.pladser`). De gamle formater bruger stadig `singler`/`doubler`; siden går
  gennem `pladsListe`/`hentPlads`/`saetPlads` for alle formater.
- En plads viser kun spillere af det rigtige køn (og dem med ukendt køn).
  Mixpoint har fået sin egen kolonne i truppen.
- Rækkefølgen tjekkes pr. kategori: single- og doublepoint som før, mixdouble
  efter parrets mixpoint. I U11 4+2 må en pige placeres efter vurderet styrke i
  de åbne singler og doubler (advarsel, ikke fejl).
- 4+3 og U11 4+2 tillader ingen ældre spillere (§ 8 stk. 3). Tallet i rækkens
  navn ("maks. 14000 p. holdfællesskab") gælder kun holdfællesskaber og bruges ikke.
- **Auto** sætter alle, der er krydset af, og giver to forslag: *Stærkest* og
  *Alle spiller* (alle kommer på banen, kampene fordeles jævnt). Er der færre
  spillere end pladser, står de laveste kampe tomme (§ 22). Køn skal være valgt
  for alle, og der må ikke være krydset flere af end holdet må have.
- 4+3: ranglisten fra onsdagen før runden (§ 15 stk. 7) hentes ikke — siden
  bruger de aktuelle point og skriver det som en note.
- Links til de blandede formater bruger `o=` (pladserne) i stedet for `s=`/`d=`.

## Klubbens spillere til holdet (sæsonstart)

Når ingen har spillet på holdet endnu, er truppen tom. Knappen "Find lovlige
spillere" i truppen bygger en liste at vælge fra:

- Kilder: klubbens holdkampe i **denne sæson** (alle hold) og i **sidste sæson**
  (`/api/opstilling/klub` med forrige sæson — samme indsamling som statistikken,
  nogle minutter første gang pr. klub, derefter i cachen).
- Kun spillere fra årgange, der kan komme på tale, slås op: i år gruppen under,
  egen gruppe og gruppen over; sidste sæson to grupper under til egen gruppe
  (de kan være rykket op). Højst 80 opslag.
- Point og aldersgruppe hentes for den aktuelle sæson, og `spillerStatus` i
  `opstilling-regler.js` sorterer i: må spille, skal tjekkes (køn ukendt, kan
  være med efter bogstav, har skiftet klub, point ikke hentet) og må ikke
  (for ung, for gammel, over loftet for bedste spiller, dreng på pigehold).
- Holdets samlede point tjekkes først, når holdet er sat.
- **Begrænsning:** spillere, der aldrig har spillet holdkamp for klubben (nye
  medlemmer, de yngste), findes ikke. De tilføjes med nummer eller link.

### Indsæt en liste (nye spillere og klubskiftere)

Ranglisterne på badmintonplayer.dk ligger bag et bot-tjek (browser-fingeraftryk,
cookie og evt. reCAPTCHA), så siden henter dem **ikke** selv. I stedet kan
holdlederen kopiere klubbens rangliste i sin egen browser og sætte den ind i
feltet "Eller indsæt en liste":

- `laesIndsat` i `opstilling-regler.js` finder spillernumrene i de links, der
  følger med i udklipsholderens HTML (`…/VisSpiller/#123`). Uden links genkendes
  navne blandt klubbens kendte spillere, og rene lister af numre eller links virker også.
- Tal i en tabel (placering, point) og spillernumre med fødselsdato (010203-04)
  bruges aldrig som opslag og gemmes ikke.
- De indsatte spillere slås op enkeltvis (højst 80 ad gangen) og lægges i samme
  liste som klubbens egne. Tre kolonner viser kilden: "Spillet i år",
  "Sidste sæson" og "Indsat liste".
- Ikke afprøvet mod en rigtig kopi fra ranglistesiden: om linkene dér har formen
  `VisSpiller/#nummer`, skal ses første gang, det bruges.

## Aldersgrupper (§ 8)

Spillerens aldersgruppe er den, ranglisten viser (fx "U15 M").

| Spiller i forhold til holdet | Resultat |
|---|---|
| Samme aldersgruppe | lovligt |
| Aldersgruppen under (fx U11 på U13-hold) | lovligt, uden loft på antal (stk. 1) |
| To eller flere grupper under (fx U9 på U13-hold) | fejl (stk. 1) |
| Aldersgruppen over (fx U15 på U13-hold) | højst 1 pr. holdkamp (stk. 2); pointene tæller med i loftet |
| To grupper over, U19 på U15-hold, senior | fejl (stk. 3 f-g) |
| Ældre på U9-hold | fejl (stk. 3 c) |
| Én gruppe over på 4+3 eller U11 4+2 | advarsel: kun lovligt for en aldersoprykket spiller, der efter fødselsår hører til holdets årgang (stk. 3 a, b og e) |

På et U17/U19-hold er både U17 og U19 egen aldersgruppe, og U15 er gruppen under.
Ranglisten viser ikke fødselsår, så en aldersoprykket spiller kan ikke kendes fra
en ældre. Derfor tjekkes stk. 3 d (en oprykket spiller må ikke spille i gruppen
over sin klassifikation) ikke.

## Sådan er trin 1 bygget

| Del | Fil |
|---|---|
| Side | `opstilling/frontend/` (`index.html`, `app.js`, `styles.css`) |
| Regler og Auto (browser + tests) | `opstilling/frontend/opstilling-regler.js` |
| Profil: hent, parse, cache, kø | `stats/backend/spillerprofil.js` |
| Klubbens hold til opstilling | `stats/backend/opstilling.js` |
| Ruter | `stats/backend/server.js`: `GET /api/opstilling/klub`, `POST /api/opstilling/point` |
| Tests | `stats/backend/tests/unit/opstilling*.test.js`, `spillerprofil.test.js` |

- **Tilføj spiller** søger i klubbens egne holdkampe (ingen kald ud af huset).
  En spiller, der ikke har spillet holdkamp i år, tilføjes med nummeret eller
  linket til profilen. `SearchPlayer` bruges ikke.
- **Auto** vælger blandt alle hold på det ønskede antal spillere. Hold uden
  forbehold går forud (fx under pointloftet frem for "lovligt efter bogstav").
  Rækkefølgen følger altid pointene; vurderet styrke må holdlederen selv sætte.
- **Advarsel frem for fejl**, hvor reglementet giver et skøn: C-/C-D-/D-/Dx-rækker
  (§ 15 stk. 4), en pige på et blandet hold (§ 15 stk. 3 a), U9 på U11 (§ 15
  stk. 3 c) og breddehold over pointloftet, som kan stilles efter bogstav (§ 9
  stk. 1 a).
- **Ikke med:** reserver (§ 17), regler på tværs af klubbens hold og
  holdfællesskaber (deres hold hedder ikke som klubben og findes ikke af
  indsamlingen).
- Kaldene mod badmintonplayer.dk står nu i én række (`throttle` i
  `badmintonplayer.js`), så profilopslag og statistikkens indsamling ikke kan
  sendes oven i hinanden.

Lokal afprøvning: `http://hold.localhost` i den lokale Docker-installation.

## Udvidelser efter første udgave

### Holdfællesskaber (§ 11)
- Et hold med skråstreg i navnet (fx "GSB/LBK 1") regnes som klubbens, når det står i en af klubbens rækker, og der
  kun er én kandidat efter filtrering på holdnummer og klubbens forbogstav (`findFaellesskab` i `harvest.js`).
  Er der flere kandidater, tages ingen — hellere et manglende hold end et forkert.
- Holdet mærkes "holdfællesskab", og fællesskabets loft (skema 1A: U11 4+2 8500, U13 4+3 11500, U15 14000, U17 16500)
  tjekkes som advarsel. Summen regnes af de bedste drenge og piger op til holdets grundtal; reglementet siger ikke
  entydigt, hvem der tælles, så teksten beder holdlederen tjekke med turneringslederen.
- Fællesholdets spillere fra de andre klubber vises under klubben — også i statistikken.

### Reserver (§ 17)
- Truppen har en kolonne "Reserve": Nej, Ja eller "for <spiller>" (en, der står i truppen uden kryds).
- Med en reserve på holdet må der højst være grundtallet af spillere (3/4 spillere), og i de blandede formater
  højst grundtallet for det køn, reserven har (stk. 3, 4, 5 og 7). I 4+3 skal reserven have lavere tilmeldingsniveau
  end den, der erstattes (stk. 6) — tjekkes kun, når det er valgt, hvem reserven er for.
- Afskriften skriver "(reserve)" ved navnet (stk. 2). Siden ved ikke selv, hvem der er reserve.

### Ændring af truppen: spørg om Auto
Når truppen ændres, mens der står en opstilling, spørger en dialog, om opstillingen skal opdateres med Auto:
- en spiller, der står på holdet, krydses af eller fjernes
- en spiller krydses på igen, tilføjes eller lægges ind fra "Find lovlige spillere"

Der spørges ikke, når opstillingen er tom, eller når den, der tages ud, ikke stod på holdet. "Ja" sætter Autos
første forslag ind og viser i en boks over pladserne, hvad der ændrede sig. "Nej" (eller Esc) lader opstillingen
være; boksen har stadig knappen "Opdatér med Auto". Er en ny spillers point ikke hentet endnu, venter "Ja" på dem.

### Husk i browseren
`localStorage`-nøglen `opstilling.v1` holder sidste klub, flyttede trupper og den sidste opstilling pr. hold og pr.
kamp. Linket går altid forud for det gemte. "Glem på denne enhed" i sidefoden sletter det hele.

### Del med holdet
En tekst til spillere og forældre: dato, tid, modstander, sted, hvem der er med, og opstillingen — uden point.
Deles med telefonens delefunktion eller kopieres.

### Modstanderens hold
`GET /api/opstilling/modstander` svarer kun ud fra mellemlageret og henter aldrig hos badmintonplayer.dk. Er
modstanderens klub ikke slået op, tilbyder panelet et link, der slår den op.

### 4+3: udtagelse (§ 15 stk. 7)
- Ranglisten fra onsdagen før runden kan ikke hentes: spillerprofilen giver kun dagens point, og ældre versioner
  ligger kun på den beskyttede ranglisteside. Siden skriver derfor onsdagens dato og bruger dagens point.
- Har klubben et højere 4+3-hold i samme aldersgruppe, advares der om spillere, der ligger mere end 50 point over
  deres kønsfæller på det højere hold i alle kategorier (stk. 7 a).

### Mixpoint for U13 og yngre
Ranglistereglementet § 6 (2026/27): "For U13 og yngre anvendes fælles ranglistegrundlag for double og mixed double."
Profilen har derfor ingen mixrække for dem, og `medMix` i `spillerprofil.js` bruger doublepoint som mixpoint.
En U13-spiller, der spiller i U15, kan få en egen mixværdi; står den i profilen, bruges den.

### Overblikket: trupper og regler på tværs
- "Trupper" viser, hvem der regnes med på hvert hold. Spillere kan flyttes, også til hold uden spillede kampe;
  det gemmes i linket (`tr`, `ud`) og på enheden.
- En opstilling, der er sat i byggeren til kampen på samme enhed, bruges i stedet for Auto.
- Står en spiller på to hold i samme uge, advares der (§ 17), og på samme dag vises begge kamptider.

### Pause ved afvisning
Svarer badmintonplayer.dk 403, 429 eller med en side, der ligner en spærring, stopper alle opslag i 60 minutter
(`BP_PAUSE_MINUTTER`). Gemte data vises stadig.

### Sæsonplan for ét hold
Panelet "Sæsonplan" i holdvisningen går holdets resterende spilledage igennem i rækkefølge. Hver dag sættes holdet
med Auto ("jævn fordeling") blandt dem, der er krydset af i truppen, og de, der sættes på, tæller med til næste dag.
En opstilling, der allerede er sat til en kamp på enheden, bruges som den er. "Åbn" sætter dagens forslag ind i byggeren.
Planen gemmes ikke; den regnes forfra ved hvert tryk.

### Kalenderfil
`R.kalender` laver en iCalendar-fil (.ics) i browseren: holdets kommende kampe fra holdvisningen, eller alle kampe i
perioden fra overblikket. Tiderne er dansk tid (`TZID=Europe/Copenhagen`), og hver kamp er sat til 2 timer, fordi
badmintonplayer.dk kun oplyser starttidspunktet. Filen er et øjebliksbillede og opdateres ikke, hvis en kamp flyttes.

### Fremdrift
- Første hentning af en klub har den store bjælke (som før).
- Er klubbens data over 24 timer gamle, vises de med det samme, og svaret har `job` med. En stribe øverst viser,
  hvor langt genhentningen er. På holdlisten skiftes data ud af sig selv; inde i et hold eller overblikket tilbydes "Indlæs dem".
- Point for truppen, overblikket og "Find lovlige spillere" har hver en lille bjælke.
- Statistiksiden viser samme stribe og skifter tallene ud, når hentningen er færdig.

### Telefon
Under 640 px er truppen en tabel uden single/double-kolonnen; resten ligger under "Ret". Fanerne fylder hele
bredden uden trinnumre. Sæsonfordeling og sæsonplan ruller sidelæns, men spillerens navn bliver stående. Felter er
16 px, så iPhone ikke zoomer ind.

### Statistik: holdfællesskaber
Fælleshold og spillere, der kun har spillet på et fælleshold, mærkes. Knappen "Uden holdfællesskaber" (`faelles=0`)
tager fællesholdene, deres kampe og deltagelser ud af alle tal og CSV-filer. Siden kan ikke se, hvilken klub en
spiller på et fælleshold kommer fra, så filteret fjerner også klubbens egne spilleres kampe på fællesholdet.

### Holdsiden i trin
Holdsiden er delt i faner, så den følger det, holdlederen laver:

| Fane | Indhold |
|---|---|
| 1 Spillere | Truppen, "Tilføj spiller" og — bag "Tilføj flere spillere" — "Find lovlige spillere" og "Indsæt en liste" |
| 2 Opstilling | Auto, pladserne og regeltjekket |
| 3 Del | Afskrift til badmintonplayer.dk, del med holdet, link, kalenderfil og udskrift |
| Sæsonen | Sæsonfordeling, sæsonplan og modstanderen |

- **Start:** et hold med opstilling åbner på Opstilling, ellers på Spillere. Fanen ligger ikke i linket.
- **Statuslinjen** (`#holdstatus`) står i den faste linje med fanerne og viser lovlig/ikke lovlig, holdets point mod
  loftet og antal satte pladser. Et tryk går til Opstilling.
- **Truppen** viser kryds, navn, niveau, single/double (og mix), holdkampe og "Ret". "Ret" slår en række ud med køn,
  point, reserve og "Fjern fra truppen". Mangler køn på et hold med drenge- og pigepladser, er rækken slået ud fra start.
- **Auto** sætter første forslag ind med det samme. Er der flere, skiftes der mellem dem med en vælger over pladserne.
- **Regeltjek ved pladsen:** `R.tjek` giver hvert fund `pladser` — numrene på de pladser, teksten nævner. Fejl og
  forbehold med en plads vises under den første af dem og giver farvet kant på alle; resten står i listen til højre.
- **Hjælpetekster** ligger bag "?" ved overskriften.
- Udskrift viser altid afskriften, uanset hvilken fane der er åben.

## Åbne punkter

- Køn bruges til drenge-/pigepladserne i de blandede formater. Det udledes af de holdsedler,
  statistikken allerede har: har spilleren spillet DS/DD, er det en pige;
  HS/HD en dreng. "4 piger"-hold giver også piger. Single/Double uden køn
  (4 spillere, U9) og MD siger ikke noget, så spillere uden andre kampe står
  som "ukendt" — dem vælger brugeren Dame/Herre for, og valget følger med i linket.
  Aldersgruppen fra ranglisten rækker til trin 1.
- Ældre ranglisteversioner (til 4+3, § 15 stk. 7) kan ikke hentes; der bruges aktuelle point.
- Holdfællesskabers loft og 4+3-udtagelsen er advarsler, ikke fejl (se "Udvidelser efter første udgave").
- Advarslerne på tværs af hold i overblikket er ikke prøvet i en browser med et rigtigt tilfælde.
- Privatlivspolitikken (`marketing/privatliv.html`) har afsnittet "Klubstatistik og holdopstilling".
