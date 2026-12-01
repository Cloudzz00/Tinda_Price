"""Role-based access control (TOGAF Phase B actors -> enforced in code).

  admin        Market Administrator: full system management - commodities,
               markets, users, dataset uploads, alert rules, model retraining,
               audit trail.
  supplier     Bagsakan Vendor: submits and monitors prices for the market
               they are assigned to, and records arrivals there. Reads the
               public price board; never sees other vendors' drafts.
  store_owner  Market Price Monitor: verifies vendor submissions, monitors
               market data, forecasts, alerts, comparisons and reports.
               The role key stays store_owner so existing accounts keep
               working; only the label changed.
"""
from datetime import datetime
from functools import wraps

from flask import g, has_app_context, jsonify, session
from werkzeug.security import check_password_hash, generate_password_hash

from . import db

ROLES = ("admin", "supplier", "store_owner")
ROLE_LABELS = {"admin": "Market Administrator", "supplier": "Bagsakan Vendor",
               "store_owner": "Market Price Monitor"}


def create_user(username, password, role, display_name="", market_id=None, db_path=None):
    if role not in ROLES:
        raise ValueError(f"Unknown role: {role}")
    return db.execute(
        "INSERT INTO users (username, password_hash, display_name, role, market_id) VALUES (?,?,?,?,?)",
        (username, generate_password_hash(password), display_name or username, role, market_id),
        db_path=db_path)


def get_user(username=None, user_id=None, db_path=None):
    if username is not None:
        return db.one("SELECT * FROM users WHERE username = ?", (username,), db_path=db_path)
    return db.one("SELECT * FROM users WHERE id = ?", (user_id,), db_path=db_path)


def verify(username, password, db_path=None):
    user = get_user(username=username, db_path=db_path)
    if user and check_password_hash(user["password_hash"], password):
        return user
    return None


def public_user(user):
    if not user:
        return None
    return {k: user[k] for k in ("id", "username", "display_name", "role", "market_id")} | {
        "role_label": ROLE_LABELS[user["role"]]}


def load_user():
    uid = session.get("user_id")
    g.user = get_user(user_id=uid) if uid else None


def audit(action, detail="", user_id=None, db_path=None):
    if user_id is None and has_app_context() and g.get("user"):
        user_id = g.user["id"]
    db.execute("INSERT INTO audit_log (at, user_id, action, detail) VALUES (?,?,?,?)",
               (datetime.now().isoformat(timespec="seconds"), user_id, action, detail), db_path=db_path)


def require(*roles):
    """Decorator for API views. With no roles: any logged-in user.
    The allowed roles are stored on the view so the TOGAF governance
    checks can audit every route's access policy at runtime."""
    def decorator(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            if g.get("user") is None:
                return jsonify(error="Login required"), 401
            if roles and g.user["role"] not in roles:
                return jsonify(error="You don't have permission to do that."), 403
            return view(*args, **kwargs)
        wrapped.allowed_roles = roles or ROLES
        return wrapped
    return decorator
