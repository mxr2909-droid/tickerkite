/* Tickerkite VALUATION LOWS page (VAL, ⌥V). Registers with app.js through window.WirePages.
   Which S&P 500 firms trade at their lowest valuation multiple (P/E, P/S, P/B, P/FCF, EV/Sales, EV/EBIT,
   EV/EBITDA) over 1M / 3M / YTD / 1Y / 5Y / MAX; whether being at such a low has paid historically (BACKTEST);
   and, for one firm, the public information that might explain the low ("Why might it be cheap?").
   src/multiples.js builds the data (Wikipedia constituents, Yahoo prices, SEC companyfacts) and answers on the
   "multiples:*" channels: status / build / scan / firm / context / backtest, and pushes multiples:update.
   Charts are SVG strings from renderer/multiplescharts.js (window.TkMultCharts), drawn at the container's width. */
(() => {
  const api = window.wire;
  const CH = window.TkMultCharts;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));

  const WINDOWS = ["1M", "3M", "YTD", "1Y", "5Y", "MAX"];
  const WIN_WORD = { "1M": "1-month", "3M": "3-month", YTD: "year-to-date", "1Y": "1-year", "5Y": "5-year", MAX: "all-time" };
  const WIN_DAYS = { "1M": 21, "3M": 63, "1Y": 252, "5Y": 1260 };
  const TOLS = [0, 0.01, 0.02, 0.05];
  const TOL_L = ["EXACT", "1%", "2%", "5%"];
  const HORIZONS = ["1M", "3M", "6M", "12M"];
  const FALLBACK_METRICS = [
    { id: "PE", label: "Price / earnings", short: "P/E", evBased: false }, { id: "PS", label: "Price / sales", short: "P/S", evBased: false },
    { id: "PB", label: "Price / book", short: "P/B", evBased: false }, { id: "PFCF", label: "Price / free cash flow", short: "P/FCF", evBased: false },
    { id: "EVS", label: "EV / sales", short: "EV/S", evBased: true }, { id: "EVEBIT", label: "EV / EBIT", short: "EV/EBIT", evBased: true },
    { id: "EVEBITDA", label: "EV / EBITDA", short: "EV/EBITDA", evBased: true }
  ];
  // the denominator of each multiple, for the "Δ fundamentals" column and the decomposition
  const DEN = { PE: "EPS", PS: "SALES", PB: "BOOK", PFCF: "FCF", EVS: "SALES", EVEBIT: "EBIT", EVEBITDA: "EBITDA" };
  const DEN_WORD = { PE: "EPS", PS: "sales", PB: "book value", PFCF: "free cash flow", EVS: "sales", EVEBIT: "EBIT", EVEBITDA: "EBITDA" };
  const denWord = () => DEN_WORD[P.metric] || "fundamentals";
  const FLAG_GROUPS = ["Fundamentals", "Filings", "Insiders", "Analysts", "News", "Sector"];
  const SECTOR_SHORT = { "Information Technology": "Tech", "Health Care": "Health care", "Communication Services": "Comm svcs", "Consumer Discretionary": "Cons disc", "Consumer Staples": "Staples", "Real Estate": "Real estate" };
  const PHASE = { universe: "Reading the S&P 500 list", prices: "Downloading daily prices", fundamentals: "Reading SEC filings", computing: "Computing" };
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ---------- formatting ----------
  const ok = (v) => v != null && Number.isFinite(v);
  const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const mult = (v) => (!ok(v) ? "—" : `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}×`);
  /** a fraction as a signed percent: two decimals under 10%, one under 100%, none above */
  const pct = (v, d) => {
    if (!ok(v)) return "—";
    const a = Math.abs(v * 100);
    return `${sign(v)}${a.toFixed(d ?? (a < 10 ? 1 : 0))}%`;
  };
  const pctU = (v) => (!ok(v) ? "—" : `${Math.round(v * 100)}%`);
  /** percentiles arrive as a share (0–1); a 0–100 value is accepted too */
  const p01 = (v) => (!ok(v) ? null : v > 1.0001 ? v / 100 : v);
  const cls = (v) => (v > 0 ? "up" : v < 0 ? "dn" : "");
  const money = (v) => {
    if (!ok(v)) return "—";
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B` : a >= 1e6 ? `${s}$${Math.round(a / 1e6)}M` : `${s}$${Math.round(a / 1e3)}K`;
  };
  const day = (s) => (s ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}` : "—");
  const shortDay = (s) => (s ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}` : "—");
  const qLabel = (s) => (s ? `${MON[+s.slice(5, 7) - 1]} ’${s.slice(2, 4)}` : "—");
  const sectorShort = (s) => SECTOR_SHORT[s] || s || "—";
  const plural = (n, w) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---------- state ----------
  const P = {
    active: false, view: "scan", metric: "PE", window: "1Y", tol: 0, sector: "", atLowOnly: true, sort: null, desc: false,
    horizon: "3M", range: null, sel: null,
    status: null, statusErr: null, scan: null, scanKey: "", scanErr: null, scanBusy: false, scanSeq: 0,
    firm: {}, ctx: {}, bt: {}, geo: null, lastW: 0, lastPW: 0, buildAsked: false, contactMsg: ""
  };
  try {
    const s = JSON.parse(localStorage.getItem("wire.multiples") || "{}");
    for (const k of ["view", "metric", "window", "sector", "horizon", "sort"]) if (typeof s[k] === "string") P[k] = s[k];
    if (TOLS.includes(s.tol)) P.tol = s.tol;
    if (typeof s.atLowOnly === "boolean") P.atLowOnly = s.atLowOnly;
    if (typeof s.desc === "boolean") P.desc = s.desc;
    if (!WINDOWS.includes(P.window)) P.window = "1Y";
    if (!HORIZONS.includes(P.horizon)) P.horizon = "3M";
    if (P.view !== "bt") P.view = "scan";
  } catch {}
  const save = () => { try { localStorage.setItem("wire.multiples", JSON.stringify({ view: P.view, metric: P.metric, window: P.window, tol: P.tol, sector: P.sector, atLowOnly: P.atLowOnly, horizon: P.horizon, sort: P.sort, desc: P.desc })); } catch {} };

  const metrics = () => (P.scan?.metrics?.length ? P.scan.metrics : FALLBACK_METRICS);
  const metricOf = (id) => metrics().find((m) => m.id === id) || FALLBACK_METRICS.find((m) => m.id === id) || { id, short: id, label: id };
  const M = () => metricOf(P.metric);
  const numLabel = () => (M().evBased ? "EV" : "PRICE");
  const denLabel = () => DEN[P.metric] || "FUND.";
  const key = () => `${P.metric}|${P.window}|${P.tol}`;
  const root = $("#multiples"), pane = $("#multiplesdetail");
  if (!root || !pane) { console.warn("Valuation lows page: #multiples or #multiplesdetail is missing from index.html"); return; }
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(260, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)); };

  // ---------- data ----------
  async function loadStatus() {
    try { onStatus(await call("multiples:status")); P.statusErr = null; }
    catch (e) { P.statusErr = e.message || String(e); render(); }
  }
  function onStatus(st) {
    if (!st) return;
    const prev = P.status;
    P.status = st;
    const built = typeof st.builtAt === "string" ? Date.parse(st.builtAt) || null : st.builtAt || null;
    window.WireChrome?.pulled("multiples", st.building && st.phase !== "computing" ? `BUILDING${st.total ? ` ${Math.round((st.done / st.total) * 100)}%` : "…"}` : built);
    window.WireChrome?.status("multiples", st.needContact ? "SEC CONTACT NEEDED" : st.error && !st.building ? "DATA ERROR" : "");
    // new data: everything computed from the old copy is stale
    if (st.builtAt && st.builtAt !== prev?.builtAt) {
      P.scanKey = ""; P.firm = {}; P.bt = {};
      if (P.active) { loadScan(); if (P.sel) loadFirm(P.sel); }
    }
    // nothing built yet and nothing running: start the first build (the main process ignores a second ask)
    if (P.active && !st.builtAt && !st.building && !st.needContact && !st.error && !P.buildAsked) { P.buildAsked = true; call("multiples:build", false).catch(() => {}); }
    if (!P.active) return;
    // progress pushes arrive often: when the page itself doesn't change, only the status line is redrawn
    const same = prev && !!prev.needContact === !!st.needContact && !!prev.builtAt === !!st.builtAt && !!prev.error === !!st.error && (st.builtAt || prev.building === st.building);
    const e = P.bt[key()];
    if (same && st.builtAt && (P.view === "scan" ? P.scan : e && !e.loading) && root.querySelector(".mv-bar")) root.querySelector(".mv-bar").innerHTML = bar();
    else render();
  }
  async function loadScan() {
    if (!P.status?.builtAt) return render();
    const k = key();
    if (P.scanKey === k && (P.scan || P.scanBusy)) return render();
    P.scanKey = k; P.scanBusy = true; P.scanErr = null;
    const seq = ++P.scanSeq;
    render();
    try {
      const r = await call("multiples:scan", { metric: P.metric, window: P.window, tol: P.tol });
      if (seq !== P.scanSeq) return;
      P.scan = r; P.scanBusy = false;
      if (P.sector && !(r.sectors || []).some((s) => s.sector === P.sector)) P.sector = "";
    } catch (e) {
      if (seq !== P.scanSeq) return;
      P.scanBusy = false; P.scanErr = e.message || String(e); P.scanKey = "";
    }
    render();
  }
  async function loadFirm(sym, force) {
    const k = `${sym}|${P.metric}`;
    if (!force && P.firm[k] && !P.firm[k].err) { renderDetail(); loadCtx(sym); return; }
    P.firm[k] = { loading: true };
    renderDetail();
    try { P.firm[k] = { data: await call("multiples:firm", sym, P.metric) }; }
    catch (e) { P.firm[k] = { err: e.message || String(e) }; }
    if (P.sel === sym) renderDetail();
    loadCtx(sym);
  }
  async function loadCtx(sym, force) {
    if (!force && P.ctx[sym] && !P.ctx[sym].err) return;
    P.ctx[sym] = { loading: true };
    if (P.sel === sym) renderDetail();
    try {
      const r = await call("multiples:context", sym);
      P.ctx[sym] = r && r.ok === false && !r.flags ? { err: r.error || Object.values(r.errors || {})[0] || "No context available." } : { data: r };
    } catch (e) { P.ctx[sym] = { err: e.message || String(e) }; }
    if (P.sel === sym) renderDetail();
  }
  async function loadBt(force) {
    const k = key();
    if (!force && P.bt[k] && !P.bt[k].err) return renderBt();
    P.bt[k] = { loading: true };
    renderBt();
    try { P.bt[k] = { data: await call("multiples:backtest", { metric: P.metric, window: P.window, tol: P.tol }) }; }
    catch (e) { P.bt[k] = { err: e.message || String(e) }; }
    if (key() === k) renderBt();
  }

  // ---------- derived ----------
  const litCount = (r) => WINDOWS.reduce((a, w) => a + (r.lows?.[w] ? 1 : 0), 0);
  const SORTS = {
    sym: (r) => r.sym, name: (r) => r.name || "", sector: (r) => r.sector || "", value: (r) => r.value, low: (r) => r.low,
    offLow: (r) => r.offLow, pctile: (r) => p01(r.pctile), lows: (r) => litCount(r), mult: (r) => r.chg?.mult, num: (r) => r.chg?.num,
    den: (r) => r.chg?.den, driver: (r) => r.driver || "", sw: (r) => r.sectorShare, cap: (r) => r.cap
  };
  // descending by default for these columns
  const DESC_FIRST = new Set(["lows", "sw", "cap", "den"]);
  function rows() {
    const all = P.scan?.rows || [];
    let list = all.filter((r) => (!P.atLowOnly || r.atLow) && (!P.sector || r.sector === P.sector));
    const k = P.sort && SORTS[P.sort] ? P.sort : null;
    if (k) {
      const f = SORTS[k], dir = P.desc ? -1 : 1;
      list = list.slice().sort((a, b) => {
        const x = f(a), y = f(b);
        if (x == null || (typeof x === "number" && !isFinite(x))) return 1;
        if (y == null || (typeof y === "number" && !isFinite(y))) return -1;
        return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
      });
    } else if (P.atLowOnly) {
      // most windows at a low first, then the biggest firms
      list = list.slice().sort((a, b) => litCount(b) - litCount(a) || (b.cap || 0) - (a.cap || 0));
    } else {
      list = list.slice().sort((a, b) => (p01(a.pctile) ?? 2) - (p01(b.pctile) ?? 2) || (b.cap || 0) - (a.cap || 0));
    }
    return list;
  }
  const rowOf = (sym) => (P.scan?.rows || []).find((r) => r.sym === sym);

  // ---------- shared bits ----------
  function badges(lows, cur, small) {
    return `<span class="mv-bdg${small ? " sm" : ""}">${WINDOWS.map((w) => {
      const v = lows?.[w];
      return `<i class="${v ? "on" : v == null ? "na" : ""}${w === cur ? " cur" : ""}" title="${v ? `At its ${WIN_WORD[w]} low` : v == null ? `${w}: not enough history` : `Not at its ${WIN_WORD[w]} low`}">${small ? "" : w}</i>`;
    }).join("")}</span>`;
  }
  const driverTag = (d) => (d ? `<span class="mv-drv ${esc(d)}" title="${esc(DRIVER_TIP[d] || "")}">${esc(DRIVER_L[d] || d)}</span>` : `<span class="dimmer">—</span>`);
  const DRIVER_L = { derating: "DE-RATING", growth: "GROWTH", both: "BOTH" };
  const DRIVER_TIP = {
    derating: "The price fell while the fundamentals held up or grew: the market is paying less for the same business.",
    growth: "The price held up or rose while the fundamentals grew faster: it got cheaper because earnings grew.",
    both: "Price and fundamentals both fell, the price faster."
  };
  const pbar = (v) => { const f = p01(v); return f == null ? `<span class="dimmer">—</span>` : `<span class="mv-pb" title="Higher than ${Math.round(f * 100)}% of the window"><i style="width:${Math.max(2, f * 100).toFixed(0)}%" class="${f <= 0.1 ? "lo" : f >= 0.9 ? "hi" : ""}"></i></span><b>${Math.round(f * 100)}</b>`; };
  function progress(st, label) {
    const f = st?.total ? clamp(st.done / st.total, 0, 1) : null;
    return `<div class="mv-prog" role="status"><div class="mv-ph"><i class="mv-spin"></i><b>${esc(label || PHASE[st?.phase] || "Working")}</b>${st?.total ? `<span class="num">${(st.done || 0).toLocaleString("en-US")} / ${st.total.toLocaleString("en-US")}</span>` : ""}</div>
      <div class="mv-pbar"><i style="width:${f == null ? 6 : Math.max(2, f * 100).toFixed(1)}%"${f == null ? ' class="ind"' : ""}></i></div></div>`;
  }
  const contactForm = (msg) => `<div class="co-contact mv-contact"><h3>One-time setup: SEC contact email</h3><p>The valuation history reads company financials from SEC filings. The SEC asks apps that read its filings to include a contact email in each request. Tickerkite sends it only to sec.gov, in the request header.</p>
    <form class="cform" id="mvcontact"><input type="email" placeholder="you@example.com" aria-label="Contact email for SEC requests" required><button type="submit">Save</button><span class="dim">${esc(msg || "")}</span></form></div>`;

  // ---------- main area ----------
  function seg(attr, items, cur) {
    return `<span class="mv-seg">${items.map(([v, l, t]) => `<button type="button" ${attr}="${esc(v)}" aria-pressed="${String(v) === String(cur)}"${t ? ` title="${esc(t)}"` : ""}>${esc(l)}</button>`).join("")}</span>`;
  }
  function bar() {
    const st = P.status, sc = P.scan, mt = M();
    const sectors = (sc?.sectors || []).map((s) => s.sector).sort();
    const sub = P.view === "bt"
      ? `Has buying S&amp;P 500 firms at their ${WIN_WORD[P.window]} ${esc(mt.short)} low beaten the market?`
      : `S&amp;P 500 firms whose ${esc(mt.short)} is at its ${WIN_WORD[P.window]} low${P.tol ? ` (within ${pct(P.tol, 0)})` : ""}`;
    let info = "";
    if (st?.building && st.phase !== "computing") info = `<span class="mv-load"><i class="mv-spin"></i>${esc(PHASE[st.phase] || "Building")}${st.total ? ` · ${st.done}/${st.total}` : "…"}</span>`;
    else if (st?.error) info = `<span class="dn">${esc(st.error)}</span>`;
    const bits = [];
    if (sc?.asOf) bits.push(`As of ${day(sc.asOf)}`);
    if (st?.universe) bits.push(`${st.universe} constituents`);
    const cov = (v) => (!ok(v) ? "—" : v <= 1 ? pctU(v) : v.toLocaleString("en-US"));
    if (st?.coverage) bits.push(`prices ${cov(st.coverage.prices)} · fundamentals ${cov(st.coverage.fundamentals)}`);
    if (mt.evBased) bits.push(`EV multiples n/a for financials`);
    return `<div class="mv-ttl"><div class="mv-views" role="tablist">${[["scan", "SCAN"], ["bt", "BACKTEST"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}" title="Switch view (B)">${l}</button>`).join("")}</div>
        <h2>Valuation lows</h2><p class="dim">${sub}</p></div>
      <div class="mv-ctl">
        <label class="mv-lbl">MULTIPLE <kbd>[ ]</kbd></label>${seg("data-metric", metrics().map((m) => [m.id, m.short, m.label + (m.evBased ? " (n/a for financials)" : "")]), P.metric)}
        <label class="mv-lbl">WINDOW <kbd>1–6</kbd></label>${seg("data-win", WINDOWS.map((w, i) => [w, w, `${WIN_WORD[w]} low (${i + 1})`]), P.window)}
        <label class="mv-lbl">TOLERANCE <kbd>T</kbd></label>${seg("data-tol", TOLS.map((t, i) => [t, TOL_L[i], t ? `Within ${pct(t, 0)} of the low counts as at the low` : "Exactly at the low"]), P.tol)}
        ${P.view === "scan" ? `<select class="mv-sel" data-k="sector" aria-label="Sector filter"><option value="">ALL SECTORS</option>${sectors.map((s) => `<option value="${esc(s)}"${s === P.sector ? " selected" : ""}>${esc(s.toUpperCase())}</option>`).join("")}</select>
        <button type="button" class="mv-tg" data-act="atlow" aria-pressed="${P.atLowOnly}" title="Show only firms at the low (A); off lists every firm by percentile">AT LOW ONLY</button>` : ""}
      </div>
      <div class="mv-st">${info}${bits.map((b) => `<span>${esc(b)}</span>`).join("")}${st?.builtAt && !st.building ? `<button type="button" class="mv-link" data-act="refresh" title="Fetch the latest prices and filings (R)">Refresh</button>` : ""}</div>`;
  }
  /** A whole-area state instead of the table (first build, contact needed, errors). */
  function blocking() {
    const st = P.status;
    if (P.statusErr && !st) return window.WireUI.error(P.statusErr, 'data-act="status"');
    if (!st) return window.WireUI.skeleton("rows", { n: 12, label: "Loading…" });
    if (st.needContact && !st.builtAt) return contactForm(P.contactMsg);
    if (st.builtAt) return null;
    if (st.building) return `<div class="mv-first">${progress(st)}<p class="dim">Building the valuation history for the S&amp;P 500 the first time: the constituent list, daily prices since 2009 and every company's SEC financials. It takes a while (the SEC allows a few requests a second); the page fills in when it's done and later refreshes are quick.</p></div>`;
    if (st.error) return window.WireUI.error(st.error, 'data-act="build"');
    return window.WireUI.empty("No valuation data yet", "Tickerkite downloads S&amp;P 500 prices and SEC financials the first time you open this page.", `<button type="button" class="es-btn" data-act="build">Build now</button>`);
  }
  function strip() {
    const ss = (P.scan?.sectors || []).slice().sort((a, b) => (b.atLow / (b.n || 1)) - (a.atLow / (a.n || 1)) || a.sector.localeCompare(b.sector));
    if (!ss.length) return "";
    const total = ss.reduce((a, s) => a + (s.atLow || 0), 0), n = ss.reduce((a, s) => a + (s.n || 0), 0);
    return `<div class="mv-strip" role="toolbar" aria-label="Firms at the low by sector">
      <button type="button" class="mv-sc" data-sector="" aria-pressed="${!P.sector}"><span>ALL</span><b>${total}</b><em>/ ${n}</em></button>
      ${ss.map((s) => {
        const f = s.n ? s.atLow / s.n : 0, wide = f >= 0.3;
        return `<button type="button" class="mv-sc${wide ? " wide" : ""}" data-sector="${esc(s.sector)}" aria-pressed="${P.sector === s.sector}" title="${esc(s.sector)}: ${s.atLow} of ${s.n} at the low (${pctU(f)})${s.medianPctile != null ? `; median percentile ${Math.round(p01(s.medianPctile) * 100)}` : ""}${wide ? ". Sector-wide: 30% or more at the low" : ""}">
          <span>${esc(sectorShort(s.sector))}</span><b>${s.atLow}</b><em>/ ${s.n}</em><i style="width:${(f * 100).toFixed(0)}%"></i></button>`;
      }).join("")}</div>`;
  }
  function table() {
    const list = rows(), mt = M();
    const head = [["sym", "SYM"], ["name", "NAME", "c-nm"], ["sector", "SECTOR", "c-sec"], ["value", "NOW", "r"], ["low", "LOW", "r"], ["offLow", "OFF LOW", "r"], ["pctile", "PCTILE", "c-pc"],
      ...WINDOWS.map((w) => [`w:${w}`, w, `c-b${w === P.window ? " cur" : ""}`]),
      ["mult", `Δ ${mt.short}`, "r"], ["num", `Δ ${numLabel()}`, "r"], ["den", `Δ ${denLabel()}`, "r"], ["driver", "DRIVER", "c-dr"], ["sw", "SECT@LOW", "r c-sw"], ["cap", "MKT CAP", "r"]];
    const rif = !!window.TkRif?.enabled();
    const th = head.map(([k, l, c = ""]) => {
      const sk = k.startsWith("w:") ? "lows" : k, on = P.sort === sk;
      const tip = { mult: `Change in ${mt.short} over the ${WIN_WORD[P.window]} window`, num: `Change in ${M().evBased ? "enterprise value" : "share price"} over the window`, den: `Change in ${denWord()} (trailing twelve months) over the window`, pctile: "Share of the window's values below today's (0 = at the low)", offLow: "How far above the window low", sw: "Share of the same sector's firms at this low; 30% or more is sector-wide", lows: "Lit when the multiple is at that window's low" }[sk] || "";
      return `<th data-sort="${sk}" class="${c}${on ? " on" : ""}"${tip ? ` title="${esc(tip)}"` : ""}>${esc(l)}${on ? (P.desc ? " ▼" : " ▲") : ""}</th>`;
    }).join("") + (rif ? `<th class="c-rif" title="Send to RIF"></th>` : "");
    const body = list.map((r) => {
      const fin = mt.evBased && r.sector === "Financials" && r.value == null;
      return `<tr data-sym="${esc(r.sym)}" class="${r.sym === P.sel ? "sel" : ""}${r.atLow ? " at" : ""}">
        <td class="c-sym">${esc(r.sym)}</td><td class="c-nm" title="${esc(r.name || "")}${r.sub ? ` · ${esc(r.sub)}` : ""}">${esc(r.name || "")}</td><td class="c-sec" title="${esc(r.sector || "")}">${esc(sectorShort(r.sector))}</td>
        ${fin ? `<td class="r dimmer" colspan="4">n/a for financials</td>` : `<td class="r b">${mult(r.value)}</td><td class="r">${mult(r.low)}</td><td class="r">${ok(r.offLow) ? (r.offLow < 0.0005 ? `<span class="mv-at">AT LOW</span>` : `+${(r.offLow * 100).toFixed(1)}%`) : "—"}</td><td class="c-pc">${pbar(r.pctile)}</td>`}
        ${WINDOWS.map((w) => { const v = r.lows?.[w]; return `<td class="c-b${w === P.window ? " cur" : ""}"><i class="${v ? "on" : v == null ? "na" : ""}" title="${v ? `At its ${WIN_WORD[w]} low` : v == null ? `${w}: not enough history` : `Not at its ${WIN_WORD[w]} low`}"></i></td>`; }).join("")}
        <td class="r ${cls(r.chg?.mult)}">${pct(r.chg?.mult)}</td><td class="r ${cls(r.chg?.num)}">${pct(r.chg?.num)}</td><td class="r ${cls(r.chg?.den)}">${pct(r.chg?.den)}</td>
        <td class="c-dr">${driverTag(r.driver)}</td>
        <td class="r c-sw${r.sectorWide ? " wide" : ""}" title="${ok(r.sectorShare) ? `${pctU(r.sectorShare)} of ${esc(r.sector)} at this low${r.sectorWide ? ": sector-wide" : ""}` : ""}">${r.sectorWide ? "◆ " : ""}${ok(r.sectorShare) ? pctU(r.sectorShare) : "—"}</td>
        <td class="r">${money(r.cap)}</td>${rif ? `<td class="c-rif">${window.TkRif.button(r.sym)}</td>` : ""}</tr>`;
    }).join("");
    const n = (P.scan?.rows || []).length, atLow = (P.scan?.rows || []).filter((r) => r.atLow).length;
    let empty = "";
    if (!list.length) empty = P.atLowOnly
      ? window.WireUI.empty(`No firm is at its ${WIN_WORD[P.window]} ${mt.short} low${P.sector ? ` in ${P.sector}` : ""}`, `Try a wider tolerance (T), another window (1–6), or switch off <b>AT LOW ONLY</b> (A) to rank every firm by percentile.`)
      : window.WireUI.empty("No firms to show", P.sector ? "Clear the sector filter (Esc)." : "");
    return `<div class="mv-cnt"><b>${list.length.toLocaleString("en-US")}</b> shown · ${atLow} of ${n} at the ${WIN_WORD[P.window]} low${P.sector ? ` · <button type="button" class="mv-link" data-sector="">${esc(P.sector)} ×</button>` : ""}</div>
      <div class="mv-tw"><table class="mv-tab num"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>${empty}</div>
      <p class="mv-note">Multiples use only fundamentals already filed with the SEC on each day (trailing twelve months). Badges: lit = at that window's low, hollow = not, dotted = not enough history. Driver: what moved the multiple over the window, de-rating (price down, fundamentals up or flat), growth (fundamentals grew faster than price) or both falling. ◆ sector-wide: 30% or more of the sector is at the same low.</p>`;
  }
  function render() {
    if (!P.active) return;
    if (P.view === "bt") return renderBt();
    const block = blocking();
    let html;
    if (block) html = `<div class="mv"><div class="mv-bar">${bar()}</div>${block}</div>`;
    else {
      const banner = P.status.needContact ? contactForm(P.contactMsg) : "";
      const body = P.scanErr ? window.WireUI.error(P.scanErr, 'data-act="rescan"')
        : !P.scan || (P.scanBusy && P.scanKey !== (P.scan && `${P.scan.metric}|${P.scan.window}|${P.scan.tol}`)) ? window.WireUI.skeleton("rows", { n: 12, label: "Scanning the S&P 500…" })
        : strip() + table();
      html = `<div class="mv"><div class="mv-bar">${bar()}</div>${banner}${body}</div>`;
    }
    const top = root.scrollTop;
    root.innerHTML = html;
    root.scrollTop = top;
    P.lastW = root.clientWidth;
    renderDetail();
  }

  // ---------- BACKTEST ----------
  const H = (g, h) => g?.[h] || null;
  function verdict(d) {
    const a = d.groups?.atLow || {};
    const sig = HORIZONS.filter((h) => ok(a[h]?.t) && Math.abs(a[h].t) >= 2);
    const mt = M().short, low = `${WIN_WORD[P.window]} ${mt} lows`;
    if (!sig.length) {
      return { cls: "none", head: "No reliable edge", text: `Buying firms at their ${low} did not beat the equal-weight average of comparable S&P 500 firms by a statistically reliable margin at any horizon (|t| < 2 at ${HORIZONS.join(", ")}).` };
    }
    const best = sig.reduce((x, h) => (Math.abs(a[h].t) > Math.abs(a[x].t) ? h : x), sig[0]), b = a[best];
    const pos = b.mean > 0, strong = Math.abs(b.t) >= 3;
    const others = sig.filter((h) => h !== best).map((h) => `${h} ${pct(a[h].mean, 1)} (t ${a[h].t.toFixed(1)})`);
    // a mean far from the median means a few big winners or losers carry the result
    const skew = ok(b.median) && Math.abs(b.mean - b.median) > Math.max(0.02, Math.abs(b.mean) / 2)
      ? ` The median firm did ${pct(b.median, 1)}: a few outliers carry the average.` : "";
    const fewer = (b.n || 0) < 200 ? ` Only ${plural(b.n || 0, "event")}, so one bad year could erase it.` : "";
    const search = strong ? "" : " With 7 multiples × 6 windows × 4 horizons to try, some combinations reach t ≈ 2 by chance alone: treat |t| < 3 as a lead to check, not proof.";
    return {
      cls: pos ? "pos" : "neg",
      head: pos ? `${strong ? "Edge" : "Possible edge"}: at-low names beat the average S&P 500 firm by ${pct(b.mean, 1)} over ${best}` : `${strong ? "Negative" : "Possibly negative"}: at-low names lagged the average S&P 500 firm by ${pct(Math.abs(b.mean), 1).replace("+", "")} over ${best}`,
      text: `Firms at their ${low} ${pos ? "beat" : "trailed"} the equal-weight average of comparable S&P 500 firms by ${pct(b.mean, 2)} over the next ${best} (t = ${b.t.toFixed(2)}, ${plural(b.n || 0, "event")} on ${plural(b.dates || 0, "date")}, hit rate ${pctU(b.hit)})${others.length ? `; also significant: ${others.join(", ")}` : ""}.${skew}${fewer}${search}${pos ? " Before costs, and flattered by survivorship (see caveats)." : " Cheap got cheaper: a value trap on average."}`
    };
  }
  function tGauge(t) {
    if (!ok(t)) return `<span class="mv-tg-g"></span>`;
    const X = (v) => ((clamp(v, -4, 4) + 4) / 8) * 100;
    return `<span class="mv-tg-g" title="t = ${t.toFixed(2)}. |t| ≥ 2 (outside the shaded band) is conventionally significant."><i class="band"></i><i class="zero"></i><i class="mk ${Math.abs(t) >= 2 ? (t > 0 ? "up" : "dn") : ""}" style="left:${X(t).toFixed(1)}%"></i></span>`;
  }
  function cards(d) {
    return `<div class="mv-cards">${HORIZONS.map((h) => {
      const a = H(d.groups?.atLow, h), n = H(d.groups?.notAtLow, h), sig = ok(a?.t) && Math.abs(a.t) >= 2;
      const spread = ok(a?.mean) && ok(n?.mean) ? a.mean - n.mean : null;
      return `<button type="button" class="mv-card${sig ? " sig" : ""}${h === P.horizon ? " cur" : ""}" data-hz="${h}" aria-pressed="${h === P.horizon}" title="Show ${h} below">
        <span class="mv-ch"><b>${h} FORWARD</b><em class="${sig ? (a.mean > 0 ? "up" : "dn") : "dim"}">${sig ? "SIGNIFICANT" : "NOISE"}</em></span>
        <span class="mv-big ${sig ? cls(a?.mean) : "dim"}">${pct(a?.mean, 2)}</span>
        <span class="mv-sub">at-low mean excess vs equal-weight</span>
        <span class="mv-kv"><span>Not at low</span><b class="${cls(n?.mean)}">${pct(n?.mean, 2)}</b></span>
        <span class="mv-kv"><span>Spread</span><b class="${cls(spread)}">${ok(spread) ? `${sign(spread)}${Math.abs(spread * 100).toFixed(2)} pts` : "—"}</b></span>
        <span class="mv-kv"><span>Median · hit</span><b>${pct(a?.median, 2)} · ${pctU(a?.hit)}</b></span>
        <span class="mv-kv"><span>t-stat</span><b class="${sig ? cls(a.t) : ""}">${ok(a?.t) ? a.t.toFixed(2) : "—"}</b></span>${tGauge(a?.t)}
        <span class="mv-n">${a ? `${plural(a.n || 0, "event")} · ${plural(a.dates || 0, "month")}` : "no events"}</span></button>`;
    }).join("")}</div>`;
  }
  function splitsTable(d) {
    const sp = d.splits || {};
    const sections = [
      ["Driver", [["derating", "De-rating (price down)"], ["growth", "Growth (cheaper because earnings grew)"], ["both", "Both fell"]], sp.driver],
      ["Context", [["sectorWide", "Sector-wide low"], ["idiosyncratic", "Firm-specific low"]], sp.context],
      ["Fundamental momentum", [["up", "Fundamentals rising y/y"], ["down", "Fundamentals falling y/y"]], sp.momentum],
      ["Sector", Object.keys(sp.sector || {}).sort().map((s) => [s, s]), sp.sector]
    ];
    const cell = (x) => {
      if (!x || !ok(x.mean)) return `<td class="r dimmer">—</td>`;
      const sig = ok(x.t) && Math.abs(x.t) >= 2;
      return `<td class="r${sig ? " sig" : ""}" title="${plural(x.n || 0, "event")}, median ${pct(x.median, 2)}, hit ${pctU(x.hit)}"><b class="${cls(x.mean)}">${pct(x.mean, 1)}</b><em>t ${ok(x.t) ? x.t.toFixed(1) : "—"}</em></td>`;
    };
    const head = `<tr><th>AT-LOW EVENTS SPLIT BY</th>${HORIZONS.map((h) => `<th class="r${h === P.horizon ? " cur" : ""}">${h}</th>`).join("")}<th class="r">N (${P.horizon})</th></tr>`;
    const body = sections.map(([title, items, g]) => {
      const rs = items.filter(([k]) => g?.[k]);
      if (!rs.length) return "";
      return `<tr class="mv-sh"><td colspan="${HORIZONS.length + 2}">${esc(title)}</td></tr>` + rs.map(([k, l]) => `<tr><td>${esc(l)}</td>${HORIZONS.map((h) => cell(g[k][h])).join("")}<td class="r dim">${(g[k][P.horizon]?.n ?? 0).toLocaleString("en-US")}</td></tr>`).join("");
    }).join("");
    return body ? `<table class="mv-bt-t num">${head}${body}</table>` : `<p class="dim">No splits.</p>`;
  }
  function byYearTable(d) {
    const ys = d.byYear || [];
    if (!ys.length) return `<p class="dim">No yearly results.</p>`;
    const mx = Math.max(0.01, ...ys.flatMap((y) => [Math.abs(y.mean3M || 0), Math.abs(y.mean12M || 0)]));
    const barH = (v) => !ok(v) ? "" : `<span class="mv-yb"><i class="${v >= 0 ? "up" : "dn"}" style="${v >= 0 ? "left:50%" : `right:50%`};width:${((Math.abs(v) / mx) * 50).toFixed(1)}%"></i></span>`;
    return `<table class="mv-bt-t mv-yr num"><tr><th>YEAR</th><th class="r">EVENTS</th><th class="r">3M EXCESS</th><th></th><th class="r">12M EXCESS</th><th></th></tr>
      ${ys.map((y) => `<tr><td>${esc(y.year)}</td><td class="r dim">${(y.n || 0).toLocaleString("en-US")}</td><td class="r ${cls(y.mean3M)}">${pct(y.mean3M, 1)}</td><td>${barH(y.mean3M)}</td><td class="r ${cls(y.mean12M)}">${pct(y.mean12M, 1)}</td><td>${barH(y.mean12M)}</td></tr>`).join("")}</table>`;
  }
  function renderBt() {
    if (!P.active || P.view !== "bt") return;
    const block = blocking();
    const k = key(), e = P.bt[k];
    if (!block && !e) { loadBt(); return; }
    let body;
    if (block) body = block;
    else if (e.loading) body = `<div class="mv-first">${progress(P.status?.phase === "computing" ? P.status : null, "Running the backtest")}<p class="dim">Every month-end since the data starts: which firms were at their ${WIN_WORD[P.window]} ${esc(M().short)} low, and what they returned over the next 1, 3, 6 and 12 months against the rest of the index. This takes a few seconds; results are kept until the data changes.</p></div>`;
    else if (e.err) body = window.WireUI.error(e.err, 'data-act="rebt"');
    else {
      const d = e.data, v = verdict(d), W = innerW(root) - 2;
      const hz = P.horizon;
      const q = (d.quintiles || []).map((x) => ({ label: x.label || `Q${x.q}`, mean: x[hz]?.mean, t: x[hz]?.t, n: x[hz]?.n, kind: "q" }));
      const bars = [...q, { label: "AT LOW", mean: d.groups?.atLow?.[hz]?.mean, t: d.groups?.atLow?.[hz]?.t, n: d.groups?.atLow?.[hz]?.n, kind: "low" }];
      const chartW = W >= 980 ? Math.floor((W - 14) / 2) - 28 : W - 28;
      const series = [["atLow", "At low"], ["universe", "Equal wt"], ["spy", "SPY"]].filter(([k2]) => d.curve?.[k2]?.length).map(([k2, l]) => ({ key: k2, label: l, values: d.curve[k2] }));
      body = `<div class="mv-verdict ${v.cls}"><b>${esc(v.head)}</b><p>${esc(v.text)}</p><span class="mv-na">Historical test, not investment advice.</span></div>
        <div class="mv-cav" role="note"><b>CAVEATS</b><ul>${(d.caveats?.length ? d.caveats : ["Survivorship: only today's constituents are tested, back-filled; firms that left the index are missing, which flatters cheap names."]).map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>
        <div class="mv-sh2"><h3>Forward excess returns</h3><span class="dim">${esc(day(d.from))} – ${esc(day(d.to))} · ${plural(d.dates || 0, "month-end")} · ${plural(d.firms || 0, "firm")} · excess = firm return minus the equal-weight mean that date · t-stats use Newey-West errors</span></div>
        ${cards(d)}
        <div class="mv-two">
          <div class="mv-cardc"><div class="mv-chh"><b>By percentile quintile, ${esc(hz)} forward</b><span class="mv-hzs">${HORIZONS.map((h) => `<button type="button" data-hz="${h}" aria-pressed="${h === hz}" title="Horizon (H)">${h}</button>`).join("")}</span></div>
            ${CH.quintiles({ W: chartW, H: 230, bars })}
            <p class="mv-note">Quintile 1 is the cheapest fifth relative to each firm's own ${WIN_WORD[P.window]} range. Faded bars: |t| &lt; 2, indistinguishable from zero.</p></div>
          <div class="mv-cardc"><div class="mv-chh"><b>Equity curve, log scale</b><span class="mv-leg">${series.map((s) => `<span><i class="mv-sw mv-sw-${s.key}"></i>${esc({ atLow: "At-low basket", universe: "Equal-weight S&P 500", spy: "SPY" }[s.key])}</span>`).join("")}</span></div>
            ${CH.curve({ W: chartW, H: 230, dates: d.curve?.dates || [], series })}
            <p class="mv-note">Monthly rebalanced, equal-weight, one-month hold; months with no names at a low hold the universe. Growth of 1, before costs.</p></div>
        </div>
        <div class="mv-two">
          <div class="mv-cardc"><div class="mv-chh"><b>Splits</b><span class="dim">mean excess · t-stat · bold when |t| ≥ 2</span></div>${splitsTable(d)}</div>
          <div class="mv-cardc"><div class="mv-chh"><b>By year</b><span class="dim">mean excess of at-low names</span></div>${byYearTable(d)}</div>
        </div>`;
    }
    const top = root.scrollTop;
    root.innerHTML = `<div class="mv"><div class="mv-bar">${bar()}</div>${body}</div>`;
    root.scrollTop = top;
    P.lastW = root.clientWidth;
    renderDetail();
  }

  // ---------- detail pane ----------
  /** indexes where the multiple set a new low for window w (trailing N trading days, year-to-date or all-time) */
  function lowIdx(dates, vals, w) {
    const out = new Set(), N = WIN_DAYS[w];
    if (N) {
      const dq = []; // indexes with increasing values (monotonic deque over the last N days)
      for (let i = 0; i < vals.length; i++) {
        while (dq.length && dq[0] <= i - N) dq.shift();
        const v = vals[i];
        if (v != null) {
          while (dq.length && vals[dq[dq.length - 1]] >= v) dq.pop();
          dq.push(i);
          if (dq[0] === i && i >= N - 1) out.add(i);
        }
      }
    } else {
      // the first days of a year (or of the history) are trivially lows, so they get no dot
      let min = Infinity, yr = "", y0 = 0;
      for (let i = 0; i < vals.length; i++) {
        if (w === "YTD" && dates[i].slice(0, 4) !== yr) { yr = dates[i].slice(0, 4); min = Infinity; y0 = i; }
        const v = vals[i];
        if (v == null) continue;
        if (v <= min) { if (w === "MAX" ? i > 750 : i - y0 >= 10) out.add(i); min = v; }
      }
    }
    return out;
  }
  function rangeFrom(dates, r) {
    const n = dates.length;
    if (r === "MAX") return 0;
    if (r === "YTD") { const y = dates[n - 1]?.slice(0, 4); const i = dates.findIndex((d) => d.slice(0, 4) === y); return Math.max(0, i); }
    return Math.max(0, n - (WIN_DAYS[r] || 252));
  }
  function hist(f, W) {
    const w = f.windows?.[P.window] || {};
    const r = P.range && WINDOWS.includes(P.range) ? P.range : P.window;
    const from = rangeFrom(f.dates || [], r);
    const out = CH.history({ W, H: 200, dates: f.dates || [], value: f.value || [], from, low: w.low, median: w.median, high: w.high, lowIdx: lowIdx(f.dates || [], f.value || [], P.window), label: M().short });
    P.geo = out.geo;
    const chips = WINDOWS.slice(WINDOWS.indexOf(P.window)).map((x) => `<button type="button" data-range="${x}" aria-pressed="${x === r}">${x}</button>`).join("");
    return `<div class="mv-chh"><b>${esc(M().short)} history</b><span class="mv-hzs">${chips}</span></div>
      <div class="mv-hread num" data-r="hread">${esc(day(f.dates?.[f.dates.length - 1]))} · ${mult(f.value?.[f.value.length - 1])}</div>
      <div class="mv-chart" data-r="hist">${out.svg}</div>
      <p class="mv-key"><i class="k-low"></i>${WIN_WORD[P.window]} low <i class="k-med"></i>median <i class="k-high"></i>high <i class="k-dot"></i>set a new ${P.window} low</p>`;
  }
  function decomp(w) {
    const c = w?.chg || {};
    if (!ok(c.mult) && !ok(c.num) && !ok(c.den)) return "";
    const mx = Math.max(0.05, ...[c.mult, c.num, c.den].filter(ok).map(Math.abs));
    const row = (l, v, tip) => `<div class="mv-dc" title="${esc(tip)}"><span>${esc(l)}</span><span class="mv-dcb">${ok(v) ? `<i class="${v >= 0 ? "up" : "dn"}" style="${v >= 0 ? "left:50%" : "right:50%"};width:${((Math.abs(v) / mx) * 50).toFixed(1)}%"></i>` : ""}</span><b class="${cls(v)}">${pct(v)}</b></div>`;
    const den = denWord(), num = M().evBased ? "enterprise value" : "price";
    let read = "";
    if (w.driver === "derating") read = `The ${num} fell while ${den} held up: the market is paying less for the same ${den}.`;
    else if (w.driver === "growth") read = `${den[0].toUpperCase() + den.slice(1)} grew faster than the ${num}: it got cheaper because the business grew.`;
    else if (w.driver === "both") read = `${num[0].toUpperCase() + num.slice(1)} and ${den} both fell, the ${num} faster.`;
    else if (ok(c.mult) && c.mult >= 0) read = `The multiple is higher than at the start of the window.`;
    return `<div class="isec">WHAT MOVED THE MULTIPLE · ${esc(P.window)}</div>
      <div class="mv-dec">${row(`${M().short}`, c.mult, "Change in the multiple")}${row(num === "price" ? "Price" : "EV", c.num, `Change in ${num}`)}${row({ PE: "EPS", PS: "Sales", PB: "Book", PFCF: "FCF", EVS: "Sales", EVEBIT: "EBIT", EVEBITDA: "EBITDA" }[P.metric] || "Fund.", c.den, `Change in trailing-twelve-month ${den}`)}</div>
      ${read ? `<p class="mv-read">${w.driver ? driverTag(w.driver) + " " : ""}${esc(read)}</p>` : ""}`;
  }
  function allMetricsT(f) {
    const am = f.allMetrics || {};
    const ids = metrics().map((m) => m.id).filter((id) => am[id]);
    if (!ids.length) return "";
    return `<div class="isec">EVERY MULTIPLE TODAY</div><table class="mv-am num"><tr><th></th><th class="r">NOW</th><th>1Y PCTILE</th><th>5Y PCTILE</th><th>AT LOWS</th></tr>
      ${ids.map((id) => {
        const a = am[id], set = new Set(a.atLows || []);
        const lows = Object.fromEntries(WINDOWS.map((w) => [w, set.has(w)]));
        return `<tr data-metric="${id}" class="${id === P.metric ? "cur" : ""}" title="Switch the page to ${esc(metricOf(id).label)}"><td>${esc(metricOf(id).short)}</td>${a.value == null ? `<td class="r dimmer" colspan="3">${metricOf(id).evBased && f.sector === "Financials" ? "n/a for financials" : "—"}</td>` : `<td class="r b">${mult(a.value)}</td><td>${pbar(a.pctile1Y)}</td><td>${pbar(a.pctile5Y)}</td>`}<td>${badges(lows, null, true)}</td></tr>`;
      }).join("")}</table>`;
  }
  function quartersT(f) {
    const qs = (f.quarters || []).slice(-12).reverse();
    if (!qs.length) return "";
    const num = (v) => (!ok(v) ? "—" : money(v));
    return `<div class="isec">FUNDAMENTALS · TRAILING TWELVE MONTHS</div><div class="mv-qw"><table class="mv-q num"><tr><th>QTR END</th><th class="r">REVENUE</th><th class="r">Y/Y</th><th class="r">EPS</th><th class="r">Y/Y</th><th class="r">OP MGN</th><th class="r">FCF</th><th class="r">NET DEBT</th><th class="r">SHARES</th></tr>
      ${qs.map((q) => `<tr title="Known (filed) ${esc(day(q.known))}"><td>${esc(qLabel(q.end))}</td><td class="r">${num(q.revenueTtm)}</td><td class="r ${cls(q.revYoY)}">${pct(q.revYoY)}</td><td class="r">${ok(q.epsTtm) ? q.epsTtm.toFixed(2) : "—"}</td><td class="r ${cls(q.epsYoY)}">${pct(q.epsYoY)}</td><td class="r">${ok(q.opMarginTtm) ? `${(q.opMarginTtm * 100).toFixed(1)}%` : "—"}</td><td class="r ${q.fcfTtm < 0 ? "dn" : ""}">${num(q.fcfTtm)}</td><td class="r">${num(q.netDebt)}</td><td class="r">${ok(q.shares) ? `${(q.shares / 1e6).toFixed(0)}M` : "—"}</td></tr>`).join("")}</table></div>
      <p class="mv-note">Each quarter counts from the day it was filed with the SEC (hover for the date), not the earnings release.</p>`;
  }
  function peersT(f) {
    const ps = (f.peers || []).filter((p) => p.sym !== f.sym);
    if (!ps.length) return "";
    return `<div class="isec">PEERS · ${esc(f.peerGroup || f.sub || f.sector || "")} · ${esc(M().short)}, 1Y PERCENTILE</div><div class="mv-peers">${ps.map((p) => `<button type="button" class="mv-peer" data-peer="${esc(p.sym)}" title="${esc(p.name || "")}: open it here (double-click for the Company page)"><b>${esc(p.sym)}</b><span>${esc(p.name || "")}</span><em>${mult(p.value)}</em><span class="mv-pc">${pbar(p.pctile)}</span></button>`).join("")}</div>`;
  }
  // ----- Why might it be cheap? -----
  const LV = { red: "Serious", amber: "Worth knowing", green: "Reassuring", info: "Context" };
  function ctxSection(sym) {
    const e = P.ctx[sym];
    const head = `<div class="mv-why-h"><h3>Why might it be cheap?</h3><span>filings · insiders · analysts · news, last 90–180 days</span></div>`;
    if (!e || e.loading) return `<section class="mv-why">${head}<div class="mv-ctxload" role="status"><i class="mv-spin"></i>Checking SEC filings, insider trades, analyst estimates and news for ${esc(sym)}…</div>${window.WireUI.skeleton("detail")}</section>`;
    if (e.err) return `<section class="mv-why">${head}${window.WireUI.error(e.err, 'data-act="rectx"')}</section>`;
    const c = e.data || {};
    const v = c.verdict || {};
    const verdictHtml = `<div class="mv-vd ${v.explained ? "exp" : "unexp"}"><span class="mv-vt">${v.growth ? "EARNINGS-DRIVEN" : v.explained ? "LIKELY EXPLAINED" : "NO OBVIOUS PUBLIC REASON FOUND"}</span>
      <p>${esc(v.text || (v.explained ? "Public information points to a reason for the low." : "No obvious public reason found in filings, analysts, insiders or news: worth a closer look."))}</p>
      ${v.reasons?.length ? `<div class="mv-rs">${v.reasons.map((r) => `<span>${esc(r)}</span>`).join("")}</div>` : ""}<em>Heuristic summary, not advice.</em></div>`;
    const flags = c.flags || [];
    const groups = [...FLAG_GROUPS, ...new Set(flags.map((f) => f.group).filter((g) => !FLAG_GROUPS.includes(g)))];
    const order = { red: 0, amber: 1, green: 2, info: 3 };
    const flagsHtml = flags.length ? `<div class="mv-flags">${groups.map((g) => {
      const fs = flags.filter((f) => (f.group || "Other") === g).sort((a, b) => (order[a.level] ?? 4) - (order[b.level] ?? 4));
      if (!fs.length) return "";
      return `<div class="mv-fg"><div class="mv-fgh">${esc(g.toUpperCase())}<span>${["red", "amber", "green"].map((l) => { const n = fs.filter((f) => f.level === l).length; return n ? `<i class="mv-dot ${l}"></i>${n}` : ""; }).join(" ")}</span></div>
        ${fs.map((f) => `<${f.link ? `button type="button" data-url="${esc(f.link)}"` : "div"} class="mv-flag ${esc(f.level || "info")}" title="${esc(LV[f.level] || "")}${f.link ? " · opens in your browser" : ""}"><i class="mv-dot ${esc(f.level || "info")}"></i><span>${esc(f.text)}</span>${f.link ? "<em>↗</em>" : ""}</${f.link ? "button" : "div"}>`).join("")}</div>`;
    }).join("")}</div>` : `<p class="dim mv-none">No flags raised.</p>`;

    const fil = c.filings || [];
    const filingsHtml = `<div class="isec">SEC FILINGS · LAST 180 DAYS</div>${fil.length ? `<div class="mv-fil">${fil.map((x) => `<button type="button" class="mv-fr" ${x.url ? `data-url="${esc(x.url)}"` : "disabled"}><span class="num">${esc(shortDay(x.date))}</span><b>${esc(x.form)}</b><span class="mv-its">${(x.items || []).map((it) => `<i class="mv-it ${esc(it.level || "info")}" title="Item ${esc(it.code)}">${esc(it.label || it.code)}</i>`).join("") || (/^NT /.test(x.form) ? `<i class="mv-it red">Late filing notice</i>` : /13D/.test(x.form) ? `<i class="mv-it amber">Activist stake</i>` : "")}</span>${x.url ? "<em>↗</em>" : ""}</button>`).join("")}</div>` : `<p class="dim mv-none">No 8-K, 10-Q, 10-K, late-filing or 13D filings in the last 180 days.</p>`}`;

    const ins = c.insiders;
    const insHtml = `<div class="isec">INSIDERS${ins?.days ? ` · LAST ${ins.days} DAYS` : ""}</div>${ins ? `<dl class="kv mv-kvs">
      <dt>BOUGHT</dt><dd><b class="${ins.buys ? "up" : ""}">${money(ins.buyValue)}</b> <span class="dim">${plural(ins.buys || 0, "purchase")} by ${plural(ins.buyers || 0, "insider")}</span></dd>
      <dt>SOLD</dt><dd><b class="${ins.sells ? "dn" : ""}">${money(ins.sellValue)}</b> <span class="dim">${plural(ins.sells || 0, "sale")} by ${plural(ins.sellers || 0, "insider")}${ins.planSells ? `, ${ins.planSells} under a 10b5-1 plan` : ""}</span></dd></dl>
      <p class="mv-note">Open-market trades on Form 4. Buying at a low is a vote of confidence; planned sales say little.</p>` : `<p class="dim mv-none">${c.errors?.insiders ? esc(c.errors.insiders) : "No insider data."}</p>`}`;

    const an = c.analysts;
    let anHtml = `<div class="isec">ANALYSTS</div>`;
    if (!an) anHtml += `<p class="dim mv-none">${c.errors?.analysts ? esc(c.errors.analysts) : "No analyst coverage found."}</p>`;
    else {
      const tot = (an.buy || 0) + (an.hold || 0) + (an.sell || 0);
      anHtml += `<div class="mv-an">
        <div class="mv-tgt"><span>TARGET</span><b>${ok(an.target) ? `$${an.target.toFixed(2)}` : "—"}</b><em class="${cls(an.upside)}">${ok(an.upside) ? `${pct(an.upside)} upside` : ""}</em>${ok(an.targetLow) && ok(an.targetHigh) ? `<small>range $${an.targetLow.toFixed(0)}–$${an.targetHigh.toFixed(0)}</small>` : ""}</div>
        <div class="mv-tgt"><span>FORWARD P/E</span><b>${mult(an.forwardPe)}</b>${ok(an.nextFyEps) ? `<small>next FY EPS $${an.nextFyEps.toFixed(2)}</small>` : ""}</div>
        <div class="mv-tgt"><span>REVISIONS, 4 WK</span><b><span class="up">▲${an.revisions?.up ?? 0}</span> <span class="dn">▼${an.revisions?.down ?? 0}</span></b><small>estimates raised / cut</small></div></div>
        ${tot ? `<div class="mv-rbar" title="${an.buy || 0} buy · ${an.hold || 0} hold · ${an.sell || 0} sell"><i class="mv-rt-buy" style="flex:${an.buy || 0}"></i><i class="mv-rt-hold" style="flex:${an.hold || 0}"></i><i class="mv-rt-sell" style="flex:${an.sell || 0}"></i></div>
          <div class="mv-rlg"><span><i class="mv-sw2 mv-rt-buy"></i>${an.buy || 0} buy</span><span><i class="mv-sw2 mv-rt-hold"></i>${an.hold || 0} hold</span><span><i class="mv-sw2 mv-rt-sell"></i>${an.sell || 0} sell</span>${an.ratingTrend?.length > 1 ? `<span class="mv-ml"><i class="mv-sw3"></i>target</span>` : ""}</div>` : ""}
        ${an.ratingTrend?.length > 1 ? `<div class="mv-chart">${CH.ratings({ W: innerW(pane), H: 110, trend: an.ratingTrend })}</div>` : ""}
        ${an.surprises?.length ? `<table class="mv-q num mv-sp"><tr><th>QUARTER</th><th>REPORTED</th><th class="r">EPS</th><th class="r">EXPECTED</th><th class="r">SURPRISE</th></tr>${an.surprises.map((s) => `<tr><td>${esc(s.quarter || "")}</td><td class="dim">${esc(shortDay(s.date))}</td><td class="r">${ok(s.eps) ? s.eps.toFixed(2) : "—"}</td><td class="r dim">${ok(s.consensus) ? s.consensus.toFixed(2) : "—"}</td><td class="r ${cls(s.surprisePct)}">${ok(s.surprisePct) ? `${sign(s.surprisePct)}${Math.abs(s.surprisePct).toFixed(1)}%` : "—"}</td></tr>`).join("")}</table>` : ""}`;
    }

    const news = c.news || [];
    const newsHtml = `<div class="isec">NEWS · LAST 90 DAYS</div>${news.length ? `<div class="mv-news">${news.map((n) => `<button type="button" class="mv-nw" ${n.link ? `data-url="${esc(n.link)}"` : "disabled"}><b>${esc(n.title)}</b><span><em>${esc(n.source || "")}</em> · ${esc(shortDay(n.date))}${(n.themes || []).map((t) => `<i class="mv-th${/upgrade|beat/i.test(t) ? " good" : ""}">${esc(t)}</i>`).join("")}</span></button>`).join("")}</div>` : `<p class="dim mv-none">No recent headlines found.</p>`}`;

    const errs = Object.entries(c.errors || {}).filter(([k]) => !(k === "insiders" && !ins) && !(k === "analysts" && !an));
    const errHtml = errs.length ? `<p class="mv-errs">Couldn't load: ${errs.map(([k, m]) => `<b>${esc(k)}</b> (${esc(m)})`).join(", ")}. <button type="button" class="mv-link" data-act="rectx">Try again</button></p>` : "";
    return `<section class="mv-why">${head}${verdictHtml}${flagsHtml}${errHtml}${filingsHtml}${insHtml}${anHtml}${newsHtml}</section>`;
  }
  function overview() {
    const sc = P.scan, mt = M();
    const n = sc?.rows?.length || 0, at = (sc?.rows || []).filter((r) => r.atLow);
    const ss = (sc?.sectors || []).filter((s) => s.atLow).sort((a, b) => b.atLow / b.n - a.atLow / a.n).slice(0, 6);
    if (P.view === "bt") {
      return `<div class="dhead"><span class="code">VAL</span><span class="nm">BACKTEST · HOW IT WORKS</span></div>
        <div class="mv-ov"><p>At each month-end since the data starts, every S&amp;P 500 firm with enough history is marked <b>at its ${WIN_WORD[P.window]} ${esc(mt.short)} low</b> or not, using only what had been filed with the SEC by then. Each firm's total return over the next 1, 3, 6 and 12 months is compared with the equal-weight average of all firms with a valid value that date (its <b>excess return</b>).</p>
        <p>The cards average those excess returns for firms at a low and for the rest. The <b>t-stat</b> tests whether the monthly average is distinguishable from zero, with Newey-West errors because overlapping horizons repeat the same months. Roughly, |t| ≥ 2 is significant; below that, the result is noise.</p>
        <p>The quintiles rank every firm by where today's multiple sits in its own window range, so you can see if cheaper is better along the whole scale, not just at the very low.</p>
        <p>Splits ask which lows worked: de-ratings or lows reached because earnings grew, sector-wide or firm-specific, rising or falling fundamentals.</p>
        <p class="dim">Change the multiple, window or tolerance above and the test reruns. Not investment advice.</p></div>`;
    }
    return `<div class="dhead"><span class="code">VAL</span><span class="nm">VALUATION LOWS</span></div>
      <div class="mv-ov"><div class="mv-big2"><b>${at.length}</b><span>of ${n} S&amp;P 500 firms are at their ${WIN_WORD[P.window]} ${esc(mt.short)} low${P.tol ? ` (within ${pct(P.tol, 0)})` : ""}</span></div>
      ${ss.length ? `<div class="isec">MOST AT LOWS, BY SECTOR</div>${ss.map((s) => `<button type="button" class="mv-ovs" data-sector="${esc(s.sector)}"><span>${esc(s.sector)}</span><span class="mv-pb"><i style="width:${((s.atLow / s.n) * 100).toFixed(0)}%" class="${s.atLow / s.n >= 0.3 ? "lo" : ""}"></i></span><b>${s.atLow}/${s.n}</b></button>`).join("")}` : ""}
      <div class="isec">HOW TO READ IT</div>
      <p>A firm is <b>at a low</b> when today's multiple is the lowest of the window (or within the tolerance). The six badges show every window at once, so a firm lit across 1Y, 5Y and MAX is cheaper than it has been in years.</p>
      <p>Cheap can be deserved. Pick a firm to see what moved the multiple (price or fundamentals), every other multiple, its peers, and <b>Why might it be cheap?</b>: recent 8-Ks, insider trades, analyst moves and headlines.</p>
      <p>Press <b>B</b> for the backtest: has buying at such lows beaten the market?</p></div>`;
  }
  let detailSig = "";
  function renderDetail(force) {
    if (!P.active) return;
    if (window.WireInstrument?.isOpen()) return; // the chart owns the pane until it closes
    let html;
    const sym = P.sel;
    if (P.view === "bt" || !sym) html = overview();
    else {
      const e = P.firm[`${sym}|${P.metric}`], r = rowOf(sym);
      const name = e?.data?.name || r?.name || "";
      const actions = `<div class="openrow mv-acts"><button type="button" class="open" data-act="company">COMPANY PAGE <span>›</span></button><button type="button" class="mv-btn" data-act="chart">CHART</button><button type="button" class="mv-btn" data-act="watch">+ WATCHLIST</button>${window.TkRif?.button(sym, "mv-btn") || ""}</div>`;
      if (!e || e.loading) html = `<div class="dhead"><span class="code">${esc(sym)}</span><span class="nm">${esc(name)}</span></div>${window.WireUI.skeleton("chart")}`;
      else if (e.err) html = `<div class="dhead"><span class="code">${esc(sym)}</span><span class="nm">${esc(name)}</span></div>${window.WireUI.error(e.err, 'data-act="refirm"')}${actions}`;
      else {
        const f = e.data, w = f.windows?.[P.window] || {}, W = innerW(pane);
        const fin = M().evBased && f.sector === "Financials";
        const last = (() => { for (let i = (f.value || []).length - 1; i >= 0; i--) if (f.value[i] != null) return f.value[i]; return null; })();
        const lows = Object.fromEntries(WINDOWS.map((x) => [x, f.windows?.[x]?.atLow ?? null]));
        const pc = p01(w.pctile);
        html = `<div class="dhead"><span class="code">${esc(f.sym)}</span><span class="nm">${esc(f.name || name)}</span><span class="dt">${esc(sectorShort(f.sector))}${f.sub ? ` · ${esc(f.sub)}` : ""}</span></div>
          <div class="mv-hero"><div><span class="mv-hl">${esc(M().short)}</span><b class="num">${fin ? "n/a" : mult(last)}</b></div>
            <div class="mv-hs">${fin ? `<span class="dim">EV multiples are not meaningful for financials (debt is part of operations).</span>` : `<span>${w.atLow ? `<b class="mv-at">AT ${esc(P.window)} LOW</b>` : pc != null ? `<b>${Math.round(pc * 100)}th</b> percentile of ${esc(P.window)}` : ""}</span>
              <span class="dim">${esc(P.window)} range ${mult(w.low)} – ${mult(w.high)} · median ${mult(w.median)}${w.lowDate ? ` · low set ${esc(shortDay(w.lowDate))}` : ""}</span>`}
              ${badges(lows, P.window)}</div></div>
          <dl class="kv mv-kvs"><dt>MKT CAP</dt><dd>${money(f.cap)}</dd>${f.added ? `<dt>IN S&amp;P SINCE</dt><dd>${esc(day(f.added))}</dd>` : ""}</dl>
          ${actions}
          ${fin ? "" : hist(f, W)}
          ${fin ? "" : decomp(w)}
          ${allMetricsT(f)}${quartersT(f)}${peersT(f)}
          ${ctxSection(f.sym)}`;
      }
    }
    if (!force && html === detailSig) return;
    detailSig = html;
    const top = pane.scrollTop;
    pane.innerHTML = `<div class="mv-d">${html}</div>`;
    pane.scrollTop = top;
    P.lastPW = pane.clientWidth;
  }

  // ---------- actions ----------
  function setMetric(id) { if (id === P.metric) return; P.metric = id; P.range = null; save(); reload(); }
  function setWindow(w) { if (w === P.window || !WINDOWS.includes(w)) return; P.window = w; P.range = null; save(); reload(); }
  function setTol(t) { if (t === P.tol) return; P.tol = t; save(); reload(); }
  function reload() { if (P.view === "bt") renderBt(); else loadScan(); if (P.sel && P.view === "scan") loadFirm(P.sel); }
  function setView(v) { P.view = v; save(); root.scrollTop = 0; if (v === "bt") renderBt(); else { loadScan(); if (P.sel) loadFirm(P.sel); } }
  function select(sym, scroll) {
    if (!sym) { P.sel = null; markSel(); renderDetail(); return; }
    P.sel = sym; markSel(scroll);
    pane.scrollTop = 0;
    loadFirm(sym);
  }
  function markSel(scroll) {
    root.querySelectorAll("tr.sel").forEach((x) => x.classList.remove("sel"));
    if (!P.sel) return;
    const tr = root.querySelector(`tr[data-sym="${CSS.escape(P.sel)}"]`);
    if (tr) { tr.classList.add("sel"); if (scroll) tr.scrollIntoView({ block: "nearest" }); }
  }
  function move(step) {
    if (P.view !== "scan") return;
    const list = rows();
    if (!list.length) return;
    const i = list.findIndex((r) => r.sym === P.sel);
    select(list[i < 0 ? (step > 0 ? 0 : list.length - 1) : clamp(i + step, 0, list.length - 1)].sym, true);
  }
  function refresh() { call("multiples:build", false).then(loadStatus, () => {}); }
  function cycleMetric(d) { const ids = metrics().map((m) => m.id), i = ids.indexOf(P.metric); setMetric(ids[(i + d + ids.length) % ids.length]); }
  function cycleTol() { setTol(TOLS[(TOLS.indexOf(P.tol) + 1) % TOLS.length]); }
  function setHorizon(h) { P.horizon = h; save(); renderBt(); }

  // ---------- events ----------
  document.addEventListener("tkrif", () => { render(); renderDetail(); });
  const at = (e, sel) => { const el = e.target?.closest?.(sel); return el && (root.contains(el) || pane.contains(el)) ? el : null; };
  async function common(e) {
    const u = at(e, "[data-url]"); if (u) { api?.open?.(u.dataset.url); return true; }
    const a = at(e, "[data-act]");
    if (a) {
      const act = a.dataset.act;
      if (act === "status") loadStatus();
      else if (act === "build") { P.buildAsked = true; call("multiples:build", false).then(loadStatus, (err) => { P.statusErr = err.message; render(); }); }
      else if (act === "refresh") refresh();
      else if (act === "rescan") { P.scanKey = ""; loadScan(); }
      else if (act === "rebt") loadBt(true);
      else if (act === "refirm" && P.sel) loadFirm(P.sel, true);
      else if (act === "rectx" && P.sel) loadCtx(P.sel, true);
      else if (act === "atlow") { P.atLowOnly = !P.atLowOnly; save(); render(); }
      else if (act === "company" && P.sel) window.WireCompanyPage?.open(P.sel);
      else if (act === "chart" && P.sel) window.WireApp?.openInstrument(P.sel);
      else if (act === "watch" && P.sel) {
        a.disabled = true; a.textContent = "ADDING…";
        const r = await api?.addWatch?.(P.sel).catch(() => null);
        a.textContent = r?.ok ? "ON WATCHLIST ✓" : r?.error || "COULDN'T ADD";
        if (!r?.ok) a.disabled = false;
      }
      return true;
    }
    const sec = at(e, "[data-sector]"); if (sec) { P.sector = P.sector === sec.dataset.sector ? "" : sec.dataset.sector; if (P.view !== "scan") P.view = "scan"; save(); render(); return true; }
    const mt = at(e, "[data-metric]"); if (mt) { setMetric(mt.dataset.metric); return true; }
    return false;
  }
  root.addEventListener("click", async (e) => {
    if (await common(e)) return;
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    const w = at(e, "[data-win]"); if (w) return setWindow(w.dataset.win);
    const t = at(e, "[data-tol]"); if (t) return setTol(+t.dataset.tol);
    const hz = at(e, "[data-hz]"); if (hz) return setHorizon(hz.dataset.hz);
    const th = at(e, "th[data-sort]");
    if (th) {
      const k = th.dataset.sort;
      if (P.sort === k) { if (P.desc === DESC_FIRST.has(k)) P.desc = !P.desc; else { P.sort = null; } } // first, flipped, then back to the default order
      else { P.sort = k; P.desc = DESC_FIRST.has(k); }
      save(); return render();
    }
    const tr = at(e, "tr[data-sym]"); if (tr) return select(tr.dataset.sym);
  });
  root.addEventListener("dblclick", (e) => { const tr = at(e, "tr[data-sym]"); if (tr) window.WireCompanyPage?.open(tr.dataset.sym); });
  root.addEventListener("change", (e) => { if (e.target.dataset?.k === "sector") { P.sector = e.target.value; save(); render(); } });
  pane.addEventListener("click", async (e) => {
    if (window.WireInstrument?.isOpen()) return; // the chart handles its own clicks
    if (await common(e)) return;
    const r = at(e, "[data-range]"); if (r) { P.range = r.dataset.range; return renderDetail(); }
    const pr = at(e, "[data-peer]"); if (pr) return select(pr.dataset.peer, true);
  });
  pane.addEventListener("dblclick", (e) => { const pr = at(e, "[data-peer]"); if (pr) window.WireCompanyPage?.open(pr.dataset.peer); });
  pane.addEventListener("mousemove", (e) => {
    const hit = at(e, "[data-hit='hist']"), g = P.geo;
    const cross = pane.querySelector(".mv-cross"), read = pane.querySelector("[data-r='hread']");
    const f = P.firm[`${P.sel}|${P.metric}`]?.data;
    if (!hit || !g || !f) { if (cross?.innerHTML) { cross.innerHTML = ""; if (read && f) read.textContent = `${day(f.dates[f.dates.length - 1])} · ${mult(f.value[f.value.length - 1])}`; } return; }
    const svg = hit.ownerSVGElement, b = svg.getBoundingClientRect(), sx = (svg.viewBox.baseVal.width || b.width) / b.width;
    const x = (e.clientX - b.left) * sx, i = clamp(Math.round(g.from + ((x - g.pl) / g.pw) * (g.n - 1)), g.from, g.to);
    cross.innerHTML = CH.historyCross(g, f.value, i);
    if (read) read.innerHTML = `${esc(day(f.dates[i]))} · <b>${mult(f.value[i])}</b>${f.price?.[i] != null ? ` · price $${f.price[i].toFixed(2)}` : ""}`;
  });
  pane.addEventListener("submit", onContact);
  root.addEventListener("submit", onContact);
  async function onContact(e) {
    if (e.target.id !== "mvcontact") return;
    e.preventDefault();
    const span = e.target.querySelector("span");
    span.textContent = "Saving…";
    const r = await api?.setSecContact?.(e.target.querySelector("input").value).catch((err) => ({ ok: false, error: err.message }));
    if (!r?.ok) { span.textContent = r?.error || "Couldn't save."; P.contactMsg = span.textContent; return; }
    P.contactMsg = "";
    P.buildAsked = true;
    await call("multiples:build", false).catch(() => {});
    loadStatus();
  }
  new ResizeObserver(() => {
    if (!P.active) return;
    if (Math.abs(root.clientWidth - P.lastW) > 24 && P.view === "bt") renderBt();
    if (Math.abs(pane.clientWidth - P.lastPW) > 24) renderDetail(true);
  }).observe(document.body);
  if (api?.page) api.page.on("multiples:update", onStatus);

  (window.WirePages ||= {}).multiples = {
    show() {
      P.active = true; detailSig = "";
      render();
      loadStatus().then(() => { if (P.view === "scan") loadScan(); if (P.sel && P.view === "scan") loadFirm(P.sel); });
    },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (/^[1-6]$/.test(k)) { e.preventDefault(); setWindow(WINDOWS[+k - 1]); }
      else if (k === "[" || k === "]") { e.preventDefault(); cycleMetric(k === "]" ? 1 : -1); }
      else if (k === "b" || k === "B") { e.preventDefault(); setView(P.view === "bt" ? "scan" : "bt"); }
      else if (k === "t" || k === "T") { e.preventDefault(); cycleTol(); }
      else if (k === "a" || k === "A") { if (P.view === "scan") { e.preventDefault(); P.atLowOnly = !P.atLowOnly; save(); render(); } }
      else if (k === "h" || k === "H") { if (P.view === "bt") { e.preventDefault(); setHorizon(HORIZONS[(HORIZONS.indexOf(P.horizon) + 1) % HORIZONS.length]); } }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "Enter") {
        if (at(e, "button,a,input,select")) return; // the page's own controls keep Enter
        if (P.sel && P.view === "scan") { e.preventDefault(); window.WireCompanyPage?.open(P.sel); }
      }
      else if (k === "Escape") {
        e.preventDefault();
        if (P.view === "bt") setView("scan");
        else if (P.sel) select(null);
        else if (P.sector) { P.sector = ""; save(); render(); }
      }
      else if (k === "r" || k === "R") refresh();
    },
    restore() { detailSig = ""; renderDetail(true); },
    detail: () => pane
  };
})();
