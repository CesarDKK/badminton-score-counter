"""python -m unittest test_server  (ffmpeg og ffprobe efterlignes af små scripts)"""
import os
import stat
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import server

ID = "a" * 32
# Det første ord i filen er, hvad ffprobe svarer
PROBE = """#!/bin/sh
for fil; do :; done
echo "$@" >> "%(d)s/kald"
case "$(head -c 4 "$fil")" in
  lang) echo '{"streams":[{"avg_frame_rate":"30/1"}],"format":{"duration":"306"}}' ;;
  lyd_) echo '{"streams":[],"format":{"duration":"9"}}' ;;
  hdr_) echo '{"streams":[{"avg_frame_rate":"60/1","color_transfer":"arib-std-b67"}],"format":{"duration":"9.6"}}' ;;
  skid) exit 1 ;;
  *) echo '{"streams":[{"avg_frame_rate":"30000/1001","color_transfer":"bt709"}],"format":{"duration":"9.6"}}' ;;
esac
"""
MPEG = """#!/bin/sh
for ud; do :; done
echo "$@" >> "%(d)s/kald"
grep -q haenger "%(d)s/%(id)s" && { echo halv > "$ud"; sleep 30; }
grep -q daarlig "%(d)s/%(id)s" && { echo halv > "$ud"; exit 1; }
echo mindre > "$ud"
"""


class Test(unittest.TestCase):
    def setUp(self):
        self.d = server.MAPPE = tempfile.mkdtemp()
        for navn, tekst in (("ffprobe", PROBE), ("ffmpeg", MPEG)):
            sti = os.path.join(self.d, navn)
            with open(sti, "w") as f:
                f.write(tekst % {"d": self.d, "id": ID})
            os.chmod(sti, stat.S_IRWXU)
        server.FFPROBE, server.FFMPEG = os.path.join(self.d, "ffprobe"), os.path.join(self.d, "ffmpeg")

    def fil(self, tekst):
        with open(os.path.join(self.d, ID), "w") as f:
            f.write(tekst)

    def kald(self):
        with open(os.path.join(self.d, "kald")) as f:
            return f.read()

    def rester(self):
        return sorted(set(os.listdir(self.d)) - {"ffprobe", "ffmpeg", "kald"})

    def test_laver_mp4(self):
        self.fil("alm.")
        self.assertEqual(server.lav(ID, "mov"), 10)
        self.assertEqual(self.rester(), [ID, ID + ".mp4"])
        k = self.kald()
        for x in ("-protocol_whitelist file", "-f mov -i", "-map_metadata -1", "+faststart"):
            self.assertIn(x, k)
        self.assertNotIn("tonemap", k)
        self.assertNotIn("fps=30", k)
        # Spurgt igen efter en genstart: ikke en gang til
        self.assertEqual(server.lav(ID, "mov"), 10)
        self.assertEqual(self.kald().count("libx264"), 1)

    def test_hdr_og_60_billeder(self):
        self.fil("hdr_")
        server.lav(ID, "webm")
        self.assertIn("-f matroska -i", self.kald())
        self.assertIn("-vf fps=30,scale=", self.kald())
        self.assertIn("tonemap", self.kald())

    def test_kan_ikke(self):
        for tekst, hvorfor in (("lang", "lang"), ("lyd_", "laes"), ("skid", "laes"), ("alm. daarlig", "laes")):
            self.fil(tekst)
            with self.assertRaises(server.KanIkke) as e:
                server.lav(ID, "mp4")
            self.assertEqual(str(e.exception), hvorfor, tekst)
            self.assertEqual(self.rester(), [ID], tekst)

    def test_loft_over_tiden(self):
        self.fil("alm. haenger")
        foer, server.LOFT = server.LOFT, 1
        try:
            start = time.monotonic()
            with self.assertRaises(server.KanIkke):
                server.lav(ID, "mp4")
            self.assertLess(time.monotonic() - start, 5)
            self.assertEqual(self.rester(), [ID])
        finally:
            server.LOFT = foer

    def test_http(self):
        s = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=s.serve_forever, daemon=True).start()

        def post(sti, endelse="mp4"):
            r = urllib.request.Request(f"http://127.0.0.1:{s.server_port}{sti}", method="POST", headers={"X-Endelse": endelse})
            try:
                with urllib.request.urlopen(r) as svar:
                    return svar.status, svar.read()
            except urllib.error.HTTPError as e:
                with e:
                    return e.code, e.read()
        try:
            self.fil("alm.")
            self.assertEqual(post(f"/lav/{ID}"), (200, b'{"sekunder": 10}'))
            self.assertEqual(post("/lav/../../etc/passwd")[0], 400)
            self.assertEqual(post(f"/lav/{ID}", "m3u8")[0], 400)
            self.fil("lang")
            os.unlink(os.path.join(self.d, ID + ".mp4"))
            self.assertEqual(post(f"/lav/{ID}"), (422, b'{"hvorfor": "lang"}'))
            with server.laas:
                self.assertEqual(post(f"/lav/{ID}")[0], 503)
        finally:
            s.shutdown()
            s.server_close()


if __name__ == "__main__":
    unittest.main()
