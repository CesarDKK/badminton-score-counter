# Udtræk af placeringer (1., 2. og 3. pladser)

Et job, der samler en klubs medaljepladser i sæsonen i et Excel-ark:
individuelle turneringer og holdturneringen. Det er et script, der køres i
hånden — det er ikke en del af sitet.

```
cd scripts/placeringer
npm install
node udtraek.js --klub 1095 --navn Lyngby --saeson 2026
```

- `--klub` er klubbens nummer hos badmintonplayer.dk, `--saeson` er sæsonens startår.
- `--fra 01-08-2026` flytter periodens start (standard: 1. august i sæsonen). Perioden slutter i dag.
- `--kun individuelt` eller `--kun hold` kører kun den ene del.
- Arket lægges i `scripts/placeringer/data/` (eller `--ud <fil>`).

**`data/` er ikke i git.** Mappen indeholder spillernavne og må ikke lægges i
det offentlige repo. Den er også jobbets hukommelse: turneringer, der sluttede
for over en uge siden, hentes ikke igen ved næste kørsel. Slet mappen for at
hente alt forfra.

## Kilder

- **badmintonplayer.dk** er eneste kilde. Kaldene går gennem samme klient som
  statistiksiden (`stats/backend/badmintonplayer.js`): ét ad gangen med pause
  imellem, og en times stop, hvis vi bliver afvist. Første kørsel for en hel
  sæson er omkring 240 turneringer og tager cirka en time.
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
