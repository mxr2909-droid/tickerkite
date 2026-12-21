// Countries (CTRY) math, kept pure so it can be tested on fixtures. src/ctry.js does the fetching.
//  - periodReturns: 1D, 1W, 1M, 3M, YTD, 1Y, 3Y from daily closes, made total return with the weekly adjusted history
//  - drawdown: how far below its all-time high (total return), the date of that high, and how unusual that distance is
//  - fxReturn / localReturn: the currency's move against the dollar and the return in local currency
//  - groupStats / rebase / median: group summaries and chart helpers
// Series are [[ms, value]] in ascending time order. Weekly history rows are [ms, adjclose, close].

const DAY = 864e5;
const ok = (v) => v != null && Number.isFinite(v);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

const median = (a) => { const v = a.filter(ok).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

/** The last point at or before ms, or null. */
function pointAt(pts, ms) {
  let lo = 0, hi = (pts?.length || 0) - 1, ans = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= ms) { ans = pts[m]; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/** The date `n` calendar months before ms (end-of-month days clamp). */
function monthsBack(ms, n) {
  const d = new Date(ms), day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1, d.getUTCHours(), d.getUTCMinutes()));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return t.getTime();
}

/** adjclose / close at the last weekly row at or before ms: the share of today's price that dividends since then have not yet paid out (≤ 1). 1 when unknown. */
function adjFactor(weekly, ms) {
  const r = pointAt(weekly, ms);
  return r && r[1] > 0 && r[2] > 0 ? Math.min(1, r[1] / r[2]) : 1;
}

/**
 * Returns over the standard windows from daily closes. When the weekly history is given, price returns become total returns:
 * return = last / priceAt(start) / factor(start) − 1. A window is null when the history doesn't reach back to its start (a week of slack).
 * → { d1, w1, m1, m3, ytd, y1, y3, last, asOf }
 */
function periodReturns(daily, weekly) {
  const out = { d1: null, w1: null, m1: null, m3: null, ytd: null, y1: null, y3: null, last: null, asOf: null };
  if (!daily?.length) return out;
  const L = daily[daily.length - 1], t = L[0], first = daily[0][0];
  out.last = L[1]; out.asOf = iso(t);
  const from = (startMs, slack = 7 * DAY) => {
    if (startMs < first - slack) return null;
    const p = pointAt(daily, startMs);
    if (!p || !(p[1] > 0)) return null;
    return L[1] / p[1] / adjFactor(weekly, p[0]) - 1;
  };
  if (daily.length > 1 && daily[daily.length - 2][1] > 0) out.d1 = L[1] / daily[daily.length - 2][1] - 1;
  out.w1 = from(t - 7 * DAY);
  out.m1 = from(monthsBack(t, 1));
  out.m3 = from(monthsBack(t, 3));
  out.y1 = from(monthsBack(t, 12));
  out.y3 = from(monthsBack(t, 36));
  // year to date: against the last close of the previous year
  const y = new Date(t).getUTCFullYear(), prev = pointAt(daily, Date.UTC(y, 0, 1) - 1);
  out.ytd = prev ? from(prev[0], Infinity) : null;
  return out;
}

/**
 * Distance below the all-time high in total return, from weekly rows [ms, adjclose, close].
 * `price` (the latest daily close) updates the final week. → { dd (≤ 0), high, highDate, pctile, weeks } or null.
 * pctile: the share of weeks in the history that were closer to their high than today (so 0.9 = deeper than 90% of its history).
 */
function drawdown(weekly, price) {
  const rows = (weekly || []).filter((r) => ok(r[1]) && r[1] > 0);
  if (rows.length < 2) return null;
  const lastRow = rows[rows.length - 1];
  const cur = ok(price) && lastRow[2] > 0 ? lastRow[1] * (price / lastRow[2]) : lastRow[1];
  let hi = -Infinity, hiMs = null;
  const dds = [];
  for (const r of rows) {
    if (r[1] >= hi) { hi = r[1]; hiMs = r[0]; }
    dds.push(r[1] / hi - 1);
  }
  if (cur >= hi) { hi = cur; hiMs = lastRow[0]; }
  const dd = Math.min(0, cur / hi - 1);
  const shallower = dds.filter((x) => x > dd + 1e-12).length;
  return { dd, high: hi, highDate: iso(hiMs), pctile: shallower / dds.length, weeks: dds.length };
}

/**
 * A currency's return against the dollar from a daily rate series. dir "perUSD": the quote is local currency per dollar
 * (JPY=X: 161 yen), so a falling quote is a stronger currency. dir "usdPer": dollars per local unit (EURUSD=X), rising is stronger.
 * Positive = local currency stronger. → fraction or null.
 */
function fxReturn(pts, dir, startMs) {
  if (!pts?.length) return null;
  const a = pointAt(pts, startMs), b = pts[pts.length - 1];
  if (!a || !(a[1] > 0) || !(b[1] > 0) || startMs < pts[0][0] - 7 * DAY) return null;
  return dir === "perUSD" ? a[1] / b[1] - 1 : b[1] / a[1] - 1;
}
/** Return in local currency from the USD return and the currency's move: (1 + usd) / (1 + fx) − 1. */
const localReturn = (usd, fx) => (!ok(usd) || !ok(fx) || fx <= -1 ? null : (1 + usd) / (1 + fx) - 1);
/** The quote as "local currency per USD" whichever way it is stored. */
const perUSD = (rate, dir) => (!(rate > 0) ? null : dir === "perUSD" ? rate : 1 / rate);

/** Summary for a set of country rows ({ y1, dd }): median 1Y, median drawdown, how many are up over 1Y. */
function groupStats(rows) {
  const y = rows.map((r) => r.y1).filter(ok);
  return { n: rows.length, med1y: median(rows.map((r) => r.y1)), medDd: median(rows.map((r) => r.dd)), up: y.filter((v) => v > 0).length, withY1: y.length };
}

/** Series rebased to 100 at the first point at or after startMs (points before it are dropped). */
function rebase(pts, startMs = -Infinity) {
  const p = (pts || []).filter((x) => x[0] >= startMs && x[1] > 0);
  return p.length ? p.map(([t, v]) => [t, (v / p[0][1]) * 100]) : [];
}

module.exports = { median, pointAt, monthsBack, adjFactor, periodReturns, drawdown, fxReturn, localReturn, perUSD, groupStats, rebase };
