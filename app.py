"""TINDA-PRICE Bagsakan - web application.

Flask JSON API + single-page front end (static/). Run:

    pip install -r requirements.txt
    python app.py            # http://localhost:5000

On first start it builds tinda_bagsakan.db from the synthetic dataset in
data/ and trains the forecasting models (a few seconds).
"""
import csv
import io
import os
from datetime import datetime, timedelta

from flask import Flask, Response, g, jsonify, request, send_from_directory, session

from tinda import __version__, analytics, auth, datastore, db, models, seed, togaf
from tinda.auth import require

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

CRISP_DM = [
    dict(phase="Business Understanding",
         text="Stores lose money buying at the wrong time or market and repricing too late. Objective: forecast "
              "wholesale prices 30 days ahead and flag abnormal prices, measured by MAPE and detector recall."),
    dict(phase="Data Understanding",
         text="Daily low/high/average wholesale price, palengke retail price, arrival volume, typhoon signal, "
              "holidays and market events for 36 commodities across 6 bagsakan markets (synthetic)."),
    dict(phase="Data Preparation",
         text="Prices pivoted into a (commodity x market x day) cube; log-transformed; GBM features built from "
              "momentum, mean-reversion, volatility, typhoon exposure, calendar and last-year seasonal moves."),
    dict(phase="Modeling",
         text="Moving average and linear trend (v1 legacy), damped Holt-Winters with weekly seasonality "
              "(grid-searched per series), one global gradient-boosting model, and an inverse-MAPE ensemble."),
    dict(phase="Evaluation",
         text="28-day holdout backtest on unseen data; MAE / MAPE / RMSE; skill vs. naive; 80% interval coverage; "
              "detector recall/precision against planted anomalies."),
    dict(phase="Deployment",
         text="Models refit on all data, forecasts cached in SQLite, served via the API; admins retrain from the "
              "Models page; drift and accuracy surface as TOGAF Phase H change requests."),
]


def create_app(db_path=None, train=True):
    if db_path:
        db.DEFAULT_DB_PATH = db_path
    app = Flask(__name__, static_folder=STATIC, static_url_path="/static")
    app.secret_key = os.environ.get("TINDA_SECRET", "tinda-bagsakan-dev-secret")
    app.permanent_session_lifetime = timedelta(days=14)

    seed.bootstrap()
    if train:
        models.get()

    @app.before_request
    def _user():
        auth.load_user()

    # ------------------------------------------------------------------ pages & session
    @app.get("/")
    def index():
        return send_from_directory(STATIC, "index.html")

    @app.get("/api/health")
    def api_health():
        return jsonify(status="ok", version=__version__)

    @app.post("/api/login")
    def api_login():
        data = request.get_json(force=True)
        user = auth.verify(data.get("username", "").strip(), data.get("password", ""))
        if not user:
            return jsonify(error="Invalid username or password"), 401
        session.clear()
        session.permanent = True
        session["user_id"] = user["id"]
        auth.audit("auth.login", f"{user['username']} logged in", user_id=user["id"])
        return jsonify(user=auth.public_user(user))

    @app.post("/api/logout")
    def api_logout():
        session.clear()
        return jsonify(ok=True)

    @app.get("/api/session")
    def api_session():
        return jsonify(user=auth.public_user(g.user))

    # ------------------------------------------------------------------ read APIs
    @app.get("/api/meta")
    @require()
    def api_meta():
        return jsonify(analytics.meta())

    @app.get("/api/dashboard")
    @require("admin", "store_owner")
    def api_dashboard():
        return jsonify(analytics.dashboard())

    @app.get("/api/board")
    @require()
    def api_board():
        return jsonify(analytics.board())

    @app.get("/api/commodity/<int:cid>")
    @require()
    def api_commodity(cid):
        return jsonify(analytics.commodity(cid))

    @app.get("/api/forecast/<int:cid>/<int:mid>")
    @require("admin", "store_owner")
    def api_forecast(cid, mid):
        return jsonify(analytics.forecast(cid, mid))

    @app.get("/api/models")
    @require("admin", "store_owner")
    def api_models():
        p = models.get()
        return jsonify({k: v for k, v in p.items() if k != "series"} | dict(crisp_dm=CRISP_DM,
                                                                           labels=models.MODEL_LABELS))

    @app.post("/api/models/retrain")
    @require("admin")
    def api_retrain():
        datastore.invalidate()
        p = models.train(progress=lambda *a: None)
        auth.audit("model.retrain", f"Retrained {p['n_series']} series in {p['train_seconds']}s")
        return jsonify({k: v for k, v in p.items() if k != "series"})

    @app.get("/api/anomalies")
    @require("admin", "store_owner")
    def api_anomalies():
        return jsonify(analytics.anomalies(days=int(request.args.get("days", 120))))

    @app.get("/api/anomalies/evaluation")
    @require("admin", "store_owner")
    def api_anomaly_eval():
        return jsonify(analytics.detector_evaluation())

    @app.get("/api/sourcing")
    @require("admin", "store_owner")
    def api_sourcing():
        return jsonify(analytics.sourcing_inputs())

    @app.get("/api/togaf")
    @require()
    def api_togaf():
        return jsonify(togaf.repository(app))

    @app.get("/api/notifications")
    @require()
    def api_notifications():
        return jsonify(_notifications(g.user))

    # ------------------------------------------------------------------ margins (store)
    @app.get("/api/margins")
    @require("admin", "store_owner")
    def api_margins():
        return jsonify(analytics.margins())

    @app.put("/api/margins/<int:item_id>")
    @require("admin", "store_owner")
    def api_margin_update(item_id):
        data = request.get_json(force=True)
        item = db.one("SELECT si.*, c.name FROM store_items si JOIN commodities c ON c.id = si.commodity_id "
                      "WHERE si.id = ?", (item_id,))
        if not item:
            return jsonify(error="Not found"), 404
        try:
            price = float(data.get("selling_price", item["selling_price"]))
            min_m = float(data.get("min_margin_pct", item["min_margin_pct"]))
            target = float(data.get("target_margin_pct", item["target_margin_pct"]))
        except (TypeError, ValueError):
            return jsonify(error="Prices and margins must be numbers"), 400
        if price <= 0 or min_m < 0 or target < 0:
            return jsonify(error="Values must be positive"), 400
        db.execute("UPDATE store_items SET selling_price=?, min_margin_pct=?, target_margin_pct=?, updated_at=?, "
                   "updated_by=? WHERE id=?", (price, min_m, target, datetime.now().date().isoformat(),
                                               g.user["id"], item_id))
        auth.audit("price.update", f"{item['name']}: selling price {item['selling_price']:g} -> {price:g}")
        return jsonify(analytics.margins())

    # ------------------------------------------------------------------ watchlist
    @app.get("/api/watchlist")
    @require()
    def api_watchlist():
        return jsonify(items=analytics.watchlist(g.user["id"]))

    @app.post("/api/watchlist")
    @require()
    def api_watch_add():
        d = request.get_json(force=True)
        try:
            cid, mid, target = int(d["commodity_id"]), int(d["market_id"]), float(d["target_price"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="commodity_id, market_id and target_price are required"), 400
        direction = d.get("direction", "below")
        if direction not in ("below", "above"):
            return jsonify(error="direction must be 'below' or 'above'"), 400
        db.execute("INSERT OR REPLACE INTO watchlist (user_id, commodity_id, market_id, target_price, direction, "
                   "created_at) VALUES (?,?,?,?,?,?)",
                   (g.user["id"], cid, mid, target, direction, datetime.now().isoformat(timespec="seconds")))
        auth.audit("watchlist.add", f"commodity {cid} @ market {mid} {direction} {target:g}")
        return jsonify(items=analytics.watchlist(g.user["id"]))

    @app.delete("/api/watchlist/<int:wid>")
    @require()
    def api_watch_delete(wid):
        db.execute("DELETE FROM watchlist WHERE id = ? AND user_id = ?", (wid, g.user["id"]))
        return jsonify(items=analytics.watchlist(g.user["id"]))

    # ------------------------------------------------------------------ vendor price reports
    @app.get("/api/reports")
    @require("admin", "supplier")
    def api_reports():
        sql = ("SELECT r.*, c.name AS commodity, c.unit, m.code AS market, m.name AS market_name, "
               "u.display_name AS reporter, rv.display_name AS reviewer FROM price_reports r "
               "JOIN commodities c ON c.id = r.commodity_id JOIN markets m ON m.id = r.market_id "
               "LEFT JOIN users u ON u.id = r.reported_by LEFT JOIN users rv ON rv.id = r.reviewed_by ")
        if g.user["role"] == "supplier":
            return jsonify(items=db.rows(sql + "WHERE r.reported_by = ? ORDER BY r.id DESC", (g.user["id"],)))
        return jsonify(items=db.rows(sql + "ORDER BY r.status = 'pending' DESC, r.id DESC"))

    @app.get("/api/reports/validate")
    @require("supplier", "admin")
    def api_report_validate():
        mid = g.user["market_id"] or int(request.args.get("market_id", 0))
        try:
            return jsonify(analytics.validate_report(int(request.args["commodity_id"]), mid,
                                                     float(request.args["price_avg"])))
        except (KeyError, ValueError):
            return jsonify(error="commodity_id and price_avg are required"), 400

    @app.post("/api/reports")
    @require("supplier")
    def api_report_create():
        d = request.get_json(force=True)
        if not g.user["market_id"]:
            return jsonify(error="Your account isn't linked to a market stall."), 400
        try:
            cid = int(d["commodity_id"])
            lo, hi, avg = float(d["price_low"]), float(d["price_high"]), float(d["price_avg"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="commodity_id, price_low, price_high and price_avg are required numbers"), 400
        if not (0 < lo <= avg <= hi):
            return jsonify(error="Prices must satisfy 0 < low <= average <= high"), 400
        v = analytics.validate_report(cid, g.user["market_id"], avg)
        rid = db.execute(
            "INSERT INTO price_reports (market_id, commodity_id, date, price_low, price_high, price_avg, reported_by, "
            "reported_at, expected_price, z_score, verdict) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (g.user["market_id"], cid, v["date"], lo, hi, avg, g.user["id"],
             datetime.now().isoformat(timespec="seconds"), v["expected"], v["z"], v["verdict"]))
        auth.audit("report.submit", f"report #{rid}: commodity {cid} avg {avg:g} ({v['verdict']})")
        return jsonify(id=rid, validation=v), 201

    @app.post("/api/reports/<int:rid>/review")
    @require("admin")
    def api_report_review(rid):
        d = request.get_json(force=True)
        decision = d.get("decision")
        if decision not in ("approved", "rejected"):
            return jsonify(error="decision must be 'approved' or 'rejected'"), 400
        r = db.one("SELECT * FROM price_reports WHERE id = ?", (rid,))
        if not r or r["status"] != "pending":
            return jsonify(error="Report not found or already reviewed"), 404
        db.execute("UPDATE price_reports SET status=?, reviewed_by=?, reviewed_at=?, note=? WHERE id=?",
                   (decision, g.user["id"], datetime.now().isoformat(timespec="seconds"), d.get("note", ""), rid))
        if decision == "approved":
            db.execute(
                "INSERT OR REPLACE INTO prices (market_id, commodity_id, date, price_low, price_high, price_avg, "
                "source) VALUES (?,?,?,?,?,?, 'vendor')",
                (r["market_id"], r["commodity_id"], r["date"], r["price_low"], r["price_high"], r["price_avg"]))
            datastore.invalidate()
        auth.audit(f"report.{decision}", f"report #{rid} ({r['verdict']}) {decision}")
        return jsonify(ok=True)

    # ------------------------------------------------------------------ users / profile / audit / export
    @app.get("/api/users")
    @require("admin")
    def api_users():
        return jsonify(items=db.rows(
            "SELECT u.id, u.username, u.display_name, u.role, m.code AS market FROM users u "
            "LEFT JOIN markets m ON m.id = u.market_id ORDER BY u.role, u.username"))

    @app.post("/api/users")
    @require("admin")
    def api_user_create():
        d = request.get_json(force=True)
        username, pw, role = d.get("username", "").strip(), d.get("password", ""), d.get("role")
        if not username or len(pw) < 6 or role not in auth.ROLES:
            return jsonify(error="Username, a 6+ character password and a valid role are required"), 400
        if auth.get_user(username=username):
            return jsonify(error="Username already taken"), 400
        if role == "supplier" and not d.get("market_id"):
            return jsonify(error="A vendor account needs a market"), 400
        auth.create_user(username, pw, role, d.get("display_name", ""),
                         int(d["market_id"]) if role == "supplier" else None)
        auth.audit("user.create", f"{username} ({role})")
        return api_users()

    @app.put("/api/profile")
    @require()
    def api_profile():
        d = request.get_json(force=True)
        if d.get("display_name"):
            db.execute("UPDATE users SET display_name = ? WHERE id = ?", (d["display_name"].strip(), g.user["id"]))
        if d.get("new_password"):
            if not auth.verify(g.user["username"], d.get("current_password", "")):
                return jsonify(error="Current password is incorrect"), 400
            if len(d["new_password"]) < 6:
                return jsonify(error="New password must be at least 6 characters"), 400
            from werkzeug.security import generate_password_hash
            db.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                       (generate_password_hash(d["new_password"]), g.user["id"]))
        auth.audit("profile.update", "profile updated")
        return jsonify(user=auth.public_user(auth.get_user(user_id=g.user["id"])))

    @app.get("/api/audit")
    @require("admin")
    def api_audit():
        return jsonify(items=db.rows(
            "SELECT a.*, u.display_name AS user FROM audit_log a LEFT JOIN users u ON u.id = a.user_id "
            "ORDER BY a.id DESC LIMIT 300"))

    @app.get("/api/export.csv")
    @require()
    def api_export_csv():
        where, params = ["1=1"], []
        for arg, col in (("commodity_id", "p.commodity_id"), ("market_id", "p.market_id")):
            if request.args.get(arg):
                where.append(f"{col} = ?")
                params.append(int(request.args[arg]))
        if request.args.get("start"):
            where.append("p.date >= ?")
            params.append(request.args["start"])
        if request.args.get("end"):
            where.append("p.date <= ?")
            params.append(request.args["end"])
        rows = db.rows(
            "SELECT p.date, m.code AS market, c.code AS commodity, c.name, c.unit, p.price_low, p.price_high, "
            "p.price_avg, p.retail_price, p.volume_kg, p.typhoon_signal, p.event, p.source FROM prices p "
            "JOIN markets m ON m.id = p.market_id JOIN commodities c ON c.id = p.commodity_id "
            f"WHERE {' AND '.join(where)} ORDER BY p.date, m.code, c.code", params)
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(rows[0].keys() if rows else ["date"])
        for r in rows:
            w.writerow(r.values())
        return Response(buf.getvalue(), mimetype="text/csv",
                        headers={"Content-Disposition": "attachment; filename=bagsakan_prices.csv"})

    @app.get("/api/dataset")
    @require()
    def api_dataset():
        st = datastore.get()
        return jsonify(
            rows=db.one("SELECT COUNT(*) AS n FROM prices")["n"], start=st.dates[0], end=st.as_of,
            markets=len(st.markets), commodities=len(st.commodities),
            events=db.rows("SELECT * FROM events ORDER BY start_date"),
            columns=[dict(name=n, desc=d) for n, d in DATASET_COLUMNS],
            sample=db.rows(
                "SELECT p.date, m.code AS market, c.name AS commodity, p.price_low, p.price_high, p.price_avg, "
                "p.retail_price, p.volume_kg, p.typhoon_signal, p.event FROM prices p "
                "JOIN markets m ON m.id = p.market_id JOIN commodities c ON c.id = p.commodity_id "
                "WHERE p.date = ? ORDER BY c.id, m.id LIMIT 60", (st.as_of,)))

    return app


DATASET_COLUMNS = [
    ("date", "Trading day (YYYY-MM-DD)"), ("market_code", "Bagsakan market (BLT, DIV, PMM, CMW, LTP, URD)"),
    ("commodity_code", "Commodity code"), ("category", "Commodity group"), ("unit", "Pricing unit (kg / tray)"),
    ("price_low", "Lowest quoted wholesale price (PHP)"), ("price_high", "Highest quoted wholesale price (PHP)"),
    ("price_avg", "Prevailing wholesale price (PHP)"),
    ("retail_price", "Estimated palengke retail price - follows wholesale with a lag"),
    ("volume_kg", "Supply arrivals that day (kg)"), ("typhoon_signal", "PAGASA wind signal at the market's region (0-5)"),
    ("typhoon_name", "Typhoon name when a signal is up"), ("is_holiday", "1 on a non-working holiday"),
    ("event", "Market events affecting this commodity (ASF, onion shortage, fuel hike, Holy Week...)"),
]


def _notifications(user):
    items = []
    if user["role"] in ("admin", "store_owner"):
        an = analytics.anomalies(days=3)
        for a in an["items"][:6]:
            items.append(dict(kind="alert", severity=a["severity"], date=a["date"],
                              title=f"{a['commodity']} @ {a['market']} {a['change_pct']:+.1f}%",
                              detail=a["cause"], link="#alerts"))
        m = analytics.margins()
        for it in m["items"]:
            if it["flagged"]:
                items.append(dict(kind="margin", severity="high" if it["tier"] == "critical" else "medium",
                                  title=f"{it['name']}: margin {it['margin_pct']:.1f}%",
                                  detail=f"Below your {it['min_margin_pct']:g}% floor - suggested price "
                                         f"PHP {it['suggested_price']:g}", link="#margins"))
    for w in analytics.watchlist(user["id"]):
        if w["triggered"]:
            items.append(dict(kind="watch", severity="medium", title=f"{w['commodity']} @ {w['market']} hit target",
                              detail=f"Now PHP {w['price']:g} ({w['direction']} {w['target_price']:g})",
                              link="#watchlist"))
    if user["role"] == "admin":
        n = db.one("SELECT COUNT(*) AS n FROM price_reports WHERE status = 'pending'")["n"]
        if n:
            items.append(dict(kind="report", severity="medium", title=f"{n} vendor report(s) to review",
                              detail="Model-validated, awaiting approval", link="#reports"))
    return dict(count=len(items), items=items)


if __name__ == "__main__":
    create_app().run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
