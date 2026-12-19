#!/bin/sh
# Certifikatet til strækningen Cloudflare → serveren (port 443).
#
# Kører i nginx-containeren før nginx starter (/docker-entrypoint.d/). Cloudflare
# står i tilstanden "Full": trafikken krypteres, men certifikatet tjekkes ikke,
# så serveren laver sit eget — der er ingen filer at flytte rundt eller forny i
# hånden.
#
#   - Mangler certifikatet, eller er der under et år tilbage, laves et nyt
#     (10 år). Containeren genstarter ved hvert deploy, så tjekket kører tit.
#   - Ligger der et Cloudflare Origin-certifikat i TLS_ORIGIN_DIR (origin.crt +
#     origin.key), bruges det i stedet — så kan Cloudflare skiftes til
#     "Full (strict)". Er filerne i stykker, bruges det selvlavede, så en
#     slåfejl ikke tager alle sites ned.
#
# nginx læser altid aktiv.crt / aktiv.key (nginx.conf).
set -u

DIR="${TLS_DIR:-/etc/nginx/tls}"
ORIGIN="${TLS_ORIGIN_DIR:-/etc/nginx/tls-origin}"
DAGE=3650
FORNY_FOER=$((365 * 24 * 3600))
NAVNE="badmintonapp.dk footballapp.dk provebillede.dk cogj.dk"

sig() { echo "nginx-tls: $*"; }

mkdir -p "$DIR" || { sig "kan ikke oprette $DIR"; exit 1; }

gyldigt_par() {
    # Certifikatet kan læses, og nøglen hører til det
    [ -s "$1" ] && [ -s "$2" ] || return 1
    a=$(openssl x509 -in "$1" -noout -pubkey 2>/dev/null) || return 1
    b=$(openssl pkey -in "$2" -pubout 2>/dev/null) || return 1
    [ -n "$a" ] && [ "$a" = "$b" ]
}

lav_selv() {
    san=""
    for n in $NAVNE; do san="$san,DNS:$n,DNS:*.$n"; done
    rm -f "$DIR/selv.crt.ny" "$DIR/selv.key.ny"
    ( umask 077; openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
        -days "$DAGE" -subj "/CN=badmintonapp-origin" -addext "subjectAltName=${san#,}" \
        -keyout "$DIR/selv.key.ny" -out "$DIR/selv.crt.ny" >/dev/null 2>&1 ) \
        && gyldigt_par "$DIR/selv.crt.ny" "$DIR/selv.key.ny" \
        && mv -f "$DIR/selv.key.ny" "$DIR/selv.key" && mv -f "$DIR/selv.crt.ny" "$DIR/selv.crt"
    r=$?
    rm -f "$DIR/selv.crt.ny" "$DIR/selv.key.ny"
    return $r
}

if ! gyldigt_par "$DIR/selv.crt" "$DIR/selv.key"; then
    if lav_selv; then sig "nyt selvsigneret certifikat lavet ($DAGE dage)"
    else sig "FEJL: certifikatet kunne ikke laves"; exit 1; fi
elif ! openssl x509 -in "$DIR/selv.crt" -noout -checkend "$FORNY_FOER" >/dev/null 2>&1; then
    # Under et år tilbage. Går fornyelsen galt, virker det gamle stadig.
    if lav_selv; then sig "certifikatet er fornyet ($DAGE dage)"
    else sig "advarsel: certifikatet kunne ikke fornyes — det gamle bruges"; fi
fi

# Relative henvisninger til det selvlavede, så mappen kan monteres et andet sted
crt="selv.crt"; key="selv.key"
if [ -e "$ORIGIN/origin.crt" ] || [ -e "$ORIGIN/origin.key" ]; then
    if gyldigt_par "$ORIGIN/origin.crt" "$ORIGIN/origin.key"; then
        crt="$ORIGIN/origin.crt"; key="$ORIGIN/origin.key"
        sig "bruger Origin-certifikatet i $ORIGIN"
    else
        sig "advarsel: origin.crt og origin.key i $ORIGIN passer ikke sammen eller kan ikke læses — det selvsignerede bruges"
    fi
fi

ln -sf "$crt" "$DIR/aktiv.crt" && ln -sf "$key" "$DIR/aktiv.key" || { sig "FEJL: kan ikke pege aktiv.crt/aktiv.key"; exit 1; }
exit 0
