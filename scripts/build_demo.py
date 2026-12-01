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
    clients["admin"].post(f"/api/reports/{first}/review", json={"decision": "approved"})

    admin = clients["admin"]
    shared = {}
    paths = ["/api/meta", "/api/dashboard", "/api/board", "/api/models", "/api/anomalies?days=120",
             "/api/anomalies/evaluation", "/api/margins", "/api/sourcing", "/api/togaf", "/api/dataset", "/api/audit"]
    meta = admin.get("/api/meta").json
    paths += [f"/api/commodity/{c['id']}" for c in meta["commodities"]]
    paths += [f"/api/forecast/{c['id']}/{m['id']}" for c in meta["commodities"] for m in meta["markets"]]
    for p in paths:
        r = admin.get(p)
        assert r.status_code == 200, (p, r.status_code)
        shared[p] = r.json

    roles = {}
    for user, role in (("admin", "admin"), ("owner", "store_owner"), ("vendor", "supplier")):
        c = clients[user]
        roles[role] = {p: c.get(p).json for p in ("/api/notifications", "/api/watchlist")}
        if role in ("admin", "supplier"):
            roles[role]["/api/reports"] = c.get("/api/reports").json
        if role == "admin":
            roles[role]["/api/users"] = c.get("/api/users").json

    bundle = dict(as_of=meta["as_of"], accounts=accounts, shared=shared, roles=roles)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "bundle.json").write_text(json.dumps(bundle, separators=(",", ":")))

    css = (ROOT / "static" / "styles.css").read_text()
    js = (ROOT / "static" / "app.js").read_text()
    # the demo ships as a single file, so the logo travels inside it as a data URI
    logo = "data:image/png;base64," + base64.b64encode((ROOT / "static" / "logo.png").read_bytes()).decode()
    page = f"""<meta charset="utf-8">
<title>TINDA-PRICE Bagsakan</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="icon" type="image/png" href="{logo}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=Manrope:wght@500;600;700;800&display=swap">
<style>
{css}
</style>
<div id="app"><div class="loading">Loading TINDA-PRICE Bagsakan…</div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<script>window.TINDA_DEMO = true; window.TINDA_BUNDLE_URL = "bundle.json"; window.TINDA_LOGO_URL = "{logo}";</script>
<script>
{js}
</script>
"""
    (OUT / "index.html").write_text(page)
    # a standalone version with a full document skeleton, for opening locally
    (OUT / "standalone.html").write_text(
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body>\n'
        + page + "</body></html>\n")
    shutil.rmtree(tmp, ignore_errors=True)
    size = (OUT / "bundle.json").stat().st_size / 1e6
    print(f"Demo written to {OUT} (bundle {size:.1f} MB, {len(shared)} shared responses)")


if __name__ == "__main__":
    main()
