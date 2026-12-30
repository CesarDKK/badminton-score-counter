"""office-visning: laver Word, Excel og PowerPoint om til PDF med LibreOffice.

  POST /pdf   filen som krop, og endelsen i X-Endelse  ->  200 med PDF'en
              422 filen kan ikke laves om (ødelagt, med adgangskode, for stor eller for langsom)
              503 en anden fil er i gang
  GET /health

Filerne kommer fra klubbernes medlemmer og kan indeholde hvad som helst. Derfor: én ad gangen,
en ny tom mappe og profil hver gang, et loft over tid og hukommelse, og intet net. Filens
navn sendes ikke med og står aldrig i loggen.
"""
import glob
import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FILTER = {"doc": "writer", "docx": "writer", "odt": "writer", "xls": "calc", "xlsx": "calc", "ods": "calc",
          "ppt": "impress", "pptx": "impress", "odp": "impress"}
MAKS_FIL = 25 * 1024 * 1024
MAKS_PDF = 40 * 1024 * 1024
MAKS_SIDE = 8000          # punkter; et ark, der bliver større på én side, deles i almindelige sider
SEKUNDER = float(os.environ.get("OFFICE_SEKUNDER", "45"))
VENT = float(os.environ.get("OFFICE_VENT", "20"))
SOFFICE = os.environ.get("OFFICE_PROGRAM", "soffice")
laas = threading.Lock()


class KanIkke(Exception):
    pass


def koer(mappe, endelse, tilvalg, slut):
    """Én omgang LibreOffice -> stien til PDF'en"""
    ud = os.path.join(mappe, "ud")
    shutil.rmtree(ud, ignore_errors=True)
    p = subprocess.Popen(
        [SOFFICE, "--headless", "--norestore", "--nolockcheck", f"-env:UserInstallation=file://{mappe}/profil",
         "--convert-to", f"pdf:{FILTER[endelse]}_pdf_Export{tilvalg}", "--outdir", ud, os.path.join(mappe, f"fil.{endelse}")],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env={"PATH": os.environ.get("PATH", ""), "HOME": mappe, "TMPDIR": mappe, "LANG": "C.UTF-8"}, start_new_session=True)
    try:
        p.wait(timeout=max(0.1, slut - time.monotonic()))
    except subprocess.TimeoutExpired:
        raise KanIkke("for langsom") from None
    finally:
        # soffice starter flere processer: luk dem alle
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        p.wait()
        for rest in glob.glob("/tmp/OSL_PIPE_*"):   # LibreOffice lægger den uden for mappen
            os.unlink(rest)
    pdf = os.path.join(ud, "fil.pdf")
    if not os.path.isfile(pdf) or os.path.getsize(pdf) == 0:
        raise KanIkke("ingen PDF")
    if os.path.getsize(pdf) > MAKS_PDF:
        raise KanIkke("PDF'en er for stor")
    return pdf


def stoerste_side(data):
    return max((float(t) for m in re.finditer(rb"/MediaBox\s*\[([^\]]*)\]", data) for t in m.group(1).split()), default=0)


def lav_pdf(data, endelse):
    slut = time.monotonic() + SEKUNDER
    mappe = tempfile.mkdtemp(prefix="office-")
    try:
        with open(os.path.join(mappe, f"fil.{endelse}"), "wb") as f:
            f.write(data)
        # Et regneark vises helst helt, som på skærmen, og ikke klippet over i papirsider
        if FILTER[endelse] == "calc":
            with open(koer(mappe, endelse, ':{"SinglePageSheets":{"type":"boolean","value":"true"}}', slut), "rb") as f:
                pdf = f.read()
            if stoerste_side(pdf) <= MAKS_SIDE:
                return pdf
            del pdf
        with open(koer(mappe, endelse, "", slut), "rb") as f:
            return f.read()
    finally:
        shutil.rmtree(mappe, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def svar(self, status, krop=b"", slags="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", slags)
        self.send_header("Content-Length", str(len(krop)))
        self.end_headers()
        self.wfile.write(krop)

    def do_GET(self):
        self.svar(200 if self.path == "/health" else 404)

    def do_POST(self):
        self.close_connection = True
        # Vores egen tekst fra FILTER, aldrig den fra kaldet: den indgår i filens sti
        endelse = next((e for e in FILTER if e == self.headers.get("X-Endelse")), None)
        try:
            laengde = int(self.headers.get("Content-Length", ""))
        except ValueError:
            laengde = 0
        if self.path != "/pdf" or endelse is None or not 0 < laengde <= MAKS_FIL:
            return self.svar(400)
        # Vent på tur, før filen læses ind, så kun én fil ad gangen fylder i hukommelsen
        if not laas.acquire(timeout=VENT):
            return self.svar(503)
        start = time.monotonic()
        try:
            data = self.rfile.read(laengde)
            if len(data) != laengde:
                return self.svar(400)
            pdf, udfald = lav_pdf(data, endelse), "ok"
        except KanIkke as e:
            pdf, udfald = None, str(e)
        finally:
            laas.release()
        print(f"office-visning: {endelse}, {laengde // 1024} KB, {time.monotonic() - start:.1f} s: {udfald}", flush=True)
        return self.svar(200, pdf, "application/pdf") if pdf else self.svar(422)

    def log_message(self, *_):
        pass


def main():
    # Proces 1 dør ikke af SIGTERM af sig selv, og en fil, der er i gang, kan bare laves igen
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    signal.signal(signal.SIGINT, lambda *_: os._exit(0))
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8000"))), Handler).serve_forever()


if __name__ == "__main__":
    main()
