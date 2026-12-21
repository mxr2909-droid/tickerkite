// Commodities (CMDTY): pure maths on daily close series. A series is [[ms, close]] sorted by time.
// The "=F" series are continuous front-month contracts: returns include the jump when the contract rolls.
const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (d) => Date.parse(d + "T00:00:00Z");
const ok = (v) => v != null && Number.isFinite(v);
const clean = (s) => (s || []).filter((p) => p && ok(p[0]) && ok(p[1]));

/** Merge fresh points into an older series; a point on the same calendar day replaces the old one. */
function merge(old, fresh) {
  const m = new Map();
  for (const p of clean(old)) m.set(iso(p[0]), p);
  for (const p of clean(fresh)) m.set(iso(p[0]), p);
  return [...m.values()].sort((a, b) => a[0] - b[0]);
}

/** Last point at or before the given ms (binary search), or null. */
function at(s, ms) {
  let lo = 0, hi = s.length - 1, ans = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m][0] <= ms) { ans = s[m]; lo = m + 1; } else hi = m - 1; }
  return ans;
}
const subMonths = (ms, n) => { const d = new Date(ms); d.setUTCMonth(d.getUTCMonth() - n); return d.getTime(); };
const subYears = (ms, n) => subMonths(ms, 12 * n);

/** Change from the close at (or just before) a past date to the last close: a fraction, or the plain difference when diff is true. */
function change(s, key, diff = false) {
  if (!s || s.length < 2) return null;
  const [t, last] = s[s.length - 1];
  const target = { "1W": t - 7 * DAY, "1M": subMonths(t, 1), "3M": subMonths(t, 3), "1Y": subYears(t, 1), "3Y": subYears(t, 3), YTD: Date.UTC(new Date(t).getUTCFullYear(), 0, 1) - DAY }[key];
  let ref;
  if (key === "1D") ref = s[s.length - 2];
  else if (target != null && s[0][0] <= target + 5 * DAY) ref = at(s, target); // no such date when the series starts later
  if (!ref || ref[0] >= t) return null;
  if (diff) return last - ref[1];
  return ref[1] > 0 ? last / ref[1] - 1 : null;
}

/** 52-week high, low and where the last close sits between them (0 = low, 100 = high). */
function range52(s) {
  if (!s?.length) return null;
  const t = s[s.length - 1][0], w = s.filter((p) => p[0] >= t - 365 * DAY);
  let hi = w[0], lo = w[0];
  for (const p of w) { if (p[1] > hi[1]) hi = p; if (p[1] < lo[1]) lo = p; }
  const last = s[s.length - 1][1];
  return { hi: hi[1], hiD: iso(hi[0]), lo: lo[1], loD: iso(lo[0]), pos: hi[1] === lo[1] ? 50 : ((last - lo[1]) / (hi[1] - lo[1])) * 100 };
}

/** Share (0-100) of the window's daily closes at or below the last close. Null when the series covers under 80% of the window. */
function percentile(s, years) {
  if (!s || s.length < 20) return null;
  const t = s[s.length - 1][0], from = subYears(t, years), w = s.filter((p) => p[0] >= from);
  if (w.length < 20 || t - w[0][0] < years * 365 * DAY * 0.8) return null;
  const last = s[s.length - 1][1];
  return (w.filter((p) => p[1] <= last).length / w.length) * 100;
}

/** Annualized realized volatility: standard deviation of the last n daily log returns times sqrt(252). */
function realizedVol(s, n = 20) {
  if (!s || s.length < n + 1) return null;
  const w = s.slice(-(n + 1)), r = [];
  for (let i = 1; i < w.length; i++) if (w[i][1] > 0 && w[i - 1][1] > 0) r.push(Math.log(w[i][1] / w[i - 1][1]));
  if (r.length < n * 0.8) return null;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v) * Math.sqrt(252);
}

const median = (a) => { const v = a.filter(ok).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

/** Everything the table and pane show for one series. */
function stats(s, o = {}) {
  const c = clean(s);
  if (c.length < 2) return null;
  const diff = !!o.diff, chg = {};
  for (const k of ["1D", "1W", "1M", "3M", "YTD", "1Y", "3Y"]) chg[k] = change(c, k, diff);
  return { last: c[c.length - 1][1], lastDate: iso(c[c.length - 1][0]), chg, range: range52(c), p1y: percentile(c, 1), p5y: percentile(c, 5), vol: realizedVol(c, 20), points: c.length, firstDate: iso(c[0][0]) };
}

/** Combine two series with f(a, b), matching each point of a to b's latest value at most maxGapDays earlier. */
function combine(a, b, f, maxGapDays = 4) {
  const out = [];
  for (const [t, va] of clean(a)) {
    const p = at(b, t);
    if (p && t - p[0] <= maxGapDays * DAY) { const v = f(va, p[1]); if (ok(v)) out.push([t, v]); }
  }
  return out;
}

/** Cut a series to a named range ending at its last point. MAX keeps everything. */
function slice(s, range) {
  if (!s?.length) return [];
  const t = s[s.length - 1][0], from = { "3M": subMonths(t, 3), "6M": subMonths(t, 6), "1Y": subYears(t, 1), "5Y": subYears(t, 5) }[range];
  return from == null ? s : s.filter((p) => p[0] >= from);
}

/** Roughly n evenly spaced values from the last year, for a sparkline. */
function sparkline(s, n = 40) {
  const w = slice(clean(s), "1Y");
  if (w.length <= n) return w.map((p) => p[1]);
  return Array.from({ length: n }, (_, i) => w[Math.round((i * (w.length - 1)) / (n - 1))][1]);
}

module.exports = { iso, dayMs, merge, at, change, range52, percentile, realizedVol, median, stats, combine, slice, sparkline };
