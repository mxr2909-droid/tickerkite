/* Valuation lows page charts (window.TkMultCharts). renderer/multiples.js owns the page and asks for SVG strings
   drawn at the container's real width; every color comes from a CSS class in renderer/multiples.css, so the charts
   follow the theme variables. Charts:
     history   one firm's multiple over a date range, with the window's low / median / high and dots on new window lows
     quintiles mean forward excess return by percentile quintile, plus the at-low group, for one horizon
     curve     cumulative growth of 1 (log scale): at-low basket vs equal-weight universe vs SPY
     ratings   analysts' buy / hold / sell mix by month with the consensus target */
(() => {
  const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const f1 = (v) => (v == null || !isFinite(v) ? "—" : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
  const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const pctS = (v, d = 1) => (v == null || !isFinite(v) ? "—" : `${sign(v)}${Math.abs(v * 100).toFixed(d)}%`);

  /** A round step that gives about `n` ticks across `span`. */
  function niceStep(span, n) {
    const raw = span / n, p = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / p;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  }
  function ticks(lo, hi, n) {
    const st = niceStep(hi - lo || 1, n), out = [];
    for (let v = Math.ceil(lo / st) * st; v <= hi + st * 1e-9; v += st) out.push(+v.toFixed(10));
    return { st, out };
  }
  /** Date tick indexes: month starts (or year starts on long spans), thinned to about `n`. */
  function dateTicks(dates, n) {
    if (dates.length < 2) return [];
    const days = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 864e5;
    const yearly = days > 900, out = [];
    for (let i = 1; i < dates.length; i++) {
      const a = dates[i - 1], b = dates[i];
      if (yearly ? a.slice(0, 4) !== b.slice(0, 4) : a.slice(0, 7) !== b.slice(0, 7)) out.push(i);
    }
    const every = Math.max(1, Math.ceil(out.length / n));
    // keep the most recent boundaries aligned (count back from the end so the right edge is labelled)
    const kept = out.filter((_, k) => (out.length - 1 - k) % every === 0);
    return kept.map((i) => ({ i, label: yearly ? dates[i].slice(0, 4) : days > 420 ? `${MON[+dates[i].slice(5, 7) - 1]} ’${dates[i].slice(2, 4)}` : MON[+dates[i].slice(5, 7) - 1] }));
  }
  const dayLabel = (s) => (s ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}` : "");

  // ---------- history ----------
  /** o = { W, H, dates, value, from, to, low, median, high, lowIdx: Set, unit, label }
      Returns { svg, geo } where geo maps a hover x to a point (used by the page for its readout). */
  function history(o) {
    const W = Math.max(280, o.W | 0), H = o.H || 210, pl = 40, pr = 54, pt = 10, pb = 22, pw = W - pl - pr, ph = H - pt - pb;
    const from = Math.max(0, o.from | 0), to = Math.min(o.value.length - 1, o.to ?? o.value.length - 1);
    const n = to - from + 1;
    const vals = [];
    for (let i = from; i <= to; i++) if (o.value[i] != null && isFinite(o.value[i])) vals.push(o.value[i]);
    if (n < 2 || vals.length < 2) return { svg: `<div class="mv-nochart">No ${esc(o.label || "multiple")} history in this range.</div>`, geo: null };
    let lo = Math.min(...vals), hi = Math.max(...vals);
    for (const v of [o.low, o.median, o.high]) if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    lo -= pad; hi += pad;
    const tk = ticks(lo, hi, 4);
    const X = (i) => pl + ((i - from) / (n - 1)) * pw, Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    const unit = o.unit ?? "×";
    let g = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="mv-svg" role="img" aria-label="${esc(o.label || "Multiple")} history">`;
    for (const v of tk.out) {
      const y = Y(v).toFixed(1);
      g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="mv-grid"/><text x="${pl - 6}" y="${(+y + 3.5).toFixed(1)}" text-anchor="end" class="mv-ax">${f1(v)}${unit}</text>`;
    }
    const dt = dateTicks(o.dates.slice(from, to + 1), Math.max(3, Math.floor(pw / 80)));
    for (const t of dt) {
      const x = X(from + t.i).toFixed(1);
      g += `<line x1="${x}" x2="${x}" y1="${pt + ph}" y2="${pt + ph + 4}" class="mv-tick"/><text x="${x}" y="${H - 6}" text-anchor="middle" class="mv-ax">${esc(t.label)}</text>`;
    }
    g += `<line x1="${pl}" x2="${pl + pw}" y1="${pt + ph}" y2="${pt + ph}" class="mv-axis"/>`;
    // reference lines: the window's high, median and low, labelled at the right edge
    const refs = [["high", o.high, "HIGH"], ["med", o.median, "MED"], ["low", o.low, "LOW"]].filter((r) => r[1] != null && isFinite(r[1]));
    let lastY = -99;
    for (const [k, v, lab] of refs) {
      const y = Y(v);
      g += `<line x1="${pl}" x2="${pl + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="mv-ref mv-ref-${k}"/>`;
      const ly = Math.max(y + 3.5, lastY + 11); lastY = ly;
      g += `<text x="${pl + pw + 5}" y="${ly.toFixed(1)}" class="mv-rl mv-rl-${k}">${lab} ${f1(v)}</text>`;
    }
    // the line, broken where the multiple is undefined
    let d = "", pen = false;
    for (let i = from; i <= to; i++) {
      const v = o.value[i];
      if (v == null || !isFinite(v)) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true;
    }
    g += `<path d="${d}" class="mv-line"/>`;
    // dots where the multiple set a new window low
    if (o.lowIdx?.size) {
      let dots = "";
      for (const i of o.lowIdx) if (i >= from && i <= to && o.value[i] != null) dots += `<circle cx="${X(i).toFixed(1)}" cy="${Y(o.value[i]).toFixed(1)}" r="2.3"/>`;
      g += `<g class="mv-lowdot">${dots}</g>`;
    }
    // today
    const li = (() => { for (let i = to; i >= from; i--) if (o.value[i] != null) return i; return -1; })();
    if (li >= 0) g += `<circle cx="${X(li).toFixed(1)}" cy="${Y(o.value[li]).toFixed(1)}" r="3.6" class="mv-now"/>`;
    g += `<g class="mv-cross"></g><rect x="${pl}" y="${pt}" width="${pw}" height="${ph}" class="mv-hit" data-hit="hist"/></svg>`;
    return { svg: g, geo: { pl, pw, pt, ph, from, to, n, lo, hi, W, H } };
  }
  /** Crosshair for the history chart at index i. */
  function historyCross(geo, value, i) {
    if (!geo) return "";
    const X = geo.pl + ((i - geo.from) / (geo.n - 1)) * geo.pw, v = value[i];
    let g = `<line x1="${X.toFixed(1)}" x2="${X.toFixed(1)}" y1="${geo.pt}" y2="${geo.pt + geo.ph}" class="mv-xh"/>`;
    if (v != null) g += `<circle cx="${X.toFixed(1)}" cy="${(geo.pt + (1 - (v - geo.lo) / (geo.hi - geo.lo)) * geo.ph).toFixed(1)}" r="3.2" class="mv-xd"/>`;
    return g;
  }

  // ---------- quintile bars ----------
  /** bars = [{ label, mean, t, n, kind: "q" | "low" | "all" }] */
  function quintiles(o) {
    const W = Math.max(300, o.W | 0), H = o.H || 220, pl = 46, pr = 10, pt = 18, pb = 40, pw = W - pl - pr, ph = H - pt - pb;
    const bars = o.bars.filter((b) => b);
    const ms = bars.map((b) => b.mean).filter((v) => v != null && isFinite(v));
    if (!ms.length) return `<div class="mv-nochart">No results for this horizon yet.</div>`;
    let lo = Math.min(0, ...ms), hi = Math.max(0, ...ms);
    const pad = (hi - lo) * 0.18 || 0.005; lo -= lo < 0 ? pad : 0; hi += pad;
    const tk = ticks(lo, hi, 4);
    lo = Math.min(lo, tk.out[0] ?? lo); hi = Math.max(hi, tk.out[tk.out.length - 1] ?? hi);
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * ph;
    const gap = 14, band = pw / bars.length, bw = Math.min(64, band - gap);
    let g = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="mv-svg" role="img" aria-label="Mean excess return by percentile quintile">`;
    for (const v of tk.out) {
      const y = Y(v).toFixed(1);
      g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="mv-grid"/><text x="${pl - 6}" y="${(+y + 3.5).toFixed(1)}" text-anchor="end" class="mv-ax">${pctS(v, tk.st < 0.01 ? 1 : 0)}</text>`;
    }
    const y0 = Y(0);
    bars.forEach((b, k) => {
      const cx = pl + band * k + band / 2, x = cx - bw / 2;
      if (k && b.kind !== bars[k - 1].kind) g += `<line x1="${(pl + band * k).toFixed(1)}" x2="${(pl + band * k).toFixed(1)}" y1="${pt}" y2="${pt + ph + 28}" class="mv-sep"/>`;
      if (b.mean == null || !isFinite(b.mean)) { g += `<text x="${cx.toFixed(1)}" y="${(y0 - 4).toFixed(1)}" text-anchor="middle" class="mv-ax">n/a</text>`; }
      else {
        const y = Y(b.mean), top = Math.min(y, y0), h = Math.max(1, Math.abs(y - y0));
        const sig = b.t != null && Math.abs(b.t) >= 2;
        g += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" class="mv-qb ${b.mean >= 0 ? "up" : "dn"}${b.kind === "low" ? " low" : ""}${sig ? "" : " weak"}"><title>${esc(b.label)}: ${pctS(b.mean, 2)} mean excess, t = ${b.t == null ? "—" : b.t.toFixed(2)}, ${b.n ?? "—"} events</title></rect>`;
        const ty = b.mean >= 0 ? top - 5 : top + h + 12;
        g += `<text x="${cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" class="mv-bl${sig ? " sig" : ""}">${pctS(b.mean, 1)}</text>`;
      }
      g += `<text x="${cx.toFixed(1)}" y="${(pt + ph + 15).toFixed(1)}" text-anchor="middle" class="mv-ax${b.kind === "low" ? " strong" : ""}">${esc(b.label)}</text>`;
      g += `<text x="${cx.toFixed(1)}" y="${(pt + ph + 28).toFixed(1)}" text-anchor="middle" class="mv-ax mv-t${b.t != null && Math.abs(b.t) >= 2 ? " sig" : ""}">t ${b.t == null ? "—" : b.t.toFixed(1)}</text>`;
    });
    g += `<line x1="${pl}" x2="${pl + pw}" y1="${y0.toFixed(1)}" y2="${y0.toFixed(1)}" class="mv-zero"/></svg>`;
    return g;
  }

  // ---------- equity curve (log scale) ----------
  /** o = { W, H, dates, series: [{ key, label, values }] } */
  function curve(o) {
    const W = Math.max(300, o.W | 0), H = o.H || 260, pl = 46, pr = 118, pt = 12, pb = 22, pw = W - pl - pr, ph = H - pt - pb;
    const dates = o.dates || [], n = dates.length;
    const all = [];
    for (const s of o.series) for (const v of s.values || []) if (v != null && v > 0) all.push(v);
    if (n < 2 || !all.length) return `<div class="mv-nochart">No equity curve yet.</div>`;
    let lo = Math.log(Math.min(...all, 1)), hi = Math.log(Math.max(...all, 1));
    const pad = (hi - lo) * 0.06 || 0.05; lo -= pad; hi += pad;
    const X = (i) => pl + (i / (n - 1)) * pw, Y = (v) => pt + (1 - (Math.log(v) - lo) / (hi - lo)) * ph;
    // ticks: 1-2-5 per decade, thinned to about five
    const cand = [];
    for (let e = Math.floor(lo / Math.LN10) - 1; e <= Math.ceil(hi / Math.LN10) + 1; e++) for (const m of [1, 1.5, 2, 3, 5, 7]) cand.push(m * 10 ** e);
    let tk = cand.filter((v) => Math.log(v) >= lo && Math.log(v) <= hi);
    while (tk.length > 6) tk = tk.filter((_, k) => k % 2 === 0 || tk[k] === 1);
    if (!tk.length) tk = [Math.exp((lo + hi) / 2)];
    let g = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="mv-svg" role="img" aria-label="Cumulative growth of one dollar, log scale">`;
    for (const v of tk) {
      const y = Y(v).toFixed(1);
      g += `<line x1="${pl}" x2="${pl + pw}" y1="${y}" y2="${y}" class="${v === 1 ? "mv-zero" : "mv-grid"}"/><text x="${pl - 6}" y="${(+y + 3.5).toFixed(1)}" text-anchor="end" class="mv-ax">${v >= 10 ? v.toFixed(0) : v.toFixed(v < 1 ? 2 : 1)}×</text>`;
    }
    for (const t of dateTicks(dates, Math.max(3, Math.floor(pw / 70)))) {
      const x = X(t.i).toFixed(1);
      g += `<line x1="${x}" x2="${x}" y1="${pt + ph}" y2="${pt + ph + 4}" class="mv-tick"/><text x="${x}" y="${H - 6}" text-anchor="middle" class="mv-ax">${esc(t.label)}</text>`;
    }
    g += `<line x1="${pl}" x2="${pl + pw}" y1="${pt + ph}" y2="${pt + ph}" class="mv-axis"/>`;
    const ends = [];
    for (const s of o.series) {
      let d = "", pen = false, last = null;
      (s.values || []).forEach((v, i) => {
        if (v == null || !(v > 0)) { pen = false; return; }
        d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; last = { i, v };
      });
      g += `<path d="${d}" class="mv-cl mv-cl-${esc(s.key)}"/>`;
      if (last) ends.push({ key: s.key, label: s.label, v: last.v, y: Y(last.v) });
    }
    // end labels, nudged apart
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 12) ends[k].y = ends[k - 1].y + 12;
    for (const e of ends) g += `<text x="${pl + pw + 5}" y="${(e.y + 3.5).toFixed(1)}" class="mv-el mv-el-${esc(e.key)}">${e.v >= 10 ? e.v.toFixed(0) : e.v.toFixed(2)}× ${esc(e.label)}</text>`;
    return g + `</svg>`;
  }

  // ---------- analysts' rating trend ----------
  /** trend = [{ date, buy, hold, sell, target }] */
  function ratings(o) {
    const rows = (o.trend || []).filter((r) => r && (r.buy || r.hold || r.sell));
    if (rows.length < 2) return "";
    const W = Math.max(260, o.W | 0), H = o.H || 120, pl = 26, pr = 46, pt = 8, pb = 18, pw = W - pl - pr, ph = H - pt - pb;
    const band = pw / rows.length, bw = Math.max(3, band * 0.7);
    const tg = rows.map((r) => r.target).filter((v) => v != null && v > 0);
    const tlo = tg.length ? Math.min(...tg) * 0.97 : 0, thi = tg.length ? Math.max(...tg) * 1.03 : 1;
    const YT = (v) => pt + (1 - (v - tlo) / (thi - tlo || 1)) * ph;
    let g = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="mv-svg" role="img" aria-label="Analyst ratings and price target by month">`;
    g += `<text x="${pl - 4}" y="${pt + 8}" text-anchor="end" class="mv-ax">100%</text><text x="${pl - 4}" y="${pt + ph}" text-anchor="end" class="mv-ax">0</text>`;
    rows.forEach((r, k) => {
      const tot = (r.buy || 0) + (r.hold || 0) + (r.sell || 0), x = pl + band * k + (band - bw) / 2;
      let y = pt + ph;
      for (const [key, v] of [["buy", r.buy], ["hold", r.hold], ["sell", r.sell]]) {
        const h = ((v || 0) / tot) * ph; y -= h;
        if (h > 0) g += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" class="mv-rt-${key}"><title>${esc(r.date || "")}: ${r.buy || 0} buy · ${r.hold || 0} hold · ${r.sell || 0} sell${r.target ? ` · target $${r.target.toFixed(2)}` : ""}</title></rect>`;
      }
    });
    const lab = (i) => { const d = rows[i].date || ""; return d.length >= 7 ? `${MON[+d.slice(5, 7) - 1]} ’${d.slice(2, 4)}` : d; };
    g += `<text x="${pl}" y="${H - 5}" class="mv-ax">${esc(lab(0))}</text><text x="${pl + pw}" y="${H - 5}" text-anchor="end" class="mv-ax">${esc(lab(rows.length - 1))}</text>`;
    if (tg.length >= 2) {
      let d = "", pen = false;
      rows.forEach((r, k) => { if (!(r.target > 0)) { pen = false; return; } d += `${pen ? "L" : "M"}${(pl + band * k + band / 2).toFixed(1)},${YT(r.target).toFixed(1)}`; pen = true; });
      g += `<path d="${d}" class="mv-rt-tg"/>`;
      g += `<text x="${pl + pw + 4}" y="${(YT(thi / 1.03) + 8).toFixed(1)}" class="mv-ax">$${(thi / 1.03).toFixed(0)}</text><text x="${pl + pw + 4}" y="${(YT(tlo / 0.97)).toFixed(1)}" class="mv-ax">$${(tlo / 0.97).toFixed(0)}</text>`;
    }
    return g + `</svg>`;
  }

  window.TkMultCharts = { history, historyCross, quintiles, curve, ratings, dayLabel, niceStep };
})();
