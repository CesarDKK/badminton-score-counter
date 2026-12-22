/**
 * Kampens dommerseddel, som den ser ud på papir (Badminton Danmarks vejledning):
 * én række pr. spiller og én kolonne pr. duel. Efter hver duel står vinderens nye
 * point ud for den spiller, der server næste duel — så det yderste tal altid er
 * serveren. S og R er sættets første server og modtager (R kun i double).
 *
 * opstil() er ren (testes i backend/tests/unit/dommerseddel.test.js), html() tegner.
 * Data: bygSeddel i taeller-regler.js.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.Dommerseddel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const KOLONNER = 32;   // point pr. blok; et længere sæt fortsætter på nye rækker

    /**
     * → [{ point: [a, b], vinder: 0|1|null, start, slut (sek.), forlaenget: kolonne|null,
     *      felter: [{ raekke, tekst, tid }] }] — ét felt pr. kolonne efter startkolonnen.
     * raekke: 0/1 = side 0, 2/3 = side 1 (i single kun 0 og 1)
     */
    function opstil(s) {
        const raekke = (side, nr) => (s.double ? side * 2 + nr - 1 : side);
        const vind = s.type === '21' ? 21 : 15, maks = s.type === '21' ? 30 : 21;
        return s.saet.map((saet) => {
            const point = [0, 0];
            let forlaenget = null;
            const felter = saet.p.map(([tid, side, server], i) => {
                point[side]++;
                if (forlaenget === null && point[0] === vind - 1 && point[1] === vind - 1) forlaenget = i + 1;
                return { raekke: raekke(side, server), tekst: String(point[side]), tid };
            });
            const [h, l] = [Math.max(...point), Math.min(...point)];
            const faerdig = (h >= vind && h - l >= 2) || h === maks;
            return {
                point, felter,
                vinder: faerdig ? (point[0] > point[1] ? 0 : 1) : null,
                server: raekke(saet.s, saet.server),
                modtager: s.double ? raekke(1 - saet.s, saet.modtager) : null,
                forlaenget: forlaenget !== null && forlaenget < felter.length ? forlaenget : null,
                start: saet.p[0][0], slut: saet.p[saet.p.length - 1][0]
            };
        });
    }

    // Er resultatet rettet bagefter? Så passer sedlen ikke til det, der står i historikken
    function rettet(s, setScores) {
        const tal = (a, b) => `${Math.max(a, b)}-${Math.min(a, b)}`;
        const gemt = String(setScores || '').split(',').map((t) => /(\d+)\s*-\s*(\d+)(?!.*\d\s*-\s*\d)/.exec(t)).filter(Boolean)
            .map((m) => tal(Number(m[1]), Number(m[2])));
        const talt = opstil(s).map((x) => tal(...x.point));
        // En kamp, der blev afbrudt, kan have et uafsluttet sæt mere på sedlen
        return gemt.some((g, i) => g !== talt[i]) || talt.length > gemt.length + 1;
    }

    const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const min = (sek) => `${Math.floor(sek / 60)}.${String(Math.max(0, sek % 60)).padStart(2, '0')}`;

    function html(s, { iGang = false } = {}) {
        const navne = s.double ? [s.navne[0][0], s.navne[0][1] || 'Makker', s.navne[1][0], s.navne[1][1] || 'Makker'] : [s.navne[0][0], s.navne[1][0]];
        const nySide = s.double ? 2 : 1;
        const foerste = s.saet[0].p[0][0];
        return opstil(s).map((x, nr) => {
            const blokke = [];
            for (let fra = 0; fra < x.felter.length; fra += KOLONNER) {
                const her = x.felter.slice(fra, fra + KOLONNER);
                const raekker = navne.map((navn, r) => {
                    const start = fra ? '' : r === x.server ? 'S' : r === x.modtager ? 'R' : '';
                    // Startstillingen 0-0 står ud for serveren og modtageren
                    const nul = fra ? '' : (r === x.server || r === (s.double ? x.modtager : 1 - x.server)) ? '0' : '';
                    const celler = Array.from({ length: KOLONNER }, (_, k) => {
                        const f = her[k];
                        const streg = x.forlaenget !== null && fra + k === x.forlaenget ? ' class="ds-streg"' : '';
                        return f && f.raekke === r ? `<td${streg} title="${min(Math.max(0, f.tid - foerste))} min. inde i kampen">${f.tekst}</td>` : `<td${streg}></td>`;
                    }).join('');
                    return `<tr${r === nySide ? ' class="ds-ny-side"' : ''}><th scope="row">${esc(navn)}</th><td class="ds-start">${start}</td><td>${nul}</td>${celler}</tr>`;
                }).join('');
                blokke.push(`<table class="ds-tabel"><tbody>${raekker}</tbody></table>`);
            }
            const varighed = Math.max(1, Math.round((x.slut - x.start) / 60));
            return `<section class="ds-saet"><h3>${nr + 1}. sæt <strong>${x.point[0]}–${x.point[1]}</strong>
                <small>${varighed} min.${x.vinder === null ? (iGang ? ' · i gang' : ' · ikke spillet færdigt') : ''}</small></h3>
                <div class="ds-rul" tabindex="0" role="region" aria-label="${nr + 1}. sæt, point for point">${blokke.join('')}</div></section>`;
        }).join('');
    }

    /**
     * Vis sedlen i et vindue. fakta: linjen under navnene. rettet: resultatet er rettet
     * bagefter. tablet: stor Luk-knap og ingen udskrift. lukket: kaldes, når det lukkes
     */
    function vis(s, { fakta = [], rettet = false, tablet = false, iGang = false, lukket = null } = {}) {
        const hold = (n) => s.navne[n].filter(Boolean).join(' & ');
        const v = document.createElement('dialog');
        v.className = 'ds-vindue';
        v.setAttribute('aria-labelledby', 'dsTitel');
        v.innerHTML = `<div class="ds-top"><div><h2 id="dsTitel">${esc(hold(0))} – ${esc(hold(1))}</h2>
                <p class="am-lille">${fakta.map(esc).join(' · ')}</p></div>
                <div class="ds-knapper">${tablet ? '<button type="button" class="ds-luk-stor" data-ds="luk">Luk</button>'
        : '<button type="button" class="btn-secondary btn-sm" data-ds="udskriv">Udskriv</button> <button type="button" class="btn-secondary btn-sm" data-ds="luk">Luk</button>'}</div></div>
            ${rettet ? '<p class="tekst-fare">Resultatet i historikken er rettet bagefter. Sedlen viser de point, der blev talt på banen.</p>' : ''}
            ${html(s, { iGang })}
            <p class="am-lille ds-forklaring">Hver kolonne er en duel. Tallet er vinderens nye point og står ud for den spiller, der server næste gang. S = server først${s.double ? ', R = modtager først' : ''}.</p>`;
        v.addEventListener('click', (e) => {
            const h = e.target.dataset.ds;
            if (h === 'luk' || e.target === v) v.close();
            if (h === 'udskriv') window.print();
        });
        v.addEventListener('close', () => {
            document.body.classList.remove('ds-udskriv');
            v.remove();
            if (lukket) lukket();
        });
        document.body.append(v);
        document.body.classList.add('ds-udskriv');
        v.showModal();
        // Under kampen er det de seneste point, man vil se
        if (tablet) {
            v.scrollTop = v.scrollHeight;
            const sidste = [...v.querySelectorAll('.ds-rul')].pop();
            const celle = [...sidste.querySelectorAll('td[title]')].reduce((a, b) => (!a || b.offsetLeft > a.offsetLeft ? b : a), null);
            if (celle) sidste.scrollLeft = Math.max(0, celle.offsetLeft - sidste.clientWidth + 80);
        }
        return v;
    }

    return { opstil, rettet, html, vis, KOLONNER };
});
