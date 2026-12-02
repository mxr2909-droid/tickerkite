// Valuation lows page: the pure half (no network, no Electron), tested in test/multiples.test.js.
//  - S&P 500 constituents from Wikipedia's table (regex, no DOM in the main process)
//  - point-in-time fundamentals from SEC company facts: the ORIGINAL value of every period (earliest filing),
//    dated by its filing date, 3-month quarters derived from year-to-date facts where needed
//  - daily multiples per firm (typed arrays), window stats (low / percentile / decomposition / driver)
//  - the backtest: monthly rebalance, forward excess returns, Newey-West t-stats, quintiles, splits, equity curve
//  - "why might it be cheap": 8-K item decoding, news themes, Nasdaq analyst parsing, flags and a verdict
const company = require("./company");

const DAY = 864e5;
const isoOf = (n) => `${Math.floor(n / 10000)}-${String(Math.floor(n / 100) % 100).padStart(2, "0")}-${String(n % 100).padStart(2, "0")}`;
const numOf = (iso) => +String(iso).slice(0, 10).replace(/-/g, "");
const dayOf = (n) => Math.round(Date.UTC(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100) / DAY);
const isoDays = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const isoPlus = (iso, d) => new Date(Date.parse(iso) + d * DAY).toISOString().slice(0, 10);
const fin = (x) => typeof x === "number" && x === x && x !== Infinity && x !== -Infinity;
const sig = (v, p = 5) => (fin(v) ? +v.toPrecision(p) : null);
const round = (v, d = 4) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// ---------------------------------------------------------------- metrics and windows
const METRICS = [
  { id: "PE", label: "Price / earnings", short: "P/E", evBased: false, max: 300 },
  { id: "PS", label: "Price / sales", short: "P/S", evBased: false, max: 100 },
  { id: "PB", label: "Price / book", short: "P/B", evBased: false, max: 100 },
  { id: "PFCF", label: "Price / free cash flow", short: "P/FCF", evBased: false, max: 300 },
  { id: "EVS", label: "EV / sales", short: "EV/Sales", evBased: true, max: 100 },
  { id: "EVEBIT", label: "EV / EBIT", short: "EV/EBIT", evBased: true, max: 300 },
  { id: "EVEBITDA", label: "EV / EBITDA", short: "EV/EBITDA", evBased: true, max: 300 }
];
const METRIC = Object.fromEntries(METRICS.map((m) => [m.id, m]));
const WINDOWS = ["1M", "3M", "YTD", "1Y", "5Y", "MAX"];
const WLEN = { "1M": 21, "3M": 63, "1Y": 252, "5Y": 1260 };
const MAX_MIN_VALUES = 756; // MAX window needs three years of values
const MIN_VALUES = 5;
const STALE_DAYS = 200;
const TOLS = [0, 0.01, 0.02, 0.05];
const HORIZONS = ["1M", "3M", "6M", "12M"];
const HLEN = { "1M": 21, "3M": 63, "6M": 126, "12M": 252 };
const HLAG = { "1M": 0, "3M": 2, "6M": 5, "12M": 11 };
const SECTOR_WIDE = 0.3;
const isFinancial = (sector) => /^financials$/i.test(String(sector || "").trim());

// ---------------------------------------------------------------- universe (Wikipedia)
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—" };
const decodeEntities = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) ? String.fromCodePoint(c) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const cellText = (html) => decodeEntities(String(html).replace(/<sup[\s\S]*?<\/sup>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
/** Wikipedia symbol → Yahoo symbol: "BRK.B" → "BRK-B". */
const yahooSym = (s) => String(s || "").trim().toUpperCase().replace(/\./g, "-");

/** The "constituents" table of Wikipedia's List of S&P 500 companies → [{ sym, wsym, name, sector, sub, hq, added, cik, founded }]. */
function parseConstituents(html) {
  const s = String(html || "");
  const at = s.search(/id=["']constituents["']/);
  if (at < 0) return [];
  const end = s.indexOf("</table>", at);
  const table = s.slice(at, end < 0 ? undefined : end);
  const out = [], seen = new Set();
  for (const tr of table.split(/<tr[\s>]/i).slice(1)) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]));
    if (cells.length < 7) continue;
    const [wsym, name, sector, sub, hq, added, cik, founded] = cells;
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(wsym)) continue;
    const sym = yahooSym(wsym);
    if (seen.has(sym)) continue;
    seen.add(sym);
    const d = String(added || "").match(/\d{4}-\d{2}-\d{2}/);
    const c = String(cik || "").replace(/\D/g, "").replace(/^0+/, "");
    out.push({ sym, wsym, name, sector, sub, hq: hq || "", added: d ? d[0] : "", cik: c || null, founded: founded || "" });
  }
  return out;
}

// ---------------------------------------------------------------- prices (Yahoo chart → aligned arrays)
/** A Yahoo chart result (chart().chart.result[0] or a spark response) → { days: [yyyymmdd], close: [..], divs: [[yyyymmdd, amt]], splits: [{ date, ratio }] }. */
function chartDaily(r) {
  if (!r?.timestamp) return null;
  const off = (r.meta?.gmtoffset || 0) * 1000;
  const ymd = (t) => { const d = new Date(t * 1000 + off); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
  const q = r.indicators?.quote?.[0] || {};
  const days = [], close = [];
  r.timestamp.forEach((t, i) => {
    const c = q.close?.[i];
    if (c == null || !(c > 0)) return;
    const d = ymd(t);
    if (days.length && days[days.length - 1] === d) { close[close.length - 1] = c; return; }
    days.push(d); close.push(c);
  });
  const divs = Object.values(r.events?.dividends || {}).map((x) => [ymd(x.date), x.amount]).filter((x) => x[1] > 0).sort((a, b) => a[0] - b[0]);
  const splits = Object.values(r.events?.splits || {}).map((s) => ({ date: isoOf(ymd(s.date)), ratio: s.numerator / s.denominator }))
    .filter((s) => s.ratio > 0 && s.ratio !== 1).sort((a, b) => a.date.localeCompare(b.date));
  return { days, close, divs, splits };
}

/** Values on the calendar's days (null where the symbol has no close), 5 significant digits. */
function alignTo(calendar, days, vals) {
  const m = new Map();
  days.forEach((d, i) => m.set(d, vals[i]));
  return calendar.map((d) => sig(m.get(d)));
}

/** Total-return closes from split-adjusted closes and dividends (Yahoo's method): every day before an ex-date
 *  is scaled by (1 − dividend / the close the day before the ex-date). */
function adjCloses(dates, close, divs) {
  const n = dates.length, out = new Float32Array(n).fill(NaN);
  const byIdx = new Map();
  let j = 0;
  for (const [d, amt] of divs || []) {
    while (j < n && dates[j] < d) j++;
    if (j < n) byIdx.set(j, (byIdx.get(j) || 0) + amt);
  }
  let k = 1;
  for (let i = n - 1; i >= 0; i--) {
    const c = close[i];
    if (c != null && c > 0) out[i] = c * k;
    const div = byIdx.get(i);
    if (div) {
      let p = i - 1;
      while (p >= 0 && !(close[p] > 0)) p--;
      if (p >= 0 && div < close[p]) k *= 1 - div / close[p];
    }
  }
  return out;
}

/** Ratio of a stored close and a fresh one, for overlap days except the newest: true when any differs by > 2%
 *  (Yahoo re-based the history for a split, so the symbol needs a full download). */
function rebased(calendar, stored, days, close) {
  const at = new Map(calendar.map((d, i) => [d, i]));
  for (let i = 0; i < days.length - 1; i++) {
    const k = at.get(days[i]);
    if (k == null) continue;
    const s = stored[k];
    if (s > 0 && close[i] > 0 && Math.abs(close[i] / s - 1) > 0.02) return true;
  }
  return false;
}

// ---------------------------------------------------------------- point-in-time fundamentals
/** Earliest-filed value for each (start, end): the number as first reported, before any restatement. */
function pitDedupe(facts) {
  const m = new Map();
  for (const f of facts) {
    const key = `${f.start || ""}|${f.end}`;
    const p = m.get(key);
    if (!p || f.filed < p.filed) m.set(key, f);
  }
  return [...m.values()];
}

/**
 * 3-month quarters { start, end, known, val } from one tag's facts. A ~90-day fact is a quarter; otherwise the
 * difference of two year-to-date facts that share their start and end about a quarter apart (6-mo − 3-mo,
 * 9-mo − 6-mo, 12-mo − 9-mo: Q4 from the 10-K), known when the later of the two was filed. When both exist the
 * one known first is kept (a direct fact on a tie).
 */
function pitQuarters(facts) {
  const dd = pitDedupe((facts || []).filter((f) => f.start && f.end && fin(f.val)));
  const cand = new Map(), groups = new Map();
  const put = (c) => {
    const p = cand.get(c.end);
    if (!p || c.known < p.known || (c.known === p.known && c.direct && !p.direct)) cand.set(c.end, c);
  };
  for (const f of dd) {
    const d = isoDays(f.start, f.end);
    if (d >= 80 && d <= 120) put({ start: f.start, end: f.end, known: f.filed, val: f.val, direct: true }); // 12–16-week quarters too
    if (d >= 80 && d <= 380) { if (!groups.has(f.start)) groups.set(f.start, []); groups.get(f.start).push(f); }
  }
  for (const g of groups.values()) {
    g.sort((a, b) => a.end.localeCompare(b.end));
    for (let j = 1; j < g.length; j++) for (let i = 0; i < j; i++) {
      const A = g[i], B = g[j], gap = isoDays(A.end, B.end);
      if (gap < 75 || gap > 120) continue;
      put({ start: isoPlus(A.end, 1), end: B.end, known: A.filed > B.filed ? A.filed : B.filed, val: B.val - A.val, direct: false });
    }
  }
  return [...cand.values()].sort((a, b) => a.end.localeCompare(b.end)).map(({ start, end, known, val }) => ({ start, end, known, val }));
}

/** Merge per-tag series by period end: the value known first wins; on a tie, the tag listed first. */
function mergePit(seriesList) {
  const m = new Map();
  for (const s of seriesList) for (const x of s) {
    const p = m.get(x.end);
    if (!p || x.known < p.known) m.set(x.end, x);
  }
  return [...m.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** Balance-sheet values { end, known, val }: the first-filed value at each date. */
function pitInstants(facts) {
  return pitDedupe((facts || []).filter((f) => !f.start && f.end && fin(f.val))).map((f) => ({ end: f.end, known: f.filed, val: f.val })).sort((a, b) => a.end.localeCompare(b.end));
}

const DEBT_LT = ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"];
const DEBT_PARTS = [["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligationsNoncurrent"], ["LongTermDebtCurrent", "DebtCurrent"]];
const DEBT_SHORT = ["ShortTermBorrowings", "CommercialPaper"];
const FLOW_TAGS = {
  revenue: company.TAGS.revenue, netIncome: company.TAGS.netIncome, eps: company.TAGS.eps, opIncome: company.TAGS.opIncome,
  da: ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
  ocf: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"]
};
const EQUITY_TAGS = ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"];

/** Total debt per balance-sheet date, by company.js's rules (LongTermDebt includes the current part; else the parts), plus short-term borrowings. */
function pitDebt(byTag) {
  const merged = (tags) => new Map(mergePit(tags.map((t) => byTag[t] || [])).map((x) => [x.end, x]));
  const lt = merged(DEBT_LT), parts = DEBT_PARTS.map(merged), short = DEBT_SHORT.map((t) => merged([t]));
  const ends = new Set([...lt.keys(), ...parts.flatMap((p) => [...p.keys()]), ...short.flatMap((p) => [...p.keys()])]);
  const out = [];
  for (const end of ends) {
    const used = lt.has(end) ? [lt.get(end)] : parts.map((p) => p.get(end)).filter(Boolean);
    for (const s of short) if (s.has(end)) used.push(s.get(end));
    if (!used.length) continue;
    out.push({ end, known: used.reduce((k, x) => (x.known > k ? x.known : k), ""), val: used.reduce((s, x) => s + x.val, 0) });
  }
  return out.sort((a, b) => a.end.localeCompare(b.end));
}

/** Shares outstanding: the cover page count (summed across share classes, per filing), plus the quarterly diluted
 *  weighted average. Each day takes the latest-ending of the two, so the cover count (dated after the quarter end)
 *  wins when a filing has both, and the diluted count fills in where the cover count is missing or stale (a firm
 *  that reports it only per class, like Visa). */
function pitShares(cover, diluted) {
  const byAccn = new Map();
  for (const f of cover || []) {
    if (f.start || !fin(f.val)) continue;
    const p = byAccn.get(f.accn);
    if (!p || f.end > p.end) byAccn.set(f.accn, { end: f.end, known: f.filed, val: f.val, accn: f.accn });
    else if (f.end === p.end) p.val += f.val;
  }
  const byEnd = new Map();
  for (const x of byAccn.values()) { const p = byEnd.get(x.end); if (!p || x.known < p.known) byEnd.set(x.end, x); }
  const c = [...byEnd.values()].map(({ end, known, val }) => ({ end, known, val })).sort((a, b) => a.end.localeCompare(b.end));
  const coverEnds = new Set(c.map((x) => x.end));
  const dl = new Map();
  for (const f of pitDedupe((diluted || []).filter((x) => x.start && fin(x.val)))) {
    if (coverEnds.has(f.end)) continue;
    const d = isoDays(f.start, f.end), p = dl.get(f.end);
    if (d > 380) continue;
    const q = d <= 120;
    if (!p || (q && !p.q) || (q === p.q && f.filed < p.known)) dl.set(f.end, { end: f.end, known: f.filed, val: f.val, q });
  }
  return [...[...dl.values()].map(({ end, known, val }) => ({ end, known, val })), ...c].sort((a, b) => a.end.localeCompare(b.end));
}

/** Raw facts for one tag from 10-Q/10-K filings, split-adjusted to today's share basis (as company.js factsFor):
 *  per-share values ÷ and share counts × the splits that happened after the filing. */
function factsFor(cf, tag, { splits, per } = {}) {
  const units = cf?.facts?.["us-gaap"]?.[tag]?.units || cf?.facts?.dei?.[tag]?.units;
  if (!units) return [];
  const list = units.USD || units["USD/shares"] || units.shares || Object.values(units)[0] || [];
  return list.filter((f) => /^10-[QK]/.test(f.form || "")).map((f) => {
    const k = company.splitFactor(splits, f.filed);
    return { ...f, val: per === "share" ? f.val / k : per === "count" ? f.val * k : f.val };
  });
}

/** Everything the page keeps from one companyfacts document, compact: quarters [start, end, known, val], instants [end, known, val].
 *  `more`: companyfacts of predecessor registrants (same business, older CIK), whose facts are pooled before deriving quarters. */
function extractFund(cf, splits = [], more = []) {
  const docs = [cf, ...more].filter(Boolean);
  const ff = (tag, per) => docs.flatMap((d) => factsFor(d, tag, { splits, per }));
  const q = {};
  for (const [k, tags] of Object.entries(FLOW_TAGS)) {
    const s = mergePit(tags.map((t) => pitQuarters(ff(t, k === "eps" ? "share" : undefined))));
    q[k] = s.map((x) => [x.start, x.end, x.known, sig(x.val, 7)]);
  }
  const inst = (tags) => mergePit(tags.map((t) => pitInstants(ff(t))));
  const debtTags = [...DEBT_LT, ...DEBT_PARTS.flat(), ...DEBT_SHORT];
  const i = {
    equity: inst(EQUITY_TAGS), cash: inst(company.TAGS.cash),
    debt: pitDebt(Object.fromEntries(debtTags.map((t) => [t, pitInstants(ff(t))]))),
    shares: pitShares(ff("EntityCommonStockSharesOutstanding", "count"), ff("WeightedAverageNumberOfDilutedSharesOutstanding", "count"))
  };
  for (const k of Object.keys(i)) i[k] = i[k].map((x) => [x.end, x.known, sig(x.val, 7)]);
  const ends = [...(q.revenue || []), ...(q.netIncome || []), ...(q.eps || [])].map((x) => x[1]).sort();
  return { name: cf?.entityName || "", q, i, last: ends.length ? ends[ends.length - 1] : null };
}

/** TTM steps [end, known, val] from quarters [start, end, known, val]: four back-to-back quarters, known when the
 *  last of the four was. */
function ttmSeries(qs) {
  const out = [];
  for (let i = 3; i < (qs || []).length; i++) {
    const four = qs.slice(i - 3, i + 1);
    let ok = true;
    for (let k = 1; k < 4 && ok; k++) if (Math.abs(isoDays(four[k - 1][1], four[k][0])) > 10) ok = false;
    if (!ok) continue;
    let known = "", val = 0;
    for (const x of four) { if (x[2] > known) known = x[2]; val += x[3]; }
    out.push([four[3][1], known, val]);
  }
  return out;
}

/** A step series [end, known, val] on trading days: each day takes the latest-ending value known strictly before it,
 *  NaN when none or when that period ended more than STALE_DAYS before the day. `dates` yyyymmdd, `dayNums` day numbers.
 *  `ends` (optional, a typed array) receives the day number of each value's period end. */
function stepDaily(series, dates, dayNums, stale = STALE_DAYS, ends = null) {
  const n = dates.length, out = new Float64Array(n).fill(NaN);
  if (!series?.length) return out;
  const ev = series.map((x) => ({ endDay: dayOf(numOf(x[0])), endNum: numOf(x[0]), known: numOf(x[1]), val: x[2] })).sort((a, b) => a.known - b.known);
  let p = 0, best = null;
  for (let d = 0; d < n; d++) {
    while (p < ev.length && ev[p].known < dates[d]) { if (!best || ev[p].endNum >= best.endNum) best = ev[p]; p++; }
    if (best && dayNums[d] - best.endDay <= stale && fin(best.val)) { out[d] = best.val; if (ends) ends[d] = best.endDay; }
  }
  return out;
}
/** The step value on one date (same rule as stepDaily). */
function stepAt(series, date, stale = STALE_DAYS) {
  let best = null;
  for (const x of series || []) if (numOf(x[1]) < date && (!best || x[0] >= best[0])) best = x;
  return best && dayOf(date) - dayOf(numOf(best[0])) <= stale ? best[2] : null;
}

/**
 * One metric for one firm on every trading day → { value, num } (Float32Array, NaN = none). `num` is the numerator
 * used for the decomposition: the price for P/x metrics, EV for EV/x. Bounds and "denominator ≤ 0" give NaN;
 * EV metrics are NaN for Financials.
 */
function metricDaily(id, fund, close, dates, dayNums, { sector } = {}) {
  const n = dates.length, value = new Float32Array(n).fill(NaN), num = new Float32Array(n).fill(NaN);
  const M = METRIC[id];
  if (!M || !fund || !close) return { value, num };
  if (M.evBased && isFinancial(sector)) return { value, num };
  const S = (k, ends) => stepDaily(ttmSeries(fund.q?.[k]), dates, dayNums, STALE_DAYS, ends);
  const I = (k) => stepDaily(fund.i?.[k], dates, dayNums);
  const shares = I("shares");
  let den, ni = null, epsEnd = null, niEnd = null;
  if (id === "PE") { epsEnd = new Float64Array(n); niEnd = new Float64Array(n); den = S("eps", epsEnd); ni = S("netIncome", niEnd); }
  else if (id === "PS" || id === "EVS") den = S("revenue");
  else if (id === "PB") den = I("equity");
  else if (id === "PFCF") { const o = S("ocf"), c = S("capex"); den = o.map((v, i) => v - (fin(c[i]) ? c[i] : 0)); }
  else if (id === "EVEBIT") den = S("opIncome");
  else if (id === "EVEBITDA") { const o = S("opIncome"), da = S("da"); den = o.map((v, i) => v + da[i]); }
  let debt = null, cash = null;
  if (M.evBased) { debt = I("debt"); cash = I("cash"); }
  for (let d = 0; d < n; d++) {
    const px = close[d];
    if (!(px > 0)) continue;
    const sh = shares[d], mcap = px * sh;
    let v = NaN, nu = NaN;
    if (id === "PE") {
      const e = den[d];
      if (fin(e) && (!fin(ni[d]) || epsEnd[d] >= niEnd[d])) {
        if (e > 0) {
          v = px / e; nu = px;
          // a per-share figure on another share class (e.g. per Class A share): market cap / net income instead
          if (fin(mcap) && ni[d] > 0) { const k = (e * sh) / ni[d]; if (k > 2 || k < 0.5) v = mcap / ni[d]; }
        }
      } else if (fin(mcap) && ni[d] > 0) { v = mcap / ni[d]; nu = px; } // EPS missing or older than net income
    } else if (!M.evBased) {
      if (fin(mcap) && den[d] > 0) { v = mcap / den[d]; nu = px; }
    } else if (fin(mcap) && den[d] > 0) {
      const ev = mcap + (fin(debt[d]) ? debt[d] : 0) - (fin(cash[d]) ? cash[d] : 0);
      if (ev > 0) { v = ev / den[d]; nu = ev; }
    }
    if (v > 0 && v <= M.max) { value[d] = v; num[d] = nu; }
  }
  return { value, num };
}

// ---------------------------------------------------------------- window stats
/** First index of a window ending at t. */
function windowStart(w, t, dates) {
  if (w === "MAX") return 0;
  if (w === "YTD") { const y = Math.floor(dates[t] / 10000); let s = t; while (s > 0 && Math.floor(dates[s - 1] / 10000) === y) s--; return s; }
  return Math.max(0, t - WLEN[w] + 1);
}
/** How many values a window needs to count. */
function windowNeed(w, t, s) {
  if (w === "MAX") return MAX_MIN_VALUES;
  const L = w === "YTD" ? t - s + 1 : WLEN[w];
  return Math.max(MIN_VALUES, Math.ceil(0.6 * L));
}

/** Driver of a falling multiple from log changes: p = numerator (price or EV), f = fundamentals, m = p − f. */
function driverOf(p, f, m) {
  if (!fin(m) || m >= 0 || !fin(p) || !fin(f)) return null;
  if (p >= 0) return "growth";
  return f >= 0 ? "derating" : "both";
}

/**
 * Stats of `value` over the window ending at t: low, high, median, pctile (share of window values strictly below
 * today's), lowDate, atLow (today ≤ low × (1 + tol)), chg { mult, num, den } (start → today, fractions), driver.
 * null when today has no value or the window has too few. `full: false` skips the median and lowDate (backtest).
 */
function windowStats(value, num, t, w, tol, dates, full = true) {
  const x = value[t];
  if (!(x > 0)) return null;
  const s = windowStart(w, t, dates);
  let cnt = 0, min = Infinity, max = -Infinity, minAt = -1, below = 0, first = -1;
  for (let i = s; i <= t; i++) {
    const y = value[i];
    if (!(y > 0)) continue;
    cnt++;
    if (y <= min) { min = y; minAt = i; }
    if (y > max) max = y;
    if (y < x) below++;
    if (first < 0 && num[i] > 0) first = i;
  }
  if (cnt < windowNeed(w, t, s)) return null;
  const out = { low: min, high: max, pctile: below / cnt, atLow: x <= min * (1 + (tol || 0)), n: cnt, value: x };
  let m = null, p = null, f = null;
  if (first >= 0 && first < t && num[t] > 0) { m = Math.log(x / value[first]); p = Math.log(num[t] / num[first]); f = p - m; }
  out.chg = { mult: m == null ? null : Math.expm1(m), num: p == null ? null : Math.expm1(p), den: f == null ? null : Math.expm1(f) };
  out.driver = driverOf(p, f, m);
  if (full) {
    const vals = [];
    for (let i = s; i <= t; i++) if (value[i] > 0) vals.push(value[i]);
    vals.sort((a, b) => a - b);
    const h = vals.length >> 1;
    out.median = vals.length % 2 ? vals[h] : (vals[h - 1] + vals[h]) / 2;
    out.lowDate = isoOf(dates[minAt]);
  }
  return out;
}

/** Share of a sector's valid firms at the low, per sector: { sector: { n, atLow, share } }. */
function sectorContext(items) {
  const m = {};
  for (const it of items) {
    if (!it.stats) continue;
    const s = (m[it.sector] ||= { n: 0, atLow: 0, share: 0 });
    s.n++; if (it.stats.atLow) s.atLow++;
  }
  for (const s of Object.values(m)) s.share = s.n ? s.atLow / s.n : 0;
  return m;
}

// ---------------------------------------------------------------- statistics
function median(xs) {
  if (!xs.length) return null;
  const s = Float64Array.from(xs).sort(), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
/** t-stat of the mean of `x` with Newey-West (Bartlett) standard errors at `lag`. null when fewer than 3 values. */
const MIN_T_DATES = 20;
function neweyWestT(x, lag = 0) {
  const T = x.length;
  if (T < 3) return null;
  const mu = x.reduce((s, v) => s + v, 0) / T;
  const e = x.map((v) => v - mu);
  const g = (k) => { let s = 0; for (let t = k; t < T; t++) s += e[t] * e[t - k]; return s / T; };
  let v = g(0);
  for (let k = 1; k <= Math.min(lag, T - 1); k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  if (!(v > 0)) return null;
  return mu / Math.sqrt(v / T);
}

/** Month-end trading days: indices whose next trading day is in another month. */
function monthEnds(dates) {
  const out = [];
  for (let i = 0; i < dates.length - 1; i++) if (Math.floor(dates[i] / 100) !== Math.floor(dates[i + 1] / 100)) out.push(i);
  return out;
}

// ---------------------------------------------------------------- backtest
class Acc {
  constructor() { this.h = Object.fromEntries(HORIZONS.map((k) => [k, { vals: [], spy: [], byDate: new Map() }])); }
  add(h, dateIdx, excess, vsSpy) {
    const a = this.h[h];
    a.vals.push(excess);
    if (fin(vsSpy)) a.spy.push(vsSpy);
    const d = a.byDate.get(dateIdx);
    if (d) { d[0] += excess; d[1]++; } else a.byDate.set(dateIdx, [excess, 1]);
  }
  stats() {
    const out = {};
    for (const h of HORIZONS) {
      const a = this.h[h], n = a.vals.length;
      if (!n) { out[h] = { n: 0, dates: 0, mean: null, median: null, hit: null, t: null, dateMean: null, vsSpy: null }; continue; }
      const per = [...a.byDate.entries()].sort((x, y) => x[0] - y[0]).map(([, [s, c]]) => s / c);
      out[h] = {
        n, dates: per.length,
        mean: round(a.vals.reduce((s, v) => s + v, 0) / n, 5),
        median: round(median(a.vals), 5),
        hit: round(a.vals.filter((v) => v > 0).length / n, 4),
        // a t-stat from a handful of months is meaningless (and Newey-West with few dates is unstable)
        t: per.length >= MIN_T_DATES ? round(neweyWestT(per, HLAG[h]), 3) : null,
        dateMean: round(per.reduce((s, v) => s + v, 0) / per.length, 5),
        vsSpy: a.spy.length ? round(a.spy.reduce((s, v) => s + v, 0) / a.spy.length, 5) : null
      };
    }
    return out;
  }
}

const CAVEATS = [
  "Survivorship: only today's S&P 500 members, back-filled through history. Firms that left the index (often the cheap ones that kept falling) are missing, which flatters cheap names.",
  "SEC XBRL history starts in 2009–2011, so early years have fewer firms and long windows (5Y, MAX) start later.",
  "Fundamentals are dated by their SEC filing date, which comes after the earnings release: conservative, a few weeks late.",
  "Restatements are ignored: each period keeps the value first reported.",
  "Excess return is measured against the equal-weight average of firms that had a valid value for the same multiple and window that day. Equal weights, no trading costs or taxes; returns include dividends.",
  "Past patterns are not a forecast. This is not investment advice."
];

/**
 * Backtest of "at its low" for one metric, window and tolerance.
 * U = { dates: [yyyymmdd], firms: [{ sym, sector, adj: Float32Array, value: Float32Array, num: Float32Array }], spy: Float32Array|null }
 * `tick(done, total)` is awaited every few dates (the main process yields with setImmediate there).
 */
async function backtest(U, { metric, window, tol = 0 }, tick) {
  const { dates, firms } = U, n = dates.length, spy = U.spy;
  const ends = monthEnds(dates).filter((i) => i + HLEN["1M"] <= n - 1);
  const minValid = Math.max(1, Math.min(10, Math.floor(firms.length / 3)));
  const groups = { atLow: new Acc(), notAtLow: new Acc(), all: new Acc() };
  const quint = [1, 2, 3, 4, 5].map(() => new Acc());
  const splits = { driver: { derating: new Acc(), growth: new Acc(), both: new Acc() }, context: { sectorWide: new Acc(), idiosyncratic: new Acc() }, momentum: { up: new Acc(), down: new Acc() }, sector: {} };
  const years = new Map();
  const curve = { idx: [], atLow: [1], universe: [1], spy: [1] };
  const seen = new Set();
  let started = false, from = null, to = null, count = 0;
  const lnDen = (f, i) => (f.value[i] > 0 && f.num[i] > 0 ? Math.log(f.num[i]) - Math.log(f.value[i]) : NaN);

  for (let k = 0; k < ends.length; k++) {
    if (tick && k % 6 === 0) await tick(k, ends.length);
    const t = ends[k];
    const items = firms.map((f) => ({ f, sector: f.sector, stats: windowStats(f.value, f.num, t, window, tol, dates, false) }));
    const valid = items.filter((x) => x.stats);
    if (!started && valid.length < minValid) continue;
    started = true;
    if (from == null) from = t;
    to = t; count++;
    const ctx = sectorContext(items);
    // forward returns and the universe's equal-weight mean, per horizon
    const fwd = {}, mean = {}, spyR = {};
    for (const h of HORIZONS) {
      const e = t + HLEN[h];
      const r = new Float64Array(firms.length).fill(NaN);
      let s = 0, c = 0;
      // the benchmark is the equal-weight mean of the firms with a valid value for this metric and window that day:
      // firms without one (losses, missing filings) are left out of both sides, so excess compares like with like
      if (e <= n - 1) items.forEach((it, i) => { const f = it.f, a = f.adj[t], b = f.adj[e]; if (a > 0 && b > 0) { r[i] = b / a - 1; if (it.stats) { s += r[i]; c++; } } });
      fwd[h] = r; mean[h] = c ? s / c : NaN;
      spyR[h] = spy && e <= n - 1 && spy[t] > 0 && spy[e] > 0 ? spy[e] / spy[t] - 1 : NaN;
    }
    const yr = Math.floor(dates[t] / 10000);
    if (!years.has(yr)) years.set(yr, { n: 0, a3: [], a12: [] });
    const Y = years.get(yr);
    items.forEach((it, i) => {
      const st = it.stats;
      if (!st) return;
      seen.add(it.f.sym);
      const q = Math.min(4, Math.floor(st.pctile * 5));
      const sw = (ctx[it.sector]?.share || 0) >= SECTOR_WIDE;
      let mom = null;
      if (t >= 252) { const a = lnDen(it.f, t), b = lnDen(it.f, t - 252); if (fin(a) && fin(b)) mom = a > b ? "up" : "down"; }
      if (st.atLow) Y.n++;
      for (const h of HORIZONS) {
        const r = fwd[h][i];
        if (!fin(r) || !fin(mean[h])) continue;
        const ex = r - mean[h], vs = r - spyR[h];
        groups.all.add(h, t, ex, vs);
        quint[q].add(h, t, ex, vs);
        if (st.atLow) {
          groups.atLow.add(h, t, ex, vs);
          if (st.driver) splits.driver[st.driver].add(h, t, ex, vs);
          (sw ? splits.context.sectorWide : splits.context.idiosyncratic).add(h, t, ex, vs);
          if (mom) splits.momentum[mom].add(h, t, ex, vs);
          (splits.sector[it.sector || "Other"] ||= new Acc()).add(h, t, ex, vs);
          if (h === "3M") Y.a3.push(ex);
          if (h === "12M") Y.a12.push(ex);
        } else groups.notAtLow.add(h, t, ex, vs);
      }
    });
    // equity curve: held from this month end to the next
    const nx = ends[k + 1];
    if (nx != null) {
      let bs = 0, bc = 0, us = 0, uc = 0;
      items.forEach((it) => {
        const a = it.f.adj[t], b = it.f.adj[nx];
        if (!it.stats || !(a > 0 && b > 0)) return;
        const r = b / a - 1;
        us += r; uc++;
        if (it.stats?.atLow) { bs += r; bc++; }
      });
      const u = uc ? us / uc : 0, bk = bc ? bs / bc : u;
      const sr = spy && spy[t] > 0 && spy[nx] > 0 ? spy[nx] / spy[t] - 1 : 0;
      curve.idx.push(t);
      curve.atLow.push(curve.atLow[curve.atLow.length - 1] * (1 + bk));
      curve.universe.push(curve.universe[curve.universe.length - 1] * (1 + u));
      curve.spy.push(curve.spy[curve.spy.length - 1] * (1 + sr));
    } else if (curve.idx.length) curve.idx.push(t);
  }
  if (tick) await tick(ends.length, ends.length);
  const mean = (xs) => (xs.length ? round(xs.reduce((s, v) => s + v, 0) / xs.length, 5) : null);
  const H = (acc) => acc.stats();
  const curveDates = curve.idx.length ? curve.idx : [];
  return {
    metric, window, tol, from: from == null ? null : isoOf(dates[from]), to: to == null ? null : isoOf(dates[to]),
    dates: count, firms: seen.size, horizons: HORIZONS,
    groups: { atLow: H(groups.atLow), notAtLow: H(groups.notAtLow), all: H(groups.all) },
    quintiles: quint.map((a, i) => ({ q: i + 1, label: `${i * 20}–${(i + 1) * 20}%`, ...H(a) })),
    splits: {
      driver: Object.fromEntries(Object.entries(splits.driver).map(([k, a]) => [k, H(a)])),
      context: Object.fromEntries(Object.entries(splits.context).map(([k, a]) => [k, H(a)])),
      momentum: Object.fromEntries(Object.entries(splits.momentum).map(([k, a]) => [k, H(a)])),
      sector: Object.fromEntries(Object.entries(splits.sector).sort().map(([k, a]) => [k, H(a)]))
    },
    byYear: [...years.entries()].sort((a, b) => a[0] - b[0]).map(([year, y]) => ({ year, n: y.n, mean3M: mean(y.a3), mean12M: mean(y.a12) })),
    curve: {
      dates: curveDates.map((i) => isoOf(dates[i])),
      atLow: curve.atLow.slice(0, curveDates.length).map((v) => round(v, 5)),
      universe: curve.universe.slice(0, curveDates.length).map((v) => round(v, 5)),
      spy: curve.spy.slice(0, curveDates.length).map((v) => round(v, 5))
    },
    caveats: CAVEATS
  };
}

// ---------------------------------------------------------------- filings (SEC submissions)
const ITEMS_8K = {
  "1.01": ["Material agreement", "info"], "1.02": ["Agreement terminated", "amber"], "1.03": ["Bankruptcy", "red"],
  "2.01": ["Acquisition/disposal completed", "info"], "2.02": ["Results", "info"], "2.03": ["New debt", "info"],
  "2.04": ["Debt acceleration", "red"], "2.05": ["Restructuring / exit costs", "amber"], "2.06": ["Impairment", "amber"],
  "3.01": ["Delisting notice", "red"], "4.01": ["Auditor change", "red"], "4.02": ["Restatement / non-reliance", "red"],
  "5.02": ["Officer/director change", "amber"], "5.07": ["Shareholder vote", "info"], "7.01": ["Reg FD", "info"], "8.01": ["Other events", "info"]
};
/** "2.02,9.01" → [{ code, label, level }] (9.01, the exhibits list, is left out). */
function decodeItems(s) {
  const out = [];
  for (const raw of String(s || "").split(/[,\s]+/)) {
    const m = raw.match(/^(\d)\.(\d{2})$/);
    if (!m) continue;
    const code = raw;
    if (code === "9.01" || out.some((x) => x.code === code)) continue;
    const [label, level] = ITEMS_8K[code] || [`Item ${code}`, "info"];
    out.push({ code, label, level });
  }
  return out;
}

/** Filings from the last `days` worth showing: 8-K (items decoded), 10-Q/10-K, late-filing notices, 13D activist stakes. */
function recentFilings(sub, now = Date.now(), days = 180) {
  const r = sub?.filings?.recent || {};
  const cik = String(sub?.cik || "").replace(/^0+/, "");
  const since = new Date(now - days * DAY).toISOString().slice(0, 10);
  const out = [];
  for (let i = 0; i < (r.form || []).length; i++) {
    const form = r.form[i], date = r.filingDate[i];
    if (date < since) continue;
    const accn = r.accessionNumber[i];
    const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/${r.primaryDocument?.[i] || ""}`;
    if (/^8-K(\/A)?$/.test(form)) out.push({ form, date, items: decodeItems(r.items?.[i]), url });
    else if (/^10-[QK](\/A)?$/.test(form)) out.push({ form, date, items: [], url });
    else if (/^NT 10-[QK](\/A)?$/.test(form)) out.push({ form, date, items: [{ code: "NT", label: "Late filing notice", level: "red" }], url });
    else if (/^(SC 13D|SCHEDULE 13D)(\/A)?$/.test(form)) out.push({ form, date, items: [{ code: "13D", label: "Activist stake (13D)", level: "amber" }], url });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// ---------------------------------------------------------------- news themes
const THEMES = [
  { id: "guidance cut", level: "red", re: /\b(cuts?|lowers?|lowered|slash(es|ed)?|trims?|reduces?|withdraws?|pulls?)\b.{0,40}\b(guidance|outlook|forecast)|\b(guidance|outlook|forecast)\b.{0,25}\b(cut|lowered|slashed|below|weak|disappoint)/i },
  { id: "downgrade", level: "amber", re: /\bdowngrad/i },
  { id: "miss", level: "amber", re: /\bmiss(es|ed)?\b|\bfalls? short\b|\bfell short\b|\bdisappoint/i },
  { id: "lawsuit/probe", level: "amber", re: /\blawsuits?\b|\bsue[sd]?\b|\bprobe[sd]?\b|\binvestigat|\bsubpoena|\bclass action|\bindict|\bcharged\b|\bsettle(s|d|ment)\b/i },
  { id: "regulation/antitrust", level: "amber", re: /\bantitrust|\bregulat|\bFTC\b|\bfined?\b|\bfines\b|\bbann?ed\b|\bcrackdown/i },
  { id: "recall/safety", level: "amber", re: /\brecall|\bsafety|\bFDA (warning|rejects?|declines?)|\bcrash|\boutage/i },
  { id: "management exit", level: "amber", re: /\b(CEO|CFO|COO|chief executive|chief financial|chairman|president)\b.{0,50}\b(resign|steps? down|stepping down|depart|exit|ousted|fired|retire|leav)|\b(resigns?|steps down|ousted)\b/i },
  { id: "layoffs/restructuring", level: "amber", re: /\blayoffs?\b|\blay off\b|\bjob cuts\b|\bcut(s|ting)? [\d,]+ jobs|\brestructur|\bcost[- ]cutting/i },
  { id: "short report", level: "red", re: /\bshort[- ]sellers?\b|\bshort report\b|\bHindenburg\b|\bMuddy Waters\b|\bCitron\b|\bSpruce Point\b/i },
  { id: "tariffs/trade", level: "amber", re: /\btariffs?\b|\btrade war\b|\bexport (bans?|controls?|curbs?|restrictions?)/i },
  { id: "data breach", level: "amber", re: /\bdata breach|\bhack(ed|ers?)?\b|\bcyber ?attack|\bransomware/i },
  { id: "upgrade/beat", level: "green", re: /\bupgrad|\bbeats?\b|\btops? (estimates|expectations|forecasts?)|\braises? (its |full-year |annual )?(guidance|outlook|forecast)|\brecord (revenue|sales|profit|earnings)/i }
];
const THEME_LEVEL = Object.fromEntries(THEMES.map((t) => [t.id, t.level]));
/** Theme ids that match a headline. */
const tagThemes = (title) => THEMES.filter((t) => t.re.test(String(title || ""))).map((t) => t.id);

// ---------------------------------------------------------------- analysts (Nasdaq)
const nnum = (v) => { if (v == null) return null; const x = parseFloat(String(v).replace(/[$,%\s]/g, "")); return Number.isFinite(x) ? x : null; };
const mdyIso = (s) => { const m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null; };

/** Nasdaq's targetprice, earnings-forecast and earnings-surprise replies (each may be null) → the analysts block, or null. */
function parseAnalysts({ target, forecast, surprise } = {}, price = null) {
  const co = target?.data?.consensusOverview || null;
  const hist = target?.data?.historicalConsensus || [];
  const yearly = forecast?.data?.yearlyForecast?.rows || [];
  const sRows = surprise?.data?.earningsSurpriseTable?.rows || [];
  if (!co && !yearly.length && !sRows.length) return null;
  const tgt = nnum(co?.priceTarget);
  const fy = yearly[0] || null;
  const nextFyEps = nnum(fy?.consensusEPSForecast);
  return {
    target: tgt, targetLow: nnum(co?.lowPriceTarget), targetHigh: nnum(co?.highPriceTarget),
    upside: tgt > 0 && price > 0 ? round(tgt / price - 1, 4) : null,
    buy: nnum(co?.buy), hold: nnum(co?.hold), sell: nnum(co?.sell),
    ratingTrend: hist.map((h) => ({ date: mdyIso(h?.z?.date) || (h?.x ? new Date(h.x * 1000).toISOString().slice(0, 10) : null), buy: nnum(h?.z?.buy), hold: nnum(h?.z?.hold), sell: nnum(h?.z?.sell), target: nnum(h?.y) })).filter((x) => x.date),
    revisions: fy ? { up: nnum(fy.up) || 0, down: nnum(fy.down) || 0 } : null,
    nextFy: fy?.fiscalEnd || null,
    nextFyEps,
    forwardPe: nextFyEps > 0 && price > 0 ? round(price / nextFyEps, 2) : null,
    surprises: sRows.map((r) => ({ quarter: r.fiscalQtrEnd || "", date: mdyIso(r.dateReported), eps: nnum(r.eps), consensus: nnum(r.consensusForecast), surprisePct: nnum(r.percentageSurprise) }))
  };
}

// ---------------------------------------------------------------- flags and verdict
const pct = (x, d = 0) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(d)}%`;
const money = (v) => { const a = Math.abs(v); return `$${a >= 1e9 ? (a / 1e9).toFixed(1) + "B" : a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? (a / 1e3).toFixed(0) + "K" : a.toFixed(0)}`; };

/**
 * Fundamental flags from the firm's own quarters (newest last: { epsYoY, revYoY, opMarginTtm, opMarginYoY (pts),
 * sharesYoY, ndEbitda, ndEbitdaYoY (turns) }) and the multiple's change { driver, chg }.
 */
function fundamentalFlags(q, win) {
  const out = [], G = "Fundamentals";
  if (!q) return out;
  if (fin(q.epsYoY) && q.epsYoY < -0.1) out.push({ level: "red", group: G, text: `TTM EPS ${pct(q.epsYoY)} y/y`, short: `EPS ${pct(q.epsYoY)} y/y` });
  if (fin(q.revYoY) && q.revYoY < 0) out.push({ level: "amber", group: G, text: `TTM revenue ${pct(q.revYoY, 1)} y/y`, short: `revenue ${pct(q.revYoY, 1)} y/y` });
  if (fin(q.opMarginChg) && q.opMarginChg < -0.02) out.push({ level: "amber", group: G, text: `Operating margin down ${(Math.abs(q.opMarginChg) * 100).toFixed(1)} pts y/y`, short: `margin −${(Math.abs(q.opMarginChg) * 100).toFixed(1)} pts` });
  if (fin(q.sharesYoY) && q.sharesYoY > 0.03) out.push({ level: "amber", group: G, text: `Share count ${pct(q.sharesYoY, 1)} y/y (dilution)`, short: `dilution ${pct(q.sharesYoY, 1)}` });
  if (fin(q.ndEbitdaChg) && q.ndEbitdaChg > 1) out.push({ level: "amber", group: G, text: `Net debt / EBITDA up ${q.ndEbitdaChg.toFixed(1)} turns y/y`, short: `leverage +${q.ndEbitdaChg.toFixed(1)}x` });
  if (win?.driver === "growth" || (fin(q.epsYoY) && q.epsYoY > 0.05 && fin(win?.chg?.mult) && win.chg.mult < 0 && fin(win?.chg?.num) && win.chg.num >= 0))
    out.push({ level: "green", group: G, text: "Cheaper because earnings grew: the price held up while fundamentals rose", short: "fundamentals grew" });
  return out;
}

function filingFlags(filings) {
  const out = [];
  // one officer/director 8-K is routine (a board seat, a pay plan); several in the window suggest turnover
  const changes = (filings || []).filter((f) => (f.items || []).some((it) => it.code === "5.02")).length;
  for (const f of filings || []) for (const it of f.items || []) {
    const level = it.code === "5.02" && changes < 2 ? "info" : it.level;
    if (level !== "red" && level !== "amber") continue;
    out.push({ level, group: "Filings", text: `${it.label} (${f.form}, ${f.date})`, short: it.code === "5.02" ? `${changes} officer/director changes` : it.label.toLowerCase(), link: f.url });
  }
  return out.slice(0, 8);
}

function insiderFlags(ins) {
  const out = [];
  if (!ins) return out;
  const discretionary = ins.sells - (ins.planSells || 0);
  if (ins.sells && !ins.buys && (ins.sellers?.length || 0) >= 3 && ins.sellValue > 5e6 && discretionary >= ins.sells / 2)
    out.push({ level: "amber", group: "Insiders", text: `${ins.sellers.length} insiders sold ${money(ins.sellValue)} in ${ins.days} days, mostly outside 10b5-1 plans, no buys`, short: "insider selling" });
  if (ins.buys && ((ins.buyers?.length || 0) >= 2 || ins.buyValue >= 1e6))
    out.push({ level: "green", group: "Insiders", text: `Insider buying: ${ins.buyers.length} bought ${money(ins.buyValue)} in ${ins.days} days`, short: "insider buying" });
  return out;
}

function analystFlags(a) {
  const out = [], G = "Analysts";
  if (!a) return out;
  const tr = a.ratingTrend || [];
  const share = (x) => { const t = (x.buy || 0) + (x.hold || 0) + (x.sell || 0); return t ? (x.buy || 0) / t : null; };
  if (tr.length >= 4) {
    const now = tr[tr.length - 1], then = tr[tr.length - 4];
    const s1 = share(now), s0 = share(then);
    if (s1 != null && s0 != null && s0 - s1 >= 0.1) out.push({ level: "amber", group: G, text: `Fewer Buy ratings: ${Math.round(s0 * 100)}% → ${Math.round(s1 * 100)}% in 3 months`, short: "downgrades" });
    if (now.target > 0 && then.target > 0 && now.target / then.target - 1 <= -0.1) out.push({ level: "amber", group: G, text: `Consensus target cut ${pct(now.target / then.target - 1)} in 3 months`, short: "target cuts" });
  }
  const rv = a.revisions;
  if (rv && rv.down >= 3 && rv.down > rv.up * 1.5) out.push({ level: "amber", group: G, text: `EPS estimates cut: ${rv.down} down vs ${rv.up} up in 4 weeks`, short: "estimate cuts" });
  else if (rv && rv.up >= 3 && rv.up > rv.down * 1.5) out.push({ level: "green", group: G, text: `EPS estimates raised: ${rv.up} up vs ${rv.down} down in 4 weeks`, short: "estimates rising" });
  const last = (a.surprises || [])[0];
  if (last && fin(last.surprisePct) && last.surprisePct < 0) out.push({ level: "amber", group: G, text: `Missed the EPS estimate by ${Math.abs(last.surprisePct).toFixed(1)}% (${last.quarter})`, short: "earnings miss" });
  if (fin(a.upside) && a.upside >= 0.2) out.push({ level: "green", group: G, text: `Consensus target ${pct(a.upside)} above the price`, short: "analyst upside" });
  return out;
}

function newsFlags(news) {
  const cnt = {};
  for (const n of news || []) for (const t of n.themes || []) cnt[t] = (cnt[t] || 0) + 1;
  const out = [];
  for (const [t, c] of Object.entries(cnt).sort((a, b) => b[1] - a[1])) {
    const lvl = THEME_LEVEL[t] || "info";
    if (lvl === "green") { if (c >= 2) out.push({ level: "green", group: "News", text: `${c} stories on ${t} in 90 days`, short: t }); continue; }
    out.push({ level: c >= 2 ? (lvl === "red" ? "red" : "amber") : "info", group: "News", text: `${c} ${c === 1 ? "story" : "stories"} on ${t} in 90 days`, short: `news: ${t}` });
  }
  return out;
}

/** All flags, and the heuristic verdict: explained when any red, two or more amber, or a sector-wide low. */
function verdict({ fund, win, filings, insiders, analysts, news, sector } = {}) {
  const flags = [...fundamentalFlags(fund, win), ...filingFlags(filings), ...insiderFlags(insiders), ...analystFlags(analysts), ...newsFlags(news)];
  if (sector?.name && (sector.share || 0) >= 0.1) {
    const share = sector.share || 0;
    flags.push({ level: share >= SECTOR_WIDE ? "amber" : "info", group: "Sector", text: `${Math.round(share * 100)}% of ${sector.name} at ${sector.window} lows on ${sector.metric}`, short: `sector-wide de-rating (${Math.round(share * 100)}% of ${sector.name} at ${sector.window} lows)` });
  }
  const red = flags.filter((f) => f.level === "red"), amber = flags.filter((f) => f.level === "amber" && f.group !== "Sector");
  const sectorWide = (sector?.share || 0) >= SECTOR_WIDE;
  const explained = red.length > 0 || amber.length >= 2 || sectorWide;
  const reasons = [...red, ...amber].map((f) => f.short || f.text);
  if (sectorWide) reasons.push(flags.find((f) => f.group === "Sector").short);
  const uniq = [...new Set(reasons)];
  // a low reached because fundamentals grew faster than the price is not a price drop that needs explaining
  if (win?.driver === "growth") {
    const also = uniq.length ? ` Also on file: ${uniq.slice(0, 3).join(", ")}.` : "";
    return { verdict: { explained: true, growth: true, reasons: ["fundamentals grew faster than the price", ...uniq], text: `Cheaper because fundamentals grew faster than the price, not because the price fell.${also}`, heuristic: true }, flags: flags.map(({ short, ...f }) => f) };
  }
  const text = explained ? `Likely explained: ${uniq.slice(0, 4).join(", ")}` : "No obvious public reason found in filings, analysts, insiders or news: worth a closer look.";
  return { verdict: { explained, reasons: uniq, text, heuristic: true }, flags: flags.map(({ short, ...f }) => f) };
}

module.exports = {
  METRICS, METRIC, WINDOWS, WLEN, TOLS, HORIZONS, HLEN, HLAG, CAVEATS, ITEMS_8K, THEMES, SECTOR_WIDE, STALE_DAYS,
  isoOf, numOf, dayOf, sig, round, fin, isFinancial,
  parseConstituents, yahooSym, decodeEntities,
  chartDaily, alignTo, adjCloses, rebased,
  factsFor, pitDedupe, pitQuarters, mergePit, pitInstants, pitDebt, pitShares, extractFund, ttmSeries, stepDaily, stepAt, metricDaily,
  windowStart, windowStats, driverOf, sectorContext, median, neweyWestT, monthEnds, backtest,
  decodeItems, recentFilings, tagThemes, parseAnalysts, fundamentalFlags, verdict
};
