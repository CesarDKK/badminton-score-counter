# U9-halvbaner

Status: afklaret med ejeren 2026-12-06 (2. runde efter designskitser) og bygget
samme dag, inkl. spejlvending pr. skærm, halvbane på telefonen (3B), deling fra
tablettens menu og stor pausenedtælling på det delte TV.

## Formål
U9 spiller single på halv bane. En almindelig bane deles i to, så der kan spilles
to kampe samtidig. Det bruges kun ved holdkampe og turneringer.

## Beslutninger
| Emne | Beslutning |
|---|---|
| Model | En U9-bane deles i to **halvbaner**. Hver halvbane opfører sig som en almindelig bane med egen stilling, egen tæller, egen QR og egen historik. |
| Navne | **Bane 3A / 3B** på TV, tablet, admin, oversigt og live. |
| Opsætning | Bruges sjældent, så det fylder ikke i admin. Admin slår det til med kontakten **"U9-halvbane (del i 3A/3B)"** i banens skuffe på Oversigt (tryk på banen), under Double-tilstand og Spiltilstand. Når det er slået til, får banekortet et lille "U9"-mærke. Der er ikke et eget panel. Banens egen tablet kan også dele banen (og gøre den hel) fra sin menu ("Del banen til U9"), så de i hallen kan gøre det uden en admin — ikke QR-telefonen og ikke andre baners tablets. I turneringstilstand vises knappen ikke (og serveren afviser), for der er det admin, der bestemmer, om banen er U9. Telefonen på 3B viser en halv bane (3B nederst, 3A tonet ned øverst). |
| Automatisk nulstilling | Er der ikke tildelt eller startet en kamp på nogen af halvdelene i **2 timer**, bliver banen automatisk en normal bane igen, så ikke-U9-spillere kan bruge den. |
| U9-genkendelse | Ingen automatik. Admin markerer banerne, fordi ikke alle U9-holdkampe skal bruge halvbaner. |
| Kontrol ved placering | Systemet ved ikke, hvad en U9-kamp er. Der advares derfor kun ved det, det kan se: en **double** lagt på en halvbane. Admin vælger så en anden bane eller gør banen hel igen. |
| Ur-tælling | **Ikke muligt** på en opdelt U9-bane. |
| Tablet | Tablet på bane 3 tæller altid **3A**. 3A er altid den øverste halvdel på tabletten. Banetegningen ændres, så kun 3A's halvdel er aktiv, og 3B's halvdel er nedtonet med "Tælles med telefon". 3B tælles med telefon via QR. Android-appen og adgangslinks til `court/3` kører uændret og lander på 3A. |
| TV | Et TV-link til bane 3 viser **begge kampe**: 3A i venstre side og 3B i højre. Skriftstørrelsen skaleres automatisk, så lange navne passer i halv bredde. |
| Spejlvending | Admin markerer en **skærm** som **spejlvendt** under Adgangslinks → "Skærme på dette link". Til TV'et i modsatte ende af banen; begge TV'er kan bruge det samme link (skærmen kendes på kiosk-PC'ens navn). Skærmen skifter selv inden for 20 sekunder. Kun halvdelene bytter plads: 3B står til venstre og 3A til højre. Spillerne i hver kamp bytter **ikke** plads (op/ned), så tilskuere og den, der tæller ved nettet, ser samme rækkefølge på begge skærme. Der er **ingen** spejlvendt-markering på skærmen, hverken banner eller mærke. Det kan kun ses i admin. |
| Ledig halvdel på TV | 3A viser "Ledig" og sidste resultat. 3B viser QR-kode til telefontælling. Den eksisterende indstilling `hide_tv_qr` respekteres. |
| QR under kamp | En lille QR står i 3B's header under kampen, så tællingen kan genoptages fra en anden telefon. |
| Begge ledige | TV'et bliver på den delte ledig-visning. Det skifter ikke til sponsor-slideshow. |
| Pointregler | Halvbanerne arver banens spilform (15/21). |
| Slå fra | Kan ikke slås fra, mens en kamp er i gang på en halvdel. Admin kan i stedet vælge **"Gør hel, når 3B er færdig"**, så banen bliver hel af sig selv, når begge halvdele er ledige. |
| Oversigt og live | Et kort pr. bane, delt i to (3A \| 3B). Grid-layoutet bevares. |
| badmintonplanner | Ingen kobling. planner.badmintonapp.dk er kun til planlægning af Tournament Software. |

## Antagelser (ikke spurgt endnu, rettes hvis forkert)
- Holdkamp- og turneringskampe kan tildeles 3A og 3B i banevælgeren på samme måde som hele baner.
- Sponsorbanner og bundlinje vises ikke på et delt TV. Der er ikke plads.
- Pausetimer og "sidste resultat" håndteres pr. halvbane.
- Halvbaner tæller ikke med i `court_count` (max 20). Banen er stadig én fysisk bane.

## Teknisk retning (til implementering)
- I dag er "én kamp pr. bane" bygget ind i skemaet. Eksempler: `game_states.court_id` er UNIQUE, og `last_finished_matches` har `court_id` som PK.
- Halvbaner oprettes derfor som egne rækker i `courts` med reference til den fysiske bane og halvdel (A/B). Al eksisterende logik pr. bane (SSE, ejerskab, QR, historik) virker så uændret.
- Halvbanerne får interne banenumre, som brugeren ikke ser. På skærmen vises "3A/3B".
- 3A kan genbruge bane 3's egen række. Så bliver eksisterende tablets og links ikke brudt.
- Spejlvendt pr. skærm: tabellen `skaerm_spejl` (migration 062, link + skærmnavn). Svaret på skærmens livstegn siger, om den er spejlvendt. (Kolonnen `device_tokens.spejlvendt` fra migration 061 bruges ikke længere.)
- TV-siden får en delt visning, når banen er en U9-bane. Den abonnerer på begge halvbaners SSE.
- Double kan ikke slås til på en delt bane: kontakten i banens skuffe er låst, og `PUT /api/courts/:id` afviser (409 `halvbane_double`), medmindre det er bekræftet (`tilladDoubleHalvbane`). En double, der allerede står på banen, må gemmes igen.
- "Del banen til U9" fra tabletten (`PUT /api/courts/:id/u9/tablet`): banens egen faste tablet (court/N) eller en klub-admin; ikke i turneringstilstand.
- "Stående visning" findes ikke på en halvbane (den er bygget til den hele bane).
- Pausen på det delte TV: en stor nedtælling erstatter pointene i halvdelen; stillingen midt i sættet står i sættets egen boks.

## Designskitser
Fable lavede skitser 2026-12-06. Ændringer i forhold til dem:
- Ingen spejlvendt-markering på TV'et.
- Spillerne bytter ikke op/ned på det spejlvendte TV.
- U9-panelet øverst i Baneoversigt erstattes af en kontakt, når man åbner banen.
- Ingen ur-kode på 3B.
