/* Nyheder til klubberne — vises på siden Nyheder i admin (js/nyheder.js).
 *
 * Skriv kun det, en klub kan SE, BRUGE eller SKAL GØRE. Ikke interne rettelser,
 * sikkerhed, serverdrift, super-admin eller småjusteringer. Flere små ting fra
 * samme uge samles til én nyhed. Se CLAUDE.md ("Nyheder til klubberne").
 *
 * Nyeste øverst. Hver nyhed:
 *   id       — unik, små bogstaver og bindestreger (ændres aldrig: "set" huskes på den)
 *   dato     — 'ÅÅÅÅ-MM-DD', dagens danske dato — aldrig en kommende dag. Ret den ved merge, hvis dagen er skiftet
 *   titel    — én linje, højst 80 tegn
 *   tekst    — 1–2 sætninger om, hvad det betyder for klubben (højst 320 tegn)
 *   hvor     — valgfri: { tekst: 'Indstillinger → TV-skærme', href: 'settings.html#tv-skaerme' }
 *   handling — valgfri: true, når klubben selv skal gøre noget (mærket "Kræver handling").
 *              TV'er, der ikke har opdateret sig selv, findes automatisk — skriv ikke en nyhed om det.
 *
 * deploy.sh viser den øverste nyheds dato og titel: hold "dato:" og "titel:" på hver sin linje.
 */
(function (rod, nyheder) {
    if (typeof module === 'object' && module.exports) module.exports = nyheder;
    else rod.NYHEDER = nyheder;
})(typeof self !== 'undefined' ? self : this, [
    {
        id: 'inaktive-brugere',
        dato: '2026-12-28',
        titel: 'Brugere, der ikke bruges, slettes efter 3 år',
        tekst: 'En bruger, der ikke har logget ind i 3 år, slettes automatisk. Siden Brugere viser datoen 60 dage før, og brugeren bliver, hvis der logges ind inden. Der er altid mindst én tilbage, som kan styre brugerne.',
        hvor: { tekst: 'Brugere i menuen', href: 'admin.html#brugere' }
    },
    {
        id: 'dommertilstand',
        dato: '2026-12-26',
        titel: 'Kort, bolde og skader, når der er dommer på kampen',
        tekst: 'Slå dommer til for en holdkamp, en turnering eller kun én kamp. Tabletten får knapper til gult og rødt kort, bolde, skade og en spiller, der trækker sig, og alt står på dommersedlen. Efter ét gult kort er det næste rødt, som i reglerne. Ved andre kampe slås det til under tandhjulet på tabletten.',
        hvor: { tekst: 'Holdkamp', href: 'admin.html#holdkamp' }
    },
    {
        id: 'tael-en-kamp',
        dato: '2026-12-23',
        titel: 'Tæl en kamp i en hal uden tæller',
        tekst: 'Er I på udebane, hvor der ikke er en tæller, kan alle tælle kampen på deres egen telefon på badmintonapp.dk/tael. Skriv navnene og tæl — uden login, og den virker også, hvis nettet forsvinder. Resultatet gemmes ikke, men kan deles i en besked.',
        hvor: { tekst: 'badmintonapp.dk/tael' }
    },
    {
        id: 'login-til-admin',
        dato: '2026-12-23',
        titel: 'Når I logger ind, lander I i admin',
        tekst: 'Før kom I til banevalget og skulle videre derfra. Skal I vælge en bane eller en TV-skærm, står "Til banevalg" nederst i menuen. Links til tablets og TV virker som før.',
        hvor: { tekst: 'Oversigt i menuen', href: 'admin.html#oversigt' }
    },
    {
        id: 'papirkurv',
        dato: '2026-12-23',
        titel: 'Slettede turneringer og holdkampe kan hentes tilbage',
        tekst: 'Sletter I en turnering eller holdkamp ved en fejl, ligger den i papirkurven i 30 dage med alle kampe og resultater. Knappen står nederst på Turnering, Holdkamp og Kamphistorik, når der ligger noget.',
        hvor: { tekst: 'Kamphistorik i menuen', href: 'admin.html#history' }
    },
    {
        id: 'tv-to-wifi',
        dato: '2026-12-23',
        titel: 'TV-skærme kan have to WiFi-net og skifter selv',
        tekst: 'Skal hallen have nyt WiFi, eller flytter I skærmene mellem to haller, så skriv begge net, når I henter kiosk.conf. Skærmen bruger det andet, når det første ikke virker. En skærm, der allerede kører, skal have den nye fil fra USB-nøglen eller på SD-kortet.',
        hvor: { tekst: 'Tablets og TV i menuen', href: 'admin.html#device-tokens' }
    },
    {
        id: 'holdkamp-telefon',
        dato: '2026-12-23',
        titel: 'Styr holdkampen fra telefonen',
        tekst: 'Holdkamp-siden er lavet om til telefon: følg kampene, og sæt den næste på en ledig bane med to tryk. Rammer I forkert, kan kampen flyttes, til den begynder. Er der flere holdkampe i gang, skifter I mellem dem øverst.',
        hvor: { tekst: 'Holdkamp i menuen', href: 'admin.html#holdkamp' }
    },
    {
        id: 'u9-halvbaner',
        dato: '2026-12-22',
        titel: 'U9: del en bane i to, og spil to kampe på samme tid',
        tekst: 'Bane 3 bliver for eksempel til 3A og 3B med hver sin single. Tabletten tæller 3A, en telefon tæller 3B via QR-koden på TV\'et, og TV\'et viser begge kampe. Tryk på banen i Oversigt, eller brug tablettens menu. Banen bliver hel igen af sig selv efter 2 timer uden kampe.',
        hvor: { tekst: 'Oversigt i menuen', href: 'admin.html#oversigt' }
    },
    {
        id: 'dommerseddel',
        dato: '2026-12-22',
        titel: 'Se kampen point for point på en dommerseddel',
        tekst: 'Kampe, der tælles på tablet, telefon eller ur, får nu en dommerseddel, der viser hvem der vandt hvert point, og hvem der servede. Den står i Kamphistorik og i tablettens menu og ses kun af klubben. Kampe fra før i dag og indtastede resultater har ingen.',
        hvor: { tekst: 'Kamphistorik i menuen', href: 'admin.html#history' }
    },
    {
        id: 'livestream-samtykke',
        dato: '2026-12-22',
        titel: 'Livestream: bedre styr på, hvilke kampe der sendes',
        tekst: '"Send hele dagen" spørger nu, om alle har sagt ja. Turneringskampe, der sendes, kan stoppes på tabletten, og hver kamp får sin egen video. Glemte I fluebenet "Ungdomsholdkamp", kan det rettes under Holdkamp, også mens der spilles.',
        hvor: { tekst: 'Livestream i menuen', href: 'admin.html#livestream' }
    },
    {
        id: 'skade-wo-baneforbrug',
        dato: '2026-12-22',
        titel: 'Skade og W.O. på tabletten, og opsamling efter turneringer',
        tekst: 'Holdkampe og turneringskampe kan nu afsluttes med skade eller W.O. i tablettens menu. Kamphistorik viser en opsamling efter hver turnering, og en holdkamps resultat kan kopieres til holdets chat.',
        hvor: { tekst: 'Kamphistorik i menuen', href: 'admin.html#history' }
    },
    {
        id: 'tablet-uden-net',
        dato: '2026-12-22',
        titel: 'Tabletten kan tælle videre, når nettet falder ud',
        tekst: 'Point og resultater gemmes nu på tabletten og sendes, når nettet er tilbage — også hvis siden genindlæses imens. Skærmen efter kampen viser, om resultatet er sendt.'
    },
    {
        id: 'holdleder-foraeldre-ser-udtagne',
        dato: '2026-12-21',
        titel: 'Holdleder: forældre ser først opstillingen tæt på kampstart',
        tekst: 'På holdets link står der nu kun, hvem der er udtaget til kampen. Selve opstillingen vises 15 minutter før kampstart. Klubben kan vælge et andet tidspunkt eller vise den med det samme.',
        hvor: { tekst: 'Indstillinger → Holdleder', href: 'settings.html#holdleder' }
    },
    {
        id: 'kontrolcenter-hele-skaermen',
        dato: '2026-12-18',
        titel: 'Turneringens kontrolcenter bruger hele skærmen',
        tekst: 'Banerne fordeler sig nu, så de fylder skærmen: 5 baner står som 3 + 2 i fuld højde, og 7–10 baner kan stå uden at rulle på en stor skærm. Navne og stilling bliver større, når der er plads.',
        hvor: { tekst: 'Turnering i menuen', href: 'admin.html#tournament' }
    },
    {
        id: 'turnering-afmeldte-walkover',
        dato: '2026-12-18',
        titel: 'Afmeldte spillere fra Tournament Software giver walkover',
        tekst: 'Er en spiller meldt fra i Tournament Software, står kampen nu som walkover til modstanderen i stedet for "?" og ligger ikke i køen til banerne. Er begge spillere meldt fra, importeres kampen ikke.',
        hvor: { tekst: 'Turnering i menuen', href: 'admin.html#tournament' }
    },
    {
        id: 'turneringstilstand-automatisk',
        dato: '2026-12-18',
        titel: 'Turneringstilstand slås til og fra af sig selv',
        tekst: 'Når I opretter en turnering, skjules "Ryd banen", "Skift til double" m.m. på tabletterne, til turneringen er afsluttet eller slettet. I vælger selv, om QR-koden skal blive på TV\'et, og begge dele kan ændres undervejs på Turnering-siden. Holdkampe er som før.',
        hvor: { tekst: 'Turnering i menuen', href: 'admin.html#tournament' }
    },
    {
        id: 'resten-af-admin',
        dato: '2026-12-17',
        titel: 'Resten af admin er lagt om',
        tekst: 'Tablets og TV, Brugere, Sponsorer og Kamphistorik er nu overskuelige lister — tryk på en linje for at rette. Indstillinger vises ét emne ad gangen, og Tema er flyttet derind. Siden Spillere er fjernet, fordi den ikke blev brugt: navnene kommer fra importen eller tastes ind.',
        hvor: { tekst: 'Indstillinger → Tema', href: 'settings.html#tema' }
    },
    {
        id: 'oversigt-og-holdkamp',
        dato: '2026-12-17',
        titel: 'Ny Oversigt og Holdkamp i admin',
        tekst: 'Oversigt viser øverst, hvad der kræver handling: et resultat, der mangler, et TV, der ikke svarer, eller en tablet med lav strøm. Tryk på en bane for at rette den. Holdkampen er nu én tabel, hvor alt rettes under "Ret".',
        hvor: { tekst: 'Oversigt i menuen', href: 'admin.html#oversigt' }
    },
    {
        id: 'holdleder',
        dato: '2026-12-17',
        titel: 'Holdleder: sæt ungdomsholdene i admin',
        tekst: 'Holdlederne kan krydse af, hvem der kan spille, og få hjælp til en lovlig opstilling. Forældrene kan få et link til holdets kalender. Første gang: vælg jeres klub under Indstillinger, og giv holdlederne adgang til Holdleder under Brugere.',
        hvor: { tekst: 'Indstillinger → Holdleder', href: 'settings.html#holdleder' }
    },
    {
        id: 'menu-i-siden',
        dato: '2026-12-17',
        titel: 'Admin har fået en fast menu i siden',
        tekst: 'Alle sider i admin har nu samme menu til venstre og bruger hele skærmens bredde. "Adgangslinks" hedder nu "Tablets og TV", og Nyheder har fået sin egen side. Hver bruger ser kun de sider, vedkommende har adgang til.'
    },
    {
        id: 'tv-vejledning-pc-pi',
        dato: '2026-12-10',
        titel: 'TV-skærme: hver sin vejledning til PC og Raspberry Pi',
        tekst: 'Laver I en ny TV-skærm, står der nu en trin-for-trin-vejledning til hver af dem med sin egen downloadknap og et afsnit om, hvad I gør, hvis noget går galt.',
        hvor: { tekst: 'Indstillinger → TV-skærme', href: 'settings.html#tv-skaerme' }
    },
    {
        id: 'brugere',
        dato: '2026-12-09',
        titel: 'Brugere: hver person sit eget login',
        tekst: 'Klubben kan selv oprette brugere og vælge, hvilke sider hver bruger må se. En ny bruger får en midlertidig kode og vælger sin egen ved første login.',
        hvor: { tekst: 'Brugere i menuen', href: 'admin.html#brugere' }
    },
    {
        id: 'livestream-side',
        dato: '2026-12-03',
        titel: 'Livestream-siden er ryddet op',
        tekst: 'Banerne med kamera står øverst med Kamera, Billede og YouTube hver for sig. Baner uden kamera står samlet for sig, og de fælles indstillinger ligger foldet sammen nederst.',
        hvor: { tekst: 'Livestream i menuen', href: 'admin.html#livestream' }
    },
    {
        id: 'taeller-pause-kampslut',
        dato: '2026-12-02',
        titel: 'Tabletten: vundet sæt går direkte til pausen',
        tekst: 'Pausen viser, hvem der vandt sættet, uden en ekstra dialog først. Den store kampslut-skærm kommer nu også ved almindelige kampe, ikke kun ved holdkamp og turnering.'
    },
    {
        id: 'manuelle-resultater',
        dato: '2026-12-02',
        titel: 'Resultater, der tastes ind, tjekkes efter reglerne',
        tekst: 'Skriver I et resultat ind i hånden under Holdkamp eller Turnering, siger admin fra, hvis sættene ikke kan ende sådan efter reglerne. Det fanger tastefejl, før de havner i resultatlisten.'
    },
    {
        id: 'turnering-kontrolcenter',
        dato: '2026-12-01',
        titel: 'Turnering: alt samlet i ét kontrolcenter',
        tekst: 'Turneringssiden viser hele turneringen i fuld bredde med en kø af næste kamp pr. bane og en liste over resultater, der skal tastes i Tournament Software. Navnefelterne foreslår turneringens spillere med klub.',
        hvor: { tekst: 'Turnering i menuen', href: 'admin.html#tournament' }
    },
    {
        id: 'turnering-program-mobil',
        dato: '2026-11-27',
        titel: 'Turneringsprogrammet på telefonen',
        tekst: 'Åbner spillerne oversigten på en telefon under en turnering, får de fanerne Afsluttet, Nu og Program og kan søge deres eget navn frem. TV-skærmene ser ud som før.'
    },
    {
        id: 'tablet-batteri',
        dato: '2026-11-27',
        titel: 'Se tablets’ batteri i admin',
        tekst: 'Banekortene viser batteriet på klubbens tablets, så I kan se, hvis en er ved at løbe tør midt i en kampdag. Private telefoner, der tæller via QR-koden, vises ikke.',
        hvor: { tekst: 'Oversigt i menuen', href: 'admin.html' }
    }
]);
