#!/bin/sh
# Skriver den nyeste nyhed til klubberne ("ÅÅÅÅ-MM-DD – titel") fra
# frontend/js/nyheder-data.js — til deploy.sh, så det kan ses, hvis en ny
# funktion er kommet ud uden en nyhed. Ingen node på serveren: læses med sed,
# derfor står "dato:" og "titel:" på hver sin linje i datafilen.
# Brug: sh scripts/seneste-nyhed.sh [datafil]. Exit 1, hvis der ingen nyhed er.
set -eu
FIL="${1:-frontend/js/nyheder-data.js}"
[ -r "$FIL" ] || exit 1
DATO="$(tr -d '\r' < "$FIL" | sed -n "s/^ *dato: '\([0-9-]*\)',*$/\1/p" | head -n 1)"
TITEL="$(tr -d '\r' < "$FIL" | sed -n "s/^ *titel: '\(.*\)',*$/\1/p" | head -n 1)"
[ -n "$DATO" ] || exit 1
echo "$DATO – $TITEL"
