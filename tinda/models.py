"""Price forecasting models (CRISP-DM Modeling + Evaluation phases).

Five models are trained for every commodity x market series:

  MA        7-day moving average            (legacy TINDA-PRICE v1 model)
  LR        60-day linear-regression trend  (legacy TINDA-PRICE v1 model)
  HW        Holt-Winters exponential smoothing on log prices: damped
            additive trend + weekly seasonality, parameters chosen per
            series by grid search (vectorised across all series)
  GBM       one *global* gradient-boosted tree model (scikit-learn
            HistGradientBoostingRegressor) trained on every series at
            once. It predicts the next day's log-return from momentum,
            mean-reversion, volatility, typhoon exposure, holidays,
            calendar position, last year's seasonal move at the same
            time of year, and commodity / market / category identity;
            multi-day forecasts are produced recursively.
  ENS       inverse-MAPE weighted ensemble of the three best models for
            that series (weights for the backtest are chosen on an earlier,
            separate validation window so its score isn't optimistic)

Evaluation is an honest holdout backtest: every model is refit on data
up to 28 days before the latest date and scored on those unseen 28
days (MAE, MAPE, RMSE, skill vs. a naive "price stays the same"
forecast). 80% prediction intervals are calibrated from the backtest's
error distribution per horizon, and their empirical coverage reported.
The models are then refit on all data to produce the 30-day forecast.
"""
from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.inspection import permutation_importance

from . import db, datastore

HORIZON = 30
BACKTEST_DAYS = 28
Z80 = 1.2816
MODEL_NAMES = ["MA", "LR", "HW", "GBM", "ENS"]
MODEL_LABELS = {
    "MA": "Moving Average (7-day)",
    "LR": "Linear Trend (60-day)",
    "HW": "Holt-Winters (damped, weekly)",
    "GBM": "Global Gradient Boosting",
    "ENS": "Weighted Ensemble",
    "NAIVE": "Naive (no change)",
}
CACHE_KEY = "forecasts:v2"

# Known PH non-working holidays beyond the dataset, used as a GBM input for future days
FUTURE_HOLIDAYS = {"12-08", "12-24", "12-25", "12-30", "12-31", "01-01"}


# --------------------------------------------------------------------------- classic models
def ma_forecast(Y: np.ndarray, h: int, window: int = 7) -> np.ndarray:
    """Y: (S, T) prices -> (S, h) flat forecast at the trailing mean."""
    return np.repeat(Y[:, -window:].mean(axis=1, keepdims=True), h, axis=1)


def lr_forecast(Y: np.ndarray, h: int, lookback: int = 60) -> np.ndarray:
    y = Y[:, -lookback:]
    n = y.shape[1]
    x = np.arange(n)
    xm = x.mean()
    ym = y.mean(axis=1, keepdims=True)
    slope = ((x - xm) * (y - ym)).sum(axis=1, keepdims=True) / ((x - xm) ** 2).sum()
    intercept = ym - slope * xm
    fx = np.arange(n, n + h)
    return np.maximum(intercept + slope * fx, 0.01)


def hw_forecast(Y: np.ndarray, h: int, m: int = 7, fit_days: int = 365):
    """Vectorised damped Holt-Winters on log prices. Returns (forecast (S,h), chosen params)."""
    L = np.log(Y[:, -fit_days:])
    S, n = L.shape
    grid = [(a, b, g, p) for a in (0.1, 0.3, 0.5, 0.8) for b in (0.01, 0.05)
            for g in (0.05, 0.2) for p in (0.85, 0.95)]
    best_sse = np.full(S, np.inf)
    best_fc = np.zeros((S, h))
    best_par = np.zeros((S, 4))
    for (a, b, g, p) in grid:
        level = L[:, :m].mean(axis=1)
        trend = (L[:, m:2 * m].mean(axis=1) - level) / m
        season = L[:, :m] - level[:, None]
        sse = np.zeros(S)
        for t in range(m, n):
            k = t % m
            s = season[:, k]
            pred = level + p * trend + s
            err = L[:, t] - pred
            if t >= 2 * m:
                sse += err ** 2
            new_level = a * (L[:, t] - s) + (1 - a) * (level + p * trend)
            trend = b * (new_level - level) + (1 - b) * p * trend
            season[:, k] = g * (L[:, t] - new_level) + (1 - g) * s
            level = new_level
        damp = np.cumsum(p ** np.arange(1, h + 1))
        fc = level[:, None] + damp[None, :] * trend[:, None] + \
            season[:, [(n + i) % m for i in range(h)]]
        better = sse < best_sse
        best_sse[better] = sse[better]
        best_fc[better] = fc[better]
        best_par[better] = (a, b, g, p)
    return np.exp(best_fc), best_par


# --------------------------------------------------------------------------- global GBM
FEATURES = ["ret_1d", "ret_2d", "ret_7d", "ret_28d", "dev_7d", "dev_28d", "vol_14d",
            "typhoon_14d", "days_since_typhoon", "holiday", "weekday", "doy_sin", "doy_cos",
            "doy_sin2", "doy_cos2", "lastyear_next7", "lastyear_next28", "commodity", "market",
            "category"]
CATEGORICAL = [FEATURES.index(f) for f in ("weekday", "commodity", "market", "category")]
MIN_T = 400  # needs ~13 months of history for the last-year features


class GlobalGBM:
    def __init__(self, store: datastore.Store):
        self.store = store
        C, M = len(store.commodities), len(store.markets)
        self.C, self.M = C, M
        cats = sorted({c["category"] for c in store.commodities})
        self.series_c = np.repeat(np.arange(C), M)
        self.series_m = np.tile(np.arange(M), C)
        self.series_cat = np.array([cats.index(store.commodities[c]["category"]) for c in self.series_c])
        self.model = None
        self.n_train_rows = 0

    # calendar inputs can be computed for any day index, including future ones
    def _calendar(self, t):
        d = date.fromisoformat(self.store.dates[0]) + timedelta(days=int(t))
        doy = d.timetuple().tm_yday / 365.25 * 2 * np.pi
        if t < self.store.T:
            hol = float(self.store.holiday[t])
        else:
            hol = float(d.strftime("%m-%d") in FUTURE_HOLIDAYS)
        return d.weekday(), np.sin(doy), np.cos(doy), np.sin(2 * doy), np.cos(2 * doy), hol

    def _typhoon(self, t):
        """(S,) recent typhoon exposure and days since last signal, using data before t only."""
        T = self.store.T
        lo, hi = max(0, t - 14), min(t, T)
        if hi <= lo:
            recent = np.zeros(self.M)
        else:
            recent = self.store.typhoon[:, lo:hi].max(axis=1)
        since = np.full(self.M, 60.0)
        hist = self.store.typhoon[:, max(0, min(t, T) - 60):min(t, T)]
        for mi in range(self.M):
            idx = np.nonzero(hist[mi])[0]
            if len(idx):
                since[mi] = hist.shape[1] - idx[-1] + max(0, t - T)
        since = np.minimum(since, 60)
        return recent[self.series_m], since[self.series_m]

    def features(self, L: np.ndarray, t: int) -> np.ndarray:
        """Feature matrix (S, F) for predicting day t from L[:, :t] (log prices)."""
        p1 = L[:, t - 1]
        win7, win28 = L[:, t - 7:t], L[:, t - 28:t]
        rets = np.diff(L[:, t - 15:t], axis=1)
        typh, since = self._typhoon(t)
        wd, s1, c1, s2, c2, hol = self._calendar(t)
        S = L.shape[0]
        ly = t - 364
        X = np.column_stack([
            p1 - L[:, t - 2], L[:, t - 2] - L[:, t - 3], p1 - L[:, t - 8], p1 - L[:, t - 29],
            p1 - win7.mean(axis=1), p1 - win28.mean(axis=1), rets.std(axis=1),
            typh, since, np.full(S, hol), np.full(S, wd), np.full(S, s1), np.full(S, c1),
            np.full(S, s2), np.full(S, c2),
            L[:, ly + 6] - L[:, ly - 1], L[:, ly + 27] - L[:, ly - 1],
            self.series_c, self.series_m, self.series_cat,
        ])
        return X

    def fit(self, L: np.ndarray, end: int):
        Xs, ys = [], []
        for t in range(MIN_T, end):
            Xs.append(self.features(L, t))
            ys.append(L[:, t] - L[:, t - 1])
        X, y = np.vstack(Xs), np.concatenate(ys)
        self.model = HistGradientBoostingRegressor(
            max_iter=250, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=40,
            l2_regularization=1.0, categorical_features=CATEGORICAL, random_state=7)
        self.model.fit(X, y)
        self.n_train_rows = len(y)
        return self

    def forecast(self, L: np.ndarray, end: int, h: int) -> np.ndarray:
        """Recursive h-step forecast starting after day end-1. Returns prices (S, h)."""
        work = np.concatenate([L[:, :end], np.zeros((L.shape[0], h))], axis=1)
        for k in range(h):
            t = end + k
            r = self.model.predict(self.features(work, t))
            work[:, t] = work[:, t - 1] + np.clip(r, -0.15, 0.15)
        return np.exp(work[:, end:end + h])


# --------------------------------------------------------------------------- training pipeline
def _metrics(pred, actual):
    err = pred - actual
    return dict(mae=np.abs(err).mean(axis=1), rmse=np.sqrt((err ** 2).mean(axis=1)),
                mape=(np.abs(err) / actual).mean(axis=1) * 100)


def _ensemble_weights(mape_mat):
    """Inverse-MAPE weights over each row's 3 most accurate base models."""
    weights = np.zeros_like(mape_mat)
    top3 = np.argsort(mape_mat, axis=1)[:, :3]
    for s in range(mape_mat.shape[0]):
        inv = 1 / np.maximum(mape_mat[s, top3[s]], 1e-6)
        weights[s, top3[s]] = inv / inv.sum()
    return weights


def _run_models(Y, L, end, h, gbm):
    hw, params = hw_forecast(Y[:, :end], h)
    return {"MA": ma_forecast(Y[:, :end], h), "LR": lr_forecast(Y[:, :end], h), "HW": hw,
            "GBM": gbm.forecast(L, end, h)}, params


def train(db_path=None, progress=print):
    t0 = time.time()
    store = datastore.get(db_path)
    C, M, T = store.avg.shape
    Y = store.avg.reshape(C * M, T)
    L = np.log(Y)
    S = Y.shape[0]
    cut = T - BACKTEST_DAYS

    # --- backtest: fit on data before the cutoff, score on the 28 unseen days
    progress(f"[models] backtest: fitting on {cut} days, scoring {BACKTEST_DAYS} held-out days...")
    gbm_bt = GlobalGBM(store).fit(L, cut)
    bt, _ = _run_models(Y, L, cut, BACKTEST_DAYS, gbm_bt)
    actual = Y[:, cut:]
    naive = np.repeat(Y[:, cut - 1:cut], BACKTEST_DAYS, axis=1)
    m = {k: _metrics(v, actual) for k, v in bt.items()}
    m_naive = _metrics(naive, actual)

    # ensemble = inverse-MAPE weights over each series' 3 best base models. For the backtest the
    # weights come from an *earlier* validation window, so the ensemble's test score stays honest.
    base = ["MA", "LR", "HW", "GBM"]
    val = cut - BACKTEST_DAYS
    progress(f"[models] ensemble weights from validation window ending {store.dates[val]}...")
    gbm_val = GlobalGBM(store).fit(L, val)
    vf, _ = _run_models(Y, L, val, BACKTEST_DAYS, gbm_val)
    val_mape = np.column_stack([_metrics(vf[k], Y[:, val:cut])["mape"] for k in base])
    w_bt = _ensemble_weights(val_mape)
    bt["ENS"] = sum(w_bt[:, i:i + 1] * bt[k] for i, k in enumerate(base))
    m["ENS"] = _metrics(bt["ENS"], actual)
    # deployed weights use the most recent (test-window) accuracy
    weights = _ensemble_weights(np.column_stack([m[k]["mape"] for k in base]))

    # per-horizon interval calibration: log-error spread relative to each series' daily volatility
    vol = np.diff(L[:, cut - 91:cut], axis=1).std(axis=1) + 1e-6
    ratio = {}
    coverage = {}
    for k in MODEL_NAMES:
        e = (np.log(bt[k]) - np.log(actual)) / vol[:, None]
        r = np.sqrt((e ** 2).mean(axis=0))  # (h,)
        r = np.maximum.accumulate(r)        # intervals never narrow with horizon
        ratio[k] = np.concatenate([r, np.full(HORIZON - BACKTEST_DAYS, r[-1])]) if HORIZON > BACKTEST_DAYS else r
        half = Z80 * vol[:, None] * r[None, :]
        inside = np.abs(np.log(bt[k]) - np.log(actual)) <= half
        coverage[k] = inside.mean(axis=1) * 100

    # permutation importance on the held-out days (one-step-ahead features)
    progress("[models] permutation feature importance...")
    Xv = np.vstack([gbm_bt.features(L, t) for t in range(cut, T)])
    yv = np.concatenate([L[:, t] - L[:, t - 1] for t in range(cut, T)])
    imp = permutation_importance(gbm_bt.model, Xv, yv, n_repeats=3, random_state=0,
                                 scoring="neg_mean_absolute_error")
    importances = sorted(zip(FEATURES, imp.importances_mean.tolist()), key=lambda x: -x[1])

    # --- final fit on all data and 30-day forecast
    progress(f"[models] final fit on all {T} days, forecasting {HORIZON} days ahead...")
    gbm = GlobalGBM(store).fit(L, T)
    fc, hw_params = _run_models(Y, L, T, HORIZON, gbm)
    fc["ENS"] = sum(weights[:, i:i + 1] * fc[k] for i, k in enumerate(base))
    vol_now = np.diff(L[:, T - 91:T], axis=1).std(axis=1) + 1e-6

    series = {}
    for s in range(S):
        c, mk = divmod(s, M)
        key = f"{store.commodities[c]['id']}-{store.markets[mk]['id']}"
        models = {}
        for k in MODEL_NAMES:
            half = Z80 * vol_now[s] * ratio[k][:HORIZON]
            f = fc[k][s]
            models[k] = dict(
                forecast=np.round(f, 2).tolist(),
                lower=np.round(f * np.exp(-half), 2).tolist(),
                upper=np.round(f * np.exp(half), 2).tolist(),
                backtest=np.round(bt[k][s], 2).tolist(),
                mape=round(float(m[k]["mape"][s]), 2), mae=round(float(m[k]["mae"][s]), 2),
                rmse=round(float(m[k]["rmse"][s]), 2), coverage=round(float(coverage[k][s]), 1))
        best = min(MODEL_NAMES, key=lambda k: models[k]["mape"])
        series[key] = dict(models=models, best=best, naive_mape=round(float(m_naive["mape"][s]), 2),
                           weights={k: round(float(weights[s, i]), 3) for i, k in enumerate(base)},
                           hw_params=dict(zip(["alpha", "beta", "gamma", "phi"], hw_params[s].tolist())))

    leaderboard = []
    for k in MODEL_NAMES:
        mape = m[k]["mape"]
        leaderboard.append(dict(
            model=k, label=MODEL_LABELS[k], mape=round(float(mape.mean()), 2),
            median_mape=round(float(np.median(mape)), 2), mae=round(float(m[k]["mae"].mean()), 2),
            rmse=round(float(m[k]["rmse"].mean()), 2), coverage=round(float(coverage[k].mean()), 1),
            skill=round(float((1 - mape.mean() / m_naive["mape"].mean()) * 100), 1),
            wins=sum(1 for v in series.values() if v["best"] == k)))
    leaderboard.append(dict(model="NAIVE", label=MODEL_LABELS["NAIVE"],
                            mape=round(float(m_naive["mape"].mean()), 2),
                            median_mape=round(float(np.median(m_naive["mape"])), 2),
                            mae=round(float(m_naive["mae"].mean()), 2), rmse=round(float(m_naive["rmse"].mean()), 2),
                            coverage=None, skill=0.0, wins=None))

    cats = sorted({c["category"] for c in store.commodities})
    by_category = []
    for cat in cats:
        idx = [s for s in range(S) if store.commodities[s // M]["category"] == cat]
        by_category.append(dict(category=cat, **{k: round(float(m[k]["mape"][idx].mean()), 2)
                                                 for k in MODEL_NAMES},
                                NAIVE=round(float(m_naive["mape"][idx].mean()), 2)))

    payload = dict(
        trained_at=datetime.now().isoformat(timespec="seconds"),
        train_seconds=round(time.time() - t0, 1), as_of=store.as_of, horizon=HORIZON,
        backtest_days=BACKTEST_DAYS, backtest_dates=store.dates[cut:],
        forecast_dates=[(date.fromisoformat(store.as_of) + timedelta(days=i + 1)).isoformat()
                        for i in range(HORIZON)],
        n_series=S, n_observations=int(C * M * T), leaderboard=leaderboard, by_category=by_category,
        feature_importance=[dict(feature=f, importance=round(v, 6)) for f, v in importances],
        gbm=dict(n_train_rows=gbm.n_train_rows, n_features=len(FEATURES),
                 n_iter=int(gbm.model.n_iter_), params=dict(learning_rate=0.05, max_leaf_nodes=31,
                                                            min_samples_leaf=40, l2_regularization=1.0)),
        series=series)
    db.execute("INSERT OR REPLACE INTO model_cache (key, created_at, payload) VALUES (?,?,?)",
               (CACHE_KEY, payload["trained_at"], json.dumps(payload)), db_path=db_path)
    _mem.pop(str(db_path), None)
    progress(f"[models] done in {payload['train_seconds']}s "
             f"(best avg MAPE: {min(l['mape'] for l in leaderboard):.2f}%)")
    return payload


_mem = {}


def get(db_path=None, train_if_missing=True):
    key = str(db_path)
    if key in _mem:
        return _mem[key]
    row = db.one("SELECT payload FROM model_cache WHERE key = ?", (CACHE_KEY,), db_path=db_path)
    if row:
        payload = json.loads(row["payload"])
        # a market or commodity that joined the analytics universe after training has no forecast yet
        st = datastore.get(db_path)
        need = {f"{c['id']}-{m['id']}" for c in st.commodities for m in st.markets}
        if train_if_missing and not need <= payload["series"].keys():
            payload = train(db_path)
    elif train_if_missing:
        payload = train(db_path)
    else:
        return None
    _mem[key] = payload
    return payload


def series_forecast(commodity_id, market_id, db_path=None):
    return get(db_path)["series"].get(f"{commodity_id}-{market_id}")


def series_table(payload=None, db_path=None):
    """One row per commodity x market for the Models page: best model and its holdout accuracy."""
    p = payload or get(db_path)
    st = datastore.get(db_path)
    rows = []
    for c in st.commodities:
        for m in st.markets:
            s = p["series"].get(f"{c['id']}-{m['id']}")
            if not s:
                continue
            b = s["models"][s["best"]]
            rows.append(dict(commodity_id=c["id"], commodity=c["name"], category=c["category"], market_id=m["id"],
                             market=m["code"], model=s["best"], label=MODEL_LABELS[s["best"]],
                             mae=round(float(b["mae"]), 2), rmse=round(float(b["rmse"]), 2),
                             mape=round(float(b["mape"]), 2), coverage=round(float(b["coverage"]), 1),
                             trained_at=p["trained_at"], as_of=p["as_of"],
                             status="current" if p["as_of"] == st.as_of else "stale"))
    return rows


def training_history(db_path=None):
    """Training runs: the model in use, then every retraining recorded in the audit trail."""
    p = get(db_path)
    runs = [dict(at=p["trained_at"], by="system", seconds=p["train_seconds"], data_as_of=p["as_of"],
                 series=p["n_series"], best=min((l for l in p["leaderboard"] if l["model"] != "NAIVE"),
                                                key=lambda l: l["mape"])["label"], current=True)]
    for r in db.rows("SELECT a.at, a.detail, u.display_name AS by FROM audit_log a "
                     "LEFT JOIN users u ON u.id = a.user_id WHERE a.action = 'model.retrain' ORDER BY a.id DESC",
                     db_path=db_path):
        runs.append(dict(at=r["at"], by=r["by"] or "system", seconds=None, data_as_of=None, series=None,
                         best=None, current=False, detail=r["detail"]))
    return runs

