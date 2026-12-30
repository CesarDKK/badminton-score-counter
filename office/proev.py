"""CI: laver et rigtigt dokument, regneark og præsentation om med LibreOffice i imaget."""
import io
import zipfile

import server

NS = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
      'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"')
KROP = {
    "odt": ("text", "<text:p>Referat æøå</text:p>"),
    "ods": ("spreadsheet", '<table:table table:name="Budget"><table:table-row><table:table-cell office:value-type="string"><text:p>Kontingent</text:p></table:table-cell></table:table-row></table:table>'),
    "odp": ("presentation", '<draw:page draw:name="1" draw:master-page-name="x"/>'),
}
for endelse, (slags, indhold) in KROP.items():
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        mime = f"application/vnd.oasis.opendocument.{slags}"
        z.writestr("mimetype", mime)
        z.writestr("META-INF/manifest.xml", '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">'
                   f'<manifest:file-entry manifest:full-path="/" manifest:media-type="{mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>')
        z.writestr("content.xml", f'<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS} office:version="1.2"><office:body><office:{slags}>{indhold}</office:{slags}></office:body></office:document-content>')
    pdf = server.lav_pdf(b.getvalue(), endelse)
    assert pdf.startswith(b"%PDF-"), endelse
    print(endelse, "->", len(pdf), "byte PDF")
