// Viser en fil oven på siden: billeder, PDF, tekst, Office-filer og video. Alt tegnes i browseren.
// Word, Excel og PowerPoint laver vores egen server først om til PDF. Filen sendes ingen andre
// steder hen. PDF tegnes som billeder (vendor/pdfjs): telefoner kan ikke vise en
// PDF inde på en side, og indhold som scripts og links i filen bliver aldrig kørt.
//
//   FilVisning.kan(endelse)      kan filtypen vises?
//   FilVisning.aaben({ navn, endelse, hent, somPdf, afspil, adresse, knap: { tekst, klik } })
//       hent: () => Promise<Blob>; somPdf: det samme for en Office-fil, lavet om til PDF; afspil: () => Promise<adressen til en video>; adresse: siden får den, mens filen er åben; knap: en ekstra
//       knap, som lukker visningen først. Telefonens tilbageknap lukker visningen.
(function () {
    'use strict';
    const BILLEDER = ['jpg', 'jpeg', 'png', 'webp', 'heic'], TEKST = ['txt', 'csv'], VIDEO = ['mp4'];
    const OFFICE = ['doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'];
    const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };
    const ZOOM = [1, 1.5, 2, 3];
    const MAKS_TEKST = 1024 * 1024;
    const kan = (endelse) => endelse === 'pdf' || BILLEDER.includes(endelse) || TEKST.includes(endelse) || OFFICE.includes(endelse) || VIDEO.includes(endelse);
    let nu = null;   // den åbne

    const lav = (navn, klasse, tekst = '') => { const e = document.createElement(navn); if (klasse) e.className = klasse; e.textContent = tekst; return e; };
    const knap = (tekst, klasse, klik) => { const k = lav('button', klasse, tekst); k.type = 'button'; k.addEventListener('click', klik); return k; };

    function gemSom(blob, navn) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = navn;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }

    // ── Billeder ──
    const somBillede = (kilde) => new Promise((ok, nej) => {
        const img = new Image();
        img.onload = () => ok(img);
        img.onerror = () => nej(new Error('Billedet kan ikke vises'));
        img.src = kilde;
    });
    function fraHeic(blob) {
        return new Promise((ok, nej) => {
            const w = new Worker('js/heic-arbejder.js?v=1');
            const slut = (fn, v) => { w.terminate(); fn(v); };
            nu.ryd.push(() => w.terminate());
            w.onerror = () => slut(nej, new Error('Billedet kan ikke vises'));
            w.onmessage = ({ data }) => {
                if (data.fejl) return slut(nej, new Error(data.fejl));
                const c = document.createElement('canvas');
                c.width = data.b;
                c.height = data.h;
                c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.data), data.b, data.h), 0, 0);
                slut(ok, c);
            };
            blob.arrayBuffer().then(b => w.postMessage(b, [b]), nej);
        });
    }
    async function visBillede(v, blob, endelse) {
        const url = URL.createObjectURL(new Blob([blob], { type: MIME[endelse] }));
        v.ryd.push(() => URL.revokeObjectURL(url));
        let b;
        try { b = await somBillede(url); } catch (e) {
            if (endelse !== 'heic') throw e;
            v.status('Gør billedet klar …');   // Safari viser selv HEIC; de andre browsere kan ikke
            b = await fraHeic(blob);
        }
        if (nu !== v) return;
        const [bredde, hoejde] = [b.naturalWidth || b.width, b.naturalHeight || b.height];
        if (b.tagName === 'IMG') b.alt = v.navn; else { b.setAttribute('role', 'img'); b.setAttribute('aria-label', v.navn); }
        b.className = 'fv-billede';
        v.flade.replaceChildren(b);
        v.tegn = () => {
            const s = getComputedStyle(v.flade);
            const plads = [v.flade.clientWidth - parseFloat(s.paddingLeft) * 2, v.flade.clientHeight - parseFloat(s.paddingTop) * 2];
            b.style.width = `${Math.max(1, Math.floor(bredde * Math.min(plads[0] / bredde, plads[1] / hoejde, 1) * v.zoom))}px`;
        };
    }

    // ── PDF: en side tegnes, når den er ved at komme til syne, og ryddes igen, når den er langt væk ──
    async function visPdf(v, blob) {
        const pdfjs = await import('/vendor/pdfjs/pdf.js');
        pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.js';
        const opgave = pdfjs.getDocument({
            data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false,
            useWasm: false, wasmUrl: '/vendor/pdfjs/wasm/', standardFontDataUrl: '/vendor/pdfjs/standard_fonts/'
        });
        v.ryd.push(() => opgave.destroy());
        let pdf;
        try { pdf = await opgave.promise; } catch (e) {
            throw new Error(e && e.name === 'PasswordException' ? 'Filen er beskyttet med en adgangskode. Hent den, og åbn den på din computer eller telefon.' : 'Filen kan ikke vises. Prøv at hente den.');
        }
        const foerste = await pdf.getPage(1);
        if (nu !== v) return;
        const maal = [];   // sidernes størrelse; alle regnes som den første, til de er læst
        const std = foerste.getViewport({ scale: 1 });
        const sider = Array.from({ length: pdf.numPages }, (_, i) => {
            const s = lav('div', 'fv-side');
            s.dataset.nr = i + 1;
            s.setAttribute('role', 'img');
            s.setAttribute('aria-label', `Side ${i + 1} af ${pdf.numPages}`);
            maal[i] = [std.width, std.height];
            return s;
        });
        v.flade.replaceChildren(...sider);
        v.info.textContent = `${pdf.numPages} ${pdf.numPages === 1 ? 'side' : 'sider'}`;
        const igang = new Map();
        let bredde = 0;
        const passer = (i) => { sider[i].style.width = `${bredde}px`; sider[i].style.height = `${Math.floor(bredde * maal[i][1] / maal[i][0])}px`; };
        const ryd = (i) => { const t = igang.get(i); if (t) { t.stop = true; if (t.opgave) t.opgave.cancel(); igang.delete(i); } sider[i].replaceChildren(); };
        async function tegnSide(i) {
            if (igang.has(i)) return;
            const t = {};
            igang.set(i, t);
            try {
                const side = await pdf.getPage(i + 1);
                if (t.stop) return;
                const en = side.getViewport({ scale: 1 });
                maal[i] = [en.width, en.height];
                passer(i);
                // Skarpt på fine skærme, men aldrig så stort, at telefonen løber tør for hukommelse
                const taet = Math.min(window.devicePixelRatio || 1, 2);
                const skala = Math.min(bredde / en.width * taet, Math.sqrt(12e6 / (en.width * en.height)));
                const viewport = side.getViewport({ scale: skala });
                const c = document.createElement('canvas');
                c.width = Math.floor(viewport.width);
                c.height = Math.floor(viewport.height);
                t.opgave = side.render({ canvas: c, viewport });
                await t.opgave.promise;
                if (!t.stop) sider[i].replaceChildren(c);
            } catch (e) {
                if (!t.stop) sider[i].replaceChildren(lav('p', 'fv-besked', 'Siden kan ikke vises.'));
            }
        }
        const oeje = new IntersectionObserver((liste) => liste.forEach(x => {
            const i = Number(x.target.dataset.nr) - 1;
            if (x.isIntersecting) tegnSide(i); else ryd(i);
        }), { root: v.flade, rootMargin: '100% 0px' });
        v.ryd.push(() => oeje.disconnect());
        v.tegn = () => {
            const ny = Math.floor(Math.min(v.flade.clientWidth - parseFloat(getComputedStyle(v.flade).paddingLeft) * 2, 1000) * v.zoom);
            if (ny === bredde) return;
            bredde = ny;
            oeje.disconnect();
            sider.forEach((s, i) => { ryd(i); passer(i); });
            sider.forEach(s => oeje.observe(s));
        };
    }

    async function visTekst(v, blob) {
        const b = await blob.slice(0, MAKS_TEKST).arrayBuffer();
        let t;
        // Gamle Windows-filer er ikke UTF-8. Er filen klippet, kan det sidste tegn mangle: stream
        try { t = new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: true }); } catch { t = new TextDecoder('windows-1252').decode(b); }
        v.flade.replaceChildren(lav('pre', 'fv-tekst', t));
        if (blob.size > MAKS_TEKST) v.info.textContent = 'Kun begyndelsen vises';
    }

    // ── Video: browseren henter selv lidt ad gangen, så den ikke skal være hentet helt først ──
    function visVideo(v, adresse) {
        const a = lav('video', 'fv-video');
        a.controls = true;
        a.playsInline = true;
        a.preload = 'metadata';
        a.setAttribute('aria-label', v.navn);
        a.addEventListener('error', () => { if (nu === v) v.status('Videoen kan ikke afspilles lige nu. Prøv igen, eller hent den.'); });
        a.src = `${adresse}#t=0.001`;   // ellers viser iPhone en sort flade, til man trykker
        v.ryd.push(() => { a.pause(); a.removeAttribute('src'); a.load(); });
        v.flade.replaceChildren(a);
    }

    // ── Rammen ──
    function lukStille() {
        if (!nu) return;
        const v = nu;
        nu = null;
        v.ryd.forEach(f => { try { f(); } catch { /* allerede væk */ } });
        v.dialog.close();
        v.dialog.remove();
        if (v.fokus && v.fokus.isConnected) v.fokus.focus({ preventScroll: true });
    }
    function luk() {
        if (!nu) return;
        lukStille();
        if (history.state && history.state.filVisning) history.back();
    }
    window.addEventListener('popstate', () => { if (nu && !(history.state && history.state.filVisning)) lukStille(); });
    window.addEventListener('resize', () => { if (nu && nu.tegn) nu.tegn(); });

    async function aaben({ navn, endelse, hent, somPdf, afspil, adresse = '', knap: ekstra = null }) {
        lukStille();
        const v = nu = { navn, zoom: 1, ryd: [], tegn: null, fokus: document.activeElement };
        if (!(history.state && history.state.filVisning)) history.pushState({ filVisning: 1 }, '', adresse || location.href);
        const d = v.dialog = lav('dialog', 'fv');
        d.setAttribute('aria-label', navn);
        const top = lav('div', 'fv-top'), titel = lav('div', 'fv-titel');
        v.info = lav('small');
        titel.append(lav('strong', '', navn), v.info);
        const zoom = lav('div', 'fv-zoom');
        const saet = (trin) => {
            v.zoom = ZOOM[Math.min(ZOOM.length - 1, Math.max(0, ZOOM.indexOf(v.zoom) + trin))];
            ud.disabled = v.zoom === ZOOM[0];
            ind.disabled = v.zoom === ZOOM[ZOOM.length - 1];
            // Bliv ved det samme sted, når siden bliver større
            const f = v.flade, sted = [(f.scrollLeft + f.clientWidth / 2) / f.scrollWidth, (f.scrollTop + f.clientHeight / 2) / f.scrollHeight];
            v.tegn();
            f.scrollLeft = sted[0] * f.scrollWidth - f.clientWidth / 2;
            f.scrollTop = sted[1] * f.scrollHeight - f.clientHeight / 2;
        };
        const ud = knap('−', 'btn-secondary btn-sm', () => saet(-1)), ind = knap('+', 'btn-secondary btn-sm', () => saet(1));
        ud.setAttribute('aria-label', 'Zoom ud');
        ind.setAttribute('aria-label', 'Zoom ind');
        ud.disabled = true;
        zoom.append(ud, ind);
        zoom.hidden = true;
        const hentKnap = knap('Hent', 'btn-primary btn-sm', async () => {
            hentKnap.disabled = true;
            try { gemSom(v.blob || await hent(), `${navn}.${endelse}`); } catch (e) { v.info.textContent = `Filen kunne ikke hentes: ${e.message}`; }
            hentKnap.disabled = false;
        });
        const office = OFFICE.includes(endelse), video = VIDEO.includes(endelse);
        hentKnap.disabled = !office && !video;   // en Office-fil kan hentes, mens den gøres klar
        const lukKnap = knap('×', 'btn-secondary btn-sm', luk);
        lukKnap.setAttribute('aria-label', 'Luk');
        const knapper = lav('div', 'fv-knapper');
        knapper.append(zoom, hentKnap);
        if (ekstra) knapper.append(knap(ekstra.tekst, 'btn-secondary btn-sm', () => { luk(); ekstra.klik(); }));
        top.append(titel, knapper, lukKnap);
        v.flade = lav('div', 'fv-flade');
        v.flade.tabIndex = 0;
        v.status = (t) => { const p = lav('p', 'fv-besked', t); p.setAttribute('role', 'status'); v.flade.replaceChildren(p); };
        v.status(office ? 'Gør filen klar … Store filer tager lidt tid første gang.' : 'Henter …');
        d.append(top, v.flade);
        // Escape hører til visningen, ikke til skuffen nedenunder
        d.addEventListener('cancel', (e) => { e.preventDefault(); luk(); });
        d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); luk(); } });
        document.body.append(d);
        d.showModal();
        lukKnap.focus({ preventScroll: true });
        try {
            if (video) {
                const kilde = await afspil();
                if (nu === v) visVideo(v, kilde);
                return;
            }
            const blob = office ? await somPdf() : v.blob = await hent();
            if (nu !== v) return;
            hentKnap.disabled = false;
            if (office || endelse === 'pdf') await visPdf(v, blob);
            else if (TEKST.includes(endelse)) await visTekst(v, v.blob);
            else await visBillede(v, v.blob, endelse);
            if (nu !== v || !v.tegn) return;
            zoom.hidden = false;
            v.tegn();
        } catch (e) { if (nu === v) v.status(e && e.message ? e.message : 'Filen kan ikke vises.'); }
    }

    window.FilVisning = { kan, aaben, luk, gemSom, erAaben: () => !!nu };
})();
