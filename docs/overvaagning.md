# Besked, når serveren er nede

Overvågningen skal ligge uden for serveren: er serveren nede, kan den ikke selv sende en mail.
Her bruges UptimeRobot (gratis: 50 adresser, tjek hvert 5. minut, besked på mail; erhvervsbrug er
tilladt efter deres vilkår — læst 22. december 2026). Andre tjenester kan bruges på samme måde.

## Opsætning

1. Opret en gratis konto på uptimerobot.com, og bekræft mailadressen. Slå to-faktor til.
2. Tryk **New monitor**, vælg typen **HTTP(s)**, og opret én for hver adresse herunder. Vælg mail
   som besked, og lad tjek-tiden stå på 5 minutter.
3. Vil du have beskeden på telefonen uden at betale for sms, så hent UptimeRobots app og log ind.

| Navn | Adresse | Giver besked, når |
|---|---|---|
| BadmintonApp | `https://admin.badmintonapp.dk/api/health` | klubbernes side, tablets eller TV ikke virker |
| Drift | `https://admin.badmintonapp.dk/api/health/drift` | se herunder |
| Football | `https://footballapp.dk/` | forsiden ikke svarer |
| Statistik | `https://statistik.badmintonapp.dk/` | siden ikke svarer |
| Planner | `https://planner.badmintonapp.dk/` | siden ikke svarer |
| Prøvebillede | `https://provebillede.dk/` | siden ikke svarer |
| COGJ | `https://cogj.dk/` | siden ikke svarer |

## Hvad "Drift" dækker

Adressen svarer 503, når mindst ét af disse gælder. Den siger ikke hvilket, for den er åben for alle:

- statistik, football, planner, Office-visningen, videotjenesten eller badminton-delen svarer ikke
- den fulde backup er fejlet, for gammel eller kunne ikke gendannes ved den ugentlige prøve
- der er under 10 % ledig disk

**Får du besked om Drift:** åbn super-admin → Serverens helbred. Fliserne "Tjenester", "Fuld backup"
og "Ledig diskplads" viser, hvad det er.

## Godt at vide

- Ved et deploy er siderne væk et øjeblik. Rammer et tjek netop dér, kommer der en besked om "nede" og
  kort efter en om "oppe".
- Tjek, at beskeden når frem: opret en monitor på en adresse, der ikke findes
  (`https://admin.badmintonapp.dk/api/findes-ikke`), vent på mailen, og slet den igen.
