// Skuffen "Send mail": til enkelte medlemmer, et eller flere hold eller hele klubben.
// Bruges fra Medlemmer og Arrangementer. Serveren: backend/routes/medlemMail.js.
//
//   MedlemMail.aabn()                                   tom, "Alle medlemmer" valgt
//   MedlemMail.aabn({ medlemmer: [{ id, navn }] })      til bestemte medlemmer
//   MedlemMail.aabn({ emne, tekst })                    med en færdig tekst, der kan rettes
(function () {
    'use strict';
    const { escapeHtml, showMessage, confirmDialog } = window.BadmintonUtils;
    const kald = (sti = '', body) => window.BadmintonAPI.request('/medlem-mail' + sti, body ? { method: 'POST', body: JSON.stringify(body) } : {}, body ? 0 : undefined);
    const adresser = (n) => `${n} ${n === 1 ? 'mailadresse' : 'mailadresser'}`;
    const TIL = [['alle', 'Alle medlemmer'], ['hold', 'Hold'], ['valgte', 'Udvalgte']];

    let skuffe = null, f = null;
    let data = { hold: [], personer: [], sidst: [], mail: true };
    let til = 'alle', valgte = [], tal = null, nr = 0, ur = null, sender = false;
    const el = (id) => document.getElementById(id);

    function byg() {
        document.body.insertAdjacentHTML('beforeend', `
            <aside class="skuffe" id="mmSkuffe" role="dialog" aria-labelledby="mmTitel" aria-hidden="true">
                <div class="skuffe__top"><h2 id="mmTitel">Send mail</h2>
                    <button type="button" class="btn-secondary btn-sm" data-luk aria-label="Luk">&times;</button></div>
                <p class="tekst-fare" id="mmLukket" hidden>Der kan ikke sendes mail endnu, fordi mail ikke er sat op på serveren.</p>
                <p id="mmStatus" role="status" hidden></p>
                <form id="mmForm" autocomplete="off">
                    <div class="am-filtre" id="mmTil" role="group" aria-label="Send til"></div>
                    <div class="mm-valg" id="mmHold" hidden></div>
                    <div class="mm-valg" id="mmValgte" hidden>
                        <div class="am-filtre" id="mmNavne"></div>
                        <label class="am-felt">Tilføj medlem<input type="search" id="mmSoeg" placeholder="Søg navn"></label>
                        <div class="mm-fund" id="mmFund"></div>
                    </div>
                    <p class="am-lille" id="mmHvem" role="status"></p>
                    <label class="am-felt">Emne<input type="text" name="emne" maxlength="120" required></label>
                    <label class="am-felt">Besked<textarea name="tekst" rows="10" maxlength="10000" required></textarea></label>
                    <label class="am-felt">Svar sendes til<input type="email" name="svarTil" maxlength="150" placeholder="fx kontakt@klubben.dk"><small id="mmSvar"></small></label>
                    <label class="th-traener"><input type="checkbox" name="nyhedsbrev"> Det er et nyhedsbrev</label>
                    <p class="am-lille">Et nyhedsbrev kan afmeldes med et link i mailen. Lad feltet stå tomt ved praktiske beskeder, fx aflyst træning, så alle får dem.</p>
                    <div class="am-knaprad"><button type="submit" class="btn-primary" id="mmSend">Send</button></div>
                </form>
                <div id="mmSidst"></div>
            </aside>`);
        skuffe = el('mmSkuffe');
        f = el('mmForm');
        f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
        el('mmTil').addEventListener('click', (e) => { const k = e.target.closest('[data-til]'); if (k) { til = k.dataset.til; tegn(); taelOp(); } });
        el('mmHold').addEventListener('change', taelOp);
        f.elements.nyhedsbrev.addEventListener('change', taelOp);
        el('mmSoeg').addEventListener('input', tegnFund);
        // Enter i søgefeltet vælger den første i stedet for at sende mailen
        el('mmSoeg').addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const k = el('mmFund').querySelector('[data-id]');
            if (k) k.click();
        });
        el('mmFund').addEventListener('click', (e) => {
            const k = e.target.closest('[data-id]');
            if (!k) return;
            valgte.push(data.personer.find(p => p.id === Number(k.dataset.id)));
            el('mmSoeg').value = '';
            el('mmSoeg').focus();
            tegnValgte(); taelOp();
        });
        el('mmNavne').addEventListener('click', (e) => {
            const k = e.target.closest('[data-fjern]');
            if (!k) return;
            valgte = valgte.filter(p => p.id !== Number(k.dataset.fjern));
            tegnValgte(); taelOp();
        });
    }

    function tegn() {
        el('mmTil').innerHTML = TIL.filter(([k]) => k !== 'hold' || data.hold.length)
            .map(([k, t]) => `<button type="button" class="am-chip" data-til="${k}" aria-pressed="${k === til}">${t}</button>`).join('');
        el('mmHold').hidden = til !== 'hold';
        el('mmValgte').hidden = til !== 'valgte';
    }

    function tegnHold() {
        const venter = data.hold.some(h => h.venteliste);
        el('mmHold').innerHTML = `<div class="mm-hold">${data.hold.map(h =>
            `<label class="th-traener"><input type="checkbox" data-hold="${h.id}"> ${escapeHtml(h.navn)} <span class="am-lille">${h.spillere}</span></label>`).join('')}</div>
            ${venter ? '<label class="th-traener"><input type="checkbox" id="mmVenteliste"> Også til ventelisterne</label>' : ''}`;
    }

    function tegnValgte() {
        el('mmNavne').innerHTML = valgte.map(p => `<button type="button" class="am-chip" aria-pressed="true" data-fjern="${p.id}" aria-label="Fjern ${escapeHtml(p.navn)}">${escapeHtml(p.navn)} <span>&times;</span></button>`).join('');
        tegnFund();
    }

    function tegnFund() {
        const s = el('mmSoeg').value.trim().toLowerCase();
        const fund = s ? data.personer.filter(p => p.navn.toLowerCase().includes(s) && !valgte.some(v => v.id === p.id)).slice(0, 8) : [];
        el('mmFund').innerHTML = fund.map(p => `<button type="button" class="am-chip" data-id="${p.id}">${escapeHtml(p.navn)}</button>`).join('')
            || (s ? '<p class="am-lille">Ingen medlemmer med det navn.</p>' : '');
    }

    const valg = () => ({
        til, nyhedsbrev: f.elements.nyhedsbrev.checked,
        hold: [...el('mmHold').querySelectorAll('[data-hold]:checked')].map(i => Number(i.dataset.hold)),
        venteliste: !!(el('mmVenteliste') && el('mmVenteliste').checked),
        medlemmer: valgte.map(p => p.id)
    });

    // Hvor mange får den? Spørges ved hvert valg; kun det seneste svar bruges
    async function taelOp() {
        const v = valg(), min = ++nr;
        tal = null;
        el('mmSend').disabled = true;
        if ((til === 'hold' && !v.hold.length) || (til === 'valgte' && !v.medlemmer.length)) {
            el('mmHvem').textContent = til === 'hold' ? 'Vælg et eller flere hold.' : 'Vælg et eller flere medlemmer.';
            return;
        }
        try {
            const m = await kald('/modtagere', v);
            if (min !== nr) return;
            tal = m;
            const forMange = m.plads !== null && m.modtagere > m.plads;
            el('mmHvem').textContent = [
                m.modtagere ? `Går til ${adresser(m.modtagere)}: ${m.medlemmer === 1 ? 'medlemmet selv og de voksne i familien' : 'medlemmerne selv og de voksne i deres familier'}. Hver får sin egen mail og kan ikke se de andre.` : 'Ingen modtagere med en mailadresse.',
                m.uden && `${m.uden} ${m.uden === 1 ? 'medlem' : 'medlemmer'} har ingen mailadresse.`,
                m.afmeldt && `${m.afmeldt} har afmeldt nyhedsbreve og får den ikke.`,
                forMange && `Der kan kun sendes ${m.plads} mails mere lige nu. Vælg færre, eller vent til i morgen.`
            ].filter(Boolean).join(' ');
            el('mmHvem').classList.toggle('tekst-fare', forMange);
            el('mmSend').disabled = sender || !data.mail || !m.modtagere || forMange;
        } catch (e) { if (min === nr) el('mmHvem').textContent = e.message; }
    }

    async function hent() {
        data = await kald();
        data.hold.sort((a, b) => a.navn.localeCompare(b.navn, 'da', { numeric: true }));
        el('mmLukket').hidden = data.mail;
        el('mmSvar').textContent = data.afsender ? `Mailen sendes fra ${data.afsender}. Er feltet tomt, går svar dertil.` : 'Er feltet tomt, kan modtagerne ikke svare på mailen.';
        el('mmSidst').innerHTML = data.sidst.length ? '<h3 class="skuffe__afsnit">Sendt før</h3>' + data.sidst.map(x =>
            `<p class="am-lille"><strong>${escapeHtml(x.emne)}</strong><br>${escapeHtml(x.til)} · ${escapeHtml(new Date(x.sendt).toLocaleString('da-DK', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))} · ${x.antal < x.ialt ? `${x.antal} af ${x.ialt}` : x.antal} ${x.ialt === 1 ? 'mail' : 'mails'} · ${escapeHtml(x.af)}</p>`).join('') : '';
        visStatus(data.igang && !data.igang.faerdig ? data.igang : null);
    }

    function visStatus(u) {
        sender = !!u;
        el('mmStatus').hidden = !u;
        if (u) el('mmStatus').textContent = `Sender … ${u.sendt + u.fejlet} af ${u.ialt}. Du kan godt lukke siden imens.`;
        clearTimeout(ur);
        if (u) ur = setTimeout(foelg, 1500);
    }

    async function foelg() {
        try { await hent(); } catch { ur = setTimeout(foelg, 5000); return; }
        if (sender) return;
        const u = data.igang;
        if (u && u.fejlet) showMessage('Ikke alle fik mailen', `${u.sendt} mails blev sendt, og ${u.fejlet} kunne ikke sendes.${data.afsender ? ' Se under Indstillinger → Mail, om der er noget galt med klubbens mail.' : ''}`);
        else if (u) AdminUI.kvittering(`Sendt til ${adresser(u.sendt)}`);
        taelOp();
    }

    async function send() {
        if (sender || !tal || !tal.modtagere) return;
        const v = valg(), e = f.elements, antal = tal.modtagere;
        sender = true;
        el('mmSend').disabled = true;
        try {
            if (antal > 5 && !await confirmDialog(`Send til ${adresser(antal)}?`, 'Mailen kan ikke kaldes tilbage, når den er sendt.', { okText: 'Send' })) { sender = false; return taelOp(); }
            const svar = await kald('', { ...v, emne: e.emne.value, tekst: e.tekst.value, svarTil: e.svarTil.value });
            e.emne.value = ''; e.tekst.value = ''; e.nyhedsbrev.checked = false;
            AdminUI.husk();
            skuffe.scrollTop = 0;
            visStatus({ sendt: 0, fejlet: 0, ialt: svar.ialt });
        } catch (fejl) {
            sender = false;
            showMessage('Mailen blev ikke sendt', fejl.message);
            taelOp();
        }
    }

    async function aabn({ medlemmer = null, emne = '', tekst = '', titel = 'Send mail' } = {}) {
        if (!await AdminUI.skift()) return;
        if (!skuffe) byg();
        el('mmTitel').textContent = titel;
        f.reset();
        f.elements.emne.value = emne;
        f.elements.tekst.value = tekst;
        el('mmSoeg').value = '';
        valgte = medlemmer ? [...medlemmer] : [];
        til = medlemmer ? 'valgte' : 'alle';
        el('mmHvem').textContent = '';
        el('mmSend').disabled = true;
        AdminUI.aabnSkuffe(skuffe, { form: f, felter: ['emne', 'tekst'] });
        try {
            await hent();
            tegnHold(); tegn(); tegnValgte();
            f.elements.svarTil.value = data.svarTil;
            taelOp();
        } catch (e) { showMessage('Kunne ikke hentes', e.message); }
    }

    window.MedlemMail = { aabn };
})();
