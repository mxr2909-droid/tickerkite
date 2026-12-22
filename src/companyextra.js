// Company page extras: key financials, last earnings, headlines and comps. companypage.js creates one and wires
// the IPC. Each part is fetched separately so the page never waits on the slowest source.
// The functions above create() are pure and tested in test/companyextra.test.js.
const company = require("./company");
const M = require("./multiples-math");
const WL = require("./watchlist");
const { isCommon, baseName, yahooSymbol } = require("./sectormap");
const nasdaq = require("./data/nasdaq");
const yahoo = require("./data/yahoo");
const http = require("./data/http");
const { searchUrl } = require("./data/googlenews");
const { parseFeed } = require("./news/parse");

const DAY = 864e5;
const PEERS = 6, MAX_PEERS = 15, MAX_TRIES = 20, MAX_FUNDS = 200;
const FUND_TTL = DAY, NEWS_TTL = 3600e3, SURPRISE_TTL = 3600e3, PRICE_TTL = 15 * 60e3;
const SEC_GAP = 220, SEC_LANES = 3; // under 5 requests a second (the SEC allows 10)

const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a, b, tol = 7) => Math.abs(daysBetween(a, b)) <= tol;
const fin = (v) => typeof v === "number" && Number.isFinite(v);
/** Change from prior to value as a fraction; null when there is no positive base to compare with. */
const growth = (value, prior) => (fin(value) && fin(prior) && prior > 0 ? value / prior - 1 : null);

// ---------------------------------------------------------------- filings
/** From a SEC submissions document: every recent 10-Q/10-K and every 8-K that reports results (item 2.02). */
function reportFilings(sub) {
  const r = sub?.filings?.recent || {};
  const cik = String(sub?.cik || "").replace(/^0+/, "");
  const periodic = [], results = [];
  (r.form || []).forEach((form, i) => {
    const is10 = /^10-[QK](\/A)?$/.test(form);
    const is8 = /^8-K(\/A)?$/.test(form) && String(r.items?.[i] || "").split(",").map((x) => x.trim()).includes("2.02");
    if (!is10 && !is8) return;
    const accn = r.accessionNumber[i];
    const f = { form, date: r.filingDate[i], report: r.reportDate?.[i] || "", url: `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/${r.primaryDocument[i] || ""}` };
    (is10 ? periodic : results).push(f);
  });
  return { periodic: periodic.slice(0, 16), results: results.slice(0, 16) };
}

/** The 10-Q/10-K for the period ending `end` (the original over an amendment), or null. */
function filingFor(periodic, end) {
  const hits = (periodic || []).filter((f) => f.report && near(f.report, end));
  return hits.find((f) => !/\/A$/.test(f.form)) || hits[0] || null;
}

// ---------------------------------------------------------------- key financials
/**
 * Trailing-twelve-month income figures and the latest balance sheet, each against a year earlier, from one
 * companyfacts document. Free cash flow is the latest fiscal year (10-Qs only report cash flow year-to-date).
 * A figure the company stopped reporting is null, never an old period's value.
 */
function keyFinancials(cf, { splits = [], reports } = {}) {
  const q = (tags, per) => company.mergedQuarterly(cf, tags, { splits, per });
  const rev = q(company.TAGS.revenue), ni = q(company.TAGS.netIncome), eps = q(company.TAGS.eps, "share");
  const gp = q(company.TAGS.grossProfit), cogs = q(company.TAGS.costOfRevenue), op = q(company.TAGS.opIncome);
  const end = [rev.at(-1)?.end, ni.at(-1)?.end].filter(Boolean).sort().pop();
  if (!end) return null;
  const yearBefore = (series, e) => series.findIndex((x) => { const d = daysBetween(x.end, e); return d >= 350 && d <= 380; });
  const ttm = (series) => {
    const i = series.findIndex((x) => near(x.end, end));
    if (i < 0) return { value: null, prior: null };
    const j = yearBefore(series, series[i].end);
    return { value: company.ttmAt(series, i), prior: j < 0 ? null : company.ttmAt(series, j) };
  };
  const gross = rev.map((r) => {
    const g = gp.find((x) => near(x.end, r.end))?.val;
    const c = cogs.find((x) => near(x.end, r.end))?.val;
    const val = g ?? (c != null ? r.val - c : null);
    return val == null ? null : { start: r.start, end: r.end, val };
  }).filter(Boolean);
  const flow = (series) => { const t = ttm(series); return { ...t, yoy: growth(t.value, t.prior) }; };
  const revenue = flow(rev);
  const margin = (series) => {
    const t = ttm(series);
    const value = t.value != null && revenue.value > 0 ? t.value / revenue.value : null;
    const prior = t.prior != null && revenue.prior > 0 ? t.prior / revenue.prior : null;
    return { value, prior, change: value != null && prior != null ? value - prior : null };
  };

  const stm = company.statements(cf, { splits });
  const years = stm.annual.filter((r) => r.fcf != null && r.capex != null);
  const fy = years.at(-1);
  const fcf = fy && daysBetween(fy.end, end) < 380 ? { value: fy.fcf, end: fy.end, yoy: growth(fy.fcf, years.find((r) => { const d = daysBetween(r.end, fy.end); return d >= 350 && d <= 380; })?.fcf), filing: filingFor(reports?.periodic, fy.end) } : null;

  // balance sheet at the period end, and a year earlier
  const cashAt = (e) => company.instantNear(cf, company.TAGS.cash, e);
  const prevEnd = [...rev, ...ni].map((x) => x.end).find((e) => { const d = daysBetween(e, end); return d >= 350 && d <= 380; });
  const bal = (value, prior) => ({ value: value ?? null, prior: prior ?? null, yoy: growth(value, prior) });
  const cash = bal(cashAt(end), prevEnd ? cashAt(prevEnd) : null);
  const debt = bal(company.totalDebt(cf, end), prevEnd ? company.totalDebt(cf, prevEnd) : null);
  const netDebt = cash.value != null && debt.value != null ? { value: debt.value - cash.value, prior: cash.prior != null && debt.prior != null ? debt.prior - cash.prior : null } : null;

  const filed = [...rev, ...ni].filter((x) => near(x.end, end)).at(-1);
  // the last six quarters from whichever lines exist (a bank's revenue line can stop years ago), for the earnings block
  const ends = [...new Set([...rev, ...ni, ...eps].map((x) => x.end))].sort().slice(-6);
  const pick = (series, e) => series.find((x) => near(x.end, e, 5))?.val ?? null;
  const recent = ends.map((e) => ({ end: e, revenue: pick(rev, e), netIncome: pick(ni, e), eps: pick(eps, e) }));
  return {
    recent, end, filing: filingFor(reports?.periodic, end), form: filed?.form || null,
    revenue, grossMargin: margin(gross), opMargin: margin(op), netIncome: flow(ni), eps: flow(eps), fcf, cash, debt, netDebt
  };
}

// ---------------------------------------------------------------- last earnings
/** Last day of Nasdaq's fiscal quarter label: "Sep 2026" → "2026-09-30". */
function fiscalQtrEnd(label) {
  const m = String(label || "").match(/^([A-Z][a-z]{2})\w*\s+(\d{4})$/);
  const mi = m ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(m[1]) : -1;
  return mi < 0 ? null : new Date(Date.UTC(+m[2], mi + 1, 0)).toISOString().slice(0, 10);
}

/** Revenue and EPS of one quarter from statements().quarterly, with the same quarter a year earlier. */
function quarterFigures(rows, row, annual = []) {
  const prev = rows.find((r) => { const d = daysBetween(r.end, row.end); return d >= 350 && d <= 380; });
  return {
    end: row.end, revenue: row.revenue, revenueYoY: growth(row.revenue, prev?.revenue),
    eps: row.eps, epsPrior: prev?.eps ?? null, epsYoY: growth(row.eps, prev?.eps),
    q4: annual.some((a) => near(a.end, row.end)) // worked out as the year minus nine months
  };
}

/**
 * The last earnings report. `surprises`: parseAnalysts().surprises (Nasdaq); `reports`: reportFilings();
 * `quarters`/`annual`: statements(). The filing quarter shown is always the one that was reported: when the
 * 10-Q/10-K for it isn't in yet, `quarter` is null and `pending` is true.
 */
function lastEarnings({ surprises = [], reports, quarters = [], annual = [] }) {
  const filedFor = (end) => !!end && (reports?.periodic || []).some((f) => f.report && near(f.report, end, 20));
  const history = surprises.filter((s) => s.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4).map((s) => ({
    ...s, verdict: s.eps == null || s.consensus == null ? null : s.eps > s.consensus ? "beat" : s.eps < s.consensus ? "miss" : "in line"
  }));
  const latest = history[0] || null;
  const results = [...(reports?.results || [])].sort((a, b) => b.date.localeCompare(a.date));
  const lastQ = quarters.at(-1) || null;
  const out = { reportDate: null, dateFrom: null, nasdaq: latest, history, quarter: null, pending: false, periodEnd: null, release: null, newerRelease: null, nasdaqBehind: false, unread: false };

  if (latest) {
    out.reportDate = latest.date; out.dateFrom = "Nasdaq";
    const target = fiscalQtrEnd(latest.quarter);
    // fiscal quarters end within a few weeks of the month Nasdaq names them after
    const row = target ? quarters.find((r) => near(r.end, target, 20)) : null;
    if (target && lastQ && daysBetween(target, lastQ.end) > 45) {
      // the filings are a quarter ahead of Nasdaq's table: show the newer quarter, without a consensus
      out.nasdaqBehind = true; out.nasdaq = null;
      const rel = results.find((f) => { const d = daysBetween(lastQ.end, f.date); return d > 0 && d < 95; });
      out.reportDate = rel?.date || null; out.dateFrom = rel ? "8-K" : null; out.release = rel || null;
      out.quarter = quarterFigures(quarters, lastQ, annual); out.periodEnd = lastQ.end;
      return out;
    }
    out.release = results.find((f) => near(f.date, latest.date, 4)) || null;
    out.newerRelease = results.find((f) => daysBetween(latest.date, f.date) > 20) || null;
    out.periodEnd = row?.end || target;
    if (row) out.quarter = quarterFigures(quarters, row, annual);
    else if (filedFor(target)) out.unread = true; // the filing is in, but its figures aren't in a line we read
    else out.pending = true;
    return out;
  }

  const rel = results[0];
  if (rel) {
    out.reportDate = rel.date; out.dateFrom = "8-K"; out.release = rel;
    // a report covers a quarter that ended less than about three months before it
    const row = [...quarters].reverse().find((r) => { const d = daysBetween(r.end, rel.date); return d >= 0 && d < 95; });
    if (row) { out.quarter = quarterFigures(quarters, row, annual); out.periodEnd = row.end; }
    else if (lastQ && daysBetween(lastQ.end, rel.date) >= 95) out.pending = !(reports.periodic || []).some((f) => f.report && daysBetween(f.report, rel.date) >= 0 && daysBetween(f.report, rel.date) < 95 && daysBetween(rel.date, f.date) >= -2);
    else if (lastQ) { out.quarter = quarterFigures(quarters, lastQ, annual); out.periodEnd = lastQ.end; out.reportDate = null; out.dateFrom = null; out.release = null; }
    return out;
  }
  if (lastQ) { out.quarter = quarterFigures(quarters, lastQ, annual); out.periodEnd = lastQ.end; }
  return out;
}

/**
 * Price move around a report: the last close before the report date to the first close after it, which covers
 * both a before-the-open and an after-the-close release. `closes`: [[yyyy-mm-dd, close]] ascending.
 */
function priceReaction(closes, date) {
  const before = (closes || []).filter((c) => c[0] < date).at(-1);
  const after = (closes || []).find((c) => c[0] > date);
  if (!before || !after || daysBetween(before[0], date) > 7 || daysBetween(date, after[0]) > 7) return null;
  return { from: before[0], to: after[0], fromClose: before[1], toClose: after[1], pct: after[1] / before[1] - 1 };
}

// ---------------------------------------------------------------- headlines
const titleKey = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 70);

/** Tickerkite's own stories and search results, one per headline (own first, so it opens in the app), newest first. */
function mergeHeadlines(own, found, max = 40) {
  const seen = new Set(), links = new Set(), out = [];
  for (const n of [...(own || []), ...(found || [])]) {
    const k = titleKey(n.title);
    if (!k || seen.has(k) || (n.link && links.has(n.link))) continue;
    seen.add(k); if (n.link) links.add(n.link);
    out.push(n);
  }
  return out.sort((a, b) => b.ts - a.ts).slice(0, max);
}

/** The name to search news for: "APPLIED MATERIALS INC /DE" → "APPLIED MATERIALS". */
const searchName = (sym, name) => WL.shortName(String(name || "").replace(/\s*\/[A-Z]{2,}\/?\s*$/i, "")) || sym;

// ---------------------------------------------------------------- comps
const num = (s) => { const v = parseFloat(String(s ?? "").replace(/[$,%\s]/g, "")); return Number.isFinite(v) ? v : null; };

/** Nasdaq screener rows → the ordinary shares only: [{ sym, name, issuer, cap, sector, industry }]. */
function slimScreener(rows) {
  return (rows || []).map((r) => {
    const symbol = String(r.symbol || "").trim(), cap = num(r.marketCap);
    if (!(cap > 0) || !isCommon(symbol, r.name)) return null;
    return { sym: yahooSymbol(symbol), name: baseName(r.name), cap, sector: String(r.sector || "").trim(), industry: String(r.industry || "").trim() };
  }).filter(Boolean);
}
const issuerKey = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Peer candidates for `sym`, best first: the same Nasdaq industry by closeness in market cap (log distance),
 * then the rest of the sector in the same order. The company's other share classes are left out and each
 * issuer appears once.
 */
function peerCandidates(rows, sym) {
  const self = (rows || []).find((r) => r.sym === sym);
  if (!self) return [];
  const dist = (r) => Math.abs(Math.log(r.cap / self.cap));
  const seen = new Set([issuerKey(self.name)]), out = [];
  const take = (list, basis) => {
    for (const r of list.sort((a, b) => dist(a) - dist(b))) {
      const k = issuerKey(r.name);
      if (r.sym === sym || seen.has(k)) continue;
      seen.add(k); out.push({ ...r, basis });
    }
  };
  if (self.industry) take(rows.filter((r) => r.industry === self.industry), "industry");
  if (self.sector) take(rows.filter((r) => r.sector === self.sector), "sector");
  return out;
}

/**
 * Latest-filed revenue and operating income, twelve months and the twelve before: restated figures, so growth
 * compares like with like (the point-in-time series above keeps what was first reported, which a later
 * restatement for discontinued operations makes incomparable).
 */
function ttmFigures(cf, { splits = [] } = {}) {
  const rev = company.mergedQuarterly(cf, company.TAGS.revenue, { splits });
  const op = company.mergedQuarterly(cf, company.TAGS.opIncome, { splits });
  const last = rev.at(-1);
  if (!last) return null;
  // a negative quarter of revenue means a restated year was netted against an un-restated nine months: no figure
  const sane = (i) => (rev.slice(Math.max(0, i - 3), i + 1).some((x) => x.val < 0) ? null : company.ttmAt(rev, i));
  const before = rev.findIndex((x) => { const d = daysBetween(x.end, last.end); return d >= 350 && d <= 380; });
  const oi = op.findIndex((x) => near(x.end, last.end));
  return { end: last.end, revenue: sane(rev.length - 1), prior: before < 0 ? null : sane(before), opIncome: oi < 0 ? null : company.ttmAt(op, oi) };
}

/** The part of extractFund() the multiples need, last three years only: small enough to cache. */
function trimFund(f, latest = null) {
  const keep = (o, keys, n) => Object.fromEntries(keys.map((k) => [k, (o?.[k] || []).slice(-n)]));
  return { name: f.name, last: f.last, ...(latest ? { latest } : {}), q: keep(f.q, ["revenue", "netIncome", "eps", "opIncome", "da"], 12), i: keep(f.i, ["cash", "debt", "shares"], 8) };
}

/**
 * Today's multiples for one company. `fund`: extractFund(); `cap`: Nasdaq's market value, used for the share
 * count when the SEC's is missing or off by more than 2× (per-class counts, e.g. Berkshire). `today` yyyymmdd.
 */
function compsRow({ fund, price, cap, sector, today }) {
  const financial = /^financ/i.test(sector || "");
  let f = fund;
  const secShares = M.stepAt(f?.i?.shares, today);
  if (f && cap > 0 && price > 0 && !(secShares > 0 && secShares * price / cap < 2 && secShares * price / cap > 0.5)) {
    const day = M.isoOf(today - 1);
    f = { ...f, i: { ...f.i, shares: [[f.last || day, "2000-01-01", cap / price]] } };
  }
  const shares = M.stepAt(f?.i?.shares, today);
  const one = (id) => {
    if (!f || !(price > 0)) return null;
    const v = M.metricDaily(id, f, [price], [today], Int32Array.of(M.dayOf(today)), { sector: financial ? "Financials" : sector }).value[0];
    return fin(v) ? v : null;
  };
  const fresh = (end) => M.dayOf(today) - M.dayOf(M.numOf(end)) <= 200;
  const revs = M.ttmSeries(f?.q?.revenue);
  const rev = revs.at(-1) && fresh(revs.at(-1)[0]) ? revs.at(-1) : null;
  const prior = rev ? revs.find((x) => { const d = daysBetween(x[0], rev[0]); return d >= 350 && d <= 380; }) : null;
  const op = rev ? M.ttmSeries(f?.q?.opIncome).find((x) => x[0] === rev[0]) : null;
  // growth and margin from the restated figures when we have them
  const L = f?.latest && fresh(f.latest.end) ? f.latest : null;
  const earns = ["eps", "netIncome"].some((k) => { const x = M.ttmSeries(f?.q?.[k]).at(-1); return x && fresh(x[0]); });
  return {
    mcap: shares > 0 && price > 0 ? shares * price : cap || null,
    pe: one("PE"), evs: one("EVS"), evebitda: one("EVEBITDA"), ps: one("PS"),
    growth: L ? growth(L.revenue, L.prior) : rev && prior ? growth(rev[2], prior[2]) : null,
    opMargin: L ? (L.revenue > 0 && L.opIncome != null ? L.opIncome / L.revenue : null) : rev && op && rev[2] > 0 ? op[2] / rev[2] : null,
    end: rev?.[0] || f?.last || null,
    // enough to compare with: current earnings or sales (banks often have no revenue line the app reads)
    usable: shares > 0 && (financial ? earns || !!rev : !!rev)
  };
}

const median = (xs) => {
  const s = xs.filter(fin).sort((a, b) => a - b);
  if (!s.length) return null;
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const MULTIPLES = ["pe", "evs", "evebitda", "ps"];

/** Peer median of every column (the company itself is not in `peers`) and the company's premium to it per multiple. */
function compsStats(self, peers) {
  const med = {}, count = {}, premium = {};
  for (const k of ["mcap", ...MULTIPLES, "growth", "opMargin"]) {
    med[k] = median(peers.map((p) => p[k]));
    count[k] = peers.filter((p) => fin(p[k])).length;
  }
  for (const k of MULTIPLES) premium[k] = fin(self?.[k]) && med[k] > 0 ? self[k] / med[k] - 1 : null;
  return { median: med, count, premium };
}

// ---------------------------------------------------------------- networking
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => String(e?.message || e).slice(0, 160);
const nyIso = (t = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);

/** `deps`: { secHeaders(), cikOf(sym) } from companypage.js. */
function create(ctx, { secHeaders, cikOf }) {
  const funds = ctx.readJSON("companyextra-funds.json", {}); // SYM → { at, fund } (fund null: no 10-Q/10-K figures)
  const peersSaved = ctx.readJSON("companyextra-peers.json", {}); // SYM → [peer symbols] the user chose
  const newsCache = new Map(), surpriseCache = new Map(), priceCache = new Map(), inflight = new Map();
  let screen = ctx.readJSON("companyextra-screener.json", null);
  let saveTimer = null;
  const saveFunds = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => {
    for (const k of Object.keys(funds).sort((a, b) => funds[b].at - funds[a].at).slice(MAX_FUNDS)) delete funds[k];
    ctx.writeJSON("companyextra-funds.json", funds);
  }, 1500); };

  let secNext = 0;
  async function secGet(url) {
    const now = Date.now(), at = Math.max(now, secNext);
    secNext = at + SEC_GAP;
    if (at > now) await sleep(at - now);
    return company.getJSON(url, secHeaders(), 45000);
  }

  /** Keep the comps numbers from a companyfacts document the page already downloaded. */
  function remember(sym, cf, splits) {
    funds[sym] = { at: Date.now(), fund: cf ? trimFund(M.extractFund(cf, splits), ttmFigures(cf, { splits })) : null };
    saveFunds();
  }

  async function quoteOf(sym) {
    const hit = priceCache.get(sym);
    if (hit && Date.now() - hit.at < PRICE_TTL) return hit.y;
    const y = await company.yahoo(sym);
    priceCache.set(sym, { at: Date.now(), y: { price: y.price, splits: y.splits, type: y.type } });
    return y;
  }

  /** Cached extracted figures for a symbol, downloading its companyfacts when older than a day. */
  async function fundOf(sym, splits, force) {
    const hit = funds[sym];
    if (!force && hit && Date.now() - hit.at < FUND_TTL) return hit.fund;
    if (!inflight.has(sym)) inflight.set(sym, (async () => {
      try {
        const cik = await cikOf(sym);
        let cf = null;
        if (cik != null) cf = await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
        remember(sym, cf, splits);
      } catch (e) {
        if (!hit || e.status === 403) throw e; // otherwise the old numbers are better than none
      }
      return funds[sym].fund;
    })().finally(() => inflight.delete(sym)));
    return inflight.get(sym);
  }

  async function screenerRows() {
    if (screen?.rows?.length && Date.now() - screen.at < DAY) return screen.rows;
    try {
      const rows = slimScreener((await nasdaq.screener())?.data?.rows);
      if (!rows.length) throw new Error("empty reply");
      screen = { at: Date.now(), rows };
      ctx.writeJSON("companyextra-screener.json", screen);
    } catch (e) { if (!screen?.rows?.length) throw e; }
    return screen.rows;
  }

  /** Nasdaq's market value for a symbol, or null. */
  const capOf = (sym) => screenerRows().then((rows) => rows.find((r) => r.sym === sym)?.cap ?? null).catch(() => null);

  async function comps(sym) {
    const today = M.numOf(nyIso());
    let rows = [], screenError = null;
    try { rows = await screenerRows(); } catch (e) { screenError = errMsg(e); }
    const bySym = new Map(rows.map((r) => [r.sym, r]));
    const me = bySym.get(sym);
    const custom = Array.isArray(peersSaved[sym]) ? peersSaved[sym] : null;
    if (!custom && !me) return { ok: false, error: screenError ? `Couldn't load Nasdaq's stock list for peers (${screenError}).` : `${sym} isn't in Nasdaq's stock list, so there are no default peers. Add some below.`, canAdd: true };

    let blocked = false;
    async function load(s) {
      const info = bySym.get(s);
      const base = { sym: s, name: info?.name || funds[s]?.fund?.name || s };
      if (blocked) return { ...base, usable: false, note: "not loaded" };
      try {
        const y = await quoteOf(s);
        if (y.type && y.type !== "EQUITY") return { ...base, usable: false, note: "not a company stock" };
        const fund = await fundOf(s, y.splits);
        const row = compsRow({ fund, price: y.price, cap: info?.cap, sector: info?.sector || me?.sector, today });
        return { ...base, name: info?.name || fund?.name || s, ...row, note: row.usable ? "" : "no current 10-Q/10-K figures" };
      } catch (e) {
        if (e.status === 403) blocked = true;
        return { ...base, usable: false, note: `couldn't load (${errMsg(e)})` };
      }
    }

    const self = await load(sym);
    let peers = [];
    if (custom) {
      for (let i = 0; i < custom.length; i += SEC_LANES) peers.push(...await Promise.all(custom.slice(i, i + SEC_LANES).map(load)));
    } else {
      // take candidates in order, replacing any without usable SEC financials with the next one
      const cands = peerCandidates(rows, sym).slice(0, MAX_TRIES);
      for (let i = 0; i < cands.length && peers.length < PEERS && !blocked;) {
        const batch = cands.slice(i, i + Math.min(SEC_LANES, PEERS - peers.length));
        i += batch.length;
        const got = await Promise.all(batch.map(async (c) => ({ ...(await load(c.sym)), basis: c.basis })));
        peers.push(...got.filter((r) => r.usable));
      }
    }
    if (blocked) return { ok: false, needContact: true };
    return {
      ok: true, sym, self, peers, ...compsStats(self, peers), custom: !!custom, industry: me?.industry || "", sector: me?.sector || "",
      fromSector: peers.filter((p) => p.basis === "sector").length, financial: /^financ/i.test(me?.sector || ""), screenError
    };
  }

  /** Save the user's peer list for a symbol; null goes back to the default. */
  function setPeers(sym, list) {
    if (Array.isArray(list)) peersSaved[sym] = [...new Set(list.map((s) => WL.normalizeSymbol(s).replace(/\./g, "-")).filter((s) => s && s !== sym))].slice(0, MAX_PEERS);
    else delete peersSaved[sym];
    ctx.writeJSON("companyextra-peers.json", peersSaved);
    return { ok: true };
  }

  async function headlines(sym, name, force) {
    const entry = { sym, name, terms: WL.defaultTerms(sym, searchName(sym, name)) };
    const own = WL.tagStories(ctx.get().stories, [entry]).filter((s) => s.watch?.length)
      .map((s) => ({ id: s.id, title: s.title, source: s.code, sev: s.sev, ts: new Date(s.updated).getTime(), link: s.link }));
    let hit = newsCache.get(sym), error = null;
    if (force || !hit || Date.now() - hit.at > NEWS_TTL) {
      try {
        const xml = await http.getText(searchUrl(`"${searchName(sym, name)}" stock when:30d`), { timeoutMs: 12000 });
        hit = { at: Date.now(), items: parseFeed(xml, { name: "Google News" }).filter((x) => !x.undated).map((x) => ({ title: x.title, source: x.publisher, ts: x.ts, link: x.link })) };
        newsCache.set(sym, hit);
      } catch (e) { error = errMsg(e); }
    }
    return { ok: true, items: mergeHeadlines(own, hit?.items), error };
  }

  /** `page`: companypage.js's cached entry for the symbol (statements and reports). */
  async function earnings(sym, page, force) {
    let hit = surpriseCache.get(sym), error = null;
    if (force || !hit || Date.now() - hit.at > SURPRISE_TTL) {
      try {
        const surprise = await nasdaq.earningsSurprise(sym.replace(/-/g, "."));
        hit = { at: Date.now(), surprises: M.parseAnalysts({ surprise })?.surprises || [] };
        surpriseCache.set(sym, hit);
      } catch (e) { error = errMsg(e); }
    }
    const e = lastEarnings({ surprises: hit?.surprises, reports: page.reports, quarters: page.key?.recent || page.statements?.quarterly, annual: page.statements?.annual });
    let reaction = null, priceError = null;
    if (e.reportDate) {
      try {
        const { points } = await yahoo.dailyCloses(sym, Math.floor(Date.parse(e.reportDate) / 1000) - 12 * 86400, 12000);
        const closes = points.map(([t, c]) => [nyIso(t), c]).filter((c) => daysBetween(e.reportDate, c[0]) <= 12);
        reaction = priceReaction(closes, e.reportDate);
        if (reaction) reaction.live = reaction.to === nyIso();
      } catch (err) { priceError = errMsg(err); }
    }
    return { ok: true, ...e, reaction, priceError, error };
  }

  return { remember, comps, setPeers, headlines, earnings, capOf };
}

module.exports = { create, reportFilings, filingFor, keyFinancials, fiscalQtrEnd, ttmFigures, lastEarnings, priceReaction, mergeHeadlines, searchName, slimScreener, peerCandidates, trimFund, compsRow, compsStats };
