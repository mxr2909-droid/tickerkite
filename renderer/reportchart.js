/* Tickerkite report charts: draws a chart spec as a clean SVG for white paper (the Report builder's own charts, saved
   graphs and company sheets). Pure apart from load(). The spec is the Graphs page's, plus `style` and text markers:
     { title, style: "line"|"area"|"bars"|"rank", mode: "shared"|"norm"|"panels" ("dual" prints as panels), range, from, to, rec,
       series: [{ src, tf, ma, axis }], notes: [{ type: "h", v, axis, text }, { type: "t", t1, v1, t2, v2, axis }, { type: "v", t, text }] }
   Two scales are never drawn on one plot: series that need their own scale get stacked panels.
   In the app it is window.TkReportChart; under Node it is module.exports. */
(() => {
  const node = typeof window === "undefined";
  const M = node ? require("./graphs") : window.TkGraphMath;
  const DAY = 864e5, YEAR = 365.25 * DAY;
  // validated for white paper (lightness, chroma, color-blind separation); every line is also named and valued at its end
  const COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"], NEG = "#dc3c3d";
  const INK = "#191919", SOFT = "#666666", GRID = "#e7e7e7", BASE = "#c2c2c2";
  const MAX = { line: 6, area: 6, bars: 6, rank: 12 };
  const TF = { yoy: "% change from a year earlier", chg: "change from the previous reading" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const wide = (s, px = 10.5) => String(s).length * px * 0.52; // rough width of serif text
  const f1 = (v) => +v.toFixed(1);
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

  function fmt(v, span = Math.abs(v)) {
    if (!Number.isFinite(v)) return "—";
    const a = Math.abs(v), sg = v < 0 ? "−" : "";
    for (const [k, u] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]]) if (a >= k && span >= k / 10) return sg + (a / k).toFixed(a / k >= 100 ? 0 : 1) + u;
    const d = span >= 100 || a >= 1e4 ? 0 : span >= 5 ? 1 : 2;
    return sg + a.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const val = (v) => fmt(v, Math.abs(v) >= 1e4 ? Math.abs(v) : Math.abs(v) >= 1000 ? 100 : 1);
  const date = (t, day = true) => new Date(t).toLocaleDateString("en-US", { month: "short", ...(day ? { day: "numeric" } : {}), year: "numeric", timeZone: "UTC" });

  function yTicks(lo, hi, n = 5) {
    const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), x = raw / p, step = (x < 1.5 ? 1 : x < 3.5 ? 2 : x < 7.5 ? 5 : 10) * p;
    const out = []; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
    return { ticks: out, step };
  }
  /** Month or year starts, at most `n` of them. */
  function xTicks(t0, t1, n = 8) {
    const months = (t1 - t0) / (YEAR / 12), step = [1, 2, 3, 6, 12, 24, 60, 120, 240].find((s) => months / s <= n) || 480;
    const d = new Date(t0), out = [];
    let m = d.getUTCFullYear() * 12 + d.getUTCMonth(); m = Math.ceil(m / step) * step;
    for (; ; m += step) {
      const t = Date.UTC(Math.floor(m / 12), m % 12, 1); if (t > t1) break;
      if (t >= t0) out.push([t, step >= 12 ? String(Math.floor(m / 12)) : new Date(t).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" })]);
    }
    return out;
  }
  /** Last reading of each month, quarter or year, whichever leaves few enough columns. */
  function resample(P, max = 72) {
    if (P.length <= max) return { P, every: "" };
    for (const [every, k] of [["month", 1], ["quarter", 3], ["year", 12]]) {
      const m = new Map(); for (const p of P) { const d = new Date(p[0]); m.set(Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / k), p); }
      if (m.size <= max || k === 12) return { P: [...m.values()], every };
    }
  }

  /** Spec + loaded data ({ src: { title, units, freq, points } }) → series ready to draw, in spec order. */
  function prepare(spec, data) {
    const style = MAX[spec.style] ? spec.style : "line", all = (spec.series || []).filter((s) => data[s.src]?.points?.length);
    const used = all.slice(0, MAX[style]);
    const full = used.map((s) => M.transform(data[s.src].points, style === "rank" ? "level" : s.tf || "level"));
    const ends = full.filter((P) => P.length); if (!ends.length) return null;
    const last = Math.max(...ends.map((P) => P.at(-1)[0])), first = Math.min(...ends.map((P) => P[0][0]));
    let t0 = first, t1 = last;
    const yrs = { "1M": 1 / 12, "3M": 0.25, "6M": 0.5, "1Y": 1, "2Y": 2, "3Y": 3, "5Y": 5, "10Y": 10, "20Y": 20 }[spec.range];
    if (yrs) t0 = Math.max(first, last - yrs * YEAR);
    if (spec.range === "YTD") { const jan = Date.UTC(new Date(last).getUTCFullYear(), 0, 1); t0 = Math.max(first, ...full.map((P) => P.filter((p) => p[0] < jan).at(-1)?.[0] ?? first)); } // from the last close of the old year
    if (spec.range === "CUSTOM") { const a = Date.parse(spec.from), b = Date.parse(spec.to); if (Number.isFinite(a)) t0 = a; if (Number.isFinite(b)) t1 = b; }
    if (t1 <= t0) t1 = t0 + DAY;
    const clip = (P) => P.filter((p) => p[0] >= t0 && p[0] <= t1), norm = spec.mode === "norm" && style !== "rank";
    let lines = full.map(clip); if (norm) lines = M.normalize(lines);
    const S = used.map((s, i) => {
      let ma = null;
      if (s.ma > 1 && !norm && style !== "rank") ma = clip(M.movingAverage(full[i], s.ma));
      const d = data[s.src];
      return { src: s.src, id: s.src.replace(/^\w+:/, ""), name: (d.title || s.src.replace(/^\w+:/, "")) + (style !== "rank" && TF[s.tf] ? `, ${TF[s.tf]}` : ""), units: s.tf === "yoy" ? "%" : /percent/i.test(d.units || "") ? "%" : d.units || "", daily: /daily/i.test(d.freq || ""), axis: s.axis || "L", color: COLORS[i % COLORS.length], P: lines[i], ma, maN: s.ma, raw: full[i] };
    }).filter((s) => s.P.length);
    return S.length ? { S, t0, t1, style, norm, dropped: all.length - used.length } : null;
  }

  function panel(S, o) { // one plot area; returns svg markup
    const { W, y, h, left, right, t0, t1, style, rec, notes } = o, w = W - left - right;
    const vals = S.flatMap((s) => [...s.P, ...(s.ma || [])].map((p) => p[1])).concat(notes.filter((n) => n.type === "h").map((n) => n.v));
    let lo = Math.min(...vals), hi = Math.max(...vals); if (style === "bars") { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    const pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.05 || 1; if (!(style === "bars" && lo === 0)) lo -= pad; if (!(style === "bars" && hi === 0)) hi += pad;
    const X = (t) => left + ((t - t0) / (t1 - t0)) * w, Y = (v) => y + h - ((v - lo) / (hi - lo)) * h, { ticks, step } = yTicks(lo, hi, h > 200 ? 5 : 3);
    let g = "";
    if (rec) for (const [a, b] of rec) { const x0 = Math.max(X(a), left), x1 = Math.min(X(b), left + w); if (x1 > x0) g += `<rect x="${f1(x0)}" y="${y}" width="${f1(x1 - x0)}" height="${h}" fill="#efefef"/>`; }
    for (const v of ticks) g += `<line x1="${left}" x2="${left + w}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" stroke="${v === 0 && lo < 0 ? BASE : GRID}"/><text x="${left - 6}" y="${f1(Y(v) + 3.5)}" text-anchor="end" fill="${SOFT}" font-size="10">${esc(fmt(v, Math.max(step * 5, Math.abs(v) >= 1e4 ? Math.abs(v) : 0)))}</text>`;
    g += `<line x1="${left}" x2="${left + w}" y1="${y + h}" y2="${y + h}" stroke="${BASE}"/>`;
    if (o.xaxis) for (const [t, l] of xTicks(t0, t1)) { const x = X(t); if (x > left + 12 && x < left + w - 8) g += `<text x="${f1(x)}" y="${y + h + 14}" text-anchor="middle" fill="${SOFT}" font-size="10">${l}</text>`; }
    const path = (P) => P.map((p, i) => `${i ? "L" : "M"}${f1(X(p[0]))} ${f1(Y(p[1]))}`).join("");
    if (style === "bars") {
      const s = S[0], bw = Math.max(1, Math.min(24, w / s.P.length - 2)), z = Y(0);
      for (const [t, v] of s.P) { const x = Math.min(left + w - bw, Math.max(left, X(t) - bw / 2)), a = Y(v); g += `<rect x="${f1(x)}" y="${f1(Math.min(a, z))}" width="${f1(bw)}" height="${f1(Math.max(0.5, Math.abs(z - a)))}" fill="${v < 0 ? NEG : s.color}"/>`; }
    } else for (const s of S) {
      if (style === "area" && S.length === 1) g += `<path d="${path(s.P)}L${f1(X(s.P.at(-1)[0]))} ${y + h}L${f1(X(s.P[0][0]))} ${y + h}Z" fill="${s.color}" fill-opacity=".1"/>`;
      g += `<path d="${path(s.P)}" fill="none" stroke="${s.color}" stroke-width="${s.ma ? 1.25 : 2}"${s.ma ? ' stroke-opacity=".5"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
      if (s.ma?.length) g += `<path d="${path(s.ma)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
    }
    let tags = ""; // labels go on last, on white, so no line runs through them
    const halo = `stroke="#fff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`;
    for (const n of notes) {
      if (n.type === "h") g += `<line x1="${left}" x2="${left + w}" y1="${f1(Y(n.v))}" y2="${f1(Y(n.v))}" stroke="${SOFT}" stroke-width="1.5" stroke-dasharray="6 4"/>`, tags += `<text x="${left + 4}" y="${f1(Y(n.v) - 4)}" fill="${INK}" font-size="10" ${halo}>${esc([n.text, val(n.v)].filter(Boolean).join(" "))}</text>`;
      if (n.type === "t" && n.t2 >= t0 && n.t1 <= t1) g += `<line x1="${f1(X(n.t1))}" y1="${f1(Y(n.v1))}" x2="${f1(X(n.t2))}" y2="${f1(Y(n.v2))}" stroke="${SOFT}" stroke-width="1.5"/>`;
      if (n.type === "v" && n.t >= t0 && n.t <= t1) { const x = X(n.t), flip = x + wide(n.text, 10) + 8 > left + w; g += `<line x1="${f1(x)}" x2="${f1(x)}" y1="${y}" y2="${y + h}" stroke="${SOFT}" stroke-dasharray="6 4"/>`; if (o.first) tags += `<rect x="${f1(flip ? x - wide(n.text, 10) - 6 : x + 2)}" y="${y + 1 + (n.row || 0) * 13}" width="${f1(wide(n.text, 10) + 4)}" height="12" fill="#fff"/><text x="${f1(x + (flip ? -4 : 4))}" y="${y + 10 + (n.row || 0) * 13}" text-anchor="${flip ? "end" : "start"}" fill="${INK}" font-size="10" ${halo}>${esc(n.text)}</text>`; }
    }
    g += tags;
    // name and value at each line's end, pushed apart when they would touch
    const L = S.map((s) => { const p = (s.ma?.length ? s.ma : s.P).at(-1); return { s, x: X(p[0]), y0: Y(p[1]), y: Y(p[1]), text: `${o.names ? cut(s.id, 10) + " " : ""}${s.ma?.length ? "avg " : ""}${val(p[1])}` }; }).sort((a, b) => a.y - b.y);
    for (let i = 1; i < L.length; i++) L[i].y = Math.max(L[i].y, L[i - 1].y + 12);
    const over = L.length ? L.at(-1).y - (y + h) : 0; if (over > 0) for (let i = L.length - 1, lim = y + h; i >= 0; i--) { L[i].y = Math.min(L[i].y, lim); lim = L[i].y - 12; }
    for (const e of L) {
      if (style !== "bars") g += `<circle cx="${f1(e.x)}" cy="${f1(e.y0)}" r="4" fill="${e.s.color}" stroke="#fff" stroke-width="2"/>`;
      if (Math.abs(e.y - e.y0) > 3) g += `<line x1="${f1(e.x + 5)}" y1="${f1(e.y0)}" x2="${left + w + 7}" y2="${f1(e.y)}" stroke="${BASE}"/>`;
      g += `<text x="${left + w + 9}" y="${f1(e.y + 3.5)}" fill="${INK}" font-size="10.5" font-weight="700">${esc(e.text)}</text>`;
    }
    return g;
  }

  /** The chart as { svg, sub, rows, notes }: rows = a table of the numbers behind it; null when nothing can be drawn. */
  function draw(spec, data, { recessions = [], height = 235, W = 700 } = {}) {
    const p = prepare(spec, data); if (!p) return null;
    const { S, t0, t1, style, norm } = p, say = [];
    let body = "", y = 4, H;
    const legend = (list) => { let x = 0; for (const s of list) { const n = cut(s.name + (s.ma ? ` (bold: ${s.maN}-reading average)` : ""), Math.floor((W - 32) / wide("x"))), w = 16 + wide(n) + 14; if (x && x + w > W) { x = 0; y += 15; } body += `<rect x="${f1(x)}" y="${y + 2}" width="10" height="10" fill="${s.color}"/><text x="${f1(x + 15)}" y="${y + 11}" fill="${INK}" font-size="10.5">${esc(n)}</text>`; x += w; } y += 22; };
    if (style === "rank") {
      const R = S.map((s) => ({ s, r: s.P.length > 1 && s.P[0][1] ? (s.P.at(-1)[1] / s.P[0][1] - 1) * 100 : null })).filter((x) => x.r != null).sort((a, b) => b.r - a.r);
      if (!R.length) return null;
      const nameW = Math.min(230, Math.max(...R.map((x) => wide(cut(x.s.name, 38), 11))) + 12), lo = Math.min(0, ...R.map((x) => x.r)), hi = Math.max(0, ...R.map((x) => x.r)), room = W - nameW - 104, X = (v) => nameW + 52 + ((v - lo) / (hi - lo || 1)) * room, row = 24;
      for (const { s, r } of R) {
        const a = X(Math.min(0, r)), b = X(Math.max(0, r));
        body += `<text x="0" y="${y + 15}" fill="${INK}" font-size="11">${esc(cut(s.name, 38))}</text><rect x="${f1(a)}" y="${y + 3}" width="${f1(Math.max(0.5, b - a))}" height="16" fill="${r < 0 ? NEG : COLORS[0]}"/><text x="${f1(r < 0 ? a - 5 : b + 5)}" y="${y + 15}" text-anchor="${r < 0 ? "end" : "start"}" fill="${INK}" font-size="10.5" font-weight="700">${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1)}%</text>`;
        y += row;
      }
      body += `<line x1="${f1(X(0))}" x2="${f1(X(0))}" y1="2" y2="${y}" stroke="${BASE}"/>`; H = y + 4;
    } else {
      const rec = spec.rec ? M.recessionSpans(recessions).filter(([a, b]) => b > t0 && a < t1) : null;
      if (rec?.length) say.push("Shaded: US recessions.");
      const groups = spec.mode === "dual" ? ["L", "R"].map((a) => S.filter((s) => s.axis === a)).filter((g) => g.length) : spec.mode === "panels" || style === "bars" ? S.map((s) => [s]) : [S];
      const thin = style === "bars" ? groups.map(([s]) => { const r = resample(s.P); if (r.every) say.push(`${s.id}: last reading of each ${r.every}.`); return [{ ...s, P: r.P, ma: null }]; }) : groups;
      const many = thin.length > 1, names = S.length > 1 && !many, h = many ? Math.max(90, Math.min(150, height * 1.35 / thin.length)) : height;
      const right = 14 + Math.max(...thin.flat().map((s) => wide(`${names || thin.some((g) => g.length > 1) ? cut(s.id, 10) + " " : ""}${s.ma ? "avg " : ""}${val(s.P.at(-1)[1])}`, 12)));
      const marks = (spec.notes || []).filter((n) => n.type === "v").sort((a, b) => a.t - b.t).map((n, i) => ({ ...n, row: i % 3 }));
      thin.forEach((g, i) => {
        if (S.length > 1 || g[0].ma) legend(g);
        const own = (spec.notes || []).filter((n) => n.type !== "v" && (spec.mode === "dual" ? (n.axis || "L") === g[0].axis : i === 0));
        body += panel(g, { W, y: y + 4, h, left: 44, right, t0, t1, style, rec, notes: [...own, ...marks], xaxis: i === thin.length - 1, first: i === 0, names: g.length > 1 });
        y += h + (i === thin.length - 1 ? 24 : 16);
      });
      H = y + 2;
    }
    if (p.dropped) say.push(`${p.dropped} more series left out: this style shows up to ${MAX[style]}.`);
    const change = (s) => { const a = s.P[0][1], b = s.P.at(-1)[1], pc = s.units === "%" || a <= 0 || b <= 0; const v = pc ? b - a : (b / a - 1) * 100; return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(pc ? 2 : 1)}${pc ? (s.units === "%" ? " pts" : "") : "%"}`; };
    const rows = S.map((s) => { const e = s.raw.filter((q) => q[0] <= t1).at(-1); return [s.name, val(e[1]) + (s.units === "%" ? "%" : ""), date(e[0], s.daily), change(s)]; });
    const units = [...new Set(S.map((s) => s.units))], from = date(Math.max(t0, Math.min(...S.map((s) => s.P[0][0]))), S.some((s) => s.daily)), to = date(Math.max(...S.map((s) => s.P.at(-1)[0])), S.some((s) => s.daily));
    const what = style === "rank" ? "Price change" : norm ? "Start of period = 100" : spec.mode !== "panels" && spec.mode !== "dual" && units.length === 1 && units[0] ? (units[0] === "%" ? "Percent" : units[0]) : S.length === 1 ? S[0].name : "";
    const src = [...new Set(S.map((s) => (s.src.startsWith("fred:") ? "FRED" : "Yahoo Finance")))].join(" and ");
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Math.ceil(H)}" font-family="'Times New Roman',Times,serif" role="img">${`<rect width="${W}" height="${Math.ceil(H)}" fill="#fff"/>`}${body}</svg>`, sub: [what, `${from} to ${to}`].filter(Boolean).join(" · "), rows, note: [...say, `Source: ${src}.`].join(" ") };
  }

  /** A drawn chart as one part of a report. */
  function part(spec, data, opt = {}) {
    const d = draw(spec, data, opt); if (!d) return null;
    const auto = spec.series.slice(0, 4).map((s) => data[s.src]?.title || s.src.replace(/^\w+:/, "")).join(" vs ");
    return { kind: "chart", code: "GP", title: spec.title || cut(auto, 90), sub: d.sub, blocks: [{ type: "chart", svg: d.svg },
      { type: "table", head: ["SERIES", "LATEST", "AS OF", "CHANGE OVER PERIOD"], rows: d.rows, num: [false, true, false, true] }, { type: "note", text: d.note }] };
  }

  // ---------- data ----------
  const have = {}; let recs = null;
  async function load(srcs) {
    await Promise.all([...new Set(srcs)].map(async (s) => { if (!have[s] || have[s].error || Date.now() - have[s].got > 6 * 36e5) have[s] = { ...(await window.wire.page.invoke("graphs:series", s)), got: Date.now() }; }));
    recs ||= window.wire.page.invoke("graphs:recessions").catch(() => []);
    return { data: have, recessions: await recs };
  }

  const API = { draw, part, prepare, load, resample, xTicks, yTicks, fmt, COLORS, MAX };
  if (node) module.exports = API; else window.TkReportChart = API;
})();
