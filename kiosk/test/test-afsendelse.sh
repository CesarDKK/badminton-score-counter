#!/bin/bash
# Test af livestreamens måler (Afsendelse i usr/lib/badminton-tv/stream): ud fra
# ffmpegs -progress-blokke (hvert 2. sekund) logges stilstand, hak og et status
# hvert minut — de linjer, fejlloggen viser under "Livestream og net-vagt".
# Ren Python, ingen ffmpeg:
#
#   bash kiosk/test/test-afsendelse.sh

set -u
cd "$(dirname "$0")/.." || exit 1
STREAM=$PWD/live/config/includes.chroot_after_packages/usr/lib/badminton-tv/stream

python3 - "$STREAM" <<'EOF'
import importlib.machinery
import importlib.util
import sys

loader = importlib.machinery.SourceFileLoader('stream', sys.argv[1])
spec = importlib.util.spec_from_loader('stream', loader)
s = importlib.util.module_from_spec(spec)
loader.exec_module(s)

fejl = 0


def tjek(navn, betingelse, detalje=''):
    global fejl
    if betingelse:
        print(f'  ok    {navn}')
    else:
        print(f'  FEJL  {navn}\n        {detalje}')
        fejl += 1


class Kilde:
    """Falsk ffmpeg: blokke med frame/total_size/drop_frames til en Afsendelse."""

    def __init__(self, fps=30, kbit=6000):
        self.a = s.Afsendelse(fps, kbit)
        self.t = 100.0
        self.frame = 0
        self.bytes = 0
        self.drop = 0
        self.linjer = []
        self.blok()

    def blok(self):
        self.linjer += self.a.blok(self.t, {'frame': str(self.frame), 'total_size': str(self.bytes),
                                            'drop_frames': str(self.drop), 'progress': 'continue'})

    def koer(self, sek, fps, kbit=6000, hver=2.0, tabt=0):
        n = int(round(sek / hver))
        for _ in range(n):
            self.t += hver
            self.frame += int(round(fps * hver))
            self.bytes += int(kbit * 1000 / 8 * hver)
            self.drop += tabt
            self.blok()

    def nye(self):
        ud, self.linjer = self.linjer, []
        return ud


print('Afsendelsens måler')

# 1. Stabil udsendelse: kun status hvert minut
k = Kilde()
k.koer(58, 30)
tjek('stabil: intet logget det første minut', k.nye() == [], k.linjer)
k.koer(4, 30)
st = k.nye()
tjek('stabil: én statuslinje efter et minut', len(st) == 1 and st[0].startswith('status: '), st)
tjek('… med billeder/s og kbit/s', st and '30.0 billeder/s' in st[0] and '6000 kbit/s sendt (valgt 6000)' in st[0], st)
tjek('… og ingen stilstand/hak', st and 'stilstand 0, hak 0, tabte billeder 0' in st[0], st)

# 2. Stilstand: ffmpeg melder intet i 7 s (nettet tager ikke imod)
k = Kilde()
k.koer(20, 30)
k.nye()
k.koer(7, 30, hver=7)
st = k.nye()
tjek('stilstand: logget med varighed', any('afsendelsen stod stille i 7 s' in l for l in st), st)
k.koer(7, 0, hver=7)   # intet billede i 7 s
k.koer(4, 30)
st = k.nye()
tjek('stilstand uden billeder: logget én gang, ikke også som hak',
     len(st) == 1 and 'stod stille i 7 s' in st[0], st)

# 3. Hak: 10 s med 10 billeder/s og tabte billeder, så normalt igen
k = Kilde()
k.koer(20, 30)
k.nye()
k.koer(10, 10, tabt=4)
tjek('hak: intet, mens det står på', k.nye() == [], k.linjer)
k.koer(2, 30)
st = k.nye()
tjek('hak: logget, når det slutter', any(l.startswith('hak i 10 s: ned til 10.0 billeder/s (normalt 30)') for l in st), st)
tjek('… med tabte billeder', any('20 billeder tabt' in l for l in st), st)
k.koer(50, 30)
st = k.nye()
tjek('… og talt i minuttets status', any('hak 1' in l and 'tabte billeder 20' in l for l in st), st)

# 4. Et kamera, der i svagt lys selv leverer 20 billeder/s, hakker ikke
k = Kilde(fps=30)
k.koer(120, 20)
st = k.nye()
tjek('svagt lys (20 af 30): ingen hak', not any(l.startswith('hak') for l in st), st)
tjek('… men status viser 20', any('20.0 billeder/s' in l for l in st), st)
k.koer(6, 5)
k.koer(2, 20)
tjek('… og et fald fra 20 til 5 er et hak', any(l.startswith('hak i 6 s') and '(normalt 20)' in l for l in k.nye()), k.linjer)

# 5. Opvarmningen: lav start tæller ikke
k = Kilde()
k.koer(4, 5)
k.koer(10, 30)
tjek('opvarmning: lav start er ikke et hak', not any(l.startswith('hak') for l in k.nye()), k.linjer)

# 6. Stoppes midt i et hak
k = Kilde()
k.koer(20, 30)
k.koer(6, 3)
k.nye()
st = k.a.slut(k.t + 2)
tjek('stop under hak: logget', len(st) == 1 and 'da udsendelsen stoppede' in st[0], st)
tjek('stop uden hak: intet', s.Afsendelse(30, 6000).slut(1) == [])

# 7. Blokke uden frame= (fx kun progress=end) ignoreres
a = s.Afsendelse(30, 6000)
tjek('blok uden frame: intet', a.blok(1, {'progress': 'end'}) == [] and a.forrige is None)

# 8. Læsetråden: hele -progress-blokke til måleren, frame= stadig til admin
logget = []
s.log = logget.append
ur = [0.0]
s.time.monotonic = lambda: ur[0]


def ffmpeg_ud():
    """10 blokke hvert 2. s med 30 billeder/s — den 8. kommer først efter 8 s."""
    for n in range(10):
        ur[0] += 8 if n == 7 else 2
        yield from (f'frame={n * 60}\n', 'fps=30.0\n', f'total_size={n * 1500000}\n',
                    'drop_frames=0\n', 'speed=1.0x\n', 'progress=continue\n')


class Proc:
    stdout = ffmpeg_ud()


st = s.Stream()
proc = Proc()
st.proc = proc
st._laes_fremdrift(proc, s.Afsendelse(30, 6000))
tjek('læsetråd: billedtal til admin (frame=)', len(st.billedtal) == 6 and st.billedtal[-1][1] == 540,
     list(st.billedtal))
tjek('læsetråd: hele blokken til måleren (stilstanden logget)',
     any('afsendelsen stod stille i 8 s' in l for l in logget), logget)
logget.clear()
proc2 = Proc()
proc2.stdout = ffmpeg_ud()
st._laes_fremdrift(proc2, s.Afsendelse(30, 6000))
tjek('læsetråd: en stoppet ffmpeg (ikke den aktuelle) logger intet', logget == [], logget)

print()
if fejl:
    print(f'{fejl} fejl')
    sys.exit(1)
print('Alle tests bestået')
EOF
