"""Tests af CP-SAT-løseren på små håndlavede problemer. Køres med: python -m unittest -v"""
import threading
import time
import unittest

from solver import DAG, SKALA, dele_pr_dag, loes, loes_opdelt


def problem(kampe, **ekstra):
    p = {
        "version": 1, "slotMin": 30,
        "dage": [{"index": 0, "start": 540, "slut": 720, "baner": 2}],
        "kapacitet": {"faelles": [{"t": t, "baner": 2} for t in range(540, 720, 30)]},
        "kampe": kampe, "foer": [], "konflikter": [], "ikkeSamtidig": [], "haltid": [],
        "spillerGrupper": [], "maxDage": [], "maxKampePrDag": 10, "mangeKampe": [],
        "vaegte": {"ventetid": 1, "sluttid": 2, "tommeBaner": 0.1, "finalerSpredt": 0.2},
    }
    p.update(ekstra)
    return p


def kamp(i, tilladte=None, pulje="faelles", halv=False, raekke="U11 D", **ekstra):
    return {"id": f"k{i}", "raekke": raekke, "pulje": pulje, "halv": halv, "tilladte": list(range(540, 720, 30)) if tilladte is None else tilladte, "spillere": [], "erFinale": False, "hint": None, **ekstra}


class SolverTest(unittest.TestCase):
    def test_kapacitet_og_tidlig_pakning(self):
        r = loes(problem([kamp(i) for i in range(5)]), 5)
        self.assertEqual(r["status"], "OPTIMAL")
        tider = sorted(r["tider"].values())
        self.assertEqual(tider, [540, 540, 570, 570, 600], "to baner: to kampe pr. slot, pakket fra morgenen")

    def test_swiss_runde_samlet(self):
        # 4 kampe i en Swiss-runde på 4 baner: samme slot, selv om to andre kampe helst vil starte kl. 9
        kampe = [kamp(i) for i in range(6)]
        kap = {"faelles": [{"t": t, "baner": 4} for t in range(540, 720, 30)]}
        r = loes(problem(kampe, kapacitet=kap, swissSamlet=[{"kampe": [0, 1, 2, 3], "spaend": 0}]), 5)
        self.assertEqual(len({r["tider"][f"k{i}"] for i in range(4)}), 1, "runden i ét slot")
        r2 = loes(problem(kampe, kapacitet=kap, swissSamlet=[{"kampe": [0, 1, 2, 3, 4, 5], "spaend": 30}]), 5)
        tider = [r2["tider"][f"k{i}"] for i in range(6)]
        self.assertLessEqual(max(tider) - min(tider), 30, "6 kampe på 4 baner: højst to slots i træk")

    def test_swiss_runde_med_spaerrede_baner(self):
        # 4 kampe, 2 ledige baner hele dagen: ét slot er umuligt, men fra 9:00 må runden strække sig over to slots
        kampe = [kamp(i) for i in range(4)]
        self.assertEqual(loes(problem(kampe, swissSamlet=[{"kampe": [0, 1, 2, 3], "spaend": 0}]), 5)["status"], "INFEASIBLE")
        r = loes(problem(kampe, swissSamlet=[{"kampe": [0, 1, 2, 3], "spaend": 0, "spaendFra": [[600, 30]]}]), 5)
        self.assertEqual(sorted(r["tider"].values()), [600, 600, 630, 630], "kun fra det slot, hvor det er tilladt")

    def test_halve_baner_deler_en_bane(self):
        kampe = [kamp(0, halv=True), kamp(1, halv=True), kamp(2), kamp(3)]
        r = loes(problem(kampe, kapacitet={"faelles": [{"t": t, "baner": 2} for t in range(540, 720, 30)]}), 5)
        self.assertEqual(sorted(r["tider"].values()), [540, 540, 540, 570], "2 halve + 1 hel = 2 baner i første slot")

    def test_konflikt_og_raekkefoelge(self):
        kampe = [kamp(0), kamp(1), kamp(2)]
        r = loes(problem(kampe, konflikter=[[0, 1, 60, 0]], foer=[[1, 2, 30]]), 5)
        t = r["tider"]
        self.assertGreaterEqual(abs(t["k0"] - t["k1"]), 60)
        self.assertGreaterEqual(t["k2"], t["k1"] + 30)

    def test_reserveret_pulje_og_spaerret_kapacitet(self):
        kap = {"faelles": [{"t": t, "baner": 1} for t in range(540, 720, 30)], "U09 D": [{"t": t, "baner": 1 if t >= 600 else 0} for t in range(540, 720, 30)]}
        u9 = list(range(600, 720, 30))  # rækkens tidsrum (fra kl. 10:00), som klienten sender det
        kampe = [kamp(0, u9, pulje="U09 D", halv=True, raekke="U09 D"), kamp(1, u9, pulje="U09 D", halv=True, raekke="U09 D"), kamp(2), kamp(3)]
        r = loes(problem(kampe, kapacitet=kap), 5)
        t = r["tider"]
        self.assertEqual(r["status"], "OPTIMAL")
        self.assertGreaterEqual(min(t["k0"], t["k1"]), 600, "U9-puljen har først baner fra kl. 10:00")
        self.assertEqual(t["k0"], t["k1"], "to halve deler den ene reserverede bane")
        self.assertEqual(sorted([t["k2"], t["k3"]]), [540, 570], "én fælles bane")

    def test_overloeb_paa_fri_faelles_bane(self):
        # Fable-gennemgangen 2026-10-10 (K1): U11 D har 1 reserveret bane og 3 kampe, U13 M 1 kamp, 2 baner i 2 slots.
        # Tjek og planlæggeren lader den tredje U11 D-kamp bruge den frie fælles bane — det skal løseren også.
        tider = [540, 570]
        kap = {"faelles": [{"t": t, "baner": 1} for t in tider], "U11 D": [{"t": t, "baner": 1} for t in tider]}
        kampe = [kamp(i, tider, pulje="U11 D") for i in range(3)] + [kamp(3, tider, raekke="U13 M")]
        r = loes(problem(kampe, kapacitet=kap, dage=[{"index": 0, "start": 540, "slut": 600, "baner": 2}]), 5)
        self.assertEqual(r["status"], "OPTIMAL")
        self.assertEqual(sorted(r["tider"].values()), [540, 540, 570, 570])
        # Er den fælles bane optaget, er der stadig for lidt plads
        kampe.append(kamp(4, tider, raekke="U13 M"))
        self.assertEqual(loes(problem(kampe, kapacitet=kap, dage=[{"index": 0, "start": 540, "slut": 600, "baner": 2}]), 5)["status"], "INFEASIBLE")

    def test_overloeb_halve_deler_faelles_bane(self):
        # 3 halve U9-kampe på 1 reserveret bane: den tredje løber over og deler en fælles bane med en anden halv kamp
        kap = {"faelles": [{"t": 540, "baner": 1}], "U09 D": [{"t": 540, "baner": 1}]}
        kampe = [kamp(i, [540], pulje="U09 D", halv=True, raekke="U09 D") for i in range(3)] + [kamp(3, [540], halv=True, raekke="U09 C")]
        self.assertEqual(loes(problem(kampe, kapacitet=kap), 5)["status"], "OPTIMAL")

    def test_cupkamp_lige_efter_puljen(self):
        # Gennemgangen 2026-10-11 (B3): med vægten "cupVent" lægges cupkampen lige efter de kampe, den bygger på
        vaegte = {"ventetid": 0, "sluttid": 0, "tommeBaner": 0, "finalerSpredt": 0, "cupVent": 1}
        kampe = [kamp(0, tilladte=[540]), kamp(1, tilladte=[570, 600, 630, 660, 690])]
        r = loes(problem(kampe, foer=[[0, 1, 30]], cupVent=[[1, [0]]], vaegte=vaegte), 5)
        self.assertEqual(r["tider"]["k1"], 570)
        from solver import valider
        self.assertIsNotNone(valider(problem(kampe, cupVent=[[1, [7]]])))

    def test_saenket_net_foer_normalt(self):
        # U9/U11 (sænket net) før U13+ samme dag, så nettet kun hæves én gang (Jesper 2026-10-11)
        vaegte = {"ventetid": 0, "sluttid": 0, "tommeBaner": 0, "finalerSpredt": 0, "saenketNet": 1}
        kampe = [kamp(0, tilladte=[540, 600]), kamp(1, tilladte=[540, 600], raekke="U13 D")]
        r = loes(problem(kampe, nethoejde={"saenket": [0], "normal": [1]}, vaegte=vaegte), 5)
        self.assertLess(r["tider"]["k0"], r["tider"]["k1"])

    def test_stabil_omplanlaegning(self):
        # Gennemgangen 2026-10-11 (U6/I2): en kamp, der havde tid (hint), flyttes helst ikke — selv om en tidligere tid ellers
        # ville være bedre
        kampe = [kamp(0, tilladte=[540, 600], hint=600)]
        self.assertEqual(loes(problem(kampe), 5)["tider"]["k0"], 540)
        self.assertEqual(loes(problem(kampe, stabil={"vaegt": 3, "kampe": [0]}), 5)["tider"]["k0"], 600)

    def test_forbedring_i_bidder(self):
        # D4: løsning i bidder må aldrig gøre planen værre og afleverer altid en plan med alle kampe
        import solver
        kampe = [kamp(i) for i in range(5)]
        p = problem(kampe, konflikter=[[0, 1, 60, 0]])
        start = {"status": "FEASIBLE", "tider": {"k0": 690, "k1": 630, "k2": 660, "k3": 660, "k4": 690}, "maal": 10 ** 9}
        r = solver.forbedr_i_bidder(p, start, time.time() + 10)
        self.assertEqual(set(r["tider"]), {f"k{i}" for i in range(5)})
        self.assertGreaterEqual(abs(r["tider"]["k0"] - r["tider"]["k1"]), 60)
        self.assertGreater(r["bidder"], 0)

    def test_kampe_i_traek_straffes(self):
        # Samme spiller i k0 og k1 (minimumsafstand = ét slot). Uden vægt pakkes de lige efter hinanden;
        # med vægten "kampeITraek" får spilleren ét slot fri imellem (Jesper 2026-10-10: flowet i hallen).
        kampe = [kamp(0), kamp(1), kamp(2)]
        konf = [[0, 1, 30, 0]]
        uden = loes(problem(kampe, konflikter=konf, traek=[[0, 1]]), 5)
        self.assertEqual(abs(uden["tider"]["k0"] - uden["tider"]["k1"]), 30, "uden vægt: i træk")
        vaegte = {"ventetid": 1, "sluttid": 2, "tommeBaner": 0.1, "finalerSpredt": 0.2, "kampeITraek": 2}
        med = loes(problem(kampe, konflikter=konf, traek=[[0, 1]], vaegte=vaegte), 5)
        self.assertEqual(med["status"], "OPTIMAL")
        self.assertGreaterEqual(abs(med["tider"]["k0"] - med["tider"]["k1"]), 60, "med vægt: ét slot fri")
        # Forskellige dage tæller aldrig som i træk
        to_dage = [kamp(0, tilladte=[540]), kamp(1, tilladte=[DAG + 540])]
        dage = [{"index": 0, "start": 540, "slut": 720, "baner": 2}, {"index": 1, "start": 540, "slut": 720, "baner": 2}]
        kap = {"faelles": [{"t": d * DAG + t, "baner": 2} for d in (0, 1) for t in range(540, 720, 30)]}
        r = loes(problem(to_dage, traek=[[0, 1]], vaegte=vaegte, dage=dage, kapacitet=kap), 5)
        self.assertEqual(r["status"], "OPTIMAL")
        self.assertEqual(r["tider"], {"k0": 540, "k1": DAG + 540})

    def test_puljerunder_i_takt(self):
        # To puljer: k0/k1 er runde 1, k2/k3 runde 2. k1 kan først spilles kl. 10 (fx en spiller, der kommer sent).
        # Uden vægt spilles pulje A's runde 2 (k2) med det samme; med vægten venter den, til runde 1 er færdig.
        kampe = [kamp(0), kamp(1, tilladte=[600, 630, 660, 690]), kamp(2), kamp(3, tilladte=[630, 660, 690])]
        foer = [[0, 2, 30], [1, 3, 30]]
        uden = loes(problem(kampe, foer=foer, puljerunder=[[[0, 1], [2, 3]]]), 5)
        self.assertLess(uden["tider"]["k2"], uden["tider"]["k1"], "uden vægt: runde 2 før runde 1 er færdig")
        vaegte = {"ventetid": 1, "sluttid": 2, "tommeBaner": 0.1, "finalerSpredt": 0.2, "puljerunderSpredt": 1}
        med = loes(problem(kampe, foer=foer, puljerunder=[[[0, 1], [2, 3]]], vaegte=vaegte), 5)
        self.assertEqual(med["status"], "OPTIMAL")
        self.assertGreaterEqual(med["tider"]["k2"], med["tider"]["k1"], "med vægt: runde 2 efter hele runde 1")

    def test_lange_huller_koster(self):
        # Én spiller med en kamp kl. 9 og en kl. 13 (3,5 time imellem, grænse 90 min): præcis ét langt hul
        kampe = [kamp(0, tilladte=[540]), kamp(1, tilladte=[780])]
        dage = [{"index": 0, "start": 540, "slut": 840, "baner": 2}]
        kap = {"faelles": [{"t": t, "baner": 2} for t in range(540, 840, 30)]}
        uden = loes(problem(kampe, dage=dage, kapacitet=kap, traek=[[0, 1]], maxVent=90), 5)
        vaegte = {"ventetid": 1, "sluttid": 2, "tommeBaner": 0.1, "finalerSpredt": 0.2, "langeHuller": 2}
        med = loes(problem(kampe, dage=dage, kapacitet=kap, traek=[[0, 1]], maxVent=90, vaegte=vaegte), 5)
        self.assertAlmostEqual(med["maal"] - uden["maal"], 2 * SKALA, places=3, msg="ét langt hul koster vægten")
        # Kan kampene lægges tæt, gør løseren det
        tae = [kamp(0, tilladte=[540]), kamp(1, tilladte=[600, 780])]
        r = loes(problem(tae, dage=dage, kapacitet=kap, traek=[[0, 1]], maxVent=90, vaegte=vaegte), 5)
        self.assertEqual(r["tider"]["k1"], 600)

    def test_opdeling_pr_dag(self):
        dage = [{"index": 0, "start": 540, "slut": 720, "baner": 2}, {"index": 1, "start": 540, "slut": 720, "baner": 2}]
        kap = {"faelles": [{"t": d * DAG + t, "baner": 2} for d in (0, 1) for t in range(540, 720, 30)]}
        loer = list(range(540, 720, 30))
        soen = [DAG + t for t in loer]
        kampe = [kamp(0, tilladte=loer), kamp(1, tilladte=loer), kamp(2, tilladte=loer), kamp(3, tilladte=soen), kamp(4, tilladte=soen)]
        p = problem(kampe, dage=dage, kapacitet=kap, konflikter=[[0, 1, 30, 0], [3, 4, 30, 0]], traek=[[0, 1], [3, 4]], puljerunder=[[[0, 3], [1, 4]]])
        self.assertEqual(dele_pr_dag(p), {0: [0, 1, 2], 1: [3, 4]})
        opdelt = loes_opdelt(p, 30)  # rigelig tid: små opgaver løses på et øjeblik, også på en langsom CI-maskine
        samlet = loes(p, 30)
        self.assertEqual(opdelt["dele"], 2)
        self.assertEqual(opdelt["status"], "OPTIMAL")
        self.assertAlmostEqual(opdelt["maal"], samlet["maal"], places=3, msg="uafhængige dage: samme optimum")
        self.assertTrue(all(t >= DAG for k, t in opdelt["tider"].items() if k in ("k3", "k4")))
        # En kamp, der kan ligge begge dage, binder dagene sammen: ingen opdeling
        self.assertIsNone(dele_pr_dag(problem([kamp(0, tilladte=loer + soen), kamp(1, tilladte=soen)], dage=dage, kapacitet=kap)))

    def test_elastisk_faerrest_brud(self):
        # Tre kampe for samme række, kun to slots i rækkens tidsrum (9:00 og 9:30) og én bane:
        # ingen lovlig plan. Elastisk må den tredje kamp ligge efter tidsrummet — det koster ét brud.
        kampe = [kamp(i, tilladte=[540, 570]) for i in range(3)]
        kap = {"faelles": [{"t": t, "baner": 1} for t in range(540, 720, 30)]}
        p = problem(kampe, kapacitet=kap, elastisk=[{"raekke": "U11 D", "tidsrum": list(range(600, 720, 30))}])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        r = loes(p, 5, elastisk=True)
        self.assertEqual(r["status"], "OPTIMAL")
        self.assertEqual(len(r["brud"]), 1)
        self.assertEqual(r["brud"][0]["regel"], "tidsrum")
        self.assertEqual(sorted(r["tider"].values()), [540, 570, 600], "den tredje kamp lige efter tidsrummet")

    def test_elastisk_max_haltid_og_pause(self):
        # Max haltid 60 min for tre kampe med 60 min mellem hver: umuligt. Elastisk: overskridelse i minutter.
        kampe = [kamp(0), kamp(1), kamp(2)]
        konf = [[0, 1, 60, 0], [1, 2, 60, 0], [0, 2, 60, 0]]
        p = problem(kampe, konflikter=konf, haltid=[{"kampe": [0, 1, 2], "graense": 60, "raekke": "U11 D"}])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        r = loes(p, 5, elastisk=True)
        self.assertEqual(r["status"], "OPTIMAL")
        # Billigst: hold pausen og overskrid max varighed med 90 min (0,1 pr. min = 9) — at korte to pauser med
        # 30 min hver (0,2 pr. min = 12) og overskride med 60 min (6) ville koste mere
        self.assertEqual([(b["regel"], b["maengde"]) for b in r["brud"]], [("haltid", 90)])
        tider = sorted(r["tider"].values())
        self.assertEqual([tider[1] - tider[0], tider[2] - tider[1]], [60, 60])

    def test_elastisk_bryder_aldrig_banerne(self):
        # Fire kampe, én bane, to slots — og ingen elastiske tider: heller ikke elastisk findes der en plan
        kampe = [kamp(i, tilladte=[540, 570]) for i in range(4)]
        kap = {"faelles": [{"t": t, "baner": 1} for t in range(540, 720, 30)]}
        self.assertEqual(loes(problem(kampe, kapacitet=kap), 5, elastisk=True)["status"], "INFEASIBLE")

    def test_max_haltid_er_haard(self):
        kampe = [kamp(0), kamp(1), kamp(2)]
        konf = [[0, 1, 60, 0], [1, 2, 60, 0], [0, 2, 60, 0]]
        ok = loes(problem(kampe, konflikter=konf, haltid=[{"kampe": [0, 1, 2], "graense": 150}]), 5)
        self.assertEqual(ok["status"], "OPTIMAL")
        self.assertLessEqual(max(ok["tider"].values()) - min(ok["tider"].values()) + 30, 150)
        umulig = loes(problem(kampe, konflikter=konf, haltid=[{"kampe": [0, 1, 2], "graense": 120}]), 5)
        self.assertEqual(umulig["status"], "INFEASIBLE")
        self.assertIn("ingen plan", umulig["besked"])

    def test_ventetid_minimeres(self):
        # spiller A har kamp 0 og 2; kamp 1 er en anden. Én bane → A's kampe skal ligge med mindst 60 imellem
        kap = {"faelles": [{"t": t, "baner": 1} for t in range(540, 720, 30)]}
        kampe = [kamp(0), kamp(1), kamp(2)]
        r = loes(problem(kampe, kapacitet=kap, konflikter=[[0, 2, 60, 0]], spillerGrupper=[{"kampe": [0, 2], "vaegt": 1}]), 5)
        t = r["tider"]
        self.assertEqual(abs(t["k0"] - t["k2"]), 60, "A's kampe så tæt som pausen tillader")
        self.assertEqual(t["k1"], min(t["k0"], t["k2"]) + 30, "den anden kamp fylder hullet")

    def test_max_dage_og_flere_dage(self):
        tider = list(range(540, 600, 30)) + [DAG + t for t in range(540, 600, 30)]
        kap = {"faelles": [{"t": t, "baner": 1} for t in tider]}
        dage = [{"index": 0, "start": 540, "slut": 600, "baner": 1}, {"index": 1, "start": 540, "slut": 600, "baner": 1}]
        kampe = [kamp(i, tilladte=tider) for i in range(3)]
        fri = loes(problem(kampe, kapacitet=kap, dage=dage), 5)
        self.assertEqual(fri["status"], "OPTIMAL")
        self.assertEqual(len({t // DAG for t in fri["tider"].values()}), 2, "3 kampe på én bane og 2 slots kræver begge dage")
        laast = loes(problem(kampe, kapacitet=kap, dage=dage, maxDage=[{"raekke": "U11 D", "max": 1, "kampe": [0, 1, 2]}]), 5)
        self.assertEqual(laast["status"], "INFEASIBLE")

    def test_laast_kamp_og_tom_tilladt(self):
        r = loes(problem([kamp(0, tilladte=[660]), kamp(1)]), 5)
        self.assertEqual(r["tider"]["k0"], 660)
        tom = loes(problem([kamp(0, tilladte=[])]), 5)
        self.assertEqual(tom["status"], "INFEASIBLE")
        self.assertIn("k0", tom["besked"])


def stort_problem(spillere=40, kampe_pr_spiller=6):
    """Et problem, der er for stort til at blive bevist optimalt på få sekunder."""
    tider = list(range(540, 1080, 30))
    kap = {"faelles": [{"t": t, "baner": 8} for t in tider]}
    kampe, grupper, konflikter = [], {s: [] for s in range(spillere)}, []
    n = 0
    for runde in range(kampe_pr_spiller):
        for a in range(0, spillere, 2):
            b = (a + 1 + 2 * runde) % spillere
            kampe.append(kamp(n, tilladte=tider, spillere=[a, b]))
            grupper[a].append(n)
            grupper[b].append(n)
            n += 1
    for liste in grupper.values():
        for i in range(len(liste)):
            for j in range(i + 1, len(liste)):
                konflikter.append([liste[i], liste[j], 30, 0])
    return problem(kampe, kapacitet=kap, konflikter=konflikter, dage=[{"index": 0, "start": 540, "slut": 1080, "baner": 8}],
                   spillerGrupper=[{"kampe": l, "vaegt": 1} for l in grupper.values()])


class StopTest(unittest.TestCase):
    def test_stop_afbryder_og_afleverer_bedste_plan(self):
        stop = threading.Event()
        threading.Timer(3.0, stop.set).start()
        t0 = time.time()
        r = loes(stort_problem(), 60, stop=stop)
        self.assertLess(time.time() - t0, 15, "søgningen stopper kort efter signalet, ikke efter 60 s")
        if r["status"] != "OPTIMAL":
            self.assertTrue(r["stoppet"])
        self.assertIn(r["status"], ("FEASIBLE", "OPTIMAL"))
        self.assertEqual(len(r["tider"]), 120, "den bedste plan indtil da afleveres")

    def test_stop_foer_soegningen_starter_gaar_ikke_tabt(self):
        stop = threading.Event()
        stop.set()
        t0 = time.time()
        r = loes(stort_problem(), 60, stop=stop)
        self.assertLess(time.time() - t0, 10, "må ikke regne de 60 s ud")
        self.assertTrue(r["stoppet"])

    def test_stop_lige_efter_start_virker(self):
        stop = threading.Event()
        threading.Timer(0.05, stop.set).start()  # rammer typisk, mens modellen bygges
        t0 = time.time()
        r = loes(stort_problem(), 60, stop=stop)
        self.assertLess(time.time() - t0, 10)
        self.assertTrue(r["stoppet"])

    def test_uden_stop_er_stoppet_falsk(self):
        r = loes(problem([kamp(0), kamp(1)]), 5)
        self.assertFalse(r["stoppet"])

    def test_http_stop_og_lukket_forbindelse(self):
        import json
        import socket
        import urllib.request
        from http.server import ThreadingHTTPServer
        from solver import Handler
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            def post(sti, data):
                req = urllib.request.Request(f"http://127.0.0.1:{port}{sti}", data=json.dumps(data).encode(), headers={"Content-Type": "application/json"})
                try:
                    with urllib.request.urlopen(req, timeout=90) as svar:
                        return svar.status, json.loads(svar.read())
                except urllib.error.HTTPError as e:
                    return e.code, json.loads(e.read())

            # 1) /stop afslutter et job og giver den bedste plan tilbage i det oprindelige kald
            resultat = {}
            traad = threading.Thread(target=lambda: resultat.update(svar=post("/solve", {"problem": stort_problem(), "sekunder": 60, "job": "testjob-12345"})))
            t0 = time.time()
            traad.start()
            time.sleep(3)
            self.assertEqual(post("/stop", {"job": "ukendt-job-999"})[0], 404)
            self.assertEqual(post("/stop", {"job": "testjob-12345"})[0], 200)
            traad.join(30)
            self.assertLess(time.time() - t0, 20)
            kode, svar = resultat["svar"]
            self.assertEqual(kode, 200)
            self.assertEqual(len(svar["tider"]), 120)

            # 2) Lukkes forbindelsen midt i en løsning, bliver løseren fri igen inden tidsgrænsen
            raa = json.dumps({"problem": stort_problem(), "sekunder": 60}).encode()
            s = socket.create_connection(("127.0.0.1", port))
            s.sendall(b"POST /solve HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: " + str(len(raa)).encode() + b"\r\n\r\n" + raa)
            time.sleep(2)
            self.assertEqual(post("/solve", {"problem": problem([kamp(0)]), "sekunder": 5})[0], 429, "optaget, mens den første regner")
            s.close()
            frist = time.time() + 15
            kode = 429
            while kode == 429 and time.time() < frist:
                time.sleep(1)
                kode = post("/solve", {"problem": problem([kamp(0)]), "sekunder": 5})[0]
            self.assertEqual(kode, 200, "løseren blev fri kort efter, at forbindelsen blev lukket")
        finally:
            server.shutdown()
            server.server_close()


class AsynkronTest(unittest.TestCase):
    """Start job → spørg til status → hent svaret. Ingen forbindelse holdes åben imens."""

    def setUp(self):
        import json
        import urllib.request
        from http.server import ThreadingHTTPServer
        import solver
        self.solver = solver
        self.gammel_forladt = solver.FORLADT_SEKUNDER
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), solver.Handler)
        port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

        def kald(sti, data=None):
            req = urllib.request.Request(f"http://127.0.0.1:{port}{sti}", data=None if data is None else json.dumps(data).encode(), headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=30) as svar:
                    return svar.status, json.loads(svar.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())
        self.kald = kald

    def tearDown(self):
        self.solver.FORLADT_SEKUNDER = self.gammel_forladt
        self.server.shutdown()
        self.server.server_close()

    def vent(self, job, frist=30):
        slut = time.time() + frist
        while time.time() < slut:
            kode, svar = self.kald(f"/status?job={job}")
            if svar.get("status") != "REGNER":
                return kode, svar
            time.sleep(0.3)
        self.fail("jobbet blev ikke færdigt")

    def test_start_status_og_svar(self):
        t0 = time.time()
        kode, svar = self.kald("/solve", {"problem": problem([kamp(i) for i in range(5)]), "sekunder": 5, "asynkron": True, "job": "asynk-job-0001"})
        self.assertEqual((kode, svar["status"], svar["job"]), (202, "REGNER", "asynk-job-0001"))
        self.assertLess(time.time() - t0, 2, "svaret kommer med det samme")
        kode, svar = self.vent("asynk-job-0001")
        self.assertEqual((kode, svar["status"]), (200, "OPTIMAL"))
        self.assertEqual(len(svar["tider"]), 5)
        self.assertEqual(self.kald("/status?job=findes-ikke-123")[0], 404)
        self.assertEqual(self.kald("/status?job=asynk-job-0001")[1]["status"], "OPTIMAL", "svaret kan hentes igen")

    def test_uden_job_id_vaelger_loeseren_et(self):
        kode, svar = self.kald("/solve", {"problem": problem([kamp(0)]), "sekunder": 5, "asynkron": True})
        self.assertEqual(kode, 202)
        self.assertRegex(svar["job"], r"^[0-9a-f]{24}$")
        self.assertEqual(self.vent(svar["job"])[1]["status"], "OPTIMAL")

    def test_ugyldigt_problem_afvises_med_det_samme(self):
        # Før løserens plads gives væk (Fable V4): intet job, ingen kø
        kode, svar = self.kald("/solve", {"problem": {"slotMin": 30}, "sekunder": 5, "asynkron": True, "job": "asynk-job-0002"})
        self.assertEqual(kode, 400)
        self.assertIn("kampe", svar["fejl"])
        self.assertEqual(self.kald("/status?job=asynk-job-0002")[0], 404)
        kode, svar = self.kald("/solve", {"problem": problem([kamp(0)]), "sekunder": float("nan"), "asynkron": True})
        self.assertEqual(kode, 400)

    def test_stop_og_optaget(self):
        kode, _ = self.kald("/solve", {"problem": stort_problem(), "sekunder": 60, "asynkron": True, "job": "asynk-job-0003"})
        self.assertEqual(kode, 202)
        time.sleep(2)
        status = self.kald("/status?job=asynk-job-0003")[1]
        self.assertEqual(status["status"], "REGNER")
        self.assertGreater(status["restSekunder"], 50, "60 s søgning (+ evt. diagnose) — godt 2 s er gået")
        kode, optaget = self.kald("/solve", {"problem": problem([kamp(0)]), "sekunder": 5, "asynkron": True})
        self.assertEqual(kode, 429, "én ad gangen")
        self.assertTrue(optaget["optaget"])
        self.assertTrue(50 <= optaget["ledigOmSekunder"] <= 61, "fortæller, hvor længe det igangværende job højst regner endnu")
        t0 = time.time()
        self.assertEqual(self.kald("/stop", {"job": "asynk-job-0003"})[0], 200)
        kode, svar = self.vent("asynk-job-0003")
        self.assertLess(time.time() - t0, 10)
        self.assertEqual(kode, 200)
        self.assertTrue(svar["stoppet"])
        self.assertEqual(len(svar["tider"]), 120)
        self.assertEqual(self.kald("/stop", {"job": "asynk-job-0003"})[0], 404, "et færdigt job kan ikke stoppes")

    def test_kvote_pr_klient(self):
        """Regnetiden føres pr. klient (X-Real-IP): er kvoten brugt, afvises klienten — andre klienter mærker intet."""
        gammel = self.solver.KVOTE_SEKUNDER
        self.solver.KVOTE_SEKUNDER = 100
        try:
            self.solver.noter_forbrug("10.0.0.1", 60)
            self.assertEqual(self.solver.kvote_venter("10.0.0.1"), 0, "60 af 100 s brugt")
            self.solver.noter_forbrug("10.0.0.1", 60)
            venter = self.solver.kvote_venter("10.0.0.1")
            self.assertTrue(3500 < venter <= 3600, "der er plads igen, når det ældste forbrug er en time gammelt")
            self.assertEqual(self.solver.kvote_venter("10.0.0.2"), 0)
            self.solver.KVOTE_SEKUNDER = 0
            self.assertEqual(self.solver.kvote_venter("10.0.0.1"), 0, "0 = ingen kvote")
            # Over HTTP: klienten fra testen (127.0.0.1) har brugt sin kvote
            self.solver.KVOTE_SEKUNDER = 100
            self.solver.noter_forbrug("127.0.0.1", 500)
            kode, svar = self.kald("/solve", {"problem": problem([kamp(0)]), "sekunder": 5, "asynkron": True})
            self.assertEqual(kode, 429)
            self.assertTrue(svar["kvote"])
            self.assertGreater(svar["ledigOmSekunder"], 0)
        finally:
            self.solver.KVOTE_SEKUNDER = gammel
            self.solver.FORBRUG.clear()

    def test_forladt_job_stopper_selv(self):
        self.solver.FORLADT_SEKUNDER = 2
        self.assertEqual(self.kald("/solve", {"problem": stort_problem(), "sekunder": 60, "asynkron": True, "job": "asynk-job-0004"})[0], 202)
        time.sleep(6)  # ingen statuskald = fanen er lukket
        kode, svar = self.kald("/status?job=asynk-job-0004")
        self.assertEqual(kode, 200)
        self.assertNotEqual(svar["status"], "REGNER", "løseren stoppede af sig selv")
        self.assertEqual(self.kald("/solve", {"problem": problem([kamp(0)]), "sekunder": 5})[0], 200, "og er fri igen")


class DiagnoseTest(unittest.TestCase):
    """Når der ingen lovlig plan findes, skal løseren sige hvilken hård regel der spærrer."""

    def test_max_haltid_er_aarsagen_og_der_foreslaas_en_graense(self):
        from solver import diagnose
        kampe = [kamp(0, raekke="U09 D"), kamp(1, raekke="U09 D"), kamp(2, raekke="U09 D")]
        konf = [[0, 1, 90, 0], [1, 2, 90, 0], [0, 2, 90, 0]]  # tre kampe med 90 min imellem → mindst 210 min i hallen
        p = problem(kampe, konflikter=konf, haltid=[{"kampe": [0, 1, 2], "graense": 120, "raekke": "U09 D"}],
                    kapacitet={"faelles": [{"t": t, "baner": 2} for t in range(540, 900, 30)]}, dage=[{"index": 0, "start": 540, "slut": 900, "baner": 2}])
        for k in p["kampe"]:
            k["tilladte"] = list(range(540, 900, 30))
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        fund = diagnose(p, brud=[{"regel": "haltid", "raekke": "U09 D"}])
        self.assertEqual(fund, [{"regel": "haltid", "raekke": "U09 D", "art": "single", "graense": 120, "forslag": 240}])

    def test_varighed_pr_art_peger_paa_den_grænse_der_spaerrer(self):
        # Jesper 2026-10-12: singlerne, doublerne og hele rækken har hver deres grænse — diagnosen skal sige hvilken
        from solver import diagnose
        kampe = [kamp(i, raekke="U09 D", tilladte=list(range(540, 900, 30))) for i in range(3)]
        konf = [[0, 1, 90, 0], [1, 2, 90, 0], [0, 2, 90, 0]]
        haltid = [{"kampe": [0, 1], "graense": 240, "raekke": "U09 D", "art": "single"},
                  {"kampe": [0, 1, 2], "graense": 120, "raekke": "U09 D", "art": "raekke"}]
        p = problem(kampe, konflikter=konf, haltid=haltid,
                    kapacitet={"faelles": [{"t": t, "baner": 2} for t in range(540, 900, 30)]}, dage=[{"index": 0, "start": 540, "slut": 900, "baner": 2}])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        self.assertEqual(diagnose(p, brud=[{"regel": "haltid", "raekke": "U09 D"}]), [{"regel": "haltid", "raekke": "U09 D", "art": "raekke", "graense": 120, "forslag": 240}])
        r = loes(p, 5, elastisk=True)
        self.assertEqual({(b["regel"], b["art"]) for b in r["brud"]}, {("haltid", "raekke")})

    def test_max_dage_er_aarsagen(self):
        from solver import diagnose
        tider = list(range(540, 600, 30)) + [DAG + t for t in range(540, 600, 30)]
        kap = {"faelles": [{"t": t, "baner": 1} for t in tider]}
        dage = [{"index": 0, "start": 540, "slut": 600, "baner": 1}, {"index": 1, "start": 540, "slut": 600, "baner": 1}]
        p = problem([kamp(i, tilladte=tider) for i in range(3)], kapacitet=kap, dage=dage, maxDage=[{"raekke": "U11 D", "max": 1, "kampe": [0, 1, 2]}])
        self.assertEqual(diagnose(p), [{"regel": "maxDage", "raekke": "U11 D"}])

    def test_raekkens_tidsrum_eller_dage_er_aarsagen(self):
        from solver import diagnose
        # Tre kampe, én bane. Rækkens tidsrum giver kun to slots (540, 570); uden tidsrummet er der fire.
        kap = {"faelles": [{"t": t, "baner": 1} for t in range(540, 660, 30)]}
        p = problem([kamp(i, tilladte=[540, 570]) for i in range(3)], kapacitet=kap,
                    alternativer=[{"regel": "tidsrum", "raekke": "U11 D", "kampe": [0, 1, 2], "tilladte": [540, 570, 600, 630]}])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        self.assertEqual(diagnose(p), [{"regel": "tidsrum", "raekke": "U11 D"}])
        # En låst kamp (kun én tilladt tid) flyttes ikke af lempelsen
        laast = problem([kamp(0, tilladte=[540]), kamp(1, tilladte=[540])], kapacitet=kap,
                        alternativer=[{"regel": "dage", "raekke": "U11 D", "kampe": [0, 1], "tilladte": [540, 570]}])
        self.assertEqual(diagnose(laast), [{"regel": "plads"}])

    def test_ingen_lempelse_hjaelper_svares_med_et_forsoeg(self):
        # Gennemgangen 2026-10-11 (D3): hjælper selv alle lempelser på én gang ikke, er svaret "plads" efter ét forsøg
        import solver
        kald = []
        gammel = solver.loes
        solver.loes = lambda *a, **k: (kald.append(1), gammel(*a, **k))[1]
        try:
            haltid = [{"raekke": f"R{i}", "kampe": [0, 1], "graense": 30} for i in range(4)]
            p = problem([kamp(i, tilladte=[540]) for i in range(3)], haltid=haltid, maxDage=[{"raekke": "R0", "kampe": [0, 1], "max": 1}])
            self.assertEqual(solver.diagnose(p), [{"regel": "plads"}])
            self.assertEqual(len(kald), 1)
        finally:
            solver.loes = gammel

    def test_for_lidt_plads(self):
        from solver import diagnose
        p = problem([kamp(i, tilladte=[540]) for i in range(3)])  # tre kampe, to baner, ét slot
        self.assertEqual(diagnose(p), [{"regel": "plads"}])

    def test_diagnosen_skelner_ikke_undersoegt_fra_ikke_aarsagen(self):
        # Fable M7: løber diagnosens tid ud, er "plads" ikke bevist
        import solver
        gammel = solver.DIAGNOSE_SEKUNDER
        solver.DIAGNOSE_SEKUNDER = 0
        try:
            p = problem([kamp(i, tilladte=[540]) for i in range(3)], mangeKampe=[[0, 1, 2]])
            self.assertEqual(solver.diagnose(p), [{"regel": "ikkeUndersoegt"}])
        finally:
            solver.DIAGNOSE_SEKUNDER = gammel

    def test_diagnosen_foelger_med_i_svaret_og_status_viser_fasen(self):
        import solver
        job = solver.Job()
        p = problem([kamp(i, tilladte=[540]) for i in range(3)])
        kode, svar = solver.koer(p, 5, job)
        self.assertEqual((kode, svar["status"]), (200, "INFEASIBLE"))
        self.assertEqual(svar["diagnose"], [{"regel": "plads"}])
        self.assertEqual(job.fase, "diagnose")
        # Status viser, hvor længe løseren højst regner endnu — klienten venter så længe (Fable V2)
        self.assertGreaterEqual(job.senest, job.start)
        kode, svar = solver.koer({**p, "diagnose": False}, 5, solver.Job())
        self.assertNotIn("diagnose", svar)

    def test_uafgjort_giver_planen_med_faerrest_brud_men_ingen_diagnose(self):
        # Jespers prod-test 2026-10-12: hverken plan eller bevis på tiden (UNKNOWN) gav intet — nu planen med færrest brud
        import solver
        gammel = solver.loes_opdelt
        solver.loes_opdelt = lambda p, s, stop=None, elastisk=False, **k: gammel(p, s, stop=stop, elastisk=True) if elastisk else {"status": "UNKNOWN", "tider": {}, "sekunder": 1.0}
        try:
            p = problem([kamp(0), kamp(1)], konflikter=[[0, 1, 60, 0]], elastiskPlan=True, elastisk=[])
            kode, svar = solver.koer(p, 5, solver.Job())
        finally:
            solver.loes_opdelt = gammel
        self.assertEqual((kode, svar["status"]), (200, "UNKNOWN"))
        self.assertIn(svar["elastisk"]["status"], ("OPTIMAL", "FEASIBLE"))
        self.assertEqual(len(svar["elastisk"]["tider"]), 2)
        self.assertNotIn("diagnose", svar, "en diagnose kræver et bevis — den spares")

    def test_en_uafgjort_dag_loeses_ikke_igen_samlet(self):
        import solver
        kald = []
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            kald.append(len(p["kampe"]))
            return {"status": "UNKNOWN", "tider": {}, "stoppet": False, "sekunder": 0.1}
        tider = [540, 570, DAG + 540, DAG + 570]
        p = problem([kamp(0, tilladte=[540, 570]), kamp(1, tilladte=[540, 570]), kamp(2, tilladte=[DAG + 540, DAG + 570])],
                    kapacitet={"faelles": [{"t": t, "baner": 2} for t in tider]},
                    dage=[{"index": 0, "start": 540, "slut": 600, "baner": 2}, {"index": 1, "start": 540, "slut": 600, "baner": 2}])
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(p, 5)
        finally:
            solver.loes = gammel
        self.assertEqual(svar["status"], "UNKNOWN")
        # Første dag uafgjort → anden dag løses → første dag prøves igen med resten af tiden; aldrig hele problemet samlet
        self.assertEqual(kald, [2, 1, 2], "dagene hver for sig — ikke hele problemet bagefter")

    def test_en_uafgjort_dag_faar_resten_af_tiden(self):
        # Jesper 2026-10-17: med 4 min gav løseren op efter 2, fordi den svære dag kun fik sin andel af tiden
        import solver
        kald = []
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            kald.append((len(p["kampe"]), round(s)))
            if len(p["kampe"]) == 2 and len([x for x in kald if x[0] == 2]) == 1:
                return {"status": "UNKNOWN", "tider": {}, "stoppet": False, "sekunder": s}
            return {"status": "FEASIBLE", "tider": {k["id"]: k["tilladte"][0] for k in p["kampe"]}, "stoppet": False, "maal": 0.0, "graense": 0.0, "sekunder": 0.1}
        tider = [540, 570, DAG + 540, DAG + 570]
        p = problem([kamp(0, tilladte=[540, 570]), kamp(1, tilladte=[540, 570]), kamp(2, tilladte=[DAG + 540, DAG + 570])],
                    kapacitet={"faelles": [{"t": t, "baner": 2} for t in tider]},
                    dage=[{"index": 0, "start": 540, "slut": 600, "baner": 2}, {"index": 1, "start": 540, "slut": 600, "baner": 2}])
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(p, 30)
        finally:
            solver.loes = gammel
        self.assertEqual(svar["status"], "FEASIBLE")
        self.assertEqual(len(svar["tider"]), 3)
        self.assertEqual([k[0] for k in kald], [2, 1, 2])
        self.assertGreater(kald[2][1], kald[0][1], "anden gang får den svære dag mere tid end sin andel")


class GennemgangPakke1Test(unittest.TestCase):
    """Gennemgangen af løseren 2026-10-17, pakke 1."""

    def _to_dage(self):
        tider = [540, 570, DAG + 540, DAG + 570]
        return problem([kamp(0, tilladte=[540, 570]), kamp(1, tilladte=[540, 570]), kamp(2, tilladte=[DAG + 540, DAG + 570])],
                       kapacitet={"faelles": [{"t": t, "baner": 2} for t in tider]},
                       dage=[{"index": 0, "start": 540, "slut": 600, "baner": 2}, {"index": 1, "start": 540, "slut": 600, "baner": 2}])

    def test_en_umulig_dag_er_beviset_for_hele_problemet(self):
        # Før blev hele problemet løst samlet på resten af tiden — ofte uafgjort, så diagnosen udeblev
        import solver
        kald = []
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            kald.append(len(p["kampe"]))
            return {"status": "INFEASIBLE" if len(p["kampe"]) == 2 else "OPTIMAL", "tider": {}, "stoppet": False, "sekunder": 0.1, "maal": 0.0, "graense": 0.0}
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(self._to_dage(), 30)
        finally:
            solver.loes = gammel
        self.assertEqual(svar["status"], "INFEASIBLE")
        self.assertEqual(kald, [2], "kun dagen — ikke hele problemet bagefter")

    def test_diagnosen_siger_flere_naar_tidsrum_og_max_kampe_tilsammen_hjaelper(self):
        # Kun med BÅDE de bredere tider (rækkens tidsrum) og uden max kampe findes der en plan
        import solver
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            ok = 570 in p["kampe"][0]["tilladte"] and not p.get("mangeKampe")
            return {"status": "OPTIMAL" if ok else "INFEASIBLE", "tider": {}, "stoppet": False, "sekunder": 0.1}
        p = problem([kamp(0, tilladte=[540, 600])], mangeKampe=[[0]],
                    alternativer=[{"regel": "tidsrum", "raekke": "U11 D", "kampe": [0], "tilladte": [570]}])
        solver.loes = falsk
        try:
            fund = solver.diagnose(p)
        finally:
            solver.loes = gammel
        self.assertEqual(fund, [{"regel": "flere"}])

    def test_stabil_regnes_fra_den_tidligere_tid_ikke_hint(self):
        # Løsningen i bidder sætter hint til den nuværende tid; flytningen skal stadig regnes fra den tidligere
        kampe = [kamp(0, tilladte=[540, 570], hint=570, tidligere=540)]
        vaegte = {"ventetid": 0, "sluttid": 0, "tommeBaner": 0}
        r = loes(problem(kampe, vaegte=vaegte, stabil={"vaegt": 3, "kampe": [0]}), 5)
        self.assertEqual(r["tider"]["k0"], 540, "tilbage til den tidligere tid koster intet")
        # Kan kampen ikke ligge på sin tidligere tid, koster flytningen stadig (sammenlignelige mål i bidderne)
        fast = loes(problem([kamp(0, tilladte=[570], hint=570, tidligere=540)], vaegte=vaegte, stabil={"vaegt": 3, "kampe": [0]}), 5)
        uden = loes(problem([kamp(0, tilladte=[570], hint=570)], vaegte=vaegte, stabil={"vaegt": 3, "kampe": [0]}), 5)
        self.assertGreater(fast["maal"], uden["maal"])

    def test_ledig_om_bruger_jobbets_frist(self):
        import solver
        job = solver.Job(10.0)
        job.senest = time.time() + 120
        with solver.JOBS_LAAS:
            solver.JOBS["test-ledig"] = job
        try:
            self.assertGreaterEqual(solver.ledig_om(), 110, "også planen med færrest brud og diagnosen")
        finally:
            with solver.JOBS_LAAS:
                solver.JOBS.pop("test-ledig", None)


    def _tre_dage(self):
        tider = [d * DAG + t for d in range(3) for t in (540, 570)]
        return problem([kamp(i, tilladte=[d * DAG + 540, d * DAG + 570]) for i, d in enumerate((0, 1, 2))],
                       kapacitet={"faelles": [{"t": t, "baner": 2} for t in tider]},
                       dage=[{"index": d, "start": 540, "slut": 600, "baner": 2} for d in range(3)])

    def test_tid_en_dag_ikke_brugte_gaar_til_alle_de_naeste_dage(self):
        import solver
        kald = []
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            kald.append(round(s))
            return {"status": "OPTIMAL", "tider": {x["id"]: x["tilladte"][0] for x in p["kampe"]}, "stoppet": False, "maal": 0.0, "graense": 0.0, "sekunder": 0.0, "rolig": True}
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(self._tre_dage(), 30)
        finally:
            solver.loes = gammel
        # Dag 1 brugte intet: dag 2 får halvdelen af de 30 s (før en tredjedel), dag 3 resten
        self.assertEqual(kald[:2], [10, 15])
        self.assertTrue(svar["rolig"], "alle dage stoppede selv")

    def test_rolig_kun_naar_alle_dage_stoppede_selv(self):
        import solver
        gammel = solver.loes
        n = []
        def falsk(p, s, *a, **k):
            n.append(1)
            return {"status": "FEASIBLE", "tider": {x["id"]: x["tilladte"][0] for x in p["kampe"]}, "stoppet": False, "maal": 0.0, "graense": 0.0, "sekunder": s, "rolig": len(n) != 2}
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(self._tre_dage(), 30)
        finally:
            solver.loes = gammel
        self.assertFalse(svar["rolig"], "dag 2 brugte hele sin tid")


class EgenKampgraenseTest(unittest.TestCase):
    """Spillere med egen grænse for kampe pr. dag (U11: 12, også ved flere dage — Jesper 2026-10-12)."""

    def test_brud_og_diagnose_hedder_max_kampe(self):
        from solver import diagnose
        # Tre kampe for samme spiller på én dag med en grænse på 2: umuligt
        kampe = [kamp(i) for i in range(3)]
        p = problem(kampe, maxPrGruppe=[{"kampe": [0, 1, 2], "max": 2, "regel": "maxKampe"}])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        r = loes(p, 5, elastisk=True)
        self.assertEqual([b["regel"] for b in r["brud"]], ["maxKampe"])
        self.assertIn({"regel": "maxKampePrDag"}, diagnose(p))


class HalTidTest(unittest.TestCase):
    """Tid i hallen for U9/U11 (kriteriet halTid): løseren trækker en spillers kampe sammen."""

    def test_kampene_trækkes_sammen(self):
        kampe = [kamp(0, tilladte=[540]), kamp(1, tilladte=[600, 690])]
        vaegte = {"ventetid": 0, "sluttid": 0, "tommeBaner": 0, "halTid": 1}
        r = loes(problem(kampe, vaegte=vaegte, halTid=[{"kampe": [0, 1], "vaegt": 3}]), 5)
        self.assertEqual(r["tider"]["k1"], 600, "alle andre vægte er 0 — det er halTid, der trækker kamp 1 frem")

    def test_ugyldig_gruppe_afvises(self):
        from solver import valider
        self.assertEqual(valider(problem([kamp(0)], halTid=[{"kampe": [0, 7], "vaegt": 1}])), "ugyldigt halTid")


class GennemgangPakke2Test(unittest.TestCase):
    """Gennemgangen af løseren 2026-10-17, pakke 2: diagnosen lemper også pause, single/double, senior og tidsvindue."""

    def _diagnose(self, p, brud):
        from solver import diagnose
        return diagnose(p, brud=brud)

    def test_pause_er_aarsagen(self):
        # To kampe med samme spiller og 60 min mellem starterne, men dagen har kun to slots á 30 min
        kampe = [kamp(0, tilladte=[540, 570]), kamp(1, tilladte=[540, 570])]
        p = problem(kampe, konflikter=[[0, 1, 60, 0]], kapacitet={"faelles": [{"t": t, "baner": 2} for t in (540, 570)]})
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        self.assertIn({"regel": "pause"}, self._diagnose(p, [{"regel": "pause", "raekke": "U11 D"}]))
        self.assertNotIn({"regel": "pause"}, self._diagnose(p, []), "bryder planen med færrest brud ikke pausen, prøves den ikke")

    def test_single_og_double_samtidig_er_aarsagen(self):
        kampe = [kamp(0, tilladte=[540]), kamp(1, tilladte=[540, 570]), kamp(2, tilladte=[570])]
        p = problem(kampe, ikkeSamtidig=[[0, 1], [1, 2]])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        self.assertIn({"regel": "antiSamtidighed"}, self._diagnose(p, None))

    def test_senior_er_aarsagen(self):
        kampe = [kamp(0, tilladte=[540]), kamp(1, tilladte=[570])]
        p = problem(kampe, ikkeSammeDag=[[0, 1]])
        self.assertEqual(loes(p, 5)["status"], "INFEASIBLE")
        self.assertIn({"regel": "senior"}, self._diagnose(p, None))

    def test_tidsvindue_for_raekken_planen_med_faerrest_brud_lægger_udenfor(self):
        # To kampe, én bane: kl. 9 er der plads til én, kl. 10 til ingen — kl. 9:30 (uden for vinduet) til den anden
        kampe = [kamp(0, tilladte=[540, 600]), kamp(1, tilladte=[540, 600])]
        p = problem(kampe, kapacitet={"faelles": [{"t": 540, "baner": 1}, {"t": 570, "baner": 1}, {"t": 600, "baner": 0}]},
                    elastisk=[{"raekke": "U11 D", "tidsvindue": [570], "tidsrum": [], "dage": []}])
        fund = self._diagnose(p, [{"regel": "tidsvindue", "raekke": "U11 D"}])
        self.assertIn({"regel": "tidsvindue", "raekke": "U11 D"}, fund)

    def test_varigheden_proeves_ikke_pr_raekke_naar_det_heller_ikke_hjaelper_helt_uden(self):
        import solver
        kald = []
        gammel = solver.loes
        def falsk(p, s, *a, **k):
            kald.append(len(p.get("haltid", [])))
            return {"status": "INFEASIBLE", "tider": {}, "stoppet": False, "sekunder": 0.1}
        p = problem([kamp(0)], haltid=[{"kampe": [0], "graense": 60, "raekke": "U09 D", "art": a} for a in ("single", "double", "raekke")])
        solver.loes = falsk
        try:
            fund = solver.diagnose(p, brud=[])
        finally:
            solver.loes = gammel
        self.assertEqual(fund, [{"regel": "plads"}])
        self.assertLessEqual(len(kald), 2, "alle lempelser + helt uden varighed — ikke fire forsøg pr. række og art")


class GennemgangPakke3Test(unittest.TestCase):
    """Gennemgangen af løseren 2026-10-17, pakke 3: opdelingen pr. dag, tiden og løsningen i bidder."""

    def _to_dage(self, **ekstra):
        tider = [d * DAG + t for d in range(2) for t in range(540, 720, 30)]
        kampe = [kamp(i, tilladte=[d * DAG + t for t in range(540, 720, 30)], raekke="U09 D" if i % 3 == 0 else "U13 D")
                 for i, d in enumerate((0, 0, 0, 1, 1, 1))]
        p = problem(kampe, kapacitet={"faelles": [{"t": t, "baner": 1} for t in tider]},
                    dage=[{"index": d, "start": 540, "slut": 720, "baner": 1} for d in range(2)],
                    spillerGrupper=[{"kampe": [0, 2], "vaegt": 2}, {"kampe": [3, 5], "vaegt": 1}],
                    halTid=[{"kampe": [0, 1], "vaegt": 1}], traek=[[0, 1], [3, 4]], huller=[[1, 2]], cupVent=[[5, [4]]],
                    nethoejde={"saenket": [0, 3], "normal": [1, 4]}, puljerunder=[[[0], [2]]],
                    vaegte={"ventetid": 1, "sluttid": 2, "tommeBaner": 0.1, "finalerSpredt": 0.2, "kampeITraek": 1,
                            "langeHuller": 1, "cupVent": 1, "halTid": 0.5, "saenketNet": 1, "puljerunderSpredt": 1}, maxVent=30)
        p.update(ekstra)
        return p

    def test_opdelt_og_samlet_giver_samme_maal(self):
        # Målet pr. dag summeres; med alle bløde mål skal summen være det samlede problems mål (ellers sammenligner
        # løsningen i bidder æbler og pærer)
        import solver
        p = self._to_dage(stabil={"vaegt": 3, "kampe": [1, 4]})
        for k, h in ((1, 600), (4, DAG + 600)):
            p["kampe"][k]["hint"] = h
        self.assertIsNotNone(solver.dele_pr_dag(p))
        samlet, opdelt = loes(p, 20), solver.loes_opdelt(p, 20)
        self.assertEqual((samlet["status"], opdelt["status"]), ("OPTIMAL", "OPTIMAL"))
        self.assertAlmostEqual(samlet["maal"], opdelt["maal"], delta=1)

    def test_uafgjort_dag_der_bevises_umulig_i_anden_runde(self):
        import solver
        kald = {}
        gammel = solver.loes
        def falsk(q, sek, *a, **k):
            dag = q["kampe"][0]["tilladte"][0] // DAG
            kald[dag] = kald.get(dag, 0) + 1
            if dag == 0:
                return {"status": "UNKNOWN" if kald[dag] == 1 else "INFEASIBLE", "tider": {}, "stoppet": False, "sekunder": 0.1}
            return {"status": "OPTIMAL", "tider": {x["id"]: x["tilladte"][0] for x in q["kampe"]}, "stoppet": False, "maal": 0.0, "graense": 0.0, "sekunder": 0.1, "rolig": True}
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(self._to_dage(), 30)
        finally:
            solver.loes = gammel
        self.assertEqual(svar["status"], "INFEASIBLE", "beviset i anden runde gælder hele problemet")
        self.assertEqual(kald, {0: 2, 1: 1})

    def test_stop_i_anden_runde_giver_startplanen_for_dagen(self):
        import solver
        stop = threading.Event()
        gammel = solver.loes
        def falsk(q, sek, *a, **k):
            if q["kampe"][0]["tilladte"][0] // DAG == 0:
                return {"status": "UNKNOWN", "tider": {}, "stoppet": False, "sekunder": 0.1}
            stop.set()  # brugeren trykker "Stop" mens dag 2 løses
            return {"status": "FEASIBLE", "tider": {x["id"]: x["tilladte"][0] for x in q["kampe"]}, "stoppet": True, "maal": 0.0, "graense": 0.0, "sekunder": 0.1}
        p = self._to_dage()
        for i in (0, 1, 2):
            p["kampe"][i]["hint"] = 540 + 30 * i
        solver.loes = falsk
        try:
            svar = solver.loes_opdelt(p, 30, stop=stop)
        finally:
            solver.loes = gammel
        self.assertEqual(svar["status"], "FEASIBLE")
        self.assertTrue(svar["stoppet"])
        self.assertEqual([svar["tider"][f"k{i}"] for i in (0, 1, 2)], [540, 570, 600], "dag 1 beholder startplanens tider")

    def test_tiden_klemmes_til_max(self):
        import solver
        fanget = []
        Gammel = solver.cp_model.CpSolver
        class Fanger(Gammel):
            def Solve(self, model, *a, **k):
                fanget.append(self.parameters.max_time_in_seconds)
                return super().Solve(model, *a, **k)
        solver.cp_model.CpSolver = Fanger
        try:
            loes(problem([kamp(0)]), 10 ** 6)
        finally:
            solver.cp_model.CpSolver = Gammel
        self.assertTrue(fanget and max(fanget) <= solver.MAX_SEKUNDER)

    def test_bidderne_regner_flytningen_fra_den_tidligere_tid(self):
        # Kampen lå kl. 9:30 (startplanen); hovedsøgningen har flyttet den til 9:00. At flytte koster 3 timer, at slutte en
        # halv time senere 1 time — så bidderne skal flytte den tilbage. Før regnede de fra den nuværende tid (9:00)
        import solver
        p = problem([kamp(0, tilladte=[540, 570], hint=570)], vaegte={"ventetid": 0, "sluttid": 2, "tommeBaner": 0},
                    stabil={"vaegt": 3, "kampe": [0]})
        r = solver.forbedr_i_bidder(p, {"status": "FEASIBLE", "tider": {"k0": 540}, "maal": 0.0}, time.time() + 8)
        self.assertEqual(r["tider"]["k0"], 570)

    def test_valideringen_tjekker_kapacitet_og_tiderne_til_diagnosen(self):
        from solver import valider
        self.assertIsNone(valider(problem([kamp(0)])))
        self.assertEqual(valider(problem([kamp(0)], kapacitet={"faelles": [{"t": 540, "baner": "to"}]})), "ugyldig kapacitet")
        self.assertEqual(valider(problem([kamp(0)], kapacitet=[])), "ugyldig kapacitet")
        self.assertEqual(valider(problem([kamp(0)], elastisk=[{"raekke": "U11 D", "tidsrum": [-30]}])), "ugyldigt elastisk")
        self.assertEqual(valider(problem([kamp(0)], alternativer=[{"regel": "dage", "kampe": [0], "tilladte": [1.5]}])), "ugyldigt alternativer")


class ValideringTest(unittest.TestCase):
    """Fable-gennemgangen 2026-10-10, V4: problemer, planneren ikke kan lave, afvises før modellen bygges."""

    def test_gyldige_problemer_godkendes(self):
        from solver import valider
        self.assertIsNone(valider(problem([kamp(i) for i in range(3)], konflikter=[[0, 1, 60, 0]], foer=[[1, 2, 30]], traek=[[0, 1]])))

    def test_ugyldige_problemer_afvises(self):
        from solver import valider
        self.assertIsNotNone(valider([]))
        self.assertIsNotNone(valider(problem([kamp(0)], slotMin=1)))
        self.assertIsNotNone(valider(problem([kamp(0)], konflikter=[[0, 5, 60, 0]])), "indeks uden for kampene")
        self.assertIsNotNone(valider(problem([kamp(0, tilladte=[-30])])), "negativ tid")
        self.assertIsNotNone(valider(problem([kamp(0, tilladte=list(range(0, 30 * 1000, 30)))])), "flere tider end dagene har")
        self.assertIsNotNone(valider(problem([kamp(0)], vaegte={"ventetid": float("inf")})))
        self.assertIsNotNone(valider(problem([kamp(0)], konflikter=5)), "forkert form")

    def test_for_stort_problem_afvises(self):
        from solver import valider, ELEMENTER_PR_KAMP
        kampe = [kamp(i) for i in range(10)]
        self.assertIsNotNone(valider(problem(kampe, traek=[[0, 1]] * (ELEMENTER_PR_KAMP * 10 + 10000))))

    def test_stop_under_opbygningen(self):
        import solver
        stop = threading.Event()
        stop.set()
        r = solver.loes(problem([kamp(i) for i in range(5)]), 30, stop=stop)
        self.assertEqual((r["status"], r["stoppet"]), ("UNKNOWN", True))


class ForbudtPrKampTest(unittest.TestCase):
    """Fable M2: E- og senior-reglerne pr. kamp gælder også i de bredere tider (elastisk plan og diagnose).
    Én bane og ét brugbart slot pr. dag (kl. 10 har ingen baner); to tider pr. kamp, så de ikke regnes som låste."""
    dage = [{"index": 0, "start": 540, "slut": 570, "baner": 1}, {"index": 1, "start": 540, "slut": 570, "baner": 1}]
    kap = {"faelles": [{"t": 540, "baner": 1}, {"t": DAG + 540, "baner": 1}]}

    def test_elastisk_flytter_ikke_en_kamp_til_en_forbudt_tid(self):
        p = problem([kamp(0, tilladte=[540, 600]), kamp(1, tilladte=[540, 600])], dage=self.dage, kapacitet=self.kap,
                    elastisk=[{"raekke": "U11 D", "dage": [DAG + 540], "forbudt": [[0, [DAG + 540]]]}])
        r = loes(p, 5, elastisk=True)
        self.assertEqual(r["tider"], {"k0": 540, "k1": DAG + 540}, "kun k1 må flyttes til dag 2")

    def test_diagnosen_lemper_ikke_forbudte_tider(self):
        from solver import diagnose
        alt = {"regel": "dage", "raekke": "U11 D", "kampe": [0, 1], "tilladte": [540, DAG + 540]}
        p = problem([kamp(0, tilladte=[540, 600]), kamp(1, tilladte=[540, 600])], dage=self.dage, kapacitet=self.kap, alternativer=[alt])
        self.assertEqual(diagnose(p), [{"regel": "dage", "raekke": "U11 D"}])
        p["alternativer"] = [{**alt, "forbudt": [[0, [DAG + 540]], [1, [DAG + 540]]]}]
        self.assertEqual(diagnose(p), [{"regel": "plads"}])


class DageOgMaxDageTest(unittest.TestCase):
    def test_laaste_kampe_paa_to_dage_deles_ikke_op(self):
        # Fable V3: rækken må højst spille 1 dag, men låste kampe ligger på begge — hver dag for sig ville godkende det
        dage = [{"index": 0, "start": 540, "slut": 720, "baner": 2}, {"index": 1, "start": 540, "slut": 720, "baner": 2}]
        kap = {"faelles": [{"t": d * DAG + t, "baner": 2} for d in (0, 1) for t in range(540, 720, 30)]}
        p = problem([kamp(0, tilladte=[540]), kamp(1, tilladte=[DAG + 540])], dage=dage, kapacitet=kap,
                    maxDage=[{"raekke": "U11 D", "kampe": [0, 1], "max": 1}])
        self.assertIsNone(dele_pr_dag(p))
        self.assertEqual(loes_opdelt(p, 5)["status"], "INFEASIBLE")


class SeniorReglerTest(unittest.TestCase):
    """Senior E/M: max kampe pr. kategori pr. dag (maxPrGruppe) og finale ikke samme dag som kvartfinale (ikkeSammeDag)."""

    def to_dage(self, kampe, **ekstra):
        tider = list(range(540, 720, 30)) + [DAG + t for t in range(540, 720, 30)]
        kap = {"faelles": [{"t": t, "baner": 2} for t in tider]}
        dage = [{"index": 0, "start": 540, "slut": 720, "baner": 2}, {"index": 1, "start": 540, "slut": 720, "baner": 2}]
        for k in kampe:
            if k["tilladte"] == list(range(540, 720, 30)):
                k["tilladte"] = tider
        return problem(kampe, kapacitet=kap, dage=dage, **ekstra)

    def test_max_pr_gruppe_fordeler_kampene_paa_dagene(self):
        p = self.to_dage([kamp(i) for i in range(4)], maxPrGruppe=[{"kampe": [0, 1, 2, 3], "max": 3}])
        r = loes(p, 5)
        self.assertIn(r["status"], ("OPTIMAL", "FEASIBLE"))
        pr_dag = [sum(1 for t in r["tider"].values() if t // DAG == d) for d in (0, 1)]
        self.assertLessEqual(max(pr_dag), 3, "højst tre af gruppens kampe samme dag")
        self.assertEqual(sum(pr_dag), 4)
        kun_en_dag = problem([kamp(i) for i in range(4)], maxPrGruppe=[{"kampe": [0, 1, 2, 3], "max": 3}])
        self.assertEqual(loes(kun_en_dag, 5)["status"], "INFEASIBLE", "fire kampe på én dag med max 3")

    def test_ikke_samme_dag(self):
        r = loes(self.to_dage([kamp(0), kamp(1)], ikkeSammeDag=[[0, 1]]), 5)
        self.assertNotEqual(r["tider"]["k0"] // DAG, r["tider"]["k1"] // DAG)
        self.assertEqual(loes(problem([kamp(0), kamp(1)], ikkeSammeDag=[[0, 1]]), 5)["status"], "INFEASIBLE", "begge kan kun ligge på samme dag")


class HaltidHverDagTest(unittest.TestCase):
    """Max haltid gælder hver dag for sig. Klienten sender én gruppe pr. række og art ("udloesere" er fjernet 2026-10-17)."""

    def opsaet(self, k1_tider, k2_tider, **haltid):
        tider = list(range(540, 900, 30)) + [DAG + t for t in range(540, 900, 30)]
        kap = {"faelles": [{"t": t, "baner": 2} for t in tider]}
        dage = [{"index": 0, "start": 540, "slut": 900, "baner": 2}, {"index": 1, "start": 540, "slut": 900, "baner": 2}]
        kampe = [kamp(0, tilladte=[540], raekke="U09 D"), kamp(1, tilladte=k1_tider, raekke="U11 D"), kamp(2, tilladte=k2_tider, raekke="U11 D")]
        return problem(kampe, kapacitet=kap, dage=dage, konflikter=[[1, 2, 150, 0]], haltid=[{"kampe": [0, 1, 2], "graense": 120, "raekke": "U09 D", **haltid}])

    def test_graensen_gaelder_hver_dag(self):
        dag2 = [DAG + t for t in range(540, 900, 30)]
        self.assertEqual(loes(self.opsaet(dag2, dag2), 5)["status"], "INFEASIBLE", "dag 2: 150 min mellem starterne giver 180 min > 120")
        self.assertIn(loes(self.opsaet([600], dag2), 5)["status"], ("OPTIMAL", "FEASIBLE"), "dag 1: 09:00 → 10:30 er 90 min; dag 2 har én kamp")
        self.assertEqual(loes(self.opsaet([720], dag2), 5)["status"], "INFEASIBLE", "09:00 → 12:30 er 210 min > 120")

    def test_kamp_der_kan_ligge_begge_dage_vaelger_dagen_der_holder(self):
        # k1 kan ligge kl. 12 dag 1 (210 min fra k0 — over grænsen) eller kl. 9:30 dag 2 (60 min til k2). Konflikten
        # (150 min mellem k1 og k2) slås fra, så kun grænsen bestemmer dagen
        r = loes({**self.opsaet([720, DAG + 570], [DAG + 600]), "konflikter": []}, 5)
        self.assertIn(r["status"], ("OPTIMAL", "FEASIBLE"))
        self.assertEqual(r["tider"]["k1"], DAG + 570, "kl. 12 dag 1 ville bryde grænsen (210 min)")


if __name__ == "__main__":
    unittest.main()
