"""In-memory analytical view of the price table.

Loads `prices` once into dense numpy cubes shaped
(commodity, market, day) so the dashboard, anomaly detector and models
can work vectorised instead of issuing thousands of SQL queries. The
cube is rebuilt whenever `invalidate()` is called (e.g. after an admin
approves a vendor price report).

Only days where every commodity x market series has a value are used
for analytics ("full-coverage days"); vendor reports for a newer day
stay visible as provisional until the rest of the board catches up.
"""
import threading
from dataclasses import dataclass, field
from typing import Dict, List

import numpy as np
import pandas as pd

from . import db

_lock = threading.Lock()
_cache: Dict[str, "Store"] = {}


@dataclass
class Store:
    dates: List[str]
    markets: List[dict]
    commodities: List[dict]
    avg: np.ndarray        # (C, M, T)
    low: np.ndarray
    high: np.ndarray
    retail: np.ndarray
    volume: np.ndarray
    typhoon: np.ndarray    # (M, T) max signal at that market
    typhoon_name: List[str]
    holiday: np.ndarray    # (T,)
    events: Dict[int, List[str]] = field(default_factory=dict)  # day index -> active event names (any)
    event_by_series: Dict[tuple, str] = field(default_factory=dict)  # (c, m, t) -> event text

    @property
    def T(self):
        return len(self.dates)

    @property
    def as_of(self):
        return self.dates[-1]

    def c_index(self, commodity_id):
        for i, c in enumerate(self.commodities):
            if c["id"] == int(commodity_id):
                return i
        raise KeyError(commodity_id)

    def m_index(self, market_id):
        for i, m in enumerate(self.markets):
            if m["id"] == int(market_id):
                return i
        raise KeyError(market_id)

    def national(self):
        """Volume-weighted national average price per commodity per day (C, T)."""
        w = np.nan_to_num(self.volume, nan=0.0) + 1.0
        return (self.avg * w).sum(axis=1) / w.sum(axis=1)


def _build(db_path=None) -> Store:
    markets = db.rows("SELECT * FROM markets WHERE status = 'active' ORDER BY id", db_path=db_path)
    commodities = db.rows("SELECT * FROM commodities WHERE status = 'active' ORDER BY id", db_path=db_path)
    with db.connect(db_path) as conn:
        df = pd.read_sql_query(
            "SELECT market_id, commodity_id, date, price_low, price_high, price_avg, retail_price, "
            "volume_kg, typhoon_signal, typhoon_name, is_holiday, event FROM prices", conn)
    # Analytics universe: active markets and commodities with (nearly) the full price history. A market or
    # commodity registered on the admin pages has no history yet, so it stays out of the cube until a dataset
    # upload brings its history in. Without this filter the full-coverage days would collapse to nothing.
    if len(df):
        counts = df.groupby(["market_id", "commodity_id"]).size()
        ref = counts.max()
        per_m = counts.groupby(level="market_id").median()
        per_c = counts.groupby(level="commodity_id").median()
        markets = [m for m in markets if per_m.get(m["id"], 0) >= 0.9 * ref]
        commodities = [c for c in commodities if per_c.get(c["id"], 0) >= 0.9 * ref]
        keep = df["market_id"].isin({m["id"] for m in markets}) & df["commodity_id"].isin({c["id"] for c in commodities})
        df = df[keep]
    n_series = len(markets) * len(commodities)
    counts = df.groupby("date").size()
    full_dates = sorted(counts[counts >= n_series].index)
    df = df[df["date"].isin(set(full_dates))]

    cidx = {c["id"]: i for i, c in enumerate(commodities)}
    midx = {m["id"]: i for i, m in enumerate(markets)}
    tidx = {d: i for i, d in enumerate(full_dates)}
    C, M, T = len(commodities), len(markets), len(full_dates)
    ci = df["commodity_id"].map(cidx).to_numpy()
    mi = df["market_id"].map(midx).to_numpy()
    ti = df["date"].map(tidx).to_numpy()

    def cube(col, dtype=float):
        a = np.full((C, M, T), np.nan)
        a[ci, mi, ti] = df[col].to_numpy(dtype=float)
        return a

    typh = np.zeros((M, T))
    np.maximum.at(typh, (mi, ti), df["typhoon_signal"].to_numpy(dtype=float))
    tname = [""] * T
    named = df[df["typhoon_name"].fillna("") != ""][["date", "typhoon_name"]].drop_duplicates("date")
    for d, nm in zip(named["date"], named["typhoon_name"]):
        tname[tidx[d]] = nm
    hol = np.zeros(T, dtype=bool)
    hd = df[df["is_holiday"] == 1]["date"].unique()
    hol[[tidx[d] for d in hd]] = True

    ev_series = {}
    evd = df[df["event"].fillna("") != ""]
    for c, m, t, e in zip(evd["commodity_id"].map(cidx), evd["market_id"].map(midx),
                          evd["date"].map(tidx), evd["event"]):
        ev_series[(c, m, t)] = e
    events = {}
    for (c, m, t), e in ev_series.items():
        for name in e.split("; "):
            events.setdefault(t, [])
            if name not in events[t]:
                events[t].append(name)

    return Store(dates=full_dates, markets=markets, commodities=commodities,
                 avg=cube("price_avg"), low=cube("price_low"), high=cube("price_high"),
                 retail=cube("retail_price"), volume=cube("volume_kg"), typhoon=typh,
                 typhoon_name=tname, holiday=hol, events=events, event_by_series=ev_series)


def get(db_path=None) -> Store:
    key = str(db_path or db.DEFAULT_DB_PATH)
    with _lock:
        if key not in _cache:
            _cache[key] = _build(db_path)
        return _cache[key]


def invalidate(db_path=None):
    with _lock:
        _cache.pop(str(db_path or db.DEFAULT_DB_PATH), None)
