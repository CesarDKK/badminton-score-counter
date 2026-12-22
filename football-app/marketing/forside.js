/* ── Sproglag (da/en) — dansk er standard, valget gemmes i localStorage ── */
(function () {
    const STORAGE_KEY = 'football_lang';
    const M = {
        'meta.title': {
            da: 'FootballApp.dk — Turneringsstyring til din klub',
            en: 'FootballApp.dk — Tournament management for your club' },
        'meta.desc': {
            da: 'FootballApp.dk — Turneringsstyring til fodboldklubber. Puljer med automatisk stilling, cup-brackets med seedning, live scoreboard og eget klub-subdomæne.',
            en: "FootballApp.dk — Tournament management for football clubs. Pools with automatic standings, seeded cup brackets, a live scoreboard and your club's own subdomain." },
        'nav.demo': { da: 'Åben demo →', en: 'Open demo →' },
        'hero.badge': { da: 'Bygget til fodboldklubber', en: 'Built for football clubs' },
        'hero.h1': {
            da: 'Turneringsstyring til<br><span class="accent">din fodboldklub</span>',
            en: 'Tournament management<br><span class="accent">for your football club</span>' },
        'hero.p': {
            da: 'Opret puljer og cups på få minutter, tast resultater fra telefonen og lad spillere og tilskuere følge <strong>stillinger og brackets live</strong> — på klubbens eget scoreboard.',
            en: "Set up pools and cups in minutes, enter results from your phone, and let players and spectators follow <strong>standings and brackets live</strong> — on your club's own scoreboard." },
        'hero.url': { da: 'jeresklub.footballapp.dk', en: 'yourclub.footballapp.dk' },
        'cta.tryDemo': { da: 'Prøv demoen', en: 'Try the demo' },
        'cta.seeFeatures': { da: 'Se funktioner', en: 'See features' },
        'show.tag': { da: 'Turneringsdagen', en: 'Tournament day' },
        'show.h2': { da: 'Fra puljespil til pokal', en: 'From group stage to trophy' },
        'show.sub': {
            da: 'Programmet genereres automatisk, stillingerne regner sig selv ud, og vinderne rykker videre i bracketet — I skal bare taste resultaterne.',
            en: 'The schedule generates itself, the standings compute themselves, and winners advance through the bracket — all you do is enter the results.' },
        'show.pools.kicker': { da: 'Puljespil', en: 'Group stage' },
        'show.pools.h3': { da: 'Stillingen regner sig selv ud', en: 'Standings compute themselves' },
        'show.pools.p1': {
            da: 'Alle puljekampe genereres automatisk, når turneringen oprettes. Tast et resultat, og tabellen opdaterer point, målforskel og placeringer med det samme.',
            en: 'All pool matches are generated automatically when the tournament is created. Enter a result, and the table updates points, goal difference and positions instantly.' },
        'show.pools.p2': {
            da: 'Står to hold lige, afgør det indbyrdes opgør rækkefølgen — helt som i de store turneringer.',
            en: 'If two teams are level, the head-to-head result decides the order — just like the big tournaments.' },
        'show.cups.kicker': { da: 'Cup-fasen', en: 'Cup stage' },
        'show.cups.h3': { da: 'Vinderne rykker selv videre', en: 'Winners advance on their own' },
        'show.cups.p1': {
            da: 'Definér flere cups — A-cup til de bedste, B-cup til resten — og lad systemet seede holdene ud fra deres puljeplaceringer.',
            en: 'Define multiple cups — an A cup for the best, a B cup for the rest — and let the system seed the teams from their pool placements.' },
        'show.cups.p2': {
            da: 'Når en kamp afgøres, rykker vinderen automatisk frem til næste runde i bracketet, hele vejen til finalen.',
            en: 'When a match is decided, the winner automatically moves on to the next round of the bracket, all the way to the final.' },
        'feat.tag': { da: 'Funktioner', en: 'Features' },
        'feat.h2': { da: 'Bygget til stævnedagen', en: 'Built for match day' },
        'feat.g1': { da: 'Turneringen', en: 'The tournament' },
        'feat.wizard.h': { da: 'Opret alt i ét flow', en: 'Set up everything in one flow' },
        'feat.wizard.p': {
            da: 'En guidet opsætning tager jer gennem navn, puljer, hold og cups — hele turneringen står klar på få minutter.',
            en: 'A guided setup takes you through name, pools, teams and cups — the whole tournament is ready in minutes.' },
        'feat.pools.h': { da: 'Puljer med automatisk stilling', en: 'Pools with automatic standings' },
        'feat.pools.p': {
            da: 'Round robin-programmet genereres automatisk, og tabellen viser kampe, sejre, målforskel og point — opdateret efter hvert resultat.',
            en: 'The round-robin schedule is generated automatically, and the table shows games, wins, goal difference and points — updated after every result.' },
        'feat.brackets.h': { da: 'Cup-brackets med seedning', en: 'Seeded cup brackets' },
        'feat.brackets.p': {
            da: 'Vælg hvilke puljeplaceringer der går i hvilken cup. Holdene seedes efter turneringsprincippet, så de bedste først kan mødes sent.',
            en: 'Choose which pool placements go into which cup. Teams are seeded tournament-style, so the best can only meet late.' },
        'feat.advance.h': { da: 'Automatisk avancement', en: 'Automatic advancement' },
        'feat.advance.p': {
            da: 'Når en cup-kamp afgøres, sættes vinderen automatisk ind i næste runde. Ingen manuel flytning — og ingen uafgjorte i knockout-fasen.',
            en: 'When a cup match is decided, the winner is placed in the next round automatically. No manual moving — and no draws in the knockout stage.' },
        'feat.points.h': { da: 'Jeres eget pointsystem', en: 'Your own points system' },
        'feat.points.p': {
            da: 'Standard er 3-1-0, men I bestemmer selv, hvor mange point en sejr, uafgjort og et nederlag giver.',
            en: 'The default is 3-1-0, but you decide how many points a win, a draw and a loss are worth.' },
        'feat.h2h.h': { da: 'Indbyrdes opgør afgør', en: 'Head-to-head tiebreak' },
        'feat.h2h.p': {
            da: 'Står hold lige på point, målforskel og scorede mål, afgør deres indbyrdes kampe. Er de stadig helt lige, vælger I selv rækkefølgen.',
            en: 'If teams are level on points, goal difference and goals scored, their head-to-head matches decide. If they are still level, you choose the order.' },
        'feat.g2': { da: 'Live på dagen', en: 'Live on the day' },
        'feat.scoreboard.h': { da: 'Offentligt scoreboard', en: 'Public scoreboard' },
        'feat.scoreboard.p': {
            da: 'Del ét link, og alle kan følge puljetabeller, resultater og brackets — uden login. Hæng en skærm op i klubhuset, eller lad folk kigge med på telefonen.',
            en: 'Share one link and everyone can follow pool tables, results and brackets — no login. Hang a screen in the clubhouse, or let people follow along on their phones.' },
        'feat.live.h': { da: 'Opdateres live', en: 'Updates live' },
        'feat.live.p': {
            da: 'Resultater slår igennem på alle skærme få sekunder efter, de er tastet — ingen genindlæsning, ingen ventetid.',
            en: "Results show up on every screen seconds after they're entered — no reloading, no waiting." },
        'feat.phone.h': { da: 'Tast fra telefonen', en: 'Enter from your phone' },
        'feat.phone.p': {
            da: 'Resultater registreres direkte fra mobilen ved banen. Admin-siden fungerer lige godt på telefon, tablet og computer.',
            en: 'Results are entered straight from a phone at the pitch. The admin page works just as well on phone, tablet and computer.' },
        'feat.bigscreen.h': { da: 'Læseligt på storskærm', en: 'Readable on the big screen' },
        'feat.bigscreen.p': {
            da: 'Det mørke design med store tal og holdlogoer står skarpt på projektor og TV — også fra den anden ende af hallen.',
            en: 'The dark design with large numbers and team logos stands out on projectors and TVs — even from the far end of the hall.' },
        'feat.g3': { da: 'Jeres klub', en: 'Your club' },
        'feat.subdomain.h': { da: 'Eget klub-subdomæne', en: 'Your own club subdomain' },
        'feat.subdomain.p': {
            da: 'Klubben får sit eget <code>jeresklub.footballapp.dk</code> med egne turneringer og egne admin-brugere — helt adskilt fra andre klubber.',
            en: 'Your club gets its own <code>yourclub.footballapp.dk</code> with its own tournaments and admin users — fully separated from other clubs.' },
        'feat.flags.h': { da: '255 landeflag med fra start', en: '255 national flags included' },
        'feat.flags.p': {
            da: 'Holder I mini-VM, ligger alle nationsflag klar i logo-biblioteket. Upload også klubbens egne holdlogoer, så de er lige ved hånden næste gang.',
            en: "Hosting a mini World Cup? Every national flag is ready in the logo library. Upload your own team logos too, so they're at hand next time." },
        'feat.admins.h': { da: 'Flere administratorer', en: 'Multiple admins' },
        'feat.admins.p': {
            da: 'Opret flere admin-brugere, så I kan dele arbejdet på stævnedagen — én ved hver bane, alle taster i samme turnering.',
            en: 'Create several admin users and share the work on match day — one at every pitch, all entering into the same tournament.' },
        'feat.login.h': { da: 'Sikker klub-login', en: 'Secure club login' },
        'feat.login.p': {
            da: 'Kun klubbens egne administratorer kan oprette turneringer og taste resultater. Tilskuere ser alt — men kan ikke ændre noget.',
            en: "Only your club's own admins can create tournaments and enter results. Spectators see everything — but can't change anything." },
        'start.tag': { da: 'Kom igang', en: 'Get started' },
        'start.h2': { da: 'Klar før næste stævne', en: 'Ready before your next tournament' },
        'start.s1.h': { da: 'Skriv til os', en: 'Write to us' },
        'start.s1.p': {
            da: 'Send en mail til <a href="mailto:info@footballapp.dk">info@footballapp.dk</a>, så opretter vi klubben med jeres eget subdomæne og admin-login.',
            en: 'Send an email to <a href="mailto:info@footballapp.dk">info@footballapp.dk</a> and we\'ll set up your club with its own subdomain and admin login.' },
        'start.s2.h': { da: 'Opret turneringen', en: 'Create the tournament' },
        'start.s2.p': {
            da: 'Den guidede opsætning tager jer gennem puljer, hold og cups. Tilføj logoer fra biblioteket — eller upload jeres egne.',
            en: 'The guided setup takes you through pools, teams and cups. Add logos from the library — or upload your own.' },
        'start.s3.h': { da: 'Spil', en: 'Play' },
        'start.s3.p': {
            da: 'Del scoreboard-linket, tast resultaterne fra banen, og lad stillinger og brackets køre sig selv — hele vejen til finalen.',
            en: 'Share the scoreboard link, enter results from the pitch, and let standings and brackets run themselves — all the way to the final.' },
        'start.selfhost': {
            da: 'Løsningen er gratis at bruge, hvis I kører den på jeres egen server. Ønsker I fuld funktionalitet, skal I oprettes på vores centrale løsning. Vi hjælper også gerne med installation og valg af hardware — <a href="mailto:info@footballapp.dk">skriv til os</a>.',
            en: "The solution is free to use if you run it on your own server. For full functionality, you'll need an account on our hosted service. We're also happy to help with installation and choice of hardware — <a href=\"mailto:info@footballapp.dk\">write to us</a>." },
        'cta.h2': { da: 'Klar til næste turnering?', en: 'Ready for your next tournament?' },
        'cta.sub': {
            da: 'Prøv demoen med det samme — eller skriv til os, så er klubben i gang på ingen tid.',
            en: 'Try the demo right away — or write to us, and your club will be up and running in no time.' },
        'cta.writeUs': { da: 'Skriv til os', en: 'Write to us' },
        'cta.mail': {
            da: 'Spørgsmål? <a href="mailto:info@footballapp.dk">info@footballapp.dk</a>',
            en: 'Questions? <a href="mailto:info@footballapp.dk">info@footballapp.dk</a>' },
    };

    let lang = localStorage.getItem(STORAGE_KEY);
    const urlLang = new URLSearchParams(window.location.search).get('lang');
    if (urlLang === 'da' || urlLang === 'en') lang = urlLang;
    if (lang !== 'da' && lang !== 'en') lang = 'da';

    function t(key) {
        const e = M[key];
        return e ? (e[lang] || e.da) : key;
    }

    function apply() {
        document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
        document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
        document.title = t('meta.title');
        const desc = document.querySelector('meta[name="description"]');
        if (desc) desc.setAttribute('content', t('meta.desc'));
        document.documentElement.lang = lang;
        renderSwitch();
    }

    function set(l) {
        lang = l;
        localStorage.setItem(STORAGE_KEY, l);
        apply();
    }

    function renderSwitch() {
        const host = document.getElementById('langSwitch');
        if (!host) return;
        host.innerHTML = '';
        ['da', 'en'].forEach((l) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = l.toUpperCase();
            btn.className = l === lang ? 'active' : '';
            btn.setAttribute('aria-pressed', l === lang ? 'true' : 'false');
            btn.addEventListener('click', () => set(l));
            host.appendChild(btn);
        });
    }

    apply();
})();
