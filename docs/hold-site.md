# hold.badmintonapp.dk — holdledernes side

Siden hed `opstilling.badmintonapp.dk` indtil december 2026. Den åbne del
(find hold, sæt opstilling, klubbens overblik) er beskrevet i
[opstilling-site.md](opstilling-site.md) og virker stadig uden login. Dette
dokument beskriver det, der kommer oveni for klubber på BadmintonApp.

## Trin

| Trin | Indhold | Status |
|---|---|---|
| 1 | Ny adresse, login med klubbens brugere, rettigheden "Holdleder" | bygget |
| 2 | Opstillinger gemt i klubbens database, "Alle hold" | ikke begyndt |
| 3 | Kalender: hvem spiller hvornår, links til badmintonplayer.dk, åben for forældre | ikke begyndt |
| 4 | Bruttogruppe, holdledernes kontaktoplysninger, afbud pr. dag | ikke begyndt |

Aftalt med klubben: alle holdledere må rette alle hold (så de kan hjælpe
hinanden), bruttogruppen bygges automatisk ud fra holdkampene og ikke fra
klubbens side "Spillere", og forældre skal kunne se kalenderen uden login.

## Adresse

- `hold.badmintonapp.dk` er den nye adresse. `opstilling.badmintonapp.dk`
  sender videre med sti og parametre, så gamle links virker.
- `hold.badmintonapp.dk/<klub>` (fx `/lyngby`) er klubbens indgang: login-dialogen
  har klubben udfyldt, og en holdleder, der er logget ind, lander på klubbens
  egne hold.
- DNS: `hold.badmintonapp.dk` skal oprettes i Cloudflare som de andre.
  `opstilling.badmintonapp.dk` skal blive stående, så længe gamle links skal virke.
- Lokalt: `http://hold.localhost`.

Det, browseren husker (sidste klub, trupper, opstillinger), følger ikke med til
den nye adresse — det ligger i browserens lager for den gamle.

## Login

Der er ingen ny brugerstyring. Holdlederne er klubbens egne brugere
(`club_admins` i klubbens database), og de logger ind med samme brugernavn og
kode som på `<klub>.badmintonapp.dk`.

- **Rettigheden "Holdleder"** er en side-rettighed som de andre
  (`backend/config/klubBrugere.js`, nøglen `holdleder`). Den sættes med et
  flueben under super-admin → klubbens brugere, eller af klubben selv på siden
  "Brugere". En bruger med alle sider har den automatisk.
- En bruger kan have "Holdleder" alene. Så kan vedkommende logge ind på
  hold-siden, men ser ingen sider i klubbens admin.
- **En ny bruger** skal vælge sin egen kode første gang. Det sker på klubbens
  egen side; hold-siden viser et link dertil.
- Sessionen er den samme slags som i klubbens admin (24 timer, bundet til
  klubben) og ligger i fanens `sessionStorage`. Klubbens navn huskes i
  `localStorage`, så login-dialogen har det udfyldt næste gang.
- Klubbens admin har linket "Holdopstilling ↗" i menuen for brugere med
  rettigheden.

### Sådan når kaldene frem

hold-siden ligger på sin egen adresse, men klubbens brugere og data ligger i
klubbens database, som backenden vælger ud fra værtsnavnet. nginx oversætter:

```
hold.badmintonapp.dk/k/<klub>/api/club-admin/login   →  backend, Host: <klub>.badmintonapp.dk
hold.badmintonapp.dk/k/<klub>/api/hold/...           →  backend, Host: <klub>.badmintonapp.dk
```

Kun de to stier slipper igennem; alt andet under `/k/` giver 404. Dermed er
login, låsning ved forkerte forsøg, sessionskontrol og klub-isolation den samme
kode som på klubbens side (`middleware/tenant.js`, `clubAdminAuth`,
`requirePage`).

## API (routes/hold.js)

| Kald | Adgang | Svar |
|---|---|---|
| `GET /api/hold/klub` | åben | `{ subdomain, navn }` — til login-siden |
| `GET /api/hold/mig` | holdleder | `{ brugernavn, klub, bpKlub }` |
| `PUT /api/hold/bp-klub` | holdleder | gemmer `{ id, navn }` |

`bpKlub` er klubbens klub hos badmintonplayer.dk. Den vælges én gang af en
holdleder ("Gem som vores klub" på holdlisten) og ligger i klubbens `settings`
under nøglen `hold_bp_klub`. Efter login åbner siden klubbens egne hold.

## Data

Trin 1 gemmer kun, hvilken klub hos badmintonplayer.dk der er klubbens.
Opstillinger ligger stadig i linket og i browseren. Fra trin 2 gemmes der
persondata i klubbens database, og privatlivspolitikken skal opdateres.

## Test

- Unit: `backend/tests/unit/hold.test.js`.
- Integration: `backend/tests/integration/97-hold.test.js` (åben/401/403,
  holdleder alene, valg af klub, isolation mellem klubber).
- nginx-oversættelsen og login-dialogen i en rigtig installation er ikke
  dækket af automatiske tests.
