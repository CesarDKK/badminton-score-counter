#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# fjern-deploy-opsaet.sh — slår deploy fra telefonen til på serveren. Køres én
# gang. Nøglen fra GitHub skrives og skiftes i super-admin, ikke her. Se
# docs/fjern-deploy.md.
#
#   sudo bash scripts/fjern-deploy-opsaet.sh           sæt op
#   sudo bash scripts/fjern-deploy-opsaet.sh --fjern   slå fra igen
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."
NAVN=badminton-fjern-deploy
ENHED=/etc/systemd/system/$NAVN.service

[ "$(id -u)" -eq 0 ] || { echo "Kør med sudo."; exit 1; }

if [ "${1:-}" = "--fjern" ]; then
    systemctl disable --now $NAVN 2>/dev/null || true
    rm -f "$ENHED" deploy-info/fjern-deploy.json
    systemctl daemon-reload
    echo "Deploy fra telefonen er slået fra. Fjern også nøglen i super-admin og på github.com/settings/personal-access-tokens"
    exit 0
fi

# Samme bruger som ejer mappen, så git og filerne bliver ved med at passe
BRUGER="$(stat -c %U .)"
command -v python3 >/dev/null || { echo "python3 mangler: apt install -y python3"; exit 1; }
[ -d .git ] || { echo "Mappen er ikke hentet med git."; exit 1; }
runuser -u "$BRUGER" -- docker info >/dev/null 2>&1 || { echo "Brugeren $BRUGER kan ikke bruge Docker."; exit 1; }

# Nøglen skrives af appen som bruger 1000 (server-noegle/noegle) og kan kun læses af den og root
[ "$BRUGER" = root ] || [ "$(id -u "$BRUGER")" -eq 1000 ] || { echo "Mappen ejes af $BRUGER, som ikke kan læse nøglen fra appen. Skriv til Claude."; exit 1; }
grep -q server-noegle docker-compose.yml && [ -d server-noegle ] || { echo "Kør først ./deploy.sh, så appen er med på den nyeste version."; exit 1; }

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
echo "Klar. Skriv nøglen fra GitHub i super-admin → Login og mail → Deploy fra telefonen."
