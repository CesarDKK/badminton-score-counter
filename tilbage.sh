#!/usr/bin/env sh
# ---------------------------------------------------------------------------
# tilbage.sh — kør den forrige version igen, når et deploy er gået galt.
#
# deploy.sh gemmer de containere, der kørte før. Dette script starter dem igen.
# Der bygges ikke noget, så det tager under et minut. Køres det én gang til,
# skiftes der tilbage til den nyeste version.
#
#   ./tilbage.sh        viser versionen og spørger
#   ./tilbage.sh -j     uden at spørge
#
# Databasen røres IKKE. Migrationer lægger kun noget til, så den forrige version
# kan normalt køre videre på den. Er selve data gået i stykker, ligger der en
# kopi fra lige før deployet — se INSTALL.md, "Gik et deploy galt?".
#
# Når fejlen er rettet på GitHub: git pull og ./deploy.sh som altid.
# ---------------------------------------------------------------------------
set -eu
cd "$(dirname "$0")"
CONTAINERE="badminton-backend badminton-frontend badminton-stats football-backend football-frontend planner-solver badminton-office badminton-video"

har() { docker image inspect "badminton-tilbage:$1" >/dev/null 2>&1; }
FUNDET=0
for c in $CONTAINERE; do har "$c" && FUNDET=1; done
if [ "$FUNDET" -eq 0 ]; then echo "Der er ingen forrige version at gå tilbage til på denne server."; exit 1; fi

FORRIGE="$(cat deploy-info/forrige.txt 2>/dev/null || echo ukendt)"
NU="$(sed -n 's/.*"sha":"\([^"]*\)".*/\1/p' deploy-info/version.json 2>/dev/null || true)"
echo "Kører nu:          version ${NU:-ukendt}"
echo "Der skiftes til:   version $FORRIGE"
if [ "${1:-}" != "-j" ] && [ "${1:-}" != "--ja" ]; then
    printf 'Tællere og TV-skærme får et kort hak. Fortsæt? [j/N] '
    read -r svar || svar=""
    case "$svar" in j|J|ja|Ja|JA|y|Y) ;; *) echo "Intet er ændret."; exit 1 ;; esac
fi

# Kun ét deploy ad gangen (også deploy fra telefonen, scripts/fjern-deploy.py).
# Låsen slippes af sig selv, når scriptet slutter — også hvis det bliver afbrudt.
mkdir -p deploy-info 2>/dev/null || true
if command -v flock >/dev/null 2>&1 && ( : >> deploy-info/laas ) 2>/dev/null; then
    exec 9>> deploy-info/laas
    flock -n 9 || { echo "Et andet deploy er i gang — intet er ændret. Vent, til det er færdigt."; exit 1; }
fi

for c in $CONTAINERE; do
    har "$c" || continue
    billede="$(docker inspect -f '{{.Config.Image}}' "$c" 2>/dev/null || true)"
    [ -n "$billede" ] || { echo "  $c findes ikke — springes over"; continue; }
    docker tag "$billede" "badminton-tilbage:bytter"
    docker tag "badminton-tilbage:$c" "$billede"
    docker tag "badminton-tilbage:bytter" "badminton-tilbage:$c"
done
docker compose up -d --no-build
docker rmi badminton-tilbage:bytter >/dev/null 2>&1 || true

printf '%s\n' "${NU:-ukendt}" > deploy-info/forrige.txt 2>/dev/null || true
printf '{"sha":"%s","deployet":"%s"}\n' "$FORRIGE" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" > deploy-info/version.json.ny 2>/dev/null \
    && mv -f deploy-info/version.json.ny deploy-info/version.json || true

echo ""
echo "Tjekker, at det hele svarer ..."
if TJEK_VENT=120 sh scripts/tjek-tjenester.sh; then
    echo ""; echo "Færdig: serveren kører version $FORRIGE."
else
    echo ""; echo "!!! Noget svarer stadig ikke. Se loggen:  docker compose logs --tail 80"; exit 1
fi
