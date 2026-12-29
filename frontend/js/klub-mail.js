// Indstillinger → Mail: klubbens egen mail, så mails til medlemmerne kommer fra
// klubbens egen adresse. Serveren: backend/routes/klubMail.js.
(function () {
    'use strict';
    const el = (id) => document.getElementById(id);
    const kald = (sti = '', method = 'GET', body) => window.BadmintonAPI.request('/klub-mail' + sti,
        { method, timeout: 70000, ...(body ? { body: JSON.stringify(body) } : {}) }, 1);
    const besked = (titel, tekst) => window.showMessage(titel, tekst)   // settings-script.js;

    // Det, klubben selv skal gøre hos udbyderen først. Tekst og links er faste
    const HJAELP = {
        google: ['Google vil have en app-adgangskode, ikke jeres almindelige adgangskode:',
            '1. Slå totrinsbekræftelse til på klubbens Google-konto.',
            ['2. Lav koden her: ', 'https://myaccount.google.com/apppasswords', 'Googles app-adgangskoder'],
            '3. Sæt de 16 bogstaver ind herunder.'],
        microsoft: ['Den, der styrer klubbens Microsoft 365, skal først slå "Authenticated SMTP" til for kontoen: Brugere → Aktive brugere → kontoen → Mail → Administrer mailapps.',
            'Microsoft er ved at lukke for at sende på denne måde. Virker det ikke, så bliv ved BadmintonApps mail.'],
        simply: ['Brug adgangskoden til selve mailkontoen, ikke den til Simplys kontrolpanel.',
            'Simply tillader ikke nyhedsbreve gennem mailkontoen. Dem sender BadmintonApp derfor stadig fra sin egen adresse, og svar går til klubben.'],
        one: ['Brug adgangskoden til selve mailkontoen, ikke den til one.coms kontrolpanel.']
    };

    let data = null, f = null, retter = false;

    function tegn() {
        const o = data.opsat;
        el('kmIntro').textContent = o ? `Klubbens mails til medlemmerne sendes fra ${o.adresse}. Koder til login kommer stadig fra BadmintonApp.`
            : data.ulaeselig ? 'Klubbens adgangskode til mailen kan ikke læses længere og skal skrives igen. Indtil da sendes mails fra BadmintonApps egen adresse.'
                : 'Klubbens mails til medlemmerne sendes fra BadmintonApps egen adresse. Har klubben sin egen mail, kan de komme fra den i stedet.';
        el('kmFejl').hidden = !data.fejl;
        if (data.fejl) {
            const tid = new Date(data.fejl.tid).toLocaleString('da-DK', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
            el('kmFejl').textContent = `Mails kunne ikke sendes ${tid}. ${data.fejl.tekst}`;
        }
        el('kmKnapper').hidden = !o || retter;
        el('kmStart').hidden = !!o || retter;
        f.hidden = !retter;
    }

    function tegnUdbyder() {
        const valgt = f.elements.udbyder.value, u = data.udbydere.find(x => x.id === valgt);
        const anden = valgt === 'anden', h = HJAELP[valgt];
        el('kmHost').hidden = el('kmPort').hidden = !anden;
        f.elements.host.required = anden;
        el('kmKodeNavn').textContent = valgt === 'google' ? 'App-adgangskode' : 'Adgangskode til mailen';
        f.elements.loft.placeholder = u ? u.loft : '';
        el('kmHjaelp').hidden = !h;
        el('kmHjaelp').textContent = '';
        for (const linje of h || []) {
            const p = document.createElement('p');
            if (Array.isArray(linje)) {
                const a = document.createElement('a');
                a.href = linje[1]; a.target = '_blank'; a.rel = 'noopener'; a.textContent = linje[2];
                p.append(linje[0], a);
            } else p.textContent = linje;
            el('kmHjaelp').appendChild(p);
        }
    }

    function aabn() {
        const o = data.opsat, e = f.elements;
        retter = true;
        f.reset();
        e.navn.value = o ? o.navn : data.klubNavn;
        if (o) {
            e.adresse.value = o.adresse;
            e.udbyder.value = o.udbyder;
            e.host.value = o.udbyder === 'anden' ? o.host : '';
            e.port.value = String(o.port);
            e.bruger.value = o.bruger === o.adresse ? '' : o.bruger;
            e.loft.value = o.loft;
        }
        e.kode.required = !o;
        el('kmKodeHjaelp').textContent = o ? 'Tomt = den gemte bruges stadig.' : 'Gemmes krypteret og vises ikke igen.';
        tegnUdbyder();
        tegn();
        e.adresse.focus();
    }

    // Udbyderen findes ud fra adressen, så de fleste ikke skal kende den
    let spurgt = '';
    async function find() {
        const adresse = f.elements.adresse.value.trim();
        if (!adresse.includes('@') || adresse === spurgt || !f.elements.adresse.checkValidity()) return;
        spurgt = adresse;
        try {
            const r = await kald('/udbyder?adresse=' + encodeURIComponent(adresse));
            if (f.elements.adresse.value.trim() !== adresse) return;
            if (r.afvist) return besked('Den adresse kan ikke bruges', r.afvist);
            if (r.udbyder) { f.elements.udbyder.value = r.udbyder; f.elements.loft.value = ''; tegnUdbyder(); }
        } catch { /* klubben vælger selv */ }
    }

    // Kører et kald med knappen låst imens
    async function koer(knap, tekst, fn) {
        const foer = knap.textContent;
        knap.disabled = true;
        if (tekst) knap.textContent = tekst;
        try { await fn(); } catch (e) { besked('Det virkede ikke', e.message); } finally { knap.disabled = false; knap.textContent = foer; }
    }

    function gem() {
        const e = f.elements;
        return koer(el('kmGem'), 'Prøver mailen …', async () => {
            data = await kald('', 'PUT', Object.fromEntries(['adresse', 'udbyder', 'host', 'port', 'kode', 'navn', 'bruger', 'loft'].map(n => [n, e[n].value])));
            retter = false;
            f.reset();
            tegn();
            AdminUI.kvittering(`Gemt. Der er sendt en testmail til ${data.opsat.adresse}`);
        });
    }

    async function start() {
        f = el('kmForm');
        try { data = await kald(); } catch (e) { el('kmIntro').textContent = e.message; return; }
        const valg = f.elements.udbyder;
        valg.textContent = '';
        valg.append(new Option('Vælg …', ''), ...data.udbydere.map(u => new Option(u.navn, u.id)));
        valg.addEventListener('change', () => { f.elements.loft.value = ''; tegnUdbyder(); });
        f.elements.adresse.addEventListener('change', find);
        f.addEventListener('submit', (e) => { e.preventDefault(); gem(); });
        el('kmStart').addEventListener('click', aabn);
        el('kmRet').addEventListener('click', aabn);
        el('kmFortryd').addEventListener('click', () => { retter = false; tegn(); });
        el('kmTest').addEventListener('click', () => koer(el('kmTest'), 'Sender …', async () => {
            data = await kald('/test', 'POST');
            tegn();
            AdminUI.kvittering(`Testmailen er sendt til ${data.opsat.adresse}`);
        }));
        el('kmFjern').addEventListener('click', async () => {
            if (!await window.showConfirm('Brug BadmintonApps mail igen?', 'Klubbens adgangskode til mailen slettes, og mails til medlemmerne sendes fra BadmintonApps egen adresse.', 'Skift')) return;
            koer(el('kmFjern'), null, async () => { data = await kald('', 'DELETE'); tegn(); AdminUI.kvittering('Klubbens egen mail er fjernet'); });
        });
        tegn();
    }

    window.KlubMail = { start };
})();
