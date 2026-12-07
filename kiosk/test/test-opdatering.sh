#!/bin/bash
# Tester den automatiske opdaterings beslutninger uden en rigtig PC: hvilken
# version der hentes hvornår, at manifestet kun bruges med gyldig signatur,
# og at forsøg tælles, så en version, der ikke virker, opgives.
#
# curl, grub-editenv og timedatectl er falske (svarer fra en mappe og en fil),
# og manifesterne signeres med en testnøgle, der laves her. Selve hentningen
# og skrivningen til disken (klargoer) testes i en virtuel PC — se
# kiosk/test/opdatering-vm.sh.
#
#   bash kiosk/test/test-opdatering.sh

# Variabler som KILDE, ARB og SLOT sættes her og bruges af opdatering-scriptet.
# shellcheck disable=SC2034
set -u
HER=$(cd "$(dirname "$0")" && pwd)
LIB=$HER/../live/config/includes.chroot_after_packages/usr/lib/badminton-tv

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin" "$TMP/udgivelser/latest/download"

# ── Falske kommandoer ──────────────────────────────────────
# curl: https://test/releases/<sti> → $TMP/udgivelser/<sti>
cat > "$TMP/bin/curl" <<EOF
#!/bin/bash
ud='' url='' data=''
while [ \$# -gt 0 ]; do
    case "\$1" in
        -o) ud=\$2; shift ;;
        -H) [[ "\$2" == X-Adgangslink:* ]] && echo "\$2" >> "$TMP/server-token.log"; shift ;;
        --data-binary) data=\$2; shift ;;
        http://*|https://*) url=\$1 ;;
    esac
    shift
done
# Chromiums fejlsøgningsport (bekraeft): siderne fra FAKE_SIDER
case "\$url" in http://127.0.0.1:9222/*) printf '%s' "\${FAKE_SIDER:-[]}"; exit 0 ;; esac
# Klubbens server (spoerg): POST'en noteres, svaret er FAKE_SVAR
if [ "\$url" = https://klub.test/api/screens/pc-opdatering ]; then
    [ "\${FAKE_SERVER_KODE:-0}" = 0 ] || exit "\$FAKE_SERVER_KODE"
    printf '%s\n' "\$data" >> "$TMP/server.log"
    standard='{"opdater":false}'
    printf '%s' "\${FAKE_SVAR:-\$standard}"
    exit 0
fi
fil="$TMP/udgivelser/\${url#https://test/releases/}"
[ -f "\$fil" ] || exit 22
cp "\$fil" "\$ud"
EOF
# grub-editenv FIL list|set k=v…|unset k… — én nøgle=værdi pr. linje
cat > "$TMP/bin/grub-editenv" <<'EOF'
#!/bin/bash
fil=$1 handling=$2; shift 2
touch "$fil"
case "$handling" in
    list) cat "$fil" ;;
    set)
        for kv in "$@"; do
            grep -v "^${kv%%=*}=" "$fil" > "$fil.ny"; printf '%s\n' "$kv" >> "$fil.ny"; mv "$fil.ny" "$fil"
        done ;;
    unset)
        for k in "$@"; do grep -v "^$k=" "$fil" > "$fil.ny"; mv "$fil.ny" "$fil"; done ;;
esac
EOF
printf '#!/bin/bash\necho "${FAKE_NTP:-yes}"\n' > "$TMP/bin/timedatectl"
# systemctl: is-active svarer FAKE_AKTIV (0 = kører); resten skrives i en log
cat > "$TMP/bin/systemctl" <<EOF
#!/bin/bash
[ "\$1" = -q ] && shift
[ "\$1" = is-active ] && exit "\${FAKE_AKTIV:-0}"
echo "\$*" >> "$TMP/systemctl.log"
EOF
chmod +x "$TMP/bin/"*

# Testnøgle — i stedet for Badminton TV's rigtige nøgle
openssl genpkey -algorithm ed25519 -out "$TMP/noegle.pem" 2>/dev/null
openssl pkey -in "$TMP/noegle.pem" -pubout -out "$TMP/noegle.pub"
openssl genpkey -algorithm ed25519 -out "$TMP/fremmed.pem" 2>/dev/null

export PATH="$TMP/bin:$PATH" BT_LIB="$LIB" BT_NOEGLE="$TMP/noegle.pub" BT_PLATFORM=pc
export BT_CONF_INSTALLERET="$TMP/kiosk.conf" BT_CONF_USB="$TMP/ingen.conf" BT_CONF_PI="$TMP/ingen-pi.conf"

# Opdateringsscriptet indlæses som bibliotek (main kører kun ved direkte kald)
# shellcheck source=../live/config/includes.chroot_after_packages/usr/lib/badminton-tv/opdatering
. "$LIB/opdatering"
set +eE
trap - ERR
trap 'rm -rf "$TMP"' EXIT
KILDE=https://test/releases
BTENV=$TMP/badminton-tv.env
ARB=$TMP/arb
# Selve hentningen og skrivningen testes i VM'en — her noteres kun kaldet
klargoer() { echo "KLARGØR $M_VERSION ${HASTIGHED:-fuld fart}"; saet_proev b; }
# Skærm-hændelser (nr. 99) i en fil i stedet for rapportens kø
rapport_koe() { echo "$1|$2|${3:+log}" >> "$TMP/rapport.log"; }
MELDT=$TMP/opdatering-meldt
rapport() { cat "$TMP/rapport.log" 2>/dev/null; }

ok=0 fejl=0
forvent() { # navn faktisk forventet
    if [ "$2" = "$3" ]; then
        ok=$((ok + 1))
    else
        fejl=$((fejl + 1))
        printf 'FEJL  %s\n      forventet: %s\n      fik:       %s\n' "$1" "$3" "$2"
    fi
}
indeholder() { # navn tekst del
    if [[ "$2" == *"$3"* ]]; then
        ok=$((ok + 1))
    else
        fejl=$((fejl + 1))
        printf 'FEJL  %s\n      forventet tekst med: %s\n      fik: %s\n' "$1" "$3" "$2"
    fi
}

# ── 1. Versioner ───────────────────────────────────────────
er() { if er_nyere "$1" "$2"; then echo ja; else echo nej; fi; }
forvent "2026.10.9 → 2026.10.10 er nyere" "$(er 2026.10.9 2026.10.10)" ja
forvent "2026.10.10 → 2026.9.30 er ikke nyere" "$(er 2026.10.10 2026.9.30)" nej
forvent "samme version er ikke nyere" "$(er 2026.10.9 2026.10.9)" nej
forvent "2026.12.31 → 2027.1.1 er nyere" "$(er 2026.12.31 2027.1.1)" ja
forvent "udviklingsbyg 2026.10.13-dev → udgivelse 2026.10.14" "$(er 2026.10.13-dev 2026.10.14)" ja
forvent "2026.10.29 → ekstra udgivelse 2026.10.29.1 er nyere" "$(er 2026.10.29 2026.10.29.1)" ja
forvent "2026.10.29.1 → 2026.10.31 er nyere" "$(er 2026.10.29.1 2026.10.31)" ja
forvent "2026.10.29.2 → 2026.10.29.10 er nyere" "$(er 2026.10.29.2 2026.10.29.10)" ja

# ── 2. Beslutningen ────────────────────────────────────────
NU=1800000000
T=3600
forvent "Samme version" "$(beslut 2026.10.9 2026.10.9 $NU 24 auto $NU '' 0)" nyeste
forvent "Ældre udgivelse: aldrig nedgradering" "$(beslut 2026.10.9 2026.10.8 $NU 24 auto $NU '' 0)" nyeste
forvent "auto venter et døgn" "$(beslut 2026.10.9 2026.10.10 $((NU - 2 * T)) 24 auto $NU '' 0)" "venter $((22 * T))"
forvent "auto efter et døgn" "$(beslut 2026.10.9 2026.10.10 $((NU - 25 * T)) 24 auto $NU '' 0 1)" hent
forvent "foerst henter med det samme" "$(beslut 2026.10.9 2026.10.10 $NU 24 foerst $NU '' 0)" hent
forvent "vent_timer 0 i manifestet" "$(beslut 2026.10.9 2026.10.10 $NU 0 auto $NU '' 0 1)" hent
forvent "fra" "$(beslut 2026.10.9 2026.10.10 $NU 0 fra $NU '' 0)" fra
forvent "Allerede klar" "$(beslut 2026.10.9 2026.10.10 $NU 0 auto $NU 2026.10.10 1)" klar
forvent "Klar med en ældre version: hent den nye" "$(beslut 2026.10.9 2026.10.11 $NU 0 auto $NU 2026.10.10 1 1)" hent
forvent "2 mislykkede forsøg: prøv igen" "$(beslut 2026.10.9 2026.10.10 $NU 0 auto $NU '' 2 1)" hent
forvent "3 mislykkede forsøg: opgiv" "$(beslut 2026.10.9 2026.10.10 $NU 0 auto $NU '' 3)" opgivet

# Nr. 102: auto henter ved slukningen (NAT=1), ikke i åbningstiden — men ikke
# længere end 2 døgn efter, at den skulle have hentet
forvent "auto efter et døgn, om dagen: vent på slukningen" "$(beslut 2026.10.9 2026.10.10 $((NU - 25 * T)) 24 auto $NU '' 0 '')" nat
forvent "auto efter et døgn, ved slukningen: hent" "$(beslut 2026.10.9 2026.10.10 $((NU - 25 * T)) 24 auto $NU '' 0 1)" hent
forvent "auto 2 døgn efter: hent om dagen alligevel" "$(beslut 2026.10.9 2026.10.10 $((NU - 73 * T)) 24 auto $NU '' 0 '')" hent
forvent "auto lige før de 2 døgn: stadig nat" "$(beslut 2026.10.9 2026.10.10 $((NU - 71 * T)) 24 auto $NU '' 0 '')" nat
forvent "auto ved slukningen før døgnet: venter" "$(beslut 2026.10.9 2026.10.10 $((NU - 2 * T)) 24 auto $NU '' 0 1)" "venter $((22 * T))"
forvent "foerst om dagen: hent med det samme" "$(beslut 2026.10.9 2026.10.10 $NU 24 foerst $NU '' 0 '')" hent
forvent "auto, allerede klar: klar (ikke nat)" "$(beslut 2026.10.9 2026.10.10 $((NU - 25 * T)) 24 auto $NU 2026.10.10 1 '')" klar
forvent "auto, opgivet: opgivet (ikke nat)" "$(beslut 2026.10.9 2026.10.10 $((NU - 25 * T)) 24 auto $NU '' 3 '')" opgivet

# ── 3. Manifestet ──────────────────────────────────────────
SHA=$(printf 'a%.0s' {1..64})
manifest() { # version [fil] [sha]
    jq -n --arg v "$1" --arg fil "${2:-$ROD_NAVN-$1.squashfs}" --arg sha "${3:-$SHA}" \
        --argjson udgivet "${UDGIVET:-1800000000}" --argjson vent "${VENT:-24}" \
        '{version: $v, udgivet: $udgivet, vent_timer: $vent, rod: {fil: $fil, sha256: $sha, bytes: 700000000}}'
}
laes() { if laes_manifest "$TMP/m.json"; then echo "$M_VERSION $M_FIL $M_VENT $M_BYTES"; else echo ugyldig; fi; }

manifest 2026.10.10 > "$TMP/m.json"
forvent "Gyldigt manifest" "$(laes)" "2026.10.10 badminton-tv-rod-2026.10.10.squashfs 24 700000000"
manifest 2026.10.29.1 > "$TMP/m.json"
forvent "Ekstra udgivelse samme dag (2026.10.29.1)" "$(laes)" "2026.10.29.1 badminton-tv-rod-2026.10.29.1.squashfs 24 700000000"
manifest 2026.10.29.1.5 > "$TMP/m.json"
forvent "Fem dele afvises" "$(laes)" ugyldig
manifest 2026.10.10 "../../etc/passwd" > "$TMP/m.json"
forvent "Filnavn med sti afvises" "$(laes)" ugyldig
manifest 2026.10.10 badminton-tv-rod-2026.10.9.squashfs > "$TMP/m.json"
forvent "Filnavn med en anden version afvises" "$(laes)" ugyldig
manifest '2026.10.10; rm -rf /' > "$TMP/m.json"
forvent "Mærkelig version afvises" "$(laes)" ugyldig
manifest 2026.10.10 '' 'ikke-hex' > "$TMP/m.json"
forvent "Ugyldig SHA256 afvises" "$(laes)" ugyldig
printf '{"version": "2026.10.10"}' > "$TMP/m.json"
forvent "Manglende felter afvises" "$(laes)" ugyldig
printf 'ikke json' > "$TMP/m.json"
forvent "Ikke JSON afvises" "$(laes)" ugyldig

# ── 4. tjek: hele forløbet med falske kommandoer ───────────
udgiv() { # version [nøgle] — lægger et signeret manifest som "seneste udgivelse"
    manifest "$1" > "$TMP/udgivelser/latest/download/$MANIFEST"
    openssl pkeyutl -sign -inkey "${2:-$TMP/noegle.pem}" -rawin \
        -in "$TMP/udgivelser/latest/download/$MANIFEST" \
        -out "$TMP/udgivelser/latest/download/$MANIFEST.sig"
}
conf() { printf 'TV_URL=https://a.dk/\nOPDATERING=%s\n' "$1" > "$TMP/kiosk.conf"; }
env_vaerdi() { sed -n "s/^$1=//p" "$BTENV"; }

SLOT=a VERSION_NU=2026.10.9
: > "$BTENV"; env_saet aktiv=a

conf foerst; udgiv 2026.10.9
indeholder "Kører nyeste" "$(tjek)" "Kører den nyeste version (2026.10.9)"

udgiv 2026.10.8
indeholder "Ældre udgivelse (pre-release markeret på GitHub)" "$(tjek)" "Kører den nyeste version"

conf auto; UDGIVET=$(( $(date +%s) - 3 * 3600 )) udgiv 2026.10.10
indeholder "auto: venter på resten af døgnet" "$(tjek)" "Henter den om ca. 21 time(r)"

conf foerst
indeholder "foerst: henter med det samme" "$(tjek)" "KLARGØR 2026.10.10"
forvent "proev sat til B" "$(env_vaerdi proev)" b
forvent "proev_version" "$(env_vaerdi proev_version)" 2026.10.10
forvent "forsøg 1" "$(env_vaerdi proev_antal)" 1
indeholder "Klar: hentes ikke igen" "$(tjek)" "er klar og startes ved næste opstart"

# GRUB har startet B på prøve (og slettet proev), men B blev ikke godkendt —
# PC'en kører A igen
env_saet proev=
indeholder "Mislykket forsøg: prøv igen" "$(tjek)" "KLARGØR 2026.10.10"
forvent "forsøg 2" "$(env_vaerdi proev_antal)" 2
env_saet proev=; tjek >/dev/null
env_saet proev=
indeholder "Efter 3 forsøg: opgiv" "$(tjek)" "prøvet 3 gange uden at virke"

udgiv 2026.10.11
indeholder "Ny version efter en opgivet" "$(tjek)" "KLARGØR 2026.10.11"
forvent "Tælleren starter forfra" "$(env_vaerdi proev_antal)" 1

: > "$BTENV"; env_saet aktiv=a
udgiv 2026.10.12 "$TMP/fremmed.pem"
svar=$(tjek); kode=$?
indeholder "Forkert nøgle afvises" "$svar" "signatur passer ikke"
forvent "Forkert nøgle: fejlkode" "$kode" 1
forvent "Forkert nøgle: intet klargjort" "$(env_vaerdi proev)" ""

udgiv 2026.10.12
printf ' ' >> "$TMP/udgivelser/latest/download/$MANIFEST"
indeholder "Ændret manifest afvises" "$(tjek)" "signatur passer ikke"

rm -f "$TMP/udgivelser/latest/download/$MANIFEST"*
indeholder "Ingen forbindelse / ingen manifest" "$(tjek)" "Kunne ikke hente opdateringsmanifestet"

udgiv 2026.10.12
conf fra
indeholder "OPDATERING=fra" "$(tjek)" "slået fra"
conf foerst
indeholder "Uret er ikke sat" "$(FAKE_NTP=no tjek)" "Uret er ikke sat"

SLOT=b
indeholder "Ny version på prøve: tjekker ikke" "$(tjek)" "kører på prøve"
# Godkendt i samme opstart: GRUB's badminton.forsoeg=1 står stadig på
# kernelinjen, men systemet er nu det aktive (set i VM-testen)
env_saet aktiv=b
indeholder "Godkendt: tjekker igen uden genstart" "$(tjek)" "KLARGØR 2026.10.12"
env_saet aktiv=a
SLOT=''
indeholder "Gammelt disklayout" "$(tjek)" "det gamle disklayout"

# ── 4b. Nr. 102: auto henter ved slukningen, ikke i åbningstiden ──
SLOT=a VERSION_NU=2026.10.9
: > "$BTENV"; env_saet aktiv=a
conf auto; UDGIVET=$(( $(date +%s) - 25 * 3600 )) udgiv 2026.10.10
indeholder "auto om dagen: venter på slukningen" "$(tjek)" "hentes ved den automatiske slukning (kl. 23:59)"
forvent "auto om dagen: intet klargjort" "$(env_vaerdi proev)" ""
indeholder "auto ved slukningen (BT_NAT): fuld fart" "$(BT_NAT=1 tjek)" "KLARGØR 2026.10.10 fuld fart"
: > "$BTENV"; env_saet aktiv=a
UDGIVET=$(( $(date +%s) - 80 * 3600 )) udgiv 2026.10.10
indeholder "auto 2 døgn for sent: om dagen, men højst 1 MB/s" "$(tjek)" "KLARGØR 2026.10.10 1M"
: > "$BTENV"; env_saet aktiv=a
printf 'TV_URL=https://a.dk/\nOPDATERING=auto\nSLUK_KL=Aldrig\n' > "$TMP/kiosk.conf"
UDGIVET=$(( $(date +%s) - 25 * 3600 )) udgiv 2026.10.10
indeholder "SLUK_KL=aldrig: ingen slukning at vente på — 1 MB/s" "$(tjek)" "KLARGØR 2026.10.10 1M"
: > "$BTENV"; env_saet aktiv=a
printf 'TV_URL=https://a.dk/\nOPDATERING=auto\nSLUK_KL=22.30\n' > "$TMP/kiosk.conf"
indeholder "SLUK_KL i teksten" "$(tjek)" "slukning (kl. 22:30)"
conf foerst
indeholder "foerst: med det samme i fuld fart" "$(tjek)" "KLARGØR 2026.10.10 fuld fart"
: > "$BTENV"; env_saet aktiv=a
conf auto
indeholder "auto + BT_NU (Installér nyeste nu): fuld fart" "$(BT_NU=1 tjek)" "KLARGØR 2026.10.10 fuld fart"

# ── 4c. Nr. 66: "stop udrulningen" med en version, der står klar ──
: > "$BTENV"; env_saet aktiv=a
conf foerst; udgiv 2026.10.10
tjek >/dev/null
forvent "klar til næste opstart" "$(env_vaerdi proev) $(env_vaerdi proev_version)" "b 2026.10.10"
# 2026.10.10 markeres som pre-release: "latest" er igen den, PC'en kører
udgiv 2026.10.9
indeholder "trukket tilbage: startes ikke" "$(tjek)" "Version 2026.10.10 er ikke længere udgivet"
forvent "trukket tilbage: proev slettet (GRUB starter den ikke)" "$(env_vaerdi proev)|$(env_vaerdi proev_version)|$(env_vaerdi proev_antal)" "||"
forvent "trukket tilbage: aktiv uændret" "$(env_vaerdi aktiv)" a
indeholder "trukket tilbage: kører nyeste" "$(tjek)" "Kører den nyeste version (2026.10.9)"
# Også når en ældre udgivelse end den kørende er "latest"
udgiv 2026.10.10; tjek >/dev/null
udgiv 2026.10.8
indeholder "trukket tilbage til en ældre: startes ikke" "$(tjek)" "ikke længere udgivet"
forvent "trukket tilbage til en ældre: proev slettet" "$(env_vaerdi proev)" ""
# En rettet version erstatter den: hentes som normalt
udgiv 2026.10.11
indeholder "rettet version: hentes" "$(tjek)" "KLARGØR 2026.10.11"
# Står den stadig som udgivet, bliver den klar
indeholder "stadig udgivet: forbliver klar" "$(tjek)" "er klar og startes ved næste opstart"

# ── 4d. Nr. 99: tilbagerullet ny version meldes som skærm-hændelse ──
: > "$BTENV"; env_saet aktiv=a
: > "$TMP/rapport.log"
SLOT=a VERSION_NU=2026.10.9
forvent "intet at melde uden prøve" "$(bekraeft)|$(rapport)" "|"
env_saet proev=b proev_version=2026.10.10 proev_antal=1
bekraeft >/dev/null
forvent "venter på prøven: meldes ikke" "$(rapport)" ""
# GRUB startede b (og slettede proev); bekraeft fandt ikke TV-siden og
# genstartede til a — sådan står det efter bekraeft's fejlvej
env_saet proev= sidste_fejl="2026.10.10 2026-11-12 08:14"
svar=$(bekraeft)
indeholder "tilbagerullet: forklaring" "$svar" "Version 2026.10.10 startede ikke rigtigt (forsøg 1 af 3) — kører 2026.10.9 igen."
indeholder "tilbagerullet: grunden" "$svar" "TV-siden kom ikke frem inden for 20 minutter"
indeholder "tilbagerullet: opd-tilbage i køen" "$(rapport)" "opd-tilbage|Version 2026.10.10 startede ikke rigtigt"
forvent "tilbagerullet: sidste_fejl brugt" "$(env_vaerdi sidste_fejl)" ""
bekraeft >/dev/null
forvent "tilbagerullet: meldes kun én gang pr. forsøg" "$(rapport | wc -l | tr -d ' ')" 1
# Forsøg 2 frøs (GRUB faldt tilbage uden sidste_fejl)
env_saet proev_antal=2
indeholder "forsøg 2: meldes igen" "$(bekraeft)" "(forsøg 2 af 3)"
indeholder "frøs: grunden" "$(rapport | tail -1)" "gik i stå eller blev slukket under opstarten"
env_saet proev_antal=3
indeholder "forsøg 3: opgives" "$(bekraeft)" "Versionen opgives"
forvent "tre forsøg, tre hændelser" "$(rapport | wc -l | tr -d ' ')" 3
# Godkendt version: intet at melde
: > "$BTENV"; env_saet aktiv=a; : > "$TMP/rapport.log"
env_saet proev_version=2026.10.10
VERSION_NU=2026.10.10
forvent "samme version kører: intet" "$(bekraeft)|$(rapport)" "|"
VERSION_NU=2026.10.9

# tjek der fejler (fx forkert signatur): opd-fejl med loggen — højst én
# gang i døgnet for den samme fejl
mkdir -p "$TMP/falsk-lib"
printf '#!/bin/bash\necho "Henter manifestet …"\necho "FEJL: ${FALSK_FEJL:-Opdateringsmanifestets signatur passer ikke}"\nexit 1\n' > "$TMP/falsk-lib/opdatering"
chmod +x "$TMP/falsk-lib/opdatering"
: > "$TMP/rapport.log"; rm -f "$MELDT"
svar=$(BT_LIB=$TMP/falsk-lib tjek_meld_fejl); kode=$?
forvent "tjek fejler: fejlkoden bevares" "$kode" 1
indeholder "tjek fejler: output vises stadig" "$svar" "Henter manifestet"
forvent "tjek fejler: opd-fejl med log" "$(rapport)" "opd-fejl|Den automatiske opdatering fejlede: Opdateringsmanifestets signatur passer ikke|log"
(BT_LIB=$TMP/falsk-lib tjek_meld_fejl) >/dev/null
forvent "samme fejl igen: ikke meldt igen" "$(rapport | wc -l | tr -d ' ')" 1
(FALSK_FEJL='System b findes ikke på disken.' BT_LIB=$TMP/falsk-lib tjek_meld_fejl) >/dev/null
forvent "en anden fejl: meldt" "$(rapport | wc -l | tr -d ' ')" 2
# Et døgn senere: samme fejl meldes igen
read -r n _ < "$MELDT"; echo "$n $(( $(date +%s) - 90000 ))" > "$MELDT"
(FALSK_FEJL='System b findes ikke på disken.' BT_LIB=$TMP/falsk-lib tjek_meld_fejl) >/dev/null
forvent "et døgn efter: meldt igen" "$(rapport | wc -l | tr -d ' ')" 3
printf '#!/bin/bash\necho "Kører den nyeste version."\n' > "$TMP/falsk-lib/opdatering"
(BT_LIB=$TMP/falsk-lib tjek_meld_fejl) >/dev/null; kode=$?
forvent "tjek i orden: intet meldt" "$kode $(rapport | wc -l | tr -d ' ')" "0 3"
: > "$BTENV"; env_saet aktiv=a
rm -f "$ARB/udfald"

# ── 5. "Installér nyeste nu" fra admin ─────────────────────
# tjek med BT_NU=1: med det samme (også med auto), og udfaldet i $ARB/udfald
nu_tjek() { rm -f "$ARB/udfald"; ( BT_NU=1 tjek ); }
nu_udfald() { cat "$ARB/udfald" 2>/dev/null; }
SLOT=a VERSION_NU=2026.10.12
: > "$BTENV"; env_saet aktiv=a
conf auto; UDGIVET=$(date +%s) udgiv 2026.10.13
indeholder "auto venter uden BT_NU" "$(tjek)" "Henter den om ca. 24 time(r)"
forvent "Uden BT_NU: intet udfald" "$(nu_udfald)" ""
indeholder "BT_NU: henter med det samme" "$(nu_tjek)" "KLARGØR 2026.10.13"
forvent "BT_NU: klar" "$(nu_udfald)" "klar 2026.10.13"
indeholder "BT_NU: allerede klar → hentes ikke igen" "$(nu_tjek)" "er klar og startes ved næste opstart"
forvent "BT_NU: allerede klar → klar" "$(nu_udfald)" "klar 2026.10.13"
# Opgivet efter 3 forsøg — admin kan bede om ét forsøg til
env_saet proev= proev_antal=3
conf foerst; indeholder "Uden BT_NU: opgivet" "$(tjek)" "prøvet 3 gange"; conf auto
indeholder "BT_NU: opgivet version prøves igen" "$(nu_tjek)" "KLARGØR 2026.10.13"
: > "$BTENV"; env_saet aktiv=a
VERSION_NU=2026.10.13
nu_tjek >/dev/null
forvent "BT_NU: kører nyeste" "$(nu_udfald)" nyeste
conf fra; VERSION_NU=2026.10.12
nu_tjek >/dev/null
forvent "BT_NU: OPDATERING=fra respekteres" "$(nu_udfald)" fra
conf auto
indeholder "BT_NU: uret ikke sat" "$(FAKE_NTP=no nu_tjek)" "Uret er ikke sat"
forvent "BT_NU: uret ikke sat → intet udfald (prøv igen)" "$(nu_udfald)" ""
SLOT=''
nu_tjek >/dev/null
forvent "BT_NU: gammelt disklayout" "$(nu_udfald)" kan-ikke
SLOT=a

# spoerg: serveren spørges med adgangslinkets token; ja → tjek og genstart
KIOSK_ENV=$TMP/kiosk.env
export BT_NEDLUKNING=$TMP/nedlukning
printf 'BT_TV_URL=%q\nBT_NAVN=%q\n' 'https://klub.test/t/abcDEF_123-x' 'tv-bane-1' > "$KIOSK_ENV"
tjek_nu() { nu_tjek; }
server() { cat "$TMP/server.log" 2>/dev/null; }
# Statusserne i rækkefølge — den første er selve spørgsmålet (tom status)
status_i() { jq -r '.status' "$TMP/server.log" 2>/dev/null | tr '\n' ' '; }
nulstil_server() { rm -f "$TMP/server.log" "$TMP/server-token.log" "$TMP/nedlukning"; : > "$TMP/systemctl.log"; }
: > "$BTENV"; env_saet aktiv=a

nulstil_server
forvent "spoerg: ikke bedt om noget — siger intet" "$(spoerg)" ""
forvent "spoerg: ét spørgsmål med navn og version" "$(jq -c '[.navn, .kioskVersion, .status]' "$TMP/server.log")" '["tv-bane-1","2026.10.12",""]'
forvent "spoerg: adgangslinkets token i X-Adgangslink" "$(cat "$TMP/server-token.log")" "X-Adgangslink: abcDEF_123-x"
forvent "spoerg: ingen genstart" "$(cat "$TMP/systemctl.log")" ""

nulstil_server
indeholder "spoerg: bedt om det → henter" "$(FAKE_SVAR='{"opdater":true}' spoerg)" "KLARGØR 2026.10.13"
forvent "spoerg: melder i gang og genstarter" "$(status_i)" " i-gang genstarter "
forvent "spoerg: målversionen med" "$(tail -1 "$TMP/server.log" | jq -r .maal)" 2026.10.13
forvent "spoerg: genstarter" "$(cat "$TMP/systemctl.log")" reboot
forvent "spoerg: genstarten er planlagt (ingen hændelse)" "$(cat "$TMP/nedlukning")" opdatering

nulstil_server
VERSION_NU=2026.10.13
FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: kører nyeste → melder det, ingen genstart" "$(status_i)|$(cat "$TMP/systemctl.log")" " i-gang nyeste |"
indeholder "spoerg: teksten med" "$(tail -1 "$TMP/server.log" | jq -r .tekst)" "Kører den nyeste version (2026.10.13)"
VERSION_NU=2026.10.12

nulstil_server
FAKE_NTP=no FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: uret ikke sat → venter (spørges igen)" "$(status_i)" " i-gang venter "

nulstil_server
udgiv 2026.10.14 "$TMP/fremmed.pem"
FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: forkert signatur → fejl" "$(status_i)|$(cat "$TMP/systemctl.log")" " i-gang fejl |"
indeholder "spoerg: fejlteksten med" "$(tail -1 "$TMP/server.log" | jq -r .tekst)" "signatur passer ikke"
udgiv 2026.10.13

nulstil_server
FAKE_SERVER_KODE=7 spoerg >/dev/null; kode=$?
forvent "spoerg: intet net → stille, ingen fejl" "$kode|$(server)" "0|"

# Fejlfælden ("FEJL: linje …") alene siger kun linjenummeret — kommandoens egen
# besked (mkfs.ext4 på badminton-tv55 2026-11-04) står på linjen før
MKFS_LOG='Henter version 2026.11.2 (750 MB) til system b (/dev/nvme0n1p3) …
/dev/nvme0n1p3 is apparently in use by the system; will not make a filesystem here!
FEJL: linje 345: mkfs.ext4 -F -q -L "badminton-tv-$andet" "$dev" (kode 1) — prøver igen næste gang.'
printf '%s\n' "$MKFS_LOG" > "$TMP/fejl.log"
forvent "fejltekst: kommandoens besked forrest, så linjen" "$(fejltekst "$TMP/fejl.log")" \
    'FEJL: /dev/nvme0n1p3 is apparently in use by the system; will not make a filesystem here! (linje 345: mkfs.ext4 -F -q -L "badminton-tv-$andet" "$dev" (kode 1))'
printf 'Tjekker …\nFEJL: System b findes ikke på disken.\nFEJL: linje 9: klargoer (kode 1) — prøver igen næste gang.\n' > "$TMP/fejl.log"
forvent "fejltekst: scriptets egen FEJL-linje som før" "$(fejltekst "$TMP/fejl.log")" 'FEJL: System b findes ikke på disken.'
printf 'FEJL: linje 3: false (kode 1) — prøver igen næste gang.\n' > "$TMP/fejl.log"
forvent "fejltekst: fælden uden noget før" "$(fejltekst "$TMP/fejl.log")" 'FEJL: linje 3: false (kode 1)'
printf 'Tjekker …\n\nVenter på nettet\n\n' > "$TMP/fejl.log"
forvent "fejltekst: ingen FEJL → sidste linje" "$(fejltekst "$TMP/fejl.log")" 'Venter på nettet'
: > "$TMP/fejl.log"
forvent "fejltekst: tom log → tom tekst (og ingen fejlfælde)" "$(fejltekst "$TMP/fejl.log")" ''
printf "FEJL: $(printf 'x%.0s' $(seq 400))\n" > "$TMP/fejl.log"
forvent "fejltekst: højst 300 tegn" "$(fejltekst "$TMP/fejl.log" | wc -c | tr -d ' ')" 301

nulstil_server
tjek_nu() { printf '%s\n' "$MKFS_LOG"; return 1; }
FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: mkfs fejler → fejl til admin" "$(status_i)|$(cat "$TMP/systemctl.log")" " i-gang fejl |"
indeholder "spoerg: mkfs' egen besked med" "$(tail -1 "$TMP/server.log" | jq -r .tekst)" "is apparently in use by the system"
tjek_nu() { nu_tjek; }

# i_brug: en almindelig fil og en sti, der ikke findes, er ikke "i brug"
: > "$TMP/fil"
forvent "i_brug: almindelig fil → nej" "$(i_brug "$TMP/fil" && echo ja || echo nej)" nej
forvent "i_brug: findes ikke → nej" "$(i_brug "$TMP/findes-ikke" && echo ja || echo nej)" nej

nulstil_server
SLOT=b
FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: på prøve → spørger ikke" "$(server)" ""
SLOT=a

nulstil_server
printf 'BT_TV_URL=%q\nBT_NAVN=%q\n' 'https://klub.test/tv-v3.html?bane=1' 'tv-bane-1' > "$KIOSK_ENV"
FAKE_SVAR='{"opdater":true}' spoerg >/dev/null
forvent "spoerg: TV_URL uden adgangslink → spørger ikke" "$(server)" ""
printf 'BT_TV_URL=%q\nBT_NAVN=%q\n' 'https://klub.test/t/abcDEF_123-x' '' > "$KIOSK_ENV"
spoerg >/dev/null
forvent "spoerg: uden navn → spørger ikke" "$(server)" ""
unset -f tjek_nu

# ── 6. Raspberry Pi ────────────────────────────────────────
PLATFORM=pi MANIFEST=opdatering-pi.json ROD_NAVN=badminton-tv-pi-rod
KORT=$TMP/kort
PI_ENV=$KORT/badminton-tv-opdatering.txt
mkdir -p "$KORT/a" "$KORT/b"
pi_env() { sed -n "s/^$1=//p" "$PI_ENV"; }

# Tilstandsfilen på FAT-partitionen
env_saet aktiv=a
env_saet proev=b proev_version=2026.10.10 sidste_fejl="2026.10.9 2026-10-13 13:03"
forvent "Pi: env_hent" "$(env_hent proev_version)" 2026.10.10
forvent "Pi: værdi med mellemrum" "$(env_hent sidste_fejl)" "2026.10.9 2026-10-13 13:03"
env_saet proev=a
forvent "Pi: overskrevet, ikke dubleret" "$(grep -c '^proev=' "$PI_ENV")" 1
env_slet proev sidste_fejl
forvent "Pi: env_slet" "$(env_hent proev)$(env_hent sidste_fejl)" ""
forvent "Pi: resten bevaret" "$(env_hent aktiv) $(env_hent proev_version)" "a 2026.10.10"
indeholder "Pi: forklaring øverst i filen" "$(head -1 "$PI_ENV")" "Rør ikke filen"

# Nr. 62: SD-kortet havde ingen tilstandsfil (build-pi.sh lavede den ikke) —
# så døde opdatering i set -e/pipefail ved første læsning og skrivning
rm -f "$PI_ENV"
forvent "Pi uden tilstandsfil: læsning dør ikke" "$( set -Eeuo pipefail; v=$(env_hent proev); a=$(aktiv); echo "ok:$v:$a" )" "ok::a"
forvent "Pi uden tilstandsfil: env_slet dør ikke" "$( set -Eeuo pipefail; env_slet proev; echo ok )" ok
rm -f "$PI_ENV"
forvent "Pi uden tilstandsfil: env_saet opretter den" "$( set -Eeuo pipefail; env_saet proev=b; echo ok )|$(pi_env proev)" "ok|b"
printf '# Badminton TV: automatisk opdatering. Rør ikke filen.\n' > "$PI_ENV"
forvent "Pi: fil kun med kommentaren: env_saet" "$( set -Eeuo pipefail; env_saet aktiv=a; echo ok )|$(pi_env aktiv)" "ok|a"

# config.txt: Badminton TV-blokken sidst, uden at røre resten
printf 'dtparam=audio=on\n[pi5]\ndtoverlay=nospi10\n[all]\n' > "$KORT/config.txt"
bt_pi_config "$KORT/config.txt" a
forvent "Pi config: resten bevaret" "$(head -4 "$KORT/config.txt" | tr '\n' ' ')" "dtparam=audio=on [pi5] dtoverlay=nospi10 [all] "
forvent "Pi config: aktiv a" "$(sed -n '/>>> Badminton/,/<<< Badminton/p' "$KORT/config.txt" | grep -v '^#' | tr '\n' ' ')" \
    "[all] dtparam=watchdog=on hdmi_ignore_cec_init=1 os_prefix=a/ [tryboot] os_prefix=b/ [all] "
bt_pi_config "$KORT/config.txt" b
forvent "Pi config: skift til b, kun én blok" "$(grep -c 'os_prefix=' "$KORT/config.txt") $(sed -n '/>>> Badminton/,/<<< Badminton/p' "$KORT/config.txt" | grep os_prefix | tr '\n' ' ')" \
    "2 os_prefix=b/ os_prefix=a/ "
bt_pi_config "$KORT/config.txt" a

# tjek med Pi-manifestet
rm -f "$PI_ENV"   # som et SD-kort fra før nr. 62 — hele tjek i set -e
SLOT=a VERSION_NU=2026.10.9
conf foerst
manifest 2026.10.10 badminton-tv-rod-2026.10.10.squashfs > "$TMP/m.json"
forvent "Pi: PC'ens system afvises" "$(laes)" ugyldig
udgiv 2026.10.10
indeholder "Pi: henter fra opdatering-pi.json (uden tilstandsfil, set -e)" "$( set -Eeuo pipefail; tjek )" "KLARGØR 2026.10.10"
forvent "Pi: proev sat" "$(pi_env proev) $(pi_env proev_antal)" "b 1"

# proev: genstart med tryboot, og slet proev først (én gang)
echo 'console=tty1 root=PARTUUID=abcd1234-03 badminton.slot=b' > "$KORT/b/cmdline.txt"
: > "$TMP/systemctl.log"
proev >/dev/null
forvent "Pi proev: genstarter med tryboot" "$(cat "$TMP/systemctl.log")" "reboot 0 tryboot"
forvent "Pi proev: proev slettet, prøven i gang" "$(pi_env proev)|$(pi_env proev_igang)" "|2026.10.10"
# Næste opstart er igen system a: firmwaren startede det gamle system uden at
# prøve det nye (tryboot virker ikke på denne Pi)
: > "$TMP/systemctl.log"
svar=$(proev)
forvent "Pi proev: ikke igen uden ny proev" "$(cat "$TMP/systemctl.log")" ""
indeholder "Pi proev: tryboot virkede ikke" "$svar" "understøtter måske ikke tryboot"
indeholder "Pi proev: gemt som sidste fejl" "$(pi_env sidste_fejl)" "ikke startet med tryboot"
forvent "Pi proev: meldes kun én gang" "$(pi_env proev_igang)" ""
# Nr. 99: tilbage i system a uden at tryboot startede b — meldes
SLOT=a VERSION_NU=2026.10.9
: > "$TMP/rapport.log"
indeholder "Pi bekraeft: tryboot-fejlen meldes" "$(bekraeft)" "Pi'en startede den ikke (tryboot"
indeholder "Pi bekraeft: opd-tilbage i køen" "$(rapport)" "opd-tilbage|Version 2026.10.10 startede ikke rigtigt (forsøg 1 af 3)"

# bekraeft i det nye system (b), mens a stadig er det aktive
env_saet proev_igang=2026.10.10
SLOT=b VERSION_NU=2026.10.10 SUND_SEK=0 FRIST_SEK=30
forvent "Pi: på prøve, når systemet ikke er det aktive" "$(paa_proeve && echo ja)" ja
indeholder "Pi: tjekker ikke under prøven" "$(tjek)" "kører på prøve"
FAKE_SIDER='[{"type": "page", "url": "https://lyngby.badmintonapp.dk/tv-v3.html"}]' bekraeft >/dev/null
forvent "Pi bekraeft: aktiv=b" "$(pi_env aktiv)" b
forvent "Pi bekraeft: config.txt starter b" "$(grep -m1 '^os_prefix=' "$KORT/config.txt")" "os_prefix=b/"
forvent "Pi bekraeft: tilstanden ryddet" "$(grep -cE '^proev' "$PI_ENV")" 0
forvent "Pi: ikke længere på prøve" "$(paa_proeve && echo ja)" ""

# En prøve, hvor TV-siden aldrig kommer frem: genstart til det gamle
env_saet aktiv=a proev_igang=2026.10.10
bt_pi_config "$KORT/config.txt" a
: > "$TMP/systemctl.log"
FRIST_SEK=0 bekraeft >/dev/null
forvent "Pi bekraeft fejlet: genstarter (uden tryboot)" "$(cat "$TMP/systemctl.log")" "reboot"
forvent "Pi bekraeft fejlet: aktiv uændret" "$(pi_env aktiv) $(grep -m1 '^os_prefix=' "$KORT/config.txt")" "a os_prefix=a/"
indeholder "Pi bekraeft fejlet: sidste fejl" "$(pi_env sidste_fejl)" "2026.10.10"
# Tilbage i a: prøven blev startet, men ikke godkendt
SLOT=a
indeholder "Pi proev: prøvet, ikke godkendt" "$(proev)" "blev prøvet, men ikke godkendt"
# (bekraeft ovenfor kørte uden proev_version — på Pi'en
# står den, fra tjek klargjorde versionen)
env_saet proev_version=2026.10.10 proev_antal=2
SLOT=a VERSION_NU=2026.10.9
: > "$TMP/rapport.log"
indeholder "Pi bekraeft: prøven meldes" "$(bekraeft)" "TV-siden kom ikke frem"
forvent "Pi bekraeft: én hændelse" "$(rapport | grep -c '^opd-tilbage|')" 1
forvent "Pi bekraeft: meldt-mærket gemt (meldes ikke igen)" "$(grep -c '^proev_meldt=' "$PI_ENV")" 1

echo "$ok bestået, $fejl fejlet"
[ "$fejl" -eq 0 ]
