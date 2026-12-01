"""Market reports: the seven report types the market office and monitors export as CSV or PDF.

A report is a table built from the analytics cube (and the recorded arrivals and alerts). The same rows are
shown on screen, exported as CSV, and printed to PDF from the browser, so the three always agree.
"""
from datetime import date, timedelta

import numpy as np
import pandas as pd

from . import alerts, analytics, datastore, db, models, supply

KINDS = {
    "daily": dict(label="Daily Wholesale Price Report", default_days=1,
                  help="Low, high and average wholesale price per commodity and market for the latest day."),
    "weekly": dict(label="Weekly Price Monitoring Report", default_days=56,
                   help="Weekly average, low and high per commodity, with the change from the week before."),
    "monthly": dict(label="Monthly Commodity Price Report", default_days=365,
                    help="Monthly average, low and high per commodity, with the change from the month before."),
    "comparison": dict(label="Market Comparison Report", default_days=30,
                       help="Average price per commodity at each market and the premium over the cheapest one."),
    "supply": dict(label="Supply and Arrivals Report", default_days=30,
                   help="Arrivals per commodity in kilograms, from the market feed and recorded arrivals."),
    "forecast": dict(label="Price Forecast Report", default_days=1,
                     help="Model forecast for 7, 14 and 30 days ahead for every series, with the model's error."),
    "alerts": dict(label="Price Alert Summary", default_days=30,
                   help="Alerts raised in the period by rule type and severity, and how many are still open."),
}

LIMIT = 3000


def _col(key, label, kind="text"):
    return dict(key=key, label=label, kind=kind)


def _cols_for(kind):
    return {
        "daily": [_col("date", "Date"), _col("commodity", "Commodity"), _col("unit", "Unit"),
                  _col("market", "Market"), _col("low", "Low (PHP)", "money"), _col("high", "High (PHP)", "money"),
                  _col("avg", "Average (PHP)", "money"), _col("chg_1d", "1-day change %", "pct"),
                  _col("volume_kg", "Arrivals (kg)", "int")],
        "weekly": [_col("week", "Week of"), _col("commodity", "Commodity"), _col("unit", "Unit"),
                   _col("avg", "Average (PHP)", "money"), _col("low", "Low (PHP)", "money"),
                   _col("high", "High (PHP)", "money"), _col("chg", "Change vs prior week %", "pct")],
        "monthly": [_col("month", "Month"), _col("commodity", "Commodity"), _col("unit", "Unit"),
                    _col("avg", "Average (PHP)", "money"), _col("low", "Low (PHP)", "money"),
                    _col("high", "High (PHP)", "money"), _col("chg", "Change vs prior month %", "pct")],
        "comparison": [_col("commodity", "Commodity"), _col("unit", "Unit"), _col("market", "Market"),
                       _col("avg", "Average (PHP)", "money"), _col("cheapest", "Cheapest market"),
                       _col("premium", "Premium over cheapest %", "pct")],
        "supply": [_col("commodity", "Commodity"), _col("category", "Category"), _col("kg", "Arrivals (kg)", "int"),
                   _col("per_day", "Per day (kg)", "int"), _col("share", "Share %", "pct"),
                   _col("recorded", "Recorded entries", "int")],
        "forecast": [_col("commodity", "Commodity"), _col("unit", "Unit"), _col("market", "Market"),
                     _col("today", "Today (PHP)", "money"), _col("f7", "Avg next 7 days (PHP)", "money"),
                     _col("f14", "Avg next 14 days (PHP)", "money"), _col("f30", "Avg next 30 days (PHP)", "money"),
                     _col("model", "Model"), _col("mape", "MAPE %", "num")],
        "alerts": [_col("type", "Alert type"), _col("total", "Alerts", "int"), _col("high", "High", "int"),
                   _col("medium", "Medium", "int"), _col("open", "Still open", "int"),
                   _col("latest", "Latest date")],
    }[kind]


def _r(x, n=2):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def _series_filter(st, market_id, commodity_id):
    cs = [i for i, c in enumerate(st.commodities) if not commodity_id or c["id"] == int(commodity_id)]
    ms = [j for j, m in enumerate(st.markets) if not market_id or m["id"] == int(market_id)]
    return cs, ms


def generate(kind, days=None, market_id=None, commodity_id=None, db_path=None):
    if kind not in KINDS:
        raise ValueError("Unknown report type")
    st = datastore.get(db_path)
    T = st.T
    days = int(days or KINDS[kind]["default_days"])
    days = max(1, min(days, T - 1))
    cs, ms = _series_filter(st, market_id, commodity_id)
    rows, summary = [], []
    name = lambda i: st.commodities[i]["name"]  # noqa: E731
    unit = lambda i: st.commodities[i]["unit"]  # noqa: E731
    if kind == "daily":
        for i in cs:
            for j in ms:
                a = st.avg[i, j]
                rows.append(dict(date=st.as_of, commodity=name(i), unit=unit(i), market=st.markets[j]["code"],
                                 low=_r(st.low[i, j, -1]), high=_r(st.high[i, j, -1]), avg=_r(a[-1]),
                                 chg_1d=analytics._pct(a[-1], a[-2]),
                                 volume_kg=int(np.nan_to_num(st.volume[i, j, -1]))))
        summary = [("Day", st.as_of), ("Rows", len(rows))]
    elif kind in ("weekly", "monthly"):
        step = 7 if kind == "weekly" else None
        s = pd.DataFrame(index=pd.to_datetime(st.dates[T - days:]))
        for i in cs:
            series = st.avg[i, ms][:, T - days:].mean(axis=0)  # market-average price per day
            low = st.avg[i, ms][:, T - days:].min(axis=0)
            high = st.avg[i, ms][:, T - days:].max(axis=0)
            df = pd.DataFrame({"avg": series, "low": low, "high": high}, index=s.index)
            if step:
                key = df.index - pd.to_timedelta(df.index.weekday, unit="D")
                g = df.groupby(key).agg(avg=("avg", "mean"), low=("low", "min"), high=("high", "max"))
                g_key = "week"
            else:
                g = df.groupby(df.index.strftime("%Y-%m")).agg(avg=("avg", "mean"), low=("low", "min"),
                                                              high=("high", "max"))
                g_key = "month"
            chg = g["avg"].pct_change() * 100
            for k, (idx, r) in enumerate(g.iterrows()):
                label = idx.strftime("%Y-%m-%d") if g_key == "week" else str(idx)
                rows.append({g_key: label, "commodity": name(i), "unit": unit(i), "avg": _r(r["avg"]),
                             "low": _r(r["low"]), "high": _r(r["high"]),
                             "chg": _r(chg.iloc[k]) if k else None})
        summary = [("Period", f"{days} days"), ("Rows", len(rows))]
    elif kind == "comparison":
        for i in cs:
            a = st.avg[i][ms][:, T - days:].mean(axis=1)
            cheapest = float(a.min())
            cheapest_code = st.markets[ms[int(np.argmin(a))]]["code"]
            for k, j in enumerate(ms):
                rows.append(dict(commodity=name(i), unit=unit(i), market=st.markets[j]["code"], avg=_r(a[k]),
                                 cheapest=cheapest_code, premium=_r((a[k] / cheapest - 1) * 100, 1)))
        summary = [("Period", f"{days} days"), ("Rows", len(rows))]
    elif kind == "supply":
        end = st.as_of
        start = (date.fromisoformat(end) - timedelta(days=days - 1)).isoformat()
        rep = supply.arrivals_report(start=start, end=end, market_id=market_id, commodity_id=commodity_id,
                                     granularity="day", db_path=db_path)
        recorded = {r["name"]: 0 for r in rep["by_commodity"]}
        for r in db.rows("SELECT c.name, COUNT(*) AS n FROM arrivals a JOIN commodities c ON c.id = a.commodity_id "
                         "WHERE a.arrival_date BETWEEN ? AND ? GROUP BY c.name", (start, end), db_path=db_path):
            recorded[r["name"]] = r["n"]
        for r in rep["by_commodity"]:
            rows.append(dict(commodity=r["name"], category=r["category"], kg=_r(r["kg"], 0),
                             per_day=_r(r["kg"] / days, 0), share=r["share"], recorded=recorded.get(r["name"], 0)))
        summary = [("Period", f"{start} to {end}"), ("Total arrivals (kg)", rep["summary"]["total_kg"]),
                   ("Recorded entries", rep["summary"]["records"])]
    elif kind == "forecast":
        fc_all = models.get(db_path)
        for i in cs:
            for j in ms:
                s = fc_all["series"][f"{st.commodities[i]['id']}-{st.markets[j]['id']}"]
                b = s["models"][s["best"]]
                f = np.array(b["forecast"])
                rows.append(dict(commodity=name(i), unit=unit(i), market=st.markets[j]["code"],
                                 today=_r(st.avg[i, j, -1]), f7=_r(f[:7].mean()), f14=_r(f[7:14].mean()),
                                 f30=_r(f[14:30].mean()), model=models.MODEL_LABELS.get(s["best"], s["best"]),
                                 mape=_r(b["mape"], 2)))
        summary = [("Forecast from", st.as_of), ("Horizon", "30 days"),
                   ("Note", "Forecasts only. They are not guaranteed prices.")]
    elif kind == "alerts":
        events = alerts.evaluate(days, db_path)["events"]
        by = {}
        for e in events:
            b = by.setdefault(e["rule_type"], dict(total=0, high=0, medium=0, open=0, latest=None))
            b["total"] += 1
            b["high" if e["severity"] == "high" else "medium"] += 1
            b["open"] += 0 if e["reviewed"] else 1
            b["latest"] = max(b["latest"] or e["date"], e["date"])
        for k, label in alerts.RULE_TYPES.items():
            b = by.get(k, dict(total=0, high=0, medium=0, open=0, latest=None))
            rows.append(dict(type=label, **b))
        summary = [("Period", f"{days} days"), ("Alerts", len(events)),
                   ("Still open", sum(not e["reviewed"] for e in events))]
    rows = rows[:LIMIT]
    return dict(kind=kind, title=KINDS[kind]["label"], help=KINDS[kind]["help"], as_of=st.as_of,
                days=days, market_id=market_id, commodity_id=commodity_id,
                columns=_cols_for(kind), rows=rows, summary=[dict(label=a, value=b) for a, b in summary],
                truncated=len(rows) >= LIMIT)


def kinds():
    return [dict(key=k, label=v["label"], help=v["help"], default_days=v["default_days"]) for k, v in KINDS.items()]
