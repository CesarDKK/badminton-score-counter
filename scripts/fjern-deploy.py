#!/usr/bin/env python3
"""fjern-deploy.py — deploy fra telefonen, uden at nogen logger ind på serveren.

Kører på serveren som tjenesten badminton-fjern-deploy (sættes op én gang med
scripts/fjern-deploy-opsaet.sh). Serveren spørger selv GitHub hvert 15. sekund,
om der ligger en ordre. Der åbnes ingen port, og ingen kan logge ind den vej.

En ordre er et "deployment" på GitHub, oprettet af workflowet "Server"
(.github/workflows/server.yml). Der findes kun tre, og intet andet kan køres:
    server-deploy    hent main og kør ./deploy.sh
    server-tilbage   kør ./tilbage.sh (den forrige version)
    server-tjek      svarer alt? (ændrer intet)

Værn:
  - kun ordrer fra GitHub Actions (github-actions[bot]) tages, og kun fra de
    seneste 15 minutter: var serveren slukket, kører en gammel ordre ikke
  - kun den commit, der er main, deployes (workflowet har tjekket testene)
  - én ordre ad gangen; deploy.sh og tilbage.sh har desuden selv en lås
  - spilles der kampe, stopper deployet, medmindre "fortsæt" er valgt

Repoet er offentligt, så alle kan læse svaret på GitHub. Derfor sendes kun én
kort linje uden klubnavne og uden log. Hele udskriften bliver på serveren:
    /var/lib/badminton-fjern-deploy/seneste.log
"""
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROD = os.environ.get("FJERN_ROD") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILSTAND = os.environ.get("FJERN_TILSTAND", "/var/lib/badminton-fjern-deploy")
NOEGLE = os.path.join(ROD, "server-noegle/noegle")  # skrives fra super-admin (config/fjernDeploy.js)
API = os.environ.get("FJERN_API", "https://api.github.com/repos/CesarDKK/badminton-score-counter")
PAUSE = 15
MAKS_ALDER = 15 * 60
MAKS_TID = 40 * 60
OPGAVER = ("server-deploy", "server-tilbage", "server-tjek")
udloeber = None  # nøglens udløb, som GitHub oplyser i hvert svar. "" = et godt svar uden dato


def sti(navn):
    return os.path.join(TILSTAND, navn)


def laes(fil, ellers=""):
    try:
        with open(fil, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ellers


def skriv(navn, tekst):
    with open(sti(navn) + ".ny", "w", encoding="utf-8") as f:
        f.write(tekst)
    os.replace(sti(navn) + ".ny", sti(navn))


def github(metode, vej, data=None):
    global udloeber
    req = urllib.request.Request(API + vej, method=metode, data=None if data is None else json.dumps(data).encode())
    req.add_header("Authorization", "Bearer " + laes(NOEGLE))
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("User-Agent", "fjern-deploy")
    with urllib.request.urlopen(req, timeout=20) as svar:
        udloeber = svar.headers.get("github-authentication-token-expiration") or ""
        return json.loads(svar.read() or b"null")


def nu_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def til_admin(tilstand):
    """deploy-info/fjern-deploy.json, som super-admin viser: mangler | afvist | net | ok | i-gang"""
    fil = os.path.join(ROD, "deploy-info/fjern-deploy.json")
    try:
        os.makedirs(os.path.dirname(fil), exist_ok=True)
        with open(fil + ".ny", "w", encoding="utf-8") as f:
            json.dump({"set": nu_iso(), "tilstand": tilstand, "udloeber": udloeber}, f)
        os.replace(fil + ".ny", fil)
    except OSError as fejl:
        print(f"kunne ikke skrive til super-admin: {fejl}", flush=True)


def noegle_id():
    return hashlib.sha256(laes(NOEGLE).encode()).hexdigest()


def meld(ordre, tilstand, tekst):
    """Status til GitHub. Prøver længe: under et deploy kan nettet blinke."""
    print(f"ordre {ordre}: {tilstand}: {tekst}", flush=True)
    for forsoeg in range(8):
        try:
            github("POST", f"/deployments/{ordre}/statuses",
                   {"state": tilstand, "description": tekst[:140], "auto_inactive": False})
            return True
        except urllib.error.HTTPError as fejl:
            print(f"GitHub afviste svaret: {fejl}", flush=True)
            if fejl.code in (401, 403):  # nøglen må ikke skrive: det hjælper ikke at prøve igen
                skriv("afvist", noegle_id())
                return False
            time.sleep(min(2 ** forsoeg, 30))
        except (urllib.error.URLError, OSError, ValueError) as fejl:
            print(f"kunne ikke melde tilbage: {fejl}", flush=True)
            time.sleep(min(2 ** forsoeg, 30))
    return False


def koer(*kommando, frist=MAKS_TID):
    """Kører uden terminal (et spørgsmål bliver altid til nej). Svar: (kode, udskrift)."""
    try:
        r = subprocess.run(kommando, cwd=ROD, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=frist, encoding="utf-8", errors="replace",
                           env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        kode, ud = r.returncode, r.stdout
    except subprocess.TimeoutExpired as fejl:
        ud = fejl.stdout or b""
        kode, ud = 124, (ud.decode("utf-8", "replace") if isinstance(ud, bytes) else ud) + "\nTiden gik."
    with open(sti("seneste.log"), "a", encoding="utf-8") as f:
        f.write(f"\n$ {' '.join(kommando)}\n{ud}\n(slutkode {kode})\n")
    return kode, ud


def git(*args):
    return koer("git", "-c", f"safe.directory={ROD}", *args, frist=180)


def version():
    try:
        return json.loads(laes(os.path.join(ROD, "deploy-info/version.json"))).get("sha") or "ukendt"
    except (ValueError, AttributeError):
        return "ukendt"


def fejl_i(ud):
    """Navnene på de tjenester, der ikke svarer (linjerne fra tjek-tjenester.sh)."""
    return ", ".join(re.findall(r"^ {2}FEJL {2}(.+?) svarer ikke$", ud, re.M))


def kampe():
    kode, ud = koer("sh", "scripts/aktive-kampe.sh", frist=60)
    return len([x for x in ud.splitlines() if ": bane " in x]) if kode == 0 else None


def deploy(ordre, sha, fortsaet):
    meld(ordre, "in_progress", "Serveren henter den nye version.")
    if git("rev-parse", "--abbrev-ref", "HEAD")[1].strip() != "main":
        return False, "Serveren står ikke på main. Intet er ændret. Det kræver en pc."
    if git("fetch", "origin", "main")[0] != 0:
        return False, "Koden kunne ikke hentes fra GitHub. Intet er ændret. Prøv igen."
    if git("merge-base", "--is-ancestor", sha, "origin/main")[0] != 0:
        return False, "Versionen findes ikke på main. Intet er ændret."
    if git("merge", "--ff-only", sha)[0] != 0:
        return False, "Koden kunne ikke opdateres (lokale ændringer på serveren?). Intet er ændret."
    if git("rev-parse", "HEAD")[1].strip() != sha:
        return False, "Serveren har allerede hentet en nyere version. Intet er startet. Prøv igen."
    meld(ordre, "in_progress", "Bygger og starter den nye version. Det tager nogle minutter.")
    kode, ud = koer("sh", "deploy.sh", *(["-k"] if fortsaet else []))
    if "intet er ændret" not in ud and os.path.exists(sti("rullet-tilbage")):
        os.remove(sti("rullet-tilbage"))  # der er skiftet noget ud, så Tilbage giver mening igen
    if kode == 0:
        return True, f"Version {sha[:12]} kører. Alt svarer."
    if "Deploy stoppet" in ud:
        if "ADVARSEL: der spilles kampe" in ud and not fortsaet:
            klubber = len(re.findall(r"^!!! {3}.+: bane ", ud, re.M))
            return False, f"Stoppet: der spilles kampe i {klubber} klub{'ber' if klubber != 1 else ''}. Intet er ændret."
        return False, "Stoppet: databasen kunne ikke kopieres først. Intet er ændret."
    if "Et andet deploy er i gang" in ud:
        return False, "Et andet deploy er allerede i gang. Intet er ændret."
    if fejl_i(ud):
        return False, f"Startet, men svarer ikke: {fejl_i(ud)}. Overvej Tilbage."
    if "backenden svarer ikke sundt" in ud:
        return False, "Backenden svarer ikke efter deployet. Kør Tilbage."
    return False, "Containerne kunne ikke bygges eller startes. Virker appen ikke, så kør Tilbage."


def farlige_migrationer(fra, til):
    """Har den nyere version ændret databasen, så den forrige ikke kan bruge den: noget
    fjernet eller omdøbt, eller en ny kolonne, der SKAL udfyldes (den forrige kender den ikke)?
    None = kan ikke afgøres (fx ukendt version)."""
    fra, til = fra.split("+")[0], til.split("+")[0]  # "+ændret" = lokale ændringer på serveren
    if not re.fullmatch(r"[0-9a-f]{7,40}", fra) or not re.fullmatch(r"[0-9a-f]{7,40}", til):
        return None
    kode, ud = git("diff", "--diff-filter=A", fra, til, "--", "backend/migrations")
    if kode != 0:
        return None
    nye = "\n".join(x[1:] for x in ud.splitlines() if x.startswith("+") and not x.startswith("+++"))
    nye = re.sub(r"--.*", "", nye)
    return bool(re.search(r"\b(DROP\s+(TABLE|COLUMN)|RENAME|CHANGE\s+COLUMN)\b", nye, re.I)
                or re.search(r"\bADD\s+COLUMN\s+(?:(?!ADD\s+COLUMN|DEFAULT|;).)*NOT\s+NULL(?!\s+DEFAULT|\s+AUTO)", nye, re.I | re.S))


def tilbage(ordre, sha, fortsaet):
    nu, forrige = version(), laes(os.path.join(ROD, "deploy-info/forrige.txt"), "ukendt")
    # tilbage.sh skifter frem igen, når den køres to gange. Et ekstra tryk må ikke gøre det
    if nu != "ukendt" and laes(sti("rullet-tilbage")) == nu:
        return False, f"Serveren kører allerede den forrige version ({nu}). Brug Deploy for at gå frem."
    farlig = farlige_migrationer(forrige, nu)
    if farlig is not False and not fortsaet:
        hvad = "har fjernet noget i databasen" if farlig else "kan ikke sammenlignes med den forrige"
        return False, f"Stoppet: den nye version {hvad}. Intet er ændret. Sæt flueben i Fortsæt for at gøre det alligevel."
    meld(ordre, "in_progress", f"Skifter til den forrige version ({forrige}).")
    kode, ud = koer("sh", "tilbage.sh", "-j")
    if version() == forrige and forrige != "ukendt":
        skriv("rullet-tilbage", forrige)
    if kode == 0:
        return True, f"Den forrige version ({forrige}) kører. Alt svarer. Databasen er ikke rørt."
    if "ingen forrige version" in ud:
        return False, "Der er ingen forrige version at gå tilbage til. Intet er ændret."
    if "Et andet deploy er i gang" in ud:
        return False, "Et deploy er i gang. Intet er ændret. Prøv igen, når det er færdigt."
    return False, f"Skiftet til den forrige version, men svarer ikke: {fejl_i(ud) or 'ukendt fejl'}."


def tjek(ordre, sha, fortsaet):
    kode, ud = koer("sh", "scripts/tjek-tjenester.sh", frist=300)
    antal = kampe()
    spil = {None: "Kampe kunne ikke tjekkes.", 0: "Ingen kampe i gang."}.get(antal, f"Kampe i gang i {antal} klub{'ber' if antal != 1 else ''}.")
    if kode == 0:
        return True, f"Alt svarer. Version {version()}. {spil}{noegle_varsel()}"
    return False, f"Svarer ikke: {fejl_i(ud) or 'ukendt'}. Version {version()}."


def noegle_varsel():
    try:
        dage = (datetime.datetime.strptime(udloeber[:10], "%Y-%m-%d") - datetime.datetime.now()).days
    except (TypeError, ValueError):
        return ""
    return f" Nøglen udløber om {dage} dage." if dage < 45 else ""


def find_ordre():
    """Den nyeste ordre, hvis den er ny, ægte og ikke taget. Ellers None."""
    for d in github("GET", "/deployments?environment=server&per_page=1"):
        if str(d["id"]) == laes(sti("sidste-ordre")) or d.get("task") not in OPGAVER:
            return None
        if (d.get("creator") or {}).get("login") != "github-actions[bot]":
            return None
        oprettet = datetime.datetime.strptime(d["created_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
        if (datetime.datetime.now(datetime.timezone.utc) - oprettet).total_seconds() > MAKS_ALDER:
            return None
        # Har workflowet opgivet at vente, har ordren en status og skal ikke køres
        if github("GET", f"/deployments/{d['id']}/statuses?per_page=1"):
            return None
        return d
    return None


def udfoer(d):
    ordre = str(d["id"])
    skriv("sidste-ordre", ordre)  # før arbejdet: en ordre køres højst én gang
    skriv("i-gang", ordre)
    with open(sti("seneste.log"), "w", encoding="utf-8") as f:
        f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M} {d['task']} {d['sha']}\n")
    data = d.get("payload") or {}
    if isinstance(data, str):
        data = json.loads(data or "{}")
    try:
        ok, tekst = {"server-deploy": deploy, "server-tilbage": tilbage, "server-tjek": tjek}[d["task"]](
            ordre, d["sha"], data.get("fortsaet") is True)
    except Exception as fejl:  # alt skal ende med et svar, også en fejl her
        print(f"uventet fejl: {fejl!r}", flush=True)
        ok, tekst = False, "Uventet fejl på serveren. Kør Tjek for at se, om alt svarer."
    meld(ordre, "success" if ok else "failure", tekst)
    os.remove(sti("i-gang"))


def main():
    afbrudt = laes(sti("i-gang"))
    if afbrudt:
        meld(afbrudt, "failure", "Serveren blev afbrudt undervejs. Kør Tjek for at se, om alt svarer.")
        os.remove(sti("i-gang"))
    fejlede, sidst, sagt = 0, None, 0.0
    while True:
        d = None
        if not laes(NOEGLE):
            tilstand = "mangler"
        else:
            try:
                d = find_ordre()
                fejlede = 0
                tilstand = "afvist" if laes(sti("afvist")) == noegle_id() else "ok"
            except Exception as fejl:
                fejlede += 1
                tilstand = "afvist" if getattr(fejl, "code", 0) == 401 else "net"
                if fejlede in (1, 20):  # ikke en linje hvert kvarte minut, når GitHub er nede
                    print(f"GitHub svarer ikke, eller nøglen virker ikke: {fejl}", flush=True)
        if tilstand != sidst or time.time() - sagt > 60:
            til_admin(tilstand)
            sidst, sagt = tilstand, time.time()
        if d:
            til_admin("i-gang")
            udfoer(d)
            return  # systemd starter tjenesten igen, så en ny udgave af filen tages i brug
        if "--en-gang" in sys.argv:
            return
        time.sleep(PAUSE if fejlede < 5 else 60)


if __name__ == "__main__":
    main()
