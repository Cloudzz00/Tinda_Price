/* TINDA-PRICE Bagsakan single-page front end.
 * Live mode talks to the Flask JSON API. Demo mode (window.TINDA_DEMO) answers the
 * same API calls from a pre-built bundle.json so the app can be viewed without a server. */
(() => {
  "use strict";
  const DEMO = window.TINDA_DEMO === true;
  // Logo image; the demo build inlines it as a data URI because it ships as one file.
  const LOGO = window.TINDA_LOGO_URL || "/static/logo.png";
  const S = { user: null, meta: null, cache: {}, charts: [], sel: { c: 1, m: 1 }, models: null, prefill: null };
  let BUNDLE = null;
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
  };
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
      <path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round"/>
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
      const r = get(path) || get(p);
      if (!r) throw new Error("Not available in the demo build: " + p);
      return clone(r);
    }
    // writes (kept in memory for this visit)
    if (p === "/api/models/retrain") { const m = clone(B.shared["/api/models"]); return m; }
    let mm = p.match(/^\/api\/margins\/(\d+)$/);
    if (mm) {
      const all = B.shared["/api/margins"];
      const it = all.items.find((x) => x.id === +mm[1]);
      Object.assign(it, { selling_price: +body.selling_price, updated_at: B.as_of, updated_by: S.user.display_name });
      it.margin_pct = +(((it.selling_price - it.cost) / it.cost) * 100).toFixed(2);
      it.profit_per_unit = +(it.selling_price - it.cost).toFixed(2);
      it.tier = it.margin_pct < 0 ? "critical" : it.margin_pct < it.min_margin_pct ? "review" : "healthy";
      it.flagged = it.tier !== "healthy";
      all.items.sort((a, b) => a.margin_pct - b.margin_pct);
      all.flagged = all.items.filter((x) => x.flagged).length;
      all.critical = all.items.filter((x) => x.tier === "critical").length;
      all.avg_margin = +(all.items.reduce((s, x) => s + x.margin_pct, 0) / all.items.length).toFixed(2);
      for (const r of Object.values(B.roles)) if (r["/api/notifications"]) r["/api/notifications"] = demoNotifications(r["/api/notifications"]);
      return clone(all);
    }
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
      for (const r of ["supplier", "admin"]) { const l = B.roles[r]["/api/reports"]; l.items.unshift({ ...rep }); }
      return { id: rep.id, validation: v };
    }
    mm = p.match(/^\/api\/reports\/(\d+)\/review$/);
    if (mm) {
      for (const r of ["supplier", "admin"]) {
        const it = B.roles[r]["/api/reports"].items.find((x) => x.id === +mm[1]);
        if (it) Object.assign(it, { status: body.decision, reviewer: S.user.display_name, reviewed_at: new Date().toISOString().slice(0, 19), note: body.note || "" });
      }
      return { ok: true };
    }
    if (p === "/api/users") {
      const l = B.roles.admin["/api/users"];
      const m = S.meta.markets.find((x) => x.id === +body.market_id);
      l.items.push({ id: Date.now(), username: body.username, display_name: body.display_name || body.username, role: body.role, market: body.role === "supplier" && m ? m.code : null });
      return clone(l);
    }
    if (p === "/api/profile") { S.user.display_name = body.display_name || S.user.display_name; return { user: S.user }; }
    throw new Error("Not available in the demo build");
  }
  function demoValidate(cid, mid, price) {
    const f = BUNDLE.shared[`/api/forecast/${cid}/${mid}`];
    const b = f.models[f.best];
    const expected = b.forecast[0];
    const sigma = Math.log(b.upper[0] / b.forecast[0]) / 1.2816 || 0.02;
    const z = Math.log(price / expected) / sigma;
    return { expected, z: +z.toFixed(2), verdict: Math.abs(z) < 2 ? "consistent" : Math.abs(z) < 3.5 ? "unusual" : "suspicious", date: f.forecast_dates[0] };
  }
  function demoNotifications(n) {
    const m = BUNDLE.shared["/api/margins"];
    const items = n.items.filter((x) => x.kind !== "margin");
    for (const it of m.items) if (it.flagged) items.push({ kind: "margin", severity: it.tier === "critical" ? "high" : "medium", title: `${it.name}: margin ${fmt(it.margin_pct, 1)}%`, detail: `Below your ${it.min_margin_pct}% floor - suggested price PHP ${it.suggested_price}`, link: "#margins" });
    return { count: items.length, items };
  }

  // ------------------------------------------------------------------ charts
  function destroyCharts() { S.charts.forEach((c) => c.destroy()); S.charts = []; }
  function baseOptions(yFmt = (v) => "₱" + fmt(v, 0)) {
    const grid = cssVar("--line"), tick = cssVar("--muted");
    return {
      responsive: true, maintainAspectRatio: false, animation: false,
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
    board: { t: "Price Board", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageBoard },
    commodity: { t: "Commodities", roles: ["admin", "store_owner", "supplier"], g: "Market", r: pageCommodity },
    alerts: { t: "Price Alerts", roles: ["admin", "store_owner"], g: "Market", r: pageAlerts },
    forecast: { t: "Forecast Lab", roles: ["admin", "store_owner"], g: "Decide", r: pageForecast },
    margins: { t: "Margin Control", roles: ["admin", "store_owner"], g: "Decide", r: pageMargins },
    sourcing: { t: "Smart Sourcing", roles: ["admin", "store_owner"], g: "Decide", r: pageSourcing },
    simulator: { t: "Scenario Simulator", roles: ["admin", "store_owner"], g: "Decide", r: pageSimulator },
    watchlist: { t: "Watchlist", roles: ["admin", "store_owner", "supplier"], g: "Decide", r: pageWatchlist },
    reports: { t: "Vendor Reports", roles: ["admin", "supplier"], g: "Market", r: pageReports },
    models: { t: "Models", roles: ["admin", "store_owner"], g: "System", r: pageModels },
    architecture: { t: "Architecture", roles: ["admin", "store_owner", "supplier"], g: "System", r: pageArchitecture },
    dataset: { t: "Dataset", roles: ["admin", "store_owner", "supplier"], g: "System", r: pageDataset },
    users: { t: "Users", roles: ["admin"], g: "System", r: pageUsers },
    audit: { t: "Audit Trail", roles: ["admin"], g: "System", r: pageAudit },
    profile: { t: "My Profile", roles: ["admin", "store_owner", "supplier"], g: null, r: pageProfile },
  };
  const homeFor = (role) => (role === "supplier" ? "board" : "dashboard");
  function go(name) { if (location.hash.slice(1) === name) route(); else location.hash = name; }

  async function route() {
    if (!S.user) return renderLogin();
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
    const accts = [["admin", "admin123", "Admin", "Market office: approvals, models, governance"],
      ["owner", "owner123", "Store Owner", "Aling Nena's Sari-Sari: forecasts, margins, sourcing"],
      ["vendor", "vendor123", "Bagsakan Vendor", "Mang Ben, Balintawak stall 42: price reports"]];
    app.innerHTML = `<div class="login">
      <section class="login-art">
        <div class="brand"><img class="brand-mark" src="${LOGO}" alt="" width="52" height="52"><div><div class="brand-name">TINDA-PRICE Bagsakan</div><div class="brand-sub">Wholesale price intelligence</div></div></div>
        <div><h1>Know the bagsakan price before the 3 AM trip.</h1>
          <p>Daily wholesale prices from six bagsakan markets, 30-day forecasts, hoarding alerts and margin control for sari-sari stores and carinderias.</p></div>
        <div class="chalk" aria-label="Sample price board">
          <div class="chalk-row hd"><span>Balintawak · today</span><span class="p">₱/kg</span><span class="c">7d</span></div>
          <div class="chalk-row"><span>Red Onion (Local)</span><span class="p">203.10</span><span class="c" style="color:#ff9b8c">▲ 21.4%</span></div>
          <div class="chalk-row"><span>Tomato</span><span class="p">76.40</span><span class="c" style="color:#ff9b8c">▲ 8.1%</span></div>
          <div class="chalk-row"><span>Cabbage (Scorpio)</span><span class="p">66.85</span><span class="c" style="color:#7fe08f">▼ 3.2%</span></div>
          <div class="chalk-row"><span>Rice (Well-Milled)</span><span class="p">46.10</span><span class="c" style="color:#a9c6b9">■ 0.2%</span></div>
        </div>
      </section>
      <section class="login-form">
        <form id="login-form" novalidate>
          <div><h1>Sign in</h1><p class="muted small">${DEMO ? "Demo build: pick an account below. Changes you make stay in this browser tab." : "Use one of the demo accounts or your own login."}</p></div>
          <label class="field">Username<input id="lg-user" autocomplete="username" required></label>
          <label class="field">Password<input id="lg-pass" type="password" autocomplete="current-password" required></label>
          <div class="err" id="lg-err" role="alert"></div>
          <button class="btn primary" type="submit">Sign in</button>
          <div class="eyebrow" style="margin-top:8px">Demo accounts</div>
          <div class="demo-accts">${accts.map(([u, p, r, d]) => `<button type="button" class="demo-acct" data-u="${u}" data-p="${p}"><span><strong>${r}</strong><br><span class="muted small">${d}</span></span><span class="mono small muted">${u}</span></button>`).join("")}</div>
          <p class="small muted">All prices are synthetic, generated for this prototype.</p>
        </form>
      </section></div>`;
    const doLogin = async (u, p) => {
      try { const r = await api("/api/login", { method: "POST", body: { username: u, password: p } }); S.user = r.user; await boot(); }
      catch (e) { $("#lg-err").textContent = e.message; }
    };
    $("#login-form").addEventListener("submit", (e) => { e.preventDefault(); doLogin($("#lg-user").value.trim(), $("#lg-pass").value); });
    $$(".demo-acct").forEach((b) => b.addEventListener("click", () => doLogin(b.dataset.u, b.dataset.p)));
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
        ${Object.entries(groups).map(([g, rs]) => `<nav class="nav nav-group" aria-label="${g}"><div class="nav-label">${g}</div>${rs.map(([k, r]) => `<a href="#${k}" data-r="${k}">${icon(k)}<span>${r.t}</span>${k === "reports" && u.role === "admin" ? '<span class="badge" id="nav-rep" hidden></span>' : ""}</a>`).join("")}</nav>`).join("")}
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
    const themes = ["system", "light", "dark"];
    const applyTheme = (t) => { if (t === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t); $("#theme-name").textContent = t; };
    applyTheme(lsGet("theme", "system"));
    $("#theme-btn").onclick = () => { const t = themes[(themes.indexOf(lsGet("theme", "system")) + 1) % 3]; lsSet("theme", t); applyTheme(t); route(); };
    // search
    const q = $("#q"), res = $("#q-res");
    const syn = { sibuyas: "onion", bawang: "garlic", kamatis: "tomato", repolyo: "cabbage", baboy: "pork", manok: "chicken", bigas: "rice", itlog: "eggs", isda: "fish", luya: "ginger", sili: "chili", saging: "banana", mangga: "mango", talong: "eggplant", patatas: "potato" };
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
    const k = d.kpis;
    const cats = Object.keys(d.bpi.categories);
    const omax = Math.max(4, ...d.outlook.map((o) => Math.abs(o.expected_14d || 0)));
    let range = lsGet("dashRange", "365"), on = new Set(lsGet("dashCats", []));
    page.innerHTML = `
      <div class="page-head"><div><div class="eyebrow">Bagsakan market overview</div><h1>Magandang umaga, ${esc(S.user.display_name.split(" ")[0])}</h1>
        <p>Wholesale prices across ${S.meta.markets.length} bagsakan markets as of ${fmtDate(d.as_of)}. Arrows show price direction for a buyer: <span class="up">▲ dearer</span>, <span class="down">▼ cheaper</span>.</p></div>
        <a class="btn" href="#board">Open price board</a></div>
      <section class="kpis" aria-label="Key figures">
        <div class="kpi hero"><span class="eyebrow">Bagsakan Price Index</span><span class="v">${fmt(k.bpi, 1)}</span><span class="sub"><span>7d ${chg(k.bpi_7d)}</span><span>30d ${chg(k.bpi_30d)}</span><span>YoY ${chg(k.bpi_yoy)}</span></span></div>
        <div class="kpi"><span class="eyebrow">This week</span><span class="v"><span class="up">${k.rising}</span> / <span class="down">${k.falling}</span></span><span class="sub">rising / falling · ${k.stable} stable</span></div>
        <div class="kpi"><span class="eyebrow">Price alerts · 7 days</span><span class="v">${k.alerts_7d}</span><span class="sub">${k.high_alerts_7d ? `<span class="pill bad">${k.high_alerts_7d} high</span>` : '<span class="pill good">none high</span>'}<a href="#alerts">Review</a></span></div>
        <div class="kpi"><span class="eyebrow">Forecast accuracy</span><span class="v">${fmt(k.best_mape, 1)}%</span><span class="sub">${esc(k.best_model_label)} · MAPE · ${pctTxt(k.best_skill)} vs naive</span></div>
        <div class="kpi"><span class="eyebrow">Arrivals · 7 days</span><span class="v">${fmt(k.arrivals_7d / 1e6, 2)}M kg</span><span class="sub">${chg(-k.arrivals_chg)} supply vs last week</span></div>
      </section>
      <section class="grid g-main">
        <div class="card fill"><div class="card-head"><div><h2>Bagsakan Price Index</h2><p>Geometric mean of all 36 commodities, volume-weighted across markets. Dec 2024 = 100.</p></div>${rangeSeg("dash-range", range)}</div>
          ${legendHtml([["All commodities", "var(--primary)"]])}<div class="chips" id="cat-chips" style="margin-bottom:10px"></div><div class="chart tall"><canvas id="c-bpi" aria-label="Bagsakan Price Index chart"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>14-day outlook</h2><p>Expected move from each series' best model</p></div><a class="small" href="#forecast">Forecast Lab</a></div>
          <div class="outlook">${d.outlook.map((o) => { const v = o.expected_14d || 0, w = Math.min(50, (Math.abs(v) / omax) * 50);
            return `<div class="outlook-row"><div class="outlook-name"><div class="t">${esc(o.name)}</div></div><div class="outlook-val">${chg(o.expected_14d)}</div><div class="outlook-meta muted small">${peso(o.price)} / ${esc(o.unit)} today</div><div class="outlook-move" role="img" aria-label="${esc(o.name)}: ${pctTxt(v)} expected in 14 days"><div class="move-track"><span class="move-fill ${dirCls(v)}" style="${v < 0 ? "right" : "left"}:50%;width:${w.toFixed(1)}%"></span></div></div><span class="pill${v > 3 ? "accent" : v < -3 ? "good" : ""}">${v > 3 ? "Buy early" : v < -3 ? "Wait" : "Steady"}</span></div>`; }).join("")}</div></div>
      </section>
      <section class="grid g2">
        ${["gainers", "losers"].map((key) => `<div class="card"><div class="card-head"><h2>${key === "gainers" ? "Biggest increases" : "Biggest decreases"} · 7 days</h2></div><div class="list">${d[key].map((g) => `<div class="list-row click" data-c="${g.id}" style="cursor:pointer"><div class="grow"><div class="t">${esc(g.name)}</div><div class="muted small">${esc(g.category)}</div></div>${spark(g.spark)}<div style="text-align:right;min-width:92px"><div class="num">${peso(g.price)}</div>${chg(g.chg_7d)}</div></div>`).join("")}</div></div>`).join("")}
      </section>
      <section class="card"><div class="card-head"><div><h2>Where it's cheaper today</h2><p>Each market's price vs. the national average. Green is cheaper, red is dearer.</p></div><div class="legend"><span><i style="background:var(--div-neg);height:10px"></i>−15% or less</span><span><i style="background:var(--div-mid);height:10px"></i>at average</span><span><i style="background:var(--div-pos);height:10px"></i>+15% or more</span></div></div>
        <div class="table-wrap"><table class="heat"><thead><tr><th></th>${d.heatmap.markets.map((m) => `<th title="${esc(S.meta.markets.find((x) => x.code === m)?.name)}">${m}</th>`).join("")}</tr></thead><tbody>
        ${d.heatmap.rows.map((r) => `<tr><td class="name">${esc(r.name)}</td>${r.cells.map((v) => `<td style="${heatStyle(v)}" title="${pctTxt(v)} vs national">${pctTxt(v, 0)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>
      <section class="grid g3">
        <div class="card"><div class="card-head"><h2>Latest alerts</h2><a class="small" href="#alerts">All alerts</a></div><div class="list">${d.alerts.length ? d.alerts.map(alertRow).join("") : '<div class="empty small">No alerts this week.</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>Events &amp; typhoons</h2><p>Last 150 days</p></div><div class="list">${d.events.slice(-9).reverse().map((e) => `<div class="list-row"><span class="pill ${e.type === "typhoon" ? "info" : e.type === "holiday" ? "accent" : "warn"}">${esc(e.type)}</span><div class="grow"><div class="t" title="${esc(e.name)}">${esc(e.name)}</div><div class="muted small">${shortDate(e.start)} – ${shortDate(e.end)}</div></div></div>`).join("")}</div></div>
        <div class="card"><div class="card-head"><div><h2>Daily arrivals</h2><p>Total kg delivered to all markets, 90 days</p></div></div><div class="chart short"><canvas id="c-arr"></canvas></div></div>
      </section>`;
    $$("[data-c]", page).forEach((el) => (el.onclick = () => { S.sel.c = +el.dataset.c; lsSet("selC", S.sel.c); go("commodity"); }));
    const colors = SERIES();
    const drawChips = () => { $("#cat-chips").innerHTML = cats.map((c, i) => `<button class="chip ${on.has(c) ? "on" : ""}" data-cat="${esc(c)}"><span class="sw" style="background:${colors[i]}"></span>${esc(c)}</button>`).join(""); $$("#cat-chips .chip").forEach((b) => (b.onclick = () => { on.has(b.dataset.cat) ? on.delete(b.dataset.cat) : on.add(b.dataset.cat); lsSet("dashCats", [...on]); drawChips(); draw(); })); };
    let chart;
    const draw = () => {
      chart && chart.destroy(); S.charts = S.charts.filter((c) => c !== chart);
      const n = +range, labels = d.bpi.dates.slice(-n);
      const ds = [line("All commodities", d.bpi.values.slice(-n), cssVar("--fg"), { borderWidth: 2.5 })];
      cats.forEach((c, i) => on.has(c) && ds.push(line(c, d.bpi.categories[c].slice(-n), colors[i], { borderWidth: 1.5 })));
      chart = mkChart($("#c-bpi"), { type: "line", data: { labels, datasets: ds }, options: baseOptions((v) => fmt(v, 0)) });
    };
    drawChips(); draw();
    bindSeg("dash-range", (v) => { range = v; lsSet("dashRange", v); draw(); });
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
    const d = await api("/api/board");
    let cat = lsGet("boardCat", "All"), view = lsGet("boardView", "avg");
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Presyo ngayon · ${fmtDate(d.as_of)}</div><h1>Bagsakan Price Board</h1><p>Wholesale price per kg (eggs per tray of 30). The cheapest market for each item is highlighted. Click a row for its history and forecast.</p></div>
      <div class="toolbar">${rangeSeg("b-view", view, [["avg", "Average"], ["range", "Low–High"], ["retail", "Palengke retail"]])}${!DEMO ? '<a class="btn sm" href="/api/export.csv">Export CSV</a>' : ""}</div></div>
      <div class="chips" id="b-cats">${["All", ...S.meta.categories].map((c) => `<button class="chip ${c === cat ? "on" : ""}" data-v="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Commodity</th><th class="n">National</th><th>30 days</th><th class="n">1d</th><th class="n">7d</th>${d.markets.map((m) => `<th class="n" title="${esc(m.name)}">${m.code}</th>`).join("")}</tr></thead><tbody id="b-body"></tbody></table></div></div>
      <p class="small muted">Markets: ${d.markets.map((m) => `<strong>${m.code}</strong> ${esc(m.name)}`).join(" · ")}</p>`;
    const draw = () => {
      $("#b-body").innerHTML = d.rows.filter((r) => cat === "All" || r.category === cat).map((r) => `<tr class="click" data-c="${r.id}"><td><strong>${esc(r.name)}</strong><div class="muted small">${esc(r.category)} · per ${r.unit}</div></td>
        <td class="n num"><strong>${fmt(r.national)}</strong></td><td>${spark(r.spark)}</td><td class="n">${chg(r.chg_1d)}</td><td class="n">${chg(r.chg_7d)}</td>
        ${r.markets.map((m) => `<td class="n num"><span class="${m.market_id === r.cheapest_market_id && view === "avg" ? "cell-best" : ""}" style="padding:2px 6px">${view === "avg" ? fmt(m.avg) : view === "range" ? `${fmt(m.low, 0)}–${fmt(m.high, 0)}` : fmt(m.retail, 0)}</span>${view === "avg" ? `<div>${chg(m.chg_7d)}</div>` : ""}</td>`).join("")}</tr>`).join("");
      $$("#b-body tr").forEach((tr) => (tr.onclick = () => { S.sel.c = +tr.dataset.c; lsSet("selC", S.sel.c); go("commodity"); }));
    };
    draw();
    $$("#b-cats .chip").forEach((b) => (b.onclick = () => { cat = b.dataset.v; lsSet("boardCat", cat); $$("#b-cats .chip").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
    bindSeg("b-view", (v) => { view = v; lsSet("boardView", v); draw(); });
  }

  // ------------------------------------------------------------------ commodity
  async function pageCommodity(page) {
    const d = await api(`/api/commodity/${S.sel.c}`);
    const c = d.commodity, st = d.stats;
    let range = lsGet("comRange", "365");
    const codes = Object.keys(d.series);
    const colors = SERIES();
    const hidden = new Set();
    const canForecast = S.user.role !== "supplier";
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">${esc(c.category)} · per ${c.unit}</div><h1>${esc(c.name)}</h1><p>Cheapest today at <strong>${esc(st.cheapest_market)}</strong> (${peso(st.cheapest_price)}). Best months to buy: <strong>${d.best_months.map((m) => monthName(m)).join(", ")}</strong>.</p></div>
      <div class="toolbar"><select class="input" id="c-sel" aria-label="Commodity">${commodityOptions(c.id)}</select><button class="btn" id="c-watch">Watch price</button></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">National average</span><span class="v">${peso(st.price)}</span><span class="sub"><span>7d ${chg(st.chg_7d)}</span><span>30d ${chg(st.chg_30d)}</span></span></div>
        <div class="kpi"><span class="eyebrow">Year on year</span><span class="v">${chg(st.chg_yoy)}</span><span class="sub">vs same day last year</span></div>
        <div class="kpi"><span class="eyebrow">52-week range</span><span class="v" style="font-size:1.15rem">${peso(st.low_52w, 0)} – ${peso(st.high_52w, 0)}</span><span class="sub">low – high</span></div>
        <div class="kpi"><span class="eyebrow">Volatility</span><span class="v">${fmt(st.volatility, 1)}%</span><span class="sub">annualised, last 90 days</span></div>
        <div class="kpi"><span class="eyebrow">Typhoon impact</span><span class="v">+${fmt(st.typhoon_impact_per_signal, 1)}%</span><span class="sub">per signal level, measured in data</span></div>
        <div class="kpi"><span class="eyebrow">Palengke markup</span><span class="v">${pctTxt(st.retail_markup, 0)}</span><span class="sub">retail over wholesale today</span></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Wholesale price by market</h2><p>Daily average price. Click a market to hide or show it.</p></div>${rangeSeg("c-range", range)}</div>
        <div class="chips" id="c-mk" style="margin-bottom:10px"></div><div class="chart tall"><canvas id="c-mk-chart"></canvas></div></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><div><h2>Seasonality</h2><p>Average % above or below the 2-month trend, by month</p></div></div><div class="chart short"><canvas id="c-season"></canvas></div></div>
        <div class="card"><div class="card-head"><div><h2>Wholesale vs. palengke retail</h2><p>National averages, last 180 days</p></div></div>${legendHtml([["Wholesale", cssVar("--s1")], ["Retail", cssVar("--s2")]])}<div class="chart short"><canvas id="c-retail"></canvas></div></div>
      </section>
      <section class="card"><div class="card-head"><h2>Markets</h2>${canForecast ? '<p>Best model per market, chosen by 28-day backtest error</p>' : ""}</div><div class="table-wrap"><table><thead><tr><th>Market</th><th class="n">Price</th><th class="n">7d</th><th class="n">vs national</th>${canForecast ? '<th>Best model</th><th class="n">Next 2 weeks</th><th></th>' : ""}</tr></thead><tbody>
        ${d.markets.map((m) => `<tr><td><strong>${esc(m.name)}</strong></td><td class="n num">${peso(m.price)}</td><td class="n">${chg(m.chg_7d)}</td><td class="n">${chg(m.vs_national)}</td>${canForecast ? `<td><span class="pill">${m.best_model}</span> <span class="muted small">${fmt(m.best_mape, 1)}% MAPE</span></td><td class="n">${chg(m.forecast_14d)}</td><td class="n"><button class="btn sm" data-fm="${m.market_id}">Forecast</button></td>` : ""}</tr>`).join("")}</tbody></table></div></section>
      ${d.reports.length ? `<section class="card"><div class="card-head"><h2>Recent vendor reports</h2></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Market</th><th class="n">Reported</th><th class="n">Expected</th><th>Check</th><th>Status</th></tr></thead><tbody>${d.reports.map((r) => `<tr><td>${shortDate(r.date)}</td><td>${r.market_code}</td><td class="n num">${peso(r.price_avg)}</td><td class="n num">${peso(r.expected_price)}</td><td>${verdictPill(r.verdict)}</td><td>${statusPill(r.status)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}`;
    $("#c-sel").onchange = (e) => { S.sel.c = +e.target.value; lsSet("selC", S.sel.c); route(); };
    $("#c-watch").onclick = () => { S.prefill = { c: c.id, m: d.markets[0].market_id, price: st.price }; go("watchlist"); };
    $$("[data-fm]", page).forEach((b) => (b.onclick = () => { S.sel.m = +b.dataset.fm; lsSet("selM", S.sel.m); go("forecast"); }));
    let chart;
    const draw = () => {
      chart && chart.destroy(); S.charts = S.charts.filter((x) => x !== chart);
      const n = +range;
      chart = mkChart($("#c-mk-chart"), { type: "line", data: { labels: d.dates.slice(-n), datasets: codes.filter((k) => !hidden.has(k)).map((k) => line(k, d.series[k].slice(-n), colors[codes.indexOf(k)], { borderWidth: 1.6 })) }, options: baseOptions() });
    };
    const chips = () => { $("#c-mk").innerHTML = codes.map((k, i) => `<button class="chip ${hidden.has(k) ? "" : "on"}" data-k="${k}"><span class="sw" style="background:${colors[i]}"></span>${esc(S.meta.markets.find((m) => m.code === k).name)}</button>`).join(""); $$("#c-mk .chip").forEach((b) => (b.onclick = () => { hidden.has(b.dataset.k) ? hidden.delete(b.dataset.k) : hidden.add(b.dataset.k); chips(); draw(); })); };
    chips(); draw();
    bindSeg("c-range", (v) => { range = v; lsSet("comRange", v); draw(); });
    const so = baseOptions((v) => (v > 0 ? "+" : "") + fmt(v, 0) + "%");
    so.interaction = { mode: "nearest", intersect: true };
    mkChart($("#c-season"), { type: "bar", data: { labels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(monthName), datasets: [{ label: "vs trend", data: d.seasonality, backgroundColor: d.seasonality.map((v) => (v < 0 ? cssVar("--div-neg") : cssVar("--div-pos"))), borderRadius: 4, barPercentage: 0.7 }] }, options: { ...so, plugins: { ...so.plugins, tooltip: { ...so.plugins.tooltip, callbacks: { label: (x) => ` ${pctTxt(x.raw)} vs trend` } } } } });
    mkChart($("#c-retail"), { type: "line", data: { labels: d.dates.slice(-180), datasets: [line("Wholesale", d.national.slice(-180), cssVar("--s1")), line("Retail", d.retail.slice(-180), cssVar("--s2"))] }, options: baseOptions() });
  }
  const monthName = (m) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  const verdictPill = (v) => `<span class="pill ${v === "consistent" ? "good" : v === "unusual" ? "warn" : "bad"}">${v === "consistent" ? "✓" : "!"} ${esc(v)}</span>`;
  const statusPill = (s) => `<span class="pill ${s === "approved" ? "good" : s === "rejected" ? "bad" : "accent"}">${esc(s)}</span>`;

  // ------------------------------------------------------------------ forecast lab
  async function pageForecast(page) {
    const d = await api(`/api/forecast/${S.sel.c}/${S.sel.m}`);
    const names = ["MA", "LR", "HW", "GBM", "ENS"];
    const mcol = { MA: cssVar("--s4"), LR: cssVar("--s5"), HW: cssVar("--s3"), GBM: cssVar("--s1"), ENS: cssVar("--s7") };
    let shown = new Set([d.best]), showBt = true;
    const rec = d.recommendation;
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Forecast Lab · 30 days ahead</div><h1>${esc(d.commodity.name)} at ${esc(d.market.name)}</h1><p>Five models were refit on all data up to ${fmtDate(d.as_of)}. Their accuracy below comes from a 28-day holdout they never saw during fitting.</p></div>
      <div class="toolbar"><select class="input" id="f-c" aria-label="Commodity">${commodityOptions(S.sel.c)}</select><select class="input" id="f-m" aria-label="Market">${marketOptions(S.sel.m)}</select></div></div>
      <section class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>History, backtest and forecast</h2><p>Shaded band: 80% prediction interval of the first selected model. Dashed: what each model predicted for the holdout days.</p></div>
          <label class="small"><input type="checkbox" id="f-bt" checked> Show backtest</label></div>
          <div class="chips" id="f-models" style="margin-bottom:10px"></div><div class="chart tall"><canvas id="f-chart"></canvas></div></div>
        <div class="grid" style="align-content:start">
          <div class="rec ${rec.action === "BUY NOW" ? "buy" : rec.action === "WAIT" ? "wait" : "hold"}"><span class="eyebrow">Recommendation · ${esc(d.labels[d.best])}</span><span class="action">${rec.action}</span><span>${esc(rec.reason)}</span>
            <span class="small muted">Today ${peso(d.price)} · lowest expected ${peso(rec.cheapest_price)} on ${fmtDate(rec.cheapest_date)}</span></div>
          <div class="card"><h3>Best model for this series</h3><p class="muted small" style="margin:4px 0 10px">Lowest holdout error wins. The naive baseline ("price stays the same") scored ${fmt(d.naive_mape, 2)}% MAPE.</p>
            <dl class="kv"><dt>Model</dt><dd>${esc(d.labels[d.best])}</dd><dt>Holdout MAPE</dt><dd>${fmt(d.models[d.best].mape)}%</dd><dt>Interval coverage</dt><dd>${fmt(d.models[d.best].coverage, 0)}%</dd>
            <dt>Ensemble weights</dt><dd>${Object.entries(d.weights).filter(([, w]) => w > 0).map(([k, w]) => `${k} ${fmt(w * 100, 0)}%`).join(" · ")}</dd>
            <dt>Holt-Winters α β γ φ</dt><dd>${[d.hw_params.alpha, d.hw_params.beta, d.hw_params.gamma, d.hw_params.phi].map((v) => fmt(v, 2)).join(" ")}</dd></dl></div>
        </div>
      </section>
      <section class="card"><div class="card-head"><h2>Model comparison</h2><p>28-day holdout, ${fmtDate(d.backtest_dates[0])} – ${fmtDate(d.backtest_dates[d.backtest_dates.length - 1])}</p></div>
        <div class="table-wrap"><table><thead><tr><th>Model</th><th class="n">MAPE</th><th class="n">MAE</th><th class="n">RMSE</th><th class="n">80% interval coverage</th><th class="n">vs naive</th><th class="n">Day 7</th><th class="n">Day 30</th></tr></thead><tbody>
        ${names.map((k) => { const m = d.models[k]; return `<tr><td><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${mcol[k]};margin-right:6px"></span><strong>${esc(d.labels[k])}</strong> ${k === d.best ? '<span class="pill good">best</span>' : ""}</td><td class="n num">${fmt(m.mape)}%</td><td class="n num">${peso(m.mae)}</td><td class="n num">${peso(m.rmse)}</td><td class="n num">${fmt(m.coverage, 0)}%</td><td class="n">${m.mape < d.naive_mape ? `<span class="pill good">${pctTxt((1 - m.mape / d.naive_mape) * 100, 0)} better</span>` : `<span class="pill bad">${pctTxt((m.mape / d.naive_mape - 1) * 100, 0)} worse</span>`}</td><td class="n num">${peso(m.forecast[6])}</td><td class="n num">${peso(m.forecast[29])}</td></tr>`; }).join("")}</tbody></table></div></section>`;
    $("#f-c").onchange = (e) => { S.sel.c = +e.target.value; lsSet("selC", S.sel.c); route(); };
    $("#f-m").onchange = (e) => { S.sel.m = +e.target.value; lsSet("selM", S.sel.m); route(); };
    $("#f-bt").onchange = (e) => { showBt = e.target.checked; draw(); };
    const chips = () => { $("#f-models").innerHTML = names.map((k) => `<button class="chip ${shown.has(k) ? "on" : ""}" data-k="${k}"><span class="sw" style="background:${mcol[k]}"></span>${k}${k === d.best ? " ★" : ""}</button>`).join(""); $$("#f-models .chip").forEach((b) => (b.onclick = () => { shown.has(b.dataset.k) ? shown.size > 1 && shown.delete(b.dataset.k) : shown.add(b.dataset.k); chips(); draw(); })); };
    let chart;
    const draw = () => {
      chart && chart.destroy(); S.charts = S.charts.filter((x) => x !== chart);
      const H = 120, hist = d.history.dates.slice(-H), labels = [...hist, ...d.forecast_dates];
      const nH = hist.length, nF = d.forecast_dates.length, pad = (n) => Array(n).fill(null);
      const actual = [...d.history.avg.slice(-H), ...pad(nF)];
      const ds = [line("Actual", actual, cssVar("--fg"), { borderWidth: 2 })];
      const order = names.filter((k) => shown.has(k));
      const first = order[0];
      const bandCol = mcol[first];
      const last = d.history.avg[d.history.avg.length - 1];
      ds.push(line("80% low", [...pad(nH - 1), last, ...d.models[first].lower], bandCol, { borderWidth: 0, noTip: true, pointHoverRadius: 0 }));
      ds.push(line("80% high", [...pad(nH - 1), last, ...d.models[first].upper], bandCol, { borderWidth: 0, fill: "-1", backgroundColor: alpha(bandCol.startsWith("#") ? bandCol : "#257de0", 0.14), noTip: true, pointHoverRadius: 0 }));
      for (const k of order) {
        ds.push(line(`${k} forecast`, [...pad(nH - 1), last, ...d.models[k].forecast], mcol[k], { borderWidth: 2.2 }));
        if (showBt) {
          const bt = pad(nH + nF), start = hist.indexOf(d.backtest_dates[0]);
          if (start >= 0) d.models[k].backtest.forEach((v, i) => (bt[start + i] = v));
          ds.push(line(`${k} backtest`, bt, mcol[k], { borderWidth: 1.6, borderDash: [5, 4] }));
        }
      }
      const o = baseOptions();
      chart = mkChart($("#f-chart"), { type: "line", data: { labels, datasets: ds }, options: o, plugins: [todayLine(nH - 1)] });
    };
    chips(); draw();
  }
  const todayLine = (idx) => ({ id: "today", afterDatasetsDraw(chart) {
    const x = chart.scales.x.getPixelForValue(idx), { top, bottom } = chart.chartArea, ctx = chart.ctx;
    ctx.save(); ctx.strokeStyle = cssVar("--faint"); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.fillStyle = cssVar("--muted"); ctx.font = "600 11px " + cssVar("--f-body"); ctx.fillText("Today", x + 4, top + 12); ctx.restore(); } });

  // ------------------------------------------------------------------ alerts
  async function pageAlerts(page) {
    const [an, ev] = await Promise.all([api("/api/anomalies?days=120"), api("/api/anomalies/evaluation")]);
    let cause = "all", sev = "all";
    const causes = Object.keys(an.by_cause);
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Anomaly &amp; hoarding detection</div><h1>Price Alerts</h1><p>Daily price jumps that are extreme for that commodity and market (robust z-score against the previous 60 days), and markets that break away from their usual gap to the others. Each alert names its most likely cause.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Detector recall</span><span class="v">${fmt(ev.recall, 0)}%</span><span class="sub">${ev.detected} of ${ev.planted} planted anomalies caught</span></div>
        <div class="kpi"><span class="eyebrow">Precision</span><span class="v">${fmt(ev.precision, 0)}%</span><span class="sub">flags that are planted or explained</span></div>
        <div class="kpi"><span class="eyebrow">Alerts · 120 days</span><span class="v">${an.total}</span><span class="sub">${causes.map((c) => `${an.by_cause[c]} ${c}`).join(" · ")}</span></div>
        <div class="kpi"><span class="eyebrow">False alarms · 2 years</span><span class="v">${ev.false_alarms}</span><span class="sub">of ${ev.total_flags} flags, unexplained and not planted</span></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Alert feed</h2><p>Last 120 days, newest first</p></div>
        <div class="toolbar"><div class="chips" id="a-cause">${["all", ...causes].map((c) => `<button class="chip ${c === "all" ? "on" : ""}" data-v="${c}">${c === "all" ? "All causes" : esc(c)}</button>`).join("")}</div>${rangeSeg("a-sev", "all", [["all", "All"], ["high", "High"], ["medium", "Medium"]])}</div></div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Commodity</th><th>Market</th><th class="n">Price</th><th class="n">Change</th><th class="n">z</th><th>Detector</th><th>Likely cause</th></tr></thead><tbody id="a-body"></tbody></table></div></section>
      <section class="card"><div class="card-head"><div><h2>Detector validation</h2><p>The dataset hides ${ev.planted} labelled anomalies (hoarding spikes, oversupply dumps, data-entry errors). The detector never sees the labels.</p></div>
        <div class="chips">${Object.entries(ev.by_kind).map(([k, v]) => `<span class="pill ${v.detected === v.planted ? "good" : "warn"}">${esc(k.replace(/_/g, " "))}: ${v.detected}/${v.planted}</span>`).join("")}</div></div>
        <div class="table-wrap"><table><thead><tr><th>Planted episode</th><th>Commodity</th><th>Market</th><th>Dates</th><th class="n">Price shift</th><th>Caught</th></tr></thead><tbody>
        ${ev.episodes.map((e) => `<tr><td>${esc(e.kind.replace(/_/g, " "))}</td><td>${esc(e.commodity)}</td><td>${e.market}</td><td>${shortDate(e.start)}${e.end !== e.start ? " – " + shortDate(e.end) : ""}</td><td class="n">${chg(e.shift_pct, 0)}</td><td>${e.detected ? '<span class="pill good">✓ detected</span>' : '<span class="pill bad">missed</span>'}</td></tr>`).join("")}</tbody></table></div></section>`;
    const draw = () => {
      const rows = an.items.filter((a) => (cause === "all" || a.cause_type === cause) && (sev === "all" || a.severity === sev));
      $("#a-body").innerHTML = rows.length ? rows.map((a) => `<tr><td class="num small">${a.date}</td><td><strong>${esc(a.commodity)}</strong></td><td>${a.market}</td><td class="n num">${peso(a.price)}</td><td class="n">${chg(a.change_pct)}</td><td class="n num">${fmt(a.z, 1)}</td><td><span class="pill">${esc(a.kind.replace(/_/g, " ").replace("+", " + "))}</span></td><td><span class="pill ${a.severity === "high" ? "bad" : "warn"}">${a.severity}</span> <span class="small">${esc(a.cause)}</span></td></tr>`).join("") : '<tr><td colspan="8" class="empty">No alerts match these filters.</td></tr>';
    };
    draw();
    $$("#a-cause .chip").forEach((b) => (b.onclick = () => { cause = b.dataset.v; $$("#a-cause .chip").forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
    bindSeg("a-sev", (v) => { sev = v; draw(); });
  }

  // ------------------------------------------------------------------ margins
  async function pageMargins(page) {
    const render = (d) => {
      page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Variance flagging · ${esc("Aling Nena's Sari-Sari Store")}</div><h1>Margin Control</h1><p>Your selling price against today's bagsakan cost at the market you usually buy from. Items below their margin floor are flagged. Suggested prices use the next 14 days of forecast cost plus your target margin.</p></div></div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Need repricing</span><span class="v">${d.flagged}</span><span class="sub">of ${d.items.length} items below their floor</span></div>
        <div class="kpi"><span class="eyebrow">Selling below cost</span><span class="v ${d.critical ? "up" : ""}">${d.critical}</span><span class="sub">losing money on every sale</span></div>
        <div class="kpi"><span class="eyebrow">Average margin</span><span class="v">${fmt(d.avg_margin, 1)}%</span><span class="sub">over wholesale cost</span></div>
      </section>
      <section class="card"><div class="table-wrap"><table><thead><tr><th>Item</th><th>Status</th><th class="n">Cost today</th><th class="n">Your price</th><th>Margin vs floor &amp; target</th><th class="n">Cost, next 14d</th><th class="n">Suggested</th><th>Cheaper at</th></tr></thead><tbody>
        ${d.items.map((it) => { const max = Math.max(it.target_margin_pct * 1.6, 40); const w = Math.max(0, Math.min(100, (it.margin_pct / max) * 100));
          return `<tr><td><strong>${esc(it.name)}</strong><div class="muted small">from ${it.market} · per ${it.unit}${it.updated_by ? " · repriced by " + esc(it.updated_by) : " · priced " + shortDate(it.updated_at)}</div></td>
          <td>${it.tier === "critical" ? '<span class="pill bad">▼ below cost</span>' : it.tier === "review" ? '<span class="pill warn">! review</span>' : '<span class="pill good">✓ healthy</span>'}</td>
          <td class="n num">${peso(it.cost)}</td>
          <td class="n"><input class="price-input" type="number" step="0.25" min="0.25" value="${it.selling_price}" data-id="${it.id}" aria-label="Selling price for ${esc(it.name)}"></td>
          <td><div class="small num" style="margin-bottom:4px">${fmt(it.margin_pct, 1)}% <span class="muted">· floor ${it.min_margin_pct}% · target ${it.target_margin_pct}%</span></div><div class="mbar"><div class="fill" style="width:${w}%;background:var(${it.tier === "healthy" ? "--good" : it.tier === "review" ? "--warn" : "--bad"})"></div><div class="tick" style="left:${(it.min_margin_pct / max) * 100}%" title="floor"></div><div class="tick" style="left:${(it.target_margin_pct / max) * 100}%;opacity:.25" title="target"></div></div></td>
          <td class="n">${chg(it.cost_trend_14d)}</td>
          <td class="n"><span class="num">${peso(it.suggested_price, 0)}</span> ${it.suggested_price !== it.selling_price ? `<button class="btn sm" data-apply="${it.id}" data-p="${it.suggested_price}">Apply</button>` : ""}</td>
          <td>${it.cheapest_market !== it.market ? `<span class="small">${it.cheapest_market} ${peso(it.cheapest_cost)}<br><span class="down">save ${peso(it.cost - it.cheapest_cost)}</span></span>` : '<span class="muted small">already cheapest</span>'}</td></tr>`; }).join("")}</tbody></table></div>
        <p class="small muted" style="margin:12px 0 0">Change a price and press Enter (or leave the field) to save it. Every change is recorded in the audit trail.</p></section>`;
      const save = async (id, price) => { try { const nd = await api(`/api/margins/${id}`, { method: "PUT", body: { selling_price: price } }); toast(`Saved: new price ${peso(price)}`); render(nd); refreshBell(); } catch (e) { toast(e.message); } };
      $$(".price-input", page).forEach((inp) => { const orig = inp.value; const commit = () => inp.value !== orig && +inp.value > 0 && save(+inp.dataset.id, +inp.value); inp.onchange = commit; inp.onkeydown = (e) => e.key === "Enter" && inp.blur(); });
      $$("[data-apply]", page).forEach((b) => (b.onclick = () => save(+b.dataset.apply, +b.dataset.p)));
    };
    render(await api("/api/margins"));
  }

  // ------------------------------------------------------------------ sourcing
  async function pageSourcing(page) {
    const d = await api("/api/sourcing");
    const T = d.transport;
    const locs = [{ name: d.store.name + " (" + d.store.city + ")", lat: d.store.lat, lon: d.store.lon }, ...d.locations.filter((l) => !d.store.city.includes(l.name.split(" (")[0]))];
    let loc = 0, mult = 1;
    const qty = Object.fromEntries(d.store_basket.map((id) => [id, lsGet("qty" + id, S.meta.commodities.find((c) => c.id === id).unit === "tray" ? 5 : 10)]));
    const hav = (a, b) => { const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Landed-cost optimizer</div><h1>Smart Sourcing</h1><p>Which bagsakan should you buy this basket from? Landed cost = wholesale price + per-kg handling + the round-trip cost of the jeep or truck. Far markets can be cheaper per kilo but only pay off for big orders.</p></div></div>
      <section class="card"><div class="form-grid">
        <label class="field">Store location<select id="s-loc">${locs.map((l, i) => `<option value="${i}">${esc(l.name)}</option>`).join("")}</select></label>
        <label class="field">Order size <span class="mono" id="s-mult-v">×1</span><input type="range" id="s-mult" min="1" max="20" value="1" aria-label="Order size multiplier"></label>
        <div class="note-box">Trip cost ₱${T.truck_cost_per_km}/km round trip · handling ₱${T.per_kg_base}/kg + ₱${T.per_kg_km}/kg/km · road distance ≈ ${T.road_factor}× straight line</div></div></section>
      <section class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>Basket cost by market</h2><p id="s-sub"></p></div></div><div class="table-wrap"><table><thead><tr><th>Market</th><th class="n">Road km</th><th class="n">Goods</th><th class="n">Handling</th><th class="n">Trip</th><th class="n">Landed total</th><th class="n">vs nearest</th></tr></thead><tbody id="s-mk"></tbody></table></div>
          <div id="s-rec" style="margin-top:12px"></div></div>
        <div class="card"><div class="card-head"><h2>Market map</h2><p>Road distance from your store</p></div><div id="s-map"></div></div>
      </section>
      <section class="card"><div class="card-head"><div><h2>Your basket</h2><p>Quantities per trip at order size ×1. Cheapest landed market per item shown if you could split the trip.</p></div></div><div class="table-wrap"><table><thead><tr><th>Item</th><th class="n">Qty</th>${d.markets.map((m) => `<th class="n">${m.code}</th>`).join("")}<th>Best landed</th></tr></thead><tbody id="s-items"></tbody></table></div></section>`;
    const calc = () => {
      const store = locs[loc];
      const rows = d.markets.map((m, j) => {
        const km = hav(store, m) * T.road_factor;
        let goods = 0, kg = 0;
        for (const [id, q] of Object.entries(qty)) { const qq = q * mult; goods += qq * d.prices[id][j]; kg += qq; }
        const handling = kg * (T.per_kg_base + T.per_kg_km * km), trip = T.truck_cost_per_km * km * 2;
        return { m, j, km, goods, handling, trip, total: goods + handling + trip, kg };
      });
      const nearest = rows.reduce((a, b) => (a.km < b.km ? a : b));
      const best = rows.reduce((a, b) => (a.total < b.total ? a : b));
      $("#s-sub").textContent = `${fmt(rows[0].kg, 0)} units per trip · from ${store.name}`;
      $("#s-mk").innerHTML = [...rows].sort((a, b) => a.total - b.total).map((r) => `<tr><td><strong>${esc(r.m.name)}</strong> ${r === best ? '<span class="pill good">best</span>' : ""}${r === nearest ? ' <span class="pill">nearest</span>' : ""}</td><td class="n num">${fmt(r.km, 0)}</td><td class="n num">${peso(r.goods, 0)}</td><td class="n num">${peso(r.handling, 0)}</td><td class="n num">${peso(r.trip, 0)}</td><td class="n num"><strong>${peso(r.total, 0)}</strong></td><td class="n">${r === nearest ? "–" : `<span class="chg ${r.total < nearest.total ? "down" : "up"}">${r.total < nearest.total ? "save " : "+"}${peso(Math.abs(r.total - nearest.total), 0)}</span>`}</td></tr>`).join("");
      $("#s-rec").innerHTML = `<div class="rec ${best === nearest ? "hold" : "wait"}"><span class="eyebrow">Recommendation</span><span class="action" style="font-size:1.2rem">Buy at ${esc(best.m.name)}</span><span class="small">${best === nearest ? "Your nearest market is also the cheapest landed option for this order." : `Saves ${peso(nearest.total - best.total, 0)} per trip vs. ${esc(nearest.m.name)} (${fmt(((nearest.total - best.total) / nearest.total) * 100, 1)}%).`}</span></div>`;
      $("#s-items").innerHTML = Object.entries(qty).map(([id, q]) => {
        const c = S.meta.commodities.find((x) => x.id === +id);
        const landed = rows.map((r) => d.prices[id][r.j] + T.per_kg_base + T.per_kg_km * r.km);
        const bj = landed.indexOf(Math.min(...landed));
        return `<tr><td>${esc(c.name)}</td><td class="n"><input class="price-input" style="width:64px" type="number" min="0" step="1" value="${q}" data-q="${id}" aria-label="Quantity of ${esc(c.name)}"></td>${d.prices[id].map((p, j) => `<td class="n num"><span class="${j === bj ? "cell-best" : ""}" style="padding:2px 5px">${fmt(p)}</span></td>`).join("")}<td class="small">${d.markets[bj].code} · ${peso(landed[bj])}</td></tr>`;
      }).join("");
      $$("[data-q]").forEach((inp) => (inp.onchange = () => { qty[inp.dataset.q] = Math.max(0, +inp.value); lsSet("qty" + inp.dataset.q, qty[inp.dataset.q]); calc(); }));
      drawMap(store, rows, best);
    };
    const drawMap = (store, rows, best) => {
      // radial map centred on the store: true compass bearing, square-root distance so nearby markets don't pile up
      const W = 360, H = 360, cx = W / 2, cy = H / 2, Rmax = 140;
      const maxKm = Math.max(...rows.map((r) => r.km));
      const pos = (r) => { const dy = r.m.lat - store.lat, dx = (r.m.lon - store.lon) * Math.cos(store.lat * Math.PI / 180); const a = Math.atan2(dy, dx), rad = 18 + Math.sqrt(r.km / maxKm) * (Rmax - 18); return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)]; };
      const rings = [10, 50, 150, 300].filter((k) => k <= maxKm * 1.1);
      $("#s-map").innerHTML = `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Markets around the store by bearing and distance">
        ${rings.map((k) => { const rr = 18 + Math.sqrt(k / maxKm) * (Rmax - 18); return `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="none" stroke="var(--line)" stroke-dasharray="2 4"/><text x="${cx + 3}" y="${cy - rr - 3}" font-size="9" fill="var(--faint)">${k} km</text>`; }).join("")}
        <text x="${cx}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--faint)">N</text>
        ${rows.map((r) => { const [x, y] = pos(r); return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${r === best ? "var(--good)" : "var(--faint)"}" stroke-width="${r === best ? 2.5 : 1}" stroke-dasharray="${r === best ? "" : "3 4"}"/>`; }).join("")}
        ${(() => { const placed = []; return rows.map((r) => { const [x, y] = pos(r); let left = x < cx; if (placed.some((q) => q.left === left && Math.abs(q.y - y) < 28 && Math.abs(q.x - x) < 90)) left = !left; placed.push({ x, y, left }); return [r, x, y, left]; }); })().map(([r, x, y, left]) => `<circle cx="${x}" cy="${y}" r="${r === best ? 8 : 6}" fill="${r === best ? "var(--good)" : "var(--s1)"}" stroke="var(--surface)" stroke-width="2"/><text x="${left ? x - 10 : x + 10}" y="${y + 4}" text-anchor="${left ? "end" : "start"}" font-size="11" font-weight="600" fill="var(--fg)">${r.m.code}</text><text x="${left ? x - 10 : x + 10}" y="${y + 16}" text-anchor="${left ? "end" : "start"}" font-size="9.5" fill="var(--muted)">${fmt(r.km, 0)} km</text>`).join("")}
        <rect x="${cx - 7}" y="${cy - 7}" width="14" height="14" rx="3" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/></svg>
        <p class="small muted" style="margin:8px 0 0">Orange square is your store. Direction is true bearing; distance uses a square-root scale so nearby markets stay readable.</p>`;
    };
    $("#s-loc").onchange = (e) => { loc = +e.target.value; calc(); };
    $("#s-mult").oninput = (e) => { mult = +e.target.value; $("#s-mult-v").textContent = "×" + mult; calc(); };
    calc();
  }

  // ------------------------------------------------------------------ simulator
  async function pageSimulator(page) {
    const d = await api("/api/sourcing");
    const sim = d.simulator;
    const nat = (await api("/api/board")).rows;
    let typh = 3, diesel = 15, demand = 0, scope = "basket";
    const demandW = { "Meat & Poultry": 1, Fruits: 0.9, Eggs: 0.8, "Fish & Seafood": 0.7, Spices: 0.5, "Rice & Grains": 0.3, "Lowland Vegetables": 0.4, "Highland Vegetables": 0.4 };
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">What-if analysis</div><h1>Scenario Simulator</h1><p>Stress-test your basket. Typhoon effects are measured from the dataset (average peak rise after past storms, per signal level). Fuel effects pass through each category's transport share. Demand shocks use an assumed short-run elasticity of 0.5.</p></div></div>
      <section class="card"><div class="form-grid">
        <label class="field">Typhoon signal <span class="mono" id="v-t"></span><input type="range" id="i-t" min="0" max="5" step="1" value="${typh}"></label>
        <label class="field">Diesel price change <span class="mono" id="v-d"></span><input type="range" id="i-d" min="-20" max="60" step="5" value="${diesel}"></label>
        <label class="field">Holiday demand surge <span class="mono" id="v-x"></span><input type="range" id="i-x" min="0" max="30" step="5" value="${demand}"></label>
        <div class="field">Apply to${rangeSeg("i-scope", scope, [["basket", "My basket"], ["all", "All 36"]])}</div></div></section>
      <section class="kpis" id="sim-kpis"></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><h2>Price impact by item</h2></div>${legendHtml([["Typhoon", cssVar("--s1")], ["Fuel", cssVar("--s2")], ["Demand", cssVar("--s3")]])}<div class="chart tall" id="sim-chart-wrap"><canvas id="sim-chart"></canvas></div></div>
        <div class="card"><div class="card-head"><h2>New prices</h2></div><div class="table-wrap"><table><thead><tr><th>Item</th><th class="n">Today</th><th class="n">Scenario</th><th class="n">Change</th></tr></thead><tbody id="sim-body"></tbody></table></div></div>
      </section>`;
    let chart;
    const calc = () => {
      $("#v-t").textContent = typh ? `#${typh}` : "none"; $("#v-d").textContent = pctTxt(diesel, 0); $("#v-x").textContent = pctTxt(demand, 0);
      const ids = scope === "basket" ? d.store_basket : sim.commodities.map((c) => c.id);
      const rows = ids.map((id) => {
        const c = sim.commodities.find((x) => x.id === id), b = nat.find((x) => x.id === id);
        const t = typh * (sim.typhoon_impact[id] || 0), f = diesel * (sim.transport_share[c.category] || 0.08), x = demand * (demandW[c.category] || 0.5) * 0.5;
        const total = ((1 + t / 100) * (1 + f / 100) * (1 + x / 100) - 1) * 100;
        return { c, price: b.national, t, f, x, total, newp: b.national * (1 + total / 100) };
      }).sort((a, b) => b.total - a.total);
      const avg = rows.reduce((s, r) => s + r.total, 0) / rows.length;
      const qtyCost = rows.reduce((s, r) => s + r.price * 10, 0), newCost = rows.reduce((s, r) => s + r.newp * 10, 0);
      $("#sim-kpis").innerHTML = `<div class="kpi hero"><span class="eyebrow">Average price impact</span><span class="v">${pctTxt(avg)}</span><span class="sub">across ${rows.length} items</span></div>
        <div class="kpi"><span class="eyebrow">Basket cost (10 units each)</span><span class="v">${peso(newCost, 0)}</span><span class="sub">${peso(newCost - qtyCost, 0)} more than today's ${peso(qtyCost, 0)}</span></div>
        <div class="kpi"><span class="eyebrow">Hardest hit</span><span class="v" style="font-size:1.1rem">${esc(rows[0].c.name)}</span><span class="sub">${chg(rows[0].total)}</span></div>`;
      $("#sim-body").innerHTML = rows.map((r) => `<tr><td>${esc(r.c.name)}</td><td class="n num">${peso(r.price)}</td><td class="n num"><strong>${peso(r.newp)}</strong></td><td class="n">${chg(r.total)}</td></tr>`).join("");
      chart && chart.destroy(); S.charts = S.charts.filter((x) => x !== chart);
      $("#sim-chart-wrap").style.height = Math.max(260, rows.length * 22 + 40) + "px";
      const o = baseOptions((v) => fmt(v, 0) + "%");
      o.indexAxis = "y"; o.scales.x.stacked = o.scales.y.stacked = true;
      o.scales.x.ticks.callback = (v) => fmt(v, 0) + "%"; o.scales.y.ticks.callback = function (v) { return this.getLabelForValue(v); };
      o.scales.x.grid = { color: cssVar("--line") }; o.scales.y.grid = { display: false };
      o.interaction = { mode: "index", axis: "y", intersect: false };
      o.plugins.tooltip.callbacks.label = (c) => ` ${c.dataset.label}: ${pctTxt(c.raw)}`;
      chart = mkChart($("#sim-chart"), { type: "bar", data: { labels: rows.map((r) => r.c.name), datasets: [["Typhoon", "t", "--s1"], ["Fuel", "f", "--s2"], ["Demand", "x", "--s3"]].map(([l, k, v]) => ({ label: l, data: rows.map((r) => +r[k].toFixed(2)), backgroundColor: cssVar(v), borderColor: cssVar("--surface"), borderWidth: { right: 2 }, borderSkipped: false, barPercentage: 0.7 })) }, options: o });
    };
    $("#i-t").oninput = (e) => { typh = +e.target.value; calc(); };
    $("#i-d").oninput = (e) => { diesel = +e.target.value; calc(); };
    $("#i-x").oninput = (e) => { demand = +e.target.value; calc(); };
    bindSeg("i-scope", (v) => { scope = v; calc(); });
    calc();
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
          ${items.map((w) => `<tr><td><strong>${esc(w.commodity)}</strong></td><td>${w.market}</td><td class="n num">${peso(w.price)}</td><td class="n num">${w.direction === "below" ? "≤" : "≥"} ${peso(w.target_price)}</td><td>${w.triggered ? '<span class="pill good">✓ target hit</span>' : '<span class="pill">watching</span>'}</td><td class="small">${w.triggered ? "now" : w.expected_date ? "forecast: " + fmtDate(w.expected_date) : '<span class="muted">not within 30 days</span>'}</td><td class="n"><button class="btn sm bad" data-del="${w.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">Nothing on your watchlist yet. Add a commodity above.</div>'}</section>`;
      $("#w-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/watchlist", { method: "POST", body: { commodity_id: +$("#w-c").value, market_id: +$("#w-m").value, direction: $("#w-d").value, target_price: +$("#w-p").value } }); toast("Added to watchlist"); render(r.items); refreshBell(); } catch (er) { toast(er.message); } };
      $$("[data-del]", page).forEach((b) => (b.onclick = async () => { const r = await api(`/api/watchlist/${b.dataset.del}`, { method: "DELETE" }); render(r.items); refreshBell(); }));
    };
    render((await api("/api/watchlist")).items);
  }

  // ------------------------------------------------------------------ vendor reports
  async function pageReports(page) {
    const isVendor = S.user.role === "supplier";
    const d = await api("/api/reports");
    const mk = S.meta.markets.find((m) => m.id === S.user.market_id);
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Crowdsourced market data</div><h1>Vendor Reports</h1><p>${isVendor ? `Report today's price at your stall in ${esc(mk ? mk.name : "your market")}. The system checks it against the model's expected price before the market office approves it onto the board.` : "Vendors' price reports, each checked against the model's expected price for that day. Approved reports are written to the price table as vendor-sourced data."}</p></div></div>
      ${isVendor ? `<section class="card"><form id="r-form" class="form-grid">
        <label class="field">Commodity<select id="r-c">${commodityOptions(S.sel.c)}</select></label>
        <label class="field">Low (₱)<input id="r-lo" type="number" step="0.25" min="0.25" required></label>
        <label class="field">Average (₱)<input id="r-avg" type="number" step="0.25" min="0.25" required></label>
        <label class="field">High (₱)<input id="r-hi" type="number" step="0.25" min="0.25" required></label>
        <button class="btn primary" type="submit">Submit report</button></form><div id="r-check" class="note-box" style="margin-top:12px">Enter an average price to see the model's check.</div></section>` : ""}
      <section class="card"><div class="card-head"><h2>${isVendor ? "My reports" : "Review queue"}</h2><span class="pill accent">${d.items.filter((r) => r.status === "pending").length} pending</span></div>
        ${d.items.length ? `<div class="table-wrap"><table><thead><tr><th>For date</th>${isVendor ? "" : "<th>Vendor</th>"}<th>Commodity</th><th>Market</th><th class="n">Low–High</th><th class="n">Average</th><th class="n">Model expected</th><th class="n">z</th><th>Check</th><th>Status</th>${isVendor ? "" : "<th></th>"}</tr></thead><tbody>
        ${d.items.map((r) => `<tr><td class="small num" style="white-space:nowrap">${r.date}</td>${isVendor ? "" : `<td class="small">${esc(r.reporter)}</td>`}<td><strong>${esc(r.commodity)}</strong></td><td>${r.market}</td><td class="n num">${fmt(r.price_low)}–${fmt(r.price_high)}</td><td class="n num"><strong>${peso(r.price_avg)}</strong></td><td class="n num">${peso(r.expected_price)}</td><td class="n num">${fmt(r.z_score, 1)}</td><td>${verdictPill(r.verdict)}</td><td>${statusPill(r.status)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ""}</td>
          ${isVendor ? "" : `<td class="n">${r.status === "pending" ? `<button class="btn sm good" data-rv="${r.id}" data-d="approved">Approve</button> <button class="btn sm bad" data-rv="${r.id}" data-d="rejected">Reject</button>` : ""}</td>`}</tr>`).join("")}</tbody></table></div>` : `<div class="empty">${isVendor ? "You haven't submitted any reports yet." : "No vendor reports yet. Sign in as the vendor account to submit one."}</div>`}</section>`;
    if (isVendor) {
      let timer;
      const check = () => { clearTimeout(timer); const v = +$("#r-avg").value; if (!v) return; timer = setTimeout(async () => { try { const r = await api(`/api/reports/validate?commodity_id=${$("#r-c").value}&price_avg=${v}`); $("#r-check").innerHTML = `${verdictPill(r.verdict)} Model expects about <strong>${peso(r.expected)}</strong> for ${fmtDate(r.date)}. Your price is ${fmt(Math.abs(r.z), 1)} standard deviations ${r.z > 0 ? "above" : "below"} that.${r.verdict !== "consistent" ? " Double-check before submitting; unusual reports get a closer look." : ""}`; } catch (e) { $("#r-check").textContent = e.message; } }, 250); };
      $("#r-avg").oninput = check; $("#r-c").onchange = check;
      $("#r-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/reports", { method: "POST", body: { commodity_id: +$("#r-c").value, price_low: +$("#r-lo").value, price_avg: +$("#r-avg").value, price_high: +$("#r-hi").value } }); toast(`Report submitted (${r.validation.verdict})`); route(); } catch (er) { toast(er.message); } };
    } else {
      $$("[data-rv]", page).forEach((b) => (b.onclick = async () => { await api(`/api/reports/${b.dataset.rv}/review`, { method: "POST", body: { decision: b.dataset.d } }); toast(`Report ${b.dataset.d}`); refreshBell(); route(); }));
    }
  }

  // ------------------------------------------------------------------ models (CRISP-DM)
  async function pageModels(page) {
    const d = await api("/api/models");
    const lb = d.leaderboard, best = lb.filter((l) => l.model !== "NAIVE").reduce((a, b) => (a.mape < b.mape ? a : b));
    const names = ["MA", "LR", "HW", "GBM", "ENS", "NAIVE"];
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">CRISP-DM · modeling &amp; evaluation</div><h1>Forecasting Models</h1><p>${d.n_series} series (${S.meta.commodities.length} commodities × ${S.meta.markets.length} markets), ${fmt(d.n_observations, 0)} daily observations. Trained ${esc(d.trained_at.replace("T", " "))} in ${d.train_seconds}s.</p></div>
      ${S.user.role === "admin" ? '<button class="btn primary" id="retrain">Retrain models</button>' : ""}</div>
      <section class="kpis">
        <div class="kpi hero"><span class="eyebrow">Best model</span><span class="v" style="font-size:1.2rem">${esc(best.label)}</span><span class="sub">${fmt(best.mape)}% MAPE · ${pctTxt(best.skill)} vs naive</span></div>
        <div class="kpi"><span class="eyebrow">Holdout</span><span class="v">${d.backtest_days} days</span><span class="sub">${shortDate(d.backtest_dates[0])} – ${shortDate(d.backtest_dates[d.backtest_dates.length - 1])}</span></div>
        <div class="kpi"><span class="eyebrow">GBM training rows</span><span class="v">${fmt(d.gbm.n_train_rows, 0)}</span><span class="sub">${d.gbm.n_features} features · ${d.gbm.n_iter} boosting rounds</span></div>
        <div class="kpi"><span class="eyebrow">Interval coverage</span><span class="v">${fmt(lb.find((l) => l.model === best.model).coverage, 0)}%</span><span class="sub">target 80%, ${best.model}</span></div>
      </section>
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
      <section class="card"><div class="card-head"><h2>CRISP-DM lifecycle</h2><p>How the models were built, in order</p></div><div class="grid g3">
        ${d.crisp_dm.map((p, i) => `<div><div class="eyebrow">Step ${i + 1}</div><h3 style="margin:2px 0 4px">${esc(p.phase)}</h3><p class="small muted" style="margin:0">${esc(p.text)}</p></div>`).join("")}</div></section>`;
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
  }

  // ------------------------------------------------------------------ dataset
  async function pageDataset(page) {
    const d = await api("/api/dataset");
    page.innerHTML = `<div class="page-head"><div><div class="eyebrow">Synthetic data</div><h1>Bagsakan Price Dataset</h1><p>Simulated daily wholesale prices built from harvest seasons, typhoons, holidays, policy and disease events, market-specific supply patterns and noise. Real market names, synthetic numbers. Regenerate with <span class="mono">python data/generate_bagsakan_dataset.py</span>.</p></div>
      ${DEMO ? "" : '<a class="btn primary" href="/api/export.csv">Download full CSV</a>'}</div>
      <section class="kpis"><div class="kpi hero"><span class="eyebrow">Rows</span><span class="v">${fmt(d.rows, 0)}</span><span class="sub">one per market × commodity × day</span></div>
        <div class="kpi"><span class="eyebrow">Period</span><span class="v" style="font-size:1.1rem">${shortDate(d.start)} – ${shortDate(d.end)}</span><span class="sub">${S.meta.n_days} days</span></div>
        <div class="kpi"><span class="eyebrow">Coverage</span><span class="v">${d.markets} × ${d.commodities}</span><span class="sub">markets × commodities</span></div>
        <div class="kpi"><span class="eyebrow">Events</span><span class="v">${d.events.length}</span><span class="sub">typhoons, holidays, policy, disease</span></div></section>
      <section class="grid g2">
        <div class="card"><div class="card-head"><h2>Columns</h2></div><div class="table-wrap"><table><tbody>${d.columns.map((c) => `<tr><td class="mono small">${c.name}</td><td class="small">${esc(c.desc)}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Markets</h2></div><div class="list">${S.meta.markets.map((m) => `<div class="list-row"><span class="pill info">${m.code}</span><div class="grow"><div class="t">${esc(m.name)}</div><div class="muted small">${esc(m.city)} · ${esc(m.region)}</div><div class="small">${esc(m.note)}</div></div></div>`).join("")}</div></div>
      </section>
      <section class="card"><div class="card-head"><h2>Simulated events</h2></div><div class="table-wrap"><table><thead><tr><th>Event</th><th>Type</th><th>From</th><th>To</th><th class="n">Peak impact</th><th>Affects</th></tr></thead><tbody>${d.events.map((e) => `<tr><td><strong class="small">${esc(e.name)}</strong></td><td><span class="pill ${e.type === "typhoon" ? "info" : e.type === "holiday" ? "accent" : "warn"}">${e.type}</span></td><td class="small">${e.start_date}</td><td class="small">${e.end_date}</td><td class="n">${chg(e.peak_impact_pct, 0)}</td><td class="small muted">${esc(e.targets.replace(/\|/g, ", "))}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="card"><div class="card-head"><h2>Sample rows · ${fmtDate(d.end)}</h2></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Market</th><th>Commodity</th><th class="n">Low</th><th class="n">High</th><th class="n">Avg</th><th class="n">Retail</th><th class="n">Volume kg</th><th class="n">Signal</th><th>Event</th></tr></thead><tbody>${d.sample.map((r) => `<tr><td class="small">${r.date}</td><td>${r.market}</td><td class="small">${esc(r.commodity)}</td><td class="n num">${fmt(r.price_low)}</td><td class="n num">${fmt(r.price_high)}</td><td class="n num"><strong>${fmt(r.price_avg)}</strong></td><td class="n num">${fmt(r.retail_price, 0)}</td><td class="n num">${fmt(r.volume_kg, 0)}</td><td class="n num">${r.typhoon_signal}</td><td class="small muted">${esc(r.event)}</td></tr>`).join("")}</tbody></table></div></section>`;
  }

  // ------------------------------------------------------------------ users / audit / profile
  async function pageUsers(page) {
    const render = (items) => {
      page.innerHTML = `<div class="page-head"><div><h1>Users</h1><p>Admins, store owners and bagsakan vendors. A vendor account is tied to one market.</p></div></div>
        <section class="card"><form id="u-form" class="form-grid">
          <label class="field">Username<input id="u-n" required></label><label class="field">Display name<input id="u-d"></label>
          <label class="field">Password<input id="u-p" type="password" minlength="6" required></label>
          <label class="field">Role<select id="u-r"><option value="store_owner">Store Owner</option><option value="supplier">Bagsakan Vendor</option><option value="admin">Admin</option></select></label>
          <label class="field">Market (vendors)<select id="u-m">${marketOptions(1)}</select></label><button class="btn primary">Create account</button></form></section>
        <section class="card"><div class="table-wrap"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Market</th></tr></thead><tbody>${items.map((u) => `<tr><td class="mono">${esc(u.username)}</td><td>${esc(u.display_name)}</td><td><span class="pill">${esc(u.role.replace("store_owner", "store owner").replace("supplier", "vendor"))}</span></td><td>${u.market || "–"}</td></tr>`).join("")}</tbody></table></div></section>`;
      $("#u-form").onsubmit = async (e) => { e.preventDefault(); try { const r = await api("/api/users", { method: "POST", body: { username: $("#u-n").value, display_name: $("#u-d").value, password: $("#u-p").value, role: $("#u-r").value, market_id: +$("#u-m").value } }); toast("Account created"); render(r.items); } catch (er) { toast(er.message); } };
    };
    render((await api("/api/users")).items);
  }
  async function pageAudit(page) {
    const d = await api("/api/audit");
    page.innerHTML = `<div class="page-head"><div><h1>Audit Trail</h1><p>Every sign-in, price change, report decision and model retraining, with who did it and when.</p></div></div>
      <section class="card"><div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>${d.items.map((a) => `<tr><td class="mono small">${esc(a.at.replace("T", " "))}</td><td>${esc(a.user || "system")}</td><td><span class="pill">${esc(a.action)}</span></td><td class="small">${esc(a.detail)}</td></tr>`).join("")}</tbody></table></div></section>`;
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

  // ------------------------------------------------------------------ start
  if (window.Chart) { Chart.defaults.font.family = cssVar("--f-body"); Chart.defaults.color = cssVar("--muted"); }
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => S.user && route());
  (async () => {
    try { const r = await api("/api/session"); S.user = r.user; } catch { S.user = null; }
    if (S.user) boot(); else renderLogin();
  })();
})();
