"""TOGAF ADM integration: the architecture repository, live.

Each ADM phase is backed by what the running system actually is, rather
than a static document: Phase C counts real rows and runs data-quality
checks, the Application Architecture lists the live Flask routes and the
roles each one enforces, Phase G runs compliance checks against the code
and the trained models, Phase H turns audit-log entries and model
evidence into change requests, and Requirements Management traces every
requirement to the module, endpoint and unit test that implement it.
"""
from __future__ import annotations

import platform
import re
import sqlite3
import sys
from datetime import date, datetime
from importlib import metadata
from pathlib import Path

import numpy as np

from . import __version__, analytics, datastore, db, models
from .db import ROOT

PUBLIC_ENDPOINTS = {"api_login", "api_logout", "api_session", "api_health", "api_landing_board", "api_public_prices"}

PRINCIPLES = [
    dict(id="P1", name="Single source of truth",
         statement="All price data lives in one centralized repository; every module reads the same tables.",
         rationale="v1 replaced notebooks and receipts; v2 extends that to six bagsakan markets.",
         implication="No module keeps its own copy of prices; caches are rebuilt from SQLite."),
    dict(id="P2", name="Least privilege by role",
         statement="Each actor sees and changes only what their role is responsible for.",
         rationale="A vendor must not verify its own submissions; a monitor must not change master data.",
         implication="Every API route declares its allowed roles and is enforced server-side."),
    dict(id="P3", name="Evidence-based forecasting",
         statement="A model is only trusted after it beats a naive baseline on unseen data.",
         rationale="Market actors act on forecasts with real money; forecasts are never presented as guarantees.",
         implication="Holdout backtests, skill scores and calibrated intervals are published for every model."),
    dict(id="P4", name="Explainable alerts",
         statement="Every alert names the rule that fired, the measured change and the likely cause.",
         rationale="An unexplained red badge is ignored; a rule with a stated threshold can be audited.",
         implication="Alert rules are configurable and reviewable; the anomaly detector is scored against planted truth."),
    dict(id="P5", name="Traceable change",
         statement="Every price change, verification, master-data edit, arrival and report is attributable to a user and time.",
         rationale="Accountability carried over from v1's updated_by / recorded_by columns.",
         implication="All writes go through the audit log."),
]

STAKEHOLDERS = [
    dict(name="Market Price Monitors", concern="Verify vendor submissions; watch prices, supply and alerts",
         role="store_owner", engagement="Primary analyst"),
    dict(name="Bagsakan vendors", concern="Submit and monitor prices for their assigned market", role="supplier",
         engagement="Data provider"),
    dict(name="Market Administrators (market office / LGU)",
         concern="Full system management; trustworthy data; detect hoarding and manipulation",
         role="admin", engagement="Owner & governance"),
    dict(name="Buyers and traders", concern="Know where and when to buy, and what supply looks like",
         role=None, engagement="Indirect beneficiary"),
    dict(name="Academic panel (System Integration & Architecture)", concern="Sound EA method: TOGAF ADM, RAD, CRISP-DM",
         role=None, engagement="Reviewer"),
]

CAPABILITIES = [
    dict(name="Price Monitoring", desc="Daily bagsakan price board across the active markets and commodities",
         page="board", roles=["admin", "supplier", "store_owner"], module="analytics.board"),
    dict(name="Market Intelligence Dashboard", desc="Bagsakan Price Index, movers, heatmap, outlook",
         page="dashboard", roles=["admin", "store_owner"], module="analytics.dashboard"),
    dict(name="Commodity Management", desc="Register, edit and archive commodities; price history per market",
         page="commodities", roles=["admin", "store_owner", "supplier"], module="tinda.catalog"),
    dict(name="Market Management", desc="Register, edit, activate or deactivate bagsakan markets; market details",
         page="markets", roles=["admin", "store_owner", "supplier"], module="tinda.catalog, tinda.market"),
    dict(name="Supply and Arrivals", desc="Record and correct arrivals; daily, weekly and monthly supply volumes",
         page="supply", roles=["admin", "store_owner", "supplier"], module="tinda.supply"),
    dict(name="Price Alerts", desc="Configurable monitoring rules; alert history; mark as reviewed",
         page="alerts", roles=["admin", "store_owner"], module="tinda.alerts"),
    dict(name="Price Forecasting", desc="5 models, backtested; 7/14/30-day forecasts with 80% intervals",
         page="forecast", roles=["admin", "store_owner"], module="models"),
    dict(name="Market Comparison", desc="Cheapest and most expensive market per commodity; price differences",
         page="comparison", roles=["admin", "store_owner", "supplier"], module="tinda.market"),
    dict(name="Supply and Market Insights", desc="Supply availability, supply trends, price-supply relationship",
         page="insights", roles=["admin", "store_owner"], module="tinda.supply"),
    dict(name="Price Scenario Analysis", desc="What-if price and supply shocks using an estimated price elasticity",
         page="scenarios", roles=["admin", "store_owner"], module="tinda.supply.scenario_base"),
    dict(name="Price Submissions", desc="Vendors submit prices; model-checked; monitors verify or reject",
         page="submissions", roles=["admin", "store_owner", "supplier"], module="analytics.validate_report"),
    dict(name="Market Reports", desc="Seven report types, exported as CSV or printed to PDF",
         page="reports", roles=["admin", "store_owner"], module="tinda.reports"),
    dict(name="Dataset Management", desc="Upload and validate price data; raw, cleaned and processed views",
         page="dataset", roles=["admin", "store_owner", "supplier"], module="tinda.ingest"),
    dict(name="Architecture Governance", desc="This TOGAF repository, compliance checks, traceability",
         page="architecture", roles=["admin", "store_owner", "supplier"], module="togaf"),
]

VALUE_STREAM = [
    dict(step="Vendor submits today's price", actor="Bagsakan vendor", system="POST /api/reports"),
    dict(step="Model checks the price against the expected price", actor="System",
         system="analytics.validate_report"),
    dict(step="Monitor or admin verifies it onto the price board", actor="Market Price Monitor",
         system="POST /api/reports/<id>/review"),
    dict(step="Alert rules and models refresh", actor="System", system="tinda.alerts / datastore / models.train"),
    dict(step="Monitor reviews alerts and compares markets", actor="Market Price Monitor",
         system="/api/alerts, /api/market-comparison"),
    dict(step="Arrivals recorded and reports exported", actor="Monitor or vendor",
         system="POST /api/arrivals, POST /api/market-reports"),
]

GAPS = [
    dict(area="Data source", baseline="World Bank monthly retail prices, 9 items, 1 market (Metro Manila)",
         target="Daily bagsakan wholesale prices, 36 commodities x 6 markets, with volume, typhoon & event flags",
         gap="Granularity, coverage, wholesale (not retail) cost basis", status="closed"),
    dict(area="Forecasting", baseline="Moving average + linear regression, no validation",
         target="+ Holt-Winters, global gradient boosting, ensemble; holdout backtest; prediction intervals",
         gap="Seasonality, exogenous drivers, accuracy evidence", status="closed"),
    dict(area="Alerts", baseline="Single threshold flag",
         target="Configurable rules (increase, decrease, unusual move, supply drop, market gap) + anomaly detection "
                "with cause attribution, measured recall/precision",
         gap="Market-side abnormal price detection", status="closed"),
    dict(area="Decision support", baseline="Users read history and decide alone",
         target="Forecast-based guidance (not guarantees), market comparison, supply insights, scenario analysis",
         gap="Prescriptive analytics with stated limits", status="closed"),
    dict(area="Data capture", baseline="Ad-hoc price reporting",
         target="Vendor submissions checked by the model and verified by a monitor; dataset uploads validated row by row",
         gap="Crowdsourced, validated market data", status="closed"),
    dict(area="Master data", baseline="Fixed list of markets and commodities in the seed file",
         target="Register, edit and archive commodities and markets from the app, audited",
         gap="Administration without code changes", status="closed"),
    dict(area="Architecture", baseline="TOGAF documented in slides/README only",
         target="Live TOGAF repository inside the app with compliance checks & traceability",
         gap="Governance visibility", status="closed"),
    dict(area="Real price feed", baseline="None", target="Daily ingestion of DA Bantay Presyo / PSA price feeds",
         gap="Replace synthetic data with official feeds", status="open"),
    dict(area="Channels", baseline="Web only", target="SMS / Messenger alerts for vendors and monitors",
         gap="Low-bandwidth notification channel", status="open"),
]

ROADMAP = [
    dict(wp="WP1", name="Baseline: TINDA-PRICE v1 (Flask, SQLite, MA/LR, RBAC)", transition="Baseline",
         start="2025-09", end="2025-11", status="done"),
    dict(wp="WP2", name="Synthetic bagsakan dataset generator (seasonality, typhoons, events, planted anomalies)",
         transition="Transition 1", start="2026-10", end="2026-11", status="done"),
    dict(wp="WP3", name="Analytics cube, price board, Bagsakan Price Index", transition="Transition 1",
         start="2026-11", end="2026-11", status="done"),
    dict(wp="WP4", name="Model suite + backtesting + intervals (CRISP-DM modeling/evaluation)",
         transition="Transition 2", start="2026-11", end="2026-11", status="done"),
    dict(wp="WP5", name="Anomaly detection, market comparison, supply insights, scenario analysis",
         transition="Transition 2", start="2026-11", end="2026-11", status="done"),
    dict(wp="WP6", name="Master data, supply & arrivals, alert rules, market reports, dataset upload",
         transition="Transition 2", start="2026-12", end="2026-12", status="done"),
    dict(wp="WP7", name="Live TOGAF repository & governance checks", transition="Target", start="2026-11",
         end="2026-12", status="done"),
    dict(wp="WP8", name="Official price-feed integration (DA Bantay Presyo)", transition="Future",
         start="2027-01", end="2027-03", status="planned"),
    dict(wp="WP9", name="SMS / Messenger alert channel", transition="Future", start="2027-02", end="2027-04",
         status="planned"),
]

REQUIREMENTS = [
    ("FR-01", "Store daily wholesale prices per commodity and market in one repository", "C-Data",
     "db, seed", "GET /api/board", "test_dataset_loaded"),
    ("FR-02", "Show a daily price board with low/high/average and day/week change", "B",
     "analytics.board", "GET /api/board", "test_board_shape"),
    ("FR-03", "Compute a Bagsakan Price Index and category indices", "B", "analytics.dashboard",
     "GET /api/dashboard", "test_dashboard_kpis"),
    ("FR-04", "Forecast each series 30 days ahead with uncertainty bands", "C-App", "models",
     "GET /api/forecast/<c>/<m>", "test_forecast_has_intervals"),
    ("FR-05", "Backtest every model on unseen data and compare with a naive baseline", "C-App", "models",
     "GET /api/models", "test_backtest_beats_naive"),
    ("FR-06", "Detect abnormal price movements and attribute a likely cause", "C-App", "analytics.anomalies",
     "GET /api/anomalies", "test_detector_recall"),
    ("FR-07", "Configurable price monitoring rules: increase, decrease, unusual move, supply drop, market gap",
     "B", "tinda.alerts", "GET/POST /api/alert-rules, GET /api/alerts", "test_alert_rules"),
    ("FR-08", "Recommend buy-now / wait / hold, stated as forecast guidance and not a guarantee", "B",
     "analytics.recommend", "GET /api/forecast/<c>/<m>", "test_recommendation_rules"),
    ("FR-09", "Vendors submit prices; model checks them; monitors verify, reject or correct them", "B",
     "analytics.validate_report", "POST /api/reports, PUT /api/reports/<id>", "test_vendor_report_flow"),
    ("FR-10", "Predictive watchlist alerts (when a target price is expected to be hit)", "B",
     "analytics.watchlist", "GET /api/watchlist", "test_watchlist"),
    ("FR-11", "Export price data as CSV", "C-Data", "app.export_csv", "GET /api/export.csv", "test_export_csv"),
    ("FR-12", "Register, edit and archive commodities; view details and price history", "B", "tinda.catalog",
     "/api/catalog/commodities", "test_commodity_crud"),
    ("FR-13", "Register, edit and activate or deactivate bagsakan markets; market details", "B", "tinda.catalog",
     "/api/catalog/markets, /api/markets/<id>", "test_market_crud"),
    ("FR-14", "Record and correct arrivals; daily, weekly and monthly supply by commodity and market", "C-Data",
     "tinda.supply", "/api/arrivals", "test_arrivals"),
    ("FR-15", "Compare a commodity across markets: cheapest, most expensive, differences, history", "B",
     "tinda.market", "GET /api/market-comparison", "test_market_comparison"),
    ("FR-16", "Supply insights: availability, trends, supply by market, price-supply relationship", "C-App",
     "tinda.supply", "GET /api/insights", "test_supply_insights"),
    ("FR-17", "Price scenario analysis from an estimated, not assumed, price elasticity", "C-App",
     "tinda.supply.scenario_base", "GET /api/scenarios", "test_scenarios"),
    ("FR-18", "Seven market report types exported to CSV (PDF via print)", "B", "tinda.reports",
     "POST /api/market-reports", "test_market_reports"),
    ("FR-19", "Upload a price CSV; validate row by row; import valid, new rows only", "C-Data", "tinda.ingest",
     "POST /api/dataset/upload", "test_dataset_upload"),
    ("NFR-01", "Role-based access enforced server-side on every API route", "G", "auth.require",
     "all /api/*", "test_role_boundaries"),
    ("NFR-02", "Every write is audited with user and timestamp", "G", "auth.audit", "GET /api/audit",
     "test_audit_written"),
    ("NFR-03", "Passwords stored only as salted hashes", "D", "auth.create_user", "-", "test_password_hashed"),
    ("NFR-04", "Model retraining completes in under 60 seconds on a laptop", "D", "models.train",
     "POST /api/models/retrain", "test_training_time"),
]


def _pkg(name):
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return "n/a"


def _test_names():
    names = set()
    for f in (ROOT / "tests").glob("test_*.py"):
        names |= set(re.findall(r"def (test_\w+)", f.read_text(encoding="utf-8")))
    return names


def _routes(app):
    out = []
    for rule in sorted(app.url_map.iter_rules(), key=lambda r: r.rule):
        if not rule.rule.startswith("/api/"):
            continue
        view = app.view_functions[rule.endpoint]
        roles = getattr(view, "allowed_roles", None)
        out.append(dict(path=rule.rule, methods=sorted(m for m in rule.methods if m not in ("HEAD", "OPTIONS")),
                        endpoint=rule.endpoint, roles=list(roles) if roles else
                        (["public"] if rule.endpoint in PUBLIC_ENDPOINTS else ["UNGUARDED"])))
    return out


def data_quality(db_path=None):
    q = lambda sql: db.one(sql, db_path=db_path)["n"]  # noqa: E731
    total = q("SELECT COUNT(*) AS n FROM prices")
    st = datastore.get(db_path)
    checks = [
        ("Range consistency (low <= avg <= high)",
         q("SELECT COUNT(*) AS n FROM prices WHERE NOT (price_low <= price_avg AND price_avg <= price_high)")),
        ("Non-positive prices", q("SELECT COUNT(*) AS n FROM prices WHERE price_avg <= 0 OR price_low <= 0")),
        # vendor reports carry wholesale prices only, so retail/volume completeness applies to feed rows
        ("Missing retail price (market feed rows)",
         q("SELECT COUNT(*) AS n FROM prices WHERE retail_price IS NULL AND source = 'synthetic'")),
        ("Missing volume (market feed rows)",
         q("SELECT COUNT(*) AS n FROM prices WHERE volume_kg IS NULL AND source = 'synthetic'")),
        ("Gaps in analytic cube (commodity x market x day)", int(np.isnan(st.avg).sum())),
        ("Orphan rows (unknown market/commodity)",
         q("SELECT COUNT(*) AS n FROM prices WHERE market_id NOT IN (SELECT id FROM markets) "
           "OR commodity_id NOT IN (SELECT id FROM commodities)")),
    ]
    d0, d1 = date.fromisoformat(st.dates[0]), date.fromisoformat(st.dates[-1])
    expected_days = (d1 - d0).days + 1
    checks.append(("Missing calendar days", expected_days - st.T))
    return dict(total_rows=total, checks=[dict(check=c, violations=v, passed=v == 0) for c, v in checks])


def compliance(app, db_path=None):
    routes = _routes(app)
    unguarded = [r["path"] for r in routes if "UNGUARDED" in r["roles"]]
    review_roles = next((r["roles"] for r in routes if r["path"] == "/api/reports/<int:rid>/review"), [])
    fc = models.get(db_path)
    st = datastore.get(db_path)
    best = min((l for l in fc["leaderboard"] if l["model"] != "NAIVE"), key=lambda l: l["mape"])
    best_cov = next(l["coverage"] for l in fc["leaderboard"] if l["model"] == best["model"])
    ev = analytics.detector_evaluation(db_path)
    dq = data_quality(db_path)
    weak_hashes = db.one("SELECT COUNT(*) AS n FROM users WHERE password_hash NOT LIKE 'scrypt:%' "
                         "AND password_hash NOT LIKE 'pbkdf2:%'", db_path=db_path)["n"]
    audits = db.one("SELECT COUNT(*) AS n FROM audit_log", db_path=db_path)["n"]
    checks = [
        ("P2", "Every API route enforces authentication or is explicitly public",
         not unguarded, f"{len(routes)} routes, {len(unguarded)} unguarded" + (f": {unguarded}" if unguarded else "")),
        ("P2", "Vendors cannot verify price submissions", "supplier" not in review_roles,
         f"/api/reports/<id>/review allows {review_roles}"),
        ("P3", "Best model beats the naive baseline on unseen data", best["skill"] > 0,
         f"{best['model']} skill {best['skill']}% vs naive"),
        ("P3", "Forecast accuracy SLA: best model MAPE <= 6%", best["mape"] <= 6,
         f"{best['model']} MAPE {best['mape']}%"),
        ("P3", "80% prediction intervals are calibrated (70-90% coverage)", 70 <= best_cov <= 90,
         f"{best['model']} coverage {best_cov}%"),
        ("P3", "Models trained on the latest data", fc["as_of"] == st.as_of,
         f"models as of {fc['as_of']}, data as of {st.as_of}"),
        ("P4", "Anomaly detector recall >= 90% on planted ground truth", (ev["recall"] or 0) >= 90,
         f"recall {ev['recall']}%, precision {ev['precision']}%"),
        ("P1", "Data-quality checks pass", all(c["passed"] for c in dq["checks"]),
         f"{sum(c['passed'] for c in dq['checks'])}/{len(dq['checks'])} checks clean"),
        ("P5", "Audit trail is active", audits > 0, f"{audits} audit entries"),
        ("P2", "Passwords are stored only as salted hashes", weak_hashes == 0, f"{weak_hashes} weak hashes"),
    ]
    return [dict(principle=p, check=c, passed=bool(ok), evidence=e) for p, c, ok, e in checks]


def change_requests(db_path=None):
    """Evidence-driven change requests (Phase H) + the audit-log change history."""
    fc = models.get(db_path)
    crs = []
    for row in fc["by_category"]:
        if row["GBM"] > row["NAIVE"]:
            crs.append(dict(id=f"CR-{len(crs) + 1:02d}", source="Model evaluation", priority="medium",
                            title=f"GBM underperforms naive on {row['category']}",
                            detail=f"GBM MAPE {row['GBM']}% vs naive {row['NAIVE']}%. Consider a "
                                   f"category-specific model or routing this category to its best model.",
                            status="open"))
    ev = analytics.detector_evaluation(db_path)
    if ev["false_alarms"]:
        crs.append(dict(id=f"CR-{len(crs) + 1:02d}", source="Detector evaluation", priority="low",
                        title="Reduce anomaly false alarms",
                        detail=f"{ev['false_alarms']} of {ev['total_flags']} historical flags are unexplained and "
                               f"not planted. Tune z-thresholds per category or add weather features.",
                        status="open"))
    age = (datetime.now() - datetime.fromisoformat(fc["trained_at"])).days
    if age > 7:
        crs.append(dict(id=f"CR-{len(crs) + 1:02d}", source="Model monitoring", priority="high",
                        title="Models are stale", detail=f"Last trained {age} days ago. Retrain.", status="open"))
    pending = db.one("SELECT COUNT(*) AS n FROM price_reports WHERE status = 'pending'", db_path=db_path)["n"]
    if pending:
        crs.append(dict(id=f"CR-{len(crs) + 1:02d}", source="Price submissions", priority="medium",
                        title=f"{pending} vendor price report(s) awaiting review",
                        detail="Verify or reject on the Price Submissions page.", status="open"))
    history = db.rows(
        "SELECT a.at, a.action, a.detail, u.display_name AS user FROM audit_log a "
        "LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 25", db_path=db_path)
    return crs, history


def repository(app, db_path=None):
    st = datastore.get(db_path)
    fc = models.get(db_path)
    tables = ["markets", "commodities", "prices", "arrivals", "events", "users", "price_reports", "watchlist",
              "alert_rules", "alert_reviews", "dataset_uploads", "audit_log", "model_cache"]
    counts = {t: db.one(f"SELECT COUNT(*) AS n FROM {t}", db_path=db_path)["n"] for t in tables}
    db_file = Path(db_path or db.DEFAULT_DB_PATH)
    tests = _test_names()
    compliance_checks = compliance(app, db_path)
    crs, history = change_requests(db_path)
    ev = analytics.detector_evaluation(db_path)
    best = min((l for l in fc["leaderboard"] if l["model"] != "NAIVE"), key=lambda l: l["mape"])
    components = []
    for f in sorted((ROOT / "tinda").glob("*.py")) + [ROOT / "app.py", ROOT / "static" / "app.js"]:
        if f.exists():
            text = f.read_text(encoding="utf-8")
            doc = re.search(r'"""(.+?)(?:\n|""")', text)
            components.append(dict(file=str(f.relative_to(ROOT)), loc=text.count("\n"),
                                   purpose=doc.group(1).strip() if doc else "Single-page front end"))
    reqs = [dict(id=r[0], text=r[1], phase=r[2], module=r[3], interface=r[4], test=r[5],
                 status="verified" if r[5] in tests else "implemented") for r in REQUIREMENTS]

    phases = [
        dict(key="prelim", name="Preliminary", title="Framework & Principles",
             summary="Architecture principles governing every design decision, each with a live compliance check.",
             principles=PRINCIPLES,
             methods=[dict(name="TOGAF ADM", use="Enterprise architecture lifecycle (this page)"),
                      dict(name="RAD", use="Iterative build of the web application in short prototyping cycles"),
                      dict(name="CRISP-DM", use="Lifecycle of the forecasting & anomaly models (see Models page)")]),
        dict(key="A", name="Phase A", title="Architecture Vision",
             summary="Small stores buy blind at bagsakan markets: prices swing with harvests, typhoons and "
                     "hoarding, and margins erode silently. TINDA-PRICE Bagsakan gives them a forecast, an alert and "
                     "a recommendation before they buy.",
             stakeholders=STAKEHOLDERS,
             goals=[dict(goal="Forecast wholesale prices accurately", kpi="Best model MAPE (28-day holdout)",
                         target="<= 6%", actual=f"{best['mape']}%", met=best["mape"] <= 6),
                    dict(goal="Beat 'price stays the same' guessing", kpi="Skill vs naive", target="> 0%",
                         actual=f"{best['skill']}%", met=best["skill"] > 0),
                    dict(goal="Catch abnormal prices", kpi="Detector recall on planted anomalies", target=">= 90%",
                         actual=f"{ev['recall']}%", met=(ev["recall"] or 0) >= 90),
                    dict(goal="Market coverage", kpi="Commodity x market series monitored", target=">= 150",
                         actual=str(fc["n_series"]), met=fc["n_series"] >= 150)]),
        dict(key="B", name="Phase B", title="Business Architecture",
             summary="Business capabilities, the roles that use them, and the vendor-to-monitor value stream.",
             capabilities=CAPABILITIES, value_stream=VALUE_STREAM),
        dict(key="C-Data", name="Phase C", title="Data Architecture",
             summary="One SQLite repository; prices are loaded into an in-memory (commodity x market x day) cube "
                     "for analytics. Only active entities with full history enter the cube.",
             entities=[dict(entity=t, rows=counts[t]) for t in tables],
             relationships=["markets 1-* prices", "commodities 1-* prices", "markets 1-* arrivals",
                            "commodities 1-* arrivals", "users 1-* price_reports", "users 1-* watchlist",
                            "users 1-* audit_log", "markets 1-* users (vendor assignment)",
                            "commodities 1-* alert_rules", "alert_rules 1-* alert_reviews (by event key)"],
             quality=data_quality(db_path),
             dataset=dict(start=st.dates[0], end=st.as_of, days=st.T, markets=len(st.markets),
                          commodities=len(st.commodities), synthetic=True)),
        dict(key="C-App", name="Phase C", title="Application Architecture",
             summary="Flask JSON API + single-page front end; analytics, models and governance are separate modules.",
             components=components, routes=_routes(app)),
        dict(key="D", name="Phase D", title="Technology Architecture",
             summary="Runs on any laptop or store PC; no cloud dependency.",
             stack=[dict(layer="Language", tech=f"Python {platform.python_version()}"),
                    dict(layer="Web framework", tech=f"Flask {_pkg('flask')}"),
                    dict(layer="Database", tech=f"SQLite {sqlite3.sqlite_version}"),
                    dict(layer="Numerics", tech=f"NumPy {_pkg('numpy')}, pandas {_pkg('pandas')}"),
                    dict(layer="Machine learning", tech=f"scikit-learn {_pkg('scikit-learn')}"),
                    dict(layer="Front end", tech="Vanilla JS SPA + Chart.js 4"),
                    dict(layer="Platform", tech=f"{platform.system()} {platform.machine()}")],
             runtime=dict(app_version=__version__, db_size_mb=round(db_file.stat().st_size / 1e6, 1)
                          if db_file.exists() else None, model_train_seconds=fc["train_seconds"],
                          model_trained_at=fc["trained_at"], gbm_training_rows=fc["gbm"]["n_train_rows"])),
        dict(key="E", name="Phase E", title="Opportunities & Solutions",
             summary="Gap analysis from the v1 baseline to the v2 target architecture.", gaps=GAPS),
        dict(key="F", name="Phase F", title="Migration Planning",
             summary="Work packages and transition architectures from v1 to v2 and beyond.", roadmap=ROADMAP),
        dict(key="G", name="Phase G", title="Implementation Governance",
             summary="Architecture compliance checks run live against the code, data and models.",
             compliance=compliance_checks),
        dict(key="H", name="Phase H", title="Architecture Change Management",
             summary="Change requests raised automatically from evidence, plus the audit-logged change history.",
             change_requests=crs, history=history),
        dict(key="RM", name="Requirements Management", title="Requirements Traceability",
             summary="Every requirement traced to the module, interface and unit test that satisfy it.",
             requirements=reqs),
    ]
    system = dict(
        layers=[
            dict(name="Browser", detail="Single-page app (static/app.js, styles.css): role-aware navigation, pages, "
                                        "Chart.js charts, print-ready reports"),
            dict(name="Web API", detail="Flask JSON routes (app.py). Every route declares its roles and is enforced "
                                        "server-side; session cookie login"),
            dict(name="Application services", detail="tinda.analytics, catalog, market, supply, alerts, reports, "
                                                     "ingest - one module per business capability"),
            dict(name="Analytics core", detail="datastore: the price cube (commodity x market x day). models: "
                                               "forecasts per series, cached"),
            dict(name="Persistence", detail="SQLite (tinda_bagsakan.db): prices, arrivals, master data, alert rules, "
                                            "uploads, watchlists, audit log, model cache"),
        ],
        dataflow=[
            dict(step="Sources", detail="Synthetic bagsakan dataset (data/*.csv), vendor price submissions, CSV uploads, "
                                        "recorded arrivals"),
            dict(step="Validation", detail="Submissions are checked against the model's expected price (z-score). "
                                           "Uploads are checked row by row"),
            dict(step="Verification", detail="A monitor or admin verifies or rejects a submission. Verified rows become "
                                             "prices with source = vendor"),
            dict(step="Storage", detail="prices, arrivals, alert rules and reviews, uploads and the audit trail in SQLite"),
            dict(step="Cube", detail="Active markets and commodities with full history are loaded as dense "
                                     "(commodity x market x day) arrays"),
            dict(step="Analysis", detail="Price board, index, market comparison, supply insights, price elasticities, "
                                         "alert rules and the anomaly detector"),
            dict(step="Models", detail="Five forecasters per series, scored on a 28-day holdout and refit on all data"),
            dict(step="Presentation", detail="Pages, alert feed, market reports (CSV, or print to PDF)"),
        ],
        preprocessing=[
            "Parse and type-check every field (dates as YYYY-MM-DD, prices as positive numbers)",
            "Normalise codes: trim and upper-case market and commodity codes",
            "Check price ranges: low <= average <= high, all above zero",
            "Reject duplicates inside an upload; skip rows already in the dataset (never overwrite history)",
            "Keep only active markets and commodities with at least 90% of the longest history",
            "Pivot into the (commodity x market x day) cube and keep days where every series has a price",
            "Log-transform prices; build momentum, mean-reversion, volatility, typhoon, calendar and last-year features",
        ],
        ml=[
            "Split: history up to 28 days before the latest date trains; the last 28 days are the holdout",
            "Models: moving average (MA), linear trend (LR), damped Holt-Winters (HW, grid-searched), one global "
            "gradient-boosting model (GBM), inverse-MAPE ensemble (ENS)",
            "Evaluate on the holdout: MAE, RMSE, MAPE, skill vs. the naive 'price stays the same' forecast, and 80% "
            "interval coverage",
            "Select the best model per series by holdout MAPE; ENS weights come from an earlier validation window",
            "Refit on all data and forecast 30 days ahead; forecasts are shown as estimates, never guarantees",
            "Monitor: the Models page flags a series as stale when newer data exists; admins retrain on demand",
            "Price scenarios use an elasticity estimated from arrivals and prices, with its fit reported",
        ],
        tables=[dict(table=t, rows=counts[t]) for t in tables],
    )
    passed = sum(c["passed"] for c in compliance_checks)
    return dict(version=__version__, generated_at=datetime.now().isoformat(timespec="seconds"), system=system,
                score=dict(compliance_passed=passed, compliance_total=len(compliance_checks),
                           requirements_verified=sum(r["status"] == "verified" for r in reqs),
                           requirements_total=len(reqs), open_change_requests=len(crs)),
                phases=phases)
