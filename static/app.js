/* TINDA-PRICE Bagsakan single-page front end.
 * Live mode talks to the Flask JSON API. Demo mode (window.TINDA_DEMO) answers the
 * same API calls from a pre-built bundle.json so the app can be viewed without a server. */
(() => {
  "use strict";
  const DEMO = window.TINDA_DEMO === true;
  const MOTION_OK = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Logo image; the demo build inlines it as a data URI because it ships as one file.
  const LOGO = window.TINDA_LOGO_URL || "/static/logo.png";
  const PHOTO = window.TINDA_PHOTO_URL || "/static/bagsakan-market.jpg";
  // Filipino names people search with, mapped to the commodity names
  const SYN = { sibuyas: "onion", bawang: "garlic", kamatis: "tomato", repolyo: "cabbage", baboy: "pork", manok: "chicken", bigas: "rice", itlog: "eggs", isda: "fish", luya: "ginger", sili: "chili", saging: "banana", mangga: "mango", talong: "eggplant", patatas: "potato" };
  const S = { user: null, meta: null, cache: {}, charts: [], sel: { c: 1, m: 1 }, models: null, prefill: null };
  let BUNDLE = null;
  const DEMO_ARRIVALS = []; // arrivals recorded during this visit (demo only)
  const app = document.getElementById("app");

  // ------------------------------------------------------------------ utils
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, d = 2) => (v == null || isNaN(v) ? "–" : Number(v).toLocaleString("en-PH", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const peso = (v, d = 2) => (v == null ? "–" : "₱" + fmt(v, d));
  const pctTxt = (v, d = 1) => { if (v == null) return "–"; const r = +Number(v).toFixed(d); return (r > 0 ? "+" : r < 0 ? "−" : "") + fmt(Math.abs(r), d) + "%"; };
  const dirCls = (v, eps = 0.05) => (v == null || Math.abs(v) < eps ? "flat" : v > 0 ? "up" : "down");
  const chg = (v, d = 1) => `<span class="chg ${dirCls(v)}">${v == null ? "–" : (Math.abs(v) < 0.05 ? "■ " : v > 0 ? "▲ " : "▼ ") + fmt(Math.abs(v), d) + "%"}</span>`;
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const alpha = (hex, a) => {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((x) => x + x).join("") : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const SERIES = () => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cssVar(`--s${i}`));
  const fmtDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  const shortDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric" });
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const lsGet = (k, d) => { try { const v = localStorage.getItem("tinda:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem("tinda:" + k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
  function toast(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
    document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
  }
  const ICONS = {
    dashboard: '<path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z"/>',
    board: '<path d="M4 4h16v12H4zM8 20h8M12 16v4M7 8h4M7 11h7M15 8h2"/>',
    commodity: '<path d="M12 3c4 3 6 6 6 9a6 6 0 0 1-12 0c0-3 2-6 6-9z"/>',
    forecast: '<path d="M3 17l5-5 4 3 7-8M14 7h5v5"/>',
    alerts: '<path d="M12 3l9 16H3zM12 10v4M12 17h.01"/>',
    margins: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    sourcing: '<path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
    simulator: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4"/>',
    watchlist: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/>',
    reports: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
    models: '<path d="M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7"/>',
    architecture: '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/>',
    dataset: '<path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    users: '<path d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8"/>',
    audit: '<path d="M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"/>',
    profile: '<path d="M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4"/>',
    search: '<path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    vendor: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    user: '<path d="M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s3.5 6 10 6a9.8 9.8 0 0 0 5.4-1.6"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
    store: '<path d="M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3M9 20v-6h6v6"/>',
    truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/>',
  };
  const ICON_OF = { commodities: "commodity", commodity: "commodity", markets: "sourcing", market: "sourcing",
    supply: "vendor", submissions: "reports", comparison: "margins", insights: "sourcing", scenarios: "simulator" };
  const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ""}</svg>`;

  function spark(values, w = 96, h = 26) {
    if (!values || values.length < 2) return "";
    const min = Math.min(...values), max = Math.max(...values), rng = max - min || 1;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 4) + 2, h - 3 - ((v - min) / rng) * (h - 6)]);
    const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const change = values[values.length - 1] / values[0] - 1;
    const col = Math.abs(change) < 0.005 ? "var(--muted)" : change > 0 ? "var(--bad)" : "var(--good)";
    const last = pts[pts.length - 1];
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="30-day trend ${pctTxt(change * 100)}">
      <path d="${d} L${last[0]} ${h} L${pts[0][0]} ${h} Z" fill="${col}" opacity=".12"/>
      <path d="${d}" pathLength="1" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round"/>
      <circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${col}"/></svg>`;
  }

  // ------------------------------------------------------------------ API (live + demo)
  async function api(path, opts = {}) {
    const method = opts.method || "GET";
    if (method === "GET" && S.cache[path]) return S.cache[path];
    let data;
    if (DEMO) data = await demoApi(method, path, opts.body);
    else {
      const r = await fetch(path, { method, headers: opts.body ? { "Content-Type": "application/json" } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin" });
      data = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (r.status === 401 && path !== "/api/login") { S.user = null; renderLogin(); }
        throw new Error(data.error || r.statusText);
      }
    }
    if (method === "GET") S.cache[path] = data; else S.cache = {};
    return data;
  }

  // ---- demo backend: answers from bundle.json and keeps writes in memory for this visit
  async function demoApi(method, path, body) {
    if (!BUNDLE) BUNDLE = await (await fetch(window.TINDA_BUNDLE_URL || "bundle.json")).json();
    const B = BUNDLE, role = S.user && S.user.role;
    const clone = (x) => JSON.parse(JSON.stringify(x));
    const get = (p) => { const r = role && B.roles[role] && B.roles[role][p]; return r ? r : B.shared[p]; };
    const fc = (cid, mid) => B.shared[`/api/forecast/${cid}/${mid}`];
    const p = path.split("?")[0];
    const q = new URLSearchParams(path.split("?")[1] || "");
    if (p === "/api/login") {
      const a = B.accounts.find((x) => x.username === body.username && x.password === body.password);
      if (!a) throw new Error("Invalid username or password");
      return { user: a.user };
    }
    if (p === "/api/session") return { user: S.user };
    if (p === "/api/logout") return { ok: true };
    if (method === "GET") {
      if (p === "/api/reports/validate") return demoValidate(+q.get("commodity_id"), S.user.market_id, +q.get("price_avg"));
      if (p === "/api/export.csv") throw new Error("CSV export runs on the live server (python app.py).");
      if (p === "/api/dashboard/chart") {
        // the bundle holds the 2-year chart for every combination; shorter ranges are sliced here
        const full = B.shared[`/api/dashboard/chart?commodity_id=${q.get("commodity_id") || 0}&market_id=${q.get("market_id") || 0}&days=730`];
        const n = Math.min(+q.get("days") || 365, full.dates.length), out = clone(full);
        out.dates = full.dates.slice(-n);
        if (full.mode === "index") {
          out.values = full.values.slice(-n);
          out.categories = Object.fromEntries(Object.entries(full.categories).map(([k, v]) => [k, v.slice(-n)]));
        } else out.actual = full.actual.slice(-n);
        return out;
      }
      if (p === "/api/arrivals") {
        const base = get(path);
        if (!base) throw new Error("Not available in the demo build: " + path);
        const out = clone(base), mk = +q.get("market_id") || 0, cm = +q.get("commodity_id") || 0;
        const extra = DEMO_ARRIVALS.filter((x) => (!mk || x.market_id === mk) && (!cm || x.commodity_id === cm)
          && x.arrival_date >= q.get("start") && x.arrival_date <= q.get("end"));
        if (extra.length) {
          const kg = extra.reduce((t, x) => t + x.quantity_kg, 0);
          out.records = [...extra, ...out.records].slice(0, 200);
          out.summary.records += extra.length;
          out.summary.recorded_kg = +(out.summary.recorded_kg + kg).toFixed(1);
          out.summary.total_kg = +(out.summary.total_kg + kg).toFixed(1);
        }
        return out;
      }
      const r = get(path) || get(p);
      if (!r) throw new Error("Not available in the demo build: " + p);
      return clone(r);
    }
    // writes (kept in memory for this visit; the bundle itself never changes)
    if (p === "/api/models/retrain") return clone(B.shared["/api/models"]);
    if (p === "/api/dataset/upload") throw new Error("Dataset upload runs on the live server (python app.py).");
    if (p === "/api/profile") { S.user.display_name = body.display_name || S.user.display_name; return { user: S.user }; }
    if (p === "/api/watchlist" || p.startsWith("/api/watchlist/")) {
      const list = B.roles[role]["/api/watchlist"] || (B.roles[role]["/api/watchlist"] = { items: [] });
      if (method === "DELETE") list.items = list.items.filter((w) => w.id !== +p.split("/").pop());
      else {
        const f = fc(body.commodity_id, body.market_id);
        const target = +body.target_price, below = body.direction === "below";
        const best = f.models[f.best].forecast;
        const k = best.findIndex((v) => (below ? v <= target : v >= target));
        const meta = S.meta;
        list.items = list.items.filter((w) => !(w.commodity_id === +body.commodity_id && w.market_id === +body.market_id));
        list.items.unshift({ id: Date.now(), commodity_id: +body.commodity_id, market_id: +body.market_id, target_price: target, direction: body.direction,
          commodity: meta.commodities.find((c) => c.id === +body.commodity_id).name, unit: f.commodity.unit,
          market: meta.markets.find((m) => m.id === +body.market_id).code, price: f.price,
          triggered: below ? f.price <= target : f.price >= target, expected_date: k >= 0 ? f.forecast_dates[k] : null, created_at: B.as_of });
      }
      return clone(list);
    }
    if (p === "/api/reports") {
      const v = demoValidate(+body.commodity_id, S.user.market_id, +body.price_avg);
      const c = S.meta.commodities.find((x) => x.id === +body.commodity_id);
      const m = S.meta.markets.find((x) => x.id === S.user.market_id);
      const rep = { id: Date.now() % 100000, commodity_id: c.id, commodity: c.name, unit: c.unit, market: m.code, market_name: m.name, date: v.date,
        price_low: +body.price_low, price_high: +body.price_high, price_avg: +body.price_avg, reporter: S.user.display_name,
        reported_at: new Date().toISOString().slice(0, 19), expected_price: v.expected, z_score: v.z, verdict: v.verdict, status: "pending" };
      for (const r of ["supplier", "admin", "store_owner"]) { const l = B.roles[r] && B.roles[r]["/api/reports"]; if (l) l.items.unshift({ ...rep }); }
      return { id: rep.id, validation: v };
    }
    let mm = p.match(/^\/api\/reports\/(\d+)\/review$/);
    if (mm) {
      for (const r of ["supplier", "admin", "store_owner"]) {
        const l = B.roles[r] && B.roles[r]["/api/reports"];
        const it = l && l.items.find((x) => x.id === +mm[1]);
        if (it) Object.assign(it, { status: body.decision, reviewer: S.user.display_name, reviewed_at: new Date().toISOString().slice(0, 19), note: body.note || "" });
      }
      return { ok: true };
    }
    mm = p.match(/^\/api\/reports\/(\d+)$/);
    if (mm && method === "PUT") {
      for (const r of ["supplier", "admin", "store_owner"]) {
        const l = B.roles[r] && B.roles[r]["/api/reports"];
        const it = l && l.items.find((x) => x.id === +mm[1]);
        if (it) Object.assign(it, { price_low: +body.price_low, price_high: +body.price_high, price_avg: +body.price_avg, note: body.note || it.note });
      }
      return { ok: true };
    }
    if (p === "/api/users") {
      const l = B.roles.admin["/api/users"];
      const m = S.meta.markets.find((x) => x.id === +body.market_id);
      l.items.push({ id: Date.now(), username: body.username, display_name: body.display_name || body.username, role: body.role, market: body.role === "supplier" && m ? m.code : null });
      return clone(l);
    }
    if (p === "/api/alerts/review") {
      for (const [k, v] of Object.entries(B.shared)) {
        if (!k.startsWith("/api/alerts?")) continue;
        for (const e of v.items) if (body.keys.includes(e.key) && !e.reviewed) { e.reviewed = true; v.summary.open -= 1; v.summary.reviewed += 1; }
      }
      return { reviewed: body.keys.length };
    }
    if (p === "/api/alert-rules") {
      const L = B.shared["/api/alert-rules"];
      const item = ruleFromBody({ id: Date.now() % 100000 }, body);
      L.items.push(item);
      return clone(L);
    }
    mm = p.match(/^\/api\/alert-rules\/(\d+)$/);
    if (mm) {
      const L = B.shared["/api/alert-rules"];
      if (method === "DELETE") L.items = L.items.filter((x) => x.id !== +mm[1]);
      else { const i = L.items.findIndex((x) => x.id === +mm[1]); if (i >= 0) L.items[i] = ruleFromBody(L.items[i], { ...L.items[i], ...body }); }
      B.shared["/api/alert-rules"] = { ...L, items: L.items };
      return clone(B.shared["/api/alert-rules"]);
    }
    if (p === "/api/catalog/commodities") {
      const L = B.shared["/api/catalog/commodities?status=all"];
      const id = Math.max(0, ...L.items.map((x) => x.id)) + 1;
      const item = { id, code: (body.code || "NEW" + id).toUpperCase(), name: body.name, category: body.category, unit: body.unit, description: body.description || "",
        status: body.status || "active", updated_at: B.as_of, in_analytics: false, price: null, last_date: null, markets: 0 };
      L.items.push(item);
      return clone(item);
    }
    mm = p.match(/^\/api\/catalog\/commodities\/(\d+)$/);
    if (mm) {
      const L = B.shared["/api/catalog/commodities?status=all"];
      const it = L.items.find((x) => x.id === +mm[1]);
      if (it) Object.assign(it, { name: body.name ?? it.name, category: body.category ?? it.category, unit: body.unit ?? it.unit,
        description: body.description ?? it.description, status: body.status ?? it.status, code: body.code ? body.code.toUpperCase() : it.code, updated_at: B.as_of });
      return clone(it);
    }
    if (p === "/api/catalog/markets") {
      const L = B.shared["/api/catalog/markets?status=all"];
      const id = Math.max(0, ...L.items.map((x) => x.id)) + 1;
      const item = { id, code: (body.code || "NEW").toUpperCase(), name: body.name, address: body.address || "", municipality: body.municipality, province: body.province,
        status: body.status || "active", updated_at: B.as_of, vendors: 0, in_analytics: false, monitored: 0 };
      L.items.push(item);
      return clone(item);
    }
    mm = p.match(/^\/api\/catalog\/markets\/(\d+)$/);
    if (mm) {
      const L = B.shared["/api/catalog/markets?status=all"];
      const it = L.items.find((x) => x.id === +mm[1]);
      if (it) Object.assign(it, { name: body.name ?? it.name, address: body.address ?? it.address, municipality: body.municipality ?? it.municipality,
        province: body.province ?? it.province, status: body.status ?? it.status, code: body.code ? body.code.toUpperCase() : it.code, updated_at: B.as_of });
      return clone(it);
    }
    if (p === "/api/arrivals") {
      const c = S.meta.commodities.find((x) => x.id === +body.commodity_id), m = S.meta.markets.find((x) => x.id === +body.market_id);
      const f = { 1: 1, sack: 50, ton: 1000 }[body.unit] || 1;
      const rec = { id: Date.now() % 100000, commodity_id: +body.commodity_id, market_id: +body.market_id, arrival_date: body.arrival_date, quantity: +body.quantity, unit: body.unit,
        quantity_kg: +body.quantity * (body.unit === "sack" ? 50 : body.unit === "ton" ? 1000 : 1), origin: body.origin || "", commodity: c ? c.name : "", market: m ? m.code : "",
        recorded_by_name: S.user.display_name, commodity_unit: c ? c.unit : "kg" };
      DEMO_ARRIVALS.unshift(rec);
      return { id: rec.id };
    }
    mm = p.match(/^\/api\/arrivals\/(\d+)$/);
    if (mm) {
      const r = DEMO_ARRIVALS.find((x) => x.id === +mm[1]);
      if (r) Object.assign(r, { quantity: +body.quantity, unit: body.unit, arrival_date: body.arrival_date || r.arrival_date, origin: body.origin ?? r.origin });
      return { ok: true };
    }
    if (p === "/api/market-reports") {
      const key = `/api/market-reports?kind=${body.kind}&days=${body.days}`;
      if (!B.shared[key]) throw new Error("This report period is computed on the live server (python app.py).");
      return clone(B.shared[key]);
    }
    throw new Error("Not available in the demo build");
  }
  // rule fields shown in the demo exactly as the server returns them
  function ruleFromBody(base, body) {
    const meta = S.meta;
    const cid = +(body.commodity_id ?? base.commodity_id) || null, mid = +(body.market_id ?? base.market_id) || null;
    const type = body.rule_type ?? base.rule_type;
    const labels = { price_increase: "Price increase", price_decrease: "Price decrease", unusual_movement: "Unusual price movement", supply_decrease: "Supply decrease", market_difference: "Market price difference" };
    return { ...base, name: body.name || base.name || labels[type], rule_type: type, type_label: labels[type], commodity_id: cid, market_id: mid,
      commodity: cid ? meta.commodities.find((c) => c.id === cid)?.name : null, market: mid ? meta.markets.find((m) => m.id === mid)?.code : null,
      threshold: +(body.threshold ?? base.threshold), window_days: type === "unusual_movement" ? 1 : +(body.window_days ?? base.window_days ?? 7),
      active: body.active ?? base.active ?? true, created_by_name: S.user.display_name };
  }
  function demoValidate(cid, mid, price) {
    const f = BUNDLE.shared[`/api/forecast/${cid}/${mid}`];
    const b = f.models[f.best];
    const expected = b.forecast[0];
    const sigma = Math.log(b.upper[0] / b.forecast[0]) / 1.2816 || 0.02;
    const z = Math.log(price / expected) / sigma;
    return { expected, z: +z.toFixed(2), verdict: Math.abs(z) < 2 ? "consistent" : Math.abs(z) < 3.5 ? "unusual" : "suspicious", date: f.forecast_dates[0] };
  }
  // ------------------------------------------------------------------ charts
  function destroyCharts() { S.charts.forEach((c) => c.destroy()); S.charts = []; }
  function baseOptions(yFmt = (v) => "₱" + fmt(v, 0)) {
    const grid = cssVar("--line"), tick = cssVar("--muted");
    return {
      responsive: true, maintainAspectRatio: false, animation: MOTION_OK ? { duration: 500, easing: "easeOutQuart" } : false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: cssVar("--fg"), titleColor: cssVar("--bg"), bodyColor: cssVar("--bg"), padding: 10, boxPadding: 4, usePointStyle: true, cornerRadius: 6, titleFont: { weight: "600" },
          callbacks: { label: (ctx) => ctx.raw == null || ctx.dataset.noTip ? null : ` ${ctx.dataset.label}: ${yFmt(ctx.raw)}` } },
      },
      scales: {
        x: { grid: { display: false }, border: { color: grid }, ticks: { color: tick, maxTicksLimit: 8, maxRotation: 0, autoSkip: true, font: { size: 11 }, callback(v) { const l = this.getLabelForValue(v); return /^\d{4}-/.test(l) ? shortDate(l) : l; } } },
        y: { grid: { color: alpha(grid.startsWith("#") ? grid : "#dce2d7", 0.7) }, border: { display: false }, ticks: { color: tick, font: { size: 11 }, callback: yFmt } },
      },
    };
  }
  function mkChart(el, config) {
    if (!el || !window.Chart) return null;
    const c = new Chart(el, config); S.charts.push(c); return c;
  }
  const line = (label, data, color, extra = {}) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.2, spanGaps: false, ...extra });
  const legendHtml = (items) => `<div class="legend">${items.map(([l, c, dash]) => `<span><i style="background:${c};${dash ? "background:repeating-linear-gradient(90deg," + c + " 0 4px,transparent 4px 7px)" : ""}"></i>${esc(l)}</span>`).join("")}</div>`;

  // ------------------------------------------------------------------ routing
  const ROUTES = {
    dashboard: { t: "Dashboard", roles: ["admin", "store_owner"], g: "Market", r: pageDashboard },
    vendor: { t: "Vendor Dashboard", roles: ["supplier"], g: "Market", r: pageVendor },
    board: { t: "Price Board", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageBoard },
    commodities: { t: "Commodities", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageCommodities },
    markets: { t: "Bagsakan Markets", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageMarkets },
    supply: { t: "Supply and Arrivals", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageSupply },
    submissions: { t: "Price Submissions", roles: ["admin", "store_owner"], g: "Market", r: pageSubmissions },
    alerts: { t: "Price Alerts", roles: ["admin", "store_owner"], g: "Market", r: pageAlerts },
    reports: { t: "Market Reports", roles: ["admin", "store_owner"], g: "Market", r: pageReports },
    forecast: { t: "Price Forecasting", roles: ["admin", "store_owner"], g: "Analysis", r: pageForecast },
    comparison: { t: "Market Comparison", roles: ["admin", "store_owner", "supplier"], g: "Analysis", r: pageComparison },
    insights: { t: "Supply & Market Insights", roles: ["admin", "store_owner"], g: "Analysis", r: pageInsights },
    scenarios: { t: "Scenario Analysis", roles: ["admin", "store_owner"], g: "Analysis", r: pageScenarios },
    watchlist: { t: "Watchlist", roles: ["admin", "store_owner", "supplier"], g: "Analysis", r: pageWatchlist },
    models: { t: "Models", roles: ["admin", "store_owner"], g: null, r: pageModels },
    architecture: { t: "Architecture", roles: ["admin", "store_owner", "supplier"], g: null, r: pageArchitecture },
    dataset: { t: "Dataset", roles: ["admin", "store_owner", "supplier"], g: null, r: pageDataset },
    users: { t: "Users", roles: ["admin"], g: "System", r: pageUsers },
    audit: { t: "Audit Trail", roles: ["admin"], g: "System", r: pageAudit },
    commodity: { t: "Commodity", roles: ["admin", "store_owner", "supplier"], g: null, r: pageCommodity },
    market: { t: "Bagsakan Market", roles: ["admin", "store_owner", "supplier"], g: null, r: pageMarket },
    profile: { t: "My Profile", roles: ["admin", "store_owner", "supplier"], g: null, r: pageProfile },
  };
  const homeFor = (role) => (role === "supplier" ? "vendor" : "dashboard");
  function go(name) { if (location.hash.slice(1) === name) route(); else location.hash = name; }

  async function route() {
    if (location.hash.slice(1) === "prices") return renderPublicPrices();
    if (!S.user) return renderLogin();
    if (!$("#page")) renderShell(); // coming back from the public price page
    let name = location.hash.slice(1);
    if (!ROUTES[name] || !ROUTES[name].roles.includes(S.user.role)) name = homeFor(S.user.role);
    destroyCharts();
    $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.r === name));
    $(".side")?.classList.remove("open");
    const page = $("#page");
    page.innerHTML = `<div class="loading">Loading ${esc(ROUTES[name].t)}…</div>`;
    document.title = `${ROUTES[name].t} · TINDA-PRICE Bagsakan`;
    try { await ROUTES[name].r(page); }
    catch (e) { console.error(e); page.innerHTML = `<div class="card empty"><h2>Couldn't load this page</h2><p>${esc(e.message)}</p></div>`; }
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);

  // ------------------------------------------------------------------ login
  function renderLogin() {
    destroyCharts();
    document.title = "Sign in · TINDA-PRICE Bagsakan";
    // the sign-in page is designed in light tones; the saved theme applies again once you are inside
    document.documentElement.setAttribute("data-theme", "light");
    const accts = [["admin", "admin123", "Market Administrator", "Master data, users, dataset uploads, alert rules"],
      ["owner", "owner123", "Market Price Monitor", "Verifies vendor prices, forecasts, alerts, market reports"],
      ["vendor", "vendor123", "Bagsakan Vendor", "Mang Ben, Balintawak stall 42: submit and monitor prices"]];
    const ROLE_ICON = { admin: "shield", owner: "store", vendor: "truck" };
    const FEATURES = [["board", "Real-time prices"], ["forecast", "Price forecasting"], ["alerts", "Price alerts"], ["comparison", "Market comparison"]];
    app.innerHTML = `<div class="login">
      <section class="login-art">
        <header class="brand"><img class="brand-mark" src="${LOGO}" alt="" width="48" height="48"><div><div class="brand-name">TINDA-PRICE Bagsakan</div><div class="brand-sub">Wholesale price intelligence</div></div></header>
        <div class="login-copy">
          <h1>Know the bagsakan price before the <span class="hl">3 AM</span> trip.</h1>
          <p>Daily wholesale prices from six bagsakan markets, forecasts with stated accuracy, configurable price alerts, and market comparison for vendors and buyers.</p>
        </div>
        <ul class="login-features">${FEATURES.map(([ic, t]) => `<li class="feature"><span class="feature-ic">${icon(ICON_OF[ic] || ic)}</span><strong>${t}</strong></li>`).join("")}</ul>
        <div class="board" aria-label="Bagsakan Price Index, four staple commodities">
          <div class="board-head"><span class="board-title">${icon("margins")}Bagsakan Price Index</span></div>
          <div class="board-cols"><span>Commodity</span><span class="n">₱/kg</span><span class="n">vs. yesterday</span></div>
          <div id="landing-rows"><div class="board-row board-msg">Loading prices…</div></div>
          <a class="board-link" href="#prices">See all of today’s prices, no account needed →</a>
        </div>
      </section>
      <figure class="login-photo"><img src="${PHOTO}" alt="Vegetables on display at a wet market" width="800" height="534"></figure>
      <section class="login-panel">
        <div class="login-card">
          <form id="login-form" novalidate>
            <div class="login-title"><div class="eyebrow-rule">Welcome back</div><h2>Sign in</h2><p class="muted small">${DEMO ? "Demo build: pick an account below. Changes you make stay in this browser tab." : "Use one of the demo accounts or your own login."}</p></div>
            <label class="field"><span class="field-label">${icon("user")}Username</span><span class="in-wrap"><input id="lg-user" autocomplete="username" placeholder="Enter your username" required></span></label>
            <label class="field"><span class="field-label">${icon("lock")}Password</span><span class="in-wrap"><input id="lg-pass" type="password" autocomplete="current-password" placeholder="Enter your password" required><button type="button" class="pw-toggle" id="lg-toggle" aria-label="Show password" aria-pressed="false">${icon("eye")}</button></span></label>
            <div class="err" id="lg-err" role="alert"></div>
            <button class="btn primary login-submit" type="submit">${icon("login")}<span>Sign in</span></button>
          </form>
          <div class="divider">Demo accounts</div>
          <div class="demo-accts">${accts.map(([u, p, r, d]) => `<button type="button" class="demo-acct" data-u="${u}" data-p="${p}"><span class="acct-ic">${icon(ROLE_ICON[u])}</span><span class="acct-text"><strong>${r}</strong><span class="muted small">${d}</span></span><span class="acct-user mono">${u}</span></button>`).join("")}</div>
          <div class="divider">Just checking prices?</div>
          <a class="btn login-public" href="#prices">${icon("search")}<span>View today’s prices, no account needed</span></a>
        </div>
      </section></div>`;
    // real prices from the public, read-only endpoint; the rest of the board stays behind sign-in
    const landingRows = (rows) => rows.map((r) => `<div class="board-row"><span>${esc(r.name)}</span><span class="n">${fmt(r.price)}</span><span class="n">${chg(r.chg_1d)}</span></div>`).join("");
    const setLanding = (html) => { const host = $("#landing-rows"); if (host) host.innerHTML = html; };
    api("/api/landing/board").then((d) => setLanding(d.rows.length ? landingRows(d.rows) : '<div class="board-row board-msg">No prices yet.</div>'))
      .catch(() => setLanding('<div class="board-row board-msg">Prices are unavailable right now.</div>'));
    const doLogin = async (u, p) => {
      try { const r = await api("/api/login", { method: "POST", body: { username: u, password: p } }); S.user = r.user; await boot(); }
      catch (e) { $("#lg-err").textContent = e.message; }
    };
    $("#login-form").addEventListener("submit", (e) => { e.preventDefault(); doLogin($("#lg-user").value.trim(), $("#lg-pass").value); });
    $$(".demo-acct").forEach((b) => b.addEventListener("click", () => doLogin(b.dataset.u, b.dataset.p)));
    $("#lg-toggle").onclick = () => { const p = $("#lg-pass"), show = p.type === "password"; p.type = show ? "text" : "password"; const b = $("#lg-toggle"); b.innerHTML = icon(show ? "eyeOff" : "eye"); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); b.setAttribute("aria-pressed", String(show)); };
  }

  // ------------------------------------------------------------------ public price page (#prices)
  // Open to anyone, signed in or not: today's wholesale prices, the estimated palengke price, the week's
  // change and the cheapest market. It reads only /api/public/prices.
  async function renderPublicPrices() {
    destroyCharts();
    document.title = "Today’s Bagsakan Prices · TINDA-PRICE Bagsakan";
    app.innerHTML = `<div class="pub"><header class="pub-top"><a class="pub-brand" href="#prices"><img src="${LOGO}" alt="" width="36" height="36"><span>TINDA-PRICE Bagsakan</span></a>
      <a class="btn primary sm" href="#" id="pub-back">${S.user ? "Back to the app" : "Sign in"}</a></header>
      <main class="pub-main" id="pub-main"><div class="loading">Loading today’s prices…</div></main></div>`;
    $("#pub-back").onclick = (e) => { e.preventDefault(); history.pushState(null, "", location.pathname + location.search); route(); };
    let d;
    try { d = await api("/api/public/prices"); }
    catch (e) { $("#pub-main").innerHTML = `<div class="empty"><h2>Prices are unavailable right now</h2><p>${esc(e.message)}</p></div>`; return; }
    let cat = "All", mk = "", q = "";
    $("#pub-main").innerHTML = `
      <section class="pub-hero"><p class="eyebrow-rule">Presyo ngayon · ${fmtDate(d.as_of)}</p>
        <h1>Today’s bagsakan prices</h1>
        <p>Wholesale prices from ${d.markets.length} bagsakan markets, with an estimate of what palengke stalls charge. Use them to check whether the price you’re paying is fair, and where each item is cheapest.</p></section>
      <div class="pub-controls">
        <label class="pub-search">${icon("search")}<input id="pub-q" type="search" placeholder="Search: sibuyas, kamatis, bangus…" aria-label="Search commodities" autocomplete="off"></label>
        <select id="pub-m" class="pub-select" aria-label="Market"><option value="">All markets (average)</option>${d.markets.map((m) => `<option value="${m.code}">${esc(m.name)}</option>`).join("")}</select>
      </div>
      <div class="chips" id="pub-cats">${["All", ...d.categories].map((c) => `<button class="chip ${c === cat ? "on" : ""}" data-v="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <p class="muted small" id="pub-count" aria-live="polite"></p>
      <div class="pub-grid" id="pub-grid"></div>
      <footer class="pub-foot"><p><b>Wholesale</b> is the bagsakan price per kilo (eggs per tray of 30) for bulk buyers. <b>Palengke estimate</b> is what retail stalls typically charge for the same item. <span class="up">▲</span> means dearer than a week ago, <span class="down">▼</span> cheaper.</p><p>TINDA-PRICE Bagsakan prototype · prices shown are demo data.</p></footer>`;
    const trend = (v) => (v == null ? "" : Math.abs(v) < 0.5 ? `<p class="pub-trend flat">■ Steady this week</p>` : `<p class="pub-trend ${v > 0 ? "up" : "down"}">${v > 0 ? "▲ Up" : "▼ Down"} ${fmt(Math.abs(v), 1)}% this week</p>`);
    const draw = () => {
      let term = q.trim().toLowerCase(); term = SYN[term] || term;
      const rows = d.rows.filter((r) => (cat === "All" || r.category === cat) && (!term || (r.name + " " + r.category).toLowerCase().includes(term)));
      const mName = mk ? d.markets.find((m) => m.code === mk).name : "";
      $("#pub-count").textContent = `${rows.length} ${rows.length === 1 ? "item" : "items"}${mk ? " at " + mName : ", average of all markets"}`;
      $("#pub-grid").innerHTML = rows.length ? rows.map((r) => {
        const here = mk ? r.markets.find((m) => m.code === mk) : null;
        const price = here ? here.price : r.wholesale, retail = here ? here.retail : r.retail, ch = here ? here.chg_7d : r.chg_7d;
        const sorted = [...r.markets].sort((a, b) => a.price - b.price);
        return `<article class="pub-card">
          <div class="pub-card-head"><div><h3>${esc(r.name)}</h3><p class="muted small">${esc(r.category)} · per ${esc(r.unit)}</p></div>${spark(r.spark)}</div>
          <div class="pub-price"><span class="pub-amt">${peso(price)}</span><span class="muted small">wholesale${here ? " at " + esc(here.code) : ""}</span></div>
          ${trend(ch)}
          <dl class="pub-facts"><dt>Palengke estimate</dt><dd>${peso(retail, 0)}</dd><dt>Cheapest at</dt><dd>${esc(r.cheapest.name)}<span class="pub-sub">${peso(r.cheapest.price)}</span></dd></dl>
          <details><summary>Prices at all ${r.markets.length} markets</summary><table class="pub-table"><tbody>${sorted.map((m, k) => `<tr><td>${esc(m.name)}${k === 0 ? ' <span class="pill good">cheapest</span>' : ""}</td><td class="n">${peso(m.price)}</td></tr>`).join("")}</tbody></table></details>
        </article>`;
      }).join("") : `<div class="empty">No items match “${esc(q)}”. Try another name or category.</div>`;
    };
    draw();
    $("#pub-q").oninput = (e) => { q = e.target.value; draw(); };
    $("#pub-m").onchange = (e) => { mk = e.target.value; draw(); };
    $$("#pub-cats .chip").forEach((b) => (b.onclick = () => { cat = b.dataset.v; $$("#pub-cats .chip").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
  }

  // ------------------------------------------------------------------ shell
  async function boot() {
    S.cache = {};
    S.meta = await api("/api/meta");
    S.sel.c = lsGet("selC", S.meta.commodities[0].id);
    S.sel.m = lsGet("selM", S.meta.markets[0].id);
    renderShell();
    route();
    refreshBell();
  }
  function renderShell() {
    const u = S.user;
    const groups = {};
    for (const [k, r] of Object.entries(ROUTES)) if (r.g && r.roles.includes(u.role)) (groups[r.g] = groups[r.g] || []).push([k, r]);
    app.innerHTML = `<div class="shell">
      <aside class="side" id="side">
        <div class="brand"><img class="brand-mark" src="${LOGO}" alt="" width="52" height="52"><div><div class="brand-name">TINDA-PRICE</div><div class="brand-sub">BAGSAKAN · v2</div></div></div>
        ${Object.entries(groups).map(([g, rs]) => `<nav class="nav nav-group" aria-label="${g}"><div class="nav-label">${g}</div>${rs.map(([k, r]) => `<a href="#${k}" data-r="${k}">${icon(ICON_OF[k] || k)}<span>${r.t}</span>${k === "submissions" ? '<span class="badge" id="nav-rep" hidden></span>' : ""}</a>`).join("")}</nav>`).join("")}
        <div class="side-foot">Data as of <strong>${fmtDate(S.meta.as_of)}</strong><br>${S.meta.markets.length} markets · ${S.meta.commodities.length} commodities · synthetic dataset</div>
      </aside>
      <div class="main">
        ${DEMO ? '<div class="demo-banner"><strong>Demo build.</strong> Read-only snapshot of the live system with in-tab edits. Run <span class="mono">python app.py</span> for the full server.</div>' : ""}
        <header class="topbar">
          <button class="icon-btn menu-btn" id="menu-btn" aria-label="Open menu">${icon("menu")}</button>
          <div class="search">${icon("search")}<input id="q" placeholder="Search commodities: sibuyas, tomato, bangus…" autocomplete="off" aria-label="Search commodities"><div class="search-results" id="q-res" hidden></div></div>
          <div class="top-right">
            <span class="asof">As of ${fmtDate(S.meta.as_of)}</span>
            <div class="rel"><button class="icon-btn" id="bell" aria-label="Notifications">${icon("bell")}<span class="dot" id="bell-n" hidden></span></button><div class="popover" id="bell-pop" hidden></div></div>
            <div class="rel"><button class="user-chip" id="me"><span class="avatar">${esc(u.display_name.slice(0, 1))}</span><span class="who">${esc(u.display_name)}<small>${esc(u.role_label)}</small></span></button>
              <div class="popover" id="me-pop" hidden><div class="menu"><a href="#profile">My profile</a><button id="theme-btn">Theme: <span id="theme-name"></span></button><button id="logout">Sign out</button></div></div></div>
          </div>
        </header>
        <main class="page" id="page"></main>
      </div></div>`;
    $("#menu-btn").onclick = (e) => { e.stopPropagation(); $("#side").classList.toggle("open"); };
    const pop = (btn, el) => { $(btn).onclick = (e) => { e.stopPropagation(); const h = $(el).hidden; $$(".popover").forEach((p) => (p.hidden = true)); $(el).hidden = !h; }; };
    pop("#bell", "#bell-pop"); pop("#me", "#me-pop");
    document.addEventListener("click", (e) => { if (!e.target.closest(".popover")) $$(".popover").forEach((p) => (p.hidden = true)); if (!e.target.closest(".side,#menu-btn")) $("#side")?.classList.remove("open"); if (!e.target.closest(".search")) $("#q-res") && ($("#q-res").hidden = true); });
    $("#logout").onclick = async () => { await api("/api/logout", { method: "POST" }); S.user = null; S.cache = {}; location.hash = ""; renderLogin(); };
    const themes = ["light", "dark", "system"];
    const applyTheme = (t) => { if (t === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t); $("#theme-name").textContent = t; };
    applyTheme(lsGet("theme", "light"));
    $("#theme-btn").onclick = () => { const t = themes[(themes.indexOf(lsGet("theme", "light")) + 1) % 3]; lsSet("theme", t); applyTheme(t); route(); };
    // search
    const q = $("#q"), res = $("#q-res");
    const syn = SYN;
    let hi = 0;
    const matches = () => { let t = q.value.trim().toLowerCase(); if (!t) return []; t = syn[t] || t; return S.meta.commodities.filter((c) => (c.name + " " + c.category + " " + c.code).toLowerCase().includes(t)).slice(0, 8); };
    const pick = (c) => { S.sel.c = c.id; lsSet("selC", c.id); q.value = ""; res.hidden = true; go("commodity"); };
    q.oninput = () => { const m = matches(); hi = 0; res.hidden = !m.length; res.innerHTML = m.map((c, i) => `<button data-id="${c.id}" class="${i === 0 ? "on" : ""}"><span>${esc(c.name)}</span><span class="muted small">${esc(c.category)}</span></button>`).join(""); $$("button", res).forEach((b) => (b.onclick = () => pick(S.meta.commodities.find((c) => c.id === +b.dataset.id)))); };
    q.onkeydown = (e) => { const m = matches(); if (!m.length) return; if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); hi = (hi + (e.key === "ArrowDown" ? 1 : m.length - 1)) % m.length; $$("button", res).forEach((b, i) => b.classList.toggle("on", i === hi)); } if (e.key === "Enter") pick(m[hi]); if (e.key === "Escape") res.hidden = true; };
  }
  async function refreshBell() {
    try {
      const n = await api("/api/notifications");
      const dot = $("#bell-n"); if (!dot) return;
      dot.hidden = !n.count; dot.textContent = n.count > 99 ? "99+" : n.count;
      const reps = n.items.find((x) => x.kind === "report");
      if ($("#nav-rep")) { $("#nav-rep").hidden = !reps; if (reps) $("#nav-rep").textContent = reps.title.split(" ")[0]; }
      $("#bell-pop").innerHTML = `<header><span>Notifications</span><span class="muted small">${n.count}</span></header>` + (n.items.length ? n.items.slice(0, 12).map((x) => `<a class="note" href="${esc(x.link)}"><span class="sev ${x.severity === "high" ? "high" : ""}"></span><span><strong class="small">${esc(x.title)}</strong><br><span class="muted small">${esc(x.detail)}</span></span></a>`).join("") : '<div class="empty small">Nothing needs your attention.</div>');
    } catch (e) { /* bell is best-effort */ }
  }

  // shared selectors
  const commodityOptions = (sel) => S.meta.categories.map((cat) => `<optgroup label="${esc(cat)}">${S.meta.commodities.filter((c) => c.category === cat).map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</optgroup>`).join("");
  const marketOptions = (sel) => S.meta.markets.map((m) => `<option value="${m.id}" ${m.id === sel ? "selected" : ""}>${esc(m.name)}</option>`).join("");
  const mName = (id) => S.meta.markets.find((m) => m.id === id)?.name || "";
  const rangeSeg = (id, cur, opts = [["90", "90D"], ["365", "1Y"], ["730", "2Y"]]) => `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
  function bindSeg(id, cb) { $$(`#${id} button`).forEach((b) => (b.onclick = () => { $$(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b)); cb(b.dataset.v); })); }

  // ================================================================== PAGES
  async function pageDashboard(page) {
    const d = await api("/api/dashboard");
    // a server started before these fields existed still answers: show what it has instead of failing
    d.recent_reports = d.recent_reports || [];
    d.updates = d.updates || [];
    d.markets_rank = d.markets_rank || { highest: [], lowest: [] };
    const k = d.kpis;
    k.markets = k.markets ?? S.meta.markets.length;
    k.commodities = k.commodities ?? S.meta.commodities.length;
    k.alerts_medium_7d = k.alerts_medium_7d ?? 0;
    const cats = Object.keys(d.bpi.categories);
    const omax = Math.max(4, ...d.outlook.map((o) => Math.abs(o.expected_14d || 0)));
    const colors = SERIES();
    let range = lsGet("dashRange", "365"), market = lsGet("dashMarket", 0), commodity = lsGet("dashCommodity", 0), on = new Set(lsGet("dashCats", []));
    const outlookRow = (o) => { const v = o.expected_14d || 0, w = Math.min(50, (Math.abs(v) / omax) * 50);
      return `<div class="outlook-row"><div class="outlook-name"><div class="t">${esc(o.name)}</div></div><div class="outlook-val">${chg(o.expected_14d)}</div><div class="outlook-meta muted small">${peso(o.price)} → ${peso(o.predicted_14d)}<br><span title="80% confidence band">±${fmt(o.band_pct, 0)}% band</span></div><div class="outlook-move" role="img" aria-label="${esc(o.name)}: ${pctTxt(v)} expected in 14 days"><div class="move-track"><span class="move-fill ${dirCls(v)}" style="${v < 0 ? "right" : "left"}:50%;width:${w.toFixed(1)}%"></span></div></div><span class="pill${v > 3 ? " accent" : v < -3 ? " good" : ""}">${v > 3 ? "Buy early" : v < -3 ? "Wait" : "Steady"}</span></div>`; };
    const rankRow = (m) => `<div class="list-row"><div class="grow"><div class="t">${esc(m.name)}</div><div class="muted small">${esc(m.code)}</div></div>${chg(m.vs_national)}</div>`;
    const updateRow = (u) => `<div class="list-row"><div class="grow"><div class="t">${esc(u.commodity)}</div><div class="muted small">${esc(u.market)} · ${peso(u.price)}/${esc(u.unit)}</div></div>${chg(u.chg_1d)}</div>`;
    const recentTable = d.recent_reports.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Commodity</th><th>Market</th><th class="n">Reported</th><th class="n">Model expected</th><th>Check</th><th>Status</th></tr></thead><tbody>${d.recent_reports.map((r) => `<tr><td class="small num">${shortDate(r.date)}</td><td>${esc(r.commodity)}</td><td>${esc(r.market)}</td><td class="n num">${peso(r.price_avg)}</td><td class="n num">${peso(r.expected_price)}</td><td>${verdictPill(r.verdict)}</td><td>${statusPill(r.status)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty small">No vendor submissions yet.</div>';
    const marketSel = `<option value="0" ${market ? "" : "selected"}>All markets</option>${marketOptions(market)}`;
    const commoditySel = `<option value="0" ${commodity ? "" : "selected"}>Price index · all commodities</option>${commodityOptions(commodity)}`;
    page.innerHTML = `
      <div class="page-head"><div><div class="eyebrow">Bagsakan market overview</div><h1>Magandang umaga, ${esc(S.user.display_name.split(" ")[0])}</h1>
        <p>Wholesale prices across ${k.markets} bagsakan markets as of ${fmtDate(d.as_of)}. Arrows show price direction for a buyer: <span class="up">▲ dearer</span>, <span class="down">▼ cheaper</span>.</p></div>
        <a class="btn" href="#board">Open price board</a></div>
      <section class="kpis" aria-label="Key figures">
        <div class="kpi hero"><span class="eyebrow">Bagsakan Price Index</span><span class="v">${fmt(k.bpi, 1)}</span><span class="sub"><span>7d ${chg(k.bpi_7d)}</span><span>30d ${chg(k.bpi_30d)}</span><span>YoY ${chg(k.bpi_yoy)}</span></span></div>
        <div class="kpi"><span class="eyebrow">Monitored markets</span><span class="v">${k.markets}</span><span class="sub">daily prices from every bagsakan market</span></div>
        <div class="kpi"><span class="eyebrow">Commodities</span><span class="v">${k.commodities}</span><span class="sub">tracked in each market</span></div>
        <div class="kpi"><span class="eyebrow">Commodities this week</span><span class="v"><span class="up">${k.rising}</span><span class="flat"> · ${k.stable}</span><span class="down"> · ${k.falling}</span></span><span class="sub">rising · stable · falling</span></div>
        <div class="kpi"><span class="eyebrow">Price alerts · 7 days</span><span class="v">${k.alerts_7d}</span><span class="sub"><span class="pill bad">${k.high_alerts_7d} high</span><span class="pill warn">${k.alerts_medium_7d} medium</span><a href="#alerts">Review</a></span></div>
        <div class="kpi"><span class="eyebrow">Model performance · MAPE</span><span class="v">${fmt(k.best_mape, 1)}%</span><span class="sub"><span>MAE ${peso(k.best_mae)}</span><span>RMSE ${peso(k.best_rmse)}</span><span class="muted">${esc(k.best_model_label)}</span></span></div>
        <div class="kpi"><span class="eyebrow">Arrivals · 7 days</span><span class="v">${fmt(k.arrivals_7d / 1e6, 2)}M kg</span><span class="sub">${chg(-k.arrivals_chg)} supply vs last week</span></div>
      </section>
      <section class="grid g-main">
        <div class="card fill">
          <div class="card-head"><div><h2 id="chart-title">Bagsakan Price Index</h2><p id="chart-sub"></p></div>${rangeSeg("dash-range", range)}</div>
          <div class="toolbar chart-filters">
            <label class="field">Market<select class="input" id="dash-market" aria-label="Market">${marketSel}</select></label>
            <label class="field">Commodity<select class="input" id="dash-commodity" aria-label="Commodity">${commoditySel}</select></label>
          </div>
          <div id="chart-legend"></div>
          <div class="chips" id="cat-chips" style="margin-bottom:10px"></div>
          <div class="chart tall"><canvas id="c-bpi" aria-label="Dashboard price chart"></canvas></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>14-day outlook</h2><p>Predicted price, expected move and confidence from each series' best model</p></div><a class="small" href="#forecast">Forecast Lab</a></div>
          <div class="outlook">${d.outlook.map(outlookRow).join("")}</div>
        </div>
      </section>
      <section class="grid g2">
        ${["gainers", "losers"].map((key) => `<div class="card"><div class="card-head"><h2>${key === "gainers" ? "Top 5 increases" : "Top 5 decreases"} · 7 days</h2></div><div class="list">${d[key].map((g) => `<div class="list-row click" data-c="${g.id}" style="cursor:pointer"><div class="grow"><div class="t">${esc(g.name)}</div><div class="muted small">${esc(g.category)}</div></div>${spark(g.spark)}<div style="text-align:right;min-width:92px"><div class="num">${peso(g.price)}</div>${chg(g.chg_7d)}</div></div>`).join("")}</div></div>`).join("")}
      </section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Highest and lowest priced markets</h2><p>Average premium over the national price, across all commodities</p></div></div>
          <div class="grid g2" style="gap:18px"><div><div class="eyebrow">Highest priced</div><div class="list">${d.markets_rank.highest.map(rankRow).join("")}</div></div><div><div class="eyebrow">Lowest priced</div><div class="list">${d.markets_rank.lowest.map(rankRow).join("")}</div></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Latest price updates</h2><p>Biggest one-day moves across markets, as of ${fmtDate(d.as_of)}</p></div></div><div class="list">${d.updates.map(updateRow).join("")}</div></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Recent vendor submissions</h2><p>Latest price reports from bagsakan vendors, checked against the model</p></div>${S.user.role === "admin" ? '<a class="small" href="#reports">Vendor Reports</a>' : ""}</div>${recentTable}</section>
      <section class="card"><div class="card-head"><div><h2>Where it's cheaper today</h2><p>Each market's price vs. the national average. Green is cheaper, red is dearer.</p></div><div class="legend"><span><i style="background:var(--div-neg);height:10px"></i>−15% or less</span><span><i style="background:var(--div-mid);height:10px"></i>at average</span><span><i style="background:var(--div-pos);height:10px"></i>+15% or more</span></div></div>
        <div class="table-wrap"><table class="heat"><thead><tr><th></th>${d.heatmap.markets.map((m) => `<th title="${esc(S.meta.markets.find((x) => x.code === m)?.name)}">${m}</th>`).join("")}</tr></thead><tbody>
        ${d.heatmap.rows.map((r) => `<tr><td class="name">${esc(r.name)}</td>${r.cells.map((v) => `<td style="${heatStyle(v)}" title="${pctTxt(v)} vs national">${pctTxt(v, 0)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>
      <section class="grid g3">
        <div class="card"><div class="card-head"><h2>Latest alerts</h2><a class="small" href="#alerts">All alerts</a></div><div class="list">${d.alerts.length ? d.alerts.map(alertRow).join("") : '<div class="empty small">No alerts this week.</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>Events &amp; typhoons</h2><p>Last 150 days</p></div><div class="list">${d.events.slice(-9).reverse().map((e) => `<div class="list-row"><span class="pill ${e.type === "typhoon" ? "info" : e.type === "holiday" ? "accent" : "warn"}">${esc(e.type)}</span><div class="grow"><div class="t" title="${esc(e.name)}">${esc(e.name)}</div><div class="muted small">${shortDate(e.start)} – ${shortDate(e.end)}</div></div></div>`).join("")}</div></div>
        <div class="card"><div class="card-head"><div><h2>Daily arrivals</h2><p>Total kg delivered to all markets, 90 days</p></div></div><div class="chart short"><canvas id="c-arr"></canvas></div></div>
      </section>`;
    $$("[data-c]", page).forEach((el) => (el.onclick = () => { S.sel.c = +el.dataset.c; lsSet("selC", S.sel.c); go("commodity"); }));
    const drawChips = () => { $("#cat-chips").innerHTML = cats.map((c, i) => `<button class="chip ${on.has(c) ? "on" : ""}" data-cat="${esc(c)}"><span class="sw" style="background:${colors[i]}"></span>${esc(c)}</button>`).join(""); $$("#cat-chips .chip").forEach((b) => (b.onclick = () => { on.has(b.dataset.cat) ? on.delete(b.dataset.cat) : on.add(b.dataset.cat); lsSet("dashCats", [...on]); drawChips(); draw(); })); };
    let chart;
    // the main chart: the price index (optionally for one market) or one commodity's actual vs. forecast
    const draw = async () => {
      const cd = await api(`/api/dashboard/chart?commodity_id=${commodity}&market_id=${market}&days=${range}`);
      chart && chart.destroy(); S.charts = S.charts.filter((c) => c !== chart);
      if (cd.mode === "index") {
        $("#chart-title").textContent = market ? `Bagsakan Price Index · ${mName(market)}` : "Bagsakan Price Index";
        $("#chart-sub").textContent = market ? "Price index of this market's commodities. Dec 2024 = 100." : "Geometric mean of all commodities, volume-weighted across markets. Dec 2024 = 100.";
        $("#chart-legend").innerHTML = legendHtml([["All commodities", cssVar("--fg")]]);
        drawChips();
        const ds = [line("All commodities", cd.values, cssVar("--fg"), { borderWidth: 2.5 })];
        cats.forEach((c, i) => on.has(c) && ds.push(line(c, cd.categories[c], colors[i], { borderWidth: 1.5 })));
        chart = mkChart($("#c-bpi"), { type: "line", data: { labels: cd.dates, datasets: ds }, options: baseOptions((v) => fmt(v, 0)) });
      } else {
        $("#chart-title").textContent = `${cd.commodity.name} · ${market ? mName(market) : "national average"}`;
        $("#chart-sub").textContent = market ? "Actual prices, the best model's 28-day backtest, and its 30-day forecast with the 80% band." : "National average. The forecast is the mean of the market forecasts, with the 80% band.";
        $("#chart-legend").innerHTML = legendHtml([["Actual", cssVar("--fg")], ["Backtest", cssVar("--muted"), true], ["Forecast", cssVar("--primary"), true]]);
        $("#cat-chips").innerHTML = "";
        const hist = cd.dates, fd = cd.forecast_dates, nH = hist.length, nF = fd.length, pad = (len) => Array(len).fill(null);
        const bt = pad(nH + nF);
        cd.backtest_dates.forEach((dt, t) => { const idx = hist.indexOf(dt); if (idx >= 0) bt[idx] = cd.backtest[t]; });
        const last = cd.actual[nH - 1];
        const ds = [
          line("Actual", [...cd.actual, ...pad(nF)], cssVar("--fg"), { borderWidth: 2 }),
          line("80% low", [...pad(nH - 1), last, ...cd.lower], cssVar("--primary"), { borderWidth: 0, noTip: true, pointHoverRadius: 0 }),
          line("80% high", [...pad(nH - 1), last, ...cd.upper], cssVar("--primary"), { borderWidth: 0, fill: "-1", backgroundColor: alpha(cssVar("--primary"), 0.14), noTip: true, pointHoverRadius: 0 }),
          line("Backtest", bt, cssVar("--muted"), { borderWidth: 1.6, borderDash: [5, 4] }),
          line("Forecast", [...pad(nH - 1), last, ...cd.forecast], cssVar("--primary"), { borderWidth: 2.2, borderDash: [6, 4] }),
        ];
        chart = mkChart($("#c-bpi"), { type: "line", data: { labels: [...hist, ...fd], datasets: ds }, options: baseOptions() });
      }
    };
    $("#dash-market").onchange = (e) => { market = +e.target.value; lsSet("dashMarket", market); draw(); };
    $("#dash-commodity").onchange = (e) => { commodity = +e.target.value; lsSet("dashCommodity", commodity); draw(); };
    bindSeg("dash-range", (v) => { range = v; lsSet("dashRange", v); draw(); });
    draw().catch(() => { $("#chart-sub").textContent = "Chart data is not available. If you just updated the app, restart the server (python app.py)."; });
    const ao = baseOptions((v) => fmt(v / 1e3, 0) + "t");
    mkChart($("#c-arr"), { type: "bar", data: { labels: d.arrivals.dates, datasets: [{ label: "Arrivals (kg)", data: d.arrivals.values, backgroundColor: alpha(cssVar("--s1"), 0.8), borderRadius: 2, barPercentage: 0.9, categoryPercentage: 1 }] }, options: { ...ao, plugins: { ...ao.plugins, tooltip: { ...ao.plugins.tooltip, callbacks: { label: (c) => ` ${fmt(c.raw, 0)} kg` } } } } });
  }
  function heatStyle(v) {
    if (v == null) return "";
    const t = Math.max(-1, Math.min(1, v / 15));
    const col = t < 0 ? "--div-neg" : "--div-pos";
    const strong = Math.abs(t) > 0.55;
    return `background:color-mix(in srgb, var(${col}) ${Math.round(Math.abs(t) * 80)}%, var(--div-mid));${strong ? "color:#fff;" : ""}`;
  }
  const alertRow = (a) => `<div class="list-row"><span class="sev ${a.severity === "high" ? "high" : ""}"></span><div class="grow"><div class="t">${esc(a.commodity)} · ${esc(a.market)}</div><div class="muted small" title="${esc(a.cause)}">${shortDate(a.date)} · ${esc(a.cause)}</div></div>${chg(a.change_pct)}</div>`;

  // ------------------------------------------------------------------ price board
  async function pageBoard(page) {
    let market = lsGet("boardMarket", 0), days = lsGet("boardDays", "1"), cat = lsGet("boardCat", "All"),
      com = lsGet("boardCom", 0), sort = lsGet("boardSort", "none"), view = lsGet("boardView", "avg");
    const d = await api(`/api/board?market_id=${market}&days=${days}`);
    const sortFns = { high: (a, b) => b.overall_avg - a.overall_avg, low: (a, b) => a.overall_avg - b.overall_avg,
      up: (a, b) => b.chg_7d - a.chg_7d, down: (a, b) => a.chg_7d - b.chg_7d };
    const marketOpts = `<option value="0" ${market ? "" : "selected"}>All markets (national)</option>${marketOptions(market)}`;
    const comOpts = `<option value="0" ${com ? "" : "selected"}>All commodities</option>${commodityOptions(com)}`;
    const catOpts = ["All", ...S.meta.categories].map((c) => `<option value="${esc(c)}" ${c === cat ? "selected" : ""}>${esc(c === "All" ? "All categories" : c)}</option>`).join("");
    const sortOpts = [["none", "Default order"], ["high", "Highest price"], ["low", "Lowest price"], ["up", "Largest price increase (7 days)"], ["down", "Largest price decrease (7 days)"]]
      .map(([v, l]) => `<option value="${v}" ${v === sort ? "selected" : ""}>${l}</option>`).join("");
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Presyo ngayon · ${fmtDate(d.as_of)}</div><h1>Bagsakan Price Board</h1><p>Wholesale prices per kilogram (eggs per tray of 30), ${market ? `at ${esc(mName(market))}` : "as a national average"}. The cheapest market for each commodity is highlighted. Click a row for its history, market comparison and forecast.</p></div>
      ${!DEMO ? '<a class="btn sm" href="/api/export.csv">Export CSV</a>' : ""}</div>
      <section class="card board-filters">
        <div class="form-grid">
          <label class="field">Bagsakan market<select class="input" id="bf-market">${marketOpts}</select></label>
          <label class="field">Commodity<select class="input" id="bf-com">${comOpts}</select></label>
          <label class="field">Category<select class="input" id="bf-cat">${catOpts}</select></label>
          <label class="field">Sort by<select class="input" id="bf-sort">${sortOpts}</select></label>
        </div>
        <div class="toolbar">${rangeSeg("bf-days", String(days), [["1", "1 day"], ["7", "7 days"], ["30", "30 days"]])}${rangeSeg("b-view", view, [["avg", "Market average"], ["range", "Low–High"], ["compare", "Market comparison"], ["summary", "Price summary"]])}</div>
      </section>
      <div class="card"><div class="table-wrap"><table class="board-table"><thead id="b-head"></thead><tbody id="b-body"></tbody></table></div></div>`;
    const summaryHead = ["Lowest wholesale", "Highest wholesale", "Average wholesale", "Price difference", "Previous recorded", "Current recorded", "Last updated", "Unit"];
    const marketCell = (r, m) => {
      if (view === "range") return `<td class="n num">${fmt(m.low, 0)}–${fmt(m.high, 0)}</td>`;
      if (view === "compare") return `<td class="n">${chg((m.avg / r.current - 1) * 100)}</td>`;
      return `<td class="n num"><span class="${m.market_id === r.cheapest_market_id ? "cell-best" : ""}" style="padding:2px 6px">${fmt(m.avg)}</span><div>${chg(m.chg_7d)}</div></td>`;
    };
    const draw = () => {
      const rows = d.rows.filter((r) => (cat === "All" || r.category === cat) && (!com || r.id === com));
      if (sortFns[sort]) rows.sort(sortFns[sort]);
      const common = `<th>Commodity</th><th class="n">Overall average</th><th>30-day trend</th><th class="n">1-day change</th><th class="n">7-day change</th>`;
      $("#b-head").innerHTML = `<tr>${common}${view === "summary" ? summaryHead.map((h) => `<th class="n">${h}</th>`).join("") : d.markets.map((m) => `<th class="n mk" title="${esc(m.name)}">${esc(m.name)}</th>`).join("")}</tr>`;
      $("#b-body").innerHTML = rows.map((r) => `<tr class="click" data-c="${r.id}"><td><strong>${esc(r.name)}</strong><div class="muted small">${esc(r.category)} · per ${esc(r.unit)}</div></td>
        <td class="n num"><strong>${fmt(r.overall_avg)}</strong></td><td>${spark(r.spark)}</td><td class="n">${chg(r.chg_1d)}</td><td class="n">${chg(r.chg_7d)}</td>
        ${view === "summary"
          ? [r.lowest, r.highest, r.overall_avg, r.difference, r.previous, r.current].map((v) => `<td class="n num">${peso(v)}</td>`).join("") + `<td class="n small">${shortDate(r.last_updated)}</td><td class="n small">per ${esc(r.unit)}</td>`
          : r.markets.map((m) => marketCell(r, m)).join("")}</tr>`).join("")
        || `<tr><td colspan="20" class="empty">No commodities match these filters.</td></tr>`;
      $$("#b-body tr[data-c]").forEach((tr) => (tr.onclick = () => { S.sel.c = +tr.dataset.c; lsSet("selC", S.sel.c); go("commodity"); }));
    };
    draw();
    $("#bf-market").onchange = (e) => { market = +e.target.value; lsSet("boardMarket", market); route(); };
    $("#bf-com").onchange = (e) => { com = +e.target.value; lsSet("boardCom", com); draw(); };
    $("#bf-cat").onchange = (e) => { cat = e.target.value; lsSet("boardCat", cat); draw(); };
    $("#bf-sort").onchange = (e) => { sort = e.target.value; lsSet("boardSort", sort); draw(); };
    bindSeg("bf-days", (v) => { days = v; lsSet("boardDays", v); route(); });
    bindSeg("b-view", (v) => { view = v; lsSet("boardView", v); draw(); });
  }

  // ------------------------------------------------------------------ bagsakan vendor dashboard
  async function pageVendor(page) {
    const d = await api("/api/vendor/dashboard");
    const mk = d.market;
    const subTable = (rows, empty) => rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Commodity</th><th class="n">Reported</th><th class="n">Range</th><th>Check</th><th>Status</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="small num">${shortDate(r.date)}</td><td><strong>${esc(r.commodity)}</strong>${r.market ? `<div class="muted small">${esc(r.market)}</div>` : ""}</td><td class="n num">${peso(r.price_avg)}</td><td class="n num small">${fmt(r.price_low)}–${fmt(r.price_high)}</td><td>${verdictPill(r.verdict)}</td><td>${statusPill(r.status)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty small">${empty}</div>`;
    const pending = d.submissions.filter((r) => r.status === "pending");
    page.innerHTML = `
      <div class="page-head"><div><div class="eyebrow">Bagsakan Vendor Dashboard</div><h1>Magandang araw, ${esc(S.user.display_name.split(" ")[0])}</h1><p>Report today's wholesale prices at your market. The system checks each report against the model's expected price, and the market office approves it onto the board.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">My market</span><span class="v" style="font-size:1.25rem">${mk ? esc(mk.name) : "Not assigned"}</span><span class="sub">${mk ? esc(mk.city) : "Ask the market office to assign a market"}</span></div>
        <div class="kpi"><span class="eyebrow">Pending submissions</span><span class="v">${d.counts.pending}</span><span class="sub">waiting for verification</span></div>
        <div class="kpi"><span class="eyebrow">Verified prices</span><span class="v">${d.counts.verified}</span><span class="sub">approved at this market</span></div>
        <div class="kpi"><span class="eyebrow">My price submissions</span><span class="v">${d.counts.submissions}</span><span class="sub">all reports from this account</span></div>
      </section>
      <section class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>Pending submissions</h2><p>Reports waiting for verification</p></div></div>${subTable(pending, "No pending submissions.")}</div>
        <div class="card"><div class="card-head"><div><h2>Submit new price</h2><p>Enter today's wholesale range at your stall</p></div></div>
          <form id="vd-form" class="vd-form">
            <label class="field">Commodity<select class="input" id="vd-c">${commodityOptions(S.sel.c)}</select></label>
            <label class="field">Low (₱)<input class="input" id="vd-lo" type="number" step="0.25" min="0.25" required></label>
            <label class="field">Average (₱)<input class="input" id="vd-avg" type="number" step="0.25" min="0.25" required></label>
            <label class="field">High (₱)<input class="input" id="vd-hi" type="number" step="0.25" min="0.25" required></label>
            <button class="btn primary" type="submit">Submit price</button>
          </form>
          <div id="vd-check" class="note-box" style="margin-top:12px">Enter an average price to see the model's check.</div>
        </div>
      </section>
      <section class="card"><div class="card-head"><div><h2>My price submissions</h2><p>Everything you have reported, newest first</p></div></div>${subTable(d.submissions, "You haven't submitted any prices yet.")}</section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Verified prices</h2><p>Approved records at ${mk ? esc(mk.name) : "your market"}</p></div></div>${subTable(d.verified, "No verified prices yet.")}</div>
        <div class="card"><div class="card-head"><div><h2>Recent price updates</h2><p>Biggest one-day moves at your market, as of ${fmtDate(d.as_of)}</p></div></div><div class="list">${d.updates.length ? d.updates.map((u) => `<div class="list-row"><div class="grow"><div class="t">${esc(u.commodity)}</div><div class="muted small">${peso(u.price)}/${esc(u.unit)}</div></div>${chg(u.chg_1d)}</div>`).join("") : '<div class="empty small">No market data.</div>'}</div></div>
      </section>`;
    let timer;
    const check = () => { clearTimeout(timer); const v = +$("#vd-avg").value; if (!v) return; timer = setTimeout(async () => { try { const r = await api(`/api/reports/validate?commodity_id=${$("#vd-c").value}&price_avg=${v}`); $("#vd-check").innerHTML = `${verdictPill(r.verdict)} Model expects about <strong>${peso(r.expected)}</strong> for ${fmtDate(r.date)}. Your price is ${fmt(Math.abs(r.z), 1)} standard deviations ${r.z > 0 ? "above" : "below"} that.`; } catch (e) { $("#vd-check").textContent = e.message; } }, 250); };
    $("#vd-avg").oninput = check; $("#vd-c").onchange = check;
    $("#vd-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/reports", { method: "POST", body: { commodity_id: +$("#vd-c").value, price_low: +$("#vd-lo").value, price_avg: +$("#vd-avg").value, price_high: +$("#vd-hi").value } }); toast(`Report submitted (${r.validation.verdict})`); route(); } catch (er) { toast(er.message); } };
  }

  // ------------------------------------------------------------------ shared helpers (master data, supply, reports)
  const ROLE_LABEL = { admin: "Market Administrator", supplier: "Bagsakan Vendor", store_owner: "Market Price Monitor" };
  const isAdmin = () => S.user.role === "admin";
  const tint = (c, a) => (c.startsWith("#") ? alpha(c, a) : c);
  const kgTxt = (v) => (v == null ? "–" : fmt(v, 0) + " kg");
  const monthName = (m) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  const verdictPill = (v) => `<span class="pill ${v === "consistent" ? "good" : v === "unusual" ? "warn" : "bad"}">${v === "consistent" ? "✓" : "!"} ${esc(v)}</span>`;
  const statusPill = (s) => `<span class="pill ${s === "approved" ? "good" : s === "rejected" ? "bad" : "accent"}">${esc(s)}</span>`;
  const activeStatus = (s) => (s === "active" ? '<span class="pill good">active</span>' : `<span class="pill">${esc(s)}</span>`);
  const sevPill = (s) => `<span class="pill ${s === "high" ? "bad" : "warn"}">${esc(s)}</span>`;
  const todayIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const rowActions = (html) => `<div class="row-actions">${html}</div>`;
  // catalog pickers list every commodity and market, including archived, inactive or not-yet-analysed ones
  const optionsByCategory = (items, sel) => [...new Set(items.map((c) => c.category))].sort().map((cat) => `<optgroup label="${esc(cat)}">${items.filter((c) => c.category === cat).map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}${c.status === "archived" ? " (archived)" : ""}</option>`).join("")}</optgroup>`).join("");
  const mktOptions = (items, sel, allLabel = null) => (allLabel ? `<option value="0">${allLabel}</option>` : "") + items.map((m) => `<option value="${m.id}" ${m.id === sel ? "selected" : ""}>${esc(m.name)}${m.status === "inactive" ? " (inactive)" : ""}</option>`).join("");
  const catalogCommodities = async () => (await api("/api/catalog/commodities?status=all")).items;
  const catalogMarkets = async () => (await api("/api/catalog/markets?status=all")).items;
  function downloadCsv(name, columns, rows) {
    const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const text = [columns.map((c) => cell(c.label)).join(","), ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(","))].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  // print / save as PDF: the browser prints the print-only block (see the print rules in styles.css)
  function printReport(title, sub, html) {
    let el = $("#print-area");
    if (!el) { el = document.createElement("div"); el.id = "print-area"; el.className = "print-area"; el.setAttribute("aria-hidden", "true"); document.body.appendChild(el); }
    el.innerHTML = `<h1>${esc(title)}</h1><p>${esc(sub)}</p>${html}`;
    window.print();
  }
  const cellTxt = (col, v) => (col.kind === "money" ? (v == null ? "–" : peso(v)) : col.kind === "pct" ? (v == null ? "–" : pctTxt(v, 1)) : col.kind === "int" ? (v == null ? "–" : fmt(v, 0)) : col.kind === "num" ? (v == null ? "–" : fmt(v, 1)) : esc(v ?? "–"));
  const tableHtml = (columns, rows) => `<table><thead><tr>${columns.map((c) => `<th${c.kind && c.kind !== "text" ? ' class="n"' : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${columns.map((c) => `<td${c.kind && c.kind !== "text" ? ' class="n num"' : ""}>${cellTxt(c, r[c.key])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

  // ------------------------------------------------------------------ commodities (master data)
  async function pageCommodities(page) {
    const L = await api("/api/catalog/commodities?status=all");
    const admin = isAdmin();
    let q = "", cat = "", status = lsGet("comStatus", "active");
    const counts = { active: 0, archived: 0 };
    L.items.forEach((c) => counts[c.status]++);
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Master data · commodities</div><h1>Commodities</h1><p>${admin ? "The products on the price board. Register new commodities, edit their details, or archive one: archived items leave the board and new entries, and their price history is kept." : "The products on the price board, with their categories, units and price history. Only the market administrator changes this list."}</p></div>
      ${admin ? '<div class="toolbar"><button class="btn primary" id="c-add">Add commodity</button></div>' : ""}</div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Active</span><span class="v">${counts.active}</span><span class="sub">${counts.archived} archived</span></div>
        <div class="kpi"><span class="eyebrow">In analytics</span><span class="v">${L.items.filter((c) => c.in_analytics).length}</span><span class="sub">with full price history</span></div>
        <div class="kpi"><span class="eyebrow">Categories</span><span class="v">${L.categories.length}</span><span class="sub">commodity groups</span></div>
        <div class="kpi"><span class="eyebrow">Units</span><span class="v">${L.units.length}</span><span class="sub">${esc(L.units.join(", "))}</span></div>
      </section>
      <div id="c-form-slot"></div>
      <section class="card"><div class="card-head"><div class="toolbar"><input class="input" id="c-q" placeholder="Search name, code or category" aria-label="Search commodities"><select class="input" id="c-cat" aria-label="Category"><option value="">All categories</option>${L.categories.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div>
        ${rangeSeg("c-status", status, [["active", "Active"], ["archived", "Archived"], ["all", "All"]])}</div>
        <div class="table-wrap"><table><thead><tr><th>Commodity</th><th>Category</th><th>Unit</th><th class="n">Latest average</th><th>Analytics</th><th>Status</th><th></th></tr></thead><tbody id="c-body"></tbody></table></div></section>`;
    const rows = () => {
      const items = L.items.filter((c) => (status === "all" || c.status === status) && (!cat || c.category === cat)
        && (!q || `${c.name} ${c.code} ${c.category}`.toLowerCase().includes(q.toLowerCase())));
      $("#c-body").innerHTML = items.length ? items.map((c) => `<tr><td><strong>${esc(c.name)}</strong><div class="muted small mono">${esc(c.code)}</div></td><td>${esc(c.category)}</td><td>${esc(c.unit)}</td>
        <td class="n num">${c.price == null ? '<span class="muted">no prices yet</span>' : peso(c.price) + `<div class="muted small">${shortDate(c.last_date)} · ${c.markets} markets</div>`}</td>
        <td>${c.in_analytics ? '<span class="pill good">in analytics</span>' : '<span class="pill">no history yet</span>'}</td><td>${activeStatus(c.status)}</td>
        <td class="n">${rowActions(`<button class="btn sm" data-view="${c.id}">View</button>${admin ? `<button class="btn sm" data-edit="${c.id}">Edit</button><button class="btn sm" data-arch="${c.id}">${c.status === "active" ? "Archive" : "Restore"}</button>` : ""}`)}</td></tr>`).join("")
        : '<tr><td colspan="7" class="empty">No commodities match these filters.</td></tr>';
      $$("[data-view]", page).forEach((b) => (b.onclick = () => { S.sel.c = +b.dataset.view; lsSet("selC", S.sel.c); go("commodity"); }));
      $$("[data-edit]", page).forEach((b) => (b.onclick = () => openForm(L.items.find((c) => c.id === +b.dataset.edit))));
      $$("[data-arch]", page).forEach((b) => (b.onclick = async () => {
        const c = L.items.find((x) => x.id === +b.dataset.arch), next = c.status === "active" ? "archived" : "active";
        try { await api(`/api/catalog/commodities/${c.id}`, { method: "PUT", body: { status: next } }); toast(next === "archived" ? `${c.name} archived. Its history is kept.` : `${c.name} restored`); route(); } catch (e) { toast(e.message); }
      }));
    };
    const openForm = (c) => {
      const slot = $("#c-form-slot");
      slot.innerHTML = `<section class="card"><div class="card-head"><h2>${c ? "Edit " + esc(c.name) : "Add commodity"}</h2></div><form id="c-form" class="form-grid">
        <label class="field">Commodity name<input id="cf-name" required maxlength="80" value="${esc(c ? c.name : "")}"></label>
        <label class="field">Category<input id="cf-cat" list="cf-cats" required maxlength="60" value="${esc(c ? c.category : "")}"><datalist id="cf-cats">${L.categories.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
        <label class="field">Commodity code<input id="cf-code" maxlength="12" placeholder="${c ? "" : "auto, e.g. TOM"}" value="${esc(c ? c.code : "")}" ${c ? "" : ""}></label>
        <label class="field">Unit<select id="cf-unit">${L.units.map((u) => `<option ${c && c.unit === u ? "selected" : ""}>${u}</option>`).join("")}</select></label>
        <label class="field">Status<select id="cf-status"><option value="active" ${!c || c.status === "active" ? "selected" : ""}>Active</option><option value="archived" ${c && c.status === "archived" ? "selected" : ""}>Archived</option></select></label>
        <label class="field" style="grid-column:1/-1">Description<input id="cf-desc" maxlength="300" placeholder="e.g. Fresh tomato, sold by the kilo" value="${esc(c ? c.description : "")}"></label>
        <div class="form-actions" style="grid-column:1/-1"><button class="btn primary" type="submit">${c ? "Save changes" : "Add commodity"}</button><button class="btn" type="button" id="cf-cancel">Cancel</button></div></form></section>`;
      $("#cf-cancel").onclick = () => (slot.innerHTML = "");
      $("#c-form").onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: $("#cf-name").value, category: $("#cf-cat").value, code: $("#cf-code").value, unit: $("#cf-unit").value, status: $("#cf-status").value, description: $("#cf-desc").value };
        try { await api(c ? `/api/catalog/commodities/${c.id}` : "/api/catalog/commodities", { method: c ? "PUT" : "POST", body }); toast(c ? "Commodity saved" : "Commodity added. It appears in analytics once its price history is loaded."); route(); }
        catch (err) { toast(err.message); }
      };
      $("#cf-name").focus();
    };
    if ($("#c-add")) $("#c-add").onclick = () => openForm(null);
    $("#c-q").oninput = (e) => { q = e.target.value.trim(); rows(); };
    $("#c-cat").onchange = (e) => { cat = e.target.value; rows(); };
    bindSeg("c-status", (v) => { status = v; lsSet("comStatus", v); rows(); });
    rows();
  }

  // ------------------------------------------------------------------ commodity details + price history
  async function pageCommodity(page) {
    const id = S.sel.c;
    const [info, hist, list] = await Promise.all([api(`/api/catalog/commodities/${id}`), api(`/api/catalog/commodities/${id}/history?days=30`), catalogCommodities()]);
    const c = info.commodity;
    const analytic = info.in_analytics ? await api(`/api/commodity/${id}`) : null;
    const canForecast = S.user.role !== "supplier";
    let range = lsGet("comRange", "365"), histDays = 30, histMarket = 0;
    const codes = analytic ? Object.keys(analytic.series) : [];
    const colors = SERIES();
    const hidden = new Set();
    const st = analytic && analytic.stats;
    const head = analytic
      ? `Cheapest today at <strong>${esc(st.cheapest_market)}</strong> (${peso(st.cheapest_price)}). Best months to buy: <strong>${analytic.best_months.map((m) => monthName(m)).join(", ")}</strong>.`
      : "This commodity has no full price history in the dataset yet, so forecasts, comparisons and the price board don't include it. Recorded prices appear in the history below.";
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">${esc(c.category)} · per ${esc(c.unit)} · ${esc(c.status)}</div><h1>${esc(c.name)}</h1><p>${head}</p></div>
      <div class="toolbar"><select class="input" id="c-sel" aria-label="Commodity">${optionsByCategory(list, id)}</select>${analytic ? `<button class="btn" id="c-watch">Watch price</button>` : ""}${isAdmin() ? '<button class="btn" id="c-edit">Edit details</button>' : ""}</div></div>
      <section class="card"><div class="card-head"><h2>Details</h2></div><dl class="kv">
        <dt>Commodity code</dt><dd class="mono">${esc(c.code)}</dd><dt>Category</dt><dd>${esc(c.category)}</dd><dt>Unit</dt><dd>${esc(c.unit)}</dd>
        <dt>Status</dt><dd>${activeStatus(c.status)}</dd><dt>Description</dt><dd>${c.description ? esc(c.description) : '<span class="muted">Not yet written</span>'}</dd>
        <dt>Latest recorded date</dt><dd>${info.as_of ? fmtDate(info.as_of) : '<span class="muted">No prices yet</span>'}</dd>
        <dt>Analytics</dt><dd>${info.in_analytics ? '<span class="pill good">in analytics</span>' : '<span class="pill">no full history yet</span>'}</dd></dl></section>
      ${analytic ? `<section class="kpis">
        <div class="kpi hero"><span class="eyebrow">National average</span><span class="v">${peso(st.price)}</span><span class="sub"><span>7d ${chg(st.chg_7d)}</span><span>30d ${chg(st.chg_30d)}</span></span></div>
        <div class="kpi"><span class="eyebrow">Year on year</span><span class="v">${chg(st.chg_yoy)}</span><span class="sub">vs same day last year</span></div>
        <div class="kpi"><span class="eyebrow">52-week range</span><span class="v" style="font-size:1.15rem">${peso(st.low_52w, 0)} – ${peso(st.high_52w, 0)}</span><span class="sub">low – high</span></div>
        <div class="kpi"><span class="eyebrow">Volatility</span><span class="v">${fmt(st.volatility, 1)}%</span><span class="sub">annualised, last 90 days</span></div>
        <div class="kpi"><span class="eyebrow">Typhoon impact</span><span class="v">+${fmt(st.typhoon_impact_per_signal, 1)}%</span><span class="sub">per signal level, measured in data</span></div>
        <div class="kpi"><span class="eyebrow">Retail over wholesale</span><span class="v">${pctTxt(st.retail_markup, 0)}</span><span class="sub">palengke price today</span></div></section>
      <section class="card"><div class="card-head"><div><h2>Wholesale price by market</h2><p>Daily average price. Click a market to hide or show it.</p></div>${rangeSeg("c-range", range)}</div>
        <div class="chips" id="c-mk" style="margin-bottom:10px"></div><div class="chart tall"><canvas id="c-mk-chart"></canvas></div></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Seasonality</h2><p>Average % above or below the 2-month trend, by month</p></div></div><div class="chart short"><canvas id="c-season"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Wholesale vs. palengke retail</h2><p>National averages, last 180 days</p></div></div>${legendHtml([["Wholesale", cssVar("--s1")], ["Retail", cssVar("--s2")]])}<div class="chart short"><canvas id="c-retail"></canvas></div></div>
      </section>
      <section class="card"><div class="card-head"><h2>Markets</h2>${canForecast ? "<p>Best model per market, chosen by 28-day backtest error</p>" : ""}</div><div class="table-wrap"><table><thead><tr><th>Market</th><th class="n">Price</th><th class="n">7d</th><th class="n">vs national</th>${canForecast ? '<th>Best model</th><th class="n">Next 2 weeks</th><th></th>' : ""}</tr></thead><tbody>
        ${analytic.markets.map((m) => `<tr><td><strong>${esc(m.name)}</strong></td><td class="n num">${peso(m.price)}</td><td class="n">${chg(m.chg_7d)}</td><td class="n">${chg(m.vs_national)}</td>${canForecast ? `<td><span class="pill">${m.best_model}</span> <span class="muted small">${fmt(m.best_mape, 1)}% MAPE</span></td><td class="n">${chg(m.forecast_14d)}</td><td class="n"><button class="btn sm" data-fm="${m.market_id}">Forecast</button></td>` : ""}</tr>`).join("")}</tbody></table></div></section>` : ""}
      <section class="card"><div class="card-head"><div><h2>Price history by market</h2><p id="h-sub"></p></div><div class="toolbar">
        <select class="input" id="h-m" aria-label="Market">${mktOptions(hist.markets, 0, "All markets")}</select>${rangeSeg("h-days", "30", [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]])}
        <button class="btn" id="h-csv">Export CSV</button></div></div>
        <div class="table-wrap" id="h-wrap"></div></section>`;
    $("#c-sel").onchange = (e) => { S.sel.c = +e.target.value; lsSet("selC", S.sel.c); route(); };
    if ($("#c-edit")) $("#c-edit").onclick = () => { go("commodities"); };
    if ($("#c-watch")) $("#c-watch").onclick = () => { S.prefill = { c: c.id, m: analytic.markets[0].market_id, price: st.price }; go("watchlist"); };
    $$("[data-fm]", page).forEach((b) => (b.onclick = () => { S.sel.m = +b.dataset.fm; lsSet("selM", S.sel.m); go("forecast"); }));
    const renderHistory = (h) => {
      const ms = h.markets.filter((m) => !histMarket || m.id === histMarket);
      $("#h-sub").textContent = h.as_of ? `Last ${histDays} days up to ${fmtDate(h.as_of)} · PHP per ${c.unit}` : "No prices recorded yet";
      const rows = h.rows.slice(0, histDays);
      $("#h-wrap").innerHTML = rows.length ? `<table><thead><tr><th>Date</th>${ms.map((m) => `<th class="n">${esc(m.code)}</th>`).join("")}</tr></thead><tbody>
        ${rows.map((r) => `<tr><td class="small num" style="white-space:nowrap">${r.date}</td>${ms.map((m) => `<td class="n num">${r.prices[m.id] ? fmt(r.prices[m.id].avg) : '<span class="muted">–</span>'}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        : '<div class="empty">No recorded prices for this commodity yet.</div>';
      $("#h-csv").onclick = () => downloadCsv(`${c.code}-price-history.csv`, [{ key: "date", label: "Date" }, ...ms.map((m) => ({ key: m.code, label: m.code + " (PHP)" }))],
        rows.map((r) => ({ date: r.date, ...Object.fromEntries(ms.map((m) => [m.code, r.prices[m.id] ? r.prices[m.id].avg : ""])) })));
    };
    renderHistory(hist);
    $("#h-m").onchange = (e) => { histMarket = +e.target.value; renderHistory(hist); };
    bindSeg("h-days", async (v) => { histDays = +v; const h = await api(`/api/catalog/commodities/${id}/history?days=${v}`); hist.rows = h.rows; hist.markets = h.markets; hist.as_of = h.as_of; renderHistory(hist); });
    if (!analytic) return;
    let chart;
    const draw = () => {
      chart && chart.destroy(); S.charts = S.charts.filter((x) => x !== chart);
      const n = +range;
      chart = mkChart($("#c-mk-chart"), { type: "line", data: { labels: analytic.dates.slice(-n), datasets: codes.filter((k) => !hidden.has(k)).map((k) => line(k, analytic.series[k].slice(-n), colors[codes.indexOf(k)], { borderWidth: 1.6 })) }, options: baseOptions() });
    };
    const chips = () => { $("#c-mk").innerHTML = codes.map((k, i) => `<button class="chip ${hidden.has(k) ? "" : "on"}" data-k="${k}"><span class="sw" style="background:${colors[i]}"></span>${esc(S.meta.markets.find((m) => m.code === k).name)}</button>`).join(""); $$("#c-mk .chip").forEach((b) => (b.onclick = () => { hidden.has(b.dataset.k) ? hidden.delete(b.dataset.k) : hidden.add(b.dataset.k); chips(); draw(); })); };
    chips(); draw();
    bindSeg("c-range", (v) => { range = v; lsSet("comRange", v); draw(); });
    const so = baseOptions((v) => (v > 0 ? "+" : "") + fmt(v, 0) + "%");
    so.interaction = { mode: "nearest", intersect: true };
    mkChart($("#c-season"), { type: "bar", data: { labels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(monthName), datasets: [{ label: "vs trend", data: analytic.seasonality, backgroundColor: analytic.seasonality.map((v) => (v < 0 ? cssVar("--div-neg") : cssVar("--div-pos"))), borderRadius: 4, barPercentage: 0.7 }] }, options: { ...so, plugins: { ...so.plugins, tooltip: { ...so.plugins.tooltip, callbacks: { label: (x) => ` ${pctTxt(x.raw)} vs trend` } } } } });
    mkChart($("#c-retail"), { type: "line", data: { labels: analytic.dates.slice(-180), datasets: [line("Wholesale", analytic.national.slice(-180), cssVar("--s1")), line("Retail", analytic.retail.slice(-180), cssVar("--s2"))] }, options: baseOptions() });
  }
  const todayLine = (idx) => ({ id: "today", afterDatasetsDraw(chart) {
    const x = chart.scales.x.getPixelForValue(idx), { top, bottom } = chart.chartArea, ctx = chart.ctx;
    ctx.save(); ctx.strokeStyle = cssVar("--faint"); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.fillStyle = cssVar("--muted"); ctx.font = "600 11px " + cssVar("--f-body"); ctx.fillText("Today", x + 4, top + 12); ctx.restore(); } });

  // ------------------------------------------------------------------ bagsakan markets (master data)
  async function pageMarkets(page) {
    const L = await api("/api/catalog/markets?status=all");
    const admin = isAdmin();
    let q = "", status = lsGet("mktStatus", "all");
    const counts = { active: 0, inactive: 0 };
    L.items.forEach((m) => counts[m.status]++);
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Master data · bagsakan markets</div><h1>Bagsakan Markets</h1><p>${admin ? "Register bagsakan markets, edit their information, and activate or deactivate them. An inactive market leaves the board and comparisons, and its vendors can't submit prices." : "The bagsakan markets, their location and their coverage. Only the market administrator changes this list."}</p></div>
      ${admin ? '<div class="toolbar"><button class="btn primary" id="m-add">Add market</button></div>' : ""}</div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Active markets</span><span class="v">${counts.active}</span><span class="sub">${counts.inactive} inactive</span></div>
        <div class="kpi"><span class="eyebrow">In analytics</span><span class="v">${L.items.filter((m) => m.in_analytics).length}</span><span class="sub">with full price history</span></div>
        <div class="kpi"><span class="eyebrow">Vendor accounts</span><span class="v">${L.items.reduce((s, m) => s + m.vendors, 0)}</span><span class="sub">assigned to a market</span></div></section>
      <div id="m-form-slot"></div>
      <section class="card"><div class="card-head"><div class="toolbar"><input class="input" id="m-q" placeholder="Search name, code, municipality or province" aria-label="Search markets"></div>
        ${rangeSeg("m-status", status, [["all", "All"], ["active", "Active"], ["inactive", "Inactive"]])}</div>
        <div class="table-wrap"><table><thead><tr><th>Market</th><th>Location</th><th class="n">Commodities priced</th><th class="n">Vendors</th><th>Analytics</th><th>Status</th><th></th></tr></thead><tbody id="m-body"></tbody></table></div></section>`;
    const rows = () => {
      const items = L.items.filter((m) => (status === "all" || m.status === status) && (!q || `${m.name} ${m.code} ${m.municipality} ${m.province}`.toLowerCase().includes(q.toLowerCase())));
      $("#m-body").innerHTML = items.length ? items.map((m) => `<tr><td><strong><a href="#market" data-open="${m.id}">${esc(m.name)}</a></strong><div class="muted small mono">${esc(m.code)}</div></td>
        <td class="small">${esc(m.municipality)}, ${esc(m.province)}<div class="muted small">${m.address ? esc(m.address) : "Address not yet encoded"}</div></td>
        <td class="n num">${m.monitored || "–"}</td><td class="n num">${m.vendors}</td>
        <td>${m.in_analytics ? '<span class="pill good">in analytics</span>' : '<span class="pill">no history yet</span>'}</td><td>${m.status === "active" ? '<span class="pill good">active</span>' : '<span class="pill">inactive</span>'}</td>
        <td class="n">${rowActions(`<button class="btn sm" data-open="${m.id}">Details</button>${admin ? `<button class="btn sm" data-edit="${m.id}">Edit</button><button class="btn sm" data-tog="${m.id}">${m.status === "active" ? "Deactivate" : "Activate"}</button>` : ""}`)}</td></tr>`).join("")
        : '<tr><td colspan="7" class="empty">No markets match these filters.</td></tr>';
      $$("[data-open]", page).forEach((b) => (b.onclick = (e) => { e.preventDefault(); S.sel.m = +b.dataset.open; lsSet("selM", S.sel.m); go("market"); }));
      $$("[data-edit]", page).forEach((b) => (b.onclick = () => openForm(L.items.find((m) => m.id === +b.dataset.edit))));
      $$("[data-tog]", page).forEach((b) => (b.onclick = async () => {
        const m = L.items.find((x) => x.id === +b.dataset.tog), next = m.status === "active" ? "inactive" : "active";
        try { await api(`/api/catalog/markets/${m.id}`, { method: "PUT", body: { status: next } }); toast(`${m.name} ${next === "active" ? "activated" : "deactivated"}`); route(); } catch (e) { toast(e.message); }
      }));
    };
    const openForm = (m) => {
      $("#m-form-slot").innerHTML = `<section class="card"><div class="card-head"><h2>${m ? "Edit " + esc(m.name) : "Add bagsakan market"}</h2></div><form id="m-form" class="form-grid">
        <label class="field">Market name<input id="mf-name" required maxlength="120" value="${esc(m ? m.name : "")}"></label>
        <label class="field">Market code<input id="mf-code" required maxlength="12" value="${esc(m ? m.code : "")}" placeholder="e.g. BLT"></label>
        <label class="field">Municipality / city<input id="mf-mun" required maxlength="80" value="${esc(m ? m.municipality : "")}"></label>
        <label class="field">Province<input id="mf-prov" required maxlength="80" value="${esc(m ? m.province : "")}"></label>
        <label class="field">Status<select id="mf-status"><option value="active" ${!m || m.status === "active" ? "selected" : ""}>Active</option><option value="inactive" ${m && m.status === "inactive" ? "selected" : ""}>Inactive</option></select></label>
        <label class="field" style="grid-column:1/-1">Complete address<input id="mf-addr" maxlength="240" value="${esc(m ? m.address : "")}" placeholder="Street, barangay, municipality"></label>
        <div class="form-actions" style="grid-column:1/-1"><button class="btn primary" type="submit">${m ? "Save changes" : "Add market"}</button><button class="btn" type="button" id="mf-cancel">Cancel</button></div></form></section>`;
      $("#mf-cancel").onclick = () => ($("#m-form-slot").innerHTML = "");
      $("#m-form").onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: $("#mf-name").value, code: $("#mf-code").value, municipality: $("#mf-mun").value, province: $("#mf-prov").value, status: $("#mf-status").value, address: $("#mf-addr").value };
        try { await api(m ? `/api/catalog/markets/${m.id}` : "/api/catalog/markets", { method: m ? "PUT" : "POST", body }); toast(m ? "Market saved" : "Market added. Its prices appear in analytics once its history is loaded."); route(); }
        catch (err) { toast(err.message); }
      };
      $("#mf-name").focus();
    };
    if ($("#m-add")) $("#m-add").onclick = () => openForm(null);
    $("#m-q") && ($("#m-q").oninput = (e) => { q = e.target.value.trim(); rows(); });
    bindSeg("m-status", (v) => { status = v; lsSet("mktStatus", v); rows(); });
    rows();
  }

  // ------------------------------------------------------------------ market details
  async function pageMarket(page) {
    const id = S.sel.m;
    const d = await api(`/api/markets/${id}`);
    const m = d.market, an = d.analytics, rec = d.recorded || [];
    const vendors = d.vendors.map((v) => esc(v.display_name)).join(", ") || "No vendor account assigned";
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Bagsakan market · ${esc(m.code)} · ${m.status === "active" ? "active" : "inactive"}</div><h1>${esc(m.name)}</h1><p>${esc(m.municipality)}, ${esc(m.province)}${m.address ? " · " + esc(m.address) : ""}</p></div>
      <div class="toolbar"><select class="input" id="m-sel" aria-label="Market">${mktOptions(await catalogMarkets(), id)}</select>${an ? '<button class="btn" id="m-cmp">Compare prices</button>' : ""}<button class="btn" id="m-rec">Record arrival</button></div></div>
      <section class="card"><div class="card-head"><h2>Market information</h2></div><dl class="kv">
        <dt>Market code</dt><dd class="mono">${esc(m.code)}</dd><dt>Complete address</dt><dd>${m.address ? esc(m.address) : '<span class="muted">Not yet encoded</span>'}</dd>
        <dt>Municipality</dt><dd>${esc(m.municipality)}</dd><dt>Province</dt><dd>${esc(m.province)}</dd><dt>Status</dt><dd>${m.status === "active" ? '<span class="pill good">active</span>' : '<span class="pill">inactive</span>'}</dd>
        <dt>Assigned vendors</dt><dd>${vendors}</dd></dl></section>
      ${an ? `<section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Monitored commodities</span><span class="v">${an.kpis.monitored}</span><span class="sub">priced here on ${shortDate(an.as_of)}</span></div>
        <div class="kpi"><span class="eyebrow">Average price (kg items)</span><span class="v">${peso(an.kpis.avg_kg_price)}</span><span class="sub">per kg, across commodities</span></div>
        <div class="kpi"><span class="eyebrow">Market price index</span><span class="v">${fmt(an.kpis.index, 1)}</span><span class="sub">30-day ${chg(an.kpis.index_30d)}</span></div>
        <div class="kpi"><span class="eyebrow">Supply arrivals · 30 days</span><span class="v">${kgTxt(an.kpis.arrivals_30d_kg)}</span><span class="sub">market feed</span></div></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Price trends</h2><p>Market price index, base = first 30 days of the dataset (100)</p></div></div><div class="chart short"><canvas id="m-trend"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Supply arrivals</h2><p>Daily arrivals in kilograms, last 90 days</p></div></div><div class="chart short"><canvas id="m-arrchart"></canvas></div></div>
      </section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><h2>Recent price updates</h2><p>Largest one-day moves at this market</p></div><div class="table-wrap"><table><thead><tr><th>Commodity</th><th class="n">Price</th><th class="n">1-day</th></tr></thead><tbody>
          ${an.updates.map((u) => `<tr><td><strong>${esc(u.commodity)}</strong> <span class="muted small">per ${esc(u.unit)}</span></td><td class="n num">${peso(u.price)}</td><td class="n">${chg(u.chg_1d)}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Supply arrivals by commodity</h2><p>Last 30 days, market feed</p></div><div class="table-wrap"><table><thead><tr><th>Commodity</th><th class="n">Arrivals</th></tr></thead><tbody>
          ${an.arrivals.top.map((t) => `<tr><td>${esc(t.commodity)}</td><td class="n num">${kgTxt(t.kg)}</td></tr>`).join("")}</tbody></table></div></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Commodities at this market</h2><p>Today's average, price changes, and how it compares with the national average</p></div></div><div class="table-wrap"><table><thead><tr><th>Commodity</th><th class="n">Price</th><th class="n">7d</th><th class="n">30d</th><th class="n">vs national</th><th class="n">Arrivals 30d</th><th></th></tr></thead><tbody>
        ${an.commodities.map((c) => `<tr><td><strong>${esc(c.name)}</strong> <span class="muted small">per ${esc(c.unit)}</span></td><td class="n num">${peso(c.price)}</td><td class="n">${chg(c.chg_7d)}</td><td class="n">${chg(c.chg_30d)}</td><td class="n">${chg(c.vs_national)}</td><td class="n num">${kgTxt(c.arrivals_30d_kg)}</td><td class="n"><button class="btn sm" data-c="${c.id}">Open</button></td></tr>`).join("")}</tbody></table></div></section>`
      : `<section class="card empty"><h2>No price history yet</h2><p>This market is registered, but the dataset has no full price history for it, so the board, forecasts and comparisons don't include it yet. Load its history with a dataset upload (Dataset page) or wait for its vendor submissions to be verified.</p></section>`}
      <section class="card"><div class="card-head"><div><h2>Recorded arrivals</h2><p>Entries recorded by staff or vendors in the last 30 days</p></div></div>
        ${rec.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Commodity</th><th class="n">Quantity</th><th class="n">Kilograms</th><th>Origin</th></tr></thead><tbody>${rec.map((r) => `<tr><td class="small num">${r.arrival_date}</td><td>${esc(r.commodity)}</td><td class="n num">${fmt(r.quantity, 1)} ${esc(r.unit)}</td><td class="n num">${kgTxt(r.quantity_kg)}</td><td class="small">${esc(r.origin || "–")}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No recorded arrivals in the last 30 days.</div>'}</section>`;
    $("#m-sel").onchange = (e) => { S.sel.m = +e.target.value; lsSet("selM", S.sel.m); route(); };
    $("#m-rec").onclick = () => { S.prefill = { market: m.id }; go("supply"); };
    if ($("#m-cmp")) $("#m-cmp").onclick = () => { go("comparison"); };
    $$("[data-c]", page).forEach((b) => (b.onclick = () => { S.sel.c = +b.dataset.c; lsSet("selC", S.sel.c); go("commodity"); }));
    if (!an) return;
    const so = baseOptions((v) => fmt(v, 1));
    mkChart($("#m-trend"), { type: "line", data: { labels: an.trend.dates, datasets: [line("Index", an.trend.index, cssVar("--s1"), { borderWidth: 2 })] }, options: so });
    mkChart($("#m-arrchart"), { type: "bar", data: { labels: an.arrivals.dates, datasets: [{ label: "Arrivals (kg)", data: an.arrivals.kg, backgroundColor: cssVar("--s2"), borderRadius: 2, barPercentage: 0.8 }] }, options: baseOptions((v) => fmt(v / 1000, 0) + "t") });
  }

  // ------------------------------------------------------------------ supply and arrivals
  const arrivalsQuery = (o) => `/api/arrivals?start=${o.start}&end=${o.end}&market_id=${o.market}&commodity_id=${o.commodity}&granularity=${o.granularity}&source=${o.source}`;
  async function pageSupply(page) {
    const asOf = S.meta.as_of, admin = isAdmin(), vendor = S.user.role === "supplier";
    const [comm, mk] = await Promise.all([catalogCommodities(), catalogMarkets()]);
    const pre = S.prefill || {};
    S.prefill = null;
    let days = +lsGet("supDays", 30), gran = lsGet("supGran", "day"), source = "all", market = vendor ? S.user.market_id : (pre.market || 0), commodity = pre.commodity || 0;
    let form = null;
    const load = () => api(arrivalsQuery({ start: addDays(asOf, -(days - 1)), end: asOf, market, commodity, granularity: gran, source }));
    let d = await load();
    const colors = SERIES();
    const sumRow = () => {
      const s = d.summary;
      return `<section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Arrivals in period</span><span class="v">${kgTxt(s.total_kg)}</span><span class="sub">${shortDate(d.start)} – ${shortDate(d.end)}</span></div>
        <div class="kpi"><span class="eyebrow">Average per day</span><span class="v">${kgTxt(s.avg_daily_kg)}</span><span class="sub">${d.days} days</span></div>
        <div class="kpi"><span class="eyebrow">vs previous period</span><span class="v">${chg(s.change_pct)}</span><span class="sub">${kgTxt(s.prev_kg)} before</span></div>
        <div class="kpi"><span class="eyebrow">Recorded entries</span><span class="v">${s.records}</span><span class="sub">${kgTxt(s.recorded_kg)} recorded · ${kgTxt(s.feed_kg)} market feed</span></div></section>`;
    };
    const canEdit = (r) => admin || S.user.role === "store_owner" || (vendor && r.market_id === S.user.market_id);
    const draw = () => {
      $("#s-kpis").innerHTML = sumRow();
      $("#s-recs").innerHTML = d.records.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Commodity</th><th>Market</th><th class="n">Quantity</th><th class="n">Kilograms</th><th>Origin</th><th>Recorded by</th><th></th></tr></thead><tbody>
        ${d.records.map((r) => `<tr><td class="small num">${r.arrival_date}</td><td><strong>${esc(r.commodity)}</strong></td><td>${esc(r.market)}</td><td class="n num">${fmt(r.quantity, 1)} ${esc(r.unit)}</td><td class="n num">${kgTxt(r.quantity_kg)}</td><td class="small">${esc(r.origin || "–")}</td><td class="small">${esc(r.recorded_by_name || "–")}</td><td class="n">${canEdit(r) ? `<button class="btn sm" data-ea="${r.id}">Edit</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
        : '<div class="empty">No recorded arrivals in this period. The market feed still counts toward the totals and charts above.</div>';
      $$("[data-ea]", page).forEach((b) => (b.onclick = () => openForm(d.records.find((r) => r.id === +b.dataset.ea))));
      S.charts.forEach((c) => c.canvas && c.canvas.id.startsWith("sup-") && c.destroy());
      S.charts = S.charts.filter((c) => !(c.canvas && c.canvas.id.startsWith("sup-")));
      const tonsOpts = baseOptions((v) => fmt(v / 1000, 1) + " t");
      const labels = d.series.labels.map((l) => (gran === "month" ? l.slice(0, 7) : l));
      const groups = Object.keys(d.series.by_commodity);
      mkChart($("#sup-bars"), { type: "bar", data: { labels, datasets: groups.map((g, i) => ({ label: g, data: d.series.by_commodity[g], backgroundColor: g === "Other" ? cssVar("--faint") : colors[i % colors.length], borderRadius: 2, barPercentage: 0.85, categoryPercentage: 0.9, stack: "s" })) },
        options: { ...tonsOpts, plugins: { ...tonsOpts.plugins, legend: { display: false } }, scales: { x: { ...tonsOpts.scales.x, stacked: true }, y: { ...tonsOpts.scales.y, stacked: true } } } });
      const top = d.by_commodity.slice(0, 12);
      mkChart($("#sup-top"), { type: "bar", data: { labels: top.map((r) => r.name), datasets: [{ label: "Arrivals (kg)", data: top.map((r) => r.kg), backgroundColor: cssVar("--s1"), borderRadius: 3, barPercentage: 0.7 }] },
        options: { ...baseOptions((v) => fmt(v / 1000, 1) + " t"), indexAxis: "y", plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (c) => ` ${fmt(c.raw, 0)} kg` } } }, scales: { x: { grid: { color: cssVar("--line") }, ticks: { callback: (v) => fmt(v / 1000, 0) + " t", color: cssVar("--muted") } }, y: { grid: { display: false }, ticks: { color: cssVar("--fg") } } } } });
    };
    const openForm = (r) => {
      form = r || null;
      const slot = $("#s-form");
      slot.innerHTML = `<section class="card"><div class="card-head"><h2>${r ? "Correct arrival record" : "Record new arrival"}</h2></div><form id="s-f" class="form-grid">
        <label class="field">Commodity<select id="sf-c" required>${optionsByCategory(comm.filter((c) => c.status === "active" || (r && c.id === r.commodity_id)), r ? r.commodity_id : commodity)}</select></label>
        <label class="field">Bagsakan market<select id="sf-m" required ${vendor ? "disabled" : ""}>${mktOptions(mk.filter((m) => m.status === "active" || (r && m.id === r.market_id)), r ? r.market_id : (vendor ? S.user.market_id : market))}</select></label>
        <label class="field">Arrival date<input id="sf-d" type="date" required max="${todayIso()}" value="${r ? r.arrival_date : asOf}"></label>
        <label class="field">Quantity<input id="sf-q" type="number" min="0.1" step="0.1" required value="${r ? r.quantity : ""}"></label>
        <label class="field">Unit<select id="sf-u"><option value="kg">kilogram (kg)</option><option value="sack">sack (50 kg)</option><option value="ton">metric ton (1,000 kg)</option></select></label>
        <label class="field">Source / origin<input id="sf-o" maxlength="120" placeholder="e.g. Benguet, Nueva Ecija" value="${esc(r ? r.origin : "")}"></label>
        <div class="form-actions" style="grid-column:1/-1"><button class="btn primary" type="submit">${r ? "Save correction" : "Record arrival"}</button><button class="btn" type="button" id="sf-cancel">Cancel</button></div></form></section>`;
      $("#sf-u").value = r ? r.unit : "kg";
      $("#sf-cancel").onclick = () => { slot.innerHTML = ""; form = null; };
      $("#s-f").onsubmit = async (e) => {
        e.preventDefault();
        const body = { commodity_id: +$("#sf-c").value, market_id: +$("#sf-m").value || S.user.market_id, arrival_date: $("#sf-d").value, quantity: +$("#sf-q").value, unit: $("#sf-u").value, origin: $("#sf-o").value };
        try { await api(r ? `/api/arrivals/${r.id}` : "/api/arrivals", { method: r ? "PUT" : "POST", body }); toast(r ? "Correction saved" : "Arrival recorded"); route(); }
        catch (err) { toast(err.message); }
      };
    };
    const toolbar = `<div class="toolbar"><select class="input" id="s-m" aria-label="Market" ${vendor ? "disabled" : ""}>${mktOptions(mk, market, "All markets")}</select>
      <select class="input" id="s-c" aria-label="Commodity"><option value="0">All commodities</option>${optionsByCategory(comm, commodity)}</select></div>`;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Incoming products · bagsakan markets</div><h1>Supply and Arrivals</h1><p>What arrives at each bagsakan, in kilograms. The market feed and recorded arrivals are counted together, and each row keeps its source. ${vendor ? "You can record and correct arrivals for your own market." : ""}</p></div>
      <div class="toolbar"><button class="btn primary" id="s-new">Record arrival</button><button class="btn" id="s-csv">Export CSV</button></div></div>
      <section class="card"><div class="card-head">${toolbar}<div class="toolbar">${rangeSeg("s-days", String(days), [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"]])}${rangeSeg("s-gran", gran, [["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]])}${rangeSeg("s-src", source, [["all", "All"], ["feed", "Market feed"], ["recorded", "Recorded"]])}</div></div></section>
      <div id="s-form"></div><div id="s-kpis"></div>
      <section class="grid g2"><div class="card"><div class="card-head"><div><h2>Supply volume</h2><p>Stacked by commodity (top five), ${gran === "day" ? "per day" : gran === "week" ? "per week" : "per month"}</p></div></div><div class="chart tall"><canvas id="sup-bars"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Supply per commodity</h2><p>Largest twelve in the period</p></div></div><div class="chart tall"><canvas id="sup-top"></canvas></div></div></section>
      <section class="card"><div class="card-head"><div><h2>Arrival history</h2><p>Recorded entries in the period, newest first</p></div></div><div id="s-recs"></div></section>`;
    draw();
    $("#s-new").onclick = () => openForm(null);
    $("#s-csv").onclick = () => downloadCsv(`arrivals-${d.start}-${d.end}.csv`, [{ key: "arrival_date", label: "Date" }, { key: "commodity", label: "Commodity" }, { key: "market", label: "Market" }, { key: "quantity", label: "Quantity" }, { key: "unit", label: "Unit" }, { key: "quantity_kg", label: "Kilograms" }, { key: "origin", label: "Origin" }], d.records);
    $("#s-m").onchange = async (e) => { market = +e.target.value; d = await load(); draw(); };
    $("#s-c").onchange = async (e) => { commodity = +e.target.value; d = await load(); draw(); };
    bindSeg("s-days", async (v) => { days = +v; lsSet("supDays", days); d = await load(); draw(); });
    bindSeg("s-gran", async (v) => { gran = v; lsSet("supGran", v); d = await load(); draw(); });
    bindSeg("s-src", async (v) => { source = v; d = await load(); draw(); });
    if (pre.market || pre.commodity) openForm(null);
  }

  // ------------------------------------------------------------------ price forecasting
  async function pageForecast(page) {
    const d = await api(`/api/forecast/${S.sel.c}/${S.sel.m}`);
    const names = ["MA", "LR", "HW", "GBM", "ENS"];
    const mcol = { MA: cssVar("--s4"), LR: cssVar("--s5"), HW: cssVar("--s3"), GBM: cssVar("--s1"), ENS: cssVar("--s7") };
    let model = lsGet("fcModel", "best"), period = +lsGet("fcPeriod", 30), showBt = true;
    const key = () => (model === "best" ? d.best : model);
    const H = 120;
    const draw = () => {
      const k = key(), m = d.models[k], n = period;
      const hist = d.history.dates.slice(-H), labels = [...hist, ...d.forecast_dates.slice(0, n)];
      const nH = hist.length, pad = (x) => Array(x).fill(null);
      const last = d.history.avg[d.history.avg.length - 1];
      const ds = [line("Actual", [...d.history.avg.slice(-H), ...pad(n)], cssVar("--fg"), { borderWidth: 2 })];
      ds.push(line("80% low", [...pad(nH - 1), last, ...m.lower.slice(0, n)], mcol[k], { borderWidth: 0, noTip: true, pointHoverRadius: 0 }));
      ds.push(line("80% high", [...pad(nH - 1), last, ...m.upper.slice(0, n)], mcol[k], { borderWidth: 0, fill: "-1", backgroundColor: alpha(mcol[k].startsWith("#") ? mcol[k] : "#257de0", 0.14), noTip: true, pointHoverRadius: 0 }));
      ds.push(line(`${d.labels[k]} forecast`, [...pad(nH - 1), last, ...m.forecast.slice(0, n)], mcol[k], { borderWidth: 2.4 }));
      if (showBt) {
        const bt = pad(nH + n), start = hist.indexOf(d.backtest_dates[0]);
        if (start >= 0) m.backtest.forEach((v, i) => { if (start + i < bt.length) bt[start + i] = v; });
        ds.push(line("Backtest (unseen days)", bt, mcol[k], { borderWidth: 1.6, borderDash: [5, 4] }));
      }
      S.charts.forEach((c) => c.canvas && c.canvas.id === "f-chart" && c.destroy()); S.charts = S.charts.filter((c) => !(c.canvas && c.canvas.id === "f-chart"));
      mkChart($("#f-chart"), { type: "line", data: { labels, datasets: ds }, options: baseOptions(), plugins: [todayLine(nH - 1)] });
      const avg = m.forecast.slice(0, n).reduce((a, b) => a + b, 0) / n;
      $("#f-kpis").innerHTML = `<div class="kpi hero"><span class="eyebrow">Forecast average · next ${n} days</span><span class="v">${peso(avg)}</span><span class="sub">today ${peso(d.price)}</span></div>
        <div class="kpi"><span class="eyebrow">Expected change</span><span class="v">${chg((avg / d.price - 1) * 100)}</span><span class="sub">average over the period vs today</span></div>
        <div class="kpi"><span class="eyebrow">Holdout error (MAPE)</span><span class="v">${fmt(m.mape, 2)}%</span><span class="sub">${esc(d.labels[k])} · 28 unseen days</span></div>
        <div class="kpi"><span class="eyebrow">MAE · RMSE</span><span class="v" style="font-size:1.15rem">${peso(m.mae)} · ${peso(m.rmse)}</span><span class="sub">average and root-mean-square error</span></div>`;
    };
    const rec = d.recommendation;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Machine learning · price forecasting</div><h1>Price Forecasting</h1><p>Forecast for <strong>${esc(d.commodity.name)}</strong> at <strong>${esc(d.market.name)}</strong>. Models were refit on all data up to ${fmtDate(d.as_of)} and tested on the last 28 days they didn't see.</p></div></div>
      <section class="card"><form class="form-grid" id="f-form" style="align-items:end">
        <label class="field">Commodity<select id="f-c">${commodityOptions(S.sel.c)}</select></label>
        <label class="field">Bagsakan market<select id="f-m">${marketOptions(S.sel.m)}</select></label>
        <label class="field">Forecasting model<select id="f-model">${[["best", `Best for this series (${d.labels[d.best]})`], ...names.map((k) => [k, d.labels[k]])].map(([v, l]) => `<option value="${v}" ${v === model ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
        <label class="field">Forecast period<div class="seg" id="f-period">${[7, 14, 30].map((p) => `<button type="button" data-v="${p}" class="${p === period ? "on" : ""}">${p} days</button>`).join("")}</div></label>
        <button class="btn primary" type="submit">Generate forecast</button></form></section>
      <section class="kpis" id="f-kpis"></section>
      <section class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>Actual vs. forecasted price</h2><p>Shaded: 80% interval of the selected model. Dashed: what the model predicted for the unseen holdout days.</p></div>
          <label class="small"><input type="checkbox" id="f-bt" checked> Show backtest</label></div><div class="chart tall"><canvas id="f-chart"></canvas></div></div>
        <div class="grid" style="align-content:start">
          <div class="rec ${rec.action === "BUY NOW" ? "buy" : rec.action === "WAIT" ? "wait" : "hold"}"><span class="eyebrow">Forecast guidance · not a guarantee</span><span class="action">${rec.action}</span><span>${esc(rec.reason)}</span>
            <span class="small muted">Lowest expected ${peso(rec.cheapest_price)} on ${fmtDate(rec.cheapest_date)}</span></div>
          <div class="card"><h3>Model details</h3><dl class="kv" style="margin-top:8px"><dt>Best model</dt><dd>${esc(d.labels[d.best])}</dd><dt>Holdout MAPE</dt><dd>${fmt(d.models[d.best].mape, 2)}%</dd>
            <dt>Naive baseline</dt><dd>${fmt(d.naive_mape, 2)}% ("price stays the same")</dd><dt>Interval coverage</dt><dd>${fmt(d.models[d.best].coverage, 0)}% (target 80%)</dd>
            <dt>Ensemble weights</dt><dd>${Object.entries(d.weights).filter(([, w]) => w > 0).map(([k, w]) => `${k} ${fmt(w * 100, 0)}%`).join(" · ")}</dd></dl></div>
        </div></section>
      <section class="card"><div class="card-head"><h2>Model evaluation</h2><p>MAE, RMSE and MAPE on the 28-day holdout, ${fmtDate(d.backtest_dates[0])} – ${fmtDate(d.backtest_dates[d.backtest_dates.length - 1])}</p></div>
        <div class="table-wrap"><table><thead><tr><th>Model</th><th class="n">MAE</th><th class="n">RMSE</th><th class="n">MAPE</th><th class="n">80% coverage</th><th class="n">vs naive</th><th class="n">Day 7</th><th class="n">Day 30</th></tr></thead><tbody>
        ${names.map((k) => { const m = d.models[k]; return `<tr><td><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${mcol[k]};margin-right:6px"></span><strong>${esc(d.labels[k])}</strong> ${k === d.best ? '<span class="pill good">best</span>' : ""}</td><td class="n num">${peso(m.mae)}</td><td class="n num">${peso(m.rmse)}</td><td class="n num">${fmt(m.mape, 2)}%</td><td class="n num">${fmt(m.coverage, 0)}%</td><td class="n">${m.mape < d.naive_mape ? `<span class="pill good">${pctTxt((1 - m.mape / d.naive_mape) * 100, 0)} better</span>` : `<span class="pill bad">${pctTxt((m.mape / d.naive_mape - 1) * 100, 0)} worse</span>`}</td><td class="n num">${peso(m.forecast[6])}</td><td class="n num">${peso(m.forecast[29])}</td></tr>`; }).join("")}</tbody></table></div></section>
      <div class="note-box">Forecasts are estimates from past prices and are not guaranteed. Actual prices can move differently because of weather, typhoons, supply shortfalls, holidays and events the model doesn't see.</div>`;
    $("#f-c").onchange = (e) => { S.sel.c = +e.target.value; lsSet("selC", S.sel.c); route(); };
    $("#f-m").onchange = (e) => { S.sel.m = +e.target.value; lsSet("selM", S.sel.m); route(); };
    $("#f-model").onchange = (e) => { model = e.target.value; lsSet("fcModel", model); draw(); };
    $("#f-form").onsubmit = (e) => { e.preventDefault(); route(); };
    bindSeg("f-period", (v) => { period = +v; lsSet("fcPeriod", period); draw(); });
    $("#f-bt").onchange = (e) => { showBt = e.target.checked; draw(); };
    draw();
  }

  // ------------------------------------------------------------------ price alerts
  async function pageAlerts(page) {
    const admin = isAdmin();
    let days = +lsGet("alDays", 30), sev = "all", status = lsGet("alStatus", "open"), type = "all";
    const [feed, rules, an, ev] = await Promise.all([api(`/api/alerts?days=${days}`), api("/api/alert-rules"), api("/api/anomalies?days=120"), api("/api/anomalies/evaluation")]);
    const selected = new Set();
    const active = rules.items.filter((r) => r.active).length;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Monitoring rules · alert history</div><h1>Price Alerts</h1><p>Alerts fire when a price or supply movement crosses a rule's threshold. Each episode is listed once, on the day it started. <strong>Ongoing</strong> means it still holds on the latest day.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Open alerts</span><span class="v">${feed.summary.open}</span><span class="sub">in the last ${days} days</span></div>
        <div class="kpi"><span class="eyebrow">High severity</span><span class="v ${feed.summary.high ? "up" : ""}">${feed.summary.high}</span><span class="sub">at least twice the threshold</span></div>
        <div class="kpi"><span class="eyebrow">Medium severity</span><span class="v">${feed.summary.medium}</span><span class="sub">crossed the threshold</span></div>
        <div class="kpi"><span class="eyebrow">Rules active</span><span class="v">${active}<span class="muted" style="font-size:1rem"> / ${rules.items.length}</span></span><span class="sub">monitoring rules</span></div></section>
      <section class="card"><div class="card-head"><div><h2>Monitoring rules</h2><p>${admin ? "Change a threshold or switch a rule off. Rules apply to every market and commodity unless narrowed." : "The market administrator sets these rules. You can see what is being watched."}</p></div>${admin ? '<button class="btn" id="r-add">Add rule</button>' : ""}</div>
        <div id="r-form"></div>
        <div class="table-wrap"><table><thead><tr><th>Rule</th><th>Type</th><th>Scope</th><th class="n">Threshold</th><th class="n">Window</th><th>Active</th>${admin ? "<th></th>" : ""}</tr></thead><tbody>
        ${rules.items.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${esc(r.type_label)}</td><td class="small">${r.commodity ? esc(r.commodity) : "All commodities"} · ${r.market ? esc(r.market) : "all markets"}</td><td class="n num">${fmt(r.threshold, 0)}%</td><td class="n">${r.rule_type === "unusual_movement" ? "1 day" : r.window_days + " days"}</td><td>${admin ? `<input type="checkbox" data-tog="${r.id}" ${r.active ? "checked" : ""} aria-label="Active">` : r.active ? '<span class="pill good">on</span>' : '<span class="pill">off</span>'}</td>${admin ? `<td class="n">${rowActions(`<button class="btn sm" data-edit="${r.id}">Edit</button><button class="btn sm bad" data-del="${r.id}">Delete</button>`)}</td>` : ""}</tr>`).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>Alert history</h2><p id="al-sub"></p></div><div class="toolbar">
        <select class="input" id="al-type" aria-label="Alert type"><option value="all">All alert types</option>${rules.types.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join("")}</select>
        ${rangeSeg("al-days", String(days), [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]])}${rangeSeg("al-sev", sev, [["all", "All"], ["high", "High"], ["medium", "Medium"]])}${rangeSeg("al-status", status, [["open", "Open"], ["reviewed", "Reviewed"], ["all", "All"]])}</div></div>
        <div class="toolbar" style="margin-bottom:10px">${admin || S.user.role === "store_owner" ? '<button class="btn sm" id="al-bulk">Mark selected as reviewed</button>' : ""}<span class="small muted" id="al-count"></span></div>
        <div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="al-all" aria-label="Select all shown"></th><th>Started</th><th>Commodity</th><th>Market</th><th>Rule</th><th class="n">Measured</th><th>Severity</th><th>Status</th><th>What happened</th><th></th></tr></thead><tbody id="al-body"></tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>Anomaly detector</h2><p>Statistical check on every daily move, scored against the planted anomalies in the dataset (the detector never sees the labels).</p></div>
        <div class="chips">${Object.entries(ev.by_kind).map(([k, v]) => `<span class="pill ${v.detected === v.planted ? "good" : "warn"}">${esc(k.replace(/_/g, " "))}: ${v.detected}/${v.planted}</span>`).join("")}</div></div>
        <div class="kpis" style="margin-bottom:12px"><div class="kpi"><span class="eyebrow">Recall</span><span class="v">${fmt(ev.recall, 0)}%</span><span class="sub">${ev.detected} of ${ev.planted} planted caught</span></div><div class="kpi"><span class="eyebrow">Precision</span><span class="v">${fmt(ev.precision, 0)}%</span><span class="sub">flags that are planted or explained</span></div><div class="kpi"><span class="eyebrow">Flags · 120 days</span><span class="v">${an.total}</span><span class="sub">${Object.keys(an.by_cause).map((c) => `${an.by_cause[c]} ${c}`).join(" · ")}</span></div></div></section>`;
    const drawRows = () => {
      const rows = feed.items.filter((e) => (sev === "all" || e.severity === sev) && (status === "all" || (status === "open") !== e.reviewed) && (type === "all" || e.rule_type === type));
      $("#al-count").textContent = `${rows.length} shown`;
      $("#al-sub").textContent = `Last ${days} days, newest first. ${feed.summary.total} alerts in the period.`;
      $("#al-body").innerHTML = rows.length ? rows.map((e) => `<tr><td><input type="checkbox" data-k="${esc(e.key)}" ${e.reviewed ? "disabled" : ""} ${selected.has(e.key) ? "checked" : ""} aria-label="Select alert"></td>
        <td class="small num" style="white-space:nowrap">${e.date}${e.days > 1 ? `<div class="muted small">${e.days} days${e.ongoing ? ' · <span class="down">ongoing</span>' : ""}</div>` : ""}</td>
        <td><strong>${esc(e.commodity)}</strong><div class="muted small">PHP ${fmt(e.price)} per ${esc(e.unit)}</div></td><td>${esc(e.market)}</td><td class="small">${esc(e.type_label)}</td>
        <td class="n">${chg(e.value_pct)}</td><td>${sevPill(e.severity)}</td><td>${e.reviewed ? '<span class="pill">reviewed</span>' : '<span class="pill accent">open</span>'}</td>
        <td class="small">${esc(e.message)}<div class="muted small">${esc(e.cause)}</div></td>
        <td class="n">${e.reviewed || !(admin || S.user.role === "store_owner") ? "" : `<button class="btn sm" data-one="${esc(e.key)}">Mark reviewed</button>`}</td></tr>`).join("")
        : '<tr><td colspan="10" class="empty">No alerts match these filters.</td></tr>';
      $$("#al-body [data-k]").forEach((cb) => (cb.onchange = () => (cb.checked ? selected.add(cb.dataset.k) : selected.delete(cb.dataset.k))));
      $$("#al-body [data-one]").forEach((b) => (b.onclick = () => review([b.dataset.one])));
    };
    const review = async (keys) => {
      if (!keys.length) return toast("Select at least one open alert");
      try { await api("/api/alerts/review", { method: "POST", body: { keys } }); toast(`${keys.length} alert(s) marked as reviewed`); route(); } catch (e) { toast(e.message); }
    };
    $("#al-all").onchange = (e) => { $$("#al-body [data-k]:not(:disabled)").forEach((cb) => { cb.checked = e.target.checked; e.target.checked ? selected.add(cb.dataset.k) : selected.delete(cb.dataset.k); }); };
    if ($("#al-bulk")) $("#al-bulk").onclick = () => review([...selected]);
    $("#al-type").onchange = (e) => { type = e.target.value; drawRows(); };
    bindSeg("al-days", (v) => { lsSet("alDays", +v); days = +v; route(); });
    bindSeg("al-sev", (v) => { sev = v; drawRows(); });
    bindSeg("al-status", (v) => { status = v; lsSet("alStatus", v); drawRows(); });
    drawRows();
    // rules: add / edit / toggle / delete (market administrator)
    const cubeC = S.meta.commodities, cubeM = S.meta.markets;
    const openRule = (r) => {
      const isNew = !r;
      $("#r-form").innerHTML = `<form class="form-grid" id="r-f" style="margin:12px 0">
        <label class="field">Rule name<input id="rf-name" maxlength="120" placeholder="Optional" value="${esc(r ? r.name : "")}"></label>
        <label class="field">Alert type<select id="rf-type">${rules.types.map((t) => `<option value="${t.key}" ${r && r.rule_type === t.key ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select></label>
        <label class="field">Commodity<select id="rf-c"><option value="0">All commodities</option>${cubeC.map((c) => `<option value="${c.id}" ${r && r.commodity_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="field">Market<select id="rf-m"><option value="0">All markets</option>${cubeM.map((m) => `<option value="${m.id}" ${r && r.market_id === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
        <label class="field">Threshold (%)<input id="rf-t" type="number" min="1" max="500" step="1" required value="${r ? fmt(r.threshold, 0) : 15}"></label>
        <label class="field">Window<select id="rf-w">${rules.windows.map((w) => `<option value="${w}" ${r && r.window_days === w ? "selected" : (!r && w === 7 ? "selected" : "")}>${w === 1 ? "1 day" : w + " days"}</option>`).join("")}</select></label>
        <div class="form-actions" style="grid-column:1/-1"><button class="btn primary" type="submit">${isNew ? "Add rule" : "Save rule"}</button><button class="btn" type="button" id="rf-cancel">Cancel</button></div></form>`;
      const syncWindow = () => ($("#rf-w").disabled = $("#rf-type").value === "unusual_movement");
      $("#rf-type").onchange = syncWindow; syncWindow();
      $("#rf-cancel").onclick = () => ($("#r-form").innerHTML = "");
      $("#r-f").onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: $("#rf-name").value, rule_type: $("#rf-type").value, commodity_id: +$("#rf-c").value, market_id: +$("#rf-m").value, threshold: +$("#rf-t").value, window_days: +$("#rf-w").value };
        try { await api(isNew ? "/api/alert-rules" : `/api/alert-rules/${r.id}`, { method: isNew ? "POST" : "PUT", body }); toast(isNew ? "Rule added" : "Rule saved"); route(); } catch (err) { toast(err.message); }
      };
    };
    if (admin) {
      $("#r-add").onclick = () => openRule(null);
      $$("[data-edit]", page).forEach((b) => (b.onclick = () => openRule(rules.items.find((r) => r.id === +b.dataset.edit))));
      $$("[data-tog]", page).forEach((b) => (b.onchange = async () => { try { await api(`/api/alert-rules/${b.dataset.tog}`, { method: "PUT", body: { active: b.checked } }); toast(b.checked ? "Rule switched on" : "Rule switched off"); route(); } catch (e) { toast(e.message); } }));
      $$("[data-del]", page).forEach((b) => (b.onclick = async () => { if (!confirm("Delete this rule? Its alert history is recalculated without it.")) return; try { await api(`/api/alert-rules/${b.dataset.del}`, { method: "DELETE" }); toast("Rule deleted"); route(); } catch (e) { toast(e.message); } }));
    }
  }

  // ------------------------------------------------------------------ vendor price submissions (verification queue)
  async function pageSubmissions(page) {
    const d = await api("/api/reports");
    let status = lsGet("subStatus", "pending"), verdict = "all";
    const count = (s) => d.items.filter((r) => r.status === s).length;
    const pendingRisk = d.items.filter((r) => r.status === "pending" && r.verdict !== "consistent").length;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Price verification</div><h1>Price Submissions</h1><p>Prices vendors report from their stall, each checked against the model's expected price. Verify a submission to write it to the price board, reject it, or correct its figures first. Every decision is logged.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Awaiting verification</span><span class="v">${count("pending")}</span><span class="sub">${pendingRisk} flagged unusual or suspicious</span></div>
        <div class="kpi"><span class="eyebrow">Verified</span><span class="v">${count("approved")}</span><span class="sub">written to the price board</span></div>
        <div class="kpi"><span class="eyebrow">Rejected</span><span class="v">${count("rejected")}</span><span class="sub">not used</span></div></section>
      <section class="card"><div class="card-head"><div><h2>Submissions</h2><p id="sub-count"></p></div><div class="toolbar">
        <select class="input" id="sub-v" aria-label="Check result"><option value="all">Any check result</option><option value="consistent">Consistent</option><option value="unusual">Unusual</option><option value="suspicious">Suspicious</option></select>
        ${rangeSeg("sub-s", status, [["pending", "Pending"], ["approved", "Verified"], ["rejected", "Rejected"], ["all", "All"]])}</div></div>
        <div id="sub-edit"></div>
        <div class="table-wrap"><table><thead><tr><th>For date</th><th>Submitted by</th><th>Commodity</th><th>Market</th><th class="n">Low–high</th><th class="n">Average</th><th class="n">Model expected</th><th class="n">z</th><th>Check</th><th>Status</th><th></th></tr></thead><tbody id="sub-body"></tbody></table></div></section>`;
    const rows = () => d.items.filter((r) => (status === "all" || r.status === status) && (verdict === "all" || r.verdict === verdict));
    const draw = () => {
      const list = rows();
      $("#sub-count").textContent = `${list.length} shown · newest first, pending first`;
      $("#sub-body").innerHTML = list.length ? list.map((r) => `<tr><td class="small num" style="white-space:nowrap">${r.date}</td><td class="small">${esc(r.reporter || "–")}</td><td><strong>${esc(r.commodity)}</strong></td><td>${r.market}</td>
        <td class="n num">${fmt(r.price_low)}–${fmt(r.price_high)}</td><td class="n num"><strong>${peso(r.price_avg)}</strong></td><td class="n num">${peso(r.expected_price)}</td><td class="n num">${fmt(r.z_score, 1)}</td><td>${verdictPill(r.verdict)}</td>
        <td>${statusPill(r.status)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ""}</td>
        <td class="n">${r.status === "pending" ? rowActions(`<button class="btn sm good" data-rv="${r.id}" data-d="approved">Verify</button><button class="btn sm bad" data-rv="${r.id}" data-d="rejected">Reject</button><button class="btn sm" data-ed="${r.id}">Correct</button>`) : ""}</td></tr>`).join("")
        : '<tr><td colspan="11" class="empty">No submissions match these filters.</td></tr>';
      $$("[data-rv]", page).forEach((b) => (b.onclick = async () => { try { await api(`/api/reports/${b.dataset.rv}/review`, { method: "POST", body: { decision: b.dataset.d } }); toast(`Submission ${b.dataset.d === "approved" ? "verified" : "rejected"}`); refreshBell(); route(); } catch (e) { toast(e.message); } }));
      $$("[data-ed]", page).forEach((b) => (b.onclick = () => correct(d.items.find((x) => x.id === +b.dataset.ed))));
    };
    const correct = (r) => {
      $("#sub-edit").innerHTML = `<form class="form-grid" id="sub-f" style="margin:12px 0"><div class="note-box" style="grid-column:1/-1">Correcting <strong>${esc(r.commodity)}</strong> at ${r.market} submitted by ${esc(r.reporter || "a vendor")}. The check is recalculated when you save.</div>
        <label class="field">Low (₱)<input id="sf-lo" type="number" step="0.25" min="0.25" required value="${r.price_low}"></label>
        <label class="field">Average (₱)<input id="sf-av" type="number" step="0.25" min="0.25" required value="${r.price_avg}"></label>
        <label class="field">High (₱)<input id="sf-hi" type="number" step="0.25" min="0.25" required value="${r.price_high}"></label>
        <label class="field">Note<input id="sf-no" maxlength="300" value="${esc(r.note || "")}" placeholder="Reason for the correction"></label>
        <div class="form-actions" style="grid-column:1/-1"><button class="btn primary" type="submit">Save correction</button><button class="btn" type="button" id="sf-x">Cancel</button></div></form>`;
      $("#sf-x").onclick = () => ($("#sub-edit").innerHTML = "");
      $("#sub-f").onsubmit = async (e) => {
        e.preventDefault();
        try { await api(`/api/reports/${r.id}`, { method: "PUT", body: { price_low: +$("#sf-lo").value, price_avg: +$("#sf-av").value, price_high: +$("#sf-hi").value, note: $("#sf-no").value } }); toast("Correction saved"); route(); }
        catch (err) { toast(err.message); }
      };
    };
    $("#sub-v").onchange = (e) => { verdict = e.target.value; draw(); };
    bindSeg("sub-s", (v) => { status = v; lsSet("subStatus", v); draw(); });
    draw();
  }

  // ------------------------------------------------------------------ market reports (CSV / print to PDF)
  async function pageReports(page) {
    const kinds = (await api("/api/market-reports")).kinds;
    let kind = lsGet("repKind", "daily"), days = null, market = 0, commodity = 0, rep = null;
    const K = () => kinds.find((k) => k.key === kind) || kinds[0];
    const dayOpts = [["1", "Latest day"], ["7", "7 days"], ["30", "30 days"], ["56", "8 weeks"], ["90", "90 days"], ["365", "1 year"]];
    const run = async () => {
      rep = await api("/api/market-reports", { method: "POST", body: { kind, days: days || K().default_days, market_id: market, commodity_id: commodity } });
      draw();
    };
    const draw = () => {
      const cols = rep.columns, shown = rep.rows.slice(0, 300);
      $("#rep-out").innerHTML = `<section class="kpis">${rep.summary.map((s, i) => `<div class="kpi ${i === 0 ? "hero" : ""}"><span class="eyebrow">${esc(s.label)}</span><span class="v" style="font-size:${String(s.value).length > 12 ? "1.05rem" : "1.6rem"}">${esc(s.value)}</span></div>`).join("")}</section>
        <section class="card"><div class="card-head"><div><h2>${esc(rep.title)}</h2><p>${esc(rep.help)} ${rep.rows.length} rows${rep.truncated ? " (capped; export has the same rows)" : ""}.</p></div></div>
        <div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th${c.kind !== "text" ? ' class="n"' : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>
        ${shown.length ? shown.map((r) => `<tr>${cols.map((c) => `<td${c.kind !== "text" ? ' class="n num"' : ""}>${cellTxt(c, r[c.key])}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}" class="empty">No rows for these filters.</td></tr>`}</tbody></table></div>
        ${rep.rows.length > shown.length ? `<p class="small muted">Showing the first ${shown.length} of ${rep.rows.length} rows.</p>` : ""}</section>`;
      $("#rep-csv").disabled = !rep.rows.length;
      $("#rep-pdf").disabled = !rep.rows.length;
    };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Reports · export</div><h1>Market Reports</h1><p>Seven reports built from the same data as the screens. Export a CSV for spreadsheets, or print to PDF from the browser (choose Save as PDF as the destination).</p></div></div>
      <section class="card"><form class="form-grid" id="rep-f" style="align-items:end">
        <label class="field" style="grid-column:span 2">Report type<select id="rep-k">${kinds.map((k) => `<option value="${k.key}" ${k.key === kind ? "selected" : ""}>${esc(k.label)}</option>`).join("")}</select></label>
        <label class="field">Period<select id="rep-d">${dayOpts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
        <label class="field">Market<select id="rep-m"><option value="0">All markets</option>${S.meta.markets.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select></label>
        <label class="field">Commodity<select id="rep-c"><option value="0">All commodities</option>${S.meta.commodities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
        <div class="toolbar" style="grid-column:1/-1"><button class="btn primary" type="submit">Generate report</button><button class="btn" type="button" id="rep-csv" disabled>Export CSV</button><button class="btn" type="button" id="rep-pdf" disabled>Print / Save as PDF</button></div>
      </form></section><div id="rep-out"></div>`;
    const syncDays = () => { days = null; $("#rep-d").value = String(K().default_days); $("#rep-d").disabled = kind === "forecast" || kind === "daily"; };
    $("#rep-k").onchange = (e) => { kind = e.target.value; lsSet("repKind", kind); syncDays(); run(); };
    $("#rep-d").onchange = (e) => { days = +e.target.value; };
    $("#rep-m").onchange = (e) => { market = +e.target.value; };
    $("#rep-c").onchange = (e) => { commodity = +e.target.value; };
    $("#rep-f").onsubmit = (e) => { e.preventDefault(); days = +$("#rep-d").value; run(); };
    $("#rep-csv").onclick = () => downloadCsv(`${kind}-report.csv`, rep.columns, rep.rows);
    $("#rep-pdf").onclick = () => printReport(rep.title, `Generated from TINDA-PRICE Bagsakan · data as of ${fmtDate(rep.as_of)}`,
      `<table>${rep.summary.map((s) => `<tr><th>${esc(s.label)}</th><td>${esc(s.value)}</td></tr>`).join("")}</table>${tableHtml(rep.columns, rep.rows.slice(0, 400))}`);
    syncDays();
    await run();
  }

  // ------------------------------------------------------------------ market comparison
  async function pageComparison(page) {
    const list = S.meta.commodities;
    let cid = lsGet("cmpC", S.sel.c), period = +lsGet("cmpP", 30), picked = null;
    const hidden = new Set();
    const colors = SERIES();
    const load = () => api(`/api/market-comparison?commodity_id=${cid}`);
    const spread = await api("/api/market-comparison?commodity_id=0");
    let d = await load();
    const draw = () => {
      const p = d.periods[String(period)], rows = p.markets;
      const mk = (code) => d.markets.find((m) => m.code === code);
      const cheapest = p.markets.find((r) => r.code === p.cheapest), dearest = p.markets.find((r) => r.code === p.dearest);
      $("#cmp-kpis").innerHTML = `<div class="kpi hero"><span class="eyebrow">Cheapest market</span><span class="v" style="font-size:1.3rem">${esc(mk(p.cheapest).name)}</span><span class="sub">${peso(cheapest.avg)} average · ${period} days</span></div>
        <div class="kpi"><span class="eyebrow">Most expensive</span><span class="v" style="font-size:1.3rem">${esc(mk(p.dearest).name)}</span><span class="sub">${peso(dearest.avg)} average</span></div>
        <div class="kpi"><span class="eyebrow">Price difference</span><span class="v">${peso(p.difference)}</span><span class="sub">${pctTxt(p.difference_pct, 1)} above the cheapest</span></div>
        <div class="kpi"><span class="eyebrow">Lowest recorded price</span><span class="v" style="font-size:1.3rem">${peso(p.lowest_recorded.price)}</span><span class="sub">${esc(mk(p.lowest_recorded.market).name)} · ${fmtDate(p.lowest_recorded.date)}</span></div>`;
      $("#cmp-bars").innerHTML = rows.slice().sort((a, b) => a.avg - b.avg).map((r) => {
        const max = Math.max(...rows.map((x) => x.avg)), w = (r.avg / max) * 100, low = r.code === p.cheapest;
        return `<div class="cmp-row"><div class="cmp-name"><strong>${esc(r.name)}</strong><span class="muted small">${r.code}</span></div><div class="cmp-track"><div class="cmp-fill ${low ? "low" : ""}" style="width:${w}%"></div></div><div class="cmp-val num">${peso(r.avg)}${low ? ' <span class="pill good">lowest</span>' : ""}</div></div>`;
      }).join("");
      $("#cmp-table").innerHTML = `<table><thead><tr><th>Market</th><th class="n">Today</th><th class="n">${period}-day average</th><th class="n">Low (date)</th><th class="n">High (date)</th><th class="n">vs cheapest</th><th class="n">Rank</th></tr></thead><tbody>
        ${[...rows].sort((a, b) => a.rank - b.rank).map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td class="n num">${peso(r.today)}</td><td class="n num">${peso(r.avg)}</td><td class="n num">${peso(r.low)}<div class="muted small">${shortDate(r.low_date)}</div></td><td class="n num">${peso(r.high)}<div class="muted small">${shortDate(r.high_date)}</div></td><td class="n">${r.code === p.cheapest ? '<span class="pill good">cheapest</span>' : chg(r.vs_cheapest_pct)}</td><td class="n num">${r.rank}</td></tr>`).join("")}</tbody></table>`;
      const codes = d.markets.map((m) => m.code), n = Math.min(period, d.series.dates.length);
      $("#cmp-chips").innerHTML = codes.map((k, i) => `<button class="chip ${hidden.has(k) ? "" : "on"}" data-k="${k}"><span class="sw" style="background:${colors[i]}"></span>${esc(mk(k).name)}</button>`).join("");
      $$("#cmp-chips .chip").forEach((b) => (b.onclick = () => { hidden.has(b.dataset.k) ? hidden.delete(b.dataset.k) : hidden.add(b.dataset.k); draw(); }));
      S.charts.forEach((c) => c.canvas && c.canvas.id === "cmp-line" && c.destroy()); S.charts = S.charts.filter((c) => !(c.canvas && c.canvas.id === "cmp-line"));
      mkChart($("#cmp-line"), { type: "line", data: { labels: d.series.dates.slice(-n), datasets: codes.filter((k) => !hidden.has(k)).map((k) => line(mk(k).name, d.series.prices[k].slice(-n), colors[codes.indexOf(k)], { borderWidth: 1.6 })) }, options: baseOptions() });
    };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Market comparison · wholesale</div><h1>${esc(d.commodity.name)} – Wholesale Price Comparison</h1><p>Which bagsakan sells this commodity cheapest, which is the most expensive, and by how much. Per ${esc(d.commodity.unit)}. Dataset values (synthetic), as of ${fmtDate(d.as_of)}.</p></div></div>
      <section class="card"><form class="form-grid" style="align-items:end"><label class="field">Commodity<select id="cmp-c">${optionsByCategory(list.map((c) => ({ ...c, status: "active" })), cid)}</select></label>
        <label class="field">Period<div class="seg" id="cmp-p">${[[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "1 year"]].map(([v, l]) => `<button type="button" data-v="${v}" class="${v === period ? "on" : ""}">${l}</button>`).join("")}</div></label></form></section>
      <section class="kpis" id="cmp-kpis"></section>
      <section class="card"><div class="card-head"><div><h2>Price by market</h2><p>Average for the period. Green: cheapest.</p></div></div><div id="cmp-bars"></div></section>
      <section class="card"><div class="card-head"><div><h2>Market comparison table</h2><p>Compare any markets, ranked by average price</p></div></div><div class="table-wrap" id="cmp-table"></div></section>
      <section class="card"><div class="card-head"><div><h2>Historical comparison</h2><p>Daily average at each market. Click a market to compare or hide it.</p></div></div><div class="chips" id="cmp-chips" style="margin-bottom:10px"></div><div class="chart tall"><canvas id="cmp-line"></canvas></div></section>
      <section class="card"><div class="card-head"><div><h2>All commodities: where the spread is widest today</h2><p>Cheapest and most expensive market for each commodity</p></div></div><div class="table-wrap"><table><thead><tr><th>Commodity</th><th>Cheapest</th><th class="n">Price</th><th>Most expensive</th><th class="n">Price</th><th class="n">Difference</th><th class="n">30-day spread</th></tr></thead><tbody>
        ${spread.spread.rows.map((r) => `<tr class="click" data-cid="${r.id}"><td><strong>${esc(r.name)}</strong> <span class="muted small">per ${esc(r.unit)}</span></td><td>${esc(r.cheapest)}</td><td class="n num">${peso(r.cheapest_price)}</td><td>${esc(r.dearest)}</td><td class="n num">${peso(r.dearest_price)}</td><td class="n num">${peso(r.difference)} <span class="muted small">(${pctTxt(r.difference_pct, 0)})</span></td><td class="n">${pctTxt(r.avg30_difference_pct, 0)}</td></tr>`).join("")}</tbody></table></div></section>`;
    $("#cmp-c").onchange = async (e) => { cid = +e.target.value; lsSet("cmpC", cid); d = await load(); draw(); };
    bindSeg("cmp-p", (v) => { period = +v; lsSet("cmpP", period); draw(); });
    $$("tr[data-cid]", page).forEach((tr) => (tr.onclick = async () => { cid = +tr.dataset.cid; lsSet("cmpC", cid); $("#cmp-c").value = String(cid); d = await load(); draw(); window.scrollTo({ top: 0, behavior: "smooth" }); }));
    draw();
  }

  // ------------------------------------------------------------------ supply and market insights
  async function pageInsights(page) {
    const list = S.meta.commodities;
    let cid = lsGet("insC", 0);
    const load = () => api(`/api/insights?${cid ? "commodity_id=" + cid + "&" : ""}days=90`);
    const d = await load();
    const sel = d.selected;
    const statusPillI = (s) => `<span class="pill ${s === "High" ? "good" : s === "Low" ? "bad" : ""}">${s === "High" ? "▲ high" : s === "Low" ? "▼ low" : "normal"}</span>`;
    const relPill = (c) => (c == null ? '<span class="muted">–</span>' : `<span class="pill ${c <= -0.1 ? "good" : c >= 0.1 ? "accent" : ""}">${fmt(c, 2)}</span>`);
    const high = d.commodities.filter((r) => r.status === "High").length, low = d.commodities.filter((r) => r.status === "Low").length;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Supply and market insights · last 90 days</div><h1>Supply &amp; Market Insights</h1><p>How supply is moving and how prices move with it. Supply is High when the last 90 days are more than 5% above a typical 90 days over the past year, and Low when they are more than 5% below. The price-supply relationship is measured from the data, not assumed.</p></div></div>
      <section class="card"><form class="form-grid" style="align-items:end"><label class="field">Focus commodity<select id="ins-c"><option value="0">All commodities</option>${optionsByCategory(list.map((c) => ({ ...c, status: "active" })), cid)}</select></label>
        <div class="note-box" style="grid-column:span 2">${high} commodities with high supply · ${low} with low supply in the last 90 days. ${sel ? `Relationship for ${esc(sel.commodity.name)}: ${esc(sel.relation.interpretation)}` : "Pick a commodity to see its trends, markets and price-supply relationship."}</div></form></section>
      ${sel ? `<section class="kpis"><div class="kpi hero"><span class="eyebrow">Arrivals · 90 days</span><span class="v">${kgTxt(d.commodities.find((r) => r.id === sel.commodity.id).arrivals_kg)}</span><span class="sub">${chg(d.commodities.find((r) => r.id === sel.commodity.id).change_pct)} vs previous 90 days</span></div>
        <div class="kpi"><span class="eyebrow">Highest supply market</span><span class="v" style="font-size:1.2rem">${esc(sel.high_markets[0].name)}</span><span class="sub">${kgTxt(sel.high_markets[0].kg)} · ${fmt(sel.high_markets[0].share, 0)}% share</span></div>
        <div class="kpi"><span class="eyebrow">Lowest supply market</span><span class="v" style="font-size:1.2rem">${esc(sel.low_markets[0].name)}</span><span class="sub">${kgTxt(sel.low_markets[0].kg)} · ${fmt(sel.low_markets[0].share, 0)}% share</span></div>
        <div class="kpi"><span class="eyebrow">Price–supply correlation</span><span class="v">${sel.relation.corr == null ? "–" : fmt(sel.relation.corr, 2)}</span><span class="sub">daily changes, R² ${sel.relation.r2 == null ? "–" : fmt(sel.relation.r2, 3)}</span></div></section>
      <section class="grid g2"><div class="card"><div class="card-head"><div><h2>Commodity supply trend</h2><p>Weekly arrivals by market, last 26 weeks (kg)</p></div></div><div class="chart tall"><canvas id="ins-trend"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Arrival trend</h2><p>Monthly arrivals, last 12 months (kg)</p></div></div><div class="chart tall"><canvas id="ins-month"></canvas></div></div></section>
      <section class="grid g2"><div class="card"><div class="card-head"><div><h2>Price and supply relationship</h2><p>Each dot is one market-day: change in arrivals (x) against change in price (y), last 365 days</p></div></div><div class="chart tall"><canvas id="ins-scatter"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Market supply comparison</h2><p>Arrivals per market for ${esc(sel.commodity.name)}, last 90 days</p></div></div><div class="table-wrap"><table><thead><tr><th>Market</th><th class="n">Arrivals</th><th class="n">Share</th><th></th></tr></thead><tbody>
          ${sel.markets.slice().sort((a, b) => b.kg - a.kg).map((m) => `<tr><td><strong>${esc(m.name)}</strong></td><td class="n num">${kgTxt(m.kg)}</td><td class="n num">${fmt(m.share, 1)}%</td><td>${sel.high_markets.some((x) => x.market_id === m.market_id) ? '<span class="pill good">high supply</span>' : sel.low_markets.some((x) => x.market_id === m.market_id) ? '<span class="pill bad">low supply</span>' : ""}</td></tr>`).join("")}</tbody></table></div>
          <p class="small muted" style="margin:10px 0 0">${esc(sel.relation.interpretation)} ${esc(d.relation_note)}</p></div></section>` : ""}
      <section class="card"><div class="card-head"><div><h2>Supply availability · all commodities</h2><p>Arrivals in the last 90 days compared with the previous 90 days and with a typical 90 days in the past year</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Commodity</th><th>Supply status</th><th class="n">Arrivals</th><th class="n">vs previous 90 days</th><th class="n">vs typical</th><th class="n">Price, 90 days</th><th class="n">Price–supply correlation</th></tr></thead><tbody>
          ${d.commodities.map((r) => `<tr class="click" data-cid="${r.id}"><td><strong>${esc(r.name)}</strong> <span class="muted small">${esc(r.category)}</span></td><td>${statusPillI(r.status)}</td><td class="n num">${kgTxt(r.arrivals_kg)}</td><td class="n">${chg(r.change_pct)}</td><td class="n">${chg(r.vs_typical_pct)}</td><td class="n">${chg(r.price_change_pct)}</td><td class="n">${relPill(r.corr)}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>Market supply comparison · all commodities</h2><p>Share of total arrivals, last 90 days</p></div></div><div class="table-wrap"><table><thead><tr><th>Market</th><th class="n">Arrivals</th><th class="n">Share</th></tr></thead><tbody>
        ${d.markets.map((m) => `<tr><td><strong>${esc(m.name)}</strong></td><td class="n num">${kgTxt(m.kg)}</td><td class="n num">${fmt(m.share, 1)}%</td></tr>`).join("")}</tbody></table></div></section>`;
    $("#ins-c").onchange = (e) => { cid = +e.target.value; lsSet("insC", cid); route(); };
    $$("tr[data-cid]", page).forEach((tr) => (tr.onclick = () => { cid = +tr.dataset.cid; lsSet("insC", cid); route(); }));
    if (!sel) return;
    const colors = SERIES(), so = baseOptions((v) => fmt(v / 1000, 1) + " t");
    mkChart($("#ins-trend"), { type: "bar", data: { labels: sel.trend.labels, datasets: Object.keys(sel.trend.series).map((k, i) => ({ label: k, data: sel.trend.series[k], backgroundColor: colors[i % colors.length], stack: "w", borderRadius: 2, barPercentage: 0.9, categoryPercentage: 0.9 })) }, options: { ...so, scales: { x: { ...so.scales.x, stacked: true }, y: { ...so.scales.y, stacked: true } } } });
    mkChart($("#ins-month"), { type: "line", data: { labels: sel.monthly.labels, datasets: [line("Arrivals (kg)", sel.monthly.kg, cssVar("--s2"), { borderWidth: 2.2, fill: true, backgroundColor: tint(cssVar("--s2"), 0.12) })] }, options: baseOptions((v) => fmt(v / 1000, 0) + " t") });
    const sc = baseOptions((v) => fmt(v, 2));
    sc.interaction = { mode: "nearest", intersect: true };
    mkChart($("#ins-scatter"), { type: "scatter", data: { datasets: [{ label: "Market-day", data: sel.scatter.map(([x, y]) => ({ x, y })), backgroundColor: tint(cssVar("--s1"), 0.45), pointRadius: 3 }] },
      options: { ...sc, plugins: { ...sc.plugins, tooltip: { ...sc.plugins.tooltip, callbacks: { label: (c) => ` arrivals ${pctTxt(c.raw.x * 100, 1)} · price ${pctTxt(c.raw.y * 100, 1)}` } } }, scales: { x: { title: { display: true, text: "Change in arrivals (daily, log)", color: cssVar("--muted") }, grid: { color: cssVar("--line") }, ticks: { color: cssVar("--muted") } }, y: { title: { display: true, text: "Change in price (daily, log)", color: cssVar("--muted") }, grid: { color: cssVar("--line") }, ticks: { color: cssVar("--muted") } } } } });
  }

  // ------------------------------------------------------------------ price scenario analysis
  async function pageScenarios(page) {
    const d = await api("/api/scenarios");
    const byId = Object.fromEntries(d.commodities.map((c) => [c.id, c]));
    let beta = +lsGet("scBeta", d.assumed);
    const defaults = [{ id: 1, name: "Arrivals drop 20%", cid: d.commodities[0].id, kind: "supply", amount: -20 },
      { id: 2, name: "Arrivals drop 10%", cid: d.commodities[0].id, kind: "supply", amount: -10 },
      { id: 3, name: "Price up 10% (direct)", cid: d.commodities[0].id, kind: "price", amount: 10 }];
    let list = lsGet("scList", defaults), nextId = Math.max(0, ...list.map((s) => s.id)) + 1;
    const calc = (s) => {
      const c = byId[s.cid], p0 = c.price;
      if (s.kind === "supply") { const pct = Math.exp(beta * Math.log(1 + s.amount / 100)) - 1; return { p1: p0 * (1 + pct), pct: pct * 100, arrivals: s.amount }; }
      const pct = s.amount / 100, implied = Math.exp(Math.log(1 + pct) / beta) - 1;
      return { p1: p0 * (1 + pct), pct: s.amount, arrivals: implied * 100 };
    };
    const draw = () => {
      const rows = list.map((s) => ({ s, c: byId[s.cid], r: calc(s) }));
      $("#sc-out").innerHTML = `<section class="card"><div class="card-head"><div><h2>Compare scenarios</h2><p>Estimated price after each scenario, using the elasticity above. Scenarios show direction and size, not a forecast.</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Scenario</th><th>Commodity</th><th>Shock</th><th class="n">Today</th><th class="n">Estimated price</th><th class="n">Price impact</th><th class="n">Arrivals impact</th><th></th></tr></thead><tbody>
        ${rows.map(({ s, c, r }) => `<tr><td><input class="input" data-sn="${s.id}" value="${esc(s.name)}" aria-label="Scenario name" style="min-width:170px"></td><td>${esc(c.name)}</td><td class="small">${s.kind === "supply" ? "Arrivals " + (s.amount > 0 ? "+" : "") + s.amount + "%" : "Price " + (s.amount > 0 ? "+" : "") + s.amount + "% (direct)"}</td>
          <td class="n num">${peso(c.price)}</td><td class="n num"><strong>${peso(r.p1)}</strong></td><td class="n">${chg(r.pct)}</td><td class="n">${s.kind === "supply" ? `<span class="small">${pctTxt(s.amount, 0)}</span>` : `<span class="small">${pctTxt(r.arrivals, 0)} <span class="muted">implied</span></span>`}</td>
          <td class="n">${rowActions(`<button class="btn sm" data-ds="${s.id}">Remove</button>`)}</td></tr>`).join("")}</tbody></table></div>
        <form class="form-grid" id="sc-add" style="margin-top:14px;align-items:end">
          <label class="field">Scenario name<input id="sa-n" placeholder="e.g. Typhoon cuts supply" maxlength="60"></label>
          <label class="field">Commodity<select id="sa-c">${optionsByCategory(d.commodities.map((c) => ({ id: c.id, name: c.name, category: c.category, status: "active" })), rows[0] ? rows[0].s.cid : d.commodities[0].id)}</select></label>
          <label class="field">Shock<select id="sa-k"><option value="supply">Change in arrivals (%)</option><option value="price">Change in price (%)</option></select></label>
          <label class="field">Size (%)<input id="sa-a" type="number" step="1" min="-90" max="200" value="-20"></label>
          <div class="form-actions"><button class="btn primary" type="submit">Add scenario</button></div></form>
        </section>`;
      $$("[data-sn]").forEach((inp) => (inp.onchange = () => { const s = list.find((x) => x.id === +inp.dataset.sn); s.name = inp.value.trim().slice(0, 60) || s.name; lsSet("scList", list); draw(); }));
      $$("[data-ds]").forEach((b) => (b.onclick = () => { list = list.filter((x) => x.id !== +b.dataset.ds); lsSet("scList", list); draw(); }));
      $("#sc-add").onsubmit = (e) => { e.preventDefault(); const a = +$("#sa-a").value; if (!a) return toast("Enter a size other than 0"); list.push({ id: nextId++, name: $("#sa-n").value.trim() || "Scenario " + nextId, cid: +$("#sa-c").value, kind: $("#sa-k").value, amount: a }); lsSet("scList", list); draw(); };
      S.charts.forEach((c) => c.canvas && c.canvas.id === "sc-chart" && c.destroy()); S.charts = S.charts.filter((c) => !(c.canvas && c.canvas.id === "sc-chart"));
      const o = baseOptions((v) => pctTxt(v, 0));
      mkChart($("#sc-chart"), { type: "bar", data: { labels: rows.map(({ s }) => s.name), datasets: [{ label: "Price impact", data: rows.map(({ r }) => +r.pct.toFixed(2)), backgroundColor: rows.map(({ r }) => (r.pct >= 0 ? cssVar("--s1") : cssVar("--s2"))), borderRadius: 4, barPercentage: 0.6 }] }, options: { ...o, plugins: { ...o.plugins, legend: { display: false } }, scales: { ...o.scales, x: { ...o.scales.x, ticks: { ...o.scales.x.ticks, callback(v) { return this.getLabelForValue(v); } } } } } });
    };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Scenario analysis · what if</div><h1>Price Scenario Analysis</h1><p>What a change in arrivals or prices would do to a commodity's price, using a price elasticity. The data check shows whether the history supports the assumed value.</p></div></div>
      <section class="card"><div class="card-head"><div><h2>Method</h2><p>${esc(d.methodology)}</p></div></div>
        <div class="form-grid" style="align-items:end"><label class="field">Assumed price elasticity to arrivals<div class="toolbar"><input type="range" id="sc-b" min="-1" max="-0.05" step="0.05" value="${beta}" aria-label="Elasticity"><span class="mono" id="sc-bv">${fmt(beta, 2)}</span></div></label>
          <button class="btn" id="sc-reset">Reset to ${fmt(d.assumed, 2)}</button></div></section>
      <div id="sc-out"></div>
      <section class="card"><div class="card-head"><div><h2>Elasticity by commodity</h2><p>Assumed value used for scenarios, beside the value estimated from the data (last 365 days, daily changes, pooled over markets)</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Commodity</th><th class="n">Price today</th><th class="n">Estimated from data</th><th class="n">Fit (R²)</th><th class="n">Sample</th><th>Data check</th></tr></thead><tbody>
        ${d.commodities.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td class="n num">${peso(c.price)}</td><td class="n num">${c.beta_data == null ? "–" : fmt(c.beta_data, 3)}</td><td class="n num">${c.r2 == null ? "–" : fmt(c.r2, 3)}</td><td class="n num">${fmt(c.n, 0)}</td><td>${c.data_check === "confirms" ? '<span class="pill good">confirms sign</span>' : c.data_check === "insufficient" ? '<span class="pill">insufficient data</span>' : '<span class="pill warn">does not confirm</span>'}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><h2>Estimated price impact</h2></div><div class="chart tall"><canvas id="sc-chart"></canvas></div></section>`;
    $("#sc-b").oninput = (e) => { beta = +e.target.value; $("#sc-bv").textContent = fmt(beta, 2); lsSet("scBeta", beta); draw(); };
    $("#sc-reset").onclick = () => { beta = d.assumed; lsSet("scBeta", beta); $("#sc-b").value = String(beta); $("#sc-bv").textContent = fmt(beta, 2); draw(); };
    draw();
  }

  // ------------------------------------------------------------------ watchlist
  async function pageWatchlist(page) {
    const pf = S.prefill || { c: S.sel.c, m: S.sel.m, price: null };
    S.prefill = null;
    const render = (items) => {
      page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Predictive alerts</div><h1>Watchlist</h1><p>Set a target price. You'll see it in your notifications when it's hit${S.user.role === "supplier" ? "" : ", and the forecast tells you when it's expected to happen"}.</p></div></div>
        <section class="card"><form id="w-form" class="form-grid">
          <label class="field">Commodity<select id="w-c">${commodityOptions(pf.c)}</select></label>
          <label class="field">Market<select id="w-m">${marketOptions(pf.m)}</select></label>
          <label class="field">Alert when price is<select id="w-d"><option value="below">at or below</option><option value="above">at or above</option></select></label>
          <label class="field">Target (₱)<input id="w-p" type="number" step="0.5" min="0.5" required value="${pf.price ? Math.round(pf.price * 0.9) : ""}"></label>
          <button class="btn primary" type="submit">Add to watchlist</button></form></section>
        <section class="card">${items.length ? `<div class="table-wrap"><table><thead><tr><th>Commodity</th><th>Market</th><th class="n">Now</th><th class="n">Target</th><th>Status</th><th>Expected</th><th></th></tr></thead><tbody>
          ${items.map((w) => `<tr><td><strong>${esc(w.commodity)}</strong></td><td>${w.market}</td><td class="n num">${peso(w.price)}</td><td class="n num">${w.direction === "below" ? "≤" : "≥"} ${peso(w.target_price)}</td><td>${w.triggered ? '<span class="pill good">✓ target hit</span>' : '<span class="pill">watching</span>'}</td><td class="small">${w.triggered ? "now" : w.expected_date ? "forecast: " + fmtDate(w.expected_date) : '<span class="muted">not within 30 days</span>'}</td><td class="n">${rowActions(`<button class="btn sm" data-wh="${w.commodity_id}:${w.market_id}">History</button><button class="btn sm" data-wf="${w.commodity_id}:${w.market_id}">Forecast</button><button class="btn sm bad" data-del="${w.id}">Remove</button>`)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">Nothing on your watchlist yet. Add a commodity above.</div>'}</section>`;
      $("#w-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/watchlist", { method: "POST", body: { commodity_id: +$("#w-c").value, market_id: +$("#w-m").value, direction: $("#w-d").value, target_price: +$("#w-p").value } }); toast("Added to watchlist"); render(r.items); refreshBell(); } catch (er) { toast(er.message); } };
      $$("[data-del]", page).forEach((b) => (b.onclick = async () => { const r = await api(`/api/watchlist/${b.dataset.del}`, { method: "DELETE" }); render(r.items); refreshBell(); }));
      $$("[data-wh]", page).forEach((b) => (b.onclick = () => { const [c, m] = b.dataset.wh.split(":").map(Number); S.sel.c = c; S.sel.m = m; lsSet("selC", c); go("commodity"); }));
      $$("[data-wf]", page).forEach((b) => (b.onclick = () => { const [c, m] = b.dataset.wf.split(":").map(Number); S.sel.c = c; S.sel.m = m; lsSet("selC", c); lsSet("selM", m); go("forecast"); }));
    };
    render((await api("/api/watchlist")).items);
  }

  // ------------------------------------------------------------------ models (CRISP-DM)
  const MODEL_INFO = {
    MA: ["Moving average", "Mean of the last 7 days", "Legacy v1 model, kept as a simple reference"],
    LR: ["Linear trend", "Least-squares line through the last 60 days", "Legacy v1 model"],
    HW: ["Holt-Winters exponential smoothing", "Damped additive trend with weekly seasonality; smoothing parameters chosen by grid search for each series", "Series with a clear weekly or seasonal rhythm"],
    GBM: ["Gradient-boosted trees (scikit-learn)", "One global model across all series; daily log-returns from momentum, volatility, typhoons, holidays and last year's seasonal move; multi-day forecasts are recursive", "Shared patterns across commodities and markets"],
    ENS: ["Inverse-MAPE ensemble", "Weighted average of the best three models for the series; weights come from an earlier validation window", "Combines strengths when no single model dominates"],
    NAIVE: ["Naive baseline", "Tomorrow's price equals today's", "The bar every model must beat"],
  };
  async function pageModels(page) {
    const d = await api("/api/models");
    const lb = d.leaderboard, best = lb.filter((l) => l.model !== "NAIVE").reduce((a, b) => (a.mape < b.mape ? a : b));
    const names = ["MA", "LR", "HW", "GBM", "ENS", "NAIVE"];
    let cFilter = 0, mFilter = 0;
    const perModel = Object.fromEntries(names.map((k) => [k, d.series.filter((s) => s.model === k).length]));
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">CRISP-DM · modeling &amp; evaluation</div><h1>Forecasting Models</h1><p>${d.n_series} series (commodity × market), ${fmt(d.n_observations, 0)} daily observations. Trained ${esc(d.trained_at.replace("T", " "))} on data to ${fmtDate(d.as_of)}, in ${d.train_seconds}s.${d.stale ? ' <span class="pill warn">stale: newer data since training</span>' : ' <span class="pill good">current</span>'}</p></div>
      ${isAdmin() ? '<button class="btn primary" id="retrain">Retrain models</button>' : ""}</div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Best model</span><span class="v" style="font-size:1.2rem">${esc(best.label)}</span><span class="sub">${fmt(best.mape)}% MAPE · ${pctTxt(best.skill)} vs naive</span></div>
        <div class="kpi"><span class="eyebrow">Holdout</span><span class="v">${d.backtest_days} days</span><span class="sub">${shortDate(d.backtest_dates[0])} – ${shortDate(d.backtest_dates[d.backtest_dates.length - 1])}</span></div>
        <div class="kpi"><span class="eyebrow">GBM training rows</span><span class="v">${fmt(d.gbm.n_train_rows, 0)}</span><span class="sub">${d.gbm.n_features} features · ${d.gbm.n_iter} boosting rounds</span></div>
        <div class="kpi"><span class="eyebrow">Interval coverage</span><span class="v">${fmt(lb.find((l) => l.model === best.model).coverage, 0)}%</span><span class="sub">target 80%, ${best.model}</span></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Model information</h2><p>What each model is, and how many series it is the best model for</p></div></div><div class="table-wrap"><table><thead><tr><th>Model</th><th>Algorithm</th><th>Used for</th><th class="n">MAPE</th><th class="n">Best for series</th></tr></thead><tbody>
        ${names.map((k) => { const l = lb.find((x) => x.model === k); return `<tr><td><strong>${esc(MODEL_INFO[k][0])}</strong><div class="muted small mono">${k}</div></td><td class="small">${esc(MODEL_INFO[k][1])}</td><td class="small">${esc(MODEL_INFO[k][2])}</td><td class="n num">${l ? fmt(l.mape) + "%" : "–"}</td><td class="n num">${perModel[k] || 0}</td></tr>`; }).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>Series performance</h2><p>Best model, holdout accuracy and training status for each commodity and market</p></div><div class="toolbar">
        <select class="input" id="ms-c" aria-label="Commodity"><option value="0">All commodities</option>${S.meta.commodities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
        <select class="input" id="ms-m" aria-label="Market"><option value="0">All markets</option>${S.meta.markets.map((m) => `<option value="${m.id}">${esc(m.code)}</option>`).join("")}</select></div></div>
        <div class="table-wrap"><table><thead><tr><th>Commodity</th><th>Market</th><th>Best model</th><th class="n">MAE</th><th class="n">RMSE</th><th class="n">MAPE</th><th class="n">Coverage</th><th>Status</th></tr></thead><tbody id="ms-body"></tbody></table></div></section>
      <section class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>Leaderboard</h2><p>Average over all ${d.n_series} series on the holdout. Lower MAPE is better.</p></div></div><div class="table-wrap"><table><thead><tr><th>Model</th><th class="n">MAPE</th><th class="n">Median</th><th class="n">MAE</th><th class="n">RMSE</th><th class="n">Coverage</th><th class="n">Skill vs naive</th><th class="n">Series won</th></tr></thead><tbody>
          ${[...lb].sort((a, b) => a.mape - b.mape).map((l) => `<tr><td><strong>${esc(l.label)}</strong> <span class="muted small">${l.model}</span> ${l.model === best.model ? '<span class="pill good">best</span>' : ""}</td><td class="n num">${fmt(l.mape)}%</td><td class="n num">${fmt(l.median_mape)}%</td><td class="n num">${peso(l.mae)}</td><td class="n num">${peso(l.rmse)}</td><td class="n num">${l.coverage == null ? "–" : fmt(l.coverage, 0) + "%"}</td><td class="n">${l.model === "NAIVE" ? '<span class="muted">baseline</span>' : `<span class="pill ${l.skill > 0 ? "good" : "bad"}">${pctTxt(l.skill)}</span>`}</td><td class="n num">${l.wins ?? "–"}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>MAPE by model</h2></div><div class="chart"><canvas id="m-bar"></canvas></div></div>
      </section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Accuracy by category</h2><p>MAPE %, best per row highlighted</p></div></div><div class="table-wrap"><table><thead><tr><th>Category</th>${names.map((n) => `<th class="n">${n}</th>`).join("")}</tr></thead><tbody>
          ${d.by_category.map((r) => { const b = Math.min(...names.map((n) => r[n])); return `<tr><td>${esc(r.category)}</td>${names.map((n) => `<td class="n num"><span class="${r[n] === b ? "cell-best" : ""}" style="padding:2px 5px">${fmt(r[n])}</span></td>`).join("")}</tr>`; }).join("")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><div><h2>What drives the GBM</h2><p>Permutation importance on the holdout days: how much error rises when a feature is shuffled</p></div></div><div class="chart tall"><canvas id="m-fi"></canvas></div></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Training history</h2><p>The model in use, and each retraining recorded in the audit trail</p></div></div><div class="table-wrap"><table><thead><tr><th>Trained</th><th>By</th><th class="n">Duration</th><th>Data up to</th><th class="n">Series</th><th>Best model</th><th>Status</th></tr></thead><tbody>
        ${d.training.map((t) => `<tr><td class="small num">${esc(t.at.replace("T", " "))}</td><td>${esc(t.by)}</td><td class="n num">${t.seconds == null ? "–" : t.seconds + "s"}</td><td class="small">${t.data_as_of ? fmtDate(t.data_as_of) : "–"}</td><td class="n num">${t.series ?? "–"}</td><td class="small">${t.best ? esc(t.best) : "–"}</td><td>${t.current ? '<span class="pill good">in use</span>' : '<span class="pill">replaced</span>'}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>CRISP-DM lifecycle</h2><p>How the models were built, in order</p></div></div><div class="grid g3">
        ${d.crisp_dm.map((p, i) => `<div><div class="eyebrow">Step ${i + 1}</div><h3 style="margin:2px 0 4px">${esc(p.phase)}</h3><p class="small muted" style="margin:0">${esc(p.text)}</p></div>`).join("")}</div></section>`;
    const drawSeries = () => {
      const rows = d.series.filter((s) => (!cFilter || s.commodity_id === cFilter) && (!mFilter || s.market_id === mFilter));
      $("#ms-body").innerHTML = rows.length ? rows.slice(0, 250).map((s) => `<tr><td><strong>${esc(s.commodity)}</strong></td><td>${esc(s.market)}</td><td><span class="pill">${esc(s.label)}</span></td><td class="n num">${peso(s.mae)}</td><td class="n num">${peso(s.rmse)}</td><td class="n num">${fmt(s.mape, 2)}%</td><td class="n num">${fmt(s.coverage, 0)}%</td><td>${s.status === "current" ? '<span class="pill good">current</span>' : '<span class="pill warn">stale</span>'}</td></tr>`).join("")
        + (rows.length > 250 ? `<tr><td colspan="8" class="small muted">Showing 250 of ${rows.length} series. Narrow the filters to see more.</td></tr>` : "")
        : '<tr><td colspan="8" class="empty">No series match.</td></tr>';
    };
    drawSeries();
    $("#ms-c").onchange = (e) => { cFilter = +e.target.value; drawSeries(); };
    $("#ms-m").onchange = (e) => { mFilter = +e.target.value; drawSeries(); };
    const sorted = [...lb].sort((a, b) => a.mape - b.mape);
    const o = baseOptions((v) => fmt(v, 1) + "%");
    o.interaction = { mode: "nearest", intersect: true, axis: "x" };
    o.plugins.tooltip.callbacks.label = (c) => ` MAPE ${fmt(c.raw)}%`;
    mkChart($("#m-bar"), { type: "bar", data: { labels: sorted.map((l) => l.model), datasets: [{ label: "MAPE", data: sorted.map((l) => l.mape), backgroundColor: sorted.map((l) => (l.model === "NAIVE" ? cssVar("--faint") : l.model === best.model ? cssVar("--accent") : cssVar("--s1"))), borderRadius: 4, barPercentage: 0.6 }] }, options: o });
    const fi = d.feature_importance.slice(0, 12);
    const f = baseOptions((v) => fmt(v * 1e4, 1));
    f.indexAxis = "y"; f.scales.y.ticks.callback = function (v) { return this.getLabelForValue(v); }; f.scales.x.ticks.callback = (v) => fmt(v * 1e4, 1); f.scales.y.grid = { display: false }; f.scales.x.grid = { color: cssVar("--line") };
    f.interaction = { mode: "nearest", axis: "y", intersect: false };
    f.plugins.tooltip.callbacks.label = (c) => ` +${fmt(c.raw * 1e4, 2)} ×10⁻⁴ MAE`;
    mkChart($("#m-fi"), { type: "bar", data: { labels: fi.map((x) => x.feature.replace(/_/g, " ")), datasets: [{ label: "Importance", data: fi.map((x) => x.importance), backgroundColor: cssVar("--s1"), borderRadius: 3, barPercentage: 0.7 }] }, options: f });
    const rb = $("#retrain");
    if (rb) rb.onclick = async () => { rb.disabled = true; rb.textContent = "Training…"; try { await api("/api/models/retrain", { method: "POST" }); toast(DEMO ? "Demo build: models were trained when this snapshot was made." : "Models retrained"); route(); } catch (e) { toast(e.message); rb.disabled = false; } };
  }

  // ------------------------------------------------------------------ TOGAF architecture
  async function pageArchitecture(page) {
    const d = await api("/api/togaf");
    let cur = lsGet("admPhase", "A");
    const P = Object.fromEntries(d.phases.map((p) => [p.key, p]));
    if (!P[cur]) cur = "A";
    const ring = ["A", "B", "C-Data", "C-App", "D", "E", "F", "G", "H"];
    const sc = d.score;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Enterprise architecture · TOGAF ADM</div><h1>Architecture Repository</h1><p>The ADM cycle for TINDA-PRICE Bagsakan, generated from the running system: row counts, routes, model scores and compliance checks are live. Select a phase on the wheel.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Compliance checks</span><span class="v">${sc.compliance_passed}/${sc.compliance_total}</span><span class="sub">passing now (Phase G)</span></div>
        <div class="kpi"><span class="eyebrow">Requirements verified</span><span class="v">${sc.requirements_verified}/${sc.requirements_total}</span><span class="sub">traced to a unit test</span></div>
        <div class="kpi"><span class="eyebrow">Open change requests</span><span class="v">${sc.open_change_requests}</span><span class="sub">raised from evidence (Phase H)</span></div>
        <div class="kpi"><span class="eyebrow">Version</span><span class="v">${esc(d.version)}</span><span class="sub">generated ${esc(d.generated_at.replace("T", " "))}</span></div>
      </section>
      <section class="adm"><div class="card"><svg viewBox="0 0 400 430" id="adm-svg" role="img" aria-label="TOGAF ADM wheel"></svg><p class="small muted" style="margin:6px 0 0;text-align:center">Requirements Management sits at the centre of the cycle.</p></div>
        <div class="card phase-panel" id="adm-panel"></div></section>`;
    const drawWheel = () => {
      const cx = 200, cy = 240, R = 165, r = 78, n = ring.length;
      const arc = (i) => { const a0 = (i / n) * 2 * Math.PI - Math.PI / 2 - Math.PI / n, a1 = a0 + (2 * Math.PI) / n, g = 0.012; const p = (a, rad) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
        const [x0, y0] = p(a0 + g, R), [x1, y1] = p(a1 - g, R), [x2, y2] = p(a1 - g, r), [x3, y3] = p(a0 + g, r);
        return `M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1} L${x2} ${y2} A${r} ${r} 0 0 0 ${x3} ${y3} Z`; };
      const lab = (i) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2, rad = (R + r) / 2; return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; };
      const short = { A: ["A", "Vision"], B: ["B", "Business"], "C-Data": ["C", "Data"], "C-App": ["C", "Application"], D: ["D", "Technology"], E: ["E", "Opportunities"], F: ["F", "Migration"], G: ["G", "Governance"], H: ["H", "Change"] };
      $("#adm-svg").innerHTML = `
        <g class="seg-path" data-k="prelim" tabindex="0" role="button" aria-label="Preliminary phase"><rect x="130" y="8" width="140" height="44" rx="22" fill="${cur === "prelim" ? "var(--accent)" : "var(--surface-2)"}" stroke="var(--line)"/><text x="200" y="35" text-anchor="middle" font-size="13" font-weight="700" fill="${cur === "prelim" ? "var(--on-accent)" : "var(--fg)"}">Preliminary</text></g>
        <line x1="200" y1="52" x2="200" y2="${240 - 165}" stroke="var(--line)" stroke-width="2"/>
        ${ring.map((k, i) => { const on = k === cur, [x, y] = lab(i); return `<g class="seg-path" data-k="${k}" tabindex="0" role="button" aria-label="${esc(P[k].title)}"><path d="${arc(i)}" fill="${on ? "var(--accent)" : "var(--hero-bg)"}" stroke="var(--surface)" stroke-width="2"/><text x="${x}" y="${y - 3}" text-anchor="middle" font-size="17" font-weight="800" fill="${on ? "var(--on-accent)" : "var(--hero-fg)"}">${short[k][0]}</text><text x="${x}" y="${y + 13}" text-anchor="middle" font-size="9.5" fill="${on ? "var(--on-accent)" : "var(--hero-muted)"}">${short[k][1]}</text></g>`; }).join("")}
        <g class="seg-path" data-k="RM" tabindex="0" role="button" aria-label="Requirements Management"><circle cx="200" cy="240" r="70" fill="${cur === "RM" ? "var(--accent)" : "var(--surface-2)"}" stroke="var(--line)"/><text x="200" y="236" text-anchor="middle" font-size="12" font-weight="700" fill="${cur === "RM" ? "var(--on-accent)" : "var(--fg)"}">Requirements</text><text x="200" y="252" text-anchor="middle" font-size="12" font-weight="700" fill="${cur === "RM" ? "var(--on-accent)" : "var(--fg)"}">Management</text></g>`;
      $$("#adm-svg .seg-path").forEach((g) => { const sel = () => { cur = g.dataset.k; lsSet("admPhase", cur); drawWheel(); drawPanel(); }; g.onclick = sel; g.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), sel()); });
    };
    const tbl = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th${h.startsWith("#") ? ' class="n"' : ""}>${esc(h.replace("#", ""))}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
    const sect = (t, body) => `<h3 style="margin:18px 0 8px">${t}</h3>${body}`;
    const drawPanel = () => {
      const p = P[cur];
      let b = "";
      if (cur === "prelim") b = sect("Architecture principles", tbl(["ID", "Principle", "Statement", "Implication"], p.principles.map((x) => `<tr><td class="mono">${x.id}</td><td><strong>${esc(x.name)}</strong></td><td class="small">${esc(x.statement)}</td><td class="small muted">${esc(x.implication)}</td></tr>`))) + sect("Methods", tbl(["Method", "Used for"], p.methods.map((m) => `<tr><td><strong>${m.name}</strong></td><td>${esc(m.use)}</td></tr>`)));
      if (cur === "A") b = sect("Goals and live KPIs", tbl(["Goal", "KPI", "Target", "Actual", ""], p.goals.map((g) => `<tr><td>${esc(g.goal)}</td><td class="small">${esc(g.kpi)}</td><td class="mono">${esc(g.target)}</td><td class="mono"><strong>${esc(g.actual)}</strong></td><td>${g.met ? '<span class="pill good">✓ met</span>' : '<span class="pill bad">not met</span>'}</td></tr>`))) + sect("Stakeholders", tbl(["Stakeholder", "Concern", "Engagement"], p.stakeholders.map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td class="small">${esc(s.concern)}</td><td><span class="pill">${esc(s.engagement)}</span></td></tr>`)));
      if (cur === "B") b = sect("Business capabilities", tbl(["Capability", "Description", "Roles", ""], p.capabilities.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td class="small">${esc(c.desc)}</td><td class="small">${c.roles.map((r) => r.replace("store_owner", "owner").replace("supplier", "vendor")).join(", ")}</td><td><a href="#${c.page}">Open</a></td></tr>`))) + sect("Value stream: vendor report to store decision", `<div class="list">${p.value_stream.map((v, i) => `<div class="list-row"><span class="badge">${i + 1}</span><div class="grow"><div class="t">${esc(v.step)}</div><div class="muted small">${esc(v.actor)} · <span class="mono">${esc(v.system)}</span></div></div></div>`).join("")}</div>`);
      if (cur === "C-Data") b = sect("Dataset", `<dl class="kv"><dt>Period</dt><dd>${p.dataset.start} → ${p.dataset.end} (${p.dataset.days} days)</dd><dt>Coverage</dt><dd>${p.dataset.markets} markets × ${p.dataset.commodities} commodities</dd><dt>Origin</dt><dd>synthetic (data/generate_bagsakan_dataset.py)</dd></dl>`) + sect("Entities (live row counts)", tbl(["Entity", "#Rows"], p.entities.map((e) => `<tr><td class="mono">${e.entity}</td><td class="n num">${fmt(e.rows, 0)}</td></tr>`))) + sect("Relationships", `<div class="chips">${p.relationships.map((r) => `<span class="pill">${esc(r)}</span>`).join("")}</div>`) + sect(`Data-quality checks on ${fmt(p.quality.total_rows, 0)} rows`, p.quality.checks.map((c) => `<div class="check"><span class="ic ${c.passed ? "ok" : "no"}">${c.passed ? "✓" : "✗"}</span><div class="grow">${esc(c.check)}</div><span class="mono small">${c.violations} violations</span></div>`).join(""));
      if (cur === "C-App") b = sect("Components", tbl(["File", "#Lines", "Purpose"], p.components.map((c) => `<tr><td class="mono small">${esc(c.file)}</td><td class="n num">${c.loc}</td><td class="small">${esc(c.purpose)}</td></tr>`))) + sect(`API routes (${p.routes.length}) and enforced roles`, tbl(["Method", "Path", "Allowed roles"], p.routes.map((r) => `<tr><td class="mono small">${r.methods.join(", ")}</td><td class="mono small">${esc(r.path)}</td><td>${r.roles.map((x) => `<span class="pill ${x === "public" ? "" : x === "UNGUARDED" ? "bad" : "info"}">${esc(x.replace("store_owner", "owner").replace("supplier", "vendor"))}</span>`).join(" ")}</td></tr>`)));
      if (cur === "D") b = sect("Technology stack", tbl(["Layer", "Technology"], p.stack.map((s) => `<tr><td>${esc(s.layer)}</td><td class="mono">${esc(s.tech)}</td></tr>`))) + sect("Runtime", `<dl class="kv"><dt>App version</dt><dd>${esc(p.runtime.app_version)}</dd><dt>Database size</dt><dd>${p.runtime.db_size_mb ?? "–"} MB</dd><dt>Model training</dt><dd>${p.runtime.model_train_seconds}s, ${fmt(p.runtime.gbm_training_rows, 0)} GBM rows</dd><dt>Last trained</dt><dd>${esc(p.runtime.model_trained_at)}</dd></dl>`);
      if (cur === "E") b = sect("Gap analysis: v1 baseline → v2 target", tbl(["Area", "Baseline (v1)", "Target (v2)", "Status"], p.gaps.map((g) => `<tr><td><strong>${esc(g.area)}</strong></td><td class="small muted">${esc(g.baseline)}</td><td class="small">${esc(g.target)}</td><td>${g.status === "closed" ? '<span class="pill good">closed</span>' : '<span class="pill warn">open</span>'}</td></tr>`)));
      if (cur === "F") { const months = p.roadmap.flatMap((w) => [w.start, w.end]).sort(); const m0 = months[0], m1 = months[months.length - 1]; const idx = (m) => (+m.slice(0, 4)) * 12 + (+m.slice(5)); const span = idx(m1) - idx(m0) + 1;
        b = sect(`Roadmap ${m0} → ${m1}`, `<div class="gantt">${p.roadmap.map((w) => `<div><strong class="mono small">${w.wp}</strong> <span class="small">${esc(w.name)}</span><div class="muted small">${esc(w.transition)}</div></div><div class="track"><div class="bar" style="left:${((idx(w.start) - idx(m0)) / span) * 100}%;width:${((idx(w.end) - idx(w.start) + 1) / span) * 100}%;background:${w.status === "done" ? "var(--good)" : "var(--warn)"}" title="${w.start} – ${w.end} · ${w.status}"></div></div>`).join("")}</div><div class="legend" style="margin-top:10px"><span><i style="background:var(--good);height:8px"></i>done</span><span><i style="background:var(--warn);height:8px"></i>planned</span></div>`); }
      if (cur === "G") b = sect("Compliance checks (run now)", p.compliance.map((c) => `<div class="check"><span class="ic ${c.passed ? "ok" : "no"}">${c.passed ? "✓" : "✗"}</span><div class="grow"><strong class="small">${esc(c.check)}</strong><div class="muted small">${esc(c.evidence)}</div></div><span class="pill">${c.principle}</span></div>`).join(""));
      if (cur === "H") b = sect("Change requests", p.change_requests.length ? tbl(["ID", "Request", "Source", "Priority"], p.change_requests.map((c) => `<tr><td class="mono">${c.id}</td><td><strong class="small">${esc(c.title)}</strong><div class="muted small">${esc(c.detail)}</div></td><td class="small">${esc(c.source)}</td><td><span class="pill ${c.priority === "high" ? "bad" : c.priority === "medium" ? "warn" : ""}">${c.priority}</span></td></tr>`)) : '<div class="empty small">No open change requests.</div>') + sect("Change history (audit log)", tbl(["When", "Who", "Action", "Detail"], p.history.map((h) => `<tr><td class="mono small">${esc(h.at.replace("T", " "))}</td><td class="small">${esc(h.user || "system")}</td><td class="mono small">${esc(h.action)}</td><td class="small">${esc(h.detail)}</td></tr>`)));
      if (cur === "RM") b = sect("Traceability matrix", tbl(["ID", "Requirement", "Phase", "Module", "Interface", "Test", "Status"], p.requirements.map((r) => `<tr><td class="mono">${r.id}</td><td class="small">${esc(r.text)}</td><td class="mono small">${r.phase}</td><td class="mono small">${esc(r.module)}</td><td class="mono small">${esc(r.interface)}</td><td class="mono small">${esc(r.test)}</td><td>${r.status === "verified" ? '<span class="pill good">✓ verified</span>' : '<span class="pill warn">implemented</span>'}</td></tr>`)));
      $("#adm-panel").innerHTML = `<div class="eyebrow">${esc(p.name)}</div><h2>${esc(p.title)}</h2><p class="muted" style="margin:6px 0 0">${esc(p.summary)}</p>${b}`;
    };
    drawWheel(); drawPanel();
    page.insertAdjacentHTML("beforeend", systemView(d.system, P.D.stack));
  }

  // ------------------------------------------------------------------ dataset: quality, upload, raw / cleaned / processed
  async function pageDataset(page) {
    const d = await api("/api/dataset");
    const t = d.totals, admin = isAdmin();
    const uploads = admin ? (await api("/api/dataset/uploads")).items : [];
    let view = lsGet("dsView", "raw");
    const lastUpload = uploads[0] || null;
    const detail = lastUpload ? await api(`/api/dataset/uploads/${lastUpload.id}`) : null;
    const completeness = d.quality[4];
    const sourceRows = d.sources.map((s) => `<tr><td>${esc(s.source)}</td><td class="n num">${fmt(s.n, 0)}</td><td class="n num">${fmt((s.n / t.records) * 100, 1)}%</td></tr>`).join("");
    const sampleTable = (rows, cols) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th${c.n ? ' class="n"' : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td${c.n ? ' class="n num"' : ""} style="white-space:nowrap">${c.f ? c.f(r) : esc(r[c.k] ?? "–")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const viewBody = () => {
      if (view === "processed") return `<dl class="kv"><dt>Markets in analytics</dt><dd>${d.processed.markets}</dd><dt>Commodities in analytics</dt><dd>${d.processed.commodities}</dd><dt>Series (commodity × market)</dt><dd>${d.processed.series}</dd><dt>Days with full coverage</dt><dd>${d.processed.days}</dd>
        <dt>Forecast horizon</dt><dd>${d.processed.horizon} days</dd><dt>Holdout</dt><dd>${d.processed.backtest_days} days</dd><dt>Features (GBM)</dt><dd class="mono small">${d.processed.features.map((f) => esc(f)).join(", ")}</dd>
        <dt>Transforms</dt><dd>Prices log-transformed; daily log-returns; volume and typhoon signals aligned to the same day; holidays and events as flags</dd></dl>
        <p class="small muted" style="margin-top:12px">Processed data is the cube the analytics read. Series that are not in analytics are excluded until their history is complete.</p>`;
      if (view === "cleaned") {
        if (detail) return `<p class="small muted">Cleaned rows from the latest upload, ${esc(detail.filename)}: normalised codes, validated prices, duplicates removed. First ${detail.cleaned.length} shown.</p>` +
          sampleTable(detail.cleaned, [{ k: "date", label: "Date" }, { k: "market", label: "Market" }, { k: "commodity", label: "Commodity" }, { k: "price_low", label: "Low", n: 1, f: (r) => fmt(r.price_low) }, { k: "price_high", label: "High", n: 1, f: (r) => fmt(r.price_high) }, { k: "price_avg", label: "Average", n: 1, f: (r) => fmt(r.price_avg) }, { k: "volume_kg", label: "Volume kg", n: 1, f: (r) => (r.volume_kg == null ? "–" : fmt(r.volume_kg, 0)) }]);
        return `<p class="small muted">Stored prices after validation (sample of the latest day). Uploads show their own cleaned rows here.</p>` + sampleTable(d.sample.slice(0, 40), [{ k: "date", label: "Date" }, { k: "market", label: "Market" }, { k: "commodity", label: "Commodity" }, { k: "price_low", label: "Low", n: 1, f: (r) => fmt(r.price_low) }, { k: "price_high", label: "High", n: 1, f: (r) => fmt(r.price_high) }, { k: "price_avg", label: "Average", n: 1, f: (r) => fmt(r.price_avg) }, { k: "volume_kg", label: "Volume kg", n: 1, f: (r) => (r.volume_kg == null ? "–" : fmt(r.volume_kg, 0)) }]);
      }
      if (detail) return `<p class="small muted">Raw file as uploaded: ${esc(detail.filename)} (first ${detail.raw_head.length - 1} lines).</p><pre class="raw-view">${esc(detail.raw_head.join("\n"))}</pre>`;
      return `<p class="small muted">No upload yet. Showing the stored price table as it was loaded (synthetic dataset, first rows of the latest day). Upload a CSV to see the raw file here.</p><pre class="raw-view">${esc("date,market_code,commodity_code,price_low,price_high,price_avg,retail_price,volume_kg,typhoon_signal,typhoon_name,is_holiday,event\n" + d.sample.slice(0, 8).map((r) => [r.date, r.market, r.commodity_code, r.price_low, r.price_high, r.price_avg, r.retail_price, r.volume_kg, r.typhoon_signal, "", "", r.event || ""].join(",")).join("\n"))}</pre>`;
    };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Data · quality and processing</div><h1>Dataset</h1><p>What the analytics read: the price table, its completeness, and how uploads are checked before they are added. The current data is synthetic; uploads from real sources go through the same checks.</p></div>
      <div class="toolbar">${DEMO ? "" : '<a class="btn" href="/api/export.csv">Export CSV</a>'}</div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Total records</span><span class="v">${fmt(t.records, 0)}</span><span class="sub">one per market × commodity × day</span></div>
        <div class="kpi"><span class="eyebrow">Period</span><span class="v" style="font-size:1.05rem">${fmtDate(t.start)} – ${fmtDate(t.end)}</span><span class="sub">${t.days} days with prices</span></div>
        <div class="kpi"><span class="eyebrow">Markets</span><span class="v">${t.markets_in_analytics}<span class="muted" style="font-size:1rem"> / ${t.markets}</span></span><span class="sub">in analytics / registered</span></div>
        <div class="kpi"><span class="eyebrow">Commodities</span><span class="v">${t.commodities_in_analytics}<span class="muted" style="font-size:1rem"> / ${t.commodities}</span></span><span class="sub">in analytics / registered</span></div>
        <div class="kpi"><span class="eyebrow">Completeness</span><span class="v">${fmt(completeness.pct, 1)}%</span><span class="sub">cells with a price in the cube</span></div></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><h2>Data quality summary</h2></div><div class="table-wrap"><table><thead><tr><th>Check</th><th class="n">Result</th><th class="n">Share</th></tr></thead><tbody>
          ${d.quality.slice(0, 4).map((q) => `<tr><td>${esc(q.check)}${q.note ? `<div class="muted small">${esc(q.note)}</div>` : ""}</td><td class="n num">${fmt(q.value, 0)}</td><td class="n num">${q.pct == null ? "–" : fmt(q.pct, 2) + "%"}</td></tr>`).join("")}
          </tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Data information</h2></div><dl class="kv"><dt>Data source</dt><dd>${esc(d.sources.map((s) => s.source).join(", "))} · data/bagsakan_prices.csv (generated by data/generate_bagsakan_dataset.py)</dd>
          <dt>Date coverage</dt><dd>${fmtDate(t.start)} → ${fmtDate(t.end)} (${t.days} days)</dd><dt>Number of markets</dt><dd>${t.markets} registered · ${t.markets_in_analytics} in analytics</dd>
          <dt>Number of commodities</dt><dd>${t.commodities} registered · ${t.commodities_in_analytics} in analytics</dd><dt>Total records</dt><dd>${fmt(t.records, 0)}</dd></dl>
          <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Source</th><th class="n">Records</th><th class="n">Share</th></tr></thead><tbody>${sourceRows}</tbody></table></div></div>
      </section>
      ${admin ? `<section class="card"><div class="card-head"><div><h2>Upload dataset</h2><p>CSV with the columns date, market_code, commodity_code, price_low, price_high, price_avg (volume_kg, retail_price, typhoon_signal, typhoon_name, is_holiday and event are optional). Each row is checked before anything is saved. Existing rows are never overwritten.</p></div></div>
        <div class="toolbar"><input type="file" id="ds-file" accept=".csv,text/csv" aria-label="CSV file"><button class="btn" id="ds-validate" disabled>Validate file</button></div>
        <div id="ds-summary"></div></section>` : ""}
      <section class="card"><div class="card-head"><div><h2>Data views</h2><p>${lastUpload ? `Latest upload: ${esc(lastUpload.filename)}` : "Raw, cleaned and processed views of the data"}</p></div>
        ${rangeSeg("ds-view", view, [["raw", "Raw"], ["cleaned", "Cleaned"], ["processed", "Processed"]])}</div><div id="ds-body">${viewBody()}</div></section>
      ${admin && uploads.length ? `<section class="card"><div class="card-head"><h2>Upload history</h2></div><div class="table-wrap"><table><thead><tr><th>When</th><th>File</th><th>By</th><th class="n">Rows</th><th class="n">Rejected</th><th class="n">Duplicates</th><th class="n">Imported</th></tr></thead><tbody>
        ${uploads.map((u) => `<tr><td class="small num">${esc(u.uploaded_at.replace("T", " "))}</td><td>${esc(u.filename)}</td><td>${esc(u.by || "–")}</td><td class="n num">${u.summary.rows}</td><td class="n num">${u.summary.rejected}</td><td class="n num">${u.summary.duplicates}</td><td class="n num">${u.n_imported}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
      <section class="grid g2">
        <div class="card"><div class="card-head"><h2>Columns</h2></div><div class="table-wrap"><table><tbody>${d.columns.map((c) => `<tr><td class="mono small">${c.name}</td><td class="small">${esc(c.desc)}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Markets</h2></div><div class="list">${S.meta.markets.map((m) => `<div class="list-row"><span class="pill info">${m.code}</span><div class="grow"><div class="t">${esc(m.name)}</div><div class="muted small">${esc(m.municipality || m.city)} · ${esc(m.province || m.region)}</div><div class="small">${esc(m.note)}</div></div></div>`).join("")}</div></div>
      </section>
      <section class="card"><div class="card-head"><h2>Simulated events</h2></div><div class="table-wrap"><table><thead><tr><th>Event</th><th>Type</th><th>From</th><th>To</th><th class="n">Peak impact</th><th>Affects</th></tr></thead><tbody>${d.events.map((e) => `<tr><td><strong class="small">${esc(e.name)}</strong></td><td><span class="pill ${e.type === "typhoon" ? "info" : e.type === "holiday" ? "good" : ""}">${esc(e.type)}</span></td><td class="small num">${e.start_date}</td><td class="small num">${e.end_date}</td><td class="n num">${e.peak_impact_pct == null ? "–" : chg(e.peak_impact_pct, 0)}</td><td class="small">${esc(e.targets || "all")}${e.regions ? ` · ${esc(e.regions)}` : ""}</td></tr>`).join("")}</tbody></table></div></section>`;
    bindSeg("ds-view", (v) => { view = v; lsSet("dsView", v); $("#ds-body").innerHTML = viewBody(); });
    if (admin) {
      let parsed = null;
      $("#ds-file").onchange = () => { parsed = null; $("#ds-validate").disabled = !$("#ds-file").files.length; $("#ds-summary").innerHTML = ""; };
      $("#ds-validate").onclick = async () => {
        const f = $("#ds-file").files[0];
        if (!f) return;
        if (f.size > 5_000_000) return toast("The file is larger than 5 MB");
        const content = await f.text();
        try {
          const r = await api("/api/dataset/upload", { method: "POST", body: { filename: f.name, content, commit: false } });
          parsed = { filename: f.name, content, summary: r.summary };
          const s = r.summary;
          $("#ds-summary").innerHTML = `<div class="kpis" style="margin-top:12px">
            <div class="kpi"><span class="eyebrow">Rows in file</span><span class="v">${fmt(s.rows, 0)}</span><span class="sub">${s.columns.length} columns recognised</span></div>
            <div class="kpi hero"><span class="eyebrow">To import</span><span class="v">${fmt(s.to_import, 0)}</span><span class="sub">valid and not yet in the dataset</span></div>
            <div class="kpi"><span class="eyebrow">Rejected</span><span class="v">${fmt(s.rejected, 0)}</span><span class="sub">${fmt(s.duplicates, 0)} duplicates in file</span></div>
            <div class="kpi"><span class="eyebrow">Already in dataset</span><span class="v">${fmt(s.already_in_dataset, 0)}</span><span class="sub">kept as they are</span></div></div>
            <p class="small muted">Date range: ${s.date_range ? s.date_range[0] + " to " + s.date_range[1] : "–"} · markets: ${esc(s.markets.join(", ") || "–")} · commodities: ${esc(s.commodities.join(", ") || "–")}</p>
            <div class="table-wrap"><table><thead><tr><th>Column</th><th class="n">Missing</th><th class="n">Share</th></tr></thead><tbody>${s.columns.map((c) => `<tr><td class="mono small">${esc(c)}</td><td class="n num">${fmt(s.missing[c], 0)}</td><td class="n num">${fmt(s.missing_pct[c], 2)}%</td></tr>`).join("")}</tbody></table></div>
            ${s.errors.length ? `<details style="margin-top:10px"><summary>${s.errors_total} row(s) not imported · first ${s.errors_shown} shown</summary><div class="table-wrap"><table><thead><tr><th class="n">Line</th><th>Reason</th></tr></thead><tbody>${s.errors.map((e) => `<tr><td class="n num">${e.line}</td><td class="small">${esc(e.reason)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
            <div class="toolbar" style="margin-top:12px"><button class="btn primary" id="ds-import" ${s.to_import ? "" : "disabled"}>Import ${fmt(s.to_import, 0)} new row(s)</button></div>`;
          $("#ds-import") && ($("#ds-import").onclick = async () => {
            try { const res = await api("/api/dataset/upload", { method: "POST", body: { filename: parsed.filename, content: parsed.content, commit: true } }); toast(`${res.summary.imported} row(s) imported`); route(); }
            catch (e) { toast(e.message); }
          });
        } catch (e) { $("#ds-summary").innerHTML = `<p class="note-box">${esc(e.message)}</p>`; }
      };
    }
  }

  // ------------------------------------------------------------------ users / audit / profile
  async function pageUsers(page) {
    const markets = await catalogMarkets();
    const render = (items) => {
      page.innerHTML = `<div class="page-head"><div><h1>Users</h1><p>Market administrators, bagsakan vendors and market price monitors. A vendor account is tied to one bagsakan market and can only submit prices and record arrivals there.</p></div></div>
        <section class="card"><form id="u-form" class="form-grid">
          <label class="field">Username<input id="u-n" required></label><label class="field">Display name<input id="u-d"></label>
          <label class="field">Password<input id="u-p" type="password" minlength="6" required></label>
          <label class="field">Role<select id="u-r"><option value="store_owner">${ROLE_LABEL.store_owner}</option><option value="supplier">${ROLE_LABEL.supplier}</option><option value="admin">${ROLE_LABEL.admin}</option></select></label>
          <label class="field">Market (vendors)<select id="u-m">${mktOptions(markets.filter((m) => m.status === "active"), 0)}</select></label>
          <button class="btn primary">Create account</button></form></section>
        <section class="card"><div class="table-wrap"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Market</th></tr></thead><tbody>${items.map((u) => `<tr><td class="mono">${esc(u.username)}</td><td>${esc(u.display_name)}</td><td><span class="pill">${esc(ROLE_LABEL[u.role] || u.role)}</span></td><td>${u.market || "–"}</td></tr>`).join("")}</tbody></table></div></section>`;
      $("#u-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/users", { method: "POST", body: { username: $("#u-n").value, display_name: $("#u-d").value, password: $("#u-p").value, role: $("#u-r").value, market_id: +$("#u-m").value } }); toast("Account created"); render(r.items); } catch (er) { toast(er.message); } };
    };
    render((await api("/api/users")).items);
  }

  const AUDIT_CATS = [["all", "All activity"], ["auth", "Sign-in"], ["price", "Prices"], ["arrival", "Arrivals"], ["commodity", "Commodities"], ["market", "Markets"], ["alert", "Alerts"], ["report", "Reports"], ["dataset", "Dataset"], ["model", "Models"], ["user", "Users"], ["watchlist", "Watchlist"], ["profile", "Profile"]];
  async function pageAudit(page) {
    const d = await api("/api/audit");
    let cat = lsGet("auditCat", "all");
    const draw = () => {
      const rows = d.items.filter((a) => cat === "all" || a.action.startsWith(cat + "."));
      $("#au-body").innerHTML = rows.length ? rows.map((a) => `<tr><td class="mono small" style="white-space:nowrap">${esc(a.at.replace("T", " "))}</td><td>${esc(a.user || "system")}</td><td><span class="pill">${esc(a.action)}</span></td><td class="small">${esc(a.detail)}</td></tr>`).join("") : '<tr><td colspan="4" class="empty">No activity in this category.</td></tr>';
      $$("#au-cats .chip").forEach((b) => b.classList.toggle("on", b.dataset.v === cat));
    };
    page.innerHTML = `<div class="page-head"><div><h1>Audit Trail</h1><p>Every sign-in, price submission and verification, price correction, arrival, master-data change, alert rule, report, dataset upload and model retraining, with who did it and when.</p></div></div>
      <section class="card"><div class="card-head"><div class="chips" id="au-cats">${AUDIT_CATS.map(([v, l]) => `<button class="chip" data-v="${v}">${l}</button>`).join("")}</div><span class="small muted">Latest 300 entries</span></div>
        <div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody id="au-body"></tbody></table></div></section>`;
    $$("#au-cats .chip").forEach((b) => (b.onclick = () => { cat = b.dataset.v; lsSet("auditCat", cat); draw(); }));
    draw();
  }
  async function pageProfile(page) {
    page.innerHTML = `<div class="page-head"><div><h1>My Profile</h1><p>Signed in as <span class="mono">${esc(S.user.username)}</span> (${esc(S.user.role_label)}).</p></div></div>
      <section class="card" style="max-width:520px"><form id="p-form" style="display:flex;flex-direction:column;gap:12px">
        <label class="field">Display name<input id="p-d" value="${esc(S.user.display_name)}"></label>
        <label class="field">Current password<input id="p-c" type="password" autocomplete="current-password"></label>
        <label class="field">New password<input id="p-n" type="password" minlength="6" autocomplete="new-password"></label>
        <button class="btn primary" style="align-self:flex-start">Save changes</button></form></section>`;
    $("#p-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/profile", { method: "PUT", body: { display_name: $("#p-d").value, current_password: $("#p-c").value, new_password: $("#p-n").value } }); S.user = r.user; toast("Profile saved"); renderShell(); route(); } catch (er) { toast(er.message); } };
  }

  // architecture: system views shown below the ADM wheel
  function systemView(s, stack) {
    return `<section class="card" style="margin-top:18px"><div class="card-head"><div><h2>System views</h2><p>How the system is built, how data moves through it, how the database is organised, and how the models are trained. Generated from the running system.</p></div></div>
      <div class="grid g2"><div><h3>System architecture</h3><div class="layers">${s.layers.map((l, i) => `<div class="layer"><span class="eyebrow">Layer ${s.layers.length - i}</span><strong>${esc(l.name)}</strong><span class="small muted">${esc(l.detail)}</span></div>`).join("")}</div></div>
        <div><h3>Data flow diagram</h3><ol class="flow">${s.dataflow.map((f) => `<li><strong>${esc(f.step)}</strong> <span class="small muted">${esc(f.detail)}</span></li>`).join("")}</ol></div></div>
      <div class="grid g2" style="margin-top:18px"><div><h3>Database architecture</h3><div class="table-wrap"><table><thead><tr><th>Table</th><th class="n">Rows</th></tr></thead><tbody>${s.tables.map((t) => `<tr><td class="mono small">${esc(t.table)}</td><td class="n num">${fmt(t.rows, 0)}</td></tr>`).join("")}</tbody></table></div></div>
        <div><h3>Technology stack</h3><div class="table-wrap"><table><thead><tr><th>Layer</th><th>Technology</th></tr></thead><tbody>${stack.map((x) => `<tr><td>${esc(x.layer)}</td><td class="mono small">${esc(x.tech)}</td></tr>`).join("")}</tbody></table></div></div></div>
      <div class="grid g2" style="margin-top:18px"><div><h3>Data preprocessing workflow</h3><ol class="steps">${s.preprocessing.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>
        <div><h3>Machine learning workflow</h3><ol class="steps">${s.ml.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div></div></section>`;
  }

  // ------------------------------------------------------------------ start
  if (window.Chart) { Chart.defaults.font.family = cssVar("--f-body"); Chart.defaults.color = cssVar("--muted"); }
  { // apply the saved theme before any page renders, so the login screen follows it too (default: light)
    const t0 = lsGet("theme", "light");
    if (t0 === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t0);
  }
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => S.user && route());
  (async () => {
    try { const r = await api("/api/session"); S.user = r.user; } catch { S.user = null; }
    if (S.user) boot(); else route();
  })();
})();
