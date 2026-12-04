"""Centralized SQLite repository (TOGAF Phase C - Data Architecture).

Every module reads and writes through this one database: bagsakan markets,
commodities, daily bagsakan prices, supply arrivals, market events, users,
vendor price reports, watchlists, alert rules and their reviews, dataset
uploads, the audit trail, and the trained-model cache.
"""
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = Path(os.environ.get("TINDA_DB", ROOT / "tinda_bagsakan.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS markets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    region TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    size_index REAL NOT NULL DEFAULT 1.0,
    note TEXT DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    municipality TEXT NOT NULL DEFAULT '',
    province TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS commodities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'kg',
    typhoon_sensitivity REAL NOT NULL DEFAULT 0.5,
    retail_markup REAL NOT NULL DEFAULT 0.3,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS prices (
    market_id INTEGER NOT NULL REFERENCES markets(id),
    commodity_id INTEGER NOT NULL REFERENCES commodities(id),
    date TEXT NOT NULL,
    price_low REAL NOT NULL,
    price_high REAL NOT NULL,
    price_avg REAL NOT NULL,
    retail_price REAL,
    volume_kg INTEGER,
    typhoon_signal INTEGER NOT NULL DEFAULT 0,
    typhoon_name TEXT DEFAULT '',
    is_holiday INTEGER NOT NULL DEFAULT 0,
    event TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'synthetic',
    PRIMARY KEY (market_id, commodity_id, date)
);
CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date);

CREATE TABLE IF NOT EXISTS arrivals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    commodity_id INTEGER NOT NULL REFERENCES commodities(id),
    market_id INTEGER NOT NULL REFERENCES markets(id),
    arrival_date TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit TEXT NOT NULL DEFAULT 'kg',
    quantity_kg REAL NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    recorded_by INTEGER REFERENCES users(id),
    recorded_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_arrivals_date ON arrivals(arrival_date);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    peak_impact_pct REAL,
    targets TEXT DEFAULT '',
    regions TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('admin', 'supplier', 'store_owner')),
    market_id INTEGER REFERENCES markets(id)
);

CREATE TABLE IF NOT EXISTS price_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id INTEGER NOT NULL REFERENCES markets(id),
    commodity_id INTEGER NOT NULL REFERENCES commodities(id),
    date TEXT NOT NULL,
    price_low REAL NOT NULL,
    price_high REAL NOT NULL,
    price_avg REAL NOT NULL,
    reported_by INTEGER REFERENCES users(id),
    reported_at TEXT NOT NULL,
    expected_price REAL,
    z_score REAL,
    verdict TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT,
    note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS watchlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    commodity_id INTEGER NOT NULL REFERENCES commodities(id),
    market_id INTEGER NOT NULL REFERENCES markets(id),
    target_price REAL NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('below', 'above')),
    created_at TEXT NOT NULL,
    UNIQUE (user_id, commodity_id, market_id)
);

CREATE TABLE IF NOT EXISTS alert_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    rule_type TEXT NOT NULL CHECK (rule_type IN ('price_increase', 'price_decrease', 'unusual_movement',
                                                  'supply_decrease', 'market_difference')),
    commodity_id INTEGER REFERENCES commodities(id),
    market_id INTEGER REFERENCES markets(id),
    threshold REAL NOT NULL,
    window_days INTEGER NOT NULL DEFAULT 7,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_reviews (
    event_key TEXT PRIMARY KEY,
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    uploaded_by INTEGER REFERENCES users(id),
    uploaded_at TEXT NOT NULL,
    n_rows INTEGER NOT NULL,
    n_imported INTEGER NOT NULL,
    summary TEXT NOT NULL,
    raw_csv TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    detail TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS model_cache (
    key TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    payload TEXT NOT NULL
);
"""

# columns added after the first release; databases created earlier get them on start-up
MIGRATIONS = [
    ("markets", "address", "TEXT NOT NULL DEFAULT ''"),
    ("markets", "municipality", "TEXT NOT NULL DEFAULT ''"),
    ("markets", "province", "TEXT NOT NULL DEFAULT ''"),
    ("markets", "status", "TEXT NOT NULL DEFAULT 'active'"),
    ("markets", "updated_at", "TEXT NOT NULL DEFAULT ''"),
    ("commodities", "description", "TEXT NOT NULL DEFAULT ''"),
    ("commodities", "status", "TEXT NOT NULL DEFAULT 'active'"),
    ("commodities", "updated_at", "TEXT NOT NULL DEFAULT ''"),
]


@contextmanager
def connect(db_path=None):
    conn = sqlite3.connect(db_path or DEFAULT_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db(db_path=None):
    with connect(db_path) as conn:
        conn.executescript(SCHEMA)
        added = set()
        for table, column, decl in MIGRATIONS:
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
            if column not in cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
                added.add((table, column))
        # Backfill only after every column exists: copying into province while it was still missing
        # crashed the upgrade of databases created before these columns.
        if ("markets", "municipality") in added:
            # existing rows: the old city / region columns are the municipality / province
            conn.execute("UPDATE markets SET municipality = city, province = region")


def rows(sql, params=(), db_path=None):
    with connect(db_path) as conn:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]


def one(sql, params=(), db_path=None):
    with connect(db_path) as conn:
        r = conn.execute(sql, params).fetchone()
        return dict(r) if r else None


def execute(sql, params=(), db_path=None):
    with connect(db_path) as conn:
        cur = conn.execute(sql, params)
        return cur.lastrowid
