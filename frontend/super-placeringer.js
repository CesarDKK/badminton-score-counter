/**
 * Statistik over ét gemt placeringsudtræk (super-admin). Data kommer fra
 * /api/super-admin/placeringer/data/:id — samme udtræk som Excel-arket.
 * Regnestykkerne ligger i `opgoer`, så de kan prøves uden en browser.
 */
(function () {
    const MEDALJE = { 1: 'Guld', 2: 'Sølv', 3: 'Bronze' };
    const MAANED = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
    const dk = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('-') : '');
    // "U13 C" → "U13", "SEN A" → "Senior"
    const aargangAf = (raekke) => { const f = String(raekke || '').trim().split(/\s+/)[0] || 'Andet'; return /^sen/i.test(f) ? 'Senior' : f; };
    const tom = () => ({ 1: 0, 2: 0, 3: 0, ialt: 0 });
    const tael = (t, plads) => { if (t[plads] !== undefined) { t[plads]++; t.ialt++; } };
    const efterMedaljer = (a, b) => b.t[1] - a.t[1] || b.t[2] - a.t[2] || b.t[3] - a.t[3] || a.navn.localeCompare(b.navn, 'da', { numeric: true });

    /** Alle tal til siden for de valgte rækker. aargang = '' er alle. */
    function opgoer(data, aargang) {
        const raekker = (data.pladser || []).filter((p) => !aargang || aargangAf(p.raekke) === aargang);
        const total = tom(), spillere = new Map(), aargange = new Map(), kategorier = new Map(), maaneder = new Map(), turneringer = new Map();
        const ind = (kort, noegle, navn) => { if (!kort.has(noegle)) kort.set(noegle, { navn, t: tom() }); return kort.get(noegle); };
        for (const p of raekker) {
            tael(total, p.plads);
            // En double med to af klubbens spillere er én placering, men en medalje til hver
            for (const navn of String(p.spiller || '').split(' / ').filter(Boolean)) tael(ind(spillere, navn, navn).t, p.plads);
            tael(ind(aargange, aargangAf(p.raekke), aargangAf(p.raekke)).t, p.plads);
            tael(ind(kategorier, p.kategori, p.kategori).t, p.plads);
            const m = String(p.dato || '').slice(0, 7);
            if (m) tael(ind(maaneder, m, m).t, p.plads);
            const tn = `${p.nummer}|${p.turnering}`;
            const t = ind(turneringer, tn, p.turnering);
            tael(t.t, p.plads);
            t.dato = p.dato;
            (t.raekker = t.raekker || []).push(p);
        }
        // Måneder uden medaljer vises også, så tidsaksen ikke springer
        const mListe = [...maaneder.keys()].sort();
        if (mListe.length) {
            let [aar, md] = mListe[0].split('-').map(Number);
            const [slutAar, slutMd] = mListe[mListe.length - 1].split('-').map(Number);
            while (aar < slutAar || (aar === slutAar && md <= slutMd)) {
                const n = `${aar}-${String(md).padStart(2, '0')}`;
                ind(maaneder, n, n);
                if (++md > 12) { md = 1; aar++; }
            }
        }
        return {
            total, antalRaekker: raekker.length,
            spillere: [...spillere.values()].sort(efterMedaljer),
            aargange: [...aargange.values()].sort((a, b) => a.navn.localeCompare(b.navn, 'da', { numeric: true })),
            kategorier: [...kategorier.values()].sort((a, b) => b.t.ialt - a.t.ialt || a.navn.localeCompare(b.navn, 'da')),
            maaneder: [...maaneder.values()].sort((a, b) => a.navn.localeCompare(b.navn)),
            turneringer: [...turneringer.values()].sort((a, b) => String(b.dato).localeCompare(String(a.dato)) || a.navn.localeCompare(b.navn, 'da')),
            hold: (data.hold || []).filter((h) => !aargang || aargangAf(h.aargang) === aargang),
            uafgjort: (data.uafgjort || []).filter((u) => !aargang || aargangAf(u.raekke) === aargang)
        };
    }

    const alleAargange = (data) => [...new Set([...(data.pladser || []).map((p) => aargangAf(p.raekke)), ...(data.hold || []).map((h) => aargangAf(h.aargang))])]
        .sort((a, b) => a.localeCompare(b, 'da', { numeric: true }));

    if (typeof module !== 'undefined' && module.exports) { module.exports = { opgoer, aargangAf, alleAargange }; return; }

    // ── Siden ───────────────────────────────────────────────────────────────
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const id = new URLSearchParams(location.search).get('id') || '';
    let data = null, valgt = '', visAlleSpillere = false;
    const SPILLERE_TRIN = 15;

    const tipTekst = (navn, t) => `${navn}: ${t[1]} guld, ${t[2]} sølv, ${t[3]} bronze`;
    const forklaring = () => [1, 2, 3].map((n) => `<span><i class="m${n}"></i>${MEDALJE[n]}</span>`).join('');
    const maerker = (t) => [1, 2, 3].filter((n) => t[n]).map((n) => `<span class="plads m${n}" title="${MEDALJE[n]}">${t[n]}</span>`).join('');

    // Vandret stablet bjælke: bredden følger antallet, tallet står i feltet
    function bjaelker(liste, maks) {
        return liste.map((x) => `
            <div class="bjaelke-navn" title="${esc(x.navn)}">${esc(x.navn)}</div>
            <div class="stak" data-tip="${esc(tipTekst(x.navn, x.t))}" style="width:${Math.max(4, (x.t.ialt / maks) * 100)}%">
                ${[1, 2, 3].filter((n) => x.t[n]).map((n) => `<span class="m${n}" style="flex:${x.t[n]} 1 0">${x.t[n]}</span>`).join('')}
            </div>
            <div class="bjaelke-ialt">${x.t.ialt}</div>`).join('');
    }

    function tegn() {
        const o = opgoer(data, valgt);
        const medSpillere = o.spillere.length;
        $('fliser').innerHTML = [
            ['', o.antalRaekker, 'placeringer i top 3'], ['flise--1', o.total[1], 'førstepladser'], ['flise--2', o.total[2], 'andenpladser'], ['flise--3', o.total[3], 'tredjepladser'],
            ['', medSpillere, medSpillere === 1 ? 'spiller med medalje' : 'spillere med medalje'], ['', o.turneringer.length, o.turneringer.length === 1 ? 'turnering med medalje' : 'turneringer med medaljer']
        ].map(([k, tal, tekst]) => `<div class="flise ${k}"><b>${tal}</b><span>${tekst}</span></div>`).join('');

        $('forklaringMaaned').innerHTML = $('forklaringSpillere').innerHTML = forklaring();
        const mMaks = Math.max(1, ...o.maaneder.map((m) => m.t.ialt));
        $('maaneder').innerHTML = o.maaneder.length ? o.maaneder.map((m) => {
            const [aar, md] = m.navn.split('-');
            return `<div class="soejle" data-tip="${esc(tipTekst(`${MAANED[md - 1]} ${aar}`, m.t))}">
                <div class="soejle-tal">${m.t.ialt || ''}</div>
                <div class="soejle-stak" style="height:${(m.t.ialt / mMaks) * 82}%">${[1, 2, 3].filter((n) => m.t[n]).map((n) => `<span class="m${n}" style="flex:${m.t[n]} 1 0"></span>`).join('')}</div>
                <div class="soejle-navn">${MAANED[md - 1]}</div></div>`;
        }).join('') : '<p class="daempet">Ingen placeringer i udvalget.</p>';

        $('aargange').innerHTML = bjaelker(o.aargange, Math.max(1, ...o.aargange.map((x) => x.t.ialt)));
        $('kategorier').innerHTML = bjaelker(o.kategorier, Math.max(1, ...o.kategorier.map((x) => x.t.ialt)));

        const vis = visAlleSpillere ? o.spillere : o.spillere.slice(0, SPILLERE_TRIN);
        $('spillere').innerHTML = bjaelker(vis, Math.max(1, ...o.spillere.map((x) => x.t.ialt)));
        $('spillerNote').textContent = medSpillere ? 'Sorteret efter guld, så sølv, så bronze. I double får hver spiller sin medalje.' : '';
        const flere = $('spillereFlere');
        flere.hidden = o.spillere.length <= SPILLERE_TRIN;
        flere.textContent = visAlleSpillere ? `Vis kun de ${SPILLERE_TRIN} øverste` : `Vis alle ${o.spillere.length} spillere`;

        $('holdKort').hidden = !o.hold.length;
        $('hold').innerHTML = o.hold.map((h) => `<div class="holdkort">
            <span class="plads m${h.plads}">${h.plads}</span><strong>${esc(h.hold)}</strong>
            <small>${esc(h.raekke)} · nr. ${h.plads} af ${h.antalHold} · ${h.vundne} vundne af ${h.kampe} holdkampe</small>
            ${h.spillere.map((s) => `${esc(s.navn)} (${s.kampe})`).join(', ')}</div>`).join('');

        $('turneringNote').textContent = o.turneringer.length ? 'Nyeste først. Klik på en turnering for at se placeringerne.' : '';
        $('turneringer').innerHTML = o.turneringer.map((t) => `<details class="turnering">
            <summary><span class="t-dato">${dk(t.dato)}</span><span class="t-navn">${esc(t.navn)}</span><span class="t-medaljer">${maerker(t.t)}</span></summary>
            <div class="tabel-rul"><table><thead><tr><th>Placering</th><th>Række</th><th>Kategori</th><th>Spiller</th><th>Makker fra anden klub</th><th>Puljestilling</th></tr></thead><tbody>
            ${t.raekker.slice().sort((a, b) => a.plads - b.plads || a.raekke.localeCompare(b.raekke, 'da', { numeric: true })).map((p) => `<tr>
                <td><span class="plads m${p.plads}">${p.plads}</span></td><td>${esc(p.raekke)}</td><td>${esc(p.kategori)}</td><td>${esc(p.spiller)}</td>
                <td>${p.makker ? `${esc(p.makker)} (${esc(p.makkerKlub)})` : ''}</td><td>${esc(p.grundlag)}</td></tr>`).join('')}
            </tbody></table></div></details>`).join('') || '<p class="daempet">Ingen placeringer i udvalget.</p>';

        $('uafgjortKort').hidden = !o.uafgjort.length;
        $('uafgjort').innerHTML = o.uafgjort.length ? `<div class="tabel-rul"><table><thead><tr><th>Dato</th><th>Turnering</th><th>Række</th><th>Kategori</th><th>Hvorfor</th></tr></thead><tbody>
            ${o.uafgjort.map((u) => `<tr><td>${dk(u.dato)}</td><td>${esc(u.turnering)}</td><td>${esc(u.raekke)}</td><td>${esc(u.kategori)}</td><td>${esc(u.grund)}</td></tr>`).join('')}</tbody></table></div>` : '';
    }

    function tegnFilter() {
        const liste = alleAargange(data);
        $('filter').hidden = liste.length < 2;
        $('filter').innerHTML = [['', 'Alle årgange'], ...liste.map((a) => [a, a])]
            .map(([v, tekst]) => `<button type="button" data-aargang="${esc(v)}" aria-pressed="${v === valgt}">${esc(tekst)}</button>`).join('');
    }

    async function hentExcel() {
        const token = sessionStorage.getItem('superAdminToken') || sessionStorage.getItem('authToken');
        try {
            const res = await fetch(`/api/super-admin/placeringer/fil/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Arket kunne ikke hentes');
            const navn = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '');
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url; a.download = navn ? decodeURIComponent(navn[1]) : `placeringer-${id}.xlsx`; a.click();
            URL.revokeObjectURL(url);
        } catch (e) {
            alert(e.message);
        }
    }

    // Svævende tekst ved et felt i et diagram
    function opsaetTip() {
        const tip = $('tip');
        document.addEventListener('mousemove', (e) => {
            const el = e.target.closest ? e.target.closest('[data-tip]') : null;
            tip.hidden = !el;
            if (!el) return;
            tip.textContent = el.dataset.tip;
            tip.style.left = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8) + 'px';
            tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 12) + 'px';
        });
    }

    async function start() {
        const besked = $('besked');
        if (!sessionStorage.getItem('superAdminToken')) { location.replace('super-admin.html'); return; }
        try {
            data = await window.BadmintonAPI.getPlaceringData(id);
        } catch (e) {
            besked.innerHTML = `${esc(e.message || 'Udtrækket kunne ikke hentes')}. <a href="super-admin.html#placeringer" style="color:inherit">Tilbage til super-admin</a>`;
            return;
        }
        document.title = `Placeringer — ${data.klubNavn}`;
        $('klub').textContent = data.klubNavn;
        const a = data.antal;
        $('periode').textContent = `${dk(data.fra)} til ${dk(data.til)}` + (a ? ` · ${a.turneringer} turneringer gennemgået, ${a.medKlub} med spillere fra klubben` : '');
        $('fod').textContent = `Kilde: badmintonplayer.dk. Udtrækket er lavet ${dk(data.lavet)}`
            + (a && a.fejlede ? ` — ${a.fejlede} turneringer kunne ikke hentes, så der kan mangle placeringer.` : '.')
            + ' Nr. 3 er begge tabere af semifinalerne. Turneringer, der kun ligger hos Tournament Software, er ikke med.';
        $('hentExcel').hidden = false;
        $('hentExcel').addEventListener('click', hentExcel);
        $('filter').addEventListener('click', (e) => {
            const knap = e.target.closest('button[data-aargang]');
            if (!knap) return;
            valgt = knap.dataset.aargang;
            visAlleSpillere = false;
            tegnFilter(); tegn();
        });
        $('spillereFlere').addEventListener('click', () => { visAlleSpillere = !visAlleSpillere; tegn(); });
        opsaetTip();
        tegnFilter(); tegn();
        besked.hidden = true;
        $('indhold').hidden = false;
    }

    document.addEventListener('DOMContentLoaded', start);
})();
