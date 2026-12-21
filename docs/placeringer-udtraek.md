# Udtræk af placeringer (1., 2. og 3. pladser)

En klubs medaljepladser i en periode som Excel-ark: individuelle turneringer
og holdturneringen, hentet fra badmintonplayer.dk.

## I super-admin

Kortet **Placeringer (udtræk til Excel)** på `admin.badmintonapp.dk`: søg
klubben frem, vælg fra- og til-dato, og tryk *Lav udtræk*. Kørslen foregår på
serveren og fortsætter, selv om siden lukkes; det færdige udtræk lægger sig på
listen *Gemte udtræk*, hvor arket kan hentes, køres igen eller slettes.

*Se statistik* på et gemt udtræk åbner `super-placeringer.html`: nøgletal,
medaljer pr. måned, årgang, kategori og spiller, holdturneringen og hver
turnerings placeringer — med filter på årgang og knap til Excel-arket. Siden
viser samme data som arket (`/api/super-admin/placeringer/data/:id`).

Kun super-admin kan bruge det:

- `backend/routes/superPlaceringer.js` kræver super-admin-login og sender
  kaldene videre til stats-backenden.
- Stats-backenden (`/api/intern/placeringer/…` i `stats/backend/server.js`)
  kræver nøglen `STATS_INTERN_NOEGLE`, som begge containere får fra `.env`.
  `deploy.sh` laver den selv; der skal ikke sættes noget op. Statistiktjenesten
  er offentlig og får derfor aldrig `JWT_SECRET`.
- nginx svarer 404 på `/api/intern/` på statistik-sitet.

Udtrækket deler kø med statistiksidens indsamlinger, så der kun er ét job ad
gangen, der taler med badmintonplayer.dk.

## Det, der gemmes

Alt ligger på stats-backendens volumen (`stats_cache`), under
`/data/cache/placeringer/` — ikke i databasen og ikke i git:

- `t-<turnering>.json`: turneringens rækker med klublister og de kategorier,
  nogen har bedt om, med nr. 1–3 for **alle** klubber. Filerne er ikke bundet
  til én klub, så et udtræk for en anden klub genbruger dem. En turnering, der
  sluttede for over en uge siden, hentes aldrig igen; nyere hentes forfra,
  fordi resultater kan blive rettet de første dage.
- `res-<klub>-<fra>-<til>.json`: de gemte udtræk. Excel-arket laves ud fra
  filen, når det hentes.
- Holdturneringen bruger statistiksidens almindelige klubdata
  (`klub-<id>-<sæson>.json`).

Mappen indeholder navne på spillere fra alle klubber. Slet den for at hente
alt forfra.

## Fra kommandolinjen

Samme udtræk uden om sitet (`stats/backend/placeringer.js` laver arbejdet
begge steder):

```
(cd stats/backend && npm install)
node scripts/placeringer/udtraek.js --klub 1095 --navn Lyngby --fra 2026-08-01
```

- `--klub` er klubbens nummer hos badmintonplayer.dk.
- `--til 2026-12-16` slutter perioden før i dag.
- `--kun individuelt` eller `--kun hold` kører kun den ene del.
- Arket og de hentede data lægges i `scripts/placeringer/data/` (ikke i git).

## Kilder

- **badmintonplayer.dk** er eneste kilde. Kaldene går gennem samme klient som
  statistiksiden (`stats/backend/badmintonplayer.js`): ét ad gangen med pause
  imellem, og en times stop, hvis vi bliver afvist. Første udtræk for en hel
  sæson er omkring 240 turneringer og tager cirka en time; derefter kun minutter.
- **Tournament Software hentes der ikke fra.** Deres `robots.txt` frabeder sig
  automatiske opslag på turneringssiderne (`/sport/`, `/tournament/`,
  `/player/`), og det respekterer vi. De fleste turneringer derfra bliver
  overført til badmintonplayer.dk og er derfor med alligevel — og fordi der kun
  er én kilde, kan samme turnering ikke komme med to gange. Turneringer, der
  *kun* ligger hos Tournament Software, mangler og må tilføjes i hånden.

## Sådan findes placeringerne

Individuelt (`stats/backend/turnering.js`, testet i `tests/unit/turnering.test.js`):

- Sæsonplanen giver periodens turneringer; hver turnerings rækker og
  kategorier (HS, DS, HD, DD, MD) gennemgås, når klubben har spillere med.
- Nr. 1 og 2 er vinder og taber af finalen. Nr. 3 er taberne af begge
  semifinaler — med mindre der er spillet en kamp om 3. pladsen.
- En række spillet som én pulje (alle mod alle) afgøres på vundne kampe, så
  sæt, så bolde.
- Kan kampene ikke afgøre en pulje (stævner i én stor pulje, eller flere puljer
  uden finale), bruges badmintonplayers egen puljestilling — kun for de puljer,
  klubben har spillere i. Ved flere puljer uden finale gælder placeringen i den
  enkelte pulje ("Pulje 3 af 6"), så der er en nr. 1 i hver pulje.
- Har en af de tre øverste spillet færre kampe end de andre, eller viser
  stillingen delte pladser, kommer kategorien på arket "Ikke afgjort".
- Veteranrækker og "Andet" er ikke med.

Holdturneringen (samme indsamling som statistiksiden, `harvest.js`):

- Kun **afsluttede** puljer: holdet mangler ingen kampe, og alle hold i puljen
  har spillet lige mange.
- Holdet står med sin placering, og spillerne er dem, der står på holdsedlerne
  i puljens kampe, med antal holdkampe.
