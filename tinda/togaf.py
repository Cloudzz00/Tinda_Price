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

PUBLIC_ENDPOINTS = {"api_login", "api_logout", "api_session", "api_health"}

PRINCIPLES = [
    dict(id="P1", name="Single source of truth",
         statement="All price data lives in one centralized repository; every module reads the same tables.",
         rationale="v1 replaced notebooks and receipts; v2 extends that to six bagsakan markets.",
         implication="No module keeps its own copy of prices; caches are rebuilt from SQLite."),
    dict(id="P2", name="Least privilege by role",
         statement="Each actor sees and changes only what their role is responsible for.",
         rationale="A vendor must not see a store's margins; a store owner can't approve market data.",
         implication="Every API route declares its allowed roles and is enforced server-side."),
    dict(id="P3", name="Evidence-based forecasting",
         statement="A model is only trusted after it beats a naive baseline on unseen data.",
         rationale="Store owners act on forecasts with real money.",
         implication="Holdout backtests, skill scores and calibrated intervals are published for every model."),
    dict(id="P4", name="Explainable alerts",
         statement="Every alert says why it fired and what most likely caused it.",
         rationale="An unexplained red badge is ignored; a typhoon-attributed one is acted on.",
         implication="The anomaly detector attributes causes and is scored against planted ground truth."),
    dict(id="P5", name="Traceable change",
         statement="Every price change, approval and retraining is attributable to a user and time.",
         rationale="Accountability carried over from v1's updated_by / recorded_by columns.",
         implication="All writes go through the audit log."),
]

STAKEHOLDERS = [
    dict(name="Sari-sari store owners / carinderias", concern="Buy at the right time and place; protect margins",
         role="store_owner", engagement="Primary user"),
    dict(name="Bagsakan vendors", concern="Get their prices on the board quickly and fairly", role="supplier",
         engagement="Data provider"),
    dict(name="Market office / LGU administrator", concern="Trustworthy price data; detect hoarding and manipulation",
         role="admin", engagement="Owner & governance"),
    dict(name="Consumers", concern="Stable, fair palengke prices", role=None, engagement="Indirect beneficiary"),
    dict(name="Academic panel (System Integration & Architecture)", concern="Sound EA method: TOGAF ADM, RAD, CRISP-DM",
         role=None, engagement="Reviewer"),
]

CAPABILITIES = [
    dict(name="Price Monitoring", desc="Daily bagsakan price board across 6 markets x 36 commodities",
         page="board", roles=["admin", "supplier", "store_owner"], module="analytics.board"),
    dict(name="Market Intelligence Dashboard", desc="Bagsakan Price Index, movers, heatmap, outlook",
         page="dashboard", roles=["admin", "store_owner"], module="analytics.dashboard"),
    dict(name="Price Forecasting", desc="5 models, backtested, 30-day horizon with 80% intervals",
         page="forecast", roles=["admin", "store_owner"], module="models"),
    dict(name="Anomaly & Hoarding Detection", desc="Robust z-score + cross-market outliers with cause attribution",
         page="alerts", roles=["admin", "store_owner"], module="analytics.anomalies"),
    dict(name="Margin Control", desc="v1 variance-flagging, now fed by live wholesale costs and forecasts",
         page="margins", roles=["admin", "store_owner"], module="analytics.margins"),
    dict(name="Smart Sourcing", desc="Landed-cost optimizer: which bagsakan to buy a basket from",
         page="sourcing", roles=["admin", "store_owner"], module="static/app.js (sourcing)"),
    dict(name="Scenario Simulation", desc="Typhoon / fuel / demand shocks on the store basket",
         page="simulator", roles=["admin", "store_owner"], module="static/app.js (simulator)"),
    dict(name="Vendor Price Reporting", desc="Vendors submit prices; model-validated; admin approves",
         page="reports", roles=["admin", "supplier"], module="analytics.validate_report"),
    dict(name="Architecture Governance", desc="This TOGAF repository, compliance checks, traceability",
         page="architecture", roles=["admin", "store_owner", "supplier"], module="togaf"),
]

VALUE_STREAM = [
    dict(step="Vendor reports today's price", actor="Bagsakan vendor", system="POST /api/reports"),
    dict(step="Model validates against expected price", actor="System", system="analytics.validate_report"),
    dict(step="Admin approves into the price board", actor="Admin", system="POST /api/reports/<id>/review"),
    dict(step="Anomaly detector & models refresh", actor="System", system="datastore / models.train"),
    dict(step="Store owner gets margin & buy/wait alerts", actor="Store owner", system="/api/margins, /api/forecast"),
    dict(step="Store owner reprices or buys", actor="Store owner", system="PUT /api/margins/<id>"),
]

GAPS = [
    dict(area="Data source", baseline="World Bank monthly retail prices, 9 items, 1 market (Metro Manila)",
         target="Daily bagsakan wholesale prices, 36 commodities x 6 markets, with volume, typhoon & event flags",
         gap="Granularity, coverage, wholesale (not retail) cost basis", status="closed"),
    dict(area="Forecasting", baseline="Moving average + linear regression, no validation",
         target="+ Holt-Winters, global gradient boosting, ensemble; holdout backtest; prediction intervals",
         gap="Seasonality, exogenous drivers, accuracy evidence", status="closed"),
    dict(area="Alerts", baseline="Margin-below-threshold flag only",
         target="+ anomaly/hoarding detection with cause attribution and measured recall/precision",
         gap="Market-side abnormal price detection", status="closed"),
    dict(area="Decision support", baseline="Store owner reads history and decides alone",
         target="Buy-now/wait recommendations, suggested retail price, sourcing optimizer, scenario simulator",
         gap="Prescriptive analytics", status="closed"),
    dict(area="Data capture", baseline="Supplier edits own product cost",
         target="Vendor price reports validated by the model, approved by admin",
         gap="Crowdsourced, validated market data", status="closed"),
    dict(area="Architecture", baseline="TOGAF documented in slides/README only",
         target="Live TOGAF repository inside the app with compliance checks & traceability",
         gap="Governance visibility", status="closed"),
    dict(area="Real price feed", baseline="None", target="Daily ingestion of DA Bantay Presyo / PSA price feeds",
         gap="Replace synthetic data with official feeds", status="open"),
    dict(area="Channels", baseline="Web only", target="SMS / Messenger alerts for vendors and store owners",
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
    dict(wp="WP5", name="Anomaly detection, margin control v2, sourcing & simulator", transition="Transition 2",
         start="2026-11", end="2026-11", status="done"),
    dict(wp="WP6", name="Live TOGAF repository & governance checks", transition="Target", start="2026-11",
         end="2026-12", status="done"),
    dict(wp="WP7", name="Official price-feed integration (DA Bantay Presyo)", transition="Future",
         start="2027-01", end="2027-03", status="planned"),
    dict(wp="WP8", name="SMS / Messenger alert channel", transition="Future", start="2027-02", end="2027-04",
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
    ("FR-07", "Flag store items whose margin fell below the minimum (v1 variance module)", "B",
     "analytics.margins", "GET /api/margins", "test_margin_flags"),
    ("FR-08", "Recommend buy-now / wait / hold and a suggested retail price", "B", "analytics.recommend",
     "GET /api/forecast/<c>/<m>", "test_recommendation_rules"),
    ("FR-09", "Let vendors report prices; validate against the model; admin approves", "B",
     "analytics.validate_report", "POST /api/reports", "test_vendor_report_flow"),
    ("FR-10", "Predictive watchlist alerts (when a target price is expected to be hit)", "B",
     "analytics.watchlist", "GET /api/watchlist", "test_watchlist"),
    ("FR-11", "Export price data as CSV", "C-Data", "app.export_csv", "GET /api/export.csv", "test_export_csv"),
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
        names |= set(re.findall(r"def (test_\w+)", f.read_text()))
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
    margin_roles = next((r["roles"] for r in routes if r["path"] == "/api/margins"), [])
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
        ("P2", "Vendors cannot read store margins", "supplier" not in margin_roles,
         f"/api/margins allows {margin_roles}"),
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
        crs.append(dict(id=f"CR-{len(crs) + 1:02d}", source="Vendor reports", priority="medium",
                        title=f"{pending} vendor price report(s) awaiting review",
                        detail="Approve or reject on the Vendor Reports page.", status="open"))
    history = db.rows(
        "SELECT a.at, a.action, a.detail, u.display_name AS user FROM audit_log a "
        "LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 25", db_path=db_path)
    return crs, history


def repository(app, db_path=None):
    st = datastore.get(db_path)
    fc = models.get(db_path)
    tables = ["markets", "commodities", "prices", "events", "users", "store_profile", "store_items",
              "price_reports", "watchlist", "audit_log", "model_cache"]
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
            text = f.read_text()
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
             summary="Business capabilities, the roles that use them, and the vendor-to-store value stream.",
             capabilities=CAPABILITIES, value_stream=VALUE_STREAM),
        dict(key="C-Data", name="Phase C", title="Data Architecture",
             summary="One SQLite repository; prices are loaded into an in-memory (commodity x market x day) cube "
                     "for analytics.",
             entities=[dict(entity=t, rows=counts[t]) for t in tables],
             relationships=["markets 1-* prices", "commodities 1-* prices", "commodities 1-1 store_items",
                            "users 1-* price_reports", "users 1-* watchlist", "users 1-* audit_log",
                            "markets 1-* users (vendor stall)"],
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
    passed = sum(c["passed"] for c in compliance_checks)
    return dict(version=__version__, generated_at=datetime.now().isoformat(timespec="seconds"),
                score=dict(compliance_passed=passed, compliance_total=len(compliance_checks),
                           requirements_verified=sum(r["status"] == "verified" for r in reqs),
                           requirements_total=len(reqs), open_change_requests=len(crs)),
                phases=phases)
