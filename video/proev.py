"""CI: laver rigtige videoer om med ffmpeg i imaget: en almindelig, en stor i HDR og en, der ligger ned."""
import json
import os
import subprocess

import server

HLG = ("zscale=tin=bt709:min=bt709:pin=bt709:t=arib-std-b67:m=bt2020nc:p=bt2020,format=yuv420p10le", "libx265",
       ["-x265-params", "log-level=none", "-color_trc", "arib-std-b67", "-color_primaries", "bt2020", "-colorspace", "bt2020nc"])
ALM = ("format=yuv420p", "libx264", [])
PROEVER = [("mp4", "640x480", 30, ALM, (640, 480)), ("mov", "1920x1080", 60, HLG, (1280, 720)), ("mov", "1080x1921", 30, ("format=yuv444p", "libx264", []), (720, 1280))]
for nr, (endelse, maal, billeder, (filter_, codec, mere), ventet) in enumerate(PROEVER):
    navn = str(nr) * 32
    fil = os.path.join(server.MAPPE, navn)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=s={maal}:r={billeder}:d=1", "-f", "lavfi", "-i", "sine=d=1",
                    "-vf", filter_, "-c:v", codec, "-preset", "ultrafast", *mere, "-metadata", "location=+55.7+012.5/", "-f", endelse, fil], check=True)
    assert server.lav(navn, endelse) == 1
    ud = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height,pix_fmt,avg_frame_rate:format_tags", "-of", "json", fil + ".mp4"],
                                   check=True, capture_output=True).stdout)
    v, lyd = ud["streams"]
    assert (v["codec_name"], v["pix_fmt"], lyd["codec_name"]) == ("h264", "yuv420p", "aac"), ud
    assert (v["width"], v["height"]) == ventet and v["avg_frame_rate"] == "30/1", ud
    assert "55.7" not in json.dumps(ud), "stedet må ikke følge med"
    print(endelse, maal, "->", v["width"], v["height"], os.path.getsize(fil + ".mp4") // 1024, "KB")
    os.unlink(fil)
    os.unlink(fil + ".mp4")
