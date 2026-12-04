"""Build a server-free demo of TINDA-PRICE Bagsakan.

Runs the real Flask app against a throwaway copy of the database, calls
every API endpoint the front end needs as each demo role, and saves the
responses to dist/demo/bundle.json. dist/demo/index.html is the same
single-page front end with window.TINDA_DEMO = true, which makes it read
from the bundle instead of the server (edits stay in the browser tab).

    python scripts/build_demo.py
    cd dist/demo && python -m http.server 8000   # then open http://localhost:8000
"""
import base64
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
OUT = ROOT / "dist" / "demo"

ACCOUNTS = [("admin", "admin123"), ("owner", "owner123"), ("vendor", "vendor123")]
REPORT_DAYS = (1, 7, 30, 56, 90, 365)  # periods the report page offers; precomputed for the demo


def main():
    tmp = Path(tempfile.mkdtemp(prefix="tinda-demo-"))
    os.environ["TINDA_DB"] = str(tmp / "demo.db")
    from app import create_app
    from tinda import db

    app = create_app(db_path=Path(os.environ["TINDA_DB"]))
    clients = {}
    accounts = []
    for user, pw in ACCOUNTS:
        c = app.test_client()
        r = c.post("/api/login", json={"username": user, "password": pw})
        clients[user] = c
        accounts.append(dict(username=user, password=pw, user=r.json["user"]))

    # a little realistic activity so every screen has something on it
    owner, vendor = clients["owner"], clients["vendor"]
    board = owner.get("/api/board").json
    by_code = {r["code"]: r for r in board["rows"]}
    owner.post("/api/watchlist", json={"commodity_id": by_code["RON"]["id"], "market_id": 2,
                                       "target_price": round(by_code["RON"]["markets"][1]["avg"] * 0.9), "direction": "below"})
    owner.post("/api/watchlist", json={"commodity_id": by_code["TOM"]["id"], "market_id": 1,
                                       "target_price": round(by_code["TOM"]["markets"][0]["avg"] * 1.1), "direction": "below"})
    owner.post("/api/watchlist", json={"commodity_id": by_code["CHL"]["id"], "market_id": 1,
                                       "target_price": round(by_code["CHL"]["markets"][0]["avg"] * 0.85), "direction": "below"})
    for code, factor in (("CAB", 1.01), ("TOM", 1.02), ("RON", 1.45), ("CAR", 0.99)):
        avg = round(by_code[code]["markets"][0]["avg"] * factor, 2)
        vendor.post("/api/reports", json={"commodity_id": by_code[code]["id"], "price_low": round(avg * 0.95, 2),
                                          "price_avg": avg, "price_high": round(avg * 1.05, 2)})
    first = db.one("SELECT id FROM price_reports ORDER BY id LIMIT 1")["id"]
    clients["owner"].post(f"/api/reports/{first}/review", json={"decision": "approved"})
    vendor.post("/api/arrivals", json={"commodity_id": by_code["TOM"]["id"], "market_id": vendor.get("/api/session").json["user"]["market_id"],
                                       "arrival_date": board["as_of"], "quantity": 2, "unit": "sack", "origin": "Benguet"})

    admin = clients["admin"]
    meta = admin.get("/api/meta").json
    cube_c = [c["id"] for c in meta["commodities"]]
    cube_m = [m["id"] for m in meta["markets"]]
    as_of = meta["as_of"]
    shared = {}

    def grab(path, method="get", **kw):
        r = getattr(admin, method)(path, **kw)
        assert r.status_code == 200, (method, path, r.status_code, r.get_data(as_text=True)[:200])
        shared[f"{path}" if method == "get" else path] = r.json
        return r.json

    # pages and lists
    for p in ["/api/meta", "/api/dashboard", "/api/board", "/api/landing/board", "/api/public/prices", "/api/models",
              "/api/anomalies?days=120", "/api/anomalies/evaluation", "/api/togaf", "/api/dataset", "/api/audit",
              "/api/catalog/commodities?status=all", "/api/catalog/markets?status=all", "/api/alert-rules",
              "/api/market-reports", "/api/scenarios", "/api/insights?days=90", "/api/market-comparison?commodity_id=0"]:
        grab(p)
    for d in (7, 30, 90):
        grab(f"/api/alerts?days={d}")
    # commodity and market pages
    for cid in cube_c:
        grab(f"/api/commodity/{cid}")
        grab(f"/api/catalog/commodities/{cid}")
        for d in (7, 30, 90):
            grab(f"/api/catalog/commodities/{cid}/history?days={d}")
        grab(f"/api/market-comparison?commodity_id={cid}")
        grab(f"/api/insights?commodity_id={cid}&days=90")
    for mid in cube_m:
        grab(f"/api/markets/{mid}")
    # forecasts for every series
    for c in cube_c:
        for m in cube_m:
            grab(f"/api/forecast/{c}/{m}")
    # dashboard chart for every commodity x market (0 = all), at the 2-year range; shorter ranges are sliced in the demo
    for cid in [0] + cube_c:
        for mid in [0] + cube_m:
            grab(f"/api/dashboard/chart?commodity_id={cid}&market_id={mid}&days=730")
    # price board for each market filter (0 = all) and date window
    for mid in [0] + cube_m:
        for days in (1, 7, 30):
            grab(f"/api/board?market_id={mid}&days={days}")
    # arrivals: the default windows, each market and each commodity; the granularity views for the year
    def arr(days, mid=0, cid=0, gran="day", end=as_of):
        from datetime import date, timedelta
        start = (date.fromisoformat(end) - timedelta(days=days - 1)).isoformat()
        grab(f"/api/arrivals?start={start}&end={end}&market_id={mid}&commodity_id={cid}&granularity={gran}&source=all")
    for d in (7, 30, 90, 365):
        arr(d)
    for gran in ("week", "month"):
        for d in (90, 365):
            arr(d, gran=gran)
    for mid in cube_m:
        arr(30, mid=mid)
    for cid in cube_c:
        arr(30, cid=cid)
    # market reports: every type for each offered period, whole market, all commodities
    kinds = [k["key"] for k in shared["/api/market-reports"]["kinds"]]
    for kind in kinds:
        for d in REPORT_DAYS:
            r = admin.post("/api/market-reports", json={"kind": kind, "days": d, "market_id": None, "commodity_id": None})
            assert r.status_code == 200, (kind, d, r.get_data(as_text=True)[:200])
            shared[f"/api/market-reports?kind={kind}&days={d}"] = r.json

    roles = {}
    for user, role in (("admin", "admin"), ("owner", "store_owner"), ("vendor", "supplier")):
        c = clients[user]
        roles[role] = {p: c.get(p).json for p in ("/api/notifications", "/api/watchlist")}
        if role in ("admin", "store_owner"):
            roles[role]["/api/reports"] = c.get("/api/reports").json
        if role == "supplier":
            roles[role]["/api/reports"] = c.get("/api/reports").json
            roles[role]["/api/vendor/dashboard"] = c.get("/api/vendor/dashboard").json
        if role == "admin":
            roles[role]["/api/users"] = c.get("/api/users").json
            roles[role]["/api/dataset/uploads"] = c.get("/api/dataset/uploads").json

    bundle = dict(as_of=meta["as_of"], accounts=accounts, shared=shared, roles=roles)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "bundle.json").write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")

    css = (ROOT / "static" / "styles.css").read_text(encoding="utf-8")
    js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
    # the demo ships as a single file, so the logo travels inside it as a data URI
    logo = "data:image/png;base64," + base64.b64encode((ROOT / "static" / "logo.png").read_bytes()).decode()
    photo = "data:image/jpeg;base64," + base64.b64encode((ROOT / "static" / "bagsakan-market.jpg").read_bytes()).decode()
    # the product photos travel inside the file too, so the demo shows them without a server
    items = {f.stem: "data:image/jpeg;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in sorted((ROOT / "static" / "items").glob("*.jpg"))}
    items_js = json.dumps(items)
    page = f"""<meta charset="utf-8">
<title>TINDA-PRICE Bagsakan</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="icon" type="image/png" href="{logo}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap">
<style>
{css}
</style>
<div id="app"><div class="loading">Loading TINDA-PRICE Bagsakan…</div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<script>window.TINDA_DEMO = true; window.TINDA_BUNDLE_URL = "bundle.json"; window.TINDA_LOGO_URL = "{logo}"; window.TINDA_PHOTO_URL = "{photo}"; window.TINDA_ITEM_IMG = {items_js};</script>
<script>
{js}
</script>
"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    # a standalone version with a full document skeleton, for opening locally
    (OUT / "standalone.html").write_text(
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body>\n'
        + page + "</body></html>\n", encoding="utf-8")
    shutil.rmtree(tmp, ignore_errors=True)
    size = (OUT / "bundle.json").stat().st_size / 1e6
    print(f"Demo written to {OUT} (bundle {size:.1f} MB, {len(shared)} shared responses)")


if __name__ == "__main__":
    main()
