#!/bin/bash
# Test af nginx-tls.sh (certifikatet til Cloudflare → serveren).
#   bash scripts/test-nginx-tls.sh
set -u
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fejl=0
ok()  { echo "  ok   $1"; }
nej() { echo "  FEJL $1"; fejl=1; }
forvent() { if eval "$2"; then ok "$1"; else nej "$1"; fi; }
koer() { TLS_DIR="$T/tls" TLS_ORIGIN_DIR="$T/origin" sh nginx-tls.sh; }
aftryk() { openssl x509 -in "$1" -noout -fingerprint -sha256; }
selvsigneret() { openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days "$3" -subj "/CN=test" -keyout "$2" -out "$1" >/dev/null 2>&1; }

ud=$(koer); forvent "første kørsel laver et certifikat" '[ -s "$T/tls/selv.crt" ] && [ -s "$T/tls/selv.key" ] && echo "$ud" | grep -q "nyt selvsigneret"'
forvent "aktiv.* peger på det selvlavede" '[ "$(readlink "$T/tls/aktiv.crt")" = "selv.crt" ] && [ "$(readlink "$T/tls/aktiv.key")" = "selv.key" ] && openssl x509 -in "$T/tls/aktiv.crt" -noout'
forvent "det holder mere end 9 år" 'openssl x509 -in "$T/tls/selv.crt" -noout -checkend $((9*365*24*3600)) >/dev/null'
forvent "klub-subdomæner er med" 'openssl x509 -in "$T/tls/selv.crt" -noout -text | grep -q "DNS:\*.badmintonapp.dk"'
forvent "nøglen kan kun læses af ejeren" '[ "$(stat -c %a "$T/tls/selv.key")" = "600" ]'

foer=$(aftryk "$T/tls/selv.crt"); ud=$(koer)
forvent "anden kørsel beholder certifikatet" '[ "$foer" = "$(aftryk "$T/tls/selv.crt")" ] && [ -z "$ud" ]'

selvsigneret "$T/tls/selv.crt" "$T/tls/selv.key" 200; foer=$(aftryk "$T/tls/selv.crt"); ud=$(koer)
forvent "under et år tilbage: fornyes" '[ "$foer" != "$(aftryk "$T/tls/selv.crt")" ] && echo "$ud" | grep -q fornyet'

echo "ikke en nøgle" > "$T/tls/selv.key"; ud=$(koer)
forvent "ødelagt nøgle: der laves et nyt par" 'openssl pkey -in "$T/tls/selv.key" -noout 2>/dev/null && echo "$ud" | grep -q "nyt selvsigneret"'

mkdir -p "$T/origin"; selvsigneret "$T/origin/origin.crt" "$T/origin/origin.key" 30; ud=$(koer)
forvent "Origin-certifikat bruges, når det ligger der" '[ "$(readlink "$T/tls/aktiv.crt")" = "$T/origin/origin.crt" ] && [ "$(readlink "$T/tls/aktiv.key")" = "$T/origin/origin.key" ]'

selvsigneret "$T/andet.crt" "$T/origin/origin.key" 30; ud=$(koer); r=$?
forvent "Origin-nøgle, der ikke passer: det selvlavede bruges, og nginx starter" '[ $r -eq 0 ] && [ "$(readlink "$T/tls/aktiv.crt")" = "selv.crt" ] && echo "$ud" | grep -q advarsel'

: > "$T/origin/origin.crt"; : > "$T/origin/origin.key"; ud=$(koer)
forvent "tomme Origin-filer: det selvlavede bruges" '[ "$(readlink "$T/tls/aktiv.crt")" = "selv.crt" ] && echo "$ud" | grep -q advarsel'

rm -rf "$T/origin"; ud=$(koer)
forvent "Origin fjernet igen: tilbage til det selvlavede" '[ "$(readlink "$T/tls/aktiv.crt")" = "selv.crt" ]'

[ $fejl -eq 0 ] && echo "nginx-tls: alle tjek bestået" || { echo "nginx-tls: FEJL"; exit 1; }
