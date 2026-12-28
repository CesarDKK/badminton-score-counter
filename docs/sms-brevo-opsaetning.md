# SMS — opsætning hos Brevo

Status: serveren **kan** sende SMS (`backend/config/sms.js`), men det er slukket,
indtil opsætningen er skrevet ind i **super-admin → Login og mail → SMS (Brevo)**.
Ingen funktion hos klubberne sender SMS endnu; kun "Send en test-SMS" bruger det.

| Felt | Værdi |
|---|---|
| API-nøgle | Brevo → *SMTP & API → API keys*. Begynder med `xkeysib-` og er **ikke** SMTP-nøglen til mail (`xsmtpsib-`). Gemmes krypteret og vises ikke igen |
| Afsender | Det navn, modtageren ser. 3-11 tegn, kun a-z og tal |

`SMS_API_KEY` og `SMS_AFSENDER` kan også stå i serverens `.env` og går så forud.

## Hos Brevo

- SMS betales med kreditter, der købes på forhånd (*My Plan → SMS & WhatsApp
  messages*) i pakker af 100. De udløber ikke. Prisen afhænger af landet; se
  prisberegneren samme sted. Er der ikke flere kreditter, afviser Brevo SMS'en.
- Brevo kan kræve, at afsendernavnet er registreret for hvert land.
- Er kontoen låst til bestemte IP-adresser, skal serverens IP være godkendt
  (se [mail-brevo-opsaetning.md](mail-brevo-opsaetning.md)).

## Sådan virker det

- Kun danske numre. Andre afvises, før de når Brevo, fordi prisen er en anden.
- 160 tegn pr. SMS (æ, ø og å er med). Længere beskeder deles og koster flere.
  Emoji og “skæve” anførselstegn sænker grænsen til 70. `maal()` regner det ud.
- Nummer og tekst skrives aldrig i loggen.

## Før en funktion sender til klubbernes medlemmer

- Klubben skal slå det til, og der skal være et loft pr. klub.
- Telefonnumre til Brevo skal stå i databehandleraftalen og i
  `marketing/privatliv.html`, som i dag kun nævner mail hos Brevo.
- Beskeden må ikke være reklame.
