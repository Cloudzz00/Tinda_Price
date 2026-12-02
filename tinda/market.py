"""Bagsakan market views: price comparison across markets and the detail page of one market.

Everything here reads the analytics cube, so only markets and commodities with full history are compared.
"""
import numpy as np

from . import analytics, datastore, db
from .supply import _as_of

PERIODS = (7, 30, 90, 365)


def _r(x, n=2):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def comparison(commodity_id, db_path=None):
    """Prices of one commodity at every market: today, period averages, recorded lows and highs, and the
    cheapest and most expensive market for each period. Series cover the last 365 days."""
    st = datastore.get(db_path)
    i = st.c_index(commodity_id)
    c = st.commodities[i]
    T = st.T
    periods = {}
    for p in PERIODS:
        p = min(p, T)
        rows = []
        for j, m in enumerate(st.markets):
            a = st.avg[i, j, T - p:]
            k_lo, k_hi = int(np.argmin(a)), int(np.argmax(a))
            rows.append(dict(market_id=m["id"], code=m["code"], name=m["name"], today=_r(a[-1]),
                             avg=_r(a.mean()), low=_r(a[k_lo]), low_date=st.dates[T - p + k_lo],
                             high=_r(a[k_hi]), high_date=st.dates[T - p + k_hi],
                             volume=int(np.nansum(st.volume[i, j, T - p:]))))
        ranked = sorted(rows, key=lambda r: r["avg"])
        cheapest, dearest = ranked[0], ranked[-1]
        for r in rows:
            r["vs_cheapest_pct"] = _r((r["avg"] / cheapest["avg"] - 1) * 100, 1)
            r["rank"] = ranked.index(next(x for x in ranked if x["market_id"] == r["market_id"])) + 1
        lowest = min(rows, key=lambda r: r["low"])
        periods[str(p)] = dict(days=p, markets=rows, cheapest=cheapest["code"], dearest=dearest["code"],
                               difference=_r(dearest["avg"] - cheapest["avg"]),
                               difference_pct=_r((dearest["avg"] / cheapest["avg"] - 1) * 100, 1),
                               lowest_recorded=dict(market=lowest["code"], price=lowest["low"],
                                                    date=lowest["low_date"]))
    today = sorted(periods["7"]["markets"], key=lambda r: r["today"])
    n = min(365, T)
    return dict(commodity=dict(id=c["id"], name=c["name"], category=c["category"], unit=c["unit"]),
                as_of=st.as_of, markets=[{k: m[k] for k in ("id", "code", "name")} for m in st.markets],
                today=dict(cheapest=today[0]["code"], cheapest_price=today[0]["today"],
                           dearest=today[-1]["code"], dearest_price=today[-1]["today"],
                           difference=_r(today[-1]["today"] - today[0]["today"]),
                           difference_pct=_r((today[-1]["today"] / today[0]["today"] - 1) * 100, 1)),
                periods=periods,
                series=dict(dates=st.dates[-n:],
                            prices={m["code"]: [_r(v) for v in st.avg[i, j, -n:]]
                                    for j, m in enumerate(st.markets)}))


def spread(db_path=None):
    """Every commodity at once: where it is cheapest and dearest today and how far apart they are."""
    st = datastore.get(db_path)
    rows = []
    for i, c in enumerate(st.commodities):
        today = st.avg[i, :, -1]
        cj, dj = int(np.argmin(today)), int(np.argmax(today))
        avg30 = st.avg[i, :, -30:].mean(axis=1)
        rows.append(dict(id=c["id"], name=c["name"], category=c["category"], unit=c["unit"],
                         cheapest=st.markets[cj]["code"], cheapest_price=_r(today[cj]),
                         dearest=st.markets[dj]["code"], dearest_price=_r(today[dj]),
                         difference=_r(today[dj] - today[cj]),
                         difference_pct=_r((today[dj] / today[cj] - 1) * 100, 1),
                         avg30_difference_pct=_r((avg30.max() / avg30.min() - 1) * 100, 1)))
    rows.sort(key=lambda r: -r["difference_pct"])
    return dict(as_of=st.as_of, markets=[{k: m[k] for k in ("id", "code", "name")} for m in st.markets], rows=rows)


def market_analytics(mid, db_path=None):
    """The analytics half of a market's detail page. Returns None when the market is not in the cube."""
    st = datastore.get(db_path)
    if mid not in {m["id"] for m in st.markets}:
        return None
    j = st.m_index(mid)
    T = st.T
    market = st.markets[j]
    # the market's own price index (geometric mean over its commodities, base = first 30 days)
    index = analytics._index(st.avg[:, j, :])
    kg_items = [i for i, c in enumerate(st.commodities) if c["unit"] == "kg"]
    d1 = (st.avg[:, j, -1] / st.avg[:, j, -2] - 1) * 100
    updates = []
    for i in np.argsort(-np.abs(d1))[:8]:
        updates.append(dict(commodity_id=st.commodities[i]["id"], commodity=st.commodities[i]["name"],
                            unit=st.commodities[i]["unit"], price=_r(st.avg[i, j, -1]), chg_1d=_r(d1[i])))
    vol = np.nan_to_num(st.volume[:, j, :].astype(float))
    arrivals30 = vol[:, T - 30:].sum(axis=1)
    commodities = []
    for i, c in enumerate(st.commodities):
        nat = st.national()[i, -1]
        commodities.append(dict(
            id=c["id"], name=c["name"], category=c["category"], unit=c["unit"], price=_r(st.avg[i, j, -1]),
            chg_7d=analytics._pct(st.avg[i, j, -1], st.avg[i, j, -8]),
            chg_30d=analytics._pct(st.avg[i, j, -1], st.avg[i, j, -31]),
            vs_national=analytics._pct(st.avg[i, j, -1], nat), arrivals_30d_kg=int(arrivals30[i])))
    commodities.sort(key=lambda r: r["name"])
    day_kg = vol.sum(axis=0)
    n = min(90, T)
    return dict(
        in_analytics=True, as_of=st.as_of,
        kpis=dict(monitored=len(st.commodities), avg_kg_price=_r(np.mean([st.avg[i, j, -1] for i in kg_items])),
                  index=_r(index[-1]), index_30d=analytics._pct(index[-1], index[-31]),
                  arrivals_30d_kg=int(arrivals30.sum())),
        updates=updates,
        arrivals=dict(dates=st.dates[-n:], kg=[int(v) for v in day_kg[-n:]],
                      top=sorted([dict(commodity=st.commodities[i]["name"], kg=int(arrivals30[i]))
                                  for i in range(len(st.commodities))], key=lambda r: -r["kg"])[:6]),
        trend=dict(dates=st.dates[-365:], index=[_r(v) for v in index[-365:]]),
        commodities=commodities, market=market["code"])


def market_arrivals_recent(mid, days=30, db_path=None):
    """Recorded arrivals at one market, for its detail page (the feed part is in market_analytics)."""
    rows = db.rows(
        "SELECT a.arrival_date, c.name AS commodity, a.quantity, a.unit, a.quantity_kg, a.origin FROM arrivals a "
        "JOIN commodities c ON c.id = a.commodity_id WHERE a.market_id = ? AND a.arrival_date > date(?, ?) "
        "ORDER BY a.arrival_date DESC LIMIT 20",
        (mid, _as_of(db_path), f"-{int(days)} day"), db_path=db_path)
    return rows
