# Noter til Claude-sessioner i dette repo

## Nyheder til klubberne

Klubberne får at vide, hvad der er nyt, på siden **Nyheder** i adminmenuen
(data: `frontend/js/nyheder-data.js`, vist af `frontend/js/nyheder.js`).

- En ændring, som klubberne kan **se, bruge eller skal gøre noget ved**, får en
  nyhed i `nyheder-data.js` **på samme branch** som ændringen (øverst, med
  dagens danske dato: `TZ=Europe/Copenhagen date +%F`). Skriv aldrig en kommende
  dag; testen i `nyheder.test.js` fejler på det. Er dagen skiftet ved merge, så
  ret datoen til mergedagen, før branchen merges.
- Ikke med: interne rettelser, sikkerhed, serverdrift, super-admin, CI/tests og
  småjusteringer. Flere små ting fra samme uge samles til én nyhed.
- Kort: én linje titel, 1–2 sætninger om, hvad det betyder for klubben (ikke
  hvordan det er lavet), og gerne `hvor` med et link.
- `handling: true` kun når klubben selv skal gøre noget, som systemet ikke kan
  måle. TV-skærme, der ikke har opdateret sig selv, findes automatisk
  (`backend/screens/tvForaeldet.js`) — skriv ikke en nyhed om det.
- Når en branch præsenteres til merge, står der altid én linje:
  `Nyhed: <titel>` eller `Ingen nyhed: <hvorfor>`.
- `deploy.sh` viser den seneste nyhed til sidst (`scripts/seneste-nyhed.sh`) —
  hold `dato:` og `titel:` på hver sin linje.
