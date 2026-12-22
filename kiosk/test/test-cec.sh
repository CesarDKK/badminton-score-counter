#!/bin/bash
# Tester HDMI-CEC (usr/lib/badminton-tv/cec) og den automatiske slukning
# (usr/lib/badminton-tv/sluk) med SLUK=helt og SLUK=standby — med en falsk
# cec-ctl, der spiller et TV, og falske systemctl, timedatectl og opdatering.
#
#   bash kiosk/test/test-cec.sh

set -u
HER=$(cd "$(dirname "$0")" && pwd)
LIB=$HER/../live/config/includes.chroot_after_packages/usr/lib/badminton-tv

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

# ── Et falsk TV på CEC-bussen ──────────────────────────────
# $TMP/fys-<enhed>: enhedens fysiske adresse; $TMP/tilstande: TV'ets svar på
# give-device-power-status, ét pr. spørgsmål ("intet" = svarer ikke).
mkdir -p "$TMP/bin" "$TMP/kort" "$TMP/run"
cat > "$TMP/bin/cec-ctl" <<'EOF'
#!/bin/bash
enhed=$2; shift 2
case "${1:-}" in
    '') printf 'Driver Info:\n\tPhysical Address           : %s\n' "$(cat "$T/fys-${enhed##*/}" 2>/dev/null || echo f.f.f.f)" ;;
    --playback) ;;
    --to)
        echo "${enhed##*/} $3 ${4:-}" >> "$T/sendt"
        case "$3" in
            --give-device-power-status)
                svar=$(head -1 "$T/tilstande" 2>/dev/null); sed -i 1d "$T/tilstande" 2>/dev/null
                [ -n "$svar" ] && [ "$svar" != intet ] || exit 1
                printf 'Received from TV (0):\n\tREPORT_POWER_STATUS (0x90):\n\t\tpwr-state: %s (0x00)\n' "$svar" ;;
            --image-view-on) [ ! -f "$T/doev" ] || exit 1 ;;
        esac ;;
esac
exit 0
EOF
chmod +x "$TMP/bin/cec-ctl"
export T=$TMP PATH="$TMP/bin:$PATH"
export BT_CONF_PI=$TMP/kort/kiosk.conf BT_CONF_INSTALLERET=$TMP/ingen BT_CONF_USB=$TMP/ingen
export BT_STANDBY_FIL=$TMP/kort/badminton-tv-standby BT_CEC_STATUS=$TMP/run/cec-status
export BT_CEC_ENHEDER="/dev/cec0 /dev/cec1" BT_CEC_INTERVAL=0

conf() { printf 'TV_URL=https://a.dk/\n%s\n' "$@" > "$BT_CONF_PI"; }
nulstil() { rm -f "$TMP/sendt" "$TMP/tilstande" "$TMP/doev" "$BT_STANDBY_FIL" "$BT_CEC_STATUS"; }
sendt() { [ -f "$TMP/sendt" ] || return 0; tr '\n' ',' < "$TMP/sendt" | sed 's/ ,/,/g; s/,$//'; }
cec() { BT_LIB=$LIB bash "$LIB/cec" "$@" 2>&1; }

# TV'et sidder i HDMI 2 (cec1) — cec0 har intet TV
echo f.f.f.f > "$TMP/fys-cec0"
echo 1.0.0.0 > "$TMP/fys-cec1"

# 1. taend uden standby: TV'et tændes og skifter til os — på porten med TV'et
nulstil; conf SLUK=helt
cec taend >/dev/null
forvent "taend: tænder TV'et på HDMI 2" "$(sendt)" "cec1 --image-view-on,cec1 --active-source phys-addr=1.0.0.0"
forvent "taend: status ok" "$(cat "$BT_CEC_STATUS")" "ok"

# 2. taend efter en standby-nat: TV'et tændes IKKE, filen tælles ned
nulstil; conf SLUK=standby; echo 3 > "$BT_STANDBY_FIL"
cec taend >/dev/null
forvent "standby: TV'et tændes ikke" "$(sendt)" ""
forvent "standby: status standby" "$(cat "$BT_CEC_STATUS")" "standby"
forvent "standby: 3 → 2 opstarter tilbage" "$(cat "$BT_STANDBY_FIL")" "2"
cec taend >/dev/null; cec taend >/dev/null
forvent "standby: efter 3 opstarter er filen væk" "$(test -e "$BT_STANDBY_FIL" && echo findes || echo væk)" "væk"
cec taend >/dev/null
forvent "standby: 4. opstart tænder TV'et igen" "$(sendt)" "cec1 --image-view-on,cec1 --active-source phys-addr=1.0.0.0"

# 3. Standby-filen tæller ikke med SLUK=helt (fx rettet tilbage i kiosk.conf)
nulstil; conf SLUK=helt; echo 2 > "$BT_STANDBY_FIL"
cec taend >/dev/null
forvent "SLUK=helt: tænder trods standby-fil" "$(sendt)" "cec1 --image-view-on,cec1 --active-source phys-addr=1.0.0.0"

# 4. Vagten kører kun med SLUK=standby og CEC
nulstil; conf SLUK=helt
forvent "vagt: SLUK=helt → stopper med det samme" "$(BT_CEC_RUNDER=5 cec vagt | grep -c 'kun med SLUK=standby')" "1"
nulstil; conf SLUK=standby CEC=fra
forvent "vagt: CEC=fra → intet sendt" "$(BT_CEC_RUNDER=5 cec vagt; sendt)" ""
nulstil; conf SLUK=standby
forvent "vagt: ingen CEC-enhed" "$(BT_CEC_ENHEDER='' BT_CEC_RUNDER=1 cec vagt | grep -c 'ingen CEC-enhed')" "1"

# 5. Vagten: TV'et sover, nogen tænder det → skift til os, én gang; filen slettes
nulstil; conf SLUK=standby; echo 2 > "$BT_STANDBY_FIL"
printf 'standby\nstandby\nto-on\non\non\n' > "$TMP/tilstande"
ud=$(BT_CEC_RUNDER=5 cec vagt)
forvent "vagt: skifter til Pi'en én gang, da TV'et tændes" \
    "$(sendt | tr ',' '\n' | grep -v power-status | tr '\n' ',' | sed 's/,$//')" \
    "cec1 --image-view-on,cec1 --active-source phys-addr=1.0.0.0"
forvent "vagt: melder det" "$(grep -c 'TV.et blev tændt' <<< "$ud")" "1"
forvent "vagt: standby-filen slettet" "$(test -e "$BT_STANDBY_FIL" && echo findes || echo væk)" "væk"

# 6. Tændt, slukket med fjernbetjeningen, tændt igen → skifter igen
nulstil; conf SLUK=standby
printf 'on\non\nto-standby\nstandby\non\n' > "$TMP/tilstande"
BT_CEC_RUNDER=5 cec vagt >/dev/null
forvent "vagt: skifter ved start (TV tændt) og igen efter standby" "$(grep -c active-source "$TMP/sendt")" "2"

# 7. TV'et svarer ikke i standby (slipper HDMI) → regnes for slukket efter 3 gange
nulstil; conf SLUK=standby
printf 'on\nintet\nintet\nintet\non\n' > "$TMP/tilstande"
BT_CEC_RUNDER=5 cec vagt >/dev/null
forvent "vagt: tavst TV regnes for slukket → skifter, når det svarer igen" "$(grep -c active-source "$TMP/sendt")" "2"
nulstil; conf SLUK=standby
printf 'on\nintet\non\n' > "$TMP/tilstande"
BT_CEC_RUNDER=3 cec vagt >/dev/null
forvent "vagt: ét manglende svar skifter ikke igen" "$(grep -c active-source "$TMP/sendt")" "1"

# 8. TV'et tænder, men nægter skiftet → prøv igen næste gang
nulstil; conf SLUK=standby; touch "$TMP/doev"
printf 'standby\non\non\n' > "$TMP/tilstande"
BT_CEC_RUNDER=2 cec vagt >/dev/null
rm -f "$TMP/doev"
forvent "vagt: afvist skift prøves igen" "$(grep -c image-view-on "$TMP/sendt")" "1"
printf 'on\n' > "$TMP/tilstande"; rm -f "$TMP/sendt"
# (ny vagt: udgangspunktet er slukket, så den skifter med det samme)
BT_CEC_RUNDER=1 cec vagt >/dev/null
forvent "vagt: skift lykkes næste gang" "$(grep -c active-source "$TMP/sendt")" "1"

# ── sluk: helt eller standby ───────────────────────────────
mkdir -p "$TMP/lib"
cp "$LIB/conf.sh" "$TMP/lib/"
printf '#!/bin/sh\necho "opdatering $*" >> "$T/kald"\n' > "$TMP/lib/opdatering"
printf '#!/bin/sh\necho "systemctl $*" >> "$T/kald"\n' > "$TMP/bin/systemctl"
printf '#!/bin/sh\necho "${NTP:-yes}"\n' > "$TMP/bin/timedatectl"
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/setterm"
chmod +x "$TMP/lib/opdatering" "$TMP/bin/systemctl" "$TMP/bin/timedatectl" "$TMP/bin/setterm"
sluk() { rm -f "$TMP/kald" "$BT_STANDBY_FIL" "$TMP/run/nedlukning"
         BT_LIB=$TMP/lib BT_TTY=/dev/null BT_NEDLUKNING=$TMP/run/nedlukning BT_UDSAT=$TMP/udsat BT_EPOCH=${BT_EPOCH:-$(date -d '2026-12-22 23:59:01' +%s)} bash "$LIB/sluk" 2>&1; }
sidste() { tail -1 "$TMP/kald"; }

conf SLUK=helt
BT_PLATFORM=pi sluk >/dev/null
forvent "sluk helt: tjekker for ny version" "$(grep -c 'opdatering tjek' "$TMP/kald")" "1"
forvent "sluk helt: slukker" "$(sidste)" "systemctl poweroff"
forvent "sluk helt: planlagt" "$(cat "$TMP/run/nedlukning")" "sluk"
forvent "sluk helt: ingen standby-fil" "$(test -e "$BT_STANDBY_FIL" && echo findes || echo væk)" "væk"

conf SLUK=standby
BT_PLATFORM=pi sluk >/dev/null
forvent "sluk standby (Pi): genstarter" "$(sidste)" "systemctl reboot"
forvent "sluk standby (Pi): 3 opstarter uden TV" "$(cat "$BT_STANDBY_FIL" 2>/dev/null)" "3"
forvent "sluk standby (Pi): planlagt" "$(cat "$TMP/run/nedlukning")" "sluk"

ud=$(BT_PLATFORM=pc sluk)
forvent "sluk standby (PC): slukker helt" "$(sidste)" "systemctl poweroff"
forvent "sluk standby (PC): siger hvorfor" "$(grep -c 'kun på en Raspberry Pi' <<< "$ud")" "1"
forvent "sluk standby (PC): ingen standby-fil" "$(test -e "$BT_STANDBY_FIL" && echo findes || echo væk)" "væk"

# ── Uret springer forbi SLUK_KL, når det sættes (Pi uden ur) ──
conf SLUK=helt SLUK_KL=23:59
BT_EPOCH=$(date -d '2026-12-22 09:00:00' +%s) sluk >/dev/null
forvent "sluk: kl. 9 om morgenen → slukker ikke" "$(cat "$TMP/kald" 2>/dev/null)" ""
BT_EPOCH=$(date -d '2026-12-22 23:58:00' +%s) sluk >/dev/null
forvent "sluk: et minut før → slukker ikke" "$(cat "$TMP/kald" 2>/dev/null)" ""
BT_EPOCH=$(date -d '2026-12-23 00:05:00' +%s) sluk >/dev/null
forvent "sluk: 6 minutter efter (over midnat) → slukker" "$(sidste)" "systemctl poweroff"

# ── Der spilles stadig: udsæt et kvarter ad gangen, højst 3 timer ──
printf '#!/bin/sh\necho "$*" >> "$T/curl"\n[ -n "$SPILLES" ] || exit 22\necho "{\\"spilles\\":$SPILLES}"\n' > "$TMP/bin/curl"
chmod +x "$TMP/bin/curl"
printf 'TV_URL=https://a.dk/t/TESTTOKEN12\nSLUK_KL=23:59\n' > "$BT_CONF_PI"
T0=$(date -d '2026-12-22 23:59:01' +%s)
rm -f "$TMP/udsat"
SPILLES=true BT_EPOCH=$T0 sluk >/dev/null
forvent "spilles: udsættes, browseren røres ikke" "$(cat "$TMP/kald")" "systemctl restart badminton-tv-sluk-igen.timer"
forvent "spilles: spørger med adgangslinket" "$(grep -c 'X-Adgangslink: TESTTOKEN12 .*https://a.dk/api/screens/pc-spilles' "$TMP/curl")" "1"
SPILLES=true BT_EPOCH=$((T0 + 7200)) sluk >/dev/null
forvent "spilles: udsættes igen kl. 2" "$(cat "$TMP/kald")" "systemctl restart badminton-tv-sluk-igen.timer"
SPILLES=true BT_EPOCH=$((T0 + 10800)) sluk >/dev/null
forvent "spilles: slukker efter 3 timer" "$(sidste)" "systemctl poweroff"
forvent "spilles: tilstanden ryddet" "$(test -e "$TMP/udsat" && echo findes || echo væk)" "væk"
SPILLES=true BT_EPOCH=$T0 sluk >/dev/null
SPILLES=false BT_EPOCH=$((T0 + 900)) sluk >/dev/null
forvent "færdigspillet efter et kvarter: slukker" "$(sidste)" "systemctl poweroff"
SPILLES='' BT_EPOCH=$T0 sluk >/dev/null
forvent "serveren svarer ikke: slukker som altid" "$(sidste)" "systemctl poweroff"
echo $((T0 - 86400)) > "$TMP/udsat"
BT_EPOCH=$(date -d '2026-12-22 09:00:00' +%s) sluk >/dev/null
forvent "gammel udsættelse tæller ikke" "$(cat "$TMP/kald" 2>/dev/null)" ""
rm -f "$TMP/udsat"

NTP=no BT_PLATFORM=pi sluk >/dev/null
forvent "sluk: uret ikke sat → gør ingenting" "$(cat "$TMP/kald" 2>/dev/null)" ""

echo "$ok bestået, $fejl fejlet"
[ "$fejl" -eq 0 ]
