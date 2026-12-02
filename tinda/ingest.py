"""Dataset upload, validation and data-quality summary.

An uploaded CSV is checked row by row before anything is written: required columns, real dates, active market and
commodity codes, positive prices with low <= average <= high, and no repeated market-commodity-day inside the file.
Rows that pass and are not already in the price table are imported with source 'upload'. Existing rows are never
overwritten, so the history that analytics was trained on stays the same.
"""
import csv
import io
import json
from datetime import date, datetime

import numpy as np

from . import datastore, db, models
from .catalog import ValidationError

REQUIRED = ("date", "market_code", "commodity_code", "price_low", "price_high", "price_avg")
OPTIONAL = ("volume_kg", "retail_price", "typhoon_signal", "typhoon_name", "is_holiday", "event")
MAX_BYTES = 5_000_000
ERROR_SAMPLE = 25


def _num(v, name):
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} is not a number")
    return x


def inspect(text, db_path=None):
    """Validate an uploaded CSV without writing anything. Returns the summary and the clean rows."""
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise ValidationError("The file is larger than 5 MB")
    reader = csv.DictReader(io.StringIO(text))
    headers = [h.strip() for h in (reader.fieldnames or [])]
    reader.fieldnames = headers
    missing_cols = [c for c in REQUIRED if c not in headers]
    if missing_cols:
        raise ValidationError("Missing required column(s): " + ", ".join(missing_cols))
    markets = {r["code"]: r["id"] for r in db.rows("SELECT id, code FROM markets WHERE status = 'active'",
                                                  db_path=db_path)}
    commodities = {r["code"]: r["id"] for r in db.rows("SELECT id, code FROM commodities WHERE status = 'active'",
                                                       db_path=db_path)}
    columns = [c for c in REQUIRED + OPTIONAL if c in headers]
    missing = {c: 0 for c in columns}
    seen, clean, errors = set(), [], []
    n_rows = n_dup = n_bad = n_existing = 0
    dates = []
    for line, row in enumerate(reader, start=2):
        n_rows += 1
        for c in columns:
            if not (row.get(c) or "").strip():
                missing[c] += 1
        reason = None
        try:
            day = date.fromisoformat((row.get("date") or "").strip()).isoformat()
        except ValueError:
            day = None
            reason = "date must be YYYY-MM-DD"
        mcode = (row.get("market_code") or "").strip().upper()
        ccode = (row.get("commodity_code") or "").strip().upper()
        if reason is None and day > date.today().isoformat():
            reason = "date is in the future"
        if reason is None:
            if mcode not in markets:
                reason = f"unknown or inactive market code '{mcode}'"
            elif ccode not in commodities:
                reason = f"unknown or inactive commodity code '{ccode}'"
            else:
                try:
                    lo = _num(row.get("price_low"), "price_low")
                    hi = _num(row.get("price_high"), "price_high")
                    avg = _num(row.get("price_avg"), "price_avg")
                except ValueError as e:
                    reason = str(e)
                else:
                    if min(lo, hi, avg) <= 0:
                        reason = "prices must be above zero"
                    elif not lo <= avg <= hi:
                        reason = "prices must satisfy low <= average <= high"
        if reason:
            n_bad += 1
            if len(errors) < ERROR_SAMPLE:
                errors.append(dict(line=line, reason=reason))
            continue
        key = (markets[mcode], commodities[ccode], day)
        if key in seen:
            n_dup += 1
            if len(errors) < ERROR_SAMPLE:
                errors.append(dict(line=line, reason=f"duplicate of an earlier row for {mcode} {ccode} {day}"))
            continue
        seen.add(key)
        dates.append(day)
        clean.append(dict(key=key, market_code=mcode, commodity_code=ccode, date=day, price_low=lo, price_high=hi,
                          price_avg=avg, row=row))
    existing = set()
    if dates:
        existing = {(r["market_id"], r["commodity_id"], r["date"]) for r in db.rows(
            "SELECT market_id, commodity_id, date FROM prices WHERE date BETWEEN ? AND ?",
            (min(dates), max(dates)), db_path=db_path)}
    new = [r for r in clean if r["key"] not in existing]
    n_existing = len(clean) - len(new)
    summary = dict(
        rows=n_rows, valid=len(clean), rejected=n_bad, duplicates=n_dup, already_in_dataset=n_existing,
        to_import=len(new), columns=columns, missing=missing,
        missing_pct={c: round(missing[c] / n_rows * 100, 2) if n_rows else 0 for c in columns},
        date_range=[min(dates), max(dates)] if dates else None,
        markets=sorted({r["market_code"] for r in clean}), commodities=sorted({r["commodity_code"] for r in clean}),
        errors=errors, errors_shown=len(errors), errors_total=n_bad + n_dup)
    return summary, clean, new


def preview_rows(text, limit=40, db_path=None):
    """Cleaned, normalised rows as they would be stored (for the Cleaned view)."""
    _, clean, _ = inspect(text, db_path=db_path)
    out = []
    for r in clean[:limit]:
        out.append(dict(date=r["date"], market=r["market_code"], commodity=r["commodity_code"],
                        price_low=r["price_low"], price_high=r["price_high"], price_avg=r["price_avg"],
                        volume_kg=_int_or_none(r["row"].get("volume_kg"))))
    return out


def _int_or_none(v):
    try:
        return int(float(v)) if str(v).strip() != "" else None
    except (TypeError, ValueError):
        return None


def upload(text, filename, user, commit=False, db_path=None):
    summary, _, new = inspect(text, db_path=db_path)
    result = dict(summary=summary, filename=filename, committed=False)
    if not commit:
        return result
    if summary["valid"] == 0:
        raise ValidationError("No valid rows to import")
    with db.connect(db_path) as conn:
        for r in new:
            row = r["row"]
            conn.execute(
                "INSERT INTO prices (market_id, commodity_id, date, price_low, price_high, price_avg, retail_price, "
                "volume_kg, typhoon_signal, typhoon_name, is_holiday, event, source) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'upload')",
                (r["key"][0], r["key"][1], r["date"], r["price_low"], r["price_high"], r["price_avg"],
                 _float_or_none(row.get("retail_price")), _int_or_none(row.get("volume_kg")),
                 _int_or_none(row.get("typhoon_signal")) or 0, (row.get("typhoon_name") or "").strip(),
                 1 if str(row.get("is_holiday") or "").strip() in ("1", "true", "True") else 0,
                 (row.get("event") or "").strip()))
        conn.execute(
            "INSERT INTO dataset_uploads (filename, uploaded_by, uploaded_at, n_rows, n_imported, summary, raw_csv) "
            "VALUES (?,?,?,?,?,?,?)",
            (filename, user["id"], datetime.now().isoformat(timespec="seconds"), summary["rows"], len(new),
             json.dumps({k: v for k, v in summary.items() if k != "errors"}), text))
    datastore.invalidate(db_path)
    result["committed"] = True
    result["summary"]["imported"] = len(new)
    return result


def _float_or_none(v):
    try:
        return float(v) if str(v).strip() != "" else None
    except (TypeError, ValueError):
        return None


def uploads(db_path=None):
    rows = db.rows("SELECT u.id, u.filename, u.uploaded_at, u.n_rows, u.n_imported, u.summary, us.display_name AS by "
                   "FROM dataset_uploads u LEFT JOIN users us ON us.id = u.uploaded_by ORDER BY u.id DESC",
                   db_path=db_path)
    for r in rows:
        r["summary"] = json.loads(r["summary"])
    return rows


def upload_detail(uid, db_path=None):
    r = db.one("SELECT * FROM dataset_uploads WHERE id = ?", (uid,), db_path=db_path)
    if not r:
        raise KeyError(uid)
    lines = r["raw_csv"].splitlines()
    summary, _, _ = inspect(r["raw_csv"], db_path=db_path)
    return dict(id=uid, filename=r["filename"], uploaded_at=r["uploaded_at"],
                summary=summary, raw_head=lines[:41], cleaned=preview_rows(r["raw_csv"], db_path=db_path))


def quality(db_path=None):
    """Data-quality summary of the stored price table, plus the analytics-ready (processed) view."""
    st = datastore.get(db_path)
    q = lambda sql, p=(): db.one(sql, p, db_path=db_path)  # noqa: E731
    total = q("SELECT COUNT(*) AS n FROM prices")["n"]
    span = q("SELECT MIN(date) AS a, MAX(date) AS b, COUNT(DISTINCT date) AS d FROM prices")
    sources = db.rows("SELECT source, COUNT(*) AS n FROM prices GROUP BY source ORDER BY n DESC", db_path=db_path)
    missing_retail = q("SELECT COUNT(*) AS n FROM prices WHERE retail_price IS NULL")["n"]
    missing_volume = q("SELECT COUNT(*) AS n FROM prices WHERE volume_kg IS NULL")["n"]
    markets_total = q("SELECT COUNT(*) AS n FROM markets")["n"]
    commodities_total = q("SELECT COUNT(*) AS n FROM commodities")["n"]
    expected = len(st.markets) * len(st.commodities) * st.T
    cube_rows = int(np.count_nonzero(~np.isnan(st.avg)))
    uploads_list = uploads(db_path)
    rejected = sum(u["summary"]["rejected"] + u["summary"]["duplicates"] for u in uploads_list)
    return dict(
        as_of=st.as_of,
        totals=dict(records=total, markets=markets_total, commodities=commodities_total,
                    markets_in_analytics=len(st.markets), commodities_in_analytics=len(st.commodities),
                    days=span["d"], start=span["a"], end=span["b"]),
        quality=[
            dict(check="Missing retail price", value=missing_retail, pct=round(missing_retail / total * 100, 2)),
            dict(check="Missing arrivals (volume)", value=missing_volume, pct=round(missing_volume / total * 100, 2)),
            dict(check="Duplicate market-commodity-day rows in the table", value=0, pct=0.0,
                 note="Blocked by the primary key"),
            dict(check="Rows rejected during uploads", value=rejected, pct=None,
                 note="Validation rejects, see the upload history"),
            dict(check="Analytics completeness", value=cube_rows, pct=round(cube_rows / expected * 100, 2) if expected else 0,
                 note=f"{len(st.markets)} markets x {len(st.commodities)} commodities x {st.T} days"),
        ],
        sources=sources, uploads=uploads_list,
        processed=dict(markets=len(st.markets), commodities=len(st.commodities), days=st.T, series=len(st.markets) *
                       len(st.commodities), features=models.FEATURES, horizon=models.HORIZON,
                       backtest_days=models.BACKTEST_DAYS))
