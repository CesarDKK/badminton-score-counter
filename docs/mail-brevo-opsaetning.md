# Mail — opsætning hos Brevo

Status: konto oprettet hos Brevo (december 2026). Appen kan sende mail
(`backend/config/mail.js`), men gør det først, når opsætningen er skrevet ind i
**super-admin → Login og mail → Mail (SMTP)**. Dér gemmes SMTP-nøglen krypteret,
ændringer virker uden deploy, og "Send en testmail" viser udbyderens egen fejl.
(`SMTP_*` i serverens `.env` virker stadig og går forud.) Første bruger er Min side (klubstyring): koden, der bekræfter en mail ved
oprettelse af login og glemt adgangskode, og invitationen til den anden forælder.
Uden `SMTP_HOST` er de dele lukket med en besked — intet fejler.

Mål: Badmintonapp skal kunne sende mail — fx reminders og nulstilling af
adgangskode. Cloudflares gratis plan kan kun sende til forhåndsbekræftede
adresser, så udsendelsen går gennem Brevo (fransk, dvs. EU — nemt i forhold til
GDPR). Cloudflare bruges kun til DNS-posterne nedenfor.

---

## SMTP-indstillinger

| Felt      | Værdi                     |
|-----------|---------------------------|
| Server    | `smtp-relay.brevo.com`    |
| Port      | `587` (STARTTLS)          |
| Login     | står i Brevo under *SMTP & API* og i serverens `.env` |
| Adgangskode | en **SMTP-nøgle** fra Brevo (*SMTP & API → SMTP keys*) — kun i `.env` |

Login og SMTP-nøgle skrives **ikke** her: repoet er offentligt, og de to
tilsammen giver adgang til at sende mail i Badmintonapps navn. De ligger i
`.env` (som er i `.gitignore`) — se de udkommenterede `SMTP_*`-linjer i
`.env.example`.

## Hvem må sende (IP-begrænsning)

Kontoen er låst til bestemte afsender-IP'er under *Security → Authorised IPs*:

- serveren, som badmintonapp.dk kører på (prod)
- IP'en hvor den lokale Docker-testinstallation kører (udvikler-PC)

En Docker-installation i en Claude cloud-session kan **ikke** sende — dens IP er
ikke godkendt. Test af mail i cloud skal derfor ske uden rigtig udsendelse
(fx med en falsk afsender i testene, eller ved at mailmodulet bare logger
mailen, når `SMTP_HOST` ikke er sat).

Skifter serveren IP (ny server, ny udbyder), skal den nye IP tilføjes i Brevo,
ellers afviser Brevo forbindelsen.

## DNS hos Cloudflare (afsenderdomæne)

For at mail fra `@badmintonapp.dk` ikke havner i spam, skal domænet
godkendes i Brevo (*Senders, Domains & Dedicated IPs → Domains*). Brevo viser
de præcise poster; de lægges ind i Cloudflare-DNS:

- **Brevo-kode** (TXT) — beviser, at domænet er jeres
- **DKIM** (TXT/CNAME) — signerer mailene
- **SPF** — `include:spf.brevo.com` i domænets SPF-post (der må kun være én
  SPF-post; har domænet allerede en, udvides den)
- **DMARC** (TXT på `_dmarc`) — fx `v=DMARC1; p=none; rua=mailto:…` til at
  starte med

Poster af typen CNAME skal stå som **DNS only** (grå sky), ikke proxied.

## Afmelding og koder til login

Brevo sætter selv en afmeld-linje (`List-Unsubscribe`) på alle mails, og den kan kun
skiftes ud på Enterprise. Ifølge [Brevos hjælp](https://help.brevo.com/hc/en-us/articles/209458705)
spærrer en afmelding som standard for den afsender, mailen kom fra. Derfor har koder
(opret login, glemt adgangskode) deres egen afsender: feltet **Afsender til koder** i
super-admin → Login og mail (`MAIL_FROM_KODER`). Tomt felt = samme afsender som resten.
Holdmails, rykkere og invitationer bruger den almindelige afsender.

Klubbernes nyhedsbreve kan også få deres egen afsender: **Afsender til nyhedsbreve**
(`MAIL_FROM_NYHEDER`). Så rammer Brevos egen afmelding kun nyhedsbrevene, ikke
praktiske beskeder. Appen har desuden sit eget afmeld-link i hvert nyhedsbrev
(`medlem_nyhedsbrev_fra` hos klubben) og sender det med som `List-Unsubscribe`.

**Svar til** (`MAIL_SVAR_TIL`) er svaradressen på mails, der ikke har deres egen. Med en
svaradresse viser Apple Mail ikke afmeld-knappen, men Brevos `List-Unsubscribe` er stadig
i mailen (set i kildeteksten 28. december 2026), så Gmail og andre kan vise den. Den
særskilte afsender til koder er derfor nødvendig under alle omstændigheder.

Får en person ikke koder, fordi selve kodemailen er afmeldt: Brevo → *Settings →
Transactional emails → Blocked or Unsubscribed contacts*, og åbn igen — kun når
personen selv har bedt om det. Åbn ikke for andre afsendere end den til koder.

## Når mailfunktionerne bygges

- Backend sender via SMTP med `nodemailer`, konfigureret fra `SMTP_*` i `.env`.
  Uden `SMTP_HOST` logges mailen i stedet for at blive sendt.
- Nulstilling af adgangskode: engangslink der udløber (fx 30 min), gemmes kun
  som hash i databasen, rate limiting på "glemt adgangskode", og svaret er
  det samme uanset om adressen findes.
- Brevo skal nævnes som databehandler i `marketing/privatliv.html`.
- Gratis niveau hos Brevo: 300 mails om dagen. Resten stilles i kø (op til 1.000), så
  koder til login kommer for sent (set 28. december 2026). Derfor holder appen 50 mails
  fri, når en klub skriver til mange (`backend/config/mailLoft.js`). Loftet står i
  super-admin → Login og mail, **Mails pr. dag** (`MAIL_DAGLOFT`); skriv 0 på et niveau
  uden dagligt loft.
