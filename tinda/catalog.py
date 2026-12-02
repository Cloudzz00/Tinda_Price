"""Master data: commodities and bagsakan markets (register, edit, archive or deactivate, detail views).

A commodity or market registered here is stored at once, but it only enters the analytics cube (board,
forecasts, comparisons) once it has its full price history - see datastore._build.
"""
import re
from datetime import datetime

from . import datastore, db

COMMODITY_UNITS = ("kg", "tray", "piece", "bundle")
COMMODITY_STATUSES = ("active", "archived")
MARKET_STATUSES = ("active", "inactive")


class ValidationError(ValueError):
    pass


def _now():
    return datetime.now().isoformat(timespec="seconds")


def _clean(v, limit=200):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:limit]


def _latest_prices(db_path=None):
    """Average price per commodity on its latest recorded day (all markets)."""
    rows = db.rows(
        "SELECT p.commodity_id, AVG(p.price_avg) AS price, COUNT(*) AS markets, MAX(p.date) AS last_date "
        "FROM prices p JOIN (SELECT commodity_id, MAX(date) AS d FROM prices GROUP BY commodity_id) x "
        "ON x.commodity_id = p.commodity_id AND p.date = x.d GROUP BY p.commodity_id", db_path=db_path)
    return {r["commodity_id"]: r for r in rows}


# ----------------------------------------------------------------------------- commodities
def commodity_list(q="", category="", status="active", db_path=None):
    st = datastore.get(db_path)
    in_cube = {c["id"] for c in st.commodities}
    latest = _latest_prices(db_path)
    items = []
    for r in db.rows("SELECT * FROM commodities ORDER BY category, name", db_path=db_path):
        lp = latest.get(r["id"])
        items.append(dict(id=r["id"], code=r["code"], name=r["name"], category=r["category"], unit=r["unit"],
                          description=r["description"], status=r["status"], updated_at=r["updated_at"],
                          in_analytics=r["id"] in in_cube and r["status"] == "active",
                          price=lp and round(lp["price"], 2), last_date=lp and lp["last_date"],
                          markets=lp and lp["markets"] or 0))
    counts = dict(active=sum(i["status"] == "active" for i in items),
                  archived=sum(i["status"] == "archived" for i in items), total=len(items))
    needle = _clean(q).lower()
    if needle:
        items = [i for i in items if needle in f"{i['name']} {i['code']} {i['category']}".lower()]
    if category:
        items = [i for i in items if i["category"] == category]
    if status != "all":
        items = [i for i in items if i["status"] == status]
    cats = sorted({r["category"] for r in db.rows("SELECT DISTINCT category FROM commodities", db_path=db_path)})
    return dict(items=items, categories=cats, units=list(COMMODITY_UNITS), counts=counts)


def _auto_code(name, db_path):
    base = re.sub(r"[^A-Z]", "", name.upper())[:3].ljust(3, "X")
    code, n = base, 1
    while db.one("SELECT 1 AS x FROM commodities WHERE code = ?", (code,), db_path=db_path):
        n += 1
        code = f"{base[:2]}{n}"
    return code


def commodity_save(data, cid=None, db_path=None):
    """Create (cid None) or update a commodity. Returns the stored row."""
    current = db.one("SELECT * FROM commodities WHERE id = ?", (cid,), db_path=db_path) if cid else None
    if cid and not current:
        raise KeyError(cid)
    name = _clean(data.get("name", current["name"] if current else ""), 80)
    category = _clean(data.get("category", current["category"] if current else ""), 60)
    unit = _clean(data.get("unit", current["unit"] if current else "kg"), 20)
    description = _clean(data.get("description", current["description"] if current else ""), 300)
    status = data.get("status", current["status"] if current else "active")
    code = _clean(data.get("code", current["code"] if current else ""), 12).upper()
    if not name:
        raise ValidationError("Commodity name is required")
    if not category:
        raise ValidationError("Category is required")
    if unit not in COMMODITY_UNITS:
        raise ValidationError(f"Unit must be one of: {', '.join(COMMODITY_UNITS)}")
    if status not in COMMODITY_STATUSES:
        raise ValidationError("Status must be active or archived")
    if not code:
        code = _auto_code(name, db_path)
    if not re.fullmatch(r"[A-Z0-9-]{2,12}", code):
        raise ValidationError("Code uses 2-12 letters, digits or dashes (e.g. VEG-001)")
    clash = db.one("SELECT id FROM commodities WHERE code = ? AND id IS NOT ?", (code, cid), db_path=db_path)
    if clash:
        raise ValidationError(f"Code {code} is already used by another commodity")
    dup = db.one("SELECT id FROM commodities WHERE LOWER(name) = LOWER(?) AND id IS NOT ?", (name, cid),
                 db_path=db_path)
    if dup:
        raise ValidationError(f"{name} is already in the commodity list")
    if cid:
        db.execute("UPDATE commodities SET code=?, name=?, category=?, unit=?, description=?, status=?, "
                   "updated_at=? WHERE id=?", (code, name, category, unit, description, status, _now(), cid),
                   db_path=db_path)
    else:
        cid = db.execute("INSERT INTO commodities (code, name, category, unit, description, status, updated_at, "
                         "typhoon_sensitivity, retail_markup) VALUES (?,?,?,?,?,?,?,0.5,0.3)",
                         (code, name, category, unit, description, status, _now()), db_path=db_path)
    datastore.invalidate(db_path)
    return db.one("SELECT * FROM commodities WHERE id = ?", (cid,), db_path=db_path)


def commodity_detail(cid, db_path=None):
    r = db.one("SELECT * FROM commodities WHERE id = ?", (cid,), db_path=db_path)
    if not r:
        raise KeyError(cid)
    st = datastore.get(db_path)
    latest = db.rows(
        "SELECT m.id AS market_id, m.code, m.name, p.price_low, p.price_high, p.price_avg, p.date, p.volume_kg "
        "FROM prices p JOIN markets m ON m.id = p.market_id WHERE p.commodity_id = ? AND p.date = "
        "(SELECT MAX(date) FROM prices WHERE commodity_id = ?) ORDER BY m.code", (cid, cid), db_path=db_path)
    return dict(commodity=r, in_analytics=cid in {c["id"] for c in st.commodities} and r["status"] == "active",
                latest=latest, as_of=latest[0]["date"] if latest else None)


def commodity_history(cid, market_id=None, days=30, db_path=None):
    """Daily prices for one commodity, one column per market (the table behind the price-history view)."""
    markets = db.rows("SELECT id, code, name FROM markets ORDER BY code", db_path=db_path)
    if market_id:
        markets = [m for m in markets if m["id"] == int(market_id)]
    last = db.one("SELECT MAX(date) AS d FROM prices WHERE commodity_id = ?", (cid,), db_path=db_path)["d"]
    if not last:
        return dict(markets=markets, dates=[], rows=[], as_of=None)
    rows = db.rows(
        "SELECT p.date, p.market_id, p.price_avg, p.price_low, p.price_high, p.volume_kg, p.source FROM prices p "
        "WHERE p.commodity_id = ? AND p.date > date(?, ?) ORDER BY p.date DESC",
        (cid, last, f"-{int(days)} day"), db_path=db_path)
    by_date = {}
    for r in rows:
        row = by_date.setdefault(r["date"], dict(date=r["date"], prices={}))
        row["prices"][r["market_id"]] = dict(avg=r["price_avg"], low=r["price_low"], high=r["price_high"],
                                              volume=r["volume_kg"], source=r["source"])
    return dict(markets=markets, dates=sorted(by_date, reverse=True), as_of=last,
                rows=[by_date[d] for d in sorted(by_date, reverse=True)])


# ----------------------------------------------------------------------------- markets
def market_list(q="", status="all", db_path=None):
    st = datastore.get(db_path)
    in_cube = {m["id"] for m in st.markets}
    items = []
    for r in db.rows("SELECT * FROM markets ORDER BY code", db_path=db_path):
        last = db.one("SELECT MAX(date) AS d, COUNT(DISTINCT commodity_id) AS n FROM prices WHERE market_id = ? "
                      "AND date = (SELECT MAX(date) FROM prices)", (r["id"],), db_path=db_path)
        vendors = db.one("SELECT COUNT(*) AS n FROM users WHERE market_id = ?", (r["id"],), db_path=db_path)["n"]
        items.append(dict(id=r["id"], code=r["code"], name=r["name"], address=r["address"],
                          municipality=r["municipality"] or r["city"], province=r["province"] or r["region"],
                          status=r["status"], updated_at=r["updated_at"], vendors=vendors,
                          in_analytics=r["id"] in in_cube and r["status"] == "active",
                          monitored=last["n"] if last else 0))
    counts = dict(active=sum(i["status"] == "active" for i in items),
                  inactive=sum(i["status"] == "inactive" for i in items), total=len(items))
    needle = _clean(q).lower()
    if needle:
        items = [i for i in items if needle in f"{i['name']} {i['code']} {i['municipality']} {i['province']}".lower()]
    if status != "all":
        items = [i for i in items if i["status"] == status]
    return dict(items=items, counts=counts)


def market_save(data, mid=None, db_path=None):
    current = db.one("SELECT * FROM markets WHERE id = ?", (mid,), db_path=db_path) if mid else None
    if mid and not current:
        raise KeyError(mid)
    name = _clean(data.get("name", current["name"] if current else ""), 120)
    code = _clean(data.get("code", current["code"] if current else ""), 12).upper()
    address = _clean(data.get("address", current["address"] if current else ""), 240)
    municipality = _clean(data.get("municipality", current["municipality"] if current else ""), 80)
    province = _clean(data.get("province", current["province"] if current else ""), 80)
    status = data.get("status", current["status"] if current else "active")
    if not name:
        raise ValidationError("Market name is required")
    if not re.fullmatch(r"[A-Z0-9-]{2,12}", code or ""):
        raise ValidationError("Market code uses 2-12 letters, digits or dashes (e.g. BLT)")
    if not municipality or not province:
        raise ValidationError("Municipality and province are required")
    if status not in MARKET_STATUSES:
        raise ValidationError("Status must be active or inactive")
    if db.one("SELECT id FROM markets WHERE code = ? AND id IS NOT ?", (code, mid), db_path=db_path):
        raise ValidationError(f"Code {code} is already used by another market")
    now = _now()
    if mid:
        db.execute("UPDATE markets SET code=?, name=?, address=?, municipality=?, province=?, city=?, region=?, "
                   "status=?, updated_at=? WHERE id=?",
                   (code, name, address, municipality, province, municipality, province, status, now, mid),
                   db_path=db_path)
    else:
        mid = db.execute("INSERT INTO markets (code, name, city, region, lat, lon, size_index, note, address, "
                         "municipality, province, status, updated_at) VALUES (?,?,?,?,0,0,1.0,'',?,?,?,?,?)",
                         (code, name, municipality, province, address, municipality, province, status, now),
                         db_path=db_path)
    datastore.invalidate(db_path)
    return db.one("SELECT * FROM markets WHERE id = ?", (mid,), db_path=db_path)


def market_detail(mid, db_path=None):
    r = db.one("SELECT * FROM markets WHERE id = ?", (mid,), db_path=db_path)
    if not r:
        raise KeyError(mid)
    vendors = db.rows("SELECT id, display_name, username FROM users WHERE market_id = ? AND role = 'supplier'",
                      (mid,), db_path=db_path)
    return dict(market=r, vendors=vendors)
