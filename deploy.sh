#!/usr/bin/env sh
# ---------------------------------------------------------------------------
# deploy.sh — det ENESTE du behøver køre for at deploye.
#
#   1. Sikrer at .env har alle hemmeligheder (genskaber/genererer efter behov).
#   2. Gemmer en kopi af databaserne og husker de containere, der kører nu, så
#      ./tilbage.sh kan køre den forrige version igen.
#      Bygger og starter alle containere og skriver commit og tidspunkt i
#      deploy-info/, som super-admin viser under Serverens helbred. Backenden
#      genstartes kun, når dens image er ændret (nr. 110).
#   3. Venter på, at backenden svarer sundt (højst 120 s), og tjekker så alle
#      tjenester og sites gennem nginx. Siger tydeligt fra, hvis noget ikke svarer.
#   4. Rydder gamle, ubrugte images (kun "dangling" — aldrig volumes eller data)
#      og holder byggecachen under 2 GB.
#   5. Måler, hvad der fylder disken (scripts/diskforbrug.sh) — super-admin viser
#      det under Serverens helbred.
#
# Ingen manuel redigering af .env. Sikker at køre igen og igen.
#
# Spilles der lige nu i en klub (scripts/aktive-kampe.sh), advarer scriptet,
# FØR noget genstartes, og spørger, om man vil fortsætte (standard: nej).
#   ./deploy.sh        spørg, hvis der er kampe i gang
#   ./deploy.sh -j     fortsæt uden at spørge (opdater-server.sh har allerede spurgt)
#   ./deploy.sh -k     fortsæt trods kampe, men stop, hvis databasen ikke kan kopieres
# Intet svar (Enter, eller ingen terminal) er et nej: deployet stopper, før noget er ændret.
# ---------------------------------------------------------------------------
set -eu
cd "$(dirname "$0")"

JA=0
JA_KAMPE=0
for arg in "$@"; do
    case "$arg" in
        -j|--ja) JA=1; JA_KAMPE=1 ;;
        -k|--trods-kampe) JA_KAMPE=1 ;;
        -h|--help) sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Ukendt valg: $arg (brug -j for at fortsætte uden at spørge)"; exit 1 ;;
    esac
done

# Kun ét deploy ad gangen (også deploy fra telefonen, scripts/fjern-deploy.py).
# Låsen slippes af sig selv, når scriptet slutter — også hvis det bliver afbrudt.
mkdir -p deploy-info 2>/dev/null || true
if command -v flock >/dev/null 2>&1 && ( : >> deploy-info/laas ) 2>/dev/null; then
    exec 9>> deploy-info/laas
    flock -n 9 || { echo "Et andet deploy er i gang — intet er ændret. Vent, til det er færdigt."; exit 1; }
fi

# Kampe i gang? Tjekkes før alt andet, så et "nej" ikke har ændret noget.
# Kan det ikke tjekkes (fx MySQL kører ikke), fortsættes der — så er der heller
# ingen kampe, der kan forstyrres.
echo "Tjekker, om der spilles kampe i klubberne lige nu ..."
if KAMPE="$(sh scripts/aktive-kampe.sh 2>/dev/null)"; then
    if [ -n "$KAMPE" ]; then
        echo ""
        echo "!!! ADVARSEL: der spilles kampe lige nu:"
        printf '%s\n' "$KAMPE" | sed 's/^/!!!   /'
        echo "!!! Et deploy kan give tællere og TV'er et kort hak, mens containerne skiftes."
        if [ "$JA_KAMPE" -eq 1 ]; then
            if [ "$JA" -eq 1 ]; then echo "Fortsætter alligevel (-j)."; else echo "Fortsætter alligevel (-k)."; fi
        else
            # Intet svar (Enter, eller ingen terminal at spørge i) er et nej
            printf 'Vil du fortsætte alligevel? [j/N] '
            read -r svar || svar=""
            case "$svar" in
                j|J|ja|Ja|JA|y|Y) echo "Fortsætter." ;;
                *) echo ""; echo "Deploy stoppet — intet er ændret. Prøv igen, når kampene er færdige (eller med -j for at fortsætte alligevel)."; exit 1 ;;
            esac
        fi
    else
        echo "Ingen kampe i gang."
    fi
else
    echo "Kunne ikke tjekke for kampe i gang (kører MySQL?) — fortsætter."
fi

sh scripts/ensure-env.sh

# Versionen, der deployes: commit (+ændret, hvis der er lokale ændringer i
# sporede filer) og tidspunktet. Skrives i deploy-info/version.json, som er
# monteret skrivebeskyttet i backenden (docker-compose.yml) — IKKE bygget ind
# i imaget: så skiftede imaget ved hvert deploy, og backenden blev genstartet
# (nr. 110). Backenden kalder aldrig git. safe.directory: mappen kan være ejet
# af en anden bruger end den, der kører scriptet.
g() { git -c safe.directory="$PWD" "$@"; }
GIT_SHA="$(g rev-parse --short=12 HEAD 2>/dev/null || echo ukendt)"
if [ "$GIT_SHA" != "ukendt" ] && [ -n "$(g status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    GIT_SHA="$GIT_SHA+ændret"
fi
DEPLOYET="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"

# Mappen findes før "up" — ellers opretter Docker den selv (ejet af root), og
# så kan versionen ikke skrives. Kan den ikke oprettes, vises bare "ukendt".
mkdir -p deploy-info 2>/dev/null || true

# Backend-containerens id og starttid før og efter — så scriptet kan sige, om
# backenden blev genstartet eller fik lov at køre videre. Kun til beskeden.
backend_id() { docker inspect -f '{{.Id}} {{.State.StartedAt}}' badminton-backend 2>/dev/null || true; }
BACKEND_FOER="$(backend_id)"

# Kopi af databaserne lige før (de 5 seneste beholdes). Kun når MySQL kører — ved
# den første installation er der intet at gemme. Scriptet sendes ind, så det er
# udgaven herfra, der bruges, også når containeren er ældre.
if docker exec badminton-mysql true >/dev/null 2>&1 && docker exec badminton-backup true >/dev/null 2>&1; then
    echo ""
    echo "Gemmer en kopi af databaserne ..."
    if KOPI="$(docker exec -i -e BACKUP_FOER_DEPLOY=1 badminton-backup bash -s < scripts/backup-loop.sh 2>&1)"; then
        echo "  $KOPI"
    else
        echo "!!! Kopien kunne ikke laves: $KOPI"
        if [ "$JA" -eq 1 ]; then
            echo "Fortsætter alligevel (-j)."
        else
            printf 'Vil du deploye uden en frisk kopi? [j/N] '
            read -r svar || svar=""
            case "$svar" in j|J|ja|Ja|JA|y|Y) ;; *) echo "Deploy stoppet — intet er ændret."; exit 1 ;; esac
        fi
    fi
fi

# De containere, der kører nu, huskes til ./tilbage.sh. De får først pladsen som
# "forrige", når der er skiftet noget ud — ellers ville to deploys af samme
# version efter hinanden glemme den rigtige forrige.
EGNE="badminton-backend badminton-frontend badminton-stats football-backend football-frontend planner-solver badminton-office badminton-video"
SHA_FOER="$(sed -n 's/.*"sha":"\([^"]*\)".*/\1/p' deploy-info/version.json 2>/dev/null || true)"
billed_id() { docker inspect -f '{{.Image}}' "$1" 2>/dev/null || true; }
ID_FOER=""
for c in $EGNE; do
    id="$(billed_id "$c")"
    ID_FOER="$ID_FOER$id "
    if [ -n "$id" ]; then docker tag "$id" "badminton-tilbage:ny-$c" 2>/dev/null || true; fi
done
husk_forrige() {
    ID_EFTER=""
    for c in $EGNE; do ID_EFTER="$ID_EFTER$(billed_id "$c") "; done
    for c in $EGNE; do
        if [ "$ID_FOER" != "$ID_EFTER" ] && docker image inspect "badminton-tilbage:ny-$c" >/dev/null 2>&1; then
            docker tag "badminton-tilbage:ny-$c" "badminton-tilbage:$c" || true
        fi
    done
    if [ "$ID_FOER" != "$ID_EFTER" ]; then printf '%s\n' "${SHA_FOER:-ukendt}" > deploy-info/forrige.txt 2>/dev/null || true; fi
}

echo ""
echo "Starter containere (version $GIT_SHA) ..."
if ! docker compose up -d --build; then
    husk_forrige
    echo ""
    echo "!!! FEJL: containerne kunne ikke bygges eller startes — se fejlen ovenfor."
    echo "!!! Virker appen ikke, så kør ./tilbage.sh for at starte den forrige version."
    exit 1
fi
husk_forrige
# Backup-scriptet er monteret, ikke bygget ind: er det ændret, kører containeren stadig det
# gamle, til den genstartes
if ! docker exec badminton-backup cat /backup-loop.sh 2>/dev/null | cmp -s - scripts/backup-loop.sh; then
    echo "Backup-scriptet er ændret — genstarter backup-tjenesten ..."
    docker restart badminton-backup >/dev/null || echo "Advarsel: backup-tjenesten kunne ikke genstartes."
fi
BACKEND_EFTER="$(backend_id)"

# Versionen til super-admin. Skrives til en ny fil, der så erstatter den gamle
# (backenden ser aldrig en halv fil). Kan den ikke skrives (fx mappen ejet af
# root), fortsætter deployet — super-admin viser så "ukendt".
skriv_version() {
    printf '{"sha":"%s","deployet":"%s"}\n' "$GIT_SHA" "$DEPLOYET" > deploy-info/version.json.ny 2>/dev/null || return 1
    mv -f deploy-info/version.json.ny deploy-info/version.json 2>/dev/null || return 1
}
if ! skriv_version; then
    rm -f deploy-info/version.json.ny 2>/dev/null || true
    echo "Advarsel: versionen kunne ikke skrives i deploy-info/ — super-admin viser \"ukendt\" (det er ikke farligt)."
fi

# Backenden er sund, når opstarten er færdig: databasen svarer, migrationerne
# er kørt, og baggrundsjobbene kører (/health i backend/server.js)
echo ""
# 120 s: efter en genstart af MySQL (fx når dens opsætning er ændret) og
# migrationstjek pr. klub kan opstarten godt tage over et minut — en falsk
# fejlmelding er værre end at vente lidt længere.
MAKS_VENT=120
echo "Venter på, at backenden svarer sundt (højst $MAKS_VENT s) ..."
VENTET=0
SUND=0
while [ "$VENTET" -lt "$MAKS_VENT" ]; do
    if docker exec badminton-backend node -e "require('http').get('http://127.0.0.1:3000/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))" >/dev/null 2>&1; then
        SUND=1
        break
    fi
    sleep 2
    VENTET=$((VENTET + 2))
    if [ $((VENTET % 10)) -eq 0 ] && [ "$VENTET" -lt "$MAKS_VENT" ]; then
        echo "  venter stadig ... ($VENTET af højst $MAKS_VENT s)"
    fi
done

if [ "$SUND" -ne 1 ]; then
    echo ""
    echo "!!! FEJL: backenden svarer ikke sundt efter $MAKS_VENT s."
    echo "!!! Appen virker sandsynligvis IKKE lige nu. De seneste linjer fra backendens log:"
    echo ""
    docker compose logs --tail 40 backend || true
    echo ""
    echo "!!! Den forrige version kan startes igen med det samme:  ./tilbage.sh"
    echo "!!! Send loggen ovenfor videre. Mere af loggen:  docker compose logs --tail 200 backend"
    exit 1
fi
echo "Backenden er sund (efter ca. $VENTET s)."
if [ -z "$BACKEND_FOER" ]; then
    echo "Backenden blev startet (den kørte ikke før)."
elif [ "$BACKEND_FOER" = "$BACKEND_EFTER" ]; then
    echo "Backenden kørte videre uden genstart (dens image og opsætning var uændret)."
else
    echo "Backenden blev genstartet (dens image eller opsætning var ændret)."
fi

# Alle tjenester og alle sites, gennem nginx som en besøgende. Først til sidst
# afgøres det, om deployet lykkedes — oprydningen kører uanset.
echo ""
echo "Tjekker, at alle tjenester og sites svarer ..."
ALT_SVARER=1
sh scripts/tjek-tjenester.sh || ALT_SVARER=0

# Gamle images, som ingen container bruger mere (hvert build efterlader det
# forrige uden navn). Kun dangling images: ingen volumes, ingen data.
echo ""
echo "Rydder gamle images ..."
docker image prune -f || echo "Advarsel: gamle images kunne ikke ryddes (det er ikke farligt)."

# Byggecachen: hvert build lægger nye lag, og de blev aldrig ryddet (6 GB på
# prod 2026-11-30). Højst 2 GB — de ældst brugte lag ryddes først, så næste
# deploy stadig bygger hurtigt. ("--filter until=" ryddede intet i en prøve med
# 2 måneder gammel cache, derfor et loft.) Uden -a: kun byggecache, aldrig
# images. --max-used-space kom i Docker 28;
# ældre Docker kender kun --keep-storage.
echo "Rydder gammel byggecache ..."
docker builder prune -f --max-used-space 2GB 2>/dev/null \
    || docker builder prune -f --keep-storage 2GB \
    || echo "Advarsel: byggecachen kunne ikke ryddes (det er ikke farligt)."

# Hvad fylder disken? Skrives i deploy-info/diskforbrug.json til super-admin
# (Serverens helbred). Læser kun — og et udfald her stopper aldrig deployet.
echo ""
echo "Måler diskforbruget ..."
sh scripts/diskforbrug.sh || echo "Advarsel: diskforbruget kunne ikke måles (det er ikke farligt)."

# Seneste nyhed til klubberne (siden Nyheder i admin). Er den gammel, og
# kom der lige noget nyt ud, som klubberne kan se, mangler der en nyhed.
NYHED="$(sh scripts/seneste-nyhed.sh 2>/dev/null || true)"
if [ -n "$NYHED" ]; then
    echo ""
    echo "Seneste nyhed til klubberne: $NYHED"
    echo "(Kom der noget nyt ud, som klubberne kan se, og står det ikke her? Så mangler der en nyhed.)"
fi

echo ""
if [ "$ALT_SVARER" -ne 1 ]; then
    echo "!!! Version $GIT_SHA er startet, men IKKE alt svarer — se linjerne med FEJL ovenfor."
    echo "!!! Prøv scripts/tjek-tjenester.sh igen om et minut. Virker det stadig ikke:"
    echo "!!!   ./tilbage.sh      kører den forrige version igen (under et minut)"
    exit 1
fi
echo "Deploy færdig: version $GIT_SHA. Alt svarer. (Gik noget alligevel galt: ./tilbage.sh)"
