#!/usr/bin/env sh
# ---------------------------------------------------------------------------
# tjek-tjenester.sh — svarer det hele? Bruges af deploy.sh og tilbage.sh, og kan
# køres alene. Ændrer intet.
#
# Hver tjeneste spørges inde fra sin egen container, og hvert site gennem nginx
# med sitets navn — præcis den vej, en besøgende kommer ind (uden Cloudflare).
# Det, der ikke svarer, prøves igen i højst TJEK_VENT sekunder (60).
#
# Udskriver én linje pr. tjek. Slutkode 0 = alt svarer, 1 = noget svarer ikke.
# ---------------------------------------------------------------------------
set -u
MAKS=${TJEK_VENT:-60}

node_ok() { docker exec "$1" node -e "require('http').get('http://127.0.0.1:$2/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))" >/dev/null 2>&1; }
site_ok() { docker exec badminton-frontend wget -q -T 10 -O /dev/null --header "Host: $1" "http://127.0.0.1$2" >/dev/null 2>&1; }

tjek() {
    case "$1" in
        backend)    node_ok badminton-backend 3000 ;;
        statistik)  node_ok badminton-stats 3002 ;;
        football)   node_ok football-backend 3001 ;;
        planner)    docker exec planner-solver python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=10).status == 200 else 1)" >/dev/null 2>&1 ;;
        video)      docker exec badminton-video python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=10).status == 200 else 1)" >/dev/null 2>&1 ;;
        office)     docker exec badminton-office python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=10).status == 200 else 1)" >/dev/null 2>&1 ;;
        n-app)      site_ok localhost /api/health ;;
        n-forside)  site_ok badmintonapp.dk / ;;
        n-stat)     site_ok statistik.badmintonapp.dk /api/seasons ;;
        n-planner)  site_ok planner.badmintonapp.dk / ;;
        n-football) site_ok footballapp.dk / ;;
        n-prove)    site_ok provebillede.dk / ;;
        n-cogj)     site_ok cogj.dk / ;;
    esac
}
navn() {
    case "$1" in
        backend) echo "Backenden (tælling, admin, TV)" ;; statistik) echo "Statistik-tjenesten (også Holdleder)" ;;
        football) echo "Football-tjenesten" ;; planner) echo "Planner-løseren" ;; office) echo "Visning af Office-filer" ;; video) echo "Videoer i Dokumenter" ;;
        n-app) echo "Klubbernes app gennem nginx" ;; n-forside) echo "badmintonapp.dk" ;;
        n-stat) echo "statistik.badmintonapp.dk" ;; n-planner) echo "planner.badmintonapp.dk" ;;
        n-football) echo "footballapp.dk" ;; n-prove) echo "provebillede.dk" ;; n-cogj) echo "cogj.dk" ;;
    esac
}

REST="backend statistik football planner office video n-app n-forside n-stat n-planner n-football n-prove n-cogj"
START=$(date +%s)
while :; do
    MANGLER=""
    for t in $REST; do
        if tjek "$t"; then echo "  OK    $(navn "$t")"; else MANGLER="$MANGLER $t"; fi
    done
    REST="$MANGLER"
    [ -z "$REST" ] && exit 0
    [ $(( $(date +%s) - START )) -ge "$MAKS" ] && break
    sleep 3
done
for t in $REST; do echo "  FEJL  $(navn "$t") svarer ikke"; done
exit 1
