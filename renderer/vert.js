/* Tickerkite VERTICALS page (VERT). Registers with app.js through window.WirePages.
   Demand scorecards for eight industry verticals, built from free government series on FRED. Two views, switched in the
   header's second row (or 1 / 2):
     BOARD    one row per vertical (score 0–100, change over 3 months, best and worst signal) and, under it, the selected
              vertical's signals with the latest reading, 1Y change, percentile and decile against the series' own history
     SIGNALS  every signal of every vertical in one list, strongest first
   The pane on the right shows the selected signal: its chart (5Y / 10Y / MAX, recessions shaded), why it matters and a link to FRED.
   Keys: ↑ ↓ move through signals, ← → change vertical, 1 / 2 views, R reload. src/vert.js answers on the "vert:*" channels;
   table and pane styles are shared with the Credit page (renderer/credit.css). */
(() => {
  const api = window.wire;
  const $ = (s) => document.querySelector(s);
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const call = (ch, ...a) => (api?.page ? api.page.invoke(ch, ...a) : Promise.reject(new Error("Run this page inside the Tickerkite app.")));
  const root = $("#vert"), pane = $("#vertdetail");
  if (!root || !pane) { console.warn("VERT page: #vert or #vertdetail is missing from index.html"); return; }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ok = (v) => v != null && Number.isFinite(v);
  const dMon = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : "—");
  const dLong = (iso) => (iso ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}` : "—");
  const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
  const addDays = (iso, n) => new Date(dayMs(iso) + n * 864e5).toISOString().slice(0, 10);
  const ord = (n) => { const r = Math.round(n), s = ["th", "st", "nd", "rd"], v = r % 100; return r + (s[(v - 20) % 10] || s[v] || s[0]); };
  const sgn = (v, d = 1) => (!ok(v) ? "—" : `${v > 0.05 * Math.pow(10, -d + 1) ? "+" : v < -0.05 * Math.pow(10, -d + 1) ? "−" : ""}${Math.abs(v).toFixed(d)}`);
  const RANGES = { "5Y": 5 * 366, "10Y": 10 * 366, MAX: null };

  const P = { active: false, view: "board", vid: null, sid: null, range: "10Y", snap: null, status: null, err: null, det: {}, geo: null, lastW: 0 };
  try { const s = JSON.parse(localStorage.getItem("wire.vert") || "{}"); P.view = s.view || P.view; P.vid = s.vid || null; P.sid = s.sid || null; P.range = RANGES[s.range] !== undefined ? s.range : P.range; } catch {}
  const save = () => { try { localStorage.setItem("wire.vert", JSON.stringify({ view: P.view, vid: P.vid, sid: P.sid, range: P.range })); } catch {} };

  // ---------- numbers and colors ----------
  /** 0–100 → red, grey, green (the same ramp for score bars and badges). */
  function color(p) {
    if (!ok(p)) return "#4a4f57";
    const A = [192, 57, 43], B = [138, 143, 152], C = [63, 157, 90], t = Math.max(0, Math.min(1, p / 100));
    const [x, y, k] = t < 0.5 ? [A, B, t * 2] : [B, C, (t - 0.5) * 2];
    return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",")})`;
  }
  const inkOn = (p) => ok(p) && p > 35 && p < 65;
  function val(v, unit) {
    if (!ok(v)) return "—";
    if (unit === "% y/y") return `${sgn(v, 1)}%`;
    const a = Math.abs(v), t = a >= 1000 ? Math.round(v).toLocaleString("en-US") : a >= 100 ? v.toFixed(1) : v.toFixed(2);
    return unit === "%" ? `${t}%` : unit && unit !== "index" ? `${t} <span class="dim">${esc(unit)}</span>` : t;
  }
  const valPlain = (v, unit) => val(v, unit).replace(/<[^>]*>/g, "");
  function chg(r) {
    if (!ok(r.chg12)) return "—";
    return r.chgKind === "abs" ? `${sgn(r.chg12, 2)}${r.unit === "%" ? " pt" : ""}` : `${sgn(r.chg12, 1)}%`;
  }
  const bar = (p) => `<span class="vt-bar"><i style="width:${ok(p) ? Math.max(1, Math.round(p)) : 0}%;background:${color(p)}"></i></span>`;
  const dec = (r) => (ok(r.decile) ? `<span class="vt-dec${inkOn(r.pct) ? " ink" : ""}" style="background:${color(r.pct)}">D${r.decile}</span>` : "");
  const arrow = (d) => (!ok(d) ? `<span class="dim">–</span>` : d > 3 ? `<span class="up" title="Better than 3 months ago">▲ ${sgn(d, 0)}</span>` : d < -3 ? `<span class="dn" title="Worse than 3 months ago">▼ ${sgn(d, 0)}</span>` : `<span class="dim" title="About the same as 3 months ago">▬ ${sgn(d, 0)}</span>`);
  const score = (v) => (ok(v) ? Math.round(v) : "—");

  const verts = () => P.snap?.verticals || [];
  const curV = () => verts().find((v) => v.id === P.vid) || verts()[0] || null;
  const allRows = () => verts().flatMap((v) => v.series.map((r) => ({ ...r, vid: v.id, vname: v.name })));
  const listNow = () => (P.view === "signals" ? allRows().filter((r) => !r.error).sort((a, b) => (ok(b.pct) ? b.pct : -1) - (ok(a.pct) ? a.pct : -1)) : (curV()?.series || []).map((r) => ({ ...r, vid: curV().id })));
  const selRow = () => allRows().find((r) => r.id === P.sid && (P.view === "signals" || r.vid === P.vid)) || allRows().find((r) => r.id === P.sid);

  // ---------- data ----------
  async function loadSnap() {
    try { P.snap = await call("vert:snapshot"); P.err = P.snap?.error || null; } catch (e) { P.err = e.message; }
    if (P.snap?.ready) {
      if (!verts().some((v) => v.id === P.vid)) P.vid = verts()[0]?.id || null;
      const l = listNow();
      if (!l.some((r) => r.id === P.sid)) P.sid = l[0]?.id || null;
    }
    chrome(); render(); loadDetail();
  }
  const dkey = () => `${selRow()?.vid || P.vid}:${P.sid}`;
  async function loadDetail() {
    if (!P.active || !P.sid || !P.snap?.ready) { renderDetail(); return; }
    const k = dkey();
    if (P.det[k]) { renderDetail(); return; }
    renderDetail();
    try { P.det[k] = await call("vert:series", P.sid, selRow()?.vid || P.vid); } catch (e) { P.det[k] = { error: e.message, points: [] }; }
    renderDetail();
  }
  function onStatus(st) {
    const was = P.status;
    P.status = st;
    chrome();
    if (!P.active) return;
    if ((was?.building && !st.building) || !P.snap?.ready) { P.det = {}; loadSnap(); } else renderBar();
  }

  // ---------- header ----------
  function chrome() {
    const wc = window.WireChrome, st = P.status, s = P.snap;
    if (!wc) return;
    wc.title?.("vert", P.view === "board" ? "VERTICALS, DEMAND SCORECARDS" : "VERTICALS, ALL SIGNALS");
    wc.tools?.("vert", [["board", "BOARD"], ["signals", "SIGNALS"]].map(([v, l]) => `<button type="button" role="tab" data-view="${v}" aria-selected="${P.view === v}">${l}</button>`).join(""));
    wc.pulled?.("vert", st?.building ? `READING FRED ${st.done}/${st.of}` : st?.builtAt || s?.at || null);
    wc.status?.("vert", s?.ready && ok(s.overall?.score) ? `OVERALL ${score(s.overall.score)}` : "");
  }
  function progress() {
    const st = P.status;
    if (st?.building) return `<span class="cr-spin"></span>Reading FRED: ${st.done} of ${st.of} series`;
    const n = Object.keys(st?.errors || {}).length;
    return n ? `<span class="cr-warn">${n} series failed to load (${esc(Object.values(st.errors)[0])})</span><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button>` : "";
  }
  const barHtml = () => `<div class="cr-bar"><span class="cr-prog">${progress()}</span></div>`;
  function renderBar() { const b = root.querySelector(".cr-bar"); if (b) b.outerHTML = barHtml(); }
  function foot() {
    const dates = allRows().map((r) => r.date).filter(Boolean).sort();
    return `<div class="cr-foot"><span>${dates.length ? `LATEST READING ${esc(dLong(dates.at(-1)).toUpperCase())}` : "VERTICALS"}</span><span>FRED · U.S. CENSUS, BLS, FEDERAL RESERVE AND OTHERS</span></div>`;
  }

  // ---------- tables ----------
  function overall() {
    const o = P.snap.overall;
    return `<div class="vt-top"><div class="cr-big"><b style="color:${color(o.score)}">${score(o.score)}</b><span>OVERALL, 0–100</span>${ok(o.change) ? `<i class="${o.change > 0.5 ? "up" : o.change < -0.5 ? "dn" : "dim"}">${sgn(o.change, 1)} vs 3 months ago</i>` : ""}</div>
      <p class="vt-sub">The average of the eight vertical scores. 50 is typical for each series' own history; higher means demand is stronger than usual for that industry.</p></div>`;
  }
  function vertTable() {
    const rows = verts().map((v) => {
      const sig = (x) => (x ? `<span title="${esc(x.name)}">${esc(x.name)}</span> <b style="color:${color(x.pct)}">${Math.round(x.pct)}</b>` : "—");
      const flags = [v.stale ? `${v.stale} STALE` : "", v.failed ? `${v.failed} MISSING` : ""].filter(Boolean).join(" · ");
      return `<tr data-v="${esc(v.id)}"${v.id === P.vid ? ' class="sel"' : ""}><td class="nm"><span class="nmt" title="${esc(v.blurb)}">${esc(v.name)}</span>${flags ? `<span class="cr-bd bad" title="Stale or missing series are kept out of the score">${flags}</span>` : ""}</td>`
        + `<td class="n"><b class="vt-score" style="color:${color(v.score)}">${score(v.score)}</b></td><td>${bar(v.score)}</td><td class="n">${arrow(v.change)}</td>`
        + `<td class="vt-sig">${sig(v.best)}</td><td class="vt-sig">${sig(v.worst)}</td></tr>`;
    }).join("");
    return `<section class="cr-grp"><h3>VERTICALS</h3><table class="cr-tab vt-vt"><colgroup><col><col class="c-n"><col class="vt-bc"><col class="c-lv"><col class="vt-sc"><col class="vt-sc"></colgroup>
      <thead><tr><th>VERTICAL</th><th class="n">SCORE</th><th></th><th class="n" title="Change in the score against 3 months ago, same series">3M</th><th>BEST SIGNAL</th><th>WORST SIGNAL</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }
  function sigRow(r, withV) {
    if (r.error) return `<tr data-sid="${esc(r.id)}" data-v="${esc(r.vid || "")}"${r.id === P.sid ? ' class="sel"' : ""}><td class="nm"><span class="nmt">${esc(r.name)}</span></td>${withV ? "<td></td>" : ""}<td class="n dim" colspan="6">${esc(r.error)}</td></tr>`;
    const cls = [r.id === P.sid && (!withV || r.vid === selRow()?.vid) ? "sel" : "", r.stale ? "stale" : ""].filter(Boolean).join(" ");
    const stale = r.stale ? `<span class="cr-bd bad" title="No update in more than twice its normal gap: left out of the score">STALE</span>` : "";
    return `<tr data-sid="${esc(r.id)}" data-v="${esc(r.vid || "")}"${cls ? ` class="${cls}"` : ""}><td class="nm" title="${esc(r.name)}"><span class="nmt">${esc(r.name)}</span>${r.direction < 0 ? `<span class="cr-bd" title="Lower is better for the industry (a cost or a drag)">COST</span>` : ""}${stale}</td>`
      + (withV ? `<td class="dim vt-vn">${esc(r.vname)}</td>` : "")
      + `<td class="n">${val(r.last, r.unit)}</td><td class="n dim">${esc(dMon(r.date))}</td><td class="n" title="Change in the underlying figure over 12 months">${chg(r)}</td><td>${bar(r.stale ? null : r.pct)}</td><td class="n">${r.stale ? "" : dec(r)}</td><td class="n">${r.stale ? "" : arrow(r.trend)}</td></tr>`;
  }
  const sigHead = (withV) => `<colgroup><col>${withV ? '<col class="vt-vc">' : ""}<col class="vt-lc"><col class="c-n"><col class="c-n"><col class="vt-bc"><col class="c-n"><col class="c-lv"></colgroup>
    <thead><tr><th>SIGNAL</th>${withV ? "<th>VERTICAL</th>" : ""}<th class="n">LATEST</th><th class="n">AS OF</th><th class="n" title="Change over 12 months">1Y</th><th title="Where the latest reading sits in the series' own history, adjusted so that higher is better for the industry">PERCENTILE</th><th class="n">DECILE</th><th class="n" title="Change in percentile against 3 months ago">3M</th></tr></thead>`;
  function boardView() {
    const v = curV();
    const rows = v ? v.series.map((r) => sigRow({ ...r, vid: v.id }, false)).join("") : "";
    return `${overall()}${vertTable()}
      <section class="cr-grp"><h3>${esc(v?.name.toUpperCase() || "")} · SIGNALS</h3><table class="cr-tab vt-st">${sigHead(false)}<tbody>${rows}</tbody></table></section>
      <p class="cr-note">${esc(v?.blurb || "")} Each signal is ranked against its own history: PERCENTILE 100 is the best reading on record for the industry and 0 the worst, so a falling cost (such as wages or diesel, tagged COST) scores high. A vertical's score is the average of its signals' percentiles. Signals with no update in twice their normal gap are tagged STALE and left out. ← → switch vertical, ↑ ↓ move through signals.</p>`;
  }
  function signalsView() {
    const rows = listNow().map((r) => sigRow(r, true)).join("");
    return `<section class="cr-grp"><h3>ALL SIGNALS · STRONGEST FIRST</h3><table class="cr-tab vt-st">${sigHead(true)}<tbody>${rows}</tbody></table></section>
      <p class="cr-note">Every signal from every vertical, ranked by how good today's reading is against the series' own history. Stale series are shown but not ranked in the score.</p>`;
  }

  // ---------- chart ----------
  const niceStep = (raw) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; };
  const innerW = (el) => { const cs = getComputedStyle(el); return Math.max(240, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); };
  function lineChart({ w, h, pts, from, to, spans, median, unit, label }) {
    const pl = 8, pr = 52, pt = 8, pb = 20, pw = w - pl - pr, ph = h - pt - pb;
    const x0 = dayMs(from), x1 = dayMs(to), X = (iso) => pl + ((dayMs(iso) - x0) / Math.max(1, x1 - x0)) * pw;
    const win = pts.filter(([d]) => d >= from && d <= to);
    if (win.length < 2) return `<p class="dim">Not enough history in this range.</p>`;
    let lo = Math.min(...win.map((p) => p[1])), hi = Math.max(...win.map((p) => p[1]));
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    let g = "";
    for (const [a, b] of spans || []) {
      const xa = Math.max(pl, X(a < from ? from : a)), xb = Math.min(pl + pw, X(b > to ? to : b));
      if (b >= from && a <= to && xb > xa) g += `<rect x="${xa.toFixed(1)}" y="${pt}" width="${(xb - xa).toFixed(1)}" height="${ph}" class="cr-rec"/>`;
    }
    const fmtAx = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : Math.abs(v) >= 20 ? v.toFixed(0) : v.toFixed(1));
    const step = niceStep((hi - lo) / 4);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Y(v).toFixed(1); g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="${Math.abs(v) < step / 1e3 && unit === "% y/y" ? "vt-zero" : "cr-gl"}"/><text x="${pl + pw + 6}" y="${(+y + 3).toFixed(1)}" class="cr-ax">${fmtAx(v)}</text>`; }
    if (ok(median) && median > lo && median < hi) g += `<line x1="${pl}" x2="${pl + pw}" y1="${Y(median).toFixed(1)}" y2="${Y(median).toFixed(1)}" class="vt-med"/><text x="${pl + 3}" y="${(Y(median) - 3).toFixed(1)}" class="cr-ax">MEDIAN</text>`;
    const span = (x1 - x0) / 864e5, y0 = new Date(x0).getUTCFullYear() + 1, y1 = new Date(x1).getUTCFullYear(), every = Math.max(1, Math.ceil((y1 - y0 + 1) / (span > 3000 ? 8 : 6)));
    for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) g += `<text x="${X(`${y}-01-01`).toFixed(1)}" y="${h - 5}" text-anchor="middle" class="cr-ax">${y}</text>`;
    g += `<path d="${win.map(([d, v], i) => `${i ? "L" : "M"}${X(d).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" class="vt-line" stroke-width="1.5" stroke-linejoin="round"/>`;
    const lp = win.at(-1), y = Y(lp[1]);
    g += `<rect x="${pl + pw + 1}" y="${(y - 7).toFixed(1)}" width="${pr - 2}" height="14" class="vt-tagbg" rx="1"/><text x="${pl + pw + 5}" y="${(y + 3.5).toFixed(1)}" class="cr-tag">${fmtAx(lp[1])}</text>`;
    P.geo = { pl, pw, pt, ph, x0, x1, W: w, pts: win, lo, hi, H: h };
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="cr-svg" role="img" aria-label="${esc(label)}">${g}<g class="cr-cross"></g><rect data-hit="1" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  }
  function chartHtml(d, row) {
    const pts = d.points || [];
    if (pts.length < 2) return "";
    const last = pts.at(-1)[0], first = pts[0][0], from = RANGES[P.range] == null ? first : addDays(last, -RANGES[P.range]);
    const vals = pts.map((p) => p[1]).sort((a, b) => a - b), med = vals[vals.length >> 1];
    const w = innerW(pane.querySelector(".cr-pane") || pane) - 22;
    const unit = row?.unit || d.def?.unit || "";
    const svg = lineChart({ w: Math.max(220, w), h: 190, pts, from: from < first ? first : from, to: last, spans: d.rec, median: med, unit, label: `${d.def?.name || d.id} history` });
    const what = d.def?.transform === "yoy" ? "year over year" : d.def?.transform === "3m sum yoy" ? "last 3 months vs a year earlier" : "level";
    return `<div class="cr-chart big"><div class="cr-ch-h"><h4>${esc((d.def?.name || d.id).toUpperCase())} · ${what.toUpperCase()}</h4><span class="cr-seg">${Object.keys(RANGES).map((k) => `<button type="button" data-range="${k}" aria-pressed="${P.range === k}">${k}</button>`).join("")}</span></div>${svg}<div class="cr-read"></div><p class="cr-src">Shaded: NBER recessions. Dashed: the series' median. The percentile above ranks the value as charted here.</p></div>`;
  }

  // ---------- pane ----------
  function tone(p) { return p >= 80 ? "among the best readings on record for this industry" : p >= 60 ? "better than usual for this industry" : p >= 40 ? "about typical for this industry" : p >= 20 ? "weaker than usual for this industry" : "among the weakest readings on record for this industry"; }
  function detail() {
    const r = selRow();
    if (!r) return `<p class="dim">Pick a signal.</p>`;
    const d = P.det[dkey()];
    let top = `<div class="cr-crumb"><b>${esc(r.id)}</b> · ${esc((r.vname || curV()?.name || "").toUpperCase())}</div><h1>${esc(r.name)}</h1>`;
    if (r.error) return top + `<p class="cr-src">${esc(r.error)}. This series didn't load; try again from the bar at the top.</p>`;
    const word = r.direction < 0 ? "lower" : "higher";
    const plain = `${ord(r.pct)} percentile: today's reading is ${r.pctRaw >= 50 ? "higher" : "lower"} than ${Math.round(r.pctRaw >= 50 ? r.pctRaw : 100 - r.pctRaw)}% of the ${r.n.toLocaleString("en-US")} readings since ${esc(r.since.slice(0, 4))}. ${r.direction < 0 ? "Lower is better for this industry (it is a cost or a drag), so that is " : "That is "}${tone(r.pct)}.`;
    top += `<div class="cr-big"><b style="color:${color(r.pct)}">${Math.round(r.pct)}</b><span>PERCENTILE</span>${dec(r)}${r.stale ? `<span class="cr-bd bad">STALE</span>` : ""}</div>
      <p class="vt-plain">${plain}</p>
      <dl class="cr-kv"><dt>LATEST</dt><dd>${val(r.last, r.unit)} <span class="dim">· ${esc(dMon(r.date))}</span></dd>
      <dt>3 MONTHS AGO</dt><dd>${val(r.v3, r.unit)}</dd><dt>12 MONTHS AGO</dt><dd>${val(r.v12, r.unit)}</dd>
      <dt>1Y CHANGE</dt><dd>${chg(r)}</dd><dt>TREND</dt><dd>${arrow(r.trend)} <span class="dim">percentile points vs 3 months ago</span></dd>
      <dt>BETTER</dt><dd>${word === "lower" ? "lower (cost)" : "higher"}</dd></dl>
      <h4>WHY IT MATTERS</h4><p class="vt-why">${esc(r.why)}</p>`;
    if (!d) return top + `<div class="cr-load">Loading history…</div>`;
    return top + (d.points?.length ? chartHtml(d, r) : `<p class="cr-src">${esc(d.error || "No history.")}</p>`)
      + `<p class="cr-src"><button type="button" class="cr-btn" data-url="https://fred.stlouisfed.org/series/${esc(r.id)}">OPEN ${esc(r.id)} ON FRED</button></p>`;
  }

  // ---------- render ----------
  function body() {
    const s = P.snap;
    if (!s?.ready) {
      if (P.err && !P.status?.building) return `<div class="cr-empty"><p>Couldn't load the verticals: ${esc(P.err)}.</p><button type="button" class="cr-btn" data-act="reload">TRY AGAIN</button></div>`;
      return `<section class="cr-grp"><h3>LOADING</h3><table class="cr-tab"><tbody>${Array.from({ length: 10 }, () => `<tr class="cr-sk"><td><i></i></td></tr>`).join("")}</tbody></table></section><p class="cr-note">The first visit reads about 60 series from FRED one at a time (a minute or two). After that the page opens from its cache and refreshes once a day.</p>`;
    }
    return P.view === "board" ? boardView() : signalsView();
  }
  function render() {
    if (!P.active) return;
    root.innerHTML = `<div class="cr vt">${barHtml()}<div class="cr-body">${body()}</div>${foot()}</div>`;
    renderDetail();
    P.lastW = root.clientWidth + pane.clientWidth;
  }
  function renderDetail() { if (P.active) pane.innerHTML = `<div class="cr-pane vt-pane">${P.snap?.ready ? detail() : `<p class="dim">Waiting for FRED…</p>`}</div>`; }

  // ---------- events ----------
  const at = (e, sel) => e.target.closest?.(sel);
  function setView(v) {
    if (P.view === v) return;
    P.view = v; save(); chrome();
    const l = listNow();
    if (l.length && !l.some((r) => r.id === P.sid)) P.sid = l[0].id;
    render(); loadDetail(); root.scrollTop = 0;
  }
  function pickV(id) {
    if (!verts().some((v) => v.id === id)) return;
    P.vid = id; P.sid = curV()?.series[0]?.id || null; save(); render(); loadDetail();
  }
  function pick(sid, vid) { P.sid = sid; if (vid && verts().some((v) => v.id === vid)) P.vid = vid; save(); render(); loadDetail(); }
  function move(d) {
    const l = listNow();
    if (!l.length) return;
    const cur = l.findIndex((r) => r.id === P.sid && (P.view === "board" || r.vid === selRow()?.vid)), n = l[Math.max(0, Math.min(l.length - 1, (cur < 0 ? 0 : cur) + d))];
    pick(n.id, n.vid);
    root.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" });
  }
  function moveV(d) {
    const vs = verts(); if (!vs.length) return;
    const i = Math.max(0, Math.min(vs.length - 1, vs.findIndex((v) => v.id === P.vid) + d));
    if (P.view === "signals") return;
    pickV(vs[i].id);
  }
  function reload() { call("vert:reload").catch(() => {}); P.err = null; P.det = {}; setTimeout(() => call("vert:status").then(onStatus).catch(() => {}), 300); }
  function onClick(e) {
    const v = at(e, "#phTools [data-view]"); if (v) return;
    const vw = at(e, "[data-view]"); if (vw) return setView(vw.dataset.view);
    if (at(e, "[data-act]")) return reload();
    const u = at(e, "[data-url]"); if (u) { api?.open?.(u.dataset.url); return; }
    const rg = at(e, "[data-range]"); if (rg) { P.range = rg.dataset.range; save(); renderDetail(); return; }
    const s = at(e, "tr[data-sid]"); if (s) return pick(s.dataset.sid, s.dataset.v || null);
    const vr = at(e, "tr[data-v]"); if (vr) pickV(vr.dataset.v);
  }
  root.addEventListener("click", onClick);
  pane.addEventListener("click", onClick);
  document.addEventListener("click", (e) => { if (P.active) { const v = at(e, "#phTools [data-view]"); if (v) setView(v.dataset.view); } });
  function hover(e) {
    const hit = at(e, "[data-hit]"); if (!hit || !P.geo) return;
    const g = P.geo, box = hit.closest(".cr-chart"), read = box?.querySelector(".cr-read"), cross = hit.ownerSVGElement.querySelector(".cr-cross"); if (!read || !cross) return;
    const b = hit.ownerSVGElement.getBoundingClientRect(), x = (e.clientX - b.left) * (g.W / b.width);
    const t = g.x0 + ((x - g.pl) / g.pw) * (g.x1 - g.x0);
    let best = g.pts[0];
    for (const p of g.pts) if (Math.abs(dayMs(p[0]) - t) < Math.abs(dayMs(best[0]) - t)) best = p;
    const xx = g.pl + ((dayMs(best[0]) - g.x0) / Math.max(1, g.x1 - g.x0)) * g.pw, r = selRow();
    cross.innerHTML = `<line x1="${xx.toFixed(1)}" x2="${xx.toFixed(1)}" y1="${g.pt}" y2="${g.pt + g.ph}" class="cr-xl"/>`;
    read.innerHTML = `${esc(dMon(best[0]))} · <b>${valPlain(best[1], r?.unit)}</b>`;
  }
  pane.addEventListener("mousemove", hover);
  new ResizeObserver(() => { if (P.active && Math.abs(root.clientWidth + pane.clientWidth - P.lastW) > 24) render(); }).observe(document.body);
  if (api?.page) api.page.on("vert:update", onStatus);

  (window.WirePages ||= {}).vert = {
    show() { P.active = true; chrome(); render(); call("vert:status").then(onStatus).catch(() => {}); loadSnap(); },
    hide() { P.active = false; },
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (k === "1") { e.preventDefault(); setView("board"); }
      else if (k === "2") { e.preventDefault(); setView("signals"); }
      else if (k === "v" || k === "V") { e.preventDefault(); setView(P.view === "board" ? "signals" : "board"); }
      else if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
      else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
      else if (k === "ArrowRight" || k === "l") { e.preventDefault(); moveV(1); }
      else if (k === "ArrowLeft" || k === "h") { e.preventDefault(); moveV(-1); }
      else if (k === "r" || k === "R") { e.preventDefault(); reload(); }
    },
    restore() { renderDetail(); },
    detail: () => pane
  };
})();
