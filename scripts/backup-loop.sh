#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Automatisk backup af HELE installationen. Kører i sin egen container
# (badminton-backup) og gentager i en løkke.
#
#   - Alle databaser i én dump (badminton_counter, alle klub-databaser,
#     badminton_master OG football_tournament) via --all-databases.
#   - De uploadede billeder (badminton + football) som tar-arkiv.
#   - Rydder op i backups ældre end BACKUP_RETENTION_DAYS — men kun efter en
#     dump, der er kontrolleret god.
#
# Dumpen kontrolleres, før den tæller som en backup: mysqldump skal være endt
# uden fejl (pipefail — før blev kun gzips udfald set, så en tom dump blev meldt
# som "færdig"), den pakkede fil skal kunne læses, have en rimelig størrelse og
# slutte med mysqldumps "Dump completed". Fejler den, slettes de gamle IKKE.
#
# Udfaldet skrives i status.json i backup-mappen, og en kopi lægges i sin egen
# mappe (BACKUP_STATUS_DIR). Backenden læser kopien (config/fuldBackup.js), og super-admin viser "Fuld backup" under Serverens
# helbred — så en backup, der er holdt op med at virke, kan ses.
#
# Adgangskoden lægges i en beskyttet ~/.my.cnf, så den aldrig står på en
# kommandolinje (synlig i procesliste/`docker inspect`).
#
# Én gang om ugen (BACKUP_PROEVE_DAGE) prøves den nyeste dump også gendannet: en
# midlertidig MySQL inde i denne container læser den ind, og antallet af databaser og
# tabeller sammenlignes med, hvad der var, da dumpen blev taget (tabeltal.txt). Den
# rigtige database røres ikke. En prøve, der mislykkes, tages om ved næste backup.
#
# BACKUP_EEN_GANG=1: tag én backup og afslut (0 = god dump) — til afprøvning.
# BACKUP_FOER_DEPLOY=1: kun databaserne, gemt som foerdeploy-*.sql.gz (de 5 nyeste
#   beholdes, højst i FOERDEPLOY_DAGE dage), uden status.json — bruges af deploy.sh.
# BACKUP_PROEV_NU=1: prøv den nyeste dump gendannet nu (0 = det lykkedes).
# ---------------------------------------------------------------------------
set -uo pipefail

RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
# Kopierne før deploy: slettede medlemsoplysninger må ikke ligge i dem længere end 30 dage i alt
FOERDEPLOY_DAGE=20
# En dump af alle databaser fylder mange MB; under dette er den ikke rigtig
MIN_BYTES="${BACKUP_MIN_BYTES:-20000}"
DEST="${BACKUP_DEST:-/backups}"
PROEVE_DAGE="${BACKUP_PROEVE_DAGE:-7}"
# Kopi af status.json, som backenden må læse — den har ikke adgang til selve backupperne
STATUS_KOPI="${BACKUP_STATUS_DIR:-}"

# Credentials-fil i stedet for -p på kommandolinjen
umask 077
cat > /root/.my.cnf <<EOF
[client]
host=${BACKUP_DB_HOST:-mysql}
user=root
password=${MYSQL_ROOT_PASSWORD}
EOF

log() { echo "[backup $(date -u '+%Y-%m-%d %H:%M:%SZ')] $*"; }
iso() { date -u "$@" '+%Y-%m-%dT%H:%M:%SZ'; }
stoerrelse() { stat -c %s "$1" 2>/dev/null || echo 0; }
del_status() {
    if [ -z "$STATUS_KOPI" ] || [ ! -f "$DEST/status.json" ]; then return 0; fi
    chmod 755 "$STATUS_KOPI"
    cp "$DEST/status.json" "$STATUS_KOPI/status.json.part" && chmod 644 "$STATUS_KOPI/status.json.part" \
        && mv "$STATUS_KOPI/status.json.part" "$STATUS_KOPI/status.json"
}
# Tekst, der kan stå i JSON: uden anførselstegn, backslash og linjeskift
ren() { tr -d '"\\' | tr '\n\r\t' '   ' | cut -c1-300; }

# status.json: seneste kørsel, og den nyeste gode dump, der ligger i mappen
skriv_status() {   # ok(true|false)  fejltekst  uploads_ok(true|false|null)
    local ok="$1" fejl="$2" up_ok="$3" nyeste gode_tid="null" gode_bytes=0 antal
    nyeste="$(ls -1t "$DEST"/db-*.sql.gz 2>/dev/null | head -n 1 || true)"
    if [ -n "$nyeste" ]; then
        gode_tid="\"$(iso -r "$nyeste")\""
        gode_bytes="$(stoerrelse "$nyeste")"
    fi
    antal="$(ls -1 "$DEST"/db-*.sql.gz 2>/dev/null | wc -l | tr -d ' ')"
    if [ -n "$fejl" ]; then fejl="\"$(printf '%s' "$fejl" | ren)\""; else fejl="null"; fi
    printf '{"tid":"%s","ok":%s,"fejl":%s,"uploadsOk":%s,"senesteGode":%s,"senesteGodeBytes":%s,"antal":%s,"intervalTimer":%s,"beholdDage":%s,"proeve":%s}\n' \
        "$(iso)" "$ok" "$fejl" "$up_ok" "$gode_tid" "$gode_bytes" "$antal" "$INTERVAL_HOURS" "$RETENTION_DAYS" "$(cat "$DEST/proeve.json" 2>/dev/null || echo null)" \
        > "$DEST/status.json.part" && mv "$DEST/status.json.part" "$DEST/status.json"
    del_status || log "Advarsel: status.json kunne ikke deles med backenden"
}

# En kontrolleret dump af alle databaser i filen $1. Sætter DUMP_FEJL (tom = god).
dump_til() {
    local fil="$1" tmp="$1.part"
    DUMP_FEJL=""
    if mysqldump --defaults-file=/root/.my.cnf \
            --all-databases --single-transaction --quick \
            --routines --triggers --events \
            2>/tmp/dump.err | gzip > "$tmp"; then
        if ! gzip -t "$tmp" 2>/dev/null; then
            DUMP_FEJL="den pakkede dump er beskadiget (gzip -t)"
        elif [ "$(stoerrelse "$tmp")" -lt "$MIN_BYTES" ]; then
            DUMP_FEJL="dumpen er kun $(stoerrelse "$tmp") bytes — for lille til at være en rigtig dump"
        elif [ "$(gzip -dc "$tmp" | tail -n 5 | grep -c 'Dump completed')" -lt 1 ]; then
            DUMP_FEJL="dumpen slutter ikke med 'Dump completed' — den er afbrudt"
        fi
    else
        DUMP_FEJL="mysqldump fejlede: $(ren < /tmp/dump.err)"
    fi
    if [ -z "$DUMP_FEJL" ]; then mv "$tmp" "$fil"; else rm -f "$tmp"; fi
}

# Databaser med antal tabeller: "navn antal" pr. linje, sorteret. $@ = mysql-kommandoen
tabeltal() {
    "$@" -N -B -e "SELECT table_schema, COUNT(*) FROM information_schema.tables WHERE table_type = 'BASE TABLE'
        AND table_schema NOT IN ('mysql','sys','information_schema','performance_schema') GROUP BY table_schema ORDER BY table_schema" 2>/dev/null
}

# De databaser, hvor antallet af tabeller er forskelligt (højst 3): "lyngby 40/41"
forskel() {
    awk 'NR == FNR { a[$1] = $2; next } { b[$1] = $2 } END { for (d in a) if (a[d] != b[d]) print d, b[d] + 0 "/" a[d]; for (d in b) if (!(d in a)) print d, b[d] "/0" }' \
        <(printf '%s\n' "$1") <(printf '%s\n' "$2") | sort | head -n 3 | paste -sd ',' - | sed 's/,/, /g'
}

# Prøv den nyeste dump gendannet i en midlertidig MySQL. Udfaldet i proeve.json.
proev_gendannelse() {
    local dump mappe pid="" fejl="" rigtig proevet sok antal_db=0 antal_tab=0
    dump="$(ls -1t "$DEST"/db-*.sql.gz 2>/dev/null | head -n 1 || true)"
    [ -n "$dump" ] || { log "Ingen backup at prøve endnu"; return 1; }
    mappe="$(mktemp -d /tmp/proeve.XXXXXX)"
    sok="$mappe/s.sock"
    log "Prøver at gendanne $(basename "$dump") i en midlertidig database ..."
    # Tallene fra da dumpen blev taget. Databasen selv kan være ændret siden: efter et deploy
    # opretter backenden nye tabeller i samme sekunder, som den første dump tages
    if [ "$(head -n 1 "$DEST/tabeltal.txt" 2>/dev/null)" = "$(basename "$dump")" ]; then rigtig="$(tail -n +2 "$DEST/tabeltal.txt")"
    else rigtig="$(tabeltal mysql --defaults-file=/root/.my.cnf)"; fi
    # Den udpakkede kopi skal kunne være der — hellere springe over end fylde serverens disk
    if [ "$(df -Pk /tmp | awk 'NR==2 { print $4 }')" -lt "$(( $(stoerrelse "$dump") / 1024 * 20 + 1048576 ))" ]; then
        fejl="der er for lidt ledig disk til prøven"
    elif ! mysqld --no-defaults --user=root --initialize-insecure --datadir="$mappe/data" >"$mappe/log" 2>&1; then
        fejl="den midlertidige database kunne ikke oprettes"
    else
        mysqld --no-defaults --user=root --datadir="$mappe/data" --socket="$sok" --skip-networking --mysqlx=OFF \
            --performance-schema=OFF --innodb-buffer-pool-size=64M --skip-log-bin --pid-file="$mappe/pid" >>"$mappe/log" 2>&1 &
        pid=$!
        for _ in $(seq 1 60); do mysqladmin --no-defaults -uroot --socket="$sok" ping >/dev/null 2>&1 && break; sleep 1; done
        if ! gzip -dc "$dump" | mysql --no-defaults -uroot --socket="$sok" 2>"$mappe/fejl"; then
            fejl="dumpen kunne ikke læses ind: $(ren < "$mappe/fejl")"
        else
            proevet="$(tabeltal mysql --no-defaults -uroot --socket="$sok")"
            antal_db="$(printf '%s\n' "$proevet" | grep -c .)"
            antal_tab="$(printf '%s\n' "$proevet" | awk '{ n += $2 } END { print n + 0 }')"
            if [ "$antal_db" -eq 0 ]; then fejl="der var ingen databaser i dumpen"
            elif [ -n "$rigtig" ] && [ "$rigtig" != "$proevet" ]; then 
                fejl="den gendannede kopi har ikke de samme databaser og tabeller som den rigtige ($(forskel "$rigtig" "$proevet"))"; fi
        fi
        kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
    fi
    rm -rf "$mappe"
    if [ -n "$fejl" ]; then fejl="$(printf '%s' "$fejl" | ren)"; log "FEJL: prøven af backuppen mislykkedes: $fejl"; else log "Backuppen kan gendannes: $antal_db databaser, $antal_tab tabeller"; fi
    printf '{"tid":"%s","ok":%s,"fejl":%s,"databaser":%s,"tabeller":%s}' "$(iso)" \
        "$([ -z "$fejl" ] && echo true || echo false)" "$([ -z "$fejl" ] && echo null || echo "\"$fejl\"")" "$antal_db" "$antal_tab" > "$DEST/proeve.json.part" \
        && mv "$DEST/proeve.json.part" "$DEST/proeve.json"
    [ -z "$fejl" ]
}

# Er det en uge siden, backuppen sidst blev prøvet — eller mislykkedes den sidste prøve?
proeve_tid() { grep -q '"ok":false' "$DEST/proeve.json" 2>/dev/null || [ -z "$(find "$DEST/proeve.json" -mtime -"$PROEVE_DAGE" 2>/dev/null)" ]; }

lav_backup() {
    mkdir -p "$DEST"
    chmod 700 "$DEST"                 # kun backup-tjenesten; status.json deles via STATUS_KOPI
    rm -f "$DEST"/*.sql.gz.part "$DEST"/*.tar.gz.part   # rester fra en afbrudt kørsel
    ts="$(date -u '+%Y%m%d-%H%M%S')"
    db_fil="$DEST/db-$ts.sql.gz"
    up_fil="$DEST/uploads-$ts.tar.gz"
    local fejl="" up_ok="null" foer efter

    log "Starter dump af alle databaser → $db_fil"
    # Ændrer tabellerne sig, mens dumpen tages (migrationer efter et deploy), tages den om
    for _ in 1 2 3; do
        foer="$(tabeltal mysql --defaults-file=/root/.my.cnf)"
        dump_til "$db_fil"
        fejl="$DUMP_FEJL"
        efter="$(tabeltal mysql --defaults-file=/root/.my.cnf)"
        if [ -n "$fejl" ] || [ "$foer" = "$efter" ]; then break; fi
        log "Tabellerne blev ændret under dumpen — tager den om lidt efter"
        sleep "${BACKUP_IGEN_PAUSE:-10}"
    done
    if [ -z "$fejl" ]; then printf '%s\n%s\n' "$(basename "$db_fil")" "$efter" > "$DEST/tabeltal.txt"; fi
    if [ -z "$fejl" ]; then
        log "Database-dump færdig og kontrolleret ($(du -h "$db_fil" | cut -f1))"
    else
        log "FEJL under database-dump: $fejl — de gamle backups beholdes"
    fi

    # Uploadede billeder — begge volumes hvis de findes. Uden videoerne i Dokumenter: arkivet
    # pakkes hver dag og gemmes i 14, så 1 GB video ville fylde 14 GB på serveren
    if [ -d /data ]; then
        log "Arkiverer uploads → $up_fil"
        if tar czf "$up_fil.part" -C /data --exclude='uploads/*/.dokumenter/*.mp4' uploads football_uploads 2>/dev/null; then
            mv "$up_fil.part" "$up_fil"
            up_ok="true"
            log "Uploads-arkiv færdig ($(du -h "$up_fil" | cut -f1))"
        else
            rm -f "$up_fil.part"
            up_ok="false"
            log "Advarsel: kunne ikke arkivere alle uploads (fortsætter)"
        fi
    fi

    # Ryd kun op i gamle backups efter en god dump — ellers ville 14 dages
    # fejlede kørsler stille og roligt slette alle de gode
    ryd() {
        find "$DEST" -maxdepth 1 -type f -name "$1" -mtime +"${2:-$RETENTION_DAYS}" -print -delete | while read -r f; do
            log "Slettet gammel backup: $(basename "$f")"
        done
    }
    # Billederne for sig: fejler deres arkiv i 14 dage, må de gamle gode arkiver ikke forsvinde
    [ "$up_ok" = "true" ] && ryd 'uploads-*.tar.gz'
    if [ -z "$fejl" ]; then
        ryd 'db-*.sql.gz'
        ryd 'foerdeploy-*.sql.gz' "$FOERDEPLOY_DAGE"
        # Ny logfil hver dag, så de gamle kan udløbe (docker-compose: binlog-expire-logs-seconds)
        mysql --defaults-file=/root/.my.cnf -e 'FLUSH BINARY LOGS' 2>/dev/null || log "Advarsel: databasens ændringslog kunne ikke skifte fil"
        skriv_status true "" "$up_ok"
        proeve_tid && { proev_gendannelse || true; }
        skriv_status true "" "$up_ok"
        return 0
    fi
    skriv_status false "$fejl" "$up_ok"
    return 1
}

if [ "${BACKUP_FOER_DEPLOY:-}" = "1" ]; then
    mkdir -p "$DEST"
    fil="$DEST/foerdeploy-$(date -u '+%Y%m%d-%H%M%S').sql.gz"
    dump_til "$fil"
    if [ -n "$DUMP_FEJL" ]; then echo "$DUMP_FEJL" >&2; exit 1; fi
    ls -1t "$DEST"/foerdeploy-*.sql.gz | tail -n +6 | while read -r f; do rm -f "$f"; done
    echo "$(basename "$fil") ($(du -h "$fil" | cut -f1))"
    exit 0
fi

if [ "${BACKUP_PROEV_NU:-}" = "1" ]; then
    proev_gendannelse; kode=$?
    # Udfaldet til super-admin med det samme (kun når den seneste backup selv var god)
    if grep -q '^{"tid":"[^"]*","ok":true' "$DEST/status.json" 2>/dev/null; then
        skriv_status true "" "$(sed -n 's/.*"uploadsOk":\([a-z]*\).*/\1/p' "$DEST/status.json")"
    fi
    exit "$kode"
fi

if [ "${BACKUP_EEN_GANG:-}" = "1" ]; then
    lav_backup
    exit $?
fi

del_status || true                    # den seneste kørsel kan ses med det samme
log "Backup-service startet (interval ${INTERVAL_HOURS}t, opbevaring ${RETENTION_DAYS} dage)"
# Nedlukning ved deploy: bash er proces 1 i containeren, og proces 1 dør ikke af
# SIGTERM af sig selv — uden fælden ventede Docker 10 s og slog så det hele ihjel.
# Arbejdet kører derfor i baggrunden med "wait", så fælden kommer til med det
# samme, også midt i en dump eller i den lange pause. En afbrudt dump efterlader
# kun en .part-fil; den ryddes, og dumpen tages om, når containeren starter igen.
stop() {
    log "Stopper (signal)"
    trap - TERM INT
    kill -TERM 0 2>/dev/null   # dump, gzip og sleep — proces 1 selv overlever det
    exit 0
}
trap stop TERM INT

while true; do
    # Fejler den (fx fordi en migration ændrer tabellerne lige nu), prøves igen om et
    # kvarter i stedet for at vente et helt døgn
    lav_backup & if wait $!; then pause=$(( INTERVAL_HOURS * 3600 )); else pause=900; fi
    sleep "$pause" & wait $!
done
