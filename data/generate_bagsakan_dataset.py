"""Synthetic Bagsakan Market Price Dataset generator.

Produces a realistic -- but entirely SYNTHETIC -- daily wholesale price
dataset for Philippine "bagsakan" (wholesale drop-off) markets, used to
train and demonstrate the TINDA-PRICE Bagsakan system.

Nothing here is an official price. The market names are real places so
the geography (distance, region, which market sits near which farms)
behaves sensibly, but every number is simulated from the components
below and the output is labelled synthetic throughout.

Price model (per commodity c, market m, day t), in log space:

    log p = log base_c
          + drift_c * years(t)                      long-run inflation / policy drift
          + season_c(day_of_year)                   harvest / lean-season cycle
          + weekday_effect(t)                       Monday arrivals, Sunday lull
          + market_factor(m, category_c)            e.g. La Trinidad is cheap for highland veg
          + national_shock_c(t)                     AR(1), shared by all markets
          + local_shock_cm(t)                       AR(1), market-specific noise
          + typhoon_impact_cm(t)                    supply disruption, region-weighted
          + event_impact_cm(t)                      ASF, onion shortage, fuel hike, Holy Week...

Each row also carries the low/high quoted range, an estimated palengke
(retail) price that follows wholesale with a lag, the supply volume that
arrived that day (which falls when prices spike), and the typhoon signal
/ holiday / event flags so models can learn from them.

Planted anomalies: a known set of abnormal episodes (suspected hoarding
spikes, oversupply price dumps, data-entry errors) is injected at single
markets and written to planted_anomalies.csv as ground truth -- the
`event` column does NOT reveal them -- so the system's anomaly detector
can be scored for recall and precision instead of just eyeballed.

Run:  python data/generate_bagsakan_dataset.py
Writes: data/markets.csv, data/commodities.csv, data/events.csv,
        data/planted_anomalies.csv, data/bagsakan_prices.csv
"""
from __future__ import annotations

import csv
import math
from datetime import date, timedelta
from pathlib import Path

import numpy as np

OUT_DIR = Path(__file__).resolve().parent
SEED = 20261201
START = date(2024, 12, 1)
END = date(2026, 11, 30)

# --------------------------------------------------------------------------
# Markets: code, name, city, region, lat, lon, specialty notes
# category factors: % price offset vs. the Metro Manila norm
# --------------------------------------------------------------------------
MARKETS = [
    dict(code="BLT", name="Balintawak (Cloverleaf) Market", city="Quezon City", region="Metro Manila",
         lat=14.6574, lon=121.0006, size=1.30,
         note="Largest vegetable bagsakan in Metro Manila; first stop for trucks from Benguet and Nueva Ecija.",
         factors={"Highland Vegetables": -4, "Lowland Vegetables": -3, "Spices": -2}),
    dict(code="DIV", name="Divisoria Market", city="Manila", region="Metro Manila",
         lat=14.6036, lon=120.9739, size=1.20,
         note="Dense wholesale district; strong in spices, fruits and dry goods.",
         factors={"Spices": -4, "Fruits": -3, "Rice & Grains": -1}),
    dict(code="PMM", name="Pasig Mega Market", city="Pasig", region="Metro Manila",
         lat=14.5636, lon=121.0794, size=1.00,
         note="Eastern Metro Manila hub; good fish and meat sections.",
         factors={"Fish & Seafood": -2, "Meat & Poultry": -1}),
    dict(code="CMW", name="Commonwealth Market", city="Quezon City", region="Metro Manila",
         lat=14.7002, lon=121.0882, size=0.80,
         note="Neighbourhood bagsakan serving northern Quezon City; slightly pricier, smaller lots.",
         factors={"Highland Vegetables": 2, "Fish & Seafood": 2}),
    dict(code="LTP", name="La Trinidad Trading Post", city="La Trinidad, Benguet", region="Cordillera (CAR)",
         lat=16.4554, lon=120.5876, size=1.10,
         note="Farm-gate trading post for highland vegetables; cheapest source, far from Manila.",
         factors={"Highland Vegetables": -20, "Lowland Vegetables": 4, "Fish & Seafood": 10,
                  "Fruits": 2, "Meat & Poultry": 3}),
    dict(code="URD", name="Urdaneta City Bagsakan", city="Urdaneta, Pangasinan", region="Ilocos",
         lat=15.9761, lon=120.5711, size=0.90,
         note="Pangasinan hub; strong in lowland vegetables, rice, bangus and mango.",
         factors={"Lowland Vegetables": -9, "Rice & Grains": -6, "Fish & Seafood": -5,
                  "Fruits": -6, "Spices": -3, "Highland Vegetables": -6}),
]

# --------------------------------------------------------------------------
# Commodities: code, name, category, unit, base wholesale price (PHP, Dec 2024),
# season profile, daily volatility, typhoon sensitivity, annual drift, retail markup,
# base daily volume per market (kg)
# --------------------------------------------------------------------------
C = lambda code, name, cat, unit, base, season, vol, typh, drift, markup, volume: dict(  # noqa: E731
    code=code, name=name, category=cat, unit=unit, base=base, season=season, vol=vol,
    typhoon=typh, drift=drift, markup=markup, volume=volume)

COMMODITIES = [
    C("CAB", "Cabbage (Scorpio)", "Highland Vegetables", "kg", 58, "highland", 0.016, 1.0, 0.04, 0.38, 9000),
    C("CAR", "Carrots", "Highland Vegetables", "kg", 72, "highland", 0.015, 0.9, 0.04, 0.36, 6500),
    C("POT", "Potato (Granola)", "Highland Vegetables", "kg", 78, "highland", 0.010, 0.7, 0.05, 0.32, 7000),
    C("BBN", "Baguio Beans", "Highland Vegetables", "kg", 92, "highland", 0.020, 1.1, 0.04, 0.40, 3000),
    C("SAY", "Sayote (Chayote)", "Highland Vegetables", "kg", 34, "highland", 0.014, 0.9, 0.03, 0.42, 5000),
    C("BPP", "Bell Pepper (Green)", "Highland Vegetables", "kg", 175, "highland", 0.022, 1.1, 0.05, 0.38, 1500),
    C("PBG", "Pechay Baguio (Wombok)", "Highland Vegetables", "kg", 64, "highland", 0.018, 1.0, 0.04, 0.40, 3500),

    C("TOM", "Tomato", "Lowland Vegetables", "kg", 56, "tomato", 0.024, 1.0, 0.04, 0.40, 6000),
    C("EGP", "Eggplant (Talong)", "Lowland Vegetables", "kg", 66, "lowland", 0.016, 0.8, 0.04, 0.38, 4500),
    C("AMP", "Ampalaya (Bitter Gourd)", "Lowland Vegetables", "kg", 82, "lowland", 0.016, 0.8, 0.04, 0.38, 3000),
    C("SQH", "Squash (Kalabasa)", "Lowland Vegetables", "kg", 36, "lowland", 0.010, 0.6, 0.03, 0.40, 5500),
    C("STW", "String Beans (Sitaw)", "Lowland Vegetables", "kg", 72, "lowland", 0.018, 0.9, 0.04, 0.38, 3200),
    C("OKR", "Okra", "Lowland Vegetables", "kg", 60, "lowland", 0.017, 0.7, 0.04, 0.40, 2200),

    C("RON", "Red Onion (Local)", "Spices", "kg", 138, "onion", 0.016, 0.5, 0.05, 0.30, 5000),
    C("WON", "White Onion (Imported)", "Spices", "kg", 118, "onion_import", 0.010, 0.2, 0.03, 0.30, 3000),
    C("GNT", "Garlic (Native)", "Spices", "kg", 225, "garlic", 0.009, 0.3, 0.04, 0.28, 1200),
    C("GIM", "Garlic (Imported)", "Spices", "kg", 128, "garlic_import", 0.007, 0.1, 0.03, 0.30, 3500),
    C("GIN", "Ginger (Luya)", "Spices", "kg", 150, "lowland", 0.014, 0.6, 0.04, 0.33, 1800),
    C("CHL", "Chili (Siling Labuyo)", "Spices", "kg", 310, "chili", 0.030, 1.3, 0.06, 0.35, 500),

    C("CLM", "Calamansi", "Fruits", "kg", 72, "calamansi", 0.015, 0.6, 0.04, 0.38, 2500),
    C("BLK", "Banana (Lakatan)", "Fruits", "kg", 76, "banana", 0.008, 0.5, 0.04, 0.32, 4500),
    C("MNG", "Mango (Carabao)", "Fruits", "kg", 135, "mango", 0.014, 0.6, 0.05, 0.35, 3000),
    C("PAP", "Papaya", "Fruits", "kg", 42, "banana", 0.010, 0.6, 0.03, 0.40, 2800),

    C("BGS", "Bangus (Milkfish)", "Fish & Seafood", "kg", 172, "fish", 0.008, 0.5, 0.04, 0.24, 5000),
    C("TLP", "Tilapia", "Fish & Seafood", "kg", 122, "fish", 0.008, 0.4, 0.04, 0.25, 4500),
    C("GLG", "Galunggong (Round Scad)", "Fish & Seafood", "kg", 205, "galunggong", 0.012, 0.7, 0.06, 0.25, 3500),
    C("SHR", "Shrimp (Suahe)", "Fish & Seafood", "kg", 385, "fish", 0.012, 0.6, 0.05, 0.25, 900),
    C("SQD", "Squid (Pusit)", "Fish & Seafood", "kg", 305, "fish", 0.011, 0.6, 0.05, 0.25, 1000),

    C("PKS", "Pork Kasim (Shoulder)", "Meat & Poultry", "kg", 298, "meat", 0.004, 0.1, 0.05, 0.18, 4000),
    C("PKL", "Pork Liempo (Belly)", "Meat & Poultry", "kg", 342, "meat", 0.004, 0.1, 0.05, 0.18, 3500),
    C("CHK", "Whole Chicken (Dressed)", "Meat & Poultry", "kg", 182, "poultry", 0.005, 0.15, 0.04, 0.20, 6000),
    C("BEF", "Beef Brisket", "Meat & Poultry", "kg", 405, "meat", 0.003, 0.05, 0.04, 0.18, 1200),

    C("RRG", "Rice (Regular Milled)", "Rice & Grains", "kg", 42, "rice", 0.0025, 0.3, 0.00, 0.10, 15000),
    C("RWM", "Rice (Well-Milled)", "Rice & Grains", "kg", 47, "rice", 0.0025, 0.3, 0.00, 0.10, 12000),
    C("RPR", "Rice (Premium)", "Rice & Grains", "kg", 54, "rice", 0.0020, 0.25, 0.01, 0.10, 7000),

    C("EGM", "Eggs (Medium, tray of 30)", "Eggs", "tray", 214, "eggs", 0.004, 0.15, 0.04, 0.12, 900),
]

# Monthly seasonal profiles (% deviation from the annual norm, Jan..Dec)
SEASON_PROFILES = {
    "highland":      [-5, -10, -12, -8, -2, 5, 12, 18, 20, 15, 5, 0],
    "lowland":       [-8, -15, -15, -10, -2, 6, 12, 15, 14, 10, 3, 0],
    "tomato":        [-20, -30, -25, -10, 5, 15, 25, 30, 25, 15, 0, -10],
    "onion":         [15, -5, -25, -30, -20, -10, 0, 8, 15, 22, 28, 30],
    "onion_import":  [5, 0, -5, -8, -6, -3, 0, 2, 4, 6, 8, 8],
    "garlic":        [6, 2, -10, -14, -10, -5, 0, 3, 6, 8, 10, 10],
    "garlic_import": [2, 1, -2, -3, -3, -2, 0, 1, 2, 2, 3, 3],
    "chili":         [-10, -20, -25, -15, 0, 15, 30, 40, 35, 20, 5, -5],
    "calamansi":     [10, 15, 20, 15, 5, -5, -10, -20, -20, -10, 0, 5],
    "banana":        [3, 2, 0, -2, -3, -2, 0, 2, 3, 2, 1, 3],
    "mango":         [10, 0, -15, -30, -30, -10, 10, 20, 25, 25, 20, 15],
    "fish":          [5, 3, 10, 12, 0, 0, 5, 8, 5, 0, 5, 10],
    "galunggong":    [12, 8, 6, 4, -4, -6, 0, 4, 2, -2, 8, 14],
    "meat":          [3, -2, -3, -2, -1, 0, 0, 0, 1, 2, 5, 10],
    "poultry":       [2, -1, -2, -1, 1, 0, 0, 0, 0, 1, 3, 6],
    "rice":          [-2, -1, -2, -1, 1, 3, 5, 6, 4, -2, -4, -3],
    "eggs":          [2, 0, 2, 4, 4, 1, -1, -2, -2, 0, 2, 5],
}

# --------------------------------------------------------------------------
# Typhoons: (name, landfall date, PAGASA wind signal 1-5, affected regions)
# Names are drawn from local naming conventions; tracks are invented.
# --------------------------------------------------------------------------
TYPHOONS = [
    ("Crising", date(2025, 7, 17), 2, ["Ilocos", "Cordillera (CAR)"]),
    ("Emong", date(2025, 7, 24), 3, ["Ilocos", "Cordillera (CAR)", "Metro Manila"]),
    ("Isang", date(2025, 8, 22), 2, ["Metro Manila", "Ilocos"]),
    ("Mirasol", date(2025, 9, 16), 2, ["Cordillera (CAR)"]),
    ("Nando", date(2025, 9, 22), 5, ["Ilocos", "Cordillera (CAR)"]),
    ("Opong", date(2025, 9, 26), 3, ["Metro Manila"]),
    ("Tino", date(2025, 11, 4), 4, ["Metro Manila"]),
    ("Uwan", date(2025, 11, 9), 5, ["Cordillera (CAR)", "Ilocos", "Metro Manila"]),
    ("Caloy", date(2026, 6, 28), 2, ["Metro Manila"]),
    ("Ester", date(2026, 7, 21), 3, ["Ilocos", "Cordillera (CAR)"]),
    ("Gardo", date(2026, 8, 13), 2, ["Cordillera (CAR)", "Ilocos"]),
    ("Inday", date(2026, 9, 3), 4, ["Ilocos", "Cordillera (CAR)", "Metro Manila"]),
    ("Kiyapo", date(2026, 9, 29), 3, ["Metro Manila"]),
    ("Maymay", date(2026, 10, 20), 4, ["Cordillera (CAR)", "Ilocos"]),
    ("Obet", date(2026, 11, 12), 2, ["Metro Manila"]),
]

# --------------------------------------------------------------------------
# Market events: (name, type, start, end, peak % impact, commodity codes or categories)
# Shape: ramps up over the first third, holds, decays to `tail` of the peak.
# --------------------------------------------------------------------------
EVENTS = [
    ("Christmas season demand", "holiday", date(2024, 12, 10), date(2024, 12, 31), 8,
     ["Meat & Poultry", "Fruits", "EGM"]),
    ("Rice price ceiling (MSRP) implementation", "policy", date(2025, 1, 20), date(2025, 3, 31), -9,
     ["Rice & Grains"]),
    ("Holy Week (fish demand)", "holiday", date(2025, 4, 6), date(2025, 4, 20), 9, ["Fish & Seafood"]),
    ("Holy Week (meat demand lull)", "holiday", date(2025, 4, 13), date(2025, 4, 20), -4, ["Meat & Poultry"]),
    ("African Swine Fever flare-up (Central Luzon)", "disease", date(2025, 8, 10), date(2025, 11, 20), 14,
     ["PKS", "PKL"]),
    ("Closed fishing season (galunggong)", "policy", date(2025, 11, 1), date(2026, 1, 31), 10, ["GLG"]),
    ("Local onion supply shortage", "supply", date(2025, 11, 15), date(2026, 1, 15), 38, ["RON"]),
    ("Christmas season demand", "holiday", date(2025, 12, 10), date(2025, 12, 31), 8,
     ["Meat & Poultry", "Fruits", "EGM"]),
    ("Diesel price hike (transport cost pass-through)", "fuel", date(2026, 3, 10), date(2026, 6, 30), 4,
     ["*"]),
    ("Holy Week (fish demand)", "holiday", date(2026, 3, 22), date(2026, 4, 5), 9, ["Fish & Seafood"]),
    ("Holy Week (meat demand lull)", "holiday", date(2026, 3, 29), date(2026, 4, 5), -4, ["Meat & Poultry"]),
    ("El Nino dry spell", "weather", date(2026, 3, 1), date(2026, 5, 31), 11,
     ["Lowland Vegetables", "Highland Vegetables", "CHL", "GIN"]),
    ("Avian influenza advisory (Pampanga)", "disease", date(2026, 6, 5), date(2026, 7, 31), 9, ["CHK", "EGM"]),
    ("Carabao mango export surge", "trade", date(2026, 5, 1), date(2026, 6, 15), 12, ["MNG"]),
    ("Imported garlic shipment delay", "supply", date(2026, 9, 15), date(2026, 10, 31), 15, ["GIM", "GNT"]),
    ("Closed fishing season (galunggong)", "policy", date(2026, 11, 1), date(2026, 11, 30), 10, ["GLG"]),
]

HOLIDAYS = {
    date(2024, 12, 25), date(2024, 12, 30), date(2024, 12, 31), date(2025, 1, 1),
    date(2025, 4, 17), date(2025, 4, 18), date(2025, 6, 12), date(2025, 8, 25),
    date(2025, 11, 1), date(2025, 11, 30), date(2025, 12, 25), date(2025, 12, 30),
    date(2025, 12, 31), date(2026, 1, 1), date(2026, 4, 2), date(2026, 4, 3),
    date(2026, 6, 12), date(2026, 8, 31), date(2026, 11, 1), date(2026, 11, 30),
}


def _planted(n):
    """Ground-truth anomalies: (commodity_code, market_code, start_idx, days, kind, log_shift)."""
    rng = np.random.default_rng(SEED + 1)
    kinds = [("hoarding_spike", 0.20, 0.32, 3, 6), ("price_dump", -0.28, -0.18, 2, 3),
             ("data_entry_error", 0.45, 0.70, 1, 1)]
    out = []
    for k in range(24):
        kind, lo, hi, dmin, dmax = kinds[k % 3]
        c = COMMODITIES[int(rng.integers(len(COMMODITIES)))]["code"]
        m = MARKETS[int(rng.integers(len(MARKETS)))]["code"]
        start = int(rng.integers(75, n - 20))
        out.append((c, m, start, int(rng.integers(dmin, dmax + 1)), kind, float(rng.uniform(lo, hi))))
    # a few fresh ones in the final week so the live alert feed has something to show
    out += [("RON", "CMW", n - 4, 4, "hoarding_spike", 0.26), ("BGS", "URD", n - 2, 2, "price_dump", -0.24),
            ("GNT", "DIV", n - 6, 1, "data_entry_error", 0.55)]
    return out


def _daily_season(profile, days):
    """Smooth a 12-point monthly profile into a daily periodic curve
    (periodic cubic-ish interpolation via cosine weighting between month mids)."""
    pts = np.array(profile, dtype=float) / 100.0
    mids = np.array([15.2 + 30.44 * i for i in range(12)])  # approx mid-month day-of-year
    out = np.empty(len(days))
    for k, d in enumerate(days):
        doy = d.timetuple().tm_yday
        # find surrounding months, periodic
        j = int(np.searchsorted(mids, doy)) % 12
        i = (j - 1) % 12
        a, b = mids[i], mids[j]
        if b < a:
            b += 365.25
        x = doy if doy >= a else doy + 365.25
        w = (x - a) / (b - a)
        w = (1 - math.cos(math.pi * w)) / 2
        out[k] = pts[i] * (1 - w) + pts[j] * w
    return np.log1p(out)


def _event_curve(n, start_idx, end_idx, peak, tail=0.25):
    """Ramp up over the first third, hold, then decay after end towards 0."""
    curve = np.zeros(n)
    length = max(end_idx - start_idx, 1)
    ramp = max(length // 3, 1)
    for t in range(start_idx, min(n, end_idx + 40)):
        if t < start_idx + ramp:
            v = (t - start_idx + 1) / ramp
        elif t <= end_idx:
            v = 1.0
        else:
            v = tail * math.exp(-(t - end_idx) / 7.0) + (1 - tail) * math.exp(-(t - end_idx) / 2.5)
        curve[t] = v
    return curve * math.log1p(peak / 100.0)


def _ar1(rng, n, phi, sigma):
    eps = rng.normal(0, sigma, n)
    x = np.zeros(n)
    for t in range(1, n):
        x[t] = phi * x[t - 1] + eps[t]
    return x


N_DAYS = (END - START).days + 1
PLANTED = _planted(N_DAYS)


def generate():
    rng = np.random.default_rng(SEED)
    days = [START + timedelta(days=i) for i in range(N_DAYS)]
    n = len(days)
    years = np.arange(n) / 365.25
    date_idx = {d: i for i, d in enumerate(days)}
    weekday = np.array([d.weekday() for d in days])  # Mon=0
    weekday_effect = np.select([weekday == 0, weekday == 6, weekday == 5], [0.012, -0.010, -0.004], 0.0)

    # typhoon signal per region per day (for the flag column)
    regions = sorted({m["region"] for m in MARKETS})
    signal = {r: np.zeros(n, dtype=int) for r in regions}
    typhoon_name = [""] * n
    for name, d, sig, affected in TYPHOONS:
        i = date_idx[d]
        for k in range(-1, 2):
            if 0 <= i + k < n:
                typhoon_name[i + k] = name
                for r in affected:
                    signal[r][i + k] = max(signal[r][i + k], sig if k == 0 else max(sig - 1, 1))

    # typhoon supply-shock curve per region: rises over ~3 days, decays ~12 days
    def typhoon_curve(region):
        curve = np.zeros(n)
        for name, d, sig, affected in TYPHOONS:
            i = date_idx[d]
            weight = 1.0 if region in affected else 0.45
            for t in range(i - 1, min(n, i + 45)):
                dt = t - i
                v = (dt + 2) / 4 if dt < 2 else math.exp(-(dt - 2) / 11.0)
                curve[t] += weight * sig * v
        return curve
    typhoon_by_region = {r: typhoon_curve(r) for r in regions}

    holiday_flag = np.array([d in HOLIDAYS for d in days])

    # event labels by date (for the event column) and curves per commodity
    event_label = [[] for _ in range(n)]
    for name, etype, s, e, peak, targets in EVENTS:
        for t in range(date_idx[s], date_idx[e] + 1):
            event_label[t].append(name)

    rows = []
    for c in COMMODITIES:
        season = _daily_season(SEASON_PROFILES[c["season"]], days)
        trend = c["drift"] * years
        national = _ar1(rng, n, 0.97, c["vol"])
        events = np.zeros(n)
        for name, etype, s, e, peak, targets in EVENTS:
            if "*" in targets or c["code"] in targets or c["category"] in targets:
                events += _event_curve(n, date_idx[s], date_idx[e], peak)
        retail_markup = c["markup"]

        for m in MARKETS:
            factor = math.log1p(m["factors"].get(c["category"], 0) / 100.0)
            local = _ar1(rng, n, 0.80, c["vol"] * 0.45)
            typh = typhoon_by_region[m["region"]] * c["typhoon"] * 0.045
            logp = (math.log(c["base"]) + trend + season + weekday_effect + factor
                    + national + local + typh + events)
            plant = np.zeros(n)
            vol_plant = np.ones(n)
            for pc, pm, start, length, kind, shift in PLANTED:
                if pc == c["code"] and pm == m["code"]:
                    plant[start:start + length] += shift
                    if kind == "price_dump":
                        vol_plant[start:start + length] *= 1.8
            logp = logp + plant
            avg = np.exp(logp)

            shock = typh + np.clip(events, 0, None) + np.clip(national, 0, None)
            spread = 0.08 + 0.6 * shock + rng.uniform(0, 0.04, n)
            spread = np.clip(spread, 0.06, 0.35)
            low = avg * (1 - spread / 2)
            high = avg * (1 + spread / 2)

            # palengke retail follows wholesale with a sticky EMA, rounded to the peso
            # (retailers don't react to one-day data errors, so those are excluded)
            clean = np.exp(logp - np.where(plant > 0.4, plant, 0))
            retail = np.empty(n)
            ema = clean[0]
            for t in range(n):
                ema = ema + 0.18 * (clean[t] - ema)
                retail[t] = round(max(ema, clean[t] * 0.98) * (1 + retail_markup))

            vol_noise = rng.lognormal(0, 0.12, n)
            wk_vol = np.select([weekday == 0, weekday == 6], [1.25, 0.70], 1.0)
            volume = (c["volume"] * m["size"] * wk_vol * vol_noise * vol_plant
                      * np.exp(-2.2 * typh - 1.5 * np.clip(events, 0, None)))
            volume = np.where(holiday_flag, volume * 0.55, volume)

            region_sig = signal[m["region"]]
            for t in range(n):
                rows.append((
                    days[t].isoformat(), m["code"], c["code"], c["category"], c["unit"],
                    round(float(low[t]), 2), round(float(high[t]), 2), round(float(avg[t]), 2),
                    float(retail[t]), int(volume[t]), int(region_sig[t]),
                    typhoon_name[t] if region_sig[t] else "",
                    int(holiday_flag[t]), "; ".join(event_label[t]) if _event_applies(c, event_label[t]) else "",
                ))
    return rows


def _event_applies(c, names):
    if not names:
        return False
    for name, etype, s, e, peak, targets in EVENTS:
        if name in names and ("*" in targets or c["code"] in targets or c["category"] in targets):
            return True
    return False


def _event_names_for(c, names):
    keep = []
    for name, etype, s, e, peak, targets in EVENTS:
        if name in names and name not in keep and (
                "*" in targets or c["code"] in targets or c["category"] in targets):
            keep.append(name)
    return keep


def write_all():
    rows = generate()
    comm = {c["code"]: c for c in COMMODITIES}
    # rewrite the event column to only list events relevant to that commodity
    fixed = []
    for r in rows:
        names = r[13].split("; ") if r[13] else []
        fixed.append(r[:13] + ("; ".join(_event_names_for(comm[r[2]], names)),))

    with open(OUT_DIR / "bagsakan_prices.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "market_code", "commodity_code", "category", "unit", "price_low",
                    "price_high", "price_avg", "retail_price", "volume_kg", "typhoon_signal",
                    "typhoon_name", "is_holiday", "event"])
        w.writerows(fixed)

    with open(OUT_DIR / "markets.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["code", "name", "city", "region", "lat", "lon", "size_index", "note"])
        for m in MARKETS:
            w.writerow([m["code"], m["name"], m["city"], m["region"], m["lat"], m["lon"], m["size"], m["note"]])

    with open(OUT_DIR / "commodities.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["code", "name", "category", "unit", "base_price", "season_profile",
                    "daily_volatility", "typhoon_sensitivity", "annual_drift", "retail_markup"])
        for c in COMMODITIES:
            w.writerow([c["code"], c["name"], c["category"], c["unit"], c["base"], c["season"],
                        c["vol"], c["typhoon"], c["drift"], c["markup"]])

    with open(OUT_DIR / "events.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["name", "type", "start_date", "end_date", "peak_impact_pct", "targets", "regions"])
        for name, d, sig, affected in TYPHOONS:
            w.writerow([f"Typhoon {name} (Signal #{sig})", "typhoon", d.isoformat(),
                        (d + timedelta(days=2)).isoformat(), sig * 4.5, "typhoon-sensitive commodities",
                        "|".join(affected)])
        for name, etype, s, e, peak, targets in EVENTS:
            w.writerow([name, etype, s.isoformat(), e.isoformat(), peak, "|".join(targets), "all"])

    with open(OUT_DIR / "planted_anomalies.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["commodity_code", "market_code", "start_date", "end_date", "kind", "price_shift_pct"])
        for pc, pm, start, length, kind, shift in PLANTED:
            w.writerow([pc, pm, (START + timedelta(days=start)).isoformat(),
                        (START + timedelta(days=start + length - 1)).isoformat(), kind,
                        round((math.exp(shift) - 1) * 100, 1)])

    print(f"Wrote {len(fixed):,} price rows for {len(MARKETS)} markets x {len(COMMODITIES)} "
          f"commodities, {START} to {END}.")


if __name__ == "__main__":
    write_all()
