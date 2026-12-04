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
#   4. Genstarter serveren, hvis en opdatering kræver det (fx en ny kerne) —
#      efter at have spurgt.
#
# Data (databaser, uploads, backups) ligger i volumes og røres ikke.
# Tag et snapshot i Hetzner-konsollen først.
#
#   ./opdater-server.sh        spørger om snapshot og om genstart
#   ./opdater-server.sh -j     svarer ja til begge (uden opsyn)
#
# Alt skrives også i /var/log/badminton-opdatering.log.
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")"

JA=0
[ "${1:-}" = "-j" ] && JA=1

if [ "$(id -u)" -ne 0 ]; then
    exec sudo "$PWD/$(basename "$0")" "$@"
fi

LOG=/var/log/badminton-opdatering.log
exec > >(tee -a "$LOG") 2>&1

trin() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
spoerg() { # spoerg "tekst" → 0 ved ja (Enter er ja)
    [ "$JA" -eq 1 ] && return 0
    local svar
    read -r -p "$1 [J/n] " svar </dev/tty || svar=n
    case "$svar" in ''|j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac
}

echo ""
echo "Opdatering af serveren startet $(date '+%Y-%m-%d %H:%M')"
# shellcheck disable=SC1091
. /etc/os-release 2>/dev/null && echo "System: ${PRETTY_NAME:-ukendt}"
df -h / | tail -1 | awk '{print "Disk: " $3 " brugt af " $2 " (" $4 " fri)"}'

if ! spoerg "Har du taget et snapshot i Hetzner-konsollen?"; then
    echo "Stoppet — tag et snapshot først og kør scriptet igen."
    exit 1
fi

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
for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 2
done
docker info >/dev/null 2>&1 || { echo "!!! FEJL: Docker svarer ikke efter opdateringen."; exit 1; }
echo "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?'), $(docker compose version --short 2>/dev/null || echo '?')"

# ── 2. Base-images ─────────────────────────────────────────
trin "Henter nye base-images (MySQL 8.4, Node 22, nginx, Python)"
# Kun tjenester med et færdigt image (MySQL) hentes; de andre bygges.
# --ignore-buildable kom i Compose 2.15 — ældre kender kun --ignore-pull-failures.
docker compose pull --ignore-buildable 2>/dev/null \
    || docker compose pull --ignore-pull-failures
# --pull: byg oven på de nyeste node:22-alpine, nginx:alpine og python:3.12-slim
docker compose build --pull

# ── 3. Start appen på de nye images ────────────────────────
trin "Starter appen (./deploy.sh)"
sh ./deploy.sh

# ── 4. Genstart, hvis det kræves ───────────────────────────
trin "Færdig"
df -h / | tail -1 | awk '{print "Disk: " $3 " brugt af " $2 " (" $4 " fri)"}'
if [ -f /var/run/reboot-required ]; then
    echo "Serveren skal genstartes for at bruge opdateringerne:"
    sed 's/^/  /' /var/run/reboot-required.pkgs 2>/dev/null | sort -u || true
    if spoerg "Genstart serveren nu? Appen starter selv igen efter 1-2 minutter."; then
        echo "Genstarter $(date '+%H:%M') ..."
        sleep 2
        systemctl reboot
    else
        echo "Husk at genstarte senere:  reboot"
    fi
else
    echo "Ingen genstart nødvendig. Serveren er opdateret."
fi
