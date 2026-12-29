#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# fjern-deploy-opsaet.sh — slår deploy fra telefonen til på serveren. Køres én
# gang (og igen, når nøglen fra GitHub skal skiftes). Se docs/fjern-deploy.md.
#
#   sudo bash scripts/fjern-deploy-opsaet.sh           sæt op, eller skift nøgle
#   sudo bash scripts/fjern-deploy-opsaet.sh --fjern   slå fra igen
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."
NAVN=badminton-fjern-deploy
NOEGLE=/etc/$NAVN.noegle
ENHED=/etc/systemd/system/$NAVN.service
API=https://api.github.com/repos/CesarDKK/badminton-score-counter

[ "$(id -u)" -eq 0 ] || { echo "Kør med sudo."; exit 1; }

if [ "${1:-}" = "--fjern" ]; then
    systemctl disable --now $NAVN 2>/dev/null || true
    rm -f "$ENHED" "$NOEGLE"
    systemctl daemon-reload
    echo "Deploy fra telefonen er slået fra. Slet også nøglen på github.com/settings/personal-access-tokens"
    exit 0
fi

# Samme bruger som ejer mappen, så git og filerne bliver ved med at passe
BRUGER="$(stat -c %U .)"
command -v python3 >/dev/null || { echo "python3 mangler: apt install -y python3"; exit 1; }
[ -d .git ] || { echo "Mappen er ikke hentet med git."; exit 1; }
runuser -u "$BRUGER" -- docker info >/dev/null 2>&1 || { echo "Brugeren $BRUGER kan ikke bruge Docker."; exit 1; }

read -r -s -p "Sæt nøglen fra GitHub ind, og tryk Enter (den vises ikke): " noegle </dev/tty
echo ""
# Et svar på en ordre, der ikke findes: 404 = nøglen må skrive, 401/403 = den må ikke. Ændrer intet.
# Nøglen gives på stdin, så den ikke kan ses i listen over programmer
kode="$(printf 'header = "Authorization: Bearer %s"\n' "$noegle" \
    | curl -s -o /dev/null -w '%{http_code}' -K - -X POST -d '{"state":"error"}' "$API/deployments/1/statuses")" || kode=000
case "$kode" in
    404|422) ;;
    401|403) echo "Nøglen virker ikke, eller den mangler retten \"Deployments: Read and write\" (svar $kode). Intet er ændret."; exit 1 ;;
    *) echo "GitHub svarede ikke som ventet (svar $kode). Prøv igen. Intet er ændret."; exit 1 ;;
esac

install -m 600 -o "$BRUGER" /dev/null "$NOEGLE"
printf '%s\n' "$noegle" > "$NOEGLE"
cat > "$ENHED" <<UNIT
[Unit]
Description=BadmintonApp: deploy fra telefonen (docs/fjern-deploy.md)
After=network-online.target docker.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=$BRUGER
WorkingDirectory=$PWD
ExecStart=/usr/bin/env python3 "$PWD/scripts/fjern-deploy.py"
StateDirectory=$NAVN
StateDirectoryMode=0700
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable $NAVN >/dev/null 2>&1
systemctl restart $NAVN
sleep 3
systemctl is-active --quiet $NAVN || { echo "Tjenesten startede ikke:"; journalctl -u $NAVN -n 20 --no-pager; exit 1; }
echo "Klar. Prøv \"Tjek\" fra telefonen: GitHub → badminton-score-counter → Actions → Server → Run workflow."
