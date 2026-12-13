# TINDA-PRICE Bagsakan (v2)

Wholesale price intelligence for Philippine **bagsakan** markets: daily
prices from six wholesale markets, 30-day forecasts from five backtested
models, hoarding and anomaly alerts, margin control for sari-sari stores,
a landed-cost sourcing optimizer, a scenario simulator, and a live TOGAF
architecture repository built into the app.

Submitted in partial fulfillment of the requirements in System
Integration and Architecture. Method: **TOGAF ADM** for the enterprise
architecture, **RAD** for building the application, **CRISP-DM** for the
models. The previous version (v1) is preserved in [`legacy/`](legacy/).

> **All prices are synthetic.** The market names are real places, so the
> geography behaves sensibly, but every number comes from the generator in
> `data/generate_bagsakan_dataset.py`.

New to the app? [Read the new-user manual](docs/New_User_Manual.md) or [download the two-page PDF](docs/New_User_Manual.pdf).

For step-by-step instructions by feature and role, see the [illustrated user manual](docs/User_Manual.md) or [printable PDF](docs/User_Manual.pdf).

## Quick start

```bash
pip install -r requirements.txt
python app.py
```

Open **http://localhost:5000**. The first start builds `tinda_bagsakan.db`
from the dataset and trains the models (about 10 seconds).

| Username | Password | Role | Sees |
|---|---|---|---|
| `admin` | `admin123` | Admin (market office) | Everything; approves vendor reports, retrains models, manages users, audit trail |
| `owner` | `owner123` | Store Owner | Dashboard, forecasts, alerts, margins, sourcing, simulator, watchlist |
| `vendor` | `vendor123` | Bagsakan Vendor (Balintawak stall) | Price board, commodity pages, submits price reports. Never sees store margins or forecasts |

Every role boundary is enforced server-side; the Architecture page lists
each API route and the roles it allows.

### Server-free demo

```bash
python scripts/build_demo.py
cd dist/demo && python -m http.server 8000     # open http://localhost:8000/standalone.html
```

The build calls every API endpoint as each role and saves the answers to
`bundle.json`; the same front end then runs from that snapshot. Edits stay
in the browser tab.

## The synthetic dataset

`python data/generate_bagsakan_dataset.py` regenerates it, deterministically (fixed seed).

| File | Contents |
|---|---|
| `data/bagsakan_prices.csv` | 157,680 rows: 6 markets × 36 commodities × 730 days (Dec 2024 – Nov 2026). Low / high / average wholesale price, palengke retail price, arrival volume, typhoon signal and name, holiday flag, active events |
| `data/markets.csv` | Balintawak, Divisoria, Pasig Mega Market, Commonwealth, La Trinidad Trading Post, Urdaneta, with coordinates |
| `data/commodities.csv` | Highland and lowland vegetables, spices, fruits, fish, meat and poultry, rice, eggs |
| `data/events.csv` | 15 typhoons and 16 market events (ASF flare-up, onion shortage, rice price ceiling, diesel hike, El Niño, Holy Week, closed fishing season…) |
| `data/planted_anomalies.csv` | 27 hidden ground-truth anomalies (hoarding spikes, oversupply dumps, data-entry errors) used to score the detector |

Each price is built in log space from: long-run drift, a monthly harvest/lean
season profile per commodity, a weekday effect, market-by-category price
offsets (La Trinidad is cheap for highland vegetables, Urdaneta for rice and
bangus), a shared national AR(1) shock, a market-specific AR(1) shock,
region-weighted typhoon supply shocks, and event curves. Volume falls when
supply shocks hit; retail follows wholesale with a lag.

## Features

| Page | What it does |
|---|---|
| **Dashboard** | Bagsakan Price Index (Dec 2024 = 100) with category indices, weekly movers with sparklines, market-vs-national heatmap, 14-day outlook, latest alerts, typhoons and events, daily arrivals |
| **Price Board** | Today's low/high/average/retail per commodity per market, cheapest market highlighted, day and week change, CSV export |
| **Commodities** | Price by market over time, seasonality (best months to buy), wholesale vs retail markup, volatility, typhoon impact measured from the data |
| **Price Alerts** | Robust z-score jumps and cross-market outliers, each with an attributed cause (typhoon, event, holiday, supply swing, or unexplained = possible hoarding). Shows recall and precision against the planted anomalies |
| **Forecast Lab** | History, holdout backtest and 30-day forecast with 80% intervals for each model; Buy now / Wait / Hold recommendation |
| **Margin Control** | v1's variance-flagging module, now fed by live wholesale costs: margin vs floor, suggested price from forecast cost, cheaper-market hint, inline repricing |
| **Smart Sourcing** | Landed cost per market (goods + handling + round-trip transport) for your basket and location, with an order-size slider showing when far markets pay off |
| **Scenario Simulator** | Typhoon signal, diesel price and holiday demand shocks applied to your basket |
| **Watchlist** | Target-price alerts plus the date the forecast expects the target to be hit |
| **Vendor Reports** | Vendors submit prices; each is checked against the model's expected price (consistent / unusual / suspicious) and approved by the admin into the price table |
| **Models** | Leaderboard, accuracy by category, GBM feature importance, CRISP-DM lifecycle, retrain button |
| **Architecture** | Live TOGAF ADM repository (below) |
| **Dataset, Users, Audit Trail, Profile** | Dataset dictionary, account management, every change with who and when |

### Public price page (no account needed)

Open **http://localhost:5000/#prices**, or click "See all of today's prices" under the board on the sign-in page. Anyone can use it, signed in or not: today's wholesale price for every commodity, an estimate of the palengke (retail) price, the change since last week, and the cheapest market, with search (Filipino names like "sibuyas" work), category filters and a per-market view. It reads only `/api/public/prices`, which returns prices and nothing else: no vendor submissions, forecasts, alerts or supply data.

## Models (`tinda/models.py`)

| Model | Description |
|---|---|
| MA | 7-day moving average (from v1) |
| LR | 60-day linear trend (from v1) |
| HW | Damped Holt-Winters on log prices with weekly seasonality; parameters grid-searched per series, vectorised across all 216 series |
| GBM | One global `HistGradientBoostingRegressor` trained on all series: momentum, mean reversion, volatility, typhoon exposure, holidays, calendar, last year's seasonal move, commodity/market/category. Recursive 30-day forecasts |
| ENS | Inverse-MAPE weighted ensemble of each series' 3 best models; backtest weights come from an earlier validation window so its score isn't optimistic |

Evaluation is a 28-day holdout the models never see while fitting. Current
results: GBM is best overall at about 5.0% MAPE, roughly 13% better than a
naive "price stays the same" forecast. GBM loses to naive on fish, which the
system raises as a change request. 80% intervals are calibrated per horizon
from backtest errors (about 80% empirical coverage). The anomaly detector
catches all 27 planted anomalies (100% recall) with about 82% precision.

## TOGAF integration (`tinda/togaf.py`)

The Architecture page is generated from the running system:

- **Preliminary**: five architecture principles, each tied to a live compliance check
- **A Vision**: stakeholders and goals with live KPI values (MAPE, skill, recall, coverage)
- **B Business**: capability map linked to pages and roles; vendor-to-store value stream
- **C Data**: live row counts per table, relationships, 7 data-quality checks
- **C Application**: modules with line counts, every API route with its enforced roles
- **D Technology**: stack versions, database size, training time
- **E Opportunities**: gap analysis from v1 to v2
- **F Migration**: work packages and transition architectures as a timeline
- **G Governance**: 10 compliance checks run on each page load (unguarded routes, vendor access to margins, model SLA, beats naive, interval calibration, model freshness, detector recall, data quality, audit trail, password hashing)
- **H Change management**: change requests raised from evidence (model losing to naive, false alarms, stale models, pending reports) plus the audit-log history
- **Requirements management**: 15 requirements traced to module, interface and the unit test that verifies them

## Project layout

```
app.py                      Flask app and JSON API (31 routes)
tinda/db.py                 SQLite schema and helpers
tinda/seed.py               Loads the dataset, demo accounts and demo store
tinda/auth.py               Roles, password hashing, @require decorator, audit log
tinda/datastore.py          In-memory (commodity × market × day) price cube
tinda/models.py             Forecasting models, backtest, intervals, model cache
tinda/analytics.py          Dashboard, board, alerts, margins, watchlist, report validation
tinda/togaf.py              TOGAF repository and governance checks
static/                     Single-page front end (vanilla JS + Chart.js)
data/                       Dataset generator and generated CSVs
scripts/build_demo.py       Server-free demo build
tests/test_system.py        21 end-to-end tests
legacy/                     TINDA-PRICE v1 (still runs: cd legacy && python app.py)
```

## Tests

```bash
python -m unittest discover -s tests -t .
```

21 tests cover the dataset, every model, the detector's recall, margin
math, the vendor report workflow, watchlist alerts, CSV export, role
boundaries, auditing, password hashing and the TOGAF compliance checks.
The v1 suite still passes from `legacy/`.

## Notes and limits

- Synthetic data only. Wiring a real feed (DA Bantay Presyo / PSA) is the open work package WP7.
- Auth is a classroom-grade model: hashed passwords and server-side role checks, but public demo credentials and a default secret key (set `TINDA_SECRET` to change it).
- Forecasts are guidance, not guarantees; the holdout metrics show how far to trust each one.
