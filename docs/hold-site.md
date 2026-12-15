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
| 2 | Opstillinger gemt i klubbens database, "Alle hold" | ikke begyndt |
| 3 | Kalender: hvem spiller hvornår, links til badmintonplayer.dk, åben for forældre | ikke begyndt |
| 4 | Bruttogruppe, holdledernes kontaktoplysninger, afbud pr. dag | ikke begyndt |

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

Trin 1 gemmer kun klubvalget. Opstillinger ligger stadig i linket og i
browseren. Fra trin 2 gemmes der persondata i klubbens database.

### Hvor friske er data?

Der er ingen fast opdatering. Holdkampe fornyes, når nogen åbner siden, og det
gemte er over 24 timer gammelt; point efter 12 timer. De gamle data vises med
det samme, og en fast bjælke nederst siger, hvor gamle de er, og hvor langt
hentningen af de nye er. På holdlisten skiftes data ud af sig selv (og bjælken
siger det). Inde i et hold eller i overblikket ændres intet, før brugeren
trykker "Indlæs de nye" — opstillingen bevares.

## API (routes/hold.js)

| Kald | Adgang | Svar |
|---|---|---|
| `GET /api/hold/mig` | holdleder | `{ brugernavn, bpKlub, kanIndstille }` |
| `GET /api/hold/bp-klub` | holdleder eller indstillinger | `{ bpKlub }` |
| `GET /api/hold/klubsoegning?q=` | holdleder eller indstillinger | klubber hos badmintonplayer.dk |
| `PUT /api/hold/bp-klub` | indstillinger | gemmer `{ id, navn }`; `{ id: null }` fjerner valget |
| `* /api/hold/data/…` | holdleder | videre til stats-backenden |

## Filer

- Siden: `opstilling/frontend/` — kopieres ind i klubbens site under `/hold/`
  af `Dockerfile.frontend`.
- Menu og Indstillinger: `frontend/admin.html`, `frontend/settings.html`,
  `frontend/settings-script.js`.

## Test

- Unit: `backend/tests/unit/hold.test.js`.
- Integration: `backend/tests/integration/97-hold.test.js` (401/403 pr.
  rettighed, valg af klub, hvilke data-kald der slipper igennem, isolation
  mellem klubber). Stats-backenden kører ikke i testen, så selve
  viderestillingen af data er ikke dækket.
