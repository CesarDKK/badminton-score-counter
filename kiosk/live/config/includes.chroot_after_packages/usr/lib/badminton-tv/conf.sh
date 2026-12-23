# shellcheck shell=bash
# Fælles læsning af kiosk.conf — sources af de øvrige Badminton TV-scripts.
#
# Filen bliver redigeret i Notesblok på Windows, så den kan have CRLF-linjeskift,
# UTF-8-BOM, være gemt som ANSI (cp1252) eller UTF-16. Den læses linje for linje
# som NØGLE=værdi og køres aldrig som shell: en URL med & eller $ er bare tekst.
#
# Efter bt_read_conf er BT_*-variablerne sat og normaliseret, BT_FEJL indeholder
# fejl der forhindrer visning (én pr. linje), og BT_ADVARSLER indeholder ting der
# er værd at nævne, men som ikke stopper noget.

BT_CONF_PI=${BT_CONF_PI:-/boot/kort/kiosk.conf}
BT_CONF_INSTALLERET=${BT_CONF_INSTALLERET:-/etc/badminton-tv/kiosk.conf}
BT_CONF_USB=${BT_CONF_USB:-/run/live/medium/kiosk.conf}

# SLUK=standby (kun Raspberry Pi): kl. SLUK_KL genstarter Pi'en i stedet for at
# slukke, og TV'et må ikke tændes ved de næste opstarter — heller ikke når den
# nye version prøvestartes (tryboot) eller rulles tilbage. Filen ligger på
# SD-kortets FAT-partition, som begge systemer (A og B) ser, og indeholder,
# hvor mange opstarter der endnu skal springe tændingen over. Ikke et
# klokkeslæt: en Pi 3/4 har intet ur, og uret står forkert lige efter opstart.
BT_STANDBY_FIL=${BT_STANDBY_FIL:-/boot/kort/badminton-tv-standby}

bt_standby_saet() { # ANTAL opstarter
    printf '%s\n' "$1" > "$BT_STANDBY_FIL.ny" && sync && mv -f "$BT_STANDBY_FIL.ny" "$BT_STANDBY_FIL" && sync
}

# Lykkes (0), hvis denne opstart skal springe tændingen over — og tæller ned
bt_standby_brug() {
    local n
    n=$(tr -dc '0-9' < "$BT_STANDBY_FIL" 2>/dev/null) || return 1
    [ -n "$n" ] && [ "$n" -gt 0 ] || { bt_standby_slet; return 1; }
    if [ "$n" -gt 1 ]; then bt_standby_saet $((n - 1)); else bt_standby_slet; fi
    return 0
}

bt_standby_slet() { rm -f "$BT_STANDBY_FIL" "$BT_STANDBY_FIL.ny" 2>/dev/null; sync; return 0; }

# Udskriver stien til den kiosk.conf der gælder. På en Raspberry Pi ligger den
# på SD-kortets FAT-partition, så den kan rettes på en Windows-PC. På den
# installerede PC ligger den i /etc; i prøvetilstand læses den fra USB-nøglen.
bt_find_conf() {
    local f
    for f in "$BT_CONF_PI" "$BT_CONF_INSTALLERET" "$BT_CONF_USB"; do
        if [ -f "$f" ]; then
            printf '%s\n' "$f"
            return 0
        fi
    done
    return 1
}

# Udskriver filen som UTF-8 med LF-linjeskift og uden BOM.
bt_normaliser_conf() {
    local fil=$1 bom
    bom=$(head -c 2 "$fil" | od -An -tx1 | tr -d ' \n')
    if [ "$bom" = "fffe" ] || [ "$bom" = "feff" ]; then
        iconv -f UTF-16 -t UTF-8 "$fil"
    elif iconv -f UTF-8 -t UTF-8 "$fil" >/dev/null 2>&1; then
        cat "$fil"
    else
        iconv -f CP1252 -t UTF-8 "$fil"
    fi | sed '1s/^\xEF\xBB\xBF//; s/\r$//'
}

# Adressen til skærm og log: adgangslinkets kode giver adgang, så kun de to
# første tegn vises — nok til at kende linket igen i admin.
bt_vis_url() { printf '%s' "$1" | sed -E 's#(/t/[^/?\#]{0,2})[^/?\#]*#\1…#'; }

_bt_trim() {
    local s=$1
    s=${s#"${s%%[![:space:]]*}"}
    s=${s%"${s##*[![:space:]]}"}
    printf '%s' "$s"
}

bt_read_conf() {
    local fil=$1 linje noegle vaerdi nr=0 kendt

    BT_TV_URL='' BT_NAVN='' BT_WIFI_NAVN='' BT_WIFI_KODE='' BT_WIFI_SKJULT='' BT_SLUK_KL='' BT_SLUK=''
    BT_WIFI_NAVN_2='' BT_WIFI_KODE_2='' BT_WIFI_SKJULT_2=''
    BT_CEC='' BT_SKALERING='' BT_DISK='' BT_OPDATERING=''
    BT_FEJL='' BT_ADVARSLER=''

    while IFS= read -r linje || [ -n "$linje" ]; do
        nr=$((nr + 1))
        linje=$(_bt_trim "$linje")
        case "$linje" in ''|'#'*|';'*) continue ;; esac
        if [[ "$linje" != *=* ]]; then
            # Aldrig selve linjen: "WIFI_KODE: hemmelig" ville ende i loggen
            kendt=$(grep -oiE '^(TV_URL|NAVN|WIFI_(NAVN|KODE|SKJULT)(_2)?|SLUK_KL|SLUK|CEC|SKALERING|DISK|OPDATERING)([^A-Za-z_]|$)' \
                <<<"$linje" | grep -oE '^[A-Za-z_]+(_2)?' || true)
            kendt=${kendt^^}
            BT_ADVARSLER+="Linje $nr${kendt:+ ($kendt)} mangler et lighedstegn og blev ignoreret${kendt:+ — skriv $kendt=…}."$'\n'
            continue
        fi

        noegle=$(_bt_trim "${linje%%=*}")
        vaerdi=$(_bt_trim "${linje#*=}")
        # Anførselstegn omkring værdien er tilladt (og nødvendige hvis en
        # WiFi-kode starter eller slutter med mellemrum).
        if [ ${#vaerdi} -ge 2 ]; then
            case "$vaerdi" in
                \"*\"|\'*\') vaerdi=${vaerdi:1:${#vaerdi}-2} ;;
            esac
        fi

        case "${noegle^^}" in
            TV_URL)     BT_TV_URL=$vaerdi ;;
            NAVN)       BT_NAVN=$vaerdi ;;
            WIFI_NAVN)  BT_WIFI_NAVN=$vaerdi ;;
            WIFI_KODE)  BT_WIFI_KODE=$vaerdi ;;
            WIFI_SKJULT) BT_WIFI_SKJULT=$vaerdi ;;
            WIFI_NAVN_2)  BT_WIFI_NAVN_2=$vaerdi ;;
            WIFI_KODE_2)  BT_WIFI_KODE_2=$vaerdi ;;
            WIFI_SKJULT_2) BT_WIFI_SKJULT_2=$vaerdi ;;
            SLUK_KL)    BT_SLUK_KL=$vaerdi ;;
            SLUK)       BT_SLUK=$vaerdi ;;
            CEC)        BT_CEC=$vaerdi ;;
            SKALERING)  BT_SKALERING=$vaerdi ;;
            DISK)       BT_DISK=$vaerdi ;;
            OPDATERING) BT_OPDATERING=$vaerdi ;;
            *)
                # Kun noget, der ligner en indstilling — ellers kan det være en del af en kode
                if [[ "$noegle" =~ ^[A-Za-z]+(_[A-Za-z]+)?$ ]] && [ ${#noegle} -le 20 ]; then
                    BT_ADVARSLER+="Ukendt indstilling \"$noegle\" i linje $nr blev ignoreret (stavefejl?)."$'\n'
                else
                    BT_ADVARSLER+="Linje $nr forstås ikke og blev ignoreret."$'\n'
                fi ;;
        esac
    done < <(bt_normaliser_conf "$fil")

    _bt_valider
}

# Ét WiFi-net: "" er WIFI_NAVN/WIFI_KODE/WIFI_SKJULT, "_2" er det andet net
_bt_valider_wifi() {
    local e=$1 laengde
    local -n navn=BT_WIFI_NAVN$e kode=BT_WIFI_KODE$e skjult=BT_WIFI_SKJULT$e
    if [ -n "$navn" ]; then
        if [ "$(printf '%s' "$navn" | wc -c)" -gt 32 ]; then
            BT_FEJL+="WIFI_NAVN$e er for langt (højst 32 tegn)."$'\n'
        fi
        if [ -n "$kode" ]; then
            laengde=$(printf '%s' "$kode" | wc -c)
            if ! { [ "$laengde" -ge 8 ] && [ "$laengde" -le 63 ]; } \
               && ! [[ "$kode" =~ ^[0-9A-Fa-f]{64}$ ]]; then
                BT_FEJL+="WIFI_KODE$e skal være mellem 8 og 63 tegn."$'\n'
            fi
        fi
    elif [ -n "$kode" ]; then
        BT_ADVARSLER+="WIFI_KODE$e er udfyldt, men WIFI_NAVN$e er tom — WiFi bliver ikke sat op."$'\n'
    fi

    # Et netværk, der ikke viser sit navn, skal PC'en selv spørge efter
    case "${skjult,,}" in
        ''|nej|fra) skjult=nej ;;
        ja|til) skjult=ja ;;
        *) BT_ADVARSLER+="WIFI_SKJULT$e skal være ja eller nej — bruger nej."$'\n'; skjult=nej ;;
    esac
}

_bt_valider() {
    # TV_URL
    if [ -z "$BT_TV_URL" ]; then
        BT_FEJL+="TV_URL er ikke udfyldt."$'\n'
    elif ! [[ "$BT_TV_URL" =~ ^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$ ]]; then
        BT_FEJL+="TV_URL skal starte med http:// eller https:// og må ikke indeholde mellemrum."$'\n'
    fi

    # NAVN → gyldigt værtsnavn. Danske bogstaver skrives om i stedet for at fejle.
    # Store og små æøå skrives om hver for sig og uden [..]-mønstre: uden dansk
    # locale kender ${,,} kun ASCII, og [æÆ] bliver et sæt af enkelte bytes.
    local navn=$BT_NAVN
    navn=${navn//æ/ae}; navn=${navn//Æ/ae}
    navn=${navn//ø/oe}; navn=${navn//Ø/oe}
    navn=${navn//å/aa}; navn=${navn//Å/aa}
    navn=$(printf '%s' "$navn" | LC_ALL=C tr 'A-Z' 'a-z' | LC_ALL=C sed 's/[^a-z0-9-]/-/g; s/--*/-/g; s/^-//; s/-$//')
    navn=${navn:0:63}
    navn=${navn%-}
    BT_NAVN=${navn:-badminton-tv}

    # WiFi — er kun net 2 udfyldt, er det bare det eneste net
    if [ -z "$BT_WIFI_NAVN$BT_WIFI_KODE" ] && [ -n "$BT_WIFI_NAVN_2" ]; then
        # shellcheck disable=SC2034  # bruges af de scripts, der sourcer filen
        BT_WIFI_NAVN=$BT_WIFI_NAVN_2 BT_WIFI_KODE=$BT_WIFI_KODE_2 BT_WIFI_SKJULT=$BT_WIFI_SKJULT_2
        BT_WIFI_NAVN_2='' BT_WIFI_KODE_2='' BT_WIFI_SKJULT_2=''
    fi
    _bt_valider_wifi ''
    _bt_valider_wifi _2

    # SLUK_KL — danskere skriver ofte 23.59, så punktum accepteres også.
    local sluk=${BT_SLUK_KL,,}
    sluk=${sluk//./:}
    case "$sluk" in
        '') BT_SLUK_KL=23:59 ;;
        aldrig|nej|fra|ingen) BT_SLUK_KL=aldrig ;;
        *)
            if [[ "$sluk" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]]; then
                printf -v BT_SLUK_KL '%02d:%s' "$((10#${BASH_REMATCH[1]}))" "${BASH_REMATCH[2]}"
            else
                BT_ADVARSLER+="SLUK_KL \"$BT_SLUK_KL\" er ikke et klokkeslæt (TT:MM) — bruger 23:59."$'\n'
                BT_SLUK_KL=23:59
            fi
            ;;
    esac

    # SLUK — hvad der sker kl. SLUK_KL: helt (slukker, som altid) eller standby
    # (kun Raspberry Pi: genstarter uden at tænde TV'et og bliver tændt, så
    # TV'et kan "tænde" den over HDMI-CEC — se /usr/lib/badminton-tv/cec vagt)
    case "${BT_SLUK,,}" in
        ''|helt|sluk|nedluk|fra) BT_SLUK=helt ;;
        standby|vent) BT_SLUK=standby ;;
        *) BT_ADVARSLER+="SLUK \"$BT_SLUK\" skal være helt eller standby — bruger helt."$'\n'; BT_SLUK=helt ;;
    esac

    # CEC
    case "${BT_CEC,,}" in
        ''|auto|ja|til) BT_CEC=auto ;;
        nej|fra) BT_CEC=fra ;;
        *) BT_ADVARSLER+="CEC \"$BT_CEC\" forstås ikke — bruger auto."$'\n'; BT_CEC=auto ;;
    esac

    # SKALERING
    local skala=${BT_SKALERING,,}
    skala=${skala//,/.}
    if [ -z "$skala" ] || [ "$skala" = auto ]; then
        BT_SKALERING=auto
    elif [[ "$skala" =~ ^[0-9]+(\.[0-9]+)?$ ]] \
         && awk -v s="$skala" 'BEGIN { exit !(s >= 0.5 && s <= 4) }'; then
        BT_SKALERING=$skala
    else
        BT_ADVARSLER+="SKALERING \"$BT_SKALERING\" skal være auto eller et tal mellem 0.5 og 4 — bruger auto."$'\n'
        BT_SKALERING=auto
    fi

    # OPDATERING — "først" skrives om som navnet (uden dansk locale).
    local opd=$BT_OPDATERING
    opd=${opd//ø/oe}; opd=${opd//Ø/oe}
    opd=$(printf '%s' "$opd" | LC_ALL=C tr 'A-Z' 'a-z')
    case "$opd" in
        ''|auto|ja|til) BT_OPDATERING=auto ;;
        foerst|forst|tidlig) BT_OPDATERING=foerst ;;
        fra|nej|aldrig) BT_OPDATERING=fra ;;
        *) BT_ADVARSLER+="OPDATERING \"$BT_OPDATERING\" skal være auto, foerst eller fra — bruger auto."$'\n'
           BT_OPDATERING=auto ;;
    esac

    # DISK
    if [ -n "$BT_DISK" ] && ! [[ "$BT_DISK" =~ ^/dev/[A-Za-z0-9/_-]+$ ]]; then
        BT_FEJL+="DISK skal være en sti som /dev/nvme0n1 eller /dev/sda."$'\n'
    fi

    BT_FEJL=${BT_FEJL%$'\n'}
    BT_ADVARSLER=${BT_ADVARSLER%$'\n'}
}
