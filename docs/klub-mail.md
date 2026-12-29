# Klubbens egen mail

En klub med klubstyring kan lade sine mails til medlemmerne komme fra sin egen adresse
(Indstillinger → Mail). Uden det sendes de fra den fælles afsender
([mail-brevo-opsaetning.md](mail-brevo-opsaetning.md)).

- Klubben vælger udbyder og skriver adresse og adgangskode. Der gemmes først, når en
  testmail er sendt. Udbyderen findes ud fra domænets MX-post.
- **Koder til login går altid gennem den fælles afsender.** I klubbens Sendt post kunne
  alle med adgang til mailkontoen læse dem og logge ind som et medlem.
- **Fejler klubbens mail**, sendes invitationer og besked om aflyst træning fra den fælles
  afsender med klubben som svaradresse. Andre mails sendes ikke. Fejlen står under
  Indstillinger → Mail, og klubben får en mail om den højst én gang i døgnet. Efter en
  login- eller forbindelsesfejl er der et minuts pause, så kontoen ikke spærres.
- Klubbens mails tæller ikke med i det fælles dagsloft. Klubben har sit eget ("Mails pr. dag").
- Adgangskoden ligger krypteret i master-databasen (`indstillinger`, `klubmail_…`), ikke i
  klubbens database eller backup-fil, og slettes med klubben.
- Serveren forbinder kun til offentlige adresser, på port 587, 465 og 2525, og kun krypteret.

## Udbyderne (set 29. december 2026)

| Udbyder | Server | Bemærk |
|---|---|---|
| Google | `smtp.gmail.com` | Kræver [app-adgangskode](https://support.google.com/accounts/answer/185833) og totrinsbekræftelse. Workspace: [2.000 mails i døgnet](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace) |
| Microsoft 365 | `smtp.office365.com` | "Authenticated SMTP" skal slås til. Er [slået fra som standard fra slutningen af december 2026](https://learn.microsoft.com/en-us/answers/questions/6094020/will-smtp-auth-basic-authentication-stay-enabled-f); datoen for den endelige lukning meldes ud i andet halvår 2027. Hotmail og Outlook.com kan ikke bruges |
| Simply.com | `smtp.simply.com` | [Ikke nyhedsbreve](https://www.simply.com/en/support/faq/mail/639/) (de sendes fra den fælles), og kontoen kan spærres ved over 300 mails på to timer |
| one.com | `send.one.com` | [Port 587](https://help.one.com/hc/en-us/articles/115005594305-Can-I-use-your-SMTP-server-to-send-emails) |

Hetzner spærrer port 25 og 465 ud af nye servere, så 465 virker kun, hvis den er åbnet dér.
Derfor bruges 587 hos alle de kendte udbydere.

Testene efterligner en udbyder på localhost (`backend/tests/integration/falskSmtp.js`).
`KLUB_MAIL_TEST=1` tillader det og må kun stå i testene.
