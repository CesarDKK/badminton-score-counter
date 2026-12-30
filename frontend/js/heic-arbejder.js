// Laver et iPhone-billede (HEIC) om til rå pixels. Kører for sig selv (Worker), så siden ikke
// fryser imens. Bruges kun, når browseren ikke selv kan vise HEIC (js/fil-visning.js).
/* global importScripts, libheif */
importScripts('/vendor/libheif/libheif.js');
self.onmessage = async (e) => {
    try {
        const heif = await libheif();
        const billede = new heif.HeifDecoder().decode(new Uint8Array(e.data))[0];
        if (!billede) throw new Error('Intet billede');
        const b = billede.get_width(), h = billede.get_height();
        if (b * h > 60e6) throw new Error('For stort');
        const ud = await new Promise((ok, nej) => billede.display({ data: new Uint8ClampedArray(b * h * 4), width: b, height: h }, (x) => (x ? ok(x) : nej(new Error('Kunne ikke læses')))));
        self.postMessage({ b, h, data: ud.data.buffer }, [ud.data.buffer]);
    } catch (x) { self.postMessage({ fejl: String(x && x.message) }); }
};
