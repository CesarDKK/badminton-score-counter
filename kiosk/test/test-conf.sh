#!/bin/bash
# Tester læsningen af kiosk.conf med de filer Notesblok faktisk laver:
# CRLF, BOM, ANSI (cp1252), UTF-16 og værdier med & og $.
#
#   bash kiosk/test/test-conf.sh

set -u
HER=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=../live/config/includes.chroot_after_packages/usr/lib/badminton-tv/conf.sh
. "$HER/../live/config/includes.chroot_after_packages/usr/lib/badminton-tv/conf.sh"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
ok=0 fejl=0

forvent() { # navn faktisk forventet
    if [ "$2" = "$3" ]; then
        ok=$((ok + 1))
    else
        fejl=$((fejl + 1))
        printf 'FEJL  %s\n      fik:      [%s]\n      forventet:[%s]\n' "$1" "$2" "$3"
    fi
}

# 1. Notesblok med CRLF og BOM, URL med & og $
printf '\xEF\xBB\xBF# kommentar\r\nTV_URL = https://lyngby.badmintonapp.dk/tv-v3.html?id=1&qr=0&x=$HOME\r\nNAVN=TV Bane 1 Øst\r\nSLUK_KL=23.59\r\n' > "$TMP/crlf.conf"
bt_read_conf "$TMP/crlf.conf"
forvent "CRLF+BOM: URL med & og \$" "$BT_TV_URL" 'https://lyngby.badmintonapp.dk/tv-v3.html?id=1&qr=0&x=$HOME'
forvent "CRLF+BOM: navn normaliseret" "$BT_NAVN" "tv-bane-1-oest"
forvent "CRLF+BOM: 23.59 → 23:59" "$BT_SLUK_KL" "23:59"
forvent "CRLF+BOM: ingen fejl" "$BT_FEJL" ""

# 2. ANSI (cp1252) med æøå i WiFi-navnet
printf 'TV_URL=http://192.168.1.50:8080/t/abc\nWIFI_NAVN=Hal \xe6\xf8\xe5\nWIFI_KODE=hemmelig123\n' > "$TMP/ansi.conf"
bt_read_conf "$TMP/ansi.conf"
forvent "ANSI: æøå konverteres til UTF-8" "$BT_WIFI_NAVN" "Hal æøå"
forvent "ANSI: kode" "$BT_WIFI_KODE" "hemmelig123"

# 3. UTF-16 (Notesblok "Unicode")
printf 'TV_URL=https://a.dk/x\r\nWIFI_NAVN=Hallen\r\n' | iconv -f UTF-8 -t UTF-16 > "$TMP/utf16.conf"
bt_read_conf "$TMP/utf16.conf"
forvent "UTF-16: URL" "$BT_TV_URL" "https://a.dk/x"
forvent "UTF-16: WiFi" "$BT_WIFI_NAVN" "Hallen"

# 4. Anførselstegn bevarer mellemrum i koden; # midt i en værdi er ikke en kommentar
printf 'TV_URL=https://a.dk/side#bane-2\nWIFI_NAVN=Hal\nWIFI_KODE=" med mellemrum "\n' > "$TMP/quotes.conf"
bt_read_conf "$TMP/quotes.conf"
forvent "Anførselstegn: mellemrum bevares" "$BT_WIFI_KODE" " med mellemrum "
forvent "# i URL bevares" "$BT_TV_URL" "https://a.dk/side#bane-2"

# 5. Fejl: manglende URL, for kort WiFi-kode
printf 'WIFI_NAVN=Hal\nWIFI_KODE=kort\n' > "$TMP/fejl.conf"
bt_read_conf "$TMP/fejl.conf"
forvent "Fejl: to fejl rapporteres" "$(printf '%s\n' "$BT_FEJL" | wc -l | tr -d ' ')" "2"

# 6. Forkert URL
printf 'TV_URL=lyngby.badmintonapp.dk\n' > "$TMP/url.conf"
bt_read_conf "$TMP/url.conf"
forvent "Fejl: URL uden http" "${BT_FEJL:+ja}" "ja"

# 7. Standardværdier og ukendt nøgle
printf 'TV_URL=https://a.dk/\nTV-URL=stavefejl\n' > "$TMP/std.conf"
bt_read_conf "$TMP/std.conf"
forvent "Standard: navn" "$BT_NAVN" "badminton-tv"
forvent "Standard: sluk" "$BT_SLUK_KL" "23:59"
forvent "Standard: cec" "$BT_CEC" "auto"
forvent "Standard: skalering" "$BT_SKALERING" "auto"
forvent "Ukendt nøgle giver advarsel" "${BT_ADVARSLER:+ja}" "ja"

# 8. SLUK_KL varianter
for par in "aldrig aldrig" "Nej aldrig" "7.05 07:05" "0:00 00:00" "25:00 23:59"; do
    ind=${par% *}; ud=${par#* }
    printf 'TV_URL=https://a.dk/\nSLUK_KL=%s\n' "$ind" > "$TMP/sluk.conf"
    bt_read_conf "$TMP/sluk.conf"
    forvent "SLUK_KL=$ind" "$BT_SLUK_KL" "$ud"
done

# 9. Skalering med komma
printf 'TV_URL=https://a.dk/\nSKALERING=1,5\n' > "$TMP/skala.conf"
bt_read_conf "$TMP/skala.conf"
forvent "SKALERING=1,5" "$BT_SKALERING" "1.5"

# 10. Sidste linje uden linjeskift
printf 'NAVN=x\nTV_URL=https://a.dk/sidst' > "$TMP/eof.conf"
bt_read_conf "$TMP/eof.conf"
forvent "Sidste linje uden linjeskift" "$BT_TV_URL" "https://a.dk/sidst"

# 11. OPDATERING: standard auto, først med og uden ø, ukendt værdi giver advarsel
printf 'TV_URL=https://a.dk/\n' > "$TMP/opd.conf"
bt_read_conf "$TMP/opd.conf"
forvent "Standard: opdatering" "$BT_OPDATERING" "auto"
for par in "foerst foerst" "Først foerst" "FØRST foerst" "fra fra" "Nej fra" "AUTO auto"; do
    ind=${par% *}; ud=${par#* }
    printf 'TV_URL=https://a.dk/\nOPDATERING=%s\n' "$ind" > "$TMP/opd.conf"
    bt_read_conf "$TMP/opd.conf"
    forvent "OPDATERING=$ind" "$BT_OPDATERING" "$ud"
done
printf 'TV_URL=https://a.dk/\nOPDATERING=hver uge\n' > "$TMP/opd.conf"
bt_read_conf "$TMP/opd.conf"
forvent "OPDATERING ukendt → auto" "$BT_OPDATERING" "auto"
forvent "OPDATERING ukendt giver advarsel" "${BT_ADVARSLER:+ja}" "ja"

# 12. SLUK: standard helt, standby, ukendt værdi giver advarsel
printf 'TV_URL=https://a.dk/\n' > "$TMP/sluk.conf"
bt_read_conf "$TMP/sluk.conf"
forvent "Standard: sluk" "$BT_SLUK" "helt"
for par in "helt helt" "Standby standby" "STANDBY standby" "sluk helt"; do
    ind=${par% *}; ud=${par#* }
    printf 'TV_URL=https://a.dk/\nSLUK=%s\n' "$ind" > "$TMP/sluk.conf"
    bt_read_conf "$TMP/sluk.conf"
    forvent "SLUK=$ind" "$BT_SLUK" "$ud"
done
printf 'TV_URL=https://a.dk/\nSLUK=dvale\n' > "$TMP/sluk.conf"
bt_read_conf "$TMP/sluk.conf"
forvent "SLUK ukendt → helt" "$BT_SLUK" "helt"
forvent "SLUK ukendt giver advarsel" "${BT_ADVARSLER:+ja}" "ja"
# SLUK og SLUK_KL er to forskellige nøgler
printf 'TV_URL=https://a.dk/\nSLUK=standby\nSLUK_KL=22.30\n' > "$TMP/sluk.conf"
bt_read_conf "$TMP/sluk.conf"
forvent "SLUK + SLUK_KL" "$BT_SLUK $BT_SLUK_KL" "standby 22:30"
# 13. WiFi-koden må aldrig stå i en advarsel (de ender i loggen og på skærmen)
for linje in 'WIFI_KODE: hemmelig99' 'wifi_kode hemmelig99' 'hemmelig99' 'WIFI_KODE hemme=lig99' 'hemmelig 99=x'; do
    printf 'TV_URL=https://a.dk/\n%s\n' "$linje" > "$TMP/kode.conf"
    bt_read_conf "$TMP/kode.conf"
    forvent "\"$linje\" giver advarsel" "${BT_ADVARSLER:+ja}" "ja"
    forvent "\"$linje\" står ikke i advarslen" "$(grep -c 'hemme\|lig99' <<<"$BT_ADVARSLER")" "0"
done
printf 'TV_URL=https://a.dk/\nWIFI_KODE: hemmelig99\n' > "$TMP/kode.conf"
bt_read_conf "$TMP/kode.conf"
forvent "siger hvilken linje og hvad der skal stå" "$BT_ADVARSLER" \
    "Linje 2 (WIFI_KODE) mangler et lighedstegn og blev ignoreret — skriv WIFI_KODE=…."
# Under installerens set -e må en ukendt linje ikke stoppe læsningen
printf 'vrøvl\nTV_URL=https://a.dk/\n' > "$TMP/kode.conf"
forvent "set -e: læses færdig" "$(bash -c 'set -Eeuo pipefail; . "$1"; bt_read_conf "$2"; echo "$BT_TV_URL"' _ "$HER/../live/config/includes.chroot_after_packages/usr/lib/badminton-tv/conf.sh" "$TMP/kode.conf")" "https://a.dk/"

# 14. WIFI_SKJULT
for par in "ja ja" "Ja ja" "nej nej" "måske nej"; do
    printf 'TV_URL=https://a.dk/\nWIFI_SKJULT=%s\n' "${par% *}" > "$TMP/skjult.conf"
    bt_read_conf "$TMP/skjult.conf"
    forvent "WIFI_SKJULT=${par% *}" "$BT_WIFI_SKJULT" "${par#* }"
done

# 14b. To WiFi-net
printf 'TV_URL=https://a.dk/\nWIFI_NAVN=Hal A\nWIFI_KODE=kodetilA1\nWIFI_NAVN_2=Hal B\nWIFI_KODE_2=" kode til B "\nWIFI_SKJULT_2=ja\n' > "$TMP/to.conf"
bt_read_conf "$TMP/to.conf"
forvent "to net: det første" "$BT_WIFI_NAVN|$BT_WIFI_KODE|$BT_WIFI_SKJULT" "Hal A|kodetilA1|nej"
forvent "to net: det andet" "$BT_WIFI_NAVN_2|$BT_WIFI_KODE_2|$BT_WIFI_SKJULT_2" "Hal B| kode til B |ja"
forvent "to net: ingen fejl eller advarsler" "$BT_FEJL$BT_ADVARSLER" ""
printf 'TV_URL=https://a.dk/\nWIFI_NAVN=Hal\nWIFI_KODE=hemmelig99\n' > "$TMP/to.conf"
bt_read_conf "$TMP/to.conf"
forvent "ét net: det andet er tomt (også efter en fil med to)" "$BT_WIFI_NAVN|$BT_WIFI_NAVN_2$BT_WIFI_KODE_2" "Hal|"
printf 'TV_URL=https://a.dk/\nWIFI_NAVN_2=Hal B\nWIFI_KODE_2=kodetilB1\n' > "$TMP/to.conf"
bt_read_conf "$TMP/to.conf"
forvent "kun net 2 udfyldt: bruges som det eneste" "$BT_WIFI_NAVN|$BT_WIFI_KODE|$BT_WIFI_NAVN_2|$BT_ADVARSLER" "Hal B|kodetilB1||"
printf 'TV_URL=https://a.dk/\nWIFI_NAVN=Hal\nWIFI_KODE=hemmelig99\nWIFI_NAVN_2=B\nWIFI_KODE_2=kort\n' > "$TMP/to.conf"
bt_read_conf "$TMP/to.conf"
forvent "for kort kode til net 2: siger hvilken" "$BT_FEJL" "WIFI_KODE_2 skal være mellem 8 og 63 tegn."
printf 'TV_URL=https://a.dk/\nWIFI_NAVN=Hal\nWIFI_KODE=hemmelig99\nWIFI_KODE_2: hemmelig88\n' > "$TMP/to.conf"
bt_read_conf "$TMP/to.conf"
forvent "net 2 uden lighedstegn: siger hvilken, men ikke koden" "$BT_ADVARSLER" \
    "Linje 4 (WIFI_KODE_2) mangler et lighedstegn og blev ignoreret — skriv WIFI_KODE_2=…."

# 15. Adgangslinket vises kun med de to første tegn
forvent "bt_vis_url: adgangslink" "$(bt_vis_url 'https://lyngby.badmintonapp.dk/t/AbC123xyz')" "https://lyngby.badmintonapp.dk/t/Ab…"
forvent "bt_vis_url: med parametre" "$(bt_vis_url 'https://a.dk/t/AbC123xyz?x=1')" "https://a.dk/t/Ab…?x=1"
forvent "bt_vis_url: almindelig adresse" "$(bt_vis_url 'https://a.dk/tv-v3.html?id=1')" "https://a.dk/tv-v3.html?id=1"

# Den medfølgende kiosk.conf giver ingen advarsler
bt_read_conf "$HER/../usb/kiosk.conf"
forvent "kiosk.conf: ingen advarsler" "$BT_ADVARSLER" ""

echo "$ok bestået, $fejl fejlet"
[ "$fejl" -eq 0 ]
