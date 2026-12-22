#!/bin/bash
# Test af livestreamen (usr/lib/badminton-tv/stream) med en rigtig ffmpeg:
# "kameraet" er et testbillede (lavfi), "YouTube" er en ffmpeg, der lytter på
# RTMP, og "serveren" er en lille Python-server, der svarer, hvad testen vil.
#   1. kamera, men ingen kamp     → intet sendes, status siger kameraets navn
#   2. kamp på banen              → sender 1280x720 H.264 + lydløs AAC, scoreboard
#   3. stillingen ændres          → scoreboardet tegnes igen uden genstart
#      (5 og 6: en ældre server uden scoreboard → to linjer tekst)
#   4. kampen er slut             → streamen stoppes pænt
#   5. YouTube afviser            → fejlen i ord til admin, nøglen aldrig i loggen
#   6. grafikkortet kan ikke kode → koder på CPU'en i stedet
#   7. serveren svarer ikke       → stopper efter UDEN_SVAR
#   8. 1080p @ 60 valgt           → kameraets bedste (1080p @ 30), bitrate efter kvalitet
#   9. vendt, nederst til højre   → hflip+vflip, båndet nederst, stort scoreboard, logo, lyd
#  10. mikrofonen kan ikke åbnes  → sender uden lyd i stedet for slet ikke
#  11. klublogoer i scoreboardet  → logoerne ud for navnene, hentet fra serveren
#  12. kamera uden MJPEG          → råt YUYV, en opløsning med mindst 20 billeder
#  13. — og formaterne ukendte    → MJPEG afvises af kameraet, så YUYV uden fejl
#  14. MJPEG hedder JPEG, kun 720p → MJPEG i 720p, når 1080p er valgt
#  15. kameraet er flere enheder   → den med MJPEG tages, ikke det infrarøde først i rækken
#  16. Windows Hello: IR kan YUYV  → billedet, også når det ikke svarer ved opstart
#  17. IR-navn med MJPEG           → afvist på navnet; billedets YUYV tages
#  18. kun et infrarødt kamera     → intet kamera, intet sendes
#  18g. kun IR-noden har et link  → farvenoden uden link findes alligevel (VIDIOC_QUERYCAP),
#       metadata-noder er aldrig kandidater, og admin kan vælge noden uden link
#  19. Brio i svagt lys           → auto-prioritet fra (manglende kontrol tåles), faktisk billedhastighed meldt
#  20. kameraet vises på TV'et     → navn og USB-id til browseren, ingen prøvebilleder imens
#
#  21. ffmpeg hænger (kører, men sender intet) → startes igen, og fejlen meldes
#
# Køres i en debian:trixie-container (henter ffmpeg, python3, Pillow og skrifterne):
#   docker run --rm -v "$PWD/kiosk:/src" debian:trixie bash /src/test/test-stream.sh

set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
STREAM=$SRC/live/config/includes.chroot_after_packages/usr/lib/badminton-tv/stream
TMP=$(mktemp -d)
FEJL=0
NOEGLE=hemmelig-noegle-1234
RTMP_PORT=19350

if ! command -v ffmpeg >/dev/null || ! python3 -c "import PIL" 2>/dev/null || [ ! -e /usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf ] || [ ! -d /usr/share/fonts/opentype/inter ]; then
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg python3 python3-pil fonts-dejavu-core fonts-inter fonts-bebas-neue >/dev/null
fi

forvent() { # navn faktisk forventet
    if [ "$2" = "$3" ]; then
        printf '  ok    %s\n' "$1"
    else
        printf '  FEJL  %s\n        fik:      %s\n        forventet: %s\n' "$1" "$2" "$3"
        FEJL=$((FEJL + 1))
    fi
}
indeholder() { # navn tekst delstreng
    if [[ "$2" == *"$3"* ]]; then
        printf '  ok    %s\n' "$1"
    else
        printf '  FEJL  %s\n        "%s" findes ikke i:\n%s\n' "$1" "$3" "$2"
        FEJL=$((FEJL + 1))
    fi
}
vent_paa() { # sekunder kommando… — sand, når kommandoen lykkes inden for tiden
    local slut=$((SECONDS + $1)); shift
    while [ $SECONDS -lt $slut ]; do "$@" && return 0; sleep 0.3; done
    return 1
}

# ── Falsk server: svarer indholdet af $TMP/svar.json (503 uden), gemmer status ──
cat > "$TMP/server.py" <<'EOF'
import http.server, json, os, sys
ROD = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        data['_token'] = self.headers.get('X-Adgangslink')
        with open(os.path.join(ROD, 'status.jsonl'), 'a') as f:
            f.write(json.dumps(data, ensure_ascii=False) + '\n')
        try:
            svar = open(os.path.join(ROD, 'svar.json'), 'rb').read()
        except OSError:
            self.send_response(503); self.end_headers(); return
        self.send_response(200)
        self.send_header('Content-Type', 'application/json'); self.end_headers()
        self.wfile.write(svar)
    def do_GET(self):   # logoet: /uploads/… fra $TMP/uploads
        sti = os.path.join(ROD, self.path.lstrip('/'))
        if not self.path.startswith('/uploads/') or not os.path.isfile(sti):
            self.send_response(404); self.end_headers(); return
        self.send_response(200); self.end_headers()
        self.wfile.write(open(sti, 'rb').read())
    def log_message(self, *a): pass
s = http.server.HTTPServer(('127.0.0.1', 0), H)
open(os.path.join(ROD, 'port'), 'w').write(str(s.server_port))
s.serve_forever()
EOF
python3 "$TMP/server.py" "$TMP" &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null; pkill -x ffmpeg 2>/dev/null; rm -rf "${TMP:?}"' EXIT
vent_paa 5 test -s "$TMP/port"
PORT=$(cat "$TMP/port")
printf "BT_TV_URL=http://127.0.0.1:%s/t/TESTTOKEN12\nBT_NAVN=tv-bane3\n" "$PORT" > "$TMP/kiosk.env"

# ── "Kameraet": by-id-link til en fil; ffmpeg-falsk bytter v4l2 ud med testbillede ──
mkdir -p "$TMP/by-id" "$TMP/bin"
: > "$TMP/video0"
ln -s "$TMP/video0" "$TMP/by-id/usb-046d_HD_Pro_Webcam_C920_ABCDEF12-video-index0"
# Kameraet sender den størrelse og de billeder, det bliver bedt om; mikrofonen
# (-f alsa) bliver en tone — eller en fejl som ALSA's, med MIKROFON_FEJL=1.
# KUN_YUYV=1: et kamera uden MJPEG (fejlen som ffmpegs v4l2)
cat > "$TMP/bin/ffmpeg-falsk" <<'EOF'
#!/bin/bash
ud=()
str=1280x720; rate=30
alle="$*"
while [ $# -gt 0 ]; do
    if [ "$1" = -f ] && [ "${2:-}" = v4l2 ]; then
        while [ "$1" != -i ]; do
            [ "$1" = -video_size ] && str=$2
            [ "$1" = -framerate ] && rate=$2
            if [ "$1" = -input_format ] && [ "$2" = mjpeg ] && [ -n "${KUN_YUYV:-}" ]; then
                echo "$$" >> "$FFMPEG_LOG"
                printf '%s\n' "$alle" >> "$FFMPEG_LOG.args"
                echo "[video4linux2,v4l2 @ 0x1] Cannot find a proper format for codec 'mjpeg' (id 7), pixel format 'none' (id -1)" >&2
                echo "/dev/video0: Invalid argument" >&2
                exit 1
            fi
            shift
        done
        # Et infrarødt kamera ($enhed.ir findes): samme testbillede uden farver.
        # En mørk hal ($enhed.moerk): sort
        kilde="testsrc2=size=$str:rate=$rate"
        [ -e "$2.ir" ] && kilde="$kilde,hue=s=0"
        [ -e "$2.moerk" ] && kilde="color=c=black:size=$str:rate=$rate"
        # Et kamera, der selv sænker billedhastigheden ($enhed.fps: det, det faktisk leverer)
        [ -e "$2.fps" ] && kilde="testsrc2=size=$str:rate=$(cat "$2.fps")"
        shift 2
        ud+=(-re -f lavfi -i "$kilde")
        continue
    fi
    if [ "$1" = -f ] && [ "${2:-}" = alsa ]; then
        while [ "$1" != -i ]; do shift; done
        if [ -n "${MIKROFON_FEJL:-}" ]; then
            echo "[alsa @ 0x1] cannot open audio device $2 (No such file or directory)" >&2
            exit 1
        fi
        shift 2
        ud+=(-f lavfi -i sine=frequency=440:sample_rate=48000)
        continue
    fi
    ud+=("$1"); shift
done
# Prøvebilledet (find_kamera): et par billeder, tælles ikke som en udsendelse
case " $alle " in *" -frames:v "*) echo "$alle" >> "$FFMPEG_LOG.proever"; exec ffmpeg "${ud[@]}" ;; esac
echo "$$" >> "$FFMPEG_LOG"
printf '%s\n' "$alle" >> "$FFMPEG_LOG.args"
exec ffmpeg "${ud[@]}"
EOF
chmod +x "$TMP/bin/ffmpeg-falsk"
# v4l2-ctl --list-formats-ext: kameraets formater fra $TMP/formater (uden: ukendt)
# — eller $TMP/formater.<enhed> (fx formater.video1), når enhederne er forskellige.
# $TMP/formater.<enhed>.tavs: antal gange, enheden ikke svarer først (ikke klar ved opstart)
# -c kontrol=værdi: logges i $TMP/formater.styr; kontroller i $TMP/formater.mangler
# (én pr. linje) har kameraet ikke — v4l2-ctl fejler som den rigtige
cat > "$TMP/bin/v4l2-ctl" <<'EOF'
#!/bin/sh
enhed=
while [ $# -gt 0 ]; do
    case "$1" in -d) enhed=$(basename "$2"); shift ;; -c) styr=$2; shift ;; --list-formats-ext) liste=1 ;; --info) info=1 ;; esac
    shift
done
if [ -n "${styr:-}" ]; then
    echo "$enhed $styr" >> "$FORMATER.styr"
    if grep -qx "${styr%%=*}" "$FORMATER.mangler" 2>/dev/null; then
        echo "unknown control '${styr%%=*}'" >&2
        exit 255
    fi
fi
# --info: nodens "Device Caps" fra $TMP/formater.<enhed>.info (uden: intet svar)
if [ -n "${info:-}" ]; then
    echo "$enhed" >> "$FORMATER.info.kald"
    if [ -e "$FORMATER.$enhed.info" ]; then cat "$FORMATER.$enhed.info"; else exit 1; fi
fi
if [ -n "${liste:-}" ]; then
    echo "$enhed" >> "$FORMATER.kald"
    if [ -n "$enhed" ] && [ -e "$FORMATER.$enhed.tavs" ]; then
        n=$(cat "$FORMATER.$enhed.tavs")
        if [ "$n" -gt 0 ]; then echo $((n - 1)) > "$FORMATER.$enhed.tavs"; exit 0; fi
    fi
    if [ -n "$enhed" ] && [ -e "$FORMATER.$enhed" ]; then cat "$FORMATER.$enhed"; else cat "$FORMATER" 2>/dev/null; fi
fi
exit 0
EOF
chmod +x "$TMP/bin/v4l2-ctl"
# Kameraets mikrofon: lydkortet i samme USB-enhed som kameraet (BT_SYS)
mkdir -p "$TMP/sys/devices/usb1/1-1/1-1:1.0" "$TMP/sys/devices/usb1/1-1/1-1:1.2/sound/card1" "$TMP/sys/class/video4linux/video0"
ln -s "$TMP/sys/devices/usb1/1-1/1-1:1.0" "$TMP/sys/class/video4linux/video0/device"
echo C920 > "$TMP/sys/devices/usb1/1-1/1-1:1.2/sound/card1/id"
# Logoet: et rødt felt på gennemsigtig baggrund
mkdir -p "$TMP/uploads/klub"
python3 - "$TMP/uploads/klub/logo.png" <<'EOF'
import sys
from PIL import Image, ImageDraw, ImageFont
b = Image.new("RGBA", (400, 160), (0, 0, 0, 0))
d = ImageDraw.Draw(b)
d.rounded_rectangle((0, 0, 399, 159), radius=24, fill=(220, 30, 30, 255))
d.text((200, 80), "KLUB", font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 72), fill=(255, 255, 255, 255), anchor="mm")
b.save(sys.argv[1])
EOF

svar() { printf '%s' "$1" > "$TMP/svar.json"; }
SEND_SVAR() { # linje1 linje2 [scoreboard-JSON — uden: en ældre server]
    svar "{\"kamera\":true,\"bane\":3,\"send\":true,\"grund\":\"kamp\",\"url\":\"rtmp://127.0.0.1:$RTMP_PORT/live2\",\"noegle\":\"$NOEGLE\",\"overlay\":true,\"linjer\":[\"$1\",\"$2\"]${3:+,\"tavle\":$3}}"
}
TAVLE_JSON() { # stilling1 stilling2
    printf '{"bane":3,"navne":["Hansen","Jensen"],"saet":[[21,15]],"nu":[%s,%s],"serve":1}' "$1" "$2"
}
# Farven midt i scoreboardets panel i et billede fra streamen: "mørk" eller "lys"
panel_farve() { # flv-fil
    ffmpeg -v error -sseof -1 -i "$1" -frames:v 1 -vf "crop=20:10:175:60,scale=1:1" -f rawvideo -pix_fmt gray - 2>/dev/null |
        od -An -tu1 | awk '{ print ($1 < 60 ? "mørk" : "lys") }'
}
INGEN_SVAR='{"kamera":true,"bane":3,"send":false,"grund":"ingen-kamp"}'

start_stream() { # [ekstra miljø…]
    : > "$TMP/ffmpeg.log"; : > "$TMP/ffmpeg.log.args"; : > "$TMP/status.jsonl"
    env FFMPEG_LOG="$TMP/ffmpeg.log" FORMATER="$TMP/formater" BT_SYS="$TMP/sys" \
        BT_KIOSK_ENV="$TMP/kiosk.env" BT_VERSION_FIL=/dev/null \
        BT_STREAM_MAPPE="$TMP/run" BT_FFMPEG="$TMP/bin/ffmpeg-falsk" BT_V4L2CTL="$TMP/bin/v4l2-ctl" \
        BT_KAMERA_GLOB="$TMP/by-id/*-video-index0" BT_VIDEO_GLOB="$TMP/video*" BT_RENDER="$TMP/ingen-render" \
        BT_SPOERG_SENDER=1 BT_SPOERG_KLAR=1 BT_SPOERG_FEJL=1 BT_GENFORSOEG=2 BT_STABIL=3 BT_UDEN_SVAR=4 "$@" \
        python3 "$STREAM" > "$TMP/stream.log" 2>&1 &
    STREAM_PID=$!
}
stop_stream() { kill "$STREAM_PID" 2>/dev/null; wait "$STREAM_PID" 2>/dev/null; }
modtager() { # fil — "YouTube": tager imod én stream og gemmer den
    ffmpeg -hide_banner -loglevel error -listen 1 -i "rtmp://127.0.0.1:$RTMP_PORT/live2/$NOEGLE" \
        -c copy -f flv "$1" > "$TMP/modtager.log" 2>&1 &
    MODTAGER_PID=$!
    sleep 1
}
sidste_status() { tail -n 1 "$TMP/status.jsonl"; }
felt() { python3 -c 'import json,sys; d=json.loads(sys.stdin.read() or "{}"); v=d.get(sys.argv[1]); print("" if v is None else v)' "$1"; }
antal_start() { wc -l < "$TMP/ffmpeg.log" | tr -d ' '; }

echo "1. Kamera, men ingen kamp"
svar "$INGEN_SVAR"
start_stream
vent_paa 10 test -s "$TMP/status.jsonl"
sleep 2
forvent "ingen ffmpeg startet" "$(antal_start)" 0
forvent "kameraets navn til admin" "$(sidste_status | felt kamera)" "HD Pro Webcam C920"
forvent "adgangslinkets token" "$(sidste_status | felt _token)" "TESTTOKEN12"
forvent "sender ikke" "$(sidste_status | felt sender)" "False"

echo "2. Kamp på banen"
modtager "$TMP/modtaget.flv"
SEND_SVAR "Hansen 21  5" "Jensen 15  3" "$(TAVLE_JSON 5 3)"
vent_paa 10 test -s "$TMP/ffmpeg.log" || true
forvent "ffmpeg startet én gang" "$(antal_start)" 1
forvent "scoreboardet tegnet (1280x220 PNG)" \
    "$(python3 -c 'import sys; from PIL import Image; i=Image.open(sys.argv[1]); print(i.format, i.size)' "$TMP/run/tavle.png" 2>&1)" \
    "PNG (1280, 220)"
indeholder "overlay: scoreboardet" "$(cat "$TMP/stream.log")" "overlay tavle"
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": true'" || true
forvent "status: sender" "$(sidste_status | felt sender)" "True"
forvent "status: koder på CPU'en (intet grafikkort)" "$(sidste_status | felt koder)" "x264"

echo "3. Stillingen ændres"
FOER=$(md5sum < "$TMP/run/tavle.png")
SEND_SVAR "Hansen 21  6" "Jensen 15  3" "$(TAVLE_JSON 6 3)"
vent_paa 5 sh -c "[ \"\$(md5sum < '$TMP/run/tavle.png')\" != '$FOER' ]" || true
forvent "scoreboardet tegnet igen" "$([ "$(md5sum < "$TMP/run/tavle.png")" != "$FOER" ] && echo ja || echo nej)" "ja"
sleep 3
forvent "ingen genstart af ffmpeg" "$(antal_start)" 1

echo "4. Kampen er slut"
svar "$INGEN_SVAR"
vent_paa 10 sh -c "! kill -0 $MODTAGER_PID 2>/dev/null" || true
forvent "modtageren fik streamen afsluttet" "$(kill -0 "$MODTAGER_PID" 2>/dev/null && echo kører || echo slut)" "slut"
INFO=$(ffprobe -v error -show_entries stream=codec_name,width,height -show_entries format=duration -of compact "$TMP/modtaget.flv" 2>&1)
indeholder "H.264 1280x720" "$INFO" "codec_name=h264|width=1280|height=720"
indeholder "AAC-lydspor" "$INFO" "codec_name=aac"
VARIGHED=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP/modtaget.flv" | cut -d. -f1)
forvent "mindst 5 sekunder modtaget" "$([ "${VARIGHED:-0}" -ge 5 ] && echo ja || echo "nej (${VARIGHED:-0} s)")" "ja"
forvent "scoreboardet står i billedet" "$(panel_farve "$TMP/modtaget.flv")" "mørk"
# Halter ffmpeg efter kameraet (fx når scoreboardet styrer tempoet), kommer der
# langt færre end 30 billeder i sekundet frem
BILLEDER=$(ffprobe -v error -select_streams v -count_packets -show_entries stream=nb_read_packets -of csv=p=0 "$TMP/modtaget.flv")
forvent "mindst 25 billeder i sekundet" \
    "$([ "${BILLEDER:-0}" -ge $(( ${VARIGHED:-1} * 25 )) ] && echo ja || echo "nej (${BILLEDER:-0} på ${VARIGHED:-0} s)")" "ja"
# Et billede fra streamen med overlayet, til at se på: GEM_BILLEDE=/src/billede.png
if [ -n "${GEM_BILLEDE:-}" ]; then
    ffmpeg -v error -sseof -1 -i "$TMP/modtaget.flv" -frames:v 1 -y "$GEM_BILLEDE" 2>/dev/null
fi
vent_paa 5 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": false'" || true
forvent "status: sender ikke" "$(sidste_status | felt sender)" "False"
stop_stream

echo "5. YouTube afviser (ingen modtager)"
SEND_SVAR "A 1" "B 0"
start_stream
vent_paa 15 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'afviste'" || true
indeholder "fejlen i ord" "$(sidste_status | felt fejl)" "YouTube afviste forbindelsen"
vent_paa 10 test "$(antal_start)" -ge 2 || true
forvent "prøver igen" "$([ "$(antal_start)" -ge 2 ] && echo ja || echo nej)" "ja"
forvent "nøglen står ikke i loggen" "$(grep -c "$NOEGLE" "$TMP/stream.log")" 0
forvent "nøglen står ikke i statussen" "$(grep -c "$NOEGLE" "$TMP/status.jsonl")" 0
indeholder "fejlen står i loggen med <nøgle>" "$(cat "$TMP/stream.log")" "<nøgle>"
indeholder "ffmpegs linjer med til admin, med <nøgle>" "$(grep afviste "$TMP/status.jsonl" | tail -n 1 | felt fejllog)" "<nøgle>"
stop_stream

echo "6. Grafikkortet kan ikke kode"
: > "$TMP/renderD128"   # findes, men er ikke et grafikkort
modtager "$TMP/modtaget2.flv"
SEND_SVAR "A 1" "B 0"
start_stream BT_RENDER="$TMP/renderD128"
vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": true, \"koder\": \"x264\"'" || true
indeholder "skiftede til CPU'en" "$(cat "$TMP/stream.log")" "koder på CPU'en fremover"
forvent "sender med x264" "$(sidste_status | felt koder)/$(sidste_status | felt sender)" "x264/True"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
# Svaret har ingen scoreboard (en ældre server) → to linjer tekst
forvent "ældre server: tekst-overlayet" "$(cat "$TMP/run/overlay.txt" 2>/dev/null)" "$(printf 'A 1\nB 0')"
indeholder "overlay: tekst" "$(cat "$TMP/stream.log")" "overlay tekst"

echo "7. Serveren svarer ikke"
rm -f "$TMP/svar.json"
START=$SECONDS
vent_paa 30 grep -q "intet svar fra serveren" "$TMP/stream.log" || true
indeholder "stopper uden svar" "$(cat "$TMP/stream.log")" "intet svar fra serveren i 4"
forvent "efter ca. 4 sekunder" "$([ $((SECONDS - START)) -le 12 ] && echo ja || echo "nej ($((SECONDS - START)) s)")" "ja"
stop_stream

echo "21. ffmpeg hænger"
rm -f "$TMP/renderD128"
modtager "$TMP/modtaget21.flv"
SEND_SVAR "A 1" "B 0"
start_stream BT_STILLE=5
vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -Eq '\"billedhastighed\": [0-9]'" || true
sleep 6
forvent "sund udsendelse: ingen genstart" "$(antal_start)" 1
pkill -STOP -P "$STREAM_PID"
vent_paa 20 sh -c "grep -q 'gik i stå' '$TMP/status.jsonl'" || true
indeholder "fejlen til admin" "$(cat "$TMP/status.jsonl")" "Udsendelsen gik i stå"
vent_paa 10 sh -c "[ \"\$(wc -l < '$TMP/ffmpeg.log')\" -ge 2 ]" || true
forvent "startet igen" "$([ "$(antal_start)" -ge 2 ] && echo ja || echo nej)" "ja"
stop_stream

kill "$MODTAGER_PID" 2>/dev/null

SEND_VIDEO() { # video-JSON [logo-JSON] — en ny server med admins indstillinger
    svar "{\"kamera\":true,\"bane\":3,\"send\":true,\"grund\":\"kamp\",\"url\":\"rtmp://127.0.0.1:$RTMP_PORT/live2\",\"noegle\":\"$NOEGLE\",\"overlay\":true,\"linjer\":[\"A\",\"B\"],\"tavle\":$(TAVLE_JSON 5 3),\"video\":$1${2:+,\"logo\":$2}}"
}
vent_sender() { vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": true'" || true; }
pixel() { # x y — RGBA i scoreboard-billedet
    python3 -c 'import sys; from PIL import Image; print(*Image.open(sys.argv[1]).getpixel((int(sys.argv[2]), int(sys.argv[3]))))' "$TMP/run/tavle.png" "$1" "$2"
}
tavle_str() { python3 -c 'import sys; from PIL import Image; print(Image.open(sys.argv[1]).size)' "$TMP/run/tavle.png"; }
args() { tail -n 1 "$TMP/ffmpeg.log.args"; }

echo "8. 1080p med 60 valgt — kameraet kan 1080p med 30 og 720p med 60"
cat > "$TMP/formater" <<'EOF'
ioctl: VIDIOC_ENUM_FMT
	Type: Video Capture

	[0]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 1920x1080
			Interval: Discrete 0.200s (5.000 fps)
	[1]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
			Interval: Discrete 0.042s (24.000 fps)
		Size: Discrete 1280x720
			Interval: Discrete 0.017s (60.000 fps)
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget3.flv"
SEND_VIDEO '{"bredde":1920,"hoejde":1080,"billeder":60,"kvalitet":"lav","placering":"top-venstre","stoerrelse":"normal","vend":false,"spejl":false,"autofokus":false,"lyd":false}'
start_stream
vent_sender
forvent "status: sender 1080p med 30 (kameraets bedste)" "$(sidste_status | felt format)" "1920x1080@30"
indeholder "kameraet bedt om 1920x1080 @ 30" "$(args)" "-video_size 1920x1080 -framerate 30"
indeholder "lav kvalitet: 3,6 Mbit/s" "$(args)" "-b:v 3600k"
forvent "scoreboardet i 1920-bredde" "$(tavle_str)" "(1920, 330)"
indeholder "kameraets formater i loggen" "$(cat "$TMP/stream.log")" "kameraet kan: 1280x720@60, 1920x1080@30"
svar "$INGEN_SVAR"
vent_paa 10 sh -c "! kill -0 $MODTAGER_PID 2>/dev/null" || true
[ -n "${GEM_MAPPE:-}" ] && ffmpeg -v error -sseof -1 -i "$TMP/modtaget3.flv" -frames:v 1 -y "$GEM_MAPPE/1080p-normal.png"
indeholder "modtaget i 1920x1080" "$(ffprobe -v error -show_entries stream=width,height -of compact "$TMP/modtaget3.flv" 2>&1)" "width=1920|height=1080"
stop_stream

echo "9. Kameraet vendt, overlay nederst til højre i stor, klublogo og lyd"
rm -f "$TMP/formater"   # ukendte formater: det valgte
modtager "$TMP/modtaget4.flv"
SEND_VIDEO '{"bredde":1280,"hoejde":720,"billeder":30,"kvalitet":"normal","placering":"bund-hoejre","stoerrelse":"stor","vend":true,"spejl":false,"autofokus":true,"lyd":true}' '"/uploads/klub/logo.png"'
start_stream
vent_sender
forvent "status: kameraets mikrofon" "$(sidste_status | felt mikrofon)" "C920"
indeholder "mikrofonen fra samme USB-enhed" "$(args)" "-f alsa -thread_queue_size 1024 -i plughw:1,0"
indeholder "vendt 180°" "$(args)" "[0:v]hflip,vflip[kam]"
indeholder "båndet nederst" "$(args)" "overlay=0:main_h-overlay_h"
forvent "scoreboardet i stor (1,25)" "$(tavle_str)" "(1280, 275)"
forvent "logoet nederst til venstre" "$(pixel 60 200)" "220 30 30 255"
forvent "scoreboardet nederst til højre" "$(pixel 1241 200 | awk '{ print ($4 > 200 ? "panel" : "tomt") }')" "panel"
forvent "øverst er tomt" "$(pixel 10 10 | awk '{ print $4 }')" "0"
sleep 3
svar "$INGEN_SVAR"
vent_paa 10 sh -c "! kill -0 $MODTAGER_PID 2>/dev/null" || true
[ -n "${GEM_MAPPE:-}" ] && ffmpeg -v error -sseof -1 -i "$TMP/modtaget4.flv" -frames:v 1 -y "$GEM_MAPPE/nederst-hoejre-stor-logo.png"
LYD=$(ffmpeg -v info -i "$TMP/modtaget4.flv" -vn -af volumedetect -f null - 2>&1 | sed -n 's/.*mean_volume: \(-\?[0-9.]*\) dB/\1/p')
forvent "lyd i streamen (ikke lydløs)" "$(awk -v v="${LYD:--999}" 'BEGIN { print (v > -40 ? "ja" : "nej (" v " dB)") }')" "ja"
stop_stream

echo "10. Kameraets mikrofon kan ikke åbnes"
modtager "$TMP/modtaget5.flv"
SEND_VIDEO '{"bredde":1280,"hoejde":720,"billeder":30,"kvalitet":"normal","placering":"top-venstre","stoerrelse":"normal","vend":false,"spejl":false,"autofokus":false,"lyd":true}'
start_stream MIKROFON_FEJL=1
vent_sender
indeholder "sender uden lyd i stedet" "$(cat "$TMP/stream.log")" "sender uden lyd fremover"
forvent "sender" "$(sidste_status | felt sender)" "True"
forvent "status: ingen mikrofon" "$(sidste_status | felt mikrofon)" ""
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "11. Klublogoer ud for navnene (som på TV'et)"
mkdir -p "$TMP/uploads/central_logos"
python3 - "$TMP/uploads/central_logos" <<'EOF'
import sys
from PIL import Image, ImageDraw
for navn, farve in (('blaa.png', (40, 90, 230, 255)), ('groen.png', (30, 170, 80, 255))):
    b = Image.new('RGBA', (120, 120), (0, 0, 0, 0))
    ImageDraw.Draw(b).ellipse((0, 0, 119, 119), fill=farve)
    b.save(f'{sys.argv[1]}/{navn}')
EOF
modtager "$TMP/modtaget6.flv"
svar "{\"kamera\":true,\"bane\":3,\"send\":true,\"grund\":\"kamp\",\"url\":\"rtmp://127.0.0.1:$RTMP_PORT/live2\",\"noegle\":\"$NOEGLE\",\"overlay\":true,\"linjer\":[\"A\",\"B\"],\"tavle\":{\"bane\":3,\"navne\":[\"Hansen / Berg\",\"Jensen / Olsen\"],\"saet\":[[21,15]],\"nu\":[5,3],\"serve\":1,\"logoer\":[\"/uploads/central_logos/blaa.png\",\"/uploads/central_logos/groen.png\"]},\"video\":{\"bredde\":1280,\"hoejde\":720,\"billeder\":30}}"
start_stream
vent_sender
# Logo-kolonnen: x 60–98, rækkernes midte y 50 og 98 (normal størrelse, øverst til venstre; fanen står under)
forvent "1. rækkes logo (blåt)" "$(pixel 79 50)" "40 90 230 255"
forvent "2. rækkes logo (grønt)" "$(pixel 79 98)" "30 170 80 255"
sleep 3
svar "$INGEN_SVAR"
vent_paa 10 sh -c "! kill -0 $MODTAGER_PID 2>/dev/null" || true
[ -n "${GEM_MAPPE:-}" ] && ffmpeg -v error -sseof -1 -i "$TMP/modtaget6.flv" -frames:v 1 -y "$GEM_MAPPE/klublogoer-ved-navnene.png"
stop_stream

VIDEO_1080='{"bredde":1920,"hoejde":1080,"billeder":30,"kvalitet":"normal","placering":"top-venstre","stoerrelse":"normal","vend":false,"spejl":false,"autofokus":false,"lyd":false}'

echo "12. Kamera uden MJPEG (kun YUYV) — formaterne kendes, 1080p valgt"
cat > "$TMP/formater" <<'EOF'
ioctl: VIDIOC_ENUM_FMT
	Type: Video Capture

	[0]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 1920x1080
			Interval: Discrete 0.200s (5.000 fps)
		Size: Discrete 1280x720
			Interval: Discrete 0.100s (10.000 fps)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget7.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream KUN_YUYV=1
vent_sender
forvent "status: 640x480 med 30 (ikke 1080p med 5)" "$(sidste_status | felt format)" "640x480@30"
indeholder "råt YUYV fra kameraet" "$(args)" "-input_format yuyv422 -video_size 640x480 -framerate 30"
forvent "MJPEG aldrig prøvet" "$(antal_start)" 1
forvent "status: kameraets formater, største først" "$(sidste_status | felt kameraFormater)" "YUYV 1920x1080@5, 1280x720@10, 640x480@30"
indeholder "kameraets formater i loggen" "$(cat "$TMP/stream.log")" "kameraet kan (YUYV): 640x480@30, 1280x720@10, 1920x1080@5"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "13. Kamera uden MJPEG — formaterne ukendte: MJPEG afvises, så YUYV"
rm -f "$TMP/formater"
modtager "$TMP/modtaget8.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream KUN_YUYV=1
vent_sender
indeholder "prøver YUYV efter MJPEG" "$(cat "$TMP/stream.log")" "kameraet kunne ikke åbnes som MJPEG — prøver YUYV"
indeholder "første forsøg: MJPEG" "$(head -n 1 "$TMP/ffmpeg.log.args")" "-input_format mjpeg"
indeholder "derefter råt YUYV i det valgte" "$(args)" "-input_format yuyv422 -video_size 1920x1080"
forvent "status: formaterne ukendte" "$(sidste_status | felt kameraFormater)" "ukendt (kameraet svarede ikke)"
forvent "sender" "$(sidste_status | felt sender)" "True"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "14. Kameraet kalder MJPEG for JPEG, og kan højst 720p"
cat > "$TMP/formater" <<'EOF'
	[0]: 'JPEG' (JFIF JPEG, compressed)
		Size: Discrete 1280x720
			Interval: Discrete 0.033s (30.000 fps)
	[1]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget9.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
forvent "status: kameraets bedste (720p)" "$(sidste_status | felt format)" "1280x720@30"
indeholder "som MJPEG" "$(args)" "-input_format mjpeg -video_size 1280x720 -framerate 30"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "15. Kameraet viser sig som flere enheder (Brio 4K: infrarødt kamera først i rækken)"
# Tre by-id-links til to enheder: det infrarøde kamera (kun GREY) står først og
# har desuden linket uden interface-nummer; billedet (MJPEG) er den anden enhed
rm -f "$TMP/formater" "$TMP/by-id/"*
: > "$TMP/video1"; : > "$TMP/video2"
ln -s "$TMP/video1" "$TMP/by-id/usb-046d_Logitech_BRIO_ABCDEF12-if03-video-index0"
ln -s "$TMP/video1" "$TMP/by-id/usb-046d_Logitech_BRIO_ABCDEF12-video-index0"
ln -s "$TMP/video2" "$TMP/by-id/usb-046d_Logitech_BRIO_ABCDEF12-if09-video-index0"
cat > "$TMP/formater.video1" <<'EOF'
	[0]: 'GREY' (8-bit Greyscale)
		Size: Discrete 340x340
			Interval: Discrete 0.033s (30.000 fps)
EOF
cat > "$TMP/formater.video2" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
	[1]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget10.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
indeholder "billedet valgt, ikke det infrarøde kamera" "$(cat "$TMP/stream.log")" "kamera: Logitech BRIO ($TMP/video2)"
forvent "navnet uden interface-nummer" "$(sidste_status | felt kamera)" "Logitech BRIO"
forvent "status: 1080p med 30 som MJPEG" "$(sidste_status | felt format)" "1920x1080@30"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
forvent "sender" "$(sidste_status | felt sender)" "True"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "16. Windows Hello-kamera: IR-enheden kan YUYV og står først, billedet svarer ikke ved opstart"
# Lyngby 2026-11-14: streamen sendte det infrarøde billede (gråt, blinkende). Svarede
# v4l2-ctl ikke for farvekameraet første gang, blev "ingen formater" husket, og
# IR-enheden (YUYV 640x360) vandt for altid
rm -f "$TMP/formater"* "$TMP/by-id/"*
: > "$TMP/video3"; : > "$TMP/video4"
ln -s "$TMP/video3" "$TMP/by-id/usb-0bda_FHD_Webcam_200901010001-if00-video-index0"
ln -s "$TMP/video3" "$TMP/by-id/usb-0bda_FHD_Webcam_200901010001-video-index0"
ln -s "$TMP/video4" "$TMP/by-id/usb-0bda_FHD_Webcam_200901010001-if02-video-index0"
cat > "$TMP/formater.video3" <<'EOF'
	[0]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x360
			Interval: Discrete 0.033s (30.000 fps)
EOF
cat > "$TMP/formater.video4" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
	[1]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
echo 2 > "$TMP/formater.video4.tavs"
modtager "$TMP/modtaget11.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream BT_UNDERSOEG_IGEN=1
vent_sender
vent_paa 15 sh -c "grep -q 'video4: kameraet kan: 1920x1080@30' '$TMP/stream.log'" || true
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'MJPEG 1920x1080'" || true
forvent "IR-enheden bruges aldrig" "$(grep -c "$TMP/video3" "$TMP/ffmpeg.log.args")" "0"
indeholder "billedet sendes" "$(args)" "-i $TMP/video4"
forvent "status: fra kameraet MJPEG 1920x1080" "$(sidste_status | felt kameraInput)" "MJPEG 1920x1080"
indeholder "det tavse kamera spørges igen" "$(cat "$TMP/stream.log")" "video4: v4l2-ctl svarede ikke"
forvent "spurgt igen, til det svarede (mindst 3 gange)" "$([ "$(grep -c video4 "$TMP/formater.kald")" -ge 3 ] && echo ja)" "ja"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "17. IR-kameraet afsløres af navnet — også når det kan MJPEG, og billedet kun YUYV"
rm -f "$TMP/formater"* "$TMP/by-id/"*
: > "$TMP/video5"; : > "$TMP/video6"
mkdir -p "$TMP/sys/class/video4linux/video5" "$TMP/sys/class/video4linux/video6"
echo "Integrated IR Camera: Integrate" > "$TMP/sys/class/video4linux/video5/name"
echo "Integrated Camera: Integrated C" > "$TMP/sys/class/video4linux/video6/name"
ln -s "$TMP/video5" "$TMP/by-id/usb-5986_Integrated_Camera_0001-if02-video-index0"
ln -s "$TMP/video6" "$TMP/by-id/usb-5986_Integrated_Camera_0001-if04-video-index0"
cat > "$TMP/formater.video5" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 640x400
			Interval: Discrete 0.033s (30.000 fps)
EOF
cat > "$TMP/formater.video6" <<'EOF'
	[0]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 1280x720
			Interval: Discrete 0.033s (30.000 fps)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget12.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
forvent "IR-enheden bruges aldrig" "$(grep -c "$TMP/video5" "$TMP/ffmpeg.log.args")" "0"
indeholder "billedet sendes" "$(args)" "-input_format yuyv422 -video_size 1280x720"
forvent "status: kameraets navn" "$(sidste_status | felt kamera)" "Integrated Camera: Integrated C"
forvent "status: fra kameraet YUYV 1280x720" "$(sidste_status | felt kameraInput)" "YUYV 1280x720"
indeholder "fravalget i loggen" "$(cat "$TMP/stream.log")" "video5: springes over — infrarødt kamera"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null
rm -rf "$TMP/sys/class/video4linux/video5" "$TMP/sys/class/video4linux/video6"

echo "18a. (Lenovo 500 FHD) samme navn og samme formater — prøvebilledet afgør det"
# Lenovo 500 FHD: kernen klipper navnet ved 31 tegn, så billedet og IR-kameraet
# hedder det samme, og her har de også samme formater. IR'en står først (if00)
rm -f "$TMP/formater"* "$TMP/by-id/"* "$TMP/ffmpeg.log.proever"
: > "$TMP/video8"; : > "$TMP/video9"; : > "$TMP/video8.ir"
mkdir -p "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9"
echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video8/name"
echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video9/name"
LENOVO=usb-17ef_Lenovo_500_RGB_Camera_SN0001
ln -s "$TMP/video8" "$TMP/by-id/$LENOVO-if00-video-index0"
ln -s "$TMP/video9" "$TMP/by-id/$LENOVO-if02-video-index0"
ln -s "$TMP/video8" "$TMP/by-id/$LENOVO-video-index0"
cat > "$TMP/formater" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
		Size: Discrete 640x360
			Interval: Discrete 0.033s (30.000 fps)
	[1]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x480
			Interval: Discrete 0.033s (30.000 fps)
EOF
modtager "$TMP/modtaget13.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'video9 · interface 02'" || true
forvent "IR-enheden bruges aldrig" "$(grep -c "$TMP/video8" "$TMP/ffmpeg.log.args")" "0"
indeholder "billedet sendes" "$(args)" "-i $TMP/video9"
indeholder "IR-prøvebilledet er gråt" "$(cat "$TMP/stream.log")" "video8: prøvebillede GRÅT"
indeholder "billedets prøvebillede har farver" "$(cat "$TMP/stream.log")" "video9: prøvebillede i farver"
forvent "prøvebilledet i den mindste størrelse" "$(grep -c -- '-video_size 640x360' "$TMP/ffmpeg.log.proever")" "2"
forvent "status: noden, der sender" "$(sidste_status | felt kameraNode)" "video9 · interface 02"
KAMERAER=$(sidste_status | python3 -c 'import json,sys; print(";".join("|".join(str(k[f]) for f in ("id", "node", "interface", "format", "billede")) for k in json.load(sys.stdin)["kameraer"]))')
forvent "status: PC'ens kameraer til admins valg" "$KAMERAER" \
    "$LENOVO-if00-video-index0|video8|00|MJPEG 1920x1080|graa;$LENOVO-if02-video-index0|video9|02|MJPEG 1920x1080|farve"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "18b. Admin har valgt et bestemt kamera på PC'en — det bruges (også midt i en udsendelse)"
modtager "$TMP/modtaget14.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
indeholder "først det automatiske valg" "$(args)" "-i $TMP/video9"
python3 - "$TMP/svar.json" "$LENOVO-if00-video-index0" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1])); d['kameraEnhed'] = sys.argv[2]; json.dump(d, open(sys.argv[1], 'w'))
EOF
vent_paa 15 sh -c "tail -n 1 '$TMP/ffmpeg.log.args' | grep -q -- '-i $TMP/video8 '" || true
indeholder "admins valg vinder (genstartet på den valgte enhed)" "$(args)" "-i $TMP/video8"
indeholder "valget i loggen" "$(cat "$TMP/stream.log")" "valgt i admin ($LENOVO-if00-video-index0)"
python3 - "$TMP/svar.json" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1])); d['kameraEnhed'] = 'usb-0000_Findes_ikke-if00-video-index0'; json.dump(d, open(sys.argv[1], 'w'))
EOF
vent_paa 15 sh -c "tail -n 1 '$TMP/ffmpeg.log.args' | grep -q -- '-i $TMP/video9 '" || true
indeholder "et valgt kamera, der ikke findes: PC'en vælger selv" "$(args)" "-i $TMP/video9"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null
rm -rf "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9"

# ── Mørk hal: når PC'en starter, er lyset i hallen ofte slukket ──
lenovo() { # IR-nodens formatfil|-  farvenodens formatfil|-  — video8 (if00) og video9 (if02), samme navn
    rm -f "$TMP/formater"* "$TMP/by-id/"* "$TMP/ffmpeg.log.proever" "$TMP/video8."* "$TMP/video9."*
    : > "$TMP/video8"; : > "$TMP/video9"
    mkdir -p "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9"
    echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video8/name"
    echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video9/name"
    ln -s "$TMP/video8" "$TMP/by-id/$LENOVO-if00-video-index0"
    ln -s "$TMP/video9" "$TMP/by-id/$LENOVO-if02-video-index0"
    cat > "$TMP/formater" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
		Size: Discrete 640x360
			Interval: Discrete 0.033s (30.000 fps)
EOF
}
billeder() { sidste_status | python3 -c 'import json,sys; print(";".join("=".join((k["node"], str(k["billede"]))) for k in json.load(sys.stdin)["kameraer"]))' 2>/dev/null; }

echo "18c. Mørk hal: begge prøvebilleder sorte → uafgjort, formaterne afgør (ikke lysstyrken)"
lenovo
# IR-noden kan kun YUYV 640x360; billedet MJPEG 1920x1080 — men står efter IR'en
cat > "$TMP/formater.video8" <<'EOF'
	[0]: 'YUYV' (YUYV 4:2:2)
		Size: Discrete 640x360
			Interval: Discrete 0.033s (30.000 fps)
EOF
: > "$TMP/video8.moerk"; : > "$TMP/video9.moerk"
modtager "$TMP/modtaget15.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"kameraValg\": \"uafgjort\"'" || true
indeholder "billedet sendes (MJPEG 1920x1080 slår YUYV 640x360)" "$(args)" "-i $TMP/video9"
forvent "IR-enheden bruges aldrig" "$(grep -c "$TMP/video8" "$TMP/ffmpeg.log.args")" "0"
forvent "status: valget er uafgjort" "$(sidste_status | felt kameraValg)" "uafgjort"
forvent "status: begge for mørke" "$(billeder)" "video8=moerk;video9=moerk"
indeholder "for mørkt i loggen" "$(cat "$TMP/stream.log")" "video9: prøvebillede for mørkt til at afgøre det"
indeholder "uafgjort i loggen" "$(cat "$TMP/stream.log")" "kameravalget er uafgjort"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "18d. Mørk hal: farvekameraet sort, IR-kameraet lyst og gråt (eget IR-lys) → IR'en vinder IKKE"
lenovo
: > "$TMP/video8.ir"; : > "$TMP/video9.moerk"
modtager "$TMP/modtaget16.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
indeholder "billedet sendes" "$(args)" "-i $TMP/video9"
forvent "IR-enheden bruges aldrig" "$(grep -c "$TMP/video8" "$TMP/ffmpeg.log.args")" "0"
forvent "status: prøven afgjorde det" "$(sidste_status | felt kameraValg)" "proeve"
forvent "status: IR gråt, billedet for mørkt" "$(billeder)" "video8=graa;video9=moerk"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "18e. Lyset tændes, mens PC'en står ledig → prøven tages igen, farvekameraet vælges"
lenovo
: > "$TMP/video8.moerk"; : > "$TMP/video9.moerk"
svar "$INGEN_SVAR"
start_stream BT_PROEVE_MOERK=2
vent_paa 10 grep -q "kameravalget er uafgjort" "$TMP/stream.log" || true
indeholder "i mørke: uafgjort, interfacet vælger" "$(cat "$TMP/stream.log")" "kamera: Lenovo 500 RGB Camera: Lenovo 5 ($TMP/video8)"
rm -f "$TMP/video8.moerk" "$TMP/video9.moerk"; : > "$TMP/video8.ir"
vent_paa 15 grep -q "kamera: Lenovo 500 RGB Camera: Lenovo 5 ($TMP/video9)" "$TMP/stream.log" || true
indeholder "lyst: farvekameraet vælges, mens PC'en er ledig" "$(cat "$TMP/stream.log")" "kamera: Lenovo 500 RGB Camera: Lenovo 5 ($TMP/video9)"
indeholder "afgjort i loggen" "$(cat "$TMP/stream.log")" "kameravalget er afgjort af prøvebilledet"
forvent "intet sendt imens" "$(antal_start)" "0"
modtager "$TMP/modtaget17.flv"
SEND_VIDEO "$VIDEO_1080"
vent_sender
indeholder "kampen sendes fra farvekameraet" "$(args)" "-i $TMP/video9"
forvent "status: prøven afgjorde det" "$(sidste_status | felt kameraValg)" "proeve"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "18f. Prøven tages igen før start — og aldrig midt i en udsendelse"
lenovo
: > "$TMP/video8.moerk"; : > "$TMP/video9.moerk"
svar "$INGEN_SVAR"
start_stream BT_PROEVE_MOERK=999 BT_PROEVE_START=0
vent_paa 10 grep -q "kameravalget er uafgjort" "$TMP/stream.log" || true
rm -f "$TMP/video8.moerk" "$TMP/video9.moerk"; : > "$TMP/video8.ir"
sleep 3
forvent "ledig: ingen ny prøve før tid" "$(grep -c "video9: prøvebillede i farver" "$TMP/stream.log")" "0"
modtager "$TMP/modtaget18.flv"
SEND_VIDEO "$VIDEO_1080"
vent_sender
indeholder "ved start: nyt prøvebillede i farver" "$(cat "$TMP/stream.log")" "video9: prøvebillede i farver"
indeholder "startet på farvekameraet" "$(args)" "-i $TMP/video9"
forvent "aldrig på IR'en" "$(grep -c "$TMP/video8" "$TMP/ffmpeg.log.args")" "0"
PROEVER=$(wc -l < "$TMP/ffmpeg.log.proever")
: > "$TMP/video9.moerk"   # lyset slukkes midt i kampen
sleep 4
forvent "ingen prøver, mens der sendes" "$(wc -l < "$TMP/ffmpeg.log.proever")" "$PROEVER"
forvent "ingen genstart midt i udsendelsen" "$(antal_start)" "1"
forvent "stadig farvekameraet" "$(sidste_status | felt kameraNode)" "video9 · interface 02"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null
rm -rf "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9" "$TMP/video8."* "$TMP/video9."*

echo "18g. (badminton-tv2) kun IR-noden har et by-id-link — farvenoden findes alligevel"
# Lenovo 500 FHD på Debian 13 (2026-11-14): udev laver kun links uden interface-
# nummer, og de to UVC-interfaces giver samme linknavn — kun IR-nodens overlevede.
# 2026.11.5 fandt slet intet kamera. Hver UVC-node har desuden en metadata-node
rm -f "$TMP/formater"* "$TMP/by-id/"* "$TMP/ffmpeg.log.proever"
USB="$TMP/sys/devices/usb2/2-2"
mkdir -p "$USB/2-2:1.0" "$USB/2-2:1.2"
echo 00 > "$USB/2-2:1.0/bInterfaceNumber"; echo "Lenovo 500 RGB Camera" > "$USB/2-2:1.0/interface"
echo 02 > "$USB/2-2:1.2/bInterfaceNumber"; echo "Lenovo 500 IR Camera" > "$USB/2-2:1.2/interface"
for n in 20 21 22 23; do
    : > "$TMP/video$n"
    mkdir -p "$TMP/sys/class/video4linux/video$n"
    echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video$n/name"
    echo $(( n % 2 )) > "$TMP/sys/class/video4linux/video$n/index"
    ln -s "$USB/2-2:1.$(( n < 22 ? 0 : 2 ))" "$TMP/sys/class/video4linux/video$n/device"
    if [ $(( n % 2 )) = 0 ]; then caps="0x04200001"; type="Video Capture"; else caps="0x04a00000"; type="Metadata Capture"; fi
    printf 'Driver Info:\n\tDriver name      : uvcvideo\n\tCard type        : Lenovo 500 RGB Camera: Lenovo 5\n\tBus info         : usb-0000:00:14.0-2\n\tDriver version   : 6.12.48\n\tCapabilities     : 0x84a00001\n\tDevice Caps      : %s\n\t\t%s\n' \
        "$caps" "$type" > "$TMP/formater.video$n.info"
done
ln -s "$TMP/video22" "$TMP/by-id/$LENOVO-video-index0"
cat > "$TMP/formater" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
EOF
FARVE_ID="usb-0000:00:14.0-2-if00-video-index0"
modtager "$TMP/modtaget21.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'video20 · interface 00'" || true
indeholder "farvenoden uden link sendes" "$(args)" "-i $TMP/video20"
forvent "IR-noden bruges aldrig" "$(grep -c "$TMP/video22" "$TMP/ffmpeg.log.args")" "0"
indeholder "IR-noden fravalgt på navnet" "$(cat "$TMP/stream.log")" "video22: springes over — infrarødt kamera"
forvent "metadata-noderne spørges aldrig om formater" "$(grep -cE 'video2[13]' "$TMP/formater.kald")" "0"
forvent "… og optages aldrig" "$(cat "$TMP/ffmpeg.log.proever" 2>/dev/null | grep -cE "video2[13]")" "0"
indeholder "videonoderne i loggen" "$(cat "$TMP/stream.log")" "video20 [billeder, if00, usb-0000:00:14.0-2, intet by-id-link]"
indeholder "metadata-noden i loggen" "$(cat "$TMP/stream.log")" "video21 [metadata"
forvent "status: noden, der sender" "$(sidste_status | felt kameraNode)" "video20 · interface 00"
KAMERAER=$(sidste_status | python3 -c 'import json,sys; print(";".join("|".join(str(k[f]) for f in ("id", "node", "interface")) for k in json.load(sys.stdin)["kameraer"]))')
forvent "status: begge kameranoder til admins valg (id: USB-port + interface, ikke det delte link), ingen metadata" "$KAMERAER" \
    "$FARVE_ID|video20|00;usb-0000:00:14.0-2-if02-video-index0|video22|02"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "18h. Admin vælger farvenoden uden link (USB-port + interface) — og linket peger nu på den"
rm -f "$TMP/by-id/"*
ln -s "$TMP/video20" "$TMP/by-id/$LENOVO-video-index0"   # næste opstart: linket peger på farvenoden
modtager "$TMP/modtaget22.flv"
SEND_VIDEO "$VIDEO_1080"
python3 - "$TMP/svar.json" "$FARVE_ID" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1])); d['kameraEnhed'] = sys.argv[2]; json.dump(d, open(sys.argv[1], 'w'))
EOF
start_stream
vent_sender
indeholder "admins valg bruges" "$(args)" "-i $TMP/video20"
forvent "status: valgt i admin" "$(sidste_status | felt kameraValg)" "admin"
KAMERAER=$(sidste_status | python3 -c 'import json,sys; print(";".join("|".join(str(k[f]) for f in ("id", "node")) for k in json.load(sys.stdin)["kameraer"]))')
forvent "id'et er det samme, uanset hvor linket peger" "$KAMERAER" \
    "$FARVE_ID|video20;usb-0000:00:14.0-2-if02-video-index0|video22"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null
for n in 20 21 22 23; do rm -rf "$TMP/sys/class/video4linux/video$n" "$TMP/video$n"; done
rm -rf "$TMP/sys/devices/usb2" "$TMP/by-id/"*

echo "18. Kun et infrarødt kamera (GREY) → intet kamera, intet sendes"
rm -f "$TMP/formater"* "$TMP/by-id/"*
: > "$TMP/video7"
ln -s "$TMP/video7" "$TMP/by-id/usb-046d_Logitech_BRIO_ABCDEF12-if03-video-index0"
cat > "$TMP/formater.video7" <<'EOF'
	[0]: 'GREY' (8-bit Greyscale)
		Size: Discrete 340x340
			Interval: Discrete 0.033s (30.000 fps)
EOF
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_paa 10 sh -c "[ -s '$TMP/status.jsonl' ]" || true
vent_paa 5 sh -c "grep -q 'springes over' '$TMP/stream.log'" || true
forvent "status: intet kamera" "$(sidste_status | felt kamera)" ""
forvent "ffmpeg startes ikke" "$(antal_start)" "0"
indeholder "fravalget i loggen" "$(cat "$TMP/stream.log")" "kun GREY"
indeholder "loggen siger intet USB-kamera" "$(cat "$TMP/stream.log")" "intet USB-kamera"
forvent "ikke 'sat i igen (None)'" "$(grep -c 'sat i igen (None)' "$TMP/stream.log")" "0"
stop_stream

echo "19. Brio i svagt lys: auto-prioritet slås fra, og PC'en melder den faktiske billedhastighed"
# Kameraet leverer kun 15 billeder i sekundet (exposure auto priority i svagt
# lys), og kernen kender ikke det nye navn exposure_dynamic_framerate
rm -f "$TMP/formater"* "$TMP/by-id/"*
: > "$TMP/video10"
ln -s "$TMP/video10" "$TMP/by-id/usb-046d_Logitech_BRIO_ABCD1234-video-index0"
cat > "$TMP/formater" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
EOF
echo exposure_dynamic_framerate > "$TMP/formater.mangler"
echo 15 > "$TMP/video10.fps"
modtager "$TMP/modtaget19.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"billedhastighed\": [0-9]'" || true
STYR=$(cat "$TMP/formater.styr" 2>/dev/null)
indeholder "auto-prioritet slået fra" "$STYR" "video10 exposure_auto_priority=0"
indeholder "også det nye kontrolnavn forsøgt" "$STYR" "video10 exposure_dynamic_framerate=0"
indeholder "50 Hz som før" "$STYR" "video10 power_line_frequency=1"
forvent "den manglende kontrol stopper ikke streamen" "$(sidste_status | felt sender)" "True"
forvent "ingen fejl til admin" "$(sidste_status | felt fejl)" ""
FPS=$(sidste_status | felt billedhastighed)
forvent "status: faktisk ca. 15 billeder/s (bedt om 30) — fik $FPS" \
    "$(awk -v v="${FPS:-0}" 'BEGIN { print (v >= 13 && v <= 16.5 ? "ja" : "nej") }')" "ja"
forvent "status: stadig bedt om 1080p med 30" "$(sidste_status | felt format)" "1920x1080@30"
stop_stream
kill "$MODTAGER_PID" 2>/dev/null

echo "19b. Samme kamera i godt lys (som C920'eren) → de fulde 30 billeder/s"
rm -f "$TMP/video10.fps" "$TMP/formater.mangler"
modtager "$TMP/modtaget20.flv"
SEND_VIDEO "$VIDEO_1080"
start_stream
vent_sender
vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"billedhastighed\": [0-9]'" || true
FPS=$(sidste_status | felt billedhastighed)
forvent "status: faktisk ca. 30 billeder/s — fik $FPS" \
    "$(awk -v v="${FPS:-0}" 'BEGIN { print (v >= 27 && v <= 32 ? "ja" : "nej") }')" "ja"
stop_stream
vent_paa 5 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": false'" || true
kill "$MODTAGER_PID" 2>/dev/null
rm -f "$TMP/video10" "$TMP/by-id/"*

echo "20. Kameravisning på TV'et: kameraets navn og USB-id meldes, ingen prøvebilleder imens"
# Lenovo 500 som i 18a (IR'en og billedet hedder det samme): prøvebillederne
# tages igen hvert sekund (BT_PROEVE_GYLDIG=1) — undtagen mens browseren har kameraet
rm -f "$TMP/formater"* "$TMP/by-id/"* "$TMP/ffmpeg.log.proever"
: > "$TMP/video8"; : > "$TMP/video9"; : > "$TMP/video8.ir"
ln -s "$TMP/video8" "$TMP/by-id/$LENOVO-if00-video-index0"
ln -s "$TMP/video9" "$TMP/by-id/$LENOVO-if02-video-index0"
mkdir -p "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9" "$TMP/sys/devices/usb2/2-1/2-1:1.2"
echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video8/name"
echo "Lenovo 500 RGB Camera: Lenovo 5" > "$TMP/sys/class/video4linux/video9/name"
echo 17ef > "$TMP/sys/devices/usb2/2-1/idVendor"
echo 4831 > "$TMP/sys/devices/usb2/2-1/idProduct"
ln -sfn "$TMP/sys/devices/usb2/2-1/2-1:1.2" "$TMP/sys/class/video4linux/video9/device"
cat > "$TMP/formater" <<'EOF'
	[0]: 'MJPG' (Motion-JPEG, compressed)
		Size: Discrete 1920x1080
			Interval: Discrete 0.033s (30.000 fps)
EOF
proever() { if [ -e "$TMP/ffmpeg.log.proever" ]; then wc -l < "$TMP/ffmpeg.log.proever" | tr -d ' '; else echo 0; fi; }
svar "$INGEN_SVAR"
start_stream BT_PROEVE_GYLDIG=1
vent_paa 15 sh -c "[ \$(cat '$TMP/ffmpeg.log.proever' 2>/dev/null | wc -l) -ge 2 ]" || true
vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"kameraUsb\": \"17ef:4831\"'" || true
forvent "status: browseren må vise kameraet" "$(sidste_status | felt kameraVisning)" "True"
forvent "status: kameraets navn fra kernen" "$(sidste_status | felt kameraKort)" "Lenovo 500 RGB Camera: Lenovo 5"
forvent "status: USB-id'et (som Chromium viser det)" "$(sidste_status | felt kameraUsb)" "17ef:4831"
svar '{"kamera":true,"bane":3,"send":false,"grund":"ingen-kamp","kameraVisning":true}'
vent_paa 10 grep -q "kameraet vises på TV'et" "$TMP/stream.log" || true
indeholder "visningen i loggen" "$(cat "$TMP/stream.log")" "kameraet vises på TV'et — ingen prøvebilleder imens"
sleep 1
FOER=$(proever)
sleep 4
forvent "ingen prøvebilleder, mens kameraet vises" "$(proever)" "$FOER"
forvent "ffmpeg startes ikke" "$(antal_start)" "0"
svar "$INGEN_SVAR"
vent_paa 10 grep -q "kameravisningen på TV'et er slut" "$TMP/stream.log" || true
vent_paa 10 sh -c "[ \$(cat '$TMP/ffmpeg.log.proever' 2>/dev/null | wc -l) -gt $FOER ]" || true
forvent "prøvebillederne tages igen bagefter" "$([ "$(proever)" -gt "$FOER" ] && echo ja || echo nej)" "ja"
stop_stream
rm -rf "$TMP/sys/class/video4linux/video8" "$TMP/sys/class/video4linux/video9" "$TMP/video8"* "$TMP/video9"* "$TMP/by-id/"*

echo "21. Netværkskamera: adresser, skjult kode og mDNS-svaret (uden net)"
UD=$(python3 - "$STREAM" <<'EOF'
import importlib.machinery, importlib.util, struct, sys
l = importlib.machinery.SourceFileLoader('stream', sys.argv[1])
m = importlib.util.module_from_spec(importlib.util.spec_from_loader('stream', l)); l.exec_module(m)
net = m.rens_net({'vaert': '192.168.1.50', 'bruger': 'tv', 'kode': 'hemm@lig kode'})
a = m.net_adresser(net, {'bredde': 1280, 'hoejde': 720, 'billeder': 30})
print('axis1', a[0]); print('axis2', a[1]); print('axis3', a[2])
print('rtsp', m.net_adresser(m.rens_net({'vaert': 'rtsp://10.0.0.7:554/Streaming/Channels/101', 'bruger': 'admin', 'kode': 'x'}))[0])
print('skjult', m.skjul_kode('rtsp://tv:hemm%40lig%20kode@192.168.1.50/x: 401 Unauthorized (hemm@lig kode)', net))
print('ugyldig', m.rens_net({'vaert': '1.2.3.4; rm -rf /'}), m.rens_net({'vaert': 'rtsp://a:b@1.2.3.4/'}), m.rens_net('x'))
print('uden-bruger', m.rens_net({'vaert': '1.2.3.4', 'kode': 'x'}))
# Et mDNS-svar med DNS-komprimering (som kameraerne sender): PTR → SRV → A
def navn(n): return b''.join(bytes([len(d)]) + d.encode() for d in n.split('.')) + b'\0'
tj = navn('_axis-video._tcp.local')
hoved = struct.pack('>HHHHHH', 0, 0x8400, 0, 1, 0, 2)
inst = bytes([len('AXIS P1455-LE - ACCC8E0F1234')]) + b'AXIS P1455-LE - ACCC8E0F1234' + b'\xc0\x0c'
ptr = tj + struct.pack('>HHIH', 12, 1, 120, len(inst)) + inst
inst_peger = 12 + len(tj) + 10           # instansnavnet i PTR-posten
vaert = bytes([len('axis-accc8e0f1234')]) + b'axis-accc8e0f1234' + b'\x05local\x00'
srv_rd = struct.pack('>HHH', 0, 0, 80) + vaert
srv = struct.pack('>H', 0xC000 | inst_peger) + struct.pack('>HHIH', 33, 0x8001, 120, len(srv_rd)) + srv_rd
vaert_peger = 12 + len(ptr) + 2 + 10 + 6
a_ = struct.pack('>H', 0xC000 | vaert_peger) + struct.pack('>HHIH', 1, 0x8001, 120, 4) + bytes([192, 168, 1, 61])
print('mdns', m.axis_fra_svar(hoved + ptr + srv + a_, '10.9.9.9'))
print('mdns-uden-a', m.axis_fra_svar(hoved[:10] + struct.pack('>H', 0) + ptr, '192.168.1.62'))
print('model', m.axis_model('AXIS P1455-LE - ACCC8E0F1234'), m.axis_model('Kamera'))
print('ødelagt', m.axis_fra_svar(b'\x00\x01', '1.1.1.1'), m.axis_fra_svar(hoved + b'\xc0\x0c', '1.1.1.1'))
f = dict(m.net_sendeformat({'bredde': 1920, 'hoejde': 1080, 'billeder': 25, 'codec': 'h264'},
    m.rens_video({'bredde': 1280, 'hoejde': 720, 'billeder': 30}), 'rtsp://x'))
print('format', f['kamera'], f['ud'], f['billeder'])
f = dict(m.net_sendeformat({'bredde': 1280, 'hoejde': 960, 'billeder': None, 'codec': 'h264'},
    m.rens_video({'bredde': 1920, 'hoejde': 1080, 'billeder': 50}), 'rtsp://x'))
print('format2', f['kamera'], f['ud'], f['billeder'])
print('forklar', m.forklar(['[rtsp @ 0x1] method DESCRIBE failed: 401 Unauthorized'], input_='rtsp', vaert='10.0.0.7'))
print('forklar-yt', m.forklar(['[rtmp @ 0x2] Connection refused'], input_='rtsp', vaert='10.0.0.7'))
EOF
)
indeholder "AXIS: VAPIX-adressen med valgt opløsning, koden URL-kodet" "$UD" \
    "axis1 rtsp://tv:hemm%40lig%20kode@192.168.1.50/axis-media/media.amp?videocodec=h264&resolution=1280x720&fps=30"
indeholder "… ellers kameraets standard i H.264" "$UD" "axis2 rtsp://tv:hemm%40lig%20kode@192.168.1.50/axis-media/media.amp?videocodec=h264"
indeholder "… og til sidst uden parametre" "$UD" "axis3 rtsp://tv:hemm%40lig%20kode@192.168.1.50/axis-media/media.amp"
indeholder "andre mærker: den fulde adresse med bruger" "$UD" "rtsp rtsp://admin:x@10.0.0.7:554/Streaming/Channels/101"
indeholder "koden skjult i adressen og i teksten" "$UD" "skjult rtsp://tv:<kode>@192.168.1.50/x: 401 Unauthorized (<kode>)"
indeholder "ugyldige adresser afvises" "$UD" "ugyldig None None None"
indeholder "ingen kode uden bruger" "$UD" "uden-bruger {'vaert': '1.2.3.4', 'bruger': '', 'kode': ''}"
indeholder "mDNS: navn og IP fra A-posten (komprimerede navne)" "$UD" \
    "mdns [{'navn': 'AXIS P1455-LE - ACCC8E0F1234', 'vaert': '192.168.1.61'}]"
indeholder "mDNS uden A-post: den, der svarede" "$UD" "mdns-uden-a [{'navn': 'AXIS P1455-LE - ACCC8E0F1234', 'vaert': '192.168.1.62'}]"
indeholder "modellen uden MAC-adressen (andre navne som de er)" "$UD" "model AXIS P1455-LE Kamera"
indeholder "et ødelagt svar giver ingen kameraer" "$UD" "ødelagt [] []"
indeholder "1080p@25 fra kameraet, 720p@30 valgt → skaleret, 25 billeder" "$UD" "format (1920, 1080) (1280, 720) 25"
indeholder "4:3-kamera under det valgte: sendes som det er" "$UD" "format2 (1280, 960) (1280, 960) 50"
indeholder "kameraets 401 i ord" "$UD" "forklar Netværkskameraet afviste brugernavnet eller adgangskoden"
indeholder "YouTube-fejlen er stadig YouTube's" "$UD" "forklar-yt YouTube afviste forbindelsen"

# ── 22–25: et rigtigt RTSP-kamera (mediamtx) — kun når mediamtx findes ──
#   docker run --rm -v "$PWD/kiosk:/src" -v <mappe med mediamtx>:/opt/mediamtx debian:trixie bash /src/test/test-stream.sh
MEDIAMTX=${MEDIAMTX:-/opt/mediamtx/mediamtx}
if [ ! -x "$MEDIAMTX" ]; then
    echo "22.–25. Netværkskamera mod mediamtx: sprunget over (mediamtx findes ikke i $MEDIAMTX)"
else
    NET_KODE='hemm@lig#kode'   # mediamtx tillader ikke mellemrum
    cat > "$TMP/mediamtx.yml" <<EOF
logLevel: error
rtspAddress: 127.0.0.1:18554
rtpAddress: 127.0.0.1:18000
rtcpAddress: 127.0.0.1:18001
rtmp: no
hls: no
webrtc: no
srt: no
api: no
authMethod: internal
authInternalUsers:
- user: tv
  pass: "$NET_KODE"
  ips: []
  permissions:
  - action: read
    path:
- user: any
  pass:
  ips: ['127.0.0.1']
  permissions:
  - action: publish
    path:
paths:
  all_others:
EOF
    "$MEDIAMTX" "$TMP/mediamtx.yml" > "$TMP/mediamtx.log" 2>&1 &
    MEDIAMTX_PID=$!
    sleep 1
    # "AXIS-kameraet": 1080p @ 25 på VAPIX-adressen
    ffmpeg -hide_banner -loglevel error -re -f lavfi -i testsrc2=size=1920x1080:rate=25 -c:v libx264 -preset ultrafast \
        -tune zerolatency -g 25 -pix_fmt yuv420p -f rtsp -rtsp_transport tcp \
        rtsp://127.0.0.1:18554/axis-media/media.amp > "$TMP/kamera.log" 2>&1 &
    KAMERA_PID=$!
    # "Bonjour": svarer på PC'ens forespørgsel med et AXIS-kamera
    cat > "$TMP/mdns.py" <<'EOF'
import socket, struct, sys
def navn(n): return b''.join(bytes([len(d)]) + d.encode() for d in n.split('.')) + b'\0'
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(('127.0.0.1', 0))
open(sys.argv[1], 'w').write(str(s.getsockname()[1]))
while True:
    data, afs = s.recvfrom(2000)
    inst = 'AXIS M1135 - ACCC8E123456._axis-video._tcp.local'
    ptr_rd = navn(inst); srv_rd = struct.pack('>HHH', 0, 0, 80) + navn('axis-accc8e123456.local')
    svar = struct.pack('>HHHHHH', 0, 0x8400, 0, 1, 0, 2)
    svar += navn('_axis-video._tcp.local') + struct.pack('>HHIH', 12, 1, 120, len(ptr_rd)) + ptr_rd
    svar += navn(inst) + struct.pack('>HHIH', 33, 1, 120, len(srv_rd)) + srv_rd
    svar += navn('axis-accc8e123456.local') + struct.pack('>HHIH', 1, 1, 120, 4) + bytes([127, 0, 0, 1])
    s.sendto(svar, afs)
EOF
    python3 "$TMP/mdns.py" "$TMP/mdns.port" &
    MDNS_PID=$!
    vent_paa 5 test -s "$TMP/mdns.port"
    vent_paa 10 sh -c "ffprobe -v error -rtsp_transport tcp 'rtsp://tv:hemm%40lig%23kode@127.0.0.1:18554/axis-media/media.amp' >/dev/null 2>&1" || true
    NET_SVAR() { # bruger kode [vært]
        printf '"netKamera":{"vaert":"%s","bruger":"%s","kode":"%s"}' "${3:-127.0.0.1:18554}" "$1" "$2"
    }
    NET_ENV=(BT_MDNS_ADRESSE=127.0.0.1 BT_MDNS_PORT="$(cat "$TMP/mdns.port")" BT_MDNS_HVERT=3
             BT_NET_PROEV_OK=2 BT_NET_PROEV_FEJL=1 BT_NET_TIMEOUT=2)
    hemmelig_vaek() { # navn — koden må hverken stå i PC'ens log eller i statussen til serveren
        forvent "$1" "$(cat "$TMP/stream.log" "$TMP/status.jsonl" | grep -c -e "$NET_KODE" -e 'hemm%40lig' -e 'hemm@lig' -e 'lig%23kode')" "0"
    }

    echo "22. Forkert adgangskode: fejlen i ord, kameraet fundet på netværket, koden aldrig i loggen"
    svar "{\"kamera\":true,\"send\":false,\"grund\":\"ingen-bane-valgt\",$(NET_SVAR tv forkert-kode)}"
    P0=$(proever)
    start_stream "${NET_ENV[@]}"
    vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'afviste brugernavnet'" || true
    indeholder "status: fejlen til admin" "$(sidste_status | felt fejl)" "Netværkskameraet afviste brugernavnet eller adgangskoden"
    forvent "status: intet kamera" "$(sidste_status | felt kamera)" ""
    forvent "status: bruger et netværkskamera" "$(sidste_status | felt netKamera)" "True"
    forvent "status: browseren kan ikke vise det" "$(sidste_status | felt kameraVisning)" "False"
    vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'ACCC8E123456'" || true
    indeholder "status: AXIS-kameraet fundet med mDNS" "$(sidste_status | felt netKameraer)" \
        "{'navn': 'AXIS M1135 - ACCC8E123456', 'vaert': '127.0.0.1'}"
    forvent "ingen prøvebilleder af USB-kameraer" "$(proever)" "$P0"

    echo "23. Rigtig kode: kameraets model og format til admin"
    svar "{\"kamera\":true,\"send\":false,\"grund\":\"ingen-kamp\",$(NET_SVAR tv "$NET_KODE")}"
    vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'AXIS M1135 (127'" || true
    forvent "status: modellen og adressen" "$(sidste_status | felt kamera)" "AXIS M1135 (127.0.0.1:18554)"
    forvent "status: det, kameraet sender" "$(sidste_status | felt kameraFormater)" "H.264 1920x1080@25 over RTSP"
    forvent "status: ingen fejl" "$(sidste_status | felt fejl)" ""

    echo "24. Kamp på banen: sendes fra netværkskameraet, skaleret til det valgte"
    modtager "$TMP/modtaget-net.flv"
    svar "{\"kamera\":true,\"bane\":3,\"send\":true,\"grund\":\"kamp\",\"url\":\"rtmp://127.0.0.1:$RTMP_PORT/live2\",\"noegle\":\"$NOEGLE\",\"overlay\":true,\"linjer\":[\"A\",\"B\"],\"tavle\":$(TAVLE_JSON 5 3),\"video\":{\"bredde\":1280,\"hoejde\":720,\"billeder\":30,\"kvalitet\":\"normal\"},$(NET_SVAR tv "$NET_KODE")}"
    vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"sender\": true'" || true
    forvent "status: sender" "$(sidste_status | felt sender)" "True"
    forvent "status: fra kameraet" "$(sidste_status | felt kameraInput)" "RTSP H.264 1920x1080"
    forvent "status: det, der sendes (kameraets 25 billeder)" "$(sidste_status | felt format)" "1280x720@25"
    indeholder "ffmpeg læser RTSP over TCP" "$(tail -n 1 "$TMP/ffmpeg.log.args")" "-rtsp_transport tcp"
    sleep 6
    svar "{\"kamera\":true,\"bane\":3,\"send\":false,\"grund\":\"ingen-kamp\",$(NET_SVAR tv "$NET_KODE")}"
    vent_paa 10 sh -c "! kill -0 $MODTAGER_PID 2>/dev/null" || true
    indeholder "modtaget H.264 1280x720" "$(ffprobe -v error -show_entries stream=codec_name,width,height -of compact "$TMP/modtaget-net.flv" 2>&1)" \
        "codec_name=h264|width=1280|height=720"
    forvent "scoreboardet står i billedet" "$(panel_farve "$TMP/modtaget-net.flv")" "mørk"
    hemmelig_vaek "koden står ikke i loggen eller statussen"

    echo "25. Kameraet svarer ikke — og netværkskameraet fjernes igen"
    # En lukket port på et kamera, der findes: afvist med det samme
    svar "{\"kamera\":true,\"send\":false,\"grund\":\"ingen-kamp\",$(NET_SVAR tv "$NET_KODE" 127.0.0.1:18999)}"
    vent_paa 20 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '18999 tager ikke imod'" || true
    indeholder "status: porten afviser" "$(sidste_status | felt fejl)" "Netværkskameraet på 127.0.0.1:18999 tager ikke imod video"
    # En adresse, hvor intet svarer (TEST-NET-1): giver op efter BT_NET_TIMEOUT
    svar "{\"kamera\":true,\"send\":false,\"grund\":\"ingen-kamp\",$(NET_SVAR tv "$NET_KODE" 192.0.2.1)}"
    vent_paa 30 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q 'svarer ikke på 192.0.2.1'" || true
    indeholder "status: svarer ikke, med adressen" "$(sidste_status | felt fejl)" "Netværkskameraet svarer ikke på 192.0.2.1"
    svar "$INGEN_SVAR"
    vent_paa 10 grep -q "netværkskameraet er fjernet — USB-kameraet bruges" "$TMP/stream.log" || true
    indeholder "fjernet: USB-kameraet igen" "$(cat "$TMP/stream.log")" "netværkskameraet er fjernet — USB-kameraet bruges"
    vent_paa 10 sh -c "tail -n 1 '$TMP/status.jsonl' | grep -q '\"netKamera\": false'" || true
    forvent "status: intet netværkskamera" "$(sidste_status | felt netKamera)" "False"
    hemmelig_vaek "koden står stadig ikke i loggen"
    stop_stream
    kill "$KAMERA_PID" "$MEDIAMTX_PID" "$MDNS_PID" 2>/dev/null
fi

echo
if [ "$FEJL" -eq 0 ]; then echo "Alle test bestået"; else echo "$FEJL fejl"; tail -n 30 "$TMP/stream.log"; fi
exit "$FEJL"
