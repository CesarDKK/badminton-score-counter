#!/bin/bash
# Tester "Skift kun kiosk.conf" (usr/lib/badminton-tv/nykonf) med falske diske:
# hver "enhed" er en mappe, og mount/umount er links til den.
#
#   bash kiosk/test/test-nykonf.sh

set -u
HER=$(cd "$(dirname "$0")" && pwd)
LIB=$HER/../live/config/includes.chroot_after_packages/usr/lib/badminton-tv
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
ok=0 fejl=0
forvent() { # navn faktisk forventet
    if [ "$2" = "$3" ]; then ok=$((ok + 1)); else
        fejl=$((fejl + 1)); printf 'FEJL  %s\n      fik:      [%s]\n      forventet:[%s]\n' "$1" "$2" "$3"
    fi
}

mkdir -p "$TMP/bin"
cat > "$TMP/bin/mount" <<'EOS'
#!/bin/bash
[ "$1" = -o ] && shift 2
[ -d "$1" ] && [ ! -e "$1.defekt" ] || exit 32
rmdir "$2" && ln -s "$1" "$2"
EOS
printf '#!/bin/bash\n[ -L "$1" ] || exit 32\nrm "$1" && mkdir "$1"\n' > "$TMP/bin/umount"
printf '#!/bin/bash\necho "$T/dev/usb vfat"\n' > "$TMP/bin/lsblk"
printf '#!/bin/bash\n[ -d "$T/dev/$2" ] && echo "$T/dev/$2"\n' > "$TMP/bin/blkid"
printf '#!/bin/bash\nexit 0\n' > "$TMP/bin/setterm"
chmod +x "$TMP/bin/"*

GAMMEL='TV_URL=https://a.dk/t/GAMMELT12
WIFI_NAVN=Hal
WIFI_KODE=gammelkode'
nulstil() {
    rm -rf "${TMP:?}/dev" "${TMP:?}/pc" "${TMP:?}/usbmnt" "${TMP:?}/run"
    mkdir -p "$TMP/dev/usb/live"; : > "$TMP/dev/usb/live/filesystem.squashfs"
}
system() { mkdir -p "$TMP/dev/$1/etc/badminton-tv"; echo tv-bane1 > "$TMP/dev/$1/etc/hostname"
           printf '%s\n' "$GAMMEL" > "$TMP/dev/$1/etc/badminton-tv/kiosk.conf"; echo x > "$TMP/dev/$1/andet"; }
noegle() { printf '%s\r\n' "$@" > "$TMP/dev/usb/kiosk.conf"; }
koer() { T=$TMP PATH="$TMP/bin:$PATH" BT_TEST=1 BT_LIB=$LIB BT_PC_MNT=$TMP/pc BT_USB_MNT=$TMP/usbmnt BT_RUN=$TMP/run \
         bash "$LIB/nykonf" 2>&1; }
kode() { grep '^WIFI_KODE' "$TMP/dev/$1/etc/badminton-tv/kiosk.conf" 2>/dev/null; }
monteret() { find "$TMP/pc" "$TMP/usbmnt" -maxdepth 0 -type l | wc -l; }

# 1. Ny WiFi-kode: begge systemer skiftes, den gamle gemmes, intet andet røres
nulstil; system badminton-tv-a; system badminton-tv-b
noegle 'TV_URL=https://a.dk/t/NYTLINK12' 'WIFI_NAVN=Hal' 'WIFI_KODE=nykode1234' 'NAVN=tv-bane2'
ud=$(koer); forvent "skift: lykkes" "$?" 0
forvent "skift: system A (uden CR)" "$(kode badminton-tv-a)" "WIFI_KODE=nykode1234"
forvent "skift: system B" "$(kode badminton-tv-b)" "WIFI_KODE=nykode1234"
forvent "skift: kun root må læse den" "$(stat -c %a "$TMP/dev/badminton-tv-a/etc/badminton-tv/kiosk.conf")" 600
forvent "skift: den gamle gemt" "$(cat "$TMP/dev/badminton-tv-a/etc/badminton-tv/kiosk.conf.forrige")" "$GAMMEL"
forvent "skift: resten urørt" "$(cat "$TMP/dev/badminton-tv-a/andet")" x
forvent "skift: alt afmonteret" "$(monteret)" 0
forvent "skift: viser det nye og det gamle navn" "$(grep -c 'tv-bane2 (før: tv-bane1)' <<<"$ud")" 1
forvent "skift: hverken kode eller link på skærmen" "$(grep -c 'nykode1234\|NYTLINK12' <<<"$ud")" 0

# 2. Fejl i filen på nøglen: intet ændres
nulstil; system badminton-tv-a
noegle 'TV_URL=' 'WIFI_NAVN=Hal' 'WIFI_KODE=nykode1234'
ud=$(koer); forvent "fejl i filen: stopper" "$?" 1
forvent "fejl i filen: siger hvorfor" "$(grep -c 'TV_URL er ikke udfyldt' <<<"$ud")" 1
forvent "fejl i filen: intet ændret" "$(kode badminton-tv-a)" "WIFI_KODE=gammelkode"

# 3. System B er tomt (før den første opdatering), og en ældre PC med ét system
nulstil; system badminton-tv-a; mkdir -p "$TMP/dev/badminton-tv-b"
noegle 'TV_URL=https://a.dk/'
koer >/dev/null; forvent "tomt B: lykkes" "$?" 0
forvent "tomt B: forbliver tomt" "$(ls -A "$TMP/dev/badminton-tv-b")" ""
nulstil; system badminton-tv; noegle 'TV_URL=https://a.dk/' 'WIFI_NAVN=Hal' 'WIFI_KODE=nykode1234'
koer >/dev/null; forvent "ét system: skiftet" "$(kode badminton-tv)" "WIFI_KODE=nykode1234"

# 4. Ingen installation, og en disk, der ikke kan åbnes
nulstil; noegle 'TV_URL=https://a.dk/'
ud=$(koer); forvent "ikke installeret: siger det" "$?$(grep -c 'ikke Badminton TV installeret' <<<"$ud")" 11
nulstil; system badminton-tv-a; : > "$TMP/dev/badminton-tv-a.defekt"; noegle 'TV_URL=https://a.dk/'
ud=$(koer); forvent "defekt disk: siger det" "$?$(grep -c 'kunne ikke skrives' <<<"$ud")" 11

echo "$ok bestået, $fejl fejlet"
[ "$fejl" -eq 0 ]
