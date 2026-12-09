#!/usr/bin/env sh
# ---------------------------------------------------------------------------
# aktive-kampe.sh — er der kampe i gang i klubberne lige nu?
#
# Bruges af deploy.sh og opdater-server.sh, før noget genstartes: et deploy
# midt i en kamp kan give tælleren og TV'erne et hak, mens containerne skiftes.
#
# Skriver én linje pr. klub med kampe i gang, fx
#     Lyngby Badminton (lyngby): bane 1, 3
# og intet, hvis der ikke spilles nogen steder. Exit 0 = tjekket (også når der
# ikke er nogen), exit 2 = kunne ikke tjekke (fx MySQL kører ikke).
#
# En bane tæller som "kamp i gang", når den er aktiv, kampen ikke er afsluttet,
# der er talt point, sæt eller tid — og banen er ændret inden for den sidste
# time (så en kamp, nogen glemte at rydde i går, ikke tæller). Demoen (app.)
# tælles ikke med: den er åben for alle og bruges ikke til rigtige kampe.
#
# Forespørgslerne køres INDE i MySQL-containeren med dens egen root-kode
# (MYSQL_ROOT_PASSWORD i containeren) — koden forlader aldrig containeren og
# står hverken på kommandolinjen eller i output. Læser kun, ændrer intet.
# ---------------------------------------------------------------------------
set -u

MYSQL_CONTAINER="${MYSQL_CONTAINER:-badminton-mysql}"

docker exec -i "$MYSQL_CONTAINER" sh -s 2>/dev/null <<'INDE'
export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
TAB="$(printf '\t')"
klubber="$(mysql -uroot -N -B -e "SELECT db_name, subdomain, name FROM badminton_master.clubs WHERE is_active = 1 ORDER BY name")" || exit 2
printf '%s\n' "$klubber" | while IFS="$TAB" read -r db sub navn; do
    # Kun gyldige databasenavne sættes ind i forespørgslen
    case "$db" in ''|*[!A-Za-z0-9_]*) continue ;; esac
    baner="$(mysql -uroot -N -B -e "
        SELECT GROUP_CONCAT(c.court_number ORDER BY c.court_number SEPARATOR ', ')
          FROM \`$db\`.courts c
          JOIN \`$db\`.game_states g ON g.court_id = c.id
         WHERE c.is_active = 1
           AND g.match_completed = 0
           AND (g.player1_score > 0 OR g.player2_score > 0 OR g.player1_games > 0
                OR g.player2_games > 0 OR g.timer_seconds > 0)
           AND g.updated_at > NOW() - INTERVAL 60 MINUTE")" || continue
    if [ -n "$baner" ] && [ "$baner" != "NULL" ]; then
        printf '%s (%s): bane %s\n' "$navn" "$sub" "$baner"
    fi
done
INDE
