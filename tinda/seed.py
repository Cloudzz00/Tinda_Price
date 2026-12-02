"""Loads the synthetic bagsakan dataset and demo accounts into SQLite."""
import csv
from datetime import datetime

from . import auth, db
from .db import ROOT

DATA = ROOT / "data"

DEMO_ACCOUNTS = [
    ("admin", "admin123", "admin", "Market Office Admin", None),
    ("owner", "owner123", "store_owner", "Market Price Monitor (demo)", None),
    ("vendor", "vendor123", "supplier", "Mang Ben (Balintawak stall 42)", "BLT"),
]

def _float(v):
    return float(v) if v not in ("", None) else None


def load_dataset(db_path=None):
    """Idempotent: does nothing if prices are already loaded."""
    with db.connect(db_path) as conn:
        if conn.execute("SELECT 1 FROM prices LIMIT 1").fetchone():
            return False
        with open(DATA / "markets.csv") as f:
            for r in csv.DictReader(f):
                conn.execute(
                    "INSERT INTO markets (code,name,city,region,lat,lon,size_index,note,municipality,province) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (r["code"], r["name"], r["city"], r["region"], float(r["lat"]), float(r["lon"]),
                     float(r["size_index"]), r["note"], r["city"], r["region"]))
        with open(DATA / "commodities.csv") as f:
            for r in csv.DictReader(f):
                conn.execute(
                    "INSERT INTO commodities (code,name,category,unit,typhoon_sensitivity,retail_markup) "
                    "VALUES (?,?,?,?,?,?)",
                    (r["code"], r["name"], r["category"], r["unit"], float(r["typhoon_sensitivity"]),
                     float(r["retail_markup"])))
        mk = {r["code"]: r["id"] for r in conn.execute("SELECT id, code FROM markets")}
        cm = {r["code"]: r["id"] for r in conn.execute("SELECT id, code FROM commodities")}
        with open(DATA / "events.csv") as f:
            for r in csv.DictReader(f):
                conn.execute(
                    "INSERT INTO events (name,type,start_date,end_date,peak_impact_pct,targets,regions) "
                    "VALUES (?,?,?,?,?,?,?)",
                    (r["name"], r["type"], r["start_date"], r["end_date"], _float(r["peak_impact_pct"]),
                     r["targets"], r["regions"]))
        with open(DATA / "bagsakan_prices.csv") as f:
            batch = []
            for r in csv.DictReader(f):
                batch.append((mk[r["market_code"]], cm[r["commodity_code"]], r["date"],
                              float(r["price_low"]), float(r["price_high"]), float(r["price_avg"]),
                              float(r["retail_price"]), int(r["volume_kg"]), int(r["typhoon_signal"]),
                              r["typhoon_name"], int(r["is_holiday"]), r["event"]))
            conn.executemany(
                "INSERT INTO prices (market_id,commodity_id,date,price_low,price_high,price_avg,retail_price,"
                "volume_kg,typhoon_signal,typhoon_name,is_holiday,event) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                batch)
    return True


def ensure_accounts(db_path=None):
    for username, pw, role, name, market_code in DEMO_ACCOUNTS:
        if auth.get_user(username=username, db_path=db_path) is None:
            market = db.one("SELECT id FROM markets WHERE code = ?", (market_code,), db_path=db_path) \
                if market_code else None
            auth.create_user(username, pw, role, name, market["id"] if market else None, db_path=db_path)


# starter monitoring rules; the thresholds follow the examples in the TINDA-PRICE alert specification
DEFAULT_RULES = [
    ("Price increase: 15% in 7 days", "price_increase", 15, 7),
    ("Price decrease: 10% in 7 days", "price_decrease", 10, 7),
    ("Unusual price movement: 25% in one day", "unusual_movement", 25, 1),
    ("Supply decrease: arrivals down 30% in 7 days", "supply_decrease", 30, 7),
    ("Market price difference: 20% above the cheapest market", "market_difference", 20, 7),
]


def ensure_default_rules(db_path=None):
    if db.one("SELECT 1 AS x FROM alert_rules", db_path=db_path):
        return
    now = datetime.now().isoformat(timespec="seconds")
    for name, rtype, thr, window in DEFAULT_RULES:
        db.execute("INSERT INTO alert_rules (name, rule_type, threshold, window_days, active, created_at) "
                   "VALUES (?,?,?,?,1,?)", (name, rtype, thr, window, now), db_path=db_path)


def bootstrap(db_path=None):
    db.init_db(db_path)
    loaded = load_dataset(db_path)
    ensure_accounts(db_path)
    ensure_default_rules(db_path)
    if loaded:
        n = db.one("SELECT COUNT(*) AS n FROM prices", db_path=db_path)["n"]
        auth.audit("dataset.load", f"Loaded synthetic bagsakan dataset ({n:,} price rows)", db_path=db_path)
    return loaded
