"""End-to-end tests for TINDA-PRICE Bagsakan.

Test names match the requirements traceability matrix in tinda/togaf.py
(Requirements Management), so the Architecture page can show which
requirements are verified by a test.
"""
import csv
import os
import shutil
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = tempfile.mkdtemp(prefix="tinda-test-")
os.environ["TINDA_DB"] = os.path.join(TMP, "test.db")

from app import create_app  # noqa: E402
from tinda import analytics, db, models  # noqa: E402

APP = None
TRAIN_SECONDS = None


def setUpModule():
    global APP, TRAIN_SECONDS
    t = time.time()
    APP = create_app(db_path=Path(os.environ["TINDA_DB"]))
    TRAIN_SECONDS = time.time() - t
    APP.testing = True


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


class Base(unittest.TestCase):
    def client(self, user=None, pw=None):
        c = APP.test_client()
        if user:
            r = c.post("/api/login", json={"username": user, "password": pw})
            self.assertEqual(r.status_code, 200, r.json)
        return c

    def owner(self):
        return self.client("owner", "owner123")

    def admin(self):
        return self.client("admin", "admin123")

    def vendor(self):
        return self.client("vendor", "vendor123")


class DataTests(Base):
    def test_dataset_loaded(self):
        n = db.one("SELECT COUNT(*) AS n FROM prices")["n"]
        self.assertEqual(n, 6 * 36 * 730)
        bad = db.one("SELECT COUNT(*) AS n FROM prices WHERE NOT (price_low <= price_avg AND price_avg <= price_high)")
        self.assertEqual(bad["n"], 0)

    def test_generator_is_deterministic(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("gen", ROOT / "data" / "generate_bagsakan_dataset.py")
        gen = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gen)
        rows = gen.generate()
        with open(ROOT / "data" / "bagsakan_prices.csv") as f:
            first = next(csv.DictReader(f))
        self.assertEqual(rows[0][0], first["date"])
        self.assertAlmostEqual(rows[0][7], float(first["price_avg"]), places=2)

    def test_board_shape(self):
        d = self.vendor().get("/api/board").json
        self.assertEqual(len(d["rows"]), 36)
        row = d["rows"][0]
        self.assertEqual(len(row["markets"]), 6)
        cheapest = min(row["markets"], key=lambda m: m["avg"])
        self.assertEqual(row["cheapest_market_id"], cheapest["market_id"])

    def test_dashboard_kpis(self):
        d = self.owner().get("/api/dashboard").json
        self.assertAlmostEqual(d["bpi"]["values"][0], 100, delta=8)
        self.assertEqual(len(d["bpi"]["categories"]), 8)
        for key in ("bpi", "bpi_7d", "rising", "falling", "best_mape"):
            self.assertIn(key, d["kpis"])

    def test_export_csv(self):
        r = self.owner().get("/api/export.csv?commodity_id=1&market_id=1&start=2026-11-01")
        self.assertEqual(r.status_code, 200)
        lines = r.data.decode().strip().splitlines()
        self.assertEqual(len(lines), 31)  # header + 30 days of November
        self.assertTrue(lines[0].startswith("date,market,commodity"))


class ModelTests(Base):
    def test_forecast_has_intervals(self):
        d = self.owner().get("/api/forecast/1/1").json
        for name in models.MODEL_NAMES:
            m = d["models"][name]
            self.assertEqual(len(m["forecast"]), models.HORIZON)
            self.assertTrue(all(lo <= f <= hi for lo, f, hi in zip(m["lower"], m["forecast"], m["upper"])))
        widths = [hi - lo for lo, hi in zip(d["models"]["GBM"]["lower"], d["models"]["GBM"]["upper"])]
        self.assertGreaterEqual(widths[-1], widths[0])

    def test_backtest_beats_naive(self):
        lb = {l["model"]: l for l in models.get()["leaderboard"]}
        best = min((l for k, l in lb.items() if k != "NAIVE"), key=lambda l: l["mape"])
        self.assertLess(best["mape"], lb["NAIVE"]["mape"])
        self.assertGreater(best["skill"], 0)

    def test_classic_models(self):
        import numpy as np
        y = np.array([[10.0, 11, 12, 13, 14, 15, 16]])
        self.assertAlmostEqual(models.ma_forecast(y, 1, window=3)[0, 0], 15.0)
        self.assertAlmostEqual(models.lr_forecast(y, 1, lookback=7)[0, 0], 17.0)

    def test_training_time(self):
        t = time.time()
        models.train(progress=lambda *a: None)
        self.assertLess(time.time() - t, 60)

    def test_recommendation_rules(self):
        self.assertEqual(analytics.recommend(100, [106] * 30)["action"], "BUY NOW")
        self.assertEqual(analytics.recommend(100, [94] * 30)["action"], "WAIT")
        self.assertEqual(analytics.recommend(100, [101] * 30)["action"], "HOLD")
        r = analytics.recommend(100, [100] * 10 + [90] + [100] * 19)
        self.assertEqual(r["cheapest_day_index"], 10)


class AlertTests(Base):
    def test_detector_recall(self):
        ev = self.owner().get("/api/anomalies/evaluation").json
        self.assertGreaterEqual(ev["planted"], 20)
        self.assertGreaterEqual(ev["recall"], 90)
        self.assertGreaterEqual(ev["precision"], 70)

    def test_alerts_have_causes(self):
        d = self.owner().get("/api/anomalies?days=365").json
        self.assertGreater(d["total"], 0)
        self.assertTrue(all(a["cause"] for a in d["items"]))
        self.assertIn("typhoon", d["by_cause"])

    def test_margin_flags(self):
        d = self.owner().get("/api/margins").json
        for it in d["items"]:
            expected = (it["selling_price"] - it["cost"]) / it["cost"] * 100
            self.assertAlmostEqual(it["margin_pct"], expected, delta=0.02)
            self.assertEqual(it["flagged"], it["margin_pct"] < it["min_margin_pct"])
        self.assertGreater(d["flagged"], 0)

    def test_reprice_clears_flag(self):
        c = self.owner()
        item = next(i for i in c.get("/api/margins").json["items"] if i["flagged"])
        d = c.put(f"/api/margins/{item['id']}", json={"selling_price": item["suggested_price"]}).json
        after = next(i for i in d["items"] if i["id"] == item["id"])
        self.assertFalse(after["flagged"])


class WorkflowTests(Base):
    def test_vendor_report_flow(self):
        v = self.vendor()
        board = v.get("/api/board").json
        cab = board["rows"][0]["markets"][0]["avg"]
        r = v.post("/api/reports", json={"commodity_id": 1, "price_low": cab - 2, "price_avg": cab, "price_high": cab + 2})
        self.assertEqual(r.status_code, 201)
        self.assertIn(r.json["validation"]["verdict"], ("consistent", "unusual", "suspicious"))
        rid = r.json["id"]
        wild = v.post("/api/reports", json={"commodity_id": 1, "price_low": cab * 3, "price_avg": cab * 3.2, "price_high": cab * 3.4})
        self.assertEqual(wild.json["validation"]["verdict"], "suspicious")
        a = self.admin()
        self.assertEqual(a.post(f"/api/reports/{rid}/review", json={"decision": "approved"}).status_code, 200)
        row = db.one("SELECT source FROM prices WHERE commodity_id = 1 AND market_id = 1 AND date = ?",
                     (r.json["validation"]["date"],))
        self.assertEqual(row["source"], "vendor")
        self.assertEqual(a.post(f"/api/reports/{rid}/review", json={"decision": "approved"}).status_code, 404)
        from tinda import togaf
        self.assertTrue(all(c["passed"] for c in togaf.data_quality()["checks"]))

    def test_watchlist(self):
        c = self.owner()
        price = c.get("/api/forecast/8/1").json["price"]
        items = c.post("/api/watchlist", json={"commodity_id": 8, "market_id": 1, "target_price": price * 2,
                                               "direction": "below"}).json["items"]
        w = next(i for i in items if i["commodity_id"] == 8)
        self.assertTrue(w["triggered"])
        notes = c.get("/api/notifications").json
        self.assertTrue(any(n["kind"] == "watch" for n in notes["items"]))
        self.assertEqual(c.delete(f"/api/watchlist/{w['id']}").status_code, 200)


class SecurityTests(Base):
    def test_role_boundaries(self):
        anon = self.client()
        self.assertEqual(anon.get("/api/board").status_code, 401)
        v = self.vendor()
        for path in ("/api/margins", "/api/dashboard", "/api/forecast/1/1", "/api/users", "/api/audit"):
            self.assertEqual(v.get(path).status_code, 403, path)
        self.assertEqual(v.put("/api/margins/1", json={"selling_price": 1}).status_code, 403)
        o = self.owner()
        self.assertEqual(o.post("/api/reports", json={}).status_code, 403)
        self.assertEqual(o.post("/api/models/retrain").status_code, 403)
        self.assertEqual(o.get("/api/users").status_code, 403)

    def test_every_route_declares_roles(self):
        from tinda import togaf
        routes = togaf._routes(APP)
        self.assertFalse([r for r in routes if "UNGUARDED" in r["roles"]])

    def test_audit_written(self):
        c = self.owner()
        item = c.get("/api/margins").json["items"][0]
        c.put(f"/api/margins/{item['id']}", json={"selling_price": item["selling_price"] + 1})
        last = db.one("SELECT * FROM audit_log WHERE action = 'price.update' ORDER BY id DESC LIMIT 1")
        self.assertIsNotNone(last["user_id"])

    def test_password_hashed(self):
        for u in db.rows("SELECT password_hash FROM users"):
            self.assertRegex(u["password_hash"], r"^(scrypt|pbkdf2):")
            self.assertNotIn("123", u["password_hash"].split("$")[0])

    def test_togaf_compliance_all_pass(self):
        d = self.admin().get("/api/togaf").json
        failed = [c for c in d["phases"][8]["compliance"] if not c["passed"]]
        self.assertEqual(failed, [], failed)
        self.assertEqual(d["score"]["requirements_verified"], d["score"]["requirements_total"])


if __name__ == "__main__":
    unittest.main()
