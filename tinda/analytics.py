"""Analytics services behind the dashboard, price board, commodity pages,
anomaly detector, margin control (the v1 variance-flagging module, now fed
by bagsakan wholesale costs), buy/wait recommendations and watchlists."""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

from . import datastore, db, models

BASE_DAYS = 30  # BPI base period = first 30 days of the dataset (Dec 2024 = 100)


def _r(x, n=2):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), n)


def _pct(a, b):
    return _r((a / b - 1) * 100, 2)


def _commodity_public(c):
    return {k: c[k] for k in ("id", "code", "name", "category", "unit")}


# ----------------------------------------------------------------------------- meta
def meta(db_path=None):
    st = datastore.get(db_path)
    return dict(
        as_of=st.as_of, start=st.dates[0], n_days=st.T,
        markets=[{k: m[k] for k in ("id", "code", "name", "city", "region", "lat", "lon", "note")}
                 for m in st.markets],
        commodities=[_commodity_public(c) for c in st.commodities],
        categories=sorted({c["category"] for c in st.commodities}),
        n_rows=int(st.avg.size), synthetic=True)


# ----------------------------------------------------------------------------- price index
def _index(series_ct):
    """Geometric-mean price index over rows of (n, T), base period = 100."""
    rel = np.log(series_ct) - np.log(series_ct[:, :BASE_DAYS].mean(axis=1, keepdims=True))
    return np.exp(rel.mean(axis=0)) * 100


def dashboard(db_path=None):
    st = datastore.get(db_path)
    nat = st.national()  # (C, T)
    T = st.T
    bpi = _index(nat)
    cats = sorted({c["category"] for c in st.commodities})
    cat_idx = {cat: _index(nat[[i for i, c in enumerate(st.commodities) if c["category"] == cat]])
               for cat in cats}

    def chg(i, lag):
        return _pct(nat[i, -1], nat[i, -1 - lag])

    movers = []
    for i, c in enumerate(st.commodities):
        movers.append(dict(**_commodity_public(c), price=_r(nat[i, -1]), chg_1d=chg(i, 1),
                           chg_7d=chg(i, 7), chg_30d=chg(i, 30), chg_yoy=chg(i, 365),
                           spark=np.round(nat[i, -30:], 2).tolist()))
    by7 = sorted(movers, key=lambda x: x["chg_7d"])

    # heatmap: each market's price vs. the national average today (%)
    heat = []
    for i, c in enumerate(st.commodities):
        heat.append(dict(id=c["id"], name=c["name"], category=c["category"],
                         cells=[_pct(st.avg[i, j, -1], nat[i, -1]) for j in range(len(st.markets))]))

    # forecast outlook: national 14-day expected move from each series' best model
    fc = models.get(db_path)
    outlook = []
    for i, c in enumerate(st.commodities):
        moves = []
        for j, m in enumerate(st.markets):
            s = fc["series"][f"{c['id']}-{m['id']}"]
            f = s["models"][s["best"]]["forecast"]
            moves.append(np.mean(f[7:14]) / st.avg[i, j, -1] - 1)
        outlook.append(dict(**_commodity_public(c), price=_r(nat[i, -1]),
                            expected_14d=_r(float(np.mean(moves)) * 100)))
    outlook.sort(key=lambda x: -abs(x["expected_14d"]))

    an = anomalies(db_path, days=7)
    vol_total = np.nansum(st.volume, axis=(0, 1))
    recent_typh = [dict(date=st.dates[t], name=st.typhoon_name[t], signal=int(st.typhoon[:, t].max()))
                   for t in range(T - 14, T) if st.typhoon[:, t].max() > 0]
    events = db.rows("SELECT * FROM events WHERE end_date >= ? ORDER BY start_date",
                     ((date.fromisoformat(st.as_of) - timedelta(days=150)).isoformat(),), db_path=db_path)
    best = min((l for l in fc["leaderboard"] if l["model"] != "NAIVE"), key=lambda l: l["mape"])
    up = sum(1 for m in movers if m["chg_7d"] > 0.5)
    down = sum(1 for m in movers if m["chg_7d"] < -0.5)
    return dict(
        as_of=st.as_of,
        kpis=dict(bpi=_r(bpi[-1]), bpi_7d=_pct(bpi[-1], bpi[-8]), bpi_30d=_pct(bpi[-1], bpi[-31]),
                  bpi_yoy=_pct(bpi[-1], bpi[-366]), rising=up, falling=down, stable=len(movers) - up - down,
                  alerts_7d=an["total"], high_alerts_7d=sum(1 for a in an["items"] if a["severity"] == "high"),
                  best_model=best["model"], best_model_label=best["label"], best_mape=best["mape"],
                  best_skill=best["skill"], arrivals_7d=int(vol_total[-7:].sum()),
                  arrivals_chg=_pct(vol_total[-7:].sum(), vol_total[-14:-7].sum())),
        bpi=dict(dates=st.dates, values=np.round(bpi, 2).tolist(),
                 categories={k: np.round(v, 2).tolist() for k, v in cat_idx.items()}),
        gainers=list(reversed(by7[-6:])), losers=by7[:6], movers=movers,
        heatmap=dict(markets=[m["code"] for m in st.markets], rows=heat),
        outlook=outlook[:8], alerts=an["items"][:8], typhoons=recent_typh,
        events=[dict(name=e["name"], type=e["type"], start=e["start_date"], end=e["end_date"],
                     impact=e["peak_impact_pct"]) for e in events],
        arrivals=dict(dates=st.dates[-90:], values=[int(v) for v in vol_total[-90:]]),
    )


# ----------------------------------------------------------------------------- price board
def board(db_path=None):
    st = datastore.get(db_path)
    nat = st.national()
    out = []
    for i, c in enumerate(st.commodities):
        cells = []
        for j, m in enumerate(st.markets):
            a = st.avg[i, j]
            cells.append(dict(market_id=m["id"], low=_r(st.low[i, j, -1]), high=_r(st.high[i, j, -1]),
                              avg=_r(a[-1]), chg_1d=_pct(a[-1], a[-2]), chg_7d=_pct(a[-1], a[-8]),
                              retail=_r(st.retail[i, j, -1]), volume=int(st.volume[i, j, -1])))
        cheapest = min(range(len(st.markets)), key=lambda j: st.avg[i, j, -1])
        out.append(dict(**_commodity_public(c), national=_r(nat[i, -1]),
                        chg_1d=_pct(nat[i, -1], nat[i, -2]), chg_7d=_pct(nat[i, -1], nat[i, -8]),
                        spark=np.round(nat[i, -30:], 2).tolist(), markets=cells,
                        cheapest_market_id=st.markets[cheapest]["id"]))
    return dict(as_of=st.as_of, markets=[{k: m[k] for k in ("id", "code", "name")} for m in st.markets],
                rows=out)


# ----------------------------------------------------------------------------- commodity detail
def typhoon_impacts(db_path=None):
    """Empirical % price rise per typhoon-signal level, per commodity, measured in the data:
    peak log price in the 10 days after landfall vs. the 10 days before, averaged over storms."""
    st = datastore.get(db_path)
    L = np.log(st.avg)
    events = db.rows("SELECT start_date, name FROM events WHERE type = 'typhoon'", db_path=db_path)
    idx = {d: i for i, d in enumerate(st.dates)}
    out = np.zeros(len(st.commodities))
    n = 0
    for e in events:
        t = idx.get(e["start_date"])
        if t is None or t < 10 or t + 10 >= st.T:
            continue
        sig = int(e["name"].split("#")[1].rstrip(")"))
        rise = L[:, :, t:t + 10].max(axis=2) - L[:, :, t - 10:t].mean(axis=2)
        out += rise.mean(axis=1) / sig
        n += 1
    return {c["id"]: _r(out[i] / max(n, 1) * 100) for i, c in enumerate(st.commodities)}


def commodity(commodity_id, db_path=None):
    st = datastore.get(db_path)
    i = st.c_index(commodity_id)
    c = st.commodities[i]
    nat = st.national()[i]
    rets = np.diff(np.log(nat[-91:]))
    months = np.array([int(d[5:7]) for d in st.dates])
    trend = np.convolve(nat, np.ones(61) / 61, mode="same")
    ratio = nat / trend
    season = [_r((ratio[30:-30][months[30:-30] == mo].mean() - 1) * 100) for mo in range(1, 13)]
    cheapest = int(np.argmin(st.avg[i, :, -1]))
    fc = models.get(db_path)
    per_market = []
    for j, m in enumerate(st.markets):
        s = fc["series"][f"{c['id']}-{m['id']}"]
        f = s["models"][s["best"]]["forecast"]
        per_market.append(dict(market_id=m["id"], code=m["code"], name=m["name"], price=_r(st.avg[i, j, -1]),
                               chg_7d=_pct(st.avg[i, j, -1], st.avg[i, j, -8]),
                               vs_national=_pct(st.avg[i, j, -1], nat[-1]), best_model=s["best"],
                               best_mape=s["models"][s["best"]]["mape"],
                               forecast_14d=_pct(np.mean(f[7:14]), st.avg[i, j, -1])))
    reports = db.rows(
        "SELECT r.*, m.code AS market_code FROM price_reports r JOIN markets m ON m.id = r.market_id "
        "WHERE commodity_id = ? ORDER BY reported_at DESC LIMIT 10", (c["id"],), db_path=db_path)
    best_months = sorted(range(12), key=lambda k: season[k])[:3]
    return dict(
        commodity=_commodity_public(c) | dict(typhoon_sensitivity=c["typhoon_sensitivity"]),
        as_of=st.as_of, dates=st.dates,
        series={m["code"]: np.round(st.avg[i, j], 2).tolist() for j, m in enumerate(st.markets)},
        national=np.round(nat, 2).tolist(),
        retail=np.round(np.nanmean(st.retail[i], axis=0), 2).tolist(),
        volume=[int(v) for v in np.nansum(st.volume[i], axis=0)],
        stats=dict(price=_r(nat[-1]), chg_7d=_pct(nat[-1], nat[-8]), chg_30d=_pct(nat[-1], nat[-31]),
                   chg_yoy=_pct(nat[-1], nat[-366]), high_52w=_r(nat[-365:].max()),
                   low_52w=_r(nat[-365:].min()), volatility=_r(rets.std() * np.sqrt(365) * 100, 1),
                   retail_markup=_pct(np.nanmean(st.retail[i, :, -1]), nat[-1]),
                   cheapest_market=st.markets[cheapest]["name"], cheapest_price=_r(st.avg[i, cheapest, -1]),
                   typhoon_impact_per_signal=typhoon_impacts(db_path)[c["id"]]),
        seasonality=season, best_months=[k + 1 for k in best_months], markets=per_market, reports=reports)


# ----------------------------------------------------------------------------- forecast + recommendation
def recommend(today, forecast):
    f = np.array(forecast)
    wk = f[:7].mean() / today - 1
    low_day = int(np.argmin(f))
    if wk > 0.03:
        action, why = "BUY NOW", f"Prices expected to rise {wk * 100:.1f}% over the next week - stock up today."
    elif wk < -0.03:
        action, why = "WAIT", (f"Prices expected to fall {-wk * 100:.1f}% over the next week - buy only "
                               f"what you need today.")
    else:
        action, why = "HOLD", "Prices expected to stay within +/-3% this week - buy as usual."
    return dict(action=action, reason=why, expected_7d_pct=_r(wk * 100), cheapest_day_index=low_day,
                cheapest_price=_r(f[low_day]))


def forecast(commodity_id, market_id, db_path=None):
    st = datastore.get(db_path)
    i, j = st.c_index(commodity_id), st.m_index(market_id)
    fc = models.get(db_path)
    s = fc["series"][f"{commodity_id}-{market_id}"]
    today = st.avg[i, j, -1]
    rec = recommend(today, s["models"][s["best"]]["forecast"])
    rec["cheapest_date"] = fc["forecast_dates"][rec["cheapest_day_index"]]
    n = 180
    return dict(
        commodity=_commodity_public(st.commodities[i]), market={k: st.markets[j][k] for k in ("id", "code", "name")},
        as_of=st.as_of, history=dict(dates=st.dates[-n:], avg=np.round(st.avg[i, j, -n:], 2).tolist(),
                                     low=np.round(st.low[i, j, -n:], 2).tolist(),
                                     high=np.round(st.high[i, j, -n:], 2).tolist()),
        forecast_dates=fc["forecast_dates"], backtest_dates=fc["backtest_dates"], models=s["models"],
        best=s["best"], naive_mape=s["naive_mape"], weights=s["weights"], hw_params=s["hw_params"],
        labels=models.MODEL_LABELS, recommendation=rec, price=_r(today))


# ----------------------------------------------------------------------------- anomaly detection
def _detect(st):
    """Robust z-scores of daily log-returns vs. each series' trailing 60-day median/MAD, plus
    cross-market outliers (a market diverging from its usual gap to the other markets)."""
    L = np.log(st.avg)
    r = np.diff(L, axis=2)  # (C, M, T-1), r[..., k] = return on day k+1
    W = 60
    win = sliding_window_view(r[:, :, :-1], W, axis=2)  # windows ending before each day
    med = np.median(win, axis=3)
    mad = np.median(np.abs(win - med[..., None]), axis=3) * 1.4826 + 1e-4
    z = (r[:, :, W:] - med) / mad  # aligned to days W+1 .. T-1
    ret_flags = (np.abs(z) >= 4.0) & (np.abs(r[:, :, W:]) >= 0.05)

    dev = L - np.median(L, axis=1, keepdims=True)  # vs. median market
    dwin = sliding_window_view(dev[:, :, :-1], W, axis=2)
    dmed = np.median(dwin, axis=3)
    dmad = np.median(np.abs(dwin - dmed[..., None]), axis=3) * 1.4826 + 1e-3
    dz = (dev[:, :, W:] - dmed) / dmad
    mkt_flags = (np.abs(dz) >= 5) & (np.abs(dev[:, :, W:] - dmed) >= 0.10)
    # dz / mkt_flags start at day W, the return-based arrays at day W+1: align both to W+1
    return z, ret_flags, dz[:, :, 1:], mkt_flags[:, :, 1:], W + 1


def anomalies(db_path=None, days=120, limit=300):
    st = datastore.get(db_path)
    z, rf, dz, mf, offset = _detect(st)
    T = st.T
    items = []
    start = max(offset, T - days)
    for kind, flags, score in (("price_jump", rf, z), ("market_outlier", mf, dz)):
        cs, ms, ks = np.nonzero(flags[:, :, start - offset:])
        for c, m, k in zip(cs, ms, ks):
            t = start + k
            zz = float(score[c, m, t - offset])
            chg = st.avg[c, m, t] / st.avg[c, m, t - 1] - 1
            cause, ctype = _attribute(st, c, m, t)
            items.append(dict(
                date=st.dates[t], kind=kind, commodity_id=st.commodities[c]["id"],
                commodity=st.commodities[c]["name"], category=st.commodities[c]["category"],
                market_id=st.markets[m]["id"], market=st.markets[m]["code"], price=_r(st.avg[c, m, t]),
                change_pct=_r(chg * 100), z=_r(zz, 1),
                severity="high" if abs(zz) >= 7 or abs(chg) >= 0.15 else "medium",
                direction="up" if (chg > 0 if kind == "price_jump" else zz > 0) else "down",
                cause=cause, cause_type=ctype))
    # one alert per (day, commodity, market): keep the strongest signal, remember both detectors
    merged = {}
    for a in items:
        key = (a["date"], a["commodity_id"], a["market_id"])
        if key in merged:
            prev = merged[key]
            kinds = sorted({*prev["kind"].split("+"), a["kind"]})
            if abs(a["z"]) > abs(prev["z"]):
                merged[key] = a
            merged[key]["kind"] = "+".join(kinds)
        else:
            merged[key] = a
    items = sorted(merged.values(), key=lambda a: (a["date"], abs(a["z"])), reverse=True)
    by_cause = {}
    for a in items:
        by_cause[a["cause_type"]] = by_cause.get(a["cause_type"], 0) + 1
    return dict(as_of=st.as_of, days=days, total=len(items), by_cause=by_cause, items=items[:limit])


def _attribute(st, c, m, t):
    lo = max(0, t - 5)
    sig = st.typhoon[m, lo:t + 1]
    if sig.max() > 0:
        k = lo + int(np.argmax(sig))
        return f"Typhoon {st.typhoon_name[k] or ''} (Signal #{int(sig.max())})".replace("  ", " "), "typhoon"
    ev = st.event_by_series.get((c, m, t))
    if ev:
        return ev, "market event"
    if st.holiday[t]:
        return "Holiday demand / reduced deliveries", "holiday"
    hist = st.volume[c, m, max(0, t - 28):t]
    if len(hist) and st.volume[c, m, t] < 0.7 * np.median(hist):
        drop = (1 - st.volume[c, m, t] / np.median(hist)) * 100
        return f"Supply shortfall ({drop:.0f}% fewer arrivals)", "supply"
    if len(hist) and st.volume[c, m, t] > 1.5 * np.median(hist):
        rise = (st.volume[c, m, t] / np.median(hist) - 1) * 100
        return f"Oversupply ({rise:.0f}% more arrivals than usual)", "supply"
    return "Unexplained - check for hoarding, price manipulation or a data-entry error", "unexplained"


def detector_evaluation(db_path=None):
    """Score the detector against the dataset's planted ground-truth anomalies.

    recall    share of planted episodes flagged on any day from their start to the day after they end
    precision share of all flags that are either a planted episode or explained by a recorded cause
              (typhoon, market event, holiday, supply swing); the rest are false alarms."""
    import csv
    from .db import ROOT
    st = datastore.get(db_path)
    z, rf, dz, mf, offset = _detect(st)
    flags = rf | mf
    code_c = {c["code"]: i for i, c in enumerate(st.commodities)}
    code_m = {m["code"]: i for i, m in enumerate(st.markets)}
    tidx = {d: i for i, d in enumerate(st.dates)}
    path = ROOT / "data" / "planted_anomalies.csv"
    planted = []
    if path.exists():
        with open(path) as f:
            planted = list(csv.DictReader(f))
    in_window = np.zeros(flags.shape, dtype=bool)
    episodes = []
    for p in planted:
        c, m = code_c[p["commodity_code"]], code_m[p["market_code"]]
        a, b = tidx[p["start_date"]], tidx[p["end_date"]] + 1
        lo, hi = max(a - offset, 0), min(b - offset + 1, flags.shape[2])
        if hi <= 0:
            continue
        in_window[c, m, lo:hi] = True
        hit = bool(flags[c, m, lo:hi].any())
        episodes.append(dict(commodity=st.commodities[c]["name"], market=p["market_code"], start=p["start_date"],
                             end=p["end_date"], kind=p["kind"], shift_pct=float(p["price_shift_pct"]),
                             detected=hit))
    total = int(flags.sum())
    cs, ms, ks = np.nonzero(flags & ~in_window)
    explained = sum(1 for c, m, k in zip(cs, ms, ks) if _attribute(st, c, m, k + offset)[1] != "unexplained")
    false_alarms = len(cs) - explained
    by_kind = {}
    for e in episodes:
        d = by_kind.setdefault(e["kind"], dict(planted=0, detected=0))
        d["planted"] += 1
        d["detected"] += e["detected"]
    det = sum(e["detected"] for e in episodes)
    return dict(planted=len(episodes), detected=det, recall=_r(det / max(len(episodes), 1) * 100, 1),
                total_flags=total, flags_on_planted=int((flags & in_window).sum()), explained_flags=explained,
                false_alarms=false_alarms, precision=_r((total - false_alarms) / max(total, 1) * 100, 1),
                by_kind=by_kind, episodes=sorted(episodes, key=lambda e: e["start"], reverse=True),
                method=dict(window_days=60, return_z=4.0, min_return_pct=5, market_z=5.0, min_gap_pct=10))


# ----------------------------------------------------------------------------- margin control (v1 variance module)
def margins(db_path=None):
    st = datastore.get(db_path)
    fc = models.get(db_path)
    items = db.rows(
        "SELECT si.*, c.name, c.code, c.category, c.unit, m.code AS market_code, m.name AS market_name, "
        "u.display_name AS updated_by_name FROM store_items si JOIN commodities c ON c.id = si.commodity_id "
        "JOIN markets m ON m.id = si.market_id LEFT JOIN users u ON u.id = si.updated_by ORDER BY c.category, c.name",
        db_path=db_path)
    out = []
    for it in items:
        i, j = st.c_index(it["commodity_id"]), st.m_index(it["market_id"])
        cost = float(st.avg[i, j, -1])
        margin = (it["selling_price"] - cost) / cost * 100
        tier = "critical" if margin < 0 else "review" if margin < it["min_margin_pct"] else "healthy"
        s = fc["series"][f"{it['commodity_id']}-{it['market_id']}"]
        f = s["models"][s["best"]]["forecast"]
        cost_14 = float(np.mean(f[:14]))
        suggested = float(np.ceil(cost_14 * (1 + it["target_margin_pct"] / 100)))
        alt = int(np.argmin(st.avg[i, :, -1]))
        out.append(dict(
            id=it["id"], commodity_id=it["commodity_id"], name=it["name"], code=it["code"],
            category=it["category"], unit=it["unit"], market_id=it["market_id"], market=it["market_code"],
            cost=_r(cost), selling_price=it["selling_price"], margin_pct=_r(margin),
            min_margin_pct=it["min_margin_pct"], target_margin_pct=it["target_margin_pct"], tier=tier,
            flagged=tier != "healthy", cost_trend_14d=_pct(cost_14, cost), suggested_price=suggested,
            profit_per_unit=_r(it["selling_price"] - cost), updated_at=it["updated_at"],
            updated_by=it["updated_by_name"], best_model=s["best"],
            cheapest_market=st.markets[alt]["code"], cheapest_cost=_r(st.avg[i, alt, -1])))
    out.sort(key=lambda x: x["margin_pct"])
    return dict(as_of=st.as_of, items=out, flagged=sum(1 for x in out if x["flagged"]),
                critical=sum(1 for x in out if x["tier"] == "critical"),
                avg_margin=_r(np.mean([x["margin_pct"] for x in out])))


# ----------------------------------------------------------------------------- watchlist (predictive alerts)
def watchlist(user_id, db_path=None):
    st = datastore.get(db_path)
    fc = models.get(db_path)
    rows = db.rows(
        "SELECT w.*, c.name AS commodity, c.unit, m.code AS market FROM watchlist w "
        "JOIN commodities c ON c.id = w.commodity_id JOIN markets m ON m.id = w.market_id "
        "WHERE w.user_id = ? ORDER BY w.created_at DESC", (user_id,), db_path=db_path)
    for w in rows:
        i, j = st.c_index(w["commodity_id"]), st.m_index(w["market_id"])
        price = float(st.avg[i, j, -1])
        hit = price <= w["target_price"] if w["direction"] == "below" else price >= w["target_price"]
        s = fc["series"][f"{w['commodity_id']}-{w['market_id']}"]
        f = s["models"][s["best"]]["forecast"]
        when = None
        for k, v in enumerate(f):
            if (v <= w["target_price"]) if w["direction"] == "below" else (v >= w["target_price"]):
                when = fc["forecast_dates"][k]
                break
        w.update(price=_r(price), triggered=hit, expected_date=when)
    return rows


# ----------------------------------------------------------------------------- sourcing + simulator inputs
TRANSPORT_SHARE = {"Highland Vegetables": 0.14, "Lowland Vegetables": 0.12, "Spices": 0.08, "Fruits": 0.10,
                   "Fish & Seafood": 0.09, "Meat & Poultry": 0.05, "Rice & Grains": 0.05, "Eggs": 0.07}


def sourcing_inputs(db_path=None):
    st = datastore.get(db_path)
    store = db.one("SELECT * FROM store_profile WHERE id = 1", db_path=db_path)
    items = db.rows("SELECT commodity_id FROM store_items", db_path=db_path)
    impacts = typhoon_impacts(db_path)
    return dict(
        as_of=st.as_of, store=store,
        markets=[{k: m[k] for k in ("id", "code", "name", "city", "region", "lat", "lon")} for m in st.markets],
        prices={c["id"]: [_r(st.avg[i, j, -1]) for j in range(len(st.markets))]
                for i, c in enumerate(st.commodities)},
        store_basket=[r["commodity_id"] for r in items],
        transport=dict(per_kg_base=0.8, per_kg_km=0.012, truck_cost_per_km=22.0, road_factor=1.35),
        locations=[dict(name="Quezon City (Project 4)", lat=14.6280, lon=121.0710),
                   dict(name="Caloocan (Bagong Silang)", lat=14.7714, lon=121.0453),
                   dict(name="Manila (Tondo)", lat=14.6194, lon=120.9677),
                   dict(name="Antipolo, Rizal", lat=14.5864, lon=121.1760),
                   dict(name="Baguio City", lat=16.4023, lon=120.5960),
                   dict(name="Dagupan, Pangasinan", lat=16.0433, lon=120.3333),
                   dict(name="Tarlac City", lat=15.4802, lon=120.5979)],
        simulator=dict(transport_share=TRANSPORT_SHARE, typhoon_impact=impacts,
                       commodities=[dict(**_commodity_public(c), sensitivity=c["typhoon_sensitivity"])
                                    for c in st.commodities]),
    )


# ----------------------------------------------------------------------------- vendor report validation
def validate_report(commodity_id, market_id, price_avg, db_path=None):
    """Compare a vendor's reported price with the model's expectation for the next day."""
    st = datastore.get(db_path)
    i, j = st.c_index(commodity_id), st.m_index(market_id)
    s = models.series_forecast(commodity_id, market_id, db_path)
    expected = s["models"][s["best"]]["forecast"][0]
    vol = float(np.diff(np.log(st.avg[i, j, -91:])).std()) + 1e-4
    z = (np.log(price_avg) - np.log(expected)) / vol
    verdict = "consistent" if abs(z) < 2 else "unusual" if abs(z) < 3.5 else "suspicious"
    return dict(expected=_r(expected), z=_r(float(z)), verdict=verdict,
                date=(date.fromisoformat(st.as_of) + timedelta(days=1)).isoformat())
