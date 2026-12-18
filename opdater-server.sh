#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# opdater-server.sh — opdaterer serveren under appen. Køres i hånden, fx en
# gang om måneden, på et tidspunkt uden kampe (appen er nede et par minutter).
#
#   1. Linux og pakkerne (apt) — med Docker, hvis den er installeret fra
#      Dockers pakkekilde. Spørger aldrig undervejs: ændrede opsætningsfiler
#      beholdes, og tjenester genstartes automatisk (needrestart).
#   2. De images, appen bygger på (Node, nginx, Python, MySQL 8.4).
#      ./deploy.sh henter dem aldrig selv — den bygger oven på dem, der ligger
#      på serveren, så uden dette trin bliver de aldrig opdateret.
#   3. ./deploy.sh — starter appen på de nye images, venter på, at backenden
#      er sund, og rydder op (gamle images, byggecache).
#   4. Opsummering: hvad der blev opdateret (pakker, Docker, base-images),
#      om det gik godt, og om serveren skal genstartes. Gemmes også, så den
#      kan ses igen bagefter (-s) — også når scriptet stopper med en fejl.
#   5. Genstarter serveren, hvis en opdatering kræver det (fx en ny kerne) —
#      efter at have spurgt.
#
# Data (databaser, uploads, backups) ligger i volumes og røres ikke.
# Tag et snapshot i Hetzner-konsollen først.
#
#   ./opdater-server.sh        spørger om snapshot og om genstart
#   ./opdater-server.sh -j     svarer ja til begge (uden opsyn)
#   ./opdater-server.sh -s     viser opsummeringen fra sidste kørsel
#
# Alt skrives også i /var/log/badminton-opdatering.log, opsummeringen i
# /var/log/badminton-opdatering-seneste.txt — og i super-admin under Serverens
# helbred (deploy-info/serveropdatering.json + .txt).
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")"

LOG=${OPDATER_LOG:-/var/log/badminton-opdatering.log}
SENESTE=${OPDATER_SENESTE:-/var/log/badminton-opdatering-seneste.txt}

JA=0
case "${1:-}" in
    -j) JA=1 ;;
    -s) cat "$SENESTE" 2>/dev/null || echo "Ingen opsummering endnu — scriptet er ikke kørt på denne server."
        exit 0 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
    exec sudo "$PWD/$(basename "$0")" "$@"
fi

exec > >(tee -a "$LOG") 2>&1

trin() { FASE=$1; printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
spoerg() { # spoerg "tekst" → 0 ved ja (Enter er ja)
    [ "$JA" -eq 1 ] && return 0
    local svar
    read -r -p "$1 [J/n] " svar </dev/tty || svar=n
    case "$svar" in ''|j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac
}
disk() { df -h / | tail -1 | awk '{print $3 " brugt af " $2 " (" $4 " fri)"}'; }

START_TID=$(date '+%Y-%m-%d %H:%M')
START_ISO=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
echo ""
echo "Opdatering af serveren startet $START_TID"
# shellcheck disable=SC1091
. /etc/os-release 2>/dev/null && echo "System: ${PRETTY_NAME:-ukendt}"
echo "Disk: $(disk)"

if ! spoerg "Har du taget et snapshot i Hetzner-konsollen?"; then
    echo "Stoppet — tag et snapshot først og kør scriptet igen."
    exit 1
fi

# Spilles der lige nu? Appen er nede et par minutter undervejs, så spørg FØR
# noget ændres (standard: nej). Med -j fortsættes der (uden opsyn). ./deploy.sh
# kaldes bagefter med -j, så der ikke spørges to gange.
echo ""
echo "Tjekker, om der spilles kampe i klubberne lige nu ..."
if KAMPE="$(sh ./scripts/aktive-kampe.sh 2>/dev/null)"; then
    if [ -n "$KAMPE" ]; then
        echo ""
        echo "!!! ADVARSEL: der spilles kampe lige nu:"
        printf '%s\n' "$KAMPE" | sed 's/^/!!!   /'
        echo "!!! Opdateringen gør appen utilgængelig i et par minutter."
        if [ "$JA" -eq 1 ]; then
            echo "Fortsætter alligevel (-j)."
        else
            read -r -p "Vil du fortsætte alligevel? [j/N] " svar </dev/tty || svar=n
            case "$svar" in
                j|J|ja|Ja|JA|y|Y) echo "Fortsætter." ;;
                *) echo "Stoppet — intet er ændret. Kør scriptet igen, når kampene er færdige."; exit 1 ;;
            esac
        fi
    else
        echo "Ingen kampe i gang."
    fi
else
    echo "Kunne ikke tjekke for kampe i gang (kører MySQL?) — fortsætter."
fi

# ── Udgangspunktet, så opsummeringen kan sige, hvad der skiftede ──
TMP=$(mktemp -d)
BASE_IMAGES=(node:26-alpine nginx:alpine python:3.12-slim mysql:8.4)

# Installerede pakker: "navn version", sorteret
pakker() { dpkg-query -W -f='${binary:Package} ${Version}\n' 2>/dev/null | LC_ALL=C sort -k1,1 || true; }
# Et images id (12 tegn) og programmets version fra dets miljø (NODE_VERSION,
# NGINX_VERSION, PYTHON_VERSION, MYSQL_VERSION). "-" hvis imaget ikke findes.
image_info() {
    docker image inspect -f '{{.Id}}|{{range .Config.Env}}{{.}} {{end}}' "$1" 2>/dev/null \
        | awk -F'|' '{ id = $1; sub(/^sha256:/, "", id); v = "?"
                       n = split($2, e, " ")
                       for (i = 1; i <= n; i++) if (e[i] ~ /^(NODE|NGINX|PYTHON|MYSQL)_VERSION=/) { sub(/^[A-Z]+_VERSION=/, "", e[i]); v = e[i]; break }
                       print substr(id, 1, 12), v; exit }' \
        | grep . || echo "- -"
}
docker_version() { docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?'; }

pakker > "$TMP/pakker-foer"
for img in "${BASE_IMAGES[@]}"; do image_info "$img" > "$TMP/img-foer-${img//[:\/]/_}"; done
DOCKER_FOER=$(docker_version)
DISK_FOER=$(disk)
FASE="start"
OPSUMMERET=0

opsummering() { # opsummering <fejlkode>
    set +e
    OPSUMMERET=1
    local status=$1 a b n
    pakker > "$TMP/pakker-efter"
    # navn  før  efter  ("-" = fandtes ikke)
    awk 'NR == FNR { foer[$1] = $2; next }
         { efter[$1] = $2 }
         END { for (p in foer) if (!(p in efter)) print p, foer[p], "-"
               for (p in efter) if (!(p in foer)) print p, "-", efter[p]
                                else if (foer[p] != efter[p]) print p, foer[p], efter[p] }' \
        "$TMP/pakker-foer" "$TMP/pakker-efter" | LC_ALL=C sort -k1,1 > "$TMP/aendret"
    awk '$2 != "-" && $3 != "-" { printf "  %-34s %s → %s\n", $1, $2, $3 }' "$TMP/aendret" > "$TMP/opdateret"
    awk '$2 == "-" { printf "  + %-32s %s\n", $1, $3 }' "$TMP/aendret" > "$TMP/nye"
    awk '$3 == "-" { printf "  - %-32s %s\n", $1, $2 }' "$TMP/aendret" > "$TMP/fjernet"

    {
        echo "════════════════════════════════════════════════════════════"
        echo " OPSUMMERING — opdatering af serveren"
        echo "════════════════════════════════════════════════════════════"
        echo "Tidspunkt:   $START_TID – $(date '+%H:%M')  ($((SECONDS / 60)) min $((SECONDS % 60)) s)"
        if [ "$status" -eq 0 ]; then
            echo "Resultat:    OK — alt gik godt, appen kører"
        else
            echo "Resultat:    !!! STOPPET under \"$FASE\" (fejlkode $status)"
            echo "             Se fejlen længere oppe, eller:  tail -n 80 $LOG"
        fi
        echo "System:      ${PRETTY_NAME:-ukendt}, kerne $(uname -r)"
        a=$DOCKER_FOER; b=$(docker_version)
        if [ "$a" = "$b" ]; then echo "Docker:      $b (uændret)"; else echo "Docker:      $a → $b"; fi
        echo "Disk:        før $DISK_FOER"
        echo "             nu  $(disk)"
        echo ""
        echo "Base-images:"
        for img in "${BASE_IMAGES[@]}"; do
            read -r ida va < "$TMP/img-foer-${img//[:\/]/_}"
            read -r idb vb < <(image_info "$img")
            if [ "$idb" = "-" ]; then
                printf '  %-18s findes ikke på serveren\n' "$img"
            elif [ "$ida" = "$idb" ]; then
                printf '  %-18s %s (uændret)\n' "$img" "$vb"
            elif [ "$ida" = "-" ]; then
                printf '  %-18s %s (hentet)\n' "$img" "$vb"
            elif [ "$va" = "$vb" ]; then
                printf '  %-18s %s (nyt image: sikkerhedsrettelser i systemet under)\n' "$img" "$vb"
            else
                printf '  %-18s %s → %s\n' "$img" "$va" "$vb"
            fi
        done
        echo ""
        echo "Linux-pakker: $(wc -l < "$TMP/opdateret") opdateret, $(wc -l < "$TMP/nye") nye, $(wc -l < "$TMP/fjernet") fjernet"
        echo ""
        if [ -f /var/run/reboot-required ]; then
            echo "Genstart:    NØDVENDIG — på grund af: $(sort -u /var/run/reboot-required.pkgs 2>/dev/null | paste -sd ' ')"
        else
            echo "Genstart:    ikke nødvendig"
        fi
    } > "$TMP/top"

    {
        cat "$TMP/top"
        if [ -s "$TMP/aendret" ]; then
            echo ""
            echo "────────────── Alle ændrede pakker ──────────────"
            cat "$TMP/opdateret" "$TMP/nye" "$TMP/fjernet"
        fi
    } > "$SENESTE"
    N_OPDATERET=$(wc -l < "$TMP/opdateret"); N_NYE=$(wc -l < "$TMP/nye"); N_FJERNET=$(wc -l < "$TMP/fjernet")
    SLUT_ISO=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
    gem_til_admin "$status"

    # På skærmen: højst 20 pakker — resten står i filen
    echo ""
    cat "$TMP/top"
    n=$(wc -l < "$TMP/aendret")
    if [ "$n" -gt 0 ]; then
        echo ""
        echo "Ændrede pakker:"
        cat "$TMP/opdateret" "$TMP/nye" "$TMP/fjernet" | head -n 20
        [ "$n" -gt 20 ] && echo "  … og $((n - 20)) flere."
    fi
    echo ""
    echo "Opsummeringen er gemt — se den igen med:  ./opdater-server.sh -s"
}

# Til super-admin (Serverens helbred): deploy-info/ er monteret skrivebeskyttet
# i backenden, som med versionen og diskforbruget. Tallene og tilstanden i
# serveropdatering.json, hele opsummeringen i serveropdatering.txt. Skrives til
# en ny fil, der så erstatter den gamle (backenden ser aldrig en halv fil).
# genstart: nej | noedvendig | udfoert | udskudt
gem_til_admin() { # gem_til_admin <fejlkode> [genstart]
    local status=$1 genstart=${2:-} ok=true fase=""
    if [ -z "$genstart" ]; then
        if [ -f /var/run/reboot-required ]; then genstart=noedvendig; else genstart=nej; fi
    fi
    if [ "$status" -ne 0 ]; then ok=false; fase=${FASE//[\"\\]/}; fi
    mkdir -p deploy-info 2>/dev/null || true
    if ! {
        printf '{"start":"%s","slut":"%s","ok":%s,"fase":"%s","fejlkode":%d,"opdateret":%d,"nye":%d,"fjernet":%d,"genstart":"%s"}\n' \
            "$START_ISO" "$SLUT_ISO" "$ok" "$fase" "$status" "$N_OPDATERET" "$N_NYE" "$N_FJERNET" "$genstart" \
            > deploy-info/serveropdatering.json.ny 2>/dev/null \
        && cp "$SENESTE" deploy-info/serveropdatering.txt.ny 2>/dev/null \
        && mv -f deploy-info/serveropdatering.txt.ny deploy-info/serveropdatering.txt \
        && mv -f deploy-info/serveropdatering.json.ny deploy-info/serveropdatering.json
    }; then
        rm -f deploy-info/serveropdatering.*.ny
        echo "Advarsel: opsummeringen kunne ikke gemmes til super-admin (det er ikke farligt)."
    fi
}

# Også når et trin fejler (set -e), kommer opsummeringen — med det trin, der fejlede
afslut() {
    local status=$?
    [ "$OPSUMMERET" -eq 1 ] || opsummering "$status"
    rm -rf "$TMP"
}
trap afslut EXIT

# ── 1. Linux og pakkerne ───────────────────────────────────
trin "Opdaterer Linux og pakkerne"
export DEBIAN_FRONTEND=noninteractive
# Ubuntus needrestart spørger ellers, hvilke tjenester der skal genstartes
export NEEDRESTART_MODE=a
APT_VALG=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
apt-get update
apt-get full-upgrade "${APT_VALG[@]}"
apt-get autoremove --purge -y
apt-get clean

# En ny Docker genstarter dockerd — vent på, at den svarer igen
FASE="Docker starter igen"
for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 2
done
docker info >/dev/null 2>&1 || { echo "!!! FEJL: Docker svarer ikke efter opdateringen."; exit 1; }
echo "Docker $(docker_version), $(docker compose version --short 2>/dev/null || echo '?')"

# ── 2. Base-images ─────────────────────────────────────────
trin "Henter nye base-images (MySQL 8.4, Node 26, nginx, Python)"
# Kun tjenester med et færdigt image (MySQL) hentes; de andre bygges.
# --ignore-buildable kom i Compose 2.15 — ældre kender kun --ignore-pull-failures.
docker compose pull --ignore-buildable 2>/dev/null \
    || docker compose pull --ignore-pull-failures
# --pull: byg oven på de nyeste node:26-alpine, nginx:alpine og python:3.12-slim
docker compose build --pull

# ── 3. Start appen på de nye images ────────────────────────
trin "Starter appen (./deploy.sh)"
sh ./deploy.sh -j   # -j: der er allerede spurgt om kampe i gang (øverst)
# Node-images fra en tidligere hovedversion (fx node:22-alpine efter skiftet
# til 26) bruges ikke længere; "image prune" rører dem ikke, da de har et navn.
for gammel in $(docker image ls --format '{{.Repository}}:{{.Tag}}' node 2>/dev/null); do
    [ "$gammel" = "node:26-alpine" ] || docker image rm "$gammel" >/dev/null 2>&1 || true
done

# ── 4. Opsummering og genstart ─────────────────────────────
FASE="opsummering"
opsummering 0
if [ -f /var/run/reboot-required ]; then
    echo ""
    # Svaret skrives under "Genstart:" i den gemte opsummering
    if spoerg "Genstart serveren nu? Appen starter selv igen efter 1-2 minutter."; then
        sed -i "/^Genstart:/a\\             → genstartet $(date +%H:%M)" "$SENESTE"
        gem_til_admin 0 udfoert
        echo "Genstarter $(date '+%H:%M') ..."
        rm -rf "$TMP"
        sleep 2
        systemctl reboot
    else
        sed -i "/^Genstart:/a\\             → IKKE genstartet endnu — husk:  reboot" "$SENESTE"
        gem_til_admin 0 udskudt
        echo "Husk at genstarte senere:  reboot"
    fi
fi
