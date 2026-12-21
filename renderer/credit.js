/* Tickerkite CREDIT page (CDS, ⌥R). Registers with app.js through window.WirePages.
   Two views: 1 CDS (5-year credit default swap levels from DTCC's public swap data, grouped by theme) and
   2 BONDS (ICE BofA option-adjusted spreads from FRED). src/credit.js downloads and answers on the "credit:*"
   channels: status / snapshot / history / stock / bonds / bondseries / reload, and pushes credit:update.
   Charts are SVG strings drawn here (lineChart), at the container's width. */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#credit"), pane = $("#creditdetail");
  if (!root || !pane) { console.warn("Credit page: #credit or #creditdetail is missing from index.html"); return; }

  const RANGES = { "3M": 92, "6M": 183, "1Y": 366, "2Y": 731 };
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const COLORS = ["#36a3e6", "#f2b33d", "#4ccf6e", "#e88ac0", "#b08cf0", "#ef5350", "#5ec2f2", "#9aa6b6", "#d4a24c", "#7fd1b9"];
  const ok = (v) => v != null && Number.isFinite(v);
  const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : "—");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const lvl = (v) => (!ok(v) ? "—" : v >= 100 ? v.toFixed(0) : v.toFixed(1));
  const chg = (v) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) >= 10 ? Math.abs(v).toFixed(0) : Math.abs(v).toFixed(1)}`);
  const cc = (v) => (!ok(v) || v === 0 ? "" : v > 0 ? "wd" : "tt"); // wider = red, tighter = green
  const pct = (v) => (ok(v) ? `${Math.round(v * 100)}%` : "—");
  const pd = (v) => (ok(v) ? `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%` : "—");
  const ord = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

  // ---------- state ----------
  const P = {
    active: false, view: "cds", sel: "IG", range: "1Y", full: false, bsel: ["BAMLC0A0CM", "BAMLH0A0HYM2"], bcur: "BAMLH0A0HYM2",
    status: null, snap: null, snapErr: null, bonds: null, bondsErr: null, bondsBusy: false, hist: {}, stock: {}, bser: {}, rec: null, geo: null, poll: null, lastSnapAt: 0
  };
  try {
    const s = JSON.parse(localStorage.getItem("wire.credit") || "{}");
    if (s.view === "bonds") P.view = "bonds";
    if (RANGES[s.range]) P.range = s.range;
    if (typeof s.sel === "string") P.sel = s.sel;
    if (Array.isArray(s.bsel) && s.bsel.length) P.bsel = s.bsel.filter((x) => /^BAML/.test(x)).slice(0, 6);
    if (!P.bsel.length) P.bsel = ["BAMLC0A0CM", "BAMLH0A0HYM2"];
    P.bcur = P.bsel[P.bsel.length - 1];
  } catch {}
  const save = () => { try { localStorage.setItem("wire.credit", JSON.stringify({ view: P.view, range: P.range, sel: P.sel, bsel: P.bsel })); } catch {} };

  const items = () => (P.snap?.groups || []).flatMap((g) => g.items);
  const itemOf = (id) => items().find((i) => i.id === id);
  const flatIds = () => (P.view === "cds" ? items().map((i) => i.id) : (P.bonds?.rows || []).map((r) => r.id));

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
    }
    const tk = itemOf(id)?.ticker;
    if (tk && !P.stock[tk]) {
      P.stock[tk] = { loading: true };
      if (P.sel === id) renderDetail();
      try { const r = await call("credit:stock", tk); P.stock[tk] = r.error ? { err: r.error } : { points: r.points || [] }; } catch (e) { P.stock[tk] = { err: e.message || String(e) }; }
    }
    if (P.sel === id && P.active) renderDetail();
  }
  async function loadBonds(force) {
    if (P.bondsBusy) return;
    P.bondsBusy = true; P.bondsErr = null;
    if (P.active) render();
    try {
      const r = await call("credit:bonds", !!force);
      if (r?.error || !r?.rows?.some((x) => x.stats)) P.bondsErr = r?.error || "FRED did not answer.";
      else P.bonds = r;
      if (P.bonds && !P.rec) { try { P.rec = recSpans(await call("graphs:recessions")); } catch { P.rec = []; } }
      for (const id of new Set([...P.bsel, "BAMLH0A0HYM2", "BAMLC0A0CM", "BAMLH0A3HYC", "BAMLH0A2HYB"])) if (!P.bser[id]) { try { P.bser[id] = (await call("credit:bondseries", id)).points || []; } catch {} }
    } catch (e) { P.bondsErr = e.message || String(e); }
    P.bondsBusy = false;
    chrome();
    if (P.active) render();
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
    const st = P.status;
    const wc = window.WireChrome;
    if (!wc) return;
    if (P.view === "bonds") wc.pulled("credit", P.bonds?.at || null);
    else wc.pulled("credit", st?.building && st.total > 1 ? `BACKFILLING ${st.done}/${st.total}` : st?.builtAt || null);
    wc.status("credit", P.view === "cds" && (P.snapErr || (st?.failed && !st.building)) ? "SOME DATA MISSING" : "");
  }

  // ---------- chart ----------
  /** series: [{ pts: [[iso, v]], color, axis: 0|1, label }]; spans: [[isoStart, isoEnd]] shaded; returns { svg, geo }. */
  function lineChart(o) {
    const W = o.w, H = o.h, pl = 44, pr = o.series.some((s) => s.axis === 1) ? 46 : 12, pt = 8, pb = 20, pw = W - pl - pr, ph = H - pt - pb;
    const x0 = dayMs(o.from), x1 = dayMs(o.to), X = (iso) => pl + ((dayMs(iso) - x0) / Math.max(1, x1 - x0)) * pw;
    const inWin = (s) => s.pts.filter(([d]) => d >= o.from && d <= o.to);
    const ext = [0, 1].map((ax) => {
      const v = o.series.filter((s) => (s.axis || 0) === ax).flatMap((s) => inWin(s).map((p) => p[1]));
      if (!v.length) return null;
      let lo = Math.min(...v), hi = Math.max(...v);
      if (lo === hi) { lo -= 1; hi += 1; }
      const pad = (hi - lo) * 0.08;
      return [o.zero && ax === 0 ? Math.min(0, lo) : lo - pad, hi + pad];
    });
    const Y = (ax, v) => { const e = ext[ax]; return pt + (1 - (v - e[0]) / (e[1] - e[0])) * ph; };
    let g = "";
    for (const [a, b] of o.spans || []) {
      const xa = Math.max(pl, X(a < o.from ? o.from : a)), xb = Math.min(pl + pw, X(b > o.to ? o.to : b));
      if (b >= o.from && a <= o.to && xb > xa) g += `<rect x="${xa.toFixed(1)}" y="${pt}" width="${(xb - xa).toFixed(1)}" height="${ph}" class="cr-rec"/>`;
    }
    // y grid and labels (left axis)
    if (ext[0]) {
      const [lo, hi] = ext[0], step = niceStep((hi - lo) / 4);
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(0, v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl - 5}" y="${(+y + 3).toFixed(1)}" text-anchor="end" class="cr-ax">${lvl(v)}</text>`; }
    }
    if (ext[1]) {
      const [lo, hi] = ext[1], step = niceStep((hi - lo) / 4);
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<text x="${pl + pw + 5}" y="${(Y(1, v) + 3).toFixed(1)}" class="cr-ax alt">${v >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>`;
    }
    // x labels: month ticks
    const span = (x1 - x0) / 864e5, every = span > 500 ? 6 : span > 200 ? 3 : span > 100 ? 2 : 1;
    let d = new Date(x0); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    for (let i = 0; d.getTime() < x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)), i++) {
      if (d.getUTCMonth() % every !== 0 && every > 1) continue;
      const iso = d.toISOString().slice(0, 10), x = X(iso).toFixed(1);
      g += `<line x1="${x}" x2="${x}" y1="${pt + ph}" y2="${pt + ph + 3}" class="cr-gl2"/><text x="${x}" y="${H - 5}" text-anchor="middle" class="cr-ax">${MON[d.getUTCMonth()]}${d.getUTCMonth() === 0 ? " " + String(d.getUTCFullYear()).slice(2) : ""}</text>`;
    }
    for (const s of o.series) {
      const ax = s.axis || 0, p = inWin(s);
      if (!ext[ax] || p.length < 2) continue;
      g += `<path d="${p.map(([dd, v], i) => `${i ? "L" : "M"}${X(dd).toFixed(1)},${Y(ax, v).toFixed(1)}`).join("")}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.4}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round"/>`;
    }
    const geo = { pl, pw, pt, ph, x0, x1, from: o.from, to: o.to, W, H };
    return { svg: `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="cr-svg" role="img" aria-label="${esc(o.label || "chart")}">${g}<g class="cr-cross"></g><rect data-hit="1" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`, geo };
  }
  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(260, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  const valAt = (pts, iso) => { let lo = 0, hi = pts.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= iso) { ans = pts[m]; lo = m + 1; } else hi = m - 1; } return ans; };

  // ---------- CDS view ----------
  const GLYPH = { thin: "†", stale: "‡", conv: "*" };
  function flags(st) {
    let f = "";
    if (st.thin) f += `<sup class="cr-fl" title="Thin: prints on fewer than 10 sessions in the last 30 days">${GLYPH.thin}</sup>`;
    if (st.stale) f += `<sup class="cr-fl" title="Stale: no print in the last 5 sessions">${GLYPH.stale}</sup>`;
    if (st.conv) f += `<sup class="cr-fl" title="Converted: the last level comes from upfront fees, not quoted spreads">${GLYPH.conv}</sup>`;
    return f;
  }
  function cdsRows() {
    const g = P.snap.groups;
    let out = "";
    for (const grp of g) {
      out += `<tr class="cr-grp"><td colspan="10">${esc(grp.title)}</td></tr>`;
      for (const it of grp.items) {
        const st = it.stats;
        if (!st) { out += `<tr class="cr-na"><td class="cr-nm">${esc(it.name)}</td><td class="cr-tk">${esc(it.ticker)}</td><td colspan="8" class="dim">NO 5Y PRINTS FOUND</td></tr>`; continue; }
        const c = st.chg;
        out += `<tr data-id="${esc(it.id)}"${it.id === P.sel ? ' class="sel"' : ""}><td class="cr-nm">${esc(it.name)}${flags(st)}</td><td class="cr-tk">${esc(it.ticker)}</td><td class="n cr-last" title="${esc(dLong(st.lastDate))}">${lvl(st.last)}${st.lastDate !== P.snap.lastDate ? `<em>${esc(dShort(st.lastDate))}</em>` : ""}</td>`
          + ["1D", "1W", "1M", "YTD"].map((k) => `<td class="n ${cc(c[k])}">${chg(c[k])}</td>`).join("")
          + `<td class="n">${pct(st.pctile)}</td><td class="n">${pd(st.pd5)}</td><td class="n">${st.prints30 ?? 0}</td></tr>`;
      }
    }
    return out;
  }
  const skeleton = (n, cols) => Array.from({ length: n }, () => `<tr class="cr-sk"><td colspan="${cols}"><i></i></td></tr>`).join("");
  function progress() {
    const st = P.status;
    if (st?.building && st.total > 1) return `<span class="cr-spin"></span><b>Backfilling CDS history: ${st.done} of ${st.total} days</b><span class="cr-pbar"><i style="width:${Math.round((st.done / st.total) * 100)}%"></i></span>`;
    if (st?.building) return `<span class="cr-spin"></span><b>Refreshing the latest files…</b>`;
    return "";
  }
  function updateProgress() { const el = root.querySelector(".cr-prog"); if (el) el.innerHTML = progress(); }
  function bar() {
    const st = P.status;
    const fail = st && !st.building && st.failed ? `<span class="cr-warn">${st.failed} file${st.failed === 1 ? "" : "s"} failed (${esc(st.error || "network")}).</span> <button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button>` : "";
    return `<div class="cr-views"><button type="button" data-view="cds" aria-selected="${P.view === "cds"}">1 CDS</button><button type="button" data-view="bonds" aria-selected="${P.view === "bonds"}">2 BONDS</button>
      <button type="button" class="cr-btn" data-act="full" aria-pressed="${P.full}" title="Show the chart across the whole page (C)">C CHART FULL WIDTH</button><button type="button" class="cr-btn" data-act="reload" title="Reload (R)">R RELOAD</button></div>
      <div class="cr-prog">${progress()}</div>${fail ? `<div class="cr-st">${fail}</div>` : ""}`;
  }
  function renderCds() {
    if (!P.snap) {
      if (P.snapErr || (P.status && !P.status.building && P.status.started && !P.status.hasData)) {
        return `<div class="cr-empty"><p>Couldn't load credit data${P.snapErr ? ": " + esc(P.snapErr) : ""}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      }
      return `<table class="cr-tab"><thead>${head()}</thead><tbody>${skeleton(14, 10)}</tbody></table><p class="cr-note">The first visit downloads about two years of daily DTCC files in the background (a few minutes); newest days first, so the table fills as it goes.</p>`;
    }
    const full = P.full ? `<div class="cr-chart full" id="crFull"></div>` : "";
    return `${full}<table class="cr-tab"><thead>${head()}</thead><tbody>${cdsRows()}</tbody></table>
      <p class="cr-note"><sup class="cr-fl">${GLYPH.thin}</sup> thin: prints on fewer than 10 of the last 30 days' sessions · <sup class="cr-fl">${GLYPH.stale}</sup> stale: no print in 5 sessions · <sup class="cr-fl">${GLYPH.conv}</sup> converted: level backed out of upfront fees with a flat-hazard credit triangle (recovery 40%, rate 4%), not a quoted spread; the side of the coupon is the one that best fits the name's quoted prints over the whole history.
      Changes in basis points: wider is red, tighter is green. 5Y PD is the risk-neutral default probability 1 − exp(−s/(1−R)·5). Daily level = median of that day's 5Y prints (a lone print far from its neighbors is dropped); days are as published by DTCC. Data through ${esc(dLong(P.snap.lastDate))}.</p>`;
  }
  const head = () => `<tr><th>NAME</th><th>TICKER</th><th class="n">LAST (BP)</th><th class="n">1D</th><th class="n">1W</th><th class="n">1M</th><th class="n">YTD</th><th class="n" title="Share of the past year's days with a tighter level">1Y %ILE</th><th class="n" title="5-year risk-neutral default probability">5Y PD</th><th class="n" title="Valid 5Y prints in the last 30 days">PRINTS 30D</th></tr>`;

  // ---------- BONDS view ----------
  const BCOL = (id) => COLORS[Math.max(0, P.bsel.indexOf(id)) % COLORS.length];
  function bondsTable() {
    const rows = P.bonds.rows, W = (r, k) => r.stats?.chg?.[k];
    let out = "";
    let grp = "";
    for (const r of rows) {
      if (r.group !== grp) { grp = r.group; out += `<tr class="cr-grp"><td colspan="11">${{ IG: "INVESTMENT GRADE", HY: "HIGH YIELD", EM: "EMERGING MARKETS" }[grp]}</td></tr>`; }
      if (!r.stats) { out += `<tr class="cr-na"><td class="cr-nm">${esc(r.name)}</td><td colspan="10" class="dim">UNAVAILABLE: ${esc(r.error || "no data")}</td></tr>`; continue; }
      const st = r.stats, on = P.bsel.includes(r.id);
      out += `<tr data-id="${esc(r.id)}" class="${on ? "on" : ""}${r.id === P.bcur ? " sel" : ""}"><td class="cr-nm">${on ? `<i class="cr-sw" style="background:${BCOL(r.id)}"></i>` : '<i class="cr-sw off"></i>'}${esc(r.name)}${st.stale ? `<sup class="cr-fl" title="Stale">${GLYPH.stale}</sup>` : ""}</td>
        <td class="n cr-last">${lvl(st.last)}</td><td class="n dim">${esc(dShort(st.lastDate))}</td>${["1D", "1W", "1M", "3M", "YTD", "1Y"].map((k) => `<td class="n ${cc(W(r, k))}">${chg(W(r, k))}</td>`).join("")}
        <td class="n">${pct(st.pctileAll)}</td><td class="n" title="${esc(dLong(st.hiAll.d))}">${lvl(st.hiAll.v)}<em>${esc(dShort(st.hiAll.d))}</em></td><td class="n" title="${esc(dLong(st.loAll.d))}">${lvl(st.loAll.v)}<em>${esc(dShort(st.loAll.d))}</em></td></tr>`;
    }
    return `<table class="cr-tab"><thead><tr><th>SERIES</th><th class="n">LAST (BP)</th><th class="n">AS OF</th><th class="n">1D</th><th class="n">1W</th><th class="n">1M</th><th class="n">3M</th><th class="n">YTD</th><th class="n">1Y</th><th class="n" title="Share of all available days with a tighter level">%ILE</th><th class="n">HIGH</th><th class="n">LOW</th></tr></thead><tbody>${out}</tbody></table>`;
  }
  function renderBonds() {
    if (!P.bonds) {
      if (P.bondsErr) return `<div class="cr-empty"><p>Couldn't load bond spreads: ${esc(P.bondsErr)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<table class="cr-tab"><tbody>${skeleton(12, 11)}</tbody></table>`;
    }
    return `<div class="cr-chart${P.full ? " full" : ""}" id="crBChart"></div>${bondsTable()}
      <p class="cr-note">ICE BofA option-adjusted spreads over Treasuries, in basis points, from FRED (daily, one-business-day lag). FRED serves ICE history from ${esc(dLong(P.bonds.start))} only, so percentiles, highs and lows cover that window. Click a row to add or remove its line on the chart (up to 6); the shaded bands are NBER recessions where the window includes one. <sup class="cr-fl">${GLYPH.stale}</sup> stale.</p>`;
  }
  function drawBondsChart() {
    const el = root.querySelector("#crBChart"); if (!el || !P.bonds) return;
    const last = P.bonds.rows.find((r) => r.stats)?.stats.lastDate; if (!last) return;
    const from = addDays(last, -RANGES[P.range]), w = innerW(el);
    const series = P.bsel.filter((id) => P.bser[id]).map((id) => ({ pts: P.bser[id], color: BCOL(id), label: P.bonds.rows.find((r) => r.id === id)?.name || id }));
    const c = lineChart({ w, h: P.full ? 380 : 230, series, from, to: last, spans: P.rec, label: "Corporate bond spreads" });
    P.geo = { ...c.geo, kind: "bonds", series };
    el.innerHTML = `<div class="cr-ch-h"><b>OAS, BP</b>${rangeBtns()}<span class="cr-leg">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join("")}</span></div>${c.svg}<div class="cr-read" id="crRead">${esc(dLong(last))}</div>`;
  }
  /** HY − IG and CCC − B, on dates both series share */
  function gap(a, b) {
    const A = P.bser[a], B = P.bser[b]; if (!A || !B) return [];
    const m = new Map(B.map((p) => [p[0], p[1]]));
    return A.filter(([d]) => m.has(d)).map(([d, v]) => [d, +(v - m.get(d)).toFixed(1)]);
  }
  function bondsDetail() {
    const r = P.bonds?.rows.find((x) => x.id === P.bcur);
    if (!r?.stats) return `<div class="cr-dh"><b>BONDS</b></div><p class="dim">Select a series.</p>`;
    const st = r.stats, last = st.lastDate;
    const hyig = gap("BAMLH0A0HYM2", "BAMLC0A0CM"), ccb = gap("BAMLH0A3HYC", "BAMLH0A2HYB");
    const from = addDays(last, -RANGES[P.range]), w = innerW(pane);
    const cg = lineChart({ w, h: 150, series: [{ pts: hyig, color: COLORS[1], label: "HY − IG" }, { pts: ccb, color: COLORS[3], axis: 1, label: "CCC − B" }], from, to: last, spans: P.rec, label: "Quality gaps" });
    const gl = (g) => (g.length ? `${lvl(g[g.length - 1][1])} bp (${chg(g.length > 21 ? g[g.length - 1][1] - g[g.length - 22][1] : null)} 1M)` : "—");
    return `<div class="cr-dh"><b>BONDS</b><span>${esc(r.name)}</span></div>
      <h1>${esc(r.name)} <small>OAS</small></h1>
      <div class="cr-big"><b>${lvl(st.last)}</b><span>bp · ${esc(dLong(last))}</span></div>
      <p class="cr-plain">${esc(plain(st.pctileAll, "history"))}</p>
      <dl class="cr-kv"><dt>1D / 1W / 1M</dt><dd>${[st.chg["1D"], st.chg["1W"], st.chg["1M"]].map((v) => `<span class="${cc(v)}">${chg(v)}</span>`).join(" · ")}</dd>
        <dt>3M / YTD / 1Y</dt><dd>${[st.chg["3M"], st.chg.YTD, st.chg["1Y"]].map((v) => `<span class="${cc(v)}">${chg(v)}</span>`).join(" · ")}</dd>
        <dt>PERCENTILE</dt><dd>${pct(st.pctileAll)} of history since ${esc(dShort(r.start))} ${esc(r.start.slice(0, 4))}</dd>
        <dt>HIGH</dt><dd>${lvl(st.hiAll.v)} bp · ${esc(dLong(st.hiAll.d))}</dd><dt>LOW</dt><dd>${lvl(st.loAll.v)} bp · ${esc(dLong(st.loAll.d))}</dd>
        <dt>HY − IG</dt><dd>${gl(hyig)}</dd><dt>CCC − B</dt><dd>${gl(ccb)}</dd><dt>SOURCE</dt><dd>ICE BofA via FRED (${esc(r.id)})</dd></dl>
      <div class="cr-ch-h"><b>QUALITY GAPS</b><span class="cr-leg"><span><i style="background:${COLORS[1]}"></i>HY − IG (left)</span><span><i style="background:${COLORS[3]}"></i>CCC − B (right)</span></span></div>${cg.svg}`;
  }
  const plain = (p, what) => (!ok(p) ? "" : p >= 0.5 ? `Wider than ${Math.round(p * 100)}% of the ${what === "history" ? "days in the available history" : "past year's days"}.` : `Tighter than ${100 - Math.round(p * 100)}% of the ${what === "history" ? "days in the available history" : "past year's days"}.`);

  // ---------- CDS detail ----------
  const rangeBtns = () => `<span class="cr-seg">${Object.keys(RANGES).map((k) => `<button type="button" data-range="${k}" aria-pressed="${P.range === k}">${k}</button>`).join("")}</span>`;
  function cdsChart(w, h) {
    const it = itemOf(P.sel), st = it?.stats, hist = P.hist[P.sel];
    if (!st || !hist) return { html: `<div class="cr-load">Loading history…</div>` };
    const pts = hist.points.map((p) => [p[0], p[1]]);
    const from = addDays(st.lastDate, -RANGES[P.range]);
    const series = [{ pts, color: COLORS[0], label: it.name + " 5Y CDS (bp)" }];
    const stk = it.ticker ? P.stock[it.ticker] : null;
    if (stk?.points) series.push({ pts: stk.points, color: COLORS[1], axis: 1, w: 1.1, label: it.ticker });
    const c = lineChart({ w, h, series, from, to: st.lastDate, label: `${it.name} CDS history` });
    P.geo = { ...c.geo, kind: "cds", series };
    const note = it.ticker ? (stk?.loading ? " · loading stock…" : stk?.err ? " · stock price unavailable" : "") : "";
    return { html: `<div class="cr-ch-h"><b>5Y CDS, BP</b>${rangeBtns()}<span class="cr-leg"><span><i style="background:${COLORS[0]}"></i>CDS (left)</span>${it.ticker && stk?.points ? `<span><i style="background:${COLORS[1]}"></i>${esc(it.ticker)} price (right)</span>` : ""}${esc(note)}</span></div>${c.svg}<div class="cr-read" id="crRead">${esc(dLong(st.lastDate))} · <b>${lvl(st.last)}</b> bp</div>` };
  }
  function cdsDetail() {
    const it = itemOf(P.sel), st = it?.stats;
    if (!st) return `<div class="cr-dh"><b>CDS</b></div><p class="dim">${P.snap ? "Select a name with prints." : "Waiting for data…"}</p>`;
    const c = st.chg, w = innerW(pane);
    const fl = [st.thin && "THIN", st.stale && "STALE", st.conv && "CONVERTED"].filter(Boolean);
    return `<div class="cr-dh"><b>CDS</b><span>${esc(it.name)}${it.ticker ? " · " + esc(it.ticker) : ""}</span></div>
      <h1>${esc(it.name)}</h1>
      <div class="cr-big"><b>${lvl(st.last)}</b><span>bp · 5Y · ${esc(dLong(st.lastDate))}</span></div>
      <p class="cr-plain">${esc(plain(st.pctile))}</p>
      <dl class="cr-kv"><dt>1D / 1W / 1M</dt><dd>${[c["1D"], c["1W"], c["1M"]].map((v) => `<span class="${cc(v)}">${chg(v)}</span>`).join(" · ")}</dd>
        <dt>3M / YTD / 1Y</dt><dd>${[c["3M"], c.YTD, c["1Y"]].map((v) => `<span class="${cc(v)}">${chg(v)}</span>`).join(" · ")}</dd>
        <dt>1Y HIGH</dt><dd>${lvl(st.hi.v)} bp · ${esc(dLong(st.hi.d))}</dd><dt>1Y LOW</dt><dd>${lvl(st.lo.v)} bp · ${esc(dLong(st.lo.d))}</dd>
        <dt>1Y %ILE</dt><dd>${pct(st.pctile)} (${ord(Math.round(st.pctile * 100))}) of ${st.yearDays} days</dd>
        <dt>5Y PD</dt><dd>${pd(st.pd5)} <span class="dim">(recovery ${Math.round(it.R * 100)}%)</span></dd>
        <dt>PRINTS 30D</dt><dd>${st.prints30} on ${st.sessions30} session${st.sessions30 === 1 ? "" : "s"}</dd>
        <dt>FLAGS</dt><dd>${fl.length ? fl.join(" · ") : "none"}</dd></dl>
      ${P.full ? "" : `<div class="cr-chart" id="crDChart">${cdsChart(w, 220).html}</div>`}
      <p class="cr-src">${st.conv ? "Latest level backed out of upfront fees (flat-hazard approximation); treat as indicative. " : ""}Source: DTCC public swap data (SEC and CFTC end-of-day files).</p>`;
  }

  // ---------- render ----------
  let sig = "";
  function render() {
    if (!P.active) return;
    const body = P.view === "cds" ? renderCds() : renderBonds();
    root.innerHTML = `<div class="cr"><div class="cr-bar">${bar()}</div>${body}<div class="cr-foot">SOURCE: DTCC PUBLIC SWAP DATA · ICE BOFA VIA FRED</div></div>`;
    if (P.view === "cds" && P.full) drawFull();
    if (P.view === "bonds") drawBondsChart();
    renderDetail();
  }
  function drawFull() {
    const el = root.querySelector("#crFull"); if (!el || !P.snap) return;
    const html = cdsChart(innerW(el), 340).html;
    el.innerHTML = html;
  }
  function renderDetail() {
    if (!P.active) return;
    if (P.view === "bonds") { pane.innerHTML = bondsDetail(); return; }
    pane.innerHTML = cdsDetail();
    if (P.full) drawFull();
  }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function select(id) {
    if (P.view === "bonds") {
      const r = P.bonds?.rows.find((x) => x.id === id); if (!r?.stats) return;
      const i = P.bsel.indexOf(id);
      if (i >= 0 && P.bsel.length > 1 && P.bcur === id) P.bsel.splice(i, 1);
      else if (i < 0) P.bsel = [...P.bsel, id].slice(-6);
      P.bcur = id; if (!P.bsel.includes(id)) P.bcur = P.bsel[P.bsel.length - 1];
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
    loadBonds(true);
  }
  function move(d) {
    const ids = flatIds().filter((id) => (P.view === "cds" ? itemOf(id)?.stats : P.bonds?.rows.find((r) => r.id === id)?.stats)); if (!ids.length) return;
    const cur = P.view === "cds" ? P.sel : P.bcur;
    const i = Math.max(0, Math.min(ids.length - 1, ids.indexOf(cur) + d));
    if (P.view === "bonds") { P.bcur = ids[i]; if (!P.bsel.includes(ids[i])) { P.bsel = [...P.bsel, ids[i]].slice(-6); } save(); render(); }
    else select(ids[i]);
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    const a = at(e, "[data-act]");
    if (a) { if (a.dataset.act === "full") { P.full = !P.full; render(); } else reload(); return; }
    const r = at(e, "[data-range]"); if (r) { P.range = r.dataset.range; save(); render(); return; }
    const tr = at(e, "tr[data-id]"); if (tr) select(tr.dataset.id);
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", (e) => { const r = at(e, "[data-range]"); if (r) { P.range = r.dataset.range; save(); render(); } });
  function hover(e) {
    const hit = at(e, "[data-hit]"), g = P.geo;
    const wrap = e.currentTarget === pane ? pane : root;
    const read = wrap.querySelector("#crRead"), cross = wrap.querySelector(".cr-cross");
    if (!hit || !g || !cross || !read) return;
    const svg = hit.ownerSVGElement, b = svg.getBoundingClientRect(), sx = g.W / b.width;
    const x = (e.clientX - b.left) * sx, t = g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0);
    const iso = new Date(Math.max(g.x0, Math.min(g.x1, t))).toISOString().slice(0, 10);
    cross.innerHTML = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = `${esc(dLong(iso))} · ` + g.series.map((s) => { const p = valAt(s.pts, iso); return p ? `<span style="color:${s.color}">${esc(s.label.replace(/ 5Y CDS \(bp\)$/, ""))}</span> <b>${s.color === COLORS[1] && g.kind === "cds" ? p[1].toFixed(2) : lvl(p[1])}</b>` : ""; }).filter(Boolean).join(" · ");
  }
  root.addEventListener("mousemove", hover);
  pane.addEventListener("mousemove", hover);
  new ResizeObserver(() => { if (P.active && Math.abs(pane.clientWidth - (P.lastPW || 0)) > 24) { P.lastPW = pane.clientWidth; renderDetail(); } }).observe(document.body);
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
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "c" || k === "C") { e.preventDefault(); P.full = !P.full; render(); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
      else if (k === "[" || k === "]") { e.preventDefault(); const ks = Object.keys(RANGES), i = ks.indexOf(P.range); P.range = ks[Math.max(0, Math.min(ks.length - 1, i + (k === "]" ? 1 : -1)))]; save(); render(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
