#!/usr/bin/env sh
# ---------------------------------------------------------------------------
# diskforbrug.sh — hvad fylder serverens disk? Køres af deploy.sh efter hvert
# deploy (kan også køres alene: sh scripts/diskforbrug.sh).
#
# Skriver deploy-info/diskforbrug.json, som backenden læser (monteret
# skrivebeskyttet), så super-admin viser fordelingen under Serverens helbred —
# ingen kommandoer at taste på serveren. Kun tal i filen; navne og forklaringer
# står i super-admin. Læser kun, sletter intet.
#
# Mapperne i volumes måles inde i containerne (docker exec), så scriptet ikke
# behøver root. En måling, der fejler, udelades bare (bytes -1).
# ---------------------------------------------------------------------------
cd "$(dirname "$0")/.." || exit 0
UD=deploy-info/diskforbrug.json

# Højst 2 min pr. måling — en hængende du må ikke holde deployet hen
t() { if command -v timeout >/dev/null 2>&1; then timeout 120 "$@"; else "$@"; fi; }

# kB fra "du -sk" (første kolonne) → bytes; -1, hvis målingen fejlede
kb() { awk 'NR==1 && $1 ~ /^[0-9]+$/ { printf "%.0f", $1 * 1024; ok=1 } END { if (!ok) printf "-1" }'; }

# Sum af "du -sk"-linjer (flere filer) → bytes; 0 hvis der ingen filer er
kbsum() { awk '$1 ~ /^[0-9]+$/ { s += $1 } END { printf "%.0f", s * 1024 }'; }

du_i() {   # container sti …  → bytes (summen af stierne)
    c=$1; shift
    t docker exec "$c" du -sk "$@" 2>/dev/null | awk '$1 ~ /^[0-9]+$/ { s += $1; ok=1 } END { if (ok) printf "%.0f", s * 1024; else printf "-1" }'
}

# Dockers egne tal ("3.2GB", "512.4MB", "0B" — decimale enheder) → bytes
docker_df() {   # type (Images, Containers, "Local Volumes", "Build Cache") felt (Size|Reclaimable)
    t docker system df --format '{{.Type}}|{{.Size}}|{{.Reclaimable}}' 2>/dev/null \
        | awk -F'|' -v type="$1" -v felt="$2" '
            $1 == type {
                v = (felt == "Size") ? $2 : $3
                sub(/ .*/, "", v)                       # "1.2GB (50%)" → "1.2GB"
                n = v; sub(/[A-Za-z]+$/, "", n)
                e = v; sub(/^[0-9.]+/, "", e)
                f = 1
                if (e == "kB" || e == "KB") f = 1e3
                else if (e == "MB") f = 1e6
                else if (e == "GB") f = 1e9
                else if (e == "TB") f = 1e12
                printf "%.0f", n * f; ok = 1
            }
            END { if (!ok) printf "-1" }'
}

# Disken som helhed (roden)
set -- $(df -Pk / 2>/dev/null | awk 'NR==2 { printf "%.0f %.0f %.0f", $2*1024, $3*1024, $4*1024 }')
DISK_TOTAL=${1:--1}; DISK_BRUGT=${2:--1}; DISK_LEDIG=${3:--1}

IMAGES=$(docker_df Images Size);              IMAGES_FRI=$(docker_df Images Reclaimable)
CACHE=$(docker_df 'Build Cache' Size);        CACHE_FRI=$(docker_df 'Build Cache' Reclaimable)
CONTAINERE=$(docker_df Containers Size)
VOLUMES=$(docker_df 'Local Volumes' Size)

# MySQL: hele datamappen og heraf binlogs (ændringsloggen) + hvor længe de gemmes
MYSQL=$(du_i badminton-mysql /var/lib/mysql)
BINLOGS=$(t docker exec badminton-mysql sh -c 'du -sk /var/lib/mysql/binlog.[0-9]* 2>/dev/null' | kbsum)
BINLOG_DAGE=$(t docker exec badminton-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B -e "SELECT IF(@@log_bin, @@binlog_expire_logs_seconds, -1)" 2>/dev/null' \
    | awk 'NR==1 && $1 ~ /^-?[0-9]+$/ { printf "%.0f", ($1 < 0 ? -1 : $1 / 86400); ok=1 } END { if (!ok) printf "-2" }')

# Den fulde backup: databasedumps og billedarkiver hver for sig
BACKUP_DB=$(t docker exec badminton-backup sh -c 'du -sk /backups/db-*.sql.gz 2>/dev/null' | kbsum)
BACKUP_BILLEDER=$(t docker exec badminton-backup sh -c 'du -sk /backups/uploads-*.tar.gz 2>/dev/null' | kbsum)
BACKUP_ANTAL=$(t docker exec badminton-backup sh -c 'ls /backups/db-*.sql.gz 2>/dev/null | wc -l' | awk 'NR==1 { printf "%d", $1; ok=1 } END { if (!ok) printf "-1" }')

UPLOADS=$(du_i badminton-backup /data/uploads /data/football_uploads)
KLUBBACKUPS=$(du_i badminton-backend /app/club-backups)
STATISTIK=$(du_i badminton-stats /data)

# Systemets log (journald) og apt's pakkecache
JOURNAL=$(journalctl --disk-usage 2>/dev/null | awk '{
    for (i = 1; i <= NF; i++) if ($i ~ /^[0-9.]+[KMGT]$/) {
        n = $i; e = substr(n, length(n)); sub(/[KMGT]$/, "", n)
        f = (e == "K") ? 1024 : (e == "M") ? 1048576 : (e == "G") ? 1073741824 : 1099511627776
        printf "%.0f", n * f; ok = 1; exit
    } } END { if (!ok) printf "-1" }')
APT=$(du -sk /var/cache/apt 2>/dev/null | kb)

mkdir -p deploy-info 2>/dev/null || true
{
    printf '{"tid":"%s",' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    printf '"disk":{"total":%s,"brugt":%s,"ledig":%s},' "$DISK_TOTAL" "$DISK_BRUGT" "$DISK_LEDIG"
    printf '"docker":{"images":%s,"imagesFri":%s,"cache":%s,"cacheFri":%s,"containere":%s,"volumes":%s},' \
        "$IMAGES" "$IMAGES_FRI" "$CACHE" "$CACHE_FRI" "$CONTAINERE" "$VOLUMES"
    printf '"mysql":{"total":%s,"binlogs":%s,"binlogDage":%s},' "$MYSQL" "$BINLOGS" "$BINLOG_DAGE"
    printf '"backup":{"db":%s,"billeder":%s,"antal":%s},' "$BACKUP_DB" "$BACKUP_BILLEDER" "$BACKUP_ANTAL"
    printf '"uploads":%s,"klubBackups":%s,"statistik":%s,' "$UPLOADS" "$KLUBBACKUPS" "$STATISTIK"
    printf '"system":{"journal":%s,"apt":%s}}\n' "$JOURNAL" "$APT"
} > "$UD.ny" 2>/dev/null && mv -f "$UD.ny" "$UD" 2>/dev/null || {
    rm -f "$UD.ny" 2>/dev/null
    echo "Advarsel: diskforbruget kunne ikke skrives i deploy-info/ (det er ikke farligt)."
    exit 0
}
echo "Diskforbruget er målt — se super-admin under Serverens helbred."
