/* Tickerkite COMMODITIES page (CMDTY). Registers with app.js through window.WirePages.
   Two views, switched in the header's second row (or 1 / 2):
     PRICES   continuous front-month futures by group: last, changes, 52-week range and 5-year percentile (click a header to sort)
     RATIOS   classic cross-commodity ratios and spreads with their 5-year percentile and a one-year sparkline
   The pane shows one contract or ratio: change grid, range facts and a history chart (3M / 1Y / 5Y / MAX).
   src/cmdty.js answers on the "cmdty:*" channels (status / snapshot / history / reload) and pushes cmdty:update.
   Table and pane styles are shared with the Credit page (renderer/credit.css); cmdty.css adds the range bar and sparkline. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#cmdty"), pane = $("#cmdtydetail");
  if (!root || !pane) { console.warn("CMDTY page: #cmdty or #cmdtydetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const RANGES = ["3M", "1Y", "5Y", "MAX"];
  const COLOR = "#4ea7e8";
  const REFRESH_MS = 15 * 60e3;
  const ok = (v) => v != null && Number.isFinite(v);
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const num = (v, dp = 2) => (!ok(v) ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }).replace(/^-/, "−"));
  const pctS = (v, d = 1) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
  const diffS = (v, dp) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(dp)}`);
  const pc = (v) => (!ok(v) ? "—" : String(Math.round(v)));
  const ud = (v) => (!ok(v) || Math.abs(v) < 1e-12 ? "" : v > 0 ? "up" : "dn");

  const P = { active: false, view: "prices", sel: null, range: "1Y", sort: null, snap: null, status: null, err: null, hist: {}, geos: {}, lastW: 0, timer: null };
  try { const s = JSON.parse(localStorage.getItem("wire.cmdty") || "{}"); P.view = s.view || P.view; P.sel = s.sel || null; P.range = RANGES.includes(s.range) ? s.range : P.range; P.sort = s.sort || null; } catch {}
  const save = () => { try { localStorage.setItem("wire.cmdty", JSON.stringify({ view: P.view, sel: P.sel, range: P.range, sort: P.sort })); } catch {} };

  // ---------- data ----------
  const groups = () => P.snap?.groups || [];
  const ratios = () => P.snap?.ratios || [];
  const itemOf = (id) => groups().flatMap((g) => g.items).find((i) => i.sym === id) || ratios().find((r) => r.id === id) || null;
  const isRatio = (id) => ratios().some((r) => r.id === id);

  async function loadSnap() {
    try { P.snap = await call("cmdty:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    if (P.snap?.ready && !itemOf(P.sel)) P.sel = order()[0] || null;
    chrome(); render(); loadHist();
  }
  async function loadHist() {
    const id = P.sel, range = P.range, key = `${id}|${range}`;
    if (!P.active || !id || !P.snap?.ready) { renderDetail(); return; }
    if (!P.hist[key] || (P.hist[key].at && Date.now() - P.hist[key].at > REFRESH_MS)) {
      renderDetail();
      try { const h = await call("cmdty:history", id, range); P.hist[key] = { at: Date.now(), points: h.points || [], error: h.error || null }; }
      catch (e) { P.hist[key] = { at: 0, points: [], error: e.message }; }
    }
    if (P.sel === id && P.range === range) renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    if (!P.active) return;
    if ((was?.loading && !st.loading) || !P.snap?.ready) loadSnap();
    else renderBar();
  }

  // ---------- order, sort ----------
  const SORT = { code: (i) => i.code, name: (i) => i.name, last: (i) => i.last, "1D": (i) => i.chg?.["1D"], "1W": (i) => i.chg?.["1W"], "1M": (i) => i.chg?.["1M"], YTD: (i) => i.chg?.YTD, "1Y": (i) => i.chg?.["1Y"], pos: (i) => i.range?.pos, p5y: (i) => i.p5y };
  function sorted(items) {
    if (!P.sort || !SORT[P.sort.col]) return items;
    const f = SORT[P.sort.col], dir = P.sort.dir === "asc" ? 1 : -1;
    return [...items].sort((a, b) => {
      const x = f(a), y = f(b);
      if (!ok(x) && typeof x !== "string") return ok(y) || typeof y === "string" ? 1 : 0;
      if (!ok(y) && typeof y !== "string") return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
    });
  }
  const order = () => (P.view === "prices" ? groups().flatMap((g) => sorted(g.items).filter((i) => ok(i.last)).map((i) => i.sym)) : ratios().filter((r) => ok(r.last)).map((r) => r.id));

  // ---------- header and footer ----------
  function chrome() {
    const wc = window.WireChrome, s = P.snap;
    if (!wc) return;
    wc.title?.("cmdty", P.view === "prices" ? "COMMODITIES, FRONT-MONTH FUTURES" : "COMMODITY RATIOS AND SPREADS");
    wc.tools?.("cmdty", [["prices", "PRICES"], ["ratios", "RATIOS"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("cmdty", P.status?.loading && !s?.at ? "LOADING" : s?.at || null);
    const all = groups().flatMap((g) => g.items).filter((i) => ok(i.chg?.["1D"]));
    wc.status?.("cmdty", all.length ? `${all.filter((i) => i.chg["1D"] > 0).length} OF ${all.length} UP TODAY` : "");
  }
  function progress() {
    const st = P.status, bad = st && Object.keys(st.errors || {}).length;
    if (st?.loading) return `<span class="cr-spin"></span>Reading futures prices from Yahoo Finance…`;
    return st?.missing?.length ? `<span class="cr-warn">No data for ${esc(st.missing.join(", "))}</span>` : bad ? `<span class="cr-warn">Some prices failed to load</span><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button>` : "";
  }
  const bar = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = bar(); }
  const foot = () => `<div class="cr-foot"><span>${P.snap?.at ? `UPDATED ${new Date(P.snap.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "COMMODITIES"}</span><span>YAHOO FINANCE · CONTINUOUS FRONT-MONTH FUTURES</span></div>`;
  const NOTE = "Prices are Yahoo Finance's continuous front-month futures, delayed. When a contract expires the series switches to the next one, so the returns, 52-week ranges and percentiles include those roll gaps (largest where the futures curve is steep, such as natural gas). Changes are close to close; 52W RANGE shows where the last close sits between the year's low and high; 5Y %ILE is the share of the last five years' daily closes at or below the last one.";

  // ---------- PRICES ----------
  const PCOLS = `<colgroup><col class="c-cd"><col><col class="cm-lv"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="cm-rgc"><col class="c-p"></colgroup>`;
  function th(col, label, cls = "", title = "") {
    const on = P.sort?.col === col;
    return `<th class="${cls}${on ? " srt" : ""}" data-sort="${col}"${title ? ` title="${esc(title)}"` : ""}>${label}${on ? (P.sort.dir === "asc" ? " ▲" : " ▼") : ""}</th>`;
  }
  const phead = () => `${PCOLS}<thead><tr>${th("code", "CODE", "cd")}${th("name", "NAME")}${th("last", "LAST", "n")}${th("1D", "1D", "n")}${th("1W", "1W", "n")}${th("1M", "1M", "n")}${th("YTD", "YTD", "n")}${th("1Y", "1Y", "n")}${th("pos", "52W RANGE", "", "Low to high of the past year; the dot is the last close")}${th("p5y", "5Y %ILE", "n", "Share of the past five years' daily closes at or below the last close")}</tr></thead>`;
  const rangeBar = (r) => (r ? `<span class="cm-rg" title="52W low ${num(r.lo, 2)} · high ${num(r.hi, 2)}"><i style="left:${Math.max(0, Math.min(100, r.pos)).toFixed(0)}%"></i></span>` : "");
  function pricesView() {
    let out = "";
    for (const g of groups()) {
      const rows = sorted(g.items).map((i) => {
        if (!ok(i.last)) return `<tr class="cr-na"><td class="cd">${esc(i.code)}</td><td class="nm">${esc(i.name)}</td><td colspan="8" class="dim">no data</td></tr>`;
        return `<tr data-id="${esc(i.sym)}"${i.sym === P.sel ? ' class="sel"' : ""}><td class="cd">${esc(i.code)}</td><td class="nm" title="${esc(i.sym)}">${esc(i.name)}</td>`
          + `<td class="n lv">${num(i.last, i.dp)}<em>${esc(i.unit)}</em></td>`
          + ["1D", "1W", "1M", "YTD", "1Y"].map((k) => `<td class="n ${ud(i.chg[k])}">${pctS(i.chg[k])}</td>`).join("")
          + `<td>${rangeBar(i.range)}</td><td class="n">${pc(i.p5y)}</td></tr>`;
      }).join("");
      out += `<section class="cr-grp"><h3>${esc(g.title)}<span class="cm-med">MEDIAN 1M <b class="${ud(g.med1M)}">${pctS(g.med1M)}</b> · 1Y <b class="${ud(g.med1Y)}">${pctS(g.med1Y)}</b></span></h3><table class="cr-tab">${phead()}<tbody>${rows}</tbody></table></section>`;
    }
    return `${out}<p class="cr-note">${esc(NOTE)}</p>`;
  }

  // ---------- RATIOS ----------
  const spark = (a, cls) => {
    if (!a?.length) return "";
    const lo = Math.min(...a), hi = Math.max(...a), w = 96, h = 20, span = hi - lo || 1;
    const pts = a.map((v, i) => `${((i / (a.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="cm-sp ${cls}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`;
  };
  function ratiosView() {
    const rows = ratios().map((r) => {
      if (!ok(r.last)) return `<tr class="cr-na"><td class="cd">${esc(r.code)}</td><td class="nm">${esc(r.name)}</td><td colspan="5" class="dim">no data</td></tr>`;
      const ch = (k) => (r.diff ? diffS(r.chg[k], r.dp) : pctS(r.chg[k]));
      return `<tr data-id="${esc(r.id)}"${r.id === P.sel ? ' class="sel"' : ""}><td class="cd">${esc(r.code)}</td><td class="nm" title="${esc(r.desc)}">${esc(r.name)}</td>`
        + `<td class="n lv">${num(r.last, r.dp)}<em>${esc(r.unit)}</em></td><td class="n ${ud(r.chg["1M"])}">${ch("1M")}</td><td class="n ${ud(r.chg["1Y"])}">${ch("1Y")}</td>`
        + `<td class="n">${pc(r.p5y)}</td><td class="cm-spc">${spark(r.spark, ud(r.chg["1Y"]))}</td></tr>`;
    }).join("");
    return `<section class="cr-grp"><h3>RATIOS AND SPREADS</h3><table class="cr-tab"><colgroup><col class="c-cd"><col><col class="cm-lv"><col class="c-n"><col class="c-n"><col class="c-p"><col class="cm-spw"></colgroup>
      <thead><tr><th class="cd">CODE</th><th>NAME</th><th class="n">LAST</th><th class="n">1M</th><th class="n">1Y</th><th class="n" title="Share of the past five years' daily values at or below the last one">5Y %ILE</th><th>1Y</th></tr></thead><tbody>${rows}</tbody></table></section>
      <p class="cr-note">Each ratio divides one front-month price by another; spreads (Brent minus WTI, the crack spread) show dollar differences, and their changes are in dollars, not percent. The crack spread is RBOB gasoline times 42 gallons minus WTI, a refiner's gross margin per barrel. ${esc(NOTE)}</p>`;
  }

  // ---------- chart ----------
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(240, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  const valAt = (pts, iso) => { let lo = 0, hi = pts.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= iso) { ans = pts[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  /** Line chart of [[iso, v]] with the value axis on the right and the last value tagged there. Geometry goes to P.geos for the hover. */
  function lineChart(pts, w, h, dp, label) {
    const pl = 8, pr = 52, pt = 8, pb = 20, pw = w - pl - pr, ph = h - pt - pb;
    const x0 = dayMs(pts[0][0]), x1 = dayMs(pts[pts.length - 1][0]), X = (iso) => pl + ((dayMs(iso) - x0) / Math.max(1, x1 - x0)) * pw;
    let lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    const fmtAx = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : Math.abs(v) >= 20 ? v.toFixed(0) : Math.abs(v) >= 2 ? v.toFixed(1) : v.toFixed(2));
    let g = "";
    const step = niceStep((hi - lo) / 4);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl + pw + 6}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${fmtAx(v)}</text>`; }
    const span = (x1 - x0) / 864e5;
    if (span > 1100) {
      const y0 = new Date(x0).getUTCFullYear() + 1, y1 = new Date(x1).getUTCFullYear(), every = Math.max(1, Math.ceil((y1 - y0 + 1) / 7));
      for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) g += `<text x="${X(`${y}-01-01`).toFixed(1)}" y="${h - 5}" text-anchor="middle" class="cr-ax">${y}</text>`;
    } else {
      const every = span > 500 ? 4 : span > 200 ? 2 : 1;
      for (let d = new Date(Date.UTC(new Date(x0).getUTCFullYear(), new Date(x0).getUTCMonth() + 1, 1)); d.getTime() < x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        if (d.getUTCMonth() % every !== 0) continue;
        g += `<text x="${X(d.toISOString().slice(0, 10)).toFixed(1)}" y="${h - 5}" text-anchor="middle" class="cr-ax">${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}</text>`;
      }
    }
    g += `<path d="${pts.map(([d, v], i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${COLOR}" stroke-width="1.4" stroke-linejoin="round"/>`;
    const lp = pts[pts.length - 1], y = Y(lp[1]);
    g += `<rect x="${pl + pw + 1}" y="${(y - 7).toFixed(1)}" width="${pr - 2}" height="14" fill="${COLOR}" rx="1"/><text x="${pl + pw + 5}" y="${(y + 3.5).toFixed(1)}" class="cr-tag">${num(lp[1], dp)}</text>`;
    P.geos.main = { pl, pw, pt, ph, x0, x1, W: w, pts, dp };
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="cr-svg" role="img" aria-label="${esc(label)}">${g}<g class="cr-cross"></g><rect data-hit="main" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  }
  const seg = (list, cur) => `<span class="cr-seg">${list.map((k) => `<button type="button" data-range="${k}" aria-pressed="${cur === k}">${k}</button>`).join("")}</span>`;
  function chartHtml(it) {
    const h = P.hist[`${P.sel}|${P.range}`];
    if (!h) return `<div class="cr-load">Loading history…</div>`;
    if (h.points.length < 2) return `<div class="cr-load">${esc(h.error || "No history for this range.")}</div>`;
    const last = h.points[h.points.length - 1];
    return `${lineChart(h.points, innerW(pane), 230, it.dp, `${it.name} history`)}<div class="cr-read">${esc(dLong(last[0]))} · <b>${num(last[1], it.dp)}</b> ${esc(it.unit)}${P.range === "MAX" ? " · weekly" : ""}</div>`;
  }

  // ---------- pane ----------
  function detail() {
    const it = itemOf(P.sel);
    if (!it || !ok(it.last)) return `<div class="cr-crumb">COMMODITIES</div><p class="dim">${P.snap?.ready ? "Select a contract." : "Waiting for prices…"}</p>`;
    const ratio = isRatio(P.sel), c = it.chg, r = it.range;
    const ch = (k) => (it.diff ? diffS(c[k], it.dp) : pctS(c[k]));
    const grid = (ks) => `<div class="cr-grid">${ks.map((k) => `<span><small>${k}</small><b class="${ud(c[k])}">${ch(k)}</b></span>`).join("")}</div>`;
    const grp = ratio ? "RATIO" : groups().find((g) => g.items.some((i) => i.sym === it.sym))?.title || "";
    const sub = ratio ? it.desc : `Continuous front-month futures (${it.sym}), quoted in ${it.unit}.`;
    return `<div class="cr-crumb"><b>${esc(it.code)}</b> · ${esc(grp)}</div><h1>${esc(it.name)}</h1><p class="cr-sub">${esc(sub)}</p>
      <div class="cr-big"><b>${num(it.last, it.dp)}</b><span>${esc(it.unit.toUpperCase())}</span><i class="${ud(c["1D"])}">${ch("1D")}</i></div>
      <p class="cr-meta">Close of ${esc(dLong(it.lastDate))}. ${it.diff ? "Changes are in dollars." : "Changes are percent."} Includes roll gaps between contracts.</p>
      <h4>CHANGE</h4>${grid(["1D", "1W", "1M"])}${grid(["3M", "YTD", "1Y"])}${grid(["3Y"])}
      <h4>ONE-YEAR RANGE</h4>
      <dl class="cr-kv">${r ? `<dt>52W HIGH</dt><dd>${num(r.hi, it.dp)} on ${esc(dLong(r.hiD))}</dd><dt>52W LOW</dt><dd>${num(r.lo, it.dp)} on ${esc(dLong(r.loD))}</dd>
        <dt>IN RANGE</dt><dd>${pc(r.pos)} <span class="dim">of the way from low to high</span> ${rangeBar(r)}</dd>` : ""}
        <dt>1Y %ILE</dt><dd>${pc(it.p1y)}<span class="dim"> · above ${pc(it.p1y)}% of the past year's closes</span></dd>
        <dt>5Y %ILE</dt><dd>${pc(it.p5y)}<span class="dim">${ok(it.p5y) ? ` · above ${pc(it.p5y)}% of five years' closes` : " · under four years of history"}</span></dd>
        <dt>VOLATILITY</dt><dd>${ok(it.vol) ? (it.vol * 100).toFixed(0) + "%" : "—"} <span class="dim">20-day realized, annualized</span></dd></dl>
      <div class="cr-chart"><div class="cr-ch-h"><h4>PRICE HISTORY</h4>${seg(RANGES, P.range)}</div><div id="cmChart">${chartHtml(it)}</div></div>
      <p class="cr-src">Yahoo Finance, daily closes; MAX uses weekly closes. ${ratio ? "Ratio values use the two legs' closes on matching days." : ""}</p>`;
  }
  function renderDetail() {
    if (!P.active) return;
    P.geos = {};
    pane.innerHTML = `<div class="cr-pane cm-pane">${P.snap?.ready ? detail() : `<p class="dim">Waiting for prices…</p>`}</div>`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.loading) return `<div class="cr-empty"><p>Couldn't load commodity prices: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 14 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">The first visit reads five years of daily closes for about 27 contracts from Yahoo Finance.</p>`;
    }
    return P.view === "prices" ? pricesView() : ratiosView();
  }
  function render() {
    if (!P.active) return;
    const top = root.scrollTop;
    root.innerHTML = `<div class="cr cm">${bar()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    root.scrollTop = top;
    renderDetail();
    P.lastW = root.clientWidth + pane.clientWidth;
  }
  function redrawChart() { const el = pane.querySelector("#cmChart"), it = itemOf(P.sel); if (el && it) { P.geos = {}; el.innerHTML = chartHtml(it); } }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome();
    const list = order();
    if (list.length && !list.includes(P.sel)) P.sel = list[0];
    render(); loadHist(); root.scrollTop = 0;
  }
  function pick(id) { P.sel = id; save(); render(); loadHist(); }
  function move(d) {
    const list = order();
    if (!list.length) return;
    pick(list[Math.max(0, Math.min(list.length - 1, list.indexOf(P.sel) + d))]);
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function setRange(r) { if (P.range === r) return; P.range = r; save(); renderDetail(); loadHist(); }
  function reload() { call("cmdty:reload").catch(() => {}); P.err = null; P.hist = {}; setTimeout(() => call("cmdty:status").then(onStatus).catch(() => {}), 300); }
  function sortBy(col) {
    P.sort = P.sort?.col !== col ? { col, dir: col === "code" || col === "name" ? "asc" : "desc" } : P.sort.dir === "desc" && !(col === "code" || col === "name") ? { col, dir: "asc" } : P.sort.dir === "asc" && (col === "code" || col === "name") ? { col, dir: "desc" } : null;
    save(); render();
  }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    if (at(e, "[data-act]")) return reload();
    const rg = at(e, "[data-range]"); if (rg) return setRange(rg.dataset.range);
    const so = at(e, "th[data-sort]"); if (so) return sortBy(so.dataset.sort);
    const r = at(e, "tr[data-id]"); if (r) pick(r.dataset.id);
  }
  function hover(e) {
    const hit = at(e, "[data-hit]"); if (!hit) return;
    const g = P.geos.main, box = hit.closest(".cr-chart"); if (!g || !box) return;
    const read = box.querySelector(".cr-read"), cross = hit.ownerSVGElement.querySelector(".cr-cross"), it = itemOf(P.sel); if (!read || !cross || !it) return;
    const b = hit.ownerSVGElement.getBoundingClientRect(), x = (e.clientX - b.left) * (g.W / b.width);
    const iso = new Date(Math.max(g.x0, Math.min(g.x1, g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0)))).toISOString().slice(0, 10);
    const p = valAt(g.pts, iso); if (!p) return;
    cross.innerHTML = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = `${esc(dLong(p[0]))} · <b>${num(p[1], g.dp)}</b> ${esc(it.unit)}`;
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  root.addEventListener("mousemove", hover);
  pane.addEventListener("mousemove", hover);
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth + pane.clientWidth - P.lastW) > 24) { render(); } }).observe(document.body);
  if (api?.page) api.page.on("cmdty:update", onStatus);

  (window.WirePages ||= {}).cmdty = {
    show() {
      P.active = true; chrome(); render();
      call("cmdty:status").then(onStatus).catch(() => {}); loadSnap();
      clearInterval(P.timer); P.timer = setInterval(() => { if (P.active) loadSnap(); }, REFRESH_MS);
    },
    hide() { P.active = false; clearInterval(P.timer); P.timer = null; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (k === "1") { e.preventDefault(); setView("prices"); }
      else if (k === "2") { e.preventDefault(); setView("ratios"); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "]") { e.preventDefault(); setRange(RANGES[Math.min(RANGES.length - 1, RANGES.indexOf(P.range) + 1)]); }
      else if (k === "[") { e.preventDefault(); setRange(RANGES[Math.max(0, RANGES.indexOf(P.range) - 1)]); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
