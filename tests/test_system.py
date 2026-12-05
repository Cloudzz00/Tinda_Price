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
from datetime import date, timedelta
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

    def test_alert_rules(self):
        a = self.admin()
        rules = a.get("/api/alert-rules").json["items"]
        self.assertEqual(len(rules), 5)  # the five starter rules
        rid = rules[0]["id"]
        self.assertEqual(a.put(f"/api/alert-rules/{rid}", json={"threshold": 0}).status_code, 400)
        feed = self.owner().get("/api/alerts?days=30").json
        self.assertGreater(feed["summary"]["total"], 0)
        inc = [e for e in feed["items"] if e["rule_type"] == "price_increase"]
        self.assertTrue(all(e["value_pct"] >= e["threshold_pct"] for e in inc))
        # high severity means at least twice the threshold, in either direction
        self.assertTrue(all((e["severity"] == "high") == (abs(e["value_pct"]) >= 2 * e["threshold_pct"])
                            for e in feed["items"]))
        # one episode per rule, commodity, market and start day
        keys = [e["key"] for e in self.owner().get("/api/alerts?days=90").json["items"]]
        self.assertEqual(len(keys), len(set(keys)))
        target = feed["items"][0]["key"]
        self.assertEqual(self.owner().post("/api/alerts/review", json={"keys": [target]}).json["reviewed"], 1)
        after = self.owner().get("/api/alerts?days=30&status=reviewed").json["items"]
        self.assertTrue(any(e["key"] == target for e in after))
        self.assertEqual(self.vendor().get("/api/alerts").status_code, 403)
        self.assertEqual(self.owner().post("/api/alert-rules", json={"rule_type": "price_increase",
                                                                      "threshold": 5}).status_code, 403)
        new = a.post("/api/alert-rules", json={"name": "Test rule", "rule_type": "unusual_movement",
                                               "threshold": 40, "window_days": 7})
        self.assertEqual(new.status_code, 201)
        added = next(r for r in new.json["items"] if r["name"] == "Test rule")
        self.assertEqual(added["window_days"], 1)  # a one-day move always compares one day
        self.assertEqual(a.delete(f"/api/alert-rules/{added['id']}").status_code, 200)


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
        self.assertEqual(v.post(f"/api/reports/{rid}/review", json={"decision": "approved"}).status_code, 403)
        o = self.owner()  # the market price monitor verifies submissions
        self.assertEqual(o.post(f"/api/reports/{rid}/review", json={"decision": "approved"}).status_code, 200)
        row = db.one("SELECT source FROM prices WHERE commodity_id = 1 AND market_id = 1 AND date = ?",
                     (r.json["validation"]["date"],))
        self.assertEqual(row["source"], "vendor")
        self.assertEqual(o.post(f"/api/reports/{rid}/review", json={"decision": "approved"}).status_code, 404)
        from tinda import togaf
        self.assertTrue(all(c["passed"] for c in togaf.data_quality()["checks"]))

    def test_price_correction(self):
        v = self.vendor()
        cab = v.get("/api/board").json["rows"][0]["markets"][0]["avg"]
        rid = v.post("/api/reports", json={"commodity_id": 1, "price_low": cab - 1, "price_avg": cab,
                                           "price_high": cab + 1}).json["id"]
        o = self.owner()
        self.assertEqual(o.put(f"/api/reports/{rid}", json={"price_low": cab - 1, "price_avg": cab + 1,
                                                            "price_high": cab + 2}).status_code, 200)
        self.assertTrue(db.one("SELECT 1 AS x FROM audit_log WHERE action = 'price.modify'"))
        self.assertEqual(v.put(f"/api/reports/{rid}", json={"price_avg": cab}).status_code, 403)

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


class CatalogTests(Base):
    def test_commodity_crud(self):
        a = self.admin()
        r = a.post("/api/catalog/commodities", json={"name": "Test Squash", "category": "Test Group", "unit": "kg",
                                                     "code": "tst-001", "description": "demo"})
        self.assertEqual(r.status_code, 201)
        cid = r.json["item"]["id"]
        self.assertEqual(r.json["item"]["code"], "TST-001")
        self.assertEqual(a.post("/api/catalog/commodities", json={"name": "test squash", "category": "x",
                                                                   "unit": "kg"}).status_code, 400)
        self.assertEqual(a.post("/api/catalog/commodities", json={"name": "Odd Unit", "category": "x",
                                                                   "unit": "barrel"}).status_code, 400)
        listed = {i["id"]: i for i in a.get("/api/catalog/commodities?status=all").json["items"]}
        self.assertFalse(listed[cid]["in_analytics"])  # no full price history yet
        self.assertEqual(a.get(f"/api/commodity/{cid}").status_code, 404)
        self.assertEqual(a.put(f"/api/catalog/commodities/{cid}", json={"status": "archived"}).status_code, 200)
        self.assertFalse(any(i["id"] == cid for i in a.get("/api/catalog/commodities").json["items"]))
        self.assertEqual(self.vendor().post("/api/catalog/commodities", json={"name": "X", "category": "Y",
                                                                               "unit": "kg"}).status_code, 403)
        h = self.owner().get("/api/catalog/commodities/1/history?days=7").json
        self.assertEqual(len(h["rows"]), 7)
        self.assertEqual(len(h["markets"]), 6)
        self.assertTrue(db.one("SELECT 1 AS x FROM audit_log WHERE action = 'commodity.create'"))

    def test_market_crud(self):
        a = self.admin()
        r = a.post("/api/catalog/markets", json={"name": "Taguig Test Market", "code": "tgg", "municipality": "Taguig",
                                                 "province": "Metro Manila", "address": "Lot 1"})
        self.assertEqual(r.status_code, 201)
        mid = r.json["item"]["id"]
        self.assertEqual(r.json["item"]["code"], "TGG")
        self.assertEqual(a.post("/api/catalog/markets", json={"name": "Dup", "code": "TGG", "municipality": "A",
                                                              "province": "B"}).status_code, 400)
        self.assertEqual(a.post("/api/catalog/markets", json={"name": "No province", "code": "NPR",
                                                              "municipality": "A"}).status_code, 400)
        self.assertIsNone(self.owner().get(f"/api/markets/{mid}").json["analytics"])
        # deactivating a market takes it out of analytics; reactivating restores it
        self.assertEqual(a.put("/api/catalog/markets/1", json={"status": "inactive"}).status_code, 200)
        try:
            self.assertNotIn(1, [m["id"] for m in a.get("/api/meta").json["markets"]])
            self.assertEqual(len(a.get("/api/board").json["markets"]), 5)
        finally:
            a.put("/api/catalog/markets/1", json={"status": "active"})
        self.assertEqual(len(a.get("/api/board").json["markets"]), 6)
        self.assertEqual(self.vendor().put("/api/catalog/markets/1", json={"status": "inactive"}).status_code, 403)


class SupplyTests(Base):
    def test_arrivals(self):
        v = self.vendor()
        own = v.get("/api/session").json["user"]["market_id"]
        other = 2 if own != 2 else 3
        as_of = self.owner().get("/api/meta").json["as_of"]
        r = v.post("/api/arrivals", json={"commodity_id": 1, "market_id": own, "arrival_date": as_of,
                                          "quantity": 2, "unit": "sack", "origin": "Benguet"})
        self.assertEqual(r.status_code, 201)
        aid = r.json["id"]
        self.assertEqual(v.post("/api/arrivals", json={"commodity_id": 1, "market_id": other, "arrival_date": as_of,
                                                       "quantity": 2, "unit": "kg"}).status_code, 400)
        self.assertEqual(v.post("/api/arrivals", json={"commodity_id": 1, "market_id": own, "arrival_date": "2099-01-01",
                                                       "quantity": 2, "unit": "kg"}).status_code, 400)
        rep = v.get(f"/api/arrivals?start={as_of}&end={as_of}&market_id={own}&commodity_id=0&granularity=day"
                    "&source=recorded").json
        rec = next(x for x in rep["records"] if x["id"] == aid)
        self.assertEqual(rec["quantity_kg"], 100.0)  # two sacks of 50 kg
        self.assertEqual(v.put(f"/api/arrivals/{aid}", json={"quantity": 3, "unit": "kg"}).status_code, 200)
        self.assertTrue(db.one("SELECT 1 AS x FROM audit_log WHERE action = 'arrival.update'"))
        start = (date.fromisoformat(as_of) - timedelta(days=89)).isoformat()
        d = self.owner().get(f"/api/arrivals?start={start}&end={as_of}&market_id=0&commodity_id=0"
                             "&granularity=month&source=all").json
        self.assertAlmostEqual(sum(d["series"]["total"]), d["summary"]["total_kg"], delta=1)
        self.assertGreater(d["summary"]["feed_kg"], 0)  # the market feed counts too
        self.assertGreater(d["summary"]["recorded_kg"], 0)
        self.assertEqual(self.owner().get(f"/api/arrivals?start={start}&end={as_of}&market_id=0&commodity_id=0"
                                          "&granularity=day&source=all").status_code, 200)


class MarketTests(Base):
    def test_market_comparison(self):
        d = self.owner().get("/api/market-comparison?commodity_id=1").json
        p = d["periods"]["30"]
        cheapest = min(p["markets"], key=lambda r: r["avg"])
        dearest = max(p["markets"], key=lambda r: r["avg"])
        self.assertEqual(p["cheapest"], cheapest["code"])
        self.assertEqual(p["dearest"], dearest["code"])
        self.assertAlmostEqual(p["difference"], dearest["avg"] - cheapest["avg"], delta=0.02)
        self.assertEqual(len(d["series"]["prices"]), 6)
        spread = self.owner().get("/api/market-comparison?commodity_id=0").json["spread"]
        self.assertEqual(len(spread["rows"]), 36)
        self.assertGreaterEqual(spread["rows"][0]["difference_pct"], spread["rows"][-1]["difference_pct"])

    def test_market_detail(self):
        d = self.owner().get("/api/markets/1").json
        self.assertTrue(d["analytics"]["in_analytics"])
        self.assertEqual(d["analytics"]["kpis"]["monitored"], 36)
        self.assertEqual(len(d["analytics"]["commodities"]), 36)
        self.assertEqual(len(d["analytics"]["arrivals"]["kg"]), 90)


class InsightTests(Base):
    def test_supply_insights(self):
        d = self.owner().get("/api/insights?commodity_id=1&days=90").json
        self.assertEqual(len(d["commodities"]), 36)
        self.assertTrue(all(r["status"] in ("High", "Low", "Normal") for r in d["commodities"]))
        sel = d["selected"]
        self.assertEqual(len(sel["markets"]), 6)
        self.assertEqual(len(sel["trend"]["labels"]), 26)
        self.assertTrue(-1 <= sel["relation"]["corr"] <= 1)
        self.assertLessEqual(len(sel["scatter"]), 300)

    def test_scenarios(self):
        import math
        d = self.owner().get("/api/scenarios").json
        self.assertEqual(len(d["commodities"]), 36)
        self.assertLess(d["assumed"], 0)
        self.assertTrue(all(c["data_check"] in ("confirms", "does not confirm", "insufficient")
                            for c in d["commodities"]))
        # a 20% cut in arrivals raises the price under the assumed (negative) elasticity
        self.assertGreater(math.exp(d["assumed"] * math.log(0.8)) - 1, 0)


class ReportTests(Base):
    def test_market_reports(self):
        a = self.admin()
        kinds = [k["key"] for k in a.get("/api/market-reports").json["kinds"]]
        self.assertEqual(len(kinds), 7)
        for k in kinds:
            r = a.post("/api/market-reports", json={"kind": k, "days": 30}).json
            self.assertTrue(r["columns"], k)
            for row in r["rows"][:5]:
                self.assertTrue(all(c["key"] in row for c in r["columns"]), k)
        self.assertEqual(self.owner().post("/api/market-reports", json={"kind": "daily"}).status_code, 200)
        self.assertEqual(self.vendor().post("/api/market-reports", json={"kind": "daily"}).status_code, 403)
        self.assertEqual(a.post("/api/market-reports", json={"kind": "nope"}).status_code, 400)
        self.assertTrue(db.one("SELECT 1 AS x FROM audit_log WHERE action = 'report.generate'"))


class DatasetTests2(Base):
    def test_dataset_upload(self):
        a = self.admin()
        a.post("/api/catalog/commodities", json={"name": "Upload Test Item", "category": "Test", "unit": "kg",
                                                 "code": "UPL"})
        lines = ["date,market_code,commodity_code,price_low,price_high,price_avg,volume_kg",
                 "2026-01-01,BLT,UPL,10,12,11,500",      # valid, new
                 "2026-01-02,BLT,UPL,10,12,11,500",      # valid, new
                 "2026-01-03,BLT,UPL,15,12,11,500",      # low above high
                 "2026-01-04,BLT,ZZZ,10,12,11,500",      # unknown commodity
                 "2099-01-01,BLT,UPL,10,12,11,500",      # future date
                 "bad,BLT,UPL,10,12,11,500",             # bad date
                 "2026-01-01,BLT,UPL,10,12,11,500",      # repeated inside the file
                 "2026-01-01,BLT,TOM,99,100,99.5,1"]     # already in the dataset: never overwritten
        content = "\n".join(lines)
        before = db.one("SELECT price_avg FROM prices WHERE market_id = 1 AND date = '2026-01-01' "
                        "AND commodity_id = (SELECT id FROM commodities WHERE code = 'TOM')")["price_avg"]
        s = a.post("/api/dataset/upload", json={"filename": "t.csv", "content": content, "commit": False}).json["summary"]
        self.assertEqual(s["rows"], 8)
        self.assertEqual(s["valid"], 3)
        self.assertEqual(s["rejected"], 4)
        self.assertEqual(s["duplicates"], 1)
        self.assertEqual(s["already_in_dataset"], 1)
        self.assertEqual(s["to_import"], 2)
        self.assertEqual(self.vendor().post("/api/dataset/upload", json={"filename": "t.csv", "content": content,
                                                                          "commit": True}).status_code, 403)
        self.assertEqual(a.post("/api/dataset/upload", json={"filename": "t.csv", "content": "a,b\n1,2",
                                                             "commit": False}).status_code, 400)
        c = a.post("/api/dataset/upload", json={"filename": "t.csv", "content": content, "commit": True}).json
        self.assertTrue(c["committed"])
        self.assertEqual(c["summary"]["imported"], 2)
        rows = db.rows("SELECT source FROM prices WHERE commodity_id = (SELECT id FROM commodities WHERE code = 'UPL')")
        self.assertEqual(sorted(r["source"] for r in rows), ["upload", "upload"])
        after = db.one("SELECT price_avg FROM prices WHERE market_id = 1 AND date = '2026-01-01' "
                       "AND commodity_id = (SELECT id FROM commodities WHERE code = 'TOM')")["price_avg"]
        self.assertEqual(before, after)
        self.assertEqual(len(a.get("/api/dataset/uploads").json["items"]), 1)


class SecurityTests(Base):
    def test_role_boundaries(self):
        anon = self.client()
        self.assertEqual(anon.get("/api/board").status_code, 401)
        v = self.vendor()
        for path in ("/api/alerts", "/api/alert-rules", "/api/dashboard", "/api/forecast/1/1", "/api/users",
                     "/api/audit", "/api/insights", "/api/scenarios"):
            self.assertEqual(v.get(path).status_code, 403, path)
        self.assertEqual(v.post("/api/catalog/commodities", json={"name": "A", "category": "B", "unit": "kg"}).status_code, 403)
        self.assertEqual(v.post("/api/dataset/upload", json={"content": "x"}).status_code, 403)
        o = self.owner()
        self.assertEqual(o.post("/api/reports", json={}).status_code, 403)
        self.assertEqual(o.post("/api/models/retrain").status_code, 403)
        self.assertEqual(o.get("/api/users").status_code, 403)
        self.assertEqual(o.post("/api/catalog/markets", json={}).status_code, 403)

    def test_every_route_declares_roles(self):
        from tinda import togaf
        routes = togaf._routes(APP)
        self.assertFalse([r for r in routes if "UNGUARDED" in r["roles"]])

    def test_audit_written(self):
        a = self.admin()
        a.put("/api/catalog/commodities/1", json={"description": "Audited edit"})
        last = db.one("SELECT * FROM audit_log WHERE action = 'commodity.update' ORDER BY id DESC LIMIT 1")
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


class UpgradeTests(Base):
    def test_old_database_upgrades(self):
        """A database created before markets had municipality/province (as in an older checkout or
        Codespace) must upgrade instead of crashing on start."""
        import sqlite3
        path = os.path.join(TMP, "old-schema.db")
        conn = sqlite3.connect(path)
        conn.execute("CREATE TABLE markets (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, "
                     "name TEXT NOT NULL, city TEXT NOT NULL, region TEXT NOT NULL, lat REAL NOT NULL, "
                     "lon REAL NOT NULL, size_index REAL NOT NULL DEFAULT 1.0, note TEXT DEFAULT '')")
        conn.execute("INSERT INTO markets (code, name, city, region, lat, lon) "
                     "VALUES ('BLT', 'Balintawak', 'Quezon City', 'Metro Manila', 14.66, 121.0)")
        conn.commit()
        conn.close()
        db.init_db(path)
        row = db.one("SELECT municipality, province FROM markets WHERE code = 'BLT'", db_path=path)
        self.assertEqual(row, {"municipality": "Quezon City", "province": "Metro Manila"})


class PublicPriceTests(Base):
    def test_public_prices_open_without_login(self):
        r = self.client().get("/api/public/prices")
        self.assertEqual(r.status_code, 200)
        d = r.json
        self.assertEqual(len(d["rows"]), 36)
        row = d["rows"][0]
        self.assertEqual(row["cheapest"]["price"], min(m["price"] for m in row["markets"]))
        self.assertGreater(row["retail"], 0)

    def test_public_prices_expose_only_prices(self):
        d = self.client().get("/api/public/prices").json
        text = str(d).lower()
        for private in ("volume", "forecast", "z_score", "verdict", "reported_by", "alert", "username"):
            self.assertNotIn(private, text, private)


if __name__ == "__main__":
    unittest.main()
