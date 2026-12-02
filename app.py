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

from tinda import __version__, alerts, analytics, auth, catalog, datastore, db, ingest, market, models, reports
from tinda import seed, supply, togaf
from tinda.auth import require
from tinda.catalog import ValidationError

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

NOT_ANALYTIC = "This {} has no full price history in the dataset yet, so analytics aren't available."

CRISP_DM = [
    dict(phase="Business Understanding",
         text="Vendors and buyers lose money when they buy at the wrong time or market and reprice too late. "
              "Objective: forecast wholesale prices 30 days ahead and flag abnormal prices, measured by MAPE and "
              "detector recall."),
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

    @app.errorhandler(ValidationError)
    def _validation(e):
        return jsonify(error=str(e)), 400

    @app.before_request
    def _user():
        auth.load_user()

    def _body():
        return request.get_json(force=True) or {}

    def _no_analytics(kind):
        return jsonify(error=NOT_ANALYTIC.format(kind), in_analytics=False), 404

    # ------------------------------------------------------------------ pages & session
    @app.get("/")
    def index():
        return send_from_directory(STATIC, "index.html")

    @app.get("/api/health")
    def api_health():
        return jsonify(status="ok", version=__version__)

    @app.get("/api/landing/board")
    def api_landing_board():
        # public and read-only: the four staple prices shown on the sign-in page
        return jsonify(analytics.landing_board())

    @app.get("/api/public/prices")
    def api_public_prices():
        # public and read-only: the consumer price page (#prices) - today's prices only
        return jsonify(analytics.public_prices())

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
        if g.get("user"):
            auth.audit("auth.logout", f"{g.user['username']} logged out")
        session.clear()
        return jsonify(ok=True)

    @app.get("/api/session")
    def api_session():
        return jsonify(user=auth.public_user(g.user))

    # ------------------------------------------------------------------ dashboard & price board
    @app.get("/api/meta")
    @require()
    def api_meta():
        return jsonify(analytics.meta())

    @app.get("/api/dashboard")
    @require("admin", "store_owner")
    def api_dashboard():
        return jsonify(analytics.dashboard())

    @app.get("/api/dashboard/chart")
    @require("admin", "store_owner")
    def api_dashboard_chart():
        q = request.args
        return jsonify(analytics.dashboard_chart(commodity_id=int(q.get("commodity_id") or 0) or None,
                                                 market_id=int(q.get("market_id") or 0) or None,
                                                 days=int(q.get("days") or 365)))

    @app.get("/api/board")
    @require()
    def api_board():
        q = request.args
        return jsonify(analytics.board(market_id=int(q.get("market_id") or 0) or None,
                                       days=int(q.get("days") or 1)))

    @app.get("/api/vendor/dashboard")
    @require("supplier")
    def api_vendor_dashboard():
        return jsonify(analytics.vendor_dashboard(g.user))

    # ------------------------------------------------------------------ commodities
    @app.get("/api/catalog/commodities")
    @require()
    def api_commodities():
        q = request.args
        return jsonify(catalog.commodity_list(q=q.get("q", ""), category=q.get("category", ""),
                                              status=q.get("status", "active")))

    @app.post("/api/catalog/commodities")
    @require("admin")
    def api_commodity_create():
        c = catalog.commodity_save(_body())
        auth.audit("commodity.create", f"{c['name']} ({c['code']}) added")
        return jsonify(item=c), 201

    @app.put("/api/catalog/commodities/<int:cid>")
    @require("admin")
    def api_commodity_update(cid):
        try:
            c = catalog.commodity_save(_body(), cid=cid)
        except KeyError:
            return jsonify(error="Not found"), 404
        auth.audit("commodity.update", f"{c['name']} ({c['code']}): {c['status']}")
        return jsonify(item=c)

    @app.get("/api/catalog/commodities/<int:cid>")
    @require()
    def api_commodity_info(cid):
        try:
            return jsonify(catalog.commodity_detail(cid))
        except KeyError:
            return jsonify(error="Not found"), 404

    @app.get("/api/catalog/commodities/<int:cid>/history")
    @require()
    def api_commodity_history(cid):
        q = request.args
        return jsonify(catalog.commodity_history(cid, market_id=int(q.get("market_id") or 0) or None,
                                                 days=int(q.get("days") or 30)))

    @app.get("/api/commodity/<int:cid>")
    @require()
    def api_commodity(cid):
        try:
            return jsonify(analytics.commodity(cid))
        except KeyError:
            return _no_analytics("commodity")

    # ------------------------------------------------------------------ bagsakan markets
    @app.get("/api/catalog/markets")
    @require()
    def api_markets():
        q = request.args
        return jsonify(catalog.market_list(q=q.get("q", ""), status=q.get("status", "all")))

    @app.post("/api/catalog/markets")
    @require("admin")
    def api_market_create():
        m = catalog.market_save(_body())
        auth.audit("market.create", f"{m['name']} ({m['code']}) added")
        return jsonify(item=m), 201

    @app.put("/api/catalog/markets/<int:mid>")
    @require("admin")
    def api_market_update(mid):
        try:
            m = catalog.market_save(_body(), mid=mid)
        except KeyError:
            return jsonify(error="Not found"), 404
        auth.audit("market.update", f"{m['name']} ({m['code']}): {m['status']}")
        return jsonify(item=m)

    @app.get("/api/markets/<int:mid>")
    @require()
    def api_market_detail(mid):
        try:
            d = catalog.market_detail(mid)
        except KeyError:
            return jsonify(error="Not found"), 404
        return jsonify(market=d["market"], vendors=d["vendors"],
                       analytics=market.market_analytics(mid),
                       recorded=market.market_arrivals_recent(mid))

    @app.get("/api/market-comparison")
    @require()
    def api_market_comparison():
        cid = int(request.args.get("commodity_id") or 0)
        if not cid:
            return jsonify(spread=market.spread())
        try:
            return jsonify(market.comparison(cid))
        except KeyError:
            return _no_analytics("commodity")

    # ------------------------------------------------------------------ supply and arrivals
    @app.get("/api/arrivals")
    @require()
    def api_arrivals():
        q = request.args
        end = q.get("end") or None
        days = int(q.get("days") or 90)
        start = q.get("start") or None
        if not start and end:
            start = (datetime.fromisoformat(end) - timedelta(days=days - 1)).date().isoformat()
        return jsonify(supply.arrivals_report(
            start=start, end=end, market_id=int(q.get("market_id") or 0) or None,
            commodity_id=int(q.get("commodity_id") or 0) or None, granularity=q.get("granularity", "day"),
            source=q.get("source", "all"), user=g.user, db_path=None))

    @app.post("/api/arrivals")
    @require("admin", "store_owner", "supplier")
    def api_arrival_create():
        aid = supply.record_arrival(_body(), g.user)
        auth.audit("arrival.record", f"arrival #{aid} recorded")
        return jsonify(id=aid), 201

    @app.put("/api/arrivals/<int:aid>")
    @require("admin", "store_owner", "supplier")
    def api_arrival_update(aid):
        try:
            res = supply.update_arrival(aid, _body(), g.user)
        except KeyError:
            return jsonify(error="Not found"), 404
        auth.audit("arrival.update", f"arrival #{aid}: {res['before']['quantity']:g} {res['before']['unit']} -> "
                                     f"{res['after']['quantity']:g} {res['after']['unit']}")
        return jsonify(ok=True)

    @app.get("/api/insights")
    @require("admin", "store_owner")
    def api_insights():
        q = request.args
        return jsonify(supply.insights(commodity_id=int(q.get("commodity_id") or 0) or None,
                                       days=int(q.get("days") or 90)))

    @app.get("/api/scenarios")
    @require("admin", "store_owner")
    def api_scenarios():
        return jsonify(supply.scenario_base())

    # ------------------------------------------------------------------ forecasting & models
    @app.get("/api/forecast/<int:cid>/<int:mid>")
    @require("admin", "store_owner")
    def api_forecast(cid, mid):
        try:
            return jsonify(analytics.forecast(cid, mid))
        except KeyError:
            return _no_analytics("commodity or market")

    @app.get("/api/models")
    @require("admin", "store_owner")
    def api_models():
        p = models.get()
        st = datastore.get()
        return jsonify({k: v for k, v in p.items() if k != "series"} | dict(
            crisp_dm=CRISP_DM, labels=models.MODEL_LABELS, stale=p["as_of"] != st.as_of,
            series=models.series_table(p), training=models.training_history(), data_as_of=st.as_of))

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

    @app.get("/api/togaf")
    @require()
    def api_togaf():
        return jsonify(togaf.repository(app))

    @app.get("/api/notifications")
    @require()
    def api_notifications():
        return jsonify(_notifications(g.user))

    # ------------------------------------------------------------------ price alerts
    @app.get("/api/alerts")
    @require("admin", "store_owner")
    def api_alerts():
        q = request.args
        return jsonify(alerts.feed(days=int(q.get("days") or 30), severity=q.get("severity", "all"),
                                   status=q.get("status", "all"), rule_type=q.get("type", "all")))

    @app.post("/api/alerts/review")
    @require("admin", "store_owner")
    def api_alerts_review():
        keys = _body().get("keys") or []
        n = alerts.mark_reviewed([str(k) for k in keys], g.user)
        auth.audit("alert.review", f"{n} alert(s) marked as reviewed")
        return jsonify(reviewed=n)

    @app.get("/api/alert-rules")
    @require("admin", "store_owner")
    def api_alert_rules():
        return jsonify(alerts.rule_list())

    @app.post("/api/alert-rules")
    @require("admin")
    def api_alert_rule_create():
        rid = alerts.rule_save(_body(), g.user)
        auth.audit("alert.rule_create", f"rule #{rid} added")
        return jsonify(alerts.rule_list()), 201

    @app.put("/api/alert-rules/<int:rid>")
    @require("admin")
    def api_alert_rule_update(rid):
        try:
            alerts.rule_save(_body(), g.user, rid=rid)
        except KeyError:
            return jsonify(error="Not found"), 404
        auth.audit("alert.rule_update", f"rule #{rid} updated")
        return jsonify(alerts.rule_list())

    @app.delete("/api/alert-rules/<int:rid>")
    @require("admin")
    def api_alert_rule_delete(rid):
        try:
            alerts.rule_delete(rid)
        except KeyError:
            return jsonify(error="Not found"), 404
        auth.audit("alert.rule_delete", f"rule #{rid} deleted")
        return jsonify(alerts.rule_list())

    # ------------------------------------------------------------------ watchlist
    @app.get("/api/watchlist")
    @require()
    def api_watchlist():
        return jsonify(items=analytics.watchlist(g.user["id"]))

    @app.post("/api/watchlist")
    @require()
    def api_watch_add():
        d = _body()
        try:
            cid, mid, target = int(d["commodity_id"]), int(d["market_id"]), float(d["target_price"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="commodity_id, market_id and target_price are required"), 400
        direction = d.get("direction", "below")
        if direction not in ("below", "above"):
            return jsonify(error="direction must be 'below' or 'above'"), 400
        try:
            analytics.forecast(cid, mid)
        except KeyError:
            return _no_analytics("commodity or market")
        db.execute("INSERT OR REPLACE INTO watchlist (user_id, commodity_id, market_id, target_price, direction, "
                   "created_at) VALUES (?,?,?,?,?,?)",
                   (g.user["id"], cid, mid, target, direction, datetime.now().isoformat(timespec="seconds")))
        auth.audit("watchlist.add", f"commodity {cid} @ market {mid} {direction} {target:g}")
        return jsonify(items=analytics.watchlist(g.user["id"]))

    @app.delete("/api/watchlist/<int:wid>")
    @require()
    def api_watch_delete(wid):
        db.execute("DELETE FROM watchlist WHERE id = ? AND user_id = ?", (wid, g.user["id"]))
        auth.audit("watchlist.remove", f"watch #{wid} removed")
        return jsonify(items=analytics.watchlist(g.user["id"]))

    # ------------------------------------------------------------------ market reports
    @app.get("/api/market-reports")
    @require("admin", "store_owner")
    def api_report_kinds():
        return jsonify(kinds=reports.kinds())

    @app.post("/api/market-reports")
    @require("admin", "store_owner")
    def api_report_generate():
        d = _body()
        if d.get("kind") not in reports.KINDS:
            return jsonify(error="Choose a report type"), 400
        rep = reports.generate(d["kind"], days=d.get("days"), market_id=d.get("market_id") or None,
                               commodity_id=d.get("commodity_id") or None)
        auth.audit("report.generate", f"{rep['title']}: {len(rep['rows'])} rows, {rep['days']} days")
        return jsonify(rep)

    # ------------------------------------------------------------------ price submissions (vendor reports)
    @app.get("/api/reports")
    @require("admin", "store_owner", "supplier")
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
            return jsonify(error="commodity_id and price_avg are required, and the market must be active"), 400

    @app.post("/api/reports")
    @require("supplier")
    def api_report_create():
        d = _body()
        if not g.user["market_id"]:
            return jsonify(error="Your account isn't linked to a market stall."), 400
        try:
            cid = int(d["commodity_id"])
            lo, hi, avg = float(d["price_low"]), float(d["price_high"]), float(d["price_avg"])
        except (KeyError, TypeError, ValueError):
            return jsonify(error="commodity_id, price_low, price_high and price_avg are required numbers"), 400
        if not (0 < lo <= avg <= hi):
            return jsonify(error="Prices must satisfy 0 < low <= average <= high"), 400
        if not db.one("SELECT 1 AS x FROM markets WHERE id = ? AND status = 'active'", (g.user["market_id"],)):
            return jsonify(error="Your market is inactive. Ask the market office."), 400
        if not db.one("SELECT 1 AS x FROM commodities WHERE id = ? AND status = 'active'", (cid,)):
            return jsonify(error="Choose an active commodity"), 400
        try:
            v = analytics.validate_report(cid, g.user["market_id"], avg)
        except KeyError:
            return jsonify(error="This commodity or market has no price history yet, so it can't be checked."), 400
        rid = db.execute(
            "INSERT INTO price_reports (market_id, commodity_id, date, price_low, price_high, price_avg, reported_by, "
            "reported_at, expected_price, z_score, verdict) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (g.user["market_id"], cid, v["date"], lo, hi, avg, g.user["id"],
             datetime.now().isoformat(timespec="seconds"), v["expected"], v["z"], v["verdict"]))
        auth.audit("price.submit", f"submission #{rid}: commodity {cid} avg {avg:g} ({v['verdict']})")
        return jsonify(id=rid, validation=v), 201

    @app.put("/api/reports/<int:rid>")
    @require("admin", "store_owner")
    def api_report_modify(rid):
        r = db.one("SELECT * FROM price_reports WHERE id = ?", (rid,))
        if not r or r["status"] != "pending":
            return jsonify(error="Only pending submissions can be edited"), 404
        d = _body()
        try:
            lo = float(d.get("price_low", r["price_low"]))
            hi = float(d.get("price_high", r["price_high"]))
            avg = float(d.get("price_avg", r["price_avg"]))
        except (TypeError, ValueError):
            return jsonify(error="Prices must be numbers"), 400
        if not (0 < lo <= avg <= hi):
            return jsonify(error="Prices must satisfy 0 < low <= average <= high"), 400
        v = analytics.validate_report(r["commodity_id"], r["market_id"], avg)
        db.execute("UPDATE price_reports SET price_low=?, price_high=?, price_avg=?, expected_price=?, z_score=?, "
                   "verdict=?, note=? WHERE id=?",
                   (lo, hi, avg, v["expected"], v["z"], v["verdict"], (d.get("note") or r["note"] or "")[:300], rid))
        auth.audit("price.modify", f"submission #{rid}: average {r['price_avg']:g} -> {avg:g}")
        return jsonify(ok=True, validation=v)

    @app.post("/api/reports/<int:rid>/review")
    @require("admin", "store_owner")
    def api_report_review(rid):
        d = _body()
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
        action = "price.verify" if decision == "approved" else "price.reject"
        auth.audit(action, f"submission #{rid} ({r['verdict']}) {decision}")
        return jsonify(ok=True)

    # ------------------------------------------------------------------ dataset
    @app.get("/api/dataset")
    @require()
    def api_dataset():
        q = ingest.quality()
        st = datastore.get()
        return jsonify(q | dict(
            start=st.dates[0], end=st.as_of, events=db.rows("SELECT * FROM events ORDER BY start_date"),
            columns=[dict(name=n, desc=d) for n, d in DATASET_COLUMNS],
            sample=db.rows(
                "SELECT p.date, m.code AS market, c.code AS commodity_code, c.name AS commodity, p.price_low, p.price_high, p.price_avg, "
                "p.retail_price, p.volume_kg, p.typhoon_signal, p.event FROM prices p "
                "JOIN markets m ON m.id = p.market_id JOIN commodities c ON c.id = p.commodity_id "
                "WHERE p.date = ? ORDER BY c.id, m.id LIMIT 60", (st.as_of,))))

    @app.post("/api/dataset/upload")
    @require("admin")
    def api_dataset_upload():
        d = _body()
        text = d.get("content") or ""
        if not text.strip():
            return jsonify(error="Choose a CSV file first"), 400
        res = ingest.upload(text, (d.get("filename") or "upload.csv")[:120], g.user, commit=bool(d.get("commit")))
        if res["committed"]:
            auth.audit("dataset.upload", f"{res['filename']}: {res['summary']['imported']} rows imported, "
                                         f"{res['summary']['rejected']} rejected")
        return jsonify(res)

    @app.get("/api/dataset/uploads")
    @require("admin")
    def api_dataset_uploads():
        return jsonify(items=ingest.uploads())

    @app.get("/api/dataset/uploads/<int:uid>")
    @require("admin")
    def api_dataset_upload_detail(uid):
        try:
            return jsonify(ingest.upload_detail(uid))
        except KeyError:
            return jsonify(error="Not found"), 404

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
        d = _body()
        username, pw, role = d.get("username", "").strip(), d.get("password", ""), d.get("role")
        if not username or len(pw) < 6 or role not in auth.ROLES:
            return jsonify(error="Username, a 6+ character password and a valid role are required"), 400
        if auth.get_user(username=username):
            return jsonify(error="Username already taken"), 400
        if role == "supplier" and not d.get("market_id"):
            return jsonify(error="A vendor account needs a market"), 400
        auth.create_user(username, pw, role, d.get("display_name", ""),
                         int(d["market_id"]) if role == "supplier" else None)
        auth.audit("user.create", f"{username} ({auth.ROLE_LABELS[role]})")
        return api_users()

    @app.put("/api/profile")
    @require()
    def api_profile():
        d = _body()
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
        cat = request.args.get("category", "all")
        sql = ("SELECT a.*, u.display_name AS user FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ")
        params = ()
        if cat != "all":
            sql += "WHERE a.action LIKE ? "
            params = (f"{cat}.%",)
        return jsonify(items=db.rows(sql + "ORDER BY a.id DESC LIMIT 300", params),
                       categories=sorted({r["c"] for r in db.rows(
                           "SELECT DISTINCT substr(action, 1, instr(action, '.') - 1) AS c FROM audit_log")}))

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

    return app


DATASET_COLUMNS = [
    ("date", "Trading day (YYYY-MM-DD)"), ("market_code", "Bagsakan market code (BLT, DIV, PMM, CMW, LTP, URD)"),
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
        n_alerts = alerts.open_count(days=3)
        if n_alerts:
            items.append(dict(kind="alert", severity="high", date=None,
                              title=f"{n_alerts} price alert(s) to review",
                              detail="Raised by your monitoring rules in the last 3 days", link="#alerts"))
        n = db.one("SELECT COUNT(*) AS n FROM price_reports WHERE status = 'pending'")["n"]
        if n:
            items.append(dict(kind="report", severity="medium", title=f"{n} vendor submission(s) to verify",
                              detail="Model-checked, awaiting approval", link="#submissions"))
    for w in analytics.watchlist(user["id"]):
        if w["triggered"]:
            items.append(dict(kind="watch", severity="medium", title=f"{w['commodity']} @ {w['market']} hit target",
                              detail=f"Now PHP {w['price']:g} ({w['direction']} {w['target_price']:g})",
                              link="#watchlist"))
    return dict(count=len(items), items=items)


if __name__ == "__main__":
    create_app().run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
