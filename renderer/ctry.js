/* Tickerkite COUNTRIES page (CTRY). Registers with app.js through window.WirePages.
   Every country's stock market through its US-listed country ETF, in dollars. Two views, switched in the header's
   second row (or 1 / 2):
     TABLE    one table per group (Developed / Emerging / Frontier), click a column header to sort
     RANKING  every country's 1Y return against the US, as bars
   The pane shows one country: its returns, distance from its high, currency, and a price chart against SPY.
   src/ctry.js answers on the "ctry:*" channels. Table and pane styles are shared with the Credit page (renderer/credit.css). */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#ctry"), pane = $("#ctrydetail");
  if (!root || !pane) { console.warn("CTRY page: #ctry or #ctrydetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const GROUPS = ["Developed", "Emerging", "Frontier"];
  const RANGES = { "1Y": 365, "3Y": 1096, "10Y": 3653, MAX: null };
  const ok = (v) => v != null && Number.isFinite(v);
  const pctS = (v, d = 1) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
  const pp = (v) => (!ok(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)} pp`);
  const ud = (v) => (!ok(v) || Math.abs(v) < 5e-5 ? "" : v > 0 ? "up" : "dn");
  const dShort = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const num = (v) => (!ok(v) ? "—" : v >= 1000 ? Math.round(v).toLocaleString("en-US") : v >= 100 ? v.toFixed(1) : v.toFixed(2));
  const med = (v) => (!ok(v) ? "—" : pctS(v));

  const COLS = [ // key, header, tooltip, numeric, value
    ["sym", "CODE", "The US-listed ETF", false], ["name", "COUNTRY", "", false],
    ["d1", "1D", "Return in US dollars", true], ["m1", "1M", "Return in US dollars", true], ["ytd", "YTD", "Return in US dollars since the last close of last year", true],
    ["y1", "1Y", "Total return in US dollars over one year", true], ["vsUS", "VS US", "1Y return minus the S&P 500 (SPY), in percentage points", true],
    ["fx1", "FX 1Y", "The local currency against the dollar over a year; + = local currency stronger", true],
    ["dd", "BELOW HIGH", "Distance below the all-time high (total return)", true], ["pctile", "%ILE", "How unusual that distance is: deeper than this share of the ETF's own weeks", true]
  ];
  const val = (r, k) => (k === "fx1" ? r.fx?.y1 : r[k]);

  const P = { active: false, view: "table", sym: null, sortKey: "y1", sortDir: -1, range: "3Y", status: null, snap: null, err: null, det: {}, lastW: 0, geo: null };
  try { const s = JSON.parse(localStorage.getItem("wire.ctry") || "{}"); P.view = s.view || P.view; P.sym = s.sym || null; P.sortKey = s.sortKey || P.sortKey; P.sortDir = s.sortDir || P.sortDir; P.range = s.range || P.range; } catch {}
  const save = () => { try { localStorage.setItem("wire.ctry", JSON.stringify({ view: P.view, sym: P.sym, sortKey: P.sortKey, sortDir: P.sortDir, range: P.range })); } catch {} };

  // ---------- data ----------
  async function loadSnap() {
    try { P.snap = await call("ctry:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    const s = P.snap;
    if (s?.ready && (!P.sym || !s.rows.some((r) => r.sym === P.sym))) P.sym = order()[0] || s.rows[0]?.sym || null;
    chrome(); render(); loadDetail();
  }
  async function loadDetail() {
    if (!P.active || !P.sym || P.det[P.sym]) { renderDetail(); return; }
    renderDetail();
    const sym = P.sym;
    try { P.det[sym] = await call("ctry:detail", sym); } catch (e) { P.det[sym] = { error: e.message }; }
    renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    // reload the snapshot when prices or the long history finish, and when nothing is shown yet
    if ((was?.loading && !st.loading) || (was?.history && !st.history) || !P.snap?.ready) { if (was?.history && !st.history) P.det = {}; loadSnap(); }
    else renderBar();
  }

  // ---------- ordering ----------
  // sortDir -1 = largest first (the default for numbers), 1 = smallest first; for the text columns 1 = A to Z
  function sortRows(rows) {
    const k = P.sortKey, d = P.sortDir, text = k === "sym" || k === "name";
    return rows.slice().sort((a, b) => {
      const x = val(a, k), y = val(b, k);
      if (text) return d * String(x).localeCompare(String(y));
      if (!ok(x) && !ok(y)) return 0;
      if (!ok(x)) return 1;
      if (!ok(y)) return -1;
      return d === -1 ? y - x : x - y;
    });
  }
  const byGroup = (g) => sortRows((P.snap?.rows || []).filter((r) => r.group === g));
  const ranking = () => (P.snap?.rows || []).filter((r) => r.sym !== "SPY" && ok(r.vsUS)).sort((a, b) => b.vsUS - a.vsUS);
  const order = () => (P.view === "ranking" ? ranking() : GROUPS.flatMap(byGroup)).map((r) => r.sym);

  // ---------- header ----------
  function chrome() {
    const wc = window.WireChrome, st = P.status, s = P.snap;
    if (!wc) return;
    wc.title?.("ctry", P.view === "table" ? "COUNTRIES, STOCK MARKETS IN USD" : "COUNTRIES, 1Y RETURN VS THE US");
    wc.tools?.("ctry", [["table", "TABLE"], ["ranking", "RANKING"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("ctry", st?.loading ? `LOADING ${st.done}/${st.of}` : st?.builtAt || s?.pricesAt || null);
    const up = s?.ready ? s.rows.filter((r) => ok(r.y1) && r.y1 > 0).length : 0, n = s?.ready ? s.rows.filter((r) => ok(r.y1)).length : 0;
    wc.status?.("ctry", s?.ready ? `${up}/${n} UP OVER 1Y` : "");
  }
  function progress() {
    const st = P.status, bits = [];
    if (st?.loading) bits.push(`Loading prices: ${st.done} of ${st.of} symbols`);
    if (st?.history && !st.loading) bits.push("loading long history (highs, total returns)");
    return bits.length ? `<span class="cr-spin"></span>${esc(bits.join(" · "))}` : "";
  }
  const bar = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = bar(); }
  const foot = () => `<div class="cr-foot"><span>${P.snap?.ready ? `${P.snap.rows.length} COUNTRIES` : "COUNTRIES"}</span><span>YAHOO FINANCE · COUNTRY ETFS IN USD</span></div>`;

  // ---------- TABLE ----------
  function head() {
    return `<thead><tr>${COLS.map(([k, h, tip, n]) => {
      const on = P.sortKey === k, arrow = on ? (P.sortDir === -1 ? " ▼" : " ▲") : "";
      return `<th class="${n ? "n " : ""}${k === "sym" ? "cd " : ""}ct-sort${on ? " on" : ""}" data-sort="${k}" title="${esc(tip ? tip + ". Click to sort." : "Click to sort.")}">${h}${arrow}</th>`;
    }).join("")}</tr></thead>`;
  }
  function trow(r) {
    return `<tr data-sym="${esc(r.sym)}"${r.sym === P.sym ? ' class="sel"' : ""}><td class="cd">${esc(r.sym)}</td><td class="nm" title="${esc(r.name)}">${esc(r.name)}</td>`
      + `<td class="n ${ud(r.d1)}">${pctS(r.d1)}</td><td class="n ${ud(r.m1)}">${pctS(r.m1)}</td><td class="n ${ud(r.ytd)}">${pctS(r.ytd)}</td>`
      + `<td class="n lv ${ud(r.y1)}">${pctS(r.y1)}</td><td class="n ${ud(r.vsUS)}">${r.sym === "SPY" ? "—" : pp(r.vsUS)}</td>`
      + `<td class="n ${ud(r.fx?.y1)}" title="${r.fx ? esc(`${r.fx.ccy}: ${r.fx.y1 == null ? "no data" : r.fx.y1 > 0 ? "stronger" : "weaker"} against the dollar over a year`) : "The US has no currency row"}">${r.fx ? pctS(r.fx.y1) : "—"}</td>`
      + `<td class="n ${ud(r.dd)}" title="${r.ddDate ? "All-time high " + esc(dShort(r.ddDate)) : "Waiting for the long history"}">${ok(r.dd) ? (r.dd > -5e-4 ? "AT HIGH" : pctS(r.dd)) : "…"}</td>`
      + `<td class="n" title="${ok(r.pctile) ? `Deeper than ${Math.round(r.pctile * 100)}% of its own weeks` : ""}">${ok(r.pctile) ? Math.round(r.pctile * 100) : "—"}</td></tr>`;
  }
  function tableView() {
    const g = P.snap.groups;
    return GROUPS.map((name) => {
      const rows = byGroup(name), st = g[name];
      if (!rows.length) return "";
      return `<section class="cr-grp"><h3>${name.toUpperCase()} <span class="ct-sum">${rows.length} countries · median 1Y <b class="${ud(st.med1y)}">${med(st.med1y)}</b> · median below high <b class="${ud(st.medDd)}">${med(st.medDd)}</b> · ${st.up} of ${st.withY1} up over 1Y</span></h3>`
        + `<table class="cr-tab ct-tab"><colgroup><col class="c-cd"><col><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-lv"><col class="c-lv"><col class="c-lv"><col class="c-n"></colgroup>${head()}<tbody>${rows.map(trow).join("")}</tbody></table></section>`;
    }).join("")
      + `<p class="cr-note">Each country is shown through its US-listed ETF, a proxy for the local market: it holds the large and mid-size stocks of one country and can differ from the local index. Returns are in US dollars, so they include the currency's move. 1Y, YTD and the high use total return (dividends included) where Yahoo has the dividend history, price only otherwise. FX 1Y is the local currency against the dollar: + means the local currency got stronger. BELOW HIGH is the distance under the ETF's all-time high; %ILE says how unusual that distance is, as the share of the ETF's own weeks that were closer to a high. Some ETFs are young, so their history is short.</p>`;
  }

  // ---------- RANKING ----------
  function rankingView() {
    const rows = ranking();
    if (!rows.length) return `<p class="dim">No 1Y returns yet.</p>`;
    const lo = Math.min(0, ...rows.map((r) => r.vsUS)), hi = Math.max(0, ...rows.map((r) => r.vsUS)), span = hi - lo || 1, z = (-lo / span) * 100;
    const bars = rows.map((r) => {
      const w = (Math.abs(r.vsUS) / span) * 100, left = r.vsUS >= 0 ? z : z - w;
      return `<div class="ct-rk${r.sym === P.sym ? " sel" : ""}" data-sym="${esc(r.sym)}"><span class="cd">${esc(r.sym)}</span><span class="nm">${esc(r.name)}</span>`
        + `<span class="ct-trk"><i class="ct-z" style="left:${z.toFixed(2)}%"></i><i class="ct-b ${r.vsUS >= 0 ? "up" : "dn"}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%"></i></span>`
        + `<span class="n ${ud(r.vsUS)}">${pp(r.vsUS)}</span><span class="n dim" title="1Y return in US dollars">${pctS(r.y1)}</span></div>`;
    }).join("");
    const spy = P.snap.rows.find((r) => r.sym === "SPY");
    return `<section class="cr-grp"><h3>1Y RETURN VS THE US <span class="ct-sum">gap to SPY${spy ? ` (${pctS(spy.y1)})` : ""} in percentage points · ${rows.filter((r) => r.vsUS > 0).length} of ${rows.length} beat it</span></h3><div class="ct-rank">${bars}</div></section>`
      + `<p class="cr-note">Bars show each country's 1Y return in US dollars minus the US's (SPY), so a bar to the right beat the US. The grey figure is the country's own 1Y return.</p>`;
  }

  // ---------- chart ----------
  const niceStep = (raw) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; };
  const fmtAx = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : Math.abs(v) >= 20 ? v.toFixed(0) : v.toFixed(1));
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(240, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  /** o: { w, h, series: [{ pts: [[ms, v]], color, label }] }. Value axis on the right, last value tagged. Geometry goes to P.geo. */
  function lineChart(o) {
    const W = o.w, H = o.h, pl = 8, pr = 48, pt = 8, pb = 20, pw = W - pl - pr, ph = H - pt - pb;
    const all = o.series.flatMap((s) => s.pts);
    if (all.length < 2) return "";
    const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), X = (ms) => pl + ((ms - x0) / Math.max(1, x1 - x0)) * pw;
    let lo = Math.min(...all.map((p) => p[1])), hi = Math.max(...all.map((p) => p[1]));
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    let g = "";
    const step = niceStep((hi - lo) / 4);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="cr-gl"/><text x="${pl + pw + 6}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${fmtAx(v)}</text>`; }
    const span = (x1 - x0) / 864e5;
    if (span > 1500) {
      const y0 = new Date(x0).getUTCFullYear() + 1, y1 = new Date(x1).getUTCFullYear(), every = Math.max(1, Math.ceil((y1 - y0 + 1) / 6));
      for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) g += `<text x="${X(Date.UTC(y, 0, 1)).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="cr-ax">${y}</text>`;
    } else {
      const every = span > 500 ? 4 : span > 200 ? 2 : 1;
      for (let d = new Date(Date.UTC(new Date(x0).getUTCFullYear(), new Date(x0).getUTCMonth() + 1, 1)); d.getTime() < x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
        if (d.getUTCMonth() % every === 0) g += `<text x="${X(d.getTime()).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="cr-ax">${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}</text>`;
      }
    }
    for (const s of o.series) if (s.pts.length > 1) g += `<path d="${s.pts.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.4}" stroke-linejoin="round"/>`;
    const lp = o.series[0].pts.at(-1), y = Y(lp[1]);
    g += `<rect x="${pl + pw + 1}" y="${(y - 7).toFixed(1)}" width="${pr - 2}" height="14" fill="${o.series[0].color}" rx="1"/><text x="${pl + pw + 5}" y="${(y + 3.5).toFixed(1)}" class="cr-tag">${fmtAx(lp[1])}</text>`;
    P.geo = { pl, pw, pt, ph, x0, x1, W, series: o.series };
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="cr-svg" role="img" aria-label="${esc(o.label || "chart")}">${g}<g class="cr-cross"></g><rect data-hit="1" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  }
  const valAt = (pts, ms) => { let lo = 0, hi = pts.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= ms) { ans = pts[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  /** Rebase both series to 100 at the same start: the later of the window start and the country's first week. */
  function chartSeries(d) {
    const own = (d.pts || []).map(([i, v]) => [dayMs(i), v]), spy = (d.spy || []).map(([i, v]) => [dayMs(i), v]);
    if (own.length < 2) return null;
    const last = own[own.length - 1][0], days = RANGES[P.range];
    const start = Math.max(own[0][0], days == null ? 0 : last - days * 864e5);
    const reb = (pts) => { const base = valAt(pts, start) || pts.find((p) => p[0] >= start); if (!base) return []; return pts.filter((p) => p[0] >= start).map(([t, v]) => [t, (v / base[1]) * 100]); };
    return { own: reb(own), spy: reb(spy), start };
  }
  const seg = (list, cur, attr) => `<span class="cr-seg">${list.map((k) => `<button type="button" ${attr}="${k}" aria-pressed="${cur === k}">${k}</button>`).join("")}</span>`;

  // ---------- pane ----------
  function detail() {
    const s = P.snap, r = s?.rows.find((x) => x.sym === P.sym);
    if (!r) return `<p class="dim">Pick a country.</p>`;
    const d = P.det[r.sym];
    let top = `<div class="cr-crumb"><b>${esc(r.sym)}</b> · ${esc(r.group.toUpperCase())}</div><h1>${esc(r.name)}</h1>`
      + `<div class="cr-big"><b class="${ud(r.y1)}">${pctS(r.y1)}</b><span>1Y IN USD</span></div>`;
    const dd = ok(r.dd) ? (r.dd > -5e-4 ? "at its all-time high" : `${pctS(r.dd)} <span class="dim">from the high of ${esc(dShort(r.ddDate))}</span>`) : `<span class="dim">loading history…</span>`;
    top += `<dl class="cr-kv"><dt>LAST</dt><dd>${num(r.last)} <span class="dim">${esc(r.sym)} · ${esc(dShort(r.asOf))}</span></dd>`
      + `<dt>1D · 1W · 1M</dt><dd><span class="${ud(r.d1)}">${pctS(r.d1)}</span> · <span class="${ud(r.w1)}">${pctS(r.w1)}</span> · <span class="${ud(r.m1)}">${pctS(r.m1)}</span></dd>`
      + `<dt>3M · YTD</dt><dd><span class="${ud(r.m3)}">${pctS(r.m3)}</span> · <span class="${ud(r.ytd)}">${pctS(r.ytd)}</span></dd>`
      + `<dt>3Y</dt><dd class="${ud(r.y3)}">${pctS(r.y3)}</dd>`
      + `<dt>VS US 1Y</dt><dd class="${ud(r.vsUS)}">${r.sym === "SPY" ? "—" : pp(r.vsUS)}</dd>`
      + `<dt>BELOW HIGH</dt><dd class="${ud(r.dd)}">${dd}</dd>`
      + `<dt>%ILE</dt><dd>${ok(r.pctile) ? `${Math.round(r.pctile * 100)} <span class="dim">deeper than ${Math.round(r.pctile * 100)}% of its weeks</span>` : "—"}</dd></dl>`;
    if (r.fx) {
      const f = r.fx;
      top += `<h4>CURRENCY</h4><dl class="cr-kv"><dt>${esc(f.ccy)}</dt><dd>${num(f.perUSD)} <span class="dim">${esc(f.ccy)} per US dollar</span></dd>`
        + `<dt>VS USD 1Y</dt><dd class="${ud(f.y1)}">${pctS(f.y1)} <span class="dim">${!ok(f.y1) ? "" : f.y1 > 0 ? "local currency stronger" : f.y1 < 0 ? "local currency weaker" : "unchanged"}</span></dd>`
        + `<dt>LOCAL 1Y</dt><dd class="${ud(r.local1y)}">${pctS(r.local1y)} <span class="dim">return in ${esc(f.ccy)}</span></dd></dl>`;
    } else if (r.sym === "SPY") top += `<p class="cr-src">The US is the base: no currency adjustment.</p>`;
    top += `<div class="cr-chart" id="ctChart">${chartBlock(d, r)}</div>`;
    return top;
  }
  function chartBlock(d, r) {
    const head = `<div class="cr-ch-h"><h4>PRICE, REBASED TO 100</h4>${seg(Object.keys(RANGES), P.range, "data-range")}</div>`;
    if (!d) return `${head}<div class="cr-load">Loading history…</div>`;
    if (d.error) return `${head}<p class="cr-src">${esc(d.error)}</p>`;
    const cs = chartSeries(d);
    if (!cs) return `${head}<p class="cr-src">Not enough history for a chart.</p>`;
    const series = [{ pts: cs.own, color: "var(--accent)", label: r.sym }];
    if (r.sym !== "SPY" && cs.spy.length > 1) series.push({ pts: cs.spy, color: "var(--warn)", label: "SPY", w: 1.1 });
    const w = innerW(pane);
    return `${head}<div class="cr-leg"><span><i style="background:var(--accent)"></i>${esc(r.name)} (${esc(r.sym)})</span>${series.length > 1 ? `<span><i style="background:var(--warn)"></i>United States (SPY)</span>` : ""}</div>`
      + `${lineChart({ w, h: 190, series, label: `${r.name} price against SPY` })}<div class="cr-read"></div><p class="cr-src">Adjusted for dividends (total return), in US dollars, weekly.</p>`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.loading) return `<div class="cr-empty"><p>Couldn't load countries: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 12 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">The first visit loads five years of daily prices for about 45 country ETFs and their currencies, then the long history.</p>`;
    }
    const warn = s.missing?.length ? `<p class="cr-note">No data right now for: ${esc(s.missing.join(", "))}.</p>` : "";
    return (P.view === "ranking" ? rankingView() : tableView()) + warn;
  }
  function render() {
    if (!P.active) return;
    const top = root.scrollTop;
    root.innerHTML = `<div class="cr ct">${bar()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    root.scrollTop = top;
    renderDetail();
    P.lastW = root.clientWidth;
  }
  function renderDetail() { if (P.active) pane.innerHTML = `<div class="cr-pane ct-pane">${P.snap?.ready ? detail() : `<p class="dim">Waiting for prices…</p>`}</div>`; }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) { if (P.view === v) return; P.view = v; save(); chrome(); render(); root.scrollTop = 0; }
  function pick(sym) { P.sym = sym; save(); render(); loadDetail(); }
  function move(d) {
    const list = order();
    if (!list.length) return;
    pick(list[Math.max(0, Math.min(list.length - 1, list.indexOf(P.sym) + d))]);
    root.querySelector("tr.sel,.ct-rk.sel")?.scrollIntoView({ block: "nearest" });
  }
  function reload() { call("ctry:reload").catch(() => {}); P.err = null; P.det = {}; setTimeout(() => call("ctry:status").then(onStatus).catch(() => {}), 300); }
  function onClick(e) {
    const v = at(e, "[data-view]"); if (v) return setView(v.dataset.view);
    if (at(e, "[data-act]")) return reload();
    const rg = at(e, "[data-range]"); if (rg) { P.range = rg.dataset.range; save(); renderDetail(); return; }
    const so = at(e, "[data-sort]");
    if (so) { const k = so.dataset.sort; if (P.sortKey === k) P.sortDir = -P.sortDir; else { P.sortKey = k; P.sortDir = k === "sym" || k === "name" ? 1 : -1; } save(); render(); return; }
    const r = at(e, "[data-sym]"); if (r) pick(r.dataset.sym);
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  function hover(e) {
    const hit = at(e, "[data-hit]"); if (!hit || !P.geo) return;
    const g = P.geo, box = hit.closest(".cr-chart"), read = box?.querySelector(".cr-read"), cross = hit.ownerSVGElement.querySelector(".cr-cross"); if (!read || !cross) return;
    const b = hit.ownerSVGElement.getBoundingClientRect(), x = (e.clientX - b.left) * (g.W / b.width);
    const ms = Math.max(g.x0, Math.min(g.x1, g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0)));
    cross.innerHTML = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = `${esc(dShort(new Date(ms).toISOString().slice(0, 10)))} · ` + g.series.map((s) => { const p = valAt(s.pts, ms); return p ? `<span style="color:${s.color}">${esc(s.label)}</span> <b>${p[1].toFixed(1)}</b>` : ""; }).filter(Boolean).join(" · ");
  }
  root.addEventListener("mousemove", hover);
  pane.addEventListener("mousemove", hover);
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth + pane.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("ctry:update", onStatus);

  (window.WirePages ||= {}).ctry = {
    show() { P.active = true; chrome(); render(); call("ctry:status").then(onStatus).catch(() => {}); loadSnap(); },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (k === "1") { e.preventDefault(); setView("table"); }
      else if (k === "2") { e.preventDefault(); setView("ranking"); }
      else if (k === "v" || k === "V") { e.preventDefault(); setView(P.view === "table" ? "ranking" : "table"); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
