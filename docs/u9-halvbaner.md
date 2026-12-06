# U9-halvbaner — afklaret specifikation (udkast)

Status: afklaret med ejeren 2026-12-06. Endnu ikke bygget.

## Formål
U9 spiller single på halv bane. En almindelig bane deles i to, så der kan spilles
to kampe samtidig. Det bruges kun ved holdkampe og turneringer.

## Beslutninger
| Emne | Beslutning |
|---|---|
| Model | En U9-bane deles i to **halvbaner**. Hver halvbane opfører sig som en almindelig bane med egen stilling, egen tæller, egen QR og egen historik. |
| Navne | **Bane 3A / 3B** på TV, tablet, admin, oversigt og live. |
| Opsætning | Admin slår "U9-bane" til og fra for en eller flere baner. Det gælder, til admin slår det fra igen. Det er ikke knyttet til en holdkamp eller turnering. |
| U9-genkendelse | Ingen automatik. Admin markerer banerne, fordi ikke alle U9-holdkampe skal bruge halvbaner. |
| Kontrol ved placering | Systemet ved ikke, hvad en U9-kamp er. Der advares derfor kun ved det, det kan se: en **double** lagt på en halvbane. Admin vælger så en anden bane eller gør banen hel igen. |
| Tablet | Tablet på bane 3 tæller altid **3A**. 3B tælles med telefon via QR. Android-appen og adgangslinks til `court/3` kører uændret og lander på 3A. |
| TV | Et TV-link til bane 3 viser **begge kampe**: 3A i venstre side og 3B i højre. Skriftstørrelsen skaleres automatisk, så lange navne passer i halv bredde. |
| Spejlvending | Admin kan markere et TV-link som **spejlvendt**. Til TV'et i modsatte ende af banen. Her spejles *alt*: 3B står til venstre og 3A til højre, og spillerne i hver kamp bytter også side, så det passer med det, man ser fra den ende. |
| Ledig halvdel på TV | 3A viser "Ledig" og sidste resultat. 3B viser QR-kode til telefontælling. Den eksisterende indstilling `hide_tv_qr` respekteres. |
| Pointregler | Halvbanerne arver banens spilform (15/21). |
| Slå fra | Kan ikke slås fra, mens en kamp er i gang på en halvdel. Banen bliver hel, når begge halvdele er ledige. |
| Oversigt og live | Et kort pr. bane, delt i to (3A \| 3B). Grid-layoutet bevares. |
| badmintonplanner | Ingen kobling. planner.badmintonapp.dk er kun til planlægning af Tournament Software. |

## Antagelser (ikke spurgt endnu, rettes hvis forkert)
- Ur-tælling (6-cifret kode) virker pr. halvbane ligesom på en hel bane.
- Holdkamp- og turneringskampe kan tildeles 3A og 3B i banevælgeren på samme måde som hele baner.
- Sponsorbannere pr. bane vises ikke på et delt TV, mens begge halvdele er i brug. Der er ikke plads.
- Pausetimer og "sidste resultat" håndteres pr. halvbane.
- Halvbaner tæller ikke med i `court_count` (max 20). Banen er stadig én fysisk bane.

## Teknisk retning (til implementering)
- I dag er "én kamp pr. bane" bygget ind i skemaet. Eksempler: `game_states.court_id` er UNIQUE, og `last_finished_matches` har `court_id` som PK.
- Halvbaner oprettes derfor som egne rækker i `courts` med reference til den fysiske bane og halvdel (A/B). Al eksisterende logik pr. bane (SSE, ejerskab, QR, historik) virker så uændret.
- Halvbanerne får interne banenumre, som brugeren ikke ser. På skærmen vises "3A/3B".
- 3A kan genbruge bane 3's egen række. Så bliver eksisterende tablets og links ikke brudt.
- Nyt flag på `device_tokens`: `spejlvendt`.
- TV-siden får en delt visning, når banen er en U9-bane. Den abonnerer på begge halvbaners SSE.
