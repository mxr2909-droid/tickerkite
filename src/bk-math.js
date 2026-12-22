// Bankruptcies (BK): the pure parts. No network, no Electron.
//  - SEC EDGAR full-text-search hits → one row per 8-K that reports Item 1.03 (Bankruptcy or Receivership)
//  - one row per company per 30 days, window counts, monthly counts
//  - the FDIC failed-bank list (CSV) and its yearly counts
//  - FRED gauges: latest, 1-year change, percentile against the series' own history, recession spans

const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const dayMs = (iso) => Date.parse(iso + "T00:00:00Z");
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => isoDay(dayMs(iso) + n * 864e5);
const stripZeros = (cik) => String(cik || "").replace(/^0+/, "");

/** "2026-11" → [first day, last day] as ISO dates. */
function monthBounds(ym) {
  const [y, m] = ym.split("-").map(Number);
  return [`${ym}-01`, isoDay(Date.UTC(y, m, 0))];
}
/** The `n` calendar months ending with today's, oldest first ("YYYY-MM"). */
function lastMonths(today, n) {
  let y = +today.slice(0, 4), m = +today.slice(5, 7);
  const out = [];
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m).padStart(2, "0")}`); if (--m === 0) { m = 12; y--; } }
  return out;
}

/** EDGAR display name "AMERICAS CARMART INC  (CRMT)  (CIK 0000799850)" → { name, tickers, cik }. */
function parseDisplay(s) {
  s = String(s || "");
  const cikM = /\(CIK\s+0*(\d+)\)/.exec(s);
  let rest = s.replace(/\(CIK\s+\d+\)/, "").trim();
  let tickers = [];
  const t = /\(([A-Z0-9.,\- ]+)\)\s*$/.exec(rest);
  if (t) { tickers = t[1].split(/[,\s]+/).filter(Boolean); rest = rest.slice(0, t.index).trim(); }
  return { name: rest.replace(/\s+/g, " "), tickers, cik: cikM ? cikM[1] : "" };
}

const filingLink = (cik, adsh) => `https://www.sec.gov/Archives/edgar/data/${stripZeros(cik)}/${String(adsh).replace(/-/g, "")}/`;

/**
 * One reply of EDGAR full-text search → rows. Only filings whose items list includes 1.03 are kept (the phrase "Item 1.03"
 * also turns up in other filings), one row per accession number (a filing can match through several documents).
 * Row: { cik, name, tickers, date, state, loc, sic, items, adsh, form, link }
 */
function parseHits(j) {
  const out = new Map();
  for (const h of j?.hits?.hits || []) {
    const s = h?._source;
    if (!s || !Array.isArray(s.items) || !s.items.includes("1.03") || !s.adsh || !s.file_date) continue;
    if (out.has(s.adsh)) continue;
    const d = parseDisplay((s.display_names || [])[0]);
    const cik = d.cik || stripZeros((s.ciks || [])[0]);
    if (!cik) continue;
    out.set(s.adsh, {
      cik, name: d.name || `CIK ${cik}`, tickers: d.tickers, date: s.file_date, state: (s.biz_states || [])[0] || "", loc: (s.biz_locations || [])[0] || "",
      sic: (s.sics || [])[0] || "", items: s.items.slice(), adsh: s.adsh, form: s.form || s.file_type || "8-K", link: filingLink(cik, s.adsh)
    });
  }
  return [...out.values()];
}

/** Merge rows from several months (duplicates by accession dropped). */
function mergeRows(lists) {
  const seen = new Map();
  for (const l of lists) for (const r of l || []) if (!seen.has(r.adsh)) seen.set(r.adsh, r);
  return [...seen.values()];
}

/**
 * One row per company per 30 days: the earliest filing opens a row, later filings by the same company within 30 days of it
 * (amendments, follow-ups) fold into it as `more`. Newest first.
 */
function dedupeCompanies(rows, days = 30) {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.adsh < b.adsh ? -1 : 1));
  const last = new Map(), out = [];
  for (const r of sorted) {
    const k = last.get(r.cik);
    if (k && r.date <= addDays(k.date, days)) { k.more++; continue; }
    const o = { ...r, more: 0 };
    last.set(r.cik, o); out.push(o);
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.name < b.name ? -1 : 1));
}

/** Filings (already one per company per 30 days) in the n days up to `today`, and in the same window a year earlier. */
function windowCount(rows, today, n) {
  const from = addDays(today, -n), prevTo = addDays(today, -365), prevFrom = addDays(prevTo, -n);
  let cur = 0, prev = 0;
  for (const r of rows) { if (r.date > from && r.date <= today) cur++; else if (r.date > prevFrom && r.date <= prevTo) prev++; }
  return { n: cur, prev };
}

/** [{ ym, n }] for the given months, counting rows by their filing month. */
function monthlyCounts(rows, months) {
  const c = new Map(months.map((m) => [m, 0]));
  for (const r of rows) { const m = r.date.slice(0, 7); if (c.has(m)) c.set(m, c.get(m) + 1); }
  return months.map((ym) => ({ ym, n: c.get(ym) }));
}

/** The other items in a filing, labelled; 1.03 itself and 9.01 (exhibits) left out. */
const ITEM_NAMES = {
  "1.01": "Material agreement", "1.02": "Agreement ended", "2.01": "Acquisition or sale of assets", "2.03": "New debt obligation", "2.04": "Debt acceleration",
  "2.05": "Exit costs", "2.06": "Impairment", "3.01": "Delisting notice", "3.02": "Unregistered share sale", "3.03": "Change in shareholder rights", "4.01": "Auditor change",
  "4.02": "Financials not reliable", "5.01": "Change in control", "5.02": "Officer or director change", "5.03": "Bylaw change", "5.07": "Shareholder vote",
  "7.01": "Reg FD disclosure", "8.01": "Other events"
};
const otherItems = (items) => (items || []).filter((i) => i !== "1.03" && i !== "9.01");

// ---------- FDIC failed banks ----------
const cleanHead = (s) => s.replace(/[^\x20-\x7e]/g, "").replace(/^"|"$/g, "").trim();
/** Minimal CSV: quoted fields, doubled quotes, CRLF. */
function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  text = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some((x) => x !== "")) rows.push(row); row = []; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); if (row.some((x) => x !== "")) rows.push(row); }
  return rows;
}
/** "27-Nov-26" → "2026-11-27" (the list starts in 2000, so two-digit years are 20xx). */
function fdicDate(s) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(String(s || "").trim());
  if (!m || !MON[m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()]) return null;
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  return `${y}-${String(MON[m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
/** FDIC failed bank list CSV → [{ name, city, state, cert, acquirer, date, fund }] newest first. */
function parseFdic(text) {
  const rows = parseCsv(String(text).replace(/\uFFFD/g, "–")); // the file is Windows-1252: its only odd byte is the dash in "First–Citizens"
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => cleanHead(h).toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const ix = { name: col(/^bank name/), city: col(/^city/), state: col(/^state/), cert: col(/^cert/), acq: col(/^acquiring/), date: col(/closing date/), fund: col(/^fund/) };
  if (ix.name < 0 || ix.date < 0) return [];
  const out = [];
  for (const r of rows.slice(1)) {
    const date = fdicDate(r[ix.date]);
    if (!date) continue;
    out.push({ name: (r[ix.name] || "").trim(), city: (r[ix.city] || "").trim(), state: (r[ix.state] || "").trim(), cert: (r[ix.cert] || "").trim(), acquirer: (r[ix.acq] || "").trim(), date, fund: (r[ix.fund] || "").trim() });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
/** [{ y, n }] for every year from `from` to the latest year in the list. */
function failuresByYear(rows, from, thisYear) {
  const c = new Map();
  for (const r of rows) { const y = +r.date.slice(0, 4); c.set(y, (c.get(y) || 0) + 1); }
  const out = [];
  for (let y = from; y <= thisYear; y++) out.push({ y, n: c.get(y) || 0 });
  return out;
}

// ---------- FRED gauges ----------
/** The gauges. up = higher is more stress (true for all of them). */
const GAUGES = [
  { id: "DRBLACBS", name: "Business loan delinquency rate", short: "BUSINESS LOANS", group: "BANK LOANS", unit: "%", note: "Share of commercial and industrial loans at US banks 30+ days past due or not accruing, seasonally adjusted. Quarterly, from the Federal Reserve." },
  { id: "DRCRELEXFACBS", name: "Commercial real estate delinquency rate", short: "CRE LOANS", group: "BANK LOANS", unit: "%", note: "Delinquency rate on commercial real estate loans excluding farmland, all US banks. Quarterly." },
  { id: "DRCCLACBS", name: "Credit card delinquency rate", short: "CREDIT CARDS", group: "BANK LOANS", unit: "%", note: "Delinquency rate on credit card loans at US banks. Quarterly." },
  { id: "DRCLACBS", name: "Consumer loan delinquency rate", short: "CONSUMER LOANS", group: "BANK LOANS", unit: "%", note: "Delinquency rate on consumer loans at US banks. Quarterly." },
  { id: "CORBLACBS", name: "Business loan charge-off rate", short: "BUSINESS CHARGE-OFFS", group: "BANK LOANS", unit: "%", note: "Annualized share of commercial and industrial loans banks wrote off as losses, net of recoveries. Quarterly." },
  { id: "DRTSCILM", name: "Banks tightening C&I lending standards", short: "BANKS TIGHTENING", group: "LENDING", unit: "net %", note: "Net percentage of banks tightening standards on commercial and industrial loans to large and mid-size firms (Federal Reserve senior loan officer survey). Quarterly. Above 0 means more banks tightened than eased." },
  { id: "BAMLH0A0HYM2", name: "High-yield bond spread", short: "HIGH-YIELD SPREAD", group: "BOND SPREADS", unit: "%", note: "ICE BofA US high yield option-adjusted spread over Treasuries. Daily. FRED carries about three years of it." },
  { id: "BAMLH0A3HYC", name: "CCC and lower bond spread", short: "CCC SPREAD", group: "BOND SPREADS", unit: "%", note: "ICE BofA CCC and lower option-adjusted spread over Treasuries, the weakest borrowers. Daily. FRED carries about three years of it." }
];

/** Share of history at or below x, ties counting half (0..1). */
function percentile(values, x) {
  if (!values.length) return null;
  let lt = 0, eq = 0;
  for (const v of values) { if (v < x) lt++; else if (v === x) eq++; }
  return (lt + eq / 2) / values.length;
}
function shiftMonths(iso, n) {
  const d = new Date(dayMs(iso));
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return isoDay(d.getTime());
}
function atOrBefore(series, iso) {
  let lo = 0, hi = series.length - 1, ans = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (series[m][0] <= iso) { ans = series[m]; lo = m + 1; } else hi = m - 1; }
  return ans;
}
/** series: [[iso, value]] oldest first. { last, asOf, chg1y, pct (0..1, higher = more stress), since, hi, lo, n } */
function gaugeStats(series) {
  if (!series?.length) return null;
  const [asOf, last] = series[series.length - 1];
  const ref = atOrBefore(series, shiftMonths(asOf, -12));
  const vals = series.map((p) => p[1]);
  return { last, asOf, chg1y: ref && ref[0] < asOf ? +(last - ref[1]).toFixed(4) : null, pct: percentile(vals, last), since: series[0][0], hi: Math.max(...vals), lo: Math.min(...vals), n: series.length };
}
/** Stress label from the percentile. */
const stressLabel = (p) => (p == null ? "" : p >= 0.9 ? "EXTREME" : p >= 0.75 ? "HIGH" : p >= 0.4 ? "MID" : "LOW");

/** USREC (1 during a recession, monthly) → [[from, to]] spans; the last one runs to `end` while a recession is ongoing. */
function recessionSpans(series, end) {
  const out = [];
  let from = null, prev = null;
  for (const [d, v] of series || []) {
    if (v >= 1 && from == null) from = d;
    if (v < 1 && from != null) { out.push([from, addDays(d, -1)]); from = null; }
    prev = d;
  }
  // a series that stops more than a year short of today is partial (e.g. a truncated fallback page): its open span would run to today
  if (prev && end && prev < addDays(end, -400)) return null;
  if (from != null) out.push([from, end || prev]);
  return out;
}
/** NBER recessions since 1980, used when USREC cannot be loaded. */
const RECESSIONS = [["1980-01-01", "1980-07-31"], ["1981-07-01", "1982-11-30"], ["1990-07-01", "1991-03-31"], ["2001-03-01", "2001-11-30"], ["2007-12-01", "2009-06-30"], ["2020-02-01", "2020-04-30"]];

module.exports = {
  monthBounds, lastMonths, parseDisplay, filingLink, parseHits, mergeRows, dedupeCompanies, windowCount, monthlyCounts, ITEM_NAMES, otherItems,
  parseCsv, fdicDate, parseFdic, failuresByYear, GAUGES, percentile, shiftMonths, gaugeStats, stressLabel, recessionSpans, RECESSIONS, addDays, isoDay, stripZeros
};
