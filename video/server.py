"""video-visning: gør videoer fra en telefon mindre, så de fylder lidt og kan afspilles i alle browsere.

  POST /lav/<id>   filen <id> i arbejdsmappen, og endelsen i X-Endelse  ->  200 {"sekunder": n}, og <id>.mp4 ligger klar
                   422 {"hvorfor": "lang" | "laes"}   503 en anden video er i gang
  GET /health

Arbejdsmappen deles med backenden (config/video.js) og rummer kun videoer, der venter. Videoerne
kommer fra klubbernes medlemmer og kan indeholde hvad som helst. Derfor: én ad gangen, et loft over
tid og hukommelse, intet net, og ffmpeg får at vide, hvilket format den må læse, og åbner aldrig
andre filer. Stedet og telefonen, som står skjult i en video, kommer ikke med over.
"""
import json
import os
import re
import signal
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FORMAT = {"mp4": "mov", "m4v": "mov", "mov": "mov", "3gp": "mov", "webm": "matroska"}
MAPPE = os.environ.get("VIDEO_MAPPE", "/arbejde")
MAKS_SEKUNDER = 5 * 60 + 5      # 5 minutter, og lidt at løbe på
MAKS_SIDE = 1280
LOFT = float(os.environ.get("VIDEO_LOFT", "3600"))
FFMPEG = os.environ.get("VIDEO_FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("VIDEO_FFPROBE", "ffprobe")
HDR = ("arib-std-b67", "smpte2084")
laas = threading.Lock()


class KanIkke(Exception):
    pass


def koer(kommando, slut):
    """-> det, programmet skriver"""
    p = subprocess.Popen(kommando, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    try:
        ud, fejl = p.communicate(timeout=max(0.1, slut - time.monotonic()))
    except subprocess.TimeoutExpired:
        raise KanIkke("laes") from None
    finally:
        if p.poll() is None:
            os.killpg(p.pid, signal.SIGKILL)
            p.communicate()
    if p.returncode != 0:
        print("video-visning:", fejl.decode("utf-8", "replace").strip()[-300:], flush=True)
        raise KanIkke("laes")
    return ud


def laes(fil, slags, slut):
    """-> (sekunder, er den optaget i HDR?, billeder i sekundet)"""
    ud = koer([FFPROBE, "-v", "error", "-protocol_whitelist", "file", "-f", slags, "-select_streams", "v:0",
               "-show_entries", "format=duration:stream=color_transfer,duration,avg_frame_rate", "-of", "json", fil], slut)
    try:
        d = json.loads(ud)
        stroem = d["streams"][0]
        # En webm fra en browser mangler tit længden; så gælder loftet ved omregningen (-t)
        sekunder = float(d["format"].get("duration") or stroem.get("duration") or 0)
        taeller, naevner = (int(x) for x in stroem["avg_frame_rate"].split("/"))
    except (ValueError, KeyError, IndexError):
        raise KanIkke("laes") from None
    return sekunder, stroem.get("color_transfer") in HDR, taeller / naevner if naevner else 0


def filtre(hdr, billeder):
    side = f"trunc(min({MAKS_SIDE},%s)/2)*2"
    # De overflødige billeder ryger først, så der ikke regnes på dem
    f = ["fps=30"] if billeder > 31 else []
    f += [f"scale=w='if(gte(iw,ih),{side % 'iw'},-2)':h='if(gte(iw,ih),-2,{side % 'ih'})'"]
    if hdr:     # ellers bliver farverne grå på en almindelig skærm
        f += ["zscale=t=linear:npl=203", "format=gbrpf32le", "zscale=p=bt709", "tonemap=mobius:desat=0", "zscale=t=bt709:m=bt709:r=tv"]
    return ",".join(f + ["format=yuv420p"])


def lav(navn, endelse):
    """-> videoens længde i sekunder. Resultatet ligger som <navn>.mp4"""
    slut = time.monotonic() + LOFT
    # Navnet tages fra mappen selv, aldrig fra kaldet: så kan der kun røres ved en video, der ligger der
    navn = next((f for f in os.listdir(MAPPE) if f == navn), None)
    if navn is None:
        raise KanIkke("laes")
    kilde, ny, faerdig = (os.path.join(MAPPE, navn + e) for e in ("", ".ny", ".mp4"))
    if os.path.exists(faerdig):     # backenden blev genstartet imens
        return round(laes(faerdig, "mov", slut)[0])
    sekunder, hdr, billeder = laes(kilde, FORMAT[endelse], slut)
    if sekunder > MAKS_SEKUNDER:
        raise KanIkke("lang")
    try:
        koer([FFMPEG, "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-threads", "2", "-f", FORMAT[endelse], "-i", kilde,
              "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1", "-dn", "-sn", "-t", str(MAKS_SEKUNDER),
              "-vf", filtre(hdr, billeder), "-fpsmax", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "25", "-maxrate", "2500k", "-bufsize", "5000k",
              "-profile:v", "high", "-threads", "2", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", "-f", "mp4", ny], slut)
        sekunder = round(laes(ny, "mov", slut)[0])
        os.replace(ny, faerdig)
    finally:
        if os.path.exists(ny):
            os.unlink(ny)
    return sekunder


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def svar(self, status, krop=None):
        data = json.dumps(krop or {}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.svar(200 if self.path == "/health" else 404)

    def do_POST(self):
        self.close_connection = True
        m = re.fullmatch(r"/lav/([a-f0-9]{32})", self.path)
        endelse = self.headers.get("X-Endelse")
        if not m or endelse not in FORMAT:
            return self.svar(400)
        if not laas.acquire(blocking=False):
            return self.svar(503)
        start = time.monotonic()
        try:
            status, krop = 200, {"sekunder": lav(m.group(1), endelse)}
        except KanIkke as e:
            status, krop = 422, {"hvorfor": str(e)}
        finally:
            laas.release()
        print(f"video-visning: {endelse}, {time.monotonic() - start:.0f} s: {krop}", flush=True)
        return self.svar(status, krop)

    def log_message(self, *_):
        pass


def main():
    # Proces 1 dør ikke af SIGTERM af sig selv, og en video, der er i gang, laves bare om
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    signal.signal(signal.SIGINT, lambda *_: os._exit(0))
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8000"))), Handler).serve_forever()


if __name__ == "__main__":
    main()
