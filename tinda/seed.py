"""Loads the synthetic bagsakan dataset and demo accounts into SQLite."""
import csv
from datetime import date, datetime, timedelta

from . import auth, db
from .db import ROOT

DATA = ROOT / "data"

DEMO_ACCOUNTS = [
    ("admin", "admin123", "admin", "Market Office Admin", None),
    ("owner", "owner123", "store_owner", "Aling Nena's Sari-Sari", None),
    ("vendor", "vendor123", "supplier", "Mang Ben (Balintawak stall 42)", "BLT"),
]

# what the demo store sells, where it usually buys it, and its margin policy
STORE_ITEMS = [
    ("RRG", "URD", 12, 18), ("RWM", "URD", 12, 18), ("EGM", "PMM", 10, 16),
    ("RON", "DIV", 18, 28), ("GIM", "DIV", 18, 28), ("TOM", "BLT", 20, 32),
    ("CAB", "BLT", 20, 32), ("CAR", "BLT", 20, 30), ("POT", "BLT", 18, 28),
    ("SAY", "BLT", 22, 35), ("EGP", "BLT", 20, 30), ("SQH", "BLT", 20, 32),
    ("CLM", "DIV", 22, 35), ("BLK", "DIV", 18, 28), ("CHL", "DIV", 22, 35),
    ("GIN", "DIV", 20, 30), ("CHK", "PMM", 12, 20), ("PKL", "PMM", 10, 18),
    ("BGS", "PMM", 12, 20), ("GLG", "PMM", 12, 20),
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
                    "INSERT INTO markets (code,name,city,region,lat,lon,size_index,note) VALUES (?,?,?,?,?,?,?,?)",
                    (r["code"], r["name"], r["city"], r["region"], float(r["lat"]), float(r["lon"]),
                     float(r["size_index"]), r["note"]))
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


def ensure_store(db_path=None):
    if db.one("SELECT 1 AS x FROM store_profile", db_path=db_path):
        return
    db.execute("INSERT INTO store_profile (id,name,city,lat,lon) VALUES (1,?,?,?,?)",
               ("Aling Nena's Sari-Sari Store", "Quezon City (Project 4)", 14.6280, 121.0710),
               db_path=db_path)
    last = db.one("SELECT MAX(date) AS d FROM prices", db_path=db_path)["d"]
    # prices were last set ~6 weeks ago: some items have drifted below their margin floor
    set_on = (date.fromisoformat(last) - timedelta(days=42)).isoformat()
    for ccode, mcode, min_m, target_m in STORE_ITEMS:
        r = db.one(
            "SELECT p.price_avg, c.id AS cid, m.id AS mid FROM prices p "
            "JOIN commodities c ON c.id = p.commodity_id JOIN markets m ON m.id = p.market_id "
            "WHERE c.code = ? AND m.code = ? AND p.date = ?", (ccode, mcode, set_on), db_path=db_path)
        price = round(r["price_avg"] * (1 + target_m / 100))
        db.execute(
            "INSERT INTO store_items (commodity_id,market_id,selling_price,min_margin_pct,target_margin_pct,"
            "updated_at) VALUES (?,?,?,?,?,?)", (r["cid"], r["mid"], price, min_m, target_m, set_on),
            db_path=db_path)


def bootstrap(db_path=None):
    db.init_db(db_path)
    loaded = load_dataset(db_path)
    ensure_accounts(db_path)
    ensure_store(db_path)
    if loaded:
        n = db.one("SELECT COUNT(*) AS n FROM prices", db_path=db_path)["n"]
        auth.audit("dataset.load", f"Loaded synthetic bagsakan dataset ({n:,} price rows)", db_path=db_path)
    return loaded
