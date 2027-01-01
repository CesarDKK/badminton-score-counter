// En zip-fil, der sendes, mens den laves: kun ét stykke af én fil ad gangen er i hukommelsen.
// Filerne pakkes ikke (PDF, Office og billeder er pakket i forvejen), så størrelsen kendes på
// forhånd. Højst 4 GB og 65.000 filer; mere kræver et andet format (zip64).
//
//   const z = zip([{ sti: 'Mappe/fil.pdf', fil: '/hvor/den/ligger', bytes, tid: Date } | { sti, data: Buffer, tid }])
//   z.bytes   hele zip-filens størrelse
//   z.dele()  async iterator med indholdet
const fs = require('fs');
const { crc32 } = require('zlib');

function dosTid(t) {
    const d = new Date(Math.max(new Date(t || Date.now()).getTime(), 315705600000));   // tidligst 1980
    return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

function zip(poster) {
    const alle = poster.map(p => ({ ...p, navn: Buffer.from(p.sti, 'utf8'), bytes: p.data ? p.data.length : p.bytes }));
    const bytes = alle.reduce((n, p) => n + 30 + 46 + 2 * p.navn.length + p.bytes, 22);
    if (bytes > 0xffffffff || alle.length > 0xffff) throw new Error('For stor til en zip-fil');

    const stykker = (p) => (p.data ? [p.data] : fs.createReadStream(p.fil, { highWaterMark: 256 * 1024 }));
    // Det, der er ens i filens eget hoved og i listen til sidst. 0x0800: navnet er UTF-8
    function faelles(p) {
        const b = Buffer.alloc(26), [tid, dato] = dosTid(p.tid);
        b.writeUInt16LE(20, 0); b.writeUInt16LE(0x0800, 2);
        b.writeUInt16LE(tid, 6); b.writeUInt16LE(dato, 8);
        b.writeUInt32LE(p.crc, 10); b.writeUInt32LE(p.bytes, 14); b.writeUInt32LE(p.bytes, 18);
        b.writeUInt16LE(p.navn.length, 22);
        return b;
    }
    async function* dele() {
        let her = 0;
        for (const p of alle) {
            p.crc = 0;
            for await (const s of stykker(p)) p.crc = crc32(s, p.crc);
            p.her = her;
            yield Buffer.concat([Buffer.from('504b0304', 'hex'), faelles(p), p.navn]);
            let sendt = 0;
            for await (const s of stykker(p)) { sendt += s.length; yield s; }
            if (sendt !== p.bytes) throw new Error('Filen har ikke den størrelse, den skulle have');
            her += 30 + p.navn.length + p.bytes;
        }
        const liste = alle.map(p => {
            const slut = Buffer.alloc(14);
            slut.writeUInt32LE(p.her, 10);
            return Buffer.concat([Buffer.from('504b01021400', 'hex'), faelles(p), slut, p.navn]);
        });
        const slut = Buffer.alloc(22);
        slut.write('504b0506', 0, 'hex');
        slut.writeUInt16LE(alle.length, 8); slut.writeUInt16LE(alle.length, 10);
        slut.writeUInt32LE(liste.reduce((n, b) => n + b.length, 0), 12); slut.writeUInt32LE(her, 16);
        yield Buffer.concat([...liste, slut]);
    }
    return { bytes, dele };
}

module.exports = { zip };
