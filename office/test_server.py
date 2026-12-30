"""python -m unittest test_server  (LibreOffice efterlignes af et lille script)"""
import os
import stat
import tempfile
import time
import unittest

import server

FALSK = """#!/bin/sh
while [ $# -gt 0 ]; do case "$1" in --outdir) ud="$2"; shift;; --convert-to) til="$2"; shift;; esac; fil="$1"; shift; done
mkdir -p "$ud"
case "$(cat "$fil")" in
  haenger) sleep 30 ;;
  daarlig) exit 1 ;;
  stort) case "$til" in *SinglePage*) echo '/MediaBox [0 0 600 90000]' ;; *) echo '/MediaBox[0 0 595 842] delt' ;; esac > "$ud/fil.pdf" ;;
  *) echo "/MediaBox [0 0 595 842] $til" > "$ud/fil.pdf" ;;
esac
"""


class Test(unittest.TestCase):
    def setUp(self):
        d = tempfile.mkdtemp()
        server.SOFFICE = os.path.join(d, "soffice")
        with open(server.SOFFICE, "w") as f:
            f.write(FALSK)
        os.chmod(server.SOFFICE, stat.S_IRWXU)
        server.tempfile.tempdir = self.arbejde = tempfile.mkdtemp()

    def tearDown(self):
        self.assertEqual(os.listdir(self.arbejde), [], "intet ligger tilbage")
        server.tempfile.tempdir = None

    def test_filter(self):
        self.assertIn(b"writer_pdf_Export", server.lav_pdf(b"x", "docx"))
        self.assertIn(b"SinglePageSheets", server.lav_pdf(b"x", "xlsx"))

    def test_langt_ark_deles(self):
        self.assertIn(b"delt", server.lav_pdf(b"stort", "xlsx"))

    def test_fejl(self):
        with self.assertRaises(server.KanIkke):
            server.lav_pdf(b"daarlig", "docx")

    def test_loft_over_tiden(self):
        server.SEKUNDER, foer = 0.5, server.SEKUNDER
        try:
            start = time.monotonic()
            with self.assertRaises(server.KanIkke):
                server.lav_pdf(b"haenger", "docx")
            self.assertLess(time.monotonic() - start, 5)
        finally:
            server.SEKUNDER = foer


if __name__ == "__main__":
    unittest.main()
