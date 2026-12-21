/* Tickerkite CREDIT page (CDS, ⌥R). Registers with app.js through window.WirePages.
   Two views, switched with B (or 1 / 2): CDS (5-year credit default swap levels from DTCC's public swap data, grouped
   by theme) and BONDS (ICE BofA option-adjusted spreads from FRED). src/credit.js downloads and answers on the
   "credit:*" channels: status / snapshot / history / stock / bonds / bondseries / reload, and pushes credit:update.
   Layout: a table per group on the left, the selected name on the right (level, changes, one-year range, history chart).
   Charts are SVG strings drawn here (lineChart) at the container's width, value axis on the right. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#credit"), pane = $("#creditdetail");
  if (!root || !pane) { console.warn("Credit page: #credit or #creditdetail is missing from index.html"); return; }

  const RANGES = { "3M": 92, "6M": 183, "1Y": 366, "2Y": 731, MAX: null };
  const CDS_RANGES = ["3M", "6M", "1Y", "MAX"], BOND_RANGES = ["3M", "1Y", "2Y", "MAX"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const COLORS = ["#4ea7e8", "#e8a33d", "#e06c6c", "#6fcf8a", "#b08cf0", "#e88ac0", "#5ec2c2", "#9aa6b6", "#d4c24c", "#c98a5a"];
  const ok = (v) => v != null && Number.isFinite(v);
  const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "—");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
  // CDS: one decimal below 1,000bp; bonds: whole basis points
  const lvC = (v) => (!ok(v) ? "—" : v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1));
  const chC = (v) => (!ok(v) ? "—" : `${sgn(v)}${Math.abs(v) >= 100 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1)}`);
  const lvB = (v) => (!ok(v) ? "—" : Math.round(v).toLocaleString("en-US"));
  const chB = (v) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : "+"}${Math.abs(Math.round(v))}`);
  const cc = (v) => (!ok(v) || v === 0 ? "" : v > 0 ? "wd" : "tt"); // wider red, tighter blue
  const pc = (v) => (ok(v) ? String(Math.round(v * 100)) : "—");
  const pdf = (v) => (ok(v) ? `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%` : "—");
  /** "GENERAL MOTORS COMPANY" → "General Motors Company"; short words (LLC, HCA, N.V.) stay as they are. */
  const nice = (s) => (!s || /[a-z]/.test(s) ? s : s.split(/\s+/).map((w) => (/^(OF|AND|THE)$/.test(w) ? w.toLowerCase() : w.replace(/[.,]/g, "").length <= 3 ? w : w[0] + w.slice(1).toLowerCase())).join(" "));

  const IX_DESC = {
    IG: "CDX North America investment grade: 125 equally weighted US and Canadian companies, rated BBB− or better.",
    HY: "CDX North America high yield: 100 sub-investment-grade companies. Trades as a price; shown here as a spread."
  };
  const BMETA = {
    BAMLC0A0CM: ["IG", "US investment grade", "Every US-dollar investment-grade corporate bond in the ICE BofA index."],
    BAMLC0A1CAAA: ["AAA", "AAA rated", "The highest-rated slice of US investment-grade corporates."],
    BAMLC0A2CAA: ["AA", "AA rated", "AA-rated US corporate bonds."],
    BAMLC0A3CA: ["A", "A rated", "Single-A US corporate bonds."],
    BAMLC0A4CBBB: ["BBB", "BBB rated", "The lowest investment-grade rung, one step above high yield."],
    BAMLH0A0HYM2: ["HY", "US high yield", "Every US-dollar sub-investment-grade corporate bond in the ICE BofA index."],
    BAMLH0A1HYBB: ["BB", "BB rated", "The highest-rated slice of high yield."],
    BAMLH0A2HYB: ["B", "Single-B rated", "Single-B high-yield bonds."],
    BAMLH0A3HYC: ["CCC", "CCC and lower", "The most distressed rated bonds: CCC and below."],
    BAMLEMCBPIOAS: ["EM", "EM corporates", "US-dollar bonds of emerging-market companies."]
  };
  const GAPS = [["BBB over IG", "BAMLC0A4CBBB", "BAMLC0A0CM"], ["HY over BBB", "BAMLH0A0HYM2", "BAMLC0A4CBBB"], ["CCC over B", "BAMLH0A3HYC", "BAMLH0A2HYB"]];
  const B_GRP = { IG: "INVESTMENT GRADE", HY: "HIGH YIELD", EM: "EMERGING MARKETS" };

  // ---------- state ----------
  const P = {
    active: false, view: "cds", sel: "IG", range: "1Y", brange: "MAX", bdrange: "1Y", full: false,
    bsel: ["BAMLC0A0CM", "BAMLC0A4CBBB", "BAMLH0A0HYM2"], bcur: "BAMLH0A0HYM2",
    status: null, snap: null, snapErr: null, bonds: null, bondsErr: null, bondsBusy: false,
    hist: {}, stock: {}, bser: {}, rec: null, geos: {}, lastSnapAt: 0, lastW: 0
  };
  try {
    const s = JSON.parse(localStorage.getItem("wire.credit") || "{}");
    if (s.view === "bonds") P.view = "bonds";
    if (CDS_RANGES.includes(s.range)) P.range = s.range;
    if (BOND_RANGES.includes(s.brange)) P.brange = s.brange;
    if (BOND_RANGES.includes(s.bdrange)) P.bdrange = s.bdrange;
    if (typeof s.sel === "string") P.sel = s.sel;
    if (Array.isArray(s.bsel) && s.bsel.length) P.bsel = s.bsel.filter((x) => BMETA[x]).slice(0, 6);
    if (!P.bsel.length) P.bsel = ["BAMLC0A0CM", "BAMLH0A0HYM2"];
    if (BMETA[s.bcur]) P.bcur = s.bcur;
  } catch {}
  const save = () => { try { localStorage.setItem("wire.credit", JSON.stringify({ view: P.view, range: P.range, brange: P.brange, bdrange: P.bdrange, sel: P.sel, bsel: P.bsel, bcur: P.bcur })); } catch {} };

  const items = () => (P.snap?.groups || []).flatMap((g) => g.items.map((i) => ({ ...i, gtitle: g.title, gid: g.id })));
  const itemOf = (id) => items().find((i) => i.id === id);
  const codeOf = (it) => (/^[A-Z]{1,5}$/.test(it.id) ? it.id : "");
  const brow = (id) => P.bonds?.rows.find((r) => r.id === id);
  /** the latest date any name has a level for (the newest file can be today's, still nearly empty) */
  const asOf = () => items().reduce((m, i) => (i.stats && i.stats.lastDate > m ? i.stats.lastDate : m), "");

  // ---------- data ----------
  async function loadSnap() {
    try {
      const r = await call("credit:snapshot");
      P.snapErr = r?.error || null; P.status = r?.status || P.status; P.lastSnapAt = Date.now();
      if (r?.ready) {
        P.snap = r;
        if (!itemOf(P.sel)?.stats) { const f = items().find((i) => i.stats); if (f) P.sel = f.id; }
      }
    } catch (e) { P.snapErr = e.message || String(e); }
    chrome();
    if (P.active) { render(); loadHist(P.sel); }
  }
  async function loadHist(id) {
    if (!id || P.view !== "cds") return;
    const st = itemOf(id)?.stats;
    if (!st) return;
    const key = `${id}|${st.lastDate}`;
    if (!P.hist[id] || P.hist[id].key !== key) {
      try { const r = await call("credit:history", id); P.hist[id] = { key, points: r.points || [] }; } catch { P.hist[id] = { key, points: [] }; }
      if (P.sel === id && P.active) renderDetail();
    }
    const it = itemOf(id), tk = it?.gid === "ix" ? "" : it?.ticker;
    if (tk && !P.stock[tk]) {
      P.stock[tk] = { loading: true };
      try { const r = await call("credit:stock", tk); P.stock[tk] = r.error ? { err: r.error } : { points: r.points || [] }; } catch (e) { P.stock[tk] = { err: e.message || String(e) }; }
      if (P.sel === id && P.active) renderDetail();
    }
  }
  async function loadBonds(force) {
    if (P.bondsBusy) return;
    P.bondsBusy = true; P.bondsErr = null;
    if (P.active && P.view === "bonds") render();
    try {
      const r = await call("credit:bonds", !!force);
      if (r?.error || !r?.rows?.some((x) => x.stats)) P.bondsErr = r?.error || "FRED did not answer.";
      else P.bonds = r;
      if (P.bonds && !P.rec) { try { P.rec = recSpans(await call("graphs:recessions")); } catch { P.rec = []; } }
      if (force) P.bser = {};
      for (const id of Object.keys(BMETA)) if (!P.bser[id]) { try { P.bser[id] = (await call("credit:bondseries", id)).points || []; } catch {} }
    } catch (e) { P.bondsErr = e.message || String(e); }
    P.bondsBusy = false;
    chrome();
    if (P.active && P.view === "bonds") render();
  }
  function recSpans(pts) {
    const out = []; let s = null;
    (pts || []).forEach(([t, v], i) => {
      const d = new Date(t).toISOString().slice(0, 10);
      if (v >= 1 && s == null) s = d;
      if (v < 1 && s != null) { out.push([s, d]); s = null; }
      if (i === pts.length - 1 && s != null) out.push([s, addDays(d, 31)]);
    });
    return out;
  }
  function onStatus(st) {
    if (!st) return;
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    if (was?.building && !st.building) { loadSnap(); return; }
    // while the backfill runs, the table is re-read every few seconds so it fills in
    if (st.building && st.hasData && Date.now() - P.lastSnapAt > 5000 && P.view === "cds") loadSnap();
    else if (P.view === "cds") updateProgress();
  }
  function chrome() {
    const st = P.status, wc = window.WireChrome;
    if (!wc) return;
    if (P.view === "bonds") wc.pulled("credit", P.bonds?.at || null);
    else wc.pulled("credit", st?.building && st.total > 1 ? `BACKFILLING ${st.done}/${st.total}` : st?.builtAt || null);
    const ig = itemOf("IG")?.stats, hy = itemOf("HY")?.stats;
    const lv = ig && hy ? `IG ${lvC(ig.last)} · HY ${lvC(hy.last)}` : "";
    const warn = P.view === "cds" && (P.snapErr || (st?.failed && !st.building)) ? "SOME DATA MISSING" : "";
    wc.status("credit", [lv, warn].filter(Boolean).join(" · "));
  }

  // ---------- chart ----------
  /** o: { w, h, from, to, series: [{ pts: [[iso, v]], color, axis: 0|1, w, label, fmt }], spans, label, key }.
   *  Axis 0 is labelled on the right, axis 1 (if any) on the left. Returns the SVG string; its geometry goes to P.geos[key]. */
  function lineChart(o) {
    const two = o.series.some((s) => s.axis === 1);
    const W = o.w, H = o.h, pl = two ? 46 : 8, pr = 48, pt = 8, pb = 20, pw = W - pl - pr, ph = H - pt - pb;
    const x0 = dayMs(o.from), x1 = dayMs(o.to), X = (iso) => pl + ((dayMs(iso) - x0) / Math.max(1, x1 - x0)) * pw;
    const inWin = (s) => s.pts.filter(([d]) => d >= o.from && d <= o.to);
    const ext = [0, 1].map((ax) => {
      const v = o.series.filter((s) => (s.axis || 0) === ax).flatMap((s) => inWin(s).map((p) => p[1]));
      if (!v.length) return null;
      let lo = Math.min(...v), hi = Math.max(...v);
      if (lo === hi) { lo -= 1; hi += 1; }
      const pad = (hi - lo) * 0.06;
      return [lo - pad, hi + pad];
    });
    const Y = (ax, v) => { const e = ext[ax]; return pt + (1 - (v - e[0]) / (e[1] - e[0])) * ph; };
    let g = "";
    for (const [a, b] of o.spans || []) {
      const xa = Math.max(pl, X(a < o.from ? o.from : a)), xb = Math.min(pl + pw, X(b > o.to ? o.to : b));
      if (b >= o.from && a <= o.to && xb > xa) g += `<rect x="${xa.toFixed(1)}" y="${pt}" width="${(xb - xa).toFixed(1)}" height="${ph}" class="cr-rec"/>`;
    }
    const fmtAx = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : Math.abs(v) >= 20 ? v.toFixed(0) : v.toFixed(1));
    if (ext[0]) {
      const [lo, hi] = ext[0], step = niceStep((hi - lo) / 4);
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(0, v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl + pw + 6}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${fmtAx(v)}</text>`; }
    }
    if (ext[1]) {
      const [lo, hi] = ext[1], step = niceStep((hi - lo) / 4);
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<text x="${pl - 6}" y="${(Y(1, v) + 3).toFixed(1)}" text-anchor="end" class="cr-ax alt">${fmtAx(v)}</text>`;
    }
    // x labels: months for short windows, years for long ones
    const span = (x1 - x0) / 864e5;
    if (span > 1500) {
      const y0 = new Date(x0).getUTCFullYear() + 1, y1 = new Date(x1).getUTCFullYear(), every = Math.max(1, Math.ceil((y1 - y0 + 1) / 6));
      for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) { const x = X(`${y}-01-01`).toFixed(1); g += `<text x="${x}" y="${H - 5}" text-anchor="middle" class="cr-ax">${y}</text>`; }
    } else {
      const every = span > 500 ? 4 : span > 200 ? 2 : 1;
      for (let d = new Date(Date.UTC(new Date(x0).getUTCFullYear(), new Date(x0).getUTCMonth() + 1, 1)); d.getTime() < x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        if (d.getUTCMonth() % every !== 0) continue;
        const iso = d.toISOString().slice(0, 10), x = X(iso).toFixed(1);
        g += `<text x="${x}" y="${H - 5}" text-anchor="middle" class="cr-ax">${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}</text>`;
      }
    }
    for (const s of o.series) {
      const ax = s.axis || 0, p = inWin(s);
      if (!ext[ax] || p.length < 2) continue;
      g += `<path d="${p.map(([dd, v], i) => `${i ? "L" : "M"}${X(dd).toFixed(1)},${Y(ax, v).toFixed(1)}`).join("")}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.4}" stroke-linejoin="round"${s.op ? ` opacity="${s.op}"` : ""}/>`;
    }
    // the last value of the main series, tagged on the axis
    const main = o.series.find((s) => (s.axis || 0) === 0 && inWin(s).length);
    if (main && ext[0]) {
      const lp = inWin(main).at(-1), y = Y(0, lp[1]);
      g += `<rect x="${pl + pw + 1}" y="${(y - 7).toFixed(1)}" width="${pr - 2}" height="14" fill="${main.color}" rx="1"/><text x="${pl + pw + 5}" y="${(y + 3.5).toFixed(1)}" class="cr-tag">${(main.fmt || fmtAx)(lp[1])}</text>`;
    }
    P.geos[o.key] = { pl, pw, pt, ph, x0, x1, W, series: o.series };
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="cr-svg" role="img" aria-label="${esc(o.label || "chart")}">${g}<g class="cr-cross"></g><rect data-hit="${esc(o.key)}" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(240, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  const valAt = (pts, iso) => { let lo = 0, hi = pts.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= iso) { ans = pts[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  const fromOf = (range, last, first) => (RANGES[range] == null ? first : addDays(last, -RANGES[range]));
  const seg = (list, cur, attr) => `<span class="cr-seg">${list.map((k) => `<button type="button" ${attr}="${k}" aria-pressed="${cur === k}">${k}</button>`).join("")}</span>`;
  const expandBtn = () => `<button type="button" class="cr-btn" data-act="full" aria-pressed="${P.full}" title="Expand the chart (C)">${P.full ? "COLLAPSE" : "EXPAND"}</button>`;

  // ---------- bar and footer ----------
  function progress() {
    const st = P.status;
    if (P.view === "bonds") return P.bondsBusy ? `<span class="cr-spin"></span><span>Loading spreads from FRED…</span>` : "";
    if (st?.building && st.total > 1) return `<span class="cr-spin"></span><span>Backfilling CDS history: ${st.done} of ${st.total} days</span><span class="cr-pbar"><i style="width:${Math.round((st.done / st.total) * 100)}%"></i></span>`;
    if (st?.building) return `<span class="cr-spin"></span><span>Refreshing the latest files…</span>`;
    return st && st.failed ? `<span class="cr-warn">${st.failed} file${st.failed === 1 ? "" : "s"} failed (${esc(st.error || "network")})</span><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button>` : "";
  }
  function updateProgress() { const el = root.querySelector(".cr-prog"); if (el) el.innerHTML = progress(); }
  function bar() {
    const wc = window.WireChrome;
    wc?.title?.("credit", P.view === "cds" ? "CREDIT DEFAULT SWAPS, 5Y" : "CORPORATE BOND SPREADS, ICE BOFA OAS");
    wc?.tools?.("credit", `<button type="button" role="tab" data-view="cds" aria-selected="${P.view === "cds"}">CDS</button><button type="button" role="tab" data-view="bonds" aria-selected="${P.view === "bonds"}">BONDS</button>`);
    return `<div class="cr-bar">${`<span class="cr-prog">${progress()}</span>`}</div>`;
  }
  function foot() {
    const thr = P.view === "cds" ? (asOf() ? `THROUGH ${dShort(asOf()).toUpperCase()} · DTCC END OF DAY` : "DTCC PUBLIC SWAP DATA")
      : (P.bonds ? `THROUGH ${dShort(P.bonds.rows.find((r) => r.stats)?.stats.lastDate).toUpperCase()} · ICE CLOSE` : "ICE BOFA VIA FRED");
    const right = P.view === "cds" ? "DTCC PUBLIC SWAP DATA · SEC AND CFTC FILES" : "ICE BOFA VIA FRED";
    return `<div class="cr-foot"><span>${thr}</span><span>${right}</span></div>`;
  }

  // ---------- CDS view ----------
  function badges(st) {
    let b = "";
    if (st.conv) b += `<span class="cr-bd" title="The latest level is backed out of upfront fees, not a quoted spread">MODELED</span>`;
    if (st.thin) b += `<span class="cr-bd" title="Trades on fewer than 10 of the last 30 days' sessions">THIN</span>`;
    if (st.stale) b += `<span class="cr-bd bad" title="No trade in the last 5 sessions">STALE</span>`;
    return b;
  }
  const COLS = `<colgroup><col class="c-cd"><col><col class="c-lv"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-p"></colgroup>`;
  const cdsHead = () => `${COLS}<thead><tr><th class="cd">NAME</th><th></th><th class="n">5Y BP</th><th class="n">1D</th><th class="n">1W</th><th class="n">1M</th><th class="n">YTD</th><th class="n">1Y</th><th class="n" title="Share of the past year's days at or below today's level">1Y %ILE</th></tr></thead>`;
  function cdsTables() {
    let out = "";
    for (const grp of P.snap.groups) {
      let rows = "";
      for (const it of grp.items) {
        const st = it.stats, code = codeOf(it), nm = nice(it.name);
        if (!st) { rows += `<tr class="cr-na"><td class="cd">${esc(code)}</td><td class="nm">${esc(nm)}</td><td colspan="7" class="dim">no 5-year trades yet</td></tr>`; continue; }
        const c = st.chg;
        rows += `<tr data-id="${esc(it.id)}"${it.id === P.sel ? ' class="sel"' : ""}><td class="cd">${esc(code)}</td><td class="nm"><span class="nmt">${esc(nm)}</span>${badges(st)}</td>`
          + `<td class="n lv" title="${esc(dLong(st.lastDate))}">${lvC(st.last)}${st.lastDate !== asOf() ? `<em>${esc(dShort(st.lastDate))}</em>` : ""}</td>`
          + ["1D", "1W", "1M", "YTD", "1Y"].map((k) => `<td class="n ${cc(c[k])}">${chC(c[k])}</td>`).join("")
          + `<td class="n">${pc(st.pctile)}</td></tr>`;
      }
      out += `<section class="cr-grp"><h3>${esc(grp.title)}</h3><table class="cr-tab">${cdsHead()}<tbody>${rows}</tbody></table></section>`;
    }
    return out;
  }
  const skeleton = (n) => `<table class="cr-tab">${cdsHead()}<tbody>${Array.from({ length: n }, () => `<tr class="cr-sk"><td colspan="9"><i></i></td></tr>`).join("")}</tbody></table>`;
  function renderCds() {
    if (!P.snap) {
      if (P.snapErr || (P.status && !P.status.building && P.status.started && !P.status.hasData)) {
        return `<div class="cr-empty"><p>Couldn't load credit data${P.snapErr ? ": " + esc(P.snapErr) : ""}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      }
      return `<section class="cr-grp"><h3>LOADING</h3>${skeleton(12)}</section><p class="cr-note">The first visit downloads about two years of daily DTCC files in the background (a few minutes), newest first, so the table fills as it goes.</p>`;
    }
    const full = P.full ? `<div class="cr-chart big" id="crFull"></div>` : "";
    return `${full}${cdsTables()}<p class="cr-note">Levels are the median of each day's 5-year trades reported to DTCC (new trades at the standard maturity, outliers dropped). MODELED: backed out of upfront fees with a flat-hazard credit triangle (recovery 40%, rate 4%); the side of the coupon is the one that best fits the name's quoted trades over its whole history, and a lone trade far from its neighbors is dropped. THIN: trades on fewer than 10 of the last 30 days' sessions. STALE: no trade in 5 sessions.</p>`;
  }
  function cdsChart(w, h) {
    const it = itemOf(P.sel), st = it?.stats, hist = P.hist[P.sel];
    if (!st || !hist) return `<div class="cr-load">Loading history…</div>`;
    const pts = hist.points.map((p) => [p[0], p[1]]);
    if (!pts.length) return `<div class="cr-load">No history.</div>`;
    const from = fromOf(P.range, st.lastDate, pts[0][0]);
    const series = [{ pts, color: COLORS[0], label: "5Y", fmt: lvC }];
    const tk = it.gid === "ix" ? "" : it.ticker, stk = tk ? P.stock[tk] : null;
    if (stk?.points) series.push({ pts: stk.points, color: COLORS[1], axis: 1, w: 1, op: 0.75, label: tk, fmt: (v) => v.toFixed(2) });
    const svg = lineChart({ w, h, series, from, to: st.lastDate, label: `${it.name} CDS history`, key: "cds" });
    const leg = `<span class="cr-leg"><span><i style="background:${COLORS[0]}"></i>5Y CDS (right)</span>${stk?.points ? `<span><i style="background:${COLORS[1]}"></i>${esc(tk)} stock (left)</span>` : tk && stk?.loading ? "<span>loading stock…</span>" : ""}</span>`;
    return `${leg}${svg}<div class="cr-read">${esc(dLong(st.lastDate))} · <b>${lvC(st.last)}</b> bp</div>`;
  }
  function cdsDetail() {
    const it = itemOf(P.sel), st = it?.stats;
    if (!st) return `<div class="cr-crumb">CDS</div><p class="dim">${P.snap ? "Select a name with trades." : "Waiting for data…"}</p>`;
    const c = st.chg, code = codeOf(it), hp = P.hist[P.sel]?.points || [];
    const prev = hp.length > 1 ? hp[hp.length - 2][0] : null;
    const desc = IX_DESC[it.id] || (it.gid === "sov" ? "5-year sovereign CDS, US-dollar contract." : it.gid === "mt" ? "5-year senior CDS. One of the most traded names in DTCC's public data over the last 30 days." : `5-year senior CDS on ${nice(it.name)}${it.ticker ? `, shown against the ${it.ticker} share price` : ""}.`);
    const grid = (ks) => `<div class="cr-grid">${ks.map((k) => `<span><small>${k}</small><b class="${cc(c[k])}">${chC(c[k])}</b></span>`).join("")}</div>`;
    const fl = [st.conv && "MODELED", st.thin && "THIN", st.stale && "STALE"].filter(Boolean);
    return `<div class="cr-crumb">${code ? `<b>${esc(code)}</b> · ` : ""}${esc(it.gtitle)}</div>
      <h1>${esc(nice(it.name))}</h1><p class="cr-sub">${esc(desc)}</p>
      <div class="cr-big"><b>${lvC(st.last)}</b><span>BP</span><i class="${cc(c["1D"])}">${chC(c["1D"])}</i></div>
      <p class="cr-meta">${esc(dShort(st.lastDate))}: ${st.lastN ?? 0} trade${st.lastN === 1 ? "" : "s"}${prev ? `. 1D vs ${esc(dShort(prev))}` : ""}.${fl.length ? ` <span class="cr-fls">${fl.map((f) => `<span class="cr-bd${f === "STALE" ? " bad" : ""}">${f}</span>`).join("")}</span>` : ""}</p>
      <h4>CHANGE, BP</h4>${grid(["1D", "1W", "1M"])}${grid(["3M", "YTD", "1Y"])}
      <h4>ONE-YEAR RANGE</h4>
      <dl class="cr-kv"><dt>HIGH</dt><dd>${lvC(st.hi.v)} on ${esc(dLong(st.hi.d))}</dd><dt>LOW</dt><dd>${lvC(st.lo.v)} on ${esc(dLong(st.lo.d))}</dd>
        <dt>PERCENTILE</dt><dd>${pc(st.pctile)}: wider than ${pc(st.pctile)}% of ${st.yearDays} trading days</dd>
        <dt>DEFAULT</dt><dd>${pdf(st.pd5)} over 5 years, risk-neutral (recovery ${Math.round(it.R * 100)}%)</dd>
        <dt>TRADES</dt><dd>${st.prints30} on ${st.sessions30} session${st.sessions30 === 1 ? "" : "s"} in 30 days</dd></dl>
      ${P.full ? "" : `<div class="cr-chart"><div class="cr-ch-h"><h4>SPREAD HISTORY</h4>${seg(CDS_RANGES, P.range, "data-range")}${expandBtn()}</div>${cdsChart(innerW(pane), 230)}</div>`}
      <p class="cr-src">Daily median 5-year trade, DTCC public swap data, from ${esc(dLong(P.snap.firstDate))}.${st.conv ? " The latest level is modeled from upfront fees: treat it as indicative." : ""}</p>`;
  }
  function drawFull() {
    const el = root.querySelector("#crFull"); if (!el) return;
    el.innerHTML = `<div class="cr-ch-h"><h4>SPREAD HISTORY · ${esc(nice(itemOf(P.sel)?.name || ""))}</h4>${seg(CDS_RANGES, P.range, "data-range")}${expandBtn()}</div>${cdsChart(innerW(el), 360)}`;
  }

  // ---------- BONDS view ----------
  const BCOL = (id) => COLORS[Object.keys(BMETA).indexOf(id) % COLORS.length];
  function bondsTable() {
    const rows = P.bonds.rows.map((r) => {
      const [code, name] = BMETA[r.id];
      if (!r.stats) return `<tr class="cr-na"><td class="cd">${code}</td><td class="nm">${esc(name)}</td><td colspan="7" class="dim">unavailable: ${esc(r.error || "no data")}</td></tr>`;
      const st = r.stats, on = P.bsel.includes(r.id);
      return `<tr data-id="${esc(r.id)}" class="${on ? "on" : ""}${r.id === P.bcur ? " sel" : ""}"><td class="cd"><i class="cr-sw${on ? "" : " off"}" style="${on ? `background:${BCOL(r.id)}` : ""}"></i>${code}</td><td class="nm">${esc(name)}${st.stale ? `<span class="cr-bd bad">STALE</span>` : ""}</td>
        <td class="n lv">${lvB(st.last)}</td>${["1D", "1W", "1M", "YTD", "1Y"].map((k) => `<td class="n ${cc(st.chg[k])}">${chB(st.chg[k])}</td>`).join("")}<td class="n">${pc(st.pctileAll)}</td></tr>`;
    }).join("");
    return `<table class="cr-tab">${COLS}<thead><tr><th class="cd">RATING</th><th></th><th class="n">OAS BP</th><th class="n">1D</th><th class="n">1W</th><th class="n">1M</th><th class="n">YTD</th><th class="n">1Y</th><th class="n" title="Share of all available days at or below today's level">%ILE ALL</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function bondsChart(w) {
    const last = P.bonds.rows.find((r) => r.stats)?.stats.lastDate; if (!last) return "";
    const from = fromOf(P.brange, last, P.bonds.start);
    const series = P.bsel.filter((id) => P.bser[id]?.length).map((id) => ({ pts: P.bser[id], color: BCOL(id), label: BMETA[id][0], fmt: lvB }));
    const leg = `<span class="cr-leg">${Object.keys(BMETA).map((id) => `<span class="${P.bsel.includes(id) ? "" : "off"}" data-id="${id}"><i style="background:${BCOL(id)}"></i>${BMETA[id][0]}</span>`).join("")}</span>`;
    return `${leg}${lineChart({ w, h: P.full ? 440 : 280, series, from, to: last, spans: P.rec, label: "Corporate bond spreads", key: "bonds" })}<div class="cr-read">${esc(dLong(last))}</div>`;
  }
  function renderBonds() {
    if (!P.bonds) {
      if (P.bondsErr) return `<div class="cr-empty"><p>Couldn't load bond spreads: ${esc(P.bondsErr)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>BY RATING</h3>${skeleton(10)}</section>`;
    }
    return `<section class="cr-grp"><h3>BY RATING · DAILY FROM ${esc(dLong(P.bonds.start).toUpperCase())}</h3>${bondsTable()}</section>
      <section class="cr-grp"><div class="cr-ch-h"><h3>SPREAD HISTORY, BP</h3>${seg(BOND_RANGES, P.brange, "data-brange")}${expandBtn()}</div><div class="cr-chart flat" id="crBChart"></div></section>
      <p class="cr-note">Option-adjusted spreads of cash corporate bonds over Treasuries (not CDS), from ICE BofA indexes through FRED, one business day behind. FRED carries ICE history from ${esc(dLong(P.bonds.start))} only, so percentiles, highs and lows cover that window. Shaded: NBER recessions. Click a row or a legend item to show or hide its line (up to 6) and open it on the right.</p>`;
  }
  /** series a − b on the dates both have */
  function gap(a, b) {
    const A = P.bser[a], B = P.bser[b]; if (!A?.length || !B?.length) return [];
    const m = new Map(B.map((p) => [p[0], p[1]]));
    return A.filter(([d]) => m.has(d)).map(([d, v]) => [d, +(v - m.get(d)).toFixed(1)]);
  }
  function chgOver(s, days) { if (!s.length) return null; const last = s.at(-1), o = valAt(s, addDays(last[0], -days)); return o && o[0] < last[0] ? last[1] - o[1] : null; }
  function pctOf(s) { if (!s.length) return null; const x = s.at(-1)[1]; let lt = 0, eq = 0; for (const [, v] of s) { if (v < x) lt++; else if (v === x) eq++; } return (lt + eq / 2) / s.length; }
  function bondsDetail() {
    const r = brow(P.bcur);
    const charted = P.bsel.map((id) => brow(id)).filter((x) => x?.stats).map((x) => `<tr data-id="${x.id}"${x.id === P.bcur ? ' class="sel"' : ""}><td class="cd"><i class="cr-sw" style="background:${BCOL(x.id)}"></i>${BMETA[x.id][0]}</td><td class="n lv">${lvB(x.stats.last)}</td><td class="n ${cc(x.stats.chg["1M"])}">${chB(x.stats.chg["1M"])}</td><td class="n ${cc(x.stats.chg["1Y"])}">${chB(x.stats.chg["1Y"])}</td><td class="n">${pc(x.stats.pctileAll)}</td></tr>`).join("");
    const gaps = GAPS.map(([lab, a, b]) => { const g = gap(a, b); if (!g.length) return ""; const m1 = chgOver(g, 30), y1 = chgOver(g, 365); return `<tr><td>${lab}</td><td class="n lv">${lvB(g.at(-1)[1])}</td><td class="n ${cc(m1)}">${chB(m1)}</td><td class="n ${cc(y1)}">${chB(y1)}</td><td class="n">${pc(pctOf(g))}</td></tr>`; }).join("");
    let sel = "";
    if (r?.stats) {
      const st = r.stats, [code, name, desc] = BMETA[r.id];
      const grid = (ks) => `<div class="cr-grid">${ks.map((k) => `<span><small>${k}</small><b class="${cc(st.chg[k])}">${chB(st.chg[k])}</b></span>`).join("")}</div>`;
      const pts = P.bser[r.id] || [];
      const chart = pts.length ? lineChart({ w: innerW(pane), h: 190, series: [{ pts, color: BCOL(r.id), label: code, fmt: lvB }], from: fromOf(P.bdrange, st.lastDate, pts[0][0]), to: st.lastDate, spans: P.rec, label: `${name} spread history`, key: "bdetail" }) : "";
      sel = `<div class="cr-crumb sep"><i class="cr-sw" style="background:${BCOL(r.id)}"></i><b>${code}</b> · ${B_GRP[r.group]}</div>
        <h1>${esc(name)}</h1><p class="cr-sub">${esc(desc)}</p>
        <div class="cr-big"><b>${lvB(st.last)}</b><span>BP OAS</span><i class="${cc(st.chg["1D"])}">${chB(st.chg["1D"])}</i></div>
        <p class="cr-meta">${esc(dLong(st.lastDate))}, ICE close.</p>
        <h4>CHANGE, BP</h4>${grid(["1D", "1W", "1M"])}${grid(["3M", "YTD", "1Y"])}
        <h4>SINCE ${esc(dLong(r.start).toUpperCase())}</h4>
        <dl class="cr-kv"><dt>WIDEST</dt><dd>${lvB(st.hiAll.v)} on ${esc(dLong(st.hiAll.d))}</dd><dt>TIGHTEST</dt><dd>${lvB(st.loAll.v)} on ${esc(dLong(st.loAll.d))}</dd>
          <dt>AVERAGE</dt><dd>${lvB(st.avgAll)}</dd><dt>PERCENTILE</dt><dd>${pc(st.pctileAll)}: wider than ${pc(st.pctileAll)}% of days</dd><dt>SERIES</dt><dd>FRED ${esc(r.id)}</dd></dl>
        <div class="cr-chart"><div class="cr-ch-h"><h4>SPREAD HISTORY</h4>${seg(BOND_RANGES, P.bdrange, "data-bdrange")}</div>${chart}<div class="cr-read">${esc(dLong(st.lastDate))} · <b>${lvB(st.last)}</b> bp</div></div>`;
    }
    return `<h4 class="top">CHARTED, BP</h4><table class="cr-tab sm"><thead><tr><th class="cd">RATING</th><th class="n">OAS</th><th class="n">1M</th><th class="n">1Y</th><th class="n">%ILE</th></tr></thead><tbody>${charted}</tbody></table>
      <h4>GAPS, BP</h4><table class="cr-tab sm"><thead><tr><th>PAIR</th><th class="n">GAP</th><th class="n">1M</th><th class="n">1Y</th><th class="n">%ILE</th></tr></thead><tbody>${gaps}</tbody></table>
      <p class="cr-src">A gap that widens means investors want more extra yield to step down a rating. %ILE: share of days the gap was at or below today's.</p>${sel}`;
  }

  // ---------- render ----------
  function render() {
    if (!P.active) return;
    P.geos = {};
    const body = P.view === "cds" ? renderCds() : renderBonds();
    root.innerHTML = `<div class="cr">${bar()}<div class="cr-body">${body}</div>${foot()}</div>`;
    if (P.view === "cds" && P.full) drawFull();
    if (P.view === "bonds") { const el = root.querySelector("#crBChart"); if (el && P.bonds) el.innerHTML = bondsChart(innerW(el)); }
    renderDetail();
    P.lastW = root.clientWidth + pane.clientWidth;
  }
  function renderDetail() {
    if (!P.active) return;
    pane.innerHTML = `<div class="cr-pane">${P.view === "bonds" ? bondsDetail() : cdsDetail()}</div>`;
    if (P.view === "cds" && P.full) drawFull();
  }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function select(id) {
    if (P.view === "bonds") {
      const r = brow(id); if (!r?.stats) return;
      const i = P.bsel.indexOf(id);
      if (i >= 0 && P.bsel.length > 1 && P.bcur === id) { P.bsel.splice(i, 1); P.bcur = P.bsel[P.bsel.length - 1]; }
      else { if (i < 0) P.bsel = [...P.bsel, id].slice(-6); P.bcur = id; }
      save(); render(); return;
    }
    P.sel = id; save(); render(); loadHist(id);
  }
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome();
    if (v === "bonds" && !P.bonds && !P.bondsBusy) loadBonds(false);
    if (v === "cds") loadSnap();
    render();
    root.scrollTop = 0;
  }
  function reload() {
    if (P.view === "bonds") { loadBonds(true); return; }
    call("credit:reload").catch(() => {}); P.snapErr = null;
    setTimeout(() => call("credit:status").then(onStatus).catch(() => {}), 400);
  }
  function move(d) {
    if (P.view === "bonds") {
      const ids = (P.bonds?.rows || []).filter((r) => r.stats).map((r) => r.id); if (!ids.length) return;
      const i = Math.max(0, Math.min(ids.length - 1, ids.indexOf(P.bcur) + d));
      P.bcur = ids[i]; if (!P.bsel.includes(ids[i])) P.bsel = [...P.bsel, ids[i]].slice(-6);
      save(); render();
    } else {
      const ids = items().filter((i) => i.stats).map((i) => i.id); if (!ids.length) return;
      select(ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(P.sel) + d))]);
    }
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function stepRange(dir) {
    const [list, key] = P.view === "cds" ? [CDS_RANGES, "range"] : [BOND_RANGES, "brange"];
    const i = list.indexOf(P[key]); P[key] = list[Math.max(0, Math.min(list.length - 1, i + dir))]; save(); render();
  }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    const a = at(e, "[data-act]");
    if (a) { if (a.dataset.act === "full") { P.full = !P.full; render(); } else reload(); return; }
    for (const k of ["range", "brange", "bdrange"]) { const r = at(e, `[data-${k}]`); if (r) { P[k] = r.dataset[k]; save(); render(); return; } }
    const lg = at(e, ".cr-leg [data-id]"); if (lg) { select(lg.dataset.id); return; }
    const tr = at(e, "tr[data-id]"); if (tr) select(tr.dataset.id);
  }
  root.addEventListener("click", onClick);
  // the CDS / BONDS toggle lives in the header's second row (#phTools, built later by chrome.js)
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  pane.addEventListener("click", onClick);
  function hover(e) {
    const hit = at(e, "[data-hit]"); if (!hit) return;
    const g = P.geos[hit.dataset.hit], box = hit.closest(".cr-chart"); if (!g || !box) return;
    const read = box.querySelector(".cr-read"), cross = hit.ownerSVGElement.querySelector(".cr-cross"); if (!read || !cross) return;
    const b = hit.ownerSVGElement.getBoundingClientRect(), x = (e.clientX - b.left) * (g.W / b.width);
    const iso = new Date(Math.max(g.x0, Math.min(g.x1, g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0)))).toISOString().slice(0, 10);
    cross.innerHTML = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = `${esc(dLong(iso))} · ` + g.series.map((s) => { const p = valAt(s.pts, iso); return p ? `<span style="color:${s.color}">${esc(s.label)}</span> <b>${(s.fmt || lvC)(p[1])}</b>` : ""; }).filter(Boolean).join(" · ");
  }
  root.addEventListener("mousemove", hover);
  pane.addEventListener("mousemove", hover);
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth + pane.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("credit:update", onStatus);

  (window.WirePages ||= {}).credit = {
    show() {
      P.active = true; render();
      call("credit:status").then(onStatus).catch(() => {});
      loadSnap();
      if (P.view === "bonds") loadBonds(false);
      else if (!P.bonds && !P.bondsBusy) setTimeout(() => { if (P.active && !P.bonds) loadBonds(false); }, 1500);
    },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (k === "1") { e.preventDefault(); setView("cds"); }
      else if (k === "2") { e.preventDefault(); setView("bonds"); }
      else if (k === "b" || k === "B") { e.preventDefault(); setView(P.view === "cds" ? "bonds" : "cds"); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "c" || k === "C") { e.preventDefault(); P.full = !P.full; render(); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
      else if (k === "[" || k === "]") { e.preventDefault(); stepRange(k === "]" ? 1 : -1); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
