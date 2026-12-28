# Login med Google og Microsoft — opsætning

Medlemmer og forældre (Min side) og klubbens egne brugere (admin) kan logge ind
med deres Google- eller Microsoft-konto som supplement til mail/brugernavn og
adgangskode. Det sættes op én gang for hele Badmintonapp — ikke pr. klub.

Nøglerne skrives ind i **super-admin → Login og mail**. De gælder, så snart de
er gemt — ingen deploy. Client secret gemmes krypteret i databasen (også i
backuppen) og vises ikke igen. Uden nøgler vises knapperne ikke, og intet andet
ændres.

Nøglerne kan i stedet stå i serverens `.env` (`GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`). Så går
de forud og kan ikke ændres i super-admin.

## Sådan virker det

- **Min side:** Udbyderen bekræfter mailen. Derefter gælder de samme regler som
  for en kode på mail: man får de familier, hvor klubben har mailen stående,
  eller som man er inviteret til. Alle andre får et tomt login. Det virker også,
  før serveren kan sende mail.
- **Klubbens brugere:** Brugeren kobler selv sin konto på under *Indstillinger →
  Adgangskode*, mens vedkommende er logget ind. En konto, ingen har koblet på,
  giver ikke adgang — heller ikke når mailen passer. Adgangskoden virker stadig.
- **Den rigtige klub:** Udbyderne tillader ikke én adresse pr. klub. Alle sendes
  derfor tilbage til `https://app.badmintonapp.dk/api/<udbyder>/retur`, som
  sender videre til den klub, turen startede hos.

Koden: `backend/config/eksternLogin.js` (regler), `backend/routes/eksternLogin.js`
og `backend/config/serverNoegler.js` (nøglerne fra super-admin).

## Google

Brug samme Google Cloud-projekt som til YouTube (`docs/youtube-api-opsaetning.md`)
eller et nyt, men lav en **ny** OAuth-klient til login.

1. <https://console.cloud.google.com/> → vælg projektet.
2. *APIs & Services → OAuth consent screen*: type **External**, navn
   `BadmintonApp`, supportmail, domænet `badmintonapp.dk`. Sæt den **In production**.
   Login beder kun om `openid` og `email`, så Google kræver ingen gennemgang.
3. *APIs & Services → Credentials → Create credentials → OAuth client ID*: type
   **Web application**. Under *Authorized redirect URIs*:
   `https://app.badmintonapp.dk/api/google/retur`
4. Kopiér Client ID og Client secret ind under **super-admin → Login og mail →
   Login med Google**, og tryk Gem.

## Microsoft

Kun private Microsoft-konti (Outlook, Hotmail, Live). Arbejds- og skolekonti
tages ikke, fordi mailen på dem ikke er bekræftet af Microsoft.

1. <https://entra.microsoft.com> → *App registrations → New registration*.
   Navn `BadmintonApp`. Kontotype: **Personal Microsoft accounts**.
2. *Authentication → Add a platform → Web*:
   `https://app.badmintonapp.dk/api/microsoft/retur`
3. *Certificates & secrets → New client secret*. Den gælder højst 24 måneder og
   skal fornyes inden da — ellers holder login med Microsoft op med at virke.
4. *Token configuration → Add optional claim → ID*: vælg `email` og `xms_edov`.
   `xms_edov` er Microsofts markering af, at mailen er bekræftet. Uden den
   afvises login på Min side med beskeden "Kontoens mail er ikke bekræftet".
5. Kopiér Application (client) ID (siden *Overview*) og secret'ens **Value** ind
   under **super-admin → Login og mail → Login med Microsoft**, og tryk Gem.

## Prøv det bagefter

- Klubbens loginside og Min side viser knapperne "Fortsæt med Google/Microsoft".
- Min side: log ind med en konto, hvis mail står på en familie i testklubben.
- Admin: log ind med adgangskode, kobl kontoen på under Indstillinger →
  Adgangskode, log ud, og log ind med knappen.

## Ikke med

- **Facebook:** kræver verificering af virksomheden hos Meta, og Facebook siger
  ikke klart, om mailen er bekræftet.
- **Apple:** kræver Apples udviklerprogram og en app at knytte login til, og med
  "Skjul min e-mail" får vi ikke den mail, klubben har stående på familien.
