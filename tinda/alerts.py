"""Price monitoring rules and the alert history they produce.

A rule watches one movement pattern (price up, price down, a one-day jump, a supply drop, or a market that is
much dearer than the cheapest one), optionally for one commodity and one market, with a threshold. Alerts are
computed from the analytics cube for the requested window, so the history is always the rules applied to the
current data. Reviewing an alert stores a marker keyed by rule, commodity, market and day.
"""
from datetime import datetime

import numpy as np

from . import datastore, db
from .catalog import ValidationError

RULE_TYPES = {
    "price_increase": "Price increase",
    "price_decrease": "Price decrease",
    "unusual_movement": "Unusual price movement",
    "supply_decrease": "Supply decrease",
    "market_difference": "Market price difference",
}
WINDOWS = (1, 7, 14, 30)


def _now():
    return datetime.now().isoformat(timespec="seconds")


def rule_list(db_path=None):
    rows = db.rows(
        "SELECT r.*, c.name AS commodity, m.code AS market, u.display_name AS created_by_name FROM alert_rules r "
        "LEFT JOIN commodities c ON c.id = r.commodity_id LEFT JOIN markets m ON m.id = r.market_id "
        "LEFT JOIN users u ON u.id = r.created_by ORDER BY r.id", db_path=db_path)
    for r in rows:
        r["type_label"] = RULE_TYPES[r["rule_type"]]
        r["active"] = bool(r["active"])
    return dict(items=rows, types=[dict(key=k, label=v) for k, v in RULE_TYPES.items()], windows=list(WINDOWS))


def rule_save(data, user, rid=None, db_path=None):
    cur = db.one("SELECT * FROM alert_rules WHERE id = ?", (rid,), db_path=db_path) if rid else None
    if rid and not cur:
        raise KeyError(rid)
    rtype = data.get("rule_type", cur["rule_type"] if cur else "")
    if rtype not in RULE_TYPES:
        raise ValidationError("Choose a valid alert type")
    try:
        threshold = float(data.get("threshold", cur["threshold"] if cur else 0))
        window = int(data.get("window_days", cur["window_days"] if cur else 7))
    except (TypeError, ValueError):
        raise ValidationError("Threshold and window must be numbers")
    if not 0 < threshold <= 500:
        raise ValidationError("Threshold is a percentage between 0 and 500")
    if rtype == "unusual_movement":
        window = 1
    if window not in WINDOWS:
        raise ValidationError("Window must be 1, 7, 14 or 30 days")
    ids = {}
    for key, table in (("commodity_id", "commodities"), ("market_id", "markets")):
        v = data.get(key, cur[key] if cur else None)
        if v in (None, "", 0, "0"):
            ids[key] = None
            continue
        if not db.one(f"SELECT 1 AS x FROM {table} WHERE id = ?", (int(v),), db_path=db_path):
            raise ValidationError(f"Unknown {table[:-1]}")
        ids[key] = int(v)
    name = str(data.get("name", cur["name"] if cur else "") or "").strip()[:120] or RULE_TYPES[rtype]
    active = 1 if data.get("active", cur["active"] if cur else True) in (True, 1, "1") else 0
    if rid:
        db.execute("UPDATE alert_rules SET name=?, rule_type=?, commodity_id=?, market_id=?, threshold=?, "
                   "window_days=?, active=? WHERE id=?",
                   (name, rtype, ids["commodity_id"], ids["market_id"], threshold, window, active, rid),
                   db_path=db_path)
        return rid
    return db.execute("INSERT INTO alert_rules (name, rule_type, commodity_id, market_id, threshold, window_days, "
                      "active, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                      (name, rtype, ids["commodity_id"], ids["market_id"], threshold, window, active, user["id"],
                       _now()), db_path=db_path)


def rule_delete(rid, db_path=None):
    if not db.one("SELECT 1 AS x FROM alert_rules WHERE id = ?", (rid,), db_path=db_path):
        raise KeyError(rid)
    db.execute("DELETE FROM alert_rules WHERE id = ?", (rid,), db_path=db_path)


def _change(a, w):
    """a[..., t] / a[..., t - w] - 1, NaN before day w."""
    out = np.full(a.shape, np.nan)
    out[..., w:] = a[..., w:] / a[..., :-w] - 1
    return out


def _window_sum(v, w):
    """Sum over the w days ending at t (NaN before day w)."""
    cs = np.concatenate([np.zeros(v.shape[:-1] + (1,)), np.cumsum(v, axis=-1)], axis=-1)
    out = np.full(v.shape, np.nan)
    out[..., w - 1:] = cs[..., w:] - cs[..., :-w]
    return out


def _signals(st, rule):
    """Boolean (C, M, T) mask of days that trigger the rule, and the measured value in percent."""
    thr = rule["threshold"] / 100.0
    w = rule["window_days"]
    rtype = rule["rule_type"]
    if rtype == "price_increase":
        x = _change(st.avg, w)
        return x >= thr, x * 100
    if rtype == "price_decrease":
        x = _change(st.avg, w)
        return x <= -thr, x * 100
    if rtype == "unusual_movement":
        x = _change(st.avg, 1)
        return np.abs(x) >= thr, x * 100
    if rtype == "supply_decrease":
        v = np.nan_to_num(st.volume.astype(float))  # missing arrivals count as zero
        now = _window_sum(v, w)  # arrivals over the w days ending on day t
        prev = np.full(v.shape, np.nan)
        prev[..., w:] = now[..., :-w]  # the w days before that
        with np.errstate(divide="ignore", invalid="ignore"):
            x = now / prev - 1
        x[~(prev > 0)] = np.nan
        return x <= -thr, x * 100
    # market_difference: how far each market sits above the cheapest market, averaged over the window so a
    # persistent gap is flagged rather than a one-day blip
    cheapest = st.avg.min(axis=1, keepdims=True)
    x = _window_sum(st.avg / cheapest - 1, w) / w
    return x >= thr, x * 100


def evaluate(days=30, db_path=None):
    """Alert episodes that overlap the last `days` days. A rule that keeps firing for one commodity at one market
    is one episode: it is listed once, on the day it started, with its peak value and whether it is still going."""
    st = datastore.get(db_path)
    T = st.T
    t0 = max(0, T - int(days))
    reviewed = {r["event_key"]: r["reviewed_at"] for r in db.rows("SELECT event_key, reviewed_at FROM alert_reviews",
                                                                  db_path=db_path)}
    events = []
    for rule in db.rows("SELECT * FROM alert_rules WHERE active = 1 ORDER BY id", db_path=db_path):
        flags, value = _signals(st, rule)
        thr_pct = rule["threshold"]
        for i, c in enumerate(st.commodities):
            if rule["commodity_id"] and c["id"] != rule["commodity_id"]:
                continue
            for j, m in enumerate(st.markets):
                if rule["market_id"] and m["id"] != rule["market_id"]:
                    continue
                fl = flags[i, j]
                edges = np.diff(np.concatenate([[False], fl, [False]]).astype(int))
                starts, ends = np.nonzero(edges == 1)[0], np.nonzero(edges == -1)[0]  # run = [start, end)
                for a, b in zip(starts, ends):
                    if b - 1 < t0:
                        continue  # the episode ended before the window
                    lo = max(a, t0)
                    seg = value[i, j, lo:b]
                    k = int(np.nanargmax(np.abs(seg)))
                    t = lo + k
                    v = float(value[i, j, t])
                    date_s = st.dates[a]
                    if rule["rule_type"] == "market_difference":
                        cheapest_j = int(np.argmin(st.avg[i, :, t]))
                        cheapest = st.markets[cheapest_j]["code"]
                        message = (f"{c['name']} at {m['code']} averages {v:.0f}% above the cheapest market "
                                   f"({cheapest}) over {rule['window_days']} days")
                        cause = f"{cheapest} is cheapest at PHP {st.avg[i, cheapest_j, t]:,.2f}"
                    elif rule["rule_type"] == "supply_decrease":
                        message = f"{c['name']} arrivals at {m['code']} fell {abs(v):.0f}% over {rule['window_days']} days"
                        cause = "Arrivals compared with the same number of days before"
                    elif rule["rule_type"] == "unusual_movement":
                        message = f"{c['name']} moved {v:+.1f}% in one day at {m['code']}"
                        cause = f"PHP {st.avg[i, j, t - 1]:,.2f} to PHP {st.avg[i, j, t]:,.2f}"
                    else:
                        verb = "rose" if v > 0 else "fell"
                        message = f"{c['name']} {verb} {abs(v):.1f}% in {rule['window_days']} day(s) at {m['code']}"
                        cause = f"PHP {st.avg[i, j, max(t - rule['window_days'], 0)]:,.2f} to PHP {st.avg[i, j, t]:,.2f}"
                    key = f"{rule['id']}:{c['id']}:{m['id']}:{date_s}"
                    events.append(dict(
                        key=key, rule_id=rule["id"], rule_name=rule["name"], rule_type=rule["rule_type"],
                        type_label=RULE_TYPES[rule["rule_type"]], date=date_s, last_date=st.dates[b - 1],
                        days=int(b - a), ongoing=bool(b == T), commodity_id=c["id"], commodity=c["name"],
                        unit=c["unit"], market_id=m["id"], market=m["code"], price=round(float(st.avg[i, j, t]), 2),
                        value_pct=round(v, 2), threshold_pct=thr_pct,
                        severity="high" if abs(v) >= 2 * thr_pct else "medium",
                        message=message, cause=cause, reviewed=key in reviewed, reviewed_at=reviewed.get(key)))
    events.sort(key=lambda e: (e["last_date"], e["severity"] == "high", abs(e["value_pct"])), reverse=True)
    return dict(as_of=st.as_of, days=int(days), events=events)


def feed(days=30, severity="all", status="all", rule_type="all", db_path=None):
    ev = evaluate(days, db_path)["events"]
    summary = dict(total=len(ev), high=sum(e["severity"] == "high" for e in ev),
                   medium=sum(e["severity"] == "medium" for e in ev),
                   open=sum(not e["reviewed"] for e in ev), reviewed=sum(e["reviewed"] for e in ev),
                   by_type={k: sum(e["rule_type"] == k for e in ev) for k in RULE_TYPES})
    items = [e for e in ev if (severity == "all" or e["severity"] == severity)
             and (status == "all" or (status == "open") != e["reviewed"])
             and (rule_type == "all" or e["rule_type"] == rule_type)]
    return dict(as_of=ev[0]["date"] if ev else None, days=int(days), summary=summary, items=items[:400])


def mark_reviewed(keys, user, db_path=None):
    valid = {e["key"] for e in evaluate(120, db_path)["events"]}
    n = 0
    for k in keys:
        if k in valid:
            db.execute("INSERT OR REPLACE INTO alert_reviews (event_key, reviewed_by, reviewed_at) VALUES (?,?,?)",
                       (k, user["id"], _now()), db_path=db_path)
            n += 1
    return n


def open_count(days=3, db_path=None):
    ev = evaluate(days, db_path)["events"]
    return sum(not e["reviewed"] for e in ev)
