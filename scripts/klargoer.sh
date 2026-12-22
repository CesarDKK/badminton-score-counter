#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# klargoer.sh — kører i sin egen container (badminton-klargoer) før backenderne ved
# hver start, og stopper så. Kan køres igen og igen.
#
#   1. Databasen: badminton_user må oprette og slette databaser, der hedder klub_…
#      (config/klubNavn.js), og intet andet nyt. Før brugte backenden MySQL's
#      rod-kode til det — med den kunne en fejl i backenden læse og slette alt.
#      Rettighederne til de klubber, der fandtes før, røres ikke.
#   2. Mapperne: containerne kører som den almindelige bruger "node" (1000). Filer
#      fra dengang, de kørte som rodbruger, får ny ejer. Indholdet røres ikke.
# ---------------------------------------------------------------------------
set -euo pipefail

export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
# Ved den allerførste start melder MySQL sig klar, lidt før den kan nås over netværket
for _ in $(seq 1 60); do
    mysql -h "${KLARGOER_DB_HOST:-mysql}" -uroot -e 'SELECT 1' >/dev/null 2>&1 && break
    sleep 1
done
mysql -h "${KLARGOER_DB_HOST:-mysql}" -uroot <<'SQL'
GRANT ALL PRIVILEGES ON `klub\_%`.* TO 'badminton_user'@'%';
SQL
echo "[klargoer] databasebrugeren må oprette klub-databaser"

for m in "${KLARGOER_MAPPER:-/mapper}"/*/; do
    n="$(find "$m" ! \( -user 1000 -group 1000 \) -print | wc -l | tr -d ' ')"
    # -h: et symbolsk link får selv ny ejer — det følges ikke
    [ "$n" -eq 0 ] || find "$m" ! \( -user 1000 -group 1000 \) -exec chown -h 1000:1000 {} +
    echo "[klargoer] $(basename "$m"): $n filer og mapper fik ny ejer"
done
