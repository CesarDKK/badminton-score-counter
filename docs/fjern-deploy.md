# Deploy fra telefonen

Man trykker i GitHub-appen (eller beder Claude om det), og serveren henter og starter den nye
version selv. Ingen logger ind på serveren, og firewallen skal ikke ændres.

1. Workflowet **Server** lægger en ordre på GitHub. Ved Deploy venter det først, til testene
   på `main` er grønne.
2. Serveren spørger GitHub hvert 15. sekund, om der er en ordre
   (`scripts/fjern-deploy.py`, tjenesten `badminton-fjern-deploy`).
3. Serveren kører `deploy.sh` eller `tilbage.sh` og svarer med én linje, som vises på GitHub.

## Sæt det op (én gang, på en pc)

1. Åbn [en ny nøgle på GitHub](https://github.com/settings/personal-access-tokens/new?name=BadmintonApp%20server&description=Deploy%20fra%20telefonen&target_name=CesarDKK&expires_in=366&deployments=write).
   Vælg **Only select repositories → badminton-score-counter**. Under *Permissions* skal der stå
   **Deployments: Read and write**. Tryk **Generate token**, og kopiér nøglen.
2. På serveren, i mappen med appen:

   ```bash
   git pull && ./deploy.sh
   sudo bash scripts/fjern-deploy-opsaet.sh
   ```

   Sæt nøglen ind, når der spørges. Den gemmes kun på serveren.
3. Hent GitHub-appen på telefonen, og slå beskeder om *Actions* til i appens indstillinger.
4. Prøv: repoet → **Actions → Server → Run workflow → Tjek**.

Nøglen udløber efter et år. Tjek siger til de sidste 45 dage; gentag så trin 1 og kør
`sudo bash scripts/fjern-deploy-opsaet.sh` igen.

## De tre valg

| Valg | Gør |
|---|---|
| **Tjek** | Ser, om alt svarer, hvilken version der kører, og om der spilles. Ændrer intet. |
| **Deploy** | Henter `main` og kører `deploy.sh`. Stopper, hvis der spilles kampe. |
| **Tilbage** | Starter den forrige version, normalt på under et minut. Databasen røres ikke. |

**Fortsæt, selv om serveren advarer** springer advarslen om kampe over ved Deploy og advarslen om
databasen ved Tilbage. Databasen kopieres stadig før hvert deploy.

## Når noget er gået galt

- **Tilbage** er det første, man prøver. Et ekstra tryk skifter ikke frem igen. Det gør Deploy.
- Nye versioner lægger næsten altid kun noget til i databasen, og så kan den forrige version bruge
  den. Er noget fjernet, omdøbt eller gjort obligatorisk, stopper Tilbage og siger det. Så er det
  som regel bedre at rette fejlen og deploye igen.
- Er selve data gået i stykker, hentes kopien fra før deployet i hånden (INSTALL.md, "Gik et
  deploy galt?"). Det kan med vilje ikke gøres fra telefonen: alt, der er tastet siden, går tabt.
- Svarer serveren ikke inden for 3 minutter, er den slukket eller uden net. Genstart den i Hetzner.

## Sikkerhed

- Serveren kan kun de tre ting. Ordren er et navn på en liste, aldrig en kommando.
- Workflowet kan kun startes af repoets ejer og kun fra `main`. Serveren tager kun ordrer, som
  GitHub Actions har lagt, fra de seneste 15 minutter, og deployer kun en commit på `main`.
- Nøglen på serveren kan kun skrive om deployments i dette repo. Den kan ikke ændre kode.
- Repoet er offentligt. Svaret på GitHub har derfor hverken klubnavne eller log. Hele udskriften
  ligger på serveren: `/var/lib/badminton-fjern-deploy/seneste.log`.
- Den, der kan skrive til `main`, kan få kode ud på serveren. Hav to-trins-login på GitHub.
- Slå fra: `sudo bash scripts/fjern-deploy-opsaet.sh --fjern`.
