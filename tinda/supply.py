"""Supply and arrivals: recorded arrivals, the market feed, supply insights and price-scenario elasticities.

Arrivals come from two sources. The market feed is the daily volume in the price table (synthetic in this
dataset); recorded arrivals are entered by the market office, a monitor or the vendor at their own market.
Both are shown together in totals, charts and reports, with the source kept on every row.
"""
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from . import datastore, db
from .catalog import ValidationError

ARRIVAL_UNITS = {"kg": 1.0, "sack": 50.0, "ton": 1000.0}  # sack = 50 kg bag; conversion to kilograms


def _now():
    return datetime.now().isoformat(timespec="seconds")


def _as_of(db_path=None):
    return db.one("SELECT MAX(date) AS d FROM prices", db_path=db_path)["d"]


# ----------------------------------------------------------------------------- recorded arrivals
def _validate_arrival(data, user, cur=None, db_path=None):
    try:
        cid, mid = int(data.get("commodity_id") or cur["commodity_id"]), int(data.get("market_id") or cur["market_id"])
    except (TypeError, ValueError, KeyError):
        raise ValidationError("Commodity and market are required")
    if user["role"] == "supplier" and mid != user["market_id"]:
        raise ValidationError("Vendors can record arrivals only for their own market")
    if not db.one("SELECT 1 AS x FROM commodities WHERE id = ? AND status = 'active'", (cid,), db_path=db_path):
        raise ValidationError("Choose an active commodity")
    if not db.one("SELECT 1 AS x FROM markets WHERE id = ? AND status = 'active'", (mid,), db_path=db_path):
        raise ValidationError("Choose an active bagsakan market")
    d = str(data.get("arrival_date") or (cur["arrival_date"] if cur else "")).strip()
    try:
        day = date.fromisoformat(d)
    except ValueError:
        raise ValidationError("Arrival date must be YYYY-MM-DD")
    if day > date.today():
        raise ValidationError("Arrival date can't be in the future")
    try:
        qty = float(data.get("quantity", cur["quantity"] if cur else 0))
    except (TypeError, ValueError):
        raise ValidationError("Quantity must be a number")
    if not 0 < qty <= 1_000_000:
        raise ValidationError("Quantity must be above 0 and at most 1,000,000")
    unit = data.get("unit", cur["unit"] if cur else "kg")
    if unit not in ARRIVAL_UNITS:
        raise ValidationError(f"Unit must be one of: {', '.join(ARRIVAL_UNITS)}")
    origin = str(data.get("origin", cur["origin"] if cur else "") or "").strip()[:120]
    return dict(commodity_id=cid, market_id=mid, arrival_date=day.isoformat(), quantity=qty, unit=unit,
                quantity_kg=round(qty * ARRIVAL_UNITS[unit], 2), origin=origin)


def record_arrival(data, user, db_path=None):
    v = _validate_arrival(data, user, db_path=db_path)
    aid = db.execute(
        "INSERT INTO arrivals (commodity_id, market_id, arrival_date, quantity, unit, quantity_kg, origin, "
        "recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (v["commodity_id"], v["market_id"], v["arrival_date"], v["quantity"], v["unit"], v["quantity_kg"],
         v["origin"], user["id"], _now()), db_path=db_path)
    return aid


def update_arrival(aid, data, user, db_path=None):
    cur = db.one("SELECT * FROM arrivals WHERE id = ?", (aid,), db_path=db_path)
    if not cur:
        raise KeyError(aid)
    if user["role"] == "supplier" and cur["market_id"] != user["market_id"]:
        raise ValidationError("Vendors can edit only arrivals at their own market")
    v = _validate_arrival(data, user, cur=cur, db_path=db_path)
    db.execute("UPDATE arrivals SET commodity_id=?, market_id=?, arrival_date=?, quantity=?, unit=?, "
               "quantity_kg=?, origin=?, updated_at=? WHERE id=?",
               (v["commodity_id"], v["market_id"], v["arrival_date"], v["quantity"], v["unit"], v["quantity_kg"],
                v["origin"], _now(), aid), db_path=db_path)
    return dict(before=dict(cur), after=v)


def _bucket(dates, granularity):
    s = pd.to_datetime(dates)
    if granularity == "week":
        return (s - pd.to_timedelta(s.dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")
    if granularity == "month":
        return s.dt.strftime("%Y-%m-01")
    return s.dt.strftime("%Y-%m-%d")


def arrivals_report(start=None, end=None, market_id=None, commodity_id=None, granularity="day", source="all",
                    user=None, db_path=None):
    """Arrivals in a window, from the market feed and recorded entries together.
    user: a vendor only ever sees their own market."""
    as_of = _as_of(db_path)
    end = end or as_of
    start = start or (date.fromisoformat(end) - timedelta(days=89)).isoformat()
    if user and user["role"] == "supplier":
        market_id = user["market_id"]
    f_m = f" AND market_id = {int(market_id)}" if market_id else ""
    f_c = f" AND commodity_id = {int(commodity_id)}" if commodity_id else ""
    frames = []
    if source in ("all", "feed"):
        feed = db.rows(
            "SELECT date, market_id, commodity_id, SUM(volume_kg) AS kg FROM prices WHERE volume_kg IS NOT NULL "
            f"AND date BETWEEN ? AND ?{f_m}{f_c} GROUP BY date, market_id, commodity_id", (start, end), db_path=db_path)
        if feed:
            df = pd.DataFrame(feed).rename(columns={"date": "day"})
            df["source"] = "feed"
            frames.append(df)
    if source in ("all", "recorded"):
        rec = db.rows(
            "SELECT arrival_date AS day, market_id, commodity_id, SUM(quantity_kg) AS kg FROM arrivals "
            f"WHERE arrival_date BETWEEN ? AND ?{f_m}{f_c} GROUP BY arrival_date, market_id, commodity_id",
            (start, end), db_path=db_path)
        if rec:
            df = pd.DataFrame(rec)
            df["source"] = "recorded"
            frames.append(df)
    names = {c["id"]: c for c in db.rows("SELECT id, name, unit, category FROM commodities", db_path=db_path)}
    codes = {m["id"]: m["code"] for m in db.rows("SELECT id, code FROM markets", db_path=db_path)}
    if frames:
        df = pd.concat(frames, ignore_index=True)
    else:
        df = pd.DataFrame(columns=["day", "market_id", "commodity_id", "kg", "source"])
    total = float(df["kg"].sum()) if len(df) else 0.0
    days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    prev_end = date.fromisoformat(start) - timedelta(days=1)
    prev_start = prev_end - timedelta(days=days - 1)

    def window_kg(a, b):
        kg = 0.0
        if source in ("all", "feed"):
            kg += db.one("SELECT COALESCE(SUM(volume_kg),0) AS kg FROM prices WHERE volume_kg IS NOT NULL "
                         f"AND date BETWEEN ? AND ?{f_m}{f_c}", (a, b), db_path=db_path)["kg"]
        if source in ("all", "recorded"):
            kg += db.one("SELECT COALESCE(SUM(quantity_kg),0) AS kg FROM arrivals WHERE arrival_date BETWEEN ? AND ?"
                         f"{f_m}{f_c}", (a, b), db_path=db_path)["kg"]
        return float(kg)

    prev = window_kg(prev_start.isoformat(), prev_end.isoformat())
    by_commodity, by_market, series = [], [], {"labels": [], "total": [], "by_commodity": {}}
    if len(df):
        g = df.groupby("commodity_id")["kg"].sum().sort_values(ascending=False)
        by_commodity = [dict(commodity_id=int(k), name=names[int(k)]["name"], unit=names[int(k)]["unit"],
                             category=names[int(k)]["category"], kg=round(float(v), 1),
                             share=round(float(v) / total * 100, 1) if total else 0.0) for k, v in g.items()]
        g = df.groupby("market_id")["kg"].sum().sort_values(ascending=False)
        by_market = [dict(market_id=int(k), code=codes[int(k)], kg=round(float(v), 1),
                          share=round(float(v) / total * 100, 1) if total else 0.0) for k, v in g.items()]
        df["bucket"] = _bucket(df["day"], granularity)
        top = [r["commodity_id"] for r in by_commodity[:5]]
        df["group"] = df["commodity_id"].map(lambda c: names[int(c)]["name"] if int(c) in top else "Other")
        tot = df.groupby("bucket")["kg"].sum()
        series["labels"] = list(tot.index)
        series["total"] = [round(float(v), 1) for v in tot.values]
        pv = df.pivot_table(index="bucket", columns="group", values="kg", aggfunc="sum", fill_value=0)
        for col in pv.columns:
            series["by_commodity"][col] = [round(float(v), 1) for v in pv.reindex(tot.index, fill_value=0)[col]]
    recs = db.rows(
        "SELECT a.*, c.name AS commodity, c.unit AS commodity_unit, m.code AS market, u.display_name AS recorded_by_name "
        "FROM arrivals a JOIN commodities c ON c.id = a.commodity_id JOIN markets m ON m.id = a.market_id "
        "LEFT JOIN users u ON u.id = a.recorded_by "
        f"WHERE a.arrival_date BETWEEN ? AND ?{f_m.replace('market_id', 'a.market_id')}"
        f"{f_c.replace('commodity_id', 'a.commodity_id')} ORDER BY a.arrival_date DESC, a.id DESC LIMIT 200",
        (start, end), db_path=db_path)
    change = round((total / prev - 1) * 100, 1) if prev else None
    return dict(as_of=as_of, start=start, end=end, granularity=granularity, days=days,
                summary=dict(total_kg=round(total, 1), avg_daily_kg=round(total / days, 1),
                             feed_kg=round(float(df.loc[df["source"] == "feed", "kg"].sum()), 1) if len(df) else 0.0,
                             recorded_kg=round(float(df.loc[df["source"] == "recorded", "kg"].sum()), 1) if len(df) else 0.0,
                             records=db.one("SELECT COUNT(*) AS n FROM arrivals WHERE arrival_date BETWEEN ? AND ?"
                                            f"{f_m}{f_c}", (start, end), db_path=db_path)["n"],
                             change_pct=change, prev_kg=round(float(prev), 1)),
                by_commodity=by_commodity, by_market=by_market, series=series, records=recs,
                units=list(ARRIVAL_UNITS))


# ----------------------------------------------------------------------------- supply insights + elasticities
def _relation(st, i=None, window=365):
    """Pooled daily relation between arrivals and prices: slope of d ln(price) on d ln(arrivals), correlation,
    R-squared and sample size, over the last `window` days across markets (commodity i, or all)."""
    T = st.T
    n = min(window, T - 1)
    P = np.log(st.avg[:, :, -(n + 1):])
    V = np.where(st.volume[:, :, -(n + 1):] > 0, st.volume[:, :, -(n + 1):], np.nan)
    dP, dQ = np.diff(P, axis=2), np.diff(np.log(V), axis=2)
    if i is not None:
        dP, dQ = dP[i][None], dQ[i][None]
    x, y = dQ.reshape(-1), dP.reshape(-1)
    ok = np.isfinite(x) & np.isfinite(y) & (np.abs(x) < 1) & (np.abs(y) < 1)
    x, y = x[ok], y[ok]
    if len(x) < 30 or x.var() == 0:
        return dict(beta=None, corr=None, r2=None, n=int(len(x)))
    corr = float(np.corrcoef(x, y)[0, 1])
    beta = float(np.cov(x, y, bias=True)[0, 1] / x.var())
    return dict(beta=round(beta, 4), corr=round(corr, 3), r2=round(corr * corr, 4), n=int(len(x)))


def _interpret(corr):
    if corr is None:
        return "Not enough data to measure a relationship."
    if corr <= -0.3:
        return "Strong inverse relationship: prices tend to rise when arrivals fall."
    if corr <= -0.1:
        return "Weak inverse relationship: lower arrivals only nudge prices up."
    if corr < 0.1:
        return "No clear relationship: arrivals alone do not explain the daily price moves."
    return "Prices and arrivals move together, which usually means demand is driving both."


def insights(commodity_id=None, days=90, db_path=None):
    st = datastore.get(db_path)
    T = st.T
    d = max(7, min(int(days), T // 2))
    V = np.nan_to_num(st.volume.astype(float))  # (C, M, T); missing volume counts as zero
    recent = V[:, :, T - d:].sum(axis=(1, 2))
    prev = V[:, :, T - 2 * d:T - d].sum(axis=(1, 2))
    typical = V[:, :, max(0, T - 365):].sum(axis=(1, 2)) / min(365, T) * d
    nat = st.national()
    rows = []
    for i, c in enumerate(st.commodities):
        ratio = recent[i] / typical[i] if typical[i] else np.nan
        status = "High" if ratio >= 1.05 else "Low" if ratio <= 0.95 else "Normal"
        rel = _relation(st, i)
        rows.append(dict(id=c["id"], name=c["name"], category=c["category"], unit=c["unit"],
                         arrivals_kg=round(float(recent[i]), 0),
                         change_pct=round((recent[i] / prev[i] - 1) * 100, 1) if prev[i] else None,
                         vs_typical_pct=round((ratio - 1) * 100, 1) if np.isfinite(ratio) else None,
                         status=status, price=round(float(nat[i, -1]), 2),
                         price_change_pct=round((nat[i, -1] / nat[i, T - d - 1] - 1) * 100, 1),
                         corr=rel["corr"], beta=rel["beta"], r2=rel["r2"], n=rel["n"]))
    rows.sort(key=lambda r: -(r["arrivals_kg"]))
    market_rows = []
    total_all = recent.sum() or 1
    for j, m in enumerate(st.markets):
        kg = float(V[:, j, T - d:].sum())
        market_rows.append(dict(market_id=m["id"], code=m["code"], name=m["name"], kg=round(kg, 0),
                                share=round(kg / total_all * 100, 1)))
    market_rows.sort(key=lambda r: -r["kg"])
    out = dict(as_of=st.as_of, window_days=d, commodities=rows, markets=market_rows, selected=None,
               relation_note=("Each dot pairs one day's change in arrivals with that day's change in price, pooled "
                              "over the markets. The slope is the price elasticity used by the scenario page."))
    if commodity_id:
        i = st.c_index(commodity_id)
        c = st.commodities[i]
        mkt = [dict(market_id=m["id"], code=m["code"], name=m["name"],
                    kg=round(float(V[i, j, T - d:].sum()), 0)) for j, m in enumerate(st.markets)]
        share_total = sum(x["kg"] for x in mkt) or 1
        for x in mkt:
            x["share"] = round(x["kg"] / share_total * 100, 1)
        ranked = sorted(mkt, key=lambda x: -x["kg"])
        weeks = 26
        wk_start = T - 7 * weeks
        trend = {m["code"]: [round(float(v), 0) for v in V[i, j, wk_start:].reshape(weeks, 7).sum(axis=1)]
                 for j, m in enumerate(st.markets)}
        trend_labels = [st.dates[wk_start + 7 * k] for k in range(weeks)]
        months, monthly = [], []
        for t in range(max(0, T - 365), T):
            ym = st.dates[t][:7]
            if not months or months[-1] != ym:
                months.append(ym)
                monthly.append(0.0)
            monthly[-1] += float(V[i, :, t].sum())
        # scatter: one point per market-day, thinned to at most 300 points
        n = min(365, T - 1)
        P = np.log(st.avg[i, :, -(n + 1):])
        Q = np.where(st.volume[i, :, -(n + 1):] > 0, st.volume[i, :, -(n + 1):], np.nan)
        x, y = np.diff(np.log(Q), axis=1).reshape(-1), np.diff(P, axis=1).reshape(-1)
        ok = np.isfinite(x) & np.isfinite(y) & (np.abs(x) < 1) & (np.abs(y) < 1)
        pts = np.column_stack([x[ok], y[ok]])
        if len(pts) > 300:
            pts = pts[np.linspace(0, len(pts) - 1, 300).astype(int)]
        rel = _relation(st, i)
        out["selected"] = dict(
            commodity=dict(id=c["id"], name=c["name"], category=c["category"], unit=c["unit"]),
            markets=mkt, high_markets=ranked[:2], low_markets=ranked[-2:][::-1],
            trend=dict(labels=trend_labels, series=trend), monthly=dict(labels=months, kg=[round(v, 0) for v in monthly]),
            scatter=[[round(float(a), 4), round(float(b), 4)] for a, b in pts],
            relation=dict(rel, interpretation=_interpret(rel["corr"])))
    return out


ASSUMED_ELASTICITY = -0.3  # default short-run price response to arrivals, used when the data does not confirm one


def scenario_base(db_path=None):
    """Inputs for the scenario page. The scenario engine applies a price elasticity to arrivals shocks:
    a supply change of s% moves the price by exp(beta x ln(1 + s)) - 1. Two values are reported per commodity:
      - beta_data: estimated from history (least squares on daily log changes over the last 365 days, pooled over
        markets), with its fit (R-squared) and sample size, and a check of whether it has the expected sign;
      - beta_assumed: the short-run elasticity the scenarios use by default (editable on the page).
    The scenario page shows both, so a user can see when the data does not support the assumption."""
    st = datastore.get(db_path)
    nat = st.national()
    rows = []
    for i, c in enumerate(st.commodities):
        rel = _relation(st, i)
        if rel["beta"] is None or rel["n"] < 200:
            check = "insufficient"
        elif rel["beta"] < 0 and rel["r2"] >= 0.005:
            check = "confirms"
        else:
            check = "does not confirm"
        rows.append(dict(id=c["id"], name=c["name"], category=c["category"], unit=c["unit"],
                         price=round(float(nat[i, -1]), 2), beta_data=rel["beta"], corr=rel["corr"],
                         r2=rel["r2"], n=rel["n"], beta_assumed=ASSUMED_ELASTICITY, data_check=check))
    return dict(as_of=st.as_of, window_days=min(365, st.T - 1), assumed=ASSUMED_ELASTICITY, commodities=rows,
                methodology=("Scenarios apply a price elasticity to a change in arrivals: a supply change of s% moves "
                             "the price by exp(beta x ln(1 + s)) - 1, so a 20% cut with beta = -0.3 raises the price "
                             "about 6%. The default beta is an assumption (-0.3, editable). The estimate from the data "
                             "is shown beside it: daily least squares of d ln(price) on d ln(arrivals) over the last "
                             "365 days, pooled over markets. When the data does not confirm the sign, the scenario is "
                             "indicative only."))
